import { env } from 'node:process';
import { z } from 'zod';
import { createHttpApp } from './http-adapter.js';
import { emptyQuerySchema, livenessSchema } from './http-contract.js';

export function createLivenessApp(service, options) {
  return createHttpApp({
    ...options,
    service,
    routes: [
      {
        method: 'get',
        path: '/health/live',
        name: 'health.live',
        input: { query: emptyQuerySchema },
        handle: () => ({
          status: 200,
          body: livenessSchema.parse({ status: 'ok' }),
        }),
      },
    ],
  });
}

const portSchema = z
  .string()
  .regex(/^\d{1,5}$/)
  .transform(Number)
  .pipe(z.int().min(1).max(65535));

export function listenLocally(app, defaultPort) {
  const port = portSchema.safeParse(env.PORT ?? String(defaultPort));
  if (!port.success)
    throw new Error('PORT debe ser un número entre 1 y 65535.');
  return app.listen(port.data, '127.0.0.1');
}
