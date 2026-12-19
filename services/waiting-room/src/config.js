import { env } from 'node:process';
import { z } from 'zod';
import { internalOrigin } from '@ticketera/contracts/transport';
import {
  serviceIdSchema,
  serviceTokenSchema,
} from '@ticketera/contracts/trust';
import { waitingRoomPublic } from '@ticketera/contracts/mass-sale';
import { waitingPositions } from '@ticketera/contracts/mass-work';
import { queueStream } from '@ticketera/contracts/queue-sse';

const port = z
  .string()
  .regex(/^\d{1,5}$/)
  .transform(Number)
  .pipe(z.int().min(1).max(65535));
const needed = z.string().min(1);
function checked(task) {
  try {
    return task();
  } catch {
    throw new Error('Configuración de Waiting Room inválida.');
  }
}
export function databaseSettings(runtime, vars = env) {
  return checked(() => ({
    host: needed.parse(vars.WAITING_ROOM_DB_HOST),
    port: port.parse(vars.WAITING_ROOM_DB_PORT ?? '5432'),
    user: runtime ? 'waiting_room_runtime' : 'waiting_room_migrator',
    password: needed.parse(
      runtime
        ? vars.WAITING_ROOM_RUNTIME_PASSWORD
        : vars.WAITING_ROOM_MIGRATION_PASSWORD,
    ),
  }));
}
export function waitingRoomSettings(vars = env) {
  return checked(() => {
    const destination = (key) => ({
      origin: internalOrigin(vars['WAITING_ROOM_' + key + '_ORIGIN']).origin,
      credential: {
        id: 'waiting-room',
        token: serviceTokenSchema.parse(
          vars['WAITING_ROOM_' + key + '_SERVICE_TOKEN'],
        ),
      },
    });
    const identity = destination('IDENTITY');
    const ticketing = destination('TICKETING');
    const clients = z
      .array(
        z.strictObject({
          id: z.enum(['api-gateway', 'ticketing']),
          token: serviceTokenSchema,
          permissions: z.array(
            z.enum(
              [...waitingRoomPublic, waitingPositions, queueStream].map(
                ({ permission }) => permission,
              ),
            ),
          ),
        }),
      )
      .length(2)
      .parse(JSON.parse(vars.WAITING_ROOM_INTERNAL_CLIENTS));
    if (
      new Set(clients.map((c) => c.id)).size !== 2 ||
      clients.some((c) =>
        c.id === 'ticketing'
          ? c.permissions.some((p) => p !== waitingPositions.permission)
          : c.permissions.includes(waitingPositions.permission),
      )
    )
      throw new Error();
    if (
      new Set([
        identity.credential.token,
        ticketing.credential.token,
        ...clients.map((c) => c.token),
      ]).size !== 4
    )
      throw new Error();
    return {
      allowActivation:
        z
          .enum(['true', 'false'])
          .default('false')
          .parse(vars.WAITING_ROOM_ALLOW_ACTIVATION) === 'true',
      database: databaseSettings(true, vars),
      port: port.parse(vars.PORT ?? '3005'),
      identity,
      ticketing,
      clients,
      jwt: {
        issuer: needed.max(256).parse(vars.WAITING_ROOM_JWT_ISSUER),
        audience: needed.max(256).parse(vars.WAITING_ROOM_JWT_AUDIENCE),
        keys: z
          .record(serviceIdSchema, needed)
          .parse(JSON.parse(vars.WAITING_ROOM_JWT_PUBLIC_KEYS)),
      },
    };
  });
}
