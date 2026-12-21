/**
 * `DecimalString(x, digits)`: the text of a real number with exactly
 * `digits` digits after the decimal point, rounded as
 * `Round(x, 10^-digits)` from the decimal value of a float and the exact
 * value of a rational.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();
ce.declare('x', 'real');

const value = (json: unknown) =>
  JSON.stringify(ce.box(json as any).evaluate().json);

const text = (json: unknown) => ce.box(json as any).evaluate().string;

const epsil = (source: string) =>
  JSON.stringify(executeEpsil(new ComputeEngine(), source).value?.json);

describe('DecimalString', () => {
  test.each([
    [3.14159, 3, '3.142'],
    [-12.3456, 3, '-12.346'],
    [1234567.891, 3, '1234567.891'],
    [7, 2, '7.00'],
    [0, 3, '0.000'],
    [123.456, 1, '123.5'],
    [1.5e-7, 9, '0.000000150'],
    [1e21, 2, '1000000000000000000000.00'],
  ])('DecimalString(%p, %p) is %p', (x, digits, expected) =>
    expect(text(['DecimalString', x, digits])).toBe(expected)
  );

  test('0 digits gives no decimal point', () => {
    expect(text(['DecimalString', 3.7, 0])).toBe('4');
    expect(text(['DecimalString', -3.7, 0])).toBe('-4');
  });

  test('a tie rounds away from zero, from the decimal digits of a float', () => {
    expect(text(['DecimalString', 2.5, 0])).toBe('3');
    expect(text(['DecimalString', -2.5, 0])).toBe('-3');
    // The double nearest to 1.005 is below it: its decimal digits are a tie.
    expect(text(['DecimalString', 1.005, 2])).toBe('1.01');
    expect(text(['DecimalString', 0.125, 2])).toBe('0.13');
  });

  test('a value that rounds to zero has no sign', () => {
    expect(text(['DecimalString', -0.0004, 2])).toBe('0.00');
    expect(text(['DecimalString', -0.4, 0])).toBe('0');
  });

  test('an exact rational is rounded from its exact value', () => {
    expect(text(['DecimalString', ['Rational', 1, 3], 4])).toBe('0.3333');
    expect(text(['DecimalString', ['Rational', -2, 3], 2])).toBe('-0.67');
    expect(text(['DecimalString', ['Rational', 1, 8], 2])).toBe('0.13');
  });

  test('an exact radical is rounded from its exact value', () => {
    expect(text(['DecimalString', ['Sqrt', 2], 5])).toBe('1.41421');
  });

  test('a big integer and a high-precision decimal keep every digit', () => {
    expect(text(['DecimalString', ['Power', 10, 30], 1])).toBe(
      '1000000000000000000000000000000.0'
    );
    expect(
      text(['DecimalString', { num: '1.23456789012345678901234567895' }, 28])
    ).toBe('1.2345678901234567890123456790');
  });

  test('the tie rule of the engine applies, as for Round', () => {
    const engine = new ComputeEngine();
    engine.roundingTies = 'to-even';
    const t = (x: number, d: number) =>
      engine.box(['DecimalString', x, d]).evaluate().string;
    expect([t(2.5, 0), t(3.5, 0), t(0.125, 2)]).toEqual(['2', '4', '0.12']);
  });

  test('a list threads', () => {
    expect(
      value(['DecimalString', ['List', 1.25, 2, ['Rational', 1, 8]], 2])
    ).toBe(`["List","'1.25'","'2.00'","'0.13'"]`);
  });

  test('a symbolic value stays unevaluated, and N writes a constant', () => {
    expect(value(['DecimalString', 'x', 2])).toBe('["DecimalString","x",2]');
    expect(value(['DecimalString', 'Pi', 5])).toBe('["DecimalString","Pi",5]');
    expect(ce.box(['DecimalString', 'Pi', 5]).N().string).toBe('3.14159');
  });

  // The float of an exact operand just below a tie is the tie at machine
  // precision: under `.N()` the exact value is rounded, as for `Round`.
  test('N rounds an exact operand from its exact value', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    const belowTie = [
      'Rational',
      { num: '12499999999999999' },
      { num: '10000000000000000' },
    ];
    const belowHalf = ['Subtract', ['Rational', 1, 2], ['Power', 10, -30]];
    const n = (json: unknown) =>
      JSON.stringify(engine.box(json as any).N().json);
    expect(n(['DecimalString', belowTie, 1])).toBe(`"'1.2'"`);
    expect(n(['DecimalString', belowHalf, 0])).toBe(`"'0'"`);
    expect(n(['DecimalString', ['List', belowTie, belowHalf], 1])).toBe(
      `["List","'1.2'","'0.5'"]`
    );
    expect(n(['DecimalString', ['List', belowHalf, 3], 0])).toBe(
      `["List","'0'","'3'"]`
    );
  });

  test('N does not read an operand again after an effect of the other', () => {
    // `x` is read once, before the count of digits assigns it.
    const engine = new ComputeEngine();
    engine.assign('x', engine.box(['Rational', 1, 3]));
    const r = engine.box([
      'DecimalString',
      'x',
      ['Block', ['Assign', 'x', 2], 2],
    ] as any);
    expect(r.N().string).toBe('0.33');
  });

  test('N reads an exact literal beside an effect in the count of digits', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    engine.assign('d', 0);
    const belowTie = [
      'Rational',
      { num: '12499999999999999' },
      { num: '10000000000000000' },
    ];
    const r = engine.box([
      'DecimalString',
      belowTie,
      ['Block', ['Assign', 'd', 1], 1],
    ] as any);
    expect(r.N().string).toBe('1.2');
  });

  test('N rounds the exact elements of a lazy Map source', () => {
    const engine = new ComputeEngine();
    engine.precision = 'machine';
    const belowHalf = ['Subtract', ['Rational', 1, 2], ['Power', 10, -30]];
    const belowTie = [
      'Rational',
      { num: '12499999999999999' },
      { num: '10000000000000000' },
    ];
    const firsts = (json: unknown) =>
      [
        ...engine
          .box(json as any)
          .N()
          .each(),
      ]
        .slice(0, 2)
        .map((x) => x.string);
    const map = (body: unknown, n: number) => [
      'Map',
      ['Function', body, 'k'],
      ['Range', 1, n],
    ];
    expect(firsts(['DecimalString', map(belowHalf, 200), 0])).toEqual([
      '0',
      '0',
    ]);
    expect(firsts(['DecimalString', map(belowTie, 200), 1])).toEqual([
      '1.2',
      '1.2',
    ]);
    // An eager source, and a constant, which has no exact value.
    expect(firsts(['DecimalString', map(belowHalf, 3), 0])).toEqual(['0', '0']);
    expect(
      firsts(['DecimalString', map(['Multiply', 'Pi', 'k'], 200), 3])
    ).toEqual(['3.142', '6.283']);
  });

  test('a value below half the last digit is the unsigned zero text', () => {
    expect(text(['DecimalString', { num: '1e-1000000000' }, 0])).toBe('0');
    expect(text(['DecimalString', { num: '-1e-1000000000' }, 0])).toBe('0');
    expect(text(['DecimalString', { num: '-1e-1000000000' }, 3])).toBe('0.000');
    expect(text(['DecimalString', { num: '4e-2' }, 1])).toBe('0.0');
  });

  test('a value at the threshold rounds as Round does', () => {
    expect(text(['DecimalString', { num: '5e-1' }, 0])).toBe('1');
    expect(text(['DecimalString', { num: '-5e-1' }, 0])).toBe('-1');
    expect(text(['DecimalString', { num: '5e-2' }, 1])).toBe('0.1');
    expect(
      text(['DecimalString', { num: '4.9999999999999999999999e-1' }, 0])
    ).toBe('0');
  });

  test('a value with more than 1,000,000 digits stays unevaluated', () => {
    const huge = ce.number(10n ** 1_000_001n);
    expect(
      ce.function('DecimalString', [huge, ce.number(0)]).evaluate().operator
    ).toBe('DecimalString');
    // A float literal of that size is `+oo` once boxed: a type error.
    expect(
      ce.box(['DecimalString', { num: '1e2000000' }, 0]).evaluate().operator
    ).toBe('Error');
  });

  test('a complex value of a symbol of type any is a type error', () => {
    const engine = new ComputeEngine();
    engine.declare('w', 'any');
    engine.assign('w', engine.box(['Complex', 1, 2]));
    const result = engine.box(['DecimalString', 'w', 2]);
    expect(result.evaluate().operator).toBe('Error');
    expect(result.N().operator).toBe('Error');
  });

  test('a value that is not a finite real is a type error', () => {
    for (const x of ['NaN', 'PositiveInfinity', ['Complex', 1, 2]])
      expect(ce.box(['DecimalString', x, 2]).evaluate().operator).toBe('Error');
  });

  test('a negative count of digits stays unevaluated', () => {
    expect(value(['DecimalString', 1.5, -1])).toBe('["DecimalString",1.5,-1]');
  });

  test('the result type is string', () => {
    expect(ce.box(['DecimalString', 'x', 2]).type.toString()).toBe('string');
  });

  test('Epsil spells it decimalString', () => {
    expect(epsil('decimalString(3.14159, 3)')).toBe(`"'3.142'"`);
    expect(epsil('decimalString(1/3, 4)')).toBe(`"'0.3333'"`);
  });

  test('compiled code declines', () => {
    expect(
      compile(ce.box(['DecimalString', 'x', 2]), { to: 'javascript' }).success
    ).toBe(false);
  });
});
