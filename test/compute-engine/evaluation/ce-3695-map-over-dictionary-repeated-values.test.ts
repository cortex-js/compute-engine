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
    const mod = (n: number) =>
      ce.box(['Map', ['Function', ['Mod', 'e', n], 'e'], 'PositiveIntegers']);
    expect(mod(7).toString()).toBe('Set(1, 2, 3, 4, 5, ...)');
    // The walk finds two elements and then only duplicates: the set shows as
    // written (CE-3998).
    expect(mod(2).toString()).toBe('Map((e) => mod(e, 2), "PositiveIntegers")');
  });
});

/**
 * CE-3893: a `Map` over a dictionary held by a name whose type admits several
 * kinds of collection was read as a set, so its count, its walk and its value
 * kept one copy of each result.
 */
describe('CE-3893: A MAP OVER A DICTIONARY HELD BY A NAME OF A GENERAL TYPE', () => {
  const ONE = ['Function', 1, 'x'];

  function engineWith(type: string, value: any): ComputeEngine {
    const ce = new ComputeEngine();
    ce.declare('t', type);
    ce.assign('t', ce.box(value));
    return ce;
  }

  test('the witness', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'collection');
    ce.assign('t', ce.box({ dict: { a: 1, b: 6, e: 8 } }));
    expect(
      ce
        .box(['Map', ['Function', 1, 'x'], 't'])
        .evaluate()
        .toString()
    ).toBe('Map((x) => 1, t)');
    expect(
      ce
        .box(['Length', ['Map', ['Function', 1, 'x'], 't']])
        .evaluate()
        .toString()
    ).toBe('3');
    expect(
      ce
        .box(['Sum', ['Map', ['Function', 1, 'x'], 't']])
        .evaluate()
        .toString()
    ).toBe('3');
    expect(
      ce
        .box(['ListFrom', ['Map', ['Function', 1, 'x'], 't']])
        .evaluate()
        .toString()
    ).toBe('[1,1,1]');
  });

  test.each(['any', 'collection<any>', 'set<any> | dictionary<any>'])(
    'the type %s',
    (type) => {
      const ce = engineWith(type, D);
      const m = ce.box(['Map', ONE, 't']);
      expect(m.count).toBe(3);
      expect(ce.box(['ListFrom', m]).evaluate().toString()).toBe('[1,1,1]');
      expect(m.evaluate({ materialization: true }).toString()).toBe(
        'Map((x) => 1, t)'
      );
    }
  );

  test('the asynchronous route', async () => {
    const ce = engineWith('collection', D);
    const m = ['Map', ONE, 't'];
    expect((await ce.box(['Length', m]).evaluateAsync()).toString()).toBe('3');
    expect((await ce.box(['ListFrom', m]).evaluateAsync()).toString()).toBe(
      '[1,1,1]'
    );
  });

  test('a name that holds a name that holds the dictionary', () => {
    const ce = engineWith('collection', D);
    ce.declare('s', 'collection');
    ce.assign('s', ce.box('t'));
    expect(
      ce
        .box(['Sum', ['Map', ONE, 's']])
        .evaluate()
        .toString()
    ).toBe('3');
  });

  test('the kind follows the value of a later assignment', () => {
    const ce = engineWith('collection', ['Set', 1, 2, 3]);
    const m = ce.box(['Map', ONE, 't']);
    expect(m.count).toBe(1);
    expect(m.evaluate().toString()).toBe('Set(1)');
    ce.assign('t', ce.box(['List', 1, 2, 3]));
    expect(m.evaluate().toString()).toBe('[1,1,1]');
    ce.assign('t', ce.box(D));
    expect(m.count).toBe(3);
    expect(m.evaluate().toString()).toBe('Map((x) => 1, t)');
  });

  test('another view over the Map, also over the dictionary literal', () => {
    const ce = engineWith('collection', D);
    for (const source of [D, 't'] as any[]) {
      const m = ['Map', ONE, source] as any;
      const read = (op: any[]) =>
        ce
          .box(['ListFrom', op] as any)
          .evaluate()
          .toString();
      expect(read(['Map', ['Function', 2, 'x'], m])).toBe('[2,2,2]');
      expect(read(['Join', m, ['List', 1]])).toBe('[1,1,1,1]');
      expect(read(['Append', m, 1])).toBe('[1,1,1,1]');
      // A set operand makes the join a set.
      expect(read(['Join', m, ['Set', 5]])).toBe('[1,5]');
      expect(read(['Dedup', m])).toBe('[1]');
    }
  });

  test('two views that share one operand', () => {
    const ce = engineWith('collection', D);
    ce.declare('v', 'collection');
    ce.assign('v', ce.box(['Map', ONE, 't']));
    const m = ce.box([
      'Map',
      ['Function', 2, 'x'],
      [
        'Join',
        ['Map', ['Function', 1, 'x'], 'v'],
        ['Map', ['Function', 3, 'x'], 'v'],
      ],
    ]);
    expect(m.count).toBe(6);
    expect(ce.box(['ListFrom', m]).evaluate().toString()).toBe('[2,2,2,2,2,2]');
  });

  test('a comparison with a set is not decided, as for the literal', () => {
    const ce = engineWith('collection', D);
    for (const source of [D, 't'] as any[]) {
      const m = ['Map', ONE, source] as any;
      expect(ce.box(['Equal', m, ['Set', 1]]).evaluate().operator).toBe(
        'Equal'
      );
      expect(
        ce
          .box(['Equal', m, ['List', 1, 1, 1]])
          .evaluate()
          .toString()
      ).toBe('True');
    }
  });

  test('two names that hold Maps over each other end', () => {
    const ce = new ComputeEngine();
    ce.declare('a', 'collection');
    ce.declare('b', 'collection');
    ce.assign('a', ce.box(['Map', ONE, 'b']));
    ce.assign('b', ce.box(['Map', ONE, 'a']));
    expect(ce.box(['Length', 'a']).evaluate().operator).toBe('Length');
  });
});
