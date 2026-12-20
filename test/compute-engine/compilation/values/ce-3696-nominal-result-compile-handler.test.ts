import { ComputeEngine, compile } from '../../../../src/compute-engine';

// CE-3696: a function with no stated result whose body is a call of a nominal
// result type, which the `compile` handler of a host writes as a record,
// compiles as the call in place does. The check of a nominal value at a
// structural result (CE-3431) is for a stated result only.

function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declareType('Shape', 'value', { mint: false });
  ce.declare('Poly', {
    signature: '(any) -> Shape',
    compile: (ops: any) =>
      ce.expr([
        'Dictionary',
        ['Tuple', "'tag'", "'p'"],
        ['Tuple', "'geom'", ops[0]],
      ] as any),
  } as any);
  return ce;
}

const SHAPE = { tag: 'p', geom: [4, 2] };

function run(ce: ComputeEngine, expr: unknown): unknown {
  const result = compile(ce.expr(expr as any), {
    mode: 'strict',
    inputs: { q: 'real' },
  } as any) as any;
  return result?.success ? result.run({ q: 4 }) : 'declined';
}

describe('CE-3696 A NOMINAL RESULT THAT A COMPILE HANDLER WRITES', () => {
  test('the call in place', () => {
    expect(run(engine(), ['Poly', ['List', 'q', 2]])).toEqual(SHAPE);
  });

  test.each([
    ['an untyped parameter', 'd'],
    ['a typed parameter', ['Typed', 'd', "'real'"]],
  ])('the call in a function body, %s', (_, parameter) => {
    const ce = engine();
    ce.assign(
      'H',
      ce.expr(['Function', ['Poly', ['List', 'd', 2]], parameter] as any)
    );
    expect(run(ce, ['H', 'q'])).toEqual(SHAPE);
  });

  test('a function that calls the function', () => {
    const ce = engine();
    ce.assign('H', ce.expr(['Function', ['Poly', ['List', 'd', 2]], 'd'] as any));
    ce.assign('K', ce.expr(['Function', ['H', 'e'], 'e'] as any));
    expect(run(ce, ['K', 'q'])).toEqual(SHAPE);
  });
});
