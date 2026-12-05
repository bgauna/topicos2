import { afterAll, beforeAll, expect, it } from 'vitest';
import { openDatabase } from '../src/database.js';
import { migrateIdentity, pilotVersion } from '../src/migrations.js';
import { startPostgres } from './support/postgres.js';

let stack;
let migrator;
let runtime;
beforeAll(async () => {
  stack = await startPostgres();
  migrator = openDatabase(stack.migrator);
  runtime = openDatabase(stack.runtime);
}, 130_000);
afterAll(async () => {
  try {
    await Promise.all([migrator?.close(), runtime?.close()]);
  } finally {
    stack?.close();
  }
});

it('AP-077: el ejecutor Sequelize reconoce el piloto y conserva los datos sin reejecutar DDL', async () => {
  await runtime.query(
    "INSERT INTO app.g02_pilot (marker) VALUES ('i009-pilot')",
  );
  const history = 'SELECT name FROM migration."SequelizeMeta" ORDER BY name';
  const before = await migrator.query(history);
  expect(before[0]).toEqual([{ name: pilotVersion }]);
  expect(await migrateIdentity(migrator, { pilotOnly: true })).toEqual([
    { name: pilotVersion, applied: false },
  ]);
  expect((await migrator.query(history))[0]).toEqual(before[0]);
  expect((await runtime.query('SELECT marker FROM app.g02_pilot'))[0]).toEqual([
    { marker: 'i009-pilot' },
  ]);
  const owners = await migrator.query(
    "SELECT nspname, pg_get_userbyid(nspowner) AS owner FROM pg_namespace WHERE nspname IN ('app','migration') ORDER BY nspname",
  );
  expect(owners[0]).toEqual([
    { nspname: 'app', owner: 'identity_migrator' },
    { nspname: 'migration', owner: 'identity_migrator' },
  ]);
  await expect(runtime.query(history)).rejects.toMatchObject({
    original: { code: '42501' },
  });
  await expect(
    runtime.query('CREATE TABLE app.disallowed (id int)'),
  ).rejects.toMatchObject({ original: { code: '42501' } });
  const other = openDatabase({ ...stack.runtime, database: 'catalog_db' });
  try {
    await expect(other.authenticate()).rejects.toMatchObject({
      original: { code: '42501' },
    });
  } finally {
    await other.close();
  }
});
