import { parseType } from '../../../src/common/type/parse';

//
// The `is` slot of a `where` clause (`docs/TYPE-SYSTEM.md`), whose surface is
// `docs/TYPE_SYSTEM_ROADMAP.md` Appendix A, "Protocol Constraints".
//
// `where T is Comparable` DECLARES freely (conformance is monotone — the
// protocol and its conformances may arrive in a later cell) and is checked
// where a §5 bound is checked: after S1–S3 have solved every variable, the
// solved binding is substituted and the conformance registry is consulted.
// A failure is `protocol-constraint-unsatisfied` at the CALL SITE.
//
// The type layer has no registry of its own, so the conformance oracle
// reaches it through the `TypeResolver` seam (`conformsTo`). A route with no
// oracle — a bare `parseType()` — keeps refusing the slot rather than
// silently dropping the constraint.
//

/** Run an Epsil program, returning its diagnostic codes. */

/** The value of the last statement of an Epsil program, as a string. */

/** The `ErrorCode` of an error value, or `undefined`. */

/** `type <target> is P₁ & P₂ …`, box route. */

describe('P19: the `is` slot declares', () => {
  test('a RESOLVER-LESS parse refuses the slot rather than dropping it', () => {
    expect(() => parseType('(T) -> T where T is Hashable')).toThrow(
      /protocol-conformance-unsupported/
    );
  });
});
