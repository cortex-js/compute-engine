/**
 * Records and dictionaries in `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`,
 * "The `bigint` mode"; `compilation/ir/README.md`, "Records"): a record is
 * the object (or, with no names, the array) of the default mode, and a field
 * that holds an integer is a `bigint`.
 *
 * - A record literal, a value of a nominal tuple type and of a declared
 *   record type, a field read, a record result of the entry and of a user
 *   function, also with fields beyond 2^53.
 * - A list of records: a filter on a field, a sort by the keys of `By`
 *   (one key, several, reversed) and by a comparator, a projection, a
 *   reduction over a field, an empty list.
 * - A dictionary: a constant key, a key known at run time, a key that the
 *   dictionary does not hold (the pole `NaN`), `Keys`, a loop over its
 *   keys, `DictionaryFrom`, and a dictionary of pipe branches.
 * - The corpus programs `workflows/qualifying` and `workflows/ticket-sales`.
 * - The declines that remain: a field that holds a real, a key that is not
 *   a string.
 *
 * Each program gives the interpreter's value, with the passes and with
 * none.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types.js';
import { compileSlice } from '../../../../src/compute-engine/compilation/ir/index.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';

/** A value as a tree: a list or a tuple is an array of its elements, a
 *  record or a dictionary an object of its fields, and a scalar is its
 *  text. */
type Tree = string | Tree[] | { [key: string]: Tree };

/** The value of compiled code: a `bigint` as its digits, a boolean as
 *  `True` or `False`, a string in quotes, `null` as `Nothing`. A `number`
 *  is marked with `#`, so that it never equals the text of an integer of
 *  the interpreter: the mode gives a `bigint`. */
function tree(x: unknown): Tree {
  if (typeof x === 'bigint') return String(x);
  if (typeof x === 'boolean') return x ? 'True' : 'False';
  if (typeof x === 'string') return `"${x}"`;
  if (typeof x === 'number') return `#${x}`;
  if (x === null) return 'Nothing';
  if (Array.isArray(x)) return x.map(tree);
  if (typeof x === 'object')
    return Object.fromEntries(
      Object.entries(x as object).map(([k, v]) => [k, tree(v)])
    );
  throw new Error(`cannot read ${String(x)}`);
}

/** The interpreter's value as a tree, in the terms of `tree()`. */
function engineTree(e: Expression): Tree {
  if (isNumber(e) && e.isInteger === true) return String(toBigint(e));
  if (isString(e)) return `"${e.string}"`;
  if (isSymbol(e, 'True')) return 'True';
  if (isSymbol(e, 'False')) return 'False';
  if (isSymbol(e, 'Nothing')) return 'Nothing';
  if (isDictionary(e))
    return Object.fromEntries(e.keys.map((k) => [k, engineTree(e.get(k)!)]));
  if (isFunction(e, 'List') || isFunction(e, 'Tuple'))
    return e.ops.map(engineTree);
  if (e.isFiniteCollection === true) return [...e.each()].map(engineTree);
  throw new Error(`cannot read the value ${e.toString()}`);
}

/** The program `source`, with the declarations of `prelude` in its
 *  engine. */
function boxed(source: string, prelude = ''): Expression {
  const ce = new ComputeEngine();
  if (prelude !== '') {
    const errors = executeEpsil(ce, prelude).diagnostics.filter(
      (d) => d.severity === 'error'
    );
    expect(errors).toEqual([]);
  }
  const { ast } = parseSource(source, 'test.epsil', ce);
  resolveLibraryNames(ast!, source, ce);
  const e = ce.box(ast!);
  return isFunction(e, 'Program') ? ce._fn('Block', e.ops) : e;
}

/** The code of `source` in the mode, with the passes and with none. */
function both(
  source: string,
  prelude = ''
): {
  runs: (() => unknown)[];
  code: string;
} {
  const r = compile(boxed(source, prelude), {
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  expect(r.mode).toBe('bigint');
  const plain = compileSlice(boxed(source, prelude), {
    target: 'javascript',
    mode: 'bigint',
    passes: false,
  });
  return {
    runs: [() => r.run!({} as never), () => plain.run({})],
    code: `${r.preamble ?? ''}\n${r.code}`,
  };
}

/** `source` compiles in the mode, and its value, with the passes and with
 *  none, is the interpreter's. The code with the passes, its preamble
 *  first. */
function agrees(source: string, prelude = ''): string {
  const { runs, code } = both(source, prelude);
  const want = engineTree(boxed(source, prelude).evaluate());
  for (const run of runs) expect(tree(run())).toEqual(want);
  return code;
}

/** `source` compiles in the mode, and its code gives the number NaN, with
 *  the passes and with none: a sub-expression has no finite value. */
function pole(source: string): void {
  for (const run of both(source).runs) expect(run()).toBeNaN();
}

/** The message of the decline of `source` in the mode. */
function declines(source: string, prelude = ''): string {
  try {
    compile(boxed(source, prelude), {
      mode: 'bigint',
      fallback: false,
    } as never);
  } catch (e) {
    return String(e);
  }
  throw new Error(`${source} compiles`);
}

const CORPUS = join(__dirname, '../../../epsil/corpus');

describe('bigint mode: records', () => {
  test('a record literal of integers, a string and a boolean, at several values', () => {
    const code = agrees(`
      f(n) = do {
        let r = {a: n, b: n * n, s: "x", t: n > 2}
        (r.a + r.b, r.s, r.t, r)
      }
      (f(0), f(-3), f(3), f(2^70), f(-(2^70) - 1))`);
    expect(code).toMatch(/\{ a: /);
  });

  test('a field of 2^70 and a list field', () => {
    agrees(`
      let r = {a: 2^70, b: [1, 2, 2^70 + 1]}
      (r.a + 1, r.b[3] - r.a, length(r.b), r)`);
  });

  test('a field of the value Nothing', () => {
    agrees('let r = {a: 1, b: Nothing}\nr');
  });

  test('a record of no names: a list literal of several types', () => {
    agrees('let r = [2^70, "a", true]\n(r[1] + 1, r[2], r[3], r)');
  });

  test('a record that a user function makes and reads', () => {
    agrees(`
      mk(n) = {a: n, b: n * n}
      sum2(r) = r.a + r.b
      (mk(2^40), sum2(mk(-7)), sum2(mk(2^70)), mk(0).b)`);
  });

  test('a record local that a loop writes whole', () => {
    agrees(`
      f(n) = do {
        let r = {a: 1, b: 2}
        for i in 1..n { r = {a: r.a + i * 2^62, b: r.b * 2} }
        (r.a, r.b)
      }
      (f(0), f(1), f(5))`);
  });

  test('a value of a nominal tuple type of integers', () => {
    const prelude = `
      type P = tuple<x: integer, y: integer>
      function sw(p: P) { P(p.y, p.x) }`;
    agrees(
      'let p = sw(P(2^70, -3))\n(p.x * p.y, p.x, p.y)',
      prelude
    );
    // The record result of the entry: an object of its field names.
    for (const run of both('sw(P(1, 2^70))', prelude).runs)
      expect(run()).toEqual({ x: 2n ** 70n, y: 1n });
  });

  test('a value of a declared record type', () => {
    agrees(
      'let f = Fig("a", 2^70)\n(f.n + 1, f.kind)',
      `type Fig = record{kind: string, n: integer}
       function Fig(kind: string, n: integer) { {kind: kind, n: n} }`
    );
  });
});

describe('bigint mode: lists of records', () => {
  const XS = 'let xs = [{k: 3, v: 2^70}, {k: 1, v: 5}, {k: 2, v: 7}, {k: 1, v: -2}]';

  test('a filter on a field and a projection', () => {
    agrees(`${XS}\n(xs[_.k > 1]["v"], xs[_.k > 5]["v"], length(xs[_.k > 5]))`);
  });

  test('a sort by one key, by two, and reversed', () => {
    const code = agrees(`${XS}
      (sort(xs, by(_.k))["v"], sort(xs, by(_.k, _.v))["v"],
       sort(xs, reverse(by(_.k)))["v"], sort(xs, by(_.v))["k"])`);
    // No value of the mode is NaN: the keys are compared with no test.
    expect(code).not.toMatch(/isNaN/);
    expect(code).toMatch(/_SYS\.bordering/);
  });

  test('keys that differ only beyond 2^53, and equal keys in their order', () => {
    const big = `let ys = [{k: 2^70 + 1, v: 1}, {k: 2^70, v: 2},
      {k: 2^70 + 1, v: 3}, {k: 2^70 + 2, v: 4}, {k: 2^70, v: 5}]`;
    agrees(`${big}
      (sort(ys, by(_.k))["v"], sort(ys, reverse(by(_.k)))["v"],
       sort(ys, by(_.k, reverse(by(_.v))))["v"],
       sort([2^70 + 1, 2^70, 2^70 + 2], (a, b) -> a - b))`);
  });

  test('the first and the last record of a sort', () => {
    agrees(`${XS}
      (first(sort(xs, by(_.k))).v, last(sort(xs, by(_.k))).v,
       first(sort(xs, by(_.v))).k)`);
  });

  test('an ordering bound to a name and read by an index', () => {
    agrees(`${XS}
      let rank = by(reverse(by(_.k)), _.v)
      xs[rank]["v"]`);
  });

  test('a sort by a comparator', () => {
    agrees(`${XS}
      (sort(xs["v"], (a, b) -> a > b), sort(xs["v"], (a, b) -> a - b),
       sort([3, 2^70, -1, 3], (a, b) -> a < b))`);
  });

  test('a reduction over a field, the first and the last record', () => {
    agrees(`${XS}
      (sum(xs["v"]), max(xs["v"]), min(xs["k"]), first(xs).v + last(xs).v,
       reverse(xs)["k"], [x.v * x.k for x in xs if x.k > 1])`);
  });

  test('an index out of range, and the maximum of no field, are the pole NaN', () => {
    pole(`${XS}\nxs[9].v`);
    pole(`${XS}\nxs[0].v`);
    pole(`${XS}\nmax(xs[_.k > 5]["v"])`);
  });

  test('a prefix of a list of records', () => {
    agrees(`${XS}\nsort(xs, by(_.k))[..3]["v"]`);
  });

  test('a prefix of a length known only at run time declines', () => {
    expect(
      declines(`${XS}\n[sum(sort(xs, by(_.k))[..n]["v"]) for n in 1..4]`)
    ).toMatch(/a dynamic signed span operand/);
  });

  test('a membership stage', () => {
    agrees('[1, 2, 5, 7] |> set(2, 5)');
    agrees('[1, 2, 5, 7][set(2, 5)]');
    // An integer beyond 2^53 as a member declines, as in the default mode.
    expect(declines('[1, 2^70] |> set(2, 2^70)')).toMatch(
      /membership may compare an exact value with its double/
    );
  });
});

describe('bigint mode: dictionaries', () => {
  test('a constant key, a key known at run time and a list of keys', () => {
    const code = agrees(`
      let d = {adult: 12, child: 6, big: 2^70}
      let ks = ["big", "child", "adult"]
      (d["child"], d.big, d[ks[1]] * 2, ks |> d)`);
    expect(code).toMatch(/_SYS\.blookup/);
  });

  test('a key that the dictionary does not hold is the pole NaN', () => {
    pole('let d = {a: 1, b: 2}\nlet ks = ["a", "c"]\nd[ks[2]]');
    pole('let d = {a: 1, b: 2}\n["a", "c"] |> d');
  });

  test('a dictionary of strings at a key known at run time', () => {
    agrees(
      'let d = {a: "x", b: "y"}\nlet ks = ["b", "a"]\n(d[ks[1]], ks |> d)'
    );
  });

  test('Keys, Length, a loop over the keys and DictionaryFrom', () => {
    agrees(`
      let d = {a: 1, b: 2^70}
      let s = 0
      for k in keys(d) { s = s + d[k] }
      let e = dictionaryFrom([("x", 1), ("y", 2^70), ("x", 3)])
      (keys(d), length(d), s, e.x, e)`);
  });

  test('a dictionary of pipe branches, also of an empty list', () => {
    agrees('[1, 2, 2^70] |> {count: length, total: sum, top: max}');
    agrees('[1, 2, 2^70][_ > 2^71] |> {count: length, total: sum}');
    agrees('[1, 2, 2^70] |> (sum, length, first, last)');
  });

  test('a mean that is not an integer throws a RangeError', () => {
    for (const run of both('[1, 2, 4] |> {n: length, m: mean}').runs)
      expect(run).toThrow(RangeError);
  });
});

describe('bigint mode: the corpus programs of records', () => {
  test.each(['workflows/qualifying.epsil', 'workflows/ticket-sales.epsil'])(
    '%s',
    (name) => {
      agrees(readFileSync(join(CORPUS, name), 'utf8'));
    }
  );
});

describe('bigint mode: the declines of records that remain', () => {
  test('a field that holds a real', () => {
    expect(declines('let r = {a: 1.5, b: 3}\nr.b')).toMatch(
      /not an integer/
    );
    expect(declines('let r = {a: 3}\nr.a / 2')).toMatch(/not an integer/);
  });

  test('a record of a field declared real', () => {
    expect(
      declines('P(2, 3)', 'type P = tuple<x: real, y: real>')
    ).toMatch(/a field of the lane real/);
  });

  test('a key that is not a string', () => {
    expect(declines('let d = {a: 1, b: 2}\nd[1]')).toMatch(
      /not a constant key/
    );
    expect(declines('let d = {a: 1, b: 2}\n[1, 2] |> d')).toMatch(
      /string keys/
    );
  });
});
