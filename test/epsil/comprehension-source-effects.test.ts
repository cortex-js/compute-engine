import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil.js';

// COLLECTIONS-MODEL, Evaluation of collection values. A clause evaluates
// its source once for each prefix of earlier indices that reaches it.
const prelude = `let c = 0
function f() scope -> real { c = c + 1; c }
`;

describe.each([false, true])('comprehension sources, async = %s', (asyncRun) => {
  test.each([
    ['[(i, j) for i in 1..2, j in 1..f()]', '[(1, 1),(2, 1),(2, 2)]', 2],
    ['[j for i in 1..2, j in 1..i+f()]', '[1,2,1,2,3,4]', 2],
    ['[i for i in 1..i+f()]', '[1,2,3,4]', 1],
    ['[x for x in [x for x in 1..f()]]', '[1]', 1],
    ['[j for i in [], j in 1..f()]', '[]', 0],
  ] as const)('evaluates the source at its clause in %s', async (expr, expected, calls) => {
    const ce = new ComputeEngine();
    const program = prelude + `let i = 3
let q = ${expr}
let before = c
print(q)
(before, c)`;
    const lines: string[] = [];
    ce.effects = { console: { log: (line) => void lines.push(line), readLine: () => '' } };
    const run = asyncRun ? executeEpsilAsync : executeEpsil;
    const result = await run(ce, program, { mode: 'interpret' });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(`(${calls}, ${calls})`);
    expect(lines).toEqual([expected]);
  });

  test.each([
    ['c', '[(1, 1),(2, 1),(2, 2)]', 2],
    ['oo', '[(1, 1),(1, 2),(1, 3)]', 1],
  ] as const)('a possibly infinite bound %s runs only on demand', async (bound, prefix, calls) => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = { console: { log: (line) => void lines.push(line), readLine: () => '' } };
    const program = `let c = 0
function f() scope { c = c + 1; ${bound} }
let q = [(i, j) for i in 1..2, j in 1..f()]
let before = c
print(q)
let after = c
print(take(q, 3))
(before, after, c)`;
    const run = asyncRun ? executeEpsilAsync : executeEpsil;
    const result = await run(ce, program, { mode: 'interpret' });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(`(0, 0, ${calls})`);
    expect(lines).toEqual([
      'Comprehension((i, j), Element(i, 1..2), Element(j, 1..f()))',
      prefix,
    ]);
  });

  test.each([
    ['1..2', ['(1, 1)', '(2, 1)', '(2, 2)', '2']],
    ['[]', ['0']],
  ] as const)('a loop reaches the untyped inner bound once per index of %s', async (outer, linesExpected) => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = { console: { log: (line) => void lines.push(line), readLine: () => '' } };
    const run = asyncRun ? executeEpsilAsync : executeEpsil;
    const program = `let c = 0
function f() scope { c = c + 1; c }
let q = [(i, j) for i in ${outer}, j in 1..f()]
for pair in q { print(pair) }
print(c)`;
    const result = await run(ce, program, { mode: 'interpret' });
    expect(result.diagnostics).toEqual([]);
    expect(lines).toEqual(linesExpected);
  });

  test('the first bound uses the outer binding before the index exists', async () => {
    const ce = new ComputeEngine();
    const run = asyncRun ? executeEpsilAsync : executeEpsil;
    const program = `let c = 0
function f() scope { c = c + 1; c }
let i = 3
let q = [i for i in 1..i + f()]
(q, c, i)`;
    const result = await run(ce, program, { mode: 'interpret' });
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe('([1,2,3,4], 1, 3)');
  });
});
