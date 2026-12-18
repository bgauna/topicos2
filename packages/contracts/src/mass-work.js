import { z } from 'zod';
import { saleOperation, reserve, confirmPurchase } from './sales-contract.js';
import { exactRevision, stableUuid } from './publication.js';

export const workPhase = z.enum(['RESERVATION', 'CONFIRMATION']);
export const workState = z.enum([
  'PENDING',
  'RUNNING',
  'SUCCEEDED',
  'REJECTED',
  'EXPIRED',
  'CANCELLED',
]);
export const workSubject = 'work.ticketing.mass-sale.v1';
export const workStream = 'MASS_SALE_WORK';
export const workConsumer = 'MASS_SALE_WORKERS';
export const workMessage = z.strictObject({
  version: z.literal(1),
  messageId: stableUuid,
  workId: stableUuid,
  eventId: stableUuid,
  generation: exactRevision,
  phase: workPhase,
  seq: exactRevision,
});
export const workView = z.strictObject({
  work_id: stableUuid,
  event_id: stableUuid,
  generation: exactRevision,
  phase: workPhase,
  seq: exactRevision,
  state: workState,
  deadline: z.iso.datetime(),
  result: z.union([reserve.output, confirmPurchase.output]).nullable(),
  error_code: z.string().nullable(),
});
const errors = [
  ...new Set([
    ...reserve.errors,
    ...confirmPurchase.errors,
    'TURN_UNAVAILABLE',
    'WORK_BACKPRESSURE',
  ]),
];
function submit(name, path, body) {
  return {
    ...saleOperation(name, 'POST', path, workView, {
      protected: true,
      status: 202,
      retry: 'identified',
      input: {
        body: body.extend({ turn_id: stableUuid }),
        headers: confirmPurchase.input.headers,
      },
      errors,
    }),
    privateResponse: true,
    locationFor: ({ work_id }) => '/api/v1/mass-sale/requests/' + work_id,
  };
}
export const massReserve = submit(
  'ticketing.mass-work.reserve',
  '/api/v1/events/:id/mass-sale/reservation-requests',
  reserve.input.body,
);
export const massPurchase = submit(
  'ticketing.mass-work.purchase',
  '/api/v1/reservations/:id/mass-sale/purchase-requests',
  confirmPurchase.input.body,
);
export const massWorkRead = {
  ...saleOperation(
    'ticketing.mass-work.read',
    'GET',
    '/api/v1/mass-sale/requests/:workId',
    workView,
    {
      protected: true,
      input: { params: z.strictObject({ workId: stableUuid }) },
    },
  ),
  privateResponse: true,
};
export const massWorkRoutes = [massReserve, massPurchase, massWorkRead];

const position = z.strictObject({
  arrival_seq: exactRevision,
  customer_id: stableUuid,
  turn_id: stableUuid.nullable(),
  state: z.enum([
    'WAITING',
    'OFFERING',
    'TURNED',
    'ABANDONED',
    'EXPIRED',
    'CANCELLED',
    'COMPLETED',
  ]),
  valid_until: z.iso.datetime().nullable(),
});
export const positionsPage = z
  .strictObject({
    event_id: stableUuid,
    generation: exactRevision,
    from_seq: exactRevision,
    items: z.array(position).max(50),
  })
  .refine(
    (page) =>
      page.items.every(
        (item, index) =>
          BigInt(item.arrival_seq) === BigInt(page.from_seq) + BigInt(index),
      ),
    { message: 'El prefijo debe ser contiguo.' },
  );
export const waitingPositions = saleOperation(
  'waiting-room.positions.read',
  'GET',
  '/internal/v1/events/:id/mass-positions',
  positionsPage,
  {
    input: {
      query: z.strictObject({
        generation: exactRevision,
        from_seq: exactRevision,
      }),
    },
  },
);
