import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

// CE-4887: an operation with a float converts a reading in `degC` or `degF` to
// kelvin with the rounding of `UnitConvert`, so that its value is equal to the
// value of the same operation with the converted reading.

const engine = (precision?: number) => {
  const ce = new ComputeEngine();
  if (precision !== undefined) ce.precision = precision;
  return ce;
};

const evaluate = (ce: ComputeEngine, x: MathJsonExpression) =>
  ce.expr(x).evaluate().toString();

const quantity = (x: MathJsonExpression, unit: string): MathJsonExpression => [
  'Quantity',
  x,
  unit,
];

const inKelvin = (q: MathJsonExpression): MathJsonExpression => [
  'UnitConvert',
  q,
  'K',
];

describe('THE WITNESSES OF CE-4887', () => {
  test('a product at the default precision', () => {
    expect(
      evaluate(engine(), [
        'Equal',
        ['Multiply', 2, ['Quantity', 35.25, 'degF']],
        ['Multiply', 2, ['UnitConvert', ['Quantity', 35.25, 'degF'], 'K']],
      ])
    ).toBe('True');
  });

  test('a product at 15 digits', () => {
    expect(
      evaluate(engine(15), [
        'Equal',
        ['Multiply', 2, ['Quantity', 59.71, 'degC']],
        ['Multiply', 2, ['UnitConvert', ['Quantity', 59.71, 'degC'], 'K']],
      ])
    ).toBe('True');
  });

  test('a sum at 15 digits', () => {
    expect(
      evaluate(engine(15), [
        'Equal',
        ['Add', ['Quantity', 1.5, 'K'], ['Quantity', 8.86, 'degF']],
        [
          'Add',
          ['Quantity', 1.5, 'K'],
          ['UnitConvert', ['Quantity', 8.86, 'degF'], 'K'],
        ],
      ])
    ).toBe('True');
  });
});

describe('A READING AND ITS VALUE IN KELVIN GIVE EQUAL RESULTS', () => {
  type Program = (
    read: (q: MathJsonExpression) => MathJsonExpression,
    q: MathJsonExpression
  ) => MathJsonExpression;
  const programs: [string, Program][] = [
    ['2q', (read, q) => ['Multiply', 2, read(q)]],
    ['q / 3', (read, q) => ['Divide', read(q), 3]],
    ['2 / q', (read, q) => ['Divide', 2, read(q)]],
    ['q^2', (read, q) => ['Power', read(q), 2]],
    ['-q', (read, q) => ['Negate', read(q)]],
    ['q + 1.5 K', (read, q) => ['Add', read(q), quantity(1.5, 'K')]],
    [
      'q + 3.1 K + 1.5 mK',
      (read, q) => ['Add', read(q), quantity(3.1, 'K'), quantity(1.5, 'mK')],
    ],
    ['1.5 K - q', (read, q) => ['Subtract', quantity(1.5, 'K'), read(q)]],
    [
      'q + 20.3 degC',
      (read, q) => ['Add', read(q), read(quantity(20.3, 'degC'))],
    ],
    // An exact reading with a float
    [
      '1.5 K - pi degC',
      (read) => ['Subtract', quantity(1.5, 'K'), read(quantity('Pi', 'degC'))],
    ],
    ['q + 20 degF', (read, q) => ['Add', read(q), read(quantity(20, 'degF'))]],
    [
      '1.5 * 3 degF + q',
      (read, q) => [
        'Add',
        ['Multiply', 1.5, read(quantity(3, 'degF'))],
        read(q),
      ],
    ],
  ];
  const values = Array.from({ length: 12 }, (_, i) => 0.62 * (i + 1));
  const magnitudes: [string, (x: number) => MathJsonExpression][] = [
    ['real', (x) => x],
    ['complex', (x) => ['Complex', x, 1.01]],
    ['measured', (x) => ['Measurement', x, 0.5]],
  ];

  for (const precision of [15, 21]) {
    const ce = engine(precision);
    test.each(programs)(`%s at ${precision} digits`, (_name, program) => {
      const different: string[] = [];
      for (const [kind, magnitude] of magnitudes)
        for (const unit of ['degF', 'degC'])
          for (const x of values) {
            const q = quantity(magnitude(x), unit);
            const equal: MathJsonExpression = [
              'Equal',
              program((r) => r, q),
              program(inKelvin, q),
            ];
            if (evaluate(ce, equal) !== 'True')
              different.push(`${kind} ${x} ${unit}`);
          }
      expect(different).toEqual([]);
    });
  }
});

describe('CONTROLS', () => {
  test('the offsets of a difference cancel exactly', () => {
    const difference: MathJsonExpression = [
      'Subtract',
      quantity(20.1, 'degC'),
      quantity(10, 'degC'),
    ];
    expect(evaluate(engine(), difference)).toBe('10.1 deltaK');
    // The converted readings give 10.100000000000023
    expect(evaluate(engine(15), difference)).toBe('10.100000000000001 deltaK');
  });

  test('an operation with only exact values is exact', () => {
    for (const ce of [engine(), engine(15)]) {
      expect(evaluate(ce, ['Multiply', 2, quantity(35, 'degF')])).toBe(
        'quantity(16489/30, K)'
      );
      expect(
        evaluate(ce, ['Add', quantity(35, 'degF'), quantity(1, 'K')])
      ).toBe('quantity(16549/60, K)');
    }
  });

  test('a symbolic magnitude stays symbolic', () => {
    expect(evaluate(engine(), ['Multiply', 2, quantity('x', 'degF')])).toBe(
      'quantity(1/90 * (100x + 45967), K)'
    );
    expect(
      evaluate(engine(), ['Add', quantity('x', 'degC'), quantity(1.5, 'K')])
    ).toBe('quantity(x + 274.65, K)');
  });
});
