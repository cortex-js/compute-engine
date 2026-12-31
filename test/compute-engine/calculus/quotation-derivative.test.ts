import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';

describe.each(['sync', 'async'])('Derivative formulas (%s)', (mode) => {
  const evaluate = (expr: Expression) =>
    mode === 'async' ? expr.evaluateAsync() : expr.evaluate();

  async function run(source: string) {
    const ce = new ComputeEngine();
    const result =
      mode === 'async'
        ? await executeEpsilAsync(ce, source)
        : executeEpsil(ce, source);
    expect(result.diagnostics).toEqual([]);
    return result.value?.json;
  }

  test('the variable hides its value, and a coefficient has its value', async () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    ce.assign('a', 3);
    const d = async (body: Expression) =>
      (await evaluate(ce.box(['D', body, 'x']))).json;
    expect(await d(ce.symbol('x'))).toBe(1);
    expect(await d(ce.box(['Evaluate', 'x']))).toBe(1);
    // `6x`, at the value of `x`.
    expect(await d(ce.box(['Multiply', 'a', ['Power', 'x', 2]]))).toBe(30);
    expect(
      await d(ce.box(['Multiply', ['Evaluate', 'a'], ['Power', 'x', 2]]))
    ).toBe(30);
    const invalid = ce.box(['D', 'x', ['Evaluate', 'x']]);
    expect((await evaluate(invalid)).operator).toBe('Error');
    const name = ce.box(['D', 'x', ['ReleaseHold', ['Hold', 'x']]]);
    expect((await evaluate(name)).json).toBe(1);
  });

  test('stored formulas, constants and parameters', async () => {
    expect(
      await run(`
      let p = x^2
      (D(p,x), D(2*p,x), D(evaluate(p),x), D(2*evaluate(p),x))
    `)
    ).toEqual([
      'Tuple',
      ['Multiply', 2, 'x'],
      ['Multiply', 4, 'x'],
      ['Multiply', 2, 'x'],
      ['Multiply', 4, 'x'],
    ]);
    expect(await run('let n = 2\nD(x^3, [x, n])')).toEqual([
      'Multiply',
      6,
      'x',
    ]);
    expect(await run('const a = 3\nD(a*x,x)')).toBe(3);
    expect(await run('function f(v) { D(v,x) }\nf(x^2)')).toEqual([
      'Multiply',
      2,
      'x',
    ]);
    expect(await run('function f(v) { D(2*v,x) }\nf(x^2)')).toEqual([
      'Multiply',
      4,
      'x',
    ]);
    expect(await run('function f(v) { D(evaluate(v),x) }\nf(x^2)')).toEqual([
      'Multiply',
      2,
      'x',
    ]);
  });

  test('a stored list gives a derivative of the same shape', async () => {
    const ce = new ComputeEngine();
    ce.assign('q', ce.box(['List', 'x', ['Square', 'x']]));
    const d = ce.box(['D', 'q', 'x']);
    expect(d.type.matches('list')).toBe(true);
    expect((await evaluate(d)).json).toEqual(['List', 1, ['Multiply', 2, 'x']]);
  });

  test('a sum with 0 reads the stored formula', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.box(['Square', 'x']));
    expect((await evaluate(ce.box(['D', ['Add', 'a', 0], 'x']))).json).toEqual([
      'Multiply',
      2,
      'x',
    ]);
  });

  test('one literal follows successive argument shapes (CE-3850)', async () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    const f = ce.box(['Function', ['D', 'p', 'u'], 'p']);
    const at = async (x: Expression) =>
      (await evaluate(ce.box(['Apply', f, x]))).json;
    expect(await at(ce.number(2))).toBe(0);
    expect(await at(ce.box(['Tuple', 'u', ['Square', 'u']]))).toEqual([
      'Tuple',
      1,
      ['Multiply', 2, 'u'],
    ]);
    expect(await at(ce.box(['Tuple', 1, 2, 3]))).toEqual(['Tuple', 0, 0, 0]);
    expect(await at(ce.number(3))).toBe(0);

    const point = 'broadcastable<tuple<number, number, number>>';
    for (const body of ['p', ['Multiply', 2, 'p'], ['Negate', 'p']]) {
      const name = typeof body === 'string' ? 'bare' : body[0] + 'Point';
      ce.declare(name, `(${point}) -> ${point}`);
      ce.assign(name, ce.box(['Function', ['D', body, 'u'], 'p']));
      expect((await evaluate(ce.box([name, ['Tuple', 1, 2, 3]]))).json).toEqual(
        ['Tuple', 0, 0, 0]
      );
    }
  });

  test.each([
    ['D(2*p,x)', 'D(2*x^2,x)'],
    ['D(h(p),x)', 'D(h(x^2),x)'],
    ['D(h(p*Evaluate(2)),x)', 'D(h(2*x^2),x)'],
    ['D(Expand(p*x),x)', 'D(x^3,x)'],
    ['integrate(Simplify(p*x),x)', 'integrate(x^3,x)'],
    ['integrate(2*p,x)', 'integrate(2*x^2,x)'],
    ['limit(2*p,x,3)', 'limit(2*x^2,x,3)'],
    ['series(2*p,x,0,2)', 'series(2*x^2,x,0,2)'],
    ['jacobianMatrix([p,2*p],[x])', 'jacobianMatrix([x^2,2*x^2],[x])'],
    ['solve(p==4,x)', 'solve(x^2==4,x)'],
    ['nSolve(p==4,x)', 'nSolve(x^2==4,x)'],
  ])(
    'a parameter in %s supplies the same formula as %s',
    async (body, direct) => {
      expect(await run(`function f(p) { ${body} }\nf(x^2)`)).toEqual(
        await run(direct)
      );
    }
  );

  test('mathematical variables shadow parameters and assignments', async () => {
    expect(await run('function f(p) { D(sum(p*x, (p,1,2)), x) }\nf(5)')).toBe(
      3
    );
    expect(
      await run('let v=p\nfunction f(p) { D(p*x, Evaluate(v)) }\nf(3)')
    ).toBe('x');
    expect(await run('let x=5\n(solve(x,x), nSolve(x,x))')).toEqual([
      'Tuple',
      ['List', 0],
      ['List', 0],
    ]);
  });

  // The variable is the name `p` that the argument gives, and not the value 3 of the
  // parameter `p`.
  test('a computed variable survives MathJSON round trips', async () => {
    const ce = new ComputeEngine();
    for (const explicit of [false, true]) {
      const p = explicit ? ['Evaluate', 'p'] : 'p';
      const f = ce.box([
        'Function',
        ['D', ['Multiply', 2, p], ['Evaluate', 'nm']],
        'p',
        'nm',
      ]);
      for (const g of [f, ce.box(f.json)])
        expect((await evaluate(ce.box(['Apply', g, 3, 'p']))).json).toBe(2);
    }
  });

  test('a nested integral prepares its formula under the derivative', async () => {
    expect(await run('D(Integrate(c,(t,0,x)),x)')).toBe('c');
    expect(await run('let x=5; D(Integrate(x,(t,0,1)),x)')).toBe(1);
    expect(await run('let a=x^2; D(Integrate(a,(t,0,1)),x)')).toEqual([
      'Multiply',
      2,
      'x',
    ]);
    expect(
      await run(`
      function f(a) { D(Integrate(a*t,(t,0,x)),x) }
      (f(3),f(4))
    `)
    ).toEqual(['Tuple', ['Multiply', 3, 'x'], ['Multiply', 4, 'x']]);
  });

  test('a constant supplies its stored expression before a later assignment', async () => {
    const ce = new ComputeEngine();
    ce.declare('a', { isConstant: true, value: ce.box(['Square', 'x']) });
    ce.assign('x', 5);
    // `2x`, at the value of `x`.
    expect((await evaluate(ce.box(['D', 'a', 'x']))).json).toBe(10);
  });

  test('a name whose value is the name of a formula', async () => {
    const ce = new ComputeEngine();
    ce.assign('G', ce.symbol('H'));
    ce.assign('H', ce.box(['Square', 'x']));
    expect((await evaluate(ce.box(['D', 'G', 'x']))).json).toEqual([
      'Multiply',
      2,
      'x',
    ]);
    expect(
      (await evaluate(ce.box(['D', ['Evaluate', 'G'], 'x']))).json
    ).toEqual(['Multiply', 2, 'x']);
  });

  test('a one-sided limit retains its variable for a list name', async () => {
    const ce = new ComputeEngine();
    ce.declare('L', 'list<real>');
    const expr = ce.parse('\\lim_{x\\to 0^+} L');
    expect((await evaluate(expr)).json).toBe('L');
    ce.assign('L', ce.box(['List', 1, 2]));
    expect((await evaluate(expr)).json).toEqual(['List', 1, 2]);
  });

  test('a stored expression keeps every variable in a mixed partial', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.box(['Multiply', 'x', 'y']));
    ce.assign('y', 3);
    for (const body of ['a', ['Integrate', 'a', ['Tuple', 't', 0, 1]]]) {
      for (const variables of [
        ['x', 'y'],
        ['y', 'x'],
      ])
        expect((await evaluate(ce.box(['D', body, ...variables]))).json).toBe(
          1
        );
    }
  });

  test('a cached derivative follows reassignment of a nested formula', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.box(['Square', 't']));
    const d = ce.box([
      'Derivative',
      ['Function', ['Integrate', 'a', 't'], 't'],
    ]);
    expect((await evaluate(d)).toString()).toBe('(t) => t^2');
    ce.assign('a', ce.box(['Power', 't', 3]));
    expect((await evaluate(d)).toString()).toBe('(t) => t^3');
  });

  test('a local list supplies its shape before the block runs', async () => {
    const ce = new ComputeEngine();
    const local = [
      'Declare',
      'p',
      "'list<real>'",
      ['List', 'x', ['Square', 'x']],
    ];
    const d = ce.box(['Block', local, ['D', 'p', 'x']]);
    const j = ce.box(['Block', local, ['JacobianMatrix', 'p', ['List', 'x']]]);
    expect(d.type.toString()).toBe('list<real>');
    expect(j.type.toString()).toBe('matrix');
    expect((await evaluate(d)).toString()).toBe('[1,2x]');
    expect((await evaluate(j)).toString()).toBe('[[1],[2x]]');
  });

  test('a captured parameter under an unknown callee survives scope exit', async () => {
    const ce = new ComputeEngine();
    const f = ce.box([
      'Function',
      ['If', ['Greater', 'u', 0], ['D', ['h', 'p'], 'x'], 0],
      'p',
    ]);
    const result = await evaluate(ce.box(['Apply', f, ['Square', 'x']]));
    ce.assign('u', 1);
    const direct = ce.box(['D', ['h', ['Square', 'x']], 'x']);
    expect((await evaluate(result)).json).toEqual(
      (await evaluate(direct)).json
    );
  });

  test('the free x in the result of a called function is the variable', async () => {
    const ce = new ComputeEngine();
    const g = ce.box(['Function', ['Add', 't', 'x'], 't']);
    for (const body of [
      ['Apply', 'g', 'x'],
      ['g', 'x'],
    ]) {
      const f = ce.box(['Function', ['D', body, 'x'], 'g']);
      expect((await evaluate(ce.box(['Apply', f, g]))).json).toBe(2);
    }
  });

  test('a repeated parameter evaluates its argument once', async () => {
    expect(
      await run(`
      let n = 0
      function arg() scope { n = n + 1; x^2 }
      function f(p) { D(p+p,x) }
      let r = f(arg())
      (n,r)
    `)
    ).toEqual(['Tuple', 1, ['Multiply', 4, 'x']]);
  });

  test('order zero returns the value of the formula', async () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.assign('n', 0);
    for (const order of [0, 'n']) {
      const spec = ['List', 'x', order];
      expect((await evaluate(ce.box(['D', 'a', spec]))).json).toBe(3);
      expect(
        (await evaluate(ce.box(['D', ['Evaluate', 'a'], spec]))).json
      ).toBe(3);
      expect((await evaluate(ce.box(['D', ['Random'], spec]))).re).toBeLessThan(
        1
      );
    }
  });

  test('a derivative in a quotation is computed where it is written', async () => {
    const source = `let a = 3
      let x = 5
      let p = Hold(evaluate(D(a*x^2,x)))
    `;
    expect(await run(source + 'p')).toEqual(['Hold', 30]);
    expect(await run(source + 'D(ReleaseHold(p),x)')).toBe(0);
    expect(await run(source + 'ReleaseHold(p)')).toBe(30);
  });

  test.each(['D', 'std::D'])(
    'a pipe topic supplies a value to %s',
    async (head) => {
      expect(await run('x^3 |> ' + head + '(_, x)')).toEqual([
        'Multiply',
        3,
        ['Power', 'x', 2],
      ]);
    }
  );

  test('each call in the formula runs once, and an error stops the others', async () => {
    const ce = new ComputeEngine();
    const calls: number[] = [];
    const tick = ([n]: readonly Expression[]) => {
      calls.push(n.re);
      return n.re < 0 ? ce.error('failed-escape') : n;
    };
    ce.declare('Tick', {
      signature: '(integer) -> integer',
      pure: false,
      ...(mode === 'async'
        ? { evaluateAsync: async (args: readonly Expression[]) => tick(args) }
        : { evaluate: tick }),
    });
    const read = (n: number) => ['Evaluate', ['Tick', n]];
    const zero = ce.box(['D', ['Multiply', 0, read(1), read(2)], 'x']);
    expect(calls).toEqual([]);
    expect((await evaluate(zero)).json).toBe(0);
    // Limitation: `0 * f()` is 0 before a call that is awaited runs.
    const read0 = mode === 'async' ? [] : [1, 2];
    expect(calls).toEqual(read0);
    const failed = ce.box(['D', ['Multiply', 'x', ['Tick', -1]], 'x']);
    expect((await evaluate(failed)).operator).toBe('Error');
    const call = ce.box(['D', ['Multiply', 'x', ['Tick', 6]], 'x']);
    expect((await evaluate(call)).json).toBe(6);
    expect(calls).toEqual([...read0, -1, 6]);
  });
});
