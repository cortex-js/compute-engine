import { widenValueTypes } from '../../../src/common/type/widen-value';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import type { Type } from '../../../src/common/type/types';

describe('widenValueTypes — the §4.3 walker', () => {
  const widenStr = (s: string): string =>
    typeToString(widenValueTypes(parseType(s)));

  it('rewrites numeric value nodes to their tier', () => {
    expect(widenStr('21')).toBe('integer');
    expect(widenStr('0.5')).toBe('real');
    expect(widenStr('0')).toBe('integer');
  });

  it('descends structural nodes', () => {
    // (`list<21>` as a STRING would parse as a dimension, so the list case
    // is built as a node.)
    const listOf21: Type = {
      kind: 'list',
      elements: { kind: 'value', value: 21 },
    };
    expect(typeToString(widenValueTypes(listOf21))).toBe('list<integer>');
    expect(widenStr('tuple<1, 2>')).toBe('tuple<integer, integer>');
    expect(widenStr('21 | string')).toBe('integer | string');
    expect(widenStr('set<0.5>')).toBe('set<real>');
  });

  it('keeps a contravariant literal: a `(0) -> …` parameter survives', () => {
    // Widening a parameter would make the SIGNATURE narrower, not wider.
    expect(widenStr('(0) -> 21')).toBe('(0) -> integer');
  });

  it('a negation flips polarity: `!0` is preserved', () => {
    // The walker passes the intersection through unchanged (it is the
    // REDUCER, not the walker, that rewrites `range & !endpoint` to the
    // open range `real<0<..>` since open-bound ranged types —
    // `parseType` alone builds the unreduced spelling).
    expect(widenStr('(real<0..>) & !0')).toBe('real<0..> & !0');
  });

  it('open ranges are handler claims: they pass through', () => {
    expect(widenStr('integer<0..10>')).toBe('integer<0..10>');
    expect(widenStr('real<0..>')).toBe('real<0..>');
  });

  it('a RATIONAL singleton range widens to its tier: it is literal cargo', () => {
    // A singleton range on the rational tier is the exact-rational literal
    // representation (ruling O9 — the lattice has no value node that keeps
    // the rational tier), so at a covariant storage position it widens
    // exactly like a value node. Contravariant positions keep it, same
    // polarity rule as `value` nodes — and a singleton range on any OTHER
    // tier is an author's narrowing, not literal cargo, and passes through.
    expect(widenStr('rational<0.5..0.5>')).toBe('rational');
    expect(widenStr('(rational<0.5..0.5>) -> integer')).toBe(
      '(rational<0.5..0.5>) -> integer'
    );
    expect(widenStr('integer<5..5>')).toBe('integer<5..5>');
  });

  it('string and boolean value types are leaves', () => {
    expect(widenStr('"abc"')).toBe('"abc"');
  });

  it('rewrites the NaN value node and widens a signed infinity to the pair', () => {
    // The tiers the non-finite singletons widen to since the numeric tree
    // became finite-by-default: NaN has `nan`, and `~oo` has `infinity`.
    // Both used to widen to the top type `number`. A SIGNED infinity
    // widens to the union `signed_infinity` — the only type above the
    // singletons that still separates the signed pair from `~oo` — so the
    // sign-aware claim survives without pinning the contract to the one
    // observed sign.
    const nan: Type = { kind: 'value', value: NaN };
    const inf: Type = { kind: 'value', value: Infinity };
    expect(widenValueTypes(nan)).toBe('nan');
    expect(widenValueTypes(inf)).toEqual(parseType('signed_infinity'));
    expect(widenValueTypes(parseType('~oo'))).toBe('infinity');
  });
});
