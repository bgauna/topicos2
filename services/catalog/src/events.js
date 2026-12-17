import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { isDeepStrictEqual } from 'node:util';
import { z } from 'zod';
import { HttpError } from '@ticketera/contracts/http';
import { catalogEventRevised, eventSchema } from '@ticketera/contracts/catalog';
import { userIdSchema } from '@ticketera/contracts/identity';
import { inCatalogUnit } from './unit.js';
import { adminAnchor, adminPage } from '@ticketera/contracts/admin';
import { catalogSearch } from './event-search.js';

const columns =
  'id, owner_id, title, description, category, organizer, venue, starts_at, display_tz, state, revision';
const summaryColumns =
  'id, owner_id, title, category, venue, starts_at, display_tz, state, revision';
const editFields = [
  'title',
  'description',
  'category',
  'organizer',
  'venue',
  'starts_at',
  'display_tz',
];
const cursorSchema = z.strictObject({
  id: userIdSchema,
  actor: userIdSchema.optional(),
  role: z.enum(['EVENT_OWNER', 'ADMIN']).optional(),
  starts_at: z.iso.datetime({ precision: 3 }),
});
const scope = (actor) => (actor && actor.role !== 'ADMIN' ? actor.id : null);
const dates = (row) => ({ ...row, starts_at: row.starts_at.toISOString() });
const body = (row, participants) =>
  eventSchema.parse({ ...dates(row), participants });
const rowFor = async (query, actor, id, lock = false) => {
  const [row] = await query(
    'SELECT ' +
      columns +
      ' FROM app.event WHERE id=$1 AND ($2::uuid IS NULL OR owner_id=$2)' +
      (lock ? ' FOR UPDATE' : ''),
    [id, scope(actor)],
  );
  if (!row) throw new HttpError('NOT_FOUND');
  return row;
};
const namesFor = async (query, id) =>
  (
    await query(
      'SELECT name FROM app.participant WHERE event_id=$1 ORDER BY position',
      [id],
    )
  ).map(({ name }) => name);

function cursorFor(actor, row) {
  return Buffer.from(
    JSON.stringify({
      id: row.id,
      actor: actor?.id,
      role: actor?.role,
      starts_at: row.starts_at,
    }),
  ).toString('base64url');
}

function decodeCursor(value, actor) {
  if (!value) return undefined;
  try {
    const cursor = cursorSchema.parse(
      JSON.parse(Buffer.from(value, 'base64url').toString('utf8')),
    );
    if (
      cursor.actor !== actor?.id ||
      cursor.role !== actor?.role ||
      value !== cursorFor(actor, cursor)
    )
      throw new Error();
    return cursor;
  } catch {
    throw new HttpError('INVALID_INPUT');
  }
}

async function setNames(query, id, names) {
  await query('DELETE FROM app.participant WHERE event_id=$1', [id]);
  await query(
    'INSERT INTO app.participant(event_id,position,name) SELECT $1, ord, name FROM unnest($2::text[]) WITH ORDINALITY AS p(name, ord)',
    [id, names],
  );
}

export async function appendFact(query, event, action, trace) {
  const [{ occurred_at }] = await query(
    'SELECT clock_timestamp() AS occurred_at',
  );
  const fact = catalogEventRevised.parse({
    event_id: randomUUID(),
    type: 'CatalogEventRevised',
    version: 1,
    aggregate_id: event.id,
    revision: event.revision,
    occurred_at: occurred_at.toISOString(),
    correlation_id: trace.correlationId,
    causation_id: trace.requestId,
    payload: {
      id: event.id,
      revision: event.revision,
      action,
      state: event.state,
      title: event.title,
      category: event.category,
      venue: event.venue,
      starts_at: event.starts_at,
      display_tz: event.display_tz,
    },
  });
  await query(
    'INSERT INTO app.outbox(event_id,type,version,aggregate_id,revision,occurred_at,correlation_id,causation_id,payload) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)',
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
  return fact;
}

export function catalogEvents(connection) {
  return {
    search: catalogSearch(connection),
    adminList({ limit, cursor, owner_id }, actor, budget) {
      const scope = ['events', actor.id, owner_id ?? null];
      const anchor = adminAnchor(cursor, ...scope);
      return inCatalogUnit(connection, budget, false, async (query) => {
        const rows = await query(
          'SELECT id,owner_id,title,starts_at,state FROM app.event WHERE ($1::uuid IS NULL OR owner_id=$1) AND ($2::uuid IS NULL OR (starts_at,id)>(SELECT starts_at,id FROM app.event WHERE id=$2 AND ($1::uuid IS NULL OR owner_id=$1))) ORDER BY starts_at,id LIMIT $3',
          [owner_id ?? null, anchor, Number(limit) + 1],
        );
        return adminPage(rows.map(dates), Number(limit), ...scope);
      });
    },
    diagnostics(budget) {
      return inCatalogUnit(connection, budget, false, async (query) => {
        const [outbox] = await query(
          "SELECT count(*)::text AS pending, GREATEST(0,extract(epoch FROM clock_timestamp()-min(occurred_at)))::float8 AS oldest_seconds FROM app.outbox WHERE state<>'SENT' HAVING count(*)>0",
        );
        const [{ pending, oldest_seconds, retrying_intents }] = await query(
          "SELECT count(*)::text AS pending, CASE WHEN count(*)>0 THEN GREATEST(0,extract(epoch FROM clock_timestamp()-min(authorized_at)))::float8 END AS oldest_seconds, count(*) FILTER (WHERE last_error IS NOT NULL)::text AS retrying_intents FROM app.event_intent WHERE phase='ACTIVE'",
        );
        return {
          outbox: outbox ?? { pending: '0', oldest_seconds: null },
          intents: { pending, oldest_seconds },
          retrying_intents,
        };
      });
    },
    create(actor, input, trace, budget) {
      return inCatalogUnit(connection, budget, true, async (query) => {
        const [row] = await query(
          'INSERT INTO app.event(id,owner_id,title,description,category,organizer,venue,starts_at,display_tz) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING ' +
            columns,
          [randomUUID(), actor.id, ...editFields.map((field) => input[field])],
        );
        await setNames(query, row.id, input.participants);
        const event = body(row, await namesFor(query, row.id));
        await appendFact(query, event, 'CREATED', trace);
        return event;
      });
    },
    refundDate(id, budget) {
      return inCatalogUnit(connection, budget, false, async (query) => {
        const [row] = await query(
          `SELECT id,starts_at,revision,EXISTS(SELECT 1 FROM app.refund_date_change d
             WHERE d.event_id=e.id AND d.phase<>'DONE') AS pending FROM app.event e WHERE id=$1`,
          [id],
        );
        if (!row) throw new HttpError('NOT_FOUND');
        return dates(row);
      });
    },
    edit(actor, id, input, trace, budget, operationId) {
      return inCatalogUnit(connection, budget, true, async (query) => {
        const row = await rowFor(query, actor, id, true);
        const [date] = await query(
          "SELECT id,phase,result FROM app.refund_date_change WHERE event_id=$1 AND phase<>'DONE' FOR UPDATE",
          [id],
        );
        if (date && date.id !== operationId) throw new HttpError('CONFLICT');
        if (date?.phase === 'APPLY') return eventSchema.parse(date.result);
        if (operationId && date?.phase !== 'FENCE')
          throw new HttpError('CONFLICT');
        if (row.revision !== input.expected_revision || row.state !== 'DRAFT')
          throw new HttpError('CONFLICT');
        const names = await namesFor(query, id);
        const current = body(row, names);
        const amended = editFields.map(
          (field) => input[field] ?? current[field],
        );
        const participants = input.participants ?? names;
        if (
          isDeepStrictEqual(
            amended,
            editFields.map((field) => current[field]),
          ) &&
          isDeepStrictEqual(participants, names)
        )
          return current;
        const [active] = await query(
          "SELECT operation_id FROM app.event_intent WHERE event_id=$1 AND phase='ACTIVE'",
          [id],
        );
        if (active) throw new HttpError('CONFLICT');
        if (row.revision === '9223372036854775807')
          throw new HttpError('CONFLICT');
        if (date) {
          const result = body(
            {
              ...row,
              ...Object.fromEntries(
                editFields.map((field, index) => [
                  field,
                  field === 'starts_at'
                    ? new Date(amended[index])
                    : amended[index],
                ]),
              ),
              revision: String(BigInt(row.revision) + 1n),
            },
            participants,
          );
          await query(
            "UPDATE app.refund_date_change SET phase='APPLY',result=$2::jsonb WHERE id=$1",
            [date.id, JSON.stringify(result)],
          );
        }
        const [updated] = await query(
          'UPDATE app.event SET title=$2,description=$3,category=$4,organizer=$5,venue=$6,starts_at=$7,display_tz=$8,revision=revision+1 WHERE id=$1 RETURNING ' +
            columns,
          [id, ...amended],
        );
        if (!isDeepStrictEqual(participants, names))
          await setNames(query, id, participants);
        const event = body(updated, await namesFor(query, id));
        await appendFact(query, event, 'UPDATED', trace);
        return event;
      });
    },
    inventoryAuthority(actor, id, budget) {
      return inCatalogUnit(connection, budget, false, async (query) => {
        const [event] = await query(
          'SELECT id, owner_id, state FROM app.event WHERE id=$1 AND ($2::uuid IS NULL OR owner_id=$2)',
          [id, scope(actor)],
        );
        if (!event) throw new HttpError('NOT_FOUND');
        return event;
      });
    },
    detail(actor, id, budget) {
      return inCatalogUnit(connection, budget, false, async (query) => {
        const [row] = await query(
          'SELECT ' +
            columns +
            ", ARRAY(SELECT name FROM app.participant WHERE event_id=e.id ORDER BY position) AS participants FROM app.event e WHERE id=$1 AND ($2::uuid IS NULL OR owner_id=$2) AND ($3::boolean OR state='PUBLISHED')",
          [id, scope(actor), actor !== null],
        );
        if (!row) throw new HttpError('NOT_FOUND');
        const result = eventSchema.parse(dates(row));
        if (!actor) delete result.owner_id;
        return result;
      });
    },
    list(actor, { limit, cursor }, budget) {
      const anchor = decodeCursor(cursor, actor);
      return inCatalogUnit(connection, budget, false, async (query) => {
        if (anchor) {
          const [found] = await query(
            "SELECT id FROM app.event WHERE id=$1 AND starts_at=$2 AND ($3::uuid IS NULL OR owner_id=$3) AND ($4::boolean OR state='PUBLISHED')",
            [anchor.id, anchor.starts_at, scope(actor), actor !== null],
          );
          if (!found) throw new HttpError('INVALID_INPUT');
        }
        const rows = await query(
          'SELECT ' +
            summaryColumns +
            ", ARRAY(SELECT name FROM app.participant WHERE event_id=e.id ORDER BY position) AS participants FROM app.event e WHERE ($1::uuid IS NULL OR owner_id=$1) AND ($2::timestamptz IS NULL OR (starts_at,id)>($2,$3::uuid)) AND ($5::boolean OR state='PUBLISHED') ORDER BY starts_at,id LIMIT $4",
          [
            scope(actor),
            anchor?.starts_at ?? null,
            anchor?.id ?? null,
            Number(limit) + 1,
            actor !== null,
          ],
        );
        const items = [];
        let bytes = 1024;
        for (const row of rows.slice(0, Number(limit))) {
          const item = dates(row);
          if (!actor) delete item.owner_id;
          bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
          if (bytes > 16 * 1024) break;
          items.push(item);
        }
        return {
          items,
          next_cursor:
            rows.length > items.length ? cursorFor(actor, items.at(-1)) : null,
        };
      });
    },
    saleStatus(id, budget) {
      return inCatalogUnit(connection, budget, false, async (query) => {
        const [row] = await query(
          "SELECT id,state,revision,EXISTS(SELECT 1 FROM app.event_intent i WHERE i.event_id=e.id AND i.operation='PUBLISH' AND i.phase='ACTIVE' AND i.results->>'step'='PUBLISHED') AS pending FROM app.event e WHERE id=$1",
          [id],
        );
        if (!row) throw new HttpError('NOT_FOUND');
        return row;
      });
    },
  };
}
