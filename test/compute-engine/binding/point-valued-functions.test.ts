import { ComputeEngine } from '../../../src/compute-engine';

function engine(): ComputeEngine {
  return new ComputeEngine();
}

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

  test('a point argument is bound whole, and `t^2` of a point is an error', () => {
    // No function maps over a tuple: the parameter `t` holds the point
    // `(1, 2)`, and `t^2` is an `incompatible-type` error. The type of the
    // call is read from a body whose parameter type is inferred, so the
    // refusal is decided at evaluation.
    const x = ce.box(['f', ['Tuple', 1, 2]]);
    expect(x.type.toString()).toBe('any');
    const v = x.evaluate();
    expect(v.operator).toBe('Error');
    expect(v.op1.op1.string).toBe('incompatible-type');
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
