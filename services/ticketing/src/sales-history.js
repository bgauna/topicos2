import { Buffer } from 'node:buffer';
import { z } from 'zod';
import { HttpError } from '@ticketera/contracts/http';
import { inInventoryUnit } from './unit.js';
import {
  ownedReservation,
  reservationLines,
  reservationView,
} from './reservations.js';
import { findPurchase } from './purchases.js';
import { adminAnchor, adminPage } from '@ticketera/contracts/admin';
import { decimalPrice } from '@ticketera/contracts/inventory';

const ticketSql =
  'SELECT t.id,p.event_id,p.id AS purchase_id,r.zone_id,r.seat_id,t.state,t.issued_at FROM app.ticket t JOIN app.purchase_line l ON l.id=t.purchase_line_id JOIN app.purchase p ON p.id=l.purchase_id JOIN app.reservation_line r ON r.id=l.reservation_line_id';
const ticketView = (row) => ({
  ...row,
  issued_at: row.issued_at.toISOString(),
});
const ticketAnchor = z.strictObject({
  id: z.uuid(),
  actor: z.uuid(),
  issued_at: z.iso.datetime({ precision: 3 }),
});
const notFound = () => new HttpError('NOT_FOUND');
const encode = (item, actor) =>
  Buffer.from(
    JSON.stringify({ id: item.id, actor, issued_at: item.issued_at }),
  ).toString('base64url');
function decode(value, actor) {
  if (!value) return null;
  try {
    const anchor = ticketAnchor.parse(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
    );
    if (anchor.actor !== actor || encode(anchor, actor) !== value)
      throw new Error();
    return anchor;
  } catch {
    throw new HttpError('INVALID_INPUT');
  }
}
const attemptSql =
  'SELECT a.attempt_ref,a.outcome,p.id AS purchase_id FROM app.payment_attempt a LEFT JOIN app.purchase p ON p.approved_attempt_id=a.id WHERE a.reservation_id=$1';
export function salesHistory(connection) {
  const unit = (budget, work) =>
    inInventoryUnit(connection, budget, undefined, work);
  return {
    adminList({ limit, cursor, event_id }, actor, budget) {
      const scope = ['sales', actor.id, event_id ?? null];
      const anchor = adminAnchor(cursor, ...scope);
      return unit(budget, async (query) => {
        const rows = await query(
          'SELECT id,event_id,confirmed_at,total_minor,currency,scale FROM app.purchase WHERE ($1::uuid IS NULL OR event_id=$1) AND ($2::uuid IS NULL OR (confirmed_at,id)>(SELECT confirmed_at,id FROM app.purchase WHERE id=$2 AND ($1::uuid IS NULL OR event_id=$1))) ORDER BY confirmed_at,id LIMIT $3',
          [event_id ?? null, anchor, Number(limit) + 1],
        );
        const items = rows.map(({ confirmed_at, total_minor, ...row }) => ({
          ...row,
          confirmed_at: confirmed_at.toISOString(),
          total: decimalPrice(total_minor),
        }));
        return adminPage(items, Number(limit), ...scope);
      });
    },
    diagnostics(budget) {
      const empty = { pending: '0', oldest_seconds: null };
      return unit(budget, async (query) => {
        const [outbox] = await query(
          "SELECT count(*)::text AS pending, GREATEST(0,extract(epoch FROM clock_timestamp()-min(occurred_at)))::float8 AS oldest_seconds FROM app.outbox WHERE state<>'SENT' HAVING count(*)>0",
        );
        const [expiration] = await query(
          "SELECT count(*)::text AS pending, GREATEST(0,extract(epoch FROM clock_timestamp()-min(expires_at)))::float8 AS oldest_seconds FROM app.reservation WHERE state='HELD' AND expires_at<=clock_timestamp() HAVING count(*)>0",
        );
        return { outbox: outbox ?? empty, expiration: expiration ?? empty };
      });
    },
    reservation(id, actor, budget) {
      return unit(budget, async (query) => {
        const row = await ownedReservation(query, id, actor);
        // La compra respeta esta misma guarda de reserva. Evita mezclar estados de dos commits.
        const [current] = await query(
          'SELECT * FROM app.reservation WHERE id=$1 AND customer_id=$2 FOR SHARE',
          [row.id, actor],
        );
        const lines = await reservationLines(query, id);
        const attempts = await query(
          attemptSql + ' ORDER BY a.decided_at DESC,a.id LIMIT 20',
          [id],
        );
        const purchase = await findPurchase(
          query,
          'p.reservation_id=$1 AND p.customer_id=$2',
          [id, actor],
        );
        return {
          ...reservationView(current, lines),
          attempts,
          purchase: purchase ?? null,
        };
      });
    },
    attempt(id, attemptRef, actor, budget) {
      return unit(budget, async (query) => {
        await ownedReservation(query, id, actor);
        const [result] = await query(attemptSql + ' AND a.attempt_ref=$2', [
          id,
          attemptRef,
        ]);
        if (!result) throw new HttpError('ATTEMPT_NOT_FOUND');
        return result;
      });
    },
    purchase(id, actor, budget) {
      return unit(budget, async (query) => {
        const result = await findPurchase(
          query,
          'p.id=$1 AND p.customer_id=$2',
          [id, actor],
        );
        if (!result) throw notFound();
        return result;
      });
    },
    ticket(id, actor, budget) {
      return unit(budget, async (query) => {
        const [row] = await query(
          ticketSql + ' WHERE p.customer_id=$1 AND t.id=$2',
          [actor, id],
        );
        if (!row) throw notFound();
        return ticketView(row);
      });
    },
    tickets({ limit, cursor }, actor, budget) {
      const anchor = decode(cursor, actor);
      return unit(budget, async (query) => {
        if (
          anchor &&
          !(
            await query(
              ticketSql +
                ' WHERE p.customer_id=$1 AND t.id=$2 AND t.issued_at=$3',
              [actor, anchor.id, anchor.issued_at],
            )
          ).length
        )
          throw new HttpError('INVALID_INPUT');
        const rows = await query(
          ticketSql +
            ' WHERE p.customer_id=$1 AND ($2::timestamptz IS NULL OR (t.issued_at,t.id)>($2,$3::uuid)) ORDER BY t.issued_at,t.id LIMIT $4',
          [
            actor,
            anchor?.issued_at ?? null,
            anchor?.id ?? null,
            Number(limit) + 1,
          ],
        );
        const items = [];
        let bytes = 1024;
        for (const row of rows.slice(0, Number(limit))) {
          const item = ticketView(row);
          bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
          if (bytes > 16 * 1024) break;
          items.push(item);
        }
        return {
          items,
          next_cursor:
            rows.length > items.length ? encode(items.at(-1), actor) : null,
        };
      });
    },
  };
}
