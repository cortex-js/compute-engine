import { ComputeEngine } from '../../../src/compute-engine.js';
import { shadowedLibraryNames } from '../../../src/compute-engine/library-shadowing.js';
import { ScopeBindings } from '../../../src/compute-engine/scope-bindings.js';

//
// The bindings of the global scope keep the set of their names that the
// library binds too, so a derivative, an integral, a limit or a series does
// not read every name of the program to find the shadowed library names
// (CE-3883).
//

/** Count the names that an iteration over `bindings` reads, from now on. */
function countReads(bindings: Map<string, unknown>): () => number {
  let reads = 0;
  function counted<T>(iterate: () => MapIterator<T>) {
    return function* () {
      for (const x of iterate()) {
        reads += 1;
        yield x;
      }
    };
  }
  const keys = bindings.keys.bind(bindings);
  const values = bindings.values.bind(bindings);
  const entries = bindings.entries.bind(bindings);
  Object.assign(bindings, {
    keys: counted(keys),
    values: counted(values),
    entries: counted(entries),
    [Symbol.iterator]: counted(entries),
    forEach: (f: (value: unknown, key: string) => void) => {
      for (const [key, value] of counted(entries)()) f(value, key);
    },
  });
  return () => reads;
}

const shadowed = (ce: ComputeEngine) => [
  ...shadowedLibraryNames(ce as never),
];

describe('CE-3883: calculus in a program with thousands of names', () => {
  const ce = new ComputeEngine();
  for (let i = 0; i < 3000; i++) ce.declare(`user_${i}`, 'real');

  test.each([
    ['D(x^2, x)', ['D', ['Power', 'x', 2], 'x'], '2x'],
    [
      'an integral',
      ['Integrate', ['Multiply', 'x', ['Exp', 'x']], 'x'],
      'x * e^x - e^x',
    ],
    ['a limit', ['Limit', ['Divide', ['Sin', 'x'], 'x'], 'x', 0], '1'],
    [
      'a series',
      ['Series', ['Sin', 'x'], 'x'],
      'x - 1/6 * x^3 + 1/120 * x^5 + BigO(x^7)',
    ],
  ])('%s does not read the names of the program', (_, json, expected) => {
    const expr = ce.box(json as never);
    // The first evaluation reads the names once.
    expect(expr.evaluate().toString()).toBe(expected);

    const globals = ce.contextStack[1].lexicalScope.bindings;
    const reads = countReads(globals);
    try {
      expect(expr.evaluate().toString()).toBe(expected);
      expect(reads()).toBe(0);
      // The counter does count.
      expect([...globals.keys()].length).toBeGreaterThanOrEqual(3000);
      expect(reads()).toBeGreaterThanOrEqual(3000);
    } finally {
      for (const key of [
        'keys',
        'values',
        'entries',
        'forEach',
        Symbol.iterator,
      ])
        delete (globals as unknown as Record<string | symbol, unknown>)[key];
    }
  });
});

describe('CE-3883: the shadowed library names after a change of a scope', () => {
  test('a definition made after a first search is found, and a removed one is not', () => {
    const ce = new ComputeEngine();
    expect(shadowed(ce)).toEqual([]);
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    expect(shadowed(ce)).toEqual(['Add']);
    ce.undeclare('Add');
    expect(shadowed(ce)).toEqual([]);
    ce.assign('Add', ce.parse('(a, b) \\mapsto a b'));
    expect(shadowed(ce)).toEqual(['Add']);
  });

  test('a definition in a pushed scope and in a created scope', () => {
    const ce = new ComputeEngine();
    ce.pushScope();
    expect(shadowed(ce)).toEqual([]);
    ce.declare('Sin', '(number) -> number');
    expect(shadowed(ce)).toEqual(['Sin']);
    ce.popScope();
    expect(shadowed(ce)).toEqual([]);

    ce.pushScope(ce.createScope({ Ln: '(number) -> number' }));
    expect(shadowed(ce)).toEqual(['Ln']);
    ce.popScope();
    expect(shadowed(ce)).toEqual([]);
  });

  test('a name added to the system scope after a first search', () => {
    const ce = new ComputeEngine();
    ce.declare('Latecomer', '(number) -> number');
    expect(shadowed(ce)).toEqual([]);
    const system = ce.contextStack[0].lexicalScope;
    ce.declare('Latecomer', '(number) -> number', system);
    expect(shadowed(ce)).toEqual(['Latecomer']);
  });
});

describe('ScopeBindings', () => {
  const make = (names: string[]) => {
    const result = new ScopeBindings<number>();
    for (const name of names) result.set(name, 1);
    return result;
  };

  test('namesAlsoIn() follows set(), delete() and clear()', () => {
    const library = make(['Add', 'Sin', 'Ln']);
    const scope = make(['a', 'Sin']);
    const names = () => [...scope.namesAlsoIn(library)];
    expect(names()).toEqual(['Sin']);
    scope.set('Sin', 2).set('b', 1).set('Add', 1);
    expect(names()).toEqual(['Sin', 'Add']);
    expect(scope.delete('Sin')).toBe(true);
    expect(scope.delete('Sin')).toBe(false);
    expect(names()).toEqual(['Add']);
    scope.clear();
    expect(names()).toEqual([]);
    scope.set('Ln', 1);
    expect(names()).toEqual(['Ln']);
  });

  test('namesAlsoIn() reads the names again for another map or after an addition to it', () => {
    const scope = make(['a', 'Sin']);
    const library = make(['Sin']);
    expect([...scope.namesAlsoIn(library)]).toEqual(['Sin']);
    library.set('a', 1);
    expect([...scope.namesAlsoIn(library)]).toEqual(['a', 'Sin']);
    // The size is the same as before, but the names are not.
    library.delete('a');
    library.set('b', 1);
    scope.set('b', 1);
    expect(scope.namesAlsoIn(library).has('b')).toBe(true);
    expect([...scope.namesAlsoIn(make(['a']))]).toEqual(['a']);
  });
});
