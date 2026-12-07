import { env } from 'node:process';
import { z } from 'zod';
import { credentialsSchema } from '@ticketera/contracts/identity';
import { serviceTokenSchema } from '@ticketera/contracts/trust';
import { identityPermissions } from './service-auth.js';

const port = z
  .string()
  .regex(/^[0-9]{1,5}$/)
  .transform(Number)
  .pipe(z.int().min(1).max(65535));
const identifier = z.string().regex(/^[A-Za-z0-9._-]{1,80}$/);
const internalClients = z.array(
  z.strictObject({
    id: identifier,
    token: serviceTokenSchema,
    permissions: z.array(z.enum(identityPermissions)),
  }),
);
const verificationKeys = z.record(identifier, z.string().min(1));
const requiredString = z.string().min(1);
const optionalJson = (raw) => {
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
};

function checked(schema, input) {
  const result = schema.safeParse(input);
  if (!result.success) throw new Error('Configuración de Identity inválida.');
  return result.data;
}

export function databaseSettings(mode, variables = env) {
  const user = mode === 'migration' ? 'identity_migrator' : 'identity_runtime';
  const password =
    mode === 'migration'
      ? variables.IDENTITY_MIGRATION_PASSWORD
      : variables.IDENTITY_RUNTIME_PASSWORD;
  return {
    user,
    ...checked(
      z.object({ host: requiredString, port, password: requiredString }),
      {
        host: variables.IDENTITY_DB_HOST,
        port: variables.IDENTITY_DB_PORT ?? '5432',
        password,
      },
    ),
  };
}

export function seedSettings(variables = env) {
  return checked(credentialsSchema, {
    email: variables.IDENTITY_SEED_EMAIL,
    password: variables.IDENTITY_SEED_PASSWORD,
  });
}

export function serverSettings(variables = env) {
  const signature = z.object({
    issuer: requiredString.max(256),
    audience: requiredString.max(256),
    activeKid: identifier,
    privateKey: requiredString,
    keys: verificationKeys,
  });
  return {
    port: checked(port, variables.PORT ?? '3001'),
    database: databaseSettings('runtime', variables),
    internal: checked(
      internalClients,
      optionalJson(variables.IDENTITY_INTERNAL_CLIENTS),
    ),
    jwt: checked(signature, {
      issuer: variables.IDENTITY_JWT_ISSUER,
      audience: variables.IDENTITY_JWT_AUDIENCE,
      activeKid: variables.IDENTITY_JWT_KID,
      privateKey: variables.IDENTITY_JWT_PRIVATE_KEY,
      keys: optionalJson(variables.IDENTITY_JWT_PUBLIC_KEYS),
    }),
  };
}
