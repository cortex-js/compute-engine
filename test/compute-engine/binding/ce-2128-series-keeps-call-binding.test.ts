import { ComputeEngine } from '../../../src/compute-engine';

// CE-2128: a series evaluates its formula, and each call in it runs the function that it
// was boxed with. The evaluation of `Series` read each called function by its name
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
      expect(s.evaluate().toString()).toBe('x^2');
      expect(nested.evaluate().toString()).toBe('x^4');
      // A call boxed in the scope calls the function of the scope.
      expect(
        ce
          .expr(['Series', ['h', 'x'], 'x', 0, 3])
          .evaluate()
          .toString()
      ).toBe('100x');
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
    expect(s.evaluate().toString()).toBe('x + 4');
    expect(t.evaluate().toString()).toBe('x^2 + 4');
  });

  test('calls of one name with two definitions', () => {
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
      expect(s.evaluate().toString()).toBe('x^2 + 100x');
    } finally {
      ce.popScope();
    }
  });
});
