import process from 'node:process';
import { provisionSnapshot } from './provision.js';

const [owner] = process.argv.slice(2);
try {
  const { POSTGRES_HOST, POSTGRES_PORT, POSTGRES_USER, POSTGRES_PASSWORD } =
    process.env;
  if (!POSTGRES_HOST || !POSTGRES_PASSWORD)
    throw new Error('Faltan credenciales de provisión.');
  await provisionSnapshot(
    {
      host: POSTGRES_HOST,
      port: Number(POSTGRES_PORT ?? '5432'),
      user: POSTGRES_USER ?? 'core_admin',
      password: POSTGRES_PASSWORD,
    },
    owner,
    process.env[`${owner?.toUpperCase()}_EXPORT_PASSWORD`] ?? '',
  );
  process.stdout.write('Exportación propietaria provisionada.\n');
} catch {
  process.stderr.write(
    'No se pudo provisionar el rol y almacenamiento de exportación.\n',
  );
  process.exitCode = 1;
}
