/**
 * CE-2112: a timer callback gives to a function of the host (`keeps: false`)
 * a pixel function that calls a protocol method (`src.get(x, y)`). The
 * engine holds the dispatcher of the method, so the callback compiles when
 * the body of each implementation that the call can select reads only what
 * the engine holds, as for a user function.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

const PRELUDE = `
protocol GridOps {
  function get(self: Self, x: integer, y: integer) -> real
  function unheld(self: Self) -> real
  function fill(self: Self, c: any) -> real
}
type Grid = tuple<width: integer, cells: list<real>> is GridOps {
  function get(self: Grid, x: integer, y: integer) -> real { self.cells[y * self.width + x + 1] }
  function unheld(self: Grid) -> real { q }
  function fill(self: Grid, c: any) -> real { hostFill(self, c) }
}
let src = Grid(2, [1, 2, 3, 4])
let dst = Grid(2, [0, 0, 0, 0])
function copyIt(x, y) { src.get(x, y) }
function untyped(b, x, y) { b.get(x, y) }
`;

/** A second conformance of `GridOps`, whose `get` reads `q`. */
const OTHER = `
type Other = tuple<n: integer> is GridOps {
  function get(self: Other, x: integer, y: integer) -> real { q }
  function unheld(self: Other) -> real { q }
  function fill(self: Other, c: any) -> real { hostFill(self, c) }
}
`;

/** An engine whose `hostFill(b, f)` gives `f(1, 1)`, computed by the
 *  engine, and an input `q` with no value, with the definitions `more`. */
function engine(more = ''): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('hostFill', {
    signature: '(any, any) -> real',
    keeps: false,
    evaluate: ([, f]) =>
      ce.function('Apply', [f, ce.number(1), ce.number(1)]).N(),
  });
  ce.declare('q', 'real');
  executeEpsil(ce, PRELUDE);
  if (more) executeEpsil(ce, more);
  return ce;
}

/** The compiled value and the interpreter's value of the callback
 *  `program` at `t`, or the message of the decline. */
function both(program: string, t: number, more = '') {
  const ce = engine(more);
  const frame = executeEpsil(ce, program).value;
  const r = compile(frame, { to: 'javascript' });
  return {
    success: r.success,
    message: r.diagnostic?.message ?? '',
    compiled: r.success ? (r.run as (t: number) => unknown)(t) : undefined,
    interpreted: ce.function('Apply', [frame, ce.number(t)]).N().re,
  };
}

describe('CE-2112: A PROTOCOL METHOD IN A FUNCTION GIVEN TO THE HOST', () => {
  test.each([
    // The witness: a pixel function that reads another picture.
    ['(t: real) => do { dst.fill((x, y) => src.get(x, y)) }', 4],
    // A named function that does.
    ['(t: real) => do { dst.fill(copyIt) }', 4],
    // With a local of the callback, captured (CE-1988).
    ['(t: real) => do { let k = t; dst.fill((x, y) => src.get(x, y) + k) }', 7],
    // Through a function whose receiver has no static type.
    ['(t: real) => dst.fill((x, y) => untyped(src, x, y) + t)', 7],
  ])('%s compiles and gives the interpreter`s value', (program, value) => {
    const r = both(program, 3);
    expect(r.message).toBe('');
    expect(r.success).toBe(true);
    expect(r.compiled).toBe(value);
    expect(r.interpreted).toBe(value);
  });

  test.each([
    // An implementation that reads an input of no value.
    '(t: real) => dst.fill((x, y) => src.unheld() + t)',
    // A receiver of no static type: `Other`'s `get`, which reads `q`, can be
    // selected.
    '(t: real) => dst.fill((x, y) => untyped(src, x, y) + t)',
  ])('%s declines: a body reads q', (program) => {
    const r = both(program, 3, OTHER);
    expect(r.success).toBe(false);
    expect(r.message).toMatch(
      /a function value given to a function that reads q, a name of the compiled code or an input, which the engine does not hold/
    );
  });

  test('a receiver of a static type follows only its own implementation', () => {
    const r = both(
      '(t: real) => dst.fill((x, y) => src.get(x, y) + t)',
      3,
      OTHER
    );
    expect(r.message).toBe('');
    expect(r.compiled).toBe(7);
    expect(r.interpreted).toBe(7);
  });

  test('an implementation whose body the compiler does not read declines', () => {
    // A conditional conformance: `implementations()` gives no body for it.
    const r = both(
      '(t: real) => hostFill(xs, (x, y) => xs.size() + t)',
      3,
      `protocol Sized { function size(self: Self) -> real }
type list<T> is Sized where T: number { function size(self: Self) -> real { q } }
let xs = [1, 2, 3]`
    );
    expect(r.success).toBe(false);
    expect(r.message).toMatch(
      /calls size, a protocol method with an implementation whose body the compiler does not read/
    );
  });
});
