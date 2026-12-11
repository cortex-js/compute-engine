import { BoxedType } from '../../../src/common/type/boxed-type';
import { isSubtype } from '../../../src/common/type/subtype';

describe('SYM P0-9 — negation subtype is sound both directions', () => {
  it('!A <: S only for top types', () => {
    expect(isSubtype('!integer', 'string')).toBe(false);
  });

  it('A <: !B requires A and B disjoint', () => {
    // integer<0..10> overlaps integer<5..20>, so it is NOT a subtype of its
    // complement.
    expect(isSubtype('integer<0..10>', '!integer<5..20>')).toBe(false);
    // disjoint ranges → subtype of the complement
    expect(isSubtype('integer<0..3>', '!integer<5..20>')).toBe(true);
    // integers are never strings → subtype of !string
    expect(isSubtype('integer', '!string')).toBe(true);
  });
});

describe('Tycho item 92 — a union is assignable only when EVERY arm is', () => {
  it('a union does not match a single arm, whatever the SHAPE of the target', () => {
    // Composite target (was any-branch: `true`) and primitive target
    // (already all-branch) now answer the same question the same way.
    const t = new BoxedType(
      'list<tuple<number,number,number>> | tuple<number,number,number>'
    );
    expect(t.matches('tuple<number, number, number>')).toBe(false);
    expect(t.matches('list<unknown>')).toBe(false);
    expect(new BoxedType('number | list<number>').matches('number')).toBe(false);
  });

  it('a union matches a target that covers every arm', () => {
    // A tuple is not a collection (`docs/plans/2026-11-29-tuple-as-value.md`,
    // item 1): the tuple arm needs a `tuple` arm in the target.
    expect(
      new BoxedType('list<tuple<number,number,number>> | tuple<number,number,number>')
        .matches('collection')
    ).toBe(false);
    expect(
      new BoxedType('list<tuple<number,number,number>> | tuple<number,number,number>')
        .matches('collection | tuple')
    ).toBe(true);
    expect(
      new BoxedType('number | list<number>').matches('collection | number')
    ).toBe(true);
    expect(new BoxedType('integer | real').matches('real')).toBe(true);
    expect(new BoxedType('list<integer> | list<real>').matches('list<real>')).toBe(
      true
    );
  });
});
