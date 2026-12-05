import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  catalogEventRevised,
  catalogSubject,
  eventCreateSchema,
} from '../src/catalog-contract.js';

const id = randomUUID();
const date = '2026-12-20T18:00:00.000Z';
const revision = '9223372036854775807';
const valid = {
  event_id: randomUUID(),
  type: 'CatalogEventRevised',
  version: 1,
  aggregate_id: id,
  revision,
  occurred_at: date,
  correlation_id: randomUUID(),
  payload: {
    id,
    revision,
    action: 'UPDATED',
    state: 'DRAFT',
    title: 'Recital',
    category: 'Música',
    venue: 'Sala Central',
    starts_at: date,
    display_tz: 'UTC',
  },
};
describe('CatalogEventRevised v1', () => {
  it('conserva el bigint exacto y valida el envelope persistible', () => {
    expect(catalogSubject).toBe('core.catalog.event.revised.v1');
    expect(catalogEventRevised.parse(valid)).toEqual(valid);
  });
  it.each([
    { event_id: undefined },
    { event_id: 'invalid' },
    { event_id: id },
    { aggregate_id: 'invalid' },
    { aggregate_id: randomUUID() },
    { version: 2 },
    { type: 'Unknown' },
    { occurred_at: '2026-12-20' },
    { correlation_id: 'invalid' },
    { causation_id: 'invalid' },
    { revision: 2 },
    { revision: '0' },
    { revision: '9223372036854775808' },
    { revision: '12' },
    { payload: { ...valid.payload, action: 'UNKNOWN' } },
    { payload: { ...valid.payload, action: 'PUBLISHED' } },
    { payload: { ...valid.payload, state: 'OPEN' } },
    { payload: { ...valid.payload, title: undefined } },
    { payload: { ...valid.payload, email: 'fixture@example.invalid' } },
    { payload: { ...valid.payload, available: true } },
    { password: 'fixture' },
  ])('rechaza envelope inválido %#', (changes) => {
    expect(
      catalogEventRevised.safeParse({ ...valid, ...changes }).success,
    ).toBe(false);
  });
  it('valida calendario, offset y zona y normaliza a UTC', () => {
    const input = {
      title: 'Recital',
      description: 'Descripción',
      category: 'Música',
      organizer: 'Organizador',
      venue: 'Sala',
      participants: ['Primera'],
      starts_at: '2026-12-20T15:00:00-03:00',
      display_tz: 'America/Argentina/Buenos_Aires',
    };
    expect(eventCreateSchema.parse(input).starts_at).toBe(date);
    for (const override of [
      { starts_at: '2026-12-20T15:00:00' },
      { starts_at: '2026-02-30T15:00:00-03:00' },
      { starts_at: '2026-12-20T15:00:00+99:00' },
      { display_tz: '+03:00' },
      { display_tz: 'Fake/Zone' },
      { title: undefined },
      { owner_id: id },
      { state: 'PUBLISHED' },
    ])
      expect(
        eventCreateSchema.safeParse({ ...input, ...override }).success,
      ).toBe(false);
  });
});
