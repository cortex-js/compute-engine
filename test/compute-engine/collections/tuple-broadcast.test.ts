import { ComputeEngine, compile } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { deriveApplicationType } from '../../../src/compute-engine/boxed-expression/derive-application-type';
import { describeType } from '../../../src/compute-engine/boxed-expression/operand-descriptor';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import { isSubtype } from '../../../src/common/type/subtype';

/**
 * Component-wise broadcast of a `broadcastable` operator over a TUPLE
 * operand: `Sin((1, 2))` evaluates to `(sin 1, sin 2)`, the same rule the
 * arithmetic operators already apply to `(1, 2) · 3` and the one the compiled
 * kernels apply. Before this behavior the interpreter left such an
 * application inert while the compiled lane broadcast it, so the two lanes
 * disagreed.
 *
 * A tuple stays ATOMIC for the heads that give it a meaning of their own: the
 * `'tuples'`-exempt arithmetic heads (component-wise in their own handlers),
 * `Abs`/`Hypot` (the point's norm), and the relational heads (a point is
 * compared as one value).
 *
 * Beside a list, a tuple is repeated whole in each cell, and each cell then
 * maps over the components of the tuple: `Power((1, 2), [3, 4])` is
 * `[(1, 8), (1, 16)]`.
 */

const ce = new ComputeEngine();

/** The type of the call of `op` on operands of the types `types`, derived
 * from the types alone (`deriveApplicationType`). */
function derived(op: string, types: string[]): string {
  const t = deriveApplicationType(
    ce,
    op,
    types.map((x) => describeType(parseType(x)))
  );
  return t === undefined ? 'undefined' : typeToString(t);
}

/** True when the type of the value of `e` is below the static type of `e`. */
function valueFits(e: Expression): boolean {
  return isSubtype(e.evaluate().type.type, e.type.type);
}

/** Run the expression through the JavaScript compile target, or report why
 * the target declined. Constant folding is off so the compiled LOWERING is
 * exercised rather than an interpreter-computed literal. */
function compiled(json: any): unknown | string {
  try {
    const r = (ce as any)._compile(ce.box(json), {
      fallback: false,
      constantFold: false,
    });
    if (!r?.run) return 'NO-RUN';
    return r.run({});
  } catch (e) {
    return 'DECLINE';
  }
}

describe('tuple broadcast — unary component-wise heads', () => {
  test('Sqrt over a tuple maps each component', () => {
    expect(
      ce
        .box(['Sqrt', ['Tuple', 4, 9]])
        .evaluate()
        .toString()
    ).toBe('(2, 3)');
  });

  test('Sin over a tuple maps each component', () => {
    expect(
      ce
        .box(['Sin', ['Tuple', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('(sin(1), sin(2))');
  });

  test('the result is a TUPLE, not a list', () => {
    const v = ce.box(['Sqrt', ['Tuple', 4, 9]]).evaluate();
    expect(v.operator).toBe('Tuple');
    expect(v.type.matches('tuple<integer, integer>')).toBe(true);
  });

  test('the DECLARED type is a tuple of the per-component type', () => {
    expect(ce.box(['Sin', ['Tuple', 1, 2]]).type.toString()).toBe(
      'tuple<number, number>'
    );
  });

  test('an operand that only BECOMES a tuple at evaluation broadcasts too', () => {
    expect(
      ce
        .box(['Sin', ['Multiply', ['Tuple', 1, 2], 3]])
        .evaluate()
        .toString()
    ).toBe('(sin(3), sin(6))');
  });

  test('a nested tuple broadcasts one rank at a time', () => {
    expect(
      ce
        .box(['Sin', ['Tuple', ['Tuple', 1, 2], 3]])
        .evaluate()
        .toString()
    ).toBe('((sin(1), sin(2)), sin(3))');
  });
});

describe('tuple broadcast — binary component-wise heads', () => {
  test('a scalar operand is lifted into every component', () => {
    expect(
      ce
        .box(['Power', ['Tuple', 1, 2], 2])
        .evaluate()
        .toString()
    ).toBe('(1, 4)');
  });

  test('two tuples zip component by component', () => {
    expect(
      ce
        .box(['Power', ['Tuple', 1, 2], ['Tuple', 3, 4]])
        .evaluate()
        .toString()
    ).toBe('(1, 16)');
  });

  test('two tuples of different lengths are an error, not a truncation', () => {
    const v = ce.box(['Power', ['Tuple', 1, 2], ['Tuple', 1, 2, 3]]).evaluate();
    expect(v.operator).toBe('Error');
    expect(v.toString()).toContain('incompatible-dimensions');
  });
});

describe('tuple broadcast — heads that keep a tuple atomic', () => {
  test('Abs answers the point NORM', () => {
    expect(
      ce
        .box(['Abs', ['Tuple', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('sqrt(5)');
  });

  test('Hypot takes a point through its norm', () => {
    expect(
      ce
        .box(['Hypot', ['Tuple', 1, 2], 2])
        .evaluate()
        .toString()
    ).toBe('3');
  });

  test('the arithmetic heads keep their own component-wise handlers', () => {
    expect(
      ce
        .box(['Multiply', ['Tuple', 1, 2], 3])
        .evaluate()
        .toString()
    ).toBe('(3, 6)');
    expect(
      ce
        .box(['Add', ['Tuple', 1, 2], ['Tuple', 10, 20]])
        .evaluate()
        .toString()
    ).toBe('(11, 22)');
    expect(
      ce
        .box(['Negate', ['Tuple', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('(-1, -2)');
  });

  test('an ordering comparison stays inert', () => {
    expect(ce.box(['Less', ['Tuple', 1, 2], 3]).evaluate().operator).toBe(
      'Less'
    );
  });

  test('Equal compares two points as ONE value', () => {
    expect(
      ce
        .box(['Equal', ['Tuple', 1, 2], ['Tuple', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('"True"');
  });

  test('a non-broadcastable head is unaffected', () => {
    // `Length` and `First` read the tuple whole; `Reverse` refuses it.
    expect(
      ce
        .box(['Length', ['Tuple', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('2');
    expect(
      ce
        .box(['First', ['Tuple', 1, 2]])
        .evaluate()
        .toString()
    ).toBe('1');
    expect(
      ce
        .box(['Reverse', ['Tuple', 1, 2]])
        .evaluate()
        .toString()
    ).toBe(
      // A tuple is not a collection (`docs/plans/2026-11-29-tuple-as-value.md`,
      // item 7).
      'Reverse(Error(ErrorCode("incompatible-type", "indexed_collection", "tuple<integer, integer>"), (1, 2)))'
    );
  });
});

describe('tuple broadcast — a tuple beside a list is repeated in each cell', () => {
  // A tuple never pairs its components with the elements of a list: each
  // cell is the operator applied to the whole tuple and one element, and the
  // operator then maps over the components of the tuple, as it does beside
  // scalars. The length of the tuple is never compared with the length of
  // the list.
  test.each([
    ['Power', ['Tuple', 1, 2], ['List', 3, 4], '[(1, 8),(1, 16)]'],
    ['Power', ['Tuple', 1, 2], ['List', 3, 4, 5], '[(1, 8),(1, 16),(1, 32)]'],
    ['Power', ['List', 3, 4, 5], ['Tuple', 1, 2], '[(3, 9),(4, 16),(5, 25)]'],
    ['Power', ['Tuple', 1, 2, 3], ['List', 4, 5], '[(1, 16, 81),(1, 32, 243)]'],
    [
      'Arctan2',
      ['List', 3, 4, 5],
      ['Tuple', 1, 2],
      '[(arctan(3), arctan(3/2)),(arctan(4), arctan(2)),(arctan(5), arctan(5/2))]',
    ],
    ['Mod', ['Tuple', 5, 7], ['List', 2, 3], '[(1, 1),(2, 1)]'],
    ['Mod', ['Tuple', 1, 2], ['List', 3, 4, 5], '[(1, 2),(1, 2),(1, 2)]'],
    ['Root', ['Tuple', 4, 9], ['List', 2, 3], '[(2, 3),(2^(2/3), 3^(2/3))]'],
    [
      'ElementMax',
      ['Tuple', 1, 2],
      ['List', 3, 4, 5],
      '[(3, 3),(4, 4),(5, 5)]',
    ],
    [
      'ElementMin',
      ['Tuple', 1, 2],
      ['List', 3, 4, 5],
      '[(1, 2),(1, 2),(1, 2)]',
    ],
    [
      'And',
      ['Tuple', 'True', 'False'],
      ['List', 'True', 'False'],
      '[("True", "False"),("False", "False")]',
    ],
  ] as const)('%s(%j, %j)', (head, a, b, expected) => {
    const expr = ce.box([head, a, b] as any);
    expect(expr.evaluate().toString()).toBe(expected);
  });

  test('a comparison keeps the tuple whole in each cell', () => {
    // `Less((1, 2), 3)` compares the point as one value and stays inert, so
    // each cell does.
    const expr = ce.box(['Less', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
    expect(expr.evaluate().toString()).toBe(
      '[(1, 2) < 3,(1, 2) < 4,(1, 2) < 5]'
    );
  });

  test('N() gives the same cells', () => {
    const expr = ce.box(['Power', ['Tuple', 1, 2], ['List', 0.5, 2]]);
    expect(expr.N().toString()).toBe('[(1, 1.4142135623730950488),(1, 4)]');
  });

  test('with evaluateAsync()', async () => {
    const expr = ce.box(['Power', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
    expect((await expr.evaluateAsync()).toString()).toBe(
      '[(1, 8),(1, 16),(1, 32)]'
    );
  });

  test('a symbol that holds the tuple', () => {
    const engine = new ComputeEngine();
    engine.assign('P', engine.box(['Tuple', 1, 2]));
    const expr = engine.box(['Power', 'P', ['List', 3, 4, 5]]);
    expect(expr.evaluate().toString()).toBe('[(1, 8),(1, 16),(1, 32)]');
    expect(expr.type.toString()).toBe('list<tuple<number, number>^3>');
  });

  test('an application that gives a tuple', () => {
    const engine = new ComputeEngine();
    engine.assign('Q', engine.box(['Tuple', 1, 2]));
    const expr = engine.box(['Power', ['Sin', 'Q'], ['List', 3, 4, 5]]);
    expect(expr.evaluate().toString()).toBe(
      '[(sin(1)^3, sin(2)^3),(sin(1)^4, sin(2)^4),(sin(1)^5, sin(2)^5)]'
    );
  });

  test('an operand that becomes a list only at evaluation', async () => {
    const engine = new ComputeEngine();
    engine.assign('g', engine.box(['Function', ['List', 3, 4, 5]]));
    const expr = engine.box(['Power', ['Tuple', 1, 2], ['g']]);
    expect(expr.evaluate().toString()).toBe('[(1, 8),(1, 16),(1, 32)]');
    expect((await expr.evaluateAsync()).toString()).toBe(
      '[(1, 8),(1, 16),(1, 32)]'
    );
  });

  test('the lazy map over a Range repeats the tuple as the eager map does', async () => {
    const eager = ce.box(['Power', ['Tuple', 1, 2], ['Range', 1, 3]]);
    expect(eager.evaluate().toString()).toBe('[(1, 2),(1, 4),(1, 8)]');
    expect((await eager.evaluateAsync()).toString()).toBe(
      '[(1, 2),(1, 4),(1, 8)]'
    );
    const lazy = ce
      .box(['Power', ['Tuple', 1, 2], ['Range', 1, 1000000]])
      .evaluate();
    expect(lazy.isLazyCollection).toBe(true);
    expect(lazy.count).toBe(1000000);
    expect(lazy.at(1)!.toString()).toBe('(1, 2)');
    expect(lazy.at(3)!.toString()).toBe('(1, 8)');
  });

  test('a Range of symbolic length gives the lazy map', () => {
    const engine = new ComputeEngine();
    const expr = engine.box(['Power', ['Tuple', 1, 2], ['Range', 1, 'n']]);
    expect(expr.evaluate().toString()).toBe(
      'Map((_) => (1, 2)^_, Range(1, n))'
    );
    engine.assign('n', 2);
    expect(expr.evaluate().toString()).toBe('[(1, 2),(1, 4)]');
  });

  test('an unbounded list', () => {
    const v = ce
      .box(['Power', ['Tuple', 1, 2], ['Cycle', ['List', 1, 2]]])
      .evaluate();
    expect(v.count).toBe(Infinity);
    expect([1, 2, 3].map((k) => v.at(k)!.toString())).toEqual([
      '(1, 2)',
      '(1, 4)',
      '(1, 2)',
    ]);
  });

  test('an empty list', () => {
    const expr = ce.box(['Power', ['Tuple', 1, 2], ['List']]);
    expect(expr.evaluate().toString()).toBe('[]');
  });

  test('the element at a position and the count, without evaluation', () => {
    const expr = ce.box(['Power', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
    expect(expr.count).toBe(3);
    expect(expr.at(2)!.toString()).toBe('(1, 16)');
  });

  test('two lists of different lengths are still an error', () => {
    const expr = ce.box([
      'ElementMax',
      ['Tuple', 1, 2],
      ['List', 3, 4, 5],
      ['List', 1, 2],
    ]);
    expect(expr.evaluate().toString()).toBe(
      'Error("incompatible-dimensions", "3 vs 2")'
    );
  });

  test.each(['tuple<real, real>', 'tuple'])(
    'a symbol declared %s with no value is repeated in each cell',
    (type) => {
      const engine = new ComputeEngine();
      engine.declare('V', type);
      const expr = engine.box(['Power', 'V', ['List', 3, 4, 5]]);
      expect(expr.evaluate().toString()).toBe('[V^3,V^4,V^5]');
    }
  );

  test('a tuple type that an assignment can replace', () => {
    // The call infers the type of `x`, and that type does not limit the
    // value that the assignment gives.
    const inferred = new ComputeEngine();
    inferred.declare('h', '(tuple<real, real>) -> real');
    inferred.box(['h', 'x']);
    const power = () => inferred.box(['Power', 'x', ['List', 3, 4, 5]]);
    expect(power().evaluate().toString()).toBe('[x^3,x^4,x^5]');
    inferred.assign('x', inferred.box(['List', 1, 2, 3]));
    expect(power().evaluate().toString()).toBe('[1,16,243]');

    // `forget()` keeps the type of the old value as an inferred type.
    const forgotten = new ComputeEngine();
    forgotten.assign('P', forgotten.box(['Tuple', 1, 2]));
    forgotten.forget('P');
    const sine = forgotten.box(['Power', ['Sin', 'P'], ['List', 3, 4, 5]]);
    expect(sine.evaluate().toString()).toBe('[sin(P)^3,sin(P)^4,sin(P)^5]');
    forgotten.assign('P', 2);
    expect(
      forgotten
        .box(['Power', 'P', ['List', 3, 4, 5]])
        .evaluate()
        .toString()
    ).toBe('[8,16,32]');
  });

  test('a list with no value holds the application', () => {
    const engine = new ComputeEngine();
    engine.declare('s', 'list<real>');
    engine.assign('g', engine.box(['Function', ['List', 3, 4, 5]]));
    expect(
      engine
        .box(['Less', ['Tuple', 1, 2], ['g'], 's'])
        .evaluate()
        .toString()
    ).toBe('(1, 2) < [3,4,5] < s');
    expect(
      engine
        .box(['ElementMax', ['Tuple', 1, 2], ['List', 3, 4, 5], 's'])
        .evaluate()
        .toString()
    ).toBe('ElementMax((1, 2), [3,4,5], s)');
    expect(
      engine.box(['Power', ['Tuple', 1, 2], 's']).evaluate().operator
    ).not.toBe('Error');
  });

  test('a user function with broadcastable<number> parameters', async () => {
    const engine = new ComputeEngine();
    engine.assign(
      'f',
      engine.box([
        'Function',
        ['Power', 'a', 'b'],
        ['Typed', 'a', "'broadcastable<number>'"],
        ['Typed', 'b', "'broadcastable<number>'"],
      ])
    );
    const expr = engine.box(['f', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
    expect(expr.evaluate().toString()).toBe('[(1, 8),(1, 16),(1, 32)]');
    expect((await expr.evaluateAsync()).toString()).toBe(
      '[(1, 8),(1, 16),(1, 32)]'
    );
    expect(expr.type.toString()).toBe('list<tuple<number, number>^3>');
    expect(valueFits(expr)).toBe(true);
    const lazy = engine
      .box(['f', ['Tuple', 1, 2], ['Range', 1, 200]])
      .evaluate();
    expect(lazy.count).toBe(200);
    expect(lazy.at(2)!.toString()).toBe('(1, 4)');
  });

  test('an operator with a handler and broadcastable<number> parameters', () => {
    const engine = new ComputeEngine();
    engine.declare('h2', {
      signature:
        '(a: broadcastable<number>, b: broadcastable<number>, L: list<number>) -> number',
      evaluate: ([a, b], { engine }) =>
        engine.number((a.re ?? 0) + (b.re ?? 0)),
    });
    const expr = engine.box([
      'h2',
      ['Tuple', 1, 2],
      ['List', 3, 4, 5],
      ['List', 1],
    ]);
    expect(expr.evaluate().toString()).toBe('[(4, 5),(5, 6),(6, 7)]');
    expect(expr.type.toString()).toBe('list<tuple<number, number>^3>');
    expect(valueFits(expr)).toBe(true);
  });

  describe('the static type is the list of tuples that the value is', () => {
    test.each([
      [
        ['Power', ['Tuple', 1, 2], ['List', 3, 4]],
        'list<tuple<number, number>^2>',
      ],
      [
        ['Arctan2', ['List', 3, 4, 5], ['Tuple', 1, 2]],
        'list<tuple<number, number>^3>',
      ],
      [
        ['ElementMax', ['Tuple', 1, 2], ['List', 3, 4, 5]],
        'list<tuple<integer, integer>^3>',
      ],
      [
        ['And', ['Tuple', 'True', 'False'], ['List', 'True', 'False']],
        'list<tuple<boolean, boolean>^2>',
      ],
      [
        ['Power', ['Tuple', 1, 2], ['Range', 1, 3]],
        'list<tuple<number, number>>',
      ],
      [
        ['Power', ['Tuple', 1, 2], ['List', 3, 'Missing']],
        'list<(missing | tuple<number, number>)^2>',
      ],
    ] as const)('%j', (json, type) => {
      const expr = ce.box(json as any);
      expect(expr.type.toString()).toBe(type);
      expect(valueFits(expr)).toBe(true);
    });

    test('the derived route', () => {
      expect(
        derived('Power', ['tuple<integer, integer>', 'list<integer^2>'])
      ).toBe('list<tuple<number, number>^2>');
      expect(
        derived('Arctan2', ['list<integer^3>', 'tuple<integer, integer>'])
      ).toBe('list<tuple<number, number>^3>');
      expect(
        derived('Power', ['tuple<integer, integer>', 'list<integer>'])
      ).toBe('list<tuple<number, number>>');
    });
  });

  test('compiled code gives the same value or declines', () => {
    const engine = new ComputeEngine();
    engine.declare('p', 'tuple<real, real>');
    engine.declare('l', 'list<real>');
    for (const head of ['Power', 'Mod', 'Root', 'Arctan2', 'ElementMax']) {
      const expr = engine.box([head, 'p', 'l']);
      const value = expr
        .subs({
          p: engine.box(['Tuple', 5, 7]),
          l: engine.box(['List', 2, 3]),
        })
        .evaluate()
        .N();
      const expected = value.ops!.map((cell) => cell.ops!.map((x) => x.re));
      for (const to of ['javascript', 'glsl', 'interval-js'] as const) {
        let c: any;
        try {
          c = compile(expr, { to, fallback: false } as any);
        } catch {
          continue;
        }
        if (c.success === false || to === 'glsl') {
          expect(c.success).toBe(false);
          continue;
        }
        expect(c.run({ p: [5, 7], l: [2, 3] })).toEqual(expected);
      }
    }
  });

  describe('heads that read a point whole are unchanged', () => {
    test('a head that combines points repeats the point in each cell', () => {
      const v = ce.box(['Multiply', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
      expect(v.evaluate().toString()).toBe('[(3, 6),(4, 8),(5, 10)]');
    });

    test('a head that reads the norm of the point', () => {
      const v = ce.box(['Hypot', ['Tuple', 3, 4], ['List', 1, 2, 3]]);
      expect(v.evaluate().toString()).toBe('[sqrt(26),sqrt(29),sqrt(34)]');
    });

    test('a whole-collection comparison', () => {
      const v = ce.box(['Equal', ['Tuple', 1, 2], ['List', 1, 2]]);
      expect(v.evaluate().symbol).toBe('False');
    });

    test('an untyped parameter binds the tuple whole', async () => {
      const engine = new ComputeEngine();
      // `b: broadcastable<number>` maps over the list; the untyped `a` binds
      // the tuple whole (parameter-binding model, P1 and P3).
      engine.assign(
        'f',
        engine.box([
          'Function',
          ['Power', 'a', 'b'],
          'a',
          ['Typed', 'b', "'broadcastable<number>'"],
        ])
      );
      const expr = engine.box(['f', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
      expect(expr.evaluate().toString()).toBe('[(1, 8),(1, 16),(1, 32)]');
      expect((await expr.evaluateAsync()).toString()).toBe(
        '[(1, 8),(1, 16),(1, 32)]'
      );
    });

    test('a pairing constructor refuses a tuple', () => {
      // A tuple is a value, not a collection: `Zip` refuses it
      // (`docs/plans/2026-11-29-tuple-as-value.md`, item 7).
      const v = ce.box(['Zip', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
      expect(v.toString()).toBe(
        'Zip(Error(ErrorCode("incompatible-type", "indexed_collection", "tuple<integer, integer>"), (1, 2)), [3,4,5])'
      );
    });
  });

  describe('when every collection operand is a tuple, the tuples supply the cells', () => {
    test.each([
      [['Sin', ['Tuple', 1, 2]], '(sin(1), sin(2))'],
      [['Power', ['Tuple', 1, 2], ['Tuple', 3, 4]], '(1, 16)'],
      [
        ['Power', ['Tuple', 1, 2], ['Tuple', 3, 4, 5]],
        'Error("incompatible-dimensions", "2 vs 3")',
      ],
    ] as const)('%j', (json, expected) => {
      expect(
        ce
          .box(json as any)
          .evaluate()
          .toString()
      ).toBe(expected);
    });

    test('a user function with broadcastable<number> parameters', () => {
      const engine = new ComputeEngine();
      engine.assign(
        'f',
        engine.box([
          'Function',
          ['Power', 'a', 'b'],
          ['Typed', 'a', "'broadcastable<number>'"],
          ['Typed', 'b', "'broadcastable<number>'"],
        ])
      );
      expect(
        engine
          .box(['f', ['Tuple', 1, 2], ['Tuple', 3, 4]])
          .evaluate()
          .toString()
      ).toBe('(1, 16)');
      expect(
        engine
          .box(['f', ['Tuple', 1, 2], ['Tuple', 3, 4, 5]])
          .evaluate()
          .toString()
      ).toBe('Error("incompatible-dimensions", "2 vs 3")');
    });
  });

  test('a SET sibling is not a source of cells', () => {
    // A set is a collection but not an INDEXED one, so it has no component
    // order to pair with the tuple's components. The tuple broadcast declines
    // the whole application rather than letting the set fan the tuple out
    // over its members, and the operand mismatch is reported exactly as it is
    // for a scalar head applied to a set (`Power(5, {3, 4})`).
    const v = ce.box(['Power', ['Tuple', 1, 2], ['Set', 3, 4]]).evaluate();
    expect(v.operator).toBe('Error');
    expect(v.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "set<integer>"), Set(3, 4))'
    );
  });
});

describe('tuple broadcast — the declared type stays in step with the value', () => {
  test('a tuple with a LIST component types as `error`', () => {
    // The VALUE is an `incompatible-type` error (user decision 2026-09-25):
    // a tuple with a list coordinate is data, not a point, and a function
    // applied to each coordinate of it gave a tuple of lists
    // (`([sin(1),sin(2)], sin(3))`) that no consumer can use. The declared
    // type says so: `error`, not the wide bare `tuple` it was.
    const e = ce.box(['Sin', ['Tuple', ['List', 1, 2], 3]]);
    expect(e.type.toString()).toBe('error');
    const v = e.evaluate();
    expect(v.operator).toBe('Error');
    expect(v.op1.op1?.string).toBe('incompatible-type');
  });

  test('an EMPTY tuple neither broadcasts nor types as a tuple', () => {
    // There is no component to map, so the application stays inert. The
    // declared type must not promise a tuple the value never becomes.
    const e = ce.box(['Sin', ['Tuple']]);
    expect(e.type.toString()).toBe('number');
    expect(e.evaluate().operator).not.toBe('Tuple');
    expect(e.evaluate().toString()).toBe('sin(())');
  });

  // Each cell of these broadcasts fails, and the static type decides it:
  // the type is `error`, and the value is the error once, not a list of
  // errors.
  test.each([
    [
      ['Clamp', ['Tuple', 1, 2], ['Tuple', 1, 2, 3], ['List', 10, 20]],
      'Error("incompatible-dimensions", "2 vs 3")',
    ],
    [
      ['Mod', ['Tuple', 1, 2], ['List', 10, 20], ['Tuple', 1, 2, 3]],
      'Error("incompatible-dimensions", "2 vs 3")',
    ],
    [
      ['Power', ['Tuple', 1, 2], ['List', ['Tuple', 3, 4, 5]]],
      'Error("incompatible-dimensions", "2 vs 3")',
    ],
    [
      ['Power', ['Tuple', 1, ['List', 5, 6]], ['List', 10, 20]],
      'Error(ErrorCode("incompatible-type", "tuple<number, number>", "tuple<integer, vector<integer^2>>"), (1, [5,6]))',
    ],
  ])('a lifted tuple that fails in every cell: %j', (json, value) => {
    const e = ce.box(json as never);
    // `Mod` adds the `missing` arm of its absent answer.
    expect(e.type.toString()).toMatch(/^error( \| missing)?$/);
    const v = e.evaluate();
    expect(v.toString()).toBe(value);
    expect(v.type.matches(e.type)).toBe(true);
  });

  test('a list with one point of the length of the tuple keeps its cells', () => {
    const e = ce.box([
      'Power',
      ['Tuple', 1, 2],
      ['List', ['Tuple', 3, 4], ['Tuple', 3, 4, 5]],
    ]);
    const v = e.evaluate();
    expect(v.toString()).toBe(
      '[(1, 16),Error("incompatible-dimensions", "2 vs 3")]'
    );
    expect(v.type.matches(e.type)).toBe(true);
  });

  test('a list of points of another arity that may be empty is not an error', () => {
    // The length of `L` is not known: an empty `L` gives `[]`.
    const engine = new ComputeEngine();
    engine.declare('L', 'list<tuple<real, real, real>>');
    const e = engine.box(['Power', ['Tuple', 1, 2], 'L']);
    expect(e.type.toString()).not.toBe('error');
    engine.assign('L', engine.box(['List']));
    const v = e.evaluate();
    expect(v.toString()).toBe('[]');
    expect(v.type.matches(e.type)).toBe(true);
  });

  test('a rank-2 list of points with an absent cell is not a list of errors', () => {
    const e = ce.box([
      'Power',
      ['Tuple', 1, 2],
      ['List', ['List', ['Tuple', 3, 4, 5], 'Missing']],
    ]);
    expect(e.type.toString()).not.toBe('list<error>');
    const v = e.evaluate();
    expect(v.toString()).toBe(
      '[[Error("incompatible-dimensions", "2 vs 3"),"Missing"]]'
    );
    expect(v.type.matches(e.type)).toBe(true);
  });
});

describe('tuple broadcast — evaluate/compiled parity', () => {
  // Each cell: the compiled JavaScript kernel already broadcast over the
  // tuple; the interpreter now agrees instead of staying inert.
  const cases: [string, any, string][] = [
    ['Sin', ['Sin', ['Tuple', 1, 2]], '(sin(1), sin(2))'],
    ['Exp', ['Exp', ['Tuple', 0, 1]], '(1, e)'],
    ['Sqrt', ['Sqrt', ['Tuple', 4, 9]], '(2, 3)'],
    ['Floor', ['Floor', ['Tuple', 1.5, 2.7]], '(1, 2)'],
    ['Power', ['Power', ['Tuple', 1, 2], 2], '(1, 4)'],
    ['Mod', ['Mod', ['Tuple', 1, 2], 2], '(1, 0)'],
  ];

  test.each(cases)('%s agrees with the compiled kernel', (_name, json) => {
    const interpreted = ce.box(json).evaluate();
    expect(interpreted.operator).toBe('Tuple');
    const c = compiled(json);
    expect(Array.isArray(c)).toBe(true);
    const asNumbers = interpreted.ops!.map((x) => x.N().re);
    expect(asNumbers).toEqual(
      (c as number[]).map((x) => expect.closeTo(x, 10) as unknown as number)
    );
  });

  test.each(cases)('%s evaluates to the expected components', (_n, json, s) => {
    expect(ce.box(json).evaluate().toString()).toBe(s);
  });
});

describe('tuple broadcast — every entry route', () => {
  test('the box route broadcasts', () => {
    expect(
      ce
        .box(['Sqrt', ['Tuple', 4, 9]])
        .evaluate()
        .toString()
    ).toBe('(2, 3)');
  });

  test('the parse route broadcasts', () => {
    expect(ce.parse('\\sqrt{(4, 9)}').evaluate().toString()).toBe('(2, 3)');
  });

  test('the function route broadcasts', () => {
    expect(
      ce
        .function('Sqrt', [ce.function('Tuple', [ce.box(4), ce.box(9)])])
        .evaluate()
        .toString()
    ).toBe('(2, 3)');
  });

  test('the async route broadcasts like the sync one', async () => {
    const v = await ce.box(['Sqrt', ['Tuple', 4, 9]]).evaluateAsync();
    expect(v.toString()).toBe('(2, 3)');
  });
});

describe('tuple broadcast — a lifted tuple beside a nested list of points', () => {
  // Only a list whose own elements are points of another arity makes the
  // call fail; deeper, each cell is a list and maps once more, so the value
  // is a list of errors, typed `list<error>`, not `error`. (The type of the
  // value itself is `list<unknown>`: the element type of a `List` skips its
  // `Error` elements.)
  test('Power((1, 2), [[(3, 4, 5)]]) is a list of errors', () => {
    const e = ce.box([
      'Power',
      ['Tuple', 1, 2],
      ['List', ['List', ['Tuple', 3, 4, 5]]],
    ]);
    expect(e.type.toString()).toBe('list<error>');
    const v = e.evaluate();
    expect(v.toString()).toBe('[Error("incompatible-dimensions", "2 vs 3")]');
  });

  test('a list of rank 1 of such points is still the error', () => {
    const e = ce.box(['Power', ['Tuple', 1, 2], ['List', ['Tuple', 3, 4, 5]]]);
    expect(e.type.toString()).toBe('error');
    expect(e.evaluate().operator).toBe('Error');
  });
});

describe('tuple broadcast — a function literal applied directly', () => {
  // Section 2b of the parameter-binding model: a tuple at a parameter
  // declared `broadcastable<T>`, with a `T` that cannot hold a tuple, maps
  // over its components on every route. The direct and the `Apply` routes
  // give what the named route gives.
  const lit = [
    'Function',
    ['Multiply', 2, 'u'],
    ['Typed', 'u', "'broadcastable<real>'"],
  ];
  const cases: [string, any, string, string][] = [
    ['a tuple', ['Tuple', 1, 2], 'tuple<real, real>', '(2, 4)'],
    [
      'a list of tuples',
      ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]],
      'list<tuple<real, real>^2>',
      '[(2, 4),(6, 8)]',
    ],
  ];
  for (const [label, arg, type, value] of cases)
    for (const route of ['direct', 'Apply'] as const)
      test(`${route}: ${label}`, () => {
        const engine = new ComputeEngine();
        const e = engine.box(
          (route === 'direct' ? [lit, arg] : ['Apply', lit, arg]) as any
        );
        expect(e.type.toString()).toBe(type);
        expect(e.evaluate().toString()).toBe(value);
        expect(isSubtype(e.evaluate().type.type, e.type.type)).toBe(true);
        // The named route.
        engine.assign('g', engine.box(lit as any));
        const named = engine.box(['g', arg] as any);
        expect(named.type.toString()).toBe(type);
        expect(named.evaluate().toString()).toBe(value);
      });

  test('Apply of a named function to a tuple', () => {
    const engine = new ComputeEngine();
    engine.assign('g', engine.box(lit as any));
    const e = engine.box(['Apply', 'g', ['Tuple', 1, 2]]);
    expect(e.evaluate().toString()).toBe('(2, 4)');
    expect(isSubtype(e.evaluate().type.type, e.type.type)).toBe(true);
  });

  test('the asynchronous route', async () => {
    const engine = new ComputeEngine();
    const v = await engine
      .box(['Apply', lit, ['Tuple', 1, 2]] as any)
      .evaluateAsync();
    expect(v.toString()).toBe('(2, 4)');
  });
});
