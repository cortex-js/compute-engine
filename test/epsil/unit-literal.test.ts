import { ComputeEngine } from '../../src/compute-engine';
import { unitRegistrySymbols } from '../../src/compute-engine/numerics/unit-data';
import { epsilValueText } from '../../src/cli/format';
import {
  checkEpsil,
  epsilCompletions,
  epsilDefinition,
  epsilHover,
  executeEpsil,
  formatEpsil,
  parseEpsil,
  serializeEpsil,
} from '../../src/epsil';
import { epsilHighlightTokens } from '../../src/epsil-highlight';

function evaluate(source: string): string {
  const result = executeEpsil(new ComputeEngine(), source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return epsilValueText(result.value);
}

describe('Space-separated quantity literals', () => {
  test.each([
    ['2 m', '2 m'],
    ['2.1e-3\tkg', '0.0021 kg'],
    ['-2\u2009m', '-2 m'],
    ['2 m + 30 cm', '2.3 m'],
    ['2 m / 2 s', '1 m/s'],
    // CE-3866: the ratio, the sum and the conversion of exact times
    ['[(165 min) / (1 h), (90 min) / (1 h), (3 h) / (30 min)]', '[11/4,3/2,6]'],
    [
      'let t = 2 h + 5 min\n[t, unitConvert(t, min), unitConvert(185 min, h)]',
      '[quantity(25/12, h),125 min,quantity(37/12, h)]',
    ],
    ['unitConvert(2 h + 5 min, min) == 125 min', 'true'],
    // CE-3920: the conversion of an exact angle
    [
      '[quantity(Pi / 4, rad) |> deg, unitConvert(quantity(Pi, rad), deg), unitConvert(180 deg, rad)]',
      '[45 deg,180 deg,quantity(pi, rad)]',
    ],
    ['unitConvert(36 km/h, "m/s")', '10 m/s'],
    ['unitConvert(5 mi)', '8.04672 km'],
    ['unitConvert(6 ft)', '1.8288 m'],
    ['unitConvert(12 inches)', '30.48 cm'],
    ['unitConvert(60 mph)', '96.56064 km/h'],
    ['unitConvert(1 lb)', '0.45359237 kg'],
    ['unitConvert(32 degF)', '0 degC'],
    ['unitConvert(1 galImp)', '4.54609 L'],
    ['unitConvert(1 ft*yd)', '0.27870912 m^2'],
    ['unitConvert(2500 mAh)', '2500 mAh'],
    ['unitConvert(5 mi, unit: ft)', '26400 ft'],
    ['unitConvert(quantity: 5 mi)', '8.04672 km'],
    ['let distance = 5 mi\nunitConvert(distance)', '8.04672 km'],
    ['unitConvert(quantity(x, mi))', 'quantity(1.609344 * x, km)'],
    ['unitConvert(1 MWh, "kWh")', '1000 kWh'],
    ['unitConvert(2500 mAh, Ah)', '2.5 Ah'],
    ['unitConvert(2500 mAh * 4 V, Wh)', '10 Wh'],
    ['unitConvert(2 Wh/h, W)', '2 W'],
    ['1 Wh == 3600 J', 'true'],
    ['1 Ah == 3600 C', 'true'],
    ['1 kWh / 1000 Wh', '1'],
    ['1 Ah / 1000 mAh', '1'],
    ['isCompatibleUnit(Wh, Ah)', 'false'],
    ['isCompatibleUnit(mAh, mA)', 'false'],
    ['isCompatibleUnit(lb, lbf)', 'false'],
    ['isCompatibleUnit(kg, kgf)', 'false'],
    ['unitConvert(1 lb, kg)', '0.45359237 kg'],
    ['unitConvert(1 lbf / 1 lb, "m/s^2")', '9.80665 m/s^2'],
    ['unitConvert(1 kgf / 1 kg, "m/s^2")', '9.80665 m/s^2'],
    ['unitConvert(1 lbf/inch^2, psi)', '1 psi'],
    ['unitConvert(1 psi, "lbf/in^2")', '1 lbf/in^2'],
    ['unitConvert(550 ft*lbf/s, hp)', '1 hp'],
    ['1 kgf > 1 lbf', 'true'],
    ['unitConvert(1 gallon, "flOzUS")', '128 flOzUS'],
    ['unitConvert(1 cup, flOzUS)', '8 flOzUS'],
    ['unitConvert(1 galImp, L)', '4.54609 L'],
    ['unitConvert(1 gal, L)', '3.785411784 L'],
    ['unitConvert(16 oz, lb)', '1 lb'],
    ['isCompatibleUnit(oz, flOzUS)', 'false'],
    ['1 galImp > 1 gal', 'true'],
    ['1 gal / 8 flOzUS', '16'],
    ['unitConvert(1000 mrad, rad)', '1 rad'],
    ['unitConvert(1 rad, "mrad")', '1000 mrad'],
    ['sin(quantity(500 * pi, mrad))', '1'],
    ['1 rad / 1 mrad', '1000'],
    ['unitConvert(1 kDa, Da)', '1000 Da'],
    ['unitConvert(1000 Da, kDa)', '1 kDa'],
    ['1 kDa == 1000 Da', 'true'],
    ['isCompatibleUnit(kDa, mrad)', 'false'],
    ['unitConvert(20 degC, "degF")', '68 degF'],
    ['3 kg*m/s^2', '3 kg⋅m/s^2'],
    ['9.81 m/s²', '9.81 m/s^2'],
    ['2 m^-2', '2 m^-2'],
    ['2 m^2', '2 m^2'],
    ['2 m**2', '2 m^2'],
    ['2 m**-2', '2 m^-2'],
    ['9.81 m*s^-2', '9.81 m/s^2'],
    ['8.314 J/(mol*K^-1)', '8.314 J⋅K/mol'],
    ['2 m^1_0', '2 m^10'],
    ['2 m ** 2', '4 m^2'],
    ['1e3 m', '1000 m'],
    ['(2 m)^2', '4 m^2'],
    ['2 m ^ 2', '4 m^2'],
    ['let m = 5\n[2m, 2 * m, 2 m]', '[10,10,2 m]'],
    ['let quantity = 5\n2 min', '2 min'],
    ['let h = 2\n36 km / h', '18 km'],
    ['quantity(2, "in")', '2 in'],
  ])('%s evaluates and survives serialization', (source, expected) => {
    expect(evaluate(source)).toBe(expected);
    expect(evaluate(serializeEpsil(parseEpsil(source)[0]))).toBe(expected);
  });

  // `205/9 degC` is 205 divided by `9 degC`
  test.each([
    [
      '[20 degC + 5 deltaF, 205/9 degC, quantity(205/9, degC)]',
      '[quantity(205/9, degC),quantity(4100/5643, K^-1),quantity(205/9, degC)]',
    ],
    ['quantity(-1/2, m)', 'quantity(-1/2, m)'],
    ['quantity(sqrt(2)/2, m/s^2)', 'quantity(sqrt(2)/2, m/s^2)'],
    ['quantity(1 + 10^(-16), m)', 'quantity(10000000000000001/1e+16, m)'],
    ['x + quantity(3/2, m)', 'x + quantity(3/2, m)'],
    ['quantity(3/2, m)^x', 'quantity(3/2, m)^x'],
    ['-2.5 m', '-2.5 m'],
  ])('CE-3714: the printed value of %s reads as that value', (source, text) => {
    expect(evaluate(source)).toBe(text);
    const value = (s: string) =>
      executeEpsil(new ComputeEngine(), s).value.json;
    expect(value(text)).toEqual(value(source));
  });

  test.each([
    ['3 N * 2 m', '6 N⋅m'],
    ['3 N * 2 m / (4 K)', 'quantity(3/2, N⋅m/K)'],
    ['8.314 J/(mol*K)', '8.314 J/(K⋅mol)'],
    ['quantity(3/2, "J/(mol*K)")', 'quantity(3/2, J/(K⋅mol))'],
    ['1 / (2 m * 2 s)', 'quantity(1/4, m^-1⋅s^-1)'],
    ['[2 m^2*s^2/kg, 1/2 * 3 N*m]', '[2 m^2⋅s^2/kg,quantity(3/2, N⋅m)]'],
    ['quantity(1/2, m^(3/2)*s)', 'quantity(1/2, s⋅m^(3/2))'],
    ['quantity(1/2, sqrt(Hz*m))', 'quantity(1/2, sqrt(Hz)⋅sqrt(m))'],
    ['2 Ω * 3 m', '6 m⋅Ω'],
  ])('CE-4068: the printed value of %s reads as that value', (source, text) => {
    expect(evaluate(source)).toBe(text);
    const value = (s: string) =>
      executeEpsil(new ComputeEngine(), s).value.json;
    expect(value(text)).toEqual(value(source));
    expect(formatEpsil(text)).toMatchObject({ ok: true });
  });

  // A reciprocal has negative exponents, because a unit literal starts with a
  // name. A power in a unit literal is an integer, so a unit with another
  // power is written in a call.
  test.each([
    ['0.5 / (2 m * 1 s)', '0.25 m^-1⋅s^-1'],
    ['quantity(2, "m^(3/2)")', 'quantity(2, m^(3/2))'],
    ['quantity(2, sqrt(Hz))', 'quantity(2, sqrt(Hz))'],
    ['quantity(2, "1/(s*m)^2")', '2 m^-2⋅s^-2'],
    ['quantity(2, 1/(µm*Ω))', '2 µm^-1⋅Ω^-1'],
    ['quantity(2, 1/(m*s))^x', '(2 m^-1⋅s^-1)^x'],
    ['quantity(2, m^0.5)', 'quantity(2, m^0.5)'],
    ['quantity(2, 1/(m*sqrt(s)))', 'quantity(2, 1/(m⋅sqrt(s)))'],
    ['quantity(2, m^2/sqrt(s))', 'quantity(2, m^2/sqrt(s))'],
    ['quantity(1/2, m*root(Hz, 3))', 'quantity(1/2, m⋅root(Hz, 3))'],
    ['quantity(2, m^i)', 'quantity(2, m^(i))'],
    ['quantity(2, m^(1+i)*s^(2+i))', 'quantity(2, m^((1 + i))⋅s^((2 + i)))'],
    ['sqrt(4 inches)', 'quantity(2, sqrt(inch))'],
    ['quantity(1/2, inch*µm/min)', 'quantity(1/2, inch⋅µm/min)'],
    ['sqrt(2 m)', 'quantity(sqrt(2), sqrt(m))'],
    ['quantity(1 + pi, sqrt(m))', 'quantity(1 + pi, sqrt(m))'],
    ['quantity(2, sqrt(Hz))^x', 'quantity(2, sqrt(Hz))^x'],
    ['x - quantity(2, sqrt(Hz))', 'x + quantity(-2, sqrt(Hz))'],
    ['x * quantity(2, sqrt(Hz))', 'quantity(2x, sqrt(Hz))'],
  ])('CE-4257: the printed value of %s reads as that value', (source, text) => {
    expect(evaluate(source)).toBe(text);
    const value = (s: string) =>
      executeEpsil(new ComputeEngine(), s).value.json;
    expect(value(text)).toEqual(value(source));
    expect(formatEpsil(text)).toMatchObject({ ok: true });
  });

  // Easy to read, and not a literal: `in` is the membership operator, and
  // Epsil has no `±`.
  test.each([
    ['quantity(2, "in")', '2 in'],
    ['quantity(measurement(5.1, 0.2), cm)', '(5.10 ± 0.20) cm'],
  ])('CE-4068: %s keeps its printed form', (source, text) => {
    expect(evaluate(source)).toBe(text);
  });

  // A unit follows only a decimal number: `pi m` is an error.
  test.each([
    ['quantity(sqrt(2), m)', 'quantity(sqrt(2), m)'],
    ['quantity(3sqrt(2), m)', 'quantity(3sqrt(2), m)'],
    ['quantity(pi, m)', 'quantity(pi, m)'],
    ['quantity(1 + pi, m)', 'quantity(1 + pi, m)'],
    ['quantity(-pi, degC)', 'quantity(-pi, degC)'],
    ['quantity(x, m/s^2)', 'quantity(x, m/s^2)'],
    ['quantity(oo, m)', 'quantity(+oo, m)'],
    ['quantity(NaN, m)', 'quantity(NaN, m)'],
    ['quantity(2i, m)', 'quantity(2i, m)'],
    ['quantity(pi, inch)', 'quantity(pi, inch)'],
    ['x - quantity(pi, m)', 'x + quantity(-pi, m)'],
    ['[quantity(pi, m), 3 m]', '[quantity(pi, m),3 m]'],
    ['-5 degC', '-5 degC'],
    ['1e30 m', '1e+30 m'],
    ['-1.5e-9 m', '-1.5e-9 m'],
  ])('CE-4637: the printed value of %s reads as that value', (source, text) => {
    expect(evaluate(source)).toBe(text);
    const run = (s: string) => executeEpsil(new ComputeEngine(), s);
    const again = run(text);
    expect(again.diagnostics).toEqual([]);
    expect(again.value.json).toEqual(run(source).value.json);
  });

  test.each([
    ['2 N⋅m^2/kg^2', '2 N⋅m^2/kg^2'],
    ['quantity(3/2, (N⋅m)^2)', 'quantity(3/2, N^2⋅m^2)'],
    ['quantity(3/2, sqrt(Hz⋅m))', 'quantity(3/2, sqrt(Hz)⋅sqrt(m))'],
    ['quantity(1, root(m⋅s, 3))', 'quantity(1, root(m, 3)⋅root(s, 3))'],
    ['quantity(1, root(m, 3)⋅s)', 'quantity(1, s⋅root(m, 3))'],
    ['quantity(1, s⋅root(m, 3))', 'quantity(1, s⋅root(m, 3))'],
    ['quantity(2, "N⋅m")', '2 N⋅m'],
    ['quantity(2, "meters⋅s")', '2 m⋅s'],
    ['6 J |> "N⋅m"', '6 N⋅m'],
    ['std::quantity(3/2, N⋅m)', 'quantity(3/2, N⋅m)'],
    ['unitConvert(6 J, N⋅m)', '6 N⋅m'],
    ['unitConvert(quantity: 6 J, unit: N⋅m)', '6 N⋅m'],
    ['isCompatibleUnit(N⋅m, J)', 'true'],
    ['unitDimension(N⋅m)', '[2,1,-2,0,0,0,0,0,0]'],
  ])('CE-4068: a dot between two units is a product in %s', (source, text) =>
    expect(evaluate(source)).toBe(text)
  );

  // `[1, 2]⋅[3, 4]` could mean the inner product, which `*` does not give.
  test.each([
    'let N = 2\nlet m = 3\nN⋅m',
    '[1, 2]⋅[3, 4]',
    'quantity(a⋅b, m)',
    'quantity((a⋅b), m)',
    'quantity(2, f(a⋅b))',
    'quantity(2, [m⋅s])',
    'quantity(2, [1,2]⋅[3,4])',
    'quantity(2, (m, s)⋅(m, s))',
    'quantity(2, m)⋅m',
    'f(N⋅m)',
    '2 N ⋅ m',
    '2 N⋅',
    '6 J |> N⋅m',
  ])('CE-4068: a dot in another place is an error in %s', (source) => {
    const [, errors] = parseEpsil(source);
    expect(errors.map((d) => d.message)).toContainEqual([
      'unexpected-symbol',
      '⋅',
    ]);
  });

  test('CE-4068: a dot in a call of a function of the program is an error', () => {
    const vectors = 'let N = [1, 2]\nlet m = [3, 4]\n';
    const run = (call: string) =>
      executeEpsil(
        new ComputeEngine(),
        `${vectors}function quantity(a, b) { b }\n${call}`
      );
    expect(run('quantity(2, N*m)').value.toString()).toBe('[3,8]');
    for (const call of [
      'quantity(2, N⋅m)',
      'quantity(2, (N)⋅(m))',
      'quantity(2, (N /* factor */)⋅m)',
    ])
      expect(run(call).value.toString()).toBe(
        'Error("unexpected-symbol", "⋅")'
      );
    expect(
      executeEpsil(new ComputeEngine(), 'x.quantity(3, a⋅b)').value.toString()
    ).toContain('unexpected-symbol');
    // A dot in a comment is not an operator.
    expect(evaluate('let c = 2\nquantity(c /* ⋅ */ * 2, m)')).toBe('4 m');
  });

  test('CE-4068: diagnostics, formatting and editor support of a dot', () => {
    expect(parseEpsil('2 N⋅zz')[1]).toMatchObject([
      { message: ['unknown-unit', 'zz'], range: [4, 6] },
    ]);
    for (const [source, start] of [
      ['2 m/s⋅s', 5],
      ['2 J/(mol⋅K)⋅s', 11],
    ] as const)
      expect(parseEpsil(source)[1]).toMatchObject([
        { message: ['ambiguous-unit'], range: [start, start + 1] },
      ]);
    expect(formatEpsil('[3 N⋅m+1 N⋅m,quantity(3/2,N⋅m/K)]')).toMatchObject({
      ok: true,
      text: '[3 N⋅m + 1 N⋅m, quantity(3 / 2, N⋅m/K)]\n',
    });
    const dotStyles = (source: string) =>
      epsilHighlightTokens(source)
        .filter((t) => source.slice(t.start, t.end) === '⋅')
        .map((t) => t.style);
    expect(dotStyles('2 N⋅m + quantity(3/2, N⋅m)')).toEqual([
      'operator',
      'operator',
    ]);
    expect(dotStyles('  N⋅m/K)')).toEqual(['operator']);
    expect(
      epsilCompletions(new ComputeEngine(), '36 N⋅', 5).items
    ).toContainEqual(expect.objectContaining({ label: 'm', detail: 'unit' }));
  });

  test.each([
    ['2 µm/s', '2 µm/s'],
    ['2 V/Ω', '2 V/Ω'],
    ['quantity(2, "Ω*m")', '2 m⋅Ω'],
    ['6 m/s |> µm/s', '6000000 µm/s'],
    ['unitConvert(6 m/s, "µm/s")', '6000000 µm/s'],
  ])('a compound unit can hold a name that is not ASCII: %s', (source, text) =>
    expect(evaluate(source)).toBe(text)
  );

  // The name of a unit is not a use of a variable that a later statement
  // declares.
  test.each([
    ['let a = 2 m\nlet m = 3\na', '2 m'],
    ['let a = 2 m\nlet m = 3\nm = 5\na * m', '10 m'],
    ['let a = 2 m/s^2\nlet m = 3\nlet s = 4\n(a, m, s)', '(2 m/s^2, 3, 4)'],
    ['let a = 14 psi\nlet psi = 0.5\n(a, psi)', '(14 psi, 0.5)'],
    ['do { let a = 2 m; let m = 3; (a, m) }', '(2 m, 3)'],
    ['function f(x) { let a = 2 m; let m = x; (a, m) }\nf(4)', '(2 m, 4)'],
    ['let a = match 2 { x => x * 1 m }\nlet m = 3\n(a, m)', '(2 m, 3)'],
    ['let a = quantity(2, m)\nlet m = 3\n(a, m)', '(2 m, 3)'],
    ['let a = unitConvert(200 cm, m)\nlet m = 3\n(a, m)', '(2 m, 3)'],
    ['let a = 200 cm |> "m"\nlet m = 3\n(a, m)', '(2 m, 3)'],
    ['let a = isCompatibleUnit(m, s)\nlet m = 3\n(a, m)', '(false, 3)'],
    ['let a = unitDimension(m)[1]\nlet m = 3\n(a, m)', '(1, 3)'],
  ])(
    'CE-3698: a unit before a variable of its name: %s',
    (source, expected) => {
      expect(evaluate(source)).toBe(expected);
      expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
    }
  );

  test.each([
    ['the magnitude', 'let a = quantity(m, s)\nlet m = 3', 'm'],
    ['a multiplier', 'let a = 2m\nlet m = 3', 'm'],
    ['a computed unit', 'let a = quantity(2, Evaluate(u))\nlet u = "m"', 'u'],
    ['a name after a pipe', 'let a = 200 cm |> m\nlet m = 3', 'm'],
    [
      'an argument of a function of the program',
      'function quantity(a, b) { a * b }\nlet a = quantity(2, m)\nlet m = 3',
      'm',
    ],
  ])('CE-3698: %s is a use before the declaration', (_, source, name) => {
    const { diagnostics } = checkEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => d.message[3])).toEqual([
      'read-before-declaration',
    ]);
    expect(source.slice(...(diagnostics[0].range as [number, number]))).toBe(
      name
    );
  });

  test('the unit has its own span and no symbol reference', () => {
    expect(parseEpsil('36 km/h')[0]).toMatchObject({
      fn: [
        'Program',
        {
          sourceOffsets: [0, 7],
          fn: [
            'Apply',
            { fn: ['Module', { sym: 'quantity' }] },
            { num: '36', sourceOffsets: [0, 2] },
            { str: 'km/h', sourceOffsets: [3, 7] },
          ],
        },
      ],
    });
  });

  test.each([
    ['\u2126', 'Ω'],
    ['k\u2126', 'kΩ'],
    ['\u212B', 'Å'],
    ['A\u030A', 'Å'],
    ['m/A\u030A', 'm/Å'],
    ['\u00B5s', '\u00B5s'],
    ['\u03BCs', '\u03BCs'],
  ])(
    'CE-2886: %s lowers in NFC and keeps its source spelling',
    (input, unit) => {
      const source = '1 ' + input;
      const [tree, errors] = parseEpsil(source);
      expect(errors).toEqual([]);
      expect(serializeEpsil(tree)).toBe(`std::quantity(1, "${unit}")`);
      expect(formatEpsil(source)).toMatchObject({
        ok: true,
        text: source + '\n',
      });
    }
  );

  test('CE-2886: a composed name keeps the range of the written unit', () => {
    expect(parseEpsil('1 A\u030A')[0]).toMatchObject({
      fn: [
        'Program',
        {
          sourceOffsets: [0, 4],
          fn: [
            'Apply',
            expect.anything(),
            { num: '1' },
            { str: 'Å', sourceOffsets: [2, 4] },
          ],
        },
      ],
    });
    expect(evaluate('unitConvert(1 \u2126, "ohm")')).toBe('1 ohm');
  });

  test('unit symbols, including SI prefixes, except the membership operator', () => {
    const symbols = unitRegistrySymbols();
    expect(new Set(symbols).size).toBe(symbols.length);
    const missed = symbols.filter((name) => {
      const [tree, errors] = parseEpsil('2 ' + name);
      return (
        errors.length || serializeEpsil(tree) !== `std::quantity(2, "${name}")`
      );
    });
    expect(missed).toEqual(['in']);
  });

  test.each([
    'Wh',
    'kWh',
    'MWh',
    'GWh',
    'Ah',
    'mAh',
    'lbf',
    'kgf',
    'flOzUS',
    'galImp',
    'mrad',
    'kDa',
  ])('completion, formatting and serialization preserve %s', (unit) => {
    const source = '2 ' + unit;
    const ce = new ComputeEngine();
    expect(epsilCompletions(ce, source, source.length).items).toContainEqual(
      expect.objectContaining({ label: unit, detail: 'unit' })
    );
    for (const text of [source, source + '\n'])
      expect(formatEpsil(text)).toMatchObject({
        ok: true,
        text: source + '\n',
      });
    const [tree] = parseEpsil(source);
    expect(evaluate(serializeEpsil(tree))).toBe(source);
    expect(ce.parse(`2\\mathrm{${unit}}`).json).toEqual(['Quantity', 2, unit]);
  });

  test.each([
    '2 in [1, 2]',
    '2 if true else 3',
    '2 is number',
    '[2 for n in 1..3]',
    '[2 parallel for n in 1..3]',
    '2\nm',
    '2[m]',
  ])('preserves %s', (source) => {
    const [tree, errors] = parseEpsil(source);
    expect(errors).toEqual([]);
    expect(serializeEpsil(tree)).not.toContain('quantity');
  });

  test('never crosses comments or consumes a number as a unit', () => {
    for (const source of ['2 /*comment*/ m', '2 1/2'])
      expect(parseEpsil(source)[1][0].message[0]).toBe('unexpected-symbol');
  });

  test('diagnostics point to the offending factor or operator', () => {
    expect(parseEpsil('2 m/unknown')[1]).toMatchObject([
      { message: ['unknown-unit', 'unknown'], range: [4, 11] },
    ]);
    expect(
      checkEpsil(new ComputeEngine(), '2 x').diagnostics[0].message[0]
    ).toBe('unknown-unit');
    for (const source of ['2 m/s/s', '2 m/s*s'])
      expect(parseEpsil(source)[1]).toMatchObject([
        { message: ['ambiguous-unit'], range: [5, 6] },
      ]);
  });

  test.each(['10^3 m', '10 ^ -3 m', '2 m^0.5', '2 m^n', '2 m^2^3'])(
    'ambiguous power in %s',
    (source) =>
      expect(parseEpsil(source)[1][0].message[0]).toBe('ambiguous-unit')
  );

  test.each(['2 min(3, 4)', '2 m[0]', '2 m.x'])(
    'a unit cannot take a postfix clause in %s',
    (source) =>
      expect(parseEpsil(source)[1][0].message[0]).toBe('unexpected-symbol')
  );

  test('formatting keeps only the operators inside units tight', () => {
    const source = 'let x=3 kg*m/s^2+1 kg*m/s^2\n2 m ** 2\n2 m ^ 2';
    const text = 'let x = 3 kg*m/s^2 + 1 kg*m/s^2\n2 m ** 2\n2 m ^ 2\n';
    expect(formatEpsil(source)).toMatchObject({ ok: true, text });
    expect(formatEpsil(text)).toMatchObject({ ok: true, text, changed: false });
  });

  test('editor treats the names as units, including in a denominator', () => {
    const ce = new ComputeEngine();
    const source = 'let min = 3\n2 min';
    expect(epsilHover(ce, source, source.length)).toBeNull();
    expect(epsilDefinition(ce, source, source.length)).toBeNull();
    expect(epsilCompletions(ce, '2 i', 3).items.map((x) => x.label)).toEqual([
      'inch',
      'inches',
      'if',
      'in',
      'is',
    ]);
    expect(epsilCompletions(ce, '36 km/', 6).items).toContainEqual(
      expect.objectContaining({ label: 'h', detail: 'unit' })
    );
    expect(epsilCompletions(ce, '36 km/h', 7)).toMatchObject({
      range: [6, 7],
      items: expect.arrayContaining([
        expect.objectContaining({ label: 'h', detail: 'unit' }),
      ]),
    });
    expect(epsilHighlightTokens('36 km/h').map((t) => t.style)).toEqual([
      'number',
      'atom',
      'operator',
      'atom',
    ]);
  });
});
