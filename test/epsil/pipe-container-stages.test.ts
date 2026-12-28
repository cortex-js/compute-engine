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
    [
      people + 'people[1][["age","lastName"]]',
      '{"age" -> 85, "lastName" -> "Hopper"}',
    ],
    [
      people + 'people[["lastName","age"]][2]',
      '{"lastName" -> "Turing", "age" -> 41}',
    ],
    [people + 'people["age"] |> sum', '212'],
    ['{x: {x: 1}, y: {x: 2}}["x"]', '{"x" -> 1}'],
    ['[{a: 1}, {b: 2}]["a"]', '[1,NaN]'],
    ['[{a: "v"}, {b: "z"}]["a"]', '["v","Missing"]'],
    ['{a: 1, b: 2}[["b","z"]]', '{"b" -> 2, "z" -> NaN}'],
    ['[3,4][[]]', '[]'],
    ['let names: list<string> = []\n{a: 1}[names]', '{->}'],
    ['let names: list<string> = []\n[{a: 1}][names]', '[{->}]'],
    [
      'let names = map(x => x, ["a","b"])\n[{a: 1, b: 2}][names]',
      '[{"a" -> 1, "b" -> 2}]',
    ],
    ['{a: 1, b: 2}[map(x => x, ["b","a"])]', '{"b" -> 2, "a" -> 1}'],
    ['2 feet |> inches', '24 in'],
    ['function freq(fs) { fs / 20 }\nfreq(8000 Hz) |> kHz', '0.4 kHz'],
    [
      'function freq(fs) { fs / 20 }\nlet pitch = freq(8000 Hz)\npitch |> kHz',
      '0.4 kHz',
    ],
    ['let g = x => x + 1\n5 |> g', '6'],
    ['function convert(n) { n |> inches }\nconvert(2 feet)', '24 in'],
    ['2 feet |> inches |> feet', '2 ft'],
    ['2 m/s |> km/h', '7.2 km/h'],
    ['let inches = x => x + 1\n2 |> inches', '3'],
    ['3 |> set(2,3,5)', 'True'],
    ['3 |> set()', 'False'],
    ['[3,4,3] |> set(3,5)', '[3,3]'],
    ['[3,4,3] |> set()', '[]'],
    ['"banana" |> set("a")', '"aaa"'],
    ['let valid = interval(0,100)\n[12,250,18,-4,15] |> valid', '[12,18,15]'],
    ['function choose(s) { 3 |> s }\nchoose(set(3))', 'True'],
    [prices + '"pear" |> prices', '2'],
    [prices + '["pear","kiwi"] |> prices', '[2,NaN]'],
    [prices + '["apple","pear","apple"] |> prices', '[3,2,3]'],
    ['"x" |> {}', '"Missing"'],
    ['"x" |> {a: min, x: 2}', '2'],
    ['1..10 |> (min,max,sum)', '(1, 10, 55)'],
    [
      '1..10 |> {low: min, high: max, total: sum}',
      '{"low" -> 1, "high" -> 10, "total" -> 55}',
    ],
    ['let stats = (sum, length)\n1..3 |> stats', '(6, 3)'],
    [
      'let stats = {total: sum, low: min}\n1..3 |> stats',
      '{"total" -> 6, "low" -> 1}',
    ],
    ['1..3 |> (isPrime,length)', '([False,True,True], 3)'],
    ['1..oo |> (first, xs => xs[2])', '(1, 2)'],
    [effects + 'let t = f(1) |> (g(2), g(4))\n(t,n)', '((3, 5), 12345)'],
    [
      effects + 'let t = f(1) |> {a: g(2), b: g(4)}\n(t,n)',
      '({"a" -> 3, "b" -> 5}, 12345)',
    ],
    [effects + 'let t = map(f, 1..3) |> (min,max)\n(t,n)', '((1, 3), 123)'],
    [
      effects + 'let t = filter(1..3, x => f(x) > 0) |> (min,max)\n(t,n)',
      '((1, 3), 123)',
    ],
  ])('%s', async (source, expected) => {
    const [ast, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    for (const program of new Set([source, serializeEpsil(ast)])) {
      for (const run of [executeEpsil, executeEpsilAsync]) {
        const result = await run(new ComputeEngine(), program);
        expect(
          result.diagnostics.filter((d) => d.severity === 'error')
        ).toEqual([]);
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
    expect(r.diagnostics.flatMap((d) => d.message).join(' ')).toContain(
      message
    );
  });

  test('an unresolved branch keeps the pipe', () => {
    const r = executeEpsil(new ComputeEngine(), '1..2 |> (min, undecided)');
    expect(r.value.operator).toBe('Pipe');
  });

  test('component types and effects include the invoked branches', () => {
    const ce = new ComputeEngine();
    const t = ce.box(['Pipe', ['Range', 1, 3], ['Tuple', 'Min', 'Max', 'Sum']]);
    expect(t.type.toString()).toBe('tuple<integer, integer, integer>');
    const e = ce.box([
      'Pipe',
      1,
      ['Tuple', ['Function', ['Random'], 'x'], 'Sqrt'],
    ]);
    expect(e.effects).toEqual(['random']);
  });

  test('refuse before reading an oversized effectful view', async () => {
    for (const run of [executeEpsil, executeEpsilAsync]) {
      const ce = new ComputeEngine();
      ce.maxCollectionSize = 2;
      const r = await run(ce, effects + 'map(f, 1..5) |> (first,last)');
      expect(r.value.operator).toBe('Error');
      expect(r.value.toString()).toContain('collection-size-limit');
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
    const expr = ce.box(['Pipe', ['Range', 1, 3], ['Tuple', 'Min', 'Max']]);
    expect(expr.evaluate().toString()).toBe('(1, 3)');
    expect(compile(expr, { fallback: false }).run!({})).toEqual([1, 3]);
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
  ])('statically reject a known numeric source in %s', (source) => {
    const r = executeEpsil(new ComputeEngine(), source);
    expect(
      r.diagnostics.some(
        (d) =>
          d.message[0] === 'static-type-error' &&
          d.message.includes('unitless-pipe')
      )
    ).toBe(true);
  });

  test('an untyped argument still needs a unit for conversion', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'function convert(n) { n |> inches }\nconvert(2)'
    );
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
    expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(r.value.toString()).toBe('[2 K/W,5 K]');
  });

  test.each([
    ['let q = 90 s\nq |> "min"', 'quantity(3/2, min)'],
    ['let q = 90 s\nq |> "min" |> quantityMagnitude |> round', '2'],
    ['72 km/h |> "m/s" |> quantityMagnitude', '20'],
    ['[30 s, 60 s] |> sum |> "min"', 'quantity(3/2, min)'],
    ['90 s |> "h" |> "min"', 'quantity(3/2, min)'],
    ['function f(q) { q |> "min" }\nf(90 s)', 'quantity(3/2, min)'],
    // An alias is read as in the unit operand of `unitConvert`.
    ['1 h |> "second"', '3600 s'],
    ['1 h |> "minutes"', '60 min'],
    ['1 turn |> "degrees"', '360 deg'],
    ['36 km/h |> "meters/second" |> "km/hour"', '36 km/h'],
  ])(
    'a string literal after a pipe is a unit: %s',
    async (source, expected) => {
      const [ast, diagnostics] = parseEpsil(source);
      expect(diagnostics).toEqual([]);
      for (const program of new Set([source, serializeEpsil(ast)])) {
        for (const run of [executeEpsil, executeEpsilAsync]) {
          const result = await run(new ComputeEngine(), program);
          expect(result.diagnostics).toEqual([]);
          expect(result.value.toString()).toBe(expected);
        }
      }
    }
  );

  test.each([
    ['90 s', '"min"'],
    ['3 m', '"min"'],
    ['3 m', '"foo"'],
    ['3 m', '"kg/("'],
    ['2 J/(mol*K)', '"J/mol*K"'],
    ['1 h', '"second"'],
    ['1 rad', '"degrees"'],
    ['1 m/s', '"feet/second"'],
    ['"ab"', '"min"'],
  ])('%s |> %s gives the value and the type of unitConvert', (q, unit) => {
    const run = (source: string) => {
      const r = executeEpsil(new ComputeEngine(), `let r = ${source}\nr`);
      return [r.value.toString(), r.value.type.toString()];
    };
    expect(run(`${q} |> ${unit}`)).toEqual(run(`unitConvert(${q}, ${unit})`));
  });

  test.each([
    ['3 |> "min"', 'write `quantity(3, "min")`'],
    ['function f(q) { q |> "min" }\nf(3)', 'write `quantity(3, "min")`'],
  ])('reject %s', (program, message) => {
    const r = executeEpsil(new ComputeEngine(), program);
    expect(r.value.operator).toBe('Error');
    expect(JSON.stringify(r.value.json)).toContain(
      JSON.stringify(message).slice(1, -1)
    );
  });

  test.each([
    'let u = "min"\nlet q = 90 s\nq |> "{u}"',
    'let u = 1\nlet q = 90 s\nq |> "a{u}b"',
    // A loop that binds `_` as its index owns it.
    '42 |> "{[0 for _ in 1..2]}"',
  ])('an interpolated string after a pipe is a static error: %s', (source) => {
    const r = executeEpsil(new ComputeEngine(), source);
    const error = r.diagnostics.find(
      (d) => d.message[0] === 'invalid-pipe-unit'
    );
    expect(error?.severity).toBe('error');
    expect(source.slice(error!.range[0], error!.range[1])).toMatch(/^".*"$/);
  });

  test.each([
    ['42 |> "{_}"', '"42"'],
    ['42 |> "value: {_}"', '"value: 42"'],
    ['42 |> "{_1}"', '"42"'],
    ['42 |> "a{_ |> String(_)}b"', '"a42b"'],
    ['let q = 90 s\nq |> "{_}"', '"90 s"'],
    // A literal with a parameter list binds only the names it declares.
    ['42 |> "{(x => _)(0)}"', '"42"'],
    // The body of a match case is not its pattern.
    ['42 |> "{match 1 { 1 => _ }}"', '"42"'],
  ])(
    'an interpolated string of the topic is a stage: %s',
    (source, expected) => {
      const r = executeEpsil(new ComputeEngine(), source);
      expect(r.diagnostics).toEqual([]);
      expect(r.value.toString()).toBe(expected);
    }
  );

  test('an interpolated function literal of the topic is a stage', () => {
    const r = executeEpsil(
      new ComputeEngine(),
      'let q = 90 s\nq |> "{x => _}"'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.operator).toBe('String');
  });

  test.each([
    ['42 |> String(_)', '"42"'],
    ['function String(x) { 1 }\n42 |> String(_)', '1'],
    ['function String(x, y) { "s" }\n42 |> String(1)', '"s"'],
    // A parameter named `String` is the function the caller supplies.
    ['function f(String) { 42 |> String(1) }\nf((a, b) => a + b)', '43'],
  ])('a call of String is not a unit stage: %s', (source, expected) => {
    const r = executeEpsil(new ComputeEngine(), source);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe(expected);
  });

  test('a string stage does not compile', () => {
    const ce = new ComputeEngine();
    for (const topic of [['Quantity', 90, 's'], 'q'])
      expect(() =>
        compile(ce.box(['Pipe', topic, "'min'"] as never), { fallback: false })
      ).toThrow();
  });

  test.each([
    ['90 s |> min', 'min'],
    ['2 h |> min', 'min'],
    ['let q = 90 s\nq |> min', 'min'],
    ['let q = 90 s\nq |> second', 'second'],
    ['function f(q: quantity) { q |> min }\nf(2 h)', 'min'],
  ])('warn of a function named like a unit in %s', (source, name) => {
    const r = executeEpsil(new ComputeEngine(), source);
    const warning = r.diagnostics.find(
      (d) => d.message[0] === 'function-named-unit'
    );
    expect(warning?.message).toEqual(['function-named-unit', name]);
    expect(warning?.fixits?.[0]?.[2]).toBe(`"${name}"`);
  });

  test.each([
    ['90 s', 'min'],
    ['1 kg', 'lb'],
    ['1 h', 'second'],
    ['1 rad', 'degree'],
    ['1 rad', 'degrees'],
    ['1 rad', 'arcsec'],
  ])('the fix-it of the unit warning on %s |> %s converts', (q, name) => {
    const source = `let q = ${q}\nq |> ${name}`;
    const warning = executeEpsil(new ComputeEngine(), source).diagnostics.find(
      (d) => d.message[0] === 'function-named-unit'
    );
    const [start, end, text] = warning!.fixits![0];
    const fixed = source.slice(0, start) + text + source.slice(end);
    expect(fixed).toBe(`let q = ${q}\nq |> "${name}"`);
    const r = executeEpsil(new ComputeEngine(), fixed);
    expect(r.diagnostics).toEqual([]);
    expect(r.value.operator).toBe('Quantity');
  });

  test.each([
    'let q = [90 s, 30 s]\nq |> min',
    'let x = 3\nx |> min',
    'function min(x) { x }\nlet q = 90 s\nq |> min',
    'let q = 90 s\nq |> std::min',
    'let q = 90 s\nq |> "min"',
    // `N` on a quantity is its numeric approximation, not a conversion.
    'let f = 2 kg*m/s^2\nf |> N',
    'quantity(1/3, m) |> N',
    'function f(q: quantity, N) { q |> N }\nf(2 N, x => x)',
    'function f(q: quantity, min) { q |> min }\n0',
    'function f(q: quantity) { let min = x => x; q |> min }\n0',
    'function f(q: quantity) { for min in [x => x] { print(q |> min) } }\n0',
  ])('no unit warning in %s', (source) => {
    const r = executeEpsil(new ComputeEngine(), source);
    expect(
      r.diagnostics.some((d) => d.message[0] === 'function-named-unit')
    ).toBe(false);
  });

  test('editor describes and completes units', () => {
    const ce = new ComputeEngine();
    const source = '2 feet |> inch';
    const result = epsilCompletions(ce, source, source.length);
    expect(result.items.some((i) => i.label === 'inches')).toBe(true);
    expect(epsilHover(ce, source + 'es', source.length)?.detail).toBe(
      'Unit conversion'
    );
  });
});
