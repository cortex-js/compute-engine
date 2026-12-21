import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3519: a tuple literal lists its finite lazy collections, as a list
// literal does. A `filter` whose test is undecided for an element (`x > q`
// with `q` valueless) is listed without that element, with the
// `undecided-predicate` warning. Before, the listing recorded an incomplete
// walk, the evaluator discarded the result of the `Tuple` handler, and the
// tuple held the calls `Map(…)` and `Filter(…)`.
//

function run(ce: ComputeEngine, source: string) {
  const r = executeEpsil(ce, source);
  return {
    value: r.value.toString(),
    warnings: r.diagnostics
      .map((d) => d.message)
      .filter((m) => Array.isArray(m) && m[0] === 'undecided-predicate'),
  };
}

describe('CE-3519: a tuple with a filter whose test is undecided', () => {
  test('the witness: the tuple holds the values of its collections', () => {
    const r = run(
      new ComputeEngine(),
      '(map(x => x + 1, [1, 6]), filter([1, 2, 3], x => x > q))'
    );
    expect(r.value).toBe('([2,7], [])');
    expect(r.warnings.length).toBe(1);
  });

  test.each([
    ['(1, filter([1, 2, 3], x => x > q))', '(1, [])'],
    ['((1, filter([1, 2, 3], x => x > q)), 2)', '((1, []), 2)'],
    ['length((1, filter([1, 2, 3], x => x > q))[2])', '0'],
    // The list literal of the same elements gives the same values.
    ['[map(x => x + 1, [1, 6]), filter([1, 2, 3], x => x > q)]', '[[2,7],[]]'],
  ])('%s', (source, expected) => {
    expect(run(new ComputeEngine(), source).value).toBe(expected);
  });

  test('a tuple of a range filter', () => {
    const ce = new ComputeEngine();
    const t = ce
      .box([
        'Tuple',
        1,
        ['Filter', ['Range', 1, 3], ['Function', ['Less', 'q', 'x'], 'x']],
      ])
      .evaluate();
    expect(t.toString()).toBe('(1, [])');
  });

  test('an operand whose walk misses elements stays a view', () => {
    const ce = new ComputeEngine();
    ce.declare('v', 'list<integer>');
    const view = [
      'Take',
      [
        'FlatMap',
        ['List', 1, 2],
        ['Function', ['Join', ['List', 'x'], 'v'], 'x'],
      ],
      3,
    ];
    expect(
      ce
        .box(['Tuple', 1, view] as never)
        .evaluate()
        .toString()
    ).toBe('(1, Take(FlatMap([1,2], (x) => Join([x], v)), 3))');
  });

  test('a walk that fails over an error domain gives the error', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '() -> list<integer>',
      evaluate: () => ce.error('boom'),
    });
    const failing = [
      'Map',
      ['Function', ['Add', 'x', 1], 'x'],
      ['Comprehension', ['Multiply', 2, 'x'], ['Element', 'x', ['h']]],
    ];
    expect(
      ce
        .box(['Tuple', 1, failing] as never)
        .evaluate()
        .toString()
    ).toBe('Error("boom")');
  });
});
