import { BoxedType } from '../../../src/common/type/boxed-type';
import { parseType } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';
import { narrow } from '../../../src/common/type/subtype';

/**
 * `BoxedType.couldMatch()` — "could a value of this type be a `target`?".
 *
 * The predicate for classifying a value by shape. `matches()` answers the
 * other question ("is EVERY value of this type a `target`"), which reports
 * `false` for a union whose members include exactly the shape asked about.
 */

const POINT = 'tuple<number, number>';
const POINT_LIST = 'list<tuple<number, number>>';

describe('BoxedType.couldMatch', () => {
  it('sees through a union that `matches()` rejects wholesale', () => {
    const t = new BoxedType(`${POINT} | ${POINT_LIST}`);
    expect(t.matches(POINT_LIST)).toBe(false); // all-branch
    expect(t.couldMatch(POINT_LIST)).toBe(true);
    expect(t.couldMatch(POINT)).toBe(true);
  });

  it('is decisive for shapes that cannot coincide', () => {
    // A bare point is not a list of points, either way round.
    expect(new BoxedType('tuple<integer, integer>').couldMatch(POINT_LIST)).toBe(
      false
    );
    // Element types that cannot coincide: two lists with no dimensions
    // still share the empty list, a fixed-length list does not.
    expect(new BoxedType('list<integer>').couldMatch('list<string>')).toBe(true);
    expect(new BoxedType('list<integer^2>').couldMatch('list<string^2>')).toBe(false);
    // A set and a list are different runtime shapes.
    expect(new BoxedType('set<integer>').couldMatch('list<integer>')).toBe(false);
  });

  it('accepts an arm narrower OR wider than the target', () => {
    // Narrower: forward assignability carries it.
    expect(
      new BoxedType('list<tuple<integer, integer>>').couldMatch(POINT_LIST)
    ).toBe(true);
    // Wider: the evaluated type widens the element to a bare `tuple`.
    expect(new BoxedType('list<tuple>').couldMatch(POINT_LIST)).toBe(true);
  });

  it('compares list dimensions', () => {
    expect(new BoxedType('list<integer^2>').couldMatch('list<integer^3>')).toBe(
      false
    );
    expect(new BoxedType('list<integer^2>').couldMatch('list<integer^2>')).toBe(true);
    // A wildcard dimension admits any size.
    expect(new BoxedType('matrix<number^2x2>').couldMatch('list<vector<2>>')).toBe(
      true
    );
  });

  it('compares tuple element names', () => {
    // Two different names cannot describe the same element.
    expect(
      new BoxedType('tuple<x: number, y: number>')
        .couldMatch('tuple<a: number, b: number>')
    ).toBe(false);
    // A name is erasable, so named and unnamed can coincide.
    expect(new BoxedType('tuple<x: number, y: number>').couldMatch(POINT)).toBe(true);
    // Arity is load-bearing.
    expect(new BoxedType(POINT).couldMatch('tuple<number, number, number>')).toBe(
      false
    );
  });

  it('treats `never` as uninhabited — unlike `matches()`', () => {
    expect(new BoxedType('never').matches(POINT_LIST)).toBe(true); // vacuous subtype
    expect(new BoxedType('never').couldMatch(POINT_LIST)).toBe(false);
  });

  it('lets `unknown` be anything (consumers guard with isUnknown)', () => {
    expect(new BoxedType('unknown').couldMatch(POINT_LIST)).toBe(true);
    expect(new BoxedType('unknown').isUnknown).toBe(true);
  });

  it('distributes `broadcastable<T>` as the union `T | indexed_collection<T>`', () => {
    // The same expansion `isSubtype` and `provablyDisjoint` use. Before
    // 2026-08-18 a broadcastable subject fell to the containment fallback,
    // which answered `broadcastable<number>` vs `collection<any>` with
    // `false` even though the collection arm inhabits it.
    expect(new BoxedType('broadcastable<number>').couldMatch('collection<any>')).toBe(
      true
    );
    expect(
      new BoxedType('collection<number>').couldMatch('broadcastable<number>')
    ).toBe(true);
    // The scalar arm is visible too, and disjoint types stay refused.
    expect(new BoxedType('broadcastable<number>').couldMatch('integer')).toBe(true);
    expect(new BoxedType('broadcastable<number>').couldMatch('string')).toBe(false);
  });

  it('accepts a Type, a TypeString or a BoxedType, and throws on a bad string', () => {
    const t = new BoxedType(POINT_LIST);
    expect(t.couldMatch(POINT_LIST)).toBe(true);
    expect(t.couldMatch(new BoxedType(POINT_LIST))).toBe(true);
    expect(t.couldMatch(new BoxedType(POINT_LIST).type)).toBe(true);
    expect(() => t.couldMatch('bogus~~')).toThrow();
  });

  describe('invariants over a type corpus', () => {
    const CORPUS = [
      'integer',
      'number',
      'real',
      'complex',
      'string',
      'boolean',
      'nothing',
      'unknown',
      'any',
      'value',
      'scalar',
      'collection',
      'expression',
      'list',
      'tuple',
      'set<integer>',
      'set<string>',
      'list<integer>',
      'list<number>',
      'list<string>',
      'list<unknown>',
      'vector',
      'matrix',
      'matrix<number^2x2>',
      'list<vector<2>>',
      'list<integer^2>',
      POINT,
      'tuple<integer, integer>',
      'tuple<x: number, y: number>',
      'tuple<number, number, number>',
      'list<tuple>',
      POINT_LIST,
      'integer | string',
      'integer | boolean',
      'boolean | nothing',
      `${POINT} | ${POINT_LIST}`,
      'broadcastable<number>',
      'collection<integer>',
      'integer<0..10>',
      '(number)->number',
    ];

    it('is symmetric', () => {
      const asymmetric = CORPUS.flatMap((a) =>
        CORPUS.filter(
          (b) => new BoxedType(a).couldMatch(b) !== new BoxedType(b).couldMatch(a)
        ).map((b) => `${a} | ${b}`)
      );
      expect(asymmetric).toEqual([]);
    });

    it('is never narrower than assignability in either direction', () => {
      // The structural probe only ever ADDS answers; anything it does not
      // model falls back to `matches()`. (`never` is the one deliberate
      // exception, and is excluded from the corpus above.)
      const narrower = CORPUS.flatMap((a) =>
        CORPUS.filter((b) => {
          const [A, B] = [new BoxedType(a), new BoxedType(b)];
          return (A.matches(B) || B.matches(A)) && !A.couldMatch(B);
        }).map((b) => `${a} | ${b}`)
      );
      expect(narrower).toEqual([]);
    });
  });
});

describe('BoxedType.unionMembers', () => {
  it('returns the boxed arms of a union', () => {
    expect(
      new BoxedType(`${POINT} | ${POINT_LIST}`).unionMembers.map((t) => t.toString())
    ).toEqual([POINT, POINT_LIST]);
  });

  it('returns the type itself for a non-union', () => {
    expect(new BoxedType('integer').unionMembers.map((t) => t.toString())).toEqual([
      'integer',
    ]);
    expect(new BoxedType(POINT_LIST).unionMembers.map((t) => t.toString())).toEqual([
      POINT_LIST,
    ]);
  });

  it('yields usable BoxedTypes', () => {
    const arms = new BoxedType(`${POINT} | ${POINT_LIST}`).unionMembers;
    expect(arms.some((a) => a.matches(POINT_LIST))).toBe(true);
  });

  // A union nested inside a parameter is not reached by an arm walk — that is
  // what `couldMatch()` is for.
  it('does not reach a union nested inside a parameter', () => {
    const t = new BoxedType('list<integer | string>');
    expect(t.unionMembers.map((x) => x.toString())).toEqual([
      'list<integer | string>',
    ]);
  });
});

/**
 * `couldMatch(other, { nonEmpty: true })` (ROADMAP CE-397, Tycho row 429):
 * could a value that is not an empty collection have both types? Without the
 * option, two list types with no dimensions always overlap through the empty
 * list, so the answer cannot tell a list of numbers from a list of points.
 */
describe('BoxedType.couldMatch with nonEmpty', () => {
  const nonEmpty = { nonEmpty: true };
  test.each([
    ['list<number>', POINT_LIST],
    ['list<number>', 'collection<color>'],
    ['list<number>', 'list<string>'],
    ['list<string>', 'list<tuple>'],
    ['indexed_collection<number>', POINT_LIST],
    ['list<number>', 'indexed_collection<boolean>'],
    ['tensor<number>', POINT_LIST],
    ['broadcastable<number>', POINT_LIST],
    ['number | list<number>', 'list<string>'],
    // `list<never>` holds only the empty list.
    ['list<never>', POINT_LIST],
    // The cells of a rank-1 tensor are not lists (CE-3561).
    ['list<vector<integer^2>>', 'vector<unknown>'],
    ['list<list<integer>>', 'vector<any>'],
    ['list<vector<integer>>', 'list<unknown^3>'],
  ])('%s and %s: no non-empty value has both types', (a, b) => {
    expect(new BoxedType(a).couldMatch(b)).toBe(true);
    expect(new BoxedType(a).couldMatch(b, nonEmpty)).toBe(false);
    expect(new BoxedType(b).couldMatch(a, nonEmpty)).toBe(false);
  });

  test.each([
    ['list<integer | tuple<number, number>>', POINT_LIST],
    ['list<boolean>', 'indexed_collection<boolean>'],
    ['list<integer>', 'list<number>'],
    ['matrix<integer>', 'list<list<integer>>'],
    ['list<unknown>', 'vector<unknown>'],
    ['list<integer>', 'vector<any>'],
    // Only the outer list must be non-empty: `[[]]` has both types.
    ['list<list<number>>', 'list<list<string>>'],
    // A type that is not a collection: the option changes nothing.
    ['number', 'integer'],
    ['broadcastable<number>', 'number'],
  ])('%s and %s: a non-empty value has both types', (a, b) => {
    expect(new BoxedType(a).couldMatch(b, nonEmpty)).toBe(true);
    expect(new BoxedType(b).couldMatch(a, nonEmpty)).toBe(true);
  });

  test('a tensor whose first axis has the length 0 holds only the empty value', () => {
    expect(
      new BoxedType('vector<integer^0>').couldMatch('vector<integer^0>', nonEmpty)
    ).toBe(false);
    expect(
      new BoxedType('vector<integer^0>').couldMatch('list<integer>', nonEmpty)
    ).toBe(false);
    // Two empty rows: the outer list is not empty.
    expect(
      new BoxedType('matrix<integer^(2x0)>')
        .couldMatch('list<list<integer>>', nonEmpty)
    ).toBe(true);
  });

  test('a dictionary is read by its values', () => {
    expect(
      new BoxedType('dictionary<number>').couldMatch('dictionary<integer>', nonEmpty)
    ).toBe(true);
    expect(
      new BoxedType('dictionary<number>').couldMatch('dictionary<string>', nonEmpty)
    ).toBe(false);
  });

  test('a pair that does not overlap at all stays false', () => {
    expect(new BoxedType('set<number>').couldMatch('list<number>', nonEmpty)).toBe(
      false
    );
    expect(new BoxedType('list<number>').couldMatch(POINT, nonEmpty)).toBe(false);
  });
});

describe('a list type and the negation of a list type (CE-2557)', () => {
  const meet = (a: string, b: string) =>
    typeToString(narrow(parseType(a), parseType(b)));

  test.each([
    // `[1, 2]` and `[]` are not of length 3.
    ['list<integer>', '!list<integer^3>'],
    ['list', '!list<integer^3>'],
    ['tensor<integer>', '!list<integer^3>'],
    // A range of length 4.
    ['range', '!list<integer^3>'],
    ['list<integer^3>', '!list<integer^4>'],
    ['vector<integer>', '!vector<integer^3>'],
    ['matrix<integer^(2x3)>', '!list<integer^3>'],
    ['matrix<integer^(2x3)>', '!matrix<integer^(2x4)>'],
    ['list<integer>', '!matrix<integer^(2x3)>'],
    // `[1]` is not a list of strings.
    ['list<integer>', '!list<string>'],
  ])('%s and %s share a value', (a, b) => {
    expect(new BoxedType(a).couldMatch(b)).toBe(true);
    expect(new BoxedType(b).couldMatch(a)).toBe(true);
    expect(meet(a, b)).not.toBe('never');
    expect(meet(b, a)).not.toBe('never');
  });

  test.each([
    ['list<integer^3>', '!list<integer^3>'],
    ['list<integer^3>', '!list<real^3>'],
    ['list<integer>', '!list<real>'],
    ['list<integer>', '!list'],
    ['vector<integer^3>', '!vector<integer>'],
  ])('%s and %s share no value', (a, b) => {
    expect(new BoxedType(a).couldMatch(b)).toBe(false);
    expect(new BoxedType(b).couldMatch(a)).toBe(false);
    expect(meet(a, b)).toBe('never');
    expect(meet(b, a)).toBe('never');
  });

  test('narrow keeps the pair as an intersection, as the reducer does', () => {
    expect(meet('list<integer>', '!list<integer^3>')).toBe(
      'list<integer> & !vector<integer^3>'
    );
    expect(meet('!integer', '!string')).toBe('!integer & !string');
    // A type disjoint from the excluded type is inside the negation.
    expect(meet('tuple<integer, integer>', '!list<integer^3>')).toBe(
      'tuple<integer, integer>'
    );
  });

  test('the kept intersection meets a third type member by member', () => {
    const narrowAll = (...ts: string[]) =>
      typeToString(narrow(...ts.map((t) => parseType(t))));
    // `[1, 2, 3, 4]` is in all three. The subtype test does not prove
    // that a list of length 4 is inside `!list<integer^3>`, so the
    // negation stays as a member.
    expect(
      narrowAll('list<integer>', '!list<integer^3>', 'list<integer^4>')
    ).toBe('vector<integer^4> & !vector<integer^3>');
    // The members of several intersections are met as one flat list, so
    // the result does not grow by multiplication.
    expect(
      narrowAll('!integer & !string', '!boolean & !symbol', '!set & !tuple')
    ).toBe('!integer & !string & !boolean & !symbol & !set & !tuple');
    // Two signatures share a function (an overload set): the pair is kept.
    expect(
      narrowAll(
        '((integer) -> integer) & ((string) -> string)',
        '(real) -> real'
      )
    ).not.toBe('never');
    expect(
      narrowAll('list<integer>', '!list<integer^3>', 'list<integer^3>')
    ).toBe('never');
    // `[1, 2]` is in both.
    expect(meet('list<integer>', '!list<integer^3> & !list<string>')).not.toBe(
      'never'
    );
  });
});
