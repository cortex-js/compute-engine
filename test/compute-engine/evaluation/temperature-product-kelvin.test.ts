import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

// CE-3700: a temperature reading on a scale with an offset (`degC`, `degF`)
// is read in kelvin when it is multiplied or divided by a quantity, or raised
// to a power, as in a sum of two readings. The number of degrees gives
// another value on each scale: the Stefan–Boltzmann law at 100 °C gave
// 5.67 W/m² where the value is 1099.37 W/m².
//
// A product or a quotient by a plain number, or by a quantity with a
// dimensionless unit, scales the number of degrees and keeps the scale, so
// that `x * 1 degC` is the reading `x degC`.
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
    expect(evaluate(['Multiply', jPerK(2), degC(100)])).toBe('7463/10 J');
    expect(evaluate(['Multiply', degC(100), jPerK(2)])).toBe('7463/10 J');
  });

  test('a reading in degF', () => {
    // 212 °F = 373.15 K
    expect(evaluate(['Multiply', jPerK(2), degF(212)])).toBe('7463/10 J');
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
      '55696369/400 K^2'
    );
  });

  test('a plain number with a reading and a quantity', () => {
    // 2 · 373.15 · 3
    expect(evaluate(['Multiply', 2, degC(100), jPerK(3)])).toBe('22389/10 J');
  });

  test('a symbolic magnitude', () => {
    // (x + 273.15) · 2
    expect(evaluate(['Multiply', ['Quantity', 'x', 'degC'], jPerK(2)])).toBe(
      '2(x + 5463/20) J'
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
    expect(run('1 / (2 degC^-1)')).toBe('1/2 deltaK');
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

describe('A PRODUCT BY A PLAIN NUMBER KEEPS THE SCALE', () => {
  test('the number of degrees is scaled', () => {
    expect(evaluate(['Multiply', 2, degC(100)])).toBe('200 degC');
    expect(evaluate(['Divide', degC(100), 2])).toBe('50 degC');
    expect(evaluate(['Negate', degC(5)])).toBe('-(5 degC)');
  });

  test('a number times one degree is a reading', () => {
    expect(run('let x = 21.5\nx * 1 degC')).toBe('21.5 degC');
    // The reading 20 °C: 293.15 · 2
    expect(run('let x = 20\nlet t = x * 1 degC\nt * 2 J/K')).toBe('5863/10 J');
  });

  // In one product, a plain number is a factor of the product in kelvin:
  // 20 · 274.15 · 2. A unit is attached in a statement of its own, or with
  // `quantity(x, degC)`.
  test('a number, one degree and a quantity in one product', () => {
    expect(run('let x = 20\nx * 1 degC * 2 J/K')).toBe('10966 J');
    expect(run('let x = 20\nquantity(x, degC) * 2 J/K')).toBe('5863/10 J');
  });

  // CE-3836: a quantity with a dimensionless unit is a plain number, and the
  // product is a reading. With the unit `degC⋅percent`, a later product read
  // the result as a difference: `t * 2 J/K` was `10000 J⋅percent` (100 J).
  test('a dimensionless quantity scales the number of degrees', () => {
    expect(run('100 degC * 50 percent')).toBe('50 degC');
    expect(run('50 percent * 100 degC')).toBe('50 degC');
    expect(run('100 degF * 50 percent')).toBe('50 degF');
    expect(run('unitConvert(100 degC * 50 percent, degC)')).toBe('50 degC');
    expect(run('let t = 5 degC\n-t * 50 percent')).toBe('-(5/2 degC)');
    expect(run('100 degC * 50 percent * 50 percent')).toBe('25 degC');
    expect(run('100 degC * 2 rad')).toBe('200 degC');
    expect(run('100 degC * 90 deg')).toBe('50pi degC');
    expect(run('100.5 degC * 50 percent')).toBe('50.25 degC');
    expect(evaluate(['Multiply', degC(100), ['Quantity', 50, 'percent']])).toBe(
      '50 degC'
    );
  });

  test('the witness of CE-3836: the reading in a later product', () => {
    // 323.15 K · 2 J/K
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const r = executeEpsil(
        new ComputeEngine(),
        'let t = 100 degC * 50 percent\nprint(t, unitConvert(t, degC), t * 2 J/K)'
      );
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      expect(log.mock.calls.map((args) => args.join(' '))).toEqual([
        '50 degC 50 degC 6463/10 J',
      ]);
    } finally {
      log.mockRestore();
    }
    expect(run('let t = 100 degC * 50 percent\nt * 2 J/K')).toBe('6463/10 J');
  });

  test('a dimensionless divisor scales the number of degrees', () => {
    expect(run('100 degC / (50 percent)')).toBe('200 degC');
    expect(run('100.5 degC / (50 percent)')).toBe('201 degC');
    // 473.15 K · 2 J/K
    expect(run('let t = 100 degC / (50 percent)\nt * 2 J/K')).toBe('9463/10 J');
  });

  test('a user function named Power does not change the factor of deg', () => {
    expect(run('function Power(x, y) { 100 }\n100 degC * 90 deg')).toBe(
      '50pi degC'
    );
    expect(run('function Power(x, y) { 100 }\n100 degC / (90 deg)')).toBe(
      '200 / pi degC'
    );
  });

  // In one product with another quantity, a dimensionless quantity is a
  // factor of the product in kelvin, as a plain number is: 1/2 · 373.15 · 2.
  test('a dimensionless quantity in one product with another quantity', () => {
    expect(run('100 degC * 50 percent * 2 J/K')).toBe('37315 J⋅percent');
  });

  test('a level is not a plain number', () => {
    expect(run('100 degC * 2 dB')).toBe('200 dB⋅degC');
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
      '200/7463 J/K'
    );
  });

  test('a plain number over a reading', () => {
    expect(evaluate(['Divide', 1, degC(100)])).toBe('20/7463 K^-1');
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
      '3102085519784161/160000 K^4'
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
    expect(evaluate(['Sqrt', degC(100)])).toBe('sqrt(37315)/10 sqrt(K)');
    expect(evaluate(['Power', degC(100), -1])).toBe('20/7463 K^-1');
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
    expect(run('(-5 degC) * 2 J/K')).toBe('5363/10 J');
    expect(run('let cold = -5 degC\ncold * 2 J/K')).toBe('5363/10 J');
    // 268.15²
    expect(run('(-5 degC)^2')).toBe('28761769/400 K^2');
  });

  test('a negated reading in a product', () => {
    // −(278.15 · 2)
    expect(run(T + '-t * c')).toBe('-5563/10 J');
    expect(run(T + 'c * -t')).toBe('-5563/10 J');
    expect(run(T + '-(t * c)')).toBe('-5563/10 J');
    expect(run(T + '-2 * t * c')).toBe('-5563/5 J');
  });

  test('the Gibbs energy', () => {
    // 100 − 298.15 · 2
    expect(run('let t = 25 degC\n100 J - t * 2 J/K')).toBe('-4963/10 J');
  });

  test('a negated reading in a quotient', () => {
    // −278.15/573.15
    expect(run(T + '-t / (300 degC)')).toBe('-5563/11463');
    expect(run(T + 't / -(300 degC)')).toBe('-5563/11463');
    expect(run(T + 'c / -t')).toBe('-40/5563 J/K^2');
  });

  test('a negated reading in a power', () => {
    // 278.15² and −278.15³
    expect(run(T + '(-t)^2')).toBe('30946969/400 K^2');
    expect(run(T + '(-t)^3')).toBe('-172157988547/8000 K^3');
    expect(run(T + '-t^2')).toBe('-30946969/400 K^2');
  });

  test('a negated reading times a plain number keeps the scale', () => {
    expect(run(T + '-t * 2')).toBe('-10 degC');
    expect(run(T + '-t / 2')).toBe('-5/2 degC');
  });

  // (−278.15 K)^(1/2) is imaginary.
  test('a negated reading with a fractional exponent', () => {
    expect(run(T + '(-t)^(1/2)')).toBe('sqrt(27815)/10i sqrt(K)');
  });

  // A power with no value keeps the negation as written, so the value is
  // the same when the exponent is given before or after the evaluation.
  test('a negated reading with a symbolic exponent', () => {
    const P = T + 'let p = (-t)^n\n';
    expect(run(P + 'p')).toBe('(-(5 degC))^n');
    expect(run(P + 'replaceAll(evaluate(p), Rule(n, 1))')).toBe('-(5 degC)');
    expect(run(P + 'replaceAll(evaluate(p), Rule(n, 2))')).toBe(
      '30946969/400 K^2'
    );
    expect(run(P + 'replaceAll(evaluate(p), Rule(n, 1/2))')).toBe(
      'sqrt(27815)/10i sqrt(K)'
    );
  });

  // A user function named `Negate` is not a negation.
  test('a function of the program named Negate', () => {
    const ID = 'function Negate(x) { x }\n';
    // 278.15 · 2, and 293.15 + 278.15
    expect(run(ID + 'Negate(5 degC) * 2 J/K')).toBe('5563/10 J');
    expect(run(ID + '20 degC + Negate(5 degC)')).toBe('5713/10 K');
    // The subtraction of the program is still a difference of readings.
    expect(run(ID + T + '20 degC - t')).toBe('15 deltaK');
  });

  // The conversion to kelvin adds the offset with the library `Add`.
  test('a function of the program named Add', () => {
    expect(run('function Add(x, y) { x * y }\n2 J/K * 100 degC')).toBe(
      '7463/10 J'
    );
  });
});

// CE-3834: the negation of a reading on a scale with an offset stays
// `Negate(5 degC)` as a value, so that a variable that holds `-t` gives the
// same value as `-t` written in the expression.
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
    ).toEqual(['15 deltaK 15 deltaK', '-5563/10 J -5563/10 J']);
  });

  test('the value is the negation', () => {
    // It is written with parentheses: `-5 degC` is the reading below zero
    expect(evaluate(['Negate', degC(5)])).toBe('-(5 degC)');
    expect(ce.box(['Negate', degC(5)]).evaluate().latex).toBe(
      '-(5\\,\\mathrm{degC})'
    );
    expect(ce.parse(ce.box(['Negate', degC(5)]).evaluate().latex).json).toEqual(
      ['Negate', ['Quantity', 5, 'degC']]
    );
    expect(run(T + '[u, -5 degC]')).toBe('[-(5 degC),-5 degC]');
    expect(ce.box(['Negate', degC(5)]).evaluate().json).toEqual([
      'Negate',
      ['Quantity', 5, 'degC'],
    ]);
    expect(ce.box(['Negate', degF(41)]).evaluate().json).toEqual([
      'Negate',
      ['Quantity', 41, 'degF'],
    ]);
    // A scale with no offset negates the magnitude
    expect(ce.box(['Negate', ['Quantity', 5, 'K']]).evaluate().json).toEqual([
      'Quantity',
      -5,
      'K',
    ]);
    // The negation of the negation is the reading
    expect(run(T + '-u')).toBe('5 degC');
    expect(run(T + '-u + 1 deltaK')).toBe('6 degC');
  });

  test('a power, a quotient and a product of the variable', () => {
    // 278.15², −278.15/2, −(278.15 · 2)
    expect(run(T + 'u^2')).toBe('30946969/400 K^2');
    expect(run(T + 'u / (2 s)')).toBe('-5563/40 K/s');
    expect(run(T + '2 J/K * u')).toBe('-5563/10 J');
    expect(run(T + 'u^1 * 2 J/K')).toBe('-5563/10 J');
  });

  // A product by a number scales the number of degrees, also by a negative
  // number: `x * 1 degC` is the reading `x degC`. Only a negation negates
  // the temperature.
  test('a negative number scales the number of degrees', () => {
    expect(run('function f(x) { x * 1 degC }\nf(-3)')).toBe('-3 degC');
    expect(run('let x = -3\nx * 1 degC')).toBe('-3 degC');
    expect(run(T + '-2 * t')).toBe('-10 degC');
    // −2 · (−t) is the negation of −10 °C
    expect(run(T + '-2 * u')).toBe('-(-10 degC)');
    // In a sum, a negative coefficient as written is a subtraction
    expect(run(T + '20 degC - 2 * t')).toBe('10 deltaK');
    expect(run(T + '20 degC - t / 2')).toBe('35/2 deltaK');
    expect(run(T + '20 degC + t / -2')).toBe('35/2 deltaK');
    // The negation in the value of `-u` is not a subtraction: 5 °C + 1 K
    expect(run(T + '-u + 1 deltaK')).toBe('6 degC');
    // The literal is a reading below zero: 2 · (−5 °C) is −10 °C, 263.15 K
    expect(run('let c = 2 * (-5 degC)\nc * 1 J/K')).toBe('5263/20 J');
  });

  test('a comparison and an absolute value', () => {
    // −278.15 K < 268.15 K
    expect(run(T + 'u < -5 degC')).toBe('"True"');
    expect(run(T + 'u == -5 degC')).toBe('"False"');
    expect(run(T + 'u == -t')).toBe('"True"');
    expect(run(T + 'u == 1 m')).toBe('"False"');
    expect(run(T + 'u == quantity(-5563/20, K)')).toBe('"True"');
    expect(run(T + 'abs(u)')).toBe('5 degC');
    // Two negations: −278.15 K > −283.15 K
    const N10 = ['Negate', degC(10)];
    expect(evaluate(['Greater', ['Negate', degC(5)], N10])).toBe('"True"');
    expect(evaluate(['Equal', ['Negate', degC(5)], N10])).toBe('"False"');
    // Under `.N()`, the exact magnitude is compared: −(274.15 + 10⁻³⁰) K is
    // less than −274.15 K
    const tiny = ['Add', 1, ['Power', 10, -30]];
    const less = [
      'Less',
      ['Negate', degC(tiny as never)],
      ['Quantity', ['Rational', -5483, 20], 'K'],
    ];
    expect(ce.box(less).N().toString()).toBe('"True"');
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
    expect(ce.box(['Equal', n, n]).evaluate().toString()).toBe('"False"');
    expect(ce.box(['Less', n, n]).evaluate().toString()).toBe('"False"');
  });

  test('an unevaluated term of an arithmetic method', () => {
    // `.add()` does not evaluate its operands: the term −2 · (5 °C) is a
    // subtraction, as in an evaluated sum
    const t20 = ce.box(degC(20));
    expect(t20.add(ce.box(['Multiply', -2, degC(5)])).toString()).toBe(
      '10 deltaK'
    );
    expect(t20.add(ce.box(['Divide', degC(5), -2])).toString()).toBe(
      '35/2 deltaK'
    );
  });

  test('a conversion', () => {
    expect(evaluate(['UnitConvert', ['Negate', degC(5)], 'K'])).toBe(
      '-278.15 K'
    );
    expect(evaluate(['UnitConvert', ['Negate', degF(41)], 'K'])).toBe(
      '-278.15 K'
    );
    const measured = ['Quantity', ['Measurement', 5, 0.1], 'degC'];
    expect(
      ce.box(['UnitConvert', ['Negate', measured], 'K']).evaluate().json
    ).toEqual(['Quantity', ['Measurement', -278.15, 0.1], 'K']);
  });

  test('a numeric value', () => {
    expect(run(T + 'N(u * 2 J/K)')).toBe('-556.3 J');
    expect(run(T + 'N(20 degC + u)')).toBe('15 deltaK');
  });

  // A negative exact coefficient is a subtraction under `evaluate()` and
  // `.N()`
  test('a negative exact factor', () => {
    const x = ['Add', degC(20), ['Multiply', ['Negate', 'Pi'], degC(5)]];
    expect(evaluate(x)).toBe('(20 - 5pi) deltaK');
    expect(ce.box(x).N().toString()).toMatch(/ deltaK$/);
    expect(numeric(['QuantityMagnitude', x])).toBeCloseTo(20 - 5 * Math.PI, 10);
  });
});

describe('THE SUM OF READINGS IS UNCHANGED', () => {
  test('a difference, a shift and a sum', () => {
    expect(run('20 degC - 5 degC')).toBe('15 deltaK');
    expect(run('20 degC + 5 deltaF')).toBe('205/9 degC');
    expect(run('100 degC + 100 degC')).toBe('7463/10 K');
    expect(run('let t = 5 degC\n20 degC - t / 2')).toBe('35/2 deltaK');
  });

  test('a heat balance with a difference of readings', () => {
    // 100 kg · 4200 J/(kg·K) · 60 K
    expect(run('100 kg * 4200 J/(kg*K) * (80 degC - 20 degC) |> kJ')).toBe(
      '25200 kJ'
    );
  });
});
