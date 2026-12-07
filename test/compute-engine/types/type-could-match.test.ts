import { ComputeEngine } from '../../../src/compute-engine';

/**
 * `BoxedType.couldMatch()` — "could a value of this type be a `target`?".
 *
 * The predicate for classifying a value by shape. `matches()` answers the
 * other question ("is EVERY value of this type a `target`"), which reports
 * `false` for a union whose members include exactly the shape asked about.
 */

const ce = new ComputeEngine();

const POINT_LIST = 'list<tuple<number, number>>';

describe('BoxedType.couldMatch', () => {
  it('distributes over a union nested inside a parameter', () => {
    // A heterogeneous list literal produces exactly this type.
    const t = ce.type('list<integer | tuple<integer, integer>>');
    expect(t.couldMatch(POINT_LIST)).toBe(true);

    // The witness: a value that inhabits both.
    const witness = ce.parse('[(1,2),(3,4)]').type;
    expect(witness.matches(t)).toBe(true);
    expect(witness.matches(POINT_LIST)).toBe(true);
  });
});
