import { URL } from 'node:url';
import { migrateVersions } from '@ticketera/contracts/postgres-migrations';

export const migrateWaitingRoom = (connection) =>
  migrateVersions(connection, [
    [
      '001-queue.sql',
      new URL('../business-migrations/001-queue.sql', import.meta.url),
    ],
  ]);
