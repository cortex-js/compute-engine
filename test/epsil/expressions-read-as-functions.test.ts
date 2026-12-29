import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { isFunction } from '../../src/compute-engine/boxed-expression/type-guards';
import { executeEpsil } from '../../src/epsil';

// docs/SCOPING-MODEL.md, "Operators that expect a function". An expression with no
// named variable is read as a function: it is held, and its parameters are the names
// written in it, whether or not they have a value.

type Case = [source: string, value: string];

function valueOf(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.toString();
}

const check = (cases: Case[]) =>
  it.each(cases)('%s gives %s', (source, value) => {
    expect(valueOf(source)).toBe(value);
  });

/** The code and the text of the error that `source` reports. */
function errorOf(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  return `${value.toString()} ${JSON.stringify(diagnostics)}`;
}

describe('An expression with no named variable is a function', () => {
  check([
    ['D(x^2)', '(x) => 2x'],
    ['D(x^2)(3)', '6'],
    ['D(D(x^3))(2)', '12'],
    ['integrate(x^2)', '(x) => 1/3 * x^3'],
    ['integrate(x^2, 0, 1)', '1/3'],
    ['integrate(x^2, (0, 1))', '1/3'],
    ['integrate(x^2, 0, a)', '1/3 * a^3'],
    ['limit(sin(x)/x, 0)', '1'],
    ['series(sin(x))', '(x) => x - 1/6 * x^3 + 1/120 * x^5 + BigO(x^7)'],
    ['solve(x^2 - 1)', '[1,-1]'],
    ['solve(x^2 == 4)', '[2,-2]'],
    ['nIntegrate(x^2, 0, 1)', '0.3333333333333333'],
    ['nLimit((x^2 - 1)/(x - 1), 1)', '2'],
    ['x^2 |> D', '(x) => 2x'],
    ['x^2 |> limit(2)', '4'],
    // The bounds are not the function, so the pipe gives it.
    ['x^2 |> integrate((x, 0, 1))', '1/3'],
    ['x^2 |> integrate(0, 1)', '1/3'],
    ['5 |> integrate(x^2)', '125/3'],
  ]);
});

describe('A name with a value is a parameter too', () => {
  check([
    ['let x = 7\nmap(x^2, [1, 2])', '[1,4]'],
    ['let x = 7\n[1, 2] |> x + 1', '[2,3]'],
    ['let x = 7\nD(x^2)', '(x) => 2x'],
    ['let x = 7\nintegrate(x^2, 0, 1)', '1/3'],
    ['let x = 7\nlimit(x^2, 3)', '9'],
    ['let x = 7\nsolve(x^2 - 1)', '[1,-1]'],
    ['let x = 7\nnIntegrate(x^2, 0, 1)', '0.3333333333333333'],
    ['let y = 2\njacobianMatrix([x*y, x + y])', '[[y,x],[1,1]]'],
  ]);

  it('also when the host gave it the value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 7);
    expect(
      ce
        .function('D', [ce.parse('x^2')])
        .evaluate()
        .toString()
    ).toBe('(x) => 2x');
  });
});

describe('Names that are not parameters', () => {
  check([
    ['D(pi*x)', '(x) => pi'],
    ['const c = 3\nintegrate(c*x, 0, 2)', '6'],
    ['function f(t) { 2*t }\nintegrate(f(x), 0, 1)', '1'],
    ['integrate(sum(k*x, (k, 1, 3)), 0, 1)', '3'],
  ]);
});

describe('A slot is the parameter of the function', () => {
  check([
    ['integrate(_^2, 0, 1)', '1/3'],
    ['integrate(_^2)(3)', '9'],
    ['D(_^2)(3)', '6'],
    ['solve(_^2 == 4)', '[2,-2]'],
    ['(t => t^2) |> limit(_, 2)', '4'],
    ['(t => t^2) |> nLimit(_, 2)', '4'],
    ['let f = t => t^2\nmap(limit(_, 2), [f])', '[4]'],
    ['let f = t => t^2\nmap(D(_), [f])', '[(t) => 2t]'],
  ]);
});

describe('An element or a field of a name', () => {
  check([
    ['map(x[1], [(1, 2), (3, 4)])', '[1,3]'],
    ['[(1, 2), (3, 4)] |> map(x[2])', '[2,4]'],
    ['map(p.x, [{x: 1}, {x: 3}])', '[1,3]'],
    ['let x = [7, 8]\nmap(x[1], [(1, 2), (3, 4)])', '[1,3]'],
    // An element that is a function is that function.
    ['let fs = [t => t^2]\nmap(fs[1], [2, 3])', '[4,9]'],
    ['function g(o) { map(o.f, [2, 3]) }\ng({f: t => t^2})', '[4,9]'],
  ]);
});

describe('A place that also takes a value', () => {
  check([
    // A condition on a name is a function, and any other operand a value.
    ['count([1, 2, 3], x > 1)', '2'],
    ['let x = 2\ncount([1, 2, 3], x > 1)', '2'],
    ['let x = 2\ncount([1, 2, 2], x)', '2'],
    ['let b = [true, false]\ncount(b, b[1])', '1'],
    ['let k = 1\npartition([1, 2, 3, 4], k + 1)', '[[1,2],[3,4]]'],
    ['let x = 1\npartition([1, 2, 3, 4], x > 2)', '[[3,4],[1,2]]'],
    [
      'let r = Rule(x, 3)\nfunction s() -> expression<Rule> | function { r }\nx^2 |> s()',
      '9',
    ],
  ]);
});

describe('An expression in a system is read as an equation with 0', () => {
  check([
    ['solve([x + y - 3, x - y - 1], [x, y])', '[(2, 1)]'],
    ['solve([x + y == 3, x - y - 1], [x, y])', '[(2, 1)]'],
    ['solve([x - y - 1, y == 3, x > 2], [x, y])', '[(4, 3)]'],
  ]);

  // The type of a value says nothing about the unknown.
  test('the unknown has a value that a host assigned', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const roots = ce.expr(['Solve', ['Equal', ['Multiply', 2, 'x'], 1], 'x']);
    expect(roots.evaluate().toString()).toBe('[1/2]');
  });
});

describe('A function runs as often as the operator needs', () => {
  /** An engine with a handler that computes only numbers, and its number of calls. */
  function numericEngine() {
    const ce = new ComputeEngine();
    const counter = { calls: 0 };
    ce.declare('Halve', {
      signature: '(real) -> real',
      evaluate: ([x]) => {
        counter.calls += 1;
        return ce.number(x.re / 2);
      },
    });
    return { ce, counter };
  }
  const f = ['Function', ['Halve', 'x'], 'x'];

  test.each([
    ['a function', ['Integrate', f, 0, 1], 0.25],
    ['a name', ['Integrate', 'Halve', 0, 1], 0.25],
    ['a limit', ['Limit', f, 4], 2],
  ])('a handler that computes numbers: %s', (_, e, expected) => {
    const { ce } = numericEngine();
    const value = ce.expr(e as never).N();
    const number = isFunction(value, 'PlusMinus') ? value.op1.re : value.re;
    expect(number).toBeCloseTo(expected, 10);
    // It has no exact value, and NaN is not one.
    expect(ce.expr(e as never).evaluate().operator).toBe(e[0]);
  });

  test('a function with an effect does not run for a formula', () => {
    const ce = new ComputeEngine();
    const e = ce.expr(['Integrate', ['Function', ['Random'], 'x'], 0, 1]);
    expect(e.evaluate().operator).toBe('Integrate');
  });
});

describe('A formula that is evaluated with an asynchronous handler', () => {
  const tick = (n: number) => ['Tick', n];
  test.each([
    ['D', ['D', ['Multiply', tick(3), 'x'], 'x'], '3'],
    [
      'Integrate',
      ['Integrate', ['Multiply', tick(3), 'x'], ['Limits', 'x', 0, 1]],
      '3/2',
    ],
    ['Limit', ['Limit', ['Multiply', tick(3), 'x'], 'x', 2], '6'],
    ['Solve', ['Solve', ['Equal', ['Multiply', tick(3), 'x'], 6], 'x'], '[2]'],
    ['a called function', ['D', ['f', 'x'], 'x'], '5'],
  ])('%s runs the handler once', async (_, e, expected) => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('Tick', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => {
        calls += 1;
        return x;
      },
    });
    ce.assign(
      'f',
      ce.expr(['Function', ['Multiply', tick(5), 't'], 't'] as never)
    );
    expect((await ce.expr(e as never).evaluateAsync()).toString()).toBe(
      expected
    );
    expect(calls).toBe(1);
  });

  test('a handler that gives no value ends', async () => {
    const ce = new ComputeEngine();
    ce.declare('Pass', {
      signature: '(number) -> number',
      evaluateAsync: async () => undefined,
    });
    const e = await ce.expr(['D', ['Pass', 'x'], 'x']).evaluateAsync();
    expect(e.has('Derivative')).toBe(true);
  });
});

describe('A name alone, and bounds with no variable', () => {
  const valueWith = (e: unknown, x?: number) => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.expr(['Function', ['Multiply', ['Power', 'x', 2], 't'], 't'])
    );
    if (x !== undefined) ce.assign('x', x);
    return ce
      .expr(e as never)
      .evaluate()
      .toString();
  };
  test.each([
    ['Integrate', ['Integrate', 'x', ['Limits', 0, 1]]],
    ['Integrate, with bounds alone', ['Integrate', 'x', 0, 1]],
    ['Limit', ['Limit', 'x', 0]],
    ['a constant', ['D', 'Pi']],
    ['a constant with bounds', ['Integrate', 'Pi', ['Limits', 0, 1]]],
    ['a constant, sampled', ['NIntegrate', 'Pi', 0, 1]],
    ['a number', ['Integrate', 2, ['Limits', 0, 1], ['Limits', 0, 2]]],
  ])('a value that is not a function is a type error: %s', (_, e) => {
    expect(valueWith(e, 4)).toMatch(/incompatible-type", "function"/);
  });

  // The `x` of `g` is not the parameter `x` of the function.
  test.each([[['Limits', 'Nothing', 0, 1]], [['Limits', 0, 1]]])(
    'the parameter of a function is its own: %j',
    (limits) => {
      const f = ['Function', ['g', 2], 'x'];
      expect(valueWith(['Integrate', f, limits])).toBe('2x^2');
    }
  );

  test('a variable can have the name of an operator', () => {
    const ce = new ComputeEngine();
    const value = (s: string) => ce.parse(s).evaluate().toString();
    expect(value('\\int_0^1 N\\,dN')).toBe('1/2');
    expect(value('\\lim_{x\\to 0} N')).toBe('N');
  });

  test('the limit of an orthogonal polynomial keeps its digits', () => {
    const ce = new ComputeEngine();
    const e = ce.expr(['Limit', ['LegendreP', 60, 'x'], 'x', 0.95]);
    expect(e.N().re).toBeCloseTo(0.16692319072686865, 12);
  });
});

describe('The effects of a formula', () => {
  test.each([
    [['D', ['Multiply', ['Random'], 'x'], 'x']],
    [['Integrate', ['Multiply', ['Random'], 'x'], ['Limits', 'x', 0, 1]]],
    [['Limit', ['Multiply', ['Random'], 'x'], 'x', 0]],
    [['Solve', ['Multiply', ['Random'], 'x'], 'x']],
  ])('%j', (e) => {
    expect(new ComputeEngine().expr(e as never).effects).toEqual(['random']);
  });
});

describe('A list read after a local that it reads changed', () => {
  const g = (body: string, x: string): Case => [
    `function g(c) { let t = c; let L = map(j => ${body}, 1..oo); t = 9; L[1] }\ng(4)`,
    x,
  ];
  check([
    g('sin(t)*j', 'sin(4)'),
    // A function with no definition computes nothing.
    g('q(t)*j', 'q(4)'),
    g('integrate(q(t), t)', '((t) => int(q(t) dt))|_(4)'),
  ]);
});

describe('A set of equations with a domain', () => {
  // The set is not a set-builder: the name is the one that `Solve` names.
  test.each(['x', 'i', 'e', 'Pi'])('the unknown %s', (v) => {
    const ce = new ComputeEngine();
    const items = [
      ['Equal', ['Power', v, 2], 4],
      ['Element', v, ['Range', 1, 5]],
    ];
    const solve = ce.expr(['Solve', ['Set', ...items], v] as never);
    expect(solve.evaluate().toString()).toBe('[2]');
  });
});

describe('The derivative of the smallest or the largest of several numbers', () => {
  check([
    ['D(min([x^2, sin(x)]), x)', 'At([2x,cos(x)], ArgMin([x^2,sin(x)]))'],
    ['D(min(x^2, sin(x)), x)', 'At([2x,cos(x)], ArgMin([x^2,sin(x)]))'],
    ['let x = 3\nD(max(x, 1), x)', '1'],
    ['let x = -3\nD(max(x, 1), x)', '0'],
  ]);
});

describe('Another number of names', () => {
  it.each([
    'map(k*x, [1, 2])',
    'D(k*x)',
    'integrate(k*x)',
    'integrate(k*x, 0, 1)',
    'limit(k*x, 0)',
    'series(k*x)',
    'solve(k*x == 1)',
    'nSolve(k*x == 1)',
    'nIntegrate(k*x, 0, 1)',
    'nLimit(k*x, 0)',
    'nd(k*x, 0)',
    '[1, 2] |> k*x',
  ])('%s is an error that names k and x', (call) => {
    for (const source of [call, `let k = 2\n${call}`]) {
      const error = errorOf(source);
      expect(error).toMatch(/callback-arity/);
      expect(error).toMatch(/has 2 names: `k`, `x`\. Write the function/);
    }
  });

  it('is an error for the parameter of a function that holds the call', () => {
    expect(errorOf('function g(a) { D(a*x) }\ng(2)')).toMatch(
      /has 2 names: `a`, `x`/
    );
  });

  it('says how to name the variable', () => {
    expect(errorOf('integrate(k*x, 0, 1)')).toMatch(
      /`integrate\(k \* x, \(x, a, b\)\)`/
    );
  });

  it('is a type error for a constant', () => {
    expect(errorOf('integrate(5, 0, 1)')).toMatch(/incompatible-type/);
  });

  check([
    ['jacobianMatrix(x^2*y)', '[2x * y,x^2]'],
    ['fold(a + b, 0, [1, 2, 3])', '6'],
  ]);
});

describe('A name alone is the name of a function', () => {
  check([
    ['map(f, [1, 2])', '[f(1),f(2)]'],
    ['limit(f, 3)', 'lim_(x -> 3) f(x)'],
    ['let f = x => x^2\nD(f)', '(x) => 2x'],
    ['function h(p) { D(p) }\nh(x => x^3)', '(x) => 3x^2'],
    [
      'function g(k) { let f = z => z*k; if q > 0 { limit(f, 2) } else { 0 } }\ng(5)',
      'If(0 < q, {lim_(z -> 2) {5z}}, {0})',
    ],
  ]);

  it.each([
    'map(G, [1, 2])',
    'D(G)',
    'integrate(G)',
    'integrate(G, 0, 1)',
    'limit(G, 0)',
    'series(G)',
    'solve(G)',
    'jacobianMatrix(G)',
    'nIntegrate(G, 0, 1)',
    'nLimit(G, 0)',
    'nd(G, 0)',
  ])('%s is an error for a stored formula', (call) => {
    expect(errorOf(`let G = sin(x)\n${call}`)).toMatch(
      /incompatible-type|is not a function/
    );
  });
});

describe('evaluate(e) is replaced by its value first', () => {
  check([
    ['let k = 2\nmap(evaluate(k)*x, [1, 2])', '[2,4]'],
    ['let k = 2\nsort([1, 3, 2], -evaluate(k)*x)', '[3,2,1]'],
    ['let k = 2\nfilter([1, 3, 2], x > evaluate(k))', '[3]'],
    ['let k = 2\n5 |> evaluate(k)*x', '10'],
    ['let k = 2\nD(evaluate(k)*x)', '(x) => 2'],
    ['let k = 2\nintegrate(evaluate(k)*x, 0, 1)', '1'],
    ['let k = 2\nlimit(evaluate(k)*x, 3)', '6'],
    ['let k = 2\nsolve(evaluate(k)*x == 4)', '[2]'],
    ['let k = 2\njacobianMatrix(evaluate(k)*x*y)', '[2y,2x]'],
    ['let G = x\nnIntegrate(evaluate(2*G), 0, 1)', '1'],
  ]);
});

describe('A named variable of a numerical operator', () => {
  check([
    // The variable is the operator's own, and the bounds are read around it.
    [
      'function g(x) { [round(6*nIntegrate(x^2, (x, 0, 1))) for k in 1..2] }\ng(5)',
      '[2,2]',
    ],
    ['map(x => round(nIntegrate(x^2, (x, 0, x))), [3, 6])', '[9,72]'],
    ['function g(x) { round(nd(x^2, x, x)) }\ng(5)', '10'],
    ['function g(x) { nLimit(x^2, x, 3) }\ng(5)', '9'],
    [
      'function g(p, x) { [round(6*nIntegrate(p, (x, 0, 1))) for k in 1..2] }\ng(x^2, 5)',
      '[2,2]',
    ],
    ['let k = 2\nnIntegrate(k*x, (x, 0, 1))', '1'],
    ['let x = 7\nnIntegrate(2*x, (x, 0, 1))', '1'],
    ['let G = x\nnIntegrate(2*G, (x, 0, 1))', '1'],
    ['let k = 2\nround(nd(k*x^2, x, 3))', '12'],
    ['let x = 5\nround(nd(x^2, x, x))', '10'],
    ['nLimit(abs(x)/x, x, 0, -1)', '-1'],
    ['nLimit(x + 1, symbol("x"), 2)', '3'],
    ['limit(x + 1, symbol("x"), 2)', '3'],
    ['function f(t) { t }\nnLimit(f, 0, 1)', '0'],
    ['let G = x^2\nround(findRoot(G - 4, (x, 1)).parameters["x"])', '2'],
    ['let x = 9\nround(findRoot(x^2 - 4, (x, 1)).parameters["x"])', '2'],
  ]);

  it('is an error with a function', () => {
    expect(errorOf('findRoot(x => x^2 - 2, x)')).toMatch(/unexpected-argument/);
  });
});

describe('LaTeX', () => {
  it.each([
    ['\\int_0^1 x^2', '1/3'],
    ['\\int_0^1 kx\\,dx', '1'],
    ['\\lim_{x\\to 0} \\frac{\\sin(kx)}{x}', '2'],
    ['\\frac{d}{dx} kx^2', '4x'],
    ["\\sin'(x)", 'cos(x)'],
  ])('%s gives %s', (latex, value) => {
    const ce = new ComputeEngine();
    ce.assign('k', 2);
    expect(ce.parse(latex).evaluate().toString()).toBe(value);
  });

  it('refuses an integral of two names with no differential', () => {
    const e = new ComputeEngine().parse('\\int_0^1 kx');
    expect(e.isValid).toBe(false);
  });
});

// A write to a local of the formula stays in it, as in the function of a `map`.
describe('The effects of a formula leave out its locals', () => {
  it.each([
    [
      'function g(p) { limit(x => { let u = 1; u = u + 1; u*x }, 2) }',
      'g(1)',
      '4',
    ],
    [
      'function g(p) { limit(do { let u = 1; u = u + 1; u*x }, x, 2) }',
      'g(1)',
      '4',
    ],
  ])('%s', (definition, call, value) => {
    expect(valueOf(`${definition}\n${call}`)).toBe(value);
  });

  // The formula runs during the call: `c` in the function is a local of the call.
  it.each([
    ['function g(p) { let c = 0; limit(x => { c = x; c*x }, 2) }', []],
    [
      'let c = 0\nfunction g(p) { limit(x => { c = x; c*x }, 2) }',
      ['scope-not-declared'],
    ],
  ])(
    'a write needs the scope effect when it leaves the call: %s',
    (source, codes) => {
      const { diagnostics } = executeEpsil(new ComputeEngine(), source);
      expect(diagnostics.map((x) => x.code)).toEqual(codes);
    }
  );
});

// The value of the body of `h(u)` at 1.5, compiled to JavaScript, or `undefined` when
// the compilation declines.
function compiledValue(setup: string, body: string): number | undefined {
  const ce = new ComputeEngine();
  executeEpsil(ce, `${setup}\nfunction h(u: real) { ${body} }`);
  try {
    const { run } = compile(ce.expr(['h', 'v']), { fallback: false });
    return run!({ v: 1.5 }) as number;
  } catch {
    return undefined;
  }
}

describe('The name of a parameter that holds a function does not change the result', () => {
  it.each([
    ['a', 'b'],
    ['f', 'f'],
  ])('%s and %s', (a, b) => {
    const source = [
      'function g(f) { D(f(x), x) }',
      `function k(${a}) { h(z => ${a}(z) + 1) }`,
      `function h(${b}) { g(z => ${b}(z) + 1) }`,
      'k(z => z^2)',
    ].join('\n');
    expect(valueOf(source)).toBe('2x');
  });
});

describe('Compiled code gives the same value', () => {
  it.each([
    ['', 'integrate(x^2, 0, u)', 1.125],
    ['let x = 7', 'integrate(x^2, 0, u)', 1.125],
    ['let k = 2', 'integrate(k*x, (x, 0, u))', 2.25],
    ['let G = x^2', 'integrate(G, (x, 0, u))', 1.125],
    ['', 'nIntegrate(x^2, 0, u)', 1.125],
    ['let k = 2', 'nIntegrate(k*x, (x, 0, u))', 2.25],
    ['', 'nd(u*x^3, x, 2)', 18],
    ['let k = 2', 'D(k*u^2, u)', 6],
    ['', 'D(x^2)(u)', 3],
  ])('%s: %s', (setup, body, value) => {
    expect(compiledValue(setup, body)).toBeCloseTo(value, 8);
  });

  it.each([
    ['let G = x^2', 'nIntegrate(x => G, 0, u)'],
    ['let G = x^2', 'nd(x => G, u)'],
    ['let G = x^2', 'nIntegrate(G, 0, u)'],
    // A computation in the formula runs in the program, and not at compile time.
    ['let k = 2', 'integrate(evaluate(k)*x, 0, u)'],
  ])('or declines, %s: %s', (setup, body) => {
    expect(compiledValue(setup, body)).toBeUndefined();
  });
});
