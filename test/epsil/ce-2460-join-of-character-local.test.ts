import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// CE-2460: a local whose first value is a character has the type
// `character | string` (`widenLocalType()`). `join` and a list literal with a
// spread admit it, and read its value: a character is one element, and a
// string gives its characters, or the concatenation when every other operand
// is a string.

function run(source: string) {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, source);
  return {
    value: result.value.toString(),
    diagnostics: result.diagnostics.map((d) => d.message),
  };
}

describe('CE-2460: a character kept in a local, given to `join`', () => {
  test.each([
    // The witness, and the same call with the character in place.
    ['let c = "abc"[1]\njoin(c, "b")', '["a","b"]'],
    ['join("abc"[1], "b")', '["a","b"]'],
    ['let c = "abc"[1]\njoin(c, c)', '["a","a"]'],
    ['let c = "abc"[1]\njoin(c, [1, 2])', '["a",1,2]'],
    ['let c = "abc"[1]\njoin(join(c, "b"), "x")', '["a","b","x"]'],
    ['let c = "abc"[1]\nlength(join(c, "b"))', '2'],
    // The local holds a string after an assignment.
    ['let c = "abc"[1]\nc = "xyz"\njoin(c, "b")', '"xyzb"'],
    ['let c = "abc"[1]\nc = "xy"\njoin(c, [1, 2])', '["x","y",1,2]'],
    ['let c = "abc"[1]\nc = "xy"\njoin(join(c, "b"), "x")', '"xybx"'],
    // A list literal with a spread.
    ['let c = "abc"[1]\n[...c, "b"]', '["a","b"]'],
    ['let c = "abc"[1]\nc = "xy"\n[...c, "b"]', '["x","y","b"]'],
  ])('%s', (source, value) => {
    expect(run(source)).toEqual({ value, diagnostics: [] });
  });
});

describe('CE-2460: the type of the join', () => {
  const ce = new ComputeEngine();
  ce.declare('c', 'character | string');

  test('with strings, a string or a list of characters', () => {
    const e = ce.box(['Join', 'c', { str: 'b' }]);
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('indexed_collection<character>');
  });

  test('with a list, a list', () => {
    const e = ce.box(['Join', 'c', ['List', 1]]);
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('list<character | integer>');
  });

  test('a list literal with a spread is a list of characters', () => {
    const e = ce.box(['ListJoin', 'c', ['List', { str: 'b' }]]);
    expect(e.isValid).toBe(true);
    expect(e.type.toString()).toBe('list<character | string>');
  });

  test('a walk of the join reads the value of the operand', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'character | string');
    const walk = (head: string, last: unknown) => {
      const j = ce.box([head, 'c', last] as any);
      return {
        elements: [...j.each()].map((x) => x.toString()),
        count: j.count,
      };
    };
    ce.assign('c', ce.box(['At', { str: 'abc' }, 1]).evaluate());
    expect(walk('Join', { str: 'b' })).toEqual({
      elements: ['"a"', '"b"'],
      count: 2,
    });
    expect(walk('ListJoin', ['List', { str: 'b' }])).toEqual({
      elements: ['"a"', '"b"'],
      count: 2,
    });
    ce.assign('c', ce.box({ str: 'xy' }));
    expect(walk('Join', { str: 'b' })).toEqual({
      elements: ['"x"', '"y"', '"b"'],
      count: 3,
    });
  });

  test('a nested join after a string can give a string', () => {
    const e = ce.box(['Join', { str: 'x' }, ['Join', 'c', { str: 'b' }]]);
    expect(e.type.toString()).toBe('indexed_collection<character>');
    ce.declare('chars', 'list<character>');
    expect(ce.box(['Join', { str: 'x' }, 'chars']).type.toString()).toBe(
      'list<character>'
    );
  });

  test('a join with a set reads a character operand as one element', () => {
    const ce = new ComputeEngine();
    ce.declare('c', 'character | string');
    expect(ce.box(['Join', 'c', ['Set', { str: 'b' }]]).type.toString()).toBe(
      'set<character | string>'
    );
    ce.assign('c', ce.box(['At', { str: 'abc' }, 1]).evaluate());
    const j = ce.box(['Join', 'c', ['Set', { str: 'b' }]]);
    expect(j.isEnumerableCollection).toBe(true);
    expect(j.count).toBe(2);
  });

  test('an untyped parameter is still inferred a collection', () => {
    const f = ce.box(['Function', ['Join', 'x', ['List', 1]], 'x']);
    expect(f.type.toString()).toBe('(x: collection<any>) -> collection<any>');
  });
});
