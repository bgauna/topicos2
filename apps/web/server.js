import { createServer, request as forward } from 'node:http';
import { readFile } from 'node:fs/promises';
import { extname } from 'node:path';
import { Buffer } from 'node:buffer';
import { randomUUID } from 'node:crypto';
import { setTimeout, clearTimeout } from 'node:timers';
import { URL } from 'node:url';
import process from 'node:process';

const upstream = new URL(
  process.env.CORE_GATEWAY_ORIGIN ?? 'http://127.0.0.1:3000',
);
const files = new URL('./dist/', import.meta.url);
const contentType = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
};
const safeHeaders = {
  'x-content-type-options': 'nosniff',
  'content-security-policy':
    "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  'referrer-policy': 'same-origin',
};
function reply(response, status, type, body, head = false) {
  response.writeHead(status, {
    ...safeHeaders,
    'content-type': type,
    'content-length': Buffer.byteLength(body),
  });
  response.end(head ? undefined : body);
}
function proxy(req, res) {
  const headers = {};
  for (const name of [
    'authorization',
    'content-type',
    'content-length',
    'idempotency-key',
    'accept',
    'last-event-id',
    'x-request-id',
    'x-correlation-id',
  ]) {
    if (req.headers[name] !== undefined) headers[name] = req.headers[name];
  }
  const upstreamRequest = forward(
    upstream,
    {
      method: req.method,
      path: req.url,
      headers,
      timeout: 3500,
      highWaterMark: 16384,
    },
    (upstreamReply) => {
      res.writeHead(upstreamReply.statusCode, {
        ...safeHeaders,
        ...Object.fromEntries(
          Object.entries(upstreamReply.headers).filter(([key]) =>
            [
              'content-type',
              'content-length',
              'x-request-id',
              'x-correlation-id',
              'cache-control',
              'retry-after',
              'x-accel-buffering',
            ].includes(key),
          ),
        ),
      });
      const stream = /^text\/event-stream/i.test(
        upstreamReply.headers['content-type'] ?? '',
      );
      if (stream) {
        upstreamRequest.setTimeout(35000);
        res.flushHeaders();
        let drainTimer;
        upstreamReply.on('data', (chunk) => {
          if (res.writableLength + chunk.length > 16384) {
            upstreamRequest.destroy();
            res.destroy();
            return;
          }
          if (!res.write(chunk)) {
            upstreamReply.pause();
            drainTimer = setTimeout(() => {
              upstreamRequest.destroy();
              res.destroy();
            }, 5000);
            res.once('drain', () => {
              clearTimeout(drainTimer);
              upstreamReply.resume();
            });
          }
        });
        upstreamReply.once('end', () => {
          clearTimeout(drainTimer);
          res.end();
        });
        res.once('close', () => clearTimeout(drainTimer));
      } else upstreamReply.pipe(res);
      upstreamReply.on('error', () => res.destroy());
    },
  );
  upstreamRequest.on('timeout', () =>
    upstreamRequest.destroy(new Error('Gateway sin respuesta.')),
  );
  upstreamRequest.on('error', () => {
    if (res.headersSent) return res.destroy();
    const read = req.method === 'GET' || req.method === 'HEAD';
    reply(
      res,
      read ? 503 : 504,
      'application/json; charset=utf-8',
      JSON.stringify({
        code: read ? 'DEPENDENCY_UNAVAILABLE' : 'RESULT_UNKNOWN',
        message: read
          ? 'La ticketera no está disponible.'
          : 'El resultado requiere confirmación.',
        requestId: randomUUID(),
      }),
    );
  });
  res.on('close', () => {
    if (!res.writableEnded) upstreamRequest.destroy();
  });
  req.on('error', () => upstreamRequest.destroy());
  req.pipe(upstreamRequest);
}
const server = createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  if (path.startsWith('/api/v1/')) return proxy(req, res);
  if (req.method !== 'GET' && req.method !== 'HEAD')
    return reply(res, 405, 'text/plain', 'Método no admitido.');
  const head = req.method === 'HEAD';
  if (path === '/health/live')
    return reply(res, 200, 'application/json', '{"status":"ok"}', head);
  const file = /^\/assets\/[a-zA-Z0-9_.-]+$/.test(path)
    ? path.slice(1)
    : path === '/mockups/' || path === '/mockups'
      ? 'mockups/index.html'
      : /^\/(?:[a-zA-Z0-9-]+\/?)*$/.test(path)
        ? 'index.html'
        : null;
  const type = file && contentType[extname(file)];
  if (!type) return reply(res, 404, 'text/plain', 'No disponible.', head);
  try {
    const body = await readFile(new URL(file, files));
    reply(res, 200, type, body, head);
  } catch {
    reply(res, 404, 'text/plain', 'No disponible.', head);
  }
});
server.listen(
  Number(process.env.PORT ?? 4173),
  process.env.CORE_BIND_ADDRESS ?? '127.0.0.1',
);
