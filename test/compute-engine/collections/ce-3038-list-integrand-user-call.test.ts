/**
 * CE-3038: on JavaScript, an integral whose list integrand calls a user
 * function that the interpreter maps over a list argument (a parameter
 * declared `broadcastable<T>`) compiles to one quadrature per element of
 * the list, as for a row of the library that threads (CE-1910). The
 * variable of the integral is a real number, also when the engine types it
 * `broadcastable<number>` from its use as an argument.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';

type Json = MathJsonExpression;

/** The helpers of the witness (Tycho, corpus state `2agcgxq87y`): `c`
 *  integrates `n` over `x`, under a restriction on `y`. */
function helpers(ce: ComputeEngine) {
  ce.declare(
    'd',
    '(x: broadcastable<number>, r: broadcastable<number>) -> nan | real<0..> | signed_infinity'
  );
  ce.declare(
    'n',
    '(x: broadcastable<number>, r: broadcastable<number>, e_ps: broadcastable<number>) -> number'
  );
  ce.declare(
    'c',
    '(y: broadcastable<number>, D: broadcastable<nan | real | signed_infinity>, e_ps: broadcastable<number>) -> number'
  );
  ce.assign(
    'd',
    ce.box([
      'Function',
      [
        'Block',
        [
          'ElementMax',
          0,
          ['Add', ['Sqrt', ['Add', ['Power', 'r', 2], ['Power', 'x', 2]]], -1],
        ],
      ],
      'x',
      'r',
    ])
  );
  ce.assign(
    'n',
    ce.box([
      'Function',
      [
        'Block',
        [
          'Multiply',
          ['Divide', 1, ['ElementMax', 'e_ps', ['d', 'x', 'r']]],
          [
            'Which',
            ['LessEqual', 'r', 1],
            [
              'Which',
              [
                'Less',
                'x',
                ['Negate', ['Sqrt', ['Add', ['Negate', ['Power', 'r', 2]], 1]]],
              ],
              1,
              'True',
              0,
            ],
            'True',
            1,
          ],
        ],
      ],
      'x',
      'r',
      'e_ps',
    ])
  );
  ce.assign(
    'c',
    ce.box([
      'Function',
      [
        'Block',
        [
          'If',
          ['LessEqual', 0, 'y', 5],
          [
            'Integrate',
            ['Function', ['Block', ['n', 'x', 'y', 'e_ps']], 'x'],
            ['Limits', 'x', ['Negate', 'D'], 'D'],
          ],
        ],
      ],
      'y',
      'D',
      'e_ps',
    ])
  );
  ce.declare('L', 'real | signed_infinity | nan');
  ce.declare('E', 'list<nan | real | signed_infinity>');
}

/** `g(t, e) = t + e²` and `s(t, e) = t·e + Sum(E)`, mapped over `e`;
 *  `h(t, e)` takes `e` whole; `u(a, b)`, of no stated type, reads `b` in
 *  a branch only. */
function small(ce: ComputeEngine) {
  const broadcast =
    '(t: broadcastable<number>, e: broadcastable<number>) -> number';
  ce.declare('g', broadcast);
  ce.assign(
    'g',
    ce.box(['Function', ['Add', 't', ['Power', 'e', 2]], 't', 'e'])
  );
  ce.declare('s', broadcast);
  ce.assign(
    's',
    ce.box([
      'Function',
      ['Add', ['Multiply', 't', 'e'], ['Sum', 'E']],
      't',
      'e',
    ])
  );
  ce.declare('h', '(t: real, e: list<real>) -> list<real>');
  ce.assign('h', ce.box(['Function', ['Multiply', 't', 'e'], 't', 'e']));
  ce.assign(
    'u',
    ce.box(['Function', ['If', ['Greater', 'a', 0], 'b', 0], 'a', 'b'])
  );
  ce.declare('E', 'list<real>');
  ce.declare('F', 'list<real>');
}

const integral = (body: Json, lo: number, hi: number): Json => [
  'Integrate',
  ['Function', ['Block', body], 'y'],
  ['Limits', 'y', lo, hi],
];

function run(
  declare: (ce: ComputeEngine) => void,
  expr: Json,
  values: Record<string, number | number[]>,
  inputs?: Record<string, string>
) {
  const ce = new ComputeEngine();
  declare(ce);
  const r = compile(ce.box(expr), {
    to: 'javascript',
    mode: 'strict',
    ...(inputs ? { inputs } : {}),
  });
  if (!r.success) return { r };
  const got = r.run!(values as never) as number[];
  for (const [k, v] of Object.entries(values))
    ce.assign(k, Array.isArray(v) ? ce.box(['List', ...v]) : v);
  const value = ce.box(expr).N();
  const want = value.ops!.map((x) => x.re);
  return { r, got, want };
}

describe('CE-3038: a list integrand that calls a user function', () => {
  test.each([
    [0, 1],
    [0.8, 1],
    [1, 1.2],
    [1, 2],
  ])('the witness on [%d, %d]', (lo, hi) => {
    const { r, got, want } = run(
      helpers,
      integral(['Multiply', 'y', ['c', 'y', 'L', 'E']], lo, hi),
      { E: [0.001, 0.1], L: 10 },
      { E: 'list<nan | real | signed_infinity>' }
    );
    expect(r.success).toBe(true);
    expect(r.code).toMatch(/u\d+_c\([^,]+, _\.L, v\d+\)/);
    expect(got).toHaveLength(2);
    got!.forEach((x, k) => expect(x).toBeCloseTo(want![k], 6));
  });

  test('an empty list', () => {
    const ce = new ComputeEngine();
    helpers(ce);
    const r = compile(
      ce.box(integral(['Multiply', 'y', ['c', 'y', 'L', 'E']], 0, 1)),
      { to: 'javascript', inputs: { E: 'list<nan | real | signed_infinity>' } }
    );
    expect(r.success).toBe(true);
    expect(r.run!({ E: [], L: 10 } as never)).toEqual([]);
  });

  test('a list argument that reads the variable element by element', () => {
    const { r, got, want } = run(
      small,
      integral(['g', 'y', ['Multiply', 'y', 'E']], 0, 1),
      { E: [1, 2, 3] }
    );
    expect(r.success).toBe(true);
    expect(got).toHaveLength(3);
    got!.forEach((x, k) => expect(x).toBeCloseTo(want![k], 10));
    // ∫₀¹ y + y²e² dy = 1/2 + e²/3
    expect(got![1]).toBeCloseTo(0.5 + 4 / 3, 10);
  });

  test.each<[string, Json, number[]]>([
    // ∫₀¹ y + e² dy = 1/2 + e²
    ['a list argument', ['g', 'y', 'E'], [1.5, 4.5, 9.5]],
    // ∫₀¹ y² + y·e² dy = 1/3 + e²/2
    [
      'a call in a product',
      ['Multiply', 'y', ['g', 'y', 'E']],
      [5 / 6, 7 / 3, 29 / 6],
    ],
    // ∫₀¹ y·e + 6 dy = e/2 + 6, the body reads `E` whole
    ['a body that reads the list whole', ['s', 'y', 'E'], [6.5, 7, 7.5]],
  ])('%s, as the interpreter', (_, body, exact) => {
    const { r, got, want } = run(small, integral(body, 0, 1), {
      E: [1, 2, 3],
    });
    expect(r.success).toBe(true);
    got!.forEach((x, k) => expect(x).toBeCloseTo(want![k], 10));
    got!.forEach((x, k) => expect(x).toBeCloseTo(exact[k], 10));
  });

  test('a list read in a branch only, at a parameter of no stated type, declines', () => {
    // The interpreter compares the lengths of `yE` and `F` only where an
    // element takes the branch: with `E = [-1, -2, -3]` and `F = [7, 8]`
    // its value is `[0, 0, 0]`.
    const { r } = run(
      small,
      integral(['u', ['Multiply', 'y', 'E'], 'F'], 0, 1),
      { E: [-1, -2, -3], F: [7, 8] }
    );
    expect(r.success).toBe(false);
  });

  test('a parameter that takes the list whole declines', () => {
    const { r } = run(small, integral(['h', 'y', 'E'], 0, 1), { E: [1, 2] });
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/not element by element/);
  });

  test('a list argument that is not element by element in the variable declines', () => {
    const { r } = run(
      small,
      integral(['g', 'y', ['Reverse', ['Multiply', 'y', 'E']]], 0, 1),
      { E: [1, 2] }
    );
    expect(r.success).toBe(false);
    expect(r.error).toMatch(/not element by element/);
  });
});
