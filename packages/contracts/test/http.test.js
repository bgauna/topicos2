import { Buffer } from 'node:buffer';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createHttpApp, outgoingTraceHeaders } from '../src/http-adapter.js';
import {
  errorDefinitions,
  httpErrorSchema,
  traceIdSchema,
} from '../src/http-contract.js';
import {
  fixtureHttp,
  observeHttp,
  privateValues,
  withPrivateHeaders,
} from './fixtures/http.js';

function expectObservation(
  result,
  events,
  { route, duration, errorCode, method = 'POST' },
) {
  const [log, headers, end] = events;
  expect(events.map(({ event }) => event)).toEqual(['log', 'headers', 'end']);
  expect(headers.sent).toBe(false);
  expect(end.sent).toBe(true);
  expect(end.body).toBe(result.text);
  const requestId = traceIdSchema.parse(result.headers['x-request-id']);
  const correlationId = traceIdSchema.parse(result.headers['x-correlation-id']);
  expect(correlationId).toBe(requestId);
  const definition = errorCode && errorDefinitions[errorCode];
  expect(result.status).toBe(definition ? definition[0] : 200);
  expect(result.headers['content-type']).toBe(
    'application/json; charset=utf-8',
  );
  if (definition) {
    expect(httpErrorSchema.parse(result.body)).toEqual({
      code: errorCode,
      message: definition[1],
      requestId,
    });
  } else {
    expect(result.body).toEqual({ label: 'sample' });
  }
  expect(log.entry).toEqual({
    level: result.status >= 500 ? 50 : 30,
    time: expect.any(Number),
    msg: 'http_request',
    service: 'identity',
    method,
    route,
    status: result.status,
    outcome: definition ? 'error' : 'success',
    durationMs: duration,
    errorClass: definition ? definition[2] : null,
    requestId,
    correlationId,
  });
  const emitted = JSON.stringify(log.entry) + result.text;
  for (const value of Object.values(privateValues))
    expect(emitted).not.toContain(value);
  expect(emitted).not.toContain('stack');
}

const fixtureRoute = 'fixture.transport';
const fixturePath = '/fixture/17';
const cases = [
  ['éxito', undefined, fixturePath + '?view=compact', { label: 'sample' }, 50],
  [
    'autenticación rechazada',
    'authentication',
    fixturePath,
    { label: 'sample' },
    12,
    'UNAUTHENTICATED',
  ],
  [
    'autorización denegada',
    'authorization',
    fixturePath,
    { label: 'sample' },
    20,
    'FORBIDDEN',
  ],
  [
    'parámetro inválido',
    undefined,
    '/fixture/' + privateValues.password,
    { label: 'sample' },
    20,
    'INVALID_INPUT',
  ],
  [
    'query inválida',
    undefined,
    fixturePath + '?view=' + privateValues.query,
    { label: 'sample' },
    20,
    'INVALID_INPUT',
  ],
  [
    'campo privilegiado inesperado',
    undefined,
    fixturePath,
    { label: 'sample', password: privateValues.password },
    20,
    'INVALID_INPUT',
  ],
  [
    'cuerpo con tipo inválido',
    undefined,
    fixturePath,
    { label: 12 },
    20,
    'INVALID_INPUT',
  ],
  [
    'negocio rechazado',
    'business',
    fixturePath,
    { label: 'sample' },
    45,
    'BUSINESS_REJECTED',
  ],
  ['conflicto', 'conflict', fixturePath, { label: 'sample' }, 45, 'CONFLICT'],
  [
    'dependencia caída',
    'dependency',
    fixturePath,
    { label: 'sample' },
    45,
    'DEPENDENCY_UNAVAILABLE',
  ],
  [
    'resultado incierto por timeout',
    'timeout',
    fixturePath,
    { label: 'sample' },
    45,
    'RESULT_UNKNOWN',
  ],
  [
    'error interno',
    'internal',
    fixturePath,
    { label: 'sample' },
    45,
    'INTERNAL_ERROR',
  ],
  [
    'excepción asíncrona',
    'async',
    fixturePath,
    { label: 'sample' },
    45,
    'INTERNAL_ERROR',
  ],
  [
    'serialización fallida',
    'preparation',
    fixturePath,
    { label: 'sample' },
    50,
    'INTERNAL_ERROR',
  ],
];

describe('Adaptador HTTP y registro de Pino anterior al envío', () => {
  for (const [name, phase, path, payload, duration, errorCode] of cases) {
    it(name, async () => {
      const { client, events } = fixtureHttp(phase);
      const result = await withPrivateHeaders(client.post(path)).send(payload);
      expectObservation(result, events, {
        route: fixtureRoute,
        duration,
        errorCode,
      });
    });
  }

  it('rechaza un header inválido sin reflejarlo', async () => {
    const { client, events } = fixtureHttp();
    const result = await withPrivateHeaders(client.post(fixturePath))
      .set('x-fixture-mode', privateValues.internal)
      .send({ label: 'sample' })
      .expect(400);
    expectObservation(result, events, {
      route: fixtureRoute,
      duration: 20,
      errorCode: 'INVALID_INPUT',
    });
  });

  it('rechaza JSON malformado con 400', async () => {
    const { client, events } = fixtureHttp();
    const result = await withPrivateHeaders(client.post(fixturePath))
      .type('json')
      .send('{"label":"' + privateValues.password)
      .expect(400);
    expectObservation(result, events, {
      route: fixtureRoute,
      duration: 20,
      errorCode: 'MALFORMED_JSON',
    });
  });

  const bodyLimit = 16 * 1024;
  const boundarySchema = z.strictObject({
    label: z.literal('sample'),
    padding: z.string(),
  });

  it.each([
    ['ASCII', bodyLimit - 1, 200, 50, undefined],
    ['ASCII', bodyLimit, 200, 50, undefined],
    ['ASCII', bodyLimit + 1, 413, 20, 'BODY_TOO_LARGE'],
    ['UTF-8 multibyte', bodyLimit + 1, 413, 20, 'BODY_TOO_LARGE'],
  ])(
    '%s: envía %i bytes de JSON y recibe HTTP %i',
    async (encoding, bytes, status, duration, errorCode) => {
      const multibyte = encoding === 'UTF-8 multibyte';
      const payload = {
        label: 'sample',
        padding: privateValues.payment + (multibyte ? '€' : ''),
      };
      payload.padding += 'x'.repeat(
        bytes - Buffer.byteLength(JSON.stringify(payload), 'utf8'),
      );
      const body = JSON.stringify(payload);
      expect(Buffer.byteLength(body, 'utf8')).toBe(bytes);
      expect(body.length).toBe(multibyte ? bodyLimit - 1 : bytes);
      expect(boundarySchema.safeParse(payload).success).toBe(true);

      const { client, events } = fixtureHttp(undefined, boundarySchema);
      const result = await withPrivateHeaders(client.post(fixturePath))
        .type('json')
        .send(body)
        .expect(status);
      expectObservation(result, events, {
        route: fixtureRoute,
        duration,
        errorCode,
      });
    },
  );

  it('rechaza un formato de entrada ajeno a JSON', async () => {
    const { client, events } = fixtureHttp();
    const result = await withPrivateHeaders(client.post(fixturePath))
      .type('text')
      .send(privateValues.password);
    expectObservation(result, events, {
      route: fixtureRoute,
      duration: 20,
      errorCode: 'UNSUPPORTED_BODY',
    });
  });

  it('clasifica las rutas inexistentes sin loguear la URL', async () => {
    const { client, events } = fixtureHttp();
    const result = await withPrivateHeaders(
      client.get('/' + privateValues.password + '?key=' + privateValues.query),
    );
    expectObservation(result, events, {
      route: 'unmatched',
      duration: 0,
      errorCode: 'NOT_FOUND',
      method: 'GET',
    });
  });

  it('descarta identificadores suministrados por un cliente público', async () => {
    const { client, events } = fixtureHttp();
    const untrusted = '8bb76421-7b6e-4d0f-9411-5ea00cc631a1';
    const result = await withPrivateHeaders(client.post(fixturePath))
      .set('x-request-id', untrusted)
      .set('x-correlation-id', privateValues.token)
      .send({ label: 'sample' });
    expect(result.headers['x-request-id']).not.toBe(untrusted);
    expectObservation(result, events, { route: fixtureRoute, duration: 50 });
  });

  it('regenera identificadores inválidos aun en un salto controlado', async () => {
    const { client, events } = traceFixture('identity');
    const result = await withPrivateHeaders(client.get('/fixture'))
      .set('x-request-id', privateValues.token)
      .set('x-correlation-id', [privateValues.password, privateValues.query]);
    expectObservation(result, events, {
      route: 'fixture.trace',
      duration: 0,
      method: 'GET',
    });
  });

  it('propaga ambos identificadores entre dos componentes controlados', async () => {
    const gateway = traceFixture('api-gateway');
    const service = traceFixture('identity');
    const flowId = '8bb76421-7b6e-4d0f-9411-5ea00cc631a1';
    const incoming = await gateway.client
      .get('/fixture')
      .set('x-correlation-id', flowId)
      .expect(200);
    const forwarded = outgoingTraceHeaders({
      requestId: incoming.headers['x-request-id'],
      correlationId: incoming.headers['x-correlation-id'],
    });
    const downstream = await service.client
      .get('/fixture')
      .set(forwarded)
      .expect(200);
    for (const name of Object.keys(forwarded))
      expect(downstream.headers[name]).toBe(forwarded[name]);
    for (const [observer, serviceName] of [
      [gateway, 'api-gateway'],
      [service, 'identity'],
    ]) {
      expect(observer.events.map(({ event }) => event)).toEqual([
        'log',
        'headers',
        'end',
      ]);
      expect(observer.events[0].entry).toMatchObject({
        service: serviceName,
        route: 'fixture.trace',
        status: 200,
        errorClass: null,
        durationMs: 0,
        requestId: forwarded['x-request-id'],
        correlationId: forwarded['x-correlation-id'],
      });
      expect(observer.events[1].sent).toBe(false);
      expect(observer.events[2].sent).toBe(true);
    }
  });
});

function traceFixture(service, trustIncomingTrace = true) {
  return observeHttp(({ clock, destination }) =>
    createHttpApp({
      service,
      clock,
      destination,
      trustIncomingTrace,
      routes: [
        {
          method: 'get',
          path: '/fixture',
          name: 'fixture.trace',
          handle: () => ({ status: 200, body: { label: 'sample' } }),
        },
      ],
    }),
  );
}
