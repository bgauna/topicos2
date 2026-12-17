import { env } from 'node:process';
import { z } from 'zod';
import { refundDateRead } from '@ticketera/contracts/refunds';
import { publicSearch } from '@ticketera/contracts/sales';
import { publisherSettings } from '@ticketera/messaging';
import { internalOrigin } from '@ticketera/contracts/transport';
import {
  serviceIdSchema,
  serviceTokenSchema,
} from '@ticketera/contracts/trust';

const port = z
  .string()
  .regex(/^\d{1,5}$/)
  .transform(Number)
  .pipe(z.int().min(1).max(65535));
const required = z.string().min(1);
export const catalogPermissions = [
  refundDateRead.permission,
  publicSearch.permission,
  'catalog:recommendations:snapshot',
  'catalog:event:create',
  'catalog:event:edit',
  'catalog:event:list',
  'catalog:event:detail',
  'catalog:inventory:authority',
  'catalog:publication:write',
  'catalog:publication:read',
  'catalog:command:authorize',
  'catalog:public:list',
  'catalog:public:detail',
  'catalog:sale:read',
  'catalog:admin:events',
  'catalog:admin:diagnostics',
];

function checked(read) {
  try {
    return read();
  } catch {
    throw new Error('Configuración de Catalog inválida.');
  }
}

export function databaseSettings(runtime, vars = env) {
  return checked(() => ({
    host: required.parse(vars.CATALOG_DB_HOST),
    port: port.parse(vars.CATALOG_DB_PORT ?? '5432'),
    user: runtime ? 'catalog_runtime' : 'catalog_migrator',
    password: required.parse(
      runtime ? vars.CATALOG_RUNTIME_PASSWORD : vars.CATALOG_MIGRATION_PASSWORD,
    ),
  }));
}

export function catalogSettings(vars = env) {
  return checked(() => ({
    port: port.parse(vars.PORT ?? '3002'),
    database: databaseSettings(true, vars),
    exportPassword:
      vars.CATALOG_EXPORT_PASSWORD === undefined
        ? undefined
        : serviceTokenSchema.parse(vars.CATALOG_EXPORT_PASSWORD),
    outbox: publisherSettings(
      'catalog_publisher',
      vars.CATALOG_NATS_URL,
      vars.CATALOG_NATS_PASSWORD,
    ),
    identity: {
      origin: internalOrigin(vars.CATALOG_IDENTITY_ORIGIN).origin,
      credential: {
        id: 'catalog',
        token: serviceTokenSchema.parse(vars.CATALOG_IDENTITY_SERVICE_TOKEN),
      },
    },
    ...(vars.CATALOG_TICKETING_ORIGIN !== undefined ||
    vars.CATALOG_TICKETING_SERVICE_TOKEN !== undefined
      ? {
          ticketing: {
            origin: internalOrigin(vars.CATALOG_TICKETING_ORIGIN).origin,
            credential: {
              id: 'catalog',
              token: serviceTokenSchema.parse(
                vars.CATALOG_TICKETING_SERVICE_TOKEN,
              ),
            },
          },
        }
      : {}),
    jwt: {
      issuer: required.max(256).parse(vars.CATALOG_JWT_ISSUER),
      audience: required.max(256).parse(vars.CATALOG_JWT_AUDIENCE),
      keys: z
        .record(serviceIdSchema, required)
        .parse(JSON.parse(vars.CATALOG_JWT_PUBLIC_KEYS)),
    },
    clients: z
      .array(
        z.strictObject({
          id: serviceIdSchema,
          token: serviceTokenSchema,
          permissions: z.array(z.enum(catalogPermissions)),
        }),
      )
      .parse(JSON.parse(vars.CATALOG_INTERNAL_CLIENTS)),
  }));
}
