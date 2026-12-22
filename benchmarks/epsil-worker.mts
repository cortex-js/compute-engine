/** In-memory Chromium worker, with a sibling Tycho checkout as reference. */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { loadavg } from 'node:os';
// oxlint-disable-next-line no-restricted-imports -- Development-only browser bundle.
import { build } from 'esbuild';
// oxlint-disable-next-line no-restricted-imports -- Development-only browser driver.
import { chromium } from 'playwright-core';
import type { trial } from './workers/epsil/trial.js';

const root = resolve(process.argv[2] ?? '../tycho');
const rounds = process.argv.includes('--smoke') ? 1 : 9;
const dir = resolve('benchmarks/workers/epsil');
const options = { bundle: true, write: false, format: 'esm', platform: 'browser' } as const;
const worker = await build({
  ...options,
  stdin: {
    contents: await readFile(resolve(dir, 'reference.js'), 'utf8'),
    resolveDir: resolve(root, 'src/graph-paper/notebook'),
  },
  alias: { 'trial-worker': resolve(dir, 'worker.ts') },
});
const client = await build({ ...options, entryPoints: [resolve(dir, 'trial.ts')] });
const browser = await chromium.launch();
try {
  const context = await browser.newContext({ serviceWorkers: 'block' });
  // All responses are local. The two worker URLs differ only in CSP.
  await context.route('**/*', async (route) => {
    const { pathname, origin } = new URL(route.request().url());
    if (origin !== 'https://trial.invalid') return route.abort();
    if (pathname === '/') return route.fulfill({ contentType: 'text/html', body: '<!doctype html><body>' });
    const script = pathname === '/client.js' ? client : worker;
    await route.fulfill({
      contentType: 'text/javascript',
      headers: {
        'Content-Security-Policy': pathname === '/strict.js'
          ? "script-src 'self'" : "script-src 'self' 'unsafe-eval'",
      },
      body: script.outputFiles[0].text,
    });
  });
  const page = await context.newPage();
  const closed: Promise<void>[] = [];
  page.on('worker', (w) => {
    closed.push(new Promise<void>((resolve) => w.once('close', () => resolve())));
  });
  await page.exposeFunction('confirmClose', async () => {
    const event = closed.shift();
    if (!event) throw Error('Missing worker');
    let timer: ReturnType<typeof setTimeout> | undefined;
    try {
      await Promise.race([
        event,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(Error('Worker did not close')), 5000);
        }),
      ]);
    } finally {
      clearTimeout(timer);
    }
  });
  page.on('pageerror', (e) => console.error(e));
  await page.goto('https://trial.invalid/');
  console.log({ node: process.version, chromium: browser.version(), rounds, load: loadavg() });
  for (const strict of [false, true]) {
    const result = await page.evaluate(async ({ strict, rounds }) => {
      const url = '/client.js';
      const module: { trial: typeof trial } = await import(url);
      return module.trial(strict, rounds);
    }, { strict, rounds });
    console.log(JSON.stringify(result));
  }
  console.log({ load: loadavg() });
} finally {
  await browser.close();
}
