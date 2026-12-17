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
    [
      '004-ranking-admission.sql',
      new URL('../migrations/004-ranking-admission.sql', import.meta.url),
    ],
    [
      '005-cache-invalidations.sql',
      new URL('../migrations/005-cache-invalidations.sql', import.meta.url),
    ],
  ]);
}
