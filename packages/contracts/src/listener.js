import { createServer } from 'node:https';
import { env } from 'node:process';

export function listenService(app, port) {
  const { CORE_BIND_ADDRESS, CORE_TLS_KEY, CORE_TLS_CERT } = env;
  const options = [CORE_TLS_KEY, CORE_TLS_CERT];
  if (options.some(Boolean) && !options.every(Boolean))
    throw new Error('Identidad TLS incompleta.');
  const listener = CORE_TLS_KEY
    ? createServer({ key: CORE_TLS_KEY, cert: CORE_TLS_CERT }, app)
    : app;
  return listener.listen(port, CORE_BIND_ADDRESS ?? '127.0.0.1');
}
