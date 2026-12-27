import { ComputeEngine } from '../../../src/compute-engine';
import {
  admissionOf,
  typeAcceptsValue,
} from '../../../src/compute-engine/boxed-expression/value-membership';

/**
 * Phase 0 of the function-polymorphism design
 * (docs/TYPE-SYSTEM.md §4.1, §7):
 * value types are inhabitable. A concrete value is tested against a
 * value-component type by MEMBERSHIP (`typeAcceptsValue`), not by its
 * synthesized type — `ce.box(0).type` is `integer`, which is not a
 * subtype of the value type `0`, yet `0` plainly inhabits it.
 */

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

// ─── The membership predicate ───────────────────────────────────────────────

describe('VALUE MEMBERSHIP — typeAcceptsValue', () => {
  const t = (s: string) => ce.type(s).type;

  it('numeric literals inhabit their value types', () => {
    expect(typeAcceptsValue(ce.box(0), t('0'))).toBe(true);
    expect(typeAcceptsValue(ce.box(1), t('0'))).toBe(false);
    expect(typeAcceptsValue(ce.box(3.5), t('3.5'))).toBe(true);
  });

  it('exactness is the engine value identity (0.0 boxes to exact 0)', () => {
    // The engine normalizes at boxing: `0.0` IS the exact integer 0.
    expect(typeAcceptsValue(ce.box({ num: '0.0' }), t('0'))).toBe(true);
    // −0.0 normalizes to 0 as well.
    expect(typeAcceptsValue(ce.box(-0.0), t('0'))).toBe(true);
  });

  it('NaN is a member of exactly the `NaN` value type (amended 2026-08-02)', () => {
    // The value type is spelled with the CAPITALIZED `NaN`. The lowercase
    // `nan` names the not-a-number PRIMITIVE type, which this predicate does
    // not decide: a primitive has no value component, so membership in it
    // coincides with subtyping and the caller has already checked that.
    expect(typeAcceptsValue(ce.box(NaN), t('NaN'))).toBe(true);
    expect(typeAcceptsValue(ce.box(NaN), t('0'))).toBe(false);
    expect(typeAcceptsValue(ce.box(NaN), t('integer<0..10>'))).toBe(false);
    // …and nothing else inhabits the `NaN` value type.
    expect(typeAcceptsValue(ce.box(0), t('NaN'))).toBe(false);
    expect(typeAcceptsValue(ce.box(Infinity), t('NaN'))).toBe(false);
  });

  it('infinities match only themselves', () => {
    expect(typeAcceptsValue(ce.box(Infinity), t('oo'))).toBe(true);
    expect(typeAcceptsValue(ce.box(-Infinity), t('-oo'))).toBe(true);
    expect(typeAcceptsValue(ce.box(Infinity), t('-oo'))).toBe(false);
    expect(typeAcceptsValue(ce.box(-Infinity), t('oo'))).toBe(false);
    expect(typeAcceptsValue(ce.box(5), t('oo'))).toBe(false);
  });

  it('string and boolean literals inhabit their value types', () => {
    expect(typeAcceptsValue(ce.box({ str: 'red' }), t('"red"'))).toBe(true);
    expect(typeAcceptsValue(ce.box({ str: 'blue' }), t('"red"'))).toBe(false);
    expect(typeAcceptsValue(ce.box('True'), t('true'))).toBe(true);
    expect(typeAcceptsValue(ce.box('False'), t('true'))).toBe(false);
    expect(typeAcceptsValue(ce.box('False'), t('false'))).toBe(true);
  });

  it('bounded numeric types: inclusive endpoints, base-kind respected', () => {
    expect(typeAcceptsValue(ce.box(7), t('integer<5..10>'))).toBe(true);
    expect(typeAcceptsValue(ce.box(5), t('integer<5..10>'))).toBe(true);
    expect(typeAcceptsValue(ce.box(10), t('integer<5..10>'))).toBe(true);
    expect(typeAcceptsValue(ce.box(4), t('integer<5..10>'))).toBe(false);
    expect(typeAcceptsValue(ce.box(11), t('integer<5..10>'))).toBe(false);
    // A non-integer float does not inhabit an integer-based range.
    expect(typeAcceptsValue(ce.box(7.5), t('integer<5..10>'))).toBe(false);
  });

  it('unions and intersections recurse', () => {
    expect(typeAcceptsValue(ce.box(0), t('0 | 1'))).toBe(true);
    expect(typeAcceptsValue(ce.box(1), t('0 | 1'))).toBe(true);
    expect(typeAcceptsValue(ce.box(2), t('0 | 1'))).toBe(false);
  });

  it('a symbol is followed one hop into a literal binding', () => {
    ce.assign('k', 0);
    expect(typeAcceptsValue(ce.box('k'), t('0'))).toBe(true);
    // A symbol with no value is not a concrete value (undecidable → false).
    expect(typeAcceptsValue(ce.box('n'), t('0'))).toBe(false);
  });

  it('error values and applications are members of nothing', () => {
    expect(typeAcceptsValue(ce.box(['Error', { str: 'x' }]), t('0'))).toBe(
      false
    );
    expect(
      typeAcceptsValue(ce.box(['Add', 'a', 'b'], { canonical: false }), t('0'))
    ).toBe(false);
  });

  it('bails (false) when the type has no value component', () => {
    // Membership is a fallback: plain subtyping already covers these.
    expect(typeAcceptsValue(ce.box(0), t('integer'))).toBe(false);
  });

  it('range bounds compare exactly — no double projection', () => {
    // 2^53 + 1 is not double-representable: `.re` would round it onto 2^53
    // and wrongly admit it into a range capped there.
    const v = ce.box({ num: '9007199254740993' }); // 2^53 + 1
    expect(v.isSame(ce.box({ num: '9007199254740992' }))).toBe(false);
    expect(typeAcceptsValue(v, t('integer<0..9007199254740992>'))).toBe(false);
  });

  it('a non-real value never inhabits a bounded range', () => {
    // Bounds are only meaningful over an ordered (real) domain. (The range
    // grammar only admits real base kinds — `complex<0..10>` does not parse
    // — so the base-kind check rejects and the `isExtendedReal` guard in the
    // numeric branch is defense-in-depth.)
    const z = ce.box(['Complex', 5, 1000]).evaluate();
    expect(typeAcceptsValue(z, t('real<0..10>'))).toBe(false);
  });

  it('fully-known List/Tuple values recurse element-wise', () => {
    // NOTE: in the type grammar a bare integer inside `list<…>` is a
    // DIMENSION, not an element value type: `list<0>` = zero-length list of
    // any. A dimension is not a value component, so the predicate BAILS
    // (false) and ordinary subtyping on the synthesized type governs.
    expect(typeAcceptsValue(ce.box(['List']), t('list<0>'))).toBe(false);
    expect(typeAcceptsValue(ce.box(['List', 0]), t('list<0>'))).toBe(false);
    // Element value types spell as types: `list<"red">`, `tuple<0, "x">`.
    expect(
      typeAcceptsValue(ce.box(['List', { str: 'red' }]), t('list<"red">'))
    ).toBe(true);
    expect(
      typeAcceptsValue(
        ce.box(['List', { str: 'red' }, { str: 'red' }]),
        t('list<"red">')
      )
    ).toBe(true);
    expect(
      typeAcceptsValue(ce.box(['List', { str: 'blue' }]), t('list<"red">'))
    ).toBe(false);
    expect(
      typeAcceptsValue(ce.box(['Tuple', 0, { str: 'x' }]), t('tuple<0, "x">'))
    ).toBe(true);
    expect(
      typeAcceptsValue(ce.box(['Tuple', 1, { str: 'x' }]), t('tuple<0, "x">'))
    ).toBe(false);
    // Arity mismatch on a tuple refutes.
    expect(typeAcceptsValue(ce.box(['Tuple', 0]), t('tuple<0, "x">'))).toBe(
      false
    );
    // A collection containing a symbolic element is not a concrete value.
    expect(
      typeAcceptsValue(ce.box(['List', 'someSym']), t('list<"red">'))
    ).toBe(false);
  });
});

// ─── Tensors: the shape of the value first, then every cell ──────────────────

describe('VALUE MEMBERSHIP — tensors are read by their cells', () => {
  const t = (s: string) => ce.type(s).type;
  const L = (...xs: any[]) => ['List', ...xs];
  const admission = (v: any, type: any) =>
    admissionOf(ce.box(v), typeof type === 'string' ? t(type) : type);

  it('a ragged value is not a tensor, whatever the cell type', () => {
    // The rows of `[[1], [2, 3]]` are values of `any`, but the value is
    // not rectangular, so it is not a `tensor<any>`.
    expect(admission(L(L(1), L(2, 3)), 'tensor<any>')).toBe('refute');
    expect(admission(L(1, L(2)), 'tensor<any>')).toBe('refute');
    expect(admission(L(L(1), L(2, 3)), 'tensor<integer>')).toBe('refute');
  });

  it('a literal cell type admits its values at any rank', () => {
    // The cells of `[[0, 0], [0, 0]]` are `0`; its rows are lists, which
    // are not values of `0`.
    expect(admission(L(L(0, 0), L(0, 0)), 'tensor<0>')).toBe('admit');
    expect(admission(L(0, 0), 'tensor<0>')).toBe('admit');
    expect(admission(L(L(0, 0), L(0, 1)), 'tensor<0>')).toBe('refute');
    expect(admission(L(L(0, 0), L(0, 0)), 'tensor<1>')).toBe('refute');
  });

  it('a literal cell type of rank 2 checks the shape and every cell', () => {
    // `matrix<0^(2x2)>` has no spelling (the parser reads `0^` as a power),
    // so the type is built as a `ListType`.
    const zeros = (dimensions: number[]) => ({
      kind: 'list',
      elements: { kind: 'value', value: 0 },
      dimensions,
    });
    expect(admission(L(L(0, 0), L(0, 0)), zeros([2, 2]))).toBe('admit');
    expect(admission(L(L(0, 0), L(0, 0)), zeros([-1, 2]))).toBe('admit');
    expect(admission(L(L(0, 0), L(0, 1)), zeros([2, 2]))).toBe('refute');
    expect(admission(L(L(0, 0), L(0, 0)), zeros([2, 3]))).toBe('refute');
    expect(admission(L(L(0, 0), L(0)), zeros([2, -1]))).toBe('refute');
  });
});

// ─── Wiring: declared types (assign / declare-with-value) ───────────────────

describe('VALUE MEMBERSHIP — declared types accept their witnesses', () => {
  it('z: 0; z := 0 works; z := 1 rejected', () => {
    ce.declare('z', '0');
    expect(() => ce.assign('z', 0)).not.toThrow();
    expect(ce.box('z').evaluate().toString()).toBe('0');
    ce.declare('z2', '0');
    expect(() => ce.assign('z2', 1)).toThrow();
  });

  it('declare-with-value route accepts the witness', () => {
    expect(() => ce.declare('w', { type: '0', value: 0 })).not.toThrow();
    expect(() =>
      ce.declare('w2', { type: '"red"', value: ce.string('red') })
    ).not.toThrow();
  });

  it('string- and boolean-value-typed symbols accept their witnesses', () => {
    ce.declare('s', '"red"');
    expect(() => ce.assign('s', ce.string('red'))).not.toThrow();
    ce.declare('s2', '"red"');
    expect(() => ce.assign('s2', ce.string('blue'))).toThrow();
    ce.declare('b', 'true');
    expect(() => ce.assign('b', ce.box('True'))).not.toThrow();
  });

  it('bounded-range declared type accepts in-range, rejects out-of-range', () => {
    ce.declare('r', 'integer<0..10>');
    expect(() => ce.assign('r', 7)).not.toThrow();
    ce.declare('r2', 'integer<0..10>');
    expect(() => ce.assign('r2', 11)).toThrow();
  });
});

// ─── Wiring: argument validation (single signature and overload set) ────────

describe('VALUE MEMBERSHIP — argument validation', () => {
  it('g: (0) -> integer accepts g(0), rejects g(1)', () => {
    ce.declare('g', '(0) -> integer');
    expect(ce.box(['g', 0]).isValid).toBe(true);
    expect(ce.box(['g', 1]).isValid).toBe(false);
  });

  it('range parameter: inclusive endpoints', () => {
    ce.declare('h', '(integer<5..10>) -> integer');
    expect(ce.box(['h', 5]).isValid).toBe(true);
    expect(ce.box(['h', 10]).isValid).toBe(true);
    expect(ce.box(['h', 7]).isValid).toBe(true);
    expect(ce.box(['h', 4]).isValid).toBe(false);
  });

  it('overload set with a value arm admits the literal call', () => {
    ce.declare('ov', '((0) -> string) & ((integer) -> integer)');
    expect(ce.box(['ov', 0]).isValid).toBe(true);
    expect(ce.box(['ov', 3]).isValid).toBe(true);
    expect(ce.box(['ov', { str: 'x' }]).isValid).toBe(false);
  });

  it('membership admission never narrows a symbol to the value type', () => {
    // `k` is admitted into `g: (0) -> integer` by value membership; the
    // final inference pass must NOT pin `k`'s type to the value type `0`
    // (deferred admission, like the other provisional branches).
    ce.assign('k', 0);
    ce.declare('g2', '(0) -> integer');
    expect(ce.box(['g2', 'k']).isValid).toBe(true);
    expect(ce.box('k').type.toString()).not.toBe('0');
  });
});

describe('VALUE MEMBERSHIP — aliases and nominal references', () => {
  it('an applied parameterized alias substitutes its type arguments', () => {
    // A reference to `Small<T> = T | 0` applied to `5`. Its definition is
    // read with `T` replaced by `5`, as the subtype relation reads it.
    const ref = {
      kind: 'reference',
      name: 'Small',
      alias: true,
      def: {
        kind: 'union',
        types: [
          { kind: 'variable', name: 'T' },
          { kind: 'value', value: 0 },
        ],
      },
      typeParams: [{ name: 'T' }],
      args: [{ kind: 'value', value: 5 }],
    } as any;
    expect(typeAcceptsValue(ce.box(5), ref)).toBe(true);
    expect(typeAcceptsValue(ce.box(0), ref)).toBe(true);
    expect(typeAcceptsValue(ce.box(7), ref)).toBe(false);
    expect(admissionOf(ce.box(7), ref)).toBe('refute');
  });

  it('a self-negating alias is refused when it is declared', () => {
    const ce = new ComputeEngine();
    // `nn = !nn` has no fixed point, so neither function can give it a
    // specified answer. The declaration is refused.
    expect(() => ce.declareType('nn', '!nn', { alias: true })).toThrow(
      /alias-without-fixed-point/
    );
  });

  it('a hand-built self-negating alias terminates', () => {
    // A structural `Type` can still build the cycle without `declareType`.
    // The cycle guard stops the unfold; the verdict itself is not specified.
    const t = {
      kind: 'reference',
      name: 'nn',
      alias: true,
      def: undefined,
    } as any;
    t.def = { kind: 'negation', type: t };
    expect(typeof typeAcceptsValue(ce.box(5), t)).toBe('boolean');
    expect(['admit', 'refute', 'undecidable']).toContain(
      admissionOf(ce.box(5), t)
    );
  });

  it('a concrete tuple is refuted by a nominal tuple type', () => {
    const ce = new ComputeEngine();
    // A nominal type is not a supertype of its definition, so a plain tuple
    // value is not a `Pt`, as `isSubtype` also answers.
    ce.declareType('Pt', 'tuple<real, real>');
    const t = ce.type('Pt').type;
    expect(admissionOf(ce.box(['Tuple', 1, 2]), t)).toBe('refute');
    expect(admissionOf(ce.box(['Tuple', "'a'", 2]), t)).toBe('refute');
    expect(ce.box(['Tuple', 1, 2]).type.matches(ce.type('Pt'))).toBe(false);
  });
});

describe('VALUE MEMBERSHIP — an exact value beside the closed end of a range (CE-4735)', () => {
  const E = 10n ** 30n;

  it('the witness: a fraction above 3/10 is not assigned to real<..0.3>', () => {
    const ce = new ComputeEngine(); // 21 digits
    const q = ce.number([3n * E + 10n, 10n * E]); // 3/10 + 10^(-30)
    const Q = ce.number([3, 10]);
    ce.declare('v', 'real<..0.3>');
    const v = ce.symbol('v');
    expect(v.isLessEqual(Q)).toBe(true);
    expect(() => ce.assign('v', q)).toThrow(/is not compatible with the type/);
    expect(v.isLessEqual(Q)).toBe(true);
    expect(v.value).toBeUndefined();
  });

  it('the witness at machine precision: 2^60 + 1 is above the double 2^60', () => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    ce.declare('u', 'real<..1152921504606847000>');
    const u = ce.symbol('u');
    expect(u.isLessEqual(ce.number(2n ** 60n))).toBe(true);
    expect(() => ce.assign('u', ce.number(2n ** 60n + 1n))).toThrow(
      /is not compatible with the type/
    );
    expect(u.isLessEqual(ce.number(2n ** 60n))).toBe(true);
    ce.assign('u', ce.number(2n ** 60n));
    expect(u.isLessEqual(ce.number(2n ** 60n))).toBe(true);
  });

  it.each(['machine', 17, 21, 50] as const)(
    'at precision %s, the end itself is a member and a fraction beyond it is not',
    (precision) => {
      const ce = new ComputeEngine();
      ce.precision = precision;
      const accepts = (x: any, type: string) =>
        typeAcceptsValue(ce.number(x), ce.type(type).type);
      // The end, as a decimal, as a fraction and as an integer
      for (const type of ['real<..0.3>', 'real<0.3..>']) {
        expect(accepts(0.3, type)).toBe(true);
        expect(accepts([3, 10], type)).toBe(true);
      }
      expect(accepts(10n ** 25n, 'real<..1e25>')).toBe(true);
      expect(accepts(10n ** 25n, 'real<1e25..>')).toBe(true);
      // A fraction just beyond the end
      expect(accepts([3n * E + 10n, 10n * E], 'real<..0.3>')).toBe(false);
      expect(accepts([E + 2n, 2n * E], 'real<..0.5>')).toBe(false);
      expect(accepts([E - 2n, 2n * E], 'real<0.5..>')).toBe(false);
      expect(accepts([-E - 2n, 2n * E], 'real<-0.5..>')).toBe(false);
      // A fraction just within the end, also when the double of the end is on
      // the other side of the fraction
      expect(accepts([3n * E - 10n, 10n * E], 'real<..0.3>')).toBe(true);
      expect(accepts([E + 10n, 10n * E], 'real<0.1..>')).toBe(true);
      expect(accepts([-3n * E + 10n, 10n * E], 'real<-0.3..>')).toBe(true);
      expect(accepts([E - 2n, 2n * E], 'real<..0.5>')).toBe(true);
      expect(accepts([E + 2n, 2n * E], 'real<0.5..>')).toBe(true);
    }
  );
});
