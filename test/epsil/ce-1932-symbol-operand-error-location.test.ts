import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';

//
// CE-1932: the error of an operand of a sum names the symbol `y` ("expected
// `number`, got `nothing` at `y`"). Its frame `Add argument 1` names each sum
// of the statement, also the canonical sum of a subtraction such as `t - 1`.
// The locator selects the one sum that has the operand `y`. Before, it
// underlined the whole statement.
//

const NR = 'function nr(t: real) -> nothing { figureDraw(0) }\n';

/** The text underlined by each error diagnostic of `checkEpsil` for the
 * function `g` with the body `body`. */
function underlines(body: string): string[] {
  const ce = new ComputeEngine();
  ce.declare('figureDraw', {
    signature: '(any) -> nothing',
    pure: false,
    evaluate: () => ce.symbol('Nothing'),
  });
  const src = `${NR}function g(t: real) -> nothing { ${body} }`;
  return checkEpsil(ce, src)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => src.slice(d.range[0], d.range[1]));
}

describe('CE-1932: a type error at a symbol operand of one of two sums', () => {
  test.each([
    ['let y = nr(t - 1)\n  figureDraw(y + 1)'],
    ['let y = nr(t + 1)\n  figureDraw(y + 1)'],
    ['let y = nr(t - 1)\n  figureDraw(y - 1)'],
    ['let y = nr(t)\n  figureDraw([y + 1, t - 2])'],
    ['let y = nr(t)\n  figureDraw([t + 1, y * 2, t * 3])'],
    // The canonical sum `Add(1, y, 2)` is flat, and its frame
    // `Add argument 2` does not count the written operands.
    ['let y = nr(t - 1)\n  figureDraw(1 + y + 2)'],
    ['let y = nr(t - 1)\n  figureDraw(t - 1 + y)'],
  ])('%s underlines y', (body) => {
    expect(underlines(body)).toEqual(['y']);
  });

  test('the same body without a second sum underlines y', () => {
    expect(underlines('let y = nr(t)\n  figureDraw(y + 1)')).toEqual(['y']);
  });

  test('when two sums have the operand y, the statement is underlined', () => {
    // Either sum can have made the error.
    const [range] = underlines('let y = nr(t)\n  figureDraw([y + 1, y + 2])');
    expect(range.startsWith('function g')).toBe(true);
  });
});

//
// CE-1981: with one sum, the frame of the flat canonical sum `Add(1, y, 2)`
// is `Add argument 2`, and the static check has no map from that index to a
// written operand. The locator selects the written operand that is the value
// the error names. Before, it read the index as a written position and
// underlined the `2`.
//
describe('CE-1981: a type error at a symbol operand of one sum of three terms', () => {
  test.each([
    ['let y = nr(t)\n  figureDraw(1 + y + 2)'],
    ['let y = nr(t)\n  figureDraw(1 + (y + 2))'],
    ['let y = nr(t)\n  figureDraw(2 * y * 3)'],
    ['let y = nr(t)\n  figureDraw(1 + 2 + y)'],
  ])('%s underlines y', (body) => {
    expect(underlines(body)).toEqual(['y']);
  });

  test.each([
    ['figureDraw(nr(t) + 3)'],
    ['figureDraw(2 + nr(t) + 3)'],
    ['figureDraw(2 * nr(t) * 3)'],
  ])('%s underlines nr(t)', (body) => {
    expect(underlines(body)).toEqual(['nr(t)']);
  });

  // The error names the canonical call `nr(t + 1)`, not the written one.
  test.each([
    ['figureDraw(nr(1 + t) + 3)', 'nr(1 + t)'],
    ['figureDraw(3 + nr(t - 1))', 'nr(t - 1)'],
    ['figureDraw(2 * nr(1 + t))', 'nr(1 + t)'],
    ['figureDraw(t + nr(t / 2))', 'nr(t / 2)'],
  ])('%s underlines the call', (body, call) => {
    expect(underlines(body)).toEqual([call]);
  });

  test('a string operand of a sum of three terms is underlined', () => {
    expect(underlines('figureDraw(1 + "a" + 2)')).toEqual(['"a"']);
  });

  test('when the sum has the operand y twice, the sum is underlined', () => {
    expect(underlines('let y = nr(t)\n  figureDraw(y + y + 2)')).toEqual([
      'y + y + 2',
    ]);
  });
});
