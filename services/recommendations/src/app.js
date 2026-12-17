import { createHttpApp, HttpError } from '@ticketera/contracts/http';
import {
  createFreshAuthorization,
  requireResourceAccess,
} from '@ticketera/contracts/authorization';
import { createJwtVerifier } from '@ticketera/contracts/jwt';
import { createInternalClient } from '@ticketera/contracts/transport';
import { livenessRoute } from '@ticketera/contracts/liveness';
import {
  createServiceAuthentication,
  userBearer,
} from '@ticketera/contracts/trust';
import {
  recommendationsOperations,
  rankingRead,
  preferencesRead,
  rejectSubjectHeaders,
} from '@ticketera/contracts/recommendations';
import { validateCategories } from './preferences.js';

export function createApp({
  config,
  preferences,
  ranking,
  categoryDirectory,
  destination,
  clock,
  now,
}) {
  if (
    config.clients.some(
      ({ token }) => token === config.identity.credential.token,
    )
  )
    throw new Error(
      'Recommendations requiere credenciales distintas por destino.',
    );
  const verify = createJwtVerifier(config.jwt, now);
  const fresh = createFreshAuthorization(createInternalClient(config.identity));
  const acl = Object.fromEntries(
    recommendationsOperations.map((op) => [
      op.name,
      {
        method: op.method,
        receiver: 'recommendations',
        permission: op.permission,
        senders: ['api-gateway'],
      },
    ]),
  );
  const authenticateService = createServiceAuthentication(
    'recommendations',
    config.clients,
    acl,
  );
  return createHttpApp({
    service: 'recommendations',
    destination,
    clock,
    routes: [
      livenessRoute,
      ...recommendationsOperations.map((op) => ({
        ...op,
        budget: true,
        authenticateService,
        async authenticate(request, trace, budget) {
          rejectSubjectHeaders(request);
          const actor = await fresh(await verify(userBearer(request)), {
            trace,
            budget,
          });
          requireResourceAccess(actor, ['CLIENT']);
          return actor;
        },
        async handle({ body }, trace, actor, budget, onSend) {
          if (op === rankingRead) {
            if (!ranking) throw new HttpError('DEPENDENCY_UNAVAILABLE');
            return {
              status: op.status,
              body: op.output.parse(await ranking.read(actor.id, budget)),
            };
          }
          if (op === preferencesRead)
            return { status: 200, body: await preferences.read(actor.id) };
          await validateCategories(body.categories, categoryDirectory, {
            trace,
            budget,
          });
          budget.require();
          onSend();
          return {
            status: 200,
            body: await preferences.replace(actor.id, body.categories, budget),
          };
        },
      })),
    ],
  });
}
