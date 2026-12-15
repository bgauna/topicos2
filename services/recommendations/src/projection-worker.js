import { createHash, randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { setTimeout as delay } from 'node:timers/promises';
import { createBudget } from '@ticketera/contracts/budget';
import { createInternalClient } from '@ticketera/contracts/transport';
import { HttpError } from '@ticketera/contracts/http';
import {
  catalogEventRevised,
  catalogSubject,
} from '@ticketera/contracts/catalog';
import {
  purchaseConfirmed,
  purchaseConfirmedSubject,
} from '@ticketera/contracts/sales';
import {
  category,
  snapshotOperations,
} from '@ticketera/contracts/recommendations';
import {
  connect,
  jetstream,
  jetstreamManager,
} from '@ticketera/messaging/jetstream';

export const streamName = 'CORE_EVENTS';
export const consumerName = 'RECOMMENDATIONS';
const unavailable = () => new HttpError('DEPENDENCY_UNAVAILABLE');
const sourceKinds = { catalog: 'catalog', ticketing: 'purchase' };

export function parseProjectionEvent(message) {
  try {
    if (message.subject === catalogSubject) {
      const event = catalogEventRevised.parse(message.json());
      const { id, revision, state, title, starts_at } = event.payload;
      return {
        id: event.event_id,
        kind: 'catalog',
        data: {
          id,
          revision,
          state,
          category: category.parse(event.payload.category),
          ...(state === 'PUBLISHED' ? { title, starts_at } : {}),
        },
      };
    }
    if (message.subject === purchaseConfirmedSubject) {
      const event = purchaseConfirmed.parse(message.json());
      const { purchase_id, customer_id, event_id } = event.payload;
      return {
        id: event.event_id,
        kind: 'purchase',
        data: {
          purchase_id,
          customer_id,
          event_id,
          confirmed_at: event.occurred_at,
        },
      };
    }
  } catch {
    return undefined;
  }
  return undefined;
}

export async function consumeProjectionMessage(store, message, streamCreated) {
  if (!Number.isSafeInteger(message.seq) || message.seq < 1)
    throw unavailable();
  const event = parseProjectionEvent(message);
  await store.capture(message.seq, event, streamCreated);
  message.ack();
}

export function ownerSnapshotClient(owner, config) {
  const request = createInternalClient(config);
  const operations = snapshotOperations(owner);
  const call = (key, id, query) =>
    request(operations[key], {
      path: operations[key].path.replace(':id', id ?? ''),
      query,
      correlationId: randomUUID(),
      budget: createBudget(
        undefined,
        undefined,
        operations[key].serviceBudgetMs ?? 3000,
      ),
      retry: false,
    });
  return {
    create: () => call('create'),
    page: (id, cursor) => call('page', id, { cursor }),
    cancel: (id) => call('cancel', id),
    health: () => call('health'),
  };
}

function canonical(kind, row) {
  if (kind === 'purchase') {
    const { purchase_id, customer_id, event_id, confirmed_at } = row;
    return { purchase_id, customer_id, event_id, confirmed_at };
  }
  const { id, revision, category: name, state, title, starts_at } = row;
  return {
    id,
    revision,
    category: name,
    state,
    ...(state === 'PUBLISHED' ? { title, starts_at } : {}),
  };
}

async function loadSnapshot(store, generation, owner, client, signal) {
  const manifest = await client.create();
  const kind = sourceKinds[owner];
  try {
    await store.snapshot(generation, kind, manifest);
    let count = 0;
    let bytes = 0;
    let cursor;
    const seen = new Set();
    const digest = createHash('sha256');
    do {
      signal?.throwIfAborted();
      if (Date.now() >= Date.parse(manifest.expires_at)) throw unavailable();
      await delay(510, undefined, { signal });
      const reply = await client.page(manifest.id, cursor);
      if (
        reply.snapshot_id !== manifest.id ||
        (reply.next_cursor && reply.items.length === 0)
      )
        throw unavailable();
      const records = reply.items.map((row) => canonical(kind, row));
      for (const row of records) {
        const id = kind === 'catalog' ? row.id : row.purchase_id;
        if (seen.has(id)) throw unavailable();
        seen.add(id);
        const data = JSON.stringify(row) + '\n';
        digest.update(data);
        bytes += Buffer.byteLength(data);
        count++;
        if (count > manifest.rows || bytes > manifest.bytes)
          throw unavailable();
      }
      await store.load(generation, kind, records, {
        cursor: reply.next_cursor,
      });
      cursor = reply.next_cursor;
    } while (cursor);
    if (
      count !== manifest.rows ||
      bytes !== manifest.bytes ||
      digest.digest('hex') !== manifest.digest
    )
      throw unavailable();
    await store.verifySnapshot(generation, kind);
  } finally {
    await client.cancel(manifest.id).catch(() => {});
  }
}

async function healthy(owners) {
  try {
    const proof = await Promise.all(
      Object.values(owners).map((owner) => owner.health()),
    );
    const current = Date.now();
    return proof.every((row) => {
      const age = current - Date.parse(row.checked_at);
      return (
        age >= -2000 &&
        age < 120_000 &&
        (row.oldest_pending_seconds === null ||
          row.oldest_pending_seconds <= 120)
      );
    });
  } catch {
    return false;
  }
}

export async function reconcileProjection(store, owners, broker, signal) {
  return store.exclusively(async () => {
    signal?.throwIfAborted();
    const before = await broker.info();
    if (!(await store.stream(before))) throw unavailable();
    const generation = await store.begin(before.created);
    try {
      const results = await Promise.allSettled(
        Object.entries(owners).map(([owner, client]) =>
          loadSnapshot(store, generation, owner, client, signal),
        ),
      );
      if (results.some(({ status }) => status === 'rejected'))
        throw unavailable();
      const cut = await broker.info();
      if (!(await store.stream(cut)) || cut.created !== before.created)
        throw unavailable();
      const deadline = Date.now() + 120_000;
      for (;;) {
        signal?.throwIfAborted();
        if (Date.now() > deadline) throw unavailable();
        if (await store.replay(generation)) continue;
        const healthySources = await healthy(owners);
        try {
          const current = await broker.info();
          if (!(await store.stream(current)) || current.created !== cut.created)
            throw unavailable();
          if (await store.promote(generation, cut.last, healthySources, true))
            return generation;
        } catch (error) {
          const durable = await store.control();
          if (
            durable.active === generation &&
            durable.healthy &&
            durable.stream_created === cut.created
          )
            return generation;
          throw error;
        }
        await delay(100, undefined, { signal });
      }
    } catch (error) {
      await store.abandon(generation);
      throw error;
    }
  });
}

export function reconciliationDue(state, now) {
  return (
    !state.healthy ||
    !state.last_promoted ||
    now - state.last_promoted.getTime() >= 86_400_000
  );
}

export async function startProjection(store, config, observe = () => {}) {
  const abort = new globalThis.AbortController();
  const { signal } = abort;
  let nc, consumer, manager, consumerStream;
  async function startCapture() {
    if (!nc || nc.isClosed()) {
      nc = await connect(config.broker);
      manager = undefined;
      consumer = undefined;
    }
    manager ??= await jetstreamManager(nc, { checkAPI: false });
  }
  const broker = {
    async info() {
      const info = await manager.streams.info(streamName);
      if (
        !Number.isSafeInteger(info.state.last_seq) ||
        !Number.isSafeInteger(info.state.first_seq)
      )
        throw unavailable();
      return {
        created: info.created,
        first: Math.max(info.state.first_seq, 1),
        last: info.state.last_seq,
      };
    },
  };
  const owners = Object.fromEntries(
    Object.entries(config.owners).map(([name, settings]) => [
      name,
      ownerSnapshotClient(name, settings),
    ]),
  );
  let captureReady = false;
  const consume = async () => {
    while (!signal.aborted) {
      try {
        await startCapture();
        const before = await broker.info();
        if (!(await store.stream(before))) throw unavailable();
        if (!consumer || consumerStream !== before.created) {
          consumer = await jetstream(nc).consumers.get(
            streamName,
            consumerName,
          );
          consumerStream = before.created;
        }
        captureReady = true;
        const message = await consumer.next({ expires: 1000 });
        if (message) {
          const confirmed = await broker.info();
          if (
            !(await store.stream(confirmed)) ||
            confirmed.created !== before.created
          )
            throw unavailable();
          await consumeProjectionMessage(store, message, confirmed.created);
        }
      } catch {
        captureReady = false;
        consumer = undefined;
        await store.health(false).catch(() => {});
        if (!signal.aborted) {
          observe('capture_retry');
          await delay(1000, undefined, { signal }).catch(() => {});
        }
      }
    }
  };
  const reconcile = async () => {
    while (!signal.aborted) {
      try {
        if (captureReady) {
          const state = await store.control();
          const available = await healthy(owners);
          await store.health(available);
          if (available && reconciliationDue(state, Date.now())) {
            const promoted = await reconcileProjection(
              store,
              owners,
              broker,
              signal,
            );
            if (promoted) observe('reconciled');
          }
        }
      } catch {
        if (!signal.aborted) observe('reconciliation_retry');
      }
      await delay(captureReady ? 30_000 : 1000, undefined, { signal }).catch(
        () => {},
      );
    }
  };
  const cleanup = async () => {
    while (!signal.aborted) {
      try {
        await store.prune();
      } catch {
        observe('cleanup_retry');
      }
      await delay(2000, undefined, { signal }).catch(() => {});
    }
  };
  const running = Promise.allSettled([consume(), reconcile(), cleanup()]);
  let stopping;
  return () => {
    stopping ??= (async () => {
      abort.abort();
      await nc?.close();
      await running;
      await nc?.close();
    })();
    return stopping;
  };
}
