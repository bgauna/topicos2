import { randomBytes, randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { createServer as tcpServer } from 'node:net';
import { afterEach, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createBudget, limits } from '../src/budget.js';
import { createInternalClient } from '../src/internal-http.js';

const correlationId = randomUUID();
const credential = {
  id: 'recovery-fixture',
  token: randomBytes(32).toString('base64url'),
};
const result = z.strictObject({ effects: z.int().nonnegative() });
const read = {
  method: 'GET',
  status: 200,
  output: result,
  retry: 'read',
  errors: ['FORBIDDEN'],
};
const identified = { ...read, method: 'PUT', retry: 'identified' };
const write = { ...read, method: 'POST', retry: 'never' };
const servers = [];

async function listen(server, protocol = 'http') {
  const sockets = new Set();
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  servers.push({ server, sockets });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return protocol + '://127.0.0.1:' + server.address().port;
}

afterEach(async () => {
  await Promise.all(
    servers.splice(0).map(({ server, sockets }) => {
      for (const socket of sockets) socket.destroy();
      return new Promise((resolve) => server.close(resolve));
    }),
  );
});

function respond(request, response, body) {
  response.writeHead(200, {
    'content-type': 'application/json; charset=utf-8',
    'x-request-id': request.headers['x-request-id'],
    'x-correlation-id': request.headers['x-correlation-id'],
  });
  response.end(JSON.stringify(body));
}

function options(path = '/fixture') {
  return { path, correlationId, budget: createBudget() };
}

describe('5.3 Presupuesto y transporte interno', () => {
  it('parte de 3000 ms, usa reloj monotónico y trunca cada fase', () => {
    let now = 0n;
    const budget = createBudget(() => now);
    expect(budget.remaining()).toBe(3000);
    expect(budget.require(limits.connect)).toBe(300);
    now = 2_623_000_000n;
    expect(budget.require(limits.read)).toBe(377);
    now = 2_900_000_000n;
    expect(budget.require(limits.sql)).toBe(100);
    expect(budget.require(limits.lock)).toBe(100);
    now = 3_000_000_000n;
    expect(() => budget.require()).toThrow(
      expect.objectContaining({ code: 'DEPENDENCY_UNAVAILABLE' }),
    );
  });

  it('pone fin a un establecimiento TLS real que no completa el handshake', async () => {
    let connected = 0;
    const origin = await listen(
      tcpServer(() => {
        connected++;
      }),
      'https',
    );
    const call = createInternalClient({ origin, credential });
    const state = options();
    await expect(call(write, state)).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
    expect(connected).toBe(1);
    expect(state.budget.remaining()).toBeLessThan(2750);
    expect(state.budget.remaining()).toBeGreaterThan(2150);
  });

  it('limita lectura real y clasifica consulta como 503 y escritura incierta como 504', async () => {
    let requests = 0;
    const origin = await listen(
      createServer((request, response) => {
        requests++;
        request.resume();
        response.writeHead(200, { 'content-type': 'application/json' });
        response.write('{');
      }),
    );
    const call = createInternalClient({ origin, credential });
    await expect(
      call(read, { ...options(), retry: false }),
    ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    const state = options();
    await expect(call(write, state)).rejects.toMatchObject({
      code: 'RESULT_UNKNOWN',
    });
    expect(requests).toBe(2);
    expect(state.budget.remaining()).toBeLessThan(2350);
    expect(state.budget.remaining()).toBeGreaterThan(1550);
  });

  it('marca como incierta la pérdida de una escritura y permite reconsulta y reenvío por identidad estable', async () => {
    const attempts = [];
    const pauses = [];
    const stored = new Map();
    let effects = 0;
    const origin = await listen(
      createServer((request, response) => {
        request.resume();
        request.once('end', () => {
          const id = request.url;
          attempts.push({
            id,
            method: request.method,
            trace: request.headers['x-request-id'],
            correlation: request.headers['x-correlation-id'],
          });
          if (request.method === 'GET')
            return respond(request, response, { effects: stored.get(id) });
          if (!stored.has(id)) {
            stored.set(id, ++effects);
            request.socket.destroy();
            return;
          }
          respond(request, response, { effects: stored.get(id) });
        });
      }),
    );
    const call = createInternalClient({
      origin,
      credential,
      wait: async (pause) => {
        pauses.push(pause);
      },
    });
    const path = '/fixture/' + randomUUID();
    await expect(
      call(write, { ...options(path), body: { item: 1 } }),
    ).rejects.toMatchObject({ code: 'RESULT_UNKNOWN' });
    expect(attempts).toHaveLength(1);
    await expect(call(read, options(path))).resolves.toEqual({ effects: 1 });
    const recovery = '/fixture/' + randomUUID();
    await expect(
      call(identified, { ...options(recovery), body: { item: 1 } }),
    ).resolves.toEqual({ effects: 2 });
    expect(effects).toBe(2);
    expect(attempts.map(({ id }) => id)).toEqual([
      path,
      path,
      recovery,
      recovery,
    ]);
    expect(new Set(attempts.map(({ trace }) => trace)).size).toBe(4);
    expect(
      attempts.every(({ correlation }) => correlation === correlationId),
    ).toBe(true);
    expect(pauses).toHaveLength(1);
    expect(pauses[0]).toBeGreaterThanOrEqual(50);
    expect(pauses[0]).toBeLessThanOrEqual(150);
  });

  it('hace a lo sumo dos intentos y omite reintento cuando el remanente no cubre jitter', async () => {
    let attempts = 0;
    const origin = await listen(
      createServer((request) => {
        attempts++;
        request.socket.destroy();
      }),
    );
    const call = createInternalClient({
      origin,
      credential,
      jitter: () => 100,
      wait: async () => {},
    });
    await expect(call(read, options())).rejects.toMatchObject({
      code: 'DEPENDENCY_UNAVAILABLE',
    });
    expect(attempts).toBe(2);
    const small = createBudget(undefined, undefined, 90);
    await expect(
      call(read, { ...options(), budget: small }),
    ).rejects.toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(attempts).toBe(3);
  });

  it('rechaza redirecciones y respuestas incompatibles sin seguirlas ni exponer el cuerpo', async () => {
    let attempts = 0;
    const origin = await listen(
      createServer((request, response) => {
        request.resume();
        attempts++;
        response.writeHead(302, {
          location: 'http://example.invalid',
          'content-type': 'text/html',
        });
        response.end('<html>private data</html>');
      }),
    );
    const call = createInternalClient({ origin, credential });
    const error = await call(read, options()).catch((failure) => failure);
    expect(error).toMatchObject({ code: 'DEPENDENCY_UNAVAILABLE' });
    expect(error.message).not.toContain('private data');
    expect(attempts).toBe(1);
  });
});
