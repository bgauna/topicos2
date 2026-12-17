import { randomUUID } from 'node:crypto';
import { clearTimeout, setTimeout } from 'node:timers';
import { createBudget } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import { routePath } from '@ticketera/contracts/publication';
import { refundDateFence, refundDateGate } from '@ticketera/contracts/refunds';
import { inCatalogUnit } from './unit.js';

export function catalogRefundDates(connection, events, call) {
  const unit = (budget, write, work) =>
    inCatalogUnit(connection, budget, write, work);
  const conflict = () => new HttpError('CONFLICT');
  async function confirmAbort(operation, budget) {
    return unit(budget, true, async (query) => {
      const [event] = await query(
        'SELECT revision,starts_at FROM app.event WHERE id=$1 FOR UPDATE',
        [operation.event_id],
      );
      if (
        event.revision !== operation.old_revision ||
        event.starts_at.toISOString() !== operation.old_starts_at.toISOString()
      )
        return false;
      const [row] = await query(
        "UPDATE app.refund_date_change SET phase='ABORT' WHERE id=$1 AND phase IN ('FENCE','ABORT') RETURNING id",
        [operation.id],
      );
      return Boolean(row);
    });
  }
  async function advance(id, budget) {
    const [operation] = await unit(budget, false, (query) =>
      query('SELECT * FROM app.refund_date_change WHERE id=$1', [id]),
    );
    if (operation.phase === 'DONE') return operation.result;
    const body = {
      operation_id: id,
      owner_id: operation.owner_id,
      old_revision: operation.old_revision,
      new_revision: String(BigInt(operation.old_revision) + 1n),
      generation: operation.generation,
      starts_at: operation.change.starts_at,
      old_starts_at: operation.old_starts_at.toISOString(),
    };
    const transition = (phase) =>
      call(refundDateFence, {
        path: routePath(refundDateFence, { id: operation.event_id }),
        body: { ...body, phase },
        correlationId: operation.trace.correlationId,
        budget,
        retry: false,
      });
    let result = operation.result;
    let abort = operation.phase === 'ABORT';
    if (operation.phase === 'FENCE') {
      const receipt = await transition('FENCE');
      if (!['FENCED', 'APPLIED'].includes(receipt.state)) throw conflict();
      try {
        result = await events.edit(
          operation.actor,
          operation.event_id,
          operation.change,
          operation.trace,
          budget,
          id,
        );
      } catch (error) {
        if (
          error.code !== 'CONFLICT' &&
          !/^23/.test(error.original?.code ?? '')
        )
          throw error;
        abort = await confirmAbort(operation, budget);
        if (!abort) throw error;
      }
    }
    const reply = await transition(abort ? 'ABORT' : 'APPLY');
    if (reply.state !== (abort ? 'ABORTED' : 'APPLIED')) throw conflict();
    await unit(budget, true, (query) =>
      query(
        "UPDATE app.refund_date_change SET phase='DONE' WHERE id=$1 AND phase=$2",
        [id, abort ? 'ABORT' : 'APPLY'],
      ),
    );
    return result;
  }
  return {
    async edit(actor, id, changes, trace, budget) {
      if (changes.starts_at === undefined)
        return events.edit(actor, id, changes, trace, budget);
      const current = await events.detail(actor, id, budget);
      if (
        current.revision !== changes.expected_revision ||
        current.state !== 'DRAFT'
      )
        throw conflict();
      if (current.starts_at === changes.starts_at)
        return events.edit(actor, id, changes, trace, budget);
      const { generation } = await call(refundDateGate, {
        path: routePath(refundDateGate, { id }),
        budget,
        correlationId: trace.correlationId,
        retry: false,
      });
      if (current.revision === '9223372036854775807') throw conflict();
      const operation = await unit(budget, true, async (query) => {
        const [row] = await query(
          'SELECT revision,state FROM app.event WHERE id=$1 FOR UPDATE',
          [id],
        );
        if (row.revision !== changes.expected_revision || row.state !== 'DRAFT')
          throw conflict();
        const [active] = await query(
          `SELECT EXISTS(SELECT 1 FROM app.event_intent WHERE event_id=$1 AND phase='ACTIVE')
                  OR EXISTS(SELECT 1 FROM app.refund_date_change WHERE event_id=$1 AND phase<>'DONE') AS active`,
          [id],
        );
        if (active.active) throw conflict();
        const opId = randomUUID();
        await query(
          'INSERT INTO app.refund_date_change(id,event_id,owner_id,actor,trace,change,old_revision,old_starts_at,generation) VALUES($1,$2,$3,$4::jsonb,$5::jsonb,$6::jsonb,$7,$8,$9)',
          [
            opId,
            id,
            current.owner_id,
            JSON.stringify({ id: actor.id, role: actor.role }),
            JSON.stringify({
              requestId: trace.requestId,
              correlationId: trace.correlationId,
            }),
            JSON.stringify(changes),
            current.revision,
            current.starts_at,
            generation,
          ],
        );
        return opId;
      });
      try {
        const result = await advance(operation, budget);
        if (result) return result;
      } catch {
        throw new HttpError('RESULT_UNKNOWN');
      }
      throw conflict();
    },
    start(observe) {
      let stopped = false;
      let timer;
      const tick = async () => {
        try {
          const rows = await unit(createBudget(), true, (query) =>
            query(
              `WITH candidates AS (
               SELECT id FROM app.refund_date_change WHERE phase<>'DONE' AND next_attempt_at<=clock_timestamp()
                ORDER BY next_attempt_at,id LIMIT 4 FOR UPDATE SKIP LOCKED)
              UPDATE app.refund_date_change SET next_attempt_at=clock_timestamp()+interval '5 seconds'
               WHERE id IN(SELECT id FROM candidates) RETURNING id`,
            ),
          );
          for (const { id } of rows) {
            if (stopped) return;
            try {
              await advance(id, createBudget());
            } catch {
              observe({ operation: 'refund-date', result: 'RETRY' });
            }
          }
        } catch {
          observe({ operation: 'refund-date', result: 'UNAVAILABLE' });
        } finally {
          if (!stopped) timer = setTimeout(tick, 1_000).unref();
        }
      };
      timer = setTimeout(tick, 1_000).unref();
      return () => {
        stopped = true;
        clearTimeout(timer);
      };
    },
  };
}
