import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// An assignment to an element changes a list only through the variable that
// holds it. Anywhere else, only an array has cells that can be stored. Where
// the interpreter gives an error, the compiled program throws.

function interpret(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  const { value } = executeEpsil(ce, source, { mode: 'interpret' });
  return { value: value!, lines };
}

type Nested = number | Nested[];

/** The MathJSON of a number or of nested lists. */
const literal = (x: Nested): any =>
  Array.isArray(x) ? ['List', ...x.map(literal)] : x;

function link(source: string) {
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const lines: string[] = [];
  const program = unit.program.link({ log: (line) => lines.push(line) });
  return { run: () => program.run(), lines };
}

const immutable = 'immutable-value-assignment';

// The program of CE-4613, as written there.
const witness = `type L = object{xs: list<any>}
function f() { let b = L(xs: [1, 2]); b.xs[1] = 9; b.xs[1] }
f()`;

test('the witness gives the error', () => {
  expect(interpret(witness).value.toString()).toContain(immutable);
  expect(link(witness).run).toThrow(immutable);
});

test('the witness with an array stores the cell', () => {
  const source = witness
    .replace('list<any>', 'array<any>')
    .replace('[1, 2]', 'arrayFrom([1, 2], "any")');
  expect(interpret(source).value.json).toBe(9);
  expect(link(source).run()).toBe(9);
});

const define = `type L = object{xs: any}
function same(b) { print("same"); b }
function show(x) { print("show"); x }
function array(xs) { arrayFrom(xs, "any") }
function put(v, i) { v[i] = 9; 3 }
function reset(m) { m[1] = array([2]); 9 }
function first(v) { v[1] = 9; v[1] }
`;

describe('the target is a value', () => {
  test.each([
    ['let b = L(xs: [1, 2]); b.xs[1] += 9; b.xs[1]', immutable],
    ['let b = L(xs: [1, 2]); let y = 0; (b.xs[1], y) := (9, 3); y', immutable],
    ['let b = L(xs: [1, 2]); b.xs[7] = 9; 3', immutable],
    ['let b = L(xs: [1, 2]); b.xs[1] = show(9); 3', immutable],
    // The index is computed before the target is refused.
    ['let b = L(xs: [1, 2]); b.xs[show(1)] = show(9); 3', immutable],
    ['let b = L(xs: [1, 2]); b.xs[show(1)] += show(9); 3', immutable],
    [
      'let b = L(xs: [1, 2]); let y = 0; (y, b.xs[show(1)]) := (show(3), 9); y',
      immutable,
    ],
    ['let b = L(xs: [1, 2]); b.xs[1] = numberFrom("bad"); 3', immutable],
    ['let b = L(xs: [[1, 2]]); b.xs[1][1] = 9; 3', immutable],
    ['let b = L(xs: [[1, 2]]); b.xs[1, 1] += 9; 3', immutable],
    ['let b = L(xs: {a: 1}); b.xs["a"] = 9; 3', immutable],
    ['let b = L(xs: "ab"); b.xs[1] = 9; 3', immutable],
    ['let r = {xs: [1, 2]}; r.xs[1] = 9; 3', immutable],
    // A variable that holds an array of lists.
    ['let m = array([[1, 2]]); m[1][1] = 9; m[1][1]', immutable],
    ['let m = array([[1, 2]]); m[1][1] += 9; m[1][1]', immutable],
    ['let m = array([[1, 2]]); m[1][7] = 9; 3', immutable],
    [
      'let m = array([[1, 2]]); let y = 0; (m[1][1], y) := (9, 3); y',
      immutable,
    ],
    ['let m = [array([[1, 2]])]; m[1][1][1] = 9; 3', immutable],
    [
      'let a = [1, 2]; let y = 0; (a[numberFrom("bad")], y) := (9, 3); a[2]',
      'numeral',
    ],
    ['let m = array([[1]]); m[1][1] = reset(m); 3', immutable],
    // A selection of cells, a tuple, a set.
    ['put(array([1, 2]), [1, 2])', 'a list'],
    ['let m = [array([1, 2])]; m[1..1, 1] = 9; 3', 'a list'],
    ['let m = [(1, 2)]; m[1][1] = 9; 3', 'a list'],
    ['put(set(1, 2), 1)', 'a list'],
  ])('%s', (body, message) => {
    const source = define + 'function f() { ' + body + ' }\nf()';
    const expected = interpret(source);
    expect(expected.value.operator).toBe('Error');
    const { run, lines } = link(source);
    expect(run).toThrow(message);
    expect(lines).toEqual(expected.lines);
  });
});

describe('the target is an array, or a list that a variable holds', () => {
  test.each([
    ['let b = L(xs: array([1, 2])); b.xs[1] += 9; b.xs[1]', 10],
    ['let b = L(xs: array([1, 2])); b.xs[1] += 9', 10],
    ['let b = L(xs: array([1, 2])); b.xs[-1] = 9; b.xs[2]', 9],
    ['let b = L(xs: array([1, 2])); same(b).xs[1] += show(9); b.xs[1]', 10],
    ['let b = L(xs: array([1, 2])); same(b).xs[1] := show(9); b.xs[1]', 9],
    ['let b = L(xs: array([1, 2])); b.xs[1] = numberFrom("9"); b.xs[1]', 9],
    [
      'let b = L(xs: array([1, 2])); let y = 0; (b.xs[1], y) := (9, 3); b.xs[1] + y',
      12,
    ],
    [
      'let b = L(xs: [array([1, 2])]); b.xs[1][1] = 9; b.xs[1, 1] += 3; b.xs[1][1]',
      12,
    ],
    ['let r = {xs: array([1, 2])}; r.xs[1] = 9; r.xs[1]', 9],
    ['let m = [array([1, 2])]; let k = m[1]; m[1][1] = 9; k[1]', 9],
    ['let m = array([array([1, 2])]); m[1][1] += 9; m[1][1]', 10],
    [
      'let m = [[1, 2], [3, 4]]; m[1][1] = 9; m[1..2, 2] = 5; m[1][1] + m[2][2]',
      14,
    ],
    ['let m = {a: 1}; m["b"] = 9; m["b"]', 9],
    // An array inside a tuple, and an element of a string.
    ['let a = array([1, 2]); let m = array([(a, 0)]); m[1][1][1] = 9; a[1]', 9],
    ['first("ab")', 9],
    ['let t = replaceAt("abc", 2, 9); t[2] + length(t)', 12],
    // The value replaces the row that holds the cell.
    ['let r = array([1]); let m = array([r]); m[1][1] = reset(m); r[1]', 9],
    [
      'let r = array([1]); let m = array([r]); m[1][1] = reset(m) + numberFrom("1"); r[1]',
      10,
    ],
    ['let r = array([1]); let m = array([r]); m[1][1] += reset(m); r[1]', 10],
    ['let a = [1, 2]; a[1] = first([5]); a[1] + a[2]', 11],
    // The list is read before the value or the index that changes it.
    ['let s = [1, 2]; s[1] = do { s[2] = 20; 5 }; s[1] * 100 + s[2]', 502],
    [
      'let s = array([1, 2]); s[do { s = array([10, 20]); 1 }] = 5; s[1] * 100 + s[2]',
      1020,
    ],
    [
      'let a = array([1, 2]); let y = 0; (a[do { a = array([10, 20]); 1 }], y) := (5, 3); a[1] * 100 + a[2]',
      1020,
    ],
    ['let d = {a: 1}; d["b"] = first([5]); d["a"] + d["b"]', 10],
    // The targets of a tuple are resolved before the values are computed.
    [
      'let a = array([1, 2]); let c = a; (a, a[1]) := (array([3, 4]), 9); c[1]',
      9,
    ],
    [
      'let a = array([1, 2]); (a[1], a[2]) := (a[2], a[1]); a[1] * 10 + a[2]',
      21,
    ],
    [
      'let b = L(xs: 1); let c = b; let y = 0; (b, (b.xs, y)) := (L(xs: 7), (9, 3)); c.xs',
      9,
    ],
    [
      'let b = L(xs: 1); let a = [1, 2]; (b.xs, _, a[1]) := (4, 9, 5); b.xs + a[1]',
      9,
    ],
    [
      'let b = L(xs: array([1, 2])); let i = 1; (i, b.xs[i]) := (2, 9); b.xs[1]',
      9,
    ],
    ['let a = [1, 2]; let i = 1; (i, a[i]) := (2, 9); a[1]', 9],
    ['let a = [1, 2]; (a[1], a[2]) := (a[2], a[1]); a[1] * 10 + a[2]', 21],
    ['let b = L(xs: 1); let c = b; (b, b.xs) := (L(xs: 7), 9); c.xs', 9],
    [
      'let b = L(xs: array([1, 2])); let c = b; (b, b.xs[1]) := (L(xs: 3), 9); c.xs[1]',
      9,
    ],
    [
      'let b = L(xs: array([1, 2])); (b.xs[show(1)], b.xs[show(2)]) := (show(8), show(9)); b.xs[2]',
      9,
    ],
  ])('%s', (body, value) => {
    const source = define + 'function f() { ' + body + ' }\nf()';
    const expected = interpret(source);
    expect(expected.value.json).toBe(value);
    const { run, lines } = link(source);
    expect(run()).toBe(value);
    expect(lines).toEqual(expected.lines);
  });
});

test.each([
  [
    `let memo = [0, 0, 0, 0, 0, 0]
function fib(n: integer) scope -> integer {
  if n <= 2 { 1 } else { memo[n] = fib(n - 1) + fib(n - 2); memo[n] }
}
let r = fib(6)
memo[3] * 1000 + memo[5] * 100 + memo[6]`,
    8,
  ],
  [
    `let s = [[1, 2], [3, 4]]
function g() scope -> integer { s[2][1] = 20; 5 }
s[1][1] = g()
s[1][1] * 100 + s[2][1]`,
    503,
  ],
])(
  'a function changes the list that its result is stored in',
  (source, value) => {
    expect(interpret(source).value.json).toBe(value);
    expect(link(source).run()).toBe(value);
  }
);

describe('the value of `+=` as the last statement (CE-4813)', () => {
  const array = 'arrayFrom([1, 2], "any")';
  test.each([
    // The programs of CE-4813, as written there.
    [`function f() { let a = ${array}; a[1] += 5 }\nf()`, 6],
    [`function f() { let m = [${array}]; m[1][1] += 7 }\nf()`, 8],
    ['function f() { let a = [1, 2]; a[1] += 5 }\nf()', [6, 2]],
    [
      'function f() { let m = [[1, 2], [3]]; m[1][1] += 5 }\nf()',
      [[6, 2], [3]],
    ],
    [`let a = ${array}\na[1] += 5`, 6],
    [`function f() { let a = ${array}; a[1] += 5 }\nf() + 1`, 7],
    [`function f() { let a = ${array}; a[-1] -= 5 }\nf()`, -3],
    [
      `function f() { let a = ${array}; if a[1] > 0 { a[1] += 5 } else { 0 } }\nf()`,
      6,
    ],
    [`function f() { let a = ${array}; let y = do { a[1] += 5 }; y }\nf()`, 6],
    // One function gets an array and a list.
    [
      `function f(v) { v[1] += 5 }\nlet a = ${array}\n[f(a), f([1, 2]), a[1]]`,
      [6, [6, 2], 6],
    ],
    // The cell holds a long list.
    [
      'function f() { let a = arrayFrom([[i for i in 1..12], 3], "any"); a[1] += 1 }\nprint(f())\nlength(f())',
      12,
    ],
    // The base, the index and the value are computed once, in this order.
    [
      `function f() { let a = ${array}; a[do { print("i"); a = arrayFrom([10, 20], "any"); 1 }] += do { print("v"); 5 } }\nf()`,
      6,
    ],
    [
      `let a = ${array}
function f() scope state { a[1] += do { a = arrayFrom([10, 20], "any"); 2 } }
let r = f()
r * 100 + a[1]`,
      310,
    ],
  ])('%s', (source, value) => {
    const expected = interpret(source);
    expect(expected.value.isSame(new ComputeEngine().box(literal(value)))).toBe(
      true
    );
    const { run, lines } = link(source);
    expect(run()).toEqual(value);
    expect(lines).toEqual(expected.lines);
  });

  test('a cell that holds a list is not changed', () => {
    const source =
      'function f() { let m = arrayFrom([[1, 2]], "any"); m[1][1] += 5 }\nf()';
    expect(interpret(source).value.toString()).toContain(immutable);
    expect(link(source).run).toThrow(immutable);
  });
});

test('a discarded position in an assignment of the program', () => {
  const source =
    define +
    'let b = L(xs: 1)\n(b.xs, _) := (4, 9)\n(_, b.xs) := (1, b.xs + 1)\nb.xs';
  expect(interpret(source).value.json).toBe(5);
  expect(link(source).run()).toBe(5);
});

test('an index that is an error is the value of the function', () => {
  const source =
    define +
    'function f() { let b = L(xs: [1, 2]); b.xs[numberFrom("bad")] = 3; 3 }\nf()';
  expect(interpret(source).value.operator).toBe('Error');
  expect(link(source).run()).toBeInstanceOf(Error);
});
