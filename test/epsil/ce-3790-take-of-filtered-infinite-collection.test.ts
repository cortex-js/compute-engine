import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3790: the first `n` elements of a filtered infinite collection
// (`take([p for p in 1..oo if isPrime(p)], 3)`) have a count: a walk of the
// source finds them. Without it, a comparison with a list, `Count` and
// `Last` stayed unevaluated, and `isTrue(t == [2, 3, 5])` was `false`.
//

function printed(source: string): string[] {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(ce, source);
  return lines;
}

const ce = new ComputeEngine();
const evaluate = (json: unknown): string =>
  ce
    .box(json as any)
    .evaluate()
    .toString();
// The MathJSON of the value: a symbol is its name (`True`).
const verdict = (json: unknown): unknown => ce.box(json as any).evaluate().json;

const PRIMES = ['Filter', ['Range', 1, 'PositiveInfinity'], 'IsPrime'];

describe('CE-3790: TAKE OF A FILTERED INFINITE COLLECTION', () => {
  test('the witness', () => {
    expect(
      printed(`let t = take([p for p in 1..oo if isPrime(p)], 3)
print(t, isTrue(t == [2, 3, 5]))
print(isTrue(take(map(k => k^2, 1..oo), 3) == [1, 4, 9]))
print(isTrue(listFrom(t) == [2, 3, 5]))`)
    ).toEqual(['[2,3,5] true', 'true', 'true']);
  });

  test('the count, the emptiness and the reads from the end', () => {
    const t = ce.box(['Take', PRIMES, 3]);
    expect(t.count).toBe(3);
    expect(t.isEmptyCollection).toBe(false);
    expect(evaluate(['Count', ['Take', PRIMES, 3]])).toBe('3');
    expect(evaluate(['Last', ['Take', PRIMES, 3]])).toBe('5');
    expect(evaluate(['Take', PRIMES, 0])).toBe('[]');
    expect(ce.box(['Take', PRIMES, 0]).count).toBe(0);
  });

  test('comparisons', () => {
    const t = ['Take', PRIMES, 3];
    expect(verdict(['Equal', t, ['List', 2, 3, 5]])).toBe('True');
    expect(verdict(['Equal', t, ['List', 2, 3, 7]])).toBe('False');
    expect(verdict(['Equal', t, ['List', 2, 3]])).toBe('False');
    expect(verdict(['NotEqual', t, ['List', 2, 3, 5]])).toBe('False');
  });

  test('a finite source with fewer elements than the bound', () => {
    // `Filter` over a list has a count, so the walk is not needed: the
    // count is the smaller of the two.
    const few = ['Take', ['Filter', ['List', 1, 4, 6, 7], 'IsPrime'], 5];
    expect(ce.box(few).count).toBe(1);
    expect(verdict(['Equal', few, ['List', 7]])).toBe('True');
  });

  test('a filter that rejects every element stays unevaluated', () => {
    // The walk gives up at the iteration limit: the count is not known.
    const none = [
      'Take',
      [
        'Filter',
        ['Range', 1, 'PositiveInfinity'],
        ['Function', ['Less', 'x', 0], 'x'],
      ],
      3,
    ];
    expect(ce.box(none).count).toBeUndefined();
    expect(ce.box(['Count', none]).evaluate().operator).toBe('Count');
    expect(ce.box(['Equal', none, ['List', 2, 3, 5]]).evaluate().operator).toBe(
      'Equal'
    );
  });
});
