/**
 * The string lane in `mode: 'bigint'` (`compilation/ir/README.md`, "The
 * `bigint` mode" and "The string lane"): a text is a JavaScript string, as
 * in the default mode, and an integer is a `bigint`. Each text operator is
 * compared with the interpreter, at the boundaries with an integer: an
 * integer that a text operator gives (a length, an order, a code point, a
 * parsed numeral), one that it reads (a count, a width, an index, a base),
 * and one that it prints (`String`, `IntegerString`), also far beyond
 * 2^53. Then the declines that remain.
 */

import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isFunction,
  isNumber,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';
import { compileSlice } from '../../../../src/compute-engine/compilation/ir/index.js';

type Json = unknown;
type Vars = Record<string, unknown>;

const ce = new ComputeEngine();
ce.declare('s', 'string');
ce.declare('t', 'string');
ce.declare('n', 'integer');
ce.declare('m', 'integer');
ce.declare('i', 'integer');
ce.declare('L', 'list<string>');
ce.declare('J', 'list<integer>');

const str = (s: string) => ({ str: s });
const fn = (body: Json, ...params: string[]) => ['Function', body, ...params];

function compiled(
  json: Json,
  options: object = {}
): CompilationResult<'javascript'> {
  return compile(ce.box(json as never), {
    mode: 'bigint',
    fallback: false,
    ...options,
  } as never) as CompilationResult<'javascript'>;
}

/** Whether `json` declines in the mode. */
function declines(json: Json): boolean {
  try {
    compiled(json);
  } catch {
    return true;
  }
  return false;
}

/** A host value as the engine boxes it. */
function boxed(v: unknown): Expression {
  if (typeof v === 'string') return ce.string(v);
  if (Array.isArray(v)) return ce.function('List', v.map(boxed));
  return ce.number(BigInt(v as bigint));
}

/** The interpreter's value of `json` at `vars`: a string, a `bigint` for an
 *  integer, a boolean, an array for a list, `undefined` for `Missing`,
 *  `error` for an error value or an expression left unevaluated. */
function interpreted(json: Json, vars: Vars): unknown {
  const e = ce
    .box(json as never)
    .subs(
      Object.fromEntries(
        Object.entries(vars).map(([k, v]) => [k, boxed(v)])
      ) as never
    )
    .evaluate();
  const read = (x: Expression): unknown => {
    if (x.symbol === 'Missing') return undefined;
    if (x.symbol === 'True' || x.symbol === 'False') return x.symbol === 'True';
    // A string, or a character (`Characters`, `At` of a string).
    if (typeof x.string === 'string') return x.string;
    if (isNumber(x)) return x.isInteger === true ? toBigint(x) : 'error';
    if (isFunction(x, 'List') || (x.isCollection && !isFunction(x, 'Error')))
      return [...x.each()].map((y) => read(y.evaluate()));
    return 'error';
  };
  return read(e);
}

/** The value of compiled code at `vars`, an array for a list, `error` where
 *  it throws. */
function value(run: (vars: never) => unknown, vars: Vars): unknown {
  try {
    const v = run(vars as never);
    return Array.isArray(v) ? [...v] : v;
  } catch {
    return 'error';
  }
}

/** `json` compiles in the mode, also with no pass (`compileSlice()`), and its
 *  value at each point is the interpreter's. */
function agrees(json: Json, points: Vars[]) {
  const r = compiled(json);
  const plain = compileSlice(ce.box(json as never), {
    target: 'javascript',
    mode: 'bigint',
    passes: false,
  }).run;
  expect(r.mode).toBe('bigint');
  for (const point of points) {
    const want = interpreted(json, point);
    expect([point, value(r.run!, point)]).toEqual([point, want]);
    expect([point, value(plain, point)]).toEqual([point, want]);
  }
}

/** Texts with combining marks, a ZWJ emoji family, a flag, an astral
 *  letter, a lone surrogate, case mappings and Unicode whitespace. */
const TEXTS = [
  'hello',
  '',
  'e\u0301a',
  '👨‍👩‍👧x👨‍👩‍👧',
  '🇫🇷🇫🇷',
  '𝒳a𝒳',
  'a\ud800b',
  'Straße ΟΔΟΣ',
  '\u3000 a,b \u2003',
];
const texts = TEXTS.map((s) => ({ s }));

/** Integers of 1, 16, 21, 22, 30 and 400 digits, of both signs, and
 *  values beyond 2^53 with trailing zeros. */
const INTEGERS = [1, 16, 21, 22, 30, 400].flatMap((d) => {
  const v = BigInt('9'.repeat(d - 1) + '7');
  return [v, -v];
});
const ZEROS = [
  10n ** 15n,
  10n ** 16n,
  10n ** 30n,
  -(10n ** 30n),
  1000003n * 10n ** 15n,
  9007199254n * 10n ** 6n,
  9007199255n * 10n ** 6n,
  900719925500000n,
  10n ** 400n,
  0n,
];

describe('bigint mode: the text operators, against the interpreter', () => {
  test.each([
    'ToUpperCase',
    'ToLowerCase',
    'CaseFold',
    'Trim',
    'TrimStart',
    'TrimEnd',
  ])('%s(s)', (head) => {
    agrees([head, 's'], texts);
  });

  test('Length(s) is a bigint', () => {
    agrees(['Length', 's'], texts);
    expect(compiled(['Length', 's']).run!({ s: '👨‍👩‍👧x' } as never)).toBe(2n);
  });

  test('StartsWith, EndsWith, Equal, NotEqual and the order of strings', () => {
    const pairs = [
      { s: 'abc', t: 'ab' },
      { s: 'ab', t: 'abc' },
      { s: '', t: '' },
      { s: '👨‍👩‍👧x', t: '👨‍👩‍👧' },
      { s: 'b', t: 'a' },
    ];
    for (const head of ['StartsWith', 'EndsWith', 'Equal', 'NotEqual'])
      agrees([head, 's', 't'], pairs);
    for (const head of ['Less', 'LessEqual', 'Greater', 'GreaterEqual'])
      agrees([head, 's', 't'], pairs);
    agrees(['StringCompare', 's', 't'], pairs);
    expect(compiled(['StringCompare', 's', 't']).run!(pairs[4] as never)).toBe(
      1n
    );
  });

  test('a count, a width and an index are read from a bigint', () => {
    const counts = [0n, 1n, 3n, -1n, 10n ** 20n].map((n) => ({ s: 'ab', n }));
    agrees(['StringRepeat', 's', 'n'], counts);
    agrees(['PadStart', 's', 'n'], counts);
    agrees(['PadEnd', 's', 'n', str('-')], counts);
    agrees(
      ['StringReplace', 's', str('a'), str('x'), 'n'],
      [0n, 1n, 2n, -1n].map((n) => ({ s: 'aaa', n }))
    );
    agrees(['StringReplace', 's', str('a'), str('x')], [{ s: 'banana' }]);
  });

  test('At of a string: from 1, from the end, Missing out of range', () => {
    agrees(
      ['At', 's', 'i'],
      [1n, 2n, -1n, -3n, 0n, 4n, -4n, 10n ** 20n, -(10n ** 20n)].map(
        (i) => ({ s: '👨‍👩‍👧xé', i })
      )
    );
    agrees(['At', 's', 'i'], [{ s: '', i: 1n }]);
  });

  test('Characters, UnicodeScalars, StringSplit, StringJoin', () => {
    agrees(['Characters', 's'], texts);
    agrees(['Length', ['Characters', 's']], texts);
    agrees(['StringJoin', ['Characters', 's'], str('-')], texts);
    agrees(['StringJoin', ['Reverse', ['Characters', 's']]], texts);
    agrees(['UnicodeScalars', 's'], texts);
    agrees(['Length', ['UnicodeScalars', 's']], texts);
    agrees(['StringSplit', 's'], texts);
    agrees(['StringSplit', 's', str(',')], texts);
    agrees(['Length', ['StringSplit', 's', str(',')]], texts);
    expect(compiled(['UnicodeScalars', 's']).run!({ s: 'a😀' } as never)).toEqual(
      [97n, 128512n]
    );
  });

  test('a list of strings: Sort, Unique, Length, At, Map, Filter', () => {
    const lists = [
      { L: ['b', 'a', 'b', '😀'], i: 2n },
      { L: [], i: 1n },
      { L: ['x'], i: -1n },
      { L: ['x', 'y'], i: 0n },
      { L: ['x', 'y'], i: 3n },
    ];
    agrees(['Sort', 'L'], lists);
    agrees(['Unique', 'L'], lists);
    agrees(['Length', ['Unique', 'L']], lists);
    agrees(['Length', 'L'], lists);
    agrees(['At', 'L', 'i'], lists);
    agrees(['Map', fn(['ToUpperCase', 'w'], 'w'), 'L'], lists);
    agrees(['Map', fn(['Length', 'w'], 'w'), 'L'], lists);
    agrees(['Map', 'ToUpperCase', 'L'], lists);
    // A string absent out of range is `undefined`, as in the default mode,
    // which a discharge reads.
    agrees(['Coalesce', ['At', 'L', 'i'], str('z')], lists);
    agrees(['IsMissing', ['At', 'L', 'i']], lists);
    agrees(['AssertPresent', ['At', 'L', 'i']], lists);
    agrees(['Filter', 'L', fn(['NotEqual', 'w', str('b')], 'w')], lists);
    agrees(['StringJoin', 'L', str(', ')], lists);
    // A string in a `List` literal of strings: string equality.
    agrees(
      ['Element', 's', ['List', str('a'), str('b')]],
      [{ s: 'b' }, { s: 'c' }, { s: '' }]
    );
    agrees(
      ['Contains', ['List', str('a'), str('😀')], 's'],
      [{ s: '😀' }, { s: 'a\u0301' }]
    );
    agrees(
      ['Count', ['Characters', 's'], fn(['Equal', 'c', str('a')], 'c')],
      [{ s: 'banana' }, { s: '' }]
    );
  });
});

describe('bigint mode: an integer printed as text', () => {
  test('String of an integer, as the interpreter prints it', () => {
    const points = [...INTEGERS, ...ZEROS].map((n) => ({ n }));
    agrees(['String', 'n'], points);
    agrees(['String', str('n = '), 'n', str('.')], points);
  });

  test('String of a computed integer beyond 2^53', () => {
    // The interpreter writes an integer beyond the safe range with more
    // than five trailing zeros with an exponent.
    const r = compiled(['String', ['Power', 'n', 2]]);
    expect(r.run!({ n: 10n ** 15n } as never)).toBe('1e+30');
    expect(r.run!({ n: 10n ** 15n + 1n } as never)).toBe(
      '1000000000000002000000000000001'
    );
    agrees(
      ['String', ['Power', 'n', 2]],
      [10n ** 15n, 10n ** 15n + 1n, 10n ** 7n, -(10n ** 8n)].map((n) => ({
        n,
      }))
    );
    agrees(
      ['String', ['Multiply', 1000003, 'n']],
      [10n ** 15n, 10n ** 9n].map((n) => ({ n }))
    );
  });

  test('String of a quotient: its integer, or a throw', () => {
    // The interpreter writes `5/2` at `n = 5`, where the mode has no value.
    const r = compiled(['String', ['Divide', 'n', 2]]);
    expect(r.run!({ n: 10n ** 30n } as never)).toBe(
      interpreted(['String', ['Divide', 'n', 2]], { n: 10n ** 30n })
    );
    expect(() => r.run!({ n: 5n } as never)).toThrow(RangeError);
  });

  test('IntegerString writes every digit', () => {
    const points = [...INTEGERS, ...ZEROS].map((n) => ({ n }));
    agrees(['IntegerString', 'n'], points);
    agrees(['IntegerString', 'n', 16], points);
    agrees(['IntegerString', 'n', 2], points.slice(0, 6));
    agrees(
      ['IntegerString', 'n', 10, 'm'],
      [0n, 3n, 30n].flatMap((m) =>
        [5n, -5n, 10n ** 20n].map((n) => ({ n, m }))
      )
    );
    expect(
      compiled(['IntegerString', ['Power', 'n', 2]]).run!({
        n: 10n ** 15n,
      } as never)
    ).toBe('1' + '0'.repeat(30));
  });

  test('IntegerString of a base or a length out of its domain throws', () => {
    const r = compiled(['IntegerString', 'n', 'm']);
    expect(() => r.run!({ n: 5n, m: 1n } as never)).toThrow(RangeError);
    expect(() => r.run!({ n: 5n, m: 37n } as never)).toThrow(RangeError);
    const w = compiled(['IntegerString', 'n', 10, 'm']);
    expect(() => w.run!({ n: 5n, m: -1n } as never)).toThrow(RangeError);
  });
});

describe('bigint mode: an integer read from text', () => {
  test('NumberFrom of an integer numeral is its exact integer', () => {
    agrees(
      ['NumberFrom', 's'],
      [
        '123456789012345678901234567890',
        '-9007199254740993',
        ' +12\u3000',
        '-0',
        '007',
        '9'.repeat(400),
        // An exponent from 0 on digits with no decimal point is exact.
        '1e2',
        '12E3',
        '-12e+3',
        '7e0',
        '12345678901234567890123456789e3',
      ].map((s) => ({ s }))
    );
    expect(
      compiled(['NumberFrom', 's']).run!({
        s: '123456789012345678901234567890',
      } as never)
    ).toBe(123456789012345678901234567890n);
  });

  test('NumberFrom of a fraction or a negative exponent throws; oo is the pole', () => {
    const r = compiled(['NumberFrom', 's']);
    // The interpreter reads these as decimals of its precision.
    for (const s of ['1.5', '1e-2', '100e-2', '1.5e1', '1.0', '.5', '1e1000001'])
      expect(() => r.run!({ s } as never)).toThrow(RangeError);
    // Error values of the interpreter.
    for (const s of ['abc', '', '12abc', '5.']) {
      expect(interpreted(['NumberFrom', 's'], { s })).toBe('error');
      expect(() => r.run!({ s } as never)).toThrow(RangeError);
    }
    expect(r.run!({ s: 'oo' } as never)).toBe(Infinity);
    expect(r.run!({ s: '-oo' } as never)).toBe(-Infinity);
    expect(r.run!({ s: 'NaN' } as never)).toBeNaN();
  });

  test('NumberFrom with a base', () => {
    agrees(
      ['NumberFrom', 's', 'n'],
      [
        { s: 'ff', n: 16n },
        { s: '-FF', n: 16n },
        { s: '1'.repeat(70), n: 2n },
        { s: '0b1', n: 12n },
        { s: 'zz', n: 36n },
      ]
    );
    const r = compiled(['NumberFrom', 's', 'n']);
    for (const [s, n] of [
      ['2', 2n],
      ['12', 1n],
      ['12', 37n],
      ['0x1f', 16n],
    ] as const) {
      expect(interpreted(['NumberFrom', 's', 'n'], { s, n })).toBe('error');
      expect(() => r.run!({ s, n } as never)).toThrow(RangeError);
    }
  });

  test('digits of a string, summed as integers', () => {
    agrees(
      [
        'Sum',
        ['Map', fn(['NumberFrom', 'c'], 'c'), ['Characters', 's']],
      ],
      [{ s: '0123456789' }, { s: '' }]
    );
    agrees(
      ['NumberFrom', ['String', 'n', 'n']],
      [{ n: 12n }, { n: 10n ** 20n + 1n }]
    );
  });
});

test('IndexOf of strings returns a bigint position, including zero', () => {
  const code = compiled(['IndexOf', 'L', 's']);
  expect(code.run!({ L: ['x', 'e\u0301', 'é'], s: 'é' })).toBe(2n);
  expect(code.run!({ L: [], s: 'x' })).toBe(0n);
});

describe('bigint mode: the declines that remain', () => {
  test.each<[string, Json]>([
    ['Contains(L, "x")', ['Contains', 'L', str('x')]],
    ['Max(L)', ['Max', 'L']],
    // The mode reads no absent value of a number.
    ['Coalesce(At(J, i), 0)', ['Coalesce', ['At', 'J', 'i'], 0]],
    // A boolean and a list have no text in compiled code.
    ['String(n > 1)', ['String', ['Greater', 'n', 1]]],
    // A record and a dictionary compile (`ir-bigint-records.test.ts`).
  ])('%s', (_, json) => {
    expect(declines(json)).toBe(true);
  });
});
