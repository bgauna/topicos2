import { z } from 'zod';
import { saleOperation } from './sales-contract.js';
import { exactRevision, stableUuid, digestTuple } from './publication.js';

export const massGeneration = z.union([z.literal('0'), exactRevision]);
const mode = z.enum(['CONVENTIONAL', 'PREPARING', 'MASS', 'DRAINING']);
const capacity = z.int().min(1).max(800);
const pendingWrite = [
  'CONFLICT',
  'RESULT_UNKNOWN',
  'MALFORMED_JSON',
  'UNSUPPORTED_BODY',
  'BODY_TOO_LARGE',
];
const eventPath = '/api/v1/events/:id/queue';
const modePath = '/api/v1/admin/events/:id/mass-sale';
export const modeView = z.strictObject({
  mode,
  generation: massGeneration,
  capacity,
  operation_id: stableUuid.nullable(),
});
export const queueEntry = z.strictObject({
  id: stableUuid,
  event_id: stableUuid,
  generation: exactRevision,
  arrival_seq: exactRevision,
  state: z.enum([
    'WAITING',
    'OFFERING',
    'TURNED',
    'ABANDONED',
    'EXPIRED',
    'CANCELLED',
    'COMPLETED',
  ]),
  turn_id: stableUuid.nullable(),
  valid_until: z.iso.datetime().nullable(),
});
export const modeWrite = saleOperation(
  'waiting-room.mode.write',
  'PUT',
  modePath,
  modeView,
  {
    protected: true,
    status: 202,
    input: {
      body: z.strictObject({
        operation_id: stableUuid,
        expected_generation: massGeneration,
        enabled: z.boolean(),
        capacity: capacity.default(500),
      }),
    },
    errors: [...pendingWrite, 'SALE_DISABLED'],
  },
);
export const modeRead = saleOperation(
  'waiting-room.mode.read',
  'GET',
  modePath,
  modeView,
  { protected: true },
);
export const modeResult = saleOperation(
  'waiting-room.mode.result',
  'GET',
  modePath + '/:operationId',
  z.strictObject({
    status: z.enum(['PENDING', 'COMPLETED', 'REJECTED']),
    result: modeView,
  }),
  {
    protected: true,
    input: {
      params: z.strictObject({ id: stableUuid, operationId: stableUuid }),
    },
  },
);
export const queueJoin = {
  ...saleOperation(
    'waiting-room.queue.join',
    'POST',
    eventPath,
    queueEntry.extend({ reused: z.boolean() }),
    {
      protected: true,
      status: 201,
      errors: [...pendingWrite, 'QUEUE_FULL', 'SALE_DISABLED'],
    },
  ),
  statusFor: ({ reused }) => (reused ? 200 : 201),
};
export const queueRead = saleOperation(
  'waiting-room.queue.read',
  'GET',
  eventPath + '/me',
  queueEntry,
  { protected: true },
);
export const queueLeave = saleOperation(
  'waiting-room.queue.leave',
  'DELETE',
  eventPath + '/me',
  queueEntry,
  {
    protected: true,
    status: 202,
    errors: pendingWrite,
  },
);
export const waitingRoomPublic = [
  modeWrite,
  modeRead,
  modeResult,
  queueJoin,
  queueRead,
  queueLeave,
];

const proof = z.strictObject({
  mode,
  generation: massGeneration,
  open: z.boolean(),
});
const modeAction = z.strictObject({
  operation_id: stableUuid,
  expected_generation: massGeneration,
  generation: exactRevision,
  kind: z.enum(['PREPARE', 'OPEN', 'DRAIN', 'STOP']),
  digest: z.string().regex(/^[0-9a-f]{64}$/),
});
const massPath = '/internal/v1/events/:id/mass-mode';
export const massRead = saleOperation(
  'ticketing.mass.read',
  'GET',
  massPath,
  proof,
);
export const massWrite = saleOperation(
  'ticketing.mass.write',
  'PUT',
  massPath,
  proof.extend({ applied: z.boolean() }),
  { input: { body: modeAction }, errors: [...pendingWrite, 'SALE_DISABLED'] },
);
export const permitIdentity = z.strictObject({
  turn_id: stableUuid,
  customer_id: stableUuid,
  generation: exactRevision,
  arrival_seq: exactRevision,
});
const permitState = z.enum([
  'INSTALLED',
  'BOUND',
  'REVOKED',
  'EXPIRED',
  'CONSUMED',
]);
export const permitProof = permitIdentity.extend({
  state: permitState,
  revision: exactRevision,
  installed_revision: exactRevision.nullable(),
  valid_until: z.iso.datetime().nullable(),
});
const permitPath = '/internal/v1/events/:id/mass-permits';
export const permitWrite = saleOperation(
  'ticketing.mass.permit',
  'PUT',
  permitPath,
  permitProof,
  {
    input: {
      body: permitIdentity.extend({
        kind: z.enum(['GRANT', 'REVOKE']),
        digest: z.string().regex(/^[0-9a-f]{64}$/),
      }),
    },
    errors: [...pendingWrite, 'TURN_UNAVAILABLE'],
  },
);
export const permitRead = saleOperation(
  'ticketing.mass.inspect',
  'POST',
  permitPath + '/inspect',
  z.array(permitProof).max(24),
  {
    input: { body: z.strictObject({ turn_ids: z.array(stableUuid).max(24) }) },
    errors: pendingWrite,
  },
);
export const ticketingMassRoutes = [
  massRead,
  massWrite,
  permitWrite,
  permitRead,
];
export const modeDigest = (
  id,
  { operation_id, expected_generation, generation, kind },
) =>
  digestTuple([
    'mass-mode',
    1,
    id,
    operation_id,
    expected_generation,
    generation,
    kind,
  ]);
export const permitDigest = (
  id,
  { turn_id, customer_id, generation, arrival_seq, kind },
) =>
  digestTuple([
    'mass-permit',
    1,
    id,
    turn_id,
    customer_id,
    generation,
    arrival_seq,
    kind,
  ]);
