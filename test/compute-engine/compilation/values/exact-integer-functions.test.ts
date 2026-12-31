import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';

// The exact functions of integers (`numerics/integer-functions.ts`) in the
// `bigint` mode and in the default mode of JavaScript: each compiled value is
// the interpreter's, and NaN, or a `RangeError`, where it has none.

type Json = unknown;

const ce = new ComputeEngine();
ce.jit = 'off';
for (const name of ['a', 'b', 'c']) ce.declare(name, 'integer');
ce.declare('x', 'real');
ce.declare('D', 'list<integer>');

const js = (json: Json, options: object = {}) =>
  compile(ce.box(json as never), { fallback: false, ...options } as never);
const exact = (json: Json) => js(json, { mode: 'bigint' }).run!;

const NAMES = ['a', 'b', 'c'];
const num = (n: bigint): Json => ({ num: String(n) });

/** The interpreter's integer, or list of integers; `undefined` when the
 *  call is an error or stays unevaluated. */
function interpreted(head: string, args: readonly bigint[]): unknown {
  const read = (e: any): unknown =>
    e.operator === 'List' || e.operator === 'Tuple'
      ? e.ops.map(read)
      : toBigint(e);
  const v = ce.box([head, ...args.map(num)] as never).evaluate();
  return v.operator === head || !v.isValid ? undefined : read(v);
}

const toNumbers = (v: unknown): unknown =>
  Array.isArray(v) ? v.map(toNumbers) : Number(v);

const BIG = 10n ** 30n + 57n;

describe.each<[string, bigint[][]]>([
  ['FactorInteger', [[360n], [-360n], [0n], [1n], [-1n], [97n], [BIG]]],
  ['PrimeFactors', [[360n], [-7n], [1n], [0n], [BIG]]],
  ['Divisors', [[360n], [-7n], [1n], [0n], [BIG]]],
  ['MoebiusMu', [[30n], [12n], [-7n], [0n], [BIG]]],
  ['PrimeNu', [[360n], [1n], [0n], [BIG]]],
  ['PrimeOmega', [[360n], [1n], [0n], [BIG]]],
  ['Totient', [[360n], [-360n], [1n], [0n], [BIG]]],
  ['Sigma0', [[360n], [-360n], [1n], [0n], [BIG]]],
  ['Sigma1', [[360n], [-360n], [1n], [0n], [BIG]]],
  ['IntegerSqrt', [[0n], [24n], [25n], [-1n], [BIG * BIG - 1n]]],
  [
    'NextPrime',
    [
      [0n],
      [-9n],
      [7n],
      [8n],
      [BIG],
      [10n, -1n],
      [10n, 3n],
      [2n, -1n],
      [5n, 0n],
    ],
  ],
  [
    'Ackermann',
    [[0n, BIG], [2n, 5n], [3n, 80n], [4n, 2n], [-1n, 0n]],
  ],
  ['LucasL', [[0n], [10n], [-7n], [200n]]],
  ['CatalanNumber', [[0n], [10n], [-1n], [100n]]],
  ['Subfactorial', [[0n], [1n], [10n], [-1n], [50n]]],
  ['BellNumber', [[0n], [1n], [25n], [-1n], [80n]]],
  ['NPartition', [[0n], [100n], [-3n], [1000n]]],
  [
    'Stirling',
    [
      [0n, 0n],
      [10n, 4n],
      [4n, 10n],
      [-1n, 2n],
      [60n, 20n],
    ],
  ],
  [
    'Eulerian',
    [
      [0n, 0n],
      [10n, 4n],
      [4n, 10n],
      [-1n, 2n],
      [40n, 20n],
    ],
  ],
  [
    'JacobiSymbol',
    [
      [2n, 15n],
      [3n, 9n],
      [2n, 8n],
      [5n, -3n],
      [BIG, 101n],
    ],
  ],
  [
    'PowerMod',
    [
      [2n, 10n, 1000n],
      [3n, -1n, 7n],
      [2n, -1n, 4n],
      [2n, 5n, 0n],
      [2n, BIG, 10n ** 9n + 7n],
    ],
  ],
  [
    'ModularInverse',
    [
      [3n, 7n],
      [3n, -7n],
      [2n, 4n],
      [3n, 0n],
      [3n, BIG],
    ],
  ],
  ['DigitSum', [[1234n], [-99n], [0n], [BIG], [255n, 2n], [255n, 1n]]],
  [
    'IntegerDigits',
    [
      [1234n],
      [-99n],
      [0n],
      [BIG],
      [255n, 2n],
      [255n, 1n],
      [5n, 10n, 3n],
      [1234n, 10n, 2n],
    ],
  ],
])('%s', (head, calls) => {
  const names = (args: bigint[]) => NAMES.slice(0, args.length);
  test.each(calls.map((args) => [args.join(', '), args] as const))(
    'in the `bigint` mode of %s',
    (_, args) => {
      const run = exact([head, ...names(args)]);
      const vars = Object.fromEntries(args.map((x, i) => [NAMES[i], x]));
      const value = interpreted(head, args);
      expect(run(vars as never)).toEqual(value === undefined ? NaN : value);
    }
  );

  test.each(
    calls
      .filter((args) => args.every((x) => x < 2n ** 53n))
      .map((args) => [args.join(', '), args] as const)
  )('on doubles of %s', (_, args) => {
    const { run } = js([head, ...names(args)]);
    const vars = Object.fromEntries(args.map((x, i) => [NAMES[i], Number(x)]));
    const value = interpreted(head, args);
    if (value !== undefined)
      expect(toNumbers(run!(vars))).toEqual(toNumbers(value));
    else {
      let got: unknown = NaN;
      try {
        got = run!(vars);
      } catch (e) {
        expect(e).toBeInstanceOf(RangeError);
      }
      expect(got).toBeNaN();
    }
  });
});

describe('in a program', () => {
  test('a symbolic Ackermann result has no compiled integer value', () => {
    const run = exact(['Ackermann', 'a', 'b']);
    expect(run({ a: 4n, b: 3n } as never)).toBeNaN();
    expect(js(['Ackermann', 'a', 'b']).run!({ a: 4, b: 3 })).toBeNaN();
  });

  test.each(['KnuthUpArrow', 'ConwayChain'])('%s declines', (head) => {
    expect(() => js([head, 'a', 'b', 'c'])).toThrow('Could not compile');
  });

  test('the pairs of `FactorInteger`', () => {
    const product = exact([
      'Reduce',
      ['FactorInteger', 'a'],
      ['Function', ['Multiply', 'p', ['Add', ['At', 'q', 2], 1]], 'p', 'q'],
      1,
    ]);
    // The number of divisors of 360.
    expect(product({ a: 360n } as never)).toBe(24n);
    expect(
      exact(['Length', ['FactorInteger', 'a']])({ a: 360n } as never)
    ).toBe(3n);
  });

  test('a result is an operand of exact arithmetic', () => {
    expect(
      exact(['Add', ['NextPrime', 'a'], 1])({ a: 10n ** 40n } as never)
    ).toBe(10n ** 40n + 122n);
    expect(
      exact(['Sum', ['BellNumber', 'i'], ['Limits', 'i', 0, 'a']])({
        a: 30n,
      } as never)
    ).toBe(924849837890856084327927n);
  });

  test('`FromDigits` in the `bigint` mode', () => {
    expect(
      exact(['FromDigits', ['IntegerDigits', 'a', 7], 7])({ a: BIG } as never)
    ).toBe(BIG);
  });

  test('a result too large to compute is NaN', () => {
    expect(exact(['BellNumber', 'a'])({ a: 10n ** 7n } as never)).toBeNaN();
  });
});

describe('on doubles', () => {
  test('a result beyond the safe range is the nearest double', () => {
    expect(js(['BellNumber', 'a']).run!({ a: 60 })).toBe(9.769393074670076e59);
  });

  test('an operand beyond the safe range throws', () => {
    expect(() => js(['FactorInteger', 'a']).run!({ a: 2 ** 60 })).toThrow(
      RangeError
    );
    expect(() => js(['NextPrime', 'a']).run!({ a: 2 ** 60 })).toThrow(
      RangeError
    );
  });

  test('`NextPrime` of a real', () => {
    expect(js(['NextPrime', 'x']).run!({ x: 3.5 })).toBe(5);
    expect(js(['NextPrime', 'x', -1]).run!({ x: 11.2 })).toBe(11);
    expect(js(['NextPrime', 'x']).run!({ x: NaN })).toBeNaN();
  });

  test.each([
    ['BellNumber', -1],
    ['IntegerSqrt', -4],
    ['FactorInteger', 'x'],
  ])('%s(%s) declines', (head, n) => {
    expect(() => js([head, n])).toThrow('Could not compile');
  });
});

test('`NextPrime` of a large negative number is 2', () => {
  // The search from below exceeded the limit of steps.
  expect(ce.box(['NextPrime', -600851475143]).evaluate().re).toBe(2);
});
