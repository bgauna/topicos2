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
