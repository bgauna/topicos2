import { URL } from 'node:url';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { SignJWT } from 'jose';
import { z } from 'zod';
import supertest from 'supertest';
import { describe, expect, it } from 'vitest';
import { createApp } from '../src/app.js';
import { publicationInput } from '@ticketera/contracts/publication';

const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
const jwt = {
  issuer: 'core',
  audience: 'core',
  keys: {
    test: keys.publicKey.export({
      format: 'pem',
      type: 'spki',
    }),
  },
};
const app = supertest(
  createApp({
    config: {
      jwt,
      identityOrigin: 'http://127.0.0.1:3011',
      credential: { id: 'api-gateway', token: randomUUID() },
    },
    destination: { write() {} },
  }),
);

describe('Swagger UI del Gateway', () => {
  it('sirve interfaz y referencias del contrato público desde el propio origen', async () => {
    const ui = await app
      .get('/docs')
      .expect(200)
      .expect('Content-Type', /text\/html/);
    expect(ui.text).toContain('/docs/swagger-ui-bundle.js');
    expect(ui.headers['content-security-policy']).toContain(
      "connect-src 'self'",
    );
    await app
      .get('/docs/swagger-ui.css')
      .expect(200)
      .expect('Content-Type', /text\/css/);
    await app
      .get('/docs/swagger-ui-bundle.js')
      .expect(200)
      .expect('Content-Type', /javascript/);
    const config = await app.get('/docs/initialize.js').expect(200);
    expect(config.text).toContain("url: '/docs/gateway.json'");
    expect(config.text).toContain('validatorUrl: null');
    const doc = (await app.get('/docs/gateway.json').expect(200)).body;
    const urls = new Map();
    for (const [, part] of JSON.stringify(doc).matchAll(
      /"\$ref":"(\.\/[^"]+)"/g,
    )) {
      const uri = new URL(part, 'http://localhost/docs/gateway.json');
      if (!urls.has(uri.pathname))
        urls.set(uri.pathname, (await app.get(uri.pathname).expect(200)).body);
      const value = uri.hash
        .slice(2)
        .split('/')
        .reduce(
          (item, key) =>
            item?.[key.replaceAll('~1', '/').replaceAll('~0', '~')],
          urls.get(uri.pathname),
        );
      expect(value).toBeDefined();
    }
    expect(urls.get('/docs/identity.json').paths).toBeUndefined();
    expect(urls.get('/docs/catalog.json').paths).toBeUndefined();
    await app.get('/docs/ticketing.json').expect(404);
  });

  it('conserva la forma de publicación anterior y rechaza mezclas con cambios críticos', () => {
    const original = {
      operation: 'PUBLISH',
      expected_revision: '1',
      payload: {},
    };
    expect(publicationInput.parse(original)).toEqual(original);
    expect(
      publicationInput.safeParse({
        ...original,
        payload: {
          expected_revision: '0',
          zones: [{ zone_code: 'A', price: '1.00' }],
        },
      }).success,
    ).toBe(false);
    expect(
      publicationInput.safeParse({
        ...original,
        operation: 'CRITICAL_INVENTORY_CHANGE',
      }).success,
    ).toBe(false);
  });

  it('opera durante el despliegue solapado y corta la deriva de la respuesta del propietario', async () => {
    const oldBody = z.strictObject({
      operation: z.literal('PUBLISH'),
      expected_revision: z.literal('1'),
      payload: z.strictObject({}),
    });
    const id = randomUUID();
    const operationId = randomUUID();
    const path = '/api/v1/owner/events/' + id + '/operations/' + operationId;
    const previous = {
      event_id: id,
      operation_id: operationId,
      generation: '1',
      phase: 'PREPARING',
      catalog: { state: 'DRAFT', revision: '1' },
      preparation: null,
      opening: null,
      current: null,
    };
    let invalid = false;
    let received = false;
    const downstream = createServer(async (request, response) => {
      const chunks = [];
      for await (const chunk of request) chunks.push(chunk);
      const body = oldBody.safeParse(JSON.parse(chunks.join('')));
      received =
        request.url === path && request.method === 'PUT' && body.success;
      response.writeHead(202, {
        'content-type': 'application/json',
        'x-request-id': request.headers['x-request-id'],
        'x-correlation-id': request.headers['x-correlation-id'],
      });
      response.end(
        JSON.stringify(invalid ? { ...previous, generation: 1 } : previous),
      );
    });
    downstream.listen(0, '127.0.0.1');
    await once(downstream, 'listening');
    try {
      const issued = Math.floor(Date.now() / 1000);
      const token = await new SignJWT({ auth_version: '1' })
        .setProtectedHeader({ alg: 'RS256', kid: 'test', typ: 'JWT' })
        .setIssuer(jwt.issuer)
        .setAudience(jwt.audience)
        .setSubject(randomUUID())
        .setIssuedAt(issued)
        .setExpirationTime(issued + 900)
        .sign(keys.privateKey);
      const overlap = supertest(
        createApp({
          config: {
            jwt,
            identityOrigin: 'http://127.0.0.1:3011',
            credential: { id: 'api-gateway', token: randomUUID() },
            catalog: {
              origin: 'http://127.0.0.1:' + downstream.address().port,
              credential: { id: 'api-gateway', token: randomUUID() },
            },
          },
          destination: { write() {} },
        }),
      );
      const publish = () =>
        overlap
          .put(path)
          .set('Authorization', 'Bearer ' + token)
          .send({ operation: 'PUBLISH', expected_revision: '1', payload: {} });
      expect((await publish().expect(202)).body).toEqual(previous);
      expect(received).toBe(true);
      invalid = true;
      expect((await publish().expect(504)).body.code).toBe('RESULT_UNKNOWN');
    } finally {
      await new Promise((resolve, reject) =>
        downstream.close((error) => (error ? reject(error) : resolve())),
      );
    }
  });
});
