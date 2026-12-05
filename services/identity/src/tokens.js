import { createPrivateKey, createPublicKey } from 'node:crypto';
import { jwtVerify, SignJWT } from 'jose';
import { z } from 'zod';
import { authVersionSchema, userIdSchema } from '@ticketera/contracts/identity';
import { HttpError } from '@ticketera/contracts/http';

const lifetime = 900;
const tolerance = 30;
const claims = z.object({
  sub: userIdSchema,
  iat: z.int().nonnegative(),
  exp: z.int().positive(),
  iss: z.string(),
  aud: z.string(),
  auth_version: authVersionSchema,
});

function rsa(key) {
  if (
    key.asymmetricKeyType !== 'rsa' ||
    key.asymmetricKeyDetails.modulusLength < 2048
  ) {
    throw new Error('Clave RSA inválida.');
  }
  return key;
}

function publicRsa(pem) {
  if (!pem.trimStart().startsWith('-----BEGIN PUBLIC KEY-----'))
    throw new Error('Clave pública inválida.');
  return rsa(createPublicKey({ key: pem, format: 'pem', type: 'spki' }));
}

export function createTokens(config, now = Date.now) {
  let privateKey;
  let publicKeys;
  try {
    privateKey = rsa(createPrivateKey(config.privateKey));
    publicKeys = new Map(
      Object.entries(config.keys).map(([id, pem]) => [id, publicRsa(pem)]),
    );
    if (
      !publicKeys.has(config.activeKid) ||
      !createPublicKey(privateKey).equals(publicKeys.get(config.activeKid))
    ) {
      throw new Error('Activo inválido.');
    }
  } catch {
    throw new Error('Configuración criptográfica de Identity inválida.');
  }

  return {
    async issue(user) {
      const issued = Math.floor(now() / 1000);
      const expires = issued + lifetime;
      const token = await new SignJWT({
        auth_version: authVersionSchema.parse(String(user.authVersion)),
      })
        .setProtectedHeader({ alg: 'RS256', kid: config.activeKid, typ: 'JWT' })
        .setIssuer(config.issuer)
        .setAudience(config.audience)
        .setSubject(userIdSchema.parse(user.id))
        .setIssuedAt(issued)
        .setExpirationTime(expires)
        .sign(privateKey);
      return { token, expires_at: new Date(expires * 1000).toISOString() };
    },
    async verify(token) {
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
          payload.exp - payload.iat !== lifetime ||
          payload.iat > Math.floor(instant / 1000) + tolerance
        ) {
          throw new Error('Vigencia inválida.');
        }
        return payload;
      } catch {
        throw new HttpError('UNAUTHENTICATED');
      }
    },
  };
}
