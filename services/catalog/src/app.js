import {
  createLivenessApp,
  livenessRoute,
} from '@ticketera/contracts/liveness';
import { createHttpApp, HttpError } from '@ticketera/contracts/http';
import { createFreshAuthorization } from '@ticketera/contracts/authorization';
import { createJwtVerifier } from '@ticketera/contracts/jwt';
import { createInternalClient } from '@ticketera/contracts/transport';
import {
  createServiceAuthentication,
  userBearer,
} from '@ticketera/contracts/trust';
import { inventoryAuthorityOperation } from '@ticketera/contracts/inventory';
import {
  commandAuthorization,
  publicationGet,
  publicationPut,
} from '@ticketera/contracts/publication';
import { publicationRoutes } from './publication-routes.js';
import { catalogOperations } from '@ticketera/contracts/catalog';

export function createApp({
  config,
  events,
  publication,
  destination,
  clock,
  now,
} = {}) {
  if (config === undefined && events === undefined)
    return createLivenessApp('catalog', { destination, clock });
  const tokens = [
    config.identity.credential.token,
    config.ticketing?.credential.token,
    ...config.clients.map(({ token }) => token),
  ].filter((token) => token !== undefined);
  if (new Set(tokens).size !== tokens.length)
    throw new Error('Catalog requiere credenciales distintas por destino.');
  const verify = createJwtVerifier(config.jwt, now);
  const fresh = createFreshAuthorization(createInternalClient(config.identity));
  const acl = Object.fromEntries(
    catalogOperations.map((operation) => [
      operation.name,
      {
        method: operation.method,
        receiver: 'catalog',
        senders: ['api-gateway'],
        permission: operation.permission,
      },
    ]),
  );
  acl[inventoryAuthorityOperation.name] = {
    method: inventoryAuthorityOperation.method,
    receiver: 'catalog',
    senders: ['ticketing'],
    permission: inventoryAuthorityOperation.permission,
  };
  for (const op of [publicationPut, publicationGet, commandAuthorization]) {
    acl[op.name] = {
      method: op.method,
      receiver: 'catalog',
      senders: [op === commandAuthorization ? 'ticketing' : 'api-gateway'],
      permission: op.permission,
    };
  }
  const authenticateService = createServiceAuthentication(
    'catalog',
    config.clients,
    acl,
  );
  const handlers = {
    'catalog.event.create': (input, actor, trace, budget) =>
      events.create(actor, input.body, trace, budget),
    'catalog.event.edit': (input, actor, trace, budget) =>
      events.edit(actor, input.params.id, input.body, trace, budget),
    // eslint-disable-next-line no-unused-vars -- La lectura no usa la traza.
    'catalog.event.list': (input, actor, _trace, budget) =>
      events.list(actor, input.query, budget),
    // eslint-disable-next-line no-unused-vars -- La lectura no usa la traza.
    'catalog.event.detail': (input, actor, _trace, budget) =>
      events.detail(actor, input.params.id, budget),
  };
  const routes = catalogOperations.map((operation) => ({
    ...operation,
    authenticateService,
    authenticate: async (request, trace, budget) =>
      fresh(await verify(userBearer(request)), { trace, budget }),
    authorize(actor) {
      const roles =
        operation.name === 'catalog.event.create'
          ? ['EVENT_OWNER']
          : ['EVENT_OWNER', 'ADMIN'];
      if (!roles.includes(actor.role)) throw new HttpError('FORBIDDEN');
    },
    handle: async (input, trace, actor, budget) => ({
      status: operation.status,
      body: operation.output.parse(
        await handlers[operation.name](input, actor, trace, budget),
      ),
    }),
  }));
  return createHttpApp({
    service: 'catalog',
    destination,
    clock,
    routes: [
      livenessRoute,
      ...routes,
      ...(publication
        ? publicationRoutes(publication, authenticateService, verify, fresh)
        : []),
      {
        ...inventoryAuthorityOperation,
        authenticateService,
        authenticate: async (request, trace, budget) =>
          fresh(await verify(userBearer(request)), { trace, budget }),
        authorize(actor) {
          if (!['EVENT_OWNER', 'ADMIN'].includes(actor.role))
            throw new HttpError('FORBIDDEN');
        },
        // eslint-disable-next-line no-unused-vars -- La lectura no usa la traza.
        handle: async (input, _trace, actor, budget) => ({
          status: 200,
          body: inventoryAuthorityOperation.output.parse(
            await events.inventoryAuthority(actor, input.params.id, budget),
          ),
        }),
      },
    ],
  });
}
