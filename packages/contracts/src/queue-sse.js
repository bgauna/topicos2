import { z } from 'zod';
import { saleOperation } from './sales-contract.js';
import { stableUuid, exactRevision } from './publication.js';

export const queueStates = z.enum([
  'WAITING',
  'OFFERING',
  'TURNED',
  'ABANDONED',
  'EXPIRED',
  'CANCELLED',
  'COMPLETED',
]);
export const terminalQueueState = (state) =>
  ['ABANDONED', 'EXPIRED', 'CANCELLED', 'COMPLETED'].includes(state);
export const queueSnapshot = z
  .strictObject({
    entryId: stableUuid,
    eventId: stableUuid,
    generation: exactRevision,
    state: queueStates,
    position: z.int().min(1).max(800).optional(),
    turnId: stableUuid.optional(),
    validUntil: z.iso.datetime().optional(),
    revision: z.union([z.literal('0'), exactRevision]),
    observedAt: z.iso.datetime(),
    reason: z.literal('ENTRY_TERMINATED').optional(),
  })
  .refine((value) => {
    if (['WAITING', 'OFFERING'].includes(value.state))
      return (
        value.position !== undefined &&
        !value.turnId &&
        !value.validUntil &&
        !value.reason
      );
    if (value.state === 'TURNED')
      return Boolean(
        value.turnId &&
        value.validUntil &&
        value.position === undefined &&
        !value.reason,
      );
    return (
      value.position === undefined &&
      !value.turnId &&
      !value.validUntil &&
      value.reason === 'ENTRY_TERMINATED'
    );
  });
const headers = z.strictObject({
  accept: z.literal('text/event-stream'),
  'last-event-id': z.string().max(128).optional(),
});
export const gatewayInstanceHeader = 'x-sse-gateway-instance';
export const queueStream = saleOperation(
  'waiting-room.queue.stream',
  'GET',
  '/api/v1/events/:id/queue/stream',
  queueSnapshot,
  {
    protected: true,
    retry: 'never',
    errors: ['SSE_LIMIT'],
    input: { headers: { keys: ['accept', 'last-event-id'], schema: headers } },
  },
);
export const internalQueueStream = {
  ...queueStream,
  input: {
    ...queueStream.input,
    headers: {
      keys: [...queueStream.input.headers.keys, gatewayInstanceHeader],
      schema: headers.extend({ [gatewayInstanceHeader]: stableUuid }),
    },
  },
};
export const sseLimits = Object.freeze({
  global: 400,
  instance: 200,
  event: 250,
  customerEvent: 2,
  customer: 4,
  leaseMs: 30000,
  renewMs: 10000,
  heartbeatMs: 15000,
  sessionMs: 300000,
  authMs: 10000,
  authDeadlineMs: 15000,
  positionMs: 2000,
  freshnessMs: 5000,
  bytes: 16384,
  drainMs: 5000,
  tickMs: 125,
});
export function snapshotFrame(value, event = 'snapshot') {
  const snapshot = queueSnapshot.parse(value);
  return (
    'id: ' +
    snapshot.generation +
    ':' +
    snapshot.revision +
    '\nevent: ' +
    event +
    '\ndata: ' +
    JSON.stringify(snapshot) +
    '\n\n'
  );
}
