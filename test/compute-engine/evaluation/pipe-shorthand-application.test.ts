import { ComputeEngine } from '../../../src/compute-engine';

/**
 * A pipe stage written as a raw APPLICATION mentioning the topic placeholder
 * — the LaTeX operator shorthand `[1,2,3] |> \_^2` (the LaTeX parser leaves
 * it as `Power(_, 2)`) and the call form `xs |> Take(_, 2)`.
 *
 * Two defects are pinned here:
 * - the static type of such a pipe was `unknown` while `[1,2,3] |> \_^2`
 *   evaluates to a `vector<integer^3>`;
 * - lifting the shorthand into a function literal substituted `_` with `_1`
 *   through a canonicalizing `subs`, which auto-declared `_1` in the caller's
 *   scope with the type the body inferred. On one engine, a `\_^2` pipe
 *   followed by a `Take(\_, 2)` pipe threw "Function body must be a scoped
 *   Block expression", and `[1,2,3] |> Sum(\_)` answered the list.
 */

const typeOf = (ce: ComputeEngine, s: string) => ce.parse(s).type.toString();
const valueOf = (ce: ComputeEngine, s: string) =>
  ce.parse(s).evaluate().toString();

describe('LaTeX pipe shorthand: static type', () => {
  const ce = new ComputeEngine();

  test('a broadcastable head over a list of scalars types element-wise', () => {
    expect(typeOf(ce, '[1,2,3] |> \\_^2')).toBe('list<integer<0..>^3>');
    expect(valueOf(ce, '[1,2,3] |> \\_^2')).toBe('[1,4,9]');
    expect(typeOf(ce, '[1,2,3] |> \\_ + 1')).toBe('vector<integer^3>');
    expect(valueOf(ce, '[1,2,3] |> \\_ + 1')).toBe('[2,3,4]');
    expect(typeOf(ce, '[1,2,3] |> \\sin(\\_)')).toBe('vector<real^3>');
  });

  test('a non-broadcastable head over the whole topic', () => {
    expect(typeOf(ce, '[1,2,3] |> \\mathrm{Length}(\\_)')).toBe('integer');
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Length}(\\_)')).toBe('3');
  });

  test('a scalar topic types the applied body', () => {
    expect(typeOf(ce, '5 |> \\_^2')).toBe('integer<25..25>');
    expect(valueOf(ce, '5 |> \\_^2')).toBe('25');
  });

  test('a whole-collection head with an inner broadcast is typed', () => {
    // `Length` takes the topic whole; the inner `\_^2` broadcasts over it
    // and is lifted by the derivation, so the pipe is the scalar length.
    expect(typeOf(ce, '[1,2,3] |> \\mathrm{Length}(\\_^2)')).toBe('integer');
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Length}(\\_^2)')).toBe('3');
    // A broadcastable head over an inner whole-collection application: the
    // parameter is inferred a collection and bound whole, so the value is
    // the scalar 4 and the element-wise typing must not apply.
    expect(typeOf(ce, '[1,2,3] |> \\mathrm{Length}(\\_) + 1')).toBe('integer');
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Length}(\\_) + 1')).toBe('4');
  });

  test('shapes this derivation cannot type stay undecided, never wrong', () => {
    // A held tuple topic has no pure type, and no function maps over a
    // tuple: its square is an `incompatible-type` error. A nested list under
    // a scalar head is either broadcast all the way down or, for a square
    // matrix of numbers under an integer power, read as a matrix power, and
    // the mapped typing names neither shape.
    expect(typeOf(ce, '(1,2) |> \\_^2')).toBe('unknown');
    expect(valueOf(ce, '(1,2) |> \\_^2')).toMatch(
      /^Error\(ErrorCode\("incompatible-type"/
    );
    expect(typeOf(ce, '[[1,2],[3,4]] |> \\_^2')).toBe('unknown');
    // The topic is a square matrix of numbers and the exponent is an
    // integer, so `\_^2` is the matrix power `[[1,2],[3,4]]·[[1,2],[3,4]]`,
    // the same value as `[[1,2],[3,4]]^2` written directly. It is not the
    // element-wise square `[[1,4],[9,16]]`.
    expect(valueOf(ce, '[[1,2],[3,4]] |> \\_^2')).toBe('[[7,10],[15,22]]');
  });
});

describe('LaTeX pipe shorthand: the lifted placeholder does not leak', () => {
  test('a call-form stage after an operator-shorthand stage', () => {
    const ce = new ComputeEngine();
    expect(valueOf(ce, '[1,2,3] |> \\_^2')).toBe('[1,4,9]');
    expect(ce.lookupDefinition('_1')).toBeUndefined();
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Take}(\\_, 2)')).toBe('[1,2]');
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Reverse}(\\_)')).toBe('[3,2,1]');
  });

  test('a scalar shorthand pipe before a collection call-form pipe', () => {
    const ce = new ComputeEngine();
    expect(valueOf(ce, '5 |> \\_^2')).toBe('25');
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Reverse}(\\_)')).toBe('[3,2,1]');
  });

  test('a big op over the piped collection reduces it', () => {
    const ce = new ComputeEngine();
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Sum}(\\_)')).toBe('6');
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Product}(\\_)')).toBe('6');
    expect(valueOf(ce, '[1,2,3] |> \\mathrm{Sum}(2\\_)')).toBe('12');
  });

  test('the other shorthand users still lift', () => {
    const ce = new ComputeEngine();
    expect(valueOf(ce, '\\mathrm{Map}(\\_^2, [1,2,3])')).toBe('[1,4,9]');
    expect(valueOf(ce, '\\mathrm{Filter}([1,2,3,4], \\_ > 2)')).toBe('[3,4]');
    expect(
      ce
        .box(['Apply', ['Power', '_', 2], 3])
        .evaluate()
        .toString()
    ).toBe('9');
  });
});
