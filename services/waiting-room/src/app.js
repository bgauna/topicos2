import { createHttpApp, HttpError } from '@ticketera/contracts/http';
import { livenessRoute } from '@ticketera/contracts/liveness';
import { createJwtVerifier } from '@ticketera/contracts/jwt';
import { createFreshAuthorization } from '@ticketera/contracts/authorization';
import { createInternalClient } from '@ticketera/contracts/transport';
import {
  createServiceAuthentication,
  userBearer,
} from '@ticketera/contracts/trust';
import { routePath } from '@ticketera/contracts/publication';
import { waitingPositions } from '@ticketera/contracts/mass-work';
import {
  internalQueueStream,
  gatewayInstanceHeader,
} from '@ticketera/contracts/queue-sse';
import {
  massRead,
  modeWrite,
  modeRead,
  modeResult,
  queueJoin,
  queueRead,
  queueLeave,
  waitingRoomPublic,
} from '@ticketera/contracts/mass-sale';

export function waitingRoomApp({ config, store, channels, destination }) {
  const verify = createJwtVerifier(config.jwt);
  const fresh = createFreshAuthorization(createInternalClient(config.identity));
  const ticketing = createInternalClient(config.ticketing);
  const acl = Object.fromEntries(
    waitingRoomPublic.map((op) => [
      op.name,
      {
        receiver: 'waiting-room',
        method: op.method,
        permission: op.permission,
        senders: ['api-gateway'],
      },
    ]),
  );
  acl[waitingPositions.name] = {
    receiver: 'waiting-room',
    method: waitingPositions.method,
    permission: waitingPositions.permission,
    senders: ['ticketing'],
  };
  acl[internalQueueStream.name] = {
    receiver: 'waiting-room',
    method: 'GET',
    permission: internalQueueStream.permission,
    senders: ['api-gateway'],
  };
  const authenticateService = createServiceAuthentication(
    'waiting-room',
    config.clients,
    acl,
  );
  const routes = waitingRoomPublic.map((op) => ({
    ...op,
    budget: true,
    privateResponse: true,
    authenticateService,
    authenticate: async (request, trace, budget) =>
      fresh(await verify(userBearer(request)), { trace, budget }),
    authorize(actor) {
      const role = [modeWrite, modeRead, modeResult].includes(op)
        ? 'ADMIN'
        : 'CLIENT';
      if (actor.role !== role) throw new HttpError('FORBIDDEN');
    },
    async handle(
      { params: { id, operationId }, body },
      trace,
      actor,
      budget,
      onCommit,
    ) {
      const readAuthority = () =>
        ticketing(massRead, {
          path: routePath(massRead, { id }),
          correlationId: trace.correlationId,
          budget,
          retry: false,
        });
      let result;
      if (op === modeWrite) {
        result = await store.replay(id, actor.id, body, budget);
        if (!result) {
          if (
            body.enabled &&
            (!config.allowActivation || !(await readAuthority()).open)
          )
            throw new HttpError('SALE_DISABLED');
          result = await store.change(id, actor.id, body, budget, onCommit);
        }
      }
      if (op === modeRead) result = await store.status(id, budget);
      if (op === modeResult)
        result = await store.result(id, operationId, budget);
      if (op === queueJoin)
        result =
          (await store.existing(id, actor.id, budget)) ??
          (await store.join(
            id,
            actor.id,
            await readAuthority(),
            budget,
            onCommit,
          ));
      if (op === queueRead) result = await store.entry(id, actor.id, budget);
      if (op === queueLeave)
        result = await store.leave(id, actor.id, budget, onCommit);
      return {
        status: op.statusFor?.(result) ?? op.status,
        body: op.output.parse(result),
      };
    },
  }));
  return createHttpApp({
    service: 'waiting-room',
    destination,
    routes: [
      livenessRoute,
      ...routes,
      ...(channels
        ? [
            {
              ...internalQueueStream,
              budget: true,
              privateResponse: true,
              authenticateService,
              async authenticate(request) {
                const claims = await verify(userBearer(request));
                if (claims.exp * 1000 <= Date.now())
                  throw new HttpError('UNAUTHENTICATED');
                return claims;
              },
              stream({ params, headers }, trace, claims, budget, signal) {
                return channels.open({
                  eventId: params.id,
                  gateway: headers[gatewayInstanceHeader],
                  claims,
                  trace,
                  budget,
                  signal,
                });
              },
            },
          ]
        : []),
      {
        ...waitingPositions,
        budget: true,
        authenticateService,
        // eslint-disable-next-line no-unused-vars
        async handle({ params: { id }, query }, _trace, _principal, budget) {
          const result = await store.positions(id, query, budget);
          const page = waitingPositions.output.safeParse(result);
          if (!page.success) throw new HttpError('DEPENDENCY_UNAVAILABLE');
          return { status: 200, body: page.data };
        },
      },
    ],
  });
}
