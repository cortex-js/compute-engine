import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// An assignment to a field of an object, or to a property of a protocol,
// stores a snapshot, as an assignment to a variable does (CE-3344). The lazy
// collection was stored as it is, and read its variables at each read.

/** The value of an Epsil program that has no diagnostic, as a string. */
function run(source: string): string {
  const r = executeEpsil(new ComputeEngine(), source);
  expect(r.diagnostics ?? []).toEqual([]);
  return String(r.value);
}

const T = `type T = object{b: list<integer>}
`;

describe('a field stores a snapshot of a lazy collection', () => {
  it('that reads a field of another object', () => {
    expect(
      run(`${T}let u = T(b: [5, 6])
let s = T(b: [0, 0])
s.b = [u.b[i] + 1 for i in 1..2]
u.b = [100, 200]
s.b`)
    ).toBe('[6,7]');
  });

  it.each([
    ['a comprehension', '[i + k for i in 1..3]', '[2,3,4]'],
    ['a map', 'map(i => i + k, 1..3)', '[2,3,4]'],
    ['a filter', 'filter(1..4, i => i > k)', '[2,3,4]'],
  ])('%s that reads a variable', (_, value, expected) => {
    expect(
      run(`${T}let k = 1
let s = T(b: [0])
s.b = ${value}
k = 3
s.b`)
    ).toBe(expected);
  });

  it('that reads a local of a function', () => {
    expect(
      run(`${T}let s = T(b: [0])
function f(o: T) { let k = 1; o.b = [i + k for i in 1..2]; k = 10; 0 }
f(s)
s.b`)
    ).toBe('[2,3]');
  });

  it('that reads the field itself, several times', () => {
    expect(
      run(`${T}let t = T(b: [1, 2, 3, 4])
for k in 1..4 { t.b = [t.b[i] + 1 if i == k else t.b[i] for i in 1..4] }
t.b`)
    ).toBe('[2,3,4,5]');
  });

  it('runs a callback with an effect once for each element', () => {
    expect(
      run(`${T}let n = 0
let s = T(b: [0])
function g(i: integer) scope { n = n + 1; i }
s.b = map(i => g(i), 1..3)
let total = sum(s.b) + sum(s.b)
(n, total)`)
    ).toBe('(3, 12)');
  });
});

describe('a field that does not store a snapshot', () => {
  it('a function reads the current value of its variable', () => {
    expect(
      run(`type G = object{f: (integer) -> integer}
let k: integer = 1
let g = G(f: (x: integer) => x)
g.f = (x: integer) => x + k
k = 10
(g.f)(1)`)
    ).toBe('11');
  });

  it('an object and an array are shared', () => {
    expect(
      run(`${T}type H = object{t: T, a: array<integer>}
let t = T(b: [1])
let a = arrayFrom([5, 6], "integer")
let h = H(t: T(b: [0]), a: arrayFrom([0], "integer"))
h.t = t
h.a = a
t.b = [7]
a[1] = 9
(h.t.b, h.a[1])`)
    ).toBe('([7], 9)');
  });
});

describe('a property of a protocol stores a snapshot', () => {
  const P = `protocol Tagged { readwrite tag: list<integer> }
`;
  const ACCESSORS = `${P}type B = object{b: list<integer>}
type B is Tagged {
  get tag(self: Self) -> list<integer> { self.b }
  set tag(self: Self, v: list<integer>) -> Self { self.b = v; self }
}
`;
  const STORED = `${P}type B = object{tag: list<integer>} is Tagged
`;

  it.each([
    ['an accessor', ACCESSORS, 'b', 's.tag'],
    ['an accessor, qualified', ACCESSORS, 'b', 's.(Tagged.tag)'],
    ['a stored field, qualified', STORED, 'tag', 's.(Tagged.tag)'],
  ])('%s', (_, types, field, target) => {
    expect(
      run(`${types}let k = 1
let s = B(${field}: [0])
${target} = filter(1..4, i => i > k)
k = 3
${target} = [s.tag[i] + 1 for i in 1..3]
s.tag`)
    ).toBe('[3,4,5]');
  });
});
