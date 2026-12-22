import { ComputeEngine } from '../../src/compute-engine.js';
import { prepareMachineSolver } from '../../src/epsil/machine-solver.js';
import { UnsupportedProgram } from '../../src/epsil/machine-patterns.js';

describe('Prepared scalar solver kernels', () => {
  test('the same kernels reuse fresh captures without boxing', () => {
    const ce = new ComputeEngine({ precision: 'machine' });
    const solve = prepareMachineSolver(
      ce,
      [
        ['Subtract', ['Add', 'u', 'v'], 'total'],
        ['Subtract', ['Subtract', 'u', 'v'], 'gap'],
      ],
      ['u', 'v'],
      [],
      'FindRoot',
      ['total', 'gap']
    );
    const box = jest.spyOn(ce, 'box').mockImplementation(() => {
      throw Error('Unexpected boxing during solve');
    });
    try {
      const first = solve([0, 0], undefined, [7, 3]);
      expect(first.parameters.u).toBeCloseTo(5, 8);
      expect(first.parameters.v).toBeCloseTo(2, 8);
      const second = solve([0, 0], undefined, [8, 4]);
      expect(second.parameters.u).toBeCloseTo(6, 8);
      expect(first.parameters.u).toBeCloseTo(5, 8);
      expect(box).not.toHaveBeenCalled();
    } finally {
      box.mockRestore();
    }
  });

  test('exponential fit and a bad row on replay', () => {
    const fit = prepareMachineSolver(
      new ComputeEngine({ precision: 'machine' }),
      [['Multiply', 'a', ['Exp', ['Negate', ['Multiply', 'b', 'x']]]]],
      ['a', 'b'],
      ['x'],
      'FindFit'
    );
    const rows = [
      [0, 4],
      [1, 2],
      [2, 1],
      [3, 0.5],
    ];
    const result = fit([1, 1], rows);
    expect(result.converged).toBe(true);
    expect(result.parameters.a).toBeCloseTo(4, 8);
    expect(result.parameters.b).toBeCloseTo(Math.LN2, 8);
    expect(() => fit([1, 1], [[1]])).toThrow(TypeError);
    expect(fit([1, 1], rows)).toEqual(result);
  });

  test('unsupported, open and ambiguous models decline in preparation', () => {
    const ce = new ComputeEngine({ precision: 'machine' });
    for (const model of [['Random'], ['Add', 'x', 'y']] as const)
      expect(() =>
        prepareMachineSolver(ce, [model], ['x'], [], 'FindRoot')
      ).toThrow(UnsupportedProgram);
    expect(() =>
      prepareMachineSolver(ce, ['x'], ['x'], ['x'], 'FindFit')
    ).toThrow(UnsupportedProgram);
  });
});
