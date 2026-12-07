import {
  commandAuthorization,
  commandGet,
  commandPut,
  routePath,
  saleStatus,
} from '@ticketera/contracts/publication';

export function saleCommandRoutes(commands, authenticateService, catalog) {
  return [commandPut, commandGet, saleStatus].map((operation) => ({
    ...operation,
    budget: true,
    authenticateService,
    // eslint-disable-next-line no-unused-vars -- Catalog autenticado es el único emisor.
    async handle(input, trace, _actor, budget, onCommit) {
      const { id, commandId } = input.params;
      const authorize = (operationId) =>
        catalog(commandAuthorization, {
          path: routePath(commandAuthorization, { id, operationId, commandId }),
          correlationId: trace.correlationId,
          budget,
          retry: false,
        });
      const body =
        operation === commandPut
          ? await commands.put(id, commandId, input.body, {
              authorize,
              budget,
              onCommit,
            })
          : operation === commandGet
            ? await commands.lookup(id, commandId, budget)
            : await commands.status(id, budget);
      return { status: 200, body: operation.output.parse(body) };
    },
  }));
}
