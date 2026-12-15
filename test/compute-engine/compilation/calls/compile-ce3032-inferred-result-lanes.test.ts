/**
 * CE-3032: three forms of a stored function of an imported Desmos graph
 * that strict JavaScript declined.
 *
 * - A result type that the engine inferred as `integer` (or `list<integer>`)
 *   where the body is real in compiled code: an `If` with no else, a `Which`
 *   with no `True` clause or a `Max` of a list gives `NaN` there, which the
 *   engine types as an implicit marker. The result takes the real lane of
 *   the body.
 * - A declared union result of shapes (`list<…> | number | tuple`) at a
 *   call that binds a list of points: the body settles a list of numbers.
 * - An input list of a run-time length that a stored function first reads
 *   inside the arm of an `If` with no else: its length is a parameter of the
 *   body, not a value of the arm.
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { compile } from '../../../../src/compile';
import { ComputeEngine } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine/global-types';
import type { MathJsonExpression } from '../../../../src/math-json/types';

type Json = MathJsonExpression;

/** A number to 9 digits, `'NaN'`, or a list of such values. */
function plain(x: unknown): unknown {
  if (Array.isArray(x)) return x.map(plain);
  if (typeof x !== 'number') return x;
  return Number.isNaN(x) ? 'NaN' : Number(x.toPrecision(9));
}

/** The interpreter's value, as `plain()` writes it. */
function value(x: Expression): unknown {
  if (x.operator === 'List' || x.operator === 'Tuple') return x.ops!.map(value);
  return plain(x.re);
}

/** The compiled value and the interpreter's value of the call `f(arg)`,
 *  where the compiled code reads `arg` as the input `x` of type `type`. */
function compare(
  ce: ComputeEngine,
  f: string,
  type: string,
  arg: number,
  extra: Json[] = []
): { compiled: unknown; expected: unknown } {
  const r = compile(ce.box([f, 'x', ...extra]), {
    to: 'javascript',
    mode: 'strict',
    inputs: { x: type },
    fallback: false,
  } as never) as { run: (v: Record<string, unknown>) => unknown };
  return {
    compiled: plain(r.run({ x: arg })),
    expected: value(
      ce
        .box([f, arg, ...extra])
        .evaluate()
        .N()
    ),
  };
}

describe('CE-3032: an inferred integer result of a real body', () => {
  const ce = new ComputeEngine();
  const less: Json = ['Less', 'u', 1];
  ce.assign('S', ce.box(['Function', ['Multiply', 2, ['If', less, 1]], 'u']));
  ce.assign(
    'J',
    ce.box([
      'Function',
      [
        'ListJoin',
        ['List', 1],
        ['Comprehension', ['If', less, 1], ['Element', 'k', ['Range', 1, 3]]],
      ],
      'u',
    ])
  );
  ce.assign(
    'M',
    ce.box([
      'Function',
      [
        'Max',
        [
          'Comprehension',
          ['Which', ['Equal', 'k', 3], ['Add', 'k', 1], 'True', 0],
          ['Element', 'k', ['Range', 1, 'u']],
        ],
      ],
      'u',
    ])
  );

  test('the engine infers an integer result', () => {
    expect(ce.box('S').type.toString()).toBe('(u: unknown) -> integer');
    expect(ce.box('J').type.toString()).toBe('(u: unknown) -> list<integer>');
  });

  test('an `If` with no else, a scalar result', () => {
    expect(compare(ce, 'S', 'real', 0.5)).toEqual({
      compiled: 2,
      expected: 2,
    });
    expect(compare(ce, 'S', 'real', 2)).toEqual({
      compiled: 'NaN',
      expected: 'NaN',
    });
  });

  test('a list joined with a comprehension of an `If` with no else', () => {
    expect(compare(ce, 'J', 'real', 0.5)).toEqual({
      compiled: [1, 1, 1, 1],
      expected: [1, 1, 1, 1],
    });
    expect(compare(ce, 'J', 'real', 2)).toEqual({
      compiled: [1, 'NaN', 'NaN', 'NaN'],
      expected: [1, 'NaN', 'NaN', 'NaN'],
    });
  });

  test('a `Max` of a comprehension of a `Which`', () => {
    expect(compare(ce, 'M', 'integer', 5)).toEqual({
      compiled: 4,
      expected: 4,
    });
    expect(compare(ce, 'M', 'integer', 2)).toEqual({
      compiled: 0,
      expected: 0,
    });
  });
});

describe('CE-3032: a union result of shapes at a list of points', () => {
  // The signed distance of a point to a circle, declared as Tycho declares
  // a stored function of a point or a list of points; `x` is the second
  // coordinate of the points `(-6, x n)`.
  const ce = new ComputeEngine();
  ce.declare('n', 'list<real>');
  ce.assign('n', ce.box(['List', 0.1, 0.5]));
  ce.assign('C', ce.box(['Tuple', -1, 0]));
  const d = (axis: string): Json => [
    'Power',
    ['Subtract', [axis, 'P'], [axis, 'C']],
    2,
  ];
  ce.assign(
    's',
    ce.box([
      'Function',
      [
        'Block',
        [
          'Typed',
          ['Subtract', ['Sqrt', ['Add', d('PointX'), d('PointY')]], 0.8],
          "'list<list<any> | number | tuple> | number | tuple'",
        ],
      ],
      ['Typed', 'P', "'collection<any> | tuple'"],
    ])
  );
  ce.assign(
    'm',
    ce.box([
      'Function',
      [
        'Add',
        'P',
        ['Multiply', ['PointList', 1, ['Multiply', 0.3, 'n']], ['s', 'P']],
      ],
      'P',
    ])
  );
  ce.assign(
    'ps',
    ce.box(['Function', ['s', ['PointList', -6, ['Multiply', 'y', 'n']]], 'y'])
  );
  ce.assign(
    'pm',
    ce.box(['Function', ['m', ['PointList', -6, ['Multiply', 'y', 'n']]], 'y'])
  );

  test('the function of a point, at a list of points', () => {
    const { compiled, expected } = compare(ce, 'ps', 'real', 2);
    expect(compiled).toEqual(expected);
    // The distances of (-6, 0.2) and (-6, 1) to (-1, 0), less 0.8.
    expect(compiled).toEqual([4.2039984, 4.29901951]);
  });

  test('a function that calls it, at a list of points', () => {
    const { compiled, expected } = compare(ce, 'pm', 'real', 2);
    expect(compiled).toEqual(expected);
  });
});

describe('CE-3032: an input list read first in the arm of an `If` with no else', () => {
  const ce = new ComputeEngine();
  ce.declare('I', 'list<real>');
  ce.assign('I', ce.box(['List', 0.1, 0.5]));
  ce.assign(
    'f',
    ce.box([
      'Function',
      [
        'If',
        ['Less', 'Pi', 'x'],
        ['Add', ['Multiply', 2, 'I'], ['Multiply', -0.5, ['Cos', 'x']], -1.1],
      ],
      'x',
    ])
  );

  const run = (x: number) => {
    const r = compile(ce.box(['f', 'x']), {
      to: 'javascript',
      mode: 'strict',
      inputs: { I: 'list<real>', x: 'real' },
      fallback: false,
    } as never) as { run: (v: Record<string, unknown>) => unknown };
    return plain(r.run({ x, I: [0.1, 0.5] }));
  };

  test('where the condition holds', () => {
    expect(run(4)).toEqual(value(ce.box(['f', 4]).evaluate().N()));
    expect(run(4)).toEqual(
      [0.1, 0.5].map((i) => plain(2 * i - 0.5 * Math.cos(4) - 1.1))
    );
  });

  test('where it does not: a list of NaN, as for the `If` written in place', () => {
    // The interpreter gives `NaN`; compiled code gives a list of NaN, a
    // caveat of compiled code (`docs/COMPILATION-MODEL.md`).
    expect(value(ce.box(['f', 2]).evaluate().N())).toBe('NaN');
    expect(run(2)).toEqual(['NaN', 'NaN']);
  });
});
