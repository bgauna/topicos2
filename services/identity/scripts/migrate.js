import process from 'node:process';
import { databaseSettings } from '../src/config.js';
import { openDatabase } from '../src/database.js';
import { migrateIdentity } from '../src/migrations.js';

let connection;
try {
  const args = process.argv.slice(2);
  if (args.length > 1 || (args.length === 1 && args[0] !== '--pilot-only'))
    throw new Error('Argumentos inválidos.');
  connection = openDatabase(databaseSettings('migration'));
  const results = await migrateIdentity(connection, {
    pilotOnly: args.length === 1,
  });
  for (const { name, applied } of results)
    process.stdout.write(
      name + (applied ? ' aplicada' : ' ya registrada') + '\n',
    );
} catch {
  process.stderr.write(
    'No se pudieron ejecutar las migraciones de Identity.\n',
  );
  process.exitCode = 1;
} finally {
  await connection?.close();
}
