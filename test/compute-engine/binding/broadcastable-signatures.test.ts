import { ComputeEngine, mapsEveryOperand } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

/**
 * Broadcastable signatures identify the parameters that map. Operator
 * handlers use those positions, including tuples when the cell type excludes
 * tuples. `mapsEveryOperand()` reads the signature; the key `broadcastable`
 * of a definition is refused.
 */

const ce = new ComputeEngine();

function evaluated(json: unknown): unknown {
  return ce.box(json as any).evaluate().json;
}

function numeric(json: unknown): unknown {
  return ce.box(json as any).N().json;
}

describe('BROADCASTABLE SIGNATURES: the signature decides what maps', () => {
  test.each(['Sin', 'Factorial', 'And', 'BesselJ'])(
    '%s maps every operand',
    (name) => {
      expect(mapsEveryOperand(ce.lookupDefinition(name)?.operator)).toBe(true);
    }
  );

  test('the declared signatures show broadcastable<T>; the working ones do not', () => {
    const declared = (name: string): string =>
      (
        ce.lookupDefinition(name)!.operator! as unknown as {
          declaredSignature: { toString(): string };
        }
      ).declaredSignature.toString();
    expect(declared('Sin')).toBe(
      '(broadcastable<complex | quantity>) -> number'
    );
    expect(declared('And')).toBe('(broadcastable<boolean>+) -> boolean');
    expect(declared('Ceil')).toBe(
      '(x: broadcastable<real | signed_infinity | ~oo>, step: real?) -> real | signed_infinity | ~oo'
    );
    // The type of the symbol is read by typing (`Composition`, `D`), so it
    // is the working signature, as before the migration.
    expect(ce.box('Sin').type.toString()).toBe(
      '(complex | quantity) -> number'
    );
  });

  test.each(['Power', 'Multiply'])('%s is migrated', (name) => {
    const def = ce.lookupDefinition(name)!.operator!;
    expect(mapsEveryOperand(def)).toBe(true);
    expect(def.signature.toString()).not.toContain('broadcastable<');
    expect(
      (
        def as unknown as { declaredSignature: { toString(): string } }
      ).declaredSignature.toString()
    ).toContain('broadcastable<');
  });

  test.each(['Mandelbrot', 'Julia'])('%s does not map (stage A)', (name) => {
    const def = ce.lookupDefinition(name)!.operator!;
    expect(mapsEveryOperand(def)).toBe(false);
    expect(def.signature.toString()).not.toContain('broadcastable<');
  });

  test.each([
    'Add',
    'Equal',
    'NotEqual',
    'Less',
    'Greater',
    'LessEqual',
    'GreaterEqual',
    'String',
    'Remainder',
    'Conjugate',
    'Symbol',
  ])(
    '%s declares broadcastable<T> where T can hold a list or is a type variable',
    (name) => {
      const def = ce.lookupDefinition(name)!.operator!;
      expect(mapsEveryOperand(def)).toBe(true);
      expect(ce.box(name).type.toString()).not.toContain('broadcastable<');
      const declared = (
        def as unknown as { declaredSignature: { toString(): string } }
      ).declaredSignature.toString();
      // Every parameter is marked.
      const params = declared.slice(1, declared.lastIndexOf(') ->'));
      for (const p of params.split(/,\s*(?![^<]*>)/))
        expect(p).toContain('broadcastable<');
    }
  );

  // The operators of Tycho's `cutListToLength` (CE-2510).
  test.each([
    'Add',
    'Multiply',
    'Negate',
    'Divide',
    'Power',
    'Sin',
    'Sqrt',
    'Abs',
    'Less',
    'Equal',
    'And',
    'Not',
  ])('mapsEveryOperand: %s maps every operand', (name) => {
    expect(mapsEveryOperand(ce.lookupDefinition(name)?.operator)).toBe(true);
  });

  test.each([
    'Max',
    'Min',
    'Sum',
    'Chop',
    'Mod',
    'Floor',
    'Ceil',
    'Reverse',
    'Take',
    'At',
    'Which',
    'If',
    'Tuple',
  ])('mapsEveryOperand: %s does not', (name) => {
    expect(mapsEveryOperand(ce.lookupDefinition(name)?.operator)).toBe(false);
  });

  test('mapsEveryOperand: a host operator, by the cells of its parameters', () => {
    const engine = new ComputeEngine();
    const maps = (name: string, signature: string, handler = true) => {
      engine.declare(name, {
        signature,
        ...(handler ? { evaluate: ([x]: any) => x } : {}),
      });
      return mapsEveryOperand(engine.lookupDefinition(name)?.operator);
    };
    expect(maps('h1', '(broadcastable<number>) -> number')).toBe(true);
    expect(
      maps('h2', '(broadcastable<number>, broadcastable<number>?) -> number')
    ).toBe(true);
    expect(maps('h3', '(broadcastable<number>+) -> number')).toBe(true);
    // A parameter that takes its argument whole.
    expect(maps('h4', '(broadcastable<number>, list<number>) -> number')).toBe(
      false
    );
    // Cells that hold a list or a tuple: one rank, or the tuple whole.
    expect(maps('h5', '(broadcastable<value>) -> value')).toBe(false);
    expect(maps('h6', '(broadcastable<list<number>>) -> number')).toBe(false);
    expect(maps('h7', '(broadcastable<tuple<number, number>>) -> number')).toBe(
      false
    );
    // No handler: the call stays as written.
    expect(maps('h8', '(broadcastable<list<number>>) -> number', false)).toBe(
      false
    );
    expect(mapsEveryOperand(undefined)).toBe(false);
  });

  test('validation and error texts read the working signature', () => {
    expect(ce.box(['Sin', ['List', 'True', 'False']]).isValid).toBe(false);
    expect(ce.box(['Sin', "'a'"]).toString()).toBe(
      'sin(Error(ErrorCode("incompatible-type", "complex | quantity", "string"), "a"))'
    );
    expect(ce.box(['And', 'A', 'B']).type.toString()).toBe('boolean');
    const engine = new ComputeEngine();
    engine.declare('w', 'unknown');
    expect(engine.box(['BesselJ', 'w', 1]).type.toString()).toBe('number');
  });

  test.each([true, false])(
    'an external definition that gives `broadcastable: %s` is refused',
    (flag) => {
      for (const strict of [true, false]) {
        const engine = new ComputeEngine();
        engine.strict = strict;
        expect(() =>
          engine.declare('twice', {
            signature: '(a: broadcastable<number>) -> number',
            broadcastable: flag,
            evaluate: ([x], { engine }) => engine.number((x.re ?? 0) * 2),
          } as any)
        ).toThrow('`twice`: the key `broadcastable` was removed');
        expect(engine.lookupDefinition('twice')).toBeUndefined();
      }
    }
  );

  test('a copy of a boxed definition maps as the original while it keeps the parameter types', () => {
    const engine = new ComputeEngine();
    const sin = engine.lookupDefinition('Sin')!.operator! as any;
    const copy = (name: string, fields: object = {}) => {
      engine.declare(name, { ...sin, name, ...fields });
      return engine.lookupDefinition(name)!.operator!;
    };
    expect(mapsEveryOperand(copy('S1'))).toBe(true);
    // The parameter types of `Sin`, as `ce.box('Sin').type` prints them.
    expect(
      mapsEveryOperand(
        copy('S1b', { signature: '(z: complex | quantity) -> number' })
      )
    ).toBe(true);
    // Other parameter types: the signature of the copy decides, and it has
    // no `broadcastable<T>` parameter.
    expect(
      mapsEveryOperand(copy('S2', { signature: '(number) -> number' }))
    ).toBe(false);
    expect(engine.box(['S2', ['List', 1, 2]]).isValid).toBe(false);
    // The handler of `Sin` in a new definition, not in a copy: the same.
    engine.declare('S2b', {
      signature: '(complex | quantity) -> number',
      evaluate: sin.evaluate,
    });
    expect(mapsEveryOperand(engine.lookupDefinition('S2b')!.operator)).toBe(
      false
    );
    expect(
      mapsEveryOperand(
        copy('S3', { signature: '(broadcastable<number>) -> number' })
      )
    ).toBe(true);
    expect(engine.box(['S3', ['List', 1, 2]]).evaluate().json).toEqual([
      'List',
      ['S3', 1],
      ['S3', 2],
    ]);
    // A patch that leaves the parameters alone keeps the mapping.
    engine.declare('Cos', { pure: true } as any, { extend: true } as any);
    expect(mapsEveryOperand(engine.lookupDefinition('Cos')!.operator)).toBe(
      true
    );
  });

  test('no error and no warning for the library, a function literal, a clause set, or a spread of a library definition', () => {
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const engine = new ComputeEngine();
      engine.assign('f', engine.parse('x \\mapsto x + 1'));
      expect(engine.box(['f', ['List', 1, 2]]).evaluate().json).toEqual([
        'List',
        2,
        3,
      ]);
      executeEpsil(
        engine,
        'function fib(0) { 0 }\nfunction fib(1) { 1 }\nfunction fib(n: integer) { fib(n - 1) + fib(n - 2) }\nfib([5, 6])'
      );
      const sin = engine.lookupDefinition('Sin')!.operator!;
      engine.declare('MySin', { ...sin, name: 'MySin' } as any);
      expect(engine.box(['MySin', ['List', 1, 2]]).evaluate().json).toEqual([
        'List',
        ['MySin', 1],
        ['MySin', 2],
      ]);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  test('an external definition with no flag maps at its `broadcastable<T>` parameters, and the type of the call is the type of the mapped value (CE-1966)', () => {
    // The handler is called once per element of a list at a
    // `broadcastable<T>` parameter, and receives the list at `L` whole.
    const engine = new ComputeEngine();
    engine.declare('k', {
      signature: '(a: broadcastable<value>) -> value',
      evaluate: (_, { engine }) => engine.number(2),
    });
    engine.declare('h', {
      signature: '(a: broadcastable<number>, L: list<number>) -> number',
      evaluate: ([a, L], { engine }) =>
        engine.number(100 + (a.re ?? 0) + (L.count ?? 0)),
    });
    const k = engine.box(['k', ['List', 1, 2]]);
    expect(k.type.toString()).toBe('list<value^2>');
    expect(k.evaluate().json).toEqual(['List', 2, 2]);
    const h = engine.box(['h', ['List', 1, 2], ['List', 1, 2, 3]]);
    expect(h.type.toString()).toBe('vector<2>');
    expect(h.evaluate().json).toEqual(['List', 104, 105]);
    const hScalar = engine.box(['h', 1, ['List', 1, 2, 3]]);
    expect(hScalar.type.toString()).toBe('number');
    expect(hScalar.evaluate().json).toBe(104);
    // The descriptor route: the call as an operand of another call.
    const hPlus = engine.box([
      'Add',
      ['h', ['List', 1, 2], ['List', 1, 2, 3]],
      1,
    ]);
    expect(hPlus.type.toString()).toBe('vector<2>');
    expect(hPlus.evaluate().json).toEqual(['List', 105, 106]);
    // A type variable binds an element of the list.
    engine.declare('g', {
      signature: '(a: broadcastable<T>) -> T where T',
      evaluate: ([a]) => a,
    });
    const g = engine.box(['g', ['List', 1, 2]]);
    expect(g.type.toString()).toBe('vector<integer^2>');
    expect(g.evaluate().json).toEqual(['List', 1, 2]);
    const gPlus = engine.box(['Add', ['g', ['List', 1, 2]], 1]);
    expect(gPlus.type.toString()).toBe('vector<integer^2>');
    expect(gPlus.evaluate().json).toEqual(['List', 2, 3]);
    expect(engine.box(['g', 3]).type.toString()).toBe('integer');
    // The descriptor route: the call in the body of a function literal. The
    // parameter of the literal has no declared type and takes the list
    // whole; the call of `g` in the body maps it.
    const literal = engine.box(['Function', ['g', 'x'], 'x']);
    expect(literal.type.toString()).toBe(
      '(x: unknown) -> broadcastable<unknown>'
    );
    const applied = engine.box(['Apply', literal, ['List', 1, 2]]);
    expect(applied.type.toString()).toBe('vector<integer^2>');
    expect(applied.evaluate().json).toEqual(['List', 1, 2]);
    const appliedK = engine.box([
      'Apply',
      ['Function', ['k', 'x'], 'x'],
      ['List', 1, 2],
    ]);
    expect(appliedK.type.toString()).toBe('list<value^2>');
    expect(appliedK.evaluate().json).toEqual(['List', 2, 2]);
    // A nested list at a `broadcastable<T>` parameter whose `T` can hold a
    // list is mapped one rank: the handler receives each row whole, and the
    // type has one list level around the result for one row. On each route:
    // the call, the call as an operand of `Add`, and the call in the body
    // of a function literal.
    const M = ['List', ['List', 1, 2], ['List', 3, 4]];
    const T3 = ['List', M, ['List', ['List', 5, 6], ['List', 7, 8]]];
    const ragged = ['List', ['List', 1, 2], ['List', 3, 4, 5]];
    const routes = (
      head: string,
      arg: any,
      value: any,
      type: string,
      plusValue: any
    ) => {
      const call = engine.box([head, arg]);
      expect(call.type.toString()).toBe(type);
      expect(call.evaluate().json).toEqual(value);
      const plus = engine.box(['Add', [head, arg], 1]);
      expect(plus.type.toString()).toBe(type);
      expect(plus.evaluate().json).toEqual(plusValue);
      const inLiteral = engine.box([
        'Apply',
        ['Function', [head, 'x'], 'x'],
        arg,
      ]);
      expect(inLiteral.type.toString()).toBe(type);
      expect(inLiteral.evaluate().json).toEqual(value);
    };
    routes('k', M, ['List', 2, 2], 'list<value>', ['List', 3, 3]);
    routes('k', T3, ['List', 2, 2], 'list<value>', ['List', 3, 3]);
    routes('k', ragged, ['List', 2, 2], 'list<value>', ['List', 3, 3]);
    routes('g', M, M, 'list<vector<integer^2>>', [
      'List',
      ['List', 2, 3],
      ['List', 4, 5],
    ]);
    routes('g', T3, T3, 'list<matrix<integer^(2x2)>>', [
      'List',
      ['List', ['List', 2, 3], ['List', 4, 5]],
      ['List', ['List', 6, 7], ['List', 8, 9]],
    ]);
    routes('g', ragged, ragged, 'list<vector<integer^2> | vector<integer^3>>', [
      'List',
      ['List', 2, 3],
      ['List', 4, 5, 6],
    ]);
    // A tuple and a scalar bind whole: `T` can hold them.
    const gTuple = engine.box(['g', ['Tuple', 1, 2]]);
    expect(gTuple.type.toString()).toBe('tuple<integer, integer>');
    expect(gTuple.evaluate().json).toEqual(['Tuple', 1, 2]);
    const kTuple = engine.box(['k', ['Tuple', 1, 2]]);
    expect(kTuple.type.toString()).toBe('value');
    expect(kTuple.evaluate().json).toBe(2);
    const kScalar = engine.box(['k', 5]);
    expect(kScalar.type.toString()).toBe('value');
    expect(kScalar.evaluate().json).toBe(2);
    // A symbol declared a list of lists, with no value: one rank too. The
    // call is held (below).
    engine.declare('S', 'list<list<number>>');
    const gS = engine.box(['g', 'S']);
    expect(gS.type.toString()).toBe('list<list<number>>');
    expect(gS.evaluate().json).toEqual(['g', 'S']);
    // A symbol that can hold a list and has no value, at a mapped position:
    // the call is held, as a user function holds it, and the handler does
    // not receive the symbol whole. Once the symbol has a value, the call
    // maps. So with `kn`, whose flag the engine derives from its signature,
    // and for a tuple, which no function maps over.
    engine.declare('kn', {
      signature: '(a: broadcastable<number>) -> number',
      evaluate: (_, { engine }) => engine.number(2),
    });
    engine.declare('S1', 'list<number>');
    engine.declare('p', 'tuple<real, real>');
    engine.declare('y', 'number');
    const held = (expr: any, type: string) => {
      const e = engine.box(expr);
      expect(e.type.toString()).toBe(type);
      expect(e.evaluate().json).toEqual(expr);
      expect(e.N().json).toEqual(expr);
    };
    held(['k', 'S'], 'list<value>');
    held(['k', 'S1'], 'list<value>');
    held(['kn', 'S'], 'list<list<number>>');
    held(['kn', 'S1'], 'list<number>');
    // No function maps over a tuple: `kn` refuses `p`.
    const knP = engine.box(['kn', 'p']);
    expect(knP.type.toString()).toBe('error');
    expect(knP.isValid).toBe(false);
    held(['h', 'S1', ['List', 1, 2, 3]], 'list<number>');
    // At the position `L`, which binds whole, the handler runs.
    const hS1 = engine.box(['h', 1, 'S1']);
    expect(hS1.type.toString()).toBe('number');
    expect(hS1.evaluate().json).toBe(101);
    // A number symbol with no value, and a tuple at a position whose `T`
    // can hold a tuple, bind whole: the handler runs.
    expect(engine.box(['k', 'y']).evaluate().json).toBe(2);
    expect(engine.box(['kn', 'y']).evaluate().json).toBe(2);
    expect(engine.box(['k', 'p']).evaluate().json).toBe(2);
    // A range maps lazily.
    const kRange = engine.box(['k', ['Range', 1, 1000000]]);
    expect(kRange.type.toString()).toBe('list<value>');
    expect(kRange.evaluate().operator).toBe('Map');
    const knRange = engine.box(['kn', ['Range', 1, 1000000]]);
    expect(knRange.type.toString()).toBe('list<number>');
    expect(knRange.evaluate().operator).toBe('Map');
    engine.assign('S', engine.box(M));
    engine.assign('S1', engine.box(['List', 1, 2]));
    engine.assign('p', engine.box(['Tuple', 1, 2]));
    const kSv = engine.box(['k', 'S']);
    expect(kSv.type.toString()).toBe('list<value>');
    expect(kSv.evaluate().json).toEqual(['List', 2, 2]);
    expect(engine.box(['k', 'S1']).evaluate().json).toEqual(['List', 2, 2]);
    expect(engine.box(['kn', 'S']).evaluate().json).toEqual([
      'List',
      ['List', 2, 2],
      ['List', 2, 2],
    ]);
    expect(engine.box(['kn', 'S1']).evaluate().json).toEqual(['List', 2, 2]);
    // No function maps over a tuple: `kn` of `p` is an `incompatible-type`
    // error once `p` has a value.
    const knPv = engine.box(['kn', 'p']).evaluate();
    expect(knPv.operator).toBe('Error');
    expect(JSON.stringify(knPv.json)).toContain("'incompatible-type'");
    expect(engine.box(['h', 'S1', ['List', 1, 2, 3]]).evaluate().json).toEqual([
      'List',
      104,
      105,
    ]);
    // Two mapped parameters: the rows are paired.
    engine.declare('k2', {
      signature: '(a: broadcastable<value>, b: broadcastable<value>) -> value',
      evaluate: ([a, b], { engine }) => engine.tuple(a, b),
    });
    const k2 = engine.box(['k2', M, ['List', 5, 6]]);
    expect(k2.type.toString()).toBe('list<value>');
    expect(k2.evaluate().json).toEqual([
      'List',
      ['Tuple', ['List', 1, 2], 5],
      ['Tuple', ['List', 3, 4], 6],
    ]);
    // In a call that maps one rank, each row at a slot that maps to the
    // cells is passed whole: a row that is a list where `T` cannot hold one
    // is the `incompatible-type` error in its cell, and the call is typed as
    // a list of errors.
    engine.declare('k3', {
      signature: '(a: broadcastable<value>, b: broadcastable<number>) -> value',
      evaluate: ([a, b], { engine }) => engine.tuple(a, b),
    });
    const k3 = engine.box(['k3', ['List', 1, 2], M]);
    expect(k3.type.toString()).toBe('list<error>');
    const k3Value = k3.evaluate();
    expect(k3Value.nops).toBe(2);
    for (const cell of k3Value.ops!) {
      expect(cell.operator).toBe('Error');
      expect(cell.toString()).toContain('incompatible-type');
    }
    // A row that is a number is a `T`: the handler runs.
    const k3Rows = engine.box(['k3', M, ['List', 5, 6]]);
    expect(k3Rows.type.toString()).toBe('list<value>');
    expect(k3Rows.evaluate().json).toEqual([
      'List',
      ['Tuple', ['List', 1, 2], 5],
      ['Tuple', ['List', 3, 4], 6],
    ]);
  });

  test('an external definition holds a call with a valueless list at a `broadcastable<T>` parameter on the asynchronous route (CE-1966)', async () => {
    const engine = new ComputeEngine();
    let calls = 0;
    engine.declare('k', {
      signature: '(a: broadcastable<value>) -> value',
      evaluate: (_, { engine }) => {
        calls += 1;
        return engine.number(2);
      },
    });
    engine.declare('S', 'list<list<number>>');
    const k = engine.box(['k', 'S']);
    expect(k.type.toString()).toBe('list<value>');
    expect((await k.evaluateAsync()).json).toEqual(['k', 'S']);
    expect(calls).toBe(0);
    engine.assign('S', engine.box(['List', ['List', 1, 2], ['List', 3, 4]]));
    expect((await engine.box(['k', 'S']).evaluateAsync()).json).toEqual([
      'List',
      2,
      2,
    ]);
    expect(calls).toBe(2);
  });
});

describe('BROADCASTABLE SIGNATURES: acceptance values', () => {
  test('Sin over a tuple is an incompatible-type error: no function maps over a tuple', () => {
    const expr = ce.box(['Sin', ['Tuple', 1, 2]]);
    expect(expr.type.toString()).toBe('error');
    const value = expr.evaluate();
    expect(value.operator).toBe('Error');
    expect(JSON.stringify(value.json)).toContain("'incompatible-type'");
  });

  test('Power of a tuple and a list is an incompatible-type error: the tuple is not repeated in each cell', () => {
    const expr = ce.box(['Power', ['Tuple', 1, 2], ['List', 3, 4]]);
    expect(expr.type.toString()).toBe('error');
    const value = expr.evaluate();
    expect(value.operator).toBe('Error');
    expect(JSON.stringify(value.json)).toContain("'incompatible-type'");
  });

  test('Add and Multiply of an equation stay incompatible-type', () => {
    for (const op of ['Add', 'Multiply']) {
      const expr = ce.box([op, ['Equal', 'x', 1], 2]);
      expect(expr.type.toString()).toBe('error');
      expect(JSON.stringify(expr.evaluate().json)).toContain(
        "'incompatible-type'"
      );
    }
  });

  test('Sin over a large range is a lazy Map', () => {
    const value = ce.box(['Sin', ['Range', 1, 1e8]]).evaluate();
    expect(value.operator).toBe('Map');
    expect(value.isLazyCollection).toBe(true);
    expect(value.count).toBe(1e8);
  });

  test('Sin threads over a conditional operand as before', () => {
    const expr = ce.box(['Sin', ['If', 'c', 3]]);
    expect(expr.type.toString()).toBe('list<list<any> | real> | real');
    expect(expr.evaluate().json).toEqual(['If', 'c', ['Sin', 3]]);
  });

  test('Sin over a matrix maps to the cells', () => {
    const expr = ce.box(['Sin', ['List', ['List', 1, 2], ['List', 3, 4]]]);
    expect(expr.type.toString()).toBe('matrix<2x2>');
    expect(expr.evaluate().json).toEqual([
      'List',
      ['List', ['Sin', 1], ['Sin', 2]],
      ['List', ['Sin', 3], ['Sin', 4]],
    ]);
  });

  test('Factorial over a list, and a tuple is refused', () => {
    expect(ce.box(['Factorial', ['List', 3, 4]]).type.toString()).toBe(
      'vector<2>'
    );
    expect(evaluated(['Factorial', ['List', 3, 4]])).toEqual(['List', 6, 24]);
    const tuple = ce.box(['Factorial', ['Tuple', 3, 4]]);
    expect(tuple.type.toString()).toBe('error');
    const value = tuple.evaluate();
    expect(value.operator).toBe('Error');
    expect(JSON.stringify(value.json)).toContain("'incompatible-type'");
  });

  test('And over a list beside a scalar', () => {
    expect(
      ce.box(['And', ['List', 'True', 'False'], 'True']).type.toString()
    ).toBe('list<boolean^2>');
    expect(evaluated(['And', ['List', 'True', 'False'], 'True'])).toEqual([
      'List',
      'True',
      'False',
    ]);
    expect(
      evaluated([
        'And',
        ['List', ['List', 'True', 'False'], ['List', 'True', 'True']],
        'True',
      ])
    ).toEqual(['List', ['List', 'True', 'False'], ['List', 'True', 'True']]);
  });

  test('BesselJ maps either argument', () => {
    expect(numeric(['BesselJ', 0, ['List', 1, 2]])).toEqual([
      'List',
      { num: '0.76519768655796655145' },
      { num: '0.223890779141235668052' },
    ]);
    expect(numeric(['BesselJ', ['List', 0, 1], 2])).toEqual([
      'List',
      { num: '0.223890779141235668052' },
      { num: '0.576724807756873387202' },
    ]);
  });

  test.each<[string, number[], number[]]>([
    ['Round', [5, 2], [1]],
    ['Floor', [5, 2], [1]],
    ['Ceil', [5, 2], [1]],
    ['Truncate', [5, 2], [1]],
    ['Rationalize', [3.14, 0.01], [1]],
    ['IntegerDigits', [5, 2, 8], [1, 2]],
    ['IntegerString', [5, 2, 8], [1, 2]],
    ['DigitCount', [5, 2, 1, 8], [1, 3]],
    ['DigitSum', [5, 2, 1], [1]],
    ['ContinuedFraction', [1.5, 2], [1]],
    ['Mod', [5, 3, 1], [2]],
    ['ComplexRoots', [1, 3], [1]],
    ['LambertW', [1, 0], [1]],
    ['HurwitzZeta', [2, 1, 1], [2]],
    ['JacobiTheta', [3, 0, 1, 1], [0, 3]],
    ['DirichletCharacter', [3, 2, 1], [0, 1]],
    ['DirichletL', [3, 2, 2], [0, 1]],
  ])('%s requires scalar controls', (head, args, controls) => {
    expect(ce.box([head, ...args]).isValid).toBe(true);
    const mapped = args.map((x, i) => controls.includes(i) ? x : ['List', x, x]);
    const call = ce.box([head, ...mapped]);
    expect(call.count).toBe(2);
    const scalar = evaluated([head, ...args]);
    expect(call.evaluate().json).toEqual(['List', scalar, scalar]);
    for (const index of controls) {
      const ops = args.map((x, i) => i === index ? ['List', x, x] : x);
      expect(ce.box([head, ...ops]).toString()).toContain('incompatible-type');
    }
  });

  test('Ceil maps the value with a shared step', () => {
    expect(ce.box(['Ceil', ['List', 1.2, 2.5]]).type.toString()).toBe(
      'vector<integer^2>'
    );
    expect(evaluated(['Ceil', ['List', 1.2, 2.5]])).toEqual(['List', 2, 3]);
    expect(evaluated(['Ceil', ['List', 1.2, 2.5], 0.5])).toEqual([
      'List',
      1.5,
      2.5,
    ]);
    expect(
      evaluated(['Ceil', ['List', ['List', 1.2, 2.5], ['List', 3.1, 4]]])
    ).toEqual(['List', ['List', 2, 3], ['List', 4, 4]]);
    const lazy = ce.box(['Ceil', ['Range', 1, 1e8]]).evaluate();
    expect(lazy.operator).toBe('Map');
    expect(lazy.count).toBe(1e8);
  });

  test('a mapped element of the wrong type is an error in its cell', () => {
    expect(JSON.stringify(evaluated(['Sin', ['List', "'a'", 1]]))).toBe(
      JSON.stringify([
        'List',
        [
          'Error',
          ['ErrorCode', "'incompatible-type'", "'number'", "'string'"],
          "'a'",
          ['ErrorTrace', ['ErrorFrame', "'Sin'", 1]],
        ],
        ['Sin', 1],
      ])
    );
  });
});

describe('BROADCASTABLE SIGNATURES: user functions are unchanged', () => {
  test('a declared function with a broadcastable<value> parameter maps one rank', () => {
    const engine = new ComputeEngine();
    engine.declare('g', '(x: broadcastable<value>) -> value');
    engine.assign('g', engine.box(['Function', ['Length', 'x'], 'x']));
    expect(
      engine.box(['g', ['List', ['List', 1, 2], ['List', 3, 4, 5]]]).evaluate()
        .json
    ).toEqual(['List', 2, 3]);
  });

  test('a function literal definition with a broadcastable<value> parameter maps one rank', () => {
    const engine = new ComputeEngine();
    engine.declare('g', {
      signature: '(x: broadcastable<value>) -> value',
      evaluate: ['Function', ['Length', 'x'], 'x'],
    });
    expect(mapsEveryOperand(engine.lookupDefinition('g')?.operator)).toBe(
      false
    );
    expect(
      engine.box(['g', ['List', ['List', 1, 2], ['List', 3, 4, 5]]]).evaluate()
        .json
    ).toEqual(['List', 2, 3]);
  });
});

/** An engine with `mix`, an operator with a JavaScript handler, a mapped
 * position and a position that binds whole. */
function mixEngine(): ComputeEngine {
  const engine = new ComputeEngine();
  engine.declare('mix', {
    signature: '(a: broadcastable<number>, L: list<number>) -> number',
    evaluate: ([a, L], { engine }) =>
      engine.number((a.re ?? 0) * 100 + (L.count ?? -1)),
  });
  return engine;
}

function epsil(src: string): string {
  const result: any = executeEpsil(new ComputeEngine(), src);
  return String(result.value ?? result.result);
}

describe('STAGE A: a mixed built-in maps its broadcastable<T> position only', () => {
  test('a scalar at the mapped position calls the handler once', () => {
    const engine = mixEngine();
    expect(mapsEveryOperand(engine.lookupDefinition('mix')?.operator)).toBe(
      false
    );
    expect(engine.box(['mix', 1, ['List', 1, 2, 3]]).evaluate().json).toBe(103);
  });

  test('a list at the mapped position maps; the list at L binds whole', () => {
    const engine = mixEngine();
    const expr = engine.box(['mix', ['List', 1, 2], ['List', 1, 2, 3]]);
    expect(expr.type.toString()).toBe('vector<2>');
    expect(expr.evaluate().json).toEqual(['List', 103, 203]);
  });

  test('the asynchronous route maps the same way', async () => {
    const engine = mixEngine();
    const value = await engine
      .box(['mix', ['List', 1, 2], ['List', 1, 2, 3]])
      .evaluateAsync();
    expect(value.json).toEqual(['List', 103, 203]);
  });

  test('a matrix at the mapped position maps to the cells', () => {
    const engine = mixEngine();
    expect(
      engine
        .box(['mix', ['List', ['List', 1, 2], ['List', 3, 4]], ['List', 1]])
        .evaluate().json
    ).toEqual(['List', ['List', 101, 201], ['List', 301, 401]]);
  });

  test('the lazy path: a large range is a lazy Map with L whole', () => {
    const engine = mixEngine();
    const value = engine
      .box(['mix', ['Range', 1, 1e8], ['List', 1, 2]])
      .evaluate();
    expect(value.operator).toBe('Map');
    expect(value.isLazyCollection).toBe(true);
    expect(value.count).toBe(1e8);
    expect(value.at(3)?.json).toBe(302);
  });

  test('a list at the whole position is checked against its type', () => {
    const engine = mixEngine();
    expect(engine.box(['mix', 1, 2]).type.toString()).toBe('error');
    expect(
      engine.box(['mix', ['List', 1, 2], ['List', "'a'"]]).type.toString()
    ).toBe('error');
  });

  test('an element of the wrong type is an error in its cell', () => {
    const engine = mixEngine();
    expect(
      JSON.stringify(
        engine.box(['mix', ['List', 1, "'a'"], ['List', 1]]).evaluate().json
      )
    ).toBe(
      JSON.stringify([
        'List',
        101,
        [
          'Error',
          [
            'ErrorCode',
            "'incompatible-type'",
            "'broadcastable<number>'",
            "'string'",
          ],
          "'a'",
          // The hop of the call that refuses the element (argument 1), then
          // the element-wise context.
          [
            'ErrorTrace',
            ['ErrorFrame', "'mix'", 1],
            ['ErrorBroadcast', "'mix'", 2, 2],
          ],
        ],
      ])
    );
  });

  test('a conditional operand is lifted, as for a broadcastable operator', () => {
    const engine = mixEngine();
    expect(
      engine.box(['mix', ['If', 'c', 3], ['List', 1]]).evaluate().json
    ).toEqual(['If', 'c', 301]);
  });

  test('a tuple at the mapped position is refused: no function maps over a tuple', () => {
    const engine = mixEngine();
    const expr = engine.box(['mix', ['Tuple', 1, 2], ['List', 1, 2, 3]]);
    expect(expr.type.toString()).toBe('error');
    const value = expr.evaluate();
    expect(value.operator).toBe('Error');
    expect(JSON.stringify(value.json)).toContain("'incompatible-type'");
  });

  test('a redeclaration or an extension with a mixed signature derives the flag again', () => {
    const handler = ([a, L]: ReadonlyArray<any>, { engine }: any) =>
      engine.number((a.re ?? 0) * 100 + (L?.count ?? -1));
    // Extension in place (`extend: true`): from every position mapped to a
    // mixed signature.
    const engine = new ComputeEngine();
    engine.declare('g', {
      signature:
        '(a: broadcastable<number>, b: broadcastable<number>) -> number',
      evaluate: handler,
    });
    expect(mapsEveryOperand(engine.lookupDefinition('g')!.operator)).toBe(true);
    engine.declare(
      'g',
      // A wider signature, as an extension requires: `L` binds whole.
      { signature: '(a: broadcastable<number>, L: value) -> number' },
      { extend: true } as any
    );
    const def = engine.lookupDefinition('g')!.operator!;
    expect(mapsEveryOperand(def)).toBe(false);
    // `L` binds whole: its count is read once per mapped `a`.
    expect(
      engine.box(['g', ['List', 1, 2], ['List', 1, 2, 3]]).evaluate().json
    ).toEqual(['List', 103, 203]);
    // A copy of the definition that gives a mixed signature.
    const e2 = new ComputeEngine();
    e2.declare('g2', {
      signature:
        '(a: broadcastable<number>, b: broadcastable<number>) -> number',
      evaluate: handler,
    });
    e2.declare('g3', {
      ...(e2.lookupDefinition('g2')!.operator! as any),
      name: 'g3',
      signature: '(a: broadcastable<number>, L: list<number>) -> number',
    });
    expect(mapsEveryOperand(e2.lookupDefinition('g3')!.operator)).toBe(false);
    expect(
      e2.box(['g3', ['List', 1, 2], ['List', 1, 2, 3]]).evaluate().json
    ).toEqual(['List', 103, 203]);
  });

  test('a list at a whole position of a handler is refused at boxing, on every route', () => {
    const engine = new ComputeEngine();
    engine.declare('h', {
      signature: '(a: broadcastable<number>, n: number) -> number',
      evaluate: ([a, n], { engine }) =>
        engine.number((a.re ?? 0) + (n.re ?? 0)),
    });
    for (const expr of [
      engine.box(['h', 1, ['List', 1, 2]]),
      engine.parse('h(1, [1, 2])'),
    ]) {
      expect(expr.type.toString()).toBe('error');
      expect(expr.toString()).toContain('incompatible-type');
    }
    expect(engine.box(['h', ['List', 1, 2], 3]).evaluate().json).toEqual([
      'List',
      4,
      5,
    ]);
  });

  test('an extension of a library definition that keeps its parameters, or adds an overload, still maps', () => {
    const pure = new ComputeEngine();
    pure.declare('Sin', { pure: true } as any, { extend: true } as any);
    expect(pure.box(['Sin', ['List', 1, 2]]).evaluate().json).toEqual([
      'List',
      ['Sin', 1],
      ['Sin', 2],
    ]);
    const added = new ComputeEngine();
    added.declare(
      'Sin',
      { addSignature: '(string) -> number' } as any,
      { extend: true } as any
    );
    expect(added.box(['Sin', ['List', 1, 2]]).evaluate().json).toEqual([
      'List',
      ['Sin', 1],
      ['Sin', 2],
    ]);
  });

  test('an added overload that takes a collection whole ends the operator-wide map', () => {
    const declared = () => {
      const engine = new ComputeEngine();
      engine.declare('f', {
        signature: '(x: broadcastable<real>) -> real',
        evaluate: (ops, { engine }) =>
          engine.number(
            ops.length === 2
              ? (ops[0].count ?? -1) * 10 + (ops[1].count ?? -1)
              : (ops[0].re ?? 0) + 1
          ),
      });
      return engine;
    };
    // An overload with scalar parameters: the calls that mapped still map.
    const scalar = declared();
    scalar.declare(
      'f',
      { addSignature: '(string, string) -> real' } as any,
      { extend: true } as any
    );
    expect(mapsEveryOperand(scalar.lookupDefinition('f')!.operator)).toBe(true);
    expect(scalar.box(['f', ['List', 1, 2]]).evaluate().json).toEqual([
      'List',
      2,
      3,
    ]);
    // An overload that takes a list whole at the position that `x` declares
    // `broadcastable<real>`: `f([1, 2])` would give the list whole to the
    // handler, so the extension is refused and the old definition stays.
    const whole = declared();
    expect(() =>
      whole.declare(
        'f',
        { addSignature: '(list<real>, list<real>) -> real' } as any,
        { extend: true } as any
      )
    ).toThrow(
      'Cannot extend `f`: the overload `(x: broadcastable<real>) -> real` declares the parameter at position 1 as `broadcastable`, but another overload takes a list whole at that position'
    );
    expect(whole.box(['f', ['List', 1, 2]]).evaluate().json).toEqual([
      'List',
      2,
      3,
    ]);
  });

  // CE-2596: an added overload that leaves a declared `broadcastable<T>`
  // position bound whole would give a list whole to the arm's handler.
  test('an added overload that binds whole a position that an arm declares broadcastable<T> is refused', () => {
    const listFirst = new ComputeEngine();
    listFirst.declare('H', {
      signature: '(list<number>) -> number',
      evaluate: (ops, { engine }) => engine.number(ops[0].nops),
    });
    expect(() =>
      listFirst.declare(
        'H',
        { addSignature: '(broadcastable<number>, string) -> number' } as any,
        { extend: true } as any
      )
    ).toThrow(
      'Cannot extend `H`: the overload `(broadcastable<number>, string) -> number` declares the parameter at position 1 as `broadcastable`, but another overload takes a list whole at that position'
    );
    // The old definition stays.
    expect(listFirst.box(['H', ['List', 5, 7]]).evaluate().json).toBe(2);

    // Two arms that declare different cells at a position.
    const cells = new ComputeEngine();
    cells.declare('H', {
      signature: '(broadcastable<integer>, string) -> string',
      evaluate: ([x], { engine }) => engine.string(`${x.re}`),
    });
    expect(() =>
      cells.declare(
        'H',
        { addSignature: '(broadcastable<string>, number) -> string' } as any,
        { extend: true } as any
      )
    ).toThrow('another overload declares a different element type');
    expect(cells.box(['H', ['List', 5, 7], "'a'"]).evaluate().json).toEqual([
      'List',
      "'5'",
      "'7'",
    ]);

    // Arms with different result types.
    const results = new ComputeEngine();
    results.declare('H', { signature: '(integer) -> boolean' });
    expect(() =>
      results.declare(
        'H',
        { addSignature: '(broadcastable<real>, any*) -> string' } as any,
        { extend: true } as any
      )
    ).toThrow('the overloads have different result types');

    // A position that the old set already binds whole does not refuse an
    // overload that adds fixed parameters.
    const variadic = new ComputeEngine();
    variadic.declare('K', {
      signature:
        '((broadcastable<number>*) -> number) & ((list<number>*) -> number)',
    });
    expect(() =>
      variadic.declare(
        'K',
        { addSignature: '(string, string) -> number' } as any,
        { extend: true } as any
      )
    ).not.toThrow();

    // An operator declared without a signature: its inferred signature takes
    // every call first.
    const inferred = new ComputeEngine();
    inferred.declare('G', { evaluate: (ops, { engine }) => engine.number(1) });
    expect(() =>
      inferred.declare(
        'G',
        { addSignature: '(broadcastable<number>) -> number' } as any,
        { extend: true } as any
      )
    ).not.toThrow();
  });

  // GitHub #700: trailing options added to a library function keep the
  // mapping of a position that the added overload declares broadcastable<T>.
  test('an added overload maps the positions it declares broadcastable<T>', () => {
    const engine = new ComputeEngine();
    engine.declare(
      'IsPrime',
      { addSignature: '(broadcastable<number>, any*) -> boolean' } as any,
      { extend: true } as any
    );
    expect(engine.box(['IsPrime', ['List', 5, 7]]).evaluate().json).toEqual([
      'List',
      'True',
      'True',
    ]);
    const withOption = engine.box(['IsPrime', ['List', 5, 8], 'x']);
    expect(withOption.type.toString()).toBe('list<boolean^2>');
    expect(withOption.evaluate().json).toEqual(['List', 'True', 'False']);
    expect(engine.box(['IsPrime', 7, 'x']).evaluate().json).toBe('True');
    // A ragged list maps as for a declaration with that signature.
    expect(
      engine.box(['IsPrime', ['List', ['List', 5, 4], ['List', 7]]]).evaluate()
        .json
    ).toEqual(['List', ['List', 'True', 'False'], ['List', 'True']]);
    // `number` at the first position takes a list whole: an error.
    const plain = new ComputeEngine();
    plain.declare(
      'IsPrime',
      { addSignature: '(number, any*) -> boolean' } as any,
      { extend: true } as any
    );
    expect(plain.box(['IsPrime', ['List', 5, 7]]).evaluate().operator).toBe(
      'Error'
    );
  });

  test('an asynchronous-only mixed operator maps its broadcastable<T> position', async () => {
    const engine = new ComputeEngine();
    engine.declare('am', {
      signature: '(a: broadcastable<number>, L: list<number>) -> number',
      evaluateAsync: async ([a, L], { engine }) =>
        engine.number((a.re ?? 0) * 100 + (L.count ?? -1)),
    } as any);
    const value = await engine
      .box(['am', ['List', 1, 2], ['List', 1, 2, 3]])
      .evaluateAsync();
    expect(value.json).toEqual(['List', 103, 203]);
  });

  test('a conditional is lifted at a mapped position only', () => {
    const engine = new ComputeEngine();
    engine.declare('hc', {
      signature: '(a: broadcastable<number>, context: any) -> number',
      evaluate: ([a]) => a,
    });
    expect(engine.box(['hc', 1, ['If', 'c', 2]]).evaluate().json).toBe(1);
    expect(engine.box(['hc', ['If', 'c', 3], 5]).evaluate().json).toEqual([
      'If',
      'c',
      3,
    ]);
    expect(ce.box(['Sin', ['If', 'c', 3]]).evaluate().json).toEqual([
      'If',
      'c',
      ['Sin', 3],
    ]);
  });

  test('a tuple beside a list at two mapped positions is refused: the tuple is not repeated in each cell', () => {
    const engine = new ComputeEngine();
    engine.declare('h2', {
      signature:
        '(a: broadcastable<number>, b: broadcastable<number>, L: list<number>) -> number',
      evaluate: ([a, b], { engine }) =>
        engine.number((a.re ?? 0) + (b.re ?? 0)),
    });
    engine.declare(
      'g',
      '(a: broadcastable<number>, b: broadcastable<number>) -> number'
    );
    engine.assign('g', engine.box(['Function', ['Add', 'a', 'b'], 'a', 'b']));
    for (const expr of [
      engine.box(['h2', ['Tuple', 1, 2], ['List', 3, 4], ['List', 1]]),
      engine.box(['g', ['Tuple', 1, 2], ['List', 3, 4]]),
    ]) {
      expect(expr.type.toString()).toBe('error');
      const value = expr.evaluate();
      expect(value.operator).toBe('Error');
      expect(JSON.stringify(value.json)).toContain("'incompatible-type'");
    }
  });

  test('an extension that gives the key `broadcastable` is refused, and the old definition stays', () => {
    const engine = new ComputeEngine();
    engine.declare('g', {
      signature:
        '(a: broadcastable<number>, b: broadcastable<number>) -> number',
      evaluate: ([a, L], { engine }) =>
        engine.number((a.re ?? 0) * 100 + (L.count ?? L.re ?? -1)),
    });
    expect(() =>
      engine.declare(
        'g',
        {
          signature: '(a: broadcastable<number>, L: value) -> number',
          broadcastable: true,
        } as any,
        { extend: true } as any
      )
    ).toThrow('`g`: the key `broadcastable` was removed');
    expect(
      engine.box(['g', ['List', 1, 2], ['List', 3, 4]]).evaluate().json
    ).toEqual(['List', 103, 204]);
    // An extension of a library operator that does not map is refused too.
    expect(() =>
      engine.declare(
        'Max',
        { broadcastable: true } as any,
        {
          extend: true,
        } as any
      )
    ).toThrow('`Max`: the key `broadcastable` was removed');
    // `false` is refused too: an extension cannot turn the mapping off.
    expect(() =>
      engine.declare(
        'Sin',
        { broadcastable: false } as any,
        {
          extend: true,
        } as any
      )
    ).toThrow('`Sin`: the key `broadcastable` was removed');
  });

  test('a tuple beside a list at a user function is refused: the tuple is not repeated in each cell', () => {
    const engine = new ComputeEngine();
    engine.declare(
      'u',
      '(a: broadcastable<number>, b: broadcastable<number>) -> number'
    );
    engine.assign('u', engine.box(['Function', ['Add', 'a', 'b'], 'a', 'b']));
    engine.declare('u2', {
      type: '(a: broadcastable<number>, b: broadcastable<number>) -> number',
      value: engine.box(['Function', ['Add', 'a', 'b'], 'a', 'b']),
    } as any);
    for (const name of ['u', 'u2']) {
      const expr = engine.box([name, ['Tuple', 1, 2], ['List', 3, 4]]);
      expect(expr.type.toString()).toBe('error');
      const value = expr.evaluate();
      expect(value.operator).toBe('Error');
      expect(JSON.stringify(value.json)).toContain("'incompatible-type'");
    }
  });

  test('a list of restricted cells at a mapped position maps each cell', () => {
    const engine = mixEngine();
    engine.declare('all', {
      signature: '(a: broadcastable<number>) -> number',
      evaluate: ([a], { engine }) => engine.number((a.re ?? 0) * 100 + 3),
    });
    const cells = ['List', ['If', 'c', 1], ['If', 'c', 2]];
    const expected = ['List', ['If', 'c', 103], ['If', 'c', 203]];
    expect(
      engine.box(['mix', cells, ['List', 1, 2, 3]]).evaluate().json
    ).toEqual(expected);
    expect(engine.box(['all', cells]).evaluate().json).toEqual(expected);
  });

  test('a user function declared with a signature and no value refuses a list at a scalar sibling', () => {
    const engine = new ComputeEngine();
    engine.declare('f', '(x: broadcastable<number>, n: number) -> number');
    expect(engine.box(['f', 1, ['List', 1, 2]]).isValid).toBe(false);
  });
});

describe('STAGE A: CE-1966', () => {
  test('k: (a: broadcastable<value>) -> value maps one rank, as typed', () => {
    const engine = new ComputeEngine();
    engine.declare('k', {
      signature: '(a: broadcastable<value>) -> value',
      evaluate: (_, { engine }) => engine.number(2),
    });
    const expr = engine.box(['k', ['List', 1, 2]]);
    expect(expr.type.toString()).toBe('list<value^2>');
    const value = expr.evaluate();
    expect(value.json).toEqual(['List', 2, 2]);
    expect(value.type.matches(expr.type)).toBe(true);
    // One rank: an element that is a list binds whole.
    expect(
      engine.box(['k', ['List', ['List', 1, 2], ['List', 3]]]).evaluate().json
    ).toEqual(['List', 2, 2]);
  });

  test('h: (a: broadcastable<number>, L: list<number>) -> number maps a, as typed', () => {
    const engine = new ComputeEngine();
    engine.declare('h', {
      signature: '(a: broadcastable<number>, L: list<number>) -> number',
      evaluate: ([a, L], { engine }) =>
        engine.number(100 + (a.re ?? NaN) + L.nops),
    });
    const expr = engine.box(['h', ['List', 1, 2], ['List', 1, 2, 3]]);
    expect(expr.type.toString()).toBe('vector<2>');
    const value = expr.evaluate();
    expect(value.json).toEqual(['List', 104, 105]);
    expect(value.type.matches(expr.type)).toBe(true);
    expect(engine.box(['h', 1, ['List', 1, 2, 3]]).evaluate().json).toBe(104);
  });

  test('a nested list at a broadcastable<value> position binds its elements whole, sync and async', async () => {
    const engine = new ComputeEngine();
    engine.declare('k', {
      signature: '(a: broadcastable<value>) -> value',
      evaluate: ([a], { engine }) => engine.number(a.nops),
    });
    const nested = ['k', ['List', ['List', 1, 2], ['List', 3]]];
    expect(engine.box(nested).evaluate().json).toEqual(['List', 2, 1]);
    expect((await engine.box(nested).evaluateAsync()).json).toEqual([
      'List',
      2,
      1,
    ]);
  });
});

describe('STAGE A: tuples', () => {
  test('a user function with a broadcastable<number> parameter refuses a tuple', () => {
    // No function maps over a tuple: `incompatible-type`.
    expect(
      epsil('function u(x: broadcastable<number>) { x + 1 }\nu((1, 2))')
    ).toMatch(
      /^Error\(ErrorCode\("incompatible-type", "broadcastable<number>"/
    );
    // A list of points is a list of errors, one per cell.
    const cells = epsil(
      'function u(x: broadcastable<number>) { x + 1 }\nu([(1, 2), (3, 4)])'
    );
    expect(cells.match(/incompatible-type/g)).toHaveLength(2);
    expect(cells.startsWith('[Error(')).toBe(true);
  });

  test('an untyped and a scalar parameter refuse a tuple', () => {
    expect(epsil('function u(x: number) { x + 1 }\nu((1, 2))')).toBe(
      'Error(ErrorCode("incompatible-type", "number", "tuple<integer, integer>"), (1, 2))'
    );
    expect(epsil('function u(x) { x + 1 }\nu((1, 2))')).toBe(
      'Error(ErrorCode("incompatible-type", "tuple", "number"))'
    );
  });
});

describe('STAGE A: the overload-set exception is unchanged', () => {
  test('a clause set with a broadcastable<value> clause binds a list whole', () => {
    expect(
      epsil(
        'function m(x: broadcastable<value>) { (x, x) }\nfunction m(s: string) { s }\nm([1, 2])'
      )
    ).toBe('([1,2], [1,2])');
  });
});

describe('STAGE A: Mandelbrot and Julia do not map', () => {
  test('a list at c is incompatible-type', () => {
    const expr = ce.box(['Mandelbrot', ['List', 0, 1], 10]);
    expect(expr.type.toString()).toBe('error');
    expect(JSON.stringify(expr.evaluate().json)).toContain(
      "'incompatible-type'"
    );
    expect(
      JSON.stringify(ce.box(['Julia', 0, ['List', 0, 1], 10]).evaluate().json)
    ).toContain("'incompatible-type'");
    expect(ce.box(['Mandelbrot', 0, 10]).evaluate().json).toBe(1);
  });
});

test.each(['Mod', 'Round', 'Floor', 'Ceil', 'Truncate'])(
  '%s preserves the mapped shape with a scalar marker',
  async (name) => {
    for (const marker of ['NaN', 'Missing']) {
      const expr = ce.box([name, ['List', 1, 2], marker]);
      const expected = ['List', marker, marker];
      expect(expr.type.matches('list')).toBe(true);
      expect(expr.simplify().evaluate().json).toEqual(expected);
      expect((await expr.evaluateAsync()).json).toEqual(expected);
    }
  }
);

test('a computed rounding step stays exact and must be scalar', async () => {
  const e = new ComputeEngine();
  e.assign('step', e.box(['Rational', 1, 3]));
  const call = e.box(['Floor', ['List', 1], 'step']);
  expect(call.N().toString()).toBe('[1]');
  const conditional = e.box([
    'Floor',
    ['List', 1, 2],
    ['If', ['Less', 'u', 0], ['List', 1, 2], 2],
  ]);
  e.assign('u', -1);
  expect(conditional.evaluate().toString()).toContain('incompatible-type');
  expect((await conditional.evaluateAsync()).toString()).toContain('incompatible-type');
});
