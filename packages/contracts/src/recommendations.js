import { z } from 'zod';
import { emptyQuerySchema } from './http-contract.js';
import { readHeader } from './service-auth.js';
import { HttpError } from './http-adapter.js';

export const recommendationsPermissions = Object.freeze({
  read: 'recommendations:preferences:read',
  write: 'recommendations:preferences:write',
  rank: 'recommendations:rank:read',
  catalogExport: 'catalog:recommendations:snapshot',
  ticketingExport: 'ticketing:recommendations:snapshot',
});

export const category = z
  .string()
  .transform((text) => text.trim().toLowerCase().normalize('NFC'))
  .pipe(
    z
      .string()
      .min(1)
      .max(80)
      .regex(/^[^\p{Cc}]+$/u),
  );

const canonicalCategory = z.string().refine((value) => {
  const parsed = category.safeParse(value);
  return parsed.success && parsed.data === value;
});

const selection = (schema) =>
  z
    .array(schema)
    .max(20)
    .refine((values) => new Set(values).size === values.length);

export const preferencesInput = z.strictObject({
  categories: selection(category).transform((values) => values.sort()),
});

export const preferencesDto = z.strictObject({
  categories: selection(canonicalCategory),
  revision: z.string().regex(/^(0|[1-9]\d*)$/),
});

export function rejectSubjectHeaders(request) {
  for (const name of [
    'x-client-id',
    'x-user-id',
    'x-customer-id',
    'x-subject-id',
  ]) {
    if (
      readHeader(request, name) !== undefined ||
      request.headersDistinct[name]
    )
      throw new HttpError('INVALID_INPUT');
  }
}

const preferencesPath = '/api/v1/recommendations/preferences';
const errors = [
  'INVALID_INPUT',
  'UNAUTHENTICATED',
  'AUTH_VERSION_STALE',
  'FORBIDDEN',
  'DEPENDENCY_UNAVAILABLE',
  'RESULT_UNKNOWN',
];
const preferencesOperation = {
  path: preferencesPath,
  status: 200,
  output: preferencesDto,
  protected: true,
  privateResponse: true,
  retry: 'never',
};

export const preferencesRead = {
  ...preferencesOperation,
  name: 'recommendations.preferences.read',
  method: 'GET',
  permission: recommendationsPermissions.read,
  input: { query: emptyQuerySchema },
  errors,
};
export const preferencesWrite = {
  ...preferencesOperation,
  name: 'recommendations.preferences.write',
  method: 'PUT',
  permission: recommendationsPermissions.write,
  input: { query: emptyQuerySchema, body: preferencesInput },
  errors: [...errors, 'MALFORMED_JSON', 'BODY_TOO_LARGE', 'UNSUPPORTED_BODY'],
};
export const preferencesOperations = [preferencesRead, preferencesWrite];

/** Contratos reservados. Su presencia no habilita rutas. */
const uuid = z.uuid();
const utc = z.iso.datetime();
const basisPoints = z.int().min(0).max(10_000);
const revision = z.string().regex(/^[1-9]\d*$/);
export const rankingDto = z.strictObject({
  evaluatedAt: utc,
  policyVersion: z.string().min(1).max(32),
  mode: z.enum(['PERSONALIZED', 'COLD_START']),
  items: z
    .array(
      z.strictObject({
        id: uuid,
        title: z.string().min(1).max(120),
        category: canonicalCategory,
        starts_at: utc,
        score: basisPoints,
        factors: z.strictObject({
          preference: basisPoints.optional(),
          history: basisPoints.optional(),
          popularity: basisPoints,
          proximity: basisPoints,
        }),
      }),
    )
    .max(20),
});
export const snapshotManifestDto = z.strictObject({
  id: uuid,
  taken_at: utc,
  expires_at: utc,
  rows: z.int().min(0).max(50_000),
  bytes: z
    .int()
    .min(0)
    .max(32 * 1024 * 1024),
  digest: z.string().regex(/^[a-f0-9]{64}$/),
});
export const snapshotPageQuery = z.strictObject({
  cursor: z.string().min(1).max(512).optional(),
});
const page = (row) =>
  z.strictObject({
    snapshot_id: uuid,
    items: z.array(row).max(100),
    next_cursor: z.string().min(1).max(512).nullable(),
  });
const catalogRow = { id: uuid, revision, category: canonicalCategory };
export const catalogSnapshotDto = page(
  z.discriminatedUnion('state', [
    z.strictObject({
      ...catalogRow,
      state: z.literal('PUBLISHED'),
      title: z.string().min(1).max(120),
      starts_at: utc,
    }),
    z.strictObject({
      ...catalogRow,
      state: z.enum(['DRAFT', 'CANCELLED', 'FINISHED']),
    }),
  ]),
);
export const ticketingSnapshotDto = page(
  z.strictObject({
    purchase_id: uuid,
    customer_id: uuid,
    event_id: uuid,
    confirmed_at: utc,
  }),
);
export const projectionHealthDto = z.strictObject({
  checked_at: utc,
  oldest_pending_seconds: z.int().nonnegative().nullable(),
});
