import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// CE-2896. A view that reads its source by position or from its count
// (`Take`, `Drop`, `Rest`, `Reverse`, `Most`, the rotations, `Insert`,
// `DeleteAt`, `ReplaceAt`) over a `Filter` read the count of the `Filter`
// and then each element by position. Each read walked the `Filter` again, and
// a callback that changes a variable ran again: `take(filter(1..3, keep), 5)`
// called `keep` 15 times, `reverse(filter(1..3, keep))` 54 times.
//

// The program of the witness: a block, whose assignment lists the view.
function run(body: string, predicate: string): string {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(
    ce,
    `do { let calls = 0; function keep(j) scope { calls = calls + 1; ${predicate} }; ${body} }`,
    { parseLatex: (l: string) => ce.parse(l).json }
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.toString();
}

describe('CE-2896: a view of a filter applies the callback once per element', () => {
  test.each<[string, string, string]>([
    // The witness of the issue.
    ['take(filter(1..3, keep), 5)', 'j > 0', '([1,2,3], 3)'],
    ['reverse(filter(1..3, keep))', 'j > 0', '([3,2,1], 3)'],
    // `Take` stops its walk after the elements it takes.
    ['take(filter(1..3, keep), 2)', 'j > 0', '([1,2], 2)'],
    ['take(filter(1..5, keep), 2)', 'j > 2', '([3,4], 4)'],
    ['drop(filter(1..3, keep), 1)', 'j > 0', '([2,3], 3)'],
    ['drop(filter(1..3, keep), 5)', 'j > 0', '([], 3)'],
    ['rest(filter(1..3, keep))', 'j > 0', '([2,3], 3)'],
    ['most(filter(1..3, keep))', 'j > 0', '([1,2], 3)'],
    ['rotateLeft(filter(1..3, keep), 1)', 'j > 0', '([2,3,1], 3)'],
    ['rotateRight(filter(1..3, keep), 1)', 'j > 0', '([3,1,2], 3)'],
    ['insert(filter(1..3, keep), 1, 9)', 'j > 0', '([9,1,2,3], 3)'],
    ['deleteAt(filter(1..3, keep), 1)', 'j > 0', '([2,3], 3)'],
    ['replaceAt(filter(1..3, keep), 1, 9)', 'j > 0', '([9,2,3], 3)'],
    // A view over a view, and a `Map` over the `Filter`.
    ['take(drop(filter(1..5, keep), 1), 2)', 'j > 0', '([2,3], 3)'],
    ['reverse(take(filter(1..5, keep), 2))', 'j > 0', '([2,1], 2)'],
    ['reverse(map((x) => 2x, filter(1..3, keep)))', 'j > 0', '([6,4,2], 3)'],
    // More elements than an eager rebuild lists by its count.
    ['count(insert(filter(1..200, keep), 1, 9))', 'j > 0', '(201, 200)'],
    // No element passes.
    ['reverse(filter(1..3, keep))', 'j > 5', '([], 3)'],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(run(`let v = ${view}; (v, calls)`, predicate)).toBe(expected);
  });

  // A user function shadows the name of the view: the qualified call is the
  // library view, also over the listed source.
  test('std::Reverse with a user function Reverse', () => {
    expect(
      run(
        'function Reverse(x) { 42 }; let v = std::Reverse(filter(1..3, keep)); (v, calls)',
        'j > 0'
      )
    ).toBe('([3,2,1], 3)');
  });
});

describe('CE-2896: a view of a pure filter', () => {
  const ce = new ComputeEngine();
  const filter = [
    'Filter',
    ['Range', 1, 6],
    ['Function', ['Greater', 'x', 2], 'x'],
  ];
  // The element memo keeps the walk of a pure `Filter`: the evaluated view
  // stays over the `Filter` (its source is not listed), and its value is
  // the same.
  test.each<[unknown, string]>([
    [['Reverse', filter], '[6,5,4,3]'],
    [['Most', filter], '[3,4,5]'],
    [['RotateLeft', filter, 1], '[4,5,6,3]'],
    [['Take', filter, 2], '[3,4]'],
    [['Drop', filter, 2], '[5,6]'],
    [['Rest', filter], '[4,5,6]'],
  ])('%j', (json, listed) => {
    const expr = ce.box(json as any);
    const value = expr.evaluate();
    expect(value.operator).toBe(expr.operator);
    expect(value.op1.operator).toBe('Filter');
    expect(expr.evaluate({ materialization: true }).toString()).toBe(listed);
  });
});

//
// CE-2938. A write with more than one position read the count of the
// `Filter`, then the row, then wrote over the `Filter`: each read walked it
// again, and `keep` ran 5 times for 2 rows.
//
describe('CE-2938: a write inside a row of a filter applies the callback once per row', () => {
  test.each<[string, string, string]>([
    // The witness of the issue.
    [
      'replaceAt(filter([[1, 2], [3, 4]], keep), 1, 2, 9)',
      'true',
      '([[1,9],[3,4]], 2)',
    ],
    [
      'replaceAt(filter([[1, 2], [3, 4], [5, 6]], keep), -1, 1, 9)',
      'j[1] > 1',
      '([[3,4],[9,6]], 3)',
    ],
    [
      'replaceAt(filter([[[1, 2]], [[3, 4]]], keep), 2, 1, 2, 9)',
      'true',
      '([[[1,2]],[[3,9]]], 2)',
    ],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(run(`let v = ${view}; (v, calls)`, predicate)).toBe(expected);
  });
});

//
// CE-2962. A `Filter` of a string evaluates to a string
// (`evaluateStringPreservingCollection()`). That step read the count of the
// node, or of its `Filter` operand, and then walked the node: each read
// walked the `Filter` again, and `filter("abcde", keep)` called `keep` 10
// times.
//
describe('CE-2962: a filter of a string applies the callback once per character', () => {
  test.each<[string, string, string]>([
    // The witness of the issue.
    ['filter("abcde", keep)', 'j != "a"', '("bcde", 5)'],
    ['take(filter("abcde", keep), 3)', 'j != "a"', '("bcd", 4)'],
    ['slice(filter("abcde", keep), 2, 3)', 'j != "a"', '("cd", 4)'],
    ['drop(filter("abcde", keep), 1)', 'j != "a"', '("cde", 5)'],
    ['reverse(filter("abcde", keep))', 'j != "a"', '("edcb", 5)'],
    ['rotateLeft(filter("abcde", keep), 1)', 'j != "a"', '("cdeb", 5)'],
    // No character passes.
    ['filter("abc", keep)', 'false', '("", 3)'],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(run(`let v = ${view}; (v, calls)`, predicate)).toBe(expected);
  });

  // A view over an unassigned string is finite and not enumerable: its walk
  // can end at once without noting a missed element, so the filter stays a
  // view, and the callback does not run.
  test('a filter of a view over an unassigned string', () => {
    expect(
      run(
        'let s: string; let v = filter(take(s, 2), keep); (v, calls)',
        'j != "a"'
      )
    ).toMatch(/^\(Filter\(Take\(s, 2\), .*, 0\)$/s);
  });
});
