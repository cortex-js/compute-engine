import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { errorFunctionListCases } from '../../fixtures/special-functions';

test('compiled Zeta evaluates a real input (CO-P1-5)', () => {
  const ce = new ComputeEngine();
  ce.declare('s', 'real');
  const result = compile(ce.box(['Zeta', 's']), { fallback: false });
  expect(result.success).toBe(true);
  expect(result.run!({ s: 3 })).toBeCloseTo(1.2020569031595942, 14);
});

test.each(errorFunctionListCases.slice(0, 2))(
  'compiled %s broadcasts over a list',
  (head, first, second) => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<real>');
    const result = compile(ce.box([head, 'L']), { fallback: false });
    expect(result.success).toBe(true);
    const values = result.run!({ L: [0.5, 0.25] }) as number[];
    expect(values).toHaveLength(2);
    expect(values[0]).toBeCloseTo(first, 12);
    expect(values[1]).toBeCloseTo(second, 12);
  }
);
