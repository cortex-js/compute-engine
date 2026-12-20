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

test('look up Monkey symbols through outer scopes beside opcode reads', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const source = readFileSync(
    'test/epsil/applications/monkey-interpreter.epsil',
    'utf8'
  );
  // Read-only resolution. The application also records a free variable
  // when it captures a local symbol from an outer scope.
  const { value, diagnostics } = executeEpsil(
    ce,
    source.slice(0, source.indexOf('function compileSource')) + `
      function lookupOuter(t: SymTab, key: string) -> sym | missing {
        let s = t.store[key]
        if not isMissing(s) { s }
        else if length(t.outer) == 0 {
          let k: integer = indexOf(builtinNames, key)
          if k == 0 { missing } else { sym(key, "BUILTIN", k - 1) }
        } else { lookupOuter(t.outer[1], key) }
      }
      function label(c: Compiler, key: string) {
        let opcode = definitions[c.syms.numDefs + 1].name
        let s = lookupOuter(c.syms, key)
        if isMissing(s) { opcode } else { s.name }
      }
      let compiler = Compiler(
        consts: [], scopes: [newScope()], syms: newSymTab([]), errors: []
      )
      define(compiler.syms, "globalName")
      enterScope(compiler)
      enterScope(compiler)
      compiler
    `
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('query', 'string');
  const call = ce.function('label', [value, ce.expr('query')]);
  const code = compile(call, { fallback: false });
  for (const query of ['len', 'globalName', 'unknown']) {
    const expected = ce.function('label', [value, ce.string(query)]).evaluate();
    expect(code.run!({ query })).toBe(expected.string);
  }
});
