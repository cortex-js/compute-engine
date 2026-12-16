/**
 * CE-3086: a copy of a record with one field changed, `{...a, y: 5}`, has
 * the record type of `a` when `a` has a record type (a transparent alias
 * or a `record{…}` type), so a function with a parameter of that type
 * accepts the copy. Before, only a declared (nominal) record type gave the
 * copy a record type, and every other copy was a `dictionary<V>`.
 *
 * A dictionary has a finite number of entries, so `ListFrom` of a
 * dictionary-typed application keeps its element type: the computed entry
 * `{[k]: 1}` is a `dictionary<integer>`, not a `dictionary<any>`.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const PT =
  'type alias pt = record{x: real, y: real}\n' +
  'f(p: pt) = p.x + p.y\n' +
  'let a: pt = {x: 1, y: 2}\n';

describe('A COPY OF A RECORD WITH ONE FIELD CHANGED', () => {
  test('the witness: a copy of a value of an alias of a record type', () => {
    expect(run(PT + 'f({...a, y: 5})')).toBe('6');
  });

  test('a parameter of a record type', () => {
    expect(
      run(
        'f(p: record{x: real, y: real}) = p.x + p.y\n' +
          'g(q: record{x: real, y: real}) = f({...q, y: 5})\n' +
          'g({x: 1, y: 2})'
      )
    ).toBe('6');
  });

  test('a copy assigned to the variable it copies', () => {
    expect(run(PT + 'a = {...a, y: 7}\nf(a)')).toBe('8');
  });

  test('an optional field given a value', () => {
    expect(
      run(
        'type alias q = record{x: real, y: real?}\n' +
          'g(p: q) = p.x\nlet b: q = {x: 1}\ng({...b, y: 3})'
      )
    ).toBe('1');
  });

  test('a local made with a spread can be given a copy with more keys', () => {
    expect(run(PT + 'let o = {...a, y: 5}\no = {...o, z: 1}\no')).toBe(
      '{"x" -> 1, "y" -> 5, "z" -> 1}'
    );
  });

  test('a copy with a field of another type is refused', () => {
    expect(run(PT + 'f({...a, y: "s"})')).toMatch(/incompatible-type/);
  });

  test('a copy with one more field is refused', () => {
    expect(run(PT + 'f({...a, z: 5})')).toMatch(/incompatible-type/);
  });

  test('a computed key keeps the value type of the entry', () => {
    expect(
      run(
        'f(d: dictionary<integer>) = length(keys(d))\n' +
          'let k = "H"\nf({[k]: 1})'
      )
    ).toBe('1');
  });
});

describe('THE TYPE OF A MERGE', () => {
  const ce = new ComputeEngine();
  ce.declare('r', 'record{x: real, y: real}');
  ce.declare('d', 'dictionary<integer>');
  ce.declare('k', 'string');

  test.each([
    [
      [
        'DictionaryFrom',
        ['Join', ['ListFrom', 'r'], ['List', ['Tuple', "'y'", 5]]],
      ],
      'record{x: real, y: integer}',
    ],
    [
      [
        'DictionaryFrom',
        ['Join', ['ListFrom', 'd'], ['List', ['Tuple', "'y'", 5]]],
      ],
      'dictionary<integer>',
    ],
    [
      ['ListFrom', ['DictionaryFrom', ['List', ['Tuple', 'k', 1]]]],
      'list<tuple<string, integer>>',
    ],
    [
      [
        'DictionaryFrom',
        ['Join', ['ListFrom', ['DictionaryFrom', ['List', ['Tuple', 'k', 1]]]]],
      ],
      'dictionary<integer>',
    ],
  ])('%j', (json, type) => {
    expect(ce.box(json as any).type.toString()).toBe(type);
  });
});
