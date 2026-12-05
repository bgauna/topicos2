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
import { createServiceAuthentication, userBearer } from './service-auth.js';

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
    const serviceAuthentication = createServiceAuthentication(clients);
    routes.push(
      {
        method: 'post',
        path: identityPaths.register,
        name: 'identity.register',
        input: { query: emptyQuerySchema, body: credentialsSchema },
        handle: async ({ body }) => ({
          status: 201,
          body: await operations.register(body),
        }),
      },
      {
        method: 'post',
        path: identityPaths.login,
        name: 'identity.login',
        input: { query: emptyQuerySchema, body: credentialsSchema },
        handle: async ({ body }) => ({
          status: 200,
          body: await operations.login(body),
        }),
      },
      {
        method: 'patch',
        path: identityPaths.promote,
        name: 'identity.promote',
        input: {
          params: userParamsSchema,
          query: emptyQuerySchema,
          body: promotionInputSchema,
        },
        authenticate: (request) => operations.authenticate(userBearer(request)),
        authorize: (actor) => {
          if (actor.role !== 'ADMIN') throw new HttpError('FORBIDDEN');
        },
        // eslint-disable-next-line no-unused-vars -- El segundo argumento del adaptador es la traza.
        handle: async ({ params, body }, _trace, actor) => ({
          status: 200,
          body: await operations.promote(params.id, actor, body.role),
        }),
      },
      {
        method: 'get',
        path: identityPaths.authorization,
        name: 'identity.authorization',
        input: { params: userParamsSchema, query: emptyQuerySchema },
        authenticate: serviceAuthentication,
        handle: async ({ params }) => ({
          status: 200,
          body: await operations.privileges(params.id),
        }),
      },
    );
  }
  return createHttpApp({ service: 'identity', routes, destination, clock });
}
