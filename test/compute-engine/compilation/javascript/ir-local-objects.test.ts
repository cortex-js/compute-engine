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
