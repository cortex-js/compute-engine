/**
 * The identities of the pass `strength` that compute nothing
 * (`compilation/ir/README.md`, "Lists", "A value that is one of its
 * operands"), in the default JavaScript mode and in `mode: 'bigint'`:
 *
 * - `Min(x, x)` and `Max(x, x)` are `x`; a comparison of the length of an
 *   array with itself is its value, and that of a value that can be a NaN
 *   stays; `And(True, x)` and `Or(False, x)` are `x`. The
 *   equality of a list and its `Reverse` compares the two lengths, which are
 *   one value, so its code is the loop over the elements alone.
 * - A build that copies a list that a build or a filter made is that list
 *   (a comprehension with a condition is a `Map` of a `Filter`). A copy of an
 *   input stays: the result is not the array of the host. A list local that
 *   the program writes has its own copy, which stays.
 *
 * Each program gives the interpreter's value, with the passes and with
 * none.
 */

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

type Types = Record<string, string>;
type Inputs = Record<string, number | number[]>;
type Mode = 'default' | 'bigint';

/** A value of compiled code as text: an integer as its digits, `True` or
 *  `False`, and a list or a tuple of those. */
function text(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(text).join(', ')}]`;
  if (typeof x === 'bigint') return String(x);
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (typeof x === 'number' && Number.isInteger(x)) return String(x);
  throw new Error(`cannot read ${String(x)}`);
}

/** The interpreter's value in the terms of `text()`. */
function engineText(e: Expression): string {
  if (isFunction(e, 'Tuple')) return `[${e.ops.map(engineText).join(', ')}]`;
  if (e.isCollection && e.isFiniteCollection === true)
    return `[${[...e.each()].map(engineText).join(', ')}]`;
  if (isNumber(e) && e.isInteger === true) return String(toBigint(e));
  if (isSymbol(e, 'True')) return 'True';
  if (isSymbol(e, 'False')) return 'False';
  throw new Error(`cannot read the value ${e.toString()}`);
}

/** The Epsil expression `source`, of the inputs declared in `types`. */
function program(source: string, types: Types) {
  const ce = new ComputeEngine();
  for (const [name, type] of Object.entries(types)) ce.declare(name, type);
  const { ast } = parseSource(source, 'test.epsil', ce);
  resolveLibraryNames(ast!, source, ce);
  const e = ce.box(ast!);
  return { ce, expr: isFunction(e, 'Program') ? ce._fn('Block', e.ops) : e };
}

/** The inputs as the mode reads them: a `bigint` for each integer in the
 *  bigint mode. */
const given = (x: Inputs, mode: Mode): Record<string, unknown> =>
  mode === 'default'
    ? x
    : Object.fromEntries(
        Object.entries(x).map(([k, v]) => [
          k,
          Array.isArray(v) ? v.map((c) => BigInt(c)) : BigInt(v),
        ])
      );

/** The runs of `source` in the mode, with the passes and with none, and
 *  the code with the passes, its preamble first. */
function both(source: string, types: Types, mode: Mode) {
  const options = mode === 'bigint' ? { mode: 'bigint' } : {};
  const r = compile(program(source, types).expr, {
    ...options,
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  const plain = compileSlice(program(source, types).expr, {
    target: 'javascript',
    ...options,
    passes: false,
  } as never);
  return {
    runs: [
      (x: Record<string, unknown>) => r.run!(x as never) as unknown,
      (x: Record<string, unknown>) => plain.run(x as never) as unknown,
    ],
    code: `${r.preamble ?? ''}\n${r.code}`,
  };
}

/** The interpreter's value of `source` at `x`. */
function engineValue(source: string, types: Types, x: Inputs): string {
  const { ce, expr } = program(source, types);
  const values = Object.fromEntries(
    Object.entries(x).map(([k, v]) => [
      k,
      ce.box((Array.isArray(v) ? ['List', ...v] : v) as never),
    ])
  );
  return engineText(expr.subs(values).evaluate());
}

/** `source` gives the interpreter's value at each of `inputs`, in both
 *  modes, with the passes and with none. Returns the code of each mode. */
function agrees(
  source: string,
  types: Types = {},
  inputs: Inputs[] = [{}]
): Record<Mode, string> {
  const codes = {} as Record<Mode, string>;
  for (const mode of ['default', 'bigint'] as const) {
    const { runs, code } = both(source, types, mode);
    for (const x of inputs) {
      const want = engineValue(source, types, x);
      for (const run of runs) expect(text(run(given(x, mode)))).toEqual(want);
    }
    codes[mode] = code;
  }
  return codes;
}

/** The number of matches of `pattern` in each code. */
const counts = (codes: Record<Mode, string>, pattern: RegExp): number[] =>
  Object.values(codes).map((code) => (code.match(pattern) ?? []).length);

const N = { n: 'integer' };
const XS = { xs: 'list<integer>' };

/** An operation of one value twice: `Math.min(v8, v8)`, `(v8 === v8)`. */
const TWICE = /\((v\d+), \1\)|\((v\d+) [=!<>]+ \2\)/;
/** A list that the code makes. */
const LISTS = /new Array\(|= \[\]/g;

describe('an operation of one value twice', () => {
  test('the equality of a list and its reverse compares the elements only', () => {
    const palindromes =
      'isPal(ds) = ds == reverse(ds)\n' +
      '(isPal(integerDigits(n)), isPal(integerDigits(n, 2)))';
    const codes = agrees(palindromes, N, [
      { n: 585 },
      { n: 12 },
      { n: 7 },
      { n: 0 },
    ]);
    for (const code of Object.values(codes)) {
      expect(code).not.toMatch(TWICE);
      // The conjunction of the two tests is the test of the elements.
      expect(code).not.toMatch(/true &&/);
    }
  });

  test.each([
    ['xs == reverse(xs)'],
    ['xs != reverse(xs)'],
    ['length(xs) >= length(xs) and not (length(xs) < length(xs))'],
  ])('%s', (source) => {
    const codes = agrees(source, XS, [
      { xs: [] },
      { xs: [4] },
      { xs: [1, 2, 1] },
      { xs: [1, 2] },
    ]);
    for (const code of Object.values(codes)) expect(code).not.toMatch(TWICE);
  });

  test('an element compared with itself stays: it is no length', () => {
    agrees('xs == xs', XS, [{ xs: [] }, { xs: [1, 2, 1] }]);
  });

  test('Min and Max of one value are that value', () => {
    const codes = agrees(
      '(min(n * m, m * n), max(n * m, m * n))',
      { n: 'integer', m: 'integer' },
      [
        { n: 7, m: 3 },
        { n: -7, m: 3 },
      ]
    );
    for (const code of Object.values(codes))
      expect(code).not.toMatch(/min|max/i);
  });

  test.each([['min(x / y, x / y)'], ['max(x / y, x / y)']])(
    '%s of a NaN is NaN',
    (source) => {
      const { runs } = both(source, { x: 'real', y: 'real' }, 'default');
      for (const run of runs) {
        expect(run({ x: 0, y: 0 })).toBeNaN();
        expect(run({ x: 3, y: 2 })).toEqual(1.5);
      }
    }
  );

  test.each([
    ['x / y == x / y', false],
    ['x / y != x / y', true],
  ])('a value that can be a NaN is compared with itself: %s', (source, nan) => {
    // The interpreter's values at 0/0, a NaN: `False` and `True`.
    const { runs } = both(source, { x: 'real', y: 'real' }, 'default');
    for (const run of runs) {
      expect(run({ x: 0, y: 0 })).toEqual(nan);
      expect(run({ x: 3, y: 2 })).toEqual(!nan);
    }
  });

  test('a count that the program computes is compared with itself', () => {
    // The count of `Take` is a NaN where its operand is: no length of an
    // array.
    const { runs, code } = both(
      'do { let ys = take(xs, floor(x / y)); ys == reverse(ys) }',
      { xs: 'list<real>', x: 'real', y: 'real' },
      'default'
    );
    expect(code).toMatch(TWICE);
    for (const run of runs) {
      expect(run({ xs: [1, 2, 1], x: 3, y: 1 })).toEqual(true);
      expect(run({ xs: [1, 2, 1], x: 2, y: 1 })).toEqual(false);
    }
  });

  test('And of True and Or of False are their other operand', () => {
    const codes = agrees(
      'do { let b = m < n; (false or b, b or false, true and b, b and true) }',
      { n: 'integer', m: 'integer' },
      [
        { n: 7, m: 3 },
        { n: 3, m: 7 },
      ]
    );
    for (const code of Object.values(codes))
      expect(code).not.toMatch(/&&|\|\|/);
  });
});

describe('a build that copies a list', () => {
  test('a comprehension with a condition makes one list', () => {
    const codes = agrees('[k for k in 1..n if isOdd(sigma0(k))]', N, [
      { n: 100 },
      { n: 1 },
      { n: 0 },
    ]);
    expect(counts(codes, LISTS)).toEqual([1, 1]);
    expect(
      counts(
        agrees('map(x => x, filter(xs, x => x > 1))', XS, [
          { xs: [3, 1, 2] },
          { xs: [] },
        ]),
        LISTS
      )
    ).toEqual([1, 1]);
  });

  test('a copy of a prefix of a list stays', () => {
    const codes = agrees('take(filter(1..n, isOdd), 3)', N, [
      { n: 20 },
      { n: 3 },
      { n: 0 },
    ]);
    expect(counts(codes, LISTS)).toEqual([2, 2]);
  });

  test('a copy of an input is not the array of the host', () => {
    agrees('map(x => x, xs)', XS, [{ xs: [3, 1, 2] }, { xs: [] }]);
    for (const mode of ['default', 'bigint'] as const) {
      const xs = given({ xs: [3, 1, 2] }, mode);
      for (const run of both('map(x => x, xs)', XS, mode).runs) {
        const copy = run(xs);
        expect(copy).toEqual(xs.xs);
        expect(copy).not.toBe(xs.xs);
      }
    }
  });

  test.each([
    [
      'do { let ys = [k for k in 1..n if isOdd(k)]; let xs = map(x => x, ys); xs[1] = 99; (xs, ys) }',
    ],
    [
      'do { let ys = filter(1..n, isOdd); let xs = [y for y in ys]; xs[2] = 0; ys[2] = 7; (xs, ys, sum(xs), sum(ys)) }',
    ],
    [
      'do { let ys = map(x => x + 1, 1..n); let zs = [y for y in ys]; ys[1] = 50; (ys, zs, zs[1]) }',
    ],
    ['do { let ys = filter(1..n, isOdd); (ys, map(x => x, ys)) }'],
  ])('a write to one list is not a write to its copy: %s', (source) => {
    agrees(source, N, [{ n: 9 }, { n: 4 }]);
  });
});
