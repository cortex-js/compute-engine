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

  test('a bound coordinate stays exact through direct scaling and a call', async () => {
    const ce = new ComputeEngine({ precision: 21 });
    ce.assign('a', ['Rational', 1, 3]);
    const withVariable = ['Tuple', 'a', ['Rational', 2, 3]];
    for (const call of [
      ce.box(['Multiply', 3, withVariable]),
      ce.box(['Apply', scale, withVariable]),
    ]) {
      expect(call.N().json).toEqual(['Tuple', 1, 2]);
      expect(
        (await call.evaluateAsync({ numericApproximation: true })).json
      ).toEqual(['Tuple', 1, 2]);
    }
  });

  test('scaling uses the selected point without evaluating the other arm', async () => {
    const ce = new ComputeEngine({ precision: 21 });
    const skipped = jest.fn(() => ce.tuple(0, 0));
    ce.declare('UnselectedPoint', {
      pure: false,
      signature: '() -> tuple<integer, integer>',
      evaluate: skipped,
    });
    const call = ce.box([
      'Apply',
      scale,
      ['If', 'True', point, ['UnselectedPoint']],
    ]);
    expect(call.N().json).toEqual(['Tuple', 1, 2]);
    expect(
      (await call.evaluateAsync({ numericApproximation: true })).json
    ).toEqual(['Tuple', 1, 2]);
    expect(skipped).not.toHaveBeenCalled();
  });

  test('a cached point keeps its source and a previously returned value stays rounded', async () => {
    const ce = new ComputeEngine({ precision: 21 });
    ce.assign('a', ['Rational', 1, 3]);
    const withVariable = ['Tuple', 'a', ['Rational', 2, 3]];
    ce.assign('storedPoint', withVariable);
    ce.assign('makePoint', ['Function', withVariable, 'x']);
    const rounded = ce.box(['makePoint', 0]).N();
    ce.box('storedPoint').N();
    for (const source of ['storedPoint', ['makePoint', 0]]) {
      const call = ce.box(['Multiply', 3, source]);
      expect(call.N().json).toEqual(['Tuple', 1, 2]);
      expect(call.N().json).toEqual(['Tuple', 1, 2]);
      expect(
        (await call.evaluateAsync({ numericApproximation: true })).json
      ).toEqual(['Tuple', 1, 2]);
    }
    ce.assign('roundedPoint', rounded);
    const expected = [
      'Tuple',
      { num: '0.999999999999999999999' },
      { num: '2.000000000000000000001' },
    ];
    for (const source of ['roundedPoint', ['N', withVariable]]) {
      const call = ce.box(['Multiply', 3, source]);
      expect(call.N().json).toEqual(expected);
      expect(
        (await call.evaluateAsync({ numericApproximation: true })).json
      ).toEqual(expected);
    }
  });

  test('a later coordinate can change a binding without changing an earlier coordinate', async () => {
    const ce = new ComputeEngine({ precision: 21 });
    ce.assign('a', ['Rational', 1, 3]);
    ce.declare('ChangeCoordinate', {
      pure: false,
      signature: '() -> integer',
      evaluate: () => {
        ce.assign('a', ['Rational', 2, 3]);
        return ce.One;
      },
    });
    const call = ce.box([
      'Apply',
      scale,
      ['Tuple', 'a', ['ChangeCoordinate'], 'a'],
    ]);
    expect(call.N().json).toEqual(['Tuple', 1, 3, 2]);
    ce.assign('a', ['Rational', 1, 3]);
    expect(
      (await call.evaluateAsync({ numericApproximation: true })).json
    ).toEqual(['Tuple', 1, 3, 2]);
  });

  test('overlapping numeric requests retain their own point coordinates', async () => {
    const ce = new ComputeEngine({ precision: 21 });
    const request = { numericApproximation: true };
    ce.declare('YieldCoordinate', {
      pure: false,
      signature: '(integer) -> integer',
      evaluateAsync: async ([x]) => x,
    });
    const calls = [
      ce.box([
        'Apply',
        scale,
        ['Tuple', ['Rational', 1, 3], ['YieldCoordinate', 1]],
      ]),
      ce.box([
        'Apply',
        scale,
        ['Tuple', ['Rational', 2, 3], ['YieldCoordinate', 2]],
      ]),
    ];
    const values = await Promise.all(
      calls.map((call) => call.evaluateAsync(request))
    );
    expect(values.map((value) => value.json)).toEqual([
      ['Tuple', 1, 3],
      ['Tuple', 2, 6],
    ]);
  });

  test('sequence splices keep exact and approximated coordinates in their resulting slots', async () => {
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
    const expected = ['Tuple', 1, { num: '0.999999999999999999999' }, 6];
    expect(call.N().json).toEqual(expected);
    expect(
      (await call.evaluateAsync({ numericApproximation: true })).json
    ).toEqual(expected);
  });

  test.each([false, true])(
    'a singleton sequence preserves the fractional cell and runs once (nested %s)',
    async (nested) => {
      const ce = new ComputeEngine({ precision: 21 });
      const read = jest.fn(() => {
        const single = ce._fn('Sequence', [ce.number(2)]);
        return nested
          ? ce._fn('Sequence', [ce._fn('Sequence', []), single])
          : single;
      });
      ce.declare('SingleCoordinate', {
        pure: false,
        signature: '() -> any',
        evaluate: read,
      });
      const call = ce.box([
        'Multiply',
        3,
        ['Tuple', ['Rational', 1, 3], ['SingleCoordinate']],
      ]);
      expect(call.N().json).toEqual(['Tuple', 1, 6]);
      expect(read).toHaveBeenCalledTimes(1);
      expect(
        (await call.evaluateAsync({ numericApproximation: true })).json
      ).toEqual(['Tuple', 1, 6]);
      expect(read).toHaveBeenCalledTimes(2);
    }
  );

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
      const expected = ['Tuple', 1, 6];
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
