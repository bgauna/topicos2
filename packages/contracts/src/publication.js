import { createHash } from 'node:crypto';
import { z } from 'zod';
import { emptyQuerySchema } from './http-contract.js';
import { inventoryInput } from './inventory-contract.js';

export const stableUuid = z.uuid().toLowerCase();
export const exactRevision = z
  .string()
  .max(19, { abort: true })
  .regex(/^[1-9][0-9]*(?![\s\S])/, { abort: true })
  .refine((value) => BigInt(value) <= 9223372036854775807n);
const generation = z.union([z.literal('0'), exactRevision]);
const hash = z.string().regex(/^[0-9a-f]{64}$/);
const phase = z.enum(['PREPARE', 'OPEN', 'CLOSE']);
const operationType = z.enum([
  'PUBLISH',
  'TEMPORARY_CLOSE',
  'FINISH',
  'CANCEL',
  'CRITICAL_INVENTORY_CHANGE',
  'REOPEN',
]);
const ids = { id: stableUuid };
export const operationParams = z.strictObject({
  ...ids,
  operationId: stableUuid,
});
export const commandParams = z.strictObject({ ...ids, commandId: stableUuid });
export const authorizationParams = operationParams.extend({
  commandId: stableUuid,
});
export const publicationInput = z
  .strictObject({
    operation: operationType,
    expected_revision: exactRevision,
    payload: z.union([z.strictObject({}), inventoryInput]),
  })
  .refine(
    ({ operation, payload }) =>
      (operation === 'CRITICAL_INVENTORY_CHANGE') === 'zones' in payload,
  );
export const commandInput = z
  .strictObject({
    operation_id: stableUuid,
    operation: operationType,
    generation: exactRevision,
    phase,
    revision: exactRevision,
    intent_digest: hash,
    digest: hash,
  })
  .refine(({ operation, phase }) => {
    if (operation === 'CRITICAL_INVENTORY_CHANGE') return true;
    if (operation === 'PUBLISH' || operation === 'REOPEN')
      return phase !== 'CLOSE';
    return phase === 'CLOSE';
  });
export const publicationEvidence = z.strictObject({
  event_id: stableUuid,
  operation_id: stableUuid,
  generation: exactRevision,
  revision: exactRevision,
  fact_id: stableUuid,
  preparation_id: stableUuid,
  structure_digest: hash,
});
export const currentSale = z.strictObject({
  event_id: stableUuid,
  generation,
  gate: z.enum(['OPEN', 'CLOSED']),
  prepared_revision: exactRevision.nullable(),
  authorized_revision: exactRevision.nullable(),
});
export const commandReceipt = z.strictObject({
  command_id: stableUuid,
  event_id: stableUuid,
  operation_id: stableUuid,
  generation: exactRevision,
  revision: exactRevision,
  phase,
  outcome: z.enum(['APPLIED', 'REJECTED']),
  structure_digest: hash.nullable(),
  rejection_code: z.literal('EVENT_HAS_CONFIRMED_SALES').optional(),
});
export const commandResponse = z.strictObject({
  receipt: commandReceipt,
  current: currentSale,
});
export const authorizedCommand = z.strictObject({
  event_id: stableUuid,
  command_id: stableUuid,
  owner_id: stableUuid,
  command: commandInput,
  requester_id: stableUuid,
  requester_role: z.enum(['EVENT_OWNER', 'ADMIN']),
  auth_version: exactRevision,
  authorized_at: z.iso.datetime(),
  publication: publicationEvidence.nullable(),
  change: inventoryInput.optional(),
});
export const publicationResponse = z.strictObject({
  event_id: stableUuid,
  operation_id: stableUuid,
  generation: exactRevision,
  phase: z.enum([
    'PREPARING',
    'PREPARED',
    'CLOSING',
    'PUBLISHED',
    'COMPLETED',
    'REJECTED',
  ]),
  catalog: z.strictObject({
    state: z.enum(['DRAFT', 'PUBLISHED', 'CANCELLED', 'FINISHED']),
    revision: exactRevision,
  }),
  preparation: commandReceipt.nullable(),
  opening: commandReceipt.nullable(),
  closing: commandReceipt.nullable().optional(),
  current: currentSale.nullable(),
});

export const publicationDigest = (id, expected) =>
  digestTuple(['PUBLISH', 1, id, expected, []]);
export function intentDigest(id, { operation, expected_revision, payload }) {
  if (operation === 'PUBLISH') return publicationDigest(id, expected_revision);
  return digestTuple([
    operation,
    1,
    id,
    expected_revision,
    'zones' in payload
      ? [
          payload.expected_revision,
          payload.zones.map((zone) => [
            zone.zone_code,
            zone.price,
            zone.mode ?? null,
            zone.capacity ?? null,
            zone.seats?.map(({ seat_code, enabled }) => [seat_code, enabled]) ??
              null,
          ]),
        ]
      : [],
  ]);
}
export const saleCommandDigest = (id, commandId, command) =>
  digestTuple([
    'SALE_COMMAND',
    1,
    id,
    commandId,
    command.operation_id,
    command.operation,
    command.generation,
    command.phase,
    command.revision,
    command.intent_digest,
  ]);
export function digestTuple(tuple) {
  return createHash('sha256')
    .update(JSON.stringify(tuple), 'utf8')
    .digest('hex');
}
const errors = [
  'INVALID_INPUT',
  'UNAUTHENTICATED',
  'AUTH_VERSION_STALE',
  'FORBIDDEN',
  'NOT_FOUND',
  'CONFLICT',
  'OPERATION_CONFLICT',
  'EVENT_HAS_CONFIRMED_SALES',
  'DEPENDENCY_UNAVAILABLE',
  'INTERNAL_ERROR',
  'RESULT_UNKNOWN',
];
const writeErrors = [
  ...errors,
  'BODY_TOO_LARGE',
  'MALFORMED_JSON',
  'UNSUPPORTED_BODY',
];
const operations = '/api/v1/owner/events/:id/operations/:operationId';
const commands = '/internal/v1/events/:id/commands/:commandId';
function operation(name, permission, method, path, params, output, body) {
  return {
    name,
    permission,
    method,
    path,
    status: 200,
    input: { params, query: emptyQuerySchema, ...(body ? { body } : {}) },
    output,
    errors: body ? writeErrors : errors,
    retry: body ? 'identified' : 'read',
  };
}
export const publicationPut = {
  ...operation(
    'catalog.publication.put',
    'catalog:publication:write',
    'PUT',
    operations,
    operationParams,
    publicationResponse,
    publicationInput,
  ),
  statusFor: (body) =>
    ['COMPLETED', 'REJECTED'].includes(body.phase) ? 200 : 202,
};
export const publicationGet = operation(
  'catalog.publication.get',
  'catalog:publication:read',
  'GET',
  operations,
  operationParams,
  publicationResponse,
);
export const commandAuthorization = operation(
  'catalog.command.authorization',
  'catalog:command:authorize',
  'GET',
  '/internal/v1/events/:id/operations/:operationId/commands/:commandId/authorization',
  authorizationParams,
  authorizedCommand,
);
export const commandPut = operation(
  'ticketing.command.put',
  'ticketing:command:write',
  'PUT',
  commands,
  commandParams,
  commandResponse,
  commandInput,
);
export const commandGet = operation(
  'ticketing.command.get',
  'ticketing:command:read',
  'GET',
  commands,
  commandParams,
  commandResponse,
);
export const saleStatus = operation(
  'ticketing.sale.status',
  'ticketing:sale:read',
  'GET',
  '/internal/v1/events/:id/sale-status',
  z.strictObject(ids),
  currentSale,
);
export function routePath(operation, params) {
  return operation.path.replace(
    /:([a-zA-Z]+)/g,
    (match, name) => params[name] ?? match,
  );
}
