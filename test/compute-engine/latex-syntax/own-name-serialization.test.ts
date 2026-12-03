import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();

// [head, wrapper, lowercase alias that must keep parsing]
const cases: [string, string, string][] = [
  ['Triangle', 'operatorname', 'triangle'],
  ['Rgb', 'operatorname', 'rgb'],
  ['Hsl', 'operatorname', 'hsl'],
  ['Hsv', 'operatorname', 'hsv'],
  ['Oklab', 'operatorname', 'oklab'],
  ['Oklch', 'operatorname', 'oklch'],
  ['AsRgb', 'operatorname', 'asRgb'],
  ['AsHsl', 'operatorname', 'asHsl'],
  ['AsHsv', 'operatorname', 'asHsv'],
  ['AsOklab', 'operatorname', 'asOklab'],
  ['AsOklch', 'operatorname', 'asOklch'],
  ['ColorDelta', 'operatorname', 'colorDelta'],
  ['Apply', 'operatorname', 'apply'],
  ['Distance', 'operatorname', 'distance'],
  ['Chop', 'mathrm', 'chop'],
];

describe('A head serializes under its own name', () => {
  for (const [head, wrapper, alias] of cases) {
    const own = `\\${wrapper}{${head}}(1)`;

    test(`${head}(1) serializes as ${own}`, () => {
      expect(ce.box([head, 1], { form: 'raw' }).latex).toBe(own);
    });

    test(`${own} parses to ${head}`, () => {
      expect(ce.parse(own, { form: 'raw' }).json).toEqual([head, 1]);
    });

    test(`\\${wrapper}{${alias}}(1) still parses to ${head}`, () => {
      expect(ce.parse(`\\${wrapper}{${alias}}(1)`, { form: 'raw' }).json).toEqual(
        [head, 1]
      );
    });
  }

  test('Apply with a subscripted head keeps its form', () => {
    const latex = '\\operatorname{Apply}(f_{(k)}, x, y)';
    const expr = ce.box(['Apply', ['Subscript', 'f', 'k'], 'x', 'y'], {
      form: 'raw',
    });
    expect(expr.latex).toContain('\\operatorname{Apply}');
    expect(ce.parse(latex, { form: 'raw' }).operator).toBe('Apply');
  });
});
