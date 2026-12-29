import { ComputeEngine, isFunction } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

function run(call: string) {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(
    ce,
    `let g = (t) => D(abs(sin(t) + i), t); ${call}`
  );
  expect(diagnostics).toEqual([]);
  return value;
}

describe('an unresolved derivative at the argument of a call', () => {
  const at = (point: string) => `((t) => D(|sin(t) + i|, t))|_(${point})`;
  test.each([
    ['2', at('2')],
    ['x', at('x')],
    ['1/3', at('1/3')],
    ['[2,3]', `[${at('2')},${at('3')}]`],
  ])('keeps the point %s', (arg, expected) => {
    const value = run(`g(${arg})`);
    expect(String(value)).toBe(expected);
    let result = value;
    for (let i = 0; i < 3; i++) {
      result = result.N().evaluate();
      expect(result.isSame(value)).toBe(true);
    }
  });

  test('different points do not cancel or compare equal', () => {
    const result = run('[g(2), g(3), g(2), g(3) - g(2), g(2) == g(3)]');
    if (!isFunction(result, 'List')) throw new Error(String(result));
    const [a, b, c, difference, equality] = result.ops;
    expect(a.isSame(b)).toBe(false);
    expect(a.isSame(c)).toBe(true);
    expect(difference.operator).toBe('Add');
    expect(equality.operator).toBe('Equal');
  });

  test('an identity argument needs no point', () => {
    expect(String(run('g(t)'))).toBe('D(|sin(t) + i|, t)');
  });

  test('explicit differentiation variables still give a number', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      'let y = 3; let f = (t) => D(D(y * t^3, t), t); f(3) - f(2)'
    );
    expect(String(value)).toBe('18');
  });
});
