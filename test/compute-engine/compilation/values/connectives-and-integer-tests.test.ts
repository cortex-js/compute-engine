import { ComputeEngine, compile } from '../../../../src/compute-engine.js';

// The connectives other than `And`, `Or` and `Not`, on every target, and the
// tests of integers, on JavaScript and in its `bigint` mode. Each compiled
// value is the interpreter's.

type Json = unknown;

const ce = new ComputeEngine();
ce.jit = 'off';
for (const [name, type] of Object.entries({
  p: 'boolean',
  q: 'boolean',
  r: 'boolean',
  B: 'list<boolean>',
  x: 'real',
  a: 'integer',
  b: 'integer',
  m: 'integer',
}))
  ce.declare(name, type);

const box = (json: Json) => ce.box(json as never);
const js = (json: Json, options: object = {}) =>
  compile(box(json), { fallback: false, ...options } as never);

const toJson = (v: unknown): Json =>
  Array.isArray(v)
    ? ['List', ...v.map(toJson)]
    : typeof v === 'boolean'
      ? v
        ? 'True'
        : 'False'
      : typeof v === 'bigint'
        ? { num: String(v) }
        : v;

/** The interpreter's boolean, or list of booleans; `undefined` when the
 *  expression stays unevaluated. */
function interpreted(json: Json, vars: Record<string, unknown>): unknown {
  const values = Object.fromEntries(
    Object.entries(vars).map(([k, v]) => [k, box(toJson(v))])
  );
  const read = (e: any): unknown =>
    e.operator === 'List'
      ? e.ops.map(read)
      : e.symbol === 'True'
        ? true
        : e.symbol === 'False'
          ? false
          : undefined;
  return ce.withValues(values as never, () => read(box(json).evaluate()));
}

const TRUTH = [true, false];
const CONNECTIVES: Json[] = [
  ['Xor', 'p', 'q'],
  ['Xor', 'p', 'q', 'r'],
  ['Xor', 'p'],
  ['Equivalent', 'p', 'q'],
  ['Nand', 'p', 'q'],
  ['Nand', 'p', 'q', 'r'],
  ['Nand', 'p'],
  ['Nor', 'p', 'q'],
  ['Nor', 'p', 'q', 'r'],
  ['Implies', 'p', 'q'],
  ['Implies', ['Xor', 'p', 'q'], ['Nor', 'q', 'r']],
];

describe('the connectives', () => {
  test.each(CONNECTIVES.map((json) => [json]))('%j: the truth table', (json) => {
    const strict = js(json).run!;
    const bigint = js(json, { mode: 'bigint' }).run!;
    for (const p of TRUTH)
      for (const q of TRUTH)
        for (const r of TRUTH) {
          const vars = { p, q, r };
          const want = interpreted(json, vars);
          expect(typeof want).toBe('boolean');
          expect(strict(vars as never)).toBe(want);
          expect(bigint(vars as never)).toBe(want);
        }
  });

  test.each([
    [['Xor', 'B', 'p']],
    [['Equivalent', 'B', 'p']],
    [['Nand', 'B', 'p']],
    [['Nor', 'p', 'B']],
    [['Implies', 'B', 'p']],
    [['Implies', 'p', 'B']],
  ] as [Json][])('%j: a list of booleans threads', (json) => {
    const run = js(json).run!;
    for (const p of TRUTH) {
      const vars = { B: [true, false, true], p };
      expect(run(vars as never)).toEqual(interpreted(json, vars));
    }
  });

  test('Nand, Nor and Implies do not read an operand after the deciding one', () => {
    // `Congruent` of a modulus of 0 throws in compiled code.
    const fails = ['Congruent', 'a', 1, 'm'];
    const vars = { a: 1, m: 0 } as never;
    for (const [head, first] of [
      ['Nand', 'False'],
      ['Nor', 'True'],
      ['Implies', 'False'],
    ]) {
      const test = first === 'True' ? ['Equal', 'a', 1] : ['Equal', 'a', 2];
      expect(js([head, test, fails]).run!(vars)).toBe(head !== 'Nor');
      const other = first === 'True' ? ['Equal', 'a', 2] : ['Equal', 'a', 1];
      expect(() => js([head, other, fails]).run!(vars)).toThrow(RangeError);
    }
  });

  test('as a condition, on GLSL and in the interval mode', () => {
    const json = [
      'If',
      ['Xor', ['Greater', 'x', 0], ['Less', 'x', 1]],
      1,
      2,
    ];
    expect(js(json, { to: 'glsl' }).code).toMatch(/&&.*\|\|/s);
    expect(js(json, { to: 'interval-js' }).success).toBe(true);
    expect([-1, 0.5, 2].map((x) => js(json).run!({ x }))).toEqual([1, 2, 1]);
  });
});

const INTEGERS = [
  -9, -8, -4, -1, 0, 1, 2, 3, 4, 5, 6, 8, 9, 10, 12, 13, 15, 16, 19, 25, 28, 30,
  44, 45, 91, 97, 496, 945,
];

describe('the tests of integers', () => {
  test.each([
    ['IsSquare'],
    ['IsTriangular'],
    ['IsComposite'],
    ['IsPrime'],
    ['IsOdd'],
    ['IsEven'],
    ['IsCenteredSquare'],
    ['IsOctahedral'],
    ['IsHappy'],
    ['IsPerfect'],
    ['IsAbundant'],
    ['IsPerfectPower'],
    ['IsSquareFree'],
  ])('%s', (head) => {
    const strict = js([head, 'a']).run!;
    const bigint = js([head, 'a'], { mode: 'bigint' }).run!;
    for (const a of INTEGERS) {
      const want = interpreted([head, 'a'], { a });
      expect([a, strict({ a })]).toEqual([a, want]);
      expect([a, bigint({ a })]).toEqual([a, want]);
    }
  });

  test.each([
    [['Divides', 'a', 'b']],
    [['NotDivides', 'a', 'b']],
    [['Congruent', 'a', 'b', 3]],
    [['Congruent', 'a', 'b', -4]],
  ] as [Json][])('%j', (json) => {
    const strict = js(json).run!;
    const bigint = js(json, { mode: 'bigint' }).run!;
    for (const a of INTEGERS)
      for (const b of INTEGERS) {
        const want = interpreted(json, { a, b });
        expect([a, b, strict({ a, b })]).toEqual([a, b, want]);
        expect([a, b, bigint({ a, b })]).toEqual([a, b, want]);
      }
  });

  test('a modulus of 0 has no value', () => {
    const json = ['Congruent', 'a', 'b', 'm'];
    const vars = { a: 1, b: 1, m: 0 };
    expect(interpreted(json, vars)).toBeUndefined();
    expect(() => js(json).run!(vars)).toThrow(RangeError);
    expect(js(json, { mode: 'bigint' }).run!(vars)).toBeNaN();
  });

  test('the safe integer range: exact at its end, an error past it', () => {
    const s = 94906265;
    expect(js(['IsSquare', 'a']).run!({ a: s * s })).toBe(true);
    expect(js(['IsSquare', 'a']).run!({ a: s * s - 1 })).toBe(false);
    const k = 134217727;
    expect(js(['IsTriangular', 'a']).run!({ a: (k * (k + 1)) / 2 })).toBe(true);
    const M = Number.MAX_SAFE_INTEGER;
    expect(
      js(['Congruent', 'a', 'b', 'm']).run!({ a: M, b: -M, m: M })
    ).toBe(true);
    for (const json of [['IsSquare', ['Multiply', 'a', 'a']], ['Divides', 3, ['Multiply', 'a', 'a']]])
      expect(() => js(json).run!({ a: 2 ** 30 + 1 })).toThrow(
        /beyond the safe integer range/
      );
  });

  test('a test that reads the digits or the factors, past the safe range', () => {
    const HEADS = [
      'IsCenteredSquare',
      'IsOctahedral',
      'IsHappy',
      'IsPerfect',
      'IsAbundant',
      'IsPerfectPower',
      'IsSquareFree',
    ];
    for (const head of HEADS)
      expect(() => js([head, ['Multiply', 'a', 'a']]).run!({ a: 2 ** 30 })).toThrow(
        /beyond the safe integer range/
      );
    const run = (head: string, a: bigint) => {
      const value = js([head, 'a'], { mode: 'bigint' }).run!({ a } as never);
      expect([head, value]).toEqual([head, interpreted([head, 'a'], { a })]);
      return value;
    };
    // The 9th perfect number, 2^60 (2^61 - 1).
    expect(run('IsPerfect', 2n ** 60n * (2n ** 61n - 1n))).toBe(true);
    expect(run('IsPerfectPower', 3n ** 90n)).toBe(true);
    expect(run('IsPerfectPower', -(3n ** 91n))).toBe(true);
    expect(run('IsPerfectPower', -(2n ** 64n))).toBe(false);
    // A root that a double does not give, and an operand past every double.
    expect(run('IsPerfectPower', 10n ** 60n + 1n)).toBe(false);
    expect(run('IsPerfectPower', (10n ** 30n + 57n) ** 2n)).toBe(true);
    expect(run('IsPerfectPower', 2n ** 1024n)).toBe(true);
    expect(run('IsPerfectPower', 7n ** 401n + 1n)).toBe(false);
    expect(run('IsHappy', 10n ** 40n)).toBe(true);
    expect(run('IsHappy', 10n ** 40n + 1n)).toBe(false);
    expect(run('IsSquareFree', 2n ** 61n - 1n)).toBe(true);
    const k = 10n ** 20n;
    expect(run('IsOctahedral', (k * (2n * k * k + 1n)) / 3n)).toBe(true);
    expect(run('IsCenteredSquare', k * k + (k + 1n) * (k + 1n))).toBe(true);
    // The interpreter has a limit of steps for `IsAbundant`.
    expect(
      js(['IsAbundant', 'a'], { mode: 'bigint' }).run!({ a: 12n ** 30n } as never)
    ).toBe(true);
  });

  test('the bigint mode is exact at any size', () => {
    const r = 10n ** 30n + 57n;
    const run = (json: Json, vars: Record<string, bigint>) => {
      const value = js(json, { mode: 'bigint' }).run!(vars as never);
      expect(value).toBe(interpreted(json, vars));
      return value;
    };
    expect(run(['IsSquare', 'a'], { a: r * r })).toBe(true);
    expect(run(['IsSquare', 'a'], { a: r * r + 1n })).toBe(false);
    expect(run(['IsTriangular', 'a'], { a: (r * (r + 1n)) / 2n })).toBe(true);
    expect(run(['IsPrime', 'a'], { a: 2n ** 127n - 1n })).toBe(true);
    expect(run(['IsComposite', 'a'], { a: 2n ** 127n + 1n })).toBe(true);
    expect(run(['IsOdd', 'a'], { a: 2n ** 60n + 1n })).toBe(true);
    expect(run(['IsEven', 'a'], { a: 2n ** 60n + 1n })).toBe(false);
    expect(run(['Divides', 'a', 'b'], { a: r, b: r * 7n })).toBe(true);
    expect(run(['Congruent', 'a', 'b', 'm'], { a: r * 7n + 5n, b: 5n, m: r })).toBe(true);
  });
});
