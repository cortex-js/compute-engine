import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import { isSubtype } from '../../../src/common/type/subtype';
import { reduceType } from '../../../src/common/type/reduce';
import {
  negateNumericType,
  positiveRangeType,
  negativeRangeType,
  signOfType,
  stripNumericRanges,
} from '../../../src/common/type/utils';

/**
 * Open bounds in ranged types — the open-bounds half of ROADMAP "Ranged
 * types: interval arithmetic and open bounds", ruled 2026-08-28
 * (`docs/plans/2026-08-28-open-bounds-in-ranged-types.md`): the markers
 * `0<..` ("0 < x") and `..<3` ("x < 3"), the open range as the canonical
 * spelling of `(real<0..>) & !0`, openness through the interval kernel by
 * ATTAINABILITY, and the descriptor `facts.bounds` retired in favor of
 * the type.
 */

const T = (s: string) => typeToString(parseType(s));
const R = (s: string) => typeToString(reduceType(parseType(s)));

describe('OPEN BOUNDS — grammar', () => {
  it('parses and round-trips every marker combination', () => {
    for (const s of [
      'real<0<..>',
      'real<0..<3>',
      'real<0<..<3>',
      'real<..<3>',
      'real<0..3>',
      'real<-1.5<..<-1.4>',
      'real<0..<1e-10>',
      'rational<0<..<1>',
      'list<real<0<..<3>>',
    ])
      expect(T(s)).toBe(s);
  });

  it('marker adjacency is lexically mandatory', () => {
    for (const s of [
      'real<0 <..>',
      'real<0< ..>',
      'real<0..< 3>',
      'real<0 > ..>',
    ])
      expect(() => parseType(s)).toThrow();
  });

  it('a marker needs a finite bound', () => {
    for (const s of [
      'real<0<..<>',
      'real<<..3>',
      'real<0<..<oo>',
      'real<-oo<..>',
    ])
      expect(() => parseType(s)).toThrow();
  });

  it('the where-clause scanner does not read a marker as a bracket', () => {
    const s = '(x: T, y: U) -> T where T: real<0..<3>, U: real<1<..<2>';
    expect(T(s)).toBe(s);
    // …and still reads the opening bracket of an unbounded-lower range
    // (`real<..3>`) as a bracket, not as a `<..` marker — otherwise the
    // depth count goes negative and the next clause comma is lost
    // (dual-review catch).
    const u = '(x: T, y: U) -> T where T: real<..3>, U: integer';
    expect(T(u)).toBe(u);
  });

  it('a negative bound after an open marker lexes', () => {
    expect(T('real<-5<..<-3>')).toBe('real<-5<..<-3>');
    expect(T('real<..<-3>')).toBe('real<..<-3>');
    // An inverted range is a parse error, open or closed (`real<3..1>`
    // errors today; the open form does not get a different answer).
    expect(() => parseType('real<0<..<-3>')).toThrow();
  });

  it('old spellings stay parseable and reduce to the open range', () => {
    expect(R('(real<0..>) & !0')).toBe('real<0<..>');
    expect(R('(real<..0>) & !0')).toBe('real<..<0>');
  });
});

describe('OPEN BOUNDS — the normal form', () => {
  it('composes exclusions at both endpoints in either order', () => {
    expect(R('(real<0..1>) & !0 & !1')).toBe('real<0<..<1>');
    expect(R('(real<0..1>) & !1 & !0')).toBe('real<0<..<1>');
    // Negations written FIRST merge by De Morgan into `!(0 | 1)` before
    // the range is offered to them; the rewrite reads every excluded
    // value out of that union (dual-review catch — this order used to
    // stop at `!(0 | 1) & real<0..1>`).
    expect(R('!0 & !1 & real<0..1>')).toBe('real<0<..<1>');
    // A merged exclusion with an INTERIOR value keeps that hole.
    expect(R('!0 & !0.5 & real<0..1>')).toBe('real<0<..1> & !0.5');
  });

  it('a closed non-integral bound on an integer tier tightens inward', () => {
    // Not open-bound syntax at all — the single range constructor now
    // normalizes every integer-tier bound to the tier's own members
    // (`integer<0.5..3.5>` has exactly the members of `integer<1..3>`).
    expect(T('integer<0.5..3.5>')).toBe('integer<1..3>');
    expect(T('integer<0.5..0.9>')).toBe('never');
  });

  it('drops redundant and outside exclusions, keeps interior ones', () => {
    expect(R('(real<0<..>) & !0')).toBe('real<0<..>');
    expect(R('(real<0..1>) & !5')).toBe('real<0..1>');
    expect(R('(real<0..1>) & !0.5')).toBe('real<0..1> & !0.5');
  });

  it('empties normalize to never', () => {
    expect(T('real<0<..0>')).toBe('never');
    expect(T('real<0..<0>')).toBe('never');
    expect(R('(real<5..5>) & !5')).toBe('never');
    expect(R('real<0..<1> & real<1..2>')).toBe('never');
  });

  it('an open integer bound beyond 2^53 keeps its flag (successor unrepresentable)', () => {
    // `floor(k) + 1` rounds back to `k` itself there; clearing the flag
    // would admit the excluded endpoint (dual-review catch).
    expect(T('integer<9007199254740992<..>')).toBe(
      'integer<9007199254740992<..>'
    );
    expect(
      isSubtype(
        parseType('9007199254740992'),
        parseType('integer<9007199254740992<..>')
      )
    ).toBe(false);
  });

  it('integer tiers normalize open bounds away', () => {
    expect(T('integer<0<..>')).toBe('integer<1..>');
    expect(T('integer<0<..<2>')).toBe('integer<1..1>');
    expect(T('integer<0<..<1>')).toBe('never');
    expect(T('integer<-0.5<..>')).toBe('integer<0..>');
    expect(R('(integer<0..>) & !0')).toBe('integer<1..>');
  });

  it('-0 is the endpoint 0', () => {
    expect(T('real<-0<..>')).toBe('real<0<..>');
  });

  it('positive/negative constructors build open ranges', () => {
    expect(typeToString(positiveRangeType('real'))).toBe('real<0<..>');
    expect(typeToString(negativeRangeType('real'))).toBe('real<..<0>');
    expect(typeToString(positiveRangeType('integer'))).toBe('integer<1..>');
  });
});

describe('OPEN BOUNDS — algebra', () => {
  it('meet: tighter wins, open wins on ties', () => {
    expect(R('real<0..2> & real<0<..3>')).toBe('real<0<..2>');
    expect(R('real<0<..3> & real<1..2>')).toBe('real<1..2>');
  });

  it('subtype, range vs range: open ⊂ closed, closed ⊄ open', () => {
    expect(isSubtype(parseType('real<0<..>'), parseType('real<0..>'))).toBe(
      true
    );
    expect(isSubtype(parseType('real<0..>'), parseType('real<0<..>'))).toBe(
      false
    );
    expect(isSubtype(parseType('real<1..2>'), parseType('real<0<..<3>'))).toBe(
      true
    );
  });

  it('subtype, value vs range: an open endpoint excludes its own value', () => {
    expect(isSubtype(parseType('0'), parseType('real<0<..>'))).toBe(false);
    expect(isSubtype(parseType('0'), parseType('real<0..>'))).toBe(true);
    expect(isSubtype(parseType('3'), parseType('real<0..<3>'))).toBe(false);
    expect(isSubtype(parseType('2.9'), parseType('real<0..<3>'))).toBe(true);
  });

  it('sign reads strictness off the flag', () => {
    expect(signOfType(parseType('real<0<..>'))).toBe('positive');
    expect(signOfType(parseType('real<..<0>'))).toBe('negative');
    expect(signOfType(parseType('real<0..>'))).toBe('non-negative');
  });

  it('negate reflects bounds and flags; strip drops both', () => {
    expect(typeToString(negateNumericType(parseType('real<0<..<3>')))).toBe(
      'real<-3<..<0>'
    );
    expect(typeToString(stripNumericRanges(parseType('real<0<..<3>')))).toBe(
      'real'
    );
  });
});
