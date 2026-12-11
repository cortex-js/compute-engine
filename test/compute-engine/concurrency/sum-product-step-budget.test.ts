import { ComputeEngine } from '../../../src/compute-engine';
import {
  CancellationError,
  chargeSteps,
  type DeadlineFrame,
} from '../../../src/common/interruptible';

/**
 * A step budget (`ce.withStepBudget`) stops a long exact `Sum` or `Product`.
 * Each term of the fold is one step, and a term whose cost grows with the
 * running value (a rational of thousands of digits, a `Multiply` of
 * thousands of factors) counts more steps.
 */
describe('step budget of Sum and Product', () => {
  function stepsOf(
    latex: string,
    steps = 100_000_000
  ): { steps: number; value?: string; cause?: unknown } {
    const ce = new ComputeEngine();
    let left: number | undefined;
    try {
      const value = ce.withStepBudget({ steps }, () => {
        try {
          return ce.parse(latex).evaluate();
        } finally {
          left = ce.stepsLeft;
        }
      });
      return { steps: steps - left!, value: value.toString() };
    } catch (e) {
      return { steps: steps - left!, cause: (e as CancellationError).cause };
    }
  }

  test('each term of an exact sum is at least one step', () => {
    const { steps, value } = stepsOf('\\sum_{k=1}^{500} \\sin(k)');
    expect(value).toMatch(/^sin\(1\) \+ sin\(2\)/);
    expect(steps).toBeGreaterThanOrEqual(500);
  });

  test('each term of an exact product is at least one step', () => {
    const { steps, value } = stepsOf('\\prod_{k=1}^{200} \\frac{k+1}{k+2}');
    expect(value).toBe('1/101');
    expect(steps).toBeGreaterThanOrEqual(200);
  });

  test('each element of a sum over a list is at least one step', () => {
    const ce = new ComputeEngine();
    const sum = ce.box([
      'Sum',
      ['List', ...Array.from({ length: 300 }, (_, i) => ['Sin', i + 1])],
    ]);
    let left: number | undefined;
    const value = ce.withStepBudget({ steps: 1_000_000 }, () => {
      try {
        return sum.evaluate();
      } finally {
        left = ce.stepsLeft;
      }
    });
    expect(value.operator).toBe('Add');
    expect(1_000_000 - left!).toBeGreaterThanOrEqual(300);
  });

  test('a budget of 20,000 steps stops an exact sum of 10^5 terms that do not combine', () => {
    expect(stepsOf('\\sum_{k=1}^{100000} \\sin(k)', 20_000).cause).toBe(
      'step-budget'
    );
  });

  test('a budget of 20,000 steps stops an exact product of 10^4 rationals', () => {
    expect(
      stepsOf('\\prod_{k=1}^{10000} (1+\\frac{1}{k^2})', 20_000).cause
    ).toBe('step-budget');
  });

  test('a budget of 20,000 steps stops an exact product of 10^4 factors that do not combine', () => {
    expect(stepsOf('\\prod_{k=1}^{10000} \\sin(k)', 20_000).cause).toBe(
      'step-budget'
    );
  });

  test('a budget of 20,000 steps stops an exact sum of 10^4 rationals', () => {
    expect(stepsOf('\\sum_{k=1}^{10000} \\frac{1}{k}', 20_000).cause).toBe(
      'step-budget'
    );
  });

  test('the steps of a term grow with the size of a running rational', () => {
    // The running product has a numerator and a denominator of thousands of
    // bits, so a term counts more than one step.
    const { steps } = stepsOf('\\prod_{k=1}^{300} (1+\\frac{1}{k^2})');
    expect(steps).toBeGreaterThan(2 * 300);
  });

  test('a running integer counts fewer steps than a running fraction of the same size', () => {
    // An integer needs no reduction by a greatest common divisor.
    const integer = stepsOf('\\sum_{k=1}^{300} k!').steps;
    const fraction = stepsOf('\\sum_{k=1}^{300} \\frac{1}{k!}').steps;
    expect(integer).toBeLessThan(fraction);
  });

  test('the count is the same on two engines', () => {
    const latex = '\\prod_{k=1}^{150} (1+\\frac{1}{k^2})';
    expect(stepsOf(latex).steps).toBe(stepsOf(latex).steps);
  });
});

describe('chargeSteps', () => {
  function frame(...lefts: number[]): DeadlineFrame {
    return {
      at: Number.POSITIVE_INFINITY,
      spans: ['outer', 'inner'],
      budgets: lefts.map((left, i) => ({
        left,
        owner: i === 0 ? 'outer' : 'inner',
        spans: [],
      })),
    };
  }

  test('counts the steps against every budget', () => {
    const f = frame(10, 20);
    chargeSteps(f, 4);
    expect(f.budgets!.map((b) => b.left)).toEqual([6, 16]);
  });

  test('a charge of 0 or less counts nothing', () => {
    const f = frame(0);
    chargeSteps(f, 0);
    chargeSteps(f, -3);
    expect(f.budgets![0].left).toBe(0);
  });

  test('a frame with no budget is a no-op', () => {
    expect(() =>
      chargeSteps({ at: Number.POSITIVE_INFINITY, spans: [] }, 5)
    ).not.toThrow();
    expect(() => chargeSteps(undefined, 5)).not.toThrow();
  });

  test('a spent budget throws, and the outermost spent budget owns the error', () => {
    const f = frame(2, 3);
    let error: any;
    try {
      chargeSteps(f, 5);
    } catch (e) {
      error = e;
    }
    expect(error?.name).toBe('CancellationError');
    expect(error.cause).toBe('step-budget');
    expect(error.attribution).toBe('outer');
    expect(error.spans).toEqual(['outer', 'inner']);
  });
});
