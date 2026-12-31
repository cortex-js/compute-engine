import { ComputeEngine } from '../../../../src/compute-engine.js';

// The integrands use radians in every angular unit. Ordinary trigonometric
// functions use the selected unit, including when composed with an integral.
const units = {
  rad: 1,
  deg: Math.PI / 180,
  grad: Math.PI / 200,
  turn: 2 * Math.PI,
};

function slope(value: (x: number) => number, x: number): number {
  const h = 1e-5;
  return (value(x + h) - value(x - h)) / (2 * h);
}

for (const unit of ['rad', 'deg', 'grad', 'turn'] as const) {
  describe(`derivatives in ${unit}`, () => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.angularUnit = unit;

    for (const head of ['FresnelS', 'FresnelC', 'SinIntegral', 'CosIntegral']) {
      test(`${head} and its composition with sine agree with central differences`, () => {
        const integral = ce.expr([head, 'x']);
        for (const f of [integral, ce.expr(['Sin', integral])]) {
          const derivative = ce.expr(['D', f, 'x']).evaluate();
          const value = (x: number) => f.subs({ x }).N().re;
          for (const x of [0.7, 1.3]) {
            expect(derivative.subs({ x }).N().re).toBeCloseTo(slope(value, x), 7);
          }
        }
      });
    }

    const k = units[unit];
    const functions = {
      Sin: (x: number) => Math.sin(k * x),
      Cos: (x: number) => Math.cos(k * x),
      Arctan: (x: number) => Math.atan(x) / k,
      Tanh: Math.tanh,
      Square: (x: number) => x * x,
    };
    for (const [outer, f] of Object.entries(functions)) {
      for (const [inner, g] of Object.entries(functions)) {
        test(`${outer}(${inner}(x)) agrees with a central difference`, () => {
          const derivative = ce.expr(['D', [outer, [inner, 'x']], 'x']).evaluate();
          for (const x of [-0.7, 1.3]) {
            const expected = slope((t) => f(g(t)), x);
            const actual = derivative.subs({ x }).N();
            expect(actual.im).toBe(0);
            expect(Math.abs(actual.re - expected)).toBeLessThan(
              1e-6 * Math.max(1, Math.abs(expected))
            );
          }
        });
      }
    }
  });
}
