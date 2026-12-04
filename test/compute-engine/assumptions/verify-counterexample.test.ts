import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { isNumber } from '../../../src/compute-engine/boxed-expression/type-guards';
import { checkDeadline } from '../../../src/common/interruptible';
import { SEARCH_STEPS } from '../../../src/compute-engine/engine-verify-search';

// `ce.verify()` returns the answer and, when it is `undefined`, the first
// point of a fixed list of exact values where the predicate is exactly
// `False` (a counterexample) and where it is exactly `True` (an example).

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  ce.declare('y', 'real');
  return ce;
}

/** A point as strings, for a readable assertion. */
function show(
  point: Record<string, Expression> | undefined
): Record<string, string> | undefined {
  if (point === undefined) return undefined;
  return Object.fromEntries(
    Object.entries(point).map(([k, v]) => [k, v.toString()])
  );
}

describe('VERIFY COUNTEREXAMPLE', () => {
  test('sqrt(x^2) = x is refuted at a negative x and holds at a non-negative x', () => {
    const ce = engine();
    const result = ce.verify('\\sqrt{x^2} = x');
    expect(result.value).toBeUndefined();
    expect(show(result.counterexample)).toEqual({ x: '-1' });
    expect(show(result.example)).toEqual({ x: '0' });
    const x = result.counterexample!.x;
    expect(isNumber(x) && x.isExact).toBe(true);
  });

  test('(x+1)^2 = x^2 + 2x + 2 has a counterexample and no example', () => {
    const ce = engine();
    const result = ce.verify('(x+1)^2 = x^2 + 2x + 2');
    expect(result.value).toBeUndefined();
    expect(show(result.counterexample)).toEqual({ x: '0' });
    expect(result.example).toBeUndefined();
  });

  test('a decided predicate has only a value', () => {
    const ce = engine();
    expect(ce.verify('x + x = 2x')).toEqual({ value: true });
    ce.assume(ce.parse('x > 1'));
    expect(ce.verify('x > 0')).toEqual({ value: true });
    expect(ce.verify('x < 0')).toEqual({ value: false });
  });

  test('a point violating an assumption is not reported', () => {
    const ce = engine();
    ce.assume(ce.parse('x > 1'));
    const result = ce.verify('x > 2');
    expect(result.value).toBeUndefined();
    expect(show(result.counterexample)).toEqual({ x: '2' });
    expect(show(result.example)).toEqual({ x: '3' });
    for (const point of [result.counterexample!, result.example!])
      expect(ce.box(['Greater', point.x, 1]).evaluate().symbol).toBe('True');
  });

  test('an identity that needs floating point to decide is never refuted', () => {
    const ce = engine();
    const result = ce.verify('\\sin^2 x + \\cos^2 x = 1');
    expect(result.counterexample).toBeUndefined();
    // At x = 0 both sides are exact.
    expect(show(result.example)).toEqual({ x: '0' });
  });

  test('a point where the predicate is undefined is not a counterexample', () => {
    const ce = engine();
    // At x = 1 the left side is 0/0: the engine evaluates the equation at
    // that point to `False` (NaN == 2), and the point is not reported.
    const result = ce.verify('\\frac{x^2-1}{x-1} = x+1');
    expect(result.counterexample).toBeUndefined();
    expect(show(result.example)).toEqual({ x: '0' });
  });

  test('a complex value of one side is no evidence', () => {
    const ce = engine();
    // At x = -1, ln(x^2) = 0 and 2 ln(x) is not real.
    const result = ce.verify('\\ln(x^2) = 2\\ln x');
    expect(result.counterexample).toBeUndefined();
    expect(show(result.example)).toEqual({ x: '1' });
  });

  test('an operand that is not an exact rational number is no evidence', () => {
    const ce = engine();
    expect(ce.verify('x < \\pi')).toEqual({ value: undefined });
    expect(ce.verify('x = 0.5')).toEqual({ value: undefined });
    expect(ce.verify(ce.parse('f(x) = 2'))).toEqual({ value: undefined });
  });

  test('an exact comparison at a point is evidence', () => {
    const ce = engine();
    // e^0 = 1 exactly, so x + 1 < e^x is false at x = 0.
    const result = ce.verify('e^x > x + 1');
    expect(show(result.counterexample)).toEqual({ x: '0' });
  });

  test('a counterexample does not change the value of Not, And and Or', () => {
    const ce = engine();
    const not = ce.verify('\\lnot(x > 2)');
    expect(not.value).toBeUndefined();
    expect(show(not.counterexample)).toEqual({ x: '3' });
    expect(show(not.example)).toEqual({ x: '0' });

    const or = ce.verify('x > 0 \\lor x < 0');
    expect(or.value).toBeUndefined();
    expect(show(or.counterexample)).toEqual({ x: '0' });
    expect(show(or.example)).toEqual({ x: '1' });
  });

  test('an integer variable gets integer values only', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    const result = ce.verify('2n = 1');
    expect(show(result.counterexample)).toEqual({ n: '0' });
    // x = 1/2 would be an example of a real variable.
    expect(result.example).toBeUndefined();

    ce.assume(ce.parse('n > 2'));
    const bounded = ce.verify('n > 4');
    expect(show(bounded.counterexample)).toEqual({ n: '3' });
    expect(show(bounded.example)).toEqual({ n: '5' });
  });

  test('a variable of a ranged type gets values inside its range', () => {
    const ce = new ComputeEngine();
    ce.declare('r', 'real<0..1>');
    const result = ce.verify('r^2 = r');
    expect(show(result.counterexample)).toEqual({ r: '1/2' });
    expect(show(result.example)).toEqual({ r: '0' });
    // r = -1 or r = 2 would refute it, but they are not of type real<0..1>.
    expect(ce.verify('r^2 \\le r').counterexample).toBeUndefined();
  });

  test('a variable of a type that is not numeric gets no search', () => {
    const ce = engine();
    ce.declare('b', 'boolean');
    ce.declare('s', 'string');
    ce.declare('L', 'list<real>');
    expect(ce.verify('b \\land (x > 0)')).toEqual({ value: undefined });
    expect(ce.verify(ce.box(['Equal', ['StringLength', 's'], 2]))).toEqual({
      value: undefined,
    });
    expect(ce.verify(ce.box(['Equal', ['Length', 'L'], 2]))).toEqual({
      value: undefined,
    });
  });

  test('an undeclared variable gets numeric values', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Greater', 'x', 0]));
    const result = ce.verify('x > 5');
    expect(show(result.counterexample)).toEqual({ x: '1' });
    expect(show(result.example)).toEqual({ x: '10' });
  });

  test('several variables vary independently', () => {
    const ce = engine();
    const less = ce.verify('x < y');
    expect(show(less.counterexample)).toEqual({ x: '0', y: '0' });
    expect(show(less.example)).toEqual({ x: '0', y: '1' });

    const product = ce.verify('x y = 1');
    expect(show(product.counterexample)).toEqual({ x: '0', y: '0' });
    expect(show(product.example)).toEqual({ x: '1', y: '1' });
  });

  test('an assumption that links a variable to another symbol drops every point', () => {
    const ce = engine();
    ce.declare('z', 'real');
    ce.assume(ce.parse('x > z'));
    expect(ce.verify('x > 1')).toEqual({ value: undefined });
  });

  test('a predicate with no free variable gets no search', () => {
    const ce = new ComputeEngine();
    expect(ce.verify(ce.parse('f(1) = 2'))).toEqual({ value: undefined });
  });

  test('a predicate that is not pure gets no search', () => {
    const ce = engine();
    expect(
      ce.verify(ce.box(['Equal', 'x', ['Random', ['List', 0, 1]]]))
    ).toEqual({ value: undefined });
  });

  test('a ranged type that holds no candidate type gets no evidence', () => {
    const ce = new ComputeEngine();
    // The type of 1/3 is rational<0.33..0.34>, not a subtype of the range.
    ce.declare('r', 'real<0.333..0.334>');
    expect(ce.verify('r > \\frac{1}{3}')).toEqual({ value: undefined });
    expect(ce.verify('3r = 1')).toEqual({ value: undefined });
  });

  test('a candidate just outside a narrow range is not used', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    // 1/3 is above the upper bound.
    ce.declare('r', 'real<0.333333333333332..0.333333333333333>');
    ce.declare('y', 'real');
    const result = ce.verify('r < y');
    expect(result.counterexample?.r).toBeUndefined();
    expect(result.example?.r).toBeUndefined();
  });

  test('a membership assumption in a named set keeps its members only', () => {
    const ce = engine();
    ce.assume(ce.box(['Element', 'x', 'Integers']));
    const result = ce.verify('x > 2');
    expect(show(result.counterexample)).toEqual({ x: '0' });
    expect(show(result.example)).toEqual({ x: '3' });
    expect(show(ce.verify('2x = 1').counterexample)).toEqual({ x: '0' });
    expect(ce.verify('2x = 1').example).toBeUndefined();
  });

  test('a membership in a named set is decided at an exact point', () => {
    const ce = engine();
    const integer = ce.verify('x \\in \\Z');
    expect(show(integer.counterexample)).toEqual({ x: '1/2' });
    expect(show(integer.example)).toEqual({ x: '0' });
    const notPositive = ce.verify(
      ce.box(['NotElement', 'x', 'PositiveIntegers'])
    );
    expect(show(notPositive.counterexample)).toEqual({ x: '1' });
    expect(show(notPositive.example)).toEqual({ x: '0' });
    // A set outside the named sets gives no evidence.
    expect(ce.verify(ce.box(['Element', 'x', 'PrimeNumbers']))).toEqual({
      value: undefined,
    });
  });

  test('a named set shadowed by a declaration gives no evidence', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Integers', { value: ce.box(['Set', 1]) });
    ce.declare('x', 'real');
    const result = ce.verify(ce.box(['Element', 'x', 'Integers']));
    expect(result.counterexample).toBeUndefined();
    expect(result.example).toBeUndefined();
    ce.popScope();
  });

  test('the type of a variable is the type of its binding in the predicate', () => {
    const ce = new ComputeEngine();
    ce.declare('y', 'real');
    ce.pushScope();
    ce.declare('y', 'integer');
    const predicate = ce.parse('2y = 1');
    ce.popScope();
    // y = 1/2 would be an example of the outer, real y.
    const result = ce.verify(predicate);
    expect(show(result.counterexample)).toEqual({ y: '0' });
    expect(result.example).toBeUndefined();
  });

  describe('cancellation', () => {
    // `Probe(a)` spends `steps` steps of the deadline frame when `a` is a
    // number, then returns `a`.
    function probeEngine(steps: number): ComputeEngine {
      const ce = engine();
      ce.declare('Probe', {
        signature: '(number) -> number',
        evaluate: ([a]) => {
          if (isNumber(a))
            for (let i = 0; i < steps; i++) checkDeadline(ce._deadlineFrame);
          return a;
        },
      });
      return ce;
    }

    test('a spent budget of the search keeps what it found', () => {
      const ce = probeEngine(Math.ceil(SEARCH_STEPS * 0.75));
      // x = 0 is a counterexample; the budget is spent at x = 1, which
      // would be an example.
      const result = ce.verify(ce.box(['Equal', ['Probe', 'x'], 1]));
      expect(result.value).toBeUndefined();
      expect(show(result.counterexample)).toEqual({ x: '0' });
      expect(result.example).toBeUndefined();
    });

    test('an expiry of an enclosing span is thrown again', () => {
      const ce = probeEngine(100);
      let error: unknown;
      try {
        ce._withBudget({ steps: 150, label: 'caller' }, () =>
          ce.verify(ce.box(['Equal', ['Probe', 'x'], 1]))
        );
      } catch (e) {
        error = e;
      }
      expect(error).toMatchObject({
        name: 'CancellationError',
        cause: 'step-budget',
        attribution: 'caller',
      });
    });
  });
});
