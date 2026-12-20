/**
 * The slice compiler (`src/compute-engine/compilation/ir/`), JavaScript
 * printer, against the interpreter: hand-chosen programs that cover each
 * row of the operator table and each construct, at several input points,
 * with the passes off and on. Also the integer-exactness cases, the
 * determinism of the output, the declines, the effect classes, the memo of
 * the lowering, the "one row" claim, lists of run-time length, draws in
 * random frames, and user functions.
 */

import { Complex } from 'complex.js';
import { ComputeEngine } from '../../../../src/compute-engine';
import {
  admits,
  compileSlice,
  Decline,
  OPERATORS,
  sliceProgram,
  TARGETS,
  verify,
  type Extension,
} from '../../../../src/compute-engine/compilation/ir';
import {
  JS,
  printJavaScript,
} from '../../../../src/compute-engine/compilation/ir/print-js';
import { GLSL } from '../../../../src/compute-engine/compilation/ir/print-glsl';
import {
  effectTrace,
  sameTrace,
} from '../../../../src/compute-engine/compilation/ir/effects';
import {
  CONSTANTS,
  REDUCTIONS,
} from '../../../../src/compute-engine/compilation/ir/operators';
import { ALL_PASSES } from '../../../../src/compute-engine/compilation/ir/passes';
import {
  passChecksOn,
  setPassChecks,
} from '../../../../src/compute-engine/compilation/ir/verify';
import type { Program } from '../../../../src/compute-engine/compilation/ir/ir';
import { foldSeed } from '../../../../src/compute-engine/numerics/random';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { logBarnesGComplex } from '../../../../src/compute-engine/numerics/barnes-g';

/** The interpreter's `LogBarnesG` of a positive real, `ln G(x)`. */
const logBarnesG = (x: number): number =>
  logBarnesGComplex(new Complex(x, 0)).re;
import {
  agrees,
  interpret,
  makeEngine,
  makeMachineEngine,
  pointsFor,
  PROGRAMS,
  DECLINES,
  runSlice,
  sameBits,
  type Point,
} from '../../ir-slice-oracle';

const ce = makeEngine();

// The time bounds are hang guards: far above the time of the work
// (milliseconds) and above a stall of a worker in a full run on a loaded
// machine, and far below a walk of each of 2^40 paths, a loop of 10^12
// turns or a list of 2^40 elements.
const HANG_GUARD_MS = 30_000;

type Json = unknown;

// The points of each program: the shared points, and -0 for a scalar real
// input. (NaN is not a value of the type `real`: the interpreter refuses
// it as the value of `x`, and the compiled result is unspecified.)
function points(expr: Expression): Point[] {
  const base = pointsFor(expr);
  if (
    !expr.unknowns.includes('x') ||
    expr.unknowns.some((s) => /^[LMIDEJ]$/.test(s))
  )
    return base;
  return [...base, { ...base[0], x: -0 }];
}

const js = (json: Json, engine = ce, extend?: Extension) =>
  compileSlice(engine.box(json as never), { target: 'javascript', extend });

function declineOf(f: () => unknown): Decline {
  try {
    f();
  } catch (e) {
    if (e instanceof Decline) return e;
    throw e;
  }
  throw new Error('no decline');
}

describe('IR slice: JavaScript against the interpreter', () => {
  test('the hand-chosen set has at least 150 programs', () =>
    expect(PROGRAMS.length).toBeGreaterThanOrEqual(150));

  test.each(PROGRAMS.map((p) => [JSON.stringify(p), p]))('%s', (_, json) => {
    const expr = ce.box(json as never);
    for (const point of points(expr)) {
      const expected = interpret(ce, expr, point);
      for (const passes of [false, true]) {
        const v = runSlice(expr, point, passes);
        if (!agrees(v, expected))
          throw new Error(
            `at ${JSON.stringify(point)} passes=${passes}: ${String(v)}, interpreter ${JSON.stringify(expected)}`
          );
      }
    }
  });

  test('passes on and off give the same bits', () => {
    for (const json of PROGRAMS) {
      const expr = ce.box(json as never);
      for (const point of points(expr))
        expect([
          json,
          sameBits(runSlice(expr, point, true), runSlice(expr, point, false)),
        ]).toEqual([json, true]);
    }
  });
});

describe('IR slice: the real functions at edge inputs', () => {
  // Negative, zero, tiny, non-integer, poles and large values; each at a
  // real input (`x`, `y`), with the passes off and on.
  // prettier-ignore
  const VALUES = [-1e300, -170.5, -12.5, -3, -2.5, -2, -1, -0.75, -0.5, -1e-20, -1e-300,
    -1e-310, -0, 0, 1e-310, 1e-300, 1e-20, 0.25, 0.5, 0.9999999999999999, 1,
    1.0000000009313226, 1.5, 2, 3, 7.3, 25, 171, 180.5, 1e300];
  const SECOND = [-3, -2, -0.5, 0, 0.5, 1, 2, 2.2, 3, 1 / 3, 7];
  // prettier-ignore
  const UNARY = ['Erf', 'Erfc', 'Gamma', 'GammaLn', 'Factorial', 'Factorial2', 'Zeta',
    'Arctan', 'Arcsin', 'Arccos', 'Arccot', 'Arcsec', 'Arccsc', 'Haversine', 'Coth',
    'Arsinh', 'Arcosh', 'Artanh', 'Arcoth', 'Arsech', 'Arcsch', 'Sign', 'Truncate',
    'Fract', 'Log', 'Sinh', 'Cosh', 'Tanh', 'Sec', 'Csc', 'Sech', 'Csch'];
  // Values of the interpreter that are not the function's: `Haversine(x)` is
  // ½(1 − cos x), 0 for |x| < 1e-8 (the compiled sin²(x/2) is right).
  const known = (head: string, a: number) =>
    head === 'Haversine' && Math.abs(a) < 1e-8 && a !== 0;
  // Relative 1e-12, with an absolute floor of 1e-300 only (the oracle's
  // floor of 1e-12 would hide a wrong tiny value, `Haversine(1e-20)`).
  const close = (v: unknown, expected: ReturnType<typeof interpret>) =>
    typeof v === 'number' &&
    typeof expected === 'number' &&
    Number.isFinite(v) &&
    Number.isFinite(expected)
      ? Math.abs(v - expected) <=
        1e-12 * Math.max(Math.abs(v), Math.abs(expected)) + 1e-300
      : agrees(v, expected);
  // The interpreter at machine precision reads an input as the double; at
  // the default precision, as its decimal (0.9999999999999999).
  const machine = makeMachineEngine();
  const check = (head: string, args: number[]) => {
    if (known(head, args[0])) return;
    const names = ['x', 'y'].slice(0, args.length);
    const expr = ce.box([head, ...names] as never);
    const point = Object.fromEntries(names.map((n, i) => [n, args[i]]));
    const expected = interpret(
      machine,
      machine.box([head, ...names] as never),
      point
    );
    for (const passes of [false, true]) {
      const v = runSlice(expr, point, passes);
      if (!close(v, expected))
        throw new Error(
          `${head}(${args.join(', ')}) passes=${passes}: ${String(v)}, interpreter ${JSON.stringify(expected)}`
        );
    }
  };
  test.each(UNARY)('%s', (head) => VALUES.forEach((a) => check(head, [a])));
  test.each(['Root', 'Arctan2', 'Hypot'])('%s', (head) =>
    VALUES.forEach((a) => SECOND.forEach((b) => check(head, [a, b])))
  );
  test('a closed call is the interpreter value, a pole an infinity', () => {
    expect(js(['Gamma', 5]).run({})).toBe(24);
    expect(js(['Gamma', -2]).run({})).toBe(Infinity);
    expect(js(['Root', -8, 3]).run({})).toBe(-2);
    expect(Number.isNaN(js(['Root', 'x', 2]).run({ x: -4 }))).toBe(true);
  });
  test('Truncate and Sign are integers', () => {
    expect(js(['Mod', ['Truncate', 'x'], 3]).program.types).toBeDefined();
    expect(js(['Mod', ['Truncate', 'x'], 3]).run({ x: -7.5 })).toBe(2);
  });
  test('Root of a zero index is NaN', () => {
    expect(Number.isNaN(js(['Root', 'x', 'y']).run({ x: 0.5, y: 0 }))).toBe(
      true
    );
    expect(
      interpret(ce, ce.box(['Root', 'x', 'y'] as never), { x: 0.5, y: 0 })
    ).toBe('none');
  });
  test('an inverse trigonometric function gives degrees with degrees', () => {
    const deg = makeEngine();
    deg.angularUnit = 'deg';
    expect(js(['Arctan', 'x'], deg).run({ x: 1 })).toBeCloseTo(45, 12);
  });
});

describe('IR slice: Mod beyond the safe integer range', () => {
  // No guard for an integer of 2^53 or more: the value is the remainder of
  // the double, unspecified (README, "The contracts").
  test('does not throw', () => {
    const r = js(['Mod', ['Factorial', 'n'], 7]);
    expect(typeof r.run({ n: 25 })).toBe('number');
    expect(r.run({ n: 6 })).toBe(6);
    expect(Number.isNaN(js(['Mod', 'x', 3]).run({ x: NaN }))).toBe(true);
  });
});

describe('IR slice: Mod(x, 1), the fractional part', () => {
  // `floorMod()` takes `x - floor(x)` for a divisor of 1: the same double as
  // the remainder form (a zero has no sign), with no `%`, which is slow for
  // a large operand (`Mod(10^4·sin(10^4·x), 1)`, a hash in Tycho's noise
  // documents).
  test('the interpreter value, at small, large, negative and tiny operands', () => {
    const f = js(['Mod', 'x', 1]);
    // Operands that are exact in binary: the interpreter reads a decimal
    // literal exactly (`Mod(12345.678, 1)` is 0.678).
    for (const x of [
      0.25, -0.25, 7.75, -7.75, 12345.6875, -12345.6875, 1e-20, -1e-20, 3, -3,
      4503599627370495.5, -4503599627370495.5, 1e300, -1e300,
    ]) {
      const want = ce
        .box(['Mod', x, 1] as never)
        .evaluate()
        .N().re;
      expect([x, f.run({ x })]).toEqual([x, want === 0 ? 0 : want]);
    }
    expect(Number.isNaN(f.run({ x: Infinity }))).toBe(true);
    expect(Number.isNaN(f.run({ x: NaN }))).toBe(true);
  });

  test('the same double as the remainder form, on doubles of every exponent', () => {
    const remainder = (a: number) => {
      const r = a % 1;
      return r !== 0 && r < 0 ? r + 1 : r;
    };
    const f = js(['Mod', 'x', 1]);
    let seed = 99;
    const bits = new DataView(new ArrayBuffer(8));
    for (let k = 0; k < 20_000; k++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      bits.setUint32(0, seed);
      seed = (seed * 1664525 + 1013904223) >>> 0;
      bits.setUint32(4, seed);
      const x = bits.getFloat64(0);
      if (!Number.isFinite(x)) continue;
      // `+ 0`: a zero of either sign.
      expect([x, f.run({ x }) + 0]).toEqual([x, remainder(x) + 0]);
    }
  });

  test('a divisor other than 1 keeps the remainder', () => {
    expect(js(['Mod', 'x', 3]).run({ x: -7.5 })).toBe(1.5);
    expect(js(['Mod', 'x', 'y']).run({ x: -7.5, y: 1 })).toBe(0.5);
    expect(js(['Mod', 'x', 'y']).run({ x: 7.5, y: -1 })).toBe(-0.5);
  });
});

describe('IR slice: a chain with a list', () => {
  test('ordering threads every pair over the list', () => {
    const L = [-1, 0, 1];
    expect(js(['Less', 0, 'L']).run({ L })).toEqual([false, false, true]);
    expect(js(['Less', 'L', 0, 1]).run({ L })).toEqual([true, false, false]);
    expect(js(['Less', 1, 0, 'L']).run({ L })).toEqual([false, false, false]);
    const mask = js(['LessEqual', 0, 'D', 3]);
    expect(mask.run({ D: [-1, 0, 1, 3, 4] })).toEqual([
      false, true, true, true, false,
    ]);
    expect(mask.run({ D: [] })).toEqual([]);
    const between = js(['Less', 0, 'D', 'E', 5]);
    expect(between.run({ D: L, E: [1, 2, 3] })).toEqual([false, false, true]);
    expect(() => between.run({ D: L, E: [1, 2] })).toThrow(RangeError);
  });

  test('an effectful operand keeps the chain on the interpreter', () => {
    expect(declineOf(() => js(['Less', 0, 'D', ['Random']])).cause)
      .toMatch(/pure scalars and flat lists/);
  });
});

describe('IR slice: the forms of a declaration', () => {
  test('a local with no type is a real (a later real write is valid)', () => {
    const halves = [
      'Sum',
      [
        'Block',
        ['Declare', 't', ['Dictionary', ['KeyValuePair', "'value'", 'k']]],
        ['Assign', 't', ['Divide', 't', 2]],
        't',
      ],
      ['Limits', 'k', 1, 5],
    ];
    expect(js(halves).run({})).toBe(7.5);
    expect(interpret(ce, ce.box(halves as never), {})).toBe(7.5);
    const write = [
      'Block',
      ['Declare', 't', { dict: { value: 0 } }],
      ['Assign', 't', 'x'],
      't',
    ];
    expect(js(write).run({ x: -1.25 })).toBe(-1.25);
    expect(interpret(ce, ce.box(write as never), { x: -1.25 })).toBe(-1.25);
  });
  test('an attribute other than the value declines', () => {
    for (const [json, cause] of [
      [
        [
          'Block',
          ['Declare', 't', { dict: { value: 1, holdUntil: "'evaluate'" } }],
          't',
        ],
        /attributes/,
      ],
    ] as [unknown, RegExp][])
      expect(declineOf(() => js(json)).cause).toMatch(cause);
  });
  test('a list local of a stated list type that no statement writes is its value (CE-1922)', () => {
    const read = [
      'Block',
      ['Declare', 't', "'list<real>'", 'D'],
      ['At', 't', 1],
    ];
    expect(js(read).run({ D: [2.5, 3] })).toBe(2.5);
    expect(interpret(ce, ce.box(read as never), { D: [2.5, 3] })).toBe(2.5);
  });
  test('a list local of no stated type written whole is its value (CE-1481)', () => {
    const write = [
      'Block',
      ['Declare', 't', "'unknown'", 'D'],
      ['Assign', 't', 'D'],
      ['At', 't', 1],
    ];
    expect(js(write).run({ D: [2.5, 3] })).toBe(2.5);
    expect(interpret(ce, ce.box(write as never), { D: [2.5, 3] })).toBe(2.5);
  });
  test('a declaration with no value is an error of the canonical form', () =>
    expect(
      declineOf(() =>
        js(['Block', ['Declare', 't', "'real'"], ['Assign', 't', 1], 't'])
      ).cause
    ).toMatch(/error of the canonical form|no value/));
});

describe('IR slice: exact integers', () => {
  const exact = (json: Json, point: Point, value: number | boolean) => {
    const expr = ce.box(json as never);
    for (const passes of [false, true])
      expect(runSlice(expr, point, passes)).toBe(value);
    expect(interpret(ce, expr, point)).toBe(value);
  };
  test('a product just below 2^53', () =>
    exact(
      ['Multiply', 'n', 'm'],
      { n: 441650591, m: 20394401 },
      9007199254740991
    ));
  test('a sum that reaches 2^53 - 1', () =>
    exact(['Add', 'n', 'm'], { n: 9007199254740990, m: 1 }, 9007199254740991));
  test('Equal on integers that differ by one near 2^53', () =>
    exact(
      ['Equal', 'n', 'm'],
      { n: 9007199254740991, m: 9007199254740990 },
      false
    ));
  test('Mod of a large integer, and the sign of the divisor', () => {
    exact(['Mod', 'n', 7], { n: 9007199254740991 }, 9007199254740991 % 7);
    exact(['Mod', 'n', 3], { n: -7 }, 2);
    exact(['Mod', 'n', -3], { n: 7 }, -2);
  });
  test('Floor of a quotient of large integers', () =>
    exact(
      ['Floor', ['Divide', 'n', 'm']],
      { n: 9007199254740991, m: 7 },
      1286742750677284
    ));
  test('Round is half away from zero', () => {
    exact(['Round', 'x'], { x: 2.5 }, 3);
    exact(['Round', 'x'], { x: -2.5 }, -3);
    exact(['Round', 'x'], { x: -0.5 }, -1);
  });
  test('an empty and a reversed range', () => {
    exact(['Sum', 'k', ['Limits', 'k', 1, 'n']], { n: 0 }, 0);
    exact(['Sum', 'k', ['Limits', 'k', 1, 'n']], { n: -5 }, 0);
    exact(['Product', 'k', ['Limits', 'k', 1, 'n']], { n: 0 }, 1);
  });
  test('Power is on the real lane, an integer power is an integer, and a small integer exponent is a product', () => {
    const lane = (json: Json) => {
      const p = sliceProgram(ce.box(json as never), { target: 'javascript' });
      return p.types[p.functions[0].body.yields[0]].lane;
    };
    // `n^16` is an integer for the interpreter, `n^m` a rational at
    // `m < 0` (CE-1484).
    expect(lane(['Power', 'n', 16])).toBe('integer');
    expect(lane(['Power', 'n', 'm'])).toBe('real');
    expect(lane(['Power', 'x', 2])).toBe('real');
    expect(js(['Power', 'n', 3]).code).not.toMatch(/pow/);
    // x^(1+1): the closed exponent is 2, then strength reduction.
    expect(js(['Power', 'x', ['Add', 1, 1]]).code).not.toMatch(/pow/);
  });
  test('a large loop bound', () =>
    expect(
      js(['Sum', 'k', ['Limits', 'k', 1, 'n']]).run({ n: 1_000_000 })
    ).toBe(500000500000));
  test('a loop of more than 2^32 iterations throws', () =>
    expect(() =>
      js(['Sum', 'k', ['Limits', 'k', 1, 'n']]).run({ n: 2 ** 40 })
    ).toThrow(RangeError));
});

describe('IR slice: the fold is the double arithmetic of the row', () => {
  test('a local with a constant value is folded, integer or real, on both targets', () => {
    const ops = (json: unknown, target: 'javascript' | 'glsl') =>
      JSON.stringify(
        sliceProgram(ce.box(json as never), { target }).functions[0].body.body
      );
    // Each block reads an input, so it is not closed: the slice folds the
    // local, not the interpreter.
    const integer = [
      'Block',
      ['Declare', 't', 'integer', 3],
      ['Equal', ['Add', 't', 4], ['Add', 'n', 7]],
    ];
    const real = [
      'Block',
      ['Declare', 't', 'real', 0.1],
      ['Equal', ['Add', 't', 0.2], ['Add', 'x', 0.3]],
    ];
    for (const target of ['javascript', 'glsl'] as const) {
      // `t + 4` and `t + 0.2` are folded to a constant.
      expect(ops(integer, target)).toContain(
        '"value":{"lane":"integer","value":7}'
      );
      expect(ops(real, target)).toContain(
        '"value":{"lane":"real","value":0.30000000000000004}'
      );
    }
    // The double arithmetic, as the code without the passes computes.
    expect(js(real).run({ x: 0 })).toBe(false);
    expect(js(integer).run({ n: 0 })).toBe(true);
  });
  test('a closed block takes the interpreter value', () => {
    // The type of the declaration is not a free name of the block (CE-1250).
    const closed = [
      'Block',
      ['Declare', 't', 'real', 0.1],
      ['Equal', ['Add', 't', 0.2], 0.3],
    ];
    expect(js(closed).run({})).toBe(interpret(ce, ce.box(closed as never), {}));
  });
});

describe('IR slice: closed sub-expressions take the interpreter value', () => {
  test('Mod(1, 1/10) is 0', () =>
    expect(js(['Mod', 1, ['Rational', 1, 10]]).run({})).toBe(0));
  test('Equal(0.1 + 0.2, 0.3) is the interpreter value', () =>
    expect(js(['Equal', ['Add', 0.1, 0.2], 0.3]).run({})).toBe(
      interpret(ce, ce.box(['Equal', ['Add', 0.1, 0.2], 0.3] as never), {})
    ));
  test('Sin(Pi) is 0', () => expect(js(['Sin', 'Pi']).run({})).toBe(0));
  test('a pole that the canonical form makes declines', () =>
    expect(declineOf(() => js(['Divide', 1, 0])).message).toMatch(/complex/));
  test('a real literal at or above 2^53 is a real', () =>
    expect(js(['Add', 'x', 6.02e23]).run({ x: 1 })).toBe(6.02e23 + 1));
});

describe('IR slice: determinism and inputs', () => {
  const programs = PROGRAMS.map((j) => ce.box(j as never));
  test('two compilations give the same code', () => {
    for (const e of programs) {
      expect(compileSlice(e, { target: 'javascript' }).code).toBe(
        compileSlice(e, { target: 'javascript' }).code
      );
      const glsl = () => {
        try {
          return compileSlice(e, { target: 'glsl' }).code;
        } catch (d) {
          if (d instanceof Decline) return d.message;
          throw d;
        }
      };
      expect(glsl()).toBe(glsl());
    }
  });
  test('two calls give the same bits, and inputs are unchanged', () => {
    for (const e of programs) {
      const { run } = compileSlice(e, { target: 'javascript' });
      for (const point of pointsFor(e)) {
        const copy = structuredClone(point);
        expect(sameBits(run(point), run(point))).toBe(true);
        expect(point).toEqual(copy);
      }
    }
  });
  test('a list result that is an input is the input (results are read-only)', () => {
    const L = [1, 2, 3];
    const r = js(['If', 'p', 'L', 'M']).run({
      p: true,
      L,
      M: [4, 5, 6],
    }) as number[];
    expect(r).toBe(L);
  });
  test('input names that are not identifiers, or Object properties', () => {
    const engine = new ComputeEngine();
    engine.declare('α', 'real');
    engine.declare('constructor', 'real');
    const program = ['Add', { sym: 'α' }, 'constructor'];
    const r = js(program, engine);
    expect(r.run({ α: 1, constructor: 2 })).toBe(3);
    const g = compileSlice(engine.box(program as never), { target: 'glsl' });
    expect(g.parameters.map((p) => [p.input, p.name])).toEqual([
      ['constructor', 'in0_constructor'],
      ['α', 'in1_'],
    ]);
  });
  test('a list of lists', () => {
    const engine = new ComputeEngine();
    engine.declare('Q', 'matrix<real^(2x2)>');
    const r = js(['Add', ['Sin', 'Q'], 1], engine).run({
      Q: [
        [0, 1],
        [2, 3],
      ],
    }) as number[][];
    expect(r).toEqual([
      [1, Math.sin(1) + 1],
      [Math.sin(2) + 1, Math.sin(3) + 1],
    ]);
    // On GLSL, an array of vectors (`vec2[2]`, CE-1538).
    expect(() =>
      compileSlice(engine.box(['Sin', 'Q'] as never), { target: 'glsl' })
    ).not.toThrow();
  });
  test('Sin(2B + B) for a list of 2,000 is small', () => {
    const engine = new ComputeEngine();
    engine.declare('B', 'list<real^2000>');
    const r = js(['Sin', ['Add', ['Multiply', 2, 'B'], 'B']], engine);
    expect(r.code.length).toBeLessThan(400);
    const B = Array.from({ length: 2000 }, (_, i) => i / 100);
    expect((r.run({ B }) as number[])[1999]).toBe(
      Math.sin(B[1999] + 2 * B[1999])
    );
  });
});

describe('IR slice: declines', () => {
  test.each(Object.entries(DECLINES))('%s', (cause, json) => {
    const d = declineOf(() =>
      sliceProgram(ce.box(json as never), { target: 'javascript' })
    );
    expect(d.message).toMatch(cause);
    expect(d.node.length).toBeGreaterThan(0);
  });
  test('a user Sin is the user function, a declared Sin with no value declines', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.declare('Sin', 'function');
    expect(declineOf(() => js(['Sin', 'x'], engine)).message).toMatch(
      /not the library operator/
    );
    engine.assign('Sin', engine.parse('t \\mapsto t + 100'));
    const expr = engine.box(['Sin', 'x'] as never);
    expect(js(['Sin', 'x'], engine).run({ x: 1 })).toBe(101);
    expect(interpret(engine, expr, { x: 1 })).toBe(101);
  });
  test('a shadowed Pi is not the library constant', () => {
    const engine = new ComputeEngine();
    engine.pushScope();
    engine.declare('Pi', 'real');
    expect(declineOf(() => js(['Add', 'Pi', 1], engine)).message).toMatch(
      /not the library constant/
    );
  });
  test('engine settings that change values', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.angularUnit = 'deg';
    expect(js(['Sin', 'x'], engine).run({ x: 30 })).toBeCloseTo(0.5, 12);
    engine.angularUnit = 'rad';
    engine.roundingTies = 'to-even';
    expect(declineOf(() => js(['Round', 'x'], engine)).message).toMatch(
      /roundingTies/
    );
  });
  test('inputs of unsettled type', () => {
    const engine = new ComputeEngine();
    engine.declare('U', 'list<unknown>');
    expect(declineOf(() => js(['At', 'U', 1], engine)).message).toMatch(
      /the input `U`/
    );
    // An undeclared scalar is a real.
    expect(js(['Add', 'zz', 1], engine).run({ zz: 2 })).toBe(3);
  });
});

describe('IR slice: effects', () => {
  // A test row, for these compilations only: `LogBarnesG` as an effectful
  // operation that records its operand.
  const log: number[] = [];
  const TICK: Extension = {
    rows: [
      {
        head: 'LogBarnesG',
        arity: 1,
        signatures: [[['real'], 'real', 'tick']],
        threads: false,
        effect: 'effectful',
        fold: (x: number) => x,
      },
    ],
    spellings: { tick: { text: '_tick($0)', helpers: ['_tick'] } },
    helpers: {
      _tick: 'const _tick = (x) => (globalThis.__sliceTicks.push(x), x);',
    },
  };
  const tick = (json: Json) => js(json, ce, TICK);
  beforeAll(() => {
    (globalThis as { __sliceTicks?: number[] }).__sliceTicks = log;
  });
  beforeEach(() => (log.length = 0));

  test('not merged', () => {
    tick(['List', ['LogBarnesG', 'x'], ['LogBarnesG', 'x']]).run({
      x: 1,
    });
    expect(log).toEqual([1, 1]);
  });
  test('not removed', () => {
    expect(tick(['Block', ['LogBarnesG', 'x'], 7]).run({ x: 2 })).toBe(7);
    expect(log).toEqual([2]);
  });
  test('not reordered', () => {
    tick(['List', ['LogBarnesG', 'x'], ['LogBarnesG', 'y'], ['LogBarnesG', 'x']]).run(
      {
        x: 1,
        y: 2,
      }
    );
    expect(log).toEqual([1, 2, 1]);
  });
  test('not folded, closed or not', () => {
    expect(tick(['Add', ['LogBarnesG', 2], 1]).run({})).toBe(3);
    expect(log).toEqual([2]);
  });
  test('the table is not changed by a compilation', () => {
    expect(OPERATORS.some((r) => r.head === 'LogBarnesG')).toBe(false);
    expect(Object.isFrozen(OPERATORS) && Object.isFrozen(JS.ops)).toBe(true);
  });
  test('a shared node with an effect is evaluated at each occurrence', () => {
    const e = ce.box(['LogBarnesG', 'x'] as never);
    const program = ce.function('Add', [e, e]);
    expect(
      compileSlice(program, { target: 'javascript', extend: TICK }).run({
        x: 3,
      })
    ).toBe(6);
    expect(log).toEqual([3, 3]);
  });
  test('the right operand of Or is evaluated only when needed', () => {
    const r = tick(['Or', 'p', ['Greater', ['LogBarnesG', 'x'], 0]]);
    expect(r.run({ p: true, x: 5 })).toBe(true);
    expect(log).toEqual([]);
    expect(r.run({ p: false, x: 5 })).toBe(true);
    expect(log).toEqual([5]);
  });
});

describe('IR slice: the memo of the lowering', () => {
  test('a tower of shared nodes of depth 40 is linear', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    let e = engine.box('x');
    for (let i = 0; i < 40; i++)
      e = engine.function('Add', [
        engine.function('Sin', [e]),
        engine.function('Cos', [e]),
      ]);
    const start = Date.now();
    const r = compileSlice(e, { target: 'javascript' });
    expect(Date.now() - start).toBeLessThan(HANG_GUARD_MS);
    let v = 0.3;
    for (let i = 0; i < 40; i++) v = Math.sin(v) + Math.cos(v);
    expect(r.run({ x: 0.3 })).toBe(v);
  });
  test('a tower of depth 40 over an If, a Sum and a Block is linear', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    const k = engine.box('k');
    const t = engine.box('t');
    let e = engine.function('If', [
      engine.function('Less', [engine.box('x'), 0]),
      engine.function('Sum', [
        engine.function('Multiply', [k, engine.box('x')]),
        engine.function('Limits', [k, 1, 3]),
      ]),
      engine.function('Block', [
        engine.function('Declare', [t, engine.box('real'), engine.box('x')]),
        engine.function('Assign', [t, engine.function('Add', [t, 1])]),
        t,
      ]),
    ]);
    for (let i = 0; i < 40; i++)
      e = engine.function('Add', [
        engine.function('Sin', [e]),
        engine.function('Cos', [e]),
      ]);
    const start = Date.now();
    const r = compileSlice(e, { target: 'javascript' });
    expect(Date.now() - start).toBeLessThan(HANG_GUARD_MS);
    for (const x of [0.3, -0.5]) {
      let v = x < 0 ? 6 * x : x + 1;
      for (let i = 0; i < 40; i++) v = Math.sin(v) + Math.cos(v);
      expect(r.run({ x })).toBe(v);
    }
  });
  test('a shared node is lowered again after an Assign', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    const t = engine.box('t');
    const A = engine.function('Add', [t, 1]);
    const program = engine.function('Block', [
      engine.function('Declare', [t, engine.box('real'), engine.box('x')]),
      engine.function('Declare', [engine.box('u'), engine.box('real'), A]),
      engine.function('Assign', [t, 5]),
      engine.function('Add', [engine.box('u'), A]),
    ]);
    expect(compileSlice(program, { target: 'javascript' }).run({ x: 1 })).toBe(
      2 + 6
    );
  });
  test('a shared node in both arms, and in two loops', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    const A = engine.function('Sin', [engine.box('x')]);
    const arms = engine.function('If', [
      engine.function('Less', [engine.box('x'), 0]),
      A,
      engine.function('Add', [A, 1]),
    ]);
    expect(compileSlice(arms, { target: 'javascript' }).run({ x: 1 })).toBe(
      Math.sin(1) + 1
    );
    const k = engine.box('k');
    const term = engine.function('Multiply', [k, 2]);
    const sum = () =>
      engine.function('Sum', [term, engine.function('Limits', [k, 1, 3])]);
    const two = engine.function('Add', [sum(), sum()]);
    expect(compileSlice(two, { target: 'javascript' }).run({})).toBe(24);
  });
});

describe('IR slice: an operator is one row', () => {
  test('LogBarnesG: one row and one spelling per printer', () => {
    // The kernel of the interpreter, which the spelling reads.
    (globalThis as { __si?: (x: number) => number }).__si = logBarnesG;
    const rows: Extension['rows'] = [
      {
        head: 'LogBarnesG',
        arity: 1,
        signatures: [[['real'], 'real', 'si']],
        threads: true,
        effect: 'pure',
        fold: logBarnesG,
      },
    ];
    const expr = ce.box(['Add', ['LogBarnesG', 'x'], ['LogBarnesG', 'L']] as never);
    const point = { x: 0.3, L: [1, 2, 0.5] };
    for (const passes of [false, true])
      expect(
        agrees(
          runSlice(expr, point, passes, {
            rows,
            spellings: { si: 'globalThis.__si($0)' },
          }),
          interpret(ce, expr, point)
        )
      ).toBe(true);
    const glsl = { rows, spellings: { si: '_si($0)' } };
    expect(compileSlice(expr, { target: 'glsl', extend: glsl }).code).toMatch(
      /_si\(in\d_x\)/
    );
    expect(GLSL.ops.si).toBeUndefined();
  });
});

describe('IR slice: functions and calls', () => {
  // main(x) = sq(x) + 1, sq(a) = a * a: built by hand (no lowering makes a
  // call yet).
  const program = (recursive: boolean): Program => ({
    types: [
      { lane: 'real', shape: [] },
      { lane: 'real', shape: [] },
      { lane: 'integer', shape: [] },
      { lane: 'real', shape: [] },
      { lane: 'real', shape: [] },
      { lane: 'real', shape: [] },
    ],
    functions: [
      {
        name: 'main',
        paramNames: ['x'],
        lengthOf: [false],
        body: {
          params: [0],
          body: [
            { k: 'call', outs: [1], fn: 'sq', args: [0] },
            { k: 'const', out: 2, value: { lane: 'integer', value: 1 } },
            { k: 'op', out: 3, op: 'add', args: [1, 2] },
          ],
          yields: [3],
        },
        results: [{ lane: 'real', shape: [] }],
      },
      {
        name: 'sq',
        paramNames: ['a'],
        lengthOf: [false],
        body: {
          params: [4],
          body: recursive
            ? [{ k: 'call', outs: [5], fn: 'sq', args: [4] }]
            : [{ k: 'op', out: 5, op: 'mul', args: [4, 4] }],
          yields: [5],
        },
        results: [{ lane: 'real', shape: [] }],
      },
    ],
    entry: 'main',
  });
  test('a call verifies and prints', () => {
    verify(program(false), OPERATORS);
    expect(printJavaScript(program(false), OPERATORS).run({ x: 3 })).toBe(10);
  });
  test('recursion is in the profile of a target', () => {
    verify(program(true), OPERATORS);
    expect(admits(program(true), TARGETS.glsl)?.cause).toMatch(/recursive/);
    expect(admits(program(true), TARGETS.javascript)).toBeUndefined();
  });
});

describe('IR slice: lists of run-time length', () => {
  test('inputs are not changed; a built list is new, an input is itself', () => {
    for (const [json, input] of [
      [['Map', ['Function', ['Multiply', 'z', 2], 'z'], 'D'], false],
      [['Filter', 'D', ['Function', ['Greater', 'z', 0], 'z']], false],
      [['If', 'p', 'D', ['Add', 'D', 1]], true],
      // `D + 0` is `D` in the canonical form.
      [['Add', 'D', 0], true],
    ] as [unknown, boolean][]) {
      const D = [1, -2, 3];
      const r = js(json).run({ D, p: true }) as number[];
      expect(D).toEqual([1, -2, 3]);
      expect(r === D).toBe(input);
    }
  });
  test('At follows the interpreter: from 1, from the end, NaN outside', () => {
    const expr = ce.box(['At', 'D', 'x'] as never);
    for (const x of [1, 3, -1, -3, 0, 4, -4, 1.5])
      for (const passes of [true, false]) {
        const point = { D: [10, 20, 30], x };
        expect([x, runSlice(expr, point, passes)]).toEqual([
          x,
          interpret(ce, expr, point),
        ]);
      }
  });
  test('the empty list: Sum 0, Product 1, Max NaN, Max with a scalar', () => {
    const point = { D: [], x: 2 };
    for (const [json, value] of [
      [['Sum', 'D'], 0],
      [['Product', 'D'], 1],
      [['Max', 'D'], NaN],
      [['Max', 'D', 'x'], 2],
      [['Length', 'D'], 0],
    ] as [unknown, number][]) {
      expect(js(json).run(point)).toBe(value);
      expect(interpret(ce, ce.box(json as never), point)).toBe(value);
    }
  });
  test('a Map over a list of 2,000 is one loop', () => {
    const r = js(['Map', ['Function', ['Sin', 'z'], 'z'], 'D']);
    expect(r.code.length).toBeLessThan(600);
    const D = Array.from({ length: 2000 }, (_, i) => i / 100);
    expect((r.run({ D }) as number[])[1999]).toBe(Math.sin(D[1999]));
  });
  test('GLSL declines a list of run-time length, naming it', () => {
    for (const [json, name] of [
      [['Sum', 'D'], 'the list `D` has a run-time length'],
      // The count of a Range has no GLSL spelling.
      [['Range', 1, 'n'], 'rangecount'],
      [
        ['Filter', 'L', ['Function', ['Less', 'z', 0], 'z']],
        'the region `filter`',
      ],
    ] as [unknown, string][]) {
      const d = declineOf(() =>
        compileSlice(ce.box(json as never), { target: 'glsl' })
      );
      expect(d.message).toMatch(new RegExp(name));
      expect(d.message).toMatch(/on glsl/);
    }
    // A Map of a list of a stated length is written out (batch G18); of a
    // list of run-time length it declines.
    expect(
      compileSlice(
        ce.box(['Map', ['Function', ['Sin', 'z'], 'z'], 'L'] as never),
        { target: 'glsl' }
      ).printed.body.join('\n')
    ).toMatch(/return vec3\(sin\(/);
    expect(
      declineOf(() =>
        compileSlice(
          ce.box(['Map', ['Function', ['Sin', 'z'], 'z'], 'D'] as never),
          { target: 'glsl' }
        )
      ).message
    ).toMatch(/the list `D` has a run-time length/);
  });
});

describe('IR slice: draws', () => {
  // The machine engine: its values of a program with draws are doubles,
  // the bits of the compiled code.
  const machine = makeMachineEngine();
  // prettier-ignore
  const SEEDED: unknown[] = [
    ['WithRandomSeed', 42, ['Random']],
    ['WithRandomSeed', 42, ['List', ['Random'], ['Random'], ['Random']]],
    ['WithRandomSeed', 'n', ['Add', ['Random'], 'x']],
    ['WithRandomSeed', 42, ['Subtract', ['Random'], ['Multiply', 2, ['Random']]]],
    ['WithRandomSeed', 3, ['Sum', ['Multiply', 'k', ['Random']], ['Limits', 'k', 1, 'n']]],
    ['WithRandomSeed', 3, ['Sum', ['Sum', ['Random'], ['Limits', 'j', 1, 'k']], ['Limits', 'k', 1, 4]]],
    ['WithRandomSeed', 5, ['If', ['Less', ['Random'], 0.5], ['Random'], ['Add', ['Random'], 10]]],
    ['WithRandomSeed', 5, ['If', 'p', ['Random'], ['Multiply', ['Random'], ['Random']]]],
    ['WithRandomSeed', 9, ['Sum', ['Map', ['Function', ['Multiply', 'z', ['Random']], 'z'], 'D']]],
    ['WithRandomSeed', 9, ['Max', ['Map', ['Function', ['Add', 'z', ['Random']], 'z'], 'J']]],
    ['WithRandomSeed', 9, ['Sum', ['Filter', 'D', ['Function', ['Less', ['Random'], 0.5], 'z']]]],
    ['WithRandomSeed', 9, ['Add', 'D', ['Random']]],
    ['WithRandomSeed', 1, ['List', ['Random'], ['WithRandomSeed', 2, ['Random']], ['Random']]],
    ['List', ['WithRandomSeed', 1, ['Random']], ['WithRandomSeed', 1, ['Random']]],
    ['WithRandomSeed', 1, ['Add', ['WithRandomSeed', 1, ['Random']], ['Random']]],
    ['WithRandomSeed', 4, ['Block', ['Declare', 't', 'real', ['Random']], ['If', ['Less', 't', 0.5], ['Assign', 't', ['Random']]], ['Add', 't', ['Random']]]],
    ['WithRandomSeed', 6, ['Or', ['Less', 'x', 0], ['Less', ['Random'], 0.5]]],
    // A chain stops at its first false pair: the draw after it is not made.
    ['WithRandomSeed', 7, ['List', ['If', ['LessEqual', 'Pi', -1.25, ['Random']], 1, 2], ['Random']]],
    ['WithRandomSeed', 7, ['List', ['If', ['Less', ['Random'], 0.5, ['Random'], 0.7], 1, 2], ['Random']]],
    ['WithRandomSeed', 6, ['Add', ['g', ['Random']], ['f', ['Random'], ['Random']]]],
  ];
  const POINTS = [
    { x: 0.5, n: 3, p: true, D: [1.5, -2, 3], J: [4, 5, 6, 7] },
    { x: -1, n: 0, p: false, D: [], J: [2] },
  ];
  // The frames of one draw site evaluated once (a nested frame has its
  // own count; a site in an arm of `Or` is evaluated at most once), and a
  // frame of draws over literals, which is its interpreter value (CE-1943).
  const ONE_SITE = new Set([0, 1, 2, 11, 13, 14, 16]);
  test.each(SEEDED.map((p, i) => [JSON.stringify(p), p, i]))(
    '%s: one site gives the interpreter bits, another frame a warning',
    (_, json, i) => {
      const expr = machine.box(json as never);
      for (const point of POINTS) {
        const [on, off] = [true, false].map((passes) =>
          compileSlice(expr, {
            target: 'javascript',
            passes: passes ? undefined : false,
          })
        );
        expect(sameBits(on.run(point), off.run(point))).toBe(true);
        const warned = on.warnings.length > 0;
        expect([i, warned]).toEqual([i, !ONE_SITE.has(i as number)]);
        if (!warned)
          expect(sameBits(on.run(point), interpret(machine, expr, point))).toBe(
            true
          );
      }
    }
  );
  // The shapes whose order the compiler does not reproduce: a warning, the
  // same bits with the passes on and off, and deterministic.
  test.each([
    [
      'a reduce with a drawing initial value',
      () =>
        machine.box([
          'WithRandomSeed',
          1,
          [
            'Reduce',
            ['Map', ['Function', ['Multiply', 'z', ['Random']], 'z'], 'D'],
            'Add',
            ['Random'],
          ],
        ] as never),
    ],
    [
      'a shared drawing Map built twice',
      () => {
        const m = machine.box([
          'Map',
          ['Function', ['Add', 'z', ['Random']], 'z'],
          'D',
        ] as never);
        return machine.function('WithRandomSeed', [
          machine.number(1),
          machine.function('Add', [
            machine.function('Sum', [m]),
            machine.function('Max', [m]),
          ]),
        ]);
      },
    ],
    [
      'a function checked only at its first call',
      () =>
        machine.box([
          'WithRandomSeed',
          1,
          ['Add', ['rnd', 'x'], ['rnd', 2]],
        ] as never),
    ],
    [
      'Max of a drawing list and a drawing scalar',
      () =>
        machine.box([
          'WithRandomSeed',
          1,
          ['Max', ['Map', ['Function', ['Random'], 'z'], 'D'], ['Random']],
        ] as never),
    ],
  ] as [string, () => Expression][])('%s: a warning', (_, make) => {
    const expr = make();
    const [on, off] = [true, false].map((passes) =>
      compileSlice(expr, {
        target: 'javascript',
        passes: passes ? undefined : false,
      })
    );
    expect(on.warnings.map((w) => w.code)).toEqual(['seeded-draw-order']);
    expect(on.warnings[0].message).toMatch(/WithRandomSeed/);
    for (const point of POINTS) {
      expect(sameBits(on.run(point), off.run(point))).toBe(true);
      expect(sameBits(on.run(point), on.run(point))).toBe(true);
    }
  });
  test('a draw outside a frame is live: in [0, 1), and two calls differ', () => {
    const r = js(['Random']);
    const values = Array.from({ length: 20 }, () => r.run({}) as number);
    expect(values.every((v) => v >= 0 && v < 1)).toBe(true);
    expect(new Set(values).size).toBeGreaterThan(1);
  });
  test('a compiled draw reads the frame of the engine it runs in', () => {
    const r = compileSlice(machine.box(['Random'] as never), {
      target: 'javascript',
    });
    const [seedLo, seedHi] = foldSeed(42);
    const frame = { seedLo, seedHi, next: 0 };
    const prev = machine._randomFrame;
    machine._randomFrame = frame;
    let v: unknown;
    try {
      v = r.run({});
    } finally {
      machine._randomFrame = prev;
    }
    expect(v).toBe(
      machine.box(['WithRandomSeed', 42, ['Random']] as never).evaluate().re
    );
    expect(frame.next).toBe(1);
  });
  test('GLSL declines a draw and a frame', () => {
    expect(
      declineOf(() =>
        compileSlice(ce.box(['Random'] as never), { target: 'glsl' })
      ).message
    ).toMatch(/Random on glsl/);
    expect(
      declineOf(() =>
        compileSlice(
          ce.box(['WithRandomSeed', 1, ['Add', 'x', ['Random']]] as never),
          { target: 'glsl' }
        )
      ).message
    ).toMatch(/WithRandomSeed on glsl/);
  });
});

describe('IR slice: user functions', () => {
  test('a function is lowered once, and called', () => {
    const p = sliceProgram(
      ce.box(['Add', ['g', 'x'], ['g', 'y'], ['h2', 'x']] as never),
      {
        target: 'javascript',
        passes: false,
      }
    );
    expect(p.functions.map((f) => f.name.replace(/^u\d+_/, '')).sort()).toEqual(
      ['f', 'g', 'h2', 'main']
    );
  });
  test('recursion on JavaScript, a decline on GLSL', () => {
    expect(js(['fact', 'n']).run({ n: 10 })).toBe(3628800);
    expect(
      declineOf(() =>
        compileSlice(ce.box(['fact', 'n'] as never), { target: 'glsl' })
      ).message
    ).toMatch(/a recursive function .* on glsl/);
  });
  test('a function with no declaration: parameters of the lane of the argument, the result of its body', () => {
    const p = sliceProgram(ce.box(['g', 'x'] as never), {
      target: 'javascript',
    });
    const g = p.functions.find((f) => f.name !== 'main')!;
    expect(p.types[g.body.params[0]].lane).toBe('real');
    expect(g.results[0].lane).toBe('real');
    // An integer keeps its lane (CE-2050).
    const pn = sliceProgram(ce.box(['g', 'n'] as never), {
      target: 'javascript',
    });
    const gn = pn.functions.find((f) => f.name !== 'main')!;
    expect(pn.types[gn.body.params[0]].lane).toBe('integer');
    const f = sliceProgram(ce.box(['f', 'x', 'y'] as never), {
      target: 'javascript',
    });
    expect(f.functions.find((q) => q.name !== 'main')!.results[0].lane).toBe(
      'real'
    );
  });
  test('a named function of a Map is the call of it, a function value is not compiled', () => {
    expect(js(['Map', 'g', 'D']).run({ D: [1, -2.5] })).toEqual([2, -5]);
    expect(
      declineOf(() => js(['Map', ['If', 'p', 'g', 'h2'], 'D'])).message
    ).toMatch(/not a literal/);
  });
});

describe('IR slice: a closed value with a loop is computed by the code', () => {
  test('a closed Sum of 10^12 terms compiles at once', () => {
    const start = Date.now();
    const r = js(['Sum', 'k', ['Limits', 'k', 1, 1e12]]);
    expect(Date.now() - start).toBeLessThan(HANG_GUARD_MS);
    expect(r.code).toMatch(/for \(/);
  });
});

describe('IR slice: bindings before heads', () => {
  test('a user function named List is a call', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.assign('List', engine.parse('t \\mapsto 2t'));
    const expr = engine.box(['List', 'x'] as never);
    expect(js(['List', 'x'], engine).run({ x: 3 })).toBe(6);
    expect(interpret(engine, expr, { x: 3 })).toBe(6);
  });
  test('a user Sin that draws is not folded as pure', () => {
    const engine = new ComputeEngine();
    engine.assign('Sin', engine.box(['Function', ['Random'], 't'] as never));
    const p = sliceProgram(
      engine.box(['Add', ['Sin', 1], ['Sin', 1]] as never),
      {
        target: 'javascript',
      }
    );
    const r = compileSlice(
      engine.box(['Add', ['Sin', 1], ['Sin', 1]] as never),
      {
        target: 'javascript',
      }
    );
    expect(p.functions.length).toBe(2);
    const v = r.run({}) as number;
    expect(v >= 0 && v < 2).toBe(true);
  });
  test('a parameter named Pi is the parameter', () => {
    const engine = new ComputeEngine();
    engine.assign(
      'ppi',
      engine.box(['Function', ['Multiply', 3, 'Pi'], 'Pi'] as never)
    );
    expect(js(['ppi', 2], engine).run({})).toBe(6);
  });
});

describe('IR slice: a result can hold a part of an input (read-only)', () => {
  test.each([
    [['Map', ['Function', 'r', 'r'], 'Q']],
    [['Filter', 'Q', ['Function', 'True', 'r']]],
  ] as unknown[][])('%j', (json) => {
    const Q = [
      [1, 2],
      [3, 4],
    ];
    const r = js(json).run({ Q }) as number[][];
    expect(r).toEqual([
      [1, 2],
      [3, 4],
    ]);
    // A new outer array that holds the rows of the input.
    expect(r).not.toBe(Q);
    expect(r[0]).toBe(Q[0]);
    expect(Q).toEqual([
      [1, 2],
      [3, 4],
    ]);
  });
});

describe('IR slice: real powers', () => {
  // The interpreter's real root of a negative base, through the engine's
  // own function, for a constant, a run-time and a local exponent.
  test('a constant, a run-time and a local exponent', () => {
    const cases: [unknown, Point][] = [
      [['Power', 'x', ['Rational', 2, 3]], { x: -8 }],
      [['Power', 'x', ['Divide', 1, 'n']], { x: -8, n: 3 }],
      [['Power', 'x', 'y'], { x: -8, y: 1 / 3 }],
      [['Power', 'x', 'y'], { x: -8, y: 0.5 }],
      [
        [
          'Block',
          ['Declare', 'p', 'real', ['Rational', 1, 3]],
          ['Power', 'x', ['Multiply', 2, 'p']],
        ],
        { x: -8 },
      ],
      [['Power', ['Abs', 'x'], ['Rational', 2, 3]], { x: -8 }],
    ];
    for (const [json, point] of cases) {
      const expr = ce.box(json as never);
      const expected = interpret(ce, expr, point);
      for (const passes of [true, false])
        expect([
          json,
          passes,
          agrees(runSlice(expr, point, passes), expected),
        ]).toEqual([json, passes, true]);
    }
  });
});

describe('IR slice: lists', () => {
  test('Max and Min of lists: from the identity, NaN when no element at all', () => {
    for (const [json, point] of [
      [['Max', 'D', 'L'], { D: [], L: [1, 5, -2] }],
      [['Min', 'D', 'E'], { D: [], E: [3, -1] }],
      [['Max', 'D', 'E'], { D: [], E: [] }],
      [['Max', 'D', 'E', 'x'], { D: [], E: [], x: 2 }],
      [['Min', 'J'], { J: [4, -5] }],
    ] as [unknown, Point][]) {
      const v = js(json).run(point);
      expect([
        json,
        agrees(v, interpret(ce, ce.box(json as never), point)),
      ]).toEqual([json, true]);
    }
  });
  test('Length and Sum of a Range do not make the list', () => {
    const start = Date.now();
    expect(js(['Length', ['Range', 1, 'n']]).run({ n: 2 ** 40 })).toBe(2 ** 40);
    expect(js(['Sum', ['Range', 1, 'n']]).run({ n: 1e6 })).toBe(500000500000);
    expect(js(['Length', ['Range', 'n', 1, -3]]).run({ n: 10 })).toBe(4);
    expect(js(['Length', ['Range', 'n', 1]]).run({ n: 10 })).toBe(10);
    expect(Date.now() - start).toBeLessThan(HANG_GUARD_MS);
  });
  test('At of a constant index is an element after the fold; out of range NaN', () => {
    expect(js(['At', 'L', 2]).code).toMatch(/_\.L\[1\]/);
    expect(js(['At', 'L', 4]).run({ L: [1, 2, 3] })).toBeNaN();
    expect(
      interpret(ce, ce.box(['At', 'L', 4] as never), { L: [1, 2, 3] })
    ).toBeNaN();
  });
});

describe('IR slice: nothing survives a compilation', () => {
  test('a redefined function is lowered again: its draw is not shared', () => {
    const engine = makeEngine();
    engine.assign(
      'gg',
      engine.box(['Function', ['Multiply', 'a', 2], 'a'] as never)
    );
    const e = engine.box(['gg', 'x'] as never);
    const twice = engine.function('Add', [e, e]);
    const lazy = engine.box([
      'And',
      ['Less', 'x', 0],
      ['Greater', ['gg', 'x'], 0.5],
    ] as never);
    expect(compileSlice(twice, { target: 'javascript' }).run({ x: 1 })).toBe(4);
    engine.assign(
      'gg',
      engine.box(['Function', ['Multiply', 'a', ['Random']], 'a'] as never)
    );
    const e2 = engine.box(['gg', 'x'] as never);
    const p = sliceProgram(engine.function('Add', [e2, e2]), {
      target: 'javascript',
    });
    const calls = JSON.stringify(p.functions[0].body).match(/"call"/g) ?? [];
    expect(calls.length).toBe(2);
    // The draw is in the arm of `And`: not made when `x < 0` is false.
    const code = compileSlice(
      engine.box([
        'And',
        ['Less', 'x', 0],
        ['Greater', ['gg', 'x'], 0.5],
      ] as never),
      { target: 'javascript' }
    ).code;
    expect(code).toMatch(/if \(/);
    void lazy;
  });
});

describe('IR slice: decisions by binding', () => {
  test('a user At and If are calls, not the constructs', () => {
    for (const [head, json, params] of [
      ['At', ['At', 'L', 1], ['a', 'b']],
      ['If', ['If', 'p', 1, 2], ['a', 'b', 'c']],
    ] as [string, unknown, string[]][]) {
      const engine = makeEngine();
      engine.assign(head, engine.box(['Function', 99, ...params] as never));
      const expr = engine.box(json as never);
      let v: unknown;
      try {
        v = compileSlice(expr, { target: 'javascript' }).run({
          L: [1, 2, 3],
          p: true,
        });
      } catch (d) {
        if (!(d instanceof Decline)) throw d;
        v = 'declined';
      }
      // The user At binds the list whole, as the interpreter does.
      const value = 99;
      expect([
        head,
        JSON.stringify(v) === JSON.stringify(value) || v === 'declined',
      ]).toEqual([head, true]);
    }
  });
  test('a library Sin after a user Sin is the library Sin', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    const library = engine.box(['Sin', 'x'] as never);
    engine.assign('Sin', engine.parse('t \\mapsto t + 100'));
    const user = engine.box(['Sin', 'x'] as never);
    const both = engine.function('Add', [user, library]);
    expect(compileSlice(both, { target: 'javascript' }).run({ x: 1 })).toBe(
      101 + Math.sin(1)
    );
  });
  test('a Reduce by a user Add declines', () => {
    const engine = makeEngine();
    engine.assign('Add', engine.box(['Function', 99, 'a', 'b'] as never));
    const expr = engine.box(
      ['Reduce', 'D', 'Add', 0] as never,
      { canonical: false } as never
    );
    expect(() => compileSlice(expr, { target: 'javascript' })).toThrow();
  });
});

describe('IR slice: one effect model', () => {
  test('a tower of depth 40 over a recursive call is linear', () => {
    // Two distinct heads over each level (`Add(e, e)` would make the
    // engine's canonical form compare the two operands, which is
    // exponential in the engine).
    let e = ce.box(['fact', 'n'] as never);
    for (let i = 0; i < 40; i++)
      e = ce.function('Add', [
        ce.function('Sin', [e]),
        ce.function('Cos', [e]),
      ]);
    const start = Date.now();
    const r = compileSlice(e, { target: 'javascript' });
    expect(Date.now() - start).toBeLessThan(HANG_GUARD_MS);
    expect(r.code.length).toBeLessThan(20000);
  });
  test('a frame that calls a pure recursive function has no warning', () => {
    expect(
      js(['WithRandomSeed', 1, ['Add', ['fact', 'n'], ['Random']]]).warnings
    ).toEqual([]);
    expect(
      js(['WithRandomSeed', 1, ['Add', ['rnd', 'x'], ['Random']]]).warnings
        .length
    ).toBe(1);
  });
  test('a dead pure call is removed', () => {
    const p = sliceProgram(ce.box(['Block', ['fact', 'n'], 'x'] as never), {
      target: 'javascript',
    });
    expect(JSON.stringify(p.functions[0].body)).not.toMatch(/"call"/);
  });
});

describe('IR slice: a root function literal', () => {
  test('positional parameters, then the inputs object', () => {
    const cases: [unknown, number[]][] = [
      [
        ['Function', ['Add', ['Multiply', 'a', 2], 'b'], 'a', 'b'],
        [3, 4],
      ],
      [['Function', ['Sin', 'a'], 'a'], [0.5]],
      [['Function', ['Add', 'a', 'x'], 'a'], [2]],
      [
        [
          'Function',
          ['If', ['Less', 'a', 0], ['Negate', 'a'], 'a'],
          ['Typed', 'a', "'integer'"],
        ],
        [-3],
      ],
    ];
    for (const [json, args] of cases) {
      const lit = ce.box(json as never);
      const r = compileSlice(lit, { target: 'javascript' });
      const expected = ce.withValues(
        { x: ce.number(1.5) },
        () =>
          ce
            .function('Apply', [lit, ...args.map((a) => ce.number(a))])
            .evaluate()
            .N().re
      );
      expect([json, r.run(...args, { x: 1.5 })]).toEqual([json, expected]);
      expect(compileSlice(lit, { target: 'glsl' }).code).toMatch(
        /float f\(float in0_a/
      );
    }
  });
  test('a list parameter of run-time length: empty, one element, several', () => {
    // prettier-ignore
    const cases: unknown[] = [
      ['Function', ['Sum', 'L'], ['Typed', 'L', "'list<real>'"]],
      ['Function', ['Max', 'L'], ['Typed', 'L', "'list<real>'"]],
      ['Function', ['Add', ['Length', 'L'], 'a'], ['Typed', 'a', "'real'"], ['Typed', 'L', "'list<integer>'"]],
      ['Function', ['Map', ['Function', ['Multiply', 'z', 'a'], 'z'], 'L'], ['Typed', 'L', "'vector'"], 'a'],
      ['Function', ['Add', ['Sum', 'L'], ['Product', 'M']], ['Typed', 'L', "'list<real>'"], ['Typed', 'M', "'list<integer>'"]],
      ['Function', ['At', 'L', -1], ['Typed', 'L', "'list<real>'"]],
    ];
    const lists = [[], [-2.5], [1.5, -2, 0, 1e300]];
    for (const json of cases) {
      const lit = ce.box(json as never);
      const r = compileSlice(lit, { target: 'javascript' });
      const params = (json as unknown[]).slice(2);
      for (const l of lists) {
        // A list of integers holds the integers of `l`, between -9 and 9.
        const args = params.map((p) => {
          const t = JSON.stringify(p);
          if (!/list|vector/.test(t)) return 0.5;
          return t.includes('integer')
            ? l.map((x) => Math.trunc(Math.max(-9, Math.min(x, 9))))
            : l;
        });
        const boxed = args.map((a) =>
          Array.isArray(a)
            ? ce.function(
                'List',
                a.map((x) => ce.number(x))
              )
            : ce.number(a)
        );
        const expected = interpret(
          ce,
          ce.function('Apply', [lit, ...boxed]),
          {}
        );
        const v = r.run(...args);
        if (!agrees(v, expected))
          throw new Error(
            `${JSON.stringify(json)} at ${JSON.stringify(args)}: ${JSON.stringify(v)}, interpreter ${JSON.stringify(expected)}`
          );
      }
    }
    // The input array is not changed, and a list result is a new array.
    const input = [1, 2];
    const map = compileSlice(ce.box(cases[3] as never), {
      target: 'javascript',
    });
    expect(map.run(input, 3)).toEqual([3, 6]);
    expect(input).toEqual([1, 2]);
  });
  test('GLSL declines a list parameter of run-time length, naming it', () =>
    expect(
      declineOf(() =>
        compileSlice(
          ce.box([
            'Function',
            ['Sum', 'L'],
            ['Typed', 'L', "'list<real>'"],
          ] as never),
          { target: 'glsl' }
        )
      ).cause
    ).toMatch(/the list `L` has a run-time length/));
});

describe('IR slice: runtime', () => {
  test('a loop honours the engine deadline', () => {
    const engine = makeEngine();
    const r = compileSlice(
      engine.box(['Sum', ['Sin', 'k'], ['Limits', 'k', 1, 'n']] as never),
      { target: 'javascript' }
    );
    expect(() => engine.withTimeLimit(20, () => r.run({ n: 1e9 }))).toThrow(
      /Timeout/
    );
  });
  test('a NaN seed is an error that names the seed', () => {
    expect(() =>
      js(['WithRandomSeed', 'x', ['Random']]).run({ x: NaN })
    ).toThrow(/`WithRandomSeed`: expected a finite real number .*got NaN/);
  });
  test('a decline keeps its node and head; a target refusal its head', () => {
    const d = declineOf(() => js(['LogBarnesG', 'x']));
    expect([d.head, d.cause]).toEqual([
      'LogBarnesG',
      'the operator `LogBarnesG` is not supported by the compiler',
    ]);
    const g = declineOf(() =>
      compileSlice(ce.box(['Random'] as never), { target: 'glsl' })
    );
    expect(g.head).toBe('Random');
  });
  test('a closed sub-expression of a head out of the slice is not evaluated', () => {
    expect(declineOf(() => js(['Add', 'x', ['LogBarnesG', 3]])).cause).toMatch(
      /LogBarnesG/
    );
  });
});

describe('IR slice: a local declared out of its type', () => {
  test('the interpreter errors, the compiled code returns the later value', () => {
    // A `real` local declared with a complex value, then overwritten: not
    // in the written contract (README, Limits).
    const json = [
      'Block',
      ['Declare', 't', 'real', ['Sqrt', 'x']],
      ['Assign', 't', 2],
      't',
    ];
    expect(js(json).run({ x: -1 })).toBe(2);
    expect(interpret(ce, ce.box(json as never), { x: -1 })).not.toBe(2);
  });
});

describe('IR slice: the iteration budget', () => {
  const budget = (json: Json, iterationBudget: number) =>
    compileSlice(ce.box(json as never), {
      target: 'javascript',
      iterationBudget,
    });
  /** `s` after `Loop(s := s + j·k)` over `outer`, then over `inner`. */
  const loops = (outer: Json, inner?: Json) => [
    'Block',
    ['Declare', 's', 'integer', 0],
    [
      'Loop',
      ['Assign', 's', ['Add', 's', ['Multiply', 'j', 'k']]],
      ['Element', 'k', outer],
      ...(inner === undefined ? [] : [['Element', 'j', inner]]),
    ],
    's',
  ];
  test('one count of the passes of all the Loops of a call, nested ones included', () => {
    const nested = loops(['Range', 1, 3], ['Range', 1, 3]);
    // 3 passes of the outer loop and 9 of the inner one.
    expect(budget(nested, 12).run({})).toBe(36);
    expect(() => budget(nested, 11).run({})).toThrow(/more than 11/);
    const r = budget(loops(['Range', 1, 'n'], ['Range', 1, 1]), 20);
    expect(r.run({ n: 10 })).toBe(55);
    // Each call starts at 0.
    expect(r.run({ n: 10 })).toBe(55);
    let error: unknown;
    try {
      r.run({ n: 11 });
    } catch (e) {
      error = e;
    }
    expect((error as { cause?: string }).cause).toBe(
      'iteration-limit-exceeded'
    );
  });
  test('a Sum or a Product of more passes than the budget is NaN', () => {
    const r = budget(['Sum', 'k', ['Limits', 'k', 1, 'n']], 10);
    expect(r.run({ n: 10 })).toBe(55);
    expect(r.run({ n: 11 })).toBeNaN();
    // Each loop is capped by its own count: 3 passes, and 3 of each inner.
    const nested = [
      'Sum',
      ['Product', ['Add', 'j', 'k'], ['Limits', 'j', 1, 3]],
      ['Limits', 'k', 1, 3],
    ];
    expect(budget(nested, 3).run({})).toBe(24 + 60 + 120);
    expect(budget(nested, 2).run({})).toBeNaN();
  });
  test('a Loop removed as dead code counts no pass', () => {
    const dead = [
      'Block',
      ['Declare', 's', 'integer', 0],
      [
        'Loop',
        ['Assign', 's', ['Add', 's', 'k']],
        ['Element', 'k', ['Range', 1, 10]],
      ],
      1,
    ];
    expect(budget(dead, 3).run({})).toBe(1);
  });
  test('a build and a reduction of a list count no pass', () => {
    const r = budget(['Map', ['Function', ['Sin', 'z'], 'z'], 'D'], 3);
    expect((r.run({ D: [1, 2, 3, 4] }) as number[]).length).toBe(4);
    expect(budget(['Max', ['Range', 1, 'n']], 3).run({ n: 10 })).toBe(10);
  });
});

describe('IR slice: Loop', () => {
  // `Loop(body, Element(i, L), …)` for its effect on the locals declared
  // outside it, against the interpreter.
  const total = (init: Json, body: Json, ...clauses: Json[]) => [
    'Block',
    ['Declare', 's', { dict: { value: init } }],
    ['Loop', body, ...clauses],
    's',
  ];
  const range = (k: string, ...bounds: Json[]) => [
    'Element',
    k,
    ['Range', ...bounds],
  ];
  const programs: Json[] = [
    total(0, ['Assign', 's', ['Add', 's', 'k']], range('k', 1, 'n')),
    total(0, ['Assign', 's', ['Add', 's', 'k']], range('k', 'n', 1)),
    total(0, ['Assign', 's', ['Add', 's', 'k']], range('k', 1, 9, 2)),
    total(
      0,
      ['Assign', 's', ['Add', 's', ['Multiply', 'i', 'j']]],
      range('i', 1, 'n'),
      range('j', 1, 'i')
    ),
    total(
      0,
      ['Assign', 's', ['Add', ['Multiply', 2, 's'], 'c']],
      ['Element', 'c', 'L']
    ),
    total(
      0,
      ['If', ['Less', 'k', 'x'], ['Assign', 's', ['Add', 's', 'k']]],
      range('k', 1, 'n')
    ),
    total(
      0,
      ['Assign', 's', ['Add', ['Multiply', 's', 's'], 'x']],
      range('k', 1, 3)
    ),
    [
      'Block',
      ['Declare', 'a', { dict: { value: 0 } }],
      ['Declare', 'b', { dict: { value: 1 } }],
      [
        'Loop',
        [
          'Block',
          ['Declare', 't', 'real', 'a'],
          ['Assign', 'a', 'b'],
          ['Assign', 'b', ['Add', 't', 'b']],
        ],
        range('k', 1, 'n'),
      ],
      'a',
    ],
    [
      'Sum',
      [
        'Block',
        ['Declare', 't', { dict: { value: 0 } }],
        ['Loop', ['Assign', 't', ['Add', 't', 'j']], range('j', 1, 'k')],
        't',
      ],
      ['Limits', 'k', 1, 'n'],
    ],
    total(
      0,
      [
        'Loop',
        ['Assign', 's', ['Add', 's', ['Multiply', 'i', 'j']]],
        range('j', 'i', 3),
      ],
      range('i', 1, 'm')
    ),
  ];
  test.each(programs.map((p) => [JSON.stringify(p), p]))('%s', (_, json) => {
    const expr = ce.box(json as never);
    expect(expr.isValid).toBe(true);
    for (const point of points(expr)) {
      const expected = interpret(ce, expr, point);
      for (const passes of [false, true]) {
        const v = runSlice(expr, point, passes);
        if (!agrees(v, expected))
          throw new Error(
            `at ${JSON.stringify(point)} passes=${passes}: ${String(v)}, interpreter ${JSON.stringify(expected)}`
          );
      }
    }
  });
  test('a Break in a value, a Continue in a function literal, a Loop as a value and a write to the index decline', () => {
    for (const [json, cause] of [
      [
        total(
          0,
          ['Assign', 's', ['If', ['Less', 'n', 'k'], ['Break'], 'k']],
          range('k', 1, 9)
        ),
        /a `Break` that is not a statement of a `Loop` body/,
      ],
      [
        total(
          0,
          [
            'Block',
            ['Apply', ['Function', ['Block', ['Continue'], 'j'], 'j'], 'k'],
            ['Assign', 's', 'k'],
          ],
          range('k', 1, 9)
        ),
        /a `Break` or a `Continue` in a function literal in a `Loop`/,
      ],
      [['Loop', ['Add', 'x', 'k'], range('k', 1, 3)], /value of a `Loop`/],
      [total(0, ['Assign', 'k', 2], range('k', 1, 3)), /not a local/],
    ] as [Json, RegExp][])
      expect(declineOf(() => js(json)).message).toMatch(cause);
  });
});

describe('IR slice: integrals', () => {
  // The engine's machine quadrature (`_SYS.integrate`); its stated tolerance
  // is 1e-10 relative, and these smooth integrands meet the oracle's 1e-12.
  const programs: Json[] = [
    [
      'Integrate',
      ['Function', ['Multiply', 'x', 't'], 't'],
      ['Limits', 't', 0, 1],
    ],
    ['Integrate', ['Sin', 't'], ['Limits', 't', 0, 'x']],
    [
      'Integrate',
      ['Function', ['Exp', ['Negate', 't']], 't'],
      ['Limits', 't', 0, 'PositiveInfinity'],
    ],
    [
      'Integrate',
      ['Function', ['Sqrt', ['Add', 1, ['Power', 't', 2]]], 't'],
      ['Limits', 't', 0, 'x'],
    ],
    [
      'NIntegrate',
      ['Function', ['Exp', ['Negate', ['Power', 't', 2]]], 't'],
      0,
      'x',
    ],
    [
      'Integrate',
      ['Function', ['Divide', 1, ['Add', 1, ['Power', 't', 2]]], 't'],
      ['Limits', 't', 'x', 'y'],
    ],
    [
      'Integrate',
      ['Function', ['Multiply', 'x', 'y'], 'x'],
      ['Limits', 'Nothing', 0, 1],
    ],
  ];
  test.each(programs.map((p) => [JSON.stringify(p), p]))('%s', (_, json) => {
    const expr = ce.box(json as never);
    for (const point of points(expr)) {
      const expected = interpret(ce, expr, point);
      for (const passes of [false, true]) {
        const v = runSlice(expr, point, passes);
        if (!agrees(v, expected))
          throw new Error(
            `at ${JSON.stringify(point)} passes=${passes}: ${String(v)}, interpreter ${JSON.stringify(expected)}`
          );
      }
    }
  });
  test('an integrand with a draw, two variables, and GLSL with no closed form decline', () => {
    for (const [json, cause] of [
      [
        [
          'Integrate',
          ['Function', ['Multiply', 't', ['Random']], 't'],
          ['Limits', 't', 0, 1],
        ],
        /an effect/,
      ],
      [
        [
          'Integrate',
          ['Function', ['Multiply', 's', 't'], 's', 't'],
          ['Limits', 's', 0, 1],
          ['Limits', 't', 0, 1],
        ],
        /one variable/,
      ],
    ] as [Json, RegExp][])
      expect(declineOf(() => js(json)).message).toMatch(cause);
    // GLSL has no quadrature: an integral is its closed form or declines
    // (CE-1467).
    const sine = ce.box([
      'Integrate',
      ['Exp', ['Sin', 't']],
      ['Limits', 't', 0, 'x'],
    ] as never);
    expect(() => compileSlice(sine, { target: 'glsl' })).toThrow(/integrate/);
  });
});

describe('IR slice: the fixes of the review of 2026-11-12', () => {
  test('a guarded recursive call is not evaluated before its guard', () => {
    // `ev` and `od` call each other: at n = 1e6 the call overflows the
    // stack, so it must not run when `n < 20` is false.
    const r = js(['And', ['Less', 'n', 20], ['Greater', ['ev', 'n'], 0]]);
    expect(r.run({ n: 1000000 })).toBe(false);
    expect(r.run({ n: 4 })).toBe(true);
  });
  test('a call bound to the library in a user function of the same name is the library call', () => {
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    engine.declare('Sin', 'function');
    engine.assign(
      'Sin',
      engine.box([
        'Function',
        ['Multiply', 2, ['Apply', ['Module', 'Sin'], 't']],
        't',
      ] as never)
    );
    const r = js(['Sin', 'x'], engine);
    expect(r.run({ x: 2 })).toBeCloseTo(2 * Math.sin(2), 14);
  });
  test('the effect trace tells apart two draws of one region', () => {
    const p = sliceProgram(
      makeMachineEngine().box(['List', ['Random'], ['Random']] as never),
      { target: 'javascript' }
    );
    const trace = effectTrace(p, OPERATORS, new Map());
    expect(trace.length).toBe(2);
    expect(sameTrace(trace, [trace[1], trace[0]])).toBe(false);
  });
  test('the tables are frozen deeply', () => {
    expect(() =>
      (REDUCTIONS as Map<string, never>).set('Mean', {} as never)
    ).toThrow();
    expect(() => (CONSTANTS as Map<string, number>).set('Pi', 3)).toThrow();
    expect(Object.isFrozen(REDUCTIONS.get('Sum'))).toBe(true);
    expect(Object.isFrozen(TARGETS.javascript.lanes)).toBe(true);
    expect(Object.isFrozen(ALL_PASSES)).toBe(true);
    expect(Object.isFrozen(OPERATORS[0].signatures)).toBe(true);
    // A child of a container that was frozen before.
    expect(Object.isFrozen(JS.ops.round)).toBe(true);
  });
  test('a closed tower of shared nodes of depth 40 is not evaluated on every path', () => {
    // `N()` walks every path of a shared node: the walk evaluates only a
    // closed node of at most 100,000 nodes counted on every path.
    let e: Expression = ce.box(['Add', 2, ['Sqrt', 3]] as never);
    for (let k = 0; k < 40; k++) e = ce._fn('Add', [e, e]);
    const shared = compileSlice(e, { target: 'javascript' });
    expect(shared.run({}) as number).toBeCloseTo(
      2 ** 40 * (2 + Math.sqrt(3)),
      0
    );
  });
  test('a refusal of the target names the node of the region', () => {
    const d = declineOf(() =>
      // (A frame of a number seed and one draw is a literal.)
      sliceProgram(
        ce.box(['WithRandomSeed', 1, ['Add', 'x', ['Random']]] as never),
        {
          target: 'glsl',
        }
      )
    );
    expect([d.node, d.head]).toEqual([
      'WithRandomSeed(1, Add(x, Random()))',
      'WithRandomSeed',
    ]);
  });
});

describe('the checks of the passes', () => {
  // Off by default in the library; `test/jest-config.ts` turns them on.
  test('are on under Jest', () => expect(passChecksOn()).toBe(true));
  test('setPassChecks() returns the previous state', () => {
    expect(setPassChecks(false)).toBe(true);
    expect(passChecksOn()).toBe(false);
    expect(setPassChecks(true)).toBe(false);
    expect(passChecksOn()).toBe(true);
  });
});

describe('IR slice: a carried field length (malformed IR)', () => {
  // main(r, g) = (Length(r.geom), the record {geom: g}): `r` of the record
  // type `{geom: list<real^*>}`, whose field length is carried
  // (`FieldLength` of `ir.ts`); `g` a list of 3 reals; `v6` the integer
  // 3.
  const record = (shape: unknown[] = ['carried'], mark?: number) =>
    ({
      lane: 'record',
      shape: [],
      names: ['geom'],
      fields: [{ lane: 'real', shape }],
      ...(mark === undefined ? {} : { marks: [mark] }),
    }) as never;
  const program = (change: {
    read?: unknown;
    lengthOf?: number;
    made?: unknown[];
    field?: unknown[];
    mark?: number;
  }): Program => ({
    types: [
      record(change.field, change.mark),
      { lane: 'integer', shape: [] },
      { lane: 'integer', shape: [] },
      (change.read ?? { lane: 'real', shape: [{ v: 2 }] }) as never,
      { lane: 'real', shape: (change.made ?? [3]) as never },
      record(change.field),
      { lane: 'integer', shape: [] },
    ],
    functions: [
      {
        name: 'main',
        paramNames: ['r', 'g'],
        lengthOf: [false, false],
        body: {
          params: [0, 4],
          body: [
            { k: 'const', out: 1, value: { lane: 'integer', value: 0 } },
            { k: 'const', out: 6, value: { lane: 'integer', value: 3 } },
            {
              k: 'op',
              out: 2,
              op: 'field.len',
              args: [0, change.lengthOf ?? 1],
            },
            { k: 'op', out: 3, op: 'field', args: [0, 1] },
            { k: 'list', out: 5, args: [4] },
          ],
          yields: [2, 5],
        },
        results: [{ lane: 'integer', shape: [] }, record(change.field)],
      },
    ],
    entry: 'main',
  });

  test('a read typed with the length of its field.len verifies', () => {
    verify(program({}), OPERATORS);
  });

  test('a read of a carried field typed with another length fails', () => {
    // `v6` is an integer, not the field.len of `r`, and `3` no length
    // value.
    expect(() =>
      verify(program({ read: { lane: 'real', shape: [{ v: 6 }] } }), OPERATORS)
    ).toThrow(/a carried length that is not the field.len of v0/);
    expect(() =>
      verify(program({ read: { lane: 'real', shape: [3] } }), OPERATORS)
    ).toThrow(/a carried length that is not the field.len of v0/);
  });

  test('a field.len of a field of a static length is that length', () => {
    // A pass can put a record of a static field length where a carried one
    // was read (a call inlined with a decided `if`).
    verify(program({ field: [3] }), OPERATORS);
    verify(
      program({ field: [3], read: { lane: 'real', shape: [3] } }),
      OPERATORS
    );
  });

  test('a field.len of a field that is not a list fails', () => {
    expect(() =>
      verify(
        program({
          field: [],
          read: { lane: 'real', shape: [] },
          made: [],
        }),
        OPERATORS
      )
    ).toThrow(/field.len v2: a field that is not a list/);
    // The index `v6` is 3: no field.
    expect(() => verify(program({ lengthOf: 6 }), OPERATORS)).toThrow(
      /field.len v2: not a field of a record/
    );
  });

  test('a record takes a field of any first length, of the inner lengths of its type', () => {
    expect(() =>
      verify(
        program({
          field: ['carried', 2],
          read: { lane: 'real', shape: [{ v: 2 }, 2] },
          made: [3, 3],
        }),
        OPERATORS
      )
    ).toThrow(/record v5: v4 is list<list<real\^3>\^3>/);
  });

  test('a carried length is only the first axis of a field', () => {
    expect(() =>
      verify(
        program({
          field: [2, 'carried'],
          read: { lane: 'real', shape: [2, 3] },
          made: [2, 3],
        }),
        OPERATORS
      )
    ).toThrow(/the fields of/);
  });

  test('a tuple axis is not carried', () => {
    expect(() => verify(program({ mark: 0 }), OPERATORS)).toThrow(
      /the fields of/
    );
  });
});
