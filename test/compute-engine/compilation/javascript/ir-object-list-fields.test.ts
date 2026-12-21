import { readFileSync } from 'node:fs';
import { isObject } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function setup() {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Entry = object{pos: integer}
    type Stack = object{items: list<Entry>, reads: integer}
    function bump(s: Entry) { s.pos = s.pos + 1; s.pos }
    function pick(s: Stack) { s.reads = s.reads + 1; -1 }
    function visit(s: Stack) {
      let e = s.items[pick(s)]
      bump(e)
      (s.items[1].pos, e.pos, s.reads, length(s.items))
    }
    function absent(s: Stack, i: integer) { isMissing(s.items[i]) }
    function expose(s: Stack) { s.items[1] }
    function copyAll(s: Stack) { s.items }
    let a = Entry(pos: 3)
    let b = Entry(pos: 10)
    let stack = Stack(items: [a, a], reads: 0)
    stack
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { ce, value };
}

test.each([false, true])('object aliases and live replacements, folding %s', (constantFold) => {
  const { ce, value } = setup();
  const call = ce.function('visit', [value]);
  const code = compile(call, { fallback: false, constantFold });
  expect(code.run!({})).toEqual([4, 4, 1, 2]);
  expect(code.run!({})).toEqual([5, 5, 2, 2]);
  executeEpsil(ce, 'stack.items = [a, a, b]');
  expect(code.run!({})).toEqual([5, 11, 3, 3]);
  expect(ce.expr('b').evaluate().toString()).toBe('Entry(pos: 11)');
});

test('missing object indexes, including an empty replacement', () => {
  const { ce, value } = setup();
  for (const i of [-3, -2, -1, 0, 1, 2, 3]) {
    const call = ce.function('absent', [value, ce.number(i)]);
    const code = compile(call, { fallback: false, constantFold: false });
    expect(code.run!({})).toBe(call.evaluate().symbol === 'True');
  }
  const last = ce.function('absent', [value, ce.number(-1)]);
  const code = compile(last, { fallback: false });
  expect(code.run!({})).toBe(false);
  executeEpsil(ce, 'stack.items = []');
  expect(code.run!({})).toBe(true);
});

test('stored absence markers are missing even at valid indexes', () => {
  const { ce } = setup();
  for (const marker of ['missing', '0 / 0', '[a][2]']) {
    const { value } = executeEpsil(ce, `Stack(items: [a, ${marker}], reads: 0)`);
    const call = ce.function('absent', [value, ce.number(2)]);
    const code = compile(call, { fallback: false });
    expect(call.evaluate().symbol).toBe('True');
    expect(code.run!({})).toBe(true);
  }
});

test('an incompatible object cannot receive a store through a list', () => {
  const { ce } = setup();
  const { value } = executeEpsil(ce, `
    type Other = object{pos: string}
    let other = Other(pos: "ok")
    function write(s: Stack) {
      let x = s.items[2]
      x.pos = 42
      x.pos
    }
    Stack(items: [a, other], reads: 0)
  `);
  const call = ce.function('write', [value]);
  expect(call.evaluate().operator).toBe('Error');
  const code = compile(call, { fallback: false });
  expect(() => code.run!({})).toThrow(/Expected an object of type Entry/);
  expect(ce.expr('other').evaluate().toString()).toBe('Other(pos: "ok")');
});

test.each(['expose', 'copyAll'])('keep engine references private in %s', (name) => {
  const { ce, value } = setup();
  expect(() => compile(ce.function(name, [value]), { fallback: false }))
    .toThrow(/Could not compile/);
});

function monkey() {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const app = readFileSync('test/epsil/applications/monkey-interpreter.epsil', 'utf8');
  const { value, diagnostics } = executeEpsil(ce,
    app.slice(0, app.indexOf('function compileSource')) + `
      let c0 = Compiler(consts: [], scopes: [newScope()], syms: newSymTab([]), errors: [])
      c0
    `
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { ce, value };
}

test.each([false, true])('enter fresh Monkey scopes, folding %s', (constantFold) => {
  const { ce, value } = monkey();
  const { diagnostics } = executeEpsil(ce, `
    function pushScope(c: Compiler) {
      enterScope(c)
      emit(c, OpPop)
      length(c.scopes)
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const run = compile(ce.function('pushScope', [value]), {
    fallback: false,
    constantFold,
  }).run!;
  const read = (expr: string) => executeEpsil(ce, expr).value;
  const original = read('c0.scopes');
  const root = read('c0.syms');
  expect(run({})).toBe(2);
  const first = read('c0.scopes[-1]');
  const outer = read('c0.syms');
  expect(read('c0.syms.outer[1]')).toBe(root);
  read('define(c0.syms, "localName")');
  expect(run({})).toBe(3);
  expect(read('c0.syms')).not.toBe(outer);
  expect(read('c0.syms.outer[1]')).toBe(outer);
  expect(read('c0.syms.outer[1].outer[1]')).toBe(root);
  expect(read('c0.syms.numDefs').re).toBe(0);
  expect(read('c0.syms.outer[1].numDefs').re).toBe(1);
  expect(read('isMissing(c0.syms.store["localName"])').symbol).toBe('True');
  expect(read('length(c0.syms.free)').re).toBe(0);
  const capture = ce.function('resolve', [
    read('c0.syms'),
    ce.string('localName'),
  ]);
  expect(compile(capture, { fallback: false }).run!({})).toEqual({
    name: 'localName', scope: 'FREE', index: 0,
  });
  expect(read('length(c0.syms.free)').re).toBe(1);
  expect(read('length(c0.syms.outer[1].free)').re).toBe(0);
  expect(original.toString()).toBe(read('[c0.scopes[1]]').toString());
  expect(read('c0.scopes[2]')).toBe(first);
  expect(read('c0.scopes[3]')).not.toBe(first);
  expect(read('c0.scopes[1].ins').toString()).toBe('[]');
  for (const i of [2, 3])
    expect(read(`c0.scopes[${i}].ins`).json).toEqual(read('[OpPop]').json);
});

test('appending an existing object preserves aliases across lists', () => {
  const { ce, value } = setup();
  const { value: entry } = executeEpsil(ce, `
    function extend(s: Stack, x: Entry) {
      s.items = [...s.items, x]
      bump(s.items[-1])
      x.pos
    }
    a
  `);
  const before = executeEpsil(ce, 'stack.items').value;
  const code = compile(ce.function('extend', [value, entry]), { fallback: false });
  expect(code.run!({})).toBe(4);
  expect(before.at(1)).toBe(entry);
  expect(before.at(3)).toBeUndefined();
  expect(executeEpsil(ce, 'stack.items[-1]').value).toBe(entry);
  expect(entry.toString()).toBe('Entry(pos: 4)');
});

test('snapshot the prefix before a nested append to the same object', () => {
  const { ce, value } = setup();
  const { diagnostics } = executeEpsil(ce, `
    function makeEntry(s: Stack) -> Entry {
      s.items = [...s.items, Entry(pos: 40)]
      Entry(pos: 50)
    }
    function extend(s: Stack) {
      s.items = [...s.items, makeEntry(s)]
      bump(s.items[-1])
      length(s.items)
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const code = compile(ce.function('extend', [value]), { fallback: false });
  expect(code.run!({})).toBe(3);
  expect(executeEpsil(ce, 'stack.items[3].pos').value.re).toBe(51);
});

test('decline an object of the same name from another scope', () => {
  const { ce, value } = setup();
  ce.pushScope();
  try {
    const { diagnostics } = executeEpsil(ce, `
      type Entry = object{pos: integer}
      function extend(s: Stack) {
        s.items = [...s.items, Entry(pos: 9)]
        length(s.items)
      }
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const call = ce.function('extend', [value]);
    expect(() => compile(call, { fallback: false })).toThrow(
      /without a present object/
    );
  } finally {
    ce.popScope();
  }
});

test('decline an object append from an unchecked index', () => {
  const { ce, value } = setup();
  executeEpsil(ce, `
    function duplicate(s: Stack, i: integer) {
      s.items = [...s.items, s.items[i]]
      length(s.items)
    }
  `);
  ce.declare('index', 'integer');
  const call = ce.function('duplicate', [value, ce.expr('index')]);
  expect(() => compile(call, { fallback: false })).toThrow(
    /without a present object/
  );
});

test('Monkey lastIs follows the active compiler scope', () => {
  const { ce, value } = monkey();
  const call = ce.function('lastIs', [value, ce.expr('OpPop').evaluate()]);
  const code = compile(call, { fallback: false });
  expect(code.run!({})).toBe(false);
  for (const [statement, expected] of [
    ['emit(c0, OpPop)', true],
    ['enterScope(c0)', false],
    ['leaveScope(c0)', true],
  ] as const) {
    executeEpsil(ce, statement);
    expect(call.evaluate().symbol === 'True').toBe(expected);
    expect(code.run!({})).toBe(expected);
  }
});

test.each([false, true])('Monkey emit appends instructions, folding %s', (constantFold) => {
  const { ce, value } = monkey();
  const call = ce.function('emit', [
    value, ce.number(0), ce.function('List', [ce.number(513)]),
  ]);
  const code = compile(call, { fallback: false, constantFold });
  const read = (s: string) => executeEpsil(ce, s).value.toString();
  expect(code.run!({})).toBe(0);
  read('let saved = c0.scopes[-1].ins');
  expect(code.run!({})).toBe(3);
  expect(read('saved')).toBe('[0,2,1]');
  expect(read('c0.scopes[-1].ins')).toBe('[0,2,1,0,2,1]');
  expect(read('c0.scopes[-1].lastPos')).toBe('3');
  read('enterScope(c0)');
  expect(code.run!({})).toBe(0);
  read('leaveScope(c0)');
  expect(code.run!({})).toBe(6);
});

function buffer() {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Buffer = object{xs: list<integer>}
    function save(b: Buffer, dest: Buffer) {
      dest.xs = b.xs
      b.xs = [...b.xs, 9]
      length(dest.xs)
    }
    function reset(b: Buffer) { b.xs = []; length(b.xs) }
    function suffix(b: Buffer) -> list<integer> {
      b.xs = [99]
      [length(b.xs), 4]
    }
    function extend(b: Buffer) {
      b.xs = [...b.xs, ...suffix(b)]
      length(b.xs)
    }
    function invalid(b: Buffer) { b.xs = [1.5]; length(b.xs) }
    function nested(b: Buffer) { b.xs = [[2, 3]]; length(b.xs) }
    function fail(b: Buffer, i: integer) {
      b.xs = [...b.xs, ...[2, i ^ 400]]
      length(b.xs)
    }
    let buf = Buffer(xs: [7, 8])
    buf
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { ce, value };
}

test('assigning another integer list field keeps its snapshot', () => {
  const { ce, value } = buffer();
  const dest = executeEpsil(ce, 'let dest = Buffer(xs: []); dest').value;
  const call = ce.function('save', [value, dest]);
  const code = compile(call, { fallback: false });
  expect(code.run!({})).toBe(2);
  expect(executeEpsil(ce, 'dest.xs').value.toString()).toBe('[7,8]');
  expect(executeEpsil(ce, 'buf.xs').value.toString()).toBe('[7,8,9]');
});

test('an append captures its prefix before the suffix replaces the field', () => {
  const { ce, value } = buffer();
  const run = (name: string) =>
    compile(ce.function(name, [value]), { fallback: false }).run!({});
  expect(run('extend')).toBe(4);
  expect(executeEpsil(ce, 'buf.xs').value.toString()).toBe('[7,8,1,4]');
  expect(run('reset')).toBe(0);
  expect(executeEpsil(ce, 'buf.xs').value.toString()).toBe('[]');
});

test.each(['invalid', 'nested'])('decline %s integer list replacements', (name) => {
  const { ce, value } = buffer();
  expect(() => compile(ce.function(name, [value]), { fallback: false }))
    .toThrow(/Could not compile/);
});

test('a non-finite suffix cannot publish a partial list', () => {
  const { ce, value } = buffer();
  const call = ce.function('fail', [value, ce.number(10)]);
  const code = compile(call, { fallback: false, constantFold: false });
  expect(() => code.run!({})).toThrow(/Expected an integer/);
  expect(executeEpsil(ce, 'buf.xs').value.toString()).toBe('[7,8]');
});

test.each([false, true])('Monkey addConst restores the payload, folding %s', (constantFold) => {
  const { ce, value } = monkey();
  const read = (s: string) => executeEpsil(ce, s).value;
  const other = read('Compiler(consts: [], scopes: [newScope()], syms: newSymTab([]), errors: [])');
  const actual = () => read('c0.consts');
  const before = actual();
  for (const text of ['intV(7)', 'strV("abc")', 'compiledV([0, 2], 1, 1)']) {
    const arg = read(text);
    const call = ce.function('addConst', [value, arg]);
    const code = compile(call, { fallback: false, constantFold });
    for (let i = 0; i < 2; i++) {
      const expected = ce.function('addConst', [other, arg]).evaluate();
      expect(code.run!({})).toBe(expected.re);
      expect(actual().at(-1)?.json).toEqual(arg.json);
      expect(actual().at(-1)?.type.toString()).toBe(arg.type.toString());
    }
  }
  expect(before.count).toBe(0);
  expect(actual().count).toBe(6);
});

test.each(['num(integer)', 'num(v: integer)'])('restore each representation with %s', (num) => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type item = ${num} | word(string) | flag(boolean) | blank | pair(integer, integer)
    type Bag = object{items: list<item>}
    function add(b: Bag, x: item) { b.items = [...b.items, x]; length(b.items) }
    type Report = tuple<items: list<item>, size: integer>
    function report(b: Bag) -> Report { Report(b.items, many(b)) }
    function fresh(n: integer) -> Report {
      let b = Bag(items: [])
      many(b)
      report(b)
    }
    function many(b: Bag) -> integer {
      add(b, num(3))
      add(b, word("red"))
      add(b, flag(true))
      add(b, blank())
      add(b, pair(2, 3))
    }
    let b = Bag(items: [])
    b
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const options = { fallback: false, constantFold: false };
  expect(() => compile(ce.function('report', [value]), options))
    .toThrow(/projection with external inputs/);
  const fresh = compile(ce.function('fresh', [ce.number(1)]), options);
  const expectedReport = {
    items: num.includes(':')
      ? [
          { _tag: 'num', v: 3 },
          { _tag: 'word', _0: 'red' },
          { _tag: 'flag', _0: true },
          { _tag: 'blank' },
          { _tag: 'pair', _0: 2, _1: 3 },
        ]
      : [3, 'red', true, null, [2, 3]],
    size: 10,
  };
  const call = ce.function('many', [value]);
  const code = compile(call, { fallback: false });
  const expected = executeEpsil(ce, 'let ref = Bag(items: []); many(ref); ref.items').value;
  ce.pushScope();
  try {
    executeEpsil(ce, 'type item = num(s: string) | word(integer)');
    expect(fresh.run!({})).toEqual(expectedReport);
    expect(code.run!({})).toBe(5);
  } finally {
    ce.popScope();
  }
  expect(executeEpsil(ce, 'b.items').value.json).toEqual(expected.json);
});

test('a tuple captures string fields in argument order on each call', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Journal = object{messages: list<string>}
    type Change = tuple<before: list<string>, count: integer, after: list<string>>
    function logNext(j: Journal) -> integer {
      j.messages = [...j.messages, "next"]
      length(j.messages)
    }
    function update(j: Journal) -> Change {
      Change(j.messages, logNext(j), j.messages)
    }
    let journal = Journal(messages: ["first"])
    journal
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const code = compile(ce.function('update', [value]), { fallback: false });
  const previous = code.run!({});
  expect(code.run!({})).toEqual({
    before: ['first', 'next'],
    count: 3,
    after: ['first', 'next', 'next'],
  });
  expect(previous).toEqual({
    before: ['first'],
    count: 2,
    after: ['first', 'next'],
  });
});

test('decline a sum append with a nested payload before changing the field', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value } = executeEpsil(ce, `
    type tree = leaf(integer) | branch(tree, tree)
    type Forest = object{trees: list<tree>}
    function grow(f: Forest) {
      f.trees = [...f.trees, branch(leaf(1), leaf(2))]
      length(f.trees)
    }
    let forest = Forest(trees: [])
    forest
  `);
  expect(() => compile(ce.function('grow', [value]), { fallback: false }))
    .toThrow(/unsupported payload/);
  expect(executeEpsil(ce, 'forest.trees').value.count).toBe(0);
});

test('a sum append reads the old list first and validates before storing', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type entry = line(integer) | note(string)
    type Log = object{entries: list<entry>}
    function during(t: Log) -> entry {
      t.entries = [...t.entries, note("inner")]
      line(2)
    }
    function ordered(t: Log) {
      t.entries = [...t.entries, during(t)]
      length(t.entries)
    }
    function overflow(t: Log, n: integer) {
      t.entries = [...t.entries, line(n ^ 400)]
      length(t.entries)
    }
    let logbook = Log(entries: [line(1)])
    logbook
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const options = { fallback: false, constantFold: false };
  const ordered = compile(ce.function('ordered', [value]), options);
  expect(ordered.run!({})).toBe(2);
  const entries = () => executeEpsil(ce, 'logbook.entries').value;
  const saved = entries();
  expect(saved.toString()).toBe('[line(1),line(2)]');
  const fail = compile(ce.function('overflow', [value, ce.number(10)]), options);
  expect(() => fail.run!({})).toThrow(/Expected an integer/);
  expect(entries().json).toEqual(saved.json);
});

test.each([false, true])('Monkey patches active instructions, folding %s', (constantFold) => {
  const { ce, value } = monkey();
  const read = (source: string) => executeEpsil(ce, source).value;
  read(`
    function trim(c: Compiler) { removeLastPop(c); length(c.scopes[-1].ins) }
    function patch(c: Compiler) { changeOperand(c, 1, 513); length(c.scopes[-1].ins) }
    let other = Compiler(consts: [], scopes: [newScope()], syms: newSymTab([]), errors: [])
  `);
  const options = { fallback: false, constantFold };
  const trim = compile(ce.function('trim', [value]), options);
  const patch = compile(ce.function('patch', [value]), options);
  for (const c of ['c0', 'other'])
    read(`emit(${c}, OpPop); emit(${c}, OpConstant, [1]); emit(${c}, OpPop); emit(${c}, OpPop)`);
  const ins = (c: string) => read(`[${c}.scopes[-1].ins[..], ${c}.scopes[-1].lastOp]`).json;
  const saved = read('c0.scopes[-1].ins');
  expect(trim.run!({})).toBe(read('trim(other)').re);
  expect(ins('c0')).toEqual(ins('other'));
  expect(patch.run!({})).toBe(read('patch(other)').re);
  expect(ins('c0')).toEqual(ins('other'));
  expect(read('c0.scopes[-1].ins').toString()).toBe('[2,0,2,1,2]');
  expect(saved.toString()).toBe('[2,0,0,1,2,2]');
});

function integerRead(expr: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Box = object{xs: list<integer>}
    function change(b: Box) { b.xs = [99]; 2 }
    function selectBytes(b: Box) { ${expr} }
    let buf = Box(xs: [2, 4, 6])
    buf
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const call = ce.function('selectBytes', [value]);
  const code = compile(call, { fallback: false });
  return { ce, run: () => code.run!({}), source: (code.preamble ?? '') + code.code };
}

test.each([
  ['b.xs[-1]', 6],
  ['b.xs[0] ?? 9', 9],
  ['isMissing(b.xs[4])', true],
  ['b.xs[[3, 0, -2, 4]]', [6, NaN, 4, NaN]],
  ['b.xs[1..2]', [2, 4]],
  ['b.xs[1..2 by 1]', [2, 4]],
  ['b.xs[..1 by -1]', [6, 4, 2]],
  ['b.xs[..5]', [2, 4, 6, NaN, NaN]],
  ['b.xs[..1 by -1] |> sum', 12],
  ['take(b.xs, -2)', [4, 6]],
  ['drop(b.xs, -2)', [2]],
  ['take(b.xs, 0)', []],
  ['drop(b.xs, 9)', []],
  ['b.xs[change(b)]', 4],
  ['b.xs[..change(b)]', [2, 4]],
  ['take(b.xs, change(b))', [2, 4]],
] as const)('integer field read %s', (expr, expected) => {
  const { ce, run } = integerRead(expr);
  expect(run()).toEqual(expected);
  if (expr.includes('change')) expect(executeEpsil(ce, 'buf.xs').value.toString()).toBe('[99]');
});

test('the same integer field read sees a later view or empty list', () => {
  const { ce, run } = integerRead('b.xs[-1] ?? 0');
  expect(run()).toBe(6);
  executeEpsil(ce, 'buf.xs = take([8, 7, 6], 2)');
  expect(run()).toBe(7);
  executeEpsil(ce, 'buf.xs = []');
  expect(run()).toBe(0);
});

test('a span piped to sum only visits the requested integer positions', () => {
  const { ce, run, source } = integerRead('b.xs[2..] |> sum');
  expect(run()).toBe(10);
  expect(source.match(/_SYS.tick/g)).toHaveLength(1);
  expect(source).not.toContain('new Array');
  executeEpsil(ce, 'buf.xs = []');
  expect(run()).toBe(0);
  const prefix = integerRead('b.xs[..2] |> sum');
  executeEpsil(prefix.ce, 'buf.xs = 1..1000000');
  expect(prefix.run()).toBe(3);
});

test('Monkey reads the current symbol table through the compiler', () => {
  const { ce, value } = monkey();
  const read = (source: string) => executeEpsil(ce, source).value;
  read(`
    function symbolCount(c: Compiler) { c.syms.numDefs }
    function scopeDepth(c: Compiler) { length(c.syms.outer) }
  `);
  const helper = (name: string) => {
    const call = ce.function(name, [value]);
    const code = compile(call, { fallback: false });
    return () => {
      const actual = code.run!({});
      expect(actual).toBe(call.evaluate().re);
      return actual;
    };
  };
  const count = helper('symbolCount');
  const depth = helper('scopeDepth');
  expect(count()).toBe(0);
  read('define(c0.syms, "a")');
  expect(count()).toBe(1);
  read('enterScope(c0)');
  expect(depth()).toBe(1);
  expect(count()).toBe(0);
  read('leaveScope(c0)');
  expect(depth()).toBe(0);
  expect(count()).toBe(1);
});

function nestedObjects() {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Counter = object{n: integer}
    type Holder = object{current: Counter, choices: list<Counter>}
    type Root = object{holder: Holder}
    function inc(c: Counter) { c.n = c.n + 1; c.n }
    function swap(r: Root, c: Counter) {
      let saved = r.holder.current
      r.holder.current = c
      inc(saved)
      inc(r.holder.current)
      (saved.n, r.holder.current.n)
    }
    function replace(h: Holder, c: Counter) { h.current = c; 42 }
    function ordered(r: Root, c: Counter) {
      r.holder.current.n = replace(r.holder, c)
      r.holder.current.n
    }
    function uncertain(r: Root) {
      r.holder.current = r.holder.choices[1]
      1
    }
    function expose(r: Root) { r.holder.current }
    let firstCounter = Counter(n: 3)
    let secondCounter = Counter(n: 10)
    let root = Root(holder: Holder(current: firstCounter, choices: []))
    root
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return { ce, value, second: ce.expr('secondCounter').evaluate() };
}

test.each([false, true])('nested aliases and replacements, folding %s', (constantFold) => {
  const { ce, value, second } = nestedObjects();
  const call = ce.function('swap', [value, second]);
  const code = compile(call, { fallback: false, constantFold });
  expect(code.run!({})).toEqual([4, 11]);
  expect(ce.expr('firstCounter').evaluate().toString()).toBe('Counter(n: 4)');
  expect(code.run!({})).toEqual([13, 13]);
  executeEpsil(ce, 'root.holder = Holder(current: firstCounter, choices: [])');
  expect(code.run!({})).toEqual([5, 14]);
});

test('capture a nested receiver before the right side changes its parent', () => {
  const { ce, value, second } = nestedObjects();
  const call = ce.function('ordered', [value, second]);
  const code = compile(call, { fallback: false });
  expect(code.run!({})).toBe(10);
  expect(ce.expr('firstCounter').evaluate().toString()).toBe('Counter(n: 42)');
});

test.each(['uncertain', 'expose'])('decline unsafe nested reference in %s', (name) => {
  const { ce, value } = nestedObjects();
  expect(() => compile(ce.function(name, [value]), { fallback: false }))
    .toThrow(/Could not compile/);
});

test('reject a different scoped child before a write reaches its slots', () => {
  const { ce, value, second } = nestedObjects();
  const call = ce.function('ordered', [value, second]);
  const code = compile(call, { fallback: false });
  const holder = executeEpsil(ce, 'root.holder').value;
  if (!isObject(holder)) throw new Error('Expected a holder');
  ce.pushScope();
  try {
    const { value: child } = executeEpsil(ce, `
      type Counter = object{n: string}
      Counter(n: "untouched")
    `);
    // Simulate a malformed field independently of constructor checks (CE-3606).
    holder._store('current', child);
    expect(() => code.run!({})).toThrow(/Expected an object of type Counter/);
    expect(holder._field('current')).toBe(child);
    expect(child.toString()).toBe('Counter(n: "untouched")');
  } finally {
    ce.popScope();
  }
});

test.each([false, true])('Monkey defines and looks up symbols, folding %s', (constantFold) => {
  const { ce, value } = monkey();
  const setup = executeEpsil(ce, `
    function register(c: Compiler, key: string) {
      define(c.syms, key)
      c.syms.numDefs
    }
    function position(c: Compiler, key: string) {
      let s = c.syms.store[key]
      if isMissing(s) { -1 } else { s.index }
    }
  `);
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const args = [value, ce.string('a')];
  const options = { fallback: false, constantFold };
  const read = ce.function('position', args);
  const get = compile(read, options);
  const put = compile(ce.function('register', args), options);
  const check = (index: number) => {
    expect(get.run!({})).toBe(index);
    expect(read.evaluate().re).toBe(index);
  };
  check(-1);
  expect(put.run!({})).toBe(1);
  check(0);
  expect(put.run!({})).toBe(2);
  check(1);
  executeEpsil(ce, 'enterScope(c0)');
  check(-1);
  expect(put.run!({})).toBe(1);
  check(0);
  expect(executeEpsil(ce, 'c0.syms.store["a"].scope').value.string).toBe('LOCAL');
  executeEpsil(ce, 'leaveScope(c0)');
  check(1);
});

function directory() {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Entry = tuple<label: string, pos: integer>
    type Book = object{items: dictionary<Entry>}
    function recordAt(b: Book, k: string) { b.items[k] }
    function missingAt(b: Book, k: string) { isMissing(recordAt(b, k)) }
    function lookup(b: Book, k: string) {
      let e = b.items[k]
      if isMissing(e) { -1 } else { e.pos }
    }
    function requireEntry(b: Book, k: string) {
      let e = b.items[k]?!
      e.pos
    }
    function fallback(b: Book, k: string) {
      let e = b.items[k] ?? Entry("default", 12)
      e.pos
    }
    function change(b: Book) {
      b.items = replaceAt(b.items, "side", Entry("side", 2))
      "a"
    }
    function save(b: Book, k: string) {
      b.items = replaceAt(b.items, k, Entry(k, 7))
      b.items[k].label
    }
    function capture(b: Book) {
      b.items = replaceAt(b.items, change(b), Entry("outer", 4))
      lookup(b, "side")
    }
    function remove(b: Book, k: string) {
      b.items = deleteAt(b.items, k)
      lookup(b, k)
    }
    let book = Book(items: {"a": missing})
    book
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const build = (name: string, key?: string) =>
    compile(ce.function(name, key === undefined ? [value] : [value, ce.string(key)]),
      { fallback: false });
  return { ce, build };
}

test('record dictionary reads, deletion and source capture before the key', () => {
  const { build } = directory();
  const missing = build('missingAt', 'a');
  const required = build('requireEntry', 'a');
  const fallback = build('fallback', 'a');
  const lookup = build('lookup', 'a');
  const save = build('save', 'a');
  const remove = build('remove', 'a');
  expect(missing.run!({})).toBe(true);
  expect(() => required.run!({})).toThrow(/expected-present/);
  expect(fallback.run!({})).toBe(12);
  expect(save.run!({})).toBe('a');
  expect(required.run!({})).toBe(7);
  expect(fallback.run!({})).toBe(7);
  expect(missing.run!({})).toBe(false);
  expect(lookup.run!({})).toBe(7);
  expect(build('capture').run!({})).toBe(-1);
  expect(lookup.run!({})).toBe(4);
  expect(remove.run!({})).toBe(-1);
  expect(remove.run!({})).toBe(-1);
  expect(missing.run!({})).toBe(true);
});

test('dictionary writes retain the original scoped constructor', () => {
  const { ce, build } = directory();
  const save = build('save', 'a');
  const read = build('lookup', 'a');
  ce.pushScope();
  try {
    executeEpsil(ce, 'type Entry = tuple<label: integer, pos: string>');
    expect(save.run!({})).toBe('a');
    expect(read.run!({})).toBe(7);
  } finally {
    ce.popScope();
  }
});

test.each(['any', 'Point'])('decline dictionary<%s> without a supported layout', (type) => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Point = tuple<x: integer, y: integer>
    type Table = object{items: dictionary<${type}>}
    function absent(t: Table) { isMissing(t.items["a"]) }
    Table(items: {"a": Point(1, 2)})
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const call = ce.function('absent', [value]);
  expect(call.evaluate().symbol).toBe('False');
  expect(() => compile(call, { fallback: false })).toThrow(/Could not compile/);
});

test('object list helpers accept empty, singleton and live field arguments', () => {
  const { ce, value } = setup();
  const { diagnostics } = executeEpsil(ce, `
    function visitList(xs: list<Entry>) {
      if length(xs) == 0 { 0 } else { bump(xs[-1]) }
    }
    function forward(xs: list<Entry>) { visitList(xs) }
    function walk(s: Stack, entry: Entry) {
      let n = forward([])
      let m = forward([entry])
      let k = forward(s.items)
      (n, m, k)
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const arg = ce.expr('b').evaluate();
  const call = ce.function('walk', [value, arg]);
  const code = compile(call, { fallback: false });
  expect(code.run!({})).toEqual([0, 11, 4]);
  executeEpsil(ce, 'stack.items = [b]');
  expect(code.run!({})).toEqual([0, 12, 13]);
});

test.each(['xs', '(xs, 2)'])('keep helper result %s private', (result) => {
  const { ce, value } = setup();
  const { diagnostics } = executeEpsil(ce, `
    function wrapList(xs: list<Entry>) { ${result} }
    function leak(s: Stack) { wrapList(s.items) }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const call = ce.function('leak', [value]);
  expect(() => compile(call, { fallback: false })).toThrow(
    /a local object used outside|not a scalar/
  );
});

test('capture a list argument before another argument replaces the field', () => {
  const { ce, value } = setup();
  const { diagnostics } = executeEpsil(ce, `
    function grow(s: Stack) {
      s.items = [...s.items, Entry(pos: 7)]
      length(s.items)
    }
    function sizes(xs: list<Entry>, n: integer) { (length(xs), n) }
    function measure(s: Stack) { sizes(s.items, grow(s)) }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const code = compile(ce.function('measure', [value]), { fallback: false });
  expect(code.run!({})).toEqual([2, 3]);
  expect(code.run!({})).toEqual([3, 4]);
});

test.each([false, true])('compile nested Monkey closures, folding %s', (constantFold) => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const app = readFileSync('test/epsil/applications/monkey-interpreter.epsil', 'utf8');
  const { value, diagnostics } = executeEpsil(ce,
    app.slice(0, app.indexOf('function vmRun')) + `
      function fromTree(n: node) -> bytecode {
        let c = Compiler(consts: [], scopes: [newScope()], syms: newSymTab([]), errors: [])
        compileNode(c, n)
        bytecode(c.scopes[1].ins, c.consts, c.errors)
      }
      function instructions(n: node) -> list<integer> {
        let c = Compiler(consts: [], scopes: [newScope()], syms: newSymTab([]), errors: [])
        compileNode(c, n)
        let ins = c.scopes[1].ins
        ins
      }
      function runPass(c: Compiler, n: node) {
        compileNode(c, n)
        length(c.scopes)
      }
      let c0 = Compiler(consts: [], scopes: [newScope()], syms: newSymTab([]), errors: [])
      c0
    `
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  // Capture y before x, pass both through an intermediate scope, and
  // reuse y. The last capture belongs to the immediate parent.
  const src = ce.string(
    'let outer = fn(x, y) { fn(z) { fn() { y + x + z + y } } }; outer(1, 2)(3)();'
  );
  const node = ce.function('parse', [src]).evaluate();
  const expected = ce.function('compileSource', [src]).evaluate();
  const root = executeEpsil(ce, 'c0.syms').value;
  const call = ce.function('runPass', [value, node]);
  const code = compile(call, { fallback: false, constantFold });
  expect(code.run!({})).toBe(1);
  expect(executeEpsil(ce, 'c0.syms').value).toBe(root);
  const actual = executeEpsil(ce,
    'bytecode(c0.scopes[1].ins, c0.consts, c0.errors)'
  ).value;
  expect(actual.json).toEqual(expected.json);
  expect(ce.function('runVM', [actual]).evaluate().toString()).toBe('intV(8)');

  const fresh = compile(ce.function('instructions', [node]), {
    fallback: false,
    constantFold,
  });
  const fromTree = (tree: typeof node) =>
    compile(ce.function('fromTree', [tree]), { fallback: false, constantFold });
  const complete = fromTree(node);
  const result = complete.run!({});
  const constants = result.consts.map((x:
    | { _tag: 'compiledV'; ins: number[]; numLocals: number; numParams: number }
    | { _tag: 'intV'; v: number }
  ) =>
    x._tag === 'compiledV'
      ? ['compiledV', ['List', ...x.ins], x.numLocals, x.numParams]
      : [x._tag, x.v]
  );
  expect(['bytecode', ['List', ...result.ins], ['List', ...constants],
    ['List', ...result.errors]]).toEqual(expected.json);
  result.consts[0].ins.length = 0;
  expect(complete.run!({}).consts[0].ins.length).toBeGreaterThan(0);
  const bad = ce.function('parse', [ce.string('"ok"; missingName;')]).evaluate();
  expect(fromTree(bad).run!({})).toEqual({
    ins: [0, 0, 0, 2, 2],
    consts: [{ _tag: 'strV', s: 'ok' }],
    errors: ['undefined variable missingName'],
  });
  const bytes = executeEpsil(ce, 'c0.scopes[1].ins').value.json;
  expect(['List', ...fresh.run!({})]).toEqual(bytes);
  expect(['List', ...fresh.run!({})]).toEqual(bytes);
});

test.each([false, true])('initialize the Monkey parser from tokens, folding %s', (constantFold) => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const app = readFileSync('test/epsil/applications/monkey-interpreter.epsil', 'utf8');
  const { diagnostics } = executeEpsil(ce,
    app.slice(app.indexOf('type token'), app.indexOf('function fail(p:')) + `
      function scan(src: string, i: integer) {
        let p = Parser(toks: tokenize(src), pos: i, errors: [])
        (curKind(p), peekKind(p), p.toks[-1].kind, length(p.toks))
      }
      function selectToken(src: string, i: integer) {
        let p = Parser(toks: tokenize(src), pos: 1, errors: [])
        let saved = p.toks
        p.toks = [...p.toks, token("end", "!")]
        let t = saved[i] ?? token("absent", "?")
        (t.text, p.toks[-1].text, isMissing(saved[i]))
      }
      function fromPosition(src: string, i: integer) {
        let ts = tokenize(src)
        let p = Parser(toks: [ts[i], token("end", "!")], pos: 1, errors: [])
        let firstToken = p.toks[1] ?? token("absent", "?")
        (isMissing(p.toks[1]), firstToken.text, p.toks[2].text)
      }
      function unsafeCopy(src: string, i: integer) {
        let p = Parser(toks: tokenize(src), pos: 1, errors: [])
        p.toks = [...p.toks, p.toks[i]]
        length(p.toks)
      }
    `
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('source', 'string');
  ce.declare('pos', 'integer');
  const build = (name: string) => compile(
    ce.function(name, [ce.symbol('source'), ce.symbol('pos')]),
    { fallback: false, constantFold }
  );
  const scan = build('scan');
  const select = build('selectToken');
  const fromPosition = build('fromPosition');
  expect(() => build('unsafeCopy')).toThrow(/declared tuple type/);
  for (const source of ['', 'let x', 'x != "👩‍🔬"']) {
    for (const pos of [1, 2, 0, -1, -2, 8]) {
      const args = [ce.string(source), ce.number(pos)];
      const reference = (name: string) => ce.function(name, args).evaluate().json;
      if (pos === 1 || (pos === 2 && source !== '')) {
        const [current, next, last, size] = scan.run!({ source, pos });
        expect(['Tuple', ...[current, next, last].map((s) => ce.string(s).json), size])
          .toEqual(reference('scan'));
      }
      const [text, end, missing] = select.run!({ source, pos });
      expect(['Tuple', ce.string(text).json, ce.string(end).json, missing ? 'True' : 'False'])
        .toEqual(reference('selectToken'));
      const [absent, first, marker] = fromPosition.run!({ source, pos });
      expect([
        'Tuple',
        absent ? 'True' : 'False',
        ce.string(first).json,
        ce.string(marker).json,
      ]).toEqual(reference('fromPosition'));
    }
  }
});

test('a computed tuple list keeps its scoped constructor, including when empty', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { diagnostics } = executeEpsil(ce, `
    type entry = tuple<name: string, id: integer>
    type batch = object{items: list<entry>}
    function make(n: integer) -> list<entry> {
      let xs: list<entry> = []
      for i in 1..n { xs = [...xs, entry("ok", i)] }
      xs
    }
    function lastId(n: integer) {
      let b = batch(items: make(n))
      let x = b.items[-1] ?? entry("empty", -1)
      x.id
    }
    function duplicate(n: integer) {
      let b = batch(items: make(n))
      b.items = [...b.items, b.items[n]?!]
      b.items[-1].id
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('sizeN', 'integer');
  const build = (name: string) =>
    compile(ce.function(name, [ce.symbol('sizeN')]), { fallback: false });
  const last = build('lastId');
  const duplicate = build('duplicate');
  ce.pushScope();
  try {
    executeEpsil(ce, 'type entry = tuple<id: string, name: string>');
    expect(last.run!({ sizeN: 3 })).toBe(3);
    expect(last.run!({ sizeN: 0 })).toBe(-1);
    expect(duplicate.run!({ sizeN: 2 })).toBe(2);
    expect(() => duplicate.run!({ sizeN: 0 })).toThrow(/expected-present/);
  } finally {
    ce.popScope();
  }
});

test('iterate captured tuples after replacing the field and during an append', () => {
  const { ce } = monkey();
  const { diagnostics } = executeEpsil(ce, `
    function collect(t: SymTab) {
      let free = t.free
      defineFree(t, sym("next", "LOCAL", 5))
      let n = 0
      for f in free { n = n * 10 + f.index }
      for f in t.free { defineFree(t, f) }
      (n, length(free), length(t.free))
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const table = executeEpsil(ce, 'c0.syms').value;
  const code = compile(ce.function('collect', [table]), { fallback: false });
  expect(code.run!({})).toEqual([0, 0, 2]);
  expect(code.run!({})).toEqual([55, 2, 6]);
});

test.each([2, -2, 0, 10])('take %i object references without copying them', (n) => {
  const { ce, value } = setup();
  const { diagnostics } = executeEpsil(ce, `
    function retain(s: Stack, count: integer) {
      s.items = take(s.items, count)
      length(s.items)
    }
    stack.items = [a, a, b]
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const before = executeEpsil(ce, 'stack.items').value;
  const call = ce.function('retain', [value, ce.number(n)]);
  const count = Math.min(3, Math.abs(n));
  expect(compile(call, { fallback: false }).run!({})).toBe(count);
  const after = executeEpsil(ce, 'stack.items').value;
  for (let i = 1; i <= count; i++)
    expect(after.at(i)).toBe(before.at(n < 0 ? 3 - count + i : i));
});

test('decline a captured tuple list returned inside a record', () => {
  const { ce, value } = monkey();
  executeEpsil(ce, `
    function leak(c: Compiler) { let free = c.syms.free; (free, 1) }
  `);
  expect(() => compile(ce.function('leak', [value]), { fallback: false }))
    .toThrow(/a local object used outside/);
});

test('keep saved instruction bytes after replacing an integer list', () => {
  const { ce, value } = monkey();
  const { diagnostics } = executeEpsil(ce, `
    function save(c: Compiler) -> list<integer> {
      let ins = c.scopes[-1].ins
      emit(c, OpPop)
      ins
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const code = compile(ce.function('save', [value]), { fallback: false });
  expect(code.run!({})).toEqual([]);
  expect(code.run!({})).toEqual([ce.expr('OpPop').evaluate().re]);
});

test('take captures its source before evaluating the count', () => {
  const { ce, value } = setup();
  const { diagnostics } = executeEpsil(ce, `
    function extend(s: Stack) {
      s.items = [...s.items, Entry(pos: 25)]
      -1
    }
    function retain(s: Stack) {
      s.items = take(s.items, extend(s))
      s.items[1].pos
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const call = ce.function('retain', [value]);
  expect(compile(call, { fallback: false }).run!({})).toBe(3);
  expect(isObject(value) && value._field('items')?.operator).toBe('Take');
});

test('a tuple loop recognizes a stored absence marker', () => {
  const { ce } = monkey();
  const { value, diagnostics } = executeEpsil(ce, `
    function absentCount(t: SymTab) {
      let count = 0
      for f in t.free { if isMissing(f) { count = count + 1 } }
      count
    }
    SymTab(store: {}, outer: [], numDefs: 0, free: [missing, sym("x", "LOCAL", 0)])
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const call = ce.function('absentCount', [value]);
  expect(call.evaluate().re).toBe(1);
  expect(compile(call, { fallback: false }).run!({})).toBe(1);
});

test('an absent parent fails before replacing the child', () => {
  const { ce, value } = monkey();
  const root = executeEpsil(ce, 'c0.syms').value;
  executeEpsil(ce, `
    function restore(c: Compiler) {
      c.syms = c.syms.outer[1]?!
      c.syms.numDefs
    }
  `);
  const code = compile(ce.function('restore', [value]), { fallback: false });
  expect(() => code.run!({})).toThrow(/expected-present/);
  expect(executeEpsil(ce, 'c0.syms').value).toBe(root);
});

test('a constructed parent shares its children and can replace one', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, `
    type Cell = object{n: integer}
    type PairBox = object{left: Cell, tag: integer, right: Cell, errors: list<string>}
    type State = object{pair: PairBox}
    function update(s: State, report: boolean) {
      let cell = Cell(n: 1)
      let p = PairBox(left: cell, tag: 7, right: cell, errors: [])
      p.left.n = 4
      let first = p.right
      p.right = Cell(n: 9)
      if report { p.errors = [...p.errors, "note"] }
      s.pair = p
      (first.n, p.tag, p.right.n)
    }
    State(pair: PairBox(left: Cell(n: 0), tag: 0, right: Cell(n: 0), errors: []))
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  if (!isObject(value)) throw new Error('Expected a state');
  ce.declare('report', 'boolean');
  const call = ce.function('update', [value, ce.expr('report')]);
  const run = compile(call, { fallback: false }).run!;
  expect(run({ report: true })).toEqual([4, 7, 9]);
  const first = value._field('pair');
  ce.pushScope();
  try {
    executeEpsil(ce, 'type Cell = object{n: string}');
    expect(run({ report: false })).toEqual([4, 7, 9]);
  } finally {
    ce.popScope();
  }
  const second = value._field('pair');
  if (!isObject(first) || !isObject(second)) throw new Error('Expected pairs');
  expect(first._field('left')).not.toBe(second._field('left'));
  expect(first._field('errors')?.toString()).toBe('["note"]');
  expect(second._field('errors')?.toString()).toBe('[]');
});

test('a nested constructor declines a potentially absent child', () => {
  const { ce, value } = setup();
  const { diagnostics } = executeEpsil(ce, `
    type Holder = object{child: Entry}
    function readChild(s: Stack, i: integer) {
      let h = Holder(child: s.items[i])
      h.child.pos
    }
  `);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  ce.declare('index', 'integer');
  const call = ce.function('readChild', [value, ce.expr('index')]);
  expect(() => compile(call, { fallback: false })).toThrow(
    /an object field without a concrete value/
  );
});
