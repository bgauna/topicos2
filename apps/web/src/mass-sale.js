import { computed, onScopeDispose, ref, shallowRef } from 'vue';
import { CoreError, uncertain } from './http.js';

const active = (state) => ['WAITING', 'OFFERING', 'TURNED'].includes(state);
const pending = (state) => ['PENDING', 'RUNNING'].includes(state);
const ownSnapshot = (row) => ({
  entryId: row.id,
  eventId: row.event_id,
  generation: row.generation,
  state: row.state,
  turnId: row.turn_id,
  validUntil: row.valid_until,
});
export function useMassSale(session, recovery, eventId) {
  const actor = session.user.value?.id;
  const life = new AbortController();
  const base = '/api/v1/events/' + eventId;
  const entry = shallowRef(null),
    channel = ref('INACTIVE'),
    error = shallowRef(null),
    busy = ref(false),
    leaving = ref(false),
    now = ref(Date.now());
  const record = ref(recovery.readMass(actor, eventId) ?? {});
  const current = () =>
    Boolean(actor) && !life.signal.aborted && session.user.value?.id === actor;
  const save = (next) => {
    record.value = next;
    if (current()) recovery.writeMass(actor, eventId, next);
  };
  let streamController,
    lastId,
    identity,
    checking = false;
  const ownCall = (path, options = {}) =>
    session.call(path, { ...options, auth: true, signal: life.signal });
  const canReserve = computed(
    () =>
      entry.value?.state === 'TURNED' &&
      Date.parse(entry.value.validUntil) > now.value &&
      !leaving.value &&
      !record.value.request &&
      !record.value.booking &&
      !record.value.terminal &&
      !busy.value,
  );
  const canPay = computed(
    () =>
      record.value.booking &&
      entry.value?.state === 'TURNED' &&
      entry.value.turnId === record.value.turnId &&
      Date.parse(entry.value.validUntil) > now.value &&
      !record.value.purchase &&
      !record.value.request &&
      !record.value.terminal &&
      Date.parse(record.value.booking.expires_at) > now.value &&
      !busy.value,
  );
  function disconnect() {
    streamController?.abort();
    channel.value = 'INACTIVE';
  }
  function connect() {
    disconnect();
    if (!current() || !active(entry.value?.state)) return;
    const controller = new AbortController();
    streamController = controller;
    const signal = globalThis.AbortSignal.any([life.signal, controller.signal]);
    let delay = 1000;
    async function loop() {
      while (!signal.aborted && current() && active(entry.value?.state)) {
        channel.value = 'CONNECTING';
        try {
          await session.stream(base + '/queue/stream', {
            signal,
            lastId,
            onOpen() {
              if (!signal.aborted) {
                channel.value = 'CONNECTED';
                if (error.value?.code === 'SSE_LIMIT') error.value = null;
              }
            },
            onSnapshot(value, id) {
              if (
                !current() ||
                signal.aborted ||
                value.eventId !== eventId ||
                value.entryId !== identity ||
                value.generation !== entry.value?.generation
              )
                return;
              if (
                entry.value?.revision !== undefined &&
                entry.value.generation === value.generation &&
                BigInt(value.revision) <= BigInt(entry.value.revision)
              )
                return;
              lastId = id;
              entry.value = value;
              delay = 1000;
              if (!active(value.state)) {
                channel.value = 'TERMINAL';
                controller.abort();
              }
            },
          });
          if (signal.aborted || !active(entry.value?.state)) return;
          channel.value = 'RECONNECTING';
        } catch (failure) {
          if (signal.aborted || !current()) return;
          if ([401, 403, 404].includes(failure.status)) {
            error.value = failure;
            entry.value = null;
            channel.value = 'INACTIVE';
            return;
          }
          channel.value = 'RECONNECTING';
          if (failure.status === 429) error.value = failure;
          delay = Math.max(delay, (failure.retryAfter ?? 0) * 1000);
        }
        await new Promise((resolve) => {
          const finish = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', finish);
            resolve();
          };
          const timer = setTimeout(
            finish,
            Math.min(10000, delay + Math.random() * 250),
          );
          signal.addEventListener('abort', finish, { once: true });
        });
        delay = Math.min(10000, delay * 2);
      }
    }
    loop();
  }
  function setEntry(row) {
    entry.value = ownSnapshot(row);
    identity = row.id;
    lastId = undefined;
    leaving.value = false;
    connect();
  }
  async function refresh() {
    if (!current()) return;
    try {
      const row = await ownCall(base + '/queue/me');
      if (current()) setEntry(row);
    } catch (failure) {
      if (current() && failure.status !== 404) error.value = failure;
    }
  }
  async function join() {
    if (busy.value || !current()) return;
    busy.value = true;
    error.value = null;
    try {
      const row = await ownCall(base + '/queue', { method: 'POST' });
      if (current()) {
        if (
          !record.value.request &&
          (!record.value.booking ||
            record.value.purchase ||
            record.value.terminal)
        )
          save({});
        setEntry(row);
      }
    } catch (failure) {
      if (current()) error.value = failure;
    } finally {
      if (current()) busy.value = false;
    }
  }
  async function leave() {
    leaving.value = true;
    error.value = null;
    try {
      const row = await ownCall(base + '/queue/me', { method: 'DELETE' });
      if (current() && !active(row.state)) {
        entry.value = ownSnapshot(row);
        disconnect();
        leaving.value = false;
      }
    } catch (failure) {
      if (current()) {
        error.value = failure;
        leaving.value = false;
      }
    }
  }
  function resolve(work) {
    if (!current()) return;
    const value = { ...record.value, work };
    if (pending(work.state)) {
      save(value);
      return;
    }
    delete value.request;
    if (work.state === 'SUCCEEDED') {
      if (work.phase === 'RESERVATION') {
        value.booking = work.result;
        value.turnId =
          record.value.request?.body.turn_id ?? record.value.turnId;
      } else value.purchase = work.result;
    } else {
      const message = work.error_code ?? 'TURN_UNAVAILABLE';
      error.value = new CoreError(message, message, 409);
      if (work.phase === 'CONFIRMATION' && message === 'PAYMENT_REJECTED')
        value.paymentRejected = true;
      else value.terminal = true;
    }
    save(value);
  }
  async function check() {
    const work = record.value.work;
    if (!current() || !work || !pending(work.state) || checking) return;
    checking = true;
    try {
      resolve(await ownCall('/api/v1/mass-sale/requests/' + work.work_id));
    } catch (failure) {
      if (current()) error.value = failure;
    } finally {
      checking = false;
    }
  }
  async function recover(reference) {
    if (!current() || busy.value || checking || record.value.request) return;
    if (!/^[a-f0-9-]{36}$/i.test(reference)) {
      error.value = new CoreError(
        'INVALID_INPUT',
        'La referencia del trabajo no es válida.',
      );
      return;
    }
    busy.value = true;
    error.value = null;
    try {
      const work = await ownCall('/api/v1/mass-sale/requests/' + reference);
      if (!current()) return;
      if (work.event_id !== eventId)
        throw new CoreError(
          'NOT_FOUND',
          'Este trabajo no pertenece al evento.',
          404,
        );
      const existing = record.value.work?.work_id === work.work_id;
      if (!existing) save({});
      resolve(work);
    } catch (failure) {
      if (current()) error.value = failure;
    } finally {
      if (current()) busy.value = false;
    }
  }
  async function submit(request) {
    if (!current() || busy.value) return;
    save({ ...record.value, request, work: null, paymentRejected: false });
    busy.value = true;
    error.value = null;
    try {
      resolve(
        await ownCall(request.path, {
          method: 'POST',
          body: request.body,
          key: request.key,
        }),
      );
    } catch (failure) {
      if (current()) {
        error.value = failure;
        if (!uncertain(failure)) save({ ...record.value, request: null });
      }
    } finally {
      if (current()) busy.value = false;
    }
  }
  const reserve = (line) =>
    canReserve.value &&
    submit({
      path: base + '/mass-sale/reservation-requests',
      key: crypto.randomUUID(),
      body: { turn_id: entry.value.turnId, lines: [line] },
    });
  const pay = (simulationCase) =>
    canPay.value &&
    submit({
      path:
        '/api/v1/reservations/' +
        record.value.booking.id +
        '/mass-sale/purchase-requests',
      key: crypto.randomUUID(),
      body: {
        turn_id: record.value.turnId,
        attemptRef: crypto.randomUUID(),
        contractVersion: 1,
        simulationCase,
      },
    });
  const repeat = () => record.value.request && submit(record.value.request);
  const timer = globalThis.setInterval(() => {
    now.value = Date.now();
    check();
  }, 1000);
  onScopeDispose(() => {
    globalThis.clearInterval(timer);
    life.abort();
    disconnect();
  });
  return {
    entry,
    channel,
    error,
    busy,
    leaving,
    record,
    now,
    canReserve,
    canPay,
    refresh,
    disconnect,
    recover,
    join,
    leave,
    connect,
    reserve,
    pay,
    repeat,
    check,
  };
}
