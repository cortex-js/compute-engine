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
import {
  ComputeEngine,
  createDocumentEnvironment,
  type DocumentSyntax,
} from '../../../../src/compute-engine';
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

describe('CE-3032: an inferred integer result beside an annotated parameter', () => {
  // The annotation makes the signature of the function a derived one; its
  // result is still the type that the engine inferred from the body.
  const tycho = 'broadcastable<nan | real | signed_infinity>';
  const absent: Json = ['If', ['Less', 'u', 1], 1];
  const assign = (body: Json, type: string): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.assign('S', ce.box(['Function', body, ['Typed', 'u', `'${type}'`]]));
    return ce;
  };

  test.each(['real', 'broadcastable<real>'])(
    'an `If` with no else, at a parameter `%s`',
    (type) => {
      const ce = assign(['Multiply', 2, absent], type);
      expect(ce.box('S').type.toString()).toBe(`(u: ${type}) -> integer`);
      expect(compare(ce, 'S', 'real', 0.5)).toEqual({
        compiled: 2,
        expected: 2,
      });
      expect(compare(ce, 'S', 'real', 2)).toEqual({
        compiled: 'NaN',
        expected: 'NaN',
      });
    }
  );

  test('a list joined with a comprehension of an `If` with no else', () => {
    const ce = assign(
      [
        'ListJoin',
        ['List', 1],
        ['Comprehension', absent, ['Element', 'k', ['Range', 1, 3]]],
      ],
      tycho
    );
    expect(compare(ce, 'S', 'real', 0.5)).toEqual({
      compiled: [1, 1, 1, 1],
      expected: [1, 1, 1, 1],
    });
    expect(compare(ce, 'S', 'real', 2)).toEqual({
      compiled: [1, 'NaN', 'NaN', 'NaN'],
      expected: [1, 'NaN', 'NaN', 'NaN'],
    });
  });

  test('a `Max` of a comprehension of a `Which`', () => {
    const ce = assign(
      [
        'Max',
        [
          'Comprehension',
          ['Which', ['Equal', 'k', 3], ['Add', 'k', 1], 'True', 0],
          ['Element', 'k', ['Range', 1, ['Add', 'u', -1]]],
        ],
      ],
      tycho
    );
    for (const [u, v] of [
      [5, 4],
      [2, 0],
    ])
      expect(compare(ce, 'S', 'integer', u)).toEqual({
        compiled: v,
        expected: v,
      });
  });

  test('a stated integer result still refuses a real body', () => {
    const stated = assign(
      ['Block', ['Typed', ['Multiply', 2, absent], "'integer'"]],
      'real'
    );
    expect(() => compare(stated, 'S', 'real', 0.5)).toThrow(
      /a body of `S` that is not `integer`/
    );
    // The same result, declared on the name.
    const declared = new ComputeEngine();
    declared.declare('S', '(real) -> integer');
    declared.assign(
      'S',
      declared.box(['Function', ['Multiply', 2, absent], 'u'])
    );
    expect(() => compare(declared, 'S', 'real', 0.5)).toThrow(
      /a body of `S` that is not `integer`/
    );
  });
});

describe('CE-3032: an inferred integer result of a function row of a Document', () => {
  // A Document holds a function row as a value whose type is closed, so the
  // row is neither an inferred signature nor a derived one.
  type Row = {
    params: string[];
    body: Json;
    formalTypes?: Record<string, string>;
    resultType?: string;
  };
  const run = (row: Row, type: string, arg: number) => {
    const ce = new ComputeEngine();
    const environment = createDocumentEnvironment(ce, () => {});
    const imports = environment.createImports(() => {});
    const { params, body, ...types } = row;
    const syntax: DocumentSyntax = {
      split: (source) =>
        source === 'S' ? { head: source, body: '' } : undefined,
      recognize: () => ({
        role: 'function',
        head: { name: 'S', params },
        bodyJson: body as never,
      }),
      normalize: (raw) => raw,
    };
    const revision = imports.prepare(
      [{ id: 'S', latex: 'S', ...types }],
      syntax
    );
    ce.pushScope(revision.scope);
    try {
      expect(revision.rowErrors.size).toBe(0);
      return {
        type: ce.box('S').type.toString(),
        ...compare(ce, 'S', type, arg),
      };
    } finally {
      ce.popScope();
      revision.dispose();
      imports.dispose();
      environment.dispose();
    }
  };
  const absent: Json = ['If', ['Less', 'u', 1], 1];
  const joined: Json = [
    'ListJoin',
    ['Comprehension', 1, ['Element', 'k', ['Range', 1, 2]]],
    ['Comprehension', absent, ['Element', 'k', ['Range', 1, 2]]],
  ];

  test('a list joined with a comprehension, at an untyped parameter', () => {
    const row = { params: ['u'], body: joined };
    expect(run(row, 'real', 0.5)).toEqual({
      type: '(u: unknown) -> list<integer>',
      compiled: [1, 1, 1, 1],
      expected: [1, 1, 1, 1],
    });
    expect(run(row, 'real', 2)).toEqual({
      type: '(u: unknown) -> list<integer>',
      compiled: [1, 1, 'NaN', 'NaN'],
      expected: [1, 1, 'NaN', 'NaN'],
    });
  });

  test('a `Max` of a comprehension, at a typed parameter', () => {
    const type = 'broadcastable<nan | real | signed_infinity>';
    const row = {
      params: ['u'],
      formalTypes: { u: type },
      body: [
        'Max',
        [
          'Comprehension',
          ['Which', ['Equal', 'k', 3], ['Add', 'k', 1], 'True', 0],
          ['Element', 'k', ['Range', 1, ['Add', 'u', -1]]],
        ],
      ] as Json,
    };
    for (const [u, v] of [
      [5, 4],
      [2, 0],
    ])
      expect(run(row, 'integer', u)).toEqual({
        type: `(u: ${type}) -> integer | nan`,
        compiled: v,
        expected: v,
      });
  });

  test('a row that states an integer result still refuses a real body', () => {
    const row = {
      params: ['u'],
      body: ['Multiply', 2, absent] as Json,
      formalTypes: { u: 'real' },
      resultType: 'integer',
    };
    expect(() => run(row, 'real', 0.5)).toThrow(
      /a body of `S` that is not `integer`/
    );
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
  const step: Json = [
    'Add',
    'P',
    ['Multiply', ['PointList', 1, ['Multiply', 0.3, 'n']], ['s', 'P']],
  ];
  ce.assign('m', ce.box(['Function', step, 'P']));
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

  test('the same function declared with the result the engine infers', () => {
    // Tycho declares `m` again with its printed type. The element type of
    // that result keeps the shaped arms beside `any`, so it states no shape
    // and the body settles a list of points.
    ce.declare(
      'mt',
      '(P: collection<any> | tuple) -> list<any | list<any | list<any> | tuple> | tuple>'
    );
    ce.assign('mt', ce.box(['Function', step, 'P']));
    ce.assign(
      'pmt',
      ce.box([
        'Function',
        ['mt', ['PointList', -6, ['Multiply', 'y', 'n']]],
        'y',
      ])
    );
    const { compiled, expected } = compare(ce, 'pmt', 'real', 2);
    expect(compiled).toEqual(expected);
    expect(compiled).toEqual(compare(ce, 'pm', 'real', 2).compiled);
  });
});

describe('CE-3032: a recursive function with an annotated parameter', () => {
  // The recursive call needs the inferred `boolean`: `v` binds a point whole,
  // and a body that decides its own result has no type at that call yet.
  test('keeps its inferred result at a call that binds a point', () => {
    const ce = new ComputeEngine();
    const isFar: Json = ['Less', 'n', ['Norm', ['Multiply', 2, 'v']]];
    ce.assign(
      'S',
      ce.box([
        'Function',
        [
          'If',
          ['LessEqual', 'n', 0],
          'False',
          ['If', isFar, 'True', ['S', 'v', ['Subtract', 'n', 1]]],
        ],
        'v',
        ['Typed', 'n', "'integer'"],
      ])
    );
    const r = compile(ce.box(['S', ['Tuple', 'x', 1], 'n']), {
      to: 'javascript',
      mode: 'strict',
      inputs: { x: 'real', n: 'integer' },
      fallback: false,
    } as never) as { run: (v: Record<string, unknown>) => unknown };
    expect(r.run({ x: 0.5, n: 3 })).toBe(true);
    expect(r.run({ x: 0.5, n: 0 })).toBe(false);
    expect(ce.box(['S', ['Tuple', 0.5, 1], 3]).evaluate().symbol).toBe('True');
    expect(ce.box(['S', ['Tuple', 0.5, 1], 0]).evaluate().symbol).toBe('False');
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
