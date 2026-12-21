import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';

function engine(): ComputeEngine {
  return new ComputeEngine();
}

// The bodies whose compiled code takes a scalar argument.
const SCALAR_COMPILES = new Set([
  '(t, \\operatorname{Mean}(t))',
  '(t, \\operatorname{Max}(t))',
  '(\\operatorname{Sum}(t), \\operatorname{Mean}(t))',
]);

// For `f(t) = (t, total(t))`: a reduction or an
// index of the parameter gives it a collection type (`collection`,
// `dictionary<any> | indexed_collection<any>`), which may hold a list of
// numbers, so the point reads as a list of points.
describe('a coordinate that reduces the parameter', () => {
  const ERR = (t: string) =>
    `Error(ErrorCode("incompatible-type", "${t}", "3"), 3)`;
  test.each([
    [
      '(t, \\operatorname{Sum}(t))',
      ['[(1, 6),(2, 6),(3, 6)]', 'list<tuple<integer, integer>^3>'],
      ['(3, 3)', 'any'],
      't\\mapsto(t, \\sum t)',
      [
        [1, 6],
        [2, 6],
        [3, 6],
      ],
    ],
    [
      '(t, \\operatorname{Mean}(t))',
      ['[(1, 2),(2, 2),(3, 2)]', 'list<tuple<integer, nan | rational>^3>'],
      ['(3, 3)', 'tuple<integer, rational>'],
      't\\mapsto(t, \\operatorname{mean}(t))',
      [
        [1, 2],
        [2, 2],
        [3, 2],
      ],
    ],
    [
      '(t, \\operatorname{Max}(t))',
      ['[(1, 3),(2, 3),(3, 3)]', 'list<tuple<integer, integer | nan>^3>'],
      ['(3, 3)', 'tuple<integer, integer>'],
      't\\mapsto(t, \\max(t))',
      [
        [1, 3],
        [2, 3],
        [3, 3],
      ],
    ],
    [
      '(t, \\operatorname{Length}(t))',
      ['[(1, 3),(2, 3),(3, 3)]', 'list<tuple<integer, integer>^3>'],
      [ERR('collection'), 'tuple<integer, integer | signed_infinity>'],
      't\\mapsto(t, \\operatorname{Length}(t))',
      [
        [1, 3],
        [2, 3],
        [3, 3],
      ],
    ],
    [
      '(t, t[1])',
      ['[(1, 1),(2, 1),(3, 1)]', 'list<tuple<integer, integer>^3>'],
      // `At` also reads a component of a tuple (`docs/plans/2026-11-29-tuple-as-value.md`, D6).
      [ERR('dictionary | indexed_collection | tuple'), 'tuple<integer, error>'],
      't\\mapsto(t, t[1])',
      [
        [1, 1],
        [2, 1],
        [3, 1],
      ],
    ],
    [
      '(t, \\operatorname{Sum}(t) / \\operatorname{Length}(t))',
      [
        '[(1, 2),(2, 2),(3, 2)]',
        'list<tuple<integer, infinity | nan | real>^3>',
      ],
      [ERR('collection'), 'any'],
      't\\mapsto(t, \\frac{\\sum t}{\\operatorname{Length}(t)})',
      [
        [1, 2],
        [2, 2],
        [3, 2],
      ],
    ],
    // Every coordinate a reduction: a `PointList` with no list component
    // at evaluation is the tuple of its components.
    [
      '(\\operatorname{Sum}(t), \\operatorname{Mean}(t))',
      ['(6, 2)', 'tuple<integer, nan | rational>'],
      ['(3, 3)', 'tuple<number, number>'],
      't\\mapsto(\\sum t, \\operatorname{mean}(t))',
      [6, 2],
    ],
  ] as const)(
    '%s',
    (body, [listValue, listType], [scalarValue, scalarType], latex, run) => {
      const ce = engine();
      const def = ce.parse(`f(t) := ${body}`);
      expect((def.json as any)[2][1][1][0]).toBe('PointList');
      def.evaluate();
      const list = ce.box(['f', ['List', 1, 2, 3]]);
      expect(list.evaluate().toString()).toBe(listValue);
      expect(list.type.toString()).toBe(listType);
      const scalar = ce.box(['f', 3]);
      expect(scalar.evaluate().toString()).toBe(scalarValue);
      expect(scalar.type.toString()).toBe(scalarType);
      // The literal round-trips through LaTeX.
      const lit = ce.parse(`t \\mapsto ${body}`);
      expect(lit.latex).toBe(latex);
      const back = ce.parse(lit.latex);
      expect(back.isSame(lit)).toBe(true);
      expect(back.latex).toBe(latex);
      // Compiled code gives the interpreter value for a list. With a scalar,
      // a parameter whose inferred type is a union of a collection and a
      // scalar binds the scalar on JavaScript (CE-3266): the code gives the
      // interpreter value. Another parameter declines ("the parameter t of
      // f is not a scalar"), and so does an index of a scalar, an error of
      // the interpreter.
      ce.declare('L', 'list<real>');
      ce.declare('a', 'real');
      const r = compile(ce.box(['f', 'L']), { fallback: false });
      expect(r!.run!({ L: [1, 2, 3] } as any)).toEqual(run);
      if (SCALAR_COMPILES.has(body)) {
        const s = compile(ce.box(['f', 'a']), { fallback: false });
        expect(s!.run!({ a: -2.5 } as any)).toEqual([-2.5, -2.5]);
        expect(ce.box(['f', -2.5]).evaluate().toString()).toBe('(-2.5, -2.5)');
      } else
        expect(() => compile(ce.box(['f', 'a']), { fallback: false })).toThrow(
          body === '(t, t[1])' ? /`At` of `real`, `integer`/ : /is not a scalar/
        );
    }
  );
});
