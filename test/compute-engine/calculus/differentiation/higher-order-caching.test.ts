import { ComputeEngine } from '../../../../src/compute-engine';
import { BoxedFunction } from '../../../../src/compute-engine/boxed-expression/boxed-function';
import * as DerivativeModule from '../../../../src/compute-engine/symbolic/derivative';

describe("Reusing lower orders", () => {
  /**
   * `Derivative(f, n)` continues from the highest lower order that an earlier
   * request computed, when that result is still valid.
   *
   * The `Derivative` handler declares the hole `_` in a scope that it discards
   * after each request, so each request differentiates with respect to a new
   * definition of `_`. A result of an earlier request depended on the old
   * definition and was rejected, so `Derivative(f, 3)` after
   * `Derivative(f, 2)` computed the orders 1 and 2 again. The result is now
   * used with its hole replaced by the new one (`finishedOverNewVariable()` in
   * `src/compute-engine/symbolic/derivative.ts`).
   *
   * The tests check that the result is the one that a new engine computes,
   * that the lower orders are not simplified again (the number of calls of
   * `simplify()`, not the time, so the check does not depend on the load of
   * the machine), and that a lower order is not used when the state that its
   * simplification read has changed.
   */


  const RADICAL = [
    'Function',
    ['Sqrt', ['Add', 'x', ['Sqrt', ['Add', 'x', ['Sqrt', ['Add', 'x', 1]]]]]],
    'x',
  ];

  /** Its orders 1 to 4 take the reuse path that those of `RADICAL` take, in
   *  less time. */
  const SMALL_RADICAL = [
    'Function',
    ['Sqrt', ['Add', 'x', ['Sqrt', ['Add', 'x', 1]]]],
    'x',
  ];

  const SIN_EXP = ['Function', ['Multiply', ['Sin', 'x'], ['Exp', 'x']], 'x'];

  function engineWith(fn: unknown): ComputeEngine {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(fn as any));
    return ce;
  }

  function orderOf(ce: ComputeEngine, n: number): string {
    return JSON.stringify(ce.box(['Derivative', 'f', n]).evaluate().json);
  }

  /** The number of calls of `simplify()` on a function expression, recursive
   * calls included, made while `run` runs. */
  function simplifyCalls(run: () => void): number {
    const spy = jest.spyOn(BoxedFunction.prototype, 'simplify');
    try {
      run();
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  }

  describe('CE-1052: a derivative continues from a lower order of an earlier request', () => {
    test.each([
      ['a nested radical', SMALL_RADICAL],
      ['sin(x)·exp(x)', SIN_EXP],
    ])('the orders 2 to 4 of %s equal those of a new engine', (_, fn) => {
      const warm = engineWith(fn);
      for (const n of [1, 2, 3, 4]) {
        const result = orderOf(warm, n);
        expect(result).toBe(orderOf(engineWith(fn), n));
        expect(result).not.toContain('Derivative');
      }
    });

    test('order 3 after order 2 does not simplify the lower orders again', () => {
      const cold = engineWith(RADICAL);
      const coldCalls = simplifyCalls(() => orderOf(cold, 3));

      const warm = engineWith(RADICAL);
      orderOf(warm, 2);
      const warmCalls = simplifyCalls(() => orderOf(warm, 3));

      // A cold request simplifies the derivatives of order 1 and 2 before it
      // differentiates them. Without the reuse, the warm request did too.
      expect(coldCalls - warmCalls).toBeGreaterThanOrEqual(2);
    });

    test('a lower order computed with the facts in force is not used with them hidden', () => {
      // `sin(πb)` is 0 for an integer `b`, so the order 2 of `x³·sin(πb)` is 0
      // when the fact `b ∈ ℤ` is in force. Order 3 with the facts hidden must
      // not continue from that 0.
      const ce = new ComputeEngine();
      ce.declare('b', 'real');
      ce.assume(ce.parse('b \\in \\Z'));
      ce.parse('f(x):=x^3\\sin(b\\pi)').evaluate();
      expect(orderOf(ce, 2)).not.toContain('Sin');
      const hidden = ce._withoutFacts(() => orderOf(ce, 3));
      expect(hidden).toContain('Sin');
    });

    test('a lower order is not used after the type of a free symbol is widened', () => {
      // With `b` an integer, the order 2 of `x⁴·sin(πb)` simplifies to 0, and
      // order 3 must not continue from that 0 once `b` is a real. The write
      // advances the definition version of the engine, which empties the cache
      // of the function (`derivativeChainCache()`). The check of the symbol
      // dependencies in `finishedOverNewVariable()` is a second guard, for a
      // write that bumps only the version of the definition of `b`.
      const ce = new ComputeEngine();
      ce.declare('b', 'integer');
      ce.parse('f(x):=x^4\\sin(b\\pi)').evaluate();
      expect(orderOf(ce, 2)).not.toContain('Sin');
      ce.box('b').valueDefinition!.type = ce.type('real');
      expect(orderOf(ce, 3)).toContain('Sin');
    });

    test('declares nothing in the caller scope', () => {
      const ce = engineWith(RADICAL);
      orderOf(ce, 2);
      orderOf(ce, 3);
      expect(ce.lookupDefinition('_')).toBeUndefined();
    });
  });
});

describe("Reusing declines", () => {
  /**
   * A derivative that declines at one order declines at every higher order of
   * the same function, in the same engine state, and the higher orders do not
   * differentiate the body again.
   *
   * `Derivative(f, n)` differentiates the body of `f` n times. The size limit
   * of the differentiator (`MAX_DERIVATIVE_NODES`, symbolic/derivative.ts)
   * stops a body whose derivative grows too large, and the node stays inert;
   * an application of it then goes to the numeric stencil (`.N()` and the
   * compiled `_SYS.nd`). The decline of each order was cached, but a request
   * of another order did not use it: `f''` after `f'` declined started again
   * from order 0 and ran into the limit again. For a deeply nested body, each
   * order then cost up to one second or more (Tycho item 177: a Taylor
   * polynomial of a nested radical paid it once per order).
   *
   * The body used here is a nested quotient: at depth 6 its first derivative
   * is over the limit after about 0.3 s; at depth 4 the first derivative
   * closes and the second one is over the limit.
   *
   * Each test counts the calls of the differentiation entry point
   * `derivative()`, which is where the cost is.
   */


  /** `(x + e) / (1 + x·e)`, nested `depth` times, starting from `x`. */
  function nestedQuotient(depth: number): unknown {
    let e: unknown = 'x';
    for (let i = 0; i < depth; i++)
      e = ['Divide', ['Add', 'x', e], ['Add', 1, ['Multiply', 'x', e]]];
    return e;
  }

  /** An engine with `h := x ↦ factor · nestedQuotient(depth)`. */
  function engineWith(depth: number, factor?: string): ComputeEngine {
    const ce = new ComputeEngine();
    if (factor !== undefined) ce.declare(factor, 'real');
    const q = nestedQuotient(depth);
    const body = factor === undefined ? q : ['Multiply', factor, q];
    ce.assign('h', ce.box(['Function', body, 'x'] as never));
    return ce;
  }

  /** Count the calls of `derivative()` made while `run` runs. */
  function derivativeCalls(run: () => void): number {
    const spy = jest.spyOn(DerivativeModule, 'derivative');
    try {
      run();
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  }

  function derivativeOf(ce: ComputeEngine, order: number) {
    return ce.box(['Derivative', 'h', order]).evaluate();
  }

  describe('CE-346: a derivative decline answers the higher orders', () => {
    test('after the first order declines, the second and third do not differentiate again', () => {
      const ce = engineWith(6);
      expect(derivativeOf(ce, 1).operator).toBe('Derivative');
      let second, third;
      const calls = derivativeCalls(() => {
        second = derivativeOf(ce, 2);
        third = derivativeOf(ce, 3);
      });
      expect(calls).toBe(0);
      // The nodes stay inert, as on a fresh engine.
      expect(second!.toString()).toBe(derivativeOf(engineWith(6), 2).toString());
      expect(third!.operator).toBe('Derivative');
    });

    test('orders requested from the highest down use the decline of the highest', () => {
      // The derivatives of `h'(a) + h''(a) + h'''(a)` are requested in this
      // order: the canonical order of the sum puts the highest first.
      const ce = engineWith(6);
      expect(derivativeOf(ce, 3).operator).toBe('Derivative');
      const calls = derivativeCalls(() => {
        expect(derivativeOf(ce, 2).operator).toBe('Derivative');
        expect(derivativeOf(ce, 1).operator).toBe('Derivative');
      });
      expect(calls).toBe(0);
    });

    test('a decline at the second order answers the third, and the first keeps its closed form', () => {
      const ce = engineWith(4);
      expect(derivativeOf(ce, 1).operator).toBe('Function');
      expect(derivativeOf(ce, 2).operator).toBe('Derivative');
      const calls = derivativeCalls(() => {
        expect(derivativeOf(ce, 3).operator).toBe('Derivative');
      });
      expect(calls).toBe(0);
      expect(derivativeOf(ce, 1).operator).toBe('Function');
    });

    test('an assignment to a free symbol of the body is not answered by the decline', () => {
      const ce = engineWith(6, 'a');
      expect(derivativeOf(ce, 1).operator).toBe('Derivative');
      // With `a = 0` the body is 0, so every derivative is 0.
      ce.assign('a', 0);
      const second = derivativeOf(ce, 2);
      expect(second.operator).toBe('Function');
      expect(second.toString()).toBe('(x) => 0');
    });

  });
});

describe("Retyping a dependency", () => {
  // The cache of derivative chains (`symbolic/derivative.ts`) must not use a
  // chain step after a retype of a symbol that the step read. A retype moves
  // neither the semantic version nor, for a symbol that the simplification
  // removed from the result, a recorded dependency.

  /** Count the calls of `name` (`derivative` or `differentiate`) from outside
   * its module made while `run` runs. A result served from the cache makes no
   * such call. */
  function calls(name: 'derivative' | 'differentiate', run: () => void): number {
    const spy = jest.spyOn(DerivativeModule, name);
    try {
      run();
      return spy.mock.calls.length;
    } finally {
      spy.mockRestore();
    }
  }

  const COND = ['If', ['Element', 'b', 'Integers'], 10, 20];

  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('b', 'integer');
    ce.assign('f', ce.box(['Function', ['Multiply', 'x', COND], 'x']));
    return ce;
  }

  function retype(ce: ComputeEngine): void {
    ce.box('b').valueDefinition!.type = 'real' as any;
  }

  describe('CE-647: DERIVATIVE CHAINS AND A RETYPE', () => {
    test('a new Derivative(f) sees the new type of b', () => {
      const ce = engine();
      expect(ce.box(['Derivative', 'f']).evaluate().toString()).toBe('(x) => 10');
      retype(ce);
      // `b` is no longer known to be an integer: the condition stays symbolic.
      expect(ce.box(['f', 1]).evaluate().toString()).toContain('Element');
      expect(ce.box(['Derivative', 'f']).evaluate().toString()).toContain(
        'Element'
      );
    });

    test('the chain is used again until the retype', () => {
      const ce = engine();
      const run = () => ce.box(['Derivative', 'f']).evaluate().toString();
      expect(calls('derivative', run)).toBeGreaterThan(0);
      // Served from the cache: no differentiation.
      expect(calls('derivative', run)).toBe(0);
      retype(ce);
      expect(calls('derivative', run)).toBeGreaterThan(0);
    });
  });
});

describe("Differentiating host callbacks", () => {
  // The cache of derivative chains (`symbolic/derivative.ts`) must not keep a
  // derivative that was computed while host code that does not state its
  // purity ran. The differentiation of `f` evaluates `f(_)`, which evaluates
  // the constant call `h(2)`, and `h` reads a JavaScript variable that the
  // engine does not see. A kept chain would give the old value of `h(2)` after
  // that variable changed.

  function engineWithHost(): {
    ce: ComputeEngine;
    state: { k: number; calls: number };
  } {
    const ce = new ComputeEngine();
    const state = { k: 1, calls: 0 };
    ce.declare('h', {
      signature: '(number) -> number',
      evaluate: ([x], { engine }) => {
        state.calls += 1;
        return engine.number(x.re + state.k);
      },
    });
    ce.assign('f', ce.box(['Function', ['Multiply', 'x', ['h', 2]], 'x']));
    return { ce, state };
  }

  describe('CE-628: DERIVATIVE CHAINS AND HOST CODE', () => {
    test('a new Derivative(f) sees the new value of the host code', () => {
      const { ce, state } = engineWithHost();
      expect(ce.box(['Derivative', 'f']).evaluate().toString()).toBe('(x) => 3');
      state.k = 1000;
      expect(ce.box(['Derivative', 'f']).evaluate().toString()).toBe(
        '(x) => 1002'
      );
    });

    test('an application of Derivative(f) sees the new value', () => {
      const { ce, state } = engineWithHost();
      expect(ce.box([['Derivative', 'f'], 5]).evaluate().re).toBe(3);
      state.k = 1000;
      expect(ce.box([['Derivative', 'f'], 5]).evaluate().re).toBe(1002);
    });

    test('a second derivative sees the new value', () => {
      const { ce, state } = engineWithHost();
      ce.assign(
        'g',
        ce.box(['Function', ['Multiply', ['Square', 'x'], ['h', 2]], 'x'])
      );
      expect(ce.box(['Derivative', 'g', 2]).evaluate().toString()).toBe(
        '(x) => 6'
      );
      state.k = 1000;
      expect(ce.box(['Derivative', 'g', 2]).evaluate().toString()).toBe(
        '(x) => 2004'
      );
    });

    test('a host function that states its purity keeps the cache', () => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('p', {
        signature: '(number) -> number',
        pure: true,
        evaluate: ([x], { engine }) => {
          calls += 1;
          return engine.number(x.re + 1);
        },
      });
      ce.assign('f', ce.box(['Function', ['Multiply', 'x', ['p', 2]], 'x']));
      expect(ce.box(['Derivative', 'f']).evaluate().toString()).toBe('(x) => 3');
      const callsAfterFirst = calls;
      expect(ce.box(['Derivative', 'f']).evaluate().toString()).toBe('(x) => 3');
      expect(calls).toBe(callsAfterFirst);
    });
  });
});
