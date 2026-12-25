import { ComputeEngine } from '../../../src/compute-engine';

// Quantity arithmetic follows the exactness contract: `evaluate()` keeps an
// exact magnitude (an integer, a rational, a radical, an exact constant such
// as `π`) exact, and `.N()` gives the float, at the working precision (21
// digits by default). A float operand makes the result a float, also when its
// value is an integer.

const ce = new ComputeEngine();

function evaluate(json: any): string {
  return ce.box(json).evaluate().toString();
}

function numeric(json: any): string {
  return ce.box(json).N().toString();
}

describe('QUANTITY ARITHMETIC KEEPS AN EXACT MAGNITUDE EXACT', () => {
  test('multiplication by an exact constant or radical', () => {
    expect(evaluate(['Multiply', ['Quantity', 3, 'm'], 'Pi'])).toBe(
      'quantity(3pi, m)'
    );
    expect(evaluate(['Multiply', ['Quantity', 3, 'm'], ['Sqrt', 2]])).toBe(
      'quantity(3sqrt(2), m)'
    );
    expect(numeric(['Multiply', ['Quantity', 3, 'm'], 'Pi'])).toBe(
      '9.42477796076937971539 m'
    );
    expect(numeric(['Multiply', ['Quantity', 3, 'm'], ['Sqrt', 2]])).toBe(
      '4.24264068711928514641 m'
    );
  });

  test('multiplication of two quantities', () => {
    expect(
      evaluate(['Multiply', ['Quantity', 3, 'N'], ['Quantity', 'Pi', 'm']])
    ).toBe('quantity(3pi, N⋅m)');
    expect(
      numeric(['Multiply', ['Quantity', 3, 'N'], ['Quantity', 'Pi', 'm']])
    ).toBe('9.42477796076937971539 N⋅m');
  });

  test('an integer power gives an exact rational', () => {
    expect(evaluate(['Power', ['Quantity', 3, 'm'], -1])).toBe(
      'quantity(1/3, m^-1)'
    );
    expect(evaluate(['Power', ['Quantity', 3, 'm'], -2])).toBe(
      'quantity(1/9, m^-2)'
    );
    expect(evaluate(['Power', ['Quantity', ['Sqrt', 2], 'm'], 2])).toBe(
      '2 m^2'
    );
    expect(numeric(['Power', ['Quantity', 3, 'm'], -1])).toBe(
      '0.333333333333333333333 m^-1'
    );
  });

  test('division', () => {
    expect(evaluate(['Divide', ['Quantity', 1, 'm'], 3])).toBe(
      'quantity(1/3, m)'
    );
    expect(evaluate(['Divide', 1, ['Quantity', 3, 's']])).toBe(
      'quantity(1/3, s^-1)'
    );
    expect(
      evaluate(['Divide', ['Quantity', 1, 'm'], ['Quantity', 3, 's']])
    ).toBe('quantity(1/3, m/s)');
    expect(
      evaluate(['Divide', ['Quantity', 1, 'm'], ['Quantity', 3, 'cm']])
    ).toBe('100/3');
    expect(numeric(['Divide', 1, ['Quantity', 3, 's']])).toBe(
      '0.333333333333333333333 s^-1'
    );
  });

  test('addition', () => {
    expect(
      evaluate(['Add', ['Quantity', 'Pi', 'm'], ['Quantity', 1, 'm']])
    ).toBe('quantity(1 + pi, m)');
    expect(
      evaluate([
        'Add',
        ['Quantity', ['Rational', 1, 3], 'm'],
        ['Quantity', 1, 'm'],
      ])
    ).toBe('quantity(4/3, m)');
    expect(
      numeric(['Add', ['Quantity', 'Pi', 'm'], ['Quantity', 1, 'm']])
    ).toBe('4.14159265358979323846 m');
  });

  test('negation', () => {
    expect(evaluate(['Negate', ['Quantity', 'Pi', 'm']])).toBe(
      'quantity(-pi, m)'
    );
    expect(numeric(['Negate', ['Quantity', 'Pi', 'm']])).toBe(
      '-3.14159265358979323846 m'
    );
  });

  test('a complex factor keeps its imaginary part', () => {
    // The machine-number arithmetic read `.re` of `i`, which is 0.
    expect(evaluate(['Multiply', ['Quantity', 3, 'm'], 'ImaginaryUnit'])).toBe(
      'quantity(3i, m)'
    );
  });

  test('the parse route', () => {
    expect(ce.parse('3\\,\\mathrm{m}\\cdot\\pi').evaluate().toString()).toBe(
      'quantity(3pi, m)'
    );
    expect(ce.parse('(3\\,\\mathrm{m})^{-1}').evaluate().toString()).toBe(
      'quantity(1/3, m^-1)'
    );
    expect(ce.parse('(3\\,\\mathrm{m})^{-1}').N().toString()).toBe(
      '0.333333333333333333333 m^-1'
    );
  });

  test('a free symbol stays symbolic', () => {
    expect(evaluate(['Multiply', ['Quantity', 3, 'm'], 'x'])).toBe(
      'quantity(3x, m)'
    );
  });
});

describe('UNIT CONVERSION OF AN EXACT MAGNITUDE', () => {
  test('a conversion by an integer factor stays exact', () => {
    expect(evaluate(['UnitConvert', ['Quantity', 'Pi', 'm'], 'cm'])).toBe(
      'quantity(100pi, cm)'
    );
    expect(
      evaluate(['UnitConvert', ['Quantity', ['Rational', 1, 3], 'm'], 'cm'])
    ).toBe('quantity(100/3, cm)');
    expect(
      evaluate(['UnitSimplify', ['Quantity', 'Pi', ['Multiply', 'kN', 'm']]])
    ).toBe('quantity(1000pi, J)');
  });

  // CE-3866
  test('a conversion to a unit that is a whole multiple stays exact', () => {
    const minutes = (x: any) => ['Quantity', x, 'min'];
    const hour = ['Quantity', 1, 'h'];
    expect(evaluate(['UnitConvert', minutes(185), 'h'])).toBe(
      'quantity(37/12, h)'
    );
    expect(evaluate(['UnitConvert', minutes('Pi'), 'h'])).toBe(
      'quantity(1/60 * pi, h)'
    );
    expect(evaluate(['UnitConvert', ['Quantity', 1, 'ft'], 'mi'])).toBe(
      'quantity(1/5280, mi)'
    );
    expect(evaluate(['Add', ['Quantity', 2, 'h'], minutes(5)])).toBe(
      'quantity(25/12, h)'
    );
    expect(evaluate(['Divide', minutes(165), hour])).toBe('11/4');
    // The units of a product cancel: `km·min/h`
    expect(
      evaluate(['Multiply', ['Quantity', 3, ['Divide', 'km', 'h']], minutes(5)])
    ).toBe('quantity(1/4, km)');
    // The compound unit of a product is dimensionless
    expect(
      evaluate([
        'Multiply',
        ['Quantity', 2, 'J'],
        ['Quantity', 1, ['Power', 'kWh', -1]],
      ])
    ).toBe('1/1800000');
    expect(
      evaluate(['UnitSimplify', ['Quantity', 5, ['Divide', 'J', 'min']]])
    ).toBe('quantity(1/12, W)');
    // `.N()` and a float magnitude give a float of the working precision
    expect(numeric(['UnitConvert', minutes(185), 'h'])).toBe(
      '3.08333333333333333333 h'
    );
    expect(
      numeric(['UnitSimplify', ['Quantity', 5, ['Divide', 'J', 'min']]])
    ).toBe('0.0833333333333333333333 W');
    expect(evaluate(['Divide', minutes({ num: '165.0' }), hour])).toBe('2.75');
    const ratio = ce.box(['Divide', minutes({ num: '180.0' }), hour] as any);
    expect((ratio.evaluate() as any).isExact).toBe(false);
  });

  // CE-3920
  test('a conversion whose factor holds a power of π stays exact', () => {
    const convert = (mag: any, from: any, to: any) =>
      evaluate(['UnitConvert', ['Quantity', mag, from], to]);
    expect(convert(180, 'deg', 'rad')).toBe('quantity(pi, rad)');
    expect(convert(1, 'deg', 'rad')).toBe('quantity(1/180 * pi, rad)');
    expect(convert(['Divide', 'Pi', 4], 'rad', 'deg')).toBe('45 deg');
    expect(convert(1, 'rad', 'deg')).toBe('quantity(180 / pi, deg)');
    expect(convert('Pi', 'rad', 'grad')).toBe('200 grad');
    expect(convert('Pi', 'rad', 'turn')).toBe('quantity(1/2, turn)');
    expect(convert(['Multiply', 100, 'Pi'], 'mrad', 'deg')).toBe('18 deg');
    expect(convert('x', 'deg', 'rad')).toBe('quantity(1/180 * pi * x, rad)');
    expect(convert(90, ['Divide', 'deg', 's'], ['Divide', 'rad', 's'])).toBe(
      'quantity(1/2 * pi, rad/s)'
    );
    // (π/180)²·180
    expect(convert(180, ['Power', 'deg', 2], ['Power', 'rad', 2])).toBe(
      'quantity(1/180 * pi^2, rad^2)'
    );

    const deg = (x: any) => ['Quantity', x, 'deg'];
    const rad = (x: any) => ['Quantity', x, 'rad'];
    expect(evaluate(['Add', rad('Pi'), deg(90)])).toBe(
      'quantity(3/2 * pi, rad)'
    );
    expect(evaluate(['Subtract', deg(30), rad(['Divide', 'Pi', 6])])).toBe(
      '0 rad'
    );
    expect(evaluate(['Divide', rad('Pi'), deg(1)])).toBe('180');
    expect(evaluate(['Multiply', rad(1), deg(180)])).toBe('pi');
    expect(evaluate(['Sin', ['UnitConvert', deg(30), 'rad']])).toBe('1/2');

    expect(numeric(['UnitConvert', deg(180), 'rad'])).toBe(
      '3.14159265358979323846 rad'
    );
    expect(numeric(['UnitConvert', rad(1), 'deg'])).toBe(
      '57.2957795130823208768 deg'
    );
  });

  test('a float or a measured angle is converted to a decimal number', () => {
    expect(
      evaluate(['UnitConvert', ['Quantity', { num: '0.5' }, 'rad'], 'deg'])
    ).toBe('28.6478897565411604384 deg');
    expect(
      evaluate([
        'Divide',
        ['Quantity', { num: '2.5' }, 'deg'],
        ['Quantity', 1, 'rad'],
      ])
    ).toMatch(/^0\.0436332312998582/);
    // The factor is 9/(50π): the π does not stay in the sum
    expect(
      evaluate([
        'Add',
        ['Quantity', { num: '0.5' }, 'mrad'],
        ['Quantity', 1, 'deg'],
      ])
    ).toBe('1.02864788975654116044 deg');
    const measured = ['Quantity', ['Measurement', 30, 1], 'deg'];
    expect(evaluate(['UnitConvert', measured, 'rad'])).toBe(
      '(0.524 ± 0.017) rad'
    );
    // Only the error, or only the nominal value, is an integer
    expect(
      evaluate([
        'UnitConvert',
        ['Quantity', ['Measurement', { num: '30.5' }, 1], 'deg'],
        'rad',
      ])
    ).toBe('(0.532 ± 0.017) rad');
    expect(
      evaluate([
        'UnitConvert',
        ['Quantity', ['Measurement', 1, { num: '0.1' }], 'rad'],
        'deg',
      ])
    ).toBe('(57.3 ± 5.7) deg');
    expect(evaluate(['Add', measured, ['Quantity', 1, 'rad']])).toBe(
      '(1.524 ± 0.017) rad'
    );
    // The exact term is the one that is converted
    const measuredRad = ['Quantity', ['Measurement', 30, 1], 'rad'];
    expect(evaluate(['Add', measuredRad, ['Quantity', 90, 'deg']])).toBe(
      '(31.6 ± 1.0) rad'
    );
    // A float inside a magnitude that is not a number literal: the factor is
    // a decimal number. `evaluate()` keeps the π of the magnitude `0.5/π`.
    const half = { num: '0.5' };
    expect(
      evaluate([
        'UnitConvert',
        ['Quantity', ['Divide', half, 'Pi'], 'rad'],
        'deg',
      ])
    ).toBe('quantity(28.6478897565411604384 / pi, deg)');
    expect(
      evaluate([
        'UnitConvert',
        ['Quantity', ['Multiply', half, 'x'], 'rad'],
        'deg',
      ])
    ).toBe('quantity(28.6478897565411604384 * x, deg)');
  });

  test('another ratio is the float of the exact value', () => {
    // The product by the rounded factor gave 0.029999999999999994
    const ratio = ce
      .box(['Divide', ['Quantity', 3, 'mL'], ['Quantity', 1, 'dL']])
      .evaluate();
    expect(ratio.toString()).toBe('0.03');
    expect((ratio as any).isExact).toBe(false);
    expect(
      evaluate(['Divide', ['Quantity', 127, 'cm'], ['Quantity', 5, 'in']])
    ).toBe('10');
    // A magnitude that is not a number literal
    expect(
      evaluate(['Divide', ['Quantity', 'x', 'mL'], ['Quantity', 1, 'dL']])
    ).toBe('0.01 * x');
    expect(
      numeric(['Divide', ['Quantity', 'Pi', 'mL'], ['Quantity', 1, 'dL']])
    ).toBe('0.0314159265358979323846');
  });

  test('a conversion by a float factor or with an offset gives a float', () => {
    expect(evaluate(['UnitConvert', ['Quantity', 'Pi', 'cm'], 'm'])).toBe(
      '0.0314159265358979323846 m'
    );
    expect(
      evaluate([
        'UnitConvert',
        ['Quantity', ['Rational', 1, 3], ['Divide', 'm', 's']],
        ['Divide', 'km', 'h'],
      ])
    ).toBe('1.2 km/h');
    // A sum with a temperature that has an offset is a sum in kelvin, with
    // the exact offset of the unit, so it stays exact: 5883/20 is 294.15.
    expect(
      evaluate(['Add', ['Quantity', 20, 'degC'], ['Quantity', 1, 'K']])
    ).toBe('quantity(5883/20, K)');
  });
});

describe('AN INEXACT CONVERSION OF AN EXACT MAGNITUDE GIVES A FLOAT', () => {
  // The conversion factor `0.01` or the temperature offset is a float, so the
  // result is a float, also when its value is an integer (`100 · 0.01` is
  // `1` in machine numbers).
  test.each([
    [['UnitConvert', ['Quantity', 100, 'cm'], 'm'], 1],
    [['UnitConvert', ['Quantity', 150, 'cm'], 'm'], 1.5],
    [['UnitConvert', ['Quantity', 0, 'degC'], 'degF'], 32],
    [['UnitConvert', ['Quantity', 100, 'degC'], 'degF'], 212],
    [['Add', ['Quantity', 1, 'm'], ['Quantity', 100, 'cm']], 2],
    [['Add', ['Quantity', 100, 'cm'], ['Quantity', 0, 'm']], 1],
  ])('%j', (json, value) => {
    const r = ce.box(json).evaluate();
    expect(r.operator).toBe('Quantity');
    const mag = r.ops![0];
    expect(mag.isNumberLiteral).toBe(true);
    expect((mag as any).isExact).toBe(false);
    expect(mag.re).toBeCloseTo(value, 10);
  });
});

describe('AN INFINITE MAGNITUDE HAS NO ERROR TERM', () => {
  // The error terms of the Measurement arithmetic multiply the square of the
  // magnitude by the square of a zero error: for an infinite magnitude that
  // product is `NaN`.
  test.each([
    [
      ['Multiply', 2, ['Quantity', 'PositiveInfinity', 'm']],
      'quantity(+oo, m)',
    ],
    [['Divide', ['Quantity', 'PositiveInfinity', 'm'], 2], 'quantity(+oo, m)'],
    [
      ['UnitConvert', ['Quantity', 'PositiveInfinity', 'm'], 'cm'],
      'quantity(+oo, cm)',
    ],
    [
      [
        'UnitSimplify',
        ['Quantity', 'PositiveInfinity', ['Multiply', 'kN', 'm']],
      ],
      'quantity(+oo, J)',
    ],
  ])('%j', (json, expected) => {
    const r = ce.box(json).evaluate();
    expect(r.toString()).toBe(expected);
    expect(r.ops![0].operator).not.toBe('Measurement');
  });

  test('a Measurement operand still propagates its error', () => {
    expect(
      evaluate(['Multiply', 2, ['Quantity', ['Measurement', 2, 0.1], 'm']])
    ).toBe('(4.00 ± 0.20) m');
    expect(
      evaluate(['Multiply', ['Measurement', 2, 0.1], ['Quantity', 3, 'm']])
    ).toBe('(6.00 ± 0.30) m');
    expect(
      evaluate(['Divide', ['Quantity', ['Measurement', 4, 0.2], 'm'], 2])
    ).toBe('(2.00 ± 0.10) m');
    expect(
      evaluate([
        'UnitConvert',
        ['Quantity', ['Measurement', 2, 0.1], 'm'],
        'cm',
      ])
    ).toBe('(200 ± 10) cm');
  });
});

describe('A FLOAT OPERAND OF QUANTITY ARITHMETIC GIVES A FLOAT', () => {
  test.each([
    [['Multiply', ['Quantity', 1.5, 'm'], 2]],
    [['Add', ['Quantity', 1.5, 'm'], ['Quantity', 1.5, 'm']]],
    [['Divide', ['Quantity', { num: '6.0' }, 'm'], 2]],
    [['Power', ['Quantity', 2, 'm'], { num: '2.0' }]],
    [['Negate', ['Quantity', { num: '3.0' }, 'm']]],
  ])('%j', (json) => {
    const r = ce.box(json).evaluate();
    expect(r.operator).toBe('Quantity');
    const mag = r.ops![0];
    expect(mag.isNumberLiteral).toBe(true);
    expect((mag as any).isExact).toBe(false);
  });
});

describe('SERIALIZATION OF A SUM MAGNITUDE', () => {
  test('the sum is written with \\qty, and the LaTeX round-trips', () => {
    const q = ce.box(['Quantity', ['Add', 1, 'Pi'], 'm']);
    expect(q.toString()).toBe('quantity(1 + pi, m)');
    expect(q.latex).toBe('\\qty[parse-numbers=false]{1+\\pi}{m}');
    expect(ce.parse(q.latex).json).toEqual(['Quantity', ['Add', 1, 'Pi'], 'm']);
  });

  test('the parenthesized form still parses as a quantity', () => {
    expect(ce.parse('\\left(1+\\pi\\right)\\,\\mathrm{m}').json).toEqual([
      'Quantity',
      ['Add', 1, 'Pi'],
      'm',
    ]);
  });
});

// Under `.N()`, quantity arithmetic computes at the working precision, as
// the arithmetic of numbers does: the magnitude is not rounded to a machine
// number.
describe('QUANTITY ARITHMETIC UNDER N() KEEPS THE WORKING PRECISION', () => {
  test('a constant times a quantity', () => {
    expect(numeric(['Multiply', 'Pi', ['Quantity', 1, 'rad']])).toBe(
      '3.14159265358979323846 rad'
    );
    expect(numeric(['Multiply', 'Pi', ['Quantity', 1, 'rad']])).toBe(
      numeric(['Quantity', 'Pi', 'rad'])
    );
  });

  test('a sum of quantities', () => {
    const sum = ce
      .box([
        'Add',
        ['Quantity', 'Pi', 'rad'],
        ['Quantity', ['Power', 10, -30], 'rad'],
      ])
      .N();
    expect(sum.operator).toBe('Quantity');
    expect(sum.toString()).toBe('3.14159265358979323846 rad');
    // The magnitude is a big decimal, not a machine number
    expect(typeof sum.op1.json).toBe('object');
  });

  test('float magnitudes', () => {
    expect(
      numeric(['Add', ['Quantity', 0.1, 'm'], ['Quantity', 0.2, 'm']])
    ).toBe('0.3 m');
    expect(
      numeric(['Multiply', ['Quantity', 1.5, 'm'], ['Quantity', 2, 's']])
    ).toBe('3 m⋅s');
  });

  test('a float magnitude converted to another unit', () => {
    // The machine factor `0.01` of `cm → m` gave `1.113000000000000001 m`
    expect(
      numeric(['Add', ['Quantity', 1.1, 'm'], ['Quantity', 1.3, 'cm']])
    ).toBe('1.113 m');
    expect(
      numeric(['Add', ['Quantity', 1.5, 'deg'], ['Quantity', 0.5, 'rad']])
    ).toBe('0.526179938779914943654 rad');
  });

  test('at machine precision, the machine numbers are used', () => {
    const machine = new ComputeEngine();
    machine.precision = 'machine';
    expect(
      machine
        .box(['Multiply', 'Pi', ['Quantity', 1, 'rad']])
        .N()
        .toString()
    ).toBe('3.141592653589793 rad');
  });
});
