import { BoxedType } from '../../../src/common/type/boxed-type';

describe('VALUE TYPES — subtype lattice', () => {
  it('an integer value type is a subtype of integer', () => {
    expect(new BoxedType('0').matches('integer')).toBe(true);
    expect(new BoxedType('0').matches('rational')).toBe(true);
    expect(new BoxedType('0').matches('real')).toBe(true);
    // `complex` is the finiteness gate: every bare name under `number` is
    // finite, and `complex` is the widest of them.
    expect(new BoxedType('0').matches('complex')).toBe(true);
  });

  it('a non-integer value type is a subtype of real', () => {
    expect(new BoxedType('3.5').matches('real')).toBe(true);
    expect(new BoxedType('3.5').matches('real')).toBe(true);
    expect(new BoxedType('3.5').matches('integer')).toBe(false);
  });

  it('the reverse direction stays false', () => {
    expect(new BoxedType('integer').matches('0')).toBe(false);
    expect(new BoxedType('integer').matches('0')).toBe(false);
  });
});
