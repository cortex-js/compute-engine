import { ComputeEngine } from '../../../../src/compute-engine.js';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression.js';

test('the order of a derivative is read only by the interpreter', () => {
  const ce = new ComputeEngine();
  ce.declare('x', 'real');
  let calls = 0;
  ce.declare('OrderValue', {
    signature: '() -> number',
    evaluate: () => ce.number(++calls),
  });
  for (const kind of ['List', 'Set']) {
    const order = [kind, 'x', ['OrderValue']];
    const formula = ce.box(['D', ['Power', 'x', 3], order]);
    expect(() => compile(formula, { fallback: false })).toThrow(
      /symbolic formula with a construction request/
    );
  }
  expect(calls).toBe(0);
});

describe.each(['D', 'Integrate'])('%s formula compilation', (head) => {
  const variable = head === 'D' ? 'x' : ['Limits', 'x', 0, 1];

  test('lowering never runs an escape, even within a larger expression', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    let calls = 0;
    ce.declare('Tick', {
      signature: '() -> number',
      evaluate: () => ce.number(++calls),
    });
    const body = ['Multiply', ['Evaluate', ['Tick']], ['Power', 'x', 2]];
    const formula = ce.box([head, body, variable]);
    const sum = ce.box(['Add', 1, formula]);
    for (const to of ['javascript', 'glsl', 'interval-js'] as const) {
      expect(() => compile(sum, { to, fallback: false })).toThrow(
        /symbolic formula with a construction request/
      );
      expect(calls).toBe(0);
    }
    formula.evaluate();
    expect(calls).toBe(1);
  });

  test('a numeric kernel cannot turn a literal call into a draw', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    const formula = ce.box([head, ['Multiply', ['Random'], 'x'], variable]);
    expect(formula.isPure).toBe(true);
    expect(() => compile(formula, { fallback: false })).toThrow(
      /a derivative with no closed form|an integrand with an effect/
    );
  });

  test('a literal polynomial still compiles without fallback', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('a', 'real');
    const formula = ce.box([head, ['Multiply', 'a', ['Power', 'x', 2]], variable]);
    const compiled = compile(formula, { fallback: false });
    expect(compiled.success).toBe(true);
    expect(compiled.run!({ a: 2, x: 3 })).toBeCloseTo(head === 'D' ? 12 : 2 / 3);
  });
});
