import { URL } from 'node:url';
import { readFile } from 'node:fs/promises';
import { QueryTypes } from 'sequelize';

const history = 'migration."SequelizeMeta"';
export const pilotVersion = '001-create-g02-pilot.sql';
const pilot = [
  pilotVersion,
  new URL('../migrations/001-create-g02-pilot.sql', import.meta.url),
];
const members = [
  '002-create-identity-users.sql',
  new URL(
    '../business-migrations/002-create-identity-users.sql',
    import.meta.url,
  ),
];

export function migrateVersions(connection, migrations) {
  return connection.transaction(async (transaction) => {
    await connection.query('SELECT pg_advisory_xact_lock(710024003)', {
      transaction,
    });
    const versions = await connection.query('SELECT name FROM ' + history, {
      type: QueryTypes.SELECT,
      transaction,
    });
    const applied = new Set(versions.map(({ name }) => name));
    const result = [];
    for (const [name, sqlFile] of migrations) {
      if (applied.has(name)) {
        result.push({ name, applied: false });
        continue;
      }
      await connection.query(await readFile(sqlFile, 'utf8'), { transaction });
      await connection.query(
        'INSERT INTO ' + history + ' (name) VALUES ($name)',
        {
          bind: { name },
          transaction,
        },
      );
      applied.add(name);
      result.push({ name, applied: true });
    }
    return result;
  });
}

export function migrateIdentity(connection, { pilotOnly = false } = {}) {
  return migrateVersions(connection, pilotOnly ? [pilot] : [pilot, members]);
}
