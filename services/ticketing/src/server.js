import process from 'node:process';
import { createApp } from './app.js';
import { ticketingSettings } from './config.js';
import { openTicketingDatabase } from './database.js';
import { saleCommands } from './sale-commands.js';
import { ticketingInventory } from './inventory.js';

let connection;
async function fail() {
  await connection?.close();
  process.stderr.write(
    'Ticketing no pudo iniciar. Compruebe la configuración y las migraciones.\n',
  );
  process.exitCode = 1;
}
try {
  const config = ticketingSettings();
  connection = openTicketingDatabase(config.database);
  createApp({
    config,
    inventory: ticketingInventory(connection),
    commands: saleCommands(connection),
  })
    .listen(config.port, '127.0.0.1')
    .once('error', fail);
} catch {
  await fail();
}
