import { ComputeEngine } from '../../../../src/compute-engine';

/**
 * Phase 3b of the type-variables design
 * (`docs/TYPE-SYSTEM.md`): the `arithmetic.ts`
 * conversions from a weak signature + imperative `type:` handler to a `where`
 * signature.
 *
 *   Chop       `(T) -> T where T: number`        (broadcastable)
 *   Remainder  `(T, T) -> T where T: number`     (broadcastable)
 *
 * `PlusMinus` was converted to `(T, U) -> tuple<T, U>` and is no longer: its
 * value `[p - q, p + q]` does not have the operand types (`PlusMinus(3, 0.5)`
 * is `[2.5, 3.5]`), so a `type:` handler derives the element type.
 *
 * The signature now IS the contract: each `type:` handler was deleted, so
 * these tests pin that the substituted result type reproduces what the
 * handler used to compute — including the D10 lifted-echo row (§4.4) for the
 * broadcastable ones and the one ACCEPTED delta (`Remainder`'s
 * non-inferable-`unknown` edge, §4.3 bound-join table).
 *
 * `Negate` (the fourth audited candidate) is NOT converted: its
 * missing-value absorption reads the operand's own `missing`
 * type, which a stripped-before-inference position (§4.5) no longer supplies —
 * `Negate(Missing)` typed `value` instead of `number`, and `('x = y').solve('x')`
 * regressed to no solution. Its echo handler stays; see the round report.
 * (Its `missingBehavior: 'propagate'` is no longer written at the
 * definition: since the Contract B carrier flip every parameter is numeric,
 * so the resolution derives `propagate` on its own. The absorption is
 * unchanged.)
 *
 * Every operator is probed on all three routes (`ce.function`, `ce.box`,
 * `ce.parse`) — the standing route-parity pin.
 */

function engine(): ComputeEngine {
  return new ComputeEngine();
}

describe('TYPE VARIABLES / arithmetic — declared signatures', () => {
  test('the declared signatures', () => {
    const ce = engine();
    const sig = (op: string) =>
      ce.box(op).operatorDefinition!.signature.toString();
    expect(sig('Chop')).toBe(
      '(x: broadcastable<T>, tolerance: real<0..>?) -> T where T: number'
    );
    expect(sig('PlusMinus')).toBe('(value, value) -> list');
    expect(sig('Remainder')).toBe('(T, T) -> T where T: number');
    // NOT converted to a `where` signature — see the file header. Its
    // carrier moved with the Contract B arithmetic-core flip (Phase F
    // batch 11): the extended complex plane, on which negation is total,
    // plus a residue class, which `Negate` has arithmetic for
    // (`docs/plans/2026-10-23-residue-class-type.md`).
    expect(sig('Negate')).toBe('(complex | infinity) -> number');
  });
});

describe('TYPE VARIABLES / Chop — `(T) -> T where T: number`', () => {
  test('result type echoes the operand (exact and inexact)', () => {
    const ce = engine();
    expect(ce.function('Chop', [ce.number(2)]).type.toString()).toBe('integer');
    expect(ce.function('Chop', [ce.number(2.5)]).type.toString()).toBe('real');
    expect(ce.box(['Chop', 2]).type.toString()).toBe('integer');
    expect(ce.parse('\\operatorname{chop}(2)').type.toString()).toBe('integer');
    expect(ce.parse('\\operatorname{chop}(2.5)').type.toString()).toBe('real');
  });

  test('a declared operand echoes verbatim (bound satisfied)', () => {
    const ce = engine();
    ce.declare('chopN', 'integer');
    expect(ce.box(['Chop', 'chopN']).type.toString()).toBe('integer');
  });

  test('the declared bound still rejects a non-number', () => {
    const ce = engine();
    ce.declare('chopS', 'string');
    const e = ce.box(['Chop', 'chopS']);
    expect(e.type.toString()).toBe('error');
    expect(e.toString()).toContain('incompatible-type');
  });

  test('D10 lifted echo — a collection operand binds the FULL actual', () => {
    const ce = engine();
    // Admission is checked at the scalar base (`integer <: number`), but `T`
    // binds the whole collection, so the result type is the COLLECTION.
    expect(ce.box(['Chop', ['List', 1, 2, 3]]).type.toString()).toBe(
      'vector<integer^3>'
    );
    expect(
      ce.function('Chop', [ce.box(['List', 1, 2, 3])]).type.toString()
    ).toBe('vector<integer^3>');
    expect(
      ce.parse('\\operatorname{chop}(\\lbrack1,2,3\\rbrack)').type.toString()
    ).toBe('vector<integer^3>');

    ce.declare('chopL', 'list<integer>');
    expect(ce.box(['Chop', 'chopL']).type.toString()).toBe('list<integer>');
  });

  test('evaluation is unchanged (elementwise under broadcast)', () => {
    const ce = engine();
    expect(ce.box(['Chop', 2]).evaluate().toString()).toBe('2');
    expect(ce.box(['Chop', 1e-12]).evaluate().toString()).toBe('0');
    expect(ce.box(['Chop', ['List', 1, 2, 3]]).evaluate().json).toEqual([
      'List',
      1,
      2,
      3,
    ]);
    // The chopped float `1e-12` is the float zero `0.0`
    expect(ce.box(['Chop', ['List', 1, 1e-12, 3]]).evaluate().json).toEqual([
      'List',
      1,
      { num: '0.0' },
      3,
    ]);
  });
});

describe('TYPE VARIABLES / Negate — conversion DECLINED (blocking behavior)', () => {
  // The audit listed `Negate` as a bounded identity echo
  // (`(T) -> T where T: value`), but the conversion regressed two pinned
  // behaviors, both traced to the same cause: a `propagate` operator's absent
  // operand is stripped BEFORE inference (§4.5), so `T` falls to the S3
  // declared bound instead of echoing the operand's own (`missing`-bearing)
  // type — and the missing-absorption that used to widen that echo to `number`
  // has nothing to absorb. These pin the pre-migration behavior so a future
  // attempt has to confront it deliberately.
  test('an absent operand types `missing` (missing-value P2 §3.B)', () => {
    // An operator over an operand typed `missing` is typed `missing`, and
    // its value is `Missing`.
    const ce = engine();
    const e = ce.box(['Negate', 'Missing']);
    expect(e.type.toString()).toBe('missing'); // was `value` under the clause
    expect(e.evaluate().toString()).toBe('"Missing"');
    expect(ce.box('Negate').operatorDefinition!.resolvedMissingBehavior).toBe(
      'propagate'
    );
  });

  test('`(x = y).solve(x)` still yields the assignment', () => {
    // Regressed to `[]` under the converted signature.
    const ce = engine();
    expect(
      ce
        .parse('x = y')
        .solve('x')
        ?.map((x) => x.json)
    ).toEqual(['y']);
  });

  test('the echo handler still preserves the operand type on every route', () => {
    const ce = engine();
    expect(ce.function('Negate', [ce.number(2)]).type.toString()).toBe('-2');
    expect(ce.box(['Negate', 2.5]).type.toString()).toBe('-2.5');
    expect(ce.parse('-2').type.toString()).toBe('-2');
    expect(ce.box(['Negate', ['List', 1, 2, 3]]).type.toString()).toBe(
      'vector<integer^3>'
    );
    expect(ce.box(['Negate', ['List', 1, 2, 3]]).evaluate().json).toEqual([
      'List',
      -1,
      -2,
      -3,
    ]);
  });
});

describe('PlusMinus — the elements have the types of `p - q` and `p + q`', () => {
  test('each element has the type of its difference or sum', () => {
    const ce = engine();
    expect(
      ce.function('PlusMinus', [ce.number(2), ce.number(3)]).type.toString()
    ).toBe('vector<integer^2>');
    expect(ce.box(['PlusMinus', 2, 3]).type.toString()).toBe(
      'vector<integer^2>'
    );
    // Mixed exact/inexact: both elements are inexact, as the value
    // `(-0.5, 5.5)` is. The operand types are not the element types.
    expect(ce.box(['PlusMinus', 2.5, 3]).type.toString()).toBe(
      'vector<real^2>'
    );
    // CE-2628: the first element of `3 ± 0.5` is 2.5, not an integer.
    const first = ce.box(['At', ['PlusMinus', 3, 0.5], 1]);
    expect(first.type.toString()).toBe('real');
    expect(first.isInteger).not.toBe(true);
    expect(first.evaluate().json).toBe(2.5);
    expect(ce.box(['PlusMinus', 3, 0.5]).type.toString()).toBe(
      'vector<real^2>'
    );
    ce.declare('pmN', 'integer');
    expect(ce.box(['PlusMinus', 'pmN', 1]).type.toString()).toBe(
      'vector<integer^2>'
    );
    // A collection operand broadcasts in each element.
    const pmList = ce.box(['PlusMinus', ['List', 1, 2], 1]);
    expect(pmList.type.toString()).toBe('list<vector<integer^2>>');
    // The value is the 2 by 2 list `[[0, 1], [2, 3]]`, a subtype.
    expect(pmList.evaluate().type.toString()).toBe('matrix<integer^(2x2)>');
    expect(pmList.evaluate().type.matches(pmList.type)).toBe(true);
    // Number literals give the tier of each element, as the value has.
    const pmFloat = ce.box(['PlusMinus', 1, 0.1]);
    expect(pmFloat.type.toString()).toBe('vector<real^2>');
    expect(pmFloat.evaluate().type.toString()).toBe('vector<real^2>');
    // An operand that the arithmetic refuses makes the whole type `error`.
    expect(ce.box(['PlusMinus', 1, ['Tuple', 1, 2]]).type.toString()).toBe(
      'error'
    );
    expect(ce.parse('\\operatorname{PlusMinus}(2,3)').type.toString()).toBe(
      'vector<integer^2>'
    );
  });

  test('evaluation is unchanged', () => {
    const ce = engine();
    expect(ce.box(['PlusMinus', 2, 3]).evaluate().json).toEqual([
      'List',
      -1,
      5,
    ]);
    expect(ce.parse('\\operatorname{PlusMinus}(2,3)').evaluate().json).toEqual([
      'List',
      -1,
      5,
    ]);
  });

  test('a non-numeric operand is still rejected', () => {
    const ce = engine();
    ce.declare('pmS', 'string');
    const e = ce.box(['PlusMinus', 'pmS', 3]);
    expect(e.type.toString()).toBe('error');
    expect(e.toString()).toContain('incompatible-type');
  });
});

describe('TYPE VARIABLES / Remainder — `(T, T) -> T where T: number`', () => {
  test('the repeated variable joins its two operands (was `widen`)', () => {
    const ce = engine();
    expect(
      ce.function('Remainder', [ce.number(5), ce.number(3)]).type.toString()
    ).toBe('integer');
    expect(ce.box(['Remainder', 5, 3]).type.toString()).toBe('integer');
    expect(ce.box(['Remainder', 5.5, 3]).type.toString()).toBe('real');
    expect(ce.parse('\\operatorname{Remainder}(5,3)').type.toString()).toBe(
      'integer'
    );

    ce.declare('remN', 'integer');
    ce.declare('remR', 'real');
    expect(ce.box(['Remainder', 'remR', 'remN']).type.toString()).toBe(
      'nan | real'
    );
    // A divisor that may be 0 adds `nan` (`Remainder(5, 0)` is
    // `NaN`); a nonzero literal divisor does not.
    expect(ce.box(['Remainder', 'remN', 'remR']).type.toString()).toBe(
      'nan | real'
    );
    expect(ce.box(['Remainder', 'remN', 2.5]).type.toString()).toBe('real');
  });

  test('D10 lifted echo over a collection operand', () => {
    const ce = engine();
    expect(ce.box(['Remainder', ['List', 10, 11, 12], 7]).type.toString()).toBe(
      'vector<integer^3>'
    );
    ce.declare('remL', 'list<integer>');
    expect(ce.box(['Remainder', 'remL', 3]).type.toString()).toBe(
      'list<integer>'
    );
  });

  test('evaluation is unchanged (including the tie-breaking lane)', () => {
    const ce = engine();
    expect(ce.box(['Remainder', 5, 3]).evaluate().toString()).toBe('-1');
    expect(ce.box(['Remainder', -5, 2]).evaluate().toString()).toBe('-1');
    expect(ce.box(['Remainder', 5.5, 3]).evaluate().toString()).toBe('-0.5');
    expect(
      ce.box(['Remainder', ['List', 10, 11, 12], 7]).evaluate().json
    ).toEqual(['List', 3, -3, -2]);
  });

  test('ACCEPTED TIGHTENING — a non-inferable `unknown` operand absorbs', () => {
    // §4.3 bound-join table: raw `widen(unknown, X) = X` DISCARDED the
    // unknown and overstated the result; `joinBounds` absorbs to `unknown`
    // for an operand that has no requirement (the `unknown` result of an
    // application below).
    const ce = engine();
    ce.declare('remU', 'unknown');
    expect(ce.box('remU').valueDefinition!.inferredType).toBe(false);

    // A name declared `unknown` reads the requirement of its use, as a free
    // name does: at a bare type variable that is the bound `number`, not the
    // solved `integer` of the other operand (CE-1769): `remU` can be `0.5`,
    // and `Remainder(0.5, 3)` is `0.5`.
    expect(ce.box(['Remainder', 'remU', 3]).type.toString()).toBe('number');
    expect(ce.box(['Remainder', 3, 'remU']).type.toString()).toBe('number');
    // Boxing writes nothing back to the declaration.
    expect(ce.box('remU').type.toString()).toBe('unknown');

    // Same edge through an unknown-result application (never narrowable):
    ce.declare('remF', '(number) -> unknown');
    expect(ce.box(['Remainder', ['remF', 1], 3]).type.toString()).toBe(
      'broadcastable<unknown>'
    );
  });

  test('an INFERABLE symbol contributes no bound and narrows to the bound', () => {
    // The free symbol contributes nothing, and `T` solves from the literal.
    // The symbol narrows to the bound `number` of `T`, not to the solved
    // `integer`, which the other operand gives and the call does not require
    // (CE-1769).
    const ce = engine();
    const e = ce.box(['Remainder', 'remX', 3]);
    expect(e.type.toString()).toBe('number');
    expect(e.op1.type.toString()).toBe('number');
  });

  test('the declared bound still rejects a non-number', () => {
    const ce = engine();
    ce.declare('remS', 'string');
    const e = ce.box(['Remainder', 'remS', 3]);
    expect(e.type.toString()).toBe('error');
    expect(e.toString()).toContain('incompatible-type');
  });
});
