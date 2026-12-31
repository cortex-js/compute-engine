import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil.js';

//
// A lazy collection computes each element once, however often the variable or
// the parameter that holds it is read (CE-3178). `hit` is a host function
// that counts its calls, and states that it is pure, so that the collection
// stays lazy.
//

function engineWithHit(): { ce: ComputeEngine; calls: () => number } {
  const ce = new ComputeEngine();
  let calls = 0;
  ce.declare('hit', {
    signature: '(integer) -> integer',
    pure: true,
    evaluate: ([x]) => {
      calls += 1;
      return x;
    },
  });
  return { ce, calls: () => calls };
}

function run(source: string, ce = new ComputeEngine()): string {
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return value.toString();
}

/** The value of `source`, and the number of calls of `hit` it made. */
function counted(source: string): [string, number] {
  const { ce, calls } = engineWithHit();
  return [run(source, ce), calls()];
}

describe('EACH ELEMENT OF A LAZY COLLECTION IS COMPUTED ONCE', () => {
  test('the witness of CE-3178', () => {
    expect(
      run(`let calls = 0
function slow(x) scope { calls = calls + 1; x }
const ys = map(slow, 1..5)
const zs = [ys[i] for i in 1..5]
let s = 0
for k in 1..3 { s = s + sum(zs) }
(s, calls)`)
    ).toBe('(45, 5)');
  });

  // Each function gives `2x`.
  const FUNCTIONS: [string, string][] = [
    ['a plain body', 'hit(x) + x'],
    ['a local', 'let y = hit(x)\n y + x'],
    ['a destructuring', 'let (a, b) = (hit(x), x)\n a + b'],
    ['a match', 'match hit(x) { 1 => 2\n _ => 2 * x }'],
    ['a match with a capture', 'match hit(x) { a => a + x }'],
    ['a dictionary', 'let d = {a: hit(x), b: x}\n d.a + d.b'],
  ];
  const READS = `let s = 0
for k in 1..3 { s = s + sum(ys) + ys[2] }
for e in ys { s = s + e }
for e in ys { s = s + e }
s + sum([e for e in ys])`;

  for (const declare of ['const', 'let'])
    test.each(FUNCTIONS)(`a ${declare} that holds a map: %s`, (_, body) => {
      expect(
        counted(`function slow(x) { ${body} }
${declare} ys = map(slow, 1..5)
${READS}`)
      ).toEqual(['192', 5]);
    });

  test.each(FUNCTIONS)('a const that holds a comprehension: %s', (_, body) => {
    expect(
      counted(`function slow(x) { ${body} }
const ys = [slow(x) for x in 1..5]
${READS}`)
    ).toEqual(['192', 5]);
  });

  test.each(FUNCTIONS)('an argument of several calls: %s', (_, body) => {
    expect(
      counted(`function slow(x) { ${body} }
const ys = map(slow, 1..5)
function loop(es, k) { let s = k
 for e in es { s = s + e }
 s }
function index(es, k) { sum([es[j] + k for j in 1..length(es)]) }
(loop(ys, 1), loop(ys, 2), index(ys, 0), index(ys, 1), sum([2 * e for e in ys]))`)
    ).toEqual(['(31, 32, 30, 35, 60)', 5]);
  });

  test('the product of polynomials that a function returns', () => {
    // Each factor is a comprehension that a call returned, held by a value of
    // a nominal type. The products below a product were computed again.
    const { ce, calls } = engineWithHit();
    expect(
      run(
        `type tf = tuple<num: list, gain: number>
function polyMul(p: list, q: list) -> list {
  let n = length(p) + length(q) - 1
  [sum([hit(p[j]) * q[k - j + 1]
     for j in max(1, k - length(q) + 1)..min(k, length(p))])
   for k in 1..n]
}
function mul(a: tf, b: tf) { tf(polyMul(a.num, b.num), a.gain * b.gain) }
let a = tf([1, 1], 1)
let r = mul(mul(mul(a, a), a), a)
(r.num, sum(r.num))`,
        ce
      )
    ).toBe('([1,4,6,4,1], 16)');
    expect(calls()).toBe(4 + 6 + 8);
  });
});

describe('AN ELEMENT THAT IS KEPT IS NOT OUT OF DATE', () => {
  // A named callback over an endless source reads its variables when an element
  // is computed (`src/epsil/docs/evaluation.md`).
  test.each([
    ['a local', 'let y = x * k\n y'],
    ['a destructuring', 'let (p, q) = (x, k)\n p * q'],
    ['the body of a match case', 'match x { 1 => k\n _ => x * k }'],
    ['the guard of a match case', 'match x { n if k == 1 => n\n n => 5 * n }'],
    ['a dictionary', 'let d = {a: k, b: x}\n d.a * d.b'],
  ])('a write of a variable that the function reads: %s', (_, body) => {
    expect(
      run(`let k = 1
function g(x) { ${body} }
const ys = map(g, 1..oo)
let a = (ys[1], ys[3], take(ys, 2))
k = 5
(a, ys[1], ys[3], take(ys, 2))`)
    ).toBe('((1, 3, [1,2]), 5, 15, [5,10])');
  });

  test('a write between iterations leaves the bounded list intact', () => {
    expect(
      run(`let k = 1
function g(x) { let y = x * k
 y }
const ys = map(g, 1..3)
let out = []
for e in ys { out = [...out, e]
 k = k + 1 }
(out, [e for e in ys])`)
    ).toBe('([1,2,3], [1,2,3])');
  });

  test('a parameter with the name of a variable that the function reads', () => {
    expect(
      run(`let k = 1
function g(x) { match x { 1 => k
 _ => x * k } }
const ys = map(g, 1..3)
function h(k, vs) { let s = 0
 for e in vs { s = s + e }
 s + k }
let a = h(100, ys)
k = 2
(a, h(100, ys), sum(ys))`)
    ).toBe('(106, 106, 6)');
  });

  test('two calls that return a view over their parameter', () => {
    expect(
      run(`function f(k) { map(x => match x { 1 => k
 _ => { let w = x * k
  w } }, 1..oo) }
const p = f(2)
const q = f(3)
(p[1], q[1], take(p, 3), take(q, 3), p[1])`)
    ).toBe('(2, 3, [2,4,6], [3,6,9], 2)');
  });

  test('a delayed callback keeps resolved calls and can resolve free names later', () => {
    const ce = new ComputeEngine();
    run('function g(x) { x + 1 }', ce);
    run('const ys = map(x => match x { 1 => g(x)\n _ => g(g(x)) }, 1..oo)', ce);
    expect(run('ys[1]', ce)).toBe('2');
    run('function g(x) { x + 100 }', ce);
    expect(run('(ys[1], ys[2], g(1))', ce)).toBe('(2, 4, 101)');

    run('const zs = map(x => match x { 1 => zz\n _ => x }, 1..oo)', ce);
    expect(run('zs[1]', ce)).toBe('"zz"');
    run('let zz = 5', ce);
    expect(run('zs[1]', ce)).toBe('5');
    run('zz = 6', ce);
    expect(run('zs[1]', ce)).toBe('6');
  });
});

describe('A VALUE OF A NOMINAL TYPE HOLDS THE ELEMENTS', () => {
  const FILTERED = `type tf = tuple<num: list, gain: number>
let k = 1
let t = tf(filter([1, 2, 3], x => x > k), 4)
k = 0
t.num`;

  test('a write of a variable after the value is made', () => {
    expect(run(FILTERED)).toBe('[2,3]');
  });

  test('also on the asynchronous route', async () => {
    const { value } = await executeEpsilAsync(new ComputeEngine(), FILTERED);
    expect(value.toString()).toBe('[2,3]');
  });

  test('an effect happens once', () => {
    expect(
      run(`type tf = tuple<num: list, gain: number>
let c = 0
function bump(x) scope { c = c + 1; c }
let t = tf([bump(i) for i in 1..3], 4)
(sum(t.num), sum(t.num), c)`)
    ).toBe('(6, 6, 3)');
  });

  test('a collection with no last element keeps the values it reads', () => {
    expect(
      run(`type tf = tuple<num: list, gain: number>
let k = 3
let t = tf(filter(1..oo, c => c > k), 4)
k = 0
(t.num[1], t.num[2])`)
    ).toBe('(4, 5)');
  });

  test('a comprehension that reads the parameters of a call', () => {
    expect(
      run(`type box = tuple<v: list, n: integer>
function mk(k) { let n = 3
 box([k * i for i in 1..n], k) }
let t = [mk(1), mk(2)]
(t[1].v, t[2].v)`)
    ).toBe('([1,2,3], [2,4,6])');
  });
});
