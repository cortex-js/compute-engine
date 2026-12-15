import { ComputeEngine, isFunction } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';

function run(source: string) {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics).toEqual([]);
  return { ce, value };
}

describe('an integral in an undecided branch of a call', () => {
  test.each([
    ['t', 't^2, t', '2', '8/3'],
    ['t', 't^2, t', 'x', '1/3 * x^3'],
    ['t, s', 's * t^2, t', '2, 5', '40/3'],
    // The free t in the argument must stay free when the integrand and
    // the differential acquire a fresh name.
    ['t, s', 's * t^2, t', '2, t', '8/3 * t'],
    ['t', 'z^2, z', '2', '1/3 * z^3'],
    ['t', 't^2, (t, 0, 1)', '2', '1/3'],
    ['t', 'z^2, (z, 0, t)', '2', '8/3'],
    ['s', 's * t^2, (t, 0, 1)', 't', '1/3 * t'],
  ])('(%s) => integrate(%s) at %s', (params, integral, args, expected) => {
    const { ce, value } = run(
      `let g = (${params}) => if u > 0 { integrate(${integral}) } else { 0 }; g(${args})`
    );
    expect(value.operator).toBe('If');
    ce.assign('u', 1);
    expect(String(value.evaluate())).toBe(expected);
  });

  test('two calls retain independent points under numeric evaluation', () => {
    const { ce, value } = run(
      'let g = (t) => if u > 0 { integrate(t^2, t) } else { 0 }; [g(2), g(3)]'
    );
    ce.assign('u', 1);
    const result = value.N();
    if (!isFunction(result, 'List')) throw new Error(String(result));
    expect(result.ops[0].re).toBeCloseTo(8 / 3);
    expect(result.ops[1].re).toBeCloseTo(9);
  });

  test('an unresolved antiderivative keeps its point', () => {
    const { ce, value } = run(
      'let g = (t) => if u > 0 { integrate(h(t), t) } else { 0 }; g(2)'
    );
    ce.assign('u', 1);
    const expected = '((t) => int(h(t) dt))|_(2)';
    expect(String(value.evaluate())).toBe(expected);
    expect(String(value.N())).toBe(expected);
  });

  test('a nested function shadows the parameter', () => {
    const { ce, value } = run(
      'let g = (t) => if u > 0 { (t) => integrate(t^2, t) } else { 0 }; g(2)'
    );
    ce.assign('u', 1);
    expect(String(value.evaluate())).toBe('(t) => int(t^2 dt)');
  });
});
