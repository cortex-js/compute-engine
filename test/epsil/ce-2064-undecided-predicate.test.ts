import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { epsilDiagnosticMessage } from '../../src/epsil/diagnostic-message';

//
// CE-2064: the predicate of `filter`, `count` or `countIf` that is neither
// true nor false for an element (`t => t != 0` for the element `y` with no
// value) gives an `undecided-predicate` warning that names the element and
// the test. The `filter` and the count stay unevaluated, because a later
// value can decide the test (`ARCHITECTURE.md`, "An early answer holds
// later"). `isTrue(p)` decides such a
// test: `True` when `p` is `True`, `False` otherwise.
//

type Run = { value: string; warnings: unknown[]; ranges: unknown[] };

function run(source: string): Run {
  const r = executeEpsil(new ComputeEngine(), source);
  return summary(r);
}

function summary(r: ReturnType<typeof executeEpsil>): Run {
  const warnings = r.diagnostics.filter(
    (d) => Array.isArray(d.message) && d.message[0] === 'undecided-predicate'
  );
  return {
    value: r.value.toString(),
    warnings: warnings.map((d) => d.message),
    ranges: warnings.map((d) => d.range),
  };
}

const PAIRS = '[(x^3, z^2 + y), (x, 0), (1, 2)]';

describe('CE-2064: undecided predicate warning', () => {
  test('filter stays unevaluated, and the warning names the element', () => {
    const r = run(`filter(${PAIRS}, t => t[2] != 0)`);
    expect(r.value).toMatch(/^Filter/);
    expect(r.warnings).toEqual([
      [
        'undecided-predicate',
        'filter',
        '(x ^ 3, z ^ 2 + y)',
        'z ^ 2 + y != 0',
        '0',
      ],
    ]);
  });

  test('filter with a negated equality', () => {
    const r = run(`filter(${PAIRS}, t => !(t[2] == 0))`);
    expect(r.value).toMatch(/^Filter/);
    expect(r.warnings).toEqual([
      [
        'undecided-predicate',
        'filter',
        '(x ^ 3, z ^ 2 + y)',
        'not z ^ 2 + y == 0',
        '0',
      ],
    ]);
  });

  test('count and countIf stay unevaluated, with a warning', () => {
    const c = run('count([y, 0, 3], t => t != 0)');
    expect(c.value).toBe('Count([y,0,3], (t) => t != 0)');
    expect(c.warnings).toEqual([
      ['undecided-predicate', 'count', 'y', 'y != 0', '0'],
    ]);
    const ci = run('countIf([y, 0, 3], t => t != 0)');
    expect(ci.value).toBe('CountIf([y,0,3], (t) => t != 0)');
    expect(ci.warnings).toEqual([
      ['undecided-predicate', 'countIf', 'y', 'y != 0', '0'],
    ]);
  });

  test('one warning for each operator, with the number of other elements', () => {
    const r = run('filter([y, w, y, 0, 3], t => t > 0)');
    expect(r.value).toBe('Filter([y,w,y,0,3], (t) => 0 < t)');
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'filter', 'y', '0 < y', '1'],
    ]);
  });

  test('the warning is at each statement where the test runs', () => {
    const r = run(
      'let b = countIf([y, 0], t => t > 0)\nlet a = filter([y, 0, 3], t => t > 0)\n[a, b]'
    );
    expect(r.value).toBe(
      '[Filter([y,0,3], (t) => 0 < t),CountIf([y,0], (t) => 0 < t)]'
    );
    // The `countIf` at its `let` and again where `b` is read (it stays
    // unevaluated there too), the `filter` where it is listed.
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'countIf', 'y', '0 < y', '0'],
      ['undecided-predicate', 'countIf', 'y', '0 < y', '0'],
      ['undecided-predicate', 'filter', 'y', '0 < y', '0'],
    ]);
    expect(r.ranges).toEqual([
      [0, 35],
      [74, 80],
      [74, 80],
    ]);
  });

  test('two calls with the same element in two statements each warn', () => {
    const r = run(
      'let n1 = countIf([y, 1], t => t > 0)\nlet n2 = countIf([y, 2], t => t > 0)'
    );
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'countIf', 'y', '0 < y', '0'],
      ['undecided-predicate', 'countIf', 'y', '0 < y', '0'],
    ]);
  });

  test('elements are told apart by their full value', () => {
    const long = 'a'.repeat(90);
    const r = run(`filter([${long} + y, ${long} + z, 3], t => t > 0)`);
    expect((r.warnings[0] as string[])[4]).toBe('1');
  });

  // Each program lists a `filter`, by itself or in another collection.
  const LISTINGS: [source: string, withoutY: string][] = [
    ['[filter([y, 0, 3], t => t > 0)]', '[[3]]'],
    ['map(u => u + 1, filter([y, 0, 3], t => t > 0))', '[4]'],
    ['take(filter([y, 0, 3], t => t > 0), 1)', '[3]'],
    ['filter(filter([y, 0, 3], t => t > 0), t => t > 1)', '[3]'],
    ['filter(reverse([y, 0, 3]), t => t > 0)', '[3]'],
    ['map(x => filter([y, x], t => t > 0), [1, 2])', '[[1],[2]]'],
    ['join(filter([y, 3], t => t > 0), [4])', '[3,4]'],
    ['[9, ...filter([5, y, 3], t => t > 0)]', '[9,5,3]'],
    ['rest(filter([5, y, 3], t => t > 0))', '[3]'],
    ['let v = filter([5, y, 3], t => t > 0)\ntake(v, 2)', '[5,3]'],
    ['filter(setFrom([y, 5, 3]), t => t > 0)', 'Set(3, 5)'],
    ['filter(1..3, t => t > q)', '[]'],
    // A view with a count, and a source with no count that holds no `filter`.
    ['filter(take([y, 5, 3], 2), t => t > 0)', '[5]'],
    ['filter(rest([1, y, 5]), t => t > 0)', '[5]'],
    ['filter(drop([1, y, 5], 1), t => t > 0)', '[5]'],
    ['filter(flatMap([y, 5], x => [x, x]), t => t > 0)', '[5,5]'],
    ['f(a) = [a, y]\nfilter(f(5), t => t > 0)', '[5]'],
    // A product with a `filter` is a view of it. A view over the product is
    // evaluated once and its value is listed (CE-5029).
    ['take(2 * filter([y, 5, 3, 4], t => t > 0), 2)', '[10,6]'],
    ['map(u => u, take(filter([y, 5, 3, 4], t => t > 0) * 2, 2))', '[10,6]'],
  ];

  // `isTrue` decides the test for `y`: the element is not kept.
  test.each(LISTINGS)('isTrue leaves the element out: %s', (source, list) => {
    const decided = source.replace(/=> (t > \w)/g, '=> isTrue($1)');
    expect(run(decided)).toEqual({ value: list, warnings: [], ranges: [] });
  });

  // With the test as written, the value that the program gives before `y` and
  // `q` have a value agrees with the one that it gives after.
  const LATER: [source: string][] = [
    ...LISTINGS.map(([source]): [string] => [source]),
    ['(filter([1, 2, 3], t => t <= q), 1)'],
    ['[filter([1, 2, 3], t => t <= q), [1, 2]] * [5, 6]'],
    ['[take(filter([1, 2, 3], t => t <= q), 2)]'],
    // No element: the walk is complete, and the list is empty.
    ['[filter([1, 2, 3], t => t <= q - 9)]'],
    ['[t for t in [y, 1] if t > 1]'],
    ['[[t for t in [y, 1] if t > 1], 1]'],
    ['sum([t for t in [y, 1] if t > 1])'],
    ['length([t for t in [y, 1] if t > 1])'],
    ['sort([t for t in [y, 9] if t > 1])'],
    ['[t for t in [y, 5], z in [1, 9] if t > z]'],
    ['dictionaryFrom([("a", k) for k in [2, y] if k > 0])'],
    ['f(a) = sum([t for t in [a, 1] if t > 1])\nf(y)'],
  ];
  test.each(LATER)('an early answer holds later: %s', (source) => {
    const early = new ComputeEngine();
    const direct = new ComputeEngine();
    for (const ce of [early, direct]) {
      ce.declare('y', 'real');
      ce.declare('q', 'real');
    }
    const value = executeEpsil(early, source).value;
    for (const ce of [early, direct]) {
      ce.assign('y', 7);
      ce.assign('q', 2);
    }
    expect(value.evaluate().toString()).toBe(
      executeEpsil(direct, source).value.toString()
    );
  });

  test('a limit reads a comprehension with a condition on its variable', () => {
    expect(run('limit(t => sum([x for x in [t, 1] if x > 1]), 5)').value).toBe(
      '5'
    );
  });

  // No later value can decide `2` or `0 < "a"`: the element is left out.
  test('a guard that is not a condition leaves the element out', () => {
    expect(run('[k for k in 1..3 if k + 1]').value).toBe('[]');
    expect(run('[x for x in ["a", 1] if x > 0]').value).toBe('[1]');
  });

  // An eager operator over an undecided `filter` has no value, so a view over
  // it has no element to list. Its value is not a list without the elements.
  test.each([
    ['take(sort(F), 2)', 'Take(Sort(F), 2)'],
    ['[take(sort(F), 2)]', '[Take(Sort(F), 2)]'],
    ['map(u => u, take(sort(F), 2))', 'Map((u) => u, Take(Sort(F), 2))'],
    ['join([9], unique(F))', 'Join([9], Unique(F))'],
    ['[9, ...unique(F)]', 'ListJoin([9], Unique(F))'],
    ['zip([1, 2], sort(F))', 'Zip([1,2], Sort(F))'],
    ['take(2 * sort(F), 2)', 'Take(2Sort(F), 2)'],
    ['take(cycle(F), 3)', 'Take(Cycle(F), 3)'],
    [
      'take([u for u in sort(F)], 2)',
      'Take(Comprehension(u, Element(u, Sort(F))), 2)',
    ],
  ])(
    'an eager operator over an undecided filter is not listed: %s',
    (source, expected) => {
      const r = run(source.replace('F', 'filter([y, 5, 3, 4], t => t > 0)'));
      expect(r.value).toBe(
        expected.replace('F', 'Filter([y,5,3,4], (t) => 0 < t)')
      );
    }
  );

  test('a user function that hides an undecided filter is not listed', () => {
    const r = run('f(a) = sort(filter([y, a, 3], t => t > 0))\ntake(f(5), 2)');
    expect(r.value).not.toBe('[]');
  });

  // The view that a function returns names the local variable `v`.
  test.each([['sort(v)'], ['v']])(
    'a view that a function returns is not listed: take(%s, 2)',
    (source) => {
      const r = run(
        `function h(a) { let v = filter([y, 5, 3], t => t > 0); map(u => u, take(${source}, 2)) }\nh(1)`
      );
      expect(r.value).toMatch(/^Map/);
    }
  );

  test('the listing does not apply a test with an effect again', () => {
    // `n` counts the calls of the test that the listing makes.
    const calls = (element: string) => {
      const ce = new ComputeEngine();
      const r = executeEpsil(
        ce,
        `let n = 0\nfunction keep(t) scope { n = n + 1; t > 0 }\nlet r = [take(filter([${element}, 5, 3], keep), 2)]\n(r, n)`
      );
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      return r.value.toString();
    };
    expect(calls('y')).toBe(calls('-1'));
    expect(calls('y')).toBe('([[5,3]], 3)');
  });

  // The source is read as the list `[1, 2]` is (CE-3419), also when a user
  // function computes its elements: the source is evaluated before the walk
  // (CE-5029).
  test.each([
    ['', 'most(sort(unique([3, 1, 2])))'],
    ['function f(n) { n }\n', 'most(sort(unique(map(f, [3, 1, 2]))))'],
  ])('a filter over a nested view: %s%s', (prelude, source) => {
    expect(run(`${prelude}filter(${source}, t => t > 0)`).value).toBe('[1,2]');
    const undecided = run(`${prelude}filter(${source}, t => t > y)`);
    expect(undecided.value).toMatch(/^Filter/);
    expect(undecided.warnings).toEqual(
      run('filter([1, 2], t => t > y)').warnings
    );
    expect(undecided.warnings).toHaveLength(1);
    // An undecided test does not say where the prefix ends.
    expect(run('dropWhile([3, y, 4], t => t > 0)').value).toBe(
      'DropWhile([3,y,4], (t) => 0 < t)'
    );
  });

  test('a predicate that decides gives no warning', () => {
    expect(run('filter([1, 2, 3], t => t > 1)')).toEqual({
      value: '[2,3]',
      warnings: [],
      ranges: [],
    });
    expect(run('filter([y, 0], t => isSame(evaluate(t), 0))')).toEqual({
      value: '[0]',
      warnings: [],
      ranges: [],
    });
  });

  test('the asynchronous route gives the same warning', async () => {
    const r = summary(
      await executeEpsilAsync(new ComputeEngine(), 'filter([y, 3], t => t > 0)')
    );
    expect(r.value).toBe('Filter([y,3], (t) => 0 < t)');
    expect(r.warnings).toEqual([
      ['undecided-predicate', 'filter', 'y', '0 < y', '0'],
    ]);
  });

  test('a plain evaluation is unchanged and has no hook', () => {
    const ce = new ComputeEngine();
    expect(ce._epsilUndecidedPredicateHook).toBeUndefined();
    const e = ce.box([
      'Filter',
      ['List', 'y', 0, 3],
      ['Function', ['Greater', 't', 0], 't'],
    ]);
    expect(e.evaluate().operator).toBe('Filter');
    executeEpsil(ce, 'filter([y, 3], t => t > 0)');
    expect(ce._epsilUndecidedPredicateHook).toBeUndefined();
  });

  test('the message', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'filter([y, w, 3], t => t > 0)'
    );
    expect(epsilDiagnosticMessage(r.diagnostics[0])).toBe(
      'The test of `filter` is neither true nor false for the element `y` (and for 1 other element): it gives `0 < y`, so the element is not selected and the result stays unevaluated (or the element is not kept). Write `isTrue(…)` around the test to decide it: `isTrue(p)` is `false` when `p` is not `true`'
    );
  });
});

describe('CE-2064: isTrue', () => {
  test('filter by "not known to be zero" and by "known not to be zero"', () => {
    const notZero = run(
      `let all = ${PAIRS}\nfilter(all, t => !isTrue(t[2] == 0))`
    );
    expect(notZero).toEqual({
      value: '[(x^3, z^2 + y),(1, 2)]',
      warnings: [],
      ranges: [],
    });
    expect(run(`filter(${PAIRS}, t => isTrue(t[2] != 0))`).value).toBe(
      '[(1, 2)]'
    );
    expect(run('count([y, 0, 3], t => !isTrue(t == 0))').value).toBe('2');
  });

  test.each([
    ['IsTrue(True)', 'True'],
    ['IsTrue(False)', 'False'],
    ['IsTrue(1 + 1 == 2)', 'True'],
    ['IsTrue(x == 0)', 'False'],
    ['IsTrue(x != 0)', 'False'],
    ['IsTrue(5)', 'False'],
    ['IsTrue(Missing)', 'False'],
    ['IsTrue([True])', 'False'],
  ])('%s is %s', (src, expected) => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, src);
    expect(r.value.symbol).toBe(expected);
    expect(r.diagnostics).toEqual([]);
  });

  test('MathJSON', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['IsTrue', ['Equal', 'x', 0]]).evaluate().symbol).toBe(
      'False'
    );
    expect(ce.box(['IsTrue', ['Less', 1, 2]]).evaluate().symbol).toBe('True');
    expect(ce.box(['IsTrue', ['Equal', 'x', 0]]).type.toString()).toBe(
      'boolean'
    );
  });

  test('isSame compares its operands as written', () => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, 'isSame(1 + 1, 2)').value.symbol).toBe('False');
    expect(executeEpsil(ce, 'isTrue(1 + 1 == 2)').value.symbol).toBe('True');
  });
});
