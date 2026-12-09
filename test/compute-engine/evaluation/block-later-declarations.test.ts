import { operands } from '../../../src/math-json/utils';
import { ComputeEngine } from '../../../src/compute-engine';
import { parseEpsil } from '../../../src/epsil/parse-epsil';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// The top-level block of a program declares all its names before it
// canonicalizes its statements. A local of a function body is made only by a
// `let` in the body, also when a LATER statement of the program declares the
// same name; an assignment without `let` writes the name of the program, which
// a function without a `scope` effect may not do.
//
// Each program is evaluated as one block (`ce.box()`), and the value is
// compared with the value of `executeEpsil()`.
//

function bothRoutes(source: string): { block: unknown; epsil: unknown } {
  const block = new ComputeEngine()
    .box(['Block', ...operands(parseEpsil(source)[0])] as never)
    .evaluate().json;
  const epsil = executeEpsil(new ComputeEngine(), source).value.json;
  return { block, epsil };
}

describe('A PROGRAM READ AS ONE BLOCK: NAMES DECLARED LATER', () => {
  test('one statement declares two names', () => {
    const source =
      'function g(k) { let t = k + 1; let u = k; [t, u] }\n' +
      'let (t, u) = (0, 5)\n[g(1), g(2), t, u]';
    const value = ['List', ['List', 2, 1], ['List', 3, 2], 0, 5];
    expect(bothRoutes(source)).toEqual({ block: value, epsil: value });
  });

  test('an assignment without let in a function with no scope effect', () => {
    // In the block, the function statement declares a local, a variable
    // that holds a function, and a write of a local of the block by the
    // function is not held to the `scope` specifier of a definition.
    const source =
      'function g(k) { t = k + 1; u = k; [t, u] }\n' +
      'let (t, u) = (0, 5)\n[g(1), g(2), t, u]';
    const block = new ComputeEngine()
      .box(['Block', ...operands(parseEpsil(source)[0])] as never)
      .evaluate().json as unknown[];
    expect(block).toEqual(['List', ['List', 2, 1], ['List', 3, 2], 3, 2]);
  });

  test('names declared at different statements', () => {
    const source =
      'function g(k) { let t = k + 1; t }\nlet t = 0\n' +
      'function h(k) { let v = k; v }\nlet v = 9\n[g(1), h(2), t, v]';
    const value = ['List', 2, 2, 0, 9];
    expect(bothRoutes(source)).toEqual({ block: value, epsil: value });
  });

  test('a function after the declaration writes the declared name', () => {
    const source =
      'function g(k) { let t = k + 1; t }\nlet t = 0\n' +
      'function h(k) scope { t = k; t }\n[g(1), h(4), t]';
    const value = ['List', 2, 4, 4];
    expect(bothRoutes(source)).toEqual({ block: value, epsil: value });
  });
});

//
// A library constant name declared in the sequence shadows the library
// throughout it, on both routes. There is no host-Block deferral rule.
//

describe('A PROGRAM READ AS ONE BLOCK: A LIBRARY CONSTANT DECLARED LATER', () => {
  test('a function defined before the `let` reads the declared variable', () => {
    const source = 'function g() { i^2 }\nlet i = 2\n[g(), i^2]';
    const value = ['List', 4, 4];
    expect(bothRoutes(source)).toEqual({ block: value, epsil: value });
  });

  test('a function defined after the `let` reads the local', () => {
    const source = 'let i = 2\nfunction g() { i^2 }\n[g(), i^2]';
    const value = ['List', 4, 4];
    expect(bothRoutes(source)).toEqual({ block: value, epsil: value });
  });

  test('a statement before the `let` cannot read the shadowed name', () => {
    const source = 'let a = i^2\nlet i = 2\n[a, i^2]';
    const result = bothRoutes(source);
    expect(JSON.stringify(result.block)).toContain('read-before-declaration');
    // The refused declaration gives `a` no value.
    expect(result.epsil).toEqual([
      'List',
      ['Error', ['ErrorCode', "'read-before-initialization'", "'a'"]],
      4,
    ]);
    expect(executeEpsil(new ComputeEngine(), source).diagnostics).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'read-before-declaration' }),
      ])
    );
  });

  test('a name that is not a constant is read from the later `let`', () => {
    const source = 'function g() { t + 1 }\nlet t = 5\ng()';
    expect(bothRoutes(source)).toEqual({ block: 6, epsil: 6 });
  });

  test('a host block of MathJSON', () => {
    const ce = new ComputeEngine();
    const value = ce
      .box([
        'Block',
        ['Declare', 'h', "'unknown'", ['Function', ['Power', 'i', 2]]],
        ['Declare', 'i', 'integer', 2],
        ['List', ['h'], ['Power', 'i', 2]],
      ] as never)
      .evaluate().json;
    expect(value).toEqual(['List', 4, 4]);
  });
});
