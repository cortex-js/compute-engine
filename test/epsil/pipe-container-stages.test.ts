import { compile } from '../../src/compile';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { epsilHover } from '../../src/epsil/hover';
import { epsilCompletions } from '../../src/epsil/completion';

const prices = 'let prices = {pear: 2, apple: 3}\n';
const people = `let people = [
  {firstName: "Grace", lastName: "Hopper", age: 85},
  {firstName: "Alan", lastName: "Turing", age: 41},
  {firstName: "Ada", lastName: "Lovelace", age: 36},
  {firstName: "Dana", lastName: "Hopper", age: 50}
]
`;
const effects = `let n = 0
function f(x) scope { n = n * 10 + x; x }
function g(k) scope { f(k); x => f(k + 1) }
`;

describe('Projections and typed stages', () => {
  test.each([
    [people + 'people["lastName"]', '["Hopper","Turing","Lovelace","Hopper"]'],
    [people + 'people[1][["age","lastName"]]', '{"age" -> 85, "lastName" -> "Hopper"}'],
    [people + 'people[["lastName","age"]][2]', '{"lastName" -> "Turing", "age" -> 41}'],
    [people + 'people["age"] |> sum', '212'],
    ['{x: {x: 1}, y: {x: 2}}["x"]', '{"x" -> 1}'],
    ['[{a: 1}, {b: 2}]["a"]', '[1,NaN]'],
    ['[{a: "v"}, {b: "z"}]["a"]', '["v","Missing"]'],
    ['{a: 1, b: 2}[["b","z"]]', '{"b" -> 2, "z" -> NaN}'],
    ['[3,4][[]]', '[]'],
    ['let names: list<string> = []\n{a: 1}[names]', '{->}'],
    ['let names: list<string> = []\n[{a: 1}][names]', '[{->}]'],
    ['let names = map(x => x, ["a","b"])\n[{a: 1, b: 2}][names]', '[{"a" -> 1, "b" -> 2}]'],
    ['{a: 1, b: 2}[map(x => x, ["b","a"])]', '{"b" -> 2, "a" -> 1}'],
    ['2 feet |> inches', '24 in'],
    ['function freq(fs) { fs / 20 }\nfreq(8000 Hz) |> kHz', '0.4 kHz'],
    ['function freq(fs) { fs / 20 }\nlet pitch = freq(8000 Hz)\npitch |> kHz', '0.4 kHz'],
    ['let g = x => x + 1\n5 |> g', '6'],
    ['function convert(n) { n |> inches }\nconvert(2 feet)', '24 in'],
    ['2 feet |> inches |> feet', '2 ft'],
    ['2 m/s |> km/h', '7.2 km/h'],
    ['let inches = x => x + 1\n2 |> inches', '3'],
    ['3 |> set(2,3,5)', '"True"'],
    ['3 |> set()', '"False"'],
    ['[3,4,3] |> set(3,5)', '[3,3]'],
    ['[3,4,3] |> set()', '[]'],
    ['"banana" |> set("a")', '"aaa"'],
    ['let valid = interval(0,100)\n[12,250,18,-4,15] |> valid', '[12,18,15]'],
    ['function choose(s) { 3 |> s }\nchoose(set(3))', '"True"'],
    [prices + '"pear" |> prices', '2'],
    [prices + '["pear","kiwi"] |> prices', '[2,NaN]'],
    [prices + '["apple","pear","apple"] |> prices', '[3,2,3]'],
    ['"x" |> {}', '"Missing"'],
    ['"x" |> {a: min, x: 2}', '2'],
    ['1..10 |> (min,max,sum)', '(1, 10, 55)'],
    ['1..10 |> {low: min, high: max, total: sum}', '{"low" -> 1, "high" -> 10, "total" -> 55}'],
    ['let stats = (sum, length)\n1..3 |> stats', '(6, 3)'],
    ['let stats = {total: sum, low: min}\n1..3 |> stats', '{"total" -> 6, "low" -> 1}'],
    ['1..3 |> (isPrime,length)', '(["False","True","True"], 3)'],
    ['1..oo |> (first, xs => xs[2])', '(1, 2)'],
    [effects + 'let t = f(1) |> (g(2), g(4))\n(t,n)', '((3, 5), 12345)'],
    [effects + 'let t = f(1) |> {a: g(2), b: g(4)}\n(t,n)', '({"a" -> 3, "b" -> 5}, 12345)'],
    [effects + 'let t = map(f, 1..3) |> (min,max)\n(t,n)', '((1, 3), 123)'],
    [effects + 'let t = filter(1..3, x => f(x) > 0) |> (min,max)\n(t,n)', '((1, 3), 123)'],
  ])('%s', async (source, expected) => {
    const [ast, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    for (const program of new Set([source, serializeEpsil(ast)])) {
      for (const run of [executeEpsil, executeEpsilAsync]) {
        const result = await run(new ComputeEngine(), program);
        expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
        expect(result.value.toString()).toBe(expected);
      }
    }
  });

  test.each([
    ['2 |> inches', '2 inches'],
    ['5 |> g', '5 g'],
    ['1..3 |> (min, 2)', 'Branch 2'],
    ['1..3 |> {bad: (x,y) => x + y, other: sum}', 'Branch "bad"'],
    ['1..3 |> (min, (x,y) => x + y)', 'Branch 2'],
    ['1..3 |> (take(_,3), sum)', 'xs => take(xs, 3)'],
    ['1..3 |> (take(3), sum)', 'Branch 1'],
    ['{a: 1}[["a", "a"]]', 'occurs twice'],
    ['[1,2][["a", 1]]', 'field names'],
  ])('reject %s', (program, message) => {
    const r = executeEpsil(new ComputeEngine(), program);
    expect(r.diagnostics.flatMap((d) => d.message).join(' ')).toContain(message);
  });

  test('an unresolved branch keeps the pipe', () => {
    const r = executeEpsil(new ComputeEngine(), '1..2 |> (min, undecided)');
    expect(r.value.operator).toBe('Pipe');
  });

  test('component types and effects include the invoked branches', () => {
    const ce = new ComputeEngine();
    const t = ce.box(['Pipe', ['Range',1,3], ['Tuple', 'Min','Max','Sum']]);
    expect(t.type.toString()).toBe('tuple<integer, integer, integer>');
    const e = ce.box(['Pipe',1,['Tuple',['Function',['Random'],'x'],'Sqrt']]);
    expect(e.effects).toEqual(['random']);
  });

  test('refuse before reading an oversized effectful view', async () => {
    for (const run of [executeEpsil, executeEpsilAsync]) {
      const ce = new ComputeEngine();
      ce.maxCollectionSize = 2;
      const r = await run(ce, effects + 'map(f, 1..5) |> (first,last)');
      expect(r.value.operator).toBe('Error');
      expect(r.value.toString()).toContain('materialize');
      expect(ce.box('n').evaluate().toString()).toBe('0');
    }
  });

  test('async branch failure stops later branches and escapes the container', async () => {
    for (const stage of ['(Tick, Fail, Tail)', '{a: Tick, b: Fail, c: Tail}']) {
      const ce = new ComputeEngine();
      const trace: string[] = [];
      for (const name of ['Tick', 'Fail', 'Tail'])
        ce.declare(name, {
          signature: '(number) console -> number',
          evaluateAsync: async ([x]) => {
            trace.push(name);
            return name === 'Fail' ? ce.error('missing') : ce.number(x.re + 1);
          },
        });
      const r = await executeEpsilAsync(ce, '2 |> ' + stage);
      expect(r.value.operator).toBe('Error');
      expect(trace).toEqual(['Tick', 'Fail']);
    }
  });

  test('the compiler applies a tuple of functions', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Pipe', ['Range',1,3], ['Tuple', 'Min','Max']]);
    expect(expr.evaluate().toString()).toBe('(1, 3)');
    expect(compile(expr, {fallback: false}).run!({})).toEqual([1, 3]);
  });

  test('the compiler filters by a set and projects named fields', () => {
    const ce = new ComputeEngine();
    const filtered = ce.box(['Pipe', ['List', 1, 2], ['Set', 1]]);
    const projected = ce.box(['At', { dict: { a: 1, b: 2 } }, ['List', "'a'"]]);
    expect(compile(filtered, { fallback: false }).run!({})).toEqual([1]);
    expect(compile(projected, { fallback: false }).run!({})).toEqual({ a: 1 });
  });

  test.each([
    'let n = 2\nn |> inches\n0',
    'let n = 1/2\nn |> inches\n0',
    'function f() { let n = 2; if false { n |> inches } }\n0',
    'function f(n: real) { n |> inches }\n0',
  ])('statically reject a known numeric source in %s', source => {
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.diagnostics.some(d => d.message[0] === 'static-type-error' &&
      d.message.includes('unitless-pipe'))).toBe(true);
  });

  test('an untyped argument still needs a unit for conversion', () => {
    const r = executeEpsil(new ComputeEngine(), 'function convert(n) { n |> inches }\nconvert(2)');
    expect(r.value.operator).toBe('Error');
    expect(r.value.toString()).toContain('2 inches');
  });

  test('the static check reads a unit stage as a unit, not as a function or a quotient', () => {
    // The check typed `K` as a function in `|> K` and as a number in
    // `|> K/W`, and reported the program.
    const r = executeEpsil(
      new ComputeEngine(),
      `let rs = [1 K/W, 1 K/W]
let r = sum(rs) |> K/W
function rise(heat: quantity, capacity: quantity) { heat / capacity |> K }
[r, rise(10 J, 2 J/K)]`
    );
    expect(r.diagnostics.filter(d => d.severity === 'error')).toEqual([]);
    expect(r.value.toString()).toBe('[2 K/W,5 K]');
  });

  test('editor describes and completes units', () => {
    const ce = new ComputeEngine();
    const source = '2 feet |> inch';
    const result = epsilCompletions(ce, source, source.length);
    expect(result.items.some((i) => i.label === 'inches')).toBe(true);
    expect(epsilHover(ce, source + 'es', source.length)?.detail).toBe('Unit conversion');
  });
});
