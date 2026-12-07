import { ComputeEngine } from '../../../../src/compute-engine';
import { parseType } from '../../../../src/common/type/parse';
import { typeToString } from '../../../../src/common/type/serialize';
import { isNonRealNumber } from '../../../../src/common/type/utils';
import { typeAcceptsValue } from '../../../../src/compute-engine/boxed-expression/value-membership';
import { widenAssignedType } from '../../../../src/compute-engine/boxed-expression/boxed-value-definition';
import type { Expression } from '../../../../src/compute-engine/global-types';
import { widenValueTypes } from '../../../../src/common/type/widen-value';
import type { Type } from '../../../../src/common/type/types';

const scopedEngine = new ComputeEngine();

beforeEach(() => scopedEngine.pushScope());
afterEach(() => scopedEngine.popScope());

// The numeric lattice distinguishes finite numbers, infinities and NaN.
// Singleton value types and inferred assignment types follow that lattice.

const ce = new ComputeEngine();

const t = (s: string): Type => {
  const parsed = parseType(s);
  expect(parsed).toBeDefined();
  return parsed!;
};

describe('Non-finite values through engine entry points', () => {
  it('matches the box-route infinities against `infinity`', () => {
    expect(ce.box(Infinity).type.matches('infinity')).toBe(true);
    expect(ce.box(-Infinity).type.matches('infinity')).toBe(true);
  });

  it('matches the parse-route infinities against `infinity`', () => {
    expect(ce.parse('\\infty').type.matches('infinity')).toBe(true);
    expect(ce.parse('-\\infty').type.matches('infinity')).toBe(true);
  });

  it('declares a symbol with the new primitive types', () => {
    const engine = scopedEngine;
    engine.declare('phase0_inf', 'infinity');
    engine.declare('phase0_nan', 'nan');
    expect(engine.box('phase0_inf').type.toString()).toBe('infinity');
    expect(engine.box('phase0_nan').type.toString()).toBe('nan');
  });

  it('declares a symbol with the `~oo` singleton type', () => {
    const engine = scopedEngine;
    engine.declare('phase0_cinf', '~oo' as any);
    expect(engine.box('phase0_cinf').type.toString()).toBe('~oo');
  });
});

describe('Finite numeric types', () => {
  // Phase 1 of `docs/plans/2026-08-27-lattice-flip-implementation.md` retyped
  // the values. Every answer below is the OPPOSITE of what the engine gave
  // before it, and the block is here — rather than in a new file — because it
  // replaces, line for line, the pins that recorded the pre-flip answers.

  it('gives ±∞ a singleton principal type', () => {
    // A literal's public type is the singleton that names it (ruling O9). The
    // serializer spells the two signed infinities with the `+oo`/`-oo` forms
    // of the type grammar, not with the JavaScript number they carry.
    expect(ce.parse('\\infty').type.toString()).toBe('+oo');
    expect(ce.box(Infinity).type.toString()).toBe('+oo');
    expect(ce.box(-Infinity).type.toString()).toBe('-oo');
    // The tier below the singleton is the signed pair, and thence `infinity`.
    expect(ce.box(Infinity).type.matches('signed_infinity')).toBe(true);
    expect(ce.box(Infinity).type.matches('infinity')).toBe(true);
  });

  it('puts ±∞ outside the bare real tower', () => {
    const oo = ce.parse('\\infty').type;
    expect(oo.matches('real')).toBe(false);
    expect(oo.matches('integer')).toBe(false);
    expect(oo.matches('complex')).toBe(false);
    // The extended real line has to be spelled out.
    expect(oo.matches('real | infinity')).toBe(true);
  });

  it('gives NaN the `nan` tier', () => {
    const nan = ce.box(NaN).type;
    expect(nan.toString()).toBe('NaN');
    expect(nan.matches('nan')).toBe(true);
    expect(nan.matches('signed_infinity')).toBe(false);
    expect(nan.matches('infinity')).toBe(false);
    expect(nan.matches('real')).toBe(false);
  });

  it('gives the unsigned complex infinity the `~oo` singleton', () => {
    const cinf = ce.parse('\\tilde\\infty').type;
    expect(cinf.toString()).toBe('~oo');
    expect(cinf.matches('number')).toBe(true);
    expect(cinf.matches('infinity')).toBe(true);
    // Unsigned, so not the signed pair; infinite, so not finite `complex`.
    expect(cinf.matches('signed_infinity')).toBe(false);
    expect(cinf.matches('complex')).toBe(false);
  });

  it('types a mixed infinite complex value `+oo`', () => {
    // `∞ + i` has infinite magnitude and the direction of the positive real
    // axis, so it is neither `~oo` nor a finite complex number. Ruling
    // L2(a) put it in `infinity` as an anonymous member (it used to type
    // bare `complex`); since 2026-10-18 it is boxed as the real infinity
    // `+∞`, so it types `+oo`.
    const mixed = ce.box(['Complex', { num: '+Infinity' }, 1]).type;
    expect(mixed.toString()).toBe('+oo');
    expect(mixed.matches('infinity')).toBe(true);
    expect(mixed.matches('complex')).toBe(false);
  });

  it('keeps the finite literals where they were', () => {
    // The control: the flip moves the non-finite values only.
    expect(ce.box(0).type.matches('integer')).toBe(true);
    expect(ce.box(0).type.matches('real')).toBe(true);
    expect(ce.box(3.5).type.matches('real')).toBe(true);
    expect(ce.box(3.5).type.matches('integer')).toBe(false);
  });
});

describe('Numeric widening under assignment', () => {
  // When a value is assigned to a symbol with no declared type, the symbol
  // takes the TIER of the value, not the narrow literal type of the value:
  // `x := 5` declares `integer`, so that `x := 6` needs no retype. The
  // finite-by-default lattice puts an infinite value and NaN outside `real`
  // and outside `complex`, so each needs a tier of its own: `x := oo`
  // declares `infinity` (which keeps `x := -oo` legal) and `x := NaN`
  // declares `nan` (the wider `number` would admit every finite value and
  // hide the marker).
  //
  // The table has three copies, and all three are pinned here: a FRESH
  // declaration uses `inferTypeFromValue`
  // (`boxed-expression/boxed-value-definition.ts`), an assignment onto a
  // symbol whose type came from a USE uses `promotedValueType`
  // (`engine-declarations.ts`), and an equality ASSUMPTION uses the copy in
  // `assume.ts`.

  const declaredTypeAfterAssign = (name: string, value: Expression): string => {
    const engine = new ComputeEngine();
    engine.assign(name, value);
    const def = engine.lookupDefinition(name);
    // The definition holds the declared type; `box(name).type` reads it back.
    expect(def).toBeDefined();
    return engine.box(name).type.toString();
  };

  it('promotes an infinite value to `infinity` on a fresh declaration', () => {
    const e = new ComputeEngine();
    expect(declaredTypeAfterAssign('xA', e.box(Infinity))).toBe('infinity');
    expect(declaredTypeAfterAssign('xB', e.box(-Infinity))).toBe('infinity');
    expect(declaredTypeAfterAssign('xC', e.box('ComplexInfinity'))).toBe(
      'infinity'
    );
  });

  it('keeps a symbol holding `+oo` reassignable to `-oo`', () => {
    // This is why the rung stops at the `infinity` tier instead of keeping
    // the `+oo` singleton the value carries.
    const e = scopedEngine;
    e.assign('xD', e.box(Infinity));
    expect(e.box('xD').type.toString()).toBe('infinity');
    e.assign('xD', e.box(-Infinity));
    expect(e.box('xD').type.toString()).toBe('infinity');
    expect(e.box('xD').evaluate().toString()).toBe('-oo');
  });

  it('promotes NaN to `nan`', () => {
    const e = new ComputeEngine();
    expect(declaredTypeAfterAssign('xE', e.box(NaN))).toBe('nan');
  });

  it('leaves the finite rungs unchanged', () => {
    const e = new ComputeEngine();
    expect(declaredTypeAfterAssign('xF', e.box(5))).toBe('integer');
    expect(declaredTypeAfterAssign('xG', e.box(3.14))).toBe('real');
    expect(declaredTypeAfterAssign('xH', e.parse('\\frac{1}{3}'))).toBe('real');
    expect(declaredTypeAfterAssign('xI', e.box(['Complex', 2, 3]))).toBe(
      'number'
    );
  });

  it('applies the same rungs at the TYPE level (`widenAssignedType`)', () => {
    // The Epsil static pre-pass widens a destructured leaf from its TYPE
    // alone, with no value expression in hand, so this twin must agree with
    // the value-driven table above.
    const e = scopedEngine;
    const widened = (t: Type) => typeToString(widenAssignedType(e, t));
    expect(widened(e.box(Infinity).type.type)).toBe('infinity');
    expect(widened(e.box(-Infinity).type.type)).toBe('infinity');
    expect(widened(e.box(NaN).type.type)).toBe('nan');
    expect(widened(e.box(5).type.type)).toBe('integer');
    expect(widened('infinity')).toBe('infinity');
    expect(widened('nan')).toBe('nan');
  });

  it('applies the same rungs when the incumbent type came from a use', () => {
    // `ce.infer()` declares `p` `number` from the arithmetic use, so the
    // assignment takes the `engine-declarations.ts` copy of the table rather
    // than the fresh-declaration one.
    const e = scopedEngine;
    e.infer([e.box(['Add', 'p', 1])]);
    expect(e.box('p').type.toString()).toBe('number');
    e.assign('p', e.box(Infinity));
    expect(e.box('p').type.toString()).toBe('infinity');
  });

  it('applies the same rungs to an equality assumption', () => {
    const e = scopedEngine;
    expect(e.assume(e.parse('x = \\infty'))).toBe('ok');
    expect(e.box('x').isInfinity).toBe(true);
    expect(e.box('x').type.toString()).toBe('unknown');
  });
});

describe('Realness assumptions on non-finite symbols', () => {
  // `real` no longer admits ±∞, so an assumption that a symbol is real
  // contradicts a symbol that holds an infinity. This is the ratified
  // reading: ∞ is not a real number.

  it('reports a contradiction for a symbol holding an infinity', () => {
    const e = scopedEngine;
    e.assign('u', e.box(Infinity));
    expect(e.assume(e.parse('u \\in \\R'))).toBe('contradiction');
    // The rejected assumption records nothing: the type is left alone.
    expect(e.box('u').type.toString()).toBe('infinity');
  });

  it('reports a contradiction for a symbol holding NaN', () => {
    const e = scopedEngine;
    e.assign('w', e.box(NaN));
    expect(e.assume(e.parse('w \\in \\R'))).toBe('contradiction');
  });

  it('accepts the assumption for a symbol holding a finite value', () => {
    const e = scopedEngine;
    e.assign('v', e.box(5));
    expect(e.assume(e.parse('v \\in \\R'))).toBe('ok');
    expect(e.box('v').type.toString()).toBe('integer');
  });
});

describe('Numeric type bounds and special values', () => {
  it('admits the values the new types name', () => {
    // The runtime membership channel: a NaN value inhabits `nan`, the
    // unsigned complex infinity inhabits `infinity` and its own singleton.
    expect(typeAcceptsValue(ce.box(NaN), t('~oo'))).toBe(false);
    expect(typeAcceptsValue(ce.parse('\\tilde\\infty'), t('~oo'))).toBe(true);
    expect(typeAcceptsValue(ce.box(0), t('~oo'))).toBe(false);
    expect(typeAcceptsValue(ce.box(Infinity), t('~oo'))).toBe(false);
  });

  it('dispatches a `nan`-typed parameter on a NaN argument', () => {
    // End to end through declaration and application: before the fix the
    // parameter refuted the very value its type names.
    ce.pushScope();
    try {
      ce.declare('fNanParam', '(nan) -> number');
      const ok = ce.box(['fNanParam', NaN]);
      expect(ok.isValid).toBe(true);
      const bad = ce.box(['fNanParam', 5]);
      expect(bad.isValid).toBe(false);
    } finally {
      ce.popScope();
    }
  });

  it('answers finiteness for symbols declared with the new types', () => {
    ce.pushScope();
    try {
      ce.declare('xInfTyped', 'infinity');
      ce.declare('yNanTyped', 'nan');
      const x = ce.box('xInfTyped');
      const y = ce.box('yNanTyped');
      expect(x.isFinite).toBe(false);
      expect(x.isInfinity).toBe(true);
      expect(x.isNaN).toBe(false);
      expect(y.isFinite).toBe(false);
      expect(y.isInfinity).toBe(false);
      expect(y.isNaN).toBe(true);
    } finally {
      ce.popScope();
    }
  });
});

describe('Extended-real classification', () => {
  // The `isReal` predicate was renamed to `isExtendedReal` (ruling L4 as
  // amended, `docs/plans/2026-08-26-numeric-lattice-ratification-brief.md`),
  // which says what it always meant: the value is on the EXTENDED real line —
  // a finite real, or one of the two signed infinities. The old name was
  // removed rather than re-pointed, so every caller chose extended or finite
  // under typecheck. `isFinite` keeps its name and means finite MAGNITUDE.
  //
  // For the FINITE reals, test `type.matches('real')` instead: after the flip
  // the bare type name `real` denotes the finite reals.

  it('admits the finite reals and the two signed infinities', () => {
    expect(ce.box(5).isExtendedReal).toBe(true);
    expect(ce.parse('\\frac12').isExtendedReal).toBe(true);
    expect(ce.box('PositiveInfinity').isExtendedReal).toBe(true);
    expect(ce.box('NegativeInfinity').isExtendedReal).toBe(true);
    // The machine-float route agrees with the symbol route.
    expect(ce.box(Infinity).isExtendedReal).toBe(true);
    expect(ce.box(-Infinity).isExtendedReal).toBe(true);
    // A function expression whose static type is the signed pair, with no
    // value to probe before evaluation.
    expect(ce.box(['Ln', 0]).isExtendedReal).toBe(true);
  });

  it('excludes NaN — the machine-float route no longer answers `true`', () => {
    // The fix this rename carried. The machine-number fast path used to
    // return `true` for ANY float, NaN included, while the NumericValue route
    // answered `false` for the same value (NaN types `nan`, which is below
    // neither `real` nor `signed_infinity`). NaN is not a point of the
    // extended real line, so both routes now say `false`.
    expect(ce.box(NaN).isExtendedReal).toBe(false);
    expect(ce.box('NaN').isExtendedReal).toBe(false);
  });

  it('excludes the unsigned infinity and the non-real values', () => {
    // `~oo` has no sign and no place on the real line; the sign-aware folds
    // that read this predicate must not accept it.
    expect(ce.parse('\\tilde\\infty').isExtendedReal).toBe(false);
    expect(ce.box('i').isExtendedReal).toBe(false);
    expect(ce.box(['Complex', 1, 2]).isExtendedReal).toBe(false);
    // A non-zero imaginary part with an infinite real part is `∞ + i`. The
    // predicate cannot decide it: `Add`'s type handler reports the top numeric
    // type `number` for this mixed operand pair, and `number` covers both the
    // extended-real values and the non-real ones, so the answer is `undefined`
    // rather than a verdict. An `Add` claim sharp enough to keep the non-real
    // imaginary part visible would let the predicate answer. (The engine's
    // arithmetic reduces the SUM to `+oo`, which is on the extended real line,
    // so the sharper claim is a question about the unevaluated form only.)
    expect(ce.box(['Add', 'PositiveInfinity', 'i']).isExtendedReal).toBe(
      undefined
    );
  });

  it('stays three-valued for a symbol of unknown type', () => {
    expect(ce.box('zUnknownRealness').isExtendedReal).toBe(undefined);
  });

  it('still folds `1/±∞ = 0` through the renamed gate', () => {
    // The `Divide` type handler requires `isExtendedReal === true` of BOTH
    // operands before claiming that a finite real over a non-finite real is
    // exactly `0` (`i/∞` and `x/~oo` are not). The rename keeps the fold.
    expect(ce.box(['Divide', 1, 'PositiveInfinity']).evaluate().toString()).toBe(
      '0'
    );
    expect(
      ce.box(['Divide', 1, ['Abs', 'PositiveInfinity']]).evaluate().toString()
    ).toBe('0');
    // The same claim on the TYPE, taken before evaluation from `Ln(0)`, whose
    // non-finiteness is visible only in its static type.
    expect(ce.box(['Divide', 1, ['Ln', 0]]).type.toString()).toBe('0');
  });

  it('still claims a signed infinity for `real · ±∞` and `real + ±∞`', () => {
    // The `Multiply` and `Add` folds require `isExtendedReal === true` of
    // every operand, which is what keeps `∞·i = ~oo` out of the claim.
    expect(ce.box(['Multiply', 2, ['Ln', 0]]).type.toString()).toBe(
      'signed_infinity'
    );
    expect(ce.box(['Add', 2, ['Ln', 0]]).type.toString()).toBe('signed_infinity');
  });
});

describe('Finiteness constraints', () => {
  it('widens a number literal to a BARE tier', () => {
    // A literal's public type is the literal itself (ruling O9); every
    // STORAGE position widens it back to its tier, and the tier is now the
    // bare name — the retired `finite_integer`/`finite_real` spellings were
    // what `widenValueTypes` used to produce.
    expect(ce.box(0).type.toString()).toBe('0');
    expect(typeToString(widenValueTypes(ce.box(0).type.type))).toBe('integer');
    expect(typeToString(widenValueTypes(ce.box(0.5).type.type))).toBe('real');
  });

  it('reports a finite symbol and a finite tier for the consumers of the gate', () => {
    // A private engine: declaring symbols on the file-level `ce` would leak
    // into the other blocks.
    const engine = scopedEngine;
    engine.declare('xReal', 'real');
    engine.declare('zComplex', 'complex');
    // `BoxedSymbol.isFinite` asks `matches('complex')`; before the lattice
    // flip both answered `undefined`.
    expect(engine.box('xReal').isFinite).toBe(true);
    expect(engine.box('zComplex').isFinite).toBe(true);
    // The `Re`/`Im`/`Arg`/`Abs` type handlers narrow against the finite tier;
    // before the bridge the first three widened all the way to `number`.
    expect(engine.box(['Re', 'zComplex']).type.toString()).toBe('real');
    expect(engine.box(['Im', 'zComplex']).type.toString()).toBe('real');
    expect(engine.box(['Arg', 'zComplex']).type.toString()).toBe('real');
    expect(engine.box(['Abs', 'zComplex']).type.toString()).toBe(
      'real<0..>'
    );
  });
});

describe('Supported finite type names', () => {
  it('claims the TOP numeric type at a generic numeric point', () => {
    // A generic numeric expression is finite-but-possibly-complex, which no
    // bare name spells: `complex` would say PROVABLY non-real, which is what
    // the compiler reads to choose its complex lowering lane. The sound and
    // lane-preserving claim is the top type `number`.
    const engine = scopedEngine;
    expect(engine.parse('x \\times y').type.toString()).toBe('number');
    expect(engine.parse('\\sin(x y)').type.toString()).toBe('number');
    expect(isNonRealNumber('number')).toBe(false);
  });
});
