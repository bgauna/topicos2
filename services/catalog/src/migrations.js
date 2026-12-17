import { URL } from 'node:url';
import {
  migrateVersions,
  pilotVersion,
} from '@ticketera/contracts/postgres-migrations';

const catalogVersion = '002-create-catalog.sql';
export const catalogVersions = [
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
    new URL('../business-migrations/004-outbox-delivery.sql', import.meta.url),
  ],
  [
    '005-refund-date.sql',
    new URL('../business-migrations/005-refund-date.sql', import.meta.url),
  ],
  [
    '006-event-search.sql',
    new URL('../business-migrations/006-event-search.sql', import.meta.url),
  ],
];

export function migrateCatalog(connection) {
  return migrateVersions(connection, catalogVersions);
}
