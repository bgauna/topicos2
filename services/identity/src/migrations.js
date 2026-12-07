import { URL } from 'node:url';
import {
  migrateVersions,
  pilotVersion,
} from '@ticketera/contracts/postgres-migrations';

export { migrateVersions, pilotVersion };
const pilot = [
  pilotVersion,
  new URL('../migrations/001-create-g02-pilot.sql', import.meta.url),
];
const members = [
  '002-create-identity-users.sql',
  new URL(
    '../business-migrations/002-create-identity-users.sql',
    import.meta.url,
  ),
];

export function migrateIdentity(connection, { pilotOnly = false } = {}) {
  return migrateVersions(connection, pilotOnly ? [pilot] : [pilot, members]);
}
