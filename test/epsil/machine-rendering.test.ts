import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// Compare the actual console boundary, including the spelling of colors,
// tuples and nested lists. Each activation starts with fresh local state.
test.each([
  'rgb(1, 0, 0, 1)',
  'rgb(1,0,0)==[rgb(1,0,0),rgb(0,0,1)]',
  'colorMatches(rgb(1,0,0,0.9999999999),rgb(1,0,0),0)',
  'color("hsl(120 100% 50%)")',
  'color("#123").hex',
  'color("#123") == rgb255(17, 34, 51)',
  'color("#123") == "#123"',
  'color("#123").matches(rgb255(18, 34, 51), 0.004)',
  'rgb(0, 0, 1).update({r: 1, alpha: 0.5}).hex',
  'colorMatches(rgb(1,0,0), hsl(0,1,0.5), 0.01)',
  'asHsl(hsl(390,2,3))',
  'asRgb(asOklch(color("#3366cc"))) == color("#3366cc")',
  'colorToColorspace(rgb(0,1,0), "RGB")',
  'colorFromColorspace((0.2,0.2,0.2), "Lab")',
  'colorToString(oklch(0.7,0.15,30), "OKLCH")',
  'gamutMap(oklch(0.7,0.4,30)).hex',
  'colorMix("#ff6b6b", "#4ecdc4").hex',
  'colorDelta("#000","#fff") > 0.99',
  'colorContrast("#000","#fff") < 0',
  'contrastingColor("#000080", "#ffd700", "#800080").hex',
  '[c.hex for c in rgb(linspace(0,1,3), 0, 0)]',
  'colormap("tableau10", 11)[11].hex',
  '[colormap("viridis", t).hex parallel for t in linspace(0,1,3)]',
  'distance([(0,0), (3,4)], (0,0))',
  'distance([i,0], [0,0])',
  'distance([], [1,2])',
  'hypot([[3,5]], [[4,12]])',
  'clamp([-1,0,1,2],0,1)',
  'smoothstep(0,1,0.5)',
  'fract(-0.5)',
  'reshape([1,2,3], (2,2))',
  'fill(3,2,1)',
  'linspace(5,6,1)',
  'mandelbrot(0.25,40)',
  'julia(1,-0.4 + 0.6i,100) < 0.05',
])('structured rendering matches the interpreter for %s', (expression) => {
  const source = 'print(' + expression + ')\n42';
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const expected: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void expected.push(line),
      readLine: () => undefined,
    },
  };
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(expected).toHaveLength(1);
  const compilation = compileEpsil(source, { structured: true });
  if (compilation.kind !== 'compiled') throw Error(compilation.message);
  const actual: string[] = [];
  const entry = compilation.program.link({ log: (line) => actual.push(line) });
  for (let i = 0; i < 2; i++) {
    expect(entry.run()).toBe(42);
    expect(actual.splice(0)).toEqual(expected);
  }
});

function printed(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const interpreted: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void interpreted.push(line),
      readLine: () => undefined,
    },
  };
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const compilation = compileEpsil(source, { structured: true });
  if (compilation.kind !== 'compiled') throw Error(compilation.message);
  const compiled: string[] = [];
  const value = compilation.program
    .link({ log: (line) => compiled.push(line) })
    .run();
  return { interpreted, compiled, value };
}

// Compute expected console text independently of either formatter.
function prefix(cell: (i: number) => string | number | boolean) {
  return '[' + Array.from({ length: 100 }, (_, i) => cell(i + 1)).join(',') + ',...]';
}

test('the empty list has no placeholder', () => {
  expect(printed('print([])\n42')).toEqual({
    interpreted: ['[]'],
    compiled: ['[]'],
    value: 42,
  });
});

test.each([1, 10, 11, 99, 100, 101, 10000])('print shows at most 100 of %i elements', (n) => {
  const line = n > 100
    ? prefix((i) => i)
    : '[' + Array.from({ length: n }, (_, i) => i + 1).join(',') + ']';
  const lines = [line, line];
  expect(printed(`print(1..${n})\nprint(listFrom(1..${n}))\n42`)).toEqual({
    interpreted: lines,
    compiled: lines,
    value: 42,
  });
});

test('a pure prefix can be smaller than the materialization cap', () => {
  const lines = [prefix((i) => i)];
  expect(printed('print(1..10001)\n42')).toEqual({
    interpreted: lines,
    compiled: lines,
    value: 42,
  });
});

test('print rejects an oversized sample and leaves an endless stream untouched', () => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  const source =
    'let n = 0\nfunction t(k) scope { n = n + 1\nn }\n' +
    'print(map(t, 1..10001))\nprint(map(t, 1..oo))\nprint(n)\n' +
    'print(filter(1..oo, x => x < 7))\n42';
  const r = executeEpsil(ce, source, { mode: 'interpret' });
  expect(r.diagnostics.map((d) => d.message[3])).toContain('collection-size-limit');
  expect(lines).toEqual([
    'Map(t, 1..oo)',
    '0',
    'Filter(1..oo, (x) => x < 7)',
  ]);
  expect(compileEpsil(source, { structured: true }).kind).not.toBe('compiled');
});

test('each nested list gets its own prefix', () => {
  const row = prefix((i) => i);
  const lines = [`[[1,2],${row}]`, `(${row}, [1,2])`, `{"foo" -> ${row}}`];
  const source = 'print([1..2,1..101])\nprint((1..101,1..2))\nprint({foo:1..101})\n42';
  expect(printed(source)).toEqual({ interpreted: lines, compiled: lines, value: 42 });
});

test.each([
  'print(arrayFrom([listFrom(1..101)], "any"))',
  'type R = record{v: list<number>}\nprint(R(listFrom(1..101)))',
  'print([RuntimeError(ErrorCode("bad-arg", listFrom(1..101)))])',
  'type R = record{v: list<number>}\nprint(R(1..101))',
])('nested list values use the console limit in %s', (source) => {
  const { interpreted, compiled } = printed(source + '\n42');
  expect(interpreted[0]).toContain(prefix((i) => i));
  expect(compiled).toEqual(interpreted);
});

test('display leaves the effects of the whole map intact', () => {
  const result = printed(
    'let n = 0\nfunction t(k) scope { n = n + 1\nn }\nprint(map(t, 1..110))\nprint(n)\nn'
  );
  const lines = [prefix((i) => i), '110'];
  expect(result).toEqual({ interpreted: lines, compiled: lines, value: 110 });
});

test('keys that differ beyond the prefix stay distinct', () => {
  const lines = ['2'];
  const source =
    'print(length(keys(counts([listFrom(1..101),append(listFrom(1..100),102)]))))\n42';
  expect(printed(source)).toEqual({
    interpreted: lines,
    compiled: lines,
    value: 42,
  });
});

test('a dictionary key retains its ordinary range spelling', () => {
  const lines = ['{"[1,2,3,4,5,...,7,8,9,10,11]" -> [1,2]}'];
  expect(printed('print(groupBy([1,2], x => 1..11))\n42')).toEqual({
    interpreted: lines,
    compiled: lines,
    value: 42,
  });
});

test.each(['[1..oo]', 'filter(1..oo, x => x < 7)'])(
  'an unbounded source declines before preceding output for %s',
  (expr) => {
    const result = compileEpsil(`print(1)\nprint(${expr})\n42`, { structured: true });
    expect(result.kind).not.toBe('compiled');
  }
);

test('a bounded consumer of an endless range compiles', () => {
  const lines = ['[1,2,3]'];
  expect(printed('print(take(1..oo,3))\n42')).toEqual({
    interpreted: lines,
    compiled: lines,
    value: 42,
  });
});

test.each([
  [5325, `function mk(m) { v => v * m }
let f = mk(2)
print(f(listFrom([[k, 1] for k in 1..110])))
42`],
  [5329, `let m = listFrom([[k, k + 1] for k in 1..2])
let r = listFrom([[k, 1] for k in 1..110])
print(r * m)
42`],
  [5329, `let xs = listFrom(1..110) * 0.5
let k = 2
print(xs * k / 100)
42`],
  [5339, `let xs = listFrom(1..110)
let rs = 1..110
let q = xs^2 / rs
print(q)
42`],
  [5341, `let q = listFrom(1..110)
q = (1..110) - q
print(q)
42`],
  [5343, `function f(v) { let q = reverse(v) + 1
print(q) }
f(listFrom(1..110))
42`],
  [5345, `let xs = listFrom(1..110)
print(append(xs, 1) + 1)
42`],
  [5351, `let k = 3
let xs = listFrom(1..110)
let q = xs + (if k > 2 { reverse(xs) } else { xs })
print(q)
42`],
  [5353, `let xs = listFrom(1..110)
let p = (1, 2)
function f(v, a) { v * a * 2 }
print(f(xs, p))
42`],
  [5371, `let n = listFrom([(i, i) for i in 1..110])
let r = { go: z => { let w = z + (1, 2)
print(w) } }
r.go(n)
42`],
  [5377, `let xs = listFrom(1..110)
function tw(v) { v * 2 }
let q = -tw(1..110)
print(q)
42`],
  [5377, `let xs = listFrom(1..110)
function tw(v) { v * 2 }
let q = abs(tw(1..110))
print(q)
42`],
  [5377, `let xs = listFrom(1..110)
function tw(v) { v * 2 }
let q = floor(tw(1..110))
print(q)
42`],
  [5377, `let xs = listFrom(1..110)
function tw(v) { v * 2 }
let q = tw(0..200) / 2.0
print(q)
42`],
  [5377, `let xs = listFrom(1..110)
function tw(v) { v * 2 }
function f(v) { let q = map(x => x^2, v + xs)
print(q) }
f(xs)
42`],
  [5377, `let xs = listFrom(1..110)
function tw(v) { v * 2 }
function f(v) { let q = map(x => x^2, v * xs)
print(q) }
f(xs)
42`],
  [5377, `let xs = listFrom(1..110)
function tw(v) { v * 2 }
function f(v) { let q = reverse(v * tw(v))
print(q) }
f(1..110)
42`],
  [5377, `let k = 3
let rows = listFrom([[i * 0.5, i * 0.25] for i in 1..110])
function f(v) { [v * k for k in 1..3] }
print(f(rows))
42`],
] as const)('CE-%i prints computed lists consistently in %s', (_, source) => {
  const { interpreted, compiled, value } = printed(source);
  expect(interpreted).toHaveLength(1);
  expect(compiled).toEqual(interpreted);
  expect(value).toBe(42);
});

test('a comprehension of eleven elements prints in full', () => {
  const text = ['[1,2,3,4,5,6,7,8,9,10,11]'];
  expect(printed('print([i for i in 1..11])\n42')).toEqual({
    interpreted: text,
    compiled: text,
    value: 42,
  });
});

const literal = '[1,2,3,4,5,6,7,8,9,10,11]';
test.each([
  // A short list prints in full however it was produced.
  ['a literal', `print(${literal})`],
  ['a view of ten elements', 'print([i for i in 1..10])'],
  ['an eager function', 'print(sort(1..11), (1..11) + 1, listFrom(1..11))'],
  // Each generator is a view.
  ['a range', 'print(1..11)'],
  ['library views', `print(map(x => x + 1, ${literal}), reverse(${literal}))`],
  ['a filter in a pipe', 'print(1..30 |> filter(x => x > 5))'],
  // CE-4293
  ['a function stage', 'function f(x) { 7 }\nprint([1,2] |> f)'],
  ['a long function stage', 'function f(x) { 7 }\nprint(1..30 |> f)'],
  ['a long literal stage', 'print(1..30 |> x => x > 5)'],
  [
    'a stage with a missing argument',
    'function show(s, xs) { print(s, xs) }\n"a" |> show(1..11)',
  ],
  ['pairs', 'print(zip(1..11, 1..11), [(x, x^2) for x in 1..12])'],
  ['views of views', 'print([[i * j for j in 1..12] for i in 1..12])'],
  ['a row of a view', 'print([[j for j in 1..11] for i in 1..2][1])'],
  ['an appended view', 'print(append(1..11, 1), join([1], 2..12))'],
  // A literal, an assignment and an effect can turn a view into a list.
  ['a view in a literal', 'print([[i for i in 1..11]], {a: reverse(1..11)})'],
  ['a range in a literal', 'print((1..11, 2), listFrom([1..11]))'],
  ['a variable', 'let xs = [i for i in 1..11]\nprint(xs)'],
  [
    'a variable, from a view that reads a variable',
    'let n = 11\nlet xs = [i for i in 1..n]\nprint(xs)\nlet ys = 1..n\nprint(ys)',
  ],
  [
    'a variable, from a view that reads a constant',
    'const n = 11\nlet xs = [i for i in 1..n]\nprint(xs)',
  ],
  [
    'a view whose parameter has the name of a later variable',
    'let xs = [i for i in 1..11]\nlet i = 5\nprint(xs)',
  ],
  ['an effect', 'print([random() < 2 for i in 1..11])'],
  [
    'a list grown in a loop',
    'let xs = []\nfor i in 1..11 { xs = append(xs, i) }\nprint(xs)',
  ],
  ['a short branch', 'let c = 1\nprint(if c > 0 { 1..11 } else { [1] })'],
  ['a destructured view', 'let (a, b) = (reverse(1..11), 2)\nprint(a, b)'],
  // A function gives the view that its body makes.
  [
    'the result of a function',
    'function f(xs) { filter(xs, x => x > 1) }\nprint(f(1..13))\n' +
      'let ys = f(1..13)\nprint(ys)',
  ],
  [
    'a recursive function',
    'function f(n) { if n == 0 { [] } else { [...f(n - 1), n] } }\nprint(f(12))',
  ],
  [
    'a local of a function',
    'function f(xs, k) { let q = map(x => x + k, xs)\nprint(q)\n' +
      'let r = reverse(xs)\nprint(r) }\nf(1..11, 2)',
  ],
  // A parameter prints as the argument of the call does.
  [
    'a printed parameter',
    `function show(s, xs = 1) { print(s, xs) }\nshow("a", 1..11)\nshow("b", ${literal})`,
  ],
  [
    'a parameter that is passed on',
    `function show(xs) { print(xs) }\nfunction twice(xs) { show(xs)\nshow(xs) }\ntwice(1..11)\ntwice(${literal})`,
  ],
  [
    'a view that shares the array of a list',
    `function show(xs) { print(xs) }\nlet xs = ${literal}\nshow(takeWhile(xs, x => x > 0))\nshow(xs)`,
  ],
  [
    'a view that a function prints and returns, stored as a list',
    'function show(xs) { print(xs)\nxs }\nlet n = 11\n' +
      'let ys = show([i for i in 1..n])\nshow(ys)',
  ],
  [
    'a printed list that grows from a short one',
    'function show(xs) { print(xs) }\nlet xs = []\n' +
      'for i in 1..12 { xs = append(xs, i) }\nshow(xs)\nshow(1..11)',
  ],
  [
    'a view of a parameter with another value at each call',
    'function show(xs) { print(xs)\nif length(xs) > 9 { show(rest(xs)) } }\n' +
      'show([1,2,3,4,5,6,7,8,9,10,11,12,13])',
  ],
  [
    'a view of a list whose effect is done',
    'print(reverse([random() < 2,2,3,4,5,6,7,8,9,10,11]))',
  ],
])('the text of a list matches the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(source + '\n42');
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

// The interpreter keeps these results as views when they come from more than
// 100 elements (CE-4295).
test('a comparison prints a scalar and a short slice prints in full', () => {
  const source = 'let xs = listFrom(1..110)\nlet rs = 1..110\n' +
    'let q = append(xs, 1) == sort(append(xs, 1))\nprint(q)\n' +
    'let r = take(rs - 1, 50)\nprint(r)\n42';
  const lines = ['false', JSON.stringify(Array.from({ length: 50 }, (_, i) => i))];
  expect(printed(source)).toEqual({ interpreted: lines, compiled: lines, value: 42 });
});

const long = 'let xs = listFrom(1..110)\n';
const ends = prefix((i) => (i === 1 ? 1 : i === 2 ? 5 : i - 1));
test('a list computed from a long list prints its prefix', () => {
  expect(printed(long + 'print(insert(xs, 2, 5))\n42')).toEqual({
    interpreted: [ends],
    compiled: [ends],
    value: 42,
  });
});

test.each([
  ['arithmetic on a range', 'print((1..110) + 1)'],
  ['a comparison', 'print(xs > 3)'],
  ['deleteAt', 'print(deleteAt(xs, 2))'],
  ['replaceAt', 'print(replaceAt(xs, 2, 7))'],
  ['partition', 'print(partition(1..110, 10))'],
  ['slidingWindow', 'print(slidingWindow(xs, 2))'],
  ['chunkBy', 'print(chunkBy(xs, x => x))'],
  // The number of elements of the source decides, not of the result.
  [
    'a source of 100 elements',
    'print(insert(1..100, 2, 5), deleteAt(1..100, 2), (1..100) + 1)\n' +
      'print(slidingWindow(1..100, 2, 2), chunkBy(1..100, x => x))',
  ],
  [
    'a source of 101 elements',
    'print(insert(1..101, 2, 5), deleteAt(1..101, 2), (1..101) + 1)\n' +
      'print(slidingWindow(1..101, 2, 2), chunkBy(1..101, x => x))',
  ],
  ['arithmetic on a list of numbers', 'print(xs + 1, xs * 0.5, -xs)'],
  ['other operators', 'print(!(xs > 3), 3 < xs < 5, bitAnd(xs, 1), "{xs}")'],
  ['an operand that is a view', 'print(insert(xs, 1, 2) + 1, xs + (1..110))'],
  ['a list of points', 'print(listFrom([[i, i] for i in 1..110]) + 1)'],
  ['a pipe', 'print(xs |> insert(_, 2, 5))\nprint(xs |> partition(_, 10))'],
  [
    'an appended view',
    'print(append(insert(xs, 1, 2), 3), join([3], xs > 4), append(xs, 3))',
  ],
  [
    'a list of the elements',
    'print(listFrom(insert(xs, 2, 5)), sort(insert(xs, 2, 5)))',
  ],
  ['a computed operand', 'let a = -xs > -3\nprint(a)'],
  ['a comparison printed directly', 'print(xs * 2 > xs)'],
  [
    'a computed source and a variable read by the callback',
    'let a = map(x => x + 1, xs + 1)\nlet b = (xs * 2) |> filter(x => x > 1)\n' +
      'let k = 3\nlet c = filter(xs + 1, x => x > k)\nprint(a, b, c)',
  ],
  // An assignment lists a view that names a list.
  [
    'a variable',
    'let a = xs > 3\nlet b = insert(xs, 2, 5)\nlet c = (1..110) + 1\n' +
      'let d = b + 1\nprint(a, b, c, d)\nprint(insert(a, 1, true))',
  ],
  [
    'a scalar variable',
    'let n = 3\nlet a = (1..110) > n\nprint(a)\n' +
      'function f(k) { let b = (1..110) > k\nprint(b) }\nf(3)',
  ],
  ['a literal', 'let a = insert(xs, 2, 5)\nprint([a, 1], (a, 1), {a: a})'],
  ['an assigned element', 'xs[2] = 7\nprint(xs)'],
  ['assigned elements', 'xs[1..2] = [7, 8]\nprint(xs)'],
  // The interpreter lists a view of more than 32 changes.
  ['32 changes', 'for i in 1..32 { xs[i] = 0 }\nprint(xs)'],
  ['33 changes', 'for i in 1..33 { xs[i] = 0 }\nprint(xs)'],
  [
    'a list that grows',
    'let a = [1]\nfor i in 1..105 { a = insert(a, 1, i)\n' +
      'if i % 35 == 0 { print(a) } }',
  ],
  [
    'views in a view',
    'print([insert(xs, 2, k) for k in 1..2], [xs > k for k in 1..2])',
  ],
  [
    'a branch',
    'print(if xs[1] > 0 { insert(xs, 2, 5) } else { xs })\n' +
      'print(if xs[1] > 1 { insert(xs, 2, 5) } else { xs })',
  ],
  [
    'a printed parameter',
    'function show(s, z) { print(s, z) }\nlet a = xs > 3\n' +
      'show("a", insert(xs, 2, 5))\nshow("b", xs)\nshow("c", a)\n' +
      'show("d", xs > 3)\nshow("e", 1..110)\nshow("f", [insert(xs, 2, 5)])',
  ],
  [
    'the result of a function',
    'function f(z) { let q = insert(z, 1, 2)\nprint(q)\nq }\n' +
      'let a = f(xs)\nprint(a)\nprint(f([1]))',
  ],
  // The length of the result decides for arithmetic on a view.
  [
    'arithmetic on a view of 100 elements',
    'let a = deleteAt(1..101, 2)\nprint(a + 1)',
  ],
  // Only the run time knows whether the view keeps the name of a list.
  [
    'a variable with a value from two branches',
    'let a = if xs[1] > 0 { xs > 3 } else { (1..110) > 3 }\nprint(a)\n' +
      'let b = if xs[1] > 1 { xs > 3 } else { (1..110) > 3 }\nprint(b)',
  ],
  [
    'a parameter with two kinds of view',
    'function g(z) { let q = insert(z, 1, true)\nprint(q)\nlet w = z\n' +
      'print(z, w) }\ng(xs > 3)\ng((1..110) > 3)',
  ],
  [
    'a loop variable that holds a list',
    'for r in [listFrom(1..110), listFrom(2..111)] { let a = r > 2\n' +
      'print(a, r > 3) }\nfor k in 1..2 { let a = (1..110) > k\nprint(a) }',
  ],
  [
    'a short row in a callback',
    'print([[1, 2], [3, 4]] |> map(r => { let a = r > 2\na }))',
  ],
  [
    'an incremented element',
    'xs[3] += xs[4]\nprint(xs)\nlet m = listFrom([listFrom([0, 0]) for i in 1..120])\n' +
      'm[2, 1] += 5\nprint(m)\nlet s = [1, 2]\ns[1] += 1\nprint(s)',
  ],
  [
    'an index with an effect',
    'let k = 0\nfunction next() scope { k = k + 1\nk }\nxs[next()] += 5\n' +
      'print(k, xs)',
  ],
  [
    'a list increased by a view that names a list',
    'let a = zeros(110)\na += xs |> map(x => x * 2)\na += xs + (1..110)\n' +
      'let b = xs\nb += xs\nprint(a, b)',
  ],
  [
    'arithmetic on arithmetic on a list that can be a view',
    'if xs[1] > 5 { xs[1] += 1 }\nprint(xs * 2 + 1)\n' +
      'let b = insert(1..100, 1, 0)\nprint(2 * b + 1, insert(1..100, 1, 0) + 1)\n' +
      'xs[1] += 1\nprint(xs * 2 + 1, insert(xs, 1, 1) * 2 + 1)',
  ],
  [
    'a short variable that is increased',
    'let a = deleteAt(1..101, 2)\na += 1\nlet t = 0\nfor k in 1..3 { t += k }\n' +
      'let v = [1, 2, 3]\nv += 1..3\nprint(a, t, v, v + 1)',
  ],
  [
    'a function called with two kinds of view',
    'function g(z) { let q = insert(z, 1, true)\nq }\n' +
      'print(g((1..110) > 3), g(xs > 3))\nprint(g(xs > 3), g((1..110) > 3))',
  ],
  [
    'a changed list in the branch of a nested list',
    'let a = [1, 2]\nlet b = [3, 4]\na[1] += 1\n(a[1], a[2]) := (a[2], a[1])\n' +
      'print(if a[1] > 0 { [a for i in 1..2] } else { [b for i in 1..2] })',
  ],
  [
    'a pipe into the name of a function',
    'let a = insert(xs, 2, 5)\nprint(a |> abs, xs |> abs)',
  ],
  [
    'swapped elements',
    'for i in 1..16 { (xs[i], xs[i + 1]) := (xs[i + 1], xs[i]) }\nprint(xs)\n' +
      'xs[1] += 1\nprint(xs)',
  ],
])('a long computed list matches the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(long + source + '\n42');
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

test('a list increased by a view prints its prefix (CE-4525)', () => {
  const sum = prefix((i) => 6 * i);
  expect(
    printed(
      'let total = zeros(110)\nfor i in 1..3 { total += (1..110) * i }\n' +
        'print(total)\n42'
    )
  ).toEqual({ interpreted: [sum], compiled: [sum], value: 42 });
});

// The right side is computed from a local variable, so each store lists the
// sum, as an assignment `t = t + r * 2` does.
const multiples = (k: number) =>
  prefix((i) => i * k);
test.each([
  [
    'a local of the body of a loop',
    `let t = zeros(110)
for k in 1..3 { let r = (1..110) * k
t += r * 2
print(t) }
42`,
    [2, 6, 12],
  ],
  [
    'a parameter',
    `function f(z) { let t = zeros(110)
t += z * 2
print(t) }
f(1..110)
42`,
    [2],
  ],
  [
    'a bound of a range, and a local list',
    `function f(n) { let t = zeros(n)
for i in 1..3 { t += (1..n) * i }
print(t) }
f(110)
function g() { let xs = listFrom(1..110)
let t = zeros(110)
t += xs + (1..110)
print(t) }
g()
42`,
    [6, 2],
  ],
  [
    'an even number of turns',
    `function f(n) { let t = zeros(n)
for i in 1..2 { t += (1..n) * i }
print(t) }
f(110)
42`,
    [3],
  ],
  [
    'a decrease, and a variable that holds a view',
    `function f(z) { let t = zeros(110)
t -= z * -2
print(t)
t = zeros(110)
t += 1..110
t += z * 2
print(t) }
f(1..110)
42`,
    [2, 3],
  ],
])(
  'a list increased by a value computed from a local prints its prefix (CE-4665): %s',
  (_name, source, factors) => {
    const lines = factors.map(multiples);
    expect(printed(source)).toEqual({
      interpreted: lines,
      compiled: lines,
      value: 42,
    });
  }
);

test('an array cell increased by a value computed from a local holds a list (CE-4665)', () => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  // The second store has a computed base, `same(a)`.
  const { diagnostics } = executeEpsil(
    ce,
    `function same(a) { a }
function f(z) { let a = arrayFrom([zeros(110), zeros(110)])
a[1] += z * 2
same(a)[2] += z * 3
print(a[1])
print(a[2]) }
f(1..110)`,
    { mode: 'interpret' }
  );
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(lines).toEqual([multiples(2), multiples(3)]);
});

const rows =
  'let n = listFrom([[i, i] for i in 1..110])\n' +
  'let m = listFrom([[i, 1] for i in 1..110])\n';
const points =
  'let n = listFrom([(i, i) for i in 1..110])\n' +
  'let m = listFrom([(i, 1) for i in 1..110])\n';
test.each([
  ['a computed list', 'let a = (1..110) + 1\na += 1\nprint(a)'],
  ['a decreased list', 'let b = insert(xs, 1, 5)\nb -= 1\nprint(b)'],
  ['an incremented element', 'xs[1] += 1\nxs += 1\nprint(xs)'],
  ['an assigned sum', 'xs[1] += 1\nxs = xs + 1\nprint(xs)'],
  // The right side keeps the name of a variable, so the store lists it.
  [
    'a right side with a name',
    'let k = 2\nlet t = zeros(110)\nt += xs |> map(x => x * 2)\nprint(t)\n' +
      't = zeros(110)\nt += [x * k for x in xs]\nprint(t)\n' +
      't = zeros(110)\nt += xs + (1..110)\nprint(t)',
  ],
  [
    'two lists of numbers',
    'let ys = zeros(110)\nys += xs\nlet a = listFrom(1..101)\n' +
      'a += insert(1..100, 1, 5)\nprint(ys, a)',
  ],
  // A local that holds a range, and a `map` of it, are added as views, which
  // an assignment keeps.
  [
    'a view that a local holds, at each turn',
    'for f in 1..2 { let t = zeros(110)\nfor k in 1..3 { let r = (1..110) * k\n' +
      't += if f > 1 { r } else { map(x => x * 2, r) }\nprint(t) } }',
  ],
  // The number of elements of the result decides.
  [
    '100 and 101 elements',
    'let a = zeros(100)\na += 1..100\nlet b = zeros(101)\nb += 1..101\nprint(a, b)',
  ],
  [
    'a right side with no name',
    'let t = zeros(110)\nlet k = 3\nt += (1..110) * k\nprint(t)\n' +
      't += reverse(xs)\nprint(t)\nt += insert(deleteAt(xs, 1), 1, 5)\nprint(t)',
  ],
  [
    'the variable itself, and a copy',
    'xs[1] += 1\nlet u = xs\nxs += xs\nprint(xs, u)\nlet c = [xs, 1]\nprint(c)',
  ],
  [
    'arithmetic on an increased list',
    'let t = zeros(110)\nt += 1..110\nprint(t + 1, t * 2 + 1, t > 3)',
  ],
  [
    'a list or a range that only the run time knows',
    'function f(z) { let t = zeros(110)\nt += z\nprint(t) }\nf(1..110)\nf(xs)\n' +
      'let t = zeros(110)\nfor p in [1..110, zeros(110)] { t = zeros(110)\n' +
      't += p\nprint(t) }',
  ],
  [
    'a function that gives the sum',
    'let t = zeros(110)\nfunction f() scope { t += 1..110 }\n' +
      'function g() scope { t += xs + (1..110) }\nprint(f(), g(), t)',
  ],
  [
    'a view in one branch, and a list in the other',
    'let v = listFrom(1..3)\nlet s = zeros(3)\n' +
      'for i in 1..4 { s += if i > 2 { reverse(v) } else { v } }\nprint(s)\n' +
      'for i in 1..2 { let t = zeros(110)\n' +
      't += if i > 1 { reverse(xs) } else { xs }\nprint(t)\n' +
      't = zeros(110)\nt += if i > 1 { do { [2 * j for j in 1..110] } } else { xs }\n' +
      'print(t)\nt = zeros(110)\nlet k = 2\n' +
      't += if i > 1 { [x * k for x in xs] } else { reverse(xs) }\nprint(t) }',
  ],
  // An assignment lists arithmetic that a function gives, as it does a name.
  [
    'the arithmetic of a function',
    'function g(q) { (1..110) * q }\nlet t = zeros(110)\n' +
      'for i in 1..3 { t += g(i) }\nlet a = g(3)\nlet b = g(3) + 1\n' +
      'let c = reverse(g(3))\nprint(t, a, b, c, g(3))',
  ],
  [
    'a function that reads the length of its parameter',
    'function h(q) { (1..110) + length(q) }\nlet a = h(xs)\nprint(a)',
  ],
  [
    'a function that stores its arithmetic, and one that maps',
    'function g(q) { let a = (1..110) * q\na }\n' +
      'function m(q) { map(x => x + 1, 1..110) }\nlet t = zeros(110)\n' +
      'for i in 1..3 { t += g(i) }\nlet a = g(3)\nlet b = m(1)\n' +
      't += b\nprint(t, a, b)',
  ],
  // Two tables with the same lengths are added at once.
  ['two tables', rows + 'n += m\nprint(n)\nn -= m\nprint(n)'],
  ['a table and a number', rows + 'n += 1\nprint(n)\nm += n\nprint(m)'],
  ['a table and a list', rows + 'n += xs\nprint(n)'],
  ['a table and a view', rows + 'n += [[i, 1] for i in 1..110]\nprint(n)'],
  [
    'rows with different lengths',
    'let n = listFrom([listFrom(1..(i % 3 + 1)) for i in 1..110])\n' +
      'let m = n\nn += m\nprint(n)',
  ],
  ['points', points + 'n += m\nprint(n)\nm += (1, 2)\nprint(m)'],
  ['arithmetic on points', points + 'print(n + m, n * 2, -n, n + (1, 2))'],
])('an increased long list matches the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(long + source + '\n42');
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

// CE-4659: the canonical form of `ys + ys^2 + 3` is one sum of three terms, so
// the inner sum of the source has no expression of its own.
test.each([
  [
    'let ys = 1..110\nprint(ys + ys^2 + 3)',
    prefix((i) => i + i ** 2 + 3),
  ],
  [
    'let ys = 1..110\nprint(ys^2 + 3 * ys - 1)',
    prefix((i) => i ** 2 + 3 * i - 1),
  ],
  [
    'function f(ys: list<number>) { ys^2 + ys + 1 }\nprint(f(1..110))',
    prefix((i) => i ** 2 + i + 1),
  ],
])(
  'a sum of three terms of a range prints its prefix: %s',
  (source, text) => {
    expect(printed(source + '\n42')).toEqual({
      interpreted: [text],
      compiled: [text],
      value: 42,
    });
  }
);

test.each([
  [
    'three terms of a list',
    'print(xs + xs^2 + 3, xs^2 + 3 * xs - 1, 2 * xs * 3, (xs + 0) + 1)',
  ],
  [
    'products, signs and terms that cancel',
    'let r = 1..110\nlet q = 3\nprint(2 * r * 3, r * 0.5 * r * 3, -r + 2 + 3)\n' +
      'print((r + 0) + 1, r + q - q, r - r + 1, xs + r - r)',
  ],
  [
    'an operator on a merged sum',
    'let r = 1..110\nprint((2 * r)^2, abs(r + 1 + 2), r + 1 + 2 > 5)\n' +
      'print(reverse(r + 1 + 2), append(r + 1 + 2, 4), sort(r + 1 + 2))',
  ],
  [
    'other sources',
    'let r = reverse(xs)\nprint(r + r^2 + 3, insert(xs, 1, 0) + 1 + 2)\n' +
      'print([1..110, 1..3][1] + 1 + 2, (1..110 |> abs) + 1 + 2)',
  ],
  [
    '100 and 101 elements',
    'let a = 1..100\nlet b = 1..101\nprint(a + a^2 + 3, b + b^2 + 3)',
  ],
  [
    'an assignment',
    'let k = 2\nlet r = 1..110\nlet a = r + r^2 + 1\nprint(a)\n' +
      'let b = (1..110) + (1..110)^2 + k\nprint(b)\nlet c = xs + xs^2 + (1..110)\n' +
      'print(c)\nlet t = zeros(110)\nt += r + r^2 + 1\nprint(t)',
  ],
  [
    'a parameter with no type',
    'function f(v) { print(v^2 + v + 1) }\nf(xs)\nf(1..110)\nf(3)\n' +
      'function g(v) { v + mean(v) + 1 }\nprint(g(xs * 0.5))',
  ],
  [
    'points and rows',
    'let n = listFrom([(i, i) for i in 1..110])\n' +
      'let m = listFrom([[i, 1] for i in 1..110])\n' +
      'print(n + (1, 2) + (3, 4), m + m + 1)',
  ],
  [
    'a long sum',
    'let r = 1..110\nprint(r + r * 2 + r * 3 + r * 4 + r * 5 + r * 6 + r^2 +\n' +
      'r * 7 + r * 8 + r * 9 + r * 10 + r * 11 + r * 12 + 13)',
  ],
])('a merged sum prints as in the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(long + source + '\n42');
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

// CE-4865: the interpreter keeps a call of `append` or `join` as it is written
// in the view of an operator, so an assignment lists a view that reads a name.
test('a variable that holds an appended list times 2 prints a prefix of points', () => {
  const line = prefix((i) => '(' + 2 * i + ', ' + 2 * i + ')');
  expect(
    printed(
      'let n = listFrom([(i, i) for i in 1..110])\n' +
        'let q = append(n, (1, 2)) * 2\nprint(q)\n42'
    )
  ).toEqual({ interpreted: [line], compiled: [line], value: 42 });
});

const fresh = 'listFrom([(i, i) for i in 1..110])';
const typed = 'v: list<tuple<number, number>>';
test.each([
  'let q = join(n, n) * 2\nprint(q)',
  'let q = join([(1, 2)], n) * 2\nprint(q)',
  'let q = append(append(n, (1, 2)), (3, 4)) * 2\nprint(q)',
  'let q = -append(n, (1, 2))\nprint(q)',
  'let q = append(n, (1, 2)) * 2 + (1, 1)\nprint(q)',
  'let q = append(sort(n), (1, 2)) * 2\nprint(q)',
  `let k = 3\nlet q = append(${fresh}, (k, 2)) * 2\nprint(q)`,
  'let q = append(xs, 1) > 2\nprint(q)',
  'let q = append(xs, 1) + (1..111)\nprint(q)',
  'let q = append(xs, 1) % 7\nprint(q)',
  'let q = append(xs, 1) % max(xs)\nprint(q)',
  `function f(${typed}) { let q = append(v, (1, 2)) * 2\nprint(q) }\nf(n)`,
  'let q = append(xs, 1) > max(xs)\nprint(q)',
  'let q = xs > repeat(50, 110)\nprint(q)',
  [
    'function h(v) { v * 2 }\n' +
      'function f(v) { let q = v > h(v)\nprint(q) }\nf(xs)'],
  [
    'function cutoff(v) { let s = 0\nfor x in v { s += x }\ns / 110 }\n' +
      'let q = xs > cutoff(xs)\nprint(q)'],
  [
    'function f(v: list<number>) { let q = v + (1..110)^2\nprint(q) }\n' +
      'f(floor(xs / 2))'],
  'print(append(n, (1, 2)) * 2)',
  `let q = append(${fresh}, (1, 2)) * 2\nprint(q)`,
  `const c = ${fresh}\nlet q = append(c, (1, 2)) * 2\nprint(q)`,
  'let q = append(listFrom(1..110), 1) % 7\nprint(q)',
  'let q = sort(append(n, (1, 2))) * 2\nprint(q)',
  'let q = append(n, (1, 2)) + (1, 1)\nprint(q)',
  'let q = append(n, (1, 2)) + n[1]\nprint(q)',
  'let q = append(n, (1, 2)) * length(n)\nprint(q)',
  'function f(v) { let q = append(v, (1, 2)) * 2\nprint(q) }\nf(n)',
  'function f(v) { let q = append(v, v[1]) + v[1]\nprint(q) }\nf(n)',
  'function f(v) { let q = append(v, 1) % 7\nprint(q) }\nf(xs)',
  'function f(w) { let q = append(n, (1, 2)) + w\nprint(q) }\nf(n[1])',
  'function f(w) { let q = w + join(n, n)\nprint(q) }\nf((1, 1))',
  'let q = append(xs, random()) > 2\nprint(q)',
  'let q = append(xs, 0.5) + (1..111) + max(xs)\nprint(q)',
  'let q = append(xs, 0.5) + max(xs) + (1..111)\nprint(q)',
  'let q = append(xs, 0.5) * (1..111) * max(xs)\nprint(q)',
  'let q = append(xs, 1) > sort(append(xs, 1))\nprint(q)',
  'let q = append(xs, 1) <= listFrom(append(xs, 1))\nprint(q)',
  'let q = xs > sort(xs)\nprint(q)',
  'let q = not (append(xs, 1) > sort(append(xs, 1)))\nprint(q)',
])('an operator on an appended list: %s', (source) => {
  const { interpreted, compiled } = printed(
    `let n = ${fresh}\nlet xs = listFrom(1..110)\n${source}\n42`
  );
  expect(interpreted).toHaveLength(1);
  expect(interpreted[0]).toMatch(/,\.\.\.\]$/);
  expect(compiled).toEqual(interpreted);
});

test('an appended item with an effect leaves no name in the view', () => {
  const { interpreted, compiled } = printed(
    `let n = ${fresh}\nfunction ask() { print("adding")\n(1, 2) }\n` +
      'let q = append(n, ask()) * 2\nprint(q)\n42'
  );
  expect(interpreted[0]).toBe('adding');
  expect(interpreted[1]).toContain('...');
  expect(compiled).toEqual(interpreted);
});

// CE-4667: the interpreter computes each term of a sum that has a point, so a
// term that is only a name gives a view with no name. An assignment keeps it.
const pointLists =
  'let n = listFrom([(i, i) for i in 1..110])\n' +
  'let m = listFrom([(i, 2 * i) for i in 1..110])\nlet p = (1, 2)\n';
test('a variable that holds points plus one point prints its prefix', () => {
  const text = prefix((i) => '(' + (i + 1) + ', ' + (i + 2) + ')');
  expect(
    printed(
      'let n = listFrom([(i, i) for i in 1..110])\nlet q = n + (1, 2)\n' +
        'print(q)\n42'
    )
  ).toEqual({ interpreted: [text], compiled: [text], value: 42 });
});

// CE-4869: the plan follows the calls of a function that a variable holds.
test('a function that a variable holds prints points plus one point by prefix', () => {
  const text = prefix((i) => '(' + (i + 1) + ', ' + (i + 2) + ')');
  expect(
    printed(
      'let n = listFrom([(i, i) for i in 1..110])\n' +
        'let g = z => { let w = z + (1, 2)\nprint(w) }\ng(n)\n42'
    )
  ).toEqual({ interpreted: [text], compiled: [text], value: 42 });
});

// Check the number of calls as well as their output.
test.each<[string, number]>([
  ...[
    '(1, 2) + n',
    'n + p * 2',
    '2 * (n + p)',
    '-(n + p)',
    'n + m + p',
    'n + (m + p)',
    'n + n[1]',
    'reverse(n) + p',
    'insert(n, 1, p) + p',
    '-(-n) + p',
    '(if length(n) > 2 { n } else { m }) + p',
  ].map((x): [string, number] => ['let q = ' + x + '\nprint(q)', 1]),
  ...[
    'n * 2',
    'n + m',
    'n * 2 + p',
    'p - n',
    'n - m + p',
    'map(x => x * 2, n) + p',
    '(n * 2 + p) * 2',
  ].map((x): [string, number] => ['let q = ' + x + '\nprint(q)', 1]),
  ...['m + p', '(1, 2) + m', 'm + p * 2', '2 * (m + p)', '-(m + p)'].map(
    (x): [string, number] => ['let t = n\nt += ' + x + '\nprint(t)', 1]
  ),
  ['let t = n\nt += m * 2 + p\nprint(t)', 1],
  ['let t = n\nfor i in 1..3 { t = t + p }\nprint(t)', 1],
  [
    'function f(z) { let w = z + p\nprint(w) }\nf(n)\nf(n * 2)\nf(reverse(n))',
    3,
  ],
  ['function f(z) { let w = z * 2 + p\nprint(w) }\nf(n)', 1],
  ['function g(z) { z * 2 }\nlet w = g(n) + p\nprint(w)', 1],
  [
    'function f(z) { let w = z + p\nprint(w) }\nf(n)\nf(reverse(n * 2))\nf(map(x => x * 2, n))',
    3,
  ],
  [
    'function f(z) { let w = z + p\nprint(w) }\nf(map(x => x * 2, n))\nf(n * 2)',
    2,
  ],
  [
    'function f(z) { let w = z + p\nprint(w) }\nf(n)\nf(n |> map(x => x * 2))',
    2,
  ],
  [
    'function g(y) { y * 2 }\nfunction f(z) { let w = z + p\nprint(w) }\nf(g(n))',
    1,
  ],
  [
    'function f(z, d) { let w = z + p\nprint(w)\nif d > 0 { f(z, d - 1) } }\n' +
      'f(n, 1)\nf(n * 2, 1)',
    4,
  ],
  [
    'function f(z, d) { let w = z + p\nprint(w)\nif d > 0 { f(z + p, d - 1) } }\n' +
      'f(n, 1)\nf(n * 2, 1)\nf(map(x => x * 2, n), 1)',
    6,
  ],
  ['let g = z => { let w = z + p\nprint(w) }\ng(n * 2)', 1],
  ['function f(z) { let w = z + p\nprint(w) }\nlet h = f\nh(n * 2)', 1],
  [
    'let g = z => { let w = z + p\nprint(w) }\ng(n)\ng(n * 2)\ng(reverse(n))',
    3,
  ],
  [
    'const g = z => { let w = z + p\nprint(w) }\nlet h = g\nh(n)\ng(n * 2)',
    2,
  ],
  [
    'function f(z) { let w = z + p\nprint(w) }\nlet h = f\nh(n)\nf(n * 2)',
    2,
  ],
  [
    'let g = z => print(z)\ng(n)\ng(n * 2)\ng(reverse(n))\ng(1..11)',
    4,
  ],
  [
    'let g = (z, d) => { let w = z + p\nprint(w)\nif d > 0 { g(z, d - 1) } }\n' +
      'g(n, 1)\ng(n * 2, 1)',
    4,
  ],
  ['let r = { go: z => { let w = z + p\nprint(w) } }\nr.go(n * 2)', 1],
  [
    'function f(z) { let w = z + p\nprint(w)\nz = 1 }\nf(n)\nf(n * 2)',
    2,
  ],
  ['function f(z) { z = z * 2\nlet w = z + p\nprint(w) }\nf(n * 2)', 1],
  [
    'function f(z) { for i in 1..2 { let w = z + p\nprint(w)\n' +
      'z = map(x => x * 2, z) } }\nf(n)\nf(n * 2)',
    4,
  ],
  [
    'function f(z, d) { let w = z + p\nprint(w)\nif d > 0 { f(z * 2, d - 1) } }\n' +
      'f(n, 1)\nf(n * 2, 1)',
    4,
  ],
  [
    'function f(z, d) { let w = z + p\nprint(w)\nif d > 0 { f(z + n, d - 1) } }\n' +
      'f(n, 1)',
    2,
  ],
  [
    'function f(z) { let w = z + p\nprint(w) }\nfunction g(q) { let u = q\n' +
      'f(q * 2)\nf(-(u + p))\nf(n * 2) }\ng(n)\ng(n * 2)',
    6,
  ],
  [
    'function f(z) { let w = z + p\nprint(w) }\nfor q in [n, m] { f(q * 2) }',
    2,
  ],
  [
    'function f(z) { z }\nfunction g(q) { let w = f(q * 2) + p\nprint(w) }\n' +
      'g(n)\ng(n * 2)',
    2,
  ],
  ...[
    'for j in 1..2 { let q = [(i, j) for i in 1..110]\nprint(q) }',
    'for j in 1..2 { let q = reverse([(i, j) for i in 1..110])\nprint(q) }',
    'let g = z => { let w = z + p\nprint(w) }\n' +
      'for j in 1..2 { g([(i, j) for i in 1..110]) }',
    'function f(z) { let w = z + p\nprint(w)\nz = 1 }\n' +
      'for j in 1..2 { f([(i, j) for i in 1..110]) }',
    'function f(k) { let q = map(x => (x, k), 1..110)\nprint(q) }\nf(3)\nf(4)',
  ].map((x): [string, number] => [x, 2]),
  ['let q = [(a, b) for (a, b) in [(i, i) for i in 1..110]]\nprint(q)', 1],
  ['let q = map((x: integer) => (x, x), 1..110)\nprint(q)', 1],
  [
    'for j in 1..2 { let q = map((x: integer) => (x, j), 1..110)\nprint(q) }',
    2,
  ],
  ...['x', '(x: integer)'].flatMap((x): [string, number][] => {
    const print = `let q = map(${x} => x + 1, 1..110)\nprint(q)`;
    return [
      [`function f() { let x = 3\n${print}\nx }\nf()`, 1],
      [`function f(x) { ${print} }\nf(3)`, 1],
      [`for x in 1..2 { ${print} }`, 2],
      [`function f() { const x = 3\n${print}\nx }\nf()`, 1],
      [`function f() { if true { let x = 3\nx }\n${print} }\nf()`, 1],
    ];
  }),
  [
    'function f(z: list<tuple<number, number>>, v: any) { let w = z + v\n' +
      'print(w) }\nf(n, p)\nf(n, m)',
    2,
  ],
])('points plus a point print as in the interpreter: %s', (source, count) => {
  const { interpreted, compiled } = printed(pointLists + source + '\n42');
  expect(interpreted).toHaveLength(count);
  expect(compiled).toEqual(interpreted);
});

// CE-4863: the interpreter computes the product of a point and a list of
// numbers at once, as the product of numbers. The product with a range, a
// minus sign or a divisor that is a variable is a view.
const allPoints = prefix((i) => '(' + i + ', ' + 2 * i + ')');
test('a long list times a point prints a prefix of points', () => {
  expect(printed('let xs = listFrom(1..110)\nprint(xs * (1, 2))\n42')).toEqual({
    interpreted: [allPoints],
    compiled: [allPoints],
    value: 42,
  });
});

test.each<[string, number]>([
  ['print((xs * 0.5) * (1, 2))', 1],
  ['print((xs + 1) * (1, 2))', 1],
  ['let q = xs * (1, 2) + (1, 1)\nprint(q)', 1],
  ['print((1..110) * (1, 2))', 1],
  ['print(listFrom(xs * (1, 2)))', 1],
  ...['p * xs', '2 * xs * p', 'xs * k * p', 'xs * xs * p', '-2 * xs * p'].map(
    (x): [string, number] => [
      `print(${x})\nlet q = ${x}\nprint(q)`,
      2,
    ]
  ),
  ...['-(xs * p)', '-xs * p', 'xs * 6 * p / k', 'reverse(xs) * p * 2'].map(
    (x): [string, number] => [
      `print(${x})\nlet q = ${x}\nprint(q)`,
      2,
    ]
  ),
  ...['rs * p', '-(rs * p)', '2 * rs * p', 'p - rs * p', 'p - xs * p'].map(
    (x): [string, number] => [`let q = ${x}\nprint(q)`, 1]
  ),
  ['let q = (rs + 1) * p\nprint(q)', 1],
  ['print(xs |> _ * p)\nprint(rs |> _ * p)', 2],
  ...['-rs * k', 'rs * -1'].map((x): [string, number] => [
    `print(${x})\nlet q = ${x}\nprint(q)`,
    2,
  ]),
  ['function f(v) { v * p }\nprint(f(xs))\nprint(f(rs))', 2],
  ['function f(v) { -v * p }\nprint(f(xs))', 1],
  [
    'function f(v, a) { v * a }\nprint(f(xs, p))\nprint(f(n, 2))',
    2,
  ],
  ['function f(v, a) { 2 * v * a }\nprint(f(xs, p))', 1],
  ['function f(v, a) { -v * a }\nprint(f(xs, p))', 1],
  [
    'function f(v) { v * p * 2 }\nprint(f(xs))\nprint(f(rs))\nprint(f(reverse(xs)))',
    3,
  ],
  [
    'let r = listFrom([[i, 1] for i in 1..110])\nprint(r * p)\n' +
      'print(r * p * 2)\nprint(-r * p)\nprint(r * k)\n' +
      'function f(v) { v * p }\nprint(f(r))',
    5,
  ],
  [
    'let r = listFrom([listFrom(1..i) for i in 1..110])\nprint(r * p)\n' +
      'function f(v) { v * p }\nprint(f(r))',
    2,
  ],
  [
    'let r = listFrom([[] for i in 1..110])\nprint(r * p)\n' +
      'function f(v) { v * p }\nprint(f(r))',
    2,
  ],
  [
    'let g = listFrom([[[i, i], [i, i]] for i in 1..110])\nprint(g * p)\n' +
      'function f(v, a) { v * a }\nprint(f(g, p))',
    2,
  ],
])(
  'a list times a point prints as in the interpreter: %s',
  (source, count) => {
    const { interpreted, compiled } = printed(
      'let xs = listFrom(1..110)\nlet rs = 1..110\nlet k = 3\n' +
        'let n = listFrom([(i, i) for i in 1..110])\nlet p = (1, 2)\n' +
        source +
        '\n42'
    );
    expect(interpreted).toHaveLength(count);
    expect(compiled).toEqual(interpreted);
  }
);

// CE-4505: the type of `ys > 3` is a boolean, and `ys` can be a list.
test('a parameter with no type maps over the long list it receives', () => {
  const compared = prefix((i) => i > 3);
  expect(
    printed('function f(ys) { ys > 3 }\nprint(f(listFrom(1..110)))\n42')
  ).toEqual({ interpreted: [compared], compiled: [compared], value: 42 });
  const sums = prefix((i) => i + 1);
  expect(
    printed('function show(ys) { print(ys + 1) }\nshow(1..110)\n42')
  ).toEqual({ interpreted: [sums], compiled: [sums], value: 42 });
  // The second argument is the list, also beside a formula with `_`.
  const stage = '1..110 |> pr(reverse(_), _)\n42';
  expect(printed('function pr(a, b) { print(b > 3) }\n' + stage)).toEqual({
    interpreted: [compared],
    compiled: [compared],
    value: 42,
  });
});

test.each([
  [
    'other operators',
    'function f(ys) { print(-ys, !(ys > 3), "{ys}", ys * 2 > 3) }\nf(1..110)\nf(4)',
  ],
  [
    'a list of numbers and a range',
    'function f(ys) { ys + 1 }\nfunction g(z) { print(f(z)) }\n' +
      'print(f(5), f(1..110), f(xs))\ng(xs)\ng(1..110)\nprint(f(1..110))',
  ],
  [
    'an assignment',
    'function f(ys) { let a = ys > 3\nprint(a) }\nf(xs)\nf(1..110)\n' +
      'function g(ys) { ys > 3 }\nlet b = g(xs)\nprint(b)',
  ],
  [
    'a function that calls another one',
    'function f(ys) { ys > 3 }\nfunction g(zs) { f(zs) }\nlet h = f\n' +
      'print(g(xs), h(xs), g(1))',
  ],
  [
    'a function given to a function',
    'function twice(g, x) { g(g(x)) }\nfunction next(x) { x + 1 }\n' +
      'print(twice(next, 1..110))',
  ],
  [
    'a branch',
    'function f(ys, k) { if k > 0 { ys > k } else { ys < 3 } }\n' +
      'print(f(xs, 3), f(xs, 0), f(2, 1))',
  ],
  [
    'a call that prints its argument',
    'function show(z) { print(z) }\nfunction f(ys) { show(ys > 3) }\n' +
      'f(1..110)\nf(4)',
  ],
  [
    'views in a view',
    'function t(ys) { [ys * k for k in 1..3] }\n' +
      'function u(ys) { map(k => ys > k, 1..3) }\nprint(t(1..110), u(xs), t(2))',
  ],
  ['a default value', 'function f(ys = 3) { ys > 3 }\nprint(f(), f(1..110))'],
  // The calls do not all give the same kind of value.
  [
    'a function called with a range and a number',
    'function f(ys) { print(ys + 1) }\nf(1..110)\nf(3)',
  ],
  [
    'other operators on a range and a number',
    'function f(ys) { print(ys - 1, 2 - ys, floor(ys * 0.5), abs(ys - 5)) }\n' +
      'f(1..110)\nf(3)\nf(1..5)',
  ],
  [
    'a function that only a `map` or a pipe calls',
    'function f(ys) { ys + 1 }\nfunction g(ys) { print(ys > 3) }\n' +
      'function h(ys) { ys > 3 }\nlet rows = [1..110, 1..12]\n' +
      'print(map(f, rows), rows |> map(h), rows |> h)\nprint(map(g, rows))',
  ],
  [
    'a function literal over the rows of a parameter',
    'function g(rows) { map(r => r > 3, rows) }\nprint(g([1..110, 1..4]))',
  ],
  [
    'a pipe into the name of an operator',
    'function f(ys) { abs(ys) |> abs }\nprint(f(1..110), f(xs), f(3))\n' +
      'let r = f(1..4)\nfor x in r { print(x) }\nprint(1..110 |> abs)',
  ],
  [
    'a list that a pipe gives to a function',
    'function f(v) { v * 2 }\nprint(f(1..110 |> abs), f(xs |> abs), f(2))\n' +
      'print(listFrom(f(1..110 |> abs)), f(listFrom(1..4 |> abs)))',
  ],
  [
    'a piped list in the place of `_`',
    'function show(row, k) { print(row > 3)\nk }\nlet rows = [1..110, 1..12]\n' +
      'let r = listFrom(rows |> map(show, _, 1..2))',
  ],
  [
    'a spread argument',
    'function f(ys, k) { print(ys + k) }\nlet a = [1..110, 2]\nf(...a)\n' +
      'f(...[1, 2])',
  ],
  [
    'a function that a `map` also calls',
    'function f(ys) { ys + 1 }\nprint(map(f, [1, 2]), f(1..110))\n' +
      'function g(ys) { print(ys + 1) }\ng(1..110)\nprint(map(g, [1, 2]))',
  ],
  [
    'a recursive call with another argument',
    'function f(ys, n) { if n == 0 { ys } else { f(ys + 1, n - 1) } }\n' +
      'print(f(1..110, 2), f(1, 2))',
  ],
  [
    'an operator that gives one value',
    'function f(ys) { max(ys) + 1 }\nfunction g(ys) { ys > max(ys, 3) }\n' +
      'print(f(1..110), g(1..110))',
  ],
])(
  'a parameter with no type prints as in the interpreter: %s',
  (_name, source) => {
    const { interpreted, compiled } = printed(long + source + '\n42');
    expect(interpreted.length).toBeGreaterThan(0);
    expect(compiled).toEqual(interpreted);
  }
);

// CE-4655: `v / mean(v)` is a `broadcastable<number>`. The interpreter computes
// a list of numbers at once, and keeps a long list of rows as a view.
test.each(['v - mean(v)', 'v / mean(v)', 'let m = mean(v)\nv - m'])(
  'a function returns every number and prints the prefix: %s',
  (body) => {
    const source = `let xs = listFrom(1..110)
function c(v) { ${body} }
print(c(xs * 0.5))
c(xs * 0.5)`;
    const { interpreted, compiled, value } = printed(source);
    expect(compiled[0]).toMatch(/,\.\.\.\]$/);
    const shown = value as number[];
    expect(shown).toHaveLength(110);
    if (body.includes('/')) {
      expect(shown[0]).toBeCloseTo(0.5 / 27.75, 12);
      expect(shown[109]).toBeCloseTo(55 / 27.75, 12);
    } else {
      expect(compiled[0].startsWith('[-27.25,-26.75,')).toBe(true);
      expect(shown[109]).toBe(27.25);
    }
    expect(compiled).toEqual(interpreted);

  }
);

test.each([
  [
    'other operators and other statistics',
    'function f(v) { print(v + mean(v), v * mean(v), mean(v) / v,\n' +
      'v / median(v), v / variance(v), v / standardDeviation(v)) }\nf(ds)',
  ],
  [
    'an operator on the result',
    'function f(v) { (v / mean(v) + 1) * (v + mean(v)) }\n' +
      'print(f(ds), f([0.5, 1.5]), exp(f(ds) / 10000))',
  ],
  [
    'a view',
    'function f(v) { v / mean(v) }\n' +
      'print(f(reverse(ds)), f((1..110) * 0.5))',
  ],
  [
    'a list that the size of its source makes a view',
    'function f(v) { v / mean(v) }\nprint(f(insert(1..110, 1, 0.5)), f(ds))',
  ],
  [
    'a call through another function, a `map` or a pipe',
    'function f(v) { v / mean(v) }\nfunction g(v) { f(v) }\n' +
      'print(g(ds), map(f, [ds, ds]), ds |> f)',
  ],
  [
    'rows',
    'function f(v, k) { let m = if k > 0 { mean(v) } else { 2 }\nv / m }\n' +
      'print(f(listFrom([[k * 0.5, k * 0.25] for k in 1..110]), 0))',
  ],
  [
    'points',
    'function f(v, k) { let m = if k > 0 { mean(v) } else { 2 }\nv / m }\n' +
      'print(f(listFrom([(k * 0.5, k * 1.5) for k in 1..110]), 0))',
  ],
])('a list and its mean print as in the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(
    long + 'let ds = xs * 0.5\n' + source + '\n42'
  );
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

// CE-4855: the type of `v * 2` does not say whether `v` holds numbers or rows.
// The interpreter keeps the result for more than 100 rows as a view.
const tableRows =
  'let rows = listFrom([[k * 0.5, k * 0.25] for k in 1..110])\n';
const tableEnds = prefix((i) => '[' + i + ',' + i / 2 + ']');
test('a function of a long table prints its first 100 rows', () => {
  const source = `let rows = listFrom([[k * 0.5, k * 0.25] for k in 1..110])
function c(v) { v * 2 }
print(c(rows))
42`;
  expect(printed(source)).toEqual({
    interpreted: [tableEnds],
    compiled: [tableEnds],
    value: 42,
  });
});

// A factor that the interpreter must compute makes it scale the table at once.
test('a function that scales a long table by a call prints a prefix of rows', () => {
  const { interpreted, compiled, value } = printed(
    tableRows + 'function c(v) { v * length([1, 2]) }\nprint(c(rows))\nc(rows)'
  );
  expect(value).toHaveLength(110);
  expect(compiled).toEqual([tableEnds]);
  expect(compiled).toEqual(interpreted);
});

test.each([
  ['a quotient by a length', 'function f(v) { v / length(v) }\nprint(f(rows))'],
  [
    'a quotient by a length, of points',
    'function f(v) { v / length(v) }\nprint(f(points))',
  ],
  [
    'a second parameter',
    'function f(v, w) { v - mean(w) }\nprint(f(rows, ds), f(ds, ds))',
  ],
  [
    'rows, points, numbers and one number',
    'function f(v) { v * 2 }\n' +
      'print(f(rows), f(points), f(ds), f(3), f([[1, 2]]))',
  ],
  [
    'other operators',
    'function f(v) { print(-v, v + 1, abs(v), sqrt(v), 1 - v / 4) }\nf(rows)',
  ],
  [
    'the declared type `list`',
    'function f(v: list) { v * 2 }\nprint(f(rows), f(ds))',
  ],
  [
    'an operator on the result',
    'function f(v) { v * 2 }\nprint(f(f(rows)), f(rows) + 1, f(xs) + rows)',
  ],
  [
    'an assignment',
    'function f(v) { v * 2 }\nlet a = f(rows)\nprint(a)\na += 1\nprint(a)\n' +
      'let b = f(ds)\nb += 1\nprint(b)',
  ],
  [
    'a list in one call and a view in another',
    'function f(v) { v + 1 }\nprint(f(ds), f(1..110), f(reverse(ds)))\n' +
      'function g(v) { abs(v) + 1 }\nprint(g(1..110), g(ds), g(rows))',
  ],
  [
    'the value of a function that a parameter holds',
    'function app(f, x) { f(x) * 2 }\nprint(app(abs, ds))\n' +
      'function twice(v, n) { if n == 0 { v } else { twice(v * 2, n - 1) } }\n' +
      'print(twice(rows, 2), twice(ds, 2))',
  ],
  [
    'a product with a computed factor',
    'function f(v, k) { print(v * k[1], v * length(k), v * length(k) * 2,\n' +
      'v * length(k) + 1, (v + 1) * length(k)) }\nf(rows, [2, 3])\n' +
      'function g(v) { v.x * 2 }\nprint(g({x: rows}), g({x: points}))',
  ],
  [
    'a product with a computed factor and a table of known type',
    'print(rows * xs[2], rows * xs[2] * 3, 2 * listFrom(rows), rows * 3)\n' +
      'print(reverse(rows) * xs[2], (rows + 1) * xs[2], points * xs[2])',
  ],
  [
    'a computed factor, with a table in one call and a view in another',
    'function f(v) { v * length(v) }\nprint(f(rows), f(reverse(rows)))\n' +
      'function g(v) { print(v * length(v)) }\ng(rows)\ng(reverse(rows))\n' +
      'function h(v) { v * abs(-2) }\nprint(h(rows), h(reverse(rows)))',
  ],
  [
    'arithmetic that gives its operand',
    'function f(v) { print(v * 1, v + 0, -(-v), v * 2 / 2) }\nf(rows)\n' +
      'function g(v) { v * 1 }\nprint(g(points), g(rows) * 2)',
  ],
  [
    'an operand that is always a view',
    'function f(v) { scan(v, (a, b) => a + b) * 2 }\nprint(f(ds), f(rows))',
  ],
  [
    'an operand that is a view in some calls',
    'function f(v) { append(v, 1) * 2 }\n' +
      'print(f(ds), f(reverse(ds)), f(f(ds)), f(1..110))',
  ],
  [
    'a view of the result, in a variable',
    'function f(v) { reverse(v * 2) }\nlet a = f(ds)\nlet b = f(reverse(ds))\n' +
      'print(a, b)',
  ],
  [
    'arithmetic on a view of a computed table',
    'function f(v) { let w = reverse(v * 2)\n' +
      'w * 2 }\n' +
      'function g(v) { take(v * 2, 105) }\n' +
      'print(f(rows), f(ds), g(ds) * 2, g(1..110) * 2)',
  ],
  [
    'a computed factor times a view of a computed table',
    'function f(v) { deleteAt(v * 2, 2) * length(v) }\n' +
      'print(f(ds), f(reverse(ds)))',
  ],
  [
    'arithmetic on a list with an item added',
    'function f(v) { append(v * 2, v[1]) / 2 }\n' +
      'function g(v) { append(v * 2, 1) * 2 }\n' +
      'function h(v) { -append(v * length(v), 1) }\n' +
      'print(f(ds), f(rows), g(ds), g(reverse(ds)), h(ds))',
  ],
  [
    'a computed factor in one function and a number in another',
    'function g(v) { v * length(v) }\n' + 'print(g(ds) * 2, g(1..110) * 2)',
  ],
  [
    'a function literal that `map` calls',
    'function f(v) { map(w => w * 2, [v, v]) }\n' + 'print(f(rows), f(ds))',
  ],
  [
    'arithmetic that gives its operand before a pipe',
    'function keep(x) { x }\n' +
      'function f(v) { (v * 1) |> keep(_) }\n' +
      'function g(v) { (v + 0) |> keep(_) }\n' +
      'function h(v) { (v * 2) |> keep(_) }\n' +
      'print(f(rows), g(rows), h(rows))',
  ],
  [
    'a function literal with a block, a branch or a match',
    'function f(v) { map(w => { w * 2 }, [v, v]) }\n' +
      'function g(v) { map(w => if length(w) > 3 { w * 2 } else { w }, [v, v]) }\n' +
      'function h(v) { map(w => match w { _ => w * 2 }, [v, v]) }\n' +
      'print(f(rows), g(rows), h(rows))',
  ],
  [
    'arithmetic in a comprehension',
    'function f(v) { [v * k for k in 1..3] }\n' +
      'function g(v) { [w * 2 for w in [v, v]] }\n' +
      'function h(v) { tabulate(k => v * k, 3) }\n' +
      'print(f(rows), g(rows), h(rows))',
  ],
  [
    'a call that is printed and is the source of a view',
    'function g(v) { v * length(v) }\n' +
      'function f(v) { print(g(v))\n' +
      'reverse(g(v)) * 2 }\n' +
      'function h(v) { print(g(v))\n' +
      '-filter(g(v), x => true) }\n' +
      'print(f(ds), f(reverse(ds)))\n' +
      'print(h(ds), h(reverse(ds)))',
  ],
  // The runtime cannot record each view of these. They compile as before.
  [
    'a record of the result and the operand',
    'function f(v) { {a: v * 2, b: v} }\nprint(f(ds), f(reverse(ds)))',
  ],
  [
    'a recursive call with a list and with a view',
    'function f(v, n) { if n == 0 { v } else { f(v * length(v), n - 1) } }\n' +
      'print(f(ds, 2), f(reverse(ds), 2))',
  ],
  [
    'complex numbers that the program writes',
    'function f(v) { v * (2 + 3i) }\nprint(f([1, 2]), [real((2 + 3i) * (1 - i))])',
  ],
  [
    'rows of different lengths',
    'let n = listFrom([listFrom(1..(i % 3 + 1)) for i in 1..110])\n' +
      'function f(v) { v * length([1, 2]) }\nprint(f(n), n * xs[2])',
  ],
  [
    '100 and 101 rows',
    'function f(v) { v * 2 }\n' +
      'print(f(rows[1..100] |> listFrom), f(rows[1..101] |> listFrom))',
  ],
])('a long table prints as in the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(
    long +
      'let ds = xs * 0.5\n' +
      tableRows +
      'let points = listFrom([(k * 0.5, k * 0.25) for k in 1..110])\n' +
      source +
      '\n42'
  );
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

// CE-4653: the interpreter computes no list at once for these operators, so
// the result for more than 100 elements is always a view.
test('the remainder and the sign of a long list print their prefixes', () => {
  const source = `let xs = listFrom(1..110)
print(xs % 7)
42`;
  const ends = prefix((i) => i % 7);
  expect(printed(source)).toEqual({
    interpreted: [ends],
    compiled: [ends],
    value: 42,
  });
  const signs = prefix(() => 1);
  expect(printed(source.replace('xs % 7', 'sign(xs)'))).toEqual({
    interpreted: [signs],
    compiled: [signs],
    value: 42,
  });
});

test.each([
  ['an operator on the result', 'print(xs % 7 + 1, abs(ds % 7), -sign(ds))'],
  ['a source of decimal numbers', 'print(xs * 0.5 % 7, sign(xs * 0.5))'],
  [
    'other operators',
    'print(truncate(ds), arsinh(ds), erf(ds), erfc(ds), gammaLn(ds))\n' +
      'print(gamma(gs + 1), binomial(xs, 2), arctan2(ds, 1), arctan2(1, ds))',
  ],
  ['two lists', 'print(xs % ds, ds^ds, arctan2(ds, xs))'],
  ['a pipe', 'print(ds |> sign, abs(ds) |> sign |> abs)'],
  [
    'a function',
    'function f(v) { v % 7 }\nfunction g(v) { print(sign(v) * v) }\n' +
      'print(f(ds), f(3), map(f, [ds, ds]))\ng(ds)',
  ],
  [
    'a function that a parameter holds',
    'function app(f, x) { f(x) }\n' +
      'print(app(sign, ds), app(truncate, ds))\nlet a = app(sign, ds)\nprint(a)',
  ],
  [
    'two functions that a parameter holds, with short lists',
    'function app(f, x) { f(x) }\nprint(app(sign, [1, 2]), app(abs, [1, 2]))',
  ],
  ['a branch', 'print(if xs[1] > 0 { ds % 7 } else { ds })'],
  ['a short list', 'print(listFrom(1..100) % 7, sign(1..100))'],
  ['a list function', 'print(append(ds % 7, 1), sort(ds % 7), [sign(ds)])'],
  [
    'operators that are computed at once',
    'print(abs(ds), floor(ds), round(ds), -ds, ds^2, ds^0.5, sqrt(ds))\n' +
      'print(ds / 3, 1 / ds, ds * ds, ds - gs, sin(ds), exp(gs), ln(ds))\n' +
      'function f(v, k) { v^k }\nprint(f(gs, 2), 1 * sin(ds))',
  ],
])('arithmetic with no computation at once: %s', (_name, source) => {
  const { interpreted, compiled } = printed(
    long + 'let ds = xs * 0.5\nlet gs = xs / 1000.5\n' + source + '\n42'
  );
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

// Some digits differ. Check the cutoff on both routes.
test.each([
  '2^gs',
  'pi^gs',
  'ds^(1/3)',
  'ds^pi',
  'power(ds)',
  'log(ds, 3)',
  'log(ds, e)',
  'log(3, ds)',
  'b^gs',
  'ds |> log(_, 3)',
  'ds |> log(_, 2)',
  'log(ds, 2)',
  'log(ds, 10)',
  'e^gs',
])('a power or a logarithm shows a prefix: %s', (expression) => {
  const { interpreted, compiled } = printed(
    long +
      'let ds = xs * 0.5\nlet gs = xs / 1000.5\nlet b = 2.5\n' +
      'function power(v) { v^pi }\n' +
      `print(${expression})\n42`
  );
  expect(interpreted[0]).toMatch(/,\.\.\.\]$/);
  expect(compiled[0]).toMatch(/,\.\.\.\]$/);
});

// An assignment lists a view that keeps the name of a variable. An operand
// that must be computed makes the interpreter compute each operand first.
test.each([
  'xs % 7',
  'xs % ds',
  'sign(xs) % (xs * 2)',
  'reverse(xs) % 7',
  'xs * 0.5 % 7',
  'xs % (xs * 2)',
  'xs % sort(xs)',
  'xs % sign(1..110)',
  'xs % twice(xs)',
  '(xs % (xs * 2)) + 1',
  'map(x => x + 1, xs % (xs * 2))',
])('a variable that holds %s', (expression) => {
  const { interpreted, compiled } = printed(
    long +
      'let ds = xs * 0.5\nfunction twice(v) { v * 2 }\n' +
      `let a = ${expression}\nprint(a)\n42`
  );
  expect(interpreted[0]).toMatch(/,\.\.\.\]$/);
  expect(compiled).toEqual(interpreted);
});

test('a list using a tuple local prints the same prefix', () => {
  const { interpreted, compiled } = printed(`function h() {
  let (i, j) = (1, 2)
  let q = [i for i in 1..110]
  print(q)
}
h()
42`);
  expect(interpreted).toEqual([prefix((i) => i)]);
  expect(compiled).toEqual(interpreted);
});

// CE-4857: the interpreter replaces each term of a sum or a product with its
// value when one of them is a computed call, and the view then has no name.
test('a variable that holds a list plus a computed range prints its prefix', () => {
  const text = prefix((i) => i + i ** 2);
  expect(
    printed(`let xs = listFrom(1..110)
let q = xs + (1..110)^2
print(q)
42`)
  ).toEqual({ interpreted: [text], compiled: [text], value: 42 });
});

test.each([
  'xs * ((1..110) + 1)',
  'xs + abs(1..110) + 1',
  'xs + (1..110) + max(xs)',
  'xs^2 + rs',
  'xs * rs * length(xs)',
  '-xs + rs',
  'sign(1..110) + xs',
  'twice(xs) + xs + rs',
  'sign(xs * 2) * xs',
  'sqrt(ds) + rs',
  'xs + reverse(1..110) + k^2',
  '2 * (xs + (1..110)^2) + xs',
  'xs / 1 + (1..110)^2',
  'reverse(xs + (1..110)^2)',
  'xs + 1 + (1..110)',
  'xs + xs + (1..110)',
  '2 * xs * (1..110)',
  '(1..110) * -xs * 2',
  'xs + rs + 2 * 3',
  'xs + reverse(1..110) + k',
  'xs + rs^2',
  'xs - rs^2',
  'xs + twice(rs)',
  'xs + map(x => x + 1, xs) + k^2',
  'floor(xs / 2) + rs',
  'rs / 1 * xs^2',
  'rs / 2.0 * xs^2',
  'rs / 2.5 * max(xs)',
])('a variable that holds the sum or the product %s', (expression) => {
  const { interpreted, compiled } = printed(
    long +
      'let ds = xs * 0.5\nlet rs = 1..110\nlet k = 3\n' +
      `function twice(v) { v * 2 }\nlet q = ${expression}\nprint(q)\n42`
  );
  expect(interpreted[0]).toMatch(/,\.\.\.\]$/);
  expect(compiled).toEqual(interpreted);
});

// Whether the interpreter computes a term at once depends on its numbers. It
// keeps a list of fractions, or of integers and doubles, in a view with names.
test.each<[string, string]>([
  ['let a = xs / 2', 'floor(a) + rs'],
  ['let a = xs * 0.5', 'floor(a) + rs'],
  ['let a = floor(xs / 2)', 'a * 2 + rs'],
  ['let h = 1 / 3', 'floor(xs * h) + rs'],
  ['let h = 0.5', 'xs * h + rs'],
  ['let a = map(x => x / 2, xs)', 'floor(a) + rs'],
  ['let a = map(x => x * 0.5, xs)', 'a * 2 + rs'],
  ['function f(v) { v / 2 }', 'floor(f(xs)) + rs'],
  ['function f(v) { v * 2 }', 'f(xs) + rs'],
  ['function f(v) { listFrom(floor(v / 2)) }', 'f(xs) + rs'],
  ['let k = 2', 'floor(xs / k) * 2 + rs'],
  ['let k = 2', 'xs / 2.0 + rs'],
  ['let k = 2', '1 - xs + rs'],
  ['let k = 2', 'rs - xs'],
  ['let k = 2', 'floor(xs * 1/3) + rs'],
  ['let h = 100 / 2', 'xs * h + (1..110)'],
  ['let f = x => floor(x / 2)', 'f(xs) * 2 + rs'],
  [
    'let a = map(x => if x > 5 { x * 0.5 } else { x }, xs)',
    'a * 2 + rs'],
])('exact numbers and doubles in a sum: %s, %s', (setup, sum) => {
  const { interpreted, compiled } = printed(
    long + `let rs = 1..110\n${setup}\nlet q = ${sum}\nprint(q)\n42`
  );
  expect(interpreted[0]).toMatch(/,\.\.\.\]$/);
  expect(compiled).toEqual(interpreted);
});

test('a chain of sums of one variable is analyzed in a short time', () => {
  let source = 'let a0 = 1\n';
  for (let i = 1; i <= 40; i++) source += `let a${i} = a${i - 1} + a${i - 1}\n`;
  const { interpreted, compiled } = printed(
    long + source + 'let q = xs * a40 + (1..110)\nprint(q)\n42'
  );
  expect(compiled).toEqual(interpreted);
});

test('a chain of variables with several kinds of numbers is analyzed in a short time', () => {
  let source = 'let a0 = 1\nlet b0 = 1\na0 = 0.5\nb0 = 0.5\n';
  for (let i = 1; i <= 30; i++) {
    const sum = `a${i - 1} + b${i - 1}`;
    source += `let a${i} = 1\nlet b${i} = 1\na${i} = ${sum}\nb${i} = ${sum}\n`;
  }
  const start = performance.now();
  const compilation = compileEpsil(
    long + source + 'let q = xs * a30 + (1..110)\nprint(q)\n42',
    { structured: true }
  );
  expect(compilation.kind).toBe('compiled');
  expect(performance.now() - start).toBeLessThan(20_000);
});

test('a chain of functions that pass a parameter two times is analyzed in a short time', () => {
  let source =
    'function f0(v: list<number>) { let w = v + (1..110)^2\nprint(w) }\n';
  for (let i = 1; i <= 24; i++)
    source += `function f${i}(v: list<number>) { f${i - 1}(v)\nf${i - 1}(v) }\n`;
  const start = performance.now();
  const compilation = compileEpsil(long + source + 'f24(xs)\n42', {
    structured: true,
  });
  expect(compilation.kind).toBe('compiled');
  expect(performance.now() - start).toBeLessThan(20_000);
});

test.each([
  [
    'a parameter that receives fractions',
    'function f(v) { let w = v + (1..110)^2\nprint(length(w))\n' +
      'let q = floor(v) + (1..110)^2\nprint(q) }\nf(xs / 2)',
    2,
  ],
  [
    'a parameter',
    'function f(v: list<number>) { let w = v + (1..110)^2\nprint(w) }\n' +
      'f(xs)\nf(1..110)\nf(reverse(xs))\nf(xs * 2)',
    4,
  ],
  [
    'a view that a loop computes again',
    'let a = xs % 7\nfor i in 1..4 { a = sign(a - 3) * a + a^2\nprint(a) }',
    4,
  ],
  [
    'a loop that adds a range',
    'let a = xs * 0.5\nfor i in 1..3 { a = a * 2 + (1..110)^2\nprint(a) }',
    3,
  ],
  [
    'two lists of points',
    'let n = listFrom([(i, i) for i in 1..110])\nlet m = n + n\n' +
      'let q = (n + (1, 2)) * 2 + m\nprint(q)\nlet p = n * 2 + m\nprint(p)',
    2,
  ],
])('the terms of a sum with a computed call: %s', (_name, source, count) => {
  const { interpreted, compiled } = printed(long + source + '\n42');
  expect(interpreted).toHaveLength(count);
  expect(compiled).toEqual(interpreted);
});

// CE-4861: the canonical form of a subtraction is a sum, and the one of a
// quotient can be a product.
test.each([
  [
    `let n = listFrom([(i, i) for i in 1..110])
let q = n - (1, 2)
print(q)
42`,
    prefix((i) => '(' + (i - 1) + ', ' + (i - 2) + ')'),
  ],
  [
    `let n = listFrom([(i, i) for i in 1..110])
let q = 2 * (n - (1, 2))
print(q)
42`,
    prefix((i) => '(' + (2 * i - 2) + ', ' + (2 * i - 4) + ')'),
  ],
  [
    `let q = (1..110) - 1
print(q)
42`,
    prefix((i) => i - 1),
  ],
])(
  'a variable that holds a subtraction prints its prefix: %#',
  (source, text) => {
    expect(printed(source)).toEqual({
      interpreted: [text],
      compiled: [text],
      value: 42,
    });
  }
);

test('a variable that holds a product divided by an integer prints its prefix', () => {
  // The interpreter keeps the fractions, and the program has doubles.
  expect(
    printed(`let xs = listFrom(1..110)
let q = xs * (1..110)^2 / 2
print(q)
42`)
  ).toEqual({
    interpreted: [prefix((i) => i % 2 ? i ** 3 + '/2' : i ** 3 / 2)],
    compiled: [prefix((i) => i ** 3 / 2)],
    value: 42,
  });
});

test.each([
  'xs - (1..110)',
  'xs - (rs + 1)',
  'xs - rs * xs',
  'rs - rs^2',
  'reverse(xs) - 1',
  'reverse(rs - 1)',
  'append(rs, 1) - 1',
  '[i for i in 1..110] - 1',
  'ms - 1',
  'ds * rs / 2',
  'ds * rs^2 / 2',
  'rs * (rs - 1) / 2',
  'rs * 4 / 2',
  '(rs - 1) |> reverse',
  '(xs - (1..110)) |> reverse',
  '(xs - reverse(xs)) |> reverse',
  '(reverse(xs) - xs) |> reverse',
  '(-xs^2 - rs) |> reverse',
  '(ms - 1) |> reverse',
  '(rs - (1..110)^2) |> abs',
  '(xs - reverse(xs) - 1) |> reverse',
  '(xs - (reverse(xs) - 1)) |> reverse',
  '(rs - max(xs) - 1) |> reverse',
  '(rs + max(xs) + 1) |> reverse',
  '(rs * max(xs) / 2.0) |> reverse',
  '(xs + (-(a + b)) - 1) |> reverse',
  '(-(xs - reverse(xs)) - 1) |> reverse',
  '(xs - -reverse(xs) - 1) |> reverse',
  '(-(rs - max(xs)) - 1) |> reverse',
  'xs |> join(_, rs + max(xs))',
  'xs |> join(_, rs + max(xs) + 1)',
  'rs |> zip(_, (1..110) - 1)',
  'rs |> zip(_, xs * 2)',
])(
  'a variable that holds the subtraction or the quotient %s',
  (expression) => {
    const { interpreted, compiled } = printed(
      long +
        'let ds = xs * 0.5\nlet rs = 1..110\nlet a = 2\nlet b = 5\n' +
        'let ms = listFrom([[i, i + 1] for i in 1..110])\n' +
        `let q = ${expression}\nprint(q)\nprint(${expression})\n42`
    );
    expect(interpreted[0]).toMatch(/,\.\.\.\]$/);
    expect(compiled).toEqual(interpreted);
  }
);

// `a * 2` is computed when `a` holds a list, and keeps the name `a` when `a`
// holds a view. The assignment then lists the result, so the text alternates.
test.each([
  'a * 2 % 7',
  '(a * 2 + 3) % 7',
  'k * a % 7',
  'a * 2 % 7 + 1',
  'sign(a * 2 % 7 - 3) + 5',
  'a * 2 % length(a)',
  '(a * 2 + length(a)) % 97',
  '(a * 2 + i * 2) % (i + 96)',
])('a long list that a loop replaces with %s', (expression) => {
  const loop = (first: string) =>
    `let k = 2\nlet a = ${first}\n` +
    `for i in 1..4 { a = ${expression}\nprint(a) }\n42`;
  const inFunction = (first: string) =>
    loop('v').replace('let a', 'function f(v) {\nlet a').slice(0, -3) +
    `\na }\nlet r = f(${first})\n42`;
  for (const first of ['xs', '[1, 2, 3]']) {
    const result = printed(long + inFunction(first));
    expect(result.interpreted).toHaveLength(4);
    expect(result.compiled).toEqual(result.interpreted);
  }
  const { interpreted, compiled } = printed(long + loop('xs'));
  expect(interpreted.every((x) => x.endsWith(',...]'))).toBe(true);
  expect(compiled).toEqual(interpreted);
  const short = printed(loop('[1, 2, 3]'));
  expect(short.compiled).toEqual(short.interpreted);
});

test('the remainder of a large product is exact in a loop and in a list', () => {
  const { interpreted, compiled } = printed(`let a = [5, 7]
let n = 1103527590
for i in 1..5 {
  a = (a * 1103515245 + 12345) % 2147483648
  n = (n * 1103515245 + 12345) % 2147483648
}
print(a, n)
42`);
  expect(compiled).toEqual(interpreted);
});

// The runtime does not know that `reverse(ds)` is a view.
test.each(['f(ds)\nf(reverse(ds))', 'f(reverse(ds))\nf(ds)'])(
  'a call with a list does not change what a call with a view prints: %#',
  (calls) => {
    const source = `let ds = listFrom(1..110) * 0.5
function f(v) { print(v / mean(v)) }
${calls}
42`;
    const { interpreted, compiled } = printed(source);
    const view = calls.startsWith('f(ds)') ? 1 : 0;
    expect(interpreted[view]).toContain('...');
    expect(compiled[view]).toEqual(interpreted[view]);
  }
);

test('a function expands ranges inside a list', () => {
  const source = `function show(xs) { print(xs) }
let z = 1..11
show([z, z])
42`;
  expect(printed(source)).toEqual({
    interpreted: ['[' + literal + ',' + literal + ']'],
    compiled: ['[' + literal + ',' + literal + ']'],
    value: 42,
  });
});

const show = 'function show(xs) { print(xs) }\n';
test.each([
  ['a printed literal', 'let z = 1..11\nprint([z, z], (z, 2), {a: z}, z)'],
  ['nested literals', 'print([[1..11, 1..2], [1..3]], {b: {c: [2..5]}})'],
  [
    'the bounds',
    'let n = 11\nprint([1..n, n..1, 1..n + 1, -3..3, 2..-3, 1.5..4, 0..0])',
  ],
  ['a list of ranges', 'let r = [1..11, 2..12]\nprint(r, r[1], [r[1]], [r])'],
  [
    'a field',
    show + 'let r = {a: 1..11, b: 2}\nshow(r)\nshow(r.a)\nshow([r.a])',
  ],
  ['a function result', show + 'function f(n) { [1..n, 2..n] }\nshow(f(11))'],
  [
    'a failed check',
    'function check(name, actual, expected) {\n' +
      'if actual != expected { print(name, actual, expected) } }\n' +
      'check("a", [1..3], [1..14])\ncheck("b", 1..3, 1..14)\n' +
      'check("c", {a: 1..3}, {a: 1..14})',
  ],
  // An operator that gives a list keeps the ranges that it holds.
  [
    'a list that keeps its ranges',
    'let r = [1..12, 1..11]\nprint(append(r, 1..3), insert(r, 1, 1..3))\n' +
      'print(listFrom(r), [...r, 3..4], values({a: 1..3}), fill(1..3, 2))',
  ],
  [
    'a list that grows',
    'let r = []\nfor i in 1..3 { r = append(r, 1..i) }\nprint(r, r[2])',
  ],
  // A lazy view computes the ranges that it holds, at each level.
  [
    'ranges in a view',
    'let r = [1..12, 1..11]\nprint(reverse(r), map(x => x, r), [x for x in r])\n' +
      'print([[1..n] for n in 1..2], map(x => (x, 1..x), [2, 12]))',
  ],
  [
    'ranges in a view that a list holds',
    'let r = [1..12, 1..11]\nprint([reverse(r), map(x => 1..x, [3, 12])])\n' +
      'let n = 12\nlet s = [1..k for k in 11..n]\nprint(s, s[1], [s])',
  ],
  // The elements of a range are not a range.
  [
    'a list computed from a range',
    'print([takeWhile(1..11, x => true), take(1..11, 11), listFrom(1..11), (1..11) + 1])',
  ],
  [
    'arithmetic on a range from a list',
    'let r = [1..110, listFrom(1..110)]\nprint(r[1] + 1, r[1] * 2 + 1)\n' +
      'print(r[2] + 1, r[1] > 3)\nlet a = r[1] + 1\nprint(a)',
  ],
  [
    'a range with a step',
    show +
      'let z = Range(1, 21, 2)\nshow([z, z])\nshow(z)\n' +
      'print([Range(1, 5), Range(5, 1), Range(4), Range(5, 1, -2), Range(1, 3, 1)])',
  ],
  ['a selection', 'let r = [1..12, 1..11, 3..4]\nprint(r[1..2], [r[1..1]])'],
  // The argument can be a view, so its ranges show their elements.
  [
    'an argument that is not known',
    show +
      'let r = {f: xs => map(k => 1..k, xs), g: n => 1..n}\nshow(r.f([2, 13]))\n' +
      'show(r.g(13))\nshow(permutations([1..2, 1..3]))\nlet c = 1\n' +
      'show(if c > 0 { map(k => 1..k, [2, 3]) } else { [[1, 2]] })',
  ],
  [
    'a literal with a view that a variable holds',
    show + 'let r = [i for i in 1..11]\nshow([r, 1..11])',
  ],
  ['a loop', 'for r in [1..3, 2..12] { print(r, [r], (r, 1)) }'],
  ['destructuring', 'let (a, b) = (1..12, 5)\nprint(a, [a])'],
  ['branches', 'let c = 1\nprint(if c > 0 { [1..11] } else { [[1, 2]] })'],
  [
    'a function in a parameter',
    show +
      'function app(f, x) { f(x) }\nshow(app(x => map(y => y, x), 1..11))\n' +
      'show(app(x => map(y => y + 1, x), 1..12))',
  ],
])('the text of a range matches the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(source + '\n42');
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

// CE-4545: the function comes from a value, not from a name.
test('a function in a record gives a view that prints its prefix', () => {
  const ends = '[11,10,9,8,7,6,5,4,3,2,1]';
  expect(
    printed(`let g = {f: n => reverse(1..n)}
function show(xs) { print(xs) }
show(g.f(11))
42`)
  ).toEqual({ interpreted: [ends], compiled: [ends], value: 42 });
  expect(
    printed(show + 'function app(f, x) { f(x) }\nshow(app(reverse, 1..11))\n42')
  ).toEqual({ interpreted: [ends], compiled: [ends], value: 42 });
  expect(printed(show + 'let r = {f: n => [1..n]}\nshow(r.f(3))\n42')).toEqual({
    interpreted: ['[[1,2,3]]'],
    compiled: ['[[1,2,3]]'],
    value: 42,
  });
});

const app = show + 'function app(f, x) { f(x) }\n';
const record = show + 'let g = {f: n => reverse(1..n), k: 2}\n';
test.each([
  ['a printed call', record + 'print(g.f(11), [g.f(11)], g["f"](11))'],
  ['a variable that holds the result', record + 'let y = g.f(11)\nshow(y)'],
  [
    'a nested record',
    show + 'let g = {h: {f: n => reverse(1..n)}}\nshow(g.h.f(11))',
  ],
  [
    'a name for the record',
    record + 'let h = g\nlet f = h.f\nshow(h.f(11))\nshow(f(11))',
  ],
  [
    'a copy of the record',
    record + 'show({...g, k: 3}.f(11))\nshow({...g, f: n => [1, n]}.f(11))',
  ],
  ['a pipe', record + 'show(11 |> g.f)\nshow(11 |> g.f(_))'],
  ['a function applied to each element', record + 'show(map(g.f, [11, 12]))'],
  [
    'a function in a list',
    show +
      'let g = [n => [1, n], n => reverse(1..n)]\nshow(g[2](11))\nshow(g[1](11))',
  ],
  [
    'a record that a function receives',
    record +
      'function use(o, n) { o.f(n) }\nshow(use(g, 11))\nshow(use({f: n => [n, n]}, 11))',
  ],
  [
    'a record that a function gives',
    show +
      'function wrap(f) { {go: f} }\nshow(wrap(n => reverse(1..n)).go(11))\n' +
      'show(wrap(n => listFrom(1..n)).go(11))',
  ],
  [
    'an object with a field that changes',
    show +
      'type Op = object{f: any, k: integer}\nlet g = Op(f: n => reverse(1..n), k: 2)\n' +
      'g.k = 3\nshow(g.f(11))',
  ],
  [
    'an object whose function changes',
    show +
      'type Op = object{f: any}\nlet g = Op(f: n => reverse(1..n))\nlet h = g\n' +
      'h.f = n => listFrom(1..n)\nshow(g.f(11))',
  ],
  [
    'a record that changes',
    show +
      'let g = {f: n => reverse(1..n)}\ng = {f: n => listFrom(1..n)}\nshow(g.f(11))',
  ],
  // Each call has the function that it receives.
  [
    'functions of the library',
    app +
      'show(app(reverse, 1..11))\nshow(app(sort, 1..11))\nshow(app(rest, 1..12))\n' +
      'show(app(first, [1..11, 2..3]))\nshow(app(most, map(k => 1..k, 1..12)))',
  ],
  [
    'other functions in other calls',
    app + 'show(app(n => reverse(1..n), 11))\nshow(app(n => [1, n], 11))',
  ],
  [
    'a composition',
    show +
      'function compose(a, b) { x => b(a(x)) }\n' +
      'show(compose(n => 1..n, xs => reverse(xs))(11))\n' +
      'show(compose(n => 1..n, xs => sort(xs))(11))',
  ],
  [
    'a recursive call with another function',
    show +
      'function each(f, n) { if n == 0 { f(11) } else { each(k => f(k), n - 1) } }\n' +
      'show(each(n => reverse(1..n), 2))\n' +
      'function last(f, n) { if n == 0 { f(1..11) } else { last(sort, n - 1) } }\n' +
      'show(last(reverse, 2))',
  ],
  [
    'a recursive call that does not use the function',
    'function skip(f, n) { if n == 0 { reverse(1..11) } else { skip(k => f(k), n - 1) } }\n' +
      'print(skip(n => n, 2))',
  ],
  [
    'a default value',
    show +
      'function h(n, m = 3) { reverse(m..n) }\nshow(h(14))\nshow(h(14, 2))',
  ],
  // The recursive call gives another record, whose function gives a list.
  [
    'a walk along linked records',
    show +
      'function get(r, n) { if n == 0 { r.f(11) } else { get(r.next, n - 1) } }\n' +
      'show(get({f: n => reverse(1..n), next: {f: n => sort(1..n), next: 0}}, 1))\n' +
      'type Op = object{f: any, next: any}\n' +
      'function last(r, n) { if n == 0 { r.f(11) } else { last(r.next, n - 1) } }\n' +
      'show(last(Op(f: n => reverse(1..n), next: Op(f: n => sort(1..n), next: 0)), 1))',
  ],
  // The search for the function `f` meets `r.g`, then `r.f` again.
  [
    'a record that exchanges its functions',
    show +
      'function get(r, n) { if n == 0 { r.f(11) } else { get({f: r.g, g: r.f}, n - 1) } }\n' +
      'show(get({f: n => reverse(1..n), g: n => sort(1..n)}, 1))',
  ],
  // An assignment lists a view that reads a variable.
  [
    'the stored result of a function literal',
    'let m = 3\nfunction app(f, x) { f(x) }\n' +
      'let y = app(n => map(k => k + m, 1..n), 12)\nprint(y)\n' +
      'function go(t) { let z = app(n => map(k => k + t, 1..n), t)\nz }\nprint(go(12))',
  ],
  [
    'a parameter with a type of the program',
    'type B = object{a: integer}\nfunction show(b: B) { print(b) }\nshow(B(a: 1))',
  ],
])(
  'a view from a function that a value holds prints as in the interpreter: %s',
  (_name, source) => {
    const { interpreted, compiled } = printed(source + '\n42');
    expect(interpreted.length).toBeGreaterThan(0);
    expect(compiled).toEqual(interpreted);
  }
);

// CE-4677: the programs of the issue, as written.
test.each([
  [
    'a pipe with `_`',
    `function ls(xs) { map(k => k + 1, xs) }
show(reverse([1,2,3,4,5,6,7,8,9,10,11]) |> ls(_))`,
    '[12,11,10,9,8,7,6,5,4,3,2]',
  ],
  [
    'a recursive call',
    `function rep(xs, n) { if n == 0 { xs } else { rep(reverse(xs), n - 1) } }
show(rep([1,2,3,4,5,6,7,8,9,10,11], 1))`,
    '[11,10,9,8,7,6,5,4,3,2,1]',
  ],
  [
    'the stored result of a returned function',
    `function mk(m) { n => map(k => k + m, 1..n) }
let y = mk(3)(12)
show(y)`,
    '[4,5,6,7,8,9,10,11,12,13,14,15]',
  ],
  [
    'a function of the library',
    `function app(f, x) { f(x) }
show(app(abs, 1..110))`,
    prefix((i) => i),
  ],
])(
  'a function prints the prefix of a list from %s',
  (_name, source, text) => {
    expect(
      printed('function show(xs) { print(xs) }\n' + source + '\n42')
    ).toEqual({ interpreted: [text], compiled: [text], value: 42 });
  }
);

test.each([
  [
    'a piped list in the place of `_`',
    'function ls(a, xs) { map(k => k + a, xs) }\n' +
      'function two(a, b = 2) { print(a, b) }\n' +
      'show(v |> ls(2, _))\nlet y = v |> ls(2, _)\nshow(y)\n' +
      'v |> show(_)\nreverse(v) |> show(_)\nreverse(v) |> two(_, _)\n' +
      'v |> two(_, reverse(v))\nreverse(v) |> two(_)\n' +
      'show(v |> ls(1, _) |> reverse(_) |> ls(1, _))\n' +
      'let r = {g: ls}\nshow(reverse(v) |> r.g(1, _))',
  ],
  [
    'a pipe into the name of a function',
    'function id(xs) { xs }\nshow(reverse(v) |> id)\nshow(v |> id)\n' +
      'show(reverse(v) |> (x => x))',
  ],
  [
    'an effect in a piped list',
    'function id(xs) { xs }\n' +
      'show([floor(random()) for i in 1..12] |> id(_))',
  ],
  // The parameter of `below` has the type of one value.
  [
    'a comparison of the piped list',
    'function below(row) { print(row > 3) }\n1..110 |> below(_)\nlong |> below(_)',
  ],
  // The result of `abs(_)` keeps the name `_`, so an assignment lists it.
  [
    'the stored result of an operator',
    'let y = 1..110 |> abs(_)\nprint(y)\nprint(1..110 |> abs(_))\n' +
      'let z = 1..110 |> abs\nprint(z)\nprint(long |> abs(_))\n' +
      'function f(x) { let y = x |> abs(_)\nprint(y) }\nf(3)',
  ],
  // One program gives a list and a view in turn.
  [
    'recursive calls of different depths',
    'function rep(xs, n) { if n == 0 { xs } else { rep(reverse(xs), n - 1) } }\n' +
      'print(rep(v, 1))\n' +
      'for n in 0..3 { show(rep(v, n)) }\nshow(rep(1..11, 0))\n' +
      'let y = rep(v, 3)\nshow(y)\ny[1] = 5\nshow(y)',
  ],
  [
    'recursive calls that build a list',
    'function grow(xs, n) { if n == 0 { xs } else { grow(append(reverse(xs), n), n - 1) } }\n' +
      'show(grow(v, 3))\nshow(grow(v, 0))\nshow(grow([], 12))',
  ],
  [
    'two functions that call each other',
    'function even(xs, n) { if n == 0 { xs } else { odd(reverse(xs), n - 1) } }\n' +
      'function odd(xs, n) { if n == 0 { rest(xs) } else { even(listFrom(xs), n - 1) } }\n' +
      'show(even(v, 0))\nshow(even(v, 1))\nshow(even(v, 2))\nshow(odd(v, 0))',
  ],
  [
    'the branches of a condition',
    'let c = length(v) > 3\nlet y = if c { reverse(v) } else { v }\n' +
      'let z = if c { map(k => k * 2, v) } else { v }\n' +
      'print(y, z, append(y, 1), listFrom(y), [y, y], [y][1])\n' +
      'print(if c { v } else { reverse(v) }, v)\n' +
      'print({a: if c { reverse(v) } else { v }}.a)\n' +
      'print(if c { 1..12 } else { v }, if c { linspace(0, 11, 12) } else { v })',
  ],
  [
    'a variable that holds a list and a view in turn',
    'let xs = v\nprint(xs)\nxs = reverse(xs)\nprint(xs, v)\nxs[1] = 0\n' +
      'print(xs, v)\nxs = map(k => k + v[1], v)\nprint(xs)\nxs = 1..12\n' +
      'print(xs, [xs])',
  ],
  [
    'the parameters of the calls that returned the function',
    'function mk(m) { n => map(k => k + m, 1..n) }\nlet g = mk(3)\n' +
      'let y = g(12)\nprint(y)\nlet a = 4\nlet z = mk(a)(12)\nprint(z)\n' +
      'function mk2(a) { b => n => map(k => k + a + b, 1..n) }\n' +
      'let u = mk2(3)(4)(12)\nprint(u)\n' +
      'function mk3(m = 3) { n => tabulate(k => k + m, 12) }\n' +
      'let w = mk3()(12)\nprint(w)\nlet r = {f: mk(3)}\nlet t = r.f(12)\nprint(t)',
  ],
  [
    'a comprehension in the returned function',
    'function mk(m) { n => [k + m for k in 1..n] }\nlet y = mk(3)(12)\nshow(y)',
  ],
  // The runtime reads the operand of each call.
  // The value that replaces a parameter can read a variable.
  [
    'a returned function whose argument reads a variable',
    'let a = 3\nfunction wrap(f) { n => map(f, 1..n) }\n' +
      'let y = wrap(k => k + a)(12)\nshow(y)\n' +
      'function wrap2(m) { n => map(k => k + m[1], 1..n) }\n' +
      'let z = wrap2(map(k => k + a, 1..12))(12)\nshow(z)\n' +
      'let w = wrap(k => k + 1)(12)\nshow(w)',
  ],
  // A stage with `_` computes the piped view before the call.
  [
    'a function that gives a view of a piped view',
    'function f(n) { map(k => k + 2, 1..n) |> map(k => k + 1, _) }\n' +
      'let y = f(14)\nprint(y)\n' +
      'function g(n) { map(k => k + 2, 1..n) |> filter(_, k => k > 1) }\n' +
      'let z = g(14)\nprint(z)\n' +
      'function h(n) { map(k => k + 2, 1..n) |> dedup }\n' +
      'let w = h(14)\nshow(w)',
  ],
  // A row keeps the names of the inner function when it uses the parameter.
  [
    'a row of a map that gives a view of a view',
    'let y = map(n => map(k => k + 1, map(k => k + 2, 1..11)), 1..12)\n' +
      'let a = first(y)\nprint(a)\nlet b = y[2]\nprint(b)\n' +
      'let z = map(n => map(k => k + 1, map(k => k + 2, 1..n)), 11..14)\n' +
      'let c = z[2]\nshow(c)',
  ],
  // The value of a function keeps the names of the inner function.
  [
    'a function that gives a view of a view',
    'function f(n) { map(k => k + 1, map(k => k + 2, 1..n)) }\nlet y = f(14)\n' +
      'print(y)\nprint(f(14))\n' +
      'function g(n) { dedup(reverse(map(k => k + 2, 1..n))) }\nlet z = g(14)\n' +
      'print(z)\nfunction h(n) { map(k => k + 1, sort(map(k => k + 2, 1..n))) }\n' +
      'let w = h(14)\nprint(w)\n' +
      'function mk(m) { n => differences(map(k => k + m, 1..n)) }\n' +
      'let u = mk(3)(14)\nshow(u)',
  ],
  [
    'a function of the program with the name of an operator',
    'function Range(lo, hi) { hi - lo }\nprint(Range(2, 5))\nshow(1..11)',
  ],
  [
    'a function of the library with a list and a view',
    'function app(f, x) { f(x) }\nshow(app(abs, long))\n' +
      'show(app(abs, reverse(long)))\nshow(app(abs, 1..110))\n' +
      'show(app(abs, 1..12))\nshow(app(abs, -3))\n' +
      'let y = app(abs, 1..110)\nshow(y)',
  ],
  [
    'a function of the library that gives a view',
    'function app(f, x) { f(x) }\nshow(app(reverse, v))\n' +
      'show(if length(v) > 3 { app(reverse, v) } else { v })',
  ],
  [
    'a function of the library in a pipe or a variable',
    'function app(f, x) { x |> f(_) }\nshow(app(abs, 1..110))\n' +
      'function app2(f, x) { let z = f(x)\nz }\nshow(app2(abs, 1..110))',
  ],
])('a list from a call prints as in the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(
    'function show(xs) { print(xs) }\n' +
      'let v = [1,2,3,4,5,6,7,8,9,10,11]\nlet long = listFrom(1..110)\n' +
      source +
      '\n42'
  );
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

test.each([
  // The interpreter replaces a parameter of `mk` with its value, but not `n` or
  // a variable.
  'function mk(m) { n => map(k => k + n, 1..n) }\nlet y = mk(3)(12)\nprint(y)',
  'function mk(m) { let h = n => map(k => k + m, 1..n)\nh }\nlet y = mk(3)(12)\nprint(y)',
  'function mk(m) { let r = {f: n => map(k => k + m, 1..n)}\nr }\nlet y = mk(3).f(12)\nprint(y)',
  // The value is an element or the second operand.
  'print(first([], reverse(1..11)))',
  'function app(f, x, y) { f(x, y) }\nprint(app(last, [], reverse(1..11)))',
  // The object can have another function when the program calls it.
  'type Op = object{f: any}\nlet g = Op(f: n => reverse(1..n))\ng.f = n => [n]\nprint(g.f(11))',
  // The canonical form of the sum is the range.
  'print((1..11) + 0)',
  // CE-4295: arithmetic that disappears can leave the original view.
  long + 'let a = insert(xs, 1, 5) + 0\nprint(a)',
  long + 'let a = deleteAt(xs, 1) * 1\nprint(a)',
  long + 'let a = xs * 2 > xs\nprint(a)',
  // One call gives a view that keeps the name of a variable, another does not.
  'let v = [1,2,3,4,5,6,7,8,9,10,11]\nfunction r(xs) { reverse(xs) }\nlet y = v\n' +
    'y = r(v)\nprint(y)\ny = r(map(k => k + v[1], v))\nprint(y)',
  // The stage has `_` in a second formula.
  'function pr(a, b) { print(a); print(b) }\n1..11 |> pr(reverse(_), _)',
  'function pr(a, b) { print(a + 1) }\n1..11 |> pr(reverse(_), _)',
  // A view inserted as a single element has its own display rules.
  long + 'let a = insert(xs, 2, reverse(xs))\nprint(a)',
  long + 'let a = replaceAt(xs, 2, insert(xs, 1, 5))\nprint(a)',
  // The element can be a range, and then the result is a view.
  'let r = [1..12, 1..3]\nfunction g(i) { append(r[i], 4) }\nprint(g(1))',
  // The calls of a function value are not known.
  'let r = { go: xs => print(xs) }\nr.go(1..11)',
  // Only the value tells whether the pipe gives a list.
  'function f(x) { 7 }\nfunction g(v) { print(v |> f |> f) }\ng(1..11)',
  'function f(x) { 7 }\nfunction g(v) { print(v |> f) }\ng(1..11)',
  'function f(x) { 7 }\nfunction g(v) { let w = v |> f\nprint(w) }\ng(1..11)',
  'function f(x) { 7 }\nfunction g(v) { v |> f }\nprint(g(1..11))',
  'function f(x) { 7 }\nfunction g(v) { if true { v |> f } else { 1 } }\nprint(g(1..11))',
  // An effect in the elements of the function result lists the view.
  'function roll(n) { [floor(random()) for i in 1..n] }\nprint(reverse(roll(12)))',
])('a list needs no static display prediction: %s', (source) => {
  const { interpreted, compiled } = printed(source + '\n42');
  expect(compiled).toEqual(interpreted);
});

// CE-4299
test('a quantity and a typed array print as in the interpreter', () => {
  const text = ['3 m', 'arrayFrom([1, 2, 3], "number")'];
  expect(
    printed('print(quantity(3, "m"))\nprint(arrayFrom([1,2,3]))\n42')
  ).toEqual({ interpreted: text, compiled: text, value: 42 });
});

test.each([
  // The unit is canonical, and its order is not the order of the source.
  ['units', 'print(quantity(3, "J/(kg*K)"), quantity(2, "1/s"), 5 km/h)'],
  [
    'computed units',
    'print(quantity(3, "m") * quantity(2, "s"), quantity(3, "m")^2, unitConvert(3 km, "m"))',
  ],
  [
    'roots of a unit',
    'print(sqrt(quantity(9, "m/s")), quantity(4, "m")^(3/2), quantity(8, "m")^(1/3))',
  ],
  [
    'a number divided by a quantity',
    'print(4 / quantity(2, "s"), 6 / quantity(2, "m/s"))',
  ],
  // CE-4257
  [
    'a reciprocal of a product of units',
    'print(0.5 / (quantity(2, "m") * quantity(1, "s")), quantity(-2, "1/(m*s^2)"))',
  ],
  [
    'a fractional power of a unit',
    'print(quantity(-2.5, "m^(3/2)"), 2 / sqrt(quantity(1, "Hz")), quantity(1 + i, "m^(1/2)"))',
  ],
  ['a complex magnitude', 'print(quantity(1 + i, "m"))'],
  [
    'quantities in a collection',
    'print([quantity(3, "m")], (quantity(3, "m"), 1), {a: quantity(3, "m")})',
  ],
  ['a view of quantities', 'print([quantity(k, "m") for k in 1..12])'],
  [
    'an interpolation',
    'let s = "{quantity(3, "m")} {arrayFrom([1])}"\nprint(s)',
  ],
  ['the keys of `counts`', 'print(counts([quantity(3, "m")]))'],
  // CE-4513: a key is the text of the MathJSON value, not the text that
  // `print` writes.
  ['a group named by a condition', 'print(groupBy([1, 5], x => x > 3))'],
  [
    'a read of a group named by a condition',
    'let g = groupBy([1, 5], x => x > 3)\nprint(g["True"], g["False"], keys(g))',
  ],
  [
    'the count of a condition, an absent value and a list',
    'print(counts([1 > 0, 1 > 2, 1 > 0]), counts([missing, 1]), counts([[1 > 0, "a"]]))',
  ],
  [
    'groups named by numbers',
    'print(groupBy([1, -2, 0.5], x => x), groupBy([1, 2], x => (-oo)))',
  ],
  [
    'groups named by strings and characters',
    'print(groupBy(["ab", "ac"], x => x), groupBy(["ab", "ac"], x => x[1]))',
  ],
  [
    'groups named by a tuple, a list or a set',
    'print(groupBy([1, 2], x => (x > 1, "a", x)), groupBy([1, 2], x => [[x], ["a"]]), groupBy([1, 2], x => Set(x, 2)))',
  ],
  [
    'groups named by sorted characters',
    'print(groupBy(["listen", "silent", "abc"], w => sort(characters(w))))',
  ],
  [
    'groups named by an absent value',
    'print(groupBy([1, 5], x => if x > 3 {"a"}), groupBy([1, 2], x => nothing), groupBy([1, 2], x => (missing, nothing, x)))',
  ],
  [
    'groups named by a record, a quantity or a complex number',
    'print(groupBy([1, 2], x => ({a: x > 1})), groupBy([1, 2], x => quantity(x, "m")), groupBy([1, 2], x => x + 2i))',
  ],
  [
    'groups named by a range',
    'print(groupBy([1, 2], x => 1..12), groupBy([1, 2], x => (1..x, 1)))',
  ],
  [
    'groups named by an array',
    'print(groupBy([1, 2], x => arrayFrom([x > 1], "boolean")))',
  ],
  [
    'groups named by a constructor',
    'type C = red | green\ntype T = lit(b: boolean) | nil\n' +
      'print(groupBy([1, 2], x => if x > 1 {green} else {red}), groupBy([1, 2], x => [green]), ' +
      'groupBy([1, 2], x => lit(x > 1)), counts([red]))',
  ],
  [
    'groups named by a list of a constructor with no quotes',
    'type C = a | alpha\nprint(groupBy([1, 2], x => [a]), groupBy([1, 2], x => (alpha, a)), groupBy([1, 2], x => ({k: a})))',
  ],
  [
    'groups named as a member of a JavaScript object',
    'print(groupBy(["constructor", "__proto__"], x => x))',
  ],
  ['infinity', 'print(-infinity, "{infinity}")'],
  // The interpreter reads the type of the cells from the static type.
  [
    'the types of cells',
    'print(arrayFrom(["a"]), arrayFrom([]), arrayFrom([(1, 2)]), arrayFrom([1, "a"]), arrayFrom([1], "real|string"))',
  ],
  ['a string type', 'print(arrayFrom(["a"], "\\"a\\"|\\"b\\""))'],
  [
    'a type of the program',
    'type P = tuple<x: real, y: real>\nprint(arrayFrom([P(1, 2)]))',
  ],
  ['a long array', 'print(arrayFrom(1..16), arrayFrom(1..17))'],
  ['a stored cell', 'let a = arrayFrom([1, 2])\na[1] = 7\nprint([a], (a, 1))'],
  [
    'an array that holds itself',
    'let a = arrayFrom([1, 2], "any")\na[1] = a\nprint(a)\na[1] = [a]\nprint(a)',
  ],
  [
    'an array made from a parameter',
    'function f(xs) { print(arrayFrom(xs)) }\nf([1, 2])',
  ],
  [
    'a copy of an array with no cell type',
    'function f(xs: array) { print(arrayFrom(xs)) }\nf(arrayFrom([1, 2], "integer"))',
  ],
  [
    'an array made in a pipe',
    'print([1, 2] |> arrayFrom(_), [1, 2] |> arrayFrom(_, "real"))',
  ],
  [
    'swapped arrays',
    'let a = arrayFrom([1])\nlet b = arrayFrom([2], "number")\nswap(a, b)\nprint(a, b)',
  ],
  [
    'an object and a record',
    'type R = record{n: integer, m: string}\ntype S = object{r: R, n: integer}\n' +
      'let s = S(r: R(1, "b"), n: 2)\nprint(s, [s])',
  ],
  [
    'a record that holds a computed list',
    'type R = record{v: list<number>}\nprint(R([k^2 for k in 1..3]))',
  ],
  [
    'an empty dictionary',
    'type S = object{data: any}\nprint({}, {a: {}}, S(data: {}))',
  ],
  [
    'an object that holds itself',
    'type S = object{n: any}\nlet s = S(n: 1)\ns.n = s\nprint("{s}")',
  ],
])('the text of a value matches the interpreter: %s', (_name, source) => {
  const { interpreted, compiled } = printed(source + '\n42');
  expect(interpreted.length).toBeGreaterThan(0);
  expect(compiled).toEqual(interpreted);
});

// CE-4483. The program holds the exact 5513/10 as a decimal number.
test('a sum of quantities has the unit and the value of the interpreter', () => {
  const source =
    'print(quantityMagnitude(quantity(3, "m") + quantity(2, "km")))\n' +
    'print(quantity(20, "degC") - quantity(15, "degC"))\n' +
    'print(quantity(3, "degC") + quantity(2, "degC"))\n42';
  expect(printed(source)).toEqual({
    interpreted: ['2.003', '5 deltaK', 'quantity(5513/10, K)'],
    compiled: ['2.003', '5 deltaK', '551.3 K'],
    value: 42,
  });
});

// CE-4483. An exact magnitude is a fraction in the interpreter and a decimal
// number in the program, so these cases have magnitudes that print the same.
test.each([
  ['a sum of a list', 'sum([quantity(3, "m"), quantity(2, "km")])', '2.003 km'],
  ['three units', '3 cm + 2 m - 1 km', '-0.99797 km'],
  ['compound units', '3 km/h + 1 m/s', '1.8333333333333335 m/s'],
  ['kelvins', '300 K - 280 K', '20 deltaK'],
  ['kelvins with no subtraction', '300 K + 1 mK', '300.001 K'],
  ['a negative number of kelvins', 'sum([300 K, -280 K])', '20 deltaK'],
  ['two scales', '68 degF - 10 degC', '18 deltaF'],
  ['a reading and a difference', '5 deltaK + 20 degC', '25 degC'],
  ['a computed temperature', '8 J / (4 J/K) - 1 K', '1 deltaK'],
  ['a negated reading', '-(5 degC) + 20 degC', '15 deltaK'],
  // The terms of nested sums are added at once.
  ['a nested sum', '20 degC - (5 degC + 3 deltaK)', '12 deltaK'],
  ['a difference first', '5 deltaK - 20 degC + 30 degC', '15 deltaK'],
  ['a negated sum', '-(5 degC - 3 degC)', '-2 deltaK'],
  // An added negation is evaluated before the sum.
  ['a negated sum in a sum', '-(5 degC - 3 degC) + 20 degC', '18 degC'],
  ['a product of a sum', '20 degC + 2 * (10 degC - 5 degC)', '30 degC'],
  ['a quotient of a sum', '(20 degC - 5 degC) / 3 + 10 degC', '15 degC'],
  ['a degree in a compound unit', '3 degC/m * 2 m', '6 deltaK'],
  ['an order', '5 degC > 100 K', 'true'],
  // A dimensionless quantity scales a temperature as a number does.
  ['a percentage of a temperature', '300 K * 50 percent', '150 K'],
  ['a quotient by a percentage', '300 K / (50 percent)', '600 K'],
  [
    'a difference of percentages',
    '300 K * 20 percent - 300 K * 10 percent',
    '30 deltaK',
  ],
  ['a percentage of a length', '10 m * 50 percent', '500 m⋅percent'],
  ['a product of a list', 'product([2 K, 3 K])', '6 K^2'],
  [
    'a product of a list, from left to right',
    'product([300 K, 50 percent, 2 m])',
    '300 K⋅m',
  ],
  // The factors of nested products are multiplied at once.
  [
    'percentages of a power',
    'quantityMagnitude(50 percent * 80 percent * 100 W)',
    '400000',
  ],
  [
    'a grouped product',
    '100 W * (50 percent * 80 percent)',
    '400000 W⋅percent^2',
  ],
  [
    'a percentage of a temperature and a length',
    '300 K * 50 percent * 2 m',
    '30000 K⋅m⋅percent',
  ],
  ['a dimensionless product', '50 percent * 50 percent', '0.25'],
  ['a dimensionless product of a list', 'product([2 rad, 3 rad])', '6'],
  ['a dimensionless quotient', '1 J / (1 N*m)', '1'],
  ['a level', '3 dB * 2 dB', '6 dB^2'],
  // The exact offset is a sum of 251 fractions
  [
    'a long sum of decimal readings',
    Array.from({ length: 250 }, (_, i) => `${(i + 1) * 1.5} degC`).join(' + ') +
      ' - 1.5 degC',
    '115075.35 K',
  ],
])('a sum of quantities: %s (CE-4483)', (_name, expression, text) => {
  expect(printed(`print(${expression})\n42`)).toEqual({
    interpreted: [text],
    compiled: [text],
    value: 42,
  });
});

test.each([
  ['20 degC + 5 degC - 3 degC', '295.15 K'],
  ['20 degC - 5 degC - 3 degC', '-261.15 K'],
  ['20 degC - (5 degC - 3 degC)', '291.15 K'],
  ['20 degC - (5 degC + 3 degC)', '-261.15 K'],
  ['20 degC + -(5 degC + 3 degC)', '-261.15 deltaK'],
  ['20 degC - 5 K', '288.15 deltaK'],
  ['20 degC + 21 degC + 22 degC', '882.45 K'],
  ['sum([20 degC, 10 degC, 5 deltaK])', '581.3 K'],
  ['2 * 100 degC', '746.3 K'],
  ['100 degC / 2', '186.575 K'],
  ['2 J/K * 100 degC', '746.3 J'],
  ['abs(-5 degC)', '268.15 K'],
  ['product([20 degC])', '293.15 K'],
])('a temperature as a decimal number: %s (CE-4483)', (expression, text) => {
  const { interpreted, compiled } = printed(`print(N(${expression}))\n42`);
  expect(interpreted).toEqual([text]);
  expect(compiled).toEqual([text]);
});

// A sum converts a reading to kelvin with the rounding of a conversion.
test.each([
  '1.5 K + q == 1.5 K + (q |> K)',
  '1.5 K - q == 1.5 K - (q |> K)',
  'q + p == (q |> K) + (p |> K)',
  '2 * q == 2 * (q |> K)',
])('a temperature and its value in kelvin: %s (CE-4887)', (comparison) => {
  const source =
    'let p = 20.3 degC\nfor x in [0.62, 4.34, 8.86, 35.25, 59.71] {\n' +
    '  for q in [quantity(x, "degC"), quantity(x, "degF")] {\n' +
    `    print(${comparison})\n  }\n}\n42`;
  const { interpreted, compiled } = printed(source);
  expect(interpreted).toEqual(Array(10).fill('true'));
  expect(compiled).toEqual(interpreted);
});

test('a long sum of readings is the sum of their values in kelvin (CE-4887)', () => {
  const source =
    'print(sum([quantity(k * 1.5, "degC") for k in 1..250]))\n' +
    'print(sum([quantity(k * 1.5, "degC") |> K for k in 1..250]))\n42';
  const { interpreted, compiled } = printed(source);
  expect(interpreted[0]).toBe(interpreted[1]);
  expect(parseFloat(interpreted[0])).toBeCloseTo(115350, 8);
  expect(compiled).toEqual(interpreted);
});

test('a sum of quantities in variables and cells (CE-4483)', () => {
  const source =
    'let s = 3 m\ns += 2 km\nprint(s)\n' +
    'let t = 20 degC\nt += 5 deltaK\nprint(t)\nt -= 10 degC\nprint(t)\n' +
    'let xs = [1 m, 2 m]\nxs[1] += 2 km\nprint(xs)\n' +
    'function f(a, b, c) { a - b + c }\n' +
    'print(f(20 degC, 5 degC, 3 deltaK), f(1, 2, 3))\n42';
  const text = [
    '2.003 km',
    '25 degC',
    '15 deltaK',
    '[2.001 km,2 m]',
    '18 deltaK 2',
  ];
  expect(printed(source)).toEqual({
    interpreted: text,
    compiled: text,
    value: 42,
  });
});

test('a nested sum of temperatures with a computed unit (CE-4483)', () => {
  const source =
    'let u = stringJoin(["deg", "C"])\n' +
    'let t = quantity(10, Evaluate(u))\nprint(N(t + t - t))\n42';
  const { interpreted, compiled } = printed(source);
  expect(interpreted).toEqual(['283.15 K']);
  expect(compiled).toEqual(['283.15 K']);
});

// The code that adds all the terms at once is only for a program that can hold
// a temperature.
test.each([
  ['function f(a, b, c) { a - b + c }\nprint("K", f(3 m, 2 m, 1 m))', false],
  ['let K = 1\nfunction f(a, b, c) { a - b + c }\nprint(f(K, 2, 3))', false],
  ['function f(a, b, c) { a - b + c }\nprint(f(3 K, 2 K, 1 K))', true],
  ['function f(a, b) { a - b + gasConstant }\nprint(f(1, 2))', true],
])('the terms of a nested sum: %s (CE-4483)', (source, together) => {
  const compilation = compileEpsil(source, { structured: true });
  if (compilation.kind !== 'compiled') throw Error(compilation.message);
  expect(compilation.program.code.includes('R.temperatures')).toBe(together);
});

test.each([
  // The interpreter has an error for the first one.
  'print(5 deltaK - 20 degC)',
  'print(quantity(1 + i, "m") + quantity(1, "m"))',
])('a sum of quantities that has no value throws: %s', (source) => {
  const compilation = compileEpsil(source, { structured: true });
  if (compilation.kind !== 'compiled') throw Error(compilation.message);
  const entry = compilation.program.link({ log: () => {} });
  expect(() => entry.run()).toThrow(TypeError);
});

test('a condition names the groups `True` and `False` (CE-4513)', () => {
  const text = ['{"False" -> [1], "True" -> [5]}'];
  expect(printed('print(groupBy([1, 5], x => x > 3))\n42')).toEqual({
    interpreted: text,
    compiled: text,
    value: 42,
  });
});

test('groupBy() reads the characters of a string, not its code points', () => {
  const { interpreted, compiled } = printed(
    'print(groupBy("ae\\u{301}", x => x))\n42'
  );
  expect(compiled).toEqual(['{"a" -> ["a"], "\u00e9" -> ["\u00e9"]}']);
  expect(compiled).toEqual(interpreted);
});

test.each([
  'groupBy(["1", "b"], x => numberFrom(x))',
  'counts(map(x => numberFrom(x), ["1", "b"]))',
])('an error is not the name of a group: %s', (call) => {
  const source = 'let g = ' + call + '\nprint(g)\n42';
  const compilation = compileEpsil(source, { structured: true });
  if (compilation.kind !== 'compiled') throw Error(compilation.message);
  const entry = compilation.program.link({ log: () => {} });
  expect(() => entry.run()).toThrow(/not a numeral/);
});

test.each([
  // The programs of CE-4843, as written there.
  [
    'print([numberFrom("bad"), 2])',
    String.raw`[Error(ErrorCode("invalid-number", "bad"), "\"bad\""),2]`,
  ],
  ['print((RuntimeError("k"), 2))', '(Error("k"), 2)'],
  ['print("{(RuntimeError("k"), 2)}")', '(Error("k"), 2)'],
])('an error in a collection prints its operands: %s', (source, line) => {
  expect(printed(source + '\n42')).toEqual({
    interpreted: [line],
    compiled: [line],
    value: 42,
  });
});

test.each([
  'print({a: numberFrom("bad"), b: (1, RuntimeError("k"))})',
  'print(map(s => numberFrom(s), ["1", "a\\"b", "a\\\\b", ""]))',
  'print([numberFrom("12", 99), numberFrom("12", "x"), numberFrom("12", "")])',
  'print([numberFrom("12", " 1 "), numberFrom("12", "-3"), numberFrom("1", -3)])',
  'print([numberFrom("-12Zq", 10), numberFrom(" 9 ", 8), numberFrom("zz", "10")])',
  'print([numberFrom("1-2", 10), numberFrom(" ", 8), numberFrom("+", 8)])',
  'print([numberFrom("0x1f", 16), numberFrom("-0B1", 8), numberFrom("0b1", 12)])',
  'print([numberFrom("ab"[1]), numberFrom("ab"[1], "8")])',
  'print([RuntimeError(ErrorCode("bad-arg", 3, "x", [1, 2]))])',
  'print(ErrorCode("bad-arg", 3), [ErrorCode("bad-arg")])',
  'print(ErrorCode("bad-arg") is record)',
  'print([numberFrom("a\\0\\u{7}b\\{"), "\\0\\u{7}\\t\\{"], {a: "\\0"})',
  'print("x{[numberFrom("bad"), 2]}y")',
  'print("{[[1, 2], 3]}{[RuntimeError("k"), 2]}")',
  'print(groupBy(["1", "b"], x => [numberFrom(x)]))',
])('an error prints as in the interpreter: %s', (source) => {
  const { interpreted, compiled } = printed(source + '\n42');
  expect(interpreted).toHaveLength(1);
  expect(compiled).toEqual(interpreted);
});

test('an error code in the result holds a string for each character', () => {
  const source = 'let c = "ab"[1]\n[c is character, ErrorCode("bad", c, [c])]';
  const compilation = compileEpsil(source, { structured: true });
  if (compilation.kind !== 'compiled') throw Error(compilation.message);
  expect(compilation.program.link({}).run()).toEqual([
    true,
    { code: 'bad', args: ['a', ['a']] },
  ]);
});

test('the error in an element is the value of counts()', () => {
  const source = 'print(counts([[1], [numberFrom("b")]]))\n42';
  const compilation = compileEpsil(source, { structured: true });
  if (compilation.kind !== 'compiled') throw Error(compilation.message);
  const entry = compilation.program.link({ log: () => {} });
  expect(() => entry.run()).toThrow(/not a numeral/);
});

test.each([
  'print([1, 2] |> arrayFrom)',
  'print(arrayFrom([1, 2]) |> x => x)',
  'let make = arrayFrom\nprint(make([1, 2]))',
])('an array with an undetermined cell type declines: %s', (source) => {
  expect(
    compileEpsil('print(1)\n' + source, { structured: true })
  ).toMatchObject({
    kind: 'declined',
    message: expect.stringContaining('Cannot tell the type of the cells'),
  });
});

test('an undetermined cell type compiles when no text shows it', () => {
  const result = compileEpsil('let a = [1, 2] |> arrayFrom\na[2]', {
    structured: true,
  });
  if (result.kind !== 'compiled') throw Error(result.message);
  expect(result.program.link({}).run()).toBe(2);
});

test('parallel passes may execute in clause order, with fresh reductions', () => {
  const result = compileEpsil(
    'let bins = zeros(2)\nparallel for x in [1,2,2] { bins[x] += 1 }\n' +
      '[bins[i] + j parallel for i in 1..2, j in 1..2]',
    { structured: true }
  );
  if (result.kind !== 'compiled') throw Error(result.message);
  const entry = result.program.link({});
  expect(entry.run()).toEqual([2, 3, 3, 4]);
  expect(entry.run()).toEqual([2, 3, 3, 4]);
});

test('unsupported signatures decline before a preceding effect', () => {
  const result = compileEpsil('print(1)\ngamutMap(rgb(1,0,0), "display-p3")', {
    structured: true,
  });
  expect(result.kind).toBe('declined');
});

test.each([
  'WithRandomSeed(7, [random() parallel for k in 1..3])',
  'function draws() { [random() parallel for k in 1..3] }\nWithRandomSeed(7, draws())',
])(
  'parallel frames cannot consume the sequential seed stream (%s)',
  (source) => {
    const result = compileEpsil('print(1)\n' + source, { structured: true });
    expect(result).toMatchObject({
      kind: 'declined',
      message: 'Parallel random frames are unavailable.',
    });
  }
);
