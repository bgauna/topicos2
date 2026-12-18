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
    [
      '004-reservation-runtime.sql',
      new URL(
        '../business-migrations/004-reservation-runtime.sql',
        import.meta.url,
      ),
    ],
    [
      '005-purchase-runtime.sql',
      new URL(
        '../business-migrations/005-purchase-runtime.sql',
        import.meta.url,
      ),
    ],
    [
      '006-outbox-delivery.sql',
      new URL(
        '../business-migrations/006-outbox-delivery.sql',
        import.meta.url,
      ),
    ],
    [
      '007-close-sale.sql',
      new URL('../business-migrations/007-close-sale.sql', import.meta.url),
    ],
    [
      '008-refunds.sql',
      new URL('../business-migrations/008-refunds.sql', import.meta.url),
    ],
    [
      '009-mass-admission.sql',
      new URL('../business-migrations/009-mass-admission.sql', import.meta.url),
    ],
    [
      '010-mass-work.sql',
      new URL('../business-migrations/010-mass-work.sql', import.meta.url),
    ],
  ]);
}
