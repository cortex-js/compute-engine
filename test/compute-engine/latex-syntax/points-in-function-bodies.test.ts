import { ComputeEngine } from '../../../src/compute-engine';

/**
 * A LaTeX
 * point `(a, b)` in a function body is a list of points (`PointList`) when a
 * coordinate reads a parameter of the enclosing function whose declared type
 * is `unknown` or admits a list. A parameter declared with a scalar type, or
 * `broadcastable<T>` with a `T` that cannot hold a list, keeps `Tuple`, and
 * so do a free symbol and a point written outside a function.
 */

function engine(): ComputeEngine {
  return new ComputeEngine();
}

/** The operator of the body of the canonical literal `latex`. */
function bodyOperator(ce: ComputeEngine, latex: string): string | undefined {
  const json = ce.parse(latex).json as any;
  // ["Function", ["Block", body], ...params]
  return json[1][1][0];
}

describe('parse of a point in a function body', () => {
  test('a parameter with no declared type', () => {
    const ce = engine();
    expect(bodyOperator(ce, 't \\mapsto (t, t^2)')).toBe('PointList');
    expect(ce.parse('f(t) := (t, t^2)').json).toEqual([
      'Assign',
      'f',
      ['Function', ['Block', ['PointList', 't', ['Power', 't', 2]]], 't'],
    ]);
  });

  test('a parameter declared `real | list<real>`', () => {
    const ce = engine();
    expect(
      bodyOperator(ce, '(t\\colon real | list<real>) \\mapsto (t, t^2)')
    ).toBe('PointList');
  });

  test('a parameter declared `list<number>`', () => {
    const ce = engine();
    // The LaTeX body `(t, t^2)`, in a literal whose parameter is declared
    // in MathJSON (a LaTeX annotation does not spell `list<number>`).
    const body = ce.parse('(t, t^2)', { canonical: false }).json;
    const f = ce.box(['Function', body, ['Typed', 't', "'list<number>'"]]);
    expect((f.json as any)[1][1][0]).toBe('PointList');
  });

  test('a parameter declared `any`', () => {
    const ce = engine();
    expect(bodyOperator(ce, '(t\\colon any) \\mapsto (t, t^2)')).toBe(
      'PointList'
    );
  });

  test('a parameter declared `real` keeps the tuple', () => {
    const ce = engine();
    expect(bodyOperator(ce, '(t\\colon real) \\mapsto (t, t^2)')).toBe('Tuple');
  });

  test('a parameter declared `broadcastable<real>` keeps the tuple', () => {
    const ce = engine();
    expect(
      bodyOperator(ce, '(t\\colon broadcastable<real>) \\mapsto (t, t^2)')
    ).toBe('Tuple');
  });

  test('outside a function, a point is a tuple', () => {
    const ce = engine();
    expect(ce.parse('(t, t^2)').json).toEqual([
      'Tuple',
      't',
      ['Power', 't', 2],
    ]);
  });

  test('a free symbol in a function body keeps the tuple', () => {
    const ce = engine();
    // `x` is not a parameter of the function
    expect(bodyOperator(ce, 't \\mapsto (x, x^2)')).toBe('Tuple');
  });

  test('a MathJSON `Tuple` in a function body stays a tuple', () => {
    const ce = engine();
    expect(
      ce.box(['Function', ['Tuple', 't', ['Power', 't', 2]], 't']).json
    ).toEqual(['Function', ['Block', ['Tuple', 't', ['Power', 't', 2]]], 't']);
  });

  test('the variable of an integral is not a parameter', () => {
    const ce = engine();
    expect(ce.parse('\\int_0^1 (x, x^2) dx').evaluate().toString()).toBe(
      '(1/2, 1/3)'
    );
  });
});

describe('serialization', () => {
  test('a tuple of a parameter with no declared type', () => {
    const ce = engine();
    const f = ce.box(['Function', ['Tuple', 't', 't'], 't']);
    expect(f.latex).toBe('t\\mapsto\\operatorname{Tuple}(t,t)');
    const back = ce.parse(f.latex);
    expect(back.isSame(f)).toBe(true);
    // The round trip keeps the pair of lists
    expect(
      ce
        .box(['Apply', back, ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('([1,2], [1,2])');
  });

  test('a tuple of a parameter declared `real | list<real>`', () => {
    const ce = engine();
    const f = ce.box([
      'Function',
      ['Tuple', 't', 't'],
      ['Typed', 't', "'real | list<real>'"],
    ]);
    expect(f.latex).toContain('\\operatorname{Tuple}(t,t)');
    expect(ce.parse(f.latex).isSame(f)).toBe(true);
  });

  test('a tuple of a parameter declared `real` keeps the short spelling', () => {
    const ce = engine();
    const f = ce.box([
      'Function',
      ['Tuple', 't', 't'],
      ['Typed', 't', "'real'"],
    ]);
    expect(f.latex).toBe('(t\\colon real)\\mapsto(t,t)');
    expect(ce.parse(f.latex).isSame(f)).toBe(true);
  });

  test('the declared signature of a name is not read', () => {
    // `F` is declared `(real) -> unknown`: its body is a `Tuple`. The
    // printed literal has no annotation, so parsed alone it reads `t` as a
    // parameter that may receive a list: the tuple is spelled long.
    const ce = engine();
    ce.declare('F', '(real) -> unknown');
    ce.parse('F(t) := (t, t^2)').evaluate();
    const f = ce.box('F').evaluate();
    expect(f.json).toEqual([
      'Function',
      ['Block', ['Tuple', 't', ['Power', 't', 2]]],
      't',
    ]);
    expect(f.latex).toBe('t\\mapsto\\operatorname{Tuple}(t,t^2)');
    const back = ce.parse(f.latex);
    expect(back.isSame(f)).toBe(true);
    expect(back.latex).toBe(f.latex);
    expect(
      ce
        .box(['Apply', back, ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('([1,2], [1,4])');
  });

  test.each([
    ['t \\mapsto (t, t^2)', 't\\mapsto(t, t^2)'],
    ['f(t) := (t, 1)', 'f(t)\\coloneqq(t, 1)'],
    ['t \\mapsto (t, t^2, 2t)', 't\\mapsto(t, t^2, 2t)'],
    // The inner literal shadows `t` with a parameter declared `real`.
    [
      't \\mapsto ((t\\colon real) \\mapsto (t, t^2))',
      't\\mapsto(t\\colon real)\\mapsto(t,t^2)',
    ],
    [
      '(t\\colon real) \\mapsto (t \\mapsto (t, t^2))',
      '(t\\colon real)\\mapsto t\\mapsto(t, t^2)',
    ],
    [
      't \\mapsto \\begin{cases} (t, 1) & t > 0 \\\\ (t, 2) & \\text{otherwise}\\end{cases}',
      't\\mapsto\\begin{cases}(t, 1)&0\\lt t\\\\(t, 2)&\\top\\end{cases}',
    ],
    [
      '(t\\colon real | list<real>) \\mapsto (t, t^2)',
      '(t\\colon real | list<real>)\\mapsto(t, t^2)',
    ],
    ['t \\mapsto 2\\cdot (t, t^2)', 't\\mapsto2(t, t^2)'],
  ])('a parsed point in a body round-trips: %s', (input, latex) => {
    const ce = engine();
    const x = ce.parse(input);
    expect(x.latex).toBe(latex);
    const back = ce.parse(x.latex);
    expect(back.latex).toBe(latex);
    expect(back.isSame(x)).toBe(true);
  });

  test('a point list that would read back as a tuple keeps the long spelling', () => {
    const ce = engine();
    for (const [json, latex] of [
      [['PointList', 'x', 2], '\\operatorname{PointList}(x, 2)'],
      [
        ['Function', ['PointList', 't', 1], ['Typed', 't', "'real'"]],
        '(t\\colon real)\\mapsto\\operatorname{PointList}(t, 1)',
      ],
    ] as const) {
      const x = ce.box(json as any);
      expect(x.latex).toBe(latex);
      const back = ce.parse(x.latex);
      expect(back.latex).toBe(latex);
      expect(back.isSame(x)).toBe(true);
    }
  });

  test('a point list of a parameter', () => {
    const ce = engine();
    const f = ce.box(['Function', ['PointList', 't', 't'], 't']);
    expect(f.latex).toBe('t\\mapsto(t, t)');
    const back = ce.parse(f.latex);
    expect(back.isSame(f)).toBe(true);
    expect(
      ce
        .box(['Apply', back, ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('[(1, 1),(2, 2)]');
  });

  test('the body of a literal, serialized without the literal, keeps the long spelling', () => {
    // The text of the body alone holds no function: a re-parse reads `t` as
    // a free symbol, and `(t, t^2)` as a tuple.
    const ce = engine();
    const f = ce.parse('t \\mapsto (t, t^2)') as any;
    const body = f.op1.op1;
    expect(body.operator).toBe('PointList');
    expect(body.latex).toBe('\\operatorname{PointList}(t, t^2)');
    expect(ce.parse(body.latex).operator).toBe('PointList');
    expect(f.latex).toBe('t\\mapsto(t, t^2)');
    // A literal inside the serialized expression is printed with its body.
    const g = ce.parse('s \\mapsto t \\mapsto (t, t^2)') as any;
    expect(g.latex).toBe('s\\mapsto t\\mapsto(t, t^2)');
    expect(ce.parse(g.latex).isSame(g)).toBe(true);
    // The body of the outer literal holds the inner literal whole.
    const inner = g.op1.op1;
    expect(inner.operator).toBe('Function');
    expect(inner.latex).toBe('t\\mapsto(t, t^2)');
  });
});
