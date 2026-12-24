import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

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

describe('A slot in the operand of a calculus operator (CE-4421)', () => {
  const run = (source: string) => {
    const printed: string[] = [];
    const spy = jest
      .spyOn(console, 'log')
      .mockImplementation((...args: unknown[]) => {
        printed.push(args.join(' '));
      });
    try {
      const { value } = executeEpsil(new ComputeEngine(), source);
      return printed.length > 0 ? printed.join('\n') : value?.toString();
    } finally {
      spy.mockRestore();
    }
  };

  test.each([
    // The programs of the issue, as written.
    ['print(3 |> integrate(_*t, t))', '3/2 * t^2'],
    ['print(3 |> integrate(_*t, (t, 0, 1)))', '3/2'],
    ['3 |> [integrate(_*t, (t, 0, 1))]', '[3/2]'],
    ['3 |> (x => integrate(x*t, (t, 0, 1)))', '3/2'],
    ['3 |> D(_*t^2, t)', '6t'],
    ['3 |> limit(_*t, t, 2)', '6'],
    ['map(integrate(_*t, (t, 0, 1)), [1, 2])', '[1/2,1]'],
    // The slot is not the variable of the integral.
    ['3 |> integrate(_1*t, (t, 0, 1))', '3/2'],
    ['3 |> integrate(_^2, (t, 0, 1))', '9'],
    ['3 |> integrate(_*t, (t, 0, _))', '27/2'],
    ['3 |> integrate((_*t, _), (t, 0, 1))', '(3/2, 3)'],
    ['3 |> integrate(_*t*s, (t, 0, 1), (s, 0, 1))', '3/4'],
    ['3 |> integrate(_*t, (t, 0, 1)) |> _ + 1', '5/2'],
    ['[1, 2] |> integrate(_*t, (t, 0, 1))', '[1/2,1]'],
    ['3 |> integrate(_*_1*t, (t, 0, 1))', '9/2'],
    ['sin |> integrate(_1(t), (t, 0, 1))', '1 - cos(1)'],
    // A slot that alone is the integrand can hold a function or a formula.
    ['3 |> integrate(_, (t, 0, 1))', '3'],
    ['t^2 |> [integrate(_, (t, 0, 1))]', '[1/3]'],
    // With no variable in the limits, the slot is the variable.
    ['integrate(_^2, (0, 1))', '1/3'],
    ['integrate(_^2, (_, 0, 1))', '1/3'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  // The variable of the operator is also the variable of the piped formula,
  // as for the parameter of a written function.
  test.each([
    ['integrate(_*t, (t, 0, 1))', '1/4'],
    ['integrate(_1*t, (t, 0, 1))', '1/4'],
    ['[integrate(_*t, (t, 0, 1))]', '[1/4]'],
    ['integrate(_*t, t)', '1/4 * t^4'],
    ['D(_*t, t)', '3t^2'],
    ['limit(_*t, t, 2)', '8'],
    ['limit(_1*t, t, 2)', '8'],
    ['solve(_ - 4, t)', '[2,-2]'],
  ])('t^2 |> %s', (stage, expected) => {
    expect(run(`t^2 |> ${stage}`)).toBe(expected);
    expect(run(`t^2 |> (x => ${stage.replace(/_1?/, 'x')})`)).toBe(expected);
    if (!stage.startsWith('['))
      expect(run(`map(${stage}, [t^2])`)).toBe(
        run(`map(x => ${stage.replace(/_1?/, 'x')}, [t^2])`)
      );
  });

  test.each([
    // A formula given to a slot of a function that is not in a pipe.
    ['map(D(_, t), [t^2])', '[2t]'],
    ['map(integrate(_, (t, 0, 1)), [t^2])', '[1/3]'],
    // The slot is the variable of the numeric operator, not an argument.
    ['round(1000 * ND(integrate(_, (t, 0, 1)), 2))', '1000'],
    ['limit(D(_^2*t, t), 2)', '4'],
    // Also in a callback, when the operator names no variable.
    ['map(limit(_^2, 2), [1, 2])', '[4,4]'],
    ['map(integrate(_^2, (0, 1)), [1, 2])', '[1/3,1/3]'],
    ['map(_ * limit(_^2, 2), [1, 2])', '[4,8]'],
    ['map(limit(_, 2), [t^2])', '[4]'],
    // A slot next to a calculus operator that does not hold it.
    ['x^2 |> replaceAll(_, Rule(x, D(y^2, y)))', '4y^2'],
    ['let e = x^2; e |> replaceAll(_1, Rule(x, D(t^2, t)))', '4t^2'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test.each([
    ['3 |> \\int_0^1 \\_ t dt', '3/2'],
    ['t^2 |> \\int_0^1 \\_ t dt', '1/4'],
    // A slot before a parenthesis is a factor of a product.
    ['\\operatorname{Map}(\\_(a+b),[1,2])', '[a + b,2(a + b)]'],
    ['\\operatorname{Filter}([1,2,3], \\_(2)>3)', '[2,3]'],
  ])('LaTeX: %s', (latex, expected) => {
    expect(valueOf(new ComputeEngine(), latex)).toBe(expected);
  });

  test('the stored form keeps the slot free', () => {
    const ce = new ComputeEngine();
    const integral = ce.expr([
      'Integrate',
      ['Multiply', '_', 't'],
      ['Limits', 't', 0, 1],
    ]);
    expect(integral.json).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', '_', 't']], 't'],
      ['Limits', 't', 0, 1],
    ]);
  });
});
