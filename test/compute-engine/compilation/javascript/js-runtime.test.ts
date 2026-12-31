import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
// oxlint-disable-next-line no-restricted-imports -- Consumer bundling test only.
import { build, type BuildOptions, type Metafile } from 'esbuild';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression.js';
import { withRandomSeedFrame } from '../../../../src/compute-engine/boxed-expression/utils.js';
import {
  createJavaScriptRuntime,
  runtimeVersion,
  sysHelpers,
} from '../../../../src/runtime.js';
import { createSysRuntime } from '../../../../src/compute-engine/compilation/javascript-runtime.js';

/**
 * The runtime for compiled JavaScript with no engine behind it
 * (`@cortex-js/compute-engine/runtime`, issue #372).
 */

const ce = new ComputeEngine();

/** Compile, refusing the interpreter fallback. Constant folding is off: a
 * seeded frame has no free variable, so folding would replace the program
 * with the value it produces and nothing would run. */
function compiled(json: any) {
  const r = compile(ce.box(json), { fallback: false, constantFold: false })!;
  expect(r.success).toBe(true);
  return r;
}

const flat = (v: any): unknown =>
  v?.operator === 'List' ? v.ops.map((x: any) => x.re) : v.re;

describe('the same seeded program three ways', () => {
  const programs: [string, any][] = [
    ['Random', ['Random']],
    ['draws', ['List', ['Random'], ['Random'], ['Random']]],
    ['RandomShuffle', ['RandomShuffle', ['Range', 1, 12]]],
    [
      'nested frame, then an outer draw',
      ['List', ['Random'], ['WithRandomSeed', 99, ['Random']], ['Random']],
    ],
  ];

  for (const [name, body] of programs) {
    for (const seed of [7]) {
      test(`${name}, seed ${JSON.stringify(seed)}: interpreted = run() = stored code`, () => {
        const json = [
          'WithRandomSeed',
          typeof seed === 'string' ? { str: seed } : seed,
          body,
        ] as const;
        const interpreted = withRandomSeedFrame(ce, 0, () =>
          flat(ce.box(json).evaluate())
        );
        const result = compiled(json);
        const viaRun = result.run!();
        const viaRuntime = createJavaScriptRuntime().load(result)();
        expect(viaRun).toEqual(interpreted);
        expect(viaRuntime).toEqual(interpreted);
      });
    }
  }

  test('code called from an interpreted frame draws from it and hands the counter back', () => {
    const json = ['List', ['Random'], ['Random']];
    const result = compiled(json);
    const [viaEngine, engineNext] = withRandomSeedFrame(ce, 7, () => {
      ce._random(); // the interpreter has already drawn once
      const v = result.run!();
      return [v, ce._randomFrame!.next];
    });

    // The host sends the frame state to the runtime and reads it back.
    const rt = createJavaScriptRuntime({ frame: { seed: 7, next: 1 } });
    const viaRuntime = rt.load(result)();
    expect(viaRuntime).toEqual(viaEngine);
    expect(rt.frame!.next).toBe(engineNext);
    expect(engineNext).toBe(3);

    // The folded form of the frame works the same, and is advanced in place.
    const frame = { ...rt.frame!, next: 1 };
    const rt2 = createJavaScriptRuntime({ frame });
    expect(rt2.load(result)()).toEqual(viaEngine);
    expect(frame.next).toBe(3);
  });

  test('a frame is dynamically scoped: the outer counter survives a nested frame', () => {
    const result = compiled([
      'List',
      ['Random'],
      ['WithRandomSeed', 1, ['Random']],
      ['Random'],
    ]);
    const rt = createJavaScriptRuntime({ frame: { seed: 5 } });
    rt.load(result)();
    expect(rt.frame!.next).toBe(2);
  });
});

describe('random outside a frame', () => {
  const random = compiled(['Random']);

  test('comes from the `random` option', () => {
    expect(createJavaScriptRuntime({ random: () => 0.25 }).load(random)()).toBe(
      0.25
    );
  });

  test('a null source denies draws, and a draw throws', () => {
    const rt = createSysRuntime({ random: null });
    expect(() => rt.load(random)()).toThrow(/entropy/);
    expect(() => rt.integrateMC((x) => x, 0, 1)).toThrow(/entropy/);
    // The class differs in each bundle: the error is identified by its name.
    try {
      rt.load(random)();
    } catch (e: any) {
      expect(e.name).toBe('CapabilityDeniedError');
    }
  });

  test('Monte-Carlo integrals sample from it, inside a frame too', () => {
    let draws = 0;
    const rt = createSysRuntime({
      random: () => {
        draws++;
        return 0.5;
      },
      frame: { seed: 3 },
    });
    expect(rt.integrateMC((x) => x, 0, 1)).toBeCloseTo(0.5, 6);
    expect(draws).toBeGreaterThan(0);
    // The frame's counter is not consumed by a live sample.
    expect(rt.frame!.next).toBe(0);
  });
});

describe('limits are options of the runtime', () => {
  // `iterationLimit` is deprecated and has no effect; it reads back.
  test('the default iteration limit is the engine default', () => {
    expect(createJavaScriptRuntime().iterationLimit).toBe(ce.iterationLimit);
  });

  test('a limit of 0 or less reads back as no cap, as `ce.iterationLimit` does', () => {
    for (const n of [0, -5]) {
      expect(
        createJavaScriptRuntime({ iterationLimit: n }).iterationLimit
      ).toBe(Infinity);
    }
    const saved = ce.iterationLimit;
    ce.iterationLimit = 0;
    expect(ce.iterationLimit).toBe(Infinity);
    ce.iterationLimit = saved;
  });

  test('the frame accepts a seed and a counter, and reads back the folded frame', () => {
    const rt = createJavaScriptRuntime();
    rt.setFrame({ seed: 7, next: 3 });
    expect(rt.frame!.next).toBe(3);
    rt.setFrame(undefined);
    expect(rt.frame).toBeUndefined();
  });

  test('a deadline stops the shuffle and choice loops; unset, there is none', () => {
    const xs = Array.from({ length: 5000 }, (_, i) => i);
    const rt = createSysRuntime();
    expect(rt.shuffle(xs)).toHaveLength(5000);
    rt.deadline = Date.now() - 1;
    expect(() => rt.shuffle(xs)).toThrow(/Timeout/);
    expect(() =>
      rt.randomChoice(rt.domainRange('RandomChoice', 1, 10), 5000)
    ).toThrow(/Timeout/);
    rt.deadline = undefined;
    expect(rt.shuffle(xs)).toHaveLength(5000);
  });
});

describe('runtimeVersion', () => {
  test('a compilation result and the runtime carry the same version', () => {
    const result = compiled(['Add', 'x', 1]);
    const rt = createJavaScriptRuntime();
    expect(result.runtimeVersion).toBe(rt.runtimeVersion);
    expect(runtimeVersion).toBe(rt.runtimeVersion);
  });

  test('load() refuses code from another version', () => {
    const rt = createJavaScriptRuntime();
    expect(() => rt.load({ code: '1', runtimeVersion: '0.0.0-other' })).toThrow(
      /0\.0\.0-other/
    );
  });
});

describe('the published type', () => {
  test('has no helper table', () => {
    const rt = createJavaScriptRuntime();
    // The helpers are reachable at run time (the code calls them) but are not
    // part of the type; the type's members are the six below.
    const members: (keyof typeof rt)[] = [
      'load',
      'frame',
      'setFrame',
      'iterationLimit',
      'deadline',
      'runtimeVersion',
    ];
    for (const m of members) expect(m in rt).toBe(true);
    // @ts-expect-error `cabs` is a helper, not a member of the runtime type
    void rt.cabs;
  });
});

describe('stored code', () => {
  test('load() rejects code without a runtimeVersion', () => {
    expect(() => createJavaScriptRuntime().load({ code: '1' })).toThrow(
      /no runtimeVersion/
    );
  });

  test('an expression with free symbols', () => {
    const result = compiled(['Add', ['Sin', 'x'], ['Multiply', 2, 'y']]);
    const f = createJavaScriptRuntime().load(result);
    expect(f({ x: 1, y: 3 })).toBe(result.run!({ x: 1, y: 3 }));
  });

  test('a lambda', () => {
    const result = compile(
      ce.box(['Function', ['Add', ['Gamma', 'x'], 1], 'x']),
      { fallback: false }
    )!;
    const f = createJavaScriptRuntime().load(result);
    expect(f(5)).toBe(25);
  });
});

describe('the entry point has no engine in it', () => {
  // Bundle `src/runtime.ts` as a consumer's bundler would, then check which
  // modules went in and that the output runs on its own.
  let metafile: Metafile;
  let code: string;
  beforeAll(async () => {
    const options = {
      entryPoints: ['./src/runtime.ts'],
      bundle: true,
      write: false,
      format: 'cjs',
      platform: 'neutral',
      mainFields: ['module', 'main'],
      resolveExtensions: ['.ts', '.js'],
      metafile: true,
      logLevel: 'silent',
    } satisfies BuildOptions;
    const out = await build(options).catch((error) => {
      // esbuild lists ancestor directories to resolve the entry point.
      // Some Windows test accounts can read the checkout but cannot list
      // its ancestors. Resolve paths directly and still bundle every input.
      if (process.platform !== 'win32' ||
          !/Cannot read directory "(?:\.\.\/?)+": Access is denied/.test(error.message))
        throw error;
      return build({
        ...options,
        plugins: [{
          name: 'resolve-without-directory-listing',
          setup(build) {
            build.onResolve({ filter: /.*/ }, ({ path, resolveDir }) => {
              if (!path.startsWith('.'))
                return { path: require.resolve(path, { paths: [resolveDir] }) };
              const file = resolve(resolveDir, path);
              if (existsSync(file)) return { path: file };
              return { path: file.replace(/(?:\.js)?$/, '.ts') };
            });
          },
        }],
      });
    });
    metafile = out.metafile;
    code = out.outputFiles[0].text;
  }, 60_000);

  test('only the runtime and its numerics are bundled', () => {
    // An allow-list: a module added to the bundle's graph fails here until it
    // is judged engine-free and listed.
    const allowed = [
      /^src\/runtime\.ts$/,
      /^src\/common\/interruptible\.ts$/,
      /^src\/compute-engine\/effects-registry\.ts$/,
      // The evaluation-epoch bookkeeping that `effects-registry.ts` reads to
      // carry a time limit into an asynchronous evaluation (ROADMAP CE-424):
      // a leaf module that imports one type and no engine code.
      /^src\/compute-engine\/boxed-expression\/evaluation-epoch\.ts$/,
      // The held-argument records that `evaluation-epoch.ts` copies to a
      // stack made for a part of the same evaluation: a leaf module that
      // imports one type and no engine code.
      /^src\/compute-engine\/boxed-expression\/held-argument-reads\.ts$/,
      // The state of an Epsil run that `effects-registry.ts` puts in place
      // for each part of an asynchronous evaluation (CE-314.1): a leaf
      // module that imports one type and no engine code.
      /^src\/compute-engine\/epsil-run-fields\.ts$/,
      /^src\/compute-engine\/numerics\/[\w-]+\.ts$/,
      /^src\/big-decimal\/[\w-]+\.ts$/,
      // `broadcast.ts` is the batch loop of `loadBroadcast()`: it imports
      // types only. So does `sampled-calls.ts`, the calls of `loadPrepared()`.
      // `bigint-runtime.ts` holds the helpers of `mode: 'bigint'`,
      // `matrix-runtime.ts` the matrix kernels and `text-runtime.ts` the
      // text helpers: their value imports are numerics only, and the two
      // string modules below, which import nothing.
      /^src\/compute-engine\/compilation\/(javascript-runtime|broadcast|sampled-calls|bigint-runtime|matrix-runtime|text-runtime)\.ts$/,
      /^src\/common\/(grapheme-splitter|well-formed-string)\.ts$/,
      // The kernel pool of `loadBroadcastAsync()` and `createKernelPool()`
      // (ROADMAP CE-436). Its value imports are `broadcast.ts`, the two
      // runtime version strings (a module with no imports, so that the
      // interval library stays out) and `cooperative-steps.ts` (no imports).
      /^src\/compute-engine\/kernel-pool\.ts$/,
      /^src\/common\/runtime-versions\.ts$/,
      /^src\/common\/cooperative-steps\.ts$/,
      /node_modules\/(complex\.js|@arnog\/colors)\//,
    ];
    const inputs = Object.keys(metafile.inputs);
    expect(inputs).toContain(
      'src/compute-engine/compilation/javascript-runtime.ts'
    );
    expect(inputs.filter((f) => !allowed.some((re) => re.test(f)))).toEqual([]);
  });

  test('the bundle runs without the engine', () => {
    const module = { exports: {} as any };
    new Function('module', 'exports', code)(module, module.exports);
    const rt = module.exports.createJavaScriptRuntime({ frame: { seed: 7 } });
    const stored = compiled(['List', ['Random'], ['Random']]);
    const viaEngine = withRandomSeedFrame(ce, 7, () => stored.run!());
    expect(rt.load(stored)()).toEqual(viaEngine);
    expect(rt.runtimeVersion).toBe(stored.runtimeVersion);
  });
});

describe('load() applies the input conversions of run()', () => {
  // `run()` and `load()` share one entry: each lifts a plain number bound to
  // a complex symbol, and each passes a plain-array list input as it is. A
  // numeric typed array is not converted to a plain array by either one: both
  // refuse it with the same `TypeError` that names the binding, and the host
  // converts it once, on its side (the user replaced the per-call copy with
  // this refusal on 2026-10-13; Tycho ledger row 371 was the motivating
  // case).
  const typed = new ComputeEngine();
  typed.declare('z', 'complex');
  typed.declare('L', 'list<real>');

  const cases: [string, any, Record<string, unknown>, unknown][] = [
    [
      'a real for a complex symbol, z^2 + z at z = 2',
      ['Add', ['Power', 'z', 2], 'z'],
      { z: 2 },
      6,
    ],
    [
      'a plain array for a list symbol, the sum of L',
      ['Sum', ['At', 'L', 'i'], ['Limits', 'i', 1, 3]],
      { L: [1, 2, 3] },
      6,
    ],
  ];
  for (const [name, json, vars, expected] of cases) {
    test(`${name}: run() = load() = ${expected}`, () => {
      const result = compile(typed.box(json), { fallback: false })!;
      expect(result.success).toBe(true);
      const viaRun = result.run!(vars as any);
      const viaLoad = createJavaScriptRuntime().load(result)(vars);
      expect(viaRun).toEqual(expected);
      expect(viaLoad).toEqual(expected);
    });
  }

  test('a Float64Array for a list symbol is refused, by load() as by run()', () => {
    const result = compile(
      typed.box(['Sum', ['At', 'L', 'i'], ['Limits', 'i', 1, 3]]),
      { fallback: false }
    )!;
    expect(result.success).toBe(true);
    const vars = { L: new Float64Array([1, 2, 3]) };
    const refusal =
      /`L` is compiled as a JavaScript array, and compiled code does not accept a typed array/;
    expect(() => result.run!(vars as any)).toThrow(refusal);
    expect(() => createJavaScriptRuntime().load(result)(vars)).toThrow(refusal);
  });

  test('a call with no vars object throws from load() as from run() when the code reads a symbol', () => {
    const result = compile(ce.box(['Add', 'q', 1]), { fallback: false })!;
    expect(() => (result.run as any)()).toThrow(TypeError);
    expect(() => createJavaScriptRuntime().load(result)()).toThrow(TypeError);
  });

  test('the plan survives JSON storage', () => {
    const result = compile(typed.box(cases[0][1]), { fallback: false })!;
    const stored = JSON.parse(JSON.stringify(result));
    expect(createJavaScriptRuntime().load(stored)({ z: 2 })).toEqual(6);
  });
});

describe('the reconstruction digits of a negative base travel with the result', () => {
  const x = 33.3333333333333;
  const power = ['Power', -2, 'x'] as const;

  test('(-2)^x at x = 33.3333333333333 reads the exponent to 15 digits at machine precision', () => {
    const saved = ce.precision;
    try {
      ce.precision = 'machine';
      const result = compile(ce.box(power), { fallback: false })!;
      expect(result.reconstructionDigits).toBe(15);
      const viaRun = result.run!({ x });
      expect(viaRun).toBeCloseTo(10822639409.68, 1);
      // The runtime reads the digits from the result, not from whatever
      // precision the number library holds when the code is called.
      ce.precision = 300;
      expect(result.reconstructionDigits).toBe(15);
      expect(createJavaScriptRuntime().load(result)({ x })).toBe(viaRun);
      // `run()` uses the digits of the result too: a change of precision
      // after the compilation does not change its value.
      expect(result.run!({ x })).toBe(viaRun);
    } finally {
      ce.precision = saved;
    }
  });

  test('code compiled at the default precision keeps 17 digits when it runs at machine precision', () => {
    const result = compile(ce.box(power), { fallback: false })!;
    expect(result.reconstructionDigits).toBe(17);
    const viaRun = result.run!({ x });
    expect(viaRun).toBeNaN();
    const saved = ce.precision;
    try {
      ce.precision = 'machine';
      expect(result.run!({ x })).toBeNaN();
      expect(createJavaScriptRuntime().load(result)({ x })).toBeNaN();
    } finally {
      ce.precision = saved;
    }
  });

  describe('the digits of an outer call are restored', () => {
    // `machine` is compiled at machine precision (15 digits, a finite value at
    // `x`), `standard` at the default precision (17 digits, NaN at `x`).
    const saved = ce.precision;
    ce.precision = 'machine';
    const machine = compile(ce.box(power), { fallback: false })!;
    ce.precision = saved;
    const standard = compile(ce.box(power), { fallback: false })!;
    const rejecting = compile(ce.box(['Add', 'q', 1]), { fallback: false })!;

    const routes: [string, (r: typeof machine) => (vars: any) => unknown][] = [
      ['run()', (r) => (vars) => r.run!(vars)],
      ['load()', (r) => createJavaScriptRuntime().load(r)],
    ];
    for (const [name, route] of routes) {
      const outer = route(machine);
      const inner = route(standard);
      const throwing = route(rejecting);

      // The vars object reads `x` through a getter that makes the inner call,
      // so the inner call runs while the outer call is in progress.
      test(`${name}: an inner call that returns`, () => {
        const vars = {
          get x() {
            expect(inner({ x })).toBeNaN();
            return x;
          },
        };
        expect(outer(vars)).toBeCloseTo(10822639409.68, 1);
      });

      test(`${name}: an inner call that throws`, () => {
        const vars = {
          get x() {
            expect(() => throwing(undefined)).toThrow(TypeError);
            return x;
          },
        };
        expect(outer(vars)).toBeCloseTo(10822639409.68, 1);
        // After the calls, no count is left set: the 17-digit code is not
        // read with 15 digits.
        expect(inner({ x })).toBeNaN();
      });
    }
  });

  test('load() keeps a stored count that is not 15 to 17 inside these limits', () => {
    const result = compile(ce.box(power), { fallback: false })!;
    const load = (digits: unknown) =>
      createJavaScriptRuntime().load({
        ...result,
        reconstructionDigits: digits as number,
      })({ x: 0.3333333333 });
    // With 3 digits, or with NaN, `0.3333333333` would be read as 1/3 and the
    // power would be the real cube root, about -1.26.
    for (const digits of [3, 0, NaN, 40, '15']) expect(load(digits)).toBeNaN();
  });

  test('the digits are 17 at the default precision and when absent', () => {
    const result = compile(ce.box(power), { fallback: false })!;
    expect(result.reconstructionDigits).toBe(17);
    expect(
      createJavaScriptRuntime().load({
        ...result,
        reconstructionDigits: undefined,
      })({ x })
    ).toEqual(createJavaScriptRuntime().load(result)({ x }));
  });
});

describe('the exported helper table', () => {
  const typed = new ComputeEngine();
  typed.declare('x', 'real');

  test('a runtime inherits sysHelpers', () => {
    expect(Object.getPrototypeOf(createJavaScriptRuntime())).toBe(sysHelpers);
  });

  test('Binomial: the code calls _SYS.binomial, and sysHelpers.binomial gives its value', () => {
    const result = compile(typed.box(['Binomial', 8, 'x']), {
      fallback: false,
      constantFold: false,
    })!;
    expect(result.success).toBe(true);
    expect(result.code).toContain('_SYS.binomial(');
    const viaTable = sysHelpers.binomial(8, 3);
    expect(viaTable).toBe(56);
    expect(createJavaScriptRuntime().load(result)({ x: 3 })).toBe(viaTable);
    expect(result.run!({ x: 3 })).toBe(viaTable);
  });

  test('Digamma: the code calls _SYS.ir.digamma, which is sysHelpers.digamma', () => {
    const result = compile(typed.box(['Digamma', 'x']), {
      fallback: false,
      constantFold: false,
    })!;
    expect(result.success).toBe(true);
    expect(result.code).toContain('_SYS.ir.digamma(');
    const viaTable = sysHelpers.digamma(2.5);
    expect(createJavaScriptRuntime().load(result)({ x: 2.5 })).toBe(viaTable);
    expect(result.run!({ x: 2.5 })).toBe(viaTable);
  });
});
