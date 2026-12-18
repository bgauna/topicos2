import { Buffer } from 'node:buffer';
import { randomInt, randomUUID } from 'node:crypto';
import { request as httpRequest } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { clearTimeout, setTimeout } from 'node:timers';
import { setTimeout as delay } from 'node:timers/promises';
import { URL } from 'node:url';
import { TextDecoder } from 'node:util';
import { HttpError, outgoingTraceHeaders } from './http-adapter.js';
import { errorDefinitions, internalHttpErrorSchema } from './http-contract.js';
import { budgetHeader, limits } from './budget.js';
import { serviceCredentialHeaders } from './service-auth.js';

const maxResponse = 16 * 1024;
const utf8 = new TextDecoder('utf-8', { fatal: true });

export function internalOrigin(value) {
  const origin = new URL(value);
  const local = ['127.0.0.1', '[::1]', 'localhost'].includes(origin.hostname);
  if (
    (!local && origin.protocol !== 'https:') ||
    !['http:', 'https:'].includes(origin.protocol) ||
    origin.username ||
    origin.password ||
    origin.pathname !== '/' ||
    origin.search ||
    origin.hash
  )
    throw new Error('Origen interno inválido.');
  return origin;
}

class TransportFailure extends Error {
  constructor(phase, uncertain) {
    super(phase);
    this.uncertain = uncertain;
  }
}

function exchange(
  origin,
  path,
  method,
  headers,
  payload,
  budget,
  onSend,
  query,
  responseLimits,
) {
  const url = new URL(path, origin);
  if (
    url.origin !== origin.origin ||
    url.pathname !== path ||
    url.search ||
    url.hash
  )
    throw new Error('Ruta interna inválida.');
  for (const [name, value] of Object.entries(query ?? {})) {
    if (value !== undefined) url.searchParams.set(name, value);
  }
  const send = origin.protocol === 'https:' ? httpsRequest : httpRequest;

  return new Promise((resolve, reject) => {
    const connect = budget.require(limits.connect);
    let timer;
    let phase = 'connect';
    let sent = false;
    const request = send(url, { method, headers, agent: false }, (response) => {
      phase = 'body';
      const chunks = [];
      let length = 0;
      response.on('data', (chunk) => {
        length += chunk.length;
        if (length > (responseLimits?.bytes ?? maxResponse)) {
          reject(new TransportFailure('contract', sent));
          request.destroy();
          return;
        }
        chunks.push(chunk);
      });
      response.once('error', () => reject(new TransportFailure(phase, sent)));
      response.once('end', () => {
        clearTimeout(timer);
        resolve({
          status: response.statusCode,
          headers: response.headersDistinct,
          payload: Buffer.concat(chunks),
        });
      });
    });
    const timeout = () => request.destroy(new TransportFailure(phase, sent));
    timer = setTimeout(timeout, connect);
    request.once('socket', (socket) => {
      const event = origin.protocol === 'https:' ? 'secureConnect' : 'connect';
      socket.once(event, () => {
        clearTimeout(timer);
        const read = Math.min(
          responseLimits?.read ?? limits.read,
          budget.remaining(),
        );
        if (read < 1) {
          timeout();
          return;
        }
        phase = 'write';
        timer = setTimeout(timeout, read);
        request.setHeader(budgetHeader, String(read));
        sent = true;
        onSend?.();
        request.end(payload, () => {
          if (phase === 'write') phase = 'headers';
        });
      });
    });
    request.once('error', (error) => {
      clearTimeout(timer);
      reject(
        error instanceof TransportFailure
          ? error
          : new TransportFailure(phase, sent),
      );
    });
    request.once('close', () => clearTimeout(timer));
  });
}

function parseReply(response, operation, trace) {
  try {
    const types = response.headers['content-type'];
    if (
      types?.length !== 1 ||
      !/^application\/json(?:;\s*charset=utf-8)?$/i.test(types[0])
    )
      throw new Error();
    const json = JSON.parse(utf8.decode(response.payload));
    const requestIds = response.headers['x-request-id'];
    const correlationIds = response.headers['x-correlation-id'];
    if (requestIds?.length !== 1 || correlationIds?.length !== 1)
      throw new Error();
    if (
      requestIds[0] !== trace.requestId ||
      correlationIds[0] !== trace.correlationId
    ) {
      const rejection = internalHttpErrorSchema.parse(json);
      // El receptor aún no confía en la traza si falla la credencial de servicio.
      if (
        response.status === 401 &&
        rejection.code === 'UNAUTHENTICATED' &&
        rejection.message === errorDefinitions.UNAUTHENTICATED[1] &&
        requestIds[0] === rejection.requestId &&
        correlationIds[0] === rejection.requestId
      )
        return new HttpError('DEPENDENCY_UNAVAILABLE');
      throw new Error();
    }
    if (
      response.status === operation.status ||
      (operation.statusFor && response.status >= 200 && response.status < 300)
    ) {
      const result = operation.output.parse(json);
      if (
        operation.locationFor &&
        (response.headers.location?.length !== 1 ||
          response.headers.location[0] !== operation.locationFor(result))
      )
        throw new Error();
      if (
        operation.statusFor &&
        response.status !== operation.statusFor(result)
      )
        throw new Error();
      return result;
    }
    const error = internalHttpErrorSchema.parse(json);
    if (
      errorDefinitions[error.code][0] !== response.status ||
      errorDefinitions[error.code][1] !== error.message ||
      error.requestId !== trace.requestId
    )
      throw new Error();
    if (error.code === 'SERVICE_FORBIDDEN')
      return new HttpError('DEPENDENCY_UNAVAILABLE');
    if (!operation.errors.includes(error.code)) throw new Error();
    return new HttpError(error.code);
  } catch {
    throw new TransportFailure('contract', true);
  }
}

export function createInternalClient({
  origin,
  credential,
  exchangeHttp = exchange,
  jitter = () => randomInt(50, 151),
  wait = delay,
}) {
  const target = internalOrigin(origin);
  const identity = serviceCredentialHeaders(credential);
  return async function call(
    operation,
    {
      path,
      query,
      body,
      token,
      correlationId,
      budget,
      retry = true,
      onSend,
      idempotencyKey,
    },
  ) {
    const payload =
      body === undefined ? undefined : Buffer.from(JSON.stringify(body));
    let uncertain = false;
    for (let attempt = 0; ; attempt++) {
      const trace = { requestId: randomUUID(), correlationId };
      const headers = { ...identity, ...outgoingTraceHeaders(trace) };
      if (token) headers.authorization = 'Bearer ' + token;
      if (idempotencyKey !== undefined)
        headers['idempotency-key'] = idempotencyKey;
      if (payload) {
        headers['content-type'] = 'application/json; charset=utf-8';
        headers['content-length'] = payload.length;
      }

      try {
        budget.require();
        const response = await exchangeHttp(
          target,
          path,
          operation.method,
          headers,
          payload,
          budget,
          onSend,
          query,
          operation.responseLimits,
        );
        const result = parseReply(response, operation, trace);
        if (result instanceof HttpError) throw result;
        return result;
      } catch (error) {
        if (!(error instanceof TransportFailure)) {
          if (
            uncertain &&
            error instanceof HttpError &&
            operation.retry !== 'read'
          )
            throw new HttpError('RESULT_UNKNOWN');
          throw error;
        }
        uncertain ||= error.uncertain && operation.retry !== 'read';
        if (
          attempt === 0 &&
          retry &&
          ['read', 'identified'].includes(operation.retry) &&
          error.message !== 'contract'
        ) {
          const pause = jitter();
          if (budget.remaining() > pause + 1) {
            await wait(pause);
            continue;
          }
        }
        throw new HttpError(
          uncertain ? 'RESULT_UNKNOWN' : 'DEPENDENCY_UNAVAILABLE',
        );
      }
    }
  };
}
