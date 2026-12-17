import { z } from 'zod';
import { saleOperation, confirmationKey } from './sales-contract.js';
import { stableUuid, exactRevision } from './publication.js';
import { inventoryPrice } from './inventory-contract.js';

const state = z.enum(['PENDING', 'APPROVED', 'REJECTED']);
const reason = z.enum(['ELIGIBLE', 'NOT_ELIGIBLE', 'INCONSISTENT']);
const refund = z.strictObject({
  id: stableUuid,
  ticket_id: stableUuid,
  state,
  requested_at: z.iso.datetime(),
  decided_at: z.iso.datetime().nullable(),
  reason: reason.nullable(),
  reimbursement: z
    .strictObject({
      amount: inventoryPrice,
      currency: z.literal('ARS'),
      scale: z.literal(2),
    })
    .nullable(),
});
const customerPath = '/api/v1/tickets/:id/refunds';
const adminPath = '/api/v1/admin/refunds';
const writeErrors = [
  'CONFLICT',
  'RESULT_UNKNOWN',
  'MALFORMED_JSON',
  'UNSUPPORTED_BODY',
  'BODY_TOO_LARGE',
];
export const refundRequest = saleOperation(
  'ticketing.refund.request',
  'POST',
  customerPath,
  refund,
  {
    protected: true,
    status: 201,
    input: {
      headers: {
        keys: ['idempotency-key'],
        schema: z.strictObject({ 'idempotency-key': confirmationKey }),
      },
    },
    errors: [...writeErrors, 'IDEMPOTENCY_CONFLICT', 'REFUND_WINDOW_CLOSED'],
  },
);
export const refundHistory = saleOperation(
  'ticketing.refund.history',
  'GET',
  customerPath,
  z.strictObject({ items: z.array(refund).max(25) }),
  { protected: true },
);
export const refundList = saleOperation(
  'ticketing.refund.list',
  'GET',
  adminPath,
  z.strictObject({
    items: z.array(refund).max(100),
    next_cursor: z.string().max(320).nullable(),
  }),
  {
    protected: true,
    input: {
      query: z.strictObject({
        status: state.optional(),
        limit: z
          .string()
          .regex(/^(?:[1-9][0-9]?|100)$/)
          .default('25'),
        cursor: z.string().min(1).max(320).optional(),
      }),
    },
  },
);
export const refundDecision = saleOperation(
  'ticketing.refund.decide',
  'POST',
  adminPath + '/:id/decision',
  refund,
  {
    protected: true,
    input: {
      body: z.discriminatedUnion('decision', [
        z.strictObject({
          decision: z.literal('APPROVE'),
          reason: z.literal('ELIGIBLE'),
        }),
        z.strictObject({
          decision: z.literal('REJECT'),
          reason: z.enum(['NOT_ELIGIBLE', 'INCONSISTENT']),
        }),
      ]),
    },
    errors: writeErrors,
  },
);
export const refundRoutes = [
  refundRequest,
  refundHistory,
  refundList,
  refundDecision,
];

const dateProjection = z.strictObject({
  id: stableUuid,
  starts_at: z.iso.datetime({ precision: 3 }),
  revision: exactRevision,
  pending: z.boolean(),
});
export const refundDateRead = saleOperation(
  'catalog.refund-date.read',
  'GET',
  '/internal/v1/events/:id/refund-date',
  dateProjection,
);
const dateIntent = z.strictObject({
  operation_id: stableUuid,
  owner_id: stableUuid,
  starts_at: z.iso.datetime({ precision: 3 }),
  old_starts_at: z.iso.datetime({ precision: 3 }),
  old_revision: exactRevision,
  new_revision: exactRevision,
  generation: z.string().regex(/^(?:0|[1-9][0-9]{0,18})$/),
});
export const refundDateFence = saleOperation(
  'ticketing.refund-date.fence',
  'PUT',
  '/internal/v1/events/:id/refund-date',
  z.strictObject({ state: z.enum(['FENCED', 'APPLIED', 'ABORTED']) }),
  {
    input: {
      body: dateIntent.extend({ phase: z.enum(['FENCE', 'APPLY', 'ABORT']) }),
    },
    errors: writeErrors,
  },
);
export const refundDateGate = saleOperation(
  'ticketing.refund-date.gate',
  'GET',
  '/internal/v1/events/:id/refund-date',
  z.strictObject({ generation: dateIntent.shape.generation }),
);
export const refundConfirmedSubject = 'core.ticketing.refund.confirmed.v1';
export const refundConfirmed = z
  .strictObject({
    event_id: stableUuid,
    type: z.literal('RefundConfirmed'),
    version: z.literal(1),
    aggregate_id: stableUuid,
    revision: z.literal('1'),
    occurred_at: z.iso.datetime(),
    correlation_id: z.uuidv4(),
    causation_id: z.uuidv4().optional(),
    payload: z.strictObject({
      ticket_id: stableUuid,
      purchase_id: stableUuid,
      event_id: stableUuid,
    }),
  })
  .refine(
    ({ event_id, aggregate_id, payload }) =>
      new Set([
        event_id,
        aggregate_id,
        payload.ticket_id,
        payload.purchase_id,
        payload.event_id,
      ]).size === 5,
  );
