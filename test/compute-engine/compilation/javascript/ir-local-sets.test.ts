import { readFileSync } from 'node:fs';
import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const source = readFileSync(
  'test/epsil/applications/circuits-and-control.epsil',
  'utf8'
);
const ce = new ComputeEngine();
ce.jit = 'off';
const setup = executeEpsil(ce, [
  source.slice(source.indexOf('function covers('), source.indexOf('function primeImplicants(')),
  source.slice(source.indexOf('function minimalCover('), source.indexOf('function literal(')),
  `
function letters(xs: list<string>) -> list<string> {
  let s = setFrom(xs)
  listFrom(s)
}
function ascending(xs: list<string>) -> list<string> {
  sort(listFrom(setFrom(xs)))
}
function grow(xs: list<string>) -> list<string> {
  let s = setFrom(xs)
  let a = listFrom(s)
  for i in 1..2 { a = [...a, "z"] }
  sort(a)
}
function escape(xs: list<string>) { let s = setFrom(xs); s }
function replace(xs: list<string>) {
  let s = setFrom(xs)
  s = setFrom(["a"])
  listFrom(s)
}
function wrongPredicate(xs: list<string>) -> list<string> {
  [first(filter(xs, x => x != y)) for y in xs if count(xs, x => x == y) == 1]
}
function wrongCount(xs: list<string>) -> list<string> {
  [first(filter(xs, x => x != y)) for y in xs if count(xs, x => x != y) == 0]
}
function wrongSource(xs: list<string>) -> list<string> {
  let ys = ["z"]
  [first(filter(xs, x => x == y)) for y in ys if count(ys, x => x == y) == 1]
}
`,
].join('\n'));

const strings = (xs: string[]) =>
  ['List', ...xs.map((str) => ({ str }))] as ['List', ...{ str: string }[]];
const typed = (name: string) =>
  ce.expr(['Function', [name, 'ys'], ['Typed', 'ys', "'list<string>'"]]);

test('the application and controls bind without errors', () => {
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
});

test('string sets normalize before deduplication and use descending UTF-16 order', () => {
  const xs = ['a', 'z', 'z', 'é', 'e\u0301', '\uE000', '😄'];
  const desc = ['\uE000', '😄', 'é', 'z', 'a'];
  for (const [name, expected] of [
    ['letters', desc],
    ['ascending', desc.slice().reverse()],
    ['grow', [...desc, 'z', 'z'].sort()],
  ] as const) {
    const call = ce.expr([name, strings(xs)]);
    expect([...call.evaluate().each()].map((x) => x.string)).toEqual(expected);
    for (const constantFold of [true, false]) {
      const options = { fallback: false, constantFold };
      const code = compile(typed(name), options);
      expect(code.freeSymbols ?? []).toEqual([]);
      expect(code.run!(xs)).toEqual(expected);
      expect(code.run!([])).toEqual(name === 'grow' ? ['z', 'z'] : []);
      expect(code.run!(xs)).toEqual(expected);
      expect(compile(call, options).run!({})).toEqual(expected);
    }
  }
  expect(xs[4]).toBe('e\u0301');
});

test.each(['escape', 'replace', 'wrongPredicate', 'wrongCount', 'wrongSource'])(
  '%s cannot use a list in place of a set or assume the first match exists',
  (name) => {
    expect(() => compile(typed(name), { fallback: false })).toThrow(/Could not compile/);
  }
);

const cases = [
  {
    primes: ['--10', '-0-0', '-00-', '0-01', '01-1', '011-'],
    terms: [0, 1, 2, 5, 6, 7, 8, 9, 10, 14],
    spare: [],
    cover: ['--10', '-00-', '01-1'],
  },
  {
    primes: ['-100', '1--0', '1-1-', '10--'],
    terms: [4, 8, 10, 11, 12, 15],
    spare: [9, 14],
    cover: ['-100', '1--0', '1-1-'],
  },
];

test.each(cases)('minimalCover on $terms', ({ primes, terms, spare, cover }) => {
  const call = ce.expr(['minimalCover', strings(primes), ['List', ...terms]]);
  expect([...call.evaluate().each()].map((x) => x.string)).toEqual(cover);
  for (const constantFold of [true, false]) {
    const f = compile(call, { fallback: false, constantFold });
    expect(f.freeSymbols ?? []).toEqual([]);
    for (let run = 0; run < 2; run++) {
      const result = f.run!({}) as string[];
      expect(result).toEqual(cover);
      for (let n = 0; n < 16; n++) {
        if (spare.includes(n)) continue;
        const match = result.some((pattern) =>
          [...pattern].every((c, k) => c === '-' || Number(c) === ((n >> (3 - k)) & 1))
        );
        expect(match).toBe(terms.includes(n));
      }
    }
  }
});

test('the best prime may be absent for an arbitrary list input', () => {
  const fn = ce.expr(['Function', ['minimalCover', 'ps', 'ms'],
    ['Typed', 'ps', "'list<string>'"], ['Typed', 'ms', "'list<integer>'"]]);
  expect(() => compile(fn, { fallback: false })).toThrow(/out of range/);
});

test('a raw host parameter or record field cannot escape unconditioned', () => {
  const result = executeEpsil(ce, `
type Boxed = record{items: list<string>}
function Boxed(xs: list<string>) -> Boxed { {items: xs} }
function unpackOne(b: Boxed) -> list<string> { b.items }
function readOne(xs: list<string>) -> list<string> { unpackOne(Boxed(xs)) }
function forward(xs: list<string>) -> list<string> { xs }
`);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  for (const name of ['readOne', 'forward']) {
    expect(ce.expr([name, strings(['e\u0301'])]).evaluate().at(1)?.string).toBe('é');
    for (const constantFold of [true, false])
      expect(() => compile(typed(name), { fallback: false, constantFold })).toThrow(
        /a list of strings/
      );
  }
});

test('only the eager set can snapshot a bounded array before a write', () => {
  const result = executeEpsil(ce, `
function snapshot(n: integer) {
  let a = arrayFrom([1, 2, 1], "integer<0..100>")
  let s = setFrom([a[k] for k in 1..3])
  a[1] = 7
  a[3] = 7
  n in s
}
function offEnd(n: integer) {
  let a = arrayFrom([1, 2], "integer<0..100>")
  let s = setFrom([a[k] for k in 1..n])
  listFrom(s)
}
function later(n: integer) {
  let a = arrayFrom([1, 2], "integer<0..100>")
  let l = [a[k] for k in 1..2]
  a[1] = n
  listFrom(l)
}
`);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  for (const constantFold of [true, false]) {
    const code = (name: string) => compile(
      ce.expr(['Function', [name, 'arg'], ['Typed', 'arg', "'integer'"]]),
      { fallback: false, constantFold }
    );
    const snapshot = code('snapshot');
    for (const n of [1, 2, 7]) {
      expect(ce.expr(['snapshot', n]).evaluate().isSame(n === 7 ? ce.False : ce.True)).toBe(true);
      expect(snapshot.run!(n)).toBe(n !== 7);
    }
    const expected = [...ce.expr(['offEnd', 5]).evaluate().each()].map((x) => x.re);
    expect(expected).toEqual([1, 2, NaN]);
    expect(code('offEnd').run!(5)).toEqual(expected);
    expect(() => code('later')).toThrow(/with an effect/);
  }
});

test('the karate graph takes the first unused colour at every vertex', () => {
  const g = readFileSync('test/epsil/applications/graph-algorithms.epsil', 'utf8');
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const result = executeEpsil(engine, [
    g.slice(g.indexOf('type Edge ='), g.indexOf('let petersen =')),
    g.slice(g.indexOf('function greedyColouring('), g.indexOf('function isProperColouring(')),
  ].join('\n'));
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const adj = engine.box('karateAdj').evaluate();
  const order = engine.function('largestFirst', [adj]).evaluate();
  const call = engine.function('greedyColouring', [adj, order]);
  const expected = Array<number>(34).fill(-1);
  for (const vertex of order.each()) {
    const neighbours = [...adj.at(vertex.re)!.each()].map((pair) => pair.at(1)!.re);
    let c = 0;
    while (neighbours.some((v) => expected[v - 1] === c)) c++;
    expected[vertex.re - 1] = c;
  }
  expect(Math.max(...expected)).toBe(4);
  expect([...call.evaluate().each()].map((x) => x.re)).toEqual(expected);
  for (const constantFold of [true, false]) {
    const f = compile(call, { fallback: false, constantFold });
    expect(f.freeSymbols ?? []).toEqual([]);
    for (let i = 0; i < 2; i++) expect(f.run!({})).toEqual(expected);
  }
});

test('a set comprehension binds its own index in a pipeline and type test', () => {
  const setup = executeEpsil(ce, `
function passthrough(t: string) -> string { t }
function checkPipe(xs: list<string>) -> list<string> {
  let k = 42
  let items = setFrom([k |> passthrough for k in xs])
  listFrom(items)
}
function checkIndex(xs: list<string>) -> list<string> {
  let k = 42
  let items = setFrom([(k if k is string else "bad") for k in xs])
  listFrom(items)
}
`);
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  for (const name of ['checkPipe', 'checkIndex']) {
    const xs = ['a', 'z', 'a'];
    const expected = [...ce.expr([name, strings(xs)]).evaluate().each()].map((x) => x.string);
    expect(expected).toEqual(['z', 'a']);
    expect(compile(typed(name), { fallback: false }).run!(xs)).toEqual(expected);
  }
});

test('a set over a range whose bound has an effect does not compile', () => {
  const result = executeEpsil(ce, `
function boundReads(n: integer) {
  let k = 0
  let m = setFrom(["x" for i in 1..(do { k += 1; n })])
  k
}
function reverseReads(n: integer) {
  let k = 0
  let m = setFrom(["x" for i in reverse(1..(do { k += 1; n }))])
  k
}
`);
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  // The interpreter evaluates the bound of a direct range once (CE-4135). It
  // still evaluates the bound under `reverse` several times (CE-5151).
  expect(ce.expr(['boundReads', 3]).evaluate().re).toBe(1);
  expect(ce.expr(['reverseReads', 3]).evaluate().re).toBeGreaterThan(1);
  for (const name of ['boundReads', 'reverseReads']) {
    const call = ce.expr([name, 3]);
    for (const constantFold of [true, false])
      expect(() => compile(call, { fallback: false, constantFold })).toThrow(
        /range bound/
      );
  }
});
