import { ComputeEngine, isFunction } from '../../../../src/compute-engine.js';
import type { Expression } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { inLatexForm } from '../../../latex-function-form';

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
    ['a formula', ['Integrate', ['Sqrt', 'x'], limits(NONE, 0, 1)], ['x']],
    [
      'a formula of two variables',
      ['Integrate', xy, limits(NONE, 0, 1), limits(NONE, 0, 'x')],
      ['x', 'y'],
    ],
    [
      'a function literal, in the order of its parameters',
      [
        'Integrate',
        literal(xy, 'y', 'x'),
        limits(NONE, 0, 1),
        limits(NONE, 0, 'y'),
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
      'a typed parameter',
      [
        'Integrate',
        literal(['Sqrt', 'x'], ['Typed', 'x', "'real'"]),
        limits(NONE, 0, 1),
      ],
      ['x'],
    ],
    [
      'an indefinite integral',
      ['Integrate', ['Sin', 'x'], limits(NONE, NONE, NONE)],
      ['x'],
    ],
    [
      'bounds in a Range',
      ['Integrate', literal(['Sqrt', 'x'], 'x'), ['Range', 0, 1]],
      ['x'],
    ],
    [
      'an anonymous slot',
      ['Integrate', ['Power', '_', 2], limits(NONE, 0, 1)],
      ['_1'],
    ],
    ['a constant', ['Integrate', ['Sqrt', 2], limits(NONE, 0, 1)], [NONE]],
    // The symbol can hold a formula when the integral is evaluated.
    ['a single name', ['Integrate', 'x', limits(NONE, 0, 1)], [NONE]],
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

  test('an integral that waits for the value of a parameter', () => {
    const e = box([
      'Function',
      ['Integrate', literal(['Multiply', 'c', 't'], 't'), limits(NONE, 0, 1)],
      'c',
    ]);
    expect(JSON.stringify(e.json)).toContain('["Limits","t",0,1]');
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
    ['\\int_0^1 \\sqrt{x}', '\\int_{0}^{1}\\!\\sqrt{x}\\, \\differentialD x'],
    ['\\int \\sin(x)', '\\int\\!\\sin(x)\\, \\differentialD x'],
    ['\\int_0^1 \\pi', '\\int_{0}^{1}\\!\\pi'],
    // CE-4802: this had parentheses and a semicolon.
    [
      '\\int_0^1\\int_0^1 xy',
      '\\int_{0}^{1}\\!\\int_{0}^{1}\\!xy\\, \\differentialD x\\, \\differentialD y',
    ],
  ])('the LaTeX of %s has its differentials', (latex, expected) => {
    const ce = new ComputeEngine();
    const e = ce.parse(latex);
    expect(e.latex).toBe(expected);
    // With a differential, an integral with no bounds is a function applied to
    // the variable.
    const read = latex.startsWith('\\int \\') ? inLatexForm(e) : e;
    expect(ce.parse(expected).isSame(read)).toBe(true);
  });
});

// The bound `x` of the inner integral is the variable of the outer one, also
// when the inner integral has a variable of the same name.
test.each([
  '\\int_0^1\\int_0^x \\sqrt{x}',
  '\\int_0^1\\int_0^x \\sqrt{x}\\,dx\\,dx',
  '\\int_0^1\\int_0^x e^{xy}',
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
  test('in the bound of a later limit', () => {
    const json = [
      'Integrate',
      literal(xy, 'x', 'y'),
      limits(NONE, 0, 1),
      limits(NONE, 0, 'x'),
    ];
    expect(box(json).freeVariables).toEqual([]);
    for (const values of [{}, { x: 5, y: 7 }]) {
      expect(box(json, values).evaluate().json).toEqual(['Rational', 1, 8]);
      expect(box(json, values).N().re).toBeCloseTo(1 / 8);
    }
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

  // CE-4383: `x` in the value of `a` is the global, not the outer variable.
  test.each([
    ['a', ['Subtract', 1, 'x'], -4],
    ['a', 'x', 5],
    [['Add', 'x', 'a'], 'x', 5.5],
  ])('the bound %j with a := %j', (bound, a, expected) => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.box(a as Parameters<ComputeEngine['box']>[0]));
    const e = ce.box([
      'Integrate',
      literal(1, 'x', 'y'),
      limits('x', 0, 1),
      limits('y', 0, bound),
    ] as Parameters<ComputeEngine['box']>[0]);
    expect(e.evaluate().operator).toBe('Integrate');
    expect(e.N().operator).toBe('Integrate');
    ce.assign('x', 5);
    expect(e.evaluate().re).toBe(expected);
    expect(e.N().re).toBeCloseTo(expected);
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

  test('an integral with no closed form keeps its bounds as written', () => {
    const json = ['Integrate', literal(['Power', 'x', 'x'], 'x')];
    for (const bound of ['a', 'x', ['Add', 'x', 1]]) {
      const e = box([...json, limits('x', 1, bound)], { a: 5, x: 5 });
      const value = e.evaluate();
      expect(value.isSame(e)).toBe(true);
      e.engine.assign('x', 2);
      e.engine.assign('a', 2);
      expect(value.N().re).toBeCloseTo(e.N().re);
    }
    const nested = box(
      [
        'Integrate',
        literal(['Power', 'y', 'y'], 'x', 'y'),
        limits('x', 0, 'x'),
        limits('y', 0, 'a'),
      ],
      { a: 5, x: 5 }
    );
    const form = JSON.stringify(nested.evaluate().json);
    expect(form).toContain('["Limits","x",0,"x"]');
    expect(form).toContain('["Limits","y",0,"a"]');
  });

  test('an integral left in a list or a tuple keeps its bounds too', () => {
    for (const head of ['List', 'Tuple']) {
      const e = box(
        [
          'Integrate',
          literal([head, ['Power', 'x', 'x'], 1], 'x'),
          limits('x', 1, 'a'),
        ],
        { a: 5 }
      );
      const form = JSON.stringify(e.evaluate().json);
      expect(form).toContain('["Limits","x",1,"a"]');
    }
  });

  test('a bound with an effect keeps its value, and the other bound its name', () => {
    const ce = new ComputeEngine();
    let count = 0;
    ce.declare('next', {
      signature: '() -> number',
      pure: false,
      evaluate: () => ce.number(++count),
    });
    ce.assign('a', 5);
    const value = ce
      .box([
        'Integrate',
        literal(['Power', 'x', 'x'], 'x'),
        limits('x', ['next'], 'a'),
      ] as Parameters<ComputeEngine['box']>[0])
      .evaluate();
    expect(JSON.stringify(value.json)).toContain('["Limits","x",1,"a"]');
    expect(count).toBe(1);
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

  // The integrand computes the name of its variable, so no method reads it.
  test('an integral that is declined before a method is chosen', async () => {
    const make = () => {
      const { value } = executeEpsil(
        new ComputeEngine(),
        'v(k) = symbol("x{k}")\nlet a = 5\nHold(integrate(v(1)^2, (x1, 0, a)))'
      );
      return isFunction(value, 'Hold') ? value.op1.canonical : value;
    };
    for (const value of [make().evaluate(), await make().evaluateAsync()])
      expect(JSON.stringify(value.json)).toContain('["Limits","x1",0,"a"]');
  });

  test('an integral written in the integrand keeps its own bounds', () => {
    const xx = literal(['Power', 'x', 'x'], 'x');
    const e = box(
      [
        'Integrate',
        literal(['Integrate', xx, limits('x', 1, 5)], 'x'),
        limits('x', 1, 'a'),
      ],
      { a: 5 }
    );
    const form = JSON.stringify(e.evaluate().json);
    expect(form).toContain('["Limits","x",1,5]');
    expect(form).toContain('["Limits","x",1,"a"]');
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
