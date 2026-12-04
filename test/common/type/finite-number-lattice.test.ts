import { BoxedType } from '../../../src/common/type/boxed-type';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import {
  isSubtype,
  isPrimitiveSubtype,
  meetPrimitiveTypes,
  widen,
} from '../../../src/common/type/subtype';
import { isNonRealNumber } from '../../../src/common/type/utils';
import { widenValueTypes } from '../../../src/common/type/widen-value';
import { reduceType } from '../../../src/common/type/reduce';
import type { Type } from '../../../src/common/type/types';

// The numeric lattice distinguishes finite numbers, infinities and NaN.
// Singleton value types and inferred assignment types follow that lattice.

const t = (s: string): Type => {
  const parsed = parseType(s);
  expect(parsed).toBeDefined();
  return parsed!;
};

describe('Numeric primitive syntax', () => {
  it('parses `infinity` and `nan` as primitives, not as value literals', () => {
    // A primitive is a BARE STRING in the type AST; a value literal is an
    // object with `kind: 'value'`. Before Phase 0 the lowercase words were
    // value keywords in the lexer, so this is what changed.
    expect(t('infinity')).toBe('infinity');
    expect(t('nan')).toBe('nan');
  });

  it('keeps the value spellings of the infinities and of NaN', () => {
    for (const spelling of ['oo', '∞', 'Infinity', '+oo', '+∞', '+infinity'])
      expect(typeToString(t(spelling))).toBe('+oo');
    for (const spelling of ['-oo', '-∞', '-infinity'])
      expect(typeToString(t(spelling))).toBe('-oo');
    expect(typeToString(t('NaN'))).toBe('NaN');
  });

  it('parses the unsigned complex infinity `~oo` and `~∞`', () => {
    expect(typeToString(t('~oo'))).toBe('~oo');
    expect(typeToString(t('~∞'))).toBe('~oo');
  });

  it('rejects a `~` that does not start `~oo`', () => {
    expect(() => parseType('~x')).toThrow();
    expect(() => parseType('~')).toThrow();
  });

  it('still rejects a NaN bound in a numeric range', () => {
    // `nan` is no longer a value token, so it is no longer a bound the range
    // grammar can read. The parse must still FAIL rather than silently
    // truncate (the pin in `test/common/types.test.ts`, case F17).
    expect(() => parseType('integer<nan..10>')).toThrow();
  });

  it('round-trips serialize -> reparse', () => {
    for (const spelling of ['infinity', 'nan', '+oo', '-oo', '~oo']) {
      const original = t(spelling);
      const reparsed = t(typeToString(original));
      expect(isSubtype(original, reparsed)).toBe(true);
      expect(isSubtype(reparsed, original)).toBe(true);
    }
  });
});

describe('Numeric primitive subtyping', () => {
  it('places `infinity` between `number` and the signed pair', () => {
    // The signed pair is no longer a primitive of its own: it is spelled as
    // the union of the two singleton value types, so the tier relation is
    // asked of the union rather than of `isPrimitiveSubtype`.
    expect(isPrimitiveSubtype('infinity', 'number')).toBe(true);
    expect(isSubtype(t('signed_infinity'), 'infinity')).toBe(true);
    expect(isSubtype('infinity', t('signed_infinity'))).toBe(false);
  });

  it('keeps `infinity` out of `complex` and its subtypes', () => {
    // An unsigned infinity is not a complex number, so `infinity` is NOT below
    // `complex`. The signed pair `signed_infinity` is not below it either: the bare
    // names denote the finite values alone.
    for (const above of ['complex', 'real', 'rational', 'integer'] as const)
      expect(isPrimitiveSubtype('infinity', above)).toBe(false);
  });

  it('makes `nan` a subtype of `number` and of nothing else numeric', () => {
    expect(isPrimitiveSubtype('nan', 'number')).toBe(true);
    for (const above of [
      'complex',
      'real',
      'rational',
      'integer',
      'infinity',
    ] as const)
      expect(isPrimitiveSubtype('nan', above)).toBe(false);
    // The signed pair is a union of value types, so it is asked of `isSubtype`.
    expect(isSubtype('nan', t('signed_infinity'))).toBe(false);
  });

  it('meets `infinity` with the real tower at nothing', () => {
    // The bare numeric names are finite, so they share no value with
    // `infinity`. (Before the flip the overlap was the signed pair
    // `signed_infinity`, which is now below `infinity` alone.)
    expect(meetPrimitiveTypes('real', 'infinity')).toEqual([]);
    expect(meetPrimitiveTypes('complex', 'infinity')).toEqual([]);
    // The signed pair is a union of value types rather than a primitive, so
    // its meet is taken through the general intersection reduction.
    expect(
      reduceType({ kind: 'intersection', types: ['integer', t('signed_infinity')] })
    ).toBe('never');
  });

  it('meets `nan` with every other numeric type at nothing', () => {
    expect(meetPrimitiveTypes('nan', 'complex')).toEqual([]);
    expect(meetPrimitiveTypes('nan', 'real')).toEqual([]);
    expect(meetPrimitiveTypes('nan', 'infinity')).toEqual([]);
    expect(meetPrimitiveTypes('nan', 'error')).toEqual([]);
  });
});

describe('Singleton value types', () => {
  it('places `~oo` under `infinity` only', () => {
    expect(isSubtype(t('~oo'), 'infinity')).toBe(true);
    expect(isSubtype(t('~oo'), 'number')).toBe(true);
    // Unsigned: neither a complex number nor one of the signed infinities.
    expect(isSubtype(t('~oo'), 'complex')).toBe(false);
    expect(isSubtype(t('~oo'), 'real')).toBe(false);
    expect(isSubtype(t('~oo'), t('signed_infinity'))).toBe(false);
    expect(isSubtype(t('~oo'), 'nan')).toBe(false);
  });

  it('makes `~oo` a subtype of itself', () => {
    // Two occurrences of `~oo` are distinct objects carrying the same
    // sentinel, so the relation cannot rest on object identity.
    expect(isSubtype(t('~oo'), t('~oo'))).toBe(true);
  });

  it('admits `~oo` into no bounded numeric range', () => {
    expect(isSubtype(t('~oo'), t('integer<0..10>'))).toBe(false);
    expect(isSubtype(t('~oo'), t('real<-oo..oo>'))).toBe(false);
  });

  it('places the signed infinity singletons under `infinity` alone', () => {
    for (const spelling of ['+oo', '-oo']) {
      expect(isSubtype(t(spelling), t('signed_infinity'))).toBe(true);
      expect(isSubtype(t(spelling), 'infinity')).toBe(true);
      // The flip: `real` is finite now, so a signed infinity is outside it.
      expect(isSubtype(t(spelling), 'real')).toBe(false);
      expect(isSubtype(t(spelling), 'complex')).toBe(false);
      expect(isSubtype(t(spelling), 'nan')).toBe(false);
    }
  });

  it('widens `~oo` to `infinity`, NaN to `nan`, and a signed singleton to the pair', () => {
    // The tiers a literal projects to when a handler result is stored. The
    // unsigned infinity projects to `infinity` and NaN to `nan`. A signed
    // infinity widens to the PAIR `signed_infinity` — the only type above the
    // singletons that still separates the signed pair from `~oo` — never
    // to the lone singleton (a contract inferred from one observed `+∞`
    // must not reject a later `−∞`) and never to `infinity` (which would
    // throw the sign away).
    expect(widenValueTypes(t('~oo'))).toBe('infinity');
    expect(widenValueTypes(t('+oo'))).toEqual(t('signed_infinity'));
    expect(widenValueTypes(t('-oo'))).toEqual(t('signed_infinity'));
    expect(widenValueTypes(t('NaN'))).toBe('nan');
  });

  it('makes `nan` the principal type of the NaN literal', () => {
    expect(isSubtype(t('NaN'), 'nan')).toBe(true);
    expect(isSubtype(t('NaN'), 'number')).toBe(true);
    expect(isSubtype(t('NaN'), 'real')).toBe(false);
    expect(isSubtype(t('NaN'), 'infinity')).toBe(false);
  });
});

describe('Numeric type bounds and special values', () => {
  // Pins for the dual-review findings applied after the initial Phase 0
  // diff. Each block names the behavior, not the finding.

  it('rejects a non-number bound in a numeric range', () => {
    // The `~oo` sentinel is an object, so without an explicit check it
    // slipped past `Number.isNaN` and was stored where `NumericType.lower`
    // must be a number. Booleans and strings had the same hole.
    expect(() => parseType('integer<~oo..10>')).toThrow();
    expect(() => parseType('integer<true..10>')).toThrow();
    expect(() => parseType('integer<"a"..10>')).toThrow();
    // The signed-infinity bounds stay legal: they mean an open end.
    expect(parseType('real<0..oo>')).toBeDefined();
    expect(parseType('integer<-oo..10>')).toBeDefined();
  });

  it('joins the new names at `infinity`, not `number`', () => {
    expect(typeToString(widen(t('~oo'), t('signed_infinity')))).toBe(
      'infinity'
    );
    expect(typeToString(widen(t('signed_infinity'), t('~oo')))).toBe(
      'infinity'
    );
    // The finite rungs of the probe order still answer with the `finite_*`
    // spelling, so joins inside the finite subtree do not move.
    expect(typeToString(widen('integer', 'real'))).toBe(
      'real'
    );
    // A finite type joined with an infinity reaches only the top: the three
    // children of `number` are disjoint. (Before the flip this answered
    // `integer`, which admitted both.)
    expect(typeToString(widen(t('signed_infinity'), 'integer'))).toBe(
      'number'
    );
  });

  it('keeps an uninhabited bounded meet at `never`', () => {
    // A finite interval contains no member of `infinity` or `nan`, so the
    // meet of a bounded range with either is empty — it must not surface
    // as a bounded range over an uninhabited base (`infinity<0..10>`). The
    // range is hand-built: the type-string parser does not accept bounds on
    // `number`, so only constructed types reach this path.
    const range: Type = { kind: 'numeric', type: 'number', lower: 0, upper: 10 };
    const meetTo = (b: Type) =>
      typeToString(reduceType({ kind: 'intersection', types: [range, b] }));
    expect(meetTo('infinity')).toBe('never');
    expect(meetTo('nan')).toBe('never');
    expect(meetTo('real')).toBe('real<0..10>');
  });
});

describe('Finiteness constraints', () => {
  // The bare numeric names denote exactly the finite values, so `complex` —
  // the widest of them — IS the engine's canonical finiteness type-test
  // (`BoxedSymbol.isFinite`, `factsFromType`, the `Re`/`Im`/`Arg`/`Abs` type
  // handlers all ask `matches('complex')`). Phase 1 spelled the same gate
  // `finite_number` and bridged it to the bare names with one-directional
  // edges; Phase 2 retired that spelling and the bridge with it, leaving the
  // disjoint tree below to answer on its own.

  it('places every bare finite name below `complex`', () => {
    for (const name of ['imaginary', 'real', 'rational', 'integer'])
      expect(isPrimitiveSubtype(name as any, 'complex')).toBe(true);
  });

  it('keeps the non-finite names out of `complex`', () => {
    // `number` is the top of the numeric tree and admits `infinity` and `nan`,
    // so it is NOT finite; the three below are not finite either.
    for (const name of ['number', 'infinity', 'nan'])
      expect(isPrimitiveSubtype(name as any, 'complex')).toBe(false);
    // The signed pair is a union of value types, so it is asked of `isSubtype`.
    expect(isSubtype(t('signed_infinity'), 'complex')).toBe(false);
  });

  it('answers `isNonRealNumber` false for the generic numeric type', () => {
    // `isNonRealNumber` reads "below `complex`, not below `real`". `number`
    // sits ABOVE `complex`, so it answers `false` — which is what keeps the
    // compiler on its real lowering lane for the generic numeric expressions
    // (`sin(6u)` with `u` undeclared) that carry it.
    expect(isNonRealNumber('number')).toBe(false);
    expect(isNonRealNumber('complex')).toBe(true);
    expect(isNonRealNumber('real')).toBe(false);
  });

  it('accepts the retired `finite_*` spellings as parse-time aliases', () => {
    // They are input aliases for one release cycle: normalized before a node
    // is built, so they never reach a `Type` and are never serialized back.
    expect(typeToString(t('finite_number'))).toBe('complex');
    expect(typeToString(t('finite_complex'))).toBe('complex');
    expect(typeToString(t('finite_real'))).toBe('real');
    expect(typeToString(t('finite_rational'))).toBe('rational');
    expect(typeToString(t('finite_integer'))).toBe('integer');
    // …including in a RANGED spelling, whose base normalizes too.
    expect(typeToString(t('finite_real<0..1>'))).toBe('real<0..1>');
  });

  it('accepts the retired `non_finite_number` spelling as a parse-time alias', () => {
    // The signed pair no longer has a name of its own: it is the union of the
    // two signed-infinity value types. The retired name stays readable for one
    // release cycle and normalizes to that union before a node is built, so it
    // is never serialized back.
    expect(typeToString(t('non_finite_number'))).toBe('signed_infinity');
  });

  it('does not resolve an `Object.prototype` member as an alias', () => {
    // The alias table is indexed by an identifier taken from the input, so it
    // has a null prototype: a name inherited from `Object.prototype` must be
    // an unknown type, not a lookup hit.
    expect(() => t('constructor')).toThrow();
    expect(() => t('toString')).toThrow();
    expect(() => t('valueOf')).toThrow();
    expect(() => t('hasOwnProperty')).toThrow();
  });

  it('names every meet inside the numeric tower with the narrower operand', () => {
    // The tower is a chain, so a meet against `complex` is the other operand.
    expect(meetPrimitiveTypes('complex', 'real')).toEqual(['real']);
    expect(meetPrimitiveTypes('complex', 'integer')).toEqual(['integer']);
    expect(meetPrimitiveTypes('complex', 'imaginary')).toEqual(['imaginary']);
    expect(meetPrimitiveTypes('real', 'integer')).toEqual(['integer']);
    expect(meetPrimitiveTypes('real', 'complex')).toEqual(['real']);
    // `complex` is disjoint from the two non-finite children of `number`.
    expect(meetPrimitiveTypes('complex', 'infinity')).toEqual([]);
    expect(meetPrimitiveTypes('complex', 'nan')).toEqual([]);
  });

  it('treats a range over a finite base as finite whatever its bounds', () => {
    // A range relates to a supertype exactly as its BASE does — bounds only
    // narrow — and every bare base is finite. `integer<1..>` and `real<0..>`
    // are the shapes `nonNegativeRangeType` and the assumption channel
    // produce, so the half-bounded case has to reach the finiteness gate.
    expect(isSubtype(t('integer<1..>'), 'integer')).toBe(true);
    expect(isSubtype(t('real<0..>'), 'real')).toBe(true);
    expect(isSubtype(t('real<..0>'), 'real')).toBe(true);
    expect(isSubtype(t('integer<1..>'), 'complex')).toBe(true);
    expect(isSubtype(t('real<0..10>'), 'real')).toBe(true);
    expect(isSubtype(t('integer<0..10>'), 'integer')).toBe(true);
  });

  it('keeps a range over a NON-finite base non-finite', () => {
    // The type parser refuses bounds on `number`, `infinity` and `nan`, so
    // only a hand-built `Type` object has these shapes. A range answers as its
    // BASE does, so `number<0..10>` stays outside `complex` even though its
    // bounds are finite: Phase 2 dropped the bounds-driven narrowing that
    // used to map such a range onto the retired `finite_number`, and no bare
    // name is a sound replacement (the bounds do not prove the value real).
    const range = (type: string, lower?: number, upper?: number): Type =>
      ({ kind: 'numeric', type, lower, upper }) as Type;
    expect(isSubtype(range('number', 0, undefined), 'complex')).toBe(false);
    expect(isSubtype(range('number', 0, undefined), 'number')).toBe(true);
    expect(isSubtype(range('number', 0, 10), 'complex')).toBe(false);
    expect(isSubtype(range('number', 0, 10), 'number')).toBe(true);
    expect(isSubtype(range('infinity', 0, undefined), 'complex')).toBe(false);
    expect(isSubtype(range('infinity', 0, undefined), 'infinity')).toBe(true);
    expect(isSubtype(range('nan', 0, undefined), 'complex')).toBe(false);
  });

  it('does not close the subtype relation over the `number` partition', () => {
    // `number = complex ⊔ infinity ⊔ nan` partitions the VALUES, but a union
    // is a supertype only of types below one of its members, and `number` is
    // above all three rather than inside any one of them. Deciding the
    // converse needs covering-union machinery the type checker does not have.
    expect(isSubtype('number', t('complex | infinity | nan'))).toBe(false);
    expect(isSubtype(t('complex | infinity | nan'), 'number')).toBe(true);
  });
});

describe('Supported finite type names', () => {
  // Phase 2 removed `finite_number`, `finite_complex`, `finite_real`,
  // `finite_rational` and `finite_integer` from `NumericPrimitiveType`. Each
  // denoted exactly the same values as a bare name, because every bare name
  // under `number` is finite. What is left is the parse-time alias table and
  // the claims the engine now makes in their place.

  it('never SERIALIZES a retired spelling', () => {
    // The aliases are normalized before a node is built, so a round trip
    // through the parser emits the bare name.
    for (const [alias, bare] of [
      ['finite_number', 'complex'],
      ['finite_complex', 'complex'],
      ['finite_real', 'real'],
      ['finite_rational', 'rational'],
      ['finite_integer', 'integer'],
    ] as const)
      expect(typeToString(t(alias))).toBe(bare);
    expect(typeToString(t('list<finite_integer>'))).toBe('list<integer>');
    expect(typeToString(t('finite_real<0..1>'))).toBe('real<0..1>');
  });
});

describe('INVERSE TRIG: bounded real domain — result type', () => {
  it('`real` excludes complex (why the old claim was unsound)', () => {
    expect(new BoxedType('complex').matches('real')).toBe(false);
    // …and the join direction that makes `complex` the tightest sound
    // type for an argument of unknown magnitude.
    expect(new BoxedType('real').matches('complex')).toBe(true);
    // …and why a pole-carrying head cannot claim `complex` alone: the bare
    // name denotes the FINITE complex numbers, so the signed infinities are
    // NOT below it and have to be named in the union.
    expect(new BoxedType('signed_infinity').matches('complex')).toBe(false);
    expect(
      new BoxedType('signed_infinity').matches('complex | signed_infinity')
    ).toBe(true);
    expect(new BoxedType('complex').matches('complex | signed_infinity')).toBe(
      true
    );
  });
});
