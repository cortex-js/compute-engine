/**
 * CE-2088: `N` of a tuple or a list of tuples or lists of real numbers (a
 * pair of points, a list of points), alone and as a value of a dictionary
 * (Tycho's `N(options, 15)` of `{bounds -> ((-2, -2), (2, 2))}`), compiles
 * on JavaScript (`numeric()` of `lower-match.ts`). A `Tuple` literal that
 * goes to a function of the host is a record of the head `Tuple`, which
 * `N` takes too.
 *
 * Each program is compiled and run, and the value given to the host
 * function, or the value of the program, is compared with the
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
function numeric(options: any) { N(options, 15) }
`;

/** A value of the engine as plain data: a number as a double of 14
 *  digits (`N(1/3, 15)` is `0.333333333333333`, 1e-15 from the double of
 *  the compiled code), a `Tuple` or a `List` as an array, a dictionary as
 *  an object of its keys. */
function plain(x: Expression): unknown {
  if (isNumber(x)) return Number(x.re.toPrecision(14));
  if (isString(x)) return x.string;
  if (isSymbol(x, 'True')) return true;
  if (isSymbol(x, 'False')) return false;
  if (x.operator === 'Dictionary') {
    const out: Record<string, unknown> = {};
    const { entries } = x as unknown as { entries: [string, Expression][] };
    for (const [k, v] of entries) out[k] = plain(v);
    return out;
  }
  if (isFunction(x) && (x.operator === 'Tuple' || x.operator === 'List'))
    return [x.operator, ...x.ops.map(plain)];
  throw new Error(`no plain value for ${JSON.stringify(x.json)}`);
}

/** The values that `host` takes when `program` runs at `t`, compiled and
 *  in the interpreter. */
function run(
  program: string,
  t = 0.5
): { compiled?: unknown[]; error?: string; expected: unknown[] } {
  const ce = new ComputeEngine();
  let got: unknown[] = [];
  ce.declare('host', {
    signature: '(any) -> nothing',
    evaluate: ([x], { engine }) => {
      got.push(plain(x));
      return engine.Nothing;
    },
  });
  const diags = [
    ...executeEpsil(ce, PRELUDE).diagnostics,
    ...executeEpsil(ce, `let frame = (t: real) => ${program}`).diagnostics,
  ].filter((d) => d.severity === 'error');
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  ce.expr(['frame', t]).evaluate();
  const expected = got;
  got = [];
  try {
    const r = compile(ce.expr('frame').evaluate(), {
      to: 'javascript',
      fallback: false,
    } as any) as any;
    r.run(t);
    return { compiled: got, expected };
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0], expected };
  }
}

function same(program: string) {
  const r = run(program);
  expect(r.error).toBeUndefined();
  expect(r.expected.length).toBe(1);
  expect(r.compiled).toEqual(r.expected);
}

function declines(program: string, reason: string) {
  expect(run(program).error).toContain(reason);
}

describe('CE-2088: N of a tuple of tuples of real numbers', () => {
  test('a pair of points, a list of points, a list of lists', () => {
    same('host(N(((-2, -2), (t, 2)), 15))');
    same('host(N(((-2, -2), (t, 2.5), (1/3, 1)), 15))');
    same('host(N([(-2, -2), (t, 2)], 15))');
    same('host(N([[1, 2], [t, 3]], 15))');
    same('host(N(((-2, -2), (2, 2))))');
  });
  test('a dictionary of a pair of points (the prelude of Tycho)', () => {
    // The witness of the issue: its operands are literals, but the call of
    // the host keeps the `N` in the lowering (it declined before the fix).
    same('host(N({bounds -> ((-2, -2), (2, 2))}, 15))');
    same('host(N({bounds -> ((-2, -2), (t, 2)), grid -> true}, 15))');
    same('host(numeric({bounds -> ((-2, -2), (2, 2))}))');
    same('host(numeric({bounds -> ((0, 0), (t, 1)), size -> (2, 3)}))');
    same('do { let o = {bounds -> ((-2, -2), (t, 2))}; host(N(o, 15)) }');
  });
  test('a value whose N is not the value declines', () => {
    // `sqrt(t - 5)` is complex in the interpreter.
    declines('host(N(((0, 0), (sqrt(t - 5), 1)), 15))', '`N` of a value of type');
    declines('host(N(((0, 0), (t, "a")), 15))', '`N` of a value of type');
  });
});
