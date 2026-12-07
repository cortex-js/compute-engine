import { BoxedType } from '../../../src/common/type/boxed-type';
import { parseType } from '../../../src/common/type/parse';

// First-class type values, phase 1: the `type` primitive, the `TypeFrom`
// container (which SETTLES to its reduced canonical text at construction),
// and the `Subtype` predicate. Design and rulings R1–R9:
// `docs/TYPE-SYSTEM.md`.

describe('the `type` primitive and the type-string grammar (R7)', () => {
  test('bare `type` parses as the primitive', () => {
    expect(parseType('type')).toBe('type');
  });

  test('`type` composes in parameterized and union positions', () => {
    expect(new BoxedType('list<type>').toString()).toBe('list<type>');
    expect(new BoxedType('type | nothing').toString()).toContain('type');
  });

  test('lattice placement: an opaque value, not text or a collection', () => {
    expect(new BoxedType('type').matches('value')).toBe(true);
    expect(new BoxedType('type').matches('any')).toBe(true);
    expect(new BoxedType('type').matches('string')).toBe(false);
    expect(new BoxedType('type').matches('scalar')).toBe(false);
    expect(new BoxedType('type').matches('collection<any>')).toBe(false);
  });
});
