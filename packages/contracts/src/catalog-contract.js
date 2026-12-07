import { z } from 'zod';
import { authVersionSchema, userIdSchema } from './identity-contract.js';
import { emptyQuerySchema, traceIdSchema } from './http-contract.js';

export const eventStates = ['DRAFT', 'PUBLISHED', 'CANCELLED', 'FINISHED'];
export const catalogSubject = 'core.catalog.event.revised.v1';
export const revisionSchema = authVersionSchema;
export const eventParamsSchema = z.strictObject({ id: userIdSchema });
const text = (max) =>
  z
    .string()
    .trim()
    .min(1)
    .max(max)
    .refine((value) => !value.includes('\0'));
const utc = z.iso.datetime({ precision: 3 });
const submittedDate = z.iso
  .datetime({ offset: true })
  .refine(
    (value) =>
      Number.isFinite(Date.parse(value)) &&
      !/\.\d{4}/.test(value) &&
      /^\d{4}-/.test(new Date(value).toISOString()) &&
      new Date(value).getUTCFullYear() > 0,
  )
  .transform((value) => new Date(value).toISOString());
const zone = text(80).refine((value) => {
  if (!/^(?:UTC|[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)+)$/.test(value))
    return false;
  try {
    new Intl.DateTimeFormat('en', { timeZone: value });
    return true;
  } catch {
    return false;
  }
});
const commercial = {
  title: text(120),
  description: text(1000),
  category: text(80),
  organizer: text(120),
  venue: text(120),
  starts_at: submittedDate,
  display_tz: zone,
  participants: z.array(text(80)).min(1).max(10),
};
export const eventCreateSchema = z.strictObject(commercial);
export const eventEditSchema = eventCreateSchema
  .partial()
  .extend({ expected_revision: revisionSchema })
  .refine(
    ({ expected_revision, ...changes }) =>
      expected_revision && Object.keys(changes).length > 0,
  );
export const eventSchema = z.strictObject({
  ...commercial,
  starts_at: utc,
  id: userIdSchema,
  owner_id: userIdSchema,
  state: z.enum(eventStates),
  revision: revisionSchema,
});
export const eventListSchema = z.strictObject({
  items: z
    .array(
      eventSchema.omit({
        description: true,
        organizer: true,
      }),
    )
    .max(100),
  next_cursor: z.string().max(512).nullable(),
});
export const eventQuerySchema = z.strictObject({
  limit: z
    .string()
    .regex(/^(?:[1-9]|[1-9][0-9]|100)$/)
    .default('25'),
  cursor: z
    .string()
    .min(1)
    .max(512)
    .regex(/^[A-Za-z0-9_-]+$/)
    .optional(),
});

export const catalogEventRevisedShape = z.strictObject({
  event_id: userIdSchema,
  type: z.literal('CatalogEventRevised'),
  version: z.literal(1),
  aggregate_id: userIdSchema,
  revision: revisionSchema,
  occurred_at: utc,
  correlation_id: traceIdSchema,
  causation_id: traceIdSchema.optional(),
  payload: z.strictObject({
    id: userIdSchema,
    revision: revisionSchema,
    action: z.enum(['CREATED', 'UPDATED', 'PUBLISHED']),
    state: z.enum(eventStates),
    title: text(120),
    category: text(80),
    venue: text(120),
    starts_at: utc,
    display_tz: zone,
  }),
});
export const catalogEventRevised = catalogEventRevisedShape.superRefine(
  (fact, ctx) => {
    const { payload } = fact;
    if (
      fact.event_id === fact.aggregate_id ||
      payload.id !== fact.aggregate_id ||
      payload.revision !== fact.revision ||
      (payload.action === 'CREATED' &&
        (payload.state !== 'DRAFT' || payload.revision !== '1')) ||
      (payload.action === 'UPDATED' && payload.revision === '1') ||
      (payload.action === 'PUBLISHED' &&
        (payload.state !== 'PUBLISHED' || payload.revision === '1'))
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload'],
        message: 'El hecho no corresponde a su revisión comercial.',
      });
    }
  },
);

export const catalogPaths = {
  events: '/api/v1/owner/events',
  detail: '/api/v1/owner/events/:id',
};

const errors = [
  'INVALID_INPUT',
  'UNAUTHENTICATED',
  'AUTH_VERSION_STALE',
  'FORBIDDEN',
  'INTERNAL_ERROR',
  'DEPENDENCY_UNAVAILABLE',
];
const writes = [
  'MALFORMED_JSON',
  'UNSUPPORTED_BODY',
  'BODY_TOO_LARGE',
  'CONFLICT',
  'RESULT_UNKNOWN',
];
export const catalogOperations = [
  {
    name: 'catalog.event.create',
    permission: 'catalog:event:create',
    method: 'POST',
    path: catalogPaths.events,
    status: 201,
    input: { body: eventCreateSchema, query: emptyQuerySchema },
    output: eventSchema,
    retry: 'never',
    errors: [...errors, ...writes],
  },
  {
    name: 'catalog.event.edit',
    permission: 'catalog:event:edit',
    method: 'PATCH',
    path: catalogPaths.detail,
    status: 200,
    input: {
      params: eventParamsSchema,
      body: eventEditSchema,
      query: emptyQuerySchema,
    },
    output: eventSchema,
    retry: 'never',
    errors: [...errors, ...writes, 'NOT_FOUND'],
  },
  {
    name: 'catalog.event.list',
    permission: 'catalog:event:list',
    method: 'GET',
    path: catalogPaths.events,
    status: 200,
    input: { query: eventQuerySchema },
    output: eventListSchema,
    retry: 'read',
    errors,
  },
  {
    name: 'catalog.event.detail',
    permission: 'catalog:event:detail',
    method: 'GET',
    path: catalogPaths.detail,
    status: 200,
    input: { params: eventParamsSchema, query: emptyQuerySchema },
    output: eventSchema,
    retry: 'read',
    errors: [...errors, 'NOT_FOUND'],
  },
];
