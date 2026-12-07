import { randomInt, randomUUID } from 'node:crypto';
import { setTimeout as delay } from 'node:timers/promises';
import { createBudget, limits } from '@ticketera/contracts/budget';
import { HttpError } from '@ticketera/contracts/http';
import {
  commandInput,
  commandReceipt,
  intentDigest,
  publicationEvidence,
  saleCommandDigest,
} from '@ticketera/contracts/publication';
import { appendFact } from './events.js';
import { inCatalogUnit } from './unit.js';

const maxRevision = 9223372036854775807n;
const conflict = () => new HttpError('CONFLICT');
const notFound = () => new HttpError('NOT_FOUND');
const operationConflict = () => new HttpError('OPERATION_CONFLICT');

async function eventFor(query, id, actor, lock = false) {
  const [event] = await query(
    'SELECT * FROM app.event WHERE id=$1 AND ($2::uuid IS NULL OR owner_id=$2)' +
      (lock === true ? ' FOR UPDATE' : lock === 'shared' ? ' FOR SHARE' : ''),
    [id, actor && actor.role !== 'ADMIN' ? actor.id : null],
  );
  if (!event) throw notFound();
  return event;
}
async function intentFor(query, id, operationId, lock = false) {
  const [intent] = await query(
    "SELECT * FROM app.event_intent WHERE event_id=$1 AND operation_id=$2 AND results ? 'step'" +
      (lock === true ? ' FOR UPDATE' : lock === 'shared' ? ' FOR SHARE' : ''),
    [id, operationId],
  );
  if (!intent) throw notFound();
  return intent;
}
export function commandFor(intent, phase) {
  const commandId = intent.command_ids[phase];
  const fields = {
    operation_id: intent.operation_id,
    operation: intent.operation,
    generation: intent.generation,
    revision: nextRevision(intent),
    phase,
    intent_digest: intent.digest,
  };
  return {
    commandId,
    command: commandInput.parse({
      ...fields,
      digest: saleCommandDigest(intent.event_id, commandId, fields),
    }),
  };
}
function nextRevision(intent) {
  const advances = ['PUBLISH', 'CANCEL', 'FINISH'].includes(intent.operation);
  return (BigInt(intent.expected_revision) + (advances ? 1n : 0n)).toString();
}
function checkReceipt(intent, phase, value) {
  const { commandId, command } = commandFor(intent, phase);
  const receipt = commandReceipt.parse(value);
  if (
    receipt.command_id !== commandId ||
    receipt.event_id !== intent.event_id ||
    receipt.operation_id !== intent.operation_id ||
    receipt.generation !== command.generation ||
    receipt.revision !== command.revision ||
    receipt.phase !== phase ||
    (receipt.outcome === 'APPLIED') !== (receipt.structure_digest !== null)
  )
    throw conflict();
  return receipt;
}
function initial(trace, operation) {
  return {
    step: ['PUBLISH', 'REOPEN'].includes(operation) ? 'PREPARING' : 'CLOSING',
    attempt: 0,
    trace,
  };
}
export function publicationStore(connection) {
  async function unit(budget, write, work, onCommit) {
    const shared = createBudget(
      undefined,
      undefined,
      (budget ?? createBudget()).require(limits.sql),
    );
    for (let attempt = 0; ; attempt++) {
      try {
        return await inCatalogUnit(connection, shared, write, work, onCommit);
      } catch (error) {
        if (!['40P01', '40001'].includes(error.original?.code)) throw error;
        const pause = randomInt(20, 101);
        if (attempt >= 2 || shared.remaining() <= pause + 1)
          throw new HttpError('DEPENDENCY_UNAVAILABLE');
        await delay(pause);
      }
    }
  }
  async function accept(
    id,
    operationId,
    input,
    actor,
    trace,
    budget,
    onCommit,
  ) {
    const digest = intentDigest(id, input);
    return unit(
      budget,
      true,
      async (query) => {
        const event = await eventFor(query, id, actor, true);
        const [existing] = await query(
          'SELECT * FROM app.event_intent WHERE operation_id=$1',
          [operationId],
        );
        if (existing) {
          if (
            existing.event_id !== id ||
            existing.operation !== input.operation ||
            existing.digest !== digest ||
            !existing.results.step
          )
            throw operationConflict();
          return { event, intent: existing };
        }
        const states =
          input.operation === 'CANCEL'
            ? ['DRAFT', 'PUBLISHED']
            : input.operation === 'PUBLISH'
              ? ['DRAFT']
              : ['PUBLISHED'];
        if (
          !states.includes(event.state) ||
          event.revision !== input.expected_revision ||
          BigInt(event.revision) >= maxRevision ||
          BigInt(event.coordination_sequence) >= maxRevision
        )
          throw conflict();
        const [active] = await query(
          "SELECT operation_id FROM app.event_intent WHERE event_id=$1 AND phase='ACTIVE'",
          [id],
        );
        if (active) throw conflict();
        const [next] = await query(
          'UPDATE app.event SET coordination_sequence=coordination_sequence+1 WHERE id=$1 RETURNING coordination_sequence',
          [id],
        );
        const [intent] = await query(
          "INSERT INTO app.event_intent(operation_id,event_id,generation,expected_revision,operation,requester_id,requester_role,auth_version,authorized_at,payload,digest,phase,command_ids,results,next_attempt_at) VALUES($1,$2,$3,$4,$11,$5,$6,$7,clock_timestamp(),$12::jsonb,$8,'ACTIVE',$9::jsonb,$10::jsonb,clock_timestamp()) ON CONFLICT(operation_id) DO NOTHING RETURNING *",
          [
            operationId,
            id,
            next.coordination_sequence,
            input.expected_revision,
            actor.id,
            actor.role,
            actor.auth_version,
            digest,
            JSON.stringify({
              PREPARE: randomUUID(),
              OPEN: randomUUID(),
              ...(['PUBLISH', 'REOPEN'].includes(input.operation)
                ? {}
                : { CLOSE: randomUUID() }),
            }),
            JSON.stringify(initial(trace, input.operation)),
            input.operation,
            JSON.stringify(input.payload),
          ],
        );
        if (!intent) throw operationConflict();
        return { event, intent };
      },
      onCommit,
    );
  }
  async function read(id, operationId, actor, budget) {
    return unit(budget, false, async (query) => ({
      event: await eventFor(query, id, actor, 'shared'),
      intent: await intentFor(query, id, operationId),
    }));
  }
  async function authorization(id, operationId, commandId, budget) {
    return unit(budget, false, async (query) => {
      const event = await eventFor(query, id, null, 'shared');
      const intent = await intentFor(query, id, operationId);
      const step = intent.results.step;
      const phase = {
        PREPARING: 'PREPARE',
        PUBLISHED: 'OPEN',
        CLOSING: 'CLOSE',
      }[step];
      if (
        intent.phase !== 'ACTIVE' ||
        !phase ||
        intent.command_ids[phase] !== commandId
      )
        throw notFound();
      const { command } = commandFor(intent, phase);
      const publication =
        phase === 'OPEN'
          ? publicationEvidence.parse(intent.results.publication)
          : null;
      if (phase === 'OPEN') {
        if (event.state !== 'PUBLISHED' || event.revision !== command.revision)
          throw notFound();
        const [fact] = await query(
          "SELECT event_id FROM app.outbox WHERE event_id=$1 AND aggregate_id=$2 AND revision=$3 AND payload->>'state'='PUBLISHED'",
          [publication.fact_id, id, command.revision],
        );
        if (!fact) throw notFound();
      } else if (event.revision !== intent.expected_revision) throw notFound();
      return {
        event_id: id,
        command_id: commandId,
        owner_id: event.owner_id,
        command,
        publication,
        ...(phase === 'PREPARE' &&
        intent.operation === 'CRITICAL_INVENTORY_CHANGE'
          ? { change: intent.payload }
          : {}),
        requester_id: intent.requester_id,
        requester_role: intent.requester_role,
        auth_version: intent.auth_version,
        authorized_at: intent.authorized_at.toISOString(),
      };
    });
  }
  async function advance(candidate, received, budget) {
    return unit(budget, true, async (query) => {
      const { event_id: id, operation_id: operationId } = candidate;
      const event = await eventFor(query, id, null, true);
      const intent = await intentFor(query, id, operationId, true);
      const { step } = intent.results;
      if (intent.phase !== 'ACTIVE' || step !== candidate.results.step) return;
      let phase = 'ACTIVE';
      const results = { ...intent.results, attempt: 0 };
      if (step === 'CLOSING') {
        results.closing = checkReceipt(intent, 'CLOSE', received);
        if (results.closing.outcome === 'REJECTED') {
          phase = 'REJECTED';
          results.step = phase;
        } else if (intent.operation === 'CRITICAL_INVENTORY_CHANGE') {
          results.step = 'PREPARING';
        } else {
          if (['CANCEL', 'FINISH'].includes(intent.operation)) {
            const [changed] = await query(
              'UPDATE app.event SET state=$2,revision=revision+1 WHERE id=$1 RETURNING *',
              [id, intent.operation === 'CANCEL' ? 'CANCELLED' : 'FINISHED'],
            );
            await appendFact(
              query,
              { ...changed, starts_at: changed.starts_at.toISOString() },
              'UPDATED',
              intent.results.trace,
            );
          }
          phase = 'COMPLETED';
          results.step = phase;
        }
      }
      if (step === 'PREPARING') {
        results.preparation = checkReceipt(intent, 'PREPARE', received);
        if (results.preparation.outcome === 'REJECTED') {
          phase = 'REJECTED';
          results.step = 'REJECTED';
        } else results.step = 'PREPARED';
      }
      if (step === 'PREPARED') {
        if (
          event.state !==
            (intent.operation === 'PUBLISH' ? 'DRAFT' : 'PUBLISHED') ||
          event.revision !== intent.expected_revision
        ) {
          phase = 'REJECTED';
          results.step = 'REJECTED';
        } else {
          const preparation = checkReceipt(
            intent,
            'PREPARE',
            intent.results.preparation,
          );
          if (preparation.outcome !== 'APPLIED') throw conflict();
          let published = event;
          let fact;
          if (intent.operation === 'PUBLISH') {
            [published] = await query(
              "UPDATE app.event SET state='PUBLISHED',revision=revision+1 WHERE id=$1 RETURNING *",
              [id],
            );
            fact = await appendFact(
              query,
              { ...published, starts_at: published.starts_at.toISOString() },
              'PUBLISHED',
              intent.results.trace,
            );
          } else {
            [fact] = await query(
              "SELECT event_id FROM app.outbox WHERE aggregate_id=$1 AND revision=$2 AND payload->>'state'='PUBLISHED'",
              [id, published.revision],
            );
            if (!fact) throw conflict();
          }
          results.step = 'PUBLISHED';
          results.publication = publicationEvidence.parse({
            event_id: id,
            operation_id: operationId,
            generation: intent.generation,
            revision: published.revision,
            fact_id: fact.event_id,
            preparation_id: preparation.command_id,
            structure_digest: preparation.structure_digest,
          });
        }
      }
      if (step === 'PUBLISHED') {
        const opening = checkReceipt(intent, 'OPEN', received);
        if (
          opening.outcome !== 'APPLIED' ||
          opening.structure_digest !== results.publication.structure_digest
        )
          throw conflict();
        results.opening = opening;
        phase = 'COMPLETED';
        results.step = 'COMPLETED';
      }
      await query(
        "UPDATE app.event_intent SET phase=$2,results=$3::jsonb,last_error=NULL,next_attempt_at=CASE WHEN $2='ACTIVE' THEN clock_timestamp() ELSE NULL END WHERE operation_id=$1",
        [operationId, phase, JSON.stringify(results)],
      );
    });
  }
  const due = (budget) =>
    unit(budget, false, (query) =>
      query(
        "SELECT * FROM app.event_intent WHERE phase='ACTIVE' AND results ? 'step' AND next_attempt_at<=clock_timestamp() ORDER BY next_attempt_at,operation_id LIMIT 10",
      ),
    );
  const defer = (intent, ms, reason, budget) =>
    unit(budget, true, (query) =>
      query(
        "UPDATE app.event_intent SET next_attempt_at=clock_timestamp()+$2::integer*interval '1 millisecond',last_error=$3,results=jsonb_set(results,'{attempt}',to_jsonb($4::integer+1)) WHERE operation_id=$1 AND phase='ACTIVE' AND results->>'step'=$5 AND (results->>'attempt')::integer=$4",
        [
          intent.operation_id,
          ms,
          reason,
          intent.results.attempt,
          intent.results.step,
        ],
      ),
    );
  return { accept, read, authorization, advance, due, defer };
}
