import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

/**
 * The unknown of a solver can have the name of a constant (`i`, `e`, `Pi`). The
 * roots of `Solve` do not hold the unknown, so they have a value. The solution
 * of `DSolve` holds its variable, so it stays unevaluated when no expression of
 * the caller can hold it (`docs/SCOPING-MODEL.md`, "Binders").
 */

function evaluated(json: unknown): string {
  return new ComputeEngine()
    .box(json as any)
    .evaluate()
    .toString();
}

const run = (program: string): string =>
  executeEpsil(new ComputeEngine(), program).value.toString();

describe('an unknown with the name of a constant (CE-4303)', () => {
  test('the witness of CE-4303, as written', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['Solve', ['Equal', ['Power', 'i', 2], 4], 'i'])
        .evaluate()
        .toString()
    ).toBe('[2,-2]');
    expect(
      ce
        .box(['Solve', ['Equal', ['Multiply', 2, 'i'], 4], 'i'])
        .evaluate()
        .toString()
    ).toBe('[2]');
    const dsolve = ce.box([
      'DSolve',
      ['Equal', ['D', ['y', 'i'], 'i'], ['Multiply', 2, 'i']],
      'y',
      'i',
    ]);
    expect(dsolve.evaluate().isSame(dsolve)).toBe(true);
    expect(dsolve.N().isSame(dsolve)).toBe(true);
  });

  test('the asynchronous evaluation', async () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Solve', ['Equal', ['Power', 'i', 2], 4], 'i']);
    expect((await e.evaluateAsync()).toString()).toBe('[2,-2]');
  });

  // `x` is the control.
  describe.each(['x', 'i', 'e', 'Pi', 'ImaginaryUnit', 'ExponentialE'])(
    'the unknown %s',
    (v) => {
      const square = ['Power', v, 2];
      const equation = ['Equal', square, 4];

      test.each<[string, unknown[], string]>([
        ['an equation', [equation, v], '[2,-2]'],
        ['an expression', [['Subtract', square, 4], v], '[2,-2]'],
        ['complex roots', [['Equal', square, -4], v], '[2i,-2i]'],
        ['a coefficient', [['Equal', square, 'q'], v], '[sqrt(q),-sqrt(q)]'],
        ['an identity', [['Equal', v, v], v], '[ArbitraryConstant(1)]'],
        [
          'a system',
          [
            [
              'List',
              ['Equal', ['Add', v, 'y'], 3],
              ['Equal', ['Subtract', v, 'y'], 1],
            ],
            ['List', v, 'y'],
          ],
          '[(2, 1)]',
        ],
        ['a domain', [equation, ['Element', v, 'PositiveNumbers']], '[2]'],
        [
          'a domain with a condition',
          [equation, ['Element', v, 'RealNumbers', ['Greater', v, 0]]],
          '[2]',
        ],
        ['a domain after the unknown', [equation, v, 'PositiveNumbers'], '[2]'],
        [
          'a domain in the equations',
          [['List', equation, ['Element', v, ['Range', 1, 5]]]],
          '[2]',
        ],
        [
          'an index of the same name',
          [['Equal', ['Add', v, ['Sum', v, ['Limits', v, 1, 3]]], 10], v],
          '[4]',
        ],
      ])('%s', (_, operands, value) => {
        expect(evaluated(['Solve', ...operands])).toBe(value);
      });

      test('NSolve', () => {
        expect(evaluated(['NSolve', ['Equal', square, 9], v])).toBe('[3,-3]');
      });

      test('simplify() keeps the equation', () => {
        const e = new ComputeEngine().box(['Solve', equation, v] as any);
        expect(e.simplify().json).toEqual(e.json);
        expect(e.simplify().evaluate().toString()).toBe('[2,-2]');
        const bundled = new ComputeEngine().box([
          'Solve',
          ['List', equation, ['Element', v, ['Range', 1, 5]]],
        ] as any);
        expect(bundled.simplify().evaluate().toString()).toBe('[2]');
      });
    }
  );

  // A call that has no answer keeps the names of the scope where it was
  // written. `x` is the control.
  describe.each(['x', 'i', 'e'])('a local in a call that is held, %s', (v) => {
    test('a local of a function', () => {
      expect(
        run(`function f() { let k = 9; solve(${v}^2 < k, ${v}) }; f()`)
      ).toBe(`Solve(${v}^2 < 9, ${v})`);
    });

    test('a variable of a comprehension', () => {
      expect(run(`[solve(${v}^2 == k, ${v} in 1..5) for k in [1, 4]]`)).toBe(
        '[[1],[2]]'
      );
      expect(run(`[solve(${v}^2 < k, ${v}) for k in [1, 4]]`)).toBe(
        `[Solve(${v}^2 < 1, ${v}),Solve(${v}^2 < 4, ${v})]`
      );
    });

    test('a coefficient next to a domain in the equations', () => {
      const held = executeEpsil(
        new ComputeEngine(),
        `[solve([${v}^2 == k, ${v} in 1..5]) for k in [1, 4]]`
      ).value;
      expect(held.evaluate().toString()).toBe('[[1],[2]]');
    });
  });

  // With no spec, each name with a domain is an unknown. `a` is the control.
  test.each(['a', 'i', 'e', 'Pi'])('two domains in the equations, %s', (v) => {
    expect(run(`solve([${v} + y == 2, ${v} in 1..3, y in 1..3])`)).toBe(
      '[(1, 1)]'
    );
    expect(
      run(`solve([${v} + y == 3, ${v} - y == 1, ${v} in 1..5, y in 1..5])`)
    ).toBe('[(2, 1)]');
  });

  // `x` is the control.
  describe.each(['x', 'i', 'e', 'Pi'])('domains in the equations, %s', (v) => {
    test.each([
      [`solve([${v}^2 == 4, ${v} in 1..5, ${v} + 1 in Primes])`],
      [`solve([${v}^2 == 4, ${v} in 1..5, ${v} in 2..3])`],
      [`solve(${v}^2 == 4 && ${v} in 1..5 && ${v} < 3)`],
    ])('%s', (program) => {
      expect(run(program)).toBe('[2]');
    });

    // Each name with a domain is an unknown, also when it has a value.
    test('a parameter with a domain in the equations', () => {
      expect(
        run(
          `function f(k) { solve([${v}^2 == k, ${v} in 1..5, k in 1..10]) }; f(4)`
        )
      ).toBe('[(1, 1),(2, 4),(3, 9)]');
    });

    test('a set of equations', () => {
      const equations = [
        'Set',
        ['Equal', ['Power', v, 2], 4],
        ['Element', v, ['Range', 1, 5]],
      ];
      expect(evaluated(['Solve', equations])).toBe('[2]');
      expect(evaluated(['Solve', equations, v])).toBe('[2]');
    });
  });

  describe.each(['i', 'e', 'Pi'])('the unknown %s', (v) => {
    test('with no answer, it stays unevaluated as written', () => {
      const ce = new ComputeEngine();
      const e = ce.box([
        'Solve',
        ['Equal', ['Add', ['Power', v, 5], ['Sin', v]], 'q'],
        v,
      ] as any);
      expect(e.evaluate().json).toEqual(e.json);
    });

    test('a derivative in the equation, in the unknown', () => {
      const equation = ['Equal', ['D', ['Power', v, 3], v], 12];
      expect(evaluated(['Solve', equation, v])).toBe('[2,-2]');
      expect(
        evaluated(['Solve', equation, ['Element', v, ['Range', 1, 5]]])
      ).toBe('[2]');
    });

    test('an equation with a `Parse`', () => {
      const equation = ['Equal', ['Power', v, 2], ['Parse', "'4'"]];
      expect(evaluated(['Solve', equation, v])).toBe('[2,-2]');
    });

    test('an answer in the other unknown', () => {
      const equation = ['Equal', ['Add', v, 'y'], 3];
      const e = new ComputeEngine().box([
        'Solve',
        ['List', equation],
        ['List', 'y', v],
      ] as any);
      // Limitation: the name in `(3 - i, i)` is the unknown, and reads as the constant.
      expect(e.evaluate().op1.op2.json).toEqual(
        new ComputeEngine().box(v).json
      );
      expect(evaluated(['Solve', ['List', equation], ['List', v, 'y']])).toBe(
        '[(3 - y, y)]'
      );
    });

    test('an unknown function of that name stays unevaluated', () => {
      const e = new ComputeEngine().box([
        'DSolve',
        ['Equal', ['D', [v, 't'], 't'], [v, 't']],
        v,
        't',
      ] as any);
      expect(e.evaluate().isSame(e)).toBe(true);
      const r = new ComputeEngine().box([
        'RSolve',
        ['Equal', [v, ['Add', 'n', 1]], ['Multiply', 2, [v, 'n']]],
        v,
        'n',
      ] as any);
      expect(r.evaluate().isSame(r)).toBe(true);
    });
  });

  test('the constant and the unknown of the same name stay apart', () => {
    expect(
      evaluated([
        'Solve',
        ['Equal', ['Multiply', 'ImaginaryUnit', 'i'], 4],
        'i',
      ])
    ).toBe('[-4i]');
    expect(evaluated(['Solve', ['Equal', ['Ln', 'e'], 1], 'e'])).toBe('[e]');
    expect(evaluated(['Solve', ['Equal', ['Sin', 'Pi'], 0], 'Pi'])).toBe(
      '[pi * ArbitraryInteger(1)]'
    );
    // The `i` of the body of a function is the constant.
    expect(run('function g(a) { a * i }; solve(g(i) == 4, i)')).toBe('[-4i]');
  });

  // Limitation: the `Pi` of the body of `g` is the constant, and is read as the unknown.
  test('a called function that reads the constant `Pi`', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(['Function', ['Multiply', 'a', 'Pi'], 'a']));
    const e = ce.box(['Solve', ['Equal', ['g', 'Pi'], 4], 'Pi']);
    const roots = e.evaluate();
    expect(roots.toString()).toBe('[2,-2]');
  });

  test('in a program', () => {
    expect(run('function f(k) { solve(i^2 == k, i) }; f(9)')).toBe('[3,-3]');
    expect(run('[solve(i == k, i)[1] for k in 1..3]')).toBe('[1,2,3]');
    expect(run('function f(i) { solve(i^2 == 4, i) }; f(3)')).toBe('[2,-2]');
    expect(run('function f(i) { solve(i^2 == 4, i in 1..5) }; f(3)')).toBe(
      '[2]'
    );
    // A `const` of the program is solved for as a variable is.
    expect(run('const c = 5; solve(c^2 == 4, c)')).toBe('[2,-2]');
  });

  test('DSolve in a scope that binds the variable has a value', () => {
    expect(run('function f(i) { dSolve(D(y(i), i) == 2i, y, i) }; f(3)')).toBe(
      '[y(3) == 9 + ArbitraryConstant(1)]'
    );
    // `Pi` stays a symbol, so the solution can hold it.
    expect(
      evaluated([
        'DSolve',
        ['Equal', ['D', ['y', 'Pi'], 'Pi'], ['Multiply', 2, 'Pi']],
        'y',
        'Pi',
      ])
    ).toBe('[y(pi) == ArbitraryConstant(1) + pi^2]');
  });

  test('a solve declares nothing, and its roots read the caller', () => {
    const ce = new ComputeEngine();
    const roots = ce
      .box(['Solve', ['Equal', ['Multiply', 'k', 'i'], 4], 'i'])
      .evaluate();
    ce.assign('k', 2);
    expect(roots.evaluate().toString()).toBe('[2]');
    expect(ce.lookupDefinition('i_tmp1')).toBeUndefined();
  });
});
