/**
 * The derivative of a node follows each thing that it depends on: a value, a
 * definition, a type, an assumption, a parameter of the call. `D` can record the
 * closed form of a node, and a record must not outlive a change.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import * as DerivativeModule from '../../../../src/compute-engine/symbolic/derivative';

/** The number of calls of `differentiate()` from outside its own module
 * while `run` runs. The recursive calls inside the differentiator are not
 * counted. */
function attempts(run: () => void): number {
  const spy = jest.spyOn(DerivativeModule, 'differentiate');
  try {
    run();
    return spy.mock.calls.length;
  } finally {
    spy.mockRestore();
  }
}

/** A path of `n` linear pieces, each read from a list of points `P` at
 * `⌈t⌉`. */
function pathEngine(n: number): ComputeEngine {
  const ce = new ComputeEngine();
  const points = Array.from({ length: 5 + n }, (_, i) => [
    'Tuple',
    i,
    (i * 7) % 5,
  ]);
  ce.declare('P', 'list');
  ce.assign('P', ce.box(['List', ...points]));
  const pieces = Array.from(
    { length: n },
    (_, k) =>
      `(1-\\operatorname{mod}(t,1))P[\\lceil t\\rceil+${k}]+\\operatorname{mod}(t,1)P[\\lceil t\\rceil+${k + 1}]`
  );
  ce.declare('h', 'function');
  ce.assign(
    'h',
    ce.parse(`t\\mapsto\\operatorname{join}(${pieces.join(',')})`)
  );
  return ce;
}

describe('the closed form of a D node', () => {
  test('the derivative of a path of 29 pieces, evaluated again', () => {
    const ce = pathEngine(29);
    const d = ce.box(['D', ['PointY', ['h', 'u']], 'u']);
    let first = d;
    expect(attempts(() => (first = d.evaluate()))).toBe(1);
    expect(first.operator).toBe('List');
    expect(first.nops).toBe(29);
    // Without a record, each evaluation costs as much as the first one.
    let again = d;
    expect(
      attempts(() => {
        for (let i = 0; i < 3; i++) again = d.evaluate();
      })
    ).toBe(0);
    expect(again.isSame(first)).toBe(true);
  });

  test('a call of the evaluate handler with no expression differentiates', () => {
    // A host can call a handler outside the evaluation driver, with no
    // `expression` option. There is then no node to key a record on.
    const ce = new ComputeEngine();
    const def = ce.lookupDefinition('D');
    const evaluate =
      def !== undefined && 'operator' in def
        ? def.operator.evaluate
        : undefined;
    expect(typeof evaluate).toBe('function');
    const ops = [ce.box(['Sin', 'x']), ce.symbol('x')];
    const value = (evaluate as (...a: unknown[]) => unknown)(ops, {
      engine: ce,
    }) as ReturnType<typeof ce.box> | undefined;
    expect(value?.json).toEqual(['Cos', 'x']);
  });

  test('a variable with a value: the derivative is taken at it', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const d = ce.box(['D', ['Power', 'x', 2], 'x']);
    expect(d.evaluate().json).toBe(10);
    ce.assign('x', 6);
    expect(d.evaluate().json).toBe(12);
  });
});

describe('a change that the closed form depends on', () => {
  test('the value of a coefficient', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'real');
    ce.assign('a', 2);
    const d = ce.box(['D', ['Multiply', 'a', ['Power', 'u', 2]], 'u']);
    expect(d.evaluate().json).toEqual(['Multiply', 4, 'u']);
    ce.assign('a', 3);
    expect(d.evaluate().json).toEqual(['Multiply', 6, 'u']);
  });

  test('a new definition of the function that the node calls', () => {
    const ce = new ComputeEngine();
    ce.declare('w', 'function');
    ce.assign('w', ce.parse('t\\mapsto t^3'));
    const d = ce.box(['D', ['w', 'u'], 'u']);
    expect(d.evaluate().json).toEqual(['Multiply', 3, ['Power', 'u', 2]]);
    ce.assign('w', ce.parse('t\\mapsto t^2'));
    let value = d;
    expect(attempts(() => (value = d.evaluate()))).toBe(1);
    expect(value.json).toEqual(['Multiply', 2, 'u']);
  });

  test('a derivative from the derivative key of an operator is not recorded', () => {
    // The partial of `F` is the literal `t ↦ a`, and the dependencies of
    // the node do not record the free symbol `a` of that literal. A handler
    // is host code that can read any state.
    const ce = new ComputeEngine();
    ce.declare('a', 'real');
    ce.assign('a', 2);
    ce.declare('F', {
      signature: '(real) -> real',
      evaluate: () => undefined,
      derivative: [ce.box(['Function', 'a', 't'])],
    });
    const d = ce.box(['D', ['F', 'x'], 'x']);
    expect(d.evaluate().json).toBe(2);
    ce.assign('a', 3);
    expect(d.evaluate().json).toBe(3);

    let k = 2;
    ce.declare('H', {
      signature: '(real) -> real',
      evaluate: () => undefined,
      derivative: (_args, { engine }) => engine.number(k),
    });
    const dh = ce.box(['D', ['H', 'x'], 'x']);
    expect(dh.evaluate().json).toBe(2);
    k = 5;
    expect(dh.evaluate().json).toBe(5);
  });

  test('an assumption: the derivative is worked out again', () => {
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['Abs', 'x'], 'x']);
    d.evaluate();
    ce.assume(ce.parse('y > 0'));
    expect(attempts(() => d.evaluate())).toBe(1);
  });

  test('a type written onto the differentiation variable', () => {
    // `D(|x|, x)` is `sgn(x)` for a real `x` and has no closed form for an
    // `x` typed as a tuple.
    const ce = new ComputeEngine();
    const d = ce.box(['D', ['Abs', 'x'], 'x']);
    const x = d.ops![1];
    x.valueDefinition!.type = ce.type('real');
    expect(d.evaluate().json).toEqual(['Sign', 'x']);
    expect(attempts(() => d.evaluate())).toBe(0);
    x.valueDefinition!.type = ce.type('tuple<real, real>');
    let value = d;
    expect(attempts(() => (value = d.evaluate()))).toBe(1);
    expect(value.toString()).toBe('D(|x|, x)');
  });
});

describe('a D node in the body of a function', () => {
  test('a parameter that is the differentiation variable answers per call', () => {
    const ce = new ComputeEngine();
    ce.declare('g', 'function');
    ce.assign('g', ce.box(['Function', ['D', ['Power', 'x', 2], 'x'], 'x']));
    expect(ce.box(['g', 3]).evaluate().json).toBe(6);
    expect(ce.box(['g', 4]).evaluate().json).toBe(8);
    expect(ce.box(['g', ['Add', 'x', 1]]).evaluate().json).toEqual([
      'Multiply',
      2,
      ['Add', 'x', 1],
    ]);
    expect(ce.box(['g', 'y']).evaluate().json).toEqual(['Multiply', 2, 'y']);
    expect(ce.box(['g', 3]).evaluate().json).toBe(6);
  });

  test('a parameter that is the variable of a nested derivative answers per call (CE-4156)', () => {
    // The value of the nested `D` holds the value of `u` in the call.
    const ce = new ComputeEngine();
    const square = (x: string) => ['Power', x, 2];
    ce.declare('g', 'function');
    ce.assign(
      'g',
      ce.box([
        'Function',
        ['D', ['D', ['Multiply', square('u'), square('w')], 'u'], 'w'],
        'u',
        'w',
      ])
    );
    for (const [u, w] of [
      [1, 3],
      [2, 3],
      [2, 4],
      [1, 4],
    ])
      expect(ce.box(['g', u, w]).evaluate().json).toBe(4 * u * w);
  });

  test('the operand calls a function that reads the variable by name: its first declaration changes the value', () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    ce.assign('f', ce.box(['Function', ['Multiply', 't', ['Abs', 'w']], 't']));
    const d = ce.box(['D', ['f', 1], 'w']);
    expect(d.evaluate().json).toEqual(['Sign', 'w']);
    ce.declare('w', 'complex');
    expect(d.evaluate().json).toEqual(['D', ['f', 1], 'w']);
  });

  test('an operand that reads a parameter answers per call', () => {
    // Each call binds `t` to a new activation, so the record of one call is
    // not used in the next one.
    const ce = new ComputeEngine();
    ce.declare('S', 'function');
    ce.assign(
      'S',
      ce.box([
        'Function',
        [
          'D',
          ['Multiply', ['Sign', ['Evaluate', 't']], ['Power', 'u', 3]],
          'u',
        ],
        't',
      ])
    );
    for (const [t, c] of [
      [2, 3],
      [-3, -3],
      [5, 3],
      [-1, -3],
    ])
      expect(ce.box(['S', t]).evaluate().json).toEqual([
        'Multiply',
        c,
        ['Power', 'u', 2],
      ]);
  });

  test('a parameter that holds a function answers per call', () => {
    const ce = new ComputeEngine();
    ce.declare('v1', 'function');
    ce.assign('v1', ce.parse('t\\mapsto t^3'));
    ce.declare('v2', 'function');
    ce.assign('v2', ce.parse('t\\mapsto t^2'));
    ce.declare('G', 'function');
    ce.assign('G', ce.box(['Function', ['D', ['Apply', 'f', 'u'], 'u'], 'f']));
    const cube = ['Multiply', 3, ['Power', 'u', 2]];
    expect(ce.box(['G', 'v1']).evaluate().json).toEqual(cube);
    expect(ce.box(['G', 'v2']).evaluate().json).toEqual(['Multiply', 2, 'u']);
    expect(ce.box(['G', 'v1']).evaluate().json).toEqual(cube);
  });
});
