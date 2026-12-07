import { internType, isInternedType } from '../../../src/common/type/intern';

describe('interning', () => {
  test('a flat composite past the size cap is not interned', () => {
    const elements = Array.from({ length: 300 }, () => ({
      type: 'integer' as const,
    }));
    expect(isInternedType(internType({ kind: 'tuple', elements }))).toBe(false);
  });

  test('a nested interned composite is itself interned', () => {
    const inner = internType({
      kind: 'tuple',
      elements: [{ type: 'real' }, { type: 'real' }],
    });
    const outer = internType({ kind: 'list', elements: inner });
    expect(isInternedType(outer)).toBe(true);
    expect(internType({ kind: 'list', elements: inner })).toBe(outer);
  });
});
