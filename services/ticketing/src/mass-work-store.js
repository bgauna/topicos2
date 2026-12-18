import { randomUUID, randomInt } from 'node:crypto';
import { createBudget } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import { digestTuple } from '@ticketera/contracts/publication';
import {
  workMessage,
  workView,
  positionsPage,
} from '@ticketera/contracts/mass-work';
import { inInventoryUnit } from './unit.js';
import { eventGate, ownedReservation, reserveInUnit } from './reservations.js';
import { confirmInUnit } from './purchases.js';
import { saleIsOpen } from './inventory-reads.js';
import {
  lockMassPermit,
  requireActivePermit,
  ticketingMode,
} from './mass-admission.js';

const terminal = ['SUCCEEDED', 'REJECTED', 'EXPIRED', 'CANCELLED'];
const cursorKey = 'event_id=$1 AND generation=$2 AND phase=$3';
const keyOf = ({ event_id, generation, phase }) => [
  event_id,
  generation,
  phase,
];
const fail = (code) => {
  throw new HttpError(code);
};
const view = (row) =>
  workView.parse({
    work_id: row.id,
    event_id: row.event_id,
    generation: row.generation,
    phase: row.phase,
    seq: row.seq,
    state: row.state,
    deadline: row.deadline.toISOString(),
    result: row.result,
    error_code: row.error_code,
  });
const digest = ({ phase, resource, body }) =>
  digestTuple(['mass-work', 1, phase, resource, body]);
const keyDigest = (key) => digestTuple(['mass-work-key', key]);
const readWork = async (query, id) =>
  (await query('SELECT * FROM app.mass_work WHERE id=$1', [id]))[0];
const headWork = async (query, cursor, lock = false) =>
  (
    await query(
      'SELECT * FROM app.mass_work WHERE ' +
        cursorKey +
        ' AND seq=$4' +
        (lock ? ' FOR UPDATE' : ''),
      [...keyOf(cursor), cursor.next_seq],
    )
  )[0];
const cursorLock = async (query, key) =>
  (
    await query(
      'SELECT * FROM app.mass_cursor WHERE ' + cursorKey + ' FOR UPDATE',
      key,
    )
  )[0];
const ownKey = async (query, request) =>
  (
    await query(
      `SELECT w.* FROM app.mass_work_key k JOIN app.mass_work w ON w.id=k.work_id WHERE k.actor_id=$1 AND k.phase=$2 AND k.key_digest=$3`,
      [request.actor.id, request.phase, keyDigest(request.key)],
    )
  )[0];
const compatible = (row, request) => {
  if (row.actor_id !== request.actor.id) fail('TURN_UNAVAILABLE');
  if (row.digest !== digest(request)) fail('IDEMPOTENCY_CONFLICT');
  return view(row);
};
const registerKey = (query, request, id) =>
  query(
    'INSERT INTO app.mass_work_key(actor_id,phase,key_digest,work_id) VALUES($1,$2,$3,$4)',
    [request.actor.id, request.phase, keyDigest(request.key), id],
  );
const cursorActive = (cursor, claim) =>
  cursor?.fence === claim.fence && cursor.next_seq === claim.next_seq;

async function finish(
  query,
  cursor,
  work,
  position,
  outcome,
  reason,
  result = null,
) {
  if (work)
    await query(
      `UPDATE app.mass_work SET state=$2,terminal_at=clock_timestamp(),result=$3::jsonb,error_code=$4 WHERE id=$1`,
      [
        work.id,
        outcome,
        result === null ? null : JSON.stringify(result),
        reason,
      ],
    );
  await query(
    `INSERT INTO app.mass_work_journal(event_id,generation,phase,seq,work_id,turn_id,customer_id,outcome,reason,started_at,fence)
    VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,coalesce($10::timestamptz,clock_timestamp()),$11)`,
    [
      ...keyOf(cursor),
      cursor.next_seq,
      work?.id ?? null,
      position.turn_id,
      position.customer_id,
      outcome,
      reason,
      work?.first_started_at ?? null,
      cursor.fence,
    ],
  );
  await query(
    `UPDATE app.mass_cursor SET next_seq=next_seq+1,next_check_at=clock_timestamp(),debt_since=NULL,fence=NULL,lease_until=NULL,lease_kind=NULL WHERE ` +
      cursorKey,
    [...keyOf(cursor)],
  );
}

export function massWorkStore(connection, { ttlSeconds = 600 } = {}) {
  const unit = (work, budget = createBudget(), onCommit, options) =>
    inInventoryUnit(connection, budget, onCommit, work, options);
  return {
    replay(request, budget) {
      return unit(async (query) => {
        const row = await ownKey(query, request);
        return row ? compatible(row, request) : null;
      }, budget);
    },
    context(reservationId, actor, budget) {
      return unit(
        async (query) =>
          (await ownedReservation(query, reservationId, actor)).event_id,
        budget,
      );
    },
    read(id, actor, budget) {
      return unit(async (query) => {
        const row = await readWork(query, id);
        if (row?.actor_id !== actor) fail('NOT_FOUND');
        return view(row);
      }, budget);
    },
    receive(request, budget, onCommit) {
      return unit(
        async (query) => {
          let prior = await ownKey(query, request);
          if (prior) return compatible(prior, request);
          const gate = await eventGate(query, request.eventId);
          const [mode] = await query(
            'SELECT * FROM app.mass_mode WHERE event_id=$1 FOR UPDATE',
            [request.eventId],
          );
          prior = await ownKey(query, request);
          if (prior) return compatible(prior, request);
          const reservation = request.phase === 'CONFIRMATION';
          const [existing] = await query(
            reservation
              ? "SELECT * FROM app.mass_work WHERE phase='CONFIRMATION' AND reservation_id=$1 AND attempt_ref=$2"
              : "SELECT * FROM app.mass_work WHERE phase='RESERVATION' AND turn_id=$1",
            reservation
              ? [request.resource, request.body.attemptRef]
              : [request.body.turn_id],
          );
          if (existing) {
            const result = compatible(existing, request);
            await registerKey(query, request, existing.id);
            return result;
          }
          if (
            !gate ||
            mode?.mode !== 'MASS' ||
            !request.authority ||
            !saleIsOpen(gate, request.authority)
          )
            fail('SALE_DISABLED');
          const cursor = await cursorLock(query, [
            request.eventId,
            mode.generation,
            request.phase,
          ]);
          if (!cursor) fail('DEPENDENCY_UNAVAILABLE');
          const permit = await lockMassPermit(
            query,
            request.eventId,
            request.actor.id,
            request.body.turn_id,
          );
          requireActivePermit(
            mode,
            permit,
            reservation ? 'BOUND' : 'INSTALLED',
          );
          let expires = permit.valid_until;
          if (reservation) {
            const row = await ownedReservation(
              query,
              request.resource,
              request.actor.id,
              true,
            );
            if (
              row.event_id !== request.eventId ||
              permit.reservation_id !== row.id
            )
              fail('TURN_UNAVAILABLE');
            if (row.state !== 'HELD') fail('RESERVATION_EXPIRED');
            expires = new Date(
              Math.min(expires.getTime(), row.expires_at.getTime()),
            );
          } else if (BigInt(permit.arrival_seq) < BigInt(cursor.next_seq))
            fail('TURN_UNAVAILABLE');
          const authUntil = new Date(request.authExp * 1000);
          const deadline = new Date(
            Math.min(expires.getTime(), authUntil.getTime()),
          );
          const [clock] = await query(
            'SELECT clock_timestamp()<$1::timestamptz AS valid',
            [deadline],
          );
          if (!clock.valid) fail('TURN_UNAVAILABLE');
          const [counts] = await query(
            `SELECT (SELECT count(*)::int FROM app.mass_work WHERE event_id=$1 AND terminal_at IS NULL) AS pending,
            (SELECT count(*)::int FROM app.mass_work WHERE event_id=$1 AND generation=$2) AS identities`,
            [request.eventId, mode.generation],
          );
          if (counts.pending >= 256 || counts.identities >= 50000)
            fail('WORK_BACKPRESSURE');
          const [debt] = await query(
            "SELECT coalesce(bool_or(event_id=$1),false) OR count(DISTINCT event_id)>=20 AS blocked FROM app.mass_cursor WHERE debt_since<=clock_timestamp()-interval '5 seconds'",
            [request.eventId],
          );
          if (debt.blocked) fail('DEPENDENCY_UNAVAILABLE');
          const seq = reservation
            ? String(BigInt(cursor.last_received) + 1n)
            : permit.arrival_seq;
          const id = randomUUID(),
            messageId = randomUUID();
          const [row] = await query(
            `INSERT INTO app.mass_work(id,event_id,generation,phase,seq,turn_id,actor_id,auth_version,auth_until,reservation_id,attempt_ref,digest,payload,deadline,correlation_id,request_id,message_id)
        VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17) RETURNING *`,
            [
              id,
              request.eventId,
              mode.generation,
              request.phase,
              seq,
              permit.turn_id,
              request.actor.id,
              request.actor.auth_version,
              authUntil,
              reservation ? request.resource : null,
              reservation ? request.body.attemptRef : null,
              digest(request),
              JSON.stringify(request.body),
              deadline,
              request.trace.correlationId,
              request.trace.requestId,
              messageId,
            ],
          );
          await registerKey(query, request, id);
          await query(
            `UPDATE app.mass_cursor SET last_received=greatest(last_received,$4::bigint),next_check_at=clock_timestamp() WHERE ` +
              cursorKey,
            [...keyOf(cursor), seq],
          );
          const message = workMessage.parse({
            version: 1,
            messageId,
            workId: id,
            eventId: request.eventId,
            generation: mode.generation,
            phase: request.phase,
            seq,
          });
          await query(
            'INSERT INTO app.mass_work_outbox(message_id,payload) VALUES($1,$2::jsonb)',
            [messageId, JSON.stringify(message)],
          );
          return view(row);
        },
        budget,
        onCommit,
      );
    },
    claim(kind, message) {
      return unit(
        async (query) => {
          await query('SELECT pg_advisory_xact_lock(710036001)');
          const [leased] = await query(
            'SELECT count(*)::int AS total FROM app.mass_cursor WHERE lease_kind=$1 AND lease_until>clock_timestamp()',
            [kind],
          );
          if (leased.total >= (kind === 'WORK' ? 2 : 4)) return null;
          const candidates = await query(
            `SELECT c.* FROM app.mass_cursor c JOIN app.mass_mode m USING(event_id)
        LEFT JOIN app.mass_work w ON w.event_id=c.event_id AND w.generation=c.generation AND w.phase=c.phase AND w.seq=c.next_seq
        WHERE c.next_check_at<=clock_timestamp() AND (c.lease_until IS NULL OR c.lease_until<=clock_timestamp()) AND
        (($1='WORK' AND w.id IS NOT NULL AND w.terminal_at IS NULL AND ($2::uuid IS NULL OR w.id=$2)) OR
          ($1='REPAIR' AND c.phase='RESERVATION' AND w.id IS NULL AND m.mode<>'CONVENTIONAL' AND c.generation>=m.retired_before))
        ORDER BY c.next_check_at,c.event_id,c.generation,c.phase LIMIT 50`,
            [kind, message?.workId ?? null],
          );
          for (const candidate of candidates) {
            const [gate] = await query(
              'SELECT event_id FROM app.event_sale WHERE event_id=$1 FOR SHARE SKIP LOCKED',
              [candidate.event_id],
            );
            if (!gate) continue;
            const [cursor] = await query(
              `SELECT * FROM app.mass_cursor WHERE ${cursorKey} AND (lease_until IS NULL OR lease_until<=clock_timestamp()) AND next_check_at<=clock_timestamp() FOR UPDATE SKIP LOCKED`,
              keyOf(candidate),
            );
            if (!cursor) continue;
            const work = await headWork(query, cursor, true);
            if (
              kind === 'WORK' &&
              (!work ||
                work.terminal_at ||
                (message &&
                  (work.id !== message.workId ||
                    work.message_id !== message.messageId ||
                    work.event_id !== message.eventId ||
                    work.generation !== message.generation ||
                    work.phase !== message.phase ||
                    work.seq !== message.seq)))
            )
              continue;
            if (kind === 'REPAIR' && work) continue;
            const fence = randomUUID();
            await query(
              `UPDATE app.mass_cursor SET fence=$4,lease_kind=$5,lease_until=clock_timestamp()+interval '3 seconds' WHERE ${cursorKey}`,
              [...keyOf(cursor), fence, kind],
            );
            if (work)
              await query(
                "UPDATE app.mass_work SET state='RUNNING',attempts=attempts+1,first_started_at=coalesce(first_started_at,clock_timestamp()) WHERE id=$1",
                [work.id],
              );
            const [permit] =
              kind === 'REPAIR'
                ? await query(
                    'SELECT turn_id FROM app.mass_permit WHERE event_id=$1 AND generation=$2 AND arrival_seq=$3',
                    [cursor.event_id, cursor.generation, cursor.next_seq],
                  )
                : [];
            return {
              ...cursor,
              fence,
              lease_kind: kind,
              work: work ? await readWork(query, work.id) : null,
              knownPermit: Boolean(permit),
              later:
                kind === 'REPAIR' &&
                (
                  await query(
                    'SELECT 1 FROM app.mass_work WHERE ' +
                      cursorKey +
                      ' AND seq>$4 AND terminal_at IS NULL LIMIT 1',
                    [...keyOf(cursor), cursor.next_seq],
                  )
                ).length > 0,
            };
          }
          return null;
        },
        createBudget(),
        undefined,
        { statementLimit: kind === 'REPAIR' ? 250 : 700 },
      );
    },
    renew(claim) {
      return unit(
        async (query) =>
          (
            await query(
              `UPDATE app.mass_cursor SET lease_until=clock_timestamp()+interval '3 seconds' WHERE ${cursorKey} AND fence=$4 AND lease_until>clock_timestamp() RETURNING fence`,
              [...keyOf(claim), claim.fence],
            )
          ).length === 1,
        createBudget(),
        undefined,
        { statementLimit: claim.lease_kind === 'REPAIR' ? 250 : 700 },
      );
    },
    release(claim, { debt = false, delay = 500, confirmedAbort = false } = {}) {
      return unit(
        async (query) => {
          await eventGate(query, claim.event_id);
          const cursor = await cursorLock(query, keyOf(claim));
          if (!cursorActive(cursor, claim)) return false;
          const work = await headWork(query, cursor, true);
          if (work?.state === 'RUNNING')
            await query(
              "UPDATE app.mass_work SET state='PENDING',confirmed_aborts=least(3,confirmed_aborts+CASE WHEN $2::boolean THEN 1 ELSE 0 END) WHERE id=$1",
              [work.id, confirmedAbort],
            );
          await query(
            `UPDATE app.mass_cursor SET fence=NULL,lease_until=NULL,lease_kind=NULL,next_check_at=clock_timestamp()+$4::int*interval '1 millisecond',debt_since=CASE WHEN $5::boolean THEN coalesce(debt_since,clock_timestamp()) ELSE NULL END WHERE ${cursorKey}`,
            [...keyOf(cursor), delay, debt],
          );
          return true;
        },
        createBudget(),
        undefined,
        { statementLimit: claim.lease_kind === 'REPAIR' ? 250 : 700 },
      );
    },
    execute(claim, authorization, authority, onCommit) {
      return unit(
        async (query) => {
          const gate = await eventGate(query, claim.event_id);
          const cursor = await cursorLock(query, keyOf(claim));
          if (!cursorActive(cursor, claim)) return null;
          const [fenced] = await query(
            'SELECT $1::timestamptz>clock_timestamp() AS live',
            [cursor.lease_until],
          );
          if (!fenced.live) return null;
          const work = await headWork(query, cursor, true);
          if (!work || work.id !== claim.work.id || work.state !== 'RUNNING')
            return null;
          const mode = await ticketingMode(query, work.event_id);
          const [time] = await query(
            'SELECT clock_timestamp()>=$1::timestamptz AS expired',
            [work.deadline],
          );
          let outcome,
            reason,
            result = null;
          if (time.expired) {
            outcome = 'EXPIRED';
            reason = 'TURN_UNAVAILABLE';
          } else if (
            gate?.gate !== 'OPEN' ||
            mode.mode !== 'MASS' ||
            mode.generation !== work.generation
          ) {
            outcome = 'CANCELLED';
            reason = 'SALE_DISABLED';
          } else if (work.confirmed_aborts >= 3) {
            outcome = 'REJECTED';
            reason = 'DEPENDENCY_UNAVAILABLE';
          } else if (authorization?.rejected) {
            outcome = 'REJECTED';
            reason = authorization.rejected;
          } else if (
            !authorization ||
            !authority ||
            authorization.id !== work.actor_id ||
            authorization.auth_version !== work.auth_version ||
            authorization.enabled !== true ||
            authorization.role !== 'CLIENT' ||
            authority.id !== work.event_id
          )
            fail('DEPENDENCY_UNAVAILABLE');
          else {
            await query('SAVEPOINT mass_effect');
            try {
              if (work.phase === 'RESERVATION')
                result = await reserveInUnit(
                  query,
                  authority,
                  work.actor_id,
                  work.payload,
                  work.turn_id,
                  ttlSeconds,
                );
              else {
                const confirmation = await confirmInUnit(query, {
                  id: work.reservation_id,
                  eventId: work.event_id,
                  actor: work.actor_id,
                  authority,
                  key: work.id,
                  input: work.payload,
                  turn: work.turn_id,
                  trace: {
                    correlationId: work.correlation_id,
                    requestId: work.request_id,
                  },
                  operation: 'ticketing.mass.confirmation.v1',
                });
                if (confirmation.status === 422) {
                  outcome = 'REJECTED';
                  reason = 'PAYMENT_REJECTED';
                } else result = confirmation.body;
              }
              const [deadline] = await query(
                'SELECT clock_timestamp()<$1::timestamptz AS live',
                [work.deadline],
              );
              if (!deadline.live) {
                await query('ROLLBACK TO SAVEPOINT mass_effect');
                outcome = 'EXPIRED';
                reason = 'TURN_UNAVAILABLE';
                result = null;
              } else if (!outcome) outcome = 'SUCCEEDED';
            } catch (error) {
              if (
                !(error instanceof HttpError) ||
                ![
                  'CONFLICT',
                  'PRICE_QUOTE_STALE',
                  'SALE_DISABLED',
                  'TURN_UNAVAILABLE',
                  'RESERVATION_EXPIRED',
                  'RESERVATION_ALREADY_PURCHASED',
                  'ATTEMPT_CONFLICT',
                  'IDEMPOTENCY_CONFLICT',
                  'NOT_FOUND',
                ].includes(error.code)
              )
                throw error;
              await query('ROLLBACK TO SAVEPOINT mass_effect');
              outcome = 'REJECTED';
              reason = error.code;
              result = null;
            }
            await query('RELEASE SAVEPOINT mass_effect');
          }
          const [still] = await query(
            'SELECT $1::timestamptz>clock_timestamp() AS live',
            [cursor.lease_until],
          );
          if (!still.live) fail('DEPENDENCY_UNAVAILABLE');
          await finish(
            query,
            cursor,
            work,
            { turn_id: work.turn_id, customer_id: work.actor_id },
            outcome,
            reason ?? null,
            result,
          );
          return view(await readWork(query, work.id));
        },
        createBudget(),
        onCommit,
        { retryAborts: 0 },
      );
    },
    repairQuota() {
      return unit(
        async (query) =>
          (
            await query(`WITH tick AS MATERIALIZED(SELECT clock_timestamp() AS at)
      UPDATE app.mass_repair_quota q SET admitted_at=ARRAY(SELECT stamp FROM unnest(q.admitted_at) stamp WHERE stamp>tick.at-interval '1 second')||tick.at
      FROM tick WHERE singleton AND (SELECT count(*) FROM unnest(q.admitted_at) stamp WHERE stamp>tick.at-interval '1 second')<20 RETURNING singleton`)
          ).length === 1,
        createBudget(),
        undefined,
        { statementLimit: 250 },
      );
    },
    repair(claim, page) {
      return unit(
        async (query) => {
          const gate = await eventGate(query, claim.event_id);
          const [mode] = await query(
            'SELECT * FROM app.mass_mode WHERE event_id=$1 FOR UPDATE',
            [claim.event_id],
          );
          const cursor = await cursorLock(query, keyOf(claim));
          if (!cursorActive(cursor, claim) || (await headWork(query, cursor)))
            return false;
          const [lease] = await query(
            'SELECT $1::timestamptz>clock_timestamp() AS live',
            [cursor.lease_until],
          );
          if (!lease.live) return false;
          const [permit] = await query(
            'SELECT * FROM app.mass_permit WHERE event_id=$1 AND generation=$2 AND arrival_seq=$3 FOR UPDATE',
            [cursor.event_id, cursor.generation, cursor.next_seq],
          );
          let outcome, reason;
          if (permit) {
            if (permit.reservation_id) {
              outcome = 'SUCCEEDED';
              reason = 'RESERVATION_ALREADY_DURABLE';
            } else if (['REVOKED', 'EXPIRED'].includes(permit.state)) {
              outcome = permit.state === 'EXPIRED' ? 'EXPIRED' : 'CANCELLED';
              reason = permit.state;
            } else {
              const [time] = await query(
                'SELECT clock_timestamp()>=$1::timestamptz AS expired',
                [permit.valid_until],
              );
              if (
                time.expired ||
                gate?.gate !== 'OPEN' ||
                mode.mode !== 'MASS' ||
                mode.generation !== cursor.generation
              ) {
                const state = time.expired ? 'EXPIRED' : 'REVOKED';
                await query(
                  'UPDATE app.mass_permit SET state=$2,terminal_at=clock_timestamp(),revision=revision+1 WHERE turn_id=$1',
                  [permit.turn_id, state],
                );
                outcome = time.expired ? 'EXPIRED' : 'CANCELLED';
                reason = state;
              }
            }
            if (outcome) {
              const [currentLease] = await query(
                'SELECT $1::timestamptz>clock_timestamp() AS live',
                [cursor.lease_until],
              );
              if (!currentLease.live) fail('DEPENDENCY_UNAVAILABLE');
              await finish(query, cursor, null, permit, outcome, reason);
              return true;
            }
            return false;
          }
          if (
            !page ||
            !positionsPage.safeParse(page).success ||
            page.event_id !== cursor.event_id ||
            page.generation !== cursor.generation ||
            page.from_seq !== cursor.next_seq
          )
            return false;
          // No se deduce terminalidad de una página vacía, ni de una oferta sin acuse.
          const markers = [];
          for (const position of page.items) {
            if (
              position.turn_id !== null ||
              !['ABANDONED', 'CANCELLED'].includes(position.state)
            )
              break;
            markers.push(position);
          }
          if (!markers.length) return false;
          const seqs = markers.map((p) => p.arrival_seq);
          const conflicts = await query(
            `SELECT arrival_seq AS seq FROM app.mass_permit WHERE event_id=$1 AND generation=$2 AND arrival_seq=ANY($3::bigint[])
        UNION SELECT seq FROM app.mass_work WHERE event_id=$1 AND generation=$2 AND phase='RESERVATION' AND seq=ANY($3::bigint[])`,
            [cursor.event_id, cursor.generation, seqs],
          );
          const blocked = new Set(conflicts.map((row) => row.seq));
          const first = markers.findIndex((p) => blocked.has(p.arrival_seq));
          const prefix = first < 0 ? markers : markers.slice(0, first);
          if (!prefix.length) return false;
          const [currentLease] = await query(
            'SELECT $1::timestamptz>clock_timestamp() AS live',
            [cursor.lease_until],
          );
          if (!currentLease.live) return false;
          await query(
            `INSERT INTO app.mass_work_journal(event_id,generation,phase,seq,customer_id,outcome,reason,started_at,fence)
        SELECT $1,$2,$3,t.seq,t.customer,'CANCELLED',t.reason,clock_timestamp(),$4 FROM unnest($5::bigint[],$6::uuid[],$7::text[]) t(seq,customer,reason)`,
            [
              ...keyOf(cursor),
              cursor.fence,
              prefix.map((p) => p.arrival_seq),
              prefix.map((p) => p.customer_id),
              prefix.map((p) => p.state),
            ],
          );
          await query(
            `UPDATE app.mass_cursor SET next_seq=next_seq+$4::bigint,next_check_at=clock_timestamp(),debt_since=NULL,fence=NULL,lease_until=NULL,lease_kind=NULL WHERE ${cursorKey}`,
            [...keyOf(cursor), prefix.length],
          );
          return true;
        },
        createBudget(),
        undefined,
        { statementLimit: 250 },
      );
    },
    messageResolved(message) {
      return unit(async (query) => {
        const row = await readWork(query, message.workId);
        return Boolean(
          row &&
          row.message_id === message.messageId &&
          row.event_id === message.eventId &&
          row.generation === message.generation &&
          row.phase === message.phase &&
          row.seq === message.seq &&
          terminal.includes(row.state),
        );
      });
    },
    claimOutbox() {
      return unit((query) =>
        query(`WITH due AS(SELECT message_id FROM app.mass_work_outbox WHERE sent_at IS NULL AND next_attempt_at<=clock_timestamp() AND (lease_until IS NULL OR lease_until<=clock_timestamp()) ORDER BY next_attempt_at,message_id LIMIT 4 FOR UPDATE SKIP LOCKED)
      UPDATE app.mass_work_outbox o SET claim_token=gen_random_uuid(),lease_until=clock_timestamp()+interval '10 seconds',attempts=attempts+1 FROM due WHERE o.message_id=due.message_id RETURNING o.*`),
      );
    },
    settleOutbox(row, success) {
      return unit(
        async (query) =>
          (
            await query(
              `UPDATE app.mass_work_outbox SET sent_at=CASE WHEN $3::boolean THEN clock_timestamp() ELSE NULL END,claim_token=NULL,lease_until=NULL,next_attempt_at=clock_timestamp()+$4::int*interval '1 millisecond'
      WHERE message_id=$1 AND claim_token=$2 AND lease_until>clock_timestamp() RETURNING message_id`,
              [row.message_id, row.claim_token, success, randomInt(500, 2001)],
            )
          ).length === 1,
      );
    },
    debt() {
      return unit(
        async (query) =>
          (
            await query(
              "SELECT count(DISTINCT event_id) FILTER(WHERE debt_since IS NOT NULL)::int AS due,count(DISTINCT event_id) FILTER(WHERE debt_since<=clock_timestamp()-interval '5 seconds')::int AS overdue,coalesce(max(extract(epoch FROM clock_timestamp()-debt_since)*1000),0)::float8 AS oldest_ms FROM app.mass_cursor",
            )
          )[0],
      );
    },
  };
}
