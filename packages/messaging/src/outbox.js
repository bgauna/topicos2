import { Buffer } from 'node:buffer';
import { URL } from 'node:url';
import { setTimeout } from 'node:timers/promises';
import { jetstream } from '@nats-io/jetstream';
import { connect } from '@nats-io/transport-node';

export function publisherSettings(user, server, password) {
  if (server === undefined && password === undefined) return undefined;
  const url = new URL(server);
  if (
    !['nats:', 'tls:'].includes(url.protocol) ||
    !url.hostname ||
    url.username ||
    url.password ||
    (url.pathname && url.pathname !== '/') ||
    url.search ||
    url.hash ||
    !password?.match(/^[a-f0-9]{48}$/)
  ) {
    throw new Error('Configuración del publicador inválida.');
  }
  return { servers: url.href, user, pass: password };
}

export function natsPublisher(
  config,
  subject,
  stream = 'CORE_EVENTS',
  identity = (fact) => fact.event_id,
) {
  let connection;
  let closed = false;
  return {
    async publish(fact) {
      if (closed) throw new Error('Publicador detenido.');
      if (!connection || connection.isClosed()) {
        connection = await connect({
          ...config,
          inboxPrefix: '_INBOX.' + config.user,
          timeout: 2_000,
          maxReconnectAttempts: 0,
        });
        if (closed) {
          await connection.close();
          throw new Error('Publicador detenido.');
        }
      }
      return jetstream(connection).publish(
        subject,
        Buffer.from(JSON.stringify(fact)),
        {
          msgID: identity(fact),
          expect: { streamName: stream },
          timeout: 2_000,
        },
      );
    },
    async close() {
      closed = true;
      await connection?.close();
    },
  };
}

export function outboxPublisher({
  claim,
  settle,
  contract,
  publisher,
  stream = 'CORE_EVENTS',
  observe = () => {},
}) {
  async function poll() {
    const rows = await claim();
    for (const row of rows) {
      const {
        event_id,
        type,
        version,
        aggregate_id,
        revision,
        occurred_at,
        correlation_id,
        causation_id,
        payload,
      } = row;
      let retry = null;
      try {
        const fact = contract.parse({
          event_id,
          type,
          version,
          aggregate_id,
          ...(revision === null ? {} : { revision: String(revision) }),
          occurred_at: occurred_at.toISOString(),
          correlation_id,
          ...(causation_id === null ? {} : { causation_id }),
          payload,
        });
        const ack = await publisher.publish(fact);
        if (
          ack?.stream !== stream ||
          !Number.isSafeInteger(ack.seq) ||
          ack.seq < 1
        ) {
          throw new Error('Confirmación JetStream inválida.');
        }
      } catch {
        retry = Math.min(
          60_000,
          500 * 2 ** Math.min(row.attempts - 1, 7) +
            Math.floor(Math.random() * 251),
        );
      }
      const settled = await settle(event_id, row.claim_token, retry);
      observe({
        operation: 'outbox',
        result: !settled ? 'LEASE_LOST' : retry === null ? 'SENT' : 'RETRY',
        event_id,
        attempts: row.attempts,
      });
    }
    return rows.length;
  }
  function start() {
    const controller = new globalThis.AbortController();
    const task = (async () => {
      while (!controller.signal.aborted) {
        try {
          await poll();
        } catch {
          observe({ operation: 'outbox', result: 'STORAGE_UNAVAILABLE' });
        }
        try {
          await setTimeout(500, undefined, { signal: controller.signal });
        } catch {
          return;
        }
      }
    })();
    return async () => {
      controller.abort();
      await publisher.close();
      await task;
    };
  }
  return { poll, start };
}
