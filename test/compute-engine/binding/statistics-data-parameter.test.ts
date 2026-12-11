import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

/**
 * The data parameter of the statistics operators is a collection of numbers,
 * `collection<nothing | number>` (`collection<nothing | number | tuple>` for
 * the first operand of the bivariate statistics, which also take a
 * collection of `(x, y)` pairs). A matrix, whose elements are rows, is refused
 * when the expression is boxed, not when it is evaluated (user decision of
 * 2026-10-23, ROADMAP CE-13).
 *
 * The validation of a collection argument whose conformance cannot be
 * decided statically (`overlapsForDeferredValidation()`,
 * `common/type/utils.ts`) gives such a parameter rank 1, and compares the
 * immediate elements of the argument with the elements of the parameter.
 */
function valid(ce: ComputeEngine, json: unknown): boolean {
  return ce.box(json as never).isValid;
}

describe('a matrix is refused when the expression is boxed', () => {
  test.each(['Mean', 'Median', 'Variance', 'Mode', 'Quartiles'])(
    '%s of a matrix literal or of a symbol declared matrix',
    (op) => {
      const ce = new ComputeEngine();
      ce.declare('M', 'matrix');
      expect(valid(ce, [op, ['List', ['List', 1, 2], ['List', 3, 4]]])).toBe(
        false
      );
      expect(valid(ce, [op, 'M'])).toBe(false);
    }
  );

  test('Histogram and Covariance of a list of rows', () => {
    const ce = new ComputeEngine();
    ce.declare('R', 'list<list<number>>');
    expect(valid(ce, ['Histogram', 'R', 2])).toBe(false);
    expect(
      valid(ce, ['Covariance', ['List', ['List', 1, 2], ['List', 3, 4]]])
    ).toBe(false);
  });

  test('a collection of booleans or strings', () => {
    const ce = new ComputeEngine();
    ce.declare('SB', 'set<boolean>');
    expect(valid(ce, ['Mean', ['List', 'True', 'False']])).toBe(false);
    expect(valid(ce, ['Median', ['List', { str: 'a' }, { str: 'b' }]])).toBe(
      false
    );
    expect(valid(ce, ['Mean', 'SB'])).toBe(false);
  });
});

describe('data of every supported shape is accepted', () => {
  test('a vector, several numbers, a set and a range; a tuple is refused', () => {
    const ce = new ComputeEngine();
    const mean = (json: unknown) =>
      ce
        .box(['Mean', json] as never)
        .evaluate()
        .toString();
    expect(mean(['List', 1, 2, 3])).toBe('2');
    expect(mean(['Set', 1, 2, 3])).toBe('2');
    expect(mean(['Range', 1, 10])).toBe('11/2');
    // A tuple is a value, not a collection of data
    // (`docs/plans/2026-11-29-tuple-as-value.md`, item 7).
    expect(mean(['Tuple', 1, 2, 3])).toBe(
      'Error(ErrorCode("incompatible-type", "collection<number> | collection<tuple> | distribution | number", "tuple<integer, integer, integer>"), (1, 2, 3))'
    );
    expect(ce.box(['Mean', 1, 2, 3]).evaluate().toString()).toBe('2');
  });

  test('data with absent cells reaches the handler', () => {
    // A declared type cannot name `missing`: `L` is typed from a value that
    // holds an absent cell. A statistic over a `Missing` datum is `Missing`.
    const ce = new ComputeEngine();
    ce.assign('L', ce.box(['List', 1, 'Missing', 3]));
    expect(valid(ce, ['Mean', 'L'])).toBe(true);
    expect(
      ce
        .box(['Mean', ['List', 1, 'Missing', 3]])
        .evaluate()
        .toString()
    ).toBe('"Missing"');
  });

  test('a collection of pairs at the bivariate statistics', () => {
    const ce = new ComputeEngine();
    const pairs = ['List', ['Tuple', 1, 2], ['Tuple', 2, 4], ['Tuple', 3, 6]];
    expect(ce.box(['Covariance', pairs]).evaluate().toString()).toBe('2');
  });

  test('a collection whose elements are not known yet is deferred', () => {
    const ce = new ComputeEngine();
    ce.declare('S', 'set<unknown>');
    ce.declare('U', 'list');
    expect(valid(ce, ['Histogram', 'S', 2])).toBe(true);
    expect(valid(ce, ['Covariance', 'S', 'S'])).toBe(true);
    expect(valid(ce, ['Mean', 'U'])).toBe(true);
  });

  test('a declared type that shares only the empty list with the data is refused', () => {
    // `list<list<number>>` and `list<boolean>` share the empty list with
    // `collection<nothing | number>`, and nothing else. The variadic data
    // parameter of `Mean` (the overlap admission, `overlapAdmission()` in
    // `boxed-expression/validate.ts`) refuses them, as the required data
    // parameter of `Histogram` does (ROADMAP CE-402).
    const ce = new ComputeEngine();
    ce.declare('R', 'list<list<number>>');
    ce.declare('B', 'list<boolean>');
    expect(valid(ce, ['Mean', 'R'])).toBe(false);
    expect(valid(ce, ['Mean', 'B'])).toBe(false);
    expect(valid(ce, ['Histogram', 'R', 2])).toBe(false);
  });

  test('the arms of a union and a transparent alias are read too', () => {
    const ce = new ComputeEngine();
    ce.declare('U1', 'list<list<number>> | list<string>');
    ce.declare('U2', 'list<list<number>> | string');
    ce.declare('U3', 'list<number> | number');
    ce.declare('U4', 'list<number> | list<string>');
    ce.declareType('rows', 'list<list<number>>', { alias: true });
    ce.declare('A', 'rows');
    ce.declareType('nums', 'list<number>', { alias: true });
    ce.declare('N', 'nums');
    expect(valid(ce, ['Mean', 'U1'])).toBe(false);
    expect(valid(ce, ['Mean', 'U2'])).toBe(false);
    expect(valid(ce, ['Mean', 'A'])).toBe(false);
    // An arm that can hold numbers admits the operand.
    expect(valid(ce, ['Mean', 'U3'])).toBe(true);
    expect(valid(ce, ['Mean', 'U4'])).toBe(true);
    expect(valid(ce, ['Mean', 'N'])).toBe(true);
  });
});

// The first parameter of the bivariate statistics has a union leaf,
// `number | tuple`. An argument whose leaf is a union that shares an arm with
// it (`number | string`, the column of rows that hold a text cell) is
// admitted, as `Mean` admits it, and each element is checked at run time.
describe('a column of rows that hold a string (CE-2408)', () => {
  const columns = `let rows = [["a", 1, 2], ["b", 2, 4.1], ["c", 3, 5.9]]
let xs = map(r => r[2], rows)
let ys = map(r => r[3], rows)
`;
  function run(src: string): { value: string; diagnostics: string[] } {
    const result: any = executeEpsil(new ComputeEngine(), columns + src);
    return {
      value: String(result.value ?? result.result),
      diagnostics: (result.diagnostics ?? []).map((d: any) => d.message),
    };
  }

  test.each([
    ['correlation(xs, ys)', '0.999015263178191950682'],
    ['covariance(xs, ys)', '1.95'],
    ['populationCovariance(xs, ys)', '1.3'],
    ['mean(xs)', '2'],
  ])('%s', (src, expected) => {
    expect(run(src)).toEqual({ value: expected, diagnostics: [] });
  });

  test('a column whose cells are all integers', () => {
    const result: any = executeEpsil(
      new ComputeEngine(),
      `let rows = [["a", 1, 2], ["b", 2, 4], ["c", 3, 7]]
correlation(map(r => r[2], rows), map(r => r[3], rows))`
    );
    expect(String(result.value ?? result.result)).toBe('5/38sqrt(57)');
  });

  test('a string element is an error of that element', () => {
    expect(run('correlation(map(r => r[1], rows), ys)').value).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "Correlation: \\"a\\"")'
    );
  });

  test('a symbol declared with a union element type', () => {
    const ce = new ComputeEngine();
    ce.declare('S', 'list<number | string>');
    ce.declare('B', 'list<string | boolean>');
    for (const op of ['Covariance', 'PopulationCovariance', 'Correlation']) {
      expect(valid(ce, [op, 'S', ['List', 1, 2, 3]])).toBe(true);
      // No arm of `string | boolean` can be a number or a tuple.
      expect(valid(ce, [op, 'B', ['List', 1, 2, 3]])).toBe(false);
    }
  });
});
