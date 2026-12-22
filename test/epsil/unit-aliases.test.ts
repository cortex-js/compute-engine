import { ComputeEngine } from '../../src/compute-engine';
import { UNIT_ALIASES } from '../../src/compute-engine/numerics/unit-aliases';
import { getUnitDimension } from '../../src/compute-engine/numerics/unit-data';
import { epsilValueText } from '../../src/cli/format';
import {
  epsilCompletions,
  executeEpsil,
  formatEpsil,
  parseEpsil,
  serializeEpsil,
} from '../../src/epsil';

function evaluate(source: string, ce = new ComputeEngine()) {
  const result = executeEpsil(ce, source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return result.value;
}

describe('Unit aliases at the input boundary', () => {
  const ce = new ComputeEngine();

  test.each(Object.entries(UNIT_ALIASES))('%s means %s', (alias, target) => {
    expect(getUnitDimension(alias)).toBeNull();
    const literal = '2 ' + alias;
    const canonical = `std::quantity(2, "${target}")`;
    const expected = evaluate(canonical, ce).json;
    const [tree, errors] = parseEpsil(literal);
    expect(errors).toEqual([]);
    expect(serializeEpsil(tree)).toBe(canonical);
    expect(formatEpsil(literal)).toMatchObject({ ok: true, text: literal + '\n' });
    for (const source of [literal, `quantity(2, ${alias})`, `quantity(2, "${alias}")`])
      expect(evaluate(source, ce).json).toEqual(expected);

    const latex = ce.parse(`2\\mathrm{${alias}}`);
    expect(latex.evaluate().json).toEqual(expected);
    expect(ce.parse(latex.latex).evaluate().json).toEqual(expected);
    expect(ce.parse(ce.symbol(alias).latex).json).toEqual(alias);
    expect(ce.parse(ce.string(alias).latex).json).toEqual("'" + alias + "'");
  });

  test.each([
    ['-10 degC + 5 deltaK', '-5 degC'],
    ['-10 degC - 2 degC', '-12 deltaK'],
    ['1 deltaK * (1 / 1 deltaF)', '9/5'],
    ['20 degC + 5 deltaF', 'quantity(205/9, degC)'],
    ['18 deltaF + 20 degC', '30 degC'],
    ['68 degF + 5 deltaC', '77 degF'],
    ['unitConvert(18 deltaF)', '10 deltaK'],
    ['unitConvert(1 deltaF/s, "deltaK/s")', 'quantity(5/9, deltaK/s)'],
    ['unitConvert(1 MiB, MB)', '1.048576 MB'],
    ['unitConvert(100 Mbit/s, "MB/s")', '12.5 MB/s'],
    ['1 GiB / (128 MiB/s)', '8 s'],
    ['unitConvert(2 inches, "cm")', '5.08 cm'],
    ['unitConvert(60 mph, "km/h")', '96.56064 km/h'],
    ['unitConvert(1 rpm, "deg/s")', '6 deg/s'],
    ['unitConvert(1 litre, ml)', '1000 mL'],
    ['unitConvert(1 km, unit: metres)', '1000 m'],
    ['unitConvert(1 mi/h, "mph")', '1 mi/h'],
    ['std::unitConvert(1 mi/h, mph)', '1 mi/h'],
    ['quantity(2, unit: mph)', '2 mi/h'],
    ['quantity(2, miles/hour)', '2 mi/h'],
    ['std::quantity(2, "miles/hour")', '2 mi/h'],
    ['isCompatibleUnit("inches", feet)', 'true'],
    ['unitDimension(mph)', '[1,0,-1,0,0,0,0,0,0]'],
    ['2 mph^2', '2 mi^2/h^2'],
    ['quantity(2, mph^2)', '2 mi^2/h^2'],
    ['quantity(2, "mph^2")', '2 mi^2/h^2'],
    ['unitConvert(1 mi/mph, "hours")', '1 h'],
    ['unitConvert(1 mi/h, "miles/hours")', '1 mi/h'],
    ['1 foot + 12 inches', '2 ft'],
    ['1 hour / 60 minutes', '1'],
    ['1 ms', '1 ms'],
    ['quantity(1, "Ω")', '1 Ω'],
    ['quantity(1, "Å")', '1 Å'],
    ['2 in [1, 2]', 'true'],
  ])('%s', (source, expected) => {
    expect(epsilValueText(evaluate(source))).toBe(expected);
  });

  test('roles distinguish literal units, variables, strings and shadowed calls', () => {
    expect(epsilValueText(evaluate('let feet = 3\n[2feet, 2 feet]')))
      .toBe('[6,2 ft]');
    expect(evaluate('let quantity = (x, y) => y\nquantity(2, "feet")').json)
      .toEqual("'feet'");
    expect(evaluate('let mph = 3\nquantity(2, mph)').json)
      .toEqual(['Quantity', 2, ['Divide', 'mi', 'h']]);
    expect(evaluate('quantity(2, `feet`)').json).toEqual(['Quantity', 2, 'feet']);
    expect(ce.box(['Quantity', 2, 'mph']).json).toEqual(['Quantity', 2, 'mph']);
    expect(ce.box(['Quantity', 2, "'mph'"]).json).toEqual(['Quantity', 2, 'mph']);
  });

  test('the grouping of a compound alias survives both parsers', () => {
    for (const unit of ['mph^2', 'm/rpm', 'kg*mph', 'feet/second']) {
      const source = '2 ' + unit;
      const [tree] = parseEpsil(source);
      const expected = evaluate(source).json;
      expect(evaluate(serializeEpsil(tree)).json).toEqual(expected);
      expect(ce.parse(`2\\mathrm{${unit}}`).evaluate().json).toEqual(expected);
    }
  });

  test('no guesses for plurals, substrings, capitalization or regional units', () => {
    for (const word of ['ton', 'tons', 'meterss', 'Hour', 'per', 'toString'])
      expect(parseEpsil('1 ' + word)[1][0].message).toEqual(['unknown-unit', word]);
    expect(evaluate('quantity(1, "footnote")').json)
      .toEqual(['Quantity', 1, 'footnote']);
  });

  test('completions include aliases and compose a pasted prefix', () => {
    for (const [input, word] of [
      ['2 inc', 'inches'], ['2 mi/hou', 'hours'], ['2 rp', 'rpm'],
      ['2 \u2126', 'Ω'], ['2 A\u030a', 'Å'],
    ])
      expect(epsilCompletions(ce, input, input.length).items)
        .toContainEqual(expect.objectContaining({ label: word, detail: 'unit' }));
  });
});

test.each([['ΔK', 'deltaK'], ['Δ°C', 'deltaK'], ['Δ°F', 'deltaF']])(
  'interval spelling %s in a unit position', (name, canonical) => {
    const ce = new ComputeEngine();
    const expected = ['Quantity', 2, canonical];
    expect(evaluate('2 ' + name, ce).json).toEqual(expected);
    expect(evaluate(`quantity(2, "${name}")`, ce).json).toEqual(expected);
    expect(ce.parse(`2\\mathrm{${name}}`).json).toEqual(expected);
  }
);
