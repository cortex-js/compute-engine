import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';
import { engine } from '../../../utils';
import type { MathJsonExpression } from '../../../../src/compute-engine';

function dsolve(equation: unknown, dependent = 'y', independent = 'x') {
  return engine.expr(['DSolve', equation, dependent, independent]).evaluate();
}

function ndsolve(
  equation: unknown,
  initialValue: unknown,
  steps = 100,
  dependent = 'y',
  independent = 'x',
  lower = 0,
  upper = 1,
  limits: unknown = ['Limits', independent, lower, upper]
) {
  return engine
    .expr(['NDSolve', equation, dependent, limits, initialValue, steps])
    .evaluate();
}

function finalSample(result: ReturnType<typeof ndsolve>): [number, number] {
  const sample = result.ops[result.ops.length - 1];
  return [sample.op1.N().re, sample.op2.N().re];
}

function finalSystemSample(
  result: ReturnType<typeof ndsolve>
): [number, number[]] {
  const sample = result.ops[result.ops.length - 1];
  return [sample.op1.N().re, sample.op2.ops.map((op) => op.N().re)];
}

/**
 * `expr` at the point `sample`: `c_k` in `sample` is the value of the
 * constant `ArbitraryConstant(k)`, every other key the value of a symbol.
 */
function atSample(
  expr: ReturnType<typeof dsolve>,
  sample: Record<string, number>
): ReturnType<typeof dsolve> {
  let result = expr;
  const symbols: Record<string, number> = {};
  for (const [key, value] of Object.entries(sample)) {
    const k = /^c_(\d+)$/.exec(key);
    if (k === null) symbols[key] = value;
    else
      result =
        result.replace(
          {
            match: engine.box(['ArbitraryConstant', Number(k[1])]),
            replace: engine.number(value),
          },
          { recursive: true }
        ) ?? result;
  }
  return result.subs(symbols);
}

function verifyFirstOrderSolution(
  solution: ReturnType<typeof dsolve>,
  rhs: unknown
): boolean {
  const solutionEquation = solution.op1;
  const yValue = solutionEquation.op2;
  const derivative = engine
    .expr(['D', yValue, 'x'])
    .evaluate()
    .simplify().structural;
  const expectedTemplate = engine.expr(rhs, { form: 'raw' });
  const expected =
    expectedTemplate.replace(
      { match: ['y', 'x'], replace: yValue },
      { recursive: true }
    ) ?? expectedTemplate;
  const sample = { c_1: 2, x: 0.75 };
  const value = atSample(derivative, sample)
    .sub(atSample(expected.structural, sample))
    .simplify()
    .N().re;
  return Math.abs(value) < 1e-10;
}

function verifyEquationSolution(
  equation: unknown,
  solution: ReturnType<typeof dsolve>,
  sample: Record<string, number>
): boolean {
  const solutionEquation = solution.op1;
  const yValue = solutionEquation.op2;
  const maxOrder = maxDerivativeOrder(engine.expr(equation, { form: 'raw' }));
  const derivatives = [yValue];
  for (let i = 1; i <= maxOrder; i++)
    derivatives.push(engine.expr(['D', derivatives[i - 1], 'x']).evaluate());
  const equationExpr = engine.expr(equation, { form: 'raw' });
  let substituted = equationExpr;
  for (let order = maxOrder; order >= 1; order--) {
    let match: unknown = ['y', 'x'];
    for (let i = 0; i < order; i++) match = ['D', match, 'x'];
    substituted =
      substituted.replace(
        { match, replace: derivatives[order] },
        { recursive: true }
      ) ?? substituted;
    substituted =
      substituted.replace(
        {
          match: ['D', ['y', 'x'], ...Array(order).fill('x')],
          replace: derivatives[order],
        },
        { recursive: true }
      ) ?? substituted;
  }
  substituted =
    substituted.replace(
      { match: ['y', 'x'], replace: yValue },
      { recursive: true }
    ) ?? substituted;
  if (substituted.operator !== 'Equal') return false;

  const lhs = substituted.op1.evaluate().canonical;
  const rhs = substituted.op2.evaluate().canonical;
  const residual = atSample(lhs.sub(rhs), sample).simplify();
  const value = residual.N().re;
  return Math.abs(value) < 1e-10;
}

function verifySystemSolution(
  equations: unknown[],
  solution: ReturnType<typeof dsolve>,
  sample: Record<string, number>
): boolean {
  for (const equation of equations) {
    let substituted = engine.expr(equation, { form: 'raw' });
    for (const solutionEquation of solution.ops) {
      const dependentName = solutionEquation.op1.operator;
      const value = solutionEquation.op2;
      const derivative = engine.expr(['D', value, 'x']).evaluate();
      const dependentCall = [dependentName, 'x'];
      substituted =
        substituted.replace(
          { match: ['D', dependentCall, 'x'], replace: derivative },
          { recursive: true }
        ) ?? substituted;
      substituted =
        substituted.replace(
          { match: dependentCall, replace: value },
          { recursive: true }
        ) ?? substituted;
    }
    if (substituted.operator !== 'Equal') return false;

    const residual = atSample(
      substituted.op1.evaluate().sub(substituted.op2.evaluate()),
      sample
    ).simplify();
    if (Math.abs(residual.N().re) >= 1e-10) return false;
  }
  return true;
}

function maxDerivativeOrder(expr: ReturnType<typeof engine.expr>): number {
  if (expr.operator === 'D') {
    let order = expr.ops.length - 1;
    let inner = expr.op1;
    while (inner.operator === 'D') {
      order += inner.ops.length - 1;
      inner = inner.op1;
    }
    return Math.max(order, maxDerivativeOrder(expr.op1));
  }

  return (expr.ops ?? []).reduce(
    (max, op) => Math.max(max, maxDerivativeOrder(op)),
    0
  );
}

describe('DSolve', () => {
  test('an assignment to the independent variable stays outside the solution (CE-2762)', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const latex = "\\operatorname{DSolve}(y'(x)=3x^2-2x-4,y,x)";
    const parsed = ce.parse(latex);
    const solution = '[y(x) == x^3 - x^2 - 4x + ArbitraryConstant(1)]';
    for (const expr of [
      parsed,
      ce.box(parsed.json),
      ce.function('DSolve', parsed.ops!),
    ]) {
      expect(expr.evaluate().toString()).toBe(solution);
      expect(ce.symbol('x').evaluate().re).toBe(5);
    }
  });

  test('solves y prime equals y', () => {
    const solution = dsolve(['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']]);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x]`
    );
    expect(verifyFirstOrderSolution(solution, ['y', 'x'])).toBe(true);
  });

  test('solves y prime equals constant multiple of y', () => {
    const solution = dsolve([
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Multiply', 3, ['y', 'x']],
    ]);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) / e^(-3x)]`
    );
    expect(
      verifyFirstOrderSolution(solution, ['Multiply', 3, ['y', 'x']])
    ).toBe(true);
  });

  test('solves y prime equals x squared', () => {
    const solution = dsolve([
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Power', 'x', 2],
    ]);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == 1/3 * x^3 + ArbitraryConstant(1)]`
    );
    expect(verifyFirstOrderSolution(solution, ['Power', 'x', 2])).toBe(true);
  });

  test('solves first-order linear equation', () => {
    const solution = dsolve([
      'Equal',
      ['Add', ['D', ['y', 'x'], 'x'], ['y', 'x']],
      'x',
    ]);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == x + ArbitraryConstant(1) / e^x - 1]`
    );
    expect(
      verifyFirstOrderSolution(solution, ['Subtract', 'x', ['y', 'x']])
    ).toBe(true);
  });

  test('solves first-order homogeneous linear equation with variable coefficient', () => {
    const solution = dsolve([
      'Equal',
      ['Add', ['D', ['y', 'x'], 'x'], ['Multiply', 2, 'x', ['y', 'x']]],
      0,
    ]);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) / e^(x^2)]`
    );
    expect(
      verifyFirstOrderSolution(solution, [
        'Negate',
        ['Multiply', 2, 'x', ['y', 'x']],
      ])
    ).toBe(true);
  });

  test('a declared c_1 does not change the constant of integration', () => {
    engine.pushScope();
    try {
      engine.declare('c_1', 'real');
      const solution = dsolve(['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']]);

      expect(solution.toString()).toMatchInlineSnapshot(
        `[y(x) == ArbitraryConstant(1) * e^x]`
      );
      expect(verifyFirstOrderSolution(solution, ['y', 'x'])).toBe(true);
    } finally {
      engine.popScope();
    }
  });

  test('solves diagonal first-order linear systems', () => {
    const equations = [
      ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
      ['Equal', ['D', ['z', 'x'], 'x'], ['Multiply', 2, ['z', 'x']]],
    ];
    const solution = dsolve(['List', ...equations], ['List', 'y', 'z']);

    expect(solution.operator).toBe('List');
    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x,z(x) == ArbitraryConstant(2) * e^(2x)]`
    );
    expect(
      verifySystemSolution(equations, solution, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves coupled first-order linear systems', () => {
    const equations = [
      ['Equal', ['D', ['y', 'x'], 'x'], ['z', 'x']],
      ['Equal', ['D', ['z', 'x'], 'x'], ['y', 'x']],
    ];
    const solution = dsolve(['List', ...equations], ['List', 'y', 'z']);

    expect(solution.operator).toBe('List');
    expect(
      verifySystemSolution(equations, solution, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves diagonal first-order linear systems with repeated eigenvalues', () => {
    const equations = [
      ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
      ['Equal', ['D', ['z', 'x'], 'x'], ['z', 'x']],
    ];
    const solution = dsolve(['List', ...equations], ['List', 'y', 'z']);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x,z(x) == ArbitraryConstant(2) * e^x]`
    );
    expect(
      verifySystemSolution(equations, solution, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves defective first-order linear systems via a generalized eigenvector', () => {
    // y' = 3y + z, z' = z − y: eigenvalue 2 with algebraic multiplicity 2
    // and a one-dimensional eigenspace.
    const equations = [
      [
        'Equal',
        ['D', ['y', 'x'], 'x'],
        ['Add', ['Multiply', 3, ['y', 'x']], ['z', 'x']],
      ],
      ['Equal', ['D', ['z', 'x'], 'x'], ['Subtract', ['z', 'x'], ['y', 'x']]],
    ];
    const solution = dsolve(['List', ...equations], ['List', 'y', 'z']);

    expect(solution.operator).toBe('List');
    expect(
      verifySystemSolution(equations, solution, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('stays inert for first-order linear systems with near-repeated eigenvalues', () => {
    const result = dsolve(
      [
        'List',
        [
          'Equal',
          ['D', ['y', 'x'], 'x'],
          ['Add', ['Multiply', 2, ['y', 'x']], ['z', 'x']],
        ],
        [
          'Equal',
          ['D', ['z', 'x'], 'x'],
          ['Multiply', 2.0000000001, ['z', 'x']],
        ],
      ],
      ['List', 'y', 'z']
    );

    expect(result.operator).toBe('DSolve');
  });

  test('solves separable nonlinear first-order equations implicitly', () => {
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Divide', 'x', ['y', 'x']],
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[1/2 * y(x)^2 == 1/2 * x^2 + ArbitraryConstant(1)]`
    );
  });

  test('applies initial conditions to separable implicit solutions', () => {
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Divide', 'x', ['y', 'x']],
    ];
    const solution = dsolve(['List', equation, ['Equal', ['y', 0], 1]]);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[1/2 * y(x)^2 == 1/2 * x^2 + 1/2]`
    );
  });

  test('preserves parameters when applying separable initial conditions', () => {
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Divide', ['Multiply', 'k', 'x'], ['y', 'x']],
    ];
    const solution = dsolve(['List', equation, ['Equal', ['y', 0], 2]]);

    expect(solution.operator).toBe('List');
    const text = solution.toString();
    expect(text).toContain('k');
    expect(text).not.toContain('c_1');
    expect(text).not.toContain('ArbitraryConstant');
    expect(text).not.toContain('y_value');
  });

  test('solves Clairaut first-order equations', () => {
    const equation = [
      'Equal',
      ['y', 'x'],
      [
        'Add',
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
        ['Power', ['D', ['y', 'x'], 'x'], 2],
      ],
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == x * ArbitraryConstant(1) + ArbitraryConstant(1)^2]`
    );
    expect(
      verifyEquationSolution(equation, solution, { c_1: 2, x: 0.75 })
    ).toBe(true);
  });

  test('solves Clairaut equations with non-polynomial derivative terms', () => {
    const equation = [
      'Equal',
      ['y', 'x'],
      [
        'Add',
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
        ['Sin', ['D', ['y', 'x'], 'x']],
      ],
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == x * ArbitraryConstant(1) + sin(ArbitraryConstant(1))]`
    );
    expect(
      verifyEquationSolution(equation, solution, { c_1: 0.5, x: 0.75 })
    ).toBe(true);
  });

  test('stays inert for Lagrange equations that are not Clairaut', () => {
    // `y = 2x·y' + y'²` — the linear term has a non-unit coefficient, so the
    // Clairaut family `y = Cx + f(C)` is not a solution.
    const result = dsolve([
      'Equal',
      ['y', 'x'],
      [
        'Add',
        ['Multiply', 2, 'x', ['D', ['y', 'x'], 'x']],
        ['Power', ['D', ['y', 'x'], 'x'], 2],
      ],
    ]);

    expect(result.operator).toBe('DSolve');
  });

  test('solves first-order homogeneous equations by substitution', () => {
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Add', 1, ['Divide', ['y', 'x'], 'x']],
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) / x == ln(x) + ArbitraryConstant(1)]`
    );
  });

  test('solves Bernoulli first-order equations', () => {
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Add', ['y', 'x'], ['Multiply', 'x', ['Power', ['y', 'x'], 2]]],
    ];
    const solution = dsolve(equation);

    expect(solution.operator).toBe('List');
    expect(
      verifyEquationSolution(equation, solution, { c_1: 2, x: 0.75 })
    ).toBe(true);
  });

  test('solves Bernoulli equations with the linear term on the left', () => {
    // `y' + y = x·y³` — the derivative is not alone on one side, so the
    // recognizer must first isolate `y'` before splitting the Bernoulli terms.
    const equation = [
      'Equal',
      ['Add', ['D', ['y', 'x'], 'x'], ['y', 'x']],
      ['Multiply', 'x', ['Power', ['y', 'x'], 3]],
    ];
    const solution = dsolve(equation);

    expect(solution.operator).toBe('List');
    expect(
      verifyEquationSolution(equation, solution, { c_1: 2, x: 0.75 })
    ).toBe(true);
  });

  test('solves Riccati equations with a constant particular solution', () => {
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      [
        'Add',
        ['Multiply', 'x', ['Power', ['y', 'x'], 2]],
        ['Multiply', ['Subtract', 1, ['Multiply', 2, 'x']], ['y', 'x']],
        ['Subtract', 'x', 1],
      ],
    ];
    const solution = dsolve(equation);

    expect(solution.operator).toBe('List');
    expect(
      verifyEquationSolution(equation, solution, { c_1: 2, x: 0.75 })
    ).toBe(true);
  });

  test('solves Bernoulli equations with a Divide linear term', () => {
    // `y' − y/x = y²` — the linear term stays a `Divide` after canonicalization.
    const equation = [
      'Equal',
      ['Subtract', ['D', ['y', 'x'], 'x'], ['Divide', ['y', 'x'], 'x']],
      ['Power', ['y', 'x'], 2],
    ];
    const solution = dsolve(equation);

    expect(solution.operator).toBe('List');
    expect(
      verifyEquationSolution(equation, solution, { c_1: 3, x: 0.75 })
    ).toBe(true);
  });

  // Note: constant-coefficient Abel equations have an x-free right-hand
  // side, so the separable rung (tried first) handles them; these two tests
  // lock in the implicit separable solution.
  test('solves constant-coefficient cubic (Abel first-kind) equations implicitly', () => {
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Add', ['Power', ['y', 'x'], 3], ['Power', ['y', 'x'], 2]],
    ];
    const solution = dsolve(equation);

    expect(solution.operator).toBe('List');
    expect(solution.toString()).toMatchInlineSnapshot(
      `[-1 / y(x) + ln(|y(x) + 1| / |y(x)|) == x + ArbitraryConstant(1)]`
    );
  });

  test('solves cubic-linear (Abel-form) equations implicitly', () => {
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Add', ['Power', ['y', 'x'], 3], ['y', 'x']],
    ];
    const solution = dsolve(equation);

    expect(solution.operator).toBe('List');
    expect(solution.toString()).toMatchInlineSnapshot(
      `[-1/2 * ln(|y(x)^2 + 1|) + ln(|y(x)|) == x + ArbitraryConstant(1)]`
    );
  });

  test('solves Airy-type Riccati equations via the Airy linearization', () => {
    // `y' = y² + x`: no constant particular solution exists, so the
    // constant-particular path declines and the `y = −u′/u` linearization
    // produces the Airy-function solution family.
    const equation = [
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Add', ['Power', ['y', 'x'], 2], 'x'],
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == (AiryBiPrime(-x) * ArbitraryConstant(1) + AiryAiPrime(-x)) / (AiryBi(-x) * ArbitraryConstant(1) + AiryAi(-x))]`
    );
    expect(verifyEquationSolution(equation, result, { c_1: 0.7, x: 0.4 })).toBe(
      true
    );
  });

  test('solves exact first-order equations implicitly', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', 2, 'x', ['y', 'x']],
        ['Power', ['y', 'x'], 2],
        [
          'Multiply',
          ['Add', ['Power', 'x', 2], ['Multiply', 2, 'x', ['y', 'x']]],
          ['D', ['y', 'x'], 'x'],
        ],
      ],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) * x^2 + x * y(x)^2 == ArbitraryConstant(1)]`
    );
  });

  test('applies initial conditions to exact first-order equations', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', 2, 'x', ['y', 'x']],
        ['Power', ['y', 'x'], 2],
        [
          'Multiply',
          ['Add', ['Power', 'x', 2], ['Multiply', 2, 'x', ['y', 'x']]],
          ['D', ['y', 'x'], 'x'],
        ],
      ],
      0,
    ];
    const solution = dsolve(['List', equation, ['Equal', ['y', 1], 1]]);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) * x^2 + x * y(x)^2 == 2]`
    );
  });

  test('applies initial conditions to first-order equations', () => {
    const equation = ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']];
    const solution = dsolve(['List', equation, ['Equal', ['y', 0], 2]]);

    expect(solution.toString()).toMatchInlineSnapshot(`[y(x) == 2e^x]`);
    expect(verifyEquationSolution(equation, solution, { x: 0.75 })).toBe(true);
  });

  test('stays inert when a nonstandard dependent call appears in coefficients', () => {
    // `y(0)` is a reference to the unknown function, not a constant — the
    // Riccati→Airy, Airy, and Cauchy–Euler rungs must not embed it in a
    // purported solution.
    const riccati = dsolve([
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Add', 'x', ['y', 0], ['Power', ['y', 'x'], 2]],
    ]);
    expect(riccati.operator).toBe('DSolve');

    const airy = dsolve([
      'Equal',
      ['D', ['D', ['y', 'x'], 'x'], 'x'],
      ['Multiply', ['Add', 'x', ['y', 0]], ['y', 'x']],
    ]);
    expect(airy.operator).toBe('DSolve');
  });

  test('stays inert for unsupported nonlinear first-order equations', () => {
    // `y' = x + y³`: cubic in `y` with an `x`-dependent term — outside every
    // first-order class (the quadratic case `y' = x + y²` is now solved via
    // the Riccati→Airy linearization).
    const result = dsolve([
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Add', 'x', ['Power', ['y', 'x'], 3]],
    ]);

    expect(result.operator).toBe('DSolve');
  });

  test('solves second-order homogeneous equation with distinct real roots', () => {
    const result = dsolve([
      'Equal',
      ['D', ['D', ['y', 'x'], 'x'], 'x'],
      ['y', 'x'],
    ]);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x + ArbitraryConstant(2) * e^(-x)]`
    );
    expect(
      verifyEquationSolution(
        ['Equal', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
        result,
        { c_1: 2, c_2: 3, x: 0.75 }
      )
    ).toBe(true);
  });

  test('solves flat-form second-order derivatives', () => {
    const equation = ['Equal', ['D', ['y', 'x'], 'x', 'x'], ['y', 'x']];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x + ArbitraryConstant(2) * e^(-x)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('keeps irrational characteristic roots exact when possible', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['y', 'x'], 'x'], 'x'],
        ['Negate', ['D', ['y', 'x'], 'x']],
        ['Negate', ['y', 'x']],
      ],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^(1/2 * x * (1 + sqrt(5))) + ArbitraryConstant(2) * e^(1/2 * x * (1 - sqrt(5)))]`
    );
    expect(
      verifyEquationSolution(equation, solution, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves second-order homogeneous equation with complex roots', () => {
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == sin(x) * ArbitraryConstant(2) + cos(x) * ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, solution, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('applies initial conditions to second-order equations', () => {
    const equation = [
      'Equal',
      ['D', ['D', ['y', 'x'], 'x'], 'x'],
      ['Negate', ['y', 'x']],
    ];
    const solution = dsolve([
      'List',
      equation,
      ['Equal', ['y', 0], 0],
      ['Equal', ['Apply', ['Derivative', 'y', 1], 0], 1],
    ]);

    expect(solution.toString()).toMatchInlineSnapshot(`[y(x) == sin(x)]`);
    expect(verifyEquationSolution(equation, solution, { x: 0.75 })).toBe(true);
  });

  test('applies flat derivative-form initial conditions', () => {
    const equation = [
      'Equal',
      ['D', ['D', ['y', 'x'], 'x'], 'x'],
      ['Negate', ['y', 'x']],
    ];
    const solution = dsolve([
      'List',
      equation,
      ['Equal', ['y', 0], 0],
      ['Equal', ['D', ['y', 0], 'x'], 1],
    ]);

    expect(solution.toString()).toMatchInlineSnapshot(`[y(x) == sin(x)]`);
    expect(verifyEquationSolution(equation, solution, { x: 0.75 })).toBe(true);
  });

  test('solves second-order homogeneous equation with a repeated root', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['y', 'x'], 'x'], 'x'],
        ['Negate', ['Multiply', 2, ['D', ['y', 'x'], 'x']]],
        ['y', 'x'],
      ],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == x * ArbitraryConstant(2) * e^x + ArbitraryConstant(1) * e^x]`
    );
    expect(
      verifyEquationSolution(equation, solution, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves second-order homogeneous equation with zero repeated root', () => {
    const equation = ['Equal', ['D', ['D', ['y', 'x'], 'x'], 'x'], 0];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == x * ArbitraryConstant(2) + ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, solution, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves third-order homogeneous equation with real roots', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x'],
        ['Negate', ['Multiply', 6, ['D', ['D', ['y', 'x'], 'x'], 'x']]],
        ['Multiply', 11, ['D', ['y', 'x'], 'x']],
        ['Negate', ['Multiply', 6, ['y', 'x']]],
      ],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x + ArbitraryConstant(2) * e^(2x) + ArbitraryConstant(3) * e^(3x)]`
    );
    expect(
      verifyEquationSolution(equation, solution, {
        c_1: 2,
        c_2: 3,
        c_3: 5,
        x: 0.25,
      })
    ).toBe(true);
  });

  test('solves third-order homogeneous equation with repeated root', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x'],
        ['Negate', ['Multiply', 3, ['D', ['D', ['y', 'x'], 'x'], 'x']]],
        ['Multiply', 3, ['D', ['y', 'x'], 'x']],
        ['Negate', ['y', 'x']],
      ],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(3) * x^2 * e^x + x * ArbitraryConstant(2) * e^x + ArbitraryConstant(1) * e^x]`
    );
    expect(
      verifyEquationSolution(equation, solution, {
        c_1: 2,
        c_2: 3,
        c_3: 5,
        x: 0.25,
      })
    ).toBe(true);
  });

  test('solves third-order homogeneous equation with exact complex roots', () => {
    // The characteristic polynomial r³ − 1 has the roots 1 and (−1 ± i√3)/2:
    // the complex pair gives the real modes e^(−x/2)·cos(√3x/2) and
    // e^(−x/2)·sin(√3x/2), with exact coefficients.
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x'],
        ['Negate', ['y', 'x']],
      ],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x + sin(sqrt(3)/2 * x) * ArbitraryConstant(3) * e^(-1/2 * x) + cos(sqrt(3)/2 * x) * ArbitraryConstant(2) * e^(-1/2 * x)]`
    );
    expect(
      verifyEquationSolution(equation, solution, {
        c_1: 2,
        c_2: 3,
        c_3: 5,
        x: 0.25,
      })
    ).toBe(true);
  });

  test('solves nonhomogeneous second-order constant coefficient equation', () => {
    const equation = ['Equal', ['D', ['D', ['y', 'x'], 'x'], 'x'], 1];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == 1/2 * x^2 + x * ArbitraryConstant(2) + ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves polynomial-forced second-order constant coefficient equation', () => {
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['Negate', ['y', 'x']]],
      'x',
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == -x + ArbitraryConstant(1) * e^x + ArbitraryConstant(2) * e^(-x)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves resonant exponential-forced second-order equation', () => {
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['Negate', ['y', 'x']]],
      ['Exp', 'x'],
    ];
    const result = dsolve(equation);

    expect(result.operator).toBe('List');
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves resonant sinusoidal-forced second-order equation', () => {
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
      ['Sin', 'x'],
    ];
    const result = dsolve(equation);

    expect(result.operator).toBe('List');
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves exponential-forced higher-order constant coefficient equation', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x'],
        ['Negate', ['y', 'x']],
      ],
      ['Exp', 'x'],
    ];
    const result = dsolve(equation);

    expect(result.operator).toBe('List');
    expect(
      verifyEquationSolution(equation, result, {
        c_1: 2,
        c_2: 3,
        c_3: 5,
        x: 0.25,
      })
    ).toBe(true);
  });

  test('solves sinusoidal-forced higher-order constant coefficient equation', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x'],
        ['Negate', ['y', 'x']],
      ],
      ['Sin', 'x'],
    ];
    const result = dsolve(equation);

    expect(result.operator).toBe('List');
    expect(
      verifyEquationSolution(equation, result, {
        c_1: 2,
        c_2: 3,
        c_3: 5,
        x: 0.25,
      })
    ).toBe(true);
  });

  test('solves tangent-forced second-order constant coefficient equation', () => {
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
      ['Tan', 'x'],
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == sin(x) * ArbitraryConstant(2) + cos(x) * ArbitraryConstant(1) - cos(x) * ln(|tan(x) + sec(x)|)]`
    );
    expect(result.operator).toBe('List');
  });

  test('solves Cauchy-Euler equation with distinct roots', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Negate', ['Multiply', 2, ['y', 'x']]],
      ],
      0,
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * x^2 + ArbitraryConstant(2) / x]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 2 })
    ).toBe(true);
  });

  test('solves Cauchy-Euler equation with repeated roots', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
      ],
      0,
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == ln(x) * ArbitraryConstant(2) + ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 2 })
    ).toBe(true);
  });

  test('solves Cauchy-Euler equation with complex roots', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
        ['y', 'x'],
      ],
      0,
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == sin(ln(x)) * ArbitraryConstant(2) + cos(ln(x)) * ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 2 })
    ).toBe(true);
  });

  test('solves the Airy equation', () => {
    // y'' = x y
    const equation = [
      'Equal',
      ['D', ['D', ['y', 'x'], 'x'], 'x'],
      ['Multiply', 'x', ['y', 'x']],
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == AiryBi(x) * ArbitraryConstant(2) + AiryAi(x) * ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 1.7 })
    ).toBe(true);
  });

  test('solves the reflected Airy equation', () => {
    // y'' + x y = 0 → Ai(−x), Bi(−x)
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['y', 'x'], 'x'], 'x'],
        ['Multiply', 'x', ['y', 'x']],
      ],
      0,
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == AiryBi(-x) * ArbitraryConstant(2) + AiryAi(-x) * ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 1.7 })
    ).toBe(true);
  });

  test('solves scaled and shifted Airy-form equations', () => {
    // y'' = (8x + 2) y → t = 2x + 1/2
    const equation = [
      'Equal',
      ['D', ['D', ['y', 'x'], 'x'], 'x'],
      ['Multiply', ['Add', ['Multiply', 8, 'x'], 2], ['y', 'x']],
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == AiryBi(2x + 1/2) * ArbitraryConstant(2) + AiryAi(2x + 1/2) * ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.9 })
    ).toBe(true);
  });

  test('solves the ordinary Bessel equation', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
        ['Multiply', ['Subtract', ['Power', 'x', 2], 4], ['y', 'x']],
      ],
      0,
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == BesselY(2, x) * ArbitraryConstant(2) + BesselJ(2, x) * ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 1, c_2: 2, x: 1.5 })
    ).toBe(true);
  });

  test('solves the modified Bessel equation', () => {
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
        ['Negate', ['Multiply', ['Add', ['Power', 'x', 2], 1], ['y', 'x']]],
      ],
      0,
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == BesselK(1, x) * ArbitraryConstant(2) + BesselI(1, x) * ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 1, c_2: 2, x: 1.5 })
    ).toBe(true);
  });

  test('stays inert for scaled Bessel equations', () => {
    // `2x²y'' + 2xy' + 2(x² − 4)y = 0` is the Bessel equation times 2, but the
    // recognizer matches the exact `x²`/`x` normalization only.
    const result = dsolve([
      'Equal',
      [
        'Add',
        ['Multiply', 2, ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 2, 'x', ['D', ['y', 'x'], 'x']],
        ['Multiply', 2, ['Subtract', ['Power', 'x', 2], 4], ['y', 'x']],
      ],
      0,
    ]);

    expect(result.operator).toBe('DSolve');
  });

  test('stays inert for Bessel-form equations with complex order', () => {
    // `x²y'' + xy' + (x² + 1)y = 0` has ν² = −1; emitting `BesselJ(i, x)`
    // would be unevaluatable, so the recognizer declines.
    const result = dsolve([
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
        ['Multiply', ['Add', ['Power', 'x', 2], 1], ['y', 'x']],
      ],
      0,
    ]);

    expect(result.operator).toBe('DSolve');
  });

  test('stays inert when variation of parameters cannot integrate', () => {
    // Variation of parameters needs ∫ cos(x)/ln(x) dx and
    // ∫ sin(x)/ln(x) dx, which have no closed form.
    const result = dsolve([
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
      ['Divide', 1, ['Ln', 'x']],
    ]);

    expect(result.operator).toBe('DSolve');
  });

  // Variation of parameters needs ∫ cos(x)·xˣ dx and ∫ sin(x)·xˣ dx, and the
  // first-order solver needs ∫ eˣ·xˣ dx. None has a closed form. Integration
  // by parts with u = xˣ recursed without progress, because d/dx xˣ has xˣ
  // as a factor: the second-order equation did not finish in 300 s, and the
  // first-order one overflowed the stack.
  test('stays inert when variation of parameters meets xˣ', () => {
    const result = dsolve([
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
      ['Power', 'x', 'x'],
    ]);

    expect(result.operator).toBe('DSolve');
  }, 120_000);

  test('a first-order equation with xˣ gives a quadrature', () => {
    const result = dsolve([
      'Equal',
      ['Add', ['D', ['y', 'x'], 'x'], ['y', 'x']],
      ['Power', 'x', 'x'],
    ]);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == (int(e^x * x^x dx) + ArbitraryConstant(1)) / e^x]`
    );
  }, 120_000);

  test('variation of parameters with sine and cosine integrals', () => {
    // `y'' + y = 1/x`: variation of parameters needs ∫ cos(x)/x dx = Ci(x)
    // and ∫ −sin(x)/x dx = −Si(x).
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
      ['Divide', 1, 'x'],
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == sin(x) * ArbitraryConstant(2) + cos(x) * ArbitraryConstant(1) + sin(x) * CosIntegral(x) - cos(x) * SinIntegral(x)]`
    );
    for (const x of [0.4, 1.3, 2.7])
      expect(
        verifyEquationSolution(equation, result, { c_1: 1.3, c_2: -0.7, x })
      ).toBe(true);
  });

  // Regression: numeric-root fallback must cluster coincident Durand-Kerner
  // roots by multiplicity instead of emitting numerically-dependent modes.
  function solutionRhsTerms(solution: ReturnType<typeof dsolve>) {
    const rhs = solution.op1.op2;
    return rhs.operator === 'Add' ? [...rhs.ops] : [rhs];
  }

  function termHasFactors(
    term: ReturnType<typeof dsolve>,
    predicates: Array<(f: ReturnType<typeof dsolve>) => boolean>
  ): boolean {
    const factors = term.operator === 'Multiply' ? [...term.ops] : [term];
    return predicates.every((p) => factors.some((f) => p(f)));
  }

  function hasNoErrorNode(expr: ReturnType<typeof dsolve>): boolean {
    if (expr.operator === 'Error') return false;
    return (expr.ops ?? []).every(hasNoErrorNode);
  }

  const isX = (f: ReturnType<typeof dsolve>) => f.symbol === 'x';
  const isCos = (f: ReturnType<typeof dsolve>) => f.operator === 'Cos';
  const isExp = (f: ReturnType<typeof dsolve>) => f.operator === 'Power';

  test('solves fourth-order equation with a repeated complex-conjugate root', () => {
    // y'''' + 2y'' + y = 0, characteristic (r^2 + 1)^2, roots +/-i (double).
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x'], 'x'],
        ['Multiply', 2, ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['y', 'x'],
      ],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.operator).toBe('List');
    const terms = solutionRhsTerms(solution);
    // Four independent modes: cos x, sin x, x cos x, x sin x.
    expect(terms.length).toBe(4);
    // The repeated-root modes x*cos(x) and x*sin(x) must be present, and no
    // spurious e^(3.8e-9 x) noise factors (checked via numeric verification).
    expect(terms.some((t) => termHasFactors(t, [isX, isCos]))).toBe(true);
    expect(
      verifyEquationSolution(equation, solution, {
        c_1: 2,
        c_2: 3,
        c_3: 5,
        c_4: 7,
        x: 0.6,
      })
    ).toBe(true);
  });

  test('solves fourth-order equation with a repeated real root and a complex pair', () => {
    // y'''' - 2y''' + 2y'' - 2y' + y = 0, characteristic (r-1)^2 (r^2 + 1).
    const equation = [
      'Equal',
      [
        'Add',
        ['D', ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x'], 'x'],
        [
          'Negate',
          ['Multiply', 2, ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x']],
        ],
        ['Multiply', 2, ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Negate', ['Multiply', 2, ['D', ['y', 'x'], 'x']]],
        ['y', 'x'],
      ],
      0,
    ];
    const solution = dsolve(equation);

    expect(solution.operator).toBe('List');
    const terms = solutionRhsTerms(solution);
    // Four independent modes: e^x, x e^x, cos x, sin x.
    expect(terms.length).toBe(4);
    // The repeated real-root mode x*e^x must be present.
    expect(terms.some((t) => termHasFactors(t, [isX, isExp]))).toBe(true);
    expect(
      verifyEquationSolution(equation, solution, {
        c_1: 2,
        c_2: 3,
        c_3: 5,
        c_4: 7,
        x: 0.6,
      })
    ).toBe(true);
  });

  test('solves nonhomogeneous Cauchy-Euler equation (x-power resonance)', () => {
    // x^2 y'' + x y' = x: the indicial root 0 is repeated and the forcing
    // power m = 1 is non-resonant (P(1) = 1), so the x-power ansatz yields
    // the particular solution `x`.
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
      ],
      'x',
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == x + ln(x) * ArbitraryConstant(2) + ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 2 })
    ).toBe(true);
  });

  test('solves nonhomogeneous Cauchy-Euler equation with distinct roots', () => {
    // x^2 y'' - 2 y = x^3 + 5: term-by-term x-power particular solution.
    const equation = [
      'Equal',
      [
        'Subtract',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 2, ['y', 'x']],
      ],
      ['Add', ['Power', 'x', 3], 5],
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == 1/4 * x^3 + ArbitraryConstant(1) * x^2 + ArbitraryConstant(2) / x - 5/2]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 2 })
    ).toBe(true);
  });

  test('solves nonhomogeneous Cauchy-Euler equation with complex roots', () => {
    // x^2 y'' + x y' + y = x: P(1) = 2, particular x/2.
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
        ['y', 'x'],
      ],
      'x',
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == 1/2 * x + sin(ln(x)) * ArbitraryConstant(2) + cos(ln(x)) * ArbitraryConstant(1)]`
    );
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 2 })
    ).toBe(true);
  });

  test('solves resonant nonhomogeneous Cauchy-Euler equation via variation of parameters', () => {
    // x^2 y'' + x y' = 1: the forcing power m = 0 hits the repeated indicial
    // root (P(0) = 0), so the x-power ansatz declines and variation of
    // parameters produces the `ln²` particular solution.
    const equation = [
      'Equal',
      [
        'Add',
        ['Multiply', ['Power', 'x', 2], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['Multiply', 'x', ['D', ['y', 'x'], 'x']],
      ],
      1,
    ];
    const result = dsolve(equation);

    expect(hasNoErrorNode(result)).toBe(true);
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 2 })
    ).toBe(true);
  });

  test('stays inert (no Error node) for variable-coefficient second-order equation', () => {
    // sin(x) y'' + y' = cos(x).
    const result = dsolve([
      'Equal',
      [
        'Add',
        ['Multiply', ['Sin', 'x'], ['D', ['D', ['y', 'x'], 'x'], 'x']],
        ['D', ['y', 'x'], 'x'],
      ],
      ['Cos', 'x'],
    ]);

    expect(hasNoErrorNode(result)).toBe(true);
    expect(result.operator).toBe('DSolve');
  });

  test('stays inert for forcing that references the dependent function', () => {
    // y'(x) = y(2x): not a supported linear ODE, must not return an unevaluated
    // integral as a "solution".
    const result = dsolve([
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['y', ['Multiply', 2, 'x']],
    ]);

    expect(result.operator).toBe('DSolve');
  });

  test('still solves first-order equation with non-elementary antiderivative (Erf)', () => {
    const solution = dsolve([
      'Equal',
      ['D', ['y', 'x'], 'x'],
      ['Exp', ['Negate', ['Power', 'x', 2]]],
    ]);

    expect(solution.operator).toBe('List');
    expect(solution.toString()).toContain('Erf');
  });

  //
  // Variation of parameters with exponential forcing (regression: the
  // Wronskian for {e^x, e^-x} was left as `-2 e^(x-x)` instead of `-2`,
  // silently disabling variation of parameters; a later polish folded
  // leftover `e^a·e^b` products such as `e^(-x)·e^(2x)` in the output).
  //

  // No `Multiply` in the tree may contain two or more exponential
  // (`Power(ExponentialE, …)`) factors: they must be folded to a single
  // `e^(a+b)`.
  function hasUnfoldedExpProduct(expr: ReturnType<typeof dsolve>): boolean {
    if (expr.operator === 'Multiply') {
      const expFactors = expr.ops.filter(
        (op) => op.operator === 'Power' && op.op1?.symbol === 'ExponentialE'
      ).length;
      if (expFactors >= 2) return true;
    }
    return (expr.ops ?? []).some(hasUnfoldedExpProduct);
  }

  // No `Add` in the tree may contain an uncollected Pythagorean pair
  // `A·sin²(u) + A·cos²(u)` (same coefficient, same argument): variation of
  // parameters with a trig basis produces this shape and it must have been
  // collected to `A`.
  function hasPythagoreanPair(expr: ReturnType<typeof dsolve>): boolean {
    type Expr = ReturnType<typeof dsolve>;
    const trigSquare = (x: Expr) =>
      x.operator === 'Power' &&
      x.op2?.isSame(2) &&
      (x.op1?.operator === 'Sin' || x.op1?.operator === 'Cos')
        ? { kind: x.op1.operator, arg: x.op1.op1 }
        : undefined;
    const split = (
      t: Expr
    ): { kind: string; arg: Expr; coef: Expr } | undefined => {
      const direct = trigSquare(t);
      if (direct) return { ...direct, coef: engine.One };
      if (t.operator === 'Negate') {
        const inner = split(t.op1);
        return inner ? { ...inner, coef: inner.coef.neg() } : undefined;
      }
      if (t.operator === 'Multiply') {
        let found: { kind: string; arg: Expr } | undefined;
        const rest: Expr[] = [];
        for (const op of t.ops) {
          const ts = trigSquare(op);
          if (ts) {
            if (found) return undefined;
            found = ts;
          } else rest.push(op);
        }
        if (!found) return undefined;
        const coef =
          rest.length === 0
            ? engine.One
            : rest.length === 1
              ? rest[0]
              : engine.function('Multiply', rest);
        return { ...found, coef };
      }
      return undefined;
    };
    if (expr.operator === 'Add') {
      const splits = expr.ops.map(split);
      for (let i = 0; i < splits.length; i++)
        for (let j = i + 1; j < splits.length; j++) {
          const a = splits[i];
          const b = splits[j];
          if (
            a &&
            b &&
            a.kind !== b.kind &&
            a.arg.isSame(b.arg) &&
            a.coef.isSame(b.coef)
          )
            return true;
        }
    }
    return (expr.ops ?? []).some(hasPythagoreanPair);
  }

  test('solves exponential-forced equation y-prime-prime minus y equals e^x', () => {
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['Negate', ['y', 'x']]],
      ['Exp', 'x'],
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == 1/2 * x * e^x + ArbitraryConstant(1) * e^x + ArbitraryConstant(2) * e^(-x)]`
    );
    expect(hasUnfoldedExpProduct(result)).toBe(false);
    expect(hasPythagoreanPair(result)).toBe(false);
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves exponential-forced equation (Subtract spelling) y-prime-prime minus y equals e^x', () => {
    const equation = [
      'Equal',
      ['Subtract', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
      ['Exp', 'x'],
    ];
    const result = dsolve(equation);

    expect(result.operator).toBe('List');
    expect(result.toString()).toContain('1/2 * x * e^x');
    expect(hasUnfoldedExpProduct(result)).toBe(false);
    expect(hasPythagoreanPair(result)).toBe(false);
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves exponential-forced equation y-prime-prime plus y equals e^x', () => {
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['y', 'x']],
      ['Exp', 'x'],
    ];
    const result = dsolve(equation);

    // The ½eˣsin²x + ½eˣcos²x pair from variation of parameters must be
    // collected to ½eˣ.
    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == 1/2 * e^x + sin(x) * ArbitraryConstant(2) + cos(x) * ArbitraryConstant(1)]`
    );
    expect(hasUnfoldedExpProduct(result)).toBe(false);
    expect(hasPythagoreanPair(result)).toBe(false);
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  test('solves exponential-forced equation y-prime-prime minus y equals e^(2x)', () => {
    const equation = [
      'Equal',
      ['Add', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['Negate', ['y', 'x']]],
      ['Exp', ['Multiply', 2, 'x']],
    ];
    const result = dsolve(equation);

    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == 1/3 * e^(2x) + ArbitraryConstant(1) * e^x + ArbitraryConstant(2) * e^(-x)]`
    );
    expect(hasUnfoldedExpProduct(result)).toBe(false);
    expect(hasPythagoreanPair(result)).toBe(false);
    expect(
      verifyEquationSolution(equation, result, { c_1: 2, c_2: 3, x: 0.75 })
    ).toBe(true);
  });

  //
  // Parsed-LaTeX entry path (regression: the canonical `Add` typechecked the
  // `D` term as `expression` and replaced it with an `Error` node before
  // `DSolve` ran).
  //
  test("parses y''(x) + y(x) = 0 without an Error node and solves it", () => {
    const equation = engine.parse("y''(x)+y(x)=0");
    expect(equation.isValid).toBe(true);
    expect(hasNoErrorNode(equation)).toBe(true);

    const result = dsolve(equation);
    expect(result.operator).toBe('List');
    expect(result.toString()).toMatchInlineSnapshot(
      `[y(x) == sin(x) * ArbitraryConstant(2) + cos(x) * ArbitraryConstant(1)]`
    );
  });

  test("parses and solves y''(x) - y(x) = e^x end-to-end", () => {
    const equation = engine.parse("y''(x) - y(x) = e^x");
    expect(equation.isValid).toBe(true);
    expect(hasNoErrorNode(equation)).toBe(true);

    const result = dsolve(equation);
    expect(result.operator).toBe('List');
    expect(hasUnfoldedExpProduct(result)).toBe(false);
    const rhs = result.op1.op2;
    // ½·x·eˣ particular term survives the parse path.
    const derivative1 = engine.expr(['D', rhs, 'x']).evaluate();
    const derivative2 = engine.expr(['D', derivative1, 'x']).evaluate();
    const residual = derivative2
      .sub(rhs)
      .sub(engine.box(['Exp', 'x']))
      .subs({ c_1: 2, c_2: 3, x: 0.75 })
      .N().re;
    expect(Math.abs(residual)).toBeLessThan(1e-10);
  });

  //
  // Implicit first-order derivative `Apply(Derivative(y), x)` (order defaults
  // to 1) must be recognized just like the explicit `Apply(Derivative(y,1),x)`.
  //
  test('recognizes implicit-order Apply(Derivative(y), x) like the explicit form', () => {
    const implicit = dsolve([
      'Equal',
      ['Apply', ['Derivative', 'y'], 'x'],
      ['y', 'x'],
    ]);
    const explicit = dsolve([
      'Equal',
      ['Apply', ['Derivative', 'y', 1], 'x'],
      ['y', 'x'],
    ]);

    expect(implicit.operator).toBe('List');
    expect(implicit.toString()).toEqual(explicit.toString());
    expect(implicit.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x]`
    );
  });

  //
  // A linear term spelled as a quotient, `y(x)/x`, must be recognized by the
  // first-order linear path (audit case FL5); the integrating factor
  // `e^{−ln|x|}` folds to `1/x` so the solution is closed-form.
  //
  test('recognizes a Divide-spelled linear coefficient: y′ − y/x = x', () => {
    const solution = dsolve([
      'Equal',
      ['Subtract', ['D', ['y', 'x'], 'x'], ['Divide', ['y', 'x'], 'x']],
      'x',
    ]);
    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == x * (x + ArbitraryConstant(1))]`
    );
  });

  //
  // Nested-Subtract spelling: `Subtract(Subtract(y'', y'), y) = 0` must split
  // into individual terms (flattenAddends), not stay inert.
  //
  test('recognizes nested-Subtract spelling: y″ − y′ − y = 0', () => {
    const solution = dsolve([
      'Equal',
      [
        'Subtract',
        [
          'Subtract',
          ['D', ['D', ['y', 'x'], 'x'], 'x'],
          ['D', ['y', 'x'], 'x'],
        ],
        ['y', 'x'],
      ],
      0,
    ]);
    expect(solution.operator).toBe('List');
    // Characteristic roots (1 ± √5)/2
    expect(solution.toString()).toContain('sqrt(5)');
  });

  //
  // The nonlinearity guard: a dependent-bearing denominator must NOT be
  // treated as a linear coefficient.
  //
  test('y′/y = x stays inert (nonlinear quotient)', () => {
    const inert = dsolve([
      'Equal',
      ['Divide', ['D', ['y', 'x'], 'x'], ['y', 'x']],
      'x',
    ]);
    expect(inert.operator).toBe('DSolve');
  });
});

// On a *fresh* engine, the dependent function `y` is not yet known to be a
// function, so the first LaTeX parse of `y(x)` yields an invisible product
// `InvisibleOperator(y, Delimiter(x))` instead of a function application,
// leaving DSolve inert. These tests must therefore each construct their own
// engine — the shared engine in `../utils` would mask the bug because a prior
// parse would already have declared `y` as a function.
describe('DSolve LaTeX parsing on a fresh engine', () => {
  test('solves a first-order equation entered as LaTeX', () => {
    const ce = new ComputeEngine();
    const solution = ce
      .parse(String.raw`\operatorname{DSolve}(y'(x)=y(x), y, x)`)
      .evaluate();

    expect(solution.operator).toBe('List');
    expect(solution.toString()).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x]`
    );
  });

  test('solves a second-order IC list entered as LaTeX', () => {
    const ce = new ComputeEngine();
    const solution = ce
      .parse(
        String.raw`\operatorname{DSolve}(\left[y''(x)+y(x)=0, y(0)=1, y'(0)=0\right], y, x)`
      )
      .evaluate();

    expect(solution.operator).toBe('List');
    expect(solution.toString()).toMatchInlineSnapshot(`[y(x) == cos(x)]`);
  });
});

// The solver compiles its right-hand side as a function of the independent
// variable and of the state of the system. Each case uses its own engine, on
// which nothing is declared: the solver gives samples, and does not read a
// value assigned to the independent variable.
describe('NDSolve and NDSolveFunction on a fresh engine', () => {
  test('a first-order equation, with the independent variable undeclared', () => {
    const ce = new ComputeEngine();
    const result = ce
      .expr([
        'NDSolve',
        ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
        'y',
        ['Limits', 'x', 0, 1],
        1,
        100,
      ])
      .evaluate();
    expect(result.operator).toBe('List');
    expect(result.nops).toBe(101);
    const [x, y] = finalSample(result);
    expect(x).toBe(1);
    expect(y).toBeCloseTo(Math.E, 9);
  });

  test('a second-order equation', () => {
    const ce = new ComputeEngine();
    const result = ce
      .expr([
        'NDSolve',
        ['Equal', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['Negate', ['y', 'x']]],
        'y',
        ['Limits', 'x', 0, 1],
        ['List', 0, 1],
        10,
      ])
      .evaluate();
    expect(result.operator).toBe('List');
    const [, y] = finalSample(result);
    expect(y).toBeCloseTo(Math.sin(1), 9);
  });

  test('a system of two equations', () => {
    const ce = new ComputeEngine();
    const result = ce
      .expr([
        'NDSolve',
        [
          'List',
          ['Equal', ['D', ['y', 'x'], 'x'], ['z', 'x']],
          ['Equal', ['D', ['z', 'x'], 'x'], ['Negate', ['y', 'x']]],
        ],
        ['List', 'y', 'z'],
        ['Limits', 'x', 0, 1],
        ['List', 0, 1],
        10,
      ])
      .evaluate();
    expect(result.operator).toBe('List');
    const [, [y, z]] = finalSystemSample(result);
    expect(y).toBeCloseTo(Math.sin(1), 9);
    expect(z).toBeCloseTo(Math.cos(1), 9);
  });

  test('the independent variable has a value: the solver does not read it', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const result = ce
      .expr([
        'NDSolve',
        ['Equal', ['D', ['y', 'x'], 'x'], ['Multiply', 'x', ['y', 'x']]],
        'y',
        ['Limits', 'x', 0, 1],
        1,
        10,
      ])
      .evaluate();
    expect(result.operator).toBe('List');
    const [, y] = finalSample(result);
    expect(y).toBeCloseTo(Math.exp(0.5), 9);
  });

  test('NDSolveFunction gives an applicable solution', () => {
    const ce = new ComputeEngine();
    const solution = ce
      .expr([
        'NDSolveFunction',
        ['Equal', ['D', ['y', 't'], 't'], ['Multiply', 't', ['y', 't']]],
        'y',
        ['Limits', 't', 0, 1],
        1,
      ])
      .evaluate();
    expect(solution.operator).toBe('Function');
    const value = ce.expr(['Apply', solution.json, 1]).N().re;
    expect(value).toBeCloseTo(Math.exp(0.5), 9);
  });
});

describe('NDSolve', () => {
  test('solves y prime equals y with RK4 samples', () => {
    const result = ndsolve(['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']], 1);
    const [x, y] = finalSample(result);
    const expected = engine.expr(['Exp', 1]).N().re;

    expect(result.operator).toBe('List');
    expect(result.ops.length).toBe(101);
    expect(x).toBeCloseTo(1, 12);
    expect(y).toBeCloseTo(expected, 8);
  });

  test('accepts tuple limits', () => {
    const result = ndsolve(
      ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
      1,
      100,
      'y',
      'x',
      0,
      1,
      ['Tuple', 'x', 0, 1]
    );
    const [x, y] = finalSample(result);
    const expected = engine.expr(['Exp', 1]).N().re;

    expect(result.operator).toBe('List');
    expect(x).toBeCloseTo(1, 12);
    expect(y).toBeCloseTo(expected, 8);
  });

  test('solves variable coefficient first-order IVP with RK4 samples', () => {
    const result = ndsolve(
      [
        'Equal',
        ['D', ['y', 'x'], 'x'],
        ['Negate', ['Multiply', 2, 'x', ['y', 'x']]],
      ],
      1
    );
    const [, y] = finalSample(result);
    const expected = engine.expr(['Exp', -1]).N().re;

    expect(y).toBeCloseTo(expected, 8);
  });

  test('solves inhomogeneous polynomial IVP with RK4 samples', () => {
    const result = ndsolve(
      ['Equal', ['D', ['y', 'x'], 'x'], ['Power', 'x', 2]],
      0
    );
    const [, y] = finalSample(result);

    expect(y).toBeCloseTo(1 / 3, 12);
  });

  test('solves IVP with non-elementary antiderivative using RK4 samples', () => {
    const result = ndsolve(
      ['Equal', ['D', ['y', 'x'], 'x'], ['Exp', ['Negate', ['Power', 'x', 2]]]],
      0,
      400
    );
    const [, y] = finalSample(result);
    const expected = engine
      .expr(['Multiply', ['Divide', ['Sqrt', 'Pi'], 2], ['Erf', 1]])
      .N().re;

    expect(y).toBeCloseTo(expected, 10);
  });

  test('solves second-order IVP with RK4 system samples', () => {
    const result = ndsolve(
      ['Equal', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['Negate', ['y', 'x']]],
      ['List', 0, 1],
      200
    );
    const [, y] = finalSample(result);

    expect(result.operator).toBe('List');
    expect(y).toBeCloseTo(Math.sin(1), 10);
  });

  test('solves third-order IVP with RK4 system samples', () => {
    const result = ndsolve(
      ['Equal', ['D', ['D', ['D', ['y', 'x'], 'x'], 'x'], 'x'], ['y', 'x']],
      ['List', 1, 1, 1],
      200
    );
    const [, y] = finalSample(result);

    expect(result.operator).toBe('List');
    expect(y).toBeCloseTo(Math.E, 10);
  });

  test('solves first-order systems with RK4 samples', () => {
    const result = ndsolve(
      [
        'List',
        ['Equal', ['D', ['y', 'x'], 'x'], ['z', 'x']],
        ['Equal', ['D', ['z', 'x'], 'x'], ['Negate', ['y', 'x']]],
      ],
      ['List', 0, 1],
      200,
      ['List', 'y', 'z']
    );
    const [x, [y, z]] = finalSystemSample(result);

    expect(result.operator).toBe('List');
    expect(x).toBeCloseTo(1, 12);
    expect(y).toBeCloseTo(Math.sin(1), 10);
    expect(z).toBeCloseTo(Math.cos(1), 10);
  });

  test('solves nonlinear first-order systems with RK4 samples', () => {
    const result = ndsolve(
      [
        'List',
        ['Equal', ['D', ['y', 'x'], 'x'], ['Multiply', ['y', 'x'], ['z', 'x']]],
        ['Equal', ['D', ['z', 'x'], 'x'], ['Negate', ['z', 'x']]],
      ],
      ['List', 1, 1],
      400,
      ['List', 'y', 'z']
    );
    const [, [y, z]] = finalSystemSample(result);

    expect(result.operator).toBe('List');
    expect(y).toBeCloseTo(Math.exp(1 - Math.exp(-1)), 10);
    expect(z).toBeCloseTo(Math.exp(-1), 10);
  });

  test('stays inert when higher-order IVP initial values have wrong length', () => {
    const result = ndsolve(
      ['Equal', ['D', ['D', ['y', 'x'], 'x'], 'x'], ['Negate', ['y', 'x']]],
      ['List', 0],
      200
    );

    expect(result.operator).toBe('NDSolve');
  });

  test('stays inert for unsupported implicit equations', () => {
    const result = ndsolve(
      ['Equal', ['Add', ['D', ['y', 'x'], 'x'], ['y', 'x']], 'x'],
      1
    );

    expect(result.operator).toBe('NDSolve');
  });

  test('stays inert when requested steps exceed the iteration limit', () => {
    const savedLimit = engine.iterationLimit;
    engine.iterationLimit = 10;
    try {
      const result = ndsolve(
        ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
        1,
        11
      );

      expect(result.operator).toBe('NDSolve');
    } finally {
      engine.iterationLimit = savedLimit;
    }
  });
});

/**
 * NDSolve integrates with adaptive Dormand–Prince 5(4) and emits the uniform
 * `steps + 1` output grid from the dense-output interpolant. The output SHAPE
 * is identical to the former fixed-step RK4 (same grid, same nesting); the
 * VALUES are tolerance-controlled — in particular accurate near rapid
 * transients, where fixed-step RK4 silently lost accuracy.
 */
describe('NDSolve adaptive stepping (RK45 + dense output)', () => {
  test('rapid transient is resolved to near machine accuracy', () => {
    // y' = −50(y − cos x), y(0) = 0 over [0, 3]:
    // y = (2500·cos x + 50·sin x)/2501 − (2500/2501)·e^(−50x).
    // Fixed-step RK4 with 100 steps errs at ~4e-5 here.
    const result = engine
      .expr([
        'NDSolve',
        [
          'Equal',
          ['D', ['y', 'x'], 'x'],
          ['Multiply', -50, ['Subtract', ['y', 'x'], ['Cos', 'x']]],
        ],
        'y',
        ['Limits', 'x', 0, 3],
        0,
        100,
      ])
      .evaluate();

    expect(result.operator).toBe('List');
    expect(result.ops.length).toBe(101);

    const exact = (x: number) =>
      (2500 * Math.cos(x) + 50 * Math.sin(x)) / 2501 -
      (2500 / 2501) * Math.exp(-50 * x);
    // Every grid point — including the ones between adaptive integration
    // steps, which exercise the dense-output interpolant — is accurate.
    for (const sample of result.ops) {
      const x = sample.op1.N().re;
      const y = sample.op2.N().re;
      expect(Math.abs(y - exact(x))).toBeLessThan(1e-9);
    }
  });

  test('output grid is uniform with exact endpoints (unchanged shape)', () => {
    const result = engine
      .expr([
        'NDSolve',
        ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
        'y',
        ['Limits', 'x', 0, 1],
        1,
        10,
      ])
      .evaluate();

    expect(result.ops.length).toBe(11);
    expect(result.ops[0].op1.N().re).toBe(0);
    expect(result.ops[10].op1.N().re).toBe(1);
    for (let i = 0; i <= 10; i++)
      expect(result.ops[i].op1.N().re).toBeCloseTo(i / 10, 12);
    expect(result.ops[10].op2.N().re).toBeCloseTo(Math.E, 10);
  });

  test('integrating toward decreasing x works', () => {
    // y' = y from x = 1 back to x = 0 with y(1) = e: y(0) = 1.
    const result = engine
      .expr([
        'NDSolve',
        ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
        'y',
        ['Limits', 'x', 1, 0],
        Math.E,
        10,
      ])
      .evaluate();

    expect(result.operator).toBe('List');
    expect(result.ops[10].op1.N().re).toBe(0);
    expect(result.ops[10].op2.N().re).toBeCloseTo(1, 9);
  });

  test('a finite-time blow-up stays inert rather than returning garbage', () => {
    // y' = y², y(0) = 1 blows up at x = 1; integrating past it must not
    // produce values.
    const result = engine
      .expr([
        'NDSolve',
        ['Equal', ['D', ['y', 'x'], 'x'], ['Power', ['y', 'x'], 2]],
        'y',
        ['Limits', 'x', 0, 2],
        1,
        50,
      ])
      .evaluate();

    expect(result.operator).toBe('NDSolve');
  });
});

/**
 * NDSolveFunction returns the ODE solution as an applicable function
 * literal wrapping an `InterpolatingFunction` (the RK45 dense-output
 * table), usable at any point of the integration interval and composable
 * with `compile()`.
 */
describe('NDSolveFunction (interpolating-function result surface)', () => {
  const solveExp = () =>
    engine
      .expr([
        'NDSolveFunction',
        ['Equal', ['D', ['y', 'x'], 'x'], ['y', 'x']],
        'y',
        ['Limits', 'x', 0, 1],
        1,
      ])
      .evaluate();

  test('returns an applicable Function literal', () => {
    const f = solveExp();
    expect(f.operator).toBe('Function');
    const applied = engine.function('Apply', [f, engine.number(0.5)]);
    expect(applied.evaluate().N().re).toBeCloseTo(Math.exp(0.5), 9);
  });

  test('assigned function evaluates at arbitrary points (y′ = y → eˣ)', () => {
    engine.pushScope();
    try {
      engine.assign('ndsfExp', solveExp());
      for (const x of [0, 0.1, 0.25, 0.6180339887, 1]) {
        expect(engine.box(['ndsfExp', x]).N().re).toBeCloseTo(Math.exp(x), 9);
      }
    } finally {
      engine.popScope();
    }
  });

  test('LaTeX display elides the data table to the covered interval', () => {
    const latex = solveExp().latex;
    expect(latex).toContain('\\operatorname{InterpolatingFunction}');
    expect(latex).toContain('\\left[0, 1\\right]');
    // The dense table itself (dozens of rows) must not leak into LaTeX.
    expect(latex.length).toBeLessThan(200);
  });

  test('higher-order scalar IVP (y″ = −y, y(0) = 0, y′(0) = 1 → sin x)', () => {
    const f = engine
      .expr([
        'NDSolveFunction',
        ['Equal', ['D', ['y', 'x'], 'x', 'x'], ['Negate', ['y', 'x']]],
        'y',
        ['Limits', 'x', 0, 3],
        ['List', 0, 1],
      ])
      .evaluate();
    expect(f.operator).toBe('Function');
    for (const x of [0.5, 1.5707963268, 2.9]) {
      expect(
        engine.function('Apply', [f, engine.number(x)]).N().re
      ).toBeCloseTo(Math.sin(x), 8);
    }
  });

  test('outside the covered interval the value clamps to the endpoint', () => {
    const f = solveExp();
    expect(engine.function('Apply', [f, engine.number(5)]).N().re).toBeCloseTo(
      Math.E,
      8
    );
    expect(engine.function('Apply', [f, engine.number(-3)]).N().re).toBeCloseTo(
      1,
      8
    );
  });

  test('a symbolic argument stays symbolic', () => {
    const f = solveExp();
    const applied = engine
      .function('Apply', [f, engine.symbol('q')])
      .evaluate();
    expect(applied.operator).toBe('InterpolatingFunction');
  });

  test('the multi-dependent system form stays inert', () => {
    const result = engine
      .expr([
        'NDSolveFunction',
        [
          'List',
          ['Equal', ['D', ['u', 'x'], 'x'], ['v', 'x']],
          ['Equal', ['D', ['v', 'x'], 'x'], ['Negate', ['u', 'x']]],
        ],
        ['List', 'u', 'v'],
        ['Limits', 'x', 0, 1],
        ['List', 0, 1],
      ])
      .evaluate();
    expect(result.operator).toBe('NDSolveFunction');
  });

  test('MathJSON round-trip preserves the solution (via N())', () => {
    // KNOWN LIMITATION (pre-existing engine behavior for lazy operators
    // inside re-boxed Function literals): plain `evaluate()` of an
    // application of the *re-boxed* literal resolves the interpolation one
    // evaluate later; `N()` — and any subsequent evaluate — produce the
    // value. The value is never wrong, only deferred.
    const f = solveExp();
    const reboxed = engine.box(f.json as any);
    expect(
      engine.function('Apply', [reboxed, engine.number(0.5)]).N().re
    ).toBeCloseTo(Math.exp(0.5), 9);
  });

  test('malformed InterpolatingFunction data stays inert', () => {
    const bad = engine
      .box(['InterpolatingFunction', ['List', ['List', 1, 2, 3]], 0.5])
      .evaluate();
    expect(bad.operator).toBe('InterpolatingFunction');
  });
});

describe('NDSolve with a double integral in the right-hand side (CE-5306)', () => {
  const double = (outer: string, upper: MathJsonExpression) =>
    [
      'Integrate',
      ['Multiply', outer, 'u'],
      ['Limits', outer, 0, upper],
      ['Limits', 'u', 0, outer],
    ] as MathJsonExpression;
  const derivative: MathJsonExpression = ['D', ['y', 't'], 't'];

  test('the witness: the outer variable has a value in the program', () => {
    const ce = new ComputeEngine();
    ce.assign('s', 5);
    const rate: MathJsonExpression = [
      'Integrate',
      ['Multiply', 's', 'u'],
      ['Limits', 's', 0, 1],
      ['Limits', 'u', 0, 's'],
    ];
    expect(ce.box(rate).evaluate().json).toEqual(['Rational', 1, 8]);
    const solution = ce
      .box([
        'NDSolve',
        ['Equal', ['D', ['y', 't'], 't'], rate],
        'y',
        ['Tuple', 't', 0, 1],
        1,
        1,
      ])
      .evaluate();
    // A value of the solution is a float, also at the start of the interval.
    expect(ce.box(['At', solution, 1]).evaluate().json).toEqual([
      'List',
      0,
      { num: '1.0' },
    ]);
    expect(ce.box(['At', solution, 2, 1]).evaluate().re).toBe(1);
    expect(ce.box(['At', solution, 2, 2]).evaluate().re).toBeCloseTo(1.125, 9);
  });

  // The upper bound of the outer limit is outside the scope of its variable:
  // it reads the value of the program, 5.
  test.each<[string, MathJsonExpression, number]>([
    ['the name of the independent variable', double('t', 1), 1 + 1 / 8],
    ['its own name in its upper bound', double('s', 's'), 1 + 5 ** 4 / 8],
  ])('the outer variable has %s', (_, rate, expected) => {
    const ce = new ComputeEngine();
    ce.assign('s', 5);
    const f = ce
      .box([
        'NDSolveFunction',
        ['Equal', derivative, rate],
        'y',
        ['Tuple', 't', 0, 1],
        1,
      ])
      .evaluate();
    expect(ce.function('Apply', [f, 1]).N().re).toBeCloseTo(expected, 9);
  });

  test('a system and a second-order equation', () => {
    const ce = new ComputeEngine();
    ce.assign('s', 5);
    const rate = double('s', 1);
    const last = (args: MathJsonExpression[]) =>
      ce
        .box(['At', ['NDSolve', ...args, 1], 2, 2] as MathJsonExpression)
        .evaluate();
    const system = last([
      [
        'List',
        ['Equal', derivative, rate],
        ['Equal', ['D', ['z', 't'], 't'], ['y', 't']],
      ],
      ['List', 'y', 'z'],
      ['Tuple', 't', 0, 1],
      ['List', 1, 0],
    ]);
    expect(ce.box(['At', system, 1]).evaluate().re).toBeCloseTo(1.125, 9);
    expect(ce.box(['At', system, 2]).evaluate().re).toBeCloseTo(1.0625, 9);
    const second = last([
      ['Equal', ['D', ['y', 't'], 't', 't'], rate],
      'y',
      ['Tuple', 't', 0, 1],
      ['List', 1, 0],
    ]);
    expect(second.re).toBeCloseTo(1.0625, 9);
  });
});

describe('NDSolve with a right-hand side that the interpreter evaluates (CE-3226)', () => {
  function run(source: string, jit: 'auto' | 'off', prepare?: Prepare) {
    const ce = new ComputeEngine();
    ce.jit = jit;
    prepare?.(ce);
    const { value, diagnostics } = executeEpsil(ce, source);
    expect(diagnostics).toEqual([]);
    return value;
  }
  type Prepare = (ce: ComputeEngine) => void;

  /** The numbers of a nested list of numbers, in order. */
  const numbers = (value: ReturnType<typeof run>): number[] =>
    value.operator === 'List' ? value.ops.flatMap(numbers) : [value.re];

  function expectCloseTo(actual: number[], expected: number[]) {
    expect(actual.length).toBe(expected.length);
    actual.forEach((v, i) => expect(v).toBeCloseTo(expected[i], 9));
  }

  const grid = [0, 0.75, 1.5, 2.25, 3];

  test.each(['auto', 'off'] as const)(
    'the witness gives five points with jit %s',
    (jit) => {
      const value = run(
        'ndSolve(D(a(t), t) == -0.5 * a(t), a, (t, 0, 3), 1, 4)',
        jit
      );
      expect(value.nops).toBe(5);
      expectCloseTo(
        numbers(value),
        grid.flatMap((t) => [t, Math.exp(-0.5 * t)])
      );
    }
  );

  test('a system of two equations', () => {
    const value = run(
      'ndSolve([D(a(t), t) == b(t), D(b(t), t) == -a(t)], [a, b], (t, 0, 3), [0, 1], 4)',
      'off'
    );
    expectCloseTo(
      numbers(value),
      grid.flatMap((t) => [t, Math.sin(t), Math.cos(t)])
    );
  });

  test('a second-order equation', () => {
    const value = run(
      'ndSolve(D(a(t), t, t) == -a(t), a, (t, 0, 3), [0, 1], 4)',
      'off'
    );
    expectCloseTo(
      numbers(value),
      grid.flatMap((t) => [t, Math.sin(t)])
    );
  });

  test('ndSolveFunction', () => {
    const value = run(
      'let h = ndSolveFunction(D(a(t), t) == -0.5 * a(t), a, (t, 0, 3), 1)\nh(1.5)',
      'off'
    );
    expect(value.re).toBeCloseTo(Math.exp(-0.75), 9);
  });

  test.each<[string, string, number]>([
    [
      'a local and a loop',
      'do {let q = 0; for i in 1..3 { q = q + i * y(t) }; q}',
      Math.exp(6),
    ],
    ['a comprehension', '[i * y(t) for i in 1..3][2]', Math.exp(2)],
    ['a function literal', 'y(t) |> (x => 2x)', Math.exp(2)],
  ])('%s around the unknown function (CE-5306)', (_, rhs, expected) => {
    for (const jit of ['auto', 'off'] as const) {
      const value = run(
        `ndSolve(D(y(t), t) == (${rhs}), y, (t, 0, 1), 1, 1)`,
        jit
      );
      const [x0, y0, x1, y1] = numbers(value);
      expect([x0, y0, x1]).toEqual([0, 1, 1]);
      expect(y1 / expected).toBeCloseTo(1, 9);
    }
  });

  test('a block that assigns a name with no declaration has no solution', () => {
    const solve = (block: string) =>
      run(`ndSolve(D(y(t), t) == (do {${block}}), y, (t, 0, 1), 1, 1)`, 'auto');
    expect(solve('q = y(t); 2q').operator).toBe('NDSolve');
    expectCloseTo(numbers(solve('let q = y(t); 2q')), [0, 1, 1, Math.exp(2)]);
  });

  test('the solver does not read a value of the independent variable', () => {
    const value = run(
      'let t = 5\nndSolve(D(a(t), t) == t * a(t), a, (t, 0, 1), 1, 1)',
      'off'
    );
    expectCloseTo(numbers(value), [0, 1, 1, Math.exp(0.5)]);
  });

  test('a right-hand side that calls a user function and reads a parameter', () => {
    const value = run(
      'g(u) = u^2 + 1\nf(k) = ndSolve(D(a(t), t) == k * g(a(t)), a, (t, 0, 1), 0, 1)\nf(0.5)',
      'off'
    );
    expectCloseTo(numbers(value), [0, 0, 1, Math.tan(0.5)]);
  });

  test.each(['auto', 'off'] as const)(
    'a right-hand side with an integral, which does not compile, with jit %s',
    (jit) => {
      const value = run(
        'ndSolve(D(a(t), t) == integrate(s * t, (s, 0, 1)), a, (t, 0, 1), 1, 1)',
        jit
      );
      expectCloseTo(numbers(value), [0, 1, 1, 1.25]);
    }
  );

  test('a host function in the right-hand side', () => {
    const value = run(
      'ndSolve(D(a(t), t) == hostRate(a(t)), a, (t, 0, 1), 1, 1)',
      'auto',
      (ce) =>
        ce.declare('hostRate', {
          signature: '(number) -> number',
          evaluate: ([u], { engine: ce }) => ce.number(-2 * u.re),
        })
    );
    expectCloseTo(numbers(value), [0, 1, 1, Math.exp(-2)]);
  });

  // Each right-hand side has no real value at the first point.
  test.each(['-qq * a(t)', 'sqrt(a(t) - 5)', 't < 2', '[1, 2]'])(
    'stays inert for the right-hand side %s',
    (rhs) => {
      const value = run(
        `ndSolve(D(a(t), t) == ${rhs}, a, (t, 0, 1), 1, 4)`,
        'off'
      );
      expect(value.operator).toBe('NDSolve');
    }
  );

  // `a(0)` is not the unknown at `t`: it is a call with no value.
  test('stays inert, with no failed assertion, for a call with no definition', () => {
    const spy = jest.spyOn(console, 'assert').mockImplementation(() => {});
    try {
      const value = run(
        'ndSolve(D(a(t), t) == a(0) * t, a, (t, 0, 1), 1, 1)',
        'off'
      );
      expect(value.operator).toBe('NDSolve');
      expect(spy.mock.calls.filter(([condition]) => !condition)).toEqual([]);
    } finally {
      spy.mockRestore();
    }
  });

  test.each(['auto', 'off'] as const)(
    'stays inert when the equation reads a name of the solver, with jit %s',
    (jit) => {
      const value = run(
        'ndSolve(D(a(t), t) == ndsolveastate * a(t), a, (t, 0, 0.5), 1, 4)',
        jit
      );
      expect(value.operator).toBe('NDSolve');
    }
  );
});

// `y' = y = 2x` is two equations. The solver reads one equation, so it
// must not answer for the chain.
describe('DSOLVE OF AN EQUALITY CHAIN', () => {
  test('a chain is not solved as its first link', () => {
    const y = ['y', 'x'];
    expect(
      dsolve(['Equal', ['D', y, 'x'], y, ['Multiply', 2, 'x']]).operator
    ).toBe('DSolve');
    expect(
      dsolve(['List', ['Equal', ['D', y, 'x'], y], ['Equal', ['y', 0], 1, 2]])
        .operator
    ).toBe('DSolve');
  });
});

// `DSolve` reads the body of a called user function by name, as `D`,
// `Integrate`, `Limit` and `Solve` do: a free `x` of the body is the
// independent variable (`docs/SCOPING-MODEL.md`, "The variable of a
// formula").
describe('DSOLVE OF A CALL OF A USER FUNCTION THAT READS THE VARIABLE', () => {
  const ce = new ComputeEngine();
  ce.assign('g', ce.parse('a \\mapsto a x^2'));
  // A body of several statements is not inlined.
  ce.assign(
    'h',
    ce.box([
      'Function',
      [
        'Block',
        ['Declare', 'b', "'real'"],
        ['Assign', 'b', ['Add', 'a', 1]],
        ['Multiply', 'b', 'x'],
      ],
      'a',
    ])
  );
  // A function with no parameter.
  ce.assign('f0', ce.box(['Function', ['Block', ['Multiply', 3, 'x']]]));
  const yx = ['y', 'x'];
  const dsolveIn = (equation: unknown) =>
    ce.box(['DSolve', equation, 'y', 'x']).evaluate();

  test('the call is solved as its body written in place', () => {
    const called = dsolveIn(['Equal', ['D', yx, 'x'], ['g', 2]]);
    const inPlace = dsolveIn([
      'Equal',
      ['D', yx, 'x'],
      ['Multiply', 2, ['Power', 'x', 2]],
    ]);
    expect(called.toString()).toMatchInlineSnapshot(
      `[y(x) == 2/3 * x^3 + ArbitraryConstant(1)]`
    );
    expect(called.isSame(inPlace)).toBe(true);
  });

  test('with an initial condition', () => {
    expect(
      dsolveIn([
        'List',
        ['Equal', ['D', yx, 'x'], ['g', 2]],
        ['Equal', ['y', 0], 1],
      ]).toString()
    ).toMatchInlineSnapshot(`[y(x) == 2/3 * x^3 + 1]`);
  });

  test('the call is a coefficient of the unknown', () => {
    expect(
      dsolveIn(['Equal', ['D', yx, 'x'], ['Multiply', ['g', 3], yx]]).toString()
    ).toMatchInlineSnapshot(`[y(x) == ArbitraryConstant(1) * e^(x^3)]`);
  });

  test('a call that is not inlined and reads the variable stays unevaluated', () => {
    expect(dsolveIn(['Equal', ['D', yx, 'x'], ['h', 1]]).operator).toBe(
      'DSolve'
    );
  });

  test('a call of a function with no parameter', () => {
    expect(
      dsolveIn(['Equal', ['D', yx, 'x'], ['f0']]).toString()
    ).toMatchInlineSnapshot(`[y(x) == 3/2 * x^2 + ArbitraryConstant(1)]`);
  });

  test('through ce.parse', () => {
    expect(
      ce
        .parse("\\operatorname{DSolve}(y'(x) = g(2), y, x)")
        .evaluate()
        .toString()
    ).toMatchInlineSnapshot(`[y(x) == 2/3 * x^3 + ArbitraryConstant(1)]`);
  });

  test('an unknown that is also a user function is not inlined', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('g', ce2.parse('a \\mapsto a x^2'));
    ce2.assign('y', ce2.box(['Function', ['Multiply', 'a', 'x'], 'a']));
    const solve = (rhs: unknown) =>
      ce2
        .box(['DSolve', ['Equal', ['D', yx, 'x'], rhs], 'y', 'x'])
        .evaluate()
        .toString();
    expect(solve(yx)).toMatchInlineSnapshot(
      `[y(x) == ArbitraryConstant(1) * e^x]`
    );
    expect(solve(['g', 2])).toMatchInlineSnapshot(
      `[y(x) == 2/3 * x^3 + ArbitraryConstant(1)]`
    );
  });

  test('a body that reads the unknown as a value stays unevaluated', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('gy', ce2.box(['Function', ['Multiply', 'a', 'y'], 'a']));
    expect(
      ce2
        .box(['DSolve', ['Equal', ['D', yx, 'x'], ['gy', 2]], 'y', 'x'])
        .evaluate().operator
    ).toBe('DSolve');
  });

  // A boxed equation keeps the binding of `y` to the user function, which
  // the reduction would inline: `DSolve` declines.
  test('a boxed equation whose unknown is a user function stays unevaluated', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('g', ce2.parse('a \\mapsto a x^2'));
    ce2.assign('y', ce2.box(['Function', ['Multiply', 'a', 'x'], 'a']));
    for (const rhs of [yx, ['g', 2]]) {
      const eq = ce2.box(['Equal', ['D', yx, 'x'], rhs]);
      expect(
        ce2
          .function('DSolve', [eq, ce2.symbol('y'), ce2.symbol('x')])
          .evaluate().operator
      ).toBe('DSolve');
    }
  });

  test('a system that names an unknown twice stays unevaluated', () => {
    const eq = ['Equal', ['D', yx, 'x'], yx];
    expect(
      ce.box(['DSolve', ['List', eq, eq], ['List', 'y', 'y'], 'x']).evaluate()
        .operator
    ).toBe('DSolve');
  });
});
