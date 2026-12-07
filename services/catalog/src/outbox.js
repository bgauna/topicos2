import process from 'node:process';
import {
  catalogEventRevised,
  catalogSubject,
} from '@ticketera/contracts/catalog';
import { natsPublisher, outboxPublisher } from '@ticketera/messaging';

export function catalogOutbox(connection, publisherSettings) {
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
    contract: catalogEventRevised,
    publisher: natsPublisher(publisherSettings, catalogSubject),
    observe: (record) =>
      process.stdout.write(
        JSON.stringify({ service: 'catalog', ...record }) + '\n',
      ),
  });
}
