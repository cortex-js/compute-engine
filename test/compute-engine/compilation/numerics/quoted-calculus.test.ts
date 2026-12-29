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

test('folding a limit cannot invoke an effectful named function', () => {
  const ce = new ComputeEngine();
  let calls = 0;
  ce.declare('Tick', {
    signature: '(number) -> number',
    effects: ['random'],
    evaluate: ([x]) => {
      calls++;
      return x;
    },
  });
  const limit = ce.box(['Limit', 'Tick', 0]);
  expect(() => compile(limit, { fallback: false })).toThrow(/limit/);
  expect(calls).toBe(0);
});

const heads = ['D', 'Integrate', 'Limit', 'Series'];
describe.each(heads)('%s formula compilation', (head) => {
  const args =
    head === 'Integrate'
      ? [['Limits', 'x', 0, 1]]
      : head === 'Limit'
        ? ['x', 2]
        : ['x'];

  test('lowering never runs an escape, even within a larger expression', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    let calls = 0;
    ce.declare('Tick', {
      signature: '() -> number',
      evaluate: () => ce.number(++calls),
    });
    const body = ['Multiply', ['Evaluate', ['Tick']], ['Power', 'x', 2]];
    const formula = ce.box([head, body, ...args]);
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
    const formula = ce.box([head, ['Multiply', ['Random'], 'x'], ...args]);
    // The formula is evaluated, so the draw is an effect of the operator.
    expect(formula.isPure).toBe(false);
    expect(() => compile(formula, { fallback: false })).toThrow(
      /a derivative with no closed form|an integrand with an effect|a symbolic formula with an effect/
    );
  });

  if (head === 'Series') {
    test('a series has no numeric kernel', () => {
      const ce = new ComputeEngine();
      const series = ce.box(['Series', ['Power', 'x', 2], 'x']);
      expect(() => compile(series, { fallback: false })).toThrow(/Series/);
    });
    return;
  }
  test('a literal polynomial still compiles without fallback', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('a', 'real');
    const coefficient = head === 'Limit' ? 2 : 'a';
    const body = ['Multiply', coefficient, ['Power', 'x', 2]];
    const formula = ce.box([head, body, ...args]);
    const compiled = compile(formula, { fallback: false });
    expect(compiled.success).toBe(true);
    const expected = head === 'D' ? 12 : head === 'Limit' ? 8 : 2 / 3;
    expect(compiled.run!({ a: 2, x: 3 })).toBeCloseTo(expected);
  });
});
