import { ComputeEngine } from '../../../src/compute-engine';

//
// `DeclareType` — the engine form behind an Epsil `type` declaration.
//
// `["DeclareType", name, type, attributes?]`, a direct statement of a
// `Program`, registers a type: nominal by default, a structural alias with an
// `alias -> True` attribute. The name and type operands are held raw
// (canonicalizing them would auto-declare the names as variables). The
// registration happens both at canonicalization time (so later statements in
// the same program see the type) and at evaluation time; the two are
// idempotent. Outside a program (the box route, a nested block, a handler
// that boxes one while a program runs) it is an error and registers nothing.
//
// A type declaration mutates the engine's scope, so every block below uses a
// fresh `ComputeEngine`.
//

const ALIAS = ['Dictionary', ['KeyValuePair', 'alias', 'True']] as any;

/** True when `ce.type(name)` resolves. */
const resolves = (ce: ComputeEngine, name: string): boolean => {
  try {
    ce.type(name);
    return true;
  } catch {
    return false;
  }
};

describe('DeclareType nominal', () => {
  const ce = new ComputeEngine();

  test('evaluates to Nothing and registers the type', () => {
    const r = ce
      .box([
        'Program',
        ['DeclareType', 'point', { str: 'tuple<x: integer, y: integer>' }],
      ])
      .evaluate();
    expect(r.json).toBe('Nothing');
    expect(ce.type('point').toString()).toBe('point');
  });

  test('is nominal: a structurally identical type does not match', () => {
    expect(
      ce.type('tuple<x: integer, y: integer>').matches(ce.type('point'))
    ).toBe(false);
  });
});

describe('DeclareType alias', () => {
  const ce = new ComputeEngine();

  test('`alias -> True` declares a structural alias', () => {
    const r = ce
      .box([
        'Program',
        [
          'DeclareType',
          'point',
          { str: 'tuple<x: integer, y: integer>' },
          ALIAS,
        ],
      ])
      .evaluate();
    expect(r.json).toBe('Nothing');
    expect(
      ce.type('tuple<x: integer, y: integer>').matches(ce.type('point'))
    ).toBe(true);
  });
});

describe('DeclareType outside a program', () => {
  test('the box route is refused and registers nothing, also when canonical', () => {
    const ce = new ComputeEngine();
    const boxed = ce.box(['DeclareType', 'boxpt', { str: 'integer' }]);
    // The canonical handler refuses: nothing is registered at
    // canonicalization either.
    expect(boxed.toString()).toContain('declaration-outside-program');
    expect(resolves(ce, 'boxpt')).toBe(false);
    expect(boxed.evaluate().toString()).toContain(
      'declaration-outside-program'
    );
    expect(resolves(ce, 'boxpt')).toBe(false);
  });

  test('`ce.function()` is refused like the box route', () => {
    const ce = new ComputeEngine();
    const r = ce
      .function('DeclareType', [
        ce.symbol('point'),
        ce.string('tuple<integer, integer>'),
      ])
      .evaluate();
    expect(r.toString()).toContain('declaration-outside-program');
    expect(resolves(ce, 'point')).toBe(false);
  });

  test('a sum type, a protocol and a conformance are refused too', () => {
    const ce = new ComputeEngine();
    const sum = ce.box([
      'DeclareSumType',
      'shape',
      ['Tuple', { str: 'circle' }, { str: 'number' }],
    ]);
    expect(sum.evaluate().toString()).toContain('declaration-outside-program');
    expect(resolves(ce, 'shape')).toBe(false);
    expect(resolves(ce, 'circle')).toBe(false);
    const protocol = ce.box(['DeclareProtocol', 'Marker']);
    expect(protocol.evaluate().toString()).toContain(
      'declaration-outside-program'
    );
    expect(ce._protocolRegistry.Marker).toBeUndefined();
    ce.declareProtocol('Marker', {});
    const conformance = ce.box([
      'DeclareConformance',
      { str: 'string' },
      ['List', 'Marker'],
    ]);
    expect(conformance.evaluate().toString()).toContain(
      'declaration-outside-program'
    );
    expect(ce._protocolRegistry.Marker.conformances).toEqual([]);
  });

  test('a declaration in a function body of a program is refused', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Program',
        [
          'Apply',
          [
            'Function',
            ['Block', ['DeclareType', 'inner', { str: 'integer' }], 1],
          ],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('invalid-type-declaration');
    expect(resolves(ce, 'inner')).toBe(false);
  });

  test('a declaration that a handler boxes while a program runs is refused', () => {
    // The program's own statements declare; a `DeclareType` boxed again by
    // an operator's handler during the run is not a statement of it.
    const ce = new ComputeEngine();
    ce.declare('declareInside', {
      signature: '() -> any',
      evaluate: (_ops, { engine }) =>
        engine.box(['DeclareType', 'reentrant', { str: 'integer' }]).evaluate(),
    });
    const r = ce
      .box([
        'Program',
        ['DeclareType', 'outer', { str: 'integer' }],
        ['declareInside'],
      ])
      .evaluate();
    expect(r.toString()).toContain('declaration-outside-program');
    expect(resolves(ce, 'reentrant')).toBe(false);
    // The statement of the program declared.
    expect(resolves(ce, 'outer')).toBe(true);
  });
});

describe('ce.declareType()', () => {
  test('declares a type, and throws on a second declaration', () => {
    const ce = new ComputeEngine();
    ce.declareType('hostpt', 'tuple<integer, integer>');
    expect(ce.type('hostpt').toString()).toBe('hostpt');
    expect(() => ce.declareType('hostpt', 'integer')).toThrow(
      /already defined/
    );
  });

  test('throws on a type that does not parse, and declares nothing', () => {
    const ce = new ComputeEngine();
    expect(() => ce.declareType('badpt', 'tuple<integer')).toThrow();
    expect(resolves(ce, 'badpt')).toBe(false);
  });

  test('works while a program runs, as a unit of its own', () => {
    // A host call made by a handler during a program is not a statement of
    // the program, and does not collide with the program's declarations.
    const ce = new ComputeEngine();
    ce.declare('declareHost', {
      signature: '() -> nothing',
      evaluate: (_ops, { engine }) => {
        engine.declareType('fromhost', 'integer');
        return engine.Nothing;
      },
    });
    const r = ce
      .box([
        'Program',
        ['declareHost'],
        ['DeclareType', 'fromprogram', { str: 'integer' }],
      ])
      .evaluate();
    expect(r.json).toBe('Nothing');
    expect(resolves(ce, 'fromhost')).toBe(true);
    expect(resolves(ce, 'fromprogram')).toBe(true);
  });
});

describe('DeclareType string name', () => {
  test('a string name operand works like a symbol name', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Program',
      [
        'DeclareType',
        { str: 'point' },
        { str: 'tuple<integer, integer>' },
        ALIAS,
      ],
    ]).evaluate();
    expect(ce.type('tuple<integer, integer>').matches(ce.type('point'))).toBe(
      true
    );
  });
});

describe('DeclareType with Declare', () => {
  test('a declared type can annotate a `Declare`', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Program',
      ['DeclareType', 'point', { str: 'tuple<integer, integer>' }, ALIAS],
    ]).evaluate();
    const r = ce
      .box(['Declare', 'p', { str: 'point' }, ['Tuple', 1, 2]])
      .evaluate();
    expect(r.toString()).toBe('(1, 2)');
    expect(ce.box('p').type.toString()).toBe('point');
  });

  test('regression: a host-declared type resolves on the box route', () => {
    // `Declare`'s evaluate handler used to call `parseType()` without the
    // engine's type resolver, so a user type name always failed to parse.
    const ce = new ComputeEngine();
    ce.declareType('point', 'tuple<integer, integer>', { alias: true });
    const r = ce
      .box(['Declare', 'p', { str: 'point' }, ['Tuple', 1, 2]])
      .evaluate();
    expect(r.toString()).toBe('(1, 2)');
    expect(ce.box('p').type.toString()).toBe('point');
  });
});

describe('DeclareType redeclaration', () => {
  test('a later program in the same scope is refused: type-redefinition', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Program',
      ['DeclareType', 'r', { str: 'tuple<integer, integer>' }, ALIAS],
    ]).evaluate();
    expect(ce.type('tuple<integer, integer>').matches(ce.type('r'))).toBe(true);

    const r = ce
      .box([
        'Program',
        ['DeclareType', 'r', { str: 'tuple<string, string, string>' }, ALIAS],
      ])
      .evaluate();
    expect(r.toString()).toContain('type-redefinition');
    expect(ce.type('tuple<integer, integer>').matches(ce.type('r'))).toBe(true);
  });

  test('a program in a pushed scope shadows the type', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Program',
      ['DeclareType', 'r', { str: 'tuple<integer, integer>' }, ALIAS],
    ]).evaluate();
    ce.pushScope();
    ce.box([
      'Program',
      ['DeclareType', 'r', { str: 'tuple<string, string, string>' }, ALIAS],
    ]).evaluate();
    expect(ce.type('tuple<string, string, string>').matches(ce.type('r'))).toBe(
      true
    );
    ce.popScope();
    expect(ce.type('tuple<integer, integer>').matches(ce.type('r'))).toBe(true);
  });

  test('a host-declared type is not replaced: error value, definition intact', () => {
    const ce = new ComputeEngine();
    ce.declareType('q', 'tuple<integer, integer>', { alias: true });
    const r = ce
      .box([
        'Program',
        ['DeclareType', 'q', { str: 'tuple<string, string>' }, ALIAS],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('invalid-type-declaration');
    // The host definition is untouched.
    expect(ce.type('tuple<integer, integer>').matches(ce.type('q'))).toBe(true);
    expect(ce.type('tuple<string, string>').matches(ce.type('q'))).toBe(false);
  });
});

describe('DeclareType is top-level only', () => {
  // Types are engine-global (ruled 2026-08-10): a `DeclareType` nested in a
  // Block (or any function body) is a hard error, and registers nothing.
  test('a DeclareType nested in a Block is an error and registers nothing', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Block',
        ['DeclareType', 'localpt', { str: 'tuple<integer, integer>' }, ALIAS],
        42,
      ])
      .evaluate();
    expect(r.toString()).toContain('invalid-type-declaration');
    expect(resolves(ce, 'localpt')).toBe(false);
  });

  test('at the top level of a program it registers', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Program',
        ['DeclareType', 'toppt', { str: 'tuple<integer, integer>' }, ALIAS],
      ])
      .evaluate();
    expect(r.json).toBe('Nothing');
    expect(resolves(ce, 'toppt')).toBe(true);
  });

  test('a host-forged pre-pass frame name does not bypass the rule', () => {
    // The Epsil static pre-pass frame is a top-level surrogate, but it is
    // recognized by frame name AND the engine's internal
    // `_staticTypeCheckDepth` counter — a host pushing a scope with the same
    // public name must not be able to smuggle a nested DeclareType past the
    // top-level rule.
    const ce = new ComputeEngine();
    ce.pushScope(undefined, 'epsil:static-check');
    const r = ce
      .box(['DeclareType', 'forged', { str: 'integer' }, ALIAS])
      .evaluate();
    ce.popScope();
    expect(r.toString()).toContain('invalid-type-declaration');
    expect(resolves(ce, 'forged')).toBe(false);
  });
});

describe('DeclareType recursive body', () => {
  test('a self-referential type registers', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Program',
        [
          'DeclareType',
          'tree',
          {
            str: 'tuple<value: integer, left: type tree | nothing, right: type tree | nothing>',
          },
        ],
      ])
      .evaluate();
    expect(r.json).toBe('Nothing');
    expect(ce.type('tree').toString()).toBe('tree');
  });
});

describe('DeclareType errors', () => {
  test('an invalid type name is an error value and registers nothing', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Program',
        ['DeclareType', { str: 'bad name' }, { str: 'integer' }],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('invalid-type-declaration');
    expect(resolves(ce, 'bad name')).toBe(false);
  });

  test('a malformed type expression is an error value and registers nothing', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box(['Program', ['DeclareType', 'oops', { str: 'tuple<<>' }]])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('invalid-type-declaration');
    // No dangling placeholder record is left behind.
    expect(resolves(ce, 'oops')).toBe(false);
  });

  test('a failed redeclaration leaves the previous definition intact', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Program',
      ['DeclareType', 'r', { str: 'tuple<integer, integer>' }, ALIAS],
    ]).evaluate();
    const r = ce
      .box(['Program', ['DeclareType', 'r', { str: 'tuple<<>' }]])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(ce.type('tuple<integer, integer>').matches(ce.type('r'))).toBe(true);
  });
});

//
// A forward reference (`type name` inside a type body) installs an empty type
// record. The later declaration must fulfill
// that record in place rather than treat it as a redeclaration conflict, so
// the types that captured it resolve through to the definition.
//
describe('FORWARD REFERENCES', () => {
  test('a mutually recursive JSON definition closes', () => {
    const ce = new ComputeEngine();
    const alias = { alias: true };
    ce.declareType(
      'json',
      'nothing | boolean | number | string | type json_array | type json_object',
      alias
    );
    ce.declareType('json_array', 'list<json>', alias);
    ce.declareType('json_object', 'dictionary<json>', alias);

    // The forward-declared arms resolve, so `json` accepts its own recursive
    // shapes and rejects a non-JSON one.
    expect(ce.type('list<number>').matches('json')).toBe(true);
    expect(ce.type('dictionary<string>').matches('json')).toBe(true);
    expect(ce.type('list<list<string>>').matches('json')).toBe(true);
    expect(ce.type('(number) -> number').matches('json')).toBe(false);
  });

  // The arms must be ALIASES to be inhabited by plain values: a NOMINAL
  // forward-declared arm resolves just the same, but its inhabitants are
  // constructor applications, so a plain list is not one of them.
  test('a nominal forward-declared arm stays opaque', () => {
    const ce = new ComputeEngine();
    ce.declareType('njson', 'number | type njson_array');
    ce.declareType('njson_array', 'list<njson>');
    expect(ce.type('list<number>').matches('njson')).toBe(false);
  });

  test('the fulfilling declaration is visible through the capturing type', () => {
    const ce = new ComputeEngine();
    // `outer` captures the empty `inner` record before `inner` has a body.
    ce.declareType('outer', 'list<type inner>', { alias: true });
    ce.declareType('inner', 'integer', { alias: true });
    expect(ce.type('list<integer>').matches('outer')).toBe(true);
    expect(ce.type('list<string>').matches('outer')).toBe(false);
  });

  test('a completed declaration still conflicts', () => {
    const ce = new ComputeEngine();
    ce.declareType('done', 'integer');
    expect(() => ce.declareType('done', 'string')).toThrow(/already defined/);
  });

  test('a failed fulfillment leaves the reference unfulfilled, not broken', () => {
    const ce = new ComputeEngine();
    ce.declareType('holder', 'list<type pending>', { alias: true });
    expect(() => ce.declareType('pending', 'tuple<<>')).toThrow();
    // The promise is still open: a later, well-formed declaration fulfills it.
    ce.declareType('pending', 'integer', { alias: true });
    expect(ce.type('list<integer>').matches('holder')).toBe(true);
  });
});

//
// REVIEW FINDINGS (2026-08-06 dual review of the forward-reference change).
//
describe('FORWARD REFERENCES: review findings', () => {
  // A forward reference records the arity of every use that created it. A BARE
  // use captured the name with no arguments, so a declaration that turns it
  // generic would leave that type holding an unapplied generic reference,
  // which matches nothing. Since the parameterized-nominal work this is the
  // generalized ARITY diagnostic (design §4.2) rather than a blanket ban.
  test('a generic declaration cannot fulfill a BARE forward reference', () => {
    const ce = new ComputeEngine();
    ce.declareType('holder', 'list<type Gen>', { alias: true });
    expect(() =>
      ce.declareType('Gen', 'tuple<T, T>', { alias: true, typeParams: ['T'] })
    ).toThrow(/declared with 1 type parameter.*0 type arguments/);
  });

  // The rollback must restore the record to exactly what `forward()` created.
  // `_declaredByStatement` is set BEFORE the body parses, and the
  // redeclaration guard keys on it — so leaving it behind let a later
  // statement silently replace a type no statement had declared.
  test('a failed fulfillment does not mark the record statement-declared', () => {
    const ce = new ComputeEngine();
    ce.declareType('holder', 'list<type pending>', { alias: true });
    expect(() =>
      ce.declareType('pending', 'tuple<<>', { fromStatement: true })
    ).toThrow();
    // A host declaration now completes it — and stays protected.
    ce.declareType('pending', 'integer', { alias: true });
    expect(() =>
      ce.declareType('pending', 'string', { fromStatement: true, alias: true })
    ).toThrow(/already defined/);
    expect(ce.type('list<integer>').matches('holder')).toBe(true);
  });
});

//
// A name is declared once per scope (rule R2 of
// `docs/plans/2026-11-30-scoped-types-and-protocols.md`). A later statement
// of the same scope is refused and the record stays as it was; a statement in
// an inner scope declares a NEW record that shadows the outer one there, and
// every type that mentions the name keeps the record it resolved (C2).
//
describe('DeclareType redeclaration in one scope is refused (R2)', () => {
  /** The declaration record the resolver holds for `name`. */
  const recordOf = (ce: ComputeEngine, name: string) =>
    (ce as any)._typeResolver.resolve(name);

  test('the record and its definition stay', () => {
    const ce = new ComputeEngine();
    ce.declareType('r', 'tuple<integer, integer>', {
      alias: true,
      fromStatement: true,
    });
    const before = recordOf(ce, 'r');
    expect(() =>
      ce.declareType('r', 'tuple<string, string>', {
        alias: true,
        fromStatement: true,
      })
    ).toThrow(/already declared in this scope/);
    expect(recordOf(ce, 'r')).toBe(before);
    expect(ce.type('tuple<integer, integer>').matches(ce.type('r'))).toBe(true);
  });

  test('a dependent type keeps the record it resolved when an inner scope shadows it', () => {
    const ce = new ComputeEngine();
    ce.declareType('inner', 'tuple<integer, integer>', {
      alias: true,
      fromStatement: true,
    });
    ce.declareType('outer', 'list<inner>', {
      alias: true,
      fromStatement: true,
    });
    ce.pushScope();
    ce.declareType('inner', 'tuple<string, string>', {
      alias: true,
      fromStatement: true,
    });
    expect(ce.type('list<tuple<integer, integer>>').matches('outer')).toBe(
      true
    );
    expect(ce.type('list<tuple<string, string>>').matches('outer')).toBe(false);
    expect(ce.type('tuple<string, string>').matches('inner')).toBe(true);
    ce.popScope();
    expect(ce.type('tuple<integer, integer>').matches('inner')).toBe(true);
  });

  test('a shadowing declaration with another variance or arity leaves the dependents alone', () => {
    const ce = new ComputeEngine();
    ce.declareType('w2', 'tuple<v: T>', {
      typeParams: ['out T'],
      fromStatement: true,
    });
    ce.declareType('w1', 'tuple<w: w2<T>>', {
      typeParams: ['out T'],
      fromStatement: true,
    });
    ce.pushScope();
    ce.declareType('w2', 'tuple<run: (T) -> nothing>', {
      typeParams: ['in T'],
      fromStatement: true,
    });
    expect(ce.type('w2<number>').matches('w2<integer>')).toBe(true);
    expect(ce.type('w1<integer>').matches('w1<number>')).toBe(true);
    ce.popScope();
    ce.pushScope();
    ce.declareType('w2', 'tuple<v: T, u: U>', {
      typeParams: ['out T', 'out U'],
      fromStatement: true,
    });
    expect(recordOf(ce, 'w2').typeParams).toHaveLength(2);
    expect(ce.type('w1<integer>').matches('w1<number>')).toBe(true);
    ce.popScope();
    expect(recordOf(ce, 'w2').typeParams).toHaveLength(1);
    expect(recordOf(ce, 'w2')._varianceState).toBe('verified');
  });

  test('a failing declaration in a shadowing scope leaves the outer record', () => {
    const ce = new ComputeEngine();
    ce.declareType('bx', 'tuple<v: T>', {
      typeParams: ['out T'],
      fromStatement: true,
    });
    const record = recordOf(ce, 'bx');
    ce.pushScope();
    expect(() =>
      ce.declareType('bx', 'tuple<run: (T) -> nothing>', {
        typeParams: ['out T'],
        fromStatement: true,
      })
    ).toThrow(/variance-violation/);
    expect(recordOf(ce, 'bx')).toBe(record);
    expect(() =>
      ce.declareType('bx', 'tuple<<>', { fromStatement: true })
    ).toThrow();
    expect(recordOf(ce, 'bx')).toBe(record);
    // A well-formed one lands, in the inner scope only.
    ce.declareType('bx', 'tuple<v: T, w: T>', {
      typeParams: ['out T'],
      fromStatement: true,
    });
    expect(recordOf(ce, 'bx')).not.toBe(record);
    ce.popScope();
    expect(recordOf(ce, 'bx')).toBe(record);
    expect(ce.box(['bx', 1]).evaluate().type.toString()).toBe('bx<integer>');
  });

  //
  // The host route throws on any redeclaration, as before scopes.
  //
  test('the host route still throws on any redeclaration', () => {
    const ce = new ComputeEngine();
    ce.declareType('h', 'integer', { alias: true });
    expect(() => ce.declareType('h', 'string', { alias: true })).toThrow(
      /already defined/
    );
    // …including with `fromStatement`, on a record no statement declared.
    expect(() =>
      ce.declareType('h', 'string', { alias: true, fromStatement: true })
    ).toThrow(/already defined/);
    // And a statement-declared record is not replaceable by the plain host
    // route either.
    ce.declareType('s', 'integer', { alias: true, fromStatement: true });
    expect(() => ce.declareType('s', 'string', { alias: true })).toThrow(
      /already defined/
    );
    expect(ce.type('integer').matches(ce.type('s'))).toBe(true);
  });
});

describe('Declare with a type string that does not parse', () => {
  it('gives an error value instead of throwing', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Declare', 'r', { str: 'integer<<' }, 1]).evaluate();
    expect(r.operator).toBe('Error');
    expect(JSON.stringify(r.json)).toContain('invalid-type-declaration');
  });
});

describe('A declaration whose value is refused', () => {
  it('leaves a new name undeclared', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declare('w', { type: 'integer', value: ce.string('a') } as any)
    ).toThrow();
    expect(ce.lookupDefinition('w')).toBeUndefined();
  });

  it('keeps the previous binding of a name that is declared again', () => {
    const ce = new ComputeEngine();
    ce.declare('z', { type: 'integer', value: 3 });
    expect(() =>
      ce.declare('z', { type: 'integer', value: ce.string('a') } as any)
    ).toThrow();
    expect(ce.box('z').evaluate().toString()).toBe('3');
  });
});
