import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3186: the list of unknowns of `solve` can be held by a variable or a
// parameter (`heldUnknownLists()`,
// `src/compute-engine/boxed-expression/solve-domain.ts`). The name was the
// unknown, and the answer `[]` said that the system has no solution.
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

const SYSTEM = '[x + y - 3, x - y - 1]';

describe('CE-3186 THE UNKNOWNS OF SOLVE IN A VARIABLE', () => {
  test('the witness: a variable', () => {
    expect(run(`let vs = [x, y]\nsolve(${SYSTEM}, vs)`)).toBe('[(2, 1)]');
    expect(run(`solve(${SYSTEM}, [x, y])`)).toBe('[(2, 1)]');
  });

  test('a parameter', () => {
    expect(run(`function g(vs) { solve(${SYSTEM}, vs) }\ng([x, y])`)).toBe(
      '[(2, 1)]'
    );
  });

  test('a parameter given a variable', () => {
    expect(
      run(`let ws = [x, y]\nfunction g(vs) { solve(${SYSTEM}, vs) }\ng(ws)`)
    ).toBe('[(2, 1)]');
  });

  test('a spread of a variable or a parameter', () => {
    expect(run(`let vs = [x, y]\nsolve(${SYSTEM}, [...vs])`)).toBe('[(2, 1)]');
    expect(run(`let vs = [x]\nsolve(${SYSTEM}, [...vs, y])`)).toBe('[(2, 1)]');
    expect(run(`function g(vs) { solve(${SYSTEM}, [...vs, y]) }\ng([x])`)).toBe(
      '[(2, 1)]'
    );
  });

  // A spread of a name with no value is not a list of unknowns: no answer.
  test('a spread of a name with no value', () => {
    expect(run(`solve(${SYSTEM}, [...vs])`)).toBe(
      'Solve([x + y - 3,x - y - 1], Spread("vs"))'
    );
  });

  test('a tuple', () => {
    expect(run(`let vs = (x, y)\nsolve(${SYSTEM}, vs)`)).toBe('[(2, 1)]');
  });

  test('a list of one unknown', () => {
    expect(run('let vs = [x]\nsolve(x^2 - 4, vs)')).toBe('[2,-2]');
  });

  test('the order of the list is the order of the tuples', () => {
    expect(run(`let vs = [y, x]\nsolve(${SYSTEM}, vs)`)).toBe('[(1, 2)]');
  });

  // Unchanged: a name whose value is not a list of symbols is the unknown.
  test('a variable that holds a symbol', () => {
    expect(run('let v = x\nsolve(x^2 - 4, v)')).toBe('Solve(x^2 - 4, v)');
  });
});

describe('CE-3186 A LIST OF UNKNOWNS ASSIGNED IN THE ENGINE', () => {
  const eqs = [
    'List',
    ['Equal', ['Add', ['Square', 'x'], 'y'], 3],
    ['Equal', ['Subtract', 'x', 'y'], 1],
  ];

  test('Solve and NSolve read the list', () => {
    const ce = new ComputeEngine();
    ce.assign('vs', ce.box(['List', 'x', 'y']));
    expect(ce.box(['Solve', eqs, 'vs']).evaluate().toString()).toBe(
      ce
        .box(['Solve', eqs, ['List', 'x', 'y']])
        .evaluate()
        .toString()
    );
    expect(ce.box(['NSolve', eqs, 'vs']).evaluate().toString()).toBe(
      ce
        .box(['NSolve', eqs, ['List', 'x', 'y']])
        .evaluate()
        .toString()
    );
  });

  test('a symbol boxed before the assignment', () => {
    const ce = new ComputeEngine();
    const vs = ce.symbol('vs');
    ce.assign('vs', ce.box(['List', 'x', 'y']));
    const system = ce.box(
      [
        'List',
        ['Equal', ['Add', 'x', 'y'], 3],
        ['Equal', ['Subtract', 'x', 'y'], 1],
      ],
      { canonical: false }
    );
    expect(ce.function('Solve', [system, vs]).evaluate().toString()).toBe(
      '[(2, 1)]'
    );
    // The same helper reads the variables of `JacobianMatrix` (CE-3106).
    expect(
      ce
        .function('JacobianMatrix', [
          ce.box(['List', ['Multiply', 'x', 'y']]),
          vs,
        ])
        .evaluate()
        .toString()
    ).toBe('[[y,x]]');
  });

  // The symbol reads the list that its `value` reads, not that of a name
  // that shadows it in a scope pushed later.
  test('a symbol boxed before the assignment, read in a shadowing scope', () => {
    const ce = new ComputeEngine();
    const vs = ce.symbol('vs');
    ce.assign('vs', ce.box(['List', 'x', 'y']));
    ce.pushScope();
    ce.declare('vs', 'list');
    ce.assign('vs', ce.box(['List', 'y', 'x']));
    const system = ce.box(
      [
        'List',
        ['Equal', ['Add', 'x', 'y'], 3],
        ['Equal', ['Subtract', 'x', 'y'], 1],
      ],
      { canonical: false }
    );
    expect(vs.value?.toString()).toBe('[x,y]');
    expect(ce.function('Solve', [system, vs]).evaluate().toString()).toBe(
      '[(2, 1)]'
    );
    ce.popScope();
  });

  test('a trailing domain gives an answer for each unknown of the list', () => {
    expect(run('let vs = [x]\nsolve(x^2 - 4, vs, Integers)')).toBe('[2,-2]');
    expect(run('let vs = [x]\nsolve(x^2 - 4, [...vs], Integers)')).toBe(
      '[2,-2]'
    );
    const ce = new ComputeEngine();
    ce.assign('vs', ce.box(['List', 'x']));
    expect(
      ce
        .box(['Solve', ['Equal', ['Square', 'x'], 4], 'vs', 'Integers'])
        .evaluate()
        .toString()
    ).toBe('[2,-2]');
  });

  test('a trailing domain applies to each unknown of the list', () => {
    const ce = new ComputeEngine();
    ce.assign('vs', ce.box(['List', 'x', 'y']));
    const linear = [
      'List',
      ['Equal', ['Add', 'x', 'y'], 3],
      ['Equal', ['Subtract', 'x', 'y'], 1],
    ];
    expect(
      ce.box(['Solve', linear, 'vs', 'Integers']).evaluate().toString()
    ).toBe(
      ce
        .box(['Solve', linear, ['List', 'x', 'y'], 'Integers'])
        .evaluate()
        .toString()
    );
  });
});
