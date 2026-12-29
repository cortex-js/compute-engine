/**
 * `Counts(xs)`: a dictionary from each distinct element of a finite
 * collection to its number of occurrences, with the keys of `GroupBy`.
 */
import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

const value = (json: unknown) =>
  JSON.stringify(ce.box(json as any).evaluate().json);

const epsil = (source: string) =>
  JSON.stringify(executeEpsil(new ComputeEngine(), source).value?.json);

describe('Counts', () => {
  test('counts each string, in the order of first occurrence', () => {
    expect(value(['Counts', ['List', "'a'", "'b'", "'a'", "'c'", "'a'"]])).toBe(
      '{"dict":{"a":3,"b":1,"c":1}}'
    );
    expect(value(['Counts', ['List', "'b'", "'a'", "'b'"]])).toBe(
      '{"dict":{"b":2,"a":1}}'
    );
  });

  test('an empty collection gives an empty dictionary', () => {
    expect(value(['Counts', ['List']])).toBe('{"dict":{}}');
  });

  test('a number is keyed by its text, as by GroupBy', () => {
    expect(value(['Counts', ['List', 1, 2, 1, 0.5]])).toBe(
      '{"dict":{"1":2,"2":1,"0.5":1}}'
    );
    expect(
      value(['GroupBy', ['List', 1, 2, 1, 0.5], ['Function', 'x', 'x']])
    ).toBe('{"dict":{"1":[1,1],"2":[2],"0.5":[0.5]}}');
  });

  // As in every dictionary, a key that reads as a non-negative integer comes
  // first: `3` before `[1,2]`.
  test('a constant is keyed by its name, a list by its text', () => {
    expect(value(['Counts', ['List', 'Pi', 'ExponentialE', 'Pi']])).toBe(
      '{"dict":{"Pi":2,"ExponentialE":1}}'
    );
    expect(value(['Counts', ['List', ['List', 1, 2], ['List', 1, 2], 3]])).toBe(
      '{"dict":{"3":1,"[1,2]":2}}'
    );
  });

  test('the characters of a string are counted', () => {
    expect(value(['Counts', "'banana'"])).toBe('{"dict":{"b":1,"a":3,"n":2}}');
  });

  test('an infinite collection stays unevaluated, as for Tally', () => {
    expect(value(['Counts', ['Range', 1, 'PositiveInfinity']])).toBe(
      '["Counts",["Range",1,"PositiveInfinity"]]'
    );
  });

  test('a failed element is the value of the call', () => {
    const result = ce
      .box(['Counts', ['List', 1, ['Divide', 1, { str: 'a' }], 1]])
      .evaluate();
    expect(result.operator).toBe('Error');
  });

  test('the result type is a dictionary of integers', () => {
    expect(ce.box(['Counts', ['List', 1, 2]]).type.toString()).toBe(
      'dictionary<integer>'
    );
  });

  test('an operand that is not a collection is a type error', () => {
    expect(ce.box(['Counts', 5]).isValid).toBe(false);
  });

  test('Epsil spells it counts, and the result is read by key', () => {
    expect(epsil('counts(["a", "b", "a", "c", "a"])')).toBe(
      '{"dict":{"a":3,"b":1,"c":1}}'
    );
    expect(epsil('counts(["a", "b", "a"])["a"]')).toBe('2');
    expect(epsil('counts([])')).toBe('{"dict":{}}');
  });
});
