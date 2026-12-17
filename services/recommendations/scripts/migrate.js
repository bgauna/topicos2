import process from 'node:process';
import { databaseSettings } from '../src/config.js';
import { openRecommendationsDatabase } from '../src/database.js';
import { migrateRecommendations } from '../src/migrations.js';

let database;
try {
  database = openRecommendationsDatabase(databaseSettings(false));
  const versions = await migrateRecommendations(database);
  process.stdout.write(JSON.stringify(versions) + '\n');
} catch {
  process.stderr.write(
    'No se pudieron aplicar las migraciones de Recommendations.\n',
  );
  process.exitCode = 1;
} finally {
  await database?.close();
}
