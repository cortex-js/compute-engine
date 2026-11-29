import { ComputeEngine } from '../../src/compute-engine';
import { parseType } from '../../src/common/type/parse';
import { typeToString } from '../../src/common/type/serialize';
import {
  unwrapBroadcastableParams,
  wrapBroadcastableParams,
} from '../../src/compute-engine/boxed-expression/callback-broadcast-admission';

/**
 * Phase 1 of the parameter-binding model
 * (`docs/plans/2026-11-28-binding-model-phase1-implementation.md`): a library
 * definition declares its mapped parameters `broadcastable<T>` instead of
 * setting `broadcastable: true`, and its `broadcastable` flag is derived from
 * the signature. No value changes. Every library definition with the flag
 * was migrated by a codemod, except the 12 whose parameter can hold a list or
 * is a type variable; the expected values were measured on the source before
 * the migration (`d145ae26d`).
 */

const ce = new ComputeEngine();

function evaluated(json: unknown): unknown {
  return ce.box(json as any).evaluate().json;
}

function numeric(json: unknown): unknown {
  return ce.box(json as any).N().json;
}

describe('BROADCASTABLE SIGNATURES: the derived flag', () => {
  test.each(['Sin', 'Factorial', 'And', 'BesselJ', 'Ceil'])(
    '%s is broadcastable without the flag',
    (name) => {
      expect(ce.lookupDefinition(name)?.operator?.broadcastable).toBe(true);
    }
  );

  test('the declared signatures show broadcastable<T>; the working ones do not', () => {
    const declared = (name: string): string =>
      (
        ce.lookupDefinition(name)!.operator! as unknown as {
          declaredSignature: { toString(): string };
        }
      ).declaredSignature.toString();
    expect(declared('Sin')).toBe('(broadcastable<complex | quantity>) -> number');
    expect(declared('And')).toBe('(broadcastable<boolean>+) -> boolean');
    expect(declared('Ceil')).toBe(
      '(x: broadcastable<real | signed_infinity | ~oo>, step: broadcastable<real>?) -> real | signed_infinity | ~oo'
    );
    // The type of the symbol is read by typing (`Composition`, `D`), so it
    // is the working signature, as before the migration.
    expect(ce.box('Sin').type.toString()).toBe('(complex | quantity) -> number');
  });

  test.each(['Mandelbrot', 'Julia', 'Power', 'Multiply', 'Floor'])(
    '%s is migrated',
    (name) => {
      const def = ce.lookupDefinition(name)!.operator!;
      expect(def.broadcastable).toBe(true);
      expect(def.signature.toString()).not.toContain('broadcastable<');
      expect(
        (def as unknown as { declaredSignature: { toString(): string } })
          .declaredSignature.toString()
      ).toContain('broadcastable<');
    }
  );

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
    'Chop',
    'Symbol',
  ])(
    '%s keeps the flag: a parameter can hold a list or is a type variable',
    (name) => {
      const def = ce.lookupDefinition(name)!.operator!;
      expect(def.broadcastable).toBe(true);
      expect(ce.box(name).type.toString()).not.toContain('broadcastable<');
    }
  );

  test('validation and error texts read the working signature', () => {
    expect(ce.box(['Sin', ['List', 'True', 'False']]).isValid).toBe(false);
    expect(ce.box(['Sin', "'a'"]).toString()).toBe(
      'sin(Error(ErrorCode("incompatible-type", "complex | quantity", "string"), "a"))'
    );
    expect(ce.box(['And', 'A', 'B']).type.toString()).toBe('boolean');
  });

  test('an external definition with the flag still maps, with no warning', () => {
    // The deprecation of the flag waits for phase 2: until then a handler
    // operator maps only through the flag (CE-1966).
    const engine = new ComputeEngine();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      engine.declare('twice', {
        signature: '(number) -> number',
        broadcastable: true,
        evaluate: ([x], { engine }) => engine.number((x.re ?? 0) * 2),
      });
      expect(
        engine.box(['twice', ['List', 1, 2]]).evaluate().json
      ).toEqual(['List', 2, 4]);
      expect(engine.box(['twice', 3]).evaluate().json).toBe(6);
      expect(warn).not.toHaveBeenCalled();
    } finally {
      warn.mockRestore();
    }
  });

  test('an external definition with a broadcastable<T> parameter keeps its flag', () => {
    const engine = new ComputeEngine();
    engine.declare('h', {
      signature: '(a: broadcastable<number>, L: list<number>) -> number',
      evaluate: ([a, L], { engine }) =>
        engine.number((a.re ?? 0) * 100 + (L.count ?? -1)),
    });
    expect(engine.lookupDefinition('h')?.operator?.broadcastable).toBe(false);
    // `L` binds whole, as before the migration.
    expect(engine.box(['h', 1, ['List', 1, 2, 3]]).evaluate().json).toBe(103);
  });

  test('an external definition with no flag is typed as its handler binds a list (CE-1966)', () => {
    // The handler receives the list whole at a `broadcastable<T>` parameter
    // until phase 2 maps it, so the type of the call is not lifted.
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
    expect(k.type.toString()).toBe('value');
    expect(k.evaluate().json).toBe(2);
    const h = engine.box(['h', ['List', 1, 2], ['List', 1, 2, 3]]);
    expect(h.type.toString()).toBe('number');
    expect(h.evaluate().type.matches('number')).toBe(true);
    expect(engine.box(['h', 1, ['List', 1, 2, 3]]).type.toString()).toBe(
      'number'
    );
    // The descriptor route: the call as an operand of another call.
    expect(
      engine
        .box(['Add', ['h', ['List', 1, 2], ['List', 1, 2, 3]], 1])
        .type.toString()
    ).toBe('number');
    // A type variable binds the list whole, as the handler receives it.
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
    expect(
      engine
        .box(['g', ['List', ['List', 1, 2], ['List', 3, 4]]])
        .type.toString()
    ).toBe('matrix<integer^(2x2)>');
    expect(engine.box(['g', 3]).type.toString()).toBe('integer');
    // The descriptor route: the call in the body of a function literal.
    const applied = engine.box([
      'Apply',
      ['Function', ['g', 'x'], 'x'],
      ['List', 1, 2],
    ]);
    expect(applied.type.toString()).toBe('vector<integer^2>');
    expect(applied.evaluate().json).toEqual(['List', 1, 2]);
    expect(
      engine
        .box(['Apply', ['Function', ['k', 'x'], 'x'], ['List', 1, 2]])
        .type.toString()
    ).toBe('value');
    // With the flag, the call maps and its type is lifted.
    engine.declare('m', {
      signature: '(a: broadcastable<number>) -> number',
      broadcastable: true,
      evaluate: ([a], { engine }) => engine.number((a.re ?? 0) * 2),
    });
    const m = engine.box(['m', ['List', 1, 2]]);
    expect(m.type.toString()).toBe('vector<2>');
    expect(m.evaluate().json).toEqual(['List', 2, 4]);
  });
});

describe('BROADCASTABLE SIGNATURES: acceptance values', () => {
  test('Sin over a tuple maps the components', () => {
    expect(evaluated(['Sin', ['Tuple', 1, 2]])).toEqual([
      'Tuple',
      ['Sin', 1],
      ['Sin', 2],
    ]);
  });

  test('Power of a tuple and a list reads the tuple by position', () => {
    expect(evaluated(['Power', ['Tuple', 1, 2], ['List', 3, 4]])).toEqual([
      'List',
      1,
      16,
    ]);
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
    expect(expr.type.toString()).toBe(
      'list<list<any> | real | tuple> | real | tuple'
    );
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

  test('Factorial over a list and a tuple', () => {
    expect(ce.box(['Factorial', ['List', 3, 4]]).type.toString()).toBe(
      'vector<2>'
    );
    expect(evaluated(['Factorial', ['List', 3, 4]])).toEqual(['List', 6, 24]);
    expect(evaluated(['Factorial', ['Tuple', 3, 4]])).toEqual([
      'Tuple',
      6,
      24,
    ]);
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
    ).toEqual([
      'List',
      ['List', 'True', 'False'],
      ['List', 'True', 'True'],
    ]);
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

  test('Ceil maps the value and the step', () => {
    expect(ce.box(['Ceil', ['List', 1.2, 2.5]]).type.toString()).toBe(
      'vector<integer^2>'
    );
    expect(evaluated(['Ceil', ['List', 1.2, 2.5]])).toEqual(['List', 2, 3]);
    expect(
      evaluated(['Ceil', ['List', 1.2, 2.5], ['List', 0.5, 2]])
    ).toEqual(['List', 1.5, 4]);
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
      engine
        .box(['g', ['List', ['List', 1, 2], ['List', 3, 4, 5]]])
        .evaluate().json
    ).toEqual(['List', 2, 3]);
  });

  test('a function literal definition with a broadcastable<value> parameter maps one rank', () => {
    const engine = new ComputeEngine();
    engine.declare('g', {
      signature: '(x: broadcastable<value>) -> value',
      evaluate: ['Function', ['Length', 'x'], 'x'],
    });
    expect(engine.lookupDefinition('g')?.operator?.broadcastable).toBe(false);
    expect(
      engine
        .box(['g', ['List', ['List', 1, 2], ['List', 3, 4, 5]]])
        .evaluate().json
    ).toEqual(['List', 2, 3]);
  });
});

describe('BROADCASTABLE SIGNATURES: unwrap and wrap', () => {
  test.each([
    '(broadcastable<number>, number*) -> number',
    '(number, broadcastable<number>*) -> number',
    '(x: broadcastable<real>, step: real?) -> real',
  ])('%s round-trips', (sig) => {
    const declared = parseType(sig);
    const split = unwrapBroadcastableParams(declared)!;
    expect(typeToString(split.working)).not.toContain('broadcastable<');
    expect(typeToString(wrapBroadcastableParams(split.working, split.mask))).toBe(
      typeToString(declared)
    );
  });
});
