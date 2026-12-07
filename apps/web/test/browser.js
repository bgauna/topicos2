import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { Buffer } from 'node:buffer';
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';
import process from 'node:process';
import { setTimeout as delay } from 'node:timers/promises';

export async function until(action, message, ms = 12_000) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    const result = await action();
    if (result) return result;
    await delay(60);
  }
  throw new Error(message);
}

async function chromeBin() {
  if (process.env.CHROME_BIN) return process.env.CHROME_BIN;
  const locations =
    process.platform === 'win32'
      ? [
          'C:/Program Files/Google/Chrome/Application/chrome.exe',
          'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        ]
      : ['/usr/bin/google-chrome', '/usr/bin/chromium'];
  for (const path of locations) {
    try {
      await access(path);
      return path;
    } catch {
      /* buscar la otra instalación conocida */
    }
  }
  throw new Error('Configurar CHROME_BIN con el ejecutable Chromium local.');
}

export async function startBrowser() {
  const executable = await chromeBin();
  const prefix = join(tmpdir(), 'ticketera-chrome-');
  const profile = await mkdtemp(prefix);
  const child = spawn(
    executable,
    [
      '--headless=new',
      '--window-size=1280,920',
      '--remote-debugging-address=127.0.0.1',
      '--remote-debugging-port=0',
      '--no-first-run',
      '--disable-extensions',
      '--disable-background-networking',
      '--user-data-dir=' + profile,
      ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
      'about:blank',
    ],
    { stdio: 'ignore', windowsHide: true },
  );
  const stop = async () => {
    child.kill();
    if (
      resolve(profile).startsWith(resolve(prefix)) &&
      resolve(profile).startsWith(resolve(tmpdir()) + sep)
    )
      await rm(profile, {
        recursive: true,
        force: true,
        maxRetries: 4,
        retryDelay: 300,
      }).catch(() => {});
  };
  let socket;
  try {
    const port = await until(
      async () => {
        try {
          return Number(
            (await readFile(join(profile, 'DevToolsActivePort'), 'utf8')).split(
              '\n',
            )[0],
          );
        } catch {
          return 0;
        }
      },
      'Chromium no abrió el canal local.',
      25_000,
    );
    const pages = await globalThis
      .fetch('http://127.0.0.1:' + port + '/json/list')
      .then((value) => value.json());
    socket = new globalThis.WebSocket(
      pages.find(({ type }) => type === 'page').webSocketDebuggerUrl,
    );
    await once(socket, 'open');
    let counter = 0;
    const pending = new Map();
    socket.addEventListener('message', ({ data }) => {
      const { id, result, error } = JSON.parse(data);
      if (pending.has(id)) {
        const { resolve, reject } = pending.get(id);
        pending.delete(id);
        if (error) reject(new Error(error.message));
        else resolve(result);
      }
    });
    const send = (method, params = {}) => {
      const id = ++counter;
      const result = Promise.withResolvers();
      pending.set(id, result);
      socket.send(JSON.stringify({ id, method, params }));
      return result.promise;
    };
    const evaluate = async (expression) => {
      const result = await send('Runtime.evaluate', {
        expression,
        returnByValue: true,
        awaitPromise: true,
      });
      if (result.exceptionDetails) {
        const kind = result.exceptionDetails.exception?.className ?? 'Error';
        const description =
          result.exceptionDetails.exception?.description?.split('\n')[0] ?? '';
        const syntax = kind === 'SyntaxError' ? ' ' + description : '';
        throw new Error(
          'Falló la acción de prueba en Chromium (' + kind + ').' + syntax,
        );
      }
      return result.result.value;
    };
    await send('Emulation.setDeviceMetricsOverride', {
      width: 1280,
      height: 920,
      deviceScaleFactor: 1,
      mobile: false,
    });
    return {
      evaluate,
      async navigate(url) {
        await send('Page.navigate', { url });
        await until(
          () =>
            evaluate(
              `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`,
            ),
          'La página no terminó de cargar.',
        );
      },
      click: (selector) =>
        evaluate(
          `document.querySelector(${JSON.stringify(selector)}).click(); true`,
        ),
      fill: (selector, value) =>
        evaluate(`(() => {
        const field = document.querySelector(${JSON.stringify(selector)});
        field.value = ${JSON.stringify(value)};
        field.dispatchEvent(new Event('input', { bubbles: true }));
        field.dispatchEvent(new Event('change', { bubbles: true }));
      })()`),
      text: (text) =>
        until(
          () =>
            evaluate(
              `document.body.innerText.includes(${JSON.stringify(text)})`,
            ),
          'Texto no visible: ' + text,
        ),
      async screenshot(path) {
        await evaluate('document.fonts.ready.then(() => true)');
        const {
          cssContentSize: { width, height },
        } = await send('Page.getLayoutMetrics');
        const { data } = await send('Page.captureScreenshot', {
          format: 'png',
          fromSurface: true,
          captureBeyondViewport: true,
          clip: { x: 0, y: 0, width, height, scale: 1 },
        });
        await writeFile(path, Buffer.from(data, 'base64'));
      },
      async close() {
        socket.close();
        await stop();
      },
    };
  } catch (error) {
    socket?.close();
    await stop();
    throw error;
  }
}
