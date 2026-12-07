import {
  publicationPut,
  publicationGet,
  commandAuthorization,
} from '@ticketera/contracts/publication';
import { HttpError } from '@ticketera/contracts/http';
import { userBearer } from '@ticketera/contracts/trust';

export function publicationRoutes(
  workflow,
  authenticateService,
  verify,
  fresh,
) {
  const interactive = [publicationPut, publicationGet].map((operation) => ({
    ...operation,
    budget: true,
    authenticateService,
    async authenticate(request, trace, budget) {
      return fresh(await verify(userBearer(request)), { trace, budget });
    },
    authorize(actor) {
      if (!['ADMIN', 'EVENT_OWNER'].includes(actor.role))
        throw new HttpError('FORBIDDEN');
    },
    async handle(input, trace, actor, budget, onCommit) {
      const { id, operationId } = input.params;
      const body =
        operation.method === 'PUT'
          ? await workflow.put(
              id,
              operationId,
              input.body,
              actor,
              trace,
              budget,
              onCommit,
            )
          : await workflow.get(id, operationId, actor, trace, budget);
      if (operation.method === 'PUT' && body.closing?.rejection_code)
        throw new HttpError(body.closing.rejection_code);
      return {
        status: operation.statusFor?.(body) ?? 200,
        body: operation.output.parse(body),
      };
    },
  }));
  return [
    ...interactive,
    {
      ...commandAuthorization,
      authenticateService,
      // eslint-disable-next-line no-unused-vars -- La consulta interna conserva la traza del salto.
      async handle(input, _trace, _actor, budget) {
        const { id, operationId, commandId } = input.params;
        const body = await workflow.authorization(
          id,
          operationId,
          commandId,
          budget,
        );
        return { status: 200, body: commandAuthorization.output.parse(body) };
      },
    },
  ];
}
