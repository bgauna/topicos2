import { createPublicKey } from 'node:crypto';
import { jwtVerify } from 'jose';
import { z } from 'zod';
import { authVersionSchema, userIdSchema } from './identity-contract.js';
import { HttpError } from './http-adapter.js';

export const jwtLifetime = 900;
const tolerance = 30;
const claims = z.object({
  sub: userIdSchema,
  iat: z.int().nonnegative(),
  exp: z.int().positive(),
  iss: z.string(),
  aud: z.string(),
  auth_version: authVersionSchema,
});

export function rsa(key) {
  if (
    key.asymmetricKeyType !== 'rsa' ||
    key.asymmetricKeyDetails.modulusLength < 2048
  )
    throw new Error('Clave RSA inválida.');
  return key;
}

export function publicRsa(pem) {
  if (!pem.trimStart().startsWith('-----BEGIN PUBLIC KEY-----'))
    throw new Error('Clave pública inválida.');
  return rsa(createPublicKey({ key: pem, format: 'pem', type: 'spki' }));
}

export function createJwtVerifier(config, now = Date.now) {
  let publicKeys;
  try {
    publicKeys = new Map(
      Object.entries(config.keys).map(([id, pem]) => [id, publicRsa(pem)]),
    );
    if (!publicKeys.size) throw new Error('Sin claves.');
  } catch {
    throw new Error('Configuración de verificación JWT inválida.');
  }
  return async function verify(token) {
    try {
      const instant = now();
      const result = await jwtVerify(
        token,
        ({ kid }) => {
          const key = publicKeys.get(kid);
          if (!key) throw new Error('Clave desconocida.');
          return key;
        },
        {
          algorithms: ['RS256'],
          typ: 'JWT',
          issuer: config.issuer,
          audience: config.audience,
          currentDate: new Date(instant),
          clockTolerance: tolerance,
          requiredClaims: ['sub', 'iat', 'exp', 'auth_version'],
        },
      );
      const payload = claims.parse(result.payload);
      if (
        payload.exp - payload.iat !== jwtLifetime ||
        payload.iat > Math.floor(instant / 1000) + tolerance
      ) {
        throw new Error('Vigencia inválida.');
      }
      return payload;
    } catch {
      throw new HttpError('UNAUTHENTICATED');
    }
  };
}
