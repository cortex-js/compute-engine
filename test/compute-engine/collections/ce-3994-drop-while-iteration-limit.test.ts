import { ComputeEngine } from '../../../src/compute-engine';

//
// CE-3994: the walk of a `DropWhile` that drops every element of an endless
// source stops at the iteration limit, and its read stays unevaluated.
//

const POSITIVE = ['Function', ['Greater', 'x', 0], 'x'];
const ENDLESS = ['Range', 1, 'PositiveInfinity'];

function evaluate(json: unknown): string {
  return new ComputeEngine().box(json as any).evaluate().operator;
}

describe('CE-3994: DropWhile THAT DROPS EVERY ELEMENT', () => {
  test('a read of an endless source stays unevaluated', async () => {
    const drop = ['DropWhile', ENDLESS, POSITIVE];
    expect(evaluate(['First', drop])).toBe('First');
    expect(evaluate(['At', drop, 2])).toBe('At');
    expect(evaluate(['Sum', ['Take', drop, 2]])).toBe('Sum');
    const value = await new ComputeEngine()
      .box(['First', drop] as any)
      .evaluateAsync();
    expect(value.operator).toBe('First');
  });

  test('the asynchronous walk of an endless source stops too', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('AsyncTrue', {
      signature: '(number) -> boolean',
      evaluateAsync: async () => {
        calls += 1;
        return ce.symbol('True');
      },
    } as never);
    const drop = ['DropWhile', ENDLESS, ['Function', ['AsyncTrue', 'x'], 'x']];
    const value = await ce.box(['First', drop] as any).evaluateAsync();
    expect(value.operator).toBe('First');
    expect(calls).toBeGreaterThan(1);
  });

  test('a finite source longer than the limit is read to its end', () => {
    const ce = new ComputeEngine();
    const drop = ['DropWhile', ['Range', 1, 5000], POSITIVE];
    expect(ce.box(['Length', drop] as any).evaluate().json).toBe(0);
    const late = [
      'DropWhile',
      ['Range', 1, 5000],
      ['Function', ['Less', 'x', 3000], 'x'],
    ];
    expect(ce.box(['First', late] as any).evaluate().json).toBe(3000);
  });

  test('only the dropped run is limited', () => {
    const ce = new ComputeEngine();
    const drop = ['DropWhile', ENDLESS, ['Function', ['Less', 'x', 10], 'x']];
    expect(ce.box(['At', drop, 3000] as any).evaluate().json).toBe(3009);
  });
});
