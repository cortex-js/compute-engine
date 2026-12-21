import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil.js';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards.js';

/** Has the `List` `x` its numbers in a store, with no boxed operand? */
const isCompact = (x: unknown) =>
  (x as { _numericStore?: unknown })._numericStore !== undefined;

describe('REPEAT OF A NUMBER IS A COMPACT LIST (CE-3228)', () => {
  // The list must be the list of boxed copies, exactness included.
  test.each([
    ['an integer', 3, true],
    ['zero', 0, true],
    ['a float', 1.5, true],
    ['an integer past the safe range', { num: '123456789012345678901' }, false],
    ['a rational', ['Rational', 1, 2], false],
    ['a radical', ['Sqrt', 2], false],
    ['a symbol', 'x', false],
    ['a list', ['List', 1, 2], false],
  ] as const)('%s', (_name, value, compact) => {
    const ce = new ComputeEngine();
    ce.precision = 'machine';
    const element = ce.expr(value as never).evaluate();
    const list = ce.expr(['Repeat', value as never, 4]).evaluate();
    const boxed = ce._fn('List', [element, element, element, element]);
    expect(isCompact(list)).toBe(compact);
    expect(list.isSame(boxed)).toBe(true);
    expect(list.json).toEqual(boxed.json);
    expect(list.type.toString()).toEqual(boxed.type.toString());
    if (!isFunction(list)) throw new Error('not a list');
    expect(list.op1.isSame(element)).toBe(true);
    expect((list.op1 as any).isExact).toBe((element as any).isExact);
  });

  test('an exact integer is compact at any precision, a float only at machine precision', () => {
    const ce = new ComputeEngine();
    ce.precision = 50;
    expect(isCompact(ce.expr(['Repeat', 0, 4]).evaluate())).toBe(true);
    expect(isCompact(ce.expr(['Repeat', 1.5, 4]).evaluate())).toBe(false);
  });

  test('an exact value under N() is the list of its float', () => {
    const ce = new ComputeEngine();
    expect(ce.expr(['Repeat', ['Rational', 1, 2], 2]).N().json).toEqual([
      'List',
      0.5,
      0.5,
    ]);
  });
});

describe('ARRAYFROM READS A REPEAT WITH NO LIST (CE-3228)', () => {
  function run(source: string) {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    const { value, diagnostics } = executeEpsil(ce, source);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    return value.toString();
  }

  test('the witness', () => {
    expect(
      run(`function mk(n: integer) -> integer { let a = arrayFrom(repeat(0, n), "integer<0..32767>"); a[1] = 5; a[1] }
[mk(10), mk(1000), mk(10000)]`)
    ).toBe('[5,5,5]');
  });

  // The evaluation of the list would make a `List`: count the nodes of it
  // that are made.
  test('no list of the cells is made', () => {
    const ce = new ComputeEngine();
    const make = ce._fn.bind(ce);
    const lists = jest.spyOn(ce, '_list');
    const nodes = jest.spyOn(ce, '_fn').mockImplementation(make);
    const array = ce
      .expr(['ArrayFrom', ['Repeat', 0, 1000], "'integer<0..9>'"])
      .evaluate();
    expect(array.type.toString()).toBe('array<integer<0..9>>');
    expect(lists).not.toHaveBeenCalled();
    expect(nodes.mock.calls.filter(([name]) => name === 'List')).toEqual([]);
  });

  test('the value and the count are evaluated once', () => {
    expect(
      run(`let calls = 0
function size() scope { calls = calls + 1; 3 }
let a = arrayFrom(repeat(0, size()))
[calls, length(a)]`)
    ).toBe('[1,3]');
  });

  test('a value that is not pure is evaluated for each cell', () => {
    expect(
      run(`let calls = 0
function next() scope { calls = calls + 1; calls }
let a = arrayFrom(repeat(next(), 3))
[a[1], a[2], a[3], calls]`)
    ).toBe('[1,2,3,3]');
  });

  test('locals of a function, and a new array for each call', () => {
    expect(
      run(`function f(n: integer) { let k = n + 1; arrayFrom(repeat(k, n)) }
let a = f(3)
let b = f(3)
a[1] = 9
[a[1], a[2], b[1], length(b)]`)
    ).toBe('[9,4,4,3]');
  });

  test('a user function named Repeat is called', () => {
    expect(
      run(`function Repeat(v, n) { [v, n, v] }
let a = arrayFrom(Repeat(7, 2))
[a[1], a[2], a[3]]`)
    ).toBe('[7,2,7]');
  });

  test('N() fills the cells with the float', () => {
    const ce = new ComputeEngine();
    const array = ce.expr(['ArrayFrom', ['Repeat', ['Rational', 1, 2], 2]]).N();
    expect(ce.function('At', [array, ce.One]).evaluate().json).toEqual(0.5);
  });

  test('a value outside the cell type is an error', () => {
    const ce = new ComputeEngine();
    const result = ce
      .expr(['ArrayFrom', ['Repeat', 300, 2], "'integer<0..255>'"])
      .evaluate();
    expect(result.operator).toBe('Error');
  });

  test('a count with no value stays unevaluated, with the value read', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 4);
    const call = ce.expr(['ArrayFrom', ['Repeat', 'a', 'n']]);
    expect(call.evaluate().json).toEqual(['ArrayFrom', ['Repeat', 4, 'n']]);
  });

  // The count is known only when the call runs, so boxing does not refuse it.
  test.each([2.5, ['Complex', 2, 1], "'3'"] as const)(
    'a count that is not an integer is refused as Repeat refuses it: %j',
    (count) => {
      const ce = new ComputeEngine();
      ce.declare('n', 'any');
      ce.assign('n', ce.expr(count as never).evaluate());
      const list = ce.expr(['Repeat', 0, 'n']).evaluate();
      const array = ce.expr(['ArrayFrom', ['Repeat', 0, 'n']]).evaluate();
      expect(list.operator).toBe('Error');
      // The same error code and value, not an error about the error.
      expect((array.json as any).slice(0, 3)).toEqual(
        (list.json as any).slice(0, 3)
      );
    }
  );

  test('a symbol that holds a long Repeat fills the array', () => {
    const ce = new ComputeEngine();
    const n = ce.maxCollectionSize + 1;
    ce.assign('r', ce.expr(['Repeat', 7, n]).evaluate());
    const array = ce.expr(['ArrayFrom', 'r', "'integer<0..9>'"]).evaluate();
    expect(ce.function('Length', [array]).evaluate().json).toEqual(n);
    expect(ce.function('At', [array, ce.number(n)]).evaluate().json).toEqual(7);
  });

  test.each([
    ['a call', ['Slow', 3]],
    ['a callback', ['Apply', ['Composition', 'Negate', 'Slow'], -3]],
  ] as const)('an asynchronous count is awaited: %s', async (_name, count) => {
    const ce = new ComputeEngine();
    ce.declare('Slow', {
      signature: '(integer) -> integer',
      evaluateAsync: async ([n]) => n,
    });
    const array = await ce
      .expr(['ArrayFrom', ['Repeat', 0, count as never], "'integer<0..9>'"])
      .evaluateAsync();
    expect(ce.function('Length', [array]).evaluate().json).toEqual(3);
  });
});
