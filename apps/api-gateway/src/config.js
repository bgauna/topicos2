import { env } from 'node:process';
import { z } from 'zod';
import {
  serviceIdSchema,
  serviceTokenSchema,
} from '@ticketera/contracts/trust';
import { internalOrigin } from '@ticketera/contracts/transport';

const settings = z.strictObject({
  port: z
    .string()
    .regex(/^\d{1,5}$/)
    .transform(Number)
    .pipe(z.int().min(1).max(65535)),
  origin: z.string().min(1),
  token: serviceTokenSchema,
  issuer: z.string().min(1).max(256),
  audience: z.string().min(1).max(256),
  keys: z.record(serviceIdSchema, z.string().min(1)),
});

export function gatewaySettings(variables = env) {
  try {
    const data = settings.parse({
      port: variables.PORT ?? '3000',
      origin: variables.GATEWAY_IDENTITY_ORIGIN,
      token: variables.GATEWAY_IDENTITY_SERVICE_TOKEN,
      issuer: variables.GATEWAY_JWT_ISSUER,
      audience: variables.GATEWAY_JWT_AUDIENCE,
      keys: JSON.parse(variables.GATEWAY_JWT_PUBLIC_KEYS),
    });
    const catalog =
      variables.GATEWAY_CATALOG_ORIGIN !== undefined ||
      variables.GATEWAY_CATALOG_SERVICE_TOKEN !== undefined
        ? {
            origin: internalOrigin(variables.GATEWAY_CATALOG_ORIGIN).origin,
            credential: {
              id: 'api-gateway',
              token: serviceTokenSchema.parse(
                variables.GATEWAY_CATALOG_SERVICE_TOKEN,
              ),
            },
          }
        : undefined;
    const ticketing =
      variables.GATEWAY_TICKETING_ORIGIN !== undefined ||
      variables.GATEWAY_TICKETING_SERVICE_TOKEN !== undefined
        ? {
            origin: internalOrigin(variables.GATEWAY_TICKETING_ORIGIN).origin,
            credential: {
              id: 'api-gateway',
              token: serviceTokenSchema.parse(
                variables.GATEWAY_TICKETING_SERVICE_TOKEN,
              ),
            },
          }
        : undefined;
    const recommendations =
      variables.GATEWAY_RECOMMENDATIONS_ORIGIN !== undefined ||
      variables.GATEWAY_RECOMMENDATIONS_SERVICE_TOKEN !== undefined
        ? {
            origin: internalOrigin(variables.GATEWAY_RECOMMENDATIONS_ORIGIN)
              .origin,
            credential: {
              id: 'api-gateway',
              token: serviceTokenSchema.parse(
                variables.GATEWAY_RECOMMENDATIONS_SERVICE_TOKEN,
              ),
            },
          }
        : undefined;
    const waitingRoom =
      variables.GATEWAY_WAITING_ROOM_ORIGIN !== undefined ||
      variables.GATEWAY_WAITING_ROOM_SERVICE_TOKEN !== undefined
        ? {
            origin: internalOrigin(variables.GATEWAY_WAITING_ROOM_ORIGIN)
              .origin,
            credential: {
              id: 'api-gateway',
              token: serviceTokenSchema.parse(
                variables.GATEWAY_WAITING_ROOM_SERVICE_TOKEN,
              ),
            },
          }
        : undefined;
    const tokens = [
      data.token,
      catalog?.credential.token,
      ticketing?.credential.token,
      recommendations?.credential.token,
      waitingRoom?.credential.token,
    ].filter(Boolean);
    if (new Set(tokens).size !== tokens.length) throw new Error();
    return {
      port: data.port,
      identityOrigin: internalOrigin(data.origin).origin,
      credential: { id: 'api-gateway', token: data.token },
      jwt: { issuer: data.issuer, audience: data.audience, keys: data.keys },
      ...(catalog ? { catalog } : {}),
      ...(ticketing ? { ticketing } : {}),
      ...(recommendations ? { recommendations } : {}),
      ...(waitingRoom ? { waitingRoom } : {}),
    };
  } catch {
    throw new Error('Configuración de Gateway inválida.');
  }
}
