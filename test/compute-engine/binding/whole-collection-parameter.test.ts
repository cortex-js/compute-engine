/**
 * A user function whose body passes its parameter, as the LONE operand, to
 * an operator that is NOT element-wise and whose declared operand type has a
 * collection arm, binds a list argument WHOLE (user decision 2026-09-29).
 * The operand may reach the parameter through element-wise operators
 * (`mean(xs^2)`), not through a local of the body (`let ys = xs; mean(ys)`).
 * `Norm` is excluded, and a use with other operands (`mean(x, 1)`) does not
 * count: see the doc comment of `wholeCollectionParameterType` for the
 * reasons.
 *
 * A user function with an `unknown` parameter is applied to each element of a
 * list argument (auto-broadcast). Before this rule, a parameter reached the
 * function's signature only when its inferred type excluded every scalar, so
 * `function h(xs) { mean(xs) }` kept an `unknown` slot and `h([1, 2, 3])` was
 * `[mean(1), mean(2), mean(3)]` = `[1, 2, 3]` instead of `2`. The slot of such
 * a parameter is now `collection<any> | value`
 * (`wholeCollectionParameterType`, `boxed-expression/effects-inference.ts`).
 *
 * The reference is the body with the argument substituted: `h(v)` must give
 * the same value as the body with `v` in place of the parameter. Each row
 * checks that on a list, a nested list and a scalar, and so measures the
 * scalar call too: `h(5)` gives what `mean(5)` gives.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';
import { compile } from '../../../src/compile';
import type { MathJsonExpression } from '../../../src/math-json';

const LIST = '[1, 2, 3]';
const NESTED = '[[1], [2, 3]]';
const SCALAR = '5';
const POINT_LIST = '[(1, 2), (3, 6)]';

// [row, Epsil body over `xs`, expected type of `h`, arguments]
const EPSIL_CASES: [string, string, string, string[]][] = [
  [
    'Mean',
    'mean(xs)',
    // The data parameter of `Mean` also takes a collection of points
    // (CE-2253), so the slot has the arm `collection<tuple>`.
    '(xs: collection<number> | collection<tuple> | value) -> number',
    [LIST, NESTED, SCALAR, POINT_LIST],
  ],
  [
    'Mean in a local initializer',
    'let m = mean(xs); m',
    '(xs: collection<number> | collection<tuple> | value) -> number',
    [LIST, NESTED, SCALAR],
  ],
  [
    'Median',
    'median(xs)',
    '(xs: collection<number> | value) -> nan | real | signed_infinity',
    [LIST, NESTED, SCALAR],
  ],
  [
    'Variance',
    'variance(xs)',
    '(xs: collection<number> | value) -> nan | real<0..>',
    [LIST, NESTED, SCALAR],
  ],
  [
    'StandardDeviation',
    'standardDeviation(xs)',
    '(xs: collection<number> | value) -> nan | real<0..>',
    [LIST, NESTED, SCALAR],
  ],
  [
    'Mode',
    'mode(xs)',
    '(xs: collection<number> | value) -> nan | real | signed_infinity',
    [LIST, NESTED, SCALAR],
  ],
  [
    'Quartiles',
    'quartiles(xs)',
    '(xs: collection<number> | value) -> tuple<lower: nan | real | signed_infinity, mid: nan | real | signed_infinity, upper: nan | real | signed_infinity>',
    [LIST, NESTED, SCALAR],
  ],
  [
    'Flatten',
    'flatten(xs)',
    '(xs: collection<any> | value) -> list',
    [LIST, NESTED, SCALAR],
  ],
  ['Sum', 'sum(xs)', '(xs: collection) -> number', [LIST, NESTED, SCALAR]],
  ['Product', 'product(xs)', '(xs: collection) -> number', [LIST, SCALAR]],
  [
    'Length',
    'length(xs)',
    '(xs: collection) -> integer | signed_infinity',
    [LIST, NESTED, SCALAR],
  ],
  [
    'Join',
    'join(xs)',
    // `Join`/`Append` over an operand typed as an abstract collection are
    // typed `collection<…>` since 2026-09-29: the operand may hold a set.
    '(xs: collection<any>) -> collection<any>',
    [LIST, NESTED, SCALAR],
  ],
  [
    'Append',
    'append(xs, 9)',
    '(xs: collection<any>) -> collection<any>',
    [LIST, NESTED],
  ],
  [
    'SetFrom',
    'setFrom(xs)',
    '(xs: collection<any> | value) -> set<unknown>',
    [LIST, NESTED, SCALAR],
  ],
  [
    'TupleFrom',
    'tupleFrom(xs)',
    '(xs: collection<any> | value) -> tuple',
    [LIST, NESTED, SCALAR],
  ],
  [
    'StringJoin',
    'stringJoin(xs)',
    '(xs: list<character | string>) -> string',
    ['["a", "b"]'],
  ],
  // A parameter used both whole and element-wise is consumed whole: the
  // element-wise use then broadcasts inside the body, as it does in the body
  // with the list substituted.
  [
    'mixed use',
    'mean(xs) + xs',
    // The sum of a scalar and the parameter is element-wise over a
    // parameter that may hold a list (since 2026-09-29). The result was the
    // bare `any` while the slot was `collection<any> | value` (user decision
    // 2026-10-17, Tycho ledger row 379). The data parameter of `Mean` takes a
    // collection of numbers (ROADMAP CE-13) or of points (CE-2253), so the
    // elements of the collection arms are numbers or points, and with the
    // `value` arm the sum is typed `broadcastable<value>`. A list of points
    // gives the sum of the mean point and each point.
    '(xs: collection<number> | collection<tuple> | value) -> broadcastable<expression<BetaDistribution> | expression<BinomialDistribution> | expression<ChiSquareDistribution> | expression<ExponentialDistribution> | expression<FRatioDistribution> | expression<GammaDistribution> | expression<GeometricDistribution> | expression<HypergeometricDistribution> | expression<NegativeBinomialDistribution> | expression<NormalDistribution> | expression<PoissonDistribution> | expression<StudentTDistribution> | expression<UniformDistribution> | value>',
    [LIST, NESTED, SCALAR, POINT_LIST],
  ],
];

function epsilValue(ce: ComputeEngine, source: string): string {
  const r = executeEpsil(ce, source);
  return r.value?.toString() ?? `no value: ${JSON.stringify(r.diagnostics)}`;
}

describe('Whole-collection parameter: Epsil route', () => {
  for (const [row, body, type, args] of EPSIL_CASES) {
    for (const arg of args) {
      test(`${row} over ${arg}`, () => {
        const ce = new ComputeEngine();
        const viaFunction = epsilValue(
          ce,
          `function h(xs) { ${body} }\nh(${arg})`
        );
        expect(ce.symbol('h').type.toString()).toBe(type);
        const direct = epsilValue(
          new ComputeEngine(),
          `let xs = ${arg}\n${body}`
        );
        // A statistics operator refuses data that is not a collection of
        // numbers when the expression is boxed (ROADMAP CE-13, CE-402), so
        // the direct call over a list of rows is the `incompatible-type` error
        // of the signature. The call through `h` admits the argument at the
        // `value` arm of its slot and gives the `incompatible-type` error of
        // the evaluation: the same error, with different messages.
        if (direct.startsWith('Error(ErrorCode("incompatible-type"'))
          expect(viaFunction).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
        else expect(viaFunction).toBe(direct);
      });
    }
  }

  test('the decided values', () => {
    expect(
      epsilValue(
        new ComputeEngine(),
        'function h(xs) { mean(xs) }\nh([1, 2, 3])'
      )
    ).toBe('2');
    expect(
      epsilValue(
        new ComputeEngine(),
        'function h(xs) { flatten(xs) }\nh([[1], [2, 3]])'
      )
    ).toBe('[1,2,3]');
    expect(
      epsilValue(
        new ComputeEngine(),
        'function h(xs) { mean(xs) + xs }\nh([1, 2, 3])'
      )
    ).toBe('[3,4,5]');
  });

  test('the scalar call gives what the operator gives on the scalar', () => {
    // Measured before the rule: `mean` gave `5` and `flatten` gave `[5]`.
    // The lifted slot keeps the scalar arms, so neither changes.
    const mean = epsilValue(
      new ComputeEngine(),
      'function h(xs) { mean(xs) }\nh(5)'
    );
    expect(mean).toBe('5');
    expect(epsilValue(new ComputeEngine(), 'mean(5)')).toBe(mean);
    const flatten = epsilValue(
      new ComputeEngine(),
      'function h(xs) { flatten(xs) }\nh(5)'
    );
    expect(flatten).toBe('[5]');
    expect(epsilValue(new ComputeEngine(), 'flatten(5)')).toBe(flatten);
  });

  test('an arrow function is lifted the same way', () => {
    const ce = new ComputeEngine();
    expect(epsilValue(ce, 'let h = (xs) => mean(xs)\nh([1, 2, 3])')).toBe('2');
  });

  test('a second parameter used element-wise is bound whole too', () => {
    // The function is no longer applied to each element, so `k` is the list
    // itself, as in `mean([1, 2, 3]) * [1, 10]`.
    const ce = new ComputeEngine();
    expect(
      epsilValue(
        ce,
        'function h(xs, k) { mean(xs) * k }\nh([1, 2, 3], [1, 10])'
      )
    ).toBe('[2,20]');
  });
});

// [row, body over `xs`, expected parameter type of the function literal]
const BOX_CASES: [string, MathJsonExpression, string][] = [
  ['Mean', ['Mean', 'xs'], 'collection<number> | collection<tuple> | value'],
  ['Median', ['Median', 'xs'], 'collection<number> | value'],
  ['Variance', ['Variance', 'xs'], 'collection<number> | value'],
  [
    'StandardDeviation',
    ['StandardDeviation', 'xs'],
    'collection<number> | value',
  ],
  ['Mode', ['Mode', 'xs'], 'collection<number> | value'],
  ['Quartiles', ['Quartiles', 'xs'], 'collection<number> | value'],
  ['Flatten', ['Flatten', 'xs'], 'collection<any> | value'],
  ['SetFrom', ['SetFrom', 'xs'], 'collection<any> | value'],
  ['TupleFrom', ['TupleFrom', 'xs'], 'collection<any> | value'],
  [
    'mixed use',
    ['Add', ['Mean', 'xs'], 'xs'],
    'collection<number> | collection<tuple> | value',
  ],
];

function substitute(
  expr: MathJsonExpression,
  value: MathJsonExpression
): MathJsonExpression {
  if (expr === 'xs') return value;
  if (Array.isArray(expr))
    return expr.map((x) =>
      substitute(x as MathJsonExpression, value)
    ) as MathJsonExpression;
  return expr;
}

describe('Whole-collection parameter: box route', () => {
  const args: MathJsonExpression[] = [
    ['List', 1, 2, 3],
    ['List', ['List', 1], ['List', 2, 3]],
    5,
  ];
  for (const [row, body, paramType] of BOX_CASES) {
    test(row, () => {
      const ce = new ComputeEngine();
      const fn = ce.box(['Function', body, 'xs']);
      expect(fn.type.toString()).toMatch(
        new RegExp(`^\\(xs: ${paramType.replace(/[()<>|]/g, '\\$&')}\\) ->`)
      );
      ce.declare('h', 'function');
      ce.assign('h', fn);
      for (const arg of args) {
        const viaFunction = ce.box(['h', arg]).evaluate().toString();
        const direct = ce.box(substitute(body, arg)).evaluate().toString();
        // A statistics operator refuses data that is not a collection of
        // numbers when the expression is boxed (ROADMAP CE-13), so the direct
        // call is the `incompatible-type` error of the signature. The call
        // through `h` admits the argument at the `value` arm of its slot and
        // gives the `incompatible-type` error of the evaluation. Both are the
        // same error, with different messages.
        if (direct.startsWith('Error(ErrorCode("incompatible-type"'))
          expect(viaFunction).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
        else expect(viaFunction).toBe(direct);
      }
    });
  }

  test('the lifted slot accepts every argument the unlifted slot accepted', () => {
    // The slot is `collection<number> | collection<tuple> | value`, not the
    // type the
    // body's uses infer for the parameter: a point, a complex number and a
    // string reach the body, and the call gives what `Mean` gives on that
    // argument. `Mean` refuses the string by its signature (ROADMAP CE-13),
    // and the point because a tuple is not a collection
    // (`docs/plans/2026-11-29-tuple-as-value.md`, decision D2).
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Function', ['Mean', 'xs'], 'xs']));
    const point: MathJsonExpression = ['Tuple', 1, 2];
    const complex: MathJsonExpression = ['Complex', 1, 2];
    const str: MathJsonExpression = { str: 'ab' };
    const results: string[] = [];
    for (const arg of [point, complex, str]) {
      const viaFunction = ce.box(['h', arg]).evaluate().toString();
      expect(viaFunction).toBe(ce.box(['Mean', arg]).evaluate().toString());
      results.push(viaFunction);
    }
    expect(results).toEqual([
      'Error(ErrorCode("incompatible-type", "collection<number> | collection<tuple> | distribution | number", "tuple<integer, integer>"), (1, 2))',
      '(1 + 2i)',
      'Error(ErrorCode("incompatible-type", "collection<number> | collection<tuple> | distribution | number", "string"), "ab")',
    ]);
  });

  test('a declared parameter type is not widened', () => {
    // The declaration is the slot, and it is strict: a list argument is an
    // `incompatible-type` error (parameter-binding model, P2).
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.box(['Function', ['Mean', 'x'], ['Typed', 'x', "'number'"]])
    );
    expect(ce.symbol('g').type.toString()).toBe('(x: number) -> number');
    expect(
      ce
        .box(['g', ['List', 1, 2, 3]])
        .evaluate()
        .toString()
    ).toMatch(/incompatible-type/);
    const ce2 = new ComputeEngine();
    expect(
      epsilValue(ce2, 'function g(x: number) { mean(x) }\ng([1, 2, 3])')
    ).toMatch(/incompatible-type/);
    expect(ce2.symbol('g').type.toString()).toBe('(x: number) -> number');
  });

  test('the LaTeX route', () => {
    const ce = new ComputeEngine();
    ce.parse('h(x) \\coloneq \\operatorname{Mean}(x)').evaluate();
    expect(ce.parse('h([1,2,3])').evaluate().toString()).toBe('2');
    expect(ce.parse('h(5)').evaluate().toString()).toBe('5');
  });
});

describe('Lifted: Max, Min, GCD, LCM, Sum, Product, ListFrom', () => {
  // These operators read a collection operand whole; their slot type is
  // `value` or `any`, so they are listed by name
  // (`TOP_SLOT_WHOLE_COLLECTION_OPERATORS` in
  // `boxed-expression/effects-inference.ts`). The compiled form follows: a
  // call with a list argument compiles a helper specialized to the list type
  // (`ensureSpecializedUserCallEmitted`), which reduces the array.
  for (const [op, body, arg, value] of [
    ['Max', 'max(xs)', '[1, 2, 3]', '3'],
    ['Min', 'min(xs)', '[1, 2, 3]', '1'],
    ['GCD', 'gcd(xs)', '[4, 6, 8]', '2'],
    ['LCM', 'lcm(xs)', '[2, 3, 4]', '12'],
  ]) {
    test(op, () => {
      const ce = new ComputeEngine();
      expect(epsilValue(ce, `function h(xs) { ${body} }\nh(${arg})`)).toBe(
        value
      );
      expect(ce.symbol('h').type.toString()).toBe(
        '(xs: collection<any> | value) -> number'
      );
    });
  }

  test('Sum and Product', () => {
    const ce = new ComputeEngine();
    expect(epsilValue(ce, 'function h(xs) { sum(xs) }\nh([1, 2, 3])')).toBe(
      '6'
    );
    expect(epsilValue(ce, 'function p(xs) { product(xs) }\np([1, 2, 3])')).toBe(
      '6'
    );
  });

  test('a call of Sum over its parameter is typed from the argument (CE-2383)', () => {
    // The one-operand `Sum(xs)` binds no index, so the walk of the body
    // types it from the argument, as it types `Mean(xs)`. The signature
    // result `number` does not hold the sum of a list of points.
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Function', ['Sum', 'xs'], 'xs']));
    expect(ce.box('h').type.toString()).toBe('(xs: collection) -> number');
    const points = ce.box(['h', ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]]);
    expect(points.type.toString()).toBe('tuple<integer, integer>');
    expect(points.evaluate().toString()).toBe('(4, 6)');
    const numbers = ce.box(['h', ['List', 1.5, 2]]);
    expect(numbers.type.toString()).toBe('real');
    expect(numbers.evaluate().toString()).toBe('3.5');
    // The list can be empty, and its sum is then `0`.
    ce.declare('L', 'list<tuple<real, real>>');
    expect(ce.box(['h', 'L']).type.toString()).toBe(
      'integer | tuple<real, real>'
    );
    ce.assign('p', ce.box(['Function', ['Product', 'xs'], 'xs']));
    expect(ce.box(['p', ['List', 2, 3]]).type.toString()).toBe('integer');
    // `Sum` refuses a tuple, so a tuple argument is not typed by the `Sum`
    // type handler: the call is `any`, for an `incompatible-type` error.
    const tuple = ce.box(['h', ['Tuple', 1, 2]]);
    expect(tuple.type.toString()).toBe('any');
    expect(tuple.evaluate().operator).toBe('Error');
    // So is a string.
    expect(ce.box(['h', { str: 'abc' }]).type.toString()).toBe('any');
    // A call of a function that passes its parameter to `h` is typed the
    // same way. A `collection` may be a string, which `Sum` refuses, so the
    // signature keeps its result `number`.
    ce.assign('w', ce.box(['Function', ['h', 'ys'], 'ys']));
    expect(ce.box('w').type.toString()).toBe('(ys: collection) -> number');
    expect(
      ce.box(['w', ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]]).type.toString()
    ).toBe('tuple<integer, integer>');
  });

  test('ListFrom', () => {
    const ce = new ComputeEngine();
    expect(
      epsilValue(ce, 'function h(xs) { listFrom(xs) }\nh([1, 2, 3])')
    ).toBe('[1,2,3]');
  });
});

describe('Element-wise uses still broadcast', () => {
  test('sin', () => {
    const ce = new ComputeEngine();
    expect(epsilValue(ce, 'function s(xs) { sin(xs) }\ns([0, 1])')).toBe(
      '[0,sin(1)]'
    );
    // A fresh engine already holds a value definition for `s`, and a function
    // defined under that name reads back as the bare type `function`, so the
    // signature is checked on another name.
    const ce2 = new ComputeEngine();
    epsilValue(ce2, 'function sw(xs) { sin(xs) }');
    expect(ce2.symbol('sw').type.toString()).toBe('(xs: unknown) -> number');
  });

  test('x + 1', () => {
    const ce = new ComputeEngine();
    expect(epsilValue(ce, 'function p(x) { x + 1 }\np([1, 2])')).toBe('[2,3]');
    expect(ce.symbol('p').type.toString()).toBe('(x: unknown) -> number');
  });

  test('an index of At is a gather, which is element-wise', () => {
    const ce = new ComputeEngine();
    expect(
      epsilValue(ce, 'function a(xs, i) { xs[i] }\na([10, 20, 30], [1, 3])')
    ).toBe('[10,30]');
    // The index parameter keeps its `unknown` slot. An index read accepts a
    // tuple (`docs/plans/2026-11-29-tuple-as-value.md`, decision D6).
    expect(ce.symbol('a').type.toString()).toBe(
      '(xs: dictionary<any> | indexed_collection<any> | tuple, i: unknown) -> unknown'
    );
    const ce2 = new ComputeEngine();
    expect(
      epsilValue(
        ce2,
        'let L = [10, 20, 30]\nfunction g(t) { L[t] + 1 }\ng([1, 3])'
      )
    ).toBe('[11,31]');
    // The absence marker of an accessor is implicit in its type.
    expect(ce2.symbol('g').type.toString()).toBe('(t: unknown) -> number');
  });

  test('a container operand is not a whole use: the list binds whole', () => {
    // `Tuple` and `List` accept any value, with no collection arm: the
    // parameter of `(t) ↦ (t, t^2)` stays `unknown`. It binds a list whole
    // (P1 of the parameter-binding model), and an Epsil tuple is a MathJSON
    // `Tuple`, so the call is a tuple of two lists.
    const ce = new ComputeEngine();
    expect(epsilValue(ce, 'function h(t) { (t, t^2) }\nh([1, 2])')).toBe(
      '([1,2], [1,4])'
    );
    expect(ce.symbol('h').type.toString()).toMatch(/^\(t: unknown\) ->/);
    const call = ce.box(['h', ['List', 1, 2]]);
    expect(call.evaluate().type.matches(call.type)).toBe(true);
    const ce2 = new ComputeEngine();
    expect(epsilValue(ce2, 'function h(t) { [t, 2] }\nh([1, 2])')).toBe(
      '[[1,2],2]'
    );
    expect(ce2.symbol('h').type.toString()).toMatch(/^\(t: unknown\) ->/);
  });

  test('a shadowed parameter of an inner function is not a use', () => {
    // The `xs` of the inner lambda is its own binding: the outer `xs` is only
    // used element-wise, so it stays unlifted.
    const ce = new ComputeEngine();
    epsilValue(
      ce,
      'function h(xs) { map(xs => mean(xs), [[1, 2], [3]]) + xs }'
    );
    expect(ce.symbol('h').type.toString()).toBe(
      '(xs: unknown) -> list<number>'
    );
  });

  test('a use inside an inner function is a use of the outer parameter', () => {
    const ce = new ComputeEngine();
    expect(
      epsilValue(
        ce,
        'function h(xs) { map(y => y + mean(xs), [1, 2]) }\nh([1, 2, 3])'
      )
    ).toBe('[3,4]');
  });
});

// [row, Epsil definition of `h`, arguments of the call as [name, declared
// type, MathJSON value, JavaScript value], expected interpreter value,
// expected compiled value or 'decline']
type Arg = [string, string, MathJsonExpression, unknown];
const L123: Arg = ['L', 'list<real>', ['List', 1, 2, 3], [1, 2, 3]];
const POINTS: Arg = [
  'P',
  'list<tuple<real, real>>',
  ['List', ['Tuple', 3, 4], ['Tuple', 6, 8]],
  [
    [3, 4],
    [6, 8],
  ],
];
const ORIGIN: Arg = ['O', 'tuple<real, real>', ['Tuple', 0, 0], [0, 0]];

const ROUTE_CASES: [string, string, Arg[], string, unknown][] = [
  [
    'Mean in a local initializer over a list',
    'function h(xs) { let m = mean(xs); m }',
    [['L', 'vector<3>', ['List', 1, 2, 3], [1, 2, 3]]],
    '2',
    2,
  ],
  // A use through an element-wise operator reaches the parameter: the list
  // binds whole, and the compiled call takes the helper specialized to the
  // list type, whose body maps the power over the array.
  // A helper that the body assigns a function literal (`let g = …`, or
  // `g = …` after it) and then calls with the parameter gives the slot of its
  // own parameter, as a helper declared with `function g(t) { … }` does.
  // A block-local function assigned more than once is a function value known
  // only at run time: the JavaScript target declines the call.
  [
    'an assigned helper over a list',
    'function h(xs) { let g = (t) => t\ng = (t) => mean(t)\ng(xs) }',
    [L123],
    '2',
    'decline',
  ],
  // With a second operand, `Mean` reads each operand as one datum: one
  // value per sample.
  // `Norm` is excluded: one norm per point.
  // The JavaScript target binds both arguments whole, and the body is
  // lowered for a list of points and a point.
  [
    'norm(p - q) over a list of points',
    'function h(p, q) { norm(p - q) }',
    [POINTS, ORIGIN],
    '[5,10]',
    [5, 10],
  ],
  // A list of vectors is applied element by element down to the numbers,
  // on both routes, as before the rule: the norm of each number is itself.
  // `String` is element-wise: one string per element. The JavaScript target
  // does not compile `String` of a number.
  [
    'String over a list',
    'function h(p) { String(p) }',
    [['L', 'list<real>', ['List', 1, 2], [1, 2]]],
    '"12"',
    'decline',
  ],
];

function compiledValue(
  ce: ComputeEngine,
  call: MathJsonExpression,
  vars: Record<string, unknown>
): unknown {
  try {
    const result = compile(ce.box(call), { to: 'javascript', fallback: false });
    if (!result.success) return 'decline';
    return result.run!(vars as never);
  } catch {
    return 'decline';
  }
}

describe('Interpreter and compiled function agree', () => {
  for (const [row, definition, args, interpreted, compiled] of ROUTE_CASES) {
    test(row, () => {
      const call: MathJsonExpression = ['h', ...args.map((a) => a[0])];

      const ce = new ComputeEngine();
      for (const [name, type] of args) ce.declare(name, type as never);
      executeEpsil(ce, definition);
      for (const [name, , value] of args) ce.assign(name, ce.box(value));
      expect(ce.box(call).evaluate().toString()).toBe(interpreted);

      const ce2 = new ComputeEngine();
      for (const [name, type] of args) ce2.declare(name, type as never);
      executeEpsil(ce2, definition);
      const vars = Object.fromEntries(args.map((a) => [a[0], a[3]]));
      expect(compiledValue(ce2, call, vars)).toEqual(compiled);
    });
  }
});

describe('Limitations of the rule, as they behave today', () => {
  test('a use through a local copy is not a use of the parameter', () => {
    // An untyped parameter binds the list whole (parameter-binding model,
    // P1), through a local copy too. `h(xs: list)` takes it whole as well.
    const ce = new ComputeEngine();
    expect(
      epsilValue(ce, 'function h(xs) { let ys = xs\nmean(ys) }\nh([1, 2, 3])')
    ).toBe('2');
    expect(ce.symbol('h').type.toString()).toBe('(xs: unknown) -> number');
    expect(
      epsilValue(
        new ComputeEngine(),
        'function h(xs: list) { let ys = xs\nmean(ys) }\nh([1, 2, 3])'
      )
    ).toBe('2');
  });

  test('a parameter that the body writes is not lifted (CE-1507)', () => {
    // A use of a written parameter is not evidence about the argument,
    // before or after the write (user decision 2026-11-22): the call is
    // applied to each element, as the boxing of the literal types the
    // parameter `unknown`. `g(n: list)` takes the list whole.
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.box([
        'Function',
        ['Block', ['Assign', 'n', ['Range', 1, 'n']], ['Sum', 'n']],
        'n',
      ])
    );
    expect(ce.box('g').type.toString()).toBe('(n: unknown) -> number');
    // The parameter binds the list whole (P1), and `Range` refuses it.
    expect(
      ce
        .box(['g', ['List', 3, 4]])
        .evaluate()
        .toString()
    ).toMatch(/incompatible-type/);
    expect(ce.box(['g', 3]).evaluate().toString()).toBe('6');

    // The use before the write is not evidence either.
    ce.assign(
      'm',
      ce.box([
        'Function',
        ['Block', ['Mean', 'xs'], ['Assign', 'xs', 2], 'xs'],
        'xs',
      ])
    );
    expect(
      ce
        .box(['m', ['List', 3, 4]])
        .evaluate()
        .toString()
    ).toBe('2');

    // The witness of CE-1507: the list is bound whole, and the body gives
    // the written list.
    const body: MathJsonExpression = [
      'Block',
      ['Assign', 'p', ['List', 1, 2]],
      [
        'Comprehension',
        ['At', 'p', 'k'],
        ['Element', 'k', ['Range', 1, ['Length', 'p']]],
      ],
    ];
    ce.assign('F', ce.box(['Function', body, 'p']));
    expect(
      ce
        .box(['F', ['List', 10, 20, 30]])
        .evaluate()
        .toString()
    ).toBe('[1,2]');
    ce.assign('Fd', ce.box(['Function', body, ['Typed', 'p', "'list'"]]));
    expect(
      ce
        .box(['Fd', ['List', 10, 20, 30]])
        .evaluate()
        .toString()
    ).toBe('[1,2]');

    // The Epsil route.
    expect(
      epsilValue(
        new ComputeEngine(),
        'function g(n) { n = 1..n\nsum(n) }\ng([3, 4])'
      )
    ).toMatch(/incompatible-type/);
  });

  test('a call to a helper that the body assigns a function literal', () => {
    // A local declared with a function literal is a variable of type
    // `function`: the call `h(xs)` applies its value to the list, and the
    // signature of `f` does not read the literal.
    const value = (source: string): [string, string] => {
      const ce = new ComputeEngine();
      return [epsilValue(ce, source), ce.symbol('f').type.toString()];
    };
    expect(
      value('function f(xs) { let h = (t) => count(t)\nh(xs) }\nf([1, 2])')
    ).toEqual(['2', '(xs: collection<any> | value) -> unknown']);
    expect(
      value(
        'function f(xs) { let h = (t) => t\nh = (t) => count(t)\nh(xs) }\nf([1, 2])'
      )
    ).toEqual(['2', '(xs: collection<any> | value) -> unknown']);
    // Through a local copy of the parameter: not a use of it.
    expect(
      value(
        'function f(xs) { let ys = xs\nlet h = (t) => count(t)\nh(ys) }\nf([1, 2])'
      )[1]
    ).toBe('(xs: unknown) -> unknown');
    // The last literal assigned before the call is read: an element-wise
    // helper keeps the map.
    expect(
      value(
        'function f(xs) { let h = (t) => count(t)\nh = (t) => t * 2\nh(xs) }\nf([1, 2])'
      )
    ).toEqual(['[2,4]', '(xs: unknown) -> unknown']);
    // Inside an inner literal whose parameter is named `h`, `h` is that
    // parameter, not the helper.
    expect(
      value(
        'function f(xs) { let h = (t) => count(t)\nlet g = (h) => h(xs)\ng((u) => u + 1) }\nf([1, 2])'
      )
    ).toEqual(['[2,3]', '(xs: unknown) -> unknown']);
    // A helper that a nested function or block assigns is local to it: the
    // record of the body is the same after it.
    expect(
      value(
        'function f(xs) { let h = (t) => count(t)\nfunction g(u) { let h = (w) => w + 1\nh(u) }\nh(xs) }\nf([1, 2])'
      )[0]
    ).toBe('2');
    expect(
      value(
        'function f(xs) { let h = (t) => t + 1\nif xs == 0 { let h = (w) => count(w)\n0 }\nlet r = [h(xs)]\nr }\nf([1, 2])'
      )[0]
    ).toBe('[[2,3]]');
    // A function that a nested block declares with `function` is the callee
    // in that block, not the outer helper: `h(xs)` is `[2, 3]`, not
    // `count(xs)`. The list `xs` binds whole (P1 of the parameter-binding
    // model), so `xs != 0` is a mask, and a selection refuses its nested-list
    // arm `[[2, 3]]`.
    expect(
      value(
        'function f(xs) { let h = (t) => count(t)\nif xs != 0 { function h(t) { t + 1 }\nlet r = [h(xs)]\nr } }\nf([1, 2])'
      )[0]
    ).toMatch(/^Error\(ErrorCode\("incompatible-type".*\[\[2,3\]\]\)$/);
    // An assignment in a branch of an `If` gives no evidence after the `If`,
    // and removes the record that the name had before it: the branch can
    // replace the helper with an element-wise one. The list `xs` binds
    // whole, so `xs == 0` is a list of booleans, and a branch with an action
    // needs a boolean condition (CE-739): the call with a list is an error.
    expect(
      value(
        'function f(xs) { let h = (t) => t * 2\nif xs == 0 { h = (t) => count(t) }\nh(xs) }\nf([1, 2])'
      )
    ).toEqual([
      'Error(ErrorCode("incompatible-type", "boolean", "list<boolean^2>"), ["False","False"])',
      '(xs: unknown) -> unknown',
    ]);
    expect(
      value(
        'function f(xs) { let h = (t) => t * 2\nif xs == 0 { h = (t) => count(t) }\nh(xs) }\nf(3)'
      )[0]
    ).toBe('6');
    expect(
      value(
        'function f(xs) { let h = (t) => count(t)\nif xs == 0 { h = (t) => [t] }\nh(xs) }\nf([1, 2])'
      )[1]
    ).toBe('(xs: unknown) -> unknown');
  });

  test('a chain of two local helpers whose parameters are declared lists applies the list whole', () => {
    // A local function is a variable: nothing is derived for its parameters
    // from its body or its callees. A parameter declared as a list takes the
    // list whole; an untyped one maps the call over the list.
    const ce = new ComputeEngine();
    expect(
      epsilValue(
        ce,
        'function f(xs) { let h = (t: list) => count(t)\nlet q = (a: list) => h(a)\nq(xs) }\nf([1, 2])'
      )
    ).toBe('2');
  });

  test('a use through a local assigned AFTER the use is not followed', () => {
    const ce = new ComputeEngine();
    expect(
      epsilValue(
        ce,
        'function h(xs) { let ys = 0\nlet m = mean(ys)\nys = xs\nm }\nh([1, 2, 3])'
      )
    ).toMatch(/incompatible-type/);
  });

  test('a call to a lifted user function is a whole use, in either order', () => {
    for (const source of [
      'function h(xs) { mean(xs) }\nfunction k(xs) { h(xs) }',
      'function k(xs) { h(xs) }\nfunction h(xs) { mean(xs) }',
    ]) {
      const ce = new ComputeEngine();
      expect(epsilValue(ce, `${source}\nk([1, 2, 3])`)).toBe('2');
      expect(ce.symbol('k').type.toString()).toBe(
        '(xs: collection<number> | collection<tuple> | value) -> number'
      );
    }
    // The box route, `k` assigned before `h`.
    const ce = new ComputeEngine();
    ce.assign('k', ce.box(['Function', ['h', 'xs'], 'xs']));
    ce.assign('h', ce.box(['Function', ['Mean', 'xs'], 'xs']));
    expect(
      ce
        .box(['k', ['List', 1, 2, 3]])
        .evaluate()
        .toString()
    ).toBe('2');
  });

  test('a call through a name declared `function` or with a signature is a whole use (CE-1696)', () => {
    const L: MathJsonExpression = ['List', 1, 2, 6];
    const mean: MathJsonExpression = ['Function', ['Mean', 'x'], 'x'];
    const value = (ce: ComputeEngine, expr: MathJsonExpression) =>
      ce.box(expr).evaluate().toString();
    // Both orders, and a chain of three.
    for (const order of [
      ['S', 'T', 'U'],
      ['U', 'T', 'S'],
    ]) {
      const ce = new ComputeEngine();
      for (const name of ['S', 'T', 'U']) ce.declare(name, 'function');
      const bodies: Record<string, MathJsonExpression> = {
        S: mean,
        T: ['Function', ['S', 'x'], 'x'],
        U: ['Function', ['T', 'x'], 'x'],
      };
      for (const name of order) ce.assign(name, bodies[name]);
      expect(value(ce, ['T', L])).toBe('3');
      expect(value(ce, ['U', L])).toBe('3');
    }
    // A callee declared with a signature.
    let ce = new ComputeEngine();
    ce.declare('S', '(collection<number> | value) -> number');
    ce.assign('S', mean);
    ce.assign('T', ['Function', ['S', 'x'], 'x']);
    expect(ce.box('T').type.toString()).toBe(
      '(x: collection<number> | value) -> number'
    );
    expect(value(ce, ['T', L])).toBe('3');
    // A recursive caller.
    ce = new ComputeEngine();
    ce.declare('S', 'function');
    ce.declare('K', 'function');
    ce.assign('S', mean);
    ce.assign('K', [
      'Function',
      ['If', ['Equal', 'n', 0], ['S', 'x'], ['K', ['Subtract', 'n', 1], 'x']],
      'n',
      'x',
    ]);
    expect(value(ce, ['K', 2, L])).toBe('3');
    // A use that is also element-wise: the list is bound whole, as without
    // the declarations, `Mean([1, 2, 6]) + [1, 2, 6]`.
    ce = new ComputeEngine();
    ce.declare('S', 'function');
    ce.declare('T', 'function');
    ce.assign('S', mean);
    ce.assign('T', ['Function', ['Add', ['S', 'x'], 'x'], 'x']);
    expect(value(ce, ['T', L])).toBe('[4,5,9]');
  });

  test('a name that holds Norm binds the list whole', () => {
    // An untyped parameter binds the list whole (P1), so the wrapper gives
    // the norm of the list, declared first or not.
    for (const declared of [true, false]) {
      const ce = new ComputeEngine();
      if (declared) {
        ce.declare('S', 'function');
        ce.declare('T', 'function');
      }
      ce.assign('S', ce.box('Norm'));
      ce.assign('T', ['Function', ['S', 'x'], 'x']);
      expect(ce.box(['T', ['List', 3, 4]]).evaluate().json).toEqual(5);
    }
  });

  test('a call through a name declared `function` whose slot is scalar maps a list (CE-1696)', () => {
    const ce = new ComputeEngine();
    for (const name of ['R', 'Q', 'P']) ce.declare(name, 'function');
    ce.assign('R', ['Function', ['Sin', 'x'], 'x']);
    ce.assign('Q', ['Function', ['R', 'x'], 'x']);
    ce.assign('P', ['Function', ['Add', ['R', 'x'], 'x'], 'x']);
    const L: MathJsonExpression = ['List', 0, 1];
    expect(ce.box(['Q', L]).evaluate().toString()).toBe('[0,sin(1)]');
    expect(ce.box(['P', L]).evaluate().toString()).toBe('[0,1 + sin(1)]');
  });

  test('a call to a local function whose parameter is a declared list is a whole use', () => {
    // A local of a block is a variable that holds a function: the signature
    // of `q` does not read `h`. A parameter declared as a list takes the
    // list whole.
    const ce = new ComputeEngine();
    const fn = (
      body: MathJsonExpression,
      p: MathJsonExpression
    ): MathJsonExpression => ['Function', body, p];
    const block = (...stmts: MathJsonExpression[]): string =>
      ce
        .box(['Block', ...stmts])
        .evaluate()
        .toString();
    const list = (p: string): MathJsonExpression => ['Typed', p, "'list'"];
    const count = [
      'Declare',
      'h',
      "'unknown'",
      fn(['Count', 't'], list('t')),
    ] as const;
    const caller = [
      'Declare',
      'q',
      "'unknown'",
      fn(['h', 'a'], list('a')),
    ] as const;
    expect(block(count, caller, ['q', ['List', 1, 2]])).toBe('2');
    expect(block(count, caller, ['Apply', 'q', ['List', 1, 2]])).toBe('2');
    // A chain of three functions.
    expect(
      block(
        count,
        caller,
        ['Declare', 'k', "'unknown'", fn(['q', 'b'], list('b'))],
        ['k', ['List', 1, 2, 3]]
      )
    ).toBe('3');
    // The caller `r` puts the value of `h` in a list, so the two bindings
    // give different values: applied to each element, `r([-1, 2])` is
    // `[[h(-1)], [h(2)]]`; bound whole, it is `[h([-1, 2])]`.
    const wholeWrapper = [
      'Declare',
      'r',
      "'unknown'",
      fn(['List', ['h', 'a']], list('a')),
    ] as const;
    const wrapper = [
      'Declare',
      'r',
      "'unknown'",
      fn(['List', ['h', 'a']], 'a'),
    ] as const;
    const callR = ['r', ['List', -1, 2]] as const;
    expect(block(count, wholeWrapper, callR)).toBe('[2]');
    // An untyped parameter binds the list whole (P1).
    expect(
      block(
        ['Declare', 'h', "'unknown'", fn(['Add', 't', 1], 't')],
        wrapper,
        callR
      )
    ).toBe('[[0,3]]');
    // The list is bound whole, and `Max` reads the elements of a list operand.
    expect(
      block(
        ['Declare', 'h', "'unknown'", fn(['Max', 't', 0], 't')],
        wrapper,
        callR
      )
    ).toBe('[2]');
  });

  test('a callee that the block assigns AFTER the caller is read', () => {
    // A call of a local function applies the value that the local holds when
    // the call runs, so the order of the two `Declare` statements does not
    // matter. The parameters are declared lists, so the list is taken whole.
    const ce = new ComputeEngine();
    const fn = (
      body: MathJsonExpression,
      p: MathJsonExpression
    ): MathJsonExpression => ['Function', body, p];
    const list = (p: string): MathJsonExpression => ['Typed', p, "'list'"];
    const count = [
      'Declare',
      'h',
      "'unknown'",
      fn(['Count', 't'], list('t')),
    ] as const;
    const caller = [
      'Declare',
      'q',
      "'unknown'",
      fn(['h', 'a'], list('a')),
    ] as const;
    const block = (...stmts: MathJsonExpression[]): string =>
      ce
        .box(['Block', ...stmts])
        .evaluate()
        .toString();
    expect(block(caller, count, ['q', ['List', 1, 2]])).toBe('2');
    // A chain of three functions, each assigned before its callee.
    expect(
      block(
        ['Declare', 'k', "'unknown'", fn(['q', 'b'], list('b'))],
        caller,
        count,
        ['k', ['List', 1, 2, 3]]
      )
    ).toBe('3');
    // `top` calls `left` and `right`, and `right` calls `left`.
    expect(
      block(
        [
          'Declare',
          'top',
          "'unknown'",
          fn(['List', ['left', 'a'], ['right', 'a']], list('a')),
        ],
        ['Declare', 'right', "'unknown'", fn(['left', 'b'], list('b'))],
        ['Declare', 'left', "'unknown'", fn(['base', 'c'], list('c'))],
        ['Declare', 'base', "'unknown'", fn(['Count', 't'], list('t'))],
        ['top', ['List', 1, 2, 3]]
      )
    ).toBe('[3,3]');
    // A callee that reads its parameter element-wise gives the same value.
    expect(
      block(
        caller,
        ['Declare', 'h', "'unknown'", fn(['Multiply', 2, 't'], 't')],
        ['q', ['List', 1, 2]]
      )
    ).toBe('[2,4]');
    // The block is the body of a function: each call runs it.
    ce.assign(
      'outer',
      ce.box(fn(['Block', caller, count, ['q', ['List', 1, 2, 'x']]], 'x'))
    );
    expect(ce.box(['outer', 5]).evaluate().toString()).toBe('3');
    expect(ce.box(['outer', 6]).evaluate().toString()).toBe('3');
  });

  test('a callee that has a scope effect gives the same value in either order', () => {
    // `q` calls a function with a `scope` effect. A local that a `Declare`
    // initializes is not held to the default-`!scope` ceiling
    // (`docs/EFFECTS-MODEL.md`, "Scope is opt-in"), so `q` takes the list
    // whole, with the two `Declare` in either order.
    const ce = new ComputeEngine();
    const caller = [
      'Declare',
      'q',
      "'unknown'",
      ['Function', ['h', 'a'], ['Typed', 'a', "'list'"]],
    ] as const;
    const callee = [
      'Declare',
      'h',
      "'unknown'",
      [
        'Function',
        ['Typed', ['Count', 't'], "'(unknown) scope -> unknown'"],
        ['Typed', 't', "'list'"],
      ],
    ] as const;
    const call = ['q', ['List', 1, 2]] as const;
    const qFirst = ce.box(['Block', caller, callee, call]).evaluate();
    const hFirst = ce.box(['Block', callee, caller, call]).evaluate();
    expect(qFirst.toString()).toBe('2');
    expect(qFirst.toString()).toBe(hFirst.toString());
  });

  test('a callee that the block assigns AFTER the caller is read by evaluateAsync()', async () => {
    const ce = new ComputeEngine();
    const value = await ce
      .box([
        'Block',
        [
          'Declare',
          'q',
          "'unknown'",
          ['Function', ['h', 'a'], ['Typed', 'a', "'list'"]],
        ],
        [
          'Declare',
          'h',
          "'unknown'",
          ['Function', ['Count', 't'], ['Typed', 't', "'list'"]],
        ],
        ['q', ['List', 1, 2]],
      ])
      .evaluateAsync();
    expect(value.toString()).toBe('2');
  });

  test('a recursive function that reads its parameter whole terminates', () => {
    const ce = new ComputeEngine();
    expect(
      epsilValue(
        ce,
        'function r(xs, n) { if n <= 0 { mean(xs) } else { r(xs, n - 1) } }\nr([1, 2, 3], 2)'
      )
    ).toBe('2');
    // The self-call types `unknown` while the clause body canonicalizes
    // (the recursion knot, `_recursionKnotNames`), so the result is the base
    // clause's `number`; it was the broadcast guess `broadcastable<unknown>`
    // that a bare `function` callee gives over a collection argument.
    expect(ce.symbol('r').type.toString()).toBe(
      '(xs: collection<number> | collection<tuple> | value, n: unknown) -> any'
    );
  });
});

describe('A callee defined by clauses (CE-1526)', () => {
  test('a clause that takes a collection makes the caller bind a list whole', () => {
    const ce = new ComputeEngine();
    expect(
      epsilValue(
        ce,
        'function k(xs) { h(xs) }\nfunction h(xs: number) { xs + 10 }\nfunction h(xs: list<number>) { mean(xs) }\nk([1, 2, 3])'
      )
    ).toBe('2');
    expect(ce.symbol('k').type.toString()).toBe(
      '(xs: list<number> | value) -> number'
    );
  });

  test('clauses that take scalars bind a list whole too', () => {
    // A function defined by clauses takes its arguments whole (the
    // exception to P3 of the parameter-binding model): the list matches the
    // clause `f(n)`, not `f(0)` for its first element.
    const ce = new ComputeEngine();
    expect(
      epsilValue(
        ce,
        'function f(0) { 1 }\nfunction f(n) { n * 2 }\nfunction g(n) { f(n) }\ng([0, 3])'
      )
    ).toBe('[0,6]');
    expect(epsilValue(ce, 'f([0, 3])')).toBe('[0,6]');
    expect(epsilValue(ce, 'map(f, [0, 3])')).toBe('[1,6]');
  });

  test('a program run again after the host replaced its helper', () => {
    const ce = new ComputeEngine();
    const items: MathJsonExpression = ['List', 1, 2, 3];
    const source: MathJsonExpression = [
      'Program',
      ['DefineFunction', 'k', ['Function', ['h', 'xs'], 'xs']],
      ['DefineFunction', 'h', ['Function', ['Mean', 'xs'], 'xs']],
      ['k', items],
    ];
    const program = ce.box(source);
    expect(program.evaluate().json).toBe(2);
    ce.assign('h', ce.box(['Function', ['Add', 'xs', 10], 'xs']));
    // The program adds its clause of `h` to the function of the host, and
    // `k` is derived again when the clause is installed.
    expect(program.evaluate().json).toBe(2);
    expect(ce.box(['h', items]).evaluate().json).toBe(2);
    expect(ce.box(source).evaluate().json).toBe(2);
  });

  test('the helper defined before the caller gives the same value', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Function', ['Add', 'xs', 10], 'xs']));
    expect(
      ce
        .box([
          'Program',
          ['DefineFunction', 'h', ['Function', ['Mean', 'xs'], 'xs']],
          ['DefineFunction', 'k', ['Function', ['h', 'xs'], 'xs']],
          ['k', ['List', 1, 2, 3]],
        ])
        .evaluate().json
    ).toBe(2);
  });
});
