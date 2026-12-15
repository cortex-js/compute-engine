import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3106: the list of variables of `jacobianMatrix` can be held by a
// variable or a parameter (`heldVariableList()`,
// `src/compute-engine/library/calculus.ts`). A symbol whose value is not a
// list of symbols is still a variable.
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3106 A LIST OF VARIABLES IN A VARIABLE', () => {
  test('the witness: a variable', () => {
    expect(run('let vs = [u, v]\njacobianMatrix([u^2 * v], vs)')).toBe(
      run('jacobianMatrix([u^2 * v], [u, v])')
    );
    expect(run('let vs = [u, v]\njacobianMatrix([u^2 * v], vs)')).toBe(
      '[[2u * v,u^2]]'
    );
  });

  test('a parameter', () => {
    expect(
      run(
        'function g(e, vs) { jacobianMatrix([e], vs) }\n' + 'g(u^2 * v, [u, v])'
      )
    ).toBe('[[2u * v,u^2]]');
  });

  test('a parameter given a variable', () => {
    expect(
      run(
        'let ws = [u, v]\n' +
          'function g(e, vs) { jacobianMatrix([e], vs) }\n' +
          'g(u^2 * v, ws)'
      )
    ).toBe('[[2u * v,u^2]]');
  });

  test('the gradient case', () => {
    expect(run('let vs = [u, v]\njacobianMatrix(u^2 * v, vs)')).toBe(
      '[2u * v,u^2]'
    );
  });

  // Unchanged: a symbol with no value is a variable.
  test('a variable with no value', () => {
    expect(run('jacobianMatrix([u^2 * v], u)')).toBe('[[2u * v]]');
  });
});
