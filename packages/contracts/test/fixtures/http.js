import { createServer } from 'node:http';
import supertest from 'supertest';
import { z } from 'zod';
import { createHttpApp, HttpError } from '../../src/http-adapter.js';

export const privateValues = {
  token: 'SYNTHETIC-bearer-token',
  cookie: 'SYNTHETIC-private-cookie',
  password: 'SYNTHETIC-private-password',
  idempotencyKey: 'SYNTHETIC-idempotency-key',
  payment: 'SYNTHETIC-payment-data',
  query: 'SYNTHETIC-query-value',
  internal: 'SYNTHETIC-internal-exception',
  identity: 'SYNTHETIC-untrusted-identity',
};

export function observeHttp(makeApp) {
  const events = [];
  let now = 0n;
  const advance = (ms) => {
    now += BigInt(ms) * 1_000_000n;
  };
  const app = makeApp({
    clock: () => now,
    destination: {
      write(line) {
        events.push({ event: 'log', entry: JSON.parse(line) });
      },
    },
    advance,
  });
  const server = createServer((request, response) => {
    const writeHead = response.writeHead;
    response.writeHead = function (...args) {
      events.push({ event: 'headers', sent: this.headersSent });
      return writeHead.apply(this, args);
    };
    const end = response.end;
    response.end = function (...args) {
      events.push({
        event: 'end',
        sent: this.headersSent,
        body: args[0]?.toString(),
      });
      return end.apply(this, args);
    };
    app(request, response);
  });
  return { client: supertest(server), events };
}

export function fixtureHttp(
  phase,
  bodySchema = z.strictObject({ label: z.string().min(1).max(32) }),
) {
  return observeHttp(({ clock, destination, advance }) =>
    createHttpApp({
      service: 'identity',
      clock,
      destination,
      routes: [
        {
          method: 'post',
          path: '/fixture/:id',
          name: 'fixture.transport',
          input: {
            params: z.strictObject({ id: z.string().regex(/^[0-9]{1,4}$/) }),
            query: z.strictObject({ view: z.literal('compact').optional() }),
            body: bodySchema,
            headers: {
              keys: ['x-fixture-mode'],
              schema: z.strictObject({ 'x-fixture-mode': z.literal('sample') }),
            },
          },
          authenticate() {
            advance(12);
            if (phase === 'authentication')
              throw new HttpError('UNAUTHENTICATED');
            return { subject: 'fixture-subject' };
          },
          authorize(principal) {
            advance(8);
            if (
              phase === 'authorization' ||
              principal.subject !== 'fixture-subject'
            ) {
              throw new HttpError('FORBIDDEN');
            }
          },
          handle({ body }) {
            advance(25);
            if (phase === 'business') throw new HttpError('BUSINESS_REJECTED');
            if (phase === 'conflict') throw new HttpError('CONFLICT');
            if (phase === 'dependency')
              throw new HttpError('DEPENDENCY_UNAVAILABLE');
            if (phase === 'timeout') throw new HttpError('RESULT_UNKNOWN');
            if (phase === 'internal') throw new Error(privateValues.internal);
            if (phase === 'async')
              return Promise.reject(new Error(privateValues.internal));
            return {
              status: 200,
              body: {
                toJSON() {
                  advance(5);
                  if (phase === 'preparation')
                    throw new Error(privateValues.internal);
                  return { label: body.label };
                },
              },
            };
          },
        },
      ],
    }),
  );
}

export function withPrivateHeaders(request) {
  return request
    .set('authorization', 'Bearer ' + privateValues.token)
    .set('cookie', 'secret=' + privateValues.cookie)
    .set('x-idempotency-key', privateValues.idempotencyKey)
    .set('x-user-id', privateValues.identity)
    .set('x-fixture-mode', 'sample');
}
