import pg from 'pg';
import { setTimeout, clearTimeout } from 'node:timers';
import { stableUuid, exactRevision } from '@ticketera/contracts/publication';

export function startQueueNotifications(config, notify) {
  let stopped = false,
    client,
    timer;
  async function connect() {
    if (stopped) return;
    const current = new pg.Client({
      ...config,
      database: 'waiting_room_db',
      connectionTimeoutMillis: 300,
    });
    client = current;
    let retrying = false;
    const retry = () => {
      if (stopped || retrying) return;
      retrying = true;
      current.end().catch(() => {});
      timer = setTimeout(() => connect(), 1000);
      timer.unref();
    };
    current.on('error', retry);
    current.on('end', retry);
    current.on('notification', ({ payload }) => {
      try {
        const data = JSON.parse(payload);
        notify({
          eventId: stableUuid.parse(data.eventId),
          revision: exactRevision.parse(data.revision),
        });
      } catch {
        /* El sondeo durable cubre cualquier aviso perdido. */
      }
    });
    try {
      await current.connect();
      await current.query('LISTEN queue_revision');
    } catch {
      retry();
    }
  }
  connect();
  return async () => {
    stopped = true;
    clearTimeout(timer);
    await client?.end().catch(() => {});
  };
}
