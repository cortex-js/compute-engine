import { BoxedType } from '../../../src/common/type/boxed-type';
import { isSubtype } from '../../../src/common/type/subtype';

/**
 * `BoxedType.isDisjointFrom()` — the "do these two types share any value"
 * predicate. Consumers reach for `matches()` for this and get the wrong
 * answer, because `matches()` is subtyping (`this <: other`), not overlap.
 */

describe('BoxedType.isDisjointFrom', () => {
  it('reports overlap that subtyping misses in both directions', () => {
    const a = new BoxedType('integer | string');
    const b = new BoxedType('integer | boolean');
    // Neither contains the other...
    expect(a.matches(b)).toBe(false);
    expect(b.matches(a)).toBe(false);
    // ...yet they share `integer`.
    expect(a.isDisjointFrom(b)).toBe(false);
  });

  it('is symmetric', () => {
    const pairs: [string, string][] = [
      ['integer | string', 'integer | boolean'],
      ['integer', 'string'],
      ['integer', 'number'],
      ['integer<0..10>', 'integer<20..30>'],
      ['nothing', 'integer'],
    ];
    for (const [a, b] of pairs)
      expect(new BoxedType(a).isDisjointFrom(new BoxedType(b))).toBe(
        new BoxedType(b).isDisjointFrom(new BoxedType(a))
      );
  });

  it('proves disjointness for unrelated primitives', () => {
    expect(new BoxedType('integer').isDisjointFrom('string')).toBe(true);
    expect(new BoxedType('boolean').isDisjointFrom('real')).toBe(true);
  });

  it('does not claim disjointness when one type contains the other', () => {
    expect(new BoxedType('integer').isDisjointFrom('number')).toBe(false);
    expect(new BoxedType('real').isDisjointFrom('complex')).toBe(false);
    expect(new BoxedType('list<integer>').isDisjointFrom('list<number>')).toBe(false);
  });

  it('distributes over unions (disjoint iff every member is)', () => {
    // No member of the union meets `boolean`.
    expect(new BoxedType('integer | string').isDisjointFrom('boolean')).toBe(true);
    expect(
      new BoxedType('integer | string').isDisjointFrom('boolean | nothing')
    ).toBe(true);
    // One member does.
    expect(new BoxedType('integer | string').isDisjointFrom('boolean | real')).toBe(
      false
    );
  });

  it('compares numeric ranges by their intervals', () => {
    expect(new BoxedType('integer<0..10>').isDisjointFrom('integer<20..30>')).toBe(
      true
    );
    expect(new BoxedType('integer<0..10>').isDisjointFrom('integer<5..30>')).toBe(
      false
    );
  });

  it('treats `never` as disjoint from everything and `unknown` from nothing', () => {
    expect(new BoxedType('never').isDisjointFrom('integer')).toBe(true);
    expect(new BoxedType('never').isDisjointFrom('unknown')).toBe(true);
    // An undeclared symbol is `unknown`: it may hold any value, so it is never
    // provably disjoint. Consumers dispatching on overlap must special-case it.
    expect(new BoxedType('unknown').isDisjointFrom('integer')).toBe(false);
    expect(new BoxedType('any').isDisjointFrom('integer')).toBe(false);
  });

  it('accepts a Type, a TypeString or a BoxedType', () => {
    const t = new BoxedType('integer');
    expect(t.isDisjointFrom('string')).toBe(true);
    expect(t.isDisjointFrom(new BoxedType('string'))).toBe(true);
    expect(t.isDisjointFrom(new BoxedType('string').type)).toBe(true);
  });

  it('throws on a target that is not a valid type', () => {
    expect(() => new BoxedType('integer').isDisjointFrom('bogus~~')).toThrow();
  });

  it('separates types by their primitive category', () => {
    // Composite vs. primitive.
    expect(new BoxedType('list<integer>').isDisjointFrom('string')).toBe(true);
    expect(new BoxedType('(number)->number').isDisjointFrom('integer')).toBe(true);
    // Sibling composite categories: no value is both.
    expect(
      new BoxedType('tuple<number, number>')
        .isDisjointFrom('list<tuple<number, number>>')
    ).toBe(true);
    expect(new BoxedType('set<integer>').isDisjointFrom('list<integer>')).toBe(true);
    // `record` is NOT a sibling of `dictionary` — it is its named-shape
    // SUBTYPE (the documented hierarchy nests record under dictionary, and a
    // record value IS a dictionary value): not disjoint. An earlier pin here
    // claimed disjointness; it was added in a batch of sibling-composite
    // examples and contradicted both the type-hierarchy doc and the runtime,
    // which handles record in every dictionary-kind branch.
    expect(
      new BoxedType('record{red: integer}').isDisjointFrom('dictionary<integer>')
    ).toBe(false);
    // The unit types are distinct from each other and from everything else.
    expect(new BoxedType('nothing').isDisjointFrom('missing')).toBe(true);
    expect(new BoxedType('nothing').isDisjointFrom('boolean')).toBe(true);
  });

  it('does not separate a narrow category from a broad one that contains it', () => {
    // The lattice places the broad buckets above the narrow ones, so these
    // meet rather than answering "disjoint".
    expect(new BoxedType('list<integer>').isDisjointFrom('collection')).toBe(false);
    expect(new BoxedType('integer').isDisjointFrom('value')).toBe(false);
    expect(new BoxedType('integer').isDisjointFrom('scalar')).toBe(false);
    expect(new BoxedType('list<integer>').isDisjointFrom('expression')).toBe(false);
    // `broadcastable<T>` is `T | indexed_collection<T>` — it spans two
    // categories, so no category conclusion is drawn about it.
    expect(
      new BoxedType('broadcastable<number>').isDisjointFrom('list<number>')
    ).toBe(false);
    expect(new BoxedType('broadcastable<number>').isDisjointFrom('number')).toBe(
      false
    );
  });

  it('reaches a unit type nested inside a union', () => {
    // Regression: the `nothing`/`missing` short-circuit compared a string
    // against a composite `Type` object and claimed disjointness here. The
    // value `Nothing` inhabits both sides.
    expect(new BoxedType('nothing').isDisjointFrom('boolean | nothing')).toBe(false);
    expect(new BoxedType('missing').isDisjointFrom('boolean | missing')).toBe(false);
    expect(new BoxedType('nothing').isDisjointFrom('boolean | missing')).toBe(true);
    expect(isSubtype('nothing', '!(boolean | nothing)')).toBe(false);
  });

  // A tuple value has exactly as many components as its type, and no empty
  // value inhabits two tuple types of different lengths, so tuples are
  // separated by length and by a pair of disjoint components. A component
  // that admits `nothing` still occupies its tuple position.
  it('separates tuple types by length and by component', () => {
    expect(
      new BoxedType('tuple<boolean>').isDisjointFrom('tuple<number, number>')
    ).toBe(true);
    expect(new BoxedType('tuple<boolean>').isDisjointFrom('tuple<number>')).toBe(
      true
    );
    expect(
      new BoxedType('tuple<string, integer>').isDisjointFrom('tuple<number, number>')
    ).toBe(true);
    expect(
      new BoxedType('tuple<real, real>').isDisjointFrom('tuple<integer, number>')
    ).toBe(false);
    expect(
      new BoxedType('tuple<number | boolean>').isDisjointFrom('tuple<boolean>')
    ).toBe(false);
    expect(
      new BoxedType('tuple<integer, integer | nothing>')
        .isDisjointFrom('tuple<integer>')
    ).toBe(true);
  });

  // Records are closed, so a key that one side requires must be a field of the
  // other, with a type that shares a value with its own.
  it('separates record types by key and by field type', () => {
    const disjoint = (a: string, b: string) => {
      const answer = new BoxedType(a).isDisjointFrom(b);
      expect(new BoxedType(b).isDisjointFrom(a)).toBe(answer);
      return answer;
    };
    expect(disjoint('record{n: integer}', 'record{n: string}')).toBe(true);
    expect(disjoint('record{n: integer}', 'record{m: integer}')).toBe(true);
    expect(disjoint('record{n: integer}', 'record{n: integer, m: string}')).toBe(
      true
    );
    // One side requires the key that the other makes optional.
    expect(disjoint('record{n: integer?}', 'record{n: string}')).toBe(true);
    // `n` can be left out on both sides.
    expect(disjoint('record{n: integer?}', 'record{n: string?}')).toBe(false);
    expect(disjoint('record{n: integer}', 'record{n: integer, m: string?}')).toBe(
      false
    );
    expect(disjoint('record{n: integer | string}', 'record{n: string | boolean}')).toBe(
      false
    );
    // The empty list is a value of both field types.
    expect(disjoint('record{n: list<integer>}', 'record{n: list<string>}')).toBe(
      false
    );
    expect(disjoint('record{n: unknown}', 'record{n: string}')).toBe(false);
    // A store accepts `Missing` at every field.
    expect(disjoint('record{n: missing}', 'record{n: integer}')).toBe(false);
    expect(disjoint('record{n: missing | string}', 'record{n: integer}')).toBe(
      false
    );
    expect(
      disjoint('record{n: tuple<integer, missing>}', 'record{n: tuple<integer, integer>}')
    ).toBe(false);
    // A name of `Object.prototype` is an ordinary key.
    expect(disjoint('record{toString: string}', 'record{n: string}')).toBe(true);
  });

  // Two same-category composites whose parameters cannot coincide are NOT
  // disjoint: the empty list is a value of both (`list<never>` is a subtype
  // of both), and `couldMatch()` says so too. A fixed-length list is never
  // empty, so `couldMatch()` refutes that pair.
  it('is not disjoint for same-category composites with disjoint parameters', () => {
    expect(new BoxedType('list<integer>').isDisjointFrom('list<string>')).toBe(false);
    expect(new BoxedType('list<integer>').couldMatch('list<string>')).toBe(true);
    expect(new BoxedType('list<integer^2>').couldMatch('list<string^2>')).toBe(false);
    expect(isSubtype('list<never>', 'list<integer>')).toBe(true);
    expect(isSubtype('list<never>', 'list<string>')).toBe(true);
  });
});

describe('union distribution reaches negation subtyping', () => {
  it('a union is a subtype of !B when no member meets B', () => {
    expect(isSubtype('integer | boolean', '!string')).toBe(true);
    expect(isSubtype('integer | string', '!string')).toBe(false);
  });
});

describe('negations and intersections in disjointness', () => {
  it('a negation is disjoint from the very type it excludes', () => {
    // `!T` excludes `T` by construction, but neither side is a subtype of the
    // other, so the subtype-based overlap test cannot see it; the negation
    // rule answers by containment instead (`other <: T`).
    expect(new BoxedType('!integer').isDisjointFrom('integer')).toBe(true);
    expect(new BoxedType('integer').isDisjointFrom('!integer')).toBe(true);
    // Containment, not overlap: every `integer` is a `number`, so `!number`
    // has no integers either.
    expect(new BoxedType('!number').isDisjointFrom('integer')).toBe(true);
  });

  it('stays conservative on a partial overlap and on two negations', () => {
    // `imaginary` is a `number` outside `integer`, so the pair shares values.
    expect(new BoxedType('!integer').isDisjointFrom('number')).toBe(false);
    // `boolean` is outside both `integer` and `string`.
    expect(new BoxedType('!integer').isDisjointFrom('!string')).toBe(false);
  });

  it('an intersection is disjoint as soon as any member is', () => {
    // The intersection's inhabitants live inside every member, so one
    // disjoint member leaves them nowhere to overlap the other side.
    expect(new BoxedType('!integer & number').isDisjointFrom('integer')).toBe(true);
    expect(new BoxedType('integer & real').isDisjointFrom('string')).toBe(true);
    // ...but a shared inhabitant keeps the conservative answer.
    expect(new BoxedType('!integer & number').isDisjointFrom('number')).toBe(false);
  });

  it('makes an intersection a subtype of its own negation member', () => {
    // `X <: !B` is decided by disjointness, so before the two rules above an
    // intersection carrying a negation was not a subtype of that member.
    expect(isSubtype('!integer & number', '!integer')).toBe(true);
    expect(isSubtype('!integer & number', 'number')).toBe(true);
    expect(isSubtype('imaginary', '!integer & number')).toBe(true);
    expect(isSubtype('integer', '!integer & number')).toBe(false);
  });
});
