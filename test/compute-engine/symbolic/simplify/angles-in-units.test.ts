import { ComputeEngine } from '../../../../src/compute-engine.js';

const units = {
  rad: 1,
  deg: Math.PI / 180,
  grad: Math.PI / 200,
  turn: 2 * Math.PI,
};

for (const unit of ['rad', 'deg', 'grad', 'turn'] as const) {
  describe(`trigonometric simplification in ${unit}`, () => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.angularUnit = unit;
    ce.declare('n', 'integer');
    const scale = units[unit];

    test('a sign inferred from an interval uses the current half turn', () => {
      const engine = new ComputeEngine({ precision: 'machine' });
      engine.angularUnit = unit;
      const half = Math.PI / scale;
      engine.assume(engine.expr(['Greater', 't', half * 0.2]));
      engine.assume(engine.expr(['Less', 't', half * 0.8]));
      const sine = engine.expr(['Sin', 't']);
      expect(engine.expr(['Abs', sine]).simplify().isSame(sine)).toBe(true);
      for (const k of [-2, -1, 0, 1, 2]) {
        const shifted = engine.expr(['Sin', ['Add', 't', k * half]]);
        const reduced = engine.expr(['Abs', shifted]).simplify();
        for (const part of [0.25, 0.5, 0.7])
          expect(reduced.subs({ t: part * half }).N().re).toBeCloseTo(
            Math.sin(part * Math.PI), 10
          );
      }
    });

    test('Fu cosine product uses the selected unit', () => {
      const expr = ce.parse('\\cos(\\pi/9)\\cos(2\\pi/9)\\cos(4\\pi/9)');
      const expected = [1, 2, 4].reduce(
        (p, n) => p * Math.cos(scale * n * Math.PI / 9),
        1
      );
      expect(expr.simplify({ strategy: 'fu' }).N().re).toBeCloseTo(expected, 10);
    });

    test('Fu tangent sum uses the selected unit', () => {
      const expr = ce.parse(
        '\\tan(7\\pi/18)+\\tan(5\\pi/18)-\\sqrt{3}\\tan(5\\pi/18)\\tan(7\\pi/18)'
      );
      const a = Math.tan(scale * 7 * Math.PI / 18);
      const b = Math.tan(scale * 5 * Math.PI / 18);
      const expected = a + b - Math.sqrt(3) * a * b;
      expect(expr.simplify({ strategy: 'fu' }).N().re).toBeCloseTo(expected, 10);
    });

    const functions = {
      Sin: Math.sin,
      Cos: Math.cos,
      Tan: Math.tan,
      Sec: (x: number) => 1 / Math.cos(x),
      Csc: (x: number) => 1 / Math.sin(x),
      Cot: (x: number) => 1 / Math.tan(x),
    };

    for (const [op, fn] of Object.entries(functions)) {
      test(`${op} interprets π and its multiples in the selected unit`, () => {
        const x = 0.37;
        for (const k of [1, 0.5, 2, -3]) {
          const angle = ce.expr(['Add', 'x', ['Multiply', k, 'Pi']]);
          const result = ce.expr([op, angle]).simplify().subs({ x }).N();
          expect(result.re).toBeCloseTo(fn(scale * (k * Math.PI + x)), 8);
        }
        const angle = ce.expr(['Multiply', 'Pi', 'n']);
        const value = ce.expr([op, angle]).simplify().subs({ n: 2 }).N();
        if (unit !== 'rad' || !['Csc', 'Cot'].includes(op))
          expect(value.re).toBeCloseTo(fn(scale * 2 * Math.PI), 8);
      });
    }

    for (const [op, circular, hyperbolic] of [
      ['Sin', Math.sin, Math.sinh],
      ['Cos', Math.cos, Math.cosh],
      ['Tan', Math.tan, Math.tanh],
    ] as const) {
      test(`${op} and ${op}h with imaginary arguments`, () => {
        const arg = ce.expr(['Multiply', 'ImaginaryUnit', 'x']);
        const x = 0.37;
        const a = ce.expr([op, arg]).simplify().subs({ x }).N();
        const b = ce.expr([op + 'h', arg]).simplify().subs({ x }).N();
        expect(op === 'Cos' ? a.re : a.im).toBeCloseTo(hyperbolic(scale * x), 10);
        expect(op === 'Cos' ? b.re : b.im).toBeCloseTo(circular(x), 10);
      });
    }
  });
}
