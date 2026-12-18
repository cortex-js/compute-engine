import { ComputeEngine } from '../../../src/compute-engine.js';
import { compile } from '../../../src/compile.js';
import { CancellationError } from '../../../src/common/interruptible.js';
import { _withIrProfileTestExtension } from '../../../src/compute-engine/compilation/ir/adapter.js';
import { implicitCompile } from '../../../src/compute-engine/implicit-compile.js';
import type {
  CompilationResult,
  CompileDiagnostic,
} from '../../../src/compute-engine/compilation/types.js';
import type { Expression } from '../../../src/compute-engine/global-types.js';
import {
  COMPLEX_FUNCTIONS,
  createJavaScriptRuntime,
  createSysRuntime,
  floorMod,
  realPow,
  REAL_FUNCTIONS,
  RUNTIME_VERSION,
  type StoredJavaScript,
} from '../../../src/compute-engine/compilation/javascript-runtime.js';
import { JS, runtimeOf } from '../../../src/compute-engine/compilation/ir/print-js.js';
import {
  compileSlice,
  sliceProgram,
} from '../../../src/compute-engine/compilation/ir/index.js';
import { ALL_PASSES } from '../../../src/compute-engine/compilation/ir/passes.js';
import { rangeCount } from '../../../src/compute-engine/numerics/range-count.js';
import {
  agrees,
  interpret,
  makeEngine,
  pointsFor,
  PROGRAMS,
} from '../ir-slice-oracle.js';

// The profile `ir` of `compile()` (experimental): the IR compiler of
// `src/compute-engine/compilation/ir`, selected with `profile: 'ir'` on the
// `javascript` target (`ir/adapter.ts`, "Selecting the pipeline" in
// `ir/README.md`). Every test goes through the public `compile()`, except
// the internal error, which adds a spelling that does not parse with a
// test-only hook of the adapter.

const IR = { profile: 'ir' } as const;

const ce = makeEngine();

type Json = unknown;

const box = (json: Json, engine: ComputeEngine = ce): Expression =>
  engine.box(json as never);

/** `compile()` with the profile and `fallback: false`: the result, or the
 *  diagnostic of the decline that it throws. */
function outcome(
  expr: Expression,
  options: Record<string, unknown> = {}
):
  | { result: CompilationResult<'javascript'> }
  | { diagnostic: CompileDiagnostic; message: string } {
  try {
    return {
      result: compile(expr, {
        ...IR,
        ...options,
        fallback: false,
      } as never) as CompilationResult<'javascript'>,
    };
  } catch (e) {
    return {
      diagnostic: (e as { diagnostic: CompileDiagnostic }).diagnostic,
      message: (e as Error).message,
    };
  }
}

/** Run `f` with `console.warn` silenced (the warning of a fallback). */
function quiet<T>(f: () => T): T {
  const spy = jest.spyOn(console, 'warn').mockImplementation(() => {});
  try {
    return f();
  } finally {
    spy.mockRestore();
  }
}

describe('the option selects the IR compiler', () => {
  test('the default route compiles with the profile: the same code', () => {
    const expr = box(['Add', 'x', ['Sin', 'x']]);
    const plain = compile(expr);
    const ir = compile(expr, IR);
    expect(plain.success && ir.success).toBe(true);
    expect(ir.code).toBe(plain.code);
    expect(ir.code).toBe('(_.x + Math.sin(_.x))');
    expect(ir.profile).toBe('ir');
    expect(plain.profile).toBe('ir');
    expect(ir.run!({ x: 1 })).toBe(plain.run!({ x: 1 }));
  });
  test('the result has the fields of a JavaScript result', () => {
    const r = compile(box(['Add', 'x', ['Multiply', 2, 'y']]), IR);
    expect(r).toMatchObject({
      target: 'javascript',
      success: true,
      calling: 'expression',
      freeSymbols: ['x', 'y'],
      unsupported: [],
      preamble: '',
      mode: 'strict',
      profile: 'ir',
      shippable: true,
      runtimeVersion: RUNTIME_VERSION,
    });
    expect(r.run!({ x: 1, y: 2 })).toBe(5);
  });
  test('the report of the inputs: freeSymbols and freeSymbolTypes', () => {
    const e = new ComputeEngine();
    const report = (json: Json, options: object = {}) => {
      const r = compile(box(json, e), { ...IR, fallback: false, ...options });
      return [r.freeSymbols, r.freeSymbolTypes];
    };
    // A declared bounded real of a scope popped before the compilation
    // keeps its declared type.
    e.pushScope();
    e.declare('u', 'real<0..5>');
    const popped = box(['Add', 'u', 1], e);
    e.popScope();
    const r = compile(popped, { ...IR, fallback: false });
    expect([r.freeSymbols, r.freeSymbolTypes]).toEqual([
      ['u'],
      { u: { type: 'real<0..5>', lowered: 'number', provenance: 'declared' } },
    ]);
    // An input of type `number` in the complex mode is read as a complex.
    e.declare('z', 'number');
    expect(report(['Add', 'z', 1], { mode: 'complex' })).toEqual([
      ['z'],
      { z: { type: 'number', lowered: 'complex', provenance: 'declared' } },
    ]);
    // A list and a tuple; an undeclared input has the type of the lowering.
    // (The canonical `Add` puts `w` first.)
    e.declare('L', 'list<real^4>');
    e.declare('P', 'tuple<real, real>');
    expect(report(['Add', ['Sum', 'L'], ['At', 'P', 1], 'w'])).toEqual([
      ['w', 'L', 'P'],
      {
        L: { type: 'vector<real^4>', lowered: 'array', provenance: 'declared' },
        P: {
          type: 'tuple<real, real>',
          lowered: 'point',
          provenance: 'declared',
        },
        w: { type: 'number', lowered: 'number', provenance: 'inferred' },
      },
    ]);
    // In the order the program first reads them: `b`, which the body of `g`
    // reads, at the call; a name of `vars` whose text the code holds is
    // listed with its type.
    e.declare('a', 'real');
    e.declare('b', 'real');
    e.assign('g', box(['Function', ['Multiply', 'b', 't'], 't'], e));
    const first = (x: Json, y: Json) => ['If', ['Greater', x, 0], y, 1];
    expect(report(first(['g', 2], 'a'))[0]).toEqual(['b', 'a']);
    expect(report(first('a', ['g', 2]))[0]).toEqual(['a', 'b']);
    e.declare('q', 'integer');
    expect(report(first('q', 'a'), { vars: { q: '_.k' } })).toEqual([
      ['q', 'a'],
      {
        q: { type: 'integer', lowered: 'number', provenance: 'declared' },
        a: { type: 'real', lowered: 'number', provenance: 'declared' },
      },
    ]);
    // A constant predicate reads no input: the value of `c` is a literal of
    // the code; the interval mode decides `0 ≤ |a|` (a program of Tycho's
    // corpus), which JavaScript computes from `a`.
    e.declare('c', { type: 'real', value: 2 });
    for (const to of ['javascript', 'glsl', 'interval-js']) {
      expect(report(['Less', 'c', 3], { to })).toEqual([[], {}]);
      // No dependency is lost: the folded `c` is in `symbolDeps`.
      const symbolDeps = new Set<string>();
      compile(box(['Less', 'c', 3], e), {
        ...IR,
        fallback: false,
        to,
        symbolDeps,
      } as never);
      expect([...symbolDeps]).toEqual(['c']);
    }
    const abs = ['LessEqual', 0, ['Abs', 'a']];
    expect(report(abs, { to: 'interval-js' })).toEqual([[], {}]);
    expect(report(abs)[0]).toEqual(['a']);
  });
  test('the out-parameters are filled: free names and user functions', () => {
    const symbolDeps = new Set<string>();
    const varsObjectRefs = new Set<string>();
    const r = compile(box(['Add', ['h2', 'x'], 'y']), {
      ...IR,
      symbolDeps,
      varsObjectRefs,
    });
    expect(r.success).toBe(true);
    expect([...varsObjectRefs].sort()).toEqual(['x', 'y']);
    expect([...symbolDeps].sort()).toEqual(['f', 'g', 'h2']);
  });
  test('the option is an error with another target', () => {
    expect(() =>
      compile(box(['Add', 'x', 1]), { ...IR, to: 'wgsl' } as never)
    ).toThrow(
      /the profile `"ir"` is defined for the targets `"javascript"`, `"glsl"` and `"interval-js"` only/
    );
  });
});

describe('a decline', () => {
  test('falls back to the interpreter with the diagnostic', () => {
    const r = quiet(() => compile(box(['LogBarnesG', 'x']), IR));
    expect(r.success).toBe(false);
    expect(r.diagnostic).toMatchObject({
      code: 'outside-profile',
      kind: 'capability',
      operator: 'LogBarnesG',
      value: 'LogBarnesG(x)',
    });
    // The interpreter's `LogBarnesG(4)`, ln 2.
    expect(r.run!({ x: 4 })).toBeCloseTo(Math.LN2, 12);
  });
  test('with fallback: false is thrown', () => {
    const o = outcome(box(['LogBarnesG', 'x']));
    expect('diagnostic' in o && o.diagnostic.code).toBe('outside-profile');
    expect('message' in o && o.message).toMatch(
      /^Could not compile: LogBarnesG\(x\)/
    );
  });

  const OPTIONS: [string, Record<string, unknown>][] = [
    ['quadrature', { quadrature: 'monte-carlo' }],
  ];
  test.each(OPTIONS)('of the option %s names it', (name, options) => {
    const o = outcome(box(['Add', ['At', 'L', 1], 'x']), options);
    expect('diagnostic' in o && o.diagnostic.code).toBe('outside-profile');
    expect('message' in o && o.message).toContain(`the option \`${name}\``);
  });
  test('iterationBudget follows the public rule: a Sum over it is NaN, a Loop over it throws', () => {
    const o = outcome(box(['Sum', 'k', ['Limits', 'k', 1, 'n']]), {
      iterationBudget: 10,
    });
    expect('result' in o && o.result.run!({ n: 10 })).toBe(55);
    expect('result' in o && o.result.run!({ n: 11 })).toBeNaN();
    const loop = box([
      'Block',
      ['Declare', 's', { dict: { value: 0 } }],
      [
        'Loop',
        ['Assign', 's', ['Add', 's', 'k']],
        ['Element', 'k', ['Range', 1, 'n']],
      ],
      's',
    ]);
    const l = outcome(loop, { iterationBudget: 10 });
    expect('result' in l && l.result.run!({ n: 10 })).toBe(55);
    expect(() => 'result' in l && l.result.run!({ n: 11 })).toThrow(
      CancellationError
    );
    const r = outcome(box(['Add', 'x', 1]), { iterationBudget: 10 });
    expect('result' in r && r.result.run!({ x: 1 })).toBe(2);
  });
  test('options that the profile maps are admitted', () => {
    for (const options of [
      { cse: false },
      { cse: true },
      { constantFold: true },
      { mode: 'strict' },
      { mode: 'complex' },
      { entryChecks: false },
      { quadrature: 'adaptive' },
      // The JavaScript target ignores `storage` (`CompilationOptions.storage`).
      { storage: { x: 'sampler2D' } },
      { constantFold: false },
      { vars: {} },
    ]) {
      const o = outcome(box(['Add', 'x', 1]), options);
      expect([options, 'result' in o]).toEqual([options, true]);
    }
  });
  test('a vars name is the host text, read at each use, never folded', () => {
    const engine = makeEngine();
    // `av`, not the `a` of the engine, which is declared `any`.
    engine.assign('av', 5);
    const r = compile(box(['Add', ['Multiply', 'av', 'av'], 'x'], engine), {
      ...IR,
      vars: { av: '_.b' },
      fallback: false,
    });
    // The engine value of `av` is not read; `_.b` is. A vars name whose
    // text the code holds is in `freeSymbols`.
    expect(r.run!({ x: 1, b: 3 } as never)).toBe(10);
    expect(r.freeSymbols).toEqual(['av', 'x']);
    const n = compile(box(['Add', 'y', 1]), {
      ...IR,
      vars: { y: '-8' },
      fallback: false,
    });
    expect(n.run!({})).toBe(-7);
    // Each read is evaluated, in program order.
    let calls = 0;
    const draw = () => ++calls;
    const twice = compile(box(['Subtract', 'w', 'w']), {
      ...IR,
      vars: { w: '_.draw()' },
      fallback: false,
    });
    expect(twice.run!({ draw } as never)).toBe(-1);
    expect(calls).toBe(2);
  });
  test('a vars text is one parenthesised operand, also with a line comment', () => {
    const run = (json: Json, vars: Record<string, string>) =>
      compile(box(json), { ...IR, vars, fallback: false }).run!({
        y: 7,
      } as never);
    expect(run(['Multiply', 'x', 2], { x: '5 - 3' })).toBe(4);
    expect(run(['Add', 'x', 1], { x: '_.y // c' })).toBe(8);
    // An entry named `__proto__` is an entry, not a prototype.
    const proto = JSON.parse('{"__proto__": "_.y"}') as Record<string, string>;
    expect(run(['Add', '__proto__', 1], proto)).toBe(8);
  });
  test('a vars name in a function, as a call, or of a list type declines', () => {
    for (const [json, vars, cause] of [
      [['Function', ['Add', 'a', 't'], 't'], { a: '2' }, /in a function/],
      [['g', 'x'], { g: '((t) => t)' }, /a call of the vars name `g`/],
      [['Add', 'q', 1], { q: '$1' }, /not a source text/],
      // `$#0` is a placeholder of a spelling too (the length of a list).
      [['Add', 'q', 1], { q: "_['$#0']" }, /not a source text/],
    ] as [Json, Record<string, string>, RegExp][]) {
      const o = outcome(box(json), { vars });
      expect('message' in o && o.message).toMatch(cause);
    }
  });
});

describe('the result', () => {
  test('a warning of a random frame is in the public shape', () => {
    const r = compile(
      box(['WithRandomSeed', 1, ['Add', ['Random'], ['Random']]]),
      IR
    );
    expect(r.success).toBe(true);
    expect(r.warnings).toEqual([
      expect.objectContaining({
        code: 'seeded-draw-order',
        kind: 'correctness',
      }),
    ]);
  });
  test('a root function literal runs with positional arguments', () => {
    const r = compile(
      box(['Function', ['Add', ['Multiply', 'a', 'a'], 'b'], 'a', 'b']),
      IR
    );
    expect(r.calling).toBe('lambda');
    expect(r.freeSymbols).toEqual([]);
    expect((r.run as (a: number, b: number) => number)(3, 1)).toBe(10);
  });
  test('a root function literal with a list parameter of run-time length', () => {
    const r = compile(
      box([
        'Function',
        ['Add', ['Multiply', 'a', ['Sum', 'L']], 'b'],
        'a',
        ['Typed', 'L', "'list<real>'"],
        'b',
      ]),
      IR
    );
    expect(r.calling).toBe('lambda');
    const run = r.run as (a: number, l: unknown, b: number) => number;
    expect(run(2, [1, 2.5], 1)).toBe(8);
    expect(run(2, [], 1)).toBe(1);
    expect(run(2, [4], 0)).toBe(8);
    // The entry check names the list by its argument.
    expect(() => run(2, '12', 1)).toThrow(
      /argument 2 is compiled as a JavaScript array/
    );
    expect(() => run({ re: 1, im: 1 } as never, [1], 1)).toThrow(
      /argument 1 was compiled as a real number/
    );
  });
  test('a root function literal that reads a free name declines', () => {
    // The engine calls the code with the arguments only: `Solve` would read
    // `x > a` as false for every candidate.
    const o = outcome(box(['Function', ['Add', 'a', 'x'], 'a']));
    expect('diagnostic' in o && o.diagnostic).toMatchObject({
      code: 'outside-profile',
      binding: 'x',
    });
  });
  test('with constantFold: false the lowering evaluates no closed sub-expression', () => {
    const folded = compile(box(['Add', 'x', ['Sin', 2]]), IR);
    const kept = compile(box(['Add', 'x', ['Sin', 2]]), {
      ...IR,
      constantFold: false,
    });
    expect(folded.code).not.toMatch(/Math\.sin/);
    expect(kept.code).toMatch(/Math\.sin\(2\)/);
    expect(kept.run!({ x: 1 })).toBeCloseTo(1 + Math.sin(2), 15);
  });
  test('a root function literal of no parameter is a lambda', () => {
    for (const json of [
      ['Function', 42],
      ['Function', ['Sqrt', 2]],
    ]) {
      const r = compile(box(json), IR);
      expect([json, r.calling]).toEqual([json, 'lambda']);
      expect((r.run as () => number)()).toBeCloseTo(
        json[1] === 42 ? 42 : Math.SQRT2,
        15
      );
    }
    const o = outcome(box(['Function', ['Add', 'x', 1]]));
    expect('diagnostic' in o && o.diagnostic).toMatchObject({
      code: 'outside-profile',
      binding: 'x',
    });
  });
  test('the free names of a declined literal are in varsObjectRefs', () => {
    const varsObjectRefs = new Set<string>();
    expect(() =>
      compile(box(['Function', ['Add', 'a', 'x'], 'a']), {
        ...IR,
        varsObjectRefs,
        fallback: false,
      })
    ).toThrow(/free name/);
    expect([...varsObjectRefs]).toEqual(['x']);
  });
  test('the entry check refuses a string for a list input', () => {
    const r = compile(box(['At', 'L', 1]), IR);
    expect(r.run!({ L: [5, 6, 7] } as never)).toBe(5);
    expect(() => r.run!({ L: '12' } as never)).toThrow(
      /`L` is compiled as a JavaScript array/
    );
  });
  test('an operator with no definition is named as unknown', () => {
    const o = outcome(box(['Quotient', 'n', 3]));
    expect('message' in o && o.message).toMatch(/unknown operator/);
  });
  test('the entry check refuses a complex value for a real input', () => {
    const r = compile(box(['Add', 'x', 1]), IR);
    expect(() => r.run!({ x: { re: 1, im: 2 } } as never)).toThrow(
      /`x` was compiled as a real number/
    );
    const off = compile(box(['Add', 'x', 1]), { ...IR, entryChecks: false });
    expect(() => off.run!({ x: { re: 1, im: 2 } } as never)).not.toThrow();
  });
});

describe('values against the interpreter', () => {
  // The first 40 programs of the slice's hand-chosen set that the profile
  // compiles, through the public `compile()`.
  const programs = PROGRAMS.map((json) => box(json)).filter(
    (e) => 'result' in outcome(e)
  );
  test('at least 40 programs compile', () =>
    expect(programs.length).toBeGreaterThanOrEqual(40));
  test.each(programs.slice(0, 40).map((e) => [e.toString(), e]))(
    '%s',
    (_, expr) => {
      const r = compile(expr as Expression, IR);
      for (const point of pointsFor(expr as Expression)) {
        const expected = interpret(ce, expr as Expression, point);
        if (expected === 'engine-error') continue;
        let value: unknown;
        try {
          value = r.run!(point as never);
        } catch {
          value = undefined;
        }
        expect([point, agrees(value, expected)]).toEqual([point, true]);
      }
    }
  );
});

describe('an internal error', () => {
  // A row whose spelling does not parse: the printer's check fails.
  const broken = <T>(f: () => T): T =>
    _withIrProfileTestExtension(
      {
        rows: [
          {
            head: 'LogBarnesG',
            arity: 1,
            signatures: [[['real'], 'real', 'broken']],
            threads: false,
            effect: 'pure',
          },
        ],
        spellings: { broken: '($0 +' },
      },
      f
    );

  test('is a compile-error and falls back', () => {
    const r = broken(() => quiet(() => compile(box(['LogBarnesG', 'x']), IR)));
    expect(r.success).toBe(false);
    expect(r.diagnostic?.code).toBe('compile-error');
    expect(r.diagnostic?.message).toMatch(/internal error/);
    expect(r.run!({ x: 4 })).toBeCloseTo(Math.LN2, 12);
  });
  test('with fallback: false is thrown as a compile-error', () => {
    const o = broken(() => outcome(box(['LogBarnesG', 'x'])));
    expect('diagnostic' in o && o.diagnostic.code).toBe('compile-error');
  });
});

describe('a row whose head is the name of an IR operation', () => {
  // The lowering names some rows by their IR operation (`log2`, `div.q`,
  // `rangecount`); a `vars` name or an extension row with such a head is not
  // that operation.
  const programs: Json[] = [
    ['Log', 'x', 2],
    ['Multiply', 'x', ['Rational', 1, 3]],
    ['Length', ['Range', 1, 'x']],
    ['At', ['List', 'x', ['Sin', 'x'], 3], 2],
  ];
  const code = (json: Json, options: Record<string, unknown> = {}) =>
    compile(box(json), { ...IR, ...options, fallback: false }).code;
  const names = ['log2', 'elem', 'div.q', 'rangestep', 'rangecount', 'at'];
  test('a vars name', () => {
    const vars = Object.fromEntries(names.map((n) => [n, '1']));
    for (const json of programs)
      expect([json, code(json, { vars })]).toEqual([json, code(json)]);
  });
  test('an extension row', () => {
    const extension = {
      rows: names.map((head) => ({
        head,
        arity: 'variadic' as const,
        signatures: [[['real'], 'real', 'intercepted'] as const],
        threads: false,
        effect: 'pure' as const,
      })),
      spellings: { intercepted: '(-$0)' },
    };
    for (const json of programs) {
      const expected = code(json);
      expect([
        json,
        _withIrProfileTestExtension(extension as never, () => code(json)),
      ]).toEqual([json, expected]);
    }
  });
});

describe('a cancellation', () => {
  // A row whose fold is cancelled: `Length(L)` is the constant 3, so the
  // `fold` pass folds `LogBarnesG(3)` with the row.
  test('propagates, with fallback', () => {
    const cancelled = {
      rows: [
        {
          head: 'LogBarnesG',
          arity: 1,
          signatures: [[['real'], 'real', 'si']],
          threads: false,
          effect: 'pure',
          fold: () => {
            throw new CancellationError({ cause: 'aborted' });
          },
        },
      ],
      spellings: { si: '_SYS.sinIntegral($0)' },
    } as const;
    let error: unknown;
    try {
      _withIrProfileTestExtension(cancelled, () =>
        quiet(() => compile(box(['LogBarnesG', ['Length', 'L']]), IR))
      );
    } catch (e) {
      error = e;
    }
    expect((error as Error | undefined)?.name).toBe('CancellationError');
  });
});

describe('stored code', () => {
  /** The fields of `r` that a host stores, through JSON. */
  const stored = (r: CompilationResult<'javascript'>): StoredJavaScript =>
    JSON.parse(
      JSON.stringify({
        code: r.code,
        preamble: r.preamble,
        preambleOnce: r.preambleOnce,
        preamblePerCall: r.preamblePerCall,
        callCode: r.callCode,
        reconstructionDigits: r.reconstructionDigits,
        calling: r.calling,
        entryPlan: r.entryPlan,
        mode: r.mode,
        runtimeVersion: r.runtimeVersion,
        shippable: r.shippable,
        profile: r.profile,
      })
    );
  const rt = createJavaScriptRuntime();
  test('a single-return expression is stored without an IIFE', () => {
    const r = compile(box(['Add', 'x', 1]), { ...IR, inputs: { x: 'real' } });
    expect(r.code).toBe('(_.x + 1)');
    expect(r.run!({ x: 2 })).toBe(3);
    expect(rt.load(stored(r))({ x: 2 })).toBe(3);
  });

  test('a final function call is stored without a temporary or IIFE', () => {
    const e = new ComputeEngine();
    e.parse('f(t) := t^2 + 1').evaluate();
    const r = compile(e.parse('f(x)'), { ...IR, inputs: { x: 'real' } });
    expect(r.code).toBe('u0_f(_.x)');
    expect(rt.load(stored(r))({ x: 3 })).toBe(10);
    const interval = compile(e.parse('f(x)'), {
      to: 'interval-js',
      inputs: { x: 'real' },
    });
    expect(interval.code).toBe('u0_f(_.x)');
    expect(interval.run!({ x: { lo: 3, hi: 3 } })).toEqual({
      kind: 'interval',
      value: { lo: 10, hi: 10 },
    });
    const constant = compile(e.parse('f(2)'), { to: 'interval-js' });
    expect(constant.preamblePerCall).toContain('u0_f(');
  });

  test('adding a negative literal emits subtraction', () => {
    const e = new ComputeEngine();
    const expression = e.box(['Add', 'x', -7]);
    const r = compile(expression, { ...IR, inputs: { x: 'real' } });
    expect(r.code).toBe('(_.x - 7)');
    expect(r.run!({ x: 2 })).toBe(-5);
    expect(
      compile(expression, { to: 'glsl', inputs: { x: 'real' } }).code
    ).toBe('(x - 7.0)');
  });

  test('a stored result loads and gives the values of run()', () => {
    const cases: [Json, Record<string, unknown>[]][] = [
      [
        ['Add', ['Sin', 'x'], ['Power', 'x', 0.5]],
        [{ x: 2 }, { x: 0.25 }],
      ],
      // A helper and a user function: `preambleOnce`.
      [['Add', ['At', 'L', 2], ['h2', 'x']], [{ L: [1, 2, 3], x: 0.5 }]],
      [
        ['Sum', ['Mod', 'k', 3], ['Limits', 'k', 1, 'n']],
        [{ n: 10 }, { n: 0 }],
      ],
      [['Map', ['Function', ['Gamma', 'u'], 'u'], 'L'], [{ L: [0.5, 3] }]],
    ];
    for (const [json, points] of cases) {
      const r = compile(box(json), IR);
      expect([json, r.profile]).toEqual([json, 'ir']);
      const f = rt.load(stored(r));
      for (const p of points) expect([json, f(p)]).toEqual([json, r.run!(p)]);
    }
  });
  test('a stored lambda and a stored complex result load', () => {
    const lambda = compile(box(['Function', ['Multiply', 'u', 'u'], 'u']), IR);
    expect(lambda.calling).toBe('lambda');
    expect(rt.load(stored(lambda))(3)).toBe(9);
    const z = compile(box(['Sqrt', 'x']), { ...IR, mode: 'complex' });
    expect(rt.load(stored(z))({ x: -4 })).toEqual({ re: 0, im: 2 });
    expect(rt.load(stored(z))({ x: 4 })).toBe(2);
  });
  test('run() and the loaded code agree: a complex list result, a {re, im} value for a real input', () => {
    /** The value of `f(...args)`, or the class of the error it throws. */
    const outcomeOf = (f: (...a: unknown[]) => unknown, ...args: unknown[]) => {
      try {
        return { value: f(...args) };
      } catch (e) {
        return { error: (e as Error).constructor.name };
      }
    };
    // A list whose cells are complex, some of imaginary part 0.
    const list = compile(box(['Map', ['Function', ['Sqrt', 'u'], 'u'], 'D']), {
      ...IR,
      mode: 'complex',
    });
    expect(list.profile).toBe('ir');
    const point = { D: [4, -9, 0.25] };
    const local = outcomeOf(list.run as never, point);
    expect(local).toEqual({ value: [2, { re: 0, im: 3 }, 0.5] });
    expect(outcomeOf(rt.load(stored(list)), point)).toEqual(local);
    // A `{re, im}` value for a real input.
    const real = compile(box(['Add', 'x', 1]), IR);
    const bad = { x: { re: 1, im: 2 } };
    const thrown = outcomeOf(real.run as never, bad);
    expect(thrown).toEqual({ error: 'TypeError' });
    expect(outcomeOf(rt.load(stored(real)), bad)).toEqual(thrown);
  });
  test('a stored result with an iteration budget counts the passes of a call', () => {
    const r = compile(
      box([
        'Block',
        ['Declare', 's', { dict: { value: 0 } }],
        [
          'Loop',
          ['Assign', 's', ['Add', 's', 'k']],
          ['Element', 'k', ['Range', 1, 'n']],
        ],
        's',
      ]),
      { ...IR, iterationBudget: 5 }
    );
    expect(r.profile).toBe('ir');
    const f = rt.load(stored(r));
    expect(f({ n: 5 })).toBe(15);
    // A second call starts with a count of 0.
    expect(f({ n: 5 })).toBe(15);
    expect(() => f({ n: 6 })).toThrow(CancellationError);
  });
  test('a batch loader reads a list of booleans as a shared list, and a boolean input as a column', () => {
    const engine = new ComputeEngine();
    engine.declare('B3', 'list<boolean^3>');
    engine.declare('x', 'real');
    engine.declare('p', 'boolean');
    const r = compile(box(['If', ['At', 'B3', 1], 'x', 0], engine), IR);
    expect(r.profile).toBe('ir');
    const B3 = [true, false, true];
    const cells = [5, 6, 7].map((x) => r.run!({ B3, x } as never));
    expect(cells).toEqual([5, 6, 7]);
    const batch = rt.loadBroadcast(stored(r))({
      B3: B3 as never,
      x: new Float64Array([5, 6, 7]),
    });
    expect([...batch]).toEqual(cells);
    // An empty column of booleans is an empty batch.
    const q = compile(box(['If', 'p', 'x', 1], engine), IR);
    expect(q.profile).toBe('ir');
    const empty = rt.loadBroadcast(stored(q))({
      p: [] as never,
      x: new Float64Array([]),
    });
    expect([...empty]).toEqual([]);
  });
  test('the deadline count of a loop is on the frame: a step budget is not charged by earlier calls', () => {
    const engine = makeEngine();
    const r = compile(
      box(
        [
          'Block',
          ['Declare', 's', { dict: { value: 0 } }],
          [
            'Loop',
            ['Assign', 's', ['Add', 's', 'k']],
            ['Element', 'k', ['Range', 1, 'n']],
          ],
          's',
        ],
        engine
      ),
      IR
    );
    expect(r.profile).toBe('ir');
    for (let call = 0; call < 6; call++)
      expect(
        engine.withStepBudget({ steps: 0 }, () => r.run!({ n: 600 }))
      ).toBe(180300);
  });
  test('a negative base reads its exponent to the same digits in run() and in loaded code', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    engine.declare('Z', 'complex');
    engine.declare('W', 'real');
    const r = compile(box(['Power', 'Z', 'W'], engine), IR);
    expect(r.profile).toBe('ir');
    expect(r.reconstructionDigits).toBeDefined();
    const point = { Z: -8, W: 0.333333333333333 };
    expect(rt.load(stored(r))(point)).toEqual(r.run!(point as never));
  });
  test('a stored lambda with helpers loads from code alone', () => {
    const r = compile(
      box(['Function', ['Add', ['h2', 'u'], ['Round', 'u']], 'u']),
      IR
    );
    expect([r.profile, r.calling]).toEqual(['ir', 'lambda']);
    expect(r.callCode).toBeDefined();
    const subset = JSON.parse(
      JSON.stringify({
        code: r.code,
        preamble: r.preamble,
        calling: r.calling,
        runtimeVersion: r.runtimeVersion,
      })
    );
    const run = r.run as unknown as (u: number) => unknown;
    expect(rt.load(subset)(1.5)).toBe(run(1.5));
    expect(rt.load(stored(r))(1.5)).toBe(run(1.5));
  });
  test('a draw and an integral are not shippable', () => {
    for (const json of [
      ['Add', 'x', ['Random']],
      ['NIntegrate', ['Function', ['Sin', 't'], 't'], 0, 'x'],
    ]) {
      const r = compile(box(json), IR);
      expect([json, r.profile, r.shippable]).toEqual([json, 'ir', false]);
    }
    expect(compile(box(['Sin', 'x']), IR).shippable).toBe(true);
  });
  test('every member of the runtime that the code calls is a member of _SYS', () => {
    const sys = createSysRuntime() as unknown as Record<string, unknown>;
    // Array helpers belong to the engine that owns the cells.
    const bound = runtimeOf(ce, undefined, {
      names: [],
      refs: [],
      makers: [],
      stores: false,
      cellAccess: true,
    }) as unknown as Record<string, unknown>;
    const names = new Set<string>();
    const spellings = [
      ...Object.values(JS.ops).map((s) => (typeof s === 'string' ? s : s.text)),
      ...Object.values(JS.helpers),
      ...Object.values(JS.regions).flatMap((region) => {
        const s = region({
          outs: ['o', 'p'],
          types: [],
          args: ['a', 'b'],
          params: ['k'],
        });
        return [...s.open, ...s.close(['y', 'z'])];
      }),
      ...JS.loopOpen('k', '1', '2', true),
    ];
    for (const text of spellings)
      for (const [, path] of text.matchAll(/_SYS\.([\w.]+)\(/g))
        names.add(path);
    expect(names.size).toBeGreaterThan(40);
    for (const path of names) {
      const [head, member] = path.split('.');
      // `_SYS.state` is bound for one program by `runtimeOf()`, as
      // `_SYS.hosts` and `_SYS.arrays` are: code that calls it is not stored.
      // So is `_SYS.slots`, the record of compiled code (CE-1988).
      if (head === 'state' || head === 'slots') continue;
      const entry = head === 'arrays' ? bound[head] : sys[head];
      const value =
        member === undefined
          ? entry
          : (entry as Record<string, unknown>)[member];
      expect([path, typeof value]).toEqual([path, 'function']);
    }
    // `_SYS.ir` holds the functions that the folds compute.
    const ir = sys.ir as Record<string, unknown>;
    for (const [k, f] of Object.entries({
      ...REAL_FUNCTIONS,
      ...COMPLEX_FUNCTIONS,
    }))
      expect([k, ir[k] === f]).toEqual([k, true]);
    expect([ir.pow, ir.mod, sys.rangeCount]).toEqual([
      realPow,
      floorMod,
      rangeCount,
    ]);
  });
});

describe('the compilations of the engine', () => {
  test('the engine compiles its own compilations with the profile ir', () => {
    const engine = new ComputeEngine();
    const lambda = engine.box(['Function', ['Multiply', 'u', 2], 'u']);
    const admitted = implicitCompile(engine, lambda, 'nd');
    expect(admitted?.profile).toBe('ir');
    expect((admitted?.run as (u: number) => number)(3)).toBe(6);
    // A decline: no compiled function, the caller interprets.
    const declined = implicitCompile(
      engine,
      engine.box(['Function', ['LogBarnesG', 'u'], 'u']),
      'nd'
    );
    expect(declined).toBeUndefined();
  });
});

describe('the default route', () => {
  test('a compilation with no option is that of the profile', () => {
    for (const json of PROGRAMS.slice(0, 20)) {
      const r = quiet(() => compile(box(json)));
      const p = quiet(() => compile(box(json), { profile: 'ir' }));
      expect([json, r.success, r.code]).toEqual([json, p.success, p.code]);
    }
  });
});

//
// Coverage from Tycho's corpus audit: inputs of an extended-real type, a
// constant local, a user function that reads an input, Degrees and Cot
//

/** Compile `json` with the profile and `options`, and compare its value
 *  with the interpreter's (within 1e-12) at each point, where the
 *  interpreter gives a number. */
function againstInterpreter(
  engine: ComputeEngine,
  json: Json,
  points: Record<string, number | number[]>[],
  options: Record<string, unknown> = {}
): CompilationResult<'javascript'> {
  const expr = box(json, engine);
  const r = compile(expr, {
    ...IR,
    ...options,
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  expect(r.profile).toBe('ir');
  for (const point of points) {
    const expected = interpret(engine, expr, point);
    expect(typeof expected === 'number' || Array.isArray(expected)).toBe(true);
    const v = (r.run as (x: unknown) => unknown)(point);
    expect([point, agrees(v, expected)]).toEqual([point, true]);
  }
  return r;
}

describe('an input of an extended-real type is on the real lane', () => {
  test('a list and a scalar of nan | real | signed_infinity (the witnesses)', () => {
    const engine = new ComputeEngine();
    engine.declare('S', 'list<nan | real | signed_infinity>');
    engine.declare('J', 'integer');
    engine.declare('L', 'real');
    engine.declare('sigma', 'nan | real | signed_infinity');
    const points = [
      { S: [0.5, 2, -1.25], J: 2, L: 3 },
      { S: [1.5, -0.75, 4], J: 3, L: 0.7 },
    ];
    againstInterpreter(
      engine,
      ['Cos', ['Divide', ['Multiply', 2, 'Pi', ['At', 'S', 'J']], 'L']],
      points
    );
    againstInterpreter(
      engine,
      [
        'List',
        ['Multiply', 'sigma', ['Subtract', ['At', 'S', 2], ['At', 'S', 1]]],
        ['Multiply', 'sigma', ['Subtract', ['At', 'S', 3], ['At', 'S', 2]]],
      ],
      points.map((p, i) => ({ ...p, sigma: [10, -2.5][i] }))
    );
  });
  test('the option inputs, real | signed_infinity | ~oo, and an integer union with nan', () => {
    const engine = new ComputeEngine();
    const r = compile(box(['Add', ['Multiply', 'w', 'k'], 'q'], engine), {
      ...IR,
      fallback: false,
      inputs: {
        w: 'real | signed_infinity | ~oo',
        k: 'integer | nan',
        q: 'nan | real<0..1>',
      },
    } as never) as CompilationResult<'javascript'>;
    expect([...r.freeSymbols!].sort()).toEqual(['k', 'q', 'w']);
    expect((r.run as (x: unknown) => number)({ w: 1.5, k: 3, q: 0.25 })).toBe(
      4.75
    );
    engine.declare('k2', 'integer | nan');
    // On the real lane, not the integer lane: a real Mod, and k2 / 2 is real.
    againstInterpreter(
      engine,
      ['Add', ['Mod', 'k2', 3], ['Divide', 'k2', 2]],
      [{ k2: 7 }, { k2: -4 }]
    );
  });
  test('the GLSL target reads the type by the same rule', () => {
    const engine = new ComputeEngine();
    engine.declare('sigma', 'nan | real | signed_infinity');
    engine.declare('S', 'list<(real | signed_infinity)^3>');
    const code = compileSlice(
      box(['Multiply', 'sigma', ['At', 'S', 2]], engine),
      { target: 'glsl' }
    ).code;
    expect(code).toMatch(/float in0_sigma/);
    expect(code).toMatch(/vec3 in1_S/);
  });
});

describe('a Declare with the attribute constant', () => {
  test('a constant local read twice; constant: False is a local', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    const constant = (c: boolean, value: number) => ({
      dict: { value, constant: c },
    });
    againstInterpreter(
      engine,
      [
        'Block',
        ['Declare', 'K', constant(true, 240)],
        ['Add', ['Multiply', 'K', 'x'], ['Divide', 'K', 7]],
      ],
      [{ x: 0.5 }, { x: -3.25 }]
    );
    againstInterpreter(
      engine,
      [
        'Block',
        ['Declare', 't', constant(false, 1)],
        ['Assign', 't', ['Add', 't', 'x']],
        't',
      ],
      [{ x: 2.5 }, { x: -1 }]
    );
  });
  test('an Assign to a constant local declines (the interpreter refuses it)', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    const o = outcome(
      box(
        [
          'Block',
          ['Declare', 'K', { dict: { value: 240, constant: true } }],
          ['Assign', 'K', 'x'],
          'K',
        ],
        engine
      )
    );
    expect('message' in o && o.message).toMatch(/a write to a constant/);
  });
});

describe('a user function that reads an input of the compilation', () => {
  /** An engine with `x`, `y`, `n` and `m_s` declared real (`m_s` holds
   *  3), and the functions of the witnesses. */
  const engine = (): ComputeEngine => {
    const e = new ComputeEngine();
    for (const name of ['x', 'y', 'n', 'm_s', 'N', 'h', 'r', 't', 'u', 'v'])
      e.declare(name, 'real');
    e.assign('m_s', 3);
    e.assign(
      'TychoCertificate55',
      box(['Function', ['Multiply', 'n', 2.5]], e)
    );
    e.assign(
      'F_s',
      box(['Function', ['Add', ['Multiply', 'a', 'm_s'], 'b'], 'a', 'b'], e)
    );
    return e;
  };
  const symbolic = ['x', 'y', 'N', 'n', 'h', 'r', 't', 'u', 'v'];

  test('the witnesses: TychoCertificate55() reads n, F_s reads m_s', () => {
    const e = engine();
    const r = againstInterpreter(
      e,
      ['TychoCertificate55'],
      [{ n: 2 }, { n: -0.3 }],
      {
        symbolic,
      }
    );
    expect(r.freeSymbols).toEqual(['n']);
    const s = againstInterpreter(
      e,
      ['Floor', ['Divide', ['F_s', 'x', 'y'], 6.3]],
      [
        { x: 2, y: 5, m_s: 7 },
        { x: -1.5, y: 40, m_s: 2.25 },
      ],
      { symbolic: [...symbolic, 'm_s'] }
    );
    expect(s.freeSymbols).toEqual(['x', 'y', 'm_s']);
  });
  test('through two levels of calls, and one definition called twice', () => {
    const e = engine();
    e.assign('G', box(['Function', ['Multiply', 2, ['F_s', 'c', 1]], 'c'], e));
    const r = againstInterpreter(
      e,
      ['Add', ['G', 'x'], ['F_s', 'y', 'x'], ['F_s', 1, 2]],
      [
        { x: 2, y: 0.5, m_s: 4 },
        { x: -3, y: 7, m_s: 0.5 },
      ],
      { symbolic: ['m_s'] }
    );
    expect(r.freeSymbols).toEqual(['x', 'm_s', 'y']);
    // One function per definition and lane of its arguments, and each call
    // passes m_s: the call of G, and in G the call of F_s. F_s has three:
    // a parameter of no stated type keeps the integer lane (CE-2050), so
    // `F_s(y, x)`, `F_s(1, 2)` and `F_s(c, 1)` of G each call their own.
    expect(r.preambleOnce.match(/const u\d+_Fs =/g)).toHaveLength(3);
    expect(r.code.match(/_G\(_\.x, _\.m_s\)/g)).toHaveLength(1);
    expect(r.preambleOnce).toMatch(/u\d+_Fs\(v\d+, 1, v\d+\)/);
    expect(r.code.match(/_\.m_s/g)).toHaveLength(3);
  });
  test('a recursive function that reads an input passes it to its recursive call', () => {
    const e = engine();
    e.declare('k', 'integer');
    const recursive = (name: string, base: Json, step: Json) => {
      e.declare(name, '(integer) -> real');
      e.assign(
        name,
        box(
          [
            'Function',
            [
              'If',
              ['LessEqual', 'j', 0],
              base,
              ['Add', step, ['Multiply', 0.5, [name, ['Subtract', 'j', 1]]]],
            ],
            'j',
          ],
          e
        )
      );
    };
    // The input read before the recursive call, and in one arm only.
    recursive('R', 'n', 'n');
    const r = againstInterpreter(
      e,
      ['R', 'k'],
      [
        { k: 4, n: 1.5 },
        { k: 0, n: -2 },
      ]
    );
    expect(r.preambleOnce).toMatch(/u\d+_R\(\(v\d+ - 1\), v\d+\)/);
    recursive('R0', 1.5, 2);
    againstInterpreter(e, ['R0', 'k'], [{ k: 4 }, { k: 0 }]);
    // Read after it, through a function called with the recursive call
    // (`neyret/tdyz9z5uxb`), and two inputs.
    e.assign(
      'Sc',
      box(['Function', ['Add', ['Multiply', 'y', 'u'], 'n'], 'u'], e)
    );
    recursive('Ra', 'x', ['Sc', ['Ra', ['Subtract', 'j', 1]]]);
    againstInterpreter(
      e,
      ['Ra', 'k'],
      [
        { k: 3, x: 0.7, y: 1.5, n: -0.25 },
        { k: 0, x: -2, y: 3, n: 1 },
      ]
    );
  });
  test('a recursive function that reads a list or a point input', () => {
    const e = engine();
    e.declare('k', 'integer');
    e.declare('L', 'list<real^3>');
    e.declare('Pt', 'tuple<real, real>');
    const fn = (name: string, body: Json) => {
      e.declare(name, '(integer) -> real');
      e.assign(name, box(['Function', body, 'j'], e));
    };
    // prettier-ignore
    fn('Rl', ['If', ['LessEqual', 'j', 0], 0, ['Add', ['Rl', ['Subtract', 'j', 1]], ['At', 'L', ['Add', ['Mod', 'j', 3], 1]]]]);
    againstInterpreter(
      e,
      ['Rl', 'k'],
      [
        { k: 7, L: [0.5, -1, 2] },
        { k: 0, L: [1, 2, 3] },
      ]
    );
    // prettier-ignore
    fn('Rp', ['If', ['LessEqual', 'j', 0], ['At', 'Pt', 1], ['Multiply', ['Rp', ['Subtract', 'j', 1]], ['At', 'Pt', 2]]]);
    const r = compile(box(['Rp', 'k'], e), { ...IR, fallback: false });
    // The interpreter reads a tuple input that the test cannot give it.
    for (const [k, p] of [
      [3, [0.5, -1]],
      [0, [3, 4]],
    ] as const)
      expect(r.run!({ k, Pt: p } as never)).toBe(p[0] * p[1] ** k);
  });
  test('a recursive function that reads inputs, called from the entry and from a function that reads another', () => {
    const e = engine();
    e.declare('k', 'integer');
    e.declare('Rc', '(integer) -> real');
    e.declare('Gc', '(integer) -> real');
    // prettier-ignore
    {
      e.assign('Rc', box(['Function', ['If', ['LessEqual', 'j', 0], 'n', ['Add', ['Multiply', 'y', ['Rc', ['Subtract', 'j', 1]]], 'n']], 'j'], e));
      e.assign('Gc', box(['Function', ['Add', ['Multiply', 'x', ['Rc', 'i']], 'y'], 'i'], e));
    }
    againstInterpreter(
      e,
      [
        'Add',
        ['Rc', 'k'],
        ['Rc', ['Add', 'k', 1]],
        ['Gc', ['Subtract', 'k', 1]],
      ],
      [
        { k: 3, n: 1.5, x: 2, y: 0.5 },
        { k: 1, n: -2, x: 3, y: 2 },
        { k: 4, n: 0.3, x: -1, y: -0.7 },
      ]
    );
  });
  test('a recursive function that reads a vars name of the inputs object', () => {
    const e = engine();
    e.declare('k', 'integer');
    e.declare('Rv', '(integer) -> real');
    // prettier-ignore
    e.assign('Rv', box(['Function', ['If', ['LessEqual', 'j', 0], 1, ['Add', ['Rv', ['Subtract', 'j', 1]], 'P']], 'j'], e));
    e.declare('P', 'real');
    const r = againstInterpreter(e, ['Rv', 'k'], [{ k: 3, P: 1.5 }], {
      vars: { P: '_.P' },
      inputs: { P: 'real', k: 'integer' },
    });
    // Read once at the entry and passed down.
    expect(r.code.match(/_\.P/g)).toHaveLength(1);
  });
  test('a cycle whose input is read after the recursive call declines', () => {
    const e = engine();
    e.declare('k', 'integer');
    e.declare('P', '(integer) -> real');
    e.declare('Q', '(integer) -> real');
    // The arm of P that calls Q, which calls P, is lowered before P reads n.
    const step = (other: string, base: Json) =>
      box(
        [
          'Function',
          ['If', ['Greater', 'j', 0], [other, ['Subtract', 'j', 1]], base],
          'j',
        ],
        e
      );
    e.assign('P', step('Q', 'n'));
    e.assign('Q', step('P', 1));
    const o = outcome(box(['P', 'k'], e));
    expect('message' in o && o.message).toMatch(
      /a recursive call of `P`, which reads the input `n` \(a function on a cycle of calls through another function reads no input\)/
    );
    // P reads n before the call of Q: the call of P in Q declines.
    e.assign('P', box(['Function', ['Add', 'n', ['Q', 'j']], 'j'], e));
    e.assign('Q', step('P', 1));
    const first = outcome(box(['P', 'k'], e));
    expect('message' in first && first.message).toMatch(
      /P\(Add\(j, -1\)\): a recursive call of `P`, which reads the input `n` \(a function on a cycle of calls through another function reads no input\)/
    );
  });
  test('a name that holds a value in a body is that value; a local of the name at the call leaves the body reading the input', () => {
    const e = engine();
    // The value of the binding of the body, as at the entry (batch G6).
    const symbolDeps = new Set<string>();
    const value = againstInterpreter(
      e,
      ['F_s', 'x', 'y'],
      [
        { x: 2, y: 5 },
        { x: -1.5, y: 0.25 },
      ],
      { symbolDeps }
    );
    expect(value.freeSymbols).toEqual(['x', 'y']);
    expect([...symbolDeps].sort()).toEqual(['F_s', 'm_s']);
    // The body reads the input n, not the local n of the block (CE-1479):
    // 2.5·n, not 12.5.
    const json = ['Block', ['Declare', 'n', 'real', 5], ['TychoCertificate55']];
    const local = outcome(box(json, e), { symbolic: ['n'] });
    expect('result' in local && local.result.run({ n: 2 })).toBe(5);
    for (const n of [2, -0.3]) {
      const i = engine();
      i.assign('n', n);
      expect(box(json, i).evaluate().N().re).toBe(2.5 * n);
    }
  });
});

describe('a recursive function with no declared result is a real scalar', () => {
  // The shapes of Tycho's documents (`neyret/xvviql5z8f`, `tdyz9z5uxb`,
  // `ond0vgpslf`): functions assigned with no declaration, which recurse on
  // a counter to a base case.
  const engine = () => {
    const e = new ComputeEngine();
    e.declare('x', 'real');
    e.declare('t', 'real');
    e.declare('k', 'integer');
    const fn = (name: string, body: Json, ...params: string[]) =>
      e.assign(name, box(['Function', body, ...params], e));
    // prettier-ignore
    {
      fn('s', ['Which', ['Equal', 'n', 1], ['Sin', 'x'], 'True', ['Sin', ['s', 'x', ['Add', 'n', -1]]]], 'x', 'n');
      fn('Ia', ['Add', ['Multiply', 'a', 'a'], 'b'], 'a', 'b');
      fn('Jr', ['Which', ['Equal', 'n', 0], 'x', 'True', ['Ia', 'x', ['Jr', ['Add', 'n', -1], 'x']]], 'n', 'x');
      fn('f', ['Which', ['Equal', 'n', 0], 'x', 'True', ['Divide', 1, ['Mod', ['f', 'x', ['Add', 'n', -1]], 1]]], 'x', 'n');
      // An integer body, widened.
      fn('K', ['If', ['LessEqual', 'n', 0], 1, ['Multiply', 2, ['K', ['Add', 'n', -1]]]], 'n');
      // A boolean result, which the engine infers: no guess.
      fn('B', ['If', ['LessEqual', 'n', 0], 'True', ['B', ['Add', 'n', -1]]], 'n');
      // A complex body and a list body.
      fn('C', ['If', ['LessEqual', 'n', 0], 'ImaginaryUnit', ['Multiply', 2, ['C', ['Add', 'n', -1]]]], 'n');
      fn('Lr', ['If', ['LessEqual', 'n', 0], ['List', 1, 2], ['Multiply', 2, ['Lr', ['Add', 'n', -1]]]], 'n');
      // Two functions that call each other, of no inferred result.
      fn('Ev', ['If', ['LessEqual', 'n', 0], 1, ['Od', ['Add', 'n', -1]]], 'n');
      fn('Od', ['If', ['LessEqual', 'n', 0], 0, ['Ev', ['Add', 'n', -1]]], 'n');
      // The same, one of them boolean.
      fn('Pb', ['If', ['LessEqual', 'n', 0], 1, ['Qb', ['Add', 'n', -1]]], 'n');
      fn('Qb', ['If', ['LessEqual', 'n', 0], 'False', ['Pb', ['Add', 'n', -1]]], 'n');
      // A boolean body, through a function that reads its result as a real.
      fn('Ba', ['If', ['LessEqual', 'n', 0], 'True', ['Greater', ['Bb', ['Add', 'n', -1]], 0]], 'n');
      fn('Bb', ['If', ['LessEqual', 'n', 0], 1, ['If', ['Greater', ['Ba', ['Add', 'n', -1]], 0], 1, 0]], 'n');
      // The same recursive call twice in the body (`neyret/ndqj7hupta`).
      fn('Tw', ['Which', ['Equal', 'n', 0], 0, 'True', ['Add', ['Tw', ['Add', 'n', -1], 'x'], ['Multiply', 0.5, ['Sin', ['Multiply', 'x', ['Tw', ['Add', 'n', -1], 'x']]]]]], 'n', 'x');
      // The same, reading the input t.
      fn('Tt', ['Which', ['Equal', 'n', 0], 0, 'True', ['Add', ['Tt', ['Add', 'n', -1], 'x'], ['Multiply', 't', ['Sin', ['Multiply', 'x', ['Tt', ['Add', 'n', -1], 'x']]]]]], 'n', 'x');
      // A draw at each level.
      fn('Rd', ['If', ['LessEqual', 'n', 0], ['Random'], ['Add', ['Rd', ['Add', 'n', -1]], ['Random']]], 'n');
    }
    return e;
  };
  const e = engine();
  const run = (json: Json, options: Record<string, unknown> = {}) =>
    compile(box(json, e), { ...IR, ...options, fallback: false } as never);
  const calls = (code: string, name: string) =>
    code.match(new RegExp(`\\bu\\d+_${name}\\(`, 'g'))?.length ?? 0;

  test('the shapes of the corpus are the interpreter values', () => {
    againstInterpreter(
      e,
      ['s', 'x', 'k'],
      [
        { x: 0.7, k: 3 },
        { x: -2, k: 1 },
      ]
    );
    againstInterpreter(e, ['Jr', 3, 'x'], [{ x: 0.3 }, { x: -1.5 }]);
    againstInterpreter(e, ['f', 'x', 2], [{ x: 0.37 }, { x: 0.61 }]);
    // An integer body is widened to the real result.
    againstInterpreter(e, ['K', 'k'], [{ k: 3 }, { k: 0 }]);
  });
  test('an integer argument first and a real one later call a function each', () => {
    // A parameter of no stated type keeps the integer lane (CE-2050).
    const r = againstInterpreter(
      e,
      ['Add', ['K', 'k'], ['K', 't']],
      [{ k: 3, t: 2.5 }]
    );
    expect(r.preambleOnce?.match(/const u\d+_K =/g)).toHaveLength(2);
  });
  test('a declared or inferred result is not guessed', () => {
    const r = run(['B', 'k']);
    expect((r.run as (x: object) => unknown)({ k: 3 })).toBe(true);
  });
  test('a complex or a boolean body declines with the cause of the recursive call', () => {
    // `Pb`: its arms are a number and the result of `Qb`, a value of a
    // type known only when the code runs (CE-2563), so the cause is the
    // recursive call.
    for (const [json, name] of [
      [['C', 'k'], 'C'],
      [['Ba', 'k'], 'Ba'],
      [['Pb', 'k'], 'Pb'],
    ] as const) {
      const o = outcome(box(json, e));
      expect('message' in o && o.message).toMatch(
        new RegExp(
          `${name}\\(Add\\(n, -1\\)\\): a recursive call of \`${name}\`, which has no declared result type`
        )
      );
    }
    // The list arm is admissible. The recursive result is still unknown.
    const o = outcome(box(['Lr', 'k'], e));
    expect('message' in o && o.message).toMatch(
      /a recursive call of `Lr`, which has no declared result type/
    );
  });
  test('two functions that call each other', () => {
    againstInterpreter(e, ['Ev', 'k'], [{ k: 5 }, { k: 4 }, { k: 0 }]);
  });
  test('a recursive function that draws is called each time', () => {
    const r = run(['Subtract', ['Rd', 'k'], ['Rd', 'k']]);
    expect(calls(r.code, 'Rd')).toBe(2);
    expect(
      calls(
        run(['Subtract', ['Rd', 'k'], ['Rd', 'k']], { to: 'interval-js' }).code,
        'Rd'
      )
    ).toBe(2);
    expect((r.run as (x: object) => number)({ k: 2 })).not.toBe(0);
  });
  test('the same recursive call twice in the body is one call', () => {
    const json = ['Tw', 12, 'x'];
    const r = againstInterpreter(e, json, [{ x: 0.3 }, { x: -1.7 }]);
    const body = (text: string) =>
      text.match(/const u\d+_Tw = [\s\S]*?\n};/)![0];
    expect(calls(body(r.preambleOnce ?? ''), 'Tw')).toBe(1);
    const i = run(json, { to: 'interval-js' });
    expect(calls(body(i.preambleOnce ?? ''), 'Tw')).toBe(1);
    const v = (i.run as (x: object) => any)({ x: { lo: 0.3, hi: 0.3 } });
    const expected = box(['Tw', 12, 0.3], e).N().re;
    expect(v.value.lo <= expected && expected <= v.value.hi).toBe(true);
    // With an input that each call passes: still one call.
    const t = againstInterpreter(
      e,
      ['Tt', 12, 'x'],
      [
        { x: 0.3, t: 0.5 },
        { x: -1.7, t: -2 },
      ]
    );
    const tt = t.preambleOnce!.match(/const u\d+_Tt = [\s\S]*?\n};/)![0];
    expect(calls(tt, 'Tt')).toBe(1);
  });
  test('a recursive call in a Sum is neither copied nor moved out of the loop', () => {
    for (const to of ['javascript', 'interval-js']) {
      const r = run(['Sum', ['s', 'x', 3], ['Limits', 'j', 1, 4]], { to });
      expect(calls(r.code, 's')).toBe(1);
      expect(r.code.indexOf('u0_s(')).toBeGreaterThan(r.code.indexOf('for ('));
    }
    againstInterpreter(
      e,
      ['Sum', ['s', 'x', 'j'], ['Limits', 'j', 1, 4]],
      [{ x: 0.3 }]
    );
  });
  test('a recursion that does not reach its base case throws a RangeError, as the existing compiler', () => {
    // The interpreter stops at its recursion limit (`CancellationError`);
    // the compiled code at the end of the JavaScript stack.
    for (const profile of ['ir', undefined]) {
      const r = compile(box(['s', 'x', 't'], e), { profile, fallback: false });
      for (const t of [2.5, -1])
        expect(() => (r.run as (x: object) => number)({ x: 0.3, t })).toThrow(
          RangeError
        );
    }
    expect(() => box(['s', 0.3, 2.5], e).evaluate()).toThrow(CancellationError);
    // A depth past the interpreter's limit and within the stack: a value.
    expect(() => box(['s', 0.3, 200], e).evaluate()).toThrow(CancellationError);
    const r = run(['s', 'x', 't']);
    const existing = compile(box(['s', 'x', 't'], e), { fallback: false });
    expect(r.run!({ x: 0.3, t: 200 } as never)).toBe(
      existing.run!({ x: 0.3, t: 200 } as never)
    );
  });
  test('GLSL declines a recursive function', () => {
    const o = outcome(box(['s', 'x', 3], e), { to: 'glsl' });
    expect('message' in o && o.message).toMatch(
      /a recursive function \(`u\d+_s`\) on glsl/
    );
  });
});

describe('a name whose held value is an expression is that expression where it is read', () => {
  /** `x`, `n`, `x_1`, `x_2` real; `Rm` a list computed by `Map` over a
   *  `Range` of constants (Tycho's `neyret/lrpzqnemhy`), `P` a list of
   *  inputs (`neyret/urbddymicb`), `kE` a list of exact constants
   *  (`neyret/oonx9mijy7`), `Rn` a list that reads `n`. */
  const engine = (): ComputeEngine => {
    const e = new ComputeEngine();
    for (const name of ['x', 'n', 'x_1', 'x_2']) e.declare(name, 'real');
    const T = (body: Json) => ['Function', body, '_1'];
    e.declare('Rm', {
      type: 'list<real>',
      value: box(
        [
          'Map',
          T(['Mod', ['Multiply', 10000, ['Sin', '_1']], 1]),
          ['Range', 0, 5],
        ],
        e
      ),
    });
    e.declare('P', {
      type: 'list<real^2>',
      value: box(['List', 'x_1', ['Multiply', 2, 'x_2']], e),
    });
    e.declare('kE', {
      type: 'list<real>',
      value: box(
        [
          'List',
          1,
          ['Power', 'ExponentialE', ['Rational', 2, 5]],
          ['Power', 'ExponentialE', ['Rational', 4, 5]],
        ],
        e
      ),
    });
    e.declare('Rn', {
      type: 'list<real^2>',
      value: box(['List', 'n', ['Multiply', 2, 'n']], e),
    });
    e.assign(
      'S',
      box(
        [
          'Function',
          ['Sum', ['Multiply', ['At', 'Rm', 'k'], 'a'], ['Limits', 'k', 1, 6]],
          'a',
        ],
        e
      )
    );
    e.assign('F', box(['Function', ['Add', ['At', 'P', 'j'], 'j'], 'j'], e));
    return e;
  };
  const failure = (e: ComputeEngine, json: Json, options = {}) => {
    const o = outcome(box(json, e), options);
    return 'message' in o ? o.message : 'compiled';
  };

  test('the three shapes of the corpus, against the interpreter', () => {
    const e = engine();
    const points = [{ x: 0.3 }, { x: -2.5 }];
    againstInterpreter(
      e,
      ['Sum', ['Multiply', ['At', 'Rm', 'k'], 'x'], ['Limits', 'k', 1, 6]],
      points
    );
    againstInterpreter(e, ['S', ['Multiply', 5, 'x']], points);
    againstInterpreter(
      e,
      ['Sum', ['Multiply', ['At', 'kE', 'j'], 'x'], ['Limits', 'j', 1, 3]],
      points
    );
    againstInterpreter(
      e,
      ['Add', ['F', 1], ['F', 2], 'x'],
      [
        { x: 0.5, x_1: 3, x_2: -1.25 },
        { x: 2, x_1: -7, x_2: 0.5 },
      ]
    );
    // A Map over a Range is a region that GLSL declines.
    for (const json of [
      ['At', 'kE', 2],
      ['F', 1],
    ])
      expect(
        compile(box(json, e), { ...IR, to: 'glsl', fallback: false }).success
      ).toBe(true);
  });

  test('freeSymbols and symbolDeps are those of the existing compiler', () => {
    const e = engine();
    for (const json of [
      ['Add', ['At', 'P', 1], ['At', 'P', 2], 'x'],
      ['Add', ['F', 1], ['F', 2]],
    ]) {
      const [ir, existing] = [IR, {}].map((profile) => {
        const symbolDeps = new Set<string>();
        const r = compile(box(json, e), {
          ...profile,
          fallback: false,
          symbolDeps,
        });
        return { free: r.freeSymbols, deps: [...symbolDeps].sort() };
      });
      expect(ir).toEqual(existing);
    }
    const symbolDeps = new Set<string>();
    const r = compile(box(['Add', ['F', 1], ['F', 2]], e), {
      ...IR,
      fallback: false,
      symbolDeps,
    });
    expect([r.freeSymbols, [...symbolDeps].sort()]).toEqual([
      ['x_1', 'x_2'],
      ['F', 'P'],
    ]);
  });

  test('a name read in two function bodies', () => {
    const e = engine();
    e.assign(
      'F1',
      box(['Function', ['Multiply', ['At', 'P', 1], 'a'], 'a'], e)
    );
    e.assign('F2', box(['Function', ['Add', ['At', 'P', 2], 'b'], 'b'], e));
    againstInterpreter(
      e,
      ['Add', ['F1', 'x'], ['F2', 'x']],
      [
        { x: 0.5, x_1: 3, x_2: -1.25 },
        { x: -4, x_1: 0.25, x_2: 8 },
      ]
    );
  });

  test('a value that reads a name bound at the occurrence other than as an input declines', () => {
    // The interpreter reads the global n in the value of Rn: Sum gives 3n + 6.
    const e = engine();
    e.assign('Gn', box(['Function', ['Add', ['At', 'Rn', 1], 'n'], 'n'], e));
    for (const json of [
      ['Sum', ['Add', ['At', 'Rn', 1], 'n'], ['Limits', 'n', 1, 3]],
      ['Apply', ['Function', ['Add', ['At', 'Rn', 1], 'n'], 'n'], 4],
      ['Block', ['Declare', 'n', 'real', 7], ['Add', ['At', 'Rn', 1], 'n']],
      ['Gn', 4],
    ])
      expect(failure(e, json)).toMatch(
        /the value of `Rn`, which reads n, a local or a parameter here/
      );
    againstInterpreter(
      e,
      ['Add', ['At', 'Rn', 2], 'n'],
      [{ n: 10 }, { n: -0.5 }]
    );
    // A read already lowered at the top level is reused from the memo in the
    // Sum: it reads the global n, as the interpreter does (46 at n = 10).
    const reused = [
      'Add',
      ['At', 'Rn', 1],
      ['Sum', ['Add', ['At', 'Rn', 1], 'n'], ['Limits', 'n', 1, 3]],
    ];
    const r = againstInterpreter(e, reused, [{ n: 10 }, { n: -0.5 }]);
    expect(r.run!({ n: 10 } as never)).toBe(46);
  });
  test('a value that reads a name of another binding than the input of that name declines', () => {
    // The value of Rw reads the outer w (5); the input w is the inner one.
    const e = engine();
    e.declare('w', 'real');
    e.assign('w', 5);
    e.declare('Rw', { type: 'list<real^2>', value: box(['List', 'w', 1], e) });
    e.pushScope();
    e.declare('w', 'real');
    for (const json of [
      ['Add', ['At', 'Rw', 1], 'w'],
      ['Add', 'w', ['At', 'Rw', 1]],
    ]) {
      let cause = '';
      try {
        compileSlice(box(json, e), { target: 'javascript' });
      } catch (x) {
        cause = String((x as { cause?: string }).cause);
      }
      expect(cause).toMatch(
        /the value of `Rw`, which reads w of another binding/
      );
    }
    e.popScope();
  });

  test('a held value read several times is lowered once (CE-2930)', () => {
    // Each name reads the previous one three times, and the first is a
    // seeded shuffle, which the memo of a node does not share: lowered at
    // each read, the code of C held 3^4 copies of the shuffle. Tycho's
    // neyret/frqpa78i6s.
    const e = new ComputeEngine();
    e.declare('N', 'integer<1..100>');
    const max = (prev: Json, a: Json, c: Json): Json => [
      'Map',
      ['Function', ['ElementMax', ['At', 'W', 1], ['At', 'W', 2]], 'W'],
      [
        'Zip',
        a,
        [
          'Map',
          ['Function', ['ElementMax', ['At', 'Z', 1], ['At', 'Z', 2]], 'Z'],
          ['Zip', prev, c],
        ],
      ],
    ];
    const step = (prev: string): Json =>
      max(prev, ['At', prev, 'I'], ['At', prev, 'L_1']);
    for (const [name, value] of [
      ['L', ['Range', 1, 'N']],
      ['L_1', ['WithRandomSeed', 339040, ['RandomShuffle', 'L']]],
      ['I', ['At', 'L', ['Ordering', 'L_1']]],
      ['L_3', max('L', 'I', 'L_1')],
      ['L_4', step('L_3')],
      ['L_5', step('L_4')],
      ['C', step('L_5')],
    ] as [string, Json][])
      e.declare(name, { type: 'list<integer>', value: box(value, e) });
    const r = againstInterpreter(
      e,
      ['Add', 'C', ['Negate', ['Min', 'C']], ['Max', 'L_4']],
      [{ N: 1 }, { N: 5 }, { N: 20 }, { N: 37 }]
    );
    expect(r.code.length).toBeLessThan(5_000);
  });

  test('the index of a clause of a value is not a name of another binding (CE-1566)', () => {
    // The outer j is a list; the j of each clause is the index. Tycho's
    // art/3y0t1f0mo7.
    const e = new ComputeEngine();
    e.declare('S', 'integer<1..20>');
    e.declare('x', 'real');
    e.declare('j', 'list<integer>');
    e.assign('j', box(['List', 4, 5], e));
    const points = [
      { x: 0.5, S: 3 },
      { x: -2, S: 7 },
    ];
    const values: [string, Json][] = [
      [
        'c1',
        [
          'Comprehension',
          ['Divide', 'j', 10],
          ['Element', 'j', ['Range', 0, ['Add', 'S', -1]]],
        ],
      ],
      [
        'c2',
        [
          'Comprehension',
          'k',
          ['Element', 'k', ['Range', 0, 'S'], ['Greater', 'k', ['At', 'j', 1]]],
        ],
      ],
      [
        'c3',
        [
          'Comprehension',
          ['Add', 'j', 'k'],
          ['Element', 'j', ['Range', 0, 'S']],
          ['Element', 'k', ['Range', 1, 2]],
        ],
      ],
    ];
    for (const [name, value] of values) {
      e.box(['Assign', name, value]).evaluate();
      againstInterpreter(e, ['Add', 'x', ['Sum', name]], points);
    }
    e.box([
      'Assign',
      's1',
      ['Sum', ['Divide', 'j', 10], ['Limits', 'j', 0, 'S']],
    ]).evaluate();
    e.box([
      'Assign',
      'p1',
      ['Product', ['Divide', 'j', 10], ['Limits', 'j', 1, 'S']],
    ]).evaluate();
    // A bound reads the outer j: 0 + 1 + 2 at its length 2.
    e.box([
      'Assign',
      's2',
      ['Sum', 'j', ['Limits', 'j', 0, ['Length', 'j']]],
    ]).evaluate();
    for (const json of [
      ['Add', 'x', 's1'],
      ['Add', 'x', 'p1'],
      ['Add', 'x', 's2'],
    ])
      againstInterpreter(e, json, points);
    // The list of a clause is not in the scope of its index: its j is the
    // outer j, the list (4, 5), as in the interpreter (CE-1827).
    e.box([
      'Assign',
      'c4',
      ['Comprehension', 'j', ['Element', 'j', 'j']],
    ]).evaluate();
    const r = againstInterpreter(e, ['Add', 'x', ['Sum', 'c4']], points);
    expect(r.run!({ x: 0.5, S: 3 } as never)).toBe(9.5);
  });

  test('a value that reads itself, or a draw, declines', () => {
    const e = engine();
    e.declare('aa', { type: 'real', value: box(['Add', 'aa', 1], e) });
    expect(failure(e, ['Add', 'aa', 'x'])).toMatch(
      /the value of `aa`, which reads aa again/
    );
    e.declare('p1', 'real');
    e.declare('p2', { type: 'real', value: box(['Add', 'p1', 1], e) });
    e.assign('p1', box(['Add', 'p2', 1], e));
    expect(failure(e, ['Add', 'p1', 'x'])).toMatch(/which reads p1 again/);
    e.declare('dr', { type: 'real', value: box(['Add', ['Random'], 1], e) });
    expect(failure(e, ['Add', 'dr', 'dr'])).toMatch(
      /the value of `dr`, which has an effect/
    );
  });

  test('vars, symbolic and inputs supply the value inside a stored list', () => {
    const e = engine();
    e.declare('cc', { type: 'real', value: 5 });
    e.declare('Rc', {
      type: 'list<real^2>',
      value: box(['List', 'cc', ['Multiply', 2, 'cc']], e),
    });
    const json = ['At', 'Rc', 2];
    // The host's text of cc is read where it is used: not the stored 5.
    const vars = { cc: '_.cc' };
    const js = outcome(box(json, e), { vars });
    expect('result' in js && js.result.run!({ cc: 1.5 } as never)).toBe(3);
    const interval = outcome(box(json, e), { to: 'interval-js', vars });
    expect('result' in interval && interval.result.run!({
      cc: { lo: 1.5, hi: 1.5 },
    } as never)).toEqual({ kind: 'interval', value: { lo: 3, hi: 3 } });
    for (const options of [{ symbolic: ['cc'] }, { inputs: { cc: 'real' } }]) {
      const r = outcome(box(json, e), options);
      expect('result' in r && r.result.run!({ cc: 1.5 } as never)).toBe(3);
    }
    expect(
      (outcome(box(json, e)) as { result: CompilationResult<'javascript'> })
        .result.run!({} as never)
    ).toBe(10);
  });

  test('a value of a rank or a lane other than its type declines; an exact real is its value', () => {
    const e = engine();
    e.declare('Th', { type: 'integer', value: box(['Divide', 'x', 2], e) });
    expect(failure(e, ['Add', 'Th', 0])).toMatch(
      /the value of `Th`, of another type than `integer`/
    );
    e.declare('ke', {
      type: 'real',
      value: box(['Power', 'ExponentialE', ['Rational', 2, 5]], e),
    });
    againstInterpreter(e, ['Multiply', 'ke', 'x'], [{ x: 1 }, { x: -3 }]);
  });

  test('a value that changes between two compilations gives two codes', () => {
    const e = engine();
    e.declare('Rv', {
      type: 'list<real^2>',
      value: box(['List', 'x_1', 3], e),
    });
    const json = ['Add', ['At', 'Rv', 2], 'x_1'];
    const first = againstInterpreter(e, json, [{ x_1: 1 }]);
    e.assign('Rv', box(['List', 'x_1', 4], e));
    const second = againstInterpreter(e, json, [{ x_1: 1 }]);
    expect(second.code).not.toEqual(first.code);
    expect([
      first.run!({ x_1: 1 } as never),
      second.run!({ x_1: 1 } as never),
    ]).toEqual([4, 5]);
  });
});

describe('a list argument of a user function of scalar parameters: the function mapped over the list', () => {
  // The interpreter maps a call over its list arguments when every
  // parameter is a scalar (`paramsAreScalar()`): lists of one length are
  // zipped, a scalar is passed to each call. Tycho's corpus:
  // `f(List(-a, -b))`, `h(x, List(2, 4, 8, 16))`, `Sum(f(L))`.
  const engine = (): ComputeEngine => {
    const e = new ComputeEngine();
    e.declare('x', 'real');
    e.declare('n', 'integer');
    e.declare('D', 'list<real>');
    e.declare('G', 'list<real>');
    e.declare('V', 'list<real^3>');
    const fn = (name: string, body: Json, ...params: string[]) =>
      e.assign(name, box(['Function', body, ...params], e));
    fn('f', ['Mod', 't', 1], 't');
    fn('h', ['Power', 'b', 'x'], 'x', 'b');
    fn('lt', ['Less', 't', 0.5], 't');
    fn('fl', ['Floor', 't'], 't');
    fn('two', ['List', 't', ['Multiply', 2, 't']], 't');
    e.declare('r', '(broadcastable<real>) -> real');
    fn('r', ['Add', 't', ['Random']], 't');
    fn('k', ['Add', 'a', ['Multiply', 0, 'b']], 'a', 'b');
    fn('len', ['Add', ['Length', 't'], 1], 't');
    e.declare('twice', '(broadcastable<real>) -> real');
    fn('twice', ['Multiply', 2, 'a'], 'a');
    e.declare('rec', '(broadcastable<real>) -> real');
    // prettier-ignore
    fn('rec', ['If', ['Less', 't', 0], 0, ['Add', 1, ['rec', ['List', ['Subtract', 't', 1]]]]], 't');
    return e;
  };
  const e = engine();
  const L4 = ['List', 2, 4, 8, 16];
  const points = [{ x: 0.5 }, { x: -1.25 }, { x: 3 }];
  const message = (json: Json, options: Record<string, unknown> = {}) => {
    const o = outcome(box(json, e), options);
    return 'message' in o ? o.message : 'compiled';
  };
  /** The number of IR functions of the user function `name` in the
   *  program of `json` (the pass `inline` off: it removes a function whose
   *  calls are all in loops). */
  const functions = (json: Json, name: string) =>
    sliceProgram(box(json, e), {
      target: 'javascript',
      passes: { ...ALL_PASSES, inline: false },
    }).functions.filter((f) => f.source === name).length;

  test('f(List(2, 4, 8, 16)), f(List(-x, -2x)), h(x, List(…)) and h(List(…), x)', () => {
    againstInterpreter(e, ['f', ['List', 1.5, -0.25, 2.75]], [{}]);
    againstInterpreter(
      e,
      ['f', ['List', ['Negate', 'x'], ['Multiply', -2, 'x']]],
      points
    );
    againstInterpreter(e, ['h', 'x', L4], points);
    againstInterpreter(e, ['h', ['List', 2, 4], 'x'], points);
    // Two lists of one length are zipped.
    againstInterpreter(e, ['h', ['List', 2, 4], ['List', 'x', 2]], points);
    expect(
      compile(box(['f', L4], e), { ...IR, fallback: false } as never).run!(
        {} as never
      )
    ).toEqual([0, 0, 0, 0]);
  });

  test('the result: a list of the lane of the function, of the length of the lists', () => {
    const b = againstInterpreter(e, ['lt', ['List', 0.25, 'x', 0.75]], points);
    expect(b.run!({ x: 0.5 } as never)).toEqual([true, false, false]);
    const i = againstInterpreter(e, ['fl', ['List', 1.5, 'x']], points);
    expect(i.run!({ x: -1.25 } as never)).toEqual([1, -2]);
    // Tycho's shapes: a reduction, and `At` of the mapped list.
    againstInterpreter(e, ['Sum', ['f', ['List', 1.5, 'x', 2.75]]], points);
    againstInterpreter(e, ['At', ['f', ['List', 1.5, 'x', 2.75]], 2], points);
    againstInterpreter(
      e,
      ['At', ['h', 'x', L4], ['Add', 1, ['Mod', 'n', 4]]],
      [0, 1, 3, 6].map((n) => ({ x: 0.5, n }))
    );
  });

  test('a list input of a run-time length (JavaScript and the interval mode)', () => {
    const at = [
      { x: 0.5, D: [], G: [] },
      { x: 0.5, D: [2], G: [3] },
      { x: -1.25, D: [1.5, 2.25, -0.5], G: [1, 2, 3] },
    ];
    againstInterpreter(e, ['f', 'D'], at);
    // A parameter that the body reads as a list takes the list whole.
    againstInterpreter(e, ['len', 'D'], at);
    againstInterpreter(e, ['Add', ['len', 'D'], ['len', 'G']], at);
    againstInterpreter(e, ['h', 'x', 'D'], at);
    againstInterpreter(e, ['h', 'D', 'D'], at);
    againstInterpreter(e, ['Sum', ['twice', 'D']], at);
    const r = compile(box(['h', 'x', 'D'], e), {
      ...IR,
      to: 'interval-js',
      fallback: false,
    } as never);
    const got = r.run!({
      x: { lo: 0.5, hi: 1 },
      D: [
        { lo: 2, hi: 2 },
        { lo: 4, hi: 9 },
      ],
    } as never) as { kind: string; value: { lo: number; hi: number } }[];
    // 2^0.5 … 2^1 and 4^0.5 … 9^1.
    expect(got[0].value.lo).toBeLessThanOrEqual(Math.SQRT2);
    expect(got[0].value.hi).toBeGreaterThanOrEqual(2);
    expect(got[1].value.lo).toBeLessThanOrEqual(2);
    expect(got[1].value.hi).toBeGreaterThanOrEqual(9);
  });

  test('a parameter of no stated type read by index takes a list of a run-time length (CE-1908)', () => {
    // `m` is inferred `(M: dictionary<any> | indexed_collection<any>, …)`.
    const ce = new ComputeEngine();
    ce.parse('m(M,i,j) \\coloneq M[i+3(j-1)]').evaluate();
    ce.declare('A', 'list<real>');
    ce.declare('D', 'list<real>');
    ce.declare('S', 'list<string>');
    ce.assign('len', box(['Function', ['Add', ['Length', 't'], 1], 't'], ce));
    const sum = ce.parse('\\sum_{n=1}^3 m(A, 2, n)').json as Json;
    const A = [1.5, 2, 3, 4, 5, 6, 7, 8, 9.25];
    const r = againstInterpreter(ce, sum, [{ A }]);
    expect((r.run as (x: unknown) => unknown)({ A })).toBe(15);
    // A call with a run-time length and a call with a stated length.
    againstInterpreter(
      ce,
      ['Add', ['len', 'D'], ['len', ['List', 1, 2, 3]]],
      [{ D: [] }, { D: [0.5, 2] }]
    );
    // A list of strings of a run-time length (CE-1949): the length plus 1,
    // as the interpreter gives.
    const strings = compile(box(['len', 'S'], ce), {
      ...IR,
      fallback: false,
    } as never) as CompilationResult<'javascript'>;
    const run = strings.run as (x: unknown) => unknown;
    expect([run({ S: [] }), run({ S: ['a', 'b'] })]).toEqual([1, 3]);
    ce.assign('S', box(['List', "'a'", "'b'"], ce));
    expect(box(['len', 'S'], ce).evaluate().re).toBe(3);
    // The interval mode: the enclosure of the sum contains 15.
    const i = compile(box(sum, ce), {
      ...IR,
      to: 'interval-js',
      fallback: false,
    } as never);
    expect(i.success).toBe(true);
    const got = i.run!({
      A: A.map((a) => ({ lo: a, hi: a })),
    } as never) as
      { lo: number; hi: number } | { value: { lo: number; hi: number } };
    const value = 'value' in got ? got.value : got;
    expect(value.lo).toBeLessThanOrEqual(15);
    expect(value.hi).toBeGreaterThanOrEqual(15);
  });

  test('a list argument bound whole can yield a matrix', () => {
    againstInterpreter(e, ['two', ['List', 1, 'x']], points);
  });

  test('one function for a call with a list and a call with a scalar, in either order, and for lists of two lengths', () => {
    for (const json of [
      ['List', ['Sum', ['f', ['List', 1.5, 'x']]], ['f', 'x']],
      ['List', ['f', 'x'], ['Sum', ['f', ['List', 1.5, 'x']]]],
      [
        'Add',
        ['Sum', ['f', ['List', 1.5, 'x']]],
        ['Sum', ['f', ['List', 1.5, 'x', 2.75]]],
      ],
    ]) {
      againstInterpreter(e, json, points);
      expect(functions(json, 'f')).toBe(1);
    }
    // A function of a declared signature, first called with a list.
    const twice = ['List', ['Sum', ['twice', 'D']], ['twice', 'x']];
    againstInterpreter(e, twice, [{ x: 0.5, D: [1, 2] }]);
    expect(functions(twice, 'twice')).toBe(1);
  });

  test('in the body of a Sum, of a constant list and of one that reads the index', () => {
    againstInterpreter(
      e,
      [
        'Sum',
        ['Multiply', 'j', ['Sum', ['f', ['List', 1.5, 2.25]]]],
        ['Limits', 'j', 1, 'n'],
      ],
      [0, 1, 4].map((n) => ({ n }))
    );
    againstInterpreter(
      e,
      ['Sum', ['Sum', ['h', 'x', ['List', 'j', 2]]], ['Limits', 'j', 1, 'n']],
      [0, 1, 4].map((n) => ({ x: 0.5, n }))
    );
  });

  test('a draw: the arguments are lowered once, then one call per element, in order', () => {
    // A draw in the body of the function: one draw per element.
    // prettier-ignore
    for (const json of [
      ['WithRandomSeed', 5, ['r', ['List', 10, 20, 30]]],
      ['WithRandomSeed', 5, ['k', ['Random'], ['List', 1, 2, 3]]],
      ['WithRandomSeed', 5, ['f', ['List', ['Random'], ['Random']]]],
    ])
      againstInterpreter(e, json, [{}]);
    const one = compile(box(['k', ['Random'], ['List', 1, 2, 3]], e), {
      ...IR,
      fallback: false,
    } as never).run!({} as never) as number[];
    expect(new Set(one).size).toBe(1);
  });

  test('lists of lengths that are not one value: compared once at run time', () => {
    // The interpreter's value of two lengths is `incompatible-dimensions`:
    // the compiled code throws a `RangeError` (`agree()` of
    // `lower-lists.ts`), before the build of the calls.
    for (const json of [
      ['h', 'D', 'G'],
      ['h', 'V', 'D'],
    ]) {
      const r = againstInterpreter(e, json, [
        { D: [0.5, 2, 3], G: [1, 2, 0.5], V: [1, 2, 3] },
      ]);
      expect(r.code.match(/_agree\(/g)).toHaveLength(1);
      expect(() =>
        (r.run as (x: unknown) => unknown)({
          D: [0.5, 2],
          G: [1],
          V: [1, 2, 3],
        })
      ).toThrow(/^incompatible-dimensions: lists of lengths/);
    }
    // Other targets compare no length: they decline.
    expect(message(['h', 'D', 'G'], { to: 'interval-js' })).toMatch(
      /list arguments of `h` whose lengths are not one value/
    );
  });

  test('on GLSL a list of a constant length is the list of the calls', () => {
    const glsl = (json: Json) =>
      compile(box(json, e), {
        ...IR,
        to: 'glsl',
        fallback: false,
      } as never).code;
    expect(glsl(['f', ['List', 1.5, 'x']])).toMatch(
      /float (v\d+) = _fn_ir_u0_f\(1\.5\);\nfloat (v\d+) = _fn_ir_u0_f\(x\);\nreturn vec2\(\1, \2\);/
    );
    expect(
      glsl(['Sum', ['h', 'x', L4]]).match(/_fn_ir_u0_h\(x, /g)
    ).toHaveLength(4);
    expect(message(['f', 'D'], { to: 'glsl' })).toMatch(
      /it needs a stated length/
    );
  });

  // prettier-ignore
  test.each([
    ['lists of two stated lengths (the interpreter: incompatible-dimensions)', ['h', ['List', 2, 4], ['List', 1, 2, 3]], /list arguments of `h` whose lengths are not one value/],
    ['a nested list (the interpreter maps to the leaves)', ['f', ['List', ['List', 1.5, 2.25], ['List', 3.5, 'x']]], /a list argument of `f` that is not a flat list/],
    ['a tuple at a parameter of reals (the interpreter: an error)', ['twice', ['Tuple', 1.5, 'x']], /a sub-expression of the static type error/],
    ['a list of points', ['twice', ['List', ['Tuple', 1, 'x'], ['Tuple', 3, 4]]], /a list argument of `twice` \(the interpreter maps the function over the list\)/],
    ['a recursive call', ['rec', 'x'], /a list argument of a recursive call of `rec`/],
    ['a list of booleans bound whole (the interpreter: an error)', ['f', ['List', 'True', ['Less', 'x', 0]]], /a sub-expression of the static type error/],
  ])('%s declines', (_, json, cause) => {
    expect(message(json)).toMatch(cause);
  });
});

describe('a user function whose result is a list of elements of no stated type: the shape of its body', () => {
  // The engine infers `list<unknown>` for `v(a, b) := [a, b]` with untyped
  // parameters; the type of a call, inferred with the argument types, is
  // `vector<real^2>`. The function is lowered once per binding, with the
  // parameter types of its first call, and its result is the shape of the
  // lowered body. Tycho's corpus: `v(x, y)`, `H(t) = C(t + [3, 2, 1]/3)`,
  // `V(a, b)`, a list of 9 points.
  const engine = (): ComputeEngine => {
    const e = new ComputeEngine();
    e.declare('x', 'real');
    e.declare('y', 'real');
    e.declare('n', 'integer');
    e.declare('P', 'tuple<real, real>');
    e.declare('Q', 'tuple<real, real>');
    e.declare('D', 'list<real>');
    const fn = (name: string, body: Json, ...params: string[]) =>
      e.assign(name, box(['Function', body, ...params], e));
    fn('v', ['List', 'a', 'b'], 'a', 'b');
    e.declare('C', '(broadcastable<real>) -> real');
    fn(
      'C',
      ['Which', ['Less', 't', 0], 0, ['Less', 1, 't'], 1, 'True', 't'],
      't'
    );
    // prettier-ignore
    fn('H', ['C', ['Add', ['Abs', ['Add', ['Multiply', 6, ['Mod', ['Add', 't', ['Multiply', ['Rational', 1, 3], ['List', 3, 2, 1]]], 1]], -3]], -1]], 't');
    fn(
      'pl',
      ['List', ['Tuple', 't', 't'], ['Tuple', 't', ['Multiply', 2, 't']]],
      't'
    );
    // prettier-ignore
    fn('rl', ['If', ['Less', 't', 0], ['List', 't', 'u'], ['rl', ['Subtract', 't', 1], 'u']], 't', 'u');
    fn('mp', ['Map', ['Function', 't', 'k'], ['Range', 1, 'u']], 't', 'u');
    fn('uu', ['Divide', ['v', 't', 's'], 't'], 't', 's');
    e.declare('vd', '(real, real) -> list<real^3>');
    fn('vd', ['List', 'a', 'b'], 'a', 'b');
    // prettier-ignore
    fn('R', ['List', ['Sum', ['Multiply', 'p', ['List', ['Cos', 'r'], ['Negate', ['Sin', 'r']]]]], ['Sum', ['Multiply', 'p', ['List', ['Sin', 'r'], ['Cos', 'r']]]]], 'p', 'r');
    fn('len', ['Add', ['Length', 't'], 1], 't');
    return e;
  };
  const e = engine();
  const points = [
    { x: 0.5, y: -1.25, n: 3 },
    { x: -2.75, y: 3, n: 1 },
    { x: 0.3, y: 0, n: 4 },
  ];
  const message = (json: Json, options: Record<string, unknown> = {}) => {
    const o = outcome(box(json, e), options);
    return 'message' in o ? o.message : 'compiled';
  };

  test('the engine leaves the elements open and types the call', () => {
    expect(e.box('v').type.toString()).toBe(
      '(a: unknown, b: unknown) -> list<unknown>'
    );
    expect(box(['v', 'x', 'y'], e).type.toString()).toBe('vector<real^2>');
  });

  test('values against the interpreter: At, Sum, an element-wise product, a mapped call as the body, a list of points', () => {
    againstInterpreter(e, ['At', ['v', 'x', 'y'], 2], points);
    againstInterpreter(e, ['Sum', ['v', 'x', 'y']], points);
    // prettier-ignore
    againstInterpreter(e, ['Sum', ['Multiply', ['v', 'x', 'y'], ['List', 0.64, 0.768]]], points);
    againstInterpreter(e, ['v', 'x', ['Multiply', 2, 'n']], points);
    // `H` is `C` mapped over a list of three (`mapOver()`).
    for (const k of [1, 2, 3])
      againstInterpreter(e, ['At', ['H', 'x'], k], points);
    // A list of points: `PointX` of an element.
    againstInterpreter(e, ['At', ['At', ['pl', 'x'], 2], 1], points);
    // Points as arguments: a list of points (the interpreter: [(1, 2),
    // (3, -4)]).
    const r = compile(box(['v', 'P', 'Q'], e), {
      ...IR,
      fallback: false,
    } as never);
    expect(r.run!({ P: [1, 2], Q: [3, -4] } as never)).toEqual([
      [1, 2],
      [3, -4],
    ]);
  });

  test('one function for two calls with the same argument types, another for a call of another shape', () => {
    const json = [
      'Add',
      ['At', ['v', 'x', 'y'], 1],
      ['At', ['v', 'y', 'x'], 2],
    ];
    againstInterpreter(e, json, points);
    expect(
      sliceProgram(box(json, e), {
        target: 'javascript',
        passes: { ...ALL_PASSES, inline: false },
      }).functions.filter((f) => f.source === 'v')
    ).toHaveLength(1);
    // Points and scalars: one function for each shape of the parameters
    // (CE-1652, step 4b), in either order.
    againstInterpreter(
      e,
      [
        'List',
        ['At', ['At', ['v', ['Tuple', 'x', 1.5], ['Tuple', 'y', -2]], 1], 1],
        ['At', ['v', 'x', 'y'], 1],
      ],
      points
    );
    againstInterpreter(
      e,
      [
        'List',
        ['At', ['v', 'x', 'y'], 1],
        ['At', ['At', ['v', ['Tuple', 'x', 1.5], ['Tuple', 'y', -2]], 1], 1],
      ],
      points
    );
  });

  test('the same on JavaScript, GLSL and the interval mode; GLSL needs a stated length', () => {
    const json = ['Sum', ['Multiply', ['v', 'x', 'y'], ['List', 2, 3]]];
    for (const to of ['javascript', 'glsl', 'interval-js'])
      expect([to, message(json, { to })]).toEqual([to, 'compiled']);
    // A body of a run-time length: JavaScript only.
    againstInterpreter(e, ['mp', 'x', 'n'], points);
    expect(message(['Sum', ['mp', 'x', 'n']], { to: 'glsl' })).toMatch(
      /it needs a stated length/
    );
  });

  test('a result whose inferred elements are a union of a number and a list, from a flat list body (CE-1921)', () => {
    for (const k of [1, 2])
      againstInterpreter(e, ['At', ['uu', 'x', 'y'], k], points);
  });

  test('a parameter that the body reads as a list takes the list of the first call whole', () => {
    // The interpreter binds the list whole (`paramsAreScalar()` is false).
    againstInterpreter(e, ['R', ['List', -0.57, 2.8], 'x'], points);
    againstInterpreter(e, ['len', ['List', 1, 'x']], points);
    againstInterpreter(
      e,
      [
        'Sum',
        [
          'Power',
          ['R', ['Add', ['v', 'x', 'y'], ['List', -0.57, 2.8]], 'y'],
          2,
        ],
      ],
      points
    );
    expect(
      message([
        'Add',
        ['At', ['R', ['List', 1, 2], 'x'], 1],
        ['At', ['R', ['List', 1, 2, 3], 'x'], 1],
      ])
    ).toMatch(
      // One function per length (CE-1652, step 4b): the body of the second
      // multiplies a list of 3 by a list of 2.
      /lists of different lengths or ranks$/
    );
  });

  // prettier-ignore
  test.each([
    ['a recursive function with an open list result', ['At', ['rl', 'x', 'y'], 1], /a recursive call of `rl`, a function with a list or tuple result/],
    ['a declared settled result that the body contradicts', ['At', ['vd', 'x', 'y'], 1], /a body of `vd` that is not `vector<real\^3>`/],
  ])('%s declines', (_, json, cause) => {
    expect(message(json)).toMatch(cause);
  });

  test('a body whose length is a value of constant content: a call has that number as its length', () => {
    // Tycho's neyret/62urmx2dcm: `PointX` of a list of three points has a
    // length value of constant content; a call of `d` in a `Map` of `d2`
    // had a run-time length, and `d2` declined ("a body of d2 that is not
    // vector<3>").
    const g = engine();
    g.declare('h', 'real');
    const fn = (name: string, body: Json, ...params: string[]) =>
      g.assign(name, box(['Function', body, ...params], g));
    fn('P', ['Tuple', 'a', 'b'], 'a', 'b');
    // prettier-ignore
    fn('V', ['List', ['P', ['Subtract', 'a', 'h'], 'b'], ['P', 'a', 'b'], ['P', ['Add', 'a', 'h'], 'b']], 'a', 'b');
    // prettier-ignore
    fn('d', ['Add', ['Power', ['Subtract', 'x', ['PointX', ['V', 'x', 'y']]], 2], ['Power', ['Subtract', 'y', ['PointY', ['V', 'x', 'y']]], 2]], 'x', 'y');
    fn('m', ['Min', ['d', 'x', 'y']], 'x', 'y');
    // prettier-ignore
    fn('d2', ['Map', ['Function', ['Which', ['Equal', 't', ['m', 'x', 'y']], 1e9, 'True', 't'], 't'], ['d', 'x', 'y']], 'x', 'y');
    expect(box(['d2', 'x', 'y'], g).type.toString()).toBe('vector<3>');
    const at = [
      { x: 0.3, y: -0.7, h: 0.25 },
      { x: -1.5, y: 2, h: 1 },
      { x: 4, y: 0.5, h: -0.125 },
    ];
    againstInterpreter(g, ['Min', ['d2', 'x', 'y']], at);
    againstInterpreter(g, ['Sum', ['d2', 'x', 'y']], at);
    // A caller that reads the length.
    // prettier-ignore
    againstInterpreter(g, ['Add', ['Length', ['d2', 'x', 'y']], ['At', ['d2', 'x', 'y'], 2]], at);
    // The interval mode: the result for a box contains the interpreter's
    // value at points of the box.
    const r = compile(box(['Min', ['d2', 'x', 'y']], g), {
      ...IR,
      to: 'interval-js',
      fallback: false,
    } as never);
    const got = r.run!({
      x: { lo: 0.25, hi: 0.5 },
      y: { lo: -1, hi: -0.5 },
      h: { lo: 0.25, hi: 0.25 },
    } as never) as { kind: string; value?: { lo: number; hi: number } };
    for (const [x, y] of [
      [0.25, -1],
      [0.4, -0.7],
      [0.5, -0.5],
    ]) {
      const v = interpret(g, box(['Min', ['d2', 'x', 'y']], g), {
        x,
        y,
        h: 0.25,
      }) as number;
      expect(got.kind).toBe('interval');
      expect(got.value!.lo).toBeLessThanOrEqual(v);
      expect(got.value!.hi).toBeGreaterThanOrEqual(v);
    }
  });
});

describe('a user function of no stated result whose body is a list: the shape of its body', () => {
  // Tycho declares a function value with the bare type `function`; its
  // result is then the shape of the lowered body, as for `list<unknown>`.
  // The corpus: neyret/62urmx2dcm (`V`, a list of points), neyret/pqflulcixs
  // (`R`, a list of two sums), neyret/1dee4lkte2 (`f`, a list divided by a
  // scalar), neyret/1d8vyqtvoj (`b`, an operation over a Range of 11).
  const e = new ComputeEngine();
  for (const [n, t] of [
    ['x', 'real'],
    ['y', 'real'],
    ['h', 'real'],
    ['P', 'tuple<real, real>'],
    ['Q', 'tuple<real, real>'],
  ])
    e.declare(n, t);
  const fn = (name: string, body: Json, ...params: string[]) =>
    e.declare(name, {
      type: 'function',
      value: box(['Function', body, ...params], e),
    });
  fn('two', ['List', 'a', ['Multiply', 2, 'b']], 'a', 'b');
  // prettier-ignore
  fn('V', ['List', ['Tuple', ['Subtract', 'a', 'h'], 'b'], ['Tuple', 'a', 'b'], ['Tuple', ['Add', 'a', 'h'], ['Negate', 'b']]], 'a', 'b');
  // prettier-ignore
  fn('R', ['List', ['Sum', ['Multiply', 'p', ['List', ['Cos', 'r'], ['Negate', ['Sin', 'r']]]]], ['Sum', ['Multiply', 'p', ['List', ['Sin', 'r'], ['Cos', 'r']]]]], 'p', 'r');
  fn('f', ['Divide', ['List', 'a', ['Add', 'a', 1]], 'b'], 'a', 'b');
  fn('b', ['Multiply', 'a', ['Range', 0, 10]], 'a');
  // prettier-ignore
  fn('mp', ['Map', ['Function', ['At', ['two', 'k', 't'], 2], 'k'], ['List', 1, 2, 3]], 't');
  // prettier-ignore
  fn('rl', ['If', ['Less', 't', 0], ['List', 't', 'u'], ['rl', ['Subtract', 't', 1], 'u']], 't', 'u');
  fn('un', ['If', ['Less', 't', 0], ['List', 't', 1], 't'], 't');
  fn('nest', ['List', ['List', 't', 1], ['List', 1, 't']], 't');
  fn('sc', ['Add', 't', 1], 't');
  fn('pt', ['Tuple', 't', 1], 't');
  const points = [
    { x: 0.5, y: -1.25, h: 0.25 },
    { x: -2.75, y: 3, h: 1 },
    { x: 0.3, y: 0.75, h: -0.125 },
  ];
  const message = (json: Json, options: Record<string, unknown> = {}) => {
    const o = outcome(box(json, e), options);
    return 'message' in o ? o.message : 'compiled';
  };
  const R = ['R', ['List', -0.57, 2.8], 'x'];
  const scalars: Json[] = [
    ['Sum', ['two', 'x', 'y']],
    ['Sum', ['PointX', ['V', 'x', 'y']]],
    ['At', R, 2],
    ['Sum', ['f', 'x', 'y']],
    ['At', ['b', 'x'], 4],
    ['Add', ['Length', ['two', 'x', 'y']], ['At', ['two', 'x', 'y'], 2]],
    ['Sum', ['mp', 'x']],
  ];

  test('values against the interpreter on JavaScript', () => {
    for (const json of [
      ['two', 'x', 'y'],
      ['At', ['nest', 'x'], 1],
      ['PointX', ['V', 'x', 'y']],
      R,
      ['f', 'x', 'y'],
      ['b', 'x'],
      ['mp', 'x'],
      ...scalars,
    ])
      againstInterpreter(e, json, points);
    expect(message(['sc', 'x'])).toBe('compiled');
    expect(message(['PointX', ['pt', 'x']])).toBe('compiled');
  });

  test('the interval mode contains the interpreter', () => {
    for (const json of scalars) {
      const r = compile(box(json, e), {
        ...IR,
        to: 'interval-js',
        fallback: false,
      } as never);
      const got = r.run!({
        x: { lo: 0.25, hi: 0.5 },
        y: { lo: -1, hi: -0.5 },
        h: { lo: 0.25, hi: 0.25 },
      } as never) as { kind: string; value?: { lo: number; hi: number } };
      for (const [x, y] of [
        [0.25, -1],
        [0.4, -0.7],
        [0.5, -0.5],
      ]) {
        const v = interpret(e, box(json, e), { x, y, h: 0.25 }) as number;
        expect([json, got.kind]).toEqual([json, 'interval']);
        expect(got.value!.lo).toBeLessThanOrEqual(v + 1e-12);
        expect(got.value!.hi).toBeGreaterThanOrEqual(v - 1e-12);
      }
    }
  });

  test('GLSL: as for a result list<unknown>', () => {
    // A list of points is an array of vectors on GLSL (CE-1538).
    const glsl = [
      ['two', 'x', 'y'],
      R,
      ['f', 'x', 'y'],
      ['b', 'x'],
      ...scalars,
    ];
    for (const json of glsl)
      expect([json, message(json, { to: 'glsl' })]).toEqual([json, 'compiled']);
  });

  test('scalars and points: one function for each shape (CE-1652, step 4b)', () => {
    // prettier-ignore
    for (const json of [
      ['List', ['At', ['two', 'x', 'y'], 1], ['At', ['At', ['two', ['Tuple', 'x', 1.5], ['Tuple', 'y', -2]], 1], 1]],
      ['List', ['At', ['At', ['two', ['Tuple', 'x', 1.5], ['Tuple', 'y', -2]], 1], 1], ['At', ['two', 'x', 'y'], 1]],
    ])
      againstInterpreter(e, json, points);
  });

  // prettier-ignore
  test.each([
    ['a recursive function', ['At', ['rl', 'x', 'y'], 1], /a recursive call of `rl`, which has no declared result type/],
    ['a body of two shapes', ['At', ['un', 'x'], 1], /read by an operator: test its type first/],
  ])('%s declines', (_, json, cause) => {
    expect(message(json)).toMatch(cause);
  });
});

describe('Degrees and Cot', () => {
  test('Degrees on both targets (the witness Sin(Degrees(h_0)))', () => {
    const engine = new ComputeEngine();
    engine.declare('h_0', 'real');
    const json = ['Sin', ['Degrees', 'h_0']];
    againstInterpreter(engine, json, [
      { h_0: 30 },
      { h_0: -127.5 },
      { h_0: 1e3 },
    ]);
    expect(compileSlice(box(json, engine), { target: 'glsl' }).code).toMatch(
      /sin\(radians\(/
    );
    // Under grad or turn, Degrees(h) is the angle in that unit.
    for (const unit of ['grad', 'turn'] as const) {
      const other = new ComputeEngine();
      other.angularUnit = unit;
      other.declare('h', 'real');
      againstInterpreter(other, ['Degrees', 'h'], [{ h: 30 }, { h: -127.5 }]);
    }
  });
  test('Cot on the real lane and the complex lane', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.declare('z', 'complex');
    againstInterpreter(engine, ['Cot', 'x'], [{ x: 0.7 }, { x: -2.3 }]);
    const r = compile(box(['Tan', ['Cot', 'z']], engine), {
      ...IR,
      fallback: false,
      mode: 'complex',
    } as never) as CompilationResult<'javascript'>;
    const z = { re: 0.4, im: -0.9 };
    const expected = interpret(engine, box(['Tan', ['Cot', 'z']], engine), {
      z: z as never,
    });
    expect(expected).toMatchObject({
      re: expect.any(Number),
      im: expect.any(Number),
    });
    expect(agrees((r.run as (x: unknown) => unknown)({ z }), expected)).toBe(
      true
    );
  });
});

describe('a lifted input: its type, the other modes and targets', () => {
  /** `f(t) := a t` with `a` not declared. */
  const engine = (): ComputeEngine => {
    const e = new ComputeEngine();
    e.assign('f', box(['Function', ['Multiply', 'a', 't'], 't'], e));
    return e;
  };
  test('the type of the input is the one the scope of the compilation gives: each order agrees or declines', () => {
    const cases: [Json, Record<string, string>, Record<string, unknown>][] = [
      [
        ['List', ['f', 2], ['Multiply', 'a', 'a']],
        { a: 'complex' },
        { a: { re: 1, im: 2 } },
      ],
      [
        ['List', ['Multiply', 'a', 'a'], ['f', 2]],
        { a: 'complex' },
        { a: { re: 1, im: 2 } },
      ],
      [['f', 2], { a: 'complex' }, { a: { re: 1, im: 2 } }],
      [
        ['List', ['f', 2], ['Add', 'a', 1]],
        { a: 'list<real^3>' },
        { a: [1, 2, 3] },
      ],
      [
        ['List', ['Add', 'a', 1], ['f', 2]],
        { a: 'list<real^3>' },
        { a: [1, 2, 3] },
      ],
    ];
    for (const [json, inputs, point] of cases) {
      const o = outcome(box(json, engine()), { inputs });
      if ('message' in o) {
        expect([json, o.diagnostic.code]).toEqual([json, 'outside-profile']);
        continue;
      }
      const e = engine();
      for (const [k, t] of Object.entries(inputs)) e.declare(k, t);
      const expected = interpret(e, box(json, e), point as never);
      expect([json, agrees(o.result.run!(point), expected)]).toEqual([
        json,
        true,
      ]);
    }
    // An integer input for a real parameter compiles.
    const r = outcome(box(['f', 2], engine()), { inputs: { a: 'integer' } });
    expect('result' in r && r.result.run!({ a: 3 })).toBe(6);
  });
  test('an occurrence of another type than the input declines', () => {
    // A is boxed where a is not declared, B where a is complex.
    const e = new ComputeEngine();
    e.assign('A', box(['Function', ['Multiply', 'a', 't'], 't'], e));
    e.pushScope();
    e.declare('a', 'complex');
    e.assign(
      'B',
      box(['Function', ['Divide', ['A', 't'], ['Multiply', 'a', 'a']], 't'], e)
    );
    // compile() refuses the two definitions of a; compileSlice() reads
    // the bodies as they are.
    const o = outcome(box(['B', 2], e));
    expect('message' in o && o.message).toMatch(/different definitions/);
    expect(() =>
      compileSlice(box(['B', 2], e), { target: 'javascript' })
    ).toThrow(/`a` read with two types/);
    e.popScope();
  });
  test('in mode bigint a lifted input is exact at 10^20', () => {
    const e = new ComputeEngine();
    e.declare('n', 'integer');
    e.declare('k', 'integer');
    e.declare('g', '(integer) -> integer');
    e.assign(
      'g',
      box(['Function', ['Add', ['Multiply', 'n', 'j'], 1], 'j'], e)
    );
    const r = compile(box(['g', 'k'], e), {
      ...IR,
      mode: 'bigint',
      fallback: false,
    } as never) as CompilationResult<'javascript'>;
    expect(r.freeSymbols).toEqual(['k', 'n']);
    expect(r.run!({ k: 3n, n: 10n ** 20n })).toBe(3n * 10n ** 20n + 1n);
  });
  test('stored code with a lifted call loads after a JSON round trip; the entry check refuses a complex value', () => {
    const e = new ComputeEngine();
    e.declare('n', 'real');
    e.declare('x', 'real');
    e.assign(
      'g',
      box(['Function', ['Add', ['Multiply', 'n', 'j'], 1], 'j'], e)
    );
    const r = compile(box(['Add', ['g', 'x'], ['g', 2]], e), {
      ...IR,
      fallback: false,
    }) as CompilationResult<'javascript'>;
    const copy = JSON.parse(
      JSON.stringify({
        code: r.code,
        preamble: r.preamble,
        preambleOnce: r.preambleOnce,
        callCode: r.callCode,
        reconstructionDigits: r.reconstructionDigits,
        calling: r.calling,
        entryPlan: r.entryPlan,
        mode: r.mode,
        runtimeVersion: r.runtimeVersion,
        shippable: r.shippable,
        profile: r.profile,
      })
    ) as StoredJavaScript;
    const f = createJavaScriptRuntime().load(copy);
    expect(f({ x: 1.5, n: 4 })).toBe(r.run!({ x: 1.5, n: 4 }));
    expect(r.run!({ x: 1.5, n: 4 })).toBe(16);
    expect(() => r.run!({ x: 1.5, n: { re: 1, im: 2 } })).toThrow(TypeError);
  });
  test('the GLSL text of a function with a lifted parameter', () => {
    const e = new ComputeEngine();
    e.declare('n', 'real');
    e.declare('x', 'real');
    e.assign(
      'g',
      box(['Function', ['Add', ['Multiply', 'n', 'j'], 1], 'j'], e)
    );
    const code = compileSlice(box(['g', 'x'], e), { target: 'glsl' }).code;
    expect(code).toMatch(/float _fn_ir_u0_g\(float \w+, float \w+\)/);
    expect(code).toMatch(/_fn_ir_u0_g\(in0_x, in1_n\)/);
  });
});

describe('a Sum with iterationBudget whose arm narrows the type (Tycho corpus run 2)', () => {
  const S3 = ['Sum', 'k', ['Limits', 'k', 1, 3]];
  const Sn = ['Sum', 'k', ['Limits', 'k', 1, 'n']];
  // The witness: a lambda whose body rebinds its parameter `k` as the index
  // of the `Sum`; the fold of the budget test gave the build an integer
  // body where its result was a real list (an internal error).
  const WITNESS = [
    'Min',
    ['Map', ['Function', ['Block', S3], 'k'], ['List', 10, 20]],
  ];
  test.each(['parse', 'canonical', 'raw', 'structural'])(
    'the witness in the box form %s, with and without the budget',
    (form) => {
      for (const iterationBudget of [1000000, undefined]) {
        const e = new ComputeEngine();
        e.declare('x', 'real');
        const expr =
          form === 'parse'
            ? e.parse(
                String.raw`\min\left(\mathrm{Map}\left(k\mapsto \sum_{k=1}^{3}k, \left[10,20\right]\right)\right)`
              )
            : e.box(
                WITNESS as never,
                form === 'canonical' ? {} : { form: form as never }
              );
        const o = outcome(expr, {
          mode: 'strict',
          inputs: { x: 'real' },
          iterationBudget,
        });
        expect('result' in o && o.result.run!({ x: 0 })).toBe(6);
      }
    }
  );
  test('next to it: a Map body, a Filter predicate, an If arm, a List element', () => {
    const e = new ComputeEngine();
    e.declare('x', 'real');
    e.declare('n', 'integer');
    for (const json of [
      ['Min', ['Map', ['Function', ['Add', 'j', Sn], 'j'], ['List', 10, 20]]],
      ['At', ['Map', ['Function', ['Add', 'j', S3], 'j'], ['List', 10, 20]], 2],
      [
        'Length',
        [
          'Filter',
          ['List', 1, 2, 3, 4],
          ['Function', ['Greater', ['Add', 'j', S3], 8], 'j'],
        ],
      ],
      ['If', ['Greater', 'x', 0], S3, 2],
      ['Add', 'x', ['If', 'True', S3, 2]],
      ['Min', ['List', S3, 2]],
      ['At', ['List', S3, 2, 'n'], 1],
      [
        'Max',
        ['Map', ['Function', ['Multiply', 'j', 2], 'j'], ['List', S3, 2]],
      ],
    ])
      for (const iterationBudget of [1000000, undefined]) {
        const r = againstInterpreter(e, json, [{ x: 0.5, n: 4 }], {
          iterationBudget,
        });
        expect(r.success).toBe(true);
      }
  });
  test('a fold keeps the lane: an integer list cell and a pow of exponent 1 in a real result', () => {
    const e = new ComputeEngine();
    e.declare('x', 'real');
    e.declare('K', 'list<integer^3>');
    for (const json of [
      ['Map', ['Function', ['At', ['List', 'j', 'x'], 1], 'j'], 'K'],
      [
        'Map',
        [
          'Function',
          ['Power', 'j', ['Multiply', 2, ['If', 'True', 0.5, 'x']]],
          'j',
        ],
        'K',
      ],
    ]) {
      const r = compile(box(json, e), { ...IR, fallback: false });
      expect(r.run!({ x: 0.25, K: [1, 2, 3] })).toEqual([1, 2, 3]);
    }
  });
  test('next to it: an integer local and a function declared -> integer decline', () => {
    const e = new ComputeEngine();
    e.declare('n', 'integer');
    e.declare('f', '(integer) -> integer');
    e.assign(
      'f',
      box(['Function', ['Sum', 'k', ['Limits', 'k', 1, 'm']], 'm'], e)
    );
    for (const json of [
      ['Block', ['Declare', 't', 'integer', Sn], ['Add', 't', 1]],
      ['Add', ['f', 3], 1],
    ]) {
      const o = outcome(box(json, e), { iterationBudget: 1000000 });
      expect('diagnostic' in o && o.diagnostic.code).toBe('outside-profile');
      expect(outcome(box(json, e)).hasOwnProperty('result')).toBe(true);
    }
  });
});

describe('a library operator whose definition the host changed in place', () => {
  // `0 < At(S, x + N·Floor(y) + 1)`: Tycho's `At` reads a list at the floor
  // of a real index; the profile's row would give the stock value.
  const PROGRAM = [
    'Less',
    0,
    ['At', 'S', ['Add', 'x', ['Multiply', 'N', ['Floor', 'y']], 1]],
  ];
  const engine = () => {
    const e = new ComputeEngine();
    e.declare('S', 'list<real>');
    e.declare('x', 'real');
    e.declare('y', 'real');
    e.declare('N', 'integer');
    return e;
  };
  test('a compile handler set on the definition of At declines', () => {
    const plain = outcome(box(PROGRAM, engine()));
    expect('result' in plain).toBe(true);
    for (const change of [
      (d: Record<string, unknown>) => (d.compile = () => '0'),
    ]) {
      const e = engine();
      change(e.lookupDefinition('At')!.operator as never);
      const o = outcome(box(PROGRAM, e));
      expect('message' in o && o.message).toMatch(
        /the definition of `At` has a `compile` handler that returns code text/
      );
    }
  });
  test('a Range read as a list source with a host compile handler declines', () => {
    const programs = [
      ['Sum', ['Range', 1, 'n']],
      ['Length', ['Range', 1, 'n']],
      [
        'Max',
        ['Map', ['Function', ['Multiply', 'j', 'x'], 'j'], ['Range', 1, 'n']],
      ],
    ];
    const ranged = () => {
      const e = engine();
      e.declare('n', 'integer');
      return e;
    };
    for (const json of programs) {
      expect('result' in outcome(box(json, ranged()))).toBe(true);
      const e = ranged();
      (e.lookupDefinition('Range')!.operator as { compile?: unknown }).compile =
        () => '(-777)';
      const o = outcome(box(json, e));
      expect('message' in o && o.message).toMatch(
        /the definition of `Range` has a `compile` handler that returns code text/
      );
    }
  });
  test('PointList in the pipeline: its standard handler compiles, a host handler declines', () => {
    const json = [
      'PointList',
      'D',
      ['Map', ['Function', ['Sin', 'z'], 'z'], 'D'],
    ];
    const points = () => {
      const e = new ComputeEngine();
      e.declare('D', 'list<real>');
      return e;
    };
    const o = outcome(box(json, points()));
    expect('result' in o && o.result.run!({ D: [1, 2] } as never)).toEqual([
      [1, Math.sin(1)],
      [2, Math.sin(2)],
    ]);
    const e = points();
    (
      e.lookupDefinition('PointList')!.operator as { compile?: unknown }
    ).compile = () => '0';
    const h = outcome(box(json, e));
    expect('message' in h && h.message).toMatch(
      /the definition of `PointList` has a `compile` handler that returns code text/
    );
  });
  test('a reduction of a List that is not the library one declines, not its elements', () => {
    const make = () => {
      const e = new ComputeEngine();
      e.declare('x', 'real');
      e.declare('y', 'real');
      return e;
    };
    for (const json of [
      ['Max', ['List', 'x', 'y']],
      ['Sum', ['List', 'x', 'y']],
    ]) {
      expect('result' in outcome(box(json, make()))).toBe(true);
      const host = make();
      (
        host.lookupDefinition('List')!.operator as { compile?: unknown }
      ).compile = () => '0';
      const o = outcome(box(json, host));
      expect('message' in o && o.message).toMatch(
        /the definition of `List` has a `compile` handler that returns code text/
      );
      // A user function named `List` is called: `Max(List(1, 2))` is
      // `Max(1 - 2)`, not the largest element.
      const user = make();
      user.assign(
        'List',
        user.box(['Function', ['Subtract', 'a', 'b'], 'a', 'b'] as never)
      );
      const u = outcome(box(json, user));
      expect('result' in u && u.result.run!({ x: 1, y: 2 } as never)).toBe(-1);
    }
  });
  test('a host Range declines under Comprehension and PointList too', () => {
    for (const json of [
      [
        'Length',
        [
          'Comprehension',
          ['Multiply', 2, 'k'],
          ['Element', 'k', ['Range', 1, 'n']],
        ],
      ],
      ['PointList', ['Range', 1, 3], ['Range', 1, 3]],
    ]) {
      const make = () => {
        const e = new ComputeEngine();
        e.declare('n', 'integer');
        return e;
      };
      expect('result' in outcome(box(json, make()))).toBe(true);
      const e = make();
      (e.lookupDefinition('Range')!.operator as { compile?: unknown }).compile =
        () => '(-777)';
      const o = outcome(box(json, e));
      expect('message' in o && o.message).toMatch(
        /the definition of `Range` has a `compile` handler that returns code text/
      );
    }
  });
});

describe('mode strict: a radical or a logarithm of an operand proved negative', () => {
  const NEG = ['Subtract', ['Negate', ['Square', 'x']], 1];
  const check = (type: string, json: Json, xs: number[], complex: boolean) => {
    const e = new ComputeEngine();
    e.declare('x', type);
    const expr = box(json, e);
    const r = compile(expr, {
      ...IR,
      fallback: false,
    }) as CompilationResult<'javascript'>;
    for (const x of xs) {
      const v = r.run!({ x });
      expect([json, x, agrees(v, interpret(e, expr, { x }))]).toEqual([
        json,
        x,
        true,
      ]);
      expect(typeof v === 'object').toBe(complex);
    }
  };
  test('Sqrt, Ln, Log, Power and Root of -x^2 - 1 are complex', () => {
    for (const json of [
      ['Sqrt', NEG],
      ['Ln', NEG],
      ['Log', NEG],
      ['Power', NEG, ['Rational', 1, 2]],
      ['Power', NEG, 0.3],
      ['Root', NEG, 2],
      ['Multiply', 2, ['Sqrt', NEG]],
    ])
      check('real', json, [0, 1.5], true);
  });
  test('a real root of odd index stays real; Sqrt(x) by the declared type', () => {
    check('real', ['Root', NEG, 3], [0, 1.5], false);
    check('real', ['Power', NEG, ['Rational', 1, 3]], [0, 1.5], false);
    check('real<..-1>', ['Sqrt', 'x'], [-4, -1], true);
    // `x: real` is the real lane: NaN at -4.
    const r = compile(box(['Sqrt', 'x']), { ...IR, fallback: false });
    expect(r.run!({ x: -4 })).toBeNaN();
    expect(r.run!({ x: 4 })).toBe(2);
  });
});

describe('a vars name that reads the inputs object, in a function body', () => {
  const engine = () => {
    const e = new ComputeEngine();
    for (const name of ['P', 'Q', 'x']) e.declare(name, 'real');
    e.assign(
      'TychoCertificate18',
      box(['Function', ['Add', ['Multiply', 2, 'P'], 'Q']], e)
    );
    return e;
  };
  const WITNESS = [
    'Add',
    ['TychoCertificate18'],
    ['Multiply', 'x', ['TychoCertificate18']],
  ];
  test('the witness: a function of no parameter reads two vars names, called twice', () => {
    const e = engine();
    const r = againstInterpreter(
      e,
      WITNESS,
      [
        { P: 1.5, Q: -0.25, x: 3 },
        { P: -2, Q: 7, x: 0.5 },
      ],
      {
        vars: { P: '_.P', Q: "_['Q']" },
        inputs: { P: 'real', Q: 'real', x: 'real' },
      }
    );
    expect(r.shippable).toBe(true);
    expect(r.freeSymbols).toEqual(['x', 'P', 'Q']);
    // Each call reads the texts at the call.
    expect(r.code.match(/_\.P/g)).toHaveLength(2);
  });
  test('another vars text in a function declines', () => {
    const o = outcome(box(WITNESS, engine()), {
      vars: { P: 'Math.PI', Q: '_.Q' },
    });
    expect('message' in o && o.message).toMatch(
      /the vars name `P` in a function/
    );
  });
});

describe('trigonometric rows under an angular unit other than radians', () => {
  const engine = (unit: 'deg' | 'grad' | 'turn'): ComputeEngine => {
    const e = new ComputeEngine();
    e.angularUnit = unit;
    e.declare('x', 'real');
    e.declare('y', 'real');
    e.declare('D', 'list<real>');
    e.declare('z', 'complex');
    return e;
  };
  const points = [
    { x: 0.7, y: 1.3 },
    // Not a whole number of turns: Cot has a pole there.
    { x: 37.3, y: -0.4 },
    { x: -2.2, y: 2 },
  ];
  for (const unit of ['deg', 'grad', 'turn'] as const)
    test(`${unit}: direct and inverse functions, a list, the complex lane`, () => {
      const e = engine(unit);
      for (const json of [
        ['Sin', 'x'],
        ['Cos', 'x'],
        ['Tan', 'x'],
        ['Cot', 'x'],
        ['Haversine', 'x'],
        ['Sin', ['Add', ['Multiply', 2, 'x'], 'y']],
        ['Cos', ['Multiply', 'x', 'y']],
        ['Tan', ['Subtract', 'x', 1]],
        ['Arcsin', ['Divide', 'x', 40]],
        ['Arccos', ['Divide', 'y', 3]],
        ['Arctan', 'x'],
        ['Arccot', 'y'],
        ['Arctan2', 'x', 'y'],
      ])
        againstInterpreter(e, json, points);
      againstInterpreter(e, ['Sin', 'D'], [{ D: [0.5, 30, -2] }]);
      // The complex lane: the interpreter converts the angle there too.
      for (const json of [
        ['Sin', 'z'],
        ['Cos', 'z'],
        ['Arcsin', 'z'],
        ['Arctan', 'z'],
        ['Argument', 'z'],
      ]) {
        const r = compile(box(json, e), {
          ...IR,
          fallback: false,
        } as never) as CompilationResult<'javascript'>;
        const z = { re: 0.3, im: 0.2 };
        const expected = interpret(e, box(json, e), { z: z as never });
        expect([
          json,
          agrees((r.run as (v: unknown) => unknown)({ z }), expected),
        ]).toEqual([json, true]);
      }
      // The complex mode: Arcsin(2) leaves the reals.
      const r = compile(box(['Arcsin', 'x'], e), {
        ...IR,
        fallback: false,
        mode: 'complex',
      } as never) as CompilationResult<'javascript'>;
      const expected = interpret(e, box(['Arcsin', 'x'], e), { x: 2 });
      expect(
        agrees((r.run as (v: unknown) => unknown)({ x: 2 }), expected)
      ).toBe(true);
    });
  test('GLSL: the factor of the unit is a multiplication', () => {
    const code = compileSlice(box(['Sin', 'x'], engine('deg')), {
      target: 'glsl',
    }).code;
    expect(code).toMatch(/sin\(\(in0_x \* 0\.017453292\d*\)\)/);
  });
  test('the unit set back to radians gives the code of radians', () => {
    const e = engine('deg');
    const json = ['Add', ['Sin', 'x'], ['Arctan', 'y']];
    const degrees = (
      compile(box(json, e), {
        ...IR,
        fallback: false,
      } as never) as CompilationResult<'javascript'>
    ).code;
    e.angularUnit = 'rad';
    const radians = (
      compile(box(json, e), {
        ...IR,
        fallback: false,
      } as never) as CompilationResult<'javascript'>
    ).code;
    expect(degrees).not.toEqual(radians);
    const plain = new ComputeEngine();
    plain.declare('x', 'real');
    plain.declare('y', 'real');
    expect(radians).toEqual(
      (
        compile(box(json, plain), {
          ...IR,
          fallback: false,
        } as never) as CompilationResult<'javascript'>
      ).code
    );
  });
});

describe('a literal value is read with no N() (CE-1065)', () => {
  /** The calls of `N()` on `value` and on every node under it while `run`
   *  runs (as `countEvaluations()` of `ce-1065-literal-fold-work.test.ts`). */
  function countEvaluations(value: Expression, run: () => void): number {
    let calls = 0;
    const nodes: Expression[] = [];
    const visit = (x: Expression) => {
      nodes.push(x);
      for (const op of x.ops ?? []) visit(op);
    };
    visit(value);
    for (const node of nodes) {
      const N = node.N.bind(node);
      Object.defineProperty(node, 'N', {
        configurable: true,
        value: () => {
          calls += 1;
          return N();
        },
      });
    }
    try {
      run();
      return calls;
    } finally {
      for (const node of nodes) delete (node as { N?: unknown }).N;
    }
  }

  const thousand = Array.from({ length: 1000 }, (_, k) => k / 8);
  test.each([
    [
      'a list of tuples',
      ['List', ['Tuple', 2, 0.5], ['Tuple', 3, -0.25]],
      [
        [2, 0.5],
        [3, -0.25],
      ],
    ],
    ['a tuple', ['Tuple', 2.64, 17], [2.64, 17]],
    ['a list of 1,000 numbers', ['List', ...thousand], thousand],
    [
      'a matrix',
      ['List', ['List', 1, 2.5], ['List', -3, 4]],
      [
        [1, 2.5],
        [-3, 4],
      ],
    ],
  ] as const)('%s', (_, json, expected) => {
    const ce = new ComputeEngine();
    ce.assign('pts', ce.box(json as never));
    const stored = ce._getSymbolValue('pts')!;
    let result: CompilationResult<'javascript'> | undefined;
    const calls = countEvaluations(stored, () => {
      result = compile(ce.box('pts'), {
        ...IR,
        fallback: false,
      } as never) as CompilationResult<'javascript'>;
    });
    expect(calls).toBe(0);
    expect(result!.profile).toBe('ir');
    expect((result!.run as (x: object) => unknown)({})).toEqual(expected);
  });

  test('a point value on GLSL, and a literal list written in the program', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    ce.assign('P', ce.box(['Tuple', 2.64, 17]));
    const stored = ce._getSymbolValue('P')!;
    let code = '';
    expect(
      countEvaluations(stored, () => {
        code = compile(ce.box(['Multiply', 't', 'P']), {
          to: 'glsl',
          profile: 'ir',
          fallback: false,
        }).code;
      })
    ).toBe(0);
    expect(code).toMatch(/^vec2 (v\d+) = vec2\(2\.64, 17\.0\);/);
    expect(code).toMatch(/return \(v\d+ \* t\);/);
    const literal = ce.box(['Add', 't', ['List', 1.5, 2, 3]]);
    const list = literal.ops![1];
    let r: CompilationResult<'javascript'> | undefined;
    expect(
      countEvaluations(list, () => {
        r = compile(literal, {
          ...IR,
          fallback: false,
        } as never) as CompilationResult<'javascript'>;
      })
    ).toBe(0);
    expect((r!.run as (x: object) => unknown)({ t: 1 })).toEqual([2.5, 3, 4]);
  });
});

describe('cse merges two calls of a user function with no effect', () => {
  /** The functions of the witness (Tycho's document `neyret/sc3azg0frd`):
   *  `a_1` and `a_2` each call the previous function five times with the
   *  same argument; `c_k` is a chain of 12 such functions. */
  const engine = (): ComputeEngine => {
    const e = new ComputeEngine();
    e.declare('x', 'real');
    e.declare('y', 'real');
    e.declare('k', 'integer');
    e.declare('n', 'integer');
    const fn = (name: string, body: Json, ...params: string[]) =>
      e.assign(name, box(['Function', body, ...params], e));
    const five = (g: string): Json => [
      'Add',
      [
        'Divide',
        [
          'Add',
          ['Multiply', 'x', ['Cos', [g, 'x']]],
          ['Negate', ['Sin', [g, 'x']]],
        ],
        ['Add', ['Multiply', 'x', ['Sin', [g, 'x']]], ['Cos', [g, 'x']]],
      ],
      [g, 'x'],
    ];
    fn(
      'a_0',
      [
        'Divide',
        ['Multiply', 'Pi', 'x'],
        [
          'Multiply',
          2,
          ['Add', ['Abs', 'x'], ['Multiply', ['Rational', 1, 2], 'Pi']],
        ],
      ],
      'x'
    );
    fn('a_1', five('a_0'), 'x');
    fn('a_2', five('a_1'), 'x');
    fn('c_0', ['Add', ['Sin', 'x'], 1], 'x');
    for (let j = 1; j <= 12; j++) fn(`c_${j}`, five(`c_${j - 1}`), 'x');
    fn('f', ['Add', ['Sin', 'a'], ['Multiply', 'a', 'a']], 'a');
    // A draw, directly and through a call; a seeded frame (its draw).
    fn('D', ['Add', 'a', ['Random']], 'a');
    fn('E', ['Multiply', 2, ['D', 'a']], 'a');
    fn('S', ['WithRandomSeed', 1, ['Add', 'a', ['Random']]], 'a');
    e.declare('R', '(integer) -> real');
    fn(
      'R',
      [
        'If',
        ['LessEqual', 'j', 0],
        1.5,
        ['Add', 2, ['Multiply', 0.5, ['R', ['Subtract', 'j', 1]]]],
      ],
      'j'
    );
    e.declare('P', '(integer) -> real');
    e.declare('Q', '(integer) -> real');
    fn('P', ['If', ['Greater', 'j', 0], ['Q', ['Subtract', 'j', 1]], 1], 'j');
    fn('Q', ['If', ['Greater', 'j', 0], ['P', ['Subtract', 'j', 1]], 2], 'j');
    // A list of a run-time length: a call with two results.
    e.declare('L', '(integer) -> list<integer>');
    fn(
      'L',
      ['Map', ['Function', ['Multiply', 'i', 'i'], 'i'], ['Range', 1, 'm']],
      'm'
    );
    return e;
  };
  const e = engine();
  /** The number of calls of the function `name` in the text of `r`. */
  const calls = (r: { code: string; preambleOnce?: string }, name: string) =>
    ((r.preambleOnce ?? '') + r.code).match(
      new RegExp(`\\bu\\d+_${name.replace('_', '')}\\(`, 'g')
    )?.length ?? 0;
  const run = (json: Json, options: Record<string, unknown> = {}) =>
    compile(box(json, e), { ...IR, ...options, fallback: false } as never);
  /** The interval mode: the result for the point `x`, which contains the
   *  interpreter's value and equals the result with `cse: false`. */
  const interval = (json: Json, point: Record<string, number>) => {
    const r = run(json, { to: 'interval-js' });
    const at = Object.fromEntries(
      Object.entries(point).map(([k, v]) => [k, { lo: v, hi: v }])
    );
    const v = (r.run as (x: object) => any)(at);
    const plain = run(json, { to: 'interval-js', cse: false });
    expect(v).toEqual((plain.run as (x: object) => unknown)(at));
    const expected = interpret(e, box(json, e), point) as number;
    expect([point, v.value.lo <= expected && expected <= v.value.hi]).toEqual([
      point,
      true,
    ]);
    return r;
  };
  const points = [{ x: 0.3 }, { x: -2.5 }, { x: 7 }];

  test('the witness: a_2(x) calls a_1 once and a_1 calls a_0 once', () => {
    const json = [
      'Multiply',
      1000,
      ['Add', ['Divide', ['Arctan', 'x'], ['a_2', 'x']], -1],
    ];
    const r = againstInterpreter(e, json, points);
    expect([calls(r, 'a_1'), calls(r, 'a_0')]).toEqual([1, 1]);
    // The five calls are equal nodes: the lowering lowers them once.
    const plain = run(json, { cse: false });
    expect([calls(plain, 'a_1'), calls(plain, 'a_0')]).toEqual([1, 1]);
    for (const point of points) {
      const i = interval(json, point);
      expect([calls(i, 'a_1'), calls(i, 'a_0')]).toEqual([1, 1]);
    }
  });
  test('the same call twice in one expression, on each target', () => {
    const json = ['Add', ['f', 'x'], ['Multiply', 2, ['f', 'x']]];
    expect(calls(againstInterpreter(e, json, points), 'f')).toBe(1);
    expect(calls(interval(json, points[0]), 'f')).toBe(1);
    const glsl = run(json, { to: 'glsl' });
    expect(glsl.code.match(/_fn_ir_u\d+_f\(/g)).toHaveLength(1);
    // Two equal nodes, which the lowering lowers once; an argument of
    // another node with the same value is merged by `cse` only.
    expect(
      run(json, { to: 'glsl', cse: false }).code.match(/_fn_ir_u\d+_f\(/g)
    ).toHaveLength(1);
    // prettier-ignore
    const other = ['Add', ['f', 'x'], ['Multiply', 2, ['f', ['At', ['Tuple', 'x', 'y'], 1]]]];
    const at = points.map((p) => ({ ...p, y: 1 }));
    // JavaScript copies a function that its caller calls twice (the pass
    // `inline`, as the interval mode): no call is left; GLSL keeps the two
    // calls, which `cse` merges.
    expect(calls(againstInterpreter(e, other, at), 'f')).toBe(0);
    expect(calls(run(other, { cse: false }), 'f')).toBe(0);
    expect(
      run(other, { to: 'glsl' }).code.match(/_fn_ir_u\d+_f\(/g)
    ).toHaveLength(1);
    expect(
      run(other, { to: 'glsl', cse: false }).code.match(/_fn_ir_u\d+_f\(/g)
    ).toHaveLength(2);
  });
  test('different arguments are two calls', () => {
    const json = ['Add', ['f', 'x'], ['f', 'y']];
    // JavaScript copies the two calls (the pass `inline`); GLSL keeps them.
    expect(calls(againstInterpreter(e, json, [{ x: 0.3, y: 2 }]), 'f')).toBe(0);
    expect(
      run(json, { to: 'glsl' }).code.match(/_fn_ir_u\d+_f\(/g)
    ).toHaveLength(2);
  });
  test('a function that draws, directly or through a call, is called each time', () => {
    const r = run(['Subtract', ['D', 'x'], ['D', 'x']]);
    expect(calls(r, 'D')).toBe(2);
    // Two draws: the difference is not 0 (a probability of about 2^-52).
    expect((r.run as (x: object) => number)({ x: 0.5 })).not.toBe(0);
    const through = run(['Subtract', ['E', 'x'], ['E', 'x']]);
    expect([calls(through, 'E'), calls(through, 'D')]).toEqual([2, 1]);
    expect((through.run as (x: object) => number)({ x: 0.5 })).not.toBe(0);
    const i = run(['Add', ['E', 'x'], ['E', 'x']], { to: 'interval-js' });
    expect(calls(i, 'E')).toBe(2);
  });
  test('a function with an effect (a seeded frame) is called each time', () => {
    const r = run(['Add', ['S', 'x'], ['S', 'x']]);
    expect(calls(r, 'S')).toBe(2);
    expect(
      calls(run(['Add', ['S', 'x'], ['S', 'x']], { to: 'interval-js' }), 'S')
    ).toBe(2);
  });
  test('two equal calls of a recursive function, or of two mutually recursive ones, are one call', () => {
    // A function on a cycle of calls is `may-fail`, not effectful: `cse`
    // replaces the second call by the visible equal call, which already ran
    // with the same arguments, so its termination, its failure and its value
    // are the first call's.
    const r = againstInterpreter(
      e,
      ['Add', ['R', 'k'], ['R', 'k']],
      [{ k: 3 }, { k: 0 }]
    );
    expect(r.code.match(/\bu\d+_R\(/g)).toHaveLength(1);
    const pq = againstInterpreter(
      e,
      ['Add', ['P', 'k'], ['P', 'k']],
      [{ k: 3 }, { k: 4 }]
    );
    expect(pq.code.match(/\bu\d+_P\(/g)).toHaveLength(1);
    // The interval mode: one call in the entry, one in the body.
    expect(
      calls(interval(['Add', ['R', 'k'], ['R', 'k']], { k: 3 }), 'R')
    ).toBe(2);
    interval(['P', 'k'], { k: 4 });
  });
  test('a call in an arm or in a loop body is not read after it', () => {
    const arm = [
      'List',
      ['If', ['Greater', 'x', 0], ['f', 'x'], 0],
      ['f', 'x'],
    ];
    // JavaScript and the interval mode copy a function that its caller calls
    // twice (the pass `inline`): no call is left. GLSL keeps the two calls.
    expect(calls(againstInterpreter(e, arm, points), 'f')).toBe(0);
    expect(
      run(arm, { to: 'glsl' }).code.match(/_fn_ir_u\d+_f\(/g)
    ).toHaveLength(2);
    expect(calls(run(arm, { to: 'interval-js' }), 'f')).toBe(0);
    const loop = [
      'List',
      ['Sum', ['Multiply', 'j', ['f', 'x']], ['Limits', 'j', 1, 'n']],
      ['f', 'x'],
    ];
    const r = againstInterpreter(e, loop, [
      { x: 0.3, n: 3 },
      { x: -1, n: 0 },
    ]);
    // The call in the loop body is a copy of the body of `f` (the pass
    // `inline`), computed before the loop, and so is the call after it
    // (JavaScript and the interval mode copy a function called twice):
    // `cse` merges the two copies.
    expect(calls(r, 'f')).toBe(0);
    expect(calls(run(loop, { to: 'interval-js' }), 'f')).toBe(0);
  });
  test('a call with two results, a list and its length', () => {
    const json = [
      'Add',
      ['Sum', ['L', 'n']],
      ['Length', ['L', 'n']],
      ['Max', ['L', 'n']],
    ];
    const r = againstInterpreter(e, json, [{ n: 4 }, { n: 7 }, { n: 1 }]);
    expect(calls(r, 'L')).toBe(1);
    // Three equal nodes `L(n)`: the lowering lowers them once.
    expect(calls(run(json, { cse: false }), 'L')).toBe(1);
    expect((r.run as (x: object) => number)({ n: 4 })).toBe(50);
    const i = interval(json, { n: 4 });
    expect(calls(i, 'L')).toBe(1);
  });
  test('a chain of 12 functions, each calling the previous five times', () => {
    const r = run(['c_12', 'x']);
    // One call per function: 13 calls, not 5^12 at run time.
    expect(calls(r, 'c_[0-9]+')).toBe(13);
    // The value of a shorter chain against the interpreter.
    againstInterpreter(e, ['c_3', 'x'], points);
    expect(calls(run(['c_12', 'x'], { to: 'interval-js' }), 'c_[0-9]+')).toBe(
      13
    );
  });
  test('2,000 calls with distinct arguments are 2,000 calls', () => {
    const sum = box(
      [
        'Add',
        ...Array.from({ length: 2000 }, (_, j) => ['f', ['Add', 'x', j + 1]]),
      ],
      e
    );
    expect(
      compile(sum, { ...IR, to: 'glsl', fallback: false }).code.match(
        /_fn_ir_u\d+_f\(/g
      )
    ).toHaveLength(2000);
    // JavaScript copies calls up to the budget of the pass `inline`
    // (`INLINE_BUDGET.repeated`, 4,000 instructions): the others stay calls.
    const left = calls(compile(sum, { ...IR, fallback: false }), 'f');
    expect(left).toBeGreaterThan(0);
    expect(left).toBeLessThan(2000);
  });
});

describe('a call with two lists of a chain of functions that each call the previous five times', () => {
  /** `g_0 := (a, b) ↦ If(a > 0, b, 0)` reads `b` only in a branch; `h_0`
   *  reads it outside a branch too. Each `g_j` (`h_j`) adds five calls of
   *  `g_{j-1}` (`h_{j-1}`). The analysis of the parameters read only in a
   *  branch (`branchOnlyParameters()`) analyses each function once: when it
   *  analysed each call, `g_9(L, M)` took 9 s to compile and `g_12(L, M)`
   *  did not end. */
  const e = new ComputeEngine();
  e.declare('L', 'list<real>');
  e.declare('M', 'list<real>');
  const chain = (name: string, body: Json) => {
    e.assign(`${name}_0`, box(['Function', body, 'a', 'b'], e));
    for (let j = 1; j <= 12; j++) {
      const c = [`${name}_${j - 1}`, 'a', 'b'];
      e.assign(
        `${name}_${j}`,
        box(['Function', ['Add', c, c, c, c, c], 'a', 'b'], e)
      );
    }
  };
  chain('g', ['If', ['Greater', 'a', 0], 'b', 0]);
  chain('h', ['Add', ['If', ['Greater', 'a', 0], 'b', 0], 'b']);

  test('a parameter read only in a branch declines, and the analysis ends', () => {
    // A hang guard: the compilation takes about 0.05 s; the analysis of each
    // call took hours.
    const start = Date.now();
    expect(() =>
      compile(box(['g_12', 'L', 'M'], e), { ...IR, fallback: false })
    ).toThrow(/whose lengths are not settled equal/);
    expect(Date.now() - start).toBeLessThan(30_000);
  });

  test('a parameter read outside a branch compiles', () => {
    const r = compile(box(['h_12', 'L', 'M'], e), { ...IR, fallback: false });
    // 5^12 * [3 + 3, 0 + 4]
    expect(
      (r.run as (x: object) => unknown)({ L: [1, -2], M: [3, 4] })
    ).toEqual([1464843750, 976562500]);
    // A shorter chain against the interpreter.
    const small = compile(box(['h_2', 'L', 'M'], e), {
      ...IR,
      fallback: false,
    });
    expect(
      (small.run as (x: object) => unknown)({ L: [1, -2], M: [3, 4] })
    ).toEqual([150, 100]);
    expect(
      box(['h_2', ['List', 1, -2], ['List', 3, 4]], e).evaluate().json
    ).toEqual(['List', 150, 100]);
  });
});

describe('invariants: an instruction of a loop body that reads nothing of the body is computed before the loop', () => {
  const e = new ComputeEngine();
  e.precision = 'machine';
  e.declare('x', 'real');
  e.declare('y', 'real');
  e.declare('T', 'real<-10..10>');
  e.declare('n', 'integer');
  e.declare('L', 'list<real>');
  e.declare('V', 'list<real^3>');
  const fn = (name: string, body: Json, ...params: string[]) =>
    e.assign(name, box(['Function', body, ...params], e));
  // The functions of Tycho's document `showcase/voronoi-diagram` (its `n`
  // is `nj` here). `d2` is the squared distance of (a, b) to the seed j,
  // which F, B and nj compute.
  const sq = ['Sqrt', ['Add', 'j', -0.5]];
  const d2 = (a: Json, b: Json): Json => [
    'Add',
    [
      'Power',
      [
        'Add',
        a,
        ['Multiply', -0.14, ['Cos', ['Add', 'T', ['Multiply', 1.9, 'j']]]],
        ['Multiply', -0.3625, ['Cos', ['Multiply', 2.4, 'j']], sq],
      ],
      2,
    ],
    [
      'Power',
      [
        'Add',
        b,
        [
          'Multiply',
          -0.1,
          ['Sin', ['Add', ['Multiply', 2, 'T'], ['Multiply', 2.7, 'j']]],
        ],
        ['Multiply', -0.2375, ['Sin', ['Multiply', 2.4, 'j']], sq],
      ],
      2,
    ],
  ];
  const sixteen = ['Limits', 'j', 1, 16];
  fn(
    'F',
    [
      'Block',
      [
        'Min',
        ['Comprehension', d2('a', 'b'), ['Element', 'j', ['Range', 1, 16]]],
      ],
    ],
    'a',
    'b'
  );
  fn(
    'nj',
    [
      'Block',
      [
        'Power',
        'ExponentialE',
        ['Multiply', -5000, ['Add', d2('a', 'b'), ['Negate', ['F', 'a', 'b']]]],
      ],
    ],
    'a',
    'b',
    'j'
  );
  fn('Z', ['Block', ['Sum', ['nj', 'a', 'b', 'j'], sixteen]], 'a', 'b');
  const root = ['Sqrt', ['Multiply', ['Rational', 1, 16], ['Add', 'j', -0.5]]];
  fn(
    'q',
    [
      'Block',
      [
        'Add',
        [
          'Multiply',
          0.1,
          ['Sin', ['Add', ['Multiply', 2, 'T'], ['Multiply', 2.7, 'j']]],
        ],
        ['Multiply', 0.95, ['Sin', ['Multiply', 2.4, 'j']], root],
      ],
    ],
    'j'
  );
  fn(
    'p',
    [
      'Block',
      [
        'Add',
        ['Multiply', 0.14, ['Cos', ['Add', 'T', ['Multiply', 1.9, 'j']]]],
        ['Multiply', 1.45, ['Cos', ['Multiply', 2.4, 'j']], root],
      ],
    ],
    'j'
  );
  const mean = (w: Json): Json => [
    'Block',
    [
      'Multiply',
      ['Divide', 1, ['Z', 'a', 'b']],
      ['Sum', ['Multiply', w, ['nj', 'a', 'b', 'j']], sixteen],
    ],
  ];
  fn('v', mean(['q', 'j']), 'a', 'b');
  fn('u', mean(['p', 'j']), 'a', 'b');
  fn('H', mean(['Mod', ['Multiply', 0.567, 'j'], 1]), 'a', 'b');
  fn(
    'B',
    [
      'Block',
      [
        'Sum',
        [
          'Power',
          'ExponentialE',
          [
            'Negate',
            [
              'Divide',
              ['Add', d2('a', 'b'), ['Negate', ['F', 'a', 'b']]],
              [
                'Multiply',
                0.015,
                [
                  'Sqrt',
                  [
                    'Add',
                    [
                      'Power',
                      ['Add', ['Negate', ['v', 'a', 'b']], ['q', 'j']],
                      2,
                    ],
                    [
                      'Power',
                      ['Add', ['Negate', ['u', 'a', 'b']], ['p', 'j']],
                      2,
                    ],
                    0.0004,
                  ],
                ],
              ],
            ],
          ],
        ],
        sixteen,
      ],
    ],
    'a',
    'b'
  );
  const voronoi = [
    'Which',
    ['Less', ['F', 'x', 'y'], 0.0008],
    0,
    ['Less', 1.3, ['B', 'x', 'y']],
    0,
    'True',
    ['Add', ['Multiply', 0.8, ['H', 'x', 'y']], 0.12],
  ];
  // A function that fails: a Loop of 100 passes, over a budget of 50.
  fn(
    'f',
    [
      'Block',
      ['Declare', 's', 'real', 0],
      [
        'Loop',
        ['Assign', 's', ['Add', 's', 'w']],
        ['Element', 'i', ['Range', 1, 100]],
      ],
      's',
    ],
    'w'
  );
  // A function that can fail (a loop) and that draws nothing.
  fn('g', ['Sum', ['Sin', ['Multiply', 'w', 'i']], ['Limits', 'i', 1, 4]], 'w');

  const run = (json: Json, options: Record<string, unknown> = {}) =>
    compile(box(json, e), { ...IR, ...options, fallback: false } as never);
  const textOf = (r: { code: string; preamble?: string }) =>
    `${r.preamble ?? ''}\n${r.code}`;
  /** The text of the user function `name` in the text `t`. */
  const functionText = (t: string, name: string) =>
    new RegExp(`const u\\d+_${name} = [\\s\\S]*?\\n};`).exec(t)![0];
  /** The compilation with the pass on and off: the same results. Here and
   *  in `entry()` a `Sum` of constant bounds stays a loop
   *  (`unrollSums: false`): the loops are what the pass moves things out
   *  of. */
  const sameWithout = (json: Json, points: object[], options: object = {}) => {
    const slice = (invariants: boolean) =>
      compileSlice(box(json, e), {
        target: 'javascript',
        passes: { ...ALL_PASSES, invariants },
        unrollSums: false,
        ...options,
      } as never) as unknown as {
        run: (x: object) => unknown;
        warnings: unknown[];
      };
    const [on, off] = [slice(true), slice(false)];
    for (const point of points) expect(on.run(point)).toEqual(off.run(point));
    expect(on.warnings).toEqual(off.warnings);
    return on;
  };
  /** The instructions of the entry of `json`, and of its loops' bodies. */
  const entry = (json: Json, options: object = {}) =>
    sliceProgram(box(json, e), {
      target: 'javascript',
      unrollSums: false,
      ...options,
    } as never).functions[0].body.body;
  const ops = (body: { k: string; op?: string }[]) =>
    body.filter((i) => i.k === 'op').map((i) => i.op);
  /** The loops of `body`, also those in the arms of its conditionals (the
   *  test of the `iterationBudget`), not those in a loop body. */
  const loops = (
    body: { k: string }[]
  ): {
    body: {
      body: {
        k: string;
        op?: string;
        fn?: string;
        then?: { body: { op?: string }[] };
      }[];
    };
  }[] =>
    body.flatMap((i) => {
      if (i.k === 'loop') return [i as never];
      const arms = i as {
        then?: { body: { k: string }[] };
        else?: { body: { k: string }[] };
      };
      return i.k === 'if'
        ? [...loops(arms.then!.body), ...loops(arms.else!.body)]
        : [];
    });

  const points = [
    { x: 0.15, y: 0.35, T: 0.5 },
    { x: -0.4, y: 0.2, T: 1.3 },
    { x: 0.6, y: -0.5, T: -2 },
    { x: 0.05, y: 0.1, T: 0 },
  ];

  test('the voronoi witness: the calls of B that read no index are before its loop, on JavaScript and in the interval mode', () => {
    for (const json of [voronoi, ['B', 'x', 'y']]) {
      const old = compile(box(json, e), { fallback: false });
      const r = run(json);
      for (const point of points) {
        const want = (old.run as (x: object) => number)(point);
        expect([
          point,
          agrees((r.run as (x: object) => number)(point), want),
        ]).toEqual([point, true]);
      }
      sameWithout(json, points);
      const interval = run(json, { to: 'interval-js' });
      const at = (p: Record<string, number>) =>
        Object.fromEntries(
          Object.entries(p).map(([k, c]) => [k, { lo: c, hi: c }])
        );
      for (const point of points) {
        const scalar = (r.run as (x: object) => number)(point);
        const got = (interval.run as (x: object) => any)(at(point));
        expect([
          point,
          got.value.lo <= scalar && scalar <= got.value.hi,
        ]).toEqual([point, true]);
      }
    }
    // In B, the calls of F, v and u read no index: they are before the
    // loop; q and p read it, and are copies of their bodies (the pass
    // `inline`), whose sines and cosines `cse` merges with those of B's
    // own term. In the interval mode the sum of B is written
    // out (its bounds are constants): one call of each, and no loop.
    const written = functionText(
      textOf(run(['B', 'x', 'y'], { to: 'interval-js' })),
      'B'
    );
    expect(written).not.toMatch(/for \(/);
    for (const g of ['F', 'v', 'u'])
      expect([
        g,
        written.match(new RegExp(`u\\d+_${g}\\(`, 'g'))?.length,
      ]).toEqual([g, 1]);
    for (const r of [run(['B', 'x', 'y'])]) {
      const b = functionText(textOf(r), 'B');
      const [before, inside] = [
        b.slice(0, b.indexOf('for (')),
        b.slice(b.indexOf('for (')),
      ];
      for (const g of ['F', 'v', 'u']) {
        expect([
          g,
          before.match(new RegExp(`u\\d+_${g}\\(`, 'g'))?.length,
        ]).toEqual([g, 1]);
        expect([g, new RegExp(`u\\d+_${g}\\(`).test(inside)]).toEqual([
          g,
          false,
        ]);
      }
      for (const g of ['q', 'p'])
        expect([g, new RegExp(`u\\d+_${g}\\(`).test(b)]).toEqual([g, false]);
    }
  });

  test("ce-compiler's witness: Max(L) is computed before the loop of a run-time count", () => {
    const json = ['Sum', ['Max', ['Max', 'L'], 'k'], ['Limits', 'k', 1, 'n']];
    const L = [0.5, -2, 3.25];
    const r = againstInterpreter(e, json, [
      { L, n: 0 },
      { L, n: 1 },
      { L, n: 5 },
    ]);
    const text = textOf(r);
    // The loop over L ends before the loop of k starts.
    expect(text.indexOf('_.L[')).toBeLessThan(text.indexOf('_.n'));
    expect(loops(entry(json))).toHaveLength(2);
    sameWithout(json, [
      { L, n: 0 },
      { L: [], n: 3 },
      { L, n: 4 },
    ]);
  });

  test('a loop of no pass at run time runs no call that can fail', () => {
    const budget = { iterationBudget: 50 };
    const json = [
      'Sum',
      ['Multiply', ['f', 'x'], 'k'],
      ['Limits', 'k', 1, 'n'],
    ];
    const r = run(json, budget);
    expect((r.run as (x: object) => number)({ x: 2, n: 0 })).toBe(0);
    expect(() => (r.run as (x: object) => number)({ x: 2, n: 1 })).toThrow(
      CancellationError
    );
    // The call stays in the loop.
    expect(
      loops(entry(json, budget))[0].body.body.some((i) => i.k === 'call')
    ).toBe(true);
    // The interval mode: a call of a function whose Sum is over the budget.
    const interval = run(
      ['Sum', ['Multiply', ['g', 'x'], 'k'], ['Limits', 'k', 1, 'n']],
      { to: 'interval-js', iterationBudget: 3 }
    );
    const at = (n: number) => ({ x: { lo: 2, hi: 2 }, n: { lo: n, hi: n } });
    expect((interval.run as (x: object) => unknown)(at(0))).toEqual({
      kind: 'interval',
      value: { lo: 0, hi: 0 },
    });
    expect((interval.run as (x: object) => unknown)(at(1))).toEqual({
      kind: 'entire',
    });
  });

  test('a loop of constant bounds: a call that can fail is before it, and fails as before', () => {
    const json = ['Sum', ['Multiply', ['f', 'x'], 'k'], ['Limits', 'k', 1, 3]];
    const r = run(json, { iterationBudget: 50 });
    let thrown: unknown;
    try {
      (r.run as (x: object) => number)({ x: 2 });
    } catch (err) {
      thrown = err;
    }
    expect((thrown as CancellationError).cause).toBe(
      'iteration-limit-exceeded'
    );
    const body = entry(json, { iterationBudget: 50 });
    expect(body.some((i) => i.k === 'call')).toBe(true);
    expect(loops(body)[0].body.body.some((i) => i.k === 'call')).toBe(false);
    // The moved call counts its 100 passes once.
    expect(
      (run(json, { iterationBudget: 150 }).run as (x: object) => number)({
        x: 2,
      })
    ).toBe(1200);
    againstInterpreter(
      e,
      ['Sum', ['Multiply', ['g', 'x'], 'k'], ['Limits', 'k', 1, 3]],
      [{ x: 0.3 }, { x: -2 }]
    );
  });

  test('draws before and after an invariant: the same draws and warnings', () => {
    // A draw, `k·sin(x)`, then a second draw and `g(x)`.
    const json = [
      'WithRandomSeed',
      7,
      [
        'Sum',
        [
          'Block',
          ['Declare', 'r', 'real', ['Random']],
          [
            'Add',
            'r',
            ['Multiply', 'k', ['Sin', 'x']],
            ['Multiply', ['Random'], ['g', 'x']],
          ],
        ],
        ['Limits', 'k', 1, 3],
      ],
    ];
    const on = sameWithout(json, [{ x: 0.5 }, { x: -1 }]);
    expect(on.warnings.length).toBeGreaterThan(0);
    const frame = entry(json).find((i) => i.k === 'region') as unknown as {
      regions: { body: { k: string }[] }[];
    };
    const [loop] = loops(frame.regions[0].body);
    // `sin` reads nothing of the body and moves; the call of `g`, which
    // can fail, is after a draw and stays.
    expect(ops(loop.body.body)).not.toContain('sin');
    expect(loop.body.body.some((i) => i.k === 'call')).toBe(true);
    // Without the first draw, the call is before every draw and moves.
    const first = [
      'WithRandomSeed',
      7,
      [
        'Sum',
        ['Add', ['Multiply', 'k', ['g', 'x']], ['Random']],
        ['Limits', 'k', 1, 3],
      ],
    ];
    sameWithout(first, [{ x: 0.5 }]);
    const frame2 = entry(first).find((i) => i.k === 'region') as unknown as {
      regions: { body: { k: string }[] }[];
    };
    expect(frame2.regions[0].body.some((i) => i.k === 'call')).toBe(true);
  });

  test('a nested loop: an inner loop that reads nothing of the outer body moves as a whole', () => {
    const whole = [
      'Sum',
      ['Multiply', 'k', ['Product', ['Add', 'j', 'x'], ['Limits', 'j', 1, 3]]],
      ['Limits', 'k', 1, 4],
    ];
    againstInterpreter(e, whole, [{ x: 0.5 }, { x: -2 }]);
    expect(loops(entry(whole))).toHaveLength(2);
    // sin(k·x) reads k: it moves out of the inner loop, not out of the outer.
    const inner = [
      'Sum',
      [
        'Sum',
        ['Multiply', 'j', ['Sin', ['Multiply', 'k', 'x']]],
        ['Limits', 'j', 1, 3],
      ],
      ['Limits', 'k', 1, 'n'],
    ];
    againstInterpreter(e, inner, [
      { x: 0.5, n: 0 },
      { x: 0.5, n: 4 },
    ]);
    const [outer] = loops(entry(inner));
    expect(ops(outer.body.body)).toContain('sin');
    expect(
      ops(loops(outer.body.body as { k: string }[])[0].body.body)
    ).not.toContain('sin');
    sameWithout(inner, [{ x: 0.5, n: 4 }]);
  });

  test('an invariant in an arm, and a value of the previous pass, stay', () => {
    const arm = [
      'Sum',
      ['If', ['Greater', 'k', 2], ['Sin', 'x'], 0],
      ['Limits', 'k', 1, 'n'],
    ];
    againstInterpreter(e, arm, [{ x: 0.5, n: 4 }]);
    const [loop] = loops(entry(arm));
    const branch = loop.body.body.find((i) => i.k === 'if')!;
    expect(ops(branch.then!.body as { k: string; op?: string }[])).toContain(
      'sin'
    );
    // `sin(s)` reads the value of the previous pass.
    const carried = [
      'Block',
      ['Declare', 's', 'real', 1],
      [
        'Loop',
        ['Assign', 's', ['Add', ['Sin', 's'], 'x']],
        ['Element', 'k', ['Range', 1, 3]],
      ],
      's',
    ];
    againstInterpreter(e, carried, [{ x: 0.5 }]);
    expect(ops(loops(entry(carried))[0].body.body)).toContain('sin');
  });

  test('the body of a build and of a filter', () => {
    e.declare('D', 'list<real>');
    const map = [
      'Map',
      ['Function', ['Multiply', 'z', ['Sin', 'x']], 'z'],
      'D',
    ];
    const filter = [
      'Filter',
      'D',
      ['Function', ['Greater', 'z', ['Cos', 'x']], 'z'],
    ];
    for (const [json, op] of [
      [map, 'sin'],
      [filter, 'cos'],
    ] as const) {
      againstInterpreter(e, json, [
        { x: 0.5, D: [] },
        { x: 0.5, D: [1, -2, 3] },
      ]);
      const body = entry(json);
      expect(ops(body)).toContain(op);
      const region = body.find((i) => i.k === 'region') as unknown as {
        regions: { body: { k: string; op?: string }[] }[];
      };
      expect(ops(region.regions[0].body)).not.toContain(op);
    }
    // A list read in a build that does not read its index (the shape of
    // `neyret/51a4237846`): PointList(P1, P2), as long as the shorter of
    // P1 and P2, its PointX and their Sum are computed before the Map.
    e.declare('P1', 'list<real>');
    e.declare('P2', 'list<real>');
    const list = [
      'Map',
      [
        'Function',
        ['Multiply', 'z', ['Sum', ['PointX', ['PointList', 'P1', 'P2']]]],
        'z',
      ],
      'D',
    ];
    const at = { D: [1, -2, 3], P1: [0.5, 2, -1], P2: [4, 5] };
    againstInterpreter(e, list, [at, { ...at, D: [] }, { ...at, P1: [] }]);
    sameWithout(list, [at, { ...at, D: [] }]);
    const body = entry(list);
    const regions = body.filter((i) => i.k === 'region') as unknown as {
      regions: { body: { k: string }[] }[];
    }[];
    // The loop of the Sum is out, and reads the points and their x where
    // it is, with no list of them (the pass `forward`, CE-1806).
    expect([regions.length, loops(body).length]).toEqual([1, 1]);
    expect(
      regions[0].regions[0].body.some((i) => i.k === 'region' || i.k === 'loop')
    ).toBe(false);
  });

  test('the interval mode: what can throw there stays in a loop of no pass', () => {
    e.declare('m', 'integer');
    e.declare('G3', 'list<real>');
    const zero = { kind: 'interval', value: { lo: 0, hi: 0 } };
    const G3 = [0.5, 0.2, 0.9];
    const cases: [Json, object, object][] = [
      // `rangestep` and `rangecount` read `_IA.number(m)`, which throws.
      [
        [
          'Sum',
          ['Multiply', 'k', ['Length', ['Range', 1, 'm']]],
          ['Limits', 'k', 1, 'n'],
        ],
        { m: { lo: 1, hi: 5 } },
        {},
      ],
      // A filter of an undecided condition throws.
      [
        [
          'Sum',
          [
            'Multiply',
            'k',
            [
              'Length',
              ['Filter', 'G3', ['Function', ['Greater', 'z', 'x'], 'z']],
            ],
          ],
          ['Limits', 'k', 1, 'n'],
        ],
        { x: { lo: 0, hi: 1 }, G3 },
        {},
      ],
      // The loop of Max(G3) is refused by the limit of 2 passes.
      [
        ['Sum', ['Max', ['Max', 'G3'], 'k'], ['Limits', 'k', 1, 'n']],
        { G3 },
        { iterationBudget: 2 },
      ],
    ];
    for (const [json, inputs, options] of cases) {
      const at = { ...inputs, n: { lo: 0, hi: 0 } };
      const r = run(json, { to: 'interval-js', ...options });
      expect([json, (r.run as (x: object) => unknown)(at)]).toEqual([
        json,
        zero,
      ]);
      const on = sameWithout(json, [at], { mode: 'interval', ...options });
      expect(on.run(at)).toEqual(zero);
    }
  });

  test('a Loop keeps a call that can fail; a loop of constant bounds and no pass runs no call', () => {
    const loop = [
      'Block',
      ['Declare', 's', 'real', 0],
      [
        'Loop',
        ['Assign', 's', ['Add', 's', ['g', 'x']]],
        ['Element', 'i', ['Range', 1, 3]],
      ],
      's',
    ];
    againstInterpreter(e, loop, [{ x: 0.3 }]);
    expect(loops(entry(loop))[0].body.body.some((i) => i.k === 'call')).toBe(
      true
    );
    // 3..1 is no pass: f, over the budget of 50, is not called.
    const none = ['Sum', ['Multiply', ['f', 'x'], 'k'], ['Limits', 'k', 3, 1]];
    expect(
      (run(none, { iterationBudget: 50 }).run as (x: object) => number)({
        x: 2,
      })
    ).toBe(0);
    expect(
      entry(none, { iterationBudget: 50 }).some((i) => i.k === 'call')
    ).toBe(false);
  });

  test('a loop over the length of a list made in the same body stays', () => {
    e.declare('G4', 'list<real>');
    // The filter reads k, so its count, the bound of the inner Sum, stays:
    // a loop that counts (the pass `forward`, CE-1806).
    const json = [
      'Sum',
      [
        'Sum',
        'i',
        [
          'Limits',
          'i',
          1,
          [
            'Length',
            ['Filter', 'G4', ['Function', ['Greater', 'z', 'k'], 'z']],
          ],
        ],
      ],
      ['Limits', 'k', 1, 'n'],
    ];
    const G4 = [0.5, 1.5, 2.5, 3.5];
    againstInterpreter(e, json, [
      { G4, n: 0 },
      { G4, n: 3 },
    ]);
    sameWithout(json, [
      { G4, n: 0 },
      { G4, n: 3 },
    ]);
    const [outer] = loops(entry(json));
    expect(outer.body.body.some((i) => i.k === 'region')).toBe(false);
    expect(loops(outer.body.body as { k: string }[])).toHaveLength(2);
  });

  test('GLSL: a list and a conditional are declared before the for', () => {
    const list = run(
      [
        'Sum',
        ['Multiply', 'k', ['Max', ['Add', 'V', 'x']]],
        ['Limits', 'k', 1, 4],
      ],
      { to: 'glsl' }
    );
    expect(list.code.indexOf('vec3 ')).toBeLessThan(list.code.indexOf('for ('));
    expect(list.code.match(/for \(/g)).toHaveLength(2);
    const cond = run(
      [
        'Sum',
        ['Multiply', 'k', ['If', ['Less', 'x', 0], ['Sin', 'y'], ['Cos', 'y']]],
        ['Limits', 'k', 1, 'n'],
      ],
      { to: 'glsl' }
    );
    expect(cond.code.indexOf('if (')).toBeLessThan(cond.code.indexOf('for ('));
  });
});

describe('equal sub-expressions written as separate nodes are lowered once', () => {
  // Tycho's document `neyret/51a4237846`: each level reads the points of the
  // level below five times, as five copies of its MathJSON, so the copies of
  // the innermost `PointList` are 5^levels separate nodes.
  // prettier-ignore
  const pointStep = (p: Json): Json => ['PointList', ['Subtract', 'D', ['Multiply', ['Add', ['Multiply', 'y', ['PointX', p]], ['Multiply', ['Subtract', 1, 'y'], ['PointY', p]]], ['PointY', p]]], ['Add', ['Multiply', ['Rational', 1, 100], ['Power', ['PointY', p], 2]], ['PointX', p]], 'D'];
  // The same recurrence on a point of two scalars, which every target
  // compiles.
  // prettier-ignore
  const tupleStep = (p: Json): Json => ['Tuple', ['Subtract', 'x', ['Multiply', ['Add', ['Multiply', 'y', ['At', p, 1]], ['Multiply', ['Subtract', 1, 'y'], ['At', p, 2]]], ['At', p, 2]]], ['Add', ['Multiply', ['Rational', 1, 100], ['Power', ['At', p, 2], 2]], ['At', p, 1]]];
  /** `levels` applications of `step` to `start`, with every operand a copy
   *  of its own (no two JSON arrays are shared, so no two nodes are). */
  const nest = (step: (p: Json) => Json, start: Json, levels: number): Json => {
    let p = start;
    for (let i = 0; i < levels; i++) p = step(JSON.parse(JSON.stringify(p)));
    return JSON.parse(JSON.stringify(p));
  };
  const tuples = (levels: number): Json => [
    'Add',
    ['At', nest(tupleStep, ['Tuple', 'x', 'y'], levels), 1],
    ['At', nest(tupleStep, ['Tuple', 'x', 'y'], levels), 2],
  ];
  /** The number of instructions, and of region instructions (a build, a
   *  reduction), in the entry of the IR with no pass. */
  const counts = (json: Json, options: Record<string, unknown> = {}) => {
    const c = { instrs: 0, regions: 0 };
    const walk = (r: { body: any[] }) => {
      for (const i of r.body) {
        c.instrs++;
        if (i.k === 'region') {
          c.regions++;
          i.regions.forEach(walk);
        }
        if (i.k === 'if') [i.then, i.else].forEach(walk);
        if (i.k === 'loop') walk(i.body);
      }
    };
    const p = sliceProgram(box(json), {
      target: 'javascript',
      passes: false,
      ...options,
    } as never);
    walk(p.functions.find((f) => f.name === p.entry)!.body);
    return c;
  };
  const point = { x: 0.3, y: 0.7, D: [0.1, 0.2, 0.5], E: [0.4, -0.3, 0.9] };

  test('the points of five levels: one build per distinct sub-tree', () => {
    const json = nest(pointStep, ['PointList', 'D', 'E', 'D'], 5);
    // The `PointList` of each level and its `PointX` and `PointY`, the
    // innermost `PointList`, and at each level the build of `D` minus a
    // list of the length of the `PointList` (whose lengths are compared at
    // run time): 21, where each copy was lowered (7,811).
    expect(counts(json).regions).toBe(21);
    againstInterpreter(ce, nest(pointStep, ['PointList', 'D', 'E', 'D'], 2), [
      point,
    ]);
    againstInterpreter(ce, json, [point]);
  });

  test('a recurrence of scalars: linear in its levels on every target', () => {
    // 5^5 copies of the innermost `Tuple`: more than 50,000 nodes to lower
    // when each copy is lowered.
    const json = tuples(5);
    expect(counts(json).instrs).toBeLessThan(100);
    expect(counts(json, { mode: 'interval' }).instrs).toBeLessThan(100);
    expect(counts(json, { target: 'glsl' }).instrs).toBeLessThan(100);
    againstInterpreter(ce, json, [point, { x: -0.8, y: 0.2 }]);
    const r = compile(box(json), {
      ...IR,
      to: 'interval-js',
      fallback: false,
    } as never);
    const v = (r.run as (x: object) => any)({
      x: { lo: 0.3, hi: 0.3 },
      y: { lo: 0.7, hi: 0.7 },
    });
    const expected = interpret(ce, box(json), { x: 0.3, y: 0.7 }) as number;
    expect(v.value.lo <= expected && expected <= v.value.hi).toBe(true);
    expect(
      compile(box(json), { ...IR, to: 'glsl', fallback: false } as never)
        .success
    ).toBe(true);
  });

  // The two tests below are kept apart by the frame check of the memo (the
  // names a copy reads, against their bindings), which sees the local and
  // the index; the definition in the id is a second guard there. Two equal
  // leaves that differ by their definition alone do not reach the lowering:
  // `compile()` refuses a name read with two definitions, and a function
  // body declines a capture of another definition than its own.
  test('a copy under a Block that declares a local of the name it reads (the frame check)', () => {
    // prettier-ignore
    const json = ['Add', ['Sin', ['Multiply', 2, 'x']], ['Block', ['Declare', 'x', "'real'", 5], ['Sin', ['Multiply', 2, 'x']]]];
    againstInterpreter(ce, json, [{ x: 0.3 }, { x: -2 }]);
    expect(
      (compile(box(json), IR).run as (x: object) => number)({ x: 0.3 })
    ).toBeCloseTo(Math.sin(0.6) + Math.sin(10), 14);
  });

  test('a call of a name that two scopes define with different bodies', () => {
    const engine = makeEngine();
    engine.assign('g', box(['Function', ['Add', 't', 1], 't'], engine));
    engine.pushScope();
    engine.declare('g', '(real) -> real');
    engine.assign('g', box(['Function', ['Multiply', 't', 10], 't'], engine));
    const inner = box(['g', ['Sin', 'x']], engine);
    engine.popScope();
    const outer = box(['g', ['Sin', 'x']], engine);
    const root = engine.function('Add', [outer, inner]);
    const r = compile(root, { ...IR, fallback: false } as never);
    for (const x of [0.3, -1.2]) {
      const want = Math.sin(x) + 1 + 10 * Math.sin(x);
      expect((r.run as (p: object) => number)({ x })).toBeCloseTo(want, 14);
      expect(
        agrees(
          (r.run as (p: object) => number)({ x }),
          interpret(engine, root, { x })
        )
      ).toBe(true);
    }
  });

  test('two equal draws are two draws, in the interpreter’s order', () => {
    const choice = ['Sum', ['RandomChoice', ['Interval', 0, ['Open', 1]], 3]];
    // prettier-ignore
    const json = ['WithRandomSeed', 5, ['List', ['Random'], ['Random'], choice, choice]];
    const r = compile(box(json), { ...IR, fallback: false } as never);
    const v = (r.run as () => number[])();
    expect(agrees(v, interpret(ce, box(json), {}))).toBe(true);
    expect(v[0]).not.toBe(v[1]);
    expect(v[2]).not.toBe(v[3]);
  });

  test('a copy in each arm of an If: each arm holds its own lowering', () => {
    const arm = (h: string) => [h, ['PointX', ['PointList', 'D', 'E']]];
    const json = ['If', ['Greater', 'x', 0], arm('Min'), arm('Max')];
    const p = sliceProgram(box(json), {
      target: 'javascript',
      passes: false,
    } as never);
    const branch = p.functions[0].body.body.find((i) => i.k === 'if') as {
      then: { body: { k: string }[] };
      else: { body: { k: string }[] };
    };
    for (const r of [branch.then, branch.else])
      expect(r.body.filter((i) => i.k === 'region').length).toBeGreaterThan(0);
    againstInterpreter(ce, json, [
      { x: 0.3, D: [1, 2, 3], E: [4, 5, 6] },
      { x: -0.3, D: [1, 2, 3], E: [4, 5, 6] },
    ]);
  });

  test('a copy inside a Sum whose index has the name that the copy outside reads (the frame check)', () => {
    // prettier-ignore
    const json = ['Add', ['Sin', ['Multiply', 2, 'n']], ['Sum', ['Sin', ['Multiply', 2, 'n']], ['Limits', 'n', 1, 3]]];
    againstInterpreter(ce, json, [{ n: 5 }, { n: -2 }]);
  });

  test('a rational and the decimal of the same double are two leaves in the interval mode', () => {
    // The interval mode encloses the exact 1/10, whose double is not its
    // value, and takes the decimal 0.1 as the point at its double: two
    // `exp` of two different sums.
    const x = (d: Json) => ['Exp', ['Add', 'x', d]];
    const json = ['Add', x(['Rational', 1, 10]), x(0.1)];
    const p = sliceProgram(box(json), {
      target: 'javascript',
      mode: 'interval',
      passes: false,
    } as never);
    const ops = p.functions[0].body.body.flatMap((i) =>
      i.k === 'op' ? [i.op] : []
    );
    expect(ops.filter((op) => op === 'exp')).toHaveLength(2);
    const r = compile(box(json), {
      ...IR,
      to: 'interval-js',
      fallback: false,
    } as never);
    for (const at of [0.3, -2.5]) {
      const v = (r.run as (x: object) => any)({ x: { lo: at, hi: at } });
      const expected = interpret(ce, box(json), { x: at }) as number;
      expect([at, v.value.lo <= expected && expected <= v.value.hi]).toEqual([
        at,
        true,
      ]);
    }
  });

  test('a call that a Sum binds again compiles: the copy is the first lowering', () => {
    // The body of `g` reads `x` where `g` is defined (the input `x`). The
    // copy of `g(1)` in the `Sum` is equal to the first one and reuses its
    // lowering, as one shared node does; lowered again in the `Sum`, where
    // `x` is the index, the call declined (a call of g, which reads the
    // input x, where x is a local or a parameter).
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    // prettier-ignore
    engine.assign('g', box(['Function', ['Add', 't', ['Multiply', 100, 'x']], 't'], engine));
    const json = ['List', ['g', 1], ['Sum', ['g', 1], ['Limits', 'x', 1, 3]]];
    const r = againstInterpreter(engine, json, [{ x: 0.5 }, { x: -2 }]);
    expect((r.run as (p: object) => number[])({ x: 0.5 })).toEqual([51, 153]);
    const i = compile(box(json, engine), {
      ...IR,
      to: 'interval-js',
      fallback: false,
    } as never);
    expect(
      (i.run as (p: object) => { value: { lo: number; hi: number } }[])({
        x: { lo: 0.5, hi: 0.5 },
      }).map((v) => [v.value.lo, v.value.hi])
    ).toEqual([
      [51, 51],
      [153, 153],
    ]);
  });

  test('two equal function literals are two, and their equal arguments one', () => {
    // The parameter of each literal has a definition of its own.
    const arg = ['PointX', ['PointList', 'D', 'E']];
    const lit = ['Function', ['Multiply', 'k', 2], 'k'];
    const json = [
      'Add',
      ['Sum', ['Map', lit, arg]],
      ['Max', ['Map', lit, arg]],
    ];
    // The builds: `PointList` and `PointX` once, and one `Map` each.
    expect(counts(json).regions).toBe(4);
    againstInterpreter(ce, json, [{ D: [1, 2, 3], E: [4, 5, 6] }]);
  });

  test('a decline in a copy is reported', () => {
    // prettier-ignore
    const json = ['Add', ['Sin', ['Multiply', 2, ['Foo', 'x']]], ['Sin', ['Multiply', 2, ['Foo', 'x']]]];
    const o = outcome(box(json));
    expect('message' in o && o.message).toMatch(/`Foo` is an unknown operator/);
  });
});

describe('a Sum or a Product of constant bounds written out (the internal switch unrollSums on JavaScript)', () => {
  const e = new ComputeEngine();
  e.declare('x', 'real');
  e.assign(
    'g',
    e.box(['Function', ['Add', ['Power', 't', 2], 1], 't'] as never)
  );
  e.declare('fact', '(integer) -> integer');
  e.assign(
    'fact',
    e.box([
      'Function',
      [
        'If',
        ['LessEqual', 'k', 0],
        1,
        ['Multiply', 'k', ['fact', ['Subtract', 'k', 1]]],
      ],
      'k',
    ] as never)
  );
  type Slice = { run: (x: object) => unknown; warnings: unknown[] };
  const slice = (json: Json, unrollSums: boolean, options: object = {}) =>
    compileSlice(box(json, e), {
      target: 'javascript',
      unrollSums,
      ...options,
    } as never) as unknown as Slice;
  /** The number of loops of the program, in every region. */
  const loopCount = (json: Json, options: object = {}): number => {
    const p = sliceProgram(box(json, e), {
      target: 'javascript',
      unrollSums: true,
      ...options,
    } as never);
    type R = {
      body: { k: string; body?: R; then?: R; else?: R; regions?: R[] }[];
    };
    const count = (r: R): number =>
      r.body.reduce(
        (n, i) =>
          n +
          (i.k === 'loop' ? 1 : 0) +
          [i.body, i.then, i.else, ...(i.regions ?? [])]
            .filter((x): x is R => x !== undefined)
            .reduce((m, x) => m + count(x), 0),
        0
      );
    return p.functions.reduce((n, f) => n + count(f.body as R), 0);
  };
  const points = Array.from({ length: 200 }, (_, k) => ({
    x: Math.sin(k * 12.9898 + 0.5) * 7,
  }));
  /** The same value as the loop, bit for bit, at every point. */
  const sameAsLoop = (json: Json, options: object = {}) => {
    const [on, off] = [slice(json, true, options), slice(json, false, options)];
    for (const point of points)
      expect(Object.is(on.run(point), off.run(point))).toBe(true);
    return on;
  };

  test('three sums, one of terms of mixed magnitude, and a product are the loop bit for bit', () => {
    const sums = [
      [
        'Sum',
        ['Divide', ['Sin', ['Multiply', 'k', 'x']], 'k'],
        ['Limits', 'k', 1, 3],
      ],
      [
        'Sum',
        ['Divide', ['Power', 'x', 'k'], ['Factorial', 'k']],
        ['Limits', 'k', 0, 20],
      ],
      [
        'Sum',
        [
          'Multiply',
          ['Divide', ['Power', -1, 'i'], 'i'],
          ['Sin', ['Multiply', 'i', 'x']],
        ],
        ['Limits', 'i', 1, 100],
      ],
      ['Product', ['Add', 'x', 'k'], ['Limits', 'k', 1, 5]],
    ];
    for (const json of sums) {
      sameAsLoop(json);
      expect(loopCount(json)).toBe(0);
    }
  });

  test('100 passes are written out, 101 are a loop; an empty range is the loop', () => {
    const sum = (hi: number, lo = 1) => [
      'Sum',
      ['Multiply', 'k', 'x'],
      ['Limits', 'k', lo, hi],
    ];
    expect(loopCount(sum(100))).toBe(0);
    expect(loopCount(sum(101))).toBe(1);
    expect(loopCount(sum(1, 3))).toBe(1);
    expect(slice(sum(1, 3), true).run({ x: 2 })).toBe(0);
    expect(loopCount(sum(3, 3))).toBe(0);
    for (const json of [sum(100), sum(101), sum(1, 3)]) sameAsLoop(json);
  });

  test('a term that reads no index is added once per pass', () => {
    const json = ['Sum', ['g', 'x'], ['Limits', 'i', 1, 3]];
    expect(loopCount(json)).toBe(0);
    expect(slice(json, true).run({ x: 2 })).toBe(15);
    sameAsLoop(json);
  });

  test('a condition on the index, a local of an enclosing Block, a call of the index', () => {
    for (const json of [
      [
        'Sum',
        [
          'If',
          ['Equal', ['Mod', 'i', 2], 0],
          ['Sin', 'x'],
          ['Cos', ['Multiply', 'i', 'x']],
        ],
        ['Limits', 'i', 1, 4],
      ],
      [
        'Block',
        ['Declare', 'c', 'real', ['Sin', 'x']],
        ['Sum', ['Multiply', 'c', 'k'], ['Limits', 'k', 1, 3]],
      ],
      ['Sum', ['Multiply', ['g', 'k'], 'x'], ['Limits', 'k', 1, 3]],
    ]) {
      expect(loopCount(json)).toBe(0);
      sameAsLoop(json);
    }
  });

  test('a body with a draw keeps the loop, its draws and its warnings', () => {
    const json = [
      'WithRandomSeed',
      7,
      ['Sum', ['Multiply', ['Random'], 'x'], ['Limits', 'k', 1, 3]],
    ];
    expect(loopCount(json)).toBe(1);
    const [on, off] = [slice(json, true), slice(json, false)];
    for (const point of points.slice(0, 10))
      expect(on.run(point)).toBe(off.run(point));
    expect(on.warnings).toEqual(off.warnings);
  });

  test('a body with a Loop, or a call of a function on a cycle of calls, keeps the loop', () => {
    const withLoop = [
      'Sum',
      [
        'Block',
        ['Declare', 's', 'real', 0],
        [
          'Loop',
          ['Assign', 's', ['Add', 's', 'j']],
          ['Element', 'j', ['Range', 1, 3]],
        ],
        ['Multiply', 's', 'k', 'x'],
      ],
      ['Limits', 'k', 1, 3],
    ];
    expect(loopCount(withLoop)).toBe(2);
    sameAsLoop(withLoop);
    const recursive = [
      'Sum',
      ['Multiply', ['fact', 'k'], 'x'],
      ['Limits', 'k', 1, 3],
    ];
    expect(loopCount(recursive)).toBe(1);
    sameAsLoop(recursive);
  });

  test('nested sums: the inner ones written out, and the outer when they all are', () => {
    const nest = (inner: number) => [
      'Sum',
      ['Sum', ['Multiply', 'i', 'j', 'x'], ['Limits', 'j', 1, inner]],
      ['Limits', 'i', 1, 100],
    ];
    // 100 inner sums of 100 terms would be 10,000 bodies, past the budget
    // of 4,096: the outer sum is a loop, its inner sum written out.
    expect(loopCount(nest(100))).toBe(1);
    sameAsLoop(nest(100));
    // 100 + 100 · 3 bodies.
    expect(loopCount(nest(3))).toBe(0);
    sameAsLoop(nest(3));
  });

  test('a Sum in the body of a user function is written out; a Sum over a Range of more than 16 is a loop', () => {
    e.assign(
      'u',
      e.box([
        'Function',
        ['Sum', ['Multiply', 'k', 't'], ['Limits', 'k', 1, 3]],
        't',
      ] as never)
    );
    const call = ['u', 'x'];
    expect(loopCount(call)).toBe(0);
    sameAsLoop(call);
    // A constant Range is a list of constants; one of 5 is a short list,
    // written out ("Lists", the short lists), one of 17 a loop.
    const range = ['Sum', ['Multiply', 'x', ['Range', 1, 5]]];
    expect(loopCount(range)).toBe(0);
    sameAsLoop(range);
    const long = ['Sum', ['Multiply', 'x', ['Range', 1, 17]]];
    expect(loopCount(long)).toBe(1);
    sameAsLoop(long);
  });

  test('an iterationBudget below the count keeps the NaN of the loop', () => {
    const json = ['Sum', ['Multiply', 'k', 'x'], ['Limits', 'k', 1, 10]];
    expect(slice(json, true, { iterationBudget: 9 }).run({ x: 2 })).toBeNaN();
    sameAsLoop(json, { iterationBudget: 9 });
    // 10 passes within a budget of 10: written out.
    expect(loopCount(json, { iterationBudget: 10 })).toBe(0);
    expect(slice(json, true, { iterationBudget: 10 }).run({ x: 2 })).toBe(110);
  });

  test('a term that declines gives the loop: the If of a guarded Sqrt', () => {
    const json = [
      'Sum',
      ['If', ['Less', 'k', 0], 'x', ['Floor', ['Sqrt', 'k']]],
      ['Limits', 'k', -1, 3],
    ];
    expect(loopCount(json)).toBe(1);
    sameAsLoop(json);
    for (const x of [-0.5, 0.5]) {
      const want = e
        .box(json as never)
        .subs({ x })
        .N().re;
      expect(slice(json, true).run({ x })).toBe(want);
    }
  });

  test('a complex term of a constant index keeps the loop; an operation on it is written out', () => {
    // `Sqrt(-1)` of a constant is complex; the loop's real kernel is NaN.
    const direct = [
      'Sum',
      ['Multiply', ['Sqrt', 'k'], 'x'],
      ['Limits', 'k', -2, 1],
    ];
    expect(loopCount(direct)).toBe(1);
    expect(slice(direct, true).run({ x: 0.5 })).toBeNaN();
    // A complex value inside a term whose value is real or boolean.
    for (const inner of [
      [
        'Sum',
        ['Multiply', ['Abs', ['Sqrt', 'k']], 'x'],
        ['Limits', 'k', -2, 1],
      ],
      [
        'Sum',
        ['If', ['Greater', ['Abs', ['Arcsin', 'k']], 1], 'x', 1],
        ['Limits', 'k', 0, 3],
      ],
      ['Sum', ['Abs', ['Add', 'x', ['Sqrt', 'k']]], ['Limits', 'k', -1, 1]],
    ]) {
      expect(loopCount(inner)).toBe(1);
      sameAsLoop(inner);
    }
    const shifted = [
      'Sum',
      ['Sqrt', ['Subtract', 'k', 2]],
      ['Limits', 'k', 1, 3],
    ];
    expect(loopCount(shifted)).toBe(0);
    expect(slice(shifted, true).run({})).toBeNaN();
    sameAsLoop(shifted);
    // The complex mode keeps every loop: a real term there is complex in
    // the loop.
    const real = ['Sum', ['Sqrt', 'k'], ['Limits', 'k', 1, 3]];
    expect(loopCount(real, { mode: 'complex' })).toBe(1);
  });

  test("a decline after a user function began to be lowered is the program's", () => {
    e.assign(
      'bad',
      e.box(['Function', ['Multiply', ['Foo', 't'], 2], 't'] as never)
    );
    const json = [
      'Sum',
      ['Multiply', ['bad', 'k'], 'x'],
      ['Limits', 'k', 1, 3],
    ];
    const message = (on: boolean) => {
      try {
        slice(json, on);
      } catch (error) {
        return (error as Error).message;
      }
      return undefined;
    };
    expect(message(true)).toMatch(/`Foo` is an unknown operator/);
    expect(message(true)).toBe(message(false));
  });

  test('the node limit reached in an attempt gives the loop, or the decline of the loop', () => {
    // A body of about 30,000 nodes: two of them pass the half of the limit.
    const big = (n: number) => [
      'Sum',
      [
        'Add',
        ...Array.from({ length: n }, (_, i) => [
          'Multiply',
          i + 2,
          'k',
          ['Sin', ['Add', 'x', i + 1]],
        ]),
      ],
      ['Limits', 'k', 1, 2],
    ];
    const fits = big(4000);
    expect(loopCount(fits)).toBe(1);
    const text = (json: Json) =>
      compileSlice(box(json, e), {
        target: 'javascript',
        unrollSums: true,
      } as never).code;
    expect(text(fits)).toBe(text(fits));
    // A body past the limit by itself: the loop's decline, on and off.
    const over = big(12000);
    const message = (on: boolean) => {
      try {
        slice(over, on);
      } catch (error) {
        return (error as Error).message;
      }
      return undefined;
    };
    expect(message(true)).toMatch(/more than 50000 nodes/);
    expect(message(true)).toBe(message(false));
  });

  test('a function lowered in a refused attempt keeps its bodies in the budget', () => {
    // Each helper holds a sum of 100 terms, first called in a sum with a
    // draw (a refused attempt): 45 helpers would be 4,500 bodies.
    const terms: Json[] = [];
    for (let i = 0; i < 45; i++) {
      e.assign(
        `hb${i}`,
        e.box([
          'Function',
          ['Sum', ['Multiply', 'j', ['Add', 't', i]], ['Limits', 'j', 1, 100]],
          't',
        ] as never)
      );
      terms.push([
        'Sum',
        ['Add', [`hb${i}`, 'k'], ['Random']],
        ['Limits', 'k', 1, 3],
      ]);
    }
    const json = ['Add', ...terms];
    const p = sliceProgram(box(json, e), {
      target: 'javascript',
      unrollSums: true,
    } as never);
    const hasLoop = (r: { body: { k: string }[] }) =>
      r.body.some((i) => i.k === 'loop');
    const helpers = p.functions.filter((f) => f.source?.startsWith('hb'));
    expect(helpers).toHaveLength(45);
    const looped = helpers.filter((f) => hasLoop(f.body)).length;
    // At most 4,096 bodies written out: 40 helpers of 100 terms.
    expect(looped).toBeGreaterThanOrEqual(5);
    expect(45 - looped).toBeLessThanOrEqual(40);
  });

  test('a local declared with a value that reads the index has the value of each term', () => {
    // The index is read only through the attributes of a `Declare` (main
    // `cc24cd740` gave the first term's value for every term written out).
    const dict = (value: Json) => [
      'Dictionary',
      ['KeyValuePair', { str: 'value' }, value],
    ];
    const halved = (value: Json) => [
      'Block',
      ['Declare', 't', dict(value)],
      ['Assign', 't', ['Divide', 't', 2]],
      't',
    ];
    const sum = (value: Json) => ['Sum', halved(value), ['Limits', 'k', 1, 5]];
    for (const [json, want] of [
      [sum('k'), 7.5],
      [sum(['Ceil', ['Divide', 'k', 2]]), 4.5],
      [['Product', halved('k'), ['Limits', 'k', 1, 4]], 1.5],
      [
        ['Sum', ['Map', ['Function', halved('k'), 'k'], ['List', 1, 2, 3, 4]]],
        5,
      ],
    ] as const) {
      expect(box(json, e).N().re).toBe(want);
      expect(slice(json, true).run({})).toBe(want);
      expect(
        (
          compile(box(json, e), {
            profile: 'ir',
            fallback: false,
          } as never) as unknown as Slice
        ).run({})
      ).toBe(want);
    }
    const json = sum(['Multiply', 'k', 'x']);
    expect(loopCount(json)).toBe(0);
    sameAsLoop(json);
    for (const x of [0.5, -2, 3])
      expect(slice(json, true).run({ x })).toBe(7.5 * x);
  });

  test('on by default on JavaScript, not in the complex mode, and never on GLSL', () => {
    const json = [
      'Sum',
      ['Divide', ['Sin', ['Multiply', 'k', 'x']], 'k'],
      ['Limits', 'k', 1, 3],
    ];
    expect(
      compileSlice(box(json, e), { target: 'javascript' }).code
    ).not.toMatch(/for \(/);
    expect(
      compileSlice(box(json, e), {
        target: 'javascript',
        mode: 'complex',
      } as never).code
    ).toMatch(/for \(/);
    expect(
      compileSlice(box(json, e), { target: 'glsl', unrollSums: true } as never)
        .code
    ).toMatch(/for \(/);
  });
});
