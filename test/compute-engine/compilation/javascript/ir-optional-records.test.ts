import { readFileSync } from 'node:fs';
import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function setup() {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { diagnostics } = executeEpsil(ce, `
    type Entry = tuple<name: string, index: integer>
    function lookup(n: integer) -> Entry | missing {
      if n == 0 { missing }
      else if n == 1 { Entry("here", n) }
      else { lookup(n - 2) }
    }
    function read(n: integer) {
      let item = lookup(n)
      if isMissing(item) { -1 } else { item.index }
    }
    function fallback(n: integer) -> Entry {
      lookup(n) ?? Entry("fallback", 19)
    }
    function required(n: integer) {
      let item = lookup(n)?!
      item.name
    }
    function inList(n: integer) {
      let item = lookup(n)
      isMissing([item][1])
    }
    function afterTest(n: integer) {
      let absent = isMissing(lookup(n))
      let item = [Entry("a", 1)][n]
      if absent { -1 } else { item.index }
    }
    function sameList(n: integer) {
      let item = [Entry("a", 1)][n]
      if isMissing(lookup(n)) { -1 } else { item.index }
    }
    function flipped(n: integer) {
      if n > 0 { Entry("first", n) } else { missing }
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('count', 'integer');
  return ce;
}

test.each([true, false])('optional recursive tuple, folding %s', (constantFold) => {
  const ce = setup();
  const build = (name: string) =>
    compile(ce.function(name, [ce.expr('count')]), {
      fallback: false,
      constantFold,
    }).run!;
  const lookup = build('lookup');
  const read = build('read');
  const fallback = build('fallback');
  const required = build('required');
  const inList = build('inList');
  const flipped = build('flipped');
  for (const count of [0, 1, 5, 4]) {
    const present = count % 2 === 1;
    const entry = { name: 'here', index: 1 };
    const expected = ce.function('read', [ce.number(count)]).evaluate();
    expect(read({ count })).toBe(expected.re);
    expect(lookup({ count })).toEqual(present ? entry : undefined);
    expect(inList({ count })).toBe(!present);
    expect(fallback({ count })).toEqual(
      present ? entry : { name: 'fallback', index: 19 }
    );
    if (present) expect(required({ count })).toBe('here');
    else expect(() => required({ count })).toThrow(/expected-present/);
    expect(flipped({ count })).toEqual(
      count ? { name: 'first', index: count } : undefined
    );
  }
});

test.each(['sameList', 'afterTest'])(
  'retain the guard for unchecked reads of the same type in %s',
  (name) => {
    const ce = setup();
    const call = ce.function(name, [ce.expr('count')]);
    expect(() => compile(call, { fallback: false })).toThrow(/out of range/);
  }
);

function monkey() {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const source = readFileSync(
    'test/epsil/applications/monkey-interpreter.epsil',
    'utf8'
  );
  const { value, diagnostics } = executeEpsil(
    ce,
    source.slice(0, source.indexOf('function compileSource')) + `
      function label(c: Compiler, key: string) {
        let opcode = definitions[c.syms.numDefs + 1].name
        let s = resolve(c.syms, key)
        if isMissing(s) { opcode } else { s.name }
      }
      let compiler = Compiler(
        consts: [], scopes: [newScope()], syms: newSymTab([]), errors: []
      )
      define(compiler.syms, "globalName")
      enterScope(compiler)
      define(compiler.syms, "x")
      define(compiler.syms, "y")
      enterScope(compiler)
      compiler
    `
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('query', 'string');
  const call = ce.function('label', [value, ce.expr('query')]);
  const read = (expr: string) => executeEpsil(ce, expr).value;
  return { ce, value, call, read };
}

test.each([true, false])(
  'capture Monkey locals beside opcode reads (constantFold %s)',
  (constantFold) => {
    const actual = monkey();
    const expected = monkey();
    const code = compile(actual.call, { fallback: false, constantFold });
    const free = 'compiler.syms.free';
    const before = actual.read(free);
    for (const query of ['len', 'globalName', 'unknown', 'y', 'x', 'y']) {
      const label = expected.ce
        .function('label', [expected.value, expected.ce.string(query)])
        .evaluate();
      expect(code.run!({ query })).toBe(label.string);
      for (const expr of [free, 'compiler.syms.store'])
        expect(actual.read(expr).json).toEqual(expected.read(expr).json);
    }
    expect(before.toString()).toBe('[]');
    expect(actual.read(free).toString()).toBe(
      '[sym("y", "LOCAL", 1),sym("x", "LOCAL", 0)]'
    );
  }
);

test('capture the prefix before a helper replaces the field', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Entry = tuple<name: string, index: integer>
    type Book = object { items: list<Entry> }
    function next(b: Book) -> Entry {
      b.items = [...b.items, Entry("temporary", 2)]
      Entry("last", 3)
    }
    function extend(b: Book) {
      b.items = [...b.items, next(b)]
      length(b.items)
    }
    let book = Book(items: [Entry("first", 1)])
    book
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const code = compile(ce.function('extend', [value]), { fallback: false });
  const original = executeEpsil(ce, 'book.items').value;
  ce.pushScope();
  try {
    executeEpsil(ce, 'type Entry = tuple<name: integer, index: string>');
    expect(code.run!({})).toBe(2);
  } finally {
    ce.popScope();
  }
  expect(original.toString()).toBe('[Entry("first", 1)]');
  expect(executeEpsil(ce, 'book.items').value.toString()).toBe(
    '[Entry("first", 1),Entry("last", 3)]'
  );
});

test('decline an optional tuple appended without a presence check', () => {
  const ce = setup();
  const { value, diagnostics } = executeEpsil(ce, `
    type Book = object { items: list<Entry> }
    function addEntry(b: Book, n: integer) {
      b.items = [...b.items, lookup(n)]
      length(b.items)
    }
    Book(items: [])
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const call = ce.function('addEntry', [value, ce.expr('count')]);
  expect(() => compile(call, { fallback: false })).toThrow(
    /outside the declared tuple type/
  );
});
