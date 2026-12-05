import { createHash, timingSafeEqual } from 'node:crypto';
import { HttpError } from '@ticketera/contracts/http';

const digest = (value) => createHash('sha256').update(value).digest();
const unknownDigest = digest('');

export function readHeader(request, name) {
  const values = request.headersDistinct[name];
  return values?.length === 1 ? values[0] : undefined;
}

export function userBearer(request) {
  const header = readHeader(request, 'authorization');
  const match = header?.match(/^Bearer ([A-Za-z0-9_.-]{1,8192})$/i);
  if (!match) throw new HttpError('UNAUTHENTICATED');
  return match[1];
}

export function createServiceAuthentication(clients) {
  const credentials = new Map();
  const assigned = new Set();
  for (const { id, token, permissions } of clients) {
    const fingerprint = digest(token);
    const encoded = fingerprint.toString('hex');
    if (credentials.has(id) || assigned.has(encoded))
      throw new Error('Configuración de clientes internos duplicada.');
    assigned.add(encoded);
    credentials.set(id, { secret: fingerprint, permissions });
  }
  return (request) => {
    const id = readHeader(request, 'x-identity-service-id');
    const token = readHeader(request, 'x-identity-service-token');
    const client = credentials.get(id);
    const matches = timingSafeEqual(
      client?.secret ?? unknownDigest,
      digest(token ?? ''),
    );
    if (!id || !token || !client || !matches)
      throw new HttpError('UNAUTHENTICATED');
    if (!client.permissions.includes('identity:authorization:read'))
      throw new HttpError('FORBIDDEN');
  };
}
