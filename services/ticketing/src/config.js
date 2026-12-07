import { env } from 'node:process';
import { z } from 'zod';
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
export const ticketingPermissions = [
  'ticketing:inventory:write',
  'ticketing:command:write',
  'ticketing:command:read',
  'ticketing:sale:read',
];

function checked(read) {
  try {
    return read();
  } catch {
    throw new Error('Configuración de Ticketing inválida.');
  }
}

export function databaseSettings(runtime, vars = env) {
  return checked(() => ({
    host: required.parse(vars.TICKETING_DB_HOST),
    port: port.parse(vars.TICKETING_DB_PORT ?? '5432'),
    user: runtime ? 'ticketing_runtime' : 'ticketing_migrator',
    password: required.parse(
      runtime
        ? vars.TICKETING_RUNTIME_PASSWORD
        : vars.TICKETING_MIGRATION_PASSWORD,
    ),
  }));
}

export function ticketingSettings(vars = env) {
  return checked(() => ({
    port: port.parse(vars.PORT ?? '3003'),
    database: databaseSettings(true, vars),
    identity: {
      origin: internalOrigin(vars.TICKETING_IDENTITY_ORIGIN).origin,
      credential: {
        id: 'ticketing',
        token: serviceTokenSchema.parse(vars.TICKETING_IDENTITY_SERVICE_TOKEN),
      },
    },
    catalog: {
      origin: internalOrigin(vars.TICKETING_CATALOG_ORIGIN).origin,
      credential: {
        id: 'ticketing',
        token: serviceTokenSchema.parse(vars.TICKETING_CATALOG_SERVICE_TOKEN),
      },
    },
    jwt: {
      issuer: required.max(256).parse(vars.TICKETING_JWT_ISSUER),
      audience: required.max(256).parse(vars.TICKETING_JWT_AUDIENCE),
      keys: z
        .record(serviceIdSchema, required)
        .parse(JSON.parse(vars.TICKETING_JWT_PUBLIC_KEYS)),
    },
    clients: z
      .array(
        z.strictObject({
          id: serviceIdSchema,
          token: serviceTokenSchema,
          permissions: z.array(z.enum(ticketingPermissions)),
        }),
      )
      .parse(JSON.parse(vars.TICKETING_INTERNAL_CLIENTS)),
  }));
}
