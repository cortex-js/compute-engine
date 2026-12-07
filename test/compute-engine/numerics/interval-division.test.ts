import {
  negInterval,
  absInterval,
  powInterval,
  recipInterval,
  divIntervals,
  powIntervalSigned,
  intervalExcludesZero,
  mulIntervals,
  type Interval,
} from '../../../src/compute-engine/numerics/interval-arithmetic';

const iv = (lo: number, hi: number, loOpen?: boolean, hiOpen?: boolean): Interval => {
  const r: Interval = { lo, hi };
  if (loOpen) r.loOpen = true;
  if (hiOpen) r.hiOpen = true;
  return r;
};

/** Exact dyadic comparison helpers: a double is a dyadic rational. */
const dy = (x: number): [bigint, bigint] => {
  let n = x;
  let d = 1n;
  while (!Number.isInteger(n)) {
    n *= 2;
    d *= 2n;
  }
  return [BigInt(n), d];
};

describe('interval division and reciprocal boundaries', () => {
  it('reciprocal overflow saturates by direction, gated on the RESULT', () => {
    // 1/x is finite iff |x| >= 2^-1023: MIN_VALUE and 1/MAX_VALUE overflow.
    for (const x of [Number.MIN_VALUE, 1 / Number.MAX_VALUE, Math.pow(2, -1024)]) {
      const r = recipInterval(iv(x, x))!;
      expect(r.lo).toBe(Number.MAX_VALUE);
      expect(r.hi).toBe(Infinity);
    }
    // A subnormal divisor with a FINITE reciprocal must NOT saturate
    // (saturating the lower bound to MAX_VALUE would exceed 5e307).
    const s = recipInterval(iv(2e-308, 2e-308))!;
    expect(s.lo).toBeLessThanOrEqual(5e307);
    expect(s.hi).toBeGreaterThanOrEqual(5e307);
    expect(Number.isFinite(s.hi)).toBe(true);
    // The exact threshold: 2^-1023 reciprocates exactly.
    const t = recipInterval(iv(Math.pow(2, -1023), Math.pow(2, -1023)))!;
    expect(t.lo).toBe(t.hi);
  });

  it('exactness is a bit test, not Math.log2', () => {
    // A near-neighbor of a power of two: Math.log2 rounds to an integer
    // here, but the reciprocal is NOT exact and must be stepped.
    const nb = 2.225073858507202e-308;
    expect(Number.isInteger(Math.log2(nb))).toBe(true); // the trap
    const r = recipInterval(iv(nb, nb))!;
    expect(r.lo).toBeLessThan(r.hi);
    // Genuine powers of two reciprocate exactly across the exponent range.
    for (const ex of [-1022, -600, -1, 0, 1, 40, 600, 1023]) {
      const x = Math.pow(2, ex);
      const e = recipInterval(iv(x, x))!;
      expect(e.lo).toBe(e.hi);
      expect(e.lo).toBe(1 / x);
    }
  });

  it('a saturating power-of-two divisor endpoint stays sound with either flag', () => {
    // 2^-1030 is a power of two whose reciprocal overflows: dirRecip
    // saturates to MAX_VALUE, and the openness flag is decided from the
    // divisor endpoint alone. Either flag is sound (the true value exceeds
    // MAX_VALUE), but the bound must be MAX_VALUE, finite, on the inside.
    const tiny = Math.pow(2, -1030);
    for (const open of [false, true]) {
      const r = recipInterval(iv(tiny, tiny, false, open))!;
      expect(r.lo).toBe(Number.MAX_VALUE);
      expect(r.hi).toBe(Infinity);
    }
  });

  it('the reciprocal of an unbounded divisor is an OPEN 0 only for a finite-tier divisor', () => {
    // A `real` divisor's +∞ endpoint means "unbounded": 1/x > 0 always,
    // so the 0 is open. A `signed_infinity` divisor may BE +∞, whose
    // reciprocal is exactly 0: the 0 must be closed (the flag is the
    // `finite` mark the reader sets for finite tiers).
    const fin = recipInterval({ lo: 3, hi: Infinity, finite: true })!;
    expect(fin.lo).toBe(0);
    expect(fin.loOpen).toBe(true);
    const ext = recipInterval({ lo: 3, hi: Infinity })!;
    expect(ext.lo).toBe(0);
    expect(ext.loOpen).toBeUndefined();
  });

  it('the finite mark survives the reciprocal, so 0 / x is exactly 0 (kernel)', () => {
    // `divIntervals` is recip then mul; without the mark carried through
    // the reciprocal the `0 × unbounded` tightening never fired for a
    // quotient (dual-review catch).
    const x = { lo: 0, hi: 5, loOpen: true, finite: true };
    expect(recipInterval(x)?.finite).toBe(true);
    const q = divIntervals({ lo: 0, hi: 0, finite: true }, x)!;
    expect(q).toMatchObject({ lo: 0, hi: 0 });
    // and through negate / abs / power
    expect(negInterval(x).finite).toBe(true);
    expect(absInterval({ lo: -3, hi: 2, finite: true }).finite).toBe(true);
    expect(powInterval({ lo: -3, hi: 2, finite: true }, 2)?.finite).toBe(true);
  });

  it('open-at-zero limits and infinite endpoints, all four shapes', () => {
    expect(recipInterval(iv(0, 1, true))).toEqual({ lo: 1, hi: Infinity });
    expect(recipInterval(iv(-1, 0, false, true))).toEqual({ lo: -Infinity, hi: -1 });
    expect(recipInterval({ ...iv(0, Infinity, true), finite: true })).toMatchObject({ lo: 0, hi: Infinity, loOpen: true });
    expect(recipInterval({ ...iv(-Infinity, 0, false, true), finite: true })).toMatchObject({ lo: -Infinity, hi: 0, hiOpen: true });
    // A closed zero admits zero: no reciprocal.
    expect(recipInterval(iv(0, 1))).toBeUndefined();
    expect(recipInterval(iv(-1, 1))).toBeUndefined();
    expect(intervalExcludesZero(iv(-1, 1))).toBe(false);
  });

  it('openness follows attainability plus exactness', () => {
    // 1/4 exact + open 4 → open; 1/3 inexact → closed even from an open 3.
    const r = recipInterval(iv(3, 4, true, true))!;
    expect(r.lo).toBe(0.25);
    expect(r.loOpen).toBe(true);
    expect(r.hiOpen).toBeUndefined();
    expect(r.hi).toBeGreaterThan(1 / 3);
  });

  it('the composition needs no signed zero: the open 0 corner never attains', () => {
    // A FINITE-tier (-∞, 0) recip → (-∞, 0 open); times [1, 2] → (-∞, 0 open).
    // (Without the finite mark the divisor may BE -∞ and the 0 is closed —
    // see the finite-only gate pin above.)
    const q = divIntervals(iv(1, 2), { ...iv(-Infinity, 0, false, true), finite: true })!;
    expect(q.hi).toBe(0);
    expect(q.hiOpen).toBe(true);
    expect(q.lo).toBe(-Infinity);
    // A numerator attaining 0 makes the quotient attain 0 (closed corner).
    const z = divIntervals(iv(0, 2), iv(1, 2))!;
    expect(z.lo).toBe(0);
    expect(z.loOpen).toBeUndefined();
  });

  it('exact enclosure: random reciprocals and quotients, bigint-verified', () => {
    for (let i = 0; i < 20000; i++) {
      const ex = Math.floor(Math.random() * 2000) - 1000;
      const x = (Math.random() < 0.5 ? -1 : 1) * (1 + Math.random()) * Math.pow(2, ex);
      if (!Number.isFinite(x) || x === 0) continue;
      const r = recipInterval(iv(x, x))!;
      const [xn, xd] = dy(x); // 1/x = xd/xn
      const pos = xn > 0n;
      if (Number.isFinite(r.lo)) {
        const [ln, ld] = dy(r.lo);
        expect(pos ? ln * xn <= ld * xd : ln * xn >= ld * xd).toBe(true);
      }
      if (Number.isFinite(r.hi)) {
        const [hn, hd] = dy(r.hi);
        expect(pos ? hn * xn >= hd * xd : hn * xn <= hd * xd).toBe(true);
      }
    }
    for (let i = 0; i < 10000; i++) {
      const a = (Math.random() - 0.5) * 1e6;
      const b = (Math.random() < 0.5 ? -1 : 1) * (0.001 + Math.random() * 1e3);
      const q = divIntervals(iv(a, a), iv(b, b))!;
      const [an, ad] = dy(a);
      const [bn, bd] = dy(b);
      let num = an * bd;
      let den = ad * bn;
      if (den < 0n) {
        num = -num;
        den = -den;
      }
      const [ln, ld] = dy(q.lo);
      const [hn, hd] = dy(q.hi);
      expect(ln * den <= ld * num).toBe(true);
      expect(hn * den >= hd * num).toBe(true);
    }
  });

  it('attainability battery for quotients over small-integer intervals', () => {
    const flags = [false, true];
    const attained = (x: Interval) => [
      ...(x.loOpen ? [] : [x.lo]),
      ...(x.hiOpen ? [] : [x.hi]),
      (x.lo + x.hi) / 2,
    ];
    for (const [alo, ahi] of [[-2, 3], [0, 4], [-3, 0], [1, 5]])
      for (const [blo, bhi] of [[1, 2], [2, 4], [-4, -1], [-2, -1]])
        for (const alo_o of flags)
          for (const ahi_o of flags)
            for (const blo_o of flags)
              for (const bhi_o of flags) {
                const A = iv(alo, ahi, alo_o, ahi_o);
                const B = iv(blo, bhi, blo_o, bhi_o);
                const r = divIntervals(A, B)!;
                const quotients = attained(A).flatMap((x) => attained(B).map((y) => x / y));
                if (r.loOpen) expect(quotients.includes(r.lo)).toBe(false);
                if (r.hiOpen) expect(quotients.includes(r.hi)).toBe(false);
                for (const q of quotients) {
                  expect(q).toBeGreaterThanOrEqual(r.lo);
                  expect(q).toBeLessThanOrEqual(r.hi);
                }
              }
  });

  it('powIntervalSigned: negative exponents, both parities, n = 0 declined', () => {
    expect(powIntervalSigned(iv(2, 3), -2)).toEqual(
      mulIntervals(iv(1, 1), recipInterval(iv(4, 9))!)
    );
    const odd = powIntervalSigned(iv(-3, -2), -3)!;
    expect(odd.lo).toBeLessThanOrEqual(-1 / 8);
    expect(odd.hi).toBeGreaterThanOrEqual(-1 / 27);
    expect(powIntervalSigned(iv(2, 3), 0)).toBeUndefined();
    expect(powIntervalSigned(iv(-1, 1), -2)).toBeUndefined(); // admits zero
  });
});

test('a negative power with underflow in its denominator declines its bounds', () => {
  expect(powIntervalSigned(iv(1e-300, Infinity), -2)).toBeUndefined();
});
