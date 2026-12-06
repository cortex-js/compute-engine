import { parseType } from '../../../src/common/type/parse';

//
// Transparent generic type aliases — `type alias Pair<T> = tuple<T, T>`
// (`docs/TYPE-SYSTEM.md`).
//
// An applied reference is EAGERLY EXPANDED at type resolution into the
// substituted alias body: no applied-reference node exists in the `Type`
// representation, so `.type`, `typeToString`, `matches()` and every downstream
// consumer only ever see the expansion. That asymmetry with the SOURCE text
// (which keeps the applied spelling) is A4, and it is what "transparent" means.
//
// Three routes reach the declaration and each is exercised below: the host
// `ce.declareType(…, { typeParams })`, the `DeclareType` operator (box route),
// and the Epsil `type alias` statement.
//

/** The error code of a thrown type-layer failure (`generic-alias-…`). */

/** An engine with `Pair<T>` and `Keyed<T: number>` already declared. */

describe('GENERIC TYPE ALIASES — parse cache (A2)', () => {
  // The pre-seeded parse is UNCACHEABLE: the same text means different things
  // under different seeds. Every order must give the same answers.
  const body = 'tuple<T, T>';

  test('no seed / seed T / no seed', () => {
    expect(() => parseType(body)).toThrow(/Unknown type `T`/);
    expect(parseType(body, undefined, [{ name: 'T' }])).toEqual({
      kind: 'tuple',
      elements: [
        { type: { kind: 'variable', name: 'T' } },
        { type: { kind: 'variable', name: 'T' } },
      ],
    });
    expect(() => parseType(body)).toThrow(/Unknown type `T`/);
  });

  test('seed T / no seed / seed T', () => {
    const a = parseType(body, undefined, [{ name: 'T' }]);
    expect(() => parseType(body)).toThrow(/Unknown type `T`/);
    expect(parseType(body, undefined, [{ name: 'T' }])).toEqual(a);
  });

  test('a differently-seeded parse of the same text is not shared', () => {
    const withT = parseType('list<T>', undefined, [{ name: 'T' }]);
    expect(withT).toEqual({ kind: 'list', elements: { kind: 'variable', name: 'T' } });
    expect(() => parseType('list<T>', undefined, [{ name: 'U' }])).toThrow(
      /Unknown type `T`/
    );
  });
});
