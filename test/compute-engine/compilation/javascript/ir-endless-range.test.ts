/**
 * Reads of an endless list on JavaScript, in the default mode and in
 * `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`, "Endless lists";
 * `compilation/ir/README.md`, "Endless lists"): a `Range` whose end is
 * `+oo`, under any number of `Map`, `Filter`, `Drop`, `DropWhile` and
 * `Comprehension` of one clause, or a local that holds one.
 *
 * - `Find(S, p)` and `First(S)` are a loop that stops at the element found.
 * - `S[i]`, `Second(S)` and `Third(S)` are the element at an index.
 * - `Take(S, m)` and `S[..m]` are the list of the first `m` elements, and
 *   `S[lo..hi]` the list of the elements at those positions.
 * - `TakeWhile(S, p)` is the list of the elements before the first that
 *   `p` fails for.
 * - `Any(S, p)`, `All(S, p)` and `IndexWhere(S, p)` are a loop that stops at
 *   the element that decides.
 * - Every other read declines, and so does a function with an effect, a
 *   range that goes down, a step that is not an integer, the interval mode
 *   and GLSL.
 *
 * Each program gives the interpreter's value, with the passes and with
 * none. Every search finds its element within a few thousand passes, and
 * each run has a time limit.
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

type Mode = 'default' | 'bigint';
type Types = Record<string, string>;
type Inputs = Record<string, number>;

/** A value as a tree: a list or a tuple is an array of its elements, and a
 *  number, of either mode, or a boolean is its text. */
type Tree = string | Tree[];

function tree(x: unknown): Tree {
  if (['bigint', 'number', 'boolean'].includes(typeof x)) return String(x);
  if (Array.isArray(x)) return x.map(tree);
  throw new Error(`cannot read ${String(x)}`);
}

/** The interpreter's value as a tree, in the terms of `tree()`. */
function engineTree(e: Expression): Tree {
  if (isNumber(e))
    return e.isInteger === true ? String(toBigint(e)) : String(e.re);
  if (isSymbol(e, 'True')) return 'true';
  if (isSymbol(e, 'False')) return 'false';
  if (isFunction(e, 'List') || isFunction(e, 'Tuple'))
    return e.ops.map(engineTree);
  if (e.isFiniteCollection === true) return [...e.each()].map(engineTree);
  throw new Error(`cannot read the value ${e.toString()}`);
}

/** The Epsil program `source`, with the inputs declared in `types`. */
function expression(source: string, types: Types) {
  const ce = new ComputeEngine();
  for (const [name, type] of Object.entries(types)) ce.declare(name, type);
  const { ast } = parseSource(source, 'test.epsil', ce);
  resolveLibraryNames(ast!, source, ce);
  const e = ce.box(ast!);
  return { ce, expr: isFunction(e, 'Program') ? ce._fn('Block', e.ops) : e };
}

/** Run `f` with a time limit of the engine `ce`. */
const limited = <T>(ce: ComputeEngine, f: () => T): T =>
  ce.withTimeLimit(20_000, f);

const option = (mode: Mode) => (mode === 'bigint' ? { mode: 'bigint' } : {});

/** The runs of the code of `source` in `mode`, with the passes and with
 *  none, and the code with the passes. */
function both(source: string, types: Types, mode: Mode) {
  const withPasses = expression(source, types);
  const r = compile(withPasses.expr, {
    ...option(mode),
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  const none = expression(source, types);
  const plain = compileSlice(none.expr, {
    target: 'javascript',
    ...option(mode),
    passes: false,
  } as never);
  const cells = (x: Inputs) =>
    mode === 'bigint'
      ? Object.fromEntries(Object.entries(x).map(([k, v]) => [k, BigInt(v)]))
      : x;
  return {
    runs: [
      (x: Inputs) => limited(withPasses.ce, () => r.run!(x as never)),
      (x: Inputs) => limited(none.ce, () => plain.run(cells(x) as never)),
    ],
    code: r.code,
  };
}

/** `source` compiles in each of `modes`, and at each of `inputs` its value,
 *  with the passes and with none, is the interpreter's. The code of the
 *  last mode, with the passes. */
function agrees(
  source: string,
  types: Types = {},
  inputs: Inputs[] = [{}],
  modes: Mode[] = ['default', 'bigint']
): string {
  let code = '';
  for (const mode of modes) {
    const compiled = both(source, types, mode);
    code = compiled.code;
    for (const x of inputs) {
      const { ce, expr } = expression(source, types);
      const values = Object.fromEntries(
        Object.entries(x).map(([k, v]) => [k, ce.number(v)])
      );
      const want = engineTree(limited(ce, () => expr.subs(values).evaluate()));
      for (const run of compiled.runs) expect(tree(run(x))).toEqual(want);
    }
  }
  return code;
}

/** `source` declines in `mode`, for a stated cause; the message. */
function declines(
  source: string,
  types: Types = {},
  options: object = {}
): string {
  let message: string;
  try {
    compile(expression(source, types).expr, {
      fallback: false,
      ...options,
    } as never);
    throw new Error(`${source} compiles`);
  } catch (e) {
    message = String(e);
  }
  expect(message).toMatch(/^CompileDeclineError: /);
  expect(message).not.toMatch(/internal error| compiles$/);
  return message;
}

/** `source` compiles in each mode and its value at `input`, with the
 *  passes and with none, is `want`, as is the interpreter's: for a form that
 *  the interpreter can leave unevaluated (a prefix whose end it does not
 *  find within its limits). */
function gives(
  source: string,
  want: Tree,
  types: Types = {},
  input: Inputs = {}
) {
  agrees(source, types, [input]);
  for (const mode of ['default', 'bigint'] as const)
    for (const run of both(source, types, mode).runs)
      expect(tree(run(input))).toEqual(want);
}

const K = { k: 'integer' };
const KM = { k: 'integer', m: 'integer' };

describe('Find and First of an endless list', () => {
  test('Find over a range is a loop that stops, and makes no list', () => {
    const code = agrees('find(1001..oo, n => n % 7 == 0)');
    expect(code).toMatch(/for \(/);
    expect(code).not.toMatch(/new Array|\[\]|\.push\(/);
    agrees('find(1..oo, n => n * n > k)', K, [{ k: 50 }, { k: 0 }, { k: -3 }]);
    agrees('find(k..oo, n => n % 7 == 0)', K, [{ k: 50 }, { k: -20 }]);
    agrees('find(1..oo, n => n > 20000)');
    agrees('find(1..oo, isPrime)');
  });

  test('a step, and a start that is a real number', () => {
    agrees('find(Range(5, oo, 3), n => n % 2 == 0)');
    agrees('find(Range(k, oo, 4), n => n % 3 == 0)', K, [{ k: 1 }, { k: 9 }]);
    agrees('find(1.5..oo, n => n > 3)', {}, [{}], ['default']);
    agrees('listFrom((1.5..oo)[n => n > 3][..2])', {}, [{}], ['default']);
  });

  test('Find over a Map and a Filter runs each function up to the element found', () => {
    agrees('find(map(n => n * (n + 1) / 2, 1..oo), t => t > 100)');
    agrees(
      'find(map(n => n * (n + 1) / 2, filter(1..oo, n => n % 2 == 1)), t => t > 100)'
    );
    agrees('find(filter(map(n => n * n, 1..oo), s => s % 2 == 0), s => s > 50)');
    agrees(
      'find(filter(filter(1..oo, n => n % 2 == 0), n => n % 3 == 0), n => n > 20)'
    );
  });

  test('First of a Filter and of a Map', () => {
    agrees('first(filter(1..oo, n => n > 10))');
    agrees('first(filter(k..oo, isPrime))', K, [{ k: 20 }, { k: 90 }]);
    agrees('first(map(n => n * 2, 1..oo))');
    agrees('first(k..oo)', K, [{ k: 7 }]);
  });

  test('in a function, a comprehension and a conditional', () => {
    agrees('f(k) = find(k..oo, n => n % 7 == 0)\nf(3) + f(20)');
    agrees('[find(n..oo, isPrime) for n in 20..25]');
    agrees('if k > 0 { find(k..oo, n => n % 7 == 0) } else { 0 }', K, [
      { k: 9 },
      { k: -9 },
    ]);
  });

  test('the corpus programs', () => {
    agrees(
      'triangle(n) = n * (n + 1) / 2\nfind(map(triangle, 1..oo), t => sigma0(t) > 100)'
    );
    agrees(
      'isHarshad(n) = n % digitSum(n) == 0\n(listFrom((1..oo)[isHarshad][..20]), find(1001..oo, isHarshad))'
    );
  });
});

describe('Any, All and IndexWhere of an endless list', () => {
  test('over a range, a Map and a Drop: a loop that stops', () => {
    const code = agrees('any(1..oo, n => n * n > 5000)');
    expect(code).toMatch(/for \(/);
    expect(code).not.toMatch(/new Array|\[\]|\.push\(/);
    agrees('any(k..oo, n => n % 7 == 0)', K, [{ k: 50 }, { k: -20 }]);
    agrees('all(1..oo, n => n * n < 5000)');
    agrees('all(map(n => n * n, k..oo), s => s > 5)', K, [{ k: 1 }, { k: -4 }]);
    agrees('indexWhere(k..oo, n => n % 7 == 0)', K, [{ k: 50 }, { k: -21 }]);
    agrees('indexWhere(drop(1..oo, 3), n => n > 10)');
    agrees('any(1.5..oo, n => n > 3)', {}, [{}], ['default']);
  });

  test('over a Filter, IndexWhere counts the elements kept', () => {
    agrees('any(filter(1..oo, isPrime), p => p > 100)');
    agrees('all(filter(1..oo, isPrime), p => p % 2 == 1)');
    agrees('indexWhere(filter(1..oo, isPrime), p => p > k)', K, [
      { k: 0 },
      { k: 2 },
      { k: 100 },
    ]);
    agrees('indexWhere(map(n => n^2, filter(1..oo, isPrime)), s => s > 100)');
    agrees('indexWhere(filter(map(n => n^2, 1..oo), s => s % 2 == 0), s => s > 50)');
  });

  test('a search that no element decides does not end', () => {
    // A code that dropped the loop would answer.
    for (const source of [
      'any(1..oo, n => n < 0)',
      'all(1..oo, n => n > 0)',
      'indexWhere(filter(1..oo, n => n % 2 == 0), n => n < 0)',
    ])
      for (const mode of ['default', 'bigint'] as const) {
        const { ce, expr } = expression(source, {});
        const r = compile(expr, { ...option(mode), fallback: false } as never);
        expect(() => ce.withTimeLimit(100, () => r.run!({}))).toThrow(
          /timeout|time limit/i
        );
      }
  });

  test('a predicate with an effect, or that is not a boolean', () => {
    for (const h of ['any', 'all', 'indexWhere'])
      expect(declines(`${h}(1..oo, n => n + random() > 3)`)).toMatch(
        /of an endless list with an effect/
      );
    declines('indexWhere(filter(1..oo, isPrime), p => p + 1)');
  });
});

describe('a comprehension over an endless range', () => {
  test('with and without a condition, under each read', () => {
    agrees('first([k * k for k in 1..oo if k % 3 == 0])');
    agrees('find([k * k for k in 1..oo], s => s > 50)');
    agrees('listFrom(take([p for p in 1..oo if p % 4 == 1 and isPrime(p)], 10))');
    agrees('listFrom(take([k * (k + 1) / 2 for k in 1..oo], 5))');
    agrees('listFrom([k * k for k in n..oo if isPrime(k)][..3])', {
      n: 'integer',
    }, [{ n: 10 }]);
    agrees('[k * k for k in 1..oo][4]');
    agrees('find([k + 1 for k in filter(1..oo, isPrime)], s => s % 7 == 0)');
  });

  test('an element that is a tuple declines', () => {
    expect(declines('listFrom(take([(k, k) for k in 1..oo], 2))')).toMatch(
      /`Take` of an endless list of other than real numbers/
    );
  });
});

describe('the element of an endless list at an index', () => {
  const I = { i: 'integer' };

  test('with no Filter, the element at the index of the range', () => {
    agrees('(1..oo)[5]');
    agrees('third(map(n => n * n, 1..oo))');
    agrees('map(n => n * n, 1..oo)[4]');
    agrees('map(n => n * n, k..oo)[i]', { ...K, ...I }, [
      { k: 3, i: 1 },
      { k: -4, i: 6 },
    ]);
  });

  test('with a Filter, the last of the first elements kept', () => {
    // A loop that carries the index found last: no list.
    expect(agrees('filter(1..oo, isPrime)[10]')).not.toMatch(
      /new Array|\[\]|\.push\(/
    );
    agrees('filter(1..oo, isPrime)[1]');
    agrees('second(filter(1..oo, isPrime))');
    agrees('third(filter(1..oo, n => n % 4 == 1))');
    agrees('filter(1..oo, isPrime)[i]', I, [{ i: 1 }, { i: 6 }, { i: 25 }]);
    agrees('[k * k for k in 1..oo if isPrime(k)][i]', I, [{ i: 5 }]);
  });

  test('with a Filter under a Map, two Filters, a step and a real start', () => {
    const at = [{ i: 1 }, { i: 2 }, { i: 7 }];
    agrees('filter(map(n => n + 1, 1..oo), isPrime)[i]', I, at);
    agrees('map(n => n * n, filter(1..oo, isPrime))[i]', I, at);
    agrees('filter(filter(1..oo, isPrime), n => n % 4 == 1)[i]', I, at);
    agrees('filter(Range(2, oo, 3), n => n % 2 == 0)[i]', I, at);
    agrees(
      'filter(k..oo, n => n > 3)[i]',
      { k: 'real', ...I },
      [
        { k: 1.5, i: 1 },
        { k: 2.25, i: 4 },
      ],
      ['default']
    );
  });

  test('an index below 1 at run time is NaN', () => {
    // The interpreter gives NaN at 0, and leaves a negative index.
    for (const source of ['filter(1..oo, isPrime)[i]', '(1..oo)[i]'])
      for (const mode of ['default', 'bigint'] as const)
        for (const run of both(source, I, mode).runs)
          for (const i of [0, -2]) expect(run({ i })).toBeNaN();
  });

  test('a constant index below 1 and an index that is not an integer decline', () => {
    for (const source of ['filter(1..oo, isPrime)[0]', '(1..oo)[-1]'])
      for (const mode of [{}, { mode: 'bigint' }])
        expect(declines(source, {}, mode)).toMatch(
          /an index below 1 of an endless list/
        );
    expect(declines('(1..oo)[x]', { x: 'real' })).toMatch(
      /an index of an endless list that is not an integer/
    );
  });
});

describe('the first elements of an endless list', () => {
  test('with no Filter, the elements at the first indices', () => {
    agrees('take(1..oo, 5)');
    agrees('take(1..oo, 0)');
    agrees('take(k..oo, m)', KM, [
      { k: 50, m: 3 },
      { k: -2, m: 0 },
    ]);
    agrees('listFrom(take(map(n => n * n, 1..oo), 5))');
    agrees('listFrom((1..oo)[..4])');
    agrees('sum(take(Range(1, oo, 2), 10))');
  });

  test('with a Filter, each element is found from the one before', () => {
    agrees('take(filter(1..oo, n => n % 3 == 0), 5)');
    agrees('listFrom((1..oo)[n => n % 3 == 0][..5])');
    agrees('listFrom(take(filter(1..oo, isPrime), 6))');
    agrees('listFrom(take(filter(1..oo, n => n > 3), 0))');
    agrees('listFrom((k..oo)[n => n % 7 == 0][..m])', KM, [
      { k: 50, m: 3 },
      { k: 50, m: 0 },
      { k: -10, m: 4 },
    ]);
    // The interpreter leaves this form unevaluated where an element comes
    // after many that are not kept (CE-3853): the value is stated.
    for (const mode of ['default', 'bigint'] as const)
      for (const run of both(
        'listFrom(take(filter(1..oo, n => n % 5000 == 0), 3))',
        {},
        mode
      ).runs)
        expect(tree(run({}))).toEqual(['5000', '10000', '15000']);
    agrees('sum(take(filter(1..oo, n => n % 2 == 0), 10))');
  });

  test('with a Map and a Filter in either order, and two Filters', () => {
    agrees('listFrom(take(map(n => n * n, filter(1..oo, n => n % 3 == 0)), 4))');
    agrees('listFrom(take(filter(map(n => n * n, 1..oo), n => n % 2 == 0), 4))');
    agrees(
      'listFrom(take(filter(filter(1..oo, n => n % 2 == 0), n => n % 3 == 0), 4))'
    );
  });

  test('a negative count gives no value, where the interpreter leaves the form', () => {
    for (const source of [
      'take(k..oo, m)',
      'listFrom((k..oo)[n => n % 7 == 0][..m])',
    ]) {
      const { ce, expr } = expression(source, KM);
      const left = expr.subs({ k: ce.number(5), m: ce.number(-1) }).evaluate();
      expect(isNumber(left) || isFunction(left, 'List')).toBe(false);
      // The default mode throws; the bigint mode gives the number NaN.
      for (const run of both(source, KM, 'default').runs)
        expect(() => run({ k: 5, m: -1 })).toThrow();
      for (const run of both(source, KM, 'bigint').runs)
        expect(run({ k: 5, m: -1 })).toBeNaN();
    }
    expect(declines('take(1..oo, -2)')).toMatch(
      /a negative count of the elements of an unbounded list/
    );
    expect(declines('(1..oo)[n => n % 3 == 0][..-2]')).toMatch(
      /a negative count of the elements of an unbounded list/
    );
  });
});

describe('Drop and DropWhile of an endless list', () => {
  const M = { m: 'integer' };

  test('with no Filter, the range from a later index', () => {
    agrees('first(drop(1..oo, 3))');
    agrees('find(drop(1..oo, 10), isPrime)');
    agrees('listFrom(take(drop(map(n => n * n, 1..oo), 2), 4))');
    agrees('drop(k..oo, m)[2]', KM, [
      { k: 5, m: 0 },
      { k: -3, m: 4 },
    ]);
  });

  test('with a Filter, the elements kept are counted', () => {
    agrees('first(drop(filter(1..oo, isPrime), 3))');
    agrees('listFrom(take(drop(filter(1..oo, isPrime), 3), 4))');
    agrees('first(drop(filter(1..oo, isPrime), m))', M, [
      { m: 0 },
      { m: 1 },
      { m: 4 },
    ]);
    // A Filter over a Drop sees the elements after those dropped only.
    agrees('first(filter(drop(filter(1..oo, isPrime), 3), p => p % 4 == 1))');
    agrees('drop(drop(filter(1..oo, isPrime), 2), 3)[2]');
  });

  test('DropWhile starts at the first element that the predicate fails for', () => {
    agrees('first(dropWhile(1..oo, n => n * n < 1000))');
    agrees('listFrom(take(dropWhile(filter(1..oo, isPrime), p => p < 50), 3))');
    agrees('first(dropWhile(drop(filter(1..oo, isPrime), 2), p => p < 20))');
    agrees('dropWhile(map(n => n * n, k..oo), s => s < m)[2]', KM, [
      { k: 1, m: 50 },
      { k: 9, m: 0 },
    ]);
  });

  test('a negative count gives no value, where the interpreter leaves the form', () => {
    const source = 'first(drop(filter(1..oo, isPrime), m))';
    const { ce, expr } = expression(source, M);
    expect(isNumber(expr.subs({ m: ce.number(-1) }).evaluate())).toBe(false);
    for (const run of both(source, M, 'default').runs)
      expect(() => run({ m: -1 })).toThrow();
    for (const run of both(source, M, 'bigint').runs)
      expect(run({ m: -1 })).toBeNaN();
    expect(declines('first(drop(1..oo, -2))')).toMatch(
      /a negative count of the elements of an unbounded list/
    );
  });
});

describe('TakeWhile of an endless list', () => {
  test('with no Filter, the elements below the index found', () => {
    gives('listFrom(takeWhile(1..oo, n => n * n < 50))', [
      ...'1234567',
    ]);
    gives('listFrom(takeWhile(1..oo, n => n < 1))', []);
    // Every operator that reads the whole list, also under a `Map` or a
    // `Filter`.
    gives('product(takeWhile(k..oo, n => n < 6))', '120', K, { k: 1 });
    gives('last(takeWhile(k..oo, n => n < 9))', '8', K, { k: 1 });
    gives(
      'max(takeWhile(map(n => n * (10 - n), k..oo), n => n > 0))',
      '25',
      K,
      { k: 1 }
    );
    gives(
      'min(takeWhile(map(n => n * (10 - n), k..oo), n => n > 0))',
      '9',
      K,
      { k: 1 }
    );
    gives('sum(map(n => n * n, takeWhile(k..oo, n => n < 5)))', '30', K, {
      k: 1,
    });
    gives('length(filter(takeWhile(k..oo, n => n < 50), isPrime))', '15', K, {
      k: 1,
    });
    gives(
      'reduce(takeWhile(k..oo, n => n < 6), (a, x) => a + 2 * x, 0)',
      '30',
      K,
      { k: 1 }
    );
    gives('length(takeWhile(map(n => n * n, 1..oo), s => s < 1000))', '31');
    gives('sum(takeWhile(map(n => n * n, k..oo), s => s < 50))', '135', K, {
      k: 3,
    });
  });

  test('with a Filter, the elements kept below the index found', () => {
    gives(
      'listFrom(takeWhile(filter(1..oo, isPrime), p => p < 30))',
      [2, 3, 5, 7, 11, 13, 17, 19, 23, 29].map(String)
    );
    gives('sum(takeWhile(filter(1..oo, isPrime), p => p < 100))', '1060');
    gives('sum(takeWhile(filter(1..oo, isPrime), p => p < k))', '1060', K, {
      k: 100,
    });
    gives(
      'listFrom(takeWhile(map(n => n * n, filter(1..oo, isPrime)), s => s < 200))',
      [4, 9, 25, 49, 121, 169].map(String)
    );
    gives(
      'sum(takeWhile([k * k for k in 1..oo if k % 2 == 1], s => s < 200))',
      '455'
    );
    gives('listFrom(takeWhile(filter(1..oo, isPrime), p => p < 2))', []);
  });
});

describe('a span of an endless list', () => {
  test('the elements at the positions of the span', () => {
    agrees('listFrom((1..oo)[2..5])');
    agrees('listFrom((1..oo)[n => n % 3 == 0][1..5])');
    agrees('listFrom(filter(1..oo, isPrime)[3..6])');
    agrees('sum(map(n => n * n, 1..oo)[3..5])');
    agrees('listFrom(filter(1..oo, isPrime)[k..m])', KM, [
      { k: 3, m: 6 },
      { k: 1, m: 1 },
      { k: 6, m: 3 },
    ]);
    agrees('listFrom((k..oo)[2..m])', KM, [
      { k: 10, m: 4 },
      { k: 10, m: 1 },
    ]);
  });

  test('a span from below 1 gives no list', () => {
    // The interpreter gives NaN for the position 0, and leaves a negative
    // one unevaluated.
    for (const source of [
      'listFrom(filter(1..oo, isPrime)[k..m])',
      'listFrom((1..oo)[k..m])',
    ]) {
      for (const run of both(source, KM, 'default').runs)
        for (const k of [0, -2]) expect(() => run({ k, m: 3 })).toThrow();
      for (const run of both(source, KM, 'bigint').runs)
        for (const k of [0, -2]) expect(run({ k, m: 3 })).toBeNaN();
    }
    for (const mode of [{}, { mode: 'bigint' }])
      expect(declines('listFrom((1..oo)[0..2])', {}, mode)).toMatch(
        /an index below 1 of an endless list/
      );
    expect(declines('listFrom((1..oo)[x..5])', { x: 'real' })).toMatch(
      /a span of an endless list whose bounds are not integers/
    );
  });
});

describe('a local that holds an endless list', () => {
  const block = (...lines: string[]) => `do {\n${lines.join('\n')}\n}`;
  const PRIMES = 'let primes = filter(1..oo, isPrime)';

  test('each read of the local is a read of the list', () => {
    agrees(block('let t = [k^2 for k in 1..oo]', 't[5]'));
    agrees(block(PRIMES, 'primes[10]'));
    agrees(block(PRIMES, 'primes[3] + primes[4]'));
    agrees(block(PRIMES, 'listFrom(take(primes, 5))'));
    agrees(block(PRIMES, 'find(primes, p => p > 100)'));
    agrees(block(PRIMES, 'listFrom(primes[2..4])'));
    gives(block(PRIMES, 'sum(takeWhile(primes, p => p < 30))'), '129');
    agrees(block('let t = drop(filter(1..oo, isPrime), 3)', 'listFrom(take(t, 3))'));
  });

  test('Any, All and IndexWhere of the local', () => {
    agrees(block(PRIMES, 'any(primes, p => p > 50)'));
    agrees(block(PRIMES, 'all(primes, p => p < 50)'));
    agrees(block(PRIMES, 'indexWhere(primes, p => p > 50)'));
  });

  test('a local of the program itself', () => {
    agrees(`${PRIMES}\nfind(primes, p => p > 100)`);
    agrees(`${PRIMES}\nlet big = drop(primes, 9)\n(primes[2], first(big))`);
    for (const mode of [{}, { mode: 'bigint' }])
      declines(`${PRIMES}\nprimes = 1..oo\nfirst(primes)`, {}, mode);
  });

  test('after a copy of the program is made, which shares its scope', () => {
    const { ce, expr } = expression(block(PRIMES, 'find(primes, p => p > k)'), K);
    expr.subs({ k: ce.number(20) });
    const r = compile(expr, { fallback: false });
    expect(r.run!({ k: 20 })).toBe(23);
  });

  test('a local of a local, and of an input', () => {
    agrees(block(PRIMES, 'let big = filter(primes, p => p > 100)', 'first(big)'));
    agrees(block(PRIMES, 'let other = primes', 'second(other)'));
    agrees(block('let t = filter(k..oo, isPrime)', 'first(t)'), K, [
      { k: 20 },
      { k: 90 },
    ]);
    agrees(`f(n) = ${block('let t = filter(n..oo, isPrime)', 't[2]')}\nf(10) + f(50)`);
  });

  test('read in a loop and in a comprehension', () => {
    agrees(
      block(PRIMES, 'let s = 0', 'for i in 1..5 {', '  s = s + primes[i]', '}', 's')
    );
    agrees(block(PRIMES, 'sum([primes[i] for i in 1..5])'));
    // The index of the loop has the name of the parameter of the function.
    agrees(
      block(
        'let t = filter(1..oo, n => n % 3 == 0)',
        'let r = 0',
        'for n in 1..3 {',
        '  r = r + t[n]',
        '}',
        'r'
      )
    );
  });

  test('the start and the names of the functions are those of the declaration', () => {
    // The interpreter reads `a` where the list is declared.
    agrees(block('let a = 5', 'let t = a..oo', 'a = 7', 'first(t)'));
    agrees(block('let a = 3', 'let t = filter(1..oo, n => n % a == 0)', 't[4]'));
    // An input that only a function of the list reads, read twice.
    agrees(block('let t = filter(1..oo, n => n % k == 0)', 't[3] + t[4]'), K, [
      { k: 3 },
    ]);
    agrees(
      block('let t = map(n => sum([j * k for j in 1..n]), 1..oo)', 't[2] + t[3]'),
      K,
      [{ k: 2 }]
    );
    for (const mode of [{}, { mode: 'bigint' }]) {
      expect(
        declines(
          block('let a = 3', 'let t = filter(1..oo, n => n % a == 0)', 'a = 5', 't[4]'),
          {},
          mode
        )
      ).toMatch(/the endless list `t` read where `a`, which its functions read, is another value/);
      expect(
        declines(
          block(
            'let a = 2',
            'let t = filter(1..oo, n => n % a == 0)',
            'let r = 0',
            'for i in 1..3 {',
            '  a = a + 1',
            '  r = r + t[1]',
            '}',
            'r'
          ),
          {},
          mode
        )
      ).toMatch(/is another value/);
    }
  });

  test('every other read of the local declines, and so does a local written twice', () => {
    for (const mode of [{}, { mode: 'bigint' }]) {
      for (const read of ['listFrom(primes)', 'length(primes)', 'sum(primes)'])
        expect(declines(block(PRIMES, read), {}, mode)).toMatch(
          /the endless list `primes` read other than up to an element/
        );
      expect(
        declines(block('let t = 1..oo', 't = 5..oo', 'first(t)'), {}, mode)
      ).toMatch(
        /a `Range` of an operand that is a constant infinity|a number that is not an integer/
      );
      expect(
        declines(block(PRIMES, 'let g = i => primes[i]', 'g(3)'), {}, mode)
      ).toMatch(
        /a local function that reads `primes`|a function value that is not the program/
      );
    }
    // The search of a `Drop` or a `DropWhile` runs where the local is
    // declared, or where the list is read: a draw in it is an effect.
    expect(
      declines(block('let t = dropWhile(1..oo, n => n + random() < 3)', 'first(t)'))
    ).toMatch(/an endless list with an effect/);
    expect(
      declines(
        block('let t = drop(filter(1..oo, n => n + random() > 3), 2)', 'first(t)')
      )
    ).toMatch(/an endless list with an effect/);
    expect(declines('first(dropWhile(1..oo, n => n + random() < 3))')).toMatch(
      /`First` of an endless list with an effect/
    );
  });

  test('a name that a function binds itself is not a name of the block', () => {
    // The index of the sum inside the function, and the index of the
    // comprehension that reads the list.
    agrees(
      block(
        'let t = map(n => sum([j * j for j in 1..n]), 1..oo)',
        'sum([t[j] for j in 1..4])'
      )
    );
    agrees(
      block('let squares = [k^2 for k in 1..oo]', 'sum([squares[k] for k in 1..5])')
    );
    agrees(
      block(
        'let t = filter(1..oo, n => all(2..(n - 1), d => n % d != 0))',
        'let r = 0',
        'for d in 2..5 {',
        '  r = r + t[d]',
        '}',
        'r'
      )
    );
  });

  test('an empty span makes no search', () => {
    // No element is kept: a search would not end.
    agrees(block('let t = filter(1..oo, n => n < 0)', 'listFrom(t[5..2])'));
    // Bounds known at run time, and fewer than `lo - 1` elements kept.
    const types = { k: 'integer', lo: 'integer', hi: 'integer' };
    agrees('listFrom(filter(1..oo, n => n < k)[lo..hi])', types, [
      { k: 10, lo: 20, hi: 2 },
      { k: 10, lo: 3, hi: 5 },
      { k: 10, lo: 4, hi: 4 },
    ]);
  });
});

describe('Take of an Iterate in the bigint mode', () => {
  test('an element, the first one, and a function of the index', () => {
    const only: Mode[] = ['bigint'];
    agrees('iterate(x => x + 3, 1)[4]', {}, [{}], only);
    agrees('iterate(x => x + 3, 1)[i]', { i: 'integer' }, [{ i: 4 }], only);
    agrees('first(iterate(x => x * x + 1, 2))', {}, [{}], only);
    agrees('take(iterate((i, a) => a * i, 1), 25)', {}, [{}], only);
    agrees('take(iterate((i, a) => i * i), 4)', {}, [{}], only);
    agrees('take(iterate(a => a / 3, 81), 3)', {}, [{}], only);
    agrees('sum(take(iterate(x => 2 * x, 1), 80))', {}, [{}], only);
    // An index below 1 is the pole NaN, where the interpreter gives Missing.
    for (const run of both('iterate(x => x + 3, 1)[i]', { i: 'integer' }, 'bigint').runs)
      expect(run({ i: 0 })).toBeNaN();
    // A quotient that is not an integer throws.
    for (const run of both('take(iterate(a => a / 3, 81), 6)', {}, 'bigint').runs)
      expect(() => run({})).toThrow(RangeError);
  });

  test('the elements are integers of any size', () => {
    agrees('take(iterate(x => x + 3, 1), 5)', {}, [{}], ['bigint']);
    agrees('take(iterate(x => 2 * x, 1), n)', { n: 'integer' }, [
      { n: 70 },
      { n: 0 },
    ], ['bigint']);
    for (const run of both('take(iterate(x => 2 * x, 1), n)', { n: 'integer' }, 'bigint').runs)
      expect(run({ n: -1 })).toBeNaN();
  });
});

describe('the reads of an endless list that decline', () => {
  // The interpreter applies the predicate to the elements read; the list of
  // a `TakeWhile` is built whole, and the search of its end may not end. So
  // it compiles only under an operator that reads every element.
  test.each([
    ['first(takeWhile(k..oo, n => n > 0))'],
    ['take(takeWhile(k..oo, n => n < 9), 2)'],
    ['takeWhile(k..oo, n => n < 9)[2]'],
    ['find(takeWhile(k..oo, n => n > 0), n => n > 3)'],
    ['any(takeWhile(k..oo, n => n > 0), n => n > 3)'],
    ['takeWhile(k..oo, n => n < 9)'],
    ['do {\n  let t = takeWhile(k..oo, n => n > 0)\n  first(t)\n}'],
    ['do {\n  let t = takeWhile(k..oo, n => n < 9)\n  sum(t)\n}'],
  ])('%s', (source) => {
    for (const mode of [{}, { mode: 'bigint' }])
      expect(declines(source, { k: 'integer' }, mode)).toMatch(
        /a `TakeWhile` of an endless list that is not the operand of `Sum`/
      );
  });

  test.each([
    ['sum(1..oo)'],
    ['length(1..oo)'],
    ['last(filter(1..oo, n => n % 3 == 0))'],
    ['first((1..oo)[3..])'],
    ['listFrom((1..oo)[Range(1, 9, 2)])'],
    // With no step, a `Range` counts down where its end is below its start.
    ['listFrom((1..oo)[Range(5, 3)])'],
    ['listFrom((1..oo)[Range(2, 5)])'],
    ['reverse(map(n => n * n, 1..oo))'],
    ['count(filter(1..oo, n => n % 3 == 0))'],
    ['contains(1..oo, 5)'],
    ['any(map(isPrime, 1..oo))'],
    ['map(n => n * n, 1..oo)'],
  ])('%s', (source) => {
    expect(declines(source)).toMatch(
      /a `Range` of an operand that is a constant infinity or NaN/
    );
    expect(declines(source, {}, { mode: 'bigint' })).toMatch(
      /a number that is not an integer/
    );
  });

  test('a range that goes down, a start that is not finite, and a step that is not an integer', () => {
    for (const source of [
      'find(Range(10, -oo, -1), n => n < 3)',
      'first(Range(-oo, oo))',
      'find(Range(-oo, oo), n => n > 0)',
      'find(Range(1, oo, 0.5), n => n > 2)',
      'find(Range(1, oo, -2), n => n > 2)',
    ])
      expect(declines(source)).toMatch(/a `Range` of an operand that is/);
  });

  test('a function with an effect', () => {
    for (const mode of [{}, { mode: 'bigint' }])
      declines('let c = 0\nfind(1..oo, n => do { c = c + 1; n > 3 })', {}, mode);
    // A draw, in the predicate and in a `Map` under each read.
    const draw = (operator: string, ...rest: unknown[]) => {
      const ce = new ComputeEngine();
      const drawn = ['Function', ['Add', 'n', ['Random']], 'n'];
      const range = ['Range', 1, 'PositiveInfinity'];
      const source =
        operator === 'Find'
          ? ['Find', range, ['Function', ['Less', 3, drawn[1]], 'n']]
          : [operator, ['Map', drawn, range], ...rest];
      return () => compile(ce.box(source as never), { fallback: false });
    };
    expect(draw('Find')).toThrow(/`Find` of an endless list with an effect/);
    expect(draw('Take', 3)).toThrow(/`Take` of an endless list with an effect/);
    expect(draw('First')).toThrow(/`First` of an endless list with an effect/);
    expect(draw('At', 2)).toThrow(/`At` of an endless list with an effect/);
  });

  test('an element that is not a real number', () => {
    expect(declines('find(map(n => (n, n), 1..oo), t => t[1] > 2)')).toMatch(
      /`Find` of an endless list of other than real numbers/
    );
  });

  test('a count that is not an integer', () => {
    expect(declines('take(1..oo, x)', { x: 'real' })).toMatch(
      /a count that is not an integer/
    );
  });

  test('the interval mode and GLSL', () => {
    declines('find(1..oo, n => n * n > k)', K, { to: 'interval-js' });
    declines('first(filter(1..oo, n => n * n > k))', K, { to: 'interval-js' });
    expect(declines('find(1..oo, n => n * n > k)', K, { to: 'glsl' })).toMatch(
      /a `Range` of an operand that is a constant infinity or NaN/
    );
  });
});
