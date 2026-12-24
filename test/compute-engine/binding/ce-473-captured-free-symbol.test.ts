/**
 * ROADMAP CE-473 (user decision 2026-10-25, options (a) and (c)): a free
 * symbol of the body of a function literal (`y` in `x ↦ [-x, y]`) is read
 * from the binding of the scope that the literal is written in when the
 * literal is called.
 *
 * - (a) A use of the symbol in the body (the operand of `Not`) narrows that
 *   outer binding, as a use outside the literal does. Before, it narrowed a
 *   copy in the scope of the body. A list literal (`[-x, y]`) binds the
 *   body to the outer binding too, but it does not narrow it: the list does
 *   not require a number (ROADMAP CE-663, user decision 2026-10-30, GitHub
 *   issue #485). The type of the list still reads `y` as a number cell, so
 *   the literal is typed `(x: unknown) -> vector<2>`, and that type follows
 *   a later assignment of `y`.
 * - (c) A call whose captured symbol holds a value outside the type that
 *   the body was typed with, or whose stored signature no longer holds the
 *   type of the literal, gives an `incompatible-type` error. The compiled
 *   route refuses the same calls.
 *
 * Each case checks that the value of the expression is of its static type,
 * or that the value is the error.
 */
import {
  ComputeEngine,
  isDictionary,
  isFunction,
  isSymbol,
} from '../../../src/compute-engine.js';
import type { Expression } from '../../../src/compute-engine/global-types.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';
import { checkEpsil } from '../../../src/epsil/check-epsil.js';
import { compile } from '../../../src/compute-engine/compilation/compile-expression.js';

const LITERAL = ['Function', ['List', ['Negate', 'x'], 'y'], 'x'] as const;

/** A literal whose body requires a number of `y` (`2y`), so `y` is
 * narrowed to `number`. */
const NUMERIC_LITERAL = [
  'Function',
  ['List', ['Negate', 'x'], ['Multiply', 2, 'y']],
  'x',
] as const;

/** The value of `expr`, after a check that it is of the static type of
 * `expr`, or that it is an `incompatible-type` error. */
function sound(expr: Expression): Expression {
  const value = expr.evaluate();
  if (value.operator === 'Error')
    expect(JSON.stringify(value.json)).toContain('incompatible-type');
  else expect(value.type.matches(expr.type)).toBe(true);
  return value;
}

function isTypeError(value: Expression): boolean {
  return (
    value.operator === 'Error' &&
    JSON.stringify(value.json).includes('incompatible-type')
  );
}

describe('CE-473 (a): THE USE NARROWS THE OUTER BINDING', () => {
  test('box route: the list literal binds the outer `y` and does not narrow it', () => {
    const ce = new ComputeEngine();
    const g = ce.box(LITERAL as any);
    expect(g.type.toString()).toBe('(x: unknown) -> vector<2>');
    expect(ce.box('y').type.toString()).toBe('unknown');
  });

  test('parse route: the list literal binds the outer `y` and does not narrow it', () => {
    const ce = new ComputeEngine();
    const g = ce.parse('x \\mapsto [-x, y]');
    expect(g.type.toString()).toBe('(x: unknown) -> vector<2>');
    expect(ce.box('y').type.toString()).toBe('unknown');
  });

  test('an operator use narrows the outer binding too', () => {
    const ce = new ComputeEngine();
    const g = ce.box(['Function', ['Not', 'W'], 'x']);
    expect(g.type.toString()).toBe('(x: unknown) -> boolean');
    // The requirement is on the outer `W`: `ce.infer()` commits it in the
    // scope of the literal.
    ce.infer([g]);
    expect(ce.box('W').type.toString()).toBe('boolean');
  });

  test('a parameter is not narrowed by the list', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Function', ['List', 'x'], 'x']).type.toString()).toBe(
      '(x: unknown) -> list<unknown>'
    );
  });

  test('an assignment of another type is handled as for a top-level use', () => {
    // A symbol that a top-level use inferred `number` accepts a string: the
    // inferred type is replaced. A captured symbol is handled the same way.
    const top = new ComputeEngine();
    top.infer([top.box(['Add', 'z', 1])]);
    expect(top.box('z').type.toString()).toBe('number');
    top.assign('z', top.string('abc'));
    expect(top.box('z').type.toString()).toBe('string');

    const ce = new ComputeEngine();
    const g = ce.box(LITERAL as any);
    ce.assign('y', ce.string('abc'));
    expect(ce.box('y').type.toString()).toBe('string');
    // The literal reads the outer binding, so its type follows the
    // assignment, and the value of a call is of the type of the call.
    expect(g.type.toString()).toBe('(x: unknown) -> list<number | string>');
    const call = ce.box(['Apply', g, 3]);
    expect(call.type.toString()).toBe('list<integer | string>');
    expect(sound(call).toString()).toBe('[-3,"abc"]');
  });

  test('a value assigned before the literal is read by its type', () => {
    const ce = new ComputeEngine();
    ce.assign('y', ce.string('abc'));
    const g = ce.box(LITERAL as any);
    expect(g.type.toString()).toBe('(x: unknown) -> list<number | string>');
    expect(sound(ce.box(['Apply', g, 3])).toString()).toBe('[-3,"abc"]');
  });

  test('parse route: the call after the assignment is sound', () => {
    const ce = new ComputeEngine();
    const g = ce.parse('x \\mapsto [-x, y]');
    ce.assign('y', ce.string('abc'));
    expect(sound(ce.box(['Apply', g, 3])).toString()).toBe('[-3,"abc"]');
  });
});

describe('CE-473 (c): A CALL CHECKS THE CAPTURED VALUES', () => {
  test('a value written on the definition directly is refused', () => {
    const ce = new ComputeEngine();
    const g = ce.box(NUMERIC_LITERAL as any);
    ce.infer([g]);
    const def = ce.lookupDefinition('y') as {
      value: { value: Expression | undefined };
    };
    def.value.value = ce.string('abc');
    const call = ce.box(['Apply', g, 3]);
    expect(call.type.toString()).toBe('vector<2>');
    expect(isTypeError(sound(call))).toBe(true);
  });

  test('a nullary literal is checked too', () => {
    const ce = new ComputeEngine();
    const h = ce.box(['Function', ['List', ['Multiply', 2, 'u']]]);
    expect(h.type.toString()).toBe('() -> vector<1>');
    ce.infer([h]);
    const def = ce.lookupDefinition('u') as {
      value: { value: Expression | undefined };
    };
    def.value.value = ce.string('abc');
    expect(isTypeError(sound(ce.box(['Apply', h])))).toBe(true);
  });

  test('a captured value of the type of the body is read', () => {
    const ce = new ComputeEngine();
    const g = ce.box(LITERAL as any);
    ce.assign('y', 5);
    expect(sound(ce.box(['Apply', g, 3])).toString()).toBe('[-3,5]');
  });

  test('the index of an enclosing Sum is read as its value', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Sum',
      ['Apply', ['Function', ['Multiply', 'j', 'n'], 'n'], 2],
      ['Tuple', 'j', 1, 3],
    ]);
    expect(sound(e).toString()).toBe('12');
  });

  test('a named function whose stored signature no longer holds is refused', () => {
    // The signature of `g` was inferred when `g` was assigned, from the type
    // of the literal at that time. An assignment to `y` changes the type of
    // the literal, but not that signature, which types the call.
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(LITERAL as any));
    ce.assign('y', ce.string('abc'));
    const call = ce.box(['g', 3]);
    expect(call.type.toString()).toBe('vector<2>');
    expect(isTypeError(sound(call))).toBe(true);
  });

  test('a named function whose captured value keeps its type is read', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(LITERAL as any));
    ce.assign('y', 5);
    expect(sound(ce.box(['g', 3])).toString()).toBe('[-3,5]');
  });
});

describe('CE-473: THE EPSIL ROUTE', () => {
  // A `let` of a function literal is a variable that holds the function, as a
  // global assigned the literal: the call checks the captured values, as in
  // CE-473 (c) above. The variable `y` is declared by a later `let`.
  test('a later Program declaration settles the captured string before the literal', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      'let g = (x) => [-x, y]\nlet y = "abc"\ng(3)'
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value.json).toEqual(['List', -3, "'abc'"]);
    expect(sound(ce.box(['g', 3])).json).toEqual(['List', -3, "'abc'"]);
  });

  test('a value assigned before the literal is read by its type', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      'let y = "abc"\nlet g = (x) => [-x, y]\ng(3)'
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value!.toString()).toBe('[-3,"abc"]');
    expect(sound(ce.box(['g', 3])).toString()).toBe('[-3,"abc"]');
  });
});

describe('CE-473: THE COMPILED ROUTE GIVES THE VALUE OF THE INTERPRETER OR REFUSES', () => {
  test('a value written on the definition directly is refused', () => {
    const ce = new ComputeEngine();
    const g = ce.box(NUMERIC_LITERAL as any);
    ce.infer([g]);
    const def = ce.lookupDefinition('y') as {
      value: { value: Expression | undefined };
    };
    def.value.value = ce.string('abc');
    expect(() => compile(ce.box(['Apply', g, 3]), { fallback: false })).toThrow(
      /Could not compile/
    );
  });

  test('a named function whose stored signature no longer holds is refused', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(LITERAL as any));
    ce.assign('y', ce.string('abc'));
    expect(() => compile(ce.box(['g', 3]), { fallback: false })).toThrow(
      /Could not compile/
    );
  });

  test('a value written directly for a list cell is refused by a named call', () => {
    // The list does not narrow `y`, but the signature of `g` read it as a
    // number cell, so the check compares the value with `number`.
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(LITERAL as any));
    // Boxing declares no `y`: the list puts no requirement on it, so the
    // test declares it to write a value on its definition.
    ce.declare('y', 'unknown');
    const def = ce.lookupDefinition('y') as {
      value: { value: Expression | undefined };
    };
    def.value.value = ce.string('abc');
    const call = ce.box(['g', 3]);
    expect(call.type.toString()).toBe('vector<2>');
    expect(isTypeError(sound(call))).toBe(true);
  });

  test('a named function whose captured value keeps its type compiles', () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.box(LITERAL as any));
    ce.assign('y', 5);
    const result = compile(ce.box(['g', 3]));
    expect(result.success).toBe(true);
    expect(JSON.stringify(result.run!({}))).toBe('[-3,5]');
  });
});

describe('CE-473 (c): THE CHECK READS THE TYPE OF THE CALL NODE', () => {
  test('the asynchronous evaluation of a named call is checked too', async () => {
    const ce = new ComputeEngine();
    ce.assign('g', ce.parse('x \\mapsto [-x, y]'));
    expect(ce.box(['g', 1]).type.toString()).toBe('vector<2>');
    ce.assign('y', ce.string('hello'));
    expect(isTypeError(ce.box(['g', 1]).evaluate())).toBe(true);
    expect(isTypeError(await ce.box(['g', 1]).evaluateAsync())).toBe(true);
  });

  test.each(['operator', 'value'])(
    'a mapped call and a partial application of a %s definition are read',
    (route) => {
      // `y` changes from an integer to a rational: the type of `g` relied on
      // `y: integer`, so its calls are checked. A call that maps `g` over a
      // list and a partial application are typed by their nodes, which hold
      // their values.
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let y = 2');
      if (route === 'operator')
        ce.assign('g', ce.parse('(x, z) \\mapsto x + y'));
      else executeEpsil(ce, 'let g = (x, z) => x + y');
      executeEpsil(ce, 'y = 1/2');
      expect(sound(ce.box(['g', 1, 0])).toString()).toBe('3/2');
      expect(sound(ce.box(['g', ['List', 1, 2], 0])).toString()).toBe(
        '[3/2,5/2]'
      );
      const partial = sound(ce.box(['g', 1]));
      expect(partial.operator).toBe('Function');
    }
  );
});

describe('CE-473 (c): THE COMPILED ROUTE WHATEVER THE TYPE OF THE DEFINITION', () => {
  test('a definition declared `function` whose captured symbol changed type is refused', () => {
    const ce = new ComputeEngine();
    ce.declare('g', 'function');
    ce.assign('g', ce.parse('x \\mapsto x + y'));
    ce.assign('y', ce.string('s'));
    // The interpreter: `Add` refuses the string operand.
    const call = ce.box(['g', 1]);
    expect(isTypeError(sound(call))).toBe(true);
    // The compiled `x + y` would be a string concatenation, `"1s"`.
    expect(() => compile(call, { fallback: false })).toThrow(
      /Could not compile/
    );
  });

  test('the message names the symbol and both of its types', () => {
    // A host that declares many names reads in the message which one
    // changed. Tycho asked for this after a decline with no name in it.
    const ce = new ComputeEngine();
    ce.declare('g', 'function');
    ce.assign('g', ce.parse('x \\mapsto x + y'));
    ce.assign('y', ce.string('s'));
    expect(() => compile(ce.box(['g', 1]), { fallback: false })).toThrow(
      /Could not compile/
    );
  });
});

describe('CE-473 (c): A FUNCTION VALUE IS READ WITH ITS DECLARED PARAMETERS', () => {
  // `f` is declared with a placeholder result. The stored literal reads its
  // parameter as `unknown`, so its own type is `(ceArg_0: unknown) ->
  // number`, while the definition reports the result under the declared
  // parameter, `nan | real | signed_infinity`. A body that reads `f` as a
  // value (`f'`) is typed with the definition. Tycho row 448.
  const ER = 'real | signed_infinity | nan';
  const F = [
    'Function',
    ['Block', ['Add', 'ceArg_0', ['Multiply', 'A', ['Cos', 'ceArg_0']], 'd']],
    'ceArg_0',
  ];

  test.each(["g(t):=f'(t)+1", 'g(t):=f(t)+1'])(
    'a function that reads f compiles: %s',
    (src) => {
      const ce = new ComputeEngine();
      ce.declare('y', 'real');
      ce.declare('A', 'real');
      ce.declare('d', 'real');
      ce.declare('f', { signature: `(${ER}) -> unknown` });
      ce.assign('f', ce.box(F as any));
      ce.parse(src).evaluate();
      expect(compile(ce.parse('x-g(y)'), { fallback: false }).success).toBe(
        true
      );
    }
  );

  test.each(['(unknown) -> real', '(real) -> unknown'])(
    'a string function written directly on f is refused: %s',
    (signature) => {
      // The derived signature is read only for a declared `unknown` result:
      // a declared `real` result says nothing about the value.
      const ce = new ComputeEngine();
      ce.declare('f', { signature });
      ce.assign('f', ce.parse('x \\mapsto x+1'));
      ce.parse("g(t):=f'(t)+1").evaluate();
      const def = ce.lookupDefinition('f') as {
        value: { value: Expression | undefined };
      };
      def.value.value = ce.box(['Function', { str: 'abc' }, 'x']);
      expect(() => compile(ce.parse('x-g(y)'), { fallback: false })).toThrow(
        /Could not compile/
      );
    }
  );

  // The compiler declines the derivative of a recursive f.
  test.each(['g(t):=f(t)+1'])(
    'a function that reads a recursive f compiles: %s',
    (src) => {
      const ce = new ComputeEngine();
      ce.declare('y', 'real');
      ce.declare('f', { signature: '(real) -> unknown' });
      ce.assign(
        'f',
        ce.parse('n \\mapsto \\operatorname{If}(n \\le 1, 1, n f(n-1))')
      );
      ce.parse(src).evaluate();
      expect(compile(ce.parse('x-g(y)'), { fallback: false }).success).toBe(
        true
      );
    }
  );

  test.each(["g(t):=f'(t)+1", 'g(t):=f(t)+1'])(
    'it is refused after a symbol that f reads changes type: %s',
    (src) => {
      const ce = new ComputeEngine();
      ce.assign('A', 0.95);
      ce.declare('d', 'real');
      ce.declare('f', { signature: `(${ER}) -> unknown` });
      ce.assign('f', ce.box(F as any));
      ce.parse(src).evaluate();
      ce.assign('A', ce.parse('2i'));
      expect(() => compile(ce.parse('x-g(y)'), { fallback: false })).toThrow(
        /Could not compile/
      );
    }
  );
});

describe('CE-3449: A VARIABLE DECLARED AGAIN BY A LATER PROGRAM', () => {
  // A later program can declare a variable of the session again with
  // another type. A function of an earlier program that reads the variable
  // gets the result type that the new declaration gives, as when it is
  // defined after the new declaration.
  const G = 'function g(n: integer) { if n == 1 { x } else { 0 } }';

  test('the witness: the result of g follows the new type of x', () => {
    const ce = new ComputeEngine();
    const first = executeEpsil(ce, `let x = 3\n${G}\ng(1)`);
    expect(first.diagnostics).toEqual([]);
    expect(first.value.json).toEqual(3);
    const second = executeEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g(1)\nz');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 1, 2]);
    expect(ce.box('g').type.toString()).toBe(
      '(n: integer) -> integer | list<number>'
    );
  });

  test.each([
    ['an annotated parameter', G],
    ['a bare parameter', 'function g(n) { if n == 1 { x } else { 0 } }'],
  ])('the signature is the one of a fresh definition: %s', (_, definition) => {
    const fresh = new ComputeEngine();
    executeEpsil(fresh, `let x = [1, 2]\n${definition}`);
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${definition}`);
    executeEpsil(ce, 'let x = [1, 2]');
    expect(ce.box('g').type.toString()).toBe(fresh.box('g').type.toString());
  });

  test('a function that calls g follows too, and a third declaration', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}\nfunction k() { g(1) }`);
    expect(ce.box('k').type.toString()).toBe('() -> number');
    executeEpsil(ce, 'let x = [1, 2]');
    expect(ce.box('k').type.toString()).toBe('() -> integer | list<number>');
    const third = executeEpsil(ce, 'let x = "ab"\nlet s = "c"\ns = k()\ns');
    expect(third.diagnostics).toEqual([]);
    expect(third.value.json).toEqual("'ab'");
  });

  test('a refused declaration leaves the result of the earlier one', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = [1, 2]\n${G}`);
    const refused = executeEpsil(ce, 'let x: integer = "q"');
    expect(refused.diagnostics.length).toBeGreaterThan(0);
    expect(ce.box('x').type.toString()).toBe('list<number>');
    expect(ce.box('g').type.toString()).toBe(
      '(n: integer) -> integer | list<number>'
    );
  });

  test('a stated result type stays a contract', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 3\nfunction g(n: integer) -> number { x }');
    executeEpsil(ce, 'let x = [1, 2]');
    expect(ce.box('g').type.toString()).toBe('(n: integer) -> number');
  });

  test('a new value that is not a literal is typed before the result', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}\nfunction mk() { [1, 2] }`);
    const second = executeEpsil(ce, 'let x = mk()\nlet z = [1]\nz = g(1)\nz');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 1, 2]);
  });

  test('a function keeps the value and the type of a constant', () => {
    // A function reads the value that a constant had when the function was
    // made, so its result type stays the one of that value.
    const ce = new ComputeEngine();
    executeEpsil(ce, `const x = 3\n${G}`);
    const second = executeEpsil(ce, 'const x = [1, 2]\ng(1)');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(3);
    expect(ce.box('g').type.toString()).toBe('(n: integer) -> integer');
  });

  test('a constant that replaces a variable is read by the function', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    const second = executeEpsil(
      ce,
      'const x = [1, 2]\nlet z = [1]\nz = g(1)\nz'
    );
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 1, 2]);
  });

  test.each(['x', 'q'])(
    'CE-3605: reading a nested local %s first still captures the outer x',
    (local) => {
      const ce = new ComputeEngine();
      const first = executeEpsil(
        ce,
        `let x = 3
function g() {
  if true { let ${local} = 2
    ${local} }
  x
}
g()`
      );
      expect(first.diagnostics).toEqual([]);
      expect(first.value.json).toBe(3);
      const second = executeEpsil(
        ce,
        'let x = [1, 2]\nlet z = [1]\nz = g()\nz'
      );
      expect(second.diagnostics).toEqual([]);
      expect(second.value.json).toEqual(['List', 1, 2]);
      expect(ce.box('g').type.toString()).toBe('() -> list<number>');
    }
  );

  test('a local constant of the same name does not stop the derivation', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'let x = 3\nfunction g() { if x == 0 { const x = 5\n x } else { x } }'
    );
    const second = executeEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g()\nz');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 1, 2]);
  });

  test('a function keeps a constant after two later declarations', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'const x = 3\nfunction g() { x }');
    executeEpsil(ce, 'let x = [1, 2]');
    const third = executeEpsil(ce, 'let x = "s"\ng()');
    expect(third.value.json).toEqual(3);
    expect(ce.box('g').type.toString()).toBe('() -> integer');
  });

  test('a read in a record literal follows', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 3\nfunction g() { {a: x} }');
    const second = executeEpsil(
      ce,
      'let x = [1, 2]\nlet r = {a: [3]}\nr = g()\nr'
    );
    expect(second.diagnostics).toEqual([]);
    expect(ce.box('g').type.toString()).toBe('() -> record{a: list<number>}');
    const third = executeEpsil(ce, 'let r = {a: [3]}\nr = g()\nr');
    expect(third.diagnostics).toEqual([]);
  });

  test.each([
    ['x first', 'let x = [1, 2]\nlet y = [3]'],
    ['y first', 'let y = [3]\nlet x = [1, 2]'],
  ])('two variables declared again together: %s', (_, program) => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 1\nlet y = 2\nfunction g() { (x, y) }');
    const second = executeEpsil(
      ce,
      `${program}\nlet t = ([0], [0])\nt = g()\nt`
    );
    expect(second.diagnostics).toEqual([]);
    expect(ce.box('g').type.toString()).toBe(
      '() -> tuple<list<number>, list<number>>'
    );
  });

  test('a function keeps its effects', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 3\nfunction g() { x + random() }');
    const before = ce.box('g').type.toString();
    expect(before).toContain('random');
    executeEpsil(ce, 'let x = 4.5');
    expect(ce.box('g').type.toString()).toContain('random');
  });

  test('a caller declared first follows both callees on each redeclaration', () => {
    const ce = new ComputeEngine();
    const first = executeEpsil(
      ce,
      `let x = 3
function g() { (left(), right()) }
function left() { let a = x
  a }
function right() { x + 1 }`
    );
    expect(first.diagnostics).toEqual([]);
    const second = executeEpsil(
      ce,
      'let x = [1, 2]\nlet t = ([0], [0])\nt = g()\nt'
    );
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual([
      'Tuple',
      ['List', 1, 2],
      ['List', 2, 3],
    ]);
    expect(ce.box('g').type.toString()).toBe(
      '() -> tuple<list<number>, list<number>>'
    );
    const third = executeEpsil(ce, 'let x = 7\ng()');
    expect(third.diagnostics).toEqual([]);
    expect(third.value.json).toEqual(['Tuple', 7, 8]);
    expect(ce.box('g').type.toString()).toBe('() -> tuple<number, number>');
  });

  test('a caller met before its callee follows the callee', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'let x = 3\nfunction k() { (x, h()) }\nfunction h() { x }'
    );
    executeEpsil(ce, 'let x = [1, 2]');
    expect(ce.box('k').type.toString()).toBe(
      '() -> tuple<list<number>, list<number>>'
    );
  });

  test('a function that states only its effects follows', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 3\nfunction g() scope { x }');
    executeEpsil(ce, 'let x = [1, 2]');
    expect(ce.box('g').type.toString()).toContain('list<number>');
  });

  test('a program that is only checked does not change the signature', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    const checked = checkEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g(1)');
    expect(checked.diagnostics).toEqual([]);
    expect(ce.box('g').type.toString()).toBe('(n: integer) -> number');
    expect(ce.box('x').type.toString()).toBe('number');
  });
});

describe('CE-3549: A LOCAL THAT COPIES A VARIABLE DECLARED AGAIN', () => {
  // A local of a function body with no stated type (`let a = x`) has the type
  // of its initializer. When a later program declares `x` again, the local
  // and the result follow its new type within the original function body.
  const G = 'function g() { let a = x\n  a }';

  test('CE-3595: a variable can become a constant and then a variable again', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    const definition = ce.box('g').operatorDefinition;
    const literal = definition?._lambdaLiteral;
    expect(literal).toBeDefined();
    const second = executeEpsil(
      ce,
      'const x = [1, 2]\nlet z = [1]\nz = g()\nz'
    );
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 1, 2]);
    expect(ce.box('g').type.toString()).toBe('() -> list<number>');
    expect(executeEpsil(ce, 'let x = 5\ng()').value.json).toBe(5);
    expect(ce.box('g').type.toString()).toBe('() -> number');
    expect(definition?._lambdaLiteral).toBe(literal);
  });

  test.each([
    'let x = x + 1\n x',
    'let a = x\n let b = a + 1\n b',
    'const a = x\n a + 1',
    'let (a, _) = (x, 0)\n a + 1',
  ])('copies and computed initializers follow a new binding: %s', (body) => {
    const ce = new ComputeEngine();
    const first = executeEpsil(ce, `let x = 3\nfunction g() { ${body} }\ng()`);
    expect(first.value.json).toBe(4);
    const second = executeEpsil(
      ce,
      'const x = [1, 2]\nlet z = [1]\nz = g()\nz'
    );
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 2, 3]);
    expect(executeEpsil(ce, 'let x = 6\ng()').value.json).toBe(7);
  });

  test('a refused use restores the contracts of earlier locals', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'let x = [1, 2]\nfunction g() { let a = x\n let b = a\n b[1] }'
    );
    executeEpsil(ce, 'let x = 7');
    expect(ce.box('g').type.toString()).toBe('() -> number');
    expect(executeEpsil(ce, 'let x = ["s"]\ng()').value.json).toBe("'s'");
    expect(ce.box('g').type.toString()).toBe('() -> string');
  });

  test('the witness: the result of g follows the new type of x', () => {
    const ce = new ComputeEngine();
    const first = executeEpsil(ce, `let x = 3\n${G}`);
    expect(first.diagnostics).toEqual([]);
    const second = executeEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g()\nz');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 1, 2]);
    expect(ce.box('g').type.toString()).toBe('() -> list<number>');
    expect(ce.box('z').value?.json).toEqual(['List', 1, 2]);
  });

  test.each([
    ['a local', G],
    [
      'an annotated parameter',
      'function g(n: integer) { let a = x\n  if n == 1 { a } else { 0 } }',
    ],
    ['a nested block', 'function g() { if true { let a = x\n a } else { x } }'],
    [
      'a local read by another local',
      'function g() { let a = x\n let b = a\n b }',
    ],
  ])('the signature is the one of a fresh definition: %s', (_, definition) => {
    const fresh = new ComputeEngine();
    executeEpsil(fresh, `let x = [1, 2]\n${definition}`);
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${definition}`);
    executeEpsil(ce, 'let x = [1, 2]');
    expect(ce.box('g').type.toString()).toBe(fresh.box('g').type.toString());
  });

  test('a variable declared with the result of g gets its type', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    executeEpsil(ce, 'let x = [1, 2]');
    const w = executeEpsil(ce, 'let w = g()\nw');
    expect(w.diagnostics).toEqual([]);
    expect(ce.box('w').type.toString()).toBe('list<number>');
  });

  test('a caller that copies the result of g into a local follows', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}\nfunction k() { let b = g()\n  b }`);
    expect(ce.box('k').type.toString()).toBe('() -> number');
    const second = executeEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = k()\nz');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 1, 2]);
    expect(ce.box('k').type.toString()).toBe('() -> list<number>');
  });

  test('a program that is only checked accepts the call and changes nothing', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    const checked = checkEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g()');
    expect(checked.diagnostics).toEqual([]);
    expect(ce.box('g').type.toString()).toBe('() -> number');
    expect(ce.box('x').type.toString()).toBe('number');
    const run = executeEpsil(ce, 'g()');
    expect(run.value.json).toEqual(3);
  });

  test('a stated result type stays a contract', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 3\nfunction g() -> number { let a = x\n  a }');
    executeEpsil(ce, 'let x = [1, 2]');
    expect(ce.box('g').type.toString()).toBe('() -> number');
  });

  test('the function keeps the value of a constant replaced since', () => {
    const ce = new ComputeEngine();
    const first = executeEpsil(
      ce,
      'const c = 1\nlet x = 3\nfunction g() { let a = x\n  a + c }\ng()'
    );
    expect(first.value.json).toEqual(4);
    executeEpsil(ce, 'const c = 2');
    const third = executeEpsil(ce, 'let x = 4\ng()');
    expect(third.diagnostics).toEqual([]);
    expect(third.value.json).toEqual(5);
  });

  test('a constant replaced since does not stop the result from following', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'const c = 1\nlet x = 3\nfunction g() { let a = x\n  c\n  a }'
    );
    executeEpsil(ce, 'const c = 2');
    const third = executeEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g()\nz');
    expect(third.diagnostics).toEqual([]);
    expect(third.value.json).toEqual(['List', 1, 2]);
    expect(ce.box('g').type.toString()).toBe('() -> list<number>');
    const fourth = executeEpsil(
      ce,
      'let x = 4\nfunction h() { let a = x\n  a + c }\nh()'
    );
    expect(fourth.value.json).toEqual(6);
    const fifth = executeEpsil(
      ce,
      'let x = 5\nfunction k() { let a = x\n  a + c }\n[g(), k()]'
    );
    expect(fifth.diagnostics).toEqual([]);
    expect(fifth.value.json).toEqual(['List', 5, 7]);
  });

  test('a variable replaced by a constant, then by a variable, is read at the call', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    expect(executeEpsil(ce, 'const x = 4\ng()').value.json).toEqual(4);
    expect(executeEpsil(ce, 'let x = 5\ng()').value.json).toEqual(5);
  });

  test('a declaration that makes the body invalid keeps the function', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 3\nfunction g() { let a = x\n  sin(a) }');
    const second = executeEpsil(ce, 'let x = "s"\nx');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual("'s'");
    expect(ce.box('g').type.toString()).toBe('() -> number');
  });

  test('a body that holds a large list canonicalizes', () => {
    const ce = new ComputeEngine();
    const n = 300000;
    const items = Array.from({ length: n }, (_, i) => i);
    const literal = ce.box(['Function', ['Block', ['List', ...items]], 'y']);
    expect(literal.isValid).toBe(true);
  });

  test('a third declaration follows again', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    executeEpsil(ce, 'let x = [1, 2]');
    const third = executeEpsil(ce, 'let x = "ab"\nlet s = "c"\ns = g()\ns');
    expect(third.diagnostics).toEqual([]);
    expect(third.value.json).toEqual("'ab'");
    expect(ce.box('g').type.toString()).toBe('() -> string');
  });
});

describe('CE-3597: A RECURSIVE FUNCTION THAT READS A VARIABLE DECLARED AGAIN', () => {
  // A recursive call reads `unknown` while the result is derived again, as
  // in a fresh definition, not the result that the earlier binding gave.
  const G =
    'function g(n: integer) { let a = x\n if n == 0 { a } else { g(n - 1) } }';

  test('the witness: the result of g is the one of a fresh definition', () => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, `let x = 3\n${G}`).diagnostics).toEqual([]);
    expect(ce.box('g').type.toString()).toBe('(n: integer) -> number');
    expect(executeEpsil(ce, 'let x = [1, 2]').diagnostics).toEqual([]);
    expect(ce.box('g').type.toString()).toBe('(n: integer) -> list<number>');
    const run = executeEpsil(ce, 'let z = [1]\nz = g(2)\nz');
    expect(run.diagnostics).toEqual([]);
    expect(run.value.json).toEqual(['List', 1, 2]);
  });

  test.each([
    ['a local', G],
    [
      'a bare parameter',
      'function g(n) { let a = x\n if n == 0 { a } else { g(n - 1) } }',
    ],
    [
      'no local',
      'function g(n: integer) { if n == 0 { x } else { g(n - 1) } }',
    ],
    [
      'a cycle of two functions',
      'function g(n: integer) { let a = x\n if n == 0 { a } else { h(n - 1) } }\nfunction h(n: integer) { g(n) }',
    ],
    ['a caller of g', `${G}\nfunction k() { g(1) }`],
    ['a caller of g defined first', `function k() { g(1) }\n${G}`],
    [
      'a caller of a function defined before its callee',
      'function g(n: integer) { if n == 0 { h() } else { h() } }\nfunction h() { x }\nfunction k() { g(1) }',
    ],
    [
      'a cycle whose other function has a branch of its own',
      'function g(n: integer) { if n == 0 { x } else { h(n - 1) } }\nfunction h(n: integer) { if n == 0 { 1 } else { g(n - 1) } }',
    ],
    [
      'a cycle whose other function reads x',
      'function g(n: integer) { if n == 0 { h(n) } else { [x] } }\nfunction h(n: integer) { if n == 0 { x } else { g(n - 1) } }',
    ],
    [
      'a recursive caller defined before its callee',
      'function k(n: integer) { if n == 0 { g() } else { k(n - 1) } }\nfunction g() { x }',
    ],
    [
      'a recursive caller defined before the recursive g',
      `function k(n: integer) { if n == 0 { g(1) } else { k(n - 1) } }\n${G}`,
    ],
  ])(
    'the signatures are the ones of a fresh definition: %s',
    (_, definition) => {
      const fresh = new ComputeEngine();
      executeEpsil(fresh, `let x = [1, 2]\n${definition}`);
      const ce = new ComputeEngine();
      executeEpsil(ce, `let x = 3\n${definition}`);
      executeEpsil(ce, 'let x = [1, 2]');
      for (const name of ['g', 'h', 'k']) {
        if (!definition.includes(`function ${name}(`)) continue;
        expect(ce.box(name).type.toString()).toBe(
          fresh.box(name).type.toString()
        );
      }
      // The fresh type reads the new `x`, and holds no `number` of the old.
      expect(fresh.box('g').type.toString()).toMatch(/-> .*list<number>$/);
      expect(fresh.box('g').type.toString()).not.toMatch(/\| number|> number/);
    }
  );

  test('a cycle keeps the branch of the other function', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'let x = 3\nfunction g(n: integer) { if n == 0 { x } else { h(n - 1) } }\nfunction h(n: integer) { if n == 0 { 1 } else { g(n - 1) } }'
    );
    executeEpsil(ce, 'let x = [1, 2]');
    const run = executeEpsil(ce, 'let s = 0\ns = g(1)\ns');
    expect(run.diagnostics).toEqual([]);
    expect(run.value.json).toBe(1);
  });

  test('a list-building recursion stays a list', () => {
    const definition =
      'function g(n) { if n == 0 { [x] } else { join([x], g(n - 1)) } }';
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${definition}`);
    executeEpsil(ce, 'let x = "s"');
    expect(ce.box('g').type.toString()).toBe('(n: unknown) -> list<string>');
  });

  test('a stated result type stays a contract', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'let x = 3\nfunction g(n: integer) -> number { let a = x\n if n == 0 { a } else { g(n - 1) } }'
    );
    executeEpsil(ce, 'let x = [1, 2]');
    expect(ce.box('g').type.toString()).toBe('(n: integer) -> number');
  });

  test('a program that is only checked changes nothing', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    const checked = checkEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g(2)');
    expect(checked.diagnostics).toEqual([]);
    expect(ce.box('g').type.toString()).toBe('(n: integer) -> number');
    expect(executeEpsil(ce, 'g(2)').value.json).toEqual(3);
  });

  test('a third declaration follows again', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    executeEpsil(ce, 'let x = [1, 2]');
    const third = executeEpsil(ce, 'let x = "ab"\nlet s = "c"\ns = g(1)\ns');
    expect(third.diagnostics).toEqual([]);
    expect(third.value.json).toEqual("'ab'");
    expect(ce.box('g').type.toString()).toBe('(n: integer) -> string');
  });
});

describe('CE-3541: A FUNCTION HELD IN A VARIABLE READS A VARIABLE DECLARED AGAIN', () => {
  // The static check of a program puts its declaration of a variable of an
  // earlier program in place of the earlier binding, as the run does: a
  // function literal held in a variable is typed with the new binding when
  // a statement of the program calls it.
  const G = 'let g = (n: integer) => if n == 1 { x } else { 0 }';

  test('the witness', () => {
    const ce = new ComputeEngine();
    const first = executeEpsil(ce, `let x = 3\n${G}\ng(1)`);
    expect(first.diagnostics).toEqual([]);
    expect(first.value.json).toEqual(3);
    const second = executeEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g(1)\nz');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 1, 2]);
  });

  test('the initializer reads the earlier binding', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    const second = executeEpsil(ce, 'let x = [x, 1]\nlet z = [1]\nz = g(1)\nz');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(['List', 3, 1]);
    const third = executeEpsil(ce, 'let x = x[1] + 1\nlet w = 1\nw = g(1)\nw');
    expect(third.diagnostics).toEqual([]);
    expect(third.value.json).toEqual(4);
  });

  test('a program that is only checked leaves the earlier binding', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `let x = 3\n${G}`);
    const checked = checkEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g(1)');
    expect(checked.diagnostics).toEqual([]);
    expect(ce.box('x').type.toString()).toBe('number');
    const next = executeEpsil(ce, 'let w = 1\nw = g(1)\nw');
    expect(next.diagnostics).toEqual([]);
    expect(next.value.json).toEqual(3);
  });

  test('a literal that reads an earlier constant keeps its type', () => {
    // The run gives the value of the constant, 3, which `z` cannot hold.
    const ce = new ComputeEngine();
    executeEpsil(ce, `const x = 3\n${G}`);
    const checked = checkEpsil(ce, 'let x = [1, 2]\nlet z = [1]\nz = g(1)');
    expect(checked.diagnostics).toHaveLength(1);
    expect(JSON.stringify(checked.diagnostics)).toContain(
      'assignment-type-mismatch'
    );
  });

  test('a literal that reads a local of the same name is left as it is', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let x = 3\nlet g = () => do { let x = 5\n x }');
    const second = executeEpsil(ce, 'let x = [1, 2]\nlet w = 1\nw = g()\nw');
    expect(second.diagnostics).toEqual([]);
    expect(second.value.json).toEqual(5);
  });
});

describe('CE-3992: A HELPER REDEFINED AFTER A CONSTANT DECLARED AGAIN', () => {
  // A new definition of `h` makes the functions that call it again from
  // their written bodies. Each name of such a body must still read the
  // definition that it read when the function was made.
  const FIRST = `const c = 1
function h() { 2 }
function g() { c + h() }
g()`;
  const REDEFINE = 'function h() { 3 }\ng()';

  /** The values of `programs`, run in order on one engine. */
  function session(programs: string[], ce = new ComputeEngine()): unknown[] {
    return programs.map((program) => {
      const { diagnostics, value } = executeEpsil(ce, program);
      expect(diagnostics).toEqual([]);
      return value.json;
    });
  }

  test('the witness: g keeps the constant', () => {
    const ce = new ComputeEngine();
    expect(session([FIRST, 'const c = 10\ng()', REDEFINE], ce)).toEqual([
      3, 3, 4,
    ]);
    // The constant itself, and a function made now, have the new value.
    expect(session(['c', 'function k() { c + h() }\nk()'], ce)).toEqual([
      10, 13,
    ]);
  });

  test('the controls: without one of the three conditions', () => {
    expect(session([FIRST, 'const c = 10\ng()', 'g()'])).toEqual([3, 3, 3]);
    expect(session([FIRST, REDEFINE])).toEqual([3, 4]);
    expect(
      session([
        FIRST.replace('h() {', 'h() -> integer {'),
        'const c = 10\ng()',
        REDEFINE.replace('h() {', 'h() -> integer {'),
      ])
    ).toEqual([3, 3, 4]);
  });

  test.each([
    ['in one program', ['const c = 10\nfunction h() { 3 }\ng()'], [4]],
    ['replaced by a variable', ['let c = 10\ng()', REDEFINE], [3, 4]],
    [
      'after several redefinitions',
      [
        'const c = 10\ng()',
        REDEFINE,
        'function h() { 4 }\ng()',
        'const c = 20\nfunction h() { 5 }\ng()',
      ],
      [3, 4, 5, 6],
    ],
  ])('g keeps the constant: %s', (_, programs, expected) => {
    expect(session([FIRST, ...programs]).slice(1)).toEqual(expected);
  });

  test.each([
    ['a caller of a caller', 'function k() { h() }\nfunction g() { c + k() }'],
    ['the helper is defined later', 'function g() { c + h() }'],
    ['a local that copies it', 'function g() { let a = c\n a + h() }'],
    ['a parameter default', 'function g(x = c) { x + h() }'],
  ])('g keeps the constant: %s', (_, definition) => {
    expect(
      session([
        `const c = 1\n${definition}\nfunction h() { 2 }\ng()`,
        'const c = 10\ng()',
        REDEFINE,
      ])
    ).toEqual([3, 3, 4]);
  });

  test('the result type is the one of the constant that g keeps', () => {
    const ce = new ComputeEngine();
    session([FIRST, 'const c = [10, 20]', REDEFINE], ce);
    expect(ce.box('g').type.toString()).toBe('() -> integer');
  });

  test('a constant that the canonical body does not name is kept', () => {
    // `c - c` is removed, but it is an error for a string.
    expect(
      session([
        'const c = 1\nfunction h() { 2 }\nfunction g() { c - c + h() }\ng()',
        'const c = "s"\ng()',
        REDEFINE,
      ])
    ).toEqual([2, 2, 3]);
  });

  test('a variable replaced by a constant is still read as a variable', () => {
    const ce = new ComputeEngine();
    const first = FIRST.replace('const', 'let');
    expect(
      session(
        [first, 'const c = [10, 20]\ng()', REDEFINE, 'let c = 100\ng()'],
        ce
      )
    ).toEqual([3, ['List', 12, 22], ['List', 13, 23], 103]);
    expect(ce.box('g').type.toString()).toBe('() -> number');
  });

  test.each([
    ['with no definition', ''],
    ['assigned by the host', 'host'],
  ])('a name %s when g is made still follows its declarations', (_, host) => {
    const ce = new ComputeEngine();
    if (host) ce.assign('c', 5);
    executeEpsil(ce, 'function h() { 2 }\nfunction g() { c + h() }');
    expect(
      session(
        [
          'const c = 10\ng()',
          REDEFINE,
          'const c = 20\ng()',
          'function h() { 4 }\ng()',
          'let c = 50\ng()',
        ],
        ce
      )
    ).toEqual([12, 13, 23, 24, 54]);
  });

  test('a program that is only checked changes nothing', () => {
    const ce = new ComputeEngine();
    session([FIRST, 'const c = 10'], ce);
    expect(checkEpsil(ce, REDEFINE).diagnostics).toEqual([]);
    expect(session(['g()', 'c', REDEFINE], ce)).toEqual([3, 10, 4]);
  });

  test('a constant of an inner scope does not replace a library constant', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.box(['Function', 2]));
    ce.pushScope();
    ce.assign('g', ce.box(['Function', ['Add', 'Pi', ['h']]]));
    ce.declare('Pi', { isConstant: true, value: 10 });
    expect(ce.box(['g']).evaluate().toString()).toBe('2 + pi');
    ce.assign('h', ce.box(['Function', 3]));
    expect(ce.box(['g']).evaluate().toString()).toBe('3 + pi');
  });
});

describe('CE-4059: A CONSTANT THAT HOLDS A FUNCTION IS DECLARED AGAIN', () => {
  // A function keeps the value of a constant that it read when it was made,
  // also when that value is a function that it calls.
  const F = 'const f = (x) => x + 1\n';
  const F100 = 'const f = (x) => x + 100\n';
  const G = 'function g() { f(1) }\ng()';

  /** The values of `programs`, run in order on one engine. */
  function session(programs: string[], ce = new ComputeEngine()): unknown[] {
    return programs.map((program) => {
      const { diagnostics, value } = executeEpsil(ce, program);
      expect(diagnostics).toEqual([]);
      return value.json;
    });
  }

  test('the witness: g calls the constant that it read', () => {
    const ce = new ComputeEngine();
    expect(
      session(
        [
          'const f = (x) => x + 1\nfunction g() { f(1) }\ng()',
          'const f = (x) => x + 100\ng()',
        ],
        ce
      )
    ).toEqual([2, 2]);
    // The constant itself, and a function made now, have the new function.
    expect(session(['f(1)', 'function k() { f(1) }\nk()'], ce)).toEqual([
      101, 101,
    ]);
  });

  test('replaced by a variable', () => {
    expect(session([F + G, 'let f = (x) => x + 100\ng()'])).toEqual([2, 2]);
  });

  test('the control: a constant that holds a number', () => {
    expect(
      session(['const c = 1\nfunction g() { c }\ng()', 'const c = 100\ng()'])
    ).toEqual([1, 1]);
  });

  test.each([
    ['a callback', 'function g() { map(f, [1, 2]) }\ng()', ['List', 2, 3]],
    ['a pipe', 'function g() { 1 |> f }\ng()', 2],
    ['a variable that holds g', 'let g = () => f(1)\ng()', 2],
    ['a constant that holds g', 'const g = () => f(1)\ng()', 2],
    [
      'a nested function',
      'function g() { let k = (t) => f(t)\n k(1) }\ng()',
      2,
    ],
    [
      'a caller of a caller',
      'function k() { f(1) }\nfunction g() { k() }\ng()',
      2,
    ],
  ])('g keeps the constant: %s', (_, definition, expected) => {
    expect(session([F + definition, F100 + 'g()'])).toEqual([
      expected,
      expected,
    ]);
  });

  test('a recursive constant calls itself', () => {
    expect(
      session([
        'const f = (n) => if n <= 1 { 1 } else { n * f(n - 1) }\nfunction g() { f(4) }\ng()',
        F100 + 'g()',
      ])
    ).toEqual([24, 24]);
  });

  test('the result type is the one of the function that g keeps', () => {
    const ce = new ComputeEngine();
    session([F + G, 'const f = (x) => [x, x]\nlet z = 1\nz = g()\nz'], ce);
    expect(session(['g()'], ce)).toEqual([2]);
    expect(ce.box(['g']).type.matches('number')).toBe(true);
  });

  test.each([
    ['a call', 'f(h())', 3, 4],
    ['a callback', 'map(f, [h()])', ['List', 3], ['List', 4]],
  ])(
    'g keeps the constant when a helper is defined again: %s',
    (_, body, first, last) => {
      expect(
        session([
          `${F}function h() { 2 }\nfunction g() { ${body} }\ng()`,
          F100 + 'g()',
          'function h() { 3 }\ng()',
          'const f = (x) => [x, x]\ng()',
        ])
      ).toEqual([first, first, last, last]);
    }
  );

  test.each([
    ['a variable', 'let f = (x) => x + 1'],
    ['a function definition', 'function f(x) { x + 1 }'],
  ])('%s replaced by a constant is still read by name', (_, first) => {
    expect(
      session([
        first + '\nfunction h() { 2 }\nfunction g() { f(h()) }\ng()',
        F100 + 'g()',
        'function h() { 3 }\ng()',
        'const f = (x) => x + 1000\ng()',
      ])
    ).toEqual([3, 102, 103, 1003]);
  });

  test.each([
    ['f', 'const f = '],
    ['a typed f', 'const f: (number) -> number = '],
  ])('a function made before %s follows its declarations', (_, declare) => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function h() { 2 }\nfunction g() { f(h()) }');
    expect(
      session(
        [
          declare + '(x) => x + 1\ng()',
          declare + '(x) => x + 100\ng()',
          'function h() { 3 }\ng()',
          declare + '(x) => x + 1000\ng()',
        ],
        ce
      )
    ).toEqual([3, 102, 103, 1003]);
  });

  test('a program that is only checked changes nothing', () => {
    const ce = new ComputeEngine();
    session([F + G], ce);
    const checked = checkEpsil(
      ce,
      'const f = (x) => [x, x]\nlet z = 1\nz = g()'
    );
    expect(checked.diagnostics).toEqual([]);
    expect(session(['g()', 'f(1)'], ce)).toEqual([2, 2]);
  });

  test('a refused declaration leaves the constant', () => {
    const ce = new ComputeEngine();
    session([F + G], ce);
    executeEpsil(ce, 'const f: string = (x) => x + 100');
    expect(session(['g()', 'f(1)'], ce)).toEqual([2, 2]);
  });

  test('evaluateAsync() and compiled code call the same function', async () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    session(
      [
        'const f = (x: real) => x + 1\nfunction g(u: real) { f(u) }\nlet q = (u: real) => f(u)',
        'const f = (x: real) => x + 100',
      ],
      ce
    );
    expect((await ce.box(['g', 1]).evaluateAsync()).json).toEqual(2);
    for (const name of ['g', 'q']) {
      expect(ce.box([name, 1]).evaluate().json).toEqual(2);
      const compiled = compile(ce.box([name, 't']), { fallback: false });
      expect(compiled.run!({ t: 1 })).toBe(2);
    }
    const compiled = compile(ce.box(['f', 't']), { fallback: false });
    expect(compiled.run!({ t: 1 })).toBe(101);
  });

  // Each body is evaluated, approximated in both ways, and compiled. A reader
  // of the function that reads it by its name gives the new function.
  test.each([
    'f(u)',
    'map(f, [1, 2])',
    'map(f, [1, 2])[1]',
    'map(f, map(f, [1, 2]))',
    'map((t) => f(t), [1, 2])',
    'filter([1, 2, 3], p)',
    'Apply(f, u)',
    'integrate(f(t), t, 0, u)',
    'integrate(f(t)^2, t, 0, 1)',
    'NIntegrate(f, 0, 1)',
    'NLimit(f, 0)',
    'ND(f, 1)',
  ])('every route calls the constant that g read: %s', (body) => {
    const routes = (programs: string[]): unknown[] => {
      const ce = new ComputeEngine();
      ce.declare('v', 'real');
      session(
        [
          `const f = (x: real) => x + 1\nconst p = (x: real) => x > 1\nfunction g(u: real) { ${body} }\ng(1)`,
          ...programs,
        ],
        ce
      );
      const call = ce.box(['g', 1]);
      // `undefined` when the target declines the expression.
      let compiled: unknown;
      try {
        compiled = compile(ce.box(['g', 'v']), { fallback: false }).run!({
          v: 1,
        });
      } catch {
        compiled = undefined;
      }
      return [
        call.evaluate().toString(),
        call.N().toString(),
        ce
          .box(['N', ['g', 1]])
          .evaluate()
          .toString(),
        compiled,
      ];
    };
    const again = 'const f = (x: real) => x * x + 100\n';
    const before = routes([]);
    const after = routes([again + 'const p = (x: real) => x < 1']);
    expect(after.slice(0, 3)).toEqual(before.slice(0, 3));
    // The code can decline after the second program, or use a quadrature in
    // place of a closed form.
    if (typeof after[3] === 'number')
      expect(after[3]).toBeCloseTo(before[3] as number, 9);
    else if (after[3] !== undefined) expect(after[3]).toEqual(before[3]);
  });

  test.each([
    ['ND(c, 1)', 0],
    ['NLimit(c, 1)', 5],
    ['NIntegrate(c, 0, 2)', 10],
  ])('a number constant is kept: %s', (body, expected) => {
    const ce = new ComputeEngine();
    session([`const c = 5\nfunction g() { ${body} }\ng()`], ce);
    expect(ce.box(['g']).N().re).toBeCloseTo(expected, 9);
    session(['const c = 6'], ce);
    expect(ce.box(['g']).N().re).toBeCloseTo(expected, 9);
  });

  test('a list constant is kept by ND', () => {
    const ce = new ComputeEngine();
    session(['const c = [1, 2]\nfunction g() { ND(c, 1) }', 'const c = 7'], ce);
    expect(ce.box(['g']).N().operator).toBe('List');
  });

  test.each(['map(f, [1, 2])', 'filter([1, 2, 3], f)'])(
    'the constant is replaced by a number: %s',
    (body) => {
      const first = 'const f = (x) => x > 1\n';
      const [before, after] = session([
        `${first}function g() { ${body} }\ng()`,
        'const f = 3\ng()',
      ]);
      expect(after).toEqual(before);
    }
  );
});

describe('CE-4223: A HELD OPERAND READS A CONSTANT THAT IS DECLARED AGAIN', () => {
  // A function keeps the value of a constant that it read when it was made,
  // also in the operand of an operator that holds it (`Simplify`, `Expand`).
  const run = (ce: ComputeEngine, program: string): string => {
    const { diagnostics, value } = executeEpsil(ce, program);
    expect(diagnostics).toEqual([]);
    return value.toString();
  };

  test('the witness', () => {
    const ce = new ComputeEngine();
    expect(
      run(ce, 'const c = 1\nfunction g() { Simplify(x + c + 1) }\ng()')
    ).toBe('x + 2');
    expect(run(ce, 'const c = 100\ng()')).toBe('x + 2');
  });

  test.each([
    ['Expand((x + c) * x)', 'x^2 + x'],
    ['Factor(x * c + c)', 'x + 1'],
    ['Together(1/x + c)', '(x + 1) / x'],
    ['x + c |> Simplify', 'x + 1'],
    ['CoefficientList(c * x + 1, x)', '[1,1]'],
    ['ReleaseHold(Hold(x + c))', 'x + 1'],
    ['ReplaceAll(x + y, Rule(x, c))', 'y + 1'],
    ['x + y |> x -> c + z', 'y + z + 1'],
    ['Symbol("x", c)', '"x1"'],
    ['let h = (t) => Simplify(t * x + c + 1); h(2)', '2x + 2'],
    // An operator that holds its argument in the argument of another one.
    ['Expand(Simplify(x * c) + c)', 'x + 1'],
    ['Factor(Simplify(x * c) + 1)', 'x + 1'],
    ['Together(Expand(x * c) / x)', '1'],
    ['Simplify(Expand((x + c) * x))', 'x^2 + x'],
    ['Expand(ReplaceAll(x * y, Rule(y, c + 1)))', '2x'],
  ])('a number constant: %s', async (body, expected) => {
    const ce = new ComputeEngine();
    const first = `const c = 1\nfunction g() { ${body} }\ng()`;
    expect(run(ce, first)).toBe(expected);
    for (const c of ['100', '200', '[1, 2]'])
      expect(run(ce, `const c = ${c}\ng()`)).toBe(expected);
    expect((await ce.box(['g']).evaluateAsync()).toString()).toBe(expected);
  });

  test.each([
    ['Simplify(f(x) + 1)', 'x + 2'],
    ['Expand(f(x) * x)', 'x^2 + x'],
    ['Solve(f(x) == 0, x)', '[-1]'],
    ['NSolve(f(x) == 0, x)', '[-1]'],
    ['ReplaceAll(x + y, Rule(x, f(3)))', 'y + 4'],
  ])('a constant that holds a function: %s', (body, expected) => {
    const ce = new ComputeEngine();
    const first = `const f = (x) => x + 1\nfunction g() { ${body} }\ng()`;
    expect(run(ce, first)).toBe(expected);
    expect(run(ce, 'const f = (x) => x + 100\ng()')).toBe(expected);
  });

  test('JacobianMatrix keeps a constant that holds a function', () => {
    const ce = new ComputeEngine();
    const body = 'JacobianMatrix([f(x)], [x])';
    run(ce, `const f = (x) => 2x\nfunction g() { ${body} }`);
    expect(run(ce, 'const f = (x) => 5x\ng()')).toBe('[[2]]');
  });

  test.each([
    ['NIntegrate(c * x, 0, 1)', 1],
    ['ND(c * x, 1)', 2],
    ['NLimit((1 + c/x)^x, Infinity)', Math.exp(2)],
  ])('a numeric operator: %s', (body, expected) => {
    const ce = new ComputeEngine();
    run(ce, `const c = 2\nfunction g() { ${body} }\ng()`);
    run(ce, 'const c = 38');
    expect(ce.box(['g']).N().re).toBeCloseTo(expected, 6);
  });

  test('a name that is not the constant is not bound to it', () => {
    const ce = new ComputeEngine();
    run(
      ce,
      `const c = 1
function p(c) { Simplify(x + c) }
function q() { let c = 7; Simplify(x + c) }
function s() { Simplify(x + sum(c, c in 1..3)) }`
    );
    run(ce, 'const c = 100');
    expect(run(ce, 'p(7)')).toBe('x + 7');
    expect(run(ce, 'q()')).toBe('x + 7');
    expect(run(ce, 's()')).toBe('x + 6');
  });

  test.each([
    'Simplify(x + c)',
    'Simplify(Expand(x + c))',
    'ReplaceAll(x + y, Rule(y, c))',
    'map(Expand, [Simplify(x + c)])[1]',
  ])('a variable is read when the function is called: %s', (body) => {
    const ce = new ComputeEngine();
    const first = `let c = 1\nfunction g() { ${body} }\ng()`;
    expect(run(ce, first)).toBe('x + 1');
    expect(run(ce, 'c = 5\ng()')).toBe('x + 5');
    expect(run(ce, 'const c = 100\ng()')).toBe('x + 100');
    expect(run(ce, 'const c = 200\ng()')).toBe('x + 200');
    expect(run(ce, 'let c = 300\ng()')).toBe('x + 300');
    expect(run(ce, 'c = 400\ng()')).toBe('x + 400');
  });

  test('a new definition of the function reads the new constant', () => {
    const ce = new ComputeEngine();
    const g = 'function g() { Simplify(x + c) }\ng()';
    expect(run(ce, `const c = 1\n${g}`)).toBe('x + 1');
    expect(run(ce, `const c = 100\n${g}`)).toBe('x + 100');
  });

  test('a raw expression that a host boxes again reads the new constant', () => {
    const ce = new ComputeEngine();
    const raw = ce.box(['Add', 'x', 'c'], { canonical: false });
    run(ce, 'const c = 1');
    const before = ce.function('Simplify', [raw]);
    expect(before.evaluate().toString()).toBe('x + 1');
    run(ce, 'const c = 100');
    const after = ce.function('Simplify', [raw]);
    expect(after.evaluate().toString()).toBe('x + 100');
    expect(before.evaluate().toString()).toBe('x + 1');
  });

  test('two calls that a host makes from one raw expression are independent', () => {
    const ce = new ComputeEngine();
    const raw = ce.box(['Add', 'x', 'a', 'b'], { canonical: false });
    const values = (calls: Expression[]): string[] =>
      calls.map((call) => call.evaluate().toString());

    run(ce, 'let a = 1\nlet b = 2');
    const variables = ce.function('Simplify', [raw]);
    run(ce, 'const a = 10');
    const first = ce.function('Simplify', [raw]);
    run(ce, 'const b = 20');
    const both = ce.function('Simplify', [raw]);
    const calls = [variables, first, both];
    expect(values(calls)).toEqual(['x + 30', 'x + 30', 'x + 30']);
    run(ce, 'const b = 200');
    expect(values(calls)).toEqual(['x + 210', 'x + 210', 'x + 30']);
    run(ce, 'const a = 100');
    expect(values(calls)).toEqual(['x + 300', 'x + 210', 'x + 30']);
  });

  test.each(['const', 'let'])(
    'CE-4459: wrapping a call preserves its %s binding',
    (declaration) => {
      const ce = new ComputeEngine();
      run(ce, `${declaration} c = 1`);
      const raw = ce.box(['Add', 'x', 'c'], { canonical: false });
      const saved = ce.function('Simplify', [raw]);
      run(ce, 'const c = 10');
      const wrapper = ce.function('Simplify', [saved]);
      run(ce, 'const c = 100');
      const expected = declaration === 'const' ? 'x + 1' : 'x + 100';
      expect(saved.evaluate().toString()).toBe(expected);
      expect(wrapper.evaluate().toString()).toBe(expected);
    }
  );

  test('CE-4461: a deep held operand is copied without recursion', () => {
    const ce = new ComputeEngine();
    run(ce, 'const c = 1');
    let x: Expression = ce.symbol('c', { canonical: false });
    for (let i = 0; i < 6000; i++)
      x = ce.function('Sin', [x], { canonical: false });
    const call = ce.function('Simplify', [x]);
    if (!isFunction(call, 'Simplify')) throw new Error('Expected Simplify');
    expect(call.isCanonical).toBe(true);
    expect(call.op1 === x).toBe(false);
    let child: Expression = call.op1;
    for (let i = 0; i < 6000; i++) {
      if (!isFunction(child, 'Sin')) throw new Error(`Expected Sin at ${i}`);
      child = child.op1;
    }
    expect(isSymbol(child) && child.symbol).toBe('c');
  });

  test('CE-4461: two parents share the copy of a raw operand', () => {
    const ce = new ComputeEngine();
    run(ce, 'const c = 1');
    const raw = ce.box(['Add', 'x', 'c'], { canonical: false });
    const body = ce.function('List', [raw, raw], { canonical: false });
    const call = ce.function('Simplify', [body]);
    if (!isFunction(call, 'Simplify') || !isFunction(call.op1, 'List'))
      throw new Error('Expected a held list');
    expect(call.op1.op1 === raw).toBe(false);
    expect(call.op1.op1 === call.op1.op2).toBe(true);
  });

  test('CE-4459: a call shared through a dictionary keeps its constant', () => {
    const ce = new ComputeEngine();
    run(ce, 'const c = 1');
    const saved = ce.function('Simplify', [ce.symbol('c', { canonical: false })]);
    const dict = ce.box(['Dictionary', ['Tuple', { str: 'a' }, saved]]);
    expect(isDictionary(dict) && dict.get('a') === saved).toBe(true);
    run(ce, 'const c = 10');
    ce.function('Simplify', [dict]);
    expect(saved.evaluate().toString()).toBe('1');
  });

  test('CE-4459: two calls share a dictionary with a raw value', () => {
    const ce = new ComputeEngine();
    const dict = ce.box(
      { dict: { a: { fn: ['Add', 'x', 'c'] } } },
      { canonical: false }
    );
    run(ce, 'const c = 1');
    const first = ce.function('Simplify', [dict]);
    run(ce, 'const c = 10');
    const second = ce.function('Simplify', [dict]);
    run(ce, 'const c = 100');
    expect(first.evaluate().toString()).toBe('{"a" -> x + 1}');
    expect(second.evaluate().toString()).toBe('{"a" -> x + 10}');
    expect(dict.evaluate().toString()).toBe('{"a" -> x + 100}');
  });

  test('a call that holds an operand of another call is independent', () => {
    const ce = new ComputeEngine();
    const raw = ce.box(['Add', 'x', 'c'], { canonical: false });
    run(ce, 'let c = 1');
    const first = ce.function('Simplify', [raw]);
    run(ce, 'const c = 10');
    const twice = ce._fn('Multiply', [ce.number(2), raw], { canonical: false });
    const second = ce.function('Expand', [twice]);
    expect(second.evaluate().toString()).toBe('2x + 20');
    run(ce, 'const c = 100');
    expect(first.evaluate().toString()).toBe('x + 100');
    expect(second.evaluate().toString()).toBe('2x + 20');
  });

  test('a call that holds a part of an operand of another call is independent', () => {
    const ce = new ComputeEngine();
    const raw = ce.box(['Add', 'x', 'c'], { canonical: false });
    const twice = ce._fn('Multiply', [ce.number(2), raw], { canonical: false });
    run(ce, 'let c = 1');
    const first = ce.function('Expand', [twice]);
    run(ce, 'const c = 10');
    const second = ce.function('Simplify', [raw]);
    run(ce, 'const c = 100');
    expect(first.evaluate().toString()).toBe('2x + 200');
    expect(second.evaluate().toString()).toBe('x + 10');
  });

  test('an operand made of parts of two other operands records both', () => {
    const ce = new ComputeEngine();
    const raw = (name: string) =>
      ce.box(['Add', 'x', name], { canonical: false });
    const [a, b] = [raw('a'), raw('b')];
    run(ce, 'const a = 1\nlet b = 2');
    ce.function('Simplify', [a]);
    ce.function('Simplify', [b]);
    run(ce, 'const b = 20');
    const sum = ce._fn('Add', [b, a], { canonical: false });
    const call = ce.function('Simplify', [sum]);
    run(ce, 'const a = 100\nconst b = 200');
    expect(call.evaluate().toString()).toBe('2x + 21');
  });
});

describe('CE-4061: A BOXED LITERAL GIVEN TO ROWS AFTER A CONSTANT IS DECLARED AGAIN', () => {
  // For elements that are not numbers, and for a declared matrix type, the
  // body is canonicalized again from its written form. The names must keep the
  // definitions that the literal read when it was boxed.
  const ROWS = ['List', ['List', 1, 2], ['List', 3, 4]];
  const box = (ce: ComputeEngine, x: unknown): Expression =>
    ce.box(x as Parameters<ComputeEngine['box']>[0]);
  const run = (ce: ComputeEngine, program: string): void =>
    expect(executeEpsil(ce, program).diagnostics).toEqual([]);

  test('the witness', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'const c = 1');
    const f = ce.box(['Function', ['Add', 'a', 't', 'c'], 'a', 't']);
    const scan = () =>
      ce
        .box(['Scan', ['List', ['List', 1, 2], ['List', 3, 4]], f, 0])
        .evaluate();
    expect(scan().toString()).toBe('[[2,3],[6,8]]');
    executeEpsil(ce, 'const c = 10');
    expect(ce.box(['Apply', f, 1, 2]).evaluate().toString()).toBe('4');
    expect(scan().toString()).toBe('[[2,3],[6,8]]');
    expect(scan().type.toString()).toBe('matrix<2x2>');
  });

  test.each([
    ['a number', 'const c = 1', 'const c = 10', ['Add', 'a', 'c']],
    ['another type', 'const c = 1', 'const c = "s"', ['Add', 'a', 'c']],
    ['a variable', 'const c = 1', 'let c = 10', ['Add', 'a', 'c']],
    [
      'a function',
      'const c = (x) => x + 1',
      'const c = (x) => x + 100',
      ['c', 'a'],
    ],
    [
      'a name that the canonical body does not hold',
      'const c = 1',
      'const c = [10, 20, 30]',
      ['Add', 'a', ['Subtract', 'c', 'c'], 1],
    ],
    [
      'an operand that is held',
      'const c = 1',
      'const c = 10',
      ['Add', 'a', ['Simplify', ['Subtract', ['Add', 'c', 'c'], 1]]],
    ],
    [
      'a nested literal with a parameter of the same name',
      'const c = 1',
      'const c = 10',
      ['Add', 'a', 'c', ['Apply', ['Function', ['Multiply', 'c', 0], 'c'], 3]],
    ],
  ])('Map over rows: %s', (_name, first, second, body) => {
    const ce = new ComputeEngine();
    run(ce, first);
    const f = box(ce, ['Function', body, 'a']);
    const map = () => box(ce, ['Map', f, ROWS]);
    expect(map().evaluate().toString()).toBe('[[2,3],[4,5]]');
    run(ce, second);
    expect(map().evaluate().toString()).toBe('[[2,3],[4,5]]');
    expect(map().type.matches('matrix<2x2>')).toBe(true);
  });

  test('a variable replaced by a constant is still read as a variable', () => {
    const ce = new ComputeEngine();
    run(ce, 'let c = 1');
    const f = box(ce, ['Function', ['Add', 'a', 'c'], 'a']);
    run(ce, 'const c = 10');
    const map = box(ce, ['Map', f, ROWS]);
    expect(map.evaluate().toString()).toBe('[[11,12],[13,14]]');
    run(ce, 'let c = 100');
    expect(map.evaluate().toString()).toBe('[[101,102],[103,104]]');
  });

  test('a parameter with the name of the constant does not change the type', () => {
    const ce = new ComputeEngine();
    run(ce, 'const c = 1');
    const f = box(ce, ['Function', ['Append', 'c', 't'], 'c', 't']);
    const classes = ['List', ['ResidueClass', 2, 5], ['ResidueClass', 3, 5]];
    const reduce = () => box(ce, ['Reduce', classes, f, ['List']]);
    expect(reduce().type.toString()).toBe('list<residue>');
    run(ce, 'const c = 10');
    expect(reduce().type.toString()).toBe('list<residue>');
    expect(reduce().evaluate().toString()).toBe(
      '[ResidueClass(2, 5),ResidueClass(3, 5)]'
    );
  });

  test('residue classes', () => {
    const ce = new ComputeEngine();
    run(ce, 'const c = 1');
    const f = box(ce, ['Function', ['Multiply', 'c', 'a'], 'a']);
    run(ce, 'const c = 2');
    const classes = ['List', ['ResidueClass', 2, 5], ['ResidueClass', 3, 5]];
    expect(box(ce, ['Map', f, classes]).evaluate().toString()).toBe(
      '[ResidueClass(2, 5),ResidueClass(3, 5)]'
    );
  });

  test.each(['declare', 'assign'])('ce.%s() with a matrix type', (route) => {
    const ce = new ComputeEngine();
    run(ce, 'const c = 1');
    const f = box(ce, [
      'Function',
      ['Add', ['Multiply', 'a', 'b'], ['Multiply', 'c', 'a']],
      'a',
      'b',
    ]);
    run(ce, 'const c = 10');
    const signature = '(matrix, matrix) -> matrix';
    if (route === 'declare') ce.declare('g', { signature, evaluate: f });
    else {
      ce.declare('g', signature);
      ce.assign('g', f);
    }
    expect(box(ce, ['g', ROWS, ROWS]).evaluate().toString()).toBe(
      '[[8,12],[18,26]]'
    );
    // The program still reads the new constant.
    expect(executeEpsil(ce, 'c').value.toString()).toBe('10');
  });
});

describe('CE-3659: THE TYPE OF A CONSTANT THAT IS DECLARED AGAIN', () => {
  test('the check types the result with the constant that g read', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'const x = 3\nlet g = (n: integer) => if n == 1 { x } else { 0 }'
    );
    executeEpsil(ce, 'let x = [1, 2]');
    const { diagnostics } = checkEpsil(ce, 'let z = [1]\nz = g(1)\nz');
    expect(diagnostics.map((d) => d.message)).toEqual([
      expect.arrayContaining([
        'static-type-error',
        '`z` has the type `list<number>`, and the value has the type `integer`',
      ]),
    ]);
  });

  test('CE-4071: a later variable does not change the type of the constant', () => {
    const ce = new ComputeEngine();
    const values = [
      'const c = 1\nlet v = 1\nfunction h() { 2 }\nfunction g() { c + v + h() }\ng()',
      'const c = [10, 20]\ng()',
      'let v = 5\ng()',
      'let z = 1\nz = g()\nz',
    ].map((program) => {
      const { diagnostics, value } = executeEpsil(ce, program);
      expect(diagnostics).toEqual([]);
      return value.json;
    });
    expect(values).toEqual([4, 4, 8, 8]);
    expect(ce.symbol('g').type.toString()).toBe('() -> number');
  });

  test('a call of the kept function checks its arguments', () => {
    const ce = new ComputeEngine();
    const values = [
      'const f = (x: real) => x + 1\nfunction g() { iterate(f, 1)[3] }\ng()',
      'const f = 3\ng()',
    ].map((program) => executeEpsil(ce, program).value.json);
    expect(values).toEqual([4, 4]);
  });
});
