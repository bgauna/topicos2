import { URL } from 'node:url';
import {
  migrateVersions,
  pilotVersion,
} from '@ticketera/contracts/postgres-migrations';

const ticketingVersion = '002-create-inventory.sql';
export function migrateTicketing(connection) {
  return migrateVersions(connection, [
    [pilotVersion, new URL('../migrations/' + pilotVersion, import.meta.url)],
    [
      ticketingVersion,
      new URL('../business-migrations/' + ticketingVersion, import.meta.url),
    ],
    [
      '003-coordinate-sale.sql',
      new URL(
        '../business-migrations/003-coordinate-sale.sql',
        import.meta.url,
      ),
    ],
  ]);
}
