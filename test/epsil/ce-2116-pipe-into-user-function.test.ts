import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';

//
// CE-2116: a pipe into a user function has the type of the call of that
// function. `t |> nr`, with `nr` returning `nothing`, used in a sum gives the
// error that `nr(t)` gives. Before, the stage `nr` was held unbound, the pipe
// was typed `unknown`, and the static check reported nothing.
//

const NR = 'function nr(t: real) -> nothing { figureDraw(0) }\n';

/** Each error diagnostic of `checkEpsil` for `body` after the function `nr`:
 * its message and the text it underlines. */
function errors(body: string): [string, string][] {
  const ce = new ComputeEngine();
  ce.declare('figureDraw', {
    signature: '(any) -> nothing',
    pure: false,
    evaluate: () => ce.symbol('Nothing'),
  });
  const src = `${NR}${body}`;
  return checkEpsil(ce, src)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => [
      Array.isArray(d.message) ? String(d.message[1]) : String(d.message),
      src.slice(d.range[0], d.range[1]),
    ]);
}

describe('CE-2116: a pipe into a function that returns nothing', () => {
  test('in a sum is an error, as the call is', () => {
    expect(errors('let t = 2\nlet q = (t |> nr) + 3')).toEqual([
      ['expected `number`, got `nothing` at `t |> nr`', 't |> nr'],
    ]);
    expect(errors('let t = 2\nlet q = nr(t) + 3')).toEqual([
      ['expected `number`, got `nothing` at `nr(t)`', 'nr(t)'],
    ]);
  });

  test('gives its type to a local', () => {
    expect(errors('let t = 2\nlet y = t |> nr\nlet z = y + 3')).toEqual([
      ['expected `number`, got `nothing` at `y`', 'y'],
    ]);
  });

  test('in a function body is an error', () => {
    expect(
      errors('function g(t: real) -> nothing { figureDraw((t |> nr) + 3) }')
    ).toEqual([['expected `number`, got `nothing` at `t |> nr`', 't |> nr']]);
  });

  test('into a host function is an error', () => {
    expect(errors('let t = 2\nlet q = (t |> figureDraw) + 3')).toEqual([
      [
        'expected `number`, got `nothing` at `t |> figureDraw`',
        't |> figureDraw',
      ],
    ]);
  });

  test('alone is not an error', () => {
    expect(errors('let t = 2\nt |> nr')).toEqual([]);
  });

  test('a parameter with the name of the function is not typed by it', () => {
    // The parameter `nr` is the function that the pipe calls.
    expect(
      errors('function g(nr: (real) -> real) -> real { (2 |> nr) + 3 }')
    ).toEqual([]);
  });
});
