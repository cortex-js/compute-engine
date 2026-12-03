import { ComputeEngine } from '../../../src/compute-engine';

describe('inferred ranges for quotients and reciprocal powers', () => {
  it('a quotient of zero-excluding ranges carries the reciprocal interval', () => {
    const e = new ComputeEngine();
    e.declare('x', 'real<2<..<3>');
    e.declare('y', 'real<1<..<2>');
    expect(e.box(['Divide', 'x', 'y']).type.toString()).toBe('real<1<..<3>');
    expect(e.box(['Divide', 1, 'y']).type.toString()).toBe('real<0.5<..<1>');
    // 1/4 is EXACT (4 is a power of two) and inherits the open flag from
    // the open endpoint at 3 → the upper bound stays open; 1/9 is inexact
    // and coarsened → closed.
    expect(e.box(['Power', 'x', -2]).type.toString()).toBe(
      'real<0.1111..<0.25>'
    );
  });

  it('a divisor that admits zero gets no bounds and the sound pole tier (ruled)', () => {
    // `1/z` claimed `real` before this round — unsound: `1/0` evaluates to
    // `~oo` (type `~oo <: infinity`) and `0/0` to `NaN`, neither a `real`.
    // The union is strictly tighter than `number`: a real ÷ real quotient
    // is never a non-real finite complex.
    const e = new ComputeEngine();
    e.declare('z', 'real<-1..1>');
    e.declare('w', 'real<0..1>');
    e.declare('r', 'real');
    for (const d of ['z', 'w', 'r']) {
      const t = e.box(['Divide', 1, d]).type;
      expect(t.toString()).toBe('infinity | nan | real');
      expect(t.matches('number')).toBe(true);
      expect(e.type('complex').matches(t)).toBe(false);
      expect(e.type('~oo').matches(t)).toBe(true);
      expect(e.type('nan').matches(t)).toBe(true);
    }
    // A strictly positive declared divisor restores the real tier.
    e.declare('g', 'real<0<..>');
    expect(e.box(['Divide', 1, 'g']).type.toString()).toBe('real<0<..>');
  });

  it('an open endpoint at zero excludes zero; an unbounded divisor gives an open 0', () => {
    const e = new ComputeEngine();
    e.declare('p', 'real<0<..>');
    expect(e.box(['Divide', 1, 'p']).type.toString()).toBe('real<0<..>');
    e.declare('q', 'real<3<..>');
    // 1/x for x > 3 lies in (0, 1/3): the 0 is the OPEN limit of the
    // unbounded side; 1/3 is inexact, coarsened outward and CLOSED.
    expect(e.box(['Divide', 1, 'q']).type.toString()).toBe(
      'real<0<..0.3334>'
    );
  });

  it('the integer arms: quotient and negative power keep the rational tier with bounds', () => {
    const e = new ComputeEngine();
    e.declare('k', 'integer<1..3>');
    expect(e.box(['Divide', 1, 'k']).type.toString()).toBe(
      'rational<0.3333..1>'
    );
    e.declare('n', 'integer<2..3>');
    expect(e.box(['Power', 'n', -2]).type.toString()).toBe(
      'rational<0.1111..0.25>'
    );
    expect(e.box(['Power', 'n', -3]).type.toString()).toBe(
      'rational<0.03703..0.125>'
    );
  });

  it('a negative power of a base that may be zero is the pole tier, not a finite fallback', () => {
    // `0^-2` evaluates to `~oo`; a base range admitting 0 must not fall
    // back to `rational<0..>` / `real<0..>` (dual-review catch — the same
    // obligation `Divide` meets for a zero-admitting divisor).
    const e = new ComputeEngine();
    e.declare('n', 'integer<-2..2>');
    e.declare('q', 'real<-1..1>');
    e.declare('w', 'real<0..1>');
    for (const [b, n] of [['n', -2], ['n', -1], ['q', -2], ['q', -3], ['w', -2]] as const)
      expect(e.box(['Power', b, n]).type.toString()).toBe('infinity | nan | real');
    // A zero-excluding range restores the finite tier.
    // p ∈ (0, 1], and p = 1 is ATTAINED, so 1/p² attains 1: closed at 1.
    e.declare('p', 'real<0<..1>');
    expect(e.box(['Power', 'p', -2]).type.toString()).toBe('real<1..>');
    e.declare('g', 'real<0<..>');
    expect(e.box(['Power', 'g', -2]).type.matches('real')).toBe(true);
  });

  it('a numerator of unproven finiteness widens the quotient to the extended reals', () => {
    // `x: real | signed_infinity` may be `+oo`; `x / p` is then `+oo`, not
    // a `real`. The non-finite arm handles a PROVABLY infinite numerator;
    // this is the unknown-finiteness residue. The divisor is a finite real
    // that is not zero, so the quotient is never `~oo` or `NaN`: it has the
    // type of the numerator, as `(1/2)·x` does.
    const e = new ComputeEngine();
    e.declare('x', 'real | signed_infinity');
    e.declare('p', 'real<1..2>');
    expect(e.box(['Divide', 'x', 'p']).type.toString()).toBe('real | signed_infinity');
    e.declare('f', 'real<0..1>');
    expect(e.box(['Divide', 'f', 'p']).type.toString()).toBe('real<0..1>');
  });

  it('the underflow gate: a tiny closed base squares to a closed 0, so no reciprocal claim', () => {
    // `real<1e-300..>` mathematically excludes 0, but its square's lower
    // bound underflows to a CLOSED 0 in double arithmetic; feeding that
    // to a reciprocal would be unsound, so the gate is on the COMPUTED
    // power and the pre-existing sign arm answers (dual-review catch).
    const e = new ComputeEngine();
    e.declare('t', 'real<1e-300..>');
    expect(e.box(['Power', 't', -2]).type.toString()).toBe('real<0<..>');
  });

  it('route parity: a structural Power(x, -1) agrees with Divide(1, x)', () => {
    const e = new ComputeEngine();
    e.declare('x', 'real<2<..<3>');
    const viaDivide = e.box(['Divide', 1, 'x']).type.toString();
    const structural = e
      .function('Power', [e.symbol('x'), e.number(-1)], { form: 'structural' })
      .type.toString();
    expect(structural).toBe(viaDivide);
    // 1/3 is inexact (coarsened → CLOSED); 1/2 is exact (2 is a power of
    // two) and inherits the open flag from the open endpoint at 2.
    expect(viaDivide).toBe('real<0.3333..<0.5>');
  });

  it('a structural n-ary Divide is typed one divisor at a time', () => {
    // `x / y / y` is `(x / y) / y`: with `x` in (2, 3) and `y` in (1, 2),
    // `x / y` is in (1, 3), and the quotient by `y` again is in (0.5, 3).
    const e = new ComputeEngine();
    e.declare('x', 'real<2<..<3>');
    e.declare('y', 'real<1<..<2>');
    const t = e
      .function('Divide', [e.symbol('x'), e.symbol('y'), e.symbol('y')], {
        form: 'structural',
      })
      .type.toString();
    expect(t).toBe('real<0.5<..<3>');
  });

  it('a numerator that attains zero attains the quotient 0', () => {
    const e = new ComputeEngine();
    e.declare('a', 'real<0..1>');
    e.declare('y', 'real<1<..<2>');
    expect(e.box(['Divide', 'a', 'y']).type.toString()).toBe('real<0..<1>');
  });
});

describe('quotients and powers of empty-range operands', () => {
  it('a never-typed operand makes the application never, not a matrix', () => {
    // `integer<2<..<3>` normalizes to the EMPTY type `never`, and the
    // bottom type matches every type — `matrix` included — so the shape
    // rewrite in `canonicalPower` turned `Power(m, 2)` into a
    // `MatrixPower` typed `matrix`, and the broadcast exemption saw a
    // matrix too. A value-less operand has no shape: the application is
    // `never`, on every route (pre-existing defect, fixed 2026-08-29).
    const e = new ComputeEngine();
    e.declare('m', 'integer<2<..<3>');
    expect(e.box('m').type.toString()).toBe('never');
    for (const n of [2, -2, -1, 3])
      expect(e.box(['Power', 'm', n]).type.toString()).toBe('never');
    // The VALUE folds must not fire for a never-typed operand either —
    // `isInfinity`/`isFinite`/`isGreater` all answer true for the bottom
    // type, and the infinite-exponent and zero-exponent folds used to
    // read them: `m^∞` folded to `~oo`, `m^0` to 1, `2^m` to `+oo`
    // (found by the Power signature-flip batch, 2026-09-01; the guard is
    // an early-out in `canonicalPower`).
    for (const x of ['PositiveInfinity', 'NegativeInfinity', 0])
      expect(e.box(['Power', 'm', x]).type.toString()).toBe('never');
    expect(e.box(['Power', 2, 'm']).type.toString()).toBe('never');
    expect(e.box(['Add', 'm', 1]).type.toString()).toBe('never');
    expect(e.box(['Sin', 'm']).type.toString()).toBe('never');
    // `canonicalDivide` had the same hole (found by the arithmetic-core
    // signature-flip batch, 2026-09-02) and now carries the same
    // early-out: the NaN arm folded `m / 2` to `NaN` and the `a/∞` arm
    // folded `2 / m` to `0`.
    expect(e.box(['Divide', 'm', 2]).type.toString()).toBe('never');
    expect(e.box(['Divide', 2, 'm']).type.toString()).toBe('never');
    expect(e.box(['Divide', 'm', 'm']).type.toString()).toBe('never');
    // Genuine matrices still take the rewrites.
    e.declare('M', 'matrix');
    expect(e.box(['Power', 'M', 2]).operator).toBe('MatrixPower');
    expect(e.box(['Power', 'M', -1]).operator).toBe('Inverse');
  });
});
