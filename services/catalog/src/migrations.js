import { URL } from 'node:url';
import {
  migrateVersions,
  pilotVersion,
} from '@ticketera/contracts/postgres-migrations';

const catalogVersion = '002-create-catalog.sql';
export function migrateCatalog(connection) {
  return migrateVersions(connection, [
    [pilotVersion, new URL('../migrations/' + pilotVersion, import.meta.url)],
    [
      catalogVersion,
      new URL('../business-migrations/' + catalogVersion, import.meta.url),
    ],
    [
      '003-coordinate-publication.sql',
      new URL(
        '../business-migrations/003-coordinate-publication.sql',
        import.meta.url,
      ),
    ],
    [
      '004-outbox-delivery.sql',
      new URL(
        '../business-migrations/004-outbox-delivery.sql',
        import.meta.url,
      ),
    ],
    [
      '005-refund-date.sql',
      new URL('../business-migrations/005-refund-date.sql', import.meta.url),
    ],
  ]);
}
