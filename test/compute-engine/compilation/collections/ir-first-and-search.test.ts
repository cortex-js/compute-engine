/**
 * One element of a list that is not made, and the searches that stop at
 * the element that decides (`compilation/ir/README.md`, "Lists";
 * `docs/COMPILATION-MODEL.md`, "The `bigint` mode"), in the default
 * JavaScript mode and in `mode: 'bigint'`:
 *
 * - `First`, `Last` and `At` of a `Range`, a `Map`, a `Drop`, a `Rest`, a
 *   `Reverse` or a `DropWhile` compute the one element read, of integers as
 *   of real numbers, at a length that is a constant and at one known at run
 *   time; out of range the value is the interpreter's NaN (in the bigint
 *   mode the pole `NaN`).
 * - `First` and `Last` of a `Filter` are a loop that stops at the first
 *   element kept, from the start or from the end.
 * - `All` stops at the first element that fails, as `Any` and `Find` stop
 *   at the first that holds.
 * - A predicate or a body that can fail and has no effect (a call of a
 *   recursive function, `AssertPresent`; in the bigint mode a remainder by
 *   a divisor that can be 0, a quotient that may not be an integer) does
 *   not keep the list: the elements after the one that decides are not
 *   computed, as in the interpreter, and a failure before it is reported.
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

/** A scalar value of compiled code or of the interpreter as text: an
 *  integer as its digits, `NaN`, `True` or `False`. */
function text(x: unknown): string {
  if (typeof x === 'bigint') return String(x);
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (typeof x === 'number' && (Number.isInteger(x) || Number.isNaN(x)))
    return String(x);
  throw new Error(`cannot read ${String(x)}`);
}

/** The interpreter's value in the terms of `text()`. `Missing`, its value
 *  of an element of an empty list of no stated element type, is the NaN of
 *  compiled code (`docs/COMPILATION-MODEL.md`, "Caveats of compiled
 *  code"). */
function engineText(e: Expression): string {
  if (isSymbol(e, 'Missing')) return 'NaN';
  if (isNumber(e) && e.isNaN === true) return 'NaN';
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
      (x: Inputs) => r.run!(given(x, mode) as never) as unknown,
      (x: Inputs) => plain.run(given(x, mode) as never) as unknown,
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

/** `source` compiles in both modes, and at each of `inputs` its value, with
 *  the passes and with none, is the interpreter's. The code with the
 *  passes, of each mode. With `passesOnly`, the code with no pass is not
 *  run in the bigint mode: it makes the whole list, where an element that
 *  the program does not read fails. */
function agrees(
  source: string,
  types: Types = {},
  inputs: Inputs[] = [{}],
  passesOnly = false
): Record<Mode, string> {
  const codes = {} as Record<Mode, string>;
  for (const mode of ['default', 'bigint'] as const) {
    const { runs, code } = both(source, types, mode);
    const checked = passesOnly && mode === 'bigint' ? runs.slice(0, 1) : runs;
    for (const x of inputs) {
      const want = engineValue(source, types, x);
      for (const run of checked) expect(text(run(x))).toEqual(want);
    }
    codes[mode] = code;
  }
  return codes;
}

/** The value of `source` in the bigint mode at `x` with no pass, or what
 *  it throws. */
function unoptimized(source: string, types: Types, x: Inputs): unknown {
  try {
    return both(source, types, 'bigint').runs[1](x);
  } catch (e) {
    return e;
  }
}

/** The value of `source` in the bigint mode at `x`, or what it throws,
 *  with the passes and with none; both are the same. */
function inBigint(source: string, types: Types, x: Inputs): unknown {
  const values = both(source, types, 'bigint').runs.map((run) => {
    try {
      return run(x);
    } catch (e) {
      return e;
    }
  });
  expect(String(values[1])).toEqual(String(values[0]));
  return values[0];
}

/** The code makes no list. */
const LIST = /new Array\(|\.push\(|= \[\]/;
/** The code has a loop that stops before its last pass. */
const EXIT = /for \([^\n]*&& !v\d+[;)]/;

function noList(codes: Record<Mode, string>): void {
  for (const code of Object.values(codes)) expect(code).not.toMatch(LIST);
}

function stops(codes: Record<Mode, string>): void {
  noList(codes);
  for (const code of Object.values(codes)) expect(code).toMatch(EXIT);
}

const N = { n: 'integer' };
const NK = { n: 'integer', k: 'integer' };
const XS = { xs: 'list<integer>' };

describe('one element of a list of a constant length', () => {
  test.each([
    'first(1..5000)',
    'last(1..5000)',
    'first(drop(1..5000, 5))',
    'first(rest(1..5000))',
    'first(reverse(1..5000))',
    'first(map(a => a * a, 1..5000))',
    'last(map(a => a * a, 1..5000))',
    'second(map(a => a * a, 1..5000))',
    'map(a => a * a, 1..5000)[3]',
    'map(a => a * a, 1..5000)[-2]',
    'first(reverse(map(a => a * a, 1..5000)))',
  ])('%s makes no list', (source) => {
    noList(agrees(source));
  });
});

describe('one element of a list of a length known at run time', () => {
  test('of a range', () => {
    noList(agrees('first(1..n)', N, [{ n: 5 }, { n: 1 }, { n: 0 }]));
    noList(agrees('last(1..n)', N, [{ n: 5 }, { n: 1 }, { n: 0 }]));
    noList(
      agrees('(1..n)[k]', NK, [
        { n: 10, k: 7 },
        { n: 10, k: 10 },
        { n: 10, k: -2 },
        { n: 10, k: -10 },
        { n: 5, k: 7 },
        { n: 5, k: -6 },
        { n: 0, k: 1 },
      ])
    );
  });

  test('of a map, a drop, a reverse and an operation on a list', () => {
    const lists = [{ xs: [3, 4, 5] }, { xs: [7] }, { xs: [] }];
    noList(agrees('first(map(a => a * a, xs))', XS, lists));
    noList(agrees('last(map(a => a * a + 1, xs))', XS, lists));
    noList(agrees('first(drop(xs, 1))', XS, lists));
    noList(agrees('first(reverse(xs))', XS, lists));
    noList(agrees('first(xs + 1)', XS, lists));
    noList(agrees('first(map(a => a * a, 1..n))', N, [{ n: 9 }, { n: 0 }]));
  });

  test('of what a dropWhile leaves', () => {
    stops(
      agrees('first(dropWhile(1..n, a => a < 5))', N, [
        { n: 100 },
        { n: 5 },
        { n: 3 },
        { n: 0 },
      ])
    );
  });
});

describe('the first and the last element of a filter', () => {
  test('of a constant range', () => {
    stops(agrees('first(filter(1..5000, a => a % 10 == 0))'));
    stops(agrees('last(filter(1..5000, a => a % 10 == 3))'));
    stops(agrees('first(filter(1..5000, a => a > 6000))'));
  });

  test('of a list, with and without an element kept', () => {
    const lists = [
      { xs: [3, 4, 5, 6] },
      { xs: [9, 1] },
      { xs: [5] },
      { xs: [] },
    ];
    stops(agrees('first(filter(xs, a => a > 3))', XS, lists));
    stops(agrees('last(filter(xs, a => a < 5))', XS, lists));
    stops(agrees('first(filter(xs, a => a > 3)) + 1', XS, lists));
  });

  test('of a map, and under a map', () => {
    stops(agrees('first(filter(map(a => a * a, 1..5000), a => a % 10 == 0))'));
    stops(agrees('first(map(a => a * a, filter(1..5000, a => a % 10 == 0)))'));
    stops(
      agrees('first(map(a => a + 1, filter(xs, a => a > 3)))', XS, [
        { xs: [3, 4, 5] },
        { xs: [1] },
      ])
    );
  });
});

describe('All stops at the first element that fails', () => {
  test('of a range and of a list', () => {
    stops(agrees('all(1..5000, a => a != 4)'));
    stops(agrees('all(1..5000, a => a > 0)'));
    stops(agrees('all(1..n, a => a != 4)', N, [{ n: 9 }, { n: 3 }, { n: 0 }]));
    stops(
      agrees('all(xs, a => a < 5)', XS, [
        { xs: [1, 2, 3] },
        { xs: [1, 7, 3] },
        { xs: [] },
      ])
    );
  });
});

describe('a search in the list of a filter', () => {
  const lists = [
    { xs: [1, 5, 3, 7] },
    { xs: [1, 5, 6, 7] },
    { xs: [1, 3, 5, 6, 8, 9] },
    { xs: [1, 2] },
    { xs: [] },
  ];

  test('Any, All and First of a Filter are one loop over the source', () => {
    stops(agrees('all(filter(xs, c => c > 2), c => c > 4)', XS, lists));
    stops(agrees('any(filter(xs, c => c > 2), c => c > 4)', XS, lists));
    stops(
      agrees('first(filter(filter(xs, c => c > 2), c => c % 2 == 0))', XS, lists)
    );
    stops(agrees('all(filter(1..5000, c => c % 3 == 0), c => c < 10)'));
    stops(agrees('any(filter(1..5000, c => c % 3 == 0), c => c > 10)'));
  });

  test('a reader that is not one loop from the first element keeps the list', () => {
    // `Find` reads the list in its loop and at the index found, `Last`
    // from the end, and `TakeWhile` in its search and in its sum.
    for (const source of [
      'find(filter(xs, c => c > 2), c => c % 2 == 0)',
      'last(filter(filter(xs, c => c > 2), c => c % 2 == 0))',
      'indexWhere(filter(xs, c => c > 2), c => c % 2 == 0)',
      'sum(takeWhile(filter(xs, c => c > 2), c => c < 7))',
    ])
      for (const code of Object.values(agrees(source, XS, lists)))
        expect(code).toMatch(LIST);
  });
});

describe('a predicate or a body that calls a recursive function', () => {
  const fib = 'fib(n) = n if n < 2 else fib(n - 1) + fib(n - 2)';

  test('the searches stop at the element that decides', () => {
    // `fib(12)` is 144: no later element is computed.
    stops(agrees(`${fib}\nfind(1..22, n => fib(n) > 100)`));
    stops(agrees(`${fib}\nany(1..22, n => fib(n) > 100)`));
    stops(agrees(`${fib}\nall(1..22, n => fib(n) < 100)`));
    stops(agrees(`${fib}\nfirst(filter(1..22, n => fib(n) > 100))`));
    stops(agrees(`${fib}\nsum(takeWhile(1..22, n => fib(n) < 100))`));
  });

  test('one element of a map computes that element only', () => {
    noList(agrees(`${fib}\nmap(fib, 1..22)[k]`, { k: 'integer' }, [
      { k: 3 },
      { k: -20 },
      { k: 30 },
    ]));
    noList(agrees(`${fib}\nlast(map(a => fib(a) + 1, 1..n))`, N, [
      { n: 9 },
      { n: 0 },
    ]));
  });

  test('a predicate that throws after the element that decides', () => {
    // `AssertPresent(At(M, 5))` throws for `M = [1]`: the interpreter and
    // the code stop at the element 1, which decides.
    const guarded = (op: string) => ['Function', [op, ['AssertPresent', ['At', 'M', 'a']], 0], 'a'];
    const run = (json: unknown, x: Record<string, number[]>): unknown => {
      const ce = new ComputeEngine();
      ce.declare('L', 'list<real>');
      ce.declare('M', 'list<real>');
      const r = compile(ce.box(json as never), {
        fallback: false,
      } as never) as CompilationResult<'javascript'>;
      return r.run!(x as never);
    };
    const any = ['Any', 'L', guarded('Greater')];
    expect(run(any, { L: [1, 5], M: [1] })).toBe(true);
    expect(run(['All', 'L', guarded('Less')], { L: [1, 5], M: [1] })).toBe(
      false
    );
    expect(run(['Find', 'L', guarded('Greater')], { L: [1, 5], M: [1] })).toBe(
      1
    );
    // Before the element that decides, the predicate still throws.
    expect(() => run(any, { L: [5, 1], M: [1] })).toThrow('expected-present');
  });
});

describe('bigint mode: a predicate or a body that can fail', () => {
  test('Find, Any, All and TakeWhile stop at the element that decides', () => {
    stops(agrees('find(1..5000, a => (a + 8) % (a - 5001) == 0 or a == 4)'));
    stops(agrees('any(1..5000, a => (a + 8) % (a - 5001) == 0 or a == 4)'));
    stops(agrees('all(1..5000, a => (a + 8) % (a - 5001) != 0 and a != 4)'));
    stops(agrees('sum(takeWhile(1..5000, a => 100 % a != 7))'));
    stops(
      agrees('first(filter(1..5000, a => (a + 8) % (a - 5001) == 0 or a == 4))')
    );
  });

  test('a divisor that is 0 after the match is not computed', () => {
    // The interpreter stops at 3; the predicate at 5 divides by 0, which
    // the code with no pass computes: its value is the pole.
    const find = 'find(1..10, a => 10 % (5 - a) == 0)';
    agrees(find, {}, [{}], true);
    expect(unoptimized(find, {}, {})).toBeNaN();
    agrees('any(1..10, a => 10 % (5 - a) == 0)', {}, [{}], true);
    agrees(
      'first(filter(xs, a => 12 % (a - 5) == 0))',
      XS,
      [{ xs: [3, 4, 5] }],
      true
    );
  });

  test('a divisor that is 0 before the match is the pole', () => {
    // The interpreter reads the NaN remainder as no match and goes on.
    const source = 'find(1..10, a => 10 % (a - 2) == 0 and a > 5)';
    expect(engineValue(source, {}, {})).toEqual('7');
    expect(inBigint(source, {}, {})).toBeNaN();
  });

  test('one element of a map computes that element only', () => {
    // `6 / 4` is not an integer: the list of the quotients throws, as the
    // code with no pass does.
    const first = 'first(map(a => 6 / a, xs))';
    noList(agrees(first, XS, [{ xs: [3, 4] }], true));
    expect(unoptimized(first, XS, { xs: [3, 4] })).toBeInstanceOf(RangeError);
    noList(agrees('last(map(a => 6 / a, xs))', XS, [{ xs: [4, 3] }], true));
    noList(
      agrees(
        'map(a => 6 / a, xs)[k]',
        { ...XS, k: 'integer' },
        [
          { xs: [4, 3, 5], k: 2 },
          { xs: [4, 3, 5], k: 7 },
        ],
        true
      )
    );
    expect(inBigint(first, XS, { xs: [4, 3] })).toBeInstanceOf(RangeError);
  });

  test('the element read is the pole where its body fails or it is absent', () => {
    const source = 'first(map(a => 1000 % (a - 1), 1..n))';
    expect(inBigint(source, N, { n: 5 })).toBeNaN();
    expect(inBigint(source, N, { n: 0 })).toBeNaN();
    expect(inBigint('first(filter(xs, a => a > 9))', XS, { xs: [1] })).toBeNaN();
    expect(inBigint('last(filter(xs, a => a > 9))', XS, { xs: [1] })).toBeNaN();
  });
});
