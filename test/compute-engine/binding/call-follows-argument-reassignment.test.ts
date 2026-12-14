// Boxing freezes argument errors. Replacing a callee can change its signature.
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

describe('BOXED ARGUMENT ERRORS SURVIVE REASSIGNMENT', () => {
  test('CE-2465 rejects an incompatible write before changing n', () => {
    const ce = new ComputeEngine();
    ce.assign('n', ce.string('abc'));
    const e = ce.parse('n-1');
    expect(() => ce.assign('n', 4)).toThrow(/not compatible/);
    expect(value(ce.expr(['Assign', 'n', 4]))).toMatch(/incompatible-type/);
    expect(ce.expr('n').type.toString()).toBe('string');
    expect(ce.expr('n').evaluate().isSame(ce.string('abc'))).toBe(true);
    expect(e.isValid).toBe(false);
    expect(value(e)).toMatch(/incompatible-type/);
  });

  test('CE-2465 checks the original input again only when reboxed', async () => {
    const ce = new ComputeEngine();
    ce.declare('n', 'string | number');
    ce.assign('n', ce.string('abc'));
    const box = () => [
      ce.parse('n-1'),
      ce.parse('1-n'),
      ce.expr(['Sqrt', 'n']),
      ce.expr(['Add', 'n', ['Add', 'n', 1]]),
      ce.expr(['Lb', 'n']),
    ];
    const original = box();
    ce.assign('n', 4);
    for (const e of original) {
      expect(e.isValid).toBe(false);
      expect(value(e)).toMatch(/incompatible-type/);
      expect(e.N().toString()).toBe(value(e));
      expect((await e.evaluateAsync()).toString()).toBe(value(e));
    }
    expect(box().map(value)).toEqual(['3', '-3', '2', '9', '2']);
  });

  test('a declared function, a scalar argument', async () => {
    const ce = engineWithD();
    ce.assign('n', 1.5);
    const call = ce.expr(['d', 'n']);
    expect(call.isValid).toBe(false);
    expect(value(call)).toBe(
      `Error(ErrorCode("incompatible-type", "integer", "real"), n)`
    );

    ce.assign('n', 2);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    expect((await call.evaluateAsync()).toString()).toBe(value(call));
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
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('a symbol declared `real`', () => {
    const ce = engineWithD();
    ce.declare('w', 'real');
    ce.assign('w', 1.5);
    const call = ce.expr(['d', 'w']);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('w', 3);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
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
    expect(value(call)).toMatch(/^Error/);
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
    expect(() => ce.assign('s', ce.expr(['List', 1, 2]))).toThrow(
      /not compatible/
    );
    expect(value(call)).toMatch(/^Error/);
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
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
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
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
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
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('a library operator checked by its signature', () => {
    const ce = new ComputeEngine();
    ce.assign('s', ce.expr({ str: 'abc' }));
    const sin = ce.expr(['Sin', 's']);
    expect(value(sin)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    expect(() => ce.assign('s', 0)).toThrow(/not compatible/);
    expect(value(sin)).toMatch(/^Error/);
  });

  test('a symbol in a dictionary argument', () => {
    const ce = new ComputeEngine();
    ce.declare('D', '(dictionary<integer>) -> integer');
    ce.assign('D', ce.expr(['Function', 1, 'p']));
    ce.assign('n', ce.expr({ str: 'abc' }));
    const call = ce.expr(['D', ['Dictionary', ['KeyValuePair', "'a'", 'n']]]);
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    expect(() => ce.assign('n', 2)).toThrow(/not compatible/);
    expect(value(call)).toMatch(/^Error/);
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
    expect(value(call)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
  });

  test('a refused call in an operand', () => {
    const ce = engineWithD();
    ce.assign('n', 1.5);
    const sum = ce.expr(['Add', ['d', 'n'], 1]);
    expect(value(sum)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
    ce.assign('n', 2);
    expect(value(sum)).toMatch(/^Error\(ErrorCode\("incompatible-type"/);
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
