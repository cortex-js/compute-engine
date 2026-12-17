import { ComputeEngine, compile } from '../../../../src/compute-engine.js';

// A sum of points in a function, over a range that can be empty (CE-3202).
// The interpreter's sum of no point is the number 0. Where the function
// declares a point result, that value is an error, so the compiled sum throws.

type Json = unknown;

const POINT: Json = ['Tuple', 'j', ['Multiply', 2, 'j']];
const sum = (upper: Json, lower: Json = 1): Json => [
  'Sum',
  POINT,
  ['Limits', 'j', lower, upper],
];
const TUPLE = '(integer) -> tuple<number, number>';

/** The function `f` of the body and the signature, applied to the input `k`. */
function program(signature: string | undefined, body: Json, input = 'integer') {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  ce.declare('k', input);
  if (signature !== undefined) ce.declare('f', { signature });
  ce.assign('f', ce.box(['Function', body, 'n'] as never));
  return {
    compiled: (options: object = {}) =>
      compile(ce.box(['f', 'k']), { fallback: false, ...options } as never),
    /** The interpreter's point, or `undefined` for an error. */
    interpreted: (k: number): number[] | undefined => {
      const v = ce.box(['f', k]).evaluate() as any;
      return v.operator === 'Tuple' && v.isValid
        ? v.ops.map((x: any) => x.re)
        : undefined;
    },
  };
}

test.each<[string, Json]>([
  ['the body', sum('n')],
  ['a variable lower bound', sum(3, 'n')],
  ['a branch of `If`', ['If', ['Greater', 'n', 5], ['Tuple', 0, 0], sum('n')]],
  [
    'a branch of `Which`',
    ['Which', ['Greater', 'n', 5], ['Tuple', 0, 0], 'True', sum('n')],
  ],
  [
    'the last statement of a `Block`',
    ['Block', ['Declare', 'm', "'integer'", 'n'], sum('m')],
  ],
])('a declared point result, the sum being %s', (_, body) => {
  const p = program(TUPLE, body);
  const { run } = p.compiled();
  let errors = 0;
  for (const k of [2, 3, 1, 0, -1, 7]) {
    const want = p.interpreted(k);
    if (want !== undefined) expect(run!({ k })).toEqual(want);
    else {
      errors += 1;
      expect(() => run!({ k })).toThrow(RangeError);
    }
  }
  // The range is empty at one argument at least.
  expect(errors).toBeGreaterThan(0);
});

test('a bound whose declared type proves a term, with any result type', () => {
  const p = program(
    '(integer<1..>) -> number | tuple<number, number>',
    sum('n'),
    'integer<1..>'
  );
  for (const options of [{}, { mode: 'complex' }])
    for (const k of [1, 2, 7])
      expect(p.compiled(options).run!({ k })).toEqual(p.interpreted(k));
  expect(p.compiled({ to: 'glsl' }).success).toBe(true);
});

test.each<[string, string | undefined, Json, object]>([
  [
    'a result that can be a number',
    '(integer) -> number | tuple<number, number>',
    sum('n'),
    {},
  ],
  ['no declared result', undefined, sum('n'), {}],
  ['a sum that is an operand', TUPLE, ['Add', ['Tuple', 1, 1], sum('n')], {}],
  [
    'a bound whose type does not prove a term',
    '(integer<1..>) -> number | tuple<number, number>',
    sum('n', 2),
    {},
  ],
  ['GLSL, which cannot throw', TUPLE, sum('n'), { to: 'glsl' }],
])('%s declines', (_, signature, body, options) => {
  expect(() => program(signature, body).compiled(options)).toThrow(
    'over a range that can be empty'
  );
});
