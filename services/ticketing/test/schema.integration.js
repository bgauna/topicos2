import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { migrateVersions } from '@ticketera/contracts/postgres-migrations';
import { startPostgres } from '../../identity/test/support/postgres.js';
import { openTicketingDatabase } from '../src/database.js';
import { migrateTicketing } from '../src/migrations.js';
import { inInventoryUnit } from '../src/unit.js';
import { createBudget } from '@ticketera/contracts/budget';

let stack, migrator, runtime, first;
const id = randomUUID;
const sale = (event, owner = id()) =>
  query('INSERT INTO app.event_sale(event_id, owner_id) VALUES($1,$2)', [
    event,
    owner,
  ]);
const query = async (sql, bind = [], connection = migrator) =>
  (await connection.query(sql, { bind }))[0];
const reject = (operation, code) =>
  expect(operation).rejects.toMatchObject({ original: { code } });
const history = () =>
  query('SELECT name FROM migration."SequelizeMeta" ORDER BY name');

beforeAll(async () => {
  stack = await startPostgres();
  migrator = openTicketingDatabase(stack.ticketingMigrator);
  runtime = openTicketingDatabase(stack.ticketingRuntime);
  await query(
    "INSERT INTO app.g02_pilot(marker) VALUES ('ticketing-before-sequelize')",
  );
  first = await migrateTicketing(migrator);
}, 140_000);

afterAll(async () => {
  try {
    await Promise.all([runtime?.close(), migrator?.close()]);
  } finally {
    stack?.close();
  }
});

it('G14 reintenta la unidad completa después de un 40P01 real y revierte la escritura intermedia', async () => {
  const grant = spawnSync(
    'docker',
    [
      'exec',
      stack.name,
      'psql',
      '-X',
      '-U',
      'core_admin',
      '-d',
      'ticketing_db',
      '-v',
      'ON_ERROR_STOP=1',
      '-c',
      'GRANT SET ON PARAMETER deadlock_timeout TO ticketing_migrator',
    ],
    { encoding: 'utf8' },
  );
  expect(grant.status).toBe(0);
  const original = 'deadlock-original';
  await query('INSERT INTO app.g02_pilot(marker) VALUES ($1)', [original]);
  const key = [81415071, 81415072];
  const rival = await migrator.transaction();
  const locked = Promise.withResolvers();
  const failures = [];
  let attempts = 0;
  const unit = {
    query: migrator.query.bind(migrator),
    transaction: (options, work) =>
      migrator
        .transaction(options, async (transaction) => {
          await migrator.query("SET LOCAL deadlock_timeout='75ms'", {
            transaction,
          });
          return work(transaction);
        })
        .catch((error) => {
          failures.push(error.original?.code);
          throw error;
        }),
  };
  const lock = (value, transaction) =>
    migrator.query('SELECT pg_advisory_xact_lock($1)', {
      bind: [value],
      transaction,
    });
  await lock(key[1], rival);
  const operation = inInventoryUnit(
    unit,
    createBudget(),
    undefined,
    async (sql) => {
      attempts++;
      await sql('SELECT pg_advisory_xact_lock($1)', [key[0]]);
      await sql('UPDATE app.g02_pilot SET marker=$2 WHERE marker=$1', [
        original,
        'deadlock-attempt-' + attempts,
      ]);
      locked.resolve();
      await sql('SELECT pg_advisory_xact_lock($1)', [key[1]]);
    },
  );
  try {
    await locked.promise;
    await lock(key[0], rival);
    const [rows] = await migrator.query(
      "SELECT marker FROM app.g02_pilot WHERE marker LIKE 'deadlock-%'",
      { transaction: rival },
    );
    expect(rows).toEqual([{ marker: original }]);
    await rival.commit();
    await operation;
    expect(failures).toEqual(['40P01']);
    expect(attempts).toBe(2);
    expect(
      await query(
        "SELECT marker FROM app.g02_pilot WHERE marker LIKE 'deadlock-%'",
      ),
    ).toEqual([{ marker: 'deadlock-attempt-2' }]);
  } finally {
    if (!rival.finished) await rival.rollback();
    await operation.catch(() => {});
  }
});

it('G14 trata un 40001 real de una transacción de prueba aislada', async () => {
  const initial = 'serialization-original';
  await query('INSERT INTO app.g02_pilot(marker) VALUES($1)', [initial]);
  const failures = [];
  let attempts = 0;
  const unit = {
    query: migrator.query.bind(migrator),
    transaction: (options, work) => {
      expect(options.isolationLevel).toBe('READ COMMITTED');
      return migrator
        .transaction({ ...options, isolationLevel: 'REPEATABLE READ' }, work)
        .catch((error) => {
          failures.push(error.original?.code);
          throw error;
        });
    },
  };
  await inInventoryUnit(unit, createBudget(), undefined, async (sql) => {
    attempts++;
    const [row] = await sql(
      "SELECT id,marker FROM app.g02_pilot WHERE marker LIKE 'serialization-%'",
    );
    if (attempts === 1)
      await query('UPDATE app.g02_pilot SET marker=$2 WHERE id=$1', [
        row.id,
        'serialization-rival',
      ]);
    return sql('UPDATE app.g02_pilot SET marker=$2 WHERE id=$1 RETURNING id', [
      row.id,
      'serialization-committed',
    ]);
  });
  expect(failures).toEqual(['40001']);
  expect(attempts).toBe(2);
  expect(
    await query(
      "SELECT marker FROM app.g02_pilot WHERE marker LIKE 'serialization-%'",
    ),
  ).toEqual([{ marker: 'serialization-committed' }]);
});

it('preserva piloto y comprueba aplicación única, rollback DDL e historial y reejecución', async () => {
  expect(first).toEqual([
    { name: '001-create-g02-pilot.sql', applied: false },
    { name: '002-create-inventory.sql', applied: true },
    { name: '003-coordinate-sale.sql', applied: true },
    { name: '004-reservation-runtime.sql', applied: true },
    { name: '005-purchase-runtime.sql', applied: true },
    { name: '006-outbox-delivery.sql', applied: true },
    { name: '007-close-sale.sql', applied: true },
    { name: '008-refunds.sql', applied: true },
    { name: '009-mass-admission.sql', applied: true },
    { name: '010-mass-work.sql', applied: true },
  ]);
  expect(await migrateTicketing(migrator)).toEqual(
    first.map((item) => ({ ...item, applied: false })),
  );
  expect(
    await query('SELECT marker FROM app.g02_pilot', [], runtime),
  ).toContainEqual({ marker: 'ticketing-before-sequelize' });
  const initial = await history();
  const directory = await mkdtemp(join(tmpdir(), 'ticketera-g07-ddl-'));
  try {
    const one = join(directory, 'one.sql');
    const two = join(directory, 'two.sql');
    await writeFile(one, 'CREATE TABLE app.g07_probe (id uuid);');
    await writeFile(two, 'SELECT * FROM app.absent_fixture;');
    const batch = [
      ['901-probe.sql', one],
      ['902-probe.sql', two],
    ];
    await reject(migrateVersions(migrator, batch), '42P01');
    expect(await history()).toEqual(initial);
    expect(await query("SELECT to_regclass('app.g07_probe') AS probe")).toEqual(
      [{ probe: null }],
    );
    await writeFile(two, 'DROP TABLE app.g07_probe;');
    expect(
      (await migrateVersions(migrator, batch)).map(({ applied }) => applied),
    ).toEqual([true, true]);
    expect(await history()).toHaveLength(initial.length + 2);
  } finally {
    await rm(directory, { recursive: true });
  }
});

it('aísla bases y separa runtime de migración, apertura y mutación de compromisos', async () => {
  for (const statement of [
    'CREATE TABLE app.denied(id uuid)',
    'SELECT * FROM migration."SequelizeMeta"',
    'DELETE FROM migration."SequelizeMeta"',
    'DELETE FROM app.sale_command',
    "UPDATE app.zone SET zone_code='denied'",
    'UPDATE app.reservation_line SET unit_minor=1',
    'DELETE FROM app.purchase',
    "UPDATE app.payment_attempt SET outcome='REJECTED'",
  ])
    await reject(query(statement, [], runtime), '42501');
  for (const database of ['catalog_db', 'identity_db']) {
    const foreign = openTicketingDatabase({
      ...stack.ticketingRuntime,
      database,
    });
    try {
      await reject(foreign.authenticate(), '42501');
    } finally {
      await foreign.close();
    }
  }
  const event = id();
  await query(
    'INSERT INTO app.event_sale(event_id,owner_id) VALUES($1,$2)',
    [event, id()],
    runtime,
  );
  const zone = id();
  await query(
    "INSERT INTO app.zone(id,event_id,zone_code,mode,price_minor,capacity) VALUES($1,$2,'P','GENERAL',1,0)",
    [zone, event],
    runtime,
  );
  expect(
    await query(
      'SELECT capacity,reserved_count,sold_count FROM app.zone WHERE id=$1',
      [zone],
      runtime,
    ),
  ).toEqual([{ capacity: 0, reserved_count: 0, sold_count: 0 }]);
});

it('protege puerta, nulabilidad, precios, contadores sin overflow y códigos por propietario', async () => {
  const event = id();
  const other = id();
  await reject(sale(event, null), '23502');
  await sale(event);
  await sale(other);
  await reject(sale(event), '23505');
  const before = await query('SELECT * FROM app.event_sale WHERE event_id=$1', [
    event,
  ]);
  const gate = (state, gen, prepared, authorized, evidence) =>
    query(
      'UPDATE app.event_sale SET gate=$2,generation=$3,prepared_revision=$4,authorized_revision=$5,open_evidence=$6 WHERE event_id=$1',
      [event, state, gen, prepared, authorized, evidence],
    );
  for (const args of [
    ['UNKNOWN', 0, null, null, null],
    ['CLOSED', -1, null, null, null],
    ['OPEN', 0, 1, 1, '{}'],
    ['OPEN', 1, null, 1, '{}'],
    ['OPEN', 1, 1, null, '{}'],
    ['OPEN', 1, 1, 2, '{}'],
    ['OPEN', 1, 1, 1, null],
    ['OPEN', 1, 1, 1, 'null'],
  ])
    await reject(gate(...args), '23514');
  expect(
    await query('SELECT * FROM app.event_sale WHERE event_id=$1', [event]),
  ).toEqual(before);
  await gate('OPEN', 1, 1, 1, '{}');
  const put = (target, mode, capacity, reserved, sold, price = '1') =>
    query(
      "INSERT INTO app.zone(id,event_id,zone_code,mode,price_minor,capacity,reserved_count,sold_count) VALUES($1,$2,'A',$3,$4,$5,$6,$7)",
      [id(), target, mode, price, capacity, reserved, sold],
    );
  for (const args of [
    ['UNKNOWN', null, null, null],
    ['GENERAL', null, 0, 0],
    ['GENERAL', 1, null, 0],
    ['GENERAL', 1, 0, null],
    ['GENERAL', -1, 0, 0],
    ['GENERAL', 1, -1, 0],
    ['GENERAL', 1, 0, -1],
    ['GENERAL', 2, 2, 1],
    ['GENERAL', 2147483647, 2147483647, 2147483647],
    ['NUMBERED', 0, null, null],
    ['NUMBERED', null, 0, null],
    ['NUMBERED', null, null, 0],
    ['NUMBERED', null, null, null, '0'],
  ])
    await reject(put(event, ...args), '23514');
  await put(event, 'GENERAL', 2147483647, 2147483646, 1, '9223372036854775807');
  await put(other, 'NUMBERED', null, null, null);
  await reject(put(event, 'NUMBERED', null, null, null), '23505');
  expect(
    await query('SELECT price_minor FROM app.zone WHERE event_id=$1', [event]),
  ).toEqual([{ price_minor: '9223372036854775807' }]);
});

async function addZone(event, mode, zone = id()) {
  await query(
    'INSERT INTO app.zone(id,event_id,zone_code,mode,price_minor,capacity,reserved_count,sold_count) VALUES($1::uuid,$2,($1::uuid)::text,$3,25,$4,$4,$4)',
    [zone, event, mode, mode === 'GENERAL' ? 0 : null],
  );
  return zone;
}
async function addSeat(event, zone, seat = id()) {
  await query(
    "INSERT INTO app.seat(id,event_id,zone_id,seat_code,enabled) VALUES($1,$2,$3,'01',true)",
    [seat, event, zone],
  );
  return seat;
}
async function addReservation(event, state, customer = id()) {
  const reservation = id();
  await query(
    "INSERT INTO app.reservation(id,event_id,customer_id,state,created_at,expires_at) VALUES($1,$2,$3,$4,now(),now()+interval '10 min')",
    [reservation, event, customer, state],
  );
  return [reservation, customer];
}
async function addLine(
  reservation,
  event,
  zone,
  seat,
  mode = 'NUMBERED',
  quantity = 1,
) {
  const line = id();
  await query(
    'INSERT INTO app.reservation_line(id,reservation_id,event_id,zone_id,mode,quantity,price_revision,unit_minor,seat_id) VALUES($1,$2,$3,$4,$5,$6,1,25,$7)',
    [line, reservation, event, zone, mode, quantity, seat],
  );
  return line;
}
async function addPurchase(event, reservation, customer, line) {
  const attempt = id(),
    purchase = id(),
    purchased = id();
  await query(
    "INSERT INTO app.payment_attempt VALUES($1,$2,$3,repeat('0',64),1,'APPROVAL_PATH','APPROVED',now())",
    [attempt, reservation, id()],
  );
  await query(
    'INSERT INTO app.purchase(id,reservation_id,approved_attempt_id,event_id,customer_id,total_minor,confirmed_at) VALUES($1,$2,$3,$4,$5,25,now())',
    [purchase, reservation, attempt, event, customer],
  );
  await query(
    "INSERT INTO app.purchase_line(id,purchase_id,reservation_id,reservation_line_id,quantity,unit_minor,line_minor,description) VALUES($1,$2,$3,$4,1,25,25,'fixture')",
    [purchased, purchase, reservation, line],
  );
  return [purchase, purchased];
}

it('rechaza cruces locales y conserva ocupaciones HELD y SOLD con compromisos válidos', async () => {
  const event = id(),
    other = id();
  await sale(event);
  await sale(other);
  const a = await addZone(event, 'NUMBERED'),
    b = await addZone(event, 'NUMBERED');
  const g = await addZone(event, 'GENERAL'),
    d = await addZone(other, 'NUMBERED');
  const held = await addSeat(event, a),
    sold = await addSeat(event, b),
    foreign = await addSeat(other, d);
  await reject(addSeat(event, a), '23505');
  await reject(addSeat(event, await addZone(other, 'NUMBERED')), '23503');
  await reject(addSeat(event, g), '23503');
  const [r] = await addReservation(event, 'HELD');
  const [s, customer] = await addReservation(event, 'CONFIRMED');
  const heldLine = await addLine(r, event, a, held);
  const soldLine = await addLine(s, event, b, sold);
  const [purchase, purchased] = await addPurchase(event, s, customer, soldLine);
  for (const [args, code] of [
    [[r, event, d, foreign], '23503'],
    [[r, event, a, sold], '23503'],
    [[r, event, a, foreign], '23503'],
    [[r, event, a, null, 'GENERAL'], '23503'],
    [[r, other, d, foreign], '23503'],
    [[r, event, a, null], '23514'],
    [[r, event, a, held, 'NUMBERED', 2], '23514'],
    [[r, event, g, held, 'GENERAL'], '23514'],
    [[r, event, g, null, 'GENERAL', 0], '23514'],
  ])
    await reject(addLine(...args), code);
  await reject(
    query(
      "INSERT INTO app.purchase_line(id,purchase_id,reservation_id,reservation_line_id,quantity,unit_minor,line_minor,description) VALUES($1,$2,$3,$4,1,25,25,'cruce')",
      [id(), purchase, s, heldLine],
    ),
    '23503',
  );
  const occupy = (seat, line, state, bought) =>
    query('INSERT INTO app.seat_occupancy VALUES($1,$2,$3,$4)', [
      seat,
      line,
      state,
      bought,
    ]);
  await reject(occupy(held, soldLine, 'HELD', null), '23503');
  await reject(occupy(held, heldLine, 'HELD', purchased), '23514');
  await reject(occupy(sold, soldLine, 'SOLD', null), '23514');
  await reject(occupy(held, heldLine, 'SOLD', purchased), '23503');
  await occupy(held, heldLine, 'HELD', null);
  await occupy(sold, soldLine, 'SOLD', purchased);
  await reject(occupy(held, heldLine, 'HELD', null), '23505');
  expect(
    await query(
      'SELECT state,purchase_line_id FROM app.seat_occupancy ORDER BY state',
    ),
  ).toEqual([
    { state: 'HELD', purchase_line_id: null },
    { state: 'SOLD', purchase_line_id: purchased },
  ]);
});
