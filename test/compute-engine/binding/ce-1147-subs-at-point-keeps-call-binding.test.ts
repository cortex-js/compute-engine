import { ComputeEngine } from '../../../src/compute-engine';

// CE-1147: the substitution of the variable of `D` gives
// `EvaluateAt(Function(D(f, x), x), p)`, and boxes `D(f, x)` again from its
// raw form as the body of the literal. Each call of that body keeps the
// function it was written with, also in a scope that gives its name another
// definition.

describe('CE-1147: a substitution at a point keeps the binding of a call', () => {
  test('a library function boxed before a user function of the same name', () => {
    const ce = new ComputeEngine();
    const s = ce.expr(['Sin', 'x']);
    ce.pushScope();
    try {
      ce.declare('Sin', 'function');
      ce.assign('Sin', ce.expr(['Function', ['Add', 't', 100], 't']));
      const d = ce.expr(['D', s, 'x']);
      // The body of the literal holds the library `Sin`, not the function of
      // the scope. The value was 1, the derivative of the user function.
      const p = d.subs({ x: 1 });
      expect(p.json).toEqual([
        'EvaluateAt',
        [
          'Function',
          ['Block', ['D', ['Apply', ['Module', 'Sin'], 'x'], 'x']],
          'x',
        ],
        1,
      ]);
      expect(p.N().re).toBeCloseTo(Math.cos(1), 12);
      // `D` is evaluated with the library rule of the `Sin` that its operand
      // holds, also in this scope (CE-3663).
      const q = d.evaluate().subs({ x: 1 });
      expect(q.json).toEqual(['Cos', 1]);
      expect(q.N().re).toBeCloseTo(Math.cos(1), 12);
    } finally {
      ce.popScope();
    }
  });

  test('a user function boxed before a scope that declares another one', () => {
    const ce = new ComputeEngine();
    ce.declare('h', 'function');
    ce.assign('h', ce.expr(['Function', ['Power', 't', 2], 't']));
    const d = ce.expr(['D', ['h', 'x'], 'x']);
    const m = ce.expr(['D', ['Add', ['Power', 'x', 3], ['h', 'x']], 'x']);
    const i = ce.expr(['Integrate', ['h', 'x'], 'x']);
    ce.pushScope();
    try {
      ce.declare('h', 'function');
      ce.assign('h', ce.expr(['Function', ['Multiply', 't', 100], 't']));
      // The derivative of `t ↦ t^2` at 1, not the one of `t ↦ 100t`.
      expect(d.subs({ x: 1 }).N().re).toBe(2);
      expect(m.subs({ x: 1 }).N().re).toBe(5);
      // An antiderivative of `t ↦ t^2` at 2. It was 200.
      expect(i.subs({ x: 2 }).N().re).toBeCloseTo(8 / 3, 12);
      // A call boxed in the scope calls the function of the scope.
      expect(
        ce
          .expr(['D', ['h', 'x'], 'x'])
          .subs({ x: 1 })
          .N().re
      ).toBe(100);
    } finally {
      ce.popScope();
    }
  });

  test('a raw result of subs() still reads its names in the current scope', () => {
    const ce = new ComputeEngine();
    const s = ce.expr(['Sin', 'x']);
    ce.pushScope();
    try {
      ce.declare('Sin', 'function');
      ce.assign('Sin', ce.expr(['Function', ['Add', 't', 100], 't']));
      // `docs/SCOPING-MODEL.md`, "Callable resolution": the canonical form
      // of a raw call binds its name in the current scope.
      expect(s.subs({ x: 2 }, { canonical: false }).canonical.N().re).toBe(102);
      // The canonical result keeps the library `Sin`.
      expect(s.subs({ x: 2 }).N().re).toBeCloseTo(Math.sin(2), 12);
    } finally {
      ce.popScope();
    }
  });
});
