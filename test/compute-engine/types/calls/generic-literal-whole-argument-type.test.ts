import { ComputeEngine } from '../../../../src/compute-engine';
import type { MathJsonExpression } from '../../../../src/math-json/types';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

/**
 * A function declared with a generic signature whose parameters are not
 * `broadcastable<T>` binds each argument whole. When the function has a
 * body, a call with a collection argument is typed from the body with the
 * parameter typed as the argument, as a ground signature with a collection
 * parameter is. It was typed `any` (CE-2175). The declared result is not
 * read for such a call: the body need not follow it.
 */

function engine(signature: string, body: MathJsonExpression): ComputeEngine {
  ce.declare('f', signature);
  ce.declare('L', 'list<list<real>>');
  ce.assign('f', ce.box(body));
  return ce;
}

/** The type of the call `f(...args)`, after a check that its value is a
 * member of that type. */
function callType(ce: ComputeEngine, args: MathJsonExpression[]): string {
  const call = ce.box(['f', ...args]);
  expect(call.evaluate().type.matches(call.type)).toBe(true);
  return String(call.type);
}

const PAIR: MathJsonExpression = ['Function', ['Tuple', 'x', 'x'], 'x'];
const NESTED: MathJsonExpression = ['List', ['List', 1, 2], ['List', 3]];

describe('a generic function with a body, called with a collection (CE-2175)', () => {
  test('a declared list symbol', () => {
    const ce = engine('(x: T) -> tuple<T, T> where T', PAIR);
    expect(String(ce.box(['f', 'L']).type)).toBe(
      'tuple<list<list<real>>, list<list<real>>>'
    );
  });

  test('a list literal', () => {
    const ce = engine('(x: T) -> tuple<T, T> where T', PAIR);
    expect(callType(ce, [NESTED])).toBe(
      'tuple<list<vector<integer^1> | vector<integer^2>>, list<vector<integer^1> | vector<integer^2>>>'
    );
    expect(String(ce.box(['f', NESTED]).evaluate())).toBe(
      '([[1,2],[3]], [[1,2],[3]])'
    );
  });

  test('a scalar argument keeps its type', () => {
    const ce = engine('(x: T) -> tuple<T, T> where T', PAIR);
    expect(callType(ce, [3])).toBe('tuple<integer, integer>');
  });

  test('a body that does not follow the declared result is typed by the body', () => {
    const ce = engine('(x: T) -> tuple<T, T> where T', ['Function', 'x', 'x']);
    expect(callType(ce, [['List', 1, 2]])).toBe('vector<integer^2>');
  });

  test('a bound that holds a list', () => {
    const ce = engine('(x: T) -> tuple<T, T> where T: list', PAIR);
    expect(String(ce.box(['f', 'L']).type)).toBe(
      'tuple<list<list<real>>, list<list<real>>>'
    );
  });

  test('two type variables', () => {
    const ce = engine('(x: T, y: U) -> tuple<T, U> where T, U', [
      'Function',
      ['Tuple', 'x', 'y'],
      'x',
      'y',
    ]);
    expect(callType(ce, [['List', 1], 2])).toBe(
      'tuple<vector<integer^1>, integer>'
    );
  });

  test('a set argument', () => {
    const ce = engine('(x: T) -> integer where T', [
      'Function',
      ['Length', 'x'],
      'x',
    ]);
    expect(callType(ce, [['Set', 1, 2]])).toBe('integer | signed_infinity');
  });

  test('an absent argument at a numeric parameter beside a list', () => {
    // The call is `Missing` whatever the body: `n` is declared `number`.
    const ce = engine('(x: T, n: number) -> T where T', [
      'Function',
      'x',
      'x',
      'n',
    ]);
    expect(
      callType(ce, [
        ['List', 1, 2],
        ['First', ['List']],
      ])
    ).toBe('missing');
  });

  test('an argument that may be absent at a numeric parameter beside a list', () => {
    const ce = engine('(x: T, n: number) -> T where T', [
      'Function',
      'x',
      'x',
      'n',
    ]);
    ce.declare('k', 'integer');
    const n: MathJsonExpression = ['Which', ['Greater', 'k', 0], 1];
    const call = ce.box(['f', ['List', 1, 2], n]);
    expect(String(call.type)).toBe('missing | vector<integer^2>');
    ce.assign('k', 0);
    expect(call.evaluate().type.matches(call.type)).toBe(true);
    expect(String(call.evaluate())).toBe('"Missing"');
    ce.assign('k', 1);
    expect(callType(ce, [['List', 1, 2], n])).toBe(
      'missing | vector<integer^2>'
    );
  });

  test('a broadcastable<T> parameter still maps over the list', () => {
    const ce = engine('(x: broadcastable<T>) -> tuple<T, T> where T', PAIR);
    expect(callType(ce, [['List', 1, 2]])).toBe(
      'list<tuple<integer, integer>>'
    );
    expect(String(ce.box(['f', ['List', 1, 2]]).evaluate())).toBe(
      '[(1, 1),(2, 2)]'
    );
  });
});
