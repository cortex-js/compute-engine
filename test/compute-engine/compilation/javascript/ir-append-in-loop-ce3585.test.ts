/**
 * A loop that appends to a list keeps one array (CE-3585, `ir/append.ts`):
 * `out = [...out, v]` is a push where nothing can see the old list after it,
 * and a copy of the list everywhere else. README of
 * `src/compute-engine/compilation/ir/`, "Appends in a loop".
 */

import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import {
  isFunction,
  isNumber,
} from '../../../../src/compute-engine/boxed-expression/type-guards.js';

/** The interpreter's value: a list or a tuple is an array. */
function read(e: Expression): unknown {
  if (isNumber(e)) return e.re;
  if (isFunction(e, 'List') || isFunction(e, 'Tuple')) return e.ops.map(read);
  throw new Error(`no value: ${e.toString()}`);
}

/** Compile `f(6, [4, 5])` of the body `body`, check its value against the
 *  interpreter's in three runs, and give the code. */
async function code(body: string): Promise<string> {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const r = executeEpsil(
    ce,
    `function f(n: integer, xs: list<real>) {\n${body}\n}`
  );
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const call = ce.function('f', [6, ce.box(['List', 4, 5])]);
  const compiled = compile(call, { to: 'javascript', fallback: false });
  const expected = read(call.evaluate());
  // A second run finds the state that the first one left.
  expect(compiled.run!({})).toEqual(expected);
  expect(compiled.run!({})).toEqual(expected);
  // The asynchronous code is printed separately.
  expect(await compiled.runAsync!({})).toEqual(expected);
  return `${compiled.preamble ?? ''}${compiled.code}`;
}

describe('an append that is a push', () => {
  test.each([
    [
      'of a number',
      `let a: list<real> = []
for i in 1..n { a = [...a, i * i] }
a`,
    ],
    [
      'of a point that reads the last one',
      `let a = [(0, 0)]
for i in 1..n { a = [...a, (a[-1][1] + i, i)] }
a`,
    ],
    [
      'under a condition, in a while loop',
      `let a: list<real> = [1]
while length(a) < n { if a[-1] % 2 == 0 { a = [...a, a[-1] + 3] } else { a = [...a, a[-1] + 1, 7] } }
a`,
    ],
    [
      'in nested loops, and after the inner one',
      `let a: list<real> = []
for i in 1..n { for j in 1..i { a = [...a, i * j] }
a = [...a, length(a)] }
a`,
    ],
    [
      'of a list that the old list gives',
      `let a: list<real> = [1, 2]
for i in 1..n { a = [...a, ...[a[-1] + j for j in 1..i]] }
a`,
    ],
    [
      'of the list to itself',
      `let a: list<real> = [1]
for i in 1..n { a = [...a, ...a] }
a`,
    ],
    [
      'of several lists',
      `let a: list<real> = []
for i in 1..n { a = [...a, i, ...xs]
a = [...a, ...xs, a[-1]] }
a`,
    ],
    [
      'to a list that each pass of an outer loop starts again',
      `let o: list<real> = []
for i in 1..n { let a: list<real> = [k * n for k in 1..3]
for j in 1..i { a = [...a, j] }
o = [...o, sum(a), ...a] }
o`,
    ],
  ])('%s', async (_, body) => {
    expect(await code(body)).toContain('.push(');
  });

  test('a read of the old list before the append keeps its value', async () => {
    // Written at its use, `a[-1]` would read the element just added.
    expect(
      await code(`let a: list<real> = [1]
let s = 0
for i in 1..n { let t = a[-1]
a = [...a, i * 2]
s = 10 * s + t }
(a, s)`)
    ).toContain('.push(');
  });

  test('the first list of the loop is not changed', async () => {
    // `xs` is the first list of both loops, and is returned.
    expect(
      await code(`let a: list<real> = xs
let b: list<real> = xs
for i in 1..n { a = [...a, i]
if i > 2 { b = [...b, -i] } }
(a, b, xs)`)
    ).toContain('.push(');
  });

  test('an input of the host is not changed', () => {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    executeEpsil(
      ce,
      `function f(xs: list<real>) {
  let a: list<real> = xs
  for i in 1..3 { a = [...a, i] }
  a
}`
    );
    ce.declare('H', 'list<real>');
    const { run } = compile(ce.box(['f', 'H']), {
      to: 'javascript',
      fallback: false,
    });
    const H = [4, 5];
    expect(run!({ H })).toEqual([4, 5, 1, 2, 3]);
    expect(H).toEqual([4, 5]);
  });
});

describe('an append that copies the list', () => {
  test.each([
    [
      'the old list is read after it',
      `let a: list<real> = [1]
let s = 0
for i in 1..n { let o = a
a = [...a, i]
s = s + length(o) + o[-1] }
(a, s)`,
    ],
    [
      'another variable keeps the list',
      `let a: list<real> = []
let best: list<real> = [0]
for i in 1..n { a = [...a, i]
if i == 3 { best = a } }
(a, best)`,
    ],
    [
      'two lists are exchanged',
      `let a: list<real> = []
let b: list<real> = [0]
for i in 1..n { let t = a
a = [...b, i]
b = t }
(a, b)`,
    ],
  ])('%s', async (_, body) => {
    expect(await code(body)).not.toContain('.push(');
  });
});
