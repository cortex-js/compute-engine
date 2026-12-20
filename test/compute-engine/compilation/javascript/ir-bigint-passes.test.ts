/**
 * The optimization passes in `mode: 'bigint'` (`compilation/ir/README.md`,
 * "The `bigint` mode"): an operation of the mode that can throw (a pole, a
 * `RangeError`) is `may-fail` there (`bigintRows()`), so that no pass
 * evaluates it before its guard, in a loop of no pass, or before another
 * failure; `fold` computes exactly.
 *
 * - For each pass, a program that it changes, and its value.
 * - The guards: each case gives the interpreter's value, also with the
 *   passes.
 * - A seeded random differential test: each program with the passes and
 *   with no pass gives the same value or the same kind of throw.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import type { CompilationResult } from '../../../../src/compute-engine/compilation/types';
import type { Expression } from '../../../../src/compute-engine/global-types';
import {
  isNumber,
  isSymbol,
} from '../../../../src/compute-engine/boxed-expression/type-guards';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics';
import {
  compileSlice,
  Decline,
} from '../../../../src/compute-engine/compilation/ir';

type Json = unknown;
type Input = bigint | (bigint | number)[];

const ce = new ComputeEngine();
for (const name of ['n', 'm', 'j']) ce.declare(name, 'integer');
ce.declare('J', 'list<integer>');
ce.declare('K', 'list<integer>');
ce.declare('sq', '(integer, integer) -> integer');
ce.assign(
  'sq',
  ce.box(['Function', ['Add', ['Multiply', 'a', 'a'], 'b'], 'a', 'b'])
);

function compiled(json: Json): CompilationResult<'javascript'> {
  return compile(ce.box(json as never), {
    profile: 'ir',
    mode: 'bigint',
    fallback: false,
  } as never) as CompilationResult<'javascript'>;
}

/** The value of `json` at `point`, compiled with the default passes or with
 *  none: a `bigint`, a boolean, a number (a pole) or the name of the class
 *  of the error thrown. */
function outcome(
  run: (inputs: Record<string, unknown>) => unknown,
  point: Record<string, Input>
): unknown {
  try {
    return run(point);
  } catch (e) {
    return `throws ${(e as Error).constructor.name}`;
  }
}

function boxed(v: Input): Expression {
  if (Array.isArray(v))
    return ce.function(
      'List',
      v.map((x) => ce.number(BigInt(x)))
    );
  return ce.number(v);
}

/** The interpreter's value: a bigint or a boolean, or `undefined` where it
 *  is not a finite integer (a pole). */
function interpret(
  json: Json,
  point: Record<string, Input>
): bigint | boolean | undefined {
  const subs = Object.fromEntries(
    Object.entries(point).map(([k, v]) => [k, boxed(v)])
  );
  const r = ce
    .box(json as never)
    .subs(subs)
    .evaluate();
  if (isSymbol(r, 'True')) return true;
  if (isSymbol(r, 'False')) return false;
  if (isNumber(r) && r.isInteger === true) return toBigint(r)!;
  return undefined;
}

/** `json` gives the interpreter's value at each point, with the passes and
 *  with none; a pole of the interpreter is a number (`NaN`, `Infinity`). */
function agrees(json: Json, points: Record<string, Input>[]) {
  const r = compiled(json);
  const plain = compileSlice(ce.box(json as never), {
    target: 'javascript',
    mode: 'bigint',
    passes: false,
  });
  for (const point of points) {
    const want = interpret(json, point);
    for (const run of [r.run!, plain.run]) {
      const got = run(point as never);
      if (want === undefined) expect(typeof got).toBe('number');
      else expect(got).toBe(want);
    }
  }
  return r.code;
}

const L5: Input = [3n, 1n, 4n, 1n, 5n];

describe('IR bigint passes: each pass', () => {
  test('fold: the last index of a loop over a literal is a constant', () => {
    const json = [
      'Sum',
      ['Multiply', ['At', ['List', 3, 1, 4, 1, 5], 'k'], 'k', 'n'],
      ['Limits', 'k', 1, 5],
    ];
    const code = agrees(json, [{ n: 2n }, { n: -(2n ** 70n) }]);
    expect(code).not.toMatch(/5n - 1n/);
    // A short loop of constant bounds, which reads the list at the count.
    expect(code).not.toMatch(/_SYS\.bat/);
  });
  test('fold is exact: a product of constants past 2^53 that a copy exposes', () => {
    const code = agrees(
      ['Sum', ['Multiply', ['sq', ['Power', 2, 40], 3], 'k'], ['Limits', 'k', 1, 'n']],
      [{ n: 3n }, { n: 0n }]
    );
    expect(code).toMatch(/1208925819614629174706179n/);
  });
  test('hoist: an arm that cannot fail is a conjunction', () => {
    const code = agrees(
      ['And', ['Greater', 'n', 0], ['Equal', ['Mod', 'n', 3], 1]],
      [{ n: 4n }, { n: -2n }, { n: 2n ** 70n + 1n }]
    );
    expect(code).toMatch(/&&/);
    // No `if` but the one of the catch of the entry.
    expect(code.match(/\bif \(/g)).toHaveLength(1);
  });
  test('invariants: an operation that cannot fail leaves the loop', () => {
    const json = [
      'Sum',
      ['Multiply', ['Mod', ['Multiply', 'n', 'n'], 7], 'k'],
      ['Limits', 'k', 1, 'm'],
    ];
    const code = agrees(json, [
      { n: 2n ** 40n + 3n, m: 10n },
      { n: 5n, m: 0n },
    ]);
    const loop = code.indexOf('for (');
    expect(loop).toBeGreaterThan(0);
    expect(code.indexOf('bfloorMod')).toBeLessThan(loop);
  });
  test('inline: a call in a loop is a copy of the function', () => {
    const code = agrees(
      ['Sum', ['sq', 'k', 'n'], ['Limits', 'k', 1, 'm']],
      [
        { n: 3n, m: 4n },
        { n: 2n ** 60n, m: 0n },
      ]
    );
    expect(code).not.toMatch(/sq\(/);
  });
  test('forward: the sum of a map builds no list', () => {
    const code = agrees(
      ['Sum', ['Map', ['Function', ['Multiply', 'k', 'k'], 'k'], ['Range', 1, 'n']]],
      [{ n: 10n }, { n: 0n }]
    );
    expect(code).not.toMatch(/new Array|\.push/);
  });
  test('filters: the sum of a filter with constant divisors builds no list', () => {
    const code = agrees(
      [
        'Sum',
        [
          'Filter',
          ['Range', 1, 'n'],
          [
            'Function',
            ['Or', ['Equal', ['Mod', 'k', 3], 0], ['Equal', ['Mod', 'k', 5], 0]],
            'k',
          ],
        ],
      ],
      [{ n: 1000n }, { n: 0n }]
    );
    expect(code).not.toMatch(/\.push/);
  });
  test('filters: All counts in place, also with a divisor that can be 0', () => {
    const json = [
      'All',
      ['Range', 'm', ['IntegerSqrt', 'n']],
      ['Function', ['NotEqual', ['Mod', 'n', 'd'], 0], 'd'],
    ];
    const code = agrees(json, [
      { n: 1000003n, m: 2n },
      { n: 1000001n, m: 2n },
    ]);
    expect(code).not.toMatch(/\.push/);
    // `Mod(n, 0)` at the first element is a pole, with the passes and with
    // none (a pole under a comparison is the number: README).
    const plain = compileSlice(ce.box(json as never), {
      target: 'javascript',
      mode: 'bigint',
      passes: false,
    });
    expect(compiled(json).run!({ n: 10n, m: 0n } as never)).toBeNaN();
    expect(plain.run({ n: 10n, m: 0n })).toBeNaN();
  });
  test('filters: Any of a predicate that cannot fail stops at the first match', () => {
    const code = agrees(
      [
        'Any',
        ['Range', 1, 'n'],
        ['Function', ['Equal', ['Mod', ['Multiply', 'k', 'k'], 7], 2], 'k'],
      ],
      [{ n: 1000n }, { n: 2n }, { n: 0n }]
    );
    expect(code).toMatch(/&& !v\d+/);
    expect(code).not.toMatch(/\.push/);
  });
  test('filters: Any of a predicate that can fail runs to the end', () => {
    // `Mod(12, 3 − d)` is a pole at d = 3, after the first match at d = 1:
    // the code with no pass builds the whole filter and throws it, and so
    // does the code with the passes, which has no early exit there.
    const json = [
      'Any',
      ['Range', 'm', 'n'],
      ['Function', ['Equal', ['Mod', 12, ['Subtract', 3, 'd']], 0], 'd'],
    ];
    const r = compiled(json);
    const plain = compileSlice(ce.box(json as never), {
      target: 'javascript',
      mode: 'bigint',
      passes: false,
    });
    expect(r.code).not.toMatch(/&& !v\d+/);
    expect(r.run!({ m: 1n, n: 5n } as never)).toBeNaN();
    expect(plain.run({ m: 1n, n: 5n })).toBeNaN();
    expect(r.run!({ m: 1n, n: 2n } as never)).toBe(true);
  });
  test('fuseLoops: two sums over one range are one loop', () => {
    const code = agrees(
      [
        'Add',
        ['Sum', ['Multiply', 'k', 'n'], ['Limits', 'k', 1, 'm']],
        ['Sum', ['Multiply', 'k', 'k'], ['Limits', 'k', 1, 'm']],
      ],
      [{ n: 3n, m: 5n }]
    );
    // One head of a counted loop.
    expect(code.match(/_lo = /g)).toHaveLength(1);
  });
  test('loopReads: L[i] in a loop over the indices of L reads the count', () => {
    const json = [
      'Block',
      ['Declare', 's', { dict: { value: 0 } }],
      [
        'Loop',
        [
          'Block',
          ['Assign', 's', ['Add', ['Multiply', 'i', ['At', 'J', 'i']], 's']],
        ],
        ['Element', 'i', ['Range', 1, ['Length', 'J'], 1]],
      ],
      's',
    ];
    const r = compiled(json);
    expect(r.code).not.toMatch(/_SYS\.bat/);
    expect(r.code).toMatch(/\[v\d+_i\]/);
    expect(r.run!({ J: L5 } as never)).toBe(46n);
    expect(r.run!({ J: [] } as never)).toBe(0n);
    expect(r.run!({ J: [2n ** 70n] } as never)).toBe(2n ** 70n);
  });
  /** A loop `for i in lo..hi` that sums `body`. */
  const loopSum = (body: Json, lo: Json, hi: Json): Json => [
    'Block',
    ['Declare', 's', "'integer'", 0],
    [
      'Loop',
      ['Block', ['Assign', 's', ['Add', 's', body]]],
      ['Element', 'i', ['Range', lo, hi, 1]],
    ],
    's',
  ];
  /** The map of `body` over `k` in `Range(lo, Length(J), 1)`. */
  const mapOver = (body: Json, lo: number): Json => [
    'Map',
    ['Function', body, 'k'],
    ['Range', lo, ['Length', 'J'], 1],
  ];
  /** `json` compiles with and with no pass, and both give `want` at `J`. */
  const both = (json: Json, J: Input, want: unknown) => {
    const plain = compileSlice(ce.box(json as never), {
      target: 'javascript',
      mode: 'bigint',
      passes: false,
    });
    const r = compiled(json);
    for (const got of [r.run!({ J } as never), plain.run({ J })])
      if (typeof want === 'number') expect(got).toBeNaN();
      else expect(got).toEqual(want);
    return r.code;
  };
  test('loopReads: a read past the end keeps bat', () => {
    // `J[i + 1]` and `J[k + 1]` at the last index of `J` are out of range:
    // the pole.
    for (const json of [
      loopSum(['At', 'J', ['Add', 'i', 1]], 1, ['Length', 'J']) as Json[],
      mapOver(['At', 'J', ['Add', 'k', 1]], 1) as Json[],
    ]) {
      expect(both(json, L5, NaN)).toMatch(/_SYS\.bat/);
      both(json, [], json[0] === 'Map' ? [] : 0n);
    }
  });
  test('loopReads: a read below the first element keeps bat', () => {
    // `J[i − 1]` from i = 1 reads the index 0: the pole.
    for (const json of [
      loopSum(['At', 'J', ['Subtract', 'i', 1]], 1, ['Length', 'J']),
      mapOver(['At', 'J', ['Subtract', 'k', 1]], 1),
    ])
      expect(both(json, L5, NaN)).toMatch(/_SYS\.bat/);
  });
  test('loopReads: a read through the index of a build', () => {
    const code = both(mapOver(['Multiply', 'k', ['At', 'J', 'k']], 1), L5, [
      3n,
      2n,
      12n,
      4n,
      25n,
    ]);
    expect(code).not.toMatch(/_SYS\.bat/);
    both(mapOver(['Multiply', 'k', ['At', 'J', 'k']], 1), [], []);
    // With no step, `Range(1, 0)` of an empty `J` is `[1, 0]`: the read is
    // not proved in range, and stays checked.
    expect(
      both(
        ['Map', ['Function', ['At', 'J', 'k'], 'k'], ['Range', 1, ['Length', 'J']]],
        [],
        NaN
      )
    ).toMatch(/_SYS\.bat/);
  });
  test('loopReads: the count of Range(a, b) of a constant a bounds the read', () => {
    // `J[k − 1]` for k in 2..length(J): the last index is length(J) − 1.
    const code = both(mapOver(['At', 'J', ['Subtract', 'k', 1]], 2), L5, [
      3n,
      1n,
      4n,
      1n,
    ]);
    expect(code).not.toMatch(/_SYS\.bat/);
    both(mapOver(['At', 'J', ['Subtract', 'k', 1]], 2), [7n], []);
    const loop = loopSum(['At', 'J', ['Subtract', 'i', 1]], 2, ['Length', 'J']);
    expect(both(loop, L5, 9n)).not.toMatch(/_SYS\.bat/);
    both(loop, [], 0n);
  });
  test('loopReads: a list that its loop writes whole keeps its reads checked', () => {
    // The proof reads the length of the list's type, which is the length
    // that the loop carries for the local, not the bound of the loop: `L`
    // loses its first element at each pass, and `L[i]` is out of range from
    // the middle of the loop, where the interpreter gives an error.
    const json = [
      'Block',
      ['Declare', 'L', "'list<integer>'", 'J'],
      ['Declare', 's', "'integer'", 0],
      [
        'Loop',
        [
          'Block',
          ['Assign', 's', ['Add', 's', ['At', 'L', 'i']]],
          ['Assign', 'L', ['Rest', 'L']],
        ],
        ['Element', 'i', ['Range', 1, ['Length', 'L'], 1]],
      ],
      's',
    ];
    expect(both(json, L5, NaN)).toMatch(/_SYS\.bat/);
    both(json, [1n, 2n], NaN);
    both(json, [], 0n);
    both(json, [2n ** 70n], 2n ** 70n);
  });
});

describe('IR bigint passes: the guards keep their place', () => {
  test('If(m != 0, n / m, 0) at m = 0', () => {
    agrees(
      ['If', ['NotEqual', 'm', 0], ['Divide', 'n', 'm'], 0],
      [
        { n: 6n, m: 0n },
        { n: 6n, m: 3n },
      ]
    );
  });
  test('And(n even, (n/2) mod 3 = 1) at an odd n', () => {
    agrees(
      [
        'And',
        ['Equal', ['Mod', 'n', 2], 0],
        ['Equal', ['Mod', ['Divide', 'n', 2], 3], 1],
      ],
      [{ n: 7n }, { n: 8n }, { n: 2n ** 61n + 1n }]
    );
  });
  test('m != 0 and Mod(n, m) = 1 at m = 0', () => {
    agrees(
      ['And', ['NotEqual', 'm', 0], ['Equal', ['Mod', 'n', 'm'], 1]],
      [
        { n: 7n, m: 0n },
        { n: 7n, m: 3n },
      ]
    );
  });
  test('a floor quotient and a Mod by a variable stay after their guard', () => {
    agrees(
      [
        'And',
        ['NotEqual', 'm', 0],
        ['Less', ['Floor', ['Divide', 'n', 'm']], 3],
      ],
      [
        { n: 7n, m: 0n },
        { n: 7n, m: 3n },
        { n: 70n, m: 3n },
      ]
    );
    const r = agrees(
      ['If', ['NotEqual', 'm', 0], ['Mod', 'n', 'm'], 0],
      [
        { n: 7n, m: 0n },
        { n: 7n, m: 3n },
      ]
    );
    expect(r).toMatch(/bfloor/);
  });
  test('a loop of no pass whose body would throw', () => {
    agrees(
      ['Sum', ['Multiply', ['Mod', 'n', 'm'], 'k'], ['Limits', 'k', 1, 'j']],
      [
        { n: 7n, m: 0n, j: 0n },
        { n: 7n, m: 3n, j: 4n },
      ]
    );
    agrees(
      ['Sum', ['Factorial', ['Negate', 'n']], ['Limits', 'k', 1, 'j']],
      [
        { n: 3n, j: 0n },
        { n: -3n, j: 2n },
      ]
    );
  });
  test('a loop with an exit before a throwing operation', () => {
    agrees(
      [
        'Block',
        ['Declare', 's', { dict: { value: 0 } }],
        [
          'Loop',
          [
            'Block',
            ['If', ['Greater', 'i', 'j'], ['Break']],
            ['Assign', 's', ['Add', 's', ['Factorial', ['Subtract', 'j', 'i']]]],
          ],
          ['Element', 'i', ['Range', 1, 10, 1]],
        ],
        's',
      ],
      [{ j: 3n }, { j: 0n }]
    );
  });
  test('two failures keep their order: the first pole is the value', () => {
    // At m = 0 the first pass divides by 0 (the pole NaN) before the
    // invariant `n!` of a negative `n` (the pole Infinity).
    const json = [
      'Sum',
      ['Add', ['Mod', 'k', 'm'], ['Factorial', 'n']],
      ['Limits', 'k', 1, 3],
    ];
    const r = compiled(json);
    const plain = compileSlice(ce.box(json as never), {
      target: 'javascript',
      mode: 'bigint',
      passes: false,
    });
    expect(r.run!({ m: 0n, n: -1n } as never)).toBeNaN();
    expect(plain.run({ m: 0n, n: -1n })).toBeNaN();
    expect(r.run!({ m: 2n, n: 3n } as never)).toBe(
      interpret(json, { m: 2n, n: 3n })
    );
  });
  test('a RangeError is still thrown where the code reaches it', () => {
    const json = [
      'Sum',
      ['Divide', ['Multiply', 'k', 'n'], 2],
      ['Limits', 'k', 1, 'm'],
    ];
    const r = compiled(json);
    expect(() => r.run!({ n: 1n, m: 1n } as never)).toThrow(RangeError);
    expect(r.run!({ n: 1n, m: 0n } as never)).toBe(0n);
    expect(r.run!({ n: 2n, m: 3n } as never)).toBe(6n);
  });
});

function mulberry32(seed: number): () => number {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

describe('IR bigint passes: random programs with and with no pass', () => {
  // The grammar has poles (`Mod` and `Divide` by any value, `Power` of any
  // exponent, `Factorial` of a negative value, a read out of range) and
  // `RangeError`s (a quotient that is not an integer, a negative power):
  // the passes must not change a value, a pole or the kind of a throw. The
  // filters, maps, `All` and `Any` over ranges, with such operators in their
  // bodies, reach the rules of `filters` and `forward` (a count in place, a
  // fusion with a reduction, the early exit of `Any`). A list local that a
  // loop writes, in place or whole, reaches the effects of its writes. Two
  // lists of two lengths reach the check of their lengths.
  test('400 programs', () => {
    const random = mulberry32(2026);
    const pick = <T>(xs: readonly T[]): T =>
      xs[Math.floor(random() * xs.length)];
    const inputs = ['n', 'm', 'j'];
    const leaf = (): Json =>
      random() < 0.6 ? pick(inputs) : pick([0, 1, 2, -3, 7, 100]);
    /** The name of the index of a region nested in that of `index`. */
    const inner = (index?: string) =>
      index === undefined ? 'k' : index === 'k' ? 'h' : 'g';
    /** A range of a few elements, of the step 1 or of no step (whose step
     *  is the sign of `b − a`). */
    const range = (): Json => {
      const [a, b] = [pick([0, 1, 'j']), pick([3, 'm', ['Length', 'J']])];
      return random() < 0.5 ? ['Range', a, b] : ['Range', a, b, 1];
    };
    /** `Filter` of a range by a predicate of its index, which uses the
     *  operators that can fail (`Mod`, `Divide`, `Factorial`, `At`). */
    const filter = (d: number, index?: string): Json => {
      const k = inner(index);
      return ['Filter', range(), ['Function', bool(d, k), k]];
    };
    const int = (d: number, index?: string): Json => {
      if (d === 0 || random() < 0.2)
        return index !== undefined && random() < 0.4 ? index : leaf();
      const a = () => int(d - 1, index);
      switch (
        pick([
          0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16,
        ] as const)
      ) {
        case 11:
          return [pick(['Sum', 'Max']), filter(d - 1, index)];
        case 12: {
          const k = inner(index);
          return ['Sum', ['Map', ['Function', int(d - 1, k), k], range()]];
        }
        case 13:
          return ['Count', filter(d - 1, index)];
        case 14: {
          const k = inner(index);
          return [
            'If',
            [pick(['All', 'Any']), range(), ['Function', bool(d - 1, k), k]],
            a(),
            a(),
          ];
        }
        case 15: {
          // A list local that a loop writes in place or whole, then read.
          const k = inner(index);
          const b = () => int(d - 1, k);
          const write = pick([
            () => ['Assign', ['At', 'L', b()], b()],
            () => ['AddTo', ['At', 'L', b()], b()],
            () => ['Assign', 'L', ['ListJoin', 'L', ['List', b()]]],
          ])();
          return [
            'Block',
            ['Declare', 'L', "'list<integer>'", 'J'],
            ['Loop', ['Block', write], ['Element', k, range()]],
            [pick(['Sum', 'Length', 'Max']), 'L'],
          ];
        }
        case 16:
          // Two lists whose lengths can differ: the check of their lengths.
          return pick([
            () => ['Dot', 'J', 'K'],
            () => [
              pick(['Sum', 'Max', 'Length']),
              [
                pick(['Add', 'Subtract', 'Multiply']),
                'J',
                ['Multiply', 'K', a()],
              ],
            ],
          ])();
        case 0:
          return ['Add', a(), a()];
        case 1:
          return ['Multiply', a(), a()];
        case 2:
          return ['Subtract', a(), a()];
        case 3:
          return ['Mod', a(), a()];
        case 4:
          return ['Divide', a(), pick([2, 3, 'm', a()])];
        case 5:
          return ['Power', a(), pick([2, 3, -1, 'j'])];
        case 6:
          return ['Factorial', ['Mod', a(), 15]];
        case 7:
          return ['If', bool(d - 1, index), a(), a()];
        case 8:
          return ['At', 'J', a()];
        case 9: {
          const k = index === undefined ? 'k' : 'h';
          return [
            'Sum',
            int(d - 1, k),
            ['Limits', k, pick([0, 1, 'j']), pick([3, 'm', ['Length', 'J']])],
          ];
        }
        default:
          return [pick(['Max', 'Min', 'GCD']), a(), a()];
      }
    };
    const bool = (d: number, index?: string): Json => {
      const r = random();
      if (d > 0 && r < 0.15) {
        const k = inner(index);
        return [pick(['All', 'Any']), range(), ['Function', bool(d - 1, k), k]];
      }
      return d > 0 && r < 0.4
        ? [pick(['And', 'Or']), bool(d - 1, index), bool(d - 1, index)]
        : [
            pick(['Less', 'Greater', 'Equal', 'NotEqual']),
            int(d, index),
            int(d, index),
          ];
    };
    const values: bigint[] = [0n, 1n, -1n, 2n, 3n, -7n, 2n ** 60n + 1n];
    const lists: Input[] = [[], [5n], [3n, -1n, 4n, 1n, 2n ** 64n]];
    const counts = {
      compiled: 0,
      regions: 0,
      locals: 0,
      lengths: 0,
      declined: 0,
      compared: 0,
    };
    const failures: string[] = [];
    const text = (x: unknown) =>
      JSON.stringify(x, (_, v) =>
        typeof v === 'bigint'
          ? `${v}n`
          : typeof v === 'number' && !Number.isFinite(v)
            ? String(v)
            : v
      );
    for (let i = 0; i < 400; i++) {
      const json = random() < 0.15 ? bool(3) : int(3);
      const expr = ce.box(json as never);
      const slice = (passes?: false) => {
        try {
          return compileSlice(expr, {
            target: 'javascript',
            mode: 'bigint',
            ...(passes === false ? { passes } : {}),
          }).run;
        } catch (e) {
          if (e instanceof Decline) return undefined;
          throw e;
        }
      };
      const [optimized, plain] = [slice(), slice(false)];
      // A pass can remove an operation that the mode declines (an arm that
      // a constant condition does not take), not add one.
      if (optimized === undefined && plain !== undefined)
        failures.push(`${text(json)}: declines with the passes only`);
      if (optimized === undefined || plain === undefined) {
        counts.declined++;
        continue;
      }
      counts.compiled++;
      if (/"(Filter|Map|All|Any|Count)"/.test(text(json))) counts.regions++;
      if (/"Declare"/.test(text(json))) counts.locals++;
      if (/"K"/.test(text(json))) counts.lengths++;
      for (let k = 0; k < 4; k++) {
        const point: Record<string, Input> = {
          ...Object.fromEntries(inputs.map((x) => [x, pick(values)])),
          J: pick(lists),
          K: pick(lists),
        };
        const [a, b] = [outcome(optimized, point), outcome(plain, point)];
        counts.compared++;
        if (!Object.is(a, b) && a !== b)
          failures.push(
            `${text(json)} at ${text(point)}: ${text(a)} with the passes, ${text(b)} with none`
          );
      }
    }
    if (process.env.CE_TEST_REPORT)
      console.log(
        `ir bigint passes random: ${counts.compiled} compiled (${counts.regions} with a filter, a map, All, Any or Count, ${counts.locals} with a list local, ${counts.lengths} with two lists), ${counts.declined} declined, ${counts.compared} compared`
      );
    expect(failures).toEqual([]);
    expect(counts.compiled).toBeGreaterThan(200);
    expect(counts.regions).toBeGreaterThan(100);
    expect(counts.locals).toBeGreaterThan(10);
    expect(counts.lengths).toBeGreaterThan(10);
  });
});

describe('IR bigint passes: text forms with and with no pass', () => {
  // A text operator that can throw (a count out of range, a numeral that is
  // not an integer, a base out of range) beside the operators of integers
  // that can: the passes keep each in its place, so each form gives the
  // same value or the same kind of throw with the passes and with none.
  const s = (x: string) => ({ str: x });
  const fn = (body: Json, k: string) => ['Function', body, k];
  test.each<[string, Json]>([
    [
      'If(n > 0, StringRepeat("ab", n), "")',
      ['If', ['Greater', 'n', 0], ['StringRepeat', s('ab'), 'n'], s('')],
    ],
    [
      'String(Mod(n, m), "/", Length(StringRepeat("x", m)))',
      [
        'String',
        ['Mod', 'n', 'm'],
        s('/'),
        ['Length', ['StringRepeat', s('x'), 'm']],
      ],
    ],
    [
      'm != 0 and String(n/m) == "2"',
      [
        'And',
        ['NotEqual', 'm', 0],
        ['Equal', ['String', ['Divide', 'n', 'm']], s('2')],
      ],
    ],
    [
      'the count of the digits 1 of IntegerString(n, 2)',
      [
        'Count',
        ['Characters', ['IntegerString', 'n', 2]],
        fn(['Equal', 'c', s('1')], 'c'),
      ],
    ],
    [
      'If(m > 1, NumberFrom(IntegerString(n, m), m), 0)',
      [
        'If',
        ['Greater', 'm', 1],
        ['NumberFrom', ['IntegerString', 'n', 'm'], 'm'],
        0,
      ],
    ],
    [
      'Sum(NumberFrom(String(k)) * Mod(n, m), k = 1..3)',
      [
        'Sum',
        ['Multiply', ['NumberFrom', ['String', 'k']], ['Mod', 'n', 'm']],
        ['Limits', 'k', 1, 3],
      ],
    ],
    [
      'Map(k -> PadStart(String(k!), m), Range(j, 3))',
      [
        'Map',
        fn(['PadStart', ['String', ['Factorial', 'k']], 'm'], 'k'),
        ['Range', 'j', 3],
      ],
    ],
  ])('%s', (_, json) => {
    const expr = ce.box(json as never);
    const optimized = compileSlice(expr, {
      target: 'javascript',
      mode: 'bigint',
    }).run;
    const plain = compileSlice(expr, {
      target: 'javascript',
      mode: 'bigint',
      passes: false,
    }).run;
    const values: bigint[] = [0n, 1n, -1n, 2n, 3n, 37n, 2n ** 60n + 1n];
    for (const n of values)
      for (const m of values)
        for (const j of [-1n, 1n]) {
          const point = { n, m, j };
          const [a, b] = [outcome(optimized, point), outcome(plain, point)];
          expect([point, a]).toEqual([point, b]);
        }
  });
});
