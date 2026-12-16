import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { z } from 'zod';
import {
  catalogSnapshotDto,
  preferencesDto,
  preferencesInput,
  rankingDto,
  rankingRead,
  recommendationsPermissions,
  snapshotManifestDto,
  ticketingSnapshotDto,
} from '../src/recommendations.js';

const contract = (name) =>
  JSON.parse(
    readFileSync(
      new URL('../openapi/' + name + '.json', import.meta.url),
      'utf8',
    ),
  );

it('normaliza antes de comprobar unicidad y acepta lista vacía sin identidad en el cuerpo', () => {
  expect(
    preferencesInput.parse({ categories: [' TEATRO ', 'MU\u0301SICA'] }),
  ).toEqual({
    categories: ['música', 'teatro'],
  });
  expect(preferencesInput.parse({ categories: [] })).toEqual({
    categories: [],
  });
  for (const data of [
    { categories: ['Música', ' mu\u0301sica '] },
    { categories: [' '] },
    { categories: ['a\u0000b'] },
    { categories: [], user_id: randomUUID() },
  ])
    expect(preferencesInput.safeParse(data).success).toBe(false);
});

it('declara las fronteras de ranking, preferencias y exportación en OpenAPI', () => {
  const gateway = contract('gateway');
  const service = contract('recommendations');
  const path = '/api/v1/recommendations/preferences';
  expect(gateway.paths[path].put.security).toEqual([{ UserJwt: [] }]);
  expect(service.paths[path].put.security).toEqual([
    { UserJwt: [], ServiceId: [], ServiceToken: [] },
  ]);
  expect(gateway.paths[rankingRead.path].get.security).toEqual([
    { UserJwt: [] },
  ]);
  expect(service.paths[rankingRead.path].get.security).toEqual([
    { UserJwt: [], ServiceId: [], ServiceToken: [] },
  ]);
  expect(rankingRead.permission).toBe(recommendationsPermissions.rank);
  const planned = service['x-planned-operations'];
  expect(planned.catalogExport.permission).toBe(
    recommendationsPermissions.catalogExport,
  );
  expect(planned.ticketingExport.permission).toBe(
    recommendationsPermissions.ticketingExport,
  );
  expect([
    planned.catalogExport.caller,
    planned.ticketingExport.caller,
  ]).toEqual(['recommendations', 'recommendations']);

  const now = '2026-12-15T12:00:00Z';
  const snap = randomUUID();
  const fixtures = [
    ['Preferences', preferencesDto, { categories: ['teatro'], revision: '1' }],
    [
      'Ranking',
      rankingDto,
      { evaluatedAt: now, policyVersion: 'v1', mode: 'COLD_START', items: [] },
    ],
    [
      'SnapshotManifest',
      snapshotManifestDto,
      {
        id: snap,
        taken_at: now,
        expires_at: now,
        rows: 0,
        bytes: 0,
        digest: '0'.repeat(64),
      },
    ],
    [
      'CatalogSnapshot',
      catalogSnapshotDto,
      { snapshot_id: snap, items: [], next_cursor: null },
    ],
    [
      'TicketingSnapshot',
      ticketingSnapshotDto,
      { snapshot_id: snap, items: [], next_cursor: null },
    ],
  ];
  for (const [name, schema, fixture] of fixtures) {
    const declared = z.fromJSONSchema(service.components.schemas[name]);
    expect(declared.safeParse(schema.parse(fixture)).success, name).toBe(true);
  }
  expect(
    catalogSnapshotDto.safeParse({
      snapshot_id: snap,
      next_cursor: null,
      items: [
        {
          id: randomUUID(),
          state: 'DRAFT',
          category: 'teatro',
          revision: '1',
          title: 'Privado',
        },
      ],
    }).success,
  ).toBe(false);
  expect(
    ticketingSnapshotDto.safeParse({
      snapshot_id: snap,
      next_cursor: null,
      items: [
        {
          purchase_id: randomUUID(),
          customer_id: randomUUID(),
          event_id: randomUUID(),
          confirmed_at: now,
          amount: '99',
        },
      ],
    }).success,
  ).toBe(false);
});
