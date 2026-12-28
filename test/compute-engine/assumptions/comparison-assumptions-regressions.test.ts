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
    ).toBe('[1 / (p - 1),1 / (p - 1),True,True]');
  });

  test('the witness: each assumption asked with its terms on the other side', () => {
    expect(
      run(`assume(t >= 0)
assume(t <= 1)
assume(y < -1)
[t - 1 <= 0, 1 - t >= 0, y + 1 < 0, assume(y + 1 < 0), -y > 1]`)
    ).toBe('[True,True,True,"tautology",True]');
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
  const TRUE = 'True';
  const FALSE = 'False';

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
    // Under `.N()`, a bound of a sum is not read, also away from a tie.
    expect(N('x + z < \\frac34')).toBe('x + z < 3/4');
  });

  /** The values of a comparison, after `fact`, under `evaluate()` and under
   * `N()`. An undecided comparison gives `undecided`. */
  const bothValues = (
    fact: string,
    query: string,
    declarations: Record<string, string> = { x: 'real', y: 'real', z: 'real' },
    precision?: 'machine'
  ): string[] => {
    const ce = new ComputeEngine(precision && { precision });
    for (const [name, type] of Object.entries(declarations))
      ce.declare(name, type);
    ce.parse('f(t) := t + 1').evaluate();
    ce.assign('L', ce.parse('[0, 1]'));
    expect(ce.assume(ce.parse(fact))).toBe('ok');
    const q = ce.parse(query);
    return [q.evaluate(), q.N()].map((v) =>
      /True|False/.test(v.toString()) ? v.toString() : 'undecided'
    );
  };

  // The proof is not made from the rounded operands of `.N()`.
  test.each([
    ['x>1', '1-x<0', TRUE],
    ['y<-1', 'y+1<0', TRUE],
    ['y<-1', '-y>1', TRUE],
    ['y<-1', '2y+2<0', TRUE],
    ['y<-1', '\\frac{y+1}{3}<0', TRUE],
    ['y<-1', 'y+1\\ge0', FALSE],
    ['x+z<3', 'x<3-z', TRUE],
    ['x+z\\le\\frac23', 'x+z<\\frac34', TRUE],
    ['x+z<\\frac12', 'x+z<\\frac12', TRUE],
    ['y<-1', '\\frac{x}{3}+y<\\frac{x}{3}-1', TRUE],
    ['x>0', '\\frac{x}{3}+\\frac{x}{3}+\\frac{x}{3}\\le x', TRUE],
    ['x>0', '\\frac{x}{3}+\\frac{x}{3}\\ge\\frac{2x}{3}', TRUE],
    ['x>0', '\\frac{x}{3}+\\frac{x}{3}\\ne\\frac{2x}{3}', FALSE],
    ['x>0', '\\frac{x}{3}+\\frac{x}{3}<\\frac{2x}{3}', FALSE],
    ['x>1', '\\frac{x}{3}+\\frac{x}{3}\\ge\\frac{2x}{3}', TRUE],
    ['x<-1', '\\frac{x}{3}+\\frac{x}{3}\\le\\frac{2x}{3}', TRUE],
    ['x+z<1', 'x+z<1<2', TRUE],
    ['x+z<1', 'x+z\\ne1', TRUE],
    ['x>1', 'f(x)>2', TRUE],
  ])(
    'after %s, %s is %s under evaluate() and undecided under N()',
    (fact, query, expected) => {
      expect(bothValues(fact, query)).toEqual([expected, 'undecided']);
    }
  );

  test('a bound of a symbol is read under N()', () => {
    expect(bothValues('x>0', '\\frac{x}{3}>0')).toEqual([TRUE, TRUE]);
  });

  test('N() of a comparison with an operand that becomes a list', () => {
    const ce = new ComputeEngine();
    ce.assume(ce.parse('q > 0'));
    const query = ce.box([
      'Less',
      ['Take', ['List', 1, 2, 3], ['Ln', 10]],
      'x',
    ]);
    expect(query.evaluate().toString()).toBe('Take([1,2,3], ln(10)) < x');
    expect(query.N().toString()).toBe('[1 < x,2 < x]');
  });

  test.each([
    ['x+z<\\frac12', 'x+z<\\frac{10^{30}-2}{2\\cdot10^{30}}'],
    ['x+z<0.5', 'x+z<\\frac{10^{30}-2}{2\\cdot10^{30}}'],
    ['x+\\frac{z}{2}<1', 'x+\\frac{10^{30}-2}{2\\cdot10^{30}}z<2'],
    ['x+z<1', 'x+z<\\frac{10^{30}-1}{10^{30}}'],
    ['x+z<1', 'f(x+z)<1+\\frac{10^{30}-1}{10^{30}}'],
    ['x+z<1', 'x+z<\\sum_{k=1}^{200}2^{-k}'],
    ['x+z\\le0', 'x+z<1-\\sum_{k=1}^{3}\\frac13'],
    ['x+z<\\frac12', 'L+x+z<\\frac{10^{30}-2}{2\\cdot10^{30}}'],
    ['x+z<\\frac12', '[x+z,x]<\\frac{10^{30}-2}{2\\cdot10^{30}}'],
  ])('after %s, %s is undecided under evaluate() and N()', (fact, query) => {
    expect(bothValues(fact, query)).toEqual(['undecided', 'undecided']);
  });

  // A decimal can be rounded: in doubles, `0.1 + 0.2` is not `0.3`.
  test.each([
    ['x+z<\\frac12', 'x+z<0.5', undefined],
    ['x+z<0.5', 'x+z<0.5', undefined],
    ['x+z<0.5', 'x+z<\\frac12', undefined],
    ['y<-1', '2.5y<-2.5', undefined],
    ['y<-1', '0.3x+y<0.3x-1', undefined],
    ['y<-1', 'x+y<x-0.5', undefined],
    ['x+z\\le0.3', 'x+z<\\frac{3}{10}', 'machine'],
    ['x+z\\ge0.1', 'x+z>\\frac{1}{10}', 'machine'],
    ['x+z>0', 'x-0.9x-0.1x+z-0.9z-0.1z\\ge0', 'machine'],
    ['0.1x+0.2x>0.3x', 'x>0', 'machine'],
    ['x>0', '0.1x+0.2x\\le0.3x', 'machine'],
  ] as const)(
    'after %s, %s is undecided: a number is a decimal (precision: %s)',
    (fact, query, precision) => {
      expect(bothValues(fact, query, undefined, precision)).toEqual([
        'undecided',
        'undecided',
      ]);
    }
  );

  test('two sides that are equal at the working precision', () => {
    // Not from the assumption: the two sides evaluate to `0.3x`.
    expect(bothValues('x>0', '0.1x+0.2x\\le0.3x')).toEqual([TRUE, TRUE]);
  });

  // Under `.N()`, `c` is bound to the float `1`, and a statement of a
  // recursive function runs with no numeric request.
  test.each([
    ['If', ['If', ['Less', ['Add', 'x', 'z'], 'c'], 1, 2]],
    ['Block', ['Less', ['Add', 'x', 'z'], 'c']],
    ['Block', ['Less', ['Add', 'x', 'z'], ['At', ['List', 1, 5], 'c']]],
  ])('a rounded argument of a function proves nothing (%s, %j)', (op, last) => {
    const again = ['h', ['Add', 'c', 1]];
    const body =
      op === 'If'
        ? ['If', ['Less', 'c', 0], again, last]
        : ['Block', ['If', ['Less', 'c', 0], ['Return', again]], last];
    for (const argument of [
      ['Rational', { num: '9'.repeat(30) }, { num: '1' + '0'.repeat(30) }],
      ['Tanh', 100],
    ]) {
      const ce = new ComputeEngine();
      ce.declare('x', 'real');
      ce.declare('z', 'real');
      ce.assume(ce.parse('x + z < 1'));
      ce.assign('h', ce.box(['Function', body, 'c'] as any));
      const value = ce.box(['h', argument] as any).N();
      expect(value.toString()).toMatch(/x \+ z < /);
    }
  });

  test('terms that can be complex are not separated', () => {
    const both = (query: string, a: string, b: string) =>
      bothValues('a + b < 3', query, { a, b });
    const proved = [TRUE, 'undecided'];
    expect(both('a < 3 - b', 'number', 'number')).toEqual([
      'undecided',
      'undecided',
    ]);
    expect(both('a < 3 - b', 'real', 'real')).toEqual(proved);
    // The sum is on one side, or only one term can be complex.
    expect(both('2a + 2b < 7', 'number', 'number')).toEqual(proved);
    expect(both('a < 3 - b', 'number', 'real')).toEqual(proved);
    // A symbol that is not declared is read as a real number.
    expect(bothValues('x^2 + z^2 < 3', 'x^2 < 3 - z^2', {})).toEqual(proved);
  });

  test('terms that can be infinite are not separated', () => {
    // `a <= b` is true for `a = b = +oo`, and `a < b + 1` is then false.
    const both = (a: string, b: string) =>
      bothValues('a \\le b', 'a < b + 1', { a, b });
    const infinite = 'real | signed_infinity';
    expect(both(infinite, infinite)).toEqual(['undecided', 'undecided']);
    expect(both('real', 'real')).toEqual([TRUE, 'undecided']);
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

describe('an order with a value that is not real', () => {
  test.each(['Less', 'LessEqual', 'Greater', 'GreaterEqual'])(
    '%s of a quantity and Ln(-1) is False, as with i',
    (op) => {
      const ce = new ComputeEngine();
      const length = ['Quantity', 1, 'm'] as const;
      for (const x of [
        ['Ln', -1],
        ['Complex', 0, 1],
      ] as const) {
        expect(ce.box([op, length, x]).evaluate().json).toBe('False');
        expect(ce.box([op, x, length]).evaluate().json).toBe('False');
      }
      const enclosure = ['Enclosure', 0, 1] as const;
      expect(ce.box([op, enclosure, ['Ln', -1]]).evaluate().json).toBe('False');
    }
  );

  test('a chain stops at a quantity and i', async () => {
    const chain = ['Less', ['Quantity', 1, 'm'], ['Complex', 0, 1], ['f', 7]];
    let calls = 0;
    const ce = new ComputeEngine();
    ce.declare('f', {
      signature: '(any) -> any',
      pure: false,
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    expect(ce.box(chain as any).evaluate().json).toBe('False');
    expect((await ce.box(chain as any).evaluateAsync()).json).toBe('False');
    expect(calls).toBe(0);
  });

  test('a quantity that may be absent is not proved equal to itself', () => {
    const ce = new ComputeEngine();
    ce.assign('xs', ce.box(['List', 1, 2, 3]));
    ce.declare('i', 'integer');
    const q = ['Quantity', ['At', 'xs', 'i'], 'm'];
    const x = ce.box(['LessEqual', q, q] as any);
    expect(x.evaluate().operator).toBe('LessEqual');
    ce.assign('i', 99);
    expect(x.evaluate().json).toBe('False');
  });
});
