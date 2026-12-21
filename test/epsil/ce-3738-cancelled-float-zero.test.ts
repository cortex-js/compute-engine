import { ComputeEngine } from '../../src/compute-engine';
import { epsilValueText } from '../../src/cli/format';
import { executeEpsil } from '../../src/epsil';
import type { MathJsonExpression } from '../../src/math-json/types';

// Like terms whose float coefficients cancel give the float `0`. When another
// term of the sum has a float coefficient, the sum is numeric without it, and
// the float `0` is left out. With no such term, the float `0` stays and is
// added to the number and constant terms of the sum.

describe('CE-3738: a float 0 from cancelled like terms', () => {
  test('the witness as written', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `let J = [[-0.4 * sin(a) - 0.3 * sin(a + b), -0.3 * sin(a + b)], [0.4 * cos(a) + 0.3 * cos(a + b), 0.3 * cos(a + b)]]
[det(J), simplify(det(J))]`
    );
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
      []
    );
    expect(epsilValueText(result.value)).toBe(
      '[0.12 * sin(a + b) * cos(a) - 0.12 * sin(a) * cos(a + b),0.12 * sin(a + b) * cos(a) - 0.12 * sin(a) * cos(a + b)]'
    );
  });

  const ce = new ComputeEngine();
  const f = (s: string): MathJsonExpression => ({ num: s });
  const half = (x: string, sign = 1): MathJsonExpression => [
    'Multiply',
    sign * 0.5,
    x,
  ];

  test.each<[string, MathJsonExpression, MathJsonExpression]>([
    [
      'beside a float term',
      ['Add', half('x'), half('x', -1), ['Multiply', 0.3, 'y']],
      ['Multiply', 0.3, 'y'],
    ],
    [
      'two cancelled pairs beside a float term',
      [
        'Add',
        half('x'),
        half('x', -1),
        half('z'),
        half('z', -1),
        ['Multiply', 0.3, 'y'],
      ],
      ['Multiply', 0.3, 'y'],
    ],
    [
      'beside exact terms only, it stays',
      ['Add', half('x'), half('x', -1), 'y'],
      ['Add', 'y', f('0.0')],
    ],
    ['alone, it stays', ['Add', half('x'), half('x', -1)], f('0.0')],
    [
      'beside an integer, it is added to it',
      ['Add', half('x'), half('x', -1), 1],
      f('1.0'),
    ],
    [
      'beside a constant, it is added to it',
      ['Add', half('x'), half('x', -1), ['Multiply', 2, 'Pi']],
      f('6.283185307179586476925286'),
    ],
    [
      'a float 0 operand stays',
      ['Add', f('0.0'), ['Multiply', 0.3, 'y']],
      ['Add', ['Multiply', 0.3, 'y'], f('0.0')],
    ],
  ])('%s', (_, input, expected) => {
    const e = ce.box(input);
    expect(e.evaluate().json).toEqual(expected);
    expect(e.N().json).toEqual(expected);
    expect(e.evaluate().evaluate().json).toEqual(expected);
  });
});
