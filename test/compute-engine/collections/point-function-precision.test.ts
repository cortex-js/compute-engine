import { ComputeEngine } from '../../../src/compute-engine';

describe('numeric calls with fractional point arguments', () => {
  const scale = ['Function', ['Multiply', 3, 'p'], 'p'];
  const point = ['Tuple', ['Rational', 1, 3], ['Rational', 2, 3]];

  test('anonymous and named functions scale before rounding', async () => {
    const ce = new ComputeEngine();
    ce.assign('scalePoint', ce.box(scale));
    ce.declare('pointFunction', 'function');
    ce.assign('pointFunction', ce.box(scale));
    ce.assign('pointValue', ce.box(point));
    ce.assign(
      'forwardPoint',
      ce.box(['Function', ['scalePoint', 'p'], 'p'])
    );
    for (const call of [
      ce.box(['Apply', scale, point]),
      ce.box(['scalePoint', point]),
      ce.box(['pointFunction', point]),
      ce.box(['forwardPoint', 'pointValue']),
      ce.box(['Pipe', point, scale]),
    ]) {
      const expected = ['Tuple', 1, 2];
      expect(call.N().json).toEqual(expected);
      expect(
        (await call.evaluateAsync({ numericApproximation: true })).json
      ).toEqual(expected);
    }
  });

  test('returning the argument still approximates its coordinates', async () => {
    const ce = new ComputeEngine();
    const call = ce.box(['Apply', ['Function', 'p', 'p'], point]);
    const expected = ce.box(point).N().json;
    expect(call.N().json).toEqual(expected);
    expect(
      (await call.evaluateAsync({ numericApproximation: true })).json
    ).toEqual(expected);
  });

  test('a splice can move an approximation into the written fraction slot', async () => {
    const ce = new ComputeEngine();
    ce.declare('noCoordinates', {
      pure: false,
      signature: '() -> any',
      evaluate: () => ce._fn('Sequence', []),
    });
    const decimal = ce.number({ num: '0.333333333333333333333' });
    ce.declare('twoCoordinates', {
      pure: false,
      signature: '() -> any',
      evaluate: () => ce._fn('Sequence', [decimal, ce.number(2)]),
    });
    const call = ce.box([
      'Apply',
      scale,
      ['Tuple', ['noCoordinates'], ['Rational', 1, 3], ['twoCoordinates']],
    ]);
    const expected = [
      'Tuple',
      { num: '0.999999999999999999999' },
      { num: '0.999999999999999999999' },
      6,
    ];
    expect(call.N().json).toEqual(expected);
    expect(
      (await call.evaluateAsync({ numericApproximation: true })).json
    ).toEqual(expected);
  });

  test('a scalar operator named Tuple is still evaluated exactly near a jump', async () => {
    const ce = new ComputeEngine();
    const exact = ce
      .box(['Divide', ['Subtract', ['Factorial', 25], 1], ['Factorial', 24]])
      .evaluate();
    ce.declare('floorLocal', {
      type: '(real) -> real',
      value: ce.box([
        'Function',
        ['Block', ['Declare', 'local', "'real'", 'x'], ['Floor', 'local']],
        'x',
      ]),
    });
    ce.pushScope();
    try {
      ce.declare('Tuple', {
        signature: '() -> real',
        pure: true,
        evaluate: (_, { numericApproximation }) =>
          numericApproximation ? exact.N() : exact,
      });
      const call = ce.box(['floorLocal', ['Tuple']]);
      expect(call.N().re).toBe(24);
      expect(
        (await call.evaluateAsync({ numericApproximation: true })).re
      ).toBe(24);
    } finally {
      ce.popScope();
    }
  });

  test('an effectful coordinate runs once in the caller with its numeric request', async () => {
    const ce = new ComputeEngine();
    const requests: Array<boolean | undefined> = [];
    ce.declare('ReadCoordinate', {
      pure: false,
      signature: '(integer) -> integer',
      evaluate: ([x], { numericApproximation }) => {
        requests.push(numericApproximation);
        return x;
      },
      evaluateAsync: async ([x], { numericApproximation }) => {
        requests.push(numericApproximation);
        return x;
      },
    });
    ce.assign('scalePoint', ce.box(scale));
    ce.assign('coordinate', 1);
    ce.pushScope();
    try {
      ce.declare('coordinate', 'integer');
      ce.assign('coordinate', 2);
      const call = ce.box([
        'scalePoint',
        ['Tuple', ['Rational', 1, 3], ['ReadCoordinate', 'coordinate']],
      ]);
      const expected = ['Tuple', { num: '0.999999999999999999999' }, 6];
      expect(call.N().json).toEqual(expected);
      expect(requests).toEqual([true]);
      expect(
        (await call.evaluateAsync({ numericApproximation: true })).json
      ).toEqual(expected);
      expect(requests).toEqual([true, true]);
    } finally {
      ce.popScope();
    }
  });
});
