import { BoxedType } from '../../../src/common/type/boxed-type';
import { couldMatch } from '../../../src/common/type/subtype';
import { parseType } from '../../../src/common/type/parse';

//
// RULE U — a type variable may occur in a UNION arm.
//
// The rank-1 generics fragment originally forbade every union position
// (`docs/TYPE-SYSTEM.md`, "bespoke inference
// rules… future work"). The restriction was a fence, not a soundness result:
// every consumer of a type already handles unions, and the only gap was the
// solver's pattern walk. Rule U closes it:
//
//   - a union PATTERN may have at most ONE open arm (`T | U` is unsolvable by
//     construction and is rejected at declaration);
//   - when a GROUND arm accepts the actual, the value took that branch and the
//     operand says nothing about the variable: it contributes `never`, the
//     neutral element of the bound join (so `opt("abc")` is an `opt<never>`,
//     the bottom of the family);
//   - otherwise the value took the open arm, and that arm's refutation is the
//     union's (`list<T> | string` really does refute a `set<integer>`).
//
// Intersections and negations stay rejected — an intersection because what an
// author means by `T & number` is a BOUND, and the diagnostic says so.
//

/** The type-variable error code carried by the thrown error's message. */

/** Run `f`, counting FAILED `console.assert` calls (the ground-type invariant
 * is enforced by exactly those asserts). */

/** `type opt<T> = T | string` — the flagship union body. The ground arm was
 * `missing` until a declared type could no longer name `missing`
 * (`docs/ERROR-MODEL.md`, "`Missing` is a result only"); any ground arm
 * shows the same rule. */

/** The type-variable error code carried by the thrown error's message. */
function codeOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    const m = message.match(
      /(unresolved-type-variable|unsolvable-type-variable|unsupported-variable-position)/
    );
    return m ? m[1] : `(no code) ${message.replace(/\s+/g, ' ').trim()}`;
  }
  return '(did not throw)';
}

function messageOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    return (e instanceof Error ? e.message : String(e))
      .replace(/\s+/g, ' ')
      .trim();
  }
  return '(did not throw)';
}

/** Run `f`, counting FAILED `console.assert` calls (the ground-type invariant
 * is enforced by exactly those asserts). */

/** `type opt<T> = T | string` — the flagship union body. The ground arm was
 * `missing` until a declared type could no longer name `missing`
 * (`docs/ERROR-MODEL.md`, "`Missing` is a result only"); any ground arm
 * shows the same rule. */

describe('RULE U — the consumers', () => {
  test('`couldMatch` no longer refuses a union-carrying polytype', () => {
    expect(
      couldMatch(
        parseType('(T | missing) -> list<T> where T')!,
        parseType('(integer) -> list<integer>')!
      )
    ).toBe(true);
  });
});

describe('RULE U — declaration-time validation', () => {
  test('TWO open arms are rejected — unsolvable by construction', () => {
    expect(codeOf(() => new BoxedType('(T | U) -> tuple<T, U> where T, U'))).toBe(
      'unsupported-variable-position'
    );
    expect(
      messageOf(() => new BoxedType('(T | U) -> tuple<T, U> where T, U'))
    ).toContain(
      'At most one arm of a union can refer to a type variable, but `T | U` has 2'
    );
    // Two arms that are OPEN in the same variable are just as unsolvable.
    expect(
      codeOf(() => new BoxedType('(list<T> | set<T>) -> T where T'))
    ).toBe('unsupported-variable-position');
  });

  test('an INTERSECTION stays rejected, steering to a bound', () => {
    expect(codeOf(() => new BoxedType('(T & number) -> T where T'))).toBe(
      'unsupported-variable-position'
    );
    expect(messageOf(() => new BoxedType('(T & number) -> T where T'))).toContain(
      'The type variable `T` cannot appear in an intersection. To constrain a ' +
        'type variable, declare a bound on it instead: `where T: number`'
    );
  });

  test('a NEGATION stays rejected', () => {
    expect(codeOf(() => new BoxedType('(!T) -> T where T'))).toBe(
      'unsupported-variable-position'
    );
    expect(messageOf(() => new BoxedType('(!T) -> T where T'))).toContain(
      'The type variable `T` cannot appear in a negation'
    );
  });

  test('a union arm no longer poisons what it contains', () => {
    // The pin this test replaces read the other way: a nested arrow reached
    // through a union arm used to be a forbidden position because v1 had no
    // inference rule for it. Rule U supplies one.
    expect(
      new BoxedType('(((T) -> T) | string) -> T where T').isPolymorphic
    ).toBe(true);
    expect(
      new BoxedType('((integer) -> (T | string)) -> T where T').isPolymorphic
    ).toBe(true);
  });
});
