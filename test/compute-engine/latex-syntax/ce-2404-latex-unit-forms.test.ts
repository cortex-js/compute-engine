import { ComputeEngine } from '../../../src/compute-engine';

//
// CE-2404. A unit written in the usual LaTeX forms after a number is a
// quantity: a product of units in one `\mathrm{...}` separated by a spacing
// command (`\mathrm{m\,s^{-2}}`), a run of `\mathrm{...}` units
// (`\mathrm{m}\,\mathrm{s}^{-2}`), and a fraction of units
// (`\frac{\mathrm N}{\mathrm m}`, where `\mathrm` applies to one letter).
//

const ce = new ComputeEngine();
const json = (latex: string): unknown => ce.parse(latex).json;

const MS2 = ['Divide', 'm', ['Power', 's', 2]];

describe('A UNIT IN A COMMON LATEX FORM AFTER A NUMBER', () => {
  test.each([
    // A product in one `\mathrm{...}`
    ['9.8\\,\\mathrm{m\\,s^{-2}}', ['Quantity', 9.8, MS2]],
    ['9.8\\,\\mathrm{m\\;s^{-2}}', ['Quantity', 9.8, MS2]],
    ['9.8\\,\\mathrm{m\\thinspace s^{-2}}', ['Quantity', 9.8, MS2]],
    [
      '2\\,\\mathrm{kg\\,m^{2}}',
      ['Quantity', 2, ['Multiply', 'kg', ['Power', 'm', 2]]],
    ],
    // The same in the unit argument of a siunitx command
    ['\\qty{9.8}{m\\,s^{-2}}', ['Quantity', 9.8, MS2]],
    // A spacing command next to an operator is not a product
    ['5\\,\\mathrm{m\\,/\\,s}', ['Quantity', 5, ['Divide', 'm', 's']]],
    // A run of units
    ['9.8\\,\\mathrm{m}\\,\\mathrm{s}^{-2}', ['Quantity', 9.8, MS2]],
    ['2\\,\\mathrm{N}\\,\\mathrm{m}', ['Quantity', 2, ['Multiply', 'N', 'm']]],
    [
      '2\\pi\\,\\mathrm{rad}\\,\\mathrm{s}^{-1}',
      ['Quantity', ['Multiply', 2, 'Pi'], ['Divide', 'rad', 's']],
    ],
    // A fraction of units
    [
      '15.9\\,\\frac{\\mathrm N}{\\mathrm m}',
      ['Quantity', 15.9, ['Divide', 'N', 'm']],
    ],
    [
      '15.9\\,\\frac{\\mathrm{N}}{\\mathrm{m}}',
      ['Quantity', 15.9, ['Divide', 'N', 'm']],
    ],
    ['3\\frac{\\text{m}}{\\text{s}}', ['Quantity', 3, ['Divide', 'm', 's']]],
    ['9.8\\,\\frac{\\mathrm{m}}{\\mathrm{s}^2}', ['Quantity', 9.8, MS2]],
    [
      '3\\,\\frac{\\mathrm{kg}\\,\\mathrm{m}}{\\mathrm{s}^2}',
      ['Quantity', 3, ['Divide', ['Multiply', 'kg', 'm'], ['Power', 's', 2]]],
    ],
  ])('%s is a quantity', (latex, expected) => {
    const expr = ce.parse(latex);
    expect(expr.json).toEqual(expected);
    expect(expr.isValid).toBe(true);
  });

  test('the controls are unchanged', () => {
    expect(json('15.9\\,\\mathrm{N/m}')).toEqual([
      'Quantity',
      15.9,
      ['Divide', 'N', 'm'],
    ]);
    expect(json('9.8\\,\\mathrm{m/s^2}')).toEqual(['Quantity', 9.8, MS2]);
    // A plain space in `\mathrm{...}` is not shown by TeX: `ms` is the
    // millisecond.
    expect(json('4\\,\\mathrm{ms}')).toEqual(['Quantity', 4, 'ms']);
  });

  test.each([
    // A fraction with an operand that is not a unit
    ['5\\,\\frac{\\mathrm{m}}{2}', ['Multiply', ['Rational', 5, 2], 'm']],
    // A factor that is not a constant
    ['x\\,\\mathrm{m}\\,\\mathrm{s}', ['Multiply', 'm', 's', 'x']],
    // No magnitude
    ['\\frac{\\mathrm{m}}{\\mathrm{s}}', ['Divide', 'm', 's']],
  ])('%s is not a quantity', (latex, expected) => {
    expect(json(latex)).toEqual(expected);
  });

  test('the quantity has the dimension of its unit', () => {
    const q = ce.parse('9.8\\,\\mathrm{m}\\,\\mathrm{s}^{-2}');
    const r = ce.expr(['UnitConvert', q.json, "'km/h^2'"]).evaluate();
    // 9.8 m/s² is 9.8 · 3600² / 1000 km/h²
    expect(r.operator).toBe('Quantity');
    expect(r.op1.re).toBeCloseTo(127008, 6);
    expect(r.op2.json).toEqual(['Divide', 'km', ['Power', 'h', 2]]);
  });
});
