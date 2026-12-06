import {
  createLivenessApp,
  livenessRoute,
} from '@ticketera/contracts/liveness';
import { createHttpApp } from '@ticketera/contracts/http';
import { createJwtVerifier } from '@ticketera/contracts/jwt';
import { createInternalClient } from '@ticketera/contracts/transport';
import { userBearer } from '@ticketera/contracts/trust';
import {
  publicationGet,
  publicationPut,
  routePath,
} from '@ticketera/contracts/publication';
import { gatewayRoutes } from './routes.js';
import { inventoryOperation } from '@ticketera/contracts/inventory';
import { catalogOperations } from '@ticketera/contracts/catalog';

export function createApp({ config, destination, clock, now } = {}) {
  if (config === undefined)
    return createLivenessApp('api-gateway', { destination, clock });
  const verify = createJwtVerifier(config.jwt, now);
  const call = createInternalClient({
    origin: config.identityOrigin,
    credential: config.credential,
  });
  const catalog = config.catalog && createInternalClient(config.catalog);
  const define = (operation, target) => ({
    ...operation,
    budget: true,
    authenticate: operation.protected
      ? async (request) => {
          const token = userBearer(request);
          await verify(token);
          return token;
        }
      : undefined,
    handle: async ({ body, params, query }, trace, token, budget, onSend) => {
      const reply = await target(operation, {
        path: routePath(operation, params ?? {}),
        body,
        query,
        token,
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
  if (catalog)
    routes.push(
      ...[...catalogOperations, publicationPut, publicationGet].map(
        (operation) => define({ ...operation, protected: true }, catalog),
      ),
    );
  if (config.ticketing)
    routes.push(
      define(
        { ...inventoryOperation, protected: true },
        createInternalClient(config.ticketing),
      ),
    );
  return createHttpApp({
    service: 'api-gateway',
    destination,
    clock,
    routes: [livenessRoute, ...routes],
  });
}
