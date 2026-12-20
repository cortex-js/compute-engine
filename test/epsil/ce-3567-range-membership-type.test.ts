import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// CE-3567: a membership in a `Range` proves `integer` only when the start
// and the step of the range are integers.
function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3567 MEMBERSHIP IN A RANGE THAT STARTS AT A NON-INTEGER', () => {
  test('the witness', () => {
    expect(
      run('assume(Element(x, Range(0.5, 2.5))); Element(x, Integers)')
    ).toBe('"False"');
  });

  test('a range that counts down, a rational start, a subset of integers', () => {
    expect(
      run('assume(Element(x, Range(0.5, -2.5))); Element(x, Integers)')
    ).toBe('"False"');
    expect(run('assume(Element(x, Range(1/3, 5))); Element(x, Integers)')).toBe(
      '"False"'
    );
    expect(
      run('assume(Element(x, Range(0.5, 2.5))); Element(x, PositiveIntegers)')
    ).toBe('"False"');
    expect(
      run('assume(Element(x, Range(0.5, 2.5))); NotElement(x, Integers)')
    ).toBe('"True"');
    expect(
      run('assume(Element(x, Range(0.5, 2.5))); Element(x, RealNumbers)')
    ).toBe('"True"');
  });

  test('a step that is not an integer proves no integer', () => {
    // `Range(1, 5, 0.5)` holds `1` and `1.5`: membership is not decided.
    expect(
      run('assume(Element(x, Range(1, 5, 0.5))); Element(x, Integers)')
    ).toBe('Element(x, "Integers")');
    expect(
      run(
        'assume(Element(x, Union(Range(1, 3), Range(0.5, 2.5)))); Element(x, Integers)'
      )
    ).toBe('Element(x, "Integers")');
  });

  test('a range whose elements can round to an integer proves nothing', () => {
    // `0.5 + 1e16` rounds to `1e16`, an integer.
    expect(
      run('assume(Element(x, Range(0.5, 1e16, 1e16))); Element(x, Integers)')
    ).toBe('Element(x, "Integers")');
    // The `contains` handler of `Range` admits `1` within the tolerance.
    expect(
      run('assume(Element(x, Range(1e-12, 2))); Element(x, Integers)')
    ).toBe('Element(x, "Integers")');
    // A query range admits `0.5` within the tolerance of its grid.
    expect(
      run(
        'assume(Element(x, Range(0.5, 2.5))); Element(x, Range(0, 1e12, 1e12))'
      )
    ).toBe('Element(x, Range(0, 1000000000000, 1000000000000))');
    // An unbounded range has elements of any size.
    expect(
      run('assume(Element(x, Range(0.5, +oo))); Element(x, Integers)')
    ).toBe('Element(x, "Integers")');
    expect(
      run('assume(Element(x, Range(-oo, 0.5))); Element(x, Integers)')
    ).toBe('Element(x, "Integers")');
  });

  test('a range of integers still proves an integer', () => {
    expect(run('assume(Element(x, Range(1, 5))); Element(x, Integers)')).toBe(
      '"True"'
    );
    expect(
      run('assume(Element(x, Range(-oo, -1))); Element(x, Integers)')
    ).toBe('"True"');
    expect(run('assume(Element(x, Range(1, +oo))); Element(x, Integers)')).toBe(
      '"True"'
    );
    expect(
      run(
        'assume(Element(x, Union(Range(1, 3), Range(5, 7)))); Element(x, Integers)'
      )
    ).toBe('"True"');
  });

  test('the bounds of the range still apply', () => {
    expect(run('assume(Element(x, Range(0.5, 2.5))); x >= 0.5')).toBe('"True"');
  });
});
