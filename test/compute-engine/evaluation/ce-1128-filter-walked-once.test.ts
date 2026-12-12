import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// CE-1128. A collection that is listed (`let v = …`, `ListFrom`) or walked
// by a comprehension or a loop applies the callback of a `Filter` once per
// element. A read of the count before the listing (the size test of
// `ListFrom`, `countBeforeListing()`) and a read of the emptiness after a
// walk that gave no element (`runNested()`) walked the `Filter` again, and a
// callback that changes a variable ran again.
//

function run(body: string, predicate: string): string {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(
    ce,
    [
      'let calls = 0',
      `function keep(j) scope { calls = calls + 1; ${predicate} }`,
      body,
    ].join('\n'),
    { parseLatex: (l: string) => ce.parse(l).json }
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.toString();
}

describe('CE-1128: a filter callback runs once per element', () => {
  test.each<[string, string, string]>([
    // The witness of the issue: no element passes, and every element passes.
    [
      'let v = [i for i in filter(1..3, keep)]\n(sum(v), calls)',
      'j > 5',
      '(0, 3)',
    ],
    [
      'let v = [i for i in filter(1..3, keep)]\n(sum(v), calls)',
      'j > 0',
      '(6, 3)',
    ],
    ['let v = filter(1..3, keep)\n(sum(v), calls)', 'j > 5', '(0, 3)'],
    ['let v = filter(1..3, keep)\n(sum(v), calls)', 'j > 0', '(6, 3)'],
    [
      'let v = [i for i in 1..3 if keep(i)]\n(sum(v), calls)',
      'j > 0',
      '(6, 3)',
    ],
    [
      'let v = map((x) => 2x, filter(1..3, keep))\n(sum(v), calls)',
      'j > 0',
      '(12, 3)',
    ],
    [
      'let v = map((x, y) => x + y, filter(1..3, keep), [10, 20, 30])\n(sum(v), calls)',
      'j > 0',
      '(66, 3)',
    ],
    ['let v = takeWhile(1..3, keep)\n(sum(v), calls)', 'j > 0', '(6, 3)'],
    [
      'let s = 0\nfor i in filter(1..3, keep) { s = s + i }\n(s, calls)',
      'j > 5',
      '(0, 3)',
    ],
  ])('%s with keep(j) = %s', (body, predicate, expected) => {
    expect(run(body, predicate)).toBe(expected);
  });
});

describe('CE-1128: the size test of a listing', () => {
  const ce = new ComputeEngine();
  test.each<[unknown, string]>([
    // A count that is a `bigint` still leaves the listing unevaluated.
    [
      ['ListFrom', ['Permutations', ['Range', 1, 25]]],
      'ListFrom(Permutations(Range(1, 25)))',
    ],
    [
      [
        'ListFrom',
        [
          'Map',
          ['Function', ['Multiply', 'x', 2], 'x'],
          ['Permutations', ['Range', 1, 25]],
        ],
      ],
      'ListFrom(Map((x) => 2x, Permutations(Range(1, 25))))',
    ],
    [
      [
        'TupleFrom',
        [
          'Filter',
          ['List', 1, 2, 3, 4],
          ['Function', ['Greater', 'x', 2], 'x'],
        ],
      ],
      '(3, 4)',
    ],
    [
      [
        'SetFrom',
        [
          'Filter',
          ['List', 1, 2, 3, 4],
          ['Function', ['Greater', 'x', 2], 'x'],
        ],
      ],
      'Set(3, 4)',
    ],
  ])('%j', (json, expected) => {
    expect(
      ce
        .box(json as any)
        .evaluate()
        .toString()
    ).toBe(expected);
  });
});
