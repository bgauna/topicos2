import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { URL } from 'node:url';
import swaggerUi from 'swagger-ui-dist';
import { emptyQuerySchema } from '@ticketera/contracts/http-contract';

const spec = (name) =>
  readFileSync(
    new URL('../../../packages/contracts/openapi/' + name, import.meta.url),
  );
const gatewaySpec = spec('gateway.json');
function schemas(name) {
  const source = JSON.parse(spec(name)).components.schemas;
  const selected = {};
  const add = (key) => {
    if (Object.hasOwn(selected, key)) return;
    if (!Object.hasOwn(source, key))
      throw new Error('Referencia OpenAPI ausente.');
    selected[key] = source[key];
    for (const match of JSON.stringify(source[key]).matchAll(
      /"\$ref":"#\/components\/schemas\/([\w-]+)"/g,
    ))
      add(match[1]);
  };
  const prefix = './' + name + '#/components/schemas/';
  for (const [, ref] of gatewaySpec
    .toString('utf8')
    .matchAll(/"\$ref"\s*:\s*"([^"]+)"/g)) {
    if (ref.startsWith(prefix)) add(ref.slice(prefix.length));
  }
  return JSON.stringify({ components: { schemas: selected } });
}
const asset = (name) => readFileSync(join(swaggerUi.getAbsoluteFSPath(), name));
const html = `<!doctype html>
<html lang="es"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>API de Ticketera</title>
<link rel="stylesheet" href="/docs/swagger-ui.css">
</head><body><div id="swagger-ui"></div>
<script src="/docs/swagger-ui-bundle.js" defer></script>
<script src="/docs/initialize.js" defer></script>
</body></html>`;
const initialize = `window.SwaggerUIBundle({
  url: '/docs/gateway.json',
  dom_id: '#swagger-ui',
  validatorUrl: null,
  persistAuthorization: false,
  presets: [window.SwaggerUIBundle.presets.apis]
});`;
const headers = {
  'x-content-type-options': 'nosniff',
  'content-security-policy':
    "default-src 'none'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
function route(name, path, contentType, body) {
  return {
    name: 'docs.' + name,
    method: 'GET',
    path,
    input: { query: emptyQuerySchema },
    document: { contentType, headers },
    handle: () => ({ status: 200, body }),
  };
}
export const documentationRoutes = [
  route('ui', '/docs', 'text/html; charset=utf-8', html),
  route('ui.index', '/docs/', 'text/html; charset=utf-8', html),
  route(
    'initializer',
    '/docs/initialize.js',
    'application/javascript; charset=utf-8',
    initialize,
  ),
  route(
    'script',
    '/docs/swagger-ui-bundle.js',
    'application/javascript; charset=utf-8',
    asset('swagger-ui-bundle.js'),
  ),
  route(
    'style',
    '/docs/swagger-ui.css',
    'text/css; charset=utf-8',
    asset('swagger-ui.css'),
  ),
  route(
    'gateway',
    '/docs/gateway.json',
    'application/json; charset=utf-8',
    gatewaySpec,
  ),
  route(
    'identity.schemas',
    '/docs/identity.json',
    'application/json; charset=utf-8',
    schemas('identity.json'),
  ),
  route(
    'catalog.schemas',
    '/docs/catalog.json',
    'application/json; charset=utf-8',
    schemas('catalog.json'),
  ),
  route(
    'recommendations.schemas',
    '/docs/recommendations.json',
    'application/json; charset=utf-8',
    schemas('recommendations.json'),
  ),
  route(
    'liveness',
    '/docs/core-liveness.json',
    'application/json; charset=utf-8',
    spec('core-liveness.json'),
  ),
];
