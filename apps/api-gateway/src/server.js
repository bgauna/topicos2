import process from 'node:process';
import { createApp } from './app.js';
import { gatewaySettings } from './config.js';

function fail() {
  process.stderr.write(
    'Gateway no pudo iniciar. Compruebe la configuración y el puerto.\n',
  );
  process.exitCode = 1;
}

try {
  const config = gatewaySettings();
  createApp({ config })
    .listen(config.port, process.env.CORE_BIND_ADDRESS ?? '127.0.0.1')
    .once('error', fail);
} catch {
  fail();
}
