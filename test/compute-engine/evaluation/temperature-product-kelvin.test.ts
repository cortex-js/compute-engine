import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// CE-3700, CE-3982: a temperature reading on a scale with an offset (`degC`,
// `degF`) is read in kelvin in every product, quotient, negation and power
// (except the power 1), also by a plain number, as in a sum of two readings.
// The number of degrees gives another value on each scale: the
// Stefan–Boltzmann law at 100 °C gave 5.67 W/m² where the value is
// 1099.37 W/m², and the mean `1/2 * 20 degC + 1/2 * 30 degC` gave 571.3 K.
//
// A degree that the units of such a product leave (`3 degC/m * 2 m`) is a
// difference, `deltaK` or `deltaF`: a compound unit holds the size of a
// degree.
//
// The expected values are computed by hand from 0 °C = 273.15 K and
// 0 °F = 459.67 °R = 45967/180 K.

const ce = new ComputeEngine();

function evaluate(expr: unknown): string {
  return ce
    .box(expr as Parameters<typeof ce.box>[0])
    .evaluate()
    .toString();
}

function numeric(expr: unknown): number {
  return ce.box(expr as Parameters<typeof ce.box>[0]).N().re;
}

function run(source: string): string {
  const r = executeEpsil(new ComputeEngine(), source);
  expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return r.value.toString();
}

const degC = (x: number) => ['Quantity', x, 'degC'];
const degF = (x: number) => ['Quantity', x, 'degF'];
const jPerK = (x: number) => ['Quantity', x, ['Divide', 'J', 'K']];

describe('A PRODUCT OF A READING BY A QUANTITY IS A PRODUCT IN KELVIN', () => {
  test('the witness: a heat capacity times a reading', () => {
    // 2 J/K · 373.15 K
    expect(evaluate(['Multiply', jPerK(2), degC(100)])).toBe(
      'quantity(7463/10, J)'
    );
    expect(evaluate(['Multiply', degC(100), jPerK(2)])).toBe(
      'quantity(7463/10, J)'
    );
  });

  test('a reading in degF', () => {
    // 212 °F = 373.15 K
    expect(evaluate(['Multiply', jPerK(2), degF(212)])).toBe(
      'quantity(7463/10, J)'
    );
  });

  test('a float magnitude gives a float', () => {
    expect(
      numeric([
        'QuantityMagnitude',
        ['Multiply', jPerK(2), ['Quantity', 100.5, 'degC']],
      ])
    ).toBeCloseTo(747.3, 10);
  });

  test('two readings', () => {
    // 373.15² = 55696369/400
    expect(evaluate(['Multiply', degC(100), degC(100)])).toBe(
      'quantity(55696369/400, K^2)'
    );
  });

  test('a plain number with a reading and a quantity', () => {
    // 2 · 373.15 · 3
    expect(evaluate(['Multiply', 2, degC(100), jPerK(3)])).toBe(
      'quantity(22389/10, J)'
    );
  });

  test('a symbolic magnitude', () => {
    // (x + 273.15) · 2
    expect(evaluate(['Multiply', ['Quantity', 'x', 'degC'], jPerK(2)])).toBe(
      'quantity(2(x + 5463/20), J)'
    );
  });

  test('a float reading in degF', () => {
    // (212.5 + 459.67) · 5/9 · 2
    expect(
      numeric([
        'QuantityMagnitude',
        ['Multiply', jPerK(2), ['Quantity', 212.5, 'degF']],
      ])
    ).toBeCloseTo((672.17 * 10) / 9, 9);
  });

  test('a measured reading keeps its error', () => {
    // (373.15 ± 1) K · 2 J/K
    expect(
      evaluate([
        'Multiply',
        ['Quantity', ['Measurement', 100, 1], 'degC'],
        jPerK(2),
      ])
    ).toBe('(7463/10 ± 2) J');
  });

  test('kelvin and a difference are unchanged', () => {
    expect(evaluate(['Multiply', jPerK(2), ['Quantity', 100, 'K']])).toBe(
      '200 J'
    );
    expect(evaluate(['Multiply', jPerK(2), ['Quantity', 5, 'deltaK']])).toBe(
      '10 J'
    );
  });

  test('the kinetic energy 3/2 k T', () => {
    // 1.5 · 1.380649e-23 · 298.15
    const e = run(
      'quantityMagnitude(3/2 * boltzmannConstant * (25 degC) |> J)'
    );
    expect(Number(e) / (1.5 * 1.380649e-23 * 298.15)).toBeCloseTo(1, 12);
  });
});

describe('A DEGREE LEFT BY A COMPOUND UNIT IS A DIFFERENCE', () => {
  const gradient = ['Quantity', 3, ['Divide', 'degC', 'm']];
  const length = ['Quantity', 2, 'm'];

  test('a gradient times a length', () => {
    expect(evaluate(['Multiply', gradient, length])).toBe('6 deltaK');
    expect(
      evaluate([
        'Multiply',
        ['Quantity', 180, ['Divide', 'degF', 'h']],
        ['Quantity', 2, 'h'],
      ])
    ).toBe('360 deltaF');
  });

  test('the difference in a later product and in a sum', () => {
    // 6 K · 2 J/K, and 20 °C + 6 K
    expect(run('let dT = 3 degC/m * 2 m\ndT * 2 J/K')).toBe('12 J');
    expect(run('20 degC + 3 degC/m * 2 m')).toBe('26 degC');
  });

  test('a quotient and a power', () => {
    expect(run('6 J / (2 J/degC)')).toBe('3 deltaK');
    expect(run('1 / (2 degC^-1)')).toBe('quantity(1/2, deltaK)');
    expect(run('(4 degC^2)^(1/2)')).toBe('2 deltaK');
  });

  test('a degree left by a dimensionless unit', () => {
    expect(run('3 degC/rad * 2 rad')).toBe('6 deltaK');
    expect(run('6 degC*percent / (2 percent)')).toBe('3 deltaK');
  });

  test('a compound unit that keeps another unit is unchanged', () => {
    expect(evaluate(['Multiply', gradient, ['Quantity', 2, 's']])).toBe(
      '6 degC⋅s/m'
    );
  });
});

describe('A PRODUCT BY A PLAIN NUMBER IS A PRODUCT IN KELVIN', () => {
  test('the temperature is scaled', () => {
    // 2 · 373.15, 373.15 / 2, −278.15
    expect(evaluate(['Multiply', 2, degC(100)])).toBe('quantity(7463/10, K)');
    expect(evaluate(['Divide', degC(100), 2])).toBe('quantity(7463/40, K)');
    expect(evaluate(['Negate', degC(5)])).toBe('quantity(-5563/20, K)');
  });

  // 298.15 K, on both scales (68 °F is 20 °C and 86 °F is 30 °C)
  test('a weighted mean has one value on every scale', () => {
    expect(run('1/2 * 20 degC + 1/2 * 30 degC')).toBe('quantity(5963/20, K)');
    expect(run('(20 degC + 30 degC) / 2')).toBe('quantity(5963/20, K)');
    expect(run('1/2 * 68 degF + 1/2 * 86 degF')).toBe('quantity(5963/20, K)');
    expect(run('0.75 * 20 degC + 0.25 * 30 degC')).toBe('295.65 K');
  });

  // `quantity(x, degC)` attaches the unit. `x * 1 degC` is x · 274.15 K, in
  // one product or in two.
  test('a number times one degree', () => {
    expect(run('let x = 20\nx * 1 degC')).toBe('5483 K');
    expect(run('let x = 20\nx * 1 degC * 2 J/K')).toBe('10966 J');
    expect(run('let x = 20\nlet t = x * 1 degC\nt * 2 J/K')).toBe('10966 J');
    expect(run('let x = 20\nquantity(x, degC) * 2 J/K')).toBe(
      'quantity(5863/10, J)'
    );
  });

  // CE-3836: a quantity with a dimensionless unit is a plain number, and the
  // product is a temperature. With the unit `K⋅percent`, a later sum would
  // not read it.
  test('a dimensionless quantity scales the temperature', () => {
    // 373.15 / 2
    expect(run('100 degC * 50 percent')).toBe('quantity(7463/40, K)');
    expect(run('50 percent * 100 degC')).toBe('quantity(7463/40, K)');
    // 212 °F is 100 °C
    expect(run('212 degF * 50 percent')).toBe('quantity(7463/40, K)');
    expect(run('let t = 5 degC\n-t * 50 percent')).toBe(
      'quantity(-5563/40, K)'
    );
    expect(run('100 degC * 50 percent * 50 percent')).toBe(
      'quantity(7463/80, K)'
    );
    expect(run('5 K * 50 percent')).toBe('quantity(5/2, K)');
    expect(run('let v = 2 * 5 degC\nv * 50 percent')).toBe(
      'quantity(5563/20, K)'
    );
    expect(run('let u = -(5 degC)\nu / (50 percent)')).toBe(
      'quantity(-5563/10, K)'
    );
    expect(run('100 degC * 2 rad')).toBe('quantity(7463/10, K)');
    expect(run('100 degC * 90 deg')).toBe('quantity(7463/40 * pi, K)');
    expect(run('100.5 degC * 50 percent')).toBe('186.825 K');
    // 186.575 K · 2 J/K
    expect(run('let t = 100 degC * 50 percent\nt * 2 J/K')).toBe(
      'quantity(7463/20, J)'
    );
  });

  test('a dimensionless divisor scales the temperature', () => {
    expect(run('100 degC / (50 percent)')).toBe('quantity(7463/10, K)');
    // 746.3 K · 2 J/K
    expect(run('let t = 100 degC / (50 percent)\nt * 2 J/K')).toBe(
      'quantity(7463/5, J)'
    );
  });

  test('a user function named Power does not change the factor of deg', () => {
    expect(run('function Power(x, y) { 100 }\n100 degC * 90 deg')).toBe(
      'quantity(7463/40 * pi, K)'
    );
  });

  // In one product with another quantity, a dimensionless quantity keeps its
  // unit: 1/2 · 373.15 · 2.
  test('a dimensionless quantity in one product with another quantity', () => {
    expect(run('100 degC * 50 percent * 2 J/K')).toBe('37315 J⋅percent');
  });

  test('a level is not a plain number', () => {
    expect(run('100 degC * 2 dB')).toBe('quantity(7463/10, K⋅dB)');
  });
});

describe('A QUOTIENT WITH A READING AND A QUANTITY IS A QUOTIENT IN KELVIN', () => {
  test('the ratio of two readings', () => {
    // 373.15 / 323.15
    expect(evaluate(['Divide', degC(100), degC(50)])).toBe('7463/6463');
  });

  test('the Carnot efficiency', () => {
    // 1 − 293.15/573.15 = 5600/11463
    expect(run('1 - (20 degC) / (300 degC)')).toBe('5600/11463');
  });

  test('a reading over kelvin, and a quantity over a reading', () => {
    expect(evaluate(['Divide', degC(100), ['Quantity', 2, 'K']])).toBe(
      '7463/40'
    );
    expect(evaluate(['Divide', ['Quantity', 10, 'J'], degC(100)])).toBe(
      'quantity(200/7463, J/K)'
    );
  });

  test('a plain number over a reading', () => {
    expect(evaluate(['Divide', 1, degC(100)])).toBe('quantity(20/7463, K^-1)');
  });

  // 373.15/274.15: the number of degrees is `quantityMagnitude(t)`.
  test('a reading over one degree is a ratio of temperatures', () => {
    expect(evaluate(['Divide', degC(100), degC(1)])).toBe('7463/5483');
    expect(run('quantityMagnitude(100 degC)')).toBe('100');
  });

  test('a reading in degF, numerically', () => {
    // 373.15/323.15, with 212 °F = 373.15 K and 122 °F = 323.15 K
    expect(numeric(['Divide', degF(212), degF(122)])).toBeCloseTo(
      373.15 / 323.15,
      12
    );
  });

  test('a measured reading over a quantity', () => {
    // (373.15 ± 1) K / 2 K
    expect(
      evaluate([
        'Divide',
        ['Quantity', ['Measurement', 100, 1], 'degC'],
        ['Quantity', 2, 'K'],
      ])
    ).toBe('7463/40 ± 1/2');
  });
});

describe('A POWER OF A READING IS A POWER IN KELVIN', () => {
  test('the witness: the fourth power', () => {
    // 373.15⁴ = 3102085519784161/160000
    expect(evaluate(['Power', degC(100), 4])).toBe(
      'quantity(3102085519784161/160000, K^4)'
    );
  });

  test('the Stefan–Boltzmann law', () => {
    // σ · 373.15⁴, with σ = 5.670374419e-8 W/(m²·K⁴)
    const w = run(
      'quantityMagnitude(stefanBoltzmannConstant * (100 degC)^4 |> W/m^2)'
    );
    expect(Number(w)).toBeCloseTo(5.670374419e-8 * 373.15 ** 4, 9);
  });

  test('a square root and an inverse', () => {
    expect(evaluate(['Sqrt', degC(100)])).toBe(
      'quantity(sqrt(37315)/10, sqrt(K))'
    );
    expect(evaluate(['Power', degC(100), -1])).toBe('quantity(20/7463, K^-1)');
  });

  test('the power 1 is the reading', () => {
    expect(evaluate(['Power', degC(100), 1])).toBe('100 degC');
  });

  test('a float reading in degF, and a numeric evaluation', () => {
    // ((212.5 + 459.67) · 5/9)²
    expect(
      numeric(['QuantityMagnitude', ['Power', ['Quantity', 212.5, 'degF'], 2]])
    ).toBeCloseTo(((672.17 * 5) / 9) ** 2, 6);
    expect(numeric(['QuantityMagnitude', ['Power', degC(100), 4]])).toBeCloseTo(
      373.15 ** 4,
      2
    );
  });

  test('kelvin and a difference are unchanged', () => {
    expect(evaluate(['Power', ['Quantity', 10, 'K'], 2])).toBe('100 K^2');
    expect(evaluate(['Power', ['Quantity', 5, 'deltaK'], 2])).toBe(
      '25 deltaK^2'
    );
  });
});

// The literal `-5 degC` is the reading 268.15 K. A reading written as a
// negation is the negation of the temperature: `-t * c` is `-(t * c)`.
describe('THE SIGN OF A READING', () => {
  const T = 'let t = 5 degC\nlet c = 2 J/K\n';

  test('a reading below zero', () => {
    // 268.15 · 2
    expect(run('(-5 degC) * 2 J/K')).toBe('quantity(5363/10, J)');
    expect(run('let cold = -5 degC\ncold * 2 J/K')).toBe(
      'quantity(5363/10, J)'
    );
    // 268.15²
    expect(run('(-5 degC)^2')).toBe('quantity(28761769/400, K^2)');
  });

  test('a negated reading in a product', () => {
    // −(278.15 · 2)
    expect(run(T + '-t * c')).toBe('quantity(-5563/10, J)');
    expect(run(T + 'c * -t')).toBe('quantity(-5563/10, J)');
    expect(run(T + '-(t * c)')).toBe('quantity(-5563/10, J)');
    expect(run(T + '-2 * t * c')).toBe('quantity(-5563/5, J)');
  });

  test('the Gibbs energy', () => {
    // 100 − 298.15 · 2
    expect(run('let t = 25 degC\n100 J - t * 2 J/K')).toBe(
      'quantity(-4963/10, J)'
    );
  });

  test('a negated reading in a quotient', () => {
    // −278.15/573.15
    expect(run(T + '-t / (300 degC)')).toBe('-5563/11463');
    expect(run(T + 't / -(300 degC)')).toBe('-5563/11463');
    expect(run(T + 'c / -t')).toBe('quantity(-40/5563, J/K^2)');
  });

  test('a negated reading in a power', () => {
    // 278.15² and −278.15³
    expect(run(T + '(-t)^2')).toBe('quantity(30946969/400, K^2)');
    expect(run(T + '(-t)^3')).toBe('quantity(-172157988547/8000, K^3)');
    expect(run(T + '-t^2')).toBe('quantity(-30946969/400, K^2)');
  });

  test('a negated reading times a plain number', () => {
    expect(run(T + '-t * 2')).toBe('quantity(-5563/10, K)');
    expect(run(T + '-t / 2')).toBe('quantity(-5563/40, K)');
  });

  // (−278.15 K)^(1/2) is imaginary.
  test('a negated reading with a fractional exponent', () => {
    expect(run(T + '(-t)^(1/2)')).toBe('quantity(sqrt(27815)/10 * i, sqrt(K))');
  });

  // The value of a power with no value is the same when the exponent is given before or after the evaluation.
  test('a negated reading with a symbolic exponent', () => {
    const P = T + 'let p = (-t)^n\n';
    expect(run(P + 'p')).toBe('quantity(-5563/20, K)^n');
    expect(run(P + 'replaceAll(evaluate(p), Rule(n, 1))')).toBe(
      'quantity(-5563/20, K)'
    );
    expect(run(P + 'replaceAll(evaluate(p), Rule(n, 2))')).toBe(
      'quantity(30946969/400, K^2)'
    );
    expect(run(P + 'replaceAll(evaluate(p), Rule(n, 1/2))')).toBe(
      'quantity(sqrt(27815)/10 * i, sqrt(K))'
    );
  });

  // A user function named `Negate` is not a negation.
  test('a function of the program named Negate', () => {
    const ID = 'function Negate(x) { x }\n';
    // 278.15 · 2, and 293.15 + 278.15
    expect(run(ID + 'Negate(5 degC) * 2 J/K')).toBe('quantity(5563/10, J)');
    expect(run(ID + '20 degC + Negate(5 degC)')).toBe('quantity(5713/10, K)');
    // The subtraction of the program is still a difference of readings.
    expect(run(ID + T + '20 degC - t')).toBe('15 deltaK');
  });

  // The conversion to kelvin adds the offset with the library `Add`.
  test('a function of the program named Add', () => {
    expect(run('function Add(x, y) { x * y }\n2 J/K * 100 degC')).toBe(
      'quantity(7463/10, J)'
    );
  });
});

// CE-3834, CE-3857: the negation of a reading is a number of kelvins below
// zero, so that a variable that holds `-t` gives the same value as `-t`
// written in the expression, and `-t`, `-1 * t` and `t / -1` have one value.
describe('THE NEGATION OF A READING IN A VARIABLE', () => {
  function printed(source: string): string[] {
    const lines: string[] = [];
    const engine = new ComputeEngine();
    engine.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    executeEpsil(engine, source);
    return lines;
  }

  const T = 'let t = 5 degC\nlet u = -t\n';

  test('the witness', () => {
    expect(
      printed(`let t = 5 degC
let u = -t
print(20 degC - t, 20 degC + u)
print(-t * 2 J/K, u * 2 J/K)`)
    ).toEqual([
      '15 deltaK 15 deltaK',
      'quantity(-5563/10, J) quantity(-5563/10, J)',
    ]);
  });

  test('the value is the negated temperature in kelvin', () => {
    expect(run(T + '[u, -5 degC]')).toBe('[quantity(-5563/20, K),-5 degC]');
    expect(ce.box(['Negate', degC(5)]).evaluate().json).toEqual([
      'Quantity',
      ['Rational', -5563, 20],
      'K',
    ]);
    // 41 °F is 5 °C
    expect(evaluate(['Negate', degF(41)])).toBe('quantity(-5563/20, K)');
    expect(ce.box(['Negate', ['Quantity', 5, 'K']]).evaluate().json).toEqual([
      'Quantity',
      -5,
      'K',
    ]);
    expect(run(T + '-u')).toBe('quantity(5563/20, K)');
    expect(run(T + '-u == t')).toBe('True');
    expect(run(T + 'quantityUnit(u)')).toBe('K');
  });

  // The expression that is not evaluated is written with parentheses:
  // `-5 degC` is the reading below zero.
  test('the negation as written', () => {
    const x = ce.box(['Negate', degC(5)]);
    expect(x.toString()).toBe('-(5 degC)');
    expect(x.latex).toBe('-(5\\,\\mathrm{degC})');
    expect(ce.parse(x.latex).json).toEqual(x.json);
  });

  // The canonical form is the same for `2 * -t` and `-2 * t` when the type of
  // `t` is not known, so the two must have one value.
  test('one value when the type of the variable is known or not', () => {
    const LIST = '[2 * -t, -2 * t, -t / 2, t / -2, -1 * t, 20 degC + -t / 2]';
    const expected =
      '[quantity(-5563/10, K),quantity(-5563/10, K),' +
      'quantity(-5563/40, K),quantity(-5563/40, K),' +
      'quantity(-5563/20, K),quantity(6163/40, deltaK)]';
    expect(run('let t = 5 degC\n' + LIST)).toBe(expected);
    expect(run('let t: quantity = 5 degC\n' + LIST)).toBe(expected);
    const engine = new ComputeEngine();
    executeEpsil(engine, 'let t = 5 degC');
    expect(executeEpsil(engine, LIST).value?.toString()).toBe(expected);
    expect(
      run(`let t = 5 degC
function half(x: quantity) { -x / 2 }
function half2(x) { -x / 2 }
[20 degC + half(t), 20 degC + half2(t), half(t) == -t / 2]`)
    ).toBe('[quantity(6163/40, deltaK),quantity(6163/40, deltaK),True]');
  });

  // A negative number of kelvins in a sum is a subtracted temperature, in a
  // variable and as written.
  test('the sign of a term of a sum is the sign of its value', () => {
    expect(run('[20 K - 5 K, 20 K + quantity(-5, K)]')).toBe(
      '[15 deltaK,15 deltaK]'
    );
    // No reading to shift, as for `1 deltaK - 5 degC`
    const error = 'Error(ErrorCode("incompatible-type"';
    expect(run(T + '-t + 1 deltaK')).toContain(error);
    expect(run(T + 'u + 1 deltaK')).toContain(error);
  });

  test('a symbolic magnitude in a variable', () => {
    const Q = 'let q = quantity(x, degC)\nlet v = -q\n';
    expect(run(Q + '[20 degC - q, 20 degC + v]')).toBe(
      '[quantity(20 - x, deltaK),quantity(20 - x, deltaK)]'
    );
    expect(run(Q + '20 degC - 2 * q == 20 degC + 2 * v')).toBe('True');
    expect(run(Q + 'quantityUnit(20 degC + q)')).toBe('K');
  });

  // The subtracted reading is the one that the sum evaluated, also when a
  // later term assigns the variable.
  test('a term that assigns the subtracted variable', () => {
    const F = 'let t = 5 degC\nfunction f() scope { t = 10 degC; 20 degC }\n';
    expect(run(F + '-t + f()')).toBe('15 deltaK');
    expect(run(F + '-1 * t + f()')).toBe('15 deltaK');
    // A new error with the same nominal value
    const M = (e: string) => `quantity(measurement(5, ${e}), degC)`;
    expect(
      run(`let t = ${M('0.1')}
function f() scope { t = ${M('0.4')}; 20 degC }
-t + f()`)
    ).toBe('(15.00 ± 0.10) deltaK');
  });

  // The offsets of a difference cancel exactly
  test('a difference of float readings is not rounded in kelvin', () => {
    expect(run('20.1 degC - 10 degC')).toBe('10.1 deltaK');
    expect(run('let t = 5.1 degC\n20 degC - t')).toBe('14.9 deltaK');
    expect(run('let L = [41.3 degF]\n68.5 degF - L[1]')).toBe('27.2 deltaF');
  });

  test('a power, a quotient and a product of the variable', () => {
    // 278.15², −278.15/2, −(278.15 · 2)
    expect(run(T + 'u^2')).toBe('quantity(30946969/400, K^2)');
    expect(run(T + 'u / (2 s)')).toBe('quantity(-5563/40, K/s)');
    expect(run(T + '2 J/K * u')).toBe('quantity(-5563/10, J)');
    expect(run(T + 'u^1 * 2 J/K')).toBe('quantity(-5563/10, J)');
  });

  test('a negative number', () => {
    expect(run(T + '-2 * t')).toBe('quantity(-5563/10, K)');
    expect(run(T + '-2 * u')).toBe('quantity(5563/10, K)');
    // 293.15 − 2 · 278.15, and 293.15 − 278.15/2
    expect(run(T + '20 degC - 2 * t')).toBe('quantity(-5263/20, deltaK)');
    expect(run(T + '20 degC - t / 2')).toBe('quantity(6163/40, deltaK)');
    expect(run(T + '20 degC + t / -2')).toBe('quantity(6163/40, deltaK)');
    // The literal is a reading below zero: 2 · 268.15 K
    expect(run('let c = 2 * (-5 degC)\nc * 1 J/K')).toBe(
      'quantity(5363/10, J)'
    );
  });

  test('the largest and the smallest', () => {
    expect(run(T + 'max(u, 1 degC)')).toBe('1 degC');
    expect(run(T + 'min(u, t)')).toBe('quantity(-5563/20, K)');
  });

  test('a comparison and an absolute value', () => {
    // −278.15 K < 268.15 K
    expect(run(T + 'u < -5 degC')).toBe('True');
    expect(run(T + 'u == -5 degC')).toBe('False');
    expect(run(T + 'u == -t')).toBe('True');
    expect(run(T + 'u == 1 m')).toBe('False');
    expect(run(T + 'u == quantity(-5563/20, K)')).toBe('True');
    expect(run(T + 'abs(u)')).toBe('quantity(5563/20, K)');
    // 270.15 K, for a reading and for its negation
    expect(run('let m = -3 degC\n[abs(m), abs(-m)]')).toBe(
      '[quantity(5403/20, K),quantity(5403/20, K)]'
    );
    // Two negations: −278.15 K > −283.15 K
    const N10 = ['Negate', degC(10)];
    expect(evaluate(['Greater', ['Negate', degC(5)], N10])).toBe('True');
    expect(evaluate(['Equal', ['Negate', degC(5)], N10])).toBe('False');
    // Under `.N()`, the exact magnitude is compared: −(274.15 + 10⁻³⁰) K is
    // less than −274.15 K
    const tiny = ['Add', 1, ['Power', 10, -30]];
    const less = [
      'Less',
      ['Negate', degC(tiny as never)],
      ['Quantity', ['Rational', -5483, 20], 'K'],
    ];
    expect(ce.box(less).N().toString()).toBe('True');
  });

  test('a sum with a reading below zero is written with parentheses', () => {
    const roundTrip = (json: unknown): unknown =>
      ce.parse(ce.box(json as never).latex).json;
    const below = ['Add', degC(20), degC(-5)];
    expect(ce.box(below).toString()).toBe('20 degC + (-5 degC)');
    expect(roundTrip(below)).toEqual(ce.box(below).json);
    const negation = ['Add', 'x', ['Negate', degC(-5)]];
    expect(roundTrip(negation)).toEqual(ce.box(negation).json);
    const difference = ['Add', 'x', ['Negate', degC(5)]];
    expect(roundTrip(difference)).toEqual(ce.box(difference).json);
  });

  test('a negated reading with no value is equal to nothing', () => {
    const n = ce.box(['Negate', degC(NaN)]).evaluate();
    expect(ce.box(['Equal', n, n]).evaluate().toString()).toBe('False');
    expect(ce.box(['Less', n, n]).evaluate().toString()).toBe('False');
  });

  test('an unevaluated term of an arithmetic method', () => {
    // `.add()` does not evaluate its operands: the term −2 · (5 °C) is read
    // in kelvin, as in an evaluated sum
    const t20 = ce.box(degC(20));
    expect(t20.add(ce.box(['Multiply', -2, degC(5)])).toString()).toBe(
      'quantity(-5263/20, deltaK)'
    );
    expect(t20.add(ce.box(['Divide', degC(5), -2])).toString()).toBe(
      'quantity(6163/40, deltaK)'
    );
  });

  test('a conversion', () => {
    expect(evaluate(['UnitConvert', ['Negate', degC(5)], 'K'])).toBe(
      'quantity(-5563/20, K)'
    );
    expect(evaluate(['UnitConvert', ['Negate', degF(41)], 'K'])).toBe(
      'quantity(-5563/20, K)'
    );
    const measured = ['Quantity', ['Measurement', 5, 0.1], 'degC'];
    expect(
      ce.box(['UnitConvert', ['Negate', measured], 'K']).evaluate().json
    ).toEqual(['Quantity', ['Measurement', ['Rational', -5563, 20], 0.1], 'K']);
  });

  test('a numeric value', () => {
    expect(run(T + 'N(u * 2 J/K)')).toBe('-556.3 J');
    expect(run(T + 'N(20 degC + u)')).toBe('15 deltaK');
  });

  // A negative exact coefficient is a subtraction under `evaluate()` and
  // `.N()`
  test('a negative exact factor', () => {
    const x = ['Add', degC(20), ['Multiply', ['Negate', 'Pi'], degC(5)]];
    expect(evaluate(x)).toBe('quantity(5863/20 - 5563/20 * pi, deltaK)');
    expect(ce.box(x).N().toString()).toMatch(/ deltaK$/);
    expect(numeric(['QuantityMagnitude', x])).toBeCloseTo(
      293.15 - 278.15 * Math.PI,
      10
    );
  });
});

describe('THE SUM OF READINGS IS UNCHANGED', () => {
  test('a difference, a shift and a sum', () => {
    expect(run('20 degC - 5 degC')).toBe('15 deltaK');
    expect(run('20 degC + 5 deltaF')).toBe('quantity(205/9, degC)');
    expect(run('100 degC + 100 degC')).toBe('quantity(7463/10, K)');
  });

  test('a heat balance with a difference of readings', () => {
    // 100 kg · 4200 J/(kg·K) · 60 K
    expect(run('100 kg * 4200 J/(kg*K) * (80 degC - 20 degC) |> kJ')).toBe(
      '25200 kJ'
    );
  });
});
