import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { HttpError } from '@ticketera/contracts/http';
import {
  decimalPrice,
  inventoryOutput,
  maxInventoryBigint,
  minorUnits,
} from '@ticketera/contracts/inventory';
import { inInventoryUnit } from './unit.js';

const conflict = () => {
  throw new HttpError('CONFLICT');
};

function planChanges(input, zone, seats, commitments, active) {
  const mode = input.mode ?? zone?.mode;
  if (!mode) throw new HttpError('INVALID_INPUT');
  const replacing = zone && mode !== zone.mode;
  const structural =
    !zone ||
    replacing ||
    (mode === 'GENERAL' &&
      input.capacity !== undefined &&
      input.capacity !== zone.capacity) ||
    (input.seats !== undefined &&
      (input.seats.length !== seats.length ||
        input.seats.some(
          (item) =>
            !seats.some(
              (seat) =>
                item.seat_code === seat.seat_code &&
                item.enabled === seat.enabled,
            ),
        )));

  // La ruta local nunca inicia coordinación, aun con puerta cerrada.
  if (active && structural)
    throw new HttpError('CRITICAL_CHANGE_REQUIRES_OPERATION');
  if (replacing && commitments.size) conflict();
  if (
    mode === 'GENERAL' &&
    input.capacity !== undefined &&
    input.capacity < (zone?.reserved_count ?? 0) + (zone?.sold_count ?? 0)
  )
    conflict();
  if (
    input.seats !== undefined &&
    seats.some((seat) => {
      const next = input.seats.find(
        (item) => item.seat_code === seat.seat_code,
      );
      return (
        commitments.has(seat.id) && (!next || (seat.enabled && !next.enabled))
      );
    })
  )
    conflict();

  const minor = minorUnits(input.price).toString();
  if (
    zone &&
    zone.price_minor !== minor &&
    BigInt(zone.price_revision) === maxInventoryBigint
  )
    conflict();
  return { input, zone, mode, seats, replacing, minor, structural };
}

async function writeZone(query, event, change) {
  const { input, zone, mode, seats, replacing, minor } = change;
  let id = zone?.id;
  const nextSeats = input.seats ?? [];
  if (input.seats !== undefined || replacing) {
    for (const seat of seats) {
      const next = nextSeats.find(
        ({ seat_code }) => seat_code === seat.seat_code,
      );
      if (!next || replacing)
        await query('DELETE FROM app.seat WHERE id=$1', [seat.id]);
      else if (next.enabled !== seat.enabled)
        await query('UPDATE app.seat SET enabled=$2 WHERE id=$1', [
          seat.id,
          next.enabled,
        ]);
    }
  }
  if (replacing) await query('DELETE FROM app.zone WHERE id=$1', [id]);

  if (!zone || replacing) {
    id = randomUUID();
    await query(
      'INSERT INTO app.zone(id,event_id,zone_code,mode,price_minor,capacity) VALUES($1,$2,$3,$4,$5,$6)',
      [
        id,
        event,
        input.zone_code,
        mode,
        minor,
        mode === 'GENERAL' ? input.capacity : null,
      ],
    );
  } else if (change.structural || zone.price_minor !== minor) {
    await query(
      'UPDATE app.zone SET price_revision=price_revision+CASE WHEN price_minor=$2 THEN 0 ELSE 1 END, price_minor=$2, capacity=$3 WHERE id=$1',
      [id, minor, input.capacity ?? zone.capacity],
    );
  }
  for (const item of nextSeats) {
    if (replacing || !seats.some((seat) => seat.seat_code === item.seat_code))
      await query(
        'INSERT INTO app.seat(id,event_id,zone_id,seat_code,enabled) VALUES($1,$2,$3,$4,$5)',
        [randomUUID(), event, id, item.seat_code, item.enabled],
      );
  }
  const [updated] = await query('SELECT * FROM app.zone WHERE id=$1', [id]);
  return {
    id,
    zone_code: updated.zone_code,
    mode: updated.mode,
    price: decimalPrice(updated.price_minor),
    currency: updated.currency,
    scale: updated.scale,
    price_revision: updated.price_revision,
    capacity: updated.capacity,
    seats:
      updated.mode === 'NUMBERED'
        ? await query(
            'SELECT id,seat_code,enabled FROM app.seat WHERE zone_id=$1 ORDER BY seat_code,id',
            [id],
          )
        : [],
  };
}

export function ticketingInventory(connection) {
  return async ({ authority, input, budget, onCommit }) => {
    const event = authority.id;
    return inInventoryUnit(connection, budget, onCommit, async (query) => {
      // Leer y bloquear primero; la unicidad cubre el caso inicial sin fila.
      const readGate = () =>
        query('SELECT * FROM app.event_sale WHERE event_id=$1 FOR UPDATE', [
          event,
        ]);
      let [gate] = await readGate();
      if (!gate) {
        if (input.expected_revision !== '0') conflict();
        if (authority.state !== 'DRAFT')
          throw new HttpError('CRITICAL_CHANGE_REQUIRES_OPERATION');
        await query(
          'INSERT INTO app.event_sale(event_id,owner_id) VALUES($1,$2) ON CONFLICT(event_id) DO NOTHING',
          [event, authority.owner_id],
        );
        [gate] = await readGate();
      }
      if (gate.owner_id !== authority.owner_id)
        throw new HttpError('NOT_FOUND');
      if (
        gate.config_revision !== input.expected_revision ||
        BigInt(gate.config_revision) === maxInventoryBigint
      )
        conflict();
      if (['CANCELLED', 'FINISHED'].includes(authority.state)) conflict();

      const zones = await query(
        'SELECT * FROM app.zone WHERE event_id=$1 AND zone_code=ANY($2::text[]) ORDER BY id FOR UPDATE',
        [event, input.zones.map(({ zone_code }) => zone_code)],
      );
      const seats = await query(
        'SELECT * FROM app.seat WHERE zone_id=ANY($1::uuid[]) ORDER BY id FOR UPDATE',
        [zones.map(({ id }) => id)],
      );
      const occupied = await query(
        'SELECT seat_id FROM app.seat_occupancy WHERE seat_id=ANY($1::uuid[]) ORDER BY seat_id',
        [seats.map(({ id }) => id)],
      );
      const held = new Set(occupied.map(({ seat_id }) => seat_id));
      const active =
        authority.state !== 'DRAFT' ||
        gate.gate === 'OPEN' ||
        gate.generation !== '0' ||
        gate.prepared_revision !== null ||
        gate.authorized_revision !== null;
      const plans = input.zones.map((item) => {
        const zone = zones.find(
          ({ zone_code }) => zone_code === item.zone_code,
        );
        const ownedSeats = seats.filter(({ zone_id }) => zone_id === zone?.id);
        const hasCommitments = new Set(
          ownedSeats.filter(({ id }) => held.has(id)).map(({ id }) => id),
        );
        if ((zone?.reserved_count ?? 0) + (zone?.sold_count ?? 0) > 0)
          hasCommitments.add(zone.id);
        return planChanges(item, zone, ownedSeats, hasCommitments, active);
      });
      // Las filas existentes ya están bloqueadas por UUID antes de clasificar o escribir.
      const updated = [];
      for (const change of plans)
        updated.push(await writeZone(query, event, change));
      const [next] = await query(
        'UPDATE app.event_sale SET config_revision=config_revision+1 WHERE event_id=$1 RETURNING config_revision',
        [event],
      );
      const result = inventoryOutput.parse({
        event_id: event,
        revision: next.config_revision,
        zones: updated,
      });
      if (Buffer.byteLength(JSON.stringify(result)) > 16 * 1024)
        throw new HttpError('INVALID_INPUT');
      return result;
    });
  };
}
