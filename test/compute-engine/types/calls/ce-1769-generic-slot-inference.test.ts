import { ComputeEngine } from '../../../../src/compute-engine';

const scopedEngine = new ComputeEngine();

beforeEach(() => scopedEngine.pushScope());
afterEach(() => scopedEngine.popScope());

/**
 * An operand at a parameter that the signature declares as a bare type
 * variable is narrowed at most to the bound of the variable, not to the type
 * that the other operands give the variable (`inferenceTypeWithKindsAt`,
 * `validate.ts`). So the result type reads such an operand as the bound of
 * the variable, and a stored value typed `unknown` stays in the element type
 * of `Insert`, `ReplaceAt` and a signature declared by the user
 * (`withInferableOperandsInResult()`, `generic-instantiation.ts`).
 */

const ce = new ComputeEngine();

describe('CE-1769: a parameter at a bare type variable keeps its type', () => {
  test('a function that inserts its argument into a range', () => {
    ce.assign(
      'ins1769',
      ce.expr(['Function', ['Insert', ['Range', 1, 'u'], 1, 't'], 'u', 't'])
    );
    expect(ce.expr('ins1769').type.toString()).toBe(
      '(u: unknown, t: unknown) -> list<unknown>'
    );
    const call = ce.expr(['ins1769', 2, 0.5]);
    expect(call.type.toString()).toBe('list<real>');
    expect(call.evaluate().toString()).toBe('[0.5,1,2]');
  });

  test('a function that writes its argument over one element of a range', () => {
    ce.assign(
      'rep1769',
      ce.expr(['Function', ['ReplaceAt', ['Range', 1, 'u'], 1, 't'], 'u', 't'])
    );
    expect(ce.expr('rep1769').type.toString()).toBe(
      '(u: unknown, t: unknown) -> list<unknown>'
    );
    const call = ce.expr(['rep1769', 2, 0.5]);
    expect(call.type.toString()).toBe('list<real>');
    expect(call.evaluate().toString()).toBe('[0.5,2]');
  });

  test('a write over a list literal does not keep its type for an unknown value', () => {
    ce.assign(
      'rep2_1769',
      ce.expr(['Function', ['ReplaceAt', ['List', 1, 2], 1, 't'], 't'])
    );
    expect(ce.expr('rep2_1769').type.toString()).toBe(
      '(t: unknown) -> list<unknown>'
    );
    expect(ce.expr(['rep2_1769', 0.5]).evaluate().toString()).toBe('[0.5,2]');
  });

  test('values with known types still give the join', () => {
    expect(ce.expr(['Insert', ['Range', 1, 'u'], 1, 0.5]).type.toString()).toBe(
      'list<real>'
    );
    expect(ce.expr(['ReplaceAt', ['List', 1, 2], 1, 0.5]).type.toString()).toBe(
      'list<real>'
    );
    expect(ce.expr(['ReplaceAt', ['List', 1, 2], 1, 3]).type.toString()).toBe(
      'vector<integer^2>'
    );
  });

  test('a user-declared signature keeps an unknown value in its result', () => {
    // CE-1798: the operand `tt` contributes no bound, so `T` is solved to
    // `integer` from the list; `tt` can still hold `0.5`.
    const ce1798 = scopedEngine;
    ce1798.declare('ff', '(indexed_collection<T>, T) -> list<T> where T: any');
    ce1798.declare('tt', 'unknown');
    expect(ce1798.expr(['ff', ['List', 1, 2], 'tt']).type.toString()).toBe(
      'list<unknown>'
    );
    expect(ce1798.expr(['ff', ['List', 1, 2], 3]).type.toString()).toBe(
      'list<integer>'
    );
    // An absence arm of the solution stays beside `unknown`.
    expect(
      ce1798.expr(['Insert', ['List', 1, 'Missing'], 1, 'tt']).type.toString()
    ).toBe('list<missing | unknown>');
    ce1798.assign(
      'g',
      ce1798.expr(['Function', ['ff', ['Range', 1, 'u'], 't'], 'u', 't'])
    );
    expect(ce1798.expr('g').type.toString()).toBe(
      '(u: unknown, t: unknown) -> list<unknown>'
    );
  });

  test('an unknown value reads as the bound of its variable in the result', () => {
    const ce1798 = scopedEngine;
    ce1798.declare('hh', '(T, T) -> T where T: any');
    ce1798.declare('hr', '(T, T) -> T where T: real');
    ce1798.declare('kk', '(T) -> list<T> where T: any');
    ce1798.declare('tt', 'unknown');
    expect(ce1798.expr(['hh', 1, 'tt']).type.toString()).toBe('unknown');
    expect(ce1798.expr(['hr', 1, 'tt']).type.toString()).toBe('real');
    // With no other operand, `T` is already its bound.
    expect(ce1798.expr(['kk', 'tt']).type.toString()).toBe('list<any>');
  });

  test('a variable in a parameter of a result function keeps its binding', () => {
    // A wider `T` would claim that the result function takes more values.
    const ce1798 = scopedEngine;
    ce1798.declare('cb', '(T, T) -> ((T) -> boolean) where T: any');
    ce1798.declare('tt', 'unknown');
    expect(ce1798.expr(['cb', 1, 'tt']).type.toString()).toBe(
      '(integer) -> boolean'
    );
  });

  test('the other operand of a bounded variable does not narrow the operand', () => {
    // `Remainder` is `(T, T) -> T where T: number`: the integer `3` does not
    // make `t` an integer, so the result is not typed `integer | nan`.
    ce.assign('rem1769', ce.expr(['Function', ['Remainder', 3, 't'], 't']));
    expect(ce.expr('rem1769').type.toString()).toBe('(t: unknown) -> number');
    expect(ce.expr(['rem1769', 0.5]).evaluate().toString()).toBe('0');
    expect(ce.expr(['rem1769', 0.7]).evaluate().toString()).toBe('0.2');
  });
});
