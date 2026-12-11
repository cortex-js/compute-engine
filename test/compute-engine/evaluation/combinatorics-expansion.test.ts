import { engine as ce } from '../../utils';

describe('Binomial symbolic expansion (Wester B13)', () => {
  it('expands Binomial(n, 3) to the falling-factorial form', () => {
    expect(ce.expr(['Binomial', 'n', 3]).evaluate().json).toEqual([
      'Divide',
      ['Multiply', 'n', ['Subtract', 'n', 1], ['Subtract', 'n', 2]],
      6,
    ]);
  });

  it('expands Binomial(n, 2)', () => {
    expect(ce.expr(['Binomial', 'n', 2]).evaluate().json).toEqual([
      'Divide',
      ['Multiply', 'n', ['Subtract', 'n', 1]],
      2,
    ]);
  });

  it('returns 1 for Binomial(n, 0)', () => {
    expect(ce.expr(['Binomial', 'n', 0]).evaluate().json).toEqual(1);
  });

  it('returns n for Binomial(n, 1)', () => {
    expect(ce.expr(['Binomial', 'n', 1]).evaluate().json).toEqual('n');
  });

  it('stays inert for a symbolic second argument', () => {
    expect(ce.expr(['Binomial', 'n', 'k']).evaluate().json).toEqual([
      'Binomial',
      'n',
      'k',
    ]);
  });

  it('still evaluates a fully numeric Binomial', () => {
    expect(ce.expr(['Binomial', 8, 3]).evaluate().json).toEqual(56);
  });

  // CE-1855: a rational `n` gives an exact rational, as the Pochhammer
  // symbol that defines it does.
  it('gives an exact rational for a rational n', () => {
    const ev = (n: unknown, k: number) =>
      ce.box(['Binomial', n, k] as any).evaluate().json;
    expect(ev(['Rational', 1, 2], 2)).toEqual(['Rational', -1, 8]);
    expect(ev(['Rational', -3, 2], 3)).toEqual(['Rational', -35, 16]);
    expect(ev(['Rational', 1, 3], 5)).toEqual(['Rational', 22, 729]);
    expect(ev(['Rational', 1, 2], 0)).toEqual(1);
    expect(ev(['Rational', 1, 2], -3)).toEqual(0);
    expect(ce.box(['Choose', ['Rational', 1, 2], 2]).evaluate().json).toEqual([
      'Rational',
      -1,
      8,
    ]);
  });

  it('agrees with the falling factorial past the expansion cap', () => {
    // n(n-1)…(n-29)/30! with n = 7/3, as the product of the 30 factors.
    const factors = Array.from({ length: 30 }, (_, i) => [
      'Rational',
      7 - 3 * i,
      3,
    ]);
    const p = ce
      .box(['Divide', ['Multiply', ...factors], ['Factorial', 30]] as any)
      .evaluate();
    const b = ce.box(['Binomial', ['Rational', 7, 3], 30]).evaluate();
    expect(b.operator).toBe('Rational');
    expect(b.isSame(p)).toBe(true);
    expect(b.N().re).toBeCloseTo(
      ce.box(['Binomial', ['Rational', 7, 3], 30]).N().re,
      12
    );
  });

  it('stays unevaluated for a rational n when the result is too large', () => {
    expect(
      ce.box(['Binomial', ['Rational', 1, 2], 100_000_000]).evaluate().operator
    ).toBe('Binomial');
  });

  it('gives an exact value for a radical n', () => {
    const b = ce.box(['Binomial', ['Sqrt', 2], 2]).evaluate();
    expect(b.json).toEqual([
      'Multiply',
      ['Divide', ['Sqrt', 2], 2],
      ['Add', -1, ['Sqrt', 2]],
    ]);
    expect(b.N().re).toBeCloseTo((2 - Math.SQRT2) / 2, 14);
  });

  it('agrees numerically with the expansion at n = 7', () => {
    // Binomial(7, 3) = 35; substitute into the expanded form. The expanded
    // form is returned non-canonically (to preserve the factored structure),
    // so re-box it canonically before substituting.
    const expanded = ce.expr(['Binomial', 'n', 3]).evaluate();
    expect(ce.box(expanded.json).subs({ n: 7 }).N().json).toEqual(35);
  });
});

describe('Pochhammer symbolic expansion (Wester B13)', () => {
  it('expands Pochhammer(a, 3) to the rising-factorial form', () => {
    expect(ce.expr(['Pochhammer', 'a', 3]).evaluate().json).toEqual([
      'Multiply',
      'a',
      ['Add', 'a', 1],
      ['Add', 'a', 2],
    ]);
  });

  it('returns 1 for Pochhammer(a, 0)', () => {
    expect(ce.expr(['Pochhammer', 'a', 0]).evaluate().json).toEqual(1);
  });

  it('returns a for Pochhammer(a, 1)', () => {
    expect(ce.expr(['Pochhammer', 'a', 1]).evaluate().json).toEqual('a');
  });

  // Regression (nightly exactness grid): the numeric-argument branch built its
  // terms with the `.add()` METHOD, which folds two exact literals to a machine
  // float — so `(√2)_2` returned 3.41421356… instead of the exact `2 + √2`.
  // The symbolic branch alongside it already used `ce.function('Add', …)`.
  it('an exact irrational first argument stays exact', () => {
    const r = ce.expr(['Pochhammer', ['Sqrt', 2], 2]).evaluate();
    expect((r as unknown as { isExact?: boolean }).isExact).not.toBe(false);
    // (√2)_2 = √2(√2+1) = 2 + √2
    expect(r.N().re).toBeCloseTo(2 + Math.SQRT2, 12);
    const r3 = ce.expr(['Pochhammer', ['Sqrt', 2], 3]).evaluate();
    expect((r3 as unknown as { isExact?: boolean }).isExact).not.toBe(false);
    expect(r3.N().re).toBeCloseTo(
      Math.SQRT2 * (Math.SQRT2 + 1) * (Math.SQRT2 + 2),
      12
    );
  });

  it('stays inert for a symbolic second argument', () => {
    expect(ce.expr(['Pochhammer', 'a', 'k']).evaluate().json).toEqual([
      'Pochhammer',
      'a',
      'k',
    ]);
  });

  it('folds a numeric first argument (float)', () => {
    // 3.5 · 4.5 · 5.5 = 86.625
    expect(ce.expr(['Pochhammer', 3.5, 3]).evaluate().json).toEqual(86.625);
  });

  it('folds a numeric first argument exactly (integer)', () => {
    // 5 · 6 · 7 = 210
    expect(ce.expr(['Pochhammer', 5, 3]).evaluate().json).toEqual(210);
  });

  it('agrees numerically with the expansion at a = 3.5', () => {
    const expanded = ce.expr(['Pochhammer', 'a', 3]).evaluate();
    expect(ce.box(expanded.json).subs({ a: 3.5 }).N().json).toEqual(86.625);
  });
});
