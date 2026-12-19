import { URL } from 'node:url';
import { migrateVersions } from '@ticketera/contracts/postgres-migrations';

export const migrateWaitingRoom = (connection) =>
  migrateVersions(connection, [
    [
      '001-queue.sql',
      new URL('../business-migrations/001-queue.sql', import.meta.url),
    ],
    [
      '002-coordination-schedule.sql',
      new URL(
        '../business-migrations/002-coordination-schedule.sql',
        import.meta.url,
      ),
    ],
    [
      '003-sse.sql',
      new URL('../business-migrations/003-sse.sql', import.meta.url),
    ],
  ]);
