import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from './http-adapter.js';

export const serviceHeaders = {
  id: 'x-identity-service-id',
  token: 'x-identity-service-token',
};
export const serviceIdSchema = z.string().regex(/^[A-Za-z0-9._-]{1,80}$/);
export const serviceTokenSchema = z.string().regex(/^[A-Za-z0-9_-]{32,256}$/);
const bearerSchema = z.string().regex(/^Bearer [A-Za-z0-9_.-]{1,8192}$/i);
const digest = (value) => createHash('sha256').update(value).digest();
const unknownDigest = digest('');

export function readHeader(request, name) {
  const values = request.headersDistinct[name];
  return values?.length === 1 ? values[0] : undefined;
}

export function userBearer(request) {
  const result = bearerSchema.safeParse(readHeader(request, 'authorization'));
  if (!result.success) throw new HttpError('UNAUTHENTICATED');
  return result.data.slice(7);
}

export function serviceCredentialHeaders({ id, token }) {
  return {
    [serviceHeaders.id]: serviceIdSchema.parse(id),
    [serviceHeaders.token]: serviceTokenSchema.parse(token),
  };
}

export function createServiceAuthentication(receiver, clients, acl) {
  const credentials = new Map();
  const assigned = new Set();
  for (const { id, token, permissions } of clients) {
    serviceIdSchema.parse(id);
    serviceTokenSchema.parse(token);
    const fingerprint = digest(token);
    const encoded = fingerprint.toString('hex');
    if (credentials.has(id) || assigned.has(encoded))
      throw new Error('Configuración de clientes internos duplicada.');
    assigned.add(encoded);
    credentials.set(id, {
      secret: fingerprint,
      permissions: new Set(permissions),
    });
  }

  return (request) => {
    const id = readHeader(request, serviceHeaders.id);
    const token = readHeader(request, serviceHeaders.token);
    const client = credentials.get(id);
    const matches = timingSafeEqual(
      client?.secret ?? unknownDigest,
      digest(token ?? ''),
    );
    if (!id || !token || !client || !matches)
      throw new HttpError('UNAUTHENTICATED');
    return {
      id,
      authorize(operation) {
        const rule = Object.hasOwn(acl, operation) ? acl[operation] : undefined;
        if (
          !rule ||
          rule.receiver !== receiver ||
          rule.method !== request.method ||
          !client.permissions.has(rule.permission) ||
          !rule.senders.includes(id)
        )
          throw new HttpError('SERVICE_FORBIDDEN');
      },
    };
  };
}
