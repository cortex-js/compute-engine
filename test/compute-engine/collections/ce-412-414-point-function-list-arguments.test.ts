import { ComputeEngine } from '../../../src/compute-engine';
import { compile } from '../../../src/compute-engine/compilation/compile-expression';
import { MAX_SIZE_EAGER_COLLECTION } from '../../../src/compute-engine/collection-utils';
import { isSubtype } from '../../../src/common/type/subtype';

/**
 * A call of a user function with a point parameter, over a list argument.
 *
 * - ROADMAP CE-412 (Tycho row 437): a parameter declared
 *   `broadcastable<tuple<…>>` maps to the cells, and a point is a cell, so a
 *   call over a list of points (or a point-or-point-list union) compiles to
 *   one call per point, as for a parameter declared `tuple<…>`. Before, the
 *   compiled call was declined.
 * - ROADMAP CE-413 (Tycho row 438): a bare `tuple<…>` parameter given a list
 *   of points whose length is not known (a lazy `Map` over `Range(0, n)`
 *   with `n` unbound) maps lazily, as a `broadcastable<tuple<…>>` parameter
 *   does. Before, the call was an `incompatible-type` error.
 * - ROADMAP CE-414.1 (Tycho row 439): a list at a scalar parameter (`real`,
 *   `number`, `nan | real | signed_infinity`) of a function that also has a
 *   point parameter maps one element per call, as the one-parameter
 *   function does. Before, the call was an `incompatible-type` error.
 *
 * Each case checks the `ce.parse`, `ce.box` and `ce.function` routes, and
 * the compiled JavaScript where the call compiles.
 */

const POINT = 'tuple<number, number>';

type Json = unknown;

/** The compiled value of `latex` for the values `vars` of its inputs.
 *
 * A free input of type `unknown` or `any` is refused. When an input of
 * `vars` has such a type, `latex` is compiled as the body of the function
 * whose parameters are the names of `vars`, with their types, and the
 * function is called with the values. */
function compiled(
  ce: ComputeEngine,
  latex: string,
  vars: Record<string, unknown> = {}
): unknown {
  const r = compileRoot(ce, latex, Object.keys(vars));
  expect(r.success).toBe(true);
  return r.root
    ? (r.run as (...args: unknown[]) => unknown)(...Object.values(vars))
    : r.run!(vars);
}

/** The compilation of `latex`; as the body of the function of the
 * parameters `names` when one of them has the type `unknown` or `any`
 * (`root` is then true). */
function compileRoot(
  ce: ComputeEngine,
  latex: string,
  names: string[]
): {
  success: boolean;
  code: string;
  root: boolean;
  run?: (v: Record<string, unknown>) => unknown;
} {
  const types = names.map((n) => ce.box(n).type.toString());
  const root = types.some((t) => t === 'unknown' || t === 'any');
  const expr = root
    ? ce.box([
        'Function',
        ce.parse(latex).json,
        ...names.map((n, i) => ['Typed', n, { str: types[i] }]),
      ] as never)
    : ce.parse(latex);
  const r = compile(expr, { fallback: false } as never) as {
    success: boolean;
    code: string;
    run?: (v: Record<string, unknown>) => unknown;
  };
  return { ...r, success: r.success, code: r.code, run: r.run, root };
}

function declines(ce: ComputeEngine, latex: string): void {
  expect(() =>
    compile(ce.parse(latex), { fallback: false } as never)
  ).toThrow();
}

/** The value of the call on the three routes, which must agree. */
function routes(ce: ComputeEngine, latex: string, json: Json[]): string {
  const [head, ...args] = json as [string, ...Json[]];
  const parsed = ce.parse(latex).evaluate().toString();
  const boxed = ce
    .box(json as never)
    .evaluate()
    .toString();
  const fn = ce
    .function(
      head,
      args.map((a) => ce.box(a as never))
    )
    .evaluate()
    .toString();
  expect(boxed).toBe(parsed);
  expect(fn).toBe(parsed);
  return parsed;
}

describe('CE-412: A broadcastable<tuple<…>> PARAMETER COMPILES OVER A LIST OF POINTS', () => {
  function engine(argType?: string): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: `(broadcastable<${POINT}>) -> unknown` });
    ce.assign('f', ce.parse('a \\mapsto (a.x+1, a.y+1)'));
    if (argType !== undefined) ce.declare('P', argType);
    return ce;
  }

  test('the interpreter maps one point per call', () => {
    expect(
      routes(engine(), 'f([(1,2),(3,4)])', [
        'f',
        ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
      ])
    ).toBe('[(2, 3),(4, 5)]');
  });
});

// A bare `tuple<…>` parameter is strict (P2 of the parameter-binding
// model): only a parameter declared `broadcastable<tuple<…>>` maps a list of
// points.
describe('CE-413: A broadcastable<tuple<…>> PARAMETER MAPS A LIST OF UNKNOWN LENGTH', () => {
  function engine(param: string): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('n', 'integer');
    ce.declare('l', { signature: `(${param}) -> unknown` });
    ce.assign('l', ce.parse('A \\mapsto \\sqrt{A.x^2+A.y^2}'));
    ce.declare('P', `${POINT} | list<${POINT}>`);
    ce.assign(
      'P',
      ce
        .parse(
          '\\operatorname{Map}((u,v) \\mapsto (u,v), \\frac{1}{n}\\cdot[0...n], \\frac{1}{n}\\cdot[0...n])'
        )
        .evaluate()
    );
    return ce;
  }

  test.each([`broadcastable<${POINT}>`])(
    'the call maps lazily, then reads each point (parameter %s)',
    (param) => {
      const ce = engine(param);
      const lp = ce.parse('l(P)').evaluate();
      expect(lp.operator).toBe('Map');
      const viaFunction = ce
        .function('l', [ce.symbol('P').evaluate()])
        .evaluate();
      expect(viaFunction.operator).toBe('Map');
      const q = ce.parse('\\frac{P}{l(P)}').evaluate();
      expect(q.operator).not.toBe('Error');
      expect(q.type.toString()).not.toBe('error');
      ce.assign('n', 2);
      // The points are (0, 0), (1/2, 1/2) and (1, 1): their norms are 0,
      // √2/2 and √2.
      expect(lp.evaluate().toString()).toBe('[0,sqrt(2)/2,sqrt(2)]');
      expect(ce.parse('l(P)').evaluate().toString()).toBe(
        '[0,sqrt(2)/2,sqrt(2)]'
      );
    }
  );

  test('control: with n assigned, the call maps one point per call', () => {
    const ce = engine(`broadcastable<${POINT}>`);
    ce.assign('n', 4);
    const lp = ce.parse('l(P)').evaluate();
    expect(lp.operator).toBe('List');
    expect(lp.nops).toBe(5);
  });

  test('a bare tuple<…> parameter refuses the list of points', () => {
    const ce = engine(POINT);
    ce.assign('n', 4);
    expect(ce.parse('l(P)').evaluate().toString()).toMatch(/incompatible-type/);
  });
});

// A declared scalar parameter is strict: a list there is an
// `incompatible-type` error, and the call is typed `error` at boxing.
describe('CE-414.1: A LIST AT A SCALAR SLOT BESIDE A POINT PARAMETER IS AN ERROR', () => {
  function engine(t: string): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('g', { signature: `(${t}) -> unknown` });
    ce.assign('g', ce.parse('t \\mapsto t + 1'));
    ce.declare('h', { signature: `(${POINT}, ${t}) -> unknown` });
    ce.assign('h', ce.parse('(P,t) \\mapsto P.x + t'));
    return ce;
  }

  test.each(['real', 'number', 'nan | real | signed_infinity'])(
    'an incompatible-type error, typed error (slot %s)',
    (t) => {
      const ce = engine(t);
      expect(ce.parse('h((1,2),[0,1,2])').type.toString()).toBe('error');
      expect(
        routes(ce, 'h((1,2),[0,1,2])', [
          'h',
          ['Tuple', 1, 2],
          ['List', 0, 1, 2],
        ])
      ).toContain('incompatible-type');
      declines(ce, 'h((1,2),[0,1,2])');
      ce.declare('L', 'list<real>');
      declines(ce, 'h((1,2),L)');
      // Controls.
      expect(routes(ce, 'h((1,2),2)', ['h', ['Tuple', 1, 2], 2])).toBe('3');
      expect(compiled(ce, 'h((1,2),2)')).toBe(3);
      expect(routes(ce, 'g([0,1,2])', ['g', ['List', 0, 1, 2]])).toContain(
        'incompatible-type'
      );
    }
  );

  test('a function literal with typed parameters (operator definition)', () => {
    const ce = new ComputeEngine();
    ce.assign(
      'k',
      ce.box([
        'Function',
        ['Add', ['At', 'P', 1], 't'],
        ['Typed', 'P', `'${POINT}'`],
        ['Typed', 't', "'real'"],
      ] as never)
    );
    expect(
      routes(ce, 'k((1,2),[0,1,2])', ['k', ['Tuple', 1, 2], ['List', 0, 1, 2]])
    ).toContain('incompatible-type');
    declines(ce, 'k((1,2),[0,1,2])');
  });

  test('the compiled map declines when the elements may not fit the parameter type', () => {
    const ce = new ComputeEngine();
    ce.declare('b', { signature: `(${POINT}, boolean) -> unknown` });
    ce.assign('b', ce.parse('(P,t) \\mapsto t'));
    const b = ce.parse('b((1,2),[0,1,2])').evaluate();
    expect(b.toString()).toContain('incompatible-type');
    declines(ce, 'b((1,2),[0,1,2])');
    ce.declare('n', { signature: `(${POINT}, integer) -> unknown` });
    ce.assign('n', ce.parse('(P,t) \\mapsto P.x + t'));
    expect(ce.parse('n((1,2),[0.5,1,2])').evaluate().toString()).toContain(
      'incompatible-type'
    );
    declines(ce, 'n((1,2),[0.5,1,2])');
    // A list of integers at the integer parameter is an error too.
    declines(ce, 'n((1,2),[0,1,2])');
  });

  // A declared type cannot name `missing` (`docs/ERROR-MODEL.md`,
  // "`Missing` is a result only"): a parameter that admits an absent
  // element is a static error.
  test('a parameter declared with missing is a static error', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('k', { signature: `(${POINT}, real | missing) -> integer` })
    ).toThrow();
  });

  test('a tensor of unknown rank at a scalar slot is an error', () => {
    const ce = engine('real');
    ce.declare('T', 'tensor<real>');
    ce.assign('T', ce.parse('[[0,1],[2,3]]'));
    const call = ce.parse('h((1,2),T)');
    expect(call.type.toString()).toBe('error');
    const value = call.evaluate();
    expect(value.toString()).toContain('incompatible-type');
    expect(value.type.matches(call.type)).toBe(true);
  });

  test('an empty list is an error', () => {
    const ce = engine('real');
    expect(
      routes(ce, 'h((1,2),[])', ['h', ['Tuple', 1, 2], ['List']])
    ).toContain('incompatible-type');
  });
});

describe('CE-414.2: AN unknown SLOT BESIDE A POINT PARAMETER', () => {
  // User decision 2026-10-24 (option B): beside a point parameter, a slot
  // whose type can hold a list (`unknown`, `any`, no annotation) follows the
  // rule of a one-parameter function. Its type is refined from the body of
  // the assigned function: a slot that stays `unknown` maps a list (to the
  // cells), and a slot the body uses as a collection (`Length(L)`, refined
  // to `collection`) takes the list whole. Before, every such slot took the
  // list whole.
  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: `(${POINT}, unknown) -> unknown` });
    ce.assign('f', ce.parse('(P,t) \\mapsto (P.x+t, P.y)'));
    ce.declare('m', { signature: `(${POINT}, unknown) -> unknown` });
    ce.assign('m', ce.parse('(P,L) \\mapsto \\operatorname{Length}(L)'));
    return ce;
  }

  test('a list of lists at the unknown slot binds whole', () => {
    // The `unknown` slot binds its argument whole (P1 of the
    // parameter-binding model). The coordinate `P.x+t` may be a point (`P`
    // has no declared type in the literal), so the LaTeX point
    // `(P.x+t, P.y)` is a `Tuple`, and the sum adds `P.x` to each cell.
    const ce = engine();
    expect(
      routes(ce, 'f((1,2),[[0,1],[2]])', [
        'f',
        ['Tuple', 1, 2],
        ['List', ['List', 0, 1], ['List', 2]],
      ])
    ).toBe('([[1,2],[3]], 2)');
    const call = ce.parse('f((1,2),[[0,1],[2]])');
    expect(call.evaluate().type.matches(call.type)).toBe(true);
    // The coordinate `t` of `t ↦ (t, 1)` reads the untyped parameter, so the
    // LaTeX point is a `PointList`: one point for each row.
    const g = new ComputeEngine();
    g.declare('g', { signature: '(unknown) -> unknown' });
    g.assign('g', g.parse('t \\mapsto (t,1)'));
    expect(g.parse('g([[0,1],[2]])').evaluate().toString()).toBe(
      '[([0,1], 1),([2], 1)]'
    );
  });

  test('a slot refined to collection takes the list whole', () => {
    const ce = engine();
    expect(
      routes(ce, 'm((1,2),[0,1,2])', ['m', ['Tuple', 1, 2], ['List', 0, 1, 2]])
    ).toBe('3');
    expect(compiled(ce, 'm((1,2),[0,1,2])')).toBe(3);
  });

  test('an argument of type any declines when compiled', () => {
    // The interpreter maps the call when the value is a list and binds the
    // value whole otherwise. The compiler settles that choice from the
    // type of the argument, so an argument whose type does not settle a
    // shape declines. A free input of that type is refused, so `x` is a
    // parameter of the root function.
    const ce = engine();
    ce.declare('x', 'any');
    const r = compile(
      ce.box([
        'Function',
        ce.parse('f((1,2), x)').json,
        ['Typed', 'x', { str: 'any' }],
      ] as never),
      {} as never
    );
    expect(r.success).toBe(false);
    expect(r.diagnostic?.code).toBe('unsettled-shape');
    expect(r.diagnostic?.message).toContain('the input `x` of type `any`');
  });
});

describe('CE-418: A broadcastable<tuple<…>> PARAMETER BESIDE A BARE tuple<…> PARAMETER', () => {
  // Two lists of points pair only when both parameters are declared
  // `broadcastable<tuple<…>>`. A bare `tuple<…>` parameter is strict: a list
  // there is an `incompatible-type` error, typed `error` at boxing.
  const L = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]];
  const M = ['List', ['Tuple', 10, 20], ['Tuple', 30, 40]];
  function engine(sig: string): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: `${sig} -> unknown` });
    ce.assign('f', ce.parse('(a, b) \\mapsto (a.x + b.x, a.y + b.y)'));
    return ce;
  }
  const B = `broadcastable<${POINT}>`;
  const SIGS = {
    'broadcastable first': `(${B}, ${POINT})`,
    'broadcastable second': `(${POINT}, ${B})`,
    'both bare': `(${POINT}, ${POINT})`,
    'both broadcastable': `(${B}, ${B})`,
  };
  const BARE = Object.entries(SIGS).filter(
    ([name]) => name !== 'both broadcastable'
  );

  test('two lists of points pair (both broadcastable)', () => {
    const ce = engine(SIGS['both broadcastable']);
    const latex = 'f([(1,2),(3,4)], [(10,20),(30,40)])';
    expect(routes(ce, latex, ['f', L, M])).toBe('[(11, 22),(33, 44)]');
    expect(ce.parse(latex).type.toString()).toMatch(/^list<tuple</);
    ce.assign('Q', ce.box(M as never));
    expect(routes(ce, 'f([(1,2),(3,4)], Q)', ['f', L, 'Q'])).toBe(
      '[(11, 22),(33, 44)]'
    );
  });

  test('a length mismatch is an error (both broadcastable)', () => {
    const ce = engine(SIGS['both broadcastable']);
    const latex = 'f([(1,2),(3,4),(5,6)], [(10,20),(30,40)])';
    routes(ce, latex, [
      'f',
      ['List', ['Tuple', 1, 2], ['Tuple', 3, 4], ['Tuple', 5, 6]],
      M,
    ]);
    expect(ce.parse(latex).evaluate().json).toEqual([
      'Error',
      "'incompatible-dimensions'",
      "'3 vs 2'",
    ]);
  });

  for (const [name, sig] of BARE) {
    test(`a list of points at a bare tuple slot is an error (${name})`, () => {
      const ce = engine(sig);
      for (const latex of [
        'f([(1,2),(3,4)], [(10,20),(30,40)])',
        'f([(1,2),(3,4),(5,6)], [(10,20),(30,40)])',
      ]) {
        expect(ce.parse(latex).type.toString()).toBe('error');
        expect(ce.parse(latex).evaluate().toString()).toContain(
          'incompatible-type'
        );
      }
      expect(
        routes(ce, 'f([(1,2),(3,4)], [(10,20),(30,40)])', ['f', L, M])
      ).toContain('incompatible-type');
    });
  }

  test('a list of numbers at the bare tuple slot is bound whole', () => {
    const ce = engine(SIGS['broadcastable first']);
    const json = ce.parse('f([(1,2),(3,4)], [1,2])').evaluate().json;
    expect(JSON.stringify(json)).toContain("'incompatible-type'");
  });

  test('a list with an absent point at a bare tuple slot is an error', () => {
    const A = ['List', ['Tuple', 10, 20], 'Missing'];
    for (const [name, sig] of BARE) {
      const ce = engine(sig);
      const args = name === 'broadcastable second' ? [A, L] : [L, A];
      const call = ce.box(['f', ...args] as never);
      expect(call.type.toString()).toBe('error');
      expect(call.evaluate().toString()).toContain('incompatible-type');
      expect(
        ce
          .function(
            'f',
            args.map((a) => ce.box(a as never))
          )
          .evaluate()
          .toString()
      ).toContain('incompatible-type');
    }
  });

  test('an absent point at a broadcastable slot answers Missing', async () => {
    // User decision 2026-10-24, ROADMAP CE-420 (option A): both parameters
    // `broadcastable<tuple<…>>` answer `Missing` for an absent point, as a
    // bare `tuple<…>` parameter does. Before, the absent point was bound to
    // the parameter: an `incompatible-type` error in that cell.
    const A = ['List', ['Tuple', 10, 20], 'Missing'];
    const expected = ['List', ['Tuple', 11, 22], 'Missing'];
    const ce = engine(SIGS['both broadcastable']);
    const call = ce.box(['f', L, A] as never);
    expect(call.evaluate().json).toEqual(expected);
    expect((await call.evaluateAsync()).json).toEqual(expected);
    expect(
      ce.function('f', [ce.box(L as never), ce.box(A as never)]).evaluate().json
    ).toEqual(expected);
    expect(
      ce.parse('f([(1,2),(3,4)], [(10,20), \\mathrm{Missing}])').evaluate().json
    ).toEqual(expected);
    // The type has the `missing` arm and admits the value. A point is not a
    // collection, so the type keeps the length of the list of points
    // (`docs/plans/2026-11-29-tuple-as-value.md`).
    expect(call.type.toString()).toMatch(/^list<\(missing \| tuple<.*\^2>$/);
    expect(isSubtype(call.evaluate().type.type, call.type.type)).toBe(true);
  });

  test('a list of absent points answers a list of Missing at broadcastable slots', async () => {
    // `[Missing, Missing]`, typed `list<missing^2>`, is read as a list of
    // absent points (ROADMAP CE-420).
    const A = ['List', 'Missing', 'Missing'];
    const ce = engine(SIGS['both broadcastable']);
    const call = ce.box(['f', L, A] as never);
    expect(call.evaluate().json).toEqual(['List', 'Missing', 'Missing']);
    expect((await call.evaluateAsync()).json).toEqual([
      'List',
      'Missing',
      'Missing',
    ]);
    expect(call.type.toString()).toBe(
      'list<(missing | tuple<number, number>)^2>'
    );
    // At a bare tuple slot, the list is an error.
    for (const [name, sig] of BARE) {
      const args = name === 'broadcastable second' ? [A, L] : [L, A];
      const bare = engine(sig).box(['f', ...args] as never);
      expect(bare.type.toString()).toBe('error');
      expect((await bare.evaluateAsync()).toString()).toContain(
        'incompatible-type'
      );
    }
  });

  test('the compiled call declines when a bare slot receives a list', () => {
    const latex = 'f([(1,2),(3,4)], [(10,20),(30,40)])';
    for (const [, sig] of BARE) declines(engine(sig), latex);
    declines(
      engine(SIGS['both bare']),
      'f([(1,2),(3,4),(5,6)], [(10,20),(30,40)])'
    );
  });

  test('the compiled call pairs the points (both broadcastable)', () => {
    const ce = engine(SIGS['both broadcastable']);
    const r = compile(ce.parse('f([(1,2),(3,4)], [(10,20),(30,40)])'), {
      fallback: false,
    } as never);
    expect(r.run!({} as never)).toEqual([
      [11, 22],
      [33, 44],
    ]);
    // Two literal lists of unequal lengths: the interpreter gives an
    // `incompatible-dimensions` error.
    declines(ce, 'f([(1,2),(3,4),(5,6)], [(10,20),(30,40)])');
  });
});

describe('CE-419: LISTS AT A BARE POINT SLOT AND A SCALAR SLOT', () => {
  // A list at the bare point slot or at the scalar slot is an
  // `incompatible-type` error, typed `error` at boxing.
  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('h', { signature: `(tuple<real, real>, real) -> real` });
    ce.assign('h', ce.parse('(P, t) \\mapsto P.x + t'));
    ce.declare('TT', 'tensor<real>');
    return ce;
  }

  test('a list of points with an absent point is an error', () => {
    const ce = engine();
    ce.assign('PV', ce.box(['List', ['Tuple', 1, 2], 'Missing']));
    ce.assign('TT', ce.box(['List', ['List', 10, 20], ['List', 30, 40]]));
    const call = ce.box(['h', 'PV', 'TT']);
    expect(call.type.toString()).toBe('error');
    const value = call.evaluate();
    expect(value.toString()).toContain('incompatible-type');
    expect(value.type.matches(call.type)).toBe(true);
    ce.declare('TL', 'list<real>');
    expect(ce.box(['h', 'PV', 'TL']).type.toString()).toBe('error');
  });

  test('a list of points without absence is an error', () => {
    const ce = engine();
    ce.declare('Pn', 'list<tuple<real, real>>');
    expect(ce.box(['h', 'Pn', 'TT']).type.toString()).toBe('error');
  });
});

describe('review round 2 (compiler)', () => {
  // A compiled call must answer as the interpreter does, or decline so that
  // the default `fallback` uses the interpreter.
  function engine(sig: string, body: string): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: `${sig} -> unknown` });
    ce.assign('f', ce.parse(body));
    return ce;
  }
  const B = `broadcastable<${POINT}>`;
  const PAIR = '(a, b) \\mapsto (a.x + b.x, a.y + b.y)';

  test('a rank-2 list at a broadcastable slot beside a list of points declines', () => {
    // The interpreter maps the rank-2 list to its points and pairs it with
    // the list of points. The compiled map passed the rank-2 list whole to
    // each call, which threw at run time.
    const ce = engine(`(${B}, ${B})`, PAIR);
    const latex = 'f([[(1,2)],[(3,4)]], [(10,20),(30,40)])';
    expect(ce.parse(latex).evaluate().toString()).toBe(
      '[[(11, 22)],[(33, 44)]]'
    );
    declines(ce, latex);
    const r = compile(ce.parse(latex)) as {
      success: boolean;
      run: (v: object) => unknown;
    };
    expect(r.success).toBe(false);
    expect(r.run({})).toEqual([[[11, 22]], [[33, 44]]]);
  });
});

describe('review round 2 (interpreter)', () => {
  // The type of a call must admit every value its evaluation can give, and
  // the value must not depend on the length of the lists.
  const B = `broadcastable<${POINT}>`;
  const PAIR = '(a, b) \\mapsto (a.x + b.x, a.y + b.y)';
  function engine(sig: string): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: `${sig} -> unknown` });
    ce.assign('f', ce.parse(PAIR));
    return ce;
  }

  test('a list of lists of points at a broadcastable slot beside a list of points: the type admits the value', () => {
    // The broadcastable slot maps to the points, so the value is a list of
    // lists. Before, the call was typed `list<tuple<number, number>>`.
    const ce = engine(`(${B}, ${B})`);
    const call = ce.box([
      'f',
      ['List', ['List', ['Tuple', 1, 2]], ['List', ['Tuple', 3, 4]]],
      ['List', ['Tuple', 10, 20], ['Tuple', 30, 40]],
    ] as never);
    expect(call.type.toString()).toBe('list<list<tuple<integer, integer>>>');
    const value = call.evaluate();
    expect(value.toString()).toBe('[[(11, 22)],[(33, 44)]]');
    expect(isSubtype(value.type.type, call.type.type)).toBe(true);
    const parsed = ce.parse('f([[(1,2)],[(3,4)]], [(10,20),(30,40)])');
    expect(parsed.type.toString()).toBe(call.type.toString());
    // Control: a list of points at the broadcastable slot. A point is not a
    // collection, so the type keeps the length of the list
    // (`docs/plans/2026-11-29-tuple-as-value.md`).
    expect(
      ce.parse('f([(1,2),(3,4)], [(10,20),(30,40)])').type.toString()
    ).toBe('list<tuple<integer, integer>^2>');
  });

  test('a scalar slot typed as a union maps each arm at its depth', () => {
    // The slot maps only when it is declared `broadcastable<real>` (P3 of
    // the parameter-binding model).
    const ce = new ComputeEngine();
    ce.declare('h', {
      signature: '(tuple<real, real>, broadcastable<real>) -> real',
    });
    ce.assign('h', ce.parse('(P, t) \\mapsto P.x + t'));
    ce.declare('U', 'real | list<list<real>>');
    // Before, the call was typed `real | list<real>`.
    expect(ce.box(['h', ['Tuple', 1, 2], 'U']).type.toString()).toBe(
      'list<list<real>> | real'
    );
    for (const u of [['List', ['List', 1, 2], ['List', 3, 4]], 3]) {
      ce.assign('U', ce.box(u as never));
      const call = ce.box(['h', ['Tuple', 1, 2], 'U']);
      const value = call.evaluate();
      expect(isSubtype(value.type.type, call.type.type)).toBe(true);
    }
    // A ragged list keeps the nested arm.
    ce.declare('V', 'list<real | list<real>>');
    ce.assign('V', ce.box(['List', 1, ['List', 3, 4]]));
    const call = ce.box(['h', ['Tuple', 1, 2], 'V']);
    expect(call.type.toString()).toBe('list<list<real> | real>');
    const value = call.evaluate();
    expect(value.toString()).toBe('[2,[4,5]]');
    expect(isSubtype(value.type.type, call.type.type)).toBe(true);
  });

  for (const [name, sig] of [
    // ROADMAP CE-420, user decision 2026-10-24. A list at a bare tuple slot
    // is an error (CE-418 above).
    ['both broadcastable', `(${B}, ${B})`],
  ] as const) {
    test(`an absent point in a list longer than the eager threshold is Missing (${name})`, async () => {
      // A list longer than `MAX_SIZE_EAGER_COLLECTION` is mapped lazily.
      // Before, the lazy map bound the absent point to the parameter, which
      // is an `incompatible-type` error, while a short list gave `Missing`.
      const ce = engine(sig);
      const n = MAX_SIZE_EAGER_COLLECTION + 20;
      const points = [
        'List',
        ...Array.from({ length: n }, (_, k) => ['Tuple', k, k]),
      ];
      const withAbsent = [
        'List',
        ...Array.from({ length: n }, (_, k) =>
          k === 1 ? 'Missing' : ['Tuple', 10, 20]
        ),
      ];
      const json = sig.startsWith(`(${POINT}, ${B}`)
        ? ['f', withAbsent, points]
        : ['f', points, withAbsent];
      const call = ce.box(json as never);
      for (const value of [call.evaluate(), await call.evaluateAsync()]) {
        expect(value.count).toBe(n);
        expect(value.at(1)?.toString()).toBe('(10, 20)');
        expect(value.at(2)?.symbol).toBe('Missing');
        expect(value.at(3)?.toString()).toBe('(12, 22)');
      }
      // Control: a short list gives `Missing` too.
      const short = sig.startsWith(`(${POINT}, ${B}`)
        ? [
            'f',
            ['List', ['Tuple', 10, 20], 'Missing'],
            ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
          ]
        : [
            'f',
            ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
            ['List', ['Tuple', 10, 20], 'Missing'],
          ];
      expect(ce.box(short as never).evaluate().json).toEqual([
        'List',
        ['Tuple', 11, 22],
        'Missing',
      ]);
    });
  }
});

describe('review round 3 (compiler)', () => {
  // `f(Ps, t)` with `t` free and typed `unknown`, at an `unknown` slot
  // beside a list of points. The interpreter pairs `t` with the points when
  // its value is a list (ROADMAP CE-414.2) and passes it whole otherwise.
  // The compiler settles that choice from the type of `t`: with `t:
  // unknown` the compilation declines, and with `t` declared `real`,
  // `list<real>` or `list<list<real>>` it compiles a direct call or a
  // static map (`compiled()`).
  function engine(tType = 'unknown'): ComputeEngine {
    const ce = new ComputeEngine();
    if (tType !== 'unknown') ce.declare('t', tType);
    ce.declare('Ps', `list<${POINT}>`);
    ce.declare('f', { signature: `(${POINT}, unknown) -> unknown` });
    ce.assign('f', ce.parse('(P, t) \\mapsto (P.x + t, P.y)'));
    return ce;
  }

  test.each(['unknown', 'any'])('an argument of type %s declines', (type) => {
    // `Ps` and `t` are both parameters of the root function: a root
    // function literal reads no free input, so with `Ps` free the
    // compilation failed on `Ps` (`compile-error`) before the call was
    // reached. The root function has a list parameter, so its parameter
    // `t` is not known to hold a scalar, and the type of `t` settles no
    // shape: the call declines and names `t`.
    const ce = engine();
    const r = compile(
      ce.box([
        'Function',
        ce.parse('f(\\mathrm{Ps}, t)').json,
        ['Typed', 'Ps', { str: `list<${POINT}>` }],
        ['Typed', 't', { str: type }],
      ] as never),
      {} as never
    );
    expect(r.success).toBe(false);
    if (type === 'any') {
      // An input of type `any` is refused.
      expect(r.diagnostic?.code).toBe('unsettled-shape');
      expect(r.diagnostic?.message).toContain('the input `t` of type `any`');
    } else {
      // `Ps`, a list of points at the bare point parameter, is an
      // `incompatible-type` error at boxing.
      expect(r.diagnostic?.code).toBe('static-type-error');
      expect(r.diagnostic?.message).toContain('incompatible-type');
    }
  });
});

describe('review round 3 (interpreter)', () => {
  // The type of a call must admit every value its evaluation gives, and the
  // value must not depend on the length of the lists.
  const B = `broadcastable<${POINT}>`;

  test('a list of lists at an unknown slot beside a broadcastable slot binds whole', () => {
    // The `unknown` slot binds its argument whole (P1 of the
    // parameter-binding model): only the `broadcastable` slot maps. The
    // call is typed from the body, `42`.
    const ce = new ComputeEngine();
    ce.declare('f', {
      signature:
        '(broadcastable<tuple<real, real>>, tuple<real, real>, unknown) -> real',
    });
    ce.assign('f', ce.parse('(P, Q, u) \\mapsto 42'));
    for (const first of [
      ['Tuple', 0, 0],
      ['List', ['Tuple', 0, 0], ['Tuple', 1, 1]],
    ]) {
      const call = ce.box([
        'f',
        first,
        ['Tuple', 1, 2],
        ['List', ['List', 1], ['List', 2]],
      ] as never);
      const value = call.evaluate();
      expect([call.type.toString(), value.toString()]).toEqual(
        first[0] === 'Tuple' ? ['42', '42'] : ['list<42^2>', '[42,42]']
      );
      // The value of a list literal is typed by its widened elements.
      expect(value.type.matches('list<integer>') || value.is(42)).toBe(true);
    }
    // An operand that may or may not be a list gives both shapes.
    ce.declare('U', 'real | list<list<real>>');
    for (const u of [['List', ['List', 1], ['List', 2]], 3]) {
      ce.assign('U', ce.box(u as never));
      const call = ce.box(['f', ['Tuple', 0, 0], ['Tuple', 1, 2], 'U']);
      const value = call.evaluate();
      expect(isSubtype(value.type.type, call.type.type)).toBe(true);
    }
  });

  test('controls: without a broadcastable slot, the unknown slot binds whole', () => {
    const ce = new ComputeEngine();
    ce.declare('g', { signature: '(tuple<real, real>, unknown) -> real' });
    ce.assign('g', ce.parse('(Q, u) \\mapsto 42'));
    const call = ce.box([
      'g',
      ['Tuple', 1, 2],
      ['List', ['List', 1], ['List', 2]],
    ]);
    expect(call.type.toString()).toBe('42');
    expect(call.evaluate().toString()).toBe('42');
    // A list of points at a bare point parameter.
    ce.declare('h', {
      signature: '(tuple<real, real>, tuple<real, real>) -> real',
    });
    ce.assign('h', ce.parse('(P, Q) \\mapsto P.x + Q.x'));
    const points = ce.box([
      'h',
      ['List', ['Tuple', 0, 0], ['Tuple', 1, 1]],
      ['Tuple', 1, 2],
    ]);
    expect(points.type.toString()).toBe('error');
    expect(points.evaluate().toString()).toContain('incompatible-type');
  });

  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('f', { signature: `(${B}) -> unknown` });
    ce.assign('f', ce.parse('(P) \\mapsto P.x'));
    return ce;
  }

  test('a NaN element at a broadcastable point slot is an error on a short list', () => {
    // `NaN` is not an absent point: only `Missing` and `Undefined` are.
    const ce = engine();
    const value = ce
      .box(['f', ['List', ['Tuple', 1, 2], 'NaN', 'Missing']] as never)
      .evaluate();
    expect(value.at(1)?.toString()).toBe('1');
    expect(value.at(2)?.operator).toBe('Error');
    expect(value.at(2)?.toString()).toContain('incompatible-type');
    expect(value.at(3)?.symbol).toBe('Missing');
  });

  test('a NaN element at a broadcastable point slot is an error on a long list', async () => {
    // A list longer than `MAX_SIZE_EAGER_COLLECTION` is mapped lazily. Before,
    // the lazy map tested `IsMissing`, which is true for `NaN`, and so gave
    // `Missing` where the eager loop gives an `incompatible-type` error.
    const ce = engine();
    const n = MAX_SIZE_EAGER_COLLECTION + 20;
    const items = Array.from({ length: n }, (_, k) =>
      k === 1
        ? 'NaN'
        : k === 2
          ? 'Missing'
          : k === 3
            ? 'Missing'
            : ['Tuple', k, 0]
    );
    const call = ce.box(['f', ['List', ...items]] as never);
    for (const value of [call.evaluate(), await call.evaluateAsync()]) {
      expect(value.count).toBe(n);
      expect(value.at(1)?.toString()).toBe('0');
      expect(value.at(2)?.operator).toBe('Error');
      expect(value.at(2)?.toString()).toContain('incompatible-type');
      expect(value.at(3)?.symbol).toBe('Missing');
      expect(value.at(4)?.symbol).toBe('Missing');
      expect(value.at(5)?.toString()).toBe('4');
    }
  });
});

describe('A LIST OF POINTS AT A POINT PARAMETER BESIDE unknown SLOTS THAT ANOTHER CALL READS', () => {
  // The map over the list calls, for each point, the definition that the
  // call on one point takes: the one with each parameter typed by its
  // argument. With the definition typed by the declaration, `D2` and `d2`
  // are `unknown`, and the call `C(D2, d2)` in the body declined, because
  // the interpreter maps `C` over a list argument.
  function engine(): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('C', 'function');
    ce.assign(
      'C',
      ce.box([
        'Function',
        ['Tuple', ['Divide', ['Subtract', 'D', 'd'], 2], 0],
        'D',
        'd',
      ])
    );
    ce.declare('n', {
      signature: `(${POINT}, unknown, unknown) -> ${POINT}`,
    });
    ce.assign(
      'n',
      ce.box([
        'Function',
        ['Add', 'q', ['C', 'D2', 'd2']],
        ['Typed', 'q', `'${POINT}'`],
        'D2',
        'd2',
      ])
    );
    return ce;
  }

  test('the call on one point (control)', () => {
    const ce = engine();
    const expr = ce.box(['n', ['Tuple', 1, 2], 4, 2]);
    expect(expr.evaluate().toString()).toBe('(2, 2)');
    const r = compile(expr, { to: 'javascript', fallback: false } as never)!;
    expect(r.run!({} as never)).toEqual([2, 2]);
  });
});
