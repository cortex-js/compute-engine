/**
 * `mode: 'bigint'`: the values that might not be integers compile, with a
 * check at run time (`docs/COMPILATION-MODEL.md`, "The `bigint` mode"). A
 * value that is not an integer throws a `RangeError`; every other value is
 * the interpreter's.
 *
 * - `Power` of any integer exponent (`_SYS.bpow` reads a negative one), and
 *   a literal exponent from 2 to 8 by squaring.
 * - A quotient of integers is one checked exact division
 *   (`_SYS.bexactDiv`), over the common denominator of a whole sum.
 * - `Ceil`, `Round` and `Truncate` of a quotient by a run-time divisor, and
 *   the four roundings of the square root of an integer.
 * - A comparison with a rational constant.
 * - A quotient as a bound of a `Sum` or a `Product` is its floor.
 * - The corpus witnesses, as Epsil programs.
 */

import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isNumber,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';

type Json = unknown;
type Point = Record<string, bigint | number>;

const ce = new ComputeEngine();
for (const s of ['n', 'm', 'k', 'j']) ce.declare(s, 'integer');
ce.declare('x', 'real');

function compiled(json: Json): CompilationResult<'javascript'> {
  const r = compile(ce.box(json as never), {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  expect(r.mode).toBe('bigint');
  return r;
}

/** The interpreter's value: a bigint, a boolean, or `undefined` for a
 *  number that is not an integer (a rational, a pole) or another value. */
function interpreted(json: Json, point: Point): bigint | boolean | undefined {
  const subs = Object.fromEntries(
    Object.entries(point).map(([k, v]) => [k, ce.number(BigInt(v))])
  );
  const r: Expression = ce
    .box(json as never)
    .subs(subs)
    .evaluate();
  if (isSymbol(r, 'True')) return true;
  if (isSymbol(r, 'False')) return false;
  if (isNumber(r) && r.isInteger === true) return toBigint(r)!;
  return undefined;
}

/** At each point, the compiled value is the interpreter's integer or
 *  boolean, or a `RangeError` where the interpreter's value is a number
 *  that is not an integer (`throws`). */
function agrees(json: Json, points: Point[], throws: Point[] = []) {
  const r = compiled(json);
  for (const p of points) {
    const want = interpreted(json, p);
    expect(want).toBeDefined();
    expect(r.run!(p as never)).toEqual(want);
  }
  for (const p of throws) {
    expect(interpreted(json, p)).toBeUndefined();
    expect(() => r.run!(p as never)).toThrow(RangeError);
  }
}

const P64 = 2n ** 64n;
const P70 = 2n ** 70n;

describe('bigint mode: Power of any integer exponent', () => {
  test('a run-time exponent: a negative one gives the value at base ±1, the pole at 0, a RangeError elsewhere', () => {
    const r = compiled(['Power', 'n', 'm']);
    expect(r.code).toContain('_SYS.bpow');
    agrees(
      ['Power', 'n', 'm'],
      [
        { n: 3, m: 40 },
        { n: -1, m: -3 },
        { n: 1, m: -7 },
        { n: -2, m: 0 },
        { n: P64 + 1n, m: 2 },
      ],
      [
        { n: 2, m: -1 },
        { n: -3, m: -2 },
      ]
    );
    // `0^(-1)` is `~oo` in the interpreter: the pole.
    expect(r.run!({ n: 0, m: -1 } as never)).toBe(Infinity);
  });

  test('2^(k - 1), 2^Mod(n, 5) and a Sum of 2^k', () => {
    agrees(
      ['Power', 2, ['Subtract', 'k', 1]],
      [{ k: 1 }, { k: 64 }, { k: 100 }],
      [{ k: 0 }]
    );
    agrees(['Power', 2, ['Mod', 'n', 5]], [{ n: 9 }, { n: -1 }]);
    agrees(
      ['Sum', ['Power', 2, 'k'], ['Limits', 'k', 0, 'n']],
      [{ n: 0 }, { n: 63 }, { n: 70 }]
    );
    agrees(
      ['Sum', ['Power', 'k', 'k'], ['Limits', 'k', 1, 'n']],
      [{ n: 1 }, { n: 30 }]
    );
  });

  test('a literal exponent from 2 to 8 is a product, a larger one bpow', () => {
    for (const k of [2, 3, 5, 8]) {
      const r = compiled(['Power', 'n', k]);
      expect(r.code).not.toContain('bpow');
      agrees(['Power', 'n', k], [{ n: -3 }, { n: 0 }, { n: P70 + 3n }]);
    }
    expect(compiled(['Power', 'n', 9]).code).toContain('_SYS.bpow');
    agrees(['Power', 'n', 9], [{ n: -3 }, { n: P64 }]);
    // `(-1)^j` keeps its form of a parity.
    expect(compiled(['Power', -1, 'j']).code).not.toContain('bpow');
  });
});

describe('bigint mode: a quotient is one checked exact division', () => {
  const big = P64 * 3n + 1n;
  test('the canonical forms of the sums of the corpus are exact where the value is an integer', () => {
    const odd = [{ n: 5 }, { n: -7 }, { n: 0 }, { n: big }, { n: P70 + 1n }];
    for (const x of [
      ['Divide', ['Multiply', 'n', ['Add', 'n', 1]], 2],
      ['Divide', ['Add', ['Power', 'n', 2], 'n'], 2],
      ['Divide', ['Subtract', ['Multiply', 3, ['Power', 'n', 2]], 'n'], 2],
      [
        'Divide',
        ['Multiply', 'n', ['Add', 'n', 1], ['Add', ['Multiply', 2, 'n'], 1]],
        6,
      ],
    ]) {
      expect(compiled(x).code).toContain('_SYS.bexactDiv');
      agrees(x, odd);
    }
  });

  test('a sum of quotients by constants is one quotient over their common denominator', () => {
    agrees(
      ['Divide', ['Add', 'n', 'm'], 2],
      [
        { n: 5, m: 3 },
        { n: big, m: 1 },
      ],
      [{ n: 5, m: 2 }]
    );
    agrees(
      ['Add', ['Divide', 'n', 2], ['Rational', 1, 2]],
      [{ n: 5 }, { n: -1 }],
      [{ n: 4 }]
    );
    // `n/2 + m/3` is the one quotient `(3n + 2m)/6`.
    agrees(
      ['Add', ['Divide', 'n', 2], ['Divide', 'm', 3]],
      [
        { n: 2, m: 3 },
        { n: -4, m: 6 },
      ],
      [
        { n: 1, m: 1 },
        { n: 3, m: 3 },
      ]
    );
  });

  test('a quotient by a run-time divisor', () => {
    agrees(
      ['Divide', 'n', 'm'],
      [
        { n: 6, m: 3 },
        { n: -6, m: 3 },
        { n: 6, m: -3 },
        { n: P70, m: 2 },
      ],
      [
        { n: 7, m: 2 },
        { n: -1, m: 3 },
      ]
    );
    agrees(
      ['Divide', ['Binomial', ['Multiply', 2, 'n'], 'n'], ['Add', 'n', 1]],
      [{ n: 0 }, { n: 5 }, { n: 40 }, { n: 100 }]
    );
    agrees(
      [
        'Divide',
        ['Factorial', 'n'],
        [
          'Multiply',
          ['Factorial', 'k'],
          ['Factorial', ['Subtract', 'n', 'k']],
        ],
      ],
      [
        { n: 30, k: 7 },
        { n: 100, k: 50 },
        { n: 5, k: 0 },
      ]
    );
    // `n/m + k/j` is one quotient `(n·j + k·m)/(m·j)`: at n = k = 1,
    // m = j = 2 its value is 1, although `1/2` is not an integer.
    const two = ['Add', ['Divide', 'n', 'm'], ['Divide', 'k', 'j']];
    expect(compiled(two).code.match(/bexactDiv/g)).toHaveLength(1);
    agrees(
      two,
      [
        { n: 1, m: 2, k: 1, j: 2 },
        { n: 4, m: 2, k: 3, j: 3 },
        { n: 1, m: -2, k: 1, j: 2 },
      ],
      [{ n: 1, m: 3, k: 1, j: 2 }]
    );
    expect(compiled(two).run!({ n: 1, m: 0, k: 1, j: 2 } as never)).toBe(
      Infinity
    );
  });

  test('a zero divisor is the pole of the division', () => {
    const r = compiled(['Divide', 'n', 'm']);
    expect(r.run!({ n: 7, m: 0 } as never)).toBe(Infinity);
    expect(r.run!({ n: 0, m: 0 } as never)).toBeNaN();
  });

  test('the RangeError names the quotient', () => {
    expect(() =>
      compiled(['Divide', ['Multiply', 'n', 'm'], 2]).run!({
        n: 7,
        m: 3,
      } as never)
    ).toThrow('The quotient 21/2 is not an integer (the bigint mode)');
  });

  test('a quotient under another operator, and in an arm', () => {
    agrees(
      ['Mod', ['Divide', ['Multiply', 'n', ['Add', 'n', 1]], 2], 7],
      [{ n: 6 }, { n: big }]
    );
    agrees(['Max', ['Divide', 'n', 2], 'm'], [{ n: 4, m: 1 }]);
    // The arm that is not taken is not evaluated.
    agrees(
      ['If', ['Greater', 'n', 0], ['Divide', 'n', 2], 'm'],
      [
        { n: 4, m: 1 },
        { n: -3, m: 1 },
      ],
      [{ n: 3, m: 1 }]
    );
  });

  test('a value that is never an integer declines', () => {
    expect(() => compiled(['Rational', 1, 2])).toThrow(
      /a number that is not an integer/
    );
    expect(() => compiled(['Divide', 'x', 2])).toThrow(/bigint/);
    // `(3n + 1)/3` at every `n`.
    expect(() => compiled(['Add', 'n', ['Rational', 1, 3]])).toThrow(
      /a sum that is not an integer at any value of its operands/
    );
  });
});

describe('bigint mode: Ceil, Round and Truncate of a quotient', () => {
  const grid = [-7, -6, -5, -1, 0, 1, 5, 6, 7].flatMap((n) =>
    [-3, -2, -1, 1, 2, 3].map((m) => ({ n, m }))
  );
  const big = [
    { n: P70 + 5n, m: 7 },
    { n: -(P70 + 5n), m: -7 },
  ];
  test.each(['Floor', 'Ceil', 'Round', 'Truncate'])(
    '%s(n/m) by a run-time divisor',
    (f) => {
      agrees([f, ['Divide', 'n', 'm']], [...grid, ...big]);
      const r = compiled([f, ['Divide', 'n', 'm']]);
      expect(r.code).not.toContain('bexactDiv');
      expect(r.run!({ n: 7, m: 0 } as never)).toBe(Infinity);
    }
  );

  test('the ties of Round are away from zero, as the interpreter rounds', () => {
    const r = compiled(['Round', ['Divide', 'n', 'm']]);
    expect(r.run!({ n: 5, m: 2 } as never)).toBe(3n);
    expect(r.run!({ n: -5, m: 2 } as never)).toBe(-3n);
    expect(r.run!({ n: 5, m: -2 } as never)).toBe(-3n);
    expect(r.run!({ n: 7, m: 2 } as never)).toBe(4n);
  });

  test('a rounding of a sum of quotients', () => {
    agrees(
      ['Floor', ['Add', ['Divide', 'n', 'm'], 1]],
      [
        { n: 7, m: 2 },
        { n: -7, m: 2 },
        { n: 7, m: -2 },
      ]
    );
    agrees(
      ['Round', ['Subtract', ['Divide', 'n', 'm'], ['Divide', 'k', 'j']]],
      [
        { n: 7, m: 2, k: 1, j: -3 },
        { n: -5, m: 2, k: 0, j: 1 },
      ]
    );
    for (const f of ['Floor', 'Ceil', 'Round', 'Truncate'])
      agrees(
        [f, ['Add', ['Divide', 'n', 2], ['Divide', 'm', 3]]],
        [
          { n: 1, m: 1 },
          { n: -1, m: -1 },
          { n: 5, m: -4 },
          { n: P70, m: 1 },
        ]
      );
  });
});

describe('bigint mode: the roundings of a square root', () => {
  const points = [0, 1, 2, 3, 4, 6, 7, 15, 16, 17, 20, 21, 99, 100].map(
    (n) => ({ n })
  );
  const big = [{ n: P70 }, { n: P70 + 1n }, { n: (P64 + 1n) ** 2n - 1n }];
  test.each(['Floor', 'Ceil', 'Round', 'Truncate'])('%s(Sqrt(n))', (f) => {
    const r = compiled([f, ['Sqrt', 'n']]);
    expect(r.code).toContain('_SYS.bint.integersqrt');
    agrees([f, ['Sqrt', 'n']], [...points, ...big]);
    // The interpreter leaves the rounding of an imaginary root
    // unevaluated: the pole NaN.
    expect(r.run!({ n: -5 } as never)).toBeNaN();
  });

  test('Sqrt elsewhere declines', () => {
    expect(() => compiled(['Sqrt', 'n'])).toThrow(/bigint/);
  });
});

describe('bigint mode: a comparison with a rational constant', () => {
  test.each([
    ['Less', 'n', ['Rational', 7, 2]],
    ['LessEqual', 'n', ['Rational', 7, 2]],
    ['Greater', 'n', ['Rational', 7, 2]],
    ['GreaterEqual', 'n', ['Rational', 7, 2]],
    ['Less', 'n', ['Rational', -7, 2]],
    ['Equal', 'n', ['Rational', 1, 2]],
    ['NotEqual', 'n', ['Rational', 1, 2]],
    ['Less', ['Divide', ['Add', 'n', 1], 2], 'm'],
    ['Less', 0, 'n', ['Rational', 7, 2]],
  ])('%s', (...json) => {
    const r = compiled(json);
    expect(r.code).not.toContain('bexactDiv');
    agrees(
      json,
      [-4, -3, 0, 1, 3, 4].map((n) => ({ n, m: 2 }))
    );
  });

  test('the operand is still evaluated: a pole', () => {
    const r = compiled(['Equal', ['Mod', 'n', 'm'], ['Rational', 1, 2]]);
    expect(r.run!({ n: 3, m: 2 } as never)).toBe(false);
    expect(r.run!({ n: 3, m: 0 } as never)).toBeNaN();
  });
});

describe('bigint mode: a quotient as a bound of a Sum or a Product is its floor', () => {
  test('Sum(i, i = 1..n/2), Sum(i, i = n/2..3), Product(i, i = 1..n/m)', () => {
    agrees(
      ['Sum', 'i', ['Limits', 'i', 1, ['Divide', 'n', 2]]],
      [{ n: 5 }, { n: 6 }, { n: -5 }, { n: 0 }]
    );
    agrees(
      ['Sum', 'i', ['Limits', 'i', ['Divide', 'n', 2], 3]],
      [{ n: 1 }, { n: -3 }]
    );
    agrees(
      ['Product', 'i', ['Limits', 'i', 1, ['Divide', 'n', 'm']]],
      [
        { n: 9, m: 2 },
        { n: 20, m: 3 },
      ]
    );
  });
});

describe('bigint mode: the corpus witnesses', () => {
  /** The compiled value of the Epsil program `source` and the value of the
   *  interpreter, as text. */
  const both = (source: string): [string, string] => {
    const engine = new ComputeEngine();
    const { ast } = parseSource(source, 'test.epsil', engine);
    resolveLibraryNames(ast!, source, engine);
    const expr = engine.box(ast!);
    const f = compile<'javascript'>(expr, {
      mode: 'bigint',
      fallback: false,
    } as never);
    let got: string;
    try {
      got = JSON.stringify(f.run!({} as never), (_k, x) =>
        typeof x === 'bigint' ? `${x}` : x
      );
    } catch (e) {
      got = String(e);
    }
    return [got, engine.box(ast!).evaluate().toString()];
  };

  test.each([
    ['squareOfSum(n: integer) = sum(1..n)^2\nsquareOfSum(100)', '"25502500"'],
    [
      'triangle(n: integer) = n * (n + 1) / 2\ntriangle(1000000007)',
      '"500000007500000028"',
    ],
    [
      'function half(n: integer) -> integer { n / 2 }\n[half(10), half(-10)]',
      '["5","-5"]',
    ],
    [
      'square(k: integer) = 2^(k - 1)\n1..64 |> square |> sum',
      '"18446744073709551615"',
    ],
    [
      'function steps(n: integer) -> integer { let k = 0; let m = n; while m != 1 { m = m / 2 if m % 2 == 0 else 3m + 1; k = k + 1 }; k }\nsteps(27)',
      '"111"',
    ],
    [
      'isArmstrong(n: integer) = do { let ds = integerDigits(n); let k = length(ds); sum(map(d => d^k, ds)) == n }\n[isArmstrong(153), isArmstrong(154), isArmstrong(9474)]',
      '[true,false,true]',
    ],
    ['sum(k^k, (k, 1, 1000)) % 10^10', '"9110846700"'],
    ['sum(map(n => n^n, 1..1000)) % 10^10', '"9110846700"'],
    [
      'isPrimeByTrial(n: integer) = n >= 2 and all(2..floor(sqrt(n)), d => n % d != 0)\n[isPrimeByTrial(97), isPrimeByTrial(91), isPrimeByTrial(2), isPrimeByTrial(1)]',
      '[true,false,true,false]',
    ],
  ])('%s', (source, value) => {
    const [got, interpreter] = both(source);
    expect(got).toBe(value);
    // The same values, as the interpreter writes them.
    expect(interpreter).toBe(
      value
        .replace(/"/g, '')
        .replace(/true/g, '"True"')
        .replace(/false/g, '"False"')
    );
  });

  test('half(7) throws a RangeError, where the interpreter gives an error', () => {
    const [got, interpreter] = both(
      'function half(n: integer) -> integer { n / 2 }\nhalf(7)'
    );
    expect(got).toBe(
      'RangeError: The quotient 7/2 is not an integer (the bigint mode)'
    );
    expect(interpreter).toMatch(/^Error\(ErrorCode\("incompatible-type", "integer"/);
  });
});
