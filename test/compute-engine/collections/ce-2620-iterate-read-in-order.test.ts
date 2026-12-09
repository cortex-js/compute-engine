/**
 * CE-2620. The element `k` of `Iterate(f, x0)`, read by position, applied
 * `f` `k` times from `x0`. `Take` reads an infinite source by position, so
 * reading the `n` elements of `Take(Iterate(f, x0), n)` applied `f` about
 * n²/2 times: 2000 elements took 1.3 s, where a walk of the first 2000
 * elements of the `Iterate` took 20 ms. `Drop`, `Rest` and `Slice` read
 * their source in the same way.
 *
 * A read by position of a pure instance keeps its element in the element
 * memo, and the read of the element `k` now starts from the element `k - 1`
 * when the memo holds it (`iterateAtSteps()`, `library/collections.ts`).
 *
 * `Step` counts the applications of the function. A host operator is kept
 * in the memo only when it states its purity.
 */
import { ComputeEngine } from '../../../src/compute-engine';

function engine() {
  const ce = new ComputeEngine();
  const counter = { calls: 0 };
  ce.declare('Step', {
    pure: true,
    signature: '(integer) -> integer',
    evaluate: (ops) => {
      counter.calls += 1;
      return ce.number(ops[0].re + 1);
    },
  });
  return { ce, counter };
}

const iterate = ['Iterate', 'Step', 0];

/** The first `n` elements of the walk of `expr`, as numbers. */
function firstElements(ce: ComputeEngine, expr: unknown, n: number) {
  const read: number[] = [];
  for (const x of ce.box(expr as never).each()) {
    read.push(x.re);
    if (read.length === n) break;
  }
  return read;
}

describe('CE-2620: A READ IN ORDER OF AN ITERATE APPLIES F ONCE PER ELEMENT', () => {
  test('the elements of Take(Iterate(f, x0), n)', () => {
    const { ce, counter } = engine();
    const elements = [...ce.box(['Take', iterate, 100]).each()];
    expect(elements.map((x) => x.re)).toEqual(
      Array.from({ length: 100 }, (_, i) => i + 1)
    );
    expect(counter.calls).toBe(100);
  });

  test('Sum of Take(Iterate(f, x0), n)', () => {
    const { ce, counter } = engine();
    expect(ce.box(['Sum', ['Take', iterate, 100]]).evaluate().json).toBe(5050);
    expect(counter.calls).toBeLessThanOrEqual(200);
  });

  test('Take of a Take of an Iterate', () => {
    const { ce, counter } = engine();
    const elements = [...ce.box(['Take', ['Take', iterate, 300], 100]).each()];
    expect(elements.map((x) => x.re).slice(-2)).toEqual([99, 100]);
    expect(counter.calls).toBe(100);
  });

  test('Drop, Rest and Slice of an Iterate', () => {
    const { ce, counter } = engine();
    const dropped = firstElements(ce, ['Drop', iterate, 10], 100);
    expect([dropped[0], dropped[99]]).toEqual([11, 110]);
    expect(counter.calls).toBeLessThanOrEqual(120);

    counter.calls = 0;
    const rest = firstElements(ce, ['Rest', iterate], 100);
    expect([rest[0], rest[99]]).toEqual([2, 101]);
    expect(counter.calls).toBeLessThanOrEqual(110);

    counter.calls = 0;
    const sliced = [...ce.box(['Slice', iterate, 5, 104]).each()];
    expect(sliced.map((x) => x.re).slice(0, 2)).toEqual([5, 6]);
    expect(sliced.length).toBe(100);
    expect(counter.calls).toBeLessThanOrEqual(110);
  });

  test('a write to a symbol that the function reads changes the elements', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'integer');
    ce.assign('a', 1);
    const take = ce.box([
      'Take',
      ['Iterate', ['Function', ['Add', 'x', 'a'], 'x'], 0],
      4,
    ]);
    expect([...take.each()].map((x) => x.re)).toEqual([1, 2, 3, 4]);
    ce.assign('a', 2);
    expect([...take.each()].map((x) => x.re)).toEqual([2, 4, 6, 8]);
  });

  test('a host function that does not state its purity', () => {
    const ce = new ComputeEngine();
    ce.declare('Next', {
      signature: '(integer) -> integer',
      evaluate: (ops) => ce.number(ops[0].re * 2),
    });
    const take = ce.box(['Take', ['Iterate', 'Next', 1], 5]);
    expect([...take.each()].map((x) => x.re)).toEqual([2, 4, 8, 16, 32]);
  });
});
