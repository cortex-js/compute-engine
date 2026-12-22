import type { Request } from './worker.js';

type Result = {
  kind: string;
  value?: unknown;
  result?: { value?: unknown; version: string; status: string; prints: string[]; ranges: number[][] };
  prepared?: boolean;
  relinked?: boolean;
  diagnostics?: { site: { range: number[] } }[];
  limit?: string;
  reason?: string;
  compileMs?: number;
  linkMs?: number;
  runMs?: number;
};
type Response = {
  id: number;
  event: 'log' | 'end';
  line: string;
  site: { range: number[] };
  result: Result;
  workerMs: number;
};

function check(condition: unknown, message: string): asserts condition {
  if (!condition) throw Error(message);
}

export async function trial(strict: boolean, rounds: number) {
  const now = () => globalThis.performance.now();
  let worker!: Worker;
  let sequence = 0;
  let generation = 0;
  let ignored = 0;
  const published = new Map<string, unknown>();
  const output = document.createElement('output');
  document.body.append(output);

  async function start() {
    const start = now();
    generation++;
    worker = new Worker(strict ? '/strict.js' : '/worker.js', { type: 'module' });
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(Error('startup timeout')), 15000);
      worker.onerror = (e) => reject(Error(e.message));
      worker.onmessage = ({ data }) => {
        clearTimeout(timer);
        if (data.event === 'ready' && data.jit !== strict) resolve();
        else reject(Error('Unexpected CSP result ' + JSON.stringify(data)));
      };
    });
    return now() - start;
  }

  async function run(
    source: string,
    options: Partial<Omit<Request, 'id' | 'source'>> = {},
    control?: 'stop' | 'supersede' | 'watchdog'
  ) {
    const id = ++sequence;
    const epoch = generation;
    const request: Request = {
      id, source, cell: 'code', revision: 1, precision: 'machine',
      route: 'trial', iterations: 1000000, binding: 1, ...options,
    };
    const lines: string[] = [];
    const ranges: number[][] = [];
    const begin = now();
    return new Promise<{
      result: Result; lines: string[]; ranges: number[][];
      elapsed: number; workerMs: number; renderMs: number;
    }>((resolve, reject) => {
      function finish(result: Result, workerMs = 0, renderMs = 0) {
        clearTimeout(timer);
        resolve({ result, lines, ranges, elapsed: now() - begin, workerMs, renderMs });
      }
      function stop(kind: string) {
        generation++;
        worker.terminate();
        finish({ kind });
      }
      const timer = setTimeout(() => {
        if (control === 'watchdog') stop('timeout');
        else reject(Error('worker timeout'));
      }, control === 'watchdog' ? 250 : 10000);
      worker.onerror = (e) => reject(Error(e.message));
      worker.onmessage = ({ data }: MessageEvent<Response>) => {
        if (generation !== epoch || data.id !== sequence) {
          ignored++;
          return;
        }
        if (data.event === 'log') {
          lines.push(data.line);
          ranges.push(data.site.range);
          if (control === 'stop') stop('stopped');
          return;
        }
        const { result } = data;
        const before = now();
        if (result.kind === 'completed' || result.result?.status === 'ok') {
          const value = result.result ? result.result.value : result.value;
          output.textContent = String(value);
          output.getBoundingClientRect();
          published.set(request.cell, value);
        }
        finish(result, data.workerMs, now() - before);
      };
      worker.postMessage(request);
      // A newer revision is queued in the same task before the reply.
      if (control === 'supersede') {
        sequence++;
        finish({ kind: 'superseded' });
      }
    });
  }

  try {
    const startup = await start();
    if (strict) {
      const refused = await run('print(1)\n2');
      check(refused.result.reason === 'code-generation' && !refused.lines.length, 'CSP');
      return { strictCsp: true };
    }
    const small = 'let a=2*gain\na+1';
    const loop = 'function total(x: real){let t=0\nfor k in 1..10000 { t+=x*k+1 }\nt}\ntotal(gain)';
    const first = await run(small, { gain: 2 });
    check(first.result.value === 5 && first.result.prepared, JSON.stringify(first));
    const second = await run(small, { gain: 4 });
    check(second.result.value === 9 && !second.result.prepared && !second.result.relinked, 'reuse');
    const bad = await run(small, { gain: NaN, binding: 2 });
    check(bad.result.kind === 'link-failure' && published.get('code') === 9, 'bad replacement');
    const recovered = await run(small, { gain: 5 });
    check(recovered.result.value === 11 && recovered.result.relinked === false, 'old link');
    const replaced = await run(small, { gain: 3, binding: 2 });
    check(replaced.result.value === 7 && !replaced.result.prepared && replaced.result.relinked, 'replacement');
    const renewed = await run(small, { gain: 3, binding: 2, revision: 2 });
    check(renewed.result.prepared && renewed.result.value === 7, 'revision');
    const edited = await run('gain+1', { gain: 1, revision: 2 });
    check(edited.result.value === 2 && edited.result.prepared, 'edit');
    const bounded = await run('gain+1', { gain: 1, revision: 2, iterations: 2 });
    check(bounded.result.prepared && bounded.result.value === 2, 'changed limits');
    const other = await run('a+1', { cell: 'other' });
    check(other.result.kind === 'declined', 'private scope');

    const invalid = await run('print(1)\nlet a:real="bad"\na');
    check(invalid.result.kind === 'invalid' && !invalid.lines.length, 'invalid source');
    const third = await run('1/3');
    const exact = await run('1/3', { precision: 50 });
    const again = await run('1/3');
    check(third.result.value === 1 / 3 && again.result.value === 1 / 3 && !again.result.prepared, 'machine');
    check(JSON.stringify(exact.result.result?.value) === '["Rational",1,3]', JSON.stringify(exact));

    const privateCell = 'let a=0\nfunction inc(x:real) scope {a+=x}\ninc(3)\na';
    for (let i = 0; i < 2; i++) {
      const local = await run(privateCell);
      check(local.result.value === 3 && local.result.prepared === (i === 0), 'private activation ' + JSON.stringify(local));
    }
    const effects = 'if false { print(9) }\nfor k in 1..2 { print(k) }\nRuntimeError("bad")\n3';
    const ref = (await run(effects, { route: 'reference' })).result.result;
    const actual = await run(effects);
    check(ref?.status === 'ok' && ref.value === 3 && actual.result.value === ref.value &&
      actual.lines.join() === '1,2' && actual.lines.join() === ref.prints.join() &&
      actual.ranges[0].join() === actual.ranges[1].join() &&
      actual.result.diagnostics?.[0].site.range.join() === ref.ranges[0].join(),
      JSON.stringify({ ref, actual }));
    const unsupported = await run('print(1)\nmax');
    check(unsupported.result.kind === 'declined' && !unsupported.lines.length, 'pre-entry decline');
    const capped = await run('while true {print(1)}', { iterations: 2 });
    check(capped.result.limit === 'iterations' && capped.lines.length === 2, 'iterations');
    const recursion = await run('function f(x: real){if x<=1 {1} else {x*f(x-1)}}\nf(100)');
    check(recursion.result.limit === 'recursion', 'recursion');
    check(published.get('code') === 3, 'failed run replaced output');
    await run('print(99)\n99', {}, 'supersede');
    await run('42');
    check(ignored === 2 && published.get('code') === 42, 'stale events');
    const busy = 'print(7)\nlet x=0\nwhile true {x+=1}';
    const stopped = await run(busy, { iterations: 1e9 }, 'stop');
    check(stopped.result.kind === 'stopped' && stopped.lines.join() === '7', 'stop');
    const driver = globalThis as typeof globalThis & { confirmClose(): Promise<void> };
    const stopRequested = now();
    await driver.confirmClose();
    const stopCloseMs = now() - stopRequested;
    const restart = await start();
    const watchdog = await run(busy, { iterations: 1e9 }, 'watchdog');
    check(watchdog.result.kind === 'timeout' && watchdog.lines.join() === '7' &&
      published.get('code') === 42, 'watchdog');
    const timeoutRequested = now();
    await driver.confirmClose();
    const timeoutCloseMs = now() - timeoutRequested;
    await start();
    const restored = await run('42');
    check(restored.result.prepared && restored.result.value === 42, 'fresh worker');

    const measurements = [];
    for (const source of [small, loop]) {
      const expected = (gain: number) => source === small ? 2 * gain + 1 : 50005000 * gain + 10000;
      const cold = await run(source, { gain: 1 });
      check(cold.result.value === expected(1), JSON.stringify(cold));
      const samples = [];
      for (let i = 0; i <= rounds; i++) {
        const gain = i + 2;
        const routes = ['trial', 'reference'] as const;
        for (const route of i % 2 ? routes : [...routes].reverse()) {
          const response = await run(source, { route, gain });
          const value = route === 'trial' ? response.result.value : response.result.result?.value;
          check(value === expected(gain), JSON.stringify({ gain, route, response }));
          if (route === 'trial')
            check(response.result.kind === 'completed' && response.result.prepared === false &&
              response.result.relinked === false, 'uncached replay');
          else check(response.result.result?.status === 'ok', 'reference failed');
          if (i) samples.push({
            route, ms: response.elapsed, workerMs: response.workerMs, renderMs: response.renderMs,
          });
        }
      }
      measurements.push({ name: source === small ? 'cell' : 'loop', cold, samples });
    }
    return {
      startup, restart, stopMs: stopped.elapsed, stopCloseMs, timeoutCloseMs,
      ignored, tychoCE: ref.version, measurements,
    };
  } finally {
    worker.terminate();
  }
}
