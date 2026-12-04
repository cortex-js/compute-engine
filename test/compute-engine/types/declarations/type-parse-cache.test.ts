import { ComputeEngine } from '../../../../src/compute-engine';

// `parseType` memoizes a string that names a declared type
// (`(integer_partition) -> number`) in a cache whose entries record the value
// each name resolved to. These tests check that an entry is served only while
// the resolver still answers the same, and never leaks one resolver's records
// into another's parse. GitHub issue #453.

describe('PARSE CACHE FOR STRINGS THAT NAME A DECLARED TYPE', () => {
  test('each engine resolves a shared type name to its own record', () => {
    const ce1 = new ComputeEngine();
    const ce2 = new ComputeEngine();
    ce1.declareType('i453_p', 'list<integer>', { alias: true });
    ce2.declareType('i453_p', 'list<string>', { alias: true });
    ce1.declare('i453F', { signature: '(i453_p) -> number' });
    ce2.declare('i453F', { signature: '(i453_p) -> number' });
    const ints = ['List', 1, 2];
    const strs = ['List', { str: 'a' }];
    expect(ce1.box(['i453F', ints]).isValid).toBe(true);
    expect(ce1.box(['i453F', strs]).isValid).toBe(false);
    expect(ce2.box(['i453F', ints]).isValid).toBe(false);
    expect(ce2.box(['i453F', strs]).isValid).toBe(true);
  });
});
