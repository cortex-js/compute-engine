/**
 * CE-2580: a value whose static type is `dictionary` or `dictionary<T>`
 * compiles on JavaScript as the same value typed `any` does:
 *
 * - `N(o, 15)` of a parameter `o: dictionary` (`numeric()` of
 *   `lower-match.ts`), as in `canvas(shapes, options: dictionary)` of
 *   Tycho's drawing prelude.
 * - a local `let o: dictionary = x` (`Declare` of `lower.ts`): the record of
 *   its value, as a local of no stated type.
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
function numeric(o: dictionary = {->}) { N(o, 15) }
function numericReal(o: dictionary<real>) { N(o, 15) }
function canvas(shapes: list, options: dictionary = {->}) -> R {
  R("canvas", [shapes, N(options, 15)])
}
function local(x: dictionary, u: real) -> real { let o: dictionary = x; o.a + u }
function localReal(x: dictionary<real>, u: real) -> real {
  let o: dictionary<real> = x; o.a + u
}
function constLocal(x: dictionary, u: real) -> real { const o: dictionary = x; o.a + u }
function rebound(x: dictionary, u: real) -> real {
  let o: dictionary = x; o = {a -> 5}; o.a + u
}
function otherKeys(x: dictionary, u: real) -> real {
  let o: dictionary = x; o = {b -> 5}; o.b + u
}
function localN(x: dictionary) { let o: dictionary = x; N(o, 15) }
`;

/** The interpreter's value `x` as the compiled code gives it: a number as
 *  a double, a `Tuple` or a `List` as an array, a dictionary as an object
 *  of its keys, `Nothing` as `null`, and a record of a declared type as its
 *  dictionary. */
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

describe('dictionary keys in compiled Epsil', () => {
  test('key order, repeated keys and the empty dictionary', () => {
    same('keys({z -> t, a -> true})');
    same('keys({->})');
    same('keys(dictionaryFrom([("z", t), ("2", t), ("1", t), ("z", 0)]))');
  });

  test('reading the keys or length evaluates the fields once', () => {
    for (const op of ['keys', 'length'])
      same(`do { let n = 0; let k = ${op}({z -> do { n = n+1; t }, a -> t}); (n, k) }`);
  });

  test('an explicit tag selects a branch of a common record layout', () => {
    const program = `do {
      let d = if t > 0 { {_tag -> "on", value -> t} } else { {_tag -> "off", value -> -t} }
      if d._tag == "on" { d.value } else { 0 }
    }`;
    for (const t of [-2, 2]) same(program, t);
  });
});

describe('CE-2580: N of a value of type dictionary', () => {
  test('a dictionary of numbers, points, booleans, lists and strings', () => {
    same('numeric({a -> t})');
    same('numeric({a -> t / 3, b -> 1/3})');
    same('numeric({bounds -> ((-2, -2), (2, 2))})');
    same('numeric({grid -> true, axes -> true})');
    same('numeric({a -> [t, 1/3], b -> nothing, s -> "x"})');
    same('numeric({a -> {b -> t}})');
    same('numeric({a -> (t, "x")})');
    same('numeric()');
  });
  test('a value of type dictionary<real>', () => {
    same('numericReal({a -> t, b -> 1/3})');
  });
  test('the canvas of the drawing prelude', () => {
    same('canvas([t / 100 + 1], {grid -> true, axes -> true})');
    same('canvas([t / 100 + 1], {bounds -> ((-2, -2), (2, 2))})');
  });
});

describe('CE-2580: a local declared dictionary', () => {
  test('a local that no statement writes', () => {
    same('local({a -> 1}, t)');
    same('local({a -> t}, t)');
    same('localReal({a -> 1/3}, t)');
    same('constLocal({a -> 1}, t)');
    same('localN({a -> t / 3})');
  });
  test('a local written with a whole value of the same keys', () => {
    same('rebound({a -> 1}, t)');
  });
  test('a local written with a dictionary of other keys declines', () => {
    declines(
      'otherKeys({a -> 1}, t)',
      'written to a local that holds a record'
    );
  });
});
