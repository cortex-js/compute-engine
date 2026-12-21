/**
 * The counts of `mode: 'bigint'` (`compilation/ir/README.md`, "The `bigint`
 * mode"): a loop and a build count with a JavaScript number, a read of an
 * element at a count reads the number, and the index is a `bigint` only
 * where the body reads its value. Each value is the interpreter's, also
 * for an index far beyond 2^53, and each guard of a count throws as
 * before.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types';
import type { Expression } from '../../../../src/compute-engine/global-types';
import {
  isNumber,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics';

type Input = bigint | number | (bigint | number)[];
type Exact = bigint | boolean | Exact[];

const ce = new ComputeEngine();
ce.jit = 'off';
const fixture = executeEpsil(
  ce,
  `function total(L: list<integer>) -> integer { sum(L) }
    function adjacent(L: list<integer>) -> integer {
      let s: integer = 0
      for i in 1..length(L) - 1 { s = s + L[i] * L[i + 1] }
      s
    }
    function squares(L: list<integer>) -> list<integer> { [x * x for x in L] }
    function shifted(n: integer) -> list<integer> { [i * i for i in n..n + 3] }
    function fizz(n: integer) -> integer {
      1..n |> filter(k => k % 3 == 0 or k % 5 == 0) |> sum
    }
    function firstSquareAbove(n: integer, m: integer) -> integer {
      let r: integer = 0
      for i in n..m { if i * i > 50 { r = i; break } }
      r
    }
    function firstAbove(L: list<integer>, t: integer) -> integer {
      let r: integer = -1
      for x in L { if x > t { r = x; break } }
      r
    }
    function digitalRoot(n: integer) -> integer {
      let x: integer = n
      while x >= 10 { x = x - 9 }
      x
    }`
);
beforeAll(() => expect(fixture.diagnostics).toEqual([]));
ce.declare('n', 'integer');
ce.declare('m', 'integer');
ce.declare('L', 'list<integer>');

function compiled(json: unknown): CompilationResult<'javascript'> {
  const r = compile(ce.box(json as never), {
    profile: 'ir',
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
  expect(r.mode).toBe('bigint');
  return r;
}

function boxed(v: Input): Expression {
  if (Array.isArray(v))
    return ce.function(
      'List',
      v.map((x) => ce.number(BigInt(x)))
    );
  return ce.number(BigInt(v));
}

function exactOf(r: Expression): Exact | undefined {
  if (isSymbol(r, 'True')) return true;
  if (isSymbol(r, 'False')) return false;
  if (isNumber(r)) return r.isInteger === true ? toBigint(r)! : undefined;
  if (r.isCollection) {
    const xs = [...r.each()].map((x) => exactOf(x.evaluate()));
    return xs.every((x) => x !== undefined) ? (xs as Exact[]) : undefined;
  }
  return undefined;
}

/** The value of `json` at each point is the interpreter's. */
function agrees(json: unknown, points: Record<string, Input>[]) {
  const r = compiled(json);
  for (const point of points) {
    const subs = Object.fromEntries(
      Object.entries(point).map(([k, v]) => [k, boxed(v)])
    );
    const want = exactOf(
      ce
        .box(json as never)
        .subs(subs)
        .evaluate()
    );
    expect(want).toBeDefined();
    expect(r.run!(point as never)).toEqual(want);
  }
}

const P53 = 2n ** 53n;
const P60 = 2n ** 60n;
const P64 = 2n ** 64n;

describe('IR bigint: an index far beyond 2^53 is exact', () => {
  test('Sum of the index from n to n + 3', () => {
    const sum = ['Sum', 'k', ['Limits', 'k', 'n', ['Add', 'n', 3]]];
    agrees(sum, [{ n: 7 }, { n: -2 }]);
    // The interpreter refuses a bound beyond 2^53: the value is 4n + 6.
    const r = compiled(sum);
    for (const n of [P60, P64 + 5n, -(P64 + 1n)])
      expect(r.run!({ n } as never)).toBe(4n * n + 6n);
  });
  test('Range from n to n + 3, and back', () => {
    agrees(['Range', 'n', ['Add', 'n', 3]], [{ n: P60 + 1n }, { n: P64 }]);
    agrees(['Range', ['Add', 'n', 3], 'n'], [{ n: P53 - 1n }, { n: -P64 }]);
  });
  test('a comprehension over n..n + 3', () => {
    agrees(['shifted', 'n'], [{ n: P60 }, { n: P64 + 3n }, { n: 0 }]);
  });
  test('a short loop of constant bounds', () => {
    agrees(
      ['Sum', ['Multiply', 'k', 'n'], ['Limits', 'k', 1, 10]],
      [{ n: P64 }, { n: -3 }]
    );
    agrees(
      ['Sum', ['Multiply', 'k', 'n'], ['Limits', 'k', -5, 5]],
      [{ n: P60 + 1n }]
    );
    agrees(['Sum', 'n', ['Limits', 'k', 4, 3]], [{ n: P60 }]);
  });
});

describe('IR bigint: the counts of loops and builds', () => {
  test('an empty and a reversed range', () => {
    agrees(['Sum', 'k', ['Limits', 'k', 'n', 'm']], [
      { n: 5, m: 1 },
      { n: 5, m: 4 },
      { n: P64, m: -P64 },
    ]);
    agrees(['Range', 'n', 'm'], [
      { n: 5, m: 1 },
      { n: 3, m: 3 },
    ]);
  });
  test('nested loops', () => {
    agrees(
      [
        'Sum',
        ['Sum', ['Multiply', 'i', 'j'], ['Limits', 'j', 1, 'i']],
        ['Limits', 'i', 1, 'n'],
      ],
      [{ n: 0 }, { n: 1 }, { n: 40 }]
    );
  });
  test('a loop with an exit', () => {
    agrees(['firstSquareAbove', 'n', 'm'], [
      { n: 1, m: 100 },
      { n: 1, m: 3 },
      { n: 9, m: 8 },
      { n: -P64, m: -P64 + 10n },
    ]);
    agrees(['firstAbove', 'L', 'n'], [
      { L: [1, 4, 9, 16], n: 5 },
      { L: [1, 4, 9, 16], n: 20 },
      { L: [], n: 0 },
    ]);
    agrees(['digitalRoot', 'n'], [{ n: 98765 }, { n: 3 }]);
  });
  test('a build, a filter and the reads of a list at a count', () => {
    agrees(['squares', 'L'], [{ L: [P60, -3, 0] }, { L: [] }]);
    agrees(['Filter', 'L', ['Function', ['Greater', 'x', 2], 'x']], [
      { L: [1, 5, 2, P64] },
      { L: [] },
    ]);
    agrees(['fizz', 'n'], [{ n: 0 }, { n: 1 }, { n: 100 }]);
    agrees(['total', 'L'], [{ L: [P64, P60, -1] }, { L: [] }]);
    agrees(['adjacent', 'L'], [{ L: [P60, 3, -2, 5] }, { L: [7] }, { L: [] }]);
  });
});

describe('IR bigint: a count past its bound throws as before', () => {
  test('a loop of more than 2^32 passes', () => {
    const r = compiled(['Sum', 'k', ['Limits', 'k', 1, 'n']]);
    for (const n of [2n ** 32n + 1n, P53 + 1n, P64])
      expect(() => r.run!({ n } as never)).toThrow(
        new RangeError('a loop of more than 2^32 iterations')
      );
  });
  test('a list of more than 2^32 elements', () => {
    const r = compiled(['Range', 1, 'n']);
    for (const n of [2n ** 32n, P64])
      expect(() => r.run!({ n } as never)).toThrow(
        new RangeError('a list of more than 2^32 iterations')
      );
  });
  test('a loop with an exit: 2^53 passes, decided on the exact count', () => {
    const r = compiled(['firstSquareAbove', 'n', 'm']);
    // 2^53 + 1 passes: its count is 2^53 as a double.
    expect(() => r.run!({ n: 1n, m: P53 + 1n } as never)).toThrow(
      new RangeError('a loop of more than 2^53 iterations')
    );
    // 2^53 passes, of which the exit runs 8.
    expect(r.run!({ n: 1n, m: P53 } as never)).toBe(8n);
  });
});

describe('IR bigint: the code counts with numbers', () => {
  test('a read at a count reads the number, with no index', () => {
    const r = compiled(['total', 'L']);
    const code = r.preambleOnce + r.code;
    expect(code).toMatch(/\[v\d+_i\]/);
    expect(code).not.toMatch(/Number\(v\d+\)/);
    expect(code).not.toMatch(/BigInt\(v\d+_i\)/);
  });
  test('an index read as a value is declared once', () => {
    const code = compiled(['Sum', ['Mod', 'k', 7], ['Limits', 'k', 1, 'n']])
      .code;
    expect(code).toMatch(/const v\d+ = v\d+_lo \+ BigInt\(v\d+_i\);/);
  });
  test('constant bounds of at most 1024 passes are a short loop', () => {
    // The count of a short loop is the index itself. A sum of at most 100
    // passes is written out, with no loop.
    const read = compiled([
      'Sum',
      ['Multiply', 'k', 'n'],
      ['Limits', 'k', 1, 200],
    ]).code;
    expect(read).toMatch(/for \(let (v\d+_i) = 1; \1 < 201; \1\+\+\) \{/);
    expect(read).toMatch(/const v\d+ = BigInt\(v\d+_i\);/);
    expect(read).not.toContain('_lo');
    // A body that does not read the index declares none.
    const unread = compiled(['Sum', 'n', ['Limits', 'k', 1, 200]]).code;
    expect(unread).toMatch(/for \(let (v\d+_i) = 1; \1 < 201; \1\+\+\) \{/);
    expect(unread).not.toMatch(/BigInt\(v\d+_i\)/);
  });
});
