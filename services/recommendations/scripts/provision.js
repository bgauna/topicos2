import process from 'node:process';
import { provisionRecommendations } from '../src/provision.js';
import { databaseSettings } from '../src/config.js';

try {
  const migrator = databaseSettings(false);
  const runtime = databaseSettings(true);
  const password = process.env.POSTGRES_PASSWORD;
  if (!password) throw new Error('Falta la credencial de provisión.');
  await provisionRecommendations(
    {
      host: migrator.host,
      port: migrator.port,
      user: process.env.POSTGRES_USER ?? 'core_admin',
      password,
    },
    [
      migrator.password,
      runtime.password,
      process.env.RECOMMENDATIONS_RANK_PASSWORD,
    ],
  );
  process.stdout.write('Base propietaria de Recommendations disponible.\n');
} catch {
  process.stderr.write(
    'No se pudo provisionar Recommendations. Compruebe credenciales y propiedad.\n',
  );
  process.exitCode = 1;
}
