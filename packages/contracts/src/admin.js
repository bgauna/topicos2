import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { userBearer } from './service-auth.js';
import { HttpError } from './http-adapter.js';
import { emptyQuerySchema } from './http-contract.js';
import { roleSchema } from './identity-contract.js';

const uuid = z.uuid().toLowerCase();
const pagination = {
  limit: z
    .string()
    .regex(/^(?:[1-9][0-9]?|100)$/)
    .default('25'),
  cursor: z.string().min(1).max(320).optional(),
};
const page = (item) =>
  z.strictObject({
    items: z.array(item).max(100),
    next_cursor: z.string().max(320).nullable(),
  });
const user = z.strictObject({
  id: uuid,
  role: roleSchema,
  enabled: z.boolean(),
});
const counts = z.strictObject({
  pending: z.string().regex(/^\d+$/),
  oldest_seconds: z.number().nonnegative().nullable(),
});
const catalogHealth = z.strictObject({
  outbox: counts,
  intents: counts,
  retrying_intents: z.string().regex(/^\d+$/),
});
const ticketingHealth = z.strictObject({ outbox: counts, expiration: counts });
const errors = [
  'INVALID_INPUT',
  'UNAUTHENTICATED',
  'AUTH_VERSION_STALE',
  'FORBIDDEN',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  'DEPENDENCY_UNAVAILABLE',
];
function read(service, name, suffix, output, query = emptyQuerySchema, params) {
  return {
    name: service + '.admin.' + name,
    permission: service + ':admin:' + name,
    method: 'GET',
    path: '/api/v1/admin/' + suffix,
    status: 200,
    input: { query, ...(params ? { params } : {}) },
    output,
    errors,
    retry: 'read',
    protected: true,
  };
}
export const adminUsers = read(
  'identity',
  'users',
  'users',
  page(user),
  z.strictObject(pagination),
);
export const adminUser = read(
  'identity',
  'user',
  'users/:id',
  user,
  emptyQuerySchema,
  z.strictObject({ id: uuid }),
);
export const adminEvents = read(
  'catalog',
  'events',
  'events',
  page(
    z.strictObject({
      id: uuid,
      owner_id: uuid,
      title: z.string().max(120),
      starts_at: z.iso.datetime(),
      state: z.enum(['DRAFT', 'PUBLISHED', 'CANCELLED', 'FINISHED']),
    }),
  ),
  z.strictObject({ ...pagination, owner_id: uuid.optional() }),
);
export const adminSales = read(
  'ticketing',
  'sales',
  'sales',
  page(
    z.strictObject({
      id: uuid,
      event_id: uuid,
      confirmed_at: z.iso.datetime(),
      total: z.string().regex(/^\d+\.\d{2}$/),
      currency: z.literal('ARS'),
      scale: z.literal(2),
    }),
  ),
  z.strictObject({ ...pagination, event_id: uuid.optional() }),
);
export const adminIdentityStatus = {
  ...read(
    'identity',
    'diagnostics',
    'operations',
    z.strictObject({ available: z.literal(true) }),
  ),
  path: '/internal/v1/admin/diagnostics',
};
export const adminCatalogStatus = {
  ...read('catalog', 'diagnostics', 'operations', catalogHealth),
  path: '/internal/v1/admin/diagnostics',
};
export const adminTicketingStatus = {
  ...read('ticketing', 'diagnostics', 'operations', ticketingHealth),
  path: '/internal/v1/admin/diagnostics',
};
export const adminOperations = read(
  'gateway',
  'operations',
  'operations',
  z.strictObject({
    status: z.enum(['COMPLETE', 'PARTIAL']),
    identity: adminIdentityStatus.output,
    catalog: catalogHealth.nullable(),
    ticketing: ticketingHealth.nullable(),
  }),
);

const cursorFor = (scope, id) =>
  Buffer.from(JSON.stringify([...scope, id])).toString('base64url');
export function adminAnchor(cursor, ...scope) {
  if (!cursor) return null;
  try {
    const decoded = JSON.parse(
      Buffer.from(cursor, 'base64url').toString('utf8'),
    );
    const id = uuid.parse(decoded.at(-1));
    if (cursorFor(scope, id) !== cursor) throw new Error();
    return id;
  } catch {
    throw new HttpError('INVALID_INPUT');
  }
}
export function adminPage(rows, limit, ...scope) {
  const items = [];
  let bytes = 1024;
  for (const row of rows.slice(0, limit)) {
    bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
    if (bytes > 16 * 1024) break;
    items.push(row);
  }
  return {
    items,
    next_cursor:
      rows.length > items.length ? cursorFor(scope, items.at(-1).id) : null,
  };
}
export function adminAcl(service, operations) {
  return Object.fromEntries(
    operations.map(({ name, method, permission }) => [
      name,
      { receiver: service, method, permission, senders: ['api-gateway'] },
    ]),
  );
}
export function adminRoute(operation, authenticateService, authenticate, read) {
  return {
    ...operation,
    authenticateService,
    budget: true,
    authenticate: (request, trace, budget) =>
      authenticate(userBearer(request), { trace, budget }),
    authorize(actor) {
      if (actor.role !== 'ADMIN') throw new HttpError('FORBIDDEN');
    },
    async handle(input, trace, actor, budget) {
      return {
        status: 200,
        body: operation.output.parse(
          await read({ input, actor, budget, trace }),
        ),
      };
    },
  };
}
