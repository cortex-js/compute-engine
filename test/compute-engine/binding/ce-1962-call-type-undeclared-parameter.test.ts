/**
 * CE-1962, phase 2 of the parameter-binding model: the type of a call of a
 * function whose parameter has no declared type.
 *
 * Such a parameter receives a list whole, so the result of the signature,
 * which was inferred with the parameter read as its uses in the body read
 * it, describes only the arguments of that reading:
 * - a list argument is typed from the body, also for a row of a prepared
 *   Document (Tycho, Desmos state neyret/ra1p9naofs: `l(f(p))` in a row was
 *   refused, because `f(p)` was typed `number` for a list `p`);
 * - an argument whose type says nothing (`unknown`, `any`) keeps the result
 *   of the signature, as an operator reads an `unknown` operand as a number;
 * - a tuple or a list that is a value of the inferred parameter type keeps
 *   the result of the signature when the body cannot be walked (a loop).
 */
import {
  ComputeEngine,
  compile,
  createDocumentEnvironment,
  type DocumentSyntax,
} from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

type Json = Parameters<DocumentSyntax['normalize']>[0];
type Rows = Record<string, { params: string[]; body: Json; result?: string }>;

function prepare(rows: Rows) {
  const ce = new ComputeEngine();
  const environment = createDocumentEnvironment(ce, () => {});
  const imports = environment.createImports((input) => {
    input('x', 'real');
    input('y', 'real');
  });
  const revision = imports.prepare(
    Object.keys(rows).map((id) => ({
      id,
      latex: id,
      ...(rows[id].result !== undefined ? { resultType: rows[id].result } : {}),
    })),
    {
      split: (source) =>
        source in rows ? { head: source, body: '' } : undefined,
      recognize: (row) => ({
        role: rows[row.id].params.length === 0 ? 'value' : 'function',
        head: { name: row.id, params: rows[row.id].params },
        bodyJson: rows[row.id].body,
      }),
      normalize: (raw) => raw,
      fieldAxes: new Set(['x', 'y']),
    }
  );
  const inScope = <T>(fn: () => T): T => {
    ce.pushScope(revision.scope);
    try {
      return fn();
    } finally {
      ce.popScope();
    }
  };
  const typeOf = (json: Json) =>
    inScope(() => ce.box(json as never).type.toString());
  const valueOf = (json: Json) =>
    inScope(() => ce.box(json as never).evaluate().json);
  const matches = (json: Json) =>
    inScope(() => {
      const call = ce.box(json as never);
      return call.evaluate().type.matches(call.type);
    });
  const errors = () =>
    [...revision.rowErrors].map(([id, e]) => [id, JSON.stringify(e.json)]);
  const dispose = () => {
    revision.dispose();
    imports.dispose();
    environment.dispose();
  };
  return { typeOf, valueOf, matches, errors, dispose };
}

const at = (i: number): Json => ['At', 'p', i];
const F: Json = ['Subtract', ['Mod', 'p', 1], 0.5];
const LIST: Json = ['List', 1, 2];

describe('rows of a prepared Document: a list at a parameter with no type', () => {
  // The rows of neyret/ra1p9naofs that were refused.
  const doc = prepare({
    P: { params: [], body: ['List', 'x', 'y'] },
    r: {
      params: ['p'],
      body: [
        'Multiply',
        ['Add', 'T', ['Floor', at(1)]],
        ['Max', 0, ['Subtract', 0.5, ['l', ['f', 'p']]]],
      ],
    },
    f: { params: ['p'], body: F },
    l: {
      params: ['p'],
      body: ['Sqrt', ['Add', ['Square', at(1)], ['Square', at(2)]]],
    },
    h: { params: ['q'], body: ['Multiply', 2, ['f', 'q']] },
    T: { params: [], body: 2.332 },
  });
  afterAll(() => doc.dispose());

  test('no row is refused', () => {
    expect(doc.errors()).toEqual([]);
    // An index read requires `indexed_collection<T> | tuple`
    // (`docs/plans/2026-11-29-tuple-as-value.md`, decision D6). A read of a
    // bare `tuple` is `any`, so the result is `any`.
    expect(doc.typeOf('r')).toBe(
      '(p: indexed_collection<real | signed_infinity | ~oo> | tuple) -> any'
    );
  });

  test('the call is typed from the body', () => {
    expect(doc.typeOf(['f', 'P'])).toBe('vector<real^2>');
    expect(doc.typeOf(['f', ['List', 0.3, 0.7]])).toBe('vector<real^2>');
    expect(doc.valueOf(['f', ['List', 0.25, 0.75]])).toEqual([
      'List',
      -0.25,
      0.25,
    ]);
    expect(doc.typeOf(['f', 'x'])).toBe('number');
    expect(doc.typeOf(['l', ['f', 'P']])).toBe('real');
  });

  test('a row that passes its parameter to another row keeps a number result', () => {
    expect(doc.typeOf('h')).toBe('(q: unknown) -> number');
    expect(doc.typeOf(['h', 3])).toBe('number');
    expect(doc.typeOf(['h', LIST])).toBe('vector<real^2>');
  });
});

describe('rows of a prepared Document: other results', () => {
  test('a recursive row', () => {
    const doc = prepare({
      g: {
        params: ['n', 'x'],
        body: [
          'If',
          ['Equal', 'n', 0],
          1,
          ['Multiply', 'x', ['g', ['Subtract', 'n', 1], 'x']],
        ],
      },
    });
    expect(doc.typeOf(['g', 2, 3])).toBe('number');
    expect(doc.valueOf(['g', 2, LIST])).toEqual(['List', 1, 4]);
    expect(doc.matches(['g', 2, LIST])).toBe(true);
    doc.dispose();
  });

  test('a row with a stated result', () => {
    const doc = prepare({
      g: { params: ['p'], body: ['Multiply', 2, 'p'], result: 'number' },
    });
    expect(doc.typeOf(['g', 3])).toBe('number');
    expect(doc.valueOf(['g', LIST])).toEqual(['List', 2, 4]);
    expect(doc.matches(['g', LIST])).toBe(true);
    doc.dispose();
  });

  test('a row whose result is a list', () => {
    const doc = prepare({
      g: { params: ['p'], body: ['List', 'p', ['Add', 'p', 1]] },
    });
    expect(doc.valueOf(['g', LIST])).toEqual([
      'List',
      ['List', 1, 2],
      ['List', 2, 3],
    ]);
    expect(doc.matches(['g', LIST])).toBe(true);
    doc.dispose();
  });
});

describe('a function literal with no parameter type', () => {
  test('an argument of unknown type keeps the result of the signature', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.box(['Function', F, 'p']));
    ce.assign('h', ce.box(['Function', ['Multiply', 2, ['f', 'q']], 'q']));
    expect(ce.box('h').type.toString()).toBe('(q: unknown) -> real');
    expect(ce.box(['h', 3]).type.toString()).toBe('real');
    const call = ce.box(['h', LIST]);
    expect(call.type.toString()).toBe('vector<real^2>');
    expect(call.evaluate().type.matches(call.type)).toBe(true);
  });
});

describe('Epsil functions with no parameter type', () => {
  const typesAfter = (program: string, ...names: string[]) => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, program);
    expect(result.diagnostics ?? []).toEqual([]);
    return names.map((name) => ce.box(name).type.toString());
  };

  // The shape of `fourth()` in Tycho's gasket program
  // (`scripts/repros/2026-09-28-epsil-gasket-compile`): `cands` was typed
  // `any`, and the loop that reads it ran on the interpreter.
  test('a point argument and a body with a loop', () => {
    expect(
      typesAfter(
        [
          'function g(a) {',
          '  let out: list<tuple<number, number>> = []',
          '  for k in [a[1], a[2]] {',
          '    out = [...out, (k, k)]',
          '  }',
          '  out',
          '}',
          'const P = (1, 2)',
          'let v = g(P)',
        ].join('\n'),
        'v'
      )
    ).toEqual(['list<tuple<number, number>>']);
  });

  test('numbers computed from an untyped point, passed to a function', () => {
    expect(
      typesAfter(
        [
          'function cs(re, im) { (re, im) if im >= 0 else (re, -im) }',
          'function g(a) {',
          '  let (rx, ry) = cs(2 * a[1], 2 * a[2])',
          '  rx + ry',
          '}',
          'const P = (1, 2)',
          'let v = g(P)',
        ].join('\n'),
        'g',
        'v'
      )
    ).toEqual(['(a: tuple<number, number>) -> number', 'number']);
  });
});

describe('a point of NaN coordinates at a point parameter', () => {
  // The literal that a call returns: the call was typed `error` and gave
  // the point.
  test('a function literal returned by a call', () => {
    const ce = new ComputeEngine();
    const inner: Json = [
      'Function',
      'p',
      ['Typed', 'p', "'tuple<real, real>'"],
    ];
    const call = ce.box([
      'Apply',
      ['Apply', ['Function', inner, 'n'], 1],
      ['Tuple', 'NaN', 'NaN'],
    ] as never);
    expect(call.type.toString()).toBe('tuple<real, real>');
    expect(call.evaluate().json).toEqual(['Tuple', 'NaN', 'NaN']);
  });
});

describe('an argument typed broadcastable<T> at a parameter declared with a scalar type', () => {
  // The argument can hold a number, so the call is not typed `error`
  // (Tycho, plot element: with `x` declared `broadcastable<number | tuple>`,
  // `f(x)` was typed `error`, and the product `2f(x)` was read as the pair
  // `(2, f(x))`).
  test.each(['broadcastable<number>', 'broadcastable<number | tuple>'])(
    'x: %s',
    (type) => {
      const ce = new ComputeEngine();
      ce.declare('f', 'function');
      ce.assign(
        'f',
        ce.box([
          'Function',
          ['Block', ['Typed', ['Add', ['Power', 'u', 2], 3], "'real'"]],
          ['Typed', 'u', "'real'"],
        ] as never)
      );
      ce.pushScope();
      ce.declare('x', type);
      const call = ce.box(['f', 'x']);
      expect(call.isValid).toBe(true);
      expect(call.type.toString()).toBe('real');
      expect(
        ce.box(['InvisibleOperator', 2, ['f', 'x']] as never).json
      ).toEqual(['Multiply', 2, ['f', 'x']]);
      ce.popScope();
    }
  );

  test('a broadcastable<string> argument is still refused', () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    ce.assign(
      'f',
      ce.box(['Function', ['Power', 'u', 2], ['Typed', 'u', "'real'"]] as never)
    );
    ce.declare('s', 'broadcastable<string>');
    expect(ce.box(['f', 's']).type.toString()).toBe('error');
  });
});

describe('the type of a local declared unknown with a union initializer', () => {
  // The arms that widen to one type are one arm: the component was typed
  // `number | number | number | number`.
  test('a coordinate of a point of possibly infinite numbers', () => {
    const ce = new ComputeEngine();
    const E = 'real | signed_infinity | nan';
    const literal = ce.box([
      'Function',
      [
        'Block',
        ['Declare', 'q', "'unknown'", ['PointZ', 'u']],
        ['Tuple', ['PointX', 'u'], ['PointY', 'u'], 'q'],
      ],
      ['Typed', 'u', `'tuple<${E}, ${E}, ${E}>'`],
    ] as never);
    expect(literal.type.toString()).toBe(
      '(u: tuple<nan | real | signed_infinity, nan | real | signed_infinity, nan | real | signed_infinity>) -> tuple<nan | real | signed_infinity, nan | real | signed_infinity, number>'
    );
  });
});

describe('rows of a prepared Document: a scalar call keeps the result of the row', () => {
  // Tycho, document-symbol-resolution: `L = f(2)` was typed from the
  // argument, narrower than the lanes of the compiled `f`, and `g(2)`
  // declined ("the value of L, of another type than vector<integer^2>").
  test.each(['real', 'real | signed_infinity | nan'])('x: %s', (xType) => {
    const rows: Record<string, { params: string[]; body: Json }> = {
      f: { params: ['x'], body: ['List', 'x', ['Add', 'x', 1]] },
      L: { params: [], body: ['f', 2] },
      g: { params: ['x'], body: ['Add', ['At', 'L', 1], 'x'] },
    };
    const ce = new ComputeEngine();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const revision = imports.prepare(
      Object.keys(rows).map((id) => ({
        id,
        latex: id,
        ...(rows[id].params.length > 0 ? { formalTypes: { x: xType } } : {}),
      })),
      {
        split: (source) =>
          source in rows ? { head: source, body: '' } : undefined,
        recognize: (row) => ({
          role: rows[row.id].params.length === 0 ? 'value' : 'function',
          head: { name: row.id, params: rows[row.id].params },
          bodyJson: rows[row.id].body,
        }),
        normalize: (raw) => raw,
      }
    );
    ce.pushScope(revision.scope);
    try {
      const f = ce.box('f').type.type as { result: unknown };
      expect(ce.box('L').type.toString()).toBe(
        ce.type(f.result as never).toString()
      );
      const compiled = compile(ce.box(['g', 2] as never), {
        to: 'javascript',
        fallback: false,
      } as never) as unknown as { run: (v: object) => unknown };
      expect(compiled.run({})).toBe(4);
    } finally {
      ce.popScope();
      revision.dispose();
      imports.dispose();
      environment.dispose();
    }
  });
});

describe('the axis of a prepared field is one number in compiled code', () => {
  // The axis parameter of a field row is declared `broadcastable<real>`, so
  // that a list of coordinates maps. An input with no declared type that
  // this parameter types is read as a real (Tycho, D-310: the rows declined
  // with "the input c of type broadcastable<real>").
  test('a field row and a sum over it compile with no stated input', () => {
    const rows: Record<string, Json> = {
      a: ['Add', 'b', 'c'],
      b: 10,
      y: ['Sum', 'a', ['Limits', 'b', 1, 2]],
    };
    const ce = new ComputeEngine();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const revision = imports.prepare(
      Object.keys(rows).map((id) => ({ id, latex: id })),
      {
        split: (source) =>
          source in rows ? { head: source, body: '' } : undefined,
        recognize: (row) => ({
          role: 'value',
          head: { name: row.id, params: [] },
          bodyJson: rows[row.id],
        }),
        normalize: (raw) => raw,
        fieldAxes: new Set(['c']),
      }
    );
    ce.pushScope(revision.scope);
    try {
      const run = (name: string) =>
        (
          compile(ce.box(name), {
            to: 'javascript',
            fallback: false,
          } as never) as unknown as { run: (v: object) => unknown }
        ).run({ c: 1 });
      expect(run('a')).toBe(11);
      expect(run('y')).toBe(22);
    } finally {
      ce.popScope();
      revision.dispose();
      imports.dispose();
      environment.dispose();
    }
  });

  test('an input declared broadcastable<real> still declines', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'broadcastable<real>');
    expect(() =>
      compile(ce.box(['Add', 'c', 1]), {
        to: 'javascript',
        fallback: false,
      } as never)
    ).toThrow(/^Could not compile: /);
  });
});

describe('rows of a prepared Document: a result that says no shape', () => {
  // The row `h(u) = k(u)` with `u: broadcastable<unknown>` has the open form
  // as its result: the call of `k` may map. A call of `h` is typed from its
  // arguments (Tycho, D-310: `a = h(b) + 1` was not a number row).
  test('a row that passes its parameter to another row', () => {
    const rows: Record<string, { params: string[]; body: Json }> = {
      k: { params: ['v'], body: ['Multiply', 2, 'v'] },
      h: { params: ['u'], body: ['k', 'u'] },
    };
    const ce = new ComputeEngine();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports((input) => input('b', 'real'));
    const revision = imports.prepare(
      Object.keys(rows).map((id) => ({
        id,
        latex: id,
        formalTypes: { [rows[id].params[0]]: 'broadcastable<unknown>' },
      })),
      {
        split: (source) =>
          source in rows ? { head: source, body: '' } : undefined,
        recognize: (row) => ({
          role: 'function',
          head: { name: row.id, params: rows[row.id].params },
          bodyJson: rows[row.id].body,
        }),
        normalize: (raw) => raw,
      }
    );
    ce.pushScope(revision.scope);
    try {
      const typeOf = (json: Json) => ce.box(json as never).type.toString();
      expect(typeOf('h')).toBe(
        '(u: broadcastable<unknown>) -> list<list<any> | number | tuple> | number | tuple'
      );
      expect(typeOf(['h', 2])).toBe('number');
      expect(typeOf(['h', 'b'])).toBe('number');
      expect(typeOf(['Add', ['h', 'b'], 1])).toBe('number');
      expect(typeOf(['h', ['List', 1, 2]])).toBe('list<number>');
    } finally {
      ce.popScope();
      revision.dispose();
      imports.dispose();
      environment.dispose();
    }
  });
});

describe('rows of a prepared Document: a result that is a point or a list of points', () => {
  // `G_1(P) = G(P) / |G(P)|` with `P: broadcastable<unknown>`: its body
  // calls `G`, which may map, so the result of the row is a union of a point
  // and lists of points. A call with one point is a point (Tycho,
  // neyret/dnz1jlbvnn: the call kept the union, which has no layout in
  // compiled code).
  test('the call with a point is typed and compiled as a point', () => {
    const E = 'real | signed_infinity | nan';
    const BU = 'broadcastable<unknown>';
    const PL = (a: Json, b: Json): Json => ['PointList', a, b];
    const d = (x: Json): Json => ['d', x];
    type Row = { params: string[]; body: Json; formal?: string };
    const rows: Record<string, Row> = {
      n: { params: [], body: 4 },
      e: { params: [], body: 0.01 },
      P0: { params: [], body: PL(-3.43, 5.75) },
      d: {
        params: ['P'],
        body: [
          'Subtract',
          [
            'Power',
            [
              'Add',
              ['Power', ['Abs', ['PointX', 'P']], 'n'],
              ['Power', ['Abs', ['PointY', 'P']], 'n'],
            ],
            ['Divide', 1, 'n'],
          ],
          1,
        ],
        formal: `broadcastable<tuple<${E}, ${E}>>`,
      },
      G: {
        params: ['P'],
        body: [
          'Divide',
          PL(
            [
              'Subtract',
              d(['Add', 'P', PL('e', 0)]),
              d(['Subtract', 'P', PL('e', 0)]),
            ],
            [
              'Subtract',
              d(['Add', 'P', PL(0, 'e')]),
              d(['Subtract', 'P', PL(0, 'e')]),
            ]
          ),
          ['Multiply', 2, 'e'],
        ],
        formal: BU,
      },
      G1: {
        params: ['P'],
        body: ['Divide', ['G', 'P'], ['Abs', ['G', 'P']]],
        formal: BU,
      },
    };
    const ce = new ComputeEngine();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const revision = imports.prepare(
      Object.keys(rows).map((id) => ({
        id,
        latex: id,
        ...(rows[id].formal !== undefined
          ? { formalTypes: { P: rows[id].formal } }
          : {}),
      })),
      {
        split: (source) =>
          source in rows ? { head: source, body: '' } : undefined,
        recognize: (row) => ({
          role: rows[row.id].params.length === 0 ? 'value' : 'function',
          head: { name: row.id, params: rows[row.id].params },
          bodyJson: rows[row.id].body,
        }),
        normalize: (raw) => raw,
      }
    );
    ce.pushScope(revision.scope);
    try {
      expect(revision.rowErrors.size).toBe(0);
      const call = ce.box(['G1', 'P0'] as never);
      expect(call.type.toString()).toBe('tuple<number, number>');
      const compiled = compile(call, {
        to: 'javascript',
        fallback: false,
      } as never) as unknown as { run: (v: object) => number[] };
      const [x, y] = compiled.run({});
      expect(x).toBeCloseTo(-0.20764005532, 9);
      expect(y).toBeCloseTo(0.97820529922, 9);
    } finally {
      ce.popScope();
      revision.dispose();
      imports.dispose();
      environment.dispose();
    }
  });
});

describe('rows of a prepared Document: a list result with elements that are not settled', () => {
  // `D(u, v) = Join(C(u, v), C(u, v))` with `u, v: broadcastable<unknown>`:
  // in its body the calls of `C` may map, so the result of the row is a
  // list whose elements are points or lists. A call with two numbers is a
  // list of points, and a point function maps over it (Tycho,
  // parametric-sampling-names: `W(D(u, v), 2)` was a `list<any>`).
  test('the call with numbers is a list of points', () => {
    const E = 'real | signed_infinity | nan';
    const BU = 'broadcastable<unknown>';
    type Row = {
      params: string[];
      body: Json;
      formalTypes: Record<string, string>;
    };
    const rows: Record<string, Row> = {
      C: {
        params: ['u', 'v'],
        body: ['List', ['Tuple', 'u', 'v', 0], ['Tuple', 1, 'u', 'v']],
        formalTypes: { u: BU, v: BU },
      },
      D: {
        params: ['u', 'v'],
        body: ['Join', ['C', 'u', 'v'], ['C', 'u', 'v']],
        formalTypes: { u: BU, v: BU },
      },
      W: {
        params: ['p', 's'],
        body: [
          'Tuple',
          ['Multiply', 's', ['PointX', 'p']],
          ['PointY', 'p'],
          ['PointZ', 'p'],
        ],
        formalTypes: { p: `broadcastable<tuple<${E}, ${E}, ${E}>>`, s: BU },
      },
    };
    const ce = new ComputeEngine();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports((input) => {
      input('u', 'real');
      input('v', 'real');
    });
    const revision = imports.prepare(
      Object.keys(rows).map((id) => ({
        id,
        latex: id,
        formalTypes: rows[id].formalTypes,
      })),
      {
        split: (source) =>
          source in rows ? { head: source, body: '' } : undefined,
        recognize: (row) => ({
          role: 'function',
          head: { name: row.id, params: rows[row.id].params },
          bodyJson: rows[row.id].body,
        }),
        normalize: (raw) => raw,
      }
    );
    ce.pushScope(revision.scope);
    try {
      expect(revision.rowErrors.size).toBe(0);
      const typeOf = (json: Json) => ce.box(json as never).type.toString();
      expect(typeOf('D')).toBe(
        '(u: broadcastable<unknown>, v: broadcastable<unknown>) -> list<list<any> | tuple<integer, unknown, unknown> | tuple<unknown, unknown, integer>>'
      );
      expect(typeOf(['D', 'u', 'v'])).toBe(
        'list<(tuple<integer, real, real> | tuple<real, real, integer>)^4>'
      );
      expect(typeOf(['D', 1, 2])).toBe(
        'list<tuple<integer, integer, integer>^4>'
      );
      const mapped = ce.box(['W', ['D', 'u', 'v'], 2] as never);
      expect(mapped.isValid).toBe(true);
      // A point is not a collection, so the type keeps the length of the
      // list (`docs/plans/2026-11-29-tuple-as-value.md`).
      expect(mapped.type.toString()).toBe(
        'list<tuple<number, nan | real | signed_infinity, nan | real | signed_infinity>^4>'
      );
      expect(ce.box(['W', ['D', 1, 2], 2] as never).evaluate().json).toEqual([
        'List',
        ['Tuple', 2, 2, 0],
        ['Tuple', 2, 1, 2],
        ['Tuple', 2, 2, 0],
        ['Tuple', 2, 1, 2],
      ]);
    } finally {
      ce.popScope();
      revision.dispose();
      imports.dispose();
      environment.dispose();
    }
  });
});
