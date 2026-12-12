import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { isTimeoutCancellation } from '../../../src/common/interruptible';

/**
 * `ce.withAllocationLimit({ elements, label }, fn)`: the public span that
 * limits the elements of the collections an evaluation makes (CE-2752). The
 * `allocationLimit` of `executeEpsil()` bounds a run, but not the later call
 * of a function that the run defined; the span bounds that call.
 */
describe('withAllocationLimit', () => {
  // 22 doublings of a lazy join: 4,194,304 elements.
  const DOUBLING = 'let xs = [1]; for i in 1..22 { xs = join(xs, xs) }';

  function cancellation(fn: () => unknown): any {
    try {
      fn();
    } catch (e) {
      return e;
    }
    return undefined;
  }

  /** The function `check` that a run defines and returns, as a host such as
   * a custom answer check gets it. */
  function definedCheck(ce: ComputeEngine, body: string) {
    const r = executeEpsil(ce, `function check(d) { ${body} }; check`, {
      mode: 'interpret',
      allocationLimit: 1_000_000,
    });
    return r.value;
  }

  test('the call of a function that a run defines is limited', () => {
    const ce = new ComputeEngine();
    const check = definedCheck(ce, `${DOUBLING}; length(xs)`);
    const apply = () => ce.function('Apply', [check, ce.number(3)]).evaluate();

    // With no span, nothing limits the call.
    expect(apply().re).toBe(4_194_304);

    const e = cancellation(() =>
      ce.withAllocationLimit({ elements: 1_000_000, label: 'check' }, apply)
    );
    expect(e?.name).toBe('CancellationError');
    expect(e.cause).toBe('allocation-limit');
    expect(e.attribution).toBe('check');
    expect(e.spans).toEqual(['check']);
    expect(isTimeoutCancellation(e)).toBe(true);

    // A limit above what the call makes returns its value.
    expect(ce.withAllocationLimit({ elements: 10_000_000 }, apply).re).toBe(
      4_194_304
    );
  });

  test('a loop that copies its elements stops before its end', () => {
    const ce = new ComputeEngine();
    // 40 doublings that each copy the elements: without the limit this
    // would not end.
    const check = definedCheck(
      ce,
      'let xs = [1]; for i in 1..40 { xs = sort(join(xs, xs)) }; length(xs)'
    );
    const e = cancellation(() =>
      ce.withAllocationLimit({ elements: 1_000_000 }, () =>
        ce.function('Apply', [check, ce.number(3)]).evaluate()
      )
    );
    expect(e?.cause).toBe('allocation-limit');
    expect(e.attribution).toBeUndefined();
  });

  test('a collection made as the last act of the span is refused', () => {
    const ce = new ComputeEngine();
    const e = cancellation(() =>
      ce.withAllocationLimit({ elements: 5 }, () =>
        ce.function('List', [1, 2, 3, 4, 5, 6, 7])
      )
    );
    expect(e?.cause).toBe('allocation-limit');
    expect(
      ce.withAllocationLimit({ elements: 7 }, () =>
        ce.function('List', [1, 2, 3, 4, 5, 6, 7])
      ).nops
    ).toBe(7);
  });

  test('a value returned after a caught error is refused', () => {
    const ce = new ComputeEngine();
    const e = cancellation(() =>
      ce.withAllocationLimit({ elements: 5 }, () => {
        try {
          ce.function('List', [1, 2, 3, 4, 5, 6, 7]).evaluate();
          ce.parse('1+1').evaluate();
        } catch {
          // The host swallows the error
        }
        return 0;
      })
    );
    expect(e?.cause).toBe('allocation-limit');
  });

  test('a nested span cannot raise the limit of an enclosing span', () => {
    const ce = new ComputeEngine();
    const e = cancellation(() =>
      ce.withAllocationLimit({ elements: 5, label: 'outer' }, () =>
        ce.withAllocationLimit({ elements: 100, label: 'inner' }, () =>
          ce.function('List', [1, 2, 3, 4, 5, 6, 7])
        )
      )
    );
    expect(e?.cause).toBe('allocation-limit');
    expect(e.attribution).toBe('outer');
    expect(e.spans).toEqual(['outer', 'inner']);

    // When one collection spends both limits, the outermost span owns the
    // error, as for a step budget.
    const both = cancellation(() =>
      ce.withAllocationLimit({ elements: 5, label: 'outer' }, () =>
        ce.withAllocationLimit({ elements: 3, label: 'inner' }, () =>
          ce.function('List', [1, 2, 3, 4, 5, 6, 7])
        )
      )
    );
    expect(both?.attribution).toBe('outer');
  });

  test('a limit that is not a non-negative safe integer throws', () => {
    const ce = new ComputeEngine();
    for (const elements of [-1, 1.5, NaN, Infinity, 2 ** 53])
      expect(() => ce.withAllocationLimit({ elements }, () => 1)).toThrow(
        /withAllocationLimit: `elements` must be a non-negative integer/
      );
  });

  test('outside the span, nothing is limited', () => {
    const ce = new ComputeEngine();
    ce.withAllocationLimit({ elements: 1_000_000 }, () => 1);
    expect(ce._allocationFrame).toBeUndefined();
    expect(ce.function('List', [1, 2, 3, 4, 5, 6, 7]).evaluate().nops).toBe(7);
  });
});
