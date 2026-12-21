import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3847: an Epsil program removes the iteration limit of its engine. The
// display preview of a comprehension reads its emptiness, and for a
// comprehension whose second clause reads the first index, that is a count
// walk of every element. Over an infinite first clause the walk did not end.
// The listing of the value of a program read the same count, and the
// finiteness of the comprehension, with no bound either. These walks are now
// bounded at `maxCollectionSize` iterations when the comprehension is not
// known to be finite.
//

const F = [
  'First',
  [
    'Filter',
    ['Range', 1, 'PositiveInfinity'],
    ['Function', ['Greater', 'k', ['Add', 'p', 2000]], 'k'],
  ],
];

function engineAfterEpsil(): ComputeEngine {
  const ce = new ComputeEngine();
  executeEpsil(ce, '1');
  return ce;
}

describe('CE-3847: PREVIEW OF A DEPENDENT COMPREHENSION', () => {
  test('the witness', () => {
    const ce = engineAfterEpsil();
    expect(ce.iterationLimit).toBe(Number.POSITIVE_INFINITY);
    const expr = ce.box([
      'Comprehension',
      ['Add', 'p', 'q'],
      ['Element', 'p', ['Range', 1, 'PositiveInfinity']],
      ['Element', 'q', ['Range', 1, F]],
    ]);
    // The bound stops the count walk: the preview is the comprehension as
    // written.
    expect(expr.toString()).toBe(
      'Comprehension(p + q, Element(p, Range(1, +oo)), Element(q, Range(1, First(Filter(Range(1, +oo), (k) => p + 2000 < k)))))'
    );
    expect(ce.iterationLimit).toBe(Number.POSITIVE_INFINITY);
  });

  test('a finite dependent comprehension shows its elements', () => {
    const ce = engineAfterEpsil();
    const small = ce.box([
      'Comprehension',
      ['Add', 'p', 'q'],
      ['Element', 'p', ['Range', 1, 3]],
      ['Element', 'q', ['Range', 1, 'p']],
    ]);
    expect(small.toString()).toBe('[2,3,4,4,5,6]');
    // Finite, but its finiteness is not known from its form, and it has
    // more elements than the default iteration limit. `q` takes the values
    // `1..p + 2001`.
    const large = ce.box([
      'Comprehension',
      ['Add', 'p', 'q'],
      ['Element', 'p', ['Range', 1, 3]],
      ['Element', 'q', ['Range', 1, F]],
    ]);
    expect(large.toString()).toBe('[2,3,4,5,6,...,2003,2004,2005,2006,2007]');
    expect(large.count).toBe(2002 + 2003 + 2004);
    expect(ce.box(['Length', large]).evaluate().toString()).toBe('6009');
  });

  test('the value of a program prints', () => {
    const ce = new ComputeEngine();
    const text = (source: string): string =>
      executeEpsil(ce, source).value.toString();
    expect(
      text(
        'let c = [p + q for p in 1..oo, q in 1..first(filter(1..oo, k => k > p + 2000))]\nc'
      )
    ).toBe(
      'Comprehension(p + q, Element(p, 1..oo), Element(q, 1..First(Filter(1..oo, (k) => p + 2000 < k))))'
    );
    expect(text('[p + q for p in 1..oo, q in 1..p]')).toBe(
      'Comprehension(p + q, Element(p, 1..oo), Element(q, 1..p))'
    );
    expect(text('[j for i in 1..3, j in i..oo]')).toBe(
      'Comprehension(j, Element(i, 1..3), Element(j, i..oo))'
    );
    // A finite comprehension whose finiteness is known only from a walk is
    // listed, with all its elements.
    const divisors = executeEpsil(
      ce,
      '[d for n in 1..400, d in divisors(n)]'
    ).value;
    expect(divisors.operator).toBe('List');
    expect(divisors.nops).toBe(2468);
  });

  test('a large finite comprehension: no bound outside a preview', () => {
    const ce = new ComputeEngine();
    // 15518 elements, more than `maxCollectionSize`: the finiteness is known
    // only from a walk, which has no bound outside a preview.
    expect(
      executeEpsil(
        ce,
        'sum([d for n in 1..2000, d in divisors(n)])'
      ).value.toString()
    ).toBe('3291011');
    // The form shows that it is finite, but its 4.5 million elements are too
    // many for a preview: it prints as written.
    expect(
      executeEpsil(ce, '[i + j for i in 1..3000, j in 1..i]').value.toString()
    ).toBe('Comprehension(i + j, Element(i, 1..3000), Element(j, 1..i))');
  });

  test('on an engine with the default iteration limit, the count is not known', () => {
    const ce = new ComputeEngine();
    // The inner domain is not a collection (`x` has no value), so it gives
    // no element for each `p`: an element with no later element counts as
    // an iteration of the count walk, so that the walk stops at the limit.
    const expr = ce.box([
      'Comprehension',
      'q',
      ['Element', 'p', ['Range', 1, 'PositiveInfinity']],
      ['Element', 'q', ['Range', 1, ['Subtract', 'p', 'x']]],
    ]);
    expect(expr.count).toBeUndefined();
  });
});
