import { randomUUID } from 'node:crypto';
import { HttpError } from '@ticketera/contracts/http';
import { decimalPrice } from '@ticketera/contracts/inventory';
import { digestTuple } from '@ticketera/contracts/publication';
import {
  lockMassPermit,
  requireActivePermit,
  requireConventional,
  ticketingMode,
} from './mass-admission.js';
import { purchaseConfirmed } from '@ticketera/contracts/sales';
import { createBudget } from '@ticketera/contracts/budget';
import { inInventoryUnit } from './unit.js';
import { saleIsOpen } from './inventory-reads.js';
import {
  ensureHeld,
  eventGate,
  lockInventory,
  money,
  ownedReservation,
  reservationLines,
  sumMinor,
} from './reservations.js';

export const confirmationOperation = 'ticketing.confirmation.v1';
const selectors = 'actor_id=$1 AND operation=$2 AND key=$3';
const purchaseView = ({
  id,
  event_id,
  reservation_id,
  total_minor,
  confirmed_at,
  ticket_count,
}) => ({
  id,
  event_id,
  reservation_id,
  confirmed_at: confirmed_at.toISOString(),
  total: decimalPrice(total_minor),
  ticket_count,
  ...money,
});

export async function findPurchase(query, filter, values) {
  const [row] = await query(
    'SELECT p.*, (SELECT sum(quantity)::text FROM app.purchase_line l WHERE l.purchase_id=p.id) AS ticket_count FROM app.purchase p WHERE ' +
      filter,
    values,
  );
  return row && purchaseView(row);
}

async function claim(query, scope, digest) {
  try {
    await query(
      'INSERT INTO app.idempotency(actor_id,operation,key,digest) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',
      [...scope, digest],
    );
    let [entry] = await query(
      'SELECT *,retain_until>clock_timestamp() AS retained FROM app.idempotency WHERE ' +
        selectors +
        ' FOR UPDATE',
      scope,
    );
    if (!entry) throw new HttpError('OPERATION_IN_PROGRESS');
    if (entry.state === 'COMPLETED' && !entry.retained) {
      await query('DELETE FROM app.idempotency WHERE ' + selectors, scope);
      [entry] = await query(
        'INSERT INTO app.idempotency(actor_id,operation,key,digest) VALUES($1,$2,$3,$4) RETURNING *',
        [...scope, digest],
      );
    }
    if (entry.digest !== digest) throw new HttpError('IDEMPOTENCY_CONFLICT');
    return entry;
  } catch (error) {
    if (error.original?.code === '55P03')
      throw new HttpError('OPERATION_IN_PROGRESS');
    throw error;
  }
}

const completed = (query, scope, result) =>
  query(
    "WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS effective) UPDATE app.idempotency SET state='COMPLETED',completed_at=effective,retain_until=effective+interval '24 hours',result_code=$4,result_ref=$5 FROM instant WHERE " +
      selectors,
    [...scope, result.status, result.body?.id ?? null],
  );
const rejected = () => ({ status: 422 });
const approved = (body) => ({ status: 201, body });

// Límite por sentencia, independiente de la cantidad de la compra.
const ticketBatchSize = 512;

async function emitTickets(query, lines, lineIds, instant) {
  let batch = { ids: [], from: [], to: [] };
  let remaining = ticketBatchSize;
  const flush = async () => {
    await query(
      'INSERT INTO app.ticket(id,purchase_line_id,unit_ordinal,issued_at) SELECT gen_random_uuid(),l.id,g.ordinal,$4 FROM unnest($1::uuid[],$2::integer[],$3::integer[]) AS l(id,first,last) CROSS JOIN LATERAL generate_series(l.first,l.last) AS g(ordinal)',
      [batch.ids, batch.from, batch.to, instant],
    );
    batch = { ids: [], from: [], to: [] };
    remaining = ticketBatchSize;
  };
  for (const [index, { quantity }] of lines.entries()) {
    for (let first = 1; first <= quantity;) {
      const size = Math.min(remaining, quantity - first + 1);
      batch.ids.push(lineIds[index]);
      batch.from.push(first);
      batch.to.push(first + size - 1);
      first += size;
      remaining -= size;
      if (remaining === 0) await flush();
    }
  }
  if (batch.ids.length) await flush();
}

async function purchaseEffects(
  query,
  row,
  attempt,
  lines,
  resources,
  instant,
  trace,
) {
  const id = randomUUID();
  const total = sumMinor(lines);
  await query(
    'INSERT INTO app.purchase(id,reservation_id,approved_attempt_id,event_id,customer_id,total_minor,confirmed_at) VALUES($1,$2,$3,$4,$5,$6,$7)',
    [id, row.id, attempt, row.event_id, row.customer_id, total, instant],
  );
  const lineIds = [];
  for (const line of lines) {
    const lineId = randomUUID();
    lineIds.push(lineId);
    const subtotal = (
      BigInt(line.unit_minor) * BigInt(line.quantity)
    ).toString();
    const zone = resources.zones.get(line.zone_id);
    const descriptor = line.seat_id
      ? zone.zone_code + ' / ' + resources.seats.get(line.seat_id).seat_code
      : zone.zone_code;
    await query(
      'INSERT INTO app.purchase_line(id,purchase_id,reservation_id,reservation_line_id,quantity,unit_minor,line_minor,description) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
      [
        lineId,
        id,
        row.id,
        line.id,
        line.quantity,
        line.unit_minor,
        subtotal,
        descriptor,
      ],
    );
    const changed =
      line.mode === 'GENERAL'
        ? await query(
            'UPDATE app.zone SET reserved_count=reserved_count-$2,sold_count=sold_count+$2 WHERE id=$1 AND reserved_count >= $2 RETURNING id',
            [line.zone_id, line.quantity],
          )
        : await query(
            "UPDATE app.seat_occupancy SET state='SOLD',purchase_line_id=$3 WHERE seat_id=$1 AND reservation_line_id=$2 AND state='HELD' RETURNING seat_id",
            [line.seat_id, line.id, lineId],
          );
    if (changed.length !== 1) throw new HttpError('CONFLICT');
  }
  await emitTickets(query, lines, lineIds, instant);
  await query(
    "UPDATE app.reservation SET state='CONFIRMED',transitioned_at=$2 WHERE id=$1",
    [row.id, instant],
  );
  const fact = purchaseConfirmed.parse({
    event_id: randomUUID(),
    type: 'PurchaseConfirmed',
    version: 1,
    aggregate_id: id,
    occurred_at: instant.toISOString(),
    correlation_id: trace.correlationId,
    causation_id: trace.requestId,
    payload: {
      purchase_id: id,
      event_id: row.event_id,
      customer_id: row.customer_id,
      purchase_lines: lineIds,
    },
  });
  await query(
    'INSERT INTO app.outbox(event_id,type,version,aggregate_id,occurred_at,correlation_id,causation_id,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)',
    [
      fact.event_id,
      fact.type,
      fact.version,
      id,
      fact.occurred_at,
      fact.correlation_id,
      fact.causation_id,
      JSON.stringify(fact.payload),
    ],
  );
  return purchaseView({
    id,
    event_id: row.event_id,
    reservation_id: row.id,
    total_minor: total,
    confirmed_at: instant,
    ticket_count: lines
      .reduce((n, { quantity }) => n + BigInt(quantity), 0n)
      .toString(),
  });
}

const simulation = Object.freeze({
  APPROVAL_PATH: 'APPROVED',
  DECLINE_PATH: 'REJECTED',
});
export function purchases(
  connection,
  { simulate = (scenario) => simulation[scenario] } = {},
) {
  return {
    confirm({
      id,
      eventId,
      actor,
      authority,
      key,
      input,
      budget,
      onCommit,
      trace,
      operation = confirmationOperation,
      turn,
    }) {
      const scope = [actor, operation, key];
      const digest = digestTuple([
        id,
        input.attemptRef,
        input.contractVersion,
        input.simulationCase,
      ]);
      return inInventoryUnit(connection, budget, onCommit, async (query) => {
        const gate = await eventGate(query, eventId);
        const entry = await claim(query, scope, digest);
        const permit = turn
          ? await lockMassPermit(query, eventId, actor, turn)
          : null;
        if (permit && permit.reservation_id !== id)
          throw new HttpError('TURN_UNAVAILABLE');
        const row = await ownedReservation(query, id, actor, true);
        if (row.event_id !== eventId) throw new HttpError('NOT_FOUND');
        if (entry.state === 'COMPLETED')
          return entry.result_code === 422
            ? rejected()
            : approved(
                await findPurchase(query, 'p.id=$1 AND p.customer_id=$2', [
                  entry.result_ref,
                  actor,
                ]),
              );
        const [prior] = await query(
          'SELECT digest,outcome FROM app.payment_attempt WHERE reservation_id=$1 AND attempt_ref=$2',
          [id, input.attemptRef],
        );
        const previousPurchase = await findPurchase(
          query,
          'p.reservation_id=$1',
          [id],
        );
        let result;
        if (prior) {
          if (prior.digest !== digest) throw new HttpError('ATTEMPT_CONFLICT');
          result =
            prior.outcome === 'REJECTED'
              ? rejected()
              : approved(previousPurchase);
        } else {
          if (previousPurchase)
            throw new HttpError('RESERVATION_ALREADY_PURCHASED');
          const mode = await ticketingMode(query, eventId);
          if (permit) requireActivePermit(mode, permit, 'BOUND');
          else {
            const [bound] = await query(
              'SELECT turn_id FROM app.mass_permit WHERE reservation_id=$1',
              [id],
            );
            requireConventional(mode, false, Boolean(bound));
          }
          if (!authority) throw new HttpError('DEPENDENCY_UNAVAILABLE');
          if (!saleIsOpen(gate, authority))
            throw new HttpError('SALE_DISABLED');
          if (row.state !== 'HELD') throw new HttpError('RESERVATION_EXPIRED');
          const lines = await reservationLines(query, id);
          if (!lines.length) throw new HttpError('CONFLICT');
          const resources = await lockInventory(query, eventId, lines);
          ensureHeld(lines, resources);
          const [time] = await query(
            'WITH instant AS MATERIALIZED (SELECT clock_timestamp() AS effective) SELECT effective,effective<expires_at AS eligible, ($2::timestamptz IS NULL OR effective<$2) AS turn_valid FROM instant,app.reservation WHERE id=$1',
            [id, permit?.valid_until ?? null],
          );
          if (!time.turn_valid) throw new HttpError('TURN_UNAVAILABLE');
          if (!time.eligible) throw new HttpError('RESERVATION_EXPIRED');
          const outcome = simulate(input.simulationCase);
          const attempt = randomUUID();
          await query(
            'INSERT INTO app.payment_attempt(id,reservation_id,attempt_ref,digest,contract_version,simulation_case,outcome,decided_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8)',
            [
              attempt,
              id,
              input.attemptRef,
              digest,
              input.contractVersion,
              input.simulationCase,
              outcome,
              time.effective,
            ],
          );
          result =
            outcome === 'REJECTED'
              ? rejected()
              : approved(
                  await purchaseEffects(
                    query,
                    row,
                    attempt,
                    lines,
                    resources,
                    time.effective,
                    trace,
                  ),
                );
          if (permit && outcome === 'APPROVED')
            await query(
              "UPDATE app.mass_permit SET state='CONSUMED',revision=revision+1,terminal_at=$2 WHERE turn_id=$1",
              [turn, time.effective],
            );
        }
        await completed(query, scope, result);
        return result;
      });
    },
    prune(limit) {
      return inInventoryUnit(connection, createBudget(), undefined, (query) =>
        query(
          "WITH due AS (SELECT actor_id,operation,key FROM app.idempotency WHERE state='COMPLETED' AND retain_until<=clock_timestamp() ORDER BY retain_until,actor_id,operation,key LIMIT $1 FOR UPDATE SKIP LOCKED) DELETE FROM app.idempotency i USING due WHERE (i.actor_id,i.operation,i.key)=(due.actor_id,due.operation,due.key) AND i.retain_until<=clock_timestamp() RETURNING i.actor_id",
          [limit],
        ),
      );
    },
  };
}
