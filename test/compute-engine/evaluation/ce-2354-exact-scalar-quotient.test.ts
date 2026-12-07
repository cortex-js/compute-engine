import { ComputeEngine } from '../../../src/compute-engine';

test.each([false, true])(
  'a stored rational divisor is rounded after division (async: %s)',
  async (asynchronous) => {
    const ce = new ComputeEngine();
    ce.assign('d', ['Rational', 2, 3]);
    const quotient = ce.box(['Divide', ['Rational', 2, 7], 'd']);
    const value = asynchronous
      ? await quotient.evaluateAsync({ numericApproximation: true })
      : quotient.N();
    expect(value.json).toEqual({ num: '0.428571428571428571429' });
  }
);

test('a divisor provider takes precedence over an outer stored fraction', () => {
  const ce = new ComputeEngine();
  ce.assign('d', ['Rational', 2, 3]);
  ce.pushScope();
  const divisor = ce.number(2);
  ce.declare('d', {
    type: 'real',
    isConstant: true,
    value: () => divisor,
  });
  const quotient = ce.box(['Divide', ['Rational', 2, 7], 'd']);
  expect(quotient.N().json).toEqual({ num: '0.142857142857142857143' });
});

test.each([false, true])(
  'a divisor call reads its binding after the numerator runs (async: %s)',
  async (asynchronous) => {
    const ce = new ComputeEngine();
    ce.assign('d', ['Rational', 2, 3]);
    let numeratorCalls = 0;
    let divisorCalls = 0;
    const numerator = () => {
      numeratorCalls++;
      ce.assign('d', ['Rational', 4, 3]);
      return ce.number(4);
    };
    ce.declare('readNumerator', {
      signature: '() -> real',
      pure: false,
      ...(asynchronous
        ? { evaluateAsync: async () => numerator() }
        : { evaluate: numerator }),
    });
    ce.declare('readDivisor', {
      signature: '() -> real',
      pure: false,
      evaluate: (_args, options) => {
        expect(options.numericApproximation).toBe(true);
        divisorCalls++;
        return ce.symbol('d').evaluate();
      },
    });
    const quotient = ce.box(['Divide', ['readNumerator'], ['readDivisor']]);
    const value = asynchronous
      ? await quotient.evaluateAsync({ numericApproximation: true })
      : quotient.N();
    expect(value.re).toBe(3);
    expect(numeratorCalls).toBe(1);
    expect(divisorCalls).toBe(1);
  }
);
