import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';
import '../../utils'; // For snapshot serializers

// A structural algorithm that holds its expression operand (Solve, Integrate,
// Limit) must reduce a transformer head (Simplify, Expand, Factor, …) before
// running: `Solve(Simplify(eq), x)` means "simplify, then solve", not "solve
// an expression whose operator is Simplify" (which finds no roots). This is
// how a multi-stage pipeline (`expr |> Simplify |> Solve`) reaches the
// algorithm. (Tycho 0.72.0 report, open item 7.)
//
// Blanket evaluation would be unsound: an `Equal` collapses to a boolean, and
// assigned symbol values would substitute into the unknown. Only the curated
// transformer heads are reduced — see `reduceTransformerHead()` in
// boxed-expression/utils.ts.

const ce = new ComputeEngine();

describe('Transformer-head reduction in hold operators', () => {
  describe('Solve', () => {
    test('Solve(Simplify(expr), x) solves the simplified expression', () => {
      const e = ce.box([
        'Solve',
        ['Simplify', ['Add', ['Power', 'x', 2], ['Multiply', 2, 'x'], 1]],
        'x',
      ]);
      expect(e.evaluate().json).toEqual(['List', -1]);
    });

    test('the pipeline `expr |> Simplify |> Solve` (Tycho repro)', () => {
      const e = ce.parse(
        'x^2+2x+1\\rhd\\operatorname{Simplify}\\rhd\\operatorname{Solve}'
      );
      expect(e.evaluate().json).toEqual(['List', -1]);
    });

    test('Solve(Expand(product), x) solves the expanded polynomial', () => {
      const e = ce.box([
        'Solve',
        ['Expand', ['Multiply', ['Add', 'x', 1], ['Add', 'x', 2]]],
        'x',
      ]);
      expect(e.evaluate().json).toEqual(['List', -1, -2]);
    });

    test('an Equal equation still solves (no relational collapse)', () => {
      const e = ce.box(['Solve', ['Equal', ['Power', 'x', 2], 1], 'x']);
      expect(e.evaluate().json).toEqual(['List', 1, -1]);
    });

    test('unknown inference still works through a transformer head', () => {
      const e = ce.box(['Solve', ['Simplify', ['Add', ['Power', 'x', 2], -4]]]);
      expect(e.evaluate().json).toEqual(['List', 2, -2]);
    });
  });

  describe('Integrate', () => {
    test('∫ Simplify(x²) dx integrates the simplified integrand', () => {
      const e = ce.box(['Integrate', ['Simplify', ['Power', 'x', 2]], 'x']);
      expect(e.evaluate().json).toEqual([
        'Multiply',
        ['Rational', 1, 3],
        ['Power', 'x', 3],
      ]);
    });

    test('plain and nested definite integrals are unchanged', () => {
      expect(ce.parse('\\int_0^1 x^2 dx').evaluate().json).toEqual([
        'Rational',
        1,
        3,
      ]);
      expect(
        ce.parse('\\int_0^1\\int_3^4 xy\\,dx\\,dy').evaluate().json
      ).toEqual(['Rational', 7, 4]);
    });
  });

  describe('Limit', () => {
    test('Limit(Simplify(sin x / x), 0) computes the limit', () => {
      const e = ce.box([
        'Limit',
        ['Simplify', ['Divide', ['Sin', 'x'], 'x']],
        0,
      ]);
      expect(e.evaluate().json).toEqual(1);
    });

    test('plain limit is unchanged', () => {
      expect(
        ce.parse('\\lim_{x\\to 0}\\frac{\\sin x}{x}').evaluate().json
      ).toEqual(1);
    });
  });

  // CE-1640
  describe('D', () => {
    const square = ['Power', ['Add', 'x', 1], 2];

    test('D(Expand((x + 1)²), x) differentiates the expanded expression', () => {
      const e = ce.box(['D', ['Expand', square], 'x']);
      expect(e.evaluate().json).toEqual(['Add', ['Multiply', 2, 'x'], 2]);
    });

    test('D(Simplify((x + 1)²), x) differentiates the simplified expression', () => {
      const e = ce.box(['D', ['Simplify', square], 'x']);
      expect(e.evaluate().json).toEqual(['Add', ['Multiply', 2, 'x'], 2]);
    });

    test('the derivative of a transformer call parsed from LaTeX', () => {
      const e = ce.parse('\\frac{d}{dx}\\operatorname{Expand}((x+1)^2)');
      expect(e.evaluate().json).toEqual(['Add', ['Multiply', 2, 'x'], 2]);
    });

    test('an Abs that the transformer adds is not differentiated', () => {
      const e = ce.box(['D', ['Simplify', ['Sqrt', ['Power', 'x', 2]]], 'x']);
      expect(e.evaluate().operator).toEqual('D');
    });

    test('a transformer call inside a product follows the product rule', () => {
      const e = ce.box([
        'D',
        ['Multiply', 'x', ['Factor', ['Add', ['Power', 'x', 2], -1]]],
        'x',
      ]);
      // 2x² + (x − 1)(x + 1) = 3x² − 1
      expect(e.evaluate().toString()).toEqual('2x^2 + (x - 1) * (x + 1)');
    });

    test('the variable of differentiation stays symbolic when it has a value', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('x', 5);
      const e = ce2.box(['D', ['Expand', square], 'x']);
      expect(e.evaluate().json).toEqual(['Add', ['Multiply', 2, 'x'], 2]);
    });

    test('the second derivative of a transformer call', () => {
      const e = ce.box(['D', ['Expand', square], 'x', 'x']);
      expect(e.evaluate().json).toEqual(2);
    });
  });

  // The reduction evaluates a transformer in the scope of the block that
  // holds it, and rebuilds the block on its own scope: the statement then
  // reads the local of the block (CE-2766).
  describe('A transformer in a statement of a block', () => {
    const block = (statement: unknown) => [
      'Block',
      ['Declare', 'a', "'integer'"],
      ['Assign', 'a', 3],
      statement,
    ];

    test('an integral reads the local of the block', () => {
      const e = ce.box([
        'Integrate',
        [
          'Multiply',
          'x',
          ['Evaluate', block(['Expand', ['Multiply', 2, 'a']])],
        ],
        'x',
      ]);
      expect(e.evaluate().json).toEqual(['Multiply', 3, ['Power', 'x', 2]]);
    });

    test('a limit reads the local of the block when the variable has a value', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('x', 5);
      const e = ce2.box([
        'Limit',
        block(['Expand', ['Multiply', 'a', 'x', ['Add', 'x', 1]]]),
        'x',
        1,
      ]);
      expect(e.evaluate().json).toEqual(6);
    });

    test('a limit reads the local of the block next to an inlined call', () => {
      const ce2 = new ComputeEngine();
      ce2
        .box(['Assign', 'c0', ['Function', ['Multiply', 7, 'a'], 'a']])
        .evaluate();
      const e = ce2.box([
        'Limit',
        [
          'Block',
          ['Declare', 'c', "'integer'"],
          ['Assign', 'c', 5],
          ['Add', ['Multiply', 'c', ['Power', 'x', 2]], ['c0', 1]],
        ],
        'x',
        1,
      ]);
      expect(e.evaluate().json).toEqual(12);
    });

    test('the block that Expand returns keeps its local', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('k', 2);
      const e = ce2.box([
        'Expand',
        [
          'Block',
          ['Declare', 'j', "'integer'"],
          ['Assign', 'j', 5],
          ['Multiply', 'j', 'k', 'x'],
        ],
      ]);
      expect(e.evaluate().evaluate().json).toEqual(['Multiply', 10, 'x']);
    });

    test('a transformer in the initial value of a local is evaluated by the block', () => {
      const ce2 = new ComputeEngine();
      ce2.assign('t', 4);
      const e = ce2.box([
        'Integrate',
        [
          'Multiply',
          'x',
          [
            'Block',
            [
              'Declare',
              'u',
              "'integer'",
              ['Evaluate', ['Expand', ['Multiply', 2, 't']]],
            ],
            'u',
          ],
        ],
        'x',
      ]);
      // The local `u` is 2 × 4 = 8, and ∫ 8x dx = 4x²
      expect(e.evaluate().json).toEqual(['Multiply', 4, ['Power', 'x', 2]]);
    });

    test('a transformer under the index of a sum reads the index', () => {
      const e = ce.box([
        'Integrate',
        [
          'Sum',
          ['Expand', ['Power', ['Add', 'n', 'x'], 2]],
          ['Limits', 'n', 1, 3],
        ],
        'x',
      ]);
      // ∫ Σₙ (n + x)² dx = x³ + 6x² + 14x
      expect(e.evaluate().json).toEqual([
        'Add',
        ['Power', 'x', 3],
        ['Multiply', 6, ['Power', 'x', 2]],
        ['Multiply', 14, 'x'],
      ]);
    });
  });
});

describe('CE-4267: an operator that holds a formula applies a function literal in it', () => {
  const run = (src: string) => {
    const engine = new ComputeEngine();
    const { value, diagnostics } = executeEpsil(engine, src);
    expect(diagnostics ?? []).toEqual([]);
    return { engine, value: value! };
  };

  // `q` gets a value after the call: the branch is held when the call ends, and
  // it holds the literal in place of the name of the local function.
  test.each([
    [
      'a local function',
      'function g(a) { let f = z => z + a; if q > 0 { solve(f(x) == 2, x) } else { [0] } }\ng(5)',
    ],
    [
      'a function given as an argument',
      'function g(f) { if q > 0 { solve(f(x) == 2, x) } else { [0] } }\ng(z => z + 5)',
    ],
  ])('Solve in an undecided If calls %s', (_, src) => {
    const { engine, value } = run(src);
    expect(value.operator).toBe('If');
    engine.assign('q', 1);
    expect(value.evaluate().toString()).toBe('[-3]');
    expect(run(`let q = 1\n${src}`).value.toString()).toBe('[-3]');
  });

  test.each([
    ['solve(F(x) == 4, x)', 'z => z^2', '[2,-2]'],
    ['solve(F(F(x)) == 9, x)', 'z => z + 2', '[5]'],
    ['solve(F(2x) == 2, x)', 'x => x + 5', '[-3/2]'],
    ['solve(F(1) == 2, x)', 'z => z + x', '[1]'],
    ['solve(F(x, x + 1) == 3, x)', '(a, b) => a + b', '[1]'],
    ['solve([F(x) == 4, x - y == 2], [x, y])', 'z => z + y', '[(3, 1)]'],
    ['nSolve(F(x) == 1, x)', 'z => 2z', '[0.5]'],
    ['expand(F(x + 1))', 'z => z^2', 'x^2 + 2x + 1'],
    ['factor(F(x))', 'z => z^2 - 1', '(x - 1) * (x + 1)'],
    ['polynomialDegree(F(x), x)', 'z => z^2 - 1', '2'],
    ['polynomialGCD(F(x), x - 1, x)', 'z => z^2 - 1', 'x - 1'],
    ['limit(F(x), x, 0)', 'z => sin(z) / z', '1'],
  ])('%s with F = %s is the same by name and in place', (src, f, expected) => {
    const named = run(`let F = ${f}\n${src}`).value;
    const applied = run(src.replaceAll('F(', `(${f})(`)).value;
    expect(named.toString()).toBe(expected);
    expect(applied.toString()).toBe(expected);
  });

  test.each([
    ['solve(f(x) == 3, x)', '[3/2]'],
    ['limit(f(x), x, 1)', '2'],
    ['limit(f(x), x, f(0))', '14'],
    ['D(f(x)^2, x)', '56'],
    ['solve(f(x) == 3, x) + f(0)', '[17/2]'],
  ])(
    'CE-4577: %s keeps its variable in a deferred local function',
    (expr, expected) => {
      const src = `function g(x) { let f = z => z + x; if q > 0 { ${expr} } else { 0 } }
g(7)`;
      expect(run(`let q = 1\n${src}`).value.toString()).toBe(expected);
      const { engine, value } = run(src);
      expect(value.operator).toBe('If');
      engine.assign('q', 1);
      expect(value.evaluate().toString()).toBe(expected);
    }
  );

  test.each([
    ['solve(f(x) == 3, x)', '[3/2]'],
    ['limit(f(x), x, 2)', '4'],
    ['D(f(x)^2, x)', '8x'],
  ])(
    'a formula argument supplies the variable in deferred %s',
    (expr, expected) => {
      const { engine, value } = run(
        `function g(a) { let f = z => z + a; if q > 0 { ${expr} } else { 0 } }\ng(x)`
      );
      engine.assign('q', 1);
      expect(value.evaluate().simplify().toString()).toBe(expected);
    }
  );

  test('CE-4585: the free name of a function argument is not the unknown', () => {
    const src = `function g(f) { if q > 0 { solve(f(x) == 3, x) } else { [0] } }
g(z => z + x)`;
    expect(run(`let q = 1\n${src}`).value.toString()).toBe('[3 - x]');
    const { engine, value } = run(src);
    engine.assign('q', 1);
    expect(value.evaluate().toString()).toBe('[3 - x]');
  });

  // The `x` of the function is the one of the caller, and the `x` of a formula
  // argument is the unknown.
  test.each([
    ['nSolve(f(x) == 3, x)', 'f', 'z => z + x', '[3 - x]'],
    ['solve(f(x) == 3)', 'f', 'z => z + x', '[3 - x]'],
    ['solve(f(f(x)) == 3, x)', 'f', 'z => z + x', '[-2x + 3]'],
    ['solve(expand(f(x)^2) == 9, x)', 'f', 'z => z + x', '[3 - x,-x - 3]'],
    [
      'solve([f(x) == 3, x - y == 2], [x, y])',
      'f',
      'z => z + y',
      '[(3 - y, 1 - y)]',
    ],
    ['solve(f(x) + p == 3, x)', 'f, p', 'z => z + x, 2x', '[-1/3 * x + 1]'],
    ['solve(f(x) == p, x)', 'f, p', 'z => z + x, 5', '[5 - x]'],
    ['solve(f(x) == 3, x)', 'f, x', 'z => z + x, 7', '[3 - x]'],
    ['solve(f(x) == 3, x)', 'f', 'z => z + 5', '[-2]'],
  ])(
    'CE-4585: %s in g(%s) called with %s, decided and undecided',
    (expr, params, args, expected) => {
      const src = `function g(${params}) { if q > 0 { ${expr} } else { [0] } }
g(${args})`;
      expect(run(`let q = 1\n${src}`).value.toString()).toBe(expected);
      const { engine, value } = run(src);
      engine.assign('q', 1);
      expect(value.evaluate().toString()).toBe(expected);
    }
  );

  test.each([
    ['a function called by name', 'function h(z) { z + x }', 'h', '[3 - x]'],
    ['the value of a variable', 'let a = x + 1', 'z => z + a', '[3 - a]'],
  ])('CE-4585: the name is read through %s', (_, before, arg, expected) => {
    const src = `${before}\nfunction g(f) { solve(f(x) == 3, x) }\ng(${arg})`;
    expect(run(src).value.toString()).toBe(expected);
  });

  // The `x` in the body of a function called in the equation is the unknown,
  // and the `x` of the function argument is the one of the caller.
  test.each([
    [
      'function g(f) { let h = z => z + x; solve(f(x) + h(x) == 6, x) }',
      '[-1/3 * x + 2]',
    ],
    [
      'function k(z) { z * x }\nfunction g(f) { solve(f(x) + k(2) == 6, x) }',
      '[-1/3 * x + 2]',
    ],
    ['function g(f) { let h = z => f(z) + 1; solve(h(x) == 3, x) }', '[2 - x]'],
  ])('CE-4585: a function called in the equation, in %s', (src, expected) => {
    expect(run(`${src}\ng(z => z + x)`).value.toString()).toBe(expected);
  });

  test.each([
    ['solve(f(x) == 3, x)', 'z => h(z) + x', '[-x - "x_1" + 3]'],
    ['solve(f(x) + h(1) == 3, x)', 'z => z + x', '[-x - "x_1" + 2]'],
  ])(
    'CE-4585: the new name of the unknown of %s is not a name that h reads',
    (expr, arg, expected) => {
      const src = `function h(z) { z + x_1 }\nfunction g(f) { ${expr} }\ng(${arg})`;
      expect(run(src).value.toString()).toBe(expected);
    }
  );

  test('CE-4585: a recursive function applies its function argument once', () => {
    const src = `function g(f, n) { if n == 0 { solve(f(x) == 3, x) } else { g(z => f(z) + 1, n - 1) } }
let r = g(z => z + x, 2)
evaluate(r)`;
    expect(run(src).value.toString()).toBe('[1 - x]');
  });

  // The type, the assumptions and the stored formulas are read by the name of the
  // unknown, so it cannot get another name.
  test.each([
    ['assume(x > 0)', 'solve(f(x^2) == 4 + f(0), x)'],
    ['let x: integer', 'solve(2*x + f(0) == 3 + f(0), x)'],
    ['let x_1: integer', 'solve(2*x + f(0) == 3 + f(0), x)'],
    [
      'let c = x\nfunction h(z) { z + c }',
      'solve(h(x) + c + f(0) == 4 + f(0), x)',
    ],
    ['let c = x', 'let h = z => f(z) + x; solve(h(x) == c, x)'],
  ])('CE-4585: after %s, %s stays unevaluated', (before, expr) => {
    const src = `${before}\nfunction g(f) { ${expr} }\ng(z => z + x)`;
    expect(run(src).value.operator).toBe('Solve');
  });

  test('CE-4585: a domain of the unknown does not restrict the name of the caller', () => {
    const src = 'function g(f) { solve(f(x) == 3, x in 1..5) }\ng(z => z * x)';
    expect(run(src).value.operator).toBe('Solve');
  });

  test('the other parameters of the local function keep their values', () => {
    const { engine, value } = run(
      'function g(x, a) { let f = z => z + x + a; if q > 0 { solve(f(x) == 3, x) } else { [0] } }\ng(7, 5)'
    );
    engine.assign('q', 1);
    expect(value.evaluate().toString()).toBe('[-1]');
  });

  test.each([
    ['solve(add(5)(x) == 2, x)', '[-3]'],
    ['expand(add(5)(x))', 'x + 5'],
  ])(
    'CE-4579: the returned function reads its enclosing parameter in %s',
    (expr, expected) => {
      expect(run(`let add = a => b => a + b\n${expr}`).value.toString()).toBe(
        expected
      );
    }
  );

  test('a function that a call returns is applied', () => {
    expect(
      run(
        'let pick = () => (z => z^2)\nsolve(pick()(x) == 4, x)'
      ).value.toString()
    ).toBe('[2,-2]');
  });

  test('the index of a sum is the index in a literal written in the sum', () => {
    const src = 'expand(sum((z => z * k)(x), k, 1, 3))';
    const { value } = run(`let k = 10\n${src}`);
    expect(value.evaluate().simplify().toString()).toBe('6x');
    // The function `F` is written outside the sum: it reads the variable `k`.
    const named = run(
      'let k = 10\nlet F = z => z * k\nexpand(sum(F(x), k, 1, 3))'
    );
    expect(named.value.evaluate().simplify().toString()).toBe('30x');
  });

  test.each([
    ['of several statements', '(z => { let k = 2; k * z })(x) == 6'],
    ['with another number of arguments', '((a, b) => a * b)(x) == 4'],
  ])('a literal %s stays, and Solve gives no answer', (_, equation) => {
    expect(run(`solve(${equation}, x)`).value.operator).toBe('Solve');
  });

  // The body reads its parameter twice, and the call evaluates the argument
  // once.
  test.each([
    ['in place', 'expand((z => z * (z + 1))(random()))'],
    ['by name', 'let F = z => z * (z + 1)\nexpand(F(random()))'],
    [
      'in an operator that evaluates it for each element',
      'let F = z => repeat(z, 3)\nexpand(F(random()))',
    ],
  ])('an argument with an effect is not copied, %s', (_, src) => {
    const text = run(src).value.toString();
    expect(text.match(/Random\(\)/g)).toHaveLength(1);
    expect(text).not.toMatch(/Repeat/);
  });

  test.each([
    '((a, b) => b / a)(random(), random())',
    '(z => random() / z)(random())',
  ])('Expand preserves the order of draws in %s', (call) => {
    const { engine, value } = run(`expand(${call})`);
    const direct = run(`withRandomSeed(1, ${call})`).value;
    expect(engine.box(['WithRandomSeed', 1, value]).evaluate().json).toEqual(
      direct.json
    );
  });

  test('an argument with an effect that the body reads once is put in place', () => {
    const src = 'let F = z => z + 1\npolynomialDegree(F(random() * x), x)';
    expect(run(src).value.toString()).toBe('1');
  });

  // The value of the call is not the body with the argument itself in place of
  // the parameter: a rest parameter is a list, and a mapped one is an element.
  test.each([
    ['a rest parameter', '(...r) => length(r)', '[1, 2]', '1'],
    [
      'a rest parameter after another',
      '(a, ...r) => a + length(r)',
      '3, [1, 2]',
      '4',
    ],
    [
      'a mapped parameter',
      '(z: broadcastable<number>) => 7',
      '[1, 2]',
      '[7,7]',
    ],
  ])('a literal with %s has the value of its call', (_, f, args, expected) => {
    expect(run(`(${f})(${args})`).value.toString()).toBe(expected);
    for (const src of [
      `expand((${f})(${args}))`,
      `let F = ${f}\nexpand(F(${args}))`,
    ])
      expect(run(src).value.evaluate().toString()).toBe(expected);
  });

  test('a mapped parameter is not inlined for a call that can give a list', () => {
    const engine = new ComputeEngine();
    engine.declare('Pick', {
      signature: '(number) -> number | list<number>',
      evaluate: () => engine.box(['List', 1, 2]),
    });
    const f = ['Function', 7, ['Typed', 'z', "'broadcastable<any>'"]];
    const applied = ['Apply', f, ['Pick', 'x']];
    const value = engine.box(['Expand', applied] as any).evaluate();
    expect(value.evaluate().toString()).toBe('[7,7]');
  });

  test('a mapped parameter is not inlined for the parameter of a function', () => {
    const f = 't => ((z: broadcastable<any>) => 7)(t)';
    expect(run(`(${f})([1, 2])`).value.toString()).toBe('[7,7]');
    expect(run(`expand(${f})([1, 2])`).value.evaluate().toString()).toBe(
      '[7,7]'
    );
  });

  test('a formula in place of a mapped parameter is inlined', () => {
    const src = 'expand(((z: broadcastable<real>) => z^2)(x + 1))';
    expect(run(src).value.toString()).toBe('x^2 + 2x + 1');
  });

  test('an argument with an effect is not moved into a branch', () => {
    const src = 'expand((z => if q > 0 { z } else { 0 })(random()))';
    expect(run(src).value.operator).toBe('Apply');
  });

  test('the error of an argument is not lost', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'solve(x == ((z: string) => 5)(3), x)'
    );
    expect(value!.isValid).toBe(false);
  });
});

describe('CE-4533: a call of a function with a rest parameter', () => {
  test.each(['(...r) => r[1]', '(a, b) => a'])(
    'CE-4783: %s propagates a dimension error in the unused argument',
    (f) => {
      const call = (arg: string) =>
        executeEpsil(new ComputeEngine(), `let F = ${f}\nexpand(F(2, ${arg}))`)
          .value.evaluate()
          .toString();
      expect(call('[[1,2]] * [[1,2]]')).toBe(
        'Error("incompatible-dimensions", "2 vs 1")'
      );
      for (const arg of ['[1,2] < [1,2,3]', 'log([1,2],[1,2,3])'])
        expect(call(arg)).toBe('Error("incompatible-dimensions", "2 vs 3")');
      expect(call('[[1,2]] * [[1],[2]]')).toBe('2');
    }
  );

  const run = (src: string) =>
    executeEpsil(new ComputeEngine(), src).value.toString();
  const AT = 'h(t, ...r) = t*r[1]\n';
  const PRODUCT = 'h(t, ...r) = Multiply(t, ...r)\n';

  test.each([
    [`${AT}integrate(h(x, 2), x)`, 'x^2'],
    [`${AT}integrate(h(x, 2, [[1,2]] * [[1],[2]]), x)`, 'x^2'],
    [`${AT}solve(h(x, 2) == 8, x)`, '[4]'],
    [`${AT}D(h(x, 2), x)`, '2'],
    [`${PRODUCT}integrate(h(x, x), x)`, '1/3 * x^3'],
  ])('the witness %j', (src, expected) => {
    expect(run(src)).toBe(expected);
  });

  test.each([
    ['the variable in the rest', `${AT}integrate(h(2, x), x)`, 'x^2'],
    ['a free name in the rest', `${AT}solve(h(x, y) == 8, x)`, '[8 / y]'],
    [
      'an argument with the name of the rest',
      `${AT}integrate(h(x, r), x)`,
      '1/2 * r * x^2',
    ],
    [
      'a list in the rest',
      `${AT}integrate(h(x, [2, 3]), x)`,
      '[x^2,3/2 * x^2]',
    ],
    ['a call in the rest', `${AT}integrate(h(x, h(x, 2)), x)`, '2/3 * x^3'],
    ['an empty rest', `${PRODUCT}integrate(h(x), x)`, '1/2 * x^2'],
    ['several arguments', `${PRODUCT}solve(h(x, x, 2) == 8, x)`, '[2,-2]'],
    [
      'a rest parameter alone',
      'h(...r) = r[1]*r[2]\nintegrate(h(x, x), x)',
      '1/3 * x^3',
    ],
    [
      'the length of the rest',
      'h(t, ...r) = t^length(r)\nintegrate(h(x, 1, 2), x)',
      '1/3 * x^3',
    ],
    [
      'a spread of a list',
      `${AT}let xs = [2]\nintegrate(h(x, ...xs), x)`,
      'x^2',
    ],
    ['a literal', 'integrate(((t, ...r) => t*r[1])(x, 2), x)', 'x^2'],
  ])('%s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  // The call evaluates both arguments, and the body reads one.
  test('an argument of the rest with an effect is not dropped', () => {
    expect(run('let F = (...r) => r[1]\nexpand(F(random(), random()))')).toBe(
      'F(Random(), Random())'
    );
  });

  // The value of a call with an argument that gives an error is that error.
  test.each([
    ['a rest parameter', '(...r) => 42', 'RuntimeError("bad")'],
    ['a part of a rest parameter', '(...r) => r[1]', '2, RuntimeError("bad")'],
    ['an ordinary parameter', 'z => 42', 'RuntimeError("bad")'],
    [
      'a parameter read in a branch',
      '(n, z) => if n > 0 { z } else { 42 }',
      '0, RuntimeError("bad")',
    ],
  ])(
    'the error of an argument that the body does not evaluate stays, with %s',
    (_, f, args) => {
      const { value } = executeEpsil(
        new ComputeEngine(),
        `let F = ${f}\nexpand(F(${args}))`
      );
      expect(value.evaluate().toString()).toBe('Error("bad")');
    }
  );

  // The argument gives an error only for a value that comes later.
  test.each(['if t > 0 { RuntimeError("bad") } else { 1 }', 'G(t)'])(
    'the later error of the argument %s stays',
    (arg) => {
      const { value } = executeEpsil(
        new ComputeEngine(),
        `let G = u => if u > 0 { RuntimeError("bad") } else { 1 }\nlet F = z => 42\nexpand(t => F(${arg}))(1)`
      );
      expect(value.evaluate().toString()).toBe('Error("bad")');
    }
  );

  // The type of the argument is a number, and its value is an error.
  test.each([
    'correlation([1, 1, 1], [1, 2, 3])',
    '[10, 20, 30][1, 2]',
    'numberFrom("bad")',
  ])('the error of the library call %s stays', (arg) => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      `let F = z => 42\nexpand(F(${arg}))`
    );
    expect(value.evaluate().isValid).toBe(false);
  });

  test('an unread argument that gives no error does not keep the call', () => {
    expect(
      run(
        'let F = (t, ...r) => t*r[1]\nlet G = u => u^2 + 1\nlet xs = [3, 4]\nintegrate(F(x, 2, sin(x), G(x), xs[2], [x, 1]), x)'
      )
    ).toBe('x^2');
  });

  // The number of arguments that `...ys` stands for is not known.
  test.each([
    [
      'a rest parameter',
      `${AT}integrate(h(x, ...ys), x)`,
      'int(h(x, Spread("ys")) dx)',
    ],
    [
      'no rest parameter',
      'h(t) = t^2\nintegrate(h(...ys), x)',
      'x * h(Spread("ys"))',
    ],
  ])('a spread of a name with no value stays, with %s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });
});

describe('CE-3600: a call of a function whose body is a block', () => {
  const run = (src: string) =>
    executeEpsil(new ComputeEngine(), src).value.toString();
  const G = 'function g(u) {\n  let a = u - 1\n  a * (u + 1)\n}\n';

  test('the witness', () => {
    expect(
      run(`${G}function p(u) { (u - 1) * (u + 1) }
(expand(g(x)), expand(p(x)), expand(g(2)), coefficientList(g(x), x), simplify(g(x)))`)
    ).toBe('(x^2 - 1, x^2 - 1, 3, [1,0,-1], x^2 - 1)');
    expect(run(`${G}factor(g(x) - 3)`)).toBe('(x - 2) * (x + 2)');
    expect(run(`${G}polynomialDegree(g(x), x)`)).toBe('2');
  });

  test.each([
    [
      'a loop',
      'function s(n, t) { let r = 0; for i in 1..n { r = r + t^i }; r }\nexpand(s(3, x + 1))',
      'x^3 + 4x^2 + 6x + 3',
    ],
    [
      'a recursive function',
      'function f(n) { if n <= 1 { x } else { (x + n) * f(n - 1) } }\nexpand(f(3))',
      'x^3 + 5x^2 + 6x',
    ],
    [
      'a function that a call returns',
      'function pick(n) { let m = n; k => { let z = k; (z + 1) * (z - m) } }\nexpand(pick(2)(x))',
      'x^2 - x - 2',
    ],
    [
      'an element of the list that the call gives',
      'function l(u) { let a = u - 1; [a, u + 1] }\nexpand(l(x)[1] * l(x)[2])',
      'x^2 - 1',
    ],
    [
      'an argument that calls an unknown function',
      `${G}expand(g(w(y)))`,
      'w(y)^2 - 1',
    ],
  ])('%s', (_, src, expected) => {
    expect(run(src)).toBe(expected);
  });

  test('a call with an effect stays as written', () => {
    expect(
      run('function w(u) { let a = random(); a * (u + 1) }\nexpand(w(x))')
    ).toBe('w(x)');
    expect(run(`${G}expand(g(random()))`)).toBe('g(Random())');
  });

  test('a call whose value is a lazy collection stays as written', () => {
    const L = 'function l(u) { let a = u; [a * k * x for k in 1..3] }\n';
    expect(run(`${L}expand(l(x)[2])`)).toBe('At(l(x), 2)');
  });

  test('a call that reads the index of a sum stays as written', () => {
    expect(run(`${G}expand(sum(g(k) * x, (k, 1, n)))`)).toContain('g(k)');
  });

  // The variable of a polynomial operator is symbolic, also when it has a
  // value. A local of the body does not hold that value either.
  describe('with a value for the variable', () => {
    test.each([
      [`${G}coefficientList(g(x), x)`, '[1,0,-1]'],
      [`${G}factor(g(x) - 3, x)`, '(x - 2) * (x + 2)'],
      [`${G}expand(g(x))`, '24'],
      [`${G}solve(simplify(g(x)) == 3, x)`, '[2,-2]'],
      [
        'function b(u) { let a = 0; a = u; a * u }\ncoefficientList(b(x), x)',
        '[1,0,0]',
      ],
      // The `x` of the body is the variable of the operator, as in the body of
      // one expression, also when the caller has another `x`.
      [
        'function h(a) { let b = a + 1; b*x - 2 }\nfunction q(x) { coefficientList(h(1) * x, x) }\nq(7)',
        '[2,-2,0]',
      ],
    ])('%s', (src, expected) => {
      expect(run(`let x = 5\n${src}`)).toBe(expected);
    });

    // The caller has its own `x`, and the operator evaluates a transformer
    // whose operand calls a function that reads the global `x`.
    test.each([
      ['a block', '{ let b = a + 1; b*x - 2 }'],
      ['one expression', '{ (a + 1)*x - 2 }'],
    ])('a nested transformer, with a body that is %s', (_, body) => {
      const calls = [
        ['integrate(expand(h(1)), (x, 0, 1))', '-1'],
        ['limit(factor(h(1)), x, 3)', '4'],
        ['polynomialDegree(expand(h(1)) * x, x)', '2'],
        ['solve(expand(h(1)) == 4, x)', '[3]'],
      ];
      for (const [call, expected] of calls)
        expect(
          run(
            `let x = 5\nfunction h(a) ${body}\nfunction q(x) { ${call} }\nq(7)`
          )
        ).toBe(expected);
    });

    // A parameter, a local or an index `x` of the called function is not the
    // variable of the operator.
    test.each([
      'a(x) { let d = coefficientList(x*t + 1, t); d[1] }',
      'a(u) { let x = u; coefficientList(x*t + 1, t)[1] }',
      'a(u) { let d = [coefficientList(x*t + 1, t)[1] for x in 1..2]; sum(d) }',
      'a(u) { let r = 0; for x in 1..2 { r = r + coefficientList(x*t + 1, t)[1] }; r }',
      'a(x) { let n = coefficientList(expand(x*t^2 + t), t); n[1] }',
    ])('function %s', (definition) => {
      const program = (expr: string) =>
        run(`let x = 5\nfunction ${definition}\n${expr}`);
      expect(program('a(3)')).toBe('3');
      expect(program('coefficientList(a(3) + x, x)')).toBe('[1,3]');
      expect(program('D((a(3) + 1) * x, x)')).toBe('4');
      expect(program('solve(simplify((a(3) + 1) * x) == 6, x)')).toBe('[3/2]');
    });

    test('the variable of an operator of another engine', () => {
      const other = new ComputeEngine();
      other.assign('x', 3);
      const coefficient = other.box([
        'First',
        ['CoefficientList', ['Add', ['Multiply', 'x', 'y'], 1], 'y'],
      ]);
      const engine = new ComputeEngine();
      engine.assign('x', 5);
      engine.declare('Out', {
        signature: '(integer) -> integer',
        evaluate: () => engine.number(coefficient.evaluate().re),
      });
      expect(
        engine
          .box(['CoefficientList', ['Add', ['Out', 1], 'x'], 'x'])
          .evaluate().json
      ).toEqual(['List', 1, 3]);
    });

    // A function literal keeps the variables of the caller: the value of the
    // parameter `x` does not enter the result of the call.
    test('a call that receives a function literal', () => {
      const AP = 'function ap(f, v) { let r = f(v); r }\n';
      for (const arg of ['7', 'y']) {
        expect(
          run(
            `${AP}function q(x) { coefficientList(ap(t => t^2 + x, x), x) }\nq(${arg})`
          )
        ).toBe('[1,1,0]');
        expect(
          run(
            `${AP}function q(x) { solve(simplify(ap(t => t^2 - 1, x)) == 3, x) }\nq(${arg})`
          )
        ).toBe('[2,-2]');
      }
    });

    // The global `x` that `symbol(nm)` reads is 5: the call is not replaced by
    // 125, which would give the degree 1.
    test('a body that computes the name of the variable', () => {
      expect(
        run(
          'let x = 5\nfunction h(nm: string) { let b = symbol(nm); b^3 }\nfunction q(x) { polynomialDegree(h("x") + x, x) }\nq(7)'
        )
      ).toContain('PolynomialDegree(h("x")');
    });

    // The inner `x` is `2x`: with its value hidden, the result would be `y`.
    test('a recursive function that binds the variable again', () => {
      const value = executeEpsil(
        new ComputeEngine(),
        'function f(n, x) { let m = n; if m == 0 { x } else { factor(f(m - 1, 2x), x) } }\nf(1, y)'
      ).value;
      expect(value.evaluate().toString()).toBe('2y');
    });
  });
});
