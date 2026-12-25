import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

const ce = new ComputeEngine();

// Two quantities with units of the same dimension compare by their physical
// value on every route: the methods `isEqual()`, `is()`,
// `isIdenticallyEqual()`, `isLess()`, `isLessEqual()`, `isGreater()`, and
// the operators `Equal`, `NotEqual`, `Less`, `IdenticallyEqual`. All of them
// use `compareQuantities()` (`src/compute-engine/library/quantity-compare.ts`).
// Two quantities with units of different dimensions (`6 W` and `6 m`), and a
// quantity with a dimension and a number (`6 m` and `6`), are not equal: the
// equality methods answer `false`, `Equal` is `False` and `NotEqual` is
// `True`. Their order has no meaning: the order methods answer `undefined`
// and the order operators stay unevaluated (`quantityDimensionsDiffer()`).
// A quantity whose unit is dimensionless and not logarithmic (`percent`,
// `deg`, `rad`) and a number compare as two values: the number has a unit
// of scale 1, so `6 percent` is `0.06` and `180 deg` is `π`.

/** `unequal`: not equal, and not ordered (different dimensions). */
type Verdict = 'equal' | 'less' | 'greater' | 'unequal' | 'undecided';

type Row = {
  name: string;
  latex: [string, string];
  json: [MathJsonExpression, MathJsonExpression];
  verdict: Verdict;
};

const ROWS: Row[] = [
  {
    name: '1000 m vs 1 km',
    latex: ['1000\\,\\mathrm{m}', '1\\,\\mathrm{km}'],
    json: [
      ['Quantity', 1000, 'm'],
      ['Quantity', 1, 'km'],
    ],
    verdict: 'equal',
  },
  {
    name: '6 A·V vs 6 W',
    latex: ['(2\\,\\mathrm{V})(3\\,\\mathrm{A})', '6\\,\\mathrm{W}'],
    json: [
      ['Multiply', ['Quantity', 2, 'V'], ['Quantity', 3, 'A']],
      ['Quantity', 6, 'W'],
    ],
    verdict: 'equal',
  },
  {
    name: '6 N·m vs 6 J',
    latex: ['(2\\,\\mathrm{N})(3\\,\\mathrm{m})', '6\\,\\mathrm{J}'],
    json: [
      ['Multiply', ['Quantity', 2, 'N'], ['Quantity', 3, 'm']],
      ['Quantity', 6, 'J'],
    ],
    verdict: 'equal',
  },
  {
    name: '6 W vs 7 W',
    latex: ['6\\,\\mathrm{W}', '7\\,\\mathrm{W}'],
    json: [
      ['Quantity', 6, 'W'],
      ['Quantity', 7, 'W'],
    ],
    verdict: 'less',
  },
  {
    name: '6 W vs 6 m (different dimensions)',
    latex: ['6\\,\\mathrm{W}', '6\\,\\mathrm{m}'],
    json: [
      ['Quantity', 6, 'W'],
      ['Quantity', 6, 'm'],
    ],
    verdict: 'unequal',
  },
  {
    name: '0 m vs 0 s (different dimensions, zero magnitudes)',
    latex: ['0\\,\\mathrm{m}', '0\\,\\mathrm{s}'],
    json: [
      ['Quantity', 0, 'm'],
      ['Quantity', 0, 's'],
    ],
    verdict: 'unequal',
  },
  {
    name: '6 m vs 6 (a length and a number)',
    latex: ['6\\,\\mathrm{m}', '6'],
    json: [['Quantity', 6, 'm'], 6],
    verdict: 'unequal',
  },
  {
    name: '0 m vs 0 (a length and a number)',
    latex: ['0\\,\\mathrm{m}', '0'],
    json: [['Quantity', 0, 'm'], 0],
    verdict: 'unequal',
  },
  {
    name: '6 m vs π (a length and an exact constant)',
    latex: ['6\\,\\mathrm{m}', '\\pi'],
    json: [['Quantity', 6, 'm'], 'Pi'],
    verdict: 'unequal',
  },
  {
    name: '6 m vs "a" (a length and a string)',
    latex: ['6\\,\\mathrm{m}', '\\text{a}'],
    json: [['Quantity', 6, 'm'], { str: 'a' }],
    verdict: 'unequal',
  },
  {
    name: '6 m vs True (a length and a boolean)',
    latex: ['6\\,\\mathrm{m}', '\\top'],
    json: [['Quantity', 6, 'm'], 'True'],
    verdict: 'unequal',
  },
  {
    name: '6 percent vs 0.06 (a dimensionless quantity and a number)',
    latex: ['6\\,\\mathrm{percent}', '0.06'],
    json: [['Quantity', 6, 'percent'], 0.06],
    verdict: 'equal',
  },
  {
    name: '6 percent vs 0.07',
    latex: ['6\\,\\mathrm{percent}', '0.07'],
    json: [['Quantity', 6, 'percent'], 0.07],
    verdict: 'less',
  },
  {
    name: '6 percent vs 3/50 (exact)',
    latex: ['6\\,\\mathrm{percent}', '\\frac{3}{50}'],
    json: [
      ['Quantity', 6, 'percent'],
      ['Rational', 3, 50],
    ],
    verdict: 'equal',
  },
  {
    name: '1000000 ppm vs 1',
    latex: ['1000000\\,\\mathrm{ppm}', '1'],
    json: [['Quantity', 1000000, 'ppm'], 1],
    verdict: 'equal',
  },
  {
    name: '30 deg vs 1 (an angle and a number)',
    latex: ['30\\,\\mathrm{deg}', '1'],
    json: [['Quantity', 30, 'deg'], 1],
    verdict: 'less',
  },
  {
    name: '30 deg vs π/6 (exact)',
    latex: ['30\\,\\mathrm{deg}', '\\frac{\\pi}{6}'],
    json: [
      ['Quantity', 30, 'deg'],
      ['Divide', 'Pi', 6],
    ],
    verdict: 'equal',
  },
  {
    name: '180 deg vs π (exact)',
    latex: ['180\\,\\mathrm{deg}', '\\pi'],
    json: [['Quantity', 180, 'deg'], 'Pi'],
    verdict: 'equal',
  },
  {
    name: '180 deg vs 3.14159 (float)',
    latex: ['180\\,\\mathrm{deg}', '3.14159'],
    json: [['Quantity', 180, 'deg'], 3.14159],
    verdict: 'greater',
  },
  {
    name: '1 turn vs 2π (exact)',
    latex: ['1\\,\\mathrm{turn}', '2\\pi'],
    json: [
      ['Quantity', 1, 'turn'],
      ['Multiply', 2, 'Pi'],
    ],
    verdict: 'equal',
  },
  {
    name: '1 rad vs 1',
    latex: ['1\\,\\mathrm{rad}', '1'],
    json: [['Quantity', 1, 'rad'], 1],
    verdict: 'equal',
  },
  {
    name: 'π rad vs 180 deg (a constant juxtaposed with a unit)',
    latex: ['\\pi\\,\\mathrm{rad}', '180\\,\\mathrm{deg}'],
    json: [
      ['Quantity', 'Pi', 'rad'],
      ['Quantity', 180, 'deg'],
    ],
    verdict: 'equal',
  },
  {
    name: '6 dB vs 6 (a logarithmic unit and a number)',
    latex: ['6\\,\\mathrm{dB}', '6'],
    json: [['Quantity', 6, 'dB'], 6],
    verdict: 'undecided',
  },
  {
    // 1 dB = ln(10)/20 Np ≈ 0.1151 Np
    name: '1 dB vs 1 Np (two logarithmic units)',
    latex: ['1\\,\\mathrm{dB}', '1\\,\\mathrm{Np}'],
    json: [
      ['Quantity', 1, 'dB'],
      ['Quantity', 1, 'Np'],
    ],
    verdict: 'less',
  },
  {
    name: '20 dB vs ln(10) Np (two logarithmic units)',
    latex: ['20\\,\\mathrm{dB}', '2.302585092994046\\,\\mathrm{Np}'],
    json: [
      ['Quantity', 20, 'dB'],
      ['Quantity', 2.302585092994046, 'Np'],
    ],
    verdict: 'equal',
  },
  {
    name: '1 dB vs 1 percent (a logarithmic unit and a ratio)',
    latex: ['1\\,\\mathrm{dB}', '1\\,\\mathrm{percent}'],
    json: [
      ['Quantity', 1, 'dB'],
      ['Quantity', 1, 'percent'],
    ],
    verdict: 'undecided',
  },
  {
    name: '180 deg vs π rad (exact)',
    latex: ['180\\,\\mathrm{deg}', '\\pi\\cdot 1\\,\\mathrm{rad}'],
    json: [
      ['Quantity', 180, 'deg'],
      ['Quantity', 'Pi', 'rad'],
    ],
    verdict: 'equal',
  },
  {
    name: '180 deg vs 3.14159 rad (float)',
    latex: ['180\\,\\mathrm{deg}', '3.14159\\,\\mathrm{rad}'],
    json: [
      ['Quantity', 180, 'deg'],
      ['Quantity', 3.14159, 'rad'],
    ],
    verdict: 'greater',
  },
  {
    name: '180 deg vs 3.141592653589793 rad (float within the tolerance)',
    latex: ['180\\,\\mathrm{deg}', '3.141592653589793\\,\\mathrm{rad}'],
    json: [
      ['Quantity', 180, 'deg'],
      ['Quantity', 3.141592653589793, 'rad'],
    ],
    verdict: 'equal',
  },
  {
    name: '1 turn vs 400 grad',
    latex: ['1\\,\\mathrm{turn}', '400\\,\\mathrm{grad}'],
    json: [
      ['Quantity', 1, 'turn'],
      ['Quantity', 400, 'grad'],
    ],
    verdict: 'equal',
  },
  {
    name: '1 deg vs 3601 arcsec',
    latex: ['1\\,\\mathrm{deg}', '3601\\,\\mathrm{arcsec}'],
    json: [
      ['Quantity', 1, 'deg'],
      ['Quantity', 3601, 'arcsec'],
    ],
    verdict: 'less',
  },
  {
    name: '1 km vs 100000 cm (two prefixes)',
    latex: ['1\\,\\mathrm{km}', '100000\\,\\mathrm{cm}'],
    json: [
      ['Quantity', 1, 'km'],
      ['Quantity', 100000, 'cm'],
    ],
    verdict: 'equal',
  },
  {
    name: '1 km vs 999 m',
    latex: ['1\\,\\mathrm{km}', '999\\,\\mathrm{m}'],
    json: [
      ['Quantity', 1, 'km'],
      ['Quantity', 999, 'm'],
    ],
    verdict: 'greater',
  },
];

function sides(row: Row, route: 'parse' | 'box'): [Expression, Expression] {
  if (route === 'parse')
    return [
      ce.parse(row.latex[0]).evaluate(),
      ce.parse(row.latex[1]).evaluate(),
    ];
  return [ce.box(row.json[0]).evaluate(), ce.box(row.json[1]).evaluate()];
}

/** The result of the relational operator `op` over `a` and `b`: `'True'`,
 * `'False'`, or `'inert'` when the operator stays unevaluated. */
function relation(op: string, a: Expression, b: Expression): string {
  const r = ce.function(op, [a, b]).evaluate();
  if (r.symbol === 'True' || r.symbol === 'False') return r.symbol;
  return r.operator === op ? 'inert' : r.toString();
}

/** The same relation, parsed from LaTeX as one expression. */
function parsedRelation(op: string, latex: string): string {
  const r = ce.parse(latex).evaluate();
  if (r.symbol === 'True' || r.symbol === 'False') return r.symbol;
  return r.operator === op ? 'inert' : r.toString();
}

function expected(verdict: Verdict) {
  // `unequal`: the equality is decided, the order is not
  const decided = verdict !== 'undecided';
  const ordered = decided && verdict !== 'unequal';
  const eq = verdict === 'equal';
  const lt = verdict === 'less';
  const gt = verdict === 'greater';
  const bool = (x: boolean) => (decided ? x : undefined);
  const sym = (x: boolean) => (decided ? (x ? 'True' : 'False') : 'inert');
  const ord = (x: boolean) => (ordered ? x : undefined);
  const ordSym = (x: boolean) => (ordered ? (x ? 'True' : 'False') : 'inert');
  return {
    isEqual: bool(eq),
    is: eq,
    isIdenticallyEqual: bool(eq),
    isLess: ord(lt),
    isLessEqual: ord(lt || eq),
    isGreater: ord(gt),
    isGreaterEqual: ord(gt || eq),
    Equal: sym(eq),
    NotEqual: sym(!eq),
    Less: ordSym(lt),
    LessEqual: ordSym(lt || eq),
    IdenticallyEqual: sym(eq),
  };
}

describe.each(['parse', 'box'] as const)(
  'QUANTITY COMPARISON METHODS, %s route',
  (route) => {
    test.each(ROWS.map((r) => [r.name, r] as const))('%s', (_name, row) => {
      const [a, b] = sides(row, route);
      const x = expected(row.verdict);
      expect(a.isEqual(b)).toBe(x.isEqual);
      expect(b.isEqual(a)).toBe(x.isEqual);
      // `.is()` is symmetric
      expect(a.is(b)).toBe(x.is);
      expect(b.is(a)).toBe(x.is);
      expect(a.isIdenticallyEqual(b)).toBe(x.isIdenticallyEqual);
      expect(a.isLess(b)).toBe(x.isLess);
      expect(a.isLessEqual(b)).toBe(x.isLessEqual);
      expect(a.isGreater(b)).toBe(x.isGreater);
      expect(a.isGreaterEqual(b)).toBe(x.isGreaterEqual);
    });
  }
);

describe.each(['parse', 'box'] as const)(
  'QUANTITY RELATIONAL OPERATORS, %s route',
  (route) => {
    test.each(ROWS.map((r) => [r.name, r] as const))('%s', (_name, row) => {
      const [a, b] = sides(row, route);
      const x = expected(row.verdict);
      expect(relation('Equal', a, b)).toBe(x.Equal);
      expect(relation('NotEqual', a, b)).toBe(x.NotEqual);
      expect(relation('Less', a, b)).toBe(x.Less);
      expect(relation('LessEqual', a, b)).toBe(x.LessEqual);
      expect(relation('IdenticallyEqual', a, b)).toBe(x.IdenticallyEqual);
    });
  }
);

describe('QUANTITY RELATIONS PARSED FROM LATEX', () => {
  test.each(ROWS.map((r) => [r.name, r] as const))('%s', (_name, row) => {
    const [l, r] = row.latex;
    const x = expected(row.verdict);
    expect(parsedRelation('Equal', `${l} = ${r}`)).toBe(x.Equal);
    expect(parsedRelation('NotEqual', `${l} \\ne ${r}`)).toBe(x.NotEqual);
    // `a < b` is canonical `Less(a, b)`
    expect(parsedRelation('Less', `${l} < ${r}`)).toBe(x.Less);
  });
});

describe('EXACT AND FLOAT MAGNITUDES', () => {
  const q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ce.box(['Quantity', mag, unit]).evaluate();

  // Two exact magnitudes compare exactly, as two exact numbers do
  test('exact magnitudes, same unit, 10⁻¹⁶ apart', () => {
    const a = q(1, 'm');
    const b = q(['Add', 1, ['Power', 10, -16]], 'm');
    expect(a.isEqual(b)).toBe(false);
    expect(a.isIdenticallyEqual(b)).toBe(false);
    expect(a.isLess(b)).toBe(true);
    expect(relation('Equal', a, b)).toBe('False');
    expect(relation('NotEqual', a, b)).toBe('True');
    expect(relation('Less', a, b)).toBe('True');
    // `.is()` keeps the tolerance
    expect(a.is(b)).toBe(true);
    expect(b.is(a)).toBe(true);
  });

  test('exact magnitudes, two units, 10⁻¹³ m apart', () => {
    const a = q(1, 'km');
    const b = q(['Add', 1000, ['Power', 10, -13]], 'm');
    expect(a.isEqual(b)).toBe(false);
    expect(a.isLess(b)).toBe(true);
    expect(relation('Equal', a, b)).toBe('False');
    expect(relation('Less', a, b)).toBe('True');
  });

  // A float magnitude is compared as it is; only `.is()` uses the tolerance
  test('float magnitude 10⁻¹¹ above', () => {
    const a = q(1, 'km');
    const b = q(1000.00000000001, 'm');
    expect(a.isEqual(b)).toBe(false);
    expect(b.isEqual(a)).toBe(false);
    expect(a.isLess(b)).toBe(true);
    expect(relation('Equal', a, b)).toBe('False');
    expect(relation('NotEqual', a, b)).toBe('True');
    expect(relation('Less', a, b)).toBe('True');
    expect(a.is(b)).toBe(true);
  });

  test('float magnitude with a converted unit', () => {
    const a = q(1.5, 'km');
    const b = q(1500, 'm');
    expect(a.isEqual(b)).toBe(true);
    expect(relation('Equal', a, b)).toBe('True');
  });

  test('`.is()` with an explicit tolerance', () => {
    expect(q(1, 'm').is(q(1.1, 'm'), 0.2)).toBe(true);
    expect(q(1, 'm').is(q(1.1, 'm'))).toBe(false);
  });

  test('an exact constant magnitude', () => {
    const a = q('Pi', 'm');
    const b = q(['Multiply', 1000, 'Pi'], 'mm');
    expect(a.isEqual(b)).toBe(true);
    expect(relation('Equal', a, b)).toBe('True');
    expect(relation('Less', a, q(3142, 'mm'))).toBe('True');
  });

  // A constant magnitude with a float leaf (`2.5/π`) stays unevaluated in
  // the quantity: its numeric approximation decides the order (CE-3710)
  test('a constant magnitude with a float', () => {
    const a = q(['Divide', 2.5, 'Pi'], 'm');
    expect(a.op1.json).toEqual(['Divide', 2.5, 'Pi']);
    expect(relation('Less', a, q(1, 'm'))).toBe('True');
    expect(relation('Less', a, q(79, 'cm'))).toBe('False');
    expect(relation('Less', a, q(80, 'cm'))).toBe('True');
    expect(relation('Less', a, q(['Divide', 'Pi', 3.9], 'm'))).toBe('True');
    expect(relation('Equal', a, q(['Divide', 2.5, 'Pi'], 'm'))).toBe('True');
    expect(a.isLess(q(1, 'm'))).toBe(true);
    // When the doubles do not separate the values, the order is not known:
    // two approximations of one value can differ in their last digit
    const b = q(['Divide', 250, 'Pi'], 'cm');
    expect(relation('Equal', a, b)).toBe('inert');
    expect(relation('Less', a, b)).toBe('inert');
    expect(a.is(b)).toBe(true);
    expect(relation('Equal', a, q(0.7957747154594766, 'm'))).toBe('inert');
    const big = (s: string) => q(['Divide', { num: s }, 'Pi'], 'm');
    expect(
      relation('Less', big('10000000000000000.2'), big('10000000000000000.3'))
    ).toBe('inert');
    // Also across `deg` and `rad`, whose factor of conversion has π
    const deg = q(['Divide', 2.5, 'Pi'], 'deg');
    expect(relation('Equal', deg, q(['Rational', 1, 72], 'rad'))).toBe('inert');
    expect(
      relation('Less', deg, q({ num: '0.01388888888888888889888' }, 'rad'))
    ).toBe('inert');
    // A difference that the doubles show decides
    expect(relation('Less', deg, q(0.0139, 'rad'))).toBe('True');
    // A dimensionless quantity and a constant number with a float
    expect(relation('Less', q(30, 'deg'), ce.box(['Divide', 2.5, 'Pi']))).toBe(
      'True'
    );
    expect(relation('Equal', q(6, 'm'), ce.box(['Divide', 2.5, 'Pi']))).toBe(
      'False'
    );
    // A magnitude with an unknown stays undecided
    expect(
      relation(
        'Less',
        q(['Multiply', ['Divide', 2.5, 'Pi'], 'x'], 'm'),
        q(1, 'm')
      )
    ).toBe('inert');
  });
});

describe('QUANTITY COMPARISON EDGE CASES', () => {
  const q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ce.box(['Quantity', mag, unit]).evaluate();

  // The tolerance applies in the finer unit, not in SI: `1 eV` and `2 eV`
  // differ by `1.6e-19 J`, which is less than the tolerance.
  test('small units are not all equal', () => {
    expect(q(1, 'eV').isEqual(q(2, 'eV'))).toBe(false);
    expect(relation('Equal', q(1, 'eV'), q(2, 'eV'))).toBe('False');
    expect(relation('Equal', q(1.5, 'pm'), q(2.5, 'pm'))).toBe('False');
    expect(relation('Equal', q(1, 'eV'), q(0, 'J'))).toBe('False');
  });

  // A temperature unit has an offset: `0 °C` is `273.15 K`
  test('a temperature with an offset', () => {
    expect(relation('Equal', q(0, 'degC'), q(273.15, 'K'))).toBe('True');
    expect(
      relation('Equal', q(0, 'degC'), q(['Rational', 27315, 100], 'K'))
    ).toBe('True');
    expect(relation('Less', q(0, 'degC'), q(1, 'K'))).toBe('False');
    expect(q(0, 'degC').isEqual(q(['Rational', 27315, 100], 'K'))).toBe(true);
  });

  // A magnitude with no numeric value is not decided
  test('a symbolic magnitude', () => {
    expect(relation('Equal', q('x', 'm'), q('y', 'm'))).toBe('inert');
    expect(relation('Less', q('x', 'm'), q('y', 'm'))).toBe('inert');
    expect(q('x', 'm').isEqual(q('y', 'm'))).toBe(undefined);
  });

  test('a complex magnitude', () => {
    expect(relation('Equal', q(['Complex', 1, 1], 'm'), q(1, 'm'))).not.toBe(
      'True'
    );
  });

  test('a chain of quantities', () => {
    expect(
      ce
        .box([
          'Equal',
          ['Quantity', 1, 'km'],
          ['Quantity', 1000, 'm'],
          ['Quantity', 100000, 'cm'],
        ])
        .evaluate().symbol
    ).toBe('True');
    expect(
      ce
        .box([
          'Less',
          ['Quantity', 1, 'km'],
          ['Quantity', 999, 'm'],
          ['Quantity', 2, 'km'],
        ])
        .evaluate().symbol
    ).toBe('False');
  });
});

// `Max`, `Min`, `Clamp` and `Sort` order their operands with `exactOrder()`
// (`src/compute-engine/boxed-expression/compare.ts`), which orders two
// quantities with units of the same dimension by their physical value, with
// no tolerance. Quantities that cannot be ordered against the other operands
// (units of another dimension, a number with no unit) stay in the
// unevaluated result.
describe('EXTREMUM AND SORT OF QUANTITIES', () => {
  const Q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ['Quantity', mag, unit] as MathJsonExpression;
  const evalStr = (x: MathJsonExpression) => ce.box(x).evaluate().toString();
  const evalOp = (x: MathJsonExpression) => ce.box(x).evaluate().operator;

  test.each<[string, MathJsonExpression, string]>([
    ['Max of two units', ['Max', Q(1, 'km'), Q(999, 'm')], '1 km'],
    ['Min of two units', ['Min', Q(1, 'km'), Q(999, 'm')], '999 m'],
    ['Max of a list', ['Max', ['List', Q(1, 'km'), Q(999, 'm')]], '1 km'],
    ['Min of a list', ['Min', ['List', Q(1, 'km'), Q(999, 'm')]], '999 m'],
    ['Max of equal values', ['Max', Q(1, 'km'), Q(1000, 'm')], '1 km'],
    [
      'Max of exact magnitudes',
      ['Max', Q(1, 'm'), Q(['Add', 1, ['Power', 10, -16]], 'm')],
      'quantity(10000000000000001/1e+16, m)',
    ],
    ['Max of small floats', ['Max', Q(1.5, 'pm'), Q(2.5, 'pm')], '2.5 pm'],
    [
      'Max with a temperature offset',
      ['Max', Q(0, 'degC'), Q(1, 'K')],
      '0 degC',
    ],
    ['Clamp', ['Clamp', Q(5, 'km'), Q(999, 'm'), Q(2, 'km')], '2 km'],
    [
      'Sort',
      ['Sort', ['List', Q(1, 'km'), Q(999, 'm'), Q(5, 'cm')]],
      '[5 cm,999 m,1 km]',
    ],
  ])('%s', (_name, expr, result) => {
    expect(evalStr(expr)).toBe(result);
  });

  // `3 dm` and `3/10 m` are a tie: the conversion of `0.3 m` to `dm` rounds
  // to `2.9999999999999996`, so the exact magnitudes are compared exactly.
  test('a tie of exact magnitudes across units', () => {
    expect(evalStr(['Min', Q(3, 'dm'), Q(['Rational', 3, 10], 'm')])).toBe(
      '3 dm'
    );
    expect(evalStr(['Min', Q(['Rational', 3, 10], 'm'), Q(3, 'dm')])).toBe(
      'quantity(3/10, m)'
    );
  });

  test('units of different dimensions are not ordered', () => {
    expect(evalOp(['Max', Q(6, 'W'), Q(6, 'm')])).toBe('Max');
    expect(evalOp(['Min', Q(6, 'W'), Q(6, 'm')])).toBe('Min');
    expect(evalStr(['Max', ['List', Q(6, 'W'), Q(6, 'm'), Q(7, 'W')]])).toBe(
      'max(7 W, 6 m)'
    );
    expect(evalOp(['Sort', ['List', Q(6, 'W'), Q(6, 'm')]])).toBe('Sort');
    expect(evalOp(['Clamp', Q(5, 'km'), Q(1, 'W'), Q(2, 'W')])).toBe('Clamp');
  });

  test('a quantity and a number are not ordered', () => {
    expect(evalOp(['Max', Q(1, 'km'), 5])).toBe('Max');
    expect(evalStr(['Max', Q(1, 'km'), Q(2, 'km'), 5])).toBe('max(2 km, 5)');
  });

  test('a magnitude with no real value is not ordered', () => {
    expect(evalOp(['Max', Q('x', 'm'), Q(1, 'km')])).toBe('Max');
    expect(evalOp(['Max', Q(['Complex', 1, 1], 'km'), Q(999, 'm')])).toBe(
      'Max'
    );
  });
});

// Review findings of 2026-10-19 on the quantity comparison
// (`src/compute-engine/library/quantity-compare.ts`).
describe('QUANTITY COMPARISON WITH NO ROUNDING', () => {
  const Q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ['Quantity', mag, unit] as MathJsonExpression;
  const q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ce.box(Q(mag, unit)).evaluate();
  const evalStr = (x: MathJsonExpression) => {
    const r = ce.box(x).evaluate();
    return r.symbol ?? r.toString();
  };
  const nStr = (x: MathJsonExpression) => {
    const r = ce.box(x).N();
    return r.symbol ?? r.toString();
  };

  // An exact magnitude too large for a double is not read as `Infinity`
  test('exact magnitudes past the range of a double', () => {
    const a = q(['Power', 10, 400], 'm');
    const b = q(['Power', 10, 401], 'm');
    expect(a.isEqual(b)).toBe(false);
    expect(a.isLess(b)).toBe(true);
    expect(a.is(b)).toBe(false);
    expect(a.isEqual(q(['Power', 10, 397], 'km'))).toBe(true);
    expect(
      evalStr([
        'Sort',
        [
          'List',
          Q(['Multiply', 2, ['Power', 10, 400]], 'm'),
          Q(['Power', 10, 400], 'm'),
        ],
      ])
    ).toBe('[1e+400 m,2e+400 m]');
  });

  // `√(10⁶⁰ + 10⁴⁰) − 10³⁰` is `4999999999.99…`: its double cancels
  test('an exact constant magnitude whose double cancels', () => {
    const c: MathJsonExpression = [
      'Subtract',
      ['Sqrt', ['Add', ['Power', 10, 60], ['Power', 10, 40]]],
      ['Power', 10, 30],
    ];
    expect(q(c, 'm').isLess(q(1, 'm'))).toBe(false);
    expect(q(c, 'm').isLess(q(5000000000, 'm'))).toBe(true);
    expect(evalStr(['Less', Q(c, 'm'), Q(5000000000, 'm')])).toBe('True');
    expect(evalStr(['Less', c, 5000000000])).toBe('True');
  });

  // Two big decimals with 21 significant digits that differ in the last digit
  // are different, and the extrema use the same order.
  test('big decimal magnitudes', () => {
    const a = Q({ num: '1.00000000000000000001' }, 'm');
    const b = Q({ num: '1.00000000000000000002' }, 'm');
    expect(evalStr(['Min', b, a])).toBe(evalStr(a));
    expect(evalStr(['Max', a, b])).toBe(evalStr(b));
    expect(ce.box(a).evaluate().isEqual(ce.box(b).evaluate())).toBe(false);
  });

  // A big decimal and an exact constant that differ only after the 16th digit
  // have the order that they have without units (CE-3915)
  test('a big decimal magnitude and an exact constant magnitude', () => {
    const n = ce.box({ num: '3.14159265358979323849' });
    expect(relation('Equal', n, ce.Pi)).toBe('False');
    expect(relation('Greater', n, ce.Pi)).toBe('True');
    const a = ce.box(['Quantity', n, 'm']).evaluate();
    const b = q('Pi', 'm');
    expect(relation('Equal', a, b)).toBe('False');
    expect(relation('Greater', a, b)).toBe('True');

    expect(relation('Equal', b, a)).toBe('False');
    expect(relation('Less', b, a)).toBe('True');
    expect(relation('NotEqual', a, b)).toBe('True');
    expect(relation('LessEqual', a, b)).toBe('False');
    expect(a.isEqual(b)).toBe(false);
    // `.is()` keeps the tolerance
    expect(a.is(b)).toBe(true);
    expect(b.is(a)).toBe(true);
    expect(nStr(['Equal', Q(n.json, 'm'), Q('Pi', 'm')])).toBe('False');

    // Either operand can be the converted one
    const cm = (x: MathJsonExpression) => q(['Multiply', 100, x], 'cm');
    expect(relation('Greater', a, cm('Pi'))).toBe('True');
    expect(relation('Less', b, cm(n.json))).toBe('True');
    // A dimensionless quantity and a number
    expect(relation('Greater', q(n.json, 'rad'), ce.Pi)).toBe('True');

    // Below π, and equal to π at the working precision (21 digits)
    const below = { num: '3.14159265358979323842' };
    expect(relation('Less', q(below, 'm'), b)).toBe('True');
    const same = { num: '3.14159265358979323846' };
    expect(relation('Equal', q(same, 'm'), b)).toBe('True');
    // Other constants, and a value too large for a double
    const e = q({ num: '2.71828182845904523541' }, 'm');
    expect(relation('Less', e, q('ExponentialE', 'm'))).toBe('False');
    expect(relation('Greater', e, q('ExponentialE', 'm'))).toBe('True');
    expect(
      relation(
        'Greater',
        q({ num: '3.2e400' }, 'm'),
        q(['Multiply', 'Pi', ['Power', 10, 400]], 'm')
      )
    ).toBe('True');

    expect(evalStr(['Min', Q(n.json, 'm'), Q('Pi', 'm')])).toBe(
      evalStr(b.json)
    );
    expect(
      evalStr(['Sort', ['List', Q(n.json, 'm'), Q('Pi', 'm'), Q(below, 'm')]])
    ).toBe(
      '[3.14159265358979323842 m,quantity(pi, m),3.14159265358979323849 m]'
    );
  });

  // The conversion between `deg` and `rad` has a power of π. A big decimal in
  // `rad` keeps its digits after the 16th beside an angle in `deg` (CE-4093)
  test('an angle in degrees and a big decimal in radians', () => {
    const n = { num: '3.14159265358979323849' }; // > π
    const below = { num: '3.14159265358979323842' }; // < π
    const deg = q(180, 'deg');
    for (const above of [q(n, 'rad'), ce.box(n)]) {
      expect(relation('Equal', deg, above)).toBe('False');
      expect(relation('Less', deg, above)).toBe('True');
      expect(relation('Equal', above, deg)).toBe('False');
      expect(relation('Greater', above, deg)).toBe('True');
      expect(relation('LessEqual', above, deg)).toBe('False');
      // `.is()` keeps the tolerance
      expect(deg.is(above)).toBe(true);
      expect(above.is(deg)).toBe(true);
    }
    const lo = q(below, 'rad');
    expect(relation('Greater', deg, lo)).toBe('True');
    expect(relation('Less', q(-180, 'deg'), q(n, 'rad'))).toBe('True');
    expect(relation('Greater', q(-180, 'deg'), q(['Negate', n], 'rad'))).toBe(
      'True'
    );
    expect(nStr(['Less', Q(180, 'deg'), Q(n, 'rad')])).toBe('True');
    expect(evalStr(['Max', Q(180, 'deg'), Q(n, 'rad')])).toBe(
      '3.14159265358979323849 rad'
    );
    expect(
      ce
        .box(['Sort', ['List', q(n, 'rad'), q(180, 'deg'), lo]])
        .evaluate()
        .toString()
    ).toBe('[3.14159265358979323842 rad,180 deg,3.14159265358979323849 rad]');
    // Other units with a power of π, and a value too large for a double
    expect(
      relation(
        'Less',
        q(3, ['Divide', 'deg', 's']),
        q(n, ['Divide', 'rad', 'min'])
      )
    ).toBe('True');
    expect(
      relation('Greater', q({ num: '0.50000000000000000001' }, 'turn'), ce.Pi)
    ).toBe('True');
    expect(
      relation(
        'Less',
        q(['Multiply', 180, ['Power', 10, 400]], 'deg'),
        q({ num: '3.14159265358979323849e400' }, 'rad')
      )
    ).toBe('True');
  });

  // The rounding of a conversion does not make two equal angles different
  test('an angle in degrees and its rounded value in radians', () => {
    const rounded = (x: MathJsonExpression) =>
      q(
        ce.box(['N', ['Divide', ['Multiply', x, 'Pi'], 180]]).evaluate().json,
        'rad'
      );
    const different: MathJsonExpression[] = [];
    const check = (x: MathJsonExpression) => {
      if (relation('Equal', q(x, 'deg'), rounded(x)) !== 'True')
        different.push(x);
    };
    for (let k = 1; k <= 360; k++) check(k);
    for (let k = 1; k <= 60; k++) check({ num: `${k}.1234567890123456789` });
    for (let k = 1; k <= 60; k++) check(k + 0.1);
    check(['Sqrt', 2]);
    expect(different).toEqual([]);
    // Two floats that differ after the 16th digit
    expect(
      relation(
        'Less',
        q(180.5, 'deg'),
        q(
          ce
            .box([
              'N',
              [
                'Add',
                ['Divide', ['Multiply', 180.5, 'Pi'], 180],
                ['Power', 10, -18],
              ],
            ])
            .evaluate().json,
          'rad'
        )
      )
    ).toBe('True');
  });

  // The magnitudes are machine numbers here. In the test above, the value in
  // radians has all the digits of the working precision (CE-4309)
  test('CE-4309: the witness as written', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `[
  15.1 deg == (15.1 deg |> rad),
  15.2 deg == (15.2 deg |> rad),
  15 deg == quantity(0.2617993877991494, rad),
]`
    );
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
      []
    );
    expect(result.value.json).toEqual(['List', 'True', 'True', 'True']);
  });

  test('a machine number and its rounded conversion between angle units', () => {
    // `15` is the machine precision
    for (const precision of [15, 21]) {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const different: string[] = [];
      const check = (a: MathJsonExpression, b: MathJsonExpression) => {
        for (const [op, expected] of [
          ['Equal', 'True'],
          ['LessEqual', 'True'],
          ['Less', 'False'],
          ['Greater', 'False'],
        ])
          for (const operands of [
            [a, b],
            [b, a],
          ])
            if (engine.box([op, ...operands]).evaluate().symbol !== expected)
              different.push(`${op} ${JSON.stringify(operands)}`);
      };
      for (let k = 1; k <= 120; k++) {
        // The usual ways to convert an angle in a program
        check(Q(k, 'deg'), Q((k * Math.PI) / 180, 'rad'));
        check(Q(k, 'deg'), Q(k * (Math.PI / 180), 'rad'));
        check(
          Q(k, 'deg'),
          Q(engine.box(['Divide', ['Multiply', k, 'Pi'], 180]).N().json, 'rad')
        );
        const x = k + 0.1;
        for (const [from, to] of [
          ['deg', 'rad'],
          ['rad', 'deg'],
          ['turn', 'rad'],
          ['rad', 'turn'],
          ['arcmin', 'rad'],
          ['dB', 'Np'],
          ['Np', 'dB'],
        ])
          check(Q(x, from), ['UnitConvert', Q(x, from), to]);
      }
      check(Q(30, 'deg'), Q(engine.box(['Divide', 'Pi', 6]).N().json, 'rad'));
      check(Q(-15, 'deg'), Q(-0.2617993877991494, 'rad'));
      check(Q(15, 'deg'), 0.2617993877991494);
      check(Q(['Rational', 1, 2], 'turn'), Q(Math.PI, 'rad'));
      check(Q(1.1, ['Divide', 'deg', 's']), [
        'UnitConvert',
        Q(1.1, ['Divide', 'deg', 's']),
        ['Divide', 'rad', 'min'],
      ]);
      expect(different).toEqual([]);
    }
  });

  test('the machine numbers next to a rounded conversion are different', () => {
    const above = 3.1415926535897936;
    const below = 3.1415926535897927;
    for (const angle of [q(180, 'deg'), q(['Rational', 1, 2], 'turn')]) {
      expect(relation('Equal', angle, q(above, 'rad'))).toBe('False');
      expect(relation('Less', angle, q(above, 'rad'))).toBe('True');
      expect(relation('Equal', angle, q(below, 'rad'))).toBe('False');
      expect(relation('Greater', angle, q(below, 'rad'))).toBe('True');
    }
    // A big decimal keeps its digits beside a machine number in a coarser unit
    expect(
      relation(
        'Less',
        q(0.5, 'turn'),
        q({ num: '3.14159265358979323849' }, 'rad')
      )
    ).toBe('True');
    // An intermediate value of the conversion overflows (`180^140`)
    const deg140 = q(1.5, ['Power', 'deg', 140]);
    const rad140 = ['Power', 'rad', 140];
    const converted = ce.box(['UnitConvert', deg140.json, rad140]).evaluate()
      .op1.re;
    expect(converted).toBeGreaterThan(0);
    const smaller = q(converted * (1 - 2e-14), rad140);
    expect(relation('Greater', deg140, smaller)).toBe('True');
    expect(relation('Less', smaller, deg140)).toBe('True');
    // A big decimal in `dB` is equal to its converted value in `Np`. Two big
    // decimals whose doubles do not decide have no known order
    const long = [
      q({ num: '6.70000000000000001' }, 'dB'),
      q({ num: '0.77136600615300534' }, 'Np'),
    ] as const;
    for (const op of ['Equal', 'Less'])
      expect(relation(op, ...long)).toBe('inert');
    expect(long[0].isGreater(long[1])).toBe(undefined);
    expect(long[0].is(long[1])).toBe(true);
    for (let k = 1; k <= 40; k++) {
      const db = q({ num: `${k}.1234567890123456789` }, 'dB');
      const np = ce.box(['UnitConvert', db.json, 'Np']).evaluate();
      expect(relation('Equal', db, np)).toBe('True');
    }
    // 15 degrees has several rounded conversions: the values equal to it have
    // no gap, and the order changes once
    const bits = new Float64Array([0.2617993877991494]);
    const word = new BigInt64Array(bits.buffer);
    word[0] -= 8n;
    let orders = '';
    for (let i = 0; i < 16; i++, word[0]++) {
      const other = q(bits[0], 'rad');
      orders +=
        relation('Equal', q(15, 'deg'), other) === 'True'
          ? '='
          : relation('Greater', q(15, 'deg'), other) === 'True'
            ? '>'
            : '<';
    }
    expect(orders).toMatch(/^>+=+<+$/);
  });

  test('CE-4479: the witness as written', () => {
    const engine = new ComputeEngine();
    for (const source of [
      '1.1 m == (1.1 m |> ft)          // false, must be true',
      '3.1 ft == (3.1 ft |> m)         // false, must be true',
      '1.1 degC == (1.1 degC |> degF)  // false, must be true',
      '36.1 km/h == (36.1 km/h |> m/s) // false, must be true',
    ]) {
      const result = executeEpsil(engine, source);
      expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
        []
      );
      expect([source, result.value.symbol]).toEqual([source, 'True']);
    }
  });

  test('a machine number and its rounded conversion by a rational factor', () => {
    const kmh = ['Divide', 'km', 'h'];
    const ms = ['Divide', 'm', 's'];
    const pairs: [MathJsonExpression, MathJsonExpression][] = [
      ['m', 'ft'],
      ['degC', 'degF'],
      ['K', 'degC'],
      ['K', 'degF'],
      [ms, 'kn'],
      [kmh, ms],
      ['deg', 'turn'],
      ['J', 'eV'],
    ];
    for (const precision of [15, 21]) {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const different: string[] = [];
      const check = (from: MathJsonExpression, to: MathJsonExpression) => {
        // `0.013 K` and `-273.137 degC`: the offset cancels the value
        for (const x of [0.013, -17.7, 1.1, 32.1, 36.1, 99.9, 273.17]) {
          const a = engine.box(Q(x, from)).evaluate();
          const b = engine.function('UnitConvert', [a, engine.box(to)]);
          for (const [op, expected] of [
            ['Equal', 'True'],
            ['LessEqual', 'True'],
            ['Less', 'False'],
            ['Greater', 'False'],
          ])
            for (const operands of [
              [a, b.evaluate()],
              [b.evaluate(), a],
            ])
              if (engine.function(op, operands).evaluate().symbol !== expected)
                different.push(`${op} ${operands.join(' ')}`);
        }
      };
      for (const [from, to] of pairs) {
        check(from, to);
        check(to, from);
      }
      // The converted value is a subnormal double, with fewer digits
      const tiny = engine.box(Q(1.1e-305, 'm')).evaluate();
      const mega = engine
        .function('UnitConvert', [tiny, engine.box('Mm')])
        .evaluate();
      expect(engine.function('Equal', [tiny, mega]).evaluate().symbol).toBe(
        'True'
      );
      expect(engine.function('Less', [mega, tiny]).evaluate().symbol).toBe(
        'False'
      );
      expect(different).toEqual([]);
    }
  });

  test('a tie by a rational factor needs a rounded conversion', () => {
    // An exact magnitude is not a rounded value, although the float
    // `1000.0000000000001 m` converts to the float 1 in `km`
    expect(relation('Equal', q(1, 'km'), q(1000.0000000000001, 'm'))).toBe(
      'False'
    );
    expect(relation('Less', q(1, 'km'), q(1000.0000000000001, 'm'))).toBe(
      'True'
    );
    expect(relation('Equal', q(3, 'dm'), q(0.3, 'm'))).toBe('True');
    expect(relation('Equal', q(3, 'dm'), q(0.30000000000000004, 'm'))).toBe(
      'False'
    );
    // No rounding: the magnitudes compare as two numbers without units
    const double = 3.141592653589793;
    const dm3 = ['Power', 'dm', 3];
    expect(relation('Equal', q('Pi', 'L'), q(double, 'L'))).toBe('False');
    expect(relation('Equal', q('Pi', 'L'), q(double, dm3))).toBe('False');
    // A big decimal keeps its digits
    const long = q({ num: '1.10000000000000000001' }, 'm');
    expect(relation('Greater', long, q(110, 'cm'))).toBe('True');
    // The order changes once over consecutive doubles
    for (const [a, unit] of [
      [q(1.1, 'm'), 'ft'],
      [q(1.1, 'degC'), 'degF'],
      [q(273.17, 'K'), 'degC'],
    ] as const) {
      const bits = new Float64Array([
        ce.function('UnitConvert', [a, ce.box(unit)]).evaluate().op1.re,
      ]);
      const word = new BigInt64Array(bits.buffer);
      // One unit in the last place of `273.17` is 16,384 of `0.02`
      const step = unit === 'degC' ? 4096n : 1n;
      word[0] -= 12n * step;
      let orders = '';
      for (let i = 0; i < 25; i++, word[0] += step) {
        const other = q(bits[0], unit);
        orders +=
          relation('Equal', a, other) === 'True'
            ? '='
            : relation('Greater', a, other) === 'True'
              ? '>'
              : '<';
      }
      expect(orders).toMatch(/^>+=+<+$/);
    }
  });

  test('CE-4481: the witness as written', () => {
    const engine = new ComputeEngine();
    for (const [from, to] of [
      ['deg', 'rad'],
      ['m', 'ft'],
      ['m', 'cm'],
    ]) {
      const equal = (magnitude: MathJsonExpression) => {
        const quantity: MathJsonExpression = ['Quantity', magnitude, from];
        return engine
          .box(['Equal', quantity, ['UnitConvert', quantity, to]])
          .evaluate().symbol;
      };
      expect(equal(['Complex', 15.1, 1])).toBe('True');
      const different: number[] = [];
      for (let k = 0; k < 40; k++)
        if (equal(['Complex', k + 0.1, 1]) !== 'True') different.push(k);
      expect(different).toEqual([]);
    }
  });

  test('CE-4675: the witness as written', () => {
    const engine = new ComputeEngine();
    engine.precision = 15;
    const q: MathJsonExpression = [
      'Quantity',
      ['Complex', 15.17, 1.41],
      'deltaF',
    ];
    const sum: MathJsonExpression = ['Add', ['Quantity', 0, 'deltaK'], q];
    expect(engine.box(['Equal', sum, q]).evaluate().symbol).toBe('True');
    expect(engine.box(sum).evaluate().op1.re).toBe(8.427777777777777);
  });

  test('at machine precision, the parts of a complex temperature are converted as real magnitudes', () => {
    const engine = new ComputeEngine();
    engine.precision = 15;
    const magnitude = (x: MathJsonExpression) => engine.box(x).evaluate().op1;
    const expressions: ((
      q: (unit: string) => MathJsonExpression
    ) => MathJsonExpression)[] = [
      (q) => ['Add', ['Quantity', 1.5, 'deltaK'], q('deltaF')],
      (q) => ['Multiply', 2, q('degF')],
      (q) => ['Negate', q('degF')],
    ];
    const different: string[] = [];
    for (let k = 0; k < 40; k++) {
      const x = (k * 257 + 17) / 100;
      const complex = (unit: string): MathJsonExpression => [
        'Quantity',
        ['Complex', x, 1.41],
        unit,
      ];
      const real = (unit: string): MathJsonExpression => ['Quantity', x, unit];
      for (const f of expressions)
        if (magnitude(f(complex)).re !== magnitude(f(real)).re)
          different.push(`${x}: ${JSON.stringify(f(real))}`);
      // The imaginary part has no offset
      const im = magnitude([
        'Add',
        ['Quantity', 0, 'deltaK'],
        ['Quantity', ['Complex', 1.41, x], 'deltaF'],
      ]).im;
      if (im !== (x * 5) / 9) different.push(`${x}: imaginary part`);
    }
    expect(different).toEqual([]);
  });

  test('a complex magnitude and its conversion, for each kind of unit', () => {
    const magnitudes: MathJsonExpression[] = [
      ['Complex', 15.1, 1],
      ['Complex', -3.7, 0.1],
      ['Complex', 0, 1.1],
      ['Complex', 1, 1],
      ['Multiply', ['Sqrt', 2], 'ImaginaryUnit'],
      ['Add', ['Rational', 1, 3], ['Divide', 'ImaginaryUnit', 7]],
      // An imaginary part with more digits than a double
      ['Add', 2.5, ['Multiply', 'Pi', 'ImaginaryUnit']],
    ];
    const pairs: [MathJsonExpression, MathJsonExpression][] = [
      ['degC', 'degF'],
      ['degC', 'K'],
      ['deltaF', 'deltaK'],
      ['Np', 'dB'],
      ['J', 'eV'],
      ['percent', 'rad'],
      [
        ['Divide', 'km', 'h'],
        ['Divide', 'm', 's'],
      ],
    ];
    for (const precision of [15, 21]) {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const different: string[] = [];
      const check = (from: MathJsonExpression, to: MathJsonExpression) => {
        for (const magnitude of magnitudes) {
          const a = engine.box(Q(magnitude, from)).evaluate();
          const b = engine
            .function('UnitConvert', [a, engine.box(to)])
            .evaluate();
          for (const operands of [
            [a, b],
            [b, a],
          ])
            if (engine.function('Equal', operands).evaluate().symbol !== 'True')
              different.push(operands.join(' '));
        }
      };
      for (const [from, to] of pairs) {
        check(from, to);
        check(to, from);
      }
      expect(different).toEqual([]);
    }
  });

  test('two complex magnitudes that differ in one part are not equal', () => {
    const z = (re: number, im: number): MathJsonExpression => [
      'Complex',
      re,
      im,
    ];
    const a = q(z(15.1, 1), 'm');
    const [re, im] = [49.54068241469816, 3.2808398950131235];
    expect(relation('Equal', a, q(z(re, im), 'ft'))).toBe('True');
    expect(relation('Equal', a, q(z(49.5406824146982, im), 'ft'))).toBe(
      'False'
    );
    expect(relation('Equal', a, q(z(re, 3.2808398950131243), 'ft'))).toBe(
      'False'
    );
    expect(relation('Equal', a, q(re, 'ft'))).toBe('False');
    // The offset of a temperature unit applies to the real part only
    expect(relation('Equal', q(z(2, 1), 'degC'), q(z(275.15, 1), 'K'))).toBe(
      'True'
    );
    expect(
      relation('Equal', q(z(2, 1), 'degC'), q(z(275.15, 274.15), 'K'))
    ).toBe('False');
    // An infinite and an unknown magnitude
    expect(
      relation('Equal', q('ComplexInfinity', 'm'), q('ComplexInfinity', 'cm'))
    ).toBe('True');
    expect(relation('Equal', q('ComplexInfinity', 'm'), a)).toBe('False');
  });

  test('a sum converts a complex magnitude as a real one', () => {
    for (const precision of [15, 21]) {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const different: string[] = [];
      for (const [from, to] of [
        ['deg', 'rad'],
        ['ft', 'm'],
      ])
        for (let k = 0; k < 20; k++) {
          const a = engine.box(Q(['Complex', k + 0.1, 1.7], from)).evaluate();
          const sum = engine
            .function('Add', [engine.box(Q(0, to)), a])
            .evaluate();
          if (engine.function('Equal', [sum, a]).evaluate().symbol !== 'True')
            different.push(`${sum} ${a}`);
        }
      expect(different).toEqual([]);
    }
  });

  test('a sum of angles does not call a user function named `Power`', () => {
    const engine = new ComputeEngine();
    const sum = (magnitude: MathJsonExpression) =>
      engine
        .box(['Add', Q(1, 'rad'), Q(magnitude, 'deg')])
        .evaluate()
        .toString();
    const magnitudes: MathJsonExpression[] = [15.1, ['Complex', 15.1, 1]];
    const expected = magnitudes.map(sum);
    engine.pushScope();
    engine.declare('Power', 'function');
    engine.assign('Power', engine.expr(['Function', 7, 'a', 'b']));
    expect(magnitudes.map(sum)).toEqual(expected);
    engine.popScope();
  });

  test('a complex value out of the range of a double is not lost', () => {
    const convert = (magnitude: MathJsonExpression, from: string, to: string) =>
      ce.box(['UnitConvert', Q(magnitude, from), to]).evaluate();
    expect(convert(['Complex', 1e-300, 1e-300], 'm', 'Qm').op1.toString()).toBe(
      '(1e-330 + 1e-330i)'
    );
    expect(convert(['Complex', 1e300, 1e300], 'Qm', 'm').op1.toString()).toBe(
      '(1e+330 + 1e+330i)'
    );
    // The factor of `dB` to `Np` has no exact value
    const level = convert(
      ['Add', { num: '3.2e400' }, ['Complex', 0, 1]],
      'dB',
      'Np'
    );
    expect(level.op1.isFinite).toBe(true);
    const tiny = ['Add', { num: '1e-400' }, 'ImaginaryUnit'];
    const sum = ce
      .box(['Add', Q(0, 'Np'), Q(tiny as MathJsonExpression, 'dB')])
      .evaluate();
    expect(ce.function('Real', [sum.op1]).evaluate().isSame(0)).toBe(false);
    // The zero of a temperature is a value: 32 degF is 0 degC
    expect(convert(['Complex', 32, 9], 'degF', 'degC').op1.toString()).toBe(
      '5i'
    );
  });

  // The factor `6241509074460762607.8…` has no exact machine number
  test('the conversion of joules to electronvolts is a rounded value', () => {
    const converted = ce.box(['UnitConvert', Q(1.1, 'J'), 'eV']).evaluate();
    expect(converted.op1.toString()).toBe('6865659981906838868.55');
    const machine = new ComputeEngine({ precision: 'machine' });
    const rounded = machine.box(['UnitConvert', Q(1.1, 'J'), 'eV']).evaluate();
    expect(rounded.op1.re).toBe((1.1 * 1e28) / 1602176634);
    expect(rounded.op1.toString()).toBe('6865659981906840000');
  });

  test('CE-4589: the witness as written', () => {
    const engine = new ComputeEngine();
    for (const source of [
      'let v = 100 m / (9.58 s)\nv == (v |> km/h)',
      '1.1234567890123456789 m == (1.1234567890123456789 m |> ft)',
    ]) {
      const result = executeEpsil(engine, source);
      expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
        []
      );
      expect([source, result.value.symbol]).toEqual([source, 'True']);
    }
    const a: MathJsonExpression = ['Quantity', ['Measurement', 1.1, 0.1], 'm'];
    expect(
      engine.box(['Equal', a, ['UnitConvert', a, 'ft']]).evaluate().symbol
    ).toBe('True');
    // The two parts of a complex magnitude (the note on CE-4481 in the issue)
    const z = Q(['Add', ['Rational', 1, 3], ['Complex', 0, 0.7]], 'degF');
    expect(
      engine.box(['Equal', z, ['UnitConvert', z, 'degC']]).evaluate().symbol
    ).toBe('True');
  });

  test('a value lost by the doubles at machine precision', () => {
    const machine = new ComputeEngine({ precision: 'machine' });
    const order = (op: string) =>
      machine
        .box([
          op,
          ['Quantity', 2e-300, 'm'],
          ['Quantity', ['Multiply', 'Pi', ['Power', 10, -330]], 'Qm'],
        ])
        .evaluate()
        .toString();
    expect([order('Less'), order('Greater')]).toEqual(['True', 'False']);
  });

  test('a conversion rebuilds a measurement with the library operator', () => {
    const host = new ComputeEngine();
    const measured = host
      .box(['Quantity', ['Measurement', 1.1, 0.1], 'm'])
      .evaluate();
    host.pushScope();
    host.declare('Measurement', {
      signature: '(number, number) -> number',
      evaluate: ([x]) => x,
    });
    const converted = host
      .function('UnitConvert', [measured, host.box('cm')])
      .evaluate();
    host.popScope();
    expect(converted.op1.operator).toBe('Measurement');
  });

  test('a conversion keeps the digits of the working precision', () => {
    const converted = (
      magnitude: MathJsonExpression,
      from: string,
      to: string
    ) => ce.box(['UnitConvert', Q(magnitude, from), to]).evaluate();
    const text = (...args: Parameters<typeof converted>) =>
      converted(...args).op1.toString();
    expect(text(1.1, 'm', 'ft')).toBe('3.60892388451443569554');
    // An exact magnitude too, so that the conversion back is the same value
    expect(text(1, 'm', 'ft')).toBe('3.28083989501312335958');
    const back = ce
      .function('UnitConvert', [converted(5, 'm', 'ft'), ce.box('m')])
      .evaluate();
    expect(back.op1.is(5, 0)).toBe(true);
    // The double of the converted value is 0
    const tiny = converted(1e-300, 'm', 'Qm');
    expect(tiny.op1.toString()).toBe('1e-330');
    for (const [op, expected] of [
      ['Equal', 'True'],
      ['Less', 'False'],
      ['Greater', 'False'],
    ]) {
      expect(relation(op, q(1e-300, 'm'), tiny)).toBe(expected);
      expect(relation(op, tiny, q(1e-300, 'm'))).toBe(expected);
    }
    expect(relation('Greater', q(2e-300, 'm'), tiny)).toBe('True');
    // An exact magnitude whose double is 0
    const power: MathJsonExpression = ['Power', 10, -330];
    const deg15 = q(1e-300, ['Power', 'deg', 15]);
    const rad15 = q(power, ['Power', 'rad', 15]);
    expect(relation('Greater', deg15, rad15)).toBe('True');
    expect(relation('Less', rad15, deg15)).toBe('True');
    expect(relation('Equal', deg15, rad15)).toBe('False');
    const pi300 = q({ num: '3.14159265358979323846e-300' }, 'm');
    const pi330 = q(['Multiply', 'Pi', power], 'Qm');
    expect(relation('Equal', pi300, pi330)).toBe('True');
    expect(relation('Equal', pi330, pi300)).toBe('True');
    // A constant with a float leaf has only a double: `1e-330 Qm` is larger, and
    // its double 0 does not give the opposite order
    const constant = q(['Divide', 2.5e-300, 'Pi'], 'm');
    expect(relation('Less', q({ num: '1e-330' }, 'Qm'), constant)).toBe(
      'inert'
    );
    const large = q(['Divide', 2.5, 'Pi'], 'cm');
    expect(relation('Less', q({ num: '1e-330' }, 'm'), large)).toBe('True');
    // No exact factor orders these two, and their doubles are 0
    expect(relation('Equal', q({ num: '-1e-330' }, 'dB'), q(0, 'Np'))).not.toBe(
      'True'
    );
    expect(relation('Equal', q(power, 'dB'), q(0, 'Np'))).not.toBe('True');
    // Two imaginary parts whose double is 0
    const tinyImaginary = (re: number, im: string, unit: string) =>
      q(['Add', re, ['Multiply', { num: im }, 'ImaginaryUnit']], unit);
    const z = tinyImaginary(1, '1e-330', 'm');
    expect(relation('Equal', z, tinyImaginary(100, '1e-328', 'cm'))).toBe(
      'True'
    );
    expect(relation('Equal', z, tinyImaginary(100, '2e-328', 'cm'))).toBe(
      'False'
    );
    const ratio = ce
      .box([
        'Divide',
        Q(['Add', 1, ['Multiply', { num: '1e-330' }, 'ImaginaryUnit']], 'deg'),
        Q(1, 'rad'),
      ])
      .evaluate();
    expect(ce.function('Imaginary', [ratio]).evaluate().isSame(0)).toBe(false);
    expect(text(['Power', 10, 400], 'm', 'ft')).toBe(
      '3.28083989501312335958e+400'
    );
    const measured = converted(['Measurement', 1.1, 0.1], 'm', 'ft').op1;
    expect(measured.op1.toString()).toBe('3.60892388451443569554');
    expect(measured.op2.toString()).toBe('0.328083989501312335958');
    // The offset of a temperature applies to the nominal value only
    const reading = converted(['Measurement', 1, 5], 'degC', 'degF').op1;
    expect([reading.op1.re, reading.op2.re]).toEqual([33.8, 9]);
    // The ratio of two angles
    const measuredRatio = ce
      .box(['Divide', Q(['Measurement', 1.1, 0.1], 'rad'), Q(1, 'deg')])
      .evaluate();
    expect(measuredRatio.op1.toString()).toBe('63.0253574643905529645');
    expect(measuredRatio.op2.toString()).toBe('5.72957795130823208768');
    expect(
      ce
        .box(['Divide', Q(1.1, 'rad'), Q(1, 'deg')])
        .evaluate()
        .toString()
    ).toBe('63.0253574643905529645');
  });

  test('a big decimal and its conversion to another unit', () => {
    const pairs: [string, string][] = [
      ['m', 'ft'],
      ['cm', 'in'],
      ['degC', 'degF'],
      ['K', 'degC'],
      ['deg', 'rad'],
      ['J', 'eV'],
      ['dB', 'Np'],
    ];
    for (const precision of [15, 21, 40]) {
      const engine = new ComputeEngine();
      engine.precision = precision;
      const different: string[] = [];
      const check = (from: string, to: string) => {
        for (const x of ['0.0130123', '-17.7', '99.9', '273.17']) {
          const long = { num: `${x}234567890123456789012345678901234567891` };
          for (const m of [long, ['Measurement', long, 0.1]]) {
            const a = engine.box(Q(m as MathJsonExpression, from)).evaluate();
            const b = engine
              .function('UnitConvert', [a, engine.box(to)])
              .evaluate();
            for (const [op, expected] of [
              ['Equal', 'True'],
              ['LessEqual', 'True'],
              ['Less', 'False'],
              ['Greater', 'False'],
            ])
              for (const operands of [
                [a, b],
                [b, a],
              ])
                if (
                  engine.function(op, operands).evaluate().symbol !== expected
                )
                  different.push(`${op} ${operands.join(' ')}`);
          }
        }
      };
      for (const [from, to] of pairs) {
        check(from, to);
        check(to, from);
      }
      expect(different).toEqual([]);
    }
  });

  test('the order changes once over the big decimals near a converted value', () => {
    // The equal values have no gap: one unit in the last place of `1.1 m` is
    // three of the value in feet
    const a = q(1.1, 'm');
    let orders = '';
    for (let k = 540; k <= 570; k++) {
      const b = q({ num: `3.60892388451443569${k}` }, 'ft');
      const equal = relation('Equal', a, b) === 'True';
      expect(relation('Equal', b, a)).toBe(equal ? 'True' : 'False');
      if (k === 554) expect(equal).toBe(true);
      orders += equal ? '=' : relation('Greater', a, b) === 'True' ? '>' : '<';
    }
    expect(orders).toMatch(/^>{10,}={1,5}<{10,}$/);
  });

  // `degC` and `K` have one scale: the conversion goes to the same unit for
  // both orders of the operands, so its rounding is the same
  test('two units with one scale and an offset', () => {
    const kelvin = q({ num: '3.14159265358979323849' }, 'K');
    // The value of `kelvin` in `degC`, rounded to 21 digits (CE-4589)
    const rounded = q({ num: '-270.008407346410206762' }, 'degC');
    expect(relation('Equal', rounded, kelvin)).toBe('True');
    expect(relation('Equal', kelvin, rounded)).toBe('True');
    expect(relation('Less', rounded, kelvin)).toBe('False');
    for (const celsius of [
      q({ num: '-270.008407346410206763' }, 'degC'),
      q(['Subtract', 'Pi', ['Rational', 5463, 20]], 'degC'),
    ]) {
      expect(relation('Equal', celsius, kelvin)).toBe('False');
      expect(relation('Equal', kelvin, celsius)).toBe('False');
      expect(relation('Less', celsius, kelvin)).toBe('True');
      expect(relation('Greater', kelvin, celsius)).toBe('True');
      expect(relation('LessEqual', kelvin, celsius)).toBe('False');
    }
  });

  // Under `.N()`, the exact magnitude decides, as for two numbers
  test('exact magnitudes under N()', () => {
    const tiny = Q(['Add', 1, ['Power', 10, -30]], 'm');
    expect(evalStr(['Less', Q(1, 'm'), tiny])).toBe('True');
    expect(nStr(['Less', Q(1, 'm'), tiny])).toBe('True');
    expect(nStr(['Less', 1, ['Add', 1, ['Power', 10, -30]]])).toBe('True');
    expect(nStr(['Equal', Q(1, 'm'), tiny])).toBe('False');
    expect(nStr(['NotEqual', Q(1, 'm'), tiny])).toBe('True');
    expect(nStr(['Less', Q(1, 'm'), tiny, Q(2, 'm')])).toBe('True');
    expect(
      nStr(['Less', Q(1, 'km'), Q(['Add', 1000, ['Power', 10, -30]], 'm')])
    ).toBe('True');
  });

  test('exact magnitudes under N(), asynchronous route', async () => {
    const r = await ce
      .box(['Less', Q(1, 'm'), Q(['Add', 1, ['Power', 10, -30]], 'm')])
      .evaluateAsync({ numericApproximation: true });
    expect(r.symbol).toBe('True');
  });

  // A unit whose scale is not exact still converts to itself exactly
  test('identical units', () => {
    const tiny: MathJsonExpression = ['Add', 1, ['Power', 10, -16]];
    expect(q(1, 'in').isEqual(q(tiny, 'in'))).toBe(false);
    expect(q(1, 'Da').isEqual(q(tiny, 'Da'))).toBe(false);
    expect(q(1, 'deg').isEqual(q(tiny, 'deg'))).toBe(false);
    const sqrtM: MathJsonExpression = ['Power', 'm', ['Rational', 1, 2]];
    expect(q(1, sqrtM).isEqual(q(tiny, sqrtM))).toBe(false);
    expect(q(1, sqrtM).isEqual(q(1, sqrtM))).toBe(true);
  });

  // The imaginary part is read on the full representation: the double of
  // `10⁻⁸⁰⁰` is `0`
  test('a complex magnitude with a tiny imaginary part', () => {
    const z: MathJsonExpression = [
      'Add',
      1,
      ['Multiply', ['Power', 10, -800], 'ImaginaryUnit'],
    ];
    expect(q(z, 'm').isEqual(q(1, 'm'))).toBe(false);
    expect(evalStr(['Equal', Q(z, 'm'), Q(1, 'm')])).not.toBe('True');
    const w: MathJsonExpression = [
      'Add',
      'Pi',
      ['Multiply', ['Power', 10, -800], 'ImaginaryUnit'],
    ];
    expect(q(w, 'm').isEqual(q('Pi', 'm'))).toBe(undefined);
  });

  // A float magnitude makes the extremum inexact, as a float operand does
  test('an extremum with a float quantity and NaN', () => {
    expect(evalStr(['Max', Q(1.5, 'm'), 'NaN'])).toBe('NaN');
    expect(evalStr(['Max', 1.5, 'NaN'])).toBe('NaN');
    expect(evalStr(['Max', Q(1, 'm'), 'NaN'])).toBe('NaN');
  });

  // The units defined by an exact decimal number convert exactly
  test('decimal unit scales', () => {
    expect(
      q(1, 'in').isEqual(
        q(['Rational', 254000000000001, 100000000000000], 'cm')
      )
    ).toBe(false);
    expect(q(1, 'in').isEqual(q(['Rational', 254, 100], 'cm'))).toBe(true);
    expect(q(1, 'mi').isEqual(q(1609344, 'mm'))).toBe(true);
    expect(q(1, 'Ym').isEqual(q(['Power', 10, 24], 'm'))).toBe(true);
    expect(q(1, 'Ym').isEqual(q(['Add', ['Power', 10, 24], 1], 'm'))).toBe(
      false
    );
    expect(q(1, 'Yg').isEqual(q(['Power', 10, 21], 'kg'))).toBe(true);
    expect(
      q(1, 'eV').isEqual(q(['Rational', 1602176635, ['Power', 10, 28]], 'J'))
    ).toBe(false);
    expect(
      q(1, 'keV').isEqual(q(['Rational', 1602176634, ['Power', 10, 25]], 'J'))
    ).toBe(true);
  });

  // The scale of an angle unit is a rational multiple of π (`deg` is
  // `π/180 rad`): two exact magnitudes compare exactly
  test('angle units', () => {
    const tiny: MathJsonExpression = ['Power', 10, -30];
    const piOver180: MathJsonExpression = ['Divide', 'Pi', 180];
    expect(q(180, 'deg').isEqual(q('Pi', 'rad'))).toBe(true);
    expect(q(1, 'deg').isEqual(q(['Add', piOver180, tiny], 'rad'))).toBe(false);
    expect(q(1, 'deg').isLess(q(['Add', piOver180, tiny], 'rad'))).toBe(true);
    expect(q(1, 'deg').isGreater(q(['Subtract', piOver180, tiny], 'rad'))).toBe(
      true
    );
    expect(
      evalStr(['Less', Q(1, 'deg'), Q(['Add', piOver180, tiny], 'rad')])
    ).toBe('True');
    expect(
      nStr(['Less', Q(1, 'deg'), Q(['Add', piOver180, tiny], 'rad')])
    ).toBe('True');
    expect(
      nStr(['Equal', Q(1, 'deg'), Q(['Add', piOver180, tiny], 'rad')])
    ).toBe('False');
    // `.is()` keeps the tolerance
    expect(q(1, 'deg').is(q(['Add', piOver180, tiny], 'rad'))).toBe(true);
    // The parse route
    const deg = ce.parse('1\\,\\mathrm{deg}').evaluate();
    const rad = ce
      .parse('(\\frac{\\pi}{180}+10^{-30})\\cdot 1\\,\\mathrm{rad}')
      .evaluate();
    expect(deg.isEqual(rad)).toBe(false);
    expect(deg.isLess(rad)).toBe(true);
    expect(rad.isGreater(deg)).toBe(true);
    expect(
      ce
        .parse(
          '1\\,\\mathrm{deg}<(\\frac{\\pi}{180}+10^{-30})\\cdot 1\\,\\mathrm{rad}'
        )
        .evaluate().symbol
    ).toBe('True');
    expect(
      ce.parse('180\\,\\mathrm{deg}=\\pi\\cdot 1\\,\\mathrm{rad}').evaluate()
        .symbol
    ).toBe('True');
    expect(q(1, 'turn').isEqual(q(['Multiply', 2, 'Pi'], 'rad'))).toBe(true);
    expect(q(1, 'turn').isEqual(q(360, 'deg'))).toBe(true);
    expect(q(1, 'deg').isEqual(q(60, 'arcmin'))).toBe(true);
    expect(q(1, 'arcmin').isEqual(q(60, 'arcsec'))).toBe(true);
    expect(q(1, 'arcmin').isEqual(q(['Add', 60, tiny], 'arcsec'))).toBe(false);
    expect(
      q(90, ['Divide', 'deg', 's']).isEqual(
        q(['Divide', 'Pi', 2], ['Divide', 'rad', 's'])
      )
    ).toBe(true);
    expect(
      evalStr(['Max', Q(1, 'deg'), Q(['Add', piOver180, tiny], 'rad')])
    ).toBe(evalStr(Q(['Add', piOver180, tiny], 'rad')));
    expect(
      evalStr(['Sort', ['List', Q(1, 'turn'), Q(1, 'rad'), Q(1, 'deg')]])
    ).toBe('[1 deg,1 rad,1 turn]');
  });

  // The scale of `Da` is a measured value. Its decimal number in the unit
  // table is its definition: the conversion is exact
  test('the dalton', () => {
    const daInKg: MathJsonExpression = [
      'Rational',
      16605390666,
      ['Power', 10, 37],
    ];
    expect(q(1, 'Da').isEqual(q(1.6605390666e-27, 'kg'))).toBe(true);
    expect(q(1, 'Da').isEqual(q(daInKg, 'kg'))).toBe(true);
    expect(
      q(1, 'Da').isEqual(q(['Add', daInKg, ['Power', 10, -60]], 'kg'))
    ).toBe(false);
    expect(
      q(1, 'Da').isLess(q(['Add', daInKg, ['Power', 10, -60]], 'kg'))
    ).toBe(true);
  });

  // The conversion of a value is exact when one unit is a whole multiple of
  // the other (CE-3866), and when the factor holds π (CE-3920)
  test('the conversion of an angle', () => {
    expect(evalStr(['UnitConvert', Q(180, 'deg'), 'rad'])).toBe(
      'quantity(pi, rad)'
    );
    expect(evalStr(['UnitConvert', Q('Pi', 'rad'), 'deg'])).toBe('180 deg');
    expect(evalStr(['UnitConvert', Q(90, 'deg'), 'turn'])).toBe(
      'quantity(1/4, turn)'
    );
    expect(evalStr(['UnitConvert', Q(1, 'Da'), 'kg'])).toBe(
      '1.6605390666e-27 kg'
    );
  });
});

// Two values with different physical dimensions are not equal, and their
// order has no meaning (`quantityDimensionsDiffer()`,
// `src/compute-engine/library/quantity-compare.ts`).
describe('QUANTITIES OF DIFFERENT DIMENSIONS', () => {
  const Q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ['Quantity', mag, unit] as MathJsonExpression;
  const q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ce.box(Q(mag, unit)).evaluate();
  const evalStr = (x: MathJsonExpression) => {
    const r = ce.box(x).evaluate();
    return r.symbol ?? r.operator;
  };
  const nStr = (x: MathJsonExpression) => {
    const r = ce.box(x).N();
    return r.symbol ?? r.operator;
  };

  // The dimension is part of the value: the magnitude does not change the
  // answer
  test('a symbolic magnitude', () => {
    expect(q('x', 'm').isEqual(q(6, 's'))).toBe(false);
    expect(q('x', 'm').isIdenticallyEqual(q('y', 's'))).toBe(false);
    expect(q('x', 'm').isLess(q(6, 's'))).toBe(undefined);
    expect(evalStr(['Equal', Q('x', 'm'), Q(6, 's')])).toBe('False');
    expect(evalStr(['NotEqual', Q('x', 'm'), Q(6, 's')])).toBe('True');
    expect(evalStr(['Less', Q('x', 'm'), Q(6, 's')])).toBe('Less');
    // The same dimension: the magnitude decides, and it has no value
    expect(evalStr(['Equal', Q('x', 'm'), Q(6, 'km')])).toBe('Equal');
  });

  test('under N()', () => {
    expect(nStr(['Equal', Q(6, 'W'), Q(6, 'm')])).toBe('False');
    expect(nStr(['NotEqual', Q(6, 'W'), Q(6, 'm')])).toBe('True');
    expect(nStr(['Equal', Q(6, 'm'), 6])).toBe('False');
    expect(nStr(['Less', Q(6, 'W'), Q(6, 'm')])).toBe('Less');
  });

  test('a quantity and a string', () => {
    expect(evalStr(['Equal', Q(6, 'm'), { str: 'ab' }])).toBe('False');
    expect(evalStr(['NotEqual', Q(6, 'm'), { str: 'ab' }])).toBe('True');
    expect(nStr(['Equal', Q(6, 'm'), { str: 'ab' }])).toBe('False');
    expect(q(6, 'm').isEqual(ce.string('ab'))).toBe(false);
    expect(evalStr(['Equal', Q(6, 'm'), { str: 'ab' }, Q(600, 'cm')])).toBe(
      'False'
    );
  });

  // A constant symbol is tested by its value, and the boolean constants
  // are not numbers
  test('a quantity and a constant symbol', () => {
    ce.declare('qConstLength', {
      constant: true,
      value: ce.box(['Quantity', 6, 'm']),
    });
    expect(evalStr(['Equal', Q(6, 'm'), 'qConstLength'])).toBe('True');
    expect(evalStr(['Equal', Q(600, 'cm'), 'qConstLength'])).toBe('True');
    expect(evalStr(['Equal', Q(6, 'm'), 'False'])).toBe('False');
    expect(evalStr(['NotEqual', Q(6, 'm'), 'False'])).toBe('True');
    expect(q(6, 'm').isEqual(ce.False)).toBe(false);
  });

  // A dimensionless quantity is never a string or a boolean
  test('a dimensionless quantity and a string or a boolean', () => {
    expect(evalStr(['Equal', Q(6, 'percent'), { str: 'a' }])).toBe('False');
    expect(evalStr(['NotEqual', Q(6, 'percent'), { str: 'a' }])).toBe('True');
    expect(evalStr(['Equal', Q(6, 'percent'), 'True'])).toBe('False');
    expect(evalStr(['NotEqual', Q(6, 'percent'), 'True'])).toBe('True');
    expect(evalStr(['Equal', Q(30, 'deg'), 'False'])).toBe('False');
    expect(q(6, 'percent').isEqual(ce.string('a'))).toBe(false);
    expect(q(6, 'percent').isEqual(ce.True)).toBe(false);
    expect(q(6, 'percent').isLess(ce.string('a'))).toBe(undefined);
    expect(nStr(['Equal', Q(6, 'percent'), { str: 'a' }])).toBe('False');
    const p = ce.parse('6\\,\\mathrm{percent}').evaluate();
    expect(p.isEqual(ce.parse('\\text{a}').evaluate())).toBe(false);
    expect(ce.parse('6\\,\\mathrm{percent}=\\text{a}').evaluate().symbol).toBe(
      'False'
    );
    expect(ce.parse('6\\,\\mathrm{percent}=\\top').evaluate().symbol).toBe(
      'False'
    );
    expect(
      ce.parse('6\\,\\mathrm{percent}\\ne\\text{a}').evaluate().symbol
    ).toBe('True');
  });

  test('a chain', () => {
    expect(evalStr(['Equal', Q(6, 'W'), Q(6, 'W'), Q(6, 'm')])).toBe('False');
    expect(evalStr(['NotEqual', Q(6, 'W'), Q(6, 'm'), Q(7, 'W')])).toBe('True');
  });

  // A number that is the value of an expression or of a symbol
  test('a quantity and an expression with a number value', () => {
    expect(evalStr(['Equal', Q(5, 'm'), ['Add', 2, 3]])).toBe('False');
    expect(q(6, 'm').isEqual(6)).toBe(false);
    expect(q(6, 'm').isEqual(ce.box(['Sqrt', 2]))).toBe(false);
  });

  // Not decided: a unit that is not in the unit table, a value that is not
  // known to be a number, a quantity with a logarithmic unit and a number, an
  // absent magnitude
  test('undecided cases', () => {
    expect(q(6, 'foo').isEqual(q(6, 'm'))).toBe(undefined);
    expect(evalStr(['Equal', Q(6, 'foo'), Q(6, 'm')])).toBe('Equal');
    expect(q(6, 'm').isEqual(ce.box('y'))).toBe(undefined);
    expect(evalStr(['Equal', Q(6, 'm'), 'y'])).toBe('Equal');
    expect(q(6, 'percent').isEqual(ce.box('y'))).toBe(undefined);
    expect(q(6, 'dB').isEqual(ce.box(6))).toBe(undefined);
    expect(q(6, 'Np').isEqual(ce.box(6))).toBe(undefined);
    expect(q('Missing', 'm').isEqual(q(6, 's'))).toBe(undefined);
    // A quantity is not a collection (its type is `quantity`): the
    // comparison with a list is element-wise, as for a number
    expect(
      ce
        .box(['Equal', Q(6, 'm'), ['List', Q(6, 'm'), Q(600, 'cm')]])
        .evaluate()
        .toString()
    ).toBe('[True,True]');
    // A quantity with a logarithmic unit and a number
    expect(evalStr(['Equal', Q(6, 'dB'), 6])).toBe('Equal');
    // A logarithmic unit and a ratio
    expect(evalStr(['Equal', Q(1, 'dB'), Q(1, 'percent')])).toBe('Equal');
    expect(evalStr(['Equal', Q('Missing', 'm'), Q(6, 's')])).not.toBe('False');
  });

  // Two dimensionless units compare by value
  test('two dimensionless units', () => {
    expect(q(50, 'percent').isEqual(q(500000, 'ppm'))).toBe(true);
    expect(evalStr(['Equal', Q(1, 'percent'), Q(1, 'rad')])).toBe('False');
    expect(q(1, 'percent').isLess(q(1, 'rad'))).toBe(true);
  });

  test('a filter over a list of mixed quantities', () => {
    expect(
      ce
        .box([
          'Filter',
          ['List', Q(6, 'W'), Q(6, 'm'), Q(600, 'cm')],
          ['Function', ['Equal', 'q', Q(6, 'm')], 'q'],
        ])
        .evaluate()
        .toString()
    ).toBe('[6 m,600 cm]');
  });
});

// A quantity whose unit is dimensionless and not logarithmic is compared
// with a number as a value: the number has a unit of scale 1
// (`compareQuantities()`, `src/compute-engine/library/quantity-compare.ts`).
describe('A DIMENSIONLESS QUANTITY AND A NUMBER', () => {
  const Q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ['Quantity', mag, unit] as MathJsonExpression;
  const q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ce.box(Q(mag, unit)).evaluate();
  const str = (r: Expression) => r.symbol ?? r.toString();
  const evalStr = (x: MathJsonExpression) => str(ce.box(x).evaluate());
  const nStr = (x: MathJsonExpression) => str(ce.box(x).N());

  test('every dimensionless unit of the unit table', () => {
    expect(q(6, 'percent').isEqual(ce.box(0.06))).toBe(true);
    expect(q(2, 'ppm').isEqual(ce.box(['Rational', 2, 1000000]))).toBe(true);
    expect(q(2, 'rad').isEqual(ce.box(2))).toBe(true);
    expect(q(180, 'deg').isEqual(ce.Pi)).toBe(true);
    expect(q(100, 'grad').isEqual(ce.box(['Divide', 'Pi', 2]))).toBe(true);
    expect(q(1, 'turn').isEqual(ce.box(['Multiply', 2, 'Pi']))).toBe(true);
    expect(q(60, 'arcmin').isEqual(ce.box(['Divide', 'Pi', 180]))).toBe(true);
    expect(q(3600, 'arcsec').isEqual(ce.box(['Divide', 'Pi', 180]))).toBe(true);
    // A compound unit whose dimension is zero
    expect(q(1, ['Divide', 'm', 'km']).isEqual(ce.box(0.001))).toBe(true);
  });

  test('exact comparison of two exact values', () => {
    // `π/180 + 10⁻³⁰` is not `1 deg`, also at the working precision
    const tiny = ['Power', 10, -30] as MathJsonExpression;
    const piOver180 = ['Divide', 'Pi', 180] as MathJsonExpression;
    expect(q(1, 'deg').isEqual(ce.box(['Add', piOver180, tiny]))).toBe(false);
    expect(q(1, 'deg').isLess(ce.box(['Add', piOver180, tiny]))).toBe(true);
    expect(evalStr(['Less', Q(1, 'deg'), ['Add', piOver180, tiny]])).toBe(
      'True'
    );
    // Under `.N()` too
    expect(nStr(['Less', Q(1, 'deg'), ['Add', piOver180, tiny]])).toBe('True');
    expect(nStr(['Equal', Q(1, 'deg'), ['Add', piOver180, tiny]])).toBe(
      'False'
    );
    const half = ['Subtract', ['Rational', 1, 2], tiny] as MathJsonExpression;
    expect(nStr(['Less', Q(half, 'rad'), ['Rational', 1, 2]])).toBe('True');
    expect(nStr(['Less', ['Rational', 1, 2], Q(half, 'rad')])).toBe('False');
    // `.is()` keeps the tolerance
    expect(q(1, 'deg').is(ce.box(['Add', piOver180, tiny]))).toBe(true);
  });

  test('a JavaScript number', () => {
    expect(q(6, 'percent').is(0.06)).toBe(true);
    expect(q(6, 'percent').is(0.07)).toBe(false);
    expect(q(6, 'percent').is(0.0600000001, 1e-6)).toBe(true);
    expect(q(100, 'percent').is(1n)).toBe(true);
    expect(q(6, 'percent').isLess(0.07)).toBe(true);
    expect(q(6, 'percent').isGreater(0.05)).toBe(true);
    expect(q(6, 'percent').isLessEqual(0.06)).toBe(true);
    expect(q(6, 'm').is(6)).toBe(false);
  });

  test('`.is()` is symmetric', () => {
    expect(ce.box(0.06).is(q(6, 'percent'))).toBe(true);
    expect(ce.box(['Rational', 3, 50]).is(q(6, 'percent'))).toBe(true);
    expect(ce.Pi.is(q(180, 'deg'))).toBe(true);
    expect(ce.box(['Divide', 'Pi', 6]).is(q(30, 'deg'))).toBe(true);
    expect(ce.Pi.is(q(179, 'deg'))).toBe(false);
  });

  test('a number that is the value of an expression or of a symbol', () => {
    ce.assign('ratioValue', 0.06);
    const r = ce.box('ratioValue');
    expect(q(6, 'percent').isEqual(r)).toBe(true);
    expect(q(6, 'percent').is(r)).toBe(true);
    expect(r.is(q(6, 'percent'))).toBe(true);
    expect(q(6, 'percent').isLessEqual(r)).toBe(true);
    expect(evalStr(['Equal', Q(6, 'percent'), 'ratioValue'])).toBe('True');
    expect(q(6, 'percent').isEqual(ce.box(['Add', 0.05, 0.01]))).toBe(true);
    expect(q(6, 'percent').isLess(ce.box(['Add', 0.05, 0.02]))).toBe(true);
    expect(ce.box(['Add', 0.05, 0.02]).isGreater(q(6, 'percent'))).toBe(true);
  });

  test('a chain', () => {
    expect(evalStr(['Less', Q(6, 'percent'), 0.07, Q(8, 'percent')])).toBe(
      'True'
    );
    expect(evalStr(['Equal', Q(180, 'deg'), 'Pi', Q(0.5, 'turn')])).toBe(
      'True'
    );
    expect(evalStr(['Equal', Q(180, 'deg'), 'Pi', Q(1, 'turn')])).toBe('False');
  });

  test('Max, Min, Sort and Clamp', () => {
    // The operand is kept as it is written
    expect(evalStr(['Max', Q(6, 'percent'), 0.05])).toBe('6 percent');
    expect(evalStr(['Max', 0.05, Q(6, 'percent')])).toBe('6 percent');
    expect(nStr(['Max', Q(6, 'percent'), 0.05])).toBe('6 percent');
    expect(evalStr(['Min', Q(6, 'percent'), 0.05])).toBe('0.05');
    expect(evalStr(['Min', Q(6, 'percent'), 0.05, Q(4, 'percent')])).toBe(
      '4 percent'
    );
    expect(evalStr(['Max', 'Pi', Q(181, 'deg')])).toBe('181 deg');
    expect(
      evalStr([
        'Sort',
        ['List', Q(6, 'percent'), 0.05, Q(1, 'rad'), 'Pi', Q(90, 'deg')],
      ])
    ).toBe('[0.05,6 percent,1 rad,90 deg,pi]');
    expect(evalStr(['Clamp', Q(6, 'percent'), 0, 0.05])).toBe('0.05');
    expect(evalStr(['Clamp', 0.5, Q(10, 'percent'), Q(20, 'percent')])).toBe(
      '20 percent'
    );
    // A quantity with a dimension is not ordered against a number
    expect(evalStr(['Max', Q(6, 'm'), 0.05])).toBe('max(6 m, 0.05)');
  });

  test('a logarithmic unit is not compared with a number', () => {
    expect(evalStr(['Max', Q(6, 'dB'), 5])).toBe('max(6 dB, 5)');
    expect(q(1, 'dB').isEqual(q(1, 'percent'))).toBe(undefined);
    expect(q(1, 'dB').isLess(q(1, 'Np'))).toBe(true);
    expect(q(1, 'dB').isEqual(q(1, 'dB'))).toBe(true);
    expect(q(1, 'dB').isLess(q(2, 'dB'))).toBe(true);
  });

  test('the parse route', () => {
    const parsed = (latex: string) => str(ce.parse(latex).evaluate());
    expect(parsed('6\\,\\mathrm{percent} = 0.06')).toBe('True');
    expect(parsed('6\\,\\mathrm{percent} < 0.07')).toBe('True');
    expect(parsed('180\\,\\mathrm{deg} = \\pi')).toBe('True');
    expect(parsed('30\\,\\mathrm{deg} = \\frac{\\pi}{6}')).toBe('True');
    expect(parsed('\\pi\\,\\mathrm{rad} = \\pi')).toBe('True');
    expect(parsed('\\max(6\\,\\mathrm{percent}, 0.05)')).toBe('6 percent');
  });
});

// A quantity whose magnitude is an expression with no unknowns is compared
// by its value on every route, as the `Equal` operator compares it.
describe('A QUANTITY WHOSE MAGNITUDE IS AN EXPRESSION', () => {
  const Q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ['Quantity', mag, unit] as MathJsonExpression;
  const q = (mag: MathJsonExpression, unit: MathJsonExpression) =>
    ce.box(Q(mag, unit));

  test('a sum of floats', () => {
    const a = q(2, 'm');
    const b = q(['Add', 1.5, 0.5], 'm');
    expect(a.isEqual(b)).toBe(true);
    expect(b.isEqual(a)).toBe(true);
    expect(a.is(b)).toBe(true);
    expect(a.isIdenticallyEqual(b)).toBe(true);
    expect(a.isLess(q(['Add', 1.5, 1], 'm'))).toBe(true);
    expect(q(['Add', 1.5, 1], 'm').isGreater(a)).toBe(true);
    expect(
      ce.box(['Equal', Q(2, 'm'), Q(['Add', 1.5, 0.5], 'm')]).evaluate().symbol
    ).toBe('True');
  });

  test('a symbol with a value', () => {
    ce.assign('magnitudeValue', 2);
    const c = q('magnitudeValue', 'm');
    expect(q(2, 'm').isEqual(c)).toBe(true);
    expect(c.isLessEqual(q(200, 'cm'))).toBe(true);
    expect(c.isLess(q(3, 'm'))).toBe(true);
  });

  test('a magnitude with an unknown is not decided', () => {
    expect(q(['Add', 3, 'x'], 'm').isEqual(q(2, 'm'))).toBe(undefined);
  });

  test('CE-4367: the witness as written', () => {
    const ce = new ComputeEngine(); // 21 digits
    const third: MathJsonExpression = ['N', ['Rational', 1, 3]];
    const q = ce.box(['Quantity', ['Multiply', 3, third], 'm']);
    const m = ce.box(['Quantity', 1, 'm']);
    expect(q.evaluate().toString()).toBe('0.999999999999999999999 m');
    expect([q.isEqual(m), q.isLess(m)]).toEqual([false, true]);
    expect(ce.function('Equal', [q, m]).evaluate().symbol).toBe('False');
    expect(ce.function('Less', [q, m]).evaluate().symbol).toBe('True');
  });

  // The leaves of these magnitudes are exact, and their values are floats: the
  // methods compare the values, as the operators do.
  describe('CE-4367: a float value from exact leaves', () => {
    const ce = new ComputeEngine();
    const below: MathJsonExpression = [
      'Multiply',
      3,
      ['N', ['Rational', 1, 3]],
    ];
    ce.declare('floatConstant', {
      type: 'real',
      isConstant: true,
      value: ce.number({ num: '0.999999999999999999999' }),
    });
    ce.declare('floatAlias', {
      type: 'real',
      isConstant: true,
      value: ce.symbol('floatConstant'),
    });
    ce.assign(
      'timesThird',
      ce.box([
        'Function',
        ['Multiply', 'x', { num: '0.333333333333333333333' }],
        'x',
      ])
    );

    const methods = (a: MathJsonExpression, b: MathJsonExpression) => {
      const [x, y] = [ce.box(a), ce.box(b)];
      return [x.isEqual(y), x.isLess(y), x.isGreater(y)];
    };
    const operators = (a: MathJsonExpression, b: MathJsonExpression) =>
      ['Equal', 'Less', 'Greater'].map(
        (op) => ce.box([op, a, b]).evaluate().symbol === 'True'
      );

    test.each<[string, MathJsonExpression, MathJsonExpression]>([
      ['two units', Q(below, 'm'), Q(100, 'cm')],
      ['a constant with a float value', Q('floatConstant', 'm'), Q(1, 'm')],
      ['a constant that names it', Q('floatAlias', 'm'), Q(1, 'm')],
      ['a user function', Q(['timesThird', 3], 'm'), Q(1, 'm')],
      ['a measurement', Q(['Measurement', below, 0.1], 'm'), Q(1, 'm')],
      ['percent', Q(below, 'percent'), ['Rational', 1, 100]],
      ['a number', ['Divide', below, 100], Q(1, 'percent')],
    ])('%s: less', (_name, a, b) => {
      expect(methods(a, b)).toEqual([false, true, false]);
      expect(operators(a, b)).toEqual([false, true, false]);
      expect(methods(b, a)).toEqual([false, false, true]);
      // `.is()` keeps the tolerance
      expect(ce.box(a).is(ce.box(b))).toBe(true);
    });

    test.each<[string, MathJsonExpression, MathJsonExpression]>([
      [
        'a rounded conversion',
        Q(['N', ['Rational', 1, 3]], 'm'),
        Q(['Rational', 100, 3], 'cm'),
      ],
      ['the float of π', Q(['N', 'Pi'], 'rad'), Q(180, 'deg')],
      ['an exact constant', Q('Pi', 'm'), Q(['Multiply', 100, 'Pi'], 'cm')],
    ])('%s: equal', (_name, a, b) => {
      expect(methods(a, b)).toEqual([true, false, false]);
      expect(operators(a, b)).toEqual([true, false, false]);
      expect(methods(b, a)).toEqual([true, false, false]);
    });

    // The value of `N(5/2)/π` is `2.5/π`, a constant with a float leaf: its
    // order is not known when the doubles do not separate the values.
    test('a value that keeps a float beside π is not decided', () => {
      const a = Q(['Divide', ['N', ['Rational', 5, 2]], 'Pi'], 'm');
      const b = Q(['Divide', 5, ['Multiply', 2, 'Pi']], 'm');
      expect(methods(a, b)).toEqual([undefined, undefined, undefined]);
      expect(ce.box(['Equal', a, b]).evaluate().operator).toBe('Equal');
      expect(methods(a, Q(1, 'm'))).toEqual([false, true, false]);
    });
  });
});

// A quantity whose compound unit cancels is the plain number of its
// magnitude, as the quotient of two quantities with the same unit is.
describe('A QUANTITY WHOSE UNIT CANCELS', () => {
  test.each<[MathJsonExpression, MathJsonExpression]>([
    [['Quantity', 2, ['Divide', 'm', 'm']], 2],
    [['Quantity', 2, ['Multiply', 'm', ['Power', 'm', -1]]], 2],
    [['Quantity', 2, { str: 'm/m' }], 2],
    [['Quantity', 'Pi', ['Divide', 'rad', 'rad']], 'Pi'],
    [
      ['Quantity', ['Measurement', 2, 0.1], ['Divide', 's', 's']],
      ['Measurement', 2, 0.1],
    ],
  ])('%j', (json, expected) => {
    expect(ce.box(json).json).toEqual(expected);
  });

  test('the parse route', () => {
    expect(ce.parse('2\\,\\mathrm{m/m}').json).toEqual(2);
    expect(ce.parse('2\\,\\mathrm{m/m} = 2').evaluate().symbol).toBe('True');
  });

  test('a named or a compound dimensionless unit stays a unit', () => {
    expect(ce.box(['Quantity', 2, 'percent']).json).toEqual([
      'Quantity',
      2,
      'percent',
    ]);
    expect(ce.box(['Quantity', 2, 'rad']).operator).toBe('Quantity');
    expect(ce.box(['Quantity', 12, ['Divide', 'in', 'ft']]).json).toEqual([
      'Quantity',
      12,
      ['Divide', 'in', 'ft'],
    ]);
    // `rad·s/s` cancels to the named unit `rad`
    expect(
      ce.box(['Quantity', 2, ['Multiply', 'rad', ['Divide', 's', 's']]]).json
    ).toEqual(['Quantity', 2, 'rad']);
  });
});

describe('Two exact levels of units with no exact conversion', () => {
  test('A level that is not zero is not 0 Np', () => {
    const tiny = ['Quantity', ['Rational', 1, 1000000000000], 'dB'];
    expect(ce.box(['Equal', tiny, ['Quantity', 0, 'Np']]).evaluate().json).toBe(
      'False'
    );
    expect(ce.box(['Less', ['Quantity', 0, 'Np'], tiny]).evaluate().json).toBe(
      'True'
    );
  });

  test('An explicit tolerance of .is() applies', () => {
    const a = ce.box(['Quantity', 1, 'dB']);
    const b = ce.box(['Quantity', 1, 'Np']);
    // 1 Np is about 8.686 dB
    expect(a.is(b, 10)).toBe(true);
    expect(a.is(b, 5)).toBe(false);
    expect(a.is(b)).toBe(false);
  });
});

describe('A unit string with a fraction exponent', () => {
  test.each([
    [['UnitDimension', { str: 'm^(1/2)' }], '[0.5,0,0,0,0,0,0,0,0]'],
    [['IsCompatibleUnit', { str: 'm^(1/2)' }, { str: 'm^0.5' }], 'True'],
  ])('%j', (json, expected) =>
    expect(
      ce
        .box(json as MathJsonExpression)
        .evaluate()
        .toString()
    ).toBe(expected)
  );
});
