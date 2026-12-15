import { URL } from 'node:url';
import { migrateVersions } from '@ticketera/contracts/postgres-migrations';

export function migrateRecommendations(connection) {
  return migrateVersions(connection, [
    [
      '001-preferences.sql',
      new URL('../migrations/001-preferences.sql', import.meta.url),
    ],
  ]);
}
