import { ComputeEngine } from '../../src/compute-engine';
import type { Expression } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

//
// CE-3068: a spread in a call argument list splices a finite list held in a
// lazy form (a comprehension, a `map`, a range) as it splices a `List`
// literal (`_spliceSpreadOps` in `boxed-function.ts`).
//

function value(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3068 SPREAD OF A COMPUTED LIST', () => {
  test('the witness', () => {
    expect(
      value(
        'let ys = [k for k in 1..3]\nf(a, b, c) = a + b + c\n(f(...ys), max(1, ...ys), max(1, ...map(k => k, [1, 2, 3])))'
      )
    ).toBe('(6, 3, 3)');
  });

  test.each([
    ['max(1, ...(1..4))', '4'],
    ['f(a, b, c) = a + b + c\nf(...(1..3))', '6'],
    ['g(...r) = r\ng(...[k^2 for k in 1..3])', '[1,4,9]'],
    // A list literal and a tuple splice as before.
    ['f(a, b, c) = a + b + c\nf(...[1, 2, 3])', '6'],
    ['f(a, b, c) = a + b + c\nf(...(1, 2, 3))', '6'],
  ])('%s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });

  test.each([
    // An infinite collection is not walked: the call stays symbolic.
    ['g(...r) = r\ng(...(1..oo))', 'g(Spread(1..oo))'],
    ['g(...r) = r\ng(...cycle([1, 2]))', 'g(Spread(Cycle([1,2])))'],
    // The elements are not known, although their number is.
    [
      'g(...r) = length([...r])\ng(...linspace(a, 1, 3))',
      'g(Spread(Linspace(a, 1, 3)))',
    ],
    // A symbol with no value stays symbolic.
    ['max(1, ...q)', 'max(1, Spread(q))'],
  ])('stays symbolic: %s', (source, expected) => {
    expect(value(source)).toBe(expected);
  });
});

describe('CE-3972 SPREAD IN A CALL OF A FUNCTION WITH NO DEFINITION', () => {
  // The witness of the issue, one statement at a time: each prefix of the
  // program gives the value of its last statement.
  const WITNESS = [
    'let xs = [1, 2]',
    'f(...xs)',
    'f(...xs) === f(1, 2)',
    'function k(...zs) { g(...zs) }',
    'k(1, 2) === g(1, 2)',
  ];

  test.each([
    [2, 'f(1, 2)', ['f', 1, 2]],
    [3, '"True"', 'True'],
    [5, '"True"', 'True'],
  ])('the witness, up to line %i', async (lines, text, json) => {
    const source = WITNESS.slice(0, lines).join('\n');
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe(text);
    expect(result.value.json).toEqual(json);
    const later = await executeEpsilAsync(new ComputeEngine(), source);
    expect(later.value.json).toEqual(json);
  });

  test.each([
    ['f(...[1, 2], 3)', 'f(1, 2, 3)'],
    ['let t = (1, 2)\nf(0, ...t)', 'f(0, 1, 2)'],
    ['f(...(1..3))', 'f(1, 2, 3)'],
    ['f(...[])', 'f()'],
    ['f(...[f(...[1, 2]), 3])', 'f(f(1, 2), 3)'],
    // The elements are evaluated as the other operands are.
    ['N(f(...[1/4, x]))', 'f(0.25, x)'],
    // An argument that is not a known list stays a spread, beside the
    // arguments that splice.
    ['f(...u)', 'f(Spread(u))'],
    ['f(...(1..oo), 1 + 1)', 'f(Spread(1..oo), 2)'],
    ['function k(...zs) { g(...u, ...zs) }\nk(5, 6)', 'g(Spread(u), 5, 6)'],
  ])('%s', async (source, expected) => {
    expect(value(source)).toBe(expected);
    const later = await executeEpsilAsync(new ComputeEngine(), source);
    expect(later.value.toString()).toBe(expected);
  });

  test.each(['f(...5)', 'f(...set(1, 2))', 'f(...true)'])(
    'a value that is not a tuple or a list is an error: %s',
    (source) => {
      expect(value(source)).toContain('incompatible-type');
    }
  );

  test('the call resolves its head when the name is defined later', () => {
    const ce = new ComputeEngine();
    ce.assign('w', ce.box(['List', 1, 2]));
    const call = ce.box(['h', ['Spread', 'w']]);
    expect(call.evaluate().json).toEqual(['h', 1, 2]);
    ce.assign('h', ce.box(['Function', ['Add', 'a', 'b'], 'a', 'b']));
    expect(call.evaluate().json).toEqual(3);
  });

  test.each([false, true])(
    'the operands are evaluated once, in the order written (async: %s)',
    async (asynchronous) => {
      const ce = new ComputeEngine();
      const calls: string[] = [];
      const declare = (name: string, value?: () => Expression) =>
        ce.declare(name, {
          signature: '() -> unknown',
          pure: false,
          evaluate: () => {
            calls.push(name);
            return value?.();
          },
        });
      declare('first', () => ce.number(calls.length));
      declare('pair', () => ce.box(['List', ce.number(calls.length), 9]));
      declare('toSymbol', () => ce.symbol('u'));
      // This call stays as it is.
      declare('inert');
      const call = ce.box([
        'f',
        ['first'],
        ['Spread', ['pair']],
        ['Spread', ['toSymbol']],
        ['Spread', ['inert']],
      ]);
      const result = asynchronous
        ? await call.evaluateAsync()
        : call.evaluate();
      expect(result.json).toEqual([
        'f',
        1,
        2,
        9,
        ['Spread', 'u'],
        ['Spread', ['inert']],
      ]);
      expect(calls).toEqual(['first', 'pair', 'toSymbol', 'inert']);
    }
  );

  test('a spread argument that only `evaluateAsync()` can evaluate', async () => {
    const ce = new ComputeEngine();
    ce.declare('fetchXs', {
      signature: '() -> list<number>',
      evaluateAsync: async () => ce.box(['List', 1, 2]),
    });
    const call = ce.box(['f', ['Spread', ['fetchXs']]]);
    expect((await call.evaluateAsync()).json).toEqual(['f', 1, 2]);
  });
});
