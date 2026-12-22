import { typeWithFacts } from '../../../src/compute-engine/boxed-expression/constraint-subject';
import { ComputeEngine } from '../../../src/compute-engine';
import { isFreeName } from '../../../src/compute-engine/boxed-expression/type-guards';

import '../../utils'; // For snapshot serializers

export const ce = new ComputeEngine();

ce.assume(ce.expr(['Equal', 'one', 1]));
ce.assume(ce.expr(['Greater', 'x', 4]));
ce.assume(ce.expr(['Element', 'm', ['Range', -Infinity, Infinity]]));
ce.assume(ce.expr(['Element', 'n', ['Range', 0, Infinity]]));
ce.assume(ce.expr(['Equal', 'o', 1]));
ce.assume(ce.expr(['Equal', 'p', 11]));
ce.assume(ce.expr(['Element', 'q', ['Range', -Infinity, 0]]));
ce.assume(ce.expr(['Element', 'r', ['Interval', ['Open', 0], Infinity]]));

ce.assume(ce.expr(['Greater', 's', 5]));
ce.assume(ce.expr(['Greater', 't', 0]));

// console.info([...ce.context!.dictionary!.symbols.keys()]);

// #18: Value Resolution from Equality Assumptions
// When `ce.assume(['Equal', 'one', 1])` is made, `ce.expr('one').evaluate()` should return `1`
describe('VALUE RESOLUTION FROM EQUALITY ASSUMPTIONS', () => {
  test(`one.value should be 1`, () => {
    expect(ce.expr('one').evaluate().json).toEqual(1);
  });

  test('the assumed value proves integer membership', () => {
    expect(ce.expr('one').isInteger).toBe(true);
  });

  test(`Equal(one, 1) should evaluate to True`, () => {
    expect(ce.expr(['Equal', 'one', 1]).evaluate().json).toEqual('True');
  });

  test(`Equal(o, 1) should evaluate to True`, () => {
    expect(ce.expr(['Equal', 'o', 1]).evaluate().json).toEqual('True');
  });

  test(`NotEqual(one, 1) should evaluate to False`, () => {
    expect(ce.expr(['NotEqual', 'one', 1]).evaluate().json).toEqual('False');
  });

  test(`Equal(one, 0) should evaluate to False`, () => {
    expect(ce.expr(['Equal', 'one', 0]).evaluate().json).toEqual('False');
  });
});

// #19: Inequality Evaluation Using Assumptions
// When `x > 4` is assumed, `['Greater', 'x', 0]` should evaluate to True
describe('INEQUALITY EVALUATION USING ASSUMPTIONS', () => {
  test(`Greater(x, 0) should be True (x > 4 assumed)`, () => {
    expect(ce.expr(['Greater', 'x', 0]).evaluate().json).toEqual('True');
  });

  test(`Less(x, 0) should be False (x > 4 assumed)`, () => {
    expect(ce.expr(['Less', 'x', 0]).evaluate().json).toEqual('False');
  });

  test(`Greater(t, 0) should be True (t > 0 assumed)`, () => {
    expect(ce.expr(['Greater', 't', 0]).evaluate().json).toEqual('True');
  });

  test(`Greater(one, 0) should be True (one = 1 assumed)`, () => {
    expect(ce.expr(['Greater', 'one', 0]).evaluate().json).toEqual('True');
  });

  test(`Less(one, 0) should be False (one = 1 assumed)`, () => {
    expect(ce.expr(['Less', 'one', 0]).evaluate().json).toEqual('False');
  });

  test(`GreaterEqual(one, 1) should be True`, () => {
    expect(ce.expr(['GreaterEqual', 'one', 1]).evaluate().json).toEqual('True');
  });
});

// #20: Tautology and Contradiction Detection
// ce.assume() should return 'tautology' for redundant assumptions and 'contradiction' for conflicting ones
describe('TAUTOLOGY AND CONTRADICTION DETECTION', () => {
  // `one = 1` is already asserted about this very definition, so re-asserting
  // it states nothing new: it is a tautology and records nothing. (The
  // value-blindness shield still applies — it is what makes the second
  // assertion reach the store at all instead of folding to `1 = 1` — but the
  // duplicate is then recognized against the assertions already recorded, not
  // against the value.)
  test(`assuming one = 1 again is a tautology`, () => {
    expect(ce.assume(ce.expr(['Equal', 'one', 1]))).toEqual('tautology');
  });

  test(`assuming one < 0 should return contradiction (one = 1)`, () => {
    expect(ce.assume(ce.expr(['Less', 'one', 0]))).toEqual('contradiction');
  });

  test(`assuming x < 0 should return contradiction (x > 4)`, () => {
    expect(ce.assume(ce.expr(['Less', 'x', 0]))).toEqual('contradiction');
  });

  test(`assuming x > 0 should return tautology (x > 4 implies x > 0)`, () => {
    expect(ce.assume(ce.expr(['Greater', 'x', 0]))).toEqual('tautology');
  });
});

// Facts contribute bounds and membership to proof queries.
describe('TYPE EVIDENCE FROM ASSUMPTIONS', () => {
  test(`x has proof type real<4<..> (x > 4 assumed)`, () => {
    expect(typeWithFacts(ce.expr('x')).toString()).toBe('real<4<..>');
    expect(typeWithFacts(ce.expr('x')).matches('real')).toBe(true);
  });

  test(`s has proof type real<5<..> (s > 5 assumed)`, () => {
    expect(typeWithFacts(ce.expr('s')).toString()).toBe('real<5<..>');
  });

  test(`t has proof type real<0<..> (t > 0 assumed)`, () => {
    // The zero bound is exact: the range plus the zero exclusion.
    expect(typeWithFacts(ce.expr('t')).toString()).toBe('real<0<..>');
  });

  test(`one has proof type integer (one = 1 assumed)`, () => {
    expect(typeWithFacts(ce.expr('one')).toString()).toBe('integer');
  });

  test(`o has proof type integer (o = 1 assumed)`, () => {
    expect(typeWithFacts(ce.expr('o')).toString()).toBe('integer');
  });

  test(`p has proof type integer (p = 11 assumed)`, () => {
    expect(typeWithFacts(ce.expr('p')).toString()).toBe('integer');
  });

  // A `Range` holds integers only, so membership in a range gives an integer
  // type with the bounds of the range. An unbounded range gives `integer`.
  test(`m has proof type integer (m ∈ Range(-∞, ∞) assumed)`, () => {
    expect(typeWithFacts(ce.expr('m')).toString()).toBe('integer');
    expect(ce.expr('m').isInteger).toBe(true);
  });

  test(`n has proof type integer<0..> (n ∈ Range(0, ∞) assumed)`, () => {
    expect(typeWithFacts(ce.expr('n')).toString()).toBe('integer<0..>');
  });

  test(`q has proof type integer<..0> (q ∈ Range(-∞, 0) assumed)`, () => {
    expect(typeWithFacts(ce.expr('q')).toString()).toBe('integer<..0>');
  });

  // An `Interval` holds reals. The open lower bound 0 is exact: the range
  // plus the zero exclusion.
  test(`r has proof type real<0<..> (r ∈ Interval(Open(0), ∞) assumed)`, () => {
    expect(typeWithFacts(ce.expr('r')).toString()).toBe('real<0<..>');
  });
});

describe('saved expressions keep their static types when facts change', () => {
  test.each(['Gamma', 'Factorial'])(
    '%s(sqrt(x)) is provably real while x > 0',
    (head) => {
      const ce = new ComputeEngine();
      ce.declare('x', 'real');
      const value = ce.box([head, ['Sqrt', 'x']]);
      const membership = ce.box(['Element', value, 'RealNumbers']);
      expect(value.type.toString()).toBe('number');
      expect(ce.verify(membership).value).toBeUndefined();

      expect(ce.assume(ce.box(['Greater', 'x', 0]))).toBe('ok');
      expect(value.type.toString()).toBe('number');
      expect(ce.verify(membership).value).toBe(true);
      ce.forget('x');
      expect(ce.verify(membership).value).toBeUndefined();
    }
  );

  test.each([
    ['Sqrt', 'Greater'],
    ['Negate', 'Less'],
  ])('the sign used to prove Gamma(%s(x)) real follows the binding', (op, relation) => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const gammaIsReal = () =>
      ce.box(['Element', ['Gamma', [op, 'x']], 'RealNumbers']);
    const outer = gammaIsReal();
    expect(ce.assume(ce.box([relation, 'x', 0]))).toBe('ok');
    expect(ce.verify(outer).value).toBe(true);

    ce.pushScope();
    try {
      ce.declare('x', 'real');
      const inner = gammaIsReal();
      expect(ce.verify(inner).value).toBeUndefined();
      expect(ce.verify(outer).value).toBe(true);
    } finally {
      ce.popScope();
    }
    expect(ce.verify(outer).value).toBe(true);
  });

  test('membership, equality and contradiction remain live until forget', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const x = ce.box('x');
    const sum = ce.box(['Add', 'x', 1]);
    const sumIsInteger = ce.box(['Element', sum, 'Integers']);
    const member = ce.box(['Element', 'x', 'Integers']);
    expect(sum.type.toString()).toBe('real');
    expect(ce.assume(member)).toBe('ok');
    expect(x.type.toString()).toBe('real');
    expect(x.isInteger).toBe(true);
    expect(ce.verify(member).value).toBe(true);
    expect(ce.verify(sumIsInteger).value).toBe(true);
    expect(ce.assume(ce.box(['Equal', 'x', 3]))).toBe('ok');
    expect(ce.assume(ce.box(['Equal', 'x', 4]))).toBe('contradiction');
    expect(sum.type.toString()).toBe('real');
    expect(x.evaluate().json).toBe(3);
    ce.forget('x');
    expect(x.type.toString()).toBe('real');
    expect(sum.type.toString()).toBe('real');
    expect(x.isInteger).toBeUndefined();
    expect(ce.verify(sumIsInteger).value).toBeUndefined();
    expect(x.evaluate().json).toBe('x');
  });
});

describe('SIGN FROM RANGE AND INTERVAL ASSUMPTIONS', () => {
  test(`m ∈ Range(-∞, ∞) gives no sign`, () => {
    expect(ce.expr(['GreaterEqual', 'm', 0]).evaluate().json).toEqual([
      'LessEqual',
      0,
      'm',
    ]);
  });

  test(`n ∈ Range(0, ∞): n ≥ 0 is True and n < 0 is False`, () => {
    expect(ce.expr('n').isNonNegative).toBe(true);
    expect(ce.expr(['GreaterEqual', 'n', 0]).evaluate().json).toEqual('True');
    expect(ce.expr(['Less', 'n', 0]).evaluate().json).toEqual('False');
  });

  test(`q ∈ Range(-∞, 0): q ≤ 0 is True and q > 0 is False`, () => {
    expect(ce.expr('q').isNonPositive).toBe(true);
    expect(ce.expr(['LessEqual', 'q', 0]).evaluate().json).toEqual('True');
    expect(ce.expr(['Greater', 'q', 0]).evaluate().json).toEqual('False');
  });

  test(`r ∈ Interval(Open(0), ∞): r > 0 is True and r ≤ 0 is False`, () => {
    expect(ce.expr('r').isPositive).toBe(true);
    expect(ce.expr(['Greater', 'r', 0]).evaluate().json).toEqual('True');
    expect(ce.expr(['LessEqual', 'r', 0]).evaluate().json).toEqual('False');
  });

  test(`the sign simplifies Sqrt(n^2), |q| and |r|`, () => {
    expect(ce.expr(['Sqrt', ['Power', 'n', 2]]).simplify().json).toEqual('n');
    expect(ce.expr(['Abs', 'q']).simplify().json).toEqual(['Negate', 'q']);
    expect(ce.expr(['Abs', 'r']).simplify().json).toEqual('r');
  });
});

// Tests for assumption-based simplification (Issue #8 from TODO.md) - IMPLEMENTED
describe('ASSUMPTION-BASED SIMPLIFICATION', () => {
  test('sqrt(x^2) simplifies to x when x > 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 0'));
    expect(ce.parse('\\sqrt{x^2}').simplify().latex).toBe('x');
  });

  test('sqrt(x^2) simplifies to x when x >= 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\ge 0'));
    expect(ce.parse('\\sqrt{x^2}').simplify().latex).toBe('x');
  });

  test('sqrt(x^2) simplifies to -x when x < 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x < 0'));
    expect(ce.parse('\\sqrt{x^2}').simplify().latex).toBe('-x');
  });

  test('sqrt(x^2) simplifies to -x when x <= 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\le 0'));
    expect(ce.parse('\\sqrt{x^2}').simplify().latex).toBe('-x');
  });

  test('sqrt(x^2) returns |x| without assumptions', () => {
    const ce = new ComputeEngine();
    expect(ce.parse('\\sqrt{x^2}').simplify().latex).toBe('\\left|x\\right|');
  });

  test('|x| simplifies to x when x > 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 0'));
    expect(ce.parse('|x|').simplify().latex).toBe('x');
  });

  test('|x| simplifies to x when x >= 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\ge 0'));
    expect(ce.parse('|x|').simplify().latex).toBe('x');
  });

  test('|x| simplifies to -x when x < 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x < 0'));
    expect(ce.parse('|x|').simplify().latex).toBe('-x');
  });

  test('|x| simplifies to -x when x <= 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\le 0'));
    expect(ce.parse('|x|').simplify().latex).toBe('-x');
  });

  test('fourth root of x^4 simplifies to x when x > 0', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 0'));
    expect(ce.parse('\\sqrt[4]{x^4}').simplify().latex).toBe('x');
  });

  test('isPositive returns true when x > 0 is assumed', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 0'));
    expect(ce.expr('x').isPositive).toBe(true);
    expect(ce.expr('x').isNonNegative).toBe(true);
    expect(ce.expr('x').isNegative).toBe(false);
  });

  test('isNegative returns true when x < 0 is assumed', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x < 0'));
    expect(ce.expr('x').isNegative).toBe(true);
    expect(ce.expr('x').isNonPositive).toBe(true);
    expect(ce.expr('x').isPositive).toBe(false);
  });

  test('isNonNegative returns true when x >= 0 is assumed', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\ge 0'));
    expect(ce.expr('x').isNonNegative).toBe(true);
    // Could be zero, so not strictly positive
    expect(ce.expr('x').isPositive).toBe(undefined);
  });

  test('isNonPositive returns true when x <= 0 is assumed', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\le 0'));
    expect(ce.expr('x').isNonPositive).toBe(true);
    // Could be zero, so not strictly negative
    expect(ce.expr('x').isNegative).toBe(undefined);
  });

  test('assumptions do not leak between engine instances', () => {
    const ce1 = new ComputeEngine();
    ce1.assume(ce1.parse('x > 0'));

    const ce2 = new ComputeEngine();
    // x should have unknown sign in ce2
    expect(ce2.parse('\\sqrt{x^2}').simplify().latex).toBe('\\left|x\\right|');
    expect(ce2.expr('x').isPositive).toBe(undefined);
  });
});

describe('CHAINED INEQUALITY ASSUMPTIONS (P1-2)', () => {
  test('assume(0 < x < 1) establishes BOTH bounds', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('0 < x < 1'))).toBe('ok');
    // Both links of the chain must be established, not just the first pair.
    expect(ce.verify(ce.expr(['Greater', 'x', 0])).value).toBe(true);
    expect(ce.verify(ce.expr(['Less', 'x', 1])).value).toBe(true);
  });

  test('assume(1 <= y <= 3) establishes both (non-strict) bounds', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('1 \\le y \\le 3'))).toBe('ok');
    expect(ce.verify(ce.expr(['GreaterEqual', 'y', 1])).value).toBe(true);
    expect(ce.verify(ce.expr(['LessEqual', 'y', 3])).value).toBe(true);
  });

  test('a self-contradictory chain reports a contradiction', () => {
    const ce = new ComputeEngine();
    // 5 < z < 1 has no solution: the second link contradicts the first.
    expect(ce.assume(ce.parse('5 < z < 1'))).toBe('contradiction');
  });
});

describe('MULTI-ROOT EQUALITY ASSUMPTIONS (P1-3)', () => {
  test('assume(x^2 = 4) is ok (not a contradiction)', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('x^2 = 4'))).toBe('ok');
  });

  test('a multi-root equation does not bind the symbol to a List value', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x^2 = 4'));
    // x is not uniquely determined by x^2 = 4, so it stays symbolic rather
    // than evaluating to the list of roots List(2, -2).
    expect(ce.expr('x').evaluate().json).toBe('x');
    expect(ce.expr(['Add', 'x', 1]).evaluate().json).toEqual(['Add', 'x', 1]);
    // The equation is recorded, so verifying it succeeds.
    expect(ce.verify(ce.parse('x^2 = 4')).value).toBe(true);
  });

  test('a single-root equation still binds the symbol to its value', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('2x = 6'))).toBe('ok');
    expect(ce.expr('x').evaluate().json).toBe(3);
  });

  test('a root incompatible with an explicit type is a contradiction', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'imaginary');
    // Roots of x^2 = 4 are ±2 (real), incompatible with an imaginary x.
    expect(ce.assume(ce.parse('x^2 = 4'))).toBe('contradiction');
  });
});

describe('SCOPED INEQUALITY TYPE REFINEMENT DOES NOT LEAK (P1-6)', () => {
  test('assume(x>0) in a pushed scope does not refine x in the outer scope', () => {
    const ce = new ComputeEngine();
    // Reference x in the outer scope so it is auto-declared there (inferred,
    // unknown type). Historically this was the def that leaked.
    expect(ce.expr('x').type.toString()).toBe('unknown');

    ce.pushScope();
    ce.assume(ce.parse('x > 0'));
    // In-scope, the refinement is visible (the proven range, since the
    // §5.8 A2 change — previously bare `real`)…
    expect(typeWithFacts(ce.expr('x')).toString()).toBe('real<0<..>');
    ce.popScope();

    // After popping, the outer-scope type refinement must be gone.
    expect(ce.expr('x').type.toString()).toBe('unknown');
    expect(ce.expr('x').isExtendedReal).toBe(undefined);
  });

  test('membership refinement in a pushed scope does not leak either', () => {
    const ce = new ComputeEngine();
    expect(ce.expr('w').type.toString()).toBe('unknown');

    ce.pushScope();
    ce.assume(ce.expr(['Element', 'w', 'Integers']));
    expect(typeWithFacts(ce.expr('w')).matches('integer')).toBe(true);
    ce.popScope();

    expect(ce.expr('w').type.toString()).toBe('unknown');
  });
});

describe('SIGN PATH CONVERGES ON FACT INDEX (Perf P2-3 / SYM P2-7)', () => {
  test('n ∈ Range(1, 10): isPositive agrees with verify(n > 0)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Element', 'n', ['Range', 1, 10]]));
    // Historically verify said `true` but the symbol sign said `undefined`.
    expect(ce.verify(ce.box(['Greater', 'n', 0])).value).toBe(true);
    expect(ce.box('n').isPositive).toBe(true);
  });

  test('bounds are sharper than the legacy scan (lower bound 1 ⇒ positive)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('n \\geq 1'));
    expect(ce.box('n').isPositive).toBe(true);
  });

  test('legacy symbolic multi-term inference is preserved (superset)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('y \\geq 0'));
    ce.assume(ce.box(['Less', ['Add', 'x', 'y'], 0])); // x + y < 0, y ≥ 0
    expect(ce.box('x').isNegative).toBe(true);
  });

  test('x ≥ 0 together with x ≠ 0 sharpens to positive', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\geq 0'));
    ce.assume(ce.box(['NotEqual', 'x', 0]));
    expect(ce.box('x').isPositive).toBe(true);
  });

  test('unconstrained sign stays undefined (fail closed)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 4'));
    expect(ce.box('unrelated').isPositive).toBe(undefined);
  });

  // Non-timing perf guard: many assumptions must not make a bounded-symbol
  // sign query slow (the FactIndex is O(1) after building, vs. the O(N) scan).
  test('sign queries stay fast under many assumptions', () => {
    const ce = new ComputeEngine();
    for (let i = 0; i < 200; i++) ce.assume(ce.box(['Greater', `v${i}`, 0]));
    const sym = ce.box('v100');
    const t0 = performance.now();
    for (let i = 0; i < 1000; i++) expect(sym.isPositive).toBe(true);
    const elapsed = performance.now() - t0;
    // Extremely generous threshold: the linear scan took ~30ms+ here; the
    // indexed path is several times faster. Guards against a regression to a
    // per-query full scan without being flaky on slow CI. The time depends on
    // the load of the machine, so the limit is asserted only in a
    // `CE_PERF=1` run. The sign checks in the loop do not depend on time.
    if (process.env.CE_PERF === '1') expect(elapsed).toBeLessThan(500);
  });
});

describe('BOUNDS REACH eq()/cmp() (SYM P2-8 / CORRECTNESS P2-14)', () => {
  test('assume(x > 0) discharges x ≠ 0 in verify()', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > 0'));
    expect(ce.verify(ce.box(['NotEqual', 'x', 0])).value).toBe(true);
    expect(ce.box('x').isEqual(0)).toBe(false);
  });

  test('assume(w > 4) refutes w = 2', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('w > 4'));
    expect(ce.box('w').isEqual(2)).toBe(false);
  });

  test('bounded-symbol vs bounded-symbol ordering', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('s > 4'));
    ce.assume(ce.parse('t < 1'));
    expect(ce.box('s').isGreater(ce.box('t'))).toBe(true);
    expect(ce.box('t').isLess(ce.box('s'))).toBe(true);
    expect(ce.box(['Greater', 's', 't']).evaluate().symbol).toBe('True');
  });

  test('overlapping symbol bounds stay undefined (fail closed)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('s > 0'));
    ce.assume(ce.parse('t > 0'));
    expect(ce.box('s').isGreater(ce.box('t'))).toBe(undefined);
    expect(ce.box('s').isEqual(ce.box('t'))).toBe(undefined);
  });
});

describe('CONJUNCTION ATOMICITY (SYM P2-9)', () => {
  test('a contradictory And leaves no residue', () => {
    const ce = new ComputeEngine();
    const r = ce.assume(ce.box(['And', ['Greater', 'p', 0], ['Less', 'p', -5]]));
    expect(r).toBe('contradiction');
    // The first conjunct must NOT have been applied.
    expect(ce.box('p').isPositive).toBe(undefined);
    expect(ce.box('p').sgn).toBe(undefined);
  });

  test('a consistent And still applies every conjunct', () => {
    const ce = new ComputeEngine();
    const r = ce.assume(ce.box(['And', ['Greater', 'a', 0], ['Less', 'b', 10]]));
    expect(r).toBe('ok');
    expect(ce.box('a').isPositive).toBe(true);
    expect(ce.box('b').isLess(10)).toBe(true);
  });
});

describe('A ROLLED-BACK assume() LEAVES THE SCOPE AS IT FOUND IT', () => {
  // A rollback gives back only the bindings the `assume()` call itself
  // created: the names the scope did not already bind when the call was
  // entered. `ce.parse()` and `ce.box()` declare no name, so a predicate
  // parsed first leaves no binding, and a binding the caller declared
  // before the call is the caller's: the rollback must leave it alone.
  test('MathJSON route: no residual declaration', () => {
    const ce = new ComputeEngine();
    // The predicate is boxed INSIDE assume(), so `p` is the call's own.
    expect(ce.assume(['And', ['Greater', 'p', 0], ['Less', 'p', -5]])).toBe(
      'contradiction'
    );
    expect(ce.lookupDefinition('p')).toBeUndefined();
  });

  test('pre-parsed route: no residual declaration', () => {
    const ce = new ComputeEngine();
    // `ce.parse()` declares no name, so the rollback leaves exactly what a
    // bare `ce.parse('p > 0')` leaves: no binding for `p`.
    const parsed = ce.parse('p > 0 \\land p < -5');
    expect(ce.lookupDefinition('p')).toBeUndefined();

    expect(ce.assume(parsed)).toBe('contradiction');

    expect(ce.lookupDefinition('p')).toBeUndefined();
    // No type the assumption left behind...
    expect(ce.box('p').type.isUnknown).toBe(true);
    // ...and the refuted bound is not in force.
    expect(ce.box('p').isPositive).toBe(undefined);
  });

  test('a binding the caller made before the call keeps its identity', () => {
    // The caller holds an expression that points at the empty placeholder
    // it declared. A rollback that disposed and unbound it would leave that
    // expression pointing at a dead definition, and a later `ce.box('x')`
    // would resolve to a different one.
    const ce = new ComputeEngine();
    ce.declare('x', 'unknown');
    const x = ce.box('x');
    const heldDef = x.valueDefinition;
    expect(heldDef).toBeDefined();

    expect(ce.assume(['And', ['Greater', 'x', 0], ['Less', 'x', -5]])).toBe(
      'contradiction'
    );

    expect(heldDef!.disposed).toBe(false);
    expect(x.valueDefinition).toBe(heldDef);
    expect(ce.box('x').valueDefinition).toBe(heldDef);
    expect(
      (ce.lookupDefinition('x') as { value: unknown } | undefined)?.value
    ).toBe(heldDef);
  });

  test('string route: no residual declaration', () => {
    const ce = new ComputeEngine();
    expect(ce.assume('p > 0 \\land p < -5')).toBe('contradiction');
    expect(ce.lookupDefinition('p')).toBeUndefined();
  });

  test('a declaration the user made survives the rollback', () => {
    // Only an EMPTY placeholder is claimed: an explicit declaration is a
    // contract the assumption never had the right to remove.
    const ce = new ComputeEngine();
    ce.declare('p', 'real');
    expect(ce.assume('p > 0 \\land p < -5')).toBe('contradiction');
    expect(ce.lookupDefinition('p')).toBeDefined();
    expect(ce.box('p').type.toString()).toBe('real');
  });

  test('a successful assume keeps the binding it needed', () => {
    const ce = new ComputeEngine();
    expect(ce.assume('p > 0')).toBe('ok');
    expect(ce.lookupDefinition('p')).toBeDefined();
    expect(ce.box('p').isPositive).toBe(true);
  });
});

describe('A REFUSED CONJUNCT LEAVES NO STALE DEFINITION BEHIND', () => {
  // `Foo(y)` is not a predicate, so it is dropped and the binding it alone
  // introduced is discarded — the definition is DISPOSED. The next conjunct
  // mentions `y` again and gets a FRESH definition, so the fact recorded for
  // it must be about that one: the fact expression and the subject recorded
  // with it have to name the same definition.
  //
  // The predicate is passed as MathJSON, not pre-boxed: only a binding the
  // `assume()` call itself created is ever discarded.
  //
  // A `y` node of a stored fact is either bound to the live definition or a
  // free name, which has no definition of its own and resolves by name.
  test('the surviving conjunct is recorded against the live definition', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(['And', ['Foo', 'y'], ['Greater', 'y', 3]])).toBe(
      'not-a-predicate'
    );

    const def = ce.lookupDefinition('y');
    expect(def).toBeDefined();
    const live = (def as { value: { disposed: boolean } }).value;
    expect(live.disposed).toBe(false);

    // Every symbol node of every stored fact resolves to a live definition.
    for (const [fact] of ce.context.assumptions) {
      const visit = (expr: typeof fact): void => {
        if (expr.symbol === 'y') {
          if (expr.valueDefinition === undefined)
            expect(isFreeName(expr)).toBe(true);
          else expect(expr.valueDefinition).toBe(live);
        }
        for (const op of expr.ops ?? []) visit(op);
      };
      visit(fact);
    }

    // ...and the bound the fact carries reaches the symbol.
    expect(ce.box('y').isGreater(3)).toBe(true);
  });
});

describe('NO-ARG forget() UNDOES ASSUMED VALUES (SYM P2-10)', () => {
  test('assume(x = 5) is undone by a no-arg forget()', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x = 5'));
    expect(ce.box('x').evaluate().json).toBe(5);
    ce.forget();
    expect(ce.box('x').evaluate().json).toBe('x');
  });

  test('a user assign() survives a no-arg forget()', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 7);
    ce.forget();
    expect(ce.box('y').evaluate().json).toBe(7);
  });

  test('a user declared type survives; only the assumed value is cleared', () => {
    const ce = new ComputeEngine();
    ce.declare('z', 'real');
    ce.assume(ce.parse('z = 3'));
    ce.forget();
    expect(ce.box('z').evaluate().json).toBe('z');
    expect(ce.box('z').type.toString()).toBe('real');
  });
});

describe('domainToType SIGNED-SET COVERAGE (SYM P2-11)', () => {
  test('PositiveIntegers ⇒ integer and positive', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Element', 'k', 'PositiveIntegers']));
    expect(ce.box('k').isInteger).toBe(true);
    expect(ce.box('k').isPositive).toBe(true);
  });

  test('NegativeIntegers ⇒ integer and negative', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Element', 'g', 'NegativeIntegers']));
    expect(ce.box('g').isInteger).toBe(true);
    expect(ce.box('g').isNegative).toBe(true);
  });

  test('NonNegativeIntegers ⇒ integer and non-negative', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Element', 'h', 'NonNegativeIntegers']));
    expect(ce.box('h').isInteger).toBe(true);
    expect(ce.box('h').isNonNegative).toBe(true);
  });

  test('PositiveNumbers ⇒ real and positive', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Element', 'u', 'PositiveNumbers']));
    expect(typeWithFacts(ce.box('u')).matches('real')).toBe(true);
    expect(ce.box('u').isPositive).toBe(true);
  });

  test('NonPositiveNumbers ⇒ real and non-positive', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Element', 'v', 'NonPositiveNumbers']));
    expect(typeWithFacts(ce.box('v')).matches('real')).toBe(true);
    expect(ce.box('v').isNonPositive).toBe(true);
  });

  test('a signed-set membership can still be contradicted', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.box(['Element', 'm', 'PositiveIntegers']))).toBe('ok');
    expect(ce.assume(ce.parse('m < 0'))).toBe('contradiction');
  });
});

describe('AN EXTENDED NUMBER SET PROVES ITS TIER', () => {
  // The extended sets add the infinite values to the finite tier. An
  // assumption of membership in one of them refines the type of the symbol
  // as the finite sets do.
  test.each([
    ['ExtendedRealNumbers', 'real | signed_infinity'],
    ['ExtendedRationalNumbers', 'rational | signed_infinity'],
    ['ExtendedIntegers', 'integer | signed_infinity'],
    ['ExtendedComplexNumbers', 'complex | infinity'],
  ])('t ∈ %s ⇒ %s', (set, type) => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.box(['Element', 't', set]))).toBe('ok');
    expect(typeWithFacts(ce.box('t')).toString()).toBe(type);
    expect(ce.box('t').isNumber).toBe(true);
    expect(ce.box(['Element', 't', set]).evaluate().symbol).toBe('True');
  });

  test('an extended real is not proven finite', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Element', 't', 'ExtendedRealNumbers']));
    expect(ce.box('t').isFinite).toBeUndefined();
    expect(ce.box(['Element', 't', 'RealNumbers']).evaluate().symbol).not.toBe(
      'True'
    );
  });
});

describe('A UNION OF RANGES OR INTERVALS PROVES A TIER', () => {
  // A union yields a disjunction of bounds, which the fact layer does not
  // represent, so only the tier reaches the reader. The set must be recorded
  // in the form that tier was read from: evaluating a union of SMALL finite
  // ranges materializes it into a finite set literal, which proves nothing.
  test('a union of finite ranges proves integer', () => {
    const ce = new ComputeEngine();
    expect(
      ce.assume(
        ce.box(['Element', 'm', ['Union', ['Range', 1, 3], ['Range', 5, 7]]])
      )
    ).toBe('ok');
    expect(typeWithFacts(ce.box('m')).toString()).toBe('integer');
    expect(ce.box('m').isInteger).toBe(true);
  });

  test('a union of ranges too large to materialize proves integer too', () => {
    const ce = new ComputeEngine();
    expect(
      ce.assume(
        ce.box([
          'Element',
          'm',
          ['Union', ['Range', 1, 1000], ['Range', 5000, 6000]],
        ])
      )
    ).toBe('ok');
    expect(typeWithFacts(ce.box('m')).toString()).toBe('integer');
  });

  test('an exclusion from a union of ranges still proves integer', () => {
    // Removing elements never adds any, so the base of a `SetMinus` proves
    // the tier: `x ∈ S ∖ T` implies `x ∈ S`. The exclusion is kept as its own
    // disequality fact.
    const ce = new ComputeEngine();
    expect(
      ce.assume(
        ce.box([
          'Element',
          'm',
          [
            'SetMinus',
            ['Union', ['Range', 1, 3], ['Range', 5, 7]],
            ['Set', 2],
          ],
        ])
      )
    ).toBe('ok');
    expect(typeWithFacts(ce.box('m')).toString()).toBe('integer');
    expect(ce.box('m').isInteger).toBe(true);
    expect(ce.box(['Equal', 'm', 2]).evaluate().json).toBe('False');
  });

  test('a union with an interval proves real', () => {
    const ce = new ComputeEngine();
    expect(
      ce.assume(
        ce.box([
          'Element',
          'm',
          ['Union', ['Interval', 1, 3], ['Interval', 5, 7]],
        ])
      )
    ).toBe('ok');
    expect(typeWithFacts(ce.box('m')).toString()).toBe('real');
  });
});

describe('TRANSITIVE-CHAIN INEQUALITY REASONING (Wester 21/22)', () => {
  test('antisymmetric ≥-cycle: x≥y, y≥z, z≥x ⇒ x = z (Wester 21)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\geq y'));
    ce.assume(ce.parse('y \\geq z'));
    ce.assume(ce.parse('z \\geq x'));
    expect(ce.parse('x = z').evaluate().json).toBe('True');
    expect(ce.parse('x = y').evaluate().json).toBe('True');
  });

  test('a ≥-chain without a back-edge does NOT prove equality', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x \\geq y'));
    ce.assume(ce.parse('y \\geq z'));
    // x ≥ z is entailed, but x = z is NOT (they could be strictly ordered).
    expect(ce.parse('x \\geq z').evaluate().json).toBe('True');
    expect(ce.parse('x = z').evaluate().json).toEqual(['Equal', 'x', 'z']);
  });

  test('length-3 transitive ≥-chain: a≥b≥c≥d ⇒ a ≥ d', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('a \\geq b'));
    ce.assume(ce.parse('b \\geq c'));
    ce.assume(ce.parse('c \\geq d'));
    expect(ce.parse('a \\geq d').evaluate().json).toBe('True');
    // Only non-strict links, so a > d and a = d stay undecided.
    expect(ce.parse('a > d').evaluate().json).toEqual(['Less', 'd', 'a']);
    expect(ce.parse('a = d').evaluate().json).toEqual(['Equal', 'a', 'd']);
  });

  test('strict transitive chain: p>q>r ⇒ p > r (and p ≠ r)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('p > q'));
    ce.assume(ce.parse('q > r'));
    expect(ce.parse('p > r').evaluate().json).toBe('True');
    expect(ce.parse('p = r').evaluate().json).toBe('False');
  });

  test('squaring monotonicity: x>y>0 ⇒ 2x^2 > 2y^2 (Wester 22)', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > y'));
    ce.assume(ce.parse('y > 0'));
    expect(ce.parse('2x^2 > 2y^2').evaluate().json).toBe('True');
    expect(ce.parse('x^2 > y^2').evaluate().json).toBe('True');
  });

  test('squaring monotonicity needs positivity: x>y alone does NOT give x^2>y^2', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x > y'));
    // Without y > 0, the sign of x+y is unknown, so x^2 > y^2 stays inert.
    expect(ce.parse('2x^2 > 2y^2').evaluate().json).toEqual([
      'Less',
      ['Multiply', 2, ['Power', 'y', 2]],
      ['Multiply', 2, ['Power', 'x', 2]],
    ]);
  });
});

// Value-blindness shield in assume() (ARCHITECTURE.md, "Bound variables, free
// symbols, and assigned values"; ratified 2026-07-24). A predicate mentioning
// an assigned, non-constant symbol must not fold through that symbol's value
// before the assumption system can record it.
describe('ASSUME VALUE-BLINDNESS (SHIELD + RECORD)', () => {
  test('assign-then-assume records the fact value-blind', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    expect(ce.assume(ce.parse('w > 0'))).toBe('ok');
    expect(ce.parse('|w|').simplify().json).toBe('w');
    expect(ce.parse('\\sqrt{w^2}').simplify().json).toBe('w');
  });

  test('the assigned value is untouched by assume', () => {
    const ce = new ComputeEngine();
    ce.assign('w', 5);
    ce.assume(ce.parse('w > 0'));
    expect(ce.parse('w').evaluate().json).toBe(5);
    expect(ce.parse('|w|').evaluate().json).toBe(5);
  });

  test('a predicate provably false through the value is a contradiction', () => {
    const ce = new ComputeEngine();
    ce.assign('w', -2);
    expect(ce.assume(ce.parse('w > 0'))).toBe('contradiction');
    // Nothing recorded: the sign of w stays unknown, so |w| does not reduce.
    expect(ce.parse('|w|').simplify().json).toEqual(['Abs', 'w']);
  });

  test('assume-then-assign is unchanged (fact survives the later assignment)', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('w > 0'))).toBe('ok');
    ce.assign('w', 5);
    expect(ce.parse('|w|').simplify().json).toBe('w');
  });

  test('a predicate with no assigned free symbols is unchanged', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('x > 0'))).toBe('ok');
    // Re-asserting is tautological relative to the recorded assumption.
    expect(ce.assume(ce.parse('x > 0'))).toBe('tautology');
  });
});

describe('A MODULUS BOUND IMPLIES FINITE, NOT REAL', () => {
  test('a modulus bound proves finiteness', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('|q| < 1'))).toBe('ok');
    expect(typeWithFacts(ce.symbol('q')).toString()).toBe('complex');
    expect(ce.symbol('q').isFinite).toBe(true);
  });

  test('sqrt(q^2) does not reduce to |q| under a modulus bound', () => {
    // The rewrite `sqrt(q^2) -> |q|` is false for a non-real q: at `q = i`,
    // `sqrt(i^2)` is `i` while `|i|` is `1`.
    const ce = new ComputeEngine();
    ce.assume(ce.parse('|q| < 1'));
    expect(ce.parse('\\sqrt{q^2}').simplify().json).toEqual([
      'Sqrt',
      ['Power', 'q', 2],
    ]);
  });
});

// CE-2225. An assertion is about one definition. A parameter of a function
// literal, the index of a sum or of a product and the variable of a limit
// are other variables than a symbol of the same name, so the assumptions
// about that symbol say nothing about them.
describe('AN ASSUMPTION DOES NOT APPLY TO A BOUND VARIABLE OF THE SAME NAME', () => {
  const positive = (name: string): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', name, 0]));
    return ce;
  };

  test('the sum of |k| for k from -3 to 3 keeps its value', () => {
    const ce = positive('k');
    const sum = ce.expr(['Sum', ['Abs', 'k'], ['Limits', 'k', -3, 3]]);
    expect(sum.evaluate().json).toEqual(12);
    expect(sum.simplify().evaluate().json).toEqual(12);
    // The body is not rewritten to `k`, whose sum has another closed form.
    expect(
      ce.expr(['Sum', ['Abs', 'k'], ['Limits', 'k', -3, 'n']]).simplify().json
    ).toEqual(['Sum', ['Abs', 'k'], ['Limits', 'k', -3, 'n']]);
  });

  test('a membership assumption does not reach the index of a sum', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Element', 'k', 'PositiveIntegers']));
    const sum = ce.expr(['Sum', ['Abs', 'k'], ['Limits', 'k', -3, 3]]);
    expect(sum.simplify().evaluate().json).toEqual(12);
  });

  test('the product of |k| for k from -3 to -1 keeps its value', () => {
    const ce = positive('k');
    const product = ce.expr(['Product', ['Abs', 'k'], ['Limits', 'k', -3, -1]]);
    expect(product.evaluate().json).toEqual(6);
    expect(product.simplify().evaluate().json).toEqual(6);
  });

  test('the parameter of a function literal keeps its absolute value', () => {
    const ce = positive('x');
    const f = ['Function', ['Abs', 'x'], 'x'];
    expect(ce.expr(f).simplify().json).toEqual([
      'Function',
      ['Block', ['Abs', 'x']],
      'x',
    ]);
    expect(ce.expr(['Apply', f, -2]).simplify().json).toEqual(2);
  });

  test('a limit over x does not read the sign of the symbol x', () => {
    // |x|/x has no limit at 0: it is 1 from the right and -1 from the left.
    const ce = positive('x');
    const f = ['Function', ['Divide', ['Abs', 'x'], 'x'], 'x'];
    expect(ce.expr(['Limit', f, 0]).evaluate().operator).toEqual('Limit');
    expect(ce.expr(['Limit', f, 0, -1]).evaluate().json).toEqual(-1);
  });

  // Each predicate is true of the symbol `k` after its assumption, and it is
  // not decided for the index `k` of a sum.
  test.each([
    ['k > 0', ['Greater', 'k', 0], ['Greater', 'k', 0]],
    ['k in 1..10', ['Element', 'k', ['Range', 1, 10]], ['GreaterEqual', 'k', 1]],
    ['|k| < 1', ['Less', ['Abs', 'k'], 1], ['Less', ['Abs', 'k'], 1]],
    ['k > m', ['Greater', 'k', 'm'], ['Greater', 'k', 'm']],
    ['k != 0', ['NotEqual', 'k', 0], ['NotEqual', 'k', 0]],
    ['k = 5', ['Equal', 'k', 5], ['Equal', 'k', 5]],
    [
      'k in {1, 2}',
      ['Element', 'k', ['Set', 1, 2]],
      ['Element', 'k', ['Set', 1, 2]],
    ],
    [
      'k not in {0}',
      ['NotElement', 'k', ['Set', 0]],
      ['NotElement', 'k', ['Set', 0]],
    ],
  ])('%s is not decided for the index of a sum', (_, assumption, predicate) => {
    const ce = new ComputeEngine();
    ce.declare('m', 'real');
    ce.assume(ce.expr(assumption));
    expect(ce.expr(predicate).evaluate().json).toEqual('True');

    const sum = ce.expr(['Sum', predicate, ['Limits', 'k', -3, 3]]);
    const body = sum.op1.evaluate();
    expect(body.json).not.toEqual('True');
    expect(body.json).not.toEqual('False');
  });

  test('a comparison of two squares is not decided for the index of a sum', () => {
    const ce = new ComputeEngine();
    ce.declare('m', 'real');
    ce.assume(ce.expr(['Greater', 'k', 'm']));
    ce.assume(ce.expr(['Greater', 'm', 0]));
    const predicate = ['Greater', ['Power', 'k', 2], ['Power', 'm', 2]];
    expect(ce.expr(predicate).evaluate().json).toEqual('True');
    const sum = ce.expr(['Sum', predicate, ['Limits', 'k', -3, 3]]);
    expect(sum.op1.evaluate().json).not.toEqual('True');
  });

  test('the sign of Real(k) is not known for the index of a sum', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', ['Real', 'k'], 0]));
    expect(ce.expr(['Real', 'k']).isPositive).toBe(true);
    const sum = ce.expr(['Sum', ['Real', 'k'], ['Limits', 'k', -3, 3]]);
    expect(sum.op1.isPositive).toBeUndefined();
  });

  test('a free symbol in the body of a sum keeps its assumptions', () => {
    const ce = positive('x');
    expect(
      ce.expr(['Sum', ['Multiply', ['Abs', 'x'], 'k'], ['Limits', 'k', 1, 3]])
        .simplify().json
    ).toEqual(['Multiply', 6, 'x']);
  });

  test('the result of a derivative or of an antiderivative is simplified with the assumptions of its variable', () => {
    // The variable of `D` and of an indefinite integral is bound while the
    // operator works, as it is for a symbol with a declared type
    // (`x: real<0<..>`). The result is an expression of the symbol `x`.
    const ce = positive('x');
    const derivative = ce.expr(['D', ['Abs', 'x'], 'x']).evaluate();
    expect(derivative.json).toEqual(['Sign', 'x']);
    expect(derivative.simplify().json).toEqual(1);
    const antiderivative = ce
      .expr(['Integrate', ['Divide', 1, 'x'], 'x'])
      .evaluate();
    expect(antiderivative.json).toEqual(['Ln', ['Abs', 'x']]);
    expect(antiderivative.simplify().json).toEqual(['Ln', 'x']);
  });

  test('ask() gives the type of the index of a sum, not the type of the symbol', () => {
    const ce = new ComputeEngine();
    ce.declare('k', 'real');
    ce.assume(ce.expr(['Greater', 'k', 0]));
    // The type is given as a string expression.
    expect(ce.ask(ce.expr(['Element', 'k', '_T']))[0]?._T.json).toEqual(
      "'real<0<..>'"
    );
    const index = ce.expr(['Sum', 'k', ['Limits', 'k', -3, 3]]).op1;
    expect(ce.ask(ce.expr(['Element', index, '_T']))[0]?._T.json).toEqual(
      "'integer<-3..3>'"
    );
    // No stored fact is about the index.
    expect(ce.ask(ce.expr(['Greater', index, '_b']))).toEqual([]);
    expect(ce.ask(ce.expr(['Greater', 'k', '_b']))).toHaveLength(1);
  });

  test('ask() gives a symbol whose name is not ASCII as a symbol', () => {
    // CE-4141: the bare string `'θ'` is a string literal in MathJSON.
    const ce = new ComputeEngine();
    const theta = ce.symbol('θ');
    ce.assume(ce.expr(['Greater', theta, 4]));
    const facts = ce.ask(['Greater', '_a', '_b']);
    expect(facts.map((f) => [f._a.json, f._b.json])).toEqual([
      [{ sym: 'θ' }, 4],
    ]);
    expect(ce.ask(ce.expr(['Element', theta, '_T']))[0]?._T.json).toEqual(
      "'real<4<..>'"
    );
  });

  test('a symbol declared after its assumption keeps the assumption', () => {
    // The declaration replaces the definition that `assume()` made.
    const ce = positive('x');
    ce.declare('x', 'real');
    expect(ce.expr('x').isPositive).toBe(true);
    expect(ce.expr(['Sqrt', ['Power', 'x', 2]]).simplify().json).toEqual('x');
    // The assertion is recorded against the new definition, so the facts
    // also give its type.
    expect(typeWithFacts(ce.expr('x')).toString()).toBe('real<0<..>');
  });
});

// CE-2235. A symbol declared in a nested scope is another variable than the
// symbol of the same name in the enclosing scope: the assumptions about
// one say nothing about the other.
describe('AN ASSUMPTION DOES NOT APPLY TO A SYMBOL OF THE SAME NAME IN A NESTED SCOPE', () => {
  test('the inner symbol does not take the facts of the outer symbol', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'x', 0]));
    ce.pushScope();
    ce.declare('x', 'real');
    expect(ce.expr('x').isPositive).toBeUndefined();
    expect(typeWithFacts(ce.expr('x')).toString()).toBe('real');
    expect(ce.expr(['Sqrt', ['Power', 'x', 2]]).simplify().json).toEqual([
      'Abs',
      'x',
    ]);
    expect(ce.expr(['Greater', 'x', 0]).evaluate().json).toEqual([
      'Less',
      0,
      'x',
    ]);
    expect(ce.verify(ce.expr(['Greater', 'x', 0])).value).toBeUndefined();
    expect(
      ce.expr(['Solve', ['Equal', ['Power', 'x', 2], 4], 'x']).evaluate().json
    ).toEqual(['List', 2, -2]);
    ce.popScope();
    expect(ce.expr('x').isPositive).toBe(true);
  });

  test('the inner symbol takes its own assumptions only', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'x', 5]));
    ce.pushScope();
    ce.declare('x', 'real');
    expect(ce.assume(ce.expr(['Less', 'x', 0]))).toBe('ok');
    expect(ce.expr('x').isNegative).toBe(true);
    expect(ce.expr(['Greater', 'x', 0]).evaluate().json).toEqual('False');
    ce.popScope();
    expect(ce.expr('x').isPositive).toBe(true);
    expect(ce.expr(['Greater', 'x', 3]).evaluate().json).toEqual('True');
  });

  test('the bounds of the two symbols are not merged', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'x', 5]));
    ce.pushScope();
    ce.declare('x', 'real');
    ce.assume(ce.expr(['Greater', 'x', 0]));
    expect(ce.expr(['Greater', 'x', 3]).evaluate().json).toEqual([
      'Less',
      3,
      'x',
    ]);
    expect(ce.expr(['Greater', 'x', -1]).evaluate().json).toEqual('True');
    expect(
      ce.expr(['Solve', ['Equal', ['Power', 'x', 2], 4], 'x']).evaluate().json
    ).toEqual(['List', 2]);
  });

  test('a membership of the outer symbol does not apply to the inner one', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Element', 'n', 'Integers']));
    ce.pushScope();
    ce.declare('n', 'real');
    expect(ce.expr(['Element', 'n', 'Integers']).evaluate().json).toEqual([
      'Element',
      'n',
      'Integers',
    ]);
    ce.popScope();
    expect(ce.expr(['Element', 'n', 'Integers']).evaluate().json).toEqual(
      'True'
    );
  });

  test('a nested scope that declares no symbol keeps the facts', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.expr(['Greater', 'k', 0]));
    ce.pushScope();
    expect(ce.expr('k').isPositive).toBe(true);
    ce.assume(ce.expr(['Less', 'k', 10]));
    expect(ce.expr(['Less', 'k', 20]).evaluate().json).toEqual('True');
    ce.popScope();
    expect(ce.expr(['Less', 'k', 20]).evaluate().json).toEqual([
      'Less',
      'k',
      20,
    ]);
  });
});
