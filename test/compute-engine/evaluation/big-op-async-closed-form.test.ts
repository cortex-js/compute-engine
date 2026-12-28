import { ComputeEngine } from '../../../src/compute-engine';

// The closed forms read the index in the scope of the evaluation. The code
// after an `await` runs outside that scope, so an asynchronous evaluation must
// find them before it waits for anything.
describe('CLOSED FORMS OF SUMS AND PRODUCTS, evaluateAsync()', () => {
  const quotient = ['Divide', ['Add', 'x', 'k'], ['Add', 'x', 'k', 1]];
  const difference = [
    'Subtract',
    ['Divide', 1, 'k'],
    ['Divide', 1, ['Add', 'k', 1]],
  ];
  const infinity = 'PositiveInfinity';

  test.each([
    ['Sum', difference, 'n', '1 - 1 / (n + 1)'],
    ['Sum', ['Power', 'k', -2], infinity, 'pi^2 / 6'],
    ['Product', quotient, 5, '(x + 1) / (x + 6)'],
    ['Product', quotient, 'n', '(x + 1) / (n + x + 1)'],
    ['Product', quotient, infinity, '0'],
  ])('%s of %j up to %s', async (operator, body, upper, expected) => {
    const ce = new ComputeEngine();
    const e = ce.box([operator, body, ['Limits', 'k', 1, upper]] as any);
    expect(e.evaluate().toString()).toBe(expected);
    expect((await e.evaluateAsync()).toString()).toBe(expected);
  });
});
