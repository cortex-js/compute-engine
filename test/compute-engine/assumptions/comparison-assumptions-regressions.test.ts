import { ComputeEngine } from '../../../src/compute-engine';
import { order } from '../../../src/compute-engine/boxed-expression/order';

/**
 * Regression tests for the comparison / assumptions-plumbing P0 cluster
 * (WP-2.4; findings P0-28, P0-29, P0-30, P0-31, and the isEqual face of
 * SYMBOLIC P0-8).
 */

describe('WP-2.4 P0-28: NaN does not corrupt canonical ordering', () => {
  const ce = new ComputeEngine();

  function permutations<T>(arr: T[]): T[][] {
    if (arr.length <= 1) return [arr];
    const res: T[][] = [];
    for (let i = 0; i < arr.length; i++) {
      const rest = [...arr.slice(0, i), ...arr.slice(i + 1)];
      for (const p of permutations(rest)) res.push([arr[i], ...p]);
    }
    return res;
  }

  test('Add with NaN is permutation-invariant', () => {
    const ops = [NaN, 0.5, 'x', 3.7];
    const forms = permutations(ops).map((p) => ce.box(['Add', ...p] as any));
    expect(forms.every((f) => f.isSame(forms[0]))).toBe(true);
  });

  test('Multiply with NaN is permutation-invariant', () => {
    const ops = [NaN, 0.5, 'x', 3.7];
    const forms = permutations(ops).map((p) =>
      ce.box(['Multiply', ...p] as any)
    );
    expect(forms.every((f) => f.isSame(forms[0]))).toBe(true);
  });

  test('order() is a total order (never NaN) over a NaN-containing pool', () => {
    // Normalize to -1/0/1 (avoids the `-0` vs `0` Object.is pitfall)
    const sgn = (n: number) => (n < 0 ? -1 : n > 0 ? 1 : 0);
    const pool = [
      ce.box(NaN),
      ce.box(0.5),
      ce.box(3.7),
      ce.box(-2),
      ce.box(0),
      ce.box(Infinity),
      ce.box(-Infinity),
      ce.box(['Complex', 1, 2]),
      ce.box(['Rational', 1, 3]),
      ce.symbol('x'),
      ce.box(['Sqrt', 2]),
    ];
    for (const a of pool) {
      expect(order(a, a)).toBe(0); // reflexive
      for (const b of pool) {
        const ab = order(a, b);
        const ba = order(b, a);
        expect(Number.isNaN(ab)).toBe(false); // total
        expect(sgn(ab)).toBe(sgn(-ba)); // antisymmetric
      }
    }
  });

  test('shuffle+sort of a NaN-containing operand list is deterministic', () => {
    function shuffle<T>(a: T[], seed: number): T[] {
      const arr = [...a];
      let s = seed;
      const rnd = () =>
        (s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff;
      for (let i = arr.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [arr[i], arr[j]] = [arr[j], arr[i]];
      }
      return arr;
    }
    const baseOps = [NaN, 0.5, 3.7, -2, 0, 1, 'x', 'y'];
    let reference: string | undefined;
    for (let seed = 1; seed <= 200; seed++) {
      const form = ce.box(['Add', ...shuffle(baseOps, seed)] as any);
      const j = JSON.stringify(form.json);
      if (reference === undefined) reference = j;
      else expect(j).toBe(reference);
    }
  });
});

describe('WP-2.4 P0-29: assume(a = b) between two free symbols is recorded', () => {
  test('value binding survives and the fact is discoverable', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('a = b'))).toBe('ok');
    expect(ce.symbol('a').value?.symbol).toBe('b');
    expect(ce.ask(ce.box(['Equal', 'a', 'b'])).length).toBeGreaterThan(0);
    expect(ce.symbol('a').isEqual(ce.symbol('b'))).toBe(true);
  });

  test('parent-scope path (m = n) still works', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('m = n'))).toBe('ok');
    expect(ce.symbol('m').value?.symbol).toBe('n');
    expect(ce.symbol('m').isEqual(ce.symbol('n'))).toBe(true);
  });

  test('concrete assignment (x = 2) still infers the type', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.parse('x = 2'))).toBe('ok');
    expect(ce.symbol('x').value?.re).toBe(2);
    expect(ce.symbol('x').isEqual(2)).toBe(true);
  });
});

describe('WP-2.4 P0-30: eq() consults the assumptions DB for symbol pairs', () => {
  test('two free symbols are indeterminate, not definitively unequal', () => {
    const ce = new ComputeEngine();
    expect(ce.symbol('x').isEqual(ce.symbol('y'))).toBe(undefined);
  });

  test('a symbol equals itself', () => {
    const ce = new ComputeEngine();
    expect(ce.symbol('x').isEqual(ce.symbol('x'))).toBe(true);
  });

  test('a free symbol vs a literal is indeterminate', () => {
    const ce = new ComputeEngine();
    expect(ce.symbol('x').isEqual(2)).toBe(undefined);
  });

  test('an asserted equality is honored', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('a = b'));
    expect(ce.symbol('a').isEqual(ce.symbol('b'))).toBe(true);
  });

  test('an asserted disequality is honored', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['NotEqual', 'p', 'q']));
    expect(ce.symbol('p').isEqual(ce.symbol('q'))).toBe(false);
  });
});

describe('WP-2.4 P0-31: .is() is symmetric for expression-valued bindings', () => {
  test('g := x^2 + 1', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('x^2+1'));
    const forward = ce.symbol('g').is(ce.parse('x^2+1'));
    const backward = ce.parse('x^2+1').is(ce.symbol('g'));
    expect(forward).toBe(true);
    expect(backward).toBe(true);
    expect(forward).toBe(backward);
  });

  test('.is() is symmetric across a binding matrix', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('x^2+1')); // expression-valued
    ce.assign('n2', ce.number(2)); // number-valued
    const exprs = [
      ce.parse('x^2+1'),
      ce.symbol('g'),
      ce.number(2),
      ce.symbol('n2'),
      ce.symbol('x'), // unbound
      ce.symbol('unbound'), // unbound
      ce.number(3),
    ];
    for (const a of exprs) for (const b of exprs) expect(a.is(b)).toBe(b.is(a));
  });
});

// An inequality that relates the subject to an UNKNOWN quantity entails no
// numeric bound: `assume(b > y + 1)` says nothing about `b` vs 1 (take
// y = -2). The bound extraction once dropped the foreign term `y` and
// recorded `b > 1`, which the comparison predicates, the sign channel, and
// the descriptor bounds fact all then treated as proof.
describe('multi-symbol inequalities entail no numeric bound', () => {
  test('assume(b > y + 1) does not bound b', () => {
    const ce = new ComputeEngine();
    ce.declare('b', 'real');
    ce.declare('y', 'real');
    ce.assume(ce.box(['Greater', 'b', ['Add', 'y', 1]]));
    expect(ce.box('b').isGreater(1)).toBeUndefined();
    expect(ce.box('b').isPositive).toBeUndefined();
    // The Log base gate must not accept `b` as provably ≠ 1.
    expect(ce.box(['Log', 4, 'b']).type.toString()).toBe('number');
  });

  test('sign queries over mutually-referencing assumptions terminate', () => {
    // The legacy sign scan reads the sign of an assumption's sibling terms,
    // which is mutually recursive for a multi-symbol assumption: the sign
    // of `y` asks the sign of `-b`, which asks the sign of `y`. The
    // in-flight guard answers `undefined` for a re-entrant subject.
    const ce = new ComputeEngine();
    ce.declare('b', 'real');
    ce.declare('y', 'real');
    ce.assume(ce.box(['Greater', 'b', ['Add', 'y', 1]]));
    expect(ce.box('y').isPositive).toBeUndefined();
    expect(ce.box('b').isPositive).toBeUndefined();
  });

  test('a single-symbol numeric bound still records', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'real');
    ce.assume(ce.box(['Greater', 'c', 2]));
    expect(ce.box('c').isGreater(1)).toBe(true);
    expect(ce.box('c').isPositive).toBe(true);
  });

  test('rational bounds remain available for comparison after static typing', () => {
    const ce = new ComputeEngine();
    ce.declare('h', 'real');
    ce.assume(ce.box(['Less', 0, 'h', ['Rational', 1, 2]]));
    expect(ce.box('h').isLess(0.5)).toBe(true);
    expect(ce.box(['Artanh', 'h']).type.toString()).toBe(
      'complex | signed_infinity'
    );
    const ce2 = new ComputeEngine();
    ce2.declare('t', 'real');
    ce2.assume(ce2.box(['Less', 0, 't', ['Rational', 1, 3]]));
    expect(ce2.box('t').isLess(0.5)).toBe(true);
    expect(ce2.box(['Artanh', 't']).type.toString()).toBe(
      'complex | signed_infinity'
    );
  });
});

describe('isEqual reads bounds that pin a symbol to one number', () => {
  test('b >= 0 and b <= 0 give b = 0', () => {
    const ce = new ComputeEngine();
    ce.declare('b', 'real');
    ce.assume(ce.parse('b \\ge 0'));
    ce.assume(ce.parse('b \\le 0'));
    const b = ce.symbol('b');
    expect(b.isEqual(0)).toBe(true);
    expect(b.isEqual(ce.number(0))).toBe(true);
    expect(b.isEqual(1)).toBe(false);
    // The symbol can be on either side.
    expect(ce.number(0).isEqual(b)).toBe(true);
  });

  test('a one-sided bound stays undecided', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'real');
    ce.assume(ce.parse('c \\ge 0'));
    expect(ce.symbol('c').isEqual(0)).toBeUndefined();
  });
});

// A comparison with three or more operands is a chain: `Less(a, b, c)` is
// `a < b ∧ b < c`, and `Equal(a, b, c)` is `a = b ∧ b = c`. Each link must
// count, not only the first two operands.
describe('COMPARISON CHAINS IN ASSUMPTIONS', () => {
  test('assume of an equality chain establishes every link', () => {
    const ce = new ComputeEngine();
    expect(ce.assume(ce.box(['Equal', 'x', 2, 3]))).toBe('contradiction');
    expect(ce.assume(ce.box(['Equal', 2, 'x', 3]))).toBe('contradiction');
    expect(ce.assume(ce.box(['Equal', 'y', 2, 'z']))).toBe('ok');
    expect(ce.box('z').evaluate().json).toBe(2);
  });

  test('a chain with a link that is not a predicate is not a predicate', () => {
    // As for the `And` of the links: `f(1) = 2` has no unknown and does not
    // evaluate.
    for (const json of [
      ['Equal', 'x', ['f', 1], 2],
      ['Less', 'x', ['f', 1], 2],
    ]) {
      const ce = new ComputeEngine();
      ce.declare('f', 'function');
      expect(ce.assume(ce.box(json))).toBe('not-a-predicate');
    }
    // The links applied before a rejected one keep their bindings (`ce2`
    // below). The link
    // `1 = Missing` is `False`: a comparison with an absent operand is
    // `False` (user decision of 2026-11-02, two-valued comparisons), so the
    // chain is a contradiction. Before, the link was `Missing`, which is not
    // a predicate. (`Undefined` is not an absent value since `Missing` is a
    // result only, `docs/ERROR-MODEL.md`.)
    const ce = new ComputeEngine();
    expect(ce.assume(ce.box(['Equal', 'x', 1, 'Missing']))).toBe(
      'contradiction'
    );
    const ce2 = new ComputeEngine();
    ce2.declare('f', 'function');
    expect(ce2.assume(ce2.box(['Equal', 'x', 1, ['f', 1]]))).toBe(
      'not-a-predicate'
    );
    expect(ce2.box('x').evaluate().json).toBe(1);
  });

  test('verify and ask do not accept a chain from its first link only', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.box(['Greater', 'x', -1]));
    expect(ce.verify(ce.box(['Less', -1, 'x', 5])).value).toBeUndefined();
    expect(ce.ask(ce.box(['Less', -1, 'x', 5]))).toEqual([]);
    // Only `x > -1` is known: `5 > x` is not, so there is no bound to report.
    expect(ce.ask(ce.box(['Greater', 5, 'x', '_k']))).toEqual([]);
    ce.assume(ce.box(['Less', 'x', 5]));
    expect(ce.verify(ce.box(['Less', -1, 'x', 5])).value).toBe(true);
  });

  test('verify decides a chain of opaque facts link by link', () => {
    const ce = new ComputeEngine();
    const xy = ['Multiply', 'x', 'y'];
    ce.assume(ce.box(['Less', 0, xy, 5]));
    expect(ce.verify(ce.box(['Less', 0, xy, 5])).value).toBe(true);
  });
});

describe('CE-2559: AN EXPRESSION OF KNOWN SIGN AGAINST ZERO, IN EACH ORDER', () => {
  const ce = new ComputeEngine();
  ce.assume(ce.parse('a > 0'));
  const value = (json: any) => ce.box(json).evaluate().toString();

  test('the sign of √a decides √a < 0 and 0 < √a', () => {
    expect(ce.box(['Sqrt', 'a']).sgn).toBe('positive');
    expect(value(['Less', ['Sqrt', 'a'], 0])).toBe('False');
    expect(value(['Less', 0, ['Sqrt', 'a']])).toBe('True');
    expect(value(['LessEqual', ['Sqrt', 'a'], 0])).toBe('False');
    expect(value(['GreaterEqual', ['Sqrt', 'a'], 0])).toBe('True');
  });

  test('the sign of -√a decides -√a < 0 and -√a > 0', () => {
    expect(value(['Less', ['Negate', ['Sqrt', 'a']], 0])).toBe('True');
    expect(value(['Greater', ['Negate', ['Sqrt', 'a']], 0])).toBe('False');
  });

  test('isLess and isGreater agree in each order', () => {
    const r = ce.box(['Sqrt', 'a']);
    const zero = ce.box(0);
    expect(r.isLess(zero)).toBe(false);
    expect(r.isGreater(zero)).toBe(true);
    expect(zero.isLess(r)).toBe(true);
    expect(zero.isGreater(r)).toBe(false);
  });

  test('a weak sign does not hide an order that the value decides', () => {
    // `Abs` and `Heaviside` report only `non-negative`; the value decides.
    const e = new ComputeEngine();
    e.assign('t', 0.5);
    const zero = e.box(0);
    for (const json of [
      ['Abs', ['Sin', 't']],
      ['Heaviside', 't'],
      ['Abs', 't'],
    ] as any[]) {
      const x = e.box(json);
      expect(x.isGreater(zero)).toBe(true);
      expect(zero.isLess(x)).toBe(true);
    }
  });

  test('a weak sign alone gives a weak order', () => {
    expect(value(['Less', ['Abs', 'y'], 0])).toBe('False');
    expect(ce.box(['Abs', 'y']).isGreaterEqual(ce.box(0))).toBe(true);
    expect(ce.box(['Abs', 'y']).isGreater(ce.box(0))).toBeUndefined();
  });

  test('an expression of unknown sign stays undecided', () => {
    expect(value(['Less', ['Sqrt', 'b'], 0])).toBe('sqrt(b) < 0');
    expect(ce.box(['Sqrt', 'b']).isLess(ce.box(0))).toBeUndefined();
  });
});
