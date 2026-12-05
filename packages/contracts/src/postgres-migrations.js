import { readFile } from 'node:fs/promises';

const history = 'migration."SequelizeMeta"';
export const pilotVersion = '001-create-g02-pilot.sql';

export function migrateVersions(connection, migrations) {
  return connection.transaction(async (transaction) => {
    await connection.query('SELECT pg_advisory_xact_lock(710024003)', {
      transaction,
    });
    const [versions] = await connection.query('SELECT name FROM ' + history, {
      transaction,
    });
    const applied = new Set(versions.map(({ name }) => name));
    const result = [];
    for (const [name, sqlFile] of migrations) {
      const pending = !applied.has(name);
      if (pending) {
        await connection.query(await readFile(sqlFile, 'utf8'), {
          transaction,
        });
        await connection.query(
          'INSERT INTO ' + history + ' (name) VALUES ($name)',
          {
            bind: { name },
            transaction,
          },
        );
        applied.add(name);
      }
      result.push({ name, applied: pending });
    }
    return result;
  });
}
