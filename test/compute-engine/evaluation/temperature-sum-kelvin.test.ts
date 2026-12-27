import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

// A sum of quantities where at least one operand is a temperature with an
// offset (`degC`, `degF`) converts each operand to kelvin, with its offset,
// and adds the values in kelvin. A difference keeps its interval unit. An exact
// magnitude stays exact: `degF` to `K` is `(F + 459.67)·5/9`, and `degC` to
// `K` is `C + 27315/100`.
//
// A negated operand (`Negate(…)`, the canonical form of a subtraction, or a
// product with a negative number coefficient, the canonical form of
// `a - 2b`) is converted to kelvin first and then negated, so a difference
// of two temperatures is the difference of their values in kelvin.

const ce = new ComputeEngine();

function evaluate(expr: unknown): string {
  return ce
    .box(expr as Parameters<typeof ce.box>[0])
    .evaluate()
    .toString();
}

function numeric(expr: unknown): string {
  return ce
    .box(expr as Parameters<typeof ce.box>[0])
    .N()
    .toString();
}

describe('A SUM WITH A TEMPERATURE THAT HAS AN OFFSET IS A SUM IN KELVIN', () => {
  test('0 degC + 0 degF is 273.15 K + 255.372… K, exact', () => {
    const expr = ['Add', ['Quantity', 0, 'degC'], ['Quantity', 0, 'degF']];
    // 27315/100 + 45967/180 = 47567/90
    expect(evaluate(expr)).toBe('quantity(47567/90, K)');
    expect(numeric(expr)).toMatch(/^528\.5222+\d* K$/);
  });

  test('two temperatures in degC give a value in kelvin', () => {
    const expr = ['Add', ['Quantity', 10, 'degC'], ['Quantity', 10, 'degC']];
    expect(evaluate(expr)).toBe('quantity(5663/10, K)');
    expect(numeric(expr)).toBe('566.3 K');
  });

  test('two temperatures in degF give a value in kelvin', () => {
    const expr = ['Add', ['Quantity', 32, 'degF'], ['Quantity', 32, 'degF']];
    expect(evaluate(expr)).toBe('quantity(5463/10, K)');
  });

  test('a temperature in K and one in degC', () => {
    const expr = ['Add', ['Quantity', 10, 'K'], ['Quantity', 10, 'degC']];
    expect(evaluate(expr)).toBe('quantity(5863/20, K)');
    expect(numeric(expr)).toBe('293.15 K');
  });

  test('a temperature in mK and one in degC', () => {
    const expr = ['Add', ['Quantity', 10, 'mK'], ['Quantity', 0, 'degC']];
    expect(evaluate(expr)).toBe('quantity(6829/25, K)');
  });

  test('a float magnitude gives a float', () => {
    const expr = ['Add', ['Quantity', 1.5, 'degC'], ['Quantity', 10, 'degF']];
    // 274.65 + 469.67·5/9 = 535.5777…
    const r = ce.box(expr as Parameters<typeof ce.box>[0]).evaluate();
    expect(r.operator).toBe('Quantity');
    expect(r.op2.toString()).toBe('K');
    expect(r.op1.re).toBeCloseTo(274.65 + (469.67 * 5) / 9, 10);
  });

  test('a symbolic magnitude', () => {
    expect(
      evaluate(['Add', ['Quantity', 'x', 'degC'], ['Quantity', 0, 'degF']])
    ).toBe('quantity(x + 47567/90, K)');
  });

  test('a Measurement magnitude keeps its error', () => {
    expect(
      evaluate([
        'Add',
        ['Quantity', ['Measurement', 10, 0.5], 'degC'],
        ['Quantity', 0, 'degF'],
      ])
    ).toBe('(48467/90 ± 0.5) K');
  });

  test('a Measurement magnitude in degF is scaled exactly', () => {
    // 32 degF is 273.15 K, and the error 1 degF is 5/9 K.
    const expr = [
      'Add',
      ['Quantity', ['Measurement', 32, 1], 'degF'],
      ['Quantity', 32, 'degF'],
    ];
    expect(evaluate(expr)).toBe('(5463/10 ± 5/9) K');
    expect(numeric(expr)).toBe('(546.30 ± 0.56) K');
  });

  test('the unit K is not declared as a variable', () => {
    const ce2 = new ComputeEngine();
    ce2
      .box(['Add', ['Quantity', 0, 'degC'], ['Quantity', 0, 'degF']])
      .evaluate();
    expect(ce2.lookupDefinition('K')).toBeUndefined();
  });

  test('the parse route', () => {
    expect(
      ce.parse('0\\,\\mathrm{degC}+0\\,\\mathrm{degF}').evaluate().toString()
    ).toBe('quantity(47567/90, K)');
  });
});

describe('A DIFFERENCE OF TEMPERATURES IS AN INTERVAL', () => {
  test('20 degC - 10 degC is 10 deltaK', () => {
    const expr = [
      'Subtract',
      ['Quantity', 20, 'degC'],
      ['Quantity', 10, 'degC'],
    ];
    expect(evaluate(expr)).toBe('10 deltaK');
    expect(numeric(expr)).toBe('10 deltaK');
  });

  test('20 degC - 10 degF is 293.15 K - 260.927… K', () => {
    const expr = [
      'Subtract',
      ['Quantity', 20, 'degC'],
      ['Quantity', 10, 'degF'],
    ];
    expect(evaluate(expr)).toBe('quantity(290/9, deltaK)');
  });

  test('20 degC - 10 K is 283.15 deltaK', () => {
    expect(
      evaluate(['Subtract', ['Quantity', 20, 'degC'], ['Quantity', 10, 'K']])
    ).toBe('quantity(5663/20, deltaK)');
  });

  test('a Measurement difference keeps its error', () => {
    expect(
      evaluate([
        'Subtract',
        ['Quantity', ['Measurement', 20, 0.5], 'degC'],
        ['Quantity', 10, 'degC'],
      ])
    ).toBe('(10.00 ± 0.50) deltaK');
  });

  test('a float difference adds no rounding error from the offsets', () => {
    const r = ce
      .box(['Subtract', ['Quantity', 20.1, 'degC'], ['Quantity', 10, 'degC']])
      .evaluate();
    expect(r.op2.symbol).toBe('deltaK');
    // The offsets cancel exactly: the result is within one rounding of
    // 20.1 − 10 (adding each offset as a float gave 10.100000000000023).
    expect(Math.abs(r.op1.re - 10.1)).toBeLessThanOrEqual(2e-15);
  });

  test('a subtracted scalar multiple is the negation of a temperature', () => {
    // 293.15 − 2 · 283.15, and 293.15 − 283.15/2
    expect(
      evaluate([
        'Subtract',
        ['Quantity', 20, 'degC'],
        ['Multiply', 2, ['Quantity', 10, 'degC']],
      ])
    ).toBe('quantity(-5463/20, deltaK)');
    expect(
      evaluate([
        'Subtract',
        ['Quantity', 20, 'degC'],
        ['Divide', ['Quantity', 10, 'degC'], 2],
      ])
    ).toBe('quantity(6063/40, deltaK)');
  });

  test('a subtracted scalar multiple on the parse route', () => {
    expect(
      ce
        .parse('20\\,\\mathrm{degC}-2\\cdot 10\\,\\mathrm{degC}')
        .evaluate()
        .toString()
    ).toBe('quantity(-5463/20, deltaK)');
  });

  test('a difference of assigned symbols', () => {
    const ce2 = new ComputeEngine();
    ce2.assign('t', ce2.box(['Quantity', 10, 'degC']));
    ce2.assign('u', ce2.box(['Quantity', 20, 'degC']));
    expect(ce2.box(['Subtract', 'u', 't']).evaluate().toString()).toBe(
      '10 deltaK'
    );
    expect(
      ce2
        .box(['Subtract', 'u', ['Multiply', 2, 't']])
        .evaluate()
        .toString()
    ).toBe('quantity(-5463/20, deltaK)');
  });

  test('a symbolic difference', () => {
    expect(
      evaluate([
        'Subtract',
        ['Quantity', 'x', 'degC'],
        ['Quantity', 'y', 'degC'],
      ])
    ).toBe('quantity(x - y, deltaK)');
  });

  test('the parse route', () => {
    expect(
      ce.parse('20\\,\\mathrm{degC}-10\\,\\mathrm{degC}').evaluate().toString()
    ).toBe('10 deltaK');
  });
});

describe('A SUM OF TEMPERATURES WITH NO OFFSET IS UNCHANGED', () => {
  test('10 K + 10 K', () => {
    expect(
      evaluate(['Add', ['Quantity', 10, 'K'], ['Quantity', 10, 'K']])
    ).toBe('20 K');
  });

  test('a temperature and a length have no sum', () => {
    expect(
      evaluate(['Add', ['Quantity', 10, 'degC'], ['Quantity', 10, 'm']])
    ).toBe('Error(ErrorCode("incompatible-type", "degC", "m"))');
  });
});

describe('Temperature intervals', () => {
  test.each([
    [68, 'degF', 10, 'degC', '18 deltaF'],
    [10, 'degC', 68, 'degF', '-10 deltaK'],
    [300, 'K', 290, 'K', '10 deltaK'],
    [300, 'K', 18, 'deltaF', '290 K'],
    [68, 'degF', 10, 'deltaC', '50 degF'],
    [10, 'deltaK', 9, 'deltaF', '5 deltaK'],
  ] as const)('%s %s minus %s %s', async (a, u, b, v, expected) => {
    const e = ce.expr(['Subtract', ['Quantity', a, u], ['Quantity', b, v]]);
    expect(e.evaluate().toString()).toBe(expected);
    expect(e.N().toString()).toBe(expected);
    expect(e.simplify().toString()).toBe(expected);
    expect((await e.evaluateAsync()).toString()).toBe(expected);
  });

  test('only the scale applies to an interval and its uncertainty', () => {
    expect(
      evaluate([
        'UnitConvert',
        ['Quantity', ['Measurement', 18, 1], 'deltaF'],
        'deltaK',
      ])
    ).toBe('(10 ± 5/9) deltaK');
    expect(evaluate(['UnitConvert', ['Quantity', 1, 'deltaF'], 'deltaC'])).toBe(
      'quantity(5/9, deltaK)'
    );
    expect(evaluate(['Quantity', 3, ['Divide', 'deltaC', 's']])).toBe(
      '3 deltaK/s'
    );
    expect(
      evaluate([
        'Divide',
        ['Quantity', 10, 'deltaK'],
        ['Quantity', 18, 'deltaF'],
      ])
    ).toBe('1');
  });

  test('readings and intervals cannot convert directly except through kelvin', () => {
    for (const [from, to] of [
      ['degF', 'deltaK'],
      ['deltaF', 'degC'],
    ]) {
      expect(ce.expr(['IsCompatibleUnit', from, to]).evaluate().symbol).toBe(
        'False'
      );
      expect(evaluate(['UnitConvert', ['Quantity', 10, from], to])).toContain(
        'incompatible-type'
      );
    }
    expect(evaluate(['UnitConvert', ['Quantity', 10, 'K'], 'deltaF'])).toBe(
      '18 deltaF'
    );
    expect(evaluate(['UnitConvert', ['Quantity', 10, 'K'], 'degF'])).toBe(
      '-441.67 degF'
    );
  });
});

describe('A COMPOUND UNIT THAT HOLDS deltaK OR deltaF IS A DIFFERENCE', () => {
  // The witness of CE-3708: Q/(ṁ·c_p) with c_p in J/(kg⋅deltaK) is in
  // `deltaK⋅kW⋅s/J`, a temperature difference.
  test('Q/(ṁ·c_p) subtracted from a reading in degC keeps degC', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `let cp = 4200 J/(kg*deltaK)
let q = 352.8 kW
let m = 1 kg/s
[
  q / (m * cp),
  unitSimplify(q / (m * cp)),
  150 degC - q / (m * cp),
  150 degC - (q / (m * cp) |> deltaK),
  150 degC - 84 deltaK,
]`
    );
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
      []
    );
    expect(result.value?.ops?.map((x) => x.toString())).toEqual([
      '0.084 deltaK⋅kW⋅s/J',
      '84 deltaK',
      '66 degC',
      '66 degC',
      '66 degC',
    ]);
  });

  // 84000 deltaK⋅ms/s is 84 deltaK
  const dT = (unit: string) => [
    'Quantity',
    84000,
    ['Divide', ['Multiply', unit, 'ms'], 's'],
  ];

  test.each([
    [['Subtract', ['Quantity', 150, 'degC'], dT('deltaK')], '66 degC'],
    [['Subtract', ['Quantity', 150, 'degF'], dT('deltaF')], '66 degF'],
    [['Add', ['Quantity', 150, 'degC'], dT('deltaK')], '234 degC'],
    [['Subtract', ['Quantity', 300, 'K'], dT('deltaK')], '216 K'],
    // A sum of differences only is an ordinary sum, in the unit of the
    // largest scale
    [['Add', dT('deltaK'), dT('deltaK')], '168000 deltaK⋅ms/s'],
    [['Add', dT('deltaF'), dT('deltaF')], '168000 deltaF⋅ms/s'],
    [['Subtract', dT('deltaK'), ['Quantity', 84, 'deltaK']], '0 deltaK'],
    // The scale of deltaF is exact: 84 deltaF is 140/3 deltaK
    [['UnitSimplify', dT('deltaK')], '84 deltaK'],
    [['UnitSimplify', dT('deltaF')], 'quantity(140/3, deltaK)'],
  ])('%j is %s', (expr, expected) => {
    expect(evaluate(expr)).toBe(expected);
  });

  test('a sum of compound differences with an inexact scale evaluates', () => {
    const q = ['Quantity', 1, ['Divide', ['Multiply', 'deltaK', 'deg'], 'rad']];
    expect(evaluate(['Add', q, q])).toBe('2 deg⋅deltaK/rad');
  });

  test('a compound temperature unit with no deltaK is a reading in kelvin', () => {
    const reading = [
      'Quantity',
      84000,
      ['Divide', ['Multiply', 'K', 'ms'], 's'],
    ];
    expect(evaluate(['Subtract', ['Quantity', 150, 'degC'], reading])).toBe(
      'quantity(6783/20, deltaK)'
    );
    expect(evaluate(['UnitSimplify', reading])).toBe('84000 K⋅ms/s');
  });

  test('a compound difference does not convert to a reading', () => {
    expect(evaluate(['UnitConvert', dT('deltaK'), 'degC'])).toContain(
      'incompatible-type'
    );
  });
});
