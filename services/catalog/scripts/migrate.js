import process from 'node:process';
import { databaseSettings } from '../src/config.js';
import { openCatalogDatabase } from '../src/database.js';
import { migrateCatalog } from '../src/migrations.js';

let connection;
try {
  connection = openCatalogDatabase(databaseSettings(false));
  for (const { name, applied } of await migrateCatalog(connection)) {
    process.stdout.write(
      name + (applied ? ' aplicada' : ' ya registrada') + '\n',
    );
  }
} catch {
  process.stderr.write('No se pudieron ejecutar las migraciones de Catalog.\n');
  process.exitCode = 1;
} finally {
  await connection?.close();
}
