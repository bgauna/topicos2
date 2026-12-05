import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { METHODS } from 'node:http';
import { hrtime } from 'node:process';
import express from 'express';
import pino from 'pino';
import {
  errorDefinitions,
  httpServices,
  traceHeaders,
  traceIdSchema,
} from './http-contract.js';

const httpMethods = new Set(METHODS);
const bodyLimitBytes = 16 * 1024;

export class HttpError extends Error {
  constructor(code) {
    if (!Object.hasOwn(errorDefinitions, code))
      throw new TypeError('Código HTTP desconocido.');
    super(errorDefinitions[code][1]);
    Object.defineProperty(this, 'code', { value: code });
  }
}

export function outgoingTraceHeaders({ requestId, correlationId }) {
  return {
    [traceHeaders.requestId]: traceIdSchema.parse(requestId),
    [traceHeaders.correlationId]: traceIdSchema.parse(correlationId),
  };
}

function readId(request, name) {
  const values = request.headersDistinct[name];
  if (values?.length !== 1) return undefined;
  const id = traceIdSchema.safeParse(values[0]);
  return id.success ? id.data.toLowerCase() : undefined;
}

function makeTrace(request, trustIncomingTrace) {
  const requestId =
    (trustIncomingTrace
      ? readId(request, traceHeaders.requestId)
      : undefined) ?? randomUUID();
  const correlationId =
    (trustIncomingTrace
      ? readId(request, traceHeaders.correlationId)
      : undefined) ?? requestId;
  return Object.freeze({ requestId, correlationId });
}

function makeLogger(destination) {
  return pino(
    {
      base: null,
      redact: {
        paths: [
          'authorization',
          'cookie',
          'cookies',
          'jwt',
          'token',
          'password',
          'credentials',
          'idempotencyKey',
          'payment',
          'headers',
          'body',
          'query',
          'req',
          'res',
          'err',
        ],
        remove: true,
      },
    },
    destination,
  );
}

const parsingErrors = new Map([
  ['entity.parse.failed', 'MALFORMED_JSON'],
  ['entity.too.large', 'BODY_TOO_LARGE'],
  ['charset.unsupported', 'UNSUPPORTED_BODY'],
  ['encoding.unsupported', 'UNSUPPORTED_BODY'],
  ['request.aborted', 'INVALID_INPUT'],
  ['request.size.invalid', 'INVALID_INPUT'],
]);

const jsonParser = express.json({ limit: bodyLimitBytes, inflate: false });

function parseJson(request, response, next) {
  if (!request.is('application/json'))
    return next(new HttpError('UNSUPPORTED_BODY'));
  jsonParser(request, response, (error) => {
    next(
      error && new HttpError(parsingErrors.get(error.type) ?? 'INTERNAL_ERROR'),
    );
  });
}

function validateInput(request, schemas = {}) {
  const input = {};
  for (const [part, schema] of Object.entries(schemas)) {
    const raw =
      part === 'headers'
        ? Object.fromEntries(
            schema.keys.map((name) => {
              const values = request.headersDistinct[name];
              return [name, values?.length > 1 ? values : values?.[0]];
            }),
          )
        : request[part];
    const result = (part === 'headers' ? schema.schema : schema).safeParse(raw);
    if (!result.success) throw new HttpError('INVALID_INPUT');
    input[part] = result.data;
  }
  return input;
}

function prepare(status, body, trace) {
  const json = JSON.stringify(body);
  if (json === undefined)
    throw new TypeError('La respuesta debe ser serializable como JSON.');
  const payload = Buffer.from(json);
  return {
    status,
    payload,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'content-length': payload.length,
      ...outgoingTraceHeaders(trace),
    },
  };
}

export function createHttpApp({
  service,
  routes,
  destination,
  clock = hrtime.bigint,
  trustIncomingTrace = false,
}) {
  if (!httpServices.includes(service))
    throw new TypeError('Servicio HTTP desconocido.');
  const app = express();
  app.disable('x-powered-by');
  app.enable('case sensitive routing');
  app.enable('strict routing');
  const logger = makeLogger(destination);

  app.use((request, response, next) => {
    const started = clock();
    const trace = makeTrace(request, trustIncomingTrace);
    response.locals.http = {
      started,
      trace,
      route: 'unmatched',
      logged: false,
    };
    next();
  });

  function send(request, response, prepared, classification = null) {
    const state = response.locals.http;
    if (state.logged) return;
    const { status, headers, payload } = prepared;
    const record = {
      service,
      method: httpMethods.has(request.method) ? request.method : 'OTHER',
      route: state.route,
      status,
      outcome: classification === null ? 'success' : 'error',
      durationMs: Number(clock() - state.started) / 1e6,
      errorClass: classification,
      ...state.trace,
    };
    state.logged = true;
    if (status >= 500) logger.error(record, 'http_request');
    else logger.info(record, 'http_request');
    response.writeHead(status, headers);
    response.end(request.method === 'HEAD' ? undefined : payload);
  }

  for (const route of routes) {
    const method = route.method.toLowerCase();
    if (
      !httpMethods.has(method.toUpperCase()) ||
      !/^[a-z][a-z0-9_.-]{0,62}$/.test(route.name)
    ) {
      throw new TypeError('Método o nombre de ruta inválido.');
    }
    const middleware = [
      async (request, response, next) => {
        const state = response.locals.http;
        state.route = route.name;
        state.principal = await route.authenticate?.(request, state.trace);
        await route.authorize?.(state.principal, request, state.trace);
        next();
      },
    ];
    if (route.input?.body) middleware.push(parseJson);
    middleware.push(async (request, response) => {
      const state = response.locals.http;
      const input = validateInput(request, route.input);
      const { status, body } = await route.handle(
        input,
        state.trace,
        state.principal,
      );
      if (
        !Number.isInteger(status) ||
        status < 200 ||
        status > 299 ||
        status === 204 ||
        status === 205
      ) {
        throw new TypeError('Estado de respuesta JSON inválido.');
      }
      send(request, response, prepare(status, body, state.trace));
    });
    app[method](route.path, ...middleware);
  }

  app.use(() => {
    throw new HttpError('NOT_FOUND');
  });

  // Express identifica el middleware de errores por sus cuatro parámetros.
  // eslint-disable-next-line no-unused-vars
  app.use((error, request, response, _next) => {
    if (response.headersSent || response.locals.http.logged)
      return response.destroy();
    let code = 'INTERNAL_ERROR';
    if (error instanceof HttpError) code = error.code;
    else if (error instanceof URIError && error.status === 400)
      code = 'INVALID_INPUT';
    const [status, message, classification] = errorDefinitions[code];
    const { trace } = response.locals.http;
    send(
      request,
      response,
      prepare(status, { code, message, requestId: trace.requestId }, trace),
      classification,
    );
  });

  return app;
}
