/**
 * The type of `Sum(xs)` when the elements of `xs` are points or rows of
 * numbers. `Sum` adds the elements with `Add`, so a list of points sums to a
 * point, a list of rows to a row, and a matrix to the row of its column
 * sums. Before 2026-09-30 every such sum was typed `number`, and a consumer
 * that read the compiled value as a scalar was wrong.
 *
 * A list with no length may be empty, and the sum of an empty list is `0`,
 * so its sum type is a union with `integer`.
 */
import { ComputeEngine } from '../../../../src/compute-engine';

const scopedEngine = new ComputeEngine();

beforeEach(() => scopedEngine.pushScope());
afterEach(() => scopedEngine.popScope());

describe('SUM OF A COLLECTION OF POINTS OR ROWS', () => {
  const ce = new ComputeEngine();
  ce.declare('pts', 'list<tuple<real, real>>');
  ce.declare('ipts', 'list<tuple<integer, integer>>');
  ce.declare('rows', 'list<list<real>>');
  ce.declare('mm', 'matrix<real^(2x3)>');
  ce.declare('three', 'list<tuple<integer, integer>^3>');

  test.each([
    ['pts', 'integer | tuple<real, real>'],
    ['ipts', 'integer | tuple<integer, integer>'],
    ['rows', 'integer | list<real>'],
    ['mm', 'vector<real^3>'],
    ['three', 'tuple<integer, integer>'],
  ])('Sum(%s) is typed %s', (name, type) => {
    expect(ce.box(['Sum', name]).type.toString()).toBe(type);
  });

  test('a literal list of points', () => {
    const e = ce.box(['Sum', ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]]);
    expect(e.type.toString()).toBe('tuple<integer, integer>');
    expect(e.evaluate().toString()).toBe('(4, 6)');
  });

  test('a NaN component keeps the point shape', () => {
    const e = ce.box(['Sum', ['List', ['Tuple', 1, 'NaN'], ['Tuple', 2, 3]]]);
    expect(e.evaluate().toString()).toBe('(3, NaN)');
    // The element types differ, but the literal's type still states its
    // length, so the sum is not empty and has no `integer` arm.
    expect(e.type.toString()).toBe('tuple<integer, integer | nan>');
    expect(e.evaluate().type.matches(e.type)).toBe(true);
  });

  test('a literal matrix sums its columns', () => {
    const e = ce.box(['Sum', ['List', ['List', 1, 2], ['List', 3, 4]]]);
    expect(e.type.toString()).toBe('vector<integer^2>');
    expect(e.evaluate().toString()).toBe('[4,6]');
  });

  test('the value has the type', () => {
    const local = scopedEngine;
    local.declare('q', 'list<tuple<real, real>>');
    local.assign('q', local.parse('[(1,2),(3,4)]'));
    const e = local.box(['Sum', 'q']);
    expect(e.evaluate().type.matches(e.type)).toBe(true);
    local.assign('q', local.parse('[]'));
    expect(e.evaluate().toString()).toBe('0');
    expect(e.evaluate().type.matches(e.type)).toBe(true);
  });

  test('a sum of numbers keeps its scalar type', () => {
    ce.declare('xs', 'list<integer>');
    expect(ce.box(['Sum', 'xs']).type.toString()).toBe('integer');
  });
});

// A term typed `any` may be a point, and the sum of points is a point, so the
// sum keeps the type `any` (`bigOpTopType()`, `library/type-handlers.ts`).
describe('SUM OF TERMS TYPED ANY', () => {
  test.each([
    ['any', ['Sum', ['At', 'P', 'k'], ['Limits', 'k', 1, 3]]],
    ['any', ['Sum', 'P']],
    ['list<any>', ['Sum', ['At', 'P', 'k'], ['Limits', 'k', 1, 3]]],
    ['list<any>', ['Sum', 'P']],
  ])('P: %s, %j holds its value', (t, json) => {
    const ce = scopedEngine;
    ce.declare('P', t);
    ce.assign('P', ce.parse('[(3,4),(1,1),(0,0)]'));
    const expr = ce.box(json as any);
    expect(expr.type.toString()).toBe('any');
    const value = expr.evaluate();
    expect(value.toString()).toBe('(4, 5)');
    expect(value.type.matches(expr.type)).toBe(true);
  });

  test('a product of terms typed any is any', () => {
    const ce = scopedEngine;
    ce.declare('P', 'list<any>');
    expect(
      ce
        .box(['Product', ['At', 'P', 'k'], ['Limits', 'k', 1, 3]])
        .type.toString()
    ).toBe('any');
  });

  // A symbol whose type was inferred keeps the numeric reading.
  test('P inferred, the sum is a number', () => {
    const ce = scopedEngine;
    ce.box(['First', 'P']);
    expect(ce.box(['Sum', 'P']).type.toString()).toBe('number');
  });
});

// A component of a point that the type does not state (`unknown`, `any`,
// `value`) keeps that type, and the sum is still a point (CE-3524, CE-2908).
describe('SUM OF POINTS WITH A COMPONENT OF NO STATED TYPE', () => {
  // The witness of CE-3524: `g` gives a point whose components are typed
  // `unknown`, and `f` adds up such points over `k`.
  test.each([
    ['n-1', ['Tuple', 1, 0]],
    ['2', ['Tuple', 3, 0]],
  ])(
    'a function that adds up points with the upper bound %s',
    (upper, value) => {
      const ce = new ComputeEngine();
      ce.parse('g(p, t) := (\\operatorname{PointX}(p), t)').evaluate();
      ce.parse(`f(p, t, n) := \\sum_{k=0}^{${upper}} g(k p, t)`).evaluate();
      expect(ce.box('g').type.toString()).toBe(
        '(p: collection<any> | tuple, t: unknown) -> tuple<unknown, unknown>'
      );
      expect(ce.box('f').type.toString()).toBe(
        '(p: unknown, t: unknown, n: unknown) -> integer | tuple<unknown, unknown>'
      );
      const result = ce.parse('f((1, 2), 0, 2)').evaluate();
      expect(result.json).toEqual(value);
      expect(result.type.matches('integer | tuple<unknown, unknown>')).toBe(
        true
      );
    }
  );

  // The witness of CE-2908: `x` is undeclared.
  test('a literal list of points with an undeclared coordinate', () => {
    const ce = new ComputeEngine();
    const e = ce.box(['Sum', ['List', ['Tuple', 1.5, 'x'], ['Tuple', 3, 4]]]);
    expect(e.type.toString()).toBe('tuple<real, unknown>');
    expect(e.evaluate().toString()).toBe('(4.5, x + 4)');
  });

  test.each([
    ['list<tuple<unknown, integer>>', 'integer | tuple<unknown, integer>'],
    ['list<tuple<any, real>>', 'integer | tuple<any, real>'],
    [
      'list<tuple<unknown | integer, integer>>',
      'integer | tuple<unknown, integer>',
    ],
    [
      'list<tuple<value | integer, integer>>',
      'integer | tuple<value, integer>',
    ],
    ['list<tuple<integer, real>>', 'integer | tuple<integer, real>'],
    ['list<tuple<string, real>>', 'number'],
  ])('Sum of a %s is typed %s', (type, expected) => {
    const ce = new ComputeEngine();
    ce.declare('L', type);
    expect(ce.box(['Sum', 'L']).type.toString()).toBe(expected);
  });
});
