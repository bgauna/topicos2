import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { coreProject } from '../../../infra/core-project.js';
import { startBrowser, until } from './browser.js';

let core, browser, web, gateway;
const output = process.env.CORE_EVIDENCE_DIR || 'reports/core';
const fetch = globalThis.fetch;
const provisioning = (label) => ({
  email: label + '@example.invalid',
  password: randomBytes(24).toString('base64url'),
});

async function call(path, { method = 'GET', body, token, key } = {}) {
  try {
    const result = await fetch(gateway + '/api/v1' + path, {
      method,
      headers: {
        Connection: 'close',
        ...(token ? { Authorization: 'Bearer ' + token } : {}),
        ...(key ? { 'Idempotency-Key': key } : {}),
        ...(body ? { 'Content-Type': 'application/json' } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
    });
    return { status: result.status, body: await result.json() };
  } catch (cause) {
    throw new Error('Falló la consulta de prueba ' + method + ' ' + path, {
      cause,
    });
  }
}
async function login(account, path, land, target = browser) {
  await target.navigate(web + path);
  await target.text('Iniciá sesión');
  await target.fill('[name=email]', account.email);
  await target.fill('[name=password]', account.password);
  await target.click('form button[type=submit]');
  await target.text(land);
}
async function go(path, hint) {
  await browser.navigate(web + path);
  await browser.text(hint);
}
async function clickText(text, target = browser) {
  await until(
    () =>
      target.evaluate(`(() => {
    const control = [...document.querySelectorAll('button'), ...document.querySelectorAll('a')]
      .find(x => !x.disabled && x.textContent.trim() === ${JSON.stringify(text)});
    if (!control) return false;
    control.click();
    return true;
  })()`),
    'Control no disponible: ' + text,
  );
}
async function route(pattern) {
  return until(async () => {
    const path = await browser.evaluate('location.pathname');
    return pattern.test(path) ? path : null;
  }, 'Navegación incompleta.');
}
const problems = () =>
  browser.evaluate(
    `[...document.querySelectorAll('[role=alert]')].map(x => x.textContent.trim())`,
  );

beforeAll(async () => {
  core = coreProject(undefined, { allowActivation: true });
  core.start();
  web = core.origin('web', 4173);
  gateway = core.origin('gateway', 3000);
  browser = await startBrowser();
  await mkdir(output, { recursive: true });
}, 440_000);
afterAll(async () => {
  try {
    await browser?.close();
  } finally {
    core?.stop();
  }
}, 90_000);

it('III actualiza Waiting Room de forma independiente y conserva la base y los otros servicios', async () => {
  const previous = core.inspect('waiting-room');
  const peers = ['identity', 'ticketing', 'gateway'];
  const snapshots = peers.map((name) => core.inspect(name));
  const marker = core.sql(
    'waiting_room_db',
    'WITH inserted AS (INSERT INTO app.queue(event_id) VALUES(gen_random_uuid()) RETURNING event_id) SELECT event_id FROM inserted',
  );
  core.rebuildWaitingRoom('block-3-compatible-b');
  const current = core.inspect('waiting-room');
  expect(current.version).toBe('block-3-compatible-b');
  expect(current.container).not.toBe(previous.container);
  expect(current.image).not.toBe(previous.image);
  expect(peers.map((name) => core.inspect(name))).toEqual(snapshots);
  expect(core.sql('waiting_room_db', 'SELECT event_id FROM app.queue')).toBe(
    marker,
  );
}, 90_000);

it('G18–G23 recorre las vistas reales, actualiza solo Catalog y coteja persistencia', async () => {
  const artist = provisioning('owner');
  const client = provisioning('buyer');
  const other = provisioning('stranger');
  const visitor = provisioning('another-client');
  const owner = await call('/auth/register', { method: 'POST', body: artist });
  expect(owner.status).toBe(201);
  const stranger = await call('/auth/register', {
    method: 'POST',
    body: other,
  });
  expect(stranger.status).toBe(201);
  expect(
    (await call('/auth/register', { method: 'POST', body: visitor })).status,
  ).toBe(201);
  const ownerId = owner.body.id;
  await login(core.admin, '/sesion', 'Administración');
  await browser.text(ownerId);
  await browser.evaluate(
    `[...document.querySelectorAll('tbody tr')].find(row => row.textContent.includes(${JSON.stringify(ownerId)})).querySelector('button').click()`,
  );
  await clickText('Promover a Event Owner');
  await browser.text('Cuenta promovida a Event Owner.');
  await browser.screenshot(join(output, 'administracion.png'));
  const adminToken = (
    await call('/auth/login', { method: 'POST', body: core.admin })
  ).body.token;
  expect(
    (
      await call('/admin/users/' + stranger.body.id + '/role', {
        method: 'PATCH',
        token: adminToken,
        body: { role: 'EVENT_OWNER' },
      })
    ).status,
  ).toBe(200);
  await clickText('Cerrar sesión');

  await login(artist, '/sesion', 'Gestión de eventos');
  await clickText('Crear evento');
  await browser.text('Nuevo evento');
  for (const [name, value] of Object.entries({
    title: 'Noches en el Planetario',
    description: 'Concierto de demostración del Core.',
    category: 'Música',
    venue: 'Sala Norte',
    organizer: 'Ciclo Butaca',
    participants: 'Orquesta de cámara',
    starts_at: '2027-03-12T21:00:00-03:00',
  }))
    await browser.fill('[name=' + name + ']', value);
  await clickText('Guardar evento');
  const eventPath = await route(/^\/gestion\/[a-f0-9-]{36}$/);
  const eventId = eventPath.split('/').at(-1);
  await browser.text('Revisión de configuración 0');
  await browser.fill('[name=zone_code]', 'GENERAL A');
  await browser.fill('[name=capacity]', '5');
  await browser.fill('[name=price]', '8500.00');
  await clickText('Guardar inventario');
  await browser.text('Configuración guardada.');
  await browser.text('Revisión de configuración 1');
  await browser.fill('[name=zone_code]', 'PLATEA');
  await browser.fill('[name=zone_mode]', 'NUMBERED');
  await browser.fill('[name=seat_codes]', 'A07\nA08');
  await browser.fill('[name=price]', '9450.00');
  await clickText('Guardar inventario');
  await browser.text('Revisión de configuración 2');
  async function operate(action, lostReply = false) {
    if (lostReply)
      await browser.evaluate(`(() => {
      const original = window.fetch.bind(window);
      window.fetch = async (path, config) => {
        const result = await original(path, config);
        if (String(path).includes('/operations/') && config?.method === 'PUT' && result.status === 202) {
          window.fetch = original;
          throw new Error('respuesta de coordinación descartada');
        }
        return result;
      };
    })()`);
    await until(
      () =>
        browser.evaluate(`(async () => {
        const field = document.querySelector('[name=operation]');
        const choice = [...(field?.options ?? [])].find(option =>
          option.value === ${JSON.stringify(action)} && !option.disabled
        );
        if (!choice) return false;
        field.value = choice.value;
        field.dispatchEvent(new Event('change', { bubbles: true }));
        await Promise.resolve();
        const submit = field.form?.querySelector('button[type=submit]');
        if (!submit || submit.disabled || field.value !== choice.value) return false;
        submit.click();
        return true;
      })()`),
      'Operación no disponible: ' + action,
    );
    if (lostReply) await browser.text('Se cortó la conexión');
    await browser.text('Referencia de operación');
    await until(
      async () => {
        if (
          await browser.evaluate(
            "document.body.innerText.includes('Operación completada')",
          )
        )
          return true;
        await browser.evaluate(
          "(() => { const form = document.querySelector('[name=operation_ref]')?.form; if (form && !form.querySelector('[type=submit]').disabled) form.requestSubmit(); })()",
        );
        return false;
      },
      'No se completó la operación ' +
        action +
        ': ' +
        JSON.stringify(await problems()),
      25_000,
    );
  }
  await operate('PUBLISH');
  await browser.text('Puerta de venta abierta');
  await operate('TEMPORARY_CLOSE');
  await browser.text('Puerta de venta cerrada');
  await operate('REOPEN', true);
  await browser.text('Puerta de venta abierta');
  const editableZone = await until(
    () =>
      browser.evaluate(
        `[...document.querySelectorAll('[name=zone_id] option')].find(option => option.textContent === 'GENERAL A')?.value`,
      ),
    'Falta la zona gestionada.',
  );
  await browser.fill('[name=zone_id]', editableZone);
  await browser.fill('[name=capacity]', '6');
  await clickText('Proponer cambio estructural');
  await operate('CRITICAL_INVENTORY_CHANGE');
  await browser.text('6 de capacidad');
  await browser.screenshot(join(output, 'propietario.png'));
  await clickText('Cerrar sesión');
  await login(other, eventPath, 'Este recurso no está disponible');
  expect(
    await browser.evaluate("!document.querySelector('[name=title]')"),
  ).toBe(true);
  await clickText('Cerrar sesión');

  await go('/registro', 'Creá tu cuenta');
  await browser.fill('[name=email]', client.email);
  await browser.fill('[name=password]', client.password);
  await clickText('Crear cuenta');
  await browser.text('Cuenta creada.');
  await login(client, '/sesion', 'Noches en el Planetario');
  const credentials = await call('/auth/login', {
    method: 'POST',
    body: client,
  });
  expect(credentials.status).toBe(200);
  const token = credentials.body.token;
  expect((await call('/auth/session', { token })).body.role).toBe('CLIENT');
  expect((await call('/admin/users', { token })).status).toBe(403);
  expect((await call('/owner/events/' + eventId, { token })).status).toBe(403);
  await clickText('Ver evento y entradas');
  await browser.text('Elegí tu entrada');
  const zone = await until(
    () =>
      browser.evaluate(
        `[...document.querySelectorAll('[name=zone] option')].find(option => option.textContent.includes('PLATEA'))?.value`,
      ),
    'Platea no disponible.',
  );
  await browser.fill('[name=zone]', zone);
  const seat = await until(
    () =>
      browser.evaluate(
        `[...document.querySelectorAll('[name=seat] option')].find(option => option.textContent === 'A08')?.value`,
      ),
    'Asiento no disponible.',
  );
  await browser.fill('[name=seat]', seat);
  await clickText('Reservar');
  await browser.text('Tu reserva');
  const reservation = await route(/^\/reservas\/[a-f0-9-]{36}$/);
  await browser.text('Confirmar pago simulado');
  await browser.evaluate(`(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (path, ...args) => {
      const response = await original(path, ...args);
      if (String(path).endsWith('/confirmation') && response.status === 201) throw new Error('respuesta descartada por la prueba');
      return response;
    };
  })()`);
  await clickText('Confirmar pago simulado');
  await browser.text('Se cortó la conexión');
  await browser.text('El resultado aún no está confirmado.');
  expect(
    await browser.evaluate(
      "localStorage.length === 0 && sessionStorage.length === 1 && !Object.values(sessionStorage).join('').includes('eyJ')",
    ),
  ).toBe(true);
  await login(visitor, reservation, 'Este recurso no está disponible');
  expect(await browser.evaluate('sessionStorage.length')).toBe(1);
  expect(
    await browser.evaluate(
      "!document.body.innerText.includes('Compra confirmada')",
    ),
  ).toBe(true);
  await login(client, reservation, 'Compra confirmada');
  expect(
    await browser.evaluate(
      'localStorage.length === 0 && sessionStorage.length === 0',
    ),
  ).toBe(true);
  await clickText('Ver mis entradas');
  await clickText('Ver detalle de entrada');
  await browser.text('Detalle de entrada');
  await browser.screenshot(join(output, 'cliente.png'));

  async function selectZone(label) {
    const id = await until(
      () =>
        browser.evaluate(`[...document.querySelectorAll('[name=zone]:not(:disabled) option')]
      .find(option => option.textContent.includes(${JSON.stringify(label)}) && !option.disabled)?.value`),
      'Zona sin disponibilidad: ' + label,
    );
    await browser.fill('[name=zone]', id);
  }
  await clickText('Eventos');
  await clickText('Ver evento y entradas');
  await selectZone('PLATEA');
  const availability = (await call('/events/' + eventId + '/availability'))
    .body;
  const numbered = availability.zones.find(({ mode }) => mode === 'NUMBERED');
  const seatId = numbered.seats.find(({ seat_code }) => seat_code === 'A07').id;
  await browser.fill('[name=seat]', seatId);
  const visitorToken = (
    await call('/auth/login', { method: 'POST', body: visitor })
  ).body.token;
  expect(
    (
      await call('/events/' + eventId + '/reservations', {
        method: 'POST',
        token: visitorToken,
        body: {
          lines: [
            {
              zone_id: numbered.id,
              mode: 'NUMBERED',
              seat_id: seatId,
              quantity: 1,
              price: numbered.price,
              price_revision: numbered.price_revision,
            },
          ],
        },
      })
    ).status,
  ).toBe(201);
  await clickText('Reservar');
  await browser.text('La selección ya no está disponible.');
  expect(
    await browser.evaluate(
      "!document.body.innerText.includes('Compra confirmada')",
    ),
  ).toBe(true);

  await clickText('Actualizar disponibilidad');
  await selectZone('GENERAL A');
  const ownerToken = (
    await call('/auth/login', { method: 'POST', body: artist })
  ).body.token;
  const inventoryPath = '/owner/events/' + eventId + '/inventory';
  const currentInventory = (await call(inventoryPath, { token: ownerToken }))
    .body;
  expect(
    (
      await call(inventoryPath, {
        token: ownerToken,
        method: 'PUT',
        body: {
          expected_revision: currentInventory.revision,
          zones: [{ zone_code: 'GENERAL A', price: '8600.00' }],
        },
      })
    ).status,
  ).toBe(200);
  await clickText('Reservar');
  await browser.text('El precio cambió.');
  await clickText('Actualizar disponibilidad');
  await selectZone('GENERAL A');
  await clickText('Reservar');
  const declinedPath = await route(/^\/reservas\/[a-f0-9-]{36}$/);
  await browser.text('Confirmar pago simulado');
  await browser.fill('[name=scenario]', 'DECLINE_PATH');
  await browser.evaluate(`(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (path, cfg) => {
      if (String(path).endsWith('/confirmation')) {
        const content = JSON.stringify([cfg.headers['Idempotency-Key'], cfg.body]);
        if (!window.testPending) {
          window.testPending = content;
          throw new Error('fallo antes de enviar');
        }
        window.testSameAttempt = window.testPending === content;
      }
      const reply = await original(path, cfg);
      if (String(path).includes('/attempts/')) window.testAttemptMissing = reply.status === 404;
      return reply;
    };
  })()`);
  await clickText('Confirmar pago simulado');
  await browser.text('Se cortó la conexión');
  await clickText('Consultar estado');
  await until(
    () => browser.evaluate('window.testAttemptMissing === true'),
    'El backend no devolvió intento ausente.',
  );
  await browser.text('El resultado aún no está confirmado.');
  await clickText('Repetir el mismo intento');
  await browser.text('Pago simulado rechazado.');
  expect(await browser.evaluate('window.testSameAttempt === true')).toBe(true);
  await browser.evaluate('sessionStorage.clear()');
  await login(client, declinedPath, 'El resultado aún no está confirmado.');
  expect(
    await browser.evaluate(
      "![...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'Confirmar pago simulado')",
    ),
  ).toBe(true);
  const expiredId = declinedPath.split('/').at(-1);
  core.sql(
    'ticketing_db',
    "UPDATE app.reservation SET created_at=clock_timestamp()-interval '2 seconds',expires_at=clock_timestamp()-interval '1 second' WHERE id='" +
      expiredId +
      "'",
  );
  await until(
    async () =>
      (await call('/reservations/' + expiredId, { token })).body.state ===
      'EXPIRED',
    'El expirador no actualizó la reserva.',
  );
  await clickText('Consultar estado');
  await browser.text('La reserva venció. No se emitieron entradas.');

  const who = (await call('/auth/session', { token })).body;
  expect(who.id).toMatch(/^[0-9a-f-]{36}$/);
  core.sql(
    'identity_db',
    "UPDATE app.users SET auth_version=auth_version+1 WHERE id='" +
      who.id +
      "'",
  );
  await clickText('Historial de entradas');
  await browser.text('La sesión anterior venció.');
  process.stdout.write(
    'Recorridos Chromium concluidos con sesión vigente comprobada y vencimiento detectado.\n',
  );

  const readCount = (db, table) =>
    Number(core.sql(db, 'SELECT count(*) FROM app.' + table));
  expect(readCount('identity_db', 'users')).toBe(5);
  expect(readCount('catalog_db', 'event')).toBe(1);
  expect(readCount('ticketing_db', 'purchase')).toBe(1);
  expect(readCount('ticketing_db', 'ticket')).toBe(1);
  const purchaseId = core.sql('ticketing_db', 'SELECT id FROM app.purchase');
  expect((await call('/events/' + eventId)).body.title).toBe(
    'Noches en el Planetario',
  );
  await login(core.admin, '/administracion', 'Cuentas, eventos, ventas');
  await clickText('Ventas');
  await browser.text(purchaseId);
  await until(
    () =>
      browser.evaluate(
        `[...document.querySelectorAll('tbody tr')].length === 1`,
      ),
    'La vista administrativa no conserva una compra en el historial.',
  );
  await browser.click(
    '[aria-label="Consultas administrativas"] button:nth-child(2)',
  );
  await browser.text('Noches en el Planetario');
  await clickText('Diagnóstico');
  await browser.text('Diagnóstico disponible');
  const identityBefore = core.inspect('identity');
  const catalogBefore = core.inspect('catalog');
  process.stdout.write(
    'Persistencia inicial cotejada. Comienza la actualización independiente de Catalog.\n',
  );
  core.compose('stop', 'catalog');
  expect((await call('/events/' + eventId)).status).toBe(503);
  expect(
    (await call('/auth/login', { method: 'POST', body: client })).status,
  ).toBe(200);
  const admin = (
    await call('/auth/login', { method: 'POST', body: core.admin })
  ).body.token;
  expect(
    (await call('/admin/operations', { token: admin })).body,
  ).toMatchObject({ status: 'PARTIAL', catalog: null });
  await clickText('Actualizar consulta');
  await browser.text('Diagnóstico parcial');
  await browser.text('Sin datos del servicio.');
  core.rebuildCatalog('core-compatible-b');
  const catalogAfter = core.inspect('catalog');
  expect(catalogAfter.version).toBe('core-compatible-b');
  expect(catalogAfter.container).not.toBe(catalogBefore.container);
  expect(catalogAfter.image).not.toBe(catalogBefore.image);
  expect(core.inspect('identity')).toEqual(identityBefore);
  const recovered = await call('/events/' + eventId);
  expect(recovered.status).toBe(200);
  expect(recovered.body.title).toBe('Noches en el Planetario');
  await clickText('Actualizar consulta');
  await browser.text('Diagnóstico disponible');
  expect(readCount('catalog_db', 'event')).toBe(1);
  expect(readCount('ticketing_db', 'purchase')).toBe(1);
  process.stdout.write(
    JSON.stringify({
      catalogBefore,
      catalogAfter,
      identityBefore,
      persisted: { users: 5, events: 1, purchases: 1, tickets: 1 },
    }) + '\n',
  );
}, 180_000);

it('III Chromium recorre búsqueda, modalidad masiva, dos clientes SSE, compra y devolución reales', async () => {
  const owner = provisioning('mass-owner'),
    a = provisioning('mass-a'),
    b = provisioning('mass-b'),
    c = provisioning('mass-c');
  const admin = (
    await call('/auth/login', { method: 'POST', body: core.admin })
  ).body.token;
  const ownerId = (
    await call('/auth/register', { method: 'POST', body: owner })
  ).body.id;
  expect(
    (
      await call('/admin/users/' + ownerId + '/role', {
        method: 'PATCH',
        body: { role: 'EVENT_OWNER' },
        token: admin,
      })
    ).status,
  ).toBe(200);
  for (const account of [a, b, c])
    expect(
      (await call('/auth/register', { method: 'POST', body: account })).status,
    ).toBe(201);
  const ownerToken = (
    await call('/auth/login', { method: 'POST', body: owner })
  ).body.token;
  const buyerToken = (await call('/auth/login', { method: 'POST', body: a }))
    .body.token;
  const otherToken = (await call('/auth/login', { method: 'POST', body: b }))
    .body.token;
  const outsiderToken = (await call('/auth/login', { method: 'POST', body: c }))
    .body.token;
  const created = await call('/owner/events', {
    method: 'POST',
    token: ownerToken,
    body: {
      title: 'Feria escalable',
      description: 'Ensayo funcional de venta masiva.',
      category: 'Teatro',
      organizer: 'Circuito masivo',
      venue: 'Sala Sur',
      starts_at: '2027-11-01T20:00:00-03:00',
      display_tz: 'America/Argentina/Buenos_Aires',
      participants: ['Elenco sintético'],
    },
  });
  expect(created.status).toBe(201);
  const event = created.body.id,
    eventPath = '/events/' + event;
  expect(
    (
      await call('/owner/events/' + event + '/inventory', {
        method: 'PUT',
        token: ownerToken,
        body: {
          expected_revision: '0',
          zones: [
            {
              zone_code: 'GENERAL',
              mode: 'GENERAL',
              capacity: 1,
              price: '10.00',
            },
          ],
        },
      })
    ).status,
  ).toBe(200);
  const operation = randomUUID();
  expect(
    (
      await call('/owner/events/' + event + '/operations/' + operation, {
        method: 'PUT',
        token: ownerToken,
        body: { operation: 'PUBLISH', expected_revision: '1', payload: {} },
      })
    ).status,
  ).toBe(202);
  await until(
    async () =>
      (await call(eventPath + '/availability')).body.status === 'OPEN',
    'Publicación no completada',
    25000,
  );
  await login(core.admin, '/administracion', 'Cuentas, eventos, ventas');
  await clickText('Eventos');
  await browser.text('Feria escalable');
  await browser.evaluate(
    `[...document.querySelectorAll('tbody tr')].find(row=>row.textContent.includes('Feria escalable')).querySelector('button').click()`,
  );
  await browser.text('Estado CONVENTIONAL');
  await browser.fill('[name=queue_capacity]', '2');
  await clickText('Activar venta masiva');
  await until(
    async () =>
      (await call('/admin/events/' + event + '/mass-sale', { token: admin }))
        .body.mode === 'MASS',
    'Modalidad masiva no activada',
    25000,
  );
  await clickText('Consultar modalidad');
  await browser.text('Estado MASS');
  await browser.screenshot(join(output, 'iii-modalidad.png'));
  const second = await startBrowser();
  async function loginEvent(account, target, expected = 'Venta masiva') {
    await login(account, '/sesion', 'Feria escalable', target);
    await target.evaluate(
      `document.querySelector('a[href="/eventos/${event}"]').click()`,
    );
    await target.text(expected);
  }

  const fixtureFence = randomUUID();
  try {
    // Retiene temporalmente la guarda del reconciliador para observar la cola real antes de emitir los turnos.
    core.sql(
      'waiting_room_db',
      `UPDATE app.queue SET fence='${fixtureFence}',lease_until=clock_timestamp()+interval '120 seconds' WHERE event_id='${event}'`,
    );
    await login(a, '/sesion', 'Feria escalable');
    await browser.fill('[name=category]', 'Teatro');
    await browser.fill('[name=organizer]', 'Circuito masivo');
    await clickText('Buscar eventos');
    await browser.text('Feria escalable');
    await browser.evaluate(
      `[...document.querySelectorAll('article')].find(row=>row.textContent.includes('Feria escalable')).querySelector('a').click()`,
    );
    await browser.text('Venta masiva');
    await clickText('Ingresar a la cola');
    await browser.text('Tu posición 1');
    await browser.text('Actualización en vivo');
    await clickText('Reconectar');
    await browser.text('Tu posición 1');
    await loginEvent(b, second);
    await clickText('Ingresar a la cola', second);
    await second.text('Tu posición 2');
    await second.text('Actualización en vivo');
    await browser.screenshot(join(output, 'iii-cola-a.png'));
    await second.screenshot(join(output, 'iii-cola-b.png'));
    expect(
      (
        await call(eventPath + '/queue', {
          method: 'POST',
          token: outsiderToken,
        })
      ).status,
    ).toBe(429);
    expect(
      (await call(eventPath + '/queue/me', { token: outsiderToken })).status,
    ).toBe(404);
    await clickText('Cerrar sesión', second);
    await loginEvent(c, second);
    expect(
      await second.evaluate(
        "!document.body.innerText.includes('Tu posición 2')",
      ),
    ).toBe(true);
    await clickText('Ingresar a la cola', second);
    await second.text('La sala de espera está llena');
    await clickText('Cerrar sesión', second);
    await loginEvent(b, second, 'Tu posición 2');
    const zone = (await call(eventPath + '/availability')).body.zones[0];
    expect(
      (
        await call(eventPath + '/reservations', {
          method: 'POST',
          token: buyerToken,
          body: {
            lines: [
              {
                zone_id: zone.id,
                mode: 'GENERAL',
                quantity: 1,
                price: zone.price,
                price_revision: zone.price_revision,
              },
            ],
          },
        })
      ).status,
    ).toBe(409);
    core.sql(
      'waiting_room_db',
      `UPDATE app.queue SET fence=NULL,lease_until=NULL,dispatch_at=clock_timestamp(),next_check_at=clock_timestamp() WHERE event_id='${event}' AND fence='${fixtureFence}'`,
    );
    await browser.text('Turno vigente');
    await second.text('Turno vigente');
    await browser.fill('[name=zone]', zone.id);
    await browser.evaluate(`(() => {
      const send=window.fetch.bind(window);
      window.fetch=async (path,cfg)=>{
        const reply=await send(path,cfg);
        if (String(path).endsWith('/mass-sale/reservation-requests') && reply.status===202) {
          window.fetch=send;
          throw new Error('respuesta de recepción perdida en la prueba');
        }
        return reply;
      };
    })()`);
    await clickText('Reservar');
    await browser.text('Resultado incierto');
    await clickText('Repetir la misma solicitud');
    await browser.text('Reserva confirmada');
    await clickText('Confirmar pago simulado');
    await browser.text('Compra confirmada');
    await browser.screenshot(join(output, 'iii-compra.png'));
    const workReference = await browser.evaluate(
      `[...document.querySelectorAll('p')].find(p=>/^Referencia [a-f0-9-]{36}$/.test(p.textContent.trim())).textContent.trim().split(' ')[1]`,
    );
    await until(
      async () =>
        (await call(eventPath + '/queue/me', { token: buyerToken })).body
          .state === 'COMPLETED',
      'El turno de la compra no terminó',
      15000,
    );
    await second.fill('[name=zone]', zone.id);
    await clickText('Reservar', second);
    await until(
      async () =>
        await second.evaluate(
          "document.body.innerText.includes('CONFLICT') || document.body.innerText.includes('no está disponible')",
        ),
      'No se presentó el rechazo por falta de inventario',
      25000,
    );
    await clickText('Actualizar disponibilidad', second);
    await second.text('El inventario consultado está agotado.');
    await clickText('Cerrar sesión', second);
    await loginEvent(c, second);
    await clickText('Ingresar a la cola', second);
    await second.text('Turno vigente');
    const permit = (
      await call(eventPath + '/queue/me', { token: outsiderToken })
    ).body;
    expect(permit.state).toBe('TURNED');
    // Adelanta solo el reloj efectivo del permiso de la fixture; el reconciliador real publica su caducidad.
    core.sql(
      'ticketing_db',
      `UPDATE app.mass_permit SET valid_until=clock_timestamp() WHERE turn_id='${permit.turn_id}'`,
    );
    await second.text('Tu turno venció.');
    expect(
      (await call(eventPath + '/queue/me', { token: outsiderToken })).body
        .state,
    ).toBe('EXPIRED');
    await second.screenshot(join(output, 'iii-turno-vencido.png'));
    await loginEvent(a, browser);
    await browser.click('details summary');
    await browser.fill('[name=work_reference]', workReference);
    await clickText('Recuperar trabajo');
    await browser.text('Compra confirmada');
    await clickText('Ver mis entradas');
    await clickText('Ver detalle de entrada');
    const ticketPath = await route(/^\/mis-entradas\/[a-f0-9-]{36}$/);
    const ticket = ticketPath.split('/').at(-1);
    expect(
      (await call('/tickets/' + ticket + '/refunds', { token: otherToken }))
        .status,
    ).toBe(404);
    await browser.evaluate(`(() => {
      const send=window.fetch.bind(window);
      window.fetch=async (path,cfg)=>{
        const reply=await send(path,cfg);
        if (String(path).endsWith('/refunds') && cfg?.method==='POST' && reply.status===201) {
          window.fetch=send;
          throw new Error('respuesta de devolución perdida en la prueba');
        }
        return reply;
      };
    })()`);
    await clickText('Solicitar devolución');
    await browser.text('Se cortó la conexión');
    await clickText('Repetir solicitud de devolución');
    await browser.text('Estado Pendiente');
    const history = (
      await call('/tickets/' + ticket + '/refunds', { token: buyerToken })
    ).body;
    expect(history.items).toHaveLength(1);
    await browser.screenshot(join(output, 'iii-devolucion-pendiente.png'));
    await login(
      core.admin,
      '/administracion',
      'Cuentas, eventos, ventas',
      second,
    );
    await clickText('Devoluciones', second);
    await second.text(ticket);
    await clickText('Aprobar devolución', second);
    await second.text('Resolución registrada.');
    expect(
      (
        await call('/admin/refunds/' + history.items[0].id + '/decision', {
          method: 'POST',
          token: admin,
          body: { decision: 'APPROVE', reason: 'ELIGIBLE' },
        })
      ).body.state,
    ).toBe('APPROVED');
    await clickText('Consultar devolución y entrada');
    await browser.text('Estado Aprobada');
    await browser.text('Invalidada');
    expect(
      (await call('/me/tickets/' + ticket, { token: buyerToken })).body.state,
    ).toBe('INVALIDATED');
    await browser.screenshot(join(output, 'iii-devolucion-aprobada.png'));
    async function conventionalTicket(title, startsAt, token) {
      const result = await call('/owner/events', {
        method: 'POST',
        token: ownerToken,
        body: {
          title,
          description: 'Prueba de devoluciones.',
          category: 'Teatro',
          organizer: 'Circuito masivo',
          venue: 'Sala Sur',
          starts_at: startsAt,
          display_tz: 'America/Argentina/Buenos_Aires',
          participants: ['Elenco sintético'],
        },
      });
      expect(result.status).toBe(201);
      const id = result.body.id,
        route = '/owner/events/' + id;
      expect(
        (
          await call(route + '/inventory', {
            method: 'PUT',
            token: ownerToken,
            body: {
              expected_revision: '0',
              zones: [
                {
                  zone_code: 'GENERAL',
                  mode: 'GENERAL',
                  capacity: 1,
                  price: '10.00',
                },
              ],
            },
          })
        ).status,
      ).toBe(200);
      expect(
        (
          await call(route + '/operations/' + randomUUID(), {
            method: 'PUT',
            token: ownerToken,
            body: { operation: 'PUBLISH', expected_revision: '1', payload: {} },
          })
        ).status,
      ).toBe(202);
      await until(
        async () =>
          (await call('/events/' + id + '/availability')).body.status ===
          'OPEN',
        'Evento de devolución no publicado',
        25000,
      );
      const zone = (await call('/events/' + id + '/availability')).body
        .zones[0];
      const hold = await call('/events/' + id + '/reservations', {
        method: 'POST',
        token,
        body: {
          lines: [
            {
              zone_id: zone.id,
              mode: 'GENERAL',
              quantity: 1,
              price: zone.price,
              price_revision: zone.price_revision,
            },
          ],
        },
      });
      expect(hold.status).toBe(201);
      const purchase = await call(
        '/reservations/' + hold.body.id + '/confirmation',
        {
          method: 'POST',
          token,
          key: randomUUID(),
          body: {
            attemptRef: randomUUID(),
            contractVersion: 1,
            simulationCase: 'APPROVAL_PATH',
          },
        },
      );
      expect(purchase.status).toBe(201);
      const tickets = (await call('/me/tickets', { token })).body.items;
      const entry = tickets.find((x) => x.purchase_id === purchase.body.id);
      expect(entry).toBeDefined();
      return entry.id;
    }
    const near = await conventionalTicket(
      'Función con plazo vencido',
      new Date(Date.now() + 12 * 3600000).toISOString(),
      outsiderToken,
    );
    await login(c, '/mis-entradas/' + near, 'Detalle de entrada');
    await clickText('Solicitar devolución');
    await browser.text('El plazo de devolución ha vencido.');
    expect(
      (await call('/tickets/' + near + '/refunds', { token: outsiderToken }))
        .body.items,
    ).toHaveLength(0);
    await browser.screenshot(join(output, 'iii-devolucion-fuera-plazo.png'));
    const far = await conventionalTicket(
      'Función con devolución rechazada',
      new Date(Date.now() + 10 * 86400000).toISOString(),
      outsiderToken,
    );
    await login(c, '/mis-entradas/' + far, 'Detalle de entrada');
    await clickText('Solicitar devolución');
    await browser.text('Estado Pendiente');
    await clickText('Actualizar consulta', second);
    await second.text(far);
    await clickText('Rechazar devolución', second);
    await second.text('Resolución registrada.');
    await clickText('Consultar devolución y entrada');
    await browser.text('Estado Rechazada');
    expect(
      (await call('/me/tickets/' + far, { token: outsiderToken })).body.state,
    ).toBe('ACTIVE');
    await browser.screenshot(join(output, 'iii-devolucion-rechazada.png'));

    expect(
      await browser.evaluate(
        "localStorage.length===0 && !Object.values(sessionStorage).join('').includes('eyJ')",
      ),
    ).toBe(true);
  } finally {
    core.sql(
      'waiting_room_db',
      `UPDATE app.queue SET fence=NULL,lease_until=NULL WHERE event_id='${event}' AND fence='${fixtureFence}'`,
    );
    await second.close();
  }
}, 180000);
