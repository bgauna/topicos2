import { randomUUID } from 'node:crypto';
import { createBudget } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import { decimalPrice } from '@ticketera/contracts/inventory';
import { adminAnchor, adminPage } from '@ticketera/contracts/admin';
import { refundConfirmed } from '@ticketera/contracts/refunds';
import { inInventoryUnit } from './unit.js';

const ticketQuery = `
  SELECT t.id,t.state,t.unit_ordinal,t.legacy_refund_review,p.event_id,p.customer_id,p.reservation_id,
         l.id AS line_id,l.quantity,l.unit_minor,l.currency,l.scale,
         r.id AS reservation_line_id,r.zone_id,r.seat_id,r.mode,
         l.quantity=r.quantity AND l.unit_minor=r.unit_minor AND l.currency=r.currency
           AND l.scale=r.scale AND r.event_id=p.event_id AS matches_history
    FROM app.ticket t JOIN app.purchase_line l ON l.id=t.purchase_line_id
    JOIN app.purchase p ON p.id=l.purchase_id
    JOIN app.reservation_line r ON r.id=l.reservation_line_id`;
const refundQuery = `
  SELECT f.id,f.ticket_id,f.state,f.requested_at,f.decided_at,f.reason,
         b.unit_minor,b.currency,b.scale FROM app.refund_request f
    LEFT JOIN app.refund_reimbursement b ON b.refund_id=f.id`;
const conflict = () => new HttpError('CONFLICT');
const unavailable = () => new HttpError('DEPENDENCY_UNAVAILABLE');

function view(row) {
  return {
    id: row.id,
    ticket_id: row.ticket_id,
    state: row.state,
    requested_at: row.requested_at.toISOString(),
    decided_at: row.decided_at?.toISOString() ?? null,
    reason: row.reason,
    reimbursement:
      row.unit_minor === null
        ? null
        : {
            amount: decimalPrice(row.unit_minor),
            currency: row.currency,
            scale: row.scale,
          },
  };
}

async function ticketFor(query, id, customer, lock = false) {
  const [row] = await query(
    ticketQuery +
      ' WHERE t.id=$1 AND ($2::uuid IS NULL OR p.customer_id=$2)' +
      (lock ? ' FOR UPDATE OF t' : ''),
    [id, customer],
  );
  if (!row) throw new HttpError('NOT_FOUND');
  return row;
}

async function guard(query, eventId) {
  const [row] = await query(
    'SELECT refund_starts_at,refund_date_revision,refund_date_operation FROM app.event_sale WHERE event_id=$1 FOR SHARE',
    [eventId],
  );
  if (!row) throw unavailable();
  return row;
}

async function refundFor(query, id) {
  const [row] = await query(refundQuery + ' WHERE f.id=$1', [id]);
  if (!row) throw new HttpError('NOT_FOUND');
  return view(row);
}

export function eligibleAt(effective, startsAt) {
  return effective.getTime() <= startsAt.getTime() - 86_400_000;
}

async function validHistory(query, ticket) {
  if (ticket.legacy_refund_review) {
    const [review] = await query(
      'SELECT outcome FROM app.refund_legacy_review WHERE ticket_id=$1',
      [ticket.id],
    );
    if (!review) throw unavailable();
    if (review.outcome === 'INCONSISTENT') throw conflict();
  }
  const [row] = await query(
    'SELECT count(*)::integer AS count, max(unit_ordinal) AS last FROM app.ticket WHERE purchase_line_id=$1',
    [ticket.line_id],
  );
  if (
    !ticket.matches_history ||
    row.count !== ticket.quantity ||
    row.last !== ticket.quantity
  )
    throw conflict();
}

async function lockCommitment(query, ticket) {
  const [reservation] = await query(
    'SELECT state FROM app.reservation WHERE id=$1 AND event_id=$2 FOR SHARE',
    [ticket.reservation_id, ticket.event_id],
  );
  const [zone] = await query(
    'SELECT mode,sold_count FROM app.zone WHERE id=$1 AND event_id=$2 FOR UPDATE',
    [ticket.zone_id, ticket.event_id],
  );
  if (reservation?.state !== 'CONFIRMED' || zone?.mode !== ticket.mode)
    throw conflict();
  if (ticket.mode === 'NUMBERED') {
    await query('SELECT id FROM app.seat WHERE id=$1 FOR UPDATE', [
      ticket.seat_id,
    ]);
    const [occupancy] = await query(
      'SELECT purchase_line_id,reservation_line_id,state FROM app.seat_occupancy WHERE seat_id=$1 FOR UPDATE',
      [ticket.seat_id],
    );
    if (
      occupancy?.state !== 'SOLD' ||
      occupancy.purchase_line_id !== ticket.line_id ||
      occupancy.reservation_line_id !== ticket.reservation_line_id
    )
      throw conflict();
  } else {
    const [counts] = await query(
      `SELECT count(*) FILTER(WHERE t.state='ACTIVE')::text AS active,
              count(*) FILTER(WHERE t.state='INVALIDATED' AND b.ticket_id IS NULL)::text AS inconsistent
         FROM app.reservation_line r JOIN app.purchase_line l ON l.reservation_line_id=r.id
         JOIN app.ticket t ON t.purchase_line_id=l.id
         LEFT JOIN app.refund_reimbursement b ON b.ticket_id=t.id WHERE r.zone_id=$1`,
      [ticket.zone_id],
    );
    if (
      zone.sold_count < 1 ||
      counts.active !== String(zone.sold_count) ||
      counts.inconsistent !== '0'
    )
      throw conflict();
  }
}

async function requestKey(query, actor, key, ticket) {
  await query(
    'DELETE FROM app.refund_request_key WHERE actor_id=$1 AND key=$2 AND retain_until <= clock_timestamp()',
    [actor, key],
  );
  await query(
    `INSERT INTO app.refund_request_key(actor_id,key,ticket_id,retain_until)
       VALUES($1,$2,$3,clock_timestamp()+interval '24 hours') ON CONFLICT(actor_id,key) DO NOTHING`,
    [actor, key, ticket],
  );
  const [stored] = await query(
    'SELECT ticket_id,refund_id FROM app.refund_request_key WHERE actor_id=$1 AND key=$2 FOR UPDATE',
    [actor, key],
  );
  if (stored.ticket_id !== ticket) throw new HttpError('IDEMPOTENCY_CONFLICT');
  return stored.refund_id;
}

async function reimburse(query, ticket, refund, at, trace) {
  if (ticket.mode === 'NUMBERED') {
    const rows = await query(
      "DELETE FROM app.seat_occupancy WHERE seat_id=$1 AND purchase_line_id=$2 AND state='SOLD' RETURNING seat_id",
      [ticket.seat_id, ticket.line_id],
    );
    if (rows.length !== 1) throw conflict();
  } else {
    const rows = await query(
      'UPDATE app.zone SET sold_count=sold_count-1 WHERE id=$1 AND sold_count>0 RETURNING id',
      [ticket.zone_id],
    );
    if (rows.length !== 1) throw conflict();
  }
  await query(
    "UPDATE app.ticket SET state='INVALIDATED',invalidated_at=$2 WHERE id=$1",
    [ticket.id, at],
  );
  await query(
    'INSERT INTO app.refund_reimbursement(refund_id,ticket_id,unit_minor,currency,scale,confirmed_at) VALUES($1,$2,$3,$4,$5,$6)',
    [refund, ticket.id, ticket.unit_minor, ticket.currency, ticket.scale, at],
  );
  const [purchase] = await query(
    'SELECT purchase_id FROM app.purchase_line WHERE id=$1',
    [ticket.line_id],
  );
  const fact = refundConfirmed.parse({
    event_id: randomUUID(),
    type: 'RefundConfirmed',
    version: 1,
    aggregate_id: refund,
    revision: '1',
    occurred_at: at.toISOString(),
    correlation_id: trace.correlationId,
    causation_id: trace.requestId,
    payload: {
      ticket_id: ticket.id,
      purchase_id: purchase.purchase_id,
      event_id: ticket.event_id,
    },
  });
  await query(
    'INSERT INTO app.refund_outbox(event_id,type,version,aggregate_id,revision,occurred_at,correlation_id,causation_id,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)',
    [
      fact.event_id,
      fact.type,
      fact.version,
      fact.aggregate_id,
      fact.revision,
      fact.occurred_at,
      fact.correlation_id,
      fact.causation_id,
      JSON.stringify(fact.payload),
    ],
  );
}

export function refundOperations(connection, { effectiveTime } = {}) {
  const unit = (budget, work, onCommit) =>
    inInventoryUnit(connection, budget, onCommit, work);
  const effective =
    effectiveTime ??
    (async (query) => {
      const [row] = await query(
        "SELECT date_trunc('milliseconds',clock_timestamp()) AS at",
      );
      return row.at;
    });
  return {
    async request(id, actor, key, budget, onCommit, prepareDate) {
      const initial = await unit(budget, async (query) => {
        const ticket = await ticketFor(query, id, actor);
        const [result] = await query(
          'SELECT ticket_id,refund_id FROM app.refund_request_key WHERE actor_id=$1 AND key=$2 AND retain_until>clock_timestamp()',
          [actor, key],
        );
        if (result?.ticket_id !== undefined && result.ticket_id !== id)
          throw new HttpError('IDEMPOTENCY_CONFLICT');
        if (result?.refund_id)
          return { result: await refundFor(query, result.refund_id) };
        const [pending] = await query(
          "SELECT id FROM app.refund_request WHERE ticket_id=$1 AND state='PENDING'",
          [id],
        );
        return { ticket, pending };
      });
      if (initial.result) return initial.result;
      if (!initial.pending) await prepareDate(initial.ticket.event_id);
      return unit(
        budget,
        async (query) => {
          const gate = await guard(query, initial.ticket.event_id);
          let refund = await requestKey(query, actor, key, id);
          if (refund) return refundFor(query, refund);
          const [pending] = await query(
            "SELECT id FROM app.refund_request WHERE ticket_id=$1 AND state='PENDING'",
            [id],
          );
          if (!pending) {
            if (gate.refund_date_operation || !gate.refund_starts_at)
              throw unavailable();
            await lockCommitment(query, initial.ticket);
          }
          const ticket = await ticketFor(query, id, actor, true);
          const [latestPending] = await query(
            "SELECT id FROM app.refund_request WHERE ticket_id=$1 AND state='PENDING'",
            [id],
          );
          refund = latestPending?.id;
          if (!refund) {
            if (pending) throw conflict();
            if (ticket.state !== 'ACTIVE') throw conflict();
            await validHistory(query, ticket);
            const at = await effective(query);
            if (!eligibleAt(at, gate.refund_starts_at))
              throw new HttpError('REFUND_WINDOW_CLOSED');
            refund = randomUUID();
            await query(
              'INSERT INTO app.refund_request(id,ticket_id,starts_at,event_revision,requested_at) VALUES($1,$2,$3,$4,$5)',
              [
                refund,
                id,
                gate.refund_starts_at,
                gate.refund_date_revision,
                at,
              ],
            );
          }
          await query(
            "UPDATE app.refund_request_key SET refund_id=$3,retain_until=clock_timestamp()+interval '24 hours' WHERE actor_id=$1 AND key=$2",
            [actor, key, refund],
          );
          return refundFor(query, refund);
        },
        onCommit,
      );
    },
    history(id, actor, budget) {
      return unit(budget, async (query) => {
        await ticketFor(query, id, actor);
        return {
          items: (
            await query(
              refundQuery +
                ' WHERE f.ticket_id=$1 ORDER BY f.requested_at DESC,f.id DESC LIMIT 25',
              [id],
            )
          ).map(view),
        };
      });
    },
    list({ status, limit, cursor }, actor, budget) {
      const scope = ['refunds', actor, status ?? null];
      const anchor = adminAnchor(cursor, ...scope);
      return unit(budget, async (query) => {
        const rows = await query(
          refundQuery +
            ` WHERE ($1::text IS NULL OR f.state=$1)
              AND ($2::uuid IS NULL OR (f.requested_at,f.id)>(SELECT a.requested_at,a.id FROM app.refund_request a WHERE a.id=$2 AND ($1 IS NULL OR a.state=$1)))
              ORDER BY f.requested_at,f.id LIMIT $3`,
          [status ?? null, anchor, Number(limit) + 1],
        );
        return adminPage(rows.map(view), Number(limit), ...scope);
      });
    },
    decide(id, actor, { decision, reason }, budget, onCommit, trace) {
      const state = decision === 'APPROVE' ? 'APPROVED' : 'REJECTED';
      return unit(
        budget,
        async (query) => {
          const [request] = await query(
            'SELECT ticket_id,state,reason FROM app.refund_request WHERE id=$1',
            [id],
          );
          if (!request) throw new HttpError('NOT_FOUND');
          const terminal = (row) => {
            if (row.state !== state || row.reason !== reason) throw conflict();
            return refundFor(query, id);
          };
          if (request.state !== 'PENDING') return terminal(request);
          const before = await ticketFor(query, request.ticket_id, null);
          await guard(query, before.event_id);
          if (state === 'APPROVED') {
            // Una resolución concurrente puede haber vendido de nuevo la unidad
            // antes de tomar la guarda. El resultado previo sigue recuperable.
            try {
              await lockCommitment(query, before);
            } catch (error) {
              const [latest] = await query(
                'SELECT state,reason FROM app.refund_request WHERE id=$1',
                [id],
              );
              if (error.code === 'CONFLICT' && latest.state !== 'PENDING')
                return terminal(latest);
              throw error;
            }
          }
          const ticket = await ticketFor(query, before.id, null, true);
          const [current] = await query(
            'SELECT state,reason FROM app.refund_request WHERE id=$1 FOR UPDATE',
            [id],
          );
          if (current.state !== 'PENDING') return terminal(current);
          if (ticket.state !== 'ACTIVE') throw conflict();
          const at = await effective(query);
          if (state === 'APPROVED') {
            await validHistory(query, ticket);
            await reimburse(query, ticket, id, at, trace);
          }
          await query(
            'UPDATE app.refund_request SET state=$2,decided_at=$3,decided_by=$4,reason=$5 WHERE id=$1',
            [id, state, at, actor, reason],
          );
          return refundFor(query, id);
        },
        onCommit,
      );
    },
    async prune(batch) {
      await connection.query(
        'DELETE FROM app.refund_request_key WHERE (actor_id,key) IN (SELECT actor_id,key FROM app.refund_request_key WHERE retain_until<=clock_timestamp() ORDER BY retain_until LIMIT $1 FOR UPDATE SKIP LOCKED)',
        { bind: [batch] },
      );
    },
    async auditLegacy(batch) {
      return unit(createBudget(), (query) =>
        query(
          `WITH pending AS MATERIALIZED (
             SELECT t.id,t.purchase_line_id,t.state FROM app.ticket t
             WHERE t.legacy_refund_review AND NOT EXISTS (SELECT 1 FROM app.refund_legacy_review a WHERE a.ticket_id=t.id)
             ORDER BY t.id LIMIT $1 FOR UPDATE OF t SKIP LOCKED
           ), line_counts AS MATERIALIZED (
             SELECT t.purchase_line_id,count(*) AS units,max(unit_ordinal) AS last
             FROM app.ticket t WHERE t.purchase_line_id IN (SELECT purchase_line_id FROM pending)
             GROUP BY t.purchase_line_id
           )
           INSERT INTO app.refund_legacy_review(ticket_id,outcome)
           SELECT q.id, CASE WHEN l.quantity=r.quantity AND l.quantity=c.units AND l.quantity=c.last
                   AND l.unit_minor=r.unit_minor AND l.currency=r.currency AND l.scale=r.scale
                   AND r.event_id=p.event_id AND reservation.state='CONFIRMED'
                   AND (r.mode='GENERAL' OR (l.quantity=1 AND (
                     (q.state='ACTIVE' AND o.state='SOLD' AND o.purchase_line_id=l.id)
                     OR (q.state='INVALIDATED' AND b.ticket_id IS NOT NULL))))
                THEN 'MATCHED' ELSE 'INCONSISTENT' END
           FROM pending q JOIN app.purchase_line l ON l.id=q.purchase_line_id
             JOIN line_counts c ON c.purchase_line_id=l.id JOIN app.purchase p ON p.id=l.purchase_id
             JOIN app.reservation reservation ON reservation.id=p.reservation_id
             JOIN app.reservation_line r ON r.id=l.reservation_line_id
             LEFT JOIN app.seat_occupancy o ON o.seat_id=r.seat_id
             LEFT JOIN app.refund_reimbursement b ON b.ticket_id=q.id
           ON CONFLICT (ticket_id) DO NOTHING RETURNING ticket_id,outcome`,
          [Math.min(batch, 100)],
        ),
      );
    },
  };
}
