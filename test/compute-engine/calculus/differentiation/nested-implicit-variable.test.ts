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

  test('a variable and a coefficient that have a value', () => {
    const ce = new ComputeEngine();
    ce.assign('t', 17);
    ce.assign('y', 3);
    const d = ce.box([
      'D',
      ['D', ['Multiply', 'y', ['Power', 't', 3]], 't'],
      't',
    ]);
    // The derivative `6t*y`, taken at the values.
    expect(String(d.evaluate())).toBe('306');
    ce.assign('y', 5);
    expect(String(d.evaluate())).toBe('510');
  });

  test('the second derivative of an absolute value is the formula 0', () => {
    const second = 'let y = 3; let g = (t) => D(D(y * Abs(t), t), t);';
    expect(run(`${second} g(2)`)).toBe('0');
    // As `D(Sign(t), t)` at 0.
    expect(run(`${second} g(0)`)).toBe('0');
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

  test('an inner derivative with two names is an error, whether or not one has a value', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['D', ['Multiply', 'y', ['Power', 't', 3]]], 't']);
    const isArityError = () =>
      expect(String(d.evaluate())).toContain('ErrorCode("callback-arity"');
    isArityError();
    ce.assign('y', 3);
    isArityError();
    ce.forget('y');
    isArityError();
  });

  test.each([
    'let y = 3; let z = 4; D(D(y*z*t^3), t)',
    'let y = 3; D(y*t^3)',
    'let y = 3; D(D(y*t^3), t, t)',
    'let x = 3; D(D(x*t^3), t)',
  ])('names are counted whether or not they have a value: %s', (source) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((x) => x.code)).toContain('callback-arity');
    expect(String(value)).toContain('ErrorCode("callback-arity"');
  });

  test.each([
    // The inner derivative is a function, and the outer one names a variable.
    [
      'let g = (t, s) => D(D(evaluate(s)*t^3), t); g(2, 3)',
      'Error("unexpected-argument", "the operand is a function: write its value, as in `f(t)`, and name `t`")',
    ],
    ['let g = (t, s) => D(D(evaluate(s)*t^3))(t); g(2, 3)', '36'],
    ['let y = 3; D(D(y*t^3, y), t)', '3t^2'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });
});
