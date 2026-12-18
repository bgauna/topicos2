import { randomUUID } from 'node:crypto';
import { createBudget } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import { digestTuple } from '@ticketera/contracts/publication';
import { waitingUnit } from './database.js';

const conflict = () => new HttpError('CONFLICT');
const notFound = () => new HttpError('NOT_FOUND');
const lockQueue = async (query, id) =>
  (
    await query('SELECT * FROM app.queue WHERE event_id=$1 FOR UPDATE', [id])
  )[0];
const view = (queue) => ({
  mode: queue?.mode ?? 'CONVENTIONAL',
  generation: queue?.generation ?? '0',
  capacity: queue?.capacity ?? 500,
  operation_id: queue?.operation_id ?? null,
});
const entryView = (row) => ({
  id: row.id,
  event_id: row.event_id,
  generation: row.generation,
  arrival_seq: row.arrival_seq,
  state: row.state,
  turn_id: row.state === 'OFFERING' ? null : row.turn_id,
  valid_until: row.valid_until?.toISOString() ?? null,
});
const active = (query, id) =>
  query(
    'SELECT * FROM app.entry WHERE event_id=$1 AND terminal_at IS NULL ORDER BY arrival_seq',
    [id],
  );
const byActor = async (query, id, actor, onlyActive = false) =>
  (
    await query(
      `SELECT * FROM app.entry WHERE event_id=$1 AND customer_id=$2 ${onlyActive ? 'AND terminal_at IS NULL' : ''}
    ORDER BY generation DESC,arrival_seq DESC LIMIT 1`,
      [id, actor],
    )
  )[0];
const operation = async (query, id) =>
  (await query('SELECT * FROM app.mode_operation WHERE id=$1', [id]))[0];
const turnIdentity = (row) => ({
  turn_id: row.turn_id,
  customer_id: row.customer_id,
  generation: row.generation,
  arrival_seq: row.arrival_seq,
});
const modeCommandDigest = (id, actor, command) =>
  digestTuple([
    'waiting-mode',
    1,
    id,
    actor,
    command.expected_generation,
    command.enabled,
    command.capacity,
  ]);

async function terminal(query, entry, state) {
  const [row] = await query(
    'UPDATE app.entry SET state=$2,terminal_at=clock_timestamp() WHERE id=$1 AND terminal_at IS NULL RETURNING *',
    [entry.id, state],
  );
  if (row)
    await query(
      'UPDATE app.queue SET occupied=occupied-1,revision=revision+1 WHERE event_id=$1',
      [entry.event_id],
    );
  return row;
}

async function storeOperation(
  query,
  id,
  command,
  actor,
  generation,
  phase,
  digest,
  result = null,
) {
  await query(
    `INSERT INTO app.mode_operation(id,event_id,actor,digest,expected_generation,generation,phase,result,terminal_at)
     VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb,CASE WHEN $7::text IN ('COMPLETED','REJECTED') THEN clock_timestamp() END)`,
    [
      command.operation_id,
      id,
      actor,
      digest,
      command.expected_generation,
      generation,
      phase,
      JSON.stringify(result),
    ],
  );
}

export function queueStore(connection) {
  const unit = (budget, work, onCommit) =>
    waitingUnit(connection, budget, work, onCommit);
  const repair = (work) =>
    waitingUnit(
      connection,
      createBudget(undefined, undefined, 700),
      work,
      undefined,
      true,
    );
  const guarded = (id, fence, work) =>
    repair(async (query) => {
      const [row] = await query(
        'SELECT *,clock_timestamp() AS effective_at FROM app.queue WHERE event_id=$1 AND fence=$2 AND lease_until>clock_timestamp() FOR UPDATE',
        [id, fence],
      );
      if (!row) return null;
      return work(query, row);
    });
  return {
    positions(id, { generation, from_seq }, budget) {
      return waitingUnit(
        connection,
        budget,
        async (query) => {
          const items = await query(
            `SELECT arrival_seq,customer_id,turn_id,state,valid_until FROM app.entry
          WHERE event_id=$1 AND generation=$2 AND arrival_seq>=$3 ORDER BY arrival_seq LIMIT 50`,
            [id, generation, from_seq],
          );
          return {
            event_id: id,
            generation,
            from_seq,
            items: items.map((row) => ({
              ...row,
              valid_until: row.valid_until?.toISOString() ?? null,
            })),
          };
        },
        undefined,
        true,
      );
    },
    replay(id, actor, command, budget) {
      return unit(budget, async (query) => {
        const prior = await operation(query, command.operation_id);
        if (!prior) return null;
        if (
          prior.event_id !== id ||
          prior.digest !== modeCommandDigest(id, actor, command)
        )
          throw conflict();
        if (prior.result) return prior.result;
        const [queue] = await query(
          'SELECT * FROM app.queue WHERE event_id=$1',
          [id],
        );
        return view(queue);
      });
    },
    status(id, budget) {
      return unit(budget, async (query) =>
        view(
          (await query('SELECT * FROM app.queue WHERE event_id=$1', [id]))[0],
        ),
      );
    },
    result(id, operationId, budget) {
      return unit(budget, async (query) => {
        const found = await operation(query, operationId);
        if (!found || found.event_id !== id) throw notFound();
        const [queue] = await query(
          'SELECT * FROM app.queue WHERE event_id=$1',
          [id],
        );
        const done = ['COMPLETED', 'REJECTED'].includes(found.phase);
        return {
          status: done ? found.phase : 'PENDING',
          result: done ? found.result : view(queue),
        };
      });
    },
    change(id, actor, command, budget, onCommit) {
      const digest = modeCommandDigest(id, actor, command);
      return unit(
        budget,
        async (query) => {
          await query(
            'INSERT INTO app.queue(event_id) VALUES($1) ON CONFLICT(event_id) DO NOTHING',
            [id],
          );
          const queue = await lockQueue(query, id);
          const prior = await operation(query, command.operation_id);
          if (prior) {
            if (prior.event_id !== id || prior.digest !== digest)
              throw conflict();
            return prior.result ?? view(queue);
          }
          if (
            queue.operation_id ||
            queue.generation !== command.expected_generation ||
            command.capacity < queue.occupied
          )
            throw conflict();
          if (command.enabled && queue.mode === 'MASS') {
            const result = { ...view(queue), capacity: command.capacity };
            await storeOperation(
              query,
              id,
              command,
              actor,
              queue.generation,
              'COMPLETED',
              digest,
              result,
            );
            await query(
              'UPDATE app.queue SET capacity=$2,revision=revision+1 WHERE event_id=$1',
              [id, command.capacity],
            );
            return result;
          }
          if (
            (command.enabled && queue.mode !== 'CONVENTIONAL') ||
            (!command.enabled && queue.mode !== 'MASS')
          )
            throw conflict();
          if (command.enabled) {
            await query('SELECT pg_advisory_xact_lock(710034002)');
            const [count] = await query(
              "SELECT count(*)::int AS total FROM app.queue WHERE mode<>'CONVENTIONAL'",
            );
            if (count.total >= 50)
              throw new HttpError('DEPENDENCY_UNAVAILABLE');
          }
          const generation = String(BigInt(queue.generation) + 1n);
          const phase = command.enabled ? 'PREPARE' : 'DRAIN';
          const mode = command.enabled ? 'PREPARING' : 'DRAINING';
          await storeOperation(
            query,
            id,
            command,
            actor,
            generation,
            phase,
            digest,
          );
          const [updated] = await query(
            'UPDATE app.queue SET mode=$2,generation=$3,capacity=$4,operation_id=$5,next_check_at=clock_timestamp(),dispatch_at=clock_timestamp(),authority_ready=false,revision=revision+1 WHERE event_id=$1 RETURNING *',
            [id, mode, generation, command.capacity, command.operation_id],
          );
          return view(updated);
        },
        onCommit,
      );
    },
    join(id, actor, authority, budget, onCommit) {
      return unit(
        budget,
        async (query) => {
          const queue = await lockQueue(query, id);
          const prior = await byActor(query, id, actor, true);
          if (prior) return { ...entryView(prior), reused: true };
          if (
            queue?.mode !== 'MASS' ||
            authority.mode !== 'MASS' ||
            authority.generation !== queue.generation ||
            !authority.open
          )
            throw new HttpError('SALE_DISABLED');
          if (queue.occupied >= queue.capacity || queue.arrival_seq === '50000')
            throw new HttpError('QUEUE_FULL');
          const [repair] = await query(
            `SELECT coalesce(bool_or(event_id=$1),false) OR count(*)>=20 AS overdue
            FROM app.coordination_demand WHERE repair_at<=clock_timestamp()-interval '5 seconds'`,
            [id],
          );
          if (repair.overdue) throw new HttpError('DEPENDENCY_UNAVAILABLE');
          const [next] = await query(
            'UPDATE app.queue SET occupied=occupied+1,arrival_seq=arrival_seq+1,revision=revision+1 WHERE event_id=$1 RETURNING arrival_seq',
            [id],
          );
          const [row] = await query(
            'INSERT INTO app.entry(id,event_id,customer_id,generation,arrival_seq) VALUES($1,$2,$3,$4,$5) RETURNING *',
            [randomUUID(), id, actor, queue.generation, next.arrival_seq],
          );
          return { ...entryView(row), reused: false };
        },
        onCommit,
      );
    },
    existing(id, actor, budget) {
      return unit(budget, async (query) => {
        const row = await byActor(query, id, actor, true);
        return row ? { ...entryView(row), reused: true } : null;
      });
    },
    entry(id, actor, budget) {
      return unit(budget, async (query) => {
        const row = await byActor(query, id, actor);
        if (!row) throw notFound();
        return entryView(row);
      });
    },
    leave(id, actor, budget, onCommit) {
      return unit(
        budget,
        async (query) => {
          if (!(await lockQueue(query, id))) throw notFound();
          const entry = await byActor(query, id, actor);
          if (!entry) throw notFound();
          if (entry.terminal_at) return entryView(entry);
          if (entry.state === 'WAITING')
            return entryView(await terminal(query, entry, 'ABANDONED'));
          await query(
            'UPDATE app.entry SET leave_requested=true,leave_requested_at=coalesce(leave_requested_at,clock_timestamp()) WHERE id=$1',
            [entry.id],
          );
          await query(
            'UPDATE app.queue SET dispatch_at=LEAST(dispatch_at,clock_timestamp()) WHERE event_id=$1',
            [id],
          );
          return entryView(entry);
        },
        onCommit,
      );
    },
    prune() {
      return repair(
        async (query) =>
          (await query('SELECT app.prune_waiting_coordination() AS removed'))[0]
            .removed,
      );
    },
    quota() {
      return repair(async (query) => {
        const result =
          await query(`WITH tick AS MATERIALIZED (SELECT clock_timestamp() AS at)
          UPDATE app.coordination_quota q SET admitted_at=ARRAY(SELECT stamp FROM unnest(q.admitted_at) stamp WHERE stamp>tick.at-interval '1 second' ORDER BY stamp)||tick.at
          FROM tick WHERE singleton AND (SELECT count(*) FROM unnest(q.admitted_at) stamp WHERE stamp>tick.at-interval '1 second')<20
          RETURNING singleton`);
        return result.length === 1;
      });
    },
    debt() {
      return repair(
        async (query) =>
          (
            await query(`SELECT count(*) FILTER (WHERE repair_at<=clock_timestamp())::int AS due,
        count(*) FILTER (WHERE repair_at<=clock_timestamp()-interval '5 seconds')::int AS overdue,
        coalesce(max(greatest(0,extract(epoch FROM clock_timestamp()-repair_at)*1000)),0)::float8 AS oldest_ms
        FROM app.coordination_demand`)
          )[0],
      );
    },
    claim() {
      return repair(async (query) => {
        // Una guarda global evita que dos instancias amplíen los cuatro carriles.
        await query('SELECT pg_advisory_xact_lock(710034001)');
        const [leased] = await query(
          'SELECT count(*)::int AS total FROM app.queue WHERE lease_until>clock_timestamp()',
        );
        const count = 4 - leased.total;
        if (count <= 0) return [];
        return query(
          `WITH due AS (
          SELECT q.event_id FROM app.queue q JOIN app.coordination_demand d USING(event_id)
          WHERE q.dispatch_at<=clock_timestamp() AND LEAST(d.repair_at,d.offer_at)<=clock_timestamp()
            AND (q.lease_until IS NULL OR q.lease_until<=clock_timestamp())
          ORDER BY (d.repair_at<=clock_timestamp()) DESC,
            CASE WHEN d.repair_at<=clock_timestamp() THEN d.repair_at ELSE d.offer_at END,q.event_id
          LIMIT $1 FOR UPDATE OF q SKIP LOCKED)
          UPDATE app.queue q SET fence=gen_random_uuid(),lease_until=clock_timestamp()+interval '3 seconds'
          FROM due WHERE q.event_id=due.event_id RETURNING q.event_id,q.fence`,
          [count],
        );
      });
    },
    release(id, fence, delay = 500) {
      return repair((query) =>
        query(
          "UPDATE app.queue SET fence=NULL,lease_until=NULL,dispatch_at=clock_timestamp()+$3::int*interval '1 millisecond' WHERE event_id=$1 AND fence=$2",
          [id, fence, delay],
        ),
      );
    },
    plan(id, fence, remote) {
      return guarded(id, fence, async (query, queue) => {
        if (
          !remote &&
          (queue.operation_id ||
            queue.next_check_at <= queue.effective_at ||
            !queue.authority_ready)
        )
          return { type: 'probe' };
        if (remote) {
          const ready =
            remote.mode === 'MASS' &&
            remote.generation === queue.generation &&
            remote.open;
          await query(
            `UPDATE app.queue SET authority_ready=$2,next_check_at=clock_timestamp()+
             CASE WHEN operation_id IS NULL AND mode='MASS' THEN interval '2 seconds' ELSE interval '500 milliseconds' END
             WHERE event_id=$1`,
            [id, ready],
          );
          queue.authority_ready = ready;
        }
        let pending = queue.operation_id
          ? await operation(query, queue.operation_id)
          : null;
        if (
          remote?.mode === 'DRAINING' &&
          (!pending || !['DRAIN', 'STOP'].includes(pending.phase)) &&
          BigInt(remote.generation) >= BigInt(queue.generation)
        ) {
          if (pending)
            await query(
              "UPDATE app.mode_operation SET phase='REJECTED',terminal_at=clock_timestamp(),result=$2::jsonb WHERE id=$1",
              [pending.id, JSON.stringify(view(queue))],
            );
          const operation_id = randomUUID();
          const expected_generation = remote.generation;
          await storeOperation(
            query,
            id,
            { operation_id, expected_generation },
            null,
            remote.generation,
            'STOP',
            digestTuple(['waiting-commercial-close', 1, id, remote.generation]),
          );
          const [updated] = await query(
            "UPDATE app.queue SET operation_id=$2,mode='DRAINING',generation=$3,revision=revision+1 WHERE event_id=$1 RETURNING *",
            [id, operation_id, remote.generation],
          );
          queue = updated;
          pending = await operation(query, operation_id);
        }
        const entries = await active(query, id);
        if (pending?.phase === 'STOP') {
          const [released] = await query(
            `WITH cancelled AS (
            UPDATE app.entry SET state='CANCELLED',terminal_at=clock_timestamp()
            WHERE event_id=$1 AND terminal_at IS NULL AND state='WAITING' RETURNING id
          ) SELECT count(*)::int AS count FROM cancelled`,
            [id],
          );
          if (released.count)
            await query(
              'UPDATE app.queue SET occupied=occupied-$2,revision=revision+$2 WHERE event_id=$1',
              [id, released.count],
            );
          const live = entries.find((row) => row.turn_id);
          if (live)
            return {
              type: 'permit',
              body: { ...turnIdentity(live), kind: 'REVOKE' },
            };
        }
        if (pending) {
          return {
            type: 'mode',
            body: {
              operation_id: pending.id,
              generation: pending.generation,
              expected_generation: ['OPEN', 'STOP'].includes(pending.phase)
                ? pending.generation
                : pending.expected_generation,
              kind: pending.phase,
            },
          };
        }
        if (queue.mode !== 'MASS' || !queue.authority_ready) return null;
        const leaving = entries.find((row) => row.leave_requested);
        if (leaving)
          return {
            type: 'permit',
            body: { ...turnIdentity(leaving), kind: 'REVOKE' },
          };
        const turned = entries.filter((row) => row.state === 'TURNED');
        if (turned.length && queue.inspect_at <= queue.effective_at)
          return {
            type: 'inspect',
            turns: turned.map(({ turn_id }) => turn_id),
          };
        const offering = entries.find((row) => row.state === 'OFFERING');
        if (offering)
          return {
            type: 'permit',
            body: { ...turnIdentity(offering), kind: 'GRANT' },
          };
        const waiting = entries.find((row) => row.state === 'WAITING');
        if (waiting && turned.length < 24) {
          const [otherDue] = await query(
            `SELECT EXISTS(SELECT 1 FROM app.coordination_demand
            WHERE event_id<>$1 AND repair_at<=clock_timestamp() AND dispatch_at<=clock_timestamp()
              AND (lease_until IS NULL OR lease_until<=clock_timestamp())) AS waiting`,
            [id],
          );
          if (otherDue.waiting) return null;
          const [offer] = await query(
            "UPDATE app.entry SET state='OFFERING',turn_id=gen_random_uuid(),offered_at=clock_timestamp() WHERE id=$1 RETURNING *",
            [waiting.id],
          );
          await query(
            'UPDATE app.queue SET revision=revision+1 WHERE event_id=$1',
            [id],
          );
          return {
            type: 'permit',
            body: { ...turnIdentity(offer), kind: 'GRANT' },
          };
        }
        return null;
      });
    },
    applyMode(id, fence, req, result) {
      return guarded(id, fence, async (query, queue) => {
        if (
          queue.operation_id !== req.operation_id ||
          !result.applied ||
          queue.generation !== result.generation
        )
          return;
        const pending = await operation(query, req.operation_id);
        if (pending.phase !== req.kind) return;
        if (req.kind === 'PREPARE' && result.mode === 'CONVENTIONAL') {
          const [row] = await query(
            "UPDATE app.queue SET mode='CONVENTIONAL',operation_id=NULL,retired_before=generation,revision=revision+1 WHERE event_id=$1 RETURNING *",
            [id],
          );
          await query(
            "UPDATE app.mode_operation SET phase='REJECTED',terminal_at=clock_timestamp(),result=$2::jsonb WHERE id=$1",
            [req.operation_id, JSON.stringify(view(row))],
          );
          return;
        }
        if (req.kind === 'PREPARE' || req.kind === 'DRAIN') {
          await query('UPDATE app.mode_operation SET phase=$2 WHERE id=$1', [
            req.operation_id,
            req.kind === 'PREPARE' ? 'OPEN' : 'STOP',
          ]);
          return;
        }
        if (req.kind === 'OPEN' && (!result.open || result.mode !== 'MASS'))
          return;
        if (
          req.kind === 'STOP' &&
          (result.mode !== 'CONVENTIONAL' || queue.occupied !== 0)
        )
          return;
        const [row] = await query(
          `UPDATE app.queue SET mode=$2,authority_ready=($2='MASS'),operation_id=NULL,revision=revision+1,
              retired_before=CASE WHEN $2='CONVENTIONAL' THEN generation ELSE retired_before END,
              arrival_seq=CASE WHEN $2='CONVENTIONAL' THEN 0 ELSE arrival_seq END WHERE event_id=$1 RETURNING *`,
          [id, result.mode],
        );
        await query(
          "UPDATE app.mode_operation SET phase='COMPLETED', terminal_at=clock_timestamp(), result=$2::jsonb WHERE id=$1",
          [req.operation_id, JSON.stringify(view(row))],
        );
      });
    },
    applyPermits(id, fence, results, inspection) {
      return guarded(id, fence, async (query, queue) => {
        const recognized = new Set();
        for (const proof of results) {
          const [row] = await query(
            'SELECT * FROM app.entry WHERE event_id=$1 AND turn_id=$2',
            [id, proof.turn_id],
          );
          if (
            !row ||
            BigInt(proof.revision) < BigInt(row.owner_revision) ||
            row.generation !== proof.generation ||
            row.arrival_seq !== proof.arrival_seq ||
            row.customer_id !== proof.customer_id
          )
            continue;
          recognized.add(proof.turn_id);
          if (row.terminal_at) continue;
          const ending = {
            REVOKED: row.leave_requested ? 'ABANDONED' : 'CANCELLED',
            EXPIRED: 'EXPIRED',
            CONSUMED: 'COMPLETED',
          }[proof.state];
          if (ending) {
            await query('UPDATE app.entry SET owner_revision=$2 WHERE id=$1', [
              row.id,
              proof.revision,
            ]);
            await terminal(query, row, ending);
            continue;
          }
          if (
            row.state === 'OFFERING' &&
            proof.installed_revision !== null &&
            !row.leave_requested &&
            queue.mode === 'MASS' &&
            queue.generation === proof.generation
          ) {
            const [prior] = await query(
              "SELECT EXISTS(SELECT 1 FROM app.entry WHERE event_id=$1 AND generation=$2 AND arrival_seq<$3 AND state IN ('WAITING','OFFERING')) AS gap",
              [id, row.generation, row.arrival_seq],
            );
            if (prior.gap) continue;
            const existing = (
              await query(
                "SELECT EXISTS(SELECT 1 FROM app.entry WHERE event_id=$1 AND state='TURNED') AS live",
                [id],
              )
            )[0].live;
            await query(
              "UPDATE app.entry SET state='TURNED',valid_until=$2,owner_revision=$3 WHERE id=$1",
              [row.id, proof.valid_until, proof.revision],
            );
            await query(
              `UPDATE app.queue SET revision=revision+1,
                inspect_at=LEAST(CASE WHEN $2::boolean THEN inspect_at ELSE clock_timestamp()+interval '1 second' END,$3::timestamptz)
                WHERE event_id=$1`,
              [id, existing, proof.valid_until],
            );
          } else if (BigInt(proof.revision) > BigInt(row.owner_revision)) {
            await query('UPDATE app.entry SET owner_revision=$2 WHERE id=$1', [
              row.id,
              proof.revision,
            ]);
          }
        }
        // Una respuesta incompleta o incompatible conserva la deuda. El reloj local
        // solo programa la próxima consulta; nunca declara un permiso terminal.
        if (inspection?.every((turn) => recognized.has(turn)))
          await query(
            `UPDATE app.queue SET inspect_at=LEAST(clock_timestamp()+interval '1 second',
             (SELECT min(valid_until) FROM app.entry WHERE event_id=$1 AND state='TURNED' AND valid_until>clock_timestamp()))
             WHERE event_id=$1`,
            [id],
          );
      });
    },
  };
}
