/**
 * The type of a literal list reads a free symbol, and an arithmetic cell
 * over free symbols, as a number: `[u, v]` is typed `vector<2>`.
 *
 * - A free symbol that is an element is NOT inferred as a number: the list
 *   does not require a number, and `[p, q]` can be a list of propositions.
 *   Boxing `[p, q]` made a later `p ∧ q` an `incompatible-type` error.
 *   ROADMAP CE-663 (user decision 2026-10-30, GitHub issue #485), which
 *   reversed option (a) of CE-39.4. With `L := [u, v]`, `At(L, 1)` is typed
 *   `number` and its value `u` is typed `unknown`.
 * - A matrix operator applied to the literal requires numbers, and it infers
 *   the free symbols of the literal as numbers (the `inferOperandTypes`
 *   handler of `List`). The value of `PseudoInverse([[x, y], [z, w]])` is a
 *   matrix.
 * - The free symbols of an arithmetic cell (built with `.neg()` or `.add()`,
 *   which do not infer their operands) are inferred as numbers: the
 *   operator requires a number. ROADMAP CE-39.6 (user decision 2026-10-25,
 *   option (a)).
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

function check(expr: Expression): { type: string; valueType: string } {
  const value = expr.evaluate();
  expect(value.type.matches(expr.type)).toBe(true);
  return { type: expr.type.toString(), valueType: value.type.toString() };
}

describe('CE-663: A LITERAL LIST DOES NOT INFER ITS FREE SYMBOLS', () => {
  test('At of a list of free symbols', () => {
    ce.assign('L', ce.box(['List', 'u', 'v']));
    expect(ce.box('u').type.toString()).toBe('unknown');
    const at = ce.box(['At', 'L', 1]);
    expect(at.type.toString()).toBe('number');
    expect(at.evaluate().type.toString()).toBe('unknown');
  });

  test('the parse route does not infer the free symbols either', () => {
    expect(ce.parse('[a, b]').type.toString()).toBe('vector<2>');
    expect(ce.box('a').type.toString()).toBe('unknown');
  });

  test('a boxed list does not make a later boolean use an error', () => {
    // GitHub issue #485.
    ce.infer([ce.box(['List', 'p', 'q'])]);
    expect(ce.box('p').type.toString()).toBe('unknown');
    const and = ce.box(['And', 'p', 'q']);
    expect(and.evaluate().json).toEqual(['And', 'p', 'q']);
    expect(and.op1.type.toString()).toBe('boolean');
  });

  test('a use that requires a number still infers the symbol', () => {
    ce.infer([ce.box(['List', 'p', 'q']), ce.box(['Add', 'p', 1])]);
    expect(ce.box('p').type.toString()).toBe('number');
    expect(ce.box('q').type.toString()).toBe('unknown');
  });

  test('a symbol with a type keeps it', () => {
    const list = ce.box(['List', 'A', ['And', 'A', 'B']]);
    expect(list.type.toString()).toBe('list<boolean^2>');
    expect(list.op1.type.toString()).toBe('boolean');
  });

  test('a cell that blocks the number reading leaves the symbols unknown', () => {
    const list = ce.box(['List', 'w', ['f', 'z']]);
    expect(list.type.toString()).toBe('list<unknown>');
    expect(ce.box('w').type.toString()).toBe('unknown');
  });
});

describe('CE-39.6: ARITHMETIC CELLS OVER FREE SYMBOLS', () => {
  test('cells built with .neg() and .add() are numbers', () => {
    const n = ce.box('t').neg();
    const s = ce.box('h').add(ce.box('g'));
    expect(n.type.toString()).toBe('unknown');
    const list = ce.function('List', [n, s]);
    expect(list.type.toString()).toBe('vector<2>');
    expect(n.type.toString()).toBe('number');
    expect(s.type.toString()).toBe('number');
    expect(check(ce.box(['At', list, 1]))).toEqual({
      type: 'number',
      valueType: 'number',
    });
  });

  test('a sum of a free symbol that can broadcast is a number (CE-2501)', () => {
    // `.add()` of an operand of type `unknown` gives the type of a sum that
    // can broadcast, not `unknown`.
    const s = ce.box('t').neg().add(ce.number(2));
    expect(s.type.toString()).not.toBe('unknown');
    expect(s.type.matches('number')).toBe(false);
    const list = ce.function('List', [
      ce.function('List', [s, ce.One]),
      ce.function('List', [ce.One, s]),
    ]);
    expect(list.type.toString()).toBe('matrix<2x2>');
    expect(s.type.toString()).toBe('number');
  });

  test('a sum with a list operand is not read as a number', () => {
    ce.declare('V', 'list<integer> | integer');
    // `V - t` has the type of a sum that can broadcast, as `2 - t` has, but
    // its operand `V` can be a list.
    const s = ce.box('V').add(ce.box('t').neg());
    expect(s.type.toString()).toBe('list<number> | number');
    expect(ce.function('List', [s, ce.One]).type.matches('vector')).toBe(false);
    // The inference types the symbol node in the cell, not a new box of it.
    const negated = s.ops!.find((x) => x.operator === 'Negate')!;
    expect(negated.ops![0].type.toString()).toBe('unknown');
  });

  test('a sum that can broadcast in a ragged list is not inferred', () => {
    // As `-w` in `[-w, [1, 1]]`, which stays `unknown`.
    const s = ce.box('w').neg().add(ce.number(2));
    ce.function('List', [s, ce.function('List', [ce.One, ce.One])]);
    expect(s.type.matches('number')).toBe(false);
    expect(s.ops![0].ops![0].type.toString()).toBe('unknown');
  });

  test.each([
    // `[2 - y, y]`: the bare `y` makes the type of the list `list<unknown>`
    // before the inference.
    ['a free symbol', (y: Expression) => y],
    // `[2 - y, -y]`: a cell of type `unknown`.
    ['a negated free symbol', (y: Expression) => y.neg()],
  ])('a sum that can broadcast next to %s is a number', (_, other) => {
    const y = ce.box('y');
    const s = y.neg().add(ce.number(2));
    const list = ce.function('List', [s, other(y)]);
    expect(list.type.toString()).toBe('vector<2>');
    expect(s.type.toString()).toBe('number');
  });

  test('a user operator that shadows Sqrt is not read as a number', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Sqrt', {
      signature: '(number) -> number | list<number>',
      evaluate: () => ce2.box(['List', 1, 2]),
    });
    const q = ce2.function('Sqrt', [ce2.box('p').neg()]);
    expect(q.type.toString()).toBe('list<number> | number');
    expect(ce2.function('List', [q, ce2.One]).type.toString()).toBe(
      'list<list<number> | number>'
    );
    // `p` in `Sqrt(-p)` is not inferred: the call is not the library `Sqrt`.
    expect(q.ops![0].ops![0].type.toString()).toBe('unknown');
  });

  test('a shadowing operator of type unknown next to a sum that can broadcast', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('Sqrt', {
      signature: '(unknown) -> unknown',
      evaluate: () => ce2.box(['List', 1, 2]),
    });
    const s = ce2.box('t').neg().add(ce2.number(2));
    const q = ce2.function('Sqrt', [ce2.box('p')]);
    expect(q.type.toString()).toBe('unknown');
    ce2.function('List', [s, q]);
    // `p` is not inferred: the call is not the library `Sqrt`.
    expect(q.ops![0].type.toString()).toBe('unknown');
  });

  test('AdjugateMatrix of a matrix of free symbols', () => {
    const m = ce.box(['List', ['List', 'x', 'y'], ['List', 'z', 'w']]);
    expect(m.type.toString()).toBe('matrix<2x2>');
    expect(check(ce.box(['AdjugateMatrix', m]))).toEqual({
      type: 'matrix',
      valueType: 'matrix<2x2>',
    });
  });

  test('PseudoInverse of a matrix of free symbols', () => {
    const m = ce.box(['List', ['List', 'x', 'y'], ['List', 'z', 'w']]);
    expect(check(ce.box(['PseudoInverse', m]))).toEqual({
      type: 'matrix',
      valueType: 'matrix<2x2>',
    });
  });
});

describe('CE-663: A MATRIX OPERATOR INFERS THE CELLS OF A LITERAL', () => {
  test('Determinant infers the cells as numbers', () => {
    ce.infer([
      ce.box(['Determinant', ['List', ['List', 'a', 'b'], ['List', 'c', 'd']]]),
    ]);
    for (const s of ['a', 'b', 'c', 'd'])
      expect(ce.box(s).type.toString()).toBe('number');
  });

  test('a declared symbol keeps its type', () => {
    ce.declare('a', 'integer');
    ce.infer([
      ce.box(['Determinant', ['List', ['List', 'a', 'b'], ['List', 'c', 'd']]]),
    ]);
    expect(ce.box('a').type.toString()).toBe('integer');
    expect(ce.box('b').type.toString()).toBe('number');
  });

  test('a vector-or-matrix parameter does not infer the cells', () => {
    // For `matrix | vector`, an element of the literal is a vector or a
    // number, so it gets no single type.
    ce.box([
      'MatrixMultiply',
      ['List', ['List', 'a', 'b']],
      ['List', 'c', 'd'],
    ]);
    expect(ce.box('a').type.toString()).toBe('unknown');
    expect(ce.box('c').type.toString()).toBe('unknown');
  });

  test.each([
    'Mean',
    'Median',
    'Mode',
    'Variance',
    'StandardDeviation',
    'PopulationVariance',
    'PopulationStandardDeviation',
    'Skewness',
    'Kurtosis',
    'Quartiles',
    'InterquartileRange',
  ])(
    'a union parameter with one collection arm infers the cells (%s)',
    (op) => {
      // The parameter is `collection<nothing | number> | number` (with a
      // `distribution` arm at `Mean`, `Variance` and `StandardDeviation`).
      // Only the collection arm admits a list, so the cells are numbers. The
      // `nothing` arm of the element type is not written on a symbol.
      ce.infer([ce.box([op, ['List', 'p', 'q']])]);
      expect(ce.box('p').type.toString()).toBe('number');
      expect(ce.box('q').type.toString()).toBe('number');
      expect(ce.box(['And', 'p', 'q']).isValid).toBe(false);
    }
  );

  test('a cell that holds Nothing keeps its type', () => {
    // Only a valueless symbol is narrowed by the parameter it fills: the
    // meet of `nothing` and `number` is `never`. The element `Nothing` is
    // kept, so it is not a number and the call is an error.
    ce.assign('p', ce.Nothing);
    const expr = ce.box(['Mean', ['List', 'p', 1]]);
    expect(ce.box('p').type.toString()).toBe('nothing');
    expect(expr.evaluate().json).toEqual([
      'Error',
      ['ErrorCode', "'incompatible-type'", "'number'", "'nothing'"],
      '\'Mean: "Nothing"\'',
    ]);
  });

  test('a transparent alias of a union parameter infers the cells', () => {
    const ce = new ComputeEngine();
    ce.declareType('nums', 'list<number> | boolean', { alias: true });
    ce.declare('f', '(nums) -> number');
    ce.infer([ce.box(['f', ['List', 'p', 'q']])]);
    expect(ce.box('p').type.toString()).toBe('number');
  });

  test('an operator that does not require numbers does not infer', () => {
    ce.box(['Length', ['List', 'p', 'q']]);
    expect(ce.box('p').type.toString()).toBe('unknown');
  });

  test('a generic signature distributes the bound of its variable', () => {
    // `T: number` is a requirement of the signature, not a reading of the
    // type of the list.
    ce.declare('G', {
      signature: '(list<T>) -> T where T: number',
      evaluate: () => ce.number(0),
    } as any);
    ce.infer([ce.box(['G', ['List', 'p', 'q']])]);
    expect(ce.box('p').type.toString()).toBe('number');
  });

  test('a variable under a function type distributes nothing', () => {
    // The bound `number` of `T` would require `(number) -> number` of `f`,
    // more than the call does: `(integer) -> number` is valid with
    // `T = integer`.
    ce.declare('H', {
      signature: '(list<(T) -> number>, T) -> number where T: number',
      evaluate: () => ce.number(0),
    } as any);
    ce.box(['H', ['List', 'f'], 1]);
    expect(ce.box('f').type.toString()).toBe('unknown');
  });

  test('a variable in a contravariant named type distributes nothing', () => {
    // `sink<number>` is a subtype of `sink<integer>`, so the bound would
    // require more of `s` than `T = integer` does.
    const ce = new ComputeEngine();
    ce.declareType('sink', 'tuple<run: (T) -> nothing>', {
      typeParams: [{ name: 'T', variance: 'in' }],
    });
    ce.declare('K', {
      signature: '(list<sink<T>>, T) -> number where T: number',
      evaluate: () => ce.number(0),
    } as any);
    ce.box(['K', ['List', 's'], 1]);
    expect(ce.box('s').type.toString()).toBe('unknown');
  });

  test('a rejected generic arm does not cancel the requirement of a viable arm', () => {
    // Only the first arm takes `([p, q], 1)`: its `list<number>` requires
    // numbers of the cells, and the generic arm, which needs a string, is
    // not joined.
    ce.declare('F', {
      signature:
        '((list<number>, number) -> number) & ((T, string) -> T where T: any)',
      evaluate: () => ce.number(0),
    } as any);
    ce.infer([ce.box(['F', ['List', 'p', 'q'], 1])]);
    expect(ce.box('p').type.toString()).toBe('number');
  });

  test.each(['Reverse', 'Sort'])(
    'a generic operator does not infer from the type of the list (%s)',
    (op) => {
      // The type variable of the signature is solved from the type
      // `vector<2>` of the list itself, which is no requirement on `p`.
      ce.box([op, ['List', 'p', 'q']]);
      expect(ce.box('p').type.toString()).toBe('unknown');
      expect(ce.box(['And', 'p', 'q']).evaluate().json).toEqual([
        'And',
        'p',
        'q',
      ]);
    }
  );
});

describe('CE-39.4: WHICH SYMBOLS A LITERAL LIST READS AS NUMBERS', () => {
  test('a free symbol of a pushed scope is read as a global one is', () => {
    ce.pushScope();
    const list = ce.box(['List', ['Negate', 'u2'], 'v2']);
    expect(list.type.toString()).toBe('vector<2>');
    expect(list.op1.op1.type.toString()).toBe('number');
    expect(list.op2.type.toString()).toBe('unknown');
    ce.popScope();
  });

  test('a function-literal parameter is not inferred', () => {
    const f = ce.box(['Function', ['List', 'x'], 'x']);
    expect(f.type.toString()).toBe('(x: unknown) -> list<unknown>');
    // The type of the body reads the parameter as the inference does: not
    // as a number cell.
    expect(f.op1.type.toString()).toBe('list<unknown>');
    expect(ce.box('x').type.toString()).toBe('unknown');
  });

  test('a pattern wildcard is not inferred', () => {
    const list = ce.box(['List', '_a', '_d']);
    expect(list.type.toString()).toBe('list<unknown>');
    expect(ce.box('_a').type.toString()).toBe('unknown');
    expect(ce.box('_d').type.toString()).toBe('unknown');
    // An arithmetic cell built without operand inference (`.neg()`).
    const cell = ce.function('List', [ce.box('_e').neg(), ce.box('_g')]);
    expect(cell.type.toString()).toBe('list<unknown>');
    expect(ce.box('_e').type.toString()).toBe('unknown');
    expect(ce.box('_g').type.toString()).toBe('unknown');
  });
});
