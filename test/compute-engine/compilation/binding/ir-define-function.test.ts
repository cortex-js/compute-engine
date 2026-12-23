/**
 * A function defined by a statement of the compiled program (Epsil's
 * `f(x) = x^2 + 1` at the top level, `DefineFunction`): a call of it is a
 * call of the user function of the binding that the canonical form installed,
 * and the statement writes nothing (CE-1443; README of
 * `src/compute-engine/compilation/ir/`, "User functions").
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';

type Json = unknown;

const define = (name: string, body: Json, ...params: string[]): Json => [
  'DefineFunction',
  name,
  ['Function', ['Block', body], ...params],
];
const F = define('f', ['Add', ['Power', 'x', 2], 1], 'x');

const run = (json: Json, to = 'javascript') => {
  const ce = new ComputeEngine();
  ce.declare('y', 'real');
  const interpreted = ce.box(json as never).evaluate();
  const r = compile(ce.box(json as never), {
    to,
    fallback: false,
  } as never) as { run: (x: object) => unknown };
  return { interpreted, compiled: r.run({ y: 2 }) };
};

describe('IR profile: a function defined in the program', () => {
  test('f(x) = x^2 + 1; f(3) is 10', () => {
    const { interpreted, compiled } = run(['Program', F, ['f', 3]]);
    expect(interpreted.toString()).toBe('10');
    expect(compiled).toBe(10);
  });

  test('a call of an input: f(y) at y = 2 is 5', () => {
    expect(run(['Program', F, ['f', 'y']]).compiled).toBe(5);
  });

  test('interval-js: the point interval [10, 10]', () => {
    expect(run(['Program', F, ['f', 3]], 'interval-js').compiled).toEqual({
      kind: 'interval',
      value: { lo: 10, hi: 10 },
    });
  });

  test('a function that calls another', () => {
    const g = define('g', ['Multiply', 2, ['f', 'u']], 'u');
    const { interpreted, compiled } = run(['Program', F, g, ['g', 3]]);
    expect(interpreted.toString()).toBe('20');
    expect(compiled).toBe(20);
  });

  test('a function that calls a function defined after it', () => {
    const g = define('g', ['Multiply', 2, ['f', 'u']], 'u');
    // Each engine compiles a program that it did not evaluate: an evaluation
    // defines `f`, and a call of `f` boxed after it has a definition.
    const compiled = (to: string): unknown => {
      const ce = new ComputeEngine();
      ce.declare('y', 'real');
      const e = ce.box(['Program', g, F, ['g', 'y']] as never);
      const r = compile(e, { to, fallback: false } as never);
      return (r as { run: (x: object) => unknown }).run({ y: 3 });
    };
    expect(compiled('javascript')).toBe(20);
    expect(compiled('interval-js')).toEqual({
      kind: 'interval',
      value: { lo: 20, hi: 20 },
    });
  });

  test('a program compiled after its function was defined again declines', () => {
    const ce = new ComputeEngine();
    const g = define('g', ['Multiply', 2, ['f', 'u']], 'u');
    const first = ce.box(['Program', g, F, ['g', 3]] as never);
    ce.box(['Program', define('f', 'x', 'x')] as never).evaluate();
    expect(() => compile(first, { fallback: false } as never)).toThrow(
      /a function definition that is not the binding of its calls/
    );
  });

  test('a recursive function', () => {
    // prettier-ignore
    const fact = define('fact', ['If', ['LessEqual', 'n', 0], 1, ['Multiply', 'n', ['fact', ['Subtract', 'n', 1]]]], 'n');
    const { interpreted, compiled } = run(['Program', fact, ['fact', 5]]);
    expect(interpreted.toString()).toBe('120');
    expect(compiled).toBe(120);
  });

  // A body that reads a variable of the program (CE-3754): the call passes
  // the value of the local, which is not an input of the compilation.
  const K = (value: Json): Json => [
    'Declare',
    'k',
    { dict: { value, constant: true } },
  ];
  const addK = define('p', ['Add', 'x', 'k'], [
    'Typed',
    'x',
    "'real'",
  ] as never);

  test.each(['javascript', 'glsl', 'interval-js'])(
    'a variable of the program is not a free symbol on %s',
    (to) => {
      const ce = new ComputeEngine();
      const e = ce.box(['Program', K(2), addK, ['p', 3]] as never);
      const r = compile(e, { to, fallback: false } as never);
      expect(r.freeSymbols).toEqual([]);
    }
  );

  test('the bigint mode reads a variable of the program', () => {
    const ce = new ComputeEngine();
    const f = define('p', ['Add', 'x', 'k'], [
      'Typed',
      'x',
      "'integer'",
    ] as never);
    const e = ce.box(['Program', K(2), f, ['p', 3]] as never);
    const r = compile(e, { mode: 'bigint', fallback: false } as never);
    expect((r as { run: (x: object) => unknown }).run({})).toBe(5n);
  });

  test('the option `inputs` leaves the other variables of the program', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Program', K(2), addK, ['p', 'u']] as never);
    const r = compile(e, { inputs: { u: 'real' }, fallback: false } as never);
    expect(r.freeSymbols).toEqual(['u']);
    expect((r as { run: (x: object) => unknown }).run({ u: 4 })).toBe(6);
  });

  test('the value is that of the program, not the one an earlier run left', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Program',
      ['Declare', 'k', { dict: { value: 2 } }],
      addK,
      ['Declare', 'r', ['Dictionary', ['KeyValuePair', "'value'", ['p', 1]]]],
      ['Assign', 'k', 5],
      'r',
    ] as never);
    expect(e.evaluate().toString()).toBe('3');
    // The value 5 that the run left would give 6.
    expect(() => compile(e, { fallback: false } as never)).toThrow(
      /a variable that the program assigns after its declaration/
    );
  });

  // prettier-ignore
  test.each([
    ['a function of two clauses', ['Program', define('h', 1, ['Typed', 'k', "'0'"] as never), define('h', 2, 'k'), ['h', 3]], /DefineFunction|h\(3\)/],
    ['a definition as the last statement (Nothing)', ['Program', F], /a block that ends in an assignment/],
  ])('%s declines', (_, json, cause) => {
    expect(() => run(json)).toThrow(cause);
  });
});
