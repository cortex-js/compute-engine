import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';

/**
 * Stage C of phase 2 of the parameter-binding model
 * (`docs/plans/2026-11-28-parameter-binding-model.md`, section 6): a LaTeX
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

describe('value and type of a call', () => {
  const ce = engine();
  ce.parse('f(t) := (t, t^2)').evaluate();
  ce.declare('L', 'list<real>');
  ce.assign('L', ce.box(['List', 1, 2]));

  test('a list argument gives a list of points', () => {
    const x = ce.parse('f([1, 2])');
    expect(x.type.toString()).toBe('list<tuple<integer, number>^2>');
    expect(x.evaluate().toString()).toBe('[(1, 1),(2, 4)]');
  });

  test('a scalar argument gives a point', () => {
    const x = ce.parse('f(3)');
    expect(x.type.toString()).toBe('tuple<integer, integer<0..>>');
    expect(x.evaluate().toString()).toBe('(3, 9)');
  });

  test('a declared list argument', () => {
    const x = ce.parse('f(L)');
    expect(x.type.toString()).toBe('list<tuple<real, number>>');
    expect(x.evaluate().toString()).toBe('[(1, 1),(2, 4)]');
  });

  test('`Apply` of the literal', () => {
    const lit = ce.parse('t \\mapsto (t, t^2)');
    const list = ce.box(['Apply', lit, ['List', 1, 2]]);
    expect(list.type.toString()).toBe('list<tuple<integer, number>^2>');
    expect(list.evaluate().toString()).toBe('[(1, 1),(2, 4)]');
    const point = ce.box(['Apply', lit, 3]);
    expect(point.type.toString()).toBe('tuple<integer, integer<0..>>');
    expect(point.evaluate().toString()).toBe('(3, 9)');
  });

  test('the call as an operand of another call', () => {
    const ce2 = engine();
    ce2.parse('f(t) := (t, t^2)').evaluate();
    ce2.parse('g(u) := u').evaluate();
    const x = ce2.parse('g(f([1, 2]))');
    expect(x.type.toString()).toBe('list<tuple<integer, number>^2>');
    expect(x.evaluate().toString()).toBe('[(1, 1),(2, 4)]');
  });

  test('`DefineFunction` with a LaTeX body', () => {
    const ce2 = engine();
    const body = ce2.parse('(s, 2s)', { canonical: false }).json;
    ce2.box(['DefineFunction', 'h', ['Function', body, 's']]).evaluate();
    const list = ce2.box(['h', ['List', 1, 2]]);
    expect(list.type.toString()).toBe('list<tuple<integer, integer>^2>');
    expect(list.evaluate().toString()).toBe('[(1, 2),(2, 4)]');
    expect(ce2.box(['h', 3]).evaluate().toString()).toBe('(3, 6)');
  });

  test('a parameter declared `real | list<real>`', () => {
    const lit = ce.parse('(t\\colon real | list<real>) \\mapsto (t, t^2)');
    expect(
      ce
        .box(['Apply', lit, ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('[(1, 1),(2, 4)]');
    expect(ce.box(['Apply', lit, 3]).evaluate().toString()).toBe('(3, 9)');
  });

  test('unequal lists zip to the shortest', () => {
    const lit = ce.parse('(s, u) \\mapsto (s, u)');
    const x = ce.box(['Apply', lit, ['List', 1, 2, 3], ['List', 10, 20]]);
    expect(x.type.toString()).toBe('list<tuple<integer, integer>^2>');
    expect(x.evaluate().toString()).toBe('[(1, 10),(2, 20)]');
  });

  test('a point argument gives a pair of points, as the `Tuple` did', () => {
    // A `PointList` with no list component is the plain tuple of its
    // components.
    const x = ce.box(['f', ['Tuple', 1, 2]]);
    expect(x.type.toString()).toBe(
      'tuple<tuple<integer, integer>, tuple<number, number>>'
    );
    expect(x.evaluate().toString()).toBe('((1, 2), (1, 4))');
  });

  test('`Q((1, 2))` is a pair of points', () => {
    const ce2 = engine();
    ce2.assign('Q', ce2.parse('a \\mapsto (2a, 3a)'));
    const x = ce2.box(['Q', ['Tuple', 1, 2]]);
    expect(x.type.toString()).toBe(
      'tuple<tuple<integer, integer>, tuple<integer, integer>>'
    );
    expect(x.evaluate().toString()).toBe('((2, 4), (3, 6))');
  });

  test('a list of points is not a list coordinate', () => {
    // A list of points is a refused component of a `PointList`: with no
    // other list component, the value is the tuple of the components, as
    // the `Tuple` body gave.
    const ce2 = engine();
    ce2.assign('Q', ce2.parse('a \\mapsto (2a, 3a)'));
    const x = ce2.box(['Q', ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]]]);
    expect(x.evaluate().toString()).toBe('([(2, 4),(6, 8)], [(3, 6),(9, 12)])');
  });

  test('a string argument is an error', () => {
    const ce2 = engine();
    ce2.parse('g(x) := (-x, x)').evaluate();
    const x = ce2.parse('g("s")');
    expect(x.type.toString()).toBe('error');
    expect(x.evaluate().operator).toBe('Error');
  });

  test('three lists give a list of points (Tycho row 373)', () => {
    const ce2 = engine();
    ce2.parse('F_1(x, y, z) := (-y, z, x)').evaluate();
    const type = 'list<tuple<integer, integer, integer>^2>';
    const value = '[(-3, 5, 1),(-4, 6, 2)]';
    for (const x of [
      ce2.parse('F_1([1,2],[3,4],[5,6])'),
      ce2.box(['F_1', ['List', 1, 2], ['List', 3, 4], ['List', 5, 6]]),
      ce2.box([
        'Apply',
        ce2.parse('(x, y, z) \\mapsto (-y, z, x)'),
        ['List', 1, 2],
        ['List', 3, 4],
        ['List', 5, 6],
      ]),
    ]) {
      expect(x.type.toString()).toBe(type);
      expect(x.evaluate().toString()).toBe(value);
    }
  });

  test('an absent coordinate keeps its `missing` arm (Tycho row 374)', () => {
    const ce2 = engine();
    ce2.declare('L', 'list<tuple<number, number, number>>');
    ce2.declare('k', 'integer');
    ce2.assign(
      'W',
      ce2.parse(
        '(p, s) \\mapsto (s\\cdot\\operatorname{PointX}(p), s\\cdot\\operatorname{PointY}(p), s\\cdot\\operatorname{PointZ}(p))'
      )
    );
    expect(ce2.box(['W', 'Missing', 2]).type.toString()).toBe(
      'tuple<missing, missing, missing>'
    );
    ce2.assign('L', ce2.parse('[(1,2,3),(4,5,6)]'));
    ce2.assign('k', 1);
    expect(ce2.parse('W(L[k], 2)').evaluate().toString()).toBe('(2, 4, 6)');
  });
});

describe('an explicit `PointList` with no list component', () => {
  test('a point beside a number is held in the tuple', () => {
    const ce = engine();
    const x = ce.box(['PointList', ['Tuple', 5, 6], 3]);
    expect(x.isValid).toBe(true);
    expect(x.type.toString()).toBe('tuple<tuple<integer, integer>, integer>');
    expect(x.evaluate().toString()).toBe('((5, 6), 3)');
  });

  test('two points are the pair of points (Tycho importer)', () => {
    const ce = engine();
    ce.declare('P', 'tuple<real, real>');
    ce.declare('R', 'tuple<real, real>');
    ce.assign('P', ce.box(['Tuple', 1, 2]));
    ce.assign('R', ce.box(['Tuple', 3, 4]));
    const x = ce.box(['PointList', 'P', 'R']);
    expect(x.type.toString()).toBe(
      'tuple<tuple<real, real>, tuple<real, real>>'
    );
    expect(x.evaluate().toString()).toBe('((1, 2), (3, 4))');
  });

  test('beside a list component, a point is refused', () => {
    const ce = engine();
    const x = ce.box(['PointList', ['List', 1, 2], ['Tuple', 5, 6]]);
    expect(x.isValid).toBe(false);
    expect(x.type.toString()).toBe('error');
  });

  test('a list of points beside a number: the reads agree with the tuple', () => {
    const ce = engine();
    const points = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4], ['Tuple', 5, 6]];
    const x = ce.box(['PointList', points, 7]);
    expect(x.type.toString()).toBe(
      'tuple<list<tuple<integer, integer>^3>, integer>'
    );
    expect(x.evaluate().toString()).toBe('([(1, 2),(3, 4),(5, 6)], 7)');
    // The structural reads do not zip the list of points: no count without
    // evaluation, and the element 2 is the element 2 of the tuple.
    expect(x.count).toBeUndefined();
    expect(x.at(2)?.toString()).toBe('7');
  });
});

describe('a component that may be a list', () => {
  test('a symbol declared `real | list<real>` beside a point', () => {
    const ce = engine();
    ce.declare('z', 'real | list<real>');
    const x = ce.box(['PointList', 'z', ['Tuple', 5, 6]]);
    expect(x.isValid).toBe(true);
    expect(x.type.toString()).toBe('any');
    expect(x.evaluate().operator).toBe('Error');
    ce.assign('z', ce.box(['List', 1, 2]));
    const y = ce.box(['PointList', 'z', ['Tuple', 5, 6]]);
    expect(y.type.toString()).toBe('any');
    expect(y.evaluate().operator).toBe('Error');
    ce.assign('z', 3);
    expect(
      ce
        .box(['PointList', 'z', ['Tuple', 5, 6]])
        .evaluate()
        .toString()
    ).toBe('(3, (5, 6))');
  });

  test('a symbol declared `real | list<real>` beside a number', () => {
    const ce = engine();
    ce.declare('z', 'real | list<real>');
    ce.assign('z', ce.box(['List', 5, 6]));
    const x = ce.box(['PointList', 'z', 3]);
    expect(x.type.toString()).toBe('any');
    expect(x.evaluate().toString()).toBe('[(5, 3),(6, 3)]');
  });

  test('a free symbol is a coordinate', () => {
    const ce = engine();
    const x = ce.box(['PointList', 'x', 2]);
    expect(x.type.toString()).toBe('tuple<unknown, integer>');
    expect(x.evaluate().toString()).toBe('(x, 2)');
  });

  test('an operator that maps, applied to a value typed unknown, is a coordinate', () => {
    // `X(x) + 1` with `X` declared `(unknown) -> unknown` is typed with the
    // open form `number | tuple | list<…>`. The component is read as `X(x)`
    // alone is read: the point list is typed as a point, not `any`.
    const ce = engine();
    ce.declare('X', { signature: '(unknown) -> unknown' });
    ce.declare('r', { signature: '(unknown, unknown) -> unknown' });
    ce.declare('N', 'unknown');
    const open = 'list<list<any> | number | tuple> | number | tuple';
    expect(ce.box(['PointList', ['X', 'x'], 1]).type.toString()).toBe(
      'tuple<unknown, integer>'
    );
    for (const component of [
      ['Add', ['X', 'x'], 1],
      ['Multiply', 2, ['X', 'x']],
      ['Add', ['X', 'x'], ['X', 'x']],
      ['Divide', ['r', ['X', 'x'], ['X', 'x']], 'N'],
    ]) {
      const p = ce.box(['PointList', component, 1] as never);
      expect(p.isValid).toBe(true);
      expect(p.type.toString()).toBe(`tuple<${open}, integer>`);
      expect(ce.box(['Tuple', component, 1] as never).type.toString()).toBe(
        p.type.toString()
      );
    }
  });
});

describe('the type of a call at a parameter that may receive a list', () => {
  test('a parameter declared `real | list<real>`', () => {
    const ce = engine();
    ce.parse('h := (t\\colon real | list<real>) \\mapsto (t, t^2)').evaluate();
    expect(ce.box('h').type.toString()).toBe('(t: list<real> | real) -> any');
    const list = ce.parse('h([1, 2])');
    expect(list.type.toString()).toBe('list<tuple<integer, number>^2>');
    expect(list.evaluate().toString()).toBe('[(1, 1),(2, 4)]');
    const point = ce.parse('h(3)');
    expect(point.type.toString()).toBe('tuple<integer, integer<0..>>');
    expect(point.evaluate().toString()).toBe('(3, 9)');
    // An argument whose type is the union: the value decides the shape.
    ce.declare('y', 'real | list<real>');
    ce.assign('y', ce.box(['List', 1, 2]));
    for (const x of [ce.parse('h(y)'), ce.box(['Apply', 'h', 'y'])]) {
      expect(x.type.toString()).toBe('any');
      expect(x.evaluate().toString()).toBe('[(1, 1),(2, 4)]');
    }
  });

  test('a declared signature `(real | list<real>) -> unknown`', () => {
    const ce = engine();
    ce.declare('G', '(real | list<real>) -> unknown');
    ce.parse('G(t) := (t, t^2)').evaluate();
    const list = ce.parse('G([1, 2])');
    expect(list.type.toString()).toBe('list<tuple<integer, number>^2>');
    expect(list.evaluate().toString()).toBe('[(1, 1),(2, 4)]');
    const point = ce.parse('G(3)');
    expect(point.type.toString()).toBe('tuple<integer, integer<0..>>');
    expect(point.evaluate().toString()).toBe('(3, 9)');
  });

  test('a parameter declared `any` or `broadcastable<value>`', () => {
    const ce = engine();
    const a = ce.parse('(t\\colon any) \\mapsto (t, 1)');
    expect(a.type.toString()).toBe('(t: any) -> any');
    const aList = ce.box(['Apply', a, ['List', 1, 2]]);
    expect(aList.type.toString()).toBe('list<tuple<integer, integer>^2>');
    expect(aList.evaluate().toString()).toBe('[(1, 1),(2, 1)]');
    const b = ce.parse('(t\\colon broadcastable<value>) \\mapsto (t, t^2)');
    expect(b.type.toString()).toBe('(t: broadcastable<value>) -> any');
    expect(
      ce
        .box(['Apply', b, ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('[(1, 1),(2, 4)]');
  });

  test('a parameter with no declared type keeps its per-call-site types', () => {
    const ce = engine();
    const f = ce.parse('t \\mapsto (t, t^2)');
    expect(f.type.toString()).toBe('(t: unknown) -> tuple<number, number>');
    expect(ce.box(['Apply', f, ['List', 1, 2]]).type.toString()).toBe(
      'list<tuple<integer, number>^2>'
    );
    expect(ce.box(['Apply', f, 3]).type.toString()).toBe(
      'tuple<integer, integer<0..>>'
    );
  });
});

describe('a function declared with a signature', () => {
  test('a parameter declared `real` keeps the tuple', () => {
    const ce = engine();
    ce.declare('f', '(real) -> unknown');
    expect(ce.parse('f(t) := (t, t^2)').json).toEqual([
      'Assign',
      'f',
      ['Function', ['Block', ['Tuple', 't', ['Power', 't', 2]]], 't'],
    ]);
  });

  test('a parameter declared `broadcastable<real>` keeps the tuple', () => {
    const ce = engine();
    ce.declare('f', '(broadcastable<real>) -> unknown');
    ce.parse('f(t) := (t, t^2)').evaluate();
    expect((ce.box('f').evaluate().json as any)[1][1][0]).toBe('Tuple');
    expect(ce.parse('f([1, 2])').evaluate().toString()).toBe('[(1, 1),(2, 4)]');
  });

  test('a parameter declared `real | list<real>` reads a point list', () => {
    const ce = engine();
    ce.declare('f', '(real | list<real>) -> unknown');
    ce.parse('f(t) := (t, t^2)').evaluate();
    expect(ce.parse('f([1, 2])').evaluate().toString()).toBe('[(1, 1),(2, 4)]');
  });

  test('a literal parsed alone and assigned later keeps its reading', () => {
    // The literal is read when it is parsed, with no declaration: a
    // `PointList`. With a point argument its value is the pair, as before.
    const ce = engine();
    ce.declare('f', { signature: '(tuple<number, number>) -> unknown' });
    ce.assign('f', ce.parse('a \\mapsto (a, 1)'));
    expect(
      ce
        .box(['f', ['Tuple', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('((1, 2), 1)');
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
    ['f(t) := (t, 1)', 'f(t)\\coloneq(t, 1)'],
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

// The Desmos case of section 6, `f(t) = (t, total(t))`: a reduction or an
// index of the parameter gives it a collection type (`collection`,
// `dictionary<any> | indexed_collection<any>`), which may hold a list of
// numbers, so the point reads as a list of points.
describe('a coordinate that reduces the parameter', () => {
  const ERR = (t: string) =>
    `Error(ErrorCode("incompatible-type", "${t}", "3"), 3)`;
  test.each([
    [
      '(t, \\operatorname{Sum}(t))',
      ['[(1, 6),(2, 6),(3, 6)]', 'any'],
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
      't\\mapsto(t, \\mathrm{mean}(t))',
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
      't\\mapsto(t, \\mathrm{Length}(t))',
      [
        [1, 3],
        [2, 3],
        [3, 3],
      ],
    ],
    [
      '(t, t[1])',
      ['[(1, 1),(2, 1),(3, 1)]', 'list<tuple<integer, integer>^3>'],
      [ERR('dictionary | indexed_collection'), 'tuple<integer, error>'],
      't\\mapsto(t, t[1])',
      [
        [1, 1],
        [2, 1],
        [3, 1],
      ],
    ],
    [
      '(t, \\operatorname{Sum}(t) / \\operatorname{Length}(t))',
      ['[(1, 2),(2, 2),(3, 2)]', 'any'],
      [ERR('collection'), 'any'],
      't\\mapsto(t, \\frac{\\sum t}{\\mathrm{Length}(t)})',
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
      ['(6, 2)', 'tuple<number, number>'],
      ['(3, 3)', 'tuple<number, number>'],
      't\\mapsto(\\sum t, \\mathrm{mean}(t))',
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
      // Compiled code gives the interpreter value for a list, and declines
      // a scalar ("the parameter t of f is not a scalar").
      ce.declare('L', 'list<real>');
      ce.declare('a', 'real');
      const r = compile(ce.box(['f', 'L']), { fallback: false });
      expect(r!.run!({ L: [1, 2, 3] } as any)).toEqual(run);
      expect(() => compile(ce.box(['f', 'a']), { fallback: false })).toThrow(
        /is not a scalar/
      );
    }
  );
});

describe('compiled code', () => {
  const ce = engine();
  ce.parse('f(t) := (t, t^2)').evaluate();
  ce.declare('L', 'list<real>');
  ce.declare('a', 'real');

  test('a scalar argument gives the interpreter value', () => {
    const r = compile(ce.parse('f(a)'), { fallback: false });
    expect(r?.success).toBe(true);
    expect(r!.run!({ a: 3 } as any)).toEqual([3, 9]);
  });

  test('a list argument gives the interpreter value', () => {
    // The interpreter gives `[(1, 1), (2, 4)]` for `L = [1, 2]`: the
    // parameter binds the list whole, and the body is the list of points.
    const r = compile(ce.parse('f(L)'), { fallback: false });
    expect(r?.success).toBe(true);
    expect(r!.run!({ L: [1, 2] } as any)).toEqual([
      [1, 1],
      [2, 4],
    ]);
  });

  test('a call at a parameter that may receive a list declines', () => {
    const ce2 = engine();
    ce2.parse('h := (t\\colon real | list<real>) \\mapsto (t, t^2)').evaluate();
    // The interpreter gives `[(1, 1), (2, 4)]`.
    expect(() => compile(ce2.parse('h([1, 2])'), { fallback: false })).toThrow(
      /Could not compile/
    );
  });

  test('a point list with a component that may be a list declines', () => {
    const ce2 = engine();
    ce2.declare('z', 'real | list<real>');
    // The interpreter gives the `incompatible-type` error.
    expect(() =>
      compile(ce2.box(['PointList', 'z', ['Tuple', 5, 6]]), {
        fallback: false,
      })
    ).toThrow(/Could not compile/);
    // The interpreter gives `([(1, 2), (3, 4)], 7)`.
    const points = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]];
    expect(() =>
      compile(ce2.box(['PointList', points, 7]), { fallback: false })
    ).toThrow(/Could not compile/);
  });
});
