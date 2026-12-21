import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// CE-3186: only an explicit request or spread reads stored unknowns.
function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

const SYSTEM = '[x + y - 3, x - y - 1]';

describe('CE-3186 THE UNKNOWNS OF SOLVE IN A VARIABLE', () => {
  test('a bare name is literal even when it holds a list', () => {
    expect(run(`let vs = [x, y]\nsolve(${SYSTEM}, vs)`)).toBe('[]');
    expect(run('let v = x; solve(x^2 - 4, Evaluate(v))')).toBe('[2,-2]');
    expect(run(`let v = x; solve(${SYSTEM}, [y, Evaluate(v)])`)).toBe('[(1, 2)]');
    expect(run(`solve(${SYSTEM}, ReleaseHold(Hold([y,x])))`)).toBe('[(1, 2)]');
  });

  test('a computed variable keeps its own domain', () => {
    expect(run('let v = x; solve(x^2 - 4, Element(Evaluate(v), 1..5))')).toBe('[2]');
  });

  test('a computed list runs once and preserves its order', () => {
    const setup = 'let n = 0; function choose() scope { n = n+1; [y,x] }; ';
    expect(run(setup + `let r = solve(${SYSTEM}, Evaluate(choose())); (n,r)`))
      .toBe('(1, [(1, 2)])');
    expect(run(setup + `let r = solve(${SYSTEM}, Evaluate(choose())) if false else 0; n`))
      .toBe('0');
  });

  test('the witness: a variable', () => {
    expect(run(`let vs = [x, y]\nsolve(${SYSTEM}, Evaluate(vs))`)).toBe('[(2, 1)]');
    expect(run(`solve(${SYSTEM}, [x, y])`)).toBe('[(2, 1)]');
  });

  test('a parameter', () => {
    expect(run(`function g(vs) { solve(${SYSTEM}, Evaluate(vs)) }\ng([x, y])`)).toBe(
      '[(2, 1)]'
    );
  });

  test('a parameter given a variable', () => {
    expect(
      run(`let ws = [x, y]\nfunction g(vs) { solve(${SYSTEM}, Evaluate(vs)) }\ng(ws)`)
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
    expect(run(`solve(${SYSTEM}, [...vs])`)).toEqual(
      expect.stringContaining('incompatible-type')
    );
  });

  test('a tuple', () => {
    expect(run(`let vs = (x, y)\nsolve(${SYSTEM}, Evaluate(vs))`)).toBe('[(2, 1)]');
  });

  test('a list of one unknown', () => {
    expect(run('let vs = [x]\nsolve(x^2 - 4, Evaluate(vs))')).toBe('[2,-2]');
  });

  test('the order of the list is the order of the tuples', () => {
    expect(run(`let vs = [y, x]\nsolve(${SYSTEM}, Evaluate(vs))`)).toBe('[(1, 2)]');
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

  test('a parsed request can read a later assignment', async () => {
    const ce = new ComputeEngine();
    const expr = ce.parse('\\operatorname{Solve}(x^2=4,\\operatorname{Evaluate}(v))');
    ce.assign('v', 'x');
    expect((await expr.evaluateAsync()).toString()).toBe('[2,-2]');
  });

  test('an invalid computed list cannot silently select a different variable', () => {
    const ce = new ComputeEngine();
    ce.assign('vs', ce.box(['List', 'x', 3]));
    for (const op of ['Solve', 'NSolve', 'JacobianMatrix']) {
      const expr = ce.box([op, eqs, ['Evaluate', 'vs']]);
      expect(expr.evaluate().operator).toBe('Error');
    }
  });

  test('Solve and NSolve read the list', () => {
    const ce = new ComputeEngine();
    ce.assign('vs', ce.box(['List', 'x', 'y']));
    expect(ce.box(['Solve', eqs, ['Evaluate', 'vs']]).evaluate().toString()).toBe(
      ce
        .box(['Solve', eqs, ['List', 'x', 'y']])
        .evaluate()
        .toString()
    );
    expect(ce.box(['NSolve', eqs, ['Evaluate', 'vs']]).evaluate().toString()).toBe(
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
    expect(ce.function('Solve', [system, ce.function('Evaluate', [vs])]).evaluate().toString()).toBe(
      '[(2, 1)]'
    );
    // The same helper reads the variables of `JacobianMatrix` (CE-3106).
    expect(
      ce
        .function('JacobianMatrix', [
          ce.box(['List', ['Multiply', 'x', 'y']]),
          ce.function('Evaluate', [vs]),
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
    expect(ce.function('Solve', [system, ce.function('Evaluate', [vs])]).evaluate().toString()).toBe(
      '[(2, 1)]'
    );
    ce.popScope();
  });

  test('a trailing domain gives an answer for each unknown of the list', () => {
    expect(run('let vs = [x]\nsolve(x^2 - 4, Evaluate(vs), Integers)')).toBe('[2,-2]');
    expect(run('let vs = [x]\nsolve(x^2 - 4, [...vs], Integers)')).toBe(
      '[2,-2]'
    );
    const ce = new ComputeEngine();
    ce.assign('vs', ce.box(['List', 'x']));
    expect(
      ce
        .box(['Solve', ['Equal', ['Square', 'x'], 4], ['Evaluate', 'vs'], 'Integers'])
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
      ce.box(['Solve', linear, ['Evaluate', 'vs'], 'Integers']).evaluate().toString()
    ).toBe(
      ce
        .box(['Solve', linear, ['List', 'x', 'y'], 'Integers'])
        .evaluate()
        .toString()
    );
  });
});
