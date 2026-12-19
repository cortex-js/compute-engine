/**
 * CE-3500. A typed array stores 0 for NaN, so a store in integer cells of a
 * value that the double lost (`safemod`) wrote 0 with no error. The store
 * throws `incompatible-type` instead, as the store of NaN in an
 * `array<integer>` does. The test is left out where the analysis proves the
 * value finite (`dropCellChecks()` of `ir/dividends.ts`).
 */
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import type { ArrayInterface } from '../../../../src/compute-engine/types-expression.js';
import { isMutableArray } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { executeEpsil } from '../../../../src/epsil.js';

type Run = (...args: unknown[]) => unknown;

function engine(source: string): ComputeEngine {
  const ce = new ComputeEngine();
  const program = executeEpsil(ce, source);
  const errors = program.diagnostics.filter((d) => d.severity === 'error');
  if (errors.length > 0) throw new Error(errors.map((d) => d.message).join());
  return ce;
}

/** The compilation of the value of `name`, with no fallback. */
function compiled(ce: ComputeEngine, name: string) {
  const result = compile(ce.box(name).evaluate(), { fallback: false });
  expect(result.success).toBe(true);
  return {
    code: `${result.preamble ?? ''}\n${result.code}`,
    run: result.run as Run,
  };
}

const cells = (ce: ComputeEngine, name: string): number[] => {
  const a = ce.box(name).evaluate();
  if (!isMutableArray(a)) throw new Error(`${name} is not an array`);
  return Array.from(
    (a as unknown as ArrayInterface).cells as ArrayLike<number>
  );
};

describe('CE-3500: A STORE IN INTEGER CELLS OF A VALUE THAT IS NOT FINITE', () => {
  // The witness, as written in the issue (`lcg` of
  // `test/epsil/applications/data-structures.epsil`).
  const witness = `function lcg(seed: integer, count: integer) -> list<integer> {
  let x = seed
  let out = arrayFrom(repeat(0, count), "integer<0..32767>")
  for k in 1..count {
    x = (1103515245 * x + 12345) % 2147483648
    out[k] = floor(x / 65536)
  }
  listFrom(out)
}
`;

  test('the witness throws incompatible-type, as for an array<integer>, not [19564, 0, 0, 0, 0]', () => {
    const ce = engine(witness);
    const call = ce.function('lcg', [ce.number(7), ce.number(5)]);
    expect(call.evaluate().toString()).toBe('[19564,9806,10868,22674,32531]');
    const code = compile(call, { fallback: false });
    expect(code.success).toBe(true);
    expect(() => code.run!({})).toThrow(/incompatible-type/);

    // The workaround of the issue: an `array<integer>`.
    const wide = engine(witness.replace('"integer<0..32767>"', '"integer"'));
    const call2 = wide.function('lcg', [wide.number(7), wide.number(5)]);
    expect(() => compile(call2, { fallback: false }).run!({})).toThrow(
      /incompatible-type/
    );
  });

  test('a seed whose products stay within 2^53 gives the values of the interpreter', () => {
    const ce = engine(witness);
    const call = ce.function('lcg', [ce.number(0), ce.number(1)]);
    expect(compile(call, { fallback: false }).run!({})).toEqual(
      (call.evaluate().json as unknown[]).slice(1)
    );
  });

  test('a store of a byte of a tuple cell throws for NaN', () => {
    const ce =
      engine(`let q = arrayFrom(repeat((0, 0, 0, 0), 2), "tuple<integer<0..255>, integer<0..255>, integer<0..255>, integer<0..255>>")
let wt = (i: integer, x: integer) => do { q[i] = (1, x % 7, 3, 4); 0 }
`);
    const { code, run } = compiled(ce, 'wt');
    expect(code).toMatch(/_icell\(/);
    run(1, 9);
    expect(cells(ce, 'q').slice(0, 4)).toEqual([1, 2, 3, 4]);
    // 2^60 is past 2^53: the remainder of the double is NaN.
    expect(() => run(2, 2 ** 60)).toThrow(/incompatible-type/);
    // The parts are tested before the first byte is written.
    expect(cells(ce, 'q')).toEqual([1, 2, 3, 4, 0, 0, 0, 0]);
  });

  test('a store of a value of a cell keeps the test: a read out of range is NaN', () => {
    const ce = engine(`let a = arrayFrom([1, 2, 3], "integer<0..255>")
let b = arrayFrom([5, 6], "integer<0..255>")
let cp = (i: integer) => do { a[i] = b[i]; 0 }
`);
    const { code, run } = compiled(ce, 'cp');
    expect(code).toMatch(/_icell\(/);
    run(1);
    expect(cells(ce, 'a')).toEqual([5, 2, 3]);
    expect(() => run(3)).toThrow(/incompatible-type/);
    expect(cells(ce, 'a')).toEqual([5, 2, 3]);
  });

  test.each([
    ['a constant', 'a[k] = 7'],
    ['the index of a loop', 'a[k] = k'],
    ['a sum, a quotient and a floor of the index', 'a[k] = floor((k + 1) / 2)'],
    ['a remainder of the index by a constant', 'a[k] = (3 * k) % 256'],
    ['a parameter of the entry on the lane integer', 'a[k] = v'],
  ])('a store of %s has no test', (_, store) => {
    const ce = engine(`let a = arrayFrom(repeat(0, 4), "integer<0..255>")
let f = (v: integer) => do { for k in 1..4 { ${store} } }
`);
    const { code, run } = compiled(ce, 'f');
    expect(code).not.toMatch(/_icell/);
    run(9);
    expect(cells(ce, 'a').every(Number.isFinite)).toBe(true);
  });
});
