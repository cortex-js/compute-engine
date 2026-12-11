import { BoxedType } from '../../../src/common/type/boxed-type';
import { parseType } from '../../../src/common/type/parse';
import { reduceType } from '../../../src/common/type/reduce';
import {
  isSubtype,
  joinUnresolvedArm,
  narrow,
  provablyAdmits,
  widen,
} from '../../../src/common/type/subtype';
import { typeToString } from '../../../src/common/type/serialize';

// `unknown` is an inference marker: a type still to be inferred, not a
// content contract (`docs/plans/2026-10-21-unknown-inference-marker.md`,
// user decisions D1 to D4, 2026-10-21).
//
// D1  every type is a subtype of `unknown`; `unknown` proves no contract.
// D2  an explicit `<unknown>` element requests inference, like the bare name.
// D3  bare `tuple` and `record` refine their slots from an assignment.
// D4  a join keeps the unresolved arm.
// R7  a transparent alias carries the instruction of its definition.

const s = (t: unknown): string => typeToString(t as any);

describe('D1: the subtype relation reads unknown as unrestricted', () => {
  test('every type, the markers and any included, is a subtype of unknown', () => {
    for (const t of [
      'integer',
      'string',
      'expression',
      'value',
      'missing',
      'nothing',
      'error',
      'any',
      'never',
      'integer | missing',
      'list<integer | missing>',
      '!integer',
      'broadcastable<any>',
    ])
      expect(isSubtype(t, 'unknown')).toBe(true);
  });

  test('unknown proves no contract', () => {
    for (const t of ['integer', 'expression', 'value', 'missing', 'nothing'])
      expect(isSubtype('unknown', t)).toBe(false);
    expect(isSubtype('unknown', 'any')).toBe(true);
    expect(isSubtype('unknown', 'unknown | integer')).toBe(true);
  });

  test('the three spellings of an unrestricted list are one set of values', () => {
    for (const [a, b] of [
      ['list', 'list<unknown>'],
      ['list<unknown>', 'list'],
      ['list<any>', 'list<unknown>'],
      ['list<unknown>', 'list<any>'],
    ])
      expect(new BoxedType(a).matches(b)).toBe(true);
    expect(new BoxedType('list<integer | missing>').matches('list<unknown>')).toBe(
      true
    );
    // A tuple is not a collection (`docs/plans/2026-11-29-tuple-as-value.md`,
    // item 1).
    expect(new BoxedType('tuple<unknown, missing>').matches('indexed_collection<unknown>')).toBe(
      false
    );
    expect(new BoxedType('tuple<unknown, missing>').matches('tuple')).toBe(
      true
    );
    // The content contracts stay restrictive.
    expect(new BoxedType('list<unknown>').matches('list<expression>')).toBe(false);
    expect(new BoxedType('list<integer | missing>').matches('list<expression>')).toBe(
      false
    );
  });

  test('a meet resolves unknown; couldMatch sees overlap with the markers', () => {
    expect(s(narrow('unknown', 'integer'))).toBe('integer');
    expect(s(narrow('unknown', 'missing'))).toBe('missing');
    expect(s(narrow('missing', 'unknown'))).toBe('missing');
    expect(new BoxedType('unknown').couldMatch('missing')).toBe(true);
    expect(new BoxedType('unknown').couldMatch('nothing')).toBe(true);
    expect(new BoxedType('unknown').couldMatch('integer')).toBe(true);
  });

  test('provablyAdmits reads evidence, not the possibility an unknown admits', () => {
    expect(provablyAdmits('nothing', 'unknown')).toBe(false);
    expect(provablyAdmits('missing', 'integer | unknown')).toBe(false);
    expect(provablyAdmits('nothing', 'integer | nothing')).toBe(true);
    expect(provablyAdmits('missing', 'missing | unknown')).toBe(true);
    expect(provablyAdmits('nothing', 'any')).toBe(true);
    expect(provablyAdmits('error', 'unknown')).toBe(false);
  });
});

describe('D4: a value-derived join keeps the unresolved arm', () => {
  test('the inference join is neutral in unknown; the value-derived join keeps the arm', () => {
    // `widen` reads `unknown` as "no information yet" (a recursion seed, an
    // unresolved call), so it drops it; `joinUnresolvedArm` reads it as a
    // cell whose contents are not resolved and keeps it.
    expect(s(widen('unknown', 'integer'))).toBe('integer');
    expect(s(joinUnresolvedArm(['unknown', 'integer']))).toBe(
      'integer | unknown'
    );
    expect(s(joinUnresolvedArm(['unknown', 'missing']))).toBe(
      'missing | unknown'
    );
    expect(s(joinUnresolvedArm(['unknown', 'any']))).toBe('any');
    expect(s(joinUnresolvedArm(['unknown', 'never']))).toBe('unknown');
    // Beside markers only: a free symbol in a point stays a value slot.
    expect(s(joinUnresolvedArm(['unknown', 'integer'], true))).toBe('integer');
    expect(s(joinUnresolvedArm(['unknown', 'missing'], true))).toBe(
      'missing | unknown'
    );
  });

  test('the reducer absorbs a value arm into unknown and keeps a marker arm', () => {
    expect(s(reduceType(parseType('integer | unknown')))).toBe('unknown');
    expect(s(reduceType(parseType('missing | unknown')))).toBe(
      'missing | unknown'
    );
    expect(s(reduceType(parseType('nothing | unknown')))).toBe(
      'nothing | unknown'
    );
    expect(s(reduceType(parseType('never | unknown')))).toBe('unknown');
    expect(s(reduceType(parseType('any | unknown')))).toBe('any');
    expect(new BoxedType('missing | unknown').toString()).toBe('missing | unknown');
  });
});

describe('lattice invariants preserved', () => {
  test('unknown stays one-directional in the raw subtype relation', () => {
    // Dispatch gates need POSITIVE evidence: making `unknown <: T` true in
    // the lattice broke canonicalization (`P[1]^2` became `MatrixPower`
    // because the element access typed `unknown`, which then "matched"
    // `matrix`). The placeholder ruling is implemented at the declaration
    // boundary instead — the raw relation must stay strict.
    expect(new BoxedType('number').matches('unknown')).toBe(true);
    expect(new BoxedType('unknown').matches('number')).toBe(false);
  });

  test('absence is opt-in for a contract; unknown restricts nothing', () => {
    // `expression` and `value` are the content contracts that exclude the
    // markers; `unknown` is a type still to be inferred and every type is a
    // subtype of it (user decision D1, 2026-10-21).
    expect(new BoxedType('nothing').matches('expression')).toBe(false);
    expect(new BoxedType('missing').matches('expression')).toBe(false);
    expect(new BoxedType('nothing').matches('unknown')).toBe(true);
    expect(new BoxedType('missing').matches('unknown')).toBe(true);
    expect(new BoxedType('nothing').matches('any')).toBe(true);
    expect(new BoxedType('missing').matches('any')).toBe(true);
  });
});
