import { ComputeEngine } from '../../../src/compute-engine';

//
// The derivative rules of the library build their result by name in the
// current scope. A call of the library `Sqrt` differentiated in a scope that
// declares a user `Sqrt` must not get the library rule: its result,
// `1/(2·Sqrt(x))`, would be bound to the user function. The `D` stays
// unevaluated instead (`differentiateNode()`, `derivative.ts`), and it is
// differentiated when it is evaluated where `Sqrt` reads the library.
//

/** Declare and assign a user function `name` in the current scope:
 * `x ↦ x + 100`. */
function defineUser(ce: ComputeEngine, name: string): void {
  ce.declare(name, 'function');
  ce.assign(name, ce.box(['Function', ['Add', 'x', 100], 'x']));
}

describe('D of a library call in a scope that shadows its name', () => {
  test('a library Sqrt made before a user Sqrt is not differentiated with the library rule', () => {
    const ce = new ComputeEngine();
    const l = ce.box(['Sqrt', 'x']);
    ce.pushScope();
    let d;
    try {
      defineUser(ce, 'Sqrt');
      d = ce.box(['D', l, 'x']).evaluate();
    } finally {
      ce.popScope();
    }
    // With the library rule, the result was `1/(2(x + 100))`: 0.0048 at
    // x = 4. The `D` stays unevaluated and holds the library `Sqrt`; after
    // the scope ends, it evaluates to the library derivative, 0.25 at x = 4.
    expect(d.operator).toBe('D');
    expect(d.evaluate().subs({ x: 4 }).N().re).toBeCloseTo(0.25, 10);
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
