import { Buffer } from 'node:buffer';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { HttpError } from '@ticketera/contracts/http';
import { inCatalogUnit } from './unit.js';

const invalid = () => new HttpError('INVALID_INPUT');
const anchorSchema = z.strictObject({
  v: z.literal(1),
  filters: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  score: z.int().min(0).max(18),
  starts_at: z.iso.datetime({ precision: 3 }),
  id: z.uuid(),
});
const sign = (key, data) =>
  createHmac('sha256', Buffer.from(key, 'hex'))
    .update('catalog-event-search-v1:')
    .update(data)
    .digest();
const fingerprint = ({ category, organizer, participant, from, to }) =>
  createHash('sha256')
    .update(
      JSON.stringify([
        category,
        organizer,
        participant,
        from ?? null,
        to ?? null,
      ]),
    )
    .digest('base64url');

function cursorFor(row, filters, key) {
  const payload = Buffer.from(
    JSON.stringify({
      v: 1,
      filters,
      score: row.score,
      starts_at: row.starts_at,
      id: row.id,
    }),
  ).toString('base64url');
  return payload + '.' + sign(key, payload).toString('base64url');
}

function parseCursor(cursor, filters, key) {
  if (!cursor) return null;
  const [payload, signed] = cursor.split('.');
  const signature = Buffer.from(signed, 'base64url');
  if (
    signature.length !== 32 ||
    signature.toString('base64url') !== signed ||
    !timingSafeEqual(signature, sign(key, payload))
  )
    throw invalid();
  try {
    const raw = Buffer.from(payload, 'base64url');
    if (raw.toString('base64url') !== payload) throw invalid();
    const anchor = anchorSchema.parse(JSON.parse(raw.toString('utf8')));
    if (anchor.filters !== filters) throw invalid();
    return anchor;
  } catch {
    throw invalid();
  }
}

// Solo el último % es un operador. Los caracteres del filtro viajan como datos.
const prefix = (value) => value.replace(/[\\%_]/g, '\\$&') + '%';

export function searchStatement(filters, anchor, limit) {
  const bind = [];
  const parameter = (value) => '$' + bind.push(value);
  const conditions = ["e.state='PUBLISHED'"];
  const weights = [];
  for (const [field, weight] of [
    ['category', 4],
    ['organizer', 3],
  ]) {
    if (filters[field] === null) continue;
    const column = 'e.search_' + field;
    const exact = parameter(filters[field]);
    conditions.push(`${column} LIKE ${parameter(prefix(filters[field]))}`);
    weights.push(`${weight}*(CASE WHEN ${column}=${exact} THEN 2 ELSE 1 END)`);
  }
  let participants = '';
  if (filters.participant !== null) {
    const exact = parameter(filters.participant);
    const pattern = parameter(prefix(filters.participant));
    participants = `JOIN (SELECT event_id, max(CASE WHEN search_name=${exact} THEN 2 ELSE 1 END) AS best
      FROM app.participant WHERE search_name LIKE ${pattern} GROUP BY event_id) p ON p.event_id=e.id`;
    weights.push('2*p.best');
  }
  if (filters.from)
    conditions.push(`e.starts_at >= ${parameter(filters.from)}::timestamptz`);
  if (filters.to)
    conditions.push(`e.starts_at < ${parameter(filters.to)}::timestamptz`);
  let page = '';
  if (anchor) {
    const score = parameter(anchor.score);
    const at = parameter(anchor.starts_at);
    const id = parameter(anchor.id);
    page = `WHERE score < ${score} OR (score = ${score} AND (starts_at,id) > (${at}::timestamptz,${id}::uuid))`;
  }
  return {
    sql: `SELECT * FROM (
      SELECT e.id,e.title,e.category,e.organizer,e.venue,e.starts_at,e.display_tz,e.state,e.revision,
        ${weights.join('+') || '0'} AS score
      FROM app.event e ${participants} WHERE ${conditions.join(' AND ')}
    ) ranked ${page} ORDER BY score DESC, starts_at, id LIMIT ${parameter(limit)}`,
    bind,
  };
}

export function catalogSearch(connection) {
  return (input, budget) =>
    inCatalogUnit(connection, budget, false, async (query) => {
      const [canonical] = await query(
        `SELECT app.normalize_search_v1($1) AS category, app.normalize_search_v1($2) AS organizer,
        app.normalize_search_v1($3) AS participant, secret FROM app.search_cursor_key WHERE singleton`,
        [
          input.category ?? null,
          input.organizer ?? null,
          input.participant ?? null,
        ],
      );
      if (!canonical) throw new HttpError('DEPENDENCY_UNAVAILABLE');
      const { secret, ...normalized } = canonical;
      for (const value of Object.values(normalized)) {
        if (value !== null && (value.length === 0 || [...value].length > 80))
          throw invalid();
      }
      const filters = { ...normalized, from: input.from, to: input.to };
      const digest = fingerprint(filters);
      const anchor = parseCursor(input.cursor, digest, secret);
      const limit = Number(input.limit);
      const { sql, bind } = searchStatement(filters, anchor, limit + 1);
      const rows = await query(sql, bind);
      const items = [];
      let bytes = 1024;
      for (const row of rows.slice(0, limit)) {
        const item = { ...row, starts_at: row.starts_at.toISOString() };
        bytes += Buffer.byteLength(JSON.stringify(item)) + 1;
        if (bytes > 16 * 1024) break;
        items.push(item);
      }
      return {
        items,
        next_cursor:
          rows.length > items.length
            ? cursorFor(items.at(-1), digest, secret)
            : null,
      };
    });
}
