import process from 'node:process';
import {
  purchaseConfirmed,
  purchaseConfirmedSubject,
} from '@ticketera/contracts/sales';
import { natsPublisher, outboxPublisher } from '@ticketera/messaging';
import {
  refundConfirmed,
  refundConfirmedSubject,
} from '@ticketera/contracts/refunds';

export function ticketingOutbox(connection, publisherSettings) {
  return outboxPublisher({
    async claim() {
      return (await connection.query('SELECT * FROM app.claim_outbox(8)'))[0];
    },
    async settle(eventId, token, retry) {
      const [rows] = await connection.query(
        'SELECT app.settle_outbox($1, $2, $3) AS settled',
        { bind: [eventId, token, retry] },
      );
      return rows[0].settled;
    },
    contract: purchaseConfirmed,
    publisher: natsPublisher(publisherSettings, purchaseConfirmedSubject),
    observe: (record) =>
      process.stdout.write(
        JSON.stringify({ service: 'ticketing', ...record }) + '\n',
      ),
  });
}

export function ticketingRefundOutbox(
  connection,
  publisherSettings,
  customPublisher,
) {
  const stream = 'REFUND_EVENTS';
  return outboxPublisher({
    async claim() {
      return (
        await connection.query('SELECT * FROM app.claim_refund_outbox(8)')
      )[0];
    },
    async settle(eventId, token, retry) {
      const [rows] = await connection.query(
        'SELECT app.settle_refund_outbox($1,$2,$3) AS settled',
        { bind: [eventId, token, retry] },
      );
      return rows[0].settled;
    },
    contract: refundConfirmed,
    publisher:
      customPublisher ??
      natsPublisher(publisherSettings, refundConfirmedSubject, stream),
    stream,
    observe: (record) =>
      process.stdout.write(
        JSON.stringify({ service: 'ticketing', stream, ...record }) + '\n',
      ),
  });
}
