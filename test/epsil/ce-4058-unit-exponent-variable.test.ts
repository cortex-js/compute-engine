import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string) {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.json;
}

const M_N = ['Power', 'm', 'n'];

describe('CE-4058: A UNIT WITH A VARIABLE AS ITS EXPONENT', () => {
  test('the witness: a later value of the variable does not change the unit', () => {
    expect(
      run(`let n = 2
let a = quantity(2, m^n)
n = 3
unitConvert(a, "cm^3")`)
    ).toEqual(['UnitConvert', 'a', ['Power', 'cm', 3]]);
  });

  test('the witness: the target unit does not read the variable', () => {
    expect(run('let n = 2\nunitConvert(2 km^2, m^n)')).toEqual([
      'UnitConvert',
      ['Quantity', 2, ['Power', 'km', 2]],
      M_N,
    ]);
  });

  // The result is the same with a value for `n` and without one.
  test.each([
    'unitConvert(2 km^2, m^n)',
    'unitConvert(quantity(2, m^n), "cm^2")',
    'quantity(2, m^n) + quantity(3, m^2)',
    'quantity(2, m^n) * quantity(3, m)',
    'quantity(2, m^n) == quantity(2, m^2)',
    'quantity(2, m^n) < quantity(3, m^2)',
    'isCompatibleUnit(m^n, m^2)',
    'unitDimension(m^n)',
    'unitDimension(kg/m^n)',
    'unitDimension(root(m, n))',
  ])('%s does not depend on the value of n', (source) => {
    expect(run(`let n = 2\n${source}`)).toEqual(run(source));
  });

  test('`Evaluate` reads the variable once', () => {
    expect(
      run(`let n = 2
let a = quantity(2, Evaluate(m^n))
n = 3
unitConvert(a, "cm^2")`)
    ).toEqual(['Quantity', 20000, ['Power', 'cm', 2]]);
  });

  test.each([
    ['m^(-2)', -2],
    ['m^(1/2)', 0.5],
    ['"m^(1/2)"', 0.5],
    ['m^0.5', 0.5],
    ['m^(1+1)', 2],
    ['m^sqrt(2)', Math.SQRT2],
    ['root(m, 2)', 0.5],
  ])('unitDimension(%s): an exponent with no symbol is read', (unit, exp) => {
    expect(run(`unitDimension(${unit})`)).toEqual([
      'List',
      exp,
      ...Array(8).fill(0),
    ]);
  });
});
