import { URL } from 'node:url';
import { migrateVersions } from '@ticketera/contracts/postgres-migrations';

export function migrateRecommendations(connection) {
  return migrateVersions(connection, [
    [
      '001-preferences.sql',
      new URL('../migrations/001-preferences.sql', import.meta.url),
    ],
    [
      '002-projection.sql',
      new URL('../migrations/002-projection.sql', import.meta.url),
    ],
    [
      '003-projection-stream-identity.sql',
      new URL(
        '../migrations/003-projection-stream-identity.sql',
        import.meta.url,
      ),
    ],
  ]);
}
