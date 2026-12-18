import { createBudget } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import { modeDigest, permitDigest } from '@ticketera/contracts/mass-sale';
import { saleIsOpen } from './inventory-reads.js';
import { inInventoryUnit } from './unit.js';

const conflict = () => new HttpError('CONFLICT');
const forbiddenTurn = () => new HttpError('TURN_UNAVAILABLE');
export const ticketingMode = async (query, id) =>
  (
    await query('SELECT mode,generation FROM app.mass_mode WHERE event_id=$1', [
      id,
    ])
  )[0] ?? { mode: 'CONVENTIONAL', generation: '0' };

// La puerta comercial ya está bloqueada por el llamador.
export async function fenceMassSale(query, id) {
  await query(
    "UPDATE app.mass_mode SET mode='DRAINING',generation=generation+1 WHERE event_id=$1 AND mode IN ('MASS','PREPARING')",
    [id],
  );
}

export async function lockMassPermit(query, id, actor, turn) {
  const [permit] = await query(
    'SELECT * FROM app.mass_permit WHERE event_id=$1 AND customer_id=$2 AND turn_id=$3 FOR UPDATE',
    [id, actor, turn],
  );
  if (!permit) throw forbiddenTurn();
  return permit;
}

export function requireActivePermit(mode, permit, state) {
  if (
    mode.mode !== 'MASS' ||
    permit.generation !== mode.generation ||
    permit.state !== state
  )
    throw forbiddenTurn();
}

export function requireConventional(mode, reserve, massReservation = false) {
  if (
    massReservation ||
    !['CONVENTIONAL', ...(reserve ? [] : ['PREPARING'])].includes(mode.mode)
  )
    throw new HttpError('MASS_FLOW_REQUIRED');
}

const proof = (p) => ({
  turn_id: p.turn_id,
  customer_id: p.customer_id,
  generation: p.generation,
  arrival_seq: p.arrival_seq,
  state: p.state,
  revision: p.revision,
  installed_revision: p.valid_until ? '1' : null,
  valid_until: p.valid_until?.toISOString() ?? null,
});
const selectDoor = 'SELECT * FROM app.event_sale WHERE event_id=$1';
const updatePermit = async (query, id, state) =>
  (
    await query(
      'UPDATE app.mass_permit SET state=$2,revision=revision+1,terminal_at=clock_timestamp() WHERE turn_id=$1 RETURNING *',
      [id, state],
    )
  )[0];
async function reconcilePermit(query, row, current, open) {
  if (!['INSTALLED', 'BOUND'].includes(row.state)) return row;
  if (!open || current.mode !== 'MASS' || row.generation !== current.generation)
    return updatePermit(query, row.turn_id, 'REVOKED');
  const [time] = await query(
    'SELECT clock_timestamp()>=$1::timestamptz AS expired',
    [row.valid_until],
  );
  return time.expired ? updatePermit(query, row.turn_id, 'EXPIRED') : row;
}

export function massAdmission(connection) {
  const unit = (budget, work, onCommit) =>
    inInventoryUnit(connection, budget, onCommit, work);
  return {
    prune() {
      return unit(
        createBudget(),
        async (query) =>
          (await query('SELECT app.prune_mass_coordination() AS removed'))[0]
            .removed,
      );
    },
    status(id, budget) {
      return unit(budget, async (query) => {
        const [gate] = await query(selectDoor + ' FOR SHARE', [id]);
        return {
          ...(await ticketingMode(query, id)),
          open: gate?.gate === 'OPEN',
        };
      });
    },
    change(id, command, authority, budget, onCommit) {
      if (command.digest !== modeDigest(id, command)) throw conflict();
      return unit(
        budget,
        async (query) => {
          const [gate] = await query(selectDoor + ' FOR UPDATE', [id]);
          if (!gate) throw new HttpError('NOT_FOUND');
          const [receipt] = await query(
            'SELECT event_id,digest,result FROM app.mass_mode_receipt WHERE operation_id=$1 AND kind=$2',
            [command.operation_id, command.kind],
          );
          if (receipt) {
            if (receipt.event_id !== id || receipt.digest !== command.digest)
              throw conflict();
            return receipt.result;
          }
          const current = await ticketingMode(query, id);
          const open = gate.gate === 'OPEN';
          const admissionClosed = command.kind === 'PREPARE' && !open;
          const effective = admissionClosed
            ? 'CONVENTIONAL'
            : {
                PREPARE: 'PREPARING',
                OPEN: 'MASS',
                DRAIN: 'DRAINING',
                STOP: 'CONVENTIONAL',
              }[command.kind];
          const expected =
            command.kind === 'PREPARE'
              ? 'CONVENTIONAL'
              : command.kind === 'OPEN'
                ? 'PREPARING'
                : 'DRAINING';
          if (command.kind === 'DRAIN') {
            if (!['MASS', 'PREPARING', 'DRAINING'].includes(current.mode))
              throw conflict();
            if (current.mode === 'DRAINING') {
              if (current.generation !== command.generation) throw conflict();
            } else if (
              current.generation !== command.expected_generation ||
              BigInt(command.generation) !== BigInt(current.generation) + 1n
            )
              throw conflict();
          } else {
            if (
              current.mode !== expected ||
              current.generation !== command.expected_generation
            )
              throw conflict();
            if (
              BigInt(command.generation) !==
              BigInt(current.generation) +
                (command.kind === 'PREPARE' ? 1n : 0n)
            )
              throw conflict();
          }
          if (
            !admissionClosed &&
            ['PREPARE', 'OPEN'].includes(command.kind) &&
            (!authority ||
              !saleIsOpen(gate, authority) ||
              gate.refund_date_operation)
          )
            throw new HttpError('SALE_DISABLED');
          if (['OPEN', 'STOP'].includes(command.kind)) {
            const [active] = await query(
              "SELECT EXISTS(SELECT 1 FROM app.reservation WHERE event_id=$1 AND state='HELD') AS held",
              [id],
            );
            if (active.held) return { ...current, open, applied: false };
          }
          if (command.kind === 'STOP') {
            const [pending] = await query(
              'SELECT EXISTS(SELECT 1 FROM app.mass_work WHERE event_id=$1 AND terminal_at IS NULL) AS pending',
              [id],
            );
            if (pending.pending) return { ...current, open, applied: false };
          }
          const result = {
            mode: effective,
            generation: command.generation,
            open,
            applied: true,
          };
          await query(
            `INSERT INTO app.mass_mode(event_id,generation,mode,retired_before) VALUES($1,$2::bigint,$3::text,CASE WHEN $3::text='CONVENTIONAL' THEN $2::bigint ELSE 0::bigint END) ON CONFLICT(event_id) DO UPDATE SET generation=excluded.generation, mode=excluded.mode, retired_before=GREATEST(app.mass_mode.retired_before,excluded.retired_before)`,
            [id, command.generation, effective],
          );
          await query(
            'INSERT INTO app.mass_mode_receipt(operation_id,kind,event_id,generation,digest,result) VALUES($1,$2,$3,$4,$5,$6::jsonb)',
            [
              command.operation_id,
              command.kind,
              id,
              command.generation,
              command.digest,
              JSON.stringify(result),
            ],
          );
          if (command.kind === 'OPEN')
            await query(
              `INSERT INTO app.mass_cursor(event_id,generation,phase)
            SELECT $1,$2,phase FROM (VALUES('RESERVATION'),('CONFIRMATION')) phases(phase) ON CONFLICT DO NOTHING`,
              [id, command.generation],
            );
          return result;
        },
        onCommit,
      );
    },
    permit(id, command, budget, onCommit) {
      if (command.digest !== permitDigest(id, command)) throw conflict();
      return unit(
        budget,
        async (query) => {
          const [gate] = await query(selectDoor + ' FOR SHARE', [id]);
          const [generation] = await query(
            'SELECT retired_before FROM app.mass_mode WHERE event_id=$1 FOR UPDATE',
            [id],
          );
          const current = await ticketingMode(query, id);
          if (
            !gate ||
            current.generation === '0' ||
            BigInt(command.generation) > BigInt(current.generation)
          )
            throw forbiddenTurn();
          const [prior] = await query(
            'SELECT * FROM app.mass_permit WHERE turn_id=$1 FOR UPDATE',
            [command.turn_id],
          );
          if (
            prior &&
            (prior.event_id !== id ||
              prior.customer_id !== command.customer_id ||
              prior.generation !== command.generation ||
              prior.arrival_seq !== command.arrival_seq)
          )
            throw conflict();
          if (prior) {
            const stable = await reconcilePermit(
              query,
              prior,
              current,
              gate.gate === 'OPEN',
            );
            if (
              command.kind === 'REVOKE' &&
              ['INSTALLED', 'BOUND'].includes(stable.state)
            )
              return proof(
                await updatePermit(query, stable.turn_id, 'REVOKED'),
              );
            return proof(stable);
          }
          if (BigInt(command.generation) < BigInt(generation.retired_before))
            throw forbiddenTurn();
          const grant = command.kind === 'GRANT';
          if (grant) {
            if (
              current.mode !== 'MASS' ||
              current.generation !== command.generation ||
              gate.gate !== 'OPEN'
            )
              throw forbiddenTurn();
            const [capacity] = await query(
              "SELECT count(*)::int AS total FROM app.mass_permit WHERE event_id=$1 AND generation=$2 AND state IN ('INSTALLED','BOUND')",
              [id, command.generation],
            );
            if (capacity.total >= 24) throw conflict();
          }
          const [inserted] = await query(
            `WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS at)
           INSERT INTO app.mass_permit(turn_id,event_id,customer_id,generation,arrival_seq,state,valid_until,terminal_at)
           SELECT $1,$2,$3,$4,$5,CASE WHEN $6 THEN 'INSTALLED' ELSE 'REVOKED' END,
             CASE WHEN $6 THEN date_trunc('milliseconds',at)+interval '90 seconds' END,CASE WHEN NOT $6 THEN at END FROM instant RETURNING *`,
            [
              command.turn_id,
              id,
              command.customer_id,
              command.generation,
              command.arrival_seq,
              grant,
            ],
          );
          return proof(inserted);
        },
        onCommit,
      );
    },
    inspect(id, turns, budget, onCommit) {
      return unit(
        budget,
        async (query) => {
          const [gate] = await query(selectDoor + ' FOR SHARE', [id]);
          const current = await ticketingMode(query, id);
          const permits = await query(
            'SELECT * FROM app.mass_permit WHERE event_id=$1 AND turn_id=ANY($2::uuid[]) ORDER BY turn_id FOR UPDATE',
            [id, turns],
          );
          // Ya adquirimos las guardas de todo el lote en orden de UUID.
          // El reloj y las transiciones se resuelven juntos, sin N lecturas de tiempo.
          const terminal = await query(
            `WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS at)
            UPDATE app.mass_permit p SET state=CASE WHEN NOT $3::boolean OR generation<>$4::bigint THEN 'REVOKED' ELSE 'EXPIRED' END,
              revision=revision+1,terminal_at=instant.at FROM instant
            WHERE event_id=$1 AND turn_id=ANY($2::uuid[]) AND state IN ('INSTALLED','BOUND')
              AND (NOT $3::boolean OR generation<>$4::bigint OR valid_until<=instant.at)
            RETURNING p.*`,
            [
              id,
              turns,
              gate?.gate === 'OPEN' && current.mode === 'MASS',
              current.generation,
            ],
          );
          const updated = new Map(terminal.map((row) => [row.turn_id, row]));
          return permits.map((row) => proof(updated.get(row.turn_id) ?? row));
        },
        onCommit,
      );
    },
  };
}
