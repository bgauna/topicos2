import { randomUUID } from 'node:crypto';
import { HttpError } from '@ticketera/contracts/http';
import {
  decimalPrice,
  maxInventoryBigint,
  minorUnits,
} from '@ticketera/contracts/inventory';
import { inInventoryUnit } from './unit.js';
import { saleIsOpen } from './inventory-reads.js';
import { digestTuple } from '@ticketera/contracts/publication';
import {
  lockMassPermit,
  requireActivePermit,
  requireConventional,
  ticketingMode,
} from './mass-admission.js';

const conflict = () => new HttpError('CONFLICT');
export const money = { currency: 'ARS', scale: 2 };

export const eventGate = async (query, event) =>
  (
    await query('SELECT * FROM app.event_sale WHERE event_id=$1 FOR SHARE', [
      event,
    ])
  )[0];

export async function ownedReservation(query, id, actor, lock = false) {
  const [row] = await query(
    'SELECT * FROM app.reservation WHERE id=$1 AND customer_id=$2' +
      (lock ? ' FOR UPDATE' : ''),
    [id, actor],
  );
  if (!row) throw new HttpError('NOT_FOUND');
  return row;
}

export const reservationLines = (query, id) =>
  query(
    'SELECT * FROM app.reservation_line WHERE reservation_id=$1 ORDER BY id',
    [id],
  );

export function sumMinor(lines) {
  let total = 0n;
  for (const line of lines) {
    total += BigInt(line.unit_minor) * BigInt(line.quantity);
    if (total > maxInventoryBigint) throw new HttpError('INVALID_INPUT');
  }
  return total.toString();
}

export function reservationView(row, lines) {
  return {
    id: row.id,
    event_id: row.event_id,
    state: row.state,
    created_at: row.created_at.toISOString(),
    expires_at: row.expires_at.toISOString(),
    total: decimalPrice(sumMinor(lines)),
    ...money,
    lines: lines.map(
      ({
        id,
        zone_id,
        seat_id,
        mode,
        quantity,
        price_revision,
        unit_minor,
      }) => ({
        id,
        zone_id,
        seat_id,
        mode,
        quantity,
        price_revision,
        unit_price: decimalPrice(unit_minor),
        ...money,
      }),
    ),
  };
}

// El modo se prelee para seleccionar la guarda; se revalida bajo la misma puerta.
export async function lockInventory(query, event, lines) {
  const ids = [...new Set(lines.map(({ zone_id }) => zone_id))].sort();
  const info = await query(
    'SELECT id,mode FROM app.zone WHERE event_id=$1 AND id=ANY($2::uuid[]) ORDER BY id',
    [event, ids],
  );
  if (info.length !== ids.length) throw conflict();
  const zones = new Map();
  for (const zone of info) {
    const [current] = await query(
      'SELECT * FROM app.zone WHERE event_id=$1 AND id=$2' +
        (zone.mode === 'GENERAL' ? ' FOR UPDATE' : ' FOR SHARE'),
      [event, zone.id],
    );
    if (current?.mode !== zone.mode) throw conflict();
    zones.set(zone.id, current);
  }
  const seatIds = lines.map(({ seat_id }) => seat_id).filter(Boolean);
  const seats = await query(
    'SELECT * FROM app.seat WHERE event_id=$1 AND id=ANY($2::uuid[]) ORDER BY id FOR UPDATE',
    [event, seatIds],
  );
  const occupants = await query(
    'SELECT * FROM app.seat_occupancy WHERE seat_id=ANY($1::uuid[]) ORDER BY seat_id FOR UPDATE',
    [seatIds],
  );
  return {
    zones,
    seats: new Map(seats.map((row) => [row.id, row])),
    occupants: new Map(occupants.map((row) => [row.seat_id, row])),
  };
}

export function ensureHeld(lines, { zones, seats, occupants }) {
  for (const line of lines) {
    const zone = zones.get(line.zone_id);
    if (zone?.mode !== line.mode) throw conflict();
    if (line.mode === 'GENERAL' && zone.reserved_count < line.quantity)
      throw conflict();
    if (line.mode === 'NUMBERED') {
      const seat = seats.get(line.seat_id);
      const occupant = occupants.get(line.seat_id);
      if (
        seat?.zone_id !== line.zone_id ||
        occupant?.state !== 'HELD' ||
        occupant.reservation_line_id !== line.id
      )
        throw conflict();
    }
  }
}

export function reservations(connection, { ttlSeconds = 600 } = {}) {
  return {
    create(authority, actor, input, budget, onCommit, turn) {
      return inInventoryUnit(connection, budget, onCommit, async (query) => {
        const gate = await eventGate(query, authority.id);
        const mode = await ticketingMode(query, authority.id);
        let permit, digest;
        if (turn) {
          permit = await lockMassPermit(query, authority.id, actor, turn);
          digest = digestTuple(['mass-reservation', 1, input.lines]);
          if (permit.reservation_id) {
            if (permit.reservation_digest !== digest) throw conflict();
            const existing = await ownedReservation(
              query,
              permit.reservation_id,
              actor,
            );
            return reservationView(
              existing,
              await reservationLines(query, existing.id),
            );
          }
          requireActivePermit(mode, permit, 'INSTALLED');
        } else requireConventional(mode, true);
        if (!saleIsOpen(gate, authority)) throw new HttpError('SALE_DISABLED');
        const { zones, seats, occupants } = await lockInventory(
          query,
          authority.id,
          input.lines,
        );
        const lines = input.lines.map((line) => {
          const zone = zones.get(line.zone_id);
          if (zone.mode !== line.mode) throw conflict();
          if (
            zone.price_revision !== line.price_revision ||
            BigInt(zone.price_minor) !== minorUnits(line.price)
          )
            throw new HttpError('PRICE_QUOTE_STALE');
          if (line.mode === 'NUMBERED') {
            const seat = seats.get(line.seat_id);
            if (
              seat?.zone_id !== zone.id ||
              !seat.enabled ||
              occupants.has(seat.id)
            )
              throw conflict();
          }
          if (
            line.mode === 'GENERAL' &&
            zone.capacity - zone.reserved_count - zone.sold_count <
              line.quantity
          )
            throw conflict();
          return {
            ...line,
            id: randomUUID(),
            seat_id: line.seat_id ?? null,
            unit_minor: zone.price_minor,
          };
        });
        sumMinor(lines);
        const [row] = await query(
          "WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS effective) INSERT INTO app.reservation(id,event_id,customer_id,state,created_at,expires_at) SELECT $1,$2,$3,'HELD',effective,least(effective+$4::integer*interval '1 second',$5::timestamptz) FROM instant WHERE $5::timestamptz IS NULL OR effective<$5 RETURNING *",
          [
            randomUUID(),
            authority.id,
            actor,
            ttlSeconds,
            permit?.valid_until ?? null,
          ],
        );
        if (!row) throw new HttpError('TURN_UNAVAILABLE');
        if (permit)
          await query(
            "UPDATE app.mass_permit SET state='BOUND',revision=revision+1,reservation_id=$2,reservation_digest=$3 WHERE turn_id=$1",
            [turn, row.id, digest],
          );
        for (const line of lines) {
          await query(
            'INSERT INTO app.reservation_line(id,reservation_id,event_id,zone_id,mode,quantity,seat_id,price_revision,unit_minor) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9)',
            [
              line.id,
              row.id,
              authority.id,
              line.zone_id,
              line.mode,
              line.quantity,
              line.seat_id,
              line.price_revision,
              line.unit_minor,
            ],
          );
          const changed =
            line.mode === 'GENERAL'
              ? await query(
                  'UPDATE app.zone SET reserved_count=reserved_count+$2 WHERE id=$1 AND capacity::bigint-reserved_count-sold_count >= $2 RETURNING id',
                  [line.zone_id, line.quantity],
                )
              : await query(
                  "INSERT INTO app.seat_occupancy(seat_id,reservation_line_id,state) VALUES($1,$2,'HELD') RETURNING seat_id",
                  [line.seat_id, line.id],
                );
          if (changed.length !== 1) throw conflict();
        }
        return reservationView(row, lines);
      });
    },
    confirmationContext(id, actor, attemptRef, budget) {
      return inInventoryUnit(connection, budget, undefined, async (query) => {
        const row = await ownedReservation(query, id, actor);
        const [attempt] = await query(
          'SELECT id FROM app.payment_attempt WHERE reservation_id=$1 AND attempt_ref=$2',
          [id, attemptRef],
        );
        return { eventId: row.event_id, knownAttempt: attempt !== undefined };
      });
    },
  };
}
