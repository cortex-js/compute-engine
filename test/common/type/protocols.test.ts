import { typesOverlap } from '../../../src/common/type/reduce';
import { parseType } from '../../../src/common/type/parse';

describe('typesOverlap (the P4/P9 predicate)', () => {
  const overlap = (a: string, b: string): boolean =>
    typesOverlap(parseType(a), parseType(b));

  test('overlapping bounded ranges have an inhabited meet', () => {
    // The case `narrow()` cannot decide — it short-circuits incomparable
    // pairs to `never` without consulting the numeric ranges (P9).
    expect(overlap('integer<1..10>', 'integer<5..20>')).toBe(true);
  });

  test('disjoint ranges do not overlap', () => {
    expect(overlap('integer<1..10>', 'integer<20..30>')).toBe(false);
  });

  test('unrelated primitives do not overlap', () => {
    expect(overlap('integer<1..10>', 'string')).toBe(false);
    expect(overlap('string', 'integer')).toBe(false);
  });

  test('comparable types overlap', () => {
    expect(overlap('number', 'integer')).toBe(true);
  });

  test('SAME-HEAD applications are decided argument-wise', () => {
    // `meet2` calls an incomparable non-primitive pair disjoint, so without
    // the same-head recursion these two would be reported as non-overlapping
    // and an ambiguous conformance would slip through P4.
    expect(overlap('list<integer<1..10>>', 'list<integer<5..20>>')).toBe(true);
    // Two lists with no dimensions share the empty list, so they overlap
    // even when their elements do not; a fixed-length list is never empty.
    expect(overlap('list<integer<1..10>>', 'list<integer<20..30>>')).toBe(
      true
    );
    expect(overlap('list<integer<1..10>^2>', 'list<integer<20..30>^2>')).toBe(
      false
    );
  });

  test('different heads do not overlap', () => {
    expect(overlap('list<string>', 'set<string>')).toBe(false);
  });
});

//
// ── Implementation validation (phase 2, ruling P17) ─────────────────────────
//

/** A `Function` literal in its authoring form: `["Function", ["Typed", body,
 * {str: ret}], ["Typed", p, {str: t}], …]`. A `null` return type is a literal
 * with no return marker (the result is left to inference, so it is not
 * checked); a bare-string parameter is an UNANNOTATED one. */
