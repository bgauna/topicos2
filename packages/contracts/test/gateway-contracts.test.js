import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { credentialsSchema } from '../src/identity-contract.js';
import { errorDefinitions, httpErrorSchema } from '../src/http-contract.js';

const spec = JSON.parse(
  readFileSync(new URL('../openapi/gateway.json', import.meta.url), 'utf8'),
);

describe('OpenAPI del Gateway', () => {
  it('declara las operaciones del Core y la seguridad de cada ruta', () => {
    expect(Object.keys(spec.paths)).toEqual([
      '/api/v1/auth/register',
      '/api/v1/auth/login',
      '/api/v1/admin/users/{id}/role',
      '/health/live',
      '/api/v1/owner/events',
      '/api/v1/owner/events/{id}',
      '/api/v1/owner/events/{id}/inventory',
      '/api/v1/owner/events/{id}/operations/{operationId}',
    ]);
    expect(spec.paths['/api/v1/auth/register'].post.security).toEqual([]);
    expect(spec.paths['/api/v1/auth/login'].post.security).toEqual([]);
    expect(spec.paths['/api/v1/admin/users/{id}/role'].patch.security).toEqual([
      { UserJwt: [] },
    ]);
    for (const path of [
      '/api/v1/owner/events',
      '/api/v1/owner/events/{id}',
      '/api/v1/owner/events/{id}/inventory',
      '/api/v1/owner/events/{id}/operations/{operationId}',
    ]) {
      for (const operation of Object.values(spec.paths[path])) {
        expect(operation.security).toEqual([{ UserJwt: [] }]);
      }
    }
    for (const [path, method] of [
      ['/api/v1/auth/register', 'post'],
      ['/api/v1/auth/login', 'post'],
      ['/api/v1/admin/users/{id}/role', 'patch'],
    ]) {
      const result =
        spec.paths[path][method].responses['504'].content['application/json']
          .examples.RESULT_UNKNOWN.value;
      expect(httpErrorSchema.parse(result)).toMatchObject({
        code: 'RESULT_UNKNOWN',
        message: errorDefinitions.RESULT_UNKNOWN[1],
      });
    }
    expect(
      credentialsSchema.safeParse({
        email: 'client@example.invalid',
        password: 'a',
        role: 'ADMIN',
      }).success,
    ).toBe(false);
  });
});
