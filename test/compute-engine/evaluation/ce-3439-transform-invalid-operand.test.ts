import { ComputeEngine } from '../../../src/compute-engine';

// CE-3439: `.canonical` returns an invalid tree as it is, so the operand
// that the lazy transformers `Expand` and `Factor` read is raw. Their
// arithmetic asserted that each factor is canonical (`Product.mul()`,
// `toNumericValue()`), and `.neg()` and `.div()` threw `Not canonical`. The
// valid subtrees of such an operand are now canonicalized, and each invalid
// node is kept as written.

const c = ['If', ['Less', 0, 'x'], ['Error', 'bad'], 0];

describe('CE-3439: EXPAND AND FACTOR OF AN OPERAND WITH AN ERROR', () => {
  const ce = new ComputeEngine();
  let failedAssertions = 0;
  const originalAssert = console.assert;

  beforeAll(() => {
    console.assert = (condition?: boolean) => {
      if (!condition) failedAssertions += 1;
    };
  });
  afterAll(() => {
    console.assert = originalAssert;
  });
  beforeEach(() => {
    failedAssertions = 0;
  });

  const evaluate = (json: any) => ce.expr(json).evaluate().toString();

  // The witness of the issue, as written.
  test('the witness', () => {
    expect(evaluate(['Expand', ['Multiply', 2, ['Add', 'x', c]]])).toBe(
      '2x + 2If(0 < x, Error("bad"), 0)'
    );
    expect(evaluate(['Factor', ['Add', ['Multiply', 2, c], 2]])).toBe(
      '2(If(0 < x, Error("bad"), 0) + 1)'
    );
    // A factored or unchanged sum, not an exception.
    expect(
      evaluate(['Factor', ['Add', ['Multiply', 2, ['Negate', c]], 2]])
    ).toBe('2(1 - If(0 < x, Error("bad"), 0))');
    expect(failedAssertions).toBe(0);
  });

  test('a negated factor and a quotient', () => {
    expect(evaluate(['Expand', ['Multiply', -2, ['Add', 'x', c]]])).toBe(
      '-2x - 2If(0 < x, Error("bad"), 0)'
    );
    expect(
      evaluate(['Expand', ['Negate', ['Multiply', 2, ['Add', 'x', c]]]])
    ).toBe('-2x - 2If(0 < x, Error("bad"), 0)');
    expect(evaluate(['Expand', ['Divide', ['Add', 'x', c], 2]])).toBe(
      '1/2 * x + If(0 < x, Error("bad"), 0) / 2'
    );
    expect(evaluate(['Expand', ['Negate', ['Negate', c]]])).toBe(
      'If(0 < x, Error("bad"), 0)'
    );
    // The form of this value is incidental (the product is kept as
    // written): the test checks that it is a value, not an exception.
    expect(evaluate(['Factor', ['Add', ['Negate', c], -1]])).toBe(
      '-1(If(0 < x, Error("bad"), 0) + 1)'
    );
    expect(failedAssertions).toBe(0);
  });

  test('a valid term beside the invalid one is canonical', () => {
    expect(
      evaluate(['Factor', ['Add', ['Multiply', -2, c], ['Multiply', -2, 'x']]])
    ).toBe('-2(If(0 < x, Error("bad"), 0) + x)');
    expect(failedAssertions).toBe(0);
  });
});
