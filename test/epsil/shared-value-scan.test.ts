import { ComputeEngine } from '../../src/compute-engine';
import { withSharedJson } from '../../src/compute-engine/boxed-expression/boxed-function';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// A value that holds the same node at each level (`t = [t, t]`) has a few
// distinct nodes but 2^depth paths from the root. The scan of each result for
// calls of unknown functions read the MathJSON of the value as a tree, so a
// program that nested a list in itself 40 times ran out of memory (CE-2686).

function messages(result: ReturnType<typeof executeEpsil>): string[][] {
  return result.diagnostics.map((d) =>
    (Array.isArray(d.message) ? d.message : [d.message]).map(String)
  );
}

describe('a value that shares a node many times', () => {
  test('a list nested in itself 40 times', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      `
let t: list = [0, 0]
for i in 1..40 { t = [t, t] }
t
`
    );
    expect(messages(result)).toEqual([]);
    // Not `result.value.json`: it is a tree of 2^41 nodes.
    expect(result.value.operator).toBe('List');
  });

  test('declarations that each hold the one before twice', () => {
    const lines = ['const a0 = (0, 0)'];
    for (let i = 1; i <= 40; i++)
      lines.push(`const a${i} = (a${i - 1}, a${i - 1})`);
    const result = executeEpsil(new ComputeEngine(), lines.join('\n'));
    expect(messages(result)).toEqual([]);
  });

  test('a call of an unknown function beside a list nested 40 times', () => {
    // The call makes the scan read the module calls of the whole value
    // (`moduleCallHeads()`), which reads each distinct node once too.
    const result = executeEpsil(
      new ComputeEngine(),
      `
let t: list = [0, 0]
for i in 1..40 { t = [t, t] }
[t, rnage(1)]
`
    );
    expect(messages(result)).toEqual([['unknown-function', 'rnage', 'Range']]);
  });

  test('a function literal with an unknown call, nested 40 times', () => {
    // The scan continues in each function literal of the result with the
    // names of its parameters. This test guards only the time of that scan:
    // the warning comes from the statement `let f = …`, and the scan of `t`
    // finds no new name.
    const result = executeEpsil(
      new ComputeEngine(),
      `
let f = (x) => rnage(x)
let t: list = [f, f]
for i in 1..40 { t = [t, t] }
t
`
    );
    expect(messages(result)).toEqual([['unknown-function', 'rnage', 'Range']]);
  });

  test('withSharedJson() gives the MathJSON of .json, with shared arrays', () => {
    const ce = new ComputeEngine();
    const g = ce.box(['Function', ['Add', 'x', 'Pi'], 'x']);
    const pair = ce.function('List', [g, g]);
    const expr = ce.function('List', [pair, pair]);
    const shared = withSharedJson(() => expr.json) as unknown[];
    expect(shared).toEqual(expr.json);
    expect(shared[1]).toBe(shared[2]);
    // Outside the span, each call gives new arrays.
    const plain = expr.json as unknown[];
    expect(plain[1]).not.toBe(plain[2]);
  });
});
