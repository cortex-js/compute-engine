import { ComputeEngine } from '../../../src/compute-engine';
import { engine } from '../../utils';
import {
  getUnitDimension,
  areCompatibleUnits,
  getUnitScale,
  getExpressionDimension,
  getExpressionScale,
  parseUnitDSL,
  convertCompoundUnit,
  convertUnit,
  exactUnitConversion,
  dimensionsEqual,
  isDimensionless,
} from '../../../src/compute-engine/library/unit-data';
import { boxedToUnitExpression } from '../../../src/compute-engine/library/units';
import type { MathJsonExpression } from '../../../src/math-json/types';

describe('UNITS LIBRARY', () => {
  test('Quantity operator is defined in the engine', () => {
    const def = engine.lookupDefinition('Quantity');
    expect(def).toBeDefined();
  });

  test('QuantityMagnitude operator is defined in the engine', () => {
    const def = engine.lookupDefinition('QuantityMagnitude');
    expect(def).toBeDefined();
  });

  test('QuantityUnit operator is defined in the engine', () => {
    const def = engine.lookupDefinition('QuantityUnit');
    expect(def).toBeDefined();
  });

  test('Quantity expression is valid', () => {
    const expr = engine.expr(['Quantity', 5, 'm']);
    expect(expr.isValid).toBe(true);
    expect(expr.operator).toBe('Quantity');
  });

  test('QuantityMagnitude expression is valid', () => {
    const expr = engine.expr(['QuantityMagnitude', ['Quantity', 5, 'm']]);
    expect(expr.isValid).toBe(true);
  });

  test('QuantityUnit expression is valid', () => {
    const expr = engine.expr(['QuantityUnit', ['Quantity', 5, 'm']]);
    expect(expr.isValid).toBe(true);
  });

  test('QuantityMagnitude evaluates to the numeric part', () => {
    const expr = engine.expr(['QuantityMagnitude', ['Quantity', 5, 'm']]);
    const result = expr.evaluate();
    expect(result.re).toBe(5);
  });

  test('QuantityUnit evaluates to the unit part', () => {
    const expr = engine.expr(['QuantityUnit', ['Quantity', 5, 'm']]);
    const result = expr.evaluate();
    expect(result.symbol).toBe('m');
  });
});

describe('UNIT REGISTRY', () => {
  test('Base SI unit dimension - meter', () => {
    expect(getUnitDimension('m')).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
  test('Base SI unit dimension - kilogram', () => {
    expect(getUnitDimension('kg')).toEqual([0, 1, 0, 0, 0, 0, 0, 0, 0]);
  });
  test('Base SI unit dimension - second', () => {
    expect(getUnitDimension('s')).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0]);
  });
  test('Named derived unit - newton', () => {
    expect(getUnitDimension('N')).toEqual([1, 1, -2, 0, 0, 0, 0, 0, 0]);
  });
  test('Named derived unit - joule', () => {
    expect(getUnitDimension('J')).toEqual([2, 1, -2, 0, 0, 0, 0, 0, 0]);
  });
  test('Named derived unit - hertz', () => {
    expect(getUnitDimension('Hz')).toEqual([0, 0, -1, 0, 0, 0, 0, 0, 0]);
  });
  test('Prefixed unit - kilometer', () => {
    expect(getUnitDimension('km')).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
  test('Prefixed unit scale - kilometer', () => {
    expect(getUnitScale('km')).toBe(1000);
  });
  test('Prefixed unit scale - milligram', () => {
    expect(getUnitScale('mg')).toBe(1e-6);
  });
  test('Prefixed unit scale - centimeter', () => {
    expect(getUnitScale('cm')).toBe(0.01);
  });
  test('Prefixed unit - microsecond', () => {
    expect(getUnitDimension('µs')).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(getUnitScale('µs')).toBe(1e-6);
  });
  test('Compatible units - m and km', () => {
    expect(areCompatibleUnits('m', 'km')).toBe(true);
  });
  test('Incompatible units - m and s', () => {
    expect(areCompatibleUnits('m', 's')).toBe(false);
  });
  test('Compatible units - N and kg', () => {
    expect(areCompatibleUnits('N', 'kg')).toBe(false);
  });
  test('Non-SI unit - liter', () => {
    expect(getUnitDimension('L')).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(getUnitScale('L')).toBe(0.001);
  });
  test('Non-SI unit - minute', () => {
    expect(getUnitDimension('min')).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(getUnitScale('min')).toBe(60);
  });
  test('Non-SI unit - electronvolt', () => {
    expect(getUnitDimension('eV')).toEqual([2, 1, -2, 0, 0, 0, 0, 0, 0]);
  });
  test('Unknown unit returns null', () => {
    expect(getUnitDimension('xyz')).toBeNull();
  });
  test('Logarithmic unit - dB', () => {
    expect(getUnitDimension('dB')).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
  test('Angle unit - degree', () => {
    expect(getUnitDimension('deg')).toEqual([0, 0, 0, 0, 0, 0, 0, 0, 0]);
  });
});

describe('QUANTITY ARITHMETIC', () => {
  test('Scalar multiplication', () => {
    const expr = engine.expr(['Multiply', 2, ['Quantity', 5, 'kg']]).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(10);
    expect(expr.op2.symbol).toBe('kg');
  });

  test('Addition - same unit', () => {
    const expr = engine
      .expr(['Add', ['Quantity', 3, 'm'], ['Quantity', 7, 'm']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(10);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Addition - compatible units, largest-scale-unit wins', () => {
    // m (scale=1) > cm (scale=0.01), so result is in meters
    const expr = engine
      .expr(['Add', ['Quantity', 12, 'cm'], ['Quantity', 1, 'm']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(1.12);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Addition - compatible units, reversed order same result', () => {
    // Regardless of operand order, largest-scale-unit (m) wins
    const expr = engine
      .expr(['Add', ['Quantity', 1, 'm'], ['Quantity', 12, 'cm']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(1.12);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Multiplication of quantities', () => {
    const expr = engine
      .expr(['Multiply', ['Quantity', 5, 'm'], ['Quantity', 3, 's']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(15);
  });

  test('Division of quantities', () => {
    const expr = engine
      .expr(['Divide', ['Quantity', 100, 'm'], ['Quantity', 10, 's']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(10);
  });

  test('Power of quantity', () => {
    const expr = engine.expr(['Power', ['Quantity', 3, 'm'], 2]).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(9);
  });
});

describe('compound unit cancellation', () => {
  test('LaTeX repro: 18 in / (12 in/ft) → 1.5 ft (exact)', () => {
    const expr = engine
      .parse('18 \\text{ in} / (12 \\text{ in/ft})')
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    // in/in cancels exactly — magnitude is exactly 1.5, no 0.0254 round-trip
    expect(expr.op1.re).toBe(1.5);
    expect(expr.op2.symbol).toBe('ft');
  });

  test('LaTeX repro survives .N()', () => {
    const expr = engine.parse('18 \\text{ in} / (12 \\text{ in/ft})').N();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(1.5);
    expect(expr.op2.symbol).toBe('ft');
  });

  test('direct form: 18 in / (12 in/ft) → 1.5 ft (exact)', () => {
    const expr = engine
      .expr([
        'Divide',
        ['Quantity', 18, 'in'],
        ['Quantity', 12, ['Divide', 'in', 'ft']],
      ])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(1.5);
    expect(expr.op2.symbol).toBe('ft');
  });

  test('mixed-dimension cancellation: (10 m · 1 s) / (5 in) → s', () => {
    const expr = engine
      .expr([
        'Divide',
        ['Multiply', ['Quantity', 10, 'm'], ['Quantity', 1, 's']],
        ['Quantity', 5, 'in'],
      ])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    // 2 m·s / in → (2 / 0.0254) s
    expect(expr.op1.re).toBeCloseTo(2 / 0.0254);
    expect(expr.op1.re).toBeCloseTo(78.74015748031496);
    expect(expr.op2.symbol).toBe('s');
  });

  test('same-sign compound units are preserved (in·ft area survives)', () => {
    const expr = engine
      .expr(['Multiply', ['Quantity', 2, 'in'], ['Quantity', 3, 'ft']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(6);
    // in·ft must NOT collapse — both exponents are positive. The factors are
    // in the canonical order of a product.
    expect(boxedToUnitExpression(expr.op2)).toEqual(['Multiply', 'ft', 'in']);
  });

  test('a compound unit is not renamed (N·m stays N·m, not J)', () => {
    const expr = engine
      .expr(['Multiply', ['Quantity', 2, 'N'], ['Quantity', 3, 'm']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(6);
    expect(expr.op2.json).toEqual(['Multiply', 'N', 'm']);
  });

  test('same-dimension division still yields a scalar (18 in / 3 ft)', () => {
    const expr = engine
      .expr(['Divide', ['Quantity', 18, 'in'], ['Quantity', 3, 'ft']])
      .evaluate();
    // 18 in = 0.4572 m, 3 ft = 0.9144 m → 0.5 (existing same-dimension path)
    expect(expr.operator).not.toBe('Quantity');
    expect(expr.re).toBeCloseTo(0.5);
  });

  test('scalar / Quantity keeps negative Power unit form (6 / (2 in))', () => {
    const expr = engine.expr(['Divide', 6, ['Quantity', 2, 'in']]).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(3);
    expect(boxedToUnitExpression(expr.op2)).toEqual(['Power', 'in', -1]);
  });

  test('Measurement magnitude flows through cancellation', () => {
    const expr = engine
      .function('Divide', [
        engine.function('Multiply', [
          engine.function('Quantity', [
            engine.function('Measurement', [10, 0.1]),
            engine.symbol('m'),
          ]),
          engine.function('Quantity', [engine.number(1), engine.symbol('s')]),
        ]),
        engine.function('Quantity', [engine.number(5), engine.symbol('in')]),
      ])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op2.symbol).toBe('s');
    // nominal magnitude is (2 / 0.0254) s, error propagated
    expect(expr.op1.operator).toBe('Measurement');
    // Measurement nominal lives in op1.op1
    expect(expr.N().op1.op1.re).toBeCloseTo(78.74015748031496);
  });
});

describe('UnitConvert with the target omitted', () => {
  const ce = new ComputeEngine();

  test.each([
    ['in', 'cm'],
    ['ft', 'm'],
    ['yd', 'm'],
    ['mi', 'km'],
    ['nmi', 'km'],
    ['oz', 'g'],
    ['lb', 'kg'],
    ['gal', 'L'],
    ['galImp', 'L'],
    ['qt', 'L'],
    ['pt', 'mL'],
    ['cup', 'mL'],
    ['flOzUS', 'mL'],
    ['tbsp', 'mL'],
    ['tsp', 'mL'],
    ['acre', 'ha'],
    ['lbf', 'N'],
    ['kgf', 'N'],
    ['psi', 'kPa'],
    ['mmHg', 'kPa'],
    ['atm', 'kPa'],
    ['hp', 'kW'],
    ['cal', 'J'],
    ['kcal', 'kJ'],
    ['degF', 'degC'],
    ['kn', 'km/h'],
    ['mi/h', 'km/h'],
    ['ft/s', 'm/s'],
    ['lb/ft^2', 'kg/m^2'],
  ])('%s defaults to %s', async (source, target) => {
    const q = ce.box(['Quantity', 2, { str: source }]);
    const call = ce.box(['UnitConvert', q]);
    const expected = ce.box(['UnitConvert', q, { str: target }]).evaluate();
    expect(expected.operator).toBe('Quantity');
    expect(call.evaluate().json).toEqual(expected.json);
    expect((await call.evaluateAsync()).json).toEqual(expected.json);
    expect(ce.parse(call.latex).evaluate().json).toEqual(expected.json);
  });

  test('the magnitude does not select the target', () => {
    for (const mag of [
      0,
      0.1,
      -500,
      'x',
      'PositiveInfinity',
      ['Measurement', 5, 0.1],
    ]) {
      const q = ce.box(['Quantity', mag, 'mi']);
      const result = ce.box(['UnitConvert', q]).evaluate();
      expect(result.op2.symbol).toBe('km');
      expect(result.json).toEqual(
        ce.box(['UnitConvert', q, 'km']).evaluate().json
      );
    }
  });

  test('an unchanged unit preserves the exact value until approximation', () => {
    const call = ce.box(['UnitConvert', ['Quantity', 'Pi', 'm']]);
    expect(call.evaluate().json).toEqual(['Quantity', 'Pi', 'm']);
    expect(call.N().op1.re).toBeCloseTo(Math.PI, 14);
  });

  test.each(['USD', 'cent', 'widget', 'degF/h', 'kn/s', 'ft/yd'])(
    '%s needs an explicit target',
    (unit) => {
      expect(
        ce.box(['UnitConvert', ['Quantity', 1, { str: unit }]]).evaluate().json
      ).toEqual(['Error', "'missing'", "'unit'"]);
    }
  );

  test('only one or two arguments are accepted', () => {
    expect(ce.box(['UnitConvert']).isValid).toBe(false);
    expect(
      ce.box(['UnitConvert', ['Quantity', 1, 'mi'], 'm', 'ft']).isValid
    ).toBe(false);
  });
});

describe('UNIT CONVERT', () => {
  test('UnitConvert operator is defined', () => {
    const def = engine.lookupDefinition('UnitConvert');
    expect(def).toBeDefined();
  });

  test('Convert m to km', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 1500, 'm'], 'km'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(1.5);
    expect(expr.op2.symbol).toBe('km');
  });

  test('Convert km to m', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 2.5, 'km'], 'm'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(2500);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Convert min to s', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 5, 'min'], 's'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(300);
    expect(expr.op2.symbol).toBe('s');
  });
});

// CE-2692: common units of pressure, energy, power, area, volume, speed,
// time and length, with the value of each in coherent SI.
describe('COMMON NON-SI UNITS', () => {
  const convert = (mag: number, from: string, to: string) =>
    engine
      .box(['UnitConvert', ['Quantity', mag, { str: from }], { str: to }])
      .evaluate();

  test.each([
    [1, 'psi', 'Pa', 6894.757293168362],
    [1, 'mmHg', 'Pa', 133.322387415],
    [1, 'kcal', 'J', 4184],
    [1, 'hp', 'W', 745.6998715822702],
    [1, 'acre', 'm^2', 4046.8564224],
    [1, 'tsp', 'mL', 4.92892159375],
    [1, 'tbsp', 'mL', 14.78676478125],
    [1, 'nmi', 'm', 1852],
    [1, 'kn', 'm/s', 1852 / 3600],
    [1, 'yr', 's', 31557600],
    [1, 'ly', 'm', 9460730472580800],
    [30, 'psi', 'kPa', 206.84271879505084],
    [2, 'tbsp', 'mL', 29.5735295625],
    [1, 'kcal', 'cal', 1000],
    [1, 'kn', 'km/h', 1.852],
    [1, 'yr', 'd', 365.25],
  ])('%p %s is %p %s', (mag, from, to, expected) => {
    const r = convert(mag, from, to);
    expect(r.operator).toBe('Quantity');
    expect(r.op1.re).toBe(expected);
  });

  test('a unit written in LaTeX', () => {
    expect(engine.parse('30\\,\\mathrm{psi}').json).toEqual([
      'Quantity',
      30,
      'psi',
    ]);
    expect(engine.parse('5\\,\\mathrm{kn}').json).toEqual([
      'Quantity',
      5,
      'kn',
    ]);
    // The Greek letter is not the unit.
    expect(engine.parse('30\\psi').json).toEqual(['Multiply', 30, 'psi']);
  });

  test('the exact comparison reads the exact scale', () => {
    const eq = (latex: string) => engine.parse(latex).evaluate().symbol;
    expect(
      eq(
        '1\\,\\mathrm{psi} = \\frac{44482216152605}{6451600000}\\,\\mathrm{Pa}'
      )
    ).toBe('True');
    expect(eq('1\\,\\mathrm{kn} = \\frac{1852}{3600}\\,\\mathrm{m/s}')).toBe(
      'True'
    );
    // 1 hp is 745.69987158227022 W; the machine number of its scale is
    // 745.6998715822702. It is the result of `1 hp |> W`, so it is equal to
    // 1 hp (CE-4479). The exact number with these digits is not.
    expect(eq('1\\,\\mathrm{hp} = 745.69987158227022\\,\\mathrm{W}')).toBe(
      'True'
    );
    expect(eq('1\\,\\mathrm{hp} = 745.6998715822702\\,\\mathrm{W}')).toBe(
      'True'
    );
    expect(eq('1\\,\\mathrm{hp} = 745.6998715822703\\,\\mathrm{W}')).toBe(
      'False'
    );
    expect(
      eq(
        '1\\,\\mathrm{hp} = \\frac{7456998715822702}{10000000000000}\\,\\mathrm{W}'
      )
    ).toBe('False');
  });
});

// The scales of most units are exact decimal numbers (`in` is 0.0254 m, `ft`
// is 0.3048 m). A conversion between two such units uses the exact factor
// and rounds once: the machine scales give 12·0.0254/0.3048 =
// 0.9999999999999998.
describe('A CONVERSION BETWEEN UNITS WITH EXACT SCALES ROUNDS ONCE', () => {
  const convert = (q: MathJsonExpression, unit: MathJsonExpression) =>
    engine.box(['UnitConvert', q, unit]).evaluate();

  test.each([
    [12, 'in', 'ft', 1],
    [3, 'ft', 'yd', 1],
    [36, 'in', 'yd', 1],
    [5280, 'ft', 'mi', 1],
    [3, 'mi', 'km', 4.828032],
    [1, 'cm', 'm', 0.01],
    [0.1, 'in', 'ft', 0.1 / 12],
    [1, 'Wh', 'J', 3600],
    [3600, 'J', 'Wh', 1],
    [1, 'kWh', 'Wh', 1000],
    [1, 'MWh', 'kWh', 1000],
    [1, 'GWh', 'MWh', 1000],
    [1, 'mWh', 'J', 3.6],
    [1, 'Ah', 'C', 3600],
    [1, 'mAh', 'C', 3.6],
    [18, 'C', 'mAh', 5],
    [1, 'Ah', 'mAh', 1000],
    [1, 'kgf', 'N', 9.80665],
    [9.80665, 'N', 'kgf', 1],
    [1, 'lbf', 'N', 4.4482216152605],
    [4.4482216152605, 'N', 'lbf', 1],
    [1, 'lbf', 'kgf', 0.45359237],
    [1, 'flOzUS', 'mL', 29.5735295625],
    [1, 'gal', 'flOzUS', 128],
    [128, 'flOzUS', 'gal', 1],
    [1, 'galImp', 'L', 4.54609],
    [454609, 'mL', 'galImp', 100],
  ])('%p %s is %p %s', (mag, from, to, expected) => {
    const r = convert(['Quantity', mag, from], to);
    expect(r.operator).toBe('Quantity');
    expect(r.op1.re).toBe(expected);
    expect(r.op2.symbol).toBe(to);
  });

  test('a compound unit: 1 m/s is 3.6 km/h', () => {
    const r = convert(
      ['Quantity', 1, ['Divide', 'm', 's']],
      ['Divide', 'km', 'h']
    );
    expect(r.op1.re).toBe(3.6);
  });

  test('a negative power: 1 in^-1 is 12 ft^-1', () => {
    const r = convert(
      ['Quantity', 1, ['Power', 'in', -1]],
      ['Power', 'ft', -1]
    );
    expect(r.op1.re).toBe(12);
  });

  test('the sum of two lengths in in and ft', () => {
    const r = engine
      .box(['Add', ['Quantity', 1, 'ft'], ['Quantity', 12, 'in']])
      .evaluate();
    expect(r.op1.re).toBe(2);
    expect(r.op2.symbol).toBe('ft');
  });

  test('convertUnit() and convertCompoundUnit() give the same value', () => {
    expect(convertUnit(12, 'in', 'ft')).toBe(1);
    expect(convertCompoundUnit(12, 'in', 'ft')).toBe(1);
    expect(
      convertCompoundUnit(1, ['Divide', 'm', 's'], ['Divide', 'km', 'h'])
    ).toBe(3.6);
  });

  test('an integer factor keeps an exact magnitude exact', () => {
    // The machine scales gave ft → in a factor of 12.000000000000002.
    expect(convert(['Quantity', 1, 'ft'], 'in').json).toEqual([
      'Quantity',
      12,
      'in',
    ]);
    expect(convert(['Quantity', 'Pi', 'ft'], 'in').json).toEqual([
      'Quantity',
      ['Multiply', 12, 'Pi'],
      'in',
    ]);
  });

  test('a linear conversion keeps the sign of a zero', () => {
    expect(Object.is(convertUnit(-0, 'in', 'ft'), -0)).toBe(true);
  });

  test('a product that overflows takes the quotient first', () => {
    // 1e308·1143 overflows; the value is 9.144e307 m.
    expect(convertUnit(1e308, 'yd', 'm')).toBe(1e308 * 0.9144);
    expect(convertUnit(Infinity, 'yd', 'm')).toBe(Infinity);
  });

  test('a unit whose scale is not exact uses its machine scale', () => {
    // The scale of `deg` is π/180; the denominator of `eV → J` is 10^28, not
    // a safe integer.
    expect(convertUnit(180, 'deg', 'rad')).toBe(Math.PI);
    expect(convertUnit(1, 'eV', 'J')).toBe(1.602176634e-19);
  });
});

describe('A COMPLEX MAGNITUDE KEEPS ITS IMAGINARY PART', () => {
  const ev = (x: MathJsonExpression) => engine.expr(x).evaluate().toString();
  const z: MathJsonExpression = ['Complex', 1, 1];

  test('a conversion by a float factor', () => {
    // The result has the digits of the working precision, except for `Np` to
    // `dB`, whose factor has no exact value
    expect(ev(['UnitConvert', ['Quantity', z, 'm'], 'in'])).toMatch(
      /^quantity\(\(39\.3700787401574803149606\d+ \+ 39\.3700787401574803149606\d+i\), inch\)$/
    );
    expect(
      ev(['UnitConvert', ['Quantity', ['Complex', 1.5, 1], 'm'], 'in'])
    ).toMatch(
      /^quantity\(\(59\.0551181102362204724409\d+ \+ 39\.3700787401574803149606\d+i\), inch\)$/
    );
    expect(ev(['UnitConvert', ['Quantity', z, 'Np'], 'dB'])).toBe(
      'quantity((8.685889638065037 + 8.685889638065037i), dB)'
    );
  });

  test('a conversion with an offset', () => {
    expect(ev(['UnitConvert', ['Quantity', z, 'degC'], 'degF'])).toBe(
      'quantity((33.8 + 1.8i), degF)'
    );
  });

  test('a conversion of a compound unit', () => {
    expect(
      ev([
        'UnitConvert',
        ['Quantity', z, ['Divide', 'm', 's']],
        ['Divide', 'km', 'h'],
      ])
    ).toBe('quantity((3.6 + 3.6i), km/h)');
  });

  test('UnitSimplify by a float scale', () => {
    expect(
      ev([
        'UnitSimplify',
        ['Quantity', z, ['Multiply', 'g', 'm', ['Power', 's', -2]]],
      ])
    ).toBe('quantity((0.001 + 0.001i), N)');
  });

  test('a sum that converts the complex operand', () => {
    expect(ev(['Add', ['Quantity', z, 'in'], ['Quantity', 1.5, 'm']])).toBe(
      'quantity((1.5254 + 0.0254i), m)'
    );
    expect(
      ev([
        'Add',
        ['Quantity', 1, ['Divide', 'm', 's']],
        ['Quantity', z, ['Divide', 'km', 'h']],
      ])
    ).toMatch(/^quantity\(\(1\.27{20,}8 \+ 0\.27{20,}8i\), m\/s\)$/);
  });
});

describe('COMPOUND UNITS', () => {
  test('Dimension of m/s', () => {
    expect(getExpressionDimension(['Divide', 'm', 's'])).toEqual([
      1, 0, -1, 0, 0, 0, 0, 0, 0,
    ]);
  });

  test('Dimension of m/s^2', () => {
    expect(getExpressionDimension(['Divide', 'm', ['Power', 's', 2]])).toEqual([
      1, 0, -2, 0, 0, 0, 0, 0, 0,
    ]);
  });

  test('Dimension of kg*m*s^-2 (newton)', () => {
    expect(
      getExpressionDimension(['Multiply', 'kg', 'm', ['Power', 's', -2]])
    ).toEqual([1, 1, -2, 0, 0, 0, 0, 0, 0]);
  });

  test('Scale of km/h', () => {
    const scale = getExpressionScale(['Divide', 'km', 'h']);
    expect(scale).toBeCloseTo(1000 / 3600);
  });

  test('Compound unit Quantity is valid', () => {
    const expr = engine.expr(['Quantity', 10, ['Divide', 'm', 's']]);
    expect(expr.isValid).toBe(true);
  });

  test('Compound unit Quantity with Power', () => {
    const expr = engine.expr([
      'Quantity',
      1,
      ['Multiply', 'kg', 'm', ['Power', 's', -2]],
    ]);
    expect(expr.isValid).toBe(true);
  });
});

describe('DSL STRING PARSING', () => {
  test('Simple unit stays as string', () => {
    expect(parseUnitDSL('m')).toBe('m');
  });

  test('Prefixed unit stays as string', () => {
    expect(parseUnitDSL('km')).toBe('km');
  });

  test('Division: m/s', () => {
    const result = parseUnitDSL('m/s');
    expect(result).toEqual(['Divide', 'm', 's']);
  });

  test('Division with power: m/s^2', () => {
    const result = parseUnitDSL('m/s^2');
    expect(result).toEqual(['Divide', 'm', ['Power', 's', 2]]);
  });

  test('Multiplication with division: kg*m/s^2', () => {
    const result = parseUnitDSL('kg*m/s^2');
    expect(result).toEqual([
      'Divide',
      ['Multiply', 'kg', 'm'],
      ['Power', 's', 2],
    ]);
  });

  test('DSL in Quantity canonical form', () => {
    const expr = engine.expr(['Quantity', 9.8, 'm/s^2']);
    expect(expr.isValid).toBe(true);
    expect(expr.op2.operator).toBe('Divide');
  });

  test('DSL: kg*m/s^2', () => {
    const expr = engine.expr(['Quantity', 1, 'kg*m/s^2']);
    expect(expr.isValid).toBe(true);
  });

  test('string unit "km/h" canonicalizes identically to the symbolic form', () => {
    const strForm = engine.box(['Quantity', 30, { str: 'km/h' }]);
    const symForm = engine.box(['Quantity', 30, ['Divide', 'km', 'h']]);
    expect(strForm.json).toEqual(symForm.json);
  });

  test('simple string unit "km" becomes a symbol, not a string literal', () => {
    const strForm = engine.box(['Quantity', 30, { str: 'km' }]);
    const symForm = engine.box(['Quantity', 30, 'km']);
    expect(strForm.json).toEqual(symForm.json);
    expect(strForm.op2.symbol).toBe('km');
  });

  test('malformed unit string produces a clear error, not a partial node', () => {
    const bad = engine.box(['Quantity', 1, { str: 'kg/(' }]);
    expect(bad.isValid).toBe(false);
    expect(bad.op2.operator).toBe('Error');
  });
});

describe('COMPOUND UNIT CONVERT', () => {
  test('Convert km/h to m/s', () => {
    const expr = engine
      .expr([
        'UnitConvert',
        ['Quantity', 36, ['Divide', 'km', 'h']],
        ['Divide', 'm', 's'],
      ])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(10);
  });

  test('UnitConvert works on a string-unit Quantity', () => {
    const expr = engine
      .box([
        'UnitConvert',
        ['Quantity', 36, { str: 'km/h' }],
        ['Divide', 'm', 's'],
      ])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(10);
  });
});

// A unit whose name is also a function name (`min`, `lb`) is written as a
// string. Each unit operand reads a string as `Quantity` does.
describe('STRING UNIT OPERANDS', () => {
  test('UnitConvert to a string unit', () => {
    expect(
      engine
        .box(['UnitConvert', ['Quantity', 2, 'h'], { str: 'min' }])
        .evaluate().json
    ).toEqual(['Quantity', 120, 'min']);
    expect(
      engine
        .box(['UnitConvert', ['Quantity', 1, { str: 'lb' }], { str: 'kg' }])
        .evaluate().json
    ).toEqual(['Quantity', 0.45359237, 'kg']);
  });

  test('UnitConvert to a compound string unit gives the unit of the symbolic form', () => {
    const strForm = engine.box([
      'UnitConvert',
      ['Quantity', 36, 'km'],
      { str: 'km/h' },
    ]);
    const symForm = engine.box([
      'UnitConvert',
      ['Quantity', 36, 'km'],
      ['Divide', 'km', 'h'],
    ]);
    expect(strForm.json).toEqual(symForm.json);
    const r = engine
      .box(['UnitConvert', ['Quantity', 36, { str: 'km/h' }], { str: 'm/s' }])
      .evaluate();
    expect(r.op1.re).toBeCloseTo(10);
    expect(r.op2.json).toEqual(['Divide', 'm', 's']);
  });

  test('UnitConvert to a malformed string unit is invalid', () => {
    const bad = engine.box([
      'UnitConvert',
      ['Quantity', 1, 'm'],
      { str: 'kg/(' },
    ]);
    expect(bad.isValid).toBe(false);
    expect(bad.op2.operator).toBe('Error');
  });

  test('IsCompatibleUnit with string units', () => {
    expect(
      engine.box(['IsCompatibleUnit', { str: 'min' }, { str: 'h' }]).evaluate()
        .symbol
    ).toBe('True');
    expect(
      engine.box(['IsCompatibleUnit', { str: 'lb' }, 'm']).evaluate().symbol
    ).toBe('False');
  });

  test('UnitDimension of a string unit', () => {
    expect(
      engine.box(['UnitDimension', { str: 'km/h' }]).evaluate().json
    ).toEqual(['List', 1, 0, -1, 0, 0, 0, 0, 0, 0]);
    expect(engine.box(['UnitDimension', { str: 'N' }]).evaluate().json).toEqual(
      ['List', 1, 1, -2, 0, 0, 0, 0, 0, 0]
    );
  });
});

describe('LATEX PARSING', () => {
  test('Number with \\mathrm unit', () => {
    const expr = engine.parse('12\\,\\mathrm{cm}');
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(12);
  });

  test('Number with \\text unit', () => {
    const expr = engine.parse('3\\,\\text{kg}');
    expect(expr.operator).toBe('Quantity');
  });

  test('Compound unit in \\mathrm', () => {
    const expr = engine.parse('9.8\\,\\mathrm{m/s^2}');
    expect(expr.operator).toBe('Quantity');
  });

  test('No space between number and unit', () => {
    const expr = engine.parse('12\\mathrm{cm}');
    expect(expr.operator).toBe('Quantity');
  });

  test('Thin space \\, between number and unit', () => {
    const expr = engine.parse('5\\,\\mathrm{m}');
    expect(expr.operator).toBe('Quantity');
  });

  test('Medium space \\; between number and unit', () => {
    const expr = engine.parse('5\\;\\mathrm{m/s}');
    expect(expr.operator).toBe('Quantity');
  });

  // Regression: \mathrm{e} → ExponentialE must NOT be broken by unit parsing.
  // The 4-token trigger `\mathrm{e}` (ExponentialE) takes priority over
  // the 1-token `\mathrm` expression entry (unit parser).
  test('\\mathrm{e} alone is ExponentialE', () => {
    const expr = engine.parse('\\mathrm{e}');
    expect(expr.symbol).toBe('ExponentialE');
  });

  test('Number followed by \\mathrm{e} is multiplication by ExponentialE', () => {
    const expr = engine.parse('2\\mathrm{e}');
    expect(expr.operator).toBe('Multiply');
    expect(expr.json).toEqual(['Multiply', 2, 'ExponentialE']);
  });

  test('\\mathrm{i} alone is ImaginaryUnit', () => {
    const expr = engine.parse('\\mathrm{i}');
    // The imaginary unit has a single canonical spelling: the complex literal
    // (the `ImaginaryUnit` symbol substitutes its value at canonicalization).
    expect(expr.json).toEqual(['Complex', 0, 1]);
  });

  test('Non-unit \\mathrm{xyz} falls through to symbol parsing', () => {
    const expr = engine.parse('\\mathrm{xyz}');
    // Should not be an error; falls through to normal parsing
    expect(expr.operator).not.toBe('Error');
  });
});

describe('LATEX SERIALIZATION', () => {
  test('Simple quantity', () => {
    const expr = engine.expr(['Quantity', 5, 'm']);
    expect(expr.latex).toBe('5\\,\\mathrm{m}');
  });

  test('Prefixed unit', () => {
    const expr = engine.expr(['Quantity', 12, 'cm']);
    expect(expr.latex).toBe('12\\,\\mathrm{cm}');
  });

  test('Compound unit', () => {
    const expr = engine.expr([
      'Quantity',
      9.8,
      ['Divide', 'm', ['Power', 's', 2]],
    ]);
    expect(expr.latex).toBe('9.8\\,\\mathrm{m/s^{2}}');
  });
});

describe('SIUNITX PARSING', () => {
  test('\\qty command', () => {
    const expr = engine.parse('\\qty{12}{cm}');
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(12);
  });

  test('\\SI command (legacy)', () => {
    const expr = engine.parse('\\SI{5}{kg}');
    expect(expr.operator).toBe('Quantity');
  });

  test('\\unit command (unit only)', () => {
    const expr = engine.parse('\\unit{m/s}');
    // Should produce a unit expression, not a Quantity
    expect(expr.operator).not.toBe('Quantity');
  });

  test('\\si command (legacy, unit only)', () => {
    const expr = engine.parse('\\si{MHz}');
    expect(expr.symbol).toBe('MHz');
  });

  test('\\qty with compound unit', () => {
    const expr = engine.parse('\\qty{9.8}{m/s^2}');
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(9.8);
  });

  test('\\SI with prefixed unit', () => {
    const expr = engine.parse('\\SI{1.5}{km}');
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(1.5);
    expect(expr.op2.symbol).toBe('km');
  });
});

describe('UNIT SIMPLIFY', () => {
  test('kg⋅m⋅s⁻² simplifies to N', () => {
    const expr = engine
      .expr([
        'UnitSimplify',
        ['Quantity', 100, ['Multiply', 'kg', 'm', ['Power', 's', -2]]],
      ])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(100);
    expect(expr.op2.symbol).toBe('N');
  });

  test('No simpler form returns unchanged', () => {
    const expr = engine
      .expr(['UnitSimplify', ['Quantity', 5, ['Divide', 'kg', 'L']]])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(5);
    // kg/L has dimension [0, 1, 0, 0, 0, 0, 0, 0, 0] - [3, 0, 0, 0, 0, 0, 0, 0, 0] = [-3, 1, 0, 0, 0, 0, 0, 0, 0]
    // which has no named SI unit (it's density), so should remain unchanged
    expect(expr.op2.operator).toBe('Divide');
  });
});

describe('COMPATIBLE UNIT Q', () => {
  test('m and km are compatible', () => {
    const expr = engine.expr(['IsCompatibleUnit', 'm', 'km']).evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('m and s are not compatible', () => {
    const expr = engine.expr(['IsCompatibleUnit', 'm', 's']).evaluate();
    expect(expr.symbol).toBe('False');
  });
});

describe('UNIT DIMENSION', () => {
  test('Dimension of meter', () => {
    const expr = engine.expr(['UnitDimension', 'm']).evaluate();
    expect(expr.operator).toBe('List');
  });
});

describe('ANGULAR UNITS', () => {
  test('Sin of Quantity in degrees', () => {
    const expr = engine.expr(['Sin', ['Quantity', 90, 'deg']]).evaluate();
    expect(expr.re).toBe(1);
  });

  test('Sin of Quantity in radians', () => {
    const expr = engine.expr(['Sin', ['Quantity', Math.PI / 2, 'rad']]).N();
    expect(expr.re).toBeCloseTo(1);
  });

  test('Convert degrees to radians', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 180, 'deg'], 'rad'])
      .evaluate();
    expect(expr.op1.re).toBeCloseTo(Math.PI);
  });

  test('Convert grad to deg', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 100, 'grad'], 'deg'])
      .evaluate();
    expect(expr.op1.re).toBeCloseTo(90);
  });
});

describe('PHYSICS CONSTANTS', () => {
  test('Speed of light is a Quantity', () => {
    const expr = engine.expr('SpeedOfLight').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(299792458);
  });

  test('Planck constant is a Quantity', () => {
    const expr = engine.expr('PlanckConstant').evaluate();
    expect(expr.operator).toBe('Quantity');
  });

  test('Mu0 is a Quantity (updated)', () => {
    const expr = engine.expr('Mu0').evaluate();
    expect(expr.operator).toBe('Quantity');
  });

  test('Standard gravity', () => {
    const expr = engine.expr('StandardGravity').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(9.80665);
  });
});

describe('DSL PARENTHESES', () => {
  test('Parenthesized denominator: kg/(m*s^2)', () => {
    const result = parseUnitDSL('kg/(m*s^2)');
    expect(result).toEqual([
      'Divide',
      'kg',
      ['Multiply', 'm', ['Power', 's', 2]],
    ]);
  });

  test('Parenthesized numerator: (kg*m)/s^2', () => {
    const result = parseUnitDSL('(kg*m)/s^2');
    expect(result).toEqual([
      'Divide',
      ['Multiply', 'kg', 'm'],
      ['Power', 's', 2],
    ]);
  });

  test('Nested parens: (kg*m)/(s^2*A)', () => {
    const result = parseUnitDSL('(kg*m)/(s^2*A)');
    expect(result).toEqual([
      'Divide',
      ['Multiply', 'kg', 'm'],
      ['Multiply', ['Power', 's', 2], 'A'],
    ]);
  });

  test('Parenthesized Quantity DSL', () => {
    const expr = engine.expr(['Quantity', 1, 'kg/(m*s^2)']);
    expect(expr.isValid).toBe(true);
    expect(expr.op2.operator).toBe('Divide');
  });
});

describe('TEMPERATURE CONVERSION', () => {
  test('degC to K', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 100, 'degC'], 'K'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(373.15);
    expect(expr.op2.symbol).toBe('K');
  });

  test('degF to K', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 212, 'degF'], 'K'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(373.15);
  });

  test('degC to degF', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 100, 'degC'], 'degF'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(212);
  });

  test('degF to degC', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 32, 'degF'], 'degC'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(0);
  });

  test('0 K to degC', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 0, 'K'], 'degC'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(-273.15);
  });
});

describe('INCOMPATIBLE UNIT CONVERT', () => {
  test('Converting m to s returns error', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 5, 'm'], 's'])
      .evaluate();
    expect(expr.operator).toBe('Error');
  });

  test('Converting kg to A returns error', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 1, 'kg'], 'A'])
      .evaluate();
    expect(expr.operator).toBe('Error');
  });
});

describe('COMPOUND UNIT QUERIES', () => {
  test('IsCompatibleUnit with compound units: m/s vs km/h', () => {
    const expr = engine
      .expr(['IsCompatibleUnit', ['Divide', 'm', 's'], ['Divide', 'km', 'h']])
      .evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('IsCompatibleUnit compound vs simple: J vs kg*m^2/s^2', () => {
    const expr = engine
      .expr([
        'IsCompatibleUnit',
        'J',
        ['Divide', ['Multiply', 'kg', ['Power', 'm', 2]], ['Power', 's', 2]],
      ])
      .evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('IsCompatibleUnit incompatible compounds: m/s vs kg*m', () => {
    const expr = engine
      .expr(['IsCompatibleUnit', ['Divide', 'm', 's'], ['Multiply', 'kg', 'm']])
      .evaluate();
    expect(expr.symbol).toBe('False');
  });

  test('UnitDimension of compound unit m/s^2', () => {
    const expr = engine
      .expr(['UnitDimension', ['Divide', 'm', ['Power', 's', 2]]])
      .evaluate();
    expect(expr.operator).toBe('List');
    // [1, 0, -2, 0, 0, 0, 0, 0, 0] = acceleration
    expect(expr.op1.re).toBe(1); // length
  });
});

describe('ADDITIONAL PHYSICS CONSTANTS', () => {
  test('Elementary charge', () => {
    const expr = engine.expr('ElementaryCharge').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(1.602176634e-19);
  });

  test('Boltzmann constant', () => {
    const expr = engine.expr('BoltzmannConstant').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(1.380649e-23);
  });

  test('Avogadro constant', () => {
    const expr = engine.expr('AvogadroConstant').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(6.02214076e23);
  });

  test('Vacuum permittivity', () => {
    const expr = engine.expr('VacuumPermittivity').evaluate();
    expect(expr.operator).toBe('Quantity');
  });

  test('Gravitational constant', () => {
    const expr = engine.expr('GravitationalConstant').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(6.6743e-11);
  });

  test('Stefan-Boltzmann constant', () => {
    const expr = engine.expr('StefanBoltzmannConstant').evaluate();
    expect(expr.operator).toBe('Quantity');
  });

  test('Gas constant', () => {
    const expr = engine.expr('GasConstant').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(8.314462618);
  });
});

describe('INTEGRATION', () => {
  test('Parse and evaluate: 12 cm + 1 m', () => {
    // Largest-scale-unit wins: m (scale=1) > cm (scale=0.01)
    const expr = engine.parse('12\\,\\mathrm{cm}+1\\,\\mathrm{m}').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(1.12);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Parse and evaluate: 5 km', () => {
    const expr = engine.parse('5\\,\\mathrm{km}').evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(5);
    expect(expr.op2.symbol).toBe('km');
  });

  test('LaTeX round-trip: simple quantity', () => {
    const latex = '5\\,\\mathrm{m}';
    const parsed = engine.parse(latex);
    expect(parsed.latex).toBe(latex);
  });

  test('Incompatible add is an error', () => {
    // A length and a time have no sum (CE-1414)
    const expr = engine
      .expr(['Add', ['Quantity', 5, 'm'], ['Quantity', 3, 's']])
      .evaluate();
    expect(expr.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "m", "s"))'
    );
  });

  test('Logarithmic unit parse', () => {
    const expr = engine.expr(['Quantity', 30, 'dB']);
    expect(expr.isValid).toBe(true);
  });
});

describe('NEGATE QUANTITIES', () => {
  test('Negate a simple quantity', () => {
    const expr = engine.expr(['Negate', ['Quantity', 5, 'm']]).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(-5);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Negate a quantity with compound unit', () => {
    const expr = engine
      .expr(['Negate', ['Quantity', 10, ['Divide', 'm', 's']]])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(-10);
  });

  test('Negate via Subtract produces correct result', () => {
    // Subtract canonicalizes to Add + Negate, testing the indirect path
    const expr = engine
      .expr(['Subtract', ['Quantity', 0, 'kg'], ['Quantity', 3, 'kg']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(-3);
    expect(expr.op2.symbol).toBe('kg');
  });
});

describe('SUBTRACT QUANTITIES', () => {
  test('Subtract same units', () => {
    const expr = engine
      .expr(['Subtract', ['Quantity', 5, 'm'], ['Quantity', 2, 'm']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(3);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Subtract compatible units (different scales)', () => {
    const expr = engine
      .expr(['Subtract', ['Quantity', 1, 'm'], ['Quantity', 20, 'cm']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBeCloseTo(0.8);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Subtract to zero', () => {
    const expr = engine
      .expr(['Subtract', ['Quantity', 5, 'kg'], ['Quantity', 5, 'kg']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(0);
  });
});

describe('FRACTIONAL POWERS ON QUANTITIES', () => {
  test('Sqrt of m^2 quantity', () => {
    const expr = engine
      .expr(['Sqrt', ['Quantity', 9, ['Power', 'm', 2]]])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(3);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Cube root of m^3 quantity', () => {
    const expr = engine
      .expr(['Power', ['Quantity', 8, ['Power', 'm', 3]], ['Rational', 1, 3]])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(2);
    expect(expr.op2.symbol).toBe('m');
  });

  test('Sqrt of non-power unit gives fractional exponent', () => {
    const expr = engine.expr(['Sqrt', ['Quantity', 4, 'm']]).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(2);
    // The unit is m^(1/2), whose canonical form is Sqrt(m): the tree that
    // the parser gives for `\mathrm{m^{1/2}}`.
    expect(expr.op2.operator).toBe('Sqrt');
  });

  test('Power(quantity, 2) squares the unit', () => {
    const expr = engine.expr(['Power', ['Quantity', 3, 'm'], 2]).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(9);
    expect(expr.op2.operator).toBe('Power');
  });
});

describe('MULTIPLY QUANTITY ORDERINGS', () => {
  test('scalar * quantity', () => {
    const expr = engine.expr(['Multiply', 2, ['Quantity', 5, 'm']]).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(10);
    expect(expr.op2.symbol).toBe('m');
  });

  test('quantity * scalar', () => {
    const expr = engine.expr(['Multiply', ['Quantity', 5, 'm'], 2]).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(10);
    expect(expr.op2.symbol).toBe('m');
  });

  test('multiple scalars * quantity', () => {
    const expr = engine
      .expr(['Multiply', 2, 3, ['Quantity', 5, 'm']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(30);
    expect(expr.op2.symbol).toBe('m');
  });

  test('quantity * quantity produces combined unit', () => {
    const expr = engine
      .expr(['Multiply', ['Quantity', 2, 'm'], ['Quantity', 3, 's']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(6);
    expect(expr.op2.operator).toBe('Multiply');
  });
});

describe('N SYMBOL AS NEWTON', () => {
  test('Quantity(5, N) is valid', () => {
    const expr = engine.expr(['Quantity', 5, 'N']);
    expect(expr.isValid).toBe(true);
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(5);
  });

  test('UnitDimension(N) returns force dimension', () => {
    const expr = engine.expr(['UnitDimension', 'N']).evaluate();
    expect(expr.operator).toBe('List');
    // Force: [1, 1, -2, 0, 0, 0, 0, 0, 0]
    expect(expr.op1.re).toBe(1); // length
  });

  test('IsCompatibleUnit(N, N) is True', () => {
    const expr = engine.expr(['IsCompatibleUnit', 'N', 'N']).evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('UnitConvert(1000 N, kN) works', () => {
    const expr = engine
      .expr(['UnitConvert', ['Quantity', 1000, 'N'], 'kN'])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(1);
    expect(expr.op2.symbol).toBe('kN');
  });

  test('Parse 5 mathrm{N} as Newton', () => {
    const expr = engine.parse('5\\,\\mathrm{N}');
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(5);
    expect(expr.op2.symbol).toBe('N');
  });

  test('LaTeX round-trip for Newton', () => {
    const expr = engine.expr(['Quantity', 5, 'N']);
    expect(expr.latex).toBe('5\\,\\mathrm{N}');
  });
});

describe('LATEX ROUND-TRIP COMPOUND UNITS', () => {
  test('m/s serializes correctly', () => {
    const expr = engine.expr(['Quantity', 10, ['Divide', 'm', 's']]);
    expect(expr.latex).toBe('10\\,\\mathrm{m/s}');
  });

  test('m/s^2 serializes correctly', () => {
    const expr = engine.expr([
      'Quantity',
      9.8,
      ['Divide', 'm', ['Power', 's', 2]],
    ]);
    expect(expr.latex).toBe('9.8\\,\\mathrm{m/s^{2}}');
  });

  test('kg*m*s^-2 serializes with cdot', () => {
    const expr = engine.expr([
      'Quantity',
      100,
      ['Multiply', 'kg', 'm', ['Power', 's', -2]],
    ]);
    // Negative exponent in Multiply → converted to fraction form
    expect(expr.latex).toContain('\\mathrm{');
  });

  test('Parsed compound unit round-trips', () => {
    const original = '9.8\\,\\mathrm{m/s^{2}}';
    const parsed = engine.parse(original);
    expect(parsed.latex).toBe(original);
  });
});

describe('UNIT CANCELLATION', () => {
  test('Same unit division gives scalar', () => {
    const expr = engine
      .expr(['Divide', ['Quantity', 10, 'm'], ['Quantity', 2, 'm']])
      .evaluate();
    expect(expr.re).toBe(5);
    expect(expr.operator).not.toBe('Quantity');
  });

  test('Compatible unit division gives scalar with scale', () => {
    const expr = engine
      .expr(['Divide', ['Quantity', 1, 'km'], ['Quantity', 500, 'm']])
      .evaluate();
    expect(expr.re).toBe(2);
  });

  test('Different dimension division gives compound unit', () => {
    const expr = engine
      .expr(['Divide', ['Quantity', 100, 'm'], ['Quantity', 10, 's']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(10);
  });
});

// Quantity arithmetic does not rename a compound unit: only `UnitSimplify`
// replaces it with a named derived unit.
describe('COMPOUND UNITS ARE NOT RENAMED BY ARITHMETIC', () => {
  test('N * m stays N·m; UnitSimplify gives J', () => {
    const product: MathJsonExpression = [
      'Multiply',
      ['Quantity', 5, 'N'],
      ['Quantity', 2, 'm'],
    ];
    const expr = engine.expr(product).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(10);
    expect(expr.op2.json).toEqual(['Multiply', 'N', 'm']);
    const named = engine.expr(['UnitSimplify', product]).evaluate();
    expect(named.op1.re).toBe(10);
    expect(named.op2.symbol).toBe('J');
  });

  test('J / m stays J/m; UnitSimplify gives N', () => {
    const quotient: MathJsonExpression = [
      'Divide',
      ['Quantity', 100, 'J'],
      ['Quantity', 10, 'm'],
    ];
    const expr = engine.expr(quotient).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(10);
    expect(expr.op2.json).toEqual(['Divide', 'J', 'm']);
    const named = engine.expr(['UnitSimplify', quotient]).evaluate();
    expect(named.op1.re).toBe(10);
    expect(named.op2.symbol).toBe('N');
  });

  test('J / s stays J/s; UnitSimplify gives W', () => {
    const quotient: MathJsonExpression = [
      'Divide',
      ['Quantity', 60, 'J'],
      ['Quantity', 2, 's'],
    ];
    const expr = engine.expr(quotient).evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(30);
    expect(expr.op2.json).toEqual(['Divide', 'J', 's']);
    const named = engine.expr(['UnitSimplify', quotient]).evaluate();
    expect(named.op1.re).toBe(30);
    expect(named.op2.symbol).toBe('W');
  });
});

describe('QUANTITY COMPARISON', () => {
  test('Less: 500m < 1km', () => {
    const expr = engine
      .expr(['Less', ['Quantity', 500, 'm'], ['Quantity', 1, 'km']])
      .evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('Less: 1km < 500m is False', () => {
    const expr = engine
      .expr(['Less', ['Quantity', 1, 'km'], ['Quantity', 500, 'm']])
      .evaluate();
    expect(expr.symbol).toBe('False');
  });

  test('Greater: 1km > 500m', () => {
    const expr = engine
      .expr(['Greater', ['Quantity', 1, 'km'], ['Quantity', 500, 'm']])
      .evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('Equal: 100cm == 1m', () => {
    const expr = engine
      .expr(['Equal', ['Quantity', 100, 'cm'], ['Quantity', 1, 'm']])
      .evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('Equal: 1km == 1000m', () => {
    const expr = engine
      .expr(['Equal', ['Quantity', 1, 'km'], ['Quantity', 1000, 'm']])
      .evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('LessEqual: 1km <= 1000m', () => {
    const expr = engine
      .expr(['LessEqual', ['Quantity', 1, 'km'], ['Quantity', 1000, 'm']])
      .evaluate();
    expect(expr.symbol).toBe('True');
  });

  test('Incompatible units stay unevaluated', () => {
    const expr = engine
      .expr(['Less', ['Quantity', 5, 'm'], ['Quantity', 3, 's']])
      .evaluate();
    expect(expr.operator).toBe('Less');
  });
});

describe('DIMENSIONS EQUAL / IS DIMENSIONLESS', () => {
  test('Same dimension vectors are equal', () => {
    expect(
      dimensionsEqual(
        [1, 0, -2, 0, 0, 0, 0, 0, 0],
        [1, 0, -2, 0, 0, 0, 0, 0, 0]
      )
    ).toBe(true);
  });

  test('Different dimension vectors are not equal', () => {
    expect(
      dimensionsEqual([1, 0, 0, 0, 0, 0, 0, 0, 0], [0, 1, 0, 0, 0, 0, 0, 0, 0])
    ).toBe(false);
  });

  test('Zero vector is dimensionless', () => {
    expect(isDimensionless([0, 0, 0, 0, 0, 0, 0, 0, 0])).toBe(true);
  });

  test('Non-zero vector is not dimensionless', () => {
    expect(isDimensionless([1, 0, 0, 0, 0, 0, 0, 0, 0])).toBe(false);
  });
});

describe('BOXED TO UNIT EXPRESSION', () => {
  test('Simple symbol unit', () => {
    const expr = engine.expr('m');
    expect(boxedToUnitExpression(expr)).toBe('m');
  });

  test('Divide expression', () => {
    const expr = engine.expr(['Divide', 'm', 's']);
    const ue = boxedToUnitExpression(expr);
    expect(ue).toEqual(['Divide', 'm', 's']);
  });

  test('Multiply expression', () => {
    const expr = engine.expr(['Multiply', 'kg', 'm']);
    const ue = boxedToUnitExpression(expr);
    expect(ue).toEqual(['Multiply', 'kg', 'm']);
  });

  test('Power expression', () => {
    const expr = engine.expr(['Power', 's', 2]);
    const ue = boxedToUnitExpression(expr);
    expect(ue).toEqual(['Power', 's', 2]);
  });

  test('Nested compound expression', () => {
    const expr = engine.expr([
      'Divide',
      ['Multiply', 'kg', 'm'],
      ['Power', 's', 2],
    ]);
    const ue = boxedToUnitExpression(expr);
    expect(ue).toEqual(['Divide', ['Multiply', 'kg', 'm'], ['Power', 's', 2]]);
  });

  test('Non-unit expression returns null', () => {
    const expr = engine.expr(['Add', 1, 2]);
    expect(boxedToUnitExpression(expr)).toBeNull();
  });

  test('Number expression returns null', () => {
    const expr = engine.expr(42);
    expect(boxedToUnitExpression(expr)).toBeNull();
  });
});

describe('PARSE UNIT DSL EDGE CASES', () => {
  test('Empty string returns null', () => {
    expect(parseUnitDSL('')).toBeNull();
  });

  test('Whitespace-only returns null', () => {
    expect(parseUnitDSL('   ')).toBeNull();
  });

  test('Malformed exponent falls back to plain token', () => {
    // m/s^abc — parseInt('abc') is NaN, so parseUnitToken returns 's^abc' as-is
    const result = parseUnitDSL('m/s^abc');
    expect(result).toEqual(['Divide', 'm', 's^abc']);
  });

  test('Negative exponent', () => {
    const result = parseUnitDSL('s^-2');
    expect(result).toEqual(['Power', 's', -2]);
  });

  test('Deeply nested parens', () => {
    const result = parseUnitDSL('((m))');
    expect(result).toBe('m');
  });

  test('Unbalanced parens do not crash', () => {
    // Should not throw; may return unusual result
    expect(() => parseUnitDSL('(m/s')).not.toThrow();
    expect(() => parseUnitDSL('m/s)')).not.toThrow();
  });

  test('Multiple products with parens: (kg*m)/(s^2*A)', () => {
    const result = parseUnitDSL('(kg*m)/(s^2*A)');
    expect(result).toEqual([
      'Divide',
      ['Multiply', 'kg', 'm'],
      ['Multiply', ['Power', 's', 2], 'A'],
    ]);
  });
});

describe('CONVERT COMPOUND UNIT WITH SIMPLE STRINGS', () => {
  test('Simple string units delegate to convertUnit (linear)', () => {
    // km to m — linear conversion
    const result = convertCompoundUnit(1, 'km', 'm');
    expect(result).toBe(1000);
  });

  test('Simple string units handle affine offset (degC to K)', () => {
    const result = convertCompoundUnit(100, 'degC', 'K');
    expect(result).toBeCloseTo(373.15);
  });

  test('Simple string units handle affine offset (degC to degF)', () => {
    const result = convertCompoundUnit(0, 'degC', 'degF');
    expect(result).toBeCloseTo(32);
  });

  test('Incompatible simple strings return null', () => {
    expect(convertCompoundUnit(1, 'm', 's')).toBeNull();
  });
});

describe('TEMPERATURE ARITHMETIC EDGE CASES', () => {
  test('Adding degC quantities adds their values in kelvin', () => {
    // A sum with a temperature that has an offset converts each operand to
    // kelvin, with its offset: 293.15 K + 283.15 K = 576.3 K.
    const expr = engine
      .expr(['Add', ['Quantity', 20, 'degC'], ['Quantity', 10, 'degC']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op2.toString()).toBe('K');
    expect(expr.op1.re).toBe(576.3);
  });
});

describe('ADDED UNITS (yd, qt, pt, cup, wk)', () => {
  test('yard is length with scale 0.9144', () => {
    expect(getUnitDimension('yd')).toEqual([1, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(getUnitScale('yd')).toBe(0.9144);
  });

  test('quart/pint/cup are volume', () => {
    expect(getUnitDimension('qt')).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(getUnitDimension('pt')).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0]);
    expect(getUnitDimension('cup')).toEqual([3, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('week is time with scale 604800', () => {
    expect(getUnitDimension('wk')).toEqual([0, 0, 1, 0, 0, 0, 0, 0, 0]);
    expect(getUnitScale('wk')).toBe(604800);
  });

  test('US-liquid volume relations: 1 gal = 4 qt = 8 pt = 16 cup', () => {
    expect(convertUnit(1, 'gal', 'qt')).toBe(4);
    expect(convertUnit(1, 'qt', 'pt')).toBe(2);
    expect(convertUnit(1, 'pt', 'cup')).toBe(2);
    expect(convertUnit(1, 'cup', 'flOzUS')).toBe(8);
    expect(convertUnit(1, 'flOzUS', 'tbsp')).toBe(2);
  });

  test('regional volume definitions and the mass ounce stay distinct', () => {
    expect(exactUnitConversion('flOzUS', 'gal')?.factor).toEqual([1n, 128n]);
    expect(exactUnitConversion('galImp', 'L')?.factor).toEqual([
      454609n,
      100000n,
    ]);
    expect(convertUnit(4.54609, 'L', 'galImp')).toBeCloseTo(1, 14);
    expect(convertUnit(1, 'flOzUS', 'oz')).toBeNull();
    expect(convertUnit(1, 'galImp', 'lb')).toBeNull();
    expect(getUnitDimension('flOz')).toBeNull();
  });

  test('SI prefixes scale radians and the registered dalton mass', () => {
    expect(convertUnit(1, 'Mrad', 'rad')).toBe(1e6);
    expect(convertUnit(1, 'mrad', 'rad')).toBe(1e-3);
    expect(convertUnit(1, 'kDa', 'kg')).toBe(1.6605390666e-24);
    expect(exactUnitConversion('kDa', 'Da')?.factor).toEqual([1000n, 1n]);
    expect(getUnitDimension('kkDa')).toBeNull();
    expect(getUnitDimension('mgrad')).toBeNull();
  });

  test('length relation: 1 yd = 3 ft', () => {
    expect(convertUnit(1, 'yd', 'ft')).toBe(3);
  });

  test('time relation: 1 wk = 7 d', () => {
    expect(convertUnit(1, 'wk', 'd')).toBe(7);
  });

  test('word aliases parse to canonical symbols', () => {
    expect(engine.parse('5 \\text{ yards}').json).toEqual([
      'Quantity',
      5,
      'yd',
    ]);
    expect(engine.parse('2 \\text{ quarts}').json).toEqual([
      'Quantity',
      2,
      'qt',
    ]);
    expect(engine.parse('3 \\text{ pints}').json).toEqual([
      'Quantity',
      3,
      'pt',
    ]);
    expect(engine.parse('4 \\text{ cups}').json).toEqual([
      'Quantity',
      4,
      'cup',
    ]);
    expect(engine.parse('2 \\text{ weeks}').json).toEqual([
      'Quantity',
      2,
      'wk',
    ]);
  });

  test('gal/qt division cancels to exactly 4', () => {
    const expr = engine
      .box(['Divide', ['Quantity', 1, 'gal'], ['Quantity', 1, 'qt']])
      .evaluate();
    expect(expr.re).toBe(4);
  });
});

describe('CURRENCY (USD, cent)', () => {
  test('USD and cent occupy the 8th (currency) dimension', () => {
    expect(getUnitDimension('USD')).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 0]);
    expect(getUnitDimension('cent')).toEqual([0, 0, 0, 0, 0, 0, 0, 1, 0]);
  });

  test('1 USD = 100 cent', () => {
    expect(convertUnit(1, 'USD', 'cent')).toBe(100);
  });

  test('dollars/cents word aliases parse to canonical symbols', () => {
    expect(engine.parse('18 \\text{ dollars}').json).toEqual([
      'Quantity',
      18,
      'USD',
    ]);
    expect(engine.parse('50 \\text{ cents}').json).toEqual([
      'Quantity',
      50,
      'cent',
    ]);
  });

  test('$ symbol normalizes to USD', () => {
    expect(engine.parse('5\\text{$}').json).toEqual(['Quantity', 5, 'USD']);
  });

  test('cancellation across the currency dimension', () => {
    const expr = engine
      .box([
        'Divide',
        ['Quantity', 6, 'USD'],
        ['Quantity', 2, ['Divide', 'USD', 'lb']],
      ])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(3);
    expect(expr.op2.symbol).toBe('lb');
  });

  test('adding dollars and cents uses largest-scale convention', () => {
    const expr = engine
      .box(['Add', ['Quantity', 1, 'USD'], ['Quantity', 50, 'cent']])
      .evaluate();
    expect(expr.operator).toBe('Quantity');
    expect(expr.op1.re).toBe(1.5);
    expect(expr.op2.symbol).toBe('USD');
  });
});

describe('SPACED MULTI-WORD UNITS', () => {
  test('miles per hour → mi/h', () => {
    expect(engine.parse('60 \\text{ miles per hour}').json).toEqual([
      'Quantity',
      60,
      ['Divide', 'mi', 'h'],
    ]);
  });

  test('mph abbreviation still works', () => {
    expect(engine.parse('80\\text{ mph}').json).toEqual([
      'Quantity',
      80,
      ['Divide', 'mi', 'h'],
    ]);
  });
});

describe('N() of a sum of quantities', () => {
  // `.N()` gives a float result. The operands of the sum are evaluated
  // numerically, so the magnitude of the sum is a float at the working
  // precision, not the exact rational 2/3.
  test('the magnitude of (1/3 m + 1/3 m).N() is a float', () => {
    const expr = engine.box([
      'Add',
      ['Quantity', ['Rational', 1, 3], 'm'],
      ['Quantity', ['Rational', 1, 3], 'm'],
    ]);
    const result = expr.N();
    expect(result.operator).toBe('Quantity');
    // An exact magnitude would serialize as `["Rational", 2, 3]`. The
    // shared engine computes at its precision, 100 digits (`test/utils.ts`).
    expect(result.op1.json).toEqual({ num: '0.' + '6'.repeat(100) });
    expect(result.op1.re).toBeCloseTo(2 / 3, 15);
    expect(result.op2.json).toBe('m');
  });
});

describe('QUANTITY TIMES A SYMBOL', () => {
  // A free symbol has no numeric value. The product keeps it in the
  // magnitude, as a number factor is kept: `3 m · 2` is `6 m`.
  const ce = new ComputeEngine();
  ce.declare('y', 'real');
  const evalJson = (x: any) => ce.box(x).evaluate().json;

  test('quantity times an undeclared symbol', () => {
    const expr = ce.box(['Multiply', ['Quantity', 3, 'm'], 'x']);
    expect(expr.evaluate().json).toEqual([
      'Quantity',
      ['Multiply', 3, 'x'],
      'm',
    ]);
    expect(expr.N().json).toEqual(['Quantity', ['Multiply', 3, 'x'], 'm']);
  });

  test('quantity times a declared symbol with no value', () => {
    expect(evalJson(['Multiply', ['Quantity', 3, 'm'], 'y'])).toEqual([
      'Quantity',
      ['Multiply', 3, 'y'],
      'm',
    ]);
  });

  test('quantity divided by a symbol, and a symbol divided by a quantity', () => {
    expect(evalJson(['Divide', ['Quantity', 3, 'm'], 'x'])).toEqual([
      'Quantity',
      ['Divide', 3, 'x'],
      'm',
    ]);
    expect(evalJson(['Divide', 'x', ['Quantity', 3, 'm']])).toEqual([
      'Quantity',
      ['Multiply', ['Rational', 1, 3], 'x'],
      ['Divide', 1, 'm'],
    ]);
  });

  test('a sum of a quantity and a symbol stays unevaluated, as with a number', () => {
    expect(evalJson(['Add', ['Quantity', 3, 'm'], 'x'])).toEqual([
      'Add',
      'x',
      ['Quantity', 3, 'm'],
    ]);
    expect(evalJson(['Add', ['Quantity', 3, 'm'], 2])).toEqual([
      'Add',
      ['Quantity', 3, 'm'],
      2,
    ]);
  });

  test('symbolic magnitudes in a product, a sum and a power', () => {
    expect(
      evalJson(['Multiply', ['Quantity', 'x', 'm'], ['Quantity', 2, 'm']])
    ).toEqual(['Quantity', ['Multiply', 2, 'x'], ['Power', 'm', 2]]);
    expect(
      evalJson(['Add', ['Quantity', 'x', 'm'], ['Quantity', 2, 'm']])
    ).toEqual(['Quantity', ['Add', 'x', 2], 'm']);
    expect(evalJson(['Power', ['Quantity', 'x', 'm'], 2])).toEqual([
      'Quantity',
      ['Power', 'x', 2],
      ['Power', 'm', 2],
    ]);
  });

  test('negation and square root of a symbolic magnitude', () => {
    expect(evalJson(['Negate', ['Quantity', 'x', 'm']])).toEqual([
      'Quantity',
      ['Negate', 'x'],
      'm',
    ]);
    expect(evalJson(['Sqrt', ['Quantity', 'x', ['Power', 'm', 2]]])).toEqual([
      'Quantity',
      ['Sqrt', 'x'],
      'm',
    ]);
  });

  test('a symbolic exponent leaves the power unevaluated', () => {
    expect(evalJson(['Power', ['Quantity', 3, 'm'], 'n'])).toEqual([
      'Power',
      ['Quantity', 3, 'm'],
      'n',
    ]);
  });

  test('UnitConvert and UnitSimplify keep a symbolic magnitude', () => {
    expect(evalJson(['UnitConvert', ['Quantity', 'x', 'km'], 'm'])).toEqual([
      'Quantity',
      ['Multiply', 1000, 'x'],
      'm',
    ]);
    expect(
      evalJson(['UnitSimplify', ['Quantity', 'x', ['Multiply', 'N', 'm']]])
    ).toEqual(['Quantity', 'x', 'J']);
  });

  test('UnitSimplify keeps the error of a measured magnitude', () => {
    expect(
      evalJson([
        'UnitSimplify',
        ['Quantity', ['Measurement', 3, 0.1], ['Multiply', 'N', 'm']],
      ])
    ).toEqual(['Quantity', ['Measurement', 3, 0.1], 'J']);
  });
});

describe('REPEATED UNIT FACTORS IN A PRODUCT', () => {
  // Equal unit factors are collected into a power: `m · m` is `m^2`.
  const ce = new ComputeEngine();
  const evalJson = (x: any) => ce.box(x).evaluate().json;

  test('3 m · 2 m', () => {
    expect(
      evalJson(['Multiply', ['Quantity', 3, 'm'], ['Quantity', 2, 'm']])
    ).toEqual(['Quantity', 6, ['Power', 'm', 2]]);
  });

  test('3 m · 2 m · 4 s', () => {
    expect(
      evalJson([
        'Multiply',
        ['Quantity', 3, 'm'],
        ['Quantity', 2, 'm'],
        ['Quantity', 4, 's'],
      ])
    ).toEqual(['Quantity', 24, ['Multiply', 's', ['Power', 'm', 2]]]);
  });

  test('3 m^2 · 2 m', () => {
    expect(
      evalJson([
        'Multiply',
        ['Quantity', 3, ['Power', 'm', 2]],
        ['Quantity', 2, 'm'],
      ])
    ).toEqual(['Quantity', 6, ['Power', 'm', 3]]);
  });

  test('(3 m)^2', () => {
    expect(evalJson(['Power', ['Quantity', 3, 'm'], 2])).toEqual([
      'Quantity',
      9,
      ['Power', 'm', 2],
    ]);
  });

  test('3 m / 2 m is dimensionless', () => {
    // The quotient of two exact magnitudes stays exact under `evaluate()`.
    expect(
      evalJson(['Divide', ['Quantity', 3, 'm'], ['Quantity', 2, 'm']])
    ).toEqual(['Rational', 3, 2]);
  });

  test('a measured magnitude keeps its error', () => {
    expect(
      evalJson([
        'Multiply',
        ['Measurement', 3, 0.1],
        ['Quantity', 1, 'm'],
        ['Quantity', 2, 'm'],
      ])
    ).toEqual(['Quantity', ['Measurement', 6, 0.2], ['Power', 'm', 2]]);
  });

  test('the square root of an exact magnitude is exact', () => {
    expect(evalJson(['Sqrt', ['Quantity', 9, ['Power', 'm', 2]]])).toEqual([
      'Quantity',
      3,
      'm',
    ]);
    const expr = ce.box(['Sqrt', ['Quantity', 2, ['Power', 'm', 2]]]);
    expect(expr.evaluate().json).toEqual(['Quantity', ['Sqrt', 2], 'm']);
    // `.N()` gives a float magnitude.
    const n = expr.N();
    expect(n.operator).toBe('Quantity');
    expect(n.op1.isExact).toBe(false);
    expect(n.op1.re).toBeCloseTo(Math.SQRT2, 15);
    expect(n.op2.json).toBe('m');
  });

  test('the cube root of an exact magnitude is exact', () => {
    expect(evalJson(['Root', ['Quantity', 8, ['Power', 'm', 3]], 3])).toEqual([
      'Quantity',
      2,
      'm',
    ]);
    const expr = ce.box(['Root', ['Quantity', 2, ['Power', 'm', 3]], 3]);
    expect(expr.evaluate().json).toEqual(['Quantity', ['Root', 2, 3], 'm']);
    // `.N()` gives a float magnitude.
    const n = expr.N();
    expect(n.operator).toBe('Quantity');
    expect(n.op1.isExact).toBe(false);
    expect(n.op1.re).toBeCloseTo(Math.cbrt(2), 15);
    expect(n.op2.json).toBe('m');
  });

  test('the cube root of a symbolic magnitude', () => {
    // `Root(x, 3)` alone evaluates to `["Root", "x", 3]`.
    expect(evalJson(['Root', ['Quantity', 'x', ['Power', 'm', 3]], 3])).toEqual(
      ['Quantity', ['Root', 'x', 3], 'm']
    );
  });

  test('a unit takes its canonical form', () => {
    // A unit has one tree: the factors with a positive exponent over the
    // factors with a negative exponent, in the canonical order of a product.
    // This is the tree that the parser gives for the LaTeX of the unit
    // (`mol\cdot m^{2}/s^{2}`), so `(m/s)^2` is written `m^2/s^2`, and
    // `kg·m·s^-2` is written `kg·m/s^2`.
    expect(
      evalJson([
        'Multiply',
        ['Quantity', 3, ['Power', ['Divide', 'm', 's'], 2]],
        ['Quantity', 2, 'mol'],
      ])
    ).toEqual([
      'Quantity',
      6,
      ['Divide', ['Multiply', 'mol', ['Power', 'm', 2]], ['Power', 's', 2]],
    ]);
    expect(
      evalJson([
        'Multiply',
        ['Quantity', 2, ['Multiply', 'kg', 'm', ['Power', 's', -2]]],
        ['Quantity', 3, 'mol'],
      ])
    ).toEqual([
      'Quantity',
      6,
      ['Divide', ['Multiply', 'kg', 'm', 'mol'], ['Power', 's', 2]],
    ]);
    expect(
      evalJson([
        'Divide',
        ['Quantity', 3, ['Power', ['Divide', 'm', 's'], 2]],
        ['Quantity', 2, 'mol'],
      ])
    ).toEqual([
      'Quantity',
      ['Rational', 3, 2],
      ['Divide', ['Power', 'm', 2], ['Multiply', 'mol', ['Power', 's', 2]]],
    ]);
    expect(
      evalJson([
        'Multiply',
        ['Quantity', 3, ['Power', ['Divide', 'm', 's'], 2]],
        2,
      ])
    ).toEqual([
      'Quantity',
      6,
      ['Divide', ['Power', 'm', 2], ['Power', 's', 2]],
    ]);
    expect(
      evalJson([
        'Multiply',
        ['Quantity', 2, ['Multiply', 'kg', 'm', ['Power', 's', -2]]],
        3,
      ])
    ).toEqual([
      'Quantity',
      6,
      ['Divide', ['Multiply', 'kg', 'm'], ['Power', 's', 2]],
    ]);
  });

  test('a reciprocal unit cancels and converts', () => {
    // `s^-1` is boxed as `Divide(1, s)`.
    expect(
      evalJson([
        'Multiply',
        ['Quantity', 3, 's'],
        ['Quantity', 2, ['Power', 's', -1]],
      ])
    ).toEqual(6);
    expect(
      evalJson(['UnitConvert', ['Quantity', 2, ['Power', 's', -1]], 'Hz'])
    ).toEqual(['Quantity', 2, 'Hz']);
  });
});
// CE-1411: a level in dB converts to Np by the factor ln(10)/20
// (ISO 80000-3), and a level does not convert to a ratio or a number.
describe('LOGARITHMIC UNITS (dB, Np)', () => {
  const ce = new ComputeEngine();
  const ev = (expr: MathJsonExpression) => ce.box(expr).evaluate();
  const magnitude = (expr: MathJsonExpression) => ev(expr).op1.re;

  test('dB converts to Np and back', () => {
    expect(
      magnitude(['UnitConvert', ['Quantity', 10, 'dB'], 'Np'])
    ).toBeCloseTo(1.151292546497023, 15);
    expect(magnitude(['UnitConvert', ['Quantity', 1, 'Np'], 'dB'])).toBeCloseTo(
      20 / Math.LN10,
      13
    );
    expect(
      magnitude(['UnitConvert', ['Quantity', 20, 'dB'], 'Np'])
    ).toBeCloseTo(Math.LN10, 15);
    expect(convertUnit(10, 'dB', 'Np')).toBeCloseTo(1.151292546497023, 15);
    expect(ev(['UnitConvert', ['Quantity', 10, 'dB'], 'Np']).op2.symbol).toBe(
      'Np'
    );
  });

  test('a compound unit with dB converts to one with Np', () => {
    // 3 dB/m = 3000 dB/km = 3000·ln(10)/20 Np/km
    expect(
      magnitude([
        'UnitConvert',
        ['Quantity', 3, ['Divide', 'dB', 'm']],
        ['Divide', 'Np', 'km'],
      ])
    ).toBeCloseTo((3000 * Math.LN10) / 20, 10);
  });

  test('a level does not convert to a ratio or a number', () => {
    // The error names the target unit and the unit of the quantity.
    for (const target of ['percent', 'rad', 'ppm'])
      expect(
        ev(['UnitConvert', ['Quantity', 10, 'dB'], target]).toString()
      ).toBe(`Error(ErrorCode("incompatible-type", "${target}", "dB"))`);
    expect(
      ev(['UnitConvert', ['Quantity', 10, 'percent'], 'Np']).toString()
    ).toBe('Error(ErrorCode("incompatible-type", "Np", "percent"))');
    expect(
      ev([
        'UnitConvert',
        ['Quantity', 3, ['Divide', 'dB', 'm']],
        ['Power', 'm', -1],
      ]).toString()
    ).toBe('Error(ErrorCode("incompatible-type", "m^-1", "dB/m"))');
    expect(convertUnit(1, 'Np', 'rad')).toBeNull();
    expect(
      convertCompoundUnit(1, ['Divide', 'dB', 'm'], ['Divide', 'percent', 'm'])
    ).toBeNull();
    expect(areCompatibleUnits('dB', 'Np')).toBe(true);
    expect(areCompatibleUnits('dB', 'percent')).toBe(false);
    expect(ev(['IsCompatibleUnit', 'dB', 'Np']).symbol).toBe('True');
    expect(ev(['IsCompatibleUnit', 'dB', 'percent']).symbol).toBe('False');
  });

  test('arithmetic converts between dB and Np', () => {
    // 3 dB + 1 Np: the sum is in Np, 3·ln(10)/20 + 1
    const sum = ev(['Add', ['Quantity', 3, 'dB'], ['Quantity', 1, 'Np']]);
    expect(sum.op2.symbol).toBe('Np');
    expect(sum.op1.re).toBeCloseTo(1 + (3 * Math.LN10) / 20, 15);
    expect(
      ev(['Divide', ['Quantity', 3, 'dB'], ['Quantity', 1, 'Np']]).re
    ).toBeCloseTo((3 * Math.LN10) / 20, 15);
    expect(
      ev(['Divide', ['Quantity', 3, 'dB'], ['Quantity', 1, 'dB']]).re
    ).toBe(3);
  });

  test('two exact levels within the rounding of ln(10)/20 are not decided', () => {
    // 20 dB is ln(10) Np = 2.30258509299404568… Np, less than this rational
    const near = ['Rational', 2302585092994046, 1e15] as MathJsonExpression;
    for (const op of ['Equal', 'Less'])
      expect(
        ev([op, ['Quantity', 20, 'dB'], ['Quantity', near, 'Np']]).operator
      ).toBe(op);
    // Far apart: decided, with no tolerance
    expect(
      ev(['Less', ['Quantity', 20, 'dB'], ['Quantity', 3, 'Np']]).symbol
    ).toBe('True');
    // A float magnitude compares within the tolerance
    expect(
      ev([
        'Equal',
        ['Quantity', 20, 'dB'],
        ['Quantity', 2.302585092994046, 'Np'],
      ]).symbol
    ).toBe('True');
    // Two exact zeros are equal: the conversion has no offset
    expect(
      ev(['Equal', ['Quantity', 0, 'dB'], ['Quantity', 0, 'Np']]).symbol
    ).toBe('True');
    // Another unit with no exact conversion keeps the tolerance
    expect(
      ev([
        'Equal',
        ['Quantity', 1, ['Power', 'm', ['Rational', 1, 2]]],
        ['Quantity', 10, ['Power', 'cm', ['Rational', 1, 2]]],
      ]).symbol
    ).toBe('True');
  });

  test('a level stays a level in arithmetic', () => {
    // (3 dB/m)·(2 m) is 6 dB, not the number 6
    expect(
      ev([
        'Multiply',
        ['Quantity', 3, ['Divide', 'dB', 'm']],
        ['Quantity', 2, 'm'],
      ]).toString()
    ).toBe('6 dB');
    expect(
      ev([
        'Divide',
        ['Quantity', 3, 'dB'],
        ['Quantity', 1, 'percent'],
      ]).toString()
    ).toBe('3 dB/percent');
    expect(
      ev(['Add', ['Quantity', 3, 'dB'], ['Quantity', 1, 'percent']]).operator
    ).toBe('Add');
    // `dB/s` is not `Hz`
    expect(
      ev(['UnitSimplify', ['Quantity', 3, ['Divide', 'dB', 's']]]).toString()
    ).toBe('3 dB/s');
  });
});

describe('Information and data rates', () => {
  test('information is independent of frequency, ratios and currency', () => {
    expect(
      engine.expr(['UnitDimension', { str: 'MiB/s' }]).evaluate().json
    ).toEqual(['List', 0, 0, -1, 0, 0, 0, 0, 0, 1]);
    expect(convertCompoundUnit(1, ['Divide', 'B', 's'], 'Hz')).toBeNull();
    expect(areCompatibleUnits('bit', 'percent')).toBe(false);
    expect(areCompatibleUnits('bit', 'USD')).toBe(false);
    expect(isDimensionless(getUnitDimension('B')!)).toBe(false);
  });

  test('decimal and binary multiples are case sensitive', () => {
    expect(convertUnit(1, 'B', 'bit')).toBe(8);
    expect(convertUnit(1, 'MB', 'B')).toBe(1000000);
    expect(convertUnit(1, 'MiB', 'B')).toBe(1048576);
    expect(convertUnit(1, 'Kibit', 'bit')).toBe(1024);
    expect(convertUnit(1, 'kbit', 'bit')).toBe(1000);
    expect(convertUnit(1, 'dB', 'B')).toBeNull();
    for (const name of ['mB', 'KB', 'Kim', 'kMiB'])
      expect(getUnitDimension(name)).toBeNull();
  });

  test('large binary multiples keep every bit', () => {
    expect(exactUnitConversion('YiB', 'bit')?.factor).toEqual([2n ** 83n, 1n]);
    expect(
      engine
        .expr(['UnitConvert', ['Quantity', 1, 'EiB'], 'B'])
        .evaluate()
        .toString()
    ).toBe('1152921504606846976 B');
  });
});
