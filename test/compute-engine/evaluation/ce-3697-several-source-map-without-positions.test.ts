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

// CE-3895: the type of the source does not show that it has no positions, so
// the source is refused by its value. The `Map` read the set in the order that
// it stores its elements: the witness was `[2,4,6]`.
describe('A SET HELD BY A VARIABLE OF TYPE COLLECTION', () => {
  const C = 'let c: collection<integer> = set(1, 2, 3)\n';
  const M = 'map((a, b) => a + b, c, [1, 2, 3])';
  const ERROR = refused('set<integer>', 'Set(1, 2, 3)');

  test('the witness', () => {
    expect(run(C + M)).toBe(ERROR);
  });

  test('zip gives the same error', () => {
    expect(run(C + 'zip(c, [1, 2, 3])')).toBe(ERROR);
  });

  test('the first elements of the witness', () => {
    expect(run(C + `take(${M}, 2)`)).toBe(`Take(${ERROR}, 2)`);
  });

  test.each([
    'map((a, b) => a + b, [1, 2, 3], c)',
    'map((a, b, d) => a + b + d, [1, 2], [3, 4], c)',
    `length(${M})`,
    `(${M})[1]`,
    `listFrom(${M})`,
    `[x for x in ${M}]`,
    `1 + ${M}`,
    `function g(x) { map((a, b) => a + b, x, [1, 2, 3]) }\ng(c)`,
  ])('%s', (source) => {
    expect(run(C + source)).toBe(ERROR);
  });

  test('the error names the position of the set', () => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      C + 'let m = map((a, b) => a + b, [1, 2, 3], c)\nm'
    );
    expect(JSON.stringify(diagnostics[0].message)).toContain(
      'in Map argument 3'
    );
  });

  test('a dictionary held by a variable of type any', () => {
    expect(
      run('let c: any = {a: 1, b: 2}\nmap((a, b) => b, c, [1, 2])')
    ).toContain('Error(ErrorCode("incompatible-type", "indexed_collection"');
  });

  test('a filter of the set', () => {
    expect(
      run(C + 'map((a, b) => a + b, filter(c, (x) => x > 1), [1, 2, 3])')
    ).toContain('Error(ErrorCode("incompatible-type", "indexed_collection"');
  });

  // The sum was 12, and the nested form, whose levels are walked as one
  // loop, was 15.
  test('a reader of the unevaluated map does not pair the elements', () => {
    expect(run(C + `sum(${M})`)).toBe('sum(Map((a, b) => a + b, c, [1,2,3]))');
    expect(run(C + `sum(map((x) => x + 1, ${M}))`)).toBe(
      'sum(Map((x) => x + 1, Map((a, b) => a + b, c, [1,2,3])))'
    );
  });

  test('the properties of the unevaluated map', async () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'collection<integer>');
    ce.assign('c', ce.box(['Set', 1, 2, 3]));
    const add = ['Function', ['Add', 'a', 'b'], 'a', 'b'];
    const m = ce.box(['Map', add, 'c', ['List', 1, 2, 3]] as any);
    expect(m.isValid).toBe(true);
    expect(m.count).toBeUndefined();
    expect(m.isEmptyCollection).toBeUndefined();
    expect(m.isFiniteCollection).toBeUndefined();
    expect(m.isEnumerableCollection).toBe(false);
    expect([...m.each()]).toEqual([]);
    const outer = ce.box(['Map', ['Function', ['Add', 'x', 1], 'x'], m] as any);
    expect([...outer.each()]).toEqual([]);
    expect(m.N().toString()).toBe(ERROR);
    expect((await m.evaluateAsync()).toString()).toBe(ERROR);
    // The same expression has a value when the variable holds a list.
    ce.assign('c', ce.box(['List', 4, 5, 6]));
    expect(m.evaluate().toString()).toBe('[5,7,9]');
    expect([...outer.each()].map(String)).toEqual(['6', '8', '10']);
  });

  test('an asynchronous function', async () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'collection<integer>');
    ce.assign('c', ce.box(['Set', 1, 2, 3]));
    ce.declare('Later', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => x,
    });
    const later = ['Function', ['Later', ['Add', 'a', 'b']], 'a', 'b'];
    const m = ['Map', later, 'c', ['List', 1, 2, 3]];
    expect((await ce.box(m as any).evaluateAsync()).toString()).toBe(ERROR);
    expect((await ce.box(['Sum', m] as any).evaluateAsync()).operator).toBe(
      'Sum'
    );
  });

  test('a map over the set alone keeps its value', () => {
    expect(run(C + 'map((e) => e + 1, c)')).toBe('Set(2, 3, 4)');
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
