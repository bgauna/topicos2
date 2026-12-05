import { createHttpApp, HttpError } from '@ticketera/contracts/http';
import {
  emptyQuerySchema,
  livenessSchema,
} from '@ticketera/contracts/http-contract';
import {
  credentialsSchema,
  identityPaths,
  promotionInputSchema,
  userParamsSchema,
} from '@ticketera/contracts/identity';
import { userBearer } from '@ticketera/contracts/trust';
import { identityAuthentication } from './service-auth.js';

export function createApp({
  operations,
  clients = [],
  destination,
  clock,
} = {}) {
  const routes = [
    {
      method: 'get',
      path: '/health/live',
      name: 'health.live',
      input: { query: emptyQuerySchema },
      handle: () => ({
        status: 200,
        body: livenessSchema.parse({ status: 'ok' }),
      }),
    },
  ];
  if (operations) {
    const authenticateService = identityAuthentication(clients);
    routes.push(
      {
        method: 'post',
        path: identityPaths.register,
        name: 'identity.register',
        authenticateService,
        input: { query: emptyQuerySchema, body: credentialsSchema },
        // eslint-disable-next-line no-unused-vars -- La operación usa solo entrada y presupuesto.
        handle: async ({ body }, _trace, _actor, budget) => ({
          status: 201,
          body: await operations.register(body, budget),
        }),
      },
      {
        method: 'post',
        path: identityPaths.login,
        name: 'identity.login',
        authenticateService,
        input: { query: emptyQuerySchema, body: credentialsSchema },
        // eslint-disable-next-line no-unused-vars -- La operación usa solo entrada y presupuesto.
        handle: async ({ body }, _trace, _actor, budget) => ({
          status: 200,
          body: await operations.login(body, budget),
        }),
      },
      {
        method: 'patch',
        path: identityPaths.promote,
        name: 'identity.promote',
        authenticateService,
        input: {
          params: userParamsSchema,
          query: emptyQuerySchema,
          body: promotionInputSchema,
        },
        // eslint-disable-next-line no-unused-vars -- La autenticación no utiliza la traza.
        authenticate: (request, _trace, budget) =>
          operations.authenticate(userBearer(request), budget),
        authorize: (actor) => {
          if (actor.role !== 'ADMIN') throw new HttpError('FORBIDDEN');
        },
        // eslint-disable-next-line no-unused-vars -- La operación no utiliza la traza.
        handle: async ({ params, body }, _trace, actor, budget) => ({
          status: 200,
          body: await operations.promote(params.id, actor, body.role, budget),
        }),
      },
      {
        method: 'get',
        path: identityPaths.authorization,
        name: 'identity.authorization',
        input: { params: userParamsSchema, query: emptyQuerySchema },
        authenticateService,
        // eslint-disable-next-line no-unused-vars -- La operación usa solo entrada y presupuesto.
        handle: async ({ params }, _trace, _actor, budget) => ({
          status: 200,
          body: await operations.privileges(params.id, budget),
        }),
      },
    );
  }
  return createHttpApp({ service: 'identity', routes, destination, clock });
}
