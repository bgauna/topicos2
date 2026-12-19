import { refundRoutes } from '@ticketera/contracts/refunds';
import { waitingRoomPublic } from '@ticketera/contracts/mass-sale';
import { massWorkRoutes } from '@ticketera/contracts/mass-work';
import { randomUUID } from 'node:crypto';
import { queueStream, sseLimits } from '@ticketera/contracts/queue-sse';
import { openInternalSse, writeSse } from '@ticketera/contracts/sse-transport';
import {
  createLivenessApp,
  livenessRoute,
} from '@ticketera/contracts/liveness';
import { createHttpApp, HttpError } from '@ticketera/contracts/http';
import { createJwtVerifier } from '@ticketera/contracts/jwt';
import { createInternalClient } from '@ticketera/contracts/transport';
import { userBearer } from '@ticketera/contracts/trust';
import {
  recommendationsOperations,
  rejectSubjectHeaders,
} from '@ticketera/contracts/recommendations';
import {
  publicationGet,
  publicationPut,
  routePath,
} from '@ticketera/contracts/publication';
import { gatewayRoutes } from './routes.js';
import { documentationRoutes } from './documentation.js';
import { inventoryOperation } from '@ticketera/contracts/inventory';
import { catalogOperations } from '@ticketera/contracts/catalog';
import {
  adminCatalogStatus,
  adminEvents,
  adminIdentityStatus,
  adminOperations,
  adminSales,
  adminTicketingStatus,
  adminUser,
  adminUsers,
} from '@ticketera/contracts/admin';
import {
  availability,
  catalogSale,
  customerSales,
  inventoryPublic,
  inventoryRead,
  publicDetail,
  publicList,
  publicSearch,
} from '@ticketera/contracts/sales';

export function createApp({ config, destination, clock, now } = {}) {
  if (config === undefined)
    return createLivenessApp('api-gateway', { destination, clock });
  const verify = createJwtVerifier(config.jwt, now);
  const call = createInternalClient({
    origin: config.identityOrigin,
    credential: config.credential,
  });
  const catalog = config.catalog && createInternalClient(config.catalog);
  const ticketing = config.ticketing && createInternalClient(config.ticketing);
  const waitingRoom =
    config.waitingRoom && createInternalClient(config.waitingRoom);
  const recommendations =
    config.recommendations && createInternalClient(config.recommendations);
  const define = (operation, target) => ({
    ...operation,
    budget: true,
    authenticate: operation.protected
      ? async (request) => {
          const token = userBearer(request);
          await verify(token);
          if (operation.privateResponse) rejectSubjectHeaders(request);
          return token;
        }
      : undefined,
    handle: async (
      { body, params, query, headers },
      trace,
      token,
      budget,
      onSend,
    ) => {
      const reply = await target(operation, {
        path: routePath(operation, params ?? {}),
        body,
        query,
        token,
        idempotencyKey: headers?.['idempotency-key'],
        budget,
        onSend: operation.method === 'GET' ? undefined : onSend,
        retry:
          operation.name === publicationPut.name ||
          operation.name === publicationGet.name
            ? false
            : undefined,
        correlationId: trace.correlationId,
      });
      return {
        status: operation.statusFor?.(reply) ?? operation.status,
        body: reply,
      };
    },
  });
  const routes = gatewayRoutes.map((operation) => define(operation, call));
  if (recommendations)
    routes.push(
      ...recommendationsOperations.map((op) => define(op, recommendations)),
    );
  routes.push(define(adminUsers, call), define(adminUser, call), {
    ...adminOperations,
    budget: true,
    async authenticate(request) {
      const token = userBearer(request);
      await verify(token);
      return token;
    },
    // eslint-disable-next-line no-unused-vars -- El diagnóstico no recibe filtros.
    async handle(_input, trace, token, budget) {
      const request = (target, operation) =>
        target(operation, {
          path: operation.path,
          token,
          budget,
          retry: false,
          correlationId: trace.correlationId,
        });
      const identity = await request(call, adminIdentityStatus);
      async function optional(target, operation) {
        if (!target) return null;
        try {
          return await request(target, operation);
        } catch (error) {
          if (
            !(error instanceof HttpError) ||
            !['DEPENDENCY_UNAVAILABLE', 'INTERNAL_ERROR'].includes(error.code)
          )
            throw error;
          return null;
        }
      }
      const [catalogView, ticketingView] = await Promise.all([
        optional(catalog, adminCatalogStatus),
        optional(ticketing, adminTicketingStatus),
      ]);
      const body = adminOperations.output.parse({
        status: catalogView && ticketingView ? 'COMPLETE' : 'PARTIAL',
        identity,
        catalog: catalogView,
        ticketing: ticketingView,
      });
      return { status: 200, body };
    },
  });
  if (catalog)
    routes.push(
      define(adminEvents, catalog),
      define(publicSearch, catalog),
      ...[...catalogOperations, publicationPut, publicationGet].map(
        (operation) => define({ ...operation, protected: true }, catalog),
      ),
    );
  if (catalog)
    routes.push(define(publicList, catalog), define(publicDetail, catalog), {
      ...availability,
      budget: true,
      // eslint-disable-next-line no-unused-vars -- Composición pública sin actor.
      async handle(input, trace, _actor, budget) {
        const { id } = input.params;
        const options = {
          correlationId: trace.correlationId,
          budget,
          retry: false,
        };
        const proof = await catalog(catalogSale, {
          ...options,
          path: routePath(catalogSale, { id }),
        });
        if (proof.id !== id || proof.state !== 'PUBLISHED')
          throw new HttpError('NOT_FOUND');
        let body = { status: 'UNKNOWN' };
        if (ticketing) {
          try {
            body = await ticketing(inventoryPublic, {
              ...options,
              path: routePath(inventoryPublic, { id }),
              query: {
                ...input.query,
                revision: proof.revision,
                pending: String(proof.pending),
              },
            });
          } catch (error) {
            if (
              !(error instanceof HttpError) ||
              !['DEPENDENCY_UNAVAILABLE', 'INTERNAL_ERROR'].includes(error.code)
            )
              throw error;
          }
        }
        return { status: 200, body: availability.output.parse(body) };
      },
    });
  if (ticketing)
    routes.push(
      define(adminSales, ticketing),
      define({ ...inventoryOperation, protected: true }, ticketing),
      define(inventoryRead, ticketing),
      ...customerSales.map((operation) => define(operation, ticketing)),
      ...massWorkRoutes.map((operation) => define(operation, ticketing)),
      ...refundRoutes.map((operation) => define(operation, ticketing)),
    );
  if (waitingRoom)
    routes.push(
      ...waitingRoomPublic.map((op) =>
        define({ ...op, privateResponse: true }, waitingRoom),
      ),
    );
  if (waitingRoom) {
    const instance = randomUUID();
    let localChannels = 0;
    routes.push({
      ...queueStream,
      budget: true,
      privateResponse: true,
      async authenticate(request) {
        const token = userBearer(request);
        const claims = await verify(token);
        rejectSubjectHeaders(request);
        if (claims.exp * 1000 <= Date.now())
          throw new HttpError('UNAUTHENTICATED');
        return { token, claims };
      },
      async stream(
        { params, headers },
        trace,
        { token, claims },
        budget,
        signal,
      ) {
        if (localChannels >= sseLimits.instance)
          throw new HttpError('SSE_LIMIT');
        localChannels++;
        let upstream;
        let closed = false;
        const close = async () => {
          if (closed) return;
          closed = true;
          localChannels--;
          upstream?.destroy();
        };
        try {
          upstream = await openInternalSse(config.waitingRoom, {
            path: routePath(queueStream, params),
            token,
            instance,
            correlationId: trace.correlationId,
            budget,
            signal,
            lastEventId: headers['last-event-id'],
          });
          return {
            close,
            async run(response, abort) {
              const expiry = globalThis.AbortSignal.timeout(
                Math.max(1, claims.exp * 1000 - Date.now()),
              );
              const active = globalThis.AbortSignal.any([abort, expiry]);
              const stop = () => upstream.destroy();
              active.addEventListener('abort', stop, { once: true });
              try {
                for await (const chunk of upstream) {
                  if (active.aborted) break;
                  await writeSse(response, chunk, active);
                }
              } catch (error) {
                if (error.code === 'SLOW_READER' || !active.aborted)
                  throw error;
              } finally {
                active.removeEventListener('abort', stop);
              }
              return expiry.aborted
                ? 'EXPIRED'
                : abort.aborted
                  ? 'CLIENT_CLOSED'
                  : 'UPSTREAM_CLOSED';
            },
          };
        } catch (error) {
          await close();
          throw error;
        }
      },
    });
  }
  return createHttpApp({
    service: 'api-gateway',
    destination,
    clock,
    routes: [livenessRoute, ...routes, ...documentationRoutes],
  });
}
