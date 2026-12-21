import { Worker } from 'node:worker_threads';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { ComputeEngine, createKernelPool } from '../../../../src/compute-engine';
import type { KernelPool } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { createJavaScriptRuntime } from '../../../../src/runtime';
import type { StoredJavaScript } from '../../../../src/runtime';
import type { BroadcastInputs } from '../../../../src/compute-engine/compilation/broadcast';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { CancellationError } from '../../../../src/common/interruptible';
import { makeEngine } from '../../ir-slice-oracle';

// The batch and asynchronous members of a result of the profile `ir`
// (`ir/adapter.ts`): `broadcast()`, `broadcastAsync()`, `willUsePool()`,
// `runAsync()` and `willParallelize()`, built by the generic functions of
// the existing compiler. Each cell of a batch is the value of `run()` at that
// cell, and the batch has the shape and layout of the batch of the existing
// compiler for the same inputs.

type Json = unknown;
type JsResult = CompilationResult<'javascript'>;

const ce = makeEngine();
const box = (json: Json, engine: ComputeEngine = ce): Expression =>
  engine.box(json as never);

function ir(json: Json, options: Record<string, unknown> = {}): JsResult {
  const r = compile(box(json), {
    profile: 'ir',
    fallback: false,
    ...options,
  } as never) as JsResult;
  expect(r.profile).toBe('ir');
  return r;
}

const xs = new Float64Array([-1.5, 0, 0.5, 2]);
const ys = new Float64Array([0.25, -3]);
const D = [1.5, -2, 4];

// Each program, the inputs of a `cells` batch (or `undefined`) and of a
// `grid` batch, the options of `compile()` and those of `broadcast()`.
const PROGRAMS: [
  string,
  Json,
  BroadcastInputs | undefined,
  BroadcastInputs,
  object,
  { outputs?: number; indexes?: string[] },
][] = [
  [
    'a scalar of two inputs',
    ['Add', ['Power', 'x', 2], ['Multiply', ['Sin', 'y'], 'x']],
    { x: xs, y: new Float64Array([1, 2, 3, 4]) },
    { x: xs, y: ys },
    {},
    {},
  ],
  [
    'a shared list read by At',
    ['Add', ['At', 'D', 1], ['Multiply', 'x', ['At', 'D', 3]]],
    { x: xs, D },
    { x: xs, D: new Float64Array(D) },
    {},
    {},
  ],
  [
    'a reduction and the Length of a shared list',
    [
      'Add',
      ['Length', 'D'],
      ['Multiply', 'x', ['Sum', ['At', 'D', 'k'], ['Limits', 'k', 1, 3]]],
    ],
    { x: xs, D },
    { x: xs, D },
    {},
    {},
  ],
  [
    'an index axis',
    ['Add', ['At', 'D', ['Add', 'n', 1]], 'x'],
    undefined,
    { x: xs, n: 3, D },
    {},
    { indexes: ['n'] },
  ],
  [
    'a boolean column',
    ['If', 'p', 'x', ['Negate', 'x']],
    { x: xs, p: [true, false, false, true] },
    { x: xs, p: [true, false] },
    {},
    {},
  ],
  [
    'a list of two values, with two outputs per cell',
    ['List', 'x', ['Multiply', 2, 'y']],
    { x: xs, y: xs },
    { x: xs, y: ys },
    {},
    { outputs: 2 },
  ],
  [
    'a vars entry that reads the inputs object',
    ['Add', 'x', ['Multiply', 2, 'u']],
    { x: xs, u: new Float64Array([1, 2, 3, 4]) },
    { x: xs, u: ys },
    { vars: { u: '_.u' } },
    {},
  ],
  [
    'a complex input in the complex mode',
    ['Multiply', 'Z', 'x'],
    { x: xs, Z: new Float64Array([1, 2, 3, 4]) },
    { x: xs, Z: ys },
    { mode: 'complex' },
    {},
  ],
];

/** The inputs of cell `c` of a batch, as `broadcast()` reads them (`D` is
 * the shared list). */
function cellInputs(
  inputs: BroadcastInputs,
  layout: 'cells' | 'grid',
  c: number,
  indexes: string[] = []
): Record<string, unknown> {
  const vars: Record<string, unknown> = {};
  let rest = c;
  for (const [name, v] of Object.entries(inputs)) {
    if (name === 'D') {
      vars[name] = Array.from(v as ArrayLike<number>);
      continue;
    }
    if (indexes.includes(name)) {
      vars[name] = rest % (v as number);
      rest = Math.floor(rest / (v as number));
      continue;
    }
    const col = v as ArrayLike<number | boolean>;
    if (layout === 'cells') vars[name] = col[c];
    else {
      vars[name] = col[rest % col.length];
      rest = Math.floor(rest / col.length);
    }
  }
  return vars;
}

function numberOf(v: unknown): number {
  if (typeof v === 'number') return v;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const z = v as { re?: number; im?: number } | null;
  if (typeof z?.re === 'number' && z.im === 0) return z.re;
  return NaN;
}

const runOf = (r: JsResult) => r.run as (v: unknown) => unknown;

describe('broadcast() of the profile ir', () => {
  test.each(PROGRAMS)('%s', (_, json, cells, grid, options, bopts) => {
    const r = ir(json, options);
    const m = bopts.outputs ?? 1;
    const batches: ['cells' | 'grid', BroadcastInputs][] = [['grid', grid]];
    if (cells !== undefined) batches.push(['cells', cells]);
    for (const [layout, inputs] of batches) {
      const got = r.broadcast!(inputs, { layout, ...bopts });
      for (let c = 0; c < got.length / m; c++) {
        const value = runOf(r)(cellInputs(inputs, layout, c, bopts.indexes));
        const want = m === 1 ? [value] : (value as unknown[]);
        for (let k = 0; k < m; k++) {
          const w = numberOf(want[k]);
          if (Number.isNaN(w)) expect(got[m * c + k]).toBeNaN();
          else expect(got[m * c + k]).toBeCloseTo(w, 12);
        }
      }
      // No program of the list gives NaN in every cell.
      expect(got.some((v) => !Number.isNaN(v))).toBe(true);
      // With `out`: the same values, written into the caller's array.
      const out = new Float64Array(got.length + 2).fill(-7);
      expect(r.broadcast!(inputs, { layout, out, ...bopts })).toBe(out);
      expect(Array.from(out.subarray(0, got.length))).toEqual(Array.from(got));
      expect(Array.from(out.subarray(got.length))).toEqual([-7, -7]);
    }
  });

  test('a Loop over its iterationBudget is a NaN cell, and the count is reset per cell', () => {
    const json = [
      'Block',
      ['Declare', 's', { dict: { value: 0 } }],
      [
        'Loop',
        ['Assign', 's', ['Add', 's', 'x']],
        ['Element', 'k', ['Range', 1, 'n']],
      ],
      's',
    ];
    const r = ir(json, { iterationBudget: 10 });
    const inputs = { x: 2, n: new Float64Array([5, 20, 10, 3]) };
    const got = Array.from(r.broadcast!(inputs));
    expect(got).toEqual([10, NaN, 20, 6]);
    expect(got).toEqual(
      Array.from(compile(box(json), { iterationBudget: 10 }).broadcast!(inputs))
    );
    expect(runOf(r)({ x: 2, n: 4 })).toBe(8);
  });

  test('a timeout in a cell stops the batch: broadcast() throws it, as run() does', () => {
    const r = ir(['Sum', ['Multiply', 'k', 'x'], ['Limits', 'k', 1, 'n']]);
    const inputs = { x: new Float64Array(2000).fill(1), n: 100_000 };
    expect(() => ce.withTimeLimit(5, () => r.broadcast!(inputs))).toThrow(
      CancellationError
    );
    expect(() => ce.withTimeLimit(5, () => runOf(r)({ x: 1, n: 1e9 }))).toThrow(
      CancellationError
    );
  });

  test('a cells batch with columns of different lengths throws as the existing one', () => {
    const json = ['Add', 'x', 'y'];
    const inputs = { x: xs, y: ys };
    expect(() => ir(json).broadcast!(inputs)).toThrow(
      (() => {
        try {
          compile(box(json)).broadcast!(inputs);
        } catch (e) {
          return (e as Error).message;
        }
        return 'no error';
      })()
    );
  });

  test("the mode 'bigint' refuses a batch with the existing error", async () => {
    const json = ['Add', 'n', 1];
    const r = ir(json, { mode: 'bigint' });
    const old = compile(box(json), { mode: 'bigint' });
    const message = (f: () => unknown) => {
      try {
        f();
      } catch (e) {
        return (e as Error).message;
      }
      return 'no error';
    };
    const inputs = { n: new Float64Array([1, 2]) };
    expect(message(() => r.broadcast!(inputs))).toBe(
      message(() => old.broadcast!(inputs))
    );
    expect(message(() => r.broadcast!(inputs))).toMatch(/mode `"bigint"`/);
    await expect(r.broadcastAsync!(inputs)).rejects.toThrow(/mode `"bigint"`/);
    expect(r.willUsePool!(1e6)).toBe(false);
  });

  test('a lambda has no batch member', () => {
    const r = ir(['Function', ['Add', 'u', 1], 'u']);
    expect(r.calling).toBe('lambda');
    expect(r.broadcast).toBeUndefined();
    expect(r.runAsync).toBeUndefined();
  });

  test('the stored result loads with loadBroadcast() and gives the same array', () => {
    const r = ir(['Add', ['At', 'D', 2], ['Multiply', 'x', 'y']]);
    const stored = JSON.parse(JSON.stringify(r)) as StoredJavaScript;
    const inputs = { x: xs, y: new Float64Array([1, 2, 3, 4]), D };
    const batch = createJavaScriptRuntime().loadBroadcast(stored);
    expect(Array.from(batch(inputs))).toEqual(Array.from(r.broadcast!(inputs)));
    expect(Array.from(batch({ x: xs, y: ys, D }, { layout: 'grid' }))).toEqual(
      Array.from(r.broadcast!({ x: xs, y: ys, D }, { layout: 'grid' }))
    );
  });
});

describe('runAsync() of the profile ir', () => {
  test('resolves to the value of run(), with no parallel loop', async () => {
    const r = ir(['Sum', ['Multiply', 'k', 'x'], ['Limits', 'k', 1, 10]]);
    expect(await r.runAsync!({ x: 2 })).toBe(
      (r.run as (v: unknown) => unknown)({ x: 2 })
    );
    expect(await r.runAsync!({ x: 2 })).toBe(110);
    expect(r.willParallelize!()).toBe(false);
    expect(r.willParallelize!(1e9)).toBe(false);
  });
});

const WORKER_URL = pathToFileURL(join(__dirname, '../../../../src/kernel-worker.ts'));

describe('broadcastAsync() of the profile ir with a pool', () => {
  let pool: KernelPool;
  const engine = makeEngine();

  beforeAll(async () => {
    pool = createKernelPool({
      create: () => {
        const w = new Worker(WORKER_URL, { execArgv: ['--import', 'tsx'] });
        return {
          postMessage: (m: unknown, transfer?: ArrayBuffer[]) =>
            w.postMessage(m, transfer ?? []),
          terminate: () => w.terminate(),
          on: (event, handler) => w.on(event as 'message', handler),
        };
      },
      size: 1,
    });
    engine.workers = pool;
    await pool.prewarm();
  }, 60_000);

  afterAll(() => pool.dispose());

  const big = Float64Array.from({ length: 100_000 }, (_, i) => i / 1000 - 50);

  test('a shippable result runs on the pool and gives the array of broadcast()', async () => {
    const json = ['Add', ['At', 'D', 2], ['Multiply', ['Sin', 'x'], 'x']];
    const r = compile(box(json, engine), {
      profile: 'ir',
      fallback: false,
    }) as JsResult;
    expect(r.shippable).toBe(true);
    expect(r.willUsePool!(100_000)).toBe(true);
    const inputs = { x: big, D };
    const res = await r.broadcastAsync!(inputs);
    expect(res.route).toBe('pool');
    expect(res.done).toBe(100_000);
    expect(Array.from(res.out)).toEqual(Array.from(r.broadcast!(inputs)));
  }, 30_000);

  test('a worker refreshes once per task and rechecks columns (CE-3492)', async () => {
    // Count in the actual worker. Output parity alone also passes if the
    // worker ignores the optional preparation program on its load message.
    const calls = new Int32Array(new SharedArrayBuffer(4));
    const bootstrap = `
      import { workerData } from 'node:worker_threads';
      const sin = Math.sin;
      Math.sin = x => { Atomics.add(workerData, 0, 1); return sin(x); };
      await import(${JSON.stringify(WORKER_URL.href)});
    `;
    const loads: boolean[] = [];
    const counted = createKernelPool({
      size: 1,
      create: () => {
        const w = new Worker(new URL('data:text/javascript,' + encodeURIComponent(bootstrap)), {
          execArgv: ['--import', 'tsx'],
          workerData: calls,
        });
        return {
          postMessage: (m: unknown, transfer?: ArrayBuffer[]) => {
            const msg = m as { type: string; frame?: unknown };
            if (msg.type === 'load') loads.push(!!msg.frame);
            w.postMessage(m, transfer ?? []);
          },
          terminate: () => w.terminate(),
          on: (event, handler) => w.on(event as 'message', handler),
        };
      },
    });
    const ce = makeEngine();
    ce.workers = counted;
    try {
      const r = compile(box(['Add', 'x', ['Sin', 't']], ce), {
        frameInputs: ['t'], fallback: false,
      });
      await counted.prewarm();
      for (const t of [big, 0.25, big, 1.5]) {
        const before = Atomics.load(calls, 0);
        const result = await r.broadcastAsync!({ x: big, t }, { chunk: 25000 });
        expect(result.route).toBe('pool');
        expect(result.done).toBe(big.length);
        expect(Atomics.load(calls, 0) - before).toBe(t === big ? big.length : 4);
        expect(result.out).toEqual(big.map((x, i) =>
          x + Math.sin(typeof t === 'number' ? t : t[i])));
      }
      expect(loads).toEqual([false, true]);
    } finally {
      counted.dispose();
    }
  }, 30000);

  test('a result with a draw stays on the calling thread', async () => {
    const r = compile(box(['Add', 'x', ['Random']], engine), {
      profile: 'ir',
      fallback: false,
    }) as JsResult;
    expect(r.shippable).toBe(false);
    expect(r.willUsePool!(100_000)).toBe(false);
    const res = await r.broadcastAsync!({ x: big });
    expect(res.route).toBe('calling-thread');
    expect(res.reason).toBe('not-shippable');
    expect(res.done).toBe(100_000);
  }, 30_000);

  test('a vars text that reads the inputs object is shippable', async () => {
    const json = ['Add', 'x', ['Multiply', 2, 'u']];
    const ok = compile(box(json, engine), {
      profile: 'ir',
      fallback: false,
      vars: { u: '_.u' },
    }) as JsResult;
    expect(ok.shippable).toBe(true);
    const inputs = { x: big, u: 3 };
    const res = await ok.broadcastAsync!(inputs);
    expect(res.route).toBe('pool');
    expect(Array.from(res.out)).toEqual(Array.from(ok.broadcast!(inputs)));
    const host = compile(box(json, engine), {
      profile: 'ir',
      fallback: false,
      vars: { u: 'globalThis.u' },
    }) as JsResult;
    expect(host.shippable).toBe(false);
  }, 30_000);

  test('a timeout in a cell on a worker stops the batch: the cells before done are valid', async () => {
    const json = [
      'Block',
      ['Declare', 's', { dict: { value: 0 } }],
      [
        'Loop',
        ['Assign', 's', ['Add', 's', 'x']],
        ['Element', 'k', ['Range', 1, 'n']],
      ],
      's',
    ];
    const r = compile(box(json, engine), {
      profile: 'ir',
      fallback: false,
    }) as JsResult;
    const n = new Float64Array(40_000).fill(200_000);
    const res = await r.broadcastAsync!({ x: 1, n }, { deadline: 60 });
    expect(res.route).toBe('pool');
    expect(res.done).toBeLessThan(40_000);
    expect(res.failed).toBe(0);
    expect(res.out.subarray(0, res.done).every((v) => v === 200_000)).toBe(
      true
    );
  }, 30_000);
});

test('a Cartesian grid evaluates each axis once per coordinate', () => {
  const r = ir(['Multiply', ['Sin', 'x'], ['Cos', 'y']]);
  const grid = { layout: 'grid' } as const;
  const sin = Math.sin;
  const cos = Math.cos;
  let s = 0;
  let c = 0;
  try {
    Math.sin = (x) => { s++; return sin(x); };
    Math.cos = (x) => { c++; return cos(x); };
    const out = new Float64Array(xs.length * ys.length);
    out.set(ys);
    const y = out.subarray(0, ys.length);
    expect(r.broadcast!({ x: xs, y }, { ...grid, out })).toBe(out);
    expect([s, c]).toEqual([xs.length, ys.length]);
    expect(Array.from(out)).toEqual(
      Array.from(ys).flatMap((b) => Array.from(xs, (a) => sin(a) * cos(b)))
    );
    expect(Array.from(r.broadcast!({ y: ys, x: xs }, grid))).toEqual(
      Array.from(xs).flatMap((a) => Array.from(ys, (b) => sin(a) * cos(b)))
    );
    expect(r.broadcast!({ x: xs, y: new Float64Array() }, grid)).toHaveLength(0);
    expect([s, c]).toEqual([2 * xs.length, 2 * ys.length]);
    expect(Array.from(r.broadcast!({ x: xs, y: xs }))).toEqual(
      Array.from(xs, (a) => sin(a) * cos(a))
    );
  } finally {
    Math.sin = sin;
    Math.cos = cos;
  }
});

test('a conditional grid does not speculate an unused axis expression', () => {
  const r = ir(['If', ['Less', 'x', 0], ['Exp', 'y'], 0]);
  const exp = Math.exp;
  try {
    Math.exp = () => { throw new Error('unused branch'); };
    expect(Array.from(r.broadcast!({ x: xs.slice(1), y: ys }, { layout: 'grid' })))
      .toEqual([0, 0, 0, 0, 0, 0]);
  } finally {
    Math.exp = exp;
  }
});

describe('frameInputs on JavaScript batches', () => {
  const wave = ['Add', 'x', ['Sin', 't']];
  const sin = Math.sin;
  function countSin(run: () => void): number {
    let calls = 0;
    try {
      Math.sin = t => { calls++; return sin(t); };
      run();
      return calls;
    } finally {
      Math.sin = sin;
    }
  }

  test('refresh once per batch, preserve scalar and stored code', () => {
    const normal = ir(wave);
    const names = ['t'];
    const r = compile(box(wave), { frameInputs: names, fallback: false });
    names.length = 0;
    expect(r.code).toBe(normal.code);
    expect(r.preamble).toBe(normal.preamble);
    const inputs = { x: xs, t: 0.5 };
    expect(countSin(() => {
      for (const t of [0.5, 2, -0]) {
        inputs.t = t;
        expect(r.broadcast!(inputs)).toEqual(xs.map(x => x + sin(t)));
      }
      expect(r.broadcast!({ x: new Float64Array(), t: 1 })).toHaveLength(0);
    })).toBe(3);
    expect(countSin(() => { normal.broadcast!(inputs); })).toBe(xs.length);
    expect(r.run!({ x: 2, t: 3 })).toBe(2 + sin(3));
  });

  test('unused inputs and vars do not suppress preparation (CE-3490)', () => {
    const r = ir(['Add', ['Sin', 't'], ['Multiply', 'x', 'k']], {
      inputs: { x: 'real', t: 'real', b: 'real' },
      vars: { k: '_.k' },
      frameInputs: ['b', 't', 'k'],
    });
    for (const k of [2, 3]) {
      expect(countSin(() => {
        expect(r.broadcast!({ x: xs, t: 0.5, k })).toEqual(
          xs.map(x => sin(0.5) + x * k)
        );
      })).toBe(1);
    }
  });

  test('overlapping inline calls refresh each slice after yielding (CE-3492)', async () => {
    const r = ir(wave, { frameInputs: ['t'] });
    let calls = 0;
    try {
      Math.sin = t => { calls++; return sin(t); };
      const rows = await Promise.all([1, 2].map(t =>
        r.broadcastAsync!({ x: xs, t }, { chunk: 2 })));
      expect(calls).toBe(4);
      for (const [i, row] of rows.entries()) {
        expect(row.route).toBe('calling-thread');
        expect(row.done).toBe(xs.length);
        expect(row.out).toEqual(xs.map(x => x + sin(i + 1)));
      }
      const controller = new AbortController();
      const pending = r.broadcastAsync!({ x: xs, t: 3 }, { signal: controller.signal });
      controller.abort();
      expect((await pending).done).toBe(0);
      expect(calls).toBe(4);
      expect((await r.broadcastAsync!({ x: xs, t: 4 },
        { layout: 'grid', indexes: ['t'] })).out)
        .toEqual(r.broadcast!({ x: xs, t: 4 }, { layout: 'grid', indexes: ['t'] }));
      expect(calls).toBe(36);
    } finally {
      Math.sin = sin;
    }
  });

  test('a column or index overrides the hint, including after a prepared batch', () => {
    const r = ir(wave, { frameInputs: ['t'] });
    r.broadcast!({ x: xs, t: 1 });
    expect(r.broadcast!({ x: xs, t: xs })).toEqual(xs.map(x => x + sin(x)));
    expect(r.broadcast!({ x: 1, t: 4 }, { layout:'grid', indexes:['t'] }))
      .toEqual(xs.map((_, k) => 1 + sin(k)));
    const out = xs.slice();
    expect(r.broadcast!({ x: out, t: 0.25 }, { out })).toBe(out);
    expect(out).toEqual(xs.map(x => x + sin(0.25)));
  });

  test('a prepared value used only as a nested arm result remains live', () => {
    const column = new Float64Array([-1.5, 0, 0.25, 0.5, 2]);
    const expr = ['If', ['Greater', 'x', 0],
      ['If', ['Less', 'x', 1], ['Sin', 't'], 'x'], 0];
    const plain = ir(expr);
    const prepared = ir(expr, { frameInputs: ['t'] });
    for (const t of [-0, 0.5]) {
      const expected = new Float64Array([0, 0, sin(t), sin(t), 2]);
      const check = (r: JsResult) =>
        expect(r.broadcast!({ x: column, t })).toEqual(expected);
      expect(countSin(() => check(plain))).toBe(2);
      expect(countSin(() => check(prepared))).toBe(1);
    }
  });

  test('a reduction keeps its order and tabulates only the index and frame terms', () => {
    const sum = ['Sum', ['Multiply', ['Sin', ['Multiply', 't', 'k']],
      ['Cos', ['Multiply', 'k', 'x']]], ['Limits', 'k', 1, 300]];
    const a = ir(sum);
    const b = ir(sum, { frameInputs: ['t'] });
    for (const t of [0.4, -0.5]) {
      const expected = a.broadcast!({ x: xs, t });
      expect(countSin(() => {
        expect(b.broadcast!({ x: xs, t })).toEqual(expected);
      })).toBe(300);
    }
  });

  test('index-only preparation handles negative lower bounds', () => {
    const sum = ['Sum', ['Multiply', ['Sin', 'k'], ['Cos', ['Multiply', 'k', 'x']]],
      ['Limits', 'k', -5, 300]];
    const expected = ir(sum).broadcast!({ x: xs });
    for (const frameInputs of [[], ['unused']]) {
      const r = ir(sum, { frameInputs });
      expect(countSin(() => {
        expect(r.broadcast!({ x: xs })).toEqual(expected);
      })).toBe(306);
    }
  });

  test('arbitrary host code disables preparation and stays guarded', () => {
    const r = ir(['If', ['Less', 'x', 0], ['Add', 'y', ['Sin', 't']], 0],
      { vars: { y:'Math.cos(_.x)' }, frameInputs:['t'] });
    const cos = Math.cos;
    let reads = 0;
    try {
      Math.cos = x => { reads++; return cos(x); };
      expect(r.broadcast!({ x: xs, t: 1 }))
        .toEqual(Float64Array.of(cos(xs[0]) + sin(1), 0, 0, 0));
      expect(countSin(() => {
        expect(r.broadcast!({ x: xs.slice(1), t: 1 })).toEqual(new Float64Array(3));
      })).toBe(0);
      expect(reads).toBe(1);
    } finally {
      Math.cos = cos;
    }
  });

  test('a nested broadcast cannot replace the active table', () => {
    const r = ir(['Add', ['Sin', 't'], ['Cos', 'x']], { frameInputs:['t'] });
    const cos = Math.cos;
    let nested: Float64Array | undefined;
    try {
      Math.cos = x => {
        Math.cos = cos;
        nested = r.broadcast!({ x: xs, t: 2 });
        return cos(x);
      };
      expect(r.broadcast!({ x: xs, t: 1 })).toEqual(xs.map(x => sin(1) + cos(x)));
      expect(nested).toEqual(xs.map(x => sin(2) + cos(x)));
    } finally {
      Math.cos = cos;
    }
  });

  test('an unavailable clone falls back without retrying the build', () => {
    const r = ir(wave, { frameInputs: ['t'] });
    const clone = globalThis.structuredClone;
    let attempts = 0;
    try {
      globalThis.structuredClone = () => {
        attempts++;
        const e = new Error('cannot clone');
        e.name = 'DataCloneError';
        throw e;
      };
      for (const t of [1, 2])
        expect(r.broadcast!({ x: xs, t })).toEqual(xs.map(x => x + sin(t)));
      expect(attempts).toBe(1);
    } finally {
      globalThis.structuredClone = clone;
    }
  });

  test('reject malformed hints and preserve the budgeted path', () => {
    expect(() => ir(wave, { frameInputs: 't' })).toThrow(/frameInputs/);
    const r = ir(['Block',
      ['Declare', 's', { dict: { value: 0 } }],
      ['Loop', ['Assign', 's', ['Add', 's', 'x']], ['Element', 'k', ['Range', 1, 'n']]],
      ['Add', 's', ['Sin', 't']],
    ], { frameInputs: ['t'], iterationBudget: 10 });
    expect(countSin(() => {
      const inputs = { x: 2, n: Float64Array.of(5, 20, 10, 3), t: 0.5 };
      expect(Array.from(r.broadcast!(inputs))).toEqual([
        10 + sin(0.5), NaN, 20 + sin(0.5), 6 + sin(0.5),
      ]);
    })).toBe(1);
  });
});
