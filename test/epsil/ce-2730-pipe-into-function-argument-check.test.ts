import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';

//
// CE-2730: the static check reports a pipe of a value into a function that
// does not accept it, as it reports the call written with parentheses. The
// pipe is the call that the types select (`f(xs)`, `Filter(xs, f)` or
// `Map(f, xs)`), and an operand that this call refuses is reported at that
// operand of the pipe. Before, a stage that is a function literal or the
// name of a function was not checked against the piped value.
//

/** Each error diagnostic of `checkEpsil` for `source`: its message and the
 * text it underlines. */
function errors(source: string): [string, string][] {
  return checkEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => [
      Array.isArray(d.message) ? String(d.message[1]) : String(d.message),
      source.slice(d.range[0], d.range[1]),
    ]);
}

const G = 'function g(n: integer) { n > 2 }\n';

describe('CE-2730: a pipe into a function that does not accept the value', () => {
  test('the name of a function', () => {
    expect(errors(`${G}["a", "b"] |> g`)).toEqual([
      [
        'expected `integer`, got `list<string^2>` at `["a", "b"]`',
        '["a", "b"]',
      ],
    ]);
    // The same report as for the call.
    expect(errors(`${G}g(["a", "b"])`).map(([message]) => message)).toEqual([
      'expected `integer`, got `list<string^2>` at `["a", "b"]`',
    ]);
  });

  test('a function literal', () => {
    expect(errors('["a", "b"] |> (x: integer) => x > 2')).toEqual([
      [
        'expected `integer`, got `list<string^2>` at `["a", "b"]`',
        '["a", "b"]',
      ],
    ]);
    expect(errors('[1, 2] |> (s: string) => length(s)')).toEqual([
      ['expected `string`, got `vector<integer^2>` at `[1, 2]`', '[1, 2]'],
    ]);
  });

  test('a value that is not a list', () => {
    expect(errors('"abc" |> (n: integer) => n + 1')).toEqual([
      ['expected `integer`, got `string` at `abc`', '"abc"'],
    ]);
    expect(errors('(1, 2) |> (n: integer) => n + 1')).toEqual([
      [
        'expected `integer`, got `tuple<integer, integer>` at `(1, 2)`',
        '(1, 2)',
      ],
    ]);
    expect(errors('5 |> isEmpty')).toEqual([
      ['expected `collection`, got `5` at `5`', '5'],
    ]);
  });

  test('a call that is refused as a whole', () => {
    // The error is not an operand of the call: it is the call. It is
    // reported on the statement, as the call written with parentheses is.
    const message =
      'incompatible dimensions at `coordinate 3 vs 2-dimensional point`';
    expect(errors('(1, 2) |> pointZ')).toEqual([[message, '(1, 2) |> pointZ']]);
    expect(errors('pointZ((1, 2))')).toEqual([[message, 'pointZ((1, 2))']]);
    expect(errors('(1, 2, 3) |> pointZ')).toEqual([]);
  });

  test('in a chain, the stage that refuses its value', () => {
    // The report underlines the first operand of the outer pipe, which is
    // the pipe that holds the refused value.
    expect(errors(`${G}["a", "b"] |> g |> length`)).toEqual([
      [
        'expected `integer`, got `list<string^2>` at `["a", "b"]`',
        '["a", "b"] |> g',
      ],
    ]);
  });
});

describe('CE-2730: a pipe into a function that accepts the value is not reported', () => {
  test.each([
    // The function takes each element.
    `${G}[1, 2, 3] |> g`,
    '1..10 |> isPrime |> x => x^2 |> sum',
    '[(1, 2), (3, 4)] |> ((p, q)) => p + q',
    // An element that can fit is accepted; the evaluation reports the one
    // that does not.
    '[1, "a"] |> (n: integer) => n + 1',
    // The function takes the value whole.
    '[1, 2, 3] |> l => length(l)',
    '[[1, 2], [3, 4]] |> (m: matrix) => m^2',
    '16 |> sqrt',
    '(x => x^2 - 4) |> solve',
    // The types do not select a call: nothing is checked.
    'function f(xs) { xs |> x => x > 2 }\nf([1, 2, 3])',
    // A name with no definition.
    '[1, 2] |> undefinedName',
  ])('%s', (source) => expect(errors(source)).toEqual([]));
});
