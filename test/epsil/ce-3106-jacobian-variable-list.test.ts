import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// CE-3106: explicit lists determine column order in a gradient or matrix.
function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

describe('CE-3106 A LIST OF VARIABLES IN A VARIABLE', () => {
  test('a bare name is a single variable even when it holds a list', () => {
    expect(run('let vs = [u, v]; jacobianMatrix([u^2 * v], vs)')).toBe('[[0]]');
    expect(run('let v = y; jacobianMatrix(x*y, [Evaluate(v), x])')).toBe('[x,y]');
    expect(run('let vs = [x]; jacobianMatrix(x*y, [...vs, y])')).toBe('[y,x]');
  });

  test('an expression supplying variables runs once for the entire matrix', () => {
    const setup = 'let n = 0; function choose() scope { n = n+1; [y,x] }; ';
    expect(run(setup + 'let r = jacobianMatrix([x,y], Evaluate(choose())); (n,r)'))
      .toBe('(1, [[0,1],[1,0]])');
  });

  test('a parsed request reads the caller at evaluation', async () => {
    const ce = new ComputeEngine();
    const expr = ce.parse('\\operatorname{JacobianMatrix}(x^2,\\operatorname{Evaluate}(v))');
    ce.assign('v', 'x');
    expect((await expr.evaluateAsync()).toString()).toBe('[2x]');
  });

  test('the witness: a variable', () => {
    expect(run('let vs = [u, v]\njacobianMatrix([u^2 * v], Evaluate(vs))')).toBe(
      run('jacobianMatrix([u^2 * v], [u, v])')
    );
    expect(run('let vs = [u, v]\njacobianMatrix([u^2 * v], Evaluate(vs))')).toBe(
      '[[2u * v,u^2]]'
    );
  });

  test('a parameter', () => {
    expect(
      run(
        'function g(e, vs) { jacobianMatrix([e], Evaluate(vs)) }\n' +
          'g(u^2 * v, [u, v])'
      )
    ).toBe('[[2u * v,u^2]]');
    expect(
      run(
        'function g(e, vs) { jacobianMatrix([Evaluate(e)], Evaluate(vs)) }\n' +
          'g(u^2 * v, [u, v])'
      )
    ).toBe('[[2u * v,u^2]]');
  });

  test('a parameter given a variable', () => {
    expect(
      run(
        'let ws = [u, v]\n' +
          'function g(e, vs) { jacobianMatrix([Evaluate(e)], Evaluate(vs)) }\n' +
          'g(u^2 * v, ws)'
      )
    ).toBe('[[2u * v,u^2]]');
  });

  test('the gradient case', () => {
    expect(run('let vs = [u, v]\njacobianMatrix(u^2 * v, Evaluate(vs))')).toBe(
      '[2u * v,u^2]'
    );
  });

  // Unchanged: a symbol with no value is a variable.
  test('a variable with no value', () => {
    expect(run('jacobianMatrix([u^2 * v], u)')).toBe('[[2u * v]]');
  });
});
