import { randomUUID } from 'node:crypto';
import {
  setInterval,
  clearInterval,
  setTimeout,
  clearTimeout,
} from 'node:timers';
import { createBudget } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import {
  sseLimits as limits,
  snapshotFrame,
  terminalQueueState,
} from '@ticketera/contracts/queue-sse';
import { writeSse } from '@ticketera/contracts/sse-transport';

const samePosition = (a, b) =>
  a.state === b.state &&
  a.position === b.position &&
  a.turnId === b.turnId &&
  a.validUntil === b.validUntil;
const activeFor = (lease, started) =>
  started +
  Math.max(0, lease.lease_until.getTime() - lease.observed_at.getTime());

export function sseChannels(
  store,
  fresh,
  { instance = randomUUID(), now = Date.now } = {},
) {
  const channels = new Map();
  let timer,
    working = false,
    lastSweep = 0;
  const live = () =>
    [...channels.values()].filter(
      (channel) => channel.ready && !channel.closed,
    );
  function wake(channel) {
    channel.wake?.();
    channel.wake = null;
  }
  async function close(channel, reason) {
    if (channel.closed) return;
    channel.closed = reason;
    channels.delete(channel.id);
    clearTimeout(channel.expiryTimer);
    clearTimeout(channel.authTimer);
    clearTimeout(channel.positionTimer);
    clearTimeout(channel.leaseTimer);
    if (
      reason !== 'TERMINAL' &&
      channel.response &&
      !channel.response.destroyed
    )
      channel.response.destroy();
    wake(channel);
    if (channel.lease) await store.release(channel.lease).catch(() => {});
  }
  async function authorize(channel, kind, budget = createBudget()) {
    if (!(await store.take(kind))) return false;
    const actor = await fresh(channel.claims, { trace: channel.trace, budget });
    if (actor.role !== 'CLIENT') throw new HttpError('FORBIDDEN');
    authenticated(channel);
    return true;
  }
  function authenticated(channel) {
    if (channel.closed) return;
    channel.lastAuth = now();
    clearTimeout(channel.authTimer);
    channel.authTimer = setTimeout(
      () => close(channel, 'AUTHORIZATION'),
      limits.authDeadlineMs,
    );
    channel.authTimer.unref();
  }
  function observed(channel) {
    channel.lastPoll = now();
    clearTimeout(channel.positionTimer);
    channel.positionTimer = setTimeout(
      () => close(channel, 'STALE'),
      limits.freshnessMs,
    );
    channel.positionTimer.unref();
  }
  function leased(channel, until) {
    channel.leaseUntil = until;
    clearTimeout(channel.leaseTimer);
    channel.leaseTimer = setTimeout(
      () => close(channel, 'LEASE_LOST'),
      Math.max(1, until - now()),
    );
    channel.leaseTimer.unref();
  }
  function notify({ eventId, revision }) {
    for (const channel of channels.values()) {
      if (channel.eventId === eventId && BigInt(revision) > channel.dirty)
        channel.dirty = BigInt(revision);
    }
  }
  async function open({ eventId, gateway, claims, trace, budget, signal }) {
    if (claims.exp * 1000 <= now()) throw new HttpError('UNAUTHENTICATED');
    if (channels.size >= limits.instance) throw new HttpError('SSE_LIMIT');
    const channel = {
      id: randomUUID(),
      eventId,
      claims,
      trace,
      dirty: 0n,
      lastAuth: 0,
      lastPoll: now(),
      lastHeartbeat: now(),
      lastRenew: now(),
    };
    channels.set(channel.id, channel);
    try {
      if (!(await authorize(channel, 'identity_open', budget)))
        throw new HttpError('SSE_LIMIT');
      const started = now();
      const { lease, snapshot } = await store.admit({
        actor: claims.sub,
        eventId,
        instance,
        gateway,
        exp: claims.exp,
        connectionId: channel.id,
      });
      channel.lease = lease;
      if (channel.closed || signal.aborted) {
        await store.release(lease);
        throw new HttpError('UNAUTHENTICATED');
      }
      leased(channel, activeFor(lease, started));
      channel.deadline = Math.min(
        claims.exp * 1000,
        started + limits.sessionMs,
        lease.deadline.getTime(),
      );
      channel.snapshot = snapshot;
      while (channel.dirty > BigInt(channel.snapshot.revision)) {
        if (signal.aborted || channel.closed)
          throw new HttpError('UNAUTHENTICATED');
        const rows = await store.snapshots([lease], 'snapshot');
        if (!rows?.length) throw new HttpError('DEPENDENCY_UNAVAILABLE');
        channel.snapshot = rows[0].snapshot;
      }
      if (
        channel.snapshot.state === 'TURNED' &&
        !(await authorize(channel, 'identity_emit', budget))
      )
        throw new HttpError('SSE_LIMIT');
      observed(channel);
      channel.lastHeartbeat = now();
      channel.lastRenew = started;
      if (signal.aborted || channel.deadline <= now())
        throw new HttpError('UNAUTHENTICATED');
      channel.pending = { value: channel.snapshot, event: 'snapshot' };
      channel.ready = true;
      return {
        close: () => close(channel, 'CLIENT_CLOSED'),
        async run(response, abort) {
          channel.response = response;
          const stop = () => close(channel, 'CLIENT_CLOSED');
          abort.addEventListener('abort', stop, { once: true });
          channel.expiryTimer = setTimeout(
            () => close(channel, 'EXPIRED'),
            Math.max(1, channel.deadline - now()),
          );
          try {
            while (!channel.closed && !abort.aborted) {
              if (now() >= channel.deadline || now() >= channel.leaseUntil) {
                await close(channel, 'EXPIRED');
                break;
              }
              if (now() - channel.lastAuth >= limits.authDeadlineMs) {
                await close(channel, 'AUTHORIZATION');
                break;
              }
              const item = channel.pending;
              if (!item && !channel.heartbeat) {
                await new Promise((resolve) => {
                  channel.wake = resolve;
                });
                continue;
              }
              channel.pending = null;
              if (item) channel.sent = true;
              channel.heartbeat = false;
              await writeSse(
                response,
                item
                  ? snapshotFrame(item.value, item.event)
                  : ': heartbeat\n\n',
                abort,
              );
              if (item && terminalQueueState(item.value.state)) {
                await close(channel, 'TERMINAL');
                break;
              }
            }
            return channel.closed ?? 'CLIENT_CLOSED';
          } catch (error) {
            if (error.code === 'SLOW_READER') throw error;
            if (channel.closed) return channel.closed;
            throw error;
          } finally {
            abort.removeEventListener('abort', stop);
          }
        },
      };
    } catch (error) {
      await close(channel, 'REJECTED');
      throw error;
    }
  }
  async function revalidate(current) {
    const groups = new Map();
    for (const channel of current.filter(
      (c) => now() - c.lastAuth >= limits.authMs,
    )) {
      const key = channel.claims.sub + '|' + channel.claims.auth_version;
      const members = groups.get(key) ?? [];
      members.push(channel);
      groups.set(key, members);
    }
    await Promise.all(
      [...groups.values()].slice(0, 20).map(async (members) => {
        try {
          if (await authorize(members[0], 'identity_periodic')) {
            for (const member of members)
              if (member !== members[0]) authenticated(member);
          }
        } catch {
          await Promise.all(
            members.map((member) => close(member, 'AUTHORIZATION')),
          );
        }
      }),
    );
  }
  async function positions(current) {
    const due = current
      .filter(
        (c) =>
          !c.closed &&
          (c.dirty > BigInt(c.snapshot.revision) ||
            now() - c.lastPoll >= limits.positionMs),
      )
      .sort((a, b) => a.lastPoll - b.lastPoll)
      .slice(0, 32);
    if (!due.length) return;
    const rows = await store.snapshots(due.map((c) => c.lease));
    if (!rows) return;
    const byId = new Map(rows.map((row) => [row.connectionId, row.snapshot]));
    await Promise.all(
      due.map(async (channel) => {
        if (channel.closed) return;
        const snapshot = byId.get(channel.id);
        if (!snapshot) {
          await close(channel, 'LEASE_LOST');
          return;
        }
        observed(channel);
        if (BigInt(snapshot.revision) <= BigInt(channel.snapshot.revision))
          return;
        const prior = channel.snapshot;
        channel.snapshot = snapshot;
        if (samePosition(prior, snapshot)) return;
        if (snapshot.state === 'TURNED') {
          try {
            if (!(await authorize(channel, 'identity_emit'))) {
              await close(channel, 'AUTHORIZATION');
              return;
            }
          } catch {
            await close(channel, 'AUTHORIZATION');
            return;
          }
        }
        if (channel.closed) return;
        // Si ya se observó terminalidad, una notificación intermedia nunca la reemplaza.
        if (
          !channel.pending ||
          !terminalQueueState(channel.pending.value.state)
        ) {
          channel.pending = {
            value: snapshot,
            event: channel.sent ? 'position' : 'snapshot',
          };
          wake(channel);
        }
      }),
    );
  }
  async function renew(current) {
    const due = current
      .filter((c) => !c.closed && now() - c.lastRenew >= limits.renewMs)
      .sort((a, b) => a.lastRenew - b.lastRenew)
      .slice(0, 32);
    if (!due.length) return;
    const started = now();
    const rows = await store.renew(due.map((c) => c.lease));
    if (!rows) return;
    const byId = new Map(rows.map((row) => [row.connection_id, row]));
    for (const channel of due) {
      if (channel.closed) continue;
      const row = byId.get(channel.id);
      if (!row) {
        await close(channel, 'LEASE_LOST');
        continue;
      }
      channel.lastRenew = started;
      leased(channel, activeFor(row, started));
    }
  }
  async function tick() {
    if (working) return;
    working = true;
    try {
      const current = live();
      for (const channel of current) {
        const instant = now();
        if (instant >= channel.deadline || instant >= channel.leaseUntil)
          await close(channel, 'EXPIRED');
        else if (instant - channel.lastAuth >= limits.authDeadlineMs)
          await close(channel, 'AUTHORIZATION');
        else if (instant - channel.lastPoll >= limits.freshnessMs)
          await close(channel, 'STALE');
        else if (instant - channel.lastHeartbeat >= limits.heartbeatMs) {
          channel.lastHeartbeat = instant;
          channel.heartbeat = true;
          wake(channel);
        }
      }
      const sweep = now() - lastSweep >= 1000;
      if (sweep) lastSweep = now();
      await Promise.allSettled([
        positions(current),
        renew(current),
        revalidate(current),
        ...(sweep ? [store.sweep()] : []),
      ]);
    } finally {
      working = false;
    }
  }
  return {
    open,
    notify,
    tick,
    start() {
      timer = setInterval(() => tick().catch(() => {}), limits.tickMs);
      timer.unref();
      return async () => {
        clearInterval(timer);
        await Promise.all(
          [...channels.values()].map((c) => close(c, 'SHUTDOWN')),
        );
      };
    },
  };
}
