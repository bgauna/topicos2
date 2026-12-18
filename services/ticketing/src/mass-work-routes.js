import { HttpError } from '@ticketera/contracts/http';
import { userBearer } from '@ticketera/contracts/trust';
import {
  massWorkRoutes,
  massPurchase,
  massWorkRead,
} from '@ticketera/contracts/mass-work';
import { catalogSale } from '@ticketera/contracts/sales';
import { routePath } from '@ticketera/contracts/publication';

export function massWorkHttpRoutes(
  store,
  { authenticateService, verify, fresh, catalog },
) {
  return massWorkRoutes.map((operation) => ({
    ...operation,
    budget: true,
    authenticateService,
    async authenticate(request, trace, budget) {
      const claims = await verify(userBearer(request));
      const actor = await fresh(claims, { trace, budget });
      return { actor, authExp: claims.exp };
    },
    authorize({ actor }) {
      if (actor.role !== 'CLIENT') throw new HttpError('FORBIDDEN');
    },
    async handle(input, trace, { actor, authExp }, budget, onCommit) {
      if (operation === massWorkRead)
        return {
          status: 200,
          body: await store.read(input.params.workId, actor.id, budget),
        };
      const confirmation = operation === massPurchase;
      const request = {
        actor,
        authExp,
        trace,
        phase: confirmation ? 'CONFIRMATION' : 'RESERVATION',
        resource: input.params.id,
        body: input.body,
        key: input.headers['idempotency-key'],
      };
      const prior = await store.replay(request, budget);
      if (prior) return { status: 202, body: prior };
      request.eventId = confirmation
        ? await store.context(input.params.id, actor.id, budget)
        : input.params.id;
      request.authority = await catalog(catalogSale, {
        path: routePath(catalogSale, { id: request.eventId }),
        correlationId: trace.correlationId,
        budget,
        retry: false,
      });
      if (request.authority.id !== request.eventId)
        throw new HttpError('DEPENDENCY_UNAVAILABLE');
      return {
        status: 202,
        body: await store.receive(request, budget, onCommit),
      };
    },
  }));
}
