import { ComputeEngine } from '../../../../src/compute-engine.js';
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
    expect(run(`let y = 3; let g = (t) => D(D(y * t^3, t), t); ${call}`)).toBe(
      expected
    );
  });

  test('an explicit inner variable leaves the coefficient symbolic', () => {
    const ce = new ComputeEngine();
    ce.assign('t', 17);
    ce.assign('y', 3);
    const d = ce.box(['D', ['D', ['Multiply', 'y', ['Power', 't', 3]], 't'], 't']);
    expect(String(d.evaluate())).toBe('6t * y');
    ce.assign('y', 5);
    expect(String(d.evaluate())).toBe('6t * y');
  });

  test('the second derivative of an absolute value stays symbolic at zero', () => {
    expect(
      run('let y = 3; let g = (t) => D(D(y * Abs(t), t), t); g(0)')
    ).toBe('y * ((t) => D(D(|t|, t), t))|_(0)');
  });

  test('a branch uses the coefficient when the branch is taken', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      'let y = 3; let g = (t) => if u > 0 { D(D(y * t^3, t), t) } else { 0 }; g(2)'
    );
    ce.assign('u', 1);
    expect(value.evaluate().re).toBe(36);
    expect(value.N().re).toBe(36);
  });

  test('the same expression remains ambiguous across assignments', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['D', ['Multiply', 'y', ['Power', 't', 3]]], 't']);
    expect(d.evaluate().isSame(d)).toBe(true);
    ce.assign('y', 3);
    expect(d.evaluate().isSame(d)).toBe(true);
    ce.assign('y', 5);
    expect(d.evaluate().isSame(d)).toBe(true);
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
        expect(String(d.evaluate())).toBe(String(d));
      } finally {
        ce.popScope();
      }
    }
  );

  test.each([
    ['let g = (t, s) => D(D(evaluate(s)*t^3), t); g(2, 3)', '36'],
    ['let y = 3; let z = 4; D(D(y*z*t^3), t)', 'D(D(y * z * t^3), t)'],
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
