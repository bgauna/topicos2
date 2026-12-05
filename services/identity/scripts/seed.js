import process from 'node:process';
import { databaseSettings, seedSettings } from '../src/config.js';
import { openDatabase } from '../src/database.js';
import { seedAdmin } from '../src/operations.js';
import { createUsers } from '../src/users.js';

let connection;
try {
  const config = seedSettings();
  connection = openDatabase(databaseSettings('runtime'));
  const result = await seedAdmin(createUsers(connection), config);
  process.stdout.write(
    result.created
      ? 'Administrador inicial creado.\n'
      : 'Administrador inicial preservado.\n',
  );
} catch {
  process.stderr.write('No se pudo inicializar el Administrador.\n');
  process.exitCode = 1;
} finally {
  await connection?.close();
}
