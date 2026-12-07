import { ComputeEngine } from '../../../../src/compute-engine';
import { collectionElementType } from '../../../../src/common/type/utils';
import { isSubtype } from '../../../../src/common/type/subtype';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { expectTypeBetween } from '../../../utils';

const scopedEngine = new ComputeEngine();

beforeEach(() => scopedEngine.pushScope());
afterEach(() => scopedEngine.popScope());

/**
 * Honest result typing for list-broadcast numeric operators.
 * See docs/COLLECTIONS-MODEL.md.
 *
 * A broadcastable numeric operator applied to a finite indexed collection
 * produces a **List value**, so its declared `.type` must be a list/vector
 * type — not the scalar per-element type. Two paths produce that list:
 *
 * - `Add`/`Multiply` over a **tensor** operand are typed by their own handlers
 *   (they see the tensor directly, and the value goes through
 *   addTensors/mulTensors). Their declared type is the exact `vector<n>` and
 *   equals the evaluated type.
 * - Every other broadcastable operator over a collection (trig, log, special
 *   functions, `Negate`, logic, …) is lifted centrally in `boxed-function.ts`
 *   `type()` to a `list<R>`. Since §D6.1 (rank/shape-aware broadcast lift),
 *   a shape-known operand carries its dimension through: the declared type is
 *   the dimensioned `list<R^n>` (displayed `vector<R^n>` when R is `number`),
 *   which equals the evaluated type.
 */

const ce = new ComputeEngine();

/** Declared type is a collection (list/vector), never a bare scalar. */
function expectIsList(expr: Expression): void {
  expect(expr.type.matches('list<any>')).toBe(true);
  expect(expr.type.matches('number')).toBe(false);
  expect(expr.type.matches('boolean')).toBe(false);
}

/**
 * The declared `.type` is an honest description of the value: it is a list, and
 * the evaluated type is a subtype of (or equal to) the declared type — i.e.
 * they never disagree.
 */
function expectHonestBroadcast(expr: Expression): void {
  expectIsList(expr);
  const evaluated = expr.evaluate();
  if (evaluated.type.matches(expr.type.type)) return;
  // A literal result list cannot witness a RANGED declared cell type at
  // the type level — a literal's public type is its bare tier
  // (`|[-1, 2]|` evaluates to `[1, 2]`, cells `integer`, while the
  // declared cells are `real<0..>`). Judge each element by its
  // value-carrying literal type instead.
  const cell = collectionElementType(expr.type.type);
  expect(cell).toBeDefined();
  for (const el of evaluated.each())
    expect(isSubtype(el._literalType ?? el.type.type, cell!)).toBe(true);
}

describe('LIST-BROADCAST TYPING — tensor Add/Multiply (exact vector<n>)', () => {
  // Phase C representation unification: literal lists type honestly
  // (list<finite_…^dims>).
  // These operands box to BoxedTensors; the broadcast wrapper is skip-listed
  // for tensor Add/Multiply, so the honest list type comes from the operator's
  // own type handler and equals the evaluated type exactly.
  test.each([
    ['[1,2]·2 (parsed)', '[1,2]\\cdot 2', 'vector<integer^2>'],
    ['2·[1,2] (parsed)', '2\\cdot [1,2]', 'vector<integer^2>'],
  ])('%s → %s', (_label, latex, expected) => {
    const expr = ce.parse(latex);
    expect(expr.type.toString()).toBe(expected);
    expect(expr.type.toString()).toBe(expr.evaluate().type.toString());
  });

  test.each([
    // Scalar symbol folds into the cells: number cells, sound upper bound.
    ['Multiply(List, x)', ['Multiply', ['List', 0, 0, 1, 1], 'x'], 'vector<4>'],
    ['Multiply(2, List)', ['Multiply', 2, ['List', 1, 2]], 'vector<integer^2>'],
    ['Add(List, x)', ['Add', ['List', 1, 2], 'x'], 'vector<2>'],
    [
      'Add(List, List)',
      ['Add', ['List', 1, 2], ['List', 3, 4]],
      'vector<integer^2>',
    ],
  ])('%s → %s', (_label, mathjson, expected) => {
    const expr = ce.box(mathjson as any);
    expect(expr.type.toString()).toBe(expected);
    // Declared type does not disagree with the evaluated type: it is a subtype
    // of it. (Post Phase C, a symbol operand's declared element type can be
    // narrower than the evaluated one — e.g. Add([1,2], x) declares
    // vector<integer^2> and evaluates to vector<2> — so this is a
    // subtype relation, not string equality.)
    expect(expr.type.matches(expr.evaluate().type.type)).toBe(true);
  });

  test('the old `number | vector<2>` union artifact is gone', () => {
    const expr = ce.box(['Add', ['List', 1, 2], 'x']);
    expect(expr.type.toString()).not.toContain('|');
    // Scalar symbol folds into the cells: number cells, sound upper bound.
    expect(expr.type.toString()).toBe('vector<2>');
  });

  // Tycho item 67: the bare-list path was already precise, but wrapping the
  // list in a `Multiply`/`Divide` moved it off the single-tensor branch of
  // `addType` and onto a `widen(…)` that unioned the scalar sibling back in.
  // Nothing here is unbound and no symbol is involved in the last two rows —
  // the scalar arm was unreachable, and it broke consumers routing on
  // `type.matches('collection')` (union matching is all-members).
  // Scalar co-operands fold into the honest cell type (widened, sound):
  // integer scalars keep integer cells, `/10` makes them rational, a bare
  // symbol widens to `number` (displayed `vector<3>`).
  test.each([
    ['2·[1,2,3] + a', ['Add', ['Multiply', 2, ['List', 1, 2, 3]], 'a'], 'vector<3>'],
    ['1/10·[1,2,3] + 1', ['Add', ['Divide', ['List', 1, 2, 3], 10], 1], 'vector<rational^3>'],
    ['[1,2,3]/10 + a', ['Add', ['Divide', ['List', 1, 2, 3], 10], 'a'], 'vector<3>'],
  ])('%s → shaped vector, no scalar arm', (_label, mathjson, expected) => {
    const expr = ce.box(mathjson as any);
    expect(expr.type.toString()).toBe(expected);
    expect(expr.type.matches('collection')).toBe(true);
    expect(expr.type.matches('vector<3>')).toBe(true);
  });
});

// §D6.1 shape-aware lift: shape-known operands now yield dimensioned static types.
describe('LIST-BROADCAST TYPING — wrapper-lifted families (sound list<R>)', () => {
  // Phase C representation unification: literal lists type honestly
  // (list<finite_…^dims>).
  // For each: `.type` is a list (not a scalar), and the evaluated type is a
  // subtype of (or equal to) the declared type.
  test.each([
    ['Sin', ['Sin', ['List', 0, 1]], 'vector<2>'],
    ['Cos', ['Cos', ['List', 0, 1]], 'vector<2>'],
    ['Tan', ['Tan', ['List', 0, 1]], 'vector<2>'],
    ['Exp', ['Exp', ['List', 0, 1]], 'vector<2>'],
    ['Ln', ['Ln', ['List', 1, 2]], 'vector<2>'],
    ['Sqrt', ['Sqrt', ['List', 4, 9]], 'vector<2>'],
    ['Gamma (special fn)', ['Gamma', ['List', 1, 2]], 'vector<2>'],
    // The `Abs` cell is `(real<0..>) | signed_infinity`, not a bare `real`:
    // a broadcast cell reads its operand at the widened bare tier, and
    // `absFunctionType` carries the `+∞` an operand of unproven finiteness can
    // reach. The bound is therefore the non-negative range plus that pair.
    ['Abs', ['Abs', ['List', -1, 2]], 'vector<(real<0..>) | signed_infinity^2>'],
    ['Negate', ['Negate', ['List', 'a', 'b']], 'vector<2>'],
    ['Real (complex)', ['Real', ['List', 2, 3]], 'vector<real^2>'],
    ['Conjugate (complex)', ['Conjugate', ['List', 2, 3]], 'vector<integer^2>'],
    ['Round', ['Round', ['List', 1.2, 2.7]], 'vector<2>'],
  ])('%s → at least %s', (_label, mathjson, expected) => {
    const expr = ce.box(mathjson as any);
    // At least `expected`: the shape is the guard and the cell tier may
    // refine; the over-narrow direction is `expectHonestBroadcast` (the
    // evaluated type must be a subtype of the declared one).
    expectTypeBetween(expr, { atMost: expected });
    expectHonestBroadcast(expr);
  });

  test('Round(List) evaluated type is a subtype of the declared type', () => {
    // Since §D6.1 (rank/shape-aware broadcast lift), a shape-known operand's
    // declared type carries its dimension; the broadcast contract `evaluated ⊆
    // declared` holds and is what this test guards.
    const expr = ce.box(['Round', ['List', 1.2, 2.7]]);
    const evaluated = expr.evaluate();
    // At least `vector<2>` (the shape); the cell tier may refine.
    expectTypeBetween(expr, { atMost: 'vector<2>' });
    expect(evaluated.type.toString()).toBe('vector<integer^2>');
    expect(evaluated.type.matches(expr.type.type)).toBe(true);
  });

  test('symbolic broadcast: Sin(List(t,1)) is a list, not a scalar', () => {
    const expr = ce.box(['Sin', ['List', 't', 1]]);
    expectIsList(expr);
  });
});

// §D6.1 shape-aware lift: shape-known operands now yield dimensioned static types.
describe('LIST-BROADCAST TYPING — logic broadcast (list<boolean>)', () => {
  // Relational operators (Less/Greater/…) are NOT broadcastable yet — the
  // `list<boolean>` assertion for those belongs to the follow-on
  // desmos-list-filtering plan. Here we assert the wrapper handles a
  // broadcastable boolean-returning operator (And/Or/Not) correctly, which is
  // the type that plan will consume.
  test.each([
    ['Not(List)', ['Not', ['List', 'True', 'False']]],
    ['And(List, True)', ['And', ['List', 'True', 'False'], 'True']],
    ['Or(List, False)', ['Or', ['List', 'True', 'False'], 'False']],
  ])('%s → list<boolean>', (_label, mathjson) => {
    const expr = ce.box(mathjson as any);
    expect(expr.type.toString()).toBe('list<boolean^2>');
    // The declared type already carries the operand's shape (§D6.1): the
    // evaluated type equals the declared `list<boolean^2>` exactly.
    const evaluated = expr.evaluate();
    expect(evaluated.type.toString()).toBe('list<boolean^2>');
    expect(evaluated.type.matches(expr.type.type)).toBe(true);
  });
});

describe('LIST-BROADCAST TYPING — exactness / N stability', () => {
  test('declared list type is stable under .N()', () => {
    const sin = ce.box(['Sin', ['List', 0, 1]]);
    expect(sin.N().type.matches('list<any>')).toBe(true);

    // Phase C representation unification: literal lists type honestly
    // (list<finite_…^dims>).
    const mul = ce.box(['Multiply', ['List', 1, 2], 2]);
    expect(mul.type.toString()).toBe('vector<integer^2>');
    expect(mul.N().type.toString()).toBe('vector<integer^2>');
  });

  test('the type path does not evaluate (value is unchanged)', () => {
    const expr = ce.box(['Sin', ['List', 0, 1]]);
    // Touching `.type` must not mutate the (unevaluated) expression.
    void expr.type;
    expect(expr.operator).toBe('Sin');
    expect(expr.op1.operator).toBe('List');
  });
});

describe('LIST-BROADCAST TYPING — non-interference with scalars', () => {
  test.each([
    ['Sin(x)', ['Sin', 'x'], 'number'],
    ['Add(2, x)', ['Add', 2, 'x'], 'number'],
    ['Multiply(2, x)', ['Multiply', 2, 'x'], 'number'],
  ])('%s stays scalar %s', (_label, mathjson, expected) => {
    const expr = ce.box(mathjson as any);
    expect(expr.type.toString()).toBe(expected);
    expect(expr.type.matches('list<any>')).toBe(false);
  });

  test('numeric tuple (point) is not turned into a list', () => {
    // `2·(3,4)` scales the point component-wise; it stays a tuple.
    const expr = ce.box(['Multiply', 2, ['Tuple', 3, 4]]);
    expect(expr.type.matches('list<any>')).toBe(false);
    expect(expr.type.toString()).toContain('tuple');
  });
});

describe('`isValid` is DEEP through a tensor (Tycho item 67)', () => {
  // `BoxedTensor.isValid` used to return `true` unconditionally, so a list
  // whose every element was an `Error` still reported `isValid: true` — and
  // consumers use `isValid` as an admission gate before compiling/plotting.
  test('a broadcast that errors per element is invalid', () => {
    // A list that holds a point and a number, plus a number: the first
    // element is a point plus a number. (A point or a list of points plus a
    // number, or plus a list of numbers, is rejected when the expression is
    // created, so it does not reach the tensor. A list that holds a number
    // is not provably a list of points, so this sum is created.)
    const v = ce.box(['Add', ['List', ['Tuple', 1, 2], 3], 1]).evaluate();
    expect(v.op1.isValid).toBe(false);
    expect(v.isValid).toBe(false);
  });

  test('a directly embedded Error poisons the list', () => {
    expect(ce.box(['List', ['Error', "'oops'"], 2]).isValid).toBe(false);
  });

  test('well-formed tensors of every dtype stay valid', () => {
    // The numeric/bool fields cannot hold an `Error` by construction and keep
    // the O(1) answer; only `expression`-dtype tensors are scanned.
    expect(ce.box(['List', 1, 2, 3]).isValid).toBe(true);
    expect(ce.box(['List', ['List', 1, 2], ['List', 3, 4]]).isValid).toBe(true);
    expect(ce.box(['List', true, false]).isValid).toBe(true);
    expect(ce.box(['List', 'x', 'y']).isValid).toBe(true);
  });
});

describe('a union with a collection alternative is possibly-a-collection', () => {
  // A valueless `b: number | broadcastable<number>` may hold a list at
  // runtime, so element-wise arithmetic over it must produce a
  // `broadcastable<…>` result — the same answer the bare
  // `broadcastable<number>` declaration produces. Before
  // `isPossiblyCollectionTyped` looked inside unions, `2b` claimed the
  // scalar `number` while its value could be a list.
  test('2b types broadcastable<number> for the union spelling', () => {
    const ce = scopedEngine;
    ce.declare('b', 'number | broadcastable<number>');
    expect(ce.box(['Multiply', 2, 'b']).type.toString()).toBe(
      'broadcastable<number>'
    );
  });

  test('the type is honest for either runtime resolution', () => {
    const asList = new ComputeEngine();
    asList.declare('b', 'number | broadcastable<number>');
    asList.assign('b', asList.box(['List', 1, 2]));
    expect(asList.box(['Multiply', 2, 'b']).evaluate().toString()).toBe(
      '[2,4]'
    );

    const asScalar = new ComputeEngine();
    asScalar.declare('b', 'number | broadcastable<number>');
    asScalar.assign('b', asScalar.number(5));
    expect(asScalar.box(['Multiply', 2, 'b']).evaluate().toString()).toBe('10');
  });

  test('Abs of a list of integers has no infinite arm (CE-18)', () => {
    const ce = scopedEngine;
    expect(ce.box(['Abs', ['List', 1, 2]]).type.toString()).toBe(
      'list<integer<0..>^2>'
    );
    ce.declare('m', 'matrix<real^(2x2)>');
    expect(ce.box(['Abs', 'm']).type.toString()).toBe(
      'matrix<real<0..>^(2x2)>'
    );
    // A cell of unproven finiteness keeps the infinite arm
    ce.declare('u', 'list<number>');
    expect(ce.box(['Abs', 'u']).type.toString()).toContain('signed_infinity');
  });

  test('a scalar-only union and atomic branches do not trigger the lift', () => {
    const ce = new ComputeEngine();
    ce.declare('s', 'integer | rational');
    const st = ce.box(['Multiply', 2, 's']).type;
    expect(st.toString()).toBe('rational');
    expect(st.matches('number')).toBe(true);
    // A tuple branch is atomic under broadcast and does not count as the
    // collection alternative.
    const ce2 = new ComputeEngine();
    ce2.declare('t', 'number | tuple<number, number>');
    expect(
      ce2.box(['Multiply', 2, 't']).type.matches('broadcastable<number>')
    ).toBe(false);
  });
});

describe('Broadcast result types for rank and shape combinations', () => {
  beforeEach(() => ce.pushScope());
  afterEach(() => ce.popScope());

  test.each<[string, Record<string, [string, string]>, string, string]>([
    [
      'unknown-rank tensor and scalar',
      { T: ['tensor<integer>', '[[1,2],[3,4]]'] },
      'T < 3',
      'tensor<boolean>',
    ],
    [
      'union of ranks and scalar',
      { U: ['list<integer> | matrix<integer>', '[[1,2],[3,4]]'] },
      'U < 3',
      'tensor<boolean>',
    ],
    [
      'vector and matrix',
      {
        V: ['vector<integer>', '[1, 2]'],
        M: ['matrix<integer>', '[[1,2],[3,4]]'],
      },
      'V < M',
      'tensor<boolean>',
    ],
    [
      'unknown-rank tensor and ragged list',
      {
        T: ['tensor<integer>', '[1, 2]'],
        R: ['list<list<integer>>', '[[1], [2, 3]]'],
      },
      '\\operatorname{Mod}(T, R)',
      'list<list<any> | nan | real>',
    ],
    [
      'known ranks with a ragged list',
      {
        V: ['list<integer>', '[1, 2]'],
        R: ['list<list<integer>>', '[[1], [2, 3]]'],
      },
      '\\operatorname{Mod}(V, R)',
      'list<list<nan | real>>',
    ],
  ])('%s', (_label, declarations, latex, expected) => {
    for (const [name, [type, value]] of Object.entries(declarations)) {
      ce.declare(name, type);
      ce.assign(name, ce.parse(value));
    }
    const expr = ce.parse(latex);
    expect(expr.type.toString()).toBe(expected);
    expect(expr.evaluate().type.matches(expr.type)).toBe(true);
  });
});
