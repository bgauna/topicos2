import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import { credentialsSchema } from '../src/identity-contract.js';
import { errorDefinitions, httpErrorSchema } from '../src/http-contract.js';
import { refundConfirmed, refundConfirmedSubject } from '../src/refunds.js';
import {
  purchaseConfirmed,
  purchaseConfirmedSubject,
} from '../src/sales-contract.js';

const spec = JSON.parse(
  readFileSync(new URL('../openapi/gateway.json', import.meta.url), 'utf8'),
);

it('versiona RefundConfirmed sin importe ni identidad del Cliente', () => {
  const document = JSON.parse(
    readFileSync(
      new URL('../schemas/refund-confirmed.v1.json', import.meta.url),
      'utf8',
    ),
  );
  const shape = z.fromJSONSchema(document);
  const fact = {
    event_id: randomUUID(),
    type: 'RefundConfirmed',
    version: 1,
    aggregate_id: randomUUID(),
    revision: '1',
    occurred_at: '2026-12-17T12:00:00.000Z',
    correlation_id: randomUUID(),
    payload: {
      ticket_id: randomUUID(),
      purchase_id: randomUUID(),
      event_id: randomUUID(),
    },
  };
  expect(refundConfirmedSubject).toBe('core.ticketing.refund.confirmed.v1');
  expect(shape.parse(fact)).toEqual(refundConfirmed.parse(fact));
  expect(
    refundConfirmed.safeParse({ ...fact, event_id: fact.payload.ticket_id })
      .success,
  ).toBe(false);
  expect(
    refundConfirmed.safeParse({
      ...fact,
      payload: {
        ...fact.payload,
        customer_id: randomUUID(),
        reimbursement: '1.00',
      },
    }).success,
  ).toBe(false);
});

describe('OpenAPI del Gateway', () => {
  it('declara las operaciones públicas y la seguridad de cada ruta', () => {
    expect(Object.keys(spec.paths)).toEqual([
      '/api/v1/auth/register',
      '/api/v1/auth/login',
      '/api/v1/admin/users/{id}/role',
      '/health/live',
      '/api/v1/owner/events',
      '/api/v1/owner/events/{id}',
      '/api/v1/owner/events/{id}/inventory',
      '/api/v1/owner/events/{id}/operations/{operationId}',
      '/api/v1/events',
      '/api/v1/events/{id}',
      '/api/v1/events/{id}/availability',
      '/api/v1/events/{id}/reservations',
      '/api/v1/reservations/{id}',
      '/api/v1/reservations/{id}/confirmation',
      '/api/v1/reservations/{id}/attempts/{attemptRef}',
      '/api/v1/me/purchases/{id}',
      '/api/v1/me/tickets',
      '/api/v1/me/tickets/{id}',
      '/api/v1/admin/users',
      '/api/v1/admin/users/{id}',
      '/api/v1/admin/events',
      '/api/v1/admin/sales',
      '/api/v1/admin/operations',
      '/api/v1/auth/session',
      '/api/v1/recommendations/preferences',
      '/api/v1/recommendations',
      '/api/v1/tickets/{id}/refunds',
      '/api/v1/admin/refunds',
      '/api/v1/admin/refunds/{id}/decision',
      '/api/v1/events/search',
      '/api/v1/admin/events/{id}/mass-sale',
      '/api/v1/admin/events/{id}/mass-sale/{operationId}',
      '/api/v1/events/{id}/queue',
      '/api/v1/events/{id}/queue/me',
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
      '/api/v1/events/{id}/reservations',
      '/api/v1/reservations/{id}',
      '/api/v1/reservations/{id}/confirmation',
      '/api/v1/reservations/{id}/attempts/{attemptRef}',
      '/api/v1/me/purchases/{id}',
      '/api/v1/me/tickets',
      '/api/v1/me/tickets/{id}',
      '/api/v1/admin/users',
      '/api/v1/admin/users/{id}',
      '/api/v1/admin/events',
      '/api/v1/admin/sales',
      '/api/v1/admin/operations',
      '/api/v1/auth/session',
      '/api/v1/recommendations/preferences',
      '/api/v1/recommendations',
      '/api/v1/tickets/{id}/refunds',
      '/api/v1/admin/refunds',
      '/api/v1/admin/refunds/{id}/decision',
      '/api/v1/admin/events/{id}/mass-sale',
      '/api/v1/admin/events/{id}/mass-sale/{operationId}',
      '/api/v1/events/{id}/queue',
      '/api/v1/events/{id}/queue/me',
    ]) {
      for (const operation of Object.values(spec.paths[path])) {
        expect(operation.security).toEqual([{ UserJwt: [] }]);
      }
    }
    for (const path of [
      '/api/v1/events',
      '/api/v1/events/{id}',
      '/api/v1/events/{id}/availability',
      '/api/v1/events/search',
    ])
      expect(spec.paths[path].get.security).toEqual([]);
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

it('valida PurchaseConfirmed v1 y excluye versiones, identidades y datos ajenos al hecho', () => {
  const schema = JSON.parse(
    readFileSync(
      new URL('../schemas/purchase-confirmed.v1.json', import.meta.url),
      'utf8',
    ),
  );
  const purchase = randomUUID(),
    line = randomUUID();
  const valid = {
    event_id: randomUUID(),
    type: 'PurchaseConfirmed',
    version: 1,
    aggregate_id: purchase,
    occurred_at: '2026-12-07T00:00:00.000Z',
    correlation_id: randomUUID(),
    payload: {
      purchase_id: purchase,
      event_id: randomUUID(),
      customer_id: randomUUID(),
      purchase_lines: [line],
    },
  };
  expect(purchaseConfirmedSubject).toBe('core.ticketing.purchase.confirmed.v1');
  expect(purchaseConfirmed.parse(valid)).toEqual(
    z.fromJSONSchema(schema).parse(valid),
  );
  for (const sample of [
    { ...valid, version: 2 },
    { ...valid, event_id: purchase },
    { ...valid, payload: { ...valid.payload, purchase_id: randomUUID() } },
    { ...valid, payload: { ...valid.payload, purchase_lines: [line, line] } },
    {
      ...valid,
      payload: { ...valid.payload, email: 'privado@example.invalid' },
    },
  ])
    expect(purchaseConfirmed.safeParse(sample).success).toBe(false);
});
