import process from 'node:process';
import { databaseSettings } from '../src/config.js';
import { openWaitingDatabase } from '../src/database.js';
import { migrateWaitingRoom } from '../src/migrations.js';

let connection;
try {
  connection = openWaitingDatabase(databaseSettings(false));
  for (const { name, applied } of await migrateWaitingRoom(connection))
    process.stdout.write(
      name + (applied ? ' aplicada' : ' ya registrada') + '\n',
    );
} catch {
  process.stderr.write(
    'No se pudieron ejecutar las migraciones de Waiting Room.\n',
  );
  process.exitCode = 1;
} finally {
  await connection?.close();
}
