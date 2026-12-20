import { spawn, execFileSync } from 'node:child_process';
import { createInterface } from 'node:readline';
import { createHash, createHmac, randomBytes } from 'node:crypto';
import {
  readFileSync,
  writeFileSync,
  openSync,
  closeSync,
  writeSync,
  fsyncSync,
  unlinkSync,
  existsSync,
} from 'node:fs';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import os from 'node:os';
import { coreProject } from '../../infra/core-project.js';

// Instrumento de preparación I-042. Nunca se ejecuta contra un proyecto externo.
const mode = process.argv[2];
const project = process.env.L1_PROJECT;
const output = resolve(process.env.L1_OUTPUT ?? '');
const privateDir = resolve(process.env.L1_PRIVATE ?? '');
if (
  !['start', 'resume'].includes(mode) ||
  !/^ticketera-i042-l1-[a-z0-9-]+$/.test(project ?? '') ||
  !process.env.L1_OUTPUT ||
  !process.env.L1_PRIVATE
) {
  throw new Error(
    'Requiere start/resume, L1_PROJECT ticketera-i042-l1-*, L1_OUTPUT y L1_PRIVATE externos.',
  );
}
function outsideRepo(path) {
  const rel = relative(process.cwd(), path);
  return rel.startsWith('..') || isAbsolute(rel);
}
if (!outsideRepo(output) || !outsideRepo(privateDir) || output === privateDir)
  throw Error('Los datos de fixture deben quedar fuera del repositorio.');
const journalPath = join(output, 'journal.ndjson');
const setupPath = join(output, 'setup.json');
const secretPath = join(privateDir, project + '.json');
const lockPath = join(output, 'prepare.lock');
const seed = 2026;

function docker(args, options = {}) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 30000,
    ...options,
  }).trim();
}
function readJson(path) {
  return JSON.parse(readFileSync(path, 'utf8'));
}
function stableId(label) {
  const hex = createHash('sha256')
    .update(project + ':2026:' + label)
    .digest('hex');
  return (
    hex.slice(0, 8) +
    '-' +
    hex.slice(8, 12) +
    '-5' +
    hex.slice(13, 16) +
    '-8' +
    hex.slice(17, 20) +
    '-' +
    hex.slice(20, 32)
  );
}
function q(text) {
  return "'" + String(text).replaceAll("'", "''") + "'";
}
function ensure(condition, message) {
  if (!condition) throw Error(message);
}

let lock;
if (existsSync(lockPath)) {
  const existing = readJson(lockPath);
  try {
    process.kill(existing.pid, 0);
    throw Error(
      'Proceso de preparación todavía activo; no abrir un segundo escritor.',
    );
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
  }
  // Únicamente el archivo de lock del proceso ya ausente, sin tocar datos ni volúmenes.
  unlinkSync(lockPath);
}
lock = openSync(lockPath, 'wx', 0o600);
writeSync(
  lock,
  JSON.stringify({ pid: process.pid, project, at: new Date().toISOString() }),
);
fsyncSync(lock);
closeSync(lock);

const entries = existsSync(journalPath)
  ? readFileSync(journalPath, 'utf8')
      .trim()
      .split(/\r?\n/)
      .filter(Boolean)
      .map(JSON.parse)
  : [];
const latest = new Map();
for (const row of entries) if (row.operation) latest.set(row.operation, row);
const fd = openSync(journalPath, 'a', 0o600);
function record(row) {
  const entry = { at: new Date().toISOString(), ...row };
  writeSync(fd, JSON.stringify(entry) + '\n');
  fsyncSync(fd);
  entries.push(entry);
  if (entry.operation) latest.set(entry.operation, entry);
  return entry;
}
const report = {
  project,
  seed,
  startedAt: new Date().toISOString(),
  completed: {},
  phases: [],
  errors: [],
  hostSamples: [],
};
let interrupted = false;
let currentStage = 'setup';
let setup, secret, gateway;
let readers = new Map();

function stage(label) {
  currentStage = label;
  report.phases.push({ label, at: new Date().toISOString() });
  console.log(
    new Date().toISOString(),
    label,
    JSON.stringify(report.completed),
  );
  writeFileSync(join(output, 'progress.json'), JSON.stringify(report, null, 2));
}
function bump(label) {
  report.completed[label] = (report.completed[label] ?? 0) + 1;
  if (report.completed[label] % 25 === 0) stage(currentStage);
}
function container(name) {
  const target = project + '-' + name + '-1';
  const label = docker([
    'inspect',
    '--format',
    '{{index .Config.Labels "com.docker.compose.project"}}',
    target,
  ]);
  ensure(label === project, 'Contenedor fuera del proyecto: ' + name);
  return target;
}
// Un canal psql por base propietaria, SELECT solamente. El marcador identifica el fin de cada consulta.
function reader(db) {
  if (readers.has(db)) return readers.get(db);
  const child = spawn(
    'docker',
    [
      'exec',
      '-i',
      container('postgres'),
      'psql',
      '-X',
      '-U',
      'core_admin',
      '-d',
      db,
      '-Atq',
      '-v',
      'ON_ERROR_STOP=1',
    ],
    { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] },
  );
  const lines = createInterface({ input: child.stdout });
  let active, failure;
  lines.on('line', (line) => {
    if (!active) return;
    if (line === active.marker) {
      const a = active;
      active = null;
      clearTimeout(a.timer);
      a.resolve(a.lines.join('\n'));
    } else active.lines.push(line);
  });
  child.stderr.on('data', (buffer) => {
    failure = buffer.toString().slice(-400);
  });
  child.on('exit', (code) => {
    if (active) {
      const a = active;
      active = null;
      clearTimeout(a.timer);
      a.reject(
        Error('psql ' + db + ' terminó ' + code + ' ' + (failure ?? '')),
      );
    }
  });
  const handle = {
    query(sql) {
      ensure(
        !active && child.exitCode === null,
        'Canal propietario no disponible: ' + db,
      );
      ensure(/^SELECT\b/i.test(sql), 'Solo SELECT autorizado.');
      const marker = '__L1_END_' + randomBytes(12).toString('hex');
      return new Promise((resolve, reject) => {
        active = {
          marker,
          lines: [],
          resolve,
          reject,
          timer: setTimeout(() => {
            active = null;
            child.kill();
            reject(Error('Timeout de diagnóstico ' + db));
          }, 12000),
        };
        child.stdin.write(sql + ';\nSELECT ' + q(marker) + ';\n');
      });
    },
    close() {
      child.stdin.end();
      lines.close();
    },
  };
  readers.set(db, handle);
  return handle;
}
async function select(db, sql) {
  const raw = await reader(db).query(
    "SELECT coalesce(jsonb_agg(to_jsonb(l1row)),'[]'::jsonb) FROM (" +
      sql +
      ') l1row',
  );
  return JSON.parse(raw);
}
function unique(rows, label) {
  ensure(
    rows.length <= 1,
    'Efecto ambiguo: ' + label + ' (' + rows.length + ' filas)',
  );
  return rows[0] ?? null;
}
async function eventually(label, check) {
  const until = Date.now() + 25000;
  do {
    const value = await check();
    if (value) return value;
    await sleep(250);
  } while (Date.now() < until);
  throw Error('Sin resultado inequívoco en diagnóstico: ' + label);
}
function actor(role, i) {
  const email =
    'i042-l1-' + role + '-' + String(i).padStart(4, '0') + '@example.invalid';
  const password = createHmac('sha256', secret.master)
    .update(email)
    .digest('base64url');
  return { email, password };
}
async function request(label, path, { method = 'GET', token, body, key } = {}) {
  const start = performance.now();
  try {
    const response = await fetch(gateway + '/api/v1' + path, {
      method,
      headers: {
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(10000),
    });
    const parsed = await response.json();
    return {
      status: response.status,
      code: response.ok ? null : (parsed.code ?? parsed.error?.code ?? null),
      ms: performance.now() - start,
      body: parsed,
    };
  } catch (error) {
    return {
      status: 0,
      code: error.name,
      ms: performance.now() - start,
      body: null,
    };
  }
}
function safeResponse(r) {
  return {
    status: r.status,
    code: r.code,
    ms: r.ms,
    ...(r.body?.id ? { ownerAssignedId: r.body.id } : {}),
  };
}
async function user(email) {
  return unique(
    await select(
      'identity_db',
      'SELECT id,email,role,enabled,auth_version::text FROM app.users WHERE email=' +
        q(email),
    ),
    'actor ' + email,
  );
}
async function login(a) {
  const known = await user(a.email);
  ensure(known?.enabled, 'No hay identidad activa para login');
  // Login emite sesión, no añade efecto comercial. Una repetición se hace solo tras acreditar identidad vigente.
  for (let attempt = 1; attempt <= 2; attempt++) {
    const r = await request('login', '/auth/login', {
      method: 'POST',
      body: { email: a.email, password: a.password },
    });
    if (r.status === 200 && r.body?.token) return r.body.token;
    record({
      type: 'login-incidence',
      actor: a.email,
      attempt,
      response: safeResponse(r),
    });
    if (![0, 503, 504].includes(r.status) || attempt === 2)
      throw Error('Login sin sesión: ' + r.status);
    ensure(
      (await user(a.email))?.id === known.id,
      'Identidad cambió antes de nuevo login',
    );
    await sleep(200);
  }
}
// PREPARED es checkpoint fsync, RESPONSE describe la respuesta, VERIFIED prueba el efecto propietario.
// Si un PREPARED quedó sin verificar (incluida interrupción después de envío), jamás se reenvía.
async function mutation(
  label,
  path,
  params,
  expected,
  check,
  { onRecovery, interrupt = false } = {},
) {
  const operation = stableId(label);
  const previous = latest.get(operation);
  if (previous?.type === 'VERIFIED') return previous.result;
  const recovered = !!previous;
  if (!previous) {
    ensure(!(await check()), 'Efecto previo no registrado: ' + label);
    record({
      type: 'PREPARED',
      operation,
      label,
      attempt: 1,
      path,
      method: params.method,
    });
    const r = await request(label, path, params);
    record({
      type: 'RESPONSE',
      operation,
      label,
      attempt: 1,
      response: safeResponse(r),
    });
    if (interrupt && r.status === expected) {
      record({
        type: 'CONTROLLED_INTERRUPTION',
        operation,
        label,
        attempt: 1,
        reason: 'Después de respuesta y antes de verificación',
      });
      interrupted = true;
      throw Error('INTERRUPCIÓN CONTROLADA');
    }
    if (r.status !== expected && r.status !== 0 && r.status < 500) {
      record({
        type: 'BLOCKED',
        operation,
        label,
        attempt: 1,
        response: safeResponse(r),
        reason: 'rechazo conocido',
      });
      throw Error(label + ' HTTP ' + r.status + ' ' + r.code);
    }
  } else if (previous.type === 'BLOCKED') {
    throw Error('Operación bloqueada previamente: ' + label);
  }
  const result = await eventually(label, check);
  const response = entries.findLast(
    (e) => e.operation === operation && e.type === 'RESPONSE',
  )?.response;
  if (response?.ownerAssignedId && result.id)
    ensure(
      response.ownerAssignedId === result.id,
      'Identificador no coincide con efecto ' + label,
    );
  if (onRecovery && (recovered || response?.status !== expected))
    await onRecovery(result);
  record({
    type: 'VERIFIED',
    operation,
    label,
    attempt: 1,
    verification: recovered ? 'owner-reconciled-on-resume' : 'owner-read',
    ...(response ? { status: response.status } : {}),
    result,
  });
  return result;
}

const prior = () =>
  os.cpus().reduce(
    (a, c) => {
      a.idle += c.times.idle;
      a.total += Object.values(c.times).reduce((x, y) => x + y, 0);
      return a;
    },
    { idle: 0, total: 0 },
  );
let old = prior();
const monitor = setInterval(() => {
  const current = prior();
  report.hostSamples.push({
    at: Date.now(),
    cpuPct: 100 * (1 - (current.idle - old.idle) / (current.total - old.total)),
    freeBytes: os.freemem(),
    rss: process.memoryUsage().rss,
  });
  old = current;
}, 1000);

try {
  stage(
    mode === 'start'
      ? 'arranque y estado privado'
      : 'reanudar proyecto existente',
  );
  if (mode === 'start') {
    ensure(
      !existsSync(setupPath) && !existsSync(secretPath) && entries.length === 0,
      'Proyecto con estado anterior; use resume si corresponde.',
    );
    const existing = docker([
      'ps',
      '-a',
      '--filter',
      'label=com.docker.compose.project=' + project,
      '-q',
    ]);
    ensure(!existing, 'Proyecto ya tiene contenedores.');
    const core = coreProject(project, {
      recommendations: true,
      allowActivation: true,
    });
    secret = {
      master: randomBytes(32).toString('hex'),
      admin: core.admin,
      project,
    };
    const privateFd = openSync(secretPath, 'wx', 0o600);
    writeSync(privateFd, JSON.stringify(secret));
    fsyncSync(privateFd);
    closeSync(privateFd);
    const start = performance.now();
    core.start();
    setup = {
      project,
      gateway: core.origin('gateway', 3000),
      createdAt: new Date().toISOString(),
      stackMs: performance.now() - start,
      seed,
    };
    writeFileSync(setupPath, JSON.stringify(setup, null, 2), { flag: 'wx' });
    record({ type: 'STARTUP', project, stackMs: setup.stackMs });
  } else {
    setup = readJson(setupPath);
    secret = readJson(secretPath);
    ensure(
      setup.project === project &&
        secret.project === project &&
        setup.seed === seed,
      'Identidad de sesión incorrecta.',
    );
    ensure(
      docker([
        'inspect',
        '--format',
        '{{.State.Running}}',
        container('gateway'),
      ]) === 'true',
      'Proyecto no activo, no iniciar ni reconstruir automáticamente.',
    );
    const port = docker(['port', container('gateway'), '3000/tcp']);
    ensure(
      'http://' + port === setup.gateway,
      'Gateway del proyecto no coincide.',
    );
    record({ type: 'RESUME', project });
  }
  gateway = setup.gateway;
  ensure(/^http:\/\/127\.0\.0\.1:\d+$/.test(gateway), 'Gateway no privado.');
  const admin = secret.admin;
  const owners = [],
    clients = [],
    events = [],
    purchases = [];
  stage('10 propietarios');
  const adminToken = await login(admin);
  for (let i = 0; i < 10; i++) {
    const a = actor('owner', i),
      label = 'owner:' + i;
    const row = await mutation(
      label + ':register',
      '/auth/register',
      { method: 'POST', body: a },
      201,
      async () => {
        const r = await user(a.email);
        if (!r) return null;
        ensure(
          r.role === 'CLIENT' && r.enabled && r.auth_version === '1',
          'Perfil de alta propietario incompatible',
        );
        return r;
      },
      { onRecovery: () => login(a) },
    );
    await mutation(
      label + ':promote',
      '/admin/users/' + row.id + '/role',
      { method: 'PATCH', token: adminToken, body: { role: 'EVENT_OWNER' } },
      200,
      async () => {
        const r = await user(a.email);
        if (!r || r.role === 'CLIENT') return null;
        ensure(
          r.id === row.id && r.role === 'EVENT_OWNER' && r.enabled,
          'Promoción incompatible',
        );
        return r;
      },
    );
    owners.push({ i, id: row.id });
    bump('owners');
  }
  stage('1200 clientes seriales');
  for (let i = 0; i < 1200; i++) {
    const a = actor('client', i),
      label = 'client:' + i + ':register';
    const row = await mutation(
      label,
      '/auth/register',
      { method: 'POST', body: a },
      201,
      async () => {
        const r = await user(a.email);
        if (!r) return null;
        ensure(
          r.role === 'CLIENT' && r.enabled && r.auth_version === '1',
          'Cliente incompatible',
        );
        return r;
      },
      { onRecovery: () => login(a), interrupt: mode === 'start' && i === 0 },
    );
    clients.push({ i, id: row.id });
    bump('clients');
  }
  stage('250 eventos y puertas reales');
  const categories = ['Teatro', 'Música', 'Deporte', 'Cine'];
  for (const owner of owners) {
    const token = await login(actor('owner', owner.i));
    for (let i = owner.i * 25; i < owner.i * 25 + 25; i++) {
      const label = 'event:' + i;
      const body = {
        title: 'I042 L1 evento ' + String(i).padStart(3, '0'),
        description: 'Fixture sintética L1 semilla 2026.',
        category: categories[i % 4],
        organizer: 'Owner ' + owner.i,
        venue: 'Sala ' + (i % 20),
        starts_at: '2027-11-01T20:00:00-03:00',
        display_tz: 'America/Argentina/Buenos_Aires',
        participants: ['Elenco sintético ' + i],
      };
      const e = await mutation(
        label + ':create',
        '/owner/events',
        { method: 'POST', token, body },
        201,
        async () => {
          const r = unique(
            await select(
              'catalog_db',
              'SELECT e.id,e.owner_id,e.title,e.description,e.category,e.organizer,e.venue,e.display_tz,(SELECT count(*) FROM app.participant p WHERE p.event_id=e.id AND p.name=' +
                q(body.participants[0]) +
                ' AND p.position=1)::int AS matching_participants FROM app.event e WHERE e.owner_id=' +
                q(owner.id) +
                ' AND e.title=' +
                q(body.title),
            ),
            label,
          );
          if (!r) return null;
          ensure(
            r.description === body.description &&
              r.category === body.category &&
              r.organizer === body.organizer &&
              r.venue === body.venue &&
              r.display_tz === body.display_tz &&
              r.matching_participants === 1,
            'Evento no coincide ' + label,
          );
          return r;
        },
      );
      let revision = '0';
      const zones =
        i === 0
          ? Array.from({ length: 7 }, (_, n) => ({
              zone_code: 'NUM-' + n,
              mode: 'NUMBERED',
              price: '100.00',
              seats: Array.from({ length: n === 6 ? 20 : 80 }, (_, s) => ({
                seat_code: 'S' + String(n * 80 + s + 1).padStart(3, '0'),
                enabled: true,
              })),
            }))
          : [
              {
                zone_code: 'GENERAL',
                mode: 'GENERAL',
                capacity: i === 1 ? 500 : i === 2 ? 100 : 5,
                price: '100.00',
              },
            ];
      let primaryZone;
      for (const zone of zones) {
        const next = (BigInt(revision) + 1n).toString();
        const value = await mutation(
          label + ':inventory:' + zone.zone_code,
          '/owner/events/' + e.id + '/inventory',
          {
            method: 'PUT',
            token,
            body: { expected_revision: revision, zones: [zone] },
          },
          200,
          async () => {
            const z = unique(
              await select(
                'ticketing_db',
                'SELECT z.id,z.event_id,z.zone_code,z.mode,z.price_minor::text,z.capacity,z.price_revision::text,s.config_revision::text,(SELECT count(*)::int FROM app.seat a WHERE a.zone_id=z.id AND enabled) AS enabled_seats FROM app.zone z JOIN app.event_sale s ON s.event_id=z.event_id WHERE z.event_id=' +
                  q(e.id) +
                  ' AND z.zone_code=' +
                  q(zone.zone_code),
              ),
              label + ' ' + zone.zone_code,
            );
            if (!z) return null;
            ensure(
              z.mode === zone.mode &&
                z.price_minor === '10000' &&
                z.config_revision === next &&
                z.price_revision === '1',
              'Zona y revisión no coinciden',
            );
            if (zone.mode === 'GENERAL')
              ensure(
                z.capacity === zone.capacity && z.enabled_seats === 0,
                'Capacidad GENERAL diferente',
              );
            else {
              const seats = await select(
                'ticketing_db',
                'SELECT seat_code,enabled FROM app.seat WHERE zone_id=' +
                  q(z.id) +
                  ' ORDER BY seat_code',
              );
              ensure(
                seats.length === zone.seats.length &&
                  seats.every(
                    (seat, index) =>
                      seat.seat_code === zone.seats[index].seat_code &&
                      seat.enabled === zone.seats[index].enabled,
                  ),
                'Asientos no coinciden',
              );
            }
            return z;
          },
        );
        primaryZone ??= value;
        revision = next;
      }
      const op = stableId(label + ':publish');
      await mutation(
        label + ':publish',
        '/owner/events/' + e.id + '/operations/' + op,
        {
          method: 'PUT',
          token,
          body: { operation: 'PUBLISH', expected_revision: '1', payload: {} },
        },
        202,
        async () => {
          const intent = unique(
            await select(
              'catalog_db',
              'SELECT i.operation_id,i.phase,i.operation,i.event_id,i.generation::text,e.state,e.revision::text FROM app.event_intent i JOIN app.event e ON e.id=i.event_id WHERE operation_id=' +
                q(op),
            ),
            label + ' publicar',
          );
          if (!intent) return null;
          ensure(
            intent.event_id === e.id &&
              intent.operation === 'PUBLISH' &&
              intent.phase !== 'REJECTED',
            'Publicación incompatible',
          );
          if (intent.phase !== 'COMPLETED' || intent.state !== 'PUBLISHED')
            return null;
          const gate = unique(
            await select(
              'ticketing_db',
              'SELECT gate,generation::text,owner_id FROM app.event_sale WHERE event_id=' +
                q(e.id),
            ),
            label + ' puerta',
          );
          if (gate?.gate !== 'OPEN') return null;
          ensure(
            gate.generation === intent.generation && gate.owner_id === owner.id,
            'Puerta no coincide',
          );
          return {
            operation_id: op,
            event_id: e.id,
            generation: intent.generation,
          };
        },
      );
      events.push({
        i,
        id: e.id,
        owner_id: owner.id,
        zone: primaryZone,
        category: body.category,
      });
      bump('events');
    }
  }
  stage('activación de dos calientes');
  const currentAdmin = await login(admin);
  for (const e of events.slice(0, 2)) {
    const label = 'event:' + e.i + ':mass';
    const op = stableId(label);
    await mutation(
      label,
      '/admin/events/' + e.id + '/mass-sale',
      {
        method: 'PUT',
        token: currentAdmin,
        body: {
          operation_id: op,
          expected_generation: '0',
          enabled: true,
          capacity: 500,
        },
      },
      202,
      async () => {
        const r = unique(
          await select(
            'waiting_room_db',
            'SELECT m.id,m.phase,m.event_id,m.generation::text,q.mode,q.capacity,q.occupied FROM app.mode_operation m JOIN app.queue q ON q.event_id=m.event_id WHERE m.id=' +
              q(op),
          ),
          label,
        );
        if (!r) return null;
        ensure(
          r.event_id === e.id && r.phase !== 'REJECTED',
          'Activación incompatible',
        );
        if (r.phase !== 'COMPLETED' || r.mode !== 'MASS') return null;
        const t = unique(
          await select(
            'ticketing_db',
            'SELECT mode,generation::text FROM app.mass_mode WHERE event_id=' +
              q(e.id),
          ),
          label + ' ticketing',
        );
        if (t?.mode !== 'MASS') return null;
        ensure(
          t.generation === r.generation &&
            r.capacity === 500 &&
            r.occupied === 0,
          'Modo no coincide',
        );
        return { id: op, event_id: e.id, generation: r.generation };
      },
    );
  }
  stage('500 compras históricas seriales');
  for (let i = 0; i < 500; i++) {
    const client = clients[i],
      e = events[3 + (i % 247)],
      zone = e.zone,
      label = 'history:' + i;
    const token = await login(actor('client', i));
    const reservation = await mutation(
      label + ':reserve',
      '/events/' + e.id + '/reservations',
      {
        method: 'POST',
        token,
        body: {
          lines: [
            {
              zone_id: zone.id,
              mode: 'GENERAL',
              quantity: 1,
              price: '100.00',
              price_revision: zone.price_revision,
            },
          ],
        },
      },
      201,
      async () => {
        const r = unique(
          await select(
            'ticketing_db',
            'SELECT r.id,r.state,r.event_id,r.customer_id FROM app.reservation r WHERE customer_id=' +
              q(client.id) +
              ' AND event_id=' +
              q(e.id),
          ),
          label + ' reserva',
        );
        if (!r) return null;
        ensure(
          r.state === 'HELD' || r.state === 'CONFIRMED',
          'Reserva vencida o inválida ' + label,
        );
        const l = unique(
          await select(
            'ticketing_db',
            'SELECT zone_id,mode,quantity,unit_minor::text,price_revision::text FROM app.reservation_line WHERE reservation_id=' +
              q(r.id),
          ),
          label + ' línea',
        );
        ensure(
          l?.zone_id === zone.id &&
            l.mode === 'GENERAL' &&
            l.quantity === 1 &&
            l.unit_minor === '10000' &&
            l.price_revision === zone.price_revision,
          'Línea no coincide',
        );
        return r;
      },
    );
    const attemptRef = stableId(label + ':attempt'),
      key = stableId(label + ':key');
    const p = await mutation(
      label + ':purchase',
      '/reservations/' + reservation.id + '/confirmation',
      {
        method: 'POST',
        token,
        key,
        body: {
          attemptRef,
          contractVersion: 1,
          simulationCase: 'APPROVAL_PATH',
        },
      },
      201,
      async () => {
        const r = unique(
          await select(
            'ticketing_db',
            "SELECT p.id,p.reservation_id,p.customer_id,p.event_id,p.total_minor::text,a.attempt_ref,a.outcome,r.state,(SELECT count(*)::int FROM app.ticket t JOIN app.purchase_line pl ON pl.id=t.purchase_line_id WHERE pl.purchase_id=p.id AND t.state='ACTIVE') AS active_tickets FROM app.purchase p JOIN app.payment_attempt a ON a.id=p.approved_attempt_id JOIN app.reservation r ON r.id=p.reservation_id WHERE p.reservation_id=" +
              q(reservation.id),
          ),
          label + ' compra',
        );
        if (!r) return null;
        ensure(
          r.customer_id === client.id &&
            r.event_id === e.id &&
            r.total_minor === '10000' &&
            r.attempt_ref === attemptRef &&
            r.outcome === 'APPROVED' &&
            r.state === 'CONFIRMED' &&
            r.active_tickets === 1,
          'Compra no coincide',
        );
        return r;
      },
    );
    purchases.push({
      i,
      id: p.id,
      customer_id: client.id,
      event_id: e.id,
      reservation_id: reservation.id,
      attempt_ref: attemptRef,
    });
    bump('purchases');
  }
  stage('cotejo de proyecciones y cantidades L1');
  const checks = [
    [
      'identity_db',
      "SELECT count(*)::int AS n FROM app.users WHERE role='CLIENT' AND enabled",
      1200,
    ],
    [
      'identity_db',
      "SELECT count(*)::int AS n FROM app.users WHERE role='EVENT_OWNER' AND enabled",
      10,
    ],
    [
      'catalog_db',
      "SELECT count(*)::int AS n FROM app.event WHERE state='PUBLISHED'",
      250,
    ],
    ['ticketing_db', 'SELECT count(*)::int AS n FROM app.purchase', 500],
    [
      'ticketing_db',
      "SELECT count(*)::int AS n FROM app.ticket WHERE state='ACTIVE'",
      500,
    ],
    [
      'ticketing_db',
      'SELECT count(*)::int AS n FROM app.seat WHERE enabled AND event_id=' +
        q(events[0].id),
      500,
    ],
    [
      'ticketing_db',
      'SELECT count(*)::int AS n FROM app.zone WHERE event_id=' +
        q(events[1].id) +
        ' AND capacity=500 AND reserved_count=0 AND sold_count=0',
      1,
    ],
    [
      'ticketing_db',
      'SELECT count(*)::int AS n FROM app.zone WHERE event_id=' +
        q(events[2].id) +
        ' AND capacity=100 AND reserved_count=0 AND sold_count=0',
      1,
    ],
    [
      'ticketing_db',
      'SELECT count(*)::int AS n FROM app.purchase WHERE event_id IN (' +
        events
          .slice(0, 3)
          .map((e) => q(e.id))
          .join(',') +
        ')',
      0,
    ],
    [
      'ticketing_db',
      "SELECT count(*)::int AS n FROM app.reservation WHERE state='CONFIRMED'",
      500,
    ],
    [
      'waiting_room_db',
      "SELECT count(*)::int AS n FROM app.queue WHERE mode='MASS' AND capacity=500 AND occupied=0",
      2,
    ],
  ];
  report.checks = [];
  for (const [db, sql, expected] of checks) {
    const actual = (await select(db, sql))[0].n;
    report.checks.push({ db, sql, expected, actual });
    ensure(actual === expected, 'Conteos L1 no coinciden');
  }
  const projectionSql =
    "SELECT (SELECT count(*)::int FROM app.projected_catalog WHERE generation=c.active AND state='PUBLISHED') AS catalog,(SELECT count(*)::int FROM app.projected_purchase WHERE generation=c.active) AS purchases,c.healthy FROM app.projection_control c";
  const deadline = Date.now() + 120000;
  do {
    report.projection = (await select('recommendations_db', projectionSql))[0];
    if (
      report.projection?.catalog === 250 &&
      report.projection.purchases === 500 &&
      report.projection.healthy
    )
      break;
    await sleep(1000);
  } while (Date.now() < deadline);
  ensure(
    report.projection?.catalog === 250 &&
      report.projection.purchases === 500 &&
      report.projection.healthy,
    'Proyección no convergió a L1 completa',
  );
  // The owner-generated UUIDs are fixed in the durable manifest and restored unchanged.
  const manifest = { project, seed, owners, clients, events, purchases };
  manifest.sha256 = createHash('sha256')
    .update(JSON.stringify(manifest))
    .digest('hex');
  writeFileSync(
    join(output, 'manifest.json'),
    JSON.stringify(manifest, null, 2),
  );
  report.fixtureComplete = true;
  report.manifestSha256 = manifest.sha256;
  stage('fixture L1 completa; stack activo para cotejo y respaldo');
  record({ type: 'FIXTURE_COMPLETE', manifestSha256: manifest.sha256 });
} catch (error) {
  if (interrupted) {
    record({
      type: 'PAUSED',
      reason: 'interrupción controlada, stack conservado',
    });
    process.exitCode = 75;
  } else {
    report.error = error.message;
    record({
      type: 'STOPPED_WITH_BLOCKER',
      stage: currentStage,
      error: error.message,
    });
    console.error(error.message);
    process.exitCode = 1;
  }
} finally {
  clearInterval(monitor);
  for (const r of readers.values()) r.close();
  report.finishedAt = new Date().toISOString();
  report.interrupted = interrupted;
  writeFileSync(
    join(output, mode === 'start' ? 'start-report.json' : 'resume-report.json'),
    JSON.stringify(report, null, 2),
  );
  closeSync(fd);
  unlinkSync(lockPath);
}
