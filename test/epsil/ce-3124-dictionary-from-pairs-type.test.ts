/**
 * CE-3124: `DictionaryFrom` of a collection of (key, value) pairs whose key
 * is a string or a character has the type `dictionary<V>`, with `V` the type
 * of the values, not the bare `dictionary`. A dictionary comprehension lowers
 * to such a `DictionaryFrom`, so its value is accepted by a parameter of its
 * dictionary type. Before, the bare `dictionary` was refused by a parameter
 * declared `dictionary<V>`.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string {
  const result = executeEpsil(new ComputeEngine(), source);
  expect(result.diagnostics).toEqual([]);
  return result.value.toString();
}

function refusal(source: string): unknown[] {
  return executeEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.code === 'incompatible-type')
    .map((d) => d.args);
}

describe('A DICTIONARY BUILT FROM PAIRS AT A DICTIONARY PARAMETER', () => {
  test('the witness: a comprehension in a variable', () => {
    expect(
      run(
        'f(d: dictionary<list<integer>>) = length(keys(d))\n' +
          'let d = {"k{i}": [i, i + 1] for i in 1..3}\n' +
          'f(d)'
      )
    ).toBe('3');
  });

  test('a comprehension as the argument', () => {
    expect(
      run(
        'f(d: dictionary<list<integer>>) = length(keys(d))\n' +
          'f({"k{i}": [i, i + 1] for i in 1..3})'
      )
    ).toBe('3');
  });

  test('a comprehension with a condition', () => {
    expect(
      run(
        'f(d: dictionary<integer>) = length(keys(d))\n' +
          'f({"k{i}": i for i in 1..5 if i != 2})'
      )
    ).toBe('4');
  });

  test('a filtered list of the entries of a dictionary', () => {
    expect(
      run(
        'f(d: dictionary<number>) = length(keys(d))\n' +
          'f(dictionaryFrom(filter(listFrom({a: 1, b: 0}), kv => kv[2] != 0)))'
      )
    ).toBe('1');
  });

  test('a character key', () => {
    expect(
      run(
        'f(d: dictionary<integer>) = length(keys(d))\n' +
          'f({c: 1 for c in characters("aba")})'
      )
    ).toBe('2');
  });

  test('a parameter of another value type refuses the comprehension', () => {
    expect(
      refusal(
        'f(d: dictionary<string>) = length(keys(d))\n' +
          'f({"k{i}": i for i in 1..3})'
      )
    ).toEqual([['dictionary<string>', 'dictionary<integer>']]);
  });
});

describe('THE TYPE OF DICTIONARYFROM OF PAIRS', () => {
  const ce = new ComputeEngine();
  ce.declare('ps', 'list<tuple<string, integer>>');
  ce.declare('cs', 'list<tuple<character, real>>');
  ce.declare('us', 'list<tuple<string | character, integer>>');
  ce.declare('ns', 'list<tuple<integer, integer>>');
  ce.declare('ts', 'list<tuple<string, integer, integer>>');

  test.each([
    ['ps', 'dictionary<integer>'],
    ['cs', 'dictionary<real>'],
    ['us', 'dictionary<integer>'],
    // A key that is not a string is refused when the dictionary is built.
    ['ns', 'dictionary'],
    // An element that is not a pair is refused when the dictionary is built.
    ['ts', 'dictionary'],
  ])('DictionaryFrom(%s)', (name, type) => {
    expect(ce.box(['DictionaryFrom', name]).type.toString()).toBe(type);
  });

  test('a comprehension of pairs', () => {
    const expr = ce.box([
      'DictionaryFrom',
      [
        'Comprehension',
        ['Tuple', ['String', "'k'", 'i'], ['List', 'i', ['Add', 'i', 1]]],
        ['Element', 'i', ['Range', 1, 3]],
      ],
    ]);
    expect(expr.type.toString()).toBe('dictionary<vector<integer^2>>');
  });

  test('a merge of literal pairs and a comprehension of pairs', () => {
    const expr = ce.box([
      'DictionaryFrom',
      [
        'Join',
        ['List', ['Tuple', "'a'", 1]],
        [
          'Comprehension',
          ['Tuple', ['String', "'k'", 'i'], "'s'"],
          ['Element', 'i', ['Range', 1, 3]],
        ],
      ],
    ]);
    expect(expr.type.toString()).toBe('dictionary<integer | string>');
  });
});
