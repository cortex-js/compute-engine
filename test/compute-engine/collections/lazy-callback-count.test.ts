import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// HOW MANY TIMES A LAZY COLLECTION RUNS ITS ELEMENT CALLBACK (2026-08-15).
//
// A lazy `Map`/`Filter` does not hold its elements; it recomputes each one
// when a consumer asks for it. How OFTEN it recomputes used to be invisible:
// with a pure callback, running it twice and running it once give the same
// answer, so an extra enumeration cost time and nothing else.
//
// Mutation changed that. A callback that writes to an enclosing variable — or
// to a mutable object — leaves a trace of every run, so the number of runs is
// now part of the observable result. Ruling B8 of the type-system roadmap
// (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "pinned everywhere operands
// evaluate") requires lazy materialization not to duplicate evaluations: one
// consumption of an N-element lazy collection runs the callback N times, not
// N+1 and not 2N.
//
// Several consumers used to break that. Each ran a PROBE enumeration before
// the real one — `enumerationDeclined()` pulling a first element to find out
// whether the iterator declines, `Length` asking `isEmptyCollection` before
// `count`, and `Max`/`Min` walking every collection operand to look for a
// `Missing` or `NaN` element before they folded the same elements again. The
// probe's answer is now read off the consumer's OWN walk instead
// (`enumerationDeclinedAfterWalk` in `library/collections.ts`), and `Max`/`Min`
// look for the absent element on the walk that folds (`processMinMaxItem` in
// `library/arithmetic.ts`).
//
// These tests assert exact CALL COUNTS, never elapsed time: the count is the
// contract. Each also asserts the VALUE, so a "fix" that skips work by
// computing the wrong answer fails here too.
//

/**
 * Epsil preamble defining a counter `n` and three effectful callbacks that
 * bump it: `t1()` returns 1, `b1()` returns true, `no1()` returns false.
 * Multi-letter names throughout — a bare `i` parses as the imaginary unit.
 */
const PRE = `let n = 0
function t1() scope -> integer { n = n + 1
  1 }
function b1() scope -> boolean { n = n + 1
  true }
function no1() scope -> boolean { n = n + 1
  false }
`;

/**
 * Run `body` after the preamble on a FRESH engine and return the program's
 * value as a string. Bodies below end in a `(result, n)` tuple, so the value
 * carries both the computed answer and the number of callback runs.
 */
function run(body: string): string {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, PRE + body);
  const diagnostics = result.diagnostics ?? [];
  if (diagnostics.length > 0)
    throw new Error(
      `Epsil diagnostics: ${diagnostics
        .map((d) => JSON.stringify(d))
        .join('; ')}\n--- source ---\n${PRE + body}`
    );
  return result.value?.toString() ?? 'undefined';
}

describe('lazy collection: one consumption runs the callback once per element', () => {
  // `Sum` folds the collection. It used to call `enumerationDeclined()` first,
  // which pulled (and discarded) a first element: 6 runs for 5 elements.
  test('Sum over a lazy Map: 5 elements, 5 runs', () => {
    expect(run(`let s = Sum(Map((x) => x + t1(), [1, 2, 3, 4, 5]))\n(s, n)`)) //
      .toBe('(20, 5)');
  });

  // Over a `Filter` the old probe cost TWO extra runs, not one: it asked
  // `isEmptyCollection` (which walks to the first match) and then pulled a
  // first element.
  test('Sum over a lazy Filter: 3 elements, 3 runs', () => {
    expect(run(`let s = Sum(Filter([1, 2, 3], (x) => b1()))\n(s, n)`)) //
      .toBe('(6, 3)');
  });

  // The shape every other `Filter` row here misses: a predicate that REJECTS
  // every element. Those rows all accept, so their fold walks something and
  // takes the `walked > 0` path out of `enumerationDeclinedAfterWalk`. With
  // nothing walked, the helper had to tell "declined" from "genuinely empty",
  // and asked `isEmptyCollection` — which for a filter enumerates the source
  // again looking for a match it will never find. That was a SECOND full pass:
  // 2N runs for N source elements, the very duplication B8 forbids. The
  // verdict now comes from `isEnumerableCollection`, which propagates
  // structurally from the source and never walks.
  //
  // Asserted across all four folds because each reaches the helper by its own
  // route (the plain fold, the reducer, and the two extremum paths).
  test.each([
    ['Sum', 'let s = Sum(Filter([1, 2, 3, 4, 5], (x) => no1()))', '(0, 5)'],
    [
      'Reduce',
      'let s = Reduce(Filter([1, 2, 3, 4, 5], (x) => no1()), (a, x) => a + x, 0)',
      '(0, 5)',
    ],
    ['Max', 'let s = Max(Filter([1, 2, 3, 4, 5], (x) => no1()))', '(NaN, 5)'],
    ['Min', 'let s = Min(Filter([1, 2, 3, 4, 5], (x) => no1()))', '(NaN, 5)'],
  ])(
    '%s over an ALL-REJECTING lazy Filter: 5 source elements, 5 runs',
    (_label, body, expected) => {
      expect(run(`${body}\n(s, n)`)).toBe(expected);
    }
  );

  // SEEDLESS `Reduce` asks the helper from its own call site — the seeded and
  // seedless folds are separate branches of the evaluate handler, and the
  // seedless one has no accumulator to count with, so it passes "did the fold
  // ever produce a value" (0 or 1) rather than a walk count. The rows above
  // all seed, so only this one covers that branch.
  //
  // An empty seedless fold has no value: `s` is `Nothing`, which is ERASED
  // from a tuple, so the program's value is the 1-tuple carrying the count
  // alone. `(5)` is therefore "no result, five predicate runs"; a regression
  // to the double walk would read `(10)`.
  test('seedless Reduce over an ALL-REJECTING lazy Filter: 5 runs', () => {
    expect(
      run(
        `let s = Reduce(Filter([1, 2, 3, 4, 5], (x) => no1()), (a, x) => a + x)\n(s, n)`
      )
    ).toBe('("Nothing", 5)');
  });

  test('Product over a lazy Map: 3 elements, 3 runs', () => {
    expect(run(`let s = Product(Map((x) => x + t1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('(24, 3)');
  });

  // `Length(Filter(...))` must run the predicate once per SOURCE element (6),
  // because the count is not known without testing every one. It used to run
  // it 7 times: `isEmptyCollection` walked to the first match before `count`
  // walked to the end.
  test('Length of a lazy Filter: 6 source elements, 6 runs', () => {
    expect(
      run(`let s = Length(Filter([1, 2, 3, 4, 5, 6], (x) => b1()))\n(s, n)`)
    ).toBe('(6, 6)');
  });

  test('Reduce over a lazy Map: 3 elements, 3 runs', () => {
    expect(
      run(
        `let s = Reduce(Map((x) => x + t1(), [1, 2, 3]), (a, x) => a + x, 0)\n(s, n)`
      )
    ).toBe('(9, 3)');
  });

  // `Max`/`Min` were the worst case at 2N+1: the shared absent-datum gate
  // flattened the collection once, the decline probe pulled one element, and
  // the extremum fold walked it again.
  test('Max over a lazy Map: 3 elements, 3 runs', () => {
    expect(run(`let s = Max(Map((x) => x + t1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('(4, 3)');
  });

  test('Min over a lazy Map: 3 elements, 3 runs', () => {
    expect(run(`let s = Min(Map((x) => x + t1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('(2, 3)');
  });

  test('for-in over a lazy Filter: 3 elements, 3 runs', () => {
    expect(
      run(
        `let acc = 0\nfor xx in Filter([1, 2, 3], (x) => b1()) { acc = acc + 1 }\n(acc, n)`
      )
    ).toBe('(3, 3)');
  });
});

describe('lazy collection: a consumer that needs fewer elements runs fewer', () => {
  // A short-circuiting consumer must STOP at the first decisive element.
  test('Any stops at the first true: 1 run', () => {
    expect(run(`let s = Any(Map((x) => b1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('("True", 1)');
  });

  // `All` has no early exit here — every element is true, so all 3 are tested.
  test('All tests every element until one fails: 3 runs', () => {
    expect(run(`let s = All(Map((x) => b1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('("True", 3)');
  });

  // Indexing materializes ONE element, not the prefix and not the whole
  // collection.
  test('indexing a lazy Map materializes one element: 1 run', () => {
    expect(run(`let s = Map((x) => x + t1(), [1, 2, 3])\nlet v = s[2]\n(v, n)`)) //
      .toBe('(3, 1)');
  });

  // `Length` of a `Map` is the source's length: known without running the
  // callback at all. Same for `Take`, which is lazy in its own right.
  test('Length of a lazy Map needs no element: 0 runs', () => {
    expect(run(`let s = Length(Map((x) => x + t1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('(3, 0)');
  });

  test('Take of a lazy Map is itself lazy: 0 runs', () => {
    expect(
      run(
        `let s = Take(Map((x) => x + t1(), [1, 2, 3, 4, 5]), 2)\n(Length(s), n)`
      )
    ).toBe('(2, 0)');
  });

  // Summing a TAKE runs the callback only for the elements taken.
  test('Sum of Take(2) over a 5-element lazy Map: 2 runs', () => {
    expect(
      run(`let s = Sum(Take(Map((x) => x + t1(), [1, 2, 3, 4, 5]), 2))\n(s, n)`)
    ).toBe('(5, 2)');
  });
});

describe('lazy collection: an EFFECTFUL callback is re-run per consumption', () => {
  //
  // DELIBERATE, and distinct from everything above. The guarantee is one run
  // per element per CONSUMPTION, not one run per element ever: a lazy
  // collection is a RECIPE, and consuming it again re-runs the recipe. Two
  // separate gates in the element memo
  // (`boxed-expression/collection-element-memo.ts`) keep it that way here, and
  // they are not the same gate:
  //
  // - Reading ONE element commits only a PARTIAL prefix, and partial entries
  //   are refused for an impure instance, because a later complete walk would
  //   re-draw and replace the prefix — two reads of the same element of the
  //   same instance would then disagree.
  // - The complete walk a `Sum` performs is committable for an impure
  //   instance in principle, but this instance is refused a step earlier: the
  //   dependency snapshot bails on the counter `n`, an unbound symbol it
  //   cannot key an invalidation stamp to, so no entry is ever written.
  //   (`CE_DEBUG_DEPS=1` prints `[deps] ineligible: unbound symbol 'n'`.)
  //
  // Pinned so a future memo change that started caching impure elements is a
  // visible decision rather than a silent one.
  //
  test('reading the same element twice runs the callback twice', () => {
    expect(
      run(
        `let s = Map((x) => x + t1(), [1, 2, 3])\nlet a = s[1]\nlet b = s[1]\n(a + b, n)`
      )
    ).toBe('(4, 2)');
  });

  test('summing the same lazy Map twice runs each element twice', () => {
    expect(
      run(
        `let s = Map((x) => x + t1(), [1, 2, 3])\nlet a = Sum(s)\nlet b = Sum(s)\n(a + b, n)`
      )
    ).toBe('(18, 6)');
  });
});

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
    expect(ce.box(['Max', 'Missing']).evaluate().toString()).toBe(
      '"Missing"'
    );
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

describe('an aggregate walks its lazy operand exactly once', () => {
  //
  // The statistics family used to enumerate the same operand two or three
  // times per evaluation: the absent-datum gate walked it, then the
  // symbolic-datum check walked it, then the exact/float data extraction
  // walked it again. `Mean(Map(f, xs))` ran `f` twice per element on top of the
  // gate's walk. The family now collects its data ONCE (`collectData`) and
  // shares that array across every path.
  //
  test('Mean over a lazy Map: 3 elements, 3 runs', () => {
    expect(run(`let s = Mean(Map((x) => x + t1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('(3, 3)');
  });

  test('Median over a lazy Map: 3 elements, 3 runs', () => {
    expect(run(`let s = Median(Map((x) => x + t1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('(3, 3)');
  });

  test('Variance over a lazy Map: 3 elements, 3 runs', () => {
    expect(run(`let s = Variance(Map((x) => x + t1(), [1, 2, 3]))\n(s, n)`)) //
      .toBe('(1, 3)');
  });

  // `Max`/`Min` over a lazy Filter were N+1: a check made before the fold
  // asked `isEmptyCollection` to decide the empty-input case, and
  // `Filter.isEmpty` enumerates its source up to the first match. The extremum
  // fold, which walks the data anyway, now decides that case from its own walk.
  test('Max over a lazy Filter: 3 elements, 3 runs', () => {
    expect(run(`let s = Max(Filter([1, 2, 3], (x) => b1()))\n(s, n)`)) //
      .toBe('(3, 3)');
  });

  test('Min over a lazy Filter: 3 elements, 3 runs', () => {
    expect(run(`let s = Min(Filter([1, 2, 3], (x) => b1()))\n(s, n)`)) //
      .toBe('(1, 3)');
  });

  // A `number`-typed element CAN be a NaN. The walk stops at the absent datum
  // it finds, and it is the only walk: three elements, three runs.
  test('an aggregate over number-typed elements still walks once', () => {
    expect(run(`let s = Max(Map((x) => x + t1(), [1, 2, NaN]))\n(s, n)`)) //
      .toBe('(NaN, 3)');
    expect(run(`let s = Mean(Map((x) => x + t1(), [1, 2, NaN]))\n(s, n)`)) //
      .toBe('(NaN, 3)');
  });
});

describe('Max and Min look for an absent datum on the walk that folds', () => {
  //
  // `Max`/`Min` used to walk every collection operand once to look for a
  // `Missing` or `NaN` element, and then walk it again to fold it. The first
  // walk was skipped when the element type is `real` (no absent element is
  // possible), and a lazy `Map` serves a second COMPLETE walk of one instance
  // from its element memo, so those two cases already ran the callback once
  // per element. The callbacks here return `number`, so the first walk was
  // NOT skipped, and the lazy `Map` is read through `Reverse`/`Take`/`Drop`,
  // whose walks do not leave a complete memo: these ran the callback twice
  // per element.
  //
  const NUMBER_CALLBACK = `function tn() scope -> number { n = n + 1
  1 }
`;

  test('Max over Reverse of a lazy Map: 3 elements, 3 runs', () => {
    expect(
      run(
        `${NUMBER_CALLBACK}let s = Max(Reverse(Map((x) => x + tn(), [1, 2, 3])))\n(s, n)`
      )
    ).toBe('(4, 3)');
  });

  test('Min over Take(2) of a lazy Map: 2 elements, 2 runs', () => {
    expect(
      run(
        `${NUMBER_CALLBACK}let s = Min(Take(Map((x) => x + tn(), [1, 2, 3, 4]), 2))\n(s, n)`
      )
    ).toBe('(2, 2)');
  });

  test('Max over Drop(2) of a lazy Map: 2 elements, 2 runs', () => {
    expect(
      run(
        `${NUMBER_CALLBACK}let s = Max(Drop(Map((x) => x + tn(), [1, 2, 3, 4]), 2))\n(s, n)`
      )
    ).toBe('(5, 2)');
  });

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

describe('Sort reads a lazy source larger than maxCollectionSize once', () => {
  // `Sort` and `Ordering` read a lazy source into a list before they compare
  // (`sortSource()`). Above `ce.maxCollectionSize` the source stayed lazy,
  // and the sort read each element at each comparison and once more for its
  // result: a body that is not pure ran twice per element, and the result was
  // not in order (CE-1409). The bound is lowered to 10 to keep the test fast.
  function setup() {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 10;
    let count = 0;
    ce.declare('Tick', {
      signature: '() -> integer',
      pure: false,
      evaluate: () => ce.number(++count),
    });
    const source = (n: number) => [
      'Map',
      ['Function', ['Tick'], 'k'],
      ['Range', 1, n],
    ];
    const value = (expr: unknown) => {
      count = 0;
      return [ce.box(expr as any).evaluate().json, count];
    };
    return { source, value };
  }

  test.each([10, 11])('Sort of %d elements: one run per element', (n) => {
    const { source, value } = setup();
    expect(value(['Sort', source(n)])).toEqual([
      ['List', ...Array.from({ length: n }, (_, i) => i + 1)],
      n,
    ]);
  });

  test('Sort with a key function, above the bound', () => {
    const { source, value } = setup();
    expect(
      value(['First', ['Sort', source(11), ['Function', ['Negate', 'x'], 'x']]])
    ).toEqual([11, 11]);
  });

  test('Ordering above the bound', () => {
    const { source, value } = setup();
    expect(value(['Ordering', source(11)])).toEqual([
      ['List', ...Array.from({ length: 11 }, (_, i) => i + 1)],
      11,
    ]);
  });

  // The whole source is read, so a failed element after the bound gives its
  // error, as in a shorter source. Before, the sort stayed unevaluated.
  test.each(['Sort', 'Ordering'])(
    '%s: a failed element after the bound gives its error',
    (head) => {
      const ce = new ComputeEngine();
      ce.maxCollectionSize = 10;
      ce.declare('h', {
        signature: '(number) -> number',
        evaluate: ([x]) => (x.is(11) ? ce.error('boom') : x),
      });
      expect(
        ce
          .box([head, ['Map', 'h', ['Range', 1, 11]]] as any)
          .evaluate()
          .toString()
      ).toBe('Error("boom")');
    }
  );

  // The read stops at the first failed element: the elements after it are
  // not computed.
  test.each(['Sort', 'Ordering'])(
    '%s: the read stops at a failed element',
    (head) => {
      const ce = new ComputeEngine();
      ce.maxCollectionSize = 10;
      let calls = 0;
      ce.declare('h', {
        signature: '(number) -> number',
        evaluate: ([x]) => {
          calls += 1;
          return x.is(2) ? ce.error('boom') : x;
        },
      });
      expect(
        ce
          .box([head, ['Map', 'h', ['Range', 1, 1000]]] as any)
          .evaluate()
          .toString()
      ).toBe('Error("boom")');
      expect(calls).toBe(2);
    }
  );
});

//
// A `Slice` over a `Filter` whose predicate changes a variable (CE-2936).
// The bounds of the slice read the count of its source, and its walk read
// each element by position. Each read walked the `Filter` again:
// `slice(filter(1..5, keep), 2, 3)` called `keep` 30 times.
//

/**
 * Run `body` in a block that defines a counter `calls` and a predicate
 * `keep(j)` that bumps it and returns `predicate`, and return the value of
 * the block as a string.
 */
function runWithKeep(body: string, predicate: string): string {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(
    ce,
    `do { let calls = 0; function keep(j) scope { calls = calls + 1; ${predicate} }; ${body} }`
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.toString();
}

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
  test.each<[string, string, string]>([
    // The witness of the issue. The walk stops after the last element of the
    // window.
    ['slice(filter(1..5, keep), 2, 3)', 'j > 0', '([2,3], 3)'],
    ['slice(filter(1..5, keep), 2..3)', 'j > 0', '([2,3], 3)'],
    ['slice(filter(1..5, keep), 2, 3)', 'j > 1', '([3,4], 4)'],
    // A negative bound needs the count: the source is listed by one walk.
    ['slice(filter(1..5, keep), -2, -1)', 'j > 1', '([4,5], 5)'],
    ['slice(filter(1..5, keep), 2, -1)', 'j > 1', '([3,4,5], 5)'],
    // Bounds outside the source, and an empty window.
    ['slice(filter(1..5, keep), 9, 12)', 'j > 0', '([], 5)'],
    ['slice(filter(1..5, keep), 0, 0)', 'j > 0', '([], 0)'],
    ['slice(filter(1..5, keep), 3, 1)', 'j > 0', '([], 0)'],
    // A slice over a view, a view over a slice, and a `Map` over the `Filter`.
    ['slice(take(filter(1..5, keep), 4), 2, 3)', 'j > 1', '([3,4], 4)'],
    ['reverse(slice(filter(1..5, keep), 2, 4))', 'j > 1', '([5,4,3], 5)'],
    ['slice(map((x) => 2x, filter(1..5, keep)), 1, 2)', 'j > 1', '([4,6], 3)'],
    // A consumer of the slice.
    ['sum(slice(filter(1..5, keep), 2, 3))', 'j > 0', '(5, 3)'],
    // A source of more than `maxCollectionSize` elements: a window that does
    // not need the count is read by one walk that stops after it.
    ['slice(filter(1..20000, keep), 2, 3)', 'j > 0', '([2,3], 3)'],
    ['sum(slice(filter(1..20000, keep), 2, 3))', 'j > 0', '(5, 3)'],
  ])('let v = %s with keep(j) = %s', (view, predicate, expected) => {
    expect(runWithKeep(`let v = ${view}; (v, calls)`, predicate)).toBe(
      expected
    );
  });

  // A negative bound over a source too long to list: the source is read by
  // position, more than once, but the value is the same.
  test('slice(filter(1..20000, keep), -2, -1)', () => {
    expect(
      runWithKeep('let v = slice(filter(1..20000, keep), -2, -1); v', 'j > 0')
    ).toBe('[19999,20000]');
  });

  // A `Map` callback with an effect runs for each element up to the end of
  // the window, as under `Take`, and the values are those of that walk.
  test('slice(map(f, filter(1..5, keep)), 2, 3) with an effect in f', () => {
    expect(
      runWithKeep(
        'let n = 0; function f(x) scope { n = n + 1; n }; let v = slice(map(f, filter(1..5, keep)), 2, 3); (v, calls, n)',
        'j > 0'
      )
    ).toBe('([2,3], 3, 3)');
  });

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
    expect(ce.box(['Sum', view] as any).evaluate().toString()).toBe(
      sumWithoutGiveUp
    );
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
