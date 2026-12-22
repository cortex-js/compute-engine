import { ComputeEngine } from '../../../../src/compute-engine';
import { parseEpsil } from '../../../../src/epsil/parse-epsil';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import { staticDiagnostics } from '../../../../src/epsil/static-diagnostics';
import { protocolEdges } from '../../../../src/compute-engine/conformance-store';
import { settleConformancesAfterFill } from '../../../../src/compute-engine/engine-protocols';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

//
// `DeclareProtocol` / `DeclareConformance` — the engine forms behind the Epsil
// `protocol` and `type X is P` statements (phase 1 of the protocols design,
// `docs/TYPE-SYSTEM.md`).
//
// Both are LAZY operators registering from BOTH the canonical and the evaluate
// handler — the route-parity requirement for a lazy operator (a lazy operator
// with no canonical handler is inert on the box/parse routes).
//
// Protocols are engine-global, so every block below uses a fresh
// `ComputeEngine`.
//

const COMPARE_SIG = '(self: Self, other: Self) -> string';

/** `["DeclareProtocol", name, {compare: function COMPARE_SIG}]`. */
const protocolWithCompare = (name: string): any => [
  'DeclareProtocol',
  name,
  [
    'Dictionary',
    [
      'KeyValuePair',
      'compare',
      ['Pair', { str: 'function' }, { str: COMPARE_SIG }],
    ],
  ],
];

describe('DeclareProtocol', () => {
  test('evaluates to Nothing and registers the protocol', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    expect(r.json).toBe('Nothing');
    expect(ce._protocolRegistry.Comparable.members).toEqual({
      compare: { kind: 'function', signature: COMPARE_SIG },
    });
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
  });

  test('ROUTE PARITY: the canonical pass registers too', () => {
    // A lazy operator with no `canonical` handler is inert on the box/parse
    // routes; both handlers must register (the DeclareType template).
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]); // canonical only, never evaluated
    expect(ce._protocolRegistry.Comparable).toBeDefined();
  });

  test('outside a program it is refused and registers nothing', () => {
    // Only a `Program` declares (R1): the box route, canonical or evaluated,
    // and `ce.function()` give an error value.
    const ce = new ComputeEngine();
    const boxed = ce.box(protocolWithCompare('Comparable'));
    expect(boxed.toString()).toContain('declaration-outside-program');
    expect(ce._protocolRegistry.Comparable).toBeUndefined();
    expect(boxed.evaluate().toString()).toContain(
      'declaration-outside-program'
    );
    expect(ce._protocolRegistry.Comparable).toBeUndefined();
    const r = ce
      .function('DeclareProtocol', [ce.symbol('Copyable')])
      .evaluate();
    expect(r.toString()).toContain('declaration-outside-program');
    expect(ce._protocolRegistry.Copyable).toBeUndefined();
  });

  test('a SEMANTIC protocol (no members) is legal', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['Program', ['DeclareProtocol', 'Copyable']]).evaluate().json
    ).toBe('Nothing');
    expect(ce._protocolRegistry.Copyable.members).toEqual({});
  });

  test('readonly / readwrite property members register', () => {
    const ce = new ComputeEngine();
    ce.box([
      'Program',
      [
        'DeclareProtocol',
        'Named',
        [
          'Dictionary',
          [
            'KeyValuePair',
            'hash',
            ['Pair', { str: 'readonly' }, { str: 'string' }],
          ],
          [
            'KeyValuePair',
            'name',
            ['Pair', { str: 'readwrite' }, { str: 'string' }],
          ],
        ],
      ],
    ]).evaluate();
    expect(ce._protocolRegistry.Named.members).toEqual({
      hash: { kind: 'readonly', type: 'string' },
      name: { kind: 'readwrite', type: 'string' },
    });
  });

  test('a signature whose first parameter is not `Self` is an error value', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Program',
        [
          'DeclareProtocol',
          'Bad',
          [
            'Dictionary',
            [
              'KeyValuePair',
              'compare',
              [
                'Pair',
                { str: 'function' },
                { str: '(self: list, other: Self) -> string' },
              ],
            ],
          ],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('protocol-self-required');
    expect(ce._protocolRegistry.Bad).toBeUndefined();
  });

  test('a malformed signature registers nothing', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Program',
        [
          'DeclareProtocol',
          'Bad',
          [
            'Dictionary',
            [
              'KeyValuePair',
              'f',
              ['Pair', { str: 'function' }, { str: '(((' }],
            ],
          ],
        ],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(ce._protocolRegistry.Bad).toBeUndefined();
  });

  test('a DUPLICATE member of the same kind is an error value', () => {
    // The raw dictionary preserves duplicate keys; the buckets do not, so
    // without the check the second `compare` would silently win.
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Program',
        [
          'DeclareProtocol',
          'Comparable',
          [
            'Dictionary',
            [
              'KeyValuePair',
              'compare',
              ['Pair', { str: 'function' }, { str: COMPARE_SIG }],
            ],
            [
              'KeyValuePair',
              'compare',
              ['Pair', { str: 'function' }, { str: '(self: Self) -> string' }],
            ],
          ],
        ],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('declares the member');
    expect(r.toString()).toContain('compare');
    expect(r.toString()).toContain('twice');
    expect(ce._protocolRegistry.Comparable).toBeUndefined();
  });

  test('`Self` is NOT a declarable type', () => {
    // The token is resolvable only inside the protocol-signature wrapper
    // (ruling P12): it never reaches the engine's type registry.
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    expect(() => ce.type('Self')).toThrow();
    expect(() => ce.declareProtocol('Self', {})).toThrow();
    // …so it is a RESERVED type name too: a `type Self = …` would put the
    // token in the registry, where the substitution resolver never looks.
    expect(() => ce.declareType('Self', 'number')).toThrow(
      /reserved-type-name/
    );
    expect(ce._typeRegistry['Self']).toBeUndefined();
    // The statement route reports the same fault as an error VALUE.
    const r = ce
      .box(['Program', ['DeclareType', 'Self', { str: 'number' }]])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('reserved');
    expect(ce._typeRegistry['Self']).toBeUndefined();
    // A protocol signature still parses `Self`: it is resolved BEFORE the
    // registry is consulted.
    expect(() =>
      ce.declareProtocol('Ordered', { functions: { compare: COMPARE_SIG } })
    ).not.toThrow();
  });

  test('a FUNCTION member may not take an accessor-mangled name', () => {
    // `__get__x` / `__set__x` are the keys an implementation block uses for a
    // PROPERTY handler, so a function requirement spelled with one could never
    // be implemented.
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'Program',
        [
          'DeclareProtocol',
          'Comparable',
          [
            'Dictionary',
            [
              'KeyValuePair',
              '__get__hash',
              ['Pair', { str: 'function' }, { str: '(self: Self) -> string' }],
            ],
          ],
        ],
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('reserved');
    expect(ce._protocolRegistry.Comparable).toBeUndefined();

    // The HOST route throws on the same fault, for both prefixes.
    expect(() =>
      ce.declareProtocol('Hashable', {
        functions: { __get__hash: '(self: Self) -> string' },
      })
    ).toThrow(/reserved/);
    expect(() =>
      ce.declareProtocol('Hashable', {
        functions: { __set__hash: '(self: Self, value: string) -> string' },
      })
    ).toThrow(/reserved/);
    expect(ce._protocolRegistry.Hashable).toBeUndefined();
  });

  test('a protocol name is NOT a type name (P8)', () => {
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    expect(ce._typeRegistry['Comparable']).toBeUndefined();
    expect(() => ce.type('Comparable')).toThrow();
  });

  test('TOP-LEVEL ONLY: a nested declaration is an error value', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Block', protocolWithCompare('Nested')]).evaluate();
    expect(r.toString()).toContain('protocol-scope-invalid');
    expect(ce._protocolRegistry.Nested).toBeUndefined();
  });

  test('a host-forged pre-pass frame name does not bypass the rule', () => {
    // The static pre-pass frame is a top-level surrogate, recognized by frame
    // name AND `_staticTypeCheckDepth` — a host pushing a scope with the same
    // public name must not smuggle a nested declaration past the rule.
    const ce = new ComputeEngine();
    ce.pushScope(undefined, 'epsil:static-check');
    const r = ce.box(['Block', protocolWithCompare('Forged')]).evaluate();
    ce.popScope();
    expect(r.toString()).toContain('protocol-scope-invalid');
    expect(ce._protocolRegistry.Forged).toBeUndefined();
  });
});

describe('P17: v1 prohibits optional, variadic and generic members', () => {
  // The prohibition has to be enforced at DECLARATION: a stored requirement
  // carrying `variadicArg`/`typeParams` would be matched, dispatched and
  // typed at the wrong arity. An optional parameter is allowed only with a
  // default value, which the dispatcher fills (CE-1554).
  const BAD: [string, string, RegExp][] = [
    [
      'optional',
      '(self: Self, other: integer?) -> string',
      /declares an optional argument/,
    ],
    [
      'variadic',
      '(self: Self, rest: integer*) -> string',
      /declares a variadic argument/,
    ],
    [
      'generic',
      '(self: Self, other: T) -> T where T',
      /declares a type parameter/,
    ],
  ];

  /** `["DeclareProtocol", "P", {f: function <sig>}]`. */
  const protocolWithSignature = (sig: string): any => [
    'DeclareProtocol',
    'P',
    [
      'Dictionary',
      ['KeyValuePair', 'f', ['Pair', { str: 'function' }, { str: sig }]],
    ],
  ];

  for (const [shape, sig, message] of BAD) {
    test(`HOST route: a ${shape} member throws and registers nothing`, () => {
      const ce = new ComputeEngine();
      expect(() => ce.declareProtocol('P', { functions: { f: sig } })).toThrow(
        message
      );
      expect(ce._protocolRegistry.P).toBeUndefined();
    });

    test(`STATEMENT route: a ${shape} member is an error value`, () => {
      const ce = new ComputeEngine();
      const r = ce.box(['Program', protocolWithSignature(sig)]).evaluate();
      expect(r.toString()).toContain('invalid-protocol-declaration');
      expect(r.toString()).toMatch(message);
      expect(ce._protocolRegistry.P).toBeUndefined();
    });
  }

  test('a SHADOWING declaration that introduces one registers nothing', () => {
    // Validation runs before the registry is touched, so a declaration in an
    // inner scope that is refused leaves the outer record in the table.
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    const outer = ce._protocolRegistry.Comparable;
    ce.pushScope();
    const r = ce
      .box([
        'Program',
        [
          'DeclareProtocol',
          'Comparable',
          [
            'Dictionary',
            [
              'KeyValuePair',
              'compare',
              [
                'Pair',
                { str: 'function' },
                { str: '(self: Self, rest: integer*) -> string' },
              ],
            ],
          ],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('invalid-protocol-declaration');
    expect(ce._protocolRegistry.Comparable).toBe(outer);
    ce.popScope();
    expect(ce._protocolRegistry.Comparable.members).toEqual({
      compare: { kind: 'function', signature: COMPARE_SIG },
    });
  });
});

describe('ce.declareProtocol (host route)', () => {
  test('declares, and the statement route sees it', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    expect(ce._protocolRegistry.Comparable.members).toEqual({
      compare: { kind: 'function', signature: COMPARE_SIG },
    });
    expect(
      ce
        .box([
          'Program',
          ['DeclareConformance', { str: 'string' }, ['List', 'Comparable']],
        ])
        .evaluate().json
    ).toBe('Nothing');
  });

  test('the HOST route THROWS on re-declaration (P5)', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    expect(() =>
      ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } })
    ).toThrow();
  });

  test('a STATEMENT re-run in the same scope is an error value, and never throws (P5)', () => {
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    const r = ce
      .box([
        'Program',
        [
          'DeclareProtocol',
          'Comparable',
          [
            'Dictionary',
            [
              'KeyValuePair',
              'key',
              ['Pair', { str: 'readonly' }, { str: 'string' }],
            ],
          ],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('protocol-redefinition');
    expect(Object.keys(ce._protocolRegistry.Comparable.members)).toEqual([
      'compare',
    ]);
  });

  test('a HOST-declared protocol is not replaced by a statement re-run', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    const r = ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    expect(r.toString()).toContain('already declared');
  });

  test('the host route throws on a bad signature', () => {
    const ce = new ComputeEngine();
    expect(() =>
      ce.declareProtocol('Bad', { functions: { f: '(x: integer) -> integer' } })
    ).toThrow(/protocol-self-required/);
  });
});

describe('ce.conformsTo (host route, #362)', () => {
  test('true: an exact conformance target', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    ce.declareProtocolImplementation('string', 'Comparable', {
      functions: { compare: () => '=' },
    });
    expect(ce.conformsTo('string', 'Comparable')).toBe(true);
  });

  test('true: inheritance — a SUBTYPE of the conforming target answers too', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    ce.declareProtocolImplementation('real', 'Comparable', {
      functions: { compare: () => '=' },
    });
    expect(ce.conformsTo('real', 'Comparable')).toBe(true);
    expect(ce.conformsTo('integer', 'Comparable')).toBe(true);
  });

  test('false: the protocol has no conformance registered at all', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    expect(ce.conformsTo('string', 'Comparable')).toBe(false);
  });

  test('false: an unrelated type', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    ce.declareProtocolImplementation('string', 'Comparable', {
      functions: { compare: () => '=' },
    });
    expect(ce.conformsTo('integer', 'Comparable')).toBe(false);
  });

  test('false: an unknown protocol name, rather than throwing', () => {
    expect(ce.conformsTo('string', 'Nope')).toBe(false);
  });

  test('accepts a parsed `Type`, not only a `TypeString`', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    ce.declareProtocolImplementation('string', 'Comparable', {
      functions: { compare: () => '=' },
    });
    expect(ce.conformsTo(ce.type('string').type, 'Comparable')).toBe(true);
  });

  describe('a CONDITIONAL conformance (`list<T> is P where T is P`)', () => {
    const COMPARABLE = `protocol Comparable {
  function compare(self: Self, other: Self) -> string
}`;
    const STRING_IS_COMPARABLE = `type string is Comparable {
  function compare(self: Self, other: Self) -> string { "=" }
}`;
    const LIST_IS_COMPARABLE = `type list<T> is Comparable where T is Comparable {
  function compare(self: list<T>, other: list<T>) -> string {
    compare(self[1], other[1])
  }
}`;
    const SOURCE = `${COMPARABLE}\n${STRING_IS_COMPARABLE}\n${LIST_IS_COMPARABLE}`;

    beforeAll(() => {
      executeEpsil(ce, SOURCE);
    });

    test('true when the element type itself conforms', () => {
      expect(ce.conformsTo('list<string>', 'Comparable')).toBe(true);
    });

    test('false when the element type does not conform', () => {
      expect(ce.conformsTo('list<integer>', 'Comparable')).toBe(false);
    });
  });
});

describe('P8: protocols and types share no names', () => {
  test('HOST route: a protocol may not take a type name', () => {
    const ce = new ComputeEngine();
    expect(() => ce.declareProtocol('string', {})).toThrow(
      /already a type; protocols and types share no names/
    );
    ce.declareType('Point', 'tuple<number, number>');
    expect(() => ce.declareProtocol('Point', {})).toThrow(
      /already a type; protocols and types share no names/
    );
  });

  test('STATEMENT route: a protocol over a type name is an error value', () => {
    const ce = new ComputeEngine();
    const r = ce.box(['Program', ['DeclareProtocol', 'collection']]).evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain(
      'already a type; protocols and types share no names'
    );
    expect(ce._protocolRegistry.collection).toBeUndefined();
  });

  test('HOST route: a type may not take a protocol name', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    expect(() => ce.declareType('Comparable', 'string')).toThrow(
      /already a protocol; protocols and types share no names/
    );
  });

  test('STATEMENT route: a type over a protocol name is an error value', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    const r = ce
      .box(['Program', ['DeclareType', 'Comparable', { str: 'string' }]])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain(
      'already a protocol; protocols and types share no names'
    );
    expect(ce._typeRegistry['Comparable']).toBeUndefined();
  });
});

describe('DeclareConformance', () => {
  const withComparable = (): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    return ce;
  };
  const conform = (ce: ComputeEngine, target: string, ...protocols: string[]) =>
    ce
      .box([
        'Program',
        ['DeclareConformance', { str: target }, ['List', ...protocols]] as any,
      ])
      .evaluate();

  test('registers a pending edge on a built-in target', () => {
    const ce = withComparable();
    expect(conform(ce, 'string', 'Comparable').json).toBe('Nothing');
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([
      {
        target: 'string',
        targetKey: 'string',
        pending: true,
        declaredByStatement: true,
      },
    ]);
  });

  test('ROUTE PARITY: the canonical pass registers too', () => {
    const ce = withComparable();
    ce.box([
      'Program',
      ['DeclareConformance', { str: 'string' }, ['List', 'Comparable']],
    ]);
    expect(
      protocolEdges(ce._protocolRegistry.Comparable).map((c) => c.targetKey)
    ).toEqual(['string']);
  });

  test('a nominal target and a ground application are legal', () => {
    const ce = withComparable();
    ce.declareType('Point', 'tuple<number, number>');
    expect(conform(ce, 'Point', 'Comparable').json).toBe('Nothing');
    expect(conform(ce, 'list<integer>', 'Comparable').json).toBe('Nothing');
  });

  test('an unknown protocol is `protocol-unknown`', () => {
    const ce = withComparable();
    expect(conform(ce, 'string', 'Nope').toString()).toContain(
      'protocol-unknown'
    );
  });

  test('an unknown target type is `protocol-target-unknown`', () => {
    const ce = withComparable();
    expect(conform(ce, 'FooBar', 'Comparable').toString()).toContain(
      'protocol-target-unknown'
    );
  });

  test.each([
    ['a union', 'integer | string'],
    ['a negation', '!integer'],
    ['an anonymous tuple', 'tuple<number, number>'],
    ['a function signature', '(integer) -> integer'],
  ])('%s target is rejected', (_what, target) => {
    const ce = withComparable();
    expect(conform(ce, target, 'Comparable').toString()).toContain(
      'protocol-conformance-target-invalid'
    );
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
  });

  test('a `type alias` target is rejected with the steering message', () => {
    const ce = withComparable();
    ce.declareType('Pair', 'tuple<number, number>', { alias: true });
    const r = conform(ce, 'Pair', 'Comparable');
    expect(r.toString()).toContain('protocol-conformance-target-invalid');
    expect(r.toString()).toContain('type alias');
  });

  test('OVERLAP: comparable targets are allowed, disjoint ones too', () => {
    const ce = withComparable();
    expect(conform(ce, 'number', 'Comparable').json).toBe('Nothing');
    expect(conform(ce, 'integer', 'Comparable').json).toBe('Nothing');
    expect(conform(ce, 'string', 'Comparable').json).toBe('Nothing');
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toHaveLength(3);
  });

  test('OVERLAP: incomparable overlapping targets collide', () => {
    const ce = withComparable();
    conform(ce, 'integer<1..10>', 'Comparable');
    const r = conform(ce, 'integer<5..20>', 'Comparable');
    expect(r.toString()).toContain('protocol-conformance-overlap');
    expect(r.toString()).toContain('integer<1..10>');
    expect(r.toString()).toContain('integer<5..10>');
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toHaveLength(1);
  });

  test('a duplicate conformance is a no-op', () => {
    const ce = withComparable();
    conform(ce, 'string', 'Comparable');
    expect(conform(ce, 'string', 'Comparable').json).toBe('Nothing');
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toHaveLength(1);
  });

  test('a DUPLICATE implementation member is an error value', () => {
    // The raw dictionary preserves duplicate keys; the block does not, so
    // without the check the second `compare` would silently win.
    const ce = withComparable();
    const fn = (ret: string) => [
      'Function',
      ['Typed', { str: 'body' }, { str: ret }],
      ['Typed', 'self', { str: 'Self' }],
      ['Typed', 'other', { str: 'Self' }],
    ];
    const r = ce
      .box([
        'Program',
        [
          'DeclareConformance',
          { str: 'string' },
          ['List', 'Comparable'],
          [
            'Dictionary',
            ['KeyValuePair', 'compare', fn('string')],
            ['KeyValuePair', 'compare', fn('number')],
          ],
        ] as any,
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('declares the member');
    expect(r.toString()).toContain('compare');
    expect(r.toString()).toContain('twice');
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
  });

  test('`&` registers one edge per protocol; a rejected one registers NOTHING', () => {
    const ce = withComparable();
    ce.box(['Program', ['DeclareProtocol', 'Copyable']]).evaluate();
    expect(conform(ce, 'string', 'Comparable', 'Copyable').json).toBe(
      'Nothing'
    );
    expect(protocolEdges(ce._protocolRegistry.Copyable)).toHaveLength(1);
    // `Nope` is unknown, so neither edge is added.
    expect(conform(ce, 'number', 'Copyable', 'Nope').operator).toBe('Error');
    expect(protocolEdges(ce._protocolRegistry.Copyable)).toHaveLength(1);
  });

  test('an implementation block with `&` is `protocol-implementation-split`', () => {
    const ce = withComparable();
    ce.box(['Program', ['DeclareProtocol', 'Copyable']]).evaluate();
    const r = ce
      .box([
        'Program',
        [
          'DeclareConformance',
          { str: 'string' },
          ['List', 'Comparable', 'Copyable'],
          ['Dictionary', ['KeyValuePair', 'compare', ['Function', 1]]],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('protocol-implementation-split');
  });

  test('a VALID implementation block is stored and clears `pending`', () => {
    const ce = withComparable();
    const r = ce
      .box([
        'Program',
        [
          'DeclareConformance',
          { str: 'string' },
          ['List', 'Comparable'],
          [
            'Dictionary',
            ['KeyValuePair', 'compare', ['Function', 'x', 'a', 'b']],
          ],
        ],
      ])
      .evaluate();
    expect(r.json).toBe('Nothing');
    const [edge] = protocolEdges(ce._protocolRegistry.Comparable);
    expect(Object.keys(edge.impl!)).toEqual(['compare']);
    expect(edge.pending).toBe(false);
  });

  test('an EMPTY block on a protocol WITH requirements is rejected', () => {
    // Phase 2: an empty block implements nothing, so it is a HOLE, not a
    // pending edge (Appendix A "Protocol Implementation").
    const ce = withComparable();
    const r = ce
      .box([
        'Program',
        [
          'DeclareConformance',
          { str: 'string' },
          ['List', 'Comparable'],
          ['Dictionary'],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('protocol-implementation-missing');
    // ATOMIC: a rejected block registers no edge at all.
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
  });

  test('a PARTIAL block names every missing member, and registers nothing', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', {
      functions: { compare: COMPARE_SIG, equals: COMPARE_SIG },
    });
    const r = ce
      .box([
        'Program',
        [
          'DeclareConformance',
          { str: 'string' },
          ['List', 'Comparable'],
          [
            'Dictionary',
            ['KeyValuePair', 'compare', ['Function', 'x', 'a', 'b']],
          ],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('protocol-implementation-missing');
    expect(r.toString()).toContain('equals');
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
  });

  test('a FULL-COVERAGE block clears pending, including properties', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Named', {
      functions: { compare: COMPARE_SIG },
      readonly: { hash: 'string' },
      readwrite: { name: 'string' },
    });
    // An OBJECT target: `Named` has a `readwrite` property, and the B1
    // mutability gate admits only object types to such a protocol. Its stored
    // field is `v`, not `hash`/`name`, so no requirement is field-backed and
    // the block below is what clears `pending`.
    ce.declareType('Holder', 'object{v: string}');
    const conformWith = (...members: string[]) =>
      ce
        .box([
          'Program',
          [
            'DeclareConformance',
            { str: 'Holder' },
            ['List', 'Named'],
            [
              'Dictionary',
              ...members.map((m) => [
                'KeyValuePair',
                m,
                // Two parameters for `compare` and the setter, one for a getter
                // — the arity the requirement fixes.
                m === '__get__hash' || m === '__get__name'
                  ? ['Function', 'x', 'a']
                  : ['Function', 'x', 'a', 'b'],
              ]),
            ],
          ] as any,
        ])
        .evaluate();

    // A `readwrite` property needs BOTH accessors.
    expect(
      conformWith('compare', '__get__hash', '__get__name').toString()
    ).toContain('protocol-implementation-missing');
    expect(protocolEdges(ce._protocolRegistry.Named)).toEqual([]);

    expect(
      conformWith('compare', '__get__hash', '__get__name', '__set__name').json
    ).toBe('Nothing');
    expect(protocolEdges(ce._protocolRegistry.Named)[0].pending).toBe(false);
  });

  test('a SEMANTIC protocol conformance is never pending', () => {
    const ce = new ComputeEngine();
    ce.box(['Program', ['DeclareProtocol', 'Copyable']]).evaluate();
    ce.box([
      'Program',
      ['DeclareConformance', { str: 'string' }, ['List', 'Copyable']],
    ]).evaluate();
    expect(protocolEdges(ce._protocolRegistry.Copyable)[0].pending).toBe(false);
  });

  test('TOP-LEVEL ONLY, and the surrogate frame is unforgeable', () => {
    const ce = withComparable();
    expect(
      ce
        .box([
          'Block',
          ['DeclareConformance', { str: 'string' }, ['List', 'Comparable']],
        ])
        .evaluate()
        .toString()
    ).toContain('protocol-scope-invalid');
    ce.pushScope(undefined, 'epsil:static-check');
    const forged = ce
      .box([
        'Block',
        ['DeclareConformance', { str: 'string' }, ['List', 'Comparable']],
      ])
      .evaluate();
    ce.popScope();
    expect(forged.toString()).toContain('protocol-scope-invalid');
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
  });
});

//
// ── Implementation validation (phase 2, ruling P17) ─────────────────────────
//

/** A `Function` literal in its authoring form: `["Function", ["Typed", body,
 * {str: ret}], ["Typed", p, {str: t}], …]`. A `null` return type is a literal
 * with no return marker (the result is left to inference, so it is not
 * checked); a bare-string parameter is an UNANNOTATED one. */
const fnLiteral = (
  ret: string | null,
  ...params: (string | [string, string])[]
): any => [
  'Function',
  ret === null ? { str: 'body' } : ['Typed', { str: 'body' }, { str: ret }],
  ...params.map((p) =>
    typeof p === 'string' ? p : ['Typed', p[0], { str: p[1] }]
  ),
];

describe('implementation validation (P17)', () => {
  /** An engine with `Comparable.compare(self: Self, other: Self) -> string`. */
  const withComparable = (): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    return ce;
  };

  /** `type <target> is <protocol> { <members> }` on the box route. */
  const implement = (
    ce: ComputeEngine,
    target: string,
    protocol: string,
    members: Record<string, any>
  ) =>
    ce
      .box([
        'Program',
        [
          'DeclareConformance',
          { str: target },
          ['List', protocol],
          [
            'Dictionary',
            ...Object.entries(members).map(([k, v]) => ['KeyValuePair', k, v]),
          ],
        ] as any,
      ])
      .evaluate();

  test('an exact match registers', () => {
    const ce = withComparable();
    expect(
      implement(ce, 'string', 'Comparable', {
        compare: fnLiteral('string', ['self', 'Self'], ['other', 'Self']),
      }).json
    ).toBe('Nothing');
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
      false
    );
  });

  test('`Self` and the target’s own name are SYNONYMS', () => {
    // Appendix A "Protocol Implementation": in an implementation the two
    // spellings mean the same type, in either position.
    const ce = withComparable();
    expect(
      implement(ce, 'string', 'Comparable', {
        compare: fnLiteral('string', ['self', 'string'], ['other', 'Self']),
      }).json
    ).toBe('Nothing');
  });

  test('an unknown member is `protocol-member-unknown`, with a did-you-mean', () => {
    const ce = withComparable();
    const r = implement(ce, 'string', 'Comparable', {
      cmpare: fnLiteral('string', ['self', 'Self'], ['other', 'Self']),
    });
    expect(r.toString()).toContain('protocol-member-unknown');
    expect(r.toString()).toContain('Did you mean `compare`?');
    // ATOMIC: nothing at all is registered by a rejected block.
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
  });

  test('the did-you-mean pool spans BOTH kinds', () => {
    // A typo does not know which kind the requirement has: `function hsah` is
    // a misspelling of the `readonly hash` PROPERTY, and the suggestion has to
    // cross the kinds to find it.
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', { readonly: { hash: 'string' } });
    const r = implement(ce, 'string', 'Hashable', {
      hsah: fnLiteral('string', ['self', 'Self']),
    });
    expect(r.toString()).toContain('protocol-member-unknown');
    expect(r.toString()).toContain('Did you mean `hash`?');

    // …and the reverse: a `get` key naming a near-miss FUNCTION member.
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    const r2 = implement(ce, 'string', 'Comparable', {
      __get__cmpare: fnLiteral('string', ['self', 'Self']),
    });
    expect(r2.toString()).toContain('Did you mean `compare`?');
  });

  test('a member too far from any requirement gets no suggestion', () => {
    const ce = withComparable();
    const r = implement(ce, 'string', 'Comparable', {
      serialize: fnLiteral('string', ['self', 'Self'], ['other', 'Self']),
    });
    expect(r.toString()).toContain('protocol-member-unknown');
    expect(r.toString()).not.toContain('Did you mean');
  });

  test('ARITY must match exactly', () => {
    const ce = withComparable();
    const r = implement(ce, 'string', 'Comparable', {
      compare: fnLiteral('string', ['self', 'Self']),
    });
    expect(r.toString()).toContain('protocol-signature-mismatch');
    expect(r.toString()).toContain('the requirement takes 2');
  });

  test('a NARROWED parameter is rejected (the Appendix A example)', () => {
    const ce = withComparable();
    const r = implement(ce, 'string', 'Comparable', {
      compare: fnLiteral('string', ['self', 'Self'], ['other', 'number']),
    });
    expect(r.toString()).toContain('protocol-signature-mismatch');
    expect(r.toString()).toContain('at `Self = string`');
    expect(r.toString()).toContain(
      'expected `(self: string, other: string) -> string`'
    );
    expect(r.toString()).toContain('argument 2 is `number`');
  });

  test('a WIDENED parameter is accepted (contravariance)', () => {
    const ce = withComparable();
    expect(
      implement(ce, 'string', 'Comparable', {
        compare: fnLiteral('string', ['self', 'Self'], ['other', 'any']),
      }).json
    ).toBe('Nothing');
  });

  test('a NARROWED result is accepted (covariance)', () => {
    const ce = withComparable();
    expect(
      implement(ce, 'string', 'Comparable', {
        compare: fnLiteral(
          '"<" | "=" | ">"',
          ['self', 'Self'],
          ['other', 'Self']
        ),
      }).json
    ).toBe('Nothing');
  });

  test('a WIDENED result is rejected', () => {
    const ce = withComparable();
    const r = implement(ce, 'string', 'Comparable', {
      compare: fnLiteral('any', ['self', 'Self'], ['other', 'Self']),
    });
    expect(r.toString()).toContain('protocol-signature-mismatch');
    expect(r.toString()).toContain('the result is `any`');
  });

  test('an UNANNOTATED parameter types as `any` and passes (v1)', () => {
    const ce = withComparable();
    expect(
      implement(ce, 'string', 'Comparable', {
        compare: fnLiteral(null, 'self', 'other'),
      }).json
    ).toBe('Nothing');
  });

  /** A `compare` implementation whose own marker declares `console`. */
  const consoleCompare: any = [
    'Function',
    [
      'Typed',
      { str: 'body' },
      { str: '(self: Self, other: Self) console -> string' },
    ],
    ['Typed', 'self', { str: 'Self' }],
    ['Typed', 'other', { str: 'Self' }],
  ];

  /** A `compare` implementation with a BARE marker whose BODY draws. */
  const drawingCompare: any = [
    'Function',
    [
      'Typed',
      ['Block', ['Random'], { str: '=' }],
      { str: '(self: Self, other: Self) -> string' },
    ],
    ['Typed', 'self', { str: 'Self' }],
    ['Typed', 'other', { str: 'Self' }],
  ];

  /** An engine whose `Comparable.compare` requirement spells a `pure`
   * ceiling, as opposed to `withComparable`'s BARE one. */
  const withPureComparable = (): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', {
      functions: { compare: '(self: Self, other: Self) pure -> string' },
    });
    return ce;
  };

  test('EFFECTS: a BARE requirement is no ceiling — an effectful implementation is accepted', () => {
    // A requirement with a bare specifier imposes no effect bound at all: a
    // protocol function is a dispatcher over an open set of conforming bodies,
    // and its effect set is DERIVED from them. Requiring the author to
    // anticipate every capability a future conformer might need is rejected by
    // name in `docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is
    // an effect" ("Rejected: bare-means-pure ceilings on requirements").
    // `withComparable`'s requirement is bare.
    const ce = withComparable();
    expect(
      implement(ce, 'string', 'Comparable', { compare: consoleCompare }).json
    ).toBe('Nothing');
  });

  test('EFFECTS: a bare requirement does not constrain the BODY either', () => {
    const ce = withComparable();
    expect(
      implement(ce, 'string', 'Comparable', { compare: drawingCompare }).json
    ).toBe('Nothing');
  });

  test('EFFECTS: an explicit `pure` ceiling rejects a DECLARED effect', () => {
    // `pure` parses to the STATED empty set, which is distinct from a bare
    // (absent) specifier and is the strongest ceiling.
    const ce = withPureComparable();
    const message = implement(ce, 'string', 'Comparable', {
      compare: consoleCompare,
    }).toString();
    expect(message).toContain('protocol-signature-mismatch');
    // Appendix B: the diagnostic names the exceeded label and points at the
    // ceiling as a possible fix site.
    expect(message).toContain('it declares the effects `console`');
    expect(message).toContain('exceeded by `console`');
    expect(message).toContain(
      "the requirement's ceiling on `Comparable.compare`"
    );
    expect(message).toContain('widen the ceiling');
  });

  test('EFFECTS: an explicit `pure` ceiling rejects a BODY that exceeds it', () => {
    // The implementation's own marker is bare, so nothing it DECLARES exceeds
    // the ceiling — only what its body infers does.
    const ce = withPureComparable();
    const message = implement(ce, 'string', 'Comparable', {
      compare: drawingCompare,
    }).toString();
    expect(message).toContain('protocol-signature-mismatch');
    expect(message).toContain(
      'the body of `compare` infers the effects `random`'
    );
    expect(message).toContain('exceeded by `random`');
    expect(message).toContain(
      "the requirement's ceiling on `Comparable.compare`"
    );
  });

  test('EFFECTS: a PURER implementation of an effectful requirement is accepted', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Loud', {
      functions: { shout: '(self: Self) console -> string' },
    });
    expect(
      implement(ce, 'string', 'Loud', {
        shout: fnLiteral('string', ['self', 'Self']),
      }).json
    ).toBe('Nothing');
  });

  test('an implementation that is not a function literal is rejected', () => {
    const ce = withComparable();
    expect(
      implement(ce, 'string', 'Comparable', { compare: 42 }).toString()
    ).toContain('protocol-signature-mismatch');
  });

  test('a NOMINAL target substitutes for `Self`', () => {
    const ce = withComparable();
    ce.declareType('Point', 'tuple<number, number>');
    expect(
      implement(ce, 'Point', 'Comparable', {
        compare: fnLiteral('string', ['self', 'Self'], ['other', 'Point']),
      }).json
    ).toBe('Nothing');
    const r = implement(ce, 'Point', 'Comparable', {
      compare: fnLiteral('string', ['self', 'Self'], ['other', 'string']),
    });
    expect(r.toString()).toContain('at `Self = Point`');
  });

  test('ATOMIC REPLACE: an invalid re-declaration leaves the previous impl', () => {
    const ce = withComparable();
    const good = fnLiteral('string', ['self', 'Self'], ['other', 'Self']);
    expect(implement(ce, 'string', 'Comparable', { compare: good }).json).toBe(
      'Nothing'
    );
    const [edge] = protocolEdges(ce._protocolRegistry.Comparable);
    const stored = edge.impl;

    const r = implement(ce, 'string', 'Comparable', {
      compare: fnLiteral('string', ['self', 'Self'], ['other', 'number']),
    });
    expect(r.toString()).toContain('protocol-signature-mismatch');
    // The previous implementation — and `pending` — are untouched (P5).
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].impl).toBe(stored);
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
      false
    );

    // …and a VALID re-declaration does replace it.
    expect(
      implement(ce, 'string', 'Comparable', {
        compare: fnLiteral('string', ['self', 'Self'], ['other', 'any']),
      }).json
    ).toBe('Nothing');
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].impl).not.toBe(
      stored
    );
  });

  test('P47: a LATER program replaces, with its own stamp', () => {
    // The same-batch duplicate rule is a property of one program: each
    // program stamps the implementation with its own batch, and a second
    // program replaces the implementation without error.
    const ce = withComparable();
    const member = (resultType: string) =>
      fnLiteral(resultType, ['self', 'Self'], ['other', 'Self']);
    expect(
      implement(ce, 'string', 'Comparable', { compare: member('string') }).json
    ).toBe('Nothing');
    const [edge] = protocolEdges(ce._protocolRegistry.Comparable);
    const first = edge._implOrigin!.batch;

    const stored = edge.impl;
    expect(
      implement(ce, 'string', 'Comparable', { compare: member('"="') }).json
    ).toBe('Nothing');
    expect(edge.impl).not.toBe(stored);
    expect(edge._implOrigin!.batch).not.toBe(first);
  });

  test('P47: INSIDE a batch, a second block for the same pair is a duplicate', () => {
    // The engine-level half of the Epsil-surface pins: what makes the second
    // block a duplicate is the batch stamp, not anything Epsil-specific.
    const ce = withComparable();
    const member = (resultType: string) =>
      fnLiteral(resultType, ['self', 'Self'], ['other', 'Self']);
    ce._epsilBatchId = 42;
    try {
      expect(
        implement(ce, 'string', 'Comparable', { compare: member('string') })
          .json
      ).toBe('Nothing');
      const [edge] = protocolEdges(ce._protocolRegistry.Comparable);
      expect(edge._implOrigin!.batch).toBe(42);
      const stored = edge.impl;

      const r = implement(ce, 'string', 'Comparable', {
        compare: member('"="'),
      });
      expect(r.toString()).toContain('protocol-implementation-duplicate');
      expect(edge.impl).toBe(stored);

      // A LATER batch replaces.
      ce._epsilBatchId = 43;
      expect(
        implement(ce, 'string', 'Comparable', { compare: member('"="') }).json
      ).toBe('Nothing');
      expect(edge.impl).not.toBe(stored);
      expect(edge._implOrigin!.batch).toBe(43);
    } finally {
      ce._epsilBatchId = undefined;
    }
  });

  test('a RE-DECLARATION of the protocol leaves every implementation as it is', () => {
    // A protocol is declared once per scope: a later re-declaration with a
    // changed requirement set is refused, and the edge keeps its
    // implementation.
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    expect(
      implement(ce, 'string', 'Comparable', {
        compare: fnLiteral('string', ['self', 'Self'], ['other', 'Self']),
      }).json
    ).toBe('Nothing');
    const [edge] = protocolEdges(ce._protocolRegistry.Comparable);
    expect(edge.pending).toBe(false);

    // The result type changes: the re-declaration is refused.
    const r = ce
      .box([
        'Program',
        [
          'DeclareProtocol',
          'Comparable',
          [
            'Dictionary',
            [
              'KeyValuePair',
              'compare',
              [
                'Pair',
                { str: 'function' },
                { str: '(self: Self, other: Self) -> integer' },
              ],
            ],
          ],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('protocol-redefinition');
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0]).toBe(edge);
    expect(edge.pending).toBe(false);
  });

  describe('property handlers', () => {
    // `Named` has a `readwrite` property, so the B1 mutability gate
    // (`docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "Which types can conform")
    // admits only OBJECT types as conformers — a writable property is
    // meaningful only on a mutable object. `Holder`'s stored field is `v`,
    // deliberately not `hash` or `name`: a stored field of the property's own
    // name would satisfy the requirement by itself (Appendix B's field
    // backing), and these tests are about the hand-written accessors.
    const HOLDER = 'Holder';
    const withNamed = (): ComputeEngine => {
      const ce = new ComputeEngine();
      ce.declareProtocol('Named', {
        readonly: { hash: 'string' },
        readwrite: { name: 'string' },
      });
      ce.declareType(HOLDER, 'object{v: string}');
      return ce;
    };
    const full = (over: Record<string, any> = {}) => ({
      __get__hash: fnLiteral('string', ['self', 'Self']),
      __get__name: fnLiteral('string', ['self', 'Self']),
      __set__name: fnLiteral('Self', ['self', 'Self'], ['v', 'string']),
      ...over,
    });

    test('the canonical shapes register', () => {
      const ce = withNamed();
      expect(implement(ce, HOLDER, 'Named', full()).json).toBe('Nothing');
      expect(Object.keys(protocolEdges(ce._protocolRegistry.Named)[0].impl!)) //
        .toEqual(['__get__hash', '__get__name', '__set__name']);
    });

    test('a `get` handler must be UNARY', () => {
      const ce = withNamed();
      const r = implement(
        ce,
        HOLDER,
        'Named',
        full({
          __get__hash: fnLiteral('string', ['self', 'Self'], ['x', 'string']),
        })
      );
      expect(r.toString()).toContain('protocol-signature-mismatch');
      expect(r.toString()).toContain('`get hash`');
      expect(r.toString()).toContain('the requirement takes 1');
    });

    test('a `get` handler’s result is covariant with the property type', () => {
      const ce = withNamed();
      const r = implement(
        ce,
        HOLDER,
        'Named',
        full({ __get__hash: fnLiteral('integer', ['self', 'Self']) })
      );
      expect(r.toString()).toContain('protocol-signature-mismatch');
      expect(r.toString()).toContain('the result is `integer`');
    });

    test('a `set` handler’s second parameter is contravariant', () => {
      const ce = withNamed();
      const r = implement(
        ce,
        HOLDER,
        'Named',
        full({
          __set__name: fnLiteral('Self', ['self', 'Self'], ['v', 'integer']),
        })
      );
      expect(r.toString()).toContain('protocol-signature-mismatch');
      expect(r.toString()).toContain('argument 2 is `integer`');
      // …and a widened one is fine.
      expect(
        implement(
          ce,
          HOLDER,
          'Named',
          full({
            __set__name: fnLiteral('Self', ['self', 'Self'], ['v', 'any']),
          })
        ).json
      ).toBe('Nothing');
    });

    test('a `set` handler on a READONLY property is rejected', () => {
      const ce = withNamed();
      const r = implement(
        ce,
        HOLDER,
        'Named',
        full({
          __set__hash: fnLiteral('Self', ['self', 'Self'], ['v', 'string']),
        })
      );
      expect(r.toString()).toContain('protocol-property-readonly-set');
    });

    test('a READWRITE property with a `set` but no `get` misses the getter', () => {
      const ce = withNamed();
      const r = implement(ce, HOLDER, 'Named', {
        __get__hash: fnLiteral('string', ['self', 'Self']),
        __set__name: fnLiteral('Self', ['self', 'Self'], ['v', 'string']),
      });
      expect(r.toString()).toContain('protocol-implementation-missing');
      expect(r.toString()).toContain('get name');
    });

    test('a property handler naming a FUNCTION member steers to `function`', () => {
      const ce = withComparable();
      const r = implement(ce, 'string', 'Comparable', {
        __get__compare: fnLiteral('string', ['self', 'Self']),
      });
      expect(r.toString()).toContain('protocol-member-unknown');
      expect(r.toString()).toContain('FUNCTION member');
    });

    test('a `function` member naming a PROPERTY steers to `get`', () => {
      const ce = withNamed();
      const r = implement(ce, HOLDER, 'Named', {
        hash: fnLiteral('string', ['self', 'Self']),
      });
      expect(r.toString()).toContain('protocol-member-unknown');
      expect(r.toString()).toContain('get hash');
    });
  });
});

describe('ce.declareProtocolImplementation (host route)', () => {
  const withComparable = (): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    return ce;
  };

  test('declares the conformance edge and stores the host callbacks', () => {
    const ce = withComparable();
    const compare = (): string => '=';
    ce.declareProtocolImplementation('string', 'Comparable', {
      functions: { compare },
    });
    const [edge] = protocolEdges(ce._protocolRegistry.Comparable);
    expect(edge.targetKey).toBe('string');
    expect(edge.pending).toBe(false);
    // A HOST conformance, not a statement one — a statement re-run of the
    // protocol must not treat it as its own.
    expect(edge.declaredByStatement).toBe(false);
    // Stored DISTINGUISHABLY from an Epsil function literal (P10).
    expect(edge.impl!.compare).toEqual({ host: compare });
  });

  test('getters and setters ride under the mangled keys', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Named', {
      readonly: { hash: 'string' },
      readwrite: { name: 'string' },
    });
    // An OBJECT target — the B1 mutability gate applies to the host channel
    // too, since a host implementation IS a conformance declaration.
    ce.declareType('Holder', 'object{v: string}');
    ce.declareProtocolImplementation('Holder', 'Named', {
      getters: { hash: () => 'h', name: () => 'n' },
      setters: { name: (self: any) => self },
    });
    expect(
      Object.keys(protocolEdges(ce._protocolRegistry.Named)[0].impl!)
    ).toEqual(['__get__hash', '__get__name', '__set__name']);
  });

  test('a JS callback is TRUSTED: its arity is not checked', () => {
    // A host callback carries no signature the engine can read, so only
    // member-name coverage is validated — the operator-handler contract.
    const ce = withComparable();
    expect(() =>
      ce.declareProtocolImplementation('string', 'Comparable', {
        functions: { compare: () => '=' },
      })
    ).not.toThrow();
  });

  test('THROWS on a duplicate implementation (P5: no host replace)', () => {
    const ce = withComparable();
    ce.declareProtocolImplementation('string', 'Comparable', {
      functions: { compare: () => '=' },
    });
    expect(() =>
      ce.declareProtocolImplementation('string', 'Comparable', {
        functions: { compare: () => '<' },
      })
    ).toThrow(/protocol-implementation-duplicate/);
  });

  test('THROWS on an unknown member, a missing member and a readonly setter', () => {
    const ce = withComparable();
    expect(() =>
      ce.declareProtocolImplementation('string', 'Comparable', {
        functions: { cmpare: () => '=' },
      })
    ).toThrow(/protocol-member-unknown[\s\S]*Did you mean `compare`/);
    expect(() =>
      ce.declareProtocolImplementation('string', 'Comparable', {})
    ).toThrow(/protocol-implementation-missing/);

    ce.declareProtocol('Hashable', { readonly: { hash: 'string' } });
    expect(() =>
      ce.declareProtocolImplementation('string', 'Hashable', {
        getters: { hash: () => 'h' },
        setters: { hash: () => 'h' },
      })
    ).toThrow(/protocol-property-readonly-set/);
    // Nothing was registered by any of the rejected calls.
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
    expect(protocolEdges(ce._protocolRegistry.Hashable)).toEqual([]);
  });

  test('THROWS on an unknown protocol and an unknown target', () => {
    const ce = withComparable();
    expect(() =>
      ce.declareProtocolImplementation('string', 'Nope', {})
    ).toThrow(/protocol-unknown/);
    expect(() =>
      ce.declareProtocolImplementation('FooBar', 'Comparable', {
        functions: { compare: () => '=' },
      })
    ).toThrow(/protocol-target-unknown/);
  });

  test('THROWS on an invalid conformance target', () => {
    const ce = withComparable();
    expect(() =>
      ce.declareProtocolImplementation('integer | string', 'Comparable', {
        functions: { compare: () => '=' },
      })
    ).toThrow(/protocol-conformance-target-invalid/);
  });

  test('THROWS on an incomparable overlapping target', () => {
    const ce = withComparable();
    ce.declareProtocolImplementation('integer<1..10>', 'Comparable', {
      functions: { compare: () => '=' },
    });
    expect(() =>
      ce.declareProtocolImplementation('integer<5..20>', 'Comparable', {
        functions: { compare: () => '=' },
      })
    ).toThrow(/protocol-conformance-overlap/);
  });

  test('registers a CONDITIONAL conformance from `options.where`', () => {
    const ce = withComparable();
    ce.declareProtocolImplementation('string', 'Comparable', {
      functions: { compare: () => '=' },
    });
    ce.declareProtocolImplementation(
      'list<T>',
      'Comparable',
      { functions: { compare: () => '<' } },
      { where: 'T is Comparable' }
    );
    const edge = protocolEdges(ce._protocolRegistry.Comparable).find(
      (c) => c.where !== undefined
    )!;
    expect(edge.targetKey).toBe('list<T> where T is Comparable');
    expect(edge.where).toEqual([{ name: 'T', protocols: ['Comparable'] }]);
    expect(edge.pending).toBe(false);
    // Applies to `list<string>` (string conforms) and not to `list<integer>`.
    const conformsTo = ce._typeResolver.conformsTo!;
    expect(conformsTo(ce.type('list<string>').type, 'Comparable')).toBe(true);
    expect(conformsTo(ce.type('list<integer>').type, 'Comparable')).toBe(false);
  });

  test('THROWS on a malformed `options.where` clause', () => {
    const ce = withComparable();
    expect(() =>
      ce.declareProtocolImplementation(
        'list<T>',
        'Comparable',
        { functions: { compare: () => '=' } },
        { where: 'T: ,' }
      )
    ).toThrow(/protocol-conformance-target-invalid/);
  });

  test('THROWS when the head names a variable the clause does not bind', () => {
    const ce = withComparable();
    expect(() =>
      ce.declareProtocolImplementation(
        'list<U>',
        'Comparable',
        { functions: { compare: () => '=' } },
        { where: 'T' }
      )
    ).toThrow(/protocol-conformance-target-invalid/);
  });

  test('fulfils a conformance that the STATEMENT route left pending', () => {
    const ce = withComparable();
    ce.box([
      'Program',
      ['DeclareConformance', { str: 'string' }, ['List', 'Comparable']],
    ]) //
      .evaluate();
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
      true
    );
    ce.declareProtocolImplementation('string', 'Comparable', {
      functions: { compare: () => '=' },
    });
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toHaveLength(1);
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
      false
    );
  });

  test('THROWS on a duplicate MANGLED key', () => {
    // The three buckets share one key space once mangled:
    // `functions['__get__hash']` and `getters['hash']` are the same key, and
    // the collision must not silently keep the last.
    const ce = new ComputeEngine();
    ce.declareProtocol('Hashable', { readonly: { hash: 'string' } });
    expect(() =>
      ce.declareProtocolImplementation('string', 'Hashable', {
        functions: { __get__hash: () => 'h' },
        getters: { hash: () => 'h' },
      })
    ).toThrow(/provides `__get__hash` more than once/);
    expect(protocolEdges(ce._protocolRegistry.Hashable)).toEqual([]);
  });

  test('a RE-DECLARATION of the protocol leaves a HOST implementation as it is', () => {
    // The statement-route counterpart is in the P17 block. A re-declaration
    // in the same scope that adds a requirement is refused, so the host
    // implementation stays fulfilled.
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    ce.declareProtocolImplementation('string', 'Comparable', {
      functions: { compare: () => '=' },
    });
    const [edge] = protocolEdges(ce._protocolRegistry.Comparable);
    expect(edge.pending).toBe(false);

    // A new requirement the implementation does not cover.
    const r = ce
      .box([
        'Program',
        [
          'DeclareProtocol',
          'Comparable',
          [
            'Dictionary',
            [
              'KeyValuePair',
              'compare',
              ['Pair', { str: 'function' }, { str: COMPARE_SIG }],
            ],
            [
              'KeyValuePair',
              'hash',
              ['Pair', { str: 'readonly' }, { str: 'string' }],
            ],
          ],
        ],
      ])
      .evaluate();
    expect(r.toString()).toContain('protocol-redefinition');
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0]).toBe(edge);
    expect(edge.pending).toBe(false);
  });

  test('BOTH CHANNELS: the same fault throws on the host route and is a VALUE on the statement route', () => {
    const host = new ComputeEngine();
    host.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    expect(() =>
      host.declareProtocolImplementation('string', 'Comparable', {
        functions: { cmpare: () => '=' },
      })
    ).toThrow(/protocol-member-unknown/);

    const statement = new ComputeEngine();
    statement.declareProtocol('Comparable', {
      functions: { compare: COMPARE_SIG },
    });
    const r = statement
      .box([
        'Program',
        [
          'DeclareConformance',
          { str: 'string' },
          ['List', 'Comparable'],
          [
            'Dictionary',
            [
              'KeyValuePair',
              'cmpare',
              [
                'Function',
                ['Typed', { str: 'b' }, { str: 'string' }],
                'a',
                'b',
              ],
            ],
          ],
        ] as any,
      ])
      .evaluate();
    expect(r.operator).toBe('Error');
    expect(r.toString()).toContain('protocol-member-unknown');
  });
});

describe('lattice inheritance: an INHERITED implementation is not pending', () => {
  // Appendix A "Lattice inheritance and overlap": an implementation
  // registered for a supertype satisfies the completeness requirement of
  // every conforming subtype, so an implementation-LESS edge below a
  // fulfilled one is complete — the `pending` flag (and the end-of-batch
  // warning that reads it) must say so.
  const COMPARABLE =
    'protocol Comparable {\n  function compare(self: Self, other: Self) -> string\n}';
  const IMPL = (target: string) =>
    `type ${target} is Comparable {\n  function compare(self: Self, other: Self) -> string { "=" }\n}`;
  const codes = (ce: ComputeEngine, source: string): string[] =>
    executeEpsil(ce, source).diagnostics.map((d) => d.message[0] as string);
  const flags = (ce: ComputeEngine): [string, boolean][] =>
    protocolEdges(ce._protocolRegistry.Comparable).map((c) => [
      c.targetKey,
      c.pending,
    ]);

  test('the supertype implementation comes FIRST', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    expect(codes(ce, IMPL('number'))).toEqual([]);
    // `integer <: number`, so the conformance is fulfilled on the spot: no
    // pending edge, and no warning in this batch or any later one.
    expect(codes(ce, 'type integer is Comparable')).toEqual([]);
    expect(codes(ce, '1 + 1')).toEqual([]);
    expect(flags(ce)).toEqual([
      ['number', false],
      ['integer', false],
    ]);
  });

  test('the subtype conformance comes first, and CLEARS when the implementation lands', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    expect(codes(ce, 'type integer is Comparable')).toEqual([
      'protocol-implementation-pending',
    ]);
    expect(codes(ce, IMPL('number'))).toEqual([]);
    expect(codes(ce, '1 + 1')).toEqual([]);
    expect(flags(ce)).toEqual([
      ['integer', false],
      ['number', false],
    ]);
  });

  test('inheritance does NOT run upward', () => {
    // `number` is not covered by an `integer` implementation.
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, IMPL('integer'));
    expect(codes(ce, 'type number is Comparable')).toEqual([
      'protocol-implementation-pending',
    ]);
    expect(flags(ce)).toEqual([
      ['integer', false],
      ['number', true],
    ]);
  });

  test('a RE-DECLARATION of the protocol leaves the inherited edges as they are', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, IMPL('number'));
    executeEpsil(ce, 'type integer is Comparable');
    expect(flags(ce)).toEqual([
      ['number', false],
      ['integer', false],
    ]);

    // A changed requirement in the same scope is refused: the `number`
    // implementation still matches, and the `integer` edge still inherits it.
    expect(
      executeEpsil(
        ce,
        'protocol Comparable {\n  function compare(self: Self, other: Self) -> integer\n}'
      ).value.toString()
    ).toContain('protocol-redefinition');
    expect(flags(ce)).toEqual([
      ['number', false],
      ['integer', false],
    ]);
  });

  test('a HOST implementation is inherited too', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('Comparable', { functions: { compare: COMPARE_SIG } });
    ce.box([
      'Program',
      ['DeclareConformance', { str: 'integer' }, ['List', 'Comparable']],
    ]) //
      .evaluate();
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
      true
    );
    ce.declareProtocolImplementation('number', 'Comparable', {
      functions: { compare: () => '=' },
    });
    expect(flags(ce)).toEqual([
      ['integer', false],
      ['number', false],
    ]);
  });
});

describe('_protocolRegistryRollbackPoint', () => {
  test('a fresh declaration is discarded and the axes are bumped', () => {
    const ce = new ComputeEngine();
    const rollback = ce._protocolRegistryRollbackPoint();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    expect(ce._protocolRegistry.Comparable).toBeDefined();
    const a0 = ce._anyVersion;
    const w0 = ce._worldVersion;
    rollback();
    expect(ce._protocolRegistry.Comparable).toBeUndefined();
    // A rollback that restored something is a `config` event (all axes).
    expect(ce._anyVersion).toBeGreaterThan(a0);
    expect(ce._worldVersion).toBeGreaterThan(w0);
  });

  test('a NO-OP rollback bumps nothing', () => {
    // The pass runs on every `executeEpsil` call; the overwhelming majority
    // of programs declare no protocols at all.
    const ce = new ComputeEngine();
    const rollback = ce._protocolRegistryRollbackPoint();
    const a0 = ce._anyVersion;
    rollback();
    expect(ce._anyVersion).toBe(a0);
  });

  test('conformance edges and implementations are restored per FIELD', () => {
    // Records (and their edges) mutate IN PLACE, so the snapshot is per-field.
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    ce.box([
      'Program',
      ['DeclareConformance', { str: 'string' }, ['List', 'Comparable']],
    ]).evaluate();
    const record = ce._protocolRegistry.Comparable;
    const edge = protocolEdges(record)[0];

    const rollback = ce._protocolRegistryRollbackPoint();
    ce.box([
      'Program',
      [
        'DeclareConformance',
        { str: 'string' },
        ['List', 'Comparable'],
        [
          'Dictionary',
          ['KeyValuePair', 'compare', ['Function', 'x', 'a', 'b']],
        ],
      ],
    ]).evaluate();
    ce.box([
      'Program',
      ['DeclareConformance', { str: 'number' }, ['List', 'Comparable']],
    ]).evaluate();
    expect(protocolEdges(record)).toHaveLength(2);
    expect(edge.pending).toBe(false);

    rollback();
    expect(ce._protocolRegistry.Comparable).toBe(record);
    expect(protocolEdges(record)).toHaveLength(1);
    expect(edge.pending).toBe(true);
    expect(edge.impl).toBeUndefined();
  });

  test('the P47 batch STAMP is snapshotted with the implementation', () => {
    // The stamp is registry state: the pre-pass installs a block (stamped),
    // this thunk removes it, and the evaluation loop's own install must not
    // then read the pre-pass's stamp as a same-batch duplicate.
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    ce.box([
      'Program',
      ['DeclareConformance', { str: 'string' }, ['List', 'Comparable']],
    ]).evaluate();
    const edge = protocolEdges(ce._protocolRegistry.Comparable)[0];

    const rollback = ce._protocolRegistryRollbackPoint();
    ce._epsilBatchId = 7;
    try {
      ce.box([
        'Program',
        [
          'DeclareConformance',
          { str: 'string' },
          ['List', 'Comparable'],
          [
            'Dictionary',
            ['KeyValuePair', 'compare', ['Function', 'x', 'a', 'b']],
          ],
        ],
      ]).evaluate();
      expect(edge._implOrigin!.batch).toBe(7);

      rollback();
      expect(edge.impl).toBeUndefined();
      expect(edge._implOrigin).toBeUndefined();
    } finally {
      ce._epsilBatchId = undefined;
    }
  });

  test('the Epsil static pre-pass leaves the registry untouched', () => {
    // `staticDiagnostics` runs the transaction; the program's REAL evaluation
    // then performs the declarations in statement order.
    const ce = new ComputeEngine();
    const source = 'protocol Copyable {}\ntype string is Copyable';
    const [ast] = parseEpsil(source);
    staticDiagnostics(ce, ast, source);
    expect(ce._protocolRegistry.Copyable).toBeUndefined();
  });
});

describe('protocol registry state events', () => {
  const advanced = (ce: ComputeEngine, f: () => void) => {
    const a0 = ce._anyVersion;
    const s0 = ce._semanticVersion;
    const w0 = ce._worldVersion;
    f();
    return {
      any: ce._anyVersion > a0,
      semantic: ce._semanticVersion > s0,
      world: ce._worldVersion > w0,
    };
  };

  test('a conformance ADDITION advances all three axes (the config mask, P16)', () => {
    // Conformance is monotonically ADDED, so a cached static-dispatch
    // resolution can be invalidated by a later, more specific conformance.
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    expect(
      advanced(ce, () => {
        ce.box([
          'Program',
          ['DeclareConformance', { str: 'string' }, ['List', 'Comparable']],
        ]).evaluate();
      })
    ).toEqual({ any: true, semantic: true, world: true });
  });

  test('a protocol declaration advances all three axes', () => {
    const ce = new ComputeEngine();
    expect(advanced(ce, () => ce.declareProtocol('Copyable', {}))).toEqual({
      any: true,
      semantic: true,
      world: true,
    });
  });
});

describe('P8: a protocol name in TYPE position', () => {
  // A protocol is not a type and its name is deliberately absent from the type
  // registry, so the type layer — which has no registry of its own — could only
  // report a generic "unknown type". The ENGINE's resolver sees the protocol
  // registry, so its resolve-failure path names the confusion and points at the
  // constrained-variable spelling that was meant.
  const GUIDANCE =
    '`Comparable` is a protocol, not a type. Use a constrained variable: ' +
    '`(x: T) -> boolean where T is Comparable`';

  const engineWithComparable = (): ComputeEngine => {
    const ce = new ComputeEngine();
    ce.box(['Program', protocolWithCompare('Comparable')]).evaluate();
    return ce;
  };

  test('`ce.type()` fails with the code and the guidance', () => {
    const ce = engineWithComparable();
    let caught: any;
    try {
      ce.type('Comparable');
    } catch (e) {
      caught = e;
    }
    expect(caught?.code).toBe('protocol-in-type-position');
    expect(caught?.rawMessage).toBe(`protocol-in-type-position: ${GUIDANCE}`);
  });

  test('a host declaration naming one in a signature is refused', () => {
    const ce = engineWithComparable();
    let caught: any;
    try {
      ce.declare('f', { signature: '(Comparable) -> boolean' });
    } catch (e) {
      caught = e;
    }
    expect(caught?.code).toBe('protocol-in-type-position');
    expect(caught?.rawMessage).toContain(GUIDANCE);
  });

  test('the box route turns it into an error VALUE carrying the code', () => {
    // The E2 signature marker of a function literal: the type text reaches the
    // engine's resolver, and the structured code becomes the error's own.
    const ce = engineWithComparable();
    const f = ce.box([
      'Function',
      ['Typed', ['Block', 'True'], { str: '(x: Comparable) -> boolean' }],
      'x',
    ] as any);
    expect(f.toString()).toContain('ErrorCode("protocol-in-type-position"');
    // The code is the head of the thrown message; it is not repeated in the
    // detail.
    expect(f.toString()).toContain(GUIDANCE);
  });

  test('an ordinary unknown type keeps its ordinary failure', () => {
    const ce = engineWithComparable();
    let caught: any;
    try {
      ce.type('Zork');
    } catch (e) {
      caught = e;
    }
    expect(caught?.code).toBeUndefined();
    expect(caught?.rawMessage).toBe('Unknown type `Zork`');
  });

  test('the name is NOT registered as a type', () => {
    // The diagnosis is made on the resolve MISS; the registry is untouched, so
    // `Comparable` stays unavailable everywhere a type name is legal.
    const ce = engineWithComparable();
    expect(ce._typeResolver.names).not.toContain('Comparable');
    // …and a re-declaration still reads "already declared", not "already a
    // type": the P8 probe treats the throw as "not a type".
    expect(() => ce.declareProtocol('Comparable', {})).toThrow(
      'already declared'
    );
  });
});

//
// ── The declared-contract widening guard ────────────────────────────────────
//
// A protocol dispatcher's effect set is DERIVED from the conformers of a BARE
// requirement, so registering a conformance can widen it — and a function
// annotated `pure` that calls through that dispatcher then declares something
// untrue. Such a statement is BLOCKED, not merely flagged: the engine
// re-derives every declared-effect contract after the registration and rolls
// the registration back when one is exceeded
// (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is an
// effect").
//

describe('conformance-widens-declared-contract', () => {
  /** An engine with a BARE `Speaker.speak` requirement and one PURE conformer,
   * so a dependent's call through the dispatcher typechecks. */
  const withSpeaker = (): ComputeEngine => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'protocol Speaker {\n  function speak(self: Self) -> string\n}'
    );
    executeEpsil(
      ce,
      'type string is Speaker {\n  function speak(self: Self) -> string { "hi" }\n}'
    );
    return ce;
  };

  /** `type number is Speaker { … Random() … }` — the DRAWING conformer that
   * widens the derived union to `{random}`. */
  const DRAWING =
    'type number is Speaker {\n  function speak(self: Self) -> string { Random() }\n}';

  test('the drawing conformance is REJECTED, naming the dependent and the label', () => {
    const ce = withSpeaker();
    expect(
      executeEpsil(ce, 'function f() pure -> unknown { speak("x") }').value.json
    ).toBe('Nothing');

    const message = executeEpsil(ce, DRAWING).value.toString();
    expect(message).toContain('conformance-widens-declared-contract');
    expect(message).toContain('`f` declares `pure` but would infer `random`');
    expect(message).toContain('exceeding: `random`');
  });

  test('the rejected registration is ROLLED BACK', () => {
    const ce = withSpeaker();
    executeEpsil(ce, 'function f() pure -> unknown { speak("x") }');
    executeEpsil(ce, DRAWING);

    // The edge is gone…
    expect(
      protocolEdges(ce._protocolRegistry.Speaker).map((c) => c.targetKey)
    ).toEqual(['string']);
    // …the dispatcher's derived union is pure again…
    expect(ce.lookupDefinition('speak')!['operator'].pure).toBe(true);
    // …the dependent still works…
    expect(executeEpsil(ce, 'f()').value.toString()).toBe('"hi"');
    // …and a later PURE conformance still registers.
    expect(
      executeEpsil(
        ce,
        'type boolean is Speaker {\n  function speak(self: Self) -> string { "b" }\n}'
      ).value.json
    ).toBe('Nothing');
    expect(
      protocolEdges(ce._protocolRegistry.Speaker).map((c) => c.targetKey)
    ).toEqual(['string', 'boolean']);
  });

  test('EVERY violated dependent is named, including a TRANSITIVE one', () => {
    // `g` reaches the dispatcher only through `mid`, whose own arrow is BARE —
    // so `mid` re-derives to `{random}` and carries the widening onward. (A
    // contract-holding intermediate would stop it: its declared set is what
    // its callers see, and the violation is reported at the intermediate.)
    const ce = withSpeaker();
    executeEpsil(ce, 'function f() pure -> unknown { speak("x") }');
    executeEpsil(ce, 'function mid() { speak("x") }');
    executeEpsil(ce, 'function g() pure -> unknown { mid() }');

    const message = executeEpsil(ce, DRAWING).value.toString();
    expect(message).toContain('`f` declares `pure`');
    expect(message).toContain('`g` declares `pure`');
  });

  test('a VALUE-half contract — a `let` holding a literal — is covered too', () => {
    // The index spans both halves of a binding: a `let` with an effect-bearing
    // arrow type holds its contract on the value definition, not on an
    // operator definition.
    const ce = withSpeaker();
    executeEpsil(ce, 'let cb: () pure -> unknown = () => speak("x")');
    expect(ce.lookupDefinition('cb')!['value']).toBeDefined();
    expect(ce.lookupDefinition('cb')!['operator']).toBeUndefined();

    const message = executeEpsil(ce, DRAWING).value.toString();
    expect(message).toContain('conformance-widens-declared-contract');
    expect(message).toContain('`cb` declares `pure` but would infer `random`');
  });

  test('a RE-DECLARATION of the protocol cannot widen the dispatcher', () => {
    // A requirement that gains a `random` ceiling would make every call
    // through the dispatcher random. The protocol is declared once per scope,
    // so the re-declaration is refused and nothing widens.
    const ce = withSpeaker();
    executeEpsil(ce, 'function f() pure -> unknown { speak("x") }');

    const message = executeEpsil(
      ce,
      'protocol Speaker {\n  function speak(self: Self) random -> string\n}'
    ).value.toString();
    expect(message).toContain('protocol-redefinition');

    // The ORIGINAL requirement is still in force: the bare signature, a pure
    // dispatcher, and the pure conformer still dispatching.
    expect(ce._protocolRegistry.Speaker.members.speak).toEqual({
      kind: 'function',
      signature: '(self: Self) -> string',
    });
    expect(ce.lookupDefinition('speak')!['operator'].pure).toBe(true);
    expect(executeEpsil(ce, 'speak("y")').value.toString()).toBe('"hi"');
    expect(executeEpsil(ce, 'f()').value.toString()).toBe('"hi"');
  });

  test('a conformance that widens NOTHING declared is accepted', () => {
    // The control: the same drawing conformer, with no declared contract in
    // reach. The dispatcher's union widens, which is the designed behavior.
    const ce = withSpeaker();
    executeEpsil(ce, 'function loose() { speak("x") }');
    expect(executeEpsil(ce, DRAWING).value.json).toBe('Nothing');
    expect(ce.lookupDefinition('speak')!['operator'].effects).toEqual([
      'random',
    ]);
  });

  // CE-3896: a contract that is false before the registration is not the
  // fault of the conformance.
  describe('a contract that is already false', () => {
    const SHOW =
      'protocol Show { function show(self: Self) -> string }\n' +
      'type real is Show { function show(self) -> string { "r" } }\n';
    const runProgram = (source: string) => {
      const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
      return {
        value: value.toString(),
        diagnostics: diagnostics.map((d) => String(d.message[1])),
      };
    };

    test('a program that defines `Add` for its own type (`+` is the library function)', () => {
      expect(
        runProgram(`let passed = 0
function check() scope { passed = passed + 1 }
protocol Show { function show(self: Self) -> string }
type real is Show { function show(self) -> string { "r" } }
type Log = object{n: integer}
function Add(x: number, y: number) -> number { std::Add(x, y) }
function Add(x: Log, y: number) -> number { x.n = 1; 0 }
check()
(passed, show(2))`)
      ).toEqual({ value: '(1, "r")', diagnostics: [] });
    });

    test.each(['Add', 'plus'])(
      'an overload of `%s` that writes state is an error of its caller only',
      (name) => {
        expect(
          runProgram(`let passed = 0
function check() scope { passed = ${name}(passed, 1) }
${SHOW}type Log = object{n: integer}
function ${name}(x: number, y: number) -> number { std::Add(x, y) }
function ${name}(x: Log, y: number) -> number { x.n = 1; 0 }
check()
(passed, show(2))`)
        ).toEqual({
          value: '(1, "r")',
          diagnostics: ['expected `scope effects`, got `scope state effects`'],
        });
      }
    );

    /** `f` states `pure`, and is false since `later` was defined. */
    const FALSE_CONTRACT = (body: string) =>
      `function f(x) pure -> unknown { ${body} }`;

    test('only the effects that the conformance adds are refused and named', () => {
      const ce = withSpeaker();
      executeEpsil(ce, FALSE_CONTRACT('later(x); speak("x")'));
      executeEpsil(
        ce,
        'type Log = object{n: integer}\nfunction later(x: Log) state { x.n = 1 }'
      );
      expect(
        executeEpsil(
          ce,
          'type boolean is Speaker {\n  function speak(self: Self) -> string { "b" }\n}'
        ).value.json
      ).toBe('Nothing');

      const message = executeEpsil(ce, DRAWING).value.toString();
      expect(message).toContain('conformance-widens-declared-contract');
      expect(message).toContain('exceeding: `random`');
    });

    test('a contract that is false by unknown effects refuses no conformance', () => {
      const ce = withSpeaker();
      executeEpsil(ce, FALSE_CONTRACT('later(x); speak("x")'));
      executeEpsil(ce, 'function later(g: (number) any -> number) { g(1) }');
      expect(executeEpsil(ce, DRAWING).value.json).toBe('Nothing');
    });

    // A type declaration settles again a conformance that an earlier one made
    // pending. The tests make the edge pending themselves.
    const settleAgain = (ce: ComputeEngine, targetKey: string): boolean => {
      const edge = protocolEdges(ce._protocolRegistry.Speaker).find(
        (e) => e.targetKey === targetKey
      )!;
      edge.pending = true;
      ce._noteConformanceRegistryChange();
      executeEpsil(ce, 'function f() pure -> unknown { speak("x") }');
      settleConformancesAfterFill(ce);
      return !edge.pending;
    };

    test('a settled conformance is fulfilled when it adds no effect', () => {
      const ce = withSpeaker();
      executeEpsil(ce, 'function g(x) pure -> unknown { later(x) }');
      executeEpsil(ce, 'function later(x) random { random() }');
      expect(settleAgain(ce, 'string')).toBe(true);
    });

    test('a settled conformance that falsifies a contract stays pending', () => {
      const ce = withSpeaker();
      executeEpsil(ce, DRAWING);
      expect(settleAgain(ce, 'number')).toBe(false);
    });
  });
});

//
// ── A refused re-declaration keeps the derived union ────────────────────────
//

describe('a refused re-declaration keeps the dispatcher union', () => {
  test('a refused protocol re-declaration does not strand the drawing implementation', () => {
    // The dispatcher's derived effect set is the union over the conformers of
    // a BARE requirement that dispatch can reach. A re-declaration that
    // retypes the requirement in the same scope is refused, so the
    // implementation stays a dispatch candidate and its effects stay in the
    // union.
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'protocol Speaker {\n  function speak(self: Self) -> string\n}'
    );
    executeEpsil(
      ce,
      'type number is Speaker {\n  function speak(self: Self) -> string { Random() }\n}'
    );
    expect(ce.lookupDefinition('speak')!['operator'].effects).toEqual([
      'random',
    ]);

    expect(
      executeEpsil(
        ce,
        'protocol Speaker {\n  function speak(self: Self, other: Self) -> string\n}'
      ).value.toString()
    ).toContain('protocol-redefinition');
    expect(
      protocolEdges(ce._protocolRegistry.Speaker).map((c) => c.pending)
    ).toEqual([false]);
    expect(ce.lookupDefinition('speak')!['operator'].effects).toEqual([
      'random',
    ]);
  });
});
