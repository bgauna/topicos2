import { HttpError } from '@ticketera/contracts/http';
import { inInventoryUnit } from './unit.js';

const selectGate =
  'SELECT owner_id,generation,refund_starts_at,refund_date_revision,refund_date_operation FROM app.event_sale WHERE event_id=$1';
const conflict = () => new HttpError('CONFLICT');
const unavailable = () => new HttpError('DEPENDENCY_UNAVAILABLE');

export function ticketingRefundDates(connection) {
  const unit = (budget, work, onCommit) =>
    inInventoryUnit(connection, budget, onCommit, work);
  return {
    gate(id, budget) {
      return unit(budget, async (query) => {
        const [row] = await query(selectGate, [id]);
        return { generation: row?.generation ?? '0' };
      });
    },
    reconcile(id, proof, budget) {
      return unit(budget, async (query) => {
        const [current] = await query(selectGate, [id]);
        if (proof.pending || proof.id !== id || !current) throw unavailable();
        if (current.refund_date_operation) throw unavailable();
        if (
          current.refund_date_revision === proof.revision &&
          current.refund_starts_at?.toISOString() === proof.starts_at
        )
          return;
        const [row] = await query(selectGate + ' FOR UPDATE', [id]);
        if (
          !row ||
          proof.id !== id ||
          proof.pending ||
          row.refund_date_operation
        )
          throw unavailable();
        if (
          row.refund_starts_at &&
          row.refund_starts_at.toISOString() !== proof.starts_at
        )
          throw unavailable();
        if (BigInt(row.refund_date_revision ?? 0) > BigInt(proof.revision))
          throw unavailable();
        if (row.refund_date_revision !== proof.revision)
          await query(
            'UPDATE app.event_sale SET refund_starts_at=$2,refund_date_revision=$3 WHERE event_id=$1',
            [id, proof.starts_at, proof.revision],
          );
      });
    },
    transition(id, input, budget, onCommit) {
      return unit(
        budget,
        async (query) => {
          let [gate] = await query(selectGate + ' FOR UPDATE', [id]);
          if (!gate && input.phase === 'FENCE' && input.generation === '0') {
            await query(
              'INSERT INTO app.event_sale(event_id,owner_id) VALUES($1,$2) ON CONFLICT(event_id) DO NOTHING',
              [id, input.owner_id],
            );
            [gate] = await query(selectGate + ' FOR UPDATE', [id]);
          }
          if (!gate || gate.owner_id !== input.owner_id) throw conflict();
          const [receipt] = await query(
            'SELECT * FROM app.refund_date_receipt WHERE operation_id=$1',
            [input.operation_id],
          );
          if (
            receipt &&
            (receipt.event_id !== id ||
              receipt.old_revision !== input.old_revision ||
              receipt.new_revision !== input.new_revision ||
              receipt.generation !== input.generation ||
              receipt.old_starts_at.toISOString() !== input.old_starts_at ||
              receipt.starts_at.toISOString() !== input.starts_at)
          )
            throw conflict();
          if (input.phase === 'FENCE') {
            if (receipt) return { state: receipt.state };
            if (
              gate.generation !== input.generation ||
              gate.refund_date_operation ||
              BigInt(input.new_revision) !== BigInt(input.old_revision) + 1n ||
              (gate.refund_starts_at &&
                gate.refund_starts_at.toISOString() !== input.old_starts_at) ||
              BigInt(gate.refund_date_revision ?? 0) >
                BigInt(input.old_revision)
            )
              throw conflict();
            await query(
              'INSERT INTO app.refund_date_receipt(operation_id,event_id,old_revision,new_revision,generation,starts_at,old_starts_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
              [
                input.operation_id,
                id,
                input.old_revision,
                input.new_revision,
                input.generation,
                input.starts_at,
                input.old_starts_at,
              ],
            );
            await query(
              'UPDATE app.event_sale SET refund_date_operation=$2 WHERE event_id=$1',
              [id, input.operation_id],
            );
            return { state: 'FENCED' };
          }
          const state = input.phase === 'APPLY' ? 'APPLIED' : 'ABORTED';
          if (receipt?.state === state) return { state };
          if (
            receipt?.state !== 'FENCED' ||
            gate.refund_date_operation !== input.operation_id
          )
            throw conflict();
          if (state === 'APPLIED')
            await query(
              'UPDATE app.event_sale SET refund_date_operation=NULL,refund_starts_at=$2,refund_date_revision=$3 WHERE event_id=$1',
              [id, input.starts_at, input.new_revision],
            );
          else
            await query(
              'UPDATE app.event_sale SET refund_date_operation=NULL WHERE event_id=$1',
              [id],
            );
          await query(
            'UPDATE app.refund_date_receipt SET state=$2 WHERE operation_id=$1',
            [input.operation_id, state],
          );
          return { state };
        },
        onCommit,
      );
    },
  };
}
