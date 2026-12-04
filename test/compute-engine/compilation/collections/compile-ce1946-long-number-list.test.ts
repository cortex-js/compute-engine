/**
 * CE-1946: a `List` of at least 128 number literals is one `numbers`
 * instruction of the IR, not one constant per element
 * (`compilation/ir/README.md`, "Lists"). Its compiled code and values are
 * those of the list of constants: the element read at a run-time index, an
 * element-wise operation, a reduction, the integer lane of a list of safe
 * integers, and two lists of the same numbers, which are one value.
 * Tycho's witness: `T[⌊99x⌋ + 99⌊99y⌋] − 3` of a list `T` of 9,801 numbers.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
ce.declare('x', 'real');
ce.declare('y', 'real');
ce.declare('n', 'integer');

const reals = (count: number) =>
  Array.from(
    { length: count },
    (_, i) => 8 + 5 * Math.sin(i / 7) + Math.cos(i) / 1000
  );
const integers = (count: number) =>
  Array.from({ length: count }, (_, i) => i - 50);

function compiled(expr: unknown, options: Record<string, unknown> = {}) {
  const result = compile(ce.box(expr as never), {
    to: 'javascript',
    ...options,
  });
  expect(result.success).toBe(true);
  return result;
}

describe('CE-1946: a long list of number literals', () => {
  test('the witness: an element read at a run-time index', () => {
    const T = reals(9801);
    const expr = [
      'Add',
      [
        'At',
        ['List', ...T],
        [
          'Add',
          ['Floor', ['Multiply', 99, 'x']],
          ['Multiply', 99, ['Floor', ['Multiply', 99, 'y']]],
        ],
      ],
      -3,
    ];
    const js = compiled(expr);
    for (const [x, y] of [
      [0.1, 0.2],
      [0.5, 0.5],
      [0.99, 0.01],
    ]) {
      // `At` reads from 1.
      const k = Math.floor(99 * x) + 99 * Math.floor(99 * y);
      expect(js.run!({ x, y })).toBe(T[k - 1] - 3);
    }
    // Out of range: NaN, as the interpreter's `At`.
    expect(js.run!({ x: 0, y: 0 })).toBeNaN();

    const glsl = compile(ce.box(expr as never), { to: 'glsl' });
    expect(glsl.success).toBe(true);
    expect(glsl.code).toContain('float[9801](8.001, 8.712399, ');
  });

  test('a list of safe integers is on the integer lane', () => {
    const L = integers(200);
    const js = compiled(['At', ['List', ...L], 'n']);
    expect(js.run!({ n: 7 })).toBe(L[6]);
    expect(js.run!({ n: -1 })).toBe(L[199]);
    const glsl = compile(ce.box(['At', ['List', ...L], 'n'] as never), {
      to: 'glsl',
    });
    expect(glsl.success).toBe(true);
    // The integers of a real list (GLSL has no integer `At`) as written.
    expect(glsl.code).toContain('[200]((-50.0), (-49.0), ');
  });

  test('integers and reals together', () => {
    const L = [...integers(150), 0, 0.5, 1e300, -2.5];
    const js = compiled(['At', ['List', ...L], 'n']);
    expect(js.run!({ n: 151 })).toBe(0);
    expect(js.run!({ n: 152 })).toBe(0.5);
    expect(js.run!({ n: 153 })).toBe(1e300);
    expect(js.run!({ n: 1 })).toBe(-50);
  });

  test('element-wise operations and reductions', () => {
    const L = reals(300);
    const sum = L.reduce((a, b) => a + b, 0);
    const js = compiled([
      'Add',
      ['Sum', ['Multiply', ['List', ...L], 'x']],
      ['Max', ['List', ...L]],
      ['Length', ['List', ...L]],
    ]);
    expect(js.run!({ x: 2 })).toBeCloseTo(2 * sum + Math.max(...L) + 300, 9);
    const add = compiled(['Add', ['List', ...L], 'x']);
    expect(add.run!({ x: 1 })).toEqual(L.map((v) => v + 1));
  });

  test('two lists of the same numbers are one value', () => {
    const L = reals(200);
    const expr = [
      'Add',
      ['At', ['List', ...L], 'n'],
      ['At', ['List', ...L], ['Add', 'n', 1]],
    ];
    expect(compiled(expr).run!({ n: 3 })).toBe(L[2] + L[3]);
    const glsl = compile(ce.box(expr as never), { to: 'glsl' });
    expect(glsl.success).toBe(true);
    expect(glsl.code!.split('float[200](').length - 1).toBe(1);

    // A list that differs in its last number is another value.
    const M = [...L.slice(0, 199), 0];
    const N = [...L.slice(0, 199), 1e-300];
    const two = [
      'Add',
      ['At', ['List', ...M], 'n'],
      ['At', ['List', ...N], 'n'],
    ];
    expect(compiled(two).run!({ n: 200 })).toBe(1e-300);
    const glslTwo = compile(ce.box(two as never), { to: 'glsl' });
    expect(glslTwo.success).toBe(true);
    expect(glslTwo.code!.split('float[200](').length - 1).toBe(2);
  });

  test('the bigint and interval modes lower each number', () => {
    const L = integers(200);
    const big = compiled(['At', ['List', ...L], 'n'], { mode: 'bigint' });
    expect(big.run!({ n: 7n } as never)).toBe(BigInt(L[6]));
    const interval = compile(ce.box(['At', ['List', ...L], 'n'] as never), {
      to: 'interval-js',
    });
    expect(interval.success).toBe(true);
  });

  test('the bigint mode: two lists of integers of one double are two lists', () => {
    // 2^60 + k and 2^60 + k + 1 are one double each.
    const big = (shift: number) =>
      Array.from({ length: 130 }, (_, k) => ({
        num: String(2n ** 60n + BigInt(k + shift)),
      }));
    const js = compiled(
      [
        'Subtract',
        ['At', ['List', ...big(1)], 'n'],
        ['At', ['List', ...big(0)], 'n'],
      ],
      { mode: 'bigint' }
    );
    expect(js.run!({ n: 5n } as never)).toBe(1n);
  });

  test('a closed node reads the exact numbers of its list', () => {
    // 99999999999999999999/10^20 and 1 are one double, but the floor of the
    // first is 0.
    const rest = reals(130);
    const A = [
      [
        'Rational',
        { num: '99999999999999999999' },
        { num: '1' + '0'.repeat(20) },
      ],
      ...rest,
    ];
    const B = [1, ...rest];
    const js = compiled([
      'List',
      ['Floor', ['At', ['List', ...A], 1]],
      ['Floor', ['At', ['List', ...B], 1]],
      'x',
    ]);
    expect(js.run!({ x: 2 })).toEqual([0, 1, 2]);
  });

  test('a list local of known elements (CE-1925) reads the numbers', () => {
    const nums = Array.from({ length: 130 }, (_, i) => i + 0.5).join(', ');
    const epsil = new ComputeEngine();
    executeEpsil(
      epsil,
      `
      function f1(t: real) {
        let xs = [${nums}]
        xs = [...xs, t]
        xs[131] + xs[3]
      }
      function f2(t: real) {
        let xs = []
        xs = [...xs, ${nums}]
        xs = [...xs, t]
        xs[131] + length(xs)
      }`
    );
    for (const [name, value] of [
      ['f1', 4.5],
      ['f2', 133],
    ] as const) {
      const f = executeEpsil(epsil, `(t: real) => ${name}(t)`).value!;
      expect(epsil.function('Apply', [f, epsil.number(2)]).evaluate().re).toBe(
        value
      );
      const r = compile(
        f as never,
        {
          to: 'javascript',
          fallback: false,
        } as never
      ) as { success: boolean; run: (t: number) => number };
      expect(r.success).toBe(true);
      expect(r.run(2)).toBe(value);
    }
  });
});
