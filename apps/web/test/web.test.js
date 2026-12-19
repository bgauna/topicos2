import { afterEach, expect, it, vi } from 'vitest';
import { createSession } from '../src/session.js';
import { match } from '../src/navigation.js';
import { request, uncertain } from '../src/http.js';
import { createRecovery } from '../src/recovery.js';
import { randomUUID } from 'node:crypto';

const json = (data, status = 200) =>
  new globalThis.Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json', 'x-request-id': 'fixture' },
  });

afterEach(() => vi.useRealTimers());

it('conserva el contrato de sesión, usa el rol de Identity y descarta el JWT al vencer', async () => {
  vi.useFakeTimers();
  const id = randomUUID();
  const http = vi
    .fn()
    .mockResolvedValueOnce(
      json({
        token: 'jwt-de-prueba',
        expires_at: new Date(Date.now() + 1000).toISOString(),
      }),
    )
    .mockResolvedValueOnce(
      json({ id, role: 'EVENT_OWNER', enabled: true, auth_version: '5' }),
    )
    .mockResolvedValueOnce(json({ items: [] }));
  const session = createSession(http);
  await session.login({
    email: 'fixture@example.invalid',
    password: 'fixture',
  });
  expect(session.user.value).toEqual({ id, role: 'EVENT_OWNER' });
  expect(match('/gestion', session.user.value)).toEqual({
    screen: 'owner',
    id: undefined,
  });
  expect(match('/administracion', session.user.value)).toEqual({
    screen: 'denied',
  });
  await session.call('/api/v1/owner/events', { auth: true });
  expect(http.mock.calls[0][1].headers.Authorization).toBeUndefined();
  expect(http.mock.calls[1][1].headers.Authorization).toBe(
    'Bearer jwt-de-prueba',
  );
  expect(http.mock.calls[2][1].credentials).toBe('omit');
  await vi.advanceTimersByTimeAsync(1000);
  expect(session.user.value).toBeNull();
  expect(session.ended.value).toBe(true);
  await expect(
    session.call('/api/v1/owner/events', { auth: true }),
  ).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  expect(http).toHaveBeenCalledTimes(3);
});

it('diferencia permiso denegado, falta de conexión y resultado incierto', async () => {
  const reject = (code, status) =>
    request('/api/v1/events', {}, () =>
      Promise.resolve(json({ code, message: code }, status)),
    );
  await expect(reject('FORBIDDEN', 403)).rejects.toMatchObject({
    code: 'FORBIDDEN',
    status: 403,
    requestId: 'fixture',
  });
  await expect(reject('RESULT_UNKNOWN', 504)).rejects.toMatchObject({
    code: 'RESULT_UNKNOWN',
  });
  await expect(
    request('/api/v1/events', {}, () => Promise.reject(new Error('fixture'))),
  ).rejects.toMatchObject({ code: 'NETWORK' });
  expect(uncertain({ code: 'RESULT_UNKNOWN' })).toBe(true);
  expect(uncertain({ code: 'PAYMENT_REJECTED' })).toBe(false);
  expect(match('/reservas/' + randomUUID(), null).screen).toBe('login');
});

function fixtureStorage() {
  const data = new Map();
  return {
    get length() {
      return data.size;
    },
    key: (index) => [...data.keys()][index] ?? null,
    getItem: (id) => data.get(id),
    setItem: (id, value) => data.set(id, value),
    removeItem: (id) => data.delete(id),
  };
}
it('conserva el intento canónico por titular durante una recarga, sin credenciales ni reenvío bajo otro titular', () => {
  const storage = fixtureStorage();
  const buyer = randomUUID(),
    reservation = randomUUID(),
    other = randomUUID();
  let now = 5000;
  const store = createRecovery(storage, () => now);
  store.register(buyer, reservation);
  expect(store.isNew(buyer, reservation)).toBe(true);
  const original = store.save(buyer, reservation, 'APPROVAL_PATH');
  const reloaded = createRecovery(storage, () => now);
  expect(reloaded.read(buyer, reservation)).toEqual(original);
  expect(reloaded.isNew(buyer, reservation)).toBe(false);
  expect(reloaded.read(other, reservation)).toBeNull();
  expect(reloaded.list(other)).toEqual([]);
  expect(JSON.parse(storage.getItem(storage.key(0)))).toEqual(original);
  now += 24 * 60 * 60 * 1000;
  expect(
    createRecovery(storage, () => now).read(buyer, reservation),
  ).toBeNull();
  expect(storage.length).toBe(0);
});

it('permite conservar la referencia solo en memoria cuando el navegador bloquea el almacenamiento', () => {
  const user = randomUUID(),
    reservation = randomUUID();
  const store = createRecovery(null);
  const attempt = store.save(user, reservation, 'DECLINE_PATH');
  expect(store.read(user, reservation)).toEqual(attempt);
  expect(createRecovery(null).read(user, reservation)).toBeNull();
  store.forget(user);
  expect(store.read(user, reservation)).toBeNull();
});

it('SSE incremental usa bearer y cancela stream y consulta al reemplazar la identidad', async () => {
  const a = randomUUID(),
    b = randomUUID(),
    event = randomUUID(),
    entry = randomUUID();
  let sink, streamOptions, oldOptions, finishOld;
  const transport = vi.fn(async (path, options) => {
    if (path.endsWith('/auth/login')) {
      const email = JSON.parse(options.body).email;
      return json({
        token: email,
        expires_at: new Date(Date.now() + 60000).toISOString(),
      });
    }
    if (path.endsWith('/auth/session')) {
      const id = options.headers.Authorization === 'Bearer actor-a' ? a : b;
      return json({ id, role: 'CLIENT', enabled: true });
    }
    if (path.endsWith('/queue/stream')) {
      streamOptions = options;
      return new globalThis.Response(
        new globalThis.ReadableStream({
          start(controller) {
            sink = controller;
          },
        }),
        { headers: { 'content-type': 'text/event-stream' } },
      );
    }
    oldOptions = options;
    return new Promise((resolve) => {
      finishOld = resolve;
    });
  });
  const session = createSession(transport),
    seen = [];
  const life = new globalThis.AbortController();
  const encode = (value) => new globalThis.TextEncoder().encode(value);
  await session.login({ email: 'actor-a', password: 'fixture' });
  const old = session
    .call('/api/v1/me/tickets', { auth: true })
    .catch((error) => error);
  const reading = session.stream('/api/v1/events/' + event + '/queue/stream', {
    signal: life.signal,
    lastId: '1:0',
    onSnapshot: (value, id) => seen.push({ value, id }),
  });
  await vi.waitFor(() => expect(sink).toBeDefined());
  expect(streamOptions.headers).toEqual({
    Accept: 'text/event-stream',
    Authorization: 'Bearer actor-a',
    'Last-Event-ID': '1:0',
  });
  expect(
    transport.mock.calls.find(([path]) => path.endsWith('/queue/stream'))[0],
  ).toBe('/api/v1/events/' + event + '/queue/stream');
  const first = {
    entryId: entry,
    eventId: event,
    generation: '1',
    state: 'WAITING',
    position: 2,
    revision: '1',
    observedAt: '2026-12-18T00:00:00.000Z',
  };
  sink.enqueue(encode(': heartbeat\n\nid: 1:1\nevent: snapshot\ndata: '));
  sink.enqueue(encode(JSON.stringify(first) + '\n\n'));
  await vi.waitFor(() => expect(seen).toEqual([{ value: first, id: '1:1' }]));
  session.logout();
  expect(streamOptions.signal.aborted).toBe(true);
  expect(oldOptions.signal.aborted).toBe(true);
  await session.login({ email: 'actor-b', password: 'fixture' });
  sink.enqueue(
    encode(
      'id: 1:2\ndata: ' +
        JSON.stringify({ ...first, revision: '2', position: 1 }) +
        '\n\n',
    ),
  );
  sink.close();
  finishOld(json({ items: [{ id: entry }] }));
  await reading;
  expect(await old).toMatchObject({ name: 'AbortError' });
  expect(seen).toHaveLength(1);
  expect(session.user.value.id).toBe(b);
  session.logout();
});

it('elimina referencias de trabajo de la identidad que cierra sesión', () => {
  const storage = fixtureStorage(),
    first = randomUUID(),
    second = randomUUID(),
    event = randomUUID();
  const recovery = createRecovery(storage);
  recovery.writeMass(first, event, { work: { work_id: randomUUID() } });
  recovery.writeMass(second, event, { work: { work_id: randomUUID() } });
  expect(recovery.readMass(first, event)).toBeDefined();
  recovery.forget(first);
  expect(recovery.readMass(first, event)).toBeUndefined();
  expect(recovery.readMass(second, event)).toBeDefined();
  expect(storage.length).toBe(0);
});
