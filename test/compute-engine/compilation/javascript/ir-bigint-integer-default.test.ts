/**
 * `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`, "The `bigint` mode"):
 *
 * - A comparison of quotients by a run-time divisor is exact, with no
 *   division: `(a·d − b·c)·sign(c·d)` compared with 0, a divisor 0 the pole.
 * - A power from 2 to 8 of a quotient is the quotient of the powers.
 * - A name, a parameter or a function result of no declared type is an
 *   integer (a list of numbers of no declared type, a list of integers); a
 *   type that the program declares keeps its lane.
 * - The absent value of a number (`If` with no else, `Which` with no `True`
 *   clause, `Max` and `Min` of an empty list, `Find` with no match) is the
 *   pole NaN.
 * - A bound of `Range` that is not an integer is its floor or its ceiling.
 * - The index arithmetic of a product of ranges is the floor division.
 * - A root tuple of an integer and a boolean.
 * - A comprehension of several clauses whose last range depends on the
 *   indices before it, with `bigint` bounds.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types.js';
import { compileSlice } from '../../../../src/compute-engine/compilation/ir/index.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isFunction,
  isNumber,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';

type Json = unknown;
type Point = Record<string, bigint | number | (bigint | number)[]>;

const ce = new ComputeEngine();
for (const s of ['n', 'm', 'k', 'j']) ce.declare(s, 'integer');
ce.declare('L', 'list<integer>');

function compiled(json: Json, engine = ce): CompilationResult<'javascript'> {
  const r = compile(engine.box(json as never), {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  expect(r.mode).toBe('bigint');
  return r;
}

function declines(json: Json, engine = ce): string {
  try {
    compiled(json, engine);
  } catch (e) {
    return String(e);
  }
  throw new Error(`${JSON.stringify(json)} compiles`);
}

const asBigint = (v: Point[string]) =>
  Array.isArray(v) ? v.map((x) => BigInt(x)) : BigInt(v);

/** The interpreter's value: a bigint, a boolean, `NaN` for NaN, `Missing`
 *  and a value that is not finite, or `undefined` for another value. */
function interpreted(
  json: Json,
  point: Point
): bigint | boolean | number | undefined {
  const subs = Object.fromEntries(
    Object.entries(point).map(([k, v]) => [
      k,
      Array.isArray(v)
        ? ce.box(['List', ...v.map((x) => ce.number(BigInt(x)))])
        : ce.number(BigInt(v)),
    ])
  );
  const r: Expression = ce
    .box(json as never)
    .subs(subs)
    .evaluate();
  if (isSymbol(r, 'True')) return true;
  if (isSymbol(r, 'False')) return false;
  if (isSymbol(r, 'Missing')) return NaN;
  if (isNumber(r) && r.isInteger === true) return toBigint(r)!;
  if (isNumber(r) && (r.isNaN === true || r.isFinite === false)) return NaN;
  return undefined;
}

/** At each point the compiled value is the interpreter's integer or
 *  boolean; where the interpreter has no finite value, a number. */
function agrees(json: Json, points: Point[]) {
  const r = compiled(json);
  for (const p of points) {
    const want = interpreted(json, p);
    expect(want).toBeDefined();
    const args = Object.fromEntries(
      Object.entries(p).map(([k, v]) => [k, asBigint(v)])
    );
    const got = r.run!(args as never);
    if (typeof want === 'number') expect(typeof got).toBe('number');
    else expect(got).toEqual(want);
  }
}

const P64 = 2n ** 64n;

const NIGHTLY = process.env.CE_NIGHTLY === '1';

/** Every point of the grid of `n`, `m`, `k`, `j` in `values`. */
function grid(values: number[], names = ['n', 'm', 'k']): Point[] {
  let points: Point[] = [{}];
  for (const name of names)
    points = points.flatMap((p) => values.map((v) => ({ ...p, [name]: v })));
  return points;
}

describe('bigint mode: a comparison of quotients by a run-time divisor', () => {
  // The standard run takes a sample that has each sign of a divisor and a
  // zero numerator; the nightly run takes the whole grid.
  const values = NIGHTLY ? [-3, -2, -1, 0, 1, 2, 5] : [-2, 0, 1, 3];
  // A divisor 0 is the pole, a number, where the interpreter can give a
  // boolean (below).
  const divisors = (p: Point) => p.m !== 0 && p.j !== 0;

  test.each([
    ['Less'],
    ['LessEqual'],
    ['Greater'],
    ['GreaterEqual'],
    ['Equal'],
    ['NotEqual'],
  ])('%s of n/m and k, and of n/m and k/j, is exact: no division', (h) => {
    const cases: [Json, string[]][] = [
      [[h, ['Divide', 'n', 'm'], 'k'], ['n', 'm', 'k']],
      [
        [h, ['Divide', 'n', 'm'], ['Divide', 'k', 'j']],
        ['n', 'm', 'k', 'j'],
      ],
      [
        [h, ['Add', ['Divide', 'n', 'm'], ['Rational', 1, 2]], 'k'],
        ['n', 'm', 'k'],
      ],
    ];
    for (const [x, names] of cases) {
      expect(compiled(x).code).not.toContain('bexactDiv');
      agrees(x, grid(values, names).filter(divisors));
    }
  });

  test('a divisor 0 is the pole where the interpreter has no finite value', () => {
    const r = compiled(['Less', ['Divide', 'n', 'm'], 3]);
    expect(typeof r.run!({ n: 1n, m: 0n } as never)).toBe('number');
    // `n/0 == m/0` is False in the interpreter: never `true`.
    const eq = compiled(['Equal', ['Divide', 'n', 0], ['Divide', 'm', 0]]);
    expect(typeof eq.run!({ n: 1n, m: 1n } as never)).toBe('number');
  });

  test('a chain reads its middle operand once', () => {
    const x = ['Less', 1, ['Divide', 'n', 'm'], 3];
    const r = compiled(x);
    expect(r.code).not.toContain('bexactDiv');
    // The sign of the divisor, for both pairs.
    expect(r.code.match(/_SYS\.babs\(/g)?.length).toBe(1);
    agrees(x, grid([-7, -1, 0, 2, 5, 7], ['n', 'm']).filter(divisors));
  });

  test('past 2^64', () => {
    agrees(
      ['Less', ['Divide', 'n', 'm'], ['Divide', 'k', 'j']],
      [
        { n: P64 + 1n, m: P64, k: 1, j: 1 },
        { n: P64, m: P64 + 1n, k: 1, j: 1 },
        { n: -(P64 + 1n), m: -P64, k: 1, j: 1 },
      ]
    );
  });

  test('a power from 2 to 8 of a quotient is the quotient of the powers', () => {
    agrees(['Multiply', 4, ['Power', ['Divide', 'n', 2], 2]], grid([-3, 3, 5], ['n']));
    agrees(
      ['Less', ['Power', ['Divide', 'n', 'm'], 2], 2],
      grid([-3, -1, 1, 2, 3], ['n', 'm'])
    );
    agrees(
      ['Equal', ['Power', ['Divide', 'n', 'm'], 3], ['Rational', 27, 8]],
      [
        { n: 3, m: 2 },
        { n: 6, m: 4 },
        { n: -3, m: -2 },
        { n: 3, m: -2 },
      ]
    );
  });
});

/** The compiled value of the Epsil program `source` and the value of the
 *  interpreter, as text; `inputs` are the values of its free names. */
function program(
  source: string,
  inputs: Record<string, unknown> = {}
): { got: string; want: string; result: CompilationResult<'javascript'> } {
  const engine = new ComputeEngine();
  const { ast } = parseSource(source, 'test.epsil', engine);
  resolveLibraryNames(ast!, source, engine);
  const expr = engine.box(ast!);
  const result = compile<'javascript'>(expr, {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  let got: string;
  try {
    got = JSON.stringify(result.run!(inputs as never), (_k, x) =>
      typeof x === 'bigint' ? `${x}` : x
    );
  } catch (e) {
    got = String(e);
  }
  return { got, want: engine.box(ast!).evaluate().toString(), result };
}

function programDeclines(source: string): string {
  try {
    program(source);
  } catch (e) {
    return String(e);
  }
  throw new Error(`${source} compiles`);
}

describe('bigint mode: integer is the type of a value of no declared type', () => {
  test.each([
    [
      'steps(n) = do {\n  let k = 0\n  let m = n\n  while m != 1 {\n    m = m / 2 if m % 2 == 0 else 3m + 1\n    k = k + 1\n  }\n  k\n}\nsteps(27)',
      '"111"',
    ],
    [
      'isLeap(y) = y % 4 == 0 and (y % 100 != 0 or y % 400 == 0)\n[isLeap(2000), isLeap(1900)]',
      '[true,false]',
    ],
    ['square(k) = 2^(k - 1)\nsquare(64)', '"9223372036854775808"'],
    ['f(n) = n * (n + 1) / 2\nf(10)', '"55"'],
    // A recursive function of no declared result: its result is an integer.
    [
      'josephus(n, k) = 1 if n == 1 else (josephus(n - 1, k) + k - 1) % n + 1\n(josephus(41, 3), josephus(5, 2))',
      '["31","3"]',
    ],
    ['fact(n) = 1 if n <= 1 else n * fact(n - 1)\nfact(30)', '"265252859812191058636308480000000"'],
    // Of a list result: a list of integers, also with a block local.
    [
      'quicksort(xs: list<integer>) = xs if length(xs) <= 1 else do {\n  let pivot = first(xs)\n  let others = rest(xs)\n  [\n    ...quicksort(listFrom(filter(others, x => x < pivot))),\n    pivot,\n    ...quicksort(listFrom(filter(others, x => x >= pivot))),\n  ]\n}\nquicksort([3, 1, 4, 1, 5, 9, 2, 6])',
      '["1","1","2","3","4","5","6","9"]',
    ],
    // A parameter of no declared type takes the shape of its argument.
    ['total(L) = sum(L)\ntotal([1, 2, 3])', '"6"'],
    ['h(x) = x * 2\n(h(3), h([1, 2]))', '["6",["2","4"]]'],
    // A parameter whose inferred type is a union with a collection.
    [
      'd(n) = sum(divisors(n)) - n\nisA(n) = do {\n  let m = d(n)\n  m != n and d(m) == n\n}\n(isA(220), isA(221))',
      '[true,false]',
    ],
  ])('%s', (source, value) => {
    const { got, want, result } = program(source);
    expect(got).toBe(value);
    expect(result.mode).toBe('bigint');
    expect(want).not.toMatch(/Error/);
  });

  test('a quotient that is not an integer throws, where the interpreter gives a rational', () => {
    const { got, want } = program('q(n) = n / 2\nq(7)');
    expect(got).toMatch(/RangeError/);
    expect(want).toBe('7/2');
  });

  test('a free name of no declared type is an integer input, and the report says so', () => {
    const { got, result } = program('n * (n + 1) / 2', { n: P64 });
    expect(got).toBe(`"${(P64 * (P64 + 1n)) / 2n}"`);
    expect(result.freeSymbols).toEqual(['n']);
    expect(result.freeSymbolTypes?.n).toMatchObject({
      type: 'integer',
      provenance: 'inferred',
    });
    expect(result.code).toContain('BigInt(_.n)');
  });

  test('a free name of no declared type in the API', () => {
    const engine = new ComputeEngine();
    const r = compiled(['Add', ['Power', 'a', 2], 'b'], engine);
    expect(r.run!({ a: 3n, b: -1n } as never)).toBe(8n);
    expect(r.freeSymbolTypes?.a?.type).toBe('integer');
  });

  test('a real use declines, and a declared real, number or rational keeps its lane', () => {
    expect(programDeclines('h(x) = sqrt(x)\nh(4)')).toMatch(/Sqrt/);
    expect(programDeclines('x + 1.5')).toMatch(/not an integer/);
    expect(programDeclines('h(x: real) = x + 1\nh(4)')).toMatch(/real value/);
    expect(programDeclines('h(x: number) = x + 1\nh(4)')).toMatch(/bigint/);
    expect(programDeclines('h(x: rational) = x + 1\nh(4)')).toMatch(/bigint/);
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    expect(declines(['Add', 'x', 1], engine)).toMatch(/real value/);
  });

  test('a recursive function whose body is not an integer declines', () => {
    expect(
      programDeclines('half(n) = 0 if n == 0 else half(n - 1) + 1/2\nhalf(4)')
    ).toMatch(/not an integer/);
    const reversed = (type: string, last: string) =>
      `r(xs: ${type}) = xs if length(xs) <= 1 else do {\n  let p = first(xs)\n  [...r(rest(xs)), ${last}]\n}\nr([3, 1, 4])`;
    expect(programDeclines(reversed('list<integer>', '1.5'))).toMatch(
      /not an integer/
    );
    expect(programDeclines(reversed('list<number>', 'p'))).toMatch(
      /a real value/
    );
    // A quotient that is not an integer throws, as everywhere in the mode.
    expect(program(reversed('list<integer>', 'p / 2')).got).toMatch(
      /RangeError/
    );
  });

  test('other modes keep a real input', () => {
    const engine = new ComputeEngine();
    const r = compile(engine.box(['Add', 'a', 1] as never)) as CompilationResult<'javascript'>;
    expect(r.freeSymbolTypes?.a?.type).not.toBe('integer');
    expect(r.run!({ a: 0.5 } as never)).toBe(1.5);
  });
});

describe('bigint mode: the absent value of a number is the pole NaN', () => {
  test('If with no else, Which with no True clause', () => {
    const points = grid([-2, 0, 3], ['n']);
    agrees(['If', ['Greater', 'n', 0], ['Add', 'n', 1]], points);
    agrees(['Add', ['If', ['Greater', 'n', 0], 'n'], 1], points);
    agrees(['Which', ['Greater', 'n', 0], 1, ['Less', 'n', 0], -1], points);
    expect(compiled(['If', ['Greater', 'n', 0], 'n']).code).toContain(
      '_SYS.babsent()'
    );
  });

  test('Max and Min of a list, empty or not', () => {
    for (const L of [[], [3], [1, -5, 2], [P64, -P64]])
      for (const n of [-7, 9]) {
        agrees(['Max', 'L'], [{ L }]);
        agrees(['Min', 'L'], [{ L }]);
        agrees(['Max', 'L', 'n'], [{ L, n }]);
      }
    agrees(['Max', ['PrimeFactors', 600851475143]], [{}]);
  });

  test('Find with no match', () => {
    const x = ['Find', 'L', ['Function', ['Greater', 'x', 3], 'x']];
    for (const L of [[], [1, 2], [1, 5, 7]]) agrees(x, [{ L }]);
    agrees(['Find', ['Range', 1, 'n'], ['Function', ['Greater', 'x', 3], 'x']], [
      { n: 2 },
      { n: 9 },
    ]);
  });

  test('the discharges keep declining', () => {
    expect(declines(['Coalesce', ['If', ['Greater', 'n', 0], 'n'], 3])).toMatch(
      /isnan/
    );
    expect(declines(['IsMissing', ['If', ['Greater', 'n', 0], 'n']])).toMatch(
      /isnan/
    );
  });
});

describe('bigint mode: a Range bound that is not an integer', () => {
  test.each([
    [['Range', 'n', ['Divide', 'm', 2]]],
    [['Range', 'n', ['Divide', 'm', 2], 1]],
    [['Range', 'n', ['Divide', 'm', 2], -1]],
    [['Range', 'n', ['Divide', 'm', 3], 2]],
    [['Range', 'n', ['Divide', 'm', 3], -2]],
    [['Range', 'n', ['Divide', 'm', -3]]],
  ])('%j is the interpreter’s list on a grid of signs', (x) => {
    const r = compiled(x);
    for (let n = -6; n <= 6; n += 3)
      for (let m = -13; m <= 13; m++) {
        const want = ce
          .box(x as never)
          .subs({ n: ce.number(n), m: ce.number(m) })
          .evaluate();
        const list = Array.from(want.each(), (e) => toBigint(e));
        expect(r.run!({ n: BigInt(n), m: BigInt(m) } as never)).toEqual(list);
      }
  });
});

describe('bigint mode: the corpus programs that this change compiles', () => {
  test.each([
    // A product of ranges: its index arithmetic is the floor division.
    ['length(unique([a^b for a in 2..30, b in 2..30]))', '"755"'],
    // A root tuple of integers and a boolean, a `Find` that matches.
    [
      'let a = find(1..332, a => (500000 - 1000a) % (1000 - a) == 0)\nlet b = (500000 - 1000a) / (1000 - a)\nlet c = 1000 - a - b\n(a, b, c, a * b * c, a^2 + b^2 == c^2)',
      '["200","375","425","31875000",true]',
    ],
    // Project Euler 33: a comparison of quotients by run-time divisors.
    [
      'pe33() = do {\n  let k = 0\n  for a in 1..9 {\n    for b in 1..9 {\n      for c in 1..9 {\n        if (10a + b) / (10b + c) == a / c and a != b {\n          k = k + 1\n        }\n      }\n    }\n  }\n  k\n}\npe33()',
      '"4"',
    ],
  ])('%s', (source, value) => {
    const { got, want } = program(source);
    expect(got).toBe(value);
    expect(want).not.toMatch(/Error/);
  });
});

describe('bigint mode: a name of no declaration is an integer, whatever reads it', () => {
  /** The expressions over `n` and `m`, each read by another operator. */
  const READERS: Json[] = [
    ['Greater', 'n', 5],
    ['Greater', ['Add', 'n', 0], 5],
    ['Less', 'n', ['Rational', 7, 2]],
    ['Equal', 'n', 'm'],
    ['Greater', ['Add', 'n', 'm'], 5],
    ['Equal', ['Mod', 'n', 2], 0],
    ['If', ['Greater', 'n', 5], 'n', 0],
    ['If', ['Greater', 'n', 5], ['Add', 'n', 1], 0],
    ['If', ['Greater', 'n', 5], 'n'],
    ['Max', 'n', 'm'],
    ['Min', 'n', 'm'],
    ['GCD', 'n', 'm'],
    ['LCM', 'n', 'm'],
    ['And', ['Greater', 'n', 2], ['Greater', 'm', 2]],
    ['Sum', 'k', ['Limits', 'k', 1, 'n']],
    ['Product', 'k', ['Limits', 'k', 1, 'n']],
    ['List', 'n', 'm'],
    'n',
    ['Abs', 'n'],
    ['Negate', 'n'],
    ['Sign', 'n'],
    ['Factorial', 'n'],
    ['IsPrime', 'n'],
    ['IsEven', 'n'],
    ['Divide', ['Multiply', 'n', ['Add', 'n', 1]], 2],
    ['Less', ['Divide', 'n', 'm'], 3],
    ['Length', ['Range', 1, ['Divide', 'n', 2]]],
    ['Power', 'n', 2],
    ['Power', 2, 'n'],
    ['Floor', ['Divide', 'n', 'm']],
    ['Mod', 'n', 'm'],
    ['Binomial', 'n', 'm'],
    ['Which', ['Less', 'n', 0], -1, ['Greater', 'n', 0], 1, 'True', 0],
    ['Less', 0, 'n', 'm'],
    ['Tuple', 'n', ['Greater', 'n', 'm']],
  ];
  const POINTS = [
    { n: 0, m: 1 },
    { n: 6, m: 4 },
    { n: -3, m: 7 },
    { n: 9, m: -2 },
  ];

  const declared = new ComputeEngine();
  for (const s of ['n', 'm']) declared.declare(s, 'integer');

  const plain = (x: unknown): unknown =>
    Array.isArray(x) ? x.map(plain) : typeof x === 'bigint' ? `${x}n` : x;

  test.each(READERS.map((x) => [JSON.stringify(x), x]))(
    '%s gives the values of the names declared integer',
    (_, x) => {
      const r = compiled(x, new ComputeEngine());
      const d = compiled(x, declared);
      expect(r.freeSymbolTypes?.n?.type).toBe('integer');
      expect(r.code).toBe(d.code);
      for (const p of POINTS) {
        const args = { n: BigInt(p.n), m: BigInt(p.m) };
        let want: unknown;
        try {
          want = plain(d.run!(args as never));
        } catch (e) {
          want = String(e);
        }
        let got: unknown;
        try {
          got = plain(r.run!(args as never));
        } catch (e) {
          got = String(e);
        }
        expect(got).toEqual(want);
      }
    }
  );

  test.each([
    [['Greater', 'n', 5], { n: 6 }],
    [['Less', 'n', ['Rational', 7, 2]], { n: 3 }],
    [['Equal', 'n', 'm'], { n: 2, m: 2 }],
    [['If', ['Greater', 'n', 5], 'n', 0], { n: 9 }],
    [['Max', 'n', 'm'], { n: P64, m: 3 }],
    [['GCD', 'n', 'm'], { n: 12, m: 18 }],
    [['And', ['Greater', 'n', 2], ['Greater', 'm', 2]], { n: 3, m: 1 }],
    [['Sum', 'k', ['Limits', 'k', 1, 'n']], { n: 100 }],
    [['Abs', 'n'], { n: -P64 }],
    ['n', { n: P64 }],
  ] as [Json, Point][])('%j at %j is the value of evaluate()', (x, p) => {
    const r = compiled(x, new ComputeEngine());
    const args = Object.fromEntries(
      Object.entries(p).map(([k, v]) => [k, asBigint(v)])
    );
    expect(r.run!(args as never)).toEqual(interpreted(x, p));
  });

  test('a use that makes a name a boolean or a list keeps that type', () => {
    const engine = () => new ComputeEngine();
    const r = compiled(['And', 'p', 'q'], engine());
    expect(r.freeSymbolTypes?.p?.type).toBe('boolean');
    expect(r.run!({ p: true, q: false } as never)).toBe(false);
    expect(compiled(['Not', 'p'], engine()).run!({ p: false } as never)).toBe(
      true
    );
    // As in the other modes: `If(p, 1, 2)` gives `p` no boolean type, and
    // `Length(L)`, `At(L, 2)` and `Sum(L)` give `L` a type of no settled
    // shape.
    expect(declines(['If', 'p', 1, 2], engine())).toMatch(/not a boolean/);
    for (const x of [['Length', 'L'], ['At', 'L', 2], ['Sum', 'L']])
      expect(declines(x, engine())).toMatch(/the input `L` of type/);
  });
});

describe('bigint mode: an unannotated parameter of a root function literal', () => {
  const lambda = (json: Json) => compiled(json, new ComputeEngine());

  test('is an integer, as the parameter of a named function', () => {
    const one = lambda(['Function', ['Add', 'x', 1], 'x']);
    expect(one.calling).toBe('lambda');
    expect(one.run!(P64 as never)).toBe(P64 + 1n);
    const two = lambda(['Function', ['Multiply', 'x', 'y'], 'x', 'y']);
    expect(
      (two.run as unknown as (...a: bigint[]) => unknown)(5n, -7n)
    ).toBe(-35n);
    const test = lambda(['Function', ['Greater', 'x', 3], 'x']);
    expect(test.run!(5n as never)).toBe(true);
  });

  test('a parameter read as a list is not an integer: it declines, as in the other modes', () => {
    const x = ['Function', ['Sum', 'L'], 'L'];
    expect(declines(x, new ComputeEngine())).toMatch(
      /the parameter `L` of no declared type, read as `collection`/
    );
    expect(() =>
      compile(new ComputeEngine().box(x as never), { fallback: false })
    ).toThrow(/read as `collection`/);
  });
});

describe('bigint mode: the sign division of a comparison stays behind its guard', () => {
  // The sign of the divisor is a `floordiv.int`, which throws the pole at
  // a divisor 0: no pass may evaluate it before the guard `m != 0`.
  test.each([
    [['And', ['NotEqual', 'm', 0], ['Less', ['Divide', 'n', 'm'], 3]]],
    [['If', ['NotEqual', 'm', 0], ['Less', ['Divide', 'n', 'm'], 3], 'False']],
  ])('%j at m = 0 is false', (x) => {
    const r = compiled(x);
    expect(r.run!({ n: 5n, m: 0n } as never)).toBe(false);
    expect(interpreted(x, { n: 5, m: 0 })).toBe(false);
    agrees(x, grid([-4, -1, 0, 2, 7], ['n', 'm']));
  });
});

/** A value of compiled code with each `bigint` as its digits; a `number`
 *  is marked with `#`, so that it never equals an integer of the
 *  interpreter. */
const digits = (x: unknown): unknown =>
  typeof x === 'bigint'
    ? String(x)
    : typeof x === 'number'
      ? `#${x}`
      : Array.isArray(x)
        ? x.map(digits)
        : x;

/** The interpreter's value in the terms of `digits()`: a list or a tuple
 *  is the array of its elements. */
const engineDigits = (e: Expression): unknown =>
  isNumber(e) && e.isInteger === true
    ? String(toBigint(e))
    : isFunction(e, 'List') || isFunction(e, 'Tuple')
      ? e.ops.map(engineDigits)
      : e.isFiniteCollection === true
        ? [...e.each()].map(engineDigits)
        : e.toString();

/** The Epsil program `source` compiles in the mode, and its value, with
 *  the passes and with none, is the interpreter's. The code with the
 *  passes. */
function sameValue(source: string): string {
  const box = () => {
    const engine = new ComputeEngine();
    const { ast } = parseSource(source, 'test.epsil', engine);
    resolveLibraryNames(ast!, source, engine);
    const e = engine.box(ast!);
    return isFunction(e, 'Program') ? engine._fn('Block', e.ops) : e;
  };
  const r = compile<'javascript'>(box(), {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  const plain = compileSlice(box(), {
    target: 'javascript',
    mode: 'bigint',
    passes: false,
  });
  const want = engineDigits(box().evaluate());
  expect(digits(r.run!({} as never))).toEqual(want);
  expect(digits(plain.run({}))).toEqual(want);
  return r.code;
}

describe('bigint mode: a comprehension whose last range depends on an earlier index', () => {
  test('Project Euler 4 (corpus): the value that the program states', () => {
    const source = readFileSync(
      join(
        __dirname,
        '../../../epsil/corpus/euler/004-largest-palindrome-product.epsil'
      ),
      'utf8'
    );
    expect(source).toMatch(/^\/\/ ➔ 906609$/m);
    const { got, result } = program(source);
    expect(got).toBe('"906609"');
    expect(result.code).toMatch(/_SYS\.brangeCount/);
  });

  test('a range empty for some outer index, reversed, of one element, and an empty outer range', () => {
    sameValue(`
      f(n, m) = [a * b for a in 1..n, b in a..m]
      g(n) = [a * b for a in 1..n, b in n..a]
      h(n) = [a * b for a in 1..n, b in a..a]
      (f(4, 4), f(4, 2), f(0, 4), f(4, 1), f(-2, 3), g(4), g(1), h(3))`);
  });

  test('bounds beyond 2^53', () => {
    sameValue('[a * b for a in 2^70..2^70 + 2, b in a..2^70 + 2]');
    sameValue('[b - a for a in -(2^60)..-(2^60) + 1, b in a..a + 2]');
  });

  test('three clauses, a pair element and a guard of the last clause', () => {
    sameValue(`
      ([a * b * c for a in 1..3, b in 1..3, c in b..3],
       [(a, b) for a in 1..3, b in a..3],
       [(a, b) for a in 1..3, b in a..3 if a + b > 3],
       [a + b for a in 1..5, b in a..5 if isPrime(a + b)],
       [a + b for a in 1..5, b in 1..5 if isPrime(a + b)])`);
  });

  test('a dependent clause that is not the last one declines, as in the default mode', () => {
    expect(
      programDeclines('[a * b for a in 1..3, b in a..3, c in 1..2]')
    ).toMatch(/unsupported dependent source/);
  });
});
