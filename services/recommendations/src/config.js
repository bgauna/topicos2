import { env } from 'node:process';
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
    z.enum([recommendationsPermissions.read, recommendationsPermissions.write]),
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
    return {
      port: port.parse(variables.PORT ?? '3004'),
      database: databaseSettings(true, variables),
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
          token: serviceTokenSchema.parse(
            variables.RECOMMENDATIONS_IDENTITY_SERVICE_TOKEN,
          ),
        },
      },
      clients: z
        .array(incoming)
        .length(1)
        .parse(JSON.parse(variables.RECOMMENDATIONS_INTERNAL_CLIENTS)),
    };
  } catch {
    throw new Error('Configuración de Recommendations inválida.');
  }
}
