import { ComputeEngine } from '../../../src/compute-engine';

// ROADMAP CE-604 (Tycho row 476): the `Multiply` evaluate handler evaluates
// its operands, and then the product of a scalar and a list
// (`mulTensors`, arithmetic-mul-div.ts) evaluated the list operand again. A
// list of symbolic cells is not data, so every cell was evaluated a second
// time. With cells that are integrals that cannot be done in closed form,
// each antiderivative was tried once more for nothing: in
// `\int_a^b y\,c(y, L, E)\,dy` with `c(y, D, e) := \int_{-D}^{D} n(x, y, e)\,dx`
// and `E` a list of 6, the integrand `y·c(y, L, E)` is a product of `y` and a
// list of 6 integrals.
//
// `Held` is a lazy operator whose handler counts its calls and leaves the
// expression unevaluated. A lazy operator has no evaluation memo, so each
// evaluation of a `Held` node runs the handler, as for `Integrate`.

function countingEngine(): { ce: ComputeEngine; calls: () => number } {
  const ce = new ComputeEngine();
  let calls = 0;
  ce.declare('Held', {
    signature: '(number) -> number',
    lazy: true,
    evaluate: () => {
      calls += 1;
      return undefined;
    },
  });
  return { ce, calls: () => calls };
}

describe('CE-604: the operands of a product with a list are evaluated once', () => {
  test('a symbol times a list of held cells', () => {
    const { ce, calls } = countingEngine();
    const value = ce
      .box(['Multiply', 'y', ['List', ['Held', 1], ['Held', 2], ['Held', 3]]])
      .evaluate();
    expect(value.json).toEqual([
      'List',
      ['Multiply', 'y', ['Held', 1]],
      ['Multiply', 'y', ['Held', 2]],
      ['Multiply', 'y', ['Held', 3]],
    ]);
    // Each cell is evaluated once, with the list operand: its cell product
    // (`multiplyCell`) does not evaluate it again (CE-618). It was 9 when the
    // list was evaluated a second time, and 6 before CE-618.
    expect(calls()).toBe(3);
  });

  test('an exact constant cell still becomes a float beside a float factor', () => {
    const { ce, calls } = countingEngine();
    const value = ce
      .box(['Multiply', 0.5, ['List', ['Held', 1], 'Pi']])
      .evaluate();
    expect(value.ops![0].json).toEqual(['Multiply', 0.5, ['Held', 1]]);
    expect(value.ops![1].isExact).toBe(false);
    expect(value.ops![1].re).toBeCloseTo(Math.PI / 2, 12);
    // It was 4, and 3 before CE-618.
    expect(calls()).toBe(2);
  });
});
