import { ComputeEngine } from '../../../src/compute-engine';

// CE-1936: in a scope where a user function named `Exp` or `Negate` shadows
// the library operator, a call of the user function is a value: `pow()` does
// not apply the rules `exp(a)^b → e^(a·b)` and `(−a)^n → ±a^n` to it.

type Expr = ReturnType<ComputeEngine['symbol']>;

const valueAt = (e: Expr, at: Record<string, number>) => e.subs(at).N().re;

describe('CE-1936: a power of a call of a user Exp or Negate', () => {
  test('a user Exp', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    try {
      ce.declare('Exp', 'function');
      ce.assign('Exp', ce.expr(['Function', ['Add', 'a', 100], 'a']));
      // `Exp(x)` is the user function: `x + 100`.
      const u = ce.expr(['Exp', 'x']);
      expect(valueAt(u, { x: 1 })).toBe(101);
      expect(valueAt(u.pow(2), { x: 1 })).toBe(101 ** 2);
      expect(valueAt(u.pow(3), { x: 1 })).toBe(101 ** 3);
      expect(valueAt(u.mul(u), { x: 1 })).toBe(101 ** 2);
    } finally {
      ce.popScope();
    }
  });

  test('a user Negate', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    try {
      ce.declare('Negate', 'function');
      ce.assign('Negate', ce.expr(['Function', ['Add', 'a', 100], 'a']));
      // `Negate(x)` is the user function: `x + 100`.
      const v = ce.expr(['Negate', 'x']);
      expect(valueAt(v, { x: 1 })).toBe(101);
      expect(valueAt(v.pow(2), { x: 1 })).toBe(101 ** 2);
      expect(valueAt(v.pow(3), { x: 1 })).toBe(101 ** 3);
    } finally {
      ce.popScope();
    }
  });

  test('without a user function, the library rules apply', () => {
    const ce = new ComputeEngine();
    expect(ce.expr(['Exp', 'x']).pow(2).json).toEqual([
      'Power',
      'ExponentialE',
      ['Multiply', 2, 'x'],
    ]);
    expect(ce.expr(['Negate', 'x']).pow(2).json).toEqual(['Power', 'x', 2]);
    expect(ce.expr(['Negate', 'x']).pow(3).json).toEqual([
      'Negate',
      ['Power', 'x', 3],
    ]);
  });
});
