import { ComputeEngine, compile } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import { deriveApplicationType } from '../../../src/compute-engine/boxed-expression/derive-application-type';
import { describeType } from '../../../src/compute-engine/boxed-expression/operand-descriptor';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';

/**
 * A tuple is a point: one value. No function maps over its components, so
 * `Sin((1, 2))`, `Power((1, 2), 2)` and a user function with a
 * `broadcastable<number>` parameter called with a tuple are an
 * `incompatible-type` error (`docs/plans/2026-12-10-tuple-is-a-point.md`).
 * This file pins that refusal on every route: a literal or declared tuple
 * refuses the canonical form (`isValid` is `false`, the static type is
 * `error`), a tuple that only an assignment gives refuses at evaluation, a
 * list of points gives a list of per-cell errors, a compiled program declines
 * with the reason `static-type-error`, and a tuple beside a list is not
 * repeated into the cells.
 *
 * A tuple stays ATOMIC for the heads that give it a meaning of their own: the
 * `'tuples'`-exempt arithmetic heads (component-wise in their own handlers),
 * `Abs`/`Hypot` (the point's norm), and the relational heads (a point is
 * compared as one value). Those cases stay as they were.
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

/** The code of the error that `v` is, or `undefined` when `v` is not one. */
function errorCode(v: Expression): string | undefined {
  return v.operator === 'Error' ? v.op1.op1?.string : undefined;
}

/** True when `v` is a list and every cell of it is an `incompatible-type`
 * error. */
function isListOfRefusals(v: Expression): boolean {
  return (
    v.operator === 'List' &&
    v.nops > 0 &&
    v.ops!.every((cell) => errorCode(cell) === 'incompatible-type')
  );
}

/** Box `json` and check that the canonical form is refused (`isValid` is
 * `false`, the static type is `error`) and that its value is an
 * `incompatible-type` error. */
function expectRefused(engine: ComputeEngine, json: any): void {
  const e = engine.box(json);
  expect(e.isValid).toBe(false);
  expect(e.type.toString()).toBe('error');
  expect(errorCode(e.evaluate())).toBe('incompatible-type');
}

/** Compile `json` for the JavaScript target and return the reason of the
 * decline, or `'NO-DECLINE'` when the target compiled it. Constant folding is
 * off so the compiled LOWERING is exercised rather than an
 * interpreter-computed literal. */
function declineMessage(json: any): string {
  try {
    (ce as any)._compile(ce.box(json), {
      fallback: false,
      constantFold: false,
    });
    return 'NO-DECLINE';
  } catch (e) {
    return (e as Error).message;
  }
}

describe('tuple broadcast — a unary function of a tuple is refused', () => {
  test.each([
    ['Sqrt', ['Sqrt', ['Tuple', 4, 9]]],
    ['Sin', ['Sin', ['Tuple', 1, 2]]],
    [
      'an operand that only BECOMES a tuple at evaluation',
      ['Sin', ['Multiply', ['Tuple', 1, 2], 3]],
    ],
    ['a nested tuple', ['Sin', ['Tuple', ['Tuple', 1, 2], 3]]],
  ])('%s is refused: no function maps over a tuple', (_label, json) => {
    expectRefused(ce, json);
  });

  test('the DECLARED type of the call is `error`, not a tuple', () => {
    expect(ce.box(['Sin', ['Tuple', 1, 2]]).type.toString()).toBe('error');
  });
});

describe('tuple broadcast — a binary function of a tuple is refused', () => {
  test.each([
    ['a scalar operand', ['Power', ['Tuple', 1, 2], 2]],
    ['two tuples', ['Power', ['Tuple', 1, 2], ['Tuple', 3, 4]]],
    [
      'two tuples of different lengths',
      ['Power', ['Tuple', 1, 2], ['Tuple', 1, 2, 3]],
    ],
  ])('%s is refused: no function maps over a tuple', (_label, json) => {
    expectRefused(ce, json);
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

describe('tuple broadcast — a tuple beside a list is refused, not repeated in each cell', () => {
  // A tuple is not paired with the elements of a list and is not repeated
  // into the cells: the function refuses the tuple.
  test.each([
    ['Power', ['Tuple', 1, 2], ['List', 3, 4]],
    ['Power', ['Tuple', 1, 2], ['List', 3, 4, 5]],
    ['Power', ['List', 3, 4, 5], ['Tuple', 1, 2]],
    ['Power', ['Tuple', 1, 2, 3], ['List', 4, 5]],
    ['Arctan2', ['List', 3, 4, 5], ['Tuple', 1, 2]],
    ['Mod', ['Tuple', 5, 7], ['List', 2, 3]],
    ['Mod', ['Tuple', 1, 2], ['List', 3, 4, 5]],
    ['Root', ['Tuple', 4, 9], ['List', 2, 3]],
    ['ElementMax', ['Tuple', 1, 2], ['List', 3, 4, 5]],
    ['ElementMin', ['Tuple', 1, 2], ['List', 3, 4, 5]],
  ] as const)('%s(%j, %j) is refused', (head, a, b) => {
    expectRefused(ce, [head, a, b]);
  });

  test('And of a tuple beside a list gives an incompatible-type error in the cell of the tuple', () => {
    const e = ce.box([
      'And',
      ['Tuple', 'True', 'False'],
      ['List', 'True', 'False'],
    ]);
    expect(e.isValid).toBe(false);
    expect(e.type.toString()).toBe('error');
    const v = e.evaluate();
    expect(v.operator).toBe('List');
    expect(errorCode(v.ops![0])).toBe('incompatible-type');
    expect(v.ops![1].toString()).toBe('"False"');
  });

  test('a comparison keeps the tuple whole in each cell', () => {
    // `Less((1, 2), 3)` compares the point as one value and stays inert, so
    // each cell does.
    const expr = ce.box(['Less', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
    expect(expr.evaluate().toString()).toBe(
      '[(1, 2) < 3,(1, 2) < 4,(1, 2) < 5]'
    );
  });

  test('N() is refused too', () => {
    const expr = ce.box(['Power', ['Tuple', 1, 2], ['List', 0.5, 2]]);
    expect(errorCode(expr.N())).toBe('incompatible-type');
  });

  test('with evaluateAsync()', async () => {
    const expr = ce.box(['Power', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
    expect(errorCode(await expr.evaluateAsync())).toBe('incompatible-type');
  });

  test('a symbol that holds the tuple gives a list of refusals', () => {
    // The tuple type is only inferred from the assignment, so the expression
    // stays valid and each cell of its value is the error.
    const engine = new ComputeEngine();
    engine.assign('P', engine.box(['Tuple', 1, 2]));
    const expr = engine.box(['Power', 'P', ['List', 3, 4, 5]]);
    expect(expr.isValid).toBe(true);
    expect(isListOfRefusals(expr.evaluate())).toBe(true);
    expect(expr.type.toString()).toBe('error');
  });

  test('an application that gives a tuple is an incompatible-type error', () => {
    const engine = new ComputeEngine();
    engine.assign('Q', engine.box(['Tuple', 1, 2]));
    const expr = engine.box(['Power', ['Sin', 'Q'], ['List', 3, 4, 5]]);
    expect(errorCode(expr.evaluate())).toBe('incompatible-type');
  });

  test('an operand that becomes a list only at evaluation is refused', async () => {
    const engine = new ComputeEngine();
    engine.assign('g', engine.box(['Function', ['List', 3, 4, 5]]));
    const expr = engine.box(['Power', ['Tuple', 1, 2], ['g']]);
    expect(expr.isValid).toBe(false);
    expect(errorCode(expr.evaluate())).toBe('incompatible-type');
    expect(errorCode(await expr.evaluateAsync())).toBe('incompatible-type');
  });

  test.each([
    ['a Range', ['Range', 1, 3]],
    ['a lazy Range', ['Range', 1, 1000000]],
    ['a Range of symbolic length', ['Range', 1, 'n']],
    ['an unbounded list', ['Cycle', ['List', 1, 2]]],
    ['an empty list', ['List']],
    ['a SET', ['Set', 3, 4]],
    ['a list with an absent cell', ['List', 3, 'Missing']],
  ])(
    'a tuple beside %s is refused: no function maps over a tuple',
    (_label, other) => {
      const e = ce.box(['Power', ['Tuple', 1, 2], other] as any);
      expect(e.isValid).toBe(false);
      expect(e.type.toString()).toBe('error');
      expect(e.evaluate().toString()).toBe(
        'Error(ErrorCode("incompatible-type", "number", "tuple<integer, integer>"), (1, 2))'
      );
    }
  );

  test('two lists of different lengths are still an error', () => {
    const expr = ce.box(['ElementMax', ['List', 3, 4, 5], ['List', 1, 2]]);
    expect(expr.evaluate().toString()).toBe(
      'Error("incompatible-dimensions", "3 vs 2")'
    );
  });

  test('a tuple beside two lists of different lengths is refused as a tuple', () => {
    const expr = ce.box([
      'ElementMax',
      ['Tuple', 1, 2],
      ['List', 3, 4, 5],
      ['List', 1, 2],
    ]);
    expect(errorCode(expr.evaluate())).toBe('incompatible-type');
  });

  test.each(['tuple<real, real>', 'tuple'])(
    'a symbol declared %s with no value is refused',
    (type) => {
      const engine = new ComputeEngine();
      engine.declare('V', type);
      expectRefused(engine, ['Power', 'V', ['List', 3, 4, 5]]);
    }
  );

  test('a use permits a new type, but clearing an assigned tuple keeps its type', () => {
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
    expect(() => forgotten.assign('P', 2)).toThrow(/not compatible/);
    forgotten.undeclare('P');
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
    expectRefused(engine, [
      'ElementMax',
      ['Tuple', 1, 2],
      ['List', 3, 4, 5],
      's',
    ]);
    expectRefused(engine, ['Power', ['Tuple', 1, 2], 's']);
  });

  test('a user function with broadcastable<number> parameters refuses a tuple', async () => {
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
    for (const other of [
      ['List', 3, 4, 5],
      ['Range', 1, 200],
      ['Tuple', 3, 4],
      ['Tuple', 3, 4, 5],
    ]) {
      const expr = engine.box(['f', ['Tuple', 1, 2], other]);
      expect(expr.isValid).toBe(false);
      expect(expr.type.toString()).toBe('error');
      expect(errorCode(expr.evaluate())).toBe('incompatible-type');
    }
    const expr = engine.box(['f', ['Tuple', 1, 2], ['List', 3, 4, 5]]);
    expect(errorCode(await expr.evaluateAsync())).toBe('incompatible-type');
  });

  test('an operator with a handler and broadcastable<number> parameters refuses a tuple', () => {
    const engine = new ComputeEngine();
    engine.declare('h2', {
      signature:
        '(a: broadcastable<number>, b: broadcastable<number>, L: list<number>) -> number',
      evaluate: ([a, b], { engine }) =>
        engine.number((a.re ?? 0) + (b.re ?? 0)),
    });
    expectRefused(engine, [
      'h2',
      ['Tuple', 1, 2],
      ['List', 3, 4, 5],
      ['List', 1],
    ]);
  });

  describe('the static type of a call that refuses the tuple is `error`', () => {
    test.each([
      ['Power', ['Tuple', 1, 2], ['List', 3, 4]],
      ['Arctan2', ['List', 3, 4, 5], ['Tuple', 1, 2]],
      ['ElementMax', ['Tuple', 1, 2], ['List', 3, 4, 5]],
      ['And', ['Tuple', 'True', 'False'], ['List', 'True', 'False']],
      ['Power', ['Tuple', 1, 2], ['Range', 1, 3]],
      ['Power', ['Tuple', 1, 2], ['List', 3, 'Missing']],
    ] as const)('%s(%j, %j)', (head, a, b) => {
      expect(ce.box([head, a, b] as any).type.toString()).toBe('error');
    });

    test('the derived route', () => {
      expect(
        derived('Power', ['tuple<integer, integer>', 'list<integer^2>'])
      ).toBe('error');
      expect(
        derived('Arctan2', ['list<integer^3>', 'tuple<integer, integer>'])
      ).toBe('error');
      expect(
        derived('Power', ['tuple<integer, integer>', 'list<integer>'])
      ).toBe('error');
    });
  });

  test('compiled code declines: the program has a sub-expression of the static type error', () => {
    const engine = new ComputeEngine();
    engine.declare('p', 'tuple<real, real>');
    engine.declare('l', 'list<real>');
    for (const head of ['Power', 'Mod', 'Root', 'Arctan2', 'ElementMax']) {
      const expr = engine.box([head, 'p', 'l']);
      expect(expr.isValid).toBe(false);
      for (const to of ['javascript', 'glsl', 'interval-js'] as const)
        expect(() => compile(expr, { to, fallback: false } as any)).toThrow(
          /a sub-expression of the static type error/
        );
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

    test('an untyped parameter binds the tuple whole, and the Power in its body refuses it in each cell', () => {
      const engine = new ComputeEngine();
      // `b: broadcastable<number>` maps over the list; the untyped `a` binds
      // the tuple whole (parameter-binding model, P1 and P3), and `Power`
      // refuses the tuple.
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
      expect(isListOfRefusals(expr.evaluate())).toBe(true);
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

  describe('when every collection operand is a tuple, the call is refused too', () => {
    test.each([
      ['Sin', ['Sin', ['Tuple', 1, 2]]],
      ['Power', ['Power', ['Tuple', 1, 2], ['Tuple', 3, 4]]],
      [
        'Power of tuples of different lengths',
        ['Power', ['Tuple', 1, 2], ['Tuple', 3, 4, 5]],
      ],
    ])('%s', (_label, json) => {
      expectRefused(ce, json);
    });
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

  test('an EMPTY tuple is refused like any other tuple', () => {
    const e = ce.box(['Sin', ['Tuple']]);
    expect(e.isValid).toBe(false);
    expect(e.type.toString()).toBe('error');
    expect(errorCode(e.evaluate())).toBe('incompatible-type');
  });

  // Each of these fails on its tuple operand, and the static type decides it:
  // the type is `error`, and the value is the error once, not a list of
  // errors.
  test.each([
    ['Clamp', ['Tuple', 1, 2], ['Tuple', 1, 2, 3], ['List', 10, 20]],
    ['Mod', ['Tuple', 1, 2], ['List', 10, 20], ['Tuple', 1, 2, 3]],
    ['Power', ['Tuple', 1, ['List', 5, 6]], ['List', 10, 20]],
    ['Power', ['Tuple', 1, 2], ['List', ['Tuple', 3, 4, 5]]],
    ['Power', ['Tuple', 1, 2], ['List', ['Tuple', 3, 4], ['Tuple', 3, 4, 5]]],
    [
      'Power',
      ['Tuple', 1, 2],
      ['List', ['List', ['Tuple', 3, 4, 5], 'Missing']],
    ],
    ['Power', ['Tuple', 1, 2], ['List', ['List', ['Tuple', 3, 4, 5]]]],
  ])(
    'a tuple operand with a list or tuples of other arities is refused: %j',
    (...json) => {
      const e = ce.box(json as never);
      expect(e.type.toString()).toBe('error');
      const v = e.evaluate();
      expect(errorCode(v)).toBe('incompatible-type');
      expect(v.type.matches(e.type)).toBe(true);
    }
  );

  test('a list of points of another arity that may be empty is refused too', () => {
    const engine = new ComputeEngine();
    engine.declare('L', 'list<tuple<real, real, real>>');
    expectRefused(engine, ['Power', ['Tuple', 1, 2], 'L']);
  });
});

describe('tuple broadcast — evaluate/compiled parity', () => {
  // The interpreter refuses the tuple and the compiled program declines with
  // the reason `static-type-error`.
  const cases: [string, any][] = [
    ['Sin', ['Sin', ['Tuple', 1, 2]]],
    ['Exp', ['Exp', ['Tuple', 0, 1]]],
    ['Sqrt', ['Sqrt', ['Tuple', 4, 9]]],
    ['Floor', ['Floor', ['Tuple', 1.5, 2.7]]],
    ['Power', ['Power', ['Tuple', 1, 2], 2]],
    ['Mod', ['Mod', ['Tuple', 1, 2], 2]],
  ];

  test.each(cases)(
    '%s is refused and the compiled program declines',
    (_name, json) => {
      expect(errorCode(ce.box(json).evaluate())).toBe('incompatible-type');
      expect(declineMessage(json)).toContain(
        'a sub-expression of the static type error'
      );
    }
  );
});

describe('tuple broadcast — every entry route', () => {
  const expected =
    'Error(ErrorCode("incompatible-type", "number", "tuple<integer, integer>"), (4, 9))';

  test('the box route refuses', () => {
    expect(
      ce
        .box(['Sqrt', ['Tuple', 4, 9]])
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  test('the parse route refuses', () => {
    expect(ce.parse('\\sqrt{(4, 9)}').evaluate().toString()).toBe(expected);
  });

  test('the function route refuses', () => {
    expect(
      ce
        .function('Sqrt', [ce.function('Tuple', [ce.box(4), ce.box(9)])])
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  test('the async route refuses like the sync one', async () => {
    const v = await ce.box(['Sqrt', ['Tuple', 4, 9]]).evaluateAsync();
    expect(v.toString()).toBe(expected);
  });
});

describe('tuple broadcast — a function literal applied directly', () => {
  // Section 2b of the parameter-binding model: a tuple at a parameter
  // declared `broadcastable<T>` is refused on every route, and so is each
  // point of a list of points, as one error per cell. The direct and the
  // `Apply` routes give what the named route gives.
  const lit = [
    'Function',
    ['Multiply', 2, 'u'],
    ['Typed', 'u', "'broadcastable<real>'"],
  ];

  for (const route of ['direct', 'Apply'] as const) {
    test(`${route}: a tuple is refused`, () => {
      const engine = new ComputeEngine();
      const arg = ['Tuple', 1, 2];
      const e = engine.box(
        (route === 'direct' ? [lit, arg] : ['Apply', lit, arg]) as any
      );
      expect(e.isValid).toBe(false);
      expect(e.type.toString()).toBe('error');
      expect(errorCode(e.evaluate())).toBe('incompatible-type');
      // The named route.
      engine.assign('g', engine.box(lit as any));
      const named = engine.box(['g', arg] as any);
      expect(named.type.toString()).toBe('error');
      expect(errorCode(named.evaluate())).toBe('incompatible-type');
    });

    test(`${route}: a list of tuples is a list of refusals`, () => {
      const engine = new ComputeEngine();
      const arg = ['List', ['Tuple', 1, 2], ['Tuple', 3, 4]];
      const e = engine.box(
        (route === 'direct' ? [lit, arg] : ['Apply', lit, arg]) as any
      );
      expect(isListOfRefusals(e.evaluate())).toBe(true);
      // The named route.
      engine.assign('g', engine.box(lit as any));
      const named = engine.box(['g', arg] as any);
      expect(isListOfRefusals(named.evaluate())).toBe(true);
    });
  }

  test('Apply of a named function to a tuple is refused', () => {
    const engine = new ComputeEngine();
    engine.assign('g', engine.box(lit as any));
    const e = engine.box(['Apply', 'g', ['Tuple', 1, 2]]);
    expect(errorCode(e.evaluate())).toBe('incompatible-type');
  });

  test('the asynchronous route', async () => {
    const engine = new ComputeEngine();
    const v = await engine
      .box(['Apply', lit, ['Tuple', 1, 2]] as any)
      .evaluateAsync();
    expect(errorCode(v)).toBe('incompatible-type');
  });
});
