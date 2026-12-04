import { ComputeEngine } from '../../../../src/compute-engine';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

describe('intersection parameters at the call boundary', () => {
  test('admit literals and declared symbols that satisfy every arm', () => {
    ce.declare('acceptIntersection', {
      signature: '(number & number) -> number',
      evaluate: ([x]) => x,
    });
    ce.declare('n', 'number');

    expect(ce.box(['acceptIntersection', 7]).evaluate().toString()).toBe('7');
    expect(ce.box(['acceptIntersection', 'n']).evaluate().toString()).toBe('n');
  });

  test('still rejects an argument that fails one arm', () => {
    ce.declare('acceptIntersection', {
      signature: '(number & boolean) -> number',
      evaluate: ([x]) => x,
    });

    expect(ce.box(['acceptIntersection', 7]).evaluate().toString()).toContain(
      'incompatible-type'
    );
  });
});
