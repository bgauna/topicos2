import { HttpError } from '@ticketera/contracts/http';
import {
  digestTuple,
  saleCommandDigest,
  currentSale,
  commandReceipt,
} from '@ticketera/contracts/publication';
import { inInventoryUnit } from './unit.js';
import { applyInventoryChanges } from './inventory.js';
import { fenceMassSale } from './mass-admission.js';

const gateQuery =
  'SELECT event_id,owner_id,generation,gate,prepared_revision,authorized_revision,open_evidence,config_revision FROM app.event_sale WHERE event_id=$1';
function current(gate) {
  const {
    event_id,
    generation,
    gate: state,
    prepared_revision,
    authorized_revision,
  } = gate;
  return currentSale.parse({
    event_id,
    generation,
    gate: state,
    prepared_revision,
    authorized_revision,
  });
}
const commandQuery =
  'SELECT event_id,digest,result FROM app.sale_command WHERE command_id=$1';
const conflict = () => new HttpError('CONFLICT');

async function criticalChange(query, gate, change) {
  await query('SAVEPOINT critical_inventory');
  try {
    await applyInventoryChanges(query, gate, change, false);
    const inventory = await structure(query, gate.event_id);
    if (!inventory.valid) throw conflict();
    await query('RELEASE SAVEPOINT critical_inventory');
    return inventory;
  } catch (error) {
    if (
      !['CONFLICT', 'INVALID_INPUT'].includes(error.code) &&
      !/^23/.test(error.original?.code ?? '')
    )
      throw error;
    await query('ROLLBACK TO SAVEPOINT critical_inventory');
    await query('RELEASE SAVEPOINT critical_inventory');
    return { valid: false };
  }
}

async function structure(query, id) {
  const zones = await query(
    'SELECT id,zone_code,mode,capacity,reserved_count,sold_count FROM app.zone WHERE event_id=$1 ORDER BY id FOR UPDATE',
    [id],
  );
  const seats = await query(
    'SELECT id,zone_id,seat_code,enabled FROM app.seat WHERE event_id=$1 ORDER BY id FOR UPDATE',
    [id],
  );
  // La FK compuesta vincula toda ocupación existente a su línea y asiento.
  // Partir de la línea permite detectar también la ausencia de ocupación.
  const numbered = await query(
    `SELECT l.seat_id,CASE WHEN refund.ticket_id IS NOT NULL THEN 'REFUNDED' ELSE r.state END AS reservation_state,o.state AS occupancy_state
       FROM app.reservation_line l JOIN app.reservation r ON r.id=l.reservation_id
       LEFT JOIN app.seat_occupancy o ON o.reservation_line_id=l.id AND o.seat_id=l.seat_id
       LEFT JOIN app.purchase_line p ON p.reservation_line_id=l.id
       LEFT JOIN app.ticket t ON t.purchase_line_id=p.id AND t.unit_ordinal=1
       LEFT JOIN app.refund_reimbursement refund ON refund.ticket_id=t.id
       WHERE l.event_id=$1 AND l.mode='NUMBERED'`,
    [id],
  );
  const totals = await query(
    `SELECT l.zone_id,COALESCE(sum(l.quantity::numeric) FILTER (WHERE r.state='HELD'),0) AS held,
       COALESCE(sum(l.quantity::numeric - COALESCE(refunds.count,0)) FILTER (WHERE r.state='CONFIRMED'),0) AS sold
       FROM app.reservation_line l JOIN app.reservation r ON r.id=l.reservation_id
       LEFT JOIN LATERAL (
         SELECT count(*) FROM app.purchase_line p JOIN app.ticket t ON t.purchase_line_id=p.id
           JOIN app.refund_reimbursement b ON b.ticket_id=t.id WHERE p.reservation_line_id=l.id
       ) refunds ON r.state='CONFIRMED'
       WHERE l.event_id=$1 AND l.mode='GENERAL' GROUP BY l.zone_id`,
    [id],
  );
  const enabled = new Set(
    seats.filter((seat) => seat.enabled).map(({ id }) => id),
  );
  const blocked = new Set(
    numbered
      .filter(({ reservation_state }) =>
        ['HELD', 'CONFIRMED'].includes(reservation_state),
      )
      .map(({ seat_id }) => seat_id),
  );
  const byZone = new Map(totals.map((item) => [item.zone_id, item]));
  const compatible =
    numbered.every(({ seat_id, reservation_state, occupancy_state }) =>
      ['EXPIRED', 'REFUNDED'].includes(reservation_state)
        ? occupancy_state === null
        : enabled.has(seat_id) &&
          occupancy_state === (reservation_state === 'HELD' ? 'HELD' : 'SOLD'),
    ) &&
    zones.every((zone) => {
      if (zone.mode !== 'GENERAL') return true;
      const counts = byZone.get(zone.id);
      return (
        BigInt(zone.reserved_count) === BigInt(counts?.held ?? 0) &&
        BigInt(zone.sold_count) === BigInt(counts?.sold ?? 0)
      );
    });
  const available =
    seats.some((seat) => seat.enabled && !blocked.has(seat.id)) ||
    zones.some(
      (zone) =>
        zone.mode === 'GENERAL' &&
        BigInt(zone.capacity) -
          BigInt(zone.reserved_count) -
          BigInt(zone.sold_count) >
          0n,
    );
  // Los precios y la revisión local no integran la identidad estructural.
  const digest = digestTuple([
    'INVENTORY_STRUCTURE',
    1,
    id,
    zones.map(({ id, zone_code, mode, capacity }) => [
      id,
      zone_code,
      mode,
      capacity,
    ]),
    seats.map(({ id, zone_id, seat_code, enabled }) => [
      id,
      zone_id,
      seat_code,
      enabled,
    ]),
  ]);
  return { valid: compatible && available, digest };
}

function sameCommand(stored, id, digest) {
  if (stored.event_id !== id) throw new HttpError('NOT_FOUND');
  if (stored.digest !== digest) throw conflict();
}
function sameScope(auth, id, commandId, command) {
  return (
    auth.event_id === id &&
    auth.command_id === commandId &&
    auth.command.digest === command.digest &&
    saleCommandDigest(id, commandId, auth.command) === command.digest
  );
}

export function saleCommands(connection) {
  const inspect = (id, budget, work) =>
    inInventoryUnit(connection, budget, undefined, (query) => work(query, id));
  async function status(id, budget) {
    return inspect(id, budget, async (query) => {
      const [gate] = await query(gateQuery, [id]);
      if (!gate) throw new HttpError('NOT_FOUND');
      return current(gate);
    });
  }
  async function lookup(id, commandId, budget) {
    return inspect(id, budget, async (query) => {
      const [stored] = await query(commandQuery, [commandId]);
      if (!stored || stored.event_id !== id) throw new HttpError('NOT_FOUND');
      const [gate] = await query(gateQuery, [id]);
      return { receipt: stored.result, current: current(gate) };
    });
  }
  async function put(id, commandId, command, { authorize, budget, onCommit }) {
    if (saleCommandDigest(id, commandId, command) !== command.digest)
      throw conflict();
    // El acuse inmutable previo se consulta con el presupuesto local y no
    // necesita una autorización de ejecución nueva.
    const stored = await inspect(
      id,
      budget,
      async (query) => (await query(commandQuery, [commandId]))[0],
    );
    if (stored) {
      sameCommand(stored, id, command.digest);
      return lookup(id, commandId, budget);
    }
    const auth = await authorize(command.operation_id);
    if (!sameScope(auth, id, commandId, command)) throw conflict();
    return inInventoryUnit(connection, budget, onCommit, async (query) => {
      const lockGate = () => query(gateQuery + ' FOR UPDATE', [id]);
      let [gate] = await lockGate();
      if (
        !gate &&
        ((command.phase === 'PREPARE' &&
          command.operation === 'PUBLISH' &&
          !auth.publication) ||
          (command.phase === 'CLOSE' && command.operation === 'CANCEL'))
      ) {
        // El mismo patrón de G07 serializa ambos inicializadores cuando falta la fila.
        await query(
          'INSERT INTO app.event_sale(event_id,owner_id) VALUES($1,$2) ON CONFLICT(event_id) DO NOTHING',
          [id, auth.owner_id],
        );
        [gate] = await lockGate();
      }
      if (!gate) throw conflict();
      const [prior] = await query(commandQuery, [commandId]);
      if (prior) {
        sameCommand(prior, id, command.digest);
        return { receipt: prior.result, current: current(gate) };
      }
      if (gate.owner_id !== auth.owner_id) throw conflict();
      const [collision] = await query(
        'SELECT command_id FROM app.sale_command WHERE event_id=$1 AND generation=$2 AND phase=$3',
        [id, command.generation, command.phase],
      );
      if (collision) throw conflict();
      let outcome = 'APPLIED';
      let rejection;
      let inventory;
      if (command.phase === 'CLOSE') {
        if (
          ['PUBLISH', 'REOPEN'].includes(command.operation) ||
          auth.publication ||
          BigInt(gate.generation) >= BigInt(command.generation)
        )
          throw conflict();
        const [sales] =
          command.operation === 'CANCEL'
            ? await query(
                'SELECT EXISTS(SELECT 1 FROM app.purchase WHERE event_id=$1) AS confirmed',
                [id],
              )
            : [];
        if (sales?.confirmed) {
          outcome = 'REJECTED';
          rejection = 'EVENT_HAS_CONFIRMED_SALES';
        } else {
          await fenceMassSale(query, id);
          [gate] = await query(
            "UPDATE app.event_sale SET generation=$2,gate='CLOSED',prepared_revision=NULL,authorized_revision=NULL,open_evidence=NULL WHERE event_id=$1 RETURNING *",
            [id, command.generation],
          );
          inventory = {
            digest: digestTuple(['CLOSE', id, command.generation, commandId]),
          };
        }
      } else if (command.phase === 'PREPARE') {
        const critical = command.operation === 'CRITICAL_INVENTORY_CHANGE';
        if (
          !['PUBLISH', 'REOPEN', 'CRITICAL_INVENTORY_CHANGE'].includes(
            command.operation,
          ) ||
          auth.publication ||
          (critical
            ? gate.generation !== command.generation ||
              gate.prepared_revision !== null ||
              !auth.change
            : BigInt(gate.generation) >= BigInt(command.generation))
        )
          throw conflict();
        if (critical) {
          const [closed] = await query(
            "SELECT result FROM app.sale_command WHERE event_id=$1 AND generation=$2 AND phase='CLOSE'",
            [id, command.generation],
          );
          if (
            closed?.result.operation_id !== command.operation_id ||
            closed.result.outcome !== 'APPLIED'
          )
            throw conflict();
        }
        inventory =
          gate.gate !== 'CLOSED'
            ? { valid: false }
            : critical
              ? await criticalChange(query, gate, auth.change)
              : await structure(query, id);
        if (!inventory.valid) outcome = 'REJECTED';
        else
          [gate] = await query(
            'UPDATE app.event_sale SET generation=$2,prepared_revision=$3,authorized_revision=NULL,open_evidence=NULL WHERE event_id=$1 RETURNING *',
            [id, command.generation, command.revision],
          );
      } else {
        if (gate.gate !== 'CLOSED') throw conflict();
        inventory = await structure(query, id);
        const proof = auth.publication;
        if (
          !proof ||
          proof.event_id !== id ||
          proof.operation_id !== command.operation_id ||
          proof.generation !== command.generation ||
          proof.revision !== command.revision ||
          gate.generation !== command.generation ||
          gate.prepared_revision !== command.revision ||
          inventory.digest !== proof.structure_digest ||
          !inventory.valid
        )
          throw conflict();
        const [prepared] = await query(commandQuery, [proof.preparation_id]);
        if (
          !prepared ||
          prepared.event_id !== id ||
          prepared.result.phase !== 'PREPARE' ||
          prepared.result.outcome !== 'APPLIED' ||
          prepared.result.operation_id !== command.operation_id ||
          prepared.result.generation !== command.generation ||
          prepared.result.revision !== command.revision ||
          prepared.result.structure_digest !== proof.structure_digest
        )
          throw conflict();
        [gate] = await query(
          "UPDATE app.event_sale SET gate='OPEN',authorized_revision=$2,open_evidence=$3::jsonb WHERE event_id=$1 RETURNING *",
          [id, command.revision, JSON.stringify(proof)],
        );
      }
      const receipt = commandReceipt.parse({
        command_id: commandId,
        event_id: id,
        operation_id: command.operation_id,
        phase: command.phase,
        generation: command.generation,
        revision: command.revision,
        outcome,
        structure_digest: outcome === 'APPLIED' ? inventory.digest : null,
        ...(rejection ? { rejection_code: rejection } : {}),
      });
      await query(
        'INSERT INTO app.sale_command(command_id,event_id,operation_id,generation,phase,digest,result) VALUES($1,$2,$3,$4,$5,$6,$7::jsonb)',
        [
          commandId,
          id,
          command.operation_id,
          command.generation,
          command.phase,
          command.digest,
          JSON.stringify(receipt),
        ],
      );
      return { receipt, current: current(gate) };
    });
  }
  return { put, lookup, status };
}
