import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3832: in a call, a spread argument that evaluates to a value of another
// kind than a tuple or a list (a set, a dictionary, a boolean, a constant
// number) is an `incompatible-type` error, as `src/epsil/docs/operators.md`
// ("Spread") says, not a call that stays symbolic (`_spliceSpreadOps` in
// `boxed-function.ts`).
//

function run(source: string): { value: string; printed: string[] } {
  const printed: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void printed.push(line),
      readLine: () => undefined,
    },
  };
  const result = executeEpsil(ce, source);
  return { value: result.value.toString(), printed };
}

describe('CE-3832 SPREAD OF A SET IN A CALL', () => {
  test('the witness', () => {
    const { value, printed } = run(
      'let cls = set(set(1, 2), set(3))\nprint(union(...cls))'
    );
    // Before the fix, the program printed `Union(Spread(cls))`.
    expect(printed).toEqual([]);
    expect(value).toContain('incompatible-type');
  });

  test.each([
    'max(...set(1, 2))',
    // The operator of a set fixes its kind, also with a free variable.
    'max(1, ...set(q))',
    'max(1, ...(x => x))',
    'max(...true)',
    'let d = {"a": 1}\nmax(...d)',
    'max(...integers)',
    'max(...pi)',
  ])('error: %s', (source) => {
    expect(run(source).value).toContain('incompatible-type');
  });

  test.each([
    // The workaround of the issue.
    [
      'let cls = set(set(1, 2), set(3))\nunion(...listFrom(cls))',
      'Set(1, 2, 3)',
    ],
    ['max(...(1..3))', '3'],
    // An expression with a free variable can still become a list.
    ['max(1, ...(q + 1))', 'max(1, Spread(q + 1))'],
    ['max(1, ...q)', 'max(1, Spread(q))'],
  ])('%s', (source, expected) => {
    expect(run(source).value).toBe(expected);
  });
});
