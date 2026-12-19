import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { once } from 'node:events';
import { setTimeout, clearTimeout } from 'node:timers';
import { internalOrigin } from './internal-http.js';
import { serviceCredentialHeaders } from './service-auth.js';
import { HttpError, outgoingTraceHeaders } from './http-adapter.js';
import { budgetHeader, limits } from './budget.js';
import { errorDefinitions, internalHttpErrorSchema } from './http-contract.js';
import { gatewayInstanceHeader, sseLimits } from './queue-sse.js';

function slow() {
  return Object.assign(new Error('Canal lento.'), { code: 'SLOW_READER' });
}

export async function writeSse(response, frame, signal) {
  if (signal.aborted || response.destroyed || response.writableEnded)
    throw new Error('Canal cerrado.');
  const data = Buffer.isBuffer(frame) ? frame : Buffer.from(frame);
  if (response.writableLength + data.length > sseLimits.bytes) {
    response.destroy();
    throw slow();
  }
  if (response.write(data)) return;
  try {
    await once(response, 'drain', {
      signal: globalThis.AbortSignal.any([
        signal,
        globalThis.AbortSignal.timeout(sseLimits.drainMs),
      ]),
    });
  } catch {
    if (!signal.aborted) {
      response.destroy();
      throw slow();
    }
    throw new Error('Canal cerrado.');
  }
}

export function openInternalSse(
  config,
  { path, token, instance, correlationId, budget, signal, lastEventId },
) {
  const origin = internalOrigin(config.origin);
  if (!/^\/api\/v1\/events\/[a-f0-9-]{36}\/queue\/stream$/i.test(path))
    throw new HttpError('INVALID_INPUT');
  const trace = { requestId: randomUUID(), correlationId };
  const headers = {
    ...serviceCredentialHeaders(config.credential),
    ...outgoingTraceHeaders(trace),
    authorization: 'Bearer ' + token,
    accept: 'text/event-stream',
    [gatewayInstanceHeader]: instance,
    ...(lastEventId ? { 'last-event-id': lastEventId } : {}),
  };
  return new Promise((resolve, reject) => {
    let timer;
    const send = origin.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(
      origin,
      {
        path,
        method: 'GET',
        headers,
        agent: false,
        signal,
        highWaterMark: sseLimits.bytes,
      },
      async (reply) => {
        clearTimeout(timer);
        try {
          const trusted =
            reply.headers['x-request-id'] === trace.requestId &&
            reply.headers['x-correlation-id'] === trace.correlationId;
          if (!trusted) throw new HttpError('DEPENDENCY_UNAVAILABLE');
          if (
            reply.statusCode === 200 &&
            /^text\/event-stream(?:;\s*charset=utf-8)?$/i.test(
              reply.headers['content-type'] ?? '',
            )
          ) {
            resolve(reply);
            return;
          }
          const chunks = [];
          let bytes = 0;
          timer = setTimeout(() => req.destroy(), budget.require());
          for await (const chunk of reply) {
            bytes += chunk.length;
            if (bytes > sseLimits.bytes)
              throw new HttpError('DEPENDENCY_UNAVAILABLE');
            chunks.push(chunk);
          }
          const error = internalHttpErrorSchema.parse(
            JSON.parse(Buffer.concat(chunks).toString('utf8')),
          );
          if (
            errorDefinitions[error.code][0] !== reply.statusCode ||
            errorDefinitions[error.code][1] !== error.message ||
            error.requestId !== trace.requestId ||
            error.code === 'SERVICE_FORBIDDEN'
          )
            throw new HttpError('DEPENDENCY_UNAVAILABLE');
          reject(new HttpError(error.code));
        } catch (error) {
          req.destroy();
          reject(
            error instanceof HttpError
              ? error
              : new HttpError('DEPENDENCY_UNAVAILABLE'),
          );
        } finally {
          clearTimeout(timer);
        }
      },
    );
    timer = setTimeout(() => req.destroy(), budget.require(limits.connect));
    req.once('socket', (socket) => {
      socket.once(
        origin.protocol === 'https:' ? 'secureConnect' : 'connect',
        () => {
          clearTimeout(timer);
          try {
            const remaining = budget.require();
            req.setHeader(budgetHeader, String(remaining));
            timer = setTimeout(() => req.destroy(), remaining);
            req.end();
          } catch {
            req.destroy();
          }
        },
      );
    });
    req.on('error', () => {
      clearTimeout(timer);
      reject(new HttpError('DEPENDENCY_UNAVAILABLE'));
    });
    req.on('close', () => clearTimeout(timer));
  });
}
