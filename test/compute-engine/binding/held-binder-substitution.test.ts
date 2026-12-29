/**
 * The substitution of the parameter values into the result of a call
 * (`bindingKeyedSubs`, `function-utils.ts`) must not replace the index of a
 * held (not canonical) binder that binds the same name as a parameter. A
 * held `Sum`, `Product`, `Comprehension` or `Integrate` has no scope, so it
 * binds the indexes of its clauses by its syntax (`heldBoundNames`). The
 * index shadows the parameter in the operands where it is in scope: the
 * body, its own clause and the later clauses. The bounds of a `Limits`
 * clause and the collection of an `Element` clause are outside the scope of
 * the clause's own index: there, the name denotes the parameter. An earlier
 * clause is outside the scope of a later clause's index, except in `Sum` and
 * `Product`, whose clauses are unordered.
 *
 * Before, the index was replaced: `(k ↦ Deferred(Sum(k·y, Limits(k, 1, 3))))`
 * applied to `5` gave `Deferred(Sum(5·y, Limits(5, 1, 3)))`.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';
import { operand } from '../../../src/math-json/utils';

// This lazy operator leaves a raw operand for parameter substitution.
// Hold would return a quotation whose names are all literal.
function deferredEngine() {
  const ce = new ComputeEngine();
  ce.declare('Deferred', { signature: '(any) -> any', lazy: true });
  return ce;
}

const apply = (ce: ComputeEngine, body: unknown, param: string, arg: unknown) =>
  ce
    .box(['Apply', ['Function', ['Deferred', body], param], arg] as any)
    .evaluate();

const released = (ce: ComputeEngine, held: MathJsonExpression) =>
  ce.box(operand(held, 1)!).evaluate().json;

describe('HELD BINDER: THE INDEX SHADOWS A PARAMETER OF THE SAME NAME', () => {
  test('Sum: the index is not replaced', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      ['Sum', ['Multiply', 'k', 'y'], ['Limits', 'k', 1, 3]],
      'k',
      5
    );
    expect(r.json).toEqual([
      'Deferred',
      ['Sum', ['Multiply', 'k', 'y'], ['Limits', 'k', 1, 3]],
    ]);
    expect(released(ce, r.json)).toEqual(['Multiply', 6, 'y']);
  });

  test('Sum: a bound of the clause reads the parameter', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      ['Sum', ['Multiply', 'j', 'y'], ['Limits', 'j', 1, 'k']],
      'k',
      5
    );
    expect(r.json).toEqual([
      'Deferred',
      ['Sum', ['Multiply', 'j', 'y'], ['Limits', 'j', 1, 5]],
    ]);
    expect(released(ce, r.json)).toEqual(['Multiply', 15, 'y']);
  });

  test('Sum: an earlier clause is in the scope of a later index', () => {
    const ce = deferredEngine();
    // The clauses of `Sum` are unordered (the evaluation nests them by their
    // dependencies): the bound `j` of the first clause is the index of the
    // second clause, as the `j` of the body is.
    const r = apply(
      ce,
      [
        'Sum',
        ['Multiply', 'i', 'j'],
        ['Limits', 'i', 1, 'j'],
        ['Limits', 'j', 1, 3],
      ],
      'j',
      5
    );
    expect(r.json).toEqual([
      'Deferred',
      [
        'Sum',
        ['Multiply', 'i', 'j'],
        ['Limits', 'i', 1, 'j'],
        ['Limits', 'j', 1, 3],
      ],
    ]);
    // Over j = 1..3, i = 1..j: 1 + 2·3 + 3·6
    expect(released(ce, r.json)).toEqual(25);
  });

  test('Product: the index is not replaced, the bound is', () => {
    const ce = deferredEngine();
    const own = apply(
      ce,
      ['Product', ['Multiply', 'k', 'y'], ['Limits', 'k', 1, 3]],
      'k',
      5
    );
    expect(own.json).toEqual([
      'Deferred',
      ['Product', ['Multiply', 'k', 'y'], ['Limits', 'k', 1, 3]],
    ]);
    expect(released(ce, own.json)).toEqual(['Multiply', 6, ['Power', 'y', 3]]);
    const bound = apply(
      ce,
      ['Product', ['Multiply', 'j', 'y'], ['Limits', 'j', 1, 'k']],
      'k',
      5
    );
    expect(bound.json).toEqual([
      'Deferred',
      ['Product', ['Multiply', 'j', 'y'], ['Limits', 'j', 1, 5]],
    ]);
  });

  test('Comprehension: the index is not replaced, the collection is', () => {
    const ce = deferredEngine();
    const own = apply(
      ce,
      [
        'Comprehension',
        ['Multiply', 'k', 'y'],
        ['Element', 'k', ['List', 1, 2]],
      ],
      'k',
      5
    );
    expect(own.json).toEqual([
      'Deferred',
      [
        'Comprehension',
        ['Multiply', 'k', 'y'],
        ['Element', 'k', ['List', 1, 2]],
      ],
    ]);
    const collection = apply(
      ce,
      [
        'Comprehension',
        ['Multiply', 'j', 'y'],
        ['Element', 'j', ['List', 1, 'k']],
      ],
      'k',
      5
    );
    expect(collection.json).toEqual([
      'Deferred',
      [
        'Comprehension',
        ['Multiply', 'j', 'y'],
        ['Element', 'j', ['List', 1, 5]],
      ],
    ]);
  });

  test('Integrate with a definite Limits clause', () => {
    const ce = deferredEngine();
    const own = apply(
      ce,
      ['Integrate', ['Multiply', 'k', 'y'], ['Limits', 'k', 0, 1]],
      'k',
      5
    );
    expect(own.json).toEqual([
      'Deferred',
      ['Integrate', ['Multiply', 'k', 'y'], ['Limits', 'k', 0, 1]],
    ]);
    expect(released(ce, own.json)).toEqual([
      'Multiply',
      ['Rational', 1, 2],
      'y',
    ]);
    const bound = apply(
      ce,
      ['Integrate', ['Multiply', 'j', 'y'], ['Limits', 'j', 0, 'k']],
      'k',
      5
    );
    expect(bound.json).toEqual([
      'Deferred',
      ['Integrate', ['Multiply', 'j', 'y'], ['Limits', 'j', 0, 5]],
    ]);
  });

  test('a value that mentions the index renames the held index', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      ['Sum', ['Multiply', 'y', 'k'], ['Limits', 'k', 1, 3]],
      'y',
      'k'
    );
    expect(released(ce, r.json)).toEqual(['Multiply', 6, 'k']);
  });

  test('nested Sum: an inner bound reads the outer index', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      [
        'Sum',
        ['Sum', ['Multiply', 'k', 'j'], ['Limits', 'j', 1, 'k']],
        ['Limits', 'k', 1, 3],
      ],
      'k',
      5
    );
    expect(r.json).toEqual([
      'Deferred',
      [
        'Sum',
        ['Sum', ['Multiply', 'k', 'j'], ['Limits', 'j', 1, 'k']],
        ['Limits', 'k', 1, 3],
      ],
    ]);
    // Σ_{k=1}^{3} k·k(k+1)/2 = 1 + 6 + 18
    expect(released(ce, r.json)).toEqual(25);
  });

  test('nested Sum: the inner index shadows, the outer bound reads the parameter', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      [
        'Sum',
        ['Sum', ['Multiply', 'k', 'j'], ['Limits', 'k', 1, 2]],
        ['Limits', 'j', 1, 'k'],
      ],
      'k',
      5
    );
    expect(r.json).toEqual([
      'Deferred',
      [
        'Sum',
        ['Sum', ['Multiply', 'k', 'j'], ['Limits', 'k', 1, 2]],
        ['Limits', 'j', 1, 5],
      ],
    ]);
    // Σ_{j=1}^{5} 3j
    expect(released(ce, r.json)).toEqual(45);
  });

  test('a held Block whose Declare local has the name of a Sum index', () => {
    const ce = deferredEngine();
    const body = [
      'Block',
      ['Declare', 'k', 'integer', 2],
      ['Add', 'k', ['Sum', 'k', ['Limits', 'k', 1, 'k']]],
    ];
    const r = apply(ce, body, 'k', 5);
    expect(r.json).toEqual(['Deferred', body]);
    // The local k is 2: 2 + (1 + 2)
    expect(released(ce, r.json)).toEqual(5);
  });

  test('the name is free outside the held Sum', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      ['Add', 'k', ['Sum', 'k', ['Limits', 'k', 1, 3]]],
      'k',
      5
    );
    expect(r.json).toEqual([
      'Deferred',
      ['Add', 5, ['Sum', 'k', ['Limits', 'k', 1, 3]]],
    ]);
    expect(released(ce, r.json)).toEqual(11);
  });

  test('an Element clause: the index shadows, the collection reads the parameter', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      ['Sum', ['Multiply', 'k', 'y'], ['Element', 'k', ['Range', 1, 'k']]],
      'k',
      3
    );
    expect(r.json).toEqual([
      'Deferred',
      ['Sum', ['Multiply', 'k', 'y'], ['Element', 'k', ['Range', 1, 3]]],
    ]);
    expect(released(ce, r.json)).toEqual(['Multiply', 6, 'y']);
  });
});

/**
 * The variable of a `D`, the expansion variable of a `Series` and the
 * variable of an indefinite `Integrate` are free: the value of the node is a
 * function of them (`pointVariableNames()`, `binding-sites.ts`). In a held
 * node, a parameter with the name of such a variable cannot be replaced
 * inside the node (`D(k^2, k)` with `k` replaced by `3` is `D(9, 3)`), and
 * a rename would change the value. So the application declines: it stays
 * unevaluated.
 */
describe('HELD D, SERIES, INDEFINITE INTEGRATE: THE VARIABLE IS FREE', () => {
  test('D: the parameter is the variable', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['D', ['Power', 'k', 2], 'k'], 'k', 3);
    expect(r.operator).toBe('Apply');
  });

  test('Series: the parameter is the expansion variable', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['Series', ['Sin', 'k'], 'k', 0, 3], 'k', 1);
    expect(r.operator).toBe('Apply');
  });

  test('indefinite Integrate: the parameter is the variable', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['Integrate', ['Power', 'k', 2], 'k'], 'k', 2);
    expect(r.operator).toBe('Apply');
  });

  test('D: a parameter in the formula stays literal', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['D', ['Multiply', 'k', 'y'], 'y'], 'k', 5);
    expect(r.json).toEqual(['Deferred', ['D', ['Multiply', 'k', 'y'], 'y']]);
    expect(released(ce, r.json)).toEqual('k');
  });

  test('D: the variable of the formula that the parameter stands for', () => {
    const ce = deferredEngine();
    // Known limitation: a lazy operator of the host that writes its operand as
    // MathJSON loses the `y` that `k` stands for, as it loses the 5 above.
    const r = apply(ce, ['D', ['Multiply', 'k', 'y'], 'y'], 'k', 'y');
    expect(r.operator).toBe('Deferred');
    expect(released(ce, r.json)).toEqual('k');
  });

  // Each spelling of a clause with no bounds that `Integrate` accepts makes
  // an indefinite integral, whose variable is free.
  test.each([
    ['Single', ['Single', 'k']],
    ['Tuple', ['Tuple', 'k']],
    ['Tuple with a held variable', ['Tuple', ['Hold', 'k']]],
    ['Hold', ['Hold', 'k']],
  ])('indefinite Integrate, %s clause: declines', (_, clause) => {
    const ce = deferredEngine();
    const r = apply(ce, ['Integrate', 'k', clause], 'k', 5);
    expect(r.operator).toBe('Apply');
  });

  test('definite Integrate, flat bounds: the index shadows the parameter', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['Integrate', 'k', 'k', 0, 1], 'k', 5);
    expect(r.json).toEqual(['Deferred', ['Integrate', 'k', 'k', 0, 1]]);
    expect(released(ce, r.json)).toEqual(['Rational', 1, 2]);
  });

  test('D: a held variable is the variable', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['D', ['Power', 'k', 2], ['Hold', 'k']], 'k', 3);
    expect(r.operator).toBe('Apply');
  });

  // The symbol of a higher-order specification `Set(k, n)` is a variable of
  // the `D`: a replacement of it gave `D(5^3, Set(5, 2))`, an invalid node.
  test.each([
    ['order 2', 2],
    ['order 0', 0],
  ])('D: the parameter is the variable of a Set, %s', (_, order) => {
    const ce = deferredEngine();
    const r = apply(ce, ['D', ['Power', 'k', 3], ['Set', 'k', order]], 'k', 5);
    expect(r.operator).toBe('Apply');
  });

  test('D: a parameter in the formula stays literal with a Set', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      ['D', ['Multiply', 'k', ['Power', 'y', 3]], ['Set', 'y', 2]],
      'k',
      5
    );
    expect(r.json).toEqual([
      'Deferred',
      ['D', ['Multiply', 'k', ['Power', 'y', 3]], ['Set', 'y', 2]],
    ]);
    expect(released(ce, r.json)).toEqual(['Multiply', 6, 'k', 'y']);
  });

  // A replacement of the variable by the same symbol changes nothing.
  test('D: the argument is the variable itself', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['D', ['Power', 'x', 2], 'x'], 'x', 'x');
    expect(r.json).toEqual(['Deferred', ['D', ['Power', 'x', 2], 'x']]);
    expect(released(ce, r.json)).toEqual(['Multiply', 2, 'x']);
  });

  test('Series: the argument is the expansion variable itself', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['Series', ['Sin', 'x'], 'x', 0, 3], 'x', 'x');
    expect(r.json).toEqual(['Deferred', ['Series', ['Sin', 'x'], 'x', 0, 3]]);
    expect(released(ce, r.json)).toEqual([
      'Add',
      ['Multiply', ['Rational', -1, 6], ['Power', 'x', 3]],
      'x',
      ['BigO', ['Power', 'x', 5]],
    ]);
  });
});

describe('HELD D AND SERIES INSIDE OTHER NODES', () => {
  test('D under a held Sum whose index has its name: the index shadows', () => {
    const ce = deferredEngine();
    const body = ['Sum', ['D', ['Power', 'k', 2], 'k'], ['Limits', 'k', 1, 3]];
    const r = apply(ce, body, 'k', 3);
    expect(r.json).toEqual(['Deferred', body]);
    expect(released(ce, r.json)).toEqual(12);
  });

  test('D nested in a held Add: declines', () => {
    const ce = deferredEngine();
    const r = apply(ce, ['Add', 1, ['D', ['Power', 'k', 2], 'k']], 'k', 3);
    expect(r.operator).toBe('Apply');
  });

  test('Series: the parameter is the expansion point', () => {
    const ce = deferredEngine();
    const body = ['Series', ['Sin', 'x'], 'x', 'k', 3];
    const r = apply(ce, body, 'k', 0);
    expect(r.json).toEqual(['Deferred', ['Series', ['Sin', 'x'], 'x', 0, 3]]);
    // The point is an ordinary argument: its `x` is not the expansion variable.
    expect(apply(ce, body, 'k', 'x').json).toEqual([
      'Deferred',
      ['Series', ['Sin', 'x'], 'x', 'x', 3],
    ]);
  });

  test('a value that holds the index of a held Sum around a D renames it', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      [
        'Sum',
        ['Multiply', 'y', ['D', ['Power', 'k', 2], 'k']],
        ['Limits', 'k', 1, 3],
      ],
      'y',
      'k'
    );
    expect(r.operator).toBe('Deferred');
    expect(released(ce, r.json)).toEqual(['Multiply', 12, 'k']);
  });
});

// A `MatchCase` binds the captures of its pattern (`_k` binds `k`) in its
// guard and its body, not in its pattern, where a `Pin` reads the enclosing
// scope. Before, the substitution replaced the `k` of the guard and of the
// body with the value of a parameter `k` (CE-2547).
describe('MATCHCASE: A CAPTURE SHADOWS A PARAMETER OF THE SAME NAME', () => {
  const match = (pattern: unknown, ...rest: unknown[]) => [
    'Match',
    3,
    ['MatchCase', pattern, ...rest],
    ['MatchCase', '_', 0],
  ];

  test('a held case: the capture in the guard and the body is kept', () => {
    const ce = deferredEngine();
    const body = match('_k', ['Greater', 'k', 1], ['Multiply', 'k', 'x']);
    const r = apply(ce, body, 'k', 5);
    expect(r.json).toEqual(['Deferred', body]);
    expect(released(ce, r.json)).toEqual(['Multiply', 3, 'x']);
  });

  test('a held case: a parameter with another name is replaced', () => {
    const ce = deferredEngine();
    const r = apply(
      ce,
      match('_j', ['Greater', 'j', 'k'], ['Multiply', 'k', 'j']),
      'k',
      2
    );
    expect(r.json).toEqual([
      'Deferred',
      match('_j', ['Greater', 'j', 2], ['Multiply', 2, 'j']),
    ]);
    expect(released(ce, r.json)).toBe(6);
  });

  test('a pin in the pattern reads the parameter', () => {
    const ce = deferredEngine();
    const r = apply(ce, match(['Pin', 'k'], ['Multiply', 'k', 'x']), 'k', 3);
    expect(r.json).toEqual([
      'Deferred',
      match(['Pin', 3], ['Multiply', 3, 'x']),
    ]);
  });

  test('a value that holds the name of a capture declines', () => {
    const ce = deferredEngine();
    const body = match('_k', ['Add', 'k', 'j']);
    // The free `k` of the value would be captured by `_k`.
    expect(apply(ce, body, 'j', 'k').operator).toBe('Apply');
    // Another free name is substituted.
    const r = apply(ce, body, 'j', 'm');
    expect(r.json).toEqual(['Deferred', match('_k', ['Add', 'k', 'm'])]);
    expect(released(ce, r.json)).toEqual(['Add', 'm', 3]);
  });

  test('a closure that a call returns keeps the capture', () => {
    const ce = deferredEngine();
    const f = ce.box([
      'Function',
      [
        'Function',
        match('_k', ['Greater', 'k', 1], ['Multiply', 'k', 'x']),
        'x',
      ],
      'k',
    ] as any);
    expect(ce.box(['Apply', ['Apply', f, 5], 2] as any).evaluate().json).toBe(
      6
    );
  });
});
