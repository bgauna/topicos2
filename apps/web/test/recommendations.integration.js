import { randomBytes, randomUUID } from 'node:crypto';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterAll, beforeAll, expect, it } from 'vitest';
import { coreProject } from '../../../infra/core-project.js';
import { startBrowser, until } from './browser.js';

let core, browser, web, gateway;
const output = 'reports/recommendations';
const owner = randomUUID();
const theatre = randomUUID();
const music = randomUUID();

function seed() {
  core.sql(
    'catalog_db',
    `INSERT INTO app.event
    (id,owner_id,title,description,category,organizer,venue,starts_at,display_tz,state)
    VALUES ('${theatre}','${owner}','Teatro del Sur','Función de prueba','teatro',
      'Butaca','Sala Sur',clock_timestamp()+interval '4 days','America/Argentina/Buenos_Aires','PUBLISHED'),
      ('${music}','${owner}','Música del Río','Concierto de prueba','música',
      'Butaca','Sala Río',clock_timestamp()+interval '5 days','America/Argentina/Buenos_Aires','PUBLISHED');
    INSERT INTO app.participant(event_id,position,name)
    VALUES ('${theatre}',1,'Elenco de prueba'), ('${music}',1,'Banda de prueba')`,
  );
  core.sql(
    'ticketing_db',
    `INSERT INTO app.event_sale
    (event_id,owner_id,generation,gate,prepared_revision,authorized_revision,open_evidence)
    VALUES ('${theatre}','${owner}',1,'OPEN',1,1,'{}'),
      ('${music}','${owner}',1,'OPEN',1,1,'{}');
    INSERT INTO app.zone (id,event_id,zone_code,mode,price_minor,capacity,reserved_count,sold_count)
    VALUES ('${randomUUID()}','${theatre}','Platea','GENERAL',250000,100,0,0),
      ('${randomUUID()}','${music}','Platea','GENERAL',250000,100,0,0)`,
  );
}

beforeAll(async () => {
  core = coreProject('ticketera-recommendations-' + randomUUID().slice(0, 8), {
    recommendations: true,
  });
  core.start({ beforeServices: seed });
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

async function register() {
  const account = {
    email: randomUUID() + '@example.invalid',
    password: randomBytes(24).toString('base64url'),
  };
  const response = await globalThis.fetch(gateway + '/api/v1/auth/register', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Connection: 'close' },
    body: JSON.stringify(account),
  });
  expect(response.status).toBe(201);
  return account;
}

async function click(label) {
  await until(
    () =>
      browser.evaluate(`(() => {
      const node = [...document.querySelectorAll('button,a')]
        .find(element => !element.disabled && element.textContent.trim() === ${JSON.stringify(label)});
      if (!node) return false;
      node.click();
      return true;
    })()`),
    'Control no disponible: ' + label,
  );
}

async function login(account) {
  await browser.text('Iniciá sesión');
  await browser.fill('[name=email]', account.email);
  await browser.fill('[name=password]', account.password);
  await browser.click('form button[type=submit]');
  await browser.text('Mis recomendaciones');
}

async function add(category) {
  await browser.fill('[name=category]', category);
  await click('Agregar categoría');
  await click('Guardar preferencias');
}

async function firstCard(title) {
  await until(
    () =>
      browser.evaluate(
        `document.querySelector('.event-card h3')?.textContent === ${JSON.stringify(title)}`,
      ),
    'El primer evento recomendado no es ' + title,
  );
}

it('5.1 personaliza mediante APIs reales y mantiene la identidad al navegar y degradar', async () => {
  const a = await register();
  const b = await register();
  await browser.navigate(web + '/recomendaciones');
  await login(a);
  await until(
    async () => {
      const state = await browser.evaluate(`(() => {
      if (document.body.textContent.includes('Selección inicial')) return true;
      [...document.querySelectorAll('button')].find(x =>
        x.textContent.trim() === 'Volver a consultar recomendaciones')?.click();
      return false;
    })()`);
      return state;
    },
    'No se activó la proyección académica de Recommendations.',
    35_000,
  );
  await browser.screenshot(join(output, '01-inicio-en-frio.png'));
  await add(' TEATRO ');
  await browser.text('Preferencias guardadas.');
  await browser.text('Ranking personalizado');
  await firstCard('Teatro del Sur');
  await browser.click('.event-card summary');
  await browser.text('Preferencias elegidas');
  await browser.screenshot(join(output, '02-rank-teatro.png'));
  await browser.click('.event-card a');
  await browser.text('Elegí tu entrada');
  await browser.text('La disponibilidad se confirma al reservar.');
  await click('Recomendaciones');
  await browser.text('Quitar teatro');

  // Retiene una respuesta real incluso tras abortar el fetch del primer actor.
  await browser.evaluate(`(() => {
    const original = window.fetch.bind(window);
    window.fetch = async (path, config) => {
      if (path !== '/api/v1/recommendations') return original(path, config);
      window.fetch = original;
      const response = await original(path, config);
      return new Promise(resolve => { window.releaseOldRanking = () => resolve(response); });
    };
  })()`);
  await click('Guardar preferencias');
  await until(
    () => browser.evaluate('typeof window.releaseOldRanking === "function"'),
    'No se retuvo la respuesta real.',
  );
  await click('Cerrar sesión');
  await browser.evaluate(
    `history.pushState(null, '', '/recomendaciones'); dispatchEvent(new PopStateEvent('popstate'));`,
  );
  await login(b);
  await browser.evaluate('window.releaseOldRanking()');
  await browser.text('Selección inicial');
  await browser.text('Todavía no elegiste categorías.');
  expect(
    await browser.evaluate(
      `document.body.textContent.includes('Quitar teatro')`,
    ),
  ).toBe(false);
  await add('MÚSICA');
  await browser.text('Preferencias guardadas.');
  await firstCard('Música del Río');
  await browser.screenshot(join(output, '03-rank-musica.png'));
  await click('Quitar música');
  await add('categoría-inexistente');
  await until(
    () =>
      browser.evaluate(
        `!!document.querySelector('#preferences-title ~ [role=alert]')`,
      ),
    'El rechazo del propietario no se mostró.',
  );
  await click('Volver a consultar preferencias');
  await browser.text('Quitar música');
  await firstCard('Música del Río');
  await click('Vaciar preferencias');
  await browser.text('Preferencias vaciadas.');
  await browser.text('Selección inicial');
  core.sql(
    'identity_db',
    `UPDATE app.users SET auth_version=auth_version+1 WHERE email='${b.email}'`,
  );
  await click('Guardar preferencias');
  await browser.text('La sesión anterior venció.');
  expect(
    await browser.evaluate(`document.querySelectorAll('.event-card').length`),
  ).toBe(0);
  await login(a);
  await browser.text('Quitar teatro');
  await firstCard('Teatro del Sur');

  // En el piloto todos los candidatos pasan a estar en el pasado.
  core.sql(
    'recommendations_db',
    `BEGIN;
    UPDATE app.projected_catalog SET starts_at=clock_timestamp()-interval '1 day'
    WHERE generation=(SELECT active FROM app.projection_control WHERE singleton);
    UPDATE app.projection_control SET epoch=epoch+1 WHERE singleton;
    COMMIT`,
  );
  await click('Eventos');
  await click('Recomendaciones');
  await browser.text('Todavía no hay eventos para recomendar.');
  await browser.screenshot(join(output, '05-lista-vacia.png'));

  core.compose('stop', 'recommendations');
  await click('Eventos');
  await click('Recomendaciones');
  await browser.text('El servicio no está disponible temporalmente.');
  expect(
    await browser.evaluate(`document.querySelectorAll('.event-card').length`),
  ).toBe(0);
  await browser.screenshot(join(output, '04-indisponibilidad.png'));
}, 150_000);
