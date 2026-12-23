/**
 * CE-4225: a program declares again a variable that holds a function, and a
 * function made before calls it. The compiled code calls the function that
 * the interpreter calls, or the compilation declines.
 */
import { canCompile, compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { capturedTypesWidened } from '../../../../src/compute-engine/boxed-expression/function-literal.js';
import type { Expression } from '../../../../src/compute-engine/global-types.js';
import { checkEpsil, executeEpsil } from '../../../../src/epsil.js';

const F = 'let f = (x: real) => x + 1\n';
const G = 'function g(u: real) { f(u) }';
const F100 = 'let f = (x: real) => x + 100';

/** An engine on which `programs` ran, one after the other. */
function session(...programs: string[]): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('t', 'real');
  for (const program of programs)
    expect(executeEpsil(ce, program).diagnostics).toEqual([]);
  return ce;
}

/** The value of the compiled `expr` at `t = 1`. */
function compiled(expr: Expression, options = {}): unknown {
  return compile(expr, { fallback: false, ...options }).run!({ t: 1 });
}

/** The interpreter's value of `g(1)`, and the value of the compiled `g(t)`
 * at `t = 1`. */
function both(ce: ComputeEngine): unknown[] {
  return [
    ce.box(['g', 1]).evaluate().toString(),
    JSON.stringify(compiled(ce.box(['g', 't']))),
  ];
}

describe('CE-4225: A VARIABLE THAT HOLDS A FUNCTION IS DECLARED AGAIN', () => {
  test('the witness', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    executeEpsil(
      ce,
      'let f = (x: real) => x + 1\nfunction g(u: real) { f(u) }'
    );
    executeEpsil(ce, 'let f = (x: real) => x + 100');
    expect(ce.box(['g', 1]).evaluate().json).toEqual(101);
    expect(
      compile(ce.box(['g', 't']), { fallback: false }).run!({ t: 1 })
    ).toBe(101);
  });

  test.each([
    ['an assignment', [F + G, 'f = (x: real) => x + 100']],
    ['a function held in a variable', [F, 'let g = (u: real) => f(u)', F100]],
    ['three declarations', [F + G, 'let f = (x: real) => 5x', F100]],
    ['a constant', [F + G, 'const f = (x: real) => x + 100']],
    ['a function definition', [F + G, 'function f(x: real) { x + 100 }']],
    [
      'a variable, then a function definition',
      [F + G, 'let f = (x: real) => 5x', 'function f(x: real) { x + 100 }'],
    ],
    [
      'the same annotation',
      [
        'let f: (real) -> real = (x) => x + 1\n' + G,
        'let f: (real) -> real = (x) => x + 100',
      ],
    ],
    [
      'a call through another function',
      [F + 'function k(u: real) { f(u) }\nfunction g(u: real) { k(u) }', F100],
    ],
    [
      'a call in a local function',
      [F + 'function g(u: real) { let k = (a: real) => f(a)\n k(u) }', F100],
    ],
    [
      'a parameter with a default',
      [F + G, 'let f = (x: real, y = 100) => x + y'],
    ],
  ])('g calls the new function: %s', (_, programs) => {
    expect(both(session(...programs))).toEqual(['101', '101']);
  });

  test.each([
    ['f(u) + f(u + 1) + f(f(u))', '404'],
    ['map(f, [u, 2])', '[101,102]'],
    ['map((a) => f(a), [u, 2])', '[101,102]'],
    ['Apply(f, u)', '101'],
    ['u |> f', '101'],
    ['Sum(f(i) * u, (i, 1, 3))', '306'],
    ['if f(u) > 50 { f(u) } else { 0 }', '101'],
  ])('in the body %s', (body, expected) => {
    const ce = session(`${F}function g(u: real) { ${body} }`, F100);
    expect(both(ce)).toEqual([expected, expected]);
  });

  test('the new function is recursive', () => {
    const ce = session(
      F + G,
      'let f = (x: real) => if x <= 1 { 100 } else { x * f(x - 1) }'
    );
    expect(both(ce)).toEqual(['100', '100']);
    expect(compile(ce.box(['g', 't'])).run!({ t: 3 })).toBe(600);
  });

  test('an expression that the host made before the declaration', () => {
    const ce = session(F);
    const expr = ce.box(['Add', ['f', 't'], 1]);
    expect(compiled(expr)).toBe(2 + 1);
    executeEpsil(ce, F100);
    expect(compiled(expr)).toBe(102);
  });

  test('the old and the new definition are one function of the code', () => {
    const ce = session(F + G, F100);
    const { preamble } = compile(ce.box(['Add', ['g', 't'], ['f', 't']]), {
      fallback: false,
    });
    expect(preamble!.match(/v\d+ \+ 100/g)).toHaveLength(1);
  });

  test('a constant is kept', () => {
    const ce = session('const f = (x: real) => x + 1\n' + G, F100);
    expect(both(ce)).toEqual(['2', '2']);
  });

  test('the targets, the modes and the options', () => {
    const ce = session(F + G, F100);
    const call = ce.box(['g', 't']);
    expect(compiled(call, { to: 'interval-js' })).toEqual({
      kind: 'interval',
      value: { lo: 101, hi: 101 },
    });
    expect(compile(call, { to: 'glsl', fallback: false }).preamble).toContain(
      '+ 100.0'
    );
    expect(compiled(call, { mode: 'complex' })).toBe(101);
    expect(compiled(call, { references: true })).toBe(101);
    expect(compiled(call, { inputs: { t: 'real' } })).toBe(101);
  });

  // The type of `g` is the one that the first `f` gave.
  test.each(['[x, x]', '"s"', 'x > 0'])(
    'a function of another result type is not compiled as a number: %s',
    (body) => {
      const ce = session(F, G, `let f = (x: real) => ${body}`);
      expect(() => compiled(ce.box(['g', 't']))).toThrow(/Could not compile/);
    }
  );

  test.each([
    ['a number', 'let f = 3', 'is not a single function'],
    [
      'two clauses',
      'function f(0) { 7 }\nfunction f(x: real) { x + 100 }',
      'is not a single function',
    ],
    [
      'an annotation',
      'let f: (real) -> real = (x) => x + 100',
      'has another declared type',
    ],
  ])('declines: the new definition is %s', (_, again, reason) => {
    // The second declaration makes a definition that `g` was not made with.
    const ce = session(F + G, 'let f = (x: real) => 5x', again);
    const call = ce.box(['g', 't']);
    expect(() => compiled(call)).toThrow(reason);
    expect(canCompile(call).ok).toBe(false);
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      for (const options of [{}, { references: true }]) {
        const result = compile(call, options);
        expect(result.success).toBe(false);
        expect(result.diagnostic?.binding).toBe('f');
      }
    } finally {
      warn.mockRestore();
    }
  });

  test('a compilation changes no definition', () => {
    const ce = session(F + G);
    const old = ce.box(['f', 1]).valueDefinition!;
    const literal = old.value;
    executeEpsil(ce, F100);
    const type = ce.box(['g', 't']).type.toString();
    expect(both(ce)).toEqual(['101', '101']);
    expect(old.value).toBe(literal);
    expect(ce.box(['g', 't']).type.toString()).toBe(type);
    // Also when the compilation declines.
    executeEpsil(ce, 'let f = (x: real) => "s"');
    expect(() => compiled(ce.box(['Add', ['g', 't'], 1]))).toThrow();
    expect(old.value).toBe(literal);
  });

  test('a compilation keeps the record of the types that the first function captured', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    ce.assign('y', 1);
    executeEpsil(ce, 'let f = (x: real) => x + y\n' + G);
    const old = ce.box(['f', 1]).valueDefinition!;
    ce.box('y').valueDefinition!.type = 'number';
    expect(capturedTypesWidened(old)).toBe(true);
    // The new function captures `y` also, after its type changed.
    executeEpsil(ce, 'let f = (x: real) => 10x + y');
    canCompile(ce.box(['g', 't']));
    expect(capturedTypesWidened(old)).toBe(true);
    executeEpsil(ce, F100);
    expect(both(ce)).toEqual(['101', '101']);
    expect(capturedTypesWidened(old)).toBe(true);
  });

  test('a refused or a checked declaration replaces nothing', () => {
    const ce = session(F + G);
    executeEpsil(ce, 'let f: string = (x: real) => x + 100');
    expect(both(ce)).toEqual(['2', '2']);
    checkEpsil(ce, F100);
    expect(both(ce)).toEqual(['2', '2']);
  });
});
