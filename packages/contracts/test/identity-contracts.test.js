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
import {
  httpErrorSchema,
  internalHttpErrorSchema,
} from '../src/http-contract.js';
import {
  authorizationSchema,
  credentialsSchema,
  identityPaths,
  loginSchema,
  promotionInputSchema,
  registrationSchema,
} from '../src/identity-contract.js';

const document = JSON.parse(
  readFileSync(new URL('../openapi/identity.json', import.meta.url), 'utf8'),
);
const formats = {
  Credentials: credentialsSchema,
  Promotion: promotionInputSchema,
  Registration: registrationSchema,
  Login: loginSchema,
  Authorization: authorizationSchema,
};
const mappings = [
  [identityPaths.register, 'post', 201, 'Registration'],
  [identityPaths.login, 'post', 200, 'Login'],
  [identityPaths.promote.replace(':id', '{id}'), 'patch', 200, 'Authorization'],
  [
    identityPaths.authorization.replace(':id', '{id}'),
    'get',
    200,
    'Authorization',
  ],
];

describe('OpenAPI de Identity', () => {
  it('expone solo las operaciones de Identity y protege los contratos internos y de Admin', () => {
    const adminReads = [
      '/api/v1/admin/users',
      '/api/v1/admin/users/{id}',
      '/internal/v1/admin/diagnostics',
      '/api/v1/auth/session',
    ];
    expect(Object.keys(document.paths)).toEqual([
      ...mappings.map(([path]) => path),
      ...adminReads,
    ]);
    for (const path of adminReads)
      expect(document.paths[path].get.security).toEqual([
        { UserJwt: [], ServiceId: [], ServiceToken: [] },
      ]);
    expect(document.paths[mappings[2][0]].patch.security).toEqual([
      { UserJwt: [], ServiceId: [], ServiceToken: [] },
    ]);
    expect(document.paths[mappings[3][0]].get.security).toEqual([
      { ServiceId: [], ServiceToken: [] },
    ]);
  });

  it('mantiene los esquemas Zod y admite los ejemplos documentados', () => {
    for (const [name, definition] of Object.entries(formats)) {
      const expected = z.toJSONSchema(definition);
      delete expected.$schema;
      if (name === 'Credentials') expected.properties.password.writeOnly = true;
      expect(document.components.schemas[name]).toEqual(expected);
    }
    for (const [path, method, status, name] of mappings) {
      const content =
        document.paths[path][method].responses[status].content[
          'application/json'
        ];
      expect(content.schema.$ref).toBe('#/components/schemas/' + name);
      expect(
        formats[name].safeParse(content.examples.sample.value).success,
      ).toBe(true);
    }
  });

  it('declara el rechazo de servicio sin incorporarlo al esquema público de error', () => {
    const service = z.fromJSONSchema(
      document.components.schemas.ServiceForbidden,
    );
    const common = z.fromJSONSchema(document.components.schemas.Error);
    for (const [path, method] of mappings) {
      const content =
        document.paths[path][method].responses['403'].content[
          'application/json'
        ];
      const example = content.examples.SERVICE_FORBIDDEN.value;
      expect(service.safeParse(example).success).toBe(true);
      expect(internalHttpErrorSchema.safeParse(example).success).toBe(true);
      expect(common.safeParse(example).success).toBe(false);
      expect(httpErrorSchema.safeParse(example).success).toBe(false);
      expect(Object.hasOwn(content.examples, 'FORBIDDEN')).toBe(
        method === 'patch',
      );
    }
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
        delete draft.components.schemas.Promotion;
      },
    ],
    [
      'no-invalid-media-type-examples',
      (draft) => {
        draft.paths[identityPaths.register].post.responses[201].content[
          'application/json'
        ].examples.sample.value.role = 'ADMIN';
      },
    ],
  ])(
    'Redocly rechaza una violación de %s',
    (rule, alter) => {
      const draft = JSON.parse(JSON.stringify(document));
      alter(draft);
      const require = createRequire(import.meta.url);
      const manifest = require.resolve('@redocly/cli/package.json');
      const cli = join(dirname(manifest), require(manifest).bin.redocly);
      const rules = fileURLToPath(
        new URL('../openapi/redocly.yaml', import.meta.url),
      );
      const dir = mkdtempSync(join(tmpdir(), 'ticketera-identity-openapi-'));
      const path = join(dir, 'negative.json');
      try {
        writeFileSync(path, JSON.stringify(draft));
        const result = spawnSync(
          execPath,
          [cli, 'lint', path, '--config', rules],
          { encoding: 'utf8', timeout: 15000 },
        );
        expect(result.error).toBeUndefined();
        expect(result.status).toBe(1);
        expect(result.stderr + result.stdout).toContain(rule);
      } finally {
        unlinkSync(path);
        rmdirSync(dir);
      }
    },
    20000,
  );
});
