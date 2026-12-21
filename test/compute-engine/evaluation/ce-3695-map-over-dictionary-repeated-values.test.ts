/**
 * CE-3695: the materialization of a collection without positions that is
 * not a set (the `Map` of a dictionary) built a `Set` of the elements of its
 * walk, and a `Set` keeps one copy of each element. `map((e) => 1, d)` over a
 * dictionary of three entries printed as `Set(1)`, although its length was 3,
 * its list `[1,1,1]` and its sum 3. Such a view now keeps its lazy form when
 * its walk gives an element more than once.
 */
import { ComputeEngine } from '../../../src/compute-engine.js';
import { executeEpsil } from '../../../src/epsil/execute-epsil.js';

// The engine of the MathJSON cases. An Epsil run changes how its engine
// prints, so each run has an engine of its own.
const ce = new ComputeEngine();

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const D = { dict: { a: 1, b: 6, e: 8 } };

describe('A MAP OVER A DICTIONARY THAT GIVES A VALUE MORE THAN ONCE', () => {
  test('the witness', () => {
    expect(
      run(
        'let d = {a: 1, b: 6, e: 8}\n(map((e) => 1, d), length(map((e) => 1, d)), listFrom(map((e) => 1, d)), sum(map((e) => 1, d)))'
      )
    ).toBe('(Map((e) => 1, d), 3, [1,1,1], 3)');
  });

  test('the value of the last statement shows the Map', () => {
    expect(run('let d = {a: 1, b: 6, e: 8}\nmap((e) => 1, d)')).toBe(
      'Map((e) => 1, d)'
    );
  });

  test('the materialization keeps the lazy form', () => {
    const m = ce.box(['Map', ['Function', 1, 'e'], D]);
    expect(m.count).toBe(3);
    expect(m.evaluate({ materialization: true }).json).toEqual(m.json);
    expect(m.evaluate({ materialization: [5, 5] }).json).toEqual(m.json);
    expect(m.toString()).toBe('Map((e) => 1, {"a" -> 1, "b" -> 6, "e" -> 8})');
  });

  test('two of three entries with the same value', () => {
    const m = ce.box([
      'Map',
      ['Function', ['At', 'e', 2], 'e'],
      { dict: { a: 1, b: 1, e: 8 } },
    ]);
    expect(m.evaluate({ materialization: true }).operator).toBe('Map');
  });

  test('a Map over a dictionary with distinct values is a Set', () => {
    const m = ce.box(['Map', ['Function', ['At', 'e', 2], 'e'], D]);
    expect(m.evaluate({ materialization: true }).toString()).toBe(
      'Set(1, 6, 8)'
    );
  });

  test('a Map over a set keeps one copy of each value', () => {
    const m = ce.box(['Map', ['Function', 1, 'e'], ['Set', 1, 2, 3]]);
    expect(m.count).toBe(1);
    expect(m.evaluate({ materialization: true }).toString()).toBe('Set(1)');
    expect(m.toString()).toBe('Set(1)');
  });

  test('a Map over a set held by a symbol of type collection', () => {
    const ce2 = new ComputeEngine();
    ce2.declare('c', 'collection<integer>');
    ce2.assign('c', ce2.box(['Set', 1, 2, 3]));
    const m = ce2.box(['Map', ['Function', 1, 'e'], 'c']);
    expect(m.count).toBe(1);
    expect(m.evaluate({ materialization: true }).toString()).toBe('Set(1)');
  });

  test('a Map over an infinite set shows its preview', () => {
    const m = ce.box([
      'Map',
      ['Function', ['Mod', 'e', 2], 'e'],
      'PositiveIntegers',
    ]);
    expect(m.toString()).toBe('Set(1, 0, ...)');
  });
});
