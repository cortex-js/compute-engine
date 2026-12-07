import { ComputeEngine } from '../../../src/compute-engine';

// CE-2128: the evaluation of `Series` read each called function by its name
// in the current scope. A series boxed before a scope that declares another
// function of the same name was the series of the new function.

describe('CE-2128: a series keeps the binding of each call', () => {
  test('a user function boxed before a scope that declares another one', () => {
    const ce = new ComputeEngine();
    ce.declare('h', 'function');
    ce.assign('h', ce.expr(['Function', ['Power', 't', 2], 't']));
    const s = ce.expr(['Series', ['h', 'x'], 'x', 0, 3]);
    const nested = ce.expr(['Series', ['h', ['h', 'x']], 'x', 0, 5]);
    ce.pushScope();
    try {
      ce.declare('h', 'function');
      ce.assign('h', ce.expr(['Function', ['Multiply', 't', 100], 't']));
      // The series of `t ↦ t^2`. It was `100x + BigO(x^4)`.
      expect(s.evaluate().toString()).toBe('x^2 + BigO(x^4)');
      expect(nested.evaluate().toString()).toBe('x^4 + BigO(x^6)');
      // A call boxed in the scope calls the function of the scope.
      expect(
        ce
          .expr(['Series', ['h', 'x'], 'x', 0, 3])
          .evaluate()
          .toString()
      ).toBe('100x + BigO(x^4)');
    } finally {
      ce.popScope();
    }
  });

  test('a library function boxed before a user function of the same name', () => {
    const ce = new ComputeEngine();
    const s = ce.expr(['Series', ['Sin', 'x'], 'x', 0, 3]);
    const expected = s.evaluate().toString();
    ce.pushScope();
    try {
      ce.declare('Sin', 'function');
      ce.assign('Sin', ce.expr(['Function', ['Add', 't', 100], 't']));
      // The series of the library `Sin`. It was `100 + x + BigO(x^4)`.
      expect(s.evaluate().toString()).toBe(expected);
    } finally {
      ce.popScope();
    }
  });

  test('a call of a function whose scope was popped', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    ce.declare('h', 'function');
    ce.assign('h', ce.expr(['Function', ['Power', 't', 2], 't']));
    const s = ce.expr(['Series', ['Add', ['h', 2], 'x'], 'x', 0, 3]);
    const t = ce.expr(['Series', ['Add', ['h', 2], ['h', 'x']], 'x', 0, 3]);
    ce.popScope();
    // Each call of `h` is bound to the one definition of `h`.
    expect(s.evaluate().toString()).toBe('x + h(2)');
    expect(t.evaluate().toString()).toBe('h(2) + x^2 + BigO(x^4)');
  });

  test('calls of one name with two definitions leave the series unevaluated', () => {
    const ce = new ComputeEngine();
    ce.declare('h', 'function');
    ce.assign('h', ce.expr(['Function', ['Power', 't', 2], 't']));
    const outer = ce.expr(['h', 'x']);
    ce.pushScope();
    try {
      ce.declare('h', 'function');
      ce.assign('h', ce.expr(['Function', ['Multiply', 't', 100], 't']));
      const s = ce.function('Series', [
        ce.function('Add', [outer, ce.expr(['h', 'x'])]),
        ce.symbol('x'),
        ce.number(0),
        ce.number(3),
      ]);
      // No single binding of `h` gives `x^2 + 100x`. It was `200x + BigO(x^4)`.
      expect(s.evaluate().operator).toBe('Series');
    } finally {
      ce.popScope();
    }
  });
});
