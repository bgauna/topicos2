import { randomUUID } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrateVersions } from '@ticketera/contracts/postgres-migrations';
import { startPostgres } from '../../identity/test/support/postgres.js';
import { openCatalogDatabase } from '../src/database.js';
import { catalogVersions, migrateCatalog } from '../src/migrations.js';

let stack, migration, runtime, first, directory;
const event = randomUUID();
const owner = randomUUID();
const searchLegacy = randomUUID();
const history = async () =>
  (
    await migration.query(
      'SELECT name FROM migration."SequelizeMeta" ORDER BY name',
    )
  )[0];
beforeAll(async () => {
  stack = await startPostgres();
  migration = openCatalogDatabase(stack.catalogMigrator);
  runtime = openCatalogDatabase(stack.catalogRuntime);
  await runtime.query(
    "INSERT INTO app.g02_pilot(marker) VALUES ('catalog-before-sequelize')",
  );
  const beforeSearch = await migrateVersions(
    migration,
    catalogVersions.slice(0, -1),
  );
  await migration.query(
    `INSERT INTO app.event(id,owner_id,title,description,category,organizer,venue,starts_at,display_tz)
     VALUES($1,$2,'Historia','Prueba','MÚSICA','Peña   Antigua','Sala','2030-01-01T00:00:00Z','UTC')`,
    { bind: [searchLegacy, randomUUID()] },
  );
  await migration.query(
    'INSERT INTO app.participant(event_id,position,name) VALUES($1,1,$2)',
    {
      bind: [searchLegacy, 'A\u0301lvaro'],
    },
  );
  const upgraded = await migrateCatalog(migration);
  first = [...beforeSearch, ...upgraded.slice(-1)];
}, 140_000);
afterAll(async () => {
  try {
    await Promise.all([migration?.close(), runtime?.close()]);
    if (directory) await rm(directory, { recursive: true });
  } finally {
    stack?.close();
  }
});

describe('6.1 migraciones y aislamiento propietario', () => {
  it('reconoce historial piloto, conserva marcador y aplica el DDL nuevo una sola vez', async () => {
    expect(first).toEqual([
      { name: '001-create-g02-pilot.sql', applied: false },
      { name: '002-create-catalog.sql', applied: true },
      { name: '003-coordinate-publication.sql', applied: true },
      { name: '004-outbox-delivery.sql', applied: true },
      { name: '005-refund-date.sql', applied: true },
      { name: '006-event-search.sql', applied: true },
    ]);
    expect(
      (await migrateCatalog(migration)).every(({ applied }) => !applied),
    ).toBe(true);
    expect(await history()).toEqual(first.map(({ name }) => ({ name })));
    expect(
      (
        await runtime.query(
          "SELECT marker FROM app.g02_pilot WHERE marker='catalog-before-sequelize'",
        )
      )[0],
    ).toHaveLength(1);
  });

  it('III rellena columnas de búsqueda heredadas y mantiene textos y colación', async () => {
    const [rows] = await runtime.query(
      `SELECT category,organizer,name,search_category,search_organizer,search_name
       FROM app.event e JOIN app.participant p ON p.event_id=e.id WHERE e.id=$1`,
      { bind: [searchLegacy] },
    );
    expect(rows).toEqual([
      {
        category: 'MÚSICA',
        organizer: 'Peña   Antigua',
        name: 'A\u0301lvaro',
        search_category: 'musica',
        search_organizer: 'pena antigua',
        search_name: 'alvaro',
      },
    ]);
    await runtime.query('UPDATE app.event SET category=$2 WHERE id=$1', {
      bind: [searchLegacy, '  MÚSICA   Nueva  '],
    });
    expect(
      (
        await runtime.query(
          'SELECT search_category FROM app.event WHERE id=$1',
          { bind: [searchLegacy] },
        )
      )[0],
    ).toEqual([{ search_category: 'musica nueva' }]);
    const [environment] = await runtime.query(
      `SELECT current_setting('server_encoding') AS encoding, c.collprovider AS provider,
       c.collisdeterministic AS deterministic,c.collversion=pg_collation_actual_version(c.oid) AS current
       FROM pg_collation c WHERE oid='pg_catalog."und-x-icu"'::regcollation`,
    );
    expect(environment).toEqual([
      { encoding: 'UTF8', provider: 'i', deterministic: true, current: true },
    ]);
  });

  it('revierte DDL e historial de todo el lote y permite reejecutar la misma versión', async () => {
    directory = await mkdtemp(join(tmpdir(), 'ticketera-catalog-ddl-'));
    const one = join(directory, 'one.sql');
    const two = join(directory, 'two.sql');
    const fixture = [
      ['903-probe.sql', one],
      ['904-probe.sql', two],
    ];
    await writeFile(
      one,
      'CREATE TABLE app.catalog_migration_probe (id integer);',
    );
    await writeFile(two, 'SELECT * FROM app.fixture_absent;');
    await expect(migrateVersions(migration, fixture)).rejects.toMatchObject({
      original: { code: '42P01' },
    });
    expect(await history()).toHaveLength(first.length);
    expect(
      (
        await migration.query(
          "SELECT to_regclass('app.catalog_migration_probe') AS probe",
        )
      )[0],
    ).toEqual([{ probe: null }]);
    await writeFile(two, 'DROP TABLE app.catalog_migration_probe;');
    expect(
      (await migrateVersions(migration, fixture)).map(({ applied }) => applied),
    ).toEqual([true, true]);
    expect(await history()).toHaveLength(first.length + 2);
  });

  it('deniega DDL, historial y conexión a las otras bases al runtime', async () => {
    for (const sql of [
      'CREATE TABLE app.denied(id integer)',
      'SELECT * FROM migration."SequelizeMeta"',
      'DELETE FROM migration."SequelizeMeta"',
      'UPDATE app.search_cursor_key SET secret=secret',
    ])
      await expect(runtime.query(sql)).rejects.toMatchObject({
        original: { code: '42501' },
      });
    for (const database of ['identity_db', 'ticketing_db']) {
      const foreign = openCatalogDatabase({
        ...stack.catalogRuntime,
        database,
      });
      try {
        await expect(foreign.authenticate()).rejects.toMatchObject({
          original: { code: '42501' },
        });
      } finally {
        await foreign.close();
      }
    }
  });

  it('acredita dueño opaco, revisión, estados, índices y FK/PK locales', async () => {
    const insert =
      "INSERT INTO app.event (id, owner_id, title, description, category, organizer, venue, starts_at, display_tz, revision, state) VALUES ($1,$2,'Título','Desc','Categoría','Org','Sala','2026-12-15T06:00:00Z','UTC',$3,$4)";
    for (const [subject, revision, state, code] of [
      [null, '1', 'DRAFT', '23502'],
      [owner, '0', 'DRAFT', '23514'],
      [owner, '1', 'OPEN', '23514'],
    ])
      await expect(
        runtime.query(insert, { bind: [event, subject, revision, state] }),
      ).rejects.toMatchObject({ original: { code } });
    await runtime.query(insert, {
      bind: [event, owner, '9007199254740993', 'DRAFT'],
    });
    const participant =
      "INSERT INTO app.participant(event_id,position,name) VALUES($1,$2,'Primera')";
    await expect(
      runtime.query(
        'INSERT INTO app.participant(event_id,position,name) VALUES($1,2,$2)',
        { bind: [event, ' '.repeat(80) + 'Nombre'] },
      ),
    ).rejects.toMatchObject({ original: { code: '23514' } });
    await expect(
      runtime.query(participant, { bind: [randomUUID(), 1] }),
    ).rejects.toMatchObject({ original: { code: '23503' } });
    await expect(
      runtime.query(participant, { bind: [event, 11] }),
    ).rejects.toMatchObject({ original: { code: '23514' } });
    await runtime.query(participant, { bind: [event, 1] });
    await expect(
      runtime.query(participant, { bind: [event, 1] }),
    ).rejects.toMatchObject({ original: { code: '23505' } });
    await expect(
      runtime.query('UPDATE app.event SET owner_id=$1 WHERE id=$2', {
        bind: [randomUUID(), event],
      }),
    ).rejects.toMatchObject({ original: { code: '42501' } });
    const [owned] = await runtime.query(
      'SELECT id, revision, coordination_sequence FROM app.event WHERE owner_id=$1',
      { bind: [owner] },
    );
    expect(owned).toEqual([
      { id: event, revision: '9007199254740993', coordination_sequence: '0' },
    ]);
    const [indexes] = await migration.query(
      "SELECT indexname FROM pg_indexes WHERE schemaname='app'",
    );
    expect(indexes.map(({ indexname }) => indexname)).toEqual(
      expect.arrayContaining([
        'catalog_event_owner_id_idx',
        'catalog_event_state_start_idx',
        'catalog_outbox_pending_idx',
      ]),
    );
  });

  it('impide dos intenciones activas y combinaciones inválidas de outbox', async () => {
    const intent =
      "INSERT INTO app.event_intent(operation_id,event_id,generation,expected_revision,operation,requester_id,requester_role,auth_version,authorized_at,payload,digest,phase) VALUES($1,$2,$3,1,'PUBLISH',$4,'EVENT_OWNER',1,now(),'{}',$5,$6)";
    const parent = (
      await runtime.query('SELECT id FROM app.event WHERE owner_id=$1', {
        bind: [owner],
      })
    )[0][0].id;
    const put = (generation, phase) =>
      migration.query(intent, {
        bind: [randomUUID(), parent, generation, owner, 'a'.repeat(64), phase],
      });
    await put(1, 'ACTIVE');
    await expect(put(2, 'ACTIVE')).rejects.toMatchObject({
      original: { code: '23505' },
    });
    await put(2, 'COMPLETED');
    const outbox =
      "INSERT INTO app.outbox(event_id,type,version,aggregate_id,revision,occurred_at,correlation_id,payload,state,claim_token,lease_until,sent_at) VALUES($1,'CatalogEventRevised',1,$2,$3,now(),$4,'{}',$5,$6,$7,$8)";
    const stamp = new Date();
    for (const [state, token, lease, sent] of [
      ['PENDING', randomUUID(), null, null],
      ['CLAIMED', null, stamp, null],
      ['SENT', null, null, null],
      ['SENT', randomUUID(), null, stamp],
    ])
      await expect(
        migration.query(outbox, {
          bind: [
            randomUUID(),
            parent,
            1,
            randomUUID(),
            state,
            token,
            lease,
            sent,
          ],
        }),
      ).rejects.toMatchObject({ original: { code: '23514' } });
    await migration.query(outbox, {
      bind: [
        randomUUID(),
        parent,
        1,
        randomUUID(),
        'PENDING',
        null,
        null,
        null,
      ],
    });
    await migration.query(outbox, {
      bind: [
        randomUUID(),
        parent,
        2,
        randomUUID(),
        'CLAIMED',
        randomUUID(),
        stamp,
        null,
      ],
    });
    await migration.query(outbox, {
      bind: [randomUUID(), parent, 3, randomUUID(), 'SENT', null, null, stamp],
    });
  });

  it('protege identidad del hecho y reserva la transición para el token vigente', async () => {
    const claim = async () =>
      (await runtime.query('SELECT * FROM app.claim_outbox(8)'))[0];
    const finish = async (row, delay = null) =>
      (
        await runtime.query('SELECT app.settle_outbox($1,$2,$3) AS settled', {
          bind: [row.event_id, row.claim_token, delay],
        })
      )[0][0].settled;
    const [left, right] = await Promise.all([claim(), claim()]);
    const firstClaims = [...left, ...right];
    expect(firstClaims).toHaveLength(2);
    expect(new Set(firstClaims.map(({ event_id }) => event_id)).size).toBe(2);
    const [old, retry] = firstClaims;
    expect(await finish({ ...old, claim_token: randomUUID() })).toBe(false);
    await expect(
      runtime.query("UPDATE app.outbox SET payload = '{}'"),
    ).rejects.toMatchObject({ original: { code: '42501' } });
    expect(await finish(retry, 60_000)).toBe(true);
    expect(await claim()).toEqual([]);
    await migration.query(
      "UPDATE app.outbox SET lease_until = clock_timestamp() - interval '1 second' WHERE event_id = $1",
      { bind: [old.event_id] },
    );
    expect(await finish(old)).toBe(false);
    const [fresh] = await claim();
    expect(fresh).toMatchObject({
      event_id: old.event_id,
      aggregate_id: old.aggregate_id,
      payload: old.payload,
      state: 'CLAIMED',
      attempts: old.attempts + 1,
    });
    expect(fresh.claim_token).not.toBe(old.claim_token);
    expect(await finish(old)).toBe(false);
    expect(await finish(fresh)).toBe(true);
    expect(await finish(fresh)).toBe(false);
    expect(await claim()).toEqual([]);
    const [rows] = await runtime.query(
      'SELECT state, sent_at, claim_token, lease_until FROM app.outbox WHERE event_id = $1',
      { bind: [old.event_id] },
    );
    expect(rows).toEqual([
      {
        state: 'SENT',
        sent_at: expect.any(Date),
        claim_token: null,
        lease_until: null,
      },
    ]);
  });
});
