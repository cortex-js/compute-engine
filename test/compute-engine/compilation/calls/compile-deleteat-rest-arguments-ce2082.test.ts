/**
 * CE-2082: `DeleteAt` of the `List` of the arguments of a rest parameter
 * (`deleteAt(listFrom(items), -1)`) compiles on JavaScript, and so do
 * `Rest` and `Most` of it. The arguments
 * can be of several types (shapes and a dictionary of options, the `group`
 * of Tycho's drawing prelude), so the index is a constant in range; another
 * index declines.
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
function withoutLast(...items) { length(deleteAt(listFrom(items), -1)) }
function first(...items) { length(deleteAt(listFrom(items), 1)) }
function twice(...items) { length(deleteAt(deleteAt(listFrom(items), -1), 1)) }
function local(...items) { let p = listFrom(items); length(deleteAt(p, -1)) }
function lastKept(...items) { last(deleteAt(listFrom(items), -1)) }
function at(...items) { deleteAt(listFrom(items), 4) }
function zero(...items) { deleteAt(listFrom(items), 0) }
function moving(...items) { length(deleteAt(listFrom(items), floor(items[1]))) }
function counted(...items) {
  let n = 0
  let k = length(deleteAt(deleteAt(listFrom(items), do { n = n + 1; -1 }), -1))
  n * 10 + k
}
function mostOf(...items) { length(most(listFrom(items))) }
function restOf(...items) { length(rest(listFrom(items))) }
function restLast(...items) { last(rest(listFrom(items))) }
type Shape = record{kind: string, parts: list, options: dictionary}
function Shape(kind: string, parts: list, options: dictionary) -> Shape {
  {kind -> kind, parts -> parts, options -> options}
}
function figureGroup(parts: list) -> Shape {
  if length(parts) > 0 && last(parts) is dictionary {
    Shape("group", deleteAt(parts, -1), last(parts))
  } else {
    Shape("group", parts, {})
  }
}
function group(...items) { figureGroup(listFrom(items)) }
`;

/** The interpreter's value `x` as the compiled code gives it: a number as
 *  a double, a `Tuple` or a `List` as an array, a dictionary as an object
 *  of its keys, and a record of a declared type (the head of its type
 *  applied to its dictionary) as that dictionary. */
function plain(x: Expression): unknown {
  if (isNumber(x)) return x.re;
  if (isString(x)) return x.string;
  if (isSymbol(x, 'True')) return true;
  if (isSymbol(x, 'False')) return false;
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
  // Out of range, the interpreter leaves `DeleteAt` unevaluated: no plain
  // value, and a compilation that declines.
  const value = ce.expr(['frame', t]).evaluate();
  const expected = value.operator === 'DeleteAt' ? undefined : plain(value);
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

/** The arguments that the function of the host `figureDraw` receives, as
 *  JSON, from the compiled code and from the interpreter, at `t = 2`. */
function host(program: string): {
  compiled?: string[];
  error?: string;
  expected: string[];
} {
  const ce = new ComputeEngine();
  const received: string[] = [];
  ce.declare('figureDraw', {
    signature: '(any) -> nothing',
    pure: false,
    evaluate: (ops) => {
      received.push(JSON.stringify(ops[0].json));
      return ce.symbol('Nothing');
    },
  });
  executeEpsil(
    ce,
    `function hostDeleteAt(...items) -> nothing { figureDraw({parts -> deleteAt(listFrom(items), -1)}) }
function hostMost(...items) -> nothing { figureDraw({parts -> most(listFrom(items))}) }`
  );
  const f = executeEpsil(ce, `(t: real) => ${program}`).value!;
  ce.function('Apply', [f, ce.number(2)]).evaluate();
  const expected = received.splice(0);
  try {
    compile(f as any, { to: 'javascript', fallback: false } as any).run(2);
    return { compiled: received, expected };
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

describe('CE-2082: deleteAt of the arguments of a rest parameter', () => {
  test('the arguments without the last or the first', () => {
    same('withoutLast(t, 2, 3)');
    same('withoutLast(t, 2, {a -> 1})');
    same('withoutLast(t)');
    same('first(t, "a", {a -> 1})');
    same('twice(t, 2, 3, 4)');
    same('local(t, 2, {a -> 1})');
  });
  test('an element of the arguments without the last', () => {
    same('lastKept(t, 2 * t, {a -> 1})');
  });
  test('the index of a nested deleteAt is evaluated once', () => {
    same('counted(t, 2, 3, 4)');
  });
  test('most and rest of the arguments', () => {
    same('mostOf(t, 2, {a -> 1})');
    same('restOf(t, 2, {a -> 1})');
    same('restLast(t, "a", 3)');
    same('mostOf()');
    same('restOf()');
    same('restOf(t)');
  });
  test('the parts and the options of a group', () => {
    const c = 'Shape("c", [t], {})';
    const r = 'Shape("r", [1, t], {})';
    same(`group(${c}, ${r}, {opacity -> 0.5})`);
    same(`group(${c}, {opacity -> t})`);
    same(`group(${c}, ${r})`);
    same('group({opacity -> t})');
    same('group((t, 1), (2, t), {opacity -> 0.5})');
  });
  test('a function of the host receives the value of the interpreter', () => {
    // `DeleteAt` is a `List` in the interpreter; `Most` a lazy view, which
    // a dictionary keeps, so that call declines.
    expect(host('hostDeleteAt(t, 2, {a -> 1})')).toEqual({
      compiled: ['{"dict":{"parts":[2,2]}}'],
      expected: ['{"dict":{"parts":[2,2]}}'],
    });
    expect(host('hostMost(t, 2, {a -> 1})').error).toContain('lazy collection');
  });
  test('an index out of range or not a constant declines', () => {
    // The interpreter leaves `DeleteAt` unevaluated.
    declines('at(t, 2, 3)', 'not a constant in range');
    declines('zero(t, 2, 3)', 'not a constant in range');
    declines('moving(t, 2, 3)', 'not a constant in range');
  });
});
