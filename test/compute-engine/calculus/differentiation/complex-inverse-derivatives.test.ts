import { ComputeEngine } from '../../../../src/compute-engine.js';

// Away from a cut the two directional differences give the same complex
// derivative. Dividing the vertical difference by i swaps its parts and
// negates the new imaginary part.
const heads = [
  'Arcsin', 'Arccos', 'Arctan', 'Arccot', 'Arcsec', 'Arccsc',
  'Arsinh', 'Arcosh', 'Artanh', 'Arcoth', 'Arsech', 'Arcsch',
];

describe('inverse functions off their branch cuts', () => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.declare('z', 'complex');
  const point = (re: number, im: number) => ce.number({ re, im });

  test.each(heads)('%s agrees with both directional derivatives', (head) => {
    const f = ce.expr([head, 'z']);
    const derivative = ce.expr(['D', f, 'z']).evaluate();
    const value = (x: number, y: number) => f.subs({ z: point(x, y) }).N();
    const h = 1e-5;
    for (const x of [-1.3, 0.4]) {
      for (const y of [-0.5, 1.2]) {
        const d = derivative.subs({ z: point(x, y) }).N();
        const left = value(x - h, y);
        const right = value(x + h, y);
        const below = value(x, y - h);
        const above = value(x, y + h);
        expect(d.re).toBeCloseTo((right.re - left.re) / (2 * h), 7);
        expect(d.im).toBeCloseTo((right.im - left.im) / (2 * h), 7);
        expect(d.re).toBeCloseTo((above.im - below.im) / (2 * h), 7);
        expect(d.im).toBeCloseTo((below.re - above.re) / (2 * h), 7);
      }
    }
  });
});

// The reciprocal is squared before taking a square root. Use a precision
// whose exponent range includes the intermediate 10^400.
test('reciprocal derivatives near zero at extended precision', () => {
  const ce = new ComputeEngine({ precision: 30 });
  for (const [head, re, im] of [
    ['Arcsec', 0, -1],
    ['Arccsc', 0, 1],
    ['Arcsch', -1, 0],
  ] as const) {
    const derivative = ce.expr(['D', [head, 'x'], 'x']).evaluate();
    const result = derivative.subs({ x: 1e-200 }).N();
    expect(result.re / 1e200).toBeCloseTo(re, 12);
    expect(result.im / 1e200).toBeCloseTo(im, 12);
  }
});
