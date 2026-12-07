import { clearTimeout, setTimeout } from 'node:timers';
import { HttpError } from '@ticketera/contracts/http';
import { createBudget } from '@ticketera/contracts/budget';
import { inInventoryUnit } from './unit.js';
import {
  ensureHeld,
  eventGate,
  lockInventory,
  reservationLines,
} from './reservations.js';

export function expiration(connection) {
  const unit = (work) =>
    inInventoryUnit(connection, createBudget(), undefined, work);
  return {
    candidates(limit) {
      return unit((query) =>
        query(
          "SELECT id, event_id, GREATEST(0,EXTRACT(EPOCH FROM (clock_timestamp()-expires_at)))::float8 AS lag_seconds FROM app.reservation WHERE state='HELD' AND expires_at<=clock_timestamp() ORDER BY expires_at,id LIMIT $1",
          [limit],
        ),
      );
    },
    expire({ id, event_id }) {
      return unit(async (query) => {
        if (!(await eventGate(query, event_id))) return false;
        const [row] = await query(
          'SELECT * FROM app.reservation WHERE id=$1 AND event_id=$2 FOR UPDATE',
          [id, event_id],
        );
        if (row?.state !== 'HELD') return false;
        const lines = await reservationLines(query, row.id);
        const resources = await lockInventory(query, event_id, lines);
        const [expired] = await query(
          "WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS effective) UPDATE app.reservation SET state='EXPIRED',transitioned_at=effective FROM instant WHERE id=$1 AND expires_at<=effective RETURNING id",
          [id],
        );
        if (!expired) return false;
        ensureHeld(lines, resources);
        for (const line of lines) {
          const updated =
            line.mode === 'GENERAL'
              ? await query(
                  'UPDATE app.zone SET reserved_count=reserved_count-$2 WHERE id=$1 AND reserved_count >= $2 RETURNING id',
                  [line.zone_id, line.quantity],
                )
              : await query(
                  "DELETE FROM app.seat_occupancy WHERE seat_id=$1 AND reservation_line_id=$2 AND state='HELD' RETURNING seat_id",
                  [line.seat_id, line.id],
                );
          if (updated.length !== 1) throw new HttpError('CONFLICT');
        }
        return true;
      });
    },
  };
}

export function startSalesMaintenance({
  worker,
  batch,
  intervalMs,
  prune,
  observe,
}) {
  let stopped = false;
  let timer;
  const report = (error) =>
    observe({
      task: 'sales-maintenance',
      code: error instanceof HttpError ? error.code : 'INTERNAL_ERROR',
    });
  async function tick() {
    try {
      const rows = await worker.candidates(batch);
      if (rows.length)
        observe({
          task: 'reservation-expiration',
          candidates: rows.length,
          lag_seconds: rows[0].lag_seconds,
        });
      for (const row of rows) {
        if (stopped) return;
        try {
          await worker.expire(row);
        } catch (error) {
          report(error);
        }
      }
      if (!stopped && prune) await prune(batch);
    } catch (error) {
      report(error);
    } finally {
      if (!stopped) timer = setTimeout(tick, intervalMs).unref();
    }
  }
  timer = setTimeout(tick, intervalMs).unref();
  return () => {
    stopped = true;
    clearTimeout(timer);
  };
}
