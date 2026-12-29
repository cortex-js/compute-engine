import { ComputeEngine, isFunction } from '../../../../src/compute-engine.js';
import type { Expression } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

// The variable of each limit of an integral is written once, in the canonical
// form (`nameIntegralLimits()`, `boxed-expression/binding-sites.ts`).

const NONE = 'Nothing';
const limits = (v: string, ...bounds: unknown[]) => ['Limits', v, ...bounds];
const literal = (body: unknown, ...params: unknown[]) => [
  'Function',
  body,
  ...params,
];
const xy = ['Multiply', 'x', 'y'];

const box = (
  json: unknown,
  values: Record<string, number> = {}
): Expression => {
  const ce = new ComputeEngine();
  for (const [name, value] of Object.entries(values)) ce.assign(name, value);
  return ce.box(json as Parameters<ComputeEngine['box']>[0]);
};

/** The variables that the limits of the integral `e` name. */
const variables = (e: Expression) =>
  (e.json as unknown[][])
    .slice(1)
    .map((l) => l[1])
    .slice(1);

describe('the canonical form names the variable of each limit', () => {
  test.each([
    [
      'a formula of two variables',
      ['Integrate', xy, limits(NONE, 0, 1), limits(NONE, 0, 2)],
      ['x', 'y'],
    ],
    [
      'a function literal, in the order of its parameters',
      [
        'Integrate',
        literal(xy, 'y', 'x'),
        limits(NONE, 0, 1),
        limits(NONE, 0, 2),
      ],
      ['y', 'x'],
    ],
    [
      'the parameter that no other limit names',
      [
        'Integrate',
        literal(xy, 'x', 'y'),
        limits(NONE, 0, 1),
        limits('x', 0, 1),
      ],
      ['y', 'x'],
    ],
    [
      'more limits than parameters',
      ['Integrate', literal('x', 'x'), limits(NONE, 0, 1), limits(NONE, 0, 2)],
      ['x', NONE],
    ],
  ])('%s', (_, json, expected) => {
    const e = box(json);
    expect(variables(e)).toEqual(expected);
    // The form reads back as the same integral.
    expect(e.isSame(e.engine.box(e.json))).toBe(true);
  });

  // `docs/SCOPING-MODEL.md`, "Operators that expect a function".
  test.each([
    [['Sqrt', 'x'], [0, 1], 'Integrate((x) => sqrt(x), 0, 1)'],
    [['Sin', 'x'], [NONE, NONE], 'Integrate((x) => sin(x))'],
    [['Power', '_', 2], [0, 1], 'Integrate((_) => _^2, 0, 1)'],
    ['x', [0, 1], 'Integrate(x, 0, 1)'],
    [
      literal(['Sqrt', 'x'], ['Typed', 'x', "'real'"]),
      [0, 1],
      'Integrate((x) => sqrt(x), 0, 1)',
    ],
  ])(
    'one limit with no variable: %j is read as a function',
    (body, bounds, expected) => {
      const e = box(['Integrate', body, limits(NONE, ...bounds)]);
      expect(e.toString()).toBe(expected);
      expect(e.isSame(e.engine.box(e.json))).toBe(true);
    }
  );

  // The parameters of a function are its own: the bounds stay beside it.
  test.each([
    [
      'a typed parameter',
      ['Typed', 'x', "'real'"],
      limits(NONE, 0, 1),
      'Integrate((x) => sqrt(x), 0, 1)',
    ],
    [
      'bounds in a Range',
      'x',
      ['Range', 0, 1],
      'Integrate((x) => sqrt(x), 0, 1)',
    ],
  ])('a function with bounds: %s', (_, parameter, bounds, expected) => {
    const e = box(['Integrate', literal(['Sqrt', 'x'], parameter), bounds]);
    expect(e.toString()).toBe(expected);
    expect(e.isSame(e.engine.box(e.json))).toBe(true);
    expect(e.evaluate().toString()).toBe('2/3');
  });

  test('an integral that waits for the value of a parameter', () => {
    const e = box([
      'Function',
      ['Integrate', literal(['Multiply', 'c', 't'], 't'), limits(NONE, 0, 1)],
      'c',
    ]);
    expect(e.toString()).toBe('(c) => Integrate((t) => c * t, 0, 1)');
    expect(e.engine.function('Apply', [e, 6]).evaluate().toString()).toBe('3');
  });

  test('a user definition of Integrate keeps its operands', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('Integrate', { signature: '(any*) -> number', lazy: true });
    const e = ce.box([
      'Integrate',
      literal('x', 'x'),
      ['Limits', NONE, 0, 1],
    ] as Parameters<ComputeEngine['box']>[0]);
    expect(JSON.stringify(e.json)).toContain('["Limits","Nothing",0,1]');
  });

  test.each([
    [
      '\\int_0^1 \\sqrt{x}\\,dx',
      '\\int_{0}^{1}\\!\\sqrt{x}\\, \\differentialD x',
    ],
    ['\\int \\sin(x)dx', '\\int\\!\\sin(x)\\, \\differentialD x'],
    // CE-4802: this had parentheses and a semicolon.
    [
      '\\int_0^1\\int_0^1 xy\\,dx\\,dy',
      '\\int_{0}^{1}\\!\\int_{0}^{1}\\!xy\\, \\differentialD x\\, \\differentialD y',
    ],
    // An integral sign with no differential is ambiguous in a sum.
    [
      '\\int_0^1 \\sqrt{x}',
      '\\operatorname{Integrate}(x\\mapsto\\sqrt{x}, 0, 1)',
    ],
    ['\\int \\sin(x)', '\\operatorname{Integrate}(x\\mapsto\\sin(x))'],
  ])('the LaTeX of %s', (latex, expected) => {
    const ce = new ComputeEngine();
    const e = ce.parse(latex);
    expect(e.latex).toBe(expected);
    expect(ce.parse(expected).isSame(e)).toBe(true);
  });
});

// The bound `x` of the inner integral is the variable of the outer one, also
// when the inner integral has a variable of the same name.
test.each([
  '\\int_0^1\\int_0^x \\sqrt{x}',
  '\\int_0^1\\int_0^x \\sqrt{x}\\,dx\\,dx',
  '\\int_0^1\\int_0^x e^{xy}\\,dy\\,dx',
  '\\int_0^2\\int_0^x xy\\,dy\\,dx',
])('%s is the same integral when it is read back', (latex) => {
  const ce = new ComputeEngine();
  const e = ce.parse(latex);
  expect(ce.parse(latex).isSame(e)).toBe(true);
  expect(ce.box(e.json).isSame(e)).toBe(true);
  expect(ce.parse(e.latex).isSame(e)).toBe(true);
});

// The bound `y` of the first clause is the parameter `y` of the function, and not the index of
// the second clause.
test.each([
  ['Integrate', literal(1, 'x', 'y'), limits(NONE, 0, 'y'), limits(NONE, 0, 3)],
  ['Integrate', literal(1, 'x', 'y'), limits('x', 0, 'y'), limits('y', 0, 3)],
  [
    'Comprehension',
    ['Tuple', 'x', 'y'],
    ['Element', 'x', ['Range', 1, 'y']],
    ['Element', 'y', ['Range', 1, 3]],
  ],
  // The point `y` is outside the scope of the variable of the series.
  ['Series', ['Sin', 'y'], 'y', 'y', 3],
])('a %s that reads the parameter with the name of its variable', (...json) => {
  const ce = new ComputeEngine();
  const make = () =>
    ce.box(literal(json, 'y') as Parameters<ComputeEngine['box']>[0]);
  expect(make().isSame(make())).toBe(true);
});

test('a bound with another binding is another integral', () => {
  // The two sums have the same MathJSON. The bound `x` of the integral is the
  // index of the sum in the first one, and the global `x` in the second one.
  const ce = new ComputeEngine();
  const integral = [
    'Integrate',
    literal(['Sqrt', 'x'], 'x'),
    limits('x', 0, 'x'),
  ];
  const sum = ce.box(['Sum', integral, limits('x', 1, 3)] as Parameters<
    ComputeEngine['box']
  >[0]);
  if (!isFunction(sum)) throw new Error('expected a sum');
  const inner = ce.box(integral as Parameters<ComputeEngine['box']>[0]);
  const other = ce._fn('Sum', [inner, sum.ops[1]], { scope: sum.localScope });
  expect(other.json).toEqual(sum.json);
  expect(other.isSame(sum)).toBe(false);
  expect(sum.isSame(other)).toBe(false);
});

describe('the scope of an integral binds a variable that no limit wrote', () => {
  // The parameters of a function are its own, and a bound is an ordinary
  // argument: the names of the parameters do not change the value.
  test.each([
    ['a function', literal(xy, 'x', 'y')],
    ['a function with other names', literal(['Multiply', 's', 't'], 's', 't')],
    ['an expression read as a function', xy],
  ])('and not in the bound of a later limit: %s', (_, f) => {
    const json = ['Integrate', f, limits(NONE, 0, 1), limits(NONE, 0, 'x')];
    expect(box(json).freeVariables).toEqual(['x']);
    expect(box(json, { x: 2, y: 7 }).evaluate().json).toBe(1);
    expect(box(json, { x: 5, y: 7 }).N().re).toBeCloseTo(25 / 4);
  });

  // CE-4091: the bound was read as the variable of the inner limit.
  test('and not in the bound of an earlier limit', () => {
    const json = [
      'Integrate',
      literal(1, 'x', 'y'),
      limits(NONE, 0, 'y'),
      limits('y', 0, 3),
    ];
    expect(box(json).freeVariables).toEqual(['y']);
    expect(box(json, { y: 5 }).evaluate().re).toBe(15);
    expect(box(json, { y: 5 }).N().re).toBeCloseTo(15);
  });

  test('also when the name of the inner variable is a constant', () => {
    const integral = (ce: ComputeEngine, k: string) =>
      ce.box([
        'Integrate',
        literal(1, 'x', k),
        limits(NONE, 0, k),
        limits(k, 0, 3),
      ] as Parameters<ComputeEngine['box']>[0]);
    const ce = new ComputeEngine();
    ce.declare('k', { value: 5, isConstant: true });
    expect(integral(ce, 'k').evaluate().re).toBe(15);
    expect(integral(ce, 'k').N().re).toBeCloseTo(15);
    // The limits have two spellings.
    const mixed = ce.box([
      'Integrate',
      literal(1, 'i', 'y'),
      limits(NONE, 0, 1),
      'y',
      0,
      'i',
    ] as Parameters<ComputeEngine['box']>[0]);
    expect(mixed.evaluate().json).toEqual(['Rational', 1, 2]);
    expect(integral(ce, 'Pi').N().re).toBeCloseTo(3 * Math.PI);
  });
});

// The bound `x` is the global `x`, which is 5, with the variable named or not.
describe.each(['x', NONE])('a bound with the variable name (limit %s)', (v) => {
  const value = (body: unknown, numeric: boolean) => {
    const e = box(['Integrate', literal(body, 'x'), limits(v, 0, 'x')], {
      x: 5,
    });
    return numeric ? e.N() : e.evaluate();
  };
  for (const numeric of [false, true]) {
    const by = numeric ? 'N()' : 'evaluate()';
    test(`a formula and a constant, ${by}`, () => {
      expect(value(['Multiply', 2, 'x'], numeric).re).toBeCloseTo(25);
      expect(value(3, numeric).re).toBeCloseTo(15);
    });
    // CE-4008: the bound kept the symbol `x`.
    test.each(['List', 'Tuple'])(`a %s, ${by}`, (head) => {
      const e = value([head, 1, ['Multiply', 2, 'x']], numeric);
      expect((e as { ops?: Expression[] }).ops?.map((x) => x.re)).toEqual([
        expect.closeTo(5),
        expect.closeTo(25),
      ]);
    });
  }
});

describe('a bound is evaluated once, in the caller', () => {
  test.each([
    ['a formula', ['Multiply', 2, 'x']],
    ['a list', ['List', 1, 'x']],
    ['a tuple', ['Tuple', 1, 'x']],
    ['a formula with a kink', ['Abs', ['Subtract', 'x', 1]]],
    ['no value', 'NaN'],
  ])('the integrand is %s', (_, body) => {
    for (const method of ['evaluate', 'N'] as const) {
      const ce = new ComputeEngine();
      let count = 0;
      ce.declare('tick', {
        signature: '(number) -> number',
        evaluate: ([x]) => {
          count += 1;
          return x;
        },
      });
      ce.assign('a', 3);
      ce.box([
        'Integrate',
        literal(body, 'x'),
        limits('x', 0, ['tick', 'a']),
      ] as Parameters<ComputeEngine['box']>[0])[method]();
      expect(count).toBe(1);
    }
  });

  // CE-4381: the exact value kept the name `x`.
  test('a variable that gets its value after the integral is written', () => {
    const ce = new ComputeEngine();
    const e = ce.parse('\\int_0^{x+1} x\\,dx');
    ce.assign('x', 5);
    expect(e.evaluate().re).toBe(18);
    expect(e.N().re).toBeCloseTo(18);
  });

  // The bound of the inner limit is a formula in the variable of the outer one,
  // and so are the formulas that it reads.
  test.each([
    ['a', ['Subtract', 1, 'x'], '1/2'],
    ['a', 'x', '1/2'],
    [['Add', 'x', 'a'], 'x', '1'],
  ])('the bound %j with a := %j', (bound, a, expected) => {
    for (const x of [undefined, 5]) {
      const ce = new ComputeEngine();
      ce.assign('a', ce.box(a as Parameters<ComputeEngine['box']>[0]));
      if (x !== undefined) ce.assign('x', x);
      const e = ce.box([
        'Integrate',
        literal(1, 'x', 'y'),
        limits('x', 0, 1),
        limits('y', 0, bound),
      ] as Parameters<ComputeEngine['box']>[0]);
      expect(e.evaluate().toString()).toBe(expected);
    }
  });

  test('an exact constant stays exact', () => {
    const e = box([
      'Integrate',
      literal(1, 'x', 'Pi'),
      limits('x', 0, 'Pi'),
      limits('Pi', 0, 3),
    ]);
    expect(e.evaluate().json).toEqual(['Multiply', 3, 'Pi']);
  });

  // A bound is an ordinary argument: the result holds its value.
  test('an integral with no closed form holds the values of its bounds', () => {
    for (const bound of ['a', 'x', ['Subtract', 'x', 0]]) {
      const e = box(
        ['Integrate', literal(['Power', 'x', 'x'], 'x'), limits('x', 1, bound)],
        { a: 5, x: 5 }
      );
      const value = e.evaluate();
      expect(JSON.stringify(value.json)).toContain('["Limits","x",1,5]');
      const before = e.N().re;
      e.engine.assign('x', 2);
      e.engine.assign('a', 2);
      expect(value.N().re).toBeCloseTo(before);
    }
  });

  test('a bound with an effect does not run again after a decline', async () => {
    const ce = new ComputeEngine();
    let count = 0;
    ce.declare('next', {
      signature: '() -> number',
      pure: false,
      evaluate: () => ce.number(++count),
    });
    // The integral has only one bound.
    const e = ce.box([
      'Integrate',
      literal('x', 'x'),
      limits('x', NONE, ['next']),
    ] as Parameters<ComputeEngine['box']>[0]);
    for (const [i, value] of [
      e.evaluate(),
      await e.evaluateAsync(),
    ].entries()) {
      expect(count).toBe(2);
      expect(JSON.stringify(value.evaluate().json)).toContain(
        `["Limits","x","Nothing",${i + 1}]`
      );
    }
    expect(count).toBe(2);
  });

  test('a bound with an effect that has a value under N() only', () => {
    for (const head of ['List', 'Tuple']) {
      const ce = new ComputeEngine();
      let count = 0;
      ce.declare('next', {
        signature: '() -> number',
        pure: false,
        evaluate: (_, { numericApproximation }) =>
          numericApproximation ? ce.number(++count) : undefined,
      });
      const value = ce
        .box([
          'Integrate',
          literal([head, 1, 1], 'x'),
          limits('x', 0, ['next']),
        ] as Parameters<ComputeEngine['box']>[0])
        .N();
      if (!isFunction(value)) throw new Error('expected a collection');
      expect(value.ops.map((x) => x.re)).toEqual([
        expect.closeTo(1),
        expect.closeTo(1),
      ]);
    }
  });

  test('two names of equal lists give a zero for each element', () => {
    const ce = new ComputeEngine();
    for (const name of ['a', 'b']) ce.assign(name, ce.box(['List', 1, 2]));
    const e = ce.box([
      'Integrate',
      literal('x', 'x'),
      limits('x', 'a', 'b'),
    ] as Parameters<ComputeEngine['box']>[0]);
    expect(e.evaluate().json).toEqual(['List', 0, 0]);
    expect(e.N().json).toEqual(['List', 0, 0]);
  });

  test('an integrand that computes the name of its variable', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'v(k) = symbol("x{k}")\nlet a = 5\nintegrate(v(1)^2, (x1, 0, a))'
    );
    expect(value.toString()).toBe('125/3');
  });

  test('a complex bound is evaluated once', () => {
    const ce = new ComputeEngine();
    let count = 0;
    ce.declare('tick', {
      signature: '(number) -> number',
      evaluate: ([x]) => {
        count += 1;
        return x;
      },
    });
    const e = ce.box([
      'Integrate',
      literal('x', 'x'),
      limits('x', ['tick', ['Complex', 0, 1]], 0),
    ] as Parameters<ComputeEngine['box']>[0]);
    expect(e.N().re).toBeCloseTo(0.5);
    expect(count).toBe(1);
  });

  // The elements of the lazy list call `g`, which reads the global `x`.
  test.each([
    ['x', '[25/2,50]', [12.5, 50]],
    [['List', 1, 'x'], '[5,50]', [5, 50]],
    [['Tuple', 1, 'x'], '[(5, 25/2),(10, 50)]', undefined],
  ])('a list bound that is computed by a function, %j', (body, exact, n) => {
    const make = () => {
      const ce = new ComputeEngine();
      ce.assign('x', 5);
      ce.assign('g', ce.box(['Function', ['Multiply', 'k', 'x'], 'k']));
      return ce.box([
        'Integrate',
        literal(body, 'x'),
        limits('x', 0, ['Map', 'g', ['Range', 1, 2]]),
      ] as Parameters<ComputeEngine['box']>[0]);
    };
    expect(make().evaluate().toString()).toBe(exact);
    const value = make().N();
    expect(value.has('Integrate')).toBe(false);
    if (n && isFunction(value))
      expect(value.ops.map((x) => x.re)).toEqual(
        n.map((x) => expect.closeTo(x))
      );
  });
});
