/**
 * CE-3697: a `Map` with several sources pairs their elements by position
 * (`Map(f, xs, ys) = [f(x1, y1), f(x2, y2), …]`). A source without
 * positions (a dictionary, a set) was admitted, and the `Map` was typed
 * `indexed_collection<…>`, so a read by position of it found no element:
 * `take(map((k, v) => v, d, d), 1)` gave `[]`, with no error. Such a source
 * is now refused with the `incompatible-type` error, as `Zip` refuses it.
 */
import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const D = 'let d = {a: 1, b: 6, e: 8}\n';
const S = 'let s = set(1, 2, 3)\n';

const refused = (type: string, operand: string) =>
  `Error(ErrorCode("incompatible-type", "indexed_collection", "${type}"), ${operand})`;

describe('A MAP WITH SEVERAL SOURCES, ONE WITHOUT POSITIONS', () => {
  test('the witness', () => {
    expect(run(D + 'take(map((k, v) => v, d, d), 1)')).toBe(
      `Take(Map((k, v) => v, ${refused('dictionary<number>', 'd')}, ${refused('dictionary<number>', 'd')}), 1)`
    );
  });

  test('the witness is reported at the dictionary, as by zip', () => {
    const engine = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      engine,
      D + 'take(map((k, v) => v, d, d), 1)'
    );
    const zip = executeEpsil(new ComputeEngine(), D + 'zip(d, [1, 2, 3])');
    const text =
      'expected `indexed_collection`, got `dictionary<number>` at `d`';
    expect(JSON.stringify(diagnostics[0].message)).toContain(text);
    expect(JSON.stringify(zip.diagnostics[0].message)).toContain(text);
  });

  test('a dictionary and a list', () => {
    expect(run(D + 'map((k, v) => v, d, [1, 2, 3])')).toBe(
      refused('dictionary<number>', 'd')
    );
  });

  test('a list and a set', () => {
    expect(run(S + 'map((a, b) => a + b, [1, 2, 3], s)')).toBe(
      refused('set<number>', 's')
    );
  });

  test('a record', () => {
    const ce = new ComputeEngine();
    ce.declare('rec', 'record{a: integer}');
    const m = ce.box(['Map', ['Function', 'b', 'a', 'b'], 'rec', ['List', 1]]);
    expect(m.isValid).toBe(false);
    expect(m.evaluate().toString()).toContain(
      'Error(ErrorCode("incompatible-type", "indexed_collection", "record{a: integer}")'
    );
  });

  test('a set literal', () => {
    const ce = new ComputeEngine();
    const m = ce.box([
      'Map',
      ['Function', 'b', 'a', 'b'],
      ['Set', 1, 2],
      ['List', 3, 4],
    ]);
    expect(m.isValid).toBe(false);
    expect(m.evaluate().toString()).toBe(refused('set<integer>', 'Set(1, 2)'));
  });
});

describe('A MAP THAT KEEPS ITS VALUE', () => {
  test('one dictionary', () => {
    expect(run(D + 'listFrom(map((e) => e, d))')).toBe(
      '[("a", 1),("b", 6),("e", 8)]'
    );
  });

  test('one set', () => {
    expect(run(S + 'map((e) => e, s)')).toBe('Set(1, 2, 3)');
  });

  test('two lists', () => {
    expect(run('take(map((a, b) => a + b, [1, 2, 3], [4, 5, 6]), 2)')).toBe(
      '[5,7]'
    );
  });

  test('a string and a list', () => {
    expect(run('map((a, b) => [a, b], "ab", [1, 2])')).toBe(
      '[["a",1],["b",2]]'
    );
  });

  test('a range and a list', () => {
    expect(run('map((a, b) => a + b, 1..3, [1, 2, 3])')).toBe('[2,4,6]');
  });

  test('a list held by a variable of type collection', () => {
    expect(
      run(
        'let c: collection<integer> = [1, 2, 3]\ntake(map((a, b) => a + b, c, [1, 2, 3]), 2)'
      )
    ).toBe('[2,4]');
  });
});
