import { HttpError } from '@ticketera/contracts/http';
import { userBearer } from '@ticketera/contracts/trust';
import { routePath } from '@ticketera/contracts/publication';
import { catalogSale, customerSales } from '@ticketera/contracts/sales';

export function customerRoutes(
  { reservations, purchases, history },
  { authenticateService, verify, fresh, catalog },
) {
  async function catalogStatus(id, trace, budget) {
    const status = await catalog(catalogSale, {
      path: routePath(catalogSale, { id }),
      correlationId: trace.correlationId,
      budget,
      retry: false,
    });
    if (status.id !== id) throw new HttpError('DEPENDENCY_UNAVAILABLE');
    return status;
  }
  const handlers = {
    'ticketing.reservation.create': async (
      input,
      trace,
      actor,
      budget,
      onCommit,
    ) => {
      const authority = await catalogStatus(input.params.id, trace, budget);
      if (authority.state !== 'PUBLISHED') throw new HttpError('SALE_DISABLED');
      return reservations.create(
        authority,
        actor,
        input.body,
        budget,
        onCommit,
      );
    },
    'ticketing.confirmation.create': async (
      input,
      trace,
      actor,
      budget,
      onCommit,
    ) => {
      const id = input.params.id;
      const { eventId, knownAttempt } = await reservations.confirmationContext(
        id,
        actor,
        input.body.attemptRef,
        budget,
      );
      let authority;
      if (!knownAttempt) {
        try {
          authority = await catalogStatus(eventId, trace, budget);
        } catch (error) {
          // Un competidor puede haber confirmado el intento desde la prelectura.
          if (
            !(error instanceof HttpError) ||
            !['DEPENDENCY_UNAVAILABLE', 'NOT_FOUND', 'INTERNAL_ERROR'].includes(
              error.code,
            )
          )
            throw error;
        }
      }
      const result = await purchases.confirm({
        id,
        eventId,
        actor,
        authority,
        key: input.headers['idempotency-key'],
        input: input.body,
        budget,
        onCommit,
        trace,
      });
      if (result.status === 422) throw new HttpError('PAYMENT_REJECTED');
      return result.body;
    },
    // eslint-disable-next-line no-unused-vars -- Las consultas propietarias no emiten hechos.
    'ticketing.reservation.read': (input, _trace, actor, budget) =>
      history.reservation(input.params.id, actor, budget),
    // eslint-disable-next-line no-unused-vars -- Las consultas propietarias no emiten hechos.
    'ticketing.attempt.read': (input, _trace, actor, budget) =>
      history.attempt(input.params.id, input.params.attemptRef, actor, budget),
    // eslint-disable-next-line no-unused-vars -- Las consultas propietarias no emiten hechos.
    'ticketing.purchase.read': (input, _trace, actor, budget) =>
      history.purchase(input.params.id, actor, budget),
    // eslint-disable-next-line no-unused-vars -- Las consultas propietarias no emiten hechos.
    'ticketing.tickets.list': (input, _trace, actor, budget) =>
      history.tickets(input.query, actor, budget),
    // eslint-disable-next-line no-unused-vars -- Las consultas propietarias no emiten hechos.
    'ticketing.tickets.detail': (input, _trace, actor, budget) =>
      history.ticket(input.params.id, actor, budget),
  };
  return customerSales.map((operation) => ({
    ...operation,
    budget: true,
    authenticateService,
    authenticate: async (request, trace, budget) =>
      fresh(await verify(userBearer(request)), { trace, budget }),
    authorize(actor) {
      if (actor.role !== 'CLIENT') throw new HttpError('FORBIDDEN');
    },
    async handle(input, trace, actor, budget, onCommit) {
      return {
        status: operation.status,
        body: operation.output.parse(
          await handlers[operation.name](
            input,
            trace,
            actor.id,
            budget,
            onCommit,
          ),
        ),
      };
    },
  }));
}
