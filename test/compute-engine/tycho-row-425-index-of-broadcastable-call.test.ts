/**
 * Tycho ledger row 425: an index into a `broadcastable<T>` value did not
 * include the elements of `T`.
 *
 * The case of row 425 is `Repeat(0, g(x)[1])` with `x: any`, in the Tycho
 * document art/mavxszbvzk. The folds that the tests below also compile
 * (`Sum(Rest(g(x)))`, `Reduce(g(x), Add, 0)`, `Product(g(x))`) are related
 * readers of the same call, not row 425 itself.
 *
 * The case: `g(t) = [t, 2t]` and a parameter `x` declared `any`. The call
 * `g(x)` is typed `broadcastable<vector<2>>`: one vector of two numbers when
 * `x` is a number, and a list of such vectors when `x` is a list and the call
 * maps over it. The index `g(x)[1]` was typed `missing | vector<2>`, the
 * element of the list arm only. For a number `x` the value of `g(x)[1]` is a
 * number, which that type does not hold. So `Repeat(0, g(x)[1])` was an
 * `incompatible-type` error at boxing (`integer` against
 * `missing | vector<2>`), and a definition whose body holds it did not
 * register. Tycho declares a definition parameter with no derived type as
 * `any`.
 *
 * The cause: the element readers (`At`, `First`, `Last`, and the selectors
 * `Take`, `Rest`, `Most`, `Drop`, `Slice`) typed their result with the
 * elements of the collection arm only (`collectionElementType`). When `T`
 * can hold a list (`vector<2>`), a value of the `T` arm is a list, and an
 * index into it returns an element of `T`.
 *
 * The fix: a separate reader, `indexElementType` (`common/type/utils.ts`),
 * gives what an index returns: for a `broadcastable<T>` whose `T` can hold a
 * list, the join of the elements of the arm and the elements of `T` (a union
 * `T` is read arm by arm, a transparent alias is unfolded, a recursive alias
 * is cut, a nested `broadcastable` adds what an index into it returns). Only
 * the element readers use it. `collectionElementType`, which the compile
 * gates and the aggregates (`Sum`, `Max`, `Reduce`) read, is unchanged, so
 * compiled `Sum(g(x))` still maps over the collection arm. `g(x)[1]` is now
 * `missing | number | vector<2>`, which `Repeat` accepts as a count; a
 * vector count is refused at evaluation, and the compiled `Repeat` throws.
 * When `T` cannot hold a list and cannot be indexed (a number), `T` is a
 * cell and the reading is unchanged
 * (`test/common/type/list-element-tensor-cell.test.ts`, "ELEMENT TYPE").
 * A tuple or a string `T` is a cell for broadcasting too, but an index into
 * one returns its slots or characters
 * (`test/compute-engine/broadcastable-scalar-index-type.test.ts`).
 *
 * The readers of the wider types follow:
 *
 * - `PointX` and `Dot` of a union of number arms and collection arms read
 *   the collection arms: the accessor or the product of a number is an
 *   error, which no type holds.
 * - `Sum` of a list of `number | vector<2>` is a number or a list.
 * - The compiled code declines a fold (`Sum`, `Product`, `Reduce` with
 *   `Add` or `Multiply`) over elements that may be numbers or lists, with
 *   the code `unsettled-shape` (ROADMAP CE-805), and refuses the statistics
 *   (`Max`, `Mean`, `Median`).
 * - The compiled `At`, `First` and `Last` over such elements pick the
 *   absence marker from the value, as the interpreter does
 *   (`_SYS.atWithValueMarker`). The compiled value of arithmetic on an
 *   absent read is not specified (`docs/COMPILATION-MODEL.md`, "Caveats of
 *   compiled code").
 *
 * The compiled tests compile `g(x)` for three declarations of `x`. With
 * `x: any` the compiler cannot settle the shape of the argument of the call
 * (a number, or a list that the call maps over), so the compilation declines
 * with the code `unsettled-shape` and the name `x` in `unsupported`. With
 * `x: real` and `x: list<real>` the shape is settled at compile time, and
 * the compiled value equals the interpreted value at a number, a list and an
 * empty list. The static-type tests keep `x: any`: the type of an index into
 * `broadcastable<T>` is a property of the type system, not of compiled code.
 *
 * Each test reads the static type BEFORE `x` or `p` is assigned: an
 * assigned value narrows the type, and the check would then prove nothing.
 *
 * Since ROADMAP CE-25 (user decision 2026-10-22), the signature of `g` says
 * only what its body proves: `(unknown) -> list<unknown>`, not
 * `(unknown) -> vector<2>`, since a parameter with no annotation can
 * receive any value (`g("a")` is `["a", 2 "a"]`). So `g(x)` is a
 * `broadcastable<list<unknown>>`, an index into it is `list<unknown> | unknown`,
 * and the readers below give the types of the elements of a
 * `list<unknown>`. The checks that the type holds the value are unchanged.
 * Two consequences followed, both fixed since: compiled code that could not
 * tell the lane of an element of unknown type declined (ROADMAP CE-377,
 * landed 2026-10-23: the compiler reads an untyped free input as a number,
 * as the emitted code does), and the compiled `NaN` for an absent element
 * where the interpreter gives `Missing` (ROADMAP CE-368, landed
 * 2026-10-23) was reachable from more expressions.
 *
 * Since ROADMAP CE-32 (user decision 2026-10-25), a product written by
 * juxtaposition narrows its valueless symbols as `Multiply` does: the `2t`
 * of `t ↦ [t, 2t]` makes `t` a number, as `2\cdot t` does, and `g` is
 * `(unknown) -> vector<2>` (`g("a")` is now an `incompatible-type` error in
 * its second element). The types below are the ones that the box route gives
 * for `['Multiply', 2, 't']`: `g(x)` is a `list<list<any> | number>`, and an
 * index into it is `list<any> | number`. Each type still holds the values
 * the tests read.
 *
 * The type of an accessor does not name the absence marker of a read out of
 * range (`docs/ERROR-MODEL.md`, "`Missing` is a result only": the marker is
 * implicit in a result type), and a declared type cannot name `missing`.
 */

import { ComputeEngine } from '../../src/compute-engine';
import type { Expression } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';

function rowEngine(xType = 'any'): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('g', 'function');
  ce.assign('g', ce.parse('t \\mapsto [t, 2t]'));
  ce.declare('x', { type: xType });
  return ce;
}

/** The static type of `expr`, read now, and for each value of `symbol`:
 * the value of `expr`, and whether the static type holds it. */
function staticTypeAndValues(
  ce: ComputeEngine,
  expr: Expression,
  symbol: string,
  values: unknown[]
): { type: string; values: [string, boolean][] } {
  const type = expr.type;
  const typeString = type.toString();
  const results: [string, boolean][] = [];
  for (const value of values) {
    ce.assign(symbol, ce.box(value as any));
    const result = expr.evaluate();
    results.push([result.toString(), result.type.matches(type)]);
  }
  return { type: typeString, values: results };
}

/** The compiled value as the interpreter spells it. */
function spell(v: unknown): string {
  if (v === undefined || v === null) return 'Missing';
  if (typeof v === 'number' && Number.isNaN(v)) return 'NaN';
  return JSON.stringify(v);
}

/** The compiled function `(symbol) ↦ expr`, whose parameter has the type
 * that `ce` declares for `symbol`, called with one value.
 *
 * A free input declared `any` is refused, and so is a parameter of the root
 * function declared `any` that a call of a user function reads: the shape of
 * the argument is not settled. So `expr` is compiled as the body of a
 * function whose parameter has the type that `ce` declares for `symbol`,
 * and that type has a settled shape in the tests that read the compiled
 * value. */
function compileRoot(
  ce: ComputeEngine,
  expr: Expression,
  symbol: string
): (value: unknown) => unknown {
  const fn = ce.box([
    'Function',
    expr.json,
    ['Typed', symbol, { str: ce.box(symbol).type.toString() }],
  ] as never);
  const run = compile(fn, { to: 'javascript', fallback: false } as never)
    .run as unknown as (value: unknown) => unknown;
  return (value) => run(value);
}

/** Expect the compilation of `(symbol) ↦ expr` to decline because the type
 * of `symbol` (`any`) does not settle a shape: the code is
 * `unsettled-shape` and `unsupported` names the typed parameter. */
function expectUnsettledDecline(
  ce: ComputeEngine,
  expr: Expression,
  symbol = 'x'
): void {
  const fn = ce.box([
    'Function',
    expr.json,
    ['Typed', symbol, { str: ce.box(symbol).type.toString() }],
  ] as never);
  const r = compile(fn, { to: 'javascript' } as never);
  expect(r.success).toBe(false);
  expect(r.diagnostic?.code).toBe('unsettled-shape');
  expect(r.unsupported).toContain(symbol);
}

/** Expect the compilation of `expr` to decline with `unsettled-shape`: the
 * static type does not settle the shape of the elements of a fold (ROADMAP
 * CE-805). */
function expectFoldDecline(ce: ComputeEngine, json: unknown): void {
  const r = compile(ce.box(json as any), { to: 'javascript' } as never);
  expect(r.success).toBe(false);
  expect(r.diagnostic?.code).toBe('unsettled-shape');
}

/** For each value of `x` (a JavaScript value and its MathJSON spelling):
 * the interpreted value, and the compiled value spelled the same way, or
 * `throws` when the compiled code throws. `declined` when the expression
 * does not compile. */
function compiledAndInterpreted(
  ce: ComputeEngine,
  expr: Expression,
  values: ReadonlyArray<readonly [unknown, unknown]>,
  numeric = false
): [string, string][] | 'declined' {
  let run: ((value: unknown) => unknown) | undefined;
  try {
    run = compileRoot(ce, expr, 'x');
  } catch {
    return 'declined';
  }
  return values.map(([js, json]) => {
    ce.assign('x', ce.box(json as any));
    const interpreted = (numeric ? expr.N() : expr.evaluate())
      .toString()
      .replace(/"/g, '');
    let compiled: string;
    try {
      compiled = spell(run!(js));
    } catch {
      compiled = 'throws';
    }
    return [interpreted, compiled];
  });
}

const NUMBER_X = 3;
const LIST_X = ['List', 1, 2, 3];
const X_VALUES = [
  [NUMBER_X, NUMBER_X],
  [[1, 2, 3], LIST_X],
  [[], ['List']],
] as const;

describe('Tycho row 425: the instrument', () => {
  test('with x: any, an index into g(x) holds the scalar case', () => {
    const ce = rowEngine();
    // `g` binds its argument whole: a call with an argument of type `any`
    // at its untyped parameter is typed `any`.
    expect(ce.parse('g(x)').type.toString()).toBe('any');
    expect(ce.parse('g(x)[1]').type.toString()).toBe('any');
  });

  test('with x: any, Repeat(0, g(x)[1]) boxes', () => {
    const ce = rowEngine();
    const expr = ce.parse('\\operatorname{repeat}(0, g(x)[1])');
    expect(expr.isValid).toBe(true);
    expect(expr.type.toString()).toBe('list<integer>');
  });

  test.each(['any', 'real', 'unknown'])(
    'with x: %s, the controls box',
    (xType) => {
      const ce = rowEngine(xType);
      expect(ce.parse('\\operatorname{repeat}(0, g(x)[1])').isValid).toBe(true);
      expect(ce.parse('\\operatorname{repeat}(0, x)').isValid).toBe(true);
    }
  );

  test('with x: real the index is a real; with x: unknown it is a number', () => {
    expect(rowEngine('real').parse('g(x)[1]').type.toString()).toBe('real');
    // `x` has no type yet, but the `2t` in the body of `g` makes `t` a
    // number (ROADMAP CE-32), so the first element of `g(x)` is a number,
    // as with `t ↦ [t, 2\cdot t]`.
    expect(rowEngine('unknown').parse('g(x)[1]').type.toString()).toBe(
      'number'
    );
  });
});

describe('Tycho row 425: the type of a reader of g(x) holds the value', () => {
  // `g` binds its argument whole: `g(x)` with `x: any` is typed `any`, and
  // `g([1, 2, 3])` is `[[1, 2, 3], [2, 4, 6]]`.
  const INDEX = 'any';
  const LIST = 'list<any> | string';
  const readers: [string, unknown, string, string, string][] = [
    // name, expression, static type, value for x = 3, value for x = [1, 2, 3]
    ['At', ['At', ['g', 'x'], 1], INDEX, '3', '[1,2,3]'],
    ['At from the end', ['At', ['g', 'x'], -1], INDEX, '6', '[2,4,6]'],
    ['First', ['First', ['g', 'x']], INDEX, '3', '[1,2,3]'],
    ['Last', ['Last', ['g', 'x']], INDEX, '6', '[2,4,6]'],
    ['Take', ['Take', ['g', 'x'], 1], LIST, '[3]', '[[1,2,3]]'],
    ['Rest', ['Rest', ['g', 'x']], LIST, '[6]', '[[2,4,6]]'],
    ['Most', ['Most', ['g', 'x']], LIST, '[3]', '[[1,2,3]]'],
    ['Drop', ['Drop', ['g', 'x'], 1], LIST, '[6]', '[[2,4,6]]'],
    [
      'Reverse',
      ['Reverse', ['g', 'x']],
      'list | string',
      '[6,3]',
      '[[2,4,6],[1,2,3]]',
    ],
  ];

  test('Sum of Rest is a number or a list', () => {
    // Only for a list `x`: for `x = 3` the interpreter leaves
    // `Sum(Rest(g(x)))` unevaluated (as on the commit before this change).
    // The elements of `Rest(g(x))` are numbers or lists of any content, and
    // a sum of such elements is a number or a list (ROADMAP CE-361). The
    // box route gives this type for `t ↦ [t, 2\cdot t]` (ROADMAP CE-32).
    const ce = rowEngine();
    expect(
      staticTypeAndValues(ce, ce.box(['Sum', ['Rest', ['g', 'x']]]), 'x', [
        LIST_X,
      ])
    ).toEqual({ type: 'list<any> | number', values: [['[5,10]', true]] });
  });

  test.each(readers)('%s', (_name, json, type, ofNumber, ofList) => {
    const ce = rowEngine();
    expect(
      staticTypeAndValues(ce, ce.box(json as any), 'x', [NUMBER_X, LIST_X])
    ).toEqual({
      type,
      values: [
        [ofNumber, true],
        [ofList, true],
      ],
    });
  });

  test.each([
    ['PointX(g(x)[1])', ['PointX', ['At', ['g', 'x'], 1]]],
    ['PointX(First(g(x)))', ['PointX', ['First', ['g', 'x']]]],
  ])('%s', (_name, json) => {
    const ce = rowEngine();
    const expr = ce.box(json as any);
    const { type, values } = staticTypeAndValues(ce, expr, 'x', [LIST_X]);
    // The operand is `list<any> | number`: the accessor reads the
    // first slot of the list arm, which is of any type (ROADMAP CE-32; the
    // box route gives the same type for `t ↦ [t, 2\cdot t]`).
    expect(type).toBe('any');
    expect(values).toEqual([['1', true]]);
    // The accessor of a number is an error, which no type holds.
    ce.assign('x', NUMBER_X);
    expect(expr.evaluate().toString()).toMatch(/incompatible-type/);
  });

  test('Dot(g(x)[1], [1, 1]) holds its value', () => {
    const ce = rowEngine();
    const expr = ce.box(['Dot', ['At', ['g', 'x'], 1], ['List', 1, 1]]);
    // `Dot` claims a number only for two operands that are provably rank-1
    // numeric; an operand of unknown type gets the wide `value` of its
    // signature. `g([1, 2])[1]` is `[1, 2]`.
    expect(staticTypeAndValues(ce, expr, 'x', [['List', 1, 2]])).toEqual({
      type: 'value',
      values: [['3', true]],
    });
  });

  test('Repeat with a number x evaluates; with a list x it is refused', () => {
    const ce = rowEngine();
    const expr = ce.parse('\\operatorname{repeat}(0, g(x)[1])');
    expect(staticTypeAndValues(ce, expr, 'x', [NUMBER_X])).toEqual({
      type: 'list<integer>',
      values: [['[0,0,0]', true]],
    });
    ce.assign('x', ce.box(LIST_X as any));
    expect(expr.evaluate().toString()).toMatch(/incompatible-type/);
  });
});

describe('Tycho row 425: a restricted list, a union T', () => {
  // `h(t) = If(t > 0, [t, 2t])`: `h(x)` is `R | list<R | list<any>>` with
  // `R = missing | vector<2>` (ROADMAP CE-371, user decision 2026-10-25: a
  // list `x` of any depth is mapped at its leaves, so the value can be a
  // list of matrices). The `missing` arm cannot hold a list and adds
  // nothing; the `vector<2>` arm adds `number`, and the list arm adds
  // `list<any>`.
  function whenEngine(): ComputeEngine {
    const ce = rowEngine();
    ce.declare('h', 'function');
    ce.assign(
      'h',
      ce.box([
        'Function',
        ['If', ['Greater', 't', 0], ['List', 't', ['Multiply', 2, 't']]],
        't',
      ])
    );
    return ce;
  }

  test('the index into h(x) holds a number', () => {
    const ce = whenEngine();
    // `h` binds its argument whole: `h(x)` with `x: any` is typed `any`. A
    // list `x` makes the condition of `If` a list, which `If` refuses.
    expect(ce.box(['h', 'x']).type.toString()).toBe('any');
    const { type, values } = staticTypeAndValues(
      ce,
      ce.box(['At', ['h', 'x'], 1]),
      'x',
      [NUMBER_X, LIST_X, ['List', ['List', 1, 2], ['List', 3]]]
    );
    expect(type).toBe('any');
    expect(values[0]).toEqual(['3', true]);
    for (const [value, holds] of values.slice(1)) {
      expect(value).toMatch(/incompatible-type/);
      expect(holds).toBe(true);
    }
  });

  test('Repeat(0, h(x)[1]) boxes', () => {
    const ce = whenEngine();
    const expr = ce.box(['Repeat', 0, ['At', ['h', 'x'], 1]]);
    expect(expr.isValid).toBe(true);
    expect(expr.type.toString()).toBe('list<integer>');
  });
});

describe('Tycho row 425: a declared broadcastable<T>', () => {
  const VECTOR = [
    ['List', 1, 2],
    ['List', ['List', 1, 2], ['List', 3, 4]],
  ];
  const cases: [string, unknown[], string, string][] = [
    // declared type, values, type of `At(p, 1)`, type of `Take(p, 1)`
    [
      'broadcastable<vector<2>>',
      VECTOR,
      'number | vector<2>',
      'list<number | vector<2>>',
    ],
    [
      'broadcastable<list<integer>>',
      [
        ['List', 1, 2],
        ['List', ['List', 1, 2], ['List', 3, 4, 5]],
      ],
      'integer | list<integer>',
      'list<integer | list<integer>>',
    ],
    [
      'broadcastable<list<integer> | boolean>',
      [
        ['List', 1, 2],
        ['List', ['List', 1, 2], ['List', 3]],
      ],
      'boolean | integer | list<integer>',
      'list<boolean | integer | list<integer>>',
    ],
    [
      // A transparent alias of `vector<2>`, declared below.
      'broadcastable<v2>',
      VECTOR,
      'number | v2',
      'list<number | v2>',
    ],
    [
      'broadcastable<broadcastable<vector<2>>>',
      [...VECTOR, ['List', ['List', ['List', 1, 2], ['List', 3, 4]]]],
      'broadcastable<vector<2>> | number',
      'list<broadcastable<vector<2>> | number>',
    ],
    [
      // An `unknown` element of the `T` arm does not absorb the list arm.
      'broadcastable<list<unknown>>',
      [
        ['List', 1, 2],
        ['List', ['List', 1], ['List', 2]],
      ],
      'list<unknown> | unknown',
      'list<list<unknown> | unknown>',
    ],
  ];

  test.each(cases)('%s', (type, values, atType, takeType) => {
    const ce = new ComputeEngine();
    ce.declareType('v2', 'vector<2>', { alias: true });
    ce.declare('p', type);
    const readers: [unknown, string][] = [
      [['At', 'p', 1], atType],
      [['First', 'p'], atType],
      [['Last', 'p'], atType],
      [['Take', 'p', 1], takeType],
      [['Rest', 'p'], takeType],
      [['Most', 'p'], takeType],
      [['Drop', 'p', 1], takeType],
    ];
    const boxed = readers.map(([json]) => ce.box(json as any));
    const types = boxed.map((expr) => expr.type);
    expect(types.map((t) => t.toString())).toEqual(readers.map(([, t]) => t));
    for (const value of values) {
      ce.assign('p', ce.box(value as any));
      for (const [i, expr] of boxed.entries()) {
        const result = expr.evaluate();
        expect([
          JSON.stringify(value),
          expr.toString(),
          result.toString(),
          result.type.matches(types[i]),
        ]).toEqual([
          JSON.stringify(value),
          expr.toString(),
          result.toString(),
          true,
        ]);
      }
    }
  });

  test('a recursive alias is cut', () => {
    const ce = new ComputeEngine();
    ce.declareType('R', 'broadcastable<R>', { alias: true });
    ce.declare('r', 'R');
    expect(() => ce.box(['At', 'r', 1]).type.toString()).not.toThrow();
    expect(() => ce.box(['Take', 'r', 1]).type.toString()).not.toThrow();
  });

  test('a T that cannot hold a list is a cell: the arm only', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'broadcastable<number>');
    expect(ce.box(['At', 'p', 1]).type.toString()).toBe('number | tensor');
  });
});

describe('Tycho row 425: compiled and interpreted values agree', () => {
  // With `x: any` the shape of the argument of `g(x)` is not settled, and
  // each expression declines. With `x` declared `real` or `list<real>`, each
  // expression either does not compile, or compiles to the value the
  // interpreter gives (or throws where the interpreter answers an error),
  // at x = 3, x = [1, 2, 3] and x = []. `Sum(g(x))` and `Product(g(x))`
  // compile since they are typed `number | vector<2>` (ROADMAP CE-361,
  // `test/compute-engine/sum-unknown-element-type.test.ts`).
  // An absent element (an index past the end, or into an empty list) makes
  // `g(x)[5] + 1` and `Sin(g(x)[5])` absent in the interpreter. The compiled
  // value of arithmetic on an absent element is not specified
  // (`docs/COMPILATION-MODEL.md`, "Caveats of compiled code", the bullet
  // "Everything computed from an absent value, except at a discharge"; R4
  // of `docs/plans/2026-11-01-absent-value-contract.md`), so a run whose
  // interpreted value of such arithmetic is `Missing` is not compared
  // (`ARITHMETIC_ON_A_READ`).
  const cases: [string, unknown, 'compiles' | 'declined'][] = [
    ['Sum(g(x))', ['Sum', ['g', 'x']], 'compiles'],
    ['Reduce(g(x), Add, 0)', ['Reduce', ['g', 'x'], 'Add', 0], 'compiles'],
    ['Max(g(x))', ['Max', ['g', 'x']], 'declined'],
    ['Min(g(x))', ['Min', ['g', 'x']], 'declined'],
    ['Product(g(x))', ['Product', ['g', 'x']], 'compiles'],
    ['Mean(g(x))', ['Mean', ['g', 'x']], 'declined'],
    ['Median(g(x))', ['Median', ['g', 'x']], 'declined'],
    ['Sum(Take(g(x), 1))', ['Sum', ['Take', ['g', 'x'], 1]], 'compiles'],
    ['Max(Rest(g(x)))', ['Max', ['Rest', ['g', 'x']]], 'declined'],
    ['Mean(Rest(g(x)))', ['Mean', ['Rest', ['g', 'x']]], 'declined'],
    ['g(x)[5] + 1', ['Add', ['At', ['g', 'x'], 5], 1], 'compiles'],
    ['Sin(g(x)[5])', ['Sin', ['At', ['g', 'x'], 5]], 'compiles'],
    ['g(x)[5]', ['At', ['g', 'x'], 5], 'compiles'],
    ['g(x)[1] + 1', ['Add', ['At', ['g', 'x'], 1], 1], 'compiles'],
    ['First(g(x))', ['First', ['g', 'x']], 'compiles'],
    ['Last(g(x))', ['Last', ['g', 'x']], 'compiles'],
  ];

  const ARITHMETIC_ON_A_READ = new Set([
    'g(x)[5] + 1',
    'Sin(g(x)[5])',
    'g(x)[1] + 1',
  ]);

  function expectAgreement(
    result: [string, string][] | 'declined',
    _expected: 'compiles',
    name = ''
  ): void {
    expect(result).not.toBe('declined');
    for (const [interpreted, compiled] of result as [string, string][]) {
      if (ARITHMETIC_ON_A_READ.has(name) && interpreted === 'Missing')
        continue;
      expect(compiled).toBe(interpreted);
    }
  }

  test.each(cases)('x: any declines: %s', (_name, json, expected) => {
    const ce = rowEngine();
    if (expected === 'declined') {
      // With `x: any`, the elements of `g(x)` may be numbers or rows, and
      // the statistics decline.
      expect(compiledAndInterpreted(ce, ce.box(json as any), X_VALUES)).toBe(
        'declined'
      );
      return;
    }
    const expr = ce.box(json as any);
    expectUnsettledDecline(ce, expr);
  });

  // For a number `x`, the statistics compile: the elements of `g(x)` are
  // numbers. `g(x)[5]` is proved to find nothing there, so `Sin(g(x)[5])`
  // is an invalid expression (the sine of `NaN` has no type), and its
  // compilation declines. The compiled float is compared with `.N()`: the
  // interpreter keeps `Mean` exact (`9/2`).
  // The cases that the pipeline declines are left out.
  const declinedForReal = new Set([
    'Mean(g(x))',
    'Median(g(x))',
    'Sum(Take(g(x), 1))',
    'Max(Rest(g(x)))',
    'Mean(Rest(g(x)))',
    'First(g(x))',
    'Last(g(x))',
  ]);
  describe('x: real', () => {
    test.each(cases.filter(([name]) => !declinedForReal.has(name)))('%s', (name, json, expected) => {
      const ce = rowEngine('real');
      const result = compiledAndInterpreted(
        ce,
        ce.box(json as any),
        X_VALUES.slice(0, 1),
        true
      );
      if (name === 'Sin(g(x)[5])') {
        expect(ce.box(json as any).isValid).toBe(false);
        expect(result).toBe('declined');
        return;
      }
      expectAgreement(result, expected === 'declined' ? 'compiles' : expected);
    });
  });

  // For a list `x`, `g(x)` is a list of rows of numbers. The statistics
  // other than `Max` and `Min` read each row as a number, and they decline.
  describe('x: list<real>', () => {
    test.each(
      cases.filter(([name]) =>
        ['Mean(g(x))', 'Median(g(x))', 'Mean(Rest(g(x)))'].includes(name)
      )
    )('%s', (_name, json) => {
      const ce = rowEngine('list<real>');
      const result = compiledAndInterpreted(
        ce,
        ce.box(json as any),
        X_VALUES.slice(1)
      );
      expect(result).toBe('declined');
    });
  });

  test.each([
    ['Sum(Rest(g(x)))', ['Sum', ['Rest', ['g', 'x']]]],
    ['Reduce(Rest(g(x)), Add, 0)', ['Reduce', ['Rest', ['g', 'x']], 'Add', 0]],
    ['Product(Rest(g(x)))', ['Product', ['Rest', ['g', 'x']]]],
  ])('x: any declines: %s', (_name, json) => {
    const any = rowEngine();
    expectUnsettledDecline(any, any.box(json as any));
  });

  test('Repeat(0, g(x)[1]) throws where the interpreter answers an error', () => {
    const json = ['Repeat', 0, ['At', ['g', 'x'], 1]];
    expectUnsettledDecline(rowEngine(), rowEngine().box(json as any));
    const scalar = rowEngine('real');
    const number = compiledAndInterpreted(
      scalar,
      scalar.box(json as any),
      X_VALUES.slice(0, 1)
    ) as [string, string][];
    expect(number[0]).toEqual(['[0,0,0]', '[0,0,0]']);
    // For a list `x`, `g(x)[1]` is a vector: the count is of type
    // `missing | vector<2>`, the expression is invalid at boxing, and its
    // compilation declines.
    const ce = rowEngine('list<real>');
    expect(ce.box(json as any).isValid).toBe(false);
    expect(
      compiledAndInterpreted(ce, ce.box(json as any), X_VALUES.slice(1))
    ).toBe('declined');
  });
});

/** For each value of `symbol` (a JavaScript value and its MathJSON
 * spelling): the interpreted value and the compiled value, spelled the same
 * way, `throws` when the compiled code throws; `declined` when `expr` does
 * not compile. */
function compiledVsInterpreted(
  ce: ComputeEngine,
  expr: Expression,
  symbol: string,
  values: ReadonlyArray<readonly [unknown, unknown]>
): [string, string][] | 'declined' {
  let run: ((value: unknown) => unknown) | undefined;
  try {
    run = compileRoot(ce, expr, symbol);
  } catch {
    return 'declined';
  }
  return values.map(([js, json]) => {
    ce.assign(symbol, ce.box(json as any));
    const interpreted = expr.evaluate().toString().replace(/"/g, '');
    let compiled: string;
    try {
      compiled = spell(run!(js));
    } catch {
      compiled = 'throws';
    }
    return [interpreted, compiled];
  });
}

/** Whether two values spelled as JSON (numbers or nested lists of numbers)
 * are equal within 1e-9. */
function approximatelyEqual(a: string, b: string): boolean {
  let x: unknown, y: unknown;
  try {
    x = JSON.parse(a);
    y = JSON.parse(b);
  } catch {
    return a === b;
  }
  const same = (u: unknown, v: unknown): boolean => {
    if (typeof u === 'number' && typeof v === 'number')
      return Math.abs(u - v) <= 1e-9;
    if (Array.isArray(u) && Array.isArray(v))
      return u.length === v.length && u.every((e, i) => same(e, v[i]));
    return false;
  };
  return same(x, y);
}

describe('Tycho row 425: a broadcastable whose cells are matrices', () => {
  // `m(t) = [[t, 2t], [3t, 4t]]`: `m(x)[1]` is a row (`vector<2>`) when `x`
  // is a number and a matrix when `x` is a list. Arithmetic on it maps over
  // each arm; it was typed `number`, and the compiled code read the absent
  // value as a number.
  function matrixEngine(xType = 'any'): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('m', 'function');
    ce.assign('m', ce.parse('t \\mapsto [[t, 2t], [3t, 4t]]'));
    ce.declare('x', xType);
    return ce;
  }
  const VALUES = [
    [3, 3],
    [
      [1, 2],
      ['List', 1, 2],
    ],
    [[], ['List']],
  ] as const;

  // The signature of `m` is `(unknown) -> matrix<2x2>`: the `2t` in its
  // body makes `t` a number (ROADMAP CE-32). An element of `m(x)` is a
  // `list<any>`, the type that the box route gives for
  // `t ↦ [[t, 2\cdot t], [3\cdot t, 4\cdot t]]`. A numeric function over its
  // cells of unknown type gives a number or a list for each. The list arm
  // is spelled `list<any>`, not `tensor`: a cell of unknown type can be a
  // list whose rows differ in length (`[[1], [2, 3]]`), which is not a
  // tensor (user decision 2026-10-25).
  test.each([
    // `m` binds its argument whole: with `x: any`, these are typed `any`.
    ['m(x)[1]', '\\operatorname{At}(m(x), 1)', 'any'],
    ['sqrt(m(x)[1])', '\\sqrt{m(x)[1]}', 'any'],
    ['2 m(x)[1]', '2 m(x)[1]', 'any'],
    ['sin(m(x)[1])', '\\sin(m(x)[1])', 'any'],
    ['floor(m(x)[1])', '\\lfloor m(x)[1] \\rfloor', 'any'],
  ])('%s', (name, latex, type) => {
    const ce = matrixEngine();
    const expr = ce.parse(latex);
    expect(expr.type.toString()).toBe(type);
    // `x: any` does not settle the shape of the argument of `m(x)`.
    expectUnsettledDecline(ce, expr);
    // The type holds the value. At `x = []` the value is `Missing`, which
    // the type does not name: the absence marker is implicit in a result
    // type (`docs/ERROR-MODEL.md`, "`Missing` is a result only").
    for (const [, json] of VALUES) {
      ce.assign('x', ce.box(json as any));
      const value = expr.evaluate();
      if (value.json === 'Missing') continue;
      expect(value.type.matches(ce.type(type))).toBe(true);
    }
  });

  test('the sum of Rest(m(x)) is a row or a matrix', () => {
    const ce = matrixEngine();
    const expr = ce.parse('\\sum \\operatorname{Rest}(m(x))');
    // The elements of `Rest(m(x))` are of unknown type: their sum is a
    // number (the sum of no elements is 0) or a list, spelled `list<any>`:
    // an element can be a list whose rows differ in length, which is not a
    // `tensor`.
    expect(expr.type.toString()).toBe('list<any> | number');
    expectUnsettledDecline(ce, expr);
  });

  test('a declared union of a matrix and a vector maps over each arm', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'matrix<2x2> | vector<2>');
    expect(ce.box(['Sqrt', 'p']).type.toString()).toBe('tensor');
    expect(ce.box(['Multiply', 2, 'p']).type.toString()).toBe('tensor');
  });
});

describe('Tycho row 425: folds over elements of a union type', () => {
  // The elements of `Rest(p)` are `matrix<integer> | vector<integer>`: the
  // callback check of `Reduce` and `Fold` admits `Multiply` for each arm.
  test.each([
    ['Product(Rest(p))', ['Product', ['Rest', 'p']], '[3,4]'],
    ['Product(Take(p, 2))', ['Product', ['Take', 'p', 2]], '[3,8]'],
    [
      'Reduce(Drop(p, 1), Multiply)',
      ['Reduce', ['Drop', 'p', 1], 'Multiply'],
      '[3,4]',
    ],
    [
      'Fold(Multiply, 1, Rest(p))',
      ['Fold', 'Multiply', 1, ['Rest', 'p']],
      '[3,4]',
    ],
  ])('%s over broadcastable<matrix<integer>>', (_name, json, value) => {
    const ce = new ComputeEngine();
    ce.declare('p', 'broadcastable<matrix<integer>>');
    const expr = ce.box(json as any);
    expect(expr.isValid).toBe(true);
    ce.assign('p', ce.box(['List', ['List', 1, 2], ['List', 3, 4]]));
    expect(expr.evaluate().toString()).toBe(value);
  });

  test('a selector over a broadcastable that may be a string keeps the string arm', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'broadcastable<any>');
    expect(ce.box(['Take', 'p', 1]).type.toString()).toBe('list<any> | string');
    ce.declare('q', 'broadcastable<string | list<string>>');
    expect(ce.box(['Product', ['Rest', 'q']]).isValid).toBe(true);
  });
});

describe('Tycho row 425: the statistics of a list of rows of numbers', () => {
  // A `list<vector<2>>` is a matrix of a run-time number of rows: `Max` and
  // `Min` read each of its elements, as the interpreter does (the plan
  // `docs/plans/2026-11-25-matrix-of-run-time-size.md`, step 5); `Mean` and
  // `Median` of it are errors of the static type and decline.
  test('Max and Min over list<vector<2>> are the interpreter\'s', () => {
    for (const op of ['Max', 'Min']) {
      const ce = new ComputeEngine();
      ce.declare('p', 'list<vector<2>>');
      const rows = compiledVsInterpreted(ce, ce.box([op, 'p']), 'p', [
        [[[1, 2], [3, 4]], ['List', ['List', 1, 2], ['List', 3, 4]]],
        [[[-5, 2.5]], ['List', ['List', -5, 2.5]]],
      ]);
      expect(rows).not.toBe('declined');
      for (const [interpreted, compiled] of rows as [string, string][])
        expect([op, compiled]).toEqual([op, interpreted]);
    }
    for (const op of ['Mean', 'Median']) {
      const ce = new ComputeEngine();
      ce.declare('p', 'list<vector<2>>');
      expect([
        op,
        compiledVsInterpreted(ce, ce.box([op, 'p']), 'p', []),
      ]).toEqual([op, 'declined']);
    }
  });
});

describe('Tycho row 425: the compiled marker of a mixed element type', () => {
  // A `list<unknown>` is refused as a bare `list` and a `list<any>` are: the
  // three spellings denote one set of values. Its compiled `Max` read each
  // row of `[[1, 2], [3, 4]]` as a number and gave `NaN` (the interpreter
  // gives 4).
  test.each([
    'list<number | vector<2>>',
    'broadcastable<vector<2>>',
    'list<unknown>',
  ])('the statistics decline over %s', (type) => {
    // The interpreter answers 4 for `Max`, 1 for `Min` and an error for
    // `Mean` and `Median`; the compiled code read each row as a number.
    for (const op of ['Max', 'Min', 'Mean', 'Median']) {
      const ce = new ComputeEngine();
      ce.declare('p', type);
      expect([
        op,
        compiledVsInterpreted(ce, ce.box([op, 'p']), 'p', []),
      ]).toEqual([op, 'declined']);
    }
  });

  test('a statistic over the rest of a broadcastable of tensors declines', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'broadcastable<tensor<number>>');
    expect(
      compiledVsInterpreted(ce, ce.box(['Mean', ['Rest', 'p']]), 'p', [])
    ).toBe('declined');
  });

  test('a chained index into g(x) is of any type, and arithmetic on it too', () => {
    const ce = rowEngine();
    // `g(x)[1]` is `list<any> | missing | number`; an index into it reads
    // the list arm, whose elements are of any type, and `Add` keeps that
    // type. The box route gives the same types for `t ↦ [t, 2\cdot t]`
    // (ROADMAP CE-32).
    expect(ce.parse('g(x)[1][2]').type.toString()).toBe('any');
    expect(ce.parse('g(x)[1][2] + 1').type.toString()).toBe('any');
  });

  // The interpreter answers an error for a `NaN` count; a compiled value at
  // `NaN` is not specified (`docs/COMPILATION-MODEL.md`, "Caveats of
  // compiled code").
  test('Repeat with a count of type number agrees with the interpreter', () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'number');
    const result = compiledVsInterpreted(ce, ce.box(['Repeat', 0, 'n']), 'n', [
      [NaN, 'NaN'],
      [3, 3],
    ]) as [string, string][];
    expect(result[0][0]).toMatch(/unexpected-argument/);
    expect(result[1]).toEqual(['[0,0,0]', '[0,0,0]']);
  });
});

describe('Tycho row 425: operands that are unions or may be absent', () => {
  const L = (...a: unknown[]) => ['List', ...a];

  /** Each compiled value is the interpreted value, or the compiled code
   * throws where the interpreter answers an error, or it declines. */
  function expectParity(result: [string, string][] | 'declined'): void {
    if (result === 'declined') return;
    for (const [interpreted, compiled] of result) {
      if (compiled === 'throws') {
        expect(interpreted).toMatch(/Error|incompatible|unexpected/);
        continue;
      }
      expect([
        interpreted,
        compiled === interpreted || approximatelyEqual(compiled, interpreted),
      ]).toEqual([interpreted, true]);
    }
  }

  test.each([
    ['Sum(Rest(p)) + 1', ['Add', ['Sum', ['Rest', 'p']], 1]],
    ['2 Sum(Rest(p))', ['Multiply', 2, ['Sum', ['Rest', 'p']]]],
    ['Sum(Take(p, 2)) + 1', ['Add', ['Sum', ['Take', 'p', 2]], 1]],
    ['Sum(p) + 1', ['Add', ['Sum', 'p'], 1]],
    ['Reduce(p, Add, 0) + 1', ['Add', ['Reduce', 'p', 'Add', 0], 1]],
    ['Product(Rest(p)) + 1', ['Add', ['Product', ['Rest', 'p']], 1]],
    ['Sum(p)', ['Sum', 'p']],
  ])('%s over list<number | vector<2>>', (_name, json) => {
    const ce = new ComputeEngine();
    ce.declare('p', 'list<number | vector<2>>');
    const expr = ce.box(json as any);
    const type = expr.type;
    const values = [
      [[1, 2, 3], L(1, 2, 3)],
      [[], L()],
      [
        [
          [1, 2],
          [3, 4],
        ],
        L(L(1, 2), L(3, 4)),
      ],
    ] as const;
    expectParity(compiledVsInterpreted(ce, expr, 'p', values));
    for (const [, json] of values) {
      ce.assign('p', ce.box(json as any));
      expect([
        JSON.stringify(json),
        expr.evaluate().type.matches(type),
      ]).toEqual([JSON.stringify(json), true]);
    }
  });

  // An index into `m(x)` or `nest(x)` is of unknown type: an absent
  // element makes the read, and arithmetic on it, absent on both routes
  // (the compiled code gave `NaN` where the interpreter gives `Missing`,
  // ROADMAP CE-368). `Max` over an element that may be a row declines (its
  // compiled reduce read the rows as numbers and gave `NaN` where the
  // interpreter gives 4).
  test.each([
    ['At(At(m(x), 1), 1)', ['At', ['At', ['m', 'x'], 1], 1]],
    ['At(At(m(x), 7), 1)', ['At', ['At', ['m', 'x'], 7], 1]],
    ['At(At(m(x), 1), 5)', ['At', ['At', ['m', 'x'], 1], 5]],
    ['Last(At(m(x), 1))', ['Last', ['At', ['m', 'x'], 1]]],
    ['At(At(m(x), 1), 5) + 1', ['Add', ['At', ['At', ['m', 'x'], 1], 5], 1]],
    ['At(At(nest(x), 1), 5)', ['At', ['At', ['nest', 'x'], 1], 5]],
    ['Last(At(nest(x), 2))', ['Last', ['At', ['nest', 'x'], 2]]],
  ])('%s', (name, json) => {
    const engine = (xType: string): ComputeEngine => {
      const ce = new ComputeEngine();
      ce.declare('m', 'function');
      ce.assign('m', ce.parse('t \\mapsto [[t, 2t], [3t, 4t]]'));
      ce.declare('nest', 'function');
      ce.assign('nest', ce.parse('t \\mapsto [[t], [t, t]]'));
      ce.declare('x', xType);
      return ce;
    };
    // `x: any` does not settle the shape of the argument of the call.
    const any = engine('any');
    expectUnsettledDecline(any, any.box(json as any));
  });

  test('Max(At(m(x), 1)) declines', () => {
    const ce = new ComputeEngine();
    ce.declare('m', 'function');
    ce.assign('m', ce.parse('t \\mapsto [[t, 2t], [3t, 4t]]'));
    ce.declare('x', 'any');
    expect(
      compiledVsInterpreted(ce, ce.box(['Max', ['At', ['m', 'x'], 1]]), 'x', [])
    ).toBe('declined');
  });

  test('the sum of numbers and rows is a row of the sums', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'list<real | vector<integer>>');
    const sum = ce.box(['Sum', 'p']);
    const type = sum.type;
    ce.assign('p', ce.box(L(0.5, L(1, 2)) as any));
    expect(sum.evaluate().toString()).toBe('[1.5,2.5]');
    expect(sum.evaluate().type.matches(type)).toBe(true);
    // A list whose only cell is absent: its sum is absent. The type of the
    // sum does not name the absence marker, which is implicit in a result
    // type.
    ce.assign('q', ce.box(L('Missing') as any));
    expect(ce.box(['Sum', 'q']).evaluate().json).toBe('Missing');
  });

  test('a fold over rows of different depths is admitted', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'broadcastable<list<list<integer>>>');
    const product = ce.box(['Product', ['Rest', 'p']]);
    expect(product.isValid).toBe(true);
    ce.assign('p', ce.box(L(L(1, 2), L(3, 4)) as any));
    expect(product.evaluate().toString()).toBe('[3,4]');
    const folds = [
      ['Product', ['Rest', ['nest', 'x']]],
      ['Reduce', ['Rest', ['nest', 'x']], 'Multiply'],
      ['Fold', 'Multiply', 1, ['Rest', ['nest', 'x']]],
    ];
    const engine = (xType: string): ComputeEngine => {
      const e = new ComputeEngine();
      e.declare('nest', 'function');
      e.assign('nest', e.parse('t \\mapsto [[t], [t, t]]'));
      e.declare('x', xType);
      return e;
    };
    // Every expression is boxed before `x` is assigned: an assigned value
    // narrows the type. With `x: any` the shape of the argument of
    // `nest(x)` is not settled, and the compilation declines.
    const any = engine('any');
    for (const json of folds) {
      const expr = any.box(json as any);
      expect(expr.isValid).toBe(true);
      expectUnsettledDecline(any, expr);
    }
  });

  // The interpreter answers an error for a fractional count. The static
  // type does not show that error, so the compiled value is not specified
  // (`docs/COMPILATION-MODEL.md`, "Caveats of compiled code").
  test('Repeat with a fractional count: the interpreter answers an error', () => {
    const json = ['Repeat', 0, ['At', ['g', 'x'], 1]];
    expectUnsettledDecline(rowEngine(), rowEngine().box(json as any));
    const ce = rowEngine('real');
    const result = compiledVsInterpreted(
      ce,
      ce.box(json as any),
      'x',
      [[1.5, 1.5]]
    ) as [string, string][];
    expect(result[0][0]).toMatch(/incompatible-type/);
  });

  test('Scan and Reduce over rows keep their typing', () => {
    const ce = new ComputeEngine();
    ce.declare('m', 'matrix<number>');
    expect(ce.box(['Determinant', ['Scan', 'm', 'Add']]).isValid).toBe(true);
    ce.declare('p', 'list<vector<2>>');
    expect(ce.box(['Scan', 'p', 'Add']).type.toString()).toBe(
      'list<vector<2>>'
    );
    ce.declare('t', 'list<tuple<number, number>>');
    // The sum of two points is an error: a fold over points keeps its
    // typing, and `Scan(t, Add) + 1` stays invalid.
    expect(ce.box(['Reduce', 't', 'Add']).type.toString()).toBe('unknown');
    expect(ce.box(['Add', ['Scan', 't', 'Add'], 1]).isValid).toBe(false);
  });

  test.each([
    // A row of 3 beside a matrix of 2 rows: the shapes do not nest. A row
    // of 2 would be added to the rows (ROADMAP CE-399).
    [
      'list<real | tensor<real>>',
      [
        [
          [1, 2],
          [3, 4],
        ],
        [10, 20, 30],
      ],
    ],
    ['list<number | list<number>>', [[1, 2], [3]]],
  ])('a sum over %s declines', (type) => {
    // An element can be a number or a list: the shape of the elements is
    // not settled.
    const ce = new ComputeEngine();
    ce.declare('p', type);
    expectFoldDecline(ce, ['Sum', 'p']);
  });

  test.each(['Rest', 'Take', 'Drop', 'Most'])(
    'a structural %s with no operand has a type',
    (op) => {
      const ce = new ComputeEngine();
      expect(
        ce.box([op] as any, { form: 'structural' } as any).type.toString()
      ).toBe('unknown');
    }
  );

  test('arithmetic on the coordinate of a string union declines', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'string | list<real>');
    expect(() =>
      compile(ce.box(['Add', ['PointY', 'p'], 1]), {
        to: 'javascript',
        fallback: false,
      } as never)
    ).toThrow();
  });

  test.each([
    ['Product', 'p'],
    ['Reduce', 'p', 'Multiply', 1],
  ])('%s of complex matrices beside complex numbers declines', (...expr) => {
    const ce = new ComputeEngine();
    ce.declare('p', 'list<complex | matrix<complex>>');
    expectFoldDecline(ce, expr);
  });

  test('a mixed-element product with a complex seed declines', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'list<real | matrix<real>>');
    expectFoldDecline(ce, ['Reduce', 'p', 'Multiply', 'ImaginaryUnit']);
  });

  test('a sum over a recursive alias of lists compiles', () => {
    const ce = new ComputeEngine();
    ce.declareType('R', 'list<R>', { alias: true });
    ce.declare('p', 'list<real | R>');
    expect(() =>
      compile(ce.box(['Sum', 'p']), {
        to: 'javascript',
        fallback: false,
      } as never)
    ).not.toThrow(RangeError);
  });

  test('the sum over a recursive alias is a number or a list', () => {
    const ce = new ComputeEngine();
    ce.declareType('N', 'list<N> | number', { alias: true });
    ce.declare('q', 'list<N>');
    const sum = ce.box(['Sum', 'q']);
    const type = sum.type;
    expect(type.toString()).toBe('list<any> | number');
    ce.assign('q', ce.box(L(L(1, 2), L(3, 4), L(5, 6)) as any));
    expect(sum.evaluate().type.matches(type)).toBe(true);
  });

  test.each([
    ['At(At(p, 1), 2)', ['At', ['At', 'p', 1], 2]],
    ['At(First(p), 2)', ['At', ['First', 'p'], 2]],
    ['At(Last(p), 1)', ['At', ['Last', 'p'], 1]],
    ['At(At(p, 1), 5)', ['At', ['At', 'p', 1], 5]],
  ])('%s over broadcastable<vector<2>> is a number', (_n, json) => {
    const ce = new ComputeEngine();
    ce.declare('p', 'broadcastable<vector<2>>');
    const expr = ce.box(json as any);
    expect(expr.type.toString()).toBe('number');
  });

  test('PointX of an index into a broadcastable of lists of strings', () => {
    const ce = new ComputeEngine();
    ce.declare('p', 'broadcastable<list<string>>');
    const expr = ce.box(['PointX', ['At', 'p', 1]]);
    const type = expr.type;
    ce.assign('p', ce.box(L(L({ str: 'a' }), L({ str: 'b' })) as any));
    expect(expr.evaluate().toString()).toBe('"a"');
    expect(expr.evaluate().type.matches(type)).toBe(true);
  });
});
