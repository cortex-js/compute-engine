import { ComputeEngine } from '../../../src/compute-engine';
import { exactZeroVerdict } from '../../../src/compute-engine/symbolic/contour';

// CE-659: `Series` drops a term whose coefficient is proved 0. The
// coefficient of x² below is `sin(1)² + cos(1)² − 1`, an unfolded 0. Before
// the fix, the term was dropped only when the engine had tested that
// constant before (a memo of the zero tests), so the same input gave two
// results. Now each constant coefficient is tested at each call.

const zero = [
  'Subtract',
  ['Add', ['Power', ['Sin', 1], 2], ['Power', ['Cos', 1], 2]],
  1,
];
const series = (ce: ComputeEngine) =>
  ce
    .box([
      'Series',
      ['Add', ['Sin', 'x'], ['Multiply', zero, ['Power', 'x', 2]]],
      'x',
      0,
      5,
    ])
    .evaluate()
    .toString();

describe('CE-659: a Series result does not depend on earlier zero tests', () => {
  test('a new engine drops the unfolded zero term', () => {
    expect(series(new ComputeEngine())).toBe(
      'x - 1/6 * x^3 + 1/120 * x^5 + BigO(x^7)'
    );
  });

  test('an earlier zero test of the coefficient gives the same result', () => {
    const ce = new ComputeEngine();
    expect(exactZeroVerdict(ce.box(zero))).toBe(true);
    expect(series(ce)).toBe(series(new ComputeEngine()));
  });
});

// The names and the calls in the formula have their value: the formula is evaluated
// once, before the series is computed.
describe('CE-659: a coefficient that calls host code', () => {
  const engine = (flags: { pure?: boolean } = {}) => {
    const ce = new ComputeEngine();
    const counter = { calls: 0 };
    ce.declare('h', {
      signature: '(number) -> number',
      evaluate: ([x], { engine }) => {
        counter.calls += 1;
        return engine.number(x.re + 1);
      },
      ...flags,
    });
    return { ce, counter };
  };

  test.each([{}, { pure: false }])('a call runs once, with %j', (flags) => {
    const { ce, counter } = engine(flags);
    const s = ce
      .box(['Series', ['Multiply', ['h', 2], 'x'], 'x', 0, 3])
      .evaluate();
    expect(s.toString()).toBe('3x');
    expect(counter.calls).toBe(1);
  });

  test.each([false, true])(
    'a name whose value is a call reads it once, constant: %s',
    (isConstant) => {
      const { ce, counter } = engine();
      const value = ce.box(['Hold', ['h', 2]]).ops![0];
      ce.declare('a', { isConstant, value });
      const before = counter.calls;
      const s = ce
        .box(['Series', ['Multiply', ['Sin', 'a'], 'x'], 'x', 0, 3])
        .evaluate();
      expect(s.isSame(ce.box(['Multiply', ['Sin', 3], 'x']))).toBe(true);
      expect(counter.calls - before).toBe(1);
    }
  );
});

describe('CE-659: the zero tests of one Series call', () => {
  // In one call, each constant is tested once, and a coefficient that the
  // enclosures of its parts prove not 0 is not evaluated. A call does not
  // keep its tests for the next call.
  const zero2 = [
    'Subtract',
    ['Subtract', ['Power', ['Add', 1, ['Sqrt', 2]], 2], 3],
    ['Multiply', 2, ['Sqrt', 2]],
  ];
  const run = (ce: ComputeEngine, expr: unknown) =>
    ce
      .box(expr as any)
      .evaluate()
      .toString();

  test('each call of the same series in one engine drops the zero term', () => {
    const ce = new ComputeEngine();
    expect(series(ce)).toBe('x - 1/6 * x^3 + 1/120 * x^5 + BigO(x^7)');
    expect(series(ce)).toBe('x - 1/6 * x^3 + 1/120 * x^5 + BigO(x^7)');
  });

  test('an unfolded zero in a power of a sum is dropped', () => {
    const expr = [
      'Series',
      ['Add', ['Sin', 'x'], ['Multiply', zero2, ['Power', 'x', 2]]],
      'x',
      0,
      5,
    ];
    expect(run(new ComputeEngine(), expr)).toBe(
      'x - 1/6 * x^3 + 1/120 * x^5 + BigO(x^7)'
    );
  });

  test('unfolded zeros past the cut of a Laurent series give an exact sum', () => {
    const expr = [
      'Series',
      [
        'Add',
        ['Divide', 1, 'x'],
        ['Multiply', zero, 'x'],
        ['Multiply', zero, ['Power', 'x', 3]],
      ],
      'x',
      0,
      2,
    ];
    const ce = new ComputeEngine();
    expect(run(ce, expr)).toBe('1 / x');
    expect(run(ce, expr)).toBe('1 / x');
  });

  test('coefficients built from shared constants keep their values', () => {
    const expr = [
      'Series',
      ['Multiply', ['Exp', 'x'], ['Sin', ['Add', 'x', 1]]],
      'x',
      0,
      3,
    ];
    expect(run(new ComputeEngine(), expr)).toBe(
      'sin(1) + x * (sin(1) + cos(1)) + cos(1) * x^2 + (-1/3 * sin(1) + 1/3 * cos(1)) * x^3 + BigO(x^4)'
    );
  });
});
