/**
 * `Apply` of a function literal whose parameters are typed (CE-1469; README
 * of `src/compute-engine/compilation/ir/`, "User functions"). A parameter
 * declared a list or a tuple binds its argument whole, as the interpreter
 * does; a list argument at a `broadcastable` parameter is mapped over, as
 * the interpreter maps it; a scalar argument of the
 * parameter's lane, or a real at an integer parameter, binds even when its
 * type does not prove the parameter's (CE-1503); an argument of another
 * shape declines. A list argument at an untyped parameter of a signature
 * that the interpreter does not map binds whole (CE-1909).
 *
 * Each case states the interpreter's value, which the test checks, and the
 * value of the code on JavaScript (or a decline).
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import type { Expression } from '../../../../src/compute-engine/global-types';

type Json = unknown;
type Value = number | number[];

const typed = (name: string, type: string) => ['Typed', name, `'${type}'`];

/** The witness of CE-1469: Tycho binds the inputs of an action body so. */
const WITNESS = [
  'Apply',
  [
    'Function',
    ['Block', ['Add', ['At', 'H', 1], 'n']],
    typed('H', 'list<real>'),
    typed('n', 'integer'),
  ],
  'L',
  5,
];

function engine(listType = 'list<real>'): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('L', listType);
  ce.declare('x', 'real');
  ce.declare('E', 'list<real | infinity>');
  return ce;
}

/** The interpreter's value at the inputs, as `toString()` prints it. */
function interpret(e: Expression, inputs: Record<string, Value>): string {
  const ce = e.engine;
  const subs = Object.fromEntries(
    Object.entries(inputs).map(([k, v]) => [
      k,
      Array.isArray(v) ? ce.box(['List', ...v]) : ce.number(v),
    ])
  );
  return e.subs(subs).evaluate().toString();
}

/** The message of a compilation that throws, or `undefined`. */
function failure(f: () => unknown): string | undefined {
  try {
    f();
  } catch (x) {
    return (x as { diagnostic?: { message: string } }).diagnostic?.message;
  }
  return undefined;
}

const INPUTS = { L: [2, 3, 4], x: 0.5 };

describe('Apply of a function literal with typed parameters', () => {
  // prettier-ignore
  test.each<[string, Json, string, Value, Record<string, Value>?]>([
    // (a) A list parameter binds the list whole.
    ['the witness', WITNESS, '7', 7],
    ['the witness, another list', WITNESS, '7.5', 7.5, { L: [2.5, 3, 4] }],
    ['a list parameter read whole', ['Apply', ['Function', ['Length', 'H'], typed('H', 'list<real>')], 'L'], '3', 3],
    ['a list parameter summed', ['Apply', ['Function', ['Sum', ['At', 'H', 'i'], ['Limits', 'i', 1, ['Length', 'H']]], typed('H', 'list<real>')], 'L'], '9', 9],
    ['a list parameter and an untyped scalar parameter', ['Apply', ['Function', ['Add', ['At', 'H', 1], 'n'], typed('H', 'list<real>'), 'n'], 'L', 5], '7', 7],
    ['a list parameter and a real input', ['Apply', ['Function', ['Add', ['At', 'H', 1], 'k'], typed('H', 'list<real>'), typed('k', 'real')], 'L', 'x'], '2.5', 2.5],
    ['a body that reads a local outside', ['Block', ['Declare', 'q', "'real'", 10], ['Apply', ['Function', ['Add', ['At', 'H', 1], 'q'], typed('H', 'list<real>')], 'L']], '12', 12],
    // The interpreter refuses a list with an element that the element type
    // of its parameter refuses (CE-2272). The static type `list<real>` of
    // `L` does not show the error, so the compiled value is unspecified; the
    // compiled list keeps its lane (CE-1483).
    ['a list of reals at a list<integer> parameter', ['Apply', ['Function', ['At', 'H', 1], typed('H', 'list<integer>')], 'L'], 'Error(ErrorCode("incompatible-type", "list<integer>", "vector<real^3>"), [2.5,3,4])', 2.5, { L: [2.5, 3, 4] }],
    // A list at an untyped parameter that the body reads by index: the
    // signature is not scalar, so the interpreter binds it whole (CE-1909).
    ['the witness with untyped parameters', ['Apply', ['Function', ['Block', ['Add', ['At', 'H', 1], 'n']], 'H', 'n'], 'L', 5], '7', 7],
    ['a tuple parameter binds the point whole', ['Apply', ['Function', ['Add', ['At', 'p', 1], ['At', 'p', 2]], typed('p', 'tuple<real, real>')], ['Tuple', 1, 'x']], '1.5', 1.5],
    // A stated union, settled by the type of the argument (CE-2876).
    ['a union type given a scalar', ['Apply', ['Function', ['Add', ['At', 'H', 1], 'k'], typed('H', 'list<real>'), typed('k', 'real | list<real>')], 'L', 1], '3', 3],
    // (b) A `broadcastable` scalar parameter maps over a list.
    ['a real parameter over a list', ['Apply', ['Function', ['Multiply', 2, 'k'], typed('k', 'broadcastable<real>')], 'L'], '[4,6,8]', [4, 6, 8]],
    ['a real parameter over a list, an integer beside it', ['Apply', ['Function', ['Add', 'k', 'n'], typed('k', 'broadcastable<real>'), typed('n', 'integer')], 'L', 5], '[7,8,9]', [7, 8, 9]],
    ['a real parameter over a literal list', ['Apply', ['Function', ['Add', 'k', 1], typed('k', 'broadcastable<real>')], ['List', 1, 'x']], '[2,1.5]', [2, 1.5]],
    ['a reducer per element', ['Apply', ['Function', ['Max', 0, 'k'], typed('k', 'broadcastable<number>')], 'L'], '[0,2,3]', [0, 2, 3], { L: [-1, 2, 3] }],
    ['an unused parameter still maps', ['Apply', ['Function', 7, typed('k', 'broadcastable<number>')], 'L'], '[7,7,7]', [7, 7, 7]],
    ['a sum per upper bound', ['Apply', ['Function', ['Sum', ['Power', 2, 'i'], ['Limits', 'i', 1, 'k']], typed('k', 'broadcastable<number>')], 'L'], '[6,14,30]', [6, 14, 30]],
    ['a list of extended reals in a condition', ['Apply', ['Function', ['If', ['Greater', 'k', 0], 1, 2], typed('k', 'broadcastable<real>')], 'E'], '[2,1]', [2, 1], { E: [-1, 1] }],
    ['a list bound whole beside two mapped lists', ['Apply', ['Function', ['Which', ['Greater', 'k', 'n'], ['At', 'H', 1], 'True', 'n'], typed('k', 'broadcastable<real>'), typed('n', 'broadcastable<real>'), typed('H', 'list<real>')], 'L', ['List', 1, 5, 3], ['List', 9, 8]], '[9,5,9]', [9, 5, 9]],
    // (d) An argument whose engine type does not prove the parameter's type
    // binds: a value outside the parameter's type is unspecified in
    // compiled code (user decision 2026-11-19, CE-1503). Inside it, the
    // compiled value is the interpreter's.
    ['a real at an integer parameter', ['Apply', ['Function', ['Add', 'k', 1], typed('k', 'integer')], 'x'], '3', 3, { x: 2 }],
    ['a list of reals mapped at an integer parameter', ['Apply', ['Function', ['Add', 'k', 1], typed('k', 'broadcastable<integer>')], 'L'], '[3,4,5]', [3, 4, 5]],
    ['a real at a real<0..1> parameter', ['Apply', ['Function', ['Add', 'k', 1], typed('k', 'real<0..1>')], 'x'], '1.5', 1.5],
    ['a list mapped at a real<0..1> parameter', ['Apply', ['Function', ['Add', 'k', 1], typed('k', 'broadcastable<real<0..1>>')], 'L'], '[1.25,1.5]', [1.25, 1.5], { L: [0.25, 0.5] }],
  ])('%s', (_, json, interpreted, value, inputs = INPUTS) => {
    const ce = engine();
    const e = ce.box(json as never);
    expect(interpret(e, { ...INPUTS, ...inputs })).toBe(interpreted);
    const run = compile(e, { fallback: false }).run as (
      v: Record<string, Value>
    ) => Value;
    expect(run({ ...INPUTS, ...inputs })).toEqual(value);
  });

  test('named calls and Apply map one list and bind the other whole', () => {
    const ce = engine();
    ce.declare('M', 'list<real>');
    const literal = ce.box([
      'Function',
      ['Add', 'k', ['At', 'H', 1]],
      typed('k', 'broadcastable<real>'),
      typed('H', 'list<real>'),
    ] as never);
    ce.assign('g', literal);
    for (const e of [
      ce.box(['g', 'L', 'M']),
      ce.function('Apply', [literal, ce.symbol('L'), ce.symbol('M')]),
    ]) {
      const run = compile(e, { fallback: false }).run!;
      for (const L of [[1, 2, 3], [4]]) {
        const inputs = { L, M: [0.5, 9] };
        const expected = L.map((x) => x + 0.5);
        expect(interpret(e, inputs)).toBe(JSON.stringify(expected));
        expect(run(inputs as never)).toEqual(expected);
      }
    }
  });

  test('a declared broadcast checks lengths even for an unused parameter', () => {
    const ce = engine();
    ce.declare('M', 'list<real>');
    const e = ce.box([
      'Apply',
      ['Function', 'k', typed('k', 'broadcastable<real>'), typed('n', 'broadcastable<real>')],
      'L',
      'M',
    ] as never);
    const run = compile(e, { fallback: false }).run!;
    expect(run({ L: [], M: [] })).toEqual([]);
    expect(run({ L: [1, 2], M: [3, 4] })).toEqual([1, 2]);
    const inputs = { L: [1, 2], M: [3] };
    expect(interpret(e, inputs)).toContain('incompatible-dimensions');
    expect(() => run(inputs)).toThrow(/incompatible-dimensions/);
  });

  // (c) An argument whose shape does not fit the parameter's declines. An
  // argument whose engine type does not prove the parameter's scalar type
  // compiles (see (d)); the interpreter does not check a list against the
  // type of its parameter: it reads the list whole.
  // prettier-ignore
  test.each<[string, Json, string | undefined, RegExp, string?]>([
    ['a list of no stated length at a list<real^3> parameter', ['Apply', ['Function', ['At', 'H', 1], typed('H', 'list<real^3>')], 'L'], '2.5', /not `vector<real\^3>`, the type of its parameter `H`/],
    // The canonical form gives the error, of the static type `error`.
    ['a point at a list parameter', ['Apply', ['Function', ['At', 'H', 1], typed('H', 'list<real>')], ['Tuple', 'x', 1]], 'Error(ErrorCode("incompatible-type", "list<real>", "tuple<real, integer>"), (0.5, 1))', /static type error/],
  ])('%s declines', (_, json, interpreted, cause) => {
    const ce = engine();
    const e = ce.box(json as never);
    if (interpreted !== undefined)
      expect(interpret(e, { ...INPUTS, L: [2.5, 3, 4], E: [Infinity, 1] })).toBe(interpreted);
    expect(failure(() => compile(e, { fallback: false }))).toMatch(cause);
  });

  test('the witness on GLSL, a list of a stated length', () => {
    const ce = engine('list<real^3>');
    const result = compile(ce.box(WITNESS as never), {
      to: 'glsl',
      fallback: false,
    });
    expect(result.success).toBe(true);
  });

  test('the witness on GLSL, a list of a run-time length declines', () => {
    const ce = engine();
    expect(
      failure(() =>
        compile(ce.box(WITNESS as never), { to: 'glsl', fallback: false })
      )
    ).toMatch(/run-time length/);
  });

  test('the witness in interval arithmetic', () => {
    const ce = engine();
    const run = compile(ce.box(WITNESS as never), {
      to: 'interval-js',
      fallback: false,
    }).run as (v: Record<string, Value>) => unknown;
    expect(run({ L: [2, 3, 4] })).toEqual({
      kind: 'interval',
      value: { lo: 7, hi: 7 },
    });
  });
});

/**
 * CE-2876: a parameter of a function literal that `Apply` applies, declared
 * with a union of shapes (`real | list<real>`), is settled on JavaScript by
 * the static type of its argument, as a parameter of a named function is
 * (CE-2544): a list binds whole, a test of the type of the parameter is
 * decided at compile time, and no test of a type runs. An argument whose
 * static type does not prove the union declines.
 */
describe('CE-2876: a union parameter of an applied function literal', () => {
  const UNIONS = [
    'real | list<real>',
    'real | signed_infinity | nan | list<real | signed_infinity | nan>',
  ];

  /** The value of the interpreter and of the compiled code at `a`, for a
   *  call `g(a)` of a named function or for `Apply` of the literal. */
  function values(type: string, named: boolean): [number, unknown][] {
    const ce = new ComputeEngine();
    ce.declare('a', 'real');
    const fn = ce.box(['Function', ['Add', 'i', 1], typed('i', type)] as never);
    if (named) ce.assign('g', fn);
    const e = ce.box((named ? ['g', 'a'] : ['Apply', fn.json, 'a']) as never);
    const result = compile(e, {
      to: 'javascript',
      mode: 'strict',
      constantFold: false,
      fallback: false,
    });
    return [4, -2].map((a) => {
      expect(e.subs({ a }).evaluate().re).toBe(a + 1);
      return [a + 1, result.run({ a })];
    });
  }

  test.each(UNIONS)('the witness: %s at a real argument', (type) => {
    for (const named of [true, false])
      for (const [expected, compiled] of values(type, named))
        expect(compiled).toBe(expected);
  });

  /** An `Apply` of a literal of one parameter `v` of type `type`. */
  const apply = (type: string, body: Json, arg: Json): Json => [
    'Apply',
    ['Function', body, typed('v', type)],
    arg,
  ];
  const isType = (t: string): Json => [
    'MatchesType',
    'v',
    ['TypeFrom', `'${t}'`],
  ];
  /** `v` when it is a real, else the sum of its elements. */
  const total = (arg: Json): Json =>
    apply('real | list<real>', ['If', isType('real'), 'v', ['Sum', 'v']], arg);

  // prettier-ignore
  test.each<[string, Json, string, Value]>([
    ['a list binds whole', apply('real | list<real>', ['Length', 'v'], 'L'), '3', 3],
    ['a list binds whole, read by a pointwise body', apply('real | list<real>', ['Add', 'v', 1], 'L'), '[3,4,5]', [3, 4, 5]],
    ['a type test given a real', total('x'), '0.5', 0.5],
    ['a type test given a list', total('L'), '9', 9],
    ['a type test at each of two calls', ['Add', total('x'), total('L')], '9.5', 9.5],
    ['a type test given a point', apply('real | tuple<real, real>', ['If', isType('real'), 'v', ['At', 'v', 2]], ['Tuple', 1, 'x']), '0.5', 0.5],
    ['a type test given a real, of a point arm', apply('real | tuple<real, real>', ['If', isType('real'), 'v', ['At', 'v', 2]], 'x'), '0.5', 0.5],
    ['a string', apply('real | string', ['If', isType('string'), 0, ['Add', 'v', 1]], "'ab'"), '0', 0],
    ['a literal applied to the parameter of another', apply('real | list<real>', apply('real | list<real>', ['If', isType('real'), 'v', ['Length', 'v']], 'v'), 'L'), '3', 3],
  ])('%s', (_, json, interpreted, value) => {
    const ce = engine();
    const e = ce.box(json as never);
    expect(interpret(e, INPUTS)).toBe(interpreted);
    const result = compile(e, { fallback: false });
    expect(result.code).not.toMatch(/typeof|isArray|instanceof/);
    const run = result.run as (v: Record<string, Value>) => Value;
    expect(run(INPUTS)).toEqual(value);
  });

  test('an argument that does not prove the union declines', () => {
    const ce = engine();
    // `Sqrt(x - 5)` is imaginary: the interpreter gives an
    // `incompatible-type` error.
    const e = ce.box(
      apply(
        'real | string',
        ['Add', 'v', 1],
        ['Sqrt', ['Subtract', 'x', 5]]
      ) as never
    );
    expect(failure(() => compile(e, { fallback: false }))).toMatch(
      'an argument of `Apply` of type `complex` for the parameter `v` of type `real | string`, which does not prove an arm of the union'
    );
  });

  test('an input of a union type declines', () => {
    const ce = engine();
    ce.declare('y', 'real | list<real>');
    const e = ce.box(apply('real | list<real>', ['Add', 'v', 1], 'y') as never);
    expect(failure(() => compile(e, { fallback: false }))).toMatch(
      'the input `y` of type `list<real> | real`'
    );
  });

  test.each(['glsl', 'interval-js'])('%s declines', (to) => {
    const ce = engine();
    const e = ce.box(apply('real | list<real>', ['Add', 'v', 1], 'x') as never);
    expect(failure(() => compile(e, { to, fallback: false } as never))).toMatch(
      /a parameter of `Apply` whose type is not a scalar, a list or a tuple of numbers/
    );
  });
});
