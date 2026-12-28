import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

function run(source: string) {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!;
}

function expectNumbers(source: string, expected: number[]): void {
  const actual = [...run(source).each()].map((x) => x.N().re);
  expect(actual).toHaveLength(expected.length);
  actual.forEach((x, i) => {
    if (Number.isNaN(expected[i])) expect(x).toBeNaN();
    else expect(x).toBeCloseTo(expected[i], 7);
  });
}

describe('CE-4052: a formula is read in the written variable of a numerical operator', () => {
  // The body `k => …` or the elements for k = 1, 2, evaluated after the call
  // `g(argument)`.
  const operands: [string, string, number[]][] = [
    ['nIntegrate(t => k*p, 0, 1)', 't^3', [0.25, 0.5]],
    ['nIntegrate(t => k*p, 0, 1)', 't', [0.5, 1]],
    ['nIntegrate(t => k*t*p, 0, 1)', 't^3', [0.2, 0.4]],
    ['nIntegrate(t => D(k*p, t), 0, 1)', 't^3', [1, 2]],
    ['nd(t => k*p, 1)', 't^3', [3, 6]],
    ['nLimit(t => k*p, 1)', 't^3', [1, 2]],
    // The variable of the inner operator is the nearest one.
    ['nIntegrate(t => k*integrate(p, (t, 0, t)), 0, 1)', 't^3', [0.05, 0.1]],
    [
      'nIntegrate(t => k*integrate(p*u, (u, 0, t)), 0, 1)',
      'u*t',
      [1 / 15, 2 / 15],
    ],
    // The formula does not have the variable.
    ['nIntegrate(t => k*t*p, 0, 1)', 'w^2', [NaN, NaN]],
  ];

  test.each(operands)('%s with %s, in a list', (body, argument, expected) => {
    expectNumbers(
      `function g(p) { [${body} for k in 1..2] }\ng(${argument})`,
      expected
    );
  });

  test.each(operands)('%s with %s, in a map', (body, argument, expected) => {
    expectNumbers(
      `function g(p) { map(k => ${body}, [1, 2]) }\ng(${argument})`,
      expected
    );
  });

  test.each(operands)(
    '%s with %s, in a returned function',
    (body, argument, expected) => {
      expectNumbers(
        `function g(p) { k => ${body} }\nlet h = g(${argument})\n[h(1), h(2)]`,
        expected
      );
    }
  );

  test.each(operands)('%s with %s, during the call', (body, argument, e) => {
    expectNumbers(`function g(p) { let k = 2; ${body} }\n[g(${argument})]`, [
      e[1],
    ]);
  });

  test('an index with the name of the variable is another variable', () => {
    expectNumbers(
      'function g(p) { [nIntegrate(t => t*p, 0, 1) for t in 1..2] }\ng(t^3)',
      [0.2, 0.2]
    );
  });

  test('an index with the name of another free name of the formula is renamed', () => {
    expectNumbers(
      'function g(p) { [nIntegrate(t => k*p, 0, 1) for k in 1..2] }\ng(k*t)',
      [NaN, NaN]
    );
  });

  test('the free name of a function that the call gives is not the variable', () => {
    expectNumbers(
      'function g(f) { [nIntegrate(t => k*f(t), 0, 1) for k in 1..2] }\ng(x => x*t)',
      [NaN, NaN]
    );
  });

  test('a function given to another operand does not change the variable', () => {
    expectNumbers(
      'function g(p, f) { k => [nIntegrate(t => k*p, 0, 1), f(0)] }\ng(t^2, x => x*t)(2)',
      [2 / 3, 0]
    );
  });

  test.each([
    ['f[1](t)', '[x => x*t]'],
    ['f[1](t)', '(x => x*t, 1)'],
    ['f.a(t)', '{a: x => x*t}'],
  ])('the free name of a function in a collection: %s, %s', (body, value) => {
    expectNumbers(
      `function g(f) { [nIntegrate(t => k*${body}, 0, 1) for k in 1..2] }\ng(${value})`,
      [NaN, NaN]
    );
  });

  test('a container holding a function keeps all its caller names', () => {
    expectNumbers(
      'function g(f) { [nIntegrate(t => f[1](t), 0, 1), nIntegrate(t => f[2], 0, 1)] }\ng([x => x*t, t^2])',
      [NaN, NaN]
    );
    expectNumbers(
      'function g(f) { [nIntegrate(t => k*f[2], 0, 1) for k in 1..2] }\ng([x => x*t, t^2])',
      [NaN, NaN]
    );
    expectNumbers(
      'function g(f) { [nIntegrate(t => k*f[2], 0, 1) for k in 1..2] }\ng([1, t^2])',
      [1 / 3, 2 / 3]
    );
  });

  test('a function that is also the operand of an unevaluated integral', () => {
    expect(
      run(
        'function ap(h) { (h, nIntegrate(h, 0, b)) }\nfunction g(p) { ap(t => p) }\nlet r = g(t^2)\nr[1](3)'
      ).toString()
    ).toBe('t^2');
  });

  test('a function that a parameter supplies is not a written operand', () => {
    expect(
      run(
        'function ap(h) { nIntegrate(h, 0, b) }\nfunction g(p) { ap(t => p) }\ng(t^2)'
      )
        .subs({ b: 1 })
        .evaluate()
        .toString()
    ).toBe('NaN');
    expectNumbers(
      'function ap(h) { [nIntegrate(h, 0, 1) for k in 1..2] }\nfunction g(p) { ap(t => p) }\ng(t^2)',
      [NaN, NaN]
    );
  });

  test('a literal in a Delimiter is a written operand', () => {
    const ce = new ComputeEngine();
    const literal = ['Function', ['Multiply', 'p', 'c'], 't'];
    ce.assign(
      'g',
      ce.expr([
        'Function',
        ['List', ['NIntegrate', ['Delimiter', literal], 0, 'b']],
        'p',
      ] as any)
    );
    expect(ce.expr(['g', ['Multiply', 'a', 't']]).evaluate().json).toEqual([
      'List',
      [
        'NIntegrate',
        ['Function', ['Block', ['Multiply', 'a', 'c', 't']], 't'],
        0,
        'b',
      ],
    ]);
  });

  test('a list of formulas is read in the variable', () => {
    expectNumbers(
      'function g(p) { [nIntegrate(t => k*p[1], 0, 1) for k in 1..2] }\ng([t^3, t])',
      [0.25, 0.5]
    );
  });

  // A name of the caller's formula is not the parameter with the same name,
  // except the written variable (CE-4188). The arguments are those of a
  // function with a second parameter, which holds a number.
  const secondParameter: [string, string, string, number][] = [
    ['(p, q)', 'nIntegrate(t => p, 0, 1)', '(q*t, 3)', NaN],
    ['(p, q)', 'nIntegrate(t => p, 0, 1)', '(q^2, 3)', NaN],
    ['(p, q)', 'nIntegrate(t => p*q, 0, 1)', '(t, 3)', 1.5],
    ['(p, q)', 'nIntegrate(t => p*q, 0, 1)', '(q*t, 3)', NaN],
    ['(p, q)', 'nLimit(t => p, 1)', '(q*t, 3)', NaN],
    // The new name of `q` is not the variable `q_1`.
    ['(p, q)', 'nIntegrate(q_1 => p, 0, 1)', '(q*q_1, 3)', NaN],
    ['(p, x)', 'nIntegrate(x => p, 0, 1)', '(x^2, 5)', 1 / 3],
    ['(p, x)', 'nIntegrate(x => p*x, 0, x)', '(x^2, 2)', 4],
    ['(p, x)', 'nIntegrate(x => p[1], 0, 1)', '([x^2, 1], 5)', 1 / 3],
    ['(p, x)', 'nLimit(x => p, 2)', '(x^2, 5)', 4],
    ['(p, x)', 'nd(x => p, 2)', '(x^2, 5)', 4],
  ];

  test.each(secondParameter)(
    'a function with the parameters %s: %s, called with %s',
    (parameters, body, args, expected) => {
      expectNumbers(`function g${parameters} { ${body} }\n[g${args}]`, [
        expected,
      ]);
      expectNumbers(
        `function g${parameters} { [${body} for k in 1..2] }\ng${args}`,
        [expected, expected]
      );
      // The names are declared in the caller.
      const ce = new ComputeEngine();
      for (const name of ['q', 'x', 't']) ce.declare(name, 'real');
      const { value } = executeEpsil(
        ce,
        `function g${parameters} { ${body} }\ng${args}`
      );
      const actual = value!.N().re;
      // An unevaluated call is not `NaN`.
      if (Number.isNaN(expected)) expect(value!.toString()).toBe('NaN');
      else expect(actual).toBeCloseTo(expected, 7);
    }
  );

  // The names of the formula that are the variables of the operators around it
  // keep their name, although `q` is a parameter that holds 5. The index of a
  // sum and the parameter of an ordinary function are other variables.
  test.each<[string, string, number]>([
    ['nIntegrate(t => D(p, q), 0, 1)', 'q^2*t', 5],
    ['nIntegrate(t => D(p*q, q), 0, 1)', 'q*t', 5],
    ['nIntegrate(t => D(D(p, u), q), 0, 1)', 'q^2*t*u', 5],
    ['nIntegrate(t => limit(p, q, 2), 0, 1)', 'q*t', 1],
    ['nIntegrate(t => integrate(p, (q, 0, 1)), 0, 1)', 'q*t', 0.25],
    ['nIntegrate(t => nIntegrate(q => p, 0, 1), 0, 1)', 'q*t', 0.25],
    ['nIntegrate(t => nIntegrate(q => p, 0, 1), 0, 1)', 'q', 0.5],
    ['nIntegrate(t => nLimit(q => p, 2), 0, 1)', 'q*t', 1],
    ['nIntegrate(t => nd(q => p, 1), 0, 1)', 'q^2*t', 1],
    ['nLimit(t => nIntegrate(q => p, 0, 1), 2)', 'q*t', 1],
    ['nd(t => nIntegrate(q => p, 0, 1), 2)', 'q*t', 0.5],
    // The bound is outside the integral in `q`.
    ['nIntegrate(t => integrate(1, (q, 0, p)), 0, 1)', 'q*t', NaN],
    ['nIntegrate(t => p + integrate(p, (q, 0, 1)), 0, 1)', 'q*t', NaN],
    ['nIntegrate(t => sum(p, (q, 1, 2)), 0, 1)', 'q*t', NaN],
    ['nIntegrate(t => sum(p*q, (q, 1, 2)), 0, 1)', 't', 1.5],
    [
      'nIntegrate(t => sum(integrate(p, (q, 0, 1)), (q, 1, 2)), 0, 1)',
      'q*t',
      0.5,
    ],
    ['nIntegrate(t => (q => p)(2), 0, 1)', 'q*t', NaN],
  ])('an operator in another one: %s with %s', (body, argument, expected) => {
    expectNumbers(`function g(p, q) { ${body} }\n[g(${argument}, 5)]`, [
      expected,
    ]);
    expectNumbers(
      `function g(p, q) { [${body} for k in 1..1] }\ng(${argument}, 5)`,
      [expected]
    );
  });

  test('the variable of an operator in another one is computed', () => {
    expectNumbers(
      'function g(p, q, v) { nIntegrate(t => D(p, evaluate(v)), 0, 1) }\n[g(q^2*t, 5, q)]',
      [5]
    );
    expectNumbers(
      'let v = x\nfunction g(p, x) { nIntegrate(t => D(p, evaluate(v)), 0, 1) }\n[g(x*t, 5)]',
      [0.5]
    );
    expectNumbers(
      'let v = [x]\nfunction g(p, x) { nIntegrate(t => D(p, evaluate(v[1])), 0, 1) }\n[g(x*t, 5)]',
      [0.5]
    );
    // The other names are names of the caller.
    expectNumbers(
      'let v = [x]\nfunction g(p, q) { nIntegrate(t => D(p, evaluate(v[1])), 0, 1) }\n[g(q*x*t, 5), g(x*t, 5)]',
      [NaN, 0.5]
    );
  });

  test.each<[string, string, number]>([
    ['D(D(p, q), evaluate(v))', 'q^2*t*x', 5],
    ['integrate(D(p, q), (evaluate(v), 0, 1))', 'q^2*t*x', 2.5],
    ['limit(D(p, q), evaluate(v), 1)', 'q^2*t*x', 5],
    ['D(t*D(p, q), evaluate(v))', 'q^2*t*x', 10 / 3],
  ])(
    'an operator in one whose variable is computed: %s with %s',
    (body, argument, expected) => {
      expectNumbers(
        `function g(p, q, v) { nIntegrate(t => ${body}, 0, 1) }\n[g(${argument}, 5, x)]`,
        [expected]
      );
    }
  );

  test('two names of the caller stay different names', () => {
    expectNumbers(
      'function g(p, r, q) { nIntegrate(t => p - r, 0, 1) }\n[g(q*t, q_1*t, 3), g(q*t, q_caller_1*t, 3)]',
      [NaN, NaN]
    );
  });

  test('the formula of a local and of a global variable', () => {
    expectNumbers(
      'function g(p, q) { let r = 2p; nIntegrate(t => r, 0, 1) }\n[g(q*t, 3), g(t, 3)]',
      [NaN, 1]
    );
    expectNumbers(
      'let G = q*t\nfunction g(q) { nIntegrate(t => G, 0, 1) }\n[g(3)]',
      [NaN]
    );
  });

  test('a derivative with a name of the caller that has no value', () => {
    expect(
      run('function g(p, q) { nd(t => p, 1) }\ng(q*t, 3)').toString()
    ).toBe('ND((t) => q * t, 1)');
  });

  test('a parameter given to another function with the same names', () => {
    expectNumbers(
      'function f(p, q) { nIntegrate(t => p, 0, 1) }\nfunction g(p, q) { f(p, q) }\n[g(q*t, 3), g(5t, 3)]',
      [NaN, 2.5]
    );
  });

  // The argument of a `hold` parameter is as written, so its names can have a
  // value in the caller.
  describe('CE-4200: the variable has a value in the caller of a hold function', () => {
    test('the witness', () => {
      const printed: string[] = [];
      const ce = new ComputeEngine();
      ce.effects = {
        console: { log: (line) => void printed.push(line), readLine: () => '' },
      } as typeof ce.effects;
      const { diagnostics } = executeEpsil(
        ce,
        `let t = 5
hold h(e) = [nIntegrate(t => k*e, 0, 1) for k in 1..2]
print(h(t^2))
hold f(e) = nIntegrate(t => 2*e, 0, 1)
print(f(t^2))`
      );
      expect(diagnostics).toEqual([]);
      expect(printed).toEqual([
        '[0.3333333333333333,0.6666666666666666]',
        '0.6666666666666666',
      ]);
    });

    // The value of the body for k = 1, 2.
    test.each<[string, string, string, number[]]>([
      ['let t = 5', 'nIntegrate(t => k*e, 0, 1)', 't^2', [1 / 3, 2 / 3]],
      ['let t = 5', 'nIntegrate(t => k*e, 0, 1)', 't', [0.5, 1]],
      ['let t = 5', 'nIntegrate(t => k*e, 0, e)', 't', [12.5, 25]],
      ['let t = 5', 'nIntegrate(t => D(k*e, t), 0, 1)', 't^2', [1, 2]],
      ['let t = 5', 'nLimit(t => k*e, 2)', 't^2', [4, 8]],
      ['let t = 5', 'nd(t => k*e, 2)', 't^2', [4, 8]],
      // Another name of the argument keeps its value.
      ['let t = 5\nlet a = 3', 'nIntegrate(t => k*e, 0, 1)', 'a*t^2', [1, 2]],
      // The `k` of the argument is not the index.
      [
        'let t = 5\nlet k = 7',
        'nIntegrate(t => k*e, 0, 1)',
        'k*t^2',
        [7 / 3, 14 / 3],
      ],
      // The `t` outside the integral is the one of the caller.
      [
        'let t = 5',
        'nIntegrate(t => k*e, 0, 1) + e',
        't^2',
        [25 + 1 / 3, 25 + 2 / 3],
      ],
      ['let t = [1, 2]', 'nIntegrate(t => k*e, 0, 1)', 't^2', [1 / 3, 2 / 3]],
      // The free names of a function are names of the caller.
      ['let t = 5', 'nIntegrate(t => k*e(t), 0, 1)', 'x => x*t', [2.5, 5]],
    ])('%s; %s with %s', (declarations, body, argument, expected) => {
      expectNumbers(
        `${declarations}\nhold h(e) = [${body} for k in 1..2]\nh(${argument})`,
        expected
      );
      expectNumbers(
        `${declarations}\nhold h(e) = k => ${body}\n[h(${argument})(1), h(${argument})(2)]`,
        expected
      );
      // During the call.
      expectNumbers(
        `${declarations}\nhold h(e) = ${body.replaceAll('k*', '2*')}\n[h(${argument})]`,
        [expected[1]]
      );
    });

    test('a variable that gets another value after the call', () => {
      expectNumbers(
        'let t = 5\nhold h(e) = [nIntegrate(t => k*e, 0, 1) for k in 1..2]\nlet r = h(t^2)\nt = 6\nr',
        [1 / 3, 2 / 3]
      );
    });

    test('a held argument given to another hold function', () => {
      expectNumbers(
        'let t = 5\nhold h(e) = [nIntegrate(t => k*e, 0, 1) for k in 1..2]\nhold f(e) = h(e)\nf(t^2)',
        [1 / 3, 2 / 3]
      );
    });

    // The argument is evaluated in the caller: the `t` that a lazy collection
    // still reads is not the variable.
    test.each<[string, number[]]>([
      ['[1, 2] |> map(x => x*t)', [15, 30]],
      ['[i*t for i in 1..3]', [30, 60]],
      ['[1, 2, 7] |> filter(x => x < t)', [3, 6]],
    ])('a lazy collection that is not held: %s', (argument, expected) => {
      expectNumbers(
        `let t = 5\nfunction g(p) { [nIntegrate(t => k*sum(p), 0, 1) for k in 1..2] }\ng(${argument})`,
        expected
      );
      expectNumbers(
        `let t = 5\nfunction g(p) { k => nIntegrate(t => k*sum(p), 0, 1) }\nlet h = g(${argument})\n[h(1), h(2)]`,
        expected
      );
      // A hold function gives its argument to an ordinary parameter.
      expectNumbers(
        `let t = 5\nfunction g(p) { [nIntegrate(t => k*sum(p), 0, 1) for k in 1..2] }\nhold h(e) = g(e)\nh(${argument})`,
        expected
      );
      expectNumbers(
        `let t = 5\nfunction g(p) { [nIntegrate(t => k*sum(p), 0, 1) for k in 1..2] }\nhold id(e) = e\ng(id(${argument}))`,
        expected
      );
    });

    test('a parameter that is not held receives the value', () => {
      expectNumbers(
        'let t = 5\nfunction g(p) { [nIntegrate(t => k*p, 0, 1) for k in 1..2] }\ng(t^2)',
        [25, 50]
      );
    });
  });

  describe('CE-4351: the variable of the inner operator has the name of a parameter', () => {
    test('the program of the issue', () => {
      expectNumbers(
        'function g(q, w) { [nIntegrate(t => integrate(t*w, (q, 0, 1)), 0, 1) for k in 1..1] }\ng(5, q)',
        [0.25]
      );
      expect(
        run(
          'function h(q, w) { nIntegrate(t => integrate(t*w, (q, 0, 1)), 0, 1) }\nh(5, q)'
        ).N().re
      ).toBeCloseTo(0.25, 7);
    });

    const inList: [string, string, string, number][] = [
      ['p, q', 'D(D(p, q), t)', 'q^2*t^2, 5', 10],
      ['p, q', 'jacobianMatrix([p, q], [q])[1,1]', 'q^2*t, 5', 5],
      ['p, q, v', 'D(p, evaluate(v))', 'q^2*t, 5, q', 5],
      ['p, q', 'At(solve(p == t, q), 1)', '2*q, 5', 0.25],
    ];
    test.each(inList)('g(%s): %s with %s', (names, body, args, expected) => {
      const operand = `nIntegrate(t => ${body}, 0, 1)`;
      expectNumbers(
        `function g(${names}) { [${operand} for k in 1..1] }\ng(${args})`,
        [expected]
      );
      expect(
        run(`function g(${names}) { ${operand} }\ng(${args})`).N().re
      ).toBeCloseTo(expected, 7);
    });

    test.each([
      // The formula is read in the variable, then taken at the argument `t`.
      ['p, q', 'D(p, q)', 'q^2*t, t', 2 / 3],
      ['p, q', 'D(p, q)', 'q^2, t', 1],
      ['p, q', 'D(p, q)*t', 'q^2, 2*t', 4 / 3],
      ['p, q, r', 'D(p*r, q)', 'q^2, t, 3', 3],
      ['p, q, v', 'D(p, evaluate(v))', 'q^2*t, t, q', 2 / 3],
      ['p, q', 'D(D(p, u), q)', 'q^2*u, t', 1],
      ['p, q', 'D(D(p, q), t)', 'q^2*t^2, t', 2],
      // A parameter gives the order.
      ['p, q, n', 'D(p, [q, n])', 'q^3, t, 2', 3],
      ['p, q, n', 'D(p, [q, n + 1])', 'q^3*t, t, 1', 2],
      ['p, q, n', 'D(D(p, [q, n]), q)', 'q^4, t, 2', 12],
      // The variable of the integral is not the parameter `t`: the order is not
      // read before the samples, and the value is not the one of the order 4.
      ['p, q, t', 'D(p, [q, floor(t) + 1])', 'q^3, t, 3', NaN],
      // The index of a sum does not capture the `k` of the caller.
      ['p, q', 'sum(D(p*k, q), (k, 1, 2))', 'q^2, t', 3],
      ['p, q', 'sum(D(p, q), (k, 1, 2))', 'q^2*k, t', NaN],
      ['p, q', 'integrate(p, (q, 0, q))', 'q*t, t', 1 / 8],
      ['p, q', 'limit(p, q, q)', 'q*t, t', 1 / 3],
      // The derivative of a limit.
      ['p, q, v', 'D(limit(p, q, 2), evaluate(v))', 'q*t*x, 5, x', 1],
    ])('during the call, g(%s): %s with %s', (names, body, args, expected) => {
      const value = run(
        `function g(${names}) { nIntegrate(t => ${body}, 0, 1) }\ng(${args})`
      ).N().re;
      if (Number.isNaN(expected)) expect(value).toBeNaN();
      else expect(value).toBeCloseTo(expected, 7);
    });

    test.each([
      [
        'function g(p, q) { let u = p*2; nIntegrate(t => D(u, q), 0, 1) }\ng(q^2, t)',
        2,
      ],
      [
        'let F = q^2\nfunction g(q) { nIntegrate(t => D(F, q), 0, 1) }\ng(t)',
        1,
      ],
      [
        'let G = t^2\nlet F = G*q^2\nfunction g(q) { nIntegrate(t => D(F, q), 0, 1) }\ng(t)',
        1 / 2,
      ],
      // The index of the sum does not capture the `k` of `G`.
      [
        'let G = q^2*k\nlet F = t*G\nfunction g(q) { nIntegrate(t => sum(D(F, q), (k, 1, 2)), 0, 1) }\ng(t)',
        NaN,
      ],
      // The index of the sum gives the order, not the outer `k`.
      [
        'let k = 3\nfunction g(p, q) { nIntegrate(t => sum(D(p, [q, k]), (k, 1, 2)), 0, 1) }\ng(q^3, t)',
        4,
      ],
      [
        'function g(p, q, n) { nIntegrate(t => sum(D(p, [q, n]), (n, 1, 2)), 0, 1) }\ng(q^3, t, 3)',
        4,
      ],
    ])('a name of another definition: %s', (source, expected) => {
      const value = run(source).N().re;
      if (Number.isNaN(expected)) expect(value).toBeNaN();
      else expect(value).toBeCloseTo(expected, 7);
    });

    test('a derivative of a derivative in a list', () => {
      expect(
        run(
          'function g(p, q) { [D(D(p, q), t) for k in 1..1] }\ng(q^2*t^2, 5)'
        ).toString()
      ).toBe('[20t]');
    });
  });

  // The argument of a parameter that is not `hold` is evaluated in the caller: a
  // name that a lazy collection still reads is the one of the caller.
  describe('CE-4403: a lazy collection reads a name of the caller', () => {
    test('the witness', () => {
      const printed: number[] = [];
      const ce = new ComputeEngine();
      ce.effects = {
        console: {
          log: (line) => void printed.push(Number(line)),
          readLine: () => '',
        },
      } as typeof ce.effects;
      const { diagnostics } = executeEpsil(
        ce,
        `let t = 5
function f(p) { nIntegrate(t => 2*sum(p), 0, 1) }
print(f([1, 2] |> map(x => x*t)))
function c(p) { nLimit(t => 2*sum(p), 1) }
print(c([1, 2] |> map(x => x*t)))
print(f([i*t for i in 1..3]))`
      );
      expect(diagnostics).toEqual([]);
      expect(printed).toHaveLength(3);
      [30, 30, 60].forEach((x, i) => expect(printed[i]).toBeCloseTo(x, 7));
    });

    // `t` is 5 in the caller, and the argument is the list `[5, 10]`.
    test.each<[string, number]>([
      ['nIntegrate(t => t*sum(p), 0, 1)', 7.5],
      ['nIntegrate(t => 2*p[1], 0, 1)', 10],
      ['nLimit(t => t*sum(p), 2)', 30],
      ['nd(t => t*sum(p), 1)', 15],
      ['nIntegrate(t => nIntegrate(u => t*sum(p), 0, 1), 0, 1)', 7.5],
      ['nIntegrate(u => nIntegrate(t => t*sum(p), 0, 1), 0, 1)', 7.5],
      ['nIntegrate(t => integrate(u*sum(p), (u, 0, 1)), 0, 1)', 7.5],
      // The variable is not written.
      ['nIntegrate(t*sum(p), 0, 1)', 7.5],
      ['nLimit(t*sum(p), 2)', 30],
      ['nd(t*sum(p), 1)', 15],
      // The operand does not read `t`, so its variable is `p`.
      ['nIntegrate(2*sum(p), 0, 1)', 1],
    ])('%s', (body, expected) => {
      const argument = '[1, 2] |> map(x => x*t)';
      const list = `function g(p) { [${body} for k in 1..1] }`;
      const during = `function g(p) { ${body} }`;
      for (const definition of [during, list]) {
        const wrap = (call: string) =>
          definition === list ? call : `[${call}]`;
        // A global, a local, a parameter and an index of the caller.
        expectNumbers(`let t = 5\n${definition}\n${wrap(`g(${argument})`)}`, [
          expected,
        ]);
        expectNumbers(
          `${definition}\nfunction caller() { let t = 5; g(${argument}) }\n${wrap('caller()')}`,
          [expected]
        );
        expectNumbers(
          `${definition}\nfunction caller(t) { g(${argument}) }\n${wrap('caller(5)')}`,
          [expected]
        );
      }
      expectNumbers(`${during}\n[g(${argument}) for t in 5..5]`, [expected]);
      expectNumbers(`${during}\n[g([5, 10])]`, [expected]);
    });

    test.each<[string, string, number]>([
      ['a filter', 'g([1, 2, 7] |> filter(x => x < t))', 3],
      ['a collection in a list', 'h([[1, 2] |> map(x => x*t), 1])', 15],
      ['a collection in a dictionary', 'd({a: [1, 2] |> map(x => x*t)})', 15],
      ['a collection in a tuple', 'h(([1, 2] |> map(x => x*t), 1))', 15],
      ['a function in a list', 'a([x => x*t])', 5],
    ])('%s', (_, call, expected) => {
      const functions = `function g(p) { nIntegrate(t => sum(p), 0, 1) }
function h(p) { nIntegrate(t => sum(p[1]), 0, 1) }
function d(p) { nIntegrate(t => sum(p.a), 0, 1) }
function a(p) { nIntegrate(t => p[1](1), 0, 1) }`;
      expectNumbers(`let t = 5\n${functions}\n[${call}]`, [expected]);
      expectNumbers(
        `${functions}\nfunction caller(t) { ${call} }\n[caller(5)]`,
        [expected]
      );
    });

    test('a name that has no value in the caller is the variable', () => {
      const body = 'nIntegrate(t => sum(p), 0, 1)';
      const call = '[g([1, 2] |> map(x => x*t))]';
      expectNumbers(`function g(p) { ${body} }\n${call}`, [1.5]);
      // The argument of a `hold` parameter is as written.
      expectNumbers(`let t = 5\nhold g(p) = ${body}\n${call}`, [1.5]);
    });

    test.each([
      ['[1, 2] |> map(x => x*t) |> map(y => 2y)', 30],
      ['take([1, 2, 3] |> map(x => x*t), 2)', 15],
      ['append([1, 2] |> map(x => x*t), t)', 20],
    ])('a lazy collection of a lazy collection: %s', (argument, expected) => {
      expectNumbers(
        `let t = 5\nfunction g(p) { nIntegrate(t => sum(p), 0, 1) }\n[g(${argument})]`,
        [expected]
      );
    });

    // The inner collection reads the `t` of another call than the outer one.
    test.each<[string, number]>([
      ['g(take(xs, 2))', 15],
      ['g(xs |> map(y => y*s))', 60],
      ['g([y*s for y in xs])', 60],
      ['g([take(xs, 2), 1][1])', 15],
      ['sum([nIntegrate(t => k*sum(take(xs, 2)), 0, 1) for k in 1..2])', 45],
      ['sum(l(take(xs, 2)))', 45],
      ['i(take(xs, 2))', 7.5],
    ])('collections made in different calls: %s', (body, expected) => {
      expectNumbers(
        `function g(p) { nIntegrate(t => sum(p), 0, 1) }
function i(p) { nIntegrate(t*sum(p), 0, 1) }
function l(p) { [nIntegrate(t => k*sum(p), 0, 1) for k in 1..2] }
function wrap(xs, s) { ${body} }
function caller(t) { wrap([1, 2, 3] |> map(x => x*t), 2) }
function made() { let t = 5; [1, 2, 3] |> map(x => x*t) }
[caller(5), wrap(made(), 2)]`,
        [expected, expected]
      );
    });

    test('a collection with a name that has no value, made in another call', () => {
      expectNumbers(
        'function g(p) { nIntegrate(t => sum(p), 0, 1) }\nfunction wrap(xs, s) { g(xs |> map(y => y*s)) }\n[wrap([1, 2] |> map(x => x*t), 2)]',
        [3]
      );
    });

    test('the names of a quotation are as written', () => {
      expectNumbers(
        'let t = 5\nfunction g(p) { [nIntegrate(t => k*ReleaseHold(p), 0, 1) for k in 1..2] }\ng(Hold(t^2))',
        [1 / 3, 2 / 3]
      );
    });

    test('a held argument and an evaluated one', () => {
      expectNumbers(
        'let t = 5\nfunction g(hold e, p) { nIntegrate(t => e + sum(p), 0, 1) }\n[g(t^2, [1, 2] |> map(x => x*t))]',
        [15 + 1 / 3]
      );
    });
  });

  test('the parameter of an ordinary function is not the name of the formula', () => {
    expect(run('function g(p) { t => p + t }\ng(t^2)(3)').toString()).toBe(
      't^2 + 3'
    );
    expect(
      run('function g(p) { map(t => p + t, [1, 2]) }\ng(t^2)').toString()
    ).toBe('[t^2 + 1,t^2 + 2]');
  });
});
