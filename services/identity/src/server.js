import { stderr } from 'node:process';
import process from 'node:process';
import { listenService } from '@ticketera/contracts/listener';
import { createApp } from './app.js';
import { serverSettings } from './config.js';
import { openDatabase } from './database.js';
import { createOperations } from './operations.js';
import { createTokens } from './tokens.js';
import { createUsers } from './users.js';

let connection;
try {
  const config = serverSettings();
  const tokens = createTokens(config.jwt);
  connection = openDatabase(config.database);
  const users = createUsers(connection);
  await users.authenticate();
  const operations = await createOperations(users, tokens);
  const server = listenService(
    createApp({ operations, clients: config.internal }),
    config.port,
  );
  server.once('error', async () => {
    await connection.close();
    stderr.write('Identity no pudo iniciar el listener.\n');
    process.exitCode = 1;
  });
} catch {
  await connection?.close();
  stderr.write(
    'Identity no pudo iniciar. Compruebe la configuración y las migraciones.\n',
  );
  process.exitCode = 1;
}
