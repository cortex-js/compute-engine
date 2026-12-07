import { ComputeEngine } from '../../../../../src/compute-engine';
import { loadIntegrationRules } from '../../../../../src/compute-engine/rubi/loader';

// The cofunction shift of the Rubi driver (`unifyInertTrig` and the rewrites
// of `rubi-utils.ts` it calls) works on the inert trigonometric form, which is
// not canonical. It summed and multiplied the terms of that form with `.add()`
// and `.mul()`, which require canonical operands: an integrand with `sin(0x)`
// or `tan(0x)` printed `Assertion failed`, and `1/(-3 sin(0x) - 3)` stayed
// unevaluated. The rewrites now build their sums and products with
// `ce.function`.

const ce = new ComputeEngine();
loadIntegrationRules(ce);

const sin0 = ['Sin', ['Multiply', 0, 'x']];
const tan0 = ['Tan', ['Multiply', 0, 'x']];

describe('CE-2004: Rubi cofunction shift on a non-canonical inert form', () => {
  let assertSpy: jest.SpyInstance;
  beforeEach(() => {
    assertSpy = jest.spyOn(console, 'assert');
  });
  afterEach(() => assertSpy.mockRestore());

  const failedAsserts = () =>
    assertSpy.mock.calls.filter(([cond]) => !cond).length;

  test.each([
    [
      '1/(-3 sin(0x) - 3)',
      ['Divide', 1, ['Subtract', ['Multiply', -3, sin0], 3]],
      '-1/3 * x',
    ],
    [
      '(1/2 sin(0x))^0 (-1/2 sin(0x) - 1/2)^3',
      [
        'Multiply',
        ['Power', ['Multiply', ['Rational', 1, 2], sin0], 0],
        [
          'Power',
          [
            'Subtract',
            ['Multiply', ['Rational', -1, 2], sin0],
            ['Rational', 1, 2],
          ],
          3,
        ],
      ],
      '-1/8 * x',
    ],
    [
      '(-3 tan(0x)^2 + 0 tan(0x)) (0 tan(0x) + 1/2)^0',
      [
        'Multiply',
        ['Add', ['Multiply', -3, ['Power', tan0, 2]], ['Multiply', 0, tan0]],
        ['Power', ['Add', ['Multiply', 0, tan0], ['Rational', 1, 2]], 0],
      ],
      '0',
    ],
  ] as const)('∫ %s dx', (_label, integrand, expected) => {
    const r = ce.expr(['Integrate', integrand as any, 'x']).evaluate();
    expect(failedAsserts()).toBe(0);
    expect(r.toString()).toBe(expected);
  });

  // The cosine shifts keep their values on canonical integrands.
  test.each([
    ['Cos', 'x'],
    ['Multiply', ['Sin', 'x'], ['Add', 1, ['Cos', 'x']]],
    ['Power', ['Add', 2, ['Cos', 'x']], -1],
  ] as const)('d/dx ∫ %j dx is the integrand', (...integrand) => {
    const f = ce.expr(integrand as any);
    const F = ce.expr(['Integrate', f.json, 'x']).evaluate();
    expect(failedAsserts()).toBe(0);
    expect(F.operator).not.toBe('Integrate');
    const d = ce.expr(['Subtract', ['D', F.json, 'x'], f.json]);
    for (const x of [0.3, 1.1, 2.5])
      expect(Math.abs(d.subs({ x }).N().re)).toBeLessThan(1e-9);
  });
});
