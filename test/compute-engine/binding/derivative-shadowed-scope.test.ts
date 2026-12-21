import { ComputeEngine } from '../../../src/compute-engine.js';

//
// A call of a library operator differentiated in a scope that shadows its
// name does not get the library rule, here with `Sqrt` as the example: some
// rules rebuild the operator of the call by its name in the current scope
// (the inert partial `Apply(Derivative(Zeta, 1), x)`, the recurrence of the
// Bessel functions). Such a `D` stays unevaluated instead
// (`differentiateNode()`, `derivative.ts`), and it is differentiated when it
// is evaluated where the name reads the library. The `evaluate` handler of
// `D` runs with the library definition of each shadowed operator name that
// its operands do not use with the user's binding (`withLibraryBindings()`,
// CE-3663), so there a library call made before the user definition is
// differentiated with the library rule.
//

/** Declare and assign a user function `name` in the current scope:
 * `x ↦ x + 100`. */
function defineUser(ce: ComputeEngine, name: string): void {
  ce.declare(name, 'function');
  ce.assign(name, ce.box(['Function', ['Add', 'x', 100], 'x']));
}

describe('D of a library call in a scope that shadows its name', () => {
  test('a library Sqrt made before a user Sqrt is differentiated with the library rule', () => {
    const ce = new ComputeEngine();
    const l = ce.box(['Sqrt', 'x']);
    ce.pushScope();
    let d;
    try {
      defineUser(ce, 'Sqrt');
      d = ce.box(['D', l, 'x']).evaluate();
      // Before the rules built library calls (CE-3599), the rule gave
      // `1/(2(x + 100))`: 0.0048 at x = 4. Before CE-3663, the `D` stayed
      // unevaluated. It is the library derivative 1/(2√x), 0.25 at x = 4,
      // whose `Sqrt` is the library operator, also in this scope.
      expect(d.operator).toBe('Divide');
      expect(d.subs({ x: 4 }).N().re).toBeCloseTo(0.25, 10);
    } finally {
      ce.popScope();
    }
    expect(d.subs({ x: 4 }).N().re).toBeCloseTo(0.25, 10);
  });

  test('a library Sqrt differentiated outside any shadowing scope uses the library rule', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['Sqrt', 'x'], 'x']).evaluate();
    expect(d.json).toEqual(['Divide', 1, ['Multiply', 2, ['Sqrt', 'x']]]);
  });

  test('a user Sqrt made in a popped scope is not differentiated with the library rule', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    let u;
    try {
      defineUser(ce, 'Sqrt');
      u = ce.box(['Sqrt', 'x']);
    } finally {
      ce.popScope();
    }
    // d/dx (x + 100) = 1, not 1/(2√x)
    expect(ce.box(['D', u, 'x']).evaluate().json).toEqual(1);
  });
});

describe('D of a constant library call in a scope that shadows its name', () => {
  test('the derivative of a library Sin(2) is 0 there', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Multiply', 'x', ['Sin', 2]]);
    ce.pushScope();
    let d;
    try {
      defineUser(ce, 'Sin');
      d = ce.box(['D', e, 'x']).evaluate();
    } finally {
      ce.popScope();
    }
    // `Sin(2)` does not depend on `x`, so its derivative is 0 for any
    // definition, and no unevaluated `D(Sin(2), x)` is left in the result.
    expect(d.has('D')).toBe(false);
    expect(d.N().re).toBeCloseTo(Math.sin(2), 10);
  });
});

//
// `Derivative(f)` reads `f` from the scope it was boxed in, as the rest of an
// expression does, also when it is evaluated in a scope that declares
// another `f` (CE-2906). The steps of the derivative read the function by
// its name, so they read the `f` of the current scope: the derivative of
// `y ↦ y^3` at 2 was the derivative of the `f` of the pushed scope.
//

/** Declare and assign `name` in the current scope: the function literal
 * `(params) ↦ body`, `y ↦ body` by default. */
function defineLiteral(
  ce: ComputeEngine,
  name: string,
  body: Parameters<ComputeEngine['box']>[0],
  params: string[] = ['y']
): void {
  ce.declare(name, 'function');
  ce.assign(name, ce.box(['Function', body, ...params]));
}

describe('Derivative of a function in a scope that declares its name again (CE-2906)', () => {
  test('a list mapped through the derivative', () => {
    const ce = new ComputeEngine();
    ce.assign('d', ce.box(['Function', ['Power', 'y', 3], 'y']));
    const m = ce.box([
      'ListFrom',
      ['Map', ['Derivative', 'd'], ['List', 1, 2]],
    ]);
    ce.pushScope();
    try {
      ce.declare('d', {
        signature: '(number) -> number',
        evaluate: () => ce.number(100),
      });
      // The derivative of the host function `d` is 0: the result was [0, 0].
      expect(m.evaluate().json).toEqual(['List', 3, 12]);
    } finally {
      ce.popScope();
    }
  });

  test('an application, the derivative of order 2 and N()', () => {
    const ce = new ComputeEngine();
    ce.assign('d', ce.box(['Function', ['Power', 'y', 3], 'y']));
    const first = ce.box(['Apply', ['Derivative', 'd'], 2]);
    const second = ce.box(['Apply', ['Derivative', 'd', 2], 2]);
    ce.pushScope();
    try {
      defineLiteral(ce, 'd', ['Power', 'y', 2]);
      expect(first.evaluate().json).toBe(12);
      expect(first.N().re).toBe(12);
      expect(second.evaluate().json).toBe(12);
      // An expression boxed in the pushed scope reads its `d`.
      expect(ce.box(['Apply', ['Derivative', 'd'], 2]).evaluate().json).toBe(4);
    } finally {
      ce.popScope();
    }
  });

  test('a partial derivative of a function of two parameters', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'h',
      ce.box(['Function', ['Multiply', ['Power', 'x', 2], 'y'], 'x', 'y'])
    );
    const e = ce.box(['Apply', ['Derivative', 'h', 1, 0], 3, 5]);
    ce.pushScope();
    try {
      defineLiteral(ce, 'h', ['Multiply', 7, 'x', 'y'], ['x', 'y']);
      // ∂/∂x x²y at (3, 5) is 30; ∂/∂x 7xy is 35.
      expect(e.evaluate().json).toBe(30);
    } finally {
      ce.popScope();
    }
  });

  test('a derivative boxed in a popped scope reads the function of that scope', () => {
    const ce = new ComputeEngine();
    ce.assign('d', ce.box(['Function', ['Power', 'y', 3], 'y']));
    ce.pushScope();
    let e;
    try {
      defineLiteral(ce, 'd', ['Power', 'y', 2]);
      e = ce.box(['Apply', ['Derivative', 'd'], 2]);
    } finally {
      ce.popScope();
    }
    expect(e.evaluate().json).toBe(4);
  });

  test('an order that is a block local', () => {
    const ce = new ComputeEngine();
    ce.assign('d', ce.box(['Function', ['Power', 'y', 3], 'y']));
    const e = ce.box([
      'Block',
      ['Declare', 'm', "'integer'"],
      ['Assign', 'm', 1],
      ['Apply', ['Derivative', 'd', 'm'], 2],
    ]);
    ce.pushScope();
    try {
      defineLiteral(ce, 'd', ['Power', 'y', 2]);
      expect(e.evaluate().json).toBe(12);
    } finally {
      ce.popScope();
    }
  });

  test('an order that is a block local with no value stays symbolic', () => {
    const ce = new ComputeEngine();
    ce.assign('d', ce.box(['Function', ['Power', 'y', 3], 'y']));
    const e = ce.box([
      'Block',
      ['Declare', 'm', "'integer'"],
      ['Derivative', 'd', 'm'],
    ]);
    expect(e.evaluate().json).toEqual(['Derivative', 'd', 'm']);
    ce.pushScope();
    try {
      defineLiteral(ce, 'd', ['Power', 'y', 2]);
      // The order was evaluated again in the scope of `d`, outside its
      // block: the result was a `read-before-initialization` error.
      expect(e.evaluate().json).toEqual(['Derivative', 'd', 'm']);
    } finally {
      ce.popScope();
    }
  });
});

/** The value of `d/dx latex` at `x = at` on a new engine, where `name`
 * is assigned `(a, b) ↦ a b` after `latex` is parsed (no assignment when
 * `name` is `null`). */
function derivativeAt(
  latex: string,
  at: number,
  name: string | null,
  options?: { angularUnit?: 'deg' }
): number {
  const ce = new ComputeEngine();
  if (options?.angularUnit) ce.angularUnit = options.angularUnit;
  const f = ce.parse(latex);
  if (name !== null) ce.assign(name, ce.parse('(a, b) \\mapsto a b'));
  return ce.box(['D', f, 'x']).evaluate().subs({ x: at }).N().re;
}

// CE-3599: the rules of `derivative.ts` build their calls of library
// operators with `libraryFunction()`, `libraryFn()` and `libraryExpr()`, so
// the derivative of another library function does not call a user function
// that shadows `Add`, `Ln` or `Divide`.
describe('CE-3599: the derivative of another library function after a user operator is defined', () => {
  test('the witness: the derivative of arctan after a user Add', () => {
    const ce = new ComputeEngine();
    const f = ce.parse('\\arctan(x)');
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    expect(
      ce.box(['D', f, 'x']).evaluate().subs({ x: 0.7 }).N().re
    ).toBeCloseTo(1 / (1 + 0.7 ** 2), 12);
  });

  test('the logarithm of the power rule after a user Ln', () => {
    // d/dx x^x = x^x (1 + ln x)
    expect(derivativeAt('x^x', 0.3, 'Ln')).toBeCloseTo(
      0.3 ** 0.3 * (1 + Math.log(0.3)),
      12
    );
    // d/dx log₂ x = 1/(x ln 2)
    expect(derivativeAt('\\log_2(x)', 0.3, 'Ln')).toBeCloseTo(
      1 / (0.3 * Math.LN2),
      12
    );
  });

  test('the angular factor in degree mode after a user Divide', () => {
    const k = Math.PI / 180;
    expect(
      derivativeAt('\\sin(x)', 0.3, 'Divide', { angularUnit: 'deg' })
    ).toBeCloseTo(k * Math.cos(k * 0.3), 12);
    expect(
      derivativeAt('\\arcsin(x)', 0.3, 'Divide', { angularUnit: 'deg' })
    ).toBeCloseTo(1 / (k * Math.sqrt(1 - 0.3 ** 2)), 9);
  });

  test('a special-function formula after a user Add', () => {
    expect(
      derivativeAt('\\operatorname{EllipticK}(x)', 0.3, 'Add')
    ).toBeCloseTo(derivativeAt('\\operatorname{EllipticK}(x)', 0.3, null), 12);
  });

  test('the derivative handler of Arctan2 after a user Add', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Arctan2', 'y', 'x']);
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // ∂/∂x atan2(y, x) = −y/(x² + y²)
    expect(
      ce.box(['D', f, 'x']).evaluate().subs({ x: 0.7, y: 0.3 }).N().re
    ).toBeCloseTo(-0.3 / (0.7 ** 2 + 0.3 ** 2), 12);
  });

  test('a library call whose own name is shadowed gets the library derivative', () => {
    const ce = new ComputeEngine();
    const f = ce.parse('x^3+x');
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // 3x² + 1, with the library `Add` (CE-3663; it stayed unevaluated)
    expect(ce.box(['D', f, 'x']).evaluate().subs({ x: 2 }).N().re).toBeCloseTo(
      13,
      12
    );
  });

  test('a call of the user Add in the operand of D stays a call of the user function', () => {
    const ce = new ComputeEngine();
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    // `Add(x^3, x)` calls the user function: the name is not bound again
    // to the library. The derivative is the one of x³·x, 4x³, 32 at x = 2;
    // the library rule of `Add` would give 3x² + 1, 13.
    const f = ce.box(['Add', ['Power', 'x', 3], 'x']);
    expect(ce.box(['D', f, 'x']).evaluate().subs({ x: 2 }).N().re).toBeCloseTo(
      32,
      12
    );
  });

  test('without a user operator, the derivative is not changed', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['D', ce.parse('\\arctan(x)'), 'x']).evaluate().json).toEqual(
      ['Divide', 1, ['Add', ['Power', 'x', 2], 1]]
    );
  });
});
