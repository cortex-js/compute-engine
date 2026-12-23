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

// The interpreter keeps the result of a generator as a lazy view, and the
// text of a view with more than ten elements shows its two ends (CE-4064).
test('a long comprehension prints its two ends', () => {
  const text = ['[1,2,3,4,5,...,7,8,9,10,11]'];
  expect(printed('print([i for i in 1..11])\n42')).toEqual({
    interpreted: text,
    compiled: text,
    value: 42,
  });
});

const literal = '[1,2,3,4,5,6,7,8,9,10,11]';
test.each([
  // A list, or a view of at most ten elements, prints in full.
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

test.each([
  // One variable holds a list and a view at different times.
  `let xs = ${literal}\nprint(xs)\nxs = reverse(xs)`,
  // The interpreter writes a range inside a literal as `1..11`.
  'print((1..11, 2))',
  'print(listFrom([1..11]))',
  // The canonical form of the sum is the range.
  'print((1..11) + 0)',
  // The calls of a function value, or of a pipe stage, are not known.
  'let f = xs => print(xs)\nf(1..11)',
  'function show(xs) { print(xs) }\n1..11 |> show(_)',
  // Only the value tells whether the pipe gives a list.
  'function f(x) { 7 }\nfunction g(v) { print(v |> f |> f) }\ng(1..11)',
  'function f(x) { 7 }\nfunction g(v) { print(v |> f) }\ng(1..11)',
  'function f(x) { 7 }\nfunction g(v) { let w = v |> f\nprint(w) }\ng(1..11)',
  'function f(x) { 7 }\nfunction g(v) { v |> f }\nprint(g(1..11))',
  'function f(x) { 7 }\nfunction g(v) { if true { v |> f } else { 1 } }\nprint(g(1..11))',
  // An effect in the elements of the function result lists the view.
  'function roll(n) { [floor(random()) for i in 1..n] }\nprint(reverse(roll(12)))',
  // A recursive call with another argument has another result.
  `function f(xs, n) { if n == 0 { xs } else { f(reverse(xs), n - 1) } }\nprint(f(${literal}, 1))`,
])('an undetermined list declines before an effect: %s', (source) => {
  expect(
    compileEpsil('print(1)\n' + source, { structured: true })
  ).toMatchObject({
    kind: 'declined',
    message: expect.stringContaining('Cannot tell whether `print` shows'),
  });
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
