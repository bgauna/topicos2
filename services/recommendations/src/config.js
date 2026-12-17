import { env } from 'node:process';
import { URL } from 'node:url';
import { z } from 'zod';
import { internalOrigin } from '@ticketera/contracts/transport';
import {
  serviceIdSchema,
  serviceTokenSchema,
} from '@ticketera/contracts/trust';
import { recommendationsPermissions } from '@ticketera/contracts/recommendations';

const port = z
  .string()
  .regex(/^\d{1,5}$/)
  .transform(Number)
  .pipe(z.int().min(1).max(65535));
const required = z.string().min(1);
const incoming = z.strictObject({
  id: z.literal('api-gateway'),
  token: serviceTokenSchema,
  permissions: z.array(
    z.enum([
      recommendationsPermissions.read,
      recommendationsPermissions.write,
      recommendationsPermissions.rank,
    ]),
  ),
});

export function databaseSettings(runtime, variables = env) {
  return {
    host: required.parse(variables.RECOMMENDATIONS_DB_HOST),
    port: port.parse(variables.RECOMMENDATIONS_DB_PORT ?? '5432'),
    user: runtime ? 'recommendations_runtime' : 'recommendations_migrator',
    password: required.parse(
      runtime
        ? variables.RECOMMENDATIONS_RUNTIME_PASSWORD
        : variables.RECOMMENDATIONS_MIGRATION_PASSWORD,
    ),
  };
}

export function recommendationsSettings(variables = env) {
  try {
    const names = ['catalog', 'ticketing'];
    const projectionRequested =
      variables.RECOMMENDATIONS_NATS_URL !== undefined ||
      variables.RECOMMENDATIONS_NATS_PASSWORD !== undefined ||
      names.some(
        (name) =>
          variables['RECOMMENDATIONS_' + name.toUpperCase() + '_ORIGIN'] !==
            undefined ||
          variables[
            'RECOMMENDATIONS_' + name.toUpperCase() + '_SERVICE_TOKEN'
          ] !== undefined,
      );
    const projection = projectionRequested
      ? {
          broker: {
            servers: z
              .url({ protocol: /^nats$/ })
              .parse(variables.RECOMMENDATIONS_NATS_URL),
            user: 'recommendations',
            pass: serviceTokenSchema.parse(
              variables.RECOMMENDATIONS_NATS_PASSWORD,
            ),
            inboxPrefix: '_INBOX.recommendations',
          },
          owners: Object.fromEntries(
            names.map((name) => {
              const prefix = 'RECOMMENDATIONS_' + name.toUpperCase();
              return [
                name,
                {
                  origin: internalOrigin(variables[prefix + '_ORIGIN']).origin,
                  credential: {
                    id: 'recommendations',
                    token: serviceTokenSchema.parse(
                      variables[prefix + '_SERVICE_TOKEN'],
                    ),
                  },
                },
              ];
            }),
          ),
        }
      : undefined;
    const identityToken = serviceTokenSchema.parse(
      variables.RECOMMENDATIONS_IDENTITY_SERVICE_TOKEN,
    );
    if (
      projection &&
      new Set([
        identityToken,
        ...Object.values(projection.owners).map(
          ({ credential }) => credential.token,
        ),
      ]).size !== 3
    )
      throw new Error('Credenciales repetidas.');
    const ttl = (name, fallback, maximum) =>
      z
        .string()
        .regex(/^\d+$/)
        .transform(Number)
        .pipe(z.int().min(1).max(maximum))
        .parse(variables[name] ?? String(fallback));
    const redis =
      variables.RECOMMENDATIONS_REDIS_URL !== undefined ||
      variables.RECOMMENDATIONS_REDIS_PASSWORD !== undefined
        ? {
            url: z
              .url({ protocol: /^rediss?$/ })
              .refine((value) => {
                const url = new URL(value);
                return (
                  !url.username &&
                  !url.password &&
                  !url.search &&
                  !url.hash &&
                  ['', '/'].includes(url.pathname)
                );
              })
              .parse(variables.RECOMMENDATIONS_REDIS_URL),
            password: required
              .min(32)
              .max(256)
              .regex(/^[A-Za-z0-9_-]+$/)
              .parse(variables.RECOMMENDATIONS_REDIS_PASSWORD),
          }
        : undefined;
    return {
      port: port.parse(variables.PORT ?? '3004'),
      database: databaseSettings(true, variables),
      rankDatabase: {
        ...databaseSettings(true, variables),
        user: 'recommendations_rank',
        password: required
          .min(32)
          .parse(variables.RECOMMENDATIONS_RANK_PASSWORD),
      },
      jwt: {
        issuer: required.max(256).parse(variables.RECOMMENDATIONS_JWT_ISSUER),
        audience: required
          .max(256)
          .parse(variables.RECOMMENDATIONS_JWT_AUDIENCE),
        keys: z
          .record(serviceIdSchema, required)
          .parse(JSON.parse(variables.RECOMMENDATIONS_JWT_PUBLIC_KEYS)),
      },
      identity: {
        origin: internalOrigin(variables.RECOMMENDATIONS_IDENTITY_ORIGIN)
          .origin,
        credential: {
          id: 'recommendations',
          token: identityToken,
        },
      },
      clients: z
        .array(incoming)
        .length(1)
        .parse(JSON.parse(variables.RECOMMENDATIONS_INTERNAL_CLIENTS)),
      projection,
      redis,
      ttls: {
        ranking: ttl('RECOMMENDATIONS_RANK_TTL', 60, 60),
        candidates: ttl('RECOMMENDATIONS_CANDIDATES_TTL', 120, 300),
        popularity: ttl('RECOMMENDATIONS_POPULARITY_TTL', 300, 300),
      },
    };
  } catch {
    throw new Error('Configuración de Recommendations inválida.');
  }
}
