import { spawnSync } from 'node:child_process';
import {
  mkdtempSync,
  readFileSync,
  rmdirSync,
  unlinkSync,
  writeFileSync,
} from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { execPath } from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { createApp as createGateway } from '../../../apps/api-gateway/src/app.js';
import { createApp as createCatalog } from '../../../services/catalog/src/app.js';
import { createApp as createIdentity } from '../../../services/identity/src/app.js';
import { createApp as createTicketing } from '../../../services/ticketing/src/app.js';
import {
  livenessErrorSchema,
  livenessSchema,
  traceIdSchema,
} from '../src/http-contract.js';
import { observeHttp } from './fixtures/http.js';

const contract = JSON.parse(
  readFileSync(
    new URL('../openapi/core-liveness.json', import.meta.url),
    'utf8',
  ),
);
const services = [
  ['api-gateway', createGateway],
  ['catalog', createCatalog],
  ['identity', createIdentity],
  ['ticketing', createTicketing],
];

describe('Contrato OpenAPI de liveness', () => {
  it.each(services)(
    '%s cumple GET y HEAD, éxito y rechazo',
    async (service, createApp) => {
      for (const method of ['get', 'head']) {
        for (const [status, path] of [
          [200, '/health/live'],
          [400, '/health/live?unexpected=value'],
        ]) {
          const { client, events } = observeHttp(createApp);
          const response = await client[method](path).expect(status);
          const declared =
            contract.paths['/health/live'][method].responses[status];
          expect(Object.keys(declared.headers)).toEqual([
            'X-Request-ID',
            'X-Correlation-ID',
          ]);
          const requestId = traceIdSchema.parse(
            response.headers['x-request-id'],
          );
          const correlationId = traceIdSchema.parse(
            response.headers['x-correlation-id'],
          );
          expect(events.map(({ event }) => event)).toEqual([
            'log',
            'headers',
            'end',
          ]);
          expect(events[0].entry).toMatchObject({
            service,
            route: 'health.live',
            status,
            requestId,
            correlationId,
            outcome: status === 200 ? 'success' : 'error',
          });
          expect(events[1].sent).toBe(false);
          if (method === 'get') {
            const schema =
              status === 200 ? livenessSchema : livenessErrorSchema;
            expect(response.headers['content-type']).toBe(
              'application/json; charset=utf-8',
            );
            expect(declared.content['application/json'].schema.$ref).toBe(
              '#/components/schemas/' +
                (status === 200 ? 'Liveness' : 'LivenessError'),
            );
            expect(schema.safeParse(response.body).success).toBe(true);
            if (status === 400) expect(response.body.requestId).toBe(requestId);
          } else {
            expect(declared).not.toHaveProperty('content');
            expect(events[2].body).toBeUndefined();
          }
        }
      }
    },
  );

  it('mantiene las rutas de fixture fuera de las aplicaciones y del contrato', async () => {
    expect(Object.keys(contract.paths)).toEqual(['/health/live']);
    expect(Object.keys(contract.paths['/health/live'])).toEqual([
      'get',
      'head',
    ]);
    for (const [, createApp] of services) {
      const { client } = observeHttp(createApp);
      await client.post('/fixture/17').send({ label: 'sample' }).expect(404);
      await client.get('/readiness').expect(404);
      await client.get('/HEALTH/live').expect(404);
      await client.get('/health/live/').expect(404);
    }
  });

  it('mantiene los esquemas embebidos equivalentes a Zod y acepta los ejemplos publicados', () => {
    for (const [name, schema] of Object.entries({
      Liveness: livenessSchema,
      LivenessError: livenessErrorSchema,
      TraceId: traceIdSchema,
    })) {
      const generated = z.toJSONSchema(schema);
      delete generated.$schema;
      expect(contract.components.schemas[name]).toEqual(generated);
    }
    const { responses } = contract.paths['/health/live'].get;
    expect(
      livenessSchema.safeParse(
        responses[200].content['application/json'].examples.sample.value,
      ).success,
    ).toBe(true);
    expect(
      livenessErrorSchema.safeParse(
        responses[400].content['application/json'].examples.sample.value,
      ).success,
    ).toBe(true);
    expect(livenessSchema.safeParse({ status: 'ready' }).success).toBe(false);
    expect(
      livenessErrorSchema.safeParse({
        code: 'INVALID_INPUT',
        message: 'detalle interno',
        requestId: 'malformado',
      }).success,
    ).toBe(false);
  });

  it.each([
    [
      'struct',
      (draft) => {
        delete draft.info.version;
      },
    ],
    [
      'no-unresolved-refs',
      (draft) => {
        delete draft.components.schemas.Liveness;
      },
    ],
    [
      'no-invalid-media-type-examples',
      (draft) => {
        draft.paths['/health/live'].get.responses[200].content[
          'application/json'
        ].examples.sample.value.status = 'ready';
      },
    ],
  ])(
    'Redocly rechaza el caso negativo de %s',
    (rule, introduceDefect) => {
      const draft = JSON.parse(JSON.stringify(contract));
      introduceDefect(draft);
      const result = validateWithRedocly(draft);
      expect(result.error).toBeUndefined();
      expect(result.status).toBe(1);
      expect(result.stderr + result.stdout).toContain(rule);
    },
    20_000,
  );
});

function validateWithRedocly(document) {
  const require = createRequire(import.meta.url);
  const packagePath = require.resolve('@redocly/cli/package.json');
  const bin = join(dirname(packagePath), require(packagePath).bin.redocly);
  const configPath = fileURLToPath(
    new URL('../openapi/redocly.yaml', import.meta.url),
  );
  const temp = mkdtempSync(join(tmpdir(), 'ticketera-openapi-'));
  const path = join(temp, 'negative.json');
  try {
    writeFileSync(path, JSON.stringify(document));
    return spawnSync(execPath, [bin, 'lint', path, '--config', configPath], {
      encoding: 'utf8',
      timeout: 15_000,
    });
  } finally {
    unlinkSync(path);
    rmdirSync(temp);
  }
}
