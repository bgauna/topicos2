import { createPrivateKey, createPublicKey } from 'node:crypto';
import { SignJWT } from 'jose';
import { authVersionSchema, userIdSchema } from '@ticketera/contracts/identity';
import {
  createJwtVerifier,
  jwtLifetime,
  publicRsa,
  rsa,
} from '@ticketera/contracts/jwt';

export function createTokens(config, now = Date.now) {
  let privateKey;
  let verify;
  try {
    privateKey = rsa(createPrivateKey(config.privateKey));
    verify = createJwtVerifier(config, now);
    const active = config.keys[config.activeKid];
    if (!active || !createPublicKey(privateKey).equals(publicRsa(active))) {
      throw new Error('Activo inválido.');
    }
  } catch {
    throw new Error('Configuración criptográfica de Identity inválida.');
  }
  return {
    async issue(user) {
      const issued = Math.floor(now() / 1000);
      const expires = issued + jwtLifetime;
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
    verify,
  };
}
