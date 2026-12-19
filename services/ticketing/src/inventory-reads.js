import { HttpError } from '@ticketera/contracts/http';
import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { decimalPrice } from '@ticketera/contracts/inventory';
import { inInventoryUnit } from './unit.js';

export const saleIsOpen = (gate, authority) =>
  gate?.gate === 'OPEN' &&
  authority.state === 'PUBLISHED' &&
  gate.authorized_revision === authority.revision &&
  gate.prepared_revision === authority.revision;

const anchorSchema = z.strictObject({ event: z.uuid(), zone: z.uuid() });
const cursorFor = (event, zone) =>
  Buffer.from(JSON.stringify({ event, zone })).toString('base64url');
async function inventory(query, id, { limit, cursor }) {
  let anchor = null;
  if (cursor) {
    const decoded = anchorSchema.safeParse(parseCursor(cursor));
    if (
      !decoded.success ||
      decoded.data.event !== id ||
      cursor !== cursorFor(id, decoded.data.zone)
    )
      throw new HttpError('INVALID_INPUT');
    anchor = decoded.data.zone;
    if (
      !(
        await query('SELECT id FROM app.zone WHERE event_id=$1 AND id=$2', [
          id,
          anchor,
        ])
      ).length
    )
      throw new HttpError('INVALID_INPUT');
  }
  const zones = await query(
    'SELECT * FROM app.zone WHERE event_id=$1 AND ($2::uuid IS NULL OR id>$2) ORDER BY id LIMIT $3',
    [id, anchor, Number(limit) + 1],
  );
  const seats = await query(
    'SELECT s.id,s.zone_id,s.seat_code,s.enabled,o.seat_id IS NOT NULL AS occupied FROM app.seat s LEFT JOIN app.seat_occupancy o ON o.seat_id=s.id WHERE s.event_id=$1 AND s.zone_id=ANY($2::uuid[]) ORDER BY s.id',
    [id, zones.slice(0, Number(limit)).map(({ id }) => id)],
  );
  return zones.map((row) => ({
    row,
    seats: seats.filter((seat) => seat.zone_id === row.id),
    item: {
      id: row.id,
      zone_code: row.zone_code,
      mode: row.mode,
      price: decimalPrice(row.price_minor),
      price_revision: row.price_revision,
      currency: row.currency,
      scale: row.scale,
    },
  }));
}

function parseCursor(cursor) {
  try {
    return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
  } catch {
    return null;
  }
}

function page(id, rows, limit, view) {
  const zones = [];
  let bytes = 256;
  for (const row of rows.slice(0, Number(limit))) {
    const item = view(row);
    bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
    if (bytes > 16 * 1024) break;
    zones.push(item);
  }
  if (rows.length && !zones.length)
    throw new HttpError('DEPENDENCY_UNAVAILABLE');
  return {
    zones,
    next_cursor:
      rows.length > zones.length ? cursorFor(id, zones.at(-1).id) : null,
  };
}

export function inventoryReads(connection) {
  return {
    public(id, input, budget) {
      return inInventoryUnit(connection, budget, undefined, async (query) => {
        const [gate] = await query(
          'SELECT * FROM app.event_sale WHERE event_id=$1 FOR SHARE',
          [id],
        );
        if (!saleIsOpen(gate, { state: 'PUBLISHED', revision: input.revision }))
          return { status: input.pending === 'true' ? 'PENDING' : 'CLOSED' };
        const zones = await inventory(query, id, input);
        const [mass] = await query(
          'SELECT mode FROM app.mass_mode WHERE event_id=$1',
          [id],
        );
        return {
          status: 'OPEN',
          ...(mass && mass.mode !== 'CONVENTIONAL'
            ? { sale_mode: mass.mode }
            : {}),
          ...page(id, zones, input.limit, ({ row, seats, item }) => {
            const free = seats
              .filter(({ enabled, occupied }) => enabled && !occupied)
              .map(({ id, seat_code }) => ({ id, seat_code }));
            const available =
              row.mode === 'NUMBERED'
                ? free.length
                : row.capacity - row.reserved_count - row.sold_count;
            return { ...item, available, seats: free };
          }),
        };
      });
    },
    private(authority, input, budget) {
      return inInventoryUnit(connection, budget, undefined, async (query) => {
        const [gate] = await query(
          'SELECT * FROM app.event_sale WHERE event_id=$1 FOR SHARE',
          [authority.id],
        );
        if (gate && gate.owner_id !== authority.owner_id)
          throw new HttpError('NOT_FOUND');
        const zones = await inventory(query, authority.id, input);
        return {
          event_id: authority.id,
          revision: gate?.config_revision ?? '0',
          ...page(authority.id, zones, input.limit, ({ row, seats, item }) => ({
            ...item,
            capacity: row.capacity,
            seats: seats.map(({ id, seat_code, enabled }) => ({
              id,
              seat_code,
              enabled,
            })),
          })),
        };
      });
    },
  };
}
