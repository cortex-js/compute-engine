import { ComputeEngine } from '../../../../src/compute-engine.js';

const scopedEngine = new ComputeEngine();

beforeEach(() => scopedEngine.pushScope());
afterEach(() => scopedEngine.popScope());

/**
 * Tycho ask 315: the value of an expression must match the static type of
 * the expression.
 *
 * A broadcast over a collection operand is statically typed `list<E>`. Over
 * a hundred elements or fewer its value is a `List`. Over more elements the
 * value is a lazy `Map` of the same elements, and that `Map` was typed
 * `indexed_collection<E>`, which is not a subtype of `list<E>`. So the value
 * of `k + 1` for `k := [1...101]` did not match the type of `k + 1`, and
 * assigning the value to a symbol declared with that type threw a
 * `TypeCompatibilityError`. A `Map` over an indexed source is now a `list`.
 *
 * Each case is checked at 100 elements (eager `List`) and at 101 elements
 * (lazy `Map`), for a `Range` source and for a `List` of exact rationals
 * (which is not computed on machine numbers, so it stays lazy too).
 */

const CASES: [string, string][] = [
  [
    'point list sum',
    '\\operatorname{PointList}(0, k)+\\operatorname{PointList}(\\cos(k), \\sin(k))',
  ],
  ['k + 1', 'k+1'],
  ['cos(k)', '\\cos(k)'],
  ['2k', '2k'],
  ['k + k', 'k+k'],
  ['explicit Map', '\\operatorname{Map}(x \\mapsto x^2, k)'],
  ['tuple of broadcasts', '(\\cos(k), \\sin(k))'],
];

function engineWith(source: 'range' | 'rationals', n: number): ComputeEngine {
  const ce = scopedEngine;
  if (source === 'range')
    ce.assign('k', ce.parse(`\\left[1...${n}\\right]`).evaluate());
  else
    ce.assign(
      'k',
      ce.function(
        'List',
        Array.from({ length: n }, (_, i) => ce.number([i + 1, 3]))
      )
    );
  return ce;
}

describe('the value of a broadcast matches its static type (Tycho ask 315)', () => {
  for (const source of ['range', 'rationals'] as const) {
    for (const n of [100, 101]) {
      for (const [name, latex] of CASES) {
        test(`${name}, ${source} source, ${n} elements`, () => {
          const ce = engineWith(source, n);
          const expr = ce.parse(latex);
          const value = expr.evaluate();
          expect(value.type.matches(expr.type)).toBe(true);
          // The value can be assigned to a symbol declared with the static
          // type of the expression, and indexed there.
          ce.declare('J', expr.type.toString());
          expect(() => ce.assign('J', value)).not.toThrow();
          const first = ce.parse('J_1').evaluate();
          expect(first.isSame(value.at(1)!.evaluate())).toBe(true);
        });
      }
    }
  }

  test('the filed repro: the lazy value is a list with the static type', () => {
    const ce = engineWith('range', 101);
    const expr = ce.parse(
      '\\operatorname{PointList}(0, k)+\\operatorname{PointList}(\\cos(k), \\sin(k))'
    );
    const value = expr.evaluate();
    // Still lazy: the elements are not computed.
    expect(value.operator).toBe('Map');
    expect(expr.type.toString()).toBe('list<tuple<number, number>>');
    expect(value.type.toString()).toBe('list<tuple<real, real>>');
    ce.declare('J', expr.type.toString());
    ce.assign('J', value);
    expect(ce.parse('J_1').evaluate().toString()).toBe('(cos(1), 1 + sin(1))');
    expect(ce.parse('J_{101}').evaluate().toString()).toBe(
      '(cos(101), 101 + sin(101))'
    );
  });
});

describe('the type of Map', () => {
  const ce = new ComputeEngine();
  ce.assign(
    'L',
    ce.function(
      'List',
      Array.from({ length: 101 }, (_, i) => ce.number([i + 1, 3]))
    )
  );

  test('a Map over a range is a list', () => {
    const m = ce.box([
      'Map',
      ['Function', ['Square', 'x'], 'x'],
      ['Range', 1, 500],
    ]);
    expect(m.type.toString()).toBe('list<integer<0..>>');
    expect(m.evaluate().type.toString()).toBe('list<integer<0..>>');
  });

  test('a Map over an infinite range is a list, as the broadcast over it is', () => {
    const ce = scopedEngine;
    ce.assign('r', ce.box(['Range', 1, { num: '+Infinity' }]));
    const expr = ce.parse('r+1');
    expect(expr.type.toString()).toBe('list<integer>');
    expect(expr.evaluate().type.toString()).toBe('list<integer>');
  });

  test('a zip Map over lists of the same shape keeps the shape', () => {
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'a', 'b'], 'a', 'b'],
      'L',
      'L',
    ]);
    expect(m.type.toString()).toBe('vector<rational^101>');
  });

  test('a zip Map over lists of different lengths is a list', () => {
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'a', 'b'], 'a', 'b'],
      'L',
      ['Range', 1, 5],
    ]);
    expect(m.type.toString()).toBe('list<rational>');
  });

  // The lambda receives one row of each matrix source, so only the outer
  // length is a dimension of the result. The lambda result type gives the
  // shape of each element.
  test('a Map over a matrix keeps only the outer length', () => {
    const M = ['List', ['List', 1, 2], ['List', 3, 4]] as const;
    const zipScalar = ce.box(['Map', ['Function', 0, 'a', 'b'], M, M] as any);
    expect(zipScalar.type.toString()).toBe(
      zipScalar.evaluate().type.toString()
    );
    expect(zipScalar.type.matches('matrix')).toBe(false);
    const oneScalar = ce.box(['Map', ['Function', 0, 'a'], M] as any);
    expect(oneScalar.evaluate().toString()).toBe('[0,0]');
    expect(oneScalar.type.toString()).toBe('vector<integer^2>');
    const zipRows = ce.box([
      'Map',
      ['Function', ['Add', 'a', 'b'], 'a', 'b'],
      M,
      M,
    ] as any);
    expect(zipRows.evaluate().toString()).toBe('[[2,4],[6,8]]');
    // The cells of a list with dimensions cannot be lists, so the outer
    // length and the fixed length of each row are spelled in one place: two
    // rows of two integers are a `matrix<integer^(2x2)>`.
    expect(zipRows.type.toString()).toBe('matrix<integer^(2x2)>');
    expect(zipRows.evaluate().type.matches(zipRows.type)).toBe(true);
  });

  test('a zip Map with a set source is an error', () => {
    // A set has no positions to pair with those of `L`, so the `Map` refuses
    // it, as `Zip` does (CE-3697).
    const m = ce.box([
      'Map',
      ['Function', ['Add', 'a', 'b'], 'a', 'b'],
      'L',
      ['Set', 1, 2],
    ]);
    expect(m.isValid).toBe(false);
    expect(m.type.toString()).toBe('error');
  });
});

describe('the type of a product of rationals', () => {
  test('is rational, not real', () => {
    const ce = scopedEngine;
    ce.declare('x', 'rational');
    ce.declare('y', 'integer');
    expect(ce.parse('2x').type.toString()).toBe('rational');
    expect(ce.parse('xy').type.toString()).toBe('rational');
    expect(ce.parse('x\\sqrt{2}').type.toString()).toBe('real');
  });
});
