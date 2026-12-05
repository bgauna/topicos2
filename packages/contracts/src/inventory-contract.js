import { z } from 'zod';
import { emptyQuerySchema } from './http-contract.js';

export const maxInventoryBigint = 9223372036854775807n;
const integer = z
  .string()
  .max(19, { abort: true })
  .regex(/^(0|[1-9][0-9]*)(?![\s\S])/, { abort: true })
  .refine((value) => BigInt(value) <= maxInventoryBigint);
const positiveRevision = integer.refine((value) => value !== '0');
const quantity = z.int().min(0).max(2147483647);
const code = z
  .string()
  .min(1)
  .max(64)
  .refine(
    (value) => value === value.trim() && !/[\u0000-\u001f\u007f]/u.test(value),
  );
export function minorUnits(price) {
  const [units, cents] = price.split('.');
  return BigInt(units) * 100n + BigInt(cents);
}
export function decimalPrice(minor) {
  const value = BigInt(minor);
  return (
    (value / 100n).toString() + '.' + (value % 100n).toString().padStart(2, '0')
  );
}
export const inventoryPrice = z
  .string()
  .max(20, { abort: true })
  .regex(/^(0|[1-9][0-9]*)\.[0-9]{2}(?![\s\S])/, { abort: true })
  .refine((value) => {
    const minor = minorUnits(value);
    return minor >= 1n && minor <= maxInventoryBigint;
  });
const seat = z.strictObject({ seat_code: code, enabled: z.boolean() });
const zone = { zone_code: code, price: inventoryPrice };
const unique = (items, field) =>
  new Set(items.map((item) => item[field])).size === items.length;
const seats = z
  .array(seat)
  .max(80)
  .refine((items) => unique(items, 'seat_code'));
const draftZone = z.discriminatedUnion('mode', [
  z.strictObject({ ...zone, mode: z.literal('GENERAL'), capacity: quantity }),
  z.strictObject({
    ...zone,
    mode: z.literal('NUMBERED'),
    seats: seats.optional(),
  }),
]);
const editPrice = z.strictObject(zone);
export const inventoryInput = z.strictObject({
  expected_revision: integer,
  zones: z
    .array(z.union([draftZone, editPrice]))
    .min(1)
    .max(20)
    .refine((items) => unique(items, 'zone_code')),
});
const durableSeatList = z.array(seat.extend({ id: z.uuid() }));
const durableZoneFields = {
  ...zone,
  id: z.uuid(),
  currency: z.literal('ARS'),
  scale: z.literal(2),
  price_revision: positiveRevision,
};
const durableZone = z.discriminatedUnion('mode', [
  z.strictObject({
    ...durableZoneFields,
    mode: z.literal('NUMBERED'),
    capacity: z.null(),
    seats: durableSeatList,
  }),
  z.strictObject({
    ...durableZoneFields,
    mode: z.literal('GENERAL'),
    capacity: quantity,
    seats: durableSeatList.max(0),
  }),
]);
export const inventoryOutput = z.strictObject({
  event_id: z.uuid(),
  revision: positiveRevision,
  zones: z.array(durableZone),
});
const params = z.strictObject({ id: z.uuid() });
const baseErrors = [
  'INVALID_INPUT',
  'UNAUTHENTICATED',
  'AUTH_VERSION_STALE',
  'FORBIDDEN',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  'DEPENDENCY_UNAVAILABLE',
];

export const inventoryOperation = {
  name: 'ticketing.inventory.put',
  permission: 'ticketing:inventory:write',
  method: 'PUT',
  path: '/api/v1/owner/events/:id/inventory',
  status: 200,
  input: { params, query: emptyQuerySchema, body: inventoryInput },
  output: inventoryOutput,
  retry: 'never',
  errors: [
    ...baseErrors,
    'MALFORMED_JSON',
    'UNSUPPORTED_BODY',
    'BODY_TOO_LARGE',
    'CONFLICT',
    'CRITICAL_CHANGE_REQUIRES_OPERATION',
    'RESULT_UNKNOWN',
  ],
};
export const inventoryAuthorityOperation = {
  name: 'catalog.inventory.authority',
  permission: 'catalog:inventory:authority',
  method: 'GET',
  path: '/internal/v1/events/:id/inventory-authority',
  status: 200,
  input: { params, query: emptyQuerySchema },
  output: z.strictObject({
    id: z.uuid(),
    owner_id: z.uuid(),
    state: z.enum(['DRAFT', 'PUBLISHED', 'CANCELLED', 'FINISHED']),
  }),
  retry: 'read',
  errors: baseErrors,
};
