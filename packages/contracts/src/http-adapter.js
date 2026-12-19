import { randomUUID } from 'node:crypto';
import { Buffer } from 'node:buffer';
import { METHODS } from 'node:http';
import { hrtime } from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';
import { TextDecoder } from 'node:util';
import express from 'express';
import pino from 'pino';
import { budgetHeader, createBudget, limits } from './budget.js';
import { readHeader } from './service-auth.js';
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
  ['entity.verify.failed', 'MALFORMED_JSON'],
  ['entity.too.large', 'BODY_TOO_LARGE'],
  ['charset.unsupported', 'UNSUPPORTED_BODY'],
  ['encoding.unsupported', 'UNSUPPORTED_BODY'],
  ['request.aborted', 'INVALID_INPUT'],
  ['request.size.invalid', 'INVALID_INPUT'],
]);

const utf8 = new TextDecoder('utf-8', { fatal: true });
const jsonParser = express.json({
  limit: bodyLimitBytes,
  inflate: false,
  // eslint-disable-next-line no-unused-vars -- El parser entrega los bytes como tercer argumento.
  verify: (_request, _response, bytes) => {
    utf8.decode(bytes);
  },
});

function parseJson(request, response, next) {
  const contentType = readHeader(request, 'content-type');
  if (
    !contentType ||
    !/^application\/json(?:\s*;\s*charset\s*=\s*(?:"utf-8"|utf-8))?$/i.test(
      contentType,
    )
  )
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

function prepare(status, body, trace, document) {
  const content = document ? body : JSON.stringify(body);
  if (content === undefined)
    throw new TypeError('La respuesta debe ser serializable como JSON.');
  const payload = Buffer.from(content);
  return {
    status,
    payload,
    headers: {
      'content-type':
        document?.contentType ?? 'application/json; charset=utf-8',
      'content-length': payload.length,
      ...outgoingTraceHeaders(trace),
      ...document?.headers,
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
    response.writeHead(
      status,
      state.privateResponse
        ? {
            ...headers,
            'cache-control': 'private, no-store',
            ...(status === 503 ? { 'retry-after': '1' } : {}),
          }
        : headers,
    );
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
        state.privateResponse = route.privateResponse === true;
        if (
          route.budget &&
          (!request.url.startsWith('/') ||
            request.url.startsWith('//') ||
            request.url.split('?')[0].includes('%'))
        )
          throw new HttpError('NOT_FOUND');
        if (route.authenticateService) {
          const serviceCaller = route.authenticateService(request);
          state.trace = makeTrace(request, true);
          serviceCaller.authorize(route.name);
        }
        if (route.budget || route.authenticateService) {
          const total = route.serviceBudgetMs ?? limits.total;
          const raw = route.authenticateService
            ? readHeader(request, budgetHeader)
            : undefined;
          if (
            route.authenticateService &&
            request.headersDistinct[budgetHeader] &&
            (!raw || !/^[1-9][0-9]{0,4}$/.test(raw) || Number(raw) > total)
          )
            throw new HttpError('INVALID_INPUT');
          state.budget = createBudget(
            clock,
            state.started,
            raw ? Number(raw) : total,
          );
          state.budget.require();
        }
        if (route.budget) {
          const timer = setTimeout(
            () => {
              if (!state.logged)
                next(
                  new HttpError(
                    state.effectPossible
                      ? 'RESULT_UNKNOWN'
                      : 'DEPENDENCY_UNAVAILABLE',
                  ),
                );
            },
            state.budget.require(route.serviceBudgetMs ?? limits.total),
          );
          response.once('finish', () => clearTimeout(timer));
          response.once('close', () => clearTimeout(timer));
        }
        state.principal = await route.authenticate?.(
          request,
          state.trace,
          state.budget,
        );
        await route.authorize?.(
          state.principal,
          request,
          state.trace,
          state.budget,
        );
        state.budget?.require();
        if (state.logged) return;
        next();
      },
    ];
    if (route.input?.body) middleware.push(parseJson);
    middleware.push(async (request, response) => {
      const state = response.locals.http;
      const input = validateInput(request, route.input);
      state.budget?.require();
      if (state.logged) return;
      if (route.stream) {
        const controller = new globalThis.AbortController();
        response.once('close', () => controller.abort());
        const stream = await route.stream(
          input,
          state.trace,
          state.principal,
          state.budget,
          controller.signal,
        );
        if (state.logged || response.destroyed) {
          await stream.close();
          return;
        }
        const accepted = clock();
        const common = {
          service,
          method: 'GET',
          route: state.route,
          ...state.trace,
        };
        state.logged = true;
        logger.info(
          {
            ...common,
            status: 200,
            outcome: 'success',
            durationMs: Number(accepted - state.started) / 1e6,
          },
          'sse.open',
        );
        let reason = 'TRANSPORT';
        try {
          response.writeHead(200, {
            ...outgoingTraceHeaders(state.trace),
            'content-type': 'text/event-stream; charset=utf-8',
            'cache-control': 'private, no-store',
            'x-accel-buffering': 'no',
          });
          response.flushHeaders();
          reason =
            (await stream.run(response, controller.signal)) ?? 'COMPLETED';
        } catch (error) {
          reason =
            error.code === 'SLOW_READER'
              ? 'SLOW_READER'
              : controller.signal.aborted
                ? 'CLIENT_CLOSED'
                : 'TRANSPORT';
        } finally {
          await stream.close().catch(() => {});
          if (!response.destroyed && !response.writableEnded) response.end();
          logger.info(
            { ...common, reason, durationMs: Number(clock() - accepted) / 1e6 },
            'sse.close',
          );
        }
        return;
      }
      const { status, body } = await route.handle(
        input,
        state.trace,
        state.principal,
        state.budget,
        () => {
          state.effectPossible = true;
        },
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
      const prepared = prepare(status, body, state.trace, route.document);
      if (route.locationFor)
        prepared.headers.location = route.locationFor(body);
      send(request, response, prepared);
    });
    app[method](route.path, ...middleware);
  }

  app.use(() => {
    throw new HttpError('NOT_FOUND');
  });

  // Express identifica el middleware de errores por sus cuatro parámetros.
  // eslint-disable-next-line no-unused-vars
  app.use((error, request, response, _next) => {
    if (response.locals.http.logged) return;
    if (response.headersSent) return response.destroy();
    let code = 'INTERNAL_ERROR';
    if (error instanceof HttpError) code = error.code;
    else if (error instanceof URIError && error.status === 400)
      code = 'INVALID_INPUT';
    const [status, message, classification] = errorDefinitions[code];
    const { trace } = response.locals.http;
    const prepared = prepare(
      status,
      { code, message, requestId: trace.requestId },
      trace,
    );
    if (['QUEUE_FULL', 'WORK_BACKPRESSURE', 'SSE_LIMIT'].includes(code))
      prepared.headers['retry-after'] = '3';
    send(request, response, prepared, classification);
  });

  return app;
}
