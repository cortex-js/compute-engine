import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import type { Expression } from '../../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../../src/math-json/types';

/**
 * `ce.withDerivativeBudget({ nodes, label }, fn)` (CE-1287): the host sets
 * how many nodes the differentiations of a span may build. A
 * differentiation that needs more declines, as one over the size limit of
 * the engine does, and `ce.derivativeBudgetSpent` tells that decline from
 * "no closed form".
 *
 * Every assertion is on a count of nodes, which is the same on every
 * machine. The derivative of the radical of depth 12 has 1,921 nodes.
 */

/** The radical `√(x + √(x + … √x))` with `depth` square roots. */
function radical(depth: number): MathJsonExpression {
  let e: MathJsonExpression = ['Sqrt', 'x'];
  for (let i = 1; i < depth; i++) e = ['Sqrt', ['Add', 'x', e]];
  return e;
}

function derivativeOfRadical(ce: ComputeEngine, depth: number): Expression {
  return ce.expr(['D', radical(depth), 'x']);
}

function nodes(e: Expression): number {
  let n = 1;
  if ('ops' in e && Array.isArray(e.ops))
    for (const op of e.ops as Expression[]) n += nodes(op);
  return n;
}

const closed = (e: Expression) => e.operator !== 'D';

describe('withDerivativeBudget', () => {
  test('a budget that covers the closed form gives it', () => {
    const ce = new ComputeEngine();
    ce.withDerivativeBudget({ nodes: 2_000 }, () => {
      const d = derivativeOfRadical(ce, 12).evaluate();
      expect(closed(d)).toBe(true);
      expect(nodes(d)).toBe(1_921);
      expect(ce.derivativeBudgetSpent).toBe(false);
      expect(ce.derivativeNodesLeft).toBe(2_000 - 1_921);
    });
  });

  test('a smaller budget declines, sets the flag and leaves 0', () => {
    const ce = new ComputeEngine();
    ce.withDerivativeBudget({ nodes: 1_000 }, () => {
      const d = derivativeOfRadical(ce, 12).evaluate();
      expect(d.operator).toBe('D');
      expect(ce.derivativeBudgetSpent).toBe(true);
      expect(ce.derivativeNodesLeft).toBe(0);
    });
  });

  test('what a span took is a budget that closes the same derivative', () => {
    const took = (() => {
      const ce = new ComputeEngine();
      return ce.withDerivativeBudget({ nodes: 100_000 }, () => {
        derivativeOfRadical(ce, 12).evaluate();
        return 100_000 - ce.derivativeNodesLeft!;
      });
    })();
    expect(took).toBe(1_921);

    const exact = new ComputeEngine();
    exact.withDerivativeBudget({ nodes: took }, () => {
      expect(closed(derivativeOfRadical(exact, 12).evaluate())).toBe(true);
      expect(exact.derivativeBudgetSpent).toBe(false);
      expect(exact.derivativeNodesLeft).toBe(0);
    });

    const oneLess = new ComputeEngine();
    oneLess.withDerivativeBudget({ nodes: took - 1 }, () => {
      expect(closed(derivativeOfRadical(oneLess, 12).evaluate())).toBe(false);
      expect(oneLess.derivativeBudgetSpent).toBe(true);
    });
  });

  test('the budget is one total for the differentiations of the span', () => {
    const ce = new ComputeEngine();
    ce.withDerivativeBudget({ nodes: 800 }, () => {
      // 609 nodes: 191 are left.
      expect(closed(derivativeOfRadical(ce, 8).evaluate())).toBe(true);
      expect(ce.derivativeNodesLeft).toBe(800 - 609);
      // 277 nodes, more than what is left.
      expect(closed(derivativeOfRadical(ce, 6).evaluate())).toBe(false);
      expect(ce.derivativeBudgetSpent).toBe(true);
      expect(ce.derivativeNodesLeft).toBe(0);
      // With 0 left, every differentiation declines.
      expect(ce.expr(['D', ['Sin', 'x'], 'x']).evaluate().operator).toBe('D');
    });
  });

  test('a decline that the budget caused is not kept: the same expression closes outside the span', () => {
    const ce = new ComputeEngine();
    const d = derivativeOfRadical(ce, 12);
    ce.withDerivativeBudget({ nodes: 1_000 }, () => {
      expect(closed(d.evaluate())).toBe(false);
      // The decline is not served from a memo either: it is computed again.
      expect(closed(d.evaluate())).toBe(false);
    });
    expect(closed(d.evaluate())).toBe(true);
    expect(nodes(d.evaluate())).toBe(1_921);
  });

  test('a closed form that the engine already has takes no node', () => {
    const ce = new ComputeEngine();
    const d = derivativeOfRadical(ce, 12);
    expect(closed(d.evaluate())).toBe(true);
    ce.withDerivativeBudget({ nodes: 0 }, () => {
      expect(closed(d.evaluate())).toBe(true);
      expect(ce.derivativeBudgetSpent).toBe(false);
      expect(ce.derivativeNodesLeft).toBe(0);
    });
  });

  test('the flag and the count are read inside the span only', () => {
    const ce = new ComputeEngine();
    expect(ce.derivativeBudgetSpent).toBe(false);
    expect(ce.derivativeNodesLeft).toBeUndefined();
    ce.withDerivativeBudget({ nodes: 10 }, () => {
      derivativeOfRadical(ce, 12).evaluate();
      expect(ce.derivativeBudgetSpent).toBe(true);
    });
    expect(ce.derivativeBudgetSpent).toBe(false);
    expect(ce.derivativeNodesLeft).toBeUndefined();
  });

  test('an inner span limits its own differentiations and counts against the outer one', () => {
    const ce = new ComputeEngine();
    ce.withDerivativeBudget({ nodes: 5_000 }, () => {
      ce.withDerivativeBudget({ nodes: 1_000 }, () => {
        expect(closed(derivativeOfRadical(ce, 12).evaluate())).toBe(false);
        expect(ce.derivativeBudgetSpent).toBe(true);
        expect(ce.derivativeNodesLeft).toBe(0);
      });
      // The outer budget is not spent. It paid for the search that the
      // inner budget stopped.
      expect(ce.derivativeBudgetSpent).toBe(false);
      const left = ce.derivativeNodesLeft!;
      expect(left).toBeLessThan(5_000 - 1_000);
      expect(left).toBeGreaterThan(1_921);
      expect(closed(derivativeOfRadical(ce, 12).evaluate())).toBe(true);
      expect(ce.derivativeNodesLeft).toBe(left - 1_921);
    });
  });

  test('an outer span with less left limits the differentiations of an inner span', () => {
    const ce = new ComputeEngine();
    ce.withDerivativeBudget({ nodes: 1_000 }, () => {
      ce.withDerivativeBudget({ nodes: 5_000 }, () => {
        expect(closed(derivativeOfRadical(ce, 12).evaluate())).toBe(false);
        // The budget of an enclosing span made it decline.
        expect(ce.derivativeBudgetSpent).toBe(true);
        expect(ce.derivativeNodesLeft).toBeGreaterThan(0);
      });
      expect(ce.derivativeBudgetSpent).toBe(true);
      expect(ce.derivativeNodesLeft).toBe(0);
    });
  });

  test('a span with no budget of its own keeps the budget of the enclosing span', () => {
    const ce = new ComputeEngine();
    ce.withDerivativeBudget({ nodes: 1_000 }, () => {
      ce.withTimeLimit(60_000, () => {
        expect(ce.derivativeNodesLeft).toBe(1_000);
        expect(closed(derivativeOfRadical(ce, 12).evaluate())).toBe(false);
        expect(ce.derivativeBudgetSpent).toBe(true);
      });
    });
  });

  test('the count does not depend on an earlier differentiation of a shared operand', () => {
    const took = (differentiateOperandFirst: boolean) => {
      const ce = new ComputeEngine();
      const x = ce.symbol('x');
      const f = ce.expr(radical(8));
      // `g` holds the instance `f`.
      const g = ce.function('Sqrt', [ce.function('Add', [x, f])]);
      if (differentiateOperandFirst) ce.function('D', [f, x]).evaluate();
      return ce.withDerivativeBudget({ nodes: 100_000 }, () => {
        ce.function('D', [g, x]).evaluate();
        return 100_000 - ce.derivativeNodesLeft!;
      });
    };
    expect(took(true)).toBe(took(false));
    expect(took(false)).toBe(847);
  });

  test('a second derivative takes from the budget at each step', () => {
    const ce = new ComputeEngine();
    ce.withDerivativeBudget({ nodes: 100_000 }, () => {
      const second = ce.expr(['D', ['D', radical(4), 'x'], 'x']).evaluate();
      expect(closed(second)).toBe(true);
      // More than the result: the first derivative was built too.
      expect(100_000 - ce.derivativeNodesLeft!).toBeGreaterThan(nodes(second));
    });
    const tight = new ComputeEngine();
    tight.withDerivativeBudget({ nodes: 150 }, () => {
      // The first derivative has 97 nodes and closes; the second does not.
      const second = tight.expr(['D', ['D', radical(4), 'x'], 'x']).evaluate();
      expect(JSON.stringify(second.json)).toContain('"D"');
      expect(tight.derivativeBudgetSpent).toBe(true);
    });
  });

  test('a budget above the limit of the engine does not raise it, and that decline is not the budget', () => {
    const ce = new ComputeEngine();
    const d = derivativeOfRadical(ce, 30);
    ce.withDerivativeBudget({ nodes: 1_000_000 }, () => {
      expect(closed(d.evaluate())).toBe(false);
      expect(ce.derivativeBudgetSpent).toBe(false);
      expect(ce.derivativeNodesLeft).toBeGreaterThan(900_000);
    });
  });

  test('a compilation in a span with a spent budget uses the numeric derivative', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const d = derivativeOfRadical(ce, 8);
    const numeric = ce.withDerivativeBudget({ nodes: 100 }, () => {
      const result = compile(d);
      expect(ce.derivativeBudgetSpent).toBe(true);
      return result;
    });
    const exact = compile(d);
    expect(numeric.success).toBe(true);
    expect(exact.success).toBe(true);
    expect(numeric.code).toMatch(/\bnd\(/);
    expect(exact.code).not.toMatch(/\bnd\(/);
    expect(numeric.run!({ x: 1.5 })).toBeCloseTo(
      exact.run!({ x: 1.5 }) as number,
      6
    );
  });

  test('the differentiations that an integral or a limit makes for itself have no budget', () => {
    const ce = new ComputeEngine();
    // A substitution `u = x²`, whose derivative the integrator computes.
    const integral = ce.expr([
      'Integrate',
      ['Multiply', 2, 'x', ['Cos', ['Square', 'x']]],
      'x',
    ]);
    // The rule of L'Hôpital differentiates both terms of the quotient.
    const limit = ce.expr([
      'Limit',
      ['Function', ['Divide', ['Subtract', ['Exp', 'x'], 1], 'x'], 'x'],
      0,
    ]);
    const inSpan = ce.withDerivativeBudget({ nodes: 0 }, () => {
      const values = [integral.evaluate(), limit.evaluate()];
      expect(ce.derivativeBudgetSpent).toBe(false);
      return values;
    });
    expect(inSpan[0].operator).not.toBe('Integrate');
    expect(inSpan[1].json).toBe(1);
    const fresh = new ComputeEngine();
    expect(inSpan[0].json).toEqual(fresh.expr(integral.json).evaluate().json);
  });

  test('every form of a request for a derivative has the budget', () => {
    const literal: MathJsonExpression = ['Function', radical(12), 'x'];
    const twoParameters: MathJsonExpression = [
      'Function',
      ['Multiply', 'y', radical(12)],
      'x',
      'y',
    ];
    const requests: MathJsonExpression[] = [
      ['Derivative', literal, 1],
      ['Apply', ['Derivative', literal, 1], 'y'],
      ['Apply', ['Derivative', twoParameters, 1, 0], 'a', 'b'],
      ['D', radical(8), 'x', 'x'],
    ];
    const unevaluated = (e: Expression) =>
      /"(D|Derivative)"/.test(JSON.stringify(e.json));
    for (const request of requests) {
      const ce = new ComputeEngine();
      ce.withDerivativeBudget({ nodes: 1_000 }, () => {
        expect(unevaluated(ce.expr(request).evaluate())).toBe(true);
        expect(ce.derivativeBudgetSpent).toBe(true);
      });
      expect(unevaluated(ce.expr(request).evaluate())).toBe(false);
    }
  });

  test('an asynchronous evaluation started in the span keeps its budget', async () => {
    const ce = new ComputeEngine();
    const d = derivativeOfRadical(ce, 12);
    let pending: Promise<Expression> | undefined;
    ce.withDerivativeBudget({ nodes: 1_000 }, () => {
      pending = d.evaluateAsync();
    });
    expect(closed(await pending!)).toBe(false);
    expect(closed(await d.evaluateAsync())).toBe(true);
  });

  test('the span ends when the callback throws', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.withDerivativeBudget({ nodes: 10 }, () => {
        throw new Error('stop');
      })
    ).toThrow('stop');
    expect(ce.derivativeNodesLeft).toBeUndefined();
    expect(closed(derivativeOfRadical(ce, 4).evaluate())).toBe(true);
  });

  test('`nodes` is a non-negative safe integer', () => {
    const ce = new ComputeEngine();
    for (const bad of [-1, 1.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1])
      expect(() => ce.withDerivativeBudget({ nodes: bad }, () => 0)).toThrow(
        /withDerivativeBudget: `nodes` must be a non-negative integer/
      );
    expect(ce.withDerivativeBudget({ nodes: 0 }, () => 7)).toBe(7);
  });
});
