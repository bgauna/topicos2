import {
  workMessage,
  workSubject,
  workStream,
  workConsumer,
} from '@ticketera/contracts/mass-work';
import { natsPublisher } from '@ticketera/messaging';
import { connect, jetstream } from '@ticketera/messaging/jetstream';
import { startLoop } from './mass-work-worker.js';

export function massWorkPublisher(
  store,
  config,
  {
    observe = () => {},
    publisher = natsPublisher(
      config,
      workSubject,
      workStream,
      (fact) => fact.messageId,
    ),
  } = {},
) {
  async function poll() {
    const rows = await store.claimOutbox();
    for (const row of rows) {
      let success = false;
      try {
        const ack = await publisher.publish(workMessage.parse(row.payload));
        success =
          ack?.stream === workStream &&
          Number.isSafeInteger(ack.seq) &&
          ack.seq > 0;
      } catch {
        /* Se conserva el mensaje durable para reintentar. */
      }
      await store.settleOutbox(row, success);
      observe({
        operation: 'mass-work-outbox',
        result: success ? 'ACK' : 'RETRY',
      });
    }
    return rows.length;
  }
  return {
    poll,
    close: () => publisher.close(),
    start() {
      const stop = startLoop(poll, observe, 'mass-work-outbox');
      return async () => {
        await publisher.close();
        await stop();
      };
    },
  };
}

export function massWorkConsumer(store, worker, config, observe = () => {}) {
  let connection, consumer;
  async function poll() {
    if (!connection || connection.isClosed()) {
      const next = await connect({
        ...config,
        inboxPrefix: '_INBOX.' + config.user,
        timeout: 2000,
        maxReconnectAttempts: 0,
      });
      try {
        consumer = await jetstream(next).consumers.get(
          workStream,
          workConsumer,
        );
        connection = next;
      } catch (error) {
        await next.close();
        throw error;
      }
    }
    const frame = await consumer.next({ expires: 1000 });
    if (!frame) return false;
    try {
      const message = workMessage.parse(frame.json());
      if (!(await store.messageResolved(message)))
        await worker.once('WORK', message);
      if (await store.messageResolved(message)) {
        frame.ack();
        return true;
      }
    } catch {
      observe({ operation: 'mass-work-consumer', result: 'RETRY' });
    }
    frame.nak(500);
    return false;
  }
  return {
    poll,
    close: async () => connection?.close(),
    start() {
      const stop = startLoop(poll, observe, 'mass-work-consumer');
      return async () => {
        await stop();
        await connection?.close();
      };
    },
  };
}
