import { ComputeEngine } from '../../src/compute-engine';
import { epsilValueText } from '../../src/cli/format';
import { executeEpsil } from '../../src/epsil';

// A quantity whose magnitude is a constant expression with a float
// (`2.5 / pi`) keeps that magnitude unevaluated. Its comparison with another
// quantity is decided by the numeric approximation of the magnitude, so
// `sort` of a list with such a quantity sorts it.

function evaluate(source: string): string {
  const result = executeEpsil(new ComputeEngine(), source);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return epsilValueText(result.value);
}

describe('CE-3710: order of a quantity with a float constant magnitude', () => {
  test('the witness as written', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `[
  quantity(2.5 / pi, m) < 1 m,
  quantity(2 / pi, m) < 1 m,
  2.5 / pi < 1,
  sort([quantity(2.5 / pi, m), 0.5 m, 2 m]),
]`
    );
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
      []
    );
    expect(result.value.json).toEqual([
      'List',
      'True',
      'True',
      'True',
      [
        'List',
        ['Quantity', 0.5, 'm'],
        ['Quantity', ['Divide', 2.5, 'Pi'], 'm'],
        ['Quantity', 2, 'm'],
      ],
    ]);
  });

  test.each([
    ['quantity(2.5 / pi, m) > 79 cm', 'true'],
    ['quantity(2.5 / pi, m) < 80 cm', 'true'],
    ['max([quantity(2.5 / pi, m), 0.5 m, 2 m])', '2 m'],
    ['min([quantity(2.5 / pi, m), 0.5 m, 2 m])', '0.5 m'],
  ])('%s', (source, expected) => {
    expect(evaluate(source)).toBe(expected);
  });
});
