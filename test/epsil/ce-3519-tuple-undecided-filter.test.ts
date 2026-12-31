import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3519: a tuple literal lists its finite lazy collections, as a list
// literal does. A `filter` whose test is undecided for an element (`x > q`
// with `q` valueless) stays a `filter`, with the `undecided-predicate`
// warning (CE-5331). The other components are listed: the incomplete walk of
// one does not discard the value of the tuple.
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
    expect(r.value).toBe('([2,7], Filter([1,2,3], (x) => q < x))');
    expect(r.warnings.length).toBe(1);
  });

  test.each([
    ['(1, filter([1, 2, 3], x => x > q))', '(1, Filter([1,2,3], (x) => q < x))'],
    ['((1, filter([1, 2, 3], x => x > q)), 2)', '((1, Filter([1,2,3], (x) => q < x)), 2)'],
    ['length((1, filter([1, 2, 3], x => x > q))[2])', 'Length(Filter([1,2,3], (x) => q < x))'],
    // The list literal of the same elements gives the same values.
    ['[map(x => x + 1, [1, 6]), filter([1, 2, 3], x => x > q)]', '[[2,7],Filter([1,2,3], (x) => q < x)]'],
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
    expect(t.toString()).toBe('(1, Filter(Range(1, 3), (x) => q < x))');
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

  // The call in the first clause is evaluated before the walk (CE-5029), so
  // its error is the component. A call in a later clause is evaluated by the
  // walk, which fails.
  test.each([
    ['first', [['Element', 'x', ['h']]], '(1, Error("boom"))'],
    [
      'second',
      [
        ['Element', 'i', ['List', 1, 2]],
        ['Element', 'x', ['h']],
      ],
      'Error("boom")',
    ],
  ])('an error domain in the %s clause', (_name, clauses, expected) => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '() -> list<integer>',
      evaluate: () => ce.error('boom'),
    });
    const failing = [
      'Map',
      ['Function', ['Add', 'x', 1], 'x'],
      ['Comprehension', ['Multiply', 2, 'x'], ...clauses],
    ];
    expect(
      ce
        .box(['Tuple', 1, failing] as never)
        .evaluate()
        .toString()
    ).toBe(expected);
  });
});
