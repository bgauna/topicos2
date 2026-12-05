import process from 'node:process';
import { databaseSettings } from '../src/config.js';
import { openTicketingDatabase } from '../src/database.js';
import { migrateTicketing } from '../src/migrations.js';

let connection;
try {
  connection = openTicketingDatabase(databaseSettings(false));
  for (const { name, applied } of await migrateTicketing(connection)) {
    process.stdout.write(
      name + (applied ? ' aplicada' : ' ya registrada') + '\n',
    );
  }
} catch {
  process.stderr.write(
    'No se pudieron ejecutar las migraciones de Ticketing.\n',
  );
  process.exitCode = 1;
} finally {
  await connection?.close();
}
