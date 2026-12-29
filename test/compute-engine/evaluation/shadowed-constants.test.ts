import { compile } from '../../../src/compile';
import { ComputeEngine } from '../../../src/compute-engine';
import { Expression } from '../../../src/math-json/types.ts';

// A declaration in the global scope cannot shadow a library constant: it is
// refused, as `ce.assign('Pi', 3)` is. Engine code builds results with the
// library π, and the MathJSON of such a result is the name `"Pi"`. A global
// user binding of `Pi` would read that name again with the user value.
describe('A GLOBAL DECLARATION OF A LIBRARY CONSTANT', () => {
  for (const name of [
    'Pi',
    'ExponentialE',
    'GoldenRatio',
    'EulerGamma',
    'CatalanConstant',
    'True',
  ]) {
    test(`declare ${name} is refused`, () => {
      const ce = new ComputeEngine();
      expect(() => ce.declare(name, { value: 3 })).toThrow(
        `Cannot declare \`${name}\` in the global scope: it is a library constant`
      );
      expect(() => ce.declare(name, 'real')).toThrow(
        `Cannot declare \`${name}\` in the global scope: it is a library constant`
      );
      expect(() => ce.assign(name, 3)).toThrow(
        `Cannot assign a value to the constant \`${name}\``
      );
    });
  }

  test('the Declare operator is refused', () => {
    const ce = new ComputeEngine();
    expect(() => ce.box(['Declare', 'Pi', "'real'", 3]).evaluate()).toThrow(
      'Cannot declare `Pi` in the global scope: it is a library constant'
    );
  });

  test('a closed form built with π keeps its value through MathJSON', () => {
    const ce = new ComputeEngine();
    expect(() => ce.declare('Pi', { value: 3 })).toThrow();
    const sum = ce.parse('\\sum_{n=1}^\\infty \\frac{1}{n^2}').evaluate();
    expect(sum.toString()).toBe('pi^2 / 6');
    expect(ce.box(sum.json).N().re).toBeCloseTo(Math.PI ** 2 / 6, 12);
  });

  // `e` and `i` box to `ExponentialE` and to the complex literal `0 + 1i`, so
  // no result writes them in MathJSON, and a program can use them as
  // variables.
  test('the input spellings e and i can be declared', () => {
    const ce = new ComputeEngine();
    ce.declare('e', { value: 2 });
    ce.declare('i', { value: 5 });
    expect(ce.box(['Add', 'e', 'i']).evaluate().toString()).toBe('7');
  });

  // A nested scope binds the name only while it is on the stack: a function
  // parameter, a `Sum` index and a `Block` local named `Pi` are not refused.
  test('a nested binding of Pi is not refused', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([['Function', ['Add', 'Pi', 1], 'Pi'], 5])
        .evaluate()
        .toString()
    ).toBe('6');
    expect(
      ce
        .box(['Sum', 'Pi', ['Limits', 'Pi', 1, 3]])
        .evaluate()
        .toString()
    ).toBe('6');
    expect(
      ce
        .box(['Block', ['Declare', 'Pi', "'real'", 3], ['Add', 'Pi', 1]])
        .evaluate()
        .toString()
    ).toBe('4');
    expect(ce.box('Pi').N().re).toBeCloseTo(Math.PI, 12);
  });
});

// A declaration in a nested scope can give the name of a library constant
// another value (`ce.pushScope(); ce.declare('Pi', { value: 3 })`). The code
// that recognizes π by its name (the special values of the trigonometric
// functions, the angle of `e^{iθ}`) must then read the value of the user
// binding, as `.N()` does. Each case uses its own engine: the declaration
// stays in the scope.
describe('A USER BINDING OF Pi', () => {
  const cases: [Expression, string][] = [
    [['Sin', 'Pi'], 'sin(3)'],
    [['Cos', 'Pi'], 'cos(3)'],
    [['Sin', ['Divide', 'Pi', 6]], 'sin(1/2)'],
    [['Tan', ['Divide', 'Pi', 4]], 'tan(3/4)'],
    [['Sin', ['Multiply', 2, 'Pi']], 'sin(6)'],
    [['Add', 'Pi', 1], '4'],
  ];
  for (const [input, expected] of cases) {
    test(`evaluate ${JSON.stringify(input)}`, () => {
      const ce = new ComputeEngine();
      ce.pushScope();
      ce.declare('Pi', { value: 3 });
      const expr = ce.expr(input);
      expect(expr.evaluate().toString()).toBe(expected);
      expect(expr.evaluate().N().re).toBeCloseTo(expr.N().re, 12);
    });
  }

  test('e^{iπ} is e^{3i}', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    const expr = ce.parse('e^{i\\pi}');
    expect(expr.evaluate().toString()).toBe('i * sin(3) + cos(3)');
    expect(expr.N().re).toBeCloseTo(Math.cos(3), 12);
    expect(expr.N().im).toBeCloseTo(Math.sin(3), 12);
  });

  test('e^{0.5iπ} is not i', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    const value = ce
      .expr(['Power', 'ExponentialE', ['Multiply', 'ImaginaryUnit', 0.5, 'Pi']])
      .evaluate();
    expect(value.re).toBeCloseTo(Math.cos(1.5), 12);
    expect(value.im).toBeCloseTo(Math.sin(1.5), 12);
  });

  test('the parse route reads the user binding', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    expect(ce.parse('\\sin(\\pi)').evaluate().toString()).toBe('sin(3)');
    expect(ce.parse('\\sin(\\pi)').simplify().toString()).toBe('sin(pi)');
  });

  test('without a user binding, π keeps its special values', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\sin(\\pi)').evaluate().toString()).toBe('0');
    expect(ce.parse('\\cos(\\pi)').evaluate().toString()).toBe('-1');
    expect(ce.parse('e^{i\\pi}').evaluate().toString()).toBe('-1');
  });

  // An exact special value that holds π (`arcsin(1) = π/2`) was built with
  // the library constant: its `.N()` was 1.5707…, but its MathJSON names
  // `Pi`, and boxed again it read the user value (`.N()` 1.5). With a user
  // value of `Pi`, these calls stay symbolic.
  const inverses: Expression[] = [
    ['Arcsin', 1],
    ['Arccos', 0],
    ['Arctan', 1],
    ['Arccos', ['Rational', 1, 2]],
    ['Arcsec', -1],
    ['Arccot', -1],
    ['Arcosh', 0],
    ['Arcosh', -1],
    ['Arcosh', ['Rational', 1, 2]],
    ['Arcoth', 0],
  ];
  for (const input of inverses) {
    test(`evaluate ${JSON.stringify(input)} holds no π`, () => {
      const ce = new ComputeEngine();
      ce.pushScope();
      ce.declare('Pi', { value: 3 });
      const expr = ce.expr(input);
      const value = expr.evaluate();
      expect(value.json).toEqual(expr.json);
      expect(value.has('Pi')).toBe(false);
      // The value boxed again from its MathJSON is the same number
      const reboxed = ce.expr(value.json).N();
      expect(reboxed.re).toBeCloseTo(expr.N().re, 12);
      expect(reboxed.im).toBeCloseTo(expr.N().im, 12);
    });
  }

  test('a special value with no π is kept', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    expect(ce.expr(['Arcsin', 0]).evaluate().json).toBe(0);
    expect(ce.expr(['Arctan', 0]).evaluate().json).toBe(0);
    expect(ce.expr(['Arcosh', 1]).evaluate().json).toBe(0);
    expect(ce.expr(['Arcoth', 1]).evaluate().toString()).toBe('+oo');
  });

  test('without a user binding, the inverse functions keep their special values', () => {
    const ce = new ComputeEngine();
    expect(ce.expr(['Arcsin', 1]).evaluate().toString()).toBe('1/2 * pi');
    expect(ce.expr(['Arcosh', 0]).evaluate().toString()).toBe('i/2 * pi');
    expect(ce.expr(['Arcoth', 0]).evaluate().toString()).toBe('i/2 * pi');
  });

  // Other exact values built with the library constant (`ce.Pi`): the
  // argument of a negative number, the values at an infinite argument, the
  // conversion of degrees to radians, the exact complex roots. With a user
  // value of `Pi`, the value boxed again from its MathJSON must be the same
  // number, and is the value of the call computed with the library π.
  const pi = Math.PI;
  const builtWithPi: [Expression, re: number, im: number][] = [
    [['Argument', -1], pi, 0],
    [['Arg', -1], pi, 0],
    [['Argument', ['Complex', 0, 1]], pi / 2, 0],
    [['Argument', ['Add', ['Sqrt', 2], -5]], pi, 0],
    [['Degrees', 30], pi / 6, 0],
    [['Degrees', 180], pi, 0],
    [['Degrees', ['Sqrt', 2]], (Math.SQRT2 * pi) / 180, 0],
    [['DMS', 30, 15], (30.25 * pi) / 180, 0],
    [['SinIntegral', 'PositiveInfinity'], pi / 2, 0],
    [['CosIntegral', 'NegativeInfinity'], 0, pi],
    [['Arctan', 'PositiveInfinity'], pi / 2, 0],
    [['Arctan', 'NegativeInfinity'], -pi / 2, 0],
    [['Artanh', 'PositiveInfinity'], 0, -pi / 2],
    [['Arsech', 'PositiveInfinity'], 0, pi / 2],
    [['Arccot', 'NegativeInfinity'], pi, 0],
    [['Arcsec', 'PositiveInfinity'], pi / 2, 0],
    [['Arctan2', 1, 0], pi / 2, 0],
    [['Arctan2', 0, -1], pi, 0],
    [['Arctan2', 1, -1], (3 * pi) / 4, 0],
    [['Arctan2', 'PositiveInfinity', 'PositiveInfinity'], pi / 4, 0],
    [['EllipticK', 0], pi / 2, 0],
    [['EllipticE', 0], pi / 2, 0],
  ];
  for (const [input, re, im] of builtWithPi) {
    test(`evaluate ${JSON.stringify(input)} keeps its value through MathJSON`, () => {
      const ce = new ComputeEngine();
      ce.pushScope();
      ce.declare('Pi', { value: 3 });
      const value = ce.expr(input).evaluate();
      expect(value.has('Pi')).toBe(false);
      const reboxed = ce.expr(value.json).N();
      expect(reboxed.re).toBeCloseTo(re, 12);
      expect(reboxed.im).toBeCloseTo(im, 12);
      expect(value.N().re).toBeCloseTo(re, 12);
      expect(value.N().im).toBeCloseTo(im, 12);
    });
  }

  test('the exact complex roots keep their value through MathJSON', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    // The 7th roots of unity are not closed forms: the call stays symbolic
    const roots = ce.expr(['ComplexRoots', 1, 7]).evaluate();
    expect(roots.has('Pi')).toBe(false);
    const reboxed = ce.expr(roots.json).N();
    expect(reboxed.ops![1].re).toBeCloseTo(Math.cos((2 * Math.PI) / 7), 12);
    expect(reboxed.ops![1].im).toBeCloseTo(Math.sin((2 * Math.PI) / 7), 12);
    // Roots with no π are returned
    expect(ce.expr(['ComplexRoots', 1, 4]).evaluate().toString()).toBe(
      '[1,i,-1,-i]'
    );
  });

  // `canEnumerate` must give the same answer as the evaluate handler: a call
  // that stays symbolic is not an enumerable collection.
  test('the exact complex roots that stay symbolic are not enumerable', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    expect(ce.expr(['ComplexRoots', 1, 7]).isEnumerableCollection).toBe(false);
    expect(ce.expr(['ComplexRoots', -1, 7]).isEnumerableCollection).toBe(false);
    expect(
      ce
        .expr(['At', ['ComplexRoots', 1, 7], 1])
        .evaluate()
        .toString()
    ).toBe('At(ComplexRoots(1, 7), 1)');
    // Roots with no π: enumerable, and returned
    for (const [z, n] of [
      [-8, 3],
      [1, 4],
      [0, 7],
    ]) {
      const expr = ce.expr(['ComplexRoots', z, n]);
      expect(expr.isEnumerableCollection).toBe(true);
      expect(expr.evaluate().operator).toBe('List');
    }
    // Without a user binding of `Pi`, the 7th roots of unity are enumerable
    expect(
      new ComputeEngine().expr(['ComplexRoots', 1, 7]).isEnumerableCollection
    ).toBe(true);
    // In degrees the angles hold no π (`cos(360/7)`): enumerable
    const deg = new ComputeEngine();
    deg.angularUnit = 'deg';
    deg.pushScope();
    deg.declare('Pi', { value: 3 });
    expect(deg.expr(['ComplexRoots', 1, 7]).isEnumerableCollection).toBe(true);
    expect(deg.expr(['ComplexRoots', 1, 7]).evaluate().operator).toBe('List');
  });

  test('e^{iθ} in degrees keeps its value through MathJSON', () => {
    const ce = new ComputeEngine();
    ce.angularUnit = 'deg';
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    for (const input of ['e^{i\\pi}', 'e^{2i}']) {
      const expr = ce.parse(input);
      const value = expr.evaluate();
      expect(value.has('Pi')).toBe(false);
      const reboxed = ce.expr(value.json).N();
      expect(reboxed.re).toBeCloseTo(expr.N().re, 12);
      expect(reboxed.im).toBeCloseTo(expr.N().im, 12);
    }
    // `e^{iπ}` is `e^{3i}`: `π` is the user value 3
    expect(ce.parse('e^{i\\pi}').N().re).toBeCloseTo(Math.cos(3), 12);
  });

  test('ce.Pi times an exact 0 is 0', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    expect(ce.Pi.mul(ce.Zero).json).toBe(0);
    expect(ce.Pi.mul(0).json).toBe(0);
    expect(ce.Zero.mul(ce.Pi.div(2)).json).toBe(0);
    // The user variable `Pi` has a value: `0·Pi` is held, as for any
    // variable with a value
    expect(ce.symbol('Pi').mul(0).toString()).toBe('0pi');
  });

  test('without a user binding, the values built with π are unchanged', () => {
    const ce = new ComputeEngine();
    const cases: [Expression, string][] = [
      [['Argument', -1], 'pi'],
      [['Argument', ['Complex', 0, 1]], '1/2 * pi'],
      [['Degrees', 30], '1/6 * pi'],
      [['DMS', 30, 15], '121/720 * pi'],
      [['SinIntegral', 'PositiveInfinity'], '1/2 * pi'],
      [['CosIntegral', 'NegativeInfinity'], 'i * pi'],
      [['Arctan', 'PositiveInfinity'], '1/2 * pi'],
      [['Artanh', 'PositiveInfinity'], '-i/2 * pi'],
      [['Arccot', 'NegativeInfinity'], 'pi'],
      [['Arctan2', 1, -1], '3/4 * pi'],
      [['Arctan2', 'PositiveInfinity', 'PositiveInfinity'], '1/4 * pi'],
    ];
    for (const [input, expected] of cases)
      expect(ce.expr(input).evaluate().toString()).toBe(expected);
    expect(ce.expr(['ComplexRoots', 1, 7]).evaluate().ops![1].toString()).toBe(
      'i * sin(2/7 * pi) + cos(2/7 * pi)'
    );
    expect(ce.Pi.mul(0).json).toBe(0);
    const deg = new ComputeEngine();
    deg.angularUnit = 'deg';
    expect(deg.parse('e^{2i}').evaluate().toString()).toBe(
      'i * sin(360 / pi) + cos(360 / pi)'
    );
  });
});

// The special values of `LogGamma` and `ClausenCl`, and the periodic roots of
// `Solve` over a bounded domain, hold π. With a user value of `Pi`, they
// must not read the name `Pi` as π, and must not return an exact value that
// holds the library π.
describe('A USER BINDING OF Pi IN SPECIAL VALUES AND SOLVE', () => {
  test('LogGamma(1/2) stays symbolic', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    const expr = ce.expr(['LogGamma', ['Rational', 1, 2]]);
    const value = expr.evaluate();
    // It was ln(3)/2: the name `Pi` was boxed and read as the user value
    expect(value.json).toEqual(expr.json);
    expect(value.has('Pi')).toBe(false);
    expect(ce.expr(value.json).N().re).toBeCloseTo(Math.log(Math.PI) / 2, 12);
  });

  test('ClausenCl of the user Pi is not a value at π', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    // Cl₂(3) = Σ sin(3k)/k² ≈ 0.0980262, not Cl₂(π) = 0
    const atPi = ce.expr(['ClausenCl', 2, 'Pi']);
    expect(atPi.evaluate().toString()).toBe('ClausenCl(2, 3)');
    expect(atPi.N().re).toBeCloseTo(0.0980262093913, 10);
    // Cl₂(3/2) ≈ 0.9392186, not Cl₂(π/2) = Catalan's constant
    const atHalfPi = ce.expr([
      'ClausenCl',
      2,
      ['Multiply', ['Rational', 1, 2], 'Pi'],
    ]);
    expect(atHalfPi.evaluate().toString()).toBe('ClausenCl(2, 3/2)');
    expect(atHalfPi.N().re).toBeCloseTo(0.939218592754, 10);
  });

  // The roots of a periodic equation in a bounded interval are its principal
  // roots plus multiples of a period that holds the library π. With a user
  // value of `Pi`, that list was built with a period of 3 (`2·Pi`), so only
  // the principal roots were kept: `sin(x) = 0` in [0, 10] gave `[0]`. The
  // solver now runs with the library `Pi` (CE-1784), so the roots are those
  // of the library π, and their MathJSON names it `["Module", "Pi"]`.
  const periodic: [Expression, number[]][] = [
    [['Equal', ['Sin', 'x'], 0], [0, 1, 2, 3].map((k) => k * Math.PI)],
    [
      ['Equal', ['Sin', ['Multiply', 2, 'x']], 1],
      [0, 1, 2].map((k) => Math.PI / 4 + k * Math.PI),
    ],
    [
      ['Equal', ['Tan', 'x'], 1],
      [0, 1, 2].map((k) => Math.PI / 4 + k * Math.PI),
    ],
    [
      ['Equal', ['Add', ['Sin', 'x'], ['Cos', 'x']], 0],
      [0, 1, 2].map((k) => (3 * Math.PI) / 4 + k * Math.PI),
    ],
  ];
  for (const [eq, roots] of periodic) {
    test(`Solve ${JSON.stringify(eq)} over an interval gives the roots of the library π`, () => {
      const ce = new ComputeEngine();
      ce.pushScope();
      ce.declare('Pi', { value: 3 });
      const value = ce
        .expr(['Solve', eq, ['Element', 'x', ['Interval', 0, 10]]])
        .evaluate();
      expect(value.operator).toBe('List');
      const values = (v: typeof value) =>
        v.ops!.map((r) => r.N().re).sort((a, b) => a - b);
      expect(values(value)).toHaveLength(roots.length);
      values(value).forEach((r, i) => expect(r).toBeCloseTo(roots[i], 12));
      // Read back in the scope of the user `Pi`, the roots keep their values
      values(ce.expr(value.json)).forEach((r, i) =>
        expect(r).toBeCloseTo(roots[i], 12)
      );
    });
  }

  test('Solve over an integer range enumerates the domain', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Pi', { value: 3 });
    const value = ce
      .expr([
        'Solve',
        ['Equal', ['Sin', 'x'], 0],
        ['Element', 'x', ['Range', 0, 20]],
      ])
      .evaluate();
    expect(value.toString()).toBe('[0]');
  });

  test('without a user binding, the values are unchanged', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .expr(['LogGamma', ['Rational', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('1/2 * ln(pi)');
    expect(ce.expr(['ClausenCl', 2, 'Pi']).evaluate().toString()).toBe('0');
    expect(
      ce
        .expr(['ClausenCl', 2, ['Multiply', ['Rational', 1, 2], 'Pi']])
        .evaluate()
        .toString()
    ).toBe('"CatalanConstant"');
    expect(
      ce
        .expr([
          'Solve',
          ['Equal', ['Sin', 'x'], 0],
          ['Element', 'x', ['Interval', 0, 10]],
        ])
        .evaluate()
        .toString()
    ).toBe('[0,pi,2pi,3pi]');
  });
});

// CE-4087. `ImaginaryUnit`, `NaN` and the infinities are read as numbers only
// when the symbol is bound to the library constant: a variable of that name is
// computed as any other variable.
describe('A VARIABLE NAMED ImaginaryUnit, NaN OR AN INFINITY', () => {
  const names = [
    'ImaginaryUnit',
    'NaN',
    'PositiveInfinity',
    'NegativeInfinity',
    'ComplexInfinity',
  ];

  test.each(names)('the parameter %s', (v) => {
    const ce = new ComputeEngine();
    const at = (body: Expression, x: Expression) =>
      ce
        .box(['Apply', ['Function', body, v], x])
        .evaluate()
        .toString();
    expect(at(['Exp', ['Multiply', 'Pi', v]], 1)).toBe('e^(pi)');
    expect(at(['Add', ['Multiply', 3, v], v], 2)).toBe('8');
    expect(
      at(['Determinant', ['List', ['List', v, 1], ['List', 2, 3]]], 7)
    ).toBe('19');
  });

  // The value of each expression is that of the same expression in `x`.
  test.each(names)('the declared variable %s', (v) => {
    const values = (name: string) => {
      const ce = new ComputeEngine();
      ce.declare(name, 'real');
      const matrix: Expression = ['List', ['List', name, 1], ['List', 2, 3]];
      const free = (
        [
          ['Add', ['Multiply', 3, name], name],
          ['Determinant', matrix],
          ['Transpose', matrix],
          ['Factor', ['Subtract', ['Power', name, 2], 1]],
          ['Sqrt', name],
          ['Exp', ['Multiply', 'Pi', name]],
        ] as Expression[]
      ).map((x) =>
        ce
          .box(x)
          .evaluate()
          .subs({ [name]: 5 })
          .N()
          .toString()
      );
      ce.assign(name, 5);
      return [...free, ce.symbol(name).valueOf()];
    };
    expect(values(v)).toEqual(values('x'));
    expect(values(v).at(-1)).toBe(5);
  });

  test('an engine without the library that defines the constant', () => {
    const ce = new ComputeEngine({ libraries: ['core'] });
    expect(ce.box(['Multiply', 2, 'NaN']).operator).toBe('Multiply');
    expect(ce.symbol('NaN').valueOf()).toBe(NaN);
    ce.declare('NaN', 'real');
    ce.assign('NaN', 5);
    expect(ce.symbol('NaN').valueOf()).toBe(5);
  });

  test('a bound named PositiveInfinity of the integral of a Boole', () => {
    const ce = new ComputeEngine();
    const e: Expression = [
      'Integrate',
      ['Function', ['Boole', ['Less', 'y', 'x']], 'x', 'y'],
      ['Limits', 'x', 0, 1],
      ['Limits', 'y', 0, 'PositiveInfinity'],
    ];
    expect(ce.box(e).evaluate().toString()).toBe('1/2');
    ce.declare('PositiveInfinity', 'real');
    expect(ce.box(e).evaluate().operator).toBe('Integrate');
  });

  // Compiled code declines an order or a depth that is not a constant, as it
  // does for a variable of any other name.
  test.each(['Norm', 'Flatten'])('the compiled %s of a variable', (op) => {
    const ce = new ComputeEngine();
    const e: Expression = [
      op,
      ['List', ['List', 1, 2], ['List', 3, 4]],
      'PositiveInfinity',
    ];
    if (op === 'Norm') e[1] = ['List', 3, 4];
    expect(compile(ce.box(e), { fallback: false }).run!({})).toEqual(
      op === 'Norm' ? 4 : [1, 2, 3, 4]
    );
    ce.declare('PositiveInfinity', 'integer');
    expect(() => compile(ce.box(e), { fallback: false })).toThrow(
      `Could not compile: ${op}`
    );
  });

  test('without a user binding, the names are the constants', () => {
    const ce = new ComputeEngine();
    const cases: [Expression, string][] = [
      [['Power', 'ImaginaryUnit', 2], '-1'],
      [['Exp', ['Multiply', 'ImaginaryUnit', 'Pi']], '-1'],
      [['Multiply', 2, 'NaN'], 'NaN'],
      [['Multiply', 2, 'NegativeInfinity'], '-oo'],
      [['Exp', 'NegativeInfinity'], '0'],
    ];
    for (const [input, expected] of cases)
      expect(ce.box(input).evaluate().toString()).toBe(expected);
    expect(ce.symbol('NaN').valueOf()).toBe(NaN);
    expect(ce.symbol('PositiveInfinity').valueOf()).toBe(Infinity);
  });
});

// A `Declare` in a block stores its value with each symbol that reads a
// local of the block replaced by the value of that local. A result that the
// engine built with the library π holds a symbol bound to the library constant, and
// the evaluation of that symbol reads the constant, not a block local named
// `Pi`. So the stored value keeps the library π.
describe('CE-103: A BLOCK LOCAL NAMED Pi AND A RESULT BUILT WITH π', () => {
  const sum: Expression = [
    'Sum',
    ['Divide', 1, ['Power', 'n', 2]],
    ['Limits', 'n', 1, 'PositiveInfinity'],
  ];
  const localPi: Expression[] = [['Declare', 'Pi', "'real'", 3]];

  test('an assigned closed form keeps the library π', () => {
    const ce = new ComputeEngine();
    const value = ce
      .box(['Block', ...localPi, ['Declare', 's', "'unknown'", sum], 's'])
      .evaluate();
    expect(value.toString()).toBe('1/6 * pi^2');
    expect(value.N().re).toBeCloseTo(Math.PI ** 2 / 6, 12);
  });

  test('a declared value keeps the library π', () => {
    const ce = new ComputeEngine();
    const value = ce
      .box(['Block', ...localPi, ['Declare', 's', "'real'", sum], ['N', 's']])
      .evaluate();
    expect(value.re).toBeCloseTo(Math.PI ** 2 / 6, 12);
  });

  test('the stored value combines with the local Pi', () => {
    const ce = new ComputeEngine();
    const value = ce
      .box([
        'Block',
        ...localPi,
        ['Declare', 's', "'unknown'", sum],
        ['Multiply', 's', 'Pi'],
      ])
      .evaluate();
    expect(value.N().re).toBeCloseTo((3 * Math.PI ** 2) / 6, 12);
  });

  const quotePi: Expression = ['Hold', ['List', 'Pi', ['Evaluate', 'Pi']]];
  test('only Evaluate reads the local Pi at the assignment', () => {
    const ce = new ComputeEngine();
    const value = ce
      .box([
        'Block',
        ...localPi,
        ['Declare', 's', "'unknown'", quotePi],
        ['Assign', 'Pi', 4],
        's',
      ])
      .evaluate();
    expect(value.json).toEqual(['Hold', ['List', 'Pi', 3]]);
  });

  test('an assigned closed form keeps the library π, asynchronously', async () => {
    const ce = new ComputeEngine();
    const value = await ce
      .box(['Block', ...localPi, ['Declare', 's', "'unknown'", sum], 's'])
      .evaluateAsync();
    expect(value.toString()).toBe('1/6 * pi^2');
    expect(value.N().re).toBeCloseTo(Math.PI ** 2 / 6, 12);
  });

  test('only Evaluate reads the local Pi at the assignment, asynchronously', async () => {
    const ce = new ComputeEngine();
    const value = await ce
      .box([
        'Block',
        ...localPi,
        ['Declare', 's', "'unknown'", quotePi],
        ['Assign', 'Pi', 4],
        's',
      ])
      .evaluateAsync();
    expect(value.json).toEqual(['Hold', ['List', 'Pi', 3]]);
  });

  // Control: a CONSTANT block local is a constant definition too. On the
  // asynchronous route the scope of the block is run with a copy of each
  // binding (an activation), so the occurrence and the binding found in the
  // scope chain are two objects that denote the same binding. Evaluate
  // still reads its value.
  const constantLocal: Expression = [
    'Block',
    [
      'Declare',
      'c',
      "'real'",
      5,
      ['Dictionary', ['KeyValuePair', 'constant', 'True']],
    ],
    ['Declare', 's', "'unknown'", ['Hold', ['List', 'c', ['Evaluate', 'c']]]],
    's',
  ];

  test('a constant block local is read at the assignment', () => {
    const ce = new ComputeEngine();
    expect(ce.box(constantLocal).evaluate().json).toEqual([
      'Hold',
      ['List', 'c', 5],
    ]);
  });

  test('a constant block local is read at the assignment, asynchronously', async () => {
    const ce = new ComputeEngine();
    const value = await ce.box(constantLocal).evaluateAsync();
    expect(value.json).toEqual(['Hold', ['List', 'c', 5]]);
  });
});

// CE-4339. The canonical form of `Exp(u)` is a power whose base is the library
// constant, also where a variable is named `ExponentialE`. A power of that
// variable is not a power of the constant.
describe('A VARIABLE NAMED ExponentialE', () => {
  const V = 'ExponentialE';

  test('the witness of CE-4339, as written', () => {
    const ce = new ComputeEngine();
    const f: Expression = [
      'Function',
      ['Exp', ['Multiply', 2, 'ExponentialE']],
      'ExponentialE',
    ];
    const value = ce.box(['Apply', f, 1]).evaluate();
    expect(value.toString()).toBe('e^2');
    expect(value.N().re).toBeCloseTo(Math.exp(2), 12);
    const g = ce.box(['Integrate', f, ['Limits', 'ExponentialE', 0, 1]]);
    expect(g.evaluate().toString()).toBe('-1/2 + 1/2 * e^2');
    expect(g.N().toString()).toMatch(/^3\.19452804946532/);

    ce.pushScope();
    ce.declare('ExponentialE', 'real');
    const power = ce.box(['Power', 'ExponentialE', ['Ln', 3]]).evaluate();
    expect(power.json).toEqual(['Power', 'ExponentialE', ['Ln', 3]]);
    expect(
      ce
        .box(['Exp', ['Ln', 3]])
        .evaluate()
        .toString()
    ).toBe('3');
  });

  test('the MathJSON of Exp names the constant', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Function', ['Exp', V], V]);
    expect(f.json).toEqual([
      'Function',
      ['Block', ['Power', ['Module', V], V]],
      V,
    ]);
    expect(ce.box(['Apply', f.json, 2]).evaluate().toString()).toBe('e^2');
    // Where no variable hides the constant, the form does not change.
    expect(ce.box(['Exp', 'x']).json).toEqual(['Power', V, 'x']);
  });

  // The value of each expression is that of the same expression in `x`.
  const formulas: [string, (v: string) => Expression][] = [
    ['Exp(v)', (v) => ['Exp', v]],
    ['Exp(1) v', (v) => ['Multiply', ['Exp', 1], v]],
    ['v / Exp(1)', (v) => ['Divide', v, ['Exp', 1]]],
    ['v^Exp(1)', (v) => ['Power', v, ['Exp', 1]]],
    ['v^v', (v) => ['Power', v, v]],
    ['Ln(v)', (v) => ['Ln', v]],
    ['Exp(Exp(v))', (v) => ['Exp', ['Exp', v]]],
    ['Cosh(v)', (v) => ['Cosh', v]],
  ];
  const operators: [string, (body: Expression, v: string) => Expression][] = [
    ['Apply', (b, v) => ['Apply', ['Function', b, v], 3]],
    ['Map', (b, v) => ['Map', ['Function', b, v], ['List', 1, 2, 3]]],
    ['Derivative', (b, v) => ['Apply', ['Derivative', ['Function', b, v]], 3]],
    ['Simplify', (b, v) => ['Apply', ['Function', ['Simplify', b], v], 3]],
    ['Limit', (b, v) => ['Limit', ['Function', b, v], 2]],
    ['NLimit', (b, v) => ['NLimit', ['Function', b, v], 2]],
    [
      'Integrate',
      (b, v) => ['Integrate', ['Function', b, v], ['Limits', v, 1, 2]],
    ],
    ['Sum', (b, v) => ['Sum', b, ['Limits', v, 1, 4]]],
    [
      'Series',
      (b, v) => [
        'Apply',
        ['Function', ['Normal', ['Series', b, v, 1, 3]], v],
        2,
      ],
    ],
  ];
  test.each(operators)('%s', (_name, operator) => {
    const ce = new ComputeEngine();
    // The numbers of a value: a number, a measurement or a list of these. Any
    // other expression fails the test.
    const numbers = (x: any): number[] => {
      if (x.isCollection) return [...x.each()].flatMap(numbers);
      const value = x.operator === 'Measurement' ? x.op1.re : x.re;
      if (!Number.isFinite(value)) throw new Error(`Not a number: ${x}`);
      return [value];
    };
    const values = (v: string): number[][] =>
      formulas.flatMap(([, formula]) => {
        const expr = ce.box(operator(formula(v), v));
        return [numbers(expr.N()), numbers(expr.evaluate().N())];
      });
    const x = values('x');
    const e = values(V);
    x.forEach((list, i) => {
      expect(e[i].length).toBe(list.length);
      list.forEach((n, j) =>
        expect((e[i][j] - n) / (1 + Math.abs(n))).toBeCloseTo(0, 9)
      );
    });
  });

  // The polynomial arithmetic makes its symbols by name.
  test('Cancel and Together', () => {
    const E1: Expression = ['Exp', 1];
    const values = (v: string): number[] => {
      const ce = new ComputeEngine();
      ce.pushScope();
      ce.declare(v, 'real');
      ce.declare('y', 'real');
      const quotients: Expression[] = [
        [
          'Divide',
          ['Subtract', ['Square', v], ['Multiply', v, E1]],
          ['Add', v, E1],
        ],
        [
          'Divide',
          ['Subtract', ['Multiply', v, 'y'], v],
          ['Subtract', ['Multiply', E1, 'y'], E1],
        ],
        [
          'Divide',
          ['Subtract', ['Square', 'y'], ['Square', v]],
          ['Subtract', 'y', E1],
        ],
      ];
      const results = quotients.flatMap((q) => [
        ce.box(['Together', q]).evaluate(),
        ce.box(['Cancel', q, v]).evaluate(),
      ]);
      ce.assign(v, 3);
      ce.assign('y', 2);
      return results.map((r) => r.N().re);
    };
    const x = values('x');
    values(V).forEach((n, i) => expect(n).toBeCloseTo(x[i], 10));
  });

  test('a series or a limit at a point named as the new name of the variable', () => {
    const ce = new ComputeEngine();
    const at = ce.box([
      'Normal',
      ['Series', ['Square', V], V, 'ExponentialE_1', 1],
    ]);
    // a^2 + 2a(v - a) at a = 5, v = 7
    const f = ce.box([
      'Apply',
      ['Function', at.evaluate().json, V, 'ExponentialE_1'],
      7,
      5,
    ]);
    expect(f.evaluate().re).toBe(45);
    expect(
      ce
        .box(['Limit', ['Function', ['Add', 'Pi', 1], 'Pi'], 'Pi_1'])
        .evaluate()
        .isSame(ce.box(['Add', 'Pi_1', 1]))
    ).toBe(true);
  });

  // The result is a formula in `Pi`, taken at the value of `Pi`.
  test('an integral in Pi keeps the part that has a closed form', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'Integrate',
          ['Add', 'Pi', ['Exp', ['Sin', ['Exp', 'Pi']]]],
          'Pi',
        ])
        .evaluate()
        .toString()
    ).toBe('(("Pi_1") => int(e^(sin(e^("Pi_1"))) d"Pi_1"))|_(pi) + 1/2 * pi^2');
  });

  test('compiled code', () => {
    const ce = new ComputeEngine();
    const f = compile(
      ce.box(['Function', ['Add', ['Exp', V], ['Multiply', 10, V]], V])
    );
    expect(f.success).toBe(true);
    expect((f.run as any)(2)).toBeCloseTo(Math.exp(2) + 20, 12);
  });
});
