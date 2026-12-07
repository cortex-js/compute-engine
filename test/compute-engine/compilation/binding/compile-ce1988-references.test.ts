import {
  ComputeEngine,
  compile,
  functionLiteralKey,
} from '../../../../src/compute-engine';
import {
  StaleReferenceError,
  withReferenceDefinitions,
} from '../../../../src/compute-engine/compilation/references';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { activationRecordOf } from '../../../../src/compute-engine/boxed-expression/ambient-chain';

// CE-1988, stage A: the option `references` of the `javascript` target
// (`docs/plans/2026-11-29-ce1988-function-value-bindings.md`, section 5).
// A local of the record that a function value keeps, read through a
// function value that the compilation reads, is an input of the code whose
// value the caller gives at each run, from `readReferences()`.

/** An engine with a host function `hostApply` that keeps each function
 *  value it receives (in `received`) and applies it to 1. */
function engine() {
  const ce = new ComputeEngine();
  const received: any[] = [];
  ce.declare('hostApply', {
    signature: '(any) -> real',
    evaluate: ([f], { engine }) => {
      received.push(f);
      return engine.function('Apply', [f, engine.number(1)]).evaluate();
    },
  });
  return { ce, received };
}

/** The function values that the interpreted calls of `source` give the
 *  host. */
function functionValues(source: string): { ce: ComputeEngine; fvs: any[] } {
  const { ce, received } = engine();
  executeEpsil(ce, source);
  return { ce, fvs: received };
}

const quiet = <T>(f: () => T): T => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    return f();
  } finally {
    console.warn = warn;
  }
};

const LOOP =
  '(kernelY: integer) => do { let acc = 0; for kernelX in 0..3 { acc = acc + kernelFn(kernelX, kernelY) }; acc }';

describe('CE-1988 references: the host loop of a timer callback', () => {
  test('one compile over 8 ticks, the interpreter value at each tick', () => {
    const ce = new ComputeEngine();
    const rows = new WeakMap<object, any>();
    let compiles = 0;
    const ticks: { compiled: number; interpreted: number }[] = [];
    ce.declare('hostFill', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          const loop = executeEpsil(ce, LOOP).value;
          const key = functionLiteralKey(f)!;
          let row = rows.get(key);
          if (row === undefined) {
            compiles += 1;
            row = compile(loop.ops![0], {
              inputs: { kernelY: 'integer' },
              references: true,
              fallback: false,
            });
            rows.set(key, row);
          }
          const kernelY = 2;
          const refs = row.readReferences(f);
          ticks.push({
            compiled: row.run({ ...refs, kernelY }),
            interpreted: ce
              .function('Apply', [loop, ce.number(kernelY)])
              .evaluate().re,
          });
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let tick = (t: real) => do { let turn = t / 10; hostFill((x, y) => x + y + turn) }'
    );
    for (let t = 0; t < 8; t++) executeEpsil(ce, `tick(${t * 10 + 5})`);
    expect(compiles).toBe(1);
    expect(ticks.map((x) => x.compiled)).toEqual(
      ticks.map((x) => x.interpreted)
    );
    // 6 + 4·y + 4·turn, with y = 2 and turn = t / 10 + 0.5.
    expect(ticks.map((x) => x.compiled)).toEqual([
      16, 20, 24, 28, 32, 36, 40, 44,
    ]);
  });

  test('the reference is not in freeSymbols nor in symbolDeps', () => {
    const ce = new ComputeEngine();
    let result: any;
    const deps = new Set<string>();
    ce.declare('hostFill', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          const loop = executeEpsil(ce, LOOP).value;
          result = compile(loop.ops![0], {
            inputs: { kernelY: 'integer' },
            references: true,
            symbolDeps: deps,
          });
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let f1 = (t: real) => do { let turn = t / 10; hostFill((x, y) => x + y + turn) }\nf1(10)'
    );
    expect(result.success).toBe(true);
    expect(result.code).toContain('_.turn');
    expect(result.references).toEqual([
      { name: 'turn', kind: 'local', type: 'real', lowered: 'number' },
    ]);
    expect(result.freeSymbols).toEqual(['kernelY']);
    expect(result.freeSymbolTypes.turn).toBeUndefined();
    expect(deps.has('turn')).toBe(false);
  });

  test('a declared local that the block writes twice: read, never written by the compilation', () => {
    const ce = new ComputeEngine();
    const values: number[] = [];
    const versions: [number, number][] = [];
    ce.declare('hostFill', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        const def = (ce.lookupDefinition('turn') as any).value;
        const before = def._writeVersion;
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          const loop = executeEpsil(ce, LOOP).value;
          const row = compile(loop.ops![0], {
            inputs: { kernelY: 'integer' },
            references: true,
            fallback: false,
          }) as any;
          versions.push([before, def._writeVersion]);
          values.push(row.run({ ...row.readReferences(f), kernelY: 1 }));
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let tick = (t: real) => do { let turn: real = t / 10; turn = turn + 1; hostFill((x, y) => x + y + turn) }\ntick(10); tick(20)'
    );
    // 6 + 4·1 + 4·turn, with turn = 2 and 3.
    expect(values).toEqual([18, 22]);
    for (const [before, after] of versions) expect(after).toBe(before);
  });

  test('a copy of the function value (a parameter with no type) as the called value', () => {
    const ce = new ComputeEngine();
    const values: number[] = [];
    const rows = new WeakMap<object, any>();
    let compiles = 0;
    ce.declare('hostFill', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        // The copy of the function value that a host makes to type its
        // parameters: another literal, boxed in the body scope of `f`.
        const copy = ce.expr(
          ['Function', f.ops![0].json, 'x', 'y'] as any,
          {
            scope: f.ops![0].localScope,
          } as any
        );
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: copy });
          const loop = executeEpsil(ce, LOOP).value;
          const key = functionLiteralKey(f)!;
          let row = rows.get(key);
          if (row === undefined) {
            compiles += 1;
            row = compile(loop.ops![0], {
              inputs: { kernelY: 'integer' },
              references: true,
              fallback: false,
            });
            rows.set(key, row);
          }
          values.push(row.run({ ...row.readReferences(f), kernelY: 0 }));
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let tick = (t: real) => do { let turn = t / 10; hostFill((x, y) => x + y + turn) }'
    );
    for (let t = 0; t < 3; t++) executeEpsil(ce, `tick(${t * 10})`);
    expect(compiles).toBe(1);
    expect(values).toEqual([6, 10, 14]);
  });
});

describe('CE-1988 references: the root form', () => {
  const SOURCE =
    'let c = (t: real) => do { let turn = t / 10; hostApply((x: real) => x + turn) }\n[c(10), c(20)]';

  test('the function value of a later call', () => {
    const { fvs } = functionValues(SOURCE);
    const [g1, g2] = fvs;
    const r = compile(g1, { references: true }) as any;
    expect(r.success).toBe(true);
    expect(r.code).toContain('_.turn');
    expect(r.freeSymbols).toEqual([]);
    expect(r.run(5, r.readReferences(g1))).toBe(6);
    expect(r.run(5, r.readReferences(g2))).toBe(7);
    expect(functionLiteralKey(g1)).toBe(functionLiteralKey(g2));
  });

  test('a copy of the function value as the root', () => {
    const { ce, fvs } = functionValues(SOURCE);
    const [g1, g2] = fvs;
    const copy = ce.expr(
      ['Function', g1.ops[0].json, 'x'] as any,
      {
        scope: g1.ops[0].localScope,
      } as any
    );
    expect(functionLiteralKey(copy)).not.toBe(functionLiteralKey(g1));
    const r = compile(copy, { references: true }) as any;
    expect(r.success).toBe(true);
    expect(r.references.map((x: any) => x.name)).toEqual(['turn']);
    expect(r.run(5, r.readReferences(g2))).toBe(7);
  });

  test('the root form compiled during the interpreted call', () => {
    const { ce } = engine();
    const results: any[] = [];
    ce.declare('hostCompile', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        const r = compile(f, { references: true }) as any;
        results.push(r.success ? r.run(1, r.readReferences(f)) : r.error);
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let c = (t: real) => do { let turn = t; hostCompile((x: real) => x + turn) }\n[c(10), c(20)]'
    );
    expect(results).toEqual([11, 21]);
  });

  test('a local that the block writes twice', () => {
    const { fvs } = functionValues(
      'let c = (t: real) => do { let turn = t / 10; turn = turn + 1; hostApply((x: real) => x + turn) }\n[c(10), c(20)]'
    );
    const r = compile(fvs[0], { references: true }) as any;
    expect(r.success).toBe(true);
    expect(r.run(0, r.readReferences(fvs[0]))).toBe(2);
    expect(r.run(0, r.readReferences(fvs[1]))).toBe(3);
  });

  test('a boolean reference', () => {
    const { fvs } = functionValues(
      'let c = (t: real) => do { let on = t > 1; hostApply((x: real) => if on { x } else { -x }) }\n[c(0), c(2)]'
    );
    const r = compile(fvs[0], { references: true }) as any;
    expect(r.success).toBe(true);
    expect(r.references).toEqual([
      { name: 'on', kind: 'local', type: 'boolean', lowered: 'boolean' },
    ]);
    expect(r.readReferences(fvs[0])).toEqual({ on: false });
    expect(r.run(3, r.readReferences(fvs[0]))).toBe(-3);
    expect(r.run(3, r.readReferences(fvs[1]))).toBe(3);
  });

  test('a colour reference', () => {
    const { ce } = engine();
    const fvs: any[] = [];
    ce.declare('hostPaint', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        fvs.push(f);
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let c = (t: real) => do { let k = rgb(t, 0, 0); hostPaint((x: real) => k) }\n[c(0.25), c(0.5)]'
    );
    const r = compile(fvs[0], { references: true }) as any;
    expect(r.success).toBe(true);
    expect(r.references.map((x: any) => [x.name, x.type])).toEqual([
      ['k', 'color'],
    ]);
    const red = (v: any) => r.run(0, r.readReferences(v));
    expect(red(fvs[0])).toMatchObject({ c0: 0.25 });
    expect(red(fvs[1])).toMatchObject({ c0: 0.5 });
  });
});

describe('CE-1988 references: the declines of section 5.1', () => {
  test('locals of two records', () => {
    const { ce, fvs } = functionValues(
      'let c = (t: real) => do { let a = t; hostApply((x: real) => x + a) }\nlet d = (t: real) => do { let b = t; hostApply((x: real) => x + b) }\n[c(1), d(2)]'
    );
    ce.declare('g', { value: fvs[0] });
    ce.declare('h', { value: fvs[1] });
    const r = quiet(() =>
      compile(ce.parse('g(0) + h(0)'), { references: true })
    );
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/2 function values read locals of function values/);
  });

  test('locals of one function value in several records compile', () => {
    // A local of a block with a variable of a loop, and with a local of a
    // block inside it: two records on the chain of one function value.
    for (const [source, want] of [
      [
        'let e = (t: real) => do { let a = t / 10; for i in 1..2 { hostApply((x: real) => x + a + i) }; 0 }\n[e(10)]',
        ['a', 'i'],
      ],
      [
        'let d = (t: real) => do { let a = t / 10; if t > 0 { let b = t * 2; hostApply((x: real) => x + a + b) } else { 0 } }\n[d(10), d(20)]',
        ['a', 'b'],
      ],
    ] as [string, string[]][]) {
      const { ce, fvs } = functionValues(source);
      const r = compile(fvs[0], { references: true });
      expect(r.success).toBe(true);
      expect(r.references!.map((x) => x.name).sort()).toEqual(want);
      for (const fv of fvs)
        expect(r.run!(1, r.readReferences!(fv))).toBe(
          ce.function('Apply', [fv, ce.number(1)]).evaluate().re
        );
    }
  });

  // Two references with one name can be read only by two function values,
  // which is the decline of two primaries.
  test('two references with the same name and two definitions', () => {
    const { ce } = engine();
    const fvs: any[] = [];
    ce.declare('hostPair', {
      signature: '(any, any) -> real',
      evaluate: ([f, g]) => {
        fvs.push(f, g);
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let c = (t: real) => do { let turn = t; let f = (x: real) => x + turn; do { let turn = 2 * t; hostPair(f, (x: real) => x + turn) } }\nc(1)'
    );
    ce.declare('g', { value: fvs[0] });
    ce.declare('h', { value: fvs[1] });
    const r = quiet(() =>
      compile(ce.parse('g(0) + h(0)'), { references: true })
    );
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/2 function values read locals of function values/);
  });

  test('a local with the name of an input of the options', () => {
    const { fvs } = functionValues(
      'let c = (t: real) => do { let turn = t; hostApply((x: real) => x + turn) }\nc(1)'
    );
    for (const options of [
      { inputs: { turn: 'real' } },
      { symbolic: ['turn'] },
      { vars: { turn: '_.turn' } },
    ]) {
      const r = quiet(() =>
        compile(fvs[0], { references: true, ...options } as any)
      );
      expect(r.success).toBe(false);
      expect(r.error).toMatch(/has the name of an input of the options/);
    }
  });

  test('the code writes a local', () => {
    const { fvs } = functionValues(
      'let c = (t: real) => do { let turn = t; hostApply((x: real) => do { turn = turn + x; turn }); turn }\nc(10)'
    );
    const r = quiet(() => compile(fvs[0], { references: true }));
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/writes the local `turn`/);
  });

  test('the name of the local and of another variable: the loop form', () => {
    const { ce } = engine();
    const fvs: any[] = [];
    ce.declare('hostKeep', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        fvs.push(f);
        return ce.number(0);
      },
    });
    executeEpsil(ce, 'let turn = 100');
    executeEpsil(
      ce,
      'let tick = (t: real) => do { let turn = t; hostKeep((x, y) => x + y + turn) }\ntick(1)'
    );
    ce.pushScope();
    try {
      ce.declare('kernelFn', { value: fvs[0] });
      // The `turn` of the loop is the variable of the engine.
      const loop = executeEpsil(
        ce,
        '(kernelY: integer) => do { let acc = 0; for kernelX in 0..3 { acc = acc + kernelFn(kernelX, kernelY) + turn }; acc }'
      ).value;
      // The whole loop is compiled: its fallback runs the interpreter.
      const r = quiet(() => compile(loop, { references: true })) as any;
      expect(r.success).toBe(false);
      expect(r.error).toMatch(
        /`turn`, the name of a local of a function value that is a reference, read as another variable/
      );
      const interpreted = ce
        .function('Apply', [loop, ce.number(0)])
        .evaluate().re;
      expect(interpreted).toBe(410);
      expect(quiet(() => r.run(0))).toBe(interpreted);
    } finally {
      ce.popScope();
    }
  });

  test('the name of the local and of a local of the function: the root form', () => {
    // The inner `turn` is a local of the compiled code, bound by its block:
    // the reference is read by its definition, the local by the code.
    const { ce, fvs } = functionValues(
      'let c = (t: real) => do { let turn = t; hostApply((x: real) => x + turn + (do { let turn = 7; turn })) }\nc(1); c(2)'
    );
    const r = compile(fvs[0], { references: true }) as any;
    expect(r.success).toBe(true);
    for (const fv of fvs)
      expect(r.run(1, r.readReferences(fv))).toBe(
        ce.function('Apply', [fv, ce.number(1)]).evaluate().re
      );
  });

  // `glsl` takes the option (`compile-ce1988-glsl-references.test.ts`).
  test('a target other than javascript and glsl', () => {
    const { fvs } = functionValues(
      'let c = (t: real) => do { let turn = t; hostApply((x: real) => x + turn) }\nc(1)'
    );
    const r = quiet(() =>
      compile(fvs[0], { references: true, to: 'interval-js' } as any)
    );
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/option `references` on the target interval-js/);
  });
});

describe('CE-1988 references: the graph that the compilation reaches', () => {
  /** An engine whose host function `hostKeep` keeps each function value. */
  function keeping() {
    const ce = new ComputeEngine();
    const fvs: any[] = [];
    ce.declare('hostKeep', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        fvs.push(f);
        return ce.number(0);
      },
    });
    return { ce, fvs };
  }

  test('a function value reached through the body of a named function declines', () => {
    const { ce, fvs } = keeping();
    executeEpsil(
      ce,
      'let tick = (t: real) => do { let turn = t; hostKeep((x, y) => x + y + turn) }\ntick(1); tick(2)'
    );
    ce.pushScope();
    try {
      ce.declare('kernelFn', { value: fvs[0] });
      executeEpsil(ce, 'function row(y: integer) -> real { kernelFn(1, y) }');
      const r = quiet(() =>
        compile(ce.parse('\\operatorname{row}(0)'), { references: true })
      ) as any;
      // `kernelFn` is not read by the text of the expression compiled: its
      // value is not the primary function value.
      expect(r.success).toBe(false);
      expect(r.error).toMatch(
        /is read in a function that is not the function value of the compilation/
      );
    } finally {
      ce.popScope();
    }
  });

  test('another variable of the name read in the body of a named function', () => {
    const { ce, fvs } = keeping();
    executeEpsil(ce, 'let turn: real = 100');
    executeEpsil(ce, 'function f(x: real) -> real { x + turn }');
    executeEpsil(
      ce,
      'let tick = (t: real) => do { let turn = t; hostKeep((x, y) => x + y + turn) }\ntick(1)'
    );
    ce.pushScope();
    try {
      ce.declare('kernelFn', { value: fvs[0] });
      const e = executeEpsil(ce, '(k: integer) => kernelFn(1, k) + f(k)').value;
      const r = quiet(() => compile(e, { references: true })) as any;
      expect(r.success).toBe(false);
      expect(r.error).toMatch(
        /`turn`, the name of a local of a function value that is a reference, read as another variable/
      );
      // The interpreter: (1 + 0 + 1) + (0 + 100).
      expect(quiet(() => r.run(0))).toBe(102);
    } finally {
      ce.popScope();
    }
  });

  test('two function values of one literal, from two runs', () => {
    const { ce, fvs } = keeping();
    executeEpsil(
      ce,
      'let c = (t: real) => do { let turn = t; hostKeep((x: real) => x + turn) }\nc(1); c(2)'
    );
    ce.declare('g', { value: fvs[0] });
    ce.declare('h', { value: fvs[1] });
    const r = quiet(() =>
      compile(ce.parse('g(0) + h(0)'), { references: true })
    ) as any;
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/2 function values read locals of function values/);
    expect(quiet(() => r.run({}))).toBe(3);
  });

  test('a local of another type: the root form declines', () => {
    const { ce, fvs } = keeping();
    executeEpsil(
      ce,
      'let c = (t: real) => do { let L = [[t], [t, t]]; hostKeep((x: real) => x + L[1][1]) }\nc(1); c(2)'
    );
    const r = quiet(() => compile(fvs[0], { references: true })) as any;
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/reads the local `L` of type `list<list</);
  });

  test('a local of another type: the loop form declines, and without the option the value is in the code', () => {
    const { ce } = keeping();
    const results: any[] = [];
    ce.declare('hostFill', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          const call = ce.parse('\\operatorname{kernelFn}(1, 2)');
          const r = quiet(() => compile(call, { references: true })) as any;
          results.push([r.success, r.error, r.run({})]);
          const deps = new Set<string>();
          const before = compile(call, { symbolDeps: deps }) as any;
          results.push([before.success, [...deps].sort(), before.run({})]);
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let d = (t: real) => do { let L = [[t], [t, t]]; hostFill((x, y) => x + y + L[1][1]) }\nd(5)'
    );
    expect(results).toEqual([
      [
        false,
        expect.stringMatching(/reads the local `L` of type `list<list</),
        8,
      ],
      [true, ['L', 'kernelFn'], 8],
    ]);
  });
});

/**
 * The host loop of `LOOP` compiled with the option at each tick of the
 * timer callback `tick` of `source`, run for each of `ticks`: for each tick,
 * whether it compiled, the reason of a decline, the value of the result
 * (its fallback after a decline) and the interpreter's value. The whole
 * loop function is compiled, so that the fallback is the interpreter.
 */
function hostLoopTicks(source: string, ticks: number[]) {
  const ce = new ComputeEngine();
  const rows: [boolean, string | undefined, number, number][] = [];
  ce.declare('hostFill', {
    signature: '(any) -> real',
    evaluate: ([f]) => {
      ce.pushScope();
      try {
        ce.declare('kernelFn', { value: f });
        const loop = executeEpsil(ce, LOOP).value;
        const r = quiet(() => compile(loop, { references: true })) as any;
        const value = quiet(() =>
          r.success ? r.run(2, r.readReferences(f)) : r.run(2)
        );
        rows.push([
          r.success,
          r.success ? undefined : r.error,
          value,
          ce.function('Apply', [loop, ce.number(2)]).evaluate().re,
        ]);
      } finally {
        ce.popScope();
      }
      return ce.number(0);
    },
  });
  executeEpsil(ce, source);
  for (const t of ticks) executeEpsil(ce, `tick(${t})`);
  return rows;
}

describe('CE-1988 references: the text of the function value', () => {
  test.each([
    [
      'a local of the body that reads the reference',
      '(x: real, y: real) => do { let u = turn * 2; u + x }',
    ],
    [
      'a declared local of the body',
      '(x: real, y: real) => do { let u: real = turn + x; u }',
    ],
  ])('%s', (_, kernel) => {
    const rows = hostLoopTicks(
      `let tick = (t: real) => do { let turn = t; hostFill(${kernel}) }`,
      [1, 2.5]
    );
    for (const [success, , value, interpreted] of rows) {
      expect(success).toBe(true);
      expect(value).toBe(interpreted);
    }
  });

  test('a record literal that reads the reference', () => {
    const rows = hostLoopTicks(
      'let tick = (t: real) => do { let turn = t; hostFill((x: real, y: real) => {a: turn, b: x}.a + x) }',
      [1, 2.5]
    );
    // Compiled or declined, the value is the interpreter's.
    for (const [, , value, interpreted] of rows)
      expect(value).toBe(interpreted);
  });

  test('the root form of the three programs', () => {
    for (const kernel of [
      '(x: real) => do { let u = turn * 2; u + x }',
      '(x: real) => do { let u: real = turn + x; u }',
      '(x: real) => {a: turn, b: x}.a + x',
    ]) {
      const { ce, fvs } = functionValues(
        `let c = (t: real) => do { let turn = t; hostApply(${kernel}) }\nc(1); c(2.5)`
      );
      const r = quiet(() => compile(fvs[0], { references: true })) as any;
      for (const fv of fvs)
        expect(
          quiet(() => (r.success ? r.run(1, r.readReferences(fv)) : r.run(1)))
        ).toBe(ce.function('Apply', [fv, ce.number(1)]).evaluate().re);
      if (!kernel.includes('{a:')) expect(r.success).toBe(true);
    }
  });

  test.each([
    ['G(x) + y', '(x: real, y: real) => G(x) + y'],
    ['G(x) + turn', '(x: real, y: real) => G(x) + turn'],
  ])(
    'a function value of an earlier run held by a variable of the engine: %s',
    (_, kernel) => {
      const rows = hostLoopTicks(
        `let G = (z: real) => z\nlet tick = (t: real) => do { let turn = t; let g = (z: real) => z * turn; if t < 2 { G = g } else { 0 }; hostFill(${kernel}) }`,
        [1, 2.5]
      );
      for (const [success, error, value, interpreted] of rows) {
        expect(success).toBe(false);
        expect(error).toMatch(
          /is read in a function that is not the function value of the compilation/
        );
        expect(value).toBe(interpreted);
      }
    }
  );

  test('a function value held by a local of the record (a helper)', () => {
    const rows = hostLoopTicks(
      'let tick = (t: real) => do { let wave = (z: real) => z * t; hostFill((x: real, y: real) => wave(x) + y) }',
      [1, 2.5]
    );
    for (const [success, error, value, interpreted] of rows) {
      expect(success).toBe(false);
      expect(error).toMatch(/calls `wave`, a function value held by a local/);
      expect(value).toBe(interpreted);
    }
  });

  test('a named function of the tick that reads the local', () => {
    const rows = hostLoopTicks(
      'let tick = (t: real) => do { let turn = t; function bump(z: real) -> real { z + turn }; hostFill((x: real, y: real) => bump(x) + y) }',
      [1, 2.5]
    );
    for (const [success, error, value, interpreted] of rows) {
      expect(success).toBe(false);
      expect(error).toMatch(/calls `bump`, a function value held by a local/);
      expect(value).toBe(interpreted);
    }
  });

  test('a call of a function value held by a local that the search misses declines in the lowering', () => {
    const ce = new ComputeEngine();
    const errors: string[] = [];
    ce.declare('hostFill', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          const loop = executeEpsil(ce, LOOP).value;
          try {
            withReferenceDefinitions(new Map(), new Set(), () =>
              compile(loop, { fallback: false })
            );
          } catch (e) {
            errors.push(String((e as Error).message));
          }
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let tick = (t: real) => do { let wave = (z: real) => z * t; hostFill((x: real, y: real) => wave(x) + y) }\ntick(1)'
    );
    expect(errors).toEqual([
      expect.stringMatching(
        /a call of `wave`, a function value held by a local of a function value/
      ),
    ]);
  });

  test('a local of another type declines in both forms', () => {
    const rows = hostLoopTicks(
      'let tick = (t: real) => do { let name = "a"; hostFill((x: real, y: real) => x + y + t + StringLength(name)) }',
      [1]
    );
    expect(rows[0][0]).toBe(false);
    expect(rows[0][1]).toMatch(/reads the local `name` of type `string`/);
    expect(rows[0][2]).toBe(rows[0][3]);
  });

  test('a local that the search misses declines in the lowering', () => {
    // The option in force with no reference: the lowering finds the local
    // by its definition.
    const { fvs } = functionValues(
      'let c = (t: real) => do { let turn = t; hostApply((x: real) => x + turn) }\nc(1)'
    );
    let error: any;
    try {
      withReferenceDefinitions(new Map(), new Set(), () =>
        compile(fvs[0], { fallback: false })
      );
    } catch (e) {
      error = e;
    }
    expect(String(error?.message)).toMatch(
      /the local `turn` of a function value is not a reference of the compilation/
    );
  });
});

describe('CE-1988 references: a type alias', () => {
  test('the range of an alias is checked', () => {
    const { ce, fvs } = functionValues(
      'type alias UnitInterval = real<0..1>\nlet c = (t: real) => do { let turn: UnitInterval = t; hostApply((x: real) => x + turn) }\nc(0.5)'
    );
    const g = fvs[0];
    const r = compile(g, { references: true }) as any;
    expect(r.success).toBe(true);
    expect(r.references[0].type).toBe('UnitInterval');
    expect(r.readReferences(g)).toEqual({ turn: 0.5 });
    const turn = g.ops[0].ops[0].ops[0];
    const def = turn.valueDefinition;
    const record = activationRecordOf(def, g.ops[0].localScope)!;
    record.set(def, ce.number(2));
    expect(() => r.readReferences(g)).toThrow(StaleReferenceError);
  });
});

describe('CE-1988 references: stale references', () => {
  const SOURCE =
    'let c = (t: real) => do { let turn = t / 10; hostApply((x: real) => x + turn) }\n[c(10), c(20)]';

  test('run() without the value of a local', () => {
    const { fvs } = functionValues(SOURCE);
    const r = compile(fvs[0], { references: true }) as any;
    let error: any;
    try {
      r.run(5);
    } catch (e) {
      error = e;
    }
    expect(error).toBeInstanceOf(StaleReferenceError);
    expect(error).toBeInstanceOf(TypeError);
    expect(error.reference).toBe('turn');
    expect(() => r.run(5, {})).toThrow(StaleReferenceError);
    expect(() => r.readReferences()).toThrow(StaleReferenceError);
  });

  test('readReferences() with a function value of another literal', () => {
    const { fvs } = functionValues(
      SOURCE +
        '\nlet d = (t: real) => do { let turn = t; hostApply((x: real) => x * turn) }\nd(3)'
    );
    const r = compile(fvs[0], { references: true }) as any;
    expect(() => r.readReferences(fvs[2])).toThrow(StaleReferenceError);
  });

  test('readReferences() with a value of another type', () => {
    const { fvs } = functionValues(
      'let c = (t: number) => do { let turn = t; hostApply((x: real) => x + turn) }\n[c(1), c(2 + 3i)]'
    );
    const r = compile(fvs[0], { references: true }) as any;
    expect(r.success).toBe(true);
    expect(r.run(1, r.readReferences(fvs[0]))).toBe(2);
    expect(() => r.readReferences(fvs[1])).toThrow(StaleReferenceError);
  });

  test('a value outside the range of the type', () => {
    const { fvs } = functionValues(
      'let c = (t: real) => do { let turn: real<0..1> = t; hostApply((x: real) => x + turn) }\n[c(0.5), c(2)]'
    );
    const r = compile(fvs[0], { references: true }) as any;
    expect(r.success).toBe(true);
    expect(r.references[0].type).toBe('real<0..1>');
    expect(r.readReferences(fvs[0])).toEqual({ turn: 0.5 });
    expect(() => r.readReferences(fvs[1])).toThrow(StaleReferenceError);
  });
});

describe('CE-1988 references: values that are not finite', () => {
  test('NaN and an infinity are not of the type real', () => {
    const { fvs } = functionValues(
      'let c = (t: real) => do { let turn = t; hostApply((x: real) => x + turn) }\nc(1)'
    );
    const g = fvs[0];
    const r = compile(g, { references: true }) as any;
    expect(r.readReferences(g)).toEqual({ turn: 1 });
    // The record that the function value keeps, as a host-side write would
    // leave it.
    const turn = g.ops[0].ops[0].ops[0];
    const def = turn.valueDefinition;
    const record = activationRecordOf(def, g.ops[0].localScope)!;
    for (const v of [NaN, Infinity, -Infinity]) {
      record.set(def, g.engine.number(v));
      expect(() => r.readReferences(g)).toThrow(StaleReferenceError);
    }
  });
});

describe('CE-1988 references: the result', () => {
  test('without the option, the code puts the value in the code', () => {
    const { fvs } = functionValues(
      'let c = (t: real) => do { let turn = t / 10; hostApply((x: real) => x + turn) }\nc(10)'
    );
    const r = compile(fvs[0]) as any;
    expect(r.code).toContain('1 + a0');
    expect(r.references).toBeUndefined();
    expect(r.readReferences).toBeUndefined();
  });

  test('a result with references has no batch and is not shippable', () => {
    const { ce } = engine();
    let result: any;
    ce.declare('hostFill', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          ce.declare('kernelY', 'integer');
          result = compile(
            ce.parse('\\mathrm{kernelFn}(1, \\mathrm{kernelY})'),
            {
              references: true,
            }
          );
        } finally {
          ce.popScope();
        }
        return ce.number(0);
      },
    });
    executeEpsil(
      ce,
      'let f1 = (t: real) => do { let turn = t; hostFill((x, y) => x + y + turn) }\nf1(10)'
    );
    expect(result.success).toBe(true);
    expect(result.references.length).toBe(1);
    expect(result.broadcast).toBeUndefined();
    expect(result.broadcastAsync).toBeUndefined();
    expect(result.runAsync).toBeUndefined();
    expect(result.batch).toBeUndefined();
    expect(result.willUsePool).toBeUndefined();
    expect(result.entryPlan).toBeUndefined();
    expect(result.shippable).toBe(false);
  });

  test('a result with no reference keeps its members', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const r = compile(ce.parse('x + 1'), { references: true }) as any;
    expect(r.references).toEqual([]);
    expect(r.readReferences()).toEqual({});
    expect(typeof r.broadcast).toBe('function');
    expect(r.run({ x: 2 })).toBe(3);
  });
});

describe('CE-1988 functionLiteralKey', () => {
  test('a symbol whose value is a function value', () => {
    const { ce, fvs } = functionValues(
      'let c = (t: real) => do { let turn = t; hostApply((x: real) => x + turn) }\n[c(1), c(2)]'
    );
    ce.declare('next', { value: fvs[0] });
    expect(functionLiteralKey(ce.symbol('next'))).toBe(
      functionLiteralKey(fvs[1])
    );
    expect(functionLiteralKey(ce.parse('x + 1'))).toBeUndefined();
  });

  test('a function literal is its own key', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Add', 'x', 1], 'x']);
    const g = ce.box(['Function', ['Add', 'x', 1], 'x']);
    expect(functionLiteralKey(f)).toBeDefined();
    expect(functionLiteralKey(f)).toBe(functionLiteralKey(f));
    expect(functionLiteralKey(f)).not.toBe(functionLiteralKey(g));
  });
});

describe('CE-1988 references: a loop that the host boxes during an interpreted call', () => {
  // The loop of the host is boxed in a scope inside the call in progress, so
  // a name of its text can be a local of that call: written in the loop, or
  // added by the canonical form (the default value of a parameter of the
  // kernel). Such a local is not read through a function value, and the
  // function value of a later call can keep another record: a decline. When
  // the loop is itself a function value (written in a `do` block), it
  // compiles, and `readReferences()` refuses the kernel, which is a value
  // of another literal.
  const SCALE =
    'let saved = (x: real, y: real) => 0\nlet tick = (t: real) => do { let scale = t; let f = (x: real, y: real) => x + y; if t < 2 { saved = f } else { 0 }; hostLoop(saved) }\n[tick(1), tick(2.5), tick(7)]';
  const DEFAULT =
    'let saved = (x: real, y: real = 0) => 0\nlet tick = (t: real) => do { const k = t; let f = (x: real, y: real = k) => x + y; if t < 2 { saved = f } else { 0 }; hostLoop(saved) }\n[tick(1), tick(2.5), tick(7)]';
  test.each([
    [
      'the loop names a local of the call',
      '(y: real) => kernelFn(y, 1) + scale',
      SCALE,
      false,
    ],
    [
      'the default value of a parameter of the kernel',
      '(y: real) => kernelFn(y)',
      DEFAULT,
      false,
    ],
    [
      'the loop is a function value that names a local of the call',
      'do { (y: real) => kernelFn(y, 1) + scale }',
      SCALE,
      true,
    ],
    [
      'the loop is a function value, the default value of a parameter',
      'do { (y: real) => kernelFn(y) }',
      DEFAULT,
      true,
    ],
  ])('%s', (_, loopSource, program, compiles) => {
    const ce = new ComputeEngine();
    const rows = new WeakMap<object, any>();
    const values: { compiled: number; interpreted: number }[] = [];
    const successes: boolean[] = [];
    let stale = 0;
    ce.declare('hostLoop', {
      signature: '(any) -> real',
      evaluate: ([f]) => {
        ce.pushScope();
        try {
          ce.declare('kernelFn', { value: f });
          const loop = executeEpsil(ce, loopSource).value;
          const key = functionLiteralKey(f)!;
          let row = rows.get(key);
          if (row === undefined) {
            row = quiet(() => compile(loop, { references: true }));
            rows.set(key, row);
            successes.push(row.success);
          }
          const interpreted = ce
            .function('Apply', [loop, ce.number(2)])
            .N().re;
          // A host runs the code of a result that compiled, and the
          // interpreter otherwise, also when the references are stale.
          let compiled = interpreted;
          if (row.success)
            try {
              compiled = row.run(2, row.readReferences(f)) as number;
            } catch (e) {
              if (!(e instanceof StaleReferenceError)) throw e;
              stale += 1;
            }
          values.push({ compiled, interpreted });
          return ce.number(compiled);
        } finally {
          ce.popScope();
        }
      },
    });
    executeEpsil(ce, program);
    expect(values).toHaveLength(3);
    for (const v of values) expect(v.compiled).toBe(v.interpreted);
    expect(successes).toEqual([compiles]);
    expect(stale).toBe(compiles ? 3 : 0);
  });
});
