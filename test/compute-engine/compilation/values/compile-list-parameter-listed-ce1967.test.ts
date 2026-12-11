/**
 * CE-1967: a list given to a function of the host through a user function
 * whose parameter is declared `list<real>` or a tuple type.
 *
 * In the lowering that tracks the `Listed` of its values
 * (`Lowering.trackListed`), the arguments of a call are lowered before the
 * function when a parameter is a list or a tuple, so that `define()` knows
 * that the parameter holds a `List` or a `Tuple` literal. The `Listed` of
 * such an argument is a part of the lane key (`laneKey()` of
 * `compilation/ir/lower-functions.ts`): a call with a `List` literal and a
 * call with a lazy collection each call a function of their own.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { executeEpsil } from '../../../../src/epsil';

const PROGRAM = `
function plainR(xs: list<real>) { (1, xs) }
function plainI(xs: list<integer>) { (1, xs) }
function pt(p: tuple<real, real>) { (1, p) }
function twice(xs: list<real>) -> real { xs[1] * 2 }
function both(t: real) { host(plainR([t])); host(plainR([t, 1.5])) }
function mixed(t: real) { host(plainI([1])); let u = twice([1.5, t]); let v = twice(1..3); u - v }
function lazyAfter(t: real) { host(plainR([t])); host(plainR(1..3)) }
type N = record{kind: string, xs: list<real>}
function N(kind: string, xs: list<real>) -> N { {kind -> kind, xs -> xs} }
`;

/** The calls of the function of the host `host` that the function
 *  literal `source` makes at `t`: interpreted, and compiled on JavaScript
 *  (the message of the decline when it does not compile). */
function calls(source: string, t = 2) {
  const ce = new ComputeEngine();
  const seen: unknown[][] = [];
  ce.declare('host', {
    signature: '(any) -> nothing',
    evaluate: (ops) => {
      seen.push(ops.map((x) => x.json));
      return ce.symbol('Nothing');
    },
  });
  const loaded = executeEpsil(ce, PROGRAM);
  expect(loaded.diagnostics.map((d) => d.message)).toEqual([]);
  const fn = executeEpsil(ce, source).value!;
  ce.function('Apply', [fn, ce.number(t)]).evaluate();
  const interpreted = seen.splice(0);
  let compiled: unknown[][] | { declined: string };
  try {
    const result = compile(fn, { to: 'javascript', fallback: false } as any);
    (result.run as (t: number) => unknown)(t);
    compiled = seen.splice(0);
  } catch (e) {
    compiled = { declined: (e as Error).message };
  }
  return { interpreted, compiled };
}

describe('a list given to a function of the host through a user function', () => {
  test.each([
    [
      'a list of reals at a parameter list<real>',
      '(t: real) => host(plainR([1.5]))',
      [[['Tuple', 1, ['List', 1.5]]]],
    ],
    [
      'a list that reads the input at a parameter list<real>',
      '(t: real) => host(plainR([t, 1.5]))',
      [[['Tuple', 1, ['List', 2, 1.5]]]],
    ],
    [
      'a list of integers at a parameter list<real>',
      '(t: real) => host(plainR([1, 2]))',
      [[['Tuple', 1, ['List', 1, 2]]]],
    ],
    [
      'a list of integers at a parameter list<integer>',
      '(t: real) => host(plainI([1]))',
      [[['Tuple', 1, ['List', 1]]]],
    ],
    [
      'a tuple at a parameter tuple<real, real>',
      '(t: real) => host(pt((t, 1)))',
      [[['Tuple', 1, ['Tuple', 2, 1]]]],
    ],
    [
      'two calls with lists of two lengths',
      '(t: real) => both(t)',
      [[['Tuple', 1, ['List', 2]]], [['Tuple', 1, ['List', 2, 1.5]]]],
    ],
    [
      'a record of a declared type with a field list<real>',
      '(t: real) => host(N("c", [t, 1.5]))',
      [[['N', { dict: { kind: 'c', xs: [2, 1.5] } }]]],
    ],
  ])('%s: the host receives the interpreter value', (_, source, value) => {
    const { interpreted, compiled } = calls(source);
    expect(interpreted).toEqual(value);
    expect(compiled).toEqual(value);
  });

  // The function of the first call takes a `List` literal; the call with a
  // `Range` calls a function of its own. The interpreter gives the real
  // result `1` as `1.0`: the same number.
  test('a list literal at one call and a range at a later call of the same function', () => {
    const { interpreted, compiled } = calls(
      '(t: real) => host((mixed(t), [1]))'
    );
    expect(interpreted).toEqual([
      [['Tuple', 1, ['List', 1]]],
      [['Tuple', { num: '1.0' }, ['List', 1]]],
    ]);
    expect(compiled).toEqual([
      [['Tuple', 1, ['List', 1]]],
      [['Tuple', 1, ['List', 1]]],
    ]);
  });

  // The interpreter gives the host the `Range`, not a `List`: the
  // compiled code would give a list.
  test('a range that reaches the host declines', () => {
    const { interpreted, compiled } = calls('(t: real) => lazyAfter(t)');
    expect(interpreted).toEqual([
      [['Tuple', 1, ['List', 2]]],
      [['Tuple', 1, ['Range', 1, 3, 1]]],
    ]);
    expect(compiled).toEqual({
      declined: expect.stringContaining('lazy collection'),
    });
  });
});
