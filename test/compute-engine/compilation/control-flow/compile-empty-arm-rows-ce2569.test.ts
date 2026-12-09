/**
 * CE-2569 (GitHub #638): a conditional whose one arm is `List()` and whose
 * other arm is a list of lists of reals or integers (a literal, an input, a
 * build) compiles on JavaScript. Both arms are lists of lists of run-time
 * length (the lane `rows`): the empty arm is the list of no row.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { parseEpsil } from '../../../../src/epsil/parse-epsil';

const ce = new ComputeEngine();
ce.declare('n', 'integer');
ce.declare('L', 'list<list<integer>>');

const box = (json: unknown): Expression => ce.box(json as never);

/** The interpreter's value: a collection is an array. */
function read(e: Expression): unknown {
  if (e.isCollection) return [...e.each()].map(read);
  return e.N().re;
}

const toJson = (x: unknown): unknown =>
  Array.isArray(x) ? ['List', ...x.map(toJson)] : x;

function interpreted(json: unknown, args: Record<string, unknown>): unknown {
  const values: Record<string, Expression> = {};
  for (const [k, v] of Object.entries(args)) values[k] = box(toJson(v));
  return read(box(json).subs(values).evaluate());
}

function compiled(json: unknown, args: Record<string, unknown>): unknown {
  const r = compile(box(json), { fallback: false });
  expect(r.success).toBe(true);
  return r.run!(args as never);
}

const empty = ['List'];
const rows = ['List', ['List', 1], ['List', 2]];
const test0 = ['Less', 'n', 0];

describe('CE-2569: an empty arm and an arm that is a list of lists', () => {
  test.each([
    [['If', test0, empty, rows]],
    [['If', test0, rows, empty]],
    [['If', test0, empty, ['List', ['List', 'n', 1.5], ['List', 2, 3]]]],
    [['If', test0, empty, 'L']],
    [['If', test0, 'L', empty]],
    [['Length', ['If', test0, empty, rows]]],
    [['Flatten', ['If', test0, empty, rows]]],
    [['Map', ['Function', ['Length', 'x'], 'x'], ['If', test0, empty, 'L']]],
    [
      [
        'If',
        test0,
        empty,
        ['Map', ['Function', ['Range', 1, 'i'], 'i'], ['Range', 1, 'n']],
      ],
    ],
    [['Which', test0, empty, ['Less', 'n', 1], rows, 'True', empty]],
  ])('%j', (json) => {
    for (const n of [-1, 0, 2]) {
      const args = { n, L: [[1, 2], [3]] };
      expect(compiled(json, args)).toEqual(interpreted(json, args));
    }
  });

  test('a function of a declared result', () => {
    const local = new ComputeEngine();
    local.declare('n', 'integer');
    const program = local.box(
      parseEpsil(
        'function f(k: integer) -> list<list<integer>> { if k < 1 { [] } else { [[k], [1]] } }\nf(n)'
      )[0] as never
    );
    const r = compile(program, { fallback: false });
    expect(r.success).toBe(true);
    expect([0, 2].map((n) => r.run!({ n } as never))).toEqual([[], [[2], [1]]]);
  });

  test('a read of the value as a matrix declines', () => {
    expect(() =>
      compile(box(['Add', ['If', test0, empty, rows], 1]), {
        fallback: false,
      })
    ).toThrow(/read whole/);
  });

  test.each(['glsl', 'interval-js'])('declines on %s', (to) => {
    expect(() =>
      compile(box(['If', test0, empty, rows]), {
        to,
        fallback: false,
      } as never)
    ).toThrow(/Could not compile/);
  });
});
