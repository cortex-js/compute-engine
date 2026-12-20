/**
 * `mode: 'bigint'` (`docs/COMPILATION-MODEL.md`, "The `bigint` mode"): two
 * lists whose lengths are known only at run time are compared once, before
 * the loops, as in the default mode (`agree()` of `lower-lists.ts`).
 *
 * - Two lengths throw the `RangeError` of the default mode, where the
 *   interpreter gives `incompatible-dimensions`; equal lengths give the
 *   interpreter's value.
 * - The check runs only where the program evaluates the operation: not in
 *   the arm of an `If` that is not taken, not in a loop of no pass.
 * - `Equal` of two lists compares them: two lengths give `false`.
 * - A list and a scalar: no check.
 * - With the passes and with none.
 */

import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compile.js';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types.js';
import { compileSlice } from '../../../../src/compute-engine/compilation/ir/index.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import { isFunction } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { parseSource } from '../../../../src/cli/check.js';
import { resolveLibraryNames } from '../../../../src/epsil/resolve-library-names.js';

const ce = new ComputeEngine();
for (const s of ['L', 'M', 'P']) ce.declare(s, 'list<integer>');
ce.declare('n', 'integer');

type Inputs = Record<string, number | number[]>;

/** A value of compiled code as text: a `bigint` as its digits. */
const text = (x: unknown): string =>
  JSON.stringify(x, (_, v) => (typeof v === 'bigint' ? `${v}` : v));

/** The interpreter's value of `json` at `inputs`, as text. */
function interpreted(json: unknown, inputs: Inputs): string {
  const subs = Object.fromEntries(
    Object.entries(inputs).map(([k, v]) => [
      k,
      Array.isArray(v) ? ce.box(['List', ...v]) : ce.number(v),
    ])
  );
  return ce
    .box(json as never)
    .subs(subs)
    .evaluate()
    .toString();
}

/** The value of the code of `json` in the mode at `inputs`, with the passes
 *  and with none: its text, or the class and message of its throw. */
function compiled(json: unknown, inputs: Inputs): string[] {
  const args = Object.fromEntries(
    Object.entries(inputs).map(([k, v]) => [
      k,
      Array.isArray(v) ? v.map(BigInt) : BigInt(v),
    ])
  );
  return [true, false].map((passes) => {
    const r = compileSlice(ce.box(json as never), {
      target: 'javascript',
      mode: 'bigint',
      ...(passes ? {} : { passes: false }),
    });
    try {
      return text(r.run(args));
    } catch (e) {
      return `${(e as Error).constructor.name}: ${(e as Error).message}`;
    }
  });
}

/** The code of `json` in the mode, with the passes. */
const code = (json: unknown): string =>
  compileSlice(ce.box(json as never), { target: 'javascript', mode: 'bigint' })
    .code;

const TWO_THREE = { L: [1, 2], M: [10, 20, 30] };
const THREE_TWO = { L: [1, 2, 3], M: [10, 20] };
const EQUAL = { L: [1, 2], M: [10, 20] };

const mismatch = (a: number, b: number) =>
  `RangeError: incompatible-dimensions: lists of lengths ${a} and ${b}`;

describe('BIGINT MODE: THE LENGTHS OF TWO LISTS', () => {
  const forms: [string, unknown, string][] = [
    ['L + M', ['Add', 'L', 'M'], '["11","22"]'],
    ['L - M', ['Subtract', 'L', 'M'], '["-9","-18"]'],
    ['L < M', ['Less', 'L', 'M'], '[true,true]'],
    ['Dot(L, M)', ['Dot', 'L', 'M'], '"50"'],
    ['MatrixMultiply(L, M)', ['MatrixMultiply', 'L', 'M'], '"50"'],
    ['Max(L - M)', ['Max', ['Subtract', 'L', 'M']], '"-9"'],
    ['Sum(L * M)', ['Sum', ['Multiply', 'L', 'M']], '"50"'],
    ['At(L + M, 1)', ['At', ['Add', 'L', 'M'], 1], '"11"'],
    [
      'Map(x -> 2x, L + M)',
      ['Map', ['Function', ['Multiply', 'x', 2], 'x'], ['Add', 'L', 'M']],
      '["22","44"]',
    ],
  ];
  test.each(forms)('%s: two lengths throw', (_, json, value) => {
    // The interpreter gives the error, or leaves a reduction of the product
    // unevaluated (`sum([1,2] * [10,20,30])`).
    expect(interpreted(json, TWO_THREE)).toMatch(/incompatible-dimensions|\*/);
    expect(compiled(json, TWO_THREE)).toEqual([mismatch(2, 3), mismatch(2, 3)]);
    expect(compiled(json, THREE_TWO)).toEqual([mismatch(3, 2), mismatch(3, 2)]);
    expect(compiled(json, EQUAL)).toEqual([value, value]);
  });

  test('three lists: one check for each pair', () => {
    const json = ['Add', 'L', 'M', 'P'];
    expect(compiled(json, { ...EQUAL, P: [1, 1] })).toEqual([
      '["12","23"]',
      '["12","23"]',
    ]);
    expect(compiled(json, { ...EQUAL, P: [1] })).toEqual([
      mismatch(2, 1),
      mismatch(2, 1),
    ]);
    expect(code(json).match(/_bagree\(/g)).toHaveLength(2);
  });

  test('two operations on one operand, fused into one loop', () => {
    const json = [
      'Sum',
      ['Multiply', ['Add', 'L', 'M'], ['Subtract', 'M', 'P']],
    ];
    expect(compiled(json, { ...EQUAL, P: [1, 1] })).toEqual(['"517"', '"517"']);
    expect(compiled(json, { ...EQUAL, P: [1] })).toEqual([
      mismatch(2, 1),
      mismatch(2, 1),
    ]);
    expect(compiled(json, { ...EQUAL, P: [1, 1, 1] })).toEqual([
      mismatch(2, 3),
      mismatch(2, 3),
    ]);
    expect(compiled(json, { ...THREE_TWO, P: [1, 1] })).toEqual([
      mismatch(3, 2),
      mismatch(3, 2),
    ]);
  });

  test('the operand of `And` that is not reached runs no check', () => {
    const json = [
      'And',
      ['Greater', 'n', 0],
      ['Greater', ['Sum', ['Add', 'L', 'M']], 0],
    ];
    expect(interpreted(json, { ...TWO_THREE, n: 0 })).toMatch(/False/);
    expect(compiled(json, { ...TWO_THREE, n: 0 })).toEqual(['false', 'false']);
    expect(compiled(json, { ...TWO_THREE, n: 1 })).toEqual([
      mismatch(2, 3),
      mismatch(2, 3),
    ]);
  });

  test('the check runs once, before the loop', () => {
    const c = code(['Sum', ['Multiply', 'L', 'M']]);
    expect(c.match(/_bagree\(/g)).toHaveLength(1);
    expect(c.indexOf('_bagree(')).toBeLessThan(c.indexOf('for ('));
    // A reduction of the operation reads the elements: no list is built.
    expect(c).not.toMatch(/new Array/);
  });

  test('a length 0', () => {
    const json = ['Add', 'L', 'M'];
    expect(compiled(json, { L: [], M: [] })).toEqual(['[]', '[]']);
    expect(compiled(json, { L: [], M: [5] })).toEqual([
      mismatch(0, 1),
      mismatch(0, 1),
    ]);
    expect(compiled(['Dot', 'L', 'M'], { L: [], M: [] })).toEqual([
      '"0"',
      '"0"',
    ]);
  });

  test('a list and a scalar: no check', () => {
    const json = ['Add', 'L', 'n'];
    expect(code(json)).not.toMatch(/_bagree/);
    expect(compiled(json, { L: [1, 2], n: 3 })).toEqual([
      '["4","5"]',
      '["4","5"]',
    ]);
  });

  test('Equal of two lists of two lengths is false', () => {
    const json = ['Equal', 'L', 'M'];
    expect(interpreted(json, TWO_THREE)).toBe('"False"');
    expect(compiled(json, TWO_THREE)).toEqual(['false', 'false']);
    expect(compiled(json, { L: [], M: [] })).toEqual(['true', 'true']);
  });

  test('no check in an arm that is not taken', () => {
    const json = ['If', ['Greater', 'n', 0], ['Sum', ['Add', 'L', 'M']], 7];
    expect(interpreted(json, { ...TWO_THREE, n: 0 })).toBe('7');
    expect(compiled(json, { ...TWO_THREE, n: 0 })).toEqual(['"7"', '"7"']);
    expect(compiled(json, { ...TWO_THREE, n: 1 })).toEqual([
      mismatch(2, 3),
      mismatch(2, 3),
    ]);
    expect(compiled(json, { ...EQUAL, n: 1 })).toEqual(['"33"', '"33"']);
  });

  test('no check in a loop of no pass', () => {
    const json = [
      'Sum',
      ['Sum', ['Multiply', 'L', 'M']],
      ['Limits', 'k', 1, 'n'],
    ];
    expect(interpreted(json, { ...TWO_THREE, n: 0 })).toBe('0');
    expect(compiled(json, { ...TWO_THREE, n: 0 })).toEqual(['"0"', '"0"']);
    expect(compiled(json, { ...TWO_THREE, n: 2 })).toEqual([
      mismatch(2, 3),
      mismatch(2, 3),
    ]);
    expect(compiled(json, { ...EQUAL, n: 2 })).toEqual(['"100"', '"100"']);
  });

  test('a selection of a list of another length', () => {
    const json = ['If', ['Greater', 'L', 0], 'M', 'L'];
    const L = [1, -2];
    expect(interpreted(json, { L, M: [10, 20, 30] })).toMatch(
      /incompatible-dimensions/
    );
    expect(compiled(json, { L, M: [10, 20, 30] })).toEqual([
      mismatch(2, 3),
      mismatch(2, 3),
    ]);
    expect(compiled(json, { L, M: [10, 20] })).toEqual([
      '["10","-2"]',
      '["10","-2"]',
    ]);
  });
});

describe('BIGINT MODE: A SELECTION WRITE OF RUN-TIME LENGTHS', () => {
  /** The program, its three inputs declared lists of integers. */
  function boxed(source: string): Expression {
    const engine = new ComputeEngine();
    for (const s of ['xs', 'ps', 'rs']) engine.declare(s, 'list<integer>');
    const { ast } = parseSource(source, 'test.epsil', engine);
    resolveLibraryNames(ast!, source, engine);
    const e = engine.box(ast!);
    return isFunction(e, 'Program') ? engine._fn('Block', e.ops) : e;
  }
  const source = 'let ys = xs\nys[ps] = rs\nys';
  const run = (xs: number[], ps: number[], rs: number[]) => {
    const r = compile(boxed(source), {
      mode: 'bigint',
      fallback: false,
    } as never) as CompilationResult<'javascript'>;
    expect(r.mode).toBe('bigint');
    try {
      return text(
        r.run!({
          xs: xs.map(BigInt),
          ps: ps.map(BigInt),
          rs: rs.map(BigInt),
        } as never)
      );
    } catch (e) {
      return `${(e as Error).constructor.name}: ${(e as Error).message}`;
    }
  };

  test('compiles, and throws on two lengths', () => {
    expect(run([1, 2, 3], [1, 3], [10, 30])).toBe('["10","2","30"]');
    expect(run([1, 2, 3], [1, 3], [10, 30, 40])).toBe(mismatch(2, 3));
    expect(run([1, 2, 3], [1, 2, 3], [10, 20])).toBe(mismatch(3, 2));
    expect(run([1, 2, 3], [], [])).toBe('["1","2","3"]');
  });
});
