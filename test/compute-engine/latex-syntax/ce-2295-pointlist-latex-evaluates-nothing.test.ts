import { ComputeEngine } from '../../../src/compute-engine';
import type { MathJsonExpression } from '../../../src/math-json/types';

//
// CE-2295: writing a point whose coordinate is `Range(1, Length(L))` as
// LaTeX evaluated `L`. The serializer asks each operand of a `PointList`
// whether it is a list of numbers, and that test read the count of the
// `Range`, which evaluates a bound that is not a number literal.
//

type Json = MathJsonExpression;

function probe(): { ce: ComputeEngine; count: () => number } {
  const ce = new ComputeEngine();
  let evaluations = 0;
  // `L` is a list whose value is a call that counts its evaluations.
  ce.declare('Probe', {
    signature: '(number) -> list<number>',
    evaluate: (_ops, { engine }) => {
      evaluations += 1;
      return engine.expr(['List', 1, 2, 3]);
    },
  });
  ce.declare('L', 'list<number>');
  ce.assign('L', ce.expr(['Probe', 1]));
  return { ce, count: () => evaluations };
}

const RANGE: Json = ['Range', 1, ['Length', 'L']];

describe('CE-2295: toLatex() of a point with a Range coordinate evaluates nothing', () => {
  test.each<[string, Json, 'canonical' | 'structural']>([
    ['a Range', RANGE, 'canonical'],
    [
      'a PointList with a number',
      ['PointList', 0, ['Length', 'L']],
      'canonical',
    ],
    ['a PointList with a Range', ['PointList', 0, RANGE], 'canonical'],
    ['a PointList with a Range', ['PointList', 0, RANGE], 'structural'],
    [
      'a PointList that is an operand',
      ['Sin', ['Dot', ['PointList', 1, 2], ['PointList', 0, RANGE]]],
      'structural',
    ],
    ['a Tuple with a Range', ['Tuple', 0, RANGE], 'canonical'],
  ])('%s (%s)', (_label, json, form) => {
    const { ce, count } = probe();
    const expr = ce.expr(json, { form });
    expr.toLatex();
    expect(count()).toBe(0);
  });

  test('the LaTeX reads back as the same expression', () => {
    const { ce, count } = probe();
    const expr = ce.expr(['PointList', 0, RANGE]);
    const latex = expr.toLatex();
    expect(ce.parse(latex).json).toEqual(expr.json);
    expect(count()).toBe(0);
  });

  test('the value does not change', () => {
    const { ce } = probe();
    expect(ce.expr(['PointList', 0, RANGE]).evaluate().json).toEqual([
      'List',
      ['Tuple', 0, 1],
      ['Tuple', 0, 2],
      ['Tuple', 0, 3],
    ]);
  });

  test('a Range with a bound written as an infinity is not a list coordinate', () => {
    const ce = new ComputeEngine();
    const infinite: Json = ['Range', 1, 'PositiveInfinity'];
    expect(ce.expr(['Tuple', 0, infinite]).operator).toBe('Tuple');
    expect(ce.parse(String.raw`(0, [1...\infty])`).json).toEqual([
      'Tuple',
      0,
      infinite,
    ]);
    // A finite `Range` is one.
    expect(ce.parse('(0, [1...3])').operator).toBe('PointList');
  });
});
