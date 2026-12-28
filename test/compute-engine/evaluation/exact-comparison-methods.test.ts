import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { eqWithinTolerance } from '../../../src/compute-engine/boxed-expression/compare';

// Two EXACT numbers (integers, rationals, rationals times the square root of
// an integer, and pure expressions that evaluate to them) are compared
// exactly, with no tolerance, by the methods `isEqual()`, `isLess()`,
// `isLessEqual()`, `isGreater()`, `isGreaterEqual()` and
// `isIdenticallyEqual()`, as they are by the operators `Equal`, `Less`…
// The engine tolerance applies only when a float is involved. `is()` keeps
// its tolerance, and `isSame()` stays structural. (User decision
// 2026-09-30.)

const ce = new ComputeEngine();

const BIG_SQRT2: MathJsonExpression = [
  'Divide',
  { num: '1414213562373095048801689' },
  ['Power', 10, 24],
];

// [a, b, order of a and b]
const EXACT_PAIRS: [string, MathJsonExpression, MathJsonExpression, number][] =
  [
    [
      '1/3 vs 3333333333333/10^13',
      ['Rational', 1, 3],
      ['Rational', 3333333333333, 10000000000000],
      1,
    ],
    [
      '1/2 - 10^-30 vs 1/2',
      ['Subtract', ['Rational', 1, 2], ['Power', 10, -30]],
      ['Rational', 1, 2],
      -1,
    ],
    ['sqrt(2) vs its 24-digit decimal', ['Sqrt', 2], BIG_SQRT2, -1],
    // An exact constant that is not an exact number is ordered at a raised
    // precision. `π − 314159265358979323846264338327950288/10³⁵` is
    // `4.2·10⁻³⁶` and `π − 314159265358979323846264338327950289/10³⁵` is
    // `−5.8·10⁻³⁶` (Mathematica: `N[Pi - …/10^35, 5]`).
    [
      'pi vs a 36-digit rational below it',
      'Pi',
      ['Rational', '314159265358979323846264338327950288', '1e35'],
      1,
    ],
    [
      'pi vs a 36-digit rational above it',
      'Pi',
      ['Rational', '314159265358979323846264338327950289', '1e35'],
      -1,
    ],
  ];

describe('EXACT COMPARISON METHODS', () => {
  for (const [label, x, y, order] of EXACT_PAIRS) {
    test(`methods agree with the operators: ${label}`, () => {
      const a = ce.box(x);
      const b = ce.box(y);
      expect(a.isEqual(b)).toBe(false);
      expect(a.isIdenticallyEqual(b)).toBe(false);
      expect(a.isLess(b)).toBe(order < 0);
      expect(a.isLessEqual(b)).toBe(order < 0);
      expect(a.isGreater(b)).toBe(order > 0);
      expect(a.isGreaterEqual(b)).toBe(order > 0);
      // The reversed operand order gives the opposite relation
      expect(b.isEqual(a)).toBe(false);
      expect(b.isLess(a)).toBe(order > 0);
      expect(b.isGreater(a)).toBe(order < 0);

      const op = (name: string) => ce.box([name, x, y]).evaluate().symbol;
      expect(op('Equal')).toBe(a.isEqual(b) ? 'True' : 'False');
      expect(op('Less')).toBe(a.isLess(b) ? 'True' : 'False');
      expect(op('Greater')).toBe(a.isGreater(b) ? 'True' : 'False');
      expect(op('LessEqual')).toBe(a.isLessEqual(b) ? 'True' : 'False');
      expect(op('GreaterEqual')).toBe(a.isGreaterEqual(b) ? 'True' : 'False');
    });
  }

  test('is() keeps the tolerance, isSame() stays structural', () => {
    for (const [, x, y] of EXACT_PAIRS) {
      expect(ce.box(x).is(ce.box(y))).toBe(true);
      expect(ce.box(x).isSame(ce.box(y))).toBe(false);
    }
  });

  test('two equal exact numbers are equal', () => {
    const a = ce.box(['Rational', 1, 2]);
    expect(a.isEqual(ce.box(['Divide', 2, 4]))).toBe(true);
    expect(a.isLessEqual(ce.box(['Rational', 1, 2]))).toBe(true);
    expect(a.isLess(ce.box(['Rational', 1, 2]))).toBe(false);
    expect(
      ce.box(['Sqrt', 8]).isEqual(ce.box(['Multiply', 2, ['Sqrt', 2]]))
    ).toBe(true);
    expect(ce.box(['Add', 2, 3]).isEqual(5)).toBe(true);
  });

  // The engine reads `2 ** 60` as the decimal of its shortest digits,
  // `1152921504606847000`, which is above 2^60.
  test('2^60 is less than the JavaScript number 2 ** 60 (CE-3981)', () => {
    const ce = new ComputeEngine();
    const x = ce.number(2n ** 60n);
    expect([
      x.isLess(2 ** 60),
      x.isEqual(2 ** 60),
      x.isGreater(2 ** 60),
    ]).toEqual([true, false, false]);
    expect([
      x.isLess(ce.number(2 ** 60)),
      x.isEqual(ce.number(2 ** 60)),
    ]).toEqual([true, false]);
  });

  test.each(['machine', 16, 17, 21, 60] as const)(
    'an integer beyond 2^53 as a JavaScript number compares as its literal, at precision %s (CE-3981)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      ce.assign('w', ce.number(2n ** 60n));
      const relations = (x: Expression, y: number | Expression) => [
        x.isLess(y),
        x.isEqual(y),
        x.isGreater(y),
      ];
      for (const v of [2 ** 53, 2 ** 60, -(2 ** 60), 2 ** 70, 1e23, 1e300]) {
        const n = BigInt(v);
        for (const x of [
          ce.number(n),
          ce.number(n + 1n),
          ce.number(n - 1n),
          ce.number(v),
          ce.number([3n * n + 1n, 3n]),
          ce.box('w'),
          ce.box(['Add', 'w', ['Sqrt', 2]]),
          ce.box(['Multiply', 'Pi', { num: n.toString() }]),
        ]) {
          const answers = relations(x, v);
          expect(answers).toEqual(relations(x, ce.number(v)));
          expect(answers.filter((r) => r === true)).toHaveLength(1);
          expect(answers).not.toContain(undefined);
        }
      }
    }
  );

  test('an expression that evaluates to an exact number', () => {
    // `(25! − 1)/24!` is `25 − 1/24!`: its float is 25
    const f = ce.parse('\\frac{25!-1}{24!}');
    expect(f.isEqual(25)).toBe(false);
    expect(f.isEqual(ce.number(25))).toBe(false);
    expect(f.isLess(25)).toBe(true);
    expect(f.isGreaterEqual(25)).toBe(false);

    const held = ce.box(['Subtract', ['Rational', 1, 2], ['Power', 10, -30]], {
      form: 'structural',
    });
    expect(held.isEqual(ce.box(['Rational', 1, 2]))).toBe(false);
    expect(held.isLess(ce.box(['Rational', 1, 2]))).toBe(true);
  });

  test('Floor(1.5) is less than 1 + 10^-30 (CE-3983)', () => {
    const ce = new ComputeEngine();
    const x = ce.box(['Floor', 1.5]);
    const y = ce.number([10n ** 30n + 1n, 10n ** 30n]); // 1 + 10^-30
    expect([x.isLess(y), x.isEqual(y), x.isGreater(y)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test.each(['machine', 16, 21, 40] as const)(
    'an expression with a float and an exact value is ordered by that value, at precision %s (CE-3983)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const above = ce.number([10n ** 30n + 1n, 10n ** 30n]);
      const below = ce.number([10n ** 30n - 1n, 10n ** 30n]);
      ce.assign('s', ce.box(['Floor', 1.5]));
      ce.assign('v', above);
      const relations = (x: Expression, y: number | Expression) => [
        x.isLess(y),
        x.isLessEqual(y),
        x.isEqual(y),
        x.isGreaterEqual(y),
        x.isGreater(y),
      ];
      const LESS = [true, true, false, false, false];
      const EQUAL = [false, true, true, true, false];
      const GREATER = [false, false, false, true, true];
      for (const x of [ce.box(['Floor', 1.5]), ce.box('s')]) {
        for (const y of [above, ce.box('v'), ce.box(['Sqrt', above])]) {
          expect(relations(x, y)).toEqual(LESS);
          expect(relations(y, x)).toEqual(GREATER);
        }
        expect(relations(x, below)).toEqual(GREATER);
        expect(relations(below, x)).toEqual(LESS);
        expect(relations(x, 1)).toEqual(EQUAL);
        expect(relations(x, ce.box(['Ceil', 0.5]))).toEqual(EQUAL);
      }
    }
  );

  test('a float beside an exact number is still compared at the working precision (CE-3983)', () => {
    const ce = new ComputeEngine();
    const y = ce.number([10n ** 30n + 1n, 10n ** 30n]);
    // The value of `1.5 · x` is a float: it has no exact value to compare
    ce.assign('x', ce.box(['Rational', 2, 3]));
    for (const x of [ce.box({ num: '1.0' }), ce.box(['Multiply', 1.5, 'x'])]) {
      expect(x.isEqual(y)).toBe(true);
      expect(x.isLess(y)).toBe(false);
      expect(x.isGreater(y)).toBe(false);
    }
  });

  test('5/2 · π⁻¹ is equal to 2.5/π (CE-4001)', () => {
    const ce = new ComputeEngine();
    const a = ce.parse('\\frac{5}{2}\\pi^{-1}');
    const b = ce.box(['Divide', 2.5, 'Pi']);
    expect([a.isEqual(b), a.isLess(b), a.isGreater(b)]).toEqual([
      true,
      false,
      false,
    ]);
    expect(ce.box(['Equal', a.json, b.json]).evaluate().symbol).toBe('True');
  });

  // `.N()` rounds `2.5 · (1/π)` twice and `2.5/π` once: the two values can
  // differ in the last digit. Both evaluate to `2.5/π`.
  test.each(['machine', 15, 16, 21, 30, 50] as const)(
    'two forms of one value that .N() rounds differently are equal, at precision %s (CE-4001)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const A: MathJsonExpression = ['Multiply', 2.5, ['Divide', 1, 'Pi']];
      const B: MathJsonExpression = ['Divide', 2.5, 'Pi'];
      ce.assign('s', ce.box(A));
      ce.assign('t', ce.box(B));
      ce.assign(
        'f',
        ce.box(['Function', ['Multiply', 2.5, ['Divide', 'x', 'Pi']], 'x'])
      );
      ce.assign(
        'g',
        ce.box(['Function', ['Divide', ['Multiply', 'x', 2.5], 'Pi'], 'x'])
      );
      const relations = (x: Expression, y: Expression) => [
        x.isLess(y),
        x.isLessEqual(y),
        x.isEqual(y),
        x.isGreaterEqual(y),
        x.isGreater(y),
      ];
      const EQUAL = [false, true, true, true, false];
      const pairs: [MathJsonExpression, MathJsonExpression][] = [
        [ce.parse('\\frac{5}{2}\\pi^{-1}').json, B],
        [A, B],
        ['s', 't'],
        ['s', B],
        [A, 't'],
        [
          ['f', 1],
          ['g', 1],
        ],
      ];
      for (const [x, y] of pairs) {
        expect(relations(ce.box(x), ce.box(y))).toEqual(EQUAL);
        expect(relations(ce.box(y), ce.box(x))).toEqual(EQUAL);
        // A component of a tuple
        expect(ce.box(['Tuple', x, 2]).isEqual(ce.box(['Tuple', y, 2]))).toBe(
          true
        );
      }
      // A complex value
      expect(
        ce
          .box(['Multiply', A, 'ImaginaryUnit'])
          .isEqual(ce.box(['Multiply', B, 'ImaginaryUnit']))
      ).toBe(true);
    }
  );

  test('the operators and the methods agree for 0.1 · 3√2 and 0.3 · √2 at machine precision (CE-4115)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const a = ce.box(['Multiply', 0.1, ['Multiply', 3, ['Sqrt', 2]]]);
    const b = ce.box(['Multiply', 0.3, ['Sqrt', 2]]);
    expect([a.isLess(b), a.isEqual(b), a.isGreater(b)]).toEqual([
      false,
      true,
      false,
    ]);
    expect(
      ['Less', 'Equal', 'Greater'].map(
        (op) => ce.box([op, a.json, b.json]).evaluate().symbol
      )
    ).toEqual(['False', 'True', 'False']);
  });

  test('the operators and the methods agree for 0.1 · 2 · √7 · t and 0.2 · √7 · t at 60 digits (CE-4361)', () => {
    const ce = new ComputeEngine();
    ce.precision = 60;
    ce.assign('t', ce.box(['Rational', 1, 3]));
    const a = ce.box(['Multiply', 0.1, 2, ['Sqrt', 7], 't']);
    const b = ce.box(['Multiply', 0.2, ['Sqrt', 7], 't']);
    expect(a.isEqual(b)).toBe(true);
    expect(ce.box(['Equal', a.json, b.json]).evaluate().symbol).toBe('True');
    expect([a.isLess(b), a.isGreater(b)]).toEqual([false, false]);
    expect(
      ['Less', 'Greater'].map(
        (op) => ce.box([op, a.json, b.json]).evaluate().symbol
      )
    ).toEqual(['False', 'False']);
    // √7/15 = 0.176383420737639372700107716909284028380683945538830012024555|563…
    for (const x of [a.evaluate(), b.evaluate(), a.N(), b.N()])
      expect(x.toString().replace(/[_\s]/g, '')).toBe(
        '0.176383420737639372700107716909284028380683945538830012024556'
      );
  });

  // Rounded at the working precision, a radical or a fraction gives the product
  // a last digit that depends on the order of the factors.
  test.each([30, 60])(
    'a float product has one value for each order of its factors, and its N() has the same value, at %d digits (CE-4361)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const equal = (a: MathJsonExpression, b: MathJsonExpression) =>
        ce.box(['Equal', a, b]).evaluate().symbol === 'True' &&
        ce.box(a).isEqual(ce.box(b)) === true;
      ce.box([
        'DefineFunction',
        'g',
        ['Function', ['Sqrt', 'x'], 'x'],
      ]).evaluate();
      const failures: string[] = [];
      for (const [f, k, r, p, q] of [
        [1.9, 4, 10, 9, 13],
        [2.4, 7, 5, 12, 11],
        [0.4, 7, 13, 4, 12],
        [0.9, 2, 5, 6, 9],
        [2.8, 7, 2, 12, 11],
        [5.3, 3, 7, 7, 13],
        [7.1, 9, 11, 5, 7],
      ]) {
        const root: MathJsonExpression = ['Sqrt', r];
        const ratio: MathJsonExpression = ['Rational', p, q];
        ce.assign('t', ce.box(ratio));
        ce.assign('u', ce.box(['Multiply', k, root]));
        const fk = Number((f * k).toFixed(1));
        const products: [MathJsonExpression, MathJsonExpression][] = [
          [
            ['Multiply', f, k, root],
            ['Multiply', fk, root],
          ],
          [
            ['Multiply', f, k, root, 't'],
            ['Multiply', fk, root, 't'],
          ],
          [
            ['Multiply', f, 'u', 't'],
            ['Multiply', fk, root, 't'],
          ],
          [
            ['Multiply', f, ['List', 'u', 1.5]],
            ['List', ['Multiply', fk, root], ['Multiply', f, 1.5]],
          ],
        ];
        for (const [a, b] of products)
          if (!equal(a, b)) failures.push(JSON.stringify([a, b]));
        for (const x of [
          ['Multiply', f, 't'],
          ['Multiply', f, root],
          ['Multiply', f, 'u', 't'],
          ['Multiply', f, ['Complex', 1, 2], root],
          ['Multiply', f, ['Abs', ['Negate', 'u']]],
          ['Multiply', f, ['g', r]],
          ['Divide', f, root],
          ['Multiply', f, ['List', root, ratio]],
          ['Multiply', root, ['List', f, ratio, root]],
          ['Multiply', root, ['Range', 0.1, 1, 0.3]],
          ['Multiply', f, ['Tuple', root, ratio]],
          ['Multiply', root, ['Tuple', f, root]],
          ['Multiply', f, root, ['Tuple', root, f]],
          ['Multiply', f, ['List', ['List', root, 1], ['List', ratio, 2]]],
        ] as MathJsonExpression[])
          if (!equal(x, ['N', x])) failures.push(JSON.stringify(x));
      }
      expect(failures).toEqual([]);
    }
  );

  // The root of a float has the digits of the root of the exact number.
  test.each([21, 30, 50])(
    'an exact root and the root of a float are one value at %d digits (CE-4361)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const evaluated = (x: MathJsonExpression) => ce.box(x).evaluate();
      ce.assign('two', ce.box({ num: '2.0' }));
      for (const k of [2, 3, 7, 18, 50]) {
        ce.assign('f', ce.box({ num: `${k}.0` }));
        expect(evaluated('f').isExact).toBe(false);
        for (const root of [
          ['Sqrt', 'f'],
          ['Power', 'f', 0.5],
          ['Root', 'f', { num: '2.0' }],
          ['Root', 'f', 'two'],
        ] as MathJsonExpression[]) {
          expect(evaluated(['Subtract', ['Sqrt', k], root]).re).toBe(0);
          expect(
            evaluated(['Length', ['Unique', ['List', ['Sqrt', k], root]]]).re
          ).toBe(1);
        }
      }
      for (const k of [2, 3, 5, 7]) {
        ce.assign('f', ce.box({ num: `${k}.0` }));
        for (const n of [-3, -1, 1, 3, 5]) {
          const exact: MathJsonExpression = ['Power', k, ['Rational', n, 2]];
          const power: MathJsonExpression = ['Power', 'f', n / 2];
          expect(ce.box(['Subtract', exact, power]).N().re).toBe(0);
        }
        ce.assign('z', ce.box(['Complex', { num: '1.0' }, k]));
        const modulus: MathJsonExpression = ['Sqrt', 1 + k * k];
        expect(evaluated(['Subtract', modulus, ['Abs', 'z']]).re).toBe(0);
      }
      // The root of a symbol is computed from the exact value of the symbol.
      ce.assign('t', ce.box(['Rational', 5, 7]));
      for (const root of [
        ['Sqrt', 't'],
        ['Power', 't', ['Rational', 3, 2]],
      ] as MathJsonExpression[]) {
        for (const f of [0.7, 1.3, 2.9, 6.1]) {
          const x: MathJsonExpression = ['Multiply', f, root];
          expect(evaluated(['Equal', x, ['N', x]]).symbol).toBe('True');
        }
      }
      ce.assign('h', 0.5);
      const half: MathJsonExpression = ['Sqrt', ['Rational', 1, 2]];
      expect(evaluated(['Subtract', ['Sqrt', 'h'], half]).re).toBe(0);
    }
  );

  test('a tuple keeps an exact fraction beside a float factor under N(), as a list does (CE-4361)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const cells: MathJsonExpression[] = [
      ['Rational', 1, 3],
      ['Rational', 1, 7],
    ];
    const point = ce.box(['Multiply', 6.3, ['Tuple', ...cells]]);
    const list = ce.box(['Multiply', 6.3, ['List', ...cells]]);
    expect(point.N().ops!.map((x) => x.re)).toEqual([2.1, 0.9]);
    expect(list.N().ops!.map((x) => x.re)).toEqual([2.1, 0.9]);
    expect(point.isEqual(point.N())).toBe(true);
  });

  // The last digit of a float product depends on the order of its factors.
  test.each<[string, MathJsonExpression]>([
    ['floats and an integer', ['Multiply', 0.1, 0.7, 3]],
    ['a radical', ['Multiply', 0.1, 3, ['Sqrt', 2]]],
    ['a rational', ['Multiply', 1.1, 0.7, ['Rational', 1, 10]]],
    ['a complex number', ['Multiply', 0.1, 0.7, ['Complex', 1, 2]]],
    ['a constant', ['Multiply', 0.1, ['Sqrt', 2], 'Pi']],
    ['a function of a constant', ['Multiply', 0.7, 2, 0.3, ['Ln', 2]]],
    ['a variable that holds a radical', ['Multiply', 0.1, 3, 'u']],
    ['a variable that holds a rational', ['Multiply', 0.7, 3, 't']],
    ['a free symbol', ['Multiply', 0.1, 3, ['Sqrt', 2], 'x']],
    ['a list', ['Multiply', ['List', 0.1, 0.7], 3, ['Sqrt', 2]]],
    ['a constant and a function', ['Multiply', 1.1, 0.7, 'Pi', ['Ln', 2]]],
    ['a repeated constant', ['Multiply', 1.1, 0.7, 'Pi', 'Pi']],
    ['a partial product out of range', ['Multiply', 1e200, 1e-200, 1e-123, 3]],
  ])(
    'evaluate() and N() of a float product give one float at machine precision: %s (CE-4115)',
    (_name, product) => {
      const ce = new ComputeEngine();
      ce.precision = 'machine';
      ce.assign('u', ce.box(['Multiply', 3, ['Sqrt', 2]]));
      ce.assign('t', ce.box(['Rational', 1, 3]));
      const x = ce.box(product);
      expect(x.evaluate().json).toEqual(x.N().json);
    }
  );

  test('floats are multiplied from the left at machine precision, as in compiled code (CE-4115)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.assign({ p: 0.1, q: 0.7, r: 1.1 });
    expect(0.1 * 0.7 * 1.1).not.toBe(0.1 * (0.7 * 1.1));
    for (const x of [
      ce.box(['Multiply', 0.1, 0.7, 1.1]),
      ce.box(['Multiply', 'p', 'q', 'r']),
    ]) {
      expect(x.evaluate().re).toBe(0.1 * 0.7 * 1.1);
      expect(x.N().re).toBe(0.1 * 0.7 * 1.1);
    }
    // A partial product that is infinite is not multiplied by a zero.
    for (const [p, q, r] of [
      [1e200, 1e200, 0],
      [1e200, 0, 1e200],
      [0, 1e200, 1e200],
    ]) {
      ce.assign({ p, q, r });
      for (const free of [[], ['x']]) {
        const zero = ce.box(['Multiply', 'p', 'q', 'r', ...free]);
        expect([zero.evaluate().re, zero.N().re]).toEqual([0, 0]);
      }
    }
  });

  // A double cannot hold `√2/10⁴⁰⁰`, `√2·10⁴⁰⁰`, `√2·180!` or `e^{1000}`.
  test.each<[MathJsonExpression[], number]>([
    [[1e200, 1e200, ['Sqrt', 2], ['Power', 10, -400]], Math.SQRT2],
    [[1e-200, 1e-200, ['Sqrt', 2], ['Power', 10, 400]], Math.SQRT2],
    [[1e-100, ['Sqrt', 2], ['Factorial', 180]], 2.841099362136287e229],
    [[0.5, ['Exp', 1000], ['Exp', -1000]], 0.5],
  ])(
    'evaluate() of a product with a factor out of the range of a double: %j (CE-4115)',
    async (factors, value) => {
      const ce = new ComputeEngine();
      ce.precision = 'machine';
      const withPi = ce.box(['Multiply', ...factors, 'Pi']);
      const free = ce.box(['Multiply', ...factors, 'x']).evaluate();
      ce.assign('x', 1);
      for (const x of [withPi.evaluate(), await withPi.evaluateAsync()])
        expect(x.re / (value * Math.PI)).toBeCloseTo(1, 13);
      expect(free.evaluate().re / value).toBeCloseTo(1, 13);
    }
  );

  test('a complex product with a factor out of the range of a double keeps its value (CE-4115)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const big: MathJsonExpression = [
      'Multiply',
      ['Sqrt', 2],
      ['Power', 10, 400],
    ];
    ce.assign('b', ce.box(big).evaluate());
    ce.assign('y', 1);
    const z: MathJsonExpression = ['Complex', 1, 2];
    for (const x of [
      ce.box(['Multiply', 1e-200, big, z]).evaluate(),
      ce.box(['Multiply', 1e-200, big, z, 'y']).evaluate(),
      ce
        .box(['Multiply', 1e-200, big, z, 'Pi'])
        .evaluate()
        .div(ce.box(Math.PI)),
      ce.box(['Multiply', 1e-200, 'b', z]).evaluate(),
      ce.box(['Multiply', 1e-200, 'b', z]).N(),
      ce
        .box(['Multiply', 1e-200, 'b', z, ['Exp', 1]])
        .N()
        .div(ce.box(Math.E)),
    ]) {
      expect(x.re / (Math.SQRT2 * 1e200)).toBeCloseTo(1, 13);
      expect(x.im / (Math.SQRT2 * 2e200)).toBeCloseTo(1, 13);
    }
  });

  test('N() of a product with 180! is finite at machine precision (CE-4363)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const x = ce.box(['Multiply', 1e-100, ['Factorial', 180], 'Pi']);
    expect(x.evaluate().toString()).toBe('6.311335940823962e+229');
    expect(x.N().toString()).toBe('6.311335940823962e+229');
  });

  // The numeric value of each large factor is an exact integer whose double
  // is infinite.
  test.each<[MathJsonExpression[], number, number]>([
    [[1e-100, ['Sqrt', 2], ['Factorial', 180]], 2.841099362136287e229, 0],
    [[1e-100, ['Negate', ['Factorial', 180]], 'Pi'], -6.311335940823962e229, 0],
    [[1e-300, ['Fibonacci', 2000], 'Pi'], 1.3272274964633e118, 0],
    [
      [1e-100, ['Factorial', 180], ['Complex', 1, 2], 'Pi'],
      6.311335940823962e229,
      1.2622671881647925e230,
    ],
  ])(
    'N() of a product with a large exact integer at machine precision: %j (CE-4363)',
    (factors, re, im) => {
      const ce = new ComputeEngine();
      ce.precision = 'machine';
      const r = ce.box(['Multiply', ...factors]).N();
      expect(r.re / re).toBeCloseTo(1, 12);
      expect(r.im / re).toBeCloseTo(im / re, 12);
    }
  );

  // The double of the partial product `1e-10 · 180!` is infinite.
  test.each<[MathJsonExpression[], number]>([
    [[], 2.008960624991343e-81],
    [['Pi'], 6.3113359408239625e-81],
    // `x` is 2 when the results are read.
    [['x'], 4.017921249982686e-81],
  ])(
    'evaluate() and N() of 1e-200 · 1e-200 · 1e-10 · 180! with the factors %j at machine precision (CE-4363)',
    (factors, value) => {
      const ce = new ComputeEngine();
      ce.precision = 'machine';
      const product = ce.box([
        'Multiply',
        1e-200,
        1e-200,
        1e-10,
        ['Factorial', 180],
        ...factors,
      ]);
      const results = [product.evaluate(), product.N()];
      ce.assign('x', 2);
      for (const r of results)
        expect(r.evaluate().re / value).toBeCloseTo(1, 13);
    }
  );

  // The product of the numbers alone is outside the double range, or a part of
  // it is, and the factor with `x` brings the product back in the range.
  test.each<[MathJsonExpression[], number, number]>([
    [
      [2.5, ['Factorial', 180], ['Divide', 1e-30, 'x']],
      5.0224015624783575e299,
      0,
    ],
    [[3, ['Factorial', 180], ['Divide', 'x', 1e100]], 6.026881874974029e229, 0],
    [
      [
        1e-100,
        ['Factorial', 180],
        ['Divide', 1e-300, 'x'],
        ['Divide', 1e-200, 'y'],
      ],
      2.008960624991343e-271,
      0,
    ],
    [
      ['Pi', ['Fibonacci', 2000], ['Divide', 'x', 1e200]],
      1.3272274964633e218,
      0,
    ],
    [
      [
        ['Complex', 1.5, 2.5],
        ['Factorial', 180],
        ['Divide', 1e-30, 'x'],
      ],
      3.0134409374870148e299,
      5.0224015624783575e299,
    ],
    [
      [
        ['Complex', 1.5, 2.5],
        1e8,
        ['Divide', 1, ['Factorial', 180]],
        ['Divide', ['Factorial', 180], 'x'],
      ],
      1.5e8,
      2.5e8,
    ],
  ])(
    'evaluate() and N() when a factor with a symbol brings the product in the double range: %j (CE-4363)',
    (factors, re, im) => {
      const ce = new ComputeEngine();
      ce.precision = 'machine';
      const product = ce.box(['Multiply', ...factors]);
      const results = [product.evaluate(), product.N()];
      ce.assign({ x: 1, y: 1 });
      for (const r of results) {
        const value = r.N();
        expect(value.re / re).toBeCloseTo(1, 12);
        expect(value.im / re).toBeCloseTo(im / re, 12);
      }
    }
  );

  test('N() folds 3 · 1e-200 · 180! before it multiplies by quotients of a symbol (CE-4363)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const r = ce
      .box([
        'Multiply',
        3,
        1e-200,
        ['Factorial', 180],
        ['Divide', 1e300, 'x'],
        ['Divide', 1e-200, 'y'],
      ])
      .N();
    ce.assign({ x: 1, y: 1 });
    expect(r.N().re / 6.026881874974029e229).toBeCloseTo(1, 12);
  });

  test('N() multiplies 180! by a complex number whose modulus is above the largest double (CE-4363)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const r = ce
      .box([
        'Multiply',
        1e-200,
        1e-200,
        ['Complex', 1.4e308, 1.4e308],
        ['Factorial', 180],
      ])
      .N();
    expect(r.re / 2.8125448749878804e237).toBeCloseTo(1, 12);
    expect(r.im / 2.8125448749878804e237).toBeCloseTo(1, 12);
  });

  test('N() of a product with 180! keeps an infinite, zero or NaN value at machine precision (CE-4363)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const n = (...factors: MathJsonExpression[]) =>
      ce
        .box(['Multiply', ...factors, ['Factorial', 180], 'Pi'])
        .N()
        .toString();
    expect(n(1e-10)).toBe('+oo');
    expect(n(-1e-10)).toBe('-oo');
    expect(n(1e-100, 'PositiveInfinity')).toBe('+oo');
    expect(n(0)).toBe('0');
    expect(n(0, 'x')).toBe('0');
    expect(n(0, 2.5, 'x')).toBe('0');
    expect(n(1e-100, 'NaN')).toBe('NaN');
  });

  test('N() of (π · 180!) / 10^100 is finite at machine precision (CE-4731)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const x = ce.box(['Divide', ['Multiply', 'Pi', ['Factorial', 180]], 1e100]);
    expect(x.evaluate().toString()).toBe('2.008960624991343e+229 * pi');
    expect(x.N().toString()).toBe('6.311335940823962e+229');
  });

  // The double of the numerator, of the denominator or of both is infinite or
  // 0, and the quotient is in the double range.
  test.each<[MathJsonExpression, MathJsonExpression, number, number]>([
    [['Multiply', 'Pi', ['Power', 10, 320]], 1e100, 3.141592653589793e220, 0],
    [1e100, ['Multiply', 'Pi', ['Power', 10, 320]], 3.183098861837907e-221, 0],
    [
      ['Multiply', 'Pi', ['Factorial', 180]],
      ['Factorial', 181],
      0.01735686548944637,
      0,
    ],
    [
      ['Multiply', 'Pi', ['Factorial', 180]],
      ['Sqrt', ['Factorial', 200]],
      2.2473824105114146e142,
      0,
    ],
    [
      ['Multiply', 'ImaginaryUnit', 'Pi', ['Factorial', 180]],
      1e100,
      0,
      6.311335940823962e229,
    ],
    [['Add', 'Pi', ['Factorial', 180]], 1e100, 2.008960624991343e229, 0],
    [['Exp', 800], ['Exp', 790], 22026.465794806718, 0],
    [['Exp', -800], ['Exp', -790], 4.5399929762484854e-5, 0],
  ])(
    'N() of a quotient with an operand outside the double range: %j / %j (CE-4731)',
    (num, den, re, im) => {
      const ce = new ComputeEngine();
      ce.precision = 'machine';
      const size = Math.max(Math.abs(re), Math.abs(im));
      const r = ce.box(['Divide', num, den]).N();
      expect(r.re / size).toBeCloseTo(re / size, 12);
      expect(r.im / size).toBeCloseTo(im / size, 12);
    }
  );

  test.each<[MathJsonExpression, MathJsonExpression, string]>([
    [
      ['Multiply', 'x', ['Factorial', 180]],
      1e100,
      '2.008960624991343e+229 * x',
    ],
    [['Multiply', 'x', ['Factorial', 180]], ['Factorial', 179], '180x'],
    [
      ['Multiply', 'Pi', ['Factorial', 180]],
      ['Multiply', 'x', 1e100],
      '6.311335940823962e+229 / x',
    ],
  ])(
    'N() of a quotient with a symbol keeps the exact coefficient: %j / %j (CE-4731)',
    (num, den, value) => {
      const ce = new ComputeEngine();
      ce.precision = 'machine';
      expect(ce.box(['Divide', num, den]).N().toString()).toBe(value);
    }
  );

  // The value of `zero` is 0, but `evaluate()` does not find it. With more
  // digits, its numeric value can be a rounding error that is not 0.
  test('N() of a quotient keeps an infinite, zero or NaN value at machine precision (CE-4731)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const large: MathJsonExpression = ['Multiply', 'Pi', ['Factorial', 180]];
    const zero: MathJsonExpression = [
      'Subtract',
      ['Power', ['Add', ['Sqrt', 2], 1], 2],
      ['Add', 3, ['Multiply', 2, ['Sqrt', 2]]],
    ];
    const n = (num: MathJsonExpression, den: MathJsonExpression) =>
      ce.box(['Divide', num, den]).N().toString();
    expect(n(large, 2)).toBe('+oo');
    expect(n(large, ['Sin', 1])).toBe('+oo');
    expect(n(large, 0)).toBe('~oo');
    expect(n(large, zero)).toBe('~oo');
    expect(n(large, 'NaN')).toBe('NaN');
    expect(n(zero, 2)).toBe('0');
    expect(n(zero, large)).toBe('0');
    expect(n(zero, zero)).toBe('NaN');
    expect(n(2, large)).toBe('0');
    // The float of the divisor is infinite, and its value is not known.
    expect(n(['Multiply', 'x', ['Factorial', 180]], ['Exp', 800])).toBe('NaN');
    // A float that overflows or underflows in a computation is not a known
    // value: the quotient is not 0 or +oo.
    expect(n(['Exp', 800.5], ['Exp', 790])).toBe('NaN');
    expect(n(['Exp', -750.5], ['Exp', -750])).toBe('NaN');
    expect(n(['Power', 10, 400], ['Power', 10, 399.5])).toBe('NaN');
    // A rounding error of a true 0, times a large factor.
    const error: MathJsonExpression = [
      'Subtract',
      ['Sin', 5],
      ['Multiply', 2, ['Sin', ['Rational', 5, 2]], ['Cos', ['Rational', 5, 2]]],
    ];
    const scaled = ce.box(['Multiply', error, ['Exp', 800]]);
    expect(ce.box(['Divide', scaled, 1e100]).N().isFinite).not.toBe(true);
  });

  test('N() of a quotient reads a stored infinity, zero or subnormal double at machine precision (CE-4731)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.assign({ u: Infinity, w: 0, t: 1e-310 });
    const large: MathJsonExpression = ['Multiply', 'Pi', ['Factorial', 180]];
    const n = (num: MathJsonExpression, den: MathJsonExpression) =>
      ce.box(['Divide', num, den]).N().toString();
    expect(n('u', ['Negate', ['Power', 10, 400]])).toBe('-oo');
    expect(n(large, 'u')).toBe('0');
    expect(n('w', large)).toBe('0');
    expect(n(0, ['Exp', -800])).toBe('0');
    expect(n(large, 'w')).toBe('~oo');
    expect(n(['Power', 10, -400], 't')).toBe('1e-90');
  });

  test('N() of a quotient runs an operand with a side effect once (CE-4731)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.assign('x', 1);
    let calls = 0;
    ce.declare('bump', {
      signature: '() -> real',
      pure: false,
      evaluate: () => {
        calls += 1;
        ce.assign('x', 5);
        return ce.number(1e100);
      },
    });
    const r = ce
      .box(['Divide', ['Multiply', 'x', 'Pi', ['Power', 10, 100]], ['bump']])
      .N();
    // The numerator is read before the call changes `x`.
    expect(r.re / Math.PI).toBeCloseTo(1, 12);
    expect(calls).toBe(1);
    // The float of `x·π·180!` overflows, and the exact quotient is finite.
    ce.assign('x', 1);
    const large = ce
      .box(['Divide', ['Multiply', 'x', 'Pi', ['Factorial', 180]], ['bump']])
      .evaluate()
      .N();
    expect(large.re / 6.311335940823962e229).toBeCloseTo(1, 12);
    calls = 1;
    // The divisor is read after the call: `x` is 5.
    const q = ce.box(['Divide', ['bump'], ['Exp', ['Multiply', 160, 'x']]]).N();
    expect(q.re / 3.667874584177687e-248).toBeCloseTo(1, 12);
    expect(calls).toBe(2);
    // The float of the divisor overflows, and the call is not run again.
    const n = ce.box([
      'Divide',
      ['Exp', 800],
      ['Multiply', ['bump'], ['Exp', 790]],
    ]);
    expect(n.N().toString()).toBe('NaN');
    expect(calls).toBe(3);
    // The float of the numerator overflows.
    const m = ce.box([
      'Divide',
      ['Multiply', ['bump'], ['Exp', 800]],
      ['Exp', 790],
    ]);
    expect(m.N().toString()).toBe('NaN');
    expect(calls).toBe(4);
  });

  test('N() of a quotient reads the argument behind a parameter (CE-4731)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const exp = (x: MathJsonExpression): MathJsonExpression => ['Exp', x];
    const n = (body: MathJsonExpression, ...args: MathJsonExpression[]) =>
      ce
        .box([
          'Apply',
          ['Function', body, 'u', 'v'].slice(0, 2 + args.length),
          ...args,
        ] as MathJsonExpression)
        .N().re;
    // The parameter holds the float of the argument: 0, or an infinity.
    const quotient: MathJsonExpression = ['Divide', 'u', exp(-790)];
    expect(n(quotient, exp(-800)) / Math.exp(-10)).toBeCloseTo(1, 12);
    expect(
      n(['Divide', 'u', exp(['Negate', 'v'])], exp(800), -790) / Math.exp(10)
    ).toBeCloseTo(1, 12);
    expect(
      n(['Divide', exp(-800), 'u'], exp(-790)) / Math.exp(-10)
    ).toBeCloseTo(1, 12);
    // A 0 can be the float of another argument: there is no value.
    expect(n(quotient, 0)).toBeNaN();
    // The parameter is a part of the divisor.
    expect(n(['Divide', exp(-800), ['Add', 'u', exp(-790)]], 0)).toBeNaN();
    expect(
      n(['Divide', 'u', ['Add', 'v', exp(-790)]], exp(-790), exp(-790))
    ).toBeCloseTo(0.5, 12);
    expect(
      n(
        ['Divide', ['Multiply', 2, 'u'], ['Multiply', 3, 'v']],
        exp(800),
        exp(790)
      ) / Math.exp(10)
    ).toBeCloseTo(2 / 3, 12);
    // The float of a local, or of a parameter that the body assigns, is not
    // known to be the true value, and the old argument is not read.
    const block = (...xs: MathJsonExpression[]): MathJsonExpression =>
      ['Block', ...xs] as MathJsonExpression;
    const local: MathJsonExpression = ['Declare', 'q', "'real'"];
    const q: MathJsonExpression = ['Divide', 'q', exp(-790)];
    expect(n(block(local, ['Assign', 'q', 'u'], q), exp(-800))).toBeNaN();
    expect(n(block(['Assign', 'u', 0], quotient), exp(-800))).toBeNaN();
    const sum: MathJsonExpression = ['Add', 'q', exp(-790)];
    expect(
      n(
        block(local, ['Assign', 'q', 'u'], ['Divide', exp(-800), sum]),
        exp(-795)
      )
    ).toBeNaN();
    // An operand in the double range can call a function of the program.
    ce.assign('h', ce.box(['Function', ['Add', 'x', 1], 'x']));
    expect(
      n(['Divide', ['h', 'u'], exp(800)], exp(700)) / Math.exp(-100)
    ).toBeCloseTo(1, 12);
    // An argument with a side effect is not evaluated again.
    let calls = 0;
    ce.declare('tick', {
      signature: '() -> real',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.One;
      },
    });
    n(quotient, ['Multiply', ['tick'], exp(-800)]);
    expect(calls).toBe(1);
  });

  test('a product of exact factors stays exact at machine precision (CE-4115)', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.assign('t', ce.box(['Rational', 1, 3]));
    expect(ce.box(['Multiply', 3, 't']).evaluate().isSame(1)).toBe(true);
    expect(
      ce
        .box(['Multiply', 't', ['Sqrt', 2], 'Pi'])
        .evaluate()
        .toString()
    ).toBe('sqrt(2)/3 * pi');
  });

  test('the evaluated forms are compared with no tolerance (CE-4001)', () => {
    const ce = new ComputeEngine();
    const a = ce.parse('\\frac{5}{2}\\pi^{-1}');
    const above = ce.box(['Divide', { num: '2.500000000000000001' }, 'Pi']);
    expect([a.isLess(above), a.isEqual(above), a.isGreater(above)]).toEqual([
      true,
      false,
      false,
    ]);
    expect(ce.box(['Tuple', a, 2]).isEqual(ce.box(['Tuple', above, 2]))).toBe(
      false
    );
  });

  test('a function that is not pure is not called again (CE-4001)', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '() -> real',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.number(2.5);
      },
    });
    const x = ce.box(['Multiply', ['tick'], ['Divide', 1, 'Pi']]);
    calls = 0;
    x.isEqual(ce.box(['Divide', 2.5, 'Pi']));
    expect(calls).toBe(1);
  });

  test('an impure call that returns 1 is less than 1 + 10^-30, not equal to it (CE-4103)', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(number) -> number',
      pure: false,
      evaluate: () => ce.number(1),
    });
    const h = ce.box(['h', 1]);
    const y = ce.number([10n ** 30n + 1n, 10n ** 30n]); // 1 + 10^-30
    expect([h.isLess(y), h.isEqual(y), h.isGreater(y)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test.each(['machine', 16, 21, 40] as const)(
    'an exact number that an impure call returns is compared exactly, at precision %s (CE-4103)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const above = ce.number([10n ** 60n + 1n, 10n ** 60n]); // 1 + 10^-60
      let calls = 0;
      const host = (name: string, value: Expression) => {
        ce.declare(name, {
          signature: '() -> number',
          pure: false,
          evaluate: () => {
            calls += 1;
            return value;
          },
        });
        return ce.box([name]);
      };
      const relations = (x: Expression, y: Expression) => [
        x.isLess(y),
        x.isEqual(y),
        x.isGreater(y),
      ];
      const one = host('one', ce.One);
      const next = host('next', above);
      ce.assign('v', above);
      for (const y of [above, ce.box('v'), next]) {
        expect(relations(one, y)).toEqual([true, false, false]);
        expect(relations(y, one)).toEqual([false, false, true]);
      }
      expect(relations(one, ce.One)).toEqual([false, true, false]);
      expect(relations(next, above)).toEqual([false, true, false]);
      // A float is still compared at the working precision
      const float = host('float', ce.box({ num: '1.0' }));
      expect(relations(float, above)).toEqual([false, true, false]);

      calls = 0;
      one.isEqual(above);
      expect(calls).toBe(1);
    }
  );

  test('an impure call that returns 1 is less than Sqrt(1 + 10^-30), not equal to it (CE-4347)', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(number) -> number',
      pure: false,
      evaluate: () => ce.number(1),
    });
    const h = ce.box(['h', 1]);
    const y = ce.box(['Sqrt', ce.number([10n ** 30n + 1n, 10n ** 30n])]);
    expect([h.isLess(y), h.isEqual(y), h.isGreater(y)]).toEqual([
      true,
      false,
      false,
    ]);

    ce.assign('v', ce.number([10n ** 30n + 1n, 10n ** 30n]));
    const w = ce.box(['Add', 'v', ['Floor', 0.5]]);
    expect([h.isLess(w), h.isEqual(w), h.isGreater(w)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test.each(['machine', 16, 21, 40] as const)(
    'an impure call is compared with an expression as the number it returns, at precision %s (CE-4347)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      let calls = 0;
      const host = (name: string, value: Expression) => {
        ce.declare(name, {
          signature: '() -> number',
          pure: false,
          evaluate: () => {
            calls += 1;
            return value;
          },
        });
        return ce.box([name]);
      };
      const relations = (x: Expression, y: Expression) =>
        [() => x.isLess(y), () => x.isEqual(y), () => x.isGreater(y)].map(
          (compare) => {
            calls = 0;
            const verdict = compare();
            expect(calls).toBe(1);
            return verdict;
          }
        );
      const small = ce.number([1n, 10n ** 30n]);
      const one = host('one', ce.One);
      const third = host('third', ce.number([1, 3]));
      ce.declare('held', { value: one });
      const above = ce.box(['Sqrt', ['Add', 1, small]]);
      for (const [x, y] of [
        [one, above],
        [ce.box('held'), above],
        [third, ce.box(['Add', ['Rational', 1, 3], ['Multiply', small, 'Pi']])],
      ]) {
        expect(relations(x, y)).toEqual([true, false, false]);
        expect(relations(y, x)).toEqual([false, false, true]);
      }
      // Two forms of one value are equal, whatever the rounding of each one
      const ratio = ce.box([
        'Divide',
        ['Ln', 6],
        ['Add', ['Ln', 2], ['Ln', 3]],
      ]);
      expect(relations(one, ratio)).toEqual([false, true, false]);
    }
  );

  test.each(['machine', 21, 40] as const)(
    'an impure expression whose value is rounded to 1 is not compared as the number 1, at precision %s (CE-4347)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      ce.declare('same', {
        signature: '(number) -> number',
        pure: false,
        evaluate: ([x]) => x,
      });
      const tanh = ce.box(['Tanh', 60]);
      for (const x of [
        ce.box(['Multiply', ['same', 1], tanh]),
        ce.box(['same', tanh]),
      ]) {
        expect([x.isLess(tanh), x.isEqual(tanh), x.isGreater(tanh)]).toEqual([
          false,
          true,
          false,
        ]);
        expect([tanh.isLess(x), tanh.isEqual(x), tanh.isGreater(x)]).toEqual([
          false,
          true,
          false,
        ]);
      }
    }
  );

  test('an impure call that assigns a symbol of its argument is not compared as an exact number (CE-4347)', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(number) -> number',
      pure: false,
      evaluate: ([x]) => {
        ce.assign('v', 0);
        return x;
      },
    });
    const tanh = ce.box(['Tanh', 60]);
    ce.assign('v', 1);
    const h = ce.box(['h', ['Multiply', 'v', tanh]]);
    const verdicts = [
      () => h.isLess(tanh),
      () => h.isEqual(tanh),
      () => h.isGreater(tanh),
      () => tanh.isEqual(h),
    ].map((compare) => {
      ce.assign('v', 1);
      return compare();
    });
    expect(verdicts).toEqual([false, true, false, true]);
  });

  test('an impure call that returns i is not equal to a complex value that the precision separates from i (CE-4347)', () => {
    const ce = new ComputeEngine();
    ce.precision = 40;
    ce.declare('h', {
      signature: '() -> number',
      pure: false,
      evaluate: () => ce.I,
    });
    const h = ce.box(['h']);
    const y = ce.box([
      'Multiply',
      'ImaginaryUnit',
      ['Sqrt', ce.number([10n ** 30n + 1n, 10n ** 30n])],
    ]);
    expect(h.isEqual(y)).toBe(false);
    expect(y.isEqual(h)).toBe(false);
  });

  test('Floor(h(1)) with an impure h that returns 1 is less than Sqrt(1 + 10^-30), not equal to it (CE-4685)', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(number) -> number',
      pure: false,
      evaluate: () => ce.number(1),
    });
    const y = ce.box(['Sqrt', ce.number([10n ** 30n + 1n, 10n ** 30n])]);
    const x = ce.box(['Floor', ['h', 1]]);
    expect([x.isLess(y), x.isEqual(y), x.isGreater(y)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test.each(['machine', 21, 40] as const)(
    'an expression that holds an impure call is compared by its exact value, with one call, at precision %s (CE-4685)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      let calls = 0;
      ce.declare('h', {
        signature: '(number) -> number',
        pure: false,
        evaluate: () => {
          calls += 1;
          return ce.One;
        },
      });
      ce.assign('n', 4);
      ce.assign('f', ce.box(['Function', ['h', 'x'], 'x']));
      ce.declare('held', { value: ce.box(['Floor', ['h', 1]]) });
      const y = ce.box(['Sqrt', ce.number([10n ** 30n + 1n, 10n ** 30n])]);
      for (const x of [
        ce.box(['Floor', ['h', 1]]),
        ce.box(['f', 1]),
        ce.box(['h', ['Add', 'n', 1]]),
        ce.box('held'),
      ]) {
        calls = 0;
        expect([x.isLess(y), x.isEqual(y), x.isGreater(y)]).toEqual([
          true,
          false,
          false,
        ]);
        expect([y.isLess(x), y.isEqual(x), y.isGreater(x)]).toEqual([
          false,
          false,
          true,
        ]);
        expect(calls).toBe(6);
      }
    }
  );

  test('an expression with a variable is compared exactly with an impure call that assigns another variable (CE-4685)', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('k', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        ce.assign('count', calls);
        return ce.One;
      },
    });
    ce.assign('v', ce.number([10n ** 30n + 1n, 10n ** 30n]));
    const y = ce.box(['Add', 'v', ['Floor', 0.5]]);
    const k = ce.box(['k']);
    expect([k.isLess(y), k.isEqual(y), k.isGreater(y)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([y.isLess(k), y.isEqual(k), y.isGreater(k)]).toEqual([
      false,
      false,
      true,
    ]);
    expect(calls).toBe(6);
  });

  test('a pure expression is not evaluated exactly beside an impure operand that cannot change it (CE-4685)', () => {
    const ce = new ComputeEngine();
    let exactCalls = 0;
    ce.declare('slow', {
      signature: '() -> number',
      evaluate: (_ops, { numericApproximation }) => {
        if (!numericApproximation) exactCalls += 1;
        return ce.number(5);
      },
    });
    const slow = ce.box(['slow']);
    const random = ce.box(['Random']);
    exactCalls = 0;
    expect(slow.isLess(random)).toBe(false);
    expect(slow.isEqual(random)).toBe(false);
    expect(random.isLess(slow)).toBe(true);
    expect(exactCalls).toBe(0);
  });

  test('two impure operands whose values have a weak order keep it (CE-4685)', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    const host = (name: string, lo: number, hi: number) => {
      ce.declare(name, {
        signature: '() -> any',
        pure: false,
        evaluate: () => {
          calls += 1;
          return ce.box(['Enclosure', lo, hi]).evaluate();
        },
      });
      return ce.box([name]);
    };
    const a = host('low', 0, 1);
    const b = host('high', 1, 2);
    expect(a.isLessEqual(b)).toBe(true);
    expect(a.isGreater(b)).toBe(false);
    expect(a.isLess(b)).toBeUndefined();
    expect(b.isGreaterEqual(a)).toBe(true);
    expect(b.isLess(a)).toBe(false);
    expect(calls).toBe(10);
  });

  test('an impure call whose value has no order is called once (CE-4685)', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('z', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.I;
      },
    });
    const z = ce.box(['z']);
    const sine = ce.box(['Sin', 1]);
    expect(z.isLess(sine)).toBeUndefined();
    expect(sine.isGreater(z)).toBeUndefined();
    expect(calls).toBe(2);
  });

  test('an impure function that has no order or only a weak one under N() is called two times (CE-4685)', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    const host = (name: string, value: Expression | undefined) => {
      ce.declare(name, {
        signature: '() -> any',
        pure: false,
        evaluate: (_ops, { numericApproximation }) => {
          calls += 1;
          return numericApproximation ? value : undefined;
        },
      });
      return ce.box([name]);
    };
    const low = host('low', ce.box(['Enclosure', 0, 1]).evaluate());
    const high = host('high', ce.box(['Enclosure', 1, 2]).evaluate());
    expect(low.isLessEqual(high)).toBe(true);
    expect(high.isLess(low)).toBe(false);
    expect(calls).toBe(8);
    const sine = ce.box(['Sin', 1]);
    for (const x of [host('i', ce.I), host('none', undefined)]) {
      calls = 0;
      expect(x.isLess(sine)).toBeUndefined();
      expect(sine.isLess(x)).toBeUndefined();
      expect(x.isLess(1)).toBeUndefined();
      expect(calls).toBeLessThanOrEqual(6);
    }
  });

  test('a constant that holds an expression is read before an impure call assigns its variable (CE-4685)', () => {
    const ce = new ComputeEngine();
    ce.assign('v', 1);
    ce.declare('C', { value: ce.box(['Add', 'v', 1]), isConstant: true });
    ce.declare('k', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        ce.assign('v', 5);
        return ce.number(3);
      },
    });
    const k = ce.box(['k']);
    for (const x of [ce.box('C'), ce.box(['Add', 'C', ['Rational', 1, 2]])]) {
      const verdicts = [
        () => x.isLess(k),
        () => x.isEqual(k),
        () => x.isGreater(k),
      ].map((compare) => {
        ce.assign('v', 1);
        return compare();
      });
      expect(verdicts).toEqual([true, false, false]);
    }
  });

  test('the right operand is read after the impure left operand assigns its variable (CE-4685)', () => {
    const ce = new ComputeEngine();
    ce.declare('k', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        ce.assign('v', 5);
        return ce.number(6);
      },
    });
    const k = ce.box(['k']);
    ce.assign('v', 1);
    const y = ce.box(['Add', 'v', 1]);
    const verdicts = [
      () => k.isLess(y),
      () => k.isEqual(y),
      () => k.isGreater(y),
    ].map((compare) => {
      ce.assign('v', 1);
      return compare();
    });
    expect(verdicts).toEqual([false, true, false]);
  });

  test('an impure function that has a value only under N() is compared by that value (CE-4685)', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('g', {
      signature: '() -> number',
      pure: false,
      evaluate: (_ops, { numericApproximation }) => {
        calls += 1;
        return numericApproximation ? ce.One : undefined;
      },
    });
    const g = ce.box(['g']);
    const y = ce.box(['Sqrt', ce.number([10n ** 30n + 1n, 10n ** 30n])]);
    expect([g.isLess(y), g.isEqual(y), g.isGreater(y)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([y.isLess(g), y.isEqual(g), y.isGreater(g)]).toEqual([
      false,
      false,
      true,
    ]);
    expect(calls).toBe(12);
    expect(g.isLess(3)).toBe(true);
    const integral = ce.parse('\\int_0^\\infty e^{-3t}\\,dt');
    expect(g.isGreater(integral)).toBe(true);
    expect(integral.isLess(g)).toBe(true);
    const tanh = ce.box(['Tanh', 60]);
    const product = ce.box(['Multiply', ['g'], tanh]);
    expect(product.isEqual(tanh)).toBe(true);
    expect(product.isLess(tanh)).toBe(false);
  });

  test('an impure call that assigns another symbol is compared exactly in both orders (CE-4347)', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('h', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        ce.assign('count', calls);
        return ce.One;
      },
    });
    const h = ce.box(['h']);
    const y = ce.box(['Sqrt', ce.number([10n ** 30n + 1n, 10n ** 30n])]);
    expect([h.isLess(y), h.isEqual(y), h.isGreater(y)]).toEqual([
      true,
      false,
      false,
    ]);
    expect([y.isLess(h), y.isEqual(h), y.isGreater(h)]).toEqual([
      false,
      false,
      true,
    ]);
    expect(calls).toBe(6);
  });

  test('an expression is compared by its value before an impure call assigns its symbol (CE-4347)', () => {
    const ce = new ComputeEngine();
    const half = ce.number([1n, 2n]);
    const near = ce.number([10n ** 60n + 2n, 2n * 10n ** 60n]); // 1/2 + 10^-60
    ce.declare('h', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        ce.assign('v', near);
        return half;
      },
    });
    const w = ce.box(['Add', 'v', ['Floor', 0.5]]);
    const h = ce.box(['h']);
    const verdicts = [
      () => w.isLess(h),
      () => w.isEqual(h),
      () => w.isGreater(h),
    ].map((compare) => {
      ce.assign('v', half);
      return compare();
    });
    expect(verdicts).toEqual([false, true, false]);
  });

  test('a symbol is compared by the number it holds before an impure call assigns it (CE-4103)', () => {
    const ce = new ComputeEngine();
    const half = ce.number([1n, 2n]);
    const near = ce.number([10n ** 60n + 2n, 2n * 10n ** 60n]); // 1/2 + 10^-60
    ce.assign('v', half);
    ce.declare('h', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        ce.assign('v', near);
        return half;
      },
    });
    const v = ce.box('v');
    const h = ce.box(['h']);
    const verdicts = [
      () => v.isLess(h),
      () => v.isEqual(h),
      () => v.isGreater(h),
    ].map((compare) => {
      ce.assign('v', half);
      return compare();
    });
    expect(verdicts).toEqual([false, true, false]);
  });

  test('1 is less than a variable that holds Sqrt(1 + 10^-30), not equal to it (CE-4687)', () => {
    const ce = new ComputeEngine();
    ce.assign('s', ce.box(['Sqrt', ce.number([10n ** 30n + 1n, 10n ** 30n])]));
    const s = ce.box('s');
    expect([ce.One.isLess(s), ce.One.isEqual(s), ce.One.isGreater(s)]).toEqual([
      true,
      false,
      false,
    ]);
  });

  test.each(['machine', 21, 60] as const)(
    'a variable that holds an exact expression is compared by its exact value, at precision %s (CE-4687)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const verdicts = (a: Expression, b: number | Expression) => [
        a.isLess(b),
        a.isEqual(b),
        a.isGreater(b),
      ];
      const LESS = [true, false, false];
      const EQUAL = [false, true, false];
      const GREATER = [false, false, true];

      const v = ce.number([10n ** 30n + 1n, 10n ** 30n]);
      ce.assign('v', v);
      ce.assign('s', ce.box(['Sqrt', v]));
      ce.assign('t', ce.box('s'));
      ce.assign('w', ce.box(['Sqrt', 'v']));
      for (const name of ['s', 't', 'w']) {
        const x = ce.box(name);
        expect(verdicts(ce.One, x)).toEqual(LESS);
        expect(verdicts(x, ce.One)).toEqual(GREATER);
        expect(verdicts(x, 1)).toEqual(GREATER);
        expect(verdicts(x, ce.box('s'))).toEqual(EQUAL);
        expect(verdicts(x, x.N())).toEqual(EQUAL);
      }

      ce.assign('h', ce.box(['Tanh', 100]));
      expect(verdicts(ce.box('h'), 1)).toEqual(LESS);

      // Two expressions with one value, whose floats can differ
      ce.assign('p', ce.box(['Ln', 6]));
      ce.assign('q', ce.box(['Add', ['Ln', 2], ['Ln', 3]]));
      expect(verdicts(ce.box('p'), ce.box('q'))).toEqual(EQUAL);
      expect(verdicts(ce.box('q'), ce.box('p'))).toEqual(EQUAL);

      // `LambertW` has no error bound: two exact values within the tolerance
      // are equal, as for the operators, and neither is less than the other
      const W: MathJsonExpression = ['Divide', ['LambertW', 1], 3];
      ce.assign('k', ce.box(W));
      ce.assign('m', ce.box(['Add', W, ['Power', 10, -15]]));
      expect(verdicts(ce.box('k'), ce.box('m'))).toEqual(EQUAL);
      expect(ce.box(['Equal', 'k', 'm']).evaluate().symbol).toBe('True');

      // An expression with a float has no exact value
      const one = { num: '1.0' };
      ce.assign('g', ce.box(['Function', ['Multiply', one, 'x'], 'x']));
      ce.assign('f', ce.box(['g', ['Sqrt', 2]]));
      expect(ce.box('f').evaluate().isExact).toBe(false);
      expect(verdicts(ce.box(['Sqrt', 2]), ce.box('f'))).toEqual(EQUAL);
    }
  );

  test('two exact complex numbers are compared with no tolerance (CE-4103)', () => {
    const ce = new ComputeEngine();
    const z = ce.parse('1+i').evaluate();
    for (const w of ['1+i+10^{-30}', '1+i+10^{-30}i', '1+i+10^{-12}i']) {
      const y = ce.parse(w).evaluate();
      expect(y.isExact).toBe(true);
      expect(z.isEqual(y)).toBe(false);
      expect(ce.box(['Equal', z, y]).evaluate().symbol).toBe('False');
      expect(z.is(y)).toBe(true);
    }
    expect(z.isEqual(ce.parse('1+i').evaluate())).toBe(true);
    expect(z.isEqual(z.N())).toBe(true);
  });

  test.each([
    [40, 30n],
    [40, 14n],
    [21, 30n],
    [21, 14n],
    ['machine', 30n],
    ['machine', 14n],
  ] as const)(
    'i is not equal to i · Sqrt(1 + 10^-n), at precision %s with n = %s (CE-4689)',
    (precision, n) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const q = 10n ** n;
      const y = ce.box([
        'Multiply',
        'ImaginaryUnit',
        ['Sqrt', ce.number([q + 1n, q])],
      ]);
      if (precision === 40 && n === 30n)
        expect(y.N().toString()).toBe('1.0000000000000000000000000000005i');
      expect(ce.I.isEqual(y)).toBe(false);
      expect(y.isEqual(ce.I)).toBe(false);
      expect(ce.box(['Equal', ce.I, y]).evaluate().symbol).toBe('False');
      expect(ce.box(['NotEqual', ce.I, y]).evaluate().symbol).toBe('True');
      expect(ce.I.isLessEqual(y)).toBeUndefined();
      expect(y.isEqual(y.N())).toBe(true);

      // A variable, a call and a tuple that hold the value
      ce.assign('s', y);
      expect(ce.I.isEqual(ce.box('s'))).toBe(false);
      expect(ce.box('s').isEqual(y)).toBe(true);
      ce.assign('f', ce.parse('x \\mapsto i x'));
      const call = ce.box(['f', ['Sqrt', ce.number([q + 1n, q])]]);
      expect(ce.I.isEqual(call)).toBe(false);
      expect(call.isEqual(y)).toBe(true);
      const point = (z: Expression) => ce.box(['Tuple', z, 1]);
      expect(point(ce.I).isEqual(point(y))).toBe(false);

      // The value of an impure call
      ce.declare('h', {
        signature: '() -> number',
        pure: false,
        evaluate: () => ce.I,
      });
      expect(ce.box(['h']).isEqual(y)).toBe(false);
      expect(y.isEqual(ce.box(['h']))).toBe(false);
    }
  );

  test.each(['machine', 21, 40] as const)(
    'two complex constants are compared by their exact parts, at precision %s (CE-4689)',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const verdicts = (a: string, b: string) => {
        const [x, y] = [ce.parse(a), ce.parse(b)];
        return [
          x.isEqual(y),
          y.isEqual(x),
          ce.function('Equal', [x, y]).evaluate().symbol === 'True',
        ];
      };
      // Two forms of one value, whose floats can differ in the last digit.
      // `Γ(i)` and `sin(i)` have the digits of a double at any precision.
      for (const [a, b] of [
        ['i\\ln 6', 'i\\ln 2+i\\ln 3'],
        ['e^{i}', '\\cos 1+i\\sin 1'],
        ['e^{i\\pi/3}', '\\frac12+\\frac{\\sqrt3}{2}i'],
        ['\\sqrt{i}', '\\frac{1+i}{\\sqrt2}'],
        ['(\\sqrt2+i\\sqrt3)^2', '-1+2\\sqrt6i'],
        ['\\frac{1}{\\sqrt2+i}', '\\frac{\\sqrt2-i}{3}'],
        ['\\sin(i)', 'i\\sinh 1'],
        ['\\Gamma(i)', '\\Gamma(1+i)/i'],
        ['\\ln(1+i)', '\\frac12\\ln 2+i\\pi/4'],
      ])
        expect([a, b, ...verdicts(a, b)]).toEqual([a, b, true, true, true]);
      for (const [a, b] of [
        ['i\\pi', 'i\\pi+10^{-15}i'],
        ['i\\pi', 'i\\pi+10^{-30}'],
        ['\\pi', '\\pi+10^{-20}i'],
        ['1+i\\sqrt2', '1+10^{-30}+i\\sqrt2'],
        ['\\frac{1}{\\sqrt2+i}', '\\frac{\\sqrt2-i}{3}+10^{-30}'],
        ['e^{i}', 'e^{i}+10^{-15}'],
      ])
        expect([a, b, ...verdicts(a, b)]).toEqual([a, b, false, false, false]);
    }
  );

  test('a real value written with complex terms is ordered by its exact value (CE-4689)', () => {
    const ce = new ComputeEngine();
    const x = ce.parse('(1+i\\pi)(1-i\\pi)');
    const verdicts = (y: Expression) => [
      x.isLess(y),
      x.isEqual(y),
      x.isGreater(y),
    ];
    expect(verdicts(ce.parse('1+\\pi^2'))).toEqual([false, true, false]);
    expect(verdicts(ce.parse('1+\\pi^2+10^{-20}'))).toEqual([
      true,
      false,
      false,
    ]);
    expect(verdicts(ce.parse('1+\\pi^2-10^{-20}'))).toEqual([
      false,
      false,
      true,
    ]);
  });

  test('eqWithinTolerance() keeps the tolerance for two complex constants (CE-4689)', () => {
    const ce = new ComputeEngine();
    const y = ce.parse('i\\sqrt{1+10^{-14}}');
    expect(ce.I.isEqual(y)).toBe(false);
    expect(eqWithinTolerance(ce.I, y, true)).toBe(true);
    expect(eqWithinTolerance(y, ce.I, false)).toBe(true);
  });

  test('a constant with a small imaginary part that is not 0 has no order (CE-4689)', () => {
    const ce = new ComputeEngine();
    // The imaginary part of the second constant is 0 once rounded
    const constants = [
      ce.parse('1+\\frac{i\\pi}{10^{15}}'),
      ce.parse('1+i\\sqrt{1+10^{-30}}-i'),
    ];
    for (const z of constants)
      for (const op of ['Less', 'LessEqual', 'Greater', 'GreaterEqual'])
        for (const pair of [
          [z, ce.One],
          [ce.One, z],
        ])
          expect(ce.function(op, pair).evaluate().symbol).toBe('False');
    // A real value computed with complex terms has an order
    const x = ce.parse('(1+i\\pi)(1-i\\pi)');
    expect(ce.function('Less', [x, ce.number(11)]).evaluate().symbol).toBe(
      'True'
    );
    expect(ce.function('Less', [x, ce.number(10)]).evaluate().symbol).toBe(
      'False'
    );
  });

  test('a float keeps the tolerance', () => {
    const tenth = ce.box(['Rational', 1, 10]);
    expect(tenth.isEqual(0.1)).toBe(true);
    expect(tenth.isEqual(ce.number(0.1))).toBe(true);
    expect(tenth.isLess(0.1)).toBe(false);
    expect(tenth.isGreater(0.1)).toBe(false);
    expect(ce.box(['Equal', ['Rational', 1, 10], 0.1]).evaluate().symbol).toBe(
      'True'
    );
    const nearHalf = ce.box([
      'Subtract',
      ['Rational', 1, 2],
      ['Power', 10, -30],
    ]);
    expect(nearHalf.isEqual(0.5)).toBe(true);
    expect(nearHalf.isLess(0.5)).toBe(false);
  });

  test('a constant that is not an exact number keeps the tolerance', () => {
    expect(ce.box('Pi').isEqual(ce.parse('3.14159265358979323846'))).toBe(true);
  });
});

describe('CE-3225: an integral is compared by its exact value', () => {
  // Each case has its own engine: the first integral computed numerically
  // makes the first measurement of the engine, and the answer must not
  // depend on it.
  const integral = '\\int_0^\\infty e^{-3t}\\,dt';

  test('the integral of e^{-3t} is equal to 1/3', () => {
    const ce = new ComputeEngine();
    const I = ce.parse('\\int_0^\\infty e^{-3t}\\,dt');
    expect(I.evaluate().json).toEqual(['Rational', 1, 3]);
    expect(I.isEqual(ce.parse('\\frac13'))).toBe(true);
    expect(ce.parse('\\frac13').isEqual(I)).toBe(true);
    expect(I.N().operator).toBe('Measurement');
    expect(I.isEqual(ce.parse('\\frac13'))).toBe(true);
  });

  test.each([
    [integral, '\\frac13'],
    [`1+${integral}`, '\\frac43'],
    ['\\int_1^2 \\frac1t\\,dt', '\\ln 2'],
    ['\\int_0^\\infty e^{-t^2}\\,dt', '\\frac{\\sqrt\\pi}{2}'],
    ['\\int_0^1 e^t\\,dt', 'e-1'],
  ])('%s is equal to %s in each comparison method', (a, b) => {
    const compare = (f: (x: Expression, y: Expression) => unknown) => {
      const ce = new ComputeEngine();
      return f(ce.parse(a), ce.parse(b));
    };
    expect(compare((x, y) => x.isEqual(y))).toBe(true);
    expect(compare((x, y) => x.isIdenticallyEqual(y))).toBe(true);
    expect(compare((x, y) => x.isLessEqual(y))).toBe(true);
    expect(compare((x, y) => x.isGreaterEqual(y))).toBe(true);
    expect(compare((x, y) => x.isLess(y))).toBe(false);
    expect(compare((x, y) => x.isGreater(y))).toBe(false);
  });

  test('an integral is not equal to a near value', () => {
    const ce = new ComputeEngine();
    const I = ce.parse(integral);
    const near = ce.box(['Rational', 3333333333333333, 10000000000000000]);
    expect(I.isEqual(near)).toBe(false);
    expect(I.isGreater(near)).toBe(true);
  });

  test('an integral in a symbol, in a function body and in a tuple', () => {
    const ce = new ComputeEngine();
    const third = ce.box(['Rational', 1, 3]);
    ce.assign('c', ce.parse(integral));
    expect(ce.box('c').isEqual(third)).toBe(true);

    const ce2 = new ComputeEngine();
    ce2.assign('f', ce2.parse('k \\mapsto \\int_0^\\infty e^{-kt}\\,dt'));
    expect(ce2.box(['f', 3]).isEqual(ce2.box(['Rational', 1, 3]))).toBe(true);

    const ce3 = new ComputeEngine();
    const pair = ce3.box(['Tuple', ce3.parse(integral), 1]);
    const value = ce3.box(['Tuple', ['Rational', 1, 3], 1]);
    expect(pair.isEqual(value)).toBe(true);
    // The exact value of `3y` is 1; its numeric value is 0.999…
    ce3.assign('y', ce3.box(['Rational', 1, 3]));
    const withSymbol = ce3.box([
      'Tuple',
      ce3.parse(integral),
      ['Multiply', 3, 'y'],
    ]);
    expect(withSymbol.isEqual(value)).toBe(true);
  });

  test('an integral with no closed form is compared by its estimate', () => {
    const ce = new ComputeEngine();
    const I = ce.parse('\\int_0^1 \\sin(\\sin t)\\,dt');
    expect(I.isEqual(ce.parse('\\int_0^1 \\sin(\\sin u)\\,du'))).toBe(true);
    expect(I.isEqual(1)).toBe(false);
    expect(I.isLess(1)).toBe(true);
    expect(I.isGreater(0)).toBe(true);
    expect(I.isLess(ce.PositiveInfinity)).toBe(true);
    const pair = ce.box(['Tuple', I, ce.parse(integral)]);
    expect(pair.isEqual(ce.box(['Tuple', I, ['Rational', 1, 3]]))).toBe(true);
    expect(pair.isEqual(ce.box(['Tuple', 1, ['Rational', 1, 3]]))).toBe(false);
  });

  test('calls of a function whose integral has no closed form', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.parse('k \\mapsto \\int_0^1 \\sin(\\sin(k t))\\,dt'));
    const f3 = ce.box(['f', 3]);
    expect(f3.isEqual(ce.box(['f', 3]))).toBe(true);
    expect(f3.isEqual(ce.box(['f', 7]))).toBe(false);
    expect(f3.isEqual(1)).toBe(false);
    expect(f3.isEqual(ce.parse('\\int_0^1 \\sin(\\sin(3t))\\,dt'))).toBe(true);
    expect(f3.isGreater(ce.box(['f', 7]))).toBe(true);
    expect(f3.isLess(1)).toBe(true);
    // The estimate is a float: no tolerance (`f(3)` is 0.59216553450279…)
    const near = ce.box(['Rational', 592165534503, 10 ** 12]);
    expect(f3.isEqual(near)).toBe(false);
    expect(f3.isLess(near)).toBe(true);
    expect(ce.box(['f', ['Rational', 1, 10 ** 12]]).isEqual(0)).toBe(false);
    // A tuple with a `NaN` component is not equal to itself
    ce.assign('n', ce.NaN);
    const withNaN = ce.box(['Tuple', ['Tuple', ce.parse(integral), 'n'], 1]);
    expect(withNaN.isEqual(withNaN)).toBe(false);
  });

  test('an impure operand with no order is not evaluated again', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('tick', {
      signature: '() -> number',
      pure: false,
      evaluate: () => {
        calls += 1;
        return ce.number({ re: 1, im: 1 });
      },
    });
    const tick = ce.box(['tick']);
    tick.N();
    const callsOfN = calls;
    calls = 0;
    expect(tick.isLess(3)).toBeUndefined();
    // One `.N()` of the operand, and one of its difference with 3
    expect(calls).toBeLessThanOrEqual(2 * callsOfN);
  });
});

describe('CE-3413: two values that rounding separates are compared exactly', () => {
  const engineWithThird = () => {
    const ce = new ComputeEngine();
    ce.assign('y', ce.box(['Rational', 1, 3]));
    return ce;
  };

  test('the witness: a finite sum and its exact value', () => {
    const ce = new ComputeEngine();
    const S = ce.parse('\\sum_{n=1}^{40} 3^{-n}');
    const v = ce.parse('\\frac{1-3^{-40}}{2}');
    expect(S.isEqual(v)).toBe(true);
    expect(S.isLess(v)).toBe(false);
  });

  const If3y: MathJsonExpression = ['If', 'True', ['Multiply', 3, 'y'], 0];
  const EQUAL: [string, string | MathJsonExpression, string][] = [
    ['a sum', '\\sum_{n=1}^{40} 3^{-n}', '\\frac{1-3^{-40}}{2}'],
    ['a sum of large terms', '\\sum_{n=1}^{80} 3^n', '\\frac{3^{81}-3}{2}'],
    ['a product', '\\prod_{n=2}^{40}(1-\\frac1n)', '\\frac1{40}'],
    ['a sum of symbols', '\\sum_{n=1}^{3} y', '1'],
    ['an exact constant times a symbol', 'y\\ln 6', '\\frac{\\ln 6}{3}'],
    ['a conditional', If3y, '1'],
  ];
  test.each(EQUAL)('%s, in each comparison method', (_name, x, y) => {
    for (const precision of [15, 21, 50]) {
      const ce = engineWithThird();
      ce.precision = precision;
      const a = typeof x === 'string' ? ce.parse(x) : ce.box(x);
      const b = ce.parse(y);
      for (const [p, q] of [
        [a, b],
        [b, a],
      ]) {
        expect(p.isEqual(q)).toBe(true);
        expect(p.isIdenticallyEqual(q)).toBe(true);
        expect(p.isLess(q)).toBe(false);
        expect(p.isGreater(q)).toBe(false);
        expect(p.isLessEqual(q)).toBe(true);
        expect(p.isGreaterEqual(q)).toBe(true);
      }
    }
  });

  test('a complex value', () => {
    const ce = engineWithThird();
    const z = ce.parse('y(3+3i)');
    expect(z.isEqual(ce.parse('1+i'))).toBe(true);
    expect(ce.parse('1+i').isEqual(z)).toBe(true);
    expect(z.isEqual(ce.parse('1+2i'))).toBe(false);
    expect(z.isEqual(ce.parse('1+i+10^{-15}i'))).toBe(false);
    expect(z.isEqual(ce.parse('1+i+10^{-30}'))).toBe(false);
    expect(z.isLessEqual(ce.parse('1+i+10^{-30}'))).toBeUndefined();
  });

  test('a constant with no error bound is not compared within the tolerance', () => {
    const ce = engineWithThird();
    const W: MathJsonExpression = ['LambertW', 1];
    const a = ce.box(['Multiply', 'y', W]);
    const third = ce.box(['Divide', W, 3]);
    const near = ce.box(['Add', ['Divide', W, 3], ['Power', 10, -15]]);
    expect(a.isEqual(third)).toBe(true);
    expect(a.isLess(third)).toBe(false);
    expect(a.isEqual(near)).toBe(false);
    expect(a.isLess(near)).toBe(true);
  });

  test('a function that makes such a comparison, inside another one', () => {
    const ce = new ComputeEngine();
    const S = ce.parse('\\sum_{n=1}^{40} 3^{-n}');
    const v = ce.parse('\\frac{1-3^{-40}}{2}');
    ce.declare('one', {
      signature: '(integer) -> number',
      evaluate: (_ops, { engine }) => engine.number(S.isEqual(v) ? 1 : 0),
    });
    const T = ce.parse('\\sum_{n=1}^{3} \\mathrm{one}(n)');
    expect(T.isEqual(3)).toBe(true);
    expect(T.isLess(3)).toBe(false);
  });

  test('a function that compares the call that it evaluates', () => {
    const ce = new ComputeEngine();
    let depth = 0;
    let deepest = 0;
    const T = () => ce.parse('\\sum_{n=1}^{3} \\mathrm{self}(n)');
    ce.declare('self', {
      signature: '(integer) -> number',
      evaluate: (_ops, { numericApproximation, engine }) => {
        depth += 1;
        deepest = Math.max(deepest, depth);
        if (depth > 50) throw new Error('recursion with no end');
        if (!numericApproximation) T().isEqual(1);
        depth -= 1;
        return engine.box(['Rational', 1, 3]);
      },
    });
    expect(T().isEqual(1)).toBe(true);
    expect(deepest).toBeLessThan(10);
  });

  test('two different values closer than the rounding', () => {
    const ce = engineWithThird();
    for (const [x, y] of [
      ['\\sum_{n=1}^{40} 3^{-n}', '\\frac{1-3^{-40}}{2}+10^{-30}'],
      ['y\\ln 6', '\\frac{\\ln 6}{3}+10^{-30}'],
    ]) {
      const a = ce.parse(x);
      const b = ce.parse(y);
      expect(a.isEqual(b)).toBe(false);
      expect(a.isLess(b)).toBe(true);
      expect(b.isGreater(a)).toBe(true);
      expect(a.isGreaterEqual(b)).toBe(false);
    }
  });

  test('a sum in a tuple, in a list and in a set', () => {
    const ce = new ComputeEngine();
    const S = ce.parse('\\sum_{n=1}^{40} 3^{-n}');
    const v = ce.parse('\\frac{1-3^{-40}}{2}');
    const near = ce.parse('\\frac{1-3^{-40}}{2}+10^{-30}');
    for (const head of ['Tuple', 'List', 'Set']) {
      const a = ce.box([head, S, 2]);
      expect(a.isEqual(ce.box([head, v, 2]))).toBe(true);
      expect(ce.box([head, v, 2]).isEqual(a)).toBe(true);
      expect(a.isEqual(ce.box([head, near, 2]))).toBe(false);
    }
  });

  test('the difference of a sum and its exact value is 0', () => {
    const ce = new ComputeEngine();
    const d = ce.parse('\\sum_{n=1}^{40} 3^{-n} - \\frac{1-3^{-40}}{2}');
    expect(d.isEqual(0)).toBe(true);
    expect(d.isLess(0)).toBe(false);
  });

  test('a value outside the sum for the name of its index', () => {
    const ce = new ComputeEngine();
    ce.assign('n', 0.5);
    const S = ce.parse('\\sum_{n=1}^{40} 3^{-n}');
    expect(S.isEqual(ce.parse('\\frac{1-3^{-40}}{2}'))).toBe(true);
  });

  test('only two close values are evaluated exactly', () => {
    const ce = new ComputeEngine();
    let exactCalls = 0;
    ce.declare('third', {
      signature: '(integer) -> number',
      evaluate: (_ops, { numericApproximation, engine }) => {
        if (!numericApproximation) exactCalls += 1;
        const value = engine.box(['Rational', 1, 3]);
        return numericApproximation ? value.N() : value;
      },
    });
    const S = ce.parse('\\sum_{n=1}^{3} \\mathrm{third}(n)');
    exactCalls = 0;
    expect(S.isEqual(2)).toBe(false);
    expect(S.isLess(2)).toBe(true);
    expect(S.isLess(S)).toBe(false);
    // A float has no exact value: a tie with it needs no exact evaluation
    // (CE-3983)
    const float = S.N();
    expect(float.isSame(ce.number(1))).toBe(false);
    expect(S.isLess(float)).toBe(false);
    expect(S.isGreater(float)).toBe(false);
    expect(S.isEqual(float)).toBe(true);
    expect(float.isLess(S)).toBe(false);
    expect(exactCalls).toBe(0);
    expect(S.isEqual(1)).toBe(true);
    expect(exactCalls).toBeGreaterThan(0);
  });
});

describe('CE-3421: two points are compared by their exact coordinates', () => {
  const threeY: MathJsonExpression = ['Multiply', 3, 'y'];
  const engineWithThird = () => {
    const ce = new ComputeEngine();
    ce.assign('y', ce.box(['Rational', 1, 3]));
    return ce;
  };

  test('a coordinate computed from a fraction', () => {
    const ce = new ComputeEngine();
    ce.assign('y', ce.box(['Rational', 1, 3]));
    const p = ce.box(['Tuple', ['Multiply', 3, 'y'], 2]);
    expect(p.isEqual(ce.box(['Tuple', 1, 2]))).toBe(true);
    expect(ce.box(['Multiply', 3, 'y']).isEqual(1)).toBe(true);

    expect(ce.box(['Tuple', 1, 2]).isEqual(p)).toBe(true);
    expect(p.isIdenticallyEqual(ce.box(['Tuple', 1, 2]))).toBe(true);
    expect(p.isEqual(ce.box(['Tuple', 1, 3]))).toBe(false);
    // A later value of `y`
    ce.assign('y', 2);
    expect(p.isEqual(ce.box(['Tuple', 1, 2]))).toBe(false);
    expect(p.isEqual(ce.box(['Tuple', 6, 2]))).toBe(true);
  });

  const EQUAL: [string, MathJsonExpression, MathJsonExpression][] = [
    [
      'a nested point',
      ['Tuple', ['Tuple', threeY, 2], 5],
      ['Tuple', ['Tuple', 1, 2], 5],
    ],
    ['a scaled point', ['Multiply', 'y', ['Tuple', 3, 6]], ['Tuple', 1, 2]],
    [
      'an element of a list of points',
      ['At', ['List', ['Tuple', threeY, 2]], 1],
      ['Tuple', 1, 2],
    ],
    [
      'a list in a tuple',
      ['Tuple', ['List', threeY, 2], 5],
      ['Tuple', ['List', 1, 2], 5],
    ],
    [
      'a quantity in a tuple',
      ['Tuple', ['Multiply', 'y', ['Quantity', 3, 'm']], 2],
      ['Tuple', ['Quantity', 1, 'm'], 2],
    ],
    [
      'an element of a list of points with a quantity',
      [
        'At',
        ['List', ['Tuple', ['Multiply', 'y', ['Quantity', 3, 'm']], 2]],
        1,
      ],
      ['Tuple', ['Quantity', 1, 'm'], 2],
    ],
    [
      'two forms of an exact constant',
      ['Tuple', ['Ln', 6], 2],
      ['Tuple', ['Add', ['Ln', 2], ['Ln', 3]], 2],
    ],
    [
      'a scaled point with an exact constant',
      ['Multiply', 'y', ['Tuple', ['Ln', 6], 6]],
      ['Tuple', ['Multiply', 'y', ['Ln', 6]], 2],
    ],
    [
      'an exact constant times a symbol',
      ['Tuple', ['Multiply', 'y', ['Ln', 6]], 2],
      ['Tuple', ['Divide', ['Ln', 6], 3], 2],
    ],
    [
      'a complex coordinate',
      ['Tuple', ['Multiply', 'y', ['Complex', 3, 3]], 2],
      ['Tuple', ['Complex', 1, 1], 2],
    ],
    [
      'a dictionary in a tuple',
      ['Tuple', ['Dictionary', ['KeyValuePair', "'a'", threeY]], 2],
      ['Tuple', ['Dictionary', ['KeyValuePair', "'a'", 1]], 2],
    ],
  ];
  test.each(EQUAL)('%s', (_name, a, b) => {
    const ce = engineWithThird();
    expect(ce.box(a).isEqual(ce.box(b))).toBe(true);
    expect(ce.box(b).isEqual(ce.box(a))).toBe(true);
  });

  test('a symbol that holds a point', () => {
    const ce = engineWithThird();
    ce.assign('p', ce.box(['Tuple', threeY, 2]));
    expect(ce.box('p').isEqual(ce.box(['Tuple', 1, 2]))).toBe(true);
    expect(ce.box('p').isEqual(ce.box(['Tuple', 1, 3]))).toBe(false);
  });

  test('exact coordinates are compared with no tolerance', () => {
    const ce = new ComputeEngine();
    const near = ce.box(['Tuple', ['Add', 1, ['Power', 10, -40]], 2]);
    expect(near.isEqual(ce.box(['Tuple', 1, 2]))).toBe(false);
  });

  test('a float in the body of a function is compared with no tolerance', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.parse('t \\mapsto 0.5t'));
    ce.assign('h', ce.parse('t \\mapsto 0.5t + 0.0000000000001'));
    const p = ce.box(['Tuple', ['h', 3], 2]);
    expect(p.isEqual(ce.box(['Tuple', ['f', 3], 2]))).toBe(false);
    expect(p.isEqual(ce.box(['Tuple', ['Rational', 3, 2], 2]))).toBe(false);
    expect(p.isEqual(ce.box(['Tuple', ['h', 3], 2]))).toBe(true);
  });

  // CE-3483
  test('two calls of functions with a float in their body', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.parse('t \\mapsto 0.5t'));
    ce.assign('h', ce.parse('t \\mapsto 0.5t + 0.0000000000001'));
    expect(ce.box(['h', 3]).isEqual(ce.box(['f', 3]))).toBe(false);
    expect(ce.box(['h', 3]).isEqual(1.5)).toBe(false);
    expect(ce.box(['h', 3]).isEqual(ce.box(['h', 3]))).toBe(true);
    expect(ce.box(['h', 3]).isGreater(ce.box(['f', 3]))).toBe(true);
    expect(ce.box(['f', 3]).isLess(ce.box(['h', 3]))).toBe(true);
    expect(
      ce.box(['Add', ['h', 3], 1]).isEqual(ce.box(['Add', ['f', 3], 1]))
    ).toBe(false);
    expect(ce.box(['Equal', ['h', 3], ['f', 3]]).evaluate().symbol).toBe(
      'False'
    );
    // A symbol whose value is such a call
    ce.declare('c', { value: ce.box(['h', 3]) });
    ce.declare('d', { value: ce.box(['f', 3]) });
    expect(ce.box('c').isEqual(ce.box('d'))).toBe(false);
    // A constant whose value is such a call, inside an expression
    ce.declare('cc', { value: ce.box(['h', 3]), isConstant: true });
    ce.declare('dc', { value: ce.box(['f', 3]), isConstant: true });
    expect(ce.box(['Add', 'cc', 1]).isEqual(ce.box(['Add', 'dc', 1]))).toBe(
      false
    );
    expect(
      ce.box(['Multiply', 2, 'cc']).isEqual(ce.box(['Multiply', 2, 'dc']))
    ).toBe(false);
  });

  test('a call of a host operator is compared by the value it gives', () => {
    const ce = new ComputeEngine();
    ce.declare('F', {
      signature: '(integer) -> real',
      evaluate: ([x]) => ce.number(Math.sqrt(x.re)),
    });
    ce.declare('G', {
      signature: '(integer) -> real',
      evaluate: ([x]) => ce.box(['Sqrt', x]),
    });
    // F gives a float: its square is not exactly 2
    expect(ce.box(['Power', ['F', 2], 2]).isEqual(2)).toBe(false);
    // G gives an exact value
    expect(ce.box(['G', 2]).isEqual(ce.box(['Sqrt', 2]))).toBe(true);
    expect(ce.box(['Power', ['G', 2], 2]).isEqual(2)).toBe(true);
  });

  test('a call of a function with an exact body keeps its exact value', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('t \\mapsto \\frac{t}{2}'));
    ce.assign('s', ce.parse('t \\mapsto \\sqrt{t}^2'));
    expect(ce.box(['g', 3]).isEqual(ce.box(['Rational', 3, 2]))).toBe(true);
    expect(ce.box(['s', 3]).isEqual(3)).toBe(true);
    expect(ce.box(['s', 3]).isLessEqual(3)).toBe(true);
    expect(ce.box(['s', 3]).isGreaterEqual(3)).toBe(true);
    // A symbol whose value is such a call, in a collection under `.N()`
    ce.assign('k', ce.parse('t \\mapsto \\frac{t}{3}'));
    ce.declare('e', { value: ce.box(['k', 1]) });
    const lists = ce.box([
      'Equal',
      ['List', ['Multiply', 3, 'e']],
      ['List', 1],
    ]);
    expect(lists.N().symbol).toBe('True');
    expect(lists.evaluate().symbol).toBe('True');
  });

  test('a function whose value is a point with an integral', () => {
    const ce = engineWithThird();
    ce.assign(
      'g',
      ce.parse('k \\mapsto (\\int_0^1 \\sin(\\sin(k t))\\,dt, 3y)')
    );
    const g3 = ce.box(['g', 3]);
    expect(g3.isEqual(ce.box(['g', 3]))).toBe(true);
    expect(g3.isEqual(ce.box(['g', 7]))).toBe(false);
  });

  test('a NaN or random coordinate is not equal to itself', () => {
    const ce = engineWithThird();
    ce.assign('n', ce.NaN);
    for (const x of ['n', ['Random']] as MathJsonExpression[]) {
      const p = ce.box(['Tuple', x, threeY]);
      expect(p.isEqual(p)).toBe(false);
    }
  });
});

// The value of `N` is a float, also when its operand is exact, so the engine
// tolerance does not apply to an expression that calls it.
describe('a call of N is not an exact operand (CE-4123)', () => {
  test('the width and the upper endpoint of a numeric enclosure', () => {
    const ce = new ComputeEngine();
    const R = ce.box(['Rational', 14, 15]);
    const w = ce.box(['EnclosureWidth', ['N', ['Enclosure', R]]]);
    expect(w.evaluate().re).toBe(1.1102230246251565e-16);
    expect([w.isEqual(0), w.isGreater(0)]).toEqual([false, true]);
    expect(ce.function('Greater', [w, ce.Zero]).evaluate().symbol).toBe('True');
    const h = ce.box(['EnclosureUpper', ['N', ['Enclosure', R]]]);
    expect([h.isEqual(R), h.isGreater(R)]).toEqual([false, true]);
    expect([R.isEqual(h), R.isLess(h)]).toEqual([false, true]);
    expect(ce.function('Greater', [h, R]).evaluate().symbol).toBe('True');
    expect(ce.function('Equal', [h, R]).evaluate().symbol).toBe('False');
  });

  test.each(['N', 'NumericApproximation'])(
    '%s(1/3) + 10^-15 is greater than 1/3',
    (head) => {
      const ce = new ComputeEngine();
      const third = ce.box(['Rational', 1, 3]);
      const x = ce.box(['Add', [head, third], ['Power', 10, -15]]);
      expect([x.isEqual(third), x.isGreater(third)]).toEqual([false, true]);
      expect(ce.function('Equal', [x, third]).evaluate().symbol).toBe('False');
    }
  );

  test('the operators under .N(), and a symbol that holds the call', () => {
    const ce = new ComputeEngine();
    const R = ce.box(['Rational', 14, 15]);
    const h = ce.box(['EnclosureUpper', ['N', ['Enclosure', R]]]);
    expect(ce.function('Equal', [h, R]).N().symbol).toBe('False');
    expect(ce.function('Greater', [h, R]).N().symbol).toBe('True');
    ce.assign('s', h);
    const s = ce.symbol('s');
    expect([s.isEqual(R), s.isGreater(R)]).toEqual([false, true]);
  });

  // The magnitude `N(30)` is multiplied by the exact factor `π/180`.
  test('the sine of an angle whose magnitude calls N', () => {
    const ce = new ComputeEngine();
    const x = ce.box(['Sin', ['Quantity', ['N', 30], 'deg']]);
    expect(x.evaluate().isSame(0.5)).toBe(true);
  });

  test('a constant whose value is a constant with a float value (CE-4367)', () => {
    const ce = new ComputeEngine();
    const float = ce.number({ num: '0.999999999999999999999' });
    ce.declare('c', { type: 'real', isConstant: true, value: float });
    ce.declare('d', {
      type: 'real',
      isConstant: true,
      value: ce.symbol('c'),
    });
    const d = ce.symbol('d');
    expect([d.isEqual(1), d.isLess(1)]).toEqual([false, true]);
    expect(ce.function('Equal', [d, ce.One]).evaluate().symbol).toBe('False');
    expect(ce.function('Less', [d, ce.One]).evaluate().symbol).toBe('True');
    // The value of `Pi` is held until `N()`: it is not a float
    ce.declare('p', { type: 'real', isConstant: true, value: ce.Pi });
    expect(ce.symbol('p').isEqual(ce.Pi)).toBe(true);
  });

  test('the float of an exact number is equal to that number', () => {
    const ce = new ComputeEngine();
    for (const x of [['Rational', 1, 7], 'Pi', ['Sqrt', 2], 3]) {
      const exact = ce.box(x as MathJsonExpression);
      const float = ce.box(['N', exact]);
      expect([float.isEqual(exact), exact.isEqual(float)]).toEqual([
        true,
        true,
      ]);
      expect([float.isLess(exact), float.isGreater(exact)]).toEqual([
        false,
        false,
      ]);
    }
    expect(ce.box(['Floor', ['N', ['Rational', 5, 2]]]).isEqual(2)).toBe(true);
  });
});
