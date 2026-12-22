import { operand } from '../../src/math-json/utils';
import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { validEpsil } from '../utils';
import { protocolEdges } from '../../src/compute-engine/conformance-store';
import { explainErrorCode } from '../../src/epsil/error-explanations';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

//
// Epsil protocol declarations, conformances, implementations, and dispatch.
//
// The lowering (fixed contract, mirrored by the engine's operators):
//
//   protocol Comparable { function compare(self: Self, other: Self) -> string }
//     → ["DeclareProtocol", "Comparable",
//         ["Dictionary", ["KeyValuePair", "compare",
//           ["Pair", {str: "function"},
//                    {str: "(self: Self, other: Self) -> string"}]]]]
//
//   type string is Hashable & Comparable
//     → ["DeclareConformance", {str: "string"}, ["List", "Hashable", "Comparable"]]
//
// Member signatures travel as source text (like a `type` body): the engine
// parses them, which is what keeps `Self` — a textual substitution token, not
// a declarable type — engine-side.
//

/** The diagnostic messages (code + arguments) of a parse, in order. */
function diagnosticsOf(source: string, typeNames?: readonly string[]) {
  const [, diagnostics] = parseEpsil(source, undefined, { typeNames });
  return diagnostics.map((d) => d.message);
}

// Several batches below call `print(…)`, whose `Print` operator writes to the
// console by design; silence it so the suite output carries only results.
let consoleLog: jest.SpyInstance;
beforeAll(() => {
  consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => consoleLog.mockRestore());

/** Diagnostic codes of an `executeEpsil` batch, in order. */
function runCodes(ce: ComputeEngine, source: string): string[] {
  return executeEpsil(ce, source).diagnostics.map((d) =>
    Array.isArray(d.message) ? String(d.message[0]) : String(d.message)
  );
}

const COMPARABLE =
  'protocol Comparable {\n  function compare(self: Self, other: Self) -> string\n}';

describe('EPSIL PROTOCOL DECLARATIONS', () => {
  test('a function member lowers to a `function` Pair of the signature SOURCE', () => {
    expect(validEpsil(COMPARABLE)).toStrictEqual([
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
            { str: '(self: Self, other: Self) -> string' },
          ],
        ],
      ],
    ]);
  });

  test('`readonly` and `readwrite` property members', () => {
    expect(
      validEpsil(
        'protocol Named {\n  readonly hash: string\n  readwrite name: string\n}'
      )
    ).toStrictEqual([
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
    ]);
  });

  test('a SEMANTIC protocol declares no members and carries no dictionary', () => {
    expect(validEpsil('protocol Copyable {}')).toStrictEqual([
      'DeclareProtocol',
      'Copyable',
    ]);
  });

  test('a bare `value: string` member steers to the property keywords', () => {
    expect(
      diagnosticsOf('protocol Computeable {\n  value: string\n}')
    ).toStrictEqual([['protocol-member-keyword-missing', 'value']]);
  });

  test('a member that is neither shape is a signature diagnostic', () => {
    expect(diagnosticsOf('protocol P {\n  compare(a, b)\n}')).toStrictEqual([
      ['protocol-member-signature-expected', 'P'],
    ]);
  });

  test('a `protocol` with no name is diagnosed', () => {
    expect(diagnosticsOf('protocol { }')[0]?.[0]).toBe(
      'protocol-name-expected'
    );
  });

  test('TOP-LEVEL ONLY: a protocol inside a block is a hard error', () => {
    // Protocols are engine-global, exactly like types — no hoisting.
    expect(diagnosticsOf('do { protocol P {} }')).toStrictEqual([
      ['protocol-declaration-not-top-level', 'P'],
    ]);
    expect(diagnosticsOf('function g(x) { protocol P {} }')).toStrictEqual([
      ['protocol-declaration-not-top-level', 'P'],
    ]);
  });

  test('a DISCARDED declaration does not flavor later diagnostics', () => {
    // The name is seeded for the member block, and unseeded again on every
    // failure return: a declaration the parser threw away is not a protocol, so
    // the name in type position is a plain unknown type — not the
    // `protocol-in-type-position` guidance a real protocol draws.
    expect(
      diagnosticsOf(
        'function f(x) {\n  protocol Bogus { function m(self: Self) -> integer }\n  1\n}\nlet y: Bogus = 1'
      )
    ).toStrictEqual([
      ['protocol-declaration-not-top-level', 'Bogus'],
      ['type-annotation-error', 'Unknown type `Bogus`'],
    ]);
    // …the same for the other failure return, a declaration with no body.
    expect(diagnosticsOf('protocol Bogus\nlet y: Bogus = 1')).toStrictEqual([
      ['opening-bracket-expected', '{'],
      ['type-annotation-error', 'Unknown type `Bogus`'],
    ]);
    // A SUCCESSFUL declaration still draws the protocol diagnostic.
    expect(
      diagnosticsOf(
        'protocol Good { function m(self: Self) -> integer }\nlet y: Good = 1'
      )
    ).toStrictEqual([['protocol-in-type-position', 'Good']]);
  });

  test('…and a failed RE-declaration does not unseed the name it re-declares', () => {
    // Unseeding is conditional on the name not being known BEFORE the statement:
    // a protocol declared earlier in the program (or by the engine's registry)
    // survives a later misplaced copy of itself.
    expect(
      diagnosticsOf(
        'protocol Good { function m(self: Self) -> integer }\nfunction f(x) {\n  protocol Good { function m(self: Self) -> integer }\n  1\n}\nlet y: Good = 1'
      )
    ).toStrictEqual([
      ['protocol-declaration-not-top-level', 'Good'],
      ['protocol-in-type-position', 'Good'],
    ]);
    const [, diagnostics] = parseEpsil(
      'function f(x) {\n  protocol Seeded { function m(self: Self) -> integer }\n  1\n}\nlet y: Seeded = 1',
      undefined,
      { protocolNames: ['Seeded'] }
    );
    expect(diagnostics.map((d) => d.message)).toStrictEqual([
      ['protocol-declaration-not-top-level', 'Seeded'],
      ['protocol-in-type-position', 'Seeded'],
    ]);
  });

  test('the statement after a misplaced protocol still parses', () => {
    // The declaration is parsed and DISCARDED, so the cursor lands past the
    // member block and the enclosing statement list is not swallowed.
    expect(
      diagnosticsOf('do { protocol P { readonly a: string }\n 1 }')
    ).toStrictEqual([['protocol-declaration-not-top-level', 'P']]);
  });

  test('`Self` is contextual: it is only known inside the braces', () => {
    // A protocol signature may name `Self`; an ordinary annotation may not
    // (it is not a declarable type — ruling P12).
    expect(diagnosticsOf(COMPARABLE)).toStrictEqual([]);
    expect(diagnosticsOf('let x: Self = 1')[0]?.[0]).toBe(
      'type-annotation-error'
    );
  });

  test('`protocol` is an ACTIVE word: it is reserved in expression position', () => {
    expect(diagnosticsOf('y = protocol')).toStrictEqual([
      ['reserved-word', 'protocol'],
    ]);
  });
});

describe('EPSIL CONFORMANCE DECLARATIONS', () => {
  test('`type string is Hashable` lowers to DeclareConformance', () => {
    expect(validEpsil('type string is Hashable')).toStrictEqual([
      'DeclareConformance',
      { str: 'string' },
      ['List', 'Hashable'],
    ]);
  });

  test('the `&` form lists protocol NAMES (not a type intersection)', () => {
    expect(validEpsil('type string is Hashable & Comparable')).toStrictEqual([
      'DeclareConformance',
      { str: 'string' },
      ['List', 'Hashable', 'Comparable'],
    ]);
  });

  test('the target may be a ground APPLICATION, captured as source text', () => {
    expect(validEpsil('type list<integer> is Hashable')).toStrictEqual([
      'DeclareConformance',
      { str: 'list<integer>' },
      ['List', 'Hashable'],
    ]);
  });

  test('the COMBINED form lowers to TWO top-level statements', () => {
    // Not a nested `Block` — that would push a scope, and both statements are
    // top-level only.
    expect(
      validEpsil('type Point = tuple<number, number> is Comparable')
    ).toStrictEqual([
      'Program',
      ['DeclareType', 'Point', { str: 'tuple<number, number>' }],
      ['DeclareConformance', { str: 'Point' }, ['List', 'Comparable']],
    ]);
  });

  test('an implementation block is carried syntactically', () => {
    expect(
      validEpsil(
        'type string is Comparable {\n  function compare(self: Self, other: Self) -> string { "=" }\n}'
      )
    ).toStrictEqual([
      'DeclareConformance',
      { str: 'string' },
      ['List', 'Comparable'],
      [
        'Dictionary',
        [
          'KeyValuePair',
          'compare',
          [
            'Function',
            ['Typed', ['Block', { str: '=' }], { str: 'string' }],
            ['Typed', 'self', { str: 'Self' }],
            ['Typed', 'other', { str: 'Self' }],
          ],
        ],
      ],
    ]);
  });

  test('`get`/`set` members ride under mangled keys', () => {
    const ast = validEpsil(
      'type Person is Nameable {\n  get name(self: Self) -> string { "a" }\n  set name(self: Self, v: string) -> string { v }\n}'
    ) as any[];
    const keys = (ast[3] as any[]).slice(1).map((kv: any[]) => kv[1]);
    expect(keys).toStrictEqual(['__get__name', '__set__name']);
  });

  test('the expression-position `is` type test is UNAFFECTED', () => {
    // Statement position is disjoint from `TYPE_TEST_PRECEDENCE`.
    expect(validEpsil('x is integer')).toStrictEqual([
      'MatchesType',
      'x',
      ['TypeFrom', { str: 'integer' }],
    ]);
    expect(validEpsil('let b = x is integer')).toStrictEqual([
      'Declare',
      'b',
      [
        'Dictionary',
        [
          'KeyValuePair',
          'value',
          ['MatchesType', 'x', ['TypeFrom', { str: 'integer' }]],
        ],
      ],
    ]);
    // A binding NAMED `type` keeps its type test: the conformance form needs
    // a non-empty target between `type` and `is`.
    expect(validEpsil('type is integer')).toStrictEqual([
      'MatchesType',
      'type',
      ['TypeFrom', { str: 'integer' }],
    ]);
  });

  test('an EXPRESSION headed by a binding named `type` is not hijacked', () => {
    // `type` is only a CONTEXTUAL keyword, so a same-line top-level `is` is
    // not enough on its own: the span between `type` and `is` must actually
    // denote a type.
    expect(diagnosticsOf('let type = 5\ntype + 1 is integer')).toStrictEqual(
      []
    );
    expect(validEpsil('let type = 5\ntype + 1 is integer')).toStrictEqual([
      'Program',
      ['Declare', 'type', ['Dictionary', ['KeyValuePair', 'value', 5]]],
      ['MatchesType', ['Add', 'type', 1], ['TypeFrom', { str: 'integer' }]],
    ]);

    expect(diagnosticsOf('let type = 5\ntype.x is integer')).toStrictEqual([]);
    expect(validEpsil('let type = 5\ntype.x is integer')).toStrictEqual([
      'Program',
      ['Declare', 'type', ['Dictionary', ['KeyValuePair', 'value', 5]]],
      [
        'MatchesType',
        ['Field', 'type', { str: 'x' }],
        ['TypeFrom', { str: 'integer' }],
      ],
    ]);
  });

  test('a target that DOES denote a type still claims the statement', () => {
    // The counterpart of the test above: an application target parses as a
    // type, so this is a conformance. (Whether `Comparable` is a declared
    // protocol is the engine's verdict at execution — the PARSE shape is what
    // is asserted here.)
    expect(validEpsil('type list<integer> is Comparable')).toStrictEqual([
      'DeclareConformance',
      { str: 'list<integer>' },
      ['List', 'Comparable'],
    ]);
    // An UNDECLARED name is still a type SYNTACTICALLY, so it is claimed too;
    // "no such type" is reported at execution, not by re-reading the
    // statement as an expression.
    expect(validEpsil('type FooBar is Comparable')).toStrictEqual([
      'DeclareConformance',
      { str: 'FooBar' },
      ['List', 'Comparable'],
    ]);
  });

  test('a `function` member may not spell the property-handler mangling', () => {
    // `__get__x` / `__set__x` are the keys `get`/`set` members ride under, so
    // a function of that name would be indistinguishable from a property
    // handler (and would print back as one).
    expect(
      diagnosticsOf(
        'type string is Comparable {\n  function __get__x(self: Self) -> string { "a" }\n}'
      )
    ).toStrictEqual([['reserved-word', '__get__x']]);
  });

  test('an ordinary `type` declaration is unaffected', () => {
    expect(
      validEpsil('type point = tuple<x: integer, y: integer>')
    ).toStrictEqual([
      'DeclareType',
      'point',
      { str: 'tuple<x: integer, y: integer>' },
    ]);
  });

  test('TOP-LEVEL ONLY: a conformance inside a block is a hard error', () => {
    expect(
      diagnosticsOf('function g(x) { type string is Hashable }')
    ).toStrictEqual([['type-declaration-not-top-level', 'string']]);
  });

  test('a line break before the first scanned token is a boundary too', () => {
    // `type` ends one line and `string is …` starts the next: these are TWO
    // statements (a bare reference to a binding named `type`, then an
    // expression-position `is` type test) — not one conformance declaration
    // spanning the break. Only the FIRST token after `type` was exempted from
    // the linebreak boundary check (`i > from`), so `type` immediately
    // followed by a linebreak was hijacked; every later token was already
    // correctly checked.
    expect(validEpsil('let type = 5\ntype\nstring is integer')).toStrictEqual([
      'Program',
      ['Declare', 'type', ['Dictionary', ['KeyValuePair', 'value', 5]]],
      'type',
      ['MatchesType', 'string', ['TypeFrom', { str: 'integer' }]],
    ]);
  });

  test('a malformed conformance tail does not leave the type name known', () => {
    // The type body parses (`Foo` is declared), but the tail after `is` is
    // not a protocol name, so `parseConformanceTail` fails and the combined
    // statement is discarded. The parser's own `unseed()` invariant must
    // still fire here, exactly as on every other failure path in
    // `parseTypeStatement` — otherwise `Foo` stays in `knownTypeNames` and a
    // later annotation accepts a type that was never actually declared.
    expect(
      diagnosticsOf('type Foo = tuple<integer> is 1\nlet x: Foo = 1')
    ).toStrictEqual([
      ['protocol-name-expected'],
      ['type-annotation-error', 'Unknown type `Foo`'],
    ]);
  });

  test('the protocol names sit on the SAME LINE as the `is`', () => {
    // Without the linebreak guard the tail read the next statement's head as
    // a protocol name — `let` is contextual, not reserved, so nothing else
    // stopped it. Recovery consumes nothing at a line start, so the following
    // statement still parses.
    const [ast, diagnostics] = parseEpsil(
      'type Foo = tuple<integer> is\nlet x = 1'
    );
    expect(diagnostics.map((d) => d.message)).toStrictEqual([
      ['protocol-name-expected'],
    ]);
    expect(JSON.parse(JSON.stringify(operand(ast, 1)))).toMatchObject({
      fn: ['Declare', { sym: 'x' }, {}],
    });
  });

  test('a CONTEXTUAL statement head is never a protocol name', () => {
    // Same-line: `let`/`type`/`alias` are ordinary identifiers everywhere
    // else, but the only way one lands in a conformance tail is a missing
    // name.
    for (const word of ['let', 'type', 'alias'])
      expect(
        diagnosticsOf(`type Foo = tuple<integer> is ${word}`)
      ).toStrictEqual([['protocol-name-expected']]);
  });

  test('an ACTIVE reserved word still reports as a reserved word', () => {
    expect(
      diagnosticsOf('type Foo = tuple<integer> is function')
    ).toStrictEqual([['reserved-word', 'function']]);
  });
});

describe('EPSIL PROTOCOL SERIALIZATION round-trips', () => {
  test.each([
    [
      'protocol Comparable {\n  function compare(self: Self, other: Self) -> string\n}',
    ],
    ['protocol Named {\n  readonly hash: string\n  readwrite name: string\n}'],
    ['protocol Copyable {}'],
    ['type string is Hashable'],
    ['type string is Hashable & Comparable'],
    ['type list<integer> is Hashable'],
    // A protocol name that is a HARD-reserved word has no plain spelling: it
    // must round-trip through its verbatim form, on both sides.
    ['protocol `if` {}'],
    ['protocol `if` {\n  readonly hash: string\n}'],
    ['type string is `if`'],
    ['type string is `if` & Comparable'],
  ])('%s', (src) => {
    const [ast, diagnostics] = parseEpsil(src);
    expect(diagnostics).toEqual([]);
    expect(serializeEpsil(ast!)).toBe(src);
  });

  test('the combined form serializes as the two statements it lowers to', () => {
    const [ast] = parseEpsil(
      'type Point = tuple<number, number> is Comparable'
    );
    expect(serializeEpsil(ast!)).toBe(
      'type Point = tuple<number, number>\ntype Point is Comparable'
    );
  });

  test('an implementation block round-trips', () => {
    const src =
      'type string is Comparable {\n  function compare(self: Self, other: Self) -> string {"="}\n}';
    const [ast, diagnostics] = parseEpsil(src);
    expect(diagnostics).toEqual([]);
    expect(serializeEpsil(ast!)).toBe(src);
  });
});

describe('EPSIL PROTOCOL EXECUTION', () => {
  test('a declaration registers, and a re-run in the same scope is an error (P5)', () => {
    const ce = new ComputeEngine();
    expect(runCodes(ce, COMPARABLE)).toEqual([]);
    expect(Object.keys(ce._protocolRegistry.Comparable.members)).toEqual([
      'compare',
    ]);
    // A protocol is declared once per scope: re-executing the statement in
    // the same scope is `protocol-redefinition`, and the record is unchanged.
    expect(
      executeEpsil(
        ce,
        'protocol Comparable {\n  function compare(self: Self, other: Self) -> integer\n  readonly key: string\n}'
      ).value.toString()
    ).toContain('protocol-redefinition');
    expect(Object.keys(ce._protocolRegistry.Comparable.members)).toEqual([
      'compare',
    ]);
  });

  // CE-1627: a direct statement of a program is at the top level also when
  // the host runs the program in a scope that it pushed (a notebook cell).
  test('a protocol and a conformance in a pushed scope are at the top level', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    const codes = runCodes(
      ce,
      `${COMPARABLE}\ntype string is Comparable {\n  function compare(self: Self, other: Self) -> string { "=" }\n}\n"a".compare("b")`
    );
    ce.popScope();
    expect(codes).toEqual([]);
    expect(
      protocolEdges(ce._protocolRegistry.Comparable).map((c) => c.targetKey)
    ).toEqual(['string']);
  });

  test('conformance to a built-in type registers', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, 'type string is Comparable');
    expect(
      protocolEdges(ce._protocolRegistry.Comparable).map((c) => c.targetKey)
    ).toEqual(['string']);
  });

  test('the `&` form registers one edge per protocol', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `${COMPARABLE}\nprotocol Hashable {}`);
    executeEpsil(ce, 'type string is Comparable & Hashable');
    expect(
      protocolEdges(ce._protocolRegistry.Comparable).map((c) => c.targetKey)
    ).toEqual(['string']);
    expect(
      protocolEdges(ce._protocolRegistry.Hashable).map((c) => c.targetKey)
    ).toEqual(['string']);
  });

  test('the combined declare-and-conform statement works end to end', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    const r = executeEpsil(
      ce,
      'type Point = tuple<number, number> is Comparable'
    );
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(ce.type('Point').toString()).toBe('Point');
    expect(
      protocolEdges(ce._protocolRegistry.Comparable).map((c) => c.targetKey)
    ).toEqual(['Point']);
  });

  test('an implementation block is stored RAW under its member keys', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(
      ce,
      'type string is Comparable {\n  function compare(self: Self, other: Self) -> string { "=" }\n}'
    );
    const [edge] = protocolEdges(ce._protocolRegistry.Comparable);
    expect(Object.keys(edge.impl!)).toEqual(['compare']);
    expect(edge.pending).toBe(false);
  });

  test('an `&` conformance may not carry an implementation block', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, `${COMPARABLE}\nprotocol Hashable {}`);
    const r = executeEpsil(
      ce,
      'type string is Comparable & Hashable {\n  function compare(self: Self, other: Self) -> string { "=" }\n}'
    );
    expect(r.value.toString()).toContain('protocol-implementation-split');
  });

  test('an unknown protocol and an unknown target are error values', () => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, 'type string is Nope').value.toString()).toContain(
      'protocol-unknown'
    );
    executeEpsil(ce, COMPARABLE);
    expect(
      executeEpsil(ce, 'type FooBar is Comparable').value.toString()
    ).toContain('protocol-target-unknown');
  });

  test('a `type alias` target is rejected with the steering message', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, 'type alias Pair = tuple<number, number>');
    const r = executeEpsil(ce, 'type Pair is Comparable');
    expect(r.value.toString()).toContain('protocol-conformance-target-invalid');
    expect(r.value.toString()).toContain('Structural types');
  });

  test('a union target is rejected', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    expect(
      executeEpsil(ce, 'type integer | string is Comparable').value.toString()
    ).toContain('protocol-conformance-target-invalid');
  });

  test('OVERLAP: comparable targets are fine, incomparable overlapping ones are not', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    // `number` then `integer` — comparable, so the refinement is allowed.
    expect(runCodes(ce, 'type number is Comparable')).toEqual([
      'protocol-implementation-pending',
    ]);
    expect(
      executeEpsil(ce, 'type integer is Comparable').value.toString()
    ).toBe('"Nothing"');
    // Disjoint targets never overlap.
    expect(executeEpsil(ce, 'type string is Comparable').value.toString()).toBe(
      '"Nothing"'
    );
  });

  test('OVERLAP: bounded refinements collide', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, 'type integer<1..10> is Comparable');
    const r = executeEpsil(ce, 'type integer<5..20> is Comparable');
    expect(r.value.toString()).toContain('protocol-conformance-overlap');
    expect(r.value.toString()).toContain('integer<5..10>');
    // Nothing was registered by the rejected statement.
    expect(
      protocolEdges(ce._protocolRegistry.Comparable).map((c) => c.targetKey)
    ).toEqual(['integer<1..10>']);
  });

  test('a duplicate conformance is a NO-OP', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, 'type string is Comparable');
    expect(executeEpsil(ce, 'type string is Comparable').value.toString()).toBe(
      '"Nothing"'
    );
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toHaveLength(1);
  });

  test('PENDING: the warning repeats every batch, and clears once fulfilled', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    expect(runCodes(ce, 'type string is Comparable')).toEqual([
      'protocol-implementation-pending',
    ]);
    // …every batch, until fulfilled (P3) — including a batch that has nothing
    // to do with protocols.
    expect(runCodes(ce, '1 + 1')).toEqual(['protocol-implementation-pending']);
    expect(
      runCodes(
        ce,
        'type string is Comparable {\n  function compare(self: Self, other: Self) -> string { "=" }\n}'
      )
    ).toEqual([]);
    expect(runCodes(ce, '1 + 1')).toEqual([]);
  });

  test('a SEMANTIC protocol is complete at declaration: never pending', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'protocol Copyable {}');
    expect(runCodes(ce, 'type string is Copyable')).toEqual([]);
    expect(protocolEdges(ce._protocolRegistry.Copyable)[0].pending).toBe(false);
  });

  test('PENDING: the warning is anchored to the declaring statement', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    const source = '1 + 1\ntype string is Comparable\n2 + 2';
    const [d] = executeEpsil(ce, source).diagnostics;
    expect(source.slice(...d.range!)).toBe('type string is Comparable');
  });

  test('PENDING: one statement, several protocols, each anchored', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, 'protocol Hashable {\n  readonly hash: number\n}');
    const source = 'type string is Comparable & Hashable';
    for (const d of executeEpsil(ce, source).diagnostics)
      expect(source.slice(...d.range!)).toBe(source);
  });

  test('PENDING: a target type SPELLING with spaces still anchors', () => {
    // The (target, protocol) map key joins a type SPELLING to a protocol
    // name, and a spelling is not an identifier — it can hold spaces and
    // punctuation. A separator that could occur in either half would make the
    // lookup miss and drop the warning back to the whole program.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'protocol Sized {\n  readonly area: number;\n}');
    const source = '1 + 1\ntype list<integer | string> is Sized\n2 + 2';
    const [d] = executeEpsil(ce, source).diagnostics;
    expect(d.message).toEqual([
      'protocol-implementation-pending',
      'list<integer | string>',
      'Sized',
    ]);
    expect(source.slice(...d.range!)).toBe(
      'type list<integer | string> is Sized'
    );
  });

  test('PENDING: a CONDITIONAL conformance anchors to its statement', () => {
    // The registry keys a conditional edge on the target JOINED to its
    // `where` clause (`"list<T> where T is Comparable"`), while the statement
    // carries the two as separate operands — so the site map registers both
    // spellings rather than reproducing the registry's choice.
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    const decl = 'type list<T> is Comparable where T is Comparable';
    const source = `1 + 1\n${decl}\n2 + 2`;
    const [d] = executeEpsil(ce, source).diagnostics;
    expect(d.message).toEqual([
      'protocol-implementation-pending',
      'list<T> where T is Comparable',
      'Comparable',
    ]);
    expect(source.slice(...d.range!)).toBe(decl);
  });

  test('PENDING: a conditional conformance anchors whatever the clause SPELLING', () => {
    // The registry composes a conditional edge's key from PARSED type
    // parameters with its own canonical spacing, so `where T:number is …`
    // reaches it as `where T: number is …`. Matching on the `<target> where `
    // prefix rather than on a rebuilt key keeps the two in step.
    for (const decl of [
      'type list<T> is Comparable where T:number is Comparable',
      'type list<T> is Comparable where T is Comparable',
      'type dictionary<T> is Comparable where T is Comparable & Hashable',
    ]) {
      const ce = new ComputeEngine();
      executeEpsil(ce, COMPARABLE);
      executeEpsil(ce, 'protocol Hashable {\n  readonly hash: number\n}');
      const source = `1 + 1\n${decl}\n2 + 2`;
      const [d] = executeEpsil(ce, source).diagnostics;
      expect(source.slice(...d.range!)).toBe(decl);
    }
  });

  test('PENDING: an ambiguous pair of clauses falls back rather than guessing', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, 'protocol Hashable {\n  readonly hash: number\n}');
    // Same target, same protocol, two different clauses: nothing distinguishes
    // which statement an edge came from, so both take the whole-program range
    // instead of one of them being credited with the other's declaration.
    const source = [
      'type list<T> is Comparable where T is Comparable',
      'type list<T> is Comparable where T is Hashable',
    ].join('\n');
    for (const d of executeEpsil(ce, source).diagnostics)
      expect(d.range).toEqual([0, source.length]);
  });

  test('PENDING: an edge from an EARLIER batch falls back to the whole program', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    executeEpsil(ce, 'type string is Comparable');
    // The declaration is not in this source, so there is no statement to
    // point at; the warning covers the cell it is reported in.
    const source = '1 + 1';
    const [d] = executeEpsil(ce, source).diagnostics;
    expect(d.range).toEqual([0, source.length]);
  });
});

describe('a protocol FUNCTION member read as a field', () => {
  // The mirror of the property-called-as-a-function case below. `b.span` used
  // to report `unknown-field span (w, h)` — true of the LAYOUT and useless to
  // the author, since the name they wrote does exist, on a protocol the value
  // conforms to.
  const SIZED_IMPL = [
    'protocol Sized {',
    '  function span(self: Self) -> number;',
    '  readonly area: number;',
    '}',
    'type Box = object { w: number, h: number }',
    'type Box is Sized {',
    '  function span(self: Self) { self.w }',
    '  get area(self: Self) { self.w * self.h }',
    '}',
    'const b = Box(w: 2, h: 3);',
  ].join('\n');

  /** The final value of `source`, run after `setup`. */
  const value = (setup: string, source: string) => {
    const ce = new ComputeEngine();
    executeEpsil(ce, setup);
    return executeEpsil(ce, source).value.toString();
  };

  test('names the protocol and the call spelling', () => {
    expect(value(SIZED_IMPL, 'b.span')).toContain(
      'ErrorCode("protocol-function-not-a-field", "span", "Sized", "read")'
    );
    // WITH parentheses the dot is a member call, `span(b)`: the parentheses
    // are what tell the two apart (`docs/plans/2026-09-04-protocol-member-dot-call.md`).
    expect(value(SIZED_IMPL, 'b.span()')).toBe('2');
    // A parenthesized read applied to arguments is still the read.
    expect(value(SIZED_IMPL, '(b.span)()')).toContain(
      'protocol-function-not-a-field'
    );
  });

  test('the spelling it recommends is the working one, and properties are unaffected', () => {
    expect(value(SIZED_IMPL, 'span(b)')).toBe('2');
    expect(value(SIZED_IMPL, 'b.area')).toBe('6');
    expect(value(SIZED_IMPL, 'b.w')).toBe('2');
  });

  test('a genuinely missing field still reports the layout', () => {
    expect(value(SIZED_IMPL, 'b.zz')).toContain(
      'ErrorCode("unknown-field", "zz", "w, h")'
    );
  });

  test('AMBIGUITY steers to a qualified name, not to a call that fails', () => {
    // With two owners a bare `span(b)` is `protocol-call-ambiguous` in its own
    // right, so recommending it would contradict the dispatcher.
    const setup = [
      'protocol Sized {',
      '  function span(self: Self) -> number;',
      '}',
      'protocol Ranged {',
      '  function span(self: Self) -> number;',
      '}',
      'type Box = object { w: number, h: number }',
      'type Box is Sized {',
      '  function span(self: Self) { self.w }',
      '}',
      'type Box is Ranged {',
      '  function span(self: Self) { self.h }',
      '}',
      'const b = Box(w: 2, h: 3);',
    ].join('\n');
    // Both owners travel in the payload; the message picks its advice from
    // how many there are.
    expect(value(setup, 'b.span')).toContain(
      'ErrorCode("protocol-function-not-a-field", "span", "Sized, Ranged"'
    );
    expect(value(setup, 'span(b)')).toContain('protocol-call-ambiguous');
  });

  test('a nominal TUPLE conformer reports it too', () => {
    // The object, record and named-tuple arms of the field handler run the
    // same rungs: a conformer is a conformer whatever shape its body has.
    const setup = [
      'protocol Sized {',
      '  function span(self: Self) -> number;',
      '}',
      'type Pt = tuple<x: number, y: number>',
      'type Pt is Sized {',
      '  function span(self: Self) { self.x }',
      '}',
      'const p = Pt(1, 2);',
    ].join('\n');
    expect(value(setup, 'p.span')).toContain('protocol-function-not-a-field');
    expect(value(setup, 'span(p)')).toBe('1');
    expect(value(setup, 'p.x')).toBe('1');
    expect(value(setup, 'p.zz')).toContain('unknown-field');
  });

  test('ASSIGNING to one reports it, with advice that fits a write', () => {
    // The store path reported the same `unknown-field` the read path used to;
    // it follows the read path here, but a function member cannot be written
    // at all, so the message must not recommend calling it.
    expect(value(SIZED_IMPL, 'b.span = 5')).toContain(
      'ErrorCode("protocol-function-not-a-field", "span", "Sized", "assign")'
    );
  });

  test('declines when the type does NOT conform', () => {
    // Naming a protocol the receiver does not conform to would advertise
    // `span(b)`, a call that then fails to dispatch.
    const setup = [
      'protocol Sized {',
      '  function span(self: Self) -> number;',
      '}',
      'type Box = object { w: number, h: number }',
      'const b = Box(w: 2, h: 3);',
    ].join('\n');
    expect(value(setup, 'b.span')).toContain('unknown-field');
  });

  test('declines while the conformance is PENDING', () => {
    // Only a settled edge carries an implementation, so there is no call to
    // recommend yet; the layout message stands, beside the pending warning.
    const setup = [
      'protocol Sized {',
      '  function span(self: Self) -> number;',
      '}',
      'type Box = object { w: number, h: number }',
      'type Box is Sized;',
      'const b = Box(w: 2, h: 3);',
    ].join('\n');
    expect(value(setup, 'b.span')).toContain('unknown-field');
  });
});

describe('a protocol PROPERTY called as a function', () => {
  // A `function` member is invoked in call position (`span(b)`); a
  // `readonly`/`readwrite` property is read with a dot (`b.area`). The call
  // form of a property resolves to no operator, so it used to stay a silently
  // inert application.
  const SIZED = [
    'protocol Sized {',
    '  function span(self: Self) -> number;',
    '  readonly area: number;',
    '}',
    'type Box = object { w: number, h: number }',
    'type Box is Sized {',
    '  function span(self: Self) { self.w }',
    '  get area(self: Self) { self.w * self.h }',
    '}',
    'const b = Box(w: 2, h: 3);',
  ].join('\n');

  test('is reported, and anchored to the CALL, not the statement', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, SIZED);
    const source = 'print(b, area(b))';
    const [d] = executeEpsil(ce, source).diagnostics;
    expect(d.message).toEqual([
      'protocol-property-not-callable',
      'area',
      'Sized',
    ]);
    expect(d.severity).toBe('warning');
    // Anchored to `area(b)` — and reached at all only because the scan reads
    // the raw statement: `print` evaluates to `Nothing`, so the inert
    // application never appears in the result the other scan walks.
    expect(source.slice(...d.range!)).toBe('area(b)');
  });

  test('a FUNCTION member in call position is correct and stays silent', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, SIZED);
    expect(runCodes(ce, 'span(b)')).toEqual([]);
    expect(executeEpsil(ce, 'span(b)').value.toString()).toBe('2');
  });

  test('the dot spelling the warning recommends is the working one', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, SIZED);
    expect(runCodes(ce, 'b.area')).toEqual([]);
    expect(executeEpsil(ce, 'b.area').value.toString()).toBe('6');
  });

  test('a real function of the same name is not reported', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, SIZED);
    executeEpsil(ce, 'function area(x: number) { x + 1 }');
    expect(runCodes(ce, 'area(4)')).toEqual([]);
  });

  test('a LOCAL function binding of the same name is not reported', () => {
    // A protocol member name is not reserved. `let area = …` installs a VALUE
    // definition holding a lambda — invisible to `operatorInfo` — and
    // `area(3)` is a correct call that evaluates to 4.
    const ce = new ComputeEngine();
    executeEpsil(ce, SIZED);
    executeEpsil(ce, 'let area = x => x + 1');
    expect(runCodes(ce, 'area(3)')).toEqual([]);
    expect(executeEpsil(ce, 'area(3)').value.toString()).toBe('4');
  });

  test('a PARAMETER of the same name is not reported', () => {
    // A parameter is bound only inside its own body, so it exists in no
    // definition table while the scan runs; the scan carries the enclosing
    // binders' names down instead.
    const ce = new ComputeEngine();
    executeEpsil(ce, SIZED);
    expect(runCodes(ce, 'function g(area) { area(1) }\ng(x => x)')).toEqual([]);
  });

  test('the scan runs before the statement is boxed', () => {
    // Boxing an application INFERS a function signature for an undeclared
    // head, so `area(b)` types `area` as `function` — the very evidence that
    // distinguishes a local function binding from a bare name. Scanning after
    // evaluation let every call defeat its own diagnostic.
    const ce = new ComputeEngine();
    executeEpsil(ce, SIZED);
    expect(runCodes(ce, 'area(b)')).toEqual(['protocol-property-not-callable']);
  });

  test('reported once per name, and it does not consume the did-you-mean path', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, SIZED);
    expect(runCodes(ce, 'print(area(b), area(b))')).toEqual([
      'protocol-property-not-callable',
    ]);
    // A head this scan passes over still reaches `scanUnknownFunctions`:
    // assert the did-you-mean fired, not merely that this code did not — the
    // negative alone holds even if nothing looked at the head at all.
    expect(runCodes(ce, 'Lenght("ab")')).toEqual(['unknown-function']);
  });
});

//
// ── First-parameter `Self` inference ────────────────────────────────────────
//
// `function compare(self, other: Self)` is accepted, but the type grammar
// rejects a parameter list mixing named and unnamed parameters, so the sugar
// is a parser-side source rewrite (`: Self` injected on an unannotated first
// parameter), never a grammar change. The captured signature is the
// normalized one, which is what the registry stores and the serializer prints.
//

describe('EPSIL PROTOCOL `Self` INFERENCE', () => {
  /** The signature source captured for the sole member of a protocol. */
  const signatureOf = (src: string): unknown =>
    ((validEpsil(src) as any[])[2] as any[])[1][2][2];

  test('an unannotated first parameter is normalized to `self: Self`', () => {
    expect(
      signatureOf(
        'protocol Comparable {\n  function compare(self, other: Self) -> string\n}'
      )
    ).toStrictEqual({ str: '(self: Self, other: Self) -> string' });
  });

  test('the zero-annotation SINGLE parameter form', () => {
    expect(
      signatureOf('protocol Hashable {\n  function hash(self) -> string\n}')
    ).toStrictEqual({ str: '(self: Self) -> string' });
  });

  test('an EXPLICIT `Self` is unchanged', () => {
    expect(
      signatureOf(
        'protocol Comparable {\n  function compare(self: Self, other: Self) -> string\n}'
      )
    ).toStrictEqual({ str: '(self: Self, other: Self) -> string' });
  });

  test('an explicit NON-`Self` first parameter is left alone for the engine', () => {
    // The sugar must not rewrite it: `protocol-self-required` is the engine's
    // verdict on the signature the author actually wrote.
    expect(
      signatureOf(
        'protocol Bad {\n  function compare(self: list, other: Self) -> string\n}'
      )
    ).toStrictEqual({ str: '(self: list, other: Self) -> string' });
    const ce = new ComputeEngine();
    expect(
      executeEpsil(
        ce,
        'protocol Bad {\n  function compare(self: list, other: Self) -> string\n}'
      ).value.toString()
    ).toContain('protocol-self-required');
  });

  test('only the FIRST parameter is inferred', () => {
    // `(self: Self, other)` mixes named and unnamed parameters, which the type
    // grammar rejects — reported on the source as written.
    expect(
      diagnosticsOf('protocol P {\n  function f(self, other) -> string\n}')[0]
    ).toStrictEqual(['type-annotation-error', 'Unknown type `self`']);
  });

  test('a member with NO parameters is left to `protocol-self-required`', () => {
    const ce = new ComputeEngine();
    expect(
      executeEpsil(
        ce,
        'protocol P {\n  function f() -> string\n}'
      ).value.toString()
    ).toContain('protocol-self-required');
  });

  test('the sugar reaches the ENGINE: the member registers with `Self`', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'protocol Comparable {\n  function compare(self, other: Self) -> string\n}'
    );
    expect(ce._protocolRegistry.Comparable.members).toEqual({
      compare: {
        kind: 'function',
        signature: '(self: Self, other: Self) -> string',
      },
    });
  });

  test('ROUND TRIP: the sugar NORMALIZES — the explicit form is what prints', () => {
    // The serializer emits what is STORED, and what is stored is normalized;
    // re-parsing the normalized form is then a fixed point.
    const [ast, diagnostics] = parseEpsil(
      'protocol Comparable {\n  function compare(self, other: Self) -> string\n}'
    );
    expect(diagnostics).toEqual([]);
    const normalized =
      'protocol Comparable {\n  function compare(self: Self, other: Self) -> string\n}';
    expect(serializeEpsil(ast!)).toBe(normalized);
    const [again] = parseEpsil(normalized);
    expect(serializeEpsil(again!)).toBe(normalized);
  });
});

//
// ── Implementation blocks ───────────────────────────────────────────────────
//

describe('EPSIL PROTOCOL IMPLEMENTATIONS', () => {
  /** An engine with `Comparable.compare(self: Self, other: Self) -> string`. */
  const withComparable = (): ComputeEngine => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    return ce;
  };
  const impl = (body: string): string =>
    `type string is Comparable {\n  ${body}\n}`;

  test('a matching implementation registers and clears `pending`', () => {
    const ce = withComparable();
    expect(
      runCodes(
        ce,
        impl('function compare(self: Self, other: Self) -> string { "=" }')
      )
    ).toEqual([]);
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
      false
    );
  });

  test('`Self` and the target’s own name are SYNONYMS in an implementation', () => {
    const ce = withComparable();
    expect(
      executeEpsil(
        ce,
        impl('function compare(self: string, other: Self) -> string { "=" }')
      ).value.toString()
    ).toBe('"Nothing"');
  });

  test('an unknown member steers with a did-you-mean', () => {
    const ce = withComparable();
    const r = executeEpsil(
      ce,
      impl('function cmpare(self: Self, other: Self) -> string { "=" }')
    );
    expect(r.value.toString()).toContain('protocol-member-unknown');
    expect(r.value.toString()).toContain('Did you mean `compare`?');
    expect(protocolEdges(ce._protocolRegistry.Comparable)).toEqual([]);
  });

  test('a NARROWED parameter is `protocol-signature-mismatch` (Appendix A)', () => {
    const ce = withComparable();
    const r = executeEpsil(
      ce,
      impl('function compare(self: string, other: number) -> string { "=" }')
    );
    expect(r.value.toString()).toContain('protocol-signature-mismatch');
    expect(r.value.toString()).toContain('at `Self = string`');
    expect(r.value.toString()).toContain('argument 2 is `number`');
  });

  test('a WIDENED parameter and a NARROWED result are accepted', () => {
    const ce = withComparable();
    expect(
      executeEpsil(
        ce,
        impl(
          'function compare(self: Self, other: any) -> "<" | "=" | ">" { "=" }'
        )
      ).value.toString()
    ).toBe('"Nothing"');
  });

  test('an EFFECTFUL implementation of a BARE requirement is accepted', () => {
    // `COMPARABLE`'s requirement spells no effect specifier, and a bare
    // requirement is no ceiling: a protocol function is a dispatcher over an
    // open set of conforming bodies, so its effect set is DERIVED from them.
    // `docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B, "Changing a field is an
    // effect", rejects the alternative by name ("bare-means-pure ceilings on
    // requirements").
    const ce = withComparable();
    expect(
      runCodes(
        ce,
        impl(
          'function compare(self: Self, other: Self) console -> string { "=" }'
        )
      )
    ).toEqual([]);
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
      false
    );
  });

  test('an explicit `pure` ceiling in the requirement rejects it', () => {
    // The Epsil protocol surface CAN spell an effect specifier on a
    // requirement, and a spelled one IS a ceiling.
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'protocol Comparable {\n  function compare(self: Self, other: Self) pure -> string\n}'
    );
    const r = executeEpsil(
      ce,
      impl(
        'function compare(self: Self, other: Self) console -> string { "=" }'
      )
    );
    const message = r.value.toString();
    expect(message).toContain('protocol-signature-mismatch');
    expect(message).toContain('it declares the effects `console`');
    expect(message).toContain('exceeded by `console`');
    expect(message).toContain(
      "the requirement's ceiling on `Comparable.compare`"
    );
    expect(message).toContain('widen the ceiling');
  });

  test('a ceiling rejects a BODY that exceeds it, with no declared marker', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'protocol Comparable {\n  function compare(self: Self, other: Self) pure -> string\n}'
    );
    const r = executeEpsil(
      ce,
      impl(
        'function compare(self: Self, other: Self) -> string { Random(); "=" }'
      )
    );
    const message = r.value.toString();
    expect(message).toContain('protocol-signature-mismatch');
    expect(message).toContain(
      'the body of `compare` infers the effects `random`'
    );
    expect(message).toContain('exceeded by `random`');
  });

  test('an EMPTY block on a protocol WITH requirements is a hole', () => {
    const ce = withComparable();
    const r = executeEpsil(ce, 'type string is Comparable {}');
    expect(r.value.toString()).toContain('protocol-implementation-missing');
    expect(r.value.toString()).toContain('compare');
  });

  test('an empty block on a SEMANTIC protocol is accepted', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'protocol Copyable {}');
    expect(runCodes(ce, 'type string is Copyable {}')).toEqual([]);
  });

  test('the `Self`-inference sugar works in the protocol, not the block', () => {
    // The protocol member is sugared; the implementation's own parameters are
    // ordinary function-literal parameters, so an unannotated one is `any`
    // (documented v1 behavior) and passes contravariance.
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'protocol Comparable {\n  function compare(self, other: Self) -> string\n}'
    );
    expect(
      runCodes(ce, impl('function compare(self, other) -> string { "=" }'))
    ).toEqual([]);
  });

  test('ATOMIC REPLACE: an invalid re-declaration keeps the previous impl', () => {
    const ce = withComparable();
    executeEpsil(
      ce,
      impl('function compare(self: Self, other: Self) -> string { "=" }')
    );
    const stored = protocolEdges(ce._protocolRegistry.Comparable)[0].impl;

    const r = executeEpsil(
      ce,
      impl('function compare(self: Self, other: number) -> string { "=" }')
    );
    expect(r.value.toString()).toContain('protocol-signature-mismatch');
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].impl).toBe(stored);
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
      false
    );

    // A VALID re-run replaces (P5).
    expect(
      runCodes(
        ce,
        impl('function compare(self: Self, other: any) -> string { "=" }')
      )
    ).toEqual([]);
    expect(protocolEdges(ce._protocolRegistry.Comparable)[0].impl).not.toBe(
      stored
    );
  });

  //
  // ── Same batch = duplicate; later batch = replacement ─────────────────────
  //
  // A second implementation block for one (type, protocol) pair WITHIN one
  // `executeEpsil` run is `protocol-implementation-duplicate`; the same
  // statement re-run in a later batch replaces it. The batch spans the static
  // pre-pass and the evaluation loop, and one statement
  // registers its block up to three times per batch — none of which may read
  // as a duplicate of itself.
  //
  describe('P47: a second block in one batch is a duplicate', () => {
    const BLOCK = (result: string): string =>
      impl(`function compare(self: Self, other: Self) -> string { ${result} }`);

    test('ONE block in a batch runs clean (the pre-pass does not shadow itself)', () => {
      // The pre-pass installs the block (stamped with THIS batch), rolls back,
      // and the evaluation loop installs it again: the loop's install must not
      // read the pre-pass's own stamp as a duplicate. Both edge states are
      // exercised — one the batch CREATES, one a previous batch left behind.
      const ce = withComparable();
      const r = executeEpsil(ce, BLOCK('"="'));
      expect(r.diagnostics).toEqual([]);
      expect(r.value.toString()).toBe('"Nothing"');
      expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
        false
      );

      const onExistingEdge = new ComputeEngine();
      executeEpsil(onExistingEdge, COMPARABLE);
      executeEpsil(onExistingEdge, 'type string is Comparable');
      const again = executeEpsil(onExistingEdge, BLOCK('"="'));
      expect(again.diagnostics).toEqual([]);
      expect(again.value.toString()).toBe('"Nothing"');
    });

    test('TWO blocks in one batch: the second is a duplicate, the first stands', () => {
      const ce = withComparable();
      const r = executeEpsil(ce, `${BLOCK('"="')}\n${BLOCK('"<"')}`);
      expect(r.value.toString()).toContain('protocol-implementation-duplicate');
      expect(r.value.toString()).toContain(
        'already has an implementation of the `Comparable` protocol in this batch'
      );
      // The pre-pass sees the collision first (conformances register from the
      // canonical handler), so it is a STATIC diagnostic too.
      expect(
        r.diagnostics.map((d) => (Array.isArray(d.message) ? d.message : []))
      ).toContainEqual(
        expect.arrayContaining(['protocol-implementation-duplicate'])
      );
      // The FIRST implementation is installed and functional.
      expect(protocolEdges(ce._protocolRegistry.Comparable)[0].pending).toBe(
        false
      );
      expect(executeEpsil(ce, 'compare("a", "b")').value.toString()).toBe(
        '"="'
      );
    });

    test('TWO BATCHES: the same statement re-run REPLACES (P24 atomicity kept)', () => {
      const ce = withComparable();
      expect(runCodes(ce, BLOCK('"="'))).toEqual([]);
      const stored = protocolEdges(ce._protocolRegistry.Comparable)[0].impl;
      expect(runCodes(ce, BLOCK('"<"'))).toEqual([]);
      expect(protocolEdges(ce._protocolRegistry.Comparable)[0].impl).not.toBe(
        stored
      );
      expect(executeEpsil(ce, 'compare("a", "b")').value.toString()).toBe(
        '"<"'
      );
    });

    test('a bare re-declaration between the two blocks does not reset the stamp', () => {
      const ce = withComparable();
      const r = executeEpsil(
        ce,
        `${BLOCK('"="')}\ntype string is Comparable\n${BLOCK('"<"')}`
      );
      expect(r.value.toString()).toContain('protocol-implementation-duplicate');
    });

    test('the NEXT batch replaces normally after an in-batch duplicate', () => {
      const ce = withComparable();
      executeEpsil(ce, `${BLOCK('"="')}\n${BLOCK('"<"')}`);
      expect(runCodes(ce, BLOCK('">"'))).toEqual([]);
      expect(executeEpsil(ce, 'compare("a", "b")').value.toString()).toBe(
        '">"'
      );
    });
  });

  test('PROPERTY handlers: shapes, readonly `set`, and a missing `get`', () => {
    // `Named` has a `readwrite` property, so the B1 mutability gate
    // (`docs/TYPE_SYSTEM_ROADMAP.md` Appendix B, "Which types can conform")
    // admits only OBJECT types as conformers. `Holder`'s stored field is `v`,
    // deliberately not `hash` or `name`: a stored field of the property's own
    // name would satisfy the requirement by itself (Appendix B's field
    // backing), and these are tests of the hand-written accessors.
    const NAMED =
      'protocol Named {\n  readonly hash: string\n  readwrite name: string\n}\n' +
      'type Holder = object{v: string}';
    const block = (...members: string[]) =>
      `type Holder is Named {\n  ${members.join('\n  ')}\n}`;
    const GET_HASH = 'get hash(self: Self) -> string { "h" }';
    const GET_NAME = 'get name(self: Self) -> string { "n" }';
    const SET_NAME = 'set name(self: Self, v: string) -> Self { self }';

    const ce = new ComputeEngine();
    executeEpsil(ce, NAMED);
    expect(runCodes(ce, block(GET_HASH, GET_NAME, SET_NAME))).toEqual([]);

    const bad = new ComputeEngine();
    executeEpsil(bad, NAMED);
    expect(
      executeEpsil(
        bad,
        block('get hash(self: Self) -> integer { 1 }', GET_NAME, SET_NAME)
      ).value.toString()
    ).toContain('protocol-signature-mismatch');
    expect(
      executeEpsil(
        bad,
        block(
          GET_HASH,
          'set hash(self: Self, v: string) -> Self { self }',
          GET_NAME,
          SET_NAME
        )
      ).value.toString()
    ).toContain('protocol-property-readonly-set');
    const missing = executeEpsil(bad, block(GET_HASH, SET_NAME));
    expect(missing.value.toString()).toContain(
      'protocol-implementation-missing'
    );
    expect(missing.value.toString()).toContain('get name');
    expect(protocolEdges(bad._protocolRegistry.Named)).toEqual([]);
  });
});

describe('EPSIL PROTOCOL DISPATCH (phase 3)', () => {
  // The Epsil-surface half of `test/compute-engine/protocol-dispatch.test.ts`:
  // a whole program, executed, whose VALUE is the dispatched result.
  const PROGRAM = `protocol Comparable {
  function compare(self: Self, other: Self) -> string
}
type string is Comparable {
  function compare(self: Self, other: Self) -> string {
    if (self < other) { "<" } else { "=" }
  }
}`;

  test('a bare call dispatches to the implementation', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, PROGRAM);
    const r = executeEpsil(ce, 'compare("a", "b")');
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('"<"');
  });

  test('a QUALIFIED call dispatches inside the named protocol', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, PROGRAM);
    const r = executeEpsil(ce, 'Comparable.compare("z", "b")');
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('"="');
  });

  test('a whole program dispatches in one batch, warning-free (P20)', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, `${PROGRAM}\ncompare("a", "b")`);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('"<"');
  });

  test('a user `function` of the member name shadows the bare call', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `${PROGRAM}\nfunction compare(a, b) { "user" }\ncompare("a", "b")`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('"user"');
    expect(
      executeEpsil(ce, 'Comparable.compare("a", "b")').value.toString()
    ).toBe('"<"');
  });

  test('`Self` binds to the conformance target: argument 2 is checked against it', () => {
    // `string`'s own conformance is the target here, an exact match with
    // argument 1's type.
    const ce = new ComputeEngine();
    executeEpsil(ce, PROGRAM);
    const r = executeEpsil(ce, 'compare("a", 3)');
    expect(r.value.toString()).toContain('incompatible-type');
  });
});

// The functions of a program are canonicalized before its conformance
// statements, so the body of a function is typed when the conformances of
// the program are not registered yet.
describe('a function body that uses a conformance of its own program (CE-3890)', () => {
  const messages = (ce: ComputeEngine, source: string): string[] =>
    checkEpsil(ce, source).diagnostics.map((d) =>
      Array.isArray(d.message) ? d.message.join(' | ') : String(d.message)
    );

  /** The errors of the static check, then the value and the diagnostics of
   * the run, each on a new engine. */
  const checkAndRun = (source: string) => {
    const r = executeEpsil(new ComputeEngine(), source);
    return [
      messages(new ComputeEngine(), source),
      r.value.toString(),
      r.diagnostics.map((d) => d.message),
    ];
  };

  const PRIMAL = `protocol P { readonly primal: real }
function pair(p: tuple<integer, real>) -> real { p[2] }`;
  const NODE = `${PRIMAL}
type node = tuple<id: integer, val: real>
type node is P { get primal(self) -> real { self.val } }`;

  test('the program of the issue has no error and prints the declared type', () => {
    const source = `protocol P { readonly primal: real }
type node = tuple<id: integer, val: real>
type node is P { get primal(self) -> real { self.val } }
function rec(parents: list<tuple<integer, real>>) -> integer { length(parents) }
function f(x: node, y: node) { rec([(x.id, y.primal)]) }
print(f(node(1, 2), node(2, 3)))
let n = node(1, 2)
print(type((n.id, n.primal)))`;
    expect(messages(new ComputeEngine(), source)).toEqual([]);
    consoleLog.mockClear();
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.diagnostics).toEqual([]);
    expect(consoleLog.mock.calls.map((c) => c.join(' '))).toEqual([
      '1',
      'TypeFrom("tuple<integer, real>")',
    ]);
  });

  test('the result type of the function has the type of the property', () => {
    expect(
      checkAndRun(`${NODE}
function f(y: node) { (1, y.primal) }
let m = node(1, 2)
m = node(3, 4)
pair(f(m))`)
    ).toEqual([[], '4', []]);
  });

  test.each([
    [
      'a read that names the protocol',
      `${NODE}\nfunction f(y: node) { pair((1, y.(P.primal))) }\nf(node(1, 2))`,
      '2',
    ],
    [
      'a stored field that satisfies the property',
      `${PRIMAL}\ntype ob = object{primal: real} is P
function f(y: ob) { pair((1, y.(P.primal))) }\nf(ob(primal: 2))`,
      '2',
    ],
    [
      'a conformance of a supertype',
      `${PRIMAL}\ntype number is P { get primal(self) -> real { 7 } }
function f(y: integer) { pair((1, y.primal)) }\nf(2)`,
      '7',
    ],
    [
      'a conformance of a sum type',
      `${PRIMAL}\ntype shape = circle(r: real) | square(s: real)
type shape is P { get primal(self) -> real { 3 } }
function f(y: circle) { pair((1, y.primal)) }\nf(circle(2))`,
      '3',
    ],
    [
      'a protocol that extends the one of the property',
      `${PRIMAL}\nprotocol Q extends P { readonly other: real }
type node = tuple<id: integer, val: real>
type node is Q {
  get primal(self) -> real { self.val }
  get other(self) -> real { 1 }
}
function f(y: node) { pair((1, y.primal)) + pair((1, y.other)) }
f(node(1, 2))`,
      '3',
    ],
    [
      'a conditional conformance, whose clause needs another one of the program',
      `${NODE}\ntype box<T> = tuple<v: T>
type box<T> is P where T is P { get primal(self) -> real { self.v.primal } }
function f(y: box<node>) { pair((1, y.primal)) }\nf(box(node(1, 2)))`,
      '2',
    ],
  ])('%s', (_, source, value) => {
    expect(checkAndRun(source)).toEqual([[], value, []]);
  });

  test('a record type with the property has no `unknown-field` error', () => {
    expect(
      messages(
        new ComputeEngine(),
        `${PRIMAL}
type rc = record{v: real} is P { get primal(self) -> real { self.v } }
function f(y: rc) { pair((1, y.primal)) }`
      )
    ).toEqual([]);
  });

  test.each([
    [
      'the type of the receiver does not conform',
      'type other = tuple<z: real>\nfunction f(y: other) { pair((1, y.primal)) }',
      'got `tuple<integer, error>`',
    ],
    [
      'the type of the property does not fit',
      'function text(p: tuple<integer, string>) -> integer { 1 }\nfunction f(y: node) { text((1, y.primal)) }',
      'expected `tuple<integer, string>`, got `tuple<integer, real>`',
    ],
    [
      'two protocols of the program give the property',
      'protocol R { readonly primal: real }\ntype node is R { get primal(self) -> real { 1 } }\nfunction f(y: node) { pair((1, y.primal)) }',
      'got `tuple<integer, error>`',
    ],
  ])('an error is kept when %s', (_, source, expected) => {
    const found = messages(new ComputeEngine(), `${NODE}\n${source}`);
    expect(found).toHaveLength(1);
    expect(found[0]).toContain(expected);
  });

  test('a refused conformance leaves no type behind', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      `${PRIMAL}
type node = tuple<id: integer, val: real>
type node is P { get primal(self) -> string { "a" } }
function f(y: node) { y.primal }`
    );
    // The conformance is evaluated last: its error is the value of the program.
    expect(r.value.toString()).toContain('protocol-signature-mismatch');
    const found = messages(ce, 'function g(y: node) { pair((1, y.primal)) }');
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('got `tuple<integer, error>`');
  });

  test('a member that a type of an earlier program implements can be called', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `protocol Q { function area(self) -> real }
type real is Q { function area(self) -> real { 1 } }`
    );
    const source = `type sq = tuple<id: integer, val: real>
type sq is Q { function area(self) -> real { self.val } }
function f(y: sq) { area(y) + y.area() }
f(sq(1, 2))`;
    expect(messages(ce, source)).toEqual([]);
    const r = executeEpsil(ce, source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('4');
  });

  test('`Self` is the target of the conformance that the program declares', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `protocol Q { function gap(self, other: Self) -> real }
type string is Q { function gap(self, other: Self) -> real { 0 } }`
    );
    const source = `type number is Q { function gap(self, other: Self) -> real { other - self } }
function f(y: integer) { gap(y, 0.5) }
f(2)`;
    expect(messages(ce, source)).toEqual([]);
    const r = executeEpsil(ce, source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('-1.5');
  });

  test('a conformance of the program is chosen over a wider one of an earlier program', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `${PRIMAL}
protocol R { readonly primal: string }
type number is R { get primal(self) -> string { "r" } }`
    );
    const source = `type integer is P { get primal(self) -> real { 7 } }
function f(y: integer) { pair((1, y.primal)) }
f(2)`;
    expect(messages(ce, source)).toEqual([]);
    const r = executeEpsil(ce, source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('7');
  });

  test('a conformance of the program can make a property ambiguous', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `${PRIMAL}
protocol R { readonly primal: string }
type node = tuple<id: integer, val: real>
type node is R { get primal(self) -> string { "r" } }`
    );
    const found = messages(
      ce,
      `type node is P { get primal(self) -> real { 7 } }
function text(p: tuple<integer, string>) -> integer { 1 }
function f(y: node) { text((1, y.primal)) }`
    );
    expect(found).toHaveLength(1);
    expect(found[0]).toContain('got `tuple<integer, error>`');
  });

  test('conformances of an earlier program and of this one satisfy a clause together', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `${PRIMAL}
type wrap<T> = tuple<w: T>
type wrap<T> is P where T is P { get primal(self) -> real { self.w.primal } }`
    );
    const source = `type node = tuple<id: integer, val: real>
type node is P { get primal(self) -> real { self.val } }
type box<T> = tuple<v: T>
type box<T> is P where T is P { get primal(self) -> real { self.v.primal } }
function f(y: wrap<node>) { pair((1, y.primal)) }
function g(y: box<wrap<node>>) { pair((1, y.primal)) }
f(wrap(node(1, 2))) + g(box(wrap(node(1, 3))))`;
    expect(messages(ce, source)).toEqual([]);
    const r = executeEpsil(ce, source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('5');
  });

  test('a conformance declared again is one conformance, not two', () => {
    const ce = new ComputeEngine();
    const source = `type node is P { get primal(self) -> real { self.val } }
function f(y: node) { pair((1, y.primal)) }
f(node(1, 2))`;
    executeEpsil(ce, `${PRIMAL}\ntype node = tuple<id: integer, val: real>`);
    for (let i = 0; i < 2; i++) {
      const r = executeEpsil(ce, source);
      expect(r.diagnostics).toEqual([]);
      expect(r.value.toString()).toBe('2');
    }
  });

  test('a member named like a library function is not replaced by it', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      `protocol Q { function take(self, n: integer) -> real }
type real is Q { function take(self, n: integer) -> real { 1 } }`
    );
    const r = executeEpsil(
      ce,
      `type sq = tuple<id: integer, val: real>
type sq is Q { function take(self, n: integer) -> real { self.val } }
function f(y: sq) { take(y, 1) }
f(sq(1, 2))`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('2');
  });
});

describe('EPSIL CONDITIONAL CONFORMANCE (phase 5)', () => {
  //
  // `type list<T> is Comparable where T is Comparable { … }` — the head names
  // the target's variables and the trailing `where` clause binds them. The
  // clause rides the lowering as verbatim source text,
  // ahead of the implementation block and told apart from it by its head.
  //

  test('the clause rides as a STRING operand', () => {
    expect(
      validEpsil('type list<T> is Comparable where T is Comparable')
    ).toStrictEqual([
      'DeclareConformance',
      { str: 'list<T>' },
      ['List', 'Comparable'],
      { str: 'where T is Comparable' },
    ]);
  });

  test('an ELIDED bound is legal', () => {
    expect(validEpsil('type list<T> is Comparable where T')).toStrictEqual([
      'DeclareConformance',
      { str: 'list<T>' },
      ['List', 'Comparable'],
      { str: 'where T' },
    ]);
  });

  test('the clause`s names are in scope for the implementation block, whose quantified parameters are ERASED', () => {
    // The parameter annotations mention `T`, so they lower to bare symbols and
    // the FULL signature — clause included — rides as the body's ascription
    // (§3.1's erased lowering). Keeping `["Typed", "self", {str:"list<T>"}]`
    // would name a variable no clause declares once the literal is boxed.
    expect(
      validEpsil(
        'type list<T> is Comparable where T is Comparable {\n  function compare(self: list<T>, other: list<T>) -> string { "=" }\n}'
      )
    ).toStrictEqual([
      'DeclareConformance',
      { str: 'list<T>' },
      ['List', 'Comparable'],
      { str: 'where T is Comparable' },
      [
        'Dictionary',
        [
          'KeyValuePair',
          'compare',
          [
            'Function',
            [
              'Typed',
              ['Block', { str: '=' }],
              {
                str: '(self: list<T>, other: list<T>) -> string where T is Comparable',
              },
            ],
            'self',
            'other',
          ],
        ],
      ],
    ]);
  });

  test('a member that mentions NO clause variable keeps the ordinary ascription', () => {
    // Appending an unused clause would make the assembled signature fail the
    // type grammar's "quantified but never used" rule.
    const ast = validEpsil(
      'type list<T> is Comparable where T {\n  function compare(self, other) -> string { "=" }\n}'
    ) as any[];
    expect(ast[4][1][2]).toStrictEqual([
      'Function',
      ['Typed', ['Block', { str: '=' }], { str: 'string' }],
      'self',
      'other',
    ]);
  });

  test('a clause on the next line is NOT this statement`s clause', () => {
    // A conformance tail does not cross a line.
    expect(
      diagnosticsOf('type list<T> is Comparable\nwhere T', ['integer'])
    ).not.toEqual([]);
  });

  test('a bound in the HEAD is steered to the clause', () => {
    const [message] = diagnosticsOf('type list<T: number> is Comparable');
    expect(message[0]).toBe('type-annotation-error');
    expect(String(message[1])).toContain('where T: <bound>');
  });

  test('round-trips through the serializer', () => {
    const source =
      'type list<T> is Comparable where T is Comparable {\n  function compare(self: list<T>, other: list<T>) -> string {"="}\n}';
    const [ast] = parseEpsil(source, undefined, { typeNames: [] });
    expect(serializeEpsil(ast)).toBe(source);
  });

  test('a member over a user-declared generic type round-trips (CE-3722)', () => {
    // With a clause, and with none: the names of the head are in scope for
    // the members in both.
    for (const clause of [' where T is Sized', '']) {
      const source = `type box<T> is Sized${clause} {\n  function size(self: box<T>) -> integer {1}\n}`;
      const [ast, diagnostics] = parseEpsil(source, undefined, {
        typeNames: ['box'],
      });
      expect(diagnostics).toEqual([]);
      expect(serializeEpsil(ast)).toBe(source);
    }
  });

  test('a type name in a head with no clause is not a variable of the members (CE-3722)', () => {
    // `Foo` is imported: `box<Foo>` is a head with no variable, and the
    // member keeps the type `Foo`.
    const [ast, diagnostics] = parseEpsil(
      'from "m" import Foo\ntype box<Foo> is Sized {\n  function size(self: box<Foo>, x: Foo) -> integer {1}\n}',
      undefined,
      { typeNames: ['box'] }
    );
    expect(diagnostics).toEqual([]);
    expect(JSON.stringify(ast)).not.toContain('where Foo');
  });

  test('the whole Appendix A example runs and dispatches', () => {
    const ce = new ComputeEngine();
    const program = [
      COMPARABLE,
      'type string is Comparable {\n  function compare(self: Self, other: Self) -> string {\n    if (self < other) { "<" } else { ">" }\n  }\n}',
      'type list<T> is Comparable where T is Comparable {\n  function compare(self: list<T>, other: list<T>) -> string {\n    compare(self[1], other[1])\n  }\n}',
      'compare(["b","x"], ["a","c"])',
    ].join('\n');
    const r = executeEpsil(ce, program);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('">"');
  });

  describe('a local annotated with a clause variable or `Self` (CE-2391)', () => {
    // The body reads each clause variable as its solved value at the
    // receiver, and `Self` as the instantiated head.
    const SIZED = [
      'protocol Sized { function size(self: Self) -> string }',
      'type real is Sized { function size(self: real) -> string { "r" } }',
      'type string is Sized { function size(self: string) -> string { "s" } }',
    ].join('\n');
    const run = (body: string, call: string) => {
      const ce = new ComputeEngine();
      const r = executeEpsil(
        ce,
        `${SIZED}\ntype list<T> is Sized where T is Sized { function size(self) -> string { ${body} } }\n${call}`
      );
      expect(r.diagnostics).toEqual([]);
      return r.value.toString();
    };

    test.each([
      ['let a: T = self[1]; a.size()', '[1.5, 2.5].size()', '"r"'],
      ['let s: Self = self; s[1].size()', '[1.5, 2.5].size()', '"r"'],
      ['let a: list<T> = self; a[1].size()', '["x"].size()', '"s"'],
      // `T` is `integer | string`: the value keeps its grouping.
      ['let a: T | nothing = self[2]; a.size()', '[1, "b"].size()', '"s"'],
      ['function g(x: T) -> T { x }; g(self[1]).size()', '[1.5].size()', '"r"'],
      // A nested literal reads `T` and `Self` in its parameters too: its call
      // checks that each parameter annotation resolves (CE-2710).
      [
        'function g(x: T) -> string { x.size() }; g(self[1])',
        '["x"].size()',
        '"s"',
      ],
      ['let g = (x: T) => x.size(); g(self[1])', '[1.5].size()', '"r"'],
      [
        'function g(s: Self) -> string { s[1].size() }; g(self)',
        '["x"].size()',
        '"s"',
      ],
      [
        'function g(x: T, n: integer = 2) -> string { x.size() }; g(self[1])',
        '[1.5].size()',
        '"r"',
      ],
      // …and in its return type: its call checks that the return type
      // resolves (CE-2898).
      ['function g() -> T { self[1] }; g().size()', '[1.5].size()', '"r"'],
      [
        'function g(x) -> Self { [x] }; g(self[1])[1].size()',
        '["x"].size()',
        '"s"',
      ],
      // A type test reads `T` the same way.
      ['if (self[2] is T) { "yes" } else { "no" }', '[1, "b"].size()', '"yes"'],
      // …also in the initializer of a local that has no annotation.
      [
        'let ok = self[1] is T; if (ok) { "yes" } else { "no" }',
        '[1.5].size()',
        '"yes"',
      ],
      [
        'let b = if (true) { let a: T = self[1]; a } else { self[2] }; b.size()',
        '[1.5].size()',
        '"r"',
      ],
    ])('`%s` at `%s`', (body, call, expected) => {
      expect(run(body, call)).toBe(expected);
    });

    test('the local holds the type of the receiver`s elements', () => {
      expect(
        run('let a: T = self[1]; let n = a.size(); a = "x"; n', '[1, 2].size()')
      ).toMatchInlineSnapshot(
        `Error(ErrorCode("assignment-type-mismatch", "a", "integer", "string"))`
      );
    });

    test('a call that stays for a symbol with no value keeps its name', () => {
      const ce = new ComputeEngine();
      const r = executeEpsil(
        ce,
        [
          'protocol Mov { function move(self: Self, v: tuple<real, real>) -> string }',
          'type real is Mov { function move(self: real, v: tuple<real, real>) -> string { "r" } }',
          'type list<T> is Mov where T is Mov { function move(self, v: tuple<real, real>) -> string { let a: T = self[1]; move(a, v) } }',
          '[1.5].move(q)',
        ].join('\n')
      );
      expect(r.diagnostics).toEqual([]);
      expect(r.value.toString()).toBe('move([1.5], q)');
    });

    test('a later redefinition of a generic alias in the annotation is refused', () => {
      const ce = new ComputeEngine();
      const first = executeEpsil(
        ce,
        [
          'type alias Wrap<U> = U',
          SIZED,
          'type list<T> is Sized where T is Sized { function size(self) -> string { let a: Wrap<T> = self[1]; a.size() } }',
          '[1.5].size()',
        ].join('\n')
      );
      expect(first.value.toString()).toBe('"r"');
      expect(
        executeEpsil(ce, 'type alias Wrap<U> = list<U>').value.toString()
      ).toContain('type-redefinition');
      expect(executeEpsil(ce, '[1.5].size()').value.toString()).toBe('"r"');
    });

    test('a clause variable shadows a type of the same name', () => {
      expect(
        run('let a: T = self[1]; a.size()', 'type T = string\n[1.5].size()')
      ).toBe('"r"');
    });
  });

  test('a PROTOCOL name in type position is reported as such', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, COMPARABLE);
    expect(
      executeEpsil(
        ce,
        'function f(x: Comparable) -> boolean { true }'
      ).diagnostics.map((d) => d.message)
    ).toEqual([['protocol-in-type-position', 'Comparable']]);
    // …and an unknown name keeps its generic report.
    expect(
      executeEpsil(
        ce,
        'function g(x: Bogus) -> boolean { true }'
      ).diagnostics.map((d) => d.message)
    ).toEqual([['type-annotation-error', 'Unknown type `Bogus`']]);
  });
});

describe('a protocol function member named like a library function', () => {
  // The Epsil spelling `floor` of the library `Floor` is not an engine
  // binding: the resolution pass rewrites a free `floor` to `Floor` before
  // the program runs. After a `protocol` statement that declares a function
  // member `floor`, the bare call reaches the protocol's dispatcher, in the
  // same program as in a later one. The dispatcher calls the member when an
  // implementation applies to the first argument and the library `Floor`
  // otherwise (CE-1552). The library stays reachable as `Floor`.
  const DECLARATIONS = [
    'protocol F { function floor(self: Self) -> integer }',
    'type Money = tuple<cents: integer>',
    'type Money is F { function floor(self: Money) -> integer { self.cents } }',
  ].join('\n');

  test('the bare call reaches the member in the program that declares it', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, `${DECLARATIONS}\nfloor(Money(3))`);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('3');
  });

  test('the capitalized library name still calls the library function', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, `${DECLARATIONS}\nfloor(Money(3))\nFloor(2.5)`);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('2');
  });

  test('the bare call reaches the member in a later program', () => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, DECLARATIONS).diagnostics).toEqual([]);
    const r = executeEpsil(ce, 'floor(Money(3))');
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('3');
  });

  test('a user function of the same name wins over the member for the bare call', () => {
    const userFloor = 'function floor(x: integer) -> integer { x + 100 }';
    const bare = executeEpsil(
      new ComputeEngine(),
      `${userFloor}\n${DECLARATIONS}\nfloor(3)`
    );
    expect(bare.diagnostics).toEqual([]);
    expect(bare.value.toString()).toBe('103');
    const qualified = executeEpsil(
      new ComputeEngine(),
      `${userFloor}\n${DECLARATIONS}\nF.floor(Money(3))`
    );
    expect(qualified.diagnostics).toEqual([]);
    expect(qualified.value.toString()).toBe('3');
  });

  test('a bare call before the protocol statement calls the library function', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `let a = floor(2.5)\n${DECLARATIONS}\na`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('2');
  });

  test('a property member does not shadow the library spelling', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'protocol P { readonly floor: integer }\nfloor(2.5)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('2');
  });

  test('a bare call in a function written after the declarations reaches the member', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `${DECLARATIONS}\nfunction g(m: Money) -> integer { floor(m) }\ng(Money(3))`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('3');
  });

  test('a refused protocol statement still shadows the spelling for the rest of its batch', () => {
    // The resolution pass runs before any statement does, so it cannot know
    // that the engine refuses the second `protocol P`. That statement
    // installs no dispatcher, and the later `floor(2.5)` stays a call of the
    // unknown function `floor`; the batch reports the redefinition.
    const ce = new ComputeEngine();
    const source =
      'protocol P {}\nprotocol P { function floor(self: Self) -> integer }\nfloor(2.5)';
    expect(runCodes(ce, source)).toEqual([
      'protocol-redefinition',
      'runtime-error',
    ]);
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.value.json).toEqual(['floor', 2.5]);
  });

  test('a member named like a library binder does not bind the arguments of its call', () => {
    // The library `Solve` binds a variable operand that also occurs in
    // another operand. The member `solve` binds nothing, so both `pi` stay
    // free and resolve to `Pi`, in the same batch as in a later one.
    const declarations = [
      'protocol S { function solve(self: Self, x: real) -> real }',
      'type Money = tuple<cents: integer>',
      'type Money is S { function solve(self: Money, x: real) -> real { x } }',
    ].join('\n');
    const call = 'solve(Money(round(pi)), pi)';
    const same = executeEpsil(new ComputeEngine(), `${declarations}\n${call}`);
    expect(same.diagnostics).toEqual([]);
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, declarations).diagnostics).toEqual([]);
    const later = executeEpsil(ce, call);
    expect(later.diagnostics).toEqual([]);
    expect(later.value.json).toEqual('Pi');
    expect(same.value.json).toEqual(later.value.json);
  });

  test('a first argument that no implementation serves calls the library function', () => {
    // CE-1552: `integer` does not conform to `F`, so the bare call is the
    // library `Floor`, in the same batch as in a later one.
    const same = executeEpsil(
      new ComputeEngine(),
      `${DECLARATIONS}\n(floor(Money(3)), floor(2.5))`
    );
    expect(same.diagnostics).toEqual([]);
    expect(same.value.toString()).toBe('(3, 2)');
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, DECLARATIONS).diagnostics).toEqual([]);
    const later = executeEpsil(ce, 'floor(2.5)');
    expect(later.diagnostics).toEqual([]);
    expect(later.value.toString()).toBe('2');
  });

  test('a member with no conformance yet calls the library function', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'protocol Q { function floor(self: Self) -> integer }\nfloor(2.5)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('2');
  });

  test('an undecided first argument is decided at run time', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `${DECLARATIONS}\nfunction g(x) { floor(x) }\n(g(Money(3)), g(2.5))`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('(3, 2)');
  });

  test('a value outside the implemented subtype of its static type calls the library function', () => {
    // `real` is a supertype of the implemented `integer`: `h(3)` reaches the
    // member and `h(2.5)` the library.
    const r = executeEpsil(
      new ComputeEngine(),
      [
        'protocol N { function floor(self: Self) -> integer }',
        'type integer is N { function floor(self: integer) -> integer { 100 } }',
        'function h(x: real) { floor(x) }',
        '(h(3), h(2.5))',
      ].join('\n')
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('(100, 2)');
  });

  test('the qualified call does not fall back to the library function', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      `${DECLARATIONS}\nF.floor(2.5)`
    );
    expect(r.value.json).toMatchObject([
      'Error',
      ['ErrorCode', "'protocol-implementation-missing'", expect.anything()],
      expect.anything(),
    ]);
  });

  test('a declared conformance without its implementation calls the member', () => {
    // A pending edge is conformance: the call is the member, which reports
    // the missing implementation, not the library `Fill`.
    const r = executeEpsil(
      new ComputeEngine(),
      [
        'protocol Styled { function fill(self: Self, c: any) -> Self }',
        'type Money = tuple<cents: integer>',
        'type Money is Styled',
        'fill(Money(1), 3)',
      ].join('\n')
    );
    expect(r.value.json).toMatchObject([
      'Error',
      ['ErrorCode', "'protocol-implementation-missing'", expect.anything()],
      expect.anything(),
    ]);
  });

  test('a call with an arity that no requirement has calls the library function', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'protocol Styled { function fill(self: Self, c: any) -> Self }\nfill(7, 2, 3)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('[[7,7,7],[7,7,7]]');
  });

  test('the effects of the member include those of the library function', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'protocol P { function print(self: Self) -> nothing }');
    const def = ce.lookupDefinition('print');
    expect(def !== undefined && 'operator' in def && def.operator.pure).toBe(
      false
    );
  });

  test('a lazy library function is not a fallback at run time', () => {
    // The dispatcher evaluates its operands, and `Solve` needs the
    // equation: a call left to the run time (an undecided receiver) keeps
    // the missing implementation. A receiver that no conformance could serve
    // is rewritten to `Solve` before anything is evaluated.
    const lazy = executeEpsil(
      new ComputeEngine(),
      'protocol S { function solve(self: Self, x: any) -> list }\nfunction g(e) { solve(e, x) }\ng(x^2 == 1)'
    );
    expect(lazy.value.json).toMatchObject([
      'Error',
      ['ErrorCode', "'protocol-implementation-missing'", expect.anything()],
      expect.anything(),
    ]);
    const settled = executeEpsil(
      new ComputeEngine(),
      [
        'protocol S { function solve(self: Self, x: any) -> list }',
        'type Money = tuple<cents: integer>',
        'type Money is S { function solve(self: Money, x: any) -> list { [] } }',
        'solve(x^2 == 1, x)',
      ].join('\n')
    );
    expect(settled.diagnostics).toEqual([]);
    expect(settled.value.toString()).toBe('[1,-1]');
    // A supertype of a conformance target can still hold a conforming value,
    // so it is left to the run time, where the member serves that value.
    const supertype = executeEpsil(
      new ComputeEngine(),
      [
        'protocol S { function solve(self: Self, x: any) -> list }',
        'type integer is S { function solve(self: integer, x: any) -> list { [self] } }',
        'function h(v: real) { solve(v, x) }',
        'h(3)',
      ].join('\n')
    );
    expect(supertype.diagnostics).toEqual([]);
    expect(supertype.value.toString()).toBe('[3]');
    // A member with no conformance yet is not resolved at canonicalization,
    // so that a later conformance reaches it: the lazy twin is not reached.
    const unconformed = executeEpsil(
      new ComputeEngine(),
      'protocol S { function solve(self: Self, x: any) -> list }\nsolve(x^2 == 1, x)'
    );
    expect(unconformed.value.json).toMatchObject([
      'Error',
      ['ErrorCode', "'protocol-implementation-missing'", expect.anything()],
      expect.anything(),
    ]);
  });

  test('a library function with an asynchronous evaluation too is a fallback at run time', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'protocol P { function sort(self: Self) -> list }\nlet u: any = [3, 1, 2]\nsort(u)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('[1,2,3]');
  });

  test('a member declared by the host has no library fallback', () => {
    const ce = new ComputeEngine();
    ce.declareProtocol('F', {
      functions: { floor: '(self: Self) -> integer' },
    });
    ce.declareProtocolImplementation('string', 'F', {
      functions: { floor: () => 3 },
    });
    expect(
      ce
        .box(['floor', { str: 'a' }])
        .evaluate()
        .toString()
    ).toBe('3');
    expect(ce.box(['floor', 2.5]).evaluate().operator).toBe('Error');
  });
});

describe('a named argument of a call of a member named like a library function', () => {
  // CE-1961. A call that names its arguments takes the names of the function
  // that it reaches: the library function for a first argument whose type
  // conforms to no protocol of the member, the member otherwise.
  const STACK = [
    'protocol StackOps {',
    '  function take(self: Self, n: integer) -> integer',
    '  function count(self: Self) -> integer',
    '}',
    'type Stack = tuple<items: list> is StackOps {',
    '  function take(self: Stack, n: integer) -> integer { n }',
    '  function count(self: Stack) -> integer { 0 }',
    '}',
  ].join('\n');

  /** The value and the diagnostic codes of `program`, in the batch that
   * declares the protocol and in a later batch. Both must agree. */
  const run = (program: string): [string, string[]] => {
    const same = executeEpsil(new ComputeEngine(), `${STACK}\n${program}`);
    const ce = new ComputeEngine();
    expect(runCodes(ce, STACK)).toEqual([]);
    const later = executeEpsil(ce, program);
    const result = (r: typeof same): [string, string[]] => [
      r.value.toString(),
      r.diagnostics.map((d) =>
        Array.isArray(d.message) ? String(d.message.at(-1)) : String(d.message)
      ),
    ];
    expect(result(later)).toEqual(result(same));
    return result(same);
  };

  test('a first argument of another type takes the names of the library function', () => {
    expect(run('take([1, 2, 3], count: 2)')).toEqual(['[1,2]', []]);
    expect(run('take(count: 2, xs: [1, 2, 3])')).toEqual(['[1,2]', []]);
    expect(run('count([1, 2, 2], element: 2)')).toEqual(['2', []]);
    expect(
      run(
        'function f(s: list<integer>) -> list { take(s, count: 2) }\nf([4, 5, 6])'
      )
    ).toEqual(['[4,5]', []]);
  });

  test('a first argument of another type refuses the names of the member', () => {
    const [value, codes] = run('take([1, 2, 3], n: 2)');
    expect(codes).toEqual(['argument-name-unknown']);
    expect(value).toContain('declared parameter names: `xs`, `count`');
  });

  test('a first argument of a conforming type takes the names of the member', () => {
    expect(run('take(Stack([1]), n: 5)')).toEqual(['5', []]);
    expect(run('take(n: 5, self: Stack([1]))')).toEqual(['5', []]);
    const [value, codes] = run('take(Stack([1]), count: 5)');
    expect(codes).toEqual(['argument-name-unknown']);
    expect(value).toContain('declared parameter names: `self`, `n`');
  });

  test('a first argument of a type with a conforming subtype takes the names of the member', () => {
    // `list` is a supertype of the conforming `list<integer>`: the call
    // dispatches when it is evaluated, as the positional call does.
    const prelude = [
      'protocol P { function take(self: Self, n: integer) -> integer }',
      'type list<integer> is P {',
      '  function take(self: list<integer>, n: integer) -> integer { 99 }',
      '}',
    ].join('\n');
    const value = (program: string) => {
      const r = executeEpsil(new ComputeEngine(), `${prelude}\n${program}`);
      return [
        r.value.toString(),
        r.diagnostics.map((d) =>
          Array.isArray(d.message) ? String(d.message.at(-1)) : ''
        ),
      ];
    };
    expect(value('function f(s: list) { take(s, 2) }\nf([1, 2, 3])')).toEqual([
      '99',
      [],
    ]);
    expect(
      value('function f(s: list) { take(s, n: 2) }\nf([1, 2, 3])')
    ).toEqual(['99', []]);
    expect(value('take(["a", "b"], count: 1)')).toEqual(['["a"]', []]);
  });

  test('a first argument whose type is not known takes the names of the member, or else of the library function', () => {
    // The argument can conform when the call is evaluated, and the call then
    // reaches the member. A name that only the library function has calls
    // the library function.
    expect(run('function g(s) { take(s, n: 2) }\ng(Stack([1]))')).toEqual([
      '2',
      [],
    ]);
    expect(run('function g(s) { take(s, count: 2) }\ng([4, 5, 6])')).toEqual([
      '[4,5]',
      [],
    ]);
    // A name that neither function has is an error of the member.
    const r = executeEpsil(
      new ComputeEngine(),
      `${STACK}\nfunction g(s) { take(s, size: 2) }\ng([4])`
    );
    expect(r.diagnostics.map((d) => d.message)).toEqual([
      [
        'static-type-error',
        'argument name unknown: size, declared parameter names: `self`, `n`',
        'take(s, size: 2)',
        'argument-name-unknown',
      ],
    ]);
  });

  test('the body of a function declared before the conformance takes the names of the library function', () => {
    // A `function` is boxed before the conformances of its batch.
    expect(run('function h() { take([4, 5, 6], count: 2) }\nh()')).toEqual([
      '[4,5]',
      [],
    ]);
    // In that batch, the names of the member are accepted too: the call
    // dispatches when it runs, and reaches the library function.
    const r = executeEpsil(
      new ComputeEngine(),
      `${STACK}\nfunction h() { take([4, 5, 6], n: 2) }\nh()`
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('[4,5]');
  });

  test('the receiver given by name is the argument named as the first parameter of the member', () => {
    // The first parameter of the library `map` is `mapping`.
    const r = executeEpsil(
      new ComputeEngine(),
      [
        'protocol P { function map(self: Self, mapping: any) -> integer }',
        'type Stack = tuple<items: list> is P {',
        '  function map(self: Stack, mapping: any) -> integer { 7 }',
        '}',
        '(map(mapping: 1, self: Stack([1])), map(self: Stack([1]), mapping: 1))',
      ].join('\n')
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('(7, 7)');
  });
});

describe('PROTOCOL ERRORS SAY WHAT TO WRITE (CE-3734)', () => {
  const TWO_MUL = [
    'protocol Monoid { function mul(self: Self, other: Self) -> Self }',
    'protocol Scalable { function mul(self: Self, other: Self) -> Self }',
    'type integer is Monoid { function mul(self, other: integer) -> integer { self * other } }',
    'type integer is Scalable { function mul(self, other: integer) -> integer { 2 * self * other } }',
    'let k = 3',
    'let total = 3',
    'let `if` = 3',
  ].join('\n');

  const valueOf = (source: string): string =>
    executeEpsil(new ComputeEngine(), source).value.toString();

  test.each([
    ['mul(3, 4)', 'Monoid.mul(3, 4)', '12'],
    ['mul(3, 4)', 'Scalable.mul(3, 4)', '24'],
    ['k.mul(4)', 'Monoid.mul(k, 4)', '12'],
    // The text form of the engine writes this name between double quotes.
    ['total.mul(4)', 'Monoid.mul(total, 4)', '12'],
  ])('`%s` advises `%s`, which gives %s', (call, advice, result) => {
    expect(valueOf(`${TWO_MUL}\n${call}`)).toContain(`\`${advice}\``);
    expect(valueOf(`${TWO_MUL}\n${advice}`)).toBe(result);
  });

  test('an argument that is not a name or a literal is left out of the advice', () => {
    // The text form of the engine is not Epsil for every expression.
    // A reserved word needs its backquotes, which the text cannot hold.
    for (const call of ['mul(k + 1, 4)', 'mul(`if`, 4)'])
      expect(valueOf(`${TWO_MUL}\n${call}`)).toContain(
        'Write `Monoid.mul(…)` or `Scalable.mul(…)`'
      );
  });

  test('a function parameter and a boolean are written as the program writes them', () => {
    expect(
      valueOf(
        `${TWO_MUL}\nfunction f(left, right) { left.mul(right) }\nf(3, 4)`
      )
    ).toContain('`Monoid.mul(left, right)`');
    const setup = [
      'protocol A { function same(self: Self, other: Self) -> string }',
      'protocol B { function same(self: Self, other: Self) -> string }',
      'type boolean is A { function same(self, other: boolean) -> string { "a" } }',
      'type boolean is B { function same(self, other: boolean) -> string { "b" } }',
    ].join('\n');
    expect(valueOf(`${setup}\nsame(true, false)`)).toContain(
      '`A.same(true, false)` or `B.same(true, false)`'
    );
    expect(valueOf(`${setup}\nA.same(true, false)`)).toBe('"a"');
  });

  test('the arguments are not written for a protocol whose member does not take them', () => {
    const setup = [
      'protocol A { function scale(self: Self, k: integer) -> integer }',
      'protocol B { function scale(self: Self) -> integer }',
      'protocol C { function scale(self: Self, k: string) -> integer }',
      'type integer is A { function scale(self, k: integer) -> integer { self * k } }',
      'type integer is B { function scale(self) -> integer { self } }',
      'type integer is C { function scale(self, k: string) -> integer { self } }',
    ].join('\n');
    expect(valueOf(`${setup}\nscale(3, 2)`)).toContain(
      'Write `A.scale(3, 2)` or `B.scale(…)` or `C.scale(…)`'
    );
  });

  test('a protocol whose qualified call is ambiguous too is not named', () => {
    const setup = [
      'protocol A { function label(self: Self) -> string }',
      'protocol B { function label(self: Self) -> string }',
      'type list<string> is A { function label(self) -> string { "s" } }',
      'type list<integer> is A { function label(self) -> string { "i" } }',
      'type list<boolean> is B { function label(self) -> string { "b" } }',
      'let xs = []',
    ].join('\n');
    const v = valueOf(`${setup}\nlabel(xs)`);
    expect(v).toContain('Write `B.label(xs)` to name');
    expect(v).not.toContain('`A.label');
    expect(valueOf(`${setup}\nB.label(xs)`)).toBe('"b"');

    // The conformance of `B` is more specific than one of the two of `A`,
    // which still both apply to `A.label(xs)`.
    const nested = valueOf(
      `${setup.replace('list<integer>', 'list<number>').replace('list<boolean>', 'list<integer>')}\nlabel(xs)`
    );
    expect(nested).toContain('Write `B.label(xs)` to name');
    expect(nested).not.toContain('`A.label');
  });

  test('a protocol name that needs backquotes is not written in the advice', () => {
    const setup = [
      'protocol `if` { function mul(self: Self, other: Self) -> Self }',
      'protocol Monoid { function mul(self: Self, other: Self) -> Self }',
      'type integer is `if` { function mul(self, other: integer) -> integer { 0 } }',
      'type integer is Monoid { function mul(self, other: integer) -> integer { 1 } }',
    ].join('\n');
    const v = valueOf(`${setup}\nmul(3, 4)`);
    expect(v).toContain('Write the name of the protocol and a dot');
    expect(v).not.toContain('if.mul');
  });

  test('two conformances to ONE protocol: a qualified name is not advised', () => {
    // The qualified call has the same two candidates.
    const setup = [
      'protocol Named { function label(self: Self) -> string }',
      'type list<string> is Named { function label(self) -> string { "s" } }',
      'type list<integer> is Named { function label(self) -> string { "i" } }',
    ].join('\n');
    for (const call of ['label([])', 'Named.label([])']) {
      const v = valueOf(`${setup}\n${call}`);
      expect(v).toContain('protocol-call-ambiguous');
      expect(v).toContain('a value that only one of them accepts');
      expect(v).not.toContain('Write `');
    }
  });

  test('each code of the protocol documentation page has an explanation', () => {
    const page = readFileSync(
      join(__dirname, '../../src/epsil/docs/protocols.md'),
      'utf8'
    );
    const codes = [
      ...new Set([...page.matchAll(/`(protocol-[a-z-]+)`/g)].map((m) => m[1])),
    ];
    expect(codes.length).toBeGreaterThan(20);
    expect(codes.filter((x) => explainErrorCode(x) === undefined)).toEqual([]);
  });
});
