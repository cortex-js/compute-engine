/**
 * CE-3036: a name of `symbolic` whose type is inferred from its value (a
 * point row `S = (1, 2, 3)`) declines, and the message gives that type and
 * the `inputs` option, which takes it. The message said to declare the name
 * `real`, which loses the shape of a point.
 */
import { ComputeEngine, compile } from '../../../../src/compute-engine';

const ce = new ComputeEngine();
ce.declare('x', 'real');
ce.assign('S', ce.box(['Divide', ['Tuple', 1, 2, 3], 1]));
ce.assign('m', ce.box(100));
ce.assign(
  'f',
  ce.box([
    'Function',
    ['Add', ['Multiply', 'x', ['PointX', 'S']], ['PointZ', 'S'], 'm'],
    'x',
  ])
);

const compileF = (options: object) =>
  compile(ce.box(['f', 'x']), { fallback: false, ...options } as never) as {
    run: (v: object) => number;
  };

describe('a point row read through a function', () => {
  test('in symbolic: the message gives its type and the inputs option', () => {
    expect(() => compileF({ symbolic: ['S', 'm'] })).toThrow(
      'Could not compile: the name `S` of the `symbolic` option has no ' +
        'declared type, so its value cannot be left out: its type ' +
        '`tuple<integer, integer, integer>` was inferred from its value. ' +
        'Give its type in the `inputs` option instead of `symbolic`, for ' +
        'example `inputs: { S: "tuple<real, real, real>" }`.'
    );
  });

  test('in symbolic: the example of a scalar is real', () => {
    expect(() =>
      compileF({ inputs: { S: 'tuple<real, real, real>' }, symbolic: ['m'] })
    ).toThrow(
      'Could not compile: the name `m` of the `symbolic` option has no ' +
        'declared type, so its value cannot be left out: its type ' +
        '`integer` was inferred from its value. Give its type in the ' +
        '`inputs` option instead of `symbolic`, for example ' +
        '`inputs: { m: "real" }`.'
    );
  });

  test('in inputs with a scalar type: the message gives the type to fit', () => {
    expect(() => compileF({ inputs: { S: 'real', m: 'real' } })).toThrow(
      'Could not compile: the name `S` of the `inputs` option has no ' +
        'declared type, so its value cannot be left out: its type ' +
        '`tuple<integer, integer, integer>` was inferred from its value. ' +
        'The type that `inputs` gives it must hold ' +
        '`tuple<integer, integer, integer>` or be held by it.'
    );
  });

  test.each([
    ['the type of the message', 'tuple<real, real, real>', 'real'],
    ['the inferred type', 'tuple<integer, integer, integer>', 'integer'],
  ])('in inputs with %s: it is an input', (_, point, scalar) => {
    const f = compileF({ inputs: { S: point, m: scalar } });
    // x·S.x + S.z + m
    expect(f.run({ x: 2, S: [5, 6, 7], m: 1 })).toBe(18);
  });
});
