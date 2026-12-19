import { z } from 'zod';
import { eventQuerySchema, eventSchema } from './catalog-contract.js';
import { emptyQuerySchema } from './http-contract.js';
import { inventoryPrice, inventoryOutput } from './inventory-contract.js';
import { exactRevision, stableUuid } from './publication.js';

const id = z.strictObject({ id: stableUuid });
const states = z.enum(['PUBLISHED', 'DRAFT', 'FINISHED', 'CANCELLED']);
const publicEvent = eventSchema.omit({ owner_id: true }).extend({
  state: z.literal('PUBLISHED'),
});
const publicSummary = publicEvent.omit({ description: true, organizer: true });
export const availabilitySchema = z.discriminatedUnion('status', [
  z.strictObject({
    status: z.literal('OPEN'),
    sale_mode: z.enum(['PREPARING', 'MASS', 'DRAINING']).optional(),
    next_cursor: z.string().nullable(),
    zones: z.array(
      z.strictObject({
        id: stableUuid,
        zone_code: z.string(),
        mode: z.enum(['GENERAL', 'NUMBERED']),
        available: z.int().nonnegative(),
        seats: z.array(
          z.strictObject({ id: stableUuid, seat_code: z.string() }),
        ),
        price: inventoryPrice,
        price_revision: exactRevision,
        currency: z.literal('ARS'),
        scale: z.literal(2),
      }),
    ),
  }),
  z.strictObject({ status: z.enum(['CLOSED', 'PENDING', 'UNKNOWN']) }),
]);

export function saleOperation(name, method, path, output, options = {}) {
  const {
    input = {},
    status = 200,
    retry = method === 'GET' ? 'read' : 'never',
    errors = [],
    protected: requiresJwt = false,
  } = options;
  return {
    name,
    permission: name.replaceAll('.', ':'),
    method,
    path,
    output,
    status,
    retry,
    protected: requiresJwt,
    input: {
      ...(path.includes(':id') ? { params: id } : {}),
      query: emptyQuerySchema,
      ...input,
    },
    errors: [
      'INVALID_INPUT',
      'NOT_FOUND',
      'UNAUTHENTICATED',
      'AUTH_VERSION_STALE',
      'FORBIDDEN',
      'INTERNAL_ERROR',
      'DEPENDENCY_UNAVAILABLE',
      ...errors,
    ],
  };
}
export const publicList = saleOperation(
  'catalog.public.list',
  'GET',
  '/api/v1/events',
  z.strictObject({
    items: z.array(publicSummary).max(100),
    next_cursor: z.string().nullable(),
  }),
  { input: { query: eventQuerySchema } },
);
const searchText = z
  .string()
  .min(1)
  .refine((value) => !value.includes('\0'));
const searchDate = z.iso
  .datetime({ offset: true })
  .refine(
    (value) =>
      Number.isFinite(Date.parse(value)) &&
      !/\.\d{4}/.test(value) &&
      /^\d{4}-/.test(new Date(value).toISOString()) &&
      new Date(value).getUTCFullYear() > 0,
  )
  .transform((value) => new Date(value).toISOString());
const searchQuery = z
  .strictObject({
    category: searchText.optional(),
    organizer: searchText.optional(),
    participant: searchText.optional(),
    from: searchDate.optional(),
    to: searchDate.optional(),
    limit: z
      .string()
      .regex(/^(?:[1-9]|[1-4][0-9]|50)$/)
      .default('20'),
    cursor: z
      .string()
      .max(512)
      .regex(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]{43}$/)
      .optional(),
  })
  .superRefine(({ category, organizer, participant, from, to }, context) => {
    if (!(category || organizer || participant || from || to))
      context.addIssue({
        code: 'custom',
        message: 'Indique al menos un filtro de búsqueda.',
      });
    if (from && to) {
      const span = Date.parse(to) - Date.parse(from);
      if (span <= 0 || span > 366 * 86_400_000)
        context.addIssue({
          code: 'custom',
          path: ['to'],
          message: 'El intervalo debe ser positivo y de hasta 366 días.',
        });
    }
  });
export const publicSearch = saleOperation(
  'catalog.public.search',
  'GET',
  '/api/v1/events/search',
  z.strictObject({
    items: z
      .array(
        publicSummary
          .pick({
            id: true,
            title: true,
            category: true,
            venue: true,
            starts_at: true,
            display_tz: true,
            state: true,
            revision: true,
          })
          .extend({
            organizer: publicEvent.shape.organizer,
            score: z.int().min(0).max(18),
          }),
      )
      .max(50),
    next_cursor: z.string().max(512).nullable(),
  }),
  { input: { query: searchQuery } },
);
export const publicDetail = saleOperation(
  'catalog.public.detail',
  'GET',
  '/api/v1/events/:id',
  publicEvent,
);
export const catalogSale = saleOperation(
  'catalog.sale.read',
  'GET',
  '/internal/v1/events/:id/commercial-status',
  z.strictObject({
    id: stableUuid,
    state: states,
    revision: exactRevision,
    pending: z.boolean(),
  }),
);
export const inventoryPublic = saleOperation(
  'ticketing.inventory.public',
  'GET',
  '/internal/v1/events/:id/public-inventory',
  availabilitySchema,
  {
    input: {
      query: eventQuerySchema.extend({
        revision: exactRevision,
        pending: z.enum(['true', 'false']),
      }),
    },
  },
);
export const availability = saleOperation(
  'gateway.inventory.public',
  'GET',
  '/api/v1/events/:id/availability',
  availabilitySchema,
  { input: { query: eventQuerySchema } },
);
export const inventoryRead = saleOperation(
  'ticketing.inventory.read',
  'GET',
  '/api/v1/owner/events/:id/inventory',
  inventoryOutput.extend({
    revision: z.union([exactRevision, z.literal('0')]),
    next_cursor: z.string().nullable(),
  }),
  { protected: true, input: { query: eventQuerySchema } },
);

const quote = {
  zone_id: stableUuid,
  price: inventoryPrice,
  price_revision: exactRevision,
};
const requestLines = z
  .array(
    z.discriminatedUnion('mode', [
      z.strictObject({
        ...quote,
        mode: z.literal('GENERAL'),
        quantity: z.int().min(1).max(2147483647),
      }),
      z.strictObject({
        ...quote,
        mode: z.literal('NUMBERED'),
        seat_id: stableUuid,
        quantity: z.literal(1),
      }),
    ]),
  )
  .min(1)
  .max(40)
  .refine(
    (items) =>
      new Set(items.map((item) => item.seat_id ?? item.zone_id)).size ===
      items.length,
  );
const money = { currency: z.literal('ARS'), scale: z.literal(2) };
const frozenLine = z.strictObject({
  id: stableUuid,
  zone_id: stableUuid,
  seat_id: stableUuid.nullable(),
  mode: z.enum(['GENERAL', 'NUMBERED']),
  quantity: z.int().positive(),
  price_revision: exactRevision,
  unit_price: inventoryPrice,
  ...money,
});
export const reservation = z.strictObject({
  id: stableUuid,
  event_id: stableUuid,
  state: z.enum(['HELD', 'CONFIRMED', 'EXPIRED']),
  created_at: z.iso.datetime(),
  expires_at: z.iso.datetime(),
  lines: z.array(frozenLine),
  total: inventoryPrice,
  ...money,
});
const attempt = z.strictObject({
  attempt_ref: stableUuid,
  outcome: z.enum(['APPROVED', 'REJECTED']),
  purchase_id: stableUuid.nullable(),
});
const purchase = z.strictObject({
  id: stableUuid,
  event_id: stableUuid,
  reservation_id: stableUuid,
  total: inventoryPrice,
  ...money,
  confirmed_at: z.iso.datetime(),
  ticket_count: exactRevision,
});
const ticket = z.strictObject({
  id: stableUuid,
  event_id: stableUuid,
  purchase_id: stableUuid,
  zone_id: stableUuid,
  seat_id: stableUuid.nullable(),
  state: z.enum(['ACTIVE', 'INVALIDATED']),
  issued_at: z.iso.datetime(),
});
const writes = [
  'MALFORMED_JSON',
  'UNSUPPORTED_BODY',
  'BODY_TOO_LARGE',
  'CONFLICT',
  'RESULT_UNKNOWN',
  'SALE_DISABLED',
  'MASS_FLOW_REQUIRED',
];
export const reserve = saleOperation(
  'ticketing.reservation.create',
  'POST',
  '/api/v1/events/:id/reservations',
  reservation,
  {
    protected: true,
    status: 201,
    input: { body: z.strictObject({ lines: requestLines }) },
    errors: [...writes, 'PRICE_QUOTE_STALE'],
  },
);
export const reservationRead = saleOperation(
  'ticketing.reservation.read',
  'GET',
  '/api/v1/reservations/:id',
  reservation.extend({
    purchase: purchase.nullable(),
    attempts: z.array(attempt).max(20),
  }),
  { protected: true },
);
export const confirmationKey = z.string().regex(/^[!-~]{1,128}$/);
export const confirmPurchase = saleOperation(
  'ticketing.confirmation.create',
  'POST',
  '/api/v1/reservations/:id/confirmation',
  purchase,
  {
    protected: true,
    status: 201,
    retry: 'identified',
    input: {
      body: z.strictObject({
        attemptRef: stableUuid,
        contractVersion: z.literal(1),
        simulationCase: z.enum(['APPROVAL_PATH', 'DECLINE_PATH']),
      }),
      headers: {
        keys: ['idempotency-key'],
        schema: z.strictObject({ 'idempotency-key': confirmationKey }),
      },
    },
    errors: [
      ...writes,
      'RESERVATION_EXPIRED',
      'RESERVATION_ALREADY_PURCHASED',
      'IDEMPOTENCY_CONFLICT',
      'ATTEMPT_CONFLICT',
      'OPERATION_IN_PROGRESS',
      'PAYMENT_REJECTED',
    ],
  },
);
export const attemptRead = saleOperation(
  'ticketing.attempt.read',
  'GET',
  '/api/v1/reservations/:id/attempts/:attemptRef',
  attempt,
  {
    protected: true,
    input: { params: id.extend({ attemptRef: stableUuid }) },
    errors: ['ATTEMPT_NOT_FOUND'],
  },
);
export const purchaseRead = saleOperation(
  'ticketing.purchase.read',
  'GET',
  '/api/v1/me/purchases/:id',
  purchase,
  { protected: true },
);
export const ticketsRead = saleOperation(
  'ticketing.tickets.list',
  'GET',
  '/api/v1/me/tickets',
  z.strictObject({
    items: z.array(ticket).max(100),
    next_cursor: z.string().nullable(),
  }),
  { protected: true, input: { query: eventQuerySchema } },
);
export const ticketRead = saleOperation(
  'ticketing.tickets.detail',
  'GET',
  '/api/v1/me/tickets/:id',
  ticket,
  { protected: true },
);
export const customerSales = [
  reserve,
  reservationRead,
  confirmPurchase,
  attemptRead,
  purchaseRead,
  ticketsRead,
  ticketRead,
];

export const purchaseConfirmed = z
  .strictObject({
    event_id: stableUuid,
    type: z.literal('PurchaseConfirmed'),
    version: z.literal(1),
    aggregate_id: stableUuid,
    occurred_at: z.iso.datetime(),
    correlation_id: z.uuidv4(),
    causation_id: z.uuidv4().optional(),
    payload: z.strictObject({
      purchase_id: stableUuid,
      event_id: stableUuid,
      customer_id: stableUuid,
      purchase_lines: z.array(stableUuid).min(1),
    }),
  })
  .refine(
    ({ event_id, aggregate_id, payload }) =>
      event_id !== aggregate_id &&
      payload.purchase_id === aggregate_id &&
      new Set(payload.purchase_lines).size === payload.purchase_lines.length,
  );
export const purchaseConfirmedSubject = 'core.ticketing.purchase.confirmed.v1';
