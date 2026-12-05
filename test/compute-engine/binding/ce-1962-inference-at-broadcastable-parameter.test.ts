/**
 * CE-1962, phase 2 of the parameter-binding model: the type that a free name
 * gets from a parameter declared `broadcastable<T>`.
 *
 * The name gets `T`, as a name passed to a library operator that maps gets
 * the scalar parameter of the operator (`Sin(x)` gives `x` the type
 * `number`). `broadcastable<T>` is the type of a parameter that maps; a name
 * of that type is "a `T` or a list of any depth", and each operator applied
 * to it is typed with the open form of a result that may be a list.
 *
 * Witness: Tycho, Desmos states neyret/wjn3wdfqkj and neyret/dbnlpfkqmo. A
 * restricted definition `f(n) = … where 1 ≤ n ≤ N` is boxed with `f`
 * declared `(broadcastable<unknown>) -> unknown` and `n` free. `n` was typed
 * `broadcastable<unknown>`, so `N / n`, `n - 1` and each power were typed
 * `list<list<any> | number | tuple> | number | tuple`, and the curve was not
 * drawn.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';

function row(signature: string, body: unknown): Expression {
  const ce = new ComputeEngine();
  ce.declare('N', 'real');
  ce.declare('f', signature);
  return ce.box(['Equal', ['f', 'n'], body] as never);
}

const operand = (e: Expression, ...path: number[]): Expression => {
  let x = e;
  for (const i of path) x = (x as unknown as { ops: Expression[] }).ops[i];
  return x;
};

describe('a free name at a parameter declared broadcastable<T>', () => {
  test('T is unknown: the name gets no type from the parameter', () => {
    // The uses in the body give the name its type, as for a name that is
    // passed to no function.
    for (const body of [
      ['Divide', 'N', 'n'],
      ['Subtract', 'n', 1],
      ['Power', 'n', 2],
      ['Add', ['Divide', 'N', 'n'], ['Power', 'n', 2]],
    ]) {
      const e = row('(broadcastable<unknown>) -> unknown', body);
      expect(e.isValid).toBe(true);
      expect(operand(e, 0, 0).type.toString()).toBe('number');
      expect(operand(e, 1).type.toString()).toBe('number');
    }
  });

  test('the row of the witness, from LaTeX', () => {
    const ce = new ComputeEngine();
    ce.declare('N', 'real');
    ce.declare('f', '(broadcastable<unknown>) -> unknown');
    const e = ce.parse('f(n)=n+1');
    expect(e.json).toEqual(['Equal', ['f', 'n'], ['Add', 'n', 1]]);
    expect(operand(e, 0, 0).type.toString()).toBe('number');
    expect(operand(e, 1).type.toString()).toBe('number');
  });

  test('T is number: the name is a number', () => {
    const e = row('(broadcastable<number>) -> number', ['Add', 'n', 1]);
    expect(operand(e, 0, 0).type.toString()).toBe('number');
    expect(operand(e, 0).type.toString()).toBe('number');
    expect(operand(e, 1).type.toString()).toBe('number');
  });

  test('T is a point: the name is a point', () => {
    const e = row('(broadcastable<tuple<real, real>>) -> real', [
      'PointX',
      'n',
    ]);
    expect(e.isValid).toBe(true);
    expect(operand(e, 0, 0).type.toString()).toBe('tuple<real, real>');
    expect(operand(e, 0).type.toString()).toBe('real');
  });

  test('a later use that requires a list of numbers gives the name that type, as after Sin(n)', () => {
    // The write of `number` at the `broadcastable<number>` parameter is a
    // use that maps: `n[1]` in a sum then makes `n` a collection of numbers.
    const names = (e: Expression, out: string[] = []): string[] => {
      if ((e as unknown as { symbol?: string }).symbol === 'n')
        out.push(e.type.toString());
      for (const x of (e as unknown as { ops?: Expression[] }).ops ?? [])
        names(x, out);
      return out;
    };
    for (const g of ['f', 'Sin']) {
      const ce = new ComputeEngine();
      ce.declare('f', '(broadcastable<number>) -> number');
      const e = ce.box(['Add', [g, 'n'], ['At', 'n', 1]] as never);
      expect(e.isValid).toBe(true);
      expect(names(e)).toEqual([
        'indexed_collection<number>',
        'indexed_collection<number>',
      ]);
    }
    const ce = new ComputeEngine();
    ce.declare('f', '(broadcastable<number>) -> number');
    // An indexed collection can also be a tuple, which `f` maps over
    // component by component, so `f(n)` is `list<number> | tuple`, and the
    // sum with a number is not typed more narrowly than `any` (CE-2315).
    expect(
      ce.box(['Add', ['f', 'n'], ['At', 'n', 1]] as never).type.toString()
    ).toBe('any');
    // A use that requires a scalar and does not map keeps the number.
    const scalar = ce.box([
      'Tuple',
      ['f', 'n'],
      ['Range', 'n'],
      ['At', 'n', 1],
    ] as never);
    expect(names(scalar)).toEqual(['number', 'number', 'number']);
  });

  test('a list argument still maps, and a name that holds a list is accepted', () => {
    const ce = new ComputeEngine();
    ce.declare('f', {
      type: '(broadcastable<number>) -> number',
      value: ['Function', ['Add', 'x', 1], 'x'],
    } as never);
    const call = ce.box(['f', 'n'] as never);
    expect(call.type.toString()).toBe('number');
    ce.assign('n', ce.box(['List', 1, 2] as never));
    expect(ce.box(['f', 'n'] as never).evaluate().json).toEqual([
      'List',
      2,
      3,
    ]);
  });

  test('a function with several clauses takes a list whole: the name keeps broadcastable<T>', () => {
    // One clause takes one argument, so the parameter type of the call is
    // one `broadcastable<number>`. The call does not map, and `Range(x)`
    // does not either: the name is not given the type `number`, and the
    // call is not typed with the result of the clause.
    const ce = new ComputeEngine();
    const clause = (...fn: unknown[]) =>
      ce.box(['DefineFunction', 'm', ['Function', ...fn]] as never).evaluate();
    clause(['Range', 'x'], ['Typed', 'x', "'broadcastable<number>'"]);
    clause(
      ['Add', 'a', 'b'],
      ['Typed', 'a', "'number'"],
      ['Typed', 'b', "'number'"]
    );
    const e = ce.box(['m', 'n'] as never);
    expect(operand(e, 0).type.toString()).toBe('broadcastable<number>');
    expect(e.type.toString()).toBe('unknown');
  });
});
