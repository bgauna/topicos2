import { readFileSync } from 'node:fs';
import process from 'node:process';
import { URL } from 'node:url';
import { ConfigurationError, parseNodeConfig } from '@ticketera/contracts';

try {
  const nodeVersion = readFileSync(
    new URL('../../../.nvmrc', import.meta.url),
    'utf8',
  ).trim();
  const manifestPath = new URL('../../../package.json', import.meta.url);
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'));

  const config = parseNodeConfig({
    nodeVersion,
    manifestVersion: manifest?.engines?.node,
    runtimeVersion: process.versions.node,
  });

  process.stdout.write(`Configuración válida: Node.js ${config.nodeVersion}\n`);
} catch (error) {
  const message =
    error instanceof ConfigurationError
      ? `${error.code}: ${error.message}\n`
      : 'CONFIGURATION_READ_FAILED: No se pudo leer la configuración del proyecto.\n';
  process.stderr.write(message);
  process.exitCode = 1;
}
