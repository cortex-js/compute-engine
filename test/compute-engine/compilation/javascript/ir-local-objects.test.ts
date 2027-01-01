import { isObject } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const ce = new ComputeEngine();
ce.jit = 'off';
const seen: number[] = [];
ce.declare('observe', {
  signature: '(any) -> integer',
  pure: false,
  evaluate: ([x]) => {
    seen.push(x.re);
    return ce.One;
  },
});
const setup = executeEpsil(ce, `
type Counter = object{size: integer}
type Table = object{items: array<integer>, size: integer}
function counter(n: integer) -> Counter { Counter(size: n) }
function bump(h: Counter) { h.size = h.size + 1; h.size }
function selectCounter(h: Counter) -> Counter { h.size = h.size + 10; h }
function order(n: integer) {
  let h = counter(n)
  selectCounter(h).size := bump(h) * 2
  h.size
}
function example(n: integer) {
  let h = counter(n)
  let alias = h
  let before = h.size
  for k in 1..3 { alias.size = alias.size + k }
  before + h.size
}
function table(n: integer) {
  let a = arrayFrom([n, 2], "integer")
  let b = Table(size: 2, items: a)
  b.items[b.size] = a[1]
  b.size = 1
  a[b.size] = 4
  (a[2], b.items[1])
}
function escape(n: integer) { (counter(n), n) }
function capture(n: integer) { observe(counter(n)) }
function bad(n: integer) { let a = counter(n); a.size = n / 2; a.size }
function replace(n: integer) {
  let a = Table(size: 1, items: arrayFrom([0], "integer"))
  a.items = arrayFrom([n], "integer")
  a.items[1]
}
type Label = object{text: string}
function label(n: integer) { let l = Label(text: "abc"); length(l.text) }
let c = counter(7)
function external(n: integer) { c.size + n }
`);

test('local stores preserve receiver order, aliasing and fresh state', () => {
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  for (const [name, expected] of [['order', 28], ['example', 12]] as const) {
    const call = ce.expr([name, 3]);
    expect(call.evaluate().re).toBe(expected);
    for (const constantFold of [true, false]) {
      const code = compile(call, { fallback: false, constantFold });
      expect(code.run!({})).toBe(expected);
      expect(code.run!({})).toBe(expected);
    }
  }
  const call = ce.expr(['table', 3]);
  expect([...call.evaluate().each()].map((x) => x.re)).toEqual([3, 4]);
  expect(compile(call, { fallback: false }).run!({})).toEqual([3, 4]);
});

test.each(['counter', 'escape', 'capture', 'bad', 'replace', 'label', 'external'])(
  'declines %s without calling the host',
  (name) => {
    expect(() => compile(ce.expr([name, 3]), { fallback: false })).toThrow(
      /Could not compile/
    );
    expect(seen).toEqual([]);
  }
);

test('no object inputs or other targets', () => {
  const fn = ce.expr(['Function', ['bump', 'arg'], ['Typed', 'arg', "'Counter'"]]);
  expect(compile(fn).success).toBe(false);
  const call = ce.expr(['example', 3]);
  for (const to of ['glsl', 'interval-js'] as const)
    expect(compile(call, { to }).success).toBe(false);
  for (const mode of ['bigint', 'complex'] as const)
    expect(compile(call, { mode }).success).toBe(false);
});

describe('Direct engine object operands', () => {
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const program = executeEpsil(engine, `
    type Queue = object{size: integer, items: array<number>}
    function put(x: number, q: Queue, alias: Queue) {
      q.size = q.size + 1
      alias.items[alias.size] = x
    }
    function unused(n: integer) -> nothing { let x = n }
    function contents(q: Queue) { (q.size, q.items[1], q.items[2]) }
    function emptyQueue() { Queue(size: 0, items: arrayFrom([0, 0], "number")) }
    function takeOne(q: Queue, alias: Queue) {
      let n = q.size
      q.items[n] = q.items[n] + 1
      q.size = n - 1
      (alias.items[n], alias.size)
    }
    function readTop(q: Queue) { q.items[q.size] }
    function change(q: Queue) { q.items = arrayFrom([7], "number"); q.size = 1 }
    function returnQueue(q: Queue) { q }
    type Entry = object{items: array<integer>, size: integer}
    function badRead(q: Entry) { q.size = q.items[q.size]; q.size }
    function entrySize(q: Entry) { q.size }
    let entry = Entry(items: arrayFrom([1], "integer"), size: 0)
    type TextBox = object{text: string}
    function readText(b: TextBox) { length(b.text) }
    let box = TextBox(text: "abc")
    let q1 = Queue(size: 2, items: arrayFrom([3, 5], "number"))
    let q2 = Queue(size: 2, items: arrayFrom([3, 5], "number"))
  `);

  test.each([false, true])('direct procedures with folding %s', (constantFold) => {
    const fresh = () => engine.function('emptyQueue', []).evaluate();
    const q = fresh();
    const reference = fresh();
    const put = (x: typeof q) => engine.function('put', [engine.number(7), x, x]);
    const options = { fallback: false, constantFold };
    const code = compile(put(q), options);
    const state = (x: typeof q) =>
      engine.function('contents', [x]).evaluate().json;
    expect(state(q)).toEqual(['Tuple', 0, 0, 0]);
    for (const size of [1, 2]) {
      expect(put(reference).evaluate().isSame(engine.Nothing)).toBe(true);
      expect(code.run!({})).toBeNaN();
      expect(state(q)).toEqual(state(reference));
      expect(state(q)).toEqual(['Tuple', size, 7, size === 1 ? 0 : 7]);
    }
    expect(() => compile(engine.function('List', [put(q)]), options))
      .toThrow(/whose value Nothing is read/);
    expect(() => compile(engine.function('unused', [engine.One]), options))
      .toThrow(/whose value Nothing is read/);
  });

  test('a declared procedure that returns a number still declines', () => {
    const invalid = executeEpsil(engine, 'function wrong(q: Queue) -> nothing { q.size }');
    expect(invalid.diagnostics.some((d) => d.code === 'incompatible-type')).toBe(true);
    const call = engine.function('wrong', [engine.expr('q1').evaluate()]);
    expect(() => compile(call, { fallback: false })).toThrow(
      /whose value is not Nothing/
    );
  });

  test.each([false, true])('shared fields with folding %s', (constantFold) => {
    expect(program.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const q = engine.expr(constantFold ? 'q1' : 'q2').evaluate();
    const options = { fallback: false, constantFold };
    const top = compile(engine.function('readTop', [q]), options);
    const take = compile(engine.function('takeOne', [q, q]), options);
    expect(top.run!({})).toBe(5);
    expect(take.run!({})).toEqual([6, 1]);
    expect(top.run!({})).toBe(3);
    expect(engine.function('readTop', [q]).evaluate().re).toBe(3);
    engine.function('change', [q]).evaluate();
    expect(top.run!({})).toBe(7);
    expect(take.run!({})).toEqual([8, 0]);
  });

  test('an out-of-range read leaves the integer field unchanged', () => {
    const entry = engine.expr('entry').evaluate();
    const call = engine.function('badRead', [entry]);
    const size = engine.function('entrySize', [entry]);
    expect(call.evaluate().operator).toBe('Error');
    expect(size.evaluate().re).toBe(0);
    for (const constantFold of [false, true]) {
      const code = compile(call, { fallback: false, constantFold });
      expect(() => code.run!({})).toThrow(TypeError);
      expect(size.evaluate().re).toBe(0);
    }
  });

  test('declines an escaping reference and an unsupported layout', () => {
    const call = engine.function('returnQueue', [engine.expr('q1').evaluate()]);
    const text = engine.function('readText', [engine.expr('box').evaluate()]);
    for (const x of [call, text])
      expect(() => compile(x, { fallback: false })).toThrow(/Could not compile/);
  });
});

describe('Real state in JavaScript objects', () => {
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const setup = executeEpsil(engine, `
    type State = object{total: real, previous: number}
    function step(s: State, x: real) {
      s.total = s.total + x / 2
      let y = s.total + s.previous
      s.previous = x
      y
    }
    function series(n: integer) {
      let s = State(total: 0, previous: 1)
      for k in 1..n { step(s, k) }
      s.total + s.previous
    }
    function readPrevious(s: State) { s.previous }
    function readTotal(s: State) { s.total }
    function setPrevious(s: State, x: number) { s.previous = x }
    function invert(s: State, x: real) { s.total = 1 / x; s.total }
    function testDiv(x: real) {
      let s = State(total: 1 / x, previous: 0)
      1 / s.total
    }
    function put(s: State, x: number) { s.previous = x; s.previous }
    let special = State(total: 0, previous: 1)
    let a = State(total: 0, previous: 1)
    let b = State(total: 0, previous: 1)
    let other = State(total: 3, previous: 0)
  `);

  test.each([true, false])('numeric updates with constantFold=%s', (constantFold) => {
    expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const options = { fallback: false, constantFold };
    const s = engine.expr(constantFold ? 'a' : 'b').evaluate();
    const call = engine.function('step', [s, engine.number(3)]);
    const step = compile(call, options);
    expect(step.run!({})).toBe(2.5);
    expect(step.run!({})).toBe(6);
    expect(engine.function('readTotal', [s]).evaluate().re).toBe(3);
    expect(engine.function('readPrevious', [s]).evaluate().re).toBe(3);

    const fn = engine.expr(['Function', ['series', 'n'], ['Typed', 'n', "'integer'"]]);
    const series = compile(fn, options);
    for (const n of [3, 4, 10]) {
      const expected = n * (n + 1) / 4 + n;
      expect(engine.expr(['series', n]).evaluate().re).toBe(expected);
      expect(series.run!(n)).toBe(expected);
    }
  });

  test('a later complex value is never projected onto the real axis', () => {
    const s = engine.expr('other').evaluate();
    const read = engine.function('readPrevious', [s]);
    const code = compile(read, { fallback: false });
    expect(code.run!({})).toBe(0);
    engine.function('setPrevious', [s, engine.number({ re: 2, im: 3 })]).evaluate();
    expect(read.evaluate().im).toBe(3);
    expect(() => code.run!({})).toThrow(TypeError);
  });

  test('a real field rejects an infinite initializer before its reciprocal', () => {
    const call = engine.expr(['testDiv', 0]);
    const code = compile(call, { fallback: false, constantFold: false });
    expect(() => code.run!({})).toThrow(TypeError);
  });

  test('a number field preserves nonfinite stores across compiled calls', () => {
    const s = engine.expr('special').evaluate();
    const options = { fallback: false, constantFold: false };
    const read = compile(engine.function('readPrevious', [s]), options);
    for (const x of [NaN, Infinity, -Infinity]) {
      const call = engine.function('put', [s, engine.number(x)]);
      expect(compile(call, options).run!({})).toBe(x);
      expect(read.run!({})).toBe(x);
    }
  });

  test('an infinite store leaves a real field unchanged', () => {
    const s = engine.expr('other').evaluate();
    const call = engine.function('invert', [s, engine.Zero]);
    const code = compile(call, { fallback: false, constantFold: false });
    expect(() => code.run!({})).toThrow(TypeError);
    expect(engine.function('readTotal', [s]).evaluate().re).toBe(3);
  });
});

describe('String keys in live integer dictionaries', () => {
  test('a host call cannot receive a character reboxed as a string', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    engine.declare('isCharHost', {
      signature: '(any) -> boolean',
      pure: false,
      evaluate: ([x]) => x._kind === 'character' ? engine.True : engine.False,
    });
    const setup = executeEpsil(engine, `
      function checkHost(x) { isCharHost(x) }
    `);
    expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    for (const name of ['isCharHost', 'checkHost']) {
      const call = engine.function(name, [engine.character('x')]);
      expect(call.evaluate().symbol).toBe('True');
      expect(() => compile(call, { fallback: false, constantFold: false }))
        .toThrow(/Could not compile/);
    }
  });

  test('a symbolic entry throws, integer keys and local construction decline', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    engine.declare('z', 'integer');
    const setup = executeEpsil(engine, `
      type Index = object{slots: dictionary<integer>}
      let table = Index(slots: {"symbol": z})
      function getKey(t: Index, s: string) { t.slots[s] ?? -1 }
      function getNumber(t: Index, k: integer) { t.slots[k] ?? -1 }
      function localIndex(s: string) {
        let t = Index(slots: {"a": 1})
        t.slots[s] ?? -1
      }
    `);
    expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const table = engine.expr('table').evaluate();
    const options = { fallback: false, constantFold: false };
    const read = engine.function('getKey', [table, engine.string('symbol')]);
    expect(read.evaluate().symbol).toBe('z');
    const code = compile(read, options);
    expect(() => code.run!({})).toThrow(TypeError);
    const numeric = engine.function('getNumber', [table, engine.One]);
    const local = engine.function('localIndex', [engine.string('a')]);
    expect(local.evaluate().re).toBe(1);
    for (const call of [numeric, local])
      expect(() => compile(call, options)).toThrow(/Could not compile/);
  });

  test.each([true, false])('lookups with constantFold=%s', (constantFold) => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const setup = executeEpsil(engine, `
      type Index = object{slots: dictionary<integer>, labels: list<string>, size: integer}
      function child(t: Index, node: integer, c) {
        t.slots["{node}:{c}"] ?? -1
      }
      function find(t: Index, k: integer) {
        let s = t.slots["{k}"]
        if isMissing(s) { -1 } else { s }
      }
      function put(t: Index, k: string, v: integer) {
        t.slots = replaceAt(t.slots, k, v)
      }
      function byKey(t: Index, k) { t.slots[k] ?? -1 }
      function sizeOf(t: Index) { t.size }
      function labelsOf(t: Index) { t.labels }
      function slotsOf(t: Index) { t.slots }
      let table = Index(slots: {}, labels: ["x"], size: 3)
    `);
    expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const table = engine.expr('table').evaluate();
    const options = { fallback: false, constantFold };
    const children = [engine.string('x'), engine.character('x')].map((c) =>
      engine.function('child', [table, engine.One, c])
    );
    const find = engine.function('find', [table, engine.number(12)]);
    const reads = children.map((child) => compile(child, options));
    const get = compile(find, options);
    for (const expected of [-1, 0, 11, -3]) {
      if (expected !== -1)
        for (const key of ['1:x', '12'])
          engine.function('put', [
            table, engine.string(key), engine.number(expected),
          ]).evaluate();
      for (const child of children) expect(child.evaluate().re).toBe(expected);
      expect(find.evaluate().re).toBe(expected);
      for (const read of reads) expect(read.run!({})).toBe(expected);
      expect(get.run!({})).toBe(expected);
    }
    const key = engine.character('👩‍🔬');
    const byKey = engine.function('byKey', [table, key]);
    const lookup = compile(byKey, options);
    expect(lookup.run!({})).toBe(-1);
    engine.function('put', [table, engine.string('👩‍🔬'), engine.One]).evaluate();
    expect(byKey.evaluate().re).toBe(1);
    expect(lookup.run!({})).toBe(1);
    const size = engine.function('sizeOf', [table]);
    expect(compile(size, options).run!({})).toBe(3);
    for (const name of ['labelsOf', 'slotsOf']) {
      const call = engine.function(name, [table]);
      expect(() => compile(call, options)).toThrow(/Could not compile/);
    }
    const write = engine.function('put', [table, engine.string('x'), engine.One]);
    expect(compile(write, options).run!({})).toBeNaN();
    expect(engine.function('byKey', [table, engine.string('x')]).evaluate().re)
      .toBe(1);
  });

  test.each([true, false])('copy and store with constantFold=%s', (constantFold) => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const setup = executeEpsil(engine, `
      type Index = object{slots: dictionary<integer>}
      function write(t: Index, k: string, v: integer) {
        t.slots = replaceAt(t.slots, k, v)
        t.slots[k] ?? -1
      }
      function badKey(t: Index, s: string) {
        t.slots = replaceAt(t.slots, s[1] ?? "", 1)
        1
      }
      function erase(t: Index, k: string) {
        t.slots = deleteAt(t.slots, k)
        t.slots[k] ?? -1
      }
      function change(t: Index) -> string {
        t.slots = replaceAt(t.slots, "during", 9)
        "outside"
      }
      function ordered(t: Index) {
        t.slots = replaceAt(t.slots, change(t), 3)
        t.slots["during"] ?? -1
      }
      let left = Index(slots: {})
      let right = Index(slots: {})
      let failed = Index(slots: {})
    `);
    expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const left = engine.expr('left').evaluate();
    const right = engine.expr('right').evaluate();
    if (!isObject(left) || !isObject(right)) throw new Error('Expected objects');
    const options = { fallback: false, constantFold };
    const slots = () => right._field('slots');
    const badKey = engine.function('badKey', [right, engine.string('abc')]);
    const initial = slots();
    expect(() => compile(badKey, options)).toThrow(/proven string key/);
    expect(slots() === initial).toBe(true);
    // The interpreter stores the failed value in the field
    // (`docs/ERROR-MODEL.md`, §3).
    const failed = engine.expr('failed').evaluate();
    if (!isObject(failed)) throw new Error('Expected an object');
    const failure = engine
      .function('badKey', [failed, engine.string('abc')])
      .evaluate();
    expect(failure.operator).toBe('Error');
    expect(failed._field('slots').json).toEqual(failure.json);
    const update = (k: string, v?: number) => {
      const args = [engine.string(k)];
      if (v !== undefined) args.push(engine.number(v));
      const name = v === undefined ? 'erase' : 'write';
      const before = slots();
      const code = compile(engine.function(name, [right, ...args]), options);
      expect(slots()).toBe(before);
      const expected = engine.function(name, [left, ...args]).evaluate();
      expect(code.run!({})).toBe(expected.re);
      expect(slots().json).toEqual(left._field('slots').json);
    };
    const original = slots();
    update('a', 2);
    expect(original.json).toEqual({ dict: {} });
    update('__proto__', 0);
    update('a', -3);
    const before = slots();
    update('absent');
    expect(slots()).toBe(before);
    update('a');
    update('__proto__');
    const order = compile(engine.function('ordered', [right]), options);
    expect(order.run!({})).toBe(engine.function('ordered', [left]).evaluate().re);
    expect(slots().json).toEqual({ dict: { outside: 3 } });
    const bad = compile(engine.function('write', [
      right, engine.string(''), engine.One,
    ]), options);
    const saved = slots();
    expect(() => bad.run!({})).toThrow(/non-empty string key/);
    expect(slots()).toBe(saved);
  });
});

describe('a character list on a direct object argument', () => {
  const engine = new ComputeEngine();
  engine.jit = 'off';
  engine.declare('inspectCell', {
    signature: '(any) -> boolean',
    pure: false,
    evaluate: ([x]) => x._kind === 'character' ? engine.True : engine.False,
  });
  const program = executeEpsil(engine, `
    type Cursor = object{cs: list<character>, pos: integer}
    function cursor(s: string, i: integer) { Cursor(cs: characters(s), pos: i) }
    function atEnd(c: Cursor) { c.pos > length(c.cs) }
    function peek(c: Cursor) { "" if atEnd(c) else c.cs[c.pos] }
    function advance(c: Cursor) {
      let ch = peek(c)
      c.pos = c.pos + 1
      ch
    }
    function position(c: Cursor) { c.pos }
    function resetText(c: Cursor, s: string) { c.cs = characters(s) }
    function missingCell(c: Cursor) { isMissing(peek(c)) }
    function matches(c: Cursor) { peek(c) == "é" }
    function inspectPeek(c: Cursor) { inspectCell(peek(c)) }
    function inspectDirect(c: Cursor) { inspectCell(c.cs[c.pos]) }
    function allCells(c: Cursor) { c.cs }
    function readWord(c: Cursor, w: string) {
      let n = length(w)
      let ok = stringJoin(c.cs[c.pos..(c.pos + n - 1)]) == w
      c.pos = c.pos + n
      ok
    }
  `);
  const cursor = (text: string, i: number) =>
    engine.function('cursor', [engine.string(text), engine.number(i)]).evaluate();

  test.each([true, false])('reads with constantFold=%s', (constantFold) => {
    expect(program.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const options = { fallback: false, constantFold };
    const c = cursor('e\u0301👩‍🔬', -3);
    const reference = cursor('e\u0301👩‍🔬', -3);
    const run = (name: string) =>
      compile(engine.function(name, [c]), options).run!;
    const advance = run('advance');
    const missing = run('missingCell');
    const matches = run('matches');
    const end = run('atEnd');
    const position = run('position');
    for (const expected of [undefined, 'é', '👩‍🔬', undefined, 'é', '👩‍🔬', '']) {
      expect(missing({})).toBe(expected === undefined);
      expect(matches({})).toBe(expected === 'é');
      expect(end({})).toBe(expected === '');
      const value = engine.function('advance', [reference]).evaluate();
      expect(value.symbol === 'Missing' ? undefined : value.string).toBe(expected);
      expect(advance({})).toBe(expected);
      expect(position({})).toBe(engine.function('position', [reference]).evaluate().re);
    }
    const replace = engine.function('resetText', [c, engine.string('abcde')]);
    replace.evaluate();
    expect(advance({})).toBe('d');
    for (const name of ['inspectPeek', 'inspectDirect', 'allCells']) {
      const call = engine.function(name, [c]);
      if (name !== 'allCells') expect(call.evaluate().symbol).toBe('True');
      expect(() => compile(call, options)).toThrow(/Could not compile/);
    }
    expect(() => compile(replace, options)).toThrow(/Could not compile/);
    expect(compile(engine.function('peek', [cursor('', 1)]), options).run!({})).toBe('');
  });

  test.each([true, false])('joins with constantFold=%s', (constantFold) => {
    const c = cursor('a👩‍🔬ab', 1);
    const reference = cursor('a👩‍🔬ab', 1);
    const word = engine.string('a👩‍🔬');
    const interpreted = engine.function('readWord', [reference, word]);
    const options = { fallback: false, constantFold };
    const read = compile(engine.function('readWord', [c, word]), options);
    const pos = compile(engine.function('position', [c]), options);
    for (const expected of [true, false]) {
      expect(interpreted.evaluate().symbol).toBe(expected ? 'True' : 'False');
      expect(read.run!({})).toBe(expected);
      expect(pos.run!({})).toBe(engine.function('position', [reference]).evaluate().re);
    }
    expect(interpreted.evaluate().operator).toBe('Error');
    expect(() => read.run!({})).toThrow(/Missing character/);
    expect(pos.run!({})).toBe(5);
  });
});

describe('copying a ring before replacing its storage', () => {
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const program = executeEpsil(engine, `
    type Ring = object{cells: array<number>, front: integer, n: integer}
    function ring() { Ring(cells: arrayFrom([3,4,1,2], "number"), front: 3, n: 4) }
    function slot(d: Ring, i: integer) {
      (d.front + i - 2) % length(d.cells) + 1
    }
    function grow(d: Ring) {
      let xs = [d.cells[slot(d, i)] for i in 1..d.n]
      d.cells = arrayFrom([...xs, ...repeat(0, d.n)], "number")
      d.front = 1
    }
    function typedGrow(d: Ring) {
      let xs: list<number> = [d.cells[slot(d, i)] for i in 1..d.n]
      d.cells = arrayFrom([...xs, ...repeat(0, d.n)], "number")
      d.front = 1
    }
    function push(d: Ring, x: number) {
      if d.n == length(d.cells) { grow(d) }
      d.n = d.n + 1
      d.cells[slot(d, d.n)] = x
    }
    function contents(d: Ring) { listFrom(d.cells) }
    function oldCells(d: Ring) {
      let old = d.cells
      grow(d)
      listFrom(old)
    }
    function nextIndex(d: Ring, i: integer) { d.front = i; i }
    function changesIndex(d: Ring) {
      let xs = [d.cells[nextIndex(d, i)] for i in 1..d.n]
      d.cells = arrayFrom(xs, "number")
    }
    function delayed(d: Ring) {
      let xs = [d.cells[i] for i in 1..d.n]
      d.cells[1] = 0
      d.cells = arrayFrom(xs, "number")
    }
    function reused(d: Ring) {
      let xs = [d.cells[i] for i in 1..d.n]
      d.cells = arrayFrom(xs, "number")
      d.cells[1] = 0
      sum(xs)
    }
    function share(d: Ring, other: Ring) { d.cells = other.cells }
  `);
  const fresh = () => engine.function('ring', []).evaluate();

  test.each([false, true])('grows only when full, folding %s', (constantFold) => {
    expect(program.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const options = { fallback: false, constantFold };
    const a = fresh();
    const b = fresh();
    const push = (x: typeof a) => engine.function('push', [x, engine.number(7)]);
    const code = compile(push(a), options);
    const read = compile(engine.function('contents', [a]), options);
    expect(read.run!({})).toEqual([3, 4, 1, 2]);
    for (let i = 0; i < 6; i++) {
      expect(push(b).evaluate().isSame(engine.Nothing)).toBe(true);
      expect(code.run!({})).toBeNaN();
      expect(read.run!({})).toEqual(
        [...engine.function('contents', [b]).evaluate().each()].map((x) => x.re)
      );
    }
    const d = fresh();
    const old = compile(engine.function('oldCells', [d]), options);
    expect(old.run!({})).toEqual([3, 4, 1, 2]);
    expect(engine.function('contents', [d]).evaluate().json).toEqual([
      'List', 1, 2, 3, 4, 0, 0, 0, 0,
    ]);
  });

  test.each([false, true])('CE-2726 typed copy, folding %s', (constantFold) => {
    const d = fresh();
    const grow = engine.function('typedGrow', [d]);
    compile(grow, { fallback: false, constantFold }).run!({});
    expect(engine.function('contents', [d]).evaluate().json).toEqual([
      'List', 1, 2, 3, 4, 0, 0, 0, 0,
    ]);
  });

  test.each(['changesIndex', 'delayed', 'reused', 'share'])(
    'declines %s without changing the ring',
    (name) => {
      const d = fresh();
      const call = engine.function(name, name === 'share' ? [d, fresh()] : [d]);
      expect(() => compile(call, { fallback: false })).toThrow(/Could not compile/);
      expect(engine.function('contents', [d]).evaluate().json).toEqual([
        'List', 3, 4, 1, 2,
      ]);
    }
  );
});

test.each([true, false])('append a message to a live string list with constantFold=%s', (constantFold) => {
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const setup = executeEpsil(engine, `
    type LogBook = object{errors: list<string>}
    function addMessage(t: LogBook, msg: string) {
      t.errors = [...t.errors, msg]
      msg
    }
    function badMessage(t: LogBook, s: string) {
      t.errors = [...t.errors, s[1] ?? ""]
      1
    }
    function during(t: LogBook) -> string { addMessage(t, "inner"); "outer" }
    function ordered(t: LogBook) {
      t.errors = [...t.errors, during(t)]
      1
    }
    let left = LogBook(errors: [])
    let right = LogBook(errors: [])
  `);
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const left = engine.expr('left').evaluate();
  const right = engine.expr('right').evaluate();
  if (!isObject(left) || !isObject(right)) throw new Error('Expected objects');
  const errors = () => right._field('errors');
  const before = errors();
  const add = (t: typeof right) => engine.function('addMessage', [t, engine.string('oops')]);
  const options = { fallback: false, constantFold };
  const bad = engine.function('badMessage', [right, engine.string('abc')]);
  expect(bad.evaluate().operator).toBe('Error');
  expect(() => compile(bad, options)).toThrow(/scalar string/);
  const code = compile(add(right), options);
  expect(errors()).toBe(before);
  for (let i = 0; i < 2; i++) {
    expect(code.run!({})).toBe(add(left).evaluate().string);
    expect(errors().json).toEqual(left._field('errors').json);
  }
  expect(before.nops).toBe(0);
  const ordered = compile(engine.function('ordered', [right]), options);
  expect(ordered.run!({})).toBe(1);
  expect([...errors().each()].map((x) => x.string)).toEqual(['oops', 'oops', 'outer']);
});

test.each([false, true])('string fields bound by match, folding %s', (constantFold) => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const setup = executeEpsil(ce, `
    type Log = object{errors: list<string>, slots: dictionary<integer>}
    type node = lit(v: integer) | infixExpr(op: string, left: node, right: node)
    function report(t: Log, n: node) {
      match n {
        infixExpr(op, a, b) => {
          t.errors = [...t.errors, "unknown operator {op}"]
          t.errors = [...t.errors, op]
          t.slots = replaceAt(t.slots, "key:{op}", length(op))
          t.slots = replaceAt(t.slots, op, 42)
          length(op)
        }
        _ => 0
      }
    }
    let left = Log(errors: [], slots: {})
    let right = Log(errors: [], slots: {})
    infixExpr("👩‍🔬+", lit(1), lit(2))
  `);
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const left = ce.expr('left').evaluate();
  const right = ce.expr('right').evaluate();
  if (!isObject(left) || !isObject(right)) throw new Error('Expected objects');
  const call = ce.function('report', [right, setup.value]);
  const code = compile(call, { fallback: false, constantFold });
  const expected = ce.function('report', [left, setup.value]).evaluate();
  expect(expected.re).toBe(2);
  expect(code.run!({})).toBe(expected.re);
  for (const field of ['errors', 'slots'])
    expect(right._field(field).json).toEqual(left._field(field).json);
});

test('a positional string payload supports length and indexing', () => {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value } = executeEpsil(ce, `
    type payload = count(integer) | label(string)
    function sizeOf(p: payload) {
      match p {
        count(n) => n
        label(s) => if s[1] == "a" { length(s) } else { 0 }
      }
    }
    label("abc")
  `);
  const call = ce.function('sizeOf', [value]);
  expect(call.evaluate().re).toBe(3);
  expect(compile(call, { fallback: false }).run!({})).toBe(3);
});
