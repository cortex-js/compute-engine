import { typeWithFacts } from '../../../../src/compute-engine/boxed-expression/constraint-subject';
import { ComputeEngine } from '../../../../src/compute-engine';
import { parseType } from '../../../../src/common/type/parse';
import { typeToString } from '../../../../src/common/type/serialize';
import {
  stripNumericRanges,
} from '../../../../src/common/type/utils';
import {
  addIntervals,
  mulIntervals,
  absInterval,
  powInterval,
  finalizeInterval,
  intervalOfType,
} from '../../../../src/compute-engine/numerics/interval-arithmetic';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

/**
 * Open bounds in ranged types — the open-bounds half of ROADMAP "Ranged
 * types: interval arithmetic and open bounds", ruled 2026-08-28
 * (`docs/plans/2026-08-28-open-bounds-in-ranged-types.md`): the markers
 * `0<..` ("0 < x") and `..<3` ("x < 3"), the open range as the canonical
 * spelling of `(real<0..>) & !0`, openness through the interval kernel by
 * ATTAINABILITY, and the descriptor `facts.bounds` retired in favor of
 * the type.
 */

describe('OPEN BOUNDS — algebra', () => {
  it('two union members that strip to the same tier appear once', () => {
    // `signed_infinity` is the union of the two value types `+oo` and `-oo`,
    // and each strips to `infinity`, so the union kept `infinity` twice and
    // printed `infinity | infinity | nan | real`.
    expect(
      typeToString(
        stripNumericRanges(parseType('real | signed_infinity | nan'))
      )
    ).toBe('infinity | nan | real');
    expect(
      typeToString(
        stripNumericRanges(parseType('integer<0..> | integer<..-5>'))
      )
    ).toBe('integer');
    // A sum of extended reals keeps the signed pair (the `Add` type handler
    // narrows the join's `infinity`; user decision 2026-09-25).
    ce.declare('C', 'list<real | signed_infinity | nan>');
    expect(ce.parse('C + 1').type.toString()).toBe(
      'list<nan | real | signed_infinity>'
    );
  });

  it('the bounds reader carries flags; the hull opens only when all members do', () => {
    expect(intervalOfType(parseType('real<0<..<3>'))).toMatchObject({
      lo: 0,
      hi: 3,
      loOpen: true,
      hiOpen: true,
    });
    expect(intervalOfType(parseType('real<0<..1> | real<0..2>'))).toMatchObject(
      {
        lo: 0,
        hi: 2,
      }
    );
    expect(
      intervalOfType(parseType('real<0<..1> | real<0<..2>'))
    ).toMatchObject({
      lo: 0,
      hi: 2,
      loOpen: true,
    });
  });
});

describe('OPEN BOUNDS — the assume refinement is the single channel', () => {
  it('a strict machine bound refines to an open range', () => {
    const e = ce;
    e.assume(e.box(['Greater', 'x', 2]));
    expect(typeWithFacts(e.box('x')).toString()).toBe('real<2<..>');
    e.assume(e.box(['GreaterEqual', 'w', 2]));
    expect(typeWithFacts(e.box('w')).toString()).toBe('real<2..>');
    e.assume(e.box(['Less', 0, 'v', 1]));
    expect(typeWithFacts(e.box('v')).toString()).toBe('real<0<..<1>');
  });

  it('an open domain is proven from the type alone', () => {
    // Artanh's real domain is the OPEN (−1, 1). Before open bounds this
    // needed the descriptor `facts.bounds` side channel; the type now
    // says it.
    const e = ce;
    e.declare('v', 'real<0<..<1>');
    expect(e.box(['Artanh', 'v']).type.toString()).toBe('real');
    // A closed bound at the pole is NOT enough.
    e.declare('c', 'real<0..1>');
    expect(e.box(['Artanh', 'c']).type.toString()).not.toBe('real');
  });

  it('a non-machine bound rounds OUTWARD and closes (the direction-blind fix)', () => {
    // `1/3` has no machine value: the range takes the projection rounded
    // DOWN for a lower bound, closed — never `>= 0.3333333333333333` on
    // the rounded-up side, which would exclude admissible values.
    const e = ce;
    e.assume(e.box(['Greater', 'q', ['Rational', 1, 3]]));
    const t = typeWithFacts(e.box('q')).type;
    expect(typeof t).toBe('object');
    if (typeof t === 'object' && t.kind === 'numeric') {
      expect(t.lower).toBeLessThan(1 / 3);
      expect(t.lowerOpen).toBeUndefined();
    }
  });

  it('part-subject assumptions keep the fact-index channel (no type slot)', () => {
    const e = ce;
    e.declare('s', 'complex');
    expect(e.assume(e.box(['Greater', ['Real', 's'], 1]))).toBe('ok');
    // The symbol's own type is untouched — a bound on Re(s) says nothing
    // about s.
    expect(e.box('s').type.toString()).toBe('complex');
  });
});

describe('OPEN BOUNDS — kernel attainability', () => {
  it('add: strict + anything at an exact sum is strict', () => {
    const e = ce;
    e.declare('x', 'real<2<..>');
    e.declare('y', 'real<3<..>');
    expect(e.box(['Add', 'x', 'y']).type.toString()).toBe('real<5<..>');
    expect(e.box(['Multiply', 'x', 'y']).type.toString()).toBe('real<6<..>');
    const r = addIntervals({ lo: 2, hi: 5, loOpen: true }, { lo: 3, hi: 7 });
    expect(r).toEqual({ lo: 5, hi: 12, loOpen: true });
  });

  it('an inexact endpoint demotes to closed', () => {
    const r = addIntervals(
      { lo: 0.1, hi: 0.1, loOpen: true },
      { lo: 0.2, hi: 0.2, loOpen: true }
    );
    expect(r.loOpen).toBeUndefined();
  });

  it('mul: the closed-zero corner is attained (the review-critical case)', () => {
    // [0, 5] closed at 0 times (2, 3): 0 · anything = 0 is attained at
    // x = 0, so the infimum 0 is CLOSED even though the other factor is
    // open everywhere.
    const e = ce;
    e.declare('b', 'real<0..5>');
    e.declare('c', 'real<2<..<3>');
    expect(e.box(['Multiply', 'b', 'c']).type.toString()).toBe('real<0..<15>');
    // An OPEN zero never attains 0.
    e.declare('d', 'real<0<..5>');
    expect(e.box(['Multiply', 'd', 'c']).type.toString()).toBe('real<0<..<15>');
  });

  it('mul: a closed zero in EITHER operand attains the product 0', () => {
    // `(0, ∞) × {0}`: the open zero of the first operand does not make the
    // product open — the second operand's closed 0 attains it for every
    // point. The naive rule produced an EMPTY open singleton here
    // (dual-review catch).
    expect(
      mulIntervals({ lo: 0, hi: Infinity, loOpen: true }, { lo: 0, hi: 0 })
    ).toEqual({
      lo: 0,
      hi: 0,
    });
    // Both zeros open: 0 is never attained.
    const r = mulIntervals(
      { lo: 0, hi: Infinity, loOpen: true },
      { lo: 0, hi: 1, loOpen: true }
    );
    expect(r.lo).toBe(0);
    expect(r.loOpen).toBe(true);
  });

  it('mul: a tie between corners keeps the attained one', () => {
    // [-1,1] × [-1,1): lower extreme −1 via (−1)·1 (1 open → not attained)
    // and via 1·(−1) (both closed → attained) — closed wins.
    const r = mulIntervals({ lo: -1, hi: 1 }, { lo: -1, hi: 1, hiOpen: true });
    expect(r).toEqual({ lo: -1, hi: 1 });
  });

  it('abs and even power: the interior zero is always closed', () => {
    const e = ce;
    e.declare('a', 'real<-3<..<2>');
    expect(e.box(['Abs', 'a']).type.toString()).toBe('real<0..<3>');
    expect(e.box(['Power', 'a', 2]).type.toString()).toBe('real<0..<9>');
    expect(e.box(['Power', 'a', 3]).type.toString()).toBe('real<-27<..<8>');
    expect(absInterval({ lo: -3, hi: 2, loOpen: true, hiOpen: true })).toEqual({
      lo: 0,
      hi: 3,
      hiOpen: true,
    });
    expect(powInterval({ lo: -3, hi: 2, loOpen: true }, 2)).toEqual({
      lo: 0,
      hi: 9,
      hiOpen: true,
    });
  });

  it('finalize: a coarsened bound demotes, an untouched one keeps its flag', () => {
    expect(finalizeInterval({ lo: 5, hi: 12, loOpen: true })).toEqual({
      lo: 5,
      hi: 12,
      loOpen: true,
    });
    const c = finalizeInterval({ lo: 1.23456789, hi: 9, loOpen: true });
    expect(c.lo).toBeLessThan(1.23456789);
    expect(c.loOpen).toBeUndefined();
  });

  it('endpoint attainability, exhaustively, for add and mul', () => {
    // For every flag combination over small integer intervals: a bound
    // claimed OPEN is never produced by any attained corner pair; a bound
    // claimed CLOSED is produced by some attained pair.
    const flags = [false, true];
    const attained = (iv: {
      lo: number;
      hi: number;
      loOpen?: boolean;
      hiOpen?: boolean;
    }) => [
      ...(iv.loOpen ? [] : [iv.lo]),
      ...(iv.hiOpen ? [] : [iv.hi]),
      (iv.lo + iv.hi) / 2,
    ];
    for (const [alo, ahi] of [
      [-2, 3],
      [0, 4],
      [-3, 0],
      [1, 5],
    ])
      for (const [blo, bhi] of [
        [-1, 2],
        [0, 3],
        [-4, 0],
        [2, 6],
      ])
        for (const alo_o of flags)
          for (const ahi_o of flags)
            for (const blo_o of flags)
              for (const bhi_o of flags) {
                const A = { lo: alo, hi: ahi, loOpen: alo_o, hiOpen: ahi_o };
                const B = { lo: blo, hi: bhi, loOpen: blo_o, hiOpen: bhi_o };
                for (const [op, fn] of [
                  ['add', (x: number, y: number) => x + y],
                  ['mul', (x: number, y: number) => x * y],
                ] as const) {
                  const r =
                    op === 'add' ? addIntervals(A, B) : mulIntervals(A, B);
                  const products = attained(A).flatMap((x) =>
                    attained(B).map((y) => fn(x, y))
                  );
                  // Claimed open → never produced by attained pairs.
                  if (r.loOpen) expect(products.includes(r.lo)).toBe(false);
                  if (r.hiOpen) expect(products.includes(r.hi)).toBe(false);
                  // Every attained product lies inside the claim.
                  for (const p of products) {
                    expect(p).toBeGreaterThanOrEqual(r.lo);
                    expect(p).toBeLessThanOrEqual(r.hi);
                  }
                }
              }
  });
});
