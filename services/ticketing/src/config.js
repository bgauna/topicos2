import { env } from 'node:process';
import { z } from 'zod';
import { ticketingMassRoutes } from '@ticketera/contracts/mass-sale';
import { massWorkRoutes } from '@ticketera/contracts/mass-work';
import {
  refundDateFence,
  refundDateGate,
  refundRoutes,
} from '@ticketera/contracts/refunds';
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
const integerSetting = (value, fallback, maximum) =>
  z
    .string()
    .regex(/^[1-9][0-9]*$/)
    .transform(Number)
    .pipe(z.int().min(1).max(maximum))
    .parse(value ?? fallback);
export const ticketingPermissions = [
  ...ticketingMassRoutes.map(({ permission }) => permission),
  ...massWorkRoutes.map(({ permission }) => permission),
  ...[refundDateFence, refundDateGate, ...refundRoutes].map(
    ({ permission }) => permission,
  ),
  'ticketing:recommendations:snapshot',
  'ticketing:inventory:write',
  'ticketing:inventory:read',
  'ticketing:inventory:public',
  'ticketing:reservation:create',
  'ticketing:reservation:read',
  'ticketing:confirmation:create',
  'ticketing:attempt:read',
  'ticketing:purchase:read',
  'ticketing:tickets:list',
  'ticketing:tickets:detail',
  'ticketing:command:write',
  'ticketing:command:read',
  'ticketing:sale:read',
  'ticketing:admin:sales',
  'ticketing:admin:diagnostics',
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
    ttlSeconds: integerSetting(
      vars.TICKETING_RESERVATION_TTL_SECONDS,
      '600',
      2147483647,
    ),
    expirationBatch: integerSetting(
      vars.TICKETING_EXPIRATION_BATCH,
      '50',
      1000,
    ),
    expirationIntervalMs: integerSetting(
      vars.TICKETING_EXPIRATION_INTERVAL_MS,
      '1000',
      2147483647,
    ),
    database: databaseSettings(true, vars),
    exportPassword:
      vars.TICKETING_EXPORT_PASSWORD === undefined
        ? undefined
        : serviceTokenSchema.parse(vars.TICKETING_EXPORT_PASSWORD),
    outbox: publisherSettings(
      'ticketing_publisher',
      vars.TICKETING_NATS_URL,
      vars.TICKETING_NATS_PASSWORD,
    ),
    workPublisher:
      vars.MASS_WORK_PUBLISHER_PASSWORD === undefined
        ? undefined
        : publisherSettings(
            'mass_work_publisher',
            vars.TICKETING_NATS_URL,
            vars.MASS_WORK_PUBLISHER_PASSWORD,
          ),
    workConsumer:
      vars.MASS_WORK_CONSUMER_PASSWORD === undefined
        ? undefined
        : publisherSettings(
            'mass_work_consumer',
            vars.TICKETING_NATS_URL,
            vars.MASS_WORK_CONSUMER_PASSWORD,
          ),
    waitingRoom:
      vars.TICKETING_WAITING_ROOM_ORIGIN === undefined
        ? undefined
        : {
            origin: internalOrigin(vars.TICKETING_WAITING_ROOM_ORIGIN).origin,
            credential: {
              id: 'ticketing',
              token: serviceTokenSchema.parse(
                vars.TICKETING_WAITING_ROOM_SERVICE_TOKEN,
              ),
            },
          },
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
