/**
 * Sets of integers on JavaScript, in the default mode and in
 * `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`, "Distinct numbers and
 * strings"; `integerSet()` in `compilation/ir/README.md`): `Set(a, b, …)` of
 * integers, `Union` of such sets, and a local of no stated type that holds
 * one, held as the ascending list of the distinct elements.
 *
 * - `Element(x, S)` and `NotElement(x, S)` of an integer `x`, `Length(S)`,
 *   `ListFrom(S)` and `Union` read such a set; a write of a local replaces
 *   it with another.
 * - `ListFrom(S)` compiles only where the interpreter lists the set in
 *   ascending order: a `Set`, and a `Union` of `Set`s of at most 100
 *   operands in all (CE-3975).
 * - Every other read of a set local declines, and so does a set of other
 *   than integers, a needle that is not an integer, a declared set type and
 *   every other set operator.
 *
 * Each program gives the interpreter's value, with the passes and with
 * none, and each run has a time limit.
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
  if (
    typeof x === 'bigint' ||
    typeof x === 'number' ||
    typeof x === 'boolean'
  )
    return String(x);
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
 *  none. */
function runs(source: string, types: Types, mode: Mode) {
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
  return [
    (x: Inputs) => limited(withPasses.ce, () => r.run!(x as never)),
    (x: Inputs) => limited(none.ce, () => plain.run(cells(x) as never)),
  ];
}

/** `source` compiles in each mode, and at each of `inputs` its value, with
 *  the passes and with none, is the interpreter's. */
function agrees(source: string, types: Types = {}, inputs: Inputs[] = [{}]) {
  for (const mode of ['default', 'bigint'] as const) {
    const compiled = runs(source, types, mode);
    for (const x of inputs) {
      const { ce, expr } = expression(source, types);
      const values = Object.fromEntries(
        Object.entries(x).map(([k, v]) => [k, ce.number(v)])
      );
      const want = engineTree(limited(ce, () => expr.subs(values).evaluate()));
      for (const run of compiled) expect(tree(run(x))).toEqual(want);
    }
  }
}

/** `source` declines in each mode; the message of the default mode. */
function declines(source: string, types: Types = {}): string {
  const messages = (['default', 'bigint'] as const).map((mode) => {
    try {
      compile(expression(source, types).expr, {
        fallback: false,
        ...option(mode),
      } as never);
      return `${source} compiles`;
    } catch (e) {
      return String(e);
    }
  });
  for (const m of messages) {
    expect(m).toMatch(/^CompileDeclineError: /);
    expect(m).not.toMatch(/internal error| compiles$/);
  }
  return messages[0];
}

const K = { k: 'integer' };

/** The corpus program `rosetta/happy-numbers.epsil` with its parameter
 *  stated `integer`; `step` computes the next term from `m`. */
const happy = (step = 'integerDigits(m) |> _^2 |> sum') => `
isHappyByHand(n: integer) = do {
  let seen = set()
  let m = n
  while m != 1 and m not in seen {
    seen = union(seen, set(m))
    m = ${step}
  }
  m == 1
}`;

describe('a local that holds a set of integers', () => {
  test('the happy numbers, by the set of the terms seen', () => {
    const source = `${happy()}\nlistFrom((1..oo)[isHappyByHand][..8])`;
    agrees(source);
    for (const mode of ['default', 'bigint'] as const)
      for (const run of runs(source, {}, mode))
        expect(tree(run({}))).toEqual(
          ['1', '7', '10', '13', '19', '23', '28', '31'].map(String)
        );
    agrees(`${happy()}\n[isHappyByHand(k) for k in 1..40]`);
  });

  test('the number of the terms seen after the loop', () => {
    agrees(
      `f(n: integer) = do {
  let seen = set()
  let m = n
  while m not in seen {
    seen = union(seen, set(m))
    m = (m * m + 1) % 17
  }
  length(seen)
}
f(k)`,
      K,
      [{ k: 0 }, { k: 3 }, { k: 16 }, { k: -5 }]
    );
  });

  test('a set local written once, read by a function literal', () => {
    agrees('let s = set(k, 1, k)\nlength(s)', K, [{ k: 1 }, { k: 4 }]);
    agrees('let s = set(1, 2)\nfilter(0..5, x => x in s)');
    agrees('let s = set(1, 2)\n[x in s for x in 0..3]');
    agrees('let s = set(1, 2)\nlet x = 2.0\nx in s');
  });

  test('a set local written by a statement and in a loop', () => {
    agrees(
      'let s = set(3, 1)\ns = union(s, set(k), set())\n(length(s), k in s, 2 in s)',
      K,
      [{ k: 2 }, { k: 3 }, { k: -7 }]
    );
    // More than 100 elements: the interpreter holds the `Union` as written.
    agrees(
      `let s = set()
let m = k
while m > 0 {
  s = union(s, set(m))
  m = m - 1
}
(length(s), 3 in s, k + 1 in s)`,
      K,
      [{ k: 5 }, { k: 104 }]
    );
  });

  test('integers above 2^53, in the bigint mode', () => {
    const k = 2n ** 60n;
    for (const [source, want] of [
      ['k in set(k + 1, k)', 'true'],
      ['k + 2 in set(k + 1, k)', 'false'],
      ['length(set(k + 1, k, k + 1))', '2'],
    ] as const) {
      const { ce, expr } = expression(source, K);
      const value = limited(ce, () =>
        expr.subs({ k: ce.number(k) }).evaluate()
      );
      expect(engineTree(value)).toEqual(want);
      const r = compile(expression(source, K).expr, {
        mode: 'bigint',
        fallback: false,
      } as never) as CompilationResult<'javascript'>;
      expect(tree(r.run!({ k } as never))).toEqual(want);
    }
    // The compiled list is ascending. The interpreter's is not (CE-3977):
    // with its fix this case compares the two, as the others do.
    const listed = compile(
      expression('listFrom(set(k, k + 2, k + 1))', K).expr,
      { mode: 'bigint', fallback: false } as never
    ) as CompilationResult<'javascript'>;
    expect(tree(listed.run!({ k } as never))).toEqual(
      [k, k + 1n, k + 2n].map(String)
    );
  });
});

describe('Set, Union, Element, NotElement, Length and ListFrom', () => {
  test('duplicates, order and the empty set', () => {
    agrees('length(set(3, 1, 3))');
    agrees('listFrom(set(3, 1, 3, -2))');
    agrees('listFrom(union(set(3, 1, 3), set()))');
    agrees('listFrom(union(set(), set()))');
    agrees('length(set())');
    agrees('listFrom(union(set(5, k), set(k, 2)))', K, [{ k: 2 }, { k: 9 }]);
  });

  test('membership of an integer', () => {
    agrees('4 in set(1, 4, 9)');
    agrees('k in set(1, 4, 9)', K, [{ k: 4 }, { k: 5 }]);
    agrees('k not in union(set(1), set(4, 9))', K, [{ k: 4 }, { k: 5 }]);
    agrees('k in set()', K, [{ k: 0 }]);
  });
});

describe('what declines', () => {
  test('a set of other than integers, and a needle that is not one', () => {
    expect(declines('let s = set(1.5, 2)\n2 in s')).toMatch(
      /a set of other than integers/
    );
    expect(declines('let s = set(1, 2)\nlet x = 1.5\nx in s')).toMatch(
      /`Element` of other than an integer in a set of integers/
    );
  });

  test('a read of a set local other than a set read', () => {
    expect(declines('let s = set(3, 1)\n[x * 2 for x in s]')).toMatch(
      /the set `s` read other than by `Union`, `Element`, `NotElement`, `Length` or `ListFrom`/
    );
    expect(
      declines('let s = set(3, 1)\nlet t = 0\nfor x in s { t = t + x }\nt')
    ).toMatch(/the set `s` read other than by/);
    expect(declines('let s = set(1, 2)\nsum(s)')).toMatch(
      /the operator `Set` is not supported by the compiler/
    );
    expect(declines('let s = set(1, 2)\ns')).toMatch(
      /the operator `Set` is not supported by the compiler/
    );
  });

  test('ListFrom of a set that the interpreter may hold as a Union', () => {
    const message =
      /`ListFrom` of a set that is not a `Set` or a `Union` of `Set`s of at most 100 elements in all/;
    expect(
      declines('let s = set(3, 1)\ns = union(s, set(k))\nlistFrom(s)', K)
    ).toMatch(message);
    expect(declines('let s = set(3, 1)\nlistFrom(s)')).toMatch(message);
    const many = (from: number) =>
      Array.from({ length: 51 }, (_, i) => from + i).join(', ');
    expect(
      declines(`listFrom(union(set(${many(60)}), set(${many(1)})))`)
    ).toMatch(message);
  });

  test('a declared set type and the other set operators', () => {
    expect(declines('let s: set<integer> = set(1, 2)\n2 in s')).toMatch(
      /the operator `Set` is not supported by the compiler/
    );
    expect(declines('length(intersection(set(1, 2), set(2)))')).toMatch(
      /the operator `Intersection` is not supported by the compiler/
    );
  });

  test('the corpus program as written', () => {
    // Its parameter has no stated type: in the default mode an element of
    // `1..oo` is a real number there, which a set of integers does not
    // search, and the static types do not decide the `Pipe` of the digits
    // (the first decline of the `bigint` mode). `IsHappy` is not compiled.
    const source = `${happy().replace('n: integer', 'n')}
(listFrom((1..oo)[isHappyByHand][..8]), listFrom((1..oo)[isHappy][..8]))`;
    expect(declines(source)).toMatch(
      /`NotElement` of other than an integer in a set of integers/
    );
    expect(declines('listFrom((1..oo)[isHappy][..8])')).toMatch(
      /`Filter` of a function that is not a literal of one parameter/
    );
  });
});
