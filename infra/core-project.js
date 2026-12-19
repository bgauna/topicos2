import { generateKeyPairSync, randomBytes, randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseEnv } from 'node:util';
import { catalogPermissions } from '../services/catalog/src/config.js';
import { ticketingPermissions } from '../services/ticketing/src/config.js';
import {
  ticketingMassRoutes,
  waitingRoomPublic,
} from '@ticketera/contracts/mass-sale';
import { waitingPositions } from '@ticketera/contracts/mass-work';
import { queueStream } from '@ticketera/contracts/queue-sse';

const root = fileURLToPath(new URL('../', import.meta.url));
const secret = () => randomBytes(32).toString('base64url');
const credential = (id, token, permissions) => ({ id, token, permissions });
const pilotDirectory = join(tmpdir(), 'ticketera-tls-');

function certificates(variables, recommendations) {
  const folder = mkdtempSync(pilotDirectory);
  const preferred = 'C:/Program Files/Git/usr/bin/openssl.exe';
  const openssl =
    process.env.OPENSSL_BIN ??
    (process.platform === 'win32' && existsSync(preferred)
      ? preferred
      : 'openssl');
  const run = (...args) => {
    const result = spawnSync(openssl, args, {
      cwd: folder,
      windowsHide: true,
      stdio: 'ignore',
    });
    if (result.status !== 0)
      throw new Error('OpenSSL no pudo preparar la identidad TLS del piloto.');
  };
  try {
    run(
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-subj',
      '/CN=Ticketera Core Test CA',
      '-days',
      '2',
      '-keyout',
      'ca.key',
      '-out',
      'ca.pem',
    );
    variables.CORE_CA_FILE = join(folder, 'ca.pem');
    const services = ['identity', 'catalog', 'ticketing', 'waiting-room'];
    if (recommendations) services.push('recommendations');
    for (const service of services) {
      run(
        'req',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-subj',
        '/CN=' + service,
        '-keyout',
        service + '.key',
        '-out',
        service + '.csr',
      );
      writeFileSync(
        join(folder, service + '.ext'),
        'subjectAltName=DNS:' +
          service +
          ',IP:127.0.0.1\nextendedKeyUsage=serverAuth\n',
      );
      run(
        'x509',
        '-req',
        '-in',
        service + '.csr',
        '-CA',
        'ca.pem',
        '-CAkey',
        'ca.key',
        '-CAcreateserial',
        '-days',
        '2',
        '-extfile',
        service + '.ext',
        '-out',
        service + '.pem',
      );
      variables[service.toUpperCase().replaceAll('-', '_') + '_TLS_KEY'] =
        readFileSync(join(folder, service + '.key'), 'utf8');
      variables[service.toUpperCase().replaceAll('-', '_') + '_TLS_CERT'] =
        readFileSync(join(folder, service + '.pem'), 'utf8');
    }
    return folder;
  } catch (error) {
    removeCertificates(folder);
    throw error;
  }
}
function removeCertificates(folder) {
  if (
    folder &&
    resolve(folder).startsWith(resolve(tmpdir()) + sep) &&
    resolve(folder).startsWith(resolve(pilotDirectory))
  )
    rmSync(folder, {
      recursive: true,
      force: true,
      maxRetries: 4,
      retryDelay: 250,
    });
}

export function coreProject(
  project = 'ticketera-core-' + randomUUID().slice(0, 12),
  { recommendations = false, allowActivation = false } = {},
) {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const json = JSON.stringify;
  const gi = secret(),
    gc = secret(),
    gt = secret(),
    ci = secret();
  const ct = secret(),
    ti = secret(),
    tc = secret();
  const gw = secret(),
    wi = secret(),
    wt = secret(),
    tw = secret();
  const massPermissions = ticketingMassRoutes.map(
    ({ permission }) => permission,
  );
  const admin = {
    email: 'admin-' + project + '@example.invalid',
    password: secret(),
  };
  const variables = {
    CORE_JWT_ISSUER: 'ticketera-core',
    CORE_JWT_AUDIENCE: 'ticketera-web',
    CORE_JWT_KID: 'initial',
    CORE_JWT_PUBLIC_KEYS: json({
      initial: keys.publicKey.export({ format: 'pem', type: 'spki' }),
    }),
    IDENTITY_JWT_PRIVATE_KEY: keys.privateKey.export({
      format: 'pem',
      type: 'pkcs8',
    }),
    GATEWAY_IDENTITY_SERVICE_TOKEN: gi,
    GATEWAY_CATALOG_SERVICE_TOKEN: gc,
    GATEWAY_TICKETING_SERVICE_TOKEN: gt,
    GATEWAY_WAITING_ROOM_SERVICE_TOKEN: gw,
    WAITING_ROOM_IDENTITY_SERVICE_TOKEN: wi,
    WAITING_ROOM_TICKETING_SERVICE_TOKEN: wt,
    TICKETING_WAITING_ROOM_SERVICE_TOKEN: tw,
    WAITING_ROOM_MIGRATION_PASSWORD: secret(),
    WAITING_ROOM_RUNTIME_PASSWORD: secret(),
    WAITING_ROOM_ALLOW_ACTIVATION: String(allowActivation),
    WAITING_ROOM_INTERNAL_CLIENTS: json([
      credential(
        'api-gateway',
        gw,
        [...waitingRoomPublic, queueStream].map(({ permission }) => permission),
      ),
      credential('ticketing', tw, [waitingPositions.permission]),
    ]),
    CATALOG_IDENTITY_SERVICE_TOKEN: ci,
    CATALOG_TICKETING_SERVICE_TOKEN: ct,
    TICKETING_IDENTITY_SERVICE_TOKEN: ti,
    TICKETING_CATALOG_SERVICE_TOKEN: tc,
    IDENTITY_INTERNAL_CLIENTS: json([
      credential('api-gateway', gi, [
        'identity:register',
        'identity:login',
        'identity:session',
        'identity:promote',
        'identity:admin:users',
        'identity:admin:user',
        'identity:admin:diagnostics',
      ]),
      credential('catalog', ci, ['identity:authorization:read']),
      credential('ticketing', ti, ['identity:authorization:read']),
      credential('waiting-room', wi, ['identity:authorization:read']),
    ]),
    CATALOG_INTERNAL_CLIENTS: json([
      credential(
        'api-gateway',
        gc,
        catalogPermissions.filter(
          (p) =>
            ![
              'catalog:command:authorize',
              'catalog:inventory:authority',
              'catalog:refund-date:read',
            ].includes(p),
        ),
      ),
      credential('ticketing', tc, [
        'catalog:command:authorize',
        'catalog:inventory:authority',
        'catalog:sale:read',
        'catalog:refund-date:read',
      ]),
    ]),
    TICKETING_INTERNAL_CLIENTS: json([
      credential(
        'api-gateway',
        gt,
        ticketingPermissions.filter(
          (p) =>
            ![
              'ticketing:command:write',
              'ticketing:command:read',
              'ticketing:sale:read',
              'ticketing:refund-date:gate',
              'ticketing:refund-date:fence',
              ...massPermissions,
            ].includes(p),
        ),
      ),
      credential('catalog', ct, [
        'ticketing:command:write',
        'ticketing:command:read',
        'ticketing:sale:read',
        'ticketing:refund-date:gate',
        'ticketing:refund-date:fence',
      ]),
      credential('waiting-room', wt, massPermissions),
    ]),
    IDENTITY_SEED_EMAIL: admin.email,
    IDENTITY_SEED_PASSWORD: admin.password,
  };
  if (recommendations) {
    const gr = secret(),
      ri = secret(),
      rc = secret(),
      rt = secret();
    Object.assign(variables, {
      GATEWAY_RECOMMENDATIONS_SERVICE_TOKEN: gr,
      RECOMMENDATIONS_IDENTITY_SERVICE_TOKEN: ri,
      RECOMMENDATIONS_CATALOG_SERVICE_TOKEN: rc,
      RECOMMENDATIONS_TICKETING_SERVICE_TOKEN: rt,
      RECOMMENDATIONS_INTERNAL_CLIENTS: json([
        credential('api-gateway', gr, [
          'recommendations:preferences:read',
          'recommendations:preferences:write',
          'recommendations:rank:read',
        ]),
      ]),
      CATALOG_EXPORT_PASSWORD: secret(),
      TICKETING_EXPORT_PASSWORD: secret(),
      RECOMMENDATIONS_MIGRATION_PASSWORD: secret(),
      RECOMMENDATIONS_RUNTIME_PASSWORD: secret(),
      RECOMMENDATIONS_RANK_PASSWORD: secret(),
      RECOMMENDATIONS_NATS_PASSWORD: secret(),
      RECOMMENDATIONS_REDIS_PASSWORD: secret(),
    });
    for (const [name, client] of [
      [
        'IDENTITY',
        credential('recommendations', ri, ['identity:authorization:read']),
      ],
      [
        'CATALOG',
        credential('recommendations', rc, ['catalog:recommendations:snapshot']),
      ],
      [
        'TICKETING',
        credential('recommendations', rt, [
          'ticketing:recommendations:snapshot',
        ]),
      ],
    ]) {
      const key = name + '_INTERNAL_CLIENTS';
      variables[key] = json([...JSON.parse(variables[key]), client]);
    }
  }
  const dockerSecrets = {};
  let tls;
  function run(bin, args, timeout = 180_000) {
    const result = spawnSync(bin, args, {
      cwd: root,
      encoding: 'utf8',
      timeout,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...dockerSecrets, ...variables },
    });
    if (result.status !== 0) {
      const redact = (value) =>
        [...Object.values(dockerSecrets), ...Object.values(variables)].reduce(
          (safe, secret) =>
            secret ? safe.replaceAll(secret, '[redactado]') : safe,
          value,
        );
      throw new Error(
        bin +
          ' ' +
          args.at(-1) +
          ' falló: ' +
          (result.error?.code ?? result.status) +
          '\n' +
          redact((result.stderr ?? '').slice(-8000)),
      );
    }
    return result.stdout.trim();
  }
  const infra = (command) =>
    run(process.execPath, ['infra/cli.js', command, project]);
  const compose = (...args) =>
    run(
      'docker',
      [
        'compose',
        '--project-name',
        project,
        '--env-file',
        'infra/.env.' + project,
        '-f',
        'infra/compose.yaml',
        '-f',
        'infra/core.compose.yaml',
        ...(recommendations
          ? ['-f', 'infra/recommendations.compose.yaml']
          : []),
        ...args,
      ],
      340_000,
    );
  function inspect(name) {
    const id = compose('ps', '-q', name);
    if (!id) throw new Error('Servicio ausente: ' + name);
    const format =
      '{{.Id}}|{{.Image}}|{{.State.StartedAt}}|{{index .Config.Labels "org.opencontainers.image.version"}}';
    const [container, image, started, version] = run('docker', [
      'inspect',
      '--format',
      format,
      id,
    ]).split('|');
    return { container, image, started, version };
  }
  function start({ beforeServices } = {}) {
    tls = certificates(variables, recommendations);
    infra('init');
    Object.assign(
      dockerSecrets,
      parseEnv(
        readFileSync(new URL('.env.' + project, import.meta.url), 'utf8'),
      ),
    );
    infra('up');
    infra('bootstrap');
    infra('migrate');
    infra('provision-stream');
    const services = [
      'identity',
      'catalog',
      'ticketing',
      'gateway',
      'web',
      'waiting-room',
    ];
    if (recommendations) services.push('recommendations');
    compose('build', ...services);
    for (const owner of ['identity', 'catalog', 'ticketing', 'waiting-room']) {
      const prefix = owner.toUpperCase().replaceAll('-', '_');
      const password = prefix + '_MIGRATION_PASSWORD';
      compose(
        'run',
        '--rm',
        '--no-deps',
        '-e',
        password,
        owner,
        'node',
        'services/' + owner + '/scripts/migrate.js',
      );
    }
    compose(
      'run',
      '--rm',
      '--no-deps',
      '-e',
      'IDENTITY_SEED_EMAIL',
      '-e',
      'IDENTITY_SEED_PASSWORD',
      'identity',
      'node',
      'services/identity/scripts/seed.js',
    );
    if (recommendations) {
      for (const owner of ['catalog', 'ticketing']) {
        compose(
          'run',
          '--rm',
          '--no-deps',
          '-e',
          'POSTGRES_HOST=postgres',
          '-e',
          'POSTGRES_PASSWORD',
          '-e',
          owner.toUpperCase() + '_EXPORT_PASSWORD',
          owner,
          'node',
          'packages/owner-snapshot/src/setup.js',
          owner,
        );
      }
      compose(
        'run',
        '--rm',
        '--no-deps',
        '-e',
        'POSTGRES_PASSWORD',
        '-e',
        'RECOMMENDATIONS_MIGRATION_PASSWORD',
        'recommendations',
        'node',
        'services/recommendations/scripts/provision.js',
      );
      compose(
        'run',
        '--rm',
        '--no-deps',
        '-e',
        'RECOMMENDATIONS_MIGRATION_PASSWORD',
        'recommendations',
        'node',
        'services/recommendations/scripts/migrate.js',
      );
      compose(
        'up',
        '-d',
        '--wait',
        '--wait-timeout',
        '90',
        'nats',
        'recommendations-redis',
      );
      compose(
        'run',
        '--rm',
        '--no-deps',
        'nats-cli',
        'consumer',
        'add',
        'CORE_EVENTS',
        '--config',
        '/opt/core/nats/recommendations-consumer.json',
      );
    }
    beforeServices?.();
    compose('up', '-d', '--wait', '--wait-timeout', '90', ...services);
  }
  const origin = (name, port) => {
    const bound = compose('port', name, String(port));
    if (!/^127\.0\.0\.1:\d+$/.test(bound))
      throw new Error('Puerto inesperado de ' + name);
    return 'http://' + bound;
  };
  const sql = (db, text) =>
    compose(
      'exec',
      '-T',
      'postgres',
      'psql',
      '-X',
      '-U',
      'core_admin',
      '-d',
      db,
      '-At',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      text,
    );
  function rebuildService(owner, version) {
    variables[owner.toUpperCase().replaceAll('-', '_') + '_RELEASE'] = version;
    compose('build', owner);
    compose('up', '-d', '--no-deps', '--wait', '--wait-timeout', '60', owner);
  }
  return {
    project,
    start,
    admin,
    compose,
    inspect,
    origin,
    sql,
    stop() {
      try {
        if (Object.keys(dockerSecrets).length) compose('stop');
      } finally {
        removeCertificates(tls);
      }
    },
    rebuildCatalog(version) {
      rebuildService('catalog', version);
    },
    rebuildWaitingRoom(version) {
      rebuildService('waiting-room', version);
    },
  };
}
