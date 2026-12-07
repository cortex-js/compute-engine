/**
 * Four constructs of Tycho's drawing prelude that declined in compiled
 * JavaScript, so a timer callback that reached one ran in the interpreter:
 *
 * - CE-1968: `b is tuple<real, real>` of a parameter `b: any` that takes a
 *   `Tuple` literal of numbers. The test is decided by the static type of
 *   the argument (`IRType.proven`, `heldOf()` of `lower-functions.ts`);
 *   where it does not prove the type (`(t, sqrt(t - 5))`), the compilation
 *   declines. CE-2044: the same for a `Tuple` literal of points
 *   (`((0, 0), (t, 1))`, the rectangle of `image`). CE-2098: also in code
 *   that gives the result to a function of the host, where the record of
 *   the literal has the head `Tuple`.
 * - CE-1970: `N(options, 15)` of a dictionary literal whose values are
 *   tuples, lists, strings and booleans (`numeric()` of `lower-match.ts`).
 * - CE-1971: `length(listFrom(parts))` of a rest parameter `...parts`.
 * - CE-1969: a boolean at a parameter of type `any`, also as the value of
 *   a dictionary that a loop over its keys reads (`heldOf()`).
 * - CE-2036: `opts["opacity"] is real` of a field of a dictionary literal
 *   read by its key, decided by the static type of the field
 *   (`IRType.proven`, `matchesType()` of `lower-match.ts`).
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { executeEpsil } from '../../../../src/epsil';
import {
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards';

const PRELUDE = `
type R = record{kind: string, geom: list}
function R(kind: string, geom: list) -> R { {kind -> kind, geom -> geom} }
function tested(b: any) -> real { if b is tuple<real, real> { b[1] } else { 0 } }
function testedInt(b: any) -> real { if b is tuple<integer, integer> { b[1] } else { 0 } }
function sum2(b: any) -> real { if b is tuple<real, real> { b[1] + b[2] } else { -1 } }
function forward(b: any) -> real { tested(b) }
function rect(b: any) -> real { if b is tuple<tuple<real, real>, tuple<real, real>> { b[2][1] } else { 0 } }
function rectInt(b: any) -> real { if b is tuple<tuple<integer, integer>, tuple<real, real>> { 1 } else { 0 } }
function listed(b: any) -> real { if b is list<tuple<real, real>> { 1 } else { 0 } }
function mixed(b: any) -> real { if b is tuple<real, tuple<real, real>> { b[1] + b[2][2] } else { -1 } }
function forwardRect(b: any) -> real { rect(b) }
function rounded(options: any) -> R { R("canvas", [N(options, 15)]) }
function numeric(options: any) { N(options, 15) }
function variadic(...parts) -> real { length(listFrom(parts)) }
function counted(...parts) { length(listFrom(parts)) }
function one(v: any) -> real {
  if v is real { 1 } else if v is string { 10 } else if v is boolean { if v { 100 } else { 1000 } } else { 0 }
}
function kind(opts: dictionary) -> real {
  let n: real = 0
  for k in keys(opts) { n = n + one(opts[k]) }
  n
}
function opacity(opts: dictionary) -> real {
  if opts["opacity"] is real { opts["opacity"] } else { 0 }
}
function whole(opts: dictionary) -> real { if opts["opacity"] is integer { 1 } else { 0 } }
function ints(opts: dictionary) -> real { if opts["xs"] is list<integer> { 1 } else { 0 } }
function passOn(opts: dictionary) -> real { opacity(opts) }
function pts(opts: dictionary) -> real {
  if opts["pts"] is tuple<tuple<real, real>, tuple<real, integer>> { 1 } else { 0 }
}
function pick(a: any, b: any, c: boolean) -> real { pts(if c { {pts -> a} } else { {pts -> b} }) }
function pickAt(a: any, b: any, c: boolean) -> real {
  pts([{pts -> a}, {pts -> b}][if c { 1 } else { 2 }])
}
type Lst = record{__tag: string, xs: list<real> | nothing}
function Lst(k: string, xs: list<real> | nothing) -> Lst { {__tag -> "Lst", xs -> xs} }
function exact(g: Lst) -> real { if g.xs is list<rational> { 1 } else { 0 } }
function exactOne(a: any) -> real { exact(Lst("k", a)) }
function exactPick(a: any, b: any, c: boolean) -> real {
  exact(if c { Lst("k", a) } else { Lst("k", b) })
}
`;

/** The interpreter's value `x` as the compiled code gives it: a number as
 *  a double, a `Tuple` or a `List` as an array, a dictionary as an object
 *  of its keys, `Nothing` as `null`, and a record of a declared type (the
 *  head of its type applied to its dictionary) as that dictionary. */
function plain(x: Expression): unknown {
  if (isNumber(x)) return x.re;
  if (isString(x)) return x.string;
  if (isSymbol(x, 'True')) return true;
  if (isSymbol(x, 'False')) return false;
  if (isSymbol(x, 'Nothing')) return null;
  if (x.operator === 'Dictionary') {
    const out: Record<string, unknown> = {};
    const { entries } = x as unknown as { entries: [string, Expression][] };
    for (const [k, v] of entries) out[k] = plain(v);
    return out;
  }
  if (isFunction(x)) {
    if (x.operator === 'Tuple' || x.operator === 'List')
      return x.ops.map(plain);
    if (x.nops === 1 && x.ops[0].operator === 'Dictionary')
      return plain(x.ops[0]);
  }
  throw new Error(`no plain value for ${JSON.stringify(x.json)}`);
}

function run(
  program: string,
  t = 2
): { compiled?: unknown; error?: string; expected: unknown } {
  const ce = new ComputeEngine();
  const diags = [
    ...executeEpsil(ce, PRELUDE).diagnostics,
    ...executeEpsil(ce, `let frame = (t: real) => ${program}`).diagnostics,
  ].filter((d) => d.severity === 'error');
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  const expected = plain(ce.expr(['frame', t]).evaluate());
  try {
    const r = compile(ce.expr('frame').evaluate(), {
      to: 'javascript',
      fallback: false,
    } as any) as any;
    return { compiled: r.run(t), expected };
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0], expected };
  }
}

function same(program: string, t = 2) {
  const r = run(program, t);
  expect(r.error).toBeUndefined();
  expect(r.compiled).toEqual(r.expected);
}

function declines(program: string, reason: string) {
  expect(run(program).error).toContain(reason);
}

describe('CE-1968: a tuple type test of a parameter of type any', () => {
  test('a tuple whose static type proves the type', () => {
    same('tested((t, 1))');
    same('tested((1, 2))');
    same('sum2((t, 1))');
  });
  test('two calls with tuples of two proofs: one function each', () => {
    same('tested((t, 1)) + tested((3, 4))');
  });
  test('a tuple passed on to another parameter of type any', () => {
    same('forward((t, 1))');
  });
  test('a tuple of another length, and a list, are excluded', () => {
    same('tested((t, 1, 2))');
    same('tested([t, 1])');
  });
  test('a tuple whose static type does not prove the type declines', () => {
    // `sqrt(t - 5)` is complex in the interpreter.
    declines('tested((t, sqrt(t - 5)))', 'neither proves nor excludes');
    declines(
      'tested((t, 1)) + tested((t, sqrt(t - 5)))',
      'neither proves nor excludes'
    );
    // `(t, 1)` is `tuple<real, integer>`, which proves no integer at `t`.
    declines('testedInt((t, 1))', 'neither proves nor excludes');
  });
});

describe('CE-2044: a type test of a tuple of points at a parameter of type any', () => {
  test('a tuple of points whose static type proves the type', () => {
    same('rect(((0, 0), (t, 1)))');
    same('rectInt(((0, 0), (t, 1)))');
    same('mixed((t, (1, t)))');
    same('forwardRect(((0, 0), (t, 1)))');
  });
  test('two calls with tuples of two proofs, and a list: one function each', () => {
    same('rect(((0, 0), (t, 1))) + rect(((1, 1), (2 * t, 1)))');
    same('rect(((0, 0), (t, 1))) + rect([(0, 0), (t, 1)])');
  });
  test('a list of points, and another tuple type, are excluded', () => {
    same('rect([(0, 0), (t, 1)])');
    same('listed(((0, 0), (t, 1)))');
    same('tested(((0, 0), (t, 1)))');
  });
  test('a tuple whose static type does not prove the type declines', () => {
    // `sqrt(t - 5)` is complex in the interpreter.
    declines('rect(((0, 0), (sqrt(t - 5), 1)))', 'neither proves nor excludes');
    // `(t, 0)` is `tuple<real, integer>`, which proves no integer at `t`.
    declines('rectInt(((t, 0), (t, 1)))', 'neither proves nor excludes');
  });
});

describe('CE-2098: the tuple of points of a value given to a function of the host', () => {
  // The `image` of Tycho's drawing prelude, reduced: it gives a record
  // that holds the array `v`, which the host function `sink` receives.
  const IMAGE = `
function image(r: any, b: any = {->}) -> R {
  if b is tuple<tuple<real, real>, tuple<real, real>> { R("image", [r, b[2][1]]) } else { R("image", [r, 0]) }
}
function boxed(r: any, b: any = {->}) -> R {
  if b is tuple<tuple<real, real>, tuple<real, real>> { R("box", [r, b]) } else { R("none", [r]) }
}
function isList(b: any) -> real { if b is list { 1 } else { 0 } }
`;
  /** The arguments that `sink` receives in the interpreter and in the
   *  compiled code of `(t: real) => program`, at `t = 3`; or why the
   *  compilation declines. */
  function host(program: string) {
    const ce = new ComputeEngine();
    ce.assign('v', ce.array(new Uint8Array(8), 'color') as never);
    const received: unknown[] = [];
    ce.declare('sink', {
      signature: '(any) -> integer',
      evaluate: (ops, { engine }) => {
        received.push(ops[0].json);
        return engine.number(0);
      },
    });
    const diags = [
      ...executeEpsil(ce, PRELUDE + IMAGE).diagnostics,
      ...executeEpsil(ce, `let frame = (t: real) => ${program}`).diagnostics,
    ].filter((d) => d.severity === 'error');
    if (diags.length > 0)
      throw new Error(diags.map((d) => d.message).join('; '));
    ce.expr(['frame', 3]).evaluate();
    const expected = received.splice(0);
    try {
      const r = compile(ce.expr('frame').evaluate(), {
        to: 'javascript',
        fallback: false,
      } as any) as any;
      r.run(3);
      return { compiled: received, expected };
    } catch (e) {
      return { error: (e as Error).message.split('\n')[0], expected };
    }
  }
  function sameAtHost(program: string) {
    const r = host(program);
    expect(r.error).toBeUndefined();
    expect(r.compiled).toEqual(r.expected);
  }

  test('a record that holds an array, of a tuple of points', () => {
    sameAtHost('sink(image(v, ((0, 0), (t, 1))))');
    sameAtHost('sink(image(v, ((0, 0), (t, 1))).geom)');
    sameAtHost('sink([rect(((0, 0), (t, 1)))])');
    sameAtHost('sink(boxed(1, ((0, 0), (t, 1))))');
  });
  test('a list of points, another type and no rectangle are excluded', () => {
    sameAtHost('sink(image(v, [(0, 0), (t, 1)]))');
    sameAtHost('sink(image(v, ((0, "a"), (t, 1))))');
    sameAtHost('sink(image(v))');
    sameAtHost('sink(boxed(1, [(0, 0), (t, 1)]))');
    sameAtHost('sink([isList(((0, 0), (t, 1))), isList([(0, 0), (t, 1)])])');
    sameAtHost(
      'do { sink(image(v, ((0, 0), (t, 1)))); sink(image(v, [(0, 0), (t, 1)])) }'
    );
  });
  test('a tuple whose static type does not prove the type declines', () => {
    expect(host('sink(image(v, ((0, 0), (sqrt(t - 5), 1))))').error).toContain(
      'neither proves nor excludes'
    );
  });
});

describe('CE-1970: N of a dictionary literal', () => {
  test('a dictionary of tuples and a boolean', () => {
    same('numeric({bounds -> ((0, 0), (t, 1)), grid -> true})');
    same('rounded({bounds -> ((0, 0), (t, 1)), grid -> true})');
  });
  test('a list, Nothing, a string, a Tuple of mixed lanes, a dictionary', () => {
    same('numeric({a -> [t, 1/3], b -> nothing, c -> 1/3, s -> "x"})');
    same('numeric({a -> (t, "x")})');
    same('numeric({a -> {b -> t}})');
  });
});

describe('CE-1971: listFrom of the arguments of a rest parameter', () => {
  test('length(listFrom(parts))', () => {
    same('variadic(t, 2, 3)');
    same('counted(t, 2, 3)');
    same('variadic(t)');
    same('variadic()');
    same('variadic(t, "a", [1, 2])');
  });
});

describe('CE-1969: a boolean at a parameter of type any', () => {
  test('a boolean value of a dictionary read in a loop over its keys', () => {
    same('kind({smooth -> true, opacity -> t})');
    same('kind({smooth -> false, opacity -> t, name -> "a"})');
  });
  test('a boolean argument, of a known or a computed value', () => {
    same('one(true) + t');
    same('one(t > 1) + one(t)', 2);
    same('one(t > 1) + one(t)', 0);
  });
});

describe('CE-2036: a type test of a field of a dictionary read by its key', () => {
  test('a field whose static type proves the type', () => {
    same('opacity({smooth -> true, opacity -> t})');
    same('opacity({opacity -> 3})');
    same('whole({opacity -> 3})');
    same('ints({xs -> [1, 2]})');
    same('passOn({opacity -> t})');
  });
  test('two calls with fields of two proofs: one function each', () => {
    same('opacity({opacity -> t}) + opacity({opacity -> 2})');
  });
  test('a field of another type is excluded', () => {
    same('opacity({smooth -> true, opacity -> "a"})');
    same('opacity({opacity -> [t]})');
  });
  test('a field whose static type does not prove the type declines', () => {
    // `sqrt(t - 5)` is complex in the interpreter.
    declines(
      'opacity({opacity -> sqrt(t - 5)})',
      'neither proves nor excludes'
    );
    declines(
      'opacity({opacity -> t}) + opacity({opacity -> sqrt(t - 5)})',
      'neither proves nor excludes'
    );
    // `t` is a real, which proves no integer.
    declines('whole({opacity -> t})', 'neither proves nor excludes');
    declines('ints({xs -> [t, 2]})', 'neither proves nor excludes');
  });
  test('a field of either of two dictionaries proves only what both prove', () => {
    // A proof of the first record alone would give 1 at t = 2.5, where
    // `floor(t)` is an integer and `t` is not: the interpreter gives 0
    // (`c` is false). So the compilation must decline.
    const a = '((0, 0), (t, floor(t)))';
    const b = '((0, 0), (t, t))';
    declines(`pick(${a}, ${b}, t > 5)`, 'neither proves nor excludes');
    declines(`pickAt(${a}, ${b}, t > 5)`, 'neither proves nor excludes');
    same(`pick(${a}, ${a}, t > 5)`, 2.5);
  });
  test('a field of a declared record type, of a union type', () => {
    same('exactOne([1/3, 2])');
    declines('exactOne([t, 2])', 'neither proves nor excludes');
    // As above: the proof of `[1/3, 2]` alone would give 1, where the
    // interpreter gives 0.
    declines(
      'exactPick([1/3, 2], [t, 2], t > 5)',
      'neither proves nor excludes'
    );
    same('exactPick([1/3, 2], [1/2, 2], t > 5)');
  });
});
