import { ComputeEngine } from '../../../src/compute-engine';
import { order } from '../../../src/compute-engine/boxed-expression/order';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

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

describe('CE-3882: A COMPARISON THAT FOLLOWS FROM AN ASSUMPTION WITH ITS TERMS MOVED', () => {
  const run = (source: string) =>
    executeEpsil(new ComputeEngine(), source).value!.toString();

  test('the witness: the condition of an integral is the assumption', () => {
    expect(
      run(`assume(p > 1)
let r = integrate(x^(-p), (x, 1, oo))
[r, simplify(r), isTrue(1 - p < 0), isTrue(p > 1)]`)
    ).toBe('[1 / (p - 1),1 / (p - 1),"True","True"]');
  });

  test('the witness: each assumption asked with its terms on the other side', () => {
    expect(
      run(`assume(t >= 0)
assume(t <= 1)
assume(y < -1)
[t - 1 <= 0, 1 - t >= 0, y + 1 < 0, assume(y + 1 < 0), -y > 1]`)
    ).toBe('["True","True","True","tautology","True"]');
  });

  /** The value of each comparison, after the assumptions. */
  const values = (
    assumptions: string[],
    queries: string[],
    declarations: Record<string, string> = {}
  ) => {
    const ce = new ComputeEngine();
    for (const [name, type] of Object.entries(declarations))
      ce.declare(name, type);
    for (const a of assumptions) expect(ce.assume(ce.parse(a))).toBe('ok');
    return queries.map((q) => ce.parse(q).evaluate().toString());
  };
  const TRUE = '"True"';
  const FALSE = '"False"';

  test('a multiple of the assumption, and a refuted comparison', () => {
    expect(
      values(
        ['y < -1'],
        ['2y + 2 < 0', '\\frac{y+1}{3} < 0', '3y + 1 < 2y', 'y + 1 \\ge 0']
      )
    ).toEqual([TRUE, TRUE, TRUE, FALSE]);
    expect(values(['2g > 3'], ['g > \\frac32', 'g \\le 1'])).toEqual([
      TRUE,
      FALSE,
    ]);
  });

  test('a comparison that the assumption does not entail stays undecided', () => {
    expect(
      values(['y < -1'], ['y + 2 < 0', '-y > 2', 'y + x + 1 < 0'])
    ).toEqual(['y + 2 < 0', '2 < -y', 'x + y + 1 < 0']);
    // The bound itself is reached: `t - 1 < 0` is false at `t = 1`.
    expect(values(['t \\le 1'], ['t - 1 < 0', 't - 1 > 0'])).toEqual([
      't - 1 < 0',
      FALSE,
    ]);
  });

  test('two assumptions that meet at one value', () => {
    expect(
      values(
        ['2t + v \\le 2', '2t + v \\ge 2'],
        ['2t + v - 2 < 0', '2t \\le 2 - v']
      )
    ).toEqual([FALSE, TRUE]);
  });

  test('two sides that an assumption separates are not equal', () => {
    // The equation stays an equation, so that `Solve` can read it.
    expect(values(['y < -1'], ['y + 1 \\ne 0', 'y + 1 = 0'])).toEqual([
      TRUE,
      'y + 1 == 0',
    ]);
  });

  test('a constant that .N() rounds does not decide at the bound', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('x + z \\le \\frac23'));
    ce.assume(ce.parse('r \\ge \\frac13'));
    const N = (s: string) => ce.parse(s).N().toString();
    expect(N('x + z < \\frac23')).toBe('x + z < 2/3');
    expect(N('r - \\frac13 > 0')).toBe('0 < r - 1/3');
    expect(N('x + z < \\frac34')).toBe(TRUE);
  });

  test('a term that cancels must be a finite real number', () => {
    expect(
      values(['y < -1'], ['o + y < o - 1', 'v + y < v - 1', 'w + y < w'], {
        o: 'real',
        v: 'real | signed_infinity',
        w: 'number',
      })
    ).toEqual([TRUE, 'v + y < v - 1', 'w + y < w']);
  });

  test('a term that cancels in part must be a finite real number', () => {
    const query = ['2b + a < b + 3'];
    const facts = ['a + b < 3'];
    expect(values(facts, query, { a: 'real', b: 'real' })).toEqual([TRUE]);
    expect(
      values(facts, query, { a: 'real', b: 'real | signed_infinity' })
    ).toEqual(['a + 2b < b + 3']);
    // A bound proves that the symbol is a finite real number.
    expect(
      values(['w < 1', 'y < -1'], ['2w < w + 1', '3y + 1 < 2y'], {
        w: 'real | signed_infinity',
      })
    ).toEqual([TRUE, TRUE]);
  });

  test('an assumption with several unknowns, and with a part of a value', () => {
    expect(
      values(
        ['x + z < 3', '|w| < 2', '\\Re(s) > 1'],
        ['x < 3 - z', '2x + 2z < 7', '|w| - 2 < 0', '1 - \\Re(s) < 0']
      )
    ).toEqual([TRUE, TRUE, TRUE, TRUE]);
  });

  test('the constants are compared exactly', () => {
    const ce = new ComputeEngine();
    const tiny = ['Rational', 1, { num: '1' + '0'.repeat(30) }];
    ce.assume(ce.box(['Greater', 'v', 1]));
    const query = (json: any) => ce.box(json).evaluate().toString();
    // `v > 1` does not give `v > 1 + 10^(-30)`, and gives `v > 1 - 10^(-30)`
    expect(query(['Less', ['Add', 1, tiny, ['Negate', 'v']], 0])).not.toBe(
      TRUE
    );
    expect(
      query(['Less', ['Add', 1, ['Negate', tiny], ['Negate', 'v']], 0])
    ).toBe(TRUE);
  });

  test('a term that is a reciprocal, and a radical constant', () => {
    expect(
      values(
        ['\\frac{1}{v} > 2', 'x < \\sqrt2'],
        ['\\frac{2}{v} > 4', '\\frac{1}{v} - 2 > 0', 'x + \\sqrt2 < 2\\sqrt2']
      )
    ).toEqual([TRUE, TRUE, TRUE]);
  });

  test('a complex operand or a list has no order, also when the difference is real', () => {
    expect(
      values(['y < -1'], ['u + y < u - 1', 'L + y < L - 1', 'L + y = L - 1'], {
        u: 'complex',
        L: 'list<real>',
      })
    ).toEqual(['u + y < u - 1', 'L + y < L - 1', 'L + y == L - 1']);
  });

  test('a variable declared again in a scope does not read the assumption', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('p > 1'));
    ce.pushScope();
    ce.declare('p', 'real');
    expect(ce.parse('1 - p < 0').evaluate().toString()).toBe('1 - p < 0');
    ce.popScope();
    expect(ce.parse('1 - p < 0').evaluate().toString()).toBe(TRUE);
    ce.forget('p');
    expect(ce.parse('1 - p < 0').evaluate().toString()).toBe('1 - p < 0');
  });
});

describe('CE-2559: AN EXPRESSION OF KNOWN SIGN AGAINST ZERO, IN EACH ORDER', () => {
  const ce = new ComputeEngine();
  ce.assume(ce.parse('a > 0'));
  const value = (json: any) => ce.box(json).evaluate().toString();

  test('the sign of √a decides √a < 0 and 0 < √a', () => {
    expect(ce.box(['Sqrt', 'a']).sgn).toBe('positive');
    expect(value(['Less', ['Sqrt', 'a'], 0])).toBe('"False"');
    expect(value(['Less', 0, ['Sqrt', 'a']])).toBe('"True"');
    expect(value(['LessEqual', ['Sqrt', 'a'], 0])).toBe('"False"');
    expect(value(['GreaterEqual', ['Sqrt', 'a'], 0])).toBe('"True"');
  });

  test('the sign of -√a decides -√a < 0 and -√a > 0', () => {
    expect(value(['Less', ['Negate', ['Sqrt', 'a']], 0])).toBe('"True"');
    expect(value(['Greater', ['Negate', ['Sqrt', 'a']], 0])).toBe('"False"');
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
    expect(value(['Less', ['Abs', 'y'], 0])).toBe('"False"');
    expect(ce.box(['Abs', 'y']).isGreaterEqual(ce.box(0))).toBe(true);
    expect(ce.box(['Abs', 'y']).isGreater(ce.box(0))).toBeUndefined();
  });

  test('an expression of unknown sign stays undecided', () => {
    expect(value(['Less', ['Sqrt', 'b'], 0])).toBe('sqrt(b) < 0');
    expect(ce.box(['Sqrt', 'b']).isLess(ce.box(0))).toBeUndefined();
  });
});
