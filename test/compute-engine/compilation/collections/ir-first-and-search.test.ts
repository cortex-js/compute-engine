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
 *   element kept, from the start or from the end; the element of another
 *   position (`Filter(L, f)[k]`) is a loop that counts the elements kept
 *   and stops at that one.
 * - `All` stops at the first element that fails, as `Any` and `Find` stop
 *   at the first that holds. `Find` carries the element found, so the list
 *   that it searches (a `Map`, a `Filter`) is not made.
 * - `TakeWhile` is a filter that stops at the first element that it does
 *   not keep: it reads its list once, so a `Map` that it reads is not
 *   made, and a reducer of it is one loop that stops there.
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

/** A value of compiled code or of the interpreter as text: an integer as
 *  its digits, `NaN`, `True` or `False`, and a list of those. */
function text(x: unknown): string {
  if (Array.isArray(x)) return `[${x.map(text).join(', ')}]`;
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
  // A list, also one that the interpreter has not made (a `TakeWhile`).
  if (e.isCollection && e.isFiniteCollection === true)
    return `[${[...e.each()].map(engineText).join(', ')}]`;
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
  // An Epsil program has no iteration limit. With the limit of the engine, a
  // search that is longer than the limit stays unevaluated.
  ce.iterationLimit = 0;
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

  test('Find of a Filter, a Map or a Reverse makes no list', () => {
    stops(agrees('find(filter(xs, c => c > 2), c => c % 2 == 0)', XS, lists));
    stops(agrees('find(map(a => a * a, xs), c => c > 30)', XS, lists));
    stops(agrees('find(map(a => a * a, 1..5000), c => c > 100)'));
    stops(agrees('find(map(a => a * a, 1..5000), c => c < 0)'));
    stops(agrees('find(reverse(xs), c => c > 4)', XS, lists));
    stops(
      agrees('find(map(a => a + n, filter(xs, c => c > 2)), c => c > 9)', {
        ...XS,
        ...N,
      }, lists.flatMap((x) => [{ ...x, n: 3 }, { ...x, n: -3 }]))
    );
  });

  test('a reader that is not one loop from the first element keeps the list', () => {
    // `Last` reads the list from the end, and `IndexWhere` counts its
    // elements.
    for (const source of [
      'last(filter(filter(xs, c => c > 2), c => c % 2 == 0))',
      'indexWhere(filter(xs, c => c > 2), c => c % 2 == 0)',
    ])
      for (const code of Object.values(agrees(source, XS, lists)))
        expect(code).toMatch(LIST);
  });
});

describe('the element of a position of a filter', () => {
  const lists = [
    { xs: [1, 3, 5, 6, 8] },
    { xs: [9, 1, 2, 7] },
    { xs: [4] },
    { xs: [1, 2] },
    { xs: [] },
  ];

  test('a constant position: the loop stops at that element kept', () => {
    // 500 elements kept: the interpreter reads at most `ce.iterationLimit`
    // (1024) elements of a filter to count them from the end.
    stops(agrees('second(filter(1..5000, c => c % 10 == 0))'));
    stops(agrees('filter(1..5000, c => c % 10 == 0)[5]'));
    stops(agrees('filter(1..5000, c => c % 10 == 0)[-2]'));
    // No such element: the loop runs to its end.
    stops(agrees('filter(1..50, c => c % 3 == 0)[17]'));
    stops(agrees('filter(1..50, c => c % 3 == 0)[-17]'));
    for (const position of ['[2]', '[3]', '[4]', '[5]', '[-2]', '[-4]', '[-5]'])
      stops(agrees(`filter(xs, c => c > 2)${position}`, XS, lists));
    stops(agrees('third(filter(xs, c => c > 2))', XS, lists));
    stops(agrees('filter(map(a => a * a, xs), c => c > 20)[2]', XS, lists));
  });

  test('a position known at run time, from the end when it is negative', () => {
    const XK = { xs: 'list<integer>', k: 'integer' };
    const positions = [1, 2, 3, 4, 5, 0, -1, -2, -4, -5];
    stops(
      agrees(
        'filter(xs, c => c > 2)[k]',
        XK,
        lists.flatMap((x) => positions.map((k) => ({ ...x, k })))
      )
    );
    stops(
      agrees(
        'filter(1..5000, c => c % 10 == 0)[k]',
        { k: 'integer' },
        [7, -7, 500, 501, -500, -501, 0].map((k) => ({ k }))
      )
    );
    // The divisors of `n`: the largest proper one.
    stops(
      agrees('filter(1..n, c => n % c == 0)[k]', NK, [
        { n: 360, k: -2 },
        { n: 360, k: 3 },
        { n: 7, k: -2 },
        { n: 7, k: 3 },
      ], true)
    );
  });

  test('a position computed after the filter: the loop is where the read is', () => {
    const XK = { xs: 'list<integer>', k: 'integer' };
    const at = lists.flatMap((x) => [2, 0, -1, -3, 9].map((k) => ({ ...x, k })));
    stops(agrees('filter(xs, c => c > 2)[k + 1]', XK, at));
    stops(agrees('filter(xs, c => c > 2)[(2 if k > 1 else k)]', XK, at));
    stops(
      agrees('let f = filter(xs, c => c > 2)\n(f[k - 1] if k > 0 else 0)', XK, at)
    );
    stops(
      agrees('filter(1..n, c => n % c == 0)[n - 358]', N, [{ n: 360 }], true)
    );
  });

  test('a count read beside the element of a position keeps the list', () => {
    // The loop that counts up to a rank does not tell whether an element
    // is kept: one element kept and no second one.
    const one = [{ xs: [3] }, { xs: [3, 9] }, { xs: [1] }, { xs: [] }];
    for (const source of [
      'let f = filter(xs, c => c > 2)\n(1 if length(f) > 0 else f[2])',
      'let f = filter(xs, c => c > 2)\n(f[2] if length(f) > 0 else 7)',
      'let f = filter(xs, c => c > 2)\n(f[-2] if length(f) > 0 else 7)',
    ])
      for (const code of Object.values(agrees(source, XS, one)))
        expect(code).toMatch(LIST);
    const XK = { xs: 'list<integer>', k: 'integer' };
    for (const code of Object.values(
      agrees(
        'let f = filter(xs, c => c > 2)\n(f[k] if length(f) > 0 else 7)',
        XK,
        one.flatMap((x) => [1, 2, -1, 0].map((k) => ({ ...x, k })))
      )
    ))
      expect(code).toMatch(LIST);
    // The first element: the loop stops where the count is above 0.
    stops(
      agrees('let f = filter(xs, c => c > 2)\n(f[1] if length(f) > 0 else 7)', XS, one)
    );
  });

  test('a position that is a real number keeps the list', () => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<real>');
    ce.declare('r', 'real');
    const r = compile(
      ce.box(['At', ['Filter', 'xs', ['Function', ['Greater', 'c', 2], 'c']], 'r']),
      { fallback: false } as never
    ) as CompilationResult<'javascript'>;
    expect(r.code).toMatch(LIST);
    expect(r.run!({ xs: [1, 3, 5, 6], r: 2 } as never)).toBe(5);
    expect(r.run!({ xs: [1, 3, 5, 6], r: 1.5 } as never)).toBeNaN();
  });
});

describe('TakeWhile is a filter that stops', () => {
  const fib = 'fib(n) = n if n < 2 else fib(n - 1) + fib(n - 2)';
  // The first element not kept is in the middle, the first one, none.
  const lists = [
    { xs: [1, 3, 5, 2, 8] },
    { xs: [9, 3] },
    { xs: [1, 2] },
    { xs: [] },
  ];
  /** The lists that the code makes. */
  const made = (code: string) => (code.match(/= \[\]/g) ?? []).length;

  test('the list of the elements before the first one not kept', () => {
    agrees('takeWhile(xs, x => x < 5)', XS, lists);
    agrees('takeWhile(takeWhile(xs, x => x < 5), x => x != 3)', XS, lists);
    // A `Map` before it is not made, and a `Map` after it stores its
    // values in the one list.
    for (const source of [
      'takeWhile(map(a => a * a, xs), x => x < 30)',
      'map(a => a * 2, takeWhile(xs, x => x < 5))',
      `${fib}\ntakeWhile(map(fib, 1..22), x => x < 100)`,
    ])
      for (const code of Object.values(agrees(source, XS, lists)))
        expect(made(code)).toBe(1);
  });

  test('a reducer of it is one loop that stops, with no list', () => {
    for (const source of [
      'sum(takeWhile(xs, x => x < 5))',
      'product(takeWhile(xs, x => x < 5))',
      'length(takeWhile(xs, x => x < 5))',
      'length(takeWhile(xs, x => x < 5)) > 0',
      'length(takeWhile(xs, x => x < 5)) == length(xs)',
      'sum(map(a => a * 2, takeWhile(xs, x => x < 5)))',
      'sum(filter(takeWhile(xs, x => x < 5), x => x % 2 == 1))',
      'sum(takeWhile(filter(xs, c => c > 2), c => c < 7))',
      'sum(takeWhile(map(a => a * a, xs), x => x < 30))',
    ])
      stops(agrees(source, XS, lists));
    // Of booleans.
    stops(agrees('length(takeWhile(map(a => a < 4, xs), b => b))', XS, lists));
  });

  test('a reducer that reads the count after its loop', () => {
    // `Mean` divides by the count, and `Max` and `Min` of no element are
    // NaN: the loop counts the elements kept, and stops.
    const means = [{ xs: [1, 3, 5, 2, 8] }, { xs: [9, 3] }, { xs: [2, 4] }, { xs: [] }];
    stops(agrees('mean(takeWhile(xs, x => x < 5))', XS, means));
    // In the bigint mode `Max` and `Min` start from the first element of
    // the list, which they read twice: the list is kept there, as that of a
    // `Filter` is.
    for (const source of [
      'max(takeWhile(xs, x => x < 5))',
      'min(takeWhile(xs, x => x < 5))',
      'max(takeWhile(xs, x => x < 5)) - min(takeWhile(xs, x => x < 5))',
    ]) {
      const code = agrees(source, XS, lists).default;
      expect(code).not.toMatch(LIST);
      expect(code).toMatch(EXIT);
    }
  });

  test('of a map: the function is called up to the first element not kept', () => {
    // `fib(12)` is 144.
    stops(agrees(`${fib}\nsum(takeWhile(map(fib, 1..22), x => x < 100))`));
    stops(agrees(`${fib}\nlength(takeWhile(map(fib, 1..22), x => x < 100))`));
    stops(
      agrees(
        `${fib}\nsum(filter(takeWhile(map(fib, 1..22), x => x < 100), x => x % 2 == 0))`
      )
    );
    // Project Euler 2: the filter by a library predicate that can fail.
    stops(
      agrees(
        'takeWhile(map(fibonacci, 1..100), f => f <= 4000000) |> isEven |> sum'
      )
    );
  });

  test('a search in it, or one element of it, keeps its list', () => {
    // The list is made up to the first element not kept only.
    for (const source of [
      'any(takeWhile(xs, x => x < 5), x => x == 3)',
      'find(takeWhile(xs, x => x < 5), x => x > 1)',
      'first(takeWhile(xs, x => x < 5))',
      'last(takeWhile(xs, x => x < 5))',
      'takeWhile(xs, x => x < 5)[2]',
    ])
      for (const code of Object.values(agrees(source, XS, lists)))
        expect(made(code)).toBe(1);
  });

  test('what dropWhile leaves is not a filter that stops', () => {
    agrees('sum(dropWhile(xs, x => x < 5))', XS, lists);
    agrees('dropWhile(xs, x => x < 5)', XS, lists);
  });
});

describe('a predicate or a body that calls a recursive function', () => {
  const fib = 'fib(n) = n if n < 2 else fib(n - 1) + fib(n - 2)';

  test('a search in a map stops at the element that decides', () => {
    // `fib(12)` is 144: the map is not made, and `fib` is not called at a
    // later element.
    stops(agrees(`${fib}\nfind(map(fib, 1..22), x => x > 100)`));
    stops(agrees(`${fib}\nany(map(fib, 1..22), x => x > 100)`));
    stops(agrees(`${fib}\nall(map(fib, 1..22), x => x < 100)`));
    stops(agrees(`${fib}\nindexWhere(map(fib, 1..22), x => x > 100)`));
    stops(agrees(`${fib}\nfirst(filter(map(fib, 1..22), x => x > 100))`));
    stops(agrees(`${fib}\nfilter(map(fib, 1..22), x => x % 2 == 0)[3]`));
  });

  test('a reducer of a map makes no list', () => {
    noList(agrees(`${fib}\nsum(map(fib, 1..15))`));
    noList(agrees(`${fib}\nmax(map(a => fib(a) % 7, 1..15))`));
  });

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
    // A `Map` that a search reads is not made either.
    const mapped = ['Map', ['Function', ['AssertPresent', ['At', 'M', 'a']], 'a'], 'L'];
    const positive = ['Function', ['Greater', 'b', 0], 'b'];
    expect(run(['Any', mapped, positive], { L: [1, 5], M: [1] })).toBe(true);
    expect(run(['Find', mapped, positive], { L: [1, 5], M: [1] })).toBe(1);
    expect(() => run(['Any', mapped, positive], { L: [5, 1], M: [1] })).toThrow(
      'expected-present'
    );
    // Nor is one that a `TakeWhile` reads: the element 5 is not read.
    const small = ['Function', ['Less', 'b', 1], 'b'];
    const taken = ['TakeWhile', mapped, small];
    expect(run(taken, { L: [1, 2, 5], M: [0, 3] })).toEqual([0]);
    expect(run(['Sum', taken], { L: [1, 2, 5], M: [0, 3] })).toBe(0);
    expect(() => run(taken, { L: [5, 1], M: [0, 3] })).toThrow(
      'expected-present'
    );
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

  test('Last of a Filter scans from the end', () => {
    // The interpreter does not keep 0, where the remainder has no value.
    // The scan from the end stops at 3, before 0; the code with no pass
    // makes the list, whose element 0 is the pole.
    const last = 'last(filter(-3..3, a => 12 % a == 0))';
    stops(agrees(last, {}, [{}], true));
    expect(unoptimized(last, {}, {})).toBeNaN();
    stops(agrees('filter(-3..3, a => 12 % a == 0)[-2]', {}, [{}], true));
    stops(
      agrees('last(filter(1..n, a => n % a == 0 and a < n))', N, [
        { n: 360 },
        { n: 7 },
        { n: 1 },
      ])
    );
    // From the end, 0 comes before -1, the last element kept: the pole.
    const before = 'last(filter(-3..0, a => 12 % a == 0))';
    expect(engineValue(before, {}, {})).toEqual('-1');
    expect(inBigint(before, {}, {})).toBeNaN();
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
