/**
 * CE-2900. A `lazy` operator receives its operands unbound, and its type
 * handler types a held name by a lookup where the type is read, which is not
 * the scope of a function parameter. The canonical handlers of `Simplify`
 * and `JacobianMatrix` bind a held name that resolves to a definition that is
 * not the library's (`bindHeldName`, `bindHeldNames`,
 * `library/held-operand-type.ts`), as the canonical handler of `Pipe` does
 * (CE-40), so a parameter that has the name of a global is not typed as the
 * global.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { isSubtype } from '../../../../src/common/type/subtype';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';

function withGlobal(name: string, type: string): ComputeEngine {
  const engine = new ComputeEngine();
  engine.declare(name, type);
  return engine;
}

describe('Simplify of a parameter that has the name of a global', () => {
  test('the Epsil program gives the value of the renamed program', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      [
        'let xs: list<string> = ["a"]',
        'let f = (xs) => simplify(xs) + 1',
        'f([1, 2, 3])',
      ].join('\n')
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value?.toString()).toBe('[2,3,4]');
  });

  test('the parameter alone or in an application is not typed by the global', () => {
    const engine = withGlobal('xs', 'list<string>');
    for (const [body, expected] of [
      [['Add', ['Simplify', 'xs'], 1], '[4,2]'],
      [['Add', ['Simplify', ['Reverse', 'xs']], 1], '[2,4]'],
    ] as const) {
      const f = engine.box(['Function', body, 'xs']);
      expect(f.isValid).toBe(true);
      expect(f.type.toString()).not.toMatch(/error|list<string>/);
      engine.assign('g', f);
      const call = engine.box(['g', ['List', 3, 1]]);
      const value = call.evaluate();
      expect(value.toString()).toBe(expected);
      expect(isSubtype(value.type.type, call.type.type)).toBe(true);
    }
  });

  test('a global variable is still read by its value', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      ['let x = 5', 'simplify(x^2 + x)'].join('\n')
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value?.toString()).toBe('30');
  });

  test('an assumption stays held when the expression holds a bound name', () => {
    // The global `x` is bound in the expression; the assumption `x > 0` must
    // still apply during the simplification, which gives `x`, not `|x|`.
    const engine = new ComputeEngine();
    engine.declare('x', 'real');
    const f = engine.box([
      'Function',
      ['Simplify', ['Sqrt', ['Power', 'x', 2]], ['Greater', 'x', 0]],
      'y',
    ]);
    engine.assign('g', f);
    expect(engine.box(['g', 1]).evaluate().toString()).toBe('x');
  });
});

describe('JacobianMatrix of a parameter that has the name of a global', () => {
  test('the parameter is not typed by the global', () => {
    // The global `F: number` would make the operand a gradient (`vector`),
    // but the parameter is a list of functions, a system. The parameter has
    // no declared type, so the result is the union of the two shapes.
    const engine = withGlobal('F', 'number');
    const f = engine.box([
      'Function',
      ['JacobianMatrix', ['Evaluate', 'F'], ['List', 'a', 'b']],
      'F',
    ]);
    expect(f.isValid).toBe(true);
    expect(f.type.toString()).toBe('(F: unknown) -> matrix | vector');
    engine.assign('g', f);
    const call = engine.box([
      'g',
      ['List', ['Multiply', 'a', 'b'], ['Add', 'a', 'b']],
    ]);
    const value = call.evaluate();
    expect(value.toString()).toBe('[[b,a],[1,1]]');
    expect(isSubtype(value.type.type, call.type.type)).toBe(true);
  });

  test('the Epsil program gives the value of the renamed program', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      [
        'let F: number = 1',
        'let f = (F) => jacobianMatrix(evaluate(F), [a, b])',
        'f([a*b, a+b])',
      ].join('\n')
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value?.toString()).toBe('[[b,a],[1,1]]');
  });

  test('a literal name gives a gradient even with a list declaration', () => {
    const engine = withGlobal('F', 'list<number>');
    const j = engine.box(['JacobianMatrix', 'F', ['List', 'a', 'b']]);
    expect(j.type.toString()).toBe('vector');
  });
});
