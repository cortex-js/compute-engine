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

  test('a point list of a parameter', () => {
    const ce = engine();
    const f = ce.box(['Function', ['PointList', 't', 't'], 't']);
    const back = ce.parse(f.latex);
    expect(back.isSame(f)).toBe(true);
    expect(
      ce
        .box(['Apply', back, ['List', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('[(1, 1),(2, 2)]');
  });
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

  test('a list argument declines', () => {
    // The interpreter gives `[(1, 1), (2, 4)]` for `L = [1, 2]`.
    expect(() => compile(ce.parse('f(L)'), { fallback: false })).toThrow(
      /Could not compile/
    );
  });
});
