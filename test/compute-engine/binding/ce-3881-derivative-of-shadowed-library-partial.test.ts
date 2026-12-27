import { ComputeEngine } from '../../../src/compute-engine.js';

//
// The derivative of a library function with no closed form is the inert
// partial `Apply(Derivative(Zeta, 1), x)`. `Derivative` reads its function by
// name in the current scope, so after a program defines its own `Zeta`, a
// derivative that holds such a partial is not returned: the `D` stays as
// written (CE-3881, `holdsHiddenLibraryDerivative()` in
// `library/calculus-formulas.ts`).
//

describe('CE-3881: a derivative does not hold a partial of a shadowed library operator', () => {
  test('the witness: D of a library Zeta made before a user Zeta', () => {
    const ce = new ComputeEngine();
    const l = ce.box(['Zeta', 'x']); // the library function, made before
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    const d = ce.box(['D', l, 'x']).evaluate();
    // Before the fix: Apply(Derivative(Zeta, 1), x), and 4 at x = 2, the
    // derivative of the user function
    expect(d.json).toEqual(['D', ['Apply', ['Module', 'Zeta'], 'x'], 'x']);
    expect(d.subs({ x: 2 }).N().re).toBeNaN();
  });

  test('a sum that holds the library Zeta stays as written', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Add', ['Zeta', 'x'], ['Power', 'x', 2]]);
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    const d = ce.box(['D', f, 'x']).evaluate();
    // Before the fix: 2x + 4 = 8 at x = 2
    expect(d.operator).toBe('D');
    expect(d.subs({ x: 2 }).N().re).toBeNaN();
  });

  test('the partial of a library Gamma with two arguments', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Gamma', 'x', 'x']);
    ce.assign('Gamma', ce.parse('(a, b) \\mapsto a b'));
    const d = ce.box(['D', f, 'x']).evaluate();
    // Before the fix: about 1.73 at x = 2, with the user Gamma in the partial
    expect(d.operator).toBe('D');
    expect(d.subs({ x: 2 }).N().re).toBeNaN();
  });

  test('a call of the user Zeta is differentiated', () => {
    const ce = new ComputeEngine();
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    const d = ce.box(['D', ['Zeta', 'x'], 'x']).evaluate();
    expect(d.json).toEqual(['Multiply', 2, 'x']);
  });

  test('a library call with a closed-form derivative is differentiated', () => {
    const ce = new ComputeEngine();
    const f = ce.box(['Sinh', 'x']);
    ce.assign('Zeta', ce.parse('(t) \\mapsto t^2'));
    const d = ce.box(['D', f, 'x']).evaluate();
    expect(d.json).toEqual(['Cosh', 'x']);
  });

  test('with no user Zeta, the partial is returned', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['Zeta', 'x'], 'x']).evaluate();
    expect(d.json).toEqual(['Apply', ['Derivative', 'Zeta', 1], 'x']);
  });
});
