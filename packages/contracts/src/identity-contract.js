import { Buffer } from 'node:buffer';
import { z } from 'zod';

export const userIdSchema = z.uuidv4();
export const roleSchema = z.enum(['CLIENT', 'EVENT_OWNER', 'ADMIN']);
export const authVersionSchema = z
  .string()
  .regex(/^[1-9][0-9]{0,18}$/)
  .refine((value) => value.length < 19 || value <= '9223372036854775807')
  .describe('Versión decimal positiva exacta; máximo 9223372036854775807.');

export const emailSchema = z
  .string()
  .max(320)
  .trim()
  .toLowerCase()
  .pipe(z.email().max(254));
export const passwordSchema = z
  .string()
  .min(1)
  .max(72)
  .refine((value) => Buffer.byteLength(value, 'utf8') <= 72)
  .describe('Entre 1 y 72 bytes UTF-8; se conserva el valor original.');

export const credentialsSchema = z.strictObject({
  email: emailSchema,
  password: passwordSchema,
});
export const userParamsSchema = z.strictObject({ id: userIdSchema });
export const promotionInputSchema = z.strictObject({
  role: roleSchema,
});
export const registrationSchema = z.strictObject({
  id: userIdSchema,
  role: z.literal('CLIENT'),
});
export const authorizationSchema = z.strictObject({
  id: userIdSchema,
  role: roleSchema,
  enabled: z.boolean(),
  auth_version: authVersionSchema,
});
export const loginSchema = z.strictObject({
  token: z.string().min(1),
  expires_at: z.iso.datetime(),
});

export const identityPaths = Object.freeze({
  register: '/api/v1/auth/register',
  login: '/api/v1/auth/login',
  promote: '/api/v1/admin/users/:id/role',
  authorization: '/internal/v1/users/:id/authorization',
});
