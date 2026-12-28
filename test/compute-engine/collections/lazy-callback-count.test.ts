import { ComputeEngine } from '../../../src/compute-engine';

describe('the absent-datum rule still holds after the extra walk was removed', () => {
  //
  // `Max`/`Min` no longer walk their collection operands a first time to look
  // for a `Missing` or `NaN` element. These pin that the one remaining walk
  // still finds the absent element: it answers `Missing` for a `Missing`
  // element (an operator over `Missing` gives `Missing`) and `NaN` for a
  // `NaN` element.
  //
  const ce = new ComputeEngine();

  test('Max of a list containing Missing is Missing', () => {
    expect(
      ce
        .box(['Max', ['List', 1, 'Missing', 3]])
        .evaluate()
        .toString()
    ) //
      .toBe('"Missing"');
  });

  test('Max of a list containing NaN is NaN', () => {
    expect(
      ce
        .box(['Max', ['List', 1, 'NaN', 3]])
        .evaluate()
        .toString()
    ) //
      .toBe('NaN');
  });

  test('Max of an empty collection is NaN', () => {
    expect(
      ce
        .box(['Max', ['List']])
        .evaluate()
        .toString()
    ).toBe('NaN');
  });

  test('Max of a filter with no matches is NaN', () => {
    expect(
      ce
        .box([
          'Max',
          ['Filter', ['List', 1, 2, 3], ['Function', ['Greater', 'x', 9], 'x']],
        ])
        .evaluate()
        .toString()
    ).toBe('NaN');
  });

  test('Max of an ordinary list is its maximum', () => {
    expect(
      ce
        .box(['Max', ['List', 1, 2, 3]])
        .evaluate()
        .toString()
    ).toBe('3');
  });

  test('Max of a Range is its last element', () => {
    expect(
      ce
        .box(['Max', ['Range', 1, 5]])
        .evaluate()
        .toString()
    ).toBe('5');
  });
});

describe('a collection that DECLINES to enumerate still keeps consumers inert', () => {
  //
  // The decline verdict moved from a probe BEFORE the walk to a reading of the
  // walk itself, so the cases it protects need pinning: a collection that
  // reports a size but whose elements have no computable value (a `Linspace`
  // with a symbolic endpoint) must leave its consumer symbolic. Folding it
  // would silently answer the fold's initial value — `Sum` → 0 — which is
  // indistinguishable from a correct sum over an empty collection.
  //
  const ce = new ComputeEngine();
  const DECLINED = ['Linspace', 'a', 1, 3];

  test('Sum of an enumeration-declined collection stays symbolic', () => {
    expect(ce.box(['Sum', DECLINED]).evaluate().operator).toBe('Sum');
  });

  test('Reduce over an enumeration-declined collection stays symbolic', () => {
    expect(ce.box(['Reduce', DECLINED, 'Add', 0]).evaluate().operator).toBe(
      'Reduce'
    );
  });

  test('GCD of an enumeration-declined collection stays symbolic', () => {
    expect(ce.box(['GCD', DECLINED]).evaluate().operator).toBe('GCD');
  });

  // A genuinely EMPTY collection is not "declined" and still folds away.
  test('Sum of an empty collection is 0', () => {
    expect(
      ce
        .box(['Sum', ['List']])
        .evaluate()
        .toString()
    ).toBe('0');
  });

  test('Sum of a filter with no matches is 0', () => {
    expect(
      ce
        .box([
          'Sum',
          ['Filter', ['List', 1, 2, 3], ['Function', ['Greater', 'x', 9], 'x']],
        ])
        .evaluate()
        .toString()
    ).toBe('0');
  });

  test('Length of an empty collection is 0', () => {
    expect(
      ce
        .box(['Length', ['List']])
        .evaluate()
        .toString()
    ).toBe('0');
  });

  test('Length of an infinite collection is +oo', () => {
    // User decision 2026-09-27: `Length` answers `+oo` for every infinite
    // collection, as `Count` does.
    expect(
      ce
        .box(['Length', ['Repeat', 5]])
        .evaluate()
        .toString()
    ) //
      .toBe('+oo');
  });
});

describe('a DECLINED enumeration is not an EMPTY one', () => {
  //
  // `Max`/`Min` used to judge a collection empty whenever walking it produced
  // nothing. But a collection
  // can report a definite size and still decline to enumerate:
  // `Linspace(a, 1, 3)` HAS three elements — with a symbolic endpoint none of
  // them has a computable value. Reading that as empty fired the gate and made
  // `Max(Linspace(a, 1, 3))` answer `NaN`, a wrong VALUE, while the very same
  // shape stayed symbolic everywhere else (`Sum(Linspace(a, 1, 3))`,
  // `Max(Range(a, 3))`).
  //
  // A declined operand is kept symbolic. A genuinely empty collection
  // reports `isEmptyCollection === true`, is not "declined", and still gives
  // `NaN` — that distinction is what these tests hold apart.
  //
  const ce = new ComputeEngine();
  /** Three elements, none of them computable: declined, NOT empty. */
  const DECLINED = ['Linspace', 'a', 1, 3];

  test('Max of a declined collection stays symbolic', () => {
    expect(ce.box(['Max', DECLINED]).evaluate().operator).toBe('Max');
  });

  test('Min of a declined collection stays symbolic', () => {
    expect(ce.box(['Min', DECLINED]).evaluate().operator).toBe('Min');
  });

  test('Max of a symbolic-bound Range stays symbolic (unchanged)', () => {
    expect(ce.box(['Max', ['Range', 'a', 3]]).evaluate().operator).toBe('Max');
  });

  test('Mean of a declined collection stays symbolic', () => {
    expect(ce.box(['Mean', DECLINED]).evaluate().operator).toBe('Mean');
  });

  test('Median of a declined collection stays symbolic', () => {
    expect(ce.box(['Median', DECLINED]).evaluate().operator).toBe('Median');
  });

  test('Max over a lazy Map of a declined collection stays symbolic', () => {
    expect(
      ce
        .box(['Max', ['Map', ['Function', ['Add', 'x', 1], 'x'], DECLINED]])
        .evaluate().operator
    ).toBe('Max');
  });

  // The absence rule itself is untouched: these are absent or empty, not
  // declined, and must still answer NaN.
  test('Max of an empty collection is still NaN', () => {
    expect(
      ce
        .box(['Max', ['List']])
        .evaluate()
        .toString()
    ).toBe('NaN');
  });

  test('Max of a Missing operand is Missing', () => {
    expect(ce.box(['Max', 'Missing']).evaluate().toString()).toBe('"Missing"');
  });

  test('Mean of an empty collection is still NaN', () => {
    expect(
      ce
        .box(['Mean', ['List']])
        .evaluate()
        .toString()
    ).toBe('NaN');
  });

  test('Mean of ordinary data is unchanged', () => {
    expect(
      ce
        .box(['Mean', ['List', 1, 2, 3]])
        .evaluate()
        .toString()
    ).toBe('2');
  });

  // A declined operand alongside a scalar: the scalar supplies data, so the
  // gate never fired here even before, and the result is unchanged.
  test('Min of a declined collection and a scalar is unchanged', () => {
    expect(
      ce
        .box(['Min', ['Map', ['Function', ['Add', 'x', 1], 'x'], DECLINED], 5])
        .evaluate().operator
    ).toBe('Min');
  });
});

describe('Linspace extrema come from BOTH endpoints', () => {
  //
  // `Linspace(start, end, count)` spreads its elements from one endpoint to the
  // other inclusive, and the run may DESCEND. `Max`/`Min` took a fixed operand
  // — `end` for the maximum, `start` for the minimum — which is only right for
  // an ascending run: `Linspace(5, 1, 3)` is [5, 3, 1], and the engine answered
  // `Max` = 1 and `Min` = 5, both of them the wrong end. The extremum is now
  // taken over the two endpoints, which also makes a symbolic endpoint
  // (unorderable) decline instead of guessing.
  //
  const ce = new ComputeEngine();
  const maxOf = (mj: unknown) => ce.box(['Max', mj]).evaluate().toString();
  const minOf = (mj: unknown) => ce.box(['Min', mj]).evaluate().toString();

  test('ascending Linspace [1, 2, 3]', () => {
    expect(maxOf(['Linspace', 1, 3, 3])).toBe('3');
    expect(minOf(['Linspace', 1, 3, 3])).toBe('1');
  });

  test('descending Linspace [5, 3, 1]', () => {
    expect(maxOf(['Linspace', 5, 1, 3])).toBe('5');
    expect(minOf(['Linspace', 5, 1, 3])).toBe('1');
  });

  test('one-operand Linspace runs from 1', () => {
    expect(maxOf(['Linspace', 5])).toBe('5');
    expect(minOf(['Linspace', 5])).toBe('1');
  });

  // The COUNT decides which endpoints are actually sampled. A single-sample
  // Linspace sits at `start` and never reaches `end`, so both extrema are
  // `start` — reading them off the two endpoints answered `end` for the
  // maximum of a collection whose only element is `start`.
  test('single-sample Linspace is just its start', () => {
    expect(maxOf(['Linspace', 1, 5, 1])).toBe('1');
    expect(minOf(['Linspace', 1, 5, 1])).toBe('1');
    expect(maxOf(['Linspace', 5, 1, 1])).toBe('5');
    expect(minOf(['Linspace', 5, 1, 1])).toBe('5');
  });

  // No samples at all: an empty collection, absent by the aggregate rule.
  test('zero-sample Linspace is NaN', () => {
    expect(maxOf(['Linspace', 1, 5, 0])).toBe('NaN');
    expect(minOf(['Linspace', 1, 5, 0])).toBe('NaN');
  });

  // The span `upper - lower` of these endpoints overflows to an infinity, and
  // the samples used to come out as `NaN, +oo, +oo`. The extremum read off the
  // endpoints and the extremum of the walked samples must agree.
  test('Linspace whose span overflows a double', () => {
    const wide = ['Linspace', -1e308, 1e308, 3];
    expect([...ce.box(wide).each()].map((x) => x.re)).toEqual([
      -1e308, 0, 1e308,
    ]);
    expect([1, 2, 3].map((k) => ce.box(wide).at(k)?.re)).toEqual([
      -1e308, 0, 1e308,
    ]);
    expect(ce.box(['Max', wide]).evaluate().re).toBe(1e308);
    expect(ce.box(['Min', wide]).evaluate().re).toBe(-1e308);
    expect(ce.box(['Sum', wide]).evaluate().re).toBe(0);
  });

  // The extremum is the element that iterating the collection yields at that
  // endpoint. The samples are computed from the doubles of the endpoints, so
  // the first element of `Linspace(1/3, 1, 3)` is the float `0.333…`, and
  // the extremum was the exact operand `1/3`.
  test('the extremum is the sample, not the endpoint operand', () => {
    const sample = (mj: unknown, k: number) => ce.box(mj).at(k)!;
    for (const [mj, op, k] of [
      [['Linspace', ['Rational', 1, 3], 1, 3], 'Min', 1],
      [['Linspace', ['Rational', 1, 3], 1, 1], 'Max', 1],
      [['Linspace', 0, 'Pi', 3], 'Max', 3],
      [['Linspace', 1, ['Rational', 1, 3], 3], 'Min', 3],
    ] as [unknown, string, number][]) {
      const r = ce.box([op, mj]).evaluate();
      expect(r.isExact).toBe(false);
      expect(r.isSame(sample(mj, k))).toBe(true);
      expect(r.isSame([...ce.box(mj).each()][k - 1])).toBe(true);
    }
    // `At` of the one-operand form reads the samples that iteration yields.
    expect(ce.box(['Linspace', 5]).at(1)?.re).toBe(1);
    expect(ce.box(['Linspace', 5]).at(50)?.re).toBe(5);
  });

  // A count that is not statically known leaves the sample set unknown, so
  // neither endpoint can be claimed as the extremum.
  test('symbolic-count Linspace stays symbolic', () => {
    expect(ce.box(['Max', ['Linspace', 1, 5, 'm']]).evaluate().operator) //
      .toBe('Max');
    expect(ce.box(['Min', ['Linspace', 1, 5, 'm']]).evaluate().operator) //
      .toBe('Min');
  });
});

describe('Nested extrema and absent data', () => {
  const ce = new ComputeEngine();
  const evaluated = (json: unknown[]) =>
    ce
      .box(json as never)
      .evaluate()
      .toString();

  // The fold recurses into nested collections, and the search for an absent
  // datum now goes with it. The earlier search looked at the first level
  // only, so `Max([[1, Missing], 3])` answered `Max(3, Missing)`, which
  // evaluated a second time to the absent value.
  test.each(['Max', 'Min'])(
    '%s finds a Missing element of a nested list',
    (head) => {
      expect(evaluated([head, ['List', ['List', 1, 'Missing'], 3]])).toBe(
        '"Missing"'
      );
      expect(evaluated([head, ['List', ['List', ['List', 'Missing']]]])).toBe(
        '"Missing"'
      );
    }
  );

  // An absent operand beside an operand that is not folded element by element
  // (a text, a range, an infinite collection, a free symbol).
  test.each(['Max', 'Min'])(
    '%s of an absent operand beside an operand that is not folded',
    (head) => {
      expect(evaluated([head, { str: 'abc' }, 'Missing'])).toBe('"Missing"');
      expect(evaluated([head, ['Range', 1, 5], 'Missing'])).toBe('"Missing"');
      expect(evaluated([head, ['Cycle', ['List', 1, 2]], 'Missing'])).toBe(
        '"Missing"'
      );
      expect(evaluated([head, 'x', 'Missing'])).toBe('"Missing"');
      expect(evaluated([head, 'x', 'NaN'])).toBe('NaN');
    }
  );

  // Operands that supply no datum at all are an empty input.
  test.each(['Max', 'Min'])('%s of empty collections only is NaN', (head) => {
    expect(evaluated([head, ['List'], ['List']])).toBe('NaN');
    expect(evaluated([head, ['List', ['List']]])).toBe('NaN');
    expect(evaluated([head, ['Linspace', 1, 5, 0], ['List']])).toBe('NaN');
    expect(evaluated([head, ['List'], 1])).toBe('1');
    expect(evaluated([head, ['Linspace', 1, 5, 0], 1])).toBe('1');
  });
});

/** An engine with a predicate `keep` that counts its calls in `calls`. */
function engineWithKeep(predicate: unknown): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('calls', { type: 'integer', value: 0 });
  ce.declare('keep', '(integer) scope -> boolean');
  ce.assign(
    'keep',
    ce.box([
      'Function',
      ['Block', ['Assign', 'calls', ['Add', 'calls', 1]], predicate],
      'j',
    ] as any)
  );
  return ce;
}

describe('a slice of a filter runs the predicate once per element read (CE-2936)', () => {
  const filter = ['Filter', ['Range', 1, 5], 'keep'];

  // A symbolic bound gives no bounds, also over a source that the slice
  // reads by one walk: the slice is not enumerable. The facets do not apply
  // the predicate.
  test('the facets of Slice(Filter(…, keep), …)', () => {
    const ce = engineWithKeep(['Greater', 'j', 0]);
    const slice = ce.box(['Slice', filter, 'n', 3] as any);
    expect(slice.isEnumerableCollection).toBe(false);
    expect(ce.box('calls').evaluate().toString()).toBe('0');
    const window = ce.box(['Slice', filter, 2, 3] as any);
    expect(window.isEnumerableCollection).toBe(true);
    expect(window.isFiniteCollection).toBe(true);
    expect(ce.box('calls').evaluate().toString()).toBe('0');
  });

  // The walk of the `Filter` gives up before the window: the slice is not
  // read as empty.
  test('a walk that gives up', () => {
    const ce = engineWithKeep(['GreaterEqual', 'j', 4]);
    ce.iterationLimit = 2;
    const sum = ce.box(['Sum', ['Slice', filter, 1, 1]] as any).evaluate();
    expect(sum.operator).toBe('Sum');
  });

  // The walk of `Take`, `Drop` and `Rest` over the `Filter` gives up too: the
  // view is not read as empty (CE-2966).
  test.each<[string, unknown, string]>([
    ['Take', ['Take', filter, 1], '4'],
    ['Drop', ['Drop', filter, 1], '5'],
    ['Rest', ['Rest', filter], '5'],
  ])('a walk of %s that gives up', async (_, view, sumWithoutGiveUp) => {
    const ce = engineWithKeep(['GreaterEqual', 'j', 4]);
    ce.iterationLimit = 2;
    expect(ce.box(['Sum', view] as any).evaluate().operator).toBe('Sum');
    const viaAsync = await ce.box(['Sum', view] as any).evaluateAsync();
    expect(viaAsync.operator).toBe('Sum');
    // A limit that the run of rejected elements does not reach.
    ce.iterationLimit = 100;
    expect(
      ce
        .box(['Sum', view] as any)
        .evaluate()
        .toString()
    ).toBe(sumWithoutGiveUp);
  });

  // A negative bound over a source too long to list, whose count is not
  // known either: the slice is not read as empty.
  test('a listing that fails with no count', () => {
    const ce = engineWithKeep(['Greater', 'j', 0]);
    ce.maxCollectionSize = 2;
    ce.iterationLimit = 3;
    const sum = ce.box(['Sum', ['Slice', filter, -1, -1]] as any).evaluate();
    expect(sum.operator).toBe('Sum');
  });

  // The listed source is the library `List`, also where a user function
  // shadows the name.
  test('a user function List', () => {
    const ce = engineWithKeep(['Greater', 'j', 0]);
    ce.declare('List', 'function');
    ce.assign('List', ce.box(['Function', 42, 'x']));
    const slice = ce.box(['Slice', filter, -2, -1] as any);
    expect([...slice.each()].map((x) => x.toString())).toEqual(['4', '5']);
  });

  // The element memo keeps the walk of a pure `Filter`: the evaluated slice
  // stays over the `Filter` (its source is not listed).
  test('a pure filter', () => {
    const ce = new ComputeEngine();
    const pure = [
      'Filter',
      ['Range', 1, 6],
      ['Function', ['Greater', 'x', 2], 'x'],
    ];
    const expr = ce.box(['Slice', pure, 2, 3] as any);
    const value = expr.evaluate();
    expect(value.operator).toBe('Slice');
    expect(value.op1.operator).toBe('Filter');
    expect(expr.evaluate({ materialization: true }).toString()).toBe('[4,5]');
    expect(ce.box(['Slice', pure, 'n', 3] as any).isEnumerableCollection).toBe(
      false
    );
  });
});
