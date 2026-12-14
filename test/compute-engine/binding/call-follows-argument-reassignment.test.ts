/**
 * The argument check of a function call reads the value that an argument
 * symbol holds when the call is boxed: with `d: (integer) -> integer` and
 * `n := 1.5`, `d(n)` is an `incompatible-type` error. A later assignment can
 * change that value, so the call keeps its operands (`_refusedOps`) and is
 * checked again when it is evaluated (`_recheckedCall()`): after `n := 2`,
 * the same boxed `d(n)` is `4`, as a call boxed after the assignment.
 *
 * A refusal that the callee makes on the value of an argument symbol is
 * checked again for a declared function that holds a literal, for a
 * declared operator (with or without a `canonical` handler), for a library
 * operator checked by its signature (`Sin`), for a user function and for a
 * function literal applied to the symbol, at any depth of the expression.
 * The type and the validity of the boxed call are those of the call as it
 * was boxed; for a user function, the type follows a replacement of the
 * callee or of a callee in an operand, not an assignment to the argument
 * symbol.
 *
 * The numeric check of arithmetic (`n - 1`, `Sqrt(n)`, `Lb(n)`) puts an
 * error in place of the operand it refuses, and can rewrite the operator or
 * flatten a nested sum. An error that it makes for an operand that reads
 * the value of a symbol is recorded (`valueRefusalOperand()`), and the
 * evaluation boxes the expression again with the operand in its place
 * (CE-2465). An error that the program wrote, or that an evaluation gave,
 * stays an error.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';
import type { Expression } from '../../../src/compute-engine/global-types';

function value(e: Expression): string {
  return e.evaluate().toString();
}

/** An engine with `d: (integer) -> integer` that holds `k ↦ 2k`. */
function engineWithD(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('d', '(integer) -> integer');
  ce.assign('d', ce.expr(['Function', ['Multiply', 2, 'k'], 'k']));
  return ce;
}

describe('A REFUSED CALL IS CHECKED AGAIN AFTER AN ARGUMENT IS ASSIGNED', () => {
  test('a declared function, a scalar argument', async () => {
    const ce = engineWithD();
    ce.assign('n', 1.5);
    const call = ce.expr(['d', 'n']);
    expect(call.isValid).toBe(false);
    expect(value(call)).toBe(
      `Error(ErrorCode("incompatible-type", "integer", "real"), n)`
    );

    ce.assign('n', 2);
    expect(value(call)).toBe('4');
    expect((await call.evaluateAsync()).toString()).toBe('4');
    expect(value(ce.expr(['d', 'n']))).toBe('4');
    // The type does not depend on the value of a symbol: it is the type of
    // the call as it was boxed.
    expect(call.type.toString()).toBe('error');

    // A value of the wrong type again: the call is refused again.
    ce.assign('n', 1.5);
    expect(value(call)).toBe(
      `Error(ErrorCode("incompatible-type", "integer", "real"), n)`
    );
  });

  test('a declared function, a named argument', () => {
    const ce = new ComputeEngine();
    ce.declare('d', '(k: integer) -> integer');
    ce.assign('d', ce.expr(['Function', ['Multiply', 2, 'k'], 'k']));
    ce.assign('n', 1.5);
    const call = ce.expr(['d', ['NamedArgument', { str: 'k' }, 'n']]);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 2);
    expect(value(call)).toBe('4');
  });

  test('a symbol declared `real`', () => {
    const ce = engineWithD();
    ce.declare('w', 'real');
    ce.assign('w', 1.5);
    const call = ce.expr(['d', 'w']);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('w', 3);
    expect(value(call)).toBe('6');
  });

  test('a tuple parameter', () => {
    const ce = new ComputeEngine();
    ce.declare('K', '(tuple<integer, integer>) -> integer');
    ce.assign('K', ce.expr(['Function', 1, 'p']));
    ce.assign('r', ce.expr(['Tuple', 1.5, 2]));
    const call = ce.expr(['K', 'r']);
    expect(value(call)).toBe(
      `Error(ErrorCode("incompatible-type", "tuple<integer, integer>", "tuple<real, integer>"), r)`
    );
    ce.assign('r', ce.expr(['Tuple', 1, 2]));
    expect(value(call)).toBe('1');
  });

  test('a list parameter, a symbol that holds a list of strings', () => {
    const ce = new ComputeEngine();
    ce.declare('L', '(list<integer>) -> integer');
    ce.assign('L', ce.expr(['Function', 1, 'p']));
    ce.assign('s', ce.expr(['List', "'a'", "'b'"]));
    const call = ce.expr(['L', 's']);
    expect(value(call)).toBe(
      `Error(ErrorCode("incompatible-type", "list<integer>", "list<string^2>"), s)`
    );
    ce.assign('s', ce.expr(['List', 1, 2]));
    expect(value(call)).toBe('1');
  });

  test('a declared operator', () => {
    const ce = new ComputeEngine();
    ce.declare('f', {
      signature: '(integer) -> integer',
      evaluate: ([x]) => ce.number(2 * x.re),
    });
    ce.assign('n', 1.5);
    const call = ce.expr(['f', 'n']);
    expect(call.isValid).toBe(false);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 2);
    expect(value(call)).toBe('4');
  });

  test('a user function', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.expr(['Function', ['Multiply', 2, 'x'], ['Typed', 'x', 'integer']])
    );
    ce.assign('m', 1.5);
    const call = ce.expr(['g', 'm']);
    expect(call.isValid).toBe(false);
    expect(call.type.toString()).toBe('error');
    expect(ce.expr(['Add', ['g', 'm'], 1]).type.toString()).toBe('error');
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('m', 3);
    expect(value(call)).toBe('6');
    // The type is the type of the call as it was boxed while the callee
    // does not change.
    expect(call.type.toString()).toBe('error');

    // The callee is replaced: the type is the type of the call boxed
    // against the new function.
    ce.assign('m', 1.5);
    ce.assign('g', ce.expr(['Function', ['Multiply', 2, 'x'], 'x']));
    expect(call.type.toString()).toBe('number');
    expect(value(call)).toBe('3');
  });

  test('a user function, the callee of a call in the operand is replaced', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.expr(['Function', ['Multiply', 2, 'x'], ['Typed', 'x', 'integer']])
    );
    ce.assign('h', ce.expr(['Function', { str: 'a' }, 'u']));
    const call = ce.expr(['g', ['h', 1]]);
    expect(call.isValid).toBe(false);
    expect(call.type.toString()).toBe('error');
    ce.assign('h', ce.expr(['Function', 1, 'u']));
    expect(value(call)).toBe('2');
    expect(call.type.toString()).toBe('integer');
  });

  test('a user function, the callee of a call in a dictionary operand is replaced', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.expr([
        'Function',
        ['Length', 'd'],
        ['Typed', 'd', 'dictionary<integer>'],
      ])
    );
    ce.assign('h', ce.expr(['Function', { str: 'a' }, 'u']));
    const call = ce.expr([
      'g',
      ['Dictionary', ['Tuple', { str: 'a' }, ['h', 1]]],
    ]);
    expect(call.type.toString()).toBe('error');
    ce.assign('h', ce.expr(['Function', 1, 'u']));
    expect(value(call)).toBe('1');
    expect(call.type.toString()).toBe('integer | signed_infinity');
  });

  test('a user function, a declared `function` in the operand is reassigned', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.expr(['Function', ['Multiply', 2, 'x'], ['Typed', 'x', 'integer']])
    );
    ce.declare('h', 'function');
    ce.assign('h', ce.expr(['Function', { str: 'a' }, 'u']));
    const call = ce.expr(['g', ['h', 1]]);
    expect(call.type.toString()).toBe('error');
    ce.assign('h', ce.expr(['Function', 3, 'u']));
    expect(value(call)).toBe('6');
    expect(call.type.toString()).toBe('integer');
  });

  test('a user function, a held record at a dictionary parameter', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'g',
      ce.expr([
        'Function',
        ['Length', 'd'],
        ['Typed', 'd', 'dictionary<integer>'],
      ])
    );
    ce.declare('s', 'record{a: integer, b: string?}');
    ce.assign(
      's',
      ce.expr([
        'Dictionary',
        ['Tuple', { str: 'a' }, 1],
        ['Tuple', { str: 'b' }, { str: 'x' }],
      ])
    );
    const call = ce.expr(['g', 's']);
    expect(call.isValid).toBe(false);
    expect(call.type.toString()).toBe('error');
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('a declared operator with a `canonical` handler', () => {
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(integer) -> integer',
      canonical: (ops) => ce._fn('h', ops),
      evaluate: ([x]) => ce.number(2 * x.re),
    });
    ce.assign('n', 1.5);
    const call = ce.expr(['h', 'n']);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 3);
    expect(value(call)).toBe('6');
  });

  test('a library operator checked by its signature', () => {
    const ce = new ComputeEngine();
    ce.assign('s', ce.expr({ str: 'abc' }));
    const sin = ce.expr(['Sin', 's']);
    expect(value(sin)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('s', 0);
    expect(value(sin)).toBe('0');
  });

  test('a symbol in a dictionary argument', () => {
    const ce = new ComputeEngine();
    ce.declare('D', '(dictionary<integer>) -> integer');
    ce.assign('D', ce.expr(['Function', 1, 'p']));
    ce.assign('n', ce.expr({ str: 'abc' }));
    const call = ce.expr(['D', ['Dictionary', ['KeyValuePair', "'a'", 'n']]]);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 2);
    expect(value(call)).toBe('1');
  });

  test('an error passed as an operand stays an error', () => {
    const ce = engineWithD();
    ce.assign('n', 1.5);
    const err = ce.expr(['d', 'n']).evaluate();
    // The error of a call boxed, not evaluated, and taken apart.
    const boxedCall = ce.expr(['d', 'n']);
    if (!isFunction(boxedCall)) throw new Error('not a call');
    const boxedErr = boxedCall.ops[0];
    const exprs = [
      ce.function('Add', [err, ce.One]),
      ce.function('Subtract', [ce.One, err]),
      ce.function('Sqrt', [err]),
      ce.function('d', [err]),
      ce.function('Add', [boxedErr, ce.One]),
      ce.function('Multiply', [
        ce.function('Multiply', [boxedErr, ce.number(2)]),
        ce.number(3),
      ]),
      ce.function('Subtract', [ce.One, ce.function('Negate', [boxedErr])]),
    ];
    for (const e of exprs)
      expect(value(e)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 2);
    for (const e of exprs)
      expect(value(e)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('an error that reads no variable is not checked again', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 3);
    const sum = ce.expr(['Add', 'x', ['Error', "'missing'"]]);
    expect(
      (sum as unknown as { _refusedOps?: unknown })._refusedOps
    ).toBeUndefined();
  });

  test('a function literal applied to the symbol', () => {
    const ce = new ComputeEngine();
    ce.assign('n', 1.5);
    const call = ce.expr([
      'Apply',
      ['Function', ['Multiply', 2, 'x'], ['Typed', 'x', 'integer']],
      'n',
    ]);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 2);
    expect(value(call)).toBe('4');
  });

  test('a refused call in an operand', () => {
    const ce = engineWithD();
    ce.assign('n', 1.5);
    const sum = ce.expr(['Add', ['d', 'n'], 1]);
    expect(value(sum)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 2);
    expect(value(sum)).toBe('5');
  });

  test('a call boxed with a value of the right type, then refused', () => {
    const ce = engineWithD();
    ce.assign('n', 2);
    const call = ce.expr(['d', 'n']);
    expect(value(call)).toBe('4');
    ce.assign('n', 1.5);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('a literal argument is not checked again', () => {
    const ce = engineWithD();
    const call = ce.expr(['d', 1.5]);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });
});

describe('ARITHMETIC IS CHECKED AGAIN AFTER AN OPERAND IS ASSIGNED (CE-2465)', () => {
  test('the numeric check of arithmetic', async () => {
    const ce = new ComputeEngine();
    ce.assign('n', ce.expr({ str: 'abc' }));
    const exprs = [
      ce.parse('n-1'),
      ce.parse('1-n'),
      ce.expr(['Sqrt', 'n']),
      ce.expr(['Add', 'n', ['Add', 'n', 1]]),
      ce.expr(['Lb', 'n']),
      ce.expr(['Multiply', ['Multiply', 'n', 2], 3]),
      ce.parse('2n+\\sqrt{n}'),
      ce.expr(['Add', ['Add', 'n', 1]]),
      ce.parse('n-(n+1)'),
      ce.parse('1-(n+1)'),
    ];
    for (const e of exprs) {
      expect(e.isValid).toBe(false);
      expect(value(e)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    }

    ce.assign('n', 4);
    expect(exprs.map(value)).toEqual([
      '3',
      '-3',
      '2',
      '9',
      '2',
      '24',
      '10',
      '5',
      '-1',
      '-4',
    ]);
    expect((await exprs[2].evaluateAsync()).toString()).toBe('2');
    expect(exprs[2].N().toString()).toBe('2');
    // The type does not depend on the value of a symbol: it is the type of
    // the expression as it was boxed.
    expect(exprs[2].type.toString()).toBe('error');

    // A string again: the operand is refused again.
    ce.assign('n', ce.expr({ str: 'xyz' }));
    for (const e of exprs)
      expect(value(e)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('an error written or given by an evaluation stays an error', () => {
    const ce = new ComputeEngine();
    ce.assign('n', ce.expr({ str: 'abc' }));
    const err = ce.expr(['Sqrt', 'n']).evaluate();
    // The error of an expression boxed, not evaluated, and taken apart.
    const sqrt = ce.expr(['Sqrt', 'n']);
    if (!isFunction(sqrt)) throw new Error('not a call');
    const boxedErr = sqrt.ops[0];
    const sum = ce.expr(['Add', 'n', 1]);
    if (!isFunction(sum)) throw new Error('not a sum');
    // The value of an expression that the canonical form reduces to the
    // error itself.
    const bare = ce.expr(['Subtract', 'n', 0]);
    const exprs = [
      ce.function('Sqrt', [bare]),
      ce.function('Multiply', [bare, ce.number(7)]),
      ce.function('Add', [boxedErr, ce.One]),
      ce.function('Sqrt', [boxedErr]),
      // The operands of a sum, taken apart and given to another sum.
      ce.function('Add', [...sum.ops, ce.One]),
      ce.function('Add', [err, ce.One]),
      ce.expr([
        'Add',
        [
          'Error',
          ['ErrorCode', "'incompatible-type'", "'number'", "'string'"],
          'n',
        ],
        1,
      ]),
    ];
    ce.assign('n', 4);
    for (const e of exprs)
      expect(value(e)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('a scope that declares another operator of the same name', () => {
    const ce = new ComputeEngine();
    ce.assign('n', ce.expr({ str: 'abc' }));
    const sqrt = ce.expr(['Sqrt', 'n']);
    ce.assign('n', 4);
    ce.pushScope();
    ce.declare('Sqrt', {
      signature: '(number) -> number',
      evaluate: () => ce.number(99),
    });
    expect(value(sqrt)).toBe('2');
    ce.popScope();
  });

  test('a literal string beside an assigned symbol stays an error', () => {
    const ce = new ComputeEngine();
    ce.assign('n', ce.expr({ str: 'abc' }));
    const sum = ce.expr(['Add', { str: 'abc' }, 'n']);
    expect(value(sum)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 4);
    expect(value(sum)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });
});
