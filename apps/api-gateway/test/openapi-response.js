import { readFileSync } from 'node:fs';
import { URL } from 'node:url';
import { expect } from 'vitest';
import { z } from 'zod';

const documents = new Map();

export function openApi(name) {
  const url = new URL(
    '../../../packages/contracts/openapi/' + name + '.json',
    import.meta.url,
  );
  return { url, document: load(url) };
}

function load(url) {
  const key = url.href.split('#')[0];
  if (!documents.has(key)) {
    documents.set(key, JSON.parse(readFileSync(new URL(key), 'utf8')));
  }
  return documents.get(key);
}

function resolveSchema(schema, url, document) {
  if (Array.isArray(schema)) {
    return schema.map((part) => resolveSchema(part, url, document));
  }
  if (schema === null || typeof schema !== 'object') return schema;
  if (schema.$ref) {
    const ref = new URL(schema.$ref, url);
    const sameFile = ref.href.split('#')[0] === url.href.split('#')[0];
    const source = sameFile ? document : load(ref);
    const keys = ref.hash.slice(2).split('/');
    const value = keys.reduce(
      (node, key) =>
        node[
          decodeURIComponent(key).replaceAll('~1', '/').replaceAll('~0', '~')
        ],
      source,
    );
    return resolveSchema(value, ref, source);
  }
  return Object.fromEntries(
    Object.entries(schema).map(([key, value]) => [
      key,
      resolveSchema(value, url, document),
    ]),
  );
}

export function expectOpenApiResponse(
  { url, document },
  { path, method, security, status, code, schema },
  reply,
) {
  const declared = document.paths[path]?.[method.toLowerCase()];
  expect(declared, method + ' ' + path).toBeDefined();
  expect(declared.security).toEqual(security);
  expect(reply.status).toBe(status);
  const response = declared.responses[reply.status];
  expect(response, 'OpenAPI status ' + reply.status).toBeDefined();
  expect(reply.headers['content-type']).toBe('application/json; charset=utf-8');
  const content = response.content['application/json'];
  const openApiSchema = z.fromJSONSchema(
    resolveSchema(content.schema, url, document),
  );
  expect(openApiSchema.safeParse(reply.body).success, 'esquema OpenAPI').toBe(
    true,
  );
  expect(schema.safeParse(reply.body).success, 'esquema Zod').toBe(true);
  for (const name of ['Request', 'Correlation']) {
    const header = resolveSchema(
      response.headers['X-' + name + '-ID'],
      url,
      document,
    );
    const value = reply.headers['x-' + name.toLowerCase() + '-id'];
    expect(z.fromJSONSchema(header.schema).safeParse(value).success).toBe(true);
  }
  if (code) {
    expect(reply.body).toMatchObject({
      code,
      message: content.examples[code].value.message,
      requestId: reply.headers['x-request-id'],
    });
  }
}
