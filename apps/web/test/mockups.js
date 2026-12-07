import assert from 'node:assert/strict';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import process from 'node:process';
import { preview } from 'vite';
import { startBrowser } from './browser.js';

const output = process.argv[2];
if (!output)
  throw new Error('Indicar un directorio para las capturas de mockups.');
await mkdir(output, { recursive: true });
const server = await preview({ preview: { port: 0 } });
const browser = await startBrowser();
try {
  const base = 'http://127.0.0.1:' + server.httpServer.address().port;
  for (const [role, steps, label] of [
    ['cliente', 8, 'Historial'],
    ['propietario', 6, 'Reapertura'],
    ['administrador', 6, 'Diagnóstico'],
  ]) {
    await browser.navigate(base + '/mockups/?actor=' + role);
    await browser.text(label);
    const count = await browser.evaluate(
      "document.querySelectorAll('.step-list button').length",
    );
    assert.equal(count, steps);
    for (let index = 1; index <= count; index++) {
      await browser.click('.step-list button:nth-child(' + index + ')');
      for (const state of ['correcto', 'rechazo', 'error', 'indisponible']) {
        await browser.fill('.mock-screen select', state);
        assert.equal(
          await browser.evaluate(
            "document.querySelector('.notice').dataset.state",
          ),
          state,
        );
      }
    }
    await browser.click('.step-list button:nth-child(1)');
    await browser.fill('.mock-screen select', 'correcto');
    await browser.screenshot(join(output, role + '.png'));
    await browser.click('.step-list button:nth-child(' + count + ')');
    await browser.fill('.mock-screen select', 'indisponible');
    await browser.screenshot(join(output, role + '-indisponible.png'));
  }
  process.stdout.write('Mockups: 20 pantallas, 80 estados y 6 capturas.\n');
} finally {
  await browser.close();
  await new Promise((resolve) => server.httpServer.close(resolve));
}
