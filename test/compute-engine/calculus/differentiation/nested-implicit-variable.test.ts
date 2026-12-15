import { ComputeEngine, isFunction } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return String(value);
}

describe('an implicit variable in a nested derivative', () => {
  test.each([
    ['g(2)', '36'],
    ['g(z)', '18z'],
    ['g(3) - g(2)', '18'],
  ])('a coefficient captured by a function, %s', (call, expected) => {
    expect(run(`let y = 3; let g = (t) => D(D(y * t^3), t); ${call}`)).toBe(
      expected
    );
  });

  test('a polynomial reuses the outer binding across coefficient changes', () => {
    const ce = new ComputeEngine();
    ce.assign('t', 17);
    ce.assign('y', 3);
    const d = ce.box(['D', ['D', ['Multiply', 'y', ['Power', 't', 3]]], 't']);
    const build = jest.spyOn(ce, 'function');
    try {
      expect(String(d.evaluate())).toBe('18t');
      ce.assign('y', 5);
      expect(String(d.evaluate())).toBe('30t');
      expect(build.mock.calls.some(([op]) => op === 'D')).toBe(false);
    } finally {
      build.mockRestore();
    }
  });

  test('the second derivative of an absolute value stays symbolic at zero', () => {
    expect(
      run('let y = 3; let g = (t) => D(D(y * Abs(t)), t); g(0)')
    ).toBe('3((t) => D(D(|t|, t), t))|_(0)');
  });

  test.each([
    ['negative', -2],
    ['fractional', 0.5],
    ['complex with integral real part', ['Complex', 2, 1]],
  ] as const)('a %s exponent needs a separate binding', (_, exponent) => {
    const ce = new ComputeEngine();
    ce.assign('y', 3);
    const d = ce.box([
      'D',
      ['D', ['Multiply', 'y', ['Power', 't', exponent]]],
      't',
    ]);
    const build = jest.spyOn(ce, 'function');
    try {
      expect(d.evaluate().isValid).toBe(true);
      expect(build.mock.calls.some(([op]) => op === 'D')).toBe(true);
    } finally {
      build.mockRestore();
    }
  });

  test('a same-named variable from another scope requires rebinding', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 3);
    const d = ce.box(['D', ['D', ['Multiply', 'y', ['Power', 't', 3]]], 't']);
    if (!isFunction(d, 'D')) throw new Error(String(d));
    // Supply a canonical operand from outside the derivative, as a rewrite
    // can do. Its t has the same spelling as the variable of d.
    const formula = ce.box(['Multiply', 'y', ['Power', 't', 3]]);
    const inner = ce._fn('D', [formula], { scope: d.op1.localScope });
    const outer = ce._fn('D', [inner, d.op2], { scope: d.localScope });
    const build = jest.spyOn(ce, 'function');
    try {
      expect(String(outer.evaluate())).toBe('18t');
      expect(build.mock.calls.some(([op]) => op === 'D')).toBe(true);
    } finally {
      build.mockRestore();
    }
  });

  test('a branch uses the coefficient when the branch is taken', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      'let y = 3; let g = (t) => if u > 0 { D(D(y * t^3), t) } else { 0 }; g(2)'
    );
    ce.assign('u', 1);
    expect(value.evaluate().re).toBe(36);
    expect(value.N().re).toBe(36);
  });

  test('the same expression follows assignments without changing its syntax', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['D', ['Multiply', 'y', ['Power', 't', 3]]], 't']);
    expect(d.evaluate().isSame(d)).toBe(true);
    ce.assign('y', 3);
    expect(String(d.evaluate())).toBe('18t');
    ce.assign('y', 5);
    expect(String(d.evaluate())).toBe('30t');
    ce.forget('y');
    expect(d.evaluate().isSame(d)).toBe(true);
  });

  test.each([true, false])(
    'a caller cannot change whether a coefficient is assigned (%s)',
    (assigned) => {
      const ce = new ComputeEngine();
      ce.declare('y', 'real');
      if (assigned) ce.assign('y', 3);
      const d = ce.box(['D', ['D', ['Multiply', 'y', ['Power', 't', 3]]], 't']);
      ce.pushScope();
      try {
        ce.declare('y', 'real');
        if (!assigned) ce.assign('y', 3);
        expect(String(d.evaluate())).toBe(assigned ? '18t' : String(d));
      } finally {
        ce.popScope();
      }
    }
  );

  test.each([
    ['let g = (t, s) => D(D(s*t^3), t); g(2, 3)', '36'],
    ['let y = 3; let z = 4; D(D(y*z*t^3), t)', '72t'],
    ['let y = 3; D(D(y*z*t^3), t)', 'D(D(y * z * t^3), t)'],
    ['let y = 3; D(D(y*z^3), t)', 'D(D(y * z^3), t)'],
    ['let y = 3; D(D(y*t^3), t, t)', 'D(D(y * t^3), t, t)'],
    ['let y = 3; D(y*t^3)', 'D(y * t^3)'],
    ['let y = 3; D(D(y*t^3, y), t)', '3t^2'],
    ['let x = 3; D(D(x*t^3), t)', '3t^2'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });
});
