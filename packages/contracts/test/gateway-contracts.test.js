import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { setTimeout as delay } from 'node:timers/promises';
import { writeSse } from '../src/sse-transport.js';
import { z } from 'zod';
import { credentialsSchema } from '../src/identity-contract.js';
import { errorDefinitions, httpErrorSchema } from '../src/http-contract.js';
import { refundConfirmed, refundConfirmedSubject } from '../src/refunds.js';
import { queueSnapshot, snapshotFrame } from '../src/queue-sse.js';
import { workMessage, positionsPage } from '../src/mass-work.js';
import {
  purchaseConfirmed,
  purchaseConfirmedSubject,
} from '../src/sales-contract.js';

const spec = JSON.parse(
  readFileSync(new URL('../openapi/gateway.json', import.meta.url), 'utf8'),
);

it('contrato de trabajo versionado y prefijo contiguo sin credenciales', () => {
  const json = JSON.parse(
    readFileSync(
      new URL('../schemas/mass-sale-work.v1.json', import.meta.url),
      'utf8',
    ),
  );
  const reference = {
    version: 1,
    messageId: randomUUID(),
    workId: randomUUID(),
    eventId: randomUUID(),
    generation: '1',
    phase: 'RESERVATION',
    seq: '50',
  };
  expect(workMessage.parse(reference)).toEqual(
    z.fromJSONSchema(json).parse(reference),
  );
  for (const invalid of [
    { ...reference, version: 2 },
    { ...reference, seq: '0' },
    { ...reference, token: 'secret' },
    { ...reference, phase: 'UNKNOWN' },
  ])
    expect(workMessage.safeParse(invalid).success).toBe(false);
  const page = {
    event_id: reference.eventId,
    generation: '1',
    from_seq: '1',
    items: [
      {
        arrival_seq: '1',
        customer_id: randomUUID(),
        turn_id: null,
        state: 'ABANDONED',
        valid_until: null,
      },
    ],
  };
  expect(positionsPage.safeParse(page).success).toBe(true);
  expect(
    positionsPage.safeParse({
      ...page,
      items: [{ ...page.items[0], arrival_seq: '2' }],
    }).success,
  ).toBe(false);
  expect(
    positionsPage.safeParse({
      ...page,
      items: Array(51)
        .fill(page.items[0])
        .map((item, index) => ({
          ...item,
          arrival_seq: String(index + 1),
        })),
    }).success,
  ).toBe(false);
});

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

it('valida snapshots SSE propios y estados excluyentes', () => {
  const schema = z.toJSONSchema(queueSnapshot);
  delete schema.$schema;
  const waitingRoom = JSON.parse(
    readFileSync(
      new URL('../openapi/waiting-room.json', import.meta.url),
      'utf8',
    ),
  );
  for (const document of [spec, waitingRoom]) {
    const advertised =
      document.paths['/api/v1/events/{id}/queue/stream'].get.responses['200']
        .content['text/event-stream']['x-event-data-schema'];
    expect(advertised).toEqual(schema);
  }

  const snapshot = {
    entryId: randomUUID(),
    eventId: randomUUID(),
    generation: '1',
    state: 'WAITING',
    position: 2,
    revision: '9007199254740993',
    observedAt: '2026-12-18T00:00:00.000Z',
  };
  expect(queueSnapshot.parse(snapshot)).toEqual(snapshot);
  expect(snapshotFrame(snapshot)).toContain('id: 1:9007199254740993');
  for (const invalid of [
    { ...snapshot, position: 0 },
    { ...snapshot, turnId: randomUUID() },
    { ...snapshot, state: 'TURNED' },
    { ...snapshot, customerId: randomUUID() },
    { ...snapshot, state: 'ABANDONED' },
  ])
    expect(queueSnapshot.safeParse(invalid).success).toBe(false);
  const { position, ...common } = snapshot;
  expect(
    queueSnapshot.safeParse({
      ...common,
      state: 'TURNED',
      turnId: randomUUID(),
      validUntil: '2026-12-18T00:01:00.000Z',
    }).success,
  ).toBe(true);
  expect(
    queueSnapshot.safeParse({
      ...common,
      state: 'ABANDONED',
      reason: 'ENTRY_TERMINATED',
    }).success,
  ).toBe(true);
  expect(position).toBe(2);
});

it('acota buffer y espera de drenaje SSE cuando el transporte no consume', async () => {
  const controller = new globalThis.AbortController();
  const response = Object.assign(new EventEmitter(), {
    writableLength: 0,
    destroyed: false,
    writableEnded: false,
    write: () => false,
    destroy() {
      this.destroyed = true;
    },
  });
  await expect(
    writeSse(response, 'x'.repeat(16385), controller.signal),
  ).rejects.toMatchObject({ code: 'SLOW_READER' });
  expect(response.destroyed).toBe(true);
  response.destroyed = false;
  const started = Date.now();
  // El temporizador mantiene el proceso vivo mientras se espera el deadline de drenaje.
  const keepAlive = delay(5200);
  await expect(
    writeSse(response, 'data: x\n\n', controller.signal),
  ).rejects.toMatchObject({ code: 'SLOW_READER' });
  expect(Date.now() - started).toBeLessThan(5500);
  expect(response.destroyed).toBe(true);
  await keepAlive;
}, 7000);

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
      '/api/v1/events/{id}/mass-sale/reservation-requests',
      '/api/v1/reservations/{id}/mass-sale/purchase-requests',
      '/api/v1/mass-sale/requests/{workId}',
      '/api/v1/events/{id}/queue/stream',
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
      '/api/v1/events/{id}/queue/stream',
      '/api/v1/events/{id}/mass-sale/reservation-requests',
      '/api/v1/reservations/{id}/mass-sale/purchase-requests',
      '/api/v1/mass-sale/requests/{workId}',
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
