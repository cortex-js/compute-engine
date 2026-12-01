import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import {
  ComputeEngine,
  createKernelPool,
  type KernelPool,
} from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';
import type { Expression } from '../../src/compute-engine';
import type { ExecuteEpsilResult } from '../../src/epsil';

// The `compile` mode of `executeEpsilAsync()` with `parallel` and a real
// worker pool on `ce.workers` (`docs/plans/2026-12-01-ce1255-3-program-runner.md`,
// sections 3, 5 and 10). The workers are Node `worker_threads` running the
// worker entry from source through the tsx loader, as in
// test/compute-engine/kernel-pool.test.ts; two at most, since the shared box
// caps test workers.

const WORKER_URL = pathToFileURL(join(__dirname, '../../src/kernel-worker.ts'));

let pool: KernelPool;
beforeAll(async () => {
  pool = createKernelPool({
    size: 2,
    create: () => {
      const w = new Worker(WORKER_URL, { execArgv: ['--import', 'tsx'] });
      return {
        postMessage: (m: unknown, transfer?: ArrayBuffer[]) =>
          w.postMessage(m, transfer ?? []),
        terminate: () => w.terminate(),
        on: (event, handler) => w.on(event as 'message', handler),
      };
    },
  });
  await pool.prewarm();
}, 60_000);
afterAll(() => pool.dispose());

/** An engine whose worker pool is the pool of the tests. */
function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.workers = pool;
  return ce;
}

/** The route of each statement, with the code of its decline. */
const routesOf = (r: ExecuteEpsilResult) =>
  r.statements.map((s) =>
    s.declined === undefined ? s.route : `${s.route}:${s.declined.code}`
  );

/** The numbers of a value, in order, as floats. */
function numbersOf(value: Expression): number[] {
  const out: number[] = [];
  const walk = (x: unknown): void => {
    if (typeof x === 'number') out.push(x);
    else if (Array.isArray(x)) x.slice(1).forEach(walk);
    else if (typeof x === 'object' && x !== null && 'num' in x)
      out.push(parseFloat((x as { num: string }).num));
  };
  walk(value.N().json);
  return out;
}

/** Whether two lists of floats agree within `1e-12` relative. */
const agree = (a: number[], b: number[]) =>
  a.length === b.length &&
  a.every((x, k) => Math.abs(x - b[k]) <= 1e-12 * Math.max(1, Math.abs(x)));

describe('EXECUTE EPSIL COMPILE — parallel loops on a worker pool', () => {
  // Statements 2 and 4 are loops large enough for the pool; statement 3 is a
  // comprehension and statement 7 a loop whose accumulators depend on each
  // other (the compiler keeps it in order); statement 9 is too small for the
  // pool. The loop at 1e5 passes was compared once with the interpreter
  // (`N()` of the interpreted value), within 1e-14 relative: the interpreter
  // takes seconds for it.
  const source = [
    'let n = 200000',
    'let s = 0',
    'parallel for k in 1..n { s += sin(0.001 * k) * cos(0.0003 * k) + sqrt(k + 0.5) }',
    'let ys = [sqrt(k + 0.5) * sin(0.001 * k) parallel for k in 1..n]',
    'let L = [0, 0, 0]',
    'parallel for k in 1..n { L[1 + Mod(k, 3)] += sqrt(k + 0.25) }',
    'let u = 0',
    'let v = 0',
    'parallel for k in 1..n { u += sqrt(k + 0.5); v += u }',
    'let w = 0',
    'parallel for k in 1..100 { w += sqrt(k + 0.5) }',
    '(s, L, v, w)',
  ].join('\n');

  test('the loops run on the pool, with the values of the synchronous compile mode', async () => {
    const ce = engine();
    const r = await executeEpsilAsync(ce, source, {
      mode: 'compile',
      parallel: true,
    });
    const syncCe = new ComputeEngine();
    const sync = executeEpsil(syncCe, source, { mode: 'compile' });
    expect(routesOf(r)).toEqual(Array(12).fill('compiled'));
    expect(routesOf(sync)).toEqual(Array(12).fill('compiled'));
    expect(numbersOf(r.value)).toHaveLength(6);
    expect(agree(numbersOf(r.value), numbersOf(sync.value))).toBe(true);
    // The values bound on the engine, the list of the comprehension too.
    for (const name of ['s', 'ys', 'L', 'v', 'w'])
      expect(
        agree(
          numbersOf(ce.box(name).evaluate()),
          numbersOf(syncCe.box(name).evaluate())
        )
      ).toBe(true);
    expect(numbersOf(ce.box('ys').evaluate())).toHaveLength(200000);

    const loops = r.statements.map((s) => s.loops);
    expect(loops[2]).toEqual([
      expect.objectContaining({ passes: 200000, route: 'pool' }),
    ]);
    expect(loops[5]).toEqual([
      expect.objectContaining({ passes: 200000, route: 'pool' }),
    ]);
    // The compiler keeps the loop in order: it reports no run.
    expect(loops[8] ?? []).toEqual([]);
    // Too few passes for the pool: the cost decision keeps it on the
    // calling thread.
    expect(loops[10]).toEqual([
      expect.objectContaining({
        passes: 100,
        route: 'calling-thread',
        reason: 'estimated-cost',
      }),
    ]);
    // With a pool, no loop reports `no-pool`.
    expect(
      r.statements
        .flatMap((s) => s.loops ?? [])
        .some((l) => l.reason === 'no-pool')
    ).toBe(false);
  });

  test('a statement that does not compile is interpreted, and the loops after it run on the pool', async () => {
    const program = [
      'let s = 0',
      'let t = "a" + 1',
      'parallel for k in 1..200000 { s += sqrt(k + 0.5) }',
      's',
    ].join('\n');
    const r = await executeEpsilAsync(engine(), program, {
      mode: 'compile',
      parallel: true,
    });
    const sync = executeEpsil(new ComputeEngine(), program, {
      mode: 'compile',
    });
    expect(routesOf(r)).toEqual(routesOf(sync));
    expect(routesOf(r)[1]).toBe('interpreted:static-type-error');
    expect(r.statements[2].route).toBe('compiled');
    expect(r.statements[2].loops).toEqual([
      expect.objectContaining({ passes: 200000, route: 'pool' }),
    ]);
    expect(agree(numbersOf(r.value), numbersOf(sync.value))).toBe(true);
  });

  test('timeLimitMs stops a loop on the pool in a statement after the first', async () => {
    const start = Date.now();
    const r = await executeEpsilAsync(
      engine(),
      'let s = 0\nparallel for k in 1..2000000000 { s += sqrt(k + 0.5) }\ns',
      { mode: 'compile', parallel: true, timeLimitMs: 200 }
    );
    expect(r.value.operator).toBe('Error');
    expect(r.value.op2.toString()).toBe('"timeout"');
    expect(Date.now() - start).toBeLessThan(2000);
  });

  test('timeLimitMs stops a compiled statement after the first with no pool', async () => {
    const start = Date.now();
    const r = await executeEpsilAsync(
      new ComputeEngine(),
      'let s = 0\nparallel for k in 1..3000000000 { s += sqrt(k + 0.5) }\ns',
      { mode: 'compile', timeLimitMs: 200 }
    );
    expect(r.value.operator).toBe('Error');
    expect(r.value.op2.toString()).toBe('"timeout"');
    expect(Date.now() - start).toBeLessThan(2000);
  });
});
