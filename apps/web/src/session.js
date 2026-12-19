import { computed, readonly, shallowRef } from 'vue';
import { CoreError, request } from './http.js';
import { readQueueStream } from './queue-stream.js';

export function createSession(
  transport,
  { clock = Date.now, forget = () => {} } = {},
) {
  let token,
    timer,
    attempt = 0,
    expires = 0;
  const requests = new Set();
  const user = shallowRef(null);
  const ended = shallowRef(false);

  function invalidate(expired = false) {
    attempt++;
    for (const controller of requests) controller.abort();
    requests.clear();
    token = undefined;
    clearTimeout(timer);
    user.value = null;
    ended.value = expired;
  }
  async function login(credentials) {
    invalidate();
    const active = attempt;
    const login = await request(
      '/api/v1/auth/login',
      { method: 'POST', body: credentials },
      transport,
    );
    const deadline = Date.parse(login.expires_at);
    if (
      typeof login.token !== 'string' ||
      !Number.isFinite(deadline) ||
      deadline <= clock()
    )
      throw new CoreError(
        'INVALID_RESPONSE',
        'La respuesta de inicio de sesión es inválida.',
      );
    const current = await request(
      '/api/v1/auth/session',
      { token: login.token },
      transport,
    );
    if (attempt !== active) return null;
    if (
      !current.enabled ||
      !['CLIENT', 'EVENT_OWNER', 'ADMIN'].includes(current.role) ||
      typeof current.id !== 'string'
    )
      throw new CoreError(
        'INVALID_RESPONSE',
        'No pudimos confirmar los permisos de la sesión.',
      );
    expires = deadline;
    if (expires <= clock())
      throw new CoreError('UNAUTHENTICATED', 'La sesión venció.');
    token = login.token;
    user.value = Object.freeze({ id: current.id, role: current.role });
    timer = setTimeout(() => invalidate(true), Math.max(1, expires - clock()));
    return user.value;
  }
  function logout() {
    if (user.value) forget(user.value.id);
    invalidate();
  }
  async function call(path, options = {}) {
    const remembered = token;
    if (options.auth && (!remembered || expires <= clock())) {
      if (remembered) invalidate(true);
      throw new CoreError(
        'UNAUTHENTICATED',
        'Iniciá sesión para continuar.',
        401,
      );
    }
    const generation = attempt;
    const controller = new AbortController();
    if (options.auth) requests.add(controller);
    try {
      const result = await request(
        path,
        {
          ...options,
          signal: options.signal
            ? globalThis.AbortSignal.any([options.signal, controller.signal])
            : controller.signal,
          token: options.auth ? remembered : undefined,
        },
        transport,
      );
      if (options.auth && attempt !== generation)
        throw new globalThis.DOMException('Sesión reemplazada', 'AbortError');
      return result;
    } catch (error) {
      if (
        options.auth &&
        token === remembered &&
        (error.status === 401 || error.code === 'AUTH_VERSION_STALE')
      )
        invalidate(true);
      throw error;
    } finally {
      requests.delete(controller);
    }
  }
  async function stream(path, options) {
    if (!token || expires <= clock())
      throw new CoreError(
        'UNAUTHENTICATED',
        'Iniciá sesión para continuar.',
        401,
      );
    const remembered = token,
      generation = attempt;
    const controller = new AbortController();
    requests.add(controller);
    try {
      await readQueueStream(
        path,
        {
          ...options,
          token: remembered,
          signal: globalThis.AbortSignal.any([
            options.signal,
            controller.signal,
          ]),
          onSnapshot(value, id) {
            if (attempt === generation && !controller.signal.aborted)
              options.onSnapshot(value, id);
          },
        },
        transport,
      );
    } catch (error) {
      if (attempt === generation && error.status === 401) invalidate(true);
      throw error;
    } finally {
      requests.delete(controller);
    }
  }
  return {
    user: readonly(user),
    signedIn: computed(() => user.value !== null),
    ended: readonly(ended),
    login,
    logout,
    call,
    stream,
  };
}
