/**
 * CE-3044: the derivative of a function whose body is an `If` with no else
 * of a list arm (a Desmos restriction of a list, Tycho `ts1xnav3zr`).
 *
 * The closed form of `D` is a new expression, lowered in place of the `D`
 * node: it has the places of that node. Its list of NaN stands for the
 * absent list where the `D` is read by an operator that cannot tell the two
 * apart (the result, arithmetic, `At`, a reduction). A `Length`, a
 * discharge or an element of a list declines, as for a node of the program.
 *
 * `f'(x)` is `Apply(Derivative(f, 1), x)`: the closed form is a function
 * literal, and its body is the value of the `Apply` when the `Apply` is not
 * mapped over a list argument. A function literal written in the program
 * has the same rule.
 */

import { compile } from '../../../src/compile';
import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();
ce.declare('I', 'list<real>');
ce.declare('x', 'real');
// `f(u) = 2I - 0.5cos(u) - 1.1 {π < u}`
ce.assign(
  'f',
  ce.box([
    'Function',
    [
      'If',
      ['Less', 'Pi', 'u'],
      [
        'Add',
        ['Multiply', 2, 'I'],
        ['Negate', ['Multiply', 0.5, ['Cos', 'u']]],
        -1.1,
      ],
    ],
    'u',
  ])
);

const box = (json: unknown) => ce.box(json as never);
const JS = {
  to: 'javascript',
  mode: 'strict',
  inputs: { x: 'real', I: 'list<real>' },
  fallback: false,
} as const;
const I = [0, 0.5, 1];
const D = ['D', ['f', 'x'], 'x'];

/** A number to 9 digits, `'NaN'`, or a list of such values. */
function plain(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(plain);
  if (typeof v !== 'number') return v;
  return Number.isNaN(v) ? 'NaN' : Number(v.toPrecision(9));
}

/** The compiled value of `e` at `x`, with the list `I`. */
const js = (e: unknown, x: number) => {
  const c = compile(box(e), JS as never);
  expect(c.success).toBe(true);
  return plain(c.run!({ x, I } as never));
};

/** The interpreter's value of `e` at `x`, with the list `I`. */
const interpreted = (e: unknown, x: number) =>
  ce.withValues({ x, I: box(['List', ...I]) } as never, () => {
    const v = box(e).evaluate().N();
    return v.operator === 'List' ? plain(v.ops!.map((y) => y.re)) : v.symbol;
  });

/** The message of a compilation that throws, or `undefined`. */
function failure(e: unknown): string | undefined {
  try {
    compile(box(e), JS as never);
  } catch (x) {
    return (x as { diagnostic?: { message: string } }).diagnostic?.message;
  }
  return undefined;
}

const DECLINED =
  /an `If` with no else of a list arm whose value is read by other than `At`, `First`, `Last`, a point coordinate, an arithmetic operator or a reduction/;

describe('CE-3044: the derivative of a restricted function of a list', () => {
  test('the derivative is the result', () => {
    const expected = I.map(() => plain(0.5 * Math.sin(4)));
    expect(js(D, 4)).toEqual(expected);
    expect(interpreted(D, 4)).toEqual(expected);
    // The branch is not taken, so the derivative is `Missing`, as `f(1)` is. Compiled
    // code gives a list of NaN (a caveat).
    expect(js(D, 1)).toEqual(['NaN', 'NaN', 'NaN']);
    expect(interpreted(D, 1)).toBe('Missing');
  });

  test("the witness: f(x)/f'(x)", () => {
    const e = ['Divide', ['f', 'x'], D];
    for (const x of [4, 5.5]) expect(js(e, x)).toEqual(interpreted(e, x));
    // The branch is not taken: a list of NaN is a caveat of compiled code.
    expect(js(e, 1)).toEqual(['NaN', 'NaN', 'NaN']);
    expect(interpreted(e, 1)).toBe('Missing');
  });

  test('At and a reduction of the derivative', () => {
    expect(js(['At', D, 2], 4)).toBe(plain(0.5 * Math.sin(4)));
    expect(js(['At', D, 2], 1)).toBe('NaN');
    expect(js(['Sum', D], 4)).toBe(plain(1.5 * Math.sin(4)));
  });

  test('a reader that tells an absent list from a list of NaN declines', () => {
    expect(failure(['Length', D])).toMatch(DECLINED);
    expect(failure(['IsMissing', D])).toMatch(DECLINED);
    expect(failure(['Coalesce', D, ['List', 7]])).toMatch(DECLINED);
    expect(failure(['List', D, 1])).toMatch(DECLINED);
  });

  test("f'(x), the application of the closed form of `Derivative`", () => {
    const fp = ['Apply', ['Derivative', 'f', 1], 'x'];
    for (const x of [4, 1]) expect(js(fp, x)).toEqual(js(D, x));
    // The LaTeX of the witness.
    const e = ce.parse("\\frac{f(x)}{f'(x)}").json;
    expect(e).toEqual(['Divide', ['f', 'x'], fp]);
    for (const x of [4, 5.5]) expect(js(e, x)).toEqual(interpreted(e, x));
    // The interpreter gives `Missing`: a list of NaN (a caveat).
    expect(js(e, 1)).toEqual(['NaN', 'NaN', 'NaN']);
    expect(interpreted(e, 1)).toBe('Missing');
    expect(js(['At', fp, 2], 1)).toBe('NaN');
    expect(failure(['Length', fp])).toMatch(DECLINED);
    expect(failure(['IsMissing', fp])).toMatch(DECLINED);
    expect(failure(['List', fp, 1])).toMatch(DECLINED);
  });

  test('the application of a function literal written in the program', () => {
    const lit = [
      'Function',
      ['If', ['Less', 0, 'u'], ['Multiply', 'u', 'I']],
      'u',
    ];
    const e = ['Apply', lit, 'x'];
    expect(js(e, 2)).toEqual([0, 1, 2]);
    expect(js(e, -1)).toEqual(['NaN', 'NaN', 'NaN']);
    expect(interpreted(e, -1)).toBe('Missing');
    expect(failure(['Length', e])).toMatch(DECLINED);
    // Mapped over a list argument, the value of the `Apply` is a list of
    // the values of the body: a list of NaN would be an element of it.
    const mapped = [
      'Apply',
      [
        'Function',
        ['If', ['Less', 0, 'x'], ['Multiply', 'u', 'I']],
        ['Typed', 'u', "'broadcastable<real>'"],
      ],
      ['List', 4, 1],
    ];
    expect(failure(mapped)).toMatch(DECLINED);
  });

  // Each occurrence is a node of its own, with its own closed form: each is
  // checked by itself, whatever the order of the operands.
  test('a program that also reads the derivative with `Length`', () => {
    const fp = ['Apply', ['Derivative', 'f', 1], 'x'];
    const whole = ['At', fp, 1];
    expect(failure(['Add', whole, ['Length', fp]])).toMatch(DECLINED);
    expect(failure(['Add', ['Length', fp], whole])).toMatch(DECLINED);
    expect(failure(['Add', ['At', D, 1], ['Length', D]])).toMatch(DECLINED);
    expect(failure(['Add', ['Length', D], ['At', D, 1]])).toMatch(DECLINED);
  });

  test('one `Apply` of a user function body, whole and then mapped', () => {
    // `g(t)` applies a literal of a `broadcastable` parameter to `t`: whole
    // for `g(2)`, mapped for `g(J)`.
    ce.declare('J', 'list<real>');
    ce.assign(
      'g',
      box([
        'Function',
        [
          'Apply',
          [
            'Function',
            ['If', ['Less', 0, 'x'], ['Multiply', 'u', 'I']],
            ['Typed', 'u', "'broadcastable<real>'"],
          ],
          't',
        ],
        't',
      ])
    );
    const scalar = ['First', ['g', 2]];
    const mapped = ['First', ['First', ['g', 'J']]];
    expect(failure(['Add', scalar, mapped])).toMatch(DECLINED);
    expect(failure(['Add', mapped, scalar])).toMatch(DECLINED);
  });
});
