import { isSubtype } from '../../../src/common/type/subtype';
import { resolveTypeForCompilation } from '../../../src/common/type/utils';
import type { Type, TypeReference } from '../../../src/common/type/types';

describe('alias LHS-unfold: recursion is bounded', () => {
  test('MUTUALLY recursive aliases terminate', () => {
    // Not reachable through `ce.declareType` (a forward reference to an
    // undeclared name throws), so the references are built by hand — this is
    // the shape the depth cutoff exists for: no same-name short-circuit ever
    // fires, and lhs/rhs unfolds alternate forever.
    const a: TypeReference = {
      kind: 'reference',
      name: 'a',
      alias: true,
      def: undefined,
    };
    const b: TypeReference = {
      kind: 'reference',
      name: 'b',
      alias: true,
      def: undefined,
    };
    a.def = { kind: 'list', elements: b } as Type;
    b.def = { kind: 'list', elements: a } as Type;

    // Terminates instead of looping. The answer is `true`: when the same
    // question (`a <: b`) comes up again inside its own unfold, it is taken
    // to hold (the coinductive rule of `isSubtype`), and both aliases
    // describe the same values, lists of lists nested to any depth.
    expect(isSubtype(a, b)).toBe(true);
    expect(isSubtype(b, a)).toBe(true);
    // …and reflexivity still short-circuits.
    expect(isSubtype(a, a)).toBe(true);
    // The unfold set is restored: an ordinary question still answers.
    expect(isSubtype('integer', 'number')).toBe(true);
  });

  test('resolveTypeForCompilation stops on a cyclic reference', () => {
    const a: TypeReference = {
      kind: 'reference',
      name: 'a',
      alias: true,
      def: undefined,
    };
    const b: TypeReference = {
      kind: 'reference',
      name: 'b',
      alias: true,
      def: undefined,
    };
    a.def = b;
    b.def = a;

    // Terminates, answering with an unresolved reference.
    const resolved = resolveTypeForCompilation(a);
    expect(typeof resolved === 'object' && resolved.kind).toBe('reference');
  });
});
