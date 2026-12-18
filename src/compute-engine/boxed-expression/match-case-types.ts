import type { Expression } from '../global-types.js';

/**
 * The canonical form of the body of a case of a `Match`, by canonical
 * `MatchCase`, for the type of the case only.
 *
 * The body of a `MatchCase` stays raw for the evaluation, which canonicalizes
 * it in the scope of the call (`buildCaseClosure()`, `match-dispatch.ts`), so
 * its names have no type. When the type of the body can be read without a
 * value of a capture, the `canonical` handler of `Match` records here the
 * body canonicalized in the scope of the `Match` (`recordTypedCaseBodies()`,
 * `library/control-structures.ts`), and the descriptor of the `MatchCase`
 * describes it in place of the raw body (`operand-descriptor.ts`). It is
 * never evaluated.
 */
const TYPED_CASE_BODIES = new WeakMap<Expression, Expression>();

/** The body recorded for the canonical `MatchCase` `c`, if any. */
export function recordedCaseBody(c: Expression): Expression | undefined {
  return TYPED_CASE_BODIES.get(c);
}

/** Record `body` as the body that gives the type of the canonical
 * `MatchCase` `c`. */
export function recordCaseBody(c: Expression, body: Expression): void {
  TYPED_CASE_BODIES.set(c, body);
}
