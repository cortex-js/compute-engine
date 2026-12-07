import { parseType } from '../../../src/common/type/parse';
import { signOfType } from '../../../src/common/type/utils';
import type { TypeReference } from '../../../src/common/type/types';

describe('signOfType unfolds a transparent alias', () => {
  test('an alias of a ranged type carries its sign; a recursive alias stops', () => {
    // Built directly: a TRANSPARENT reference is semantically identical to
    // its definition, so the sign reads through it; a nominal reference
    // (alias: false) stays opaque.
    const alias: TypeReference = {
      kind: 'reference',
      name: 'positive_int',
      alias: true,
      def: parseType('integer<1..>'),
    };
    expect(signOfType(alias)).toBe('positive');
    expect(signOfType({ ...alias, alias: false })).toBe(undefined);
    const recursive: TypeReference = {
      kind: 'reference',
      name: 'r',
      alias: true,
      def: undefined,
    };
    recursive.def = recursive;
    expect(signOfType(recursive)).toBe(undefined);
  });
});
