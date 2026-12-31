import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';
import type { MathJsonExpression } from '../../../src/math-json/types.js';

// A request can supply a formula to a named variable or a function to
// a callback slot (docs/SCOPING-MODEL.md, "Operators that expect a function").

function printed(source: string): string[] {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  executeEpsil(ce, source);
  return lines;
}

describe('CE-3806: a request in the operand of a numerical operator', () => {
  test.each(['NLimit', 'ND', 'NIntegrate'])(
    'CE-3851: %s runs a request before folding',
    (head) => {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('tick', {
        signature: '() -> number',
        pure: false,
        evaluate: () => {
          calls++;
          return ce.One;
        },
      });
      const body: MathJsonExpression = [
        'Multiply',
        0,
        'x',
        ['Evaluate', ['tick']],
      ];
      const expr = ce.box([
        head,
        body,
        ...(head === 'NIntegrate' ? [['Limits', 'x', 0, 1]] : ['x', 0]),
      ]);
      expect(calls).toBe(0);
      expect(expr.evaluate().re).toBe(0);
      expect(calls).toBe(1);
    }
  );

  test('the witness', () => {
    const [bare, evaluated, product, infinite] = printed(`let F = exp(-t)
print(nIntegrate(F, (t, 0, 1)))
print(nIntegrate(evaluate(F), (t, 0, 1)))
print(nIntegrate(evaluate(F * t), (t, 0, 1)))
print(nIntegrate(evaluate(F), (t, 0, Infinity)))`).map(Number);
    expect(bare).toBeCloseTo(1 - Math.exp(-1), 12);
    expect(evaluated).toBeCloseTo(1 - Math.exp(-1), 12);
    expect(product).toBeCloseTo(1 - 2 * Math.exp(-1), 12);
    expect(infinite).toBeCloseTo(1, 12);
  });

  test('NLimit, ND, a product with a request and a parameter', () => {
    const values = printed(`let F = exp(-t)
print(nLimit(evaluate(F), t, 0))
print(nd(evaluate(F), t, 0))
print(nIntegrate(2 * evaluate(F), (t, 0, 1)))
function g(p) { nIntegrate(evaluate(p), (x, 0, 1)) }
print(g(x^2))`).map(Number);
    expect(values[0]).toBeCloseTo(1, 12);
    expect(values[1]).toBeCloseTo(-1, 8);
    expect(values[2]).toBeCloseTo(2 * (1 - Math.exp(-1)), 12);
    expect(values[3]).toBeCloseTo(1 / 3, 12);
  });

  test('boxed before the assignment', () => {
    const ce = new ComputeEngine();
    const box = (json: unknown) => ce.box(json as MathJsonExpression);
    const integral = box(['NIntegrate', ['Evaluate', 'F'], ['Limits', 't', 0, 1]]);
    const limit = box(['NLimit', ['Evaluate', 'F'], 't', 0]);
    const derivative = box(['ND', ['Evaluate', 'F'], 't', 0]);
    const held = box(['NIntegrate', ['ReleaseHold', 'H'], ['Limits', 'u', 0, 1]]);
    ce.assign('F', box(['Exp', ['Negate', 't']]));
    ce.assign('H', box(['Hold', ['Power', 'u', 2]]));
    expect(integral.evaluate().re).toBeCloseTo(1 - Math.exp(-1), 12);
    expect(limit.evaluate().re).toBeCloseTo(1, 12);
    expect(derivative.evaluate().re).toBeCloseTo(-1, 8);
    expect(held.evaluate().re).toBeCloseTo(1 / 3, 12);
  });

  test('a request whose value is a name: the name of a function', () => {
    const ce = new ComputeEngine();
    const value = (json: unknown) =>
      ce.box(json as MathJsonExpression).evaluate().re;
    // A constant is not a function.
    expect(value(['NIntegrate', ['Evaluate', 'Pi'], 0, 1])).toBeNaN();
    expect(value(['NIntegrate', ['Evaluate', 'Sin'], 0, 1])).toBeCloseTo(
      1 - Math.cos(1),
      12
    );
  });

  test('ND of a request whose value is a list: a list, which its type admits', () => {
    const ce = new ComputeEngine();
    ce.assign('V', ce.box(['List', ['Sin', 't'], ['Cos', 't']]));
    ce.assign('F', ce.box(['Exp', ['Negate', 't']]));
    for (const operand of [
      ['Evaluate', 'V'],
      ['Multiply', 2, ['Evaluate', 'V']],
      ['List', ['Evaluate', 'F'], 't'],
      ['Tuple', ['Evaluate', 'F'], 't'],
    ] satisfies MathJsonExpression[]) {
      const nd = ce.box(['ND', operand, 't', 0]);
      expect(nd.type.matches('list<number> | number | tuple')).toBe(true);
      const value = nd.evaluate();
      expect(['List', 'Tuple']).toContain(value.operator);
      expect(value.type.matches(nd.type)).toBe(true);
    }
  });

  test('ND of a request whose value is a function literal', () => {
    const ce = new ComputeEngine();
    ce.assign('H', ce.box(['Hold', ['Function', ['Power', 't', 2], 't']]));
    expect(ce.box(['ND', ['ReleaseHold', 'H'], 2]).evaluate().re).toBeCloseTo(
      4,
      8
    );
  });

  test('a call that stays unevaluated does not run its request again', () => {
    const ce = new ComputeEngine();
    let count = 0;
    ce.declare('mk', {
      signature: '() -> function',
      pure: false,
      evaluate: () => {
        count += 1;
        return ce.box(['Function', ['Exp', ['Negate', 't']], 't']);
      },
    });
    const residual = ce.box(['NLimit', ['Evaluate', ['mk']], 'a']).evaluate();
    expect(count).toBe(1);
    ce.assign('a', 0);
    expect(residual.evaluate().re).toBeCloseTo(1, 12);
    expect(count).toBe(1);
  });

  test('NIntegrate with a symbolic bound does not run its request again', () => {
    const ce = new ComputeEngine();
    let count = 0;
    ce.declare('mk', {
      signature: '() -> function',
      pure: false,
      evaluate: () => {
        count += 1;
        return ce.box(['Function', ['Exp', ['Negate', 't']], 't']);
      },
    });
    const residual = ce
      .box(['NIntegrate', ['Evaluate', ['mk']], 0, 'b'])
      .evaluate();
    expect(residual.operator).toBe('NIntegrate');
    ce.assign('b', 1);
    expect(residual.evaluate().re).toBeCloseTo(1 - Math.exp(-1), 12);
    expect(count).toBe(1);
  });
});
