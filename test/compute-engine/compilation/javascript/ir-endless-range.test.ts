/**
 * Reads of an endless list on JavaScript, in the default mode and in
 * `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`, "Endless lists";
 * `compilation/ir/README.md`, "Endless lists"): a `Range` whose end is
 * `+oo`, under any number of `Map`, `Filter` and `Comprehension` of one
 * clause.
 *
 * - `Find(S, p)` and `First(S)` are a loop that stops at the element found.
 * - `S[i]`, `Second(S)` and `Third(S)` are the element at an index.
 * - `Take(S, m)` and `S[..m]` are the list of the first `m` elements.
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
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';

type Mode = 'default' | 'bigint';
type Types = Record<string, string>;
type Inputs = Record<string, number>;

/** A value as a tree: a list or a tuple is an array of its elements, and a
 *  number, of either mode, is its text. */
type Tree = string | Tree[];

function tree(x: unknown): Tree {
  if (typeof x === 'bigint' || typeof x === 'number') return String(x);
  if (Array.isArray(x)) return x.map(tree);
  throw new Error(`cannot read ${String(x)}`);
}

/** The interpreter's value as a tree, in the terms of `tree()`. */
function engineTree(e: Expression): Tree {
  if (isNumber(e))
    return e.isInteger === true ? String(toBigint(e)) : String(e.re);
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
  test.each([
    ['sum(1..oo)'],
    ['length(1..oo)'],
    ['last(filter(1..oo, n => n % 3 == 0))'],
    ['(1..oo)[n => n % 3 == 0][2..4]'],
    ['listFrom((1..oo)[n => n % 3 == 0][1..5])'],
    ['reverse(map(n => n * n, 1..oo))'],
    ['count(filter(1..oo, n => n % 3 == 0))'],
    ['listFrom(takeWhile(1..oo, n => n^2 < 50))'],
    ['any(1..oo, n => n > 5)'],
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
