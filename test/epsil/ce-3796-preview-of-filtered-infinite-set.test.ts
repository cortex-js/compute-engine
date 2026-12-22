import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';
import { epsilValueText } from '../../src/cli/format';

//
// CE-3796: an Epsil program removes the iteration limit of its engine, and
// the display preview of a lazy collection (its first elements) walked
// `filter(positiveIntegers, x => x < 5)` for a fifth element that does not
// exist: the printing of the value did not end. A bounded materialization of
// a collection that is not provably finite now runs with the default
// iteration limit, and the preview is the view as written when that bound
// stops the walk.
//

function printed(ce: ComputeEngine, source: string): string[] {
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(ce, source);
  return lines;
}

const FILTERED = [
  'Filter',
  'PositiveIntegers',
  ['Function', ['Less', 'x', 5], 'x'],
];

describe('CE-3796: PREVIEW OF A FILTERED INFINITE SET', () => {
  test('the witness', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `let s = filter(positiveIntegers, x => x < 5)
s`
    );
    expect(epsilValueText(value)).toBe(
      'Filter(positiveIntegers, (x) => x < 5)'
    );
    expect(value.toString()).toBe('Filter("PositiveIntegers", (x) => x < 5)');
  });

  test('a print and a membership', () => {
    const ce = new ComputeEngine();
    expect(
      printed(
        ce,
        `let s = filter(positiveIntegers, x => x < 5)
print(s)
print(3 in s, 7 in s)
print(filter(1..oo, x => x < 0))`
      )
    ).toEqual([
      'Filter(PositiveIntegers, (x) => x < 5)',
      'true false',
      'Filter(1..oo, (x) => x < 0)',
    ]);
  });

  test('a filter with enough elements shows its first elements', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'filter(positiveIntegers, x => x < 7)');
    expect(value.toString()).toBe('Set(1, 2, 3, 4, 5, ...)');
  });

  test('the engine has no iteration limit after the preview', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'filter(1..oo, x => x > 2000)');
    // The bound of the preview stops the walk before the first element.
    expect(value.toString()).toBe('Filter(1..oo, (x) => 2000 < x)');
    expect(ce.iterationLimit).toBe(Number.POSITIVE_INFINITY);
    // A read of the same view after the preview walks past the bound.
    expect(ce.box(['First', value]).evaluate().toString()).toBe('2001');
    expect(value.isEmptyCollection).toBe(false);
  });

  test('a finite view over a filter of an infinite source', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, '1');
    expect(ce.iterationLimit).toBe(Number.POSITIVE_INFINITY);
    // A view that is known to be finite is not bounded (CE-3853): its walk
    // rejects 2000 elements before the first one it keeps. A finite view that
    // asks for more elements than exist (`Take(Filter(…, x ↦ x < 5), 6)`)
    // does not end, as its full read does not.
    const above2000 = ['Function', ['Greater', 'x', 2000], 'x'];
    expect(
      ce
        .box([
          'Take',
          ['Filter', ['Range', 1, 'PositiveInfinity'], above2000],
          3,
        ])
        .toString()
    ).toBe('[2001,2002,2003]');
    // The walk of a filter of a finite source ends, and is not bounded: it
    // rejects 4000 elements before the first one it keeps.
    expect(
      ce
        .box([
          'Filter',
          ['Range', 1, 5000],
          ['Function', ['Greater', 'x', 4000], 'x'],
        ])
        .toString()
    ).toBe('[4001,4002,4003,4004,4005,...,4996,4997,4998,4999,5000]');
  });

  test('the preview on the asynchronous route', async () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'filter(positiveIntegers, x => x < 5)');
    const preview = await value.evaluateAsync({ materialization: [5, 5] });
    expect(preview.toString()).toBe('Filter("PositiveIntegers", (x) => x < 5)');
    const longer = await executeEpsil(
      ce,
      'filter(positiveIntegers, x => x < 7)'
    ).value.evaluateAsync({ materialization: [5, 5] });
    expect(longer.toString()).toBe('Set(1, 2, 3, 4, 5, ...)');
    expect(ce.iterationLimit).toBe(Number.POSITIVE_INFINITY);
  });

  test('materialization: true of a collection that is not finite', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, '1');
    expect(
      ce.box(FILTERED).evaluate({ materialization: true }).toString()
    ).toBe('Filter("PositiveIntegers", (x) => x < 5)');
  });

  test('the bound applies to the walk only, not to the elements', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, '1');
    // The default maximum of `FixedPoint` is the iteration limit, and the
    // fixed point of each element is reached after more than 1024 steps.
    const m = ce.box([
      'Map',
      [
        'Function',
        [
          'FixedPoint',
          ['Function', ['Max', ['Subtract', 'y', 1], 0], 'y'],
          ['Add', 'n', 1500],
        ],
        'n',
      ],
      ['Range', 1, 'PositiveInfinity'],
    ]);
    expect(m.toString()).toBe('[0,0,0,0,0,...]');
  });

  test('a walk in a callback is not bounded by the preview', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, '1');
    // Each element walks 2001 + n rejected elements of a finite filter.
    const m = ce.box([
      'Map',
      [
        'Function',
        [
          'First',
          [
            'Filter',
            ['Range', 1, 5000],
            ['Function', ['Greater', 'k', ['Add', 'n', 2000]], 'k'],
          ],
        ],
        'n',
      ],
      ['Range', 1, 'PositiveInfinity'],
    ]);
    expect(m.toString()).toBe('[2002,2003,2004,2005,2006,...]');
  });

  test('a finite walk in an element is not bounded by the preview', () => {
    const ce = new ComputeEngine();
    // Each element walks a filter that rejects 2499 elements in a row, and
    // a dedup that drops 2997 duplicates in a row.
    executeEpsil(ce, '1');
    expect(
      ce
        .box([
          'Map',
          [
            'Function',
            [
              'Sum',
              [
                'Filter',
                ['Range', 1, 3000],
                ['Function', ['Equal', ['Mod', 'k', 2500], 0], 'k'],
              ],
            ],
            'x',
          ],
          ['Range', 1, 'PositiveInfinity'],
        ])
        .toString()
    ).toBe('[2500,2500,2500,2500,2500,...]');
    expect(
      executeEpsil(
        ce,
        `let m = map(x => max(dedup(map(j => min(j, 3), 1..3000))), 1..oo)
m`
      ).value.toString()
    ).toBe('[3,3,3,3,3,...]');
  });

  test('a comprehension with a guard, as a filter', () => {
    const ce = new ComputeEngine();
    const value = (src: string) => executeEpsil(ce, src).value.toString();
    expect(value('let s = [p for p in positiveIntegers if p < 5]\ns')).toBe(
      'Comprehension(p, Element(p, "PositiveIntegers", p < 5))'
    );
    expect(value('[p for p in 1..oo if p < 7]')).toBe('[1,2,3,4,5,...]');
    // The bound counts the rejections in a row, as for a filter: 299 between
    // two kept elements.
    expect(value('[n for n in 1..oo if floor(n/300) == n/300]')).toBe(
      '[300,600,900,1200,1500,...]'
    );
    // The domain is a filter that keeps no element: its emptiness, read by
    // the preview, is bounded too.
    expect(
      ce
        .box([
          'Comprehension',
          'p',
          [
            'Element',
            'p',
            [
              'Filter',
              ['Range', 1, 'PositiveInfinity'],
              ['Function', ['Less', 'x', 0], 'x'],
            ],
          ],
        ])
        .toString()
    ).toBe('Comprehension(p, Element(p, Filter(Range(1, +oo), (x) => x < 0)))');
    // The guard walks an infinite filter with more rejections than the
    // bound: it is not bounded by the preview.
    expect(
      value('[n for n in 1..oo if first(filter(1..oo, k => k > n + 2000)) > 0]')
    ).toBe('[1,2,3,4,5,...]');
  });

  test('a count after the preview is the count with no bound', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, '1');
    // The count facet walks 5000 kept elements, more than the bound.
    const f = ce.box([
      'Filter',
      ['Take', ['Range', 1, 'PositiveInfinity'], 5000],
      ['Function', ['Greater', 'x', 0], 'x'],
    ]);
    expect(f.toString()).toBe('[1,2,3,4,5,...,4996,4997,4998,4999,5000]');
    expect(f.count).toBe(5000);
  });

  // CE-3998: the walk that stops at the limit does not show that a fifth
  // element exists, so there is no `...`, with and without an iteration limit.
  test.each([
    ['a default engine', false],
    ['an engine that ran an Epsil program', true],
  ])('a walk that stops at its limit shows no `...`: %s', async (_, epsil) => {
    const ce = new ComputeEngine();
    if (epsil) executeEpsil(ce, '1');
    const witness = ce.box([
      'Filter',
      ['Range', 1, 'PositiveInfinity'],
      ['Function', ['Less', 'x', 5], 'x'],
    ]);
    const written = 'Filter(Range(1, +oo), (x) => x < 5)';
    expect(witness.toString()).toBe(written);
    expect(witness.evaluate().toString()).toBe(written);
    expect(witness.N().toString()).toBe(written);
    const materialization = [5, 5] as const;
    expect(witness.evaluate({ materialization }).toString()).toBe(written);
    expect((await witness.evaluateAsync({ materialization })).toString()).toBe(
      written
    );
    expect(ce.box(FILTERED).toString()).toBe(
      'Filter("PositiveIntegers", (x) => x < 5)'
    );
    // A walk that finds a sixth element shows the continuation.
    expect(
      ce
        .box([
          'Filter',
          ['Range', 1, 'PositiveInfinity'],
          ['Function', ['Less', 'x', 7], 'x'],
        ])
        .toString()
    ).toBe('[1,2,3,4,5,...]');
  });

  test('a print on an engine with an iteration limit', () => {
    const ce = new ComputeEngine();
    ce.iterationLimit = 1024;
    expect(printed(ce, 'print(filter(1..oo, x => x < 5))')).toEqual([
      'Filter(1..oo, (x) => x < 5)',
    ]);
  });
});
