import { HttpError } from '@ticketera/contracts/http';
import { userBearer } from '@ticketera/contracts/trust';
import { routePath } from '@ticketera/contracts/publication';
import {
  refundDateFence,
  refundDateGate,
  refundDateRead,
  refundDecision,
  refundHistory,
  refundList,
  refundRequest,
  refundRoutes,
} from '@ticketera/contracts/refunds';

export function ticketingRefundRoutes(
  refunds,
  dates,
  { authenticateService, verify, fresh, catalog },
) {
  const common = { authenticateService, budget: true };
  const behavior = {
    [refundRequest.name]: (
      { params, headers },
      trace,
      actor,
      budget,
      onCommit,
    ) =>
      refunds.request(
        params.id,
        actor.id,
        headers['idempotency-key'],
        budget,
        onCommit,
        async (eventId) => {
          let proof;
          try {
            proof = await catalog(refundDateRead, {
              path: routePath(refundDateRead, { id: eventId }),
              budget,
              retry: false,
              correlationId: trace.correlationId,
            });
          } catch (error) {
            if (error.code === 'NOT_FOUND')
              throw new HttpError('DEPENDENCY_UNAVAILABLE');
            throw error;
          }
          return dates.reconcile(eventId, proof, budget);
        },
      ),
    // eslint-disable-next-line no-unused-vars -- Las lecturas no requieren la traza.
    [refundHistory.name]: ({ params }, _trace, actor, budget) =>
      refunds.history(params.id, actor.id, budget),
    // eslint-disable-next-line no-unused-vars -- Las lecturas no requieren la traza.
    [refundList.name]: ({ query }, _trace, actor, budget) =>
      refunds.list(query, actor.id, budget),
    [refundDecision.name]: ({ params, body }, trace, actor, budget, onCommit) =>
      refunds.decide(params.id, actor.id, body, budget, onCommit, trace),
  };
  return [
    ...refundRoutes.map((op) => ({
      ...op,
      ...common,
      authenticate: async (request, trace, budget) =>
        fresh(await verify(userBearer(request)), { trace, budget }),
      authorize(actor) {
        const role =
          op === refundRequest || op === refundHistory ? 'CLIENT' : 'ADMIN';
        if (actor.role !== role) throw new HttpError('FORBIDDEN');
      },
      async handle(input, trace, actor, budget, onCommit) {
        const result = await behavior[op.name](
          input,
          trace,
          actor,
          budget,
          onCommit,
        );
        return { status: op.status, body: op.output.parse(result) };
      },
    })),
    {
      ...refundDateGate,
      ...common,
      // eslint-disable-next-line no-unused-vars -- Solo se utiliza la ACL de servicio.
      async handle({ params }, _trace, _actor, budget) {
        return {
          status: 200,
          body: refundDateGate.output.parse(
            await dates.gate(params.id, budget),
          ),
        };
      },
    },
    {
      ...refundDateFence,
      ...common,
      // eslint-disable-next-line no-unused-vars -- Solo se utiliza la ACL de servicio.
      async handle({ params, body }, _trace, _actor, budget, onCommit) {
        const result = await dates.transition(
          params.id,
          body,
          budget,
          onCommit,
        );
        return { status: 200, body: refundDateFence.output.parse(result) };
      },
    },
  ];
}
