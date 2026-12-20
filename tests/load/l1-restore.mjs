import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync, mkdirSync, existsSync } from 'node:fs';
import { resolve, join, relative, isAbsolute } from 'node:path';
import { setTimeout as sleep } from 'node:timers/promises';
import { category } from '@ticketera/contracts/recommendations';

const project = process.env.L1_PROJECT;
const folder = resolve(process.env.L1_OUTPUT ?? '');
if (
  !/^ticketera-i042-l1-[a-z0-9-]+$/.test(project ?? '') ||
  !process.env.L1_OUTPUT
)
  throw Error('Proyecto L1 propio y L1_OUTPUT requeridos');
const rel = relative(process.cwd(), folder);
if (!rel.startsWith('..') && !isAbsolute(rel))
  throw Error('Respaldo debe estar fuera del repo');
const manifest = JSON.parse(
  readFileSync(join(folder, 'manifest.json'), 'utf8'),
);
const { sha256, ...unsigned } = manifest;
const hash = (text) => createHash('sha256').update(text).digest('hex');
const ok = (condition, label) => {
  if (!condition) throw Error(label);
};
ok(
  manifest.project === project && hash(JSON.stringify(unsigned)) === sha256,
  'Manifiesto inválido',
);
ok(
  manifest.clients.length === 1200 &&
    manifest.owners.length === 10 &&
    manifest.events.length === 250 &&
    manifest.purchases.length === 500,
  'Fixture incompleta',
);
const journal = readFileSync(join(folder, 'journal.ndjson'), 'utf8')
  .trim()
  .split(/\r?\n/)
  .map(JSON.parse);
const terminal = new Set(
  journal.filter((row) => row.type === 'VERIFIED').map((row) => row.operation),
);
ok(
  journal.some(
    (row) => row.type === 'FIXTURE_COMPLETE' && row.manifestSha256 === sha256,
  ) &&
    journal
      .filter((row) => row.type === 'PREPARED')
      .every((row) => terminal.has(row.operation)),
  'Journal no conciliado',
);
const operations = new Map();
for (const row of journal) {
  if (!row.operation) continue;
  if (!operations.has(row.operation)) operations.set(row.operation, []);
  operations.get(row.operation).push(row);
}
const statuses = {};
let reconciled = 0;
let uncertainResolved = 0;
for (const rows of operations.values()) {
  const prepared = rows.filter((row) => row.type === 'PREPARED');
  const responses = rows.filter((row) => row.type === 'RESPONSE');
  const verified = rows.filter((row) => row.type === 'VERIFIED');
  ok(
    prepared.length === 1 &&
      responses.length <= 1 &&
      (responses.length === 1 ||
        verified[0]?.verification === 'owner-reconciled-on-resume') &&
      verified.length === 1 &&
      rows.every((row) => row.attempt === 1),
    'Operación no única o pendiente',
  );
  const status = responses[0]?.response.status ?? 'response-missing';
  statuses[status] = (statuses[status] ?? 0) + 1;
  if (verified[0].verification === 'owner-reconciled-on-resume') reconciled++;
  if (status === 'response-missing' || status === 0 || status >= 500)
    uncertainResolved++;
}
const controlled = journal.filter((row) => row.label === 'client:0:register');
ok(
  controlled.some((row) => row.type === 'CONTROLLED_INTERRUPTION') &&
    controlled.some(
      (row) =>
        row.type === 'VERIFIED' &&
        row.verification === 'owner-reconciled-on-resume',
    ) &&
    controlled.find((row) => row.type === 'RESPONSE').response
      .ownerAssignedId ===
      controlled.find((row) => row.type === 'VERIFIED').result.id,
  'Interrupción no conciliada',
);
const journalSummary = {
  operations: operations.size,
  statuses,
  reconciled,
  uncertainResolved,
  controlledInterruption: true,
  journalSha256: hash(readFileSync(join(folder, 'journal.ndjson'))),
};
const receipt = {
  project,
  startedAt: new Date().toISOString(),
  fixtureManifestSha256: sha256,
  journalSummary,
  limits: [],
  restores: [],
  archives: [],
};
const batch = process.env.L1_RESTORE_BATCH ?? 'a';
const quiescent = process.env.L1_RESTORE_QUIESCENT === 'true';
ok(/^[a-z0-9-]+$/.test(batch), 'Identificador de restauración inválido');
const output = join(folder, 'restore-result-' + batch + '.json');
ok(!existsSync(output), 'No sobrescribir informe previo');
function save() {
  writeFileSync(output, JSON.stringify(receipt, null, 2));
}
function docker(args, env = process.env) {
  return execFileSync('docker', args, {
    encoding: 'utf8',
    windowsHide: true,
    timeout: 120000,
    maxBuffer: 32 * 1024 * 1024,
    env,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}
function source(name) {
  const container = project + '-' + name + '-1';
  ok(
    docker([
      'inspect',
      '--format',
      '{{index .Config.Labels "com.docker.compose.project"}}',
      container,
    ]) === project,
    'Fuente ajena ' + name,
  );
  return container;
}
const limits = {
  postgres: [1.75, 2048],
  nats: [0.5, 512],
  'recommendations-redis': [0.15, 256],
  gateway: [0.5, 320],
  'waiting-room': [0.5, 384],
  ticketing: [0.85, 768],
  identity: [1, 384],
  catalog: [0.3, 320],
  recommendations: [0.3, 384],
  web: [0.15, 192],
};
const names = Object.fromEntries(
  Object.keys(limits).map((name) => [name, source(name)]),
);
const spec = [
  [
    'identity_db',
    'users',
    'SELECT id,email,role,enabled,auth_version::text FROM app.users',
  ],
  [
    'catalog_db',
    'events',
    'SELECT id,owner_id,title,description,category,organizer,venue,starts_at,display_tz,state,revision,coordination_sequence FROM app.event',
  ],
  ['catalog_db', 'participants', 'SELECT * FROM app.participant'],
  [
    'catalog_db',
    'event_intents',
    'SELECT operation_id,event_id,generation,expected_revision,operation,requester_id,requester_role,auth_version,phase FROM app.event_intent',
  ],
  [
    'catalog_db',
    'catalog_outbox',
    'SELECT event_id,type,version,aggregate_id,revision,payload,state,sent_at FROM app.outbox',
  ],
  ['ticketing_db', 'event_sales', 'SELECT * FROM app.event_sale'],
  ['ticketing_db', 'zones', 'SELECT * FROM app.zone'],
  ['ticketing_db', 'seats', 'SELECT * FROM app.seat'],
  ['ticketing_db', 'reservations', 'SELECT * FROM app.reservation'],
  ['ticketing_db', 'reservation_lines', 'SELECT * FROM app.reservation_line'],
  [
    'ticketing_db',
    'payment_attempts',
    'SELECT id,reservation_id,attempt_ref,contract_version,simulation_case,outcome FROM app.payment_attempt',
  ],
  ['ticketing_db', 'purchases', 'SELECT * FROM app.purchase'],
  ['ticketing_db', 'purchase_lines', 'SELECT * FROM app.purchase_line'],
  [
    'ticketing_db',
    'tickets',
    'SELECT id,purchase_line_id,unit_ordinal,state,issued_at FROM app.ticket',
  ],
  [
    'ticketing_db',
    'purchase_outbox',
    'SELECT event_id,type,version,aggregate_id,payload,state,sent_at FROM app.outbox',
  ],
  ['ticketing_db', 'mass_mode', 'SELECT * FROM app.mass_mode'],
  ['ticketing_db', 'occupancies', 'SELECT * FROM app.seat_occupancy'],
  [
    'waiting_room_db',
    'queues',
    'SELECT event_id,generation,retired_before,mode,capacity,occupied,arrival_seq,revision,operation_id FROM app.queue',
  ],
  ['waiting_room_db', 'entries', 'SELECT * FROM app.entry'],
  [
    'waiting_room_db',
    'mode_operations',
    'SELECT id,event_id,generation,phase FROM app.mode_operation',
  ],
  [
    'recommendations_db',
    'projected_catalog',
    'SELECT pc.* FROM app.projected_catalog pc JOIN app.projection_control control ON pc.generation=control.active',
  ],
  [
    'recommendations_db',
    'projected_purchases',
    'SELECT pp.* FROM app.projected_purchase pp JOIN app.projection_control control ON pp.generation=control.active',
  ],
  [
    'recommendations_db',
    'projection_control',
    'SELECT active,epoch,position,stream_created,stream_seq,gap,healthy FROM app.projection_control',
  ],
];
function query(container, db, sql) {
  const statement =
    "SELECT coalesce(jsonb_agg(to_jsonb(l1row) ORDER BY to_jsonb(l1row)::text),'[]'::jsonb) FROM (" +
    sql +
    ') l1row';
  return JSON.parse(
    docker([
      'exec',
      container,
      'psql',
      '-X',
      '-U',
      'core_admin',
      '-d',
      db,
      '-Atq',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      statement,
    ]),
  );
}
async function readyPg(container) {
  for (let i = 0; i < 30; i++) {
    try {
      docker([
        'exec',
        container,
        'pg_isready',
        '-U',
        'core_admin',
        '-d',
        'identity_db',
      ]);
      return;
    } catch {
      await sleep(500);
    }
  }
  throw Error('PostgreSQL no listo ' + container);
}
function collect(container) {
  const tables = {},
    data = {};
  for (const [db, label, sql] of spec) {
    const rows = query(container, db, sql);
    data[label] = rows;
    tables[label] = {
      count: rows.length,
      sha256: hash(JSON.stringify(rows)),
      database: db,
    };
  }
  return { tables, data };
}
function validate(data) {
  const byId = (values) => new Map(values.map((value) => [value.id, value]));
  const users = byId(data.users),
    events = byId(data.events),
    purchases = byId(data.purchases),
    reservations = byId(data.reservations);
  ok(
    data.users.length === 1211 &&
      data.users.filter((a) => a.role === 'ADMIN').length === 1,
    'Identidad cardinalidad',
  );
  for (const owner of manifest.owners) {
    const row = users.get(owner.id);
    ok(
      row?.role === 'EVENT_OWNER' &&
        row.enabled &&
        row.email ===
          'i042-l1-owner-' +
            String(owner.i).padStart(4, '0') +
            '@example.invalid',
      'Owner inválido',
    );
  }
  for (const client of manifest.clients) {
    const row = users.get(client.id);
    ok(
      row?.role === 'CLIENT' &&
        row.enabled &&
        row.email ===
          'i042-l1-client-' +
            String(client.i).padStart(4, '0') +
            '@example.invalid',
      'Cliente inválido',
    );
  }
  ok(
    events.size === 250 && data.participants.length === 250,
    'Catálogo cardinalidad',
  );
  const owners = new Set(manifest.owners.map((o) => o.id));
  for (const e of manifest.events) {
    const actual = events.get(e.id);
    ok(
      actual?.owner_id === e.owner_id &&
        owners.has(e.owner_id) &&
        actual.state === 'PUBLISHED' &&
        actual.revision === 2 &&
        actual.category === e.category &&
        actual.title === 'I042 L1 evento ' + String(e.i).padStart(3, '0') &&
        actual.organizer === 'Owner ' + Math.floor(e.i / 25) &&
        actual.venue === 'Sala ' + (e.i % 20) &&
        Date.parse(actual.starts_at) ===
          Date.parse('2027-11-01T20:00:00-03:00'),
      'Catálogo propietario',
    );
    ok(
      data.participants.filter(
        (p) =>
          p.event_id === e.id &&
          p.position === 1 &&
          p.name === 'Elenco sintético ' + e.i,
      ).length === 1,
      'Participante incompatible',
    );
    ok(
      data.event_sales.some(
        (s) =>
          s.event_id === e.id && s.owner_id === e.owner_id && s.gate === 'OPEN',
      ),
      'Puerta no abierta',
    );
    ok(
      data.event_intents.filter(
        (op) =>
          op.event_id === e.id &&
          op.operation === 'PUBLISH' &&
          op.phase === 'COMPLETED',
      ).length === 1,
      'Publicación no inequívoca',
    );
  }
  const numbered = manifest.events[0].id,
    general = manifest.events[1].id,
    control = manifest.events[2].id;
  ok(
    data.seats.length === 500 &&
      data.seats.every((seat) => seat.event_id === numbered && seat.enabled),
    '500 asientos',
  );
  ok(
    data.zones.every(
      (z) => z.price_minor === 10000 && z.currency === 'ARS' && z.scale === 2,
    ),
    'Precio fixture',
  );
  for (const [event, capacity] of [
    [general, 500],
    [control, 100],
  ])
    ok(
      data.zones.filter(
        (z) =>
          z.event_id === event &&
          z.mode === 'GENERAL' &&
          z.capacity === capacity &&
          z.reserved_count === 0 &&
          z.sold_count === 0,
      ).length === 1,
      'Capacidad caliente/control',
    );
  ok(
    data.occupancies.length === 0 &&
      data.zones
        .filter((z) => z.mode === 'GENERAL')
        .every(
          (z) =>
            z.capacity >= z.reserved_count + z.sold_count &&
            z.reserved_count === 0,
        ),
    'Inventario íntegro',
  );
  ok(
    data.zones
      .filter((z) => z.mode === 'GENERAL')
      .reduce((a, z) => a + z.sold_count, 0) === 500,
    '500 sold',
  );
  ok(
    purchases.size === 500 &&
      reservations.size === 500 &&
      data.reservation_lines.length === 500 &&
      data.purchase_lines.length === 500 &&
      data.payment_attempts.length === 500 &&
      data.tickets.length === 500,
    'Cardinalidad venta histórica',
  );
  const pLines = new Map(data.purchase_lines.map((l) => [l.purchase_id, l])),
    rLines = new Map(data.reservation_lines.map((l) => [l.reservation_id, l])),
    tickets = new Map(data.tickets.map((t) => [t.purchase_line_id, t])),
    attempts = byId(data.payment_attempts);
  for (const history of manifest.purchases) {
    const p = purchases.get(history.id),
      r = reservations.get(history.reservation_id),
      pl = pLines.get(history.id),
      rl = rLines.get(history.reservation_id),
      a = attempts.get(p?.approved_attempt_id);
    ok(
      p?.reservation_id === history.reservation_id &&
        p.customer_id === history.customer_id &&
        p.event_id === history.event_id &&
        p.total_minor === 10000 &&
        p.currency === 'ARS' &&
        ![numbered, general, control].includes(p.event_id),
      'Compra histórica no coincide',
    );
    ok(
      r?.state === 'CONFIRMED' &&
        r.customer_id === p.customer_id &&
        r.event_id === p.event_id &&
        rl?.quantity === 1 &&
        rl.unit_minor === 10000,
      'Reserva histórica no coincide',
    );
    ok(
      pl?.reservation_line_id === rl.id &&
        pl.quantity === 1 &&
        pl.unit_minor === 10000 &&
        pl.line_minor === 10000 &&
        tickets.get(pl.id)?.state === 'ACTIVE',
      'Línea/ticket',
    );
    ok(
      a?.attempt_ref === history.attempt_ref &&
        a.outcome === 'APPROVED' &&
        a.reservation_id === r.id,
      'Intento no coincide',
    );
  }
  ok(
    data.purchase_outbox.length === 500 &&
      data.purchase_outbox.every(
        (e) => e.state === 'SENT' && purchases.has(e.aggregate_id),
      ),
    'Outbox de compras durable',
  );
  ok(
    data.catalog_outbox.length === 500 &&
      data.catalog_outbox.every(
        (e) => e.state === 'SENT' && events.has(e.aggregate_id),
      ),
    'Outbox catálogo durable',
  );
  ok(
    data.mass_mode.length === 2 &&
      data.mass_mode.every(
        (m) => [numbered, general].includes(m.event_id) && m.mode === 'MASS',
      ),
    'Modo caliente',
  );
  ok(
    data.queues.length === 2 &&
      data.queues.every(
        (q) => q.mode === 'MASS' && q.capacity === 500 && q.occupied === 0,
      ) &&
      data.entries.length === 0,
    'Colas limpias',
  );
  ok(
    data.projected_catalog.length === 250 &&
      data.projected_catalog.every(
        (e) => events.has(e.id) && e.state === 'PUBLISHED',
      ) &&
      data.projected_purchases.length === 500 &&
      data.projected_purchases.every((p) => purchases.has(p.purchase_id)) &&
      data.projection_control[0].healthy,
    'Proyecciones',
  );
  for (const e of data.events) {
    const revisions = data.catalog_outbox
      .filter((row) => row.aggregate_id === e.id)
      .map((row) => row.revision)
      .sort((a, b) => a - b);
    ok(
      JSON.stringify(revisions) === '[1,2]',
      'Hechos de creación y publicación',
    );
    const derived = data.projected_catalog.find((row) => row.id === e.id);
    ok(
      derived?.revision === e.revision &&
        derived.state === e.state &&
        derived.category === category.parse(e.category) &&
        derived.title === e.title &&
        Date.parse(derived.starts_at) === Date.parse(e.starts_at),
      'Proyección catálogo no coincide',
    );
  }
  for (const p of data.purchases) {
    ok(
      data.purchase_outbox.filter(
        (row) => row.aggregate_id === p.id && row.type === 'PurchaseConfirmed',
      ).length === 1,
      'Hecho de compra no único',
    );
    const derived = data.projected_purchases.find(
      (row) => row.purchase_id === p.id,
    );
    ok(
      derived?.customer_id === p.customer_id &&
        derived.event_id === p.event_id &&
        Date.parse(derived.confirmed_at) === Date.parse(p.confirmed_at),
      'Proyección compra no coincide',
    );
  }
  return {
    users: data.users.length,
    clients: 1200,
    owners: 10,
    events: 250,
    participants: 250,
    purchases: 500,
    tickets: 500,
    hotNumbered: 500,
    hotGeneral: 500,
    control: 100,
    projectedCatalog: 250,
    projectedPurchases: 500,
    catalogOutbox: 500,
    purchaseOutbox: 500,
    queueCount: 2,
  };
}
function brokerState(container) {
  const health = JSON.parse(
    docker([
      'exec',
      container,
      'wget',
      '-qO-',
      'http://127.0.0.1:8222/healthz?js-enabled-only=true',
    ]),
  );
  const info = JSON.parse(
    docker([
      'exec',
      container,
      'wget',
      '-qO-',
      'http://127.0.0.1:8222/jsz?streams=true&consumers=true',
    ]),
  );
  const streams = (info.account_details ?? [])
    .flatMap((a) =>
      (a.stream_detail ?? []).map((s) => ({
        name: s.name,
        messages: s.state?.messages ?? null,
        firstSeq: s.state?.first_seq ?? null,
        lastSeq: s.state?.last_seq ?? null,
        consumers: (s.consumer_detail ?? [])
          .map((c) => ({
            name: c.name,
            delivered: c.delivered?.stream_seq ?? null,
            ackFloor: c.ack_floor?.stream_seq ?? null,
            pending: c.num_pending ?? null,
            ackPending: c.num_ack_pending ?? null,
          }))
          .sort((a, b) => a.name.localeCompare(b.name)),
      })),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  ok(
    health.status === 'ok' && streams.length === 3,
    'JetStream no sano o incompleto',
  );
  return { health: health.status, streams };
}
async function readyBroker(container) {
  for (let i = 0; i < 30; i++) {
    try {
      return brokerState(container);
    } catch {
      await sleep(500);
    }
  }
  throw Error('JetStream no listo ' + container);
}
function envFor(container, filter) {
  const config = JSON.parse(docker(['inspect', container]))[0];
  const vars = Object.fromEntries(
    config.Config.Env.filter(filter).map((s) => {
      const i = s.indexOf('=');
      return [s.slice(0, i), s.slice(i + 1)];
    }),
  );
  return {
    image: config.Image,
    args: Object.keys(vars).flatMap((n) => ['-e', n]),
    env: { ...process.env, ...vars },
  };
}
function redisPing(container) {
  return docker([
    'exec',
    container,
    'sh',
    '-c',
    'REDISCLI_AUTH="$RECOMMENDATIONS_REDIS_PASSWORD" redis-cli --user recommendations ping',
  ]);
}
const backup = join(folder, 'restore-' + batch);
const pgImage = JSON.parse(docker(['inspect', names.postgres]))[0].Image;
const natsConfig = envFor(
  names.nats,
  (s) =>
    s.startsWith('NATS_') ||
    s.includes('_NATS_PASSWORD=') ||
    s.startsWith('MASS_WORK_PUBLISHER_PASSWORD=') ||
    s.startsWith('MASS_WORK_CONSUMER_PASSWORD='),
);
const redisConfig = envFor(names['recommendations-redis'], (s) =>
  s.startsWith('RECOMMENDATIONS_REDIS_PASSWORD='),
);
const repo = process.cwd().replaceAll('\\', '/');
const volumeNames = {
  postgres: project + '_postgres-data',
  jetstream: project + '_jetstream-data',
};
function ownedVolume(volume) {
  ok(
    docker([
      'volume',
      'inspect',
      '--format',
      '{{index .Labels "com.docker.compose.project"}}',
      volume,
    ]) === project,
    'Volumen fuente no propio',
  );
}
function fileDigestCommand(root) {
  return (
    'cd ' +
    root +
    ' && find . -type f -print0 | sort -z | xargs -0 -r sha256sum | sha256sum'
  );
}
function cloneName(kind, repeat) {
  return project + '-restore-' + batch + '-' + kind + '-' + repeat;
}
async function stop(container) {
  try {
    docker(['stop', '-t', '30', container]);
  } catch (error) {
    receipt.stopError = error.message;
    save();
    throw error;
  }
}
try {
  ok(!existsSync(backup), 'No sobrescribir respaldo previo');
  mkdirSync(backup);
  if (process.platform === 'win32') {
    const identity = execFileSync('whoami', { encoding: 'utf8' }).trim();
    execFileSync(
      'icacls',
      [
        backup,
        '/inheritance:r',
        '/grant:r',
        identity + ':(OI)(CI)F',
        '*S-1-5-18:(OI)(CI)F',
      ],
      { stdio: 'ignore', windowsHide: true },
    );
  }
  receipt.quiescentRecovery = quiescent;
  console.log('Verificar límites posteriores a preparación sin carga');
  for (const [name, [cpu, memory]] of Object.entries(limits)) {
    if (!quiescent)
      docker([
        'update',
        '--cpus',
        String(cpu),
        '--memory',
        memory + 'm',
        '--memory-swap',
        memory + 'm',
        names[name],
      ]);
    const cfg = JSON.parse(
      docker(['inspect', '--format', '{{json .HostConfig}}', names[name]]),
    );
    ok(
      cfg.NanoCpus === cpu * 1e9 &&
        cfg.Memory === memory * 1048576 &&
        cfg.MemorySwap === cfg.Memory,
      'Límites no aplicados ' + name,
    );
    receipt.limits.push({
      name,
      nanoCpus: cfg.NanoCpus,
      bytes: cfg.Memory,
      swapBytes: cfg.MemorySwap,
    });
  }
  if (!quiescent) {
    await sleep(30000);
    receipt.baseline = docker([
      'stats',
      '--no-stream',
      '--format',
      '{{json .}}',
      ...Object.values(names),
    ])
      .split(/\r?\n/)
      .map(JSON.parse);
  }
  receipt.redisSource = {
    ping: redisPing(names['recommendations-redis']),
    policy: 'cold Redis, save disabled and appendonly no; no data volume',
  };
  ok(receipt.redisSource.ping === 'PONG', 'Redis original no sano');
  save();
  // Apagar escritores antes de respaldar. Sin cambios en budgets ni generar carga.
  const application = [
    'web',
    'gateway',
    'waiting-room',
    'ticketing',
    'catalog',
    'identity',
    'recommendations',
  ];
  if (quiescent) {
    ok(
      application.every(
        (name) =>
          docker(['inspect', '--format', '{{.State.Running}}', names[name]]) ===
          'false',
      ),
      'Recuperación requiere escritores detenidos',
    );
    ok(
      ['postgres', 'nats', 'recommendations-redis'].every(
        (name) =>
          docker(['inspect', '--format', '{{.State.Running}}', names[name]]) ===
          'true',
      ),
      'Dependencias originales deben seguir disponibles',
    );
  } else docker(['stop', '-t', '45', ...application.map((n) => names[n])]);
  receipt.applicationStops = application.map((name) => ({
    name,
    state: JSON.parse(
      docker(['inspect', '--format', '{{json .State}}', names[name]]),
    ).ExitCode,
    oom:
      docker(['inspect', '--format', '{{.State.OOMKilled}}', names[name]]) ===
      'true',
  }));
  const original = collect(names.postgres);
  receipt.source = {
    counts: validate(original.data),
    tables: original.tables,
    jetstream: brokerState(names.nats),
  };
  save();
  await stop(names['recommendations-redis']);
  await stop(names.nats);
  await stop(names.postgres);
  for (const [kind, volume] of Object.entries(volumeNames)) {
    ownedVolume(volume);
    const archive = kind + '.tar.gz';
    const digest = docker([
      'run',
      '--rm',
      '--network',
      'none',
      '--entrypoint',
      'sh',
      '--mount',
      'type=volume,source=' + volume + ',target=/src,readonly',
      '--mount',
      'type=bind,source=' + backup + ',target=/backup',
      pgImage,
      '-c',
      'cd /src && tar --numeric-owner -czf /backup/' +
        archive +
        ' . && ' +
        fileDigestCommand('/src'),
    ]);
    receipt.archives.push({
      kind,
      sourceVolume: volume,
      archive,
      bytes: readFileSync(join(backup, archive)).length,
      sha256: hash(readFileSync(join(backup, archive))),
      fileDigest: digest,
    });
    save();
  }
  for (const repeat of [1, 2]) {
    console.log('Restauración independiente ' + repeat);
    const copy = {
      repeat,
      volumes: [],
      postgres: null,
      jetstream: null,
      redis: null,
    };
    receipt.restores.push(copy);
    for (const archive of receipt.archives) {
      const target = cloneName(archive.kind, repeat);
      ok(
        !docker(['volume', 'ls', '--format', '{{.Name}}'])
          .split(/\r?\n/)
          .includes(target),
        'Volumen previo, no sobrescribir ' + target,
      );
      docker([
        'volume',
        'create',
        '--label',
        'com.docker.compose.project=' + project + '-restore',
        target,
      ]);
      const digest = docker([
        'run',
        '--rm',
        '--network',
        'none',
        '--entrypoint',
        'sh',
        '--mount',
        'type=volume,source=' + target + ',target=/restore',
        '--mount',
        'type=bind,source=' + backup + ',target=/backup,readonly',
        pgImage,
        '-c',
        'cd /restore && tar --numeric-owner -xzf /backup/' +
          archive.archive +
          ' && ' +
          fileDigestCommand('/restore'),
      ]);
      const equalsSource = digest === archive.fileDigest;
      copy.volumes.push({ kind: archive.kind, target, digest, equalsSource });
      save();
      ok(equalsSource, 'Archivos restaurados diferentes');
    }
    const pg = cloneName('pg', repeat);
    docker([
      'run',
      '-d',
      '--network',
      'none',
      '--name',
      pg,
      '--label',
      'com.docker.compose.project=' + project + '-restore',
      '--mount',
      'type=volume,source=' +
        cloneName('postgres', repeat) +
        ',target=/var/lib/postgresql/data',
      '-e',
      'POSTGRES_USER=core_admin',
      pgImage,
    ]);
    try {
      await readyPg(pg);
      const restored = collect(pg);
      copy.postgres = {
        counts: validate(restored.data),
        tables: restored.tables,
        equalsSource:
          JSON.stringify(restored.tables) ===
          JSON.stringify(receipt.source.tables),
      };
      ok(copy.postgres.equalsSource, 'Manifestación canónica distinta');
    } finally {
      await stop(pg);
      save();
    }
    const broker = cloneName('nats', repeat);
    docker(
      [
        'run',
        '-d',
        '--network',
        'none',
        '--name',
        broker,
        '--label',
        'com.docker.compose.project=' + project + '-restore',
        ...natsConfig.args,
        '--mount',
        'type=volume,source=' +
          cloneName('jetstream', repeat) +
          ',target=/data',
        '--mount',
        'type=bind,source=' +
          repo +
          '/infra/nats/recommendations.conf,target=/etc/nats/nats.conf,readonly',
        natsConfig.image,
        '--config',
        '/etc/nats/nats.conf',
      ],
      natsConfig.env,
    );
    try {
      const state = await readyBroker(broker);
      copy.jetstream = {
        state,
        equalsSource:
          JSON.stringify(state) === JSON.stringify(receipt.source.jetstream),
      };
      ok(copy.jetstream.equalsSource, 'Estado JetStream diferente');
    } finally {
      await stop(broker);
      save();
    }
    const redis = cloneName('redis', repeat);
    docker(
      [
        'run',
        '-d',
        '--network',
        'none',
        '--name',
        redis,
        '--label',
        'com.docker.compose.project=' + project + '-restore',
        ...redisConfig.args,
        '--user',
        'redis',
        '--entrypoint',
        'sh',
        '--mount',
        'type=bind,source=' +
          repo +
          '/infra/redis/recommendations.sh,target=/etc/redis/recommendations.sh,readonly',
        redisConfig.image,
        '/etc/redis/recommendations.sh',
      ],
      redisConfig.env,
    );
    try {
      let ping;
      for (let n = 0; n < 20; n++) {
        try {
          ping = redisPing(redis);
          if (ping === 'PONG') break;
        } catch {}
        await sleep(500);
      }
      ok(ping === 'PONG', 'Redis restaurado frío no listo');
      copy.redis = {
        ping,
        policy:
          'contenedor nuevo sin volumen, persistencia desactivada por configuración aprobada',
      };
    } finally {
      await stop(redis);
      save();
    }
  }
  receipt.twoRestoresVerified = receipt.restores.length === 2;
  console.log('Dos restauraciones completas verificadas');
} catch (error) {
  receipt.error = error.message;
  console.error(error.message);
  process.exitCode = 1;
} finally {
  receipt.finishedAt = new Date().toISOString();
  save();
}
