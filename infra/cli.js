import { spawnSync } from 'node:child_process';
import { isDeepStrictEqual } from 'node:util';
import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import process from 'node:process';
import { fileURLToPath, URL } from 'node:url';
import { parseEnv } from 'node:util';
import { z } from 'zod';
import {
  checkMigrationRollback,
  checkOwners,
  checkRecovery,
  checkStorage,
} from './verify.js';

const directory = new URL('./', import.meta.url);
const fields = [
  'POSTGRES_PASSWORD',
  'IDENTITY_MIGRATION_PASSWORD',
  'IDENTITY_RUNTIME_PASSWORD',
  'CATALOG_MIGRATION_PASSWORD',
  'CATALOG_RUNTIME_PASSWORD',
  'TICKETING_MIGRATION_PASSWORD',
  'TICKETING_RUNTIME_PASSWORD',
  'NATS_INFRA_PASSWORD',
  'CATALOG_NATS_PASSWORD',
  'TICKETING_NATS_PASSWORD',
  'MASS_WORK_PUBLISHER_PASSWORD',
  'MASS_WORK_CONSUMER_PASSWORD',
  'CORE_INTEGRATION_NATS_PASSWORD',
];

const configuration = z
  .object(
    Object.fromEntries(
      fields.map((key) => [key, z.string().regex(/^[a-f0-9]{48}$/)]),
    ),
  )
  .refine((values) => new Set(Object.values(values)).size === fields.length);
const projectName = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/);

function loadConfiguration(path) {
  let input;
  try {
    input = parseEnv(readFileSync(path, 'utf8'));
  } catch {
    throw new Error(
      'No se pudo leer la configuración local. Ejecutar init para un proyecto nuevo.',
    );
  }
  const result = configuration.safeParse(input);
  if (!result.success) {
    throw new Error(
      'Configuración inválida. Se requieren ' +
        fields.length +
        ' valores hexadecimales distintos de 48 caracteres.',
    );
  }
  return result.data;
}

function init(path) {
  const values = fields.map(
    (key) => key + '=' + randomBytes(24).toString('hex'),
  );
  try {
    writeFileSync(path, values.join('\n') + '\n', { flag: 'wx', mode: 0o600 });
  } catch (error) {
    if (error.code === 'EEXIST') {
      throw new Error(
        'La configuración ya existe. Se conservaron sus valores.',
      );
    }
    throw new Error('No se pudo crear la configuración local.');
  }
  process.stdout.write('Configuración local creada.\n');
}

function dockerClient(project, envFile, values) {
  const composeArgs = [
    'compose',
    '--project-name',
    project,
    '--file',
    fileURLToPath(new URL('compose.yaml', directory)),
    '--env-file',
    fileURLToPath(envFile),
  ];
  const secrets = Object.values(values);
  const redact = (value = '') =>
    secrets.reduce(
      (output, secret) => output.replaceAll(secret, '[redactado]'),
      value,
    );

  function docker(args, { input, allowFailure = false } = {}) {
    const child = spawnSync('docker', args, {
      encoding: 'utf8',
      input,
      env: { ...process.env, ...values },
      timeout: 180_000,
      windowsHide: true,
    });
    const stdout = redact(child.stdout ?? '').trim();
    const stderr = redact(child.stderr ?? '').trim();
    if (child.error) {
      throw new Error(
        'No se pudo ejecutar Docker: ' + (child.error.code ?? 'sin código'),
      );
    }
    if (child.status !== 0 && !allowFailure) {
      throw new Error(
        'Docker devolvió ' + child.status + (stderr ? '\n' + stderr : ''),
      );
    }
    return { stdout, stderr, status: child.status };
  }

  const compose = (args, options) => docker([...composeArgs, ...args], options);
  const postgres = (args, options) =>
    compose(
      ['exec', '-T', 'postgres', 'sh', '/opt/g02/postgres/run.sh', ...args],
      options,
    );
  const nats = (args, options) =>
    compose(['run', '--rm', '--no-deps', '-T', 'nats-cli', ...args], options);
  return { compose, docker, postgres, nats };
}

function stopProject({ compose }) {
  const containers = compose(['ps', '--all', '-q', 'postgres', 'nats']);
  if (!containers.stdout) {
    process.stdout.write(
      'El proyecto no tiene contenedores de dependencias que detener.\n',
    );
    return;
  }
  const pending = compose([
    'ps',
    '--status',
    'running',
    '-q',
    'postgres',
    'nats',
  ]);
  if (!pending.stdout) {
    process.stdout.write(
      'Las dependencias del proyecto ya estaban detenidas.\n',
    );
    return;
  }
  compose(['stop', 'postgres', 'nats']);
  const remaining = compose([
    'ps',
    '--status',
    'running',
    '-q',
    'postgres',
    'nats',
  ]);
  if (remaining.stdout) {
    throw new Error(
      'Quedaron dependencias activas después de detener el proyecto.',
    );
  }
  process.stdout.write('Dependencias del proyecto detenidas.\n');
}

function main() {
  const [command, project = 'ticketera-core', ...extra] = process.argv.slice(2);
  if (!projectName.safeParse(project).success || extra.length) {
    throw new Error(
      'Proyecto inválido. Usar letras minúsculas, números y guiones.',
    );
  }
  if (command === 'verify-migration-rollback' && !process.argv[3]) {
    throw new Error(
      'Indicar explícitamente el nombre de un proyecto piloto aislado.',
    );
  }
  const path = new URL('.env.' + project, directory);
  if (command === 'init') {
    init(path);
    return;
  }

  const actions = {
    config: ({ compose }) => compose(['config', '--quiet']),
    up: ({ compose }) =>
      compose([
        'up',
        '-d',
        '--wait',
        '--wait-timeout',
        '90',
        'postgres',
        'nats',
      ]),
    status: ({ compose }) => compose(['ps']),
    bootstrap: ({ postgres }) => postgres(['bootstrap']),
    migrate: ({ postgres }) => postgres(['migrate']),
    'provision-stream': ({ nats }) => {
      const streams = JSON.parse(nats(['stream', 'ls', '--json']).stdout) ?? [];
      for (const [name, file] of [
        ['CORE_EVENTS', 'core-events.json'],
        ['REFUND_EVENTS', 'refund-events.json'],
        ['MASS_SALE_WORK', 'mass-sale-work.json'],
      ]) {
        if (!streams.some((entry) => (entry.config?.name ?? entry) === name))
          nats(['stream', 'add', '--config', '/opt/core/nats/' + file]);
      }
      const consumers =
        JSON.parse(nats(['consumer', 'ls', 'CORE_EVENTS', '--json']).stdout) ??
        [];
      if (
        !consumers.some((entry) => (entry.name ?? entry) === 'CORE_INTEGRATION')
      ) {
        nats([
          'consumer',
          'add',
          'CORE_EVENTS',
          '--config',
          '/opt/core/nats/core-integration.json',
        ]);
      }
      const workConsumers =
        JSON.parse(
          nats(['consumer', 'ls', 'MASS_SALE_WORK', '--json']).stdout,
        ) ?? [];
      if (
        !workConsumers.some(
          (entry) => (entry.name ?? entry) === 'MASS_SALE_WORKERS',
        )
      )
        nats([
          'consumer',
          'add',
          'MASS_SALE_WORK',
          '--config',
          '/opt/core/nats/mass-sale-workers.json',
        ]);
      for (const [resource, name, file] of [
        ['stream', ['CORE_EVENTS'], 'core-events.json'],
        ['stream', ['REFUND_EVENTS'], 'refund-events.json'],
        ['stream', ['MASS_SALE_WORK'], 'mass-sale-work.json'],
        [
          'consumer',
          ['MASS_SALE_WORK', 'MASS_SALE_WORKERS'],
          'mass-sale-workers.json',
        ],
        [
          'consumer',
          ['CORE_EVENTS', 'CORE_INTEGRATION'],
          'core-integration.json',
        ],
      ]) {
        const expected = JSON.parse(
          readFileSync(new URL('nats/' + file, directory), 'utf8'),
        );
        const actual = JSON.parse(
          nats([resource, 'info', ...name, '--json']).stdout,
        ).config;
        if (
          Object.entries(expected).some(
            ([key, value]) => !isDeepStrictEqual(actual[key], value),
          )
        ) {
          throw new Error(
            'La configuración JetStream existente difiere del contrato de ' +
              file +
              '.',
          );
        }
      }
      return nats(['stream', 'info', 'CORE_EVENTS']);
    },
    'verify-storage': checkStorage,
    'verify-owners': checkOwners,
    'verify-recovery': checkRecovery,
    'verify-migration-rollback': checkMigrationRollback,
    stop: stopProject,
  };
  if (!Object.hasOwn(actions, command)) {
    throw new Error(
      'Operación G02 inválida. Opciones: init, ' +
        Object.keys(actions).join(', '),
    );
  }
  const result = actions[command](
    dockerClient(project, path, loadConfiguration(path)),
  );
  if (result?.stdout) {
    process.stdout.write(result.stdout + '\n');
  }
  process.stdout.write('G02 ' + command + ': OK.\n');
}

try {
  main();
} catch (error) {
  process.stderr.write(error.message + '\n');
  process.exitCode = 1;
}
