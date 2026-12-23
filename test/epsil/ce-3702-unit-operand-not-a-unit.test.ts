import { ComputeEngine } from '../../src/compute-engine';
import { epsilValueText } from '../../src/cli/format';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { describeError } from '../../src/epsil/static-diagnostics';

const unknownUnit = (unit: string, request?: string) => [
  'Error',
  [
    'ErrorCode',
    "'unknown-unit'",
    `'${unit}'`,
    ...(request ? [`'${request}'`] : []),
  ],
];

function run(source: string) {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  // The errors of the value, as the CLI describes them.
  const errors = value.operator === 'Error' ? [value] : (value.ops ?? []);
  return {
    json: value.json,
    text: epsilValueText(value),
    messages: errors
      .filter((x) => x.operator === 'Error')
      .map((x) => describeError(x.json)),
  };
}

const WORK = 'let work = 3 kN * 2 m\n';

describe('CE-3702: A UNIT OPERAND THAT IS NOT A UNIT', () => {
  test('the witness', () => {
    const { json, messages } = run(`let work = 3 kN * 2 m
[
  isCompatibleUnit(work, "J"),
  isCompatibleUnit(quantityUnit(work), "J"),
  unitDimension(quantityUnit(work)),
  isCompatibleUnit(Evaluate(quantityUnit(work)), "J"),
]`);
    const request = 'Evaluate(QuantityUnit(work))';
    expect(json).toEqual([
      'List',
      unknownUnit('work', request),
      unknownUnit('QuantityUnit(work)', request),
      unknownUnit('QuantityUnit(work)', request),
      'True',
    ]);
    expect(messages[0]).toBe(
      'unknown unit `work`. A unit operand is not evaluated: to compute the unit, write `Evaluate(quantityUnit(work))`'
    );
  });

  // A program, the request that its message names, and the program that
  // writes the request.
  test.each([
    [
      'unitDimension(quantityUnit(work))',
      'Evaluate(quantityUnit(work))',
      'unitDimension(Evaluate(quantityUnit(work)))',
      '[2,1,-2,0,0,0,0,0,0]',
    ],
    [
      'unitDimension(quantityUnit(work)/s)',
      'Evaluate(quantityUnit(work) / s)',
      'unitDimension(Evaluate(quantityUnit(work)/s))',
      '[2,1,-3,0,0,0,0,0,0]',
    ],
    [
      'unitDimension(kg * quantityUnit(work))',
      'Evaluate(kg * quantityUnit(work))',
      'unitDimension(Evaluate(kg * quantityUnit(work)))',
      '[2,2,-2,0,0,0,0,0,0]',
    ],
    // The operand is a quantity.
    [
      'isCompatibleUnit(3 kN * 2 m, "J")',
      'Evaluate(quantityUnit(3 kN * 2 m))',
      'isCompatibleUnit(Evaluate(quantityUnit(3 kN * 2 m)), "J")',
      'true',
    ],
    [
      'isCompatibleUnit(work / (2 s), "W")',
      'Evaluate(quantityUnit(work / 2 s))',
      'isCompatibleUnit(Evaluate(quantityUnit(work / 2 s)), "W")',
      'true',
    ],
    [
      'unitDimension(work^2)',
      'Evaluate(quantityUnit(work^2))',
      'unitDimension(Evaluate(quantityUnit(work^2)))',
      '[4,2,-4,0,0,0,0,0,0]',
    ],
    [
      'unitDimension(work + 2 J)',
      'Evaluate(quantityUnit(work + 2 J))',
      'unitDimension(Evaluate(quantityUnit(work + 2 J)))',
      '[2,1,-2,0,0,0,0,0,0]',
    ],
    [
      'unitDimension(unitConvert(6 km, "m"))',
      'Evaluate(quantityUnit(unitConvert(6 km, m)))',
      'unitDimension(Evaluate(quantityUnit(unitConvert(6 km, m))))',
      '[1,0,0,0,0,0,0,0,0]',
    ],
    [
      'let qs = [3 m]; unitDimension(qs[1])',
      'Evaluate(quantityUnit(qs[1]))',
      'let qs = [3 m]; unitDimension(Evaluate(quantityUnit(qs[1])))',
      '[1,0,0,0,0,0,0,0,0]',
    ],
    [
      'unitDimension(unitSimplify("J"))',
      'Evaluate(unitSimplify("J"))',
      'unitDimension(Evaluate(unitSimplify("J")))',
      '[2,1,-2,0,0,0,0,0,0]',
    ],
    [
      'let a = 6 m; let b = 3 m; unitDimension(a^2 / b)',
      'Evaluate(quantityUnit(a^2 / b))',
      'let a = 6 m; let b = 3 m; unitDimension(Evaluate(quantityUnit(a^2 / b)))',
      '[1,0,0,0,0,0,0,0,0]',
    ],
    [
      'unitDimension(unitConvert(6 km, "m") / (2 s))',
      'Evaluate(quantityUnit(unitConvert(6 km, m) / 2 s))',
      'unitDimension(Evaluate(quantityUnit(unitConvert(6 km, m) / 2 s)))',
      '[1,0,-1,0,0,0,0,0,0]',
    ],
    // The quantity to convert has no value.
    [
      'unitConvert(q, quantityUnit(work))',
      'Evaluate(quantityUnit(work))',
      'unitConvert(q, Evaluate(quantityUnit(work)))',
      'UnitConvert(q, Evaluate(QuantityUnit(work)))',
    ],
    [
      'unitConvert(6 km, quantityUnit(2 m))',
      'Evaluate(quantityUnit(2 m))',
      'unitConvert(6 km, Evaluate(quantityUnit(2 m)))',
      '6000 m',
    ],
    [
      'quantity(2, 3 m)',
      'Evaluate(quantityUnit(3 m))',
      'quantity(2, Evaluate(quantityUnit(3 m)))',
      '2 m',
    ],
    [
      'let us = ["J"]; quantity(2, us[1])',
      'Evaluate(us[1])',
      'let us = ["J"]; quantity(2, Evaluate(us[1]))',
      '2 J',
    ],
    [
      'let d = {u: "J"}; quantity(2, d.u)',
      'Evaluate(d.u)',
      'let d = {u: "J"}; quantity(2, Evaluate(d.u))',
      '2 J',
    ],
    [
      'function f(p) { unitDimension(p) }; f("N")',
      'Evaluate(p)',
      'function f(p) { unitDimension(Evaluate(p)) }; f("N")',
      '[1,1,-2,0,0,0,0,0,0]',
    ],
    [
      'function f(p) { unitDimension(p) }; f(work)',
      'Evaluate(quantityUnit(p))',
      'function f(p) { unitDimension(Evaluate(quantityUnit(p))) }; f(work)',
      '[2,1,-2,0,0,0,0,0,0]',
    ],
  ])('%s names %s', (source, request, corrected, expected) => {
    const { messages } = run(WORK + source);
    expect(messages).toHaveLength(1);
    expect(messages[0]).toMatch(/^unknown unit /);
    expect(messages[0].endsWith(`write \`${request}\``)).toBe(true);
    const result = run(WORK + corrected);
    expect(result.messages).toEqual([]);
    expect(result.text).toBe(expected);
  });

  test.each([
    ['unitDimension(foo)', 'foo'],
    ['unitDimension("foo")', 'foo'],
    ['unitDimension(km/foo)', 'foo'],
    ['unitDimension(5)', '5'],
    ['unitDimension(m^n)', 'm^n'],
    ['unitDimension([m, s])', '[m,s]'],
    ['let n = 2\nunitDimension(n)', 'n'],
    ['let b = true\nunitDimension(b)', 'b'],
    ['unitDimension(true)', 'true'],
    // The ratio of two lengths is a number.
    ['let d = 6 m\nlet r = 3 m\nunitDimension(d/r)', 'r'],
    ['unitDimension(-m)', '-m'],
    ['unitDimension({a: 1})', '{"a": 1}'],
    // The request is written already.
    ['let u = "foo"\nunitDimension(Evaluate(u))', 'foo'],
  ])('%s gives no request', (source, unit) => {
    const { json, messages } = run(source);
    expect(json).toEqual(unknownUnit(unit));
    expect(messages).toEqual([`unknown unit \`${unit}\``]);
  });

  test('a name in a unit operand is still a unit', () => {
    expect(run('let t = 3 kN * 2 m\nisCompatibleUnit(t, "J")').text).toBe(
      'false'
    );
    expect(run('let u = "J"\nquantity(2, foo)').text).toBe('2 foo');
    expect(run('unitDimension(m/m)').text).toBe('[0,0,0,0,0,0,0,0,0]');
  });

  test('the error is the value of an expression that contains the call', () => {
    expect(
      run(WORK + '3 * quantity(2, quantityUnit(work))').messages
    ).toHaveLength(1);
    expect(
      run(WORK + 'quantity(2, quantityUnit(work)) + 3 J').messages
    ).toHaveLength(1);
  });
});

describe('CE-3702: MATHJSON AND LATEX', () => {
  const call = ['QuantityUnit', ['Quantity', 6, 'J']];
  const error = unknownUnit('QuantityUnit(6 J)', 'Evaluate(QuantityUnit(6 J))');

  test.each([
    [['UnitDimension', call]],
    [['IsCompatibleUnit', 'J', call]],
    [['UnitConvert', ['Quantity', 6, 'J'], call]],
    [['Quantity', 6, call]],
    [['UnitConvert', 'q', call]],
  ])('%j, synchronous and asynchronous', async (input) => {
    const ce = new ComputeEngine();
    expect(ce.box(input as any).evaluate().json).toEqual(error);
    expect((await ce.box(input as any).evaluateAsync()).json).toEqual(error);
  });

  test('an error in a unit operand is not replaced', () => {
    const ce = new ComputeEngine();
    const value = ce.box(['UnitDimension', ['Error', "'x'"]]).evaluate();
    expect(value.operator).toBe('Error');
    expect(JSON.stringify(value.json)).not.toContain('unknown-unit');
  });

  test.each([
    ['UnitDimension', '\\mathrm{km}', '[1,0,0,0,0,0,0,0,0]'],
    ['UnitDimension', '(m)', '[1,0,0,0,0,0,0,0,0]'],
    ['UnitDimension', 'm s', '[1,0,1,0,0,0,0,0,0]'],
    ['UnitDimension', '\\mathrm{m/m}', '[0,0,0,0,0,0,0,0,0]'],
    ['IsCompatibleUnit', '\\mathrm{km}, \\mathrm{mi}', 'True'],
  ])('%s(%s)', (operator, args, expected) => {
    const ce = new ComputeEngine();
    const expr = ce.parse(`\\operatorname{${operator}}(${args})`);
    expect(expr.evaluate().toString()).toBe(expected);
  });
});
