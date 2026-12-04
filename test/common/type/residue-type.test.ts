import { BoxedType } from '../../../src/common/type/boxed-type';

describe('the type residue', () => {
  test('residue is a value, not a number, not a collection', () => {
    expect(new BoxedType('residue').matches('value')).toBe(true);
    expect(new BoxedType('residue').matches('number')).toBe(false);
    expect(new BoxedType('number').matches('residue')).toBe(false);
    expect(new BoxedType('residue').matches('collection')).toBe(false);
    expect(new BoxedType('residue | integer').toString()).toBe('integer | residue');
    expect(new BoxedType('list<residue>').toString()).toBe('list<residue>');
  });
});
