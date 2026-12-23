import { ComputeEngine } from '../../../../src/compute-engine.js';

// CE-3589. A limit that names no variable (`Limits(Nothing, a, b)`) binds the
// variable that the parameters of the integrand give it. A bound of a later
// limit that reads that variable reads the integration variable, not a global
// value with the same name.

const numeric = (e: { N(): { json: unknown } }) =>
  JSON.stringify(e.N().json, (_, v) =>
    Array.isArray(v) && v[0] === 'Measurement'
      ? Number(typeof v[1] === 'object' ? v[1].num : v[1])
      : v
  );

describe('Integral whose outer limit names no variable', () => {
  test('the witness of CE-3589, as written', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/2,2]');
    expect(numeric(e)).toBe('["List",0.5,2]');
  });

  test('an integrand that reads both variables', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 'x', 'y'], 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/8,2]');
    expect(numeric(e)).toBe('["List",0.125,2]');
  });

  test('a scalar bound', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('1/2');
    expect(numeric(e)).toBe('0.5');
  });

  test('a bound that also reads a global value of another name', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('y', 2);
    const scalar = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, ['Add', 'x', 'y']],
    ]);
    expect(scalar.evaluate().toString()).toBe('5/2');
    const list = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['Add', 'x', 'y']],
    ]);
    expect(list.evaluate().toString()).toBe('[5/2,6]');
    expect(numeric(list)).toBe('["List",2.5,6]');
  });

  // A binder of the bound with the name of the variable binds its own
  // variable: the global `x` that `g` reads keeps its value. `evaluate()`
  // gives `[1/2,2]` (CE-3657).
  test('a bound that binds the name of the variable', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('g', ce.box(['Function', 'x', 't']));
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, ['Apply', ['Function', ['g', 0], 'x'], 0]],
    ]);
    expect(numeric(e)).toBe('["List",5,10]');
  });

  // CE-3653. Each element of a list integrand is integrated over a limit
  // that names the variable of the function literal.
  test('the witness of CE-3653, as written', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['List', 1, 2], 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/2,1]');
    expect(numeric(e)).toBe('["List",0.5,1]');
  });

  test('a list integrand, a global value and a list bound', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', ['List', 1, 2], 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', 1, 2]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/2,4]');
    expect(numeric(e)).toBe('["List",0.5,4]');
  });

  test('a list integrand where no limit names its variable', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['List', 'x', ['Multiply', 2, 'y']], 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'Nothing', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[1/3,1/3]');
    const [a, b] = JSON.parse(numeric(e)).slice(1);
    expect(a).toBeCloseTo(1 / 3, 12);
    expect(b).toBeCloseTo(1 / 3, 12);
  });

  test('a tuple integrand', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['Tuple', 1, 2], 'x', 'y'],
      ['Limits', 'Nothing', 0, 1],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('(1/2, 1)');
    expect(numeric(e)).toBe('["Tuple",0.5,1]');
  });

  // The variable of the limit is the parameter of the literal, not the
  // imaginary unit, which is not a valid integration variable.
  test('a parameter with the name of a library constant', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['List', 1, 2], 'i'],
      ['Limits', 'Nothing', 0, 2],
    ]);
    expect(e.evaluate().toString()).toBe('[2,4]');
    expect(numeric(e)).toBe('["List",2,4]');
  });

  test('a bound of the first limit reads the global value of its name', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, 'x'],
      ['Limits', 'y', 0, 1],
    ]);
    expect(e.evaluate().toString()).toBe('5');
    expect(numeric(e)).toBe('5');
  });
});

// CE-3655. The bounds of a limit are outside the scope of its variable: a
// bound with the name of an integration variable that no other limit binds
// reads the global value of that name.
describe('Bound with the name of the variable of its own limit', () => {
  test('the witness of CE-3655, as written', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const a = ce.box([
      'Integrate',
      ['Function', 1, 'x'],
      ['Limits', 'Nothing', 0, 'x'],
    ]);
    expect(a.evaluate().toString()).toBe('5');
    expect(numeric(a)).toBe('5');
    const b = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'x', 0, 'x'],
      ['Limits', 'y', 0, 1],
    ]);
    expect(b.evaluate().toString()).toBe('5');
    expect(numeric(b)).toBe('5');
  });

  test('an integrand that reads the variable', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 'x', 'x'],
      ['Limits', 'Nothing', 0, ['Multiply', 2, 'x']],
    ]);
    expect(e.evaluate().toString()).toBe('50');
    expect(numeric(e)).toBe('50');
  });

  test('a later bound reads the variable of the first limit', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 'y', 'x', 'y'],
      ['Limits', 'x', 0, 'x'],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('125/6');
    expect(Number(numeric(e))).toBeCloseTo(125 / 6, 12);
  });

  test('no limit names a variable', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, 'x'],
      ['Limits', 'Nothing', 0, 1],
    ]);
    expect(e.evaluate().toString()).toBe('5');
    expect(numeric(e)).toBe('5');
  });

  // The orientation of the limit of `x` decides the sign of the divergence
  // in `y`.
  test('a divergent integral', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const pole = ['Power', ['Subtract', 'y', 0.5], -2];
    const integral = (lower: number | string, upper: number | string) =>
      ce.box([
        'Integrate',
        ['Function', pole, 'x', 'y'],
        ['Limits', 'x', lower, upper],
        ['Limits', 'y', 0, 1],
      ]);
    expect(integral(0, 'x').evaluate().toString()).toBe('+oo');
    expect(integral(0, 'x').N().toString()).toBe('+oo');
    expect(integral('x', 0).evaluate().toString()).toBe('-oo');
    expect(integral('x', 0).N().toString()).toBe('-oo');
  });

  test('with no global value, the bound stays a symbol', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', 1, 'x'],
      ['Limits', 'Nothing', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('x');
  });
});

// CE-3913. The name of a library constant is the variable where a parameter
// of the integrand, or a limit, binds it.
describe('Integration variable with the name of a constant', () => {
  const value = (expr: unknown) => {
    const e = new ComputeEngine().box(expr as never);
    return [e.evaluate().toString(), numeric(e)];
  };

  test('the witness of CE-3913, as written', () => {
    const ce = new ComputeEngine();
    const a = ce.box([
      'Integrate',
      ['Function', ['Multiply', 2, 'i'], 'i'],
      ['Limits', 'Nothing', 0, 2],
    ]);
    expect(a.evaluate().toString()).toBe('4');
    expect(numeric(a)).toBe('4');
    const b = ce.box([
      'Integrate',
      ['Function', ['List', 1, 'i'], 'i'],
      ['Limits', 'Nothing', 0, 2],
    ]);
    expect(b.evaluate().toString()).toBe('[2,2]');
    expect(numeric(b)).toBe('["List",2,2]');
  });

  test.each(['i', 'e', 'Pi'])('the parameter %s', (v) => {
    const over = (body: unknown, ...limits: unknown[]) =>
      value(['Integrate', ['Function', body, v], ...limits]);
    const limit = ['Limits', 'Nothing', 0, 2];
    expect(over(['Multiply', 2, v], limit)).toEqual(['4', '4']);
    expect(over(['Tuple', 1, v], limit)).toEqual(['(2, 2)', '["Tuple",2,2]']);
    expect(over(['Abs', ['Subtract', v, 1]], limit)).toEqual(['1', '1']);
    expect(
      over(['Multiply', 2, v], ['Limits', 'Nothing', 0, ['List', 1, 2]])
    ).toEqual(['[1,4]', '["List",1,4]']);
  });

  test.each([
    ['Tuple', [['Tuple', 'Nothing', 0, 2]]],
    ['Range', [['Range', 0, 2]]],
    ['two bounds', [['Limits', 0, 2]]],
    ['flat operands', ['Nothing', 0, 2]],
  ])('the limit written as %s', (_, limits) => {
    expect(
      value(['Integrate', ['Function', ['Multiply', 2, 'i'], 'i'], ...limits])
    ).toEqual(['4', '4']);
  });

  test('an annotated parameter', () => {
    expect(
      value([
        'Integrate',
        ['Function', ['Multiply', 2, 'i'], ['Typed', 'i', "'real'"]],
        ['Limits', 'Nothing', 0, 2],
      ])
    ).toEqual(['4', '4']);
  });

  test.each(['i', 'e', 'Pi'])(
    'the bound of a later limit reads the variable %s',
    (v) => {
      expect(
        value([
          'Integrate',
          ['Function', 1, v, 'y'],
          ['Limits', 'Nothing', 0, 1],
          ['Limits', 'y', 0, v],
        ])
      ).toEqual(['1/2', '0.5']);
      // The variable of a limit after the first one, which names it.
      expect(
        value([
          'Integrate',
          ['Function', 1, 'x', v, 'z'],
          ['Limits', 'x', 0, 1],
          ['Limits', v, 0, 1],
          ['Limits', 'z', 0, v],
        ])
      ).toEqual(['1/2', '0.5']);
    }
  );

  // The bounds of a limit are outside the scope of its variable, and a bound
  // of an earlier limit too.
  test('a bound outside the scope of the variable reads the constant', () => {
    expect(
      value([
        'Integrate',
        ['Function', 'i', 'i'],
        ['Limits', 'Nothing', 0, ['Abs', 'i']],
      ])
    ).toEqual(['1/2', '0.5']);
    expect(
      value([
        'Integrate',
        ['Function', 1, 'x', 'i'],
        ['Limits', 'Nothing', 0, ['Abs', 'i']],
        ['Limits', 'Nothing', 0, 3],
      ])
    ).toEqual(['3', '3']);
  });

  // The limit of `x` names no variable, and the later limit binds the name of
  // the constant that its bound reads.
  test.each(['Pi', 'k'])('an earlier bound reads the constant %s', (v) => {
    const ce = new ComputeEngine();
    ce.declare('k', { value: 5, isConstant: true });
    const over = (body: unknown) =>
      ce.box([
        'Integrate',
        ['Function', body, 'x', v],
        ['Limits', 'Nothing', 0, v],
        ['Limits', 'Nothing', 0, 3],
      ] as never);
    const e = over(1);
    expect(e.evaluate().toString()).toBe(v === 'Pi' ? '3pi' : '15');
    const c = v === 'Pi' ? Math.PI : 5;
    expect(Number(numeric(e))).toBeCloseTo(3 * c, 10);
    const [first, second] = JSON.parse(numeric(over(['List', 1, 'x']))).slice(
      1
    );
    expect(first).toBeCloseTo(3 * c, 10);
    expect(second).toBeCloseTo((3 * c * c) / 2, 10);
  });

  // The canonical form of the bound `i^2`, read before the variable is
  // declared, is -1.
  test('a compound bound, from the raw form', () => {
    const ce = new ComputeEngine();
    const e = ce.box(
      [
        'Integrate',
        ['Function', 1, 'i', 'y'],
        ['Limits', 'Nothing', 0, 1],
        ['Limits', 'y', 0, ['Power', 'i', 2]],
      ],
      { form: 'raw' }
    ).canonical;
    expect(e.evaluate().toString()).toBe('1/3');
    expect(Number(numeric(e))).toBeCloseTo(1 / 3, 12);
  });

  test('a constant that no parameter names keeps its value', () => {
    const e = new ComputeEngine().box([
      'Integrate',
      ['Function', ['Multiply', 'i', 'x'], 'x'],
      ['Limits', 'Nothing', 0, 2],
    ]);
    expect(e.evaluate().toString()).toBe('2i');
  });

  test('the canonical form names the variable and is stable', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 2, 'i'], 'i'],
      ['Limits', 'Nothing', 0, 2],
    ]);
    expect(e.json).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', 2, 'i']], 'i'],
      ['Limits', 'i', 0, 2],
    ]);
    expect(ce.box(e.json).isSame(e)).toBe(true);
    // The declaration of the variable stays in the scope of the integral.
    expect(ce.box('i').evaluate().toString()).toBe('i');
    expect(ce.box(['Power', 'i', 2]).evaluate().toString()).toBe('-1');
  });

  // CE-4087. The arithmetic and the antiderivatives read these names as the
  // constant only when the symbol is bound to the library constant.
  test('the witnesses of CE-4087, as written', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Integrate',
      ['Function', ['Multiply', 2, 'ImaginaryUnit'], 'ImaginaryUnit'],
      ['Limits', 'ImaginaryUnit', 0, 2],
    ]);
    expect(e.evaluate().toString()).toBe('4');
    expect(numeric(e)).toBe('4');
    const square = ce.box([
      'Integrate',
      ['Function', ['Power', 'ImaginaryUnit', 2], 'ImaginaryUnit'],
      ['Limits', 'ImaginaryUnit', 0, 2],
    ]);
    expect(square.evaluate().toString()).toBe('8/3');
    expect(Number(numeric(square))).toBeCloseTo(8 / 3, 12);
    const nested = ce.box([
      'Integrate',
      [
        'Function',
        [
          'Integrate',
          ['Function', ['Multiply', 'ImaginaryUnit', 'y'], 'y'],
          ['Limits', 'y', 0, 'ImaginaryUnit'],
        ],
        'ImaginaryUnit',
      ],
      ['Limits', 'ImaginaryUnit', 0, 2],
    ]);
    expect(nested.evaluate().toString()).toBe('2');
    expect(Number(numeric(nested))).toBeCloseTo(2, 12);
  });

  test.each(['ImaginaryUnit', 'NaN', 'PositiveInfinity', 'NegativeInfinity'])(
    'the variable %s in the integrand',
    (v) => {
      const over = (body: unknown, upper: unknown) =>
        value(['Integrate', ['Function', body, v], ['Limits', v, 0, upper]]);
      expect(over(['Multiply', 2, v], 2)).toEqual(['4', '4']);
      expect(over(['Multiply', v, ['Sin', v]], 'Pi')[0]).toBe('pi');
    }
  );
});
