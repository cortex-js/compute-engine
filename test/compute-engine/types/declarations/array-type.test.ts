import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

//
// The type `array<T>` of a mutable array (stage 1 of
// `docs/plans/2026-11-25-mutable-arrays-implementation-plan.md`; spec
// sections 2 and 3, acceptance case 1, type half).
//

describe('ARRAY TYPE — parse and print', () => {
  test('an engine parses a signature with an array parameter', () => {
    expect(ce.type('(array<integer<0..255>>) -> integer').toString()).toBe(
      '(array<integer<0..255>>) -> integer'
    );
  });
});

describe('ARRAY TYPE — subtyping', () => {
  test('an `array<integer>` is refused where an `array<number>` is declared', () => {
    ce.declare('a', 'array<integer>');
    ce.declare('b', 'array<number>');
    ce.declare('f', '(array<number>) -> number');
    expect(ce.box(['f', 'b']).isValid).toBe(true);
    expect(JSON.stringify(ce.box(['f', 'a']).json)).toContain(
      'incompatible-type'
    );
    // No broadcast over an array.
    expect(JSON.stringify(ce.box(['Add', 'a', 1]).json)).toContain(
      'incompatible-type'
    );
  });
});

describe('ARRAY TYPE — type parameters', () => {
  test('a generic array type verifies only as `inout`', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declareType('Buf', 'array<T>', { typeParams: 'inout T' })
    ).not.toThrow();
    expect(() =>
      new ComputeEngine().declareType('Buf', 'array<T>', { typeParams: 'T' })
    ).toThrow(/variance-violation/);
    expect(() =>
      new ComputeEngine().declareType('Buf', 'array<T>', {
        typeParams: 'out T',
      })
    ).toThrow(/variance-violation/);
  });
});
