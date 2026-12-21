import { mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { main, type CliIo } from '../../src/cli/main';
import {
  ComputeEngine,
  epsilIdioms,
  executeEpsil,
  fixEpsil,
} from '../../src/epsil';

const ce = new ComputeEngine();

/** The fixed text of `source`; fails the test when it is not fixed. */
function fix(source: string): string {
  const result = fixEpsil(source, { ce });
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  // Fixing is idempotent.
  const again = fixEpsil(result.text, { ce });
  expect(again.ok && again.text).toBe(result.text);
  return result.text;
}

describe('fixEpsil: the rewrites', () => {
  test.each([
    ['"ok: {p && !q}"', '"ok: {p and not q}"'],
    ['!a == b && !f(t)', '(not a) == b and not f(t)'],
    ['a !in xs || b!', 'a not in xs or b!'],
    ['{color: color, width: width, [key]: 2}', '{color, width, [key]: 2}'],
    ['{name: name for name in names}', '{name: name for name in names}'],
    ['x => do { 1 }', 'x => { 1 }'],
    ['And(p, Not(q))', 'p and not q'],
    ['Element(x, [1, 2, 3])', 'x in [1, 2, 3]'],
    ['Coalesce(d.missing, 0)', 'd.missing ?? 0'],
    ['Not(false)', 'not false'],
    ['List(1, 2, 3)', '[1, 2, 3]'],
    ['Dictionary("a" -> 1)', '{"a": 1}'],
    [
      'Dictionary(KeyValuePair("a", 1), KeyValuePair("b", 2))',
      '{"a": 1, "b": 2}',
    ],
    ['Pipe([3, 1, 2], sort)', '[3, 1, 2] |> sort'],
    ['Length(xs) + Abs(x - phi)', 'length(xs) + abs(x - phi)'],
    ['Map(xs, f)', 'map(xs, f)'],
    ['Range(1, 5)', '1..5'],
    ['Range(-3, 2)', '-3..2'],
  ])('%s', (source, expected) => {
    expect(fix(source)).toBe(`${expected}\n`);
  });

  test('a retired dictionary arrow requires a diagnostic fix before formatting', () => {
    expect(fixEpsil('x => ({value -> x})', { ce }).ok).toBe(false);
  });

  test('an operand keeps its text: number spelling, LaTeX, comments', () => {
    expect(fix('Mod(500000 - 1000a, 1000 - a)')).toBe(
      '(500000 - 1000a) % (1000 - a)\n'
    );
    expect(fix('Solve($x^2 = 1$, x)')).toBe('solve($x^2 = 1$, x)\n');
    expect(fix('Abs(x /* the input */ - 1)')).toContain(
      'x /* the input */ - 1'
    );
  });

  test('a call under an operator that binds tighter is put in parentheses', () => {
    expect(fix('Mod(a, b) ^ 2')).toBe('(a % b)^2\n');
  });

  test('the calls are rewritten from the innermost out', () => {
    const result = fixEpsil('And(p, Not(q))', { ce });
    expect(result.ok && result.fixes).toBe(2);
  });
});

describe('fixEpsil: a unit conversion as a pipe', () => {
  test.each([
    ['unitConvert(d, km)', 'd |> km'],
    ['UnitConvert(d, km)', 'd |> km'],
    ['unitConvert(36 km/h, m/s)', '36 km/h |> m/s'],
    ['unitConvert(2 feet, inches)', '2 feet |> inches'],
    ['unitConvert(a + b, cm)', 'a + b |> cm'],
    ['N(unitConvert(d, cm))', 'N(d |> cm)'],
    ['let f = r => unitConvert(r.length, mm)', 'let f = r => r.length |> mm'],
    ['unitConvert(unitConvert(d, m), cm)', 'd |> m |> cm'],
    ['unitConvert(w, s^-1)', 'w |> s^-1'],
    // A unit written as a string is written as an expression.
    ['unitConvert(v, "m/s")', 'v |> m/s'],
    ['unitConvert(60 mph, "km/h")', '60 mph |> km/h'],
    ['unitConvert(f, "kg*m/s^2")', 'f |> kg*m/s^2'],
    ['unitConvert(h, "W/(m^2*K)")', 'h |> W/(m^2*K)'],
    // In a string, everything after `/` is the denominator.
    ['unitConvert(c, "J/mol*K")', 'c |> J/(mol*K)'],
  ])('%s', (source, expected) => {
    expect(fix(source)).toBe(`${expected}\n`);
  });

  test.each([
    // The preferred unit: there is no unit to pipe to.
    ['unitConvert(5 mi)'],
    // `f |> N` is the numeric value of `f` and `t |> min` its minimum.
    ['unitConvert(f, N)'],
    ['unitConvert(t, min)'],
    ['unitConvert(t, "min")'],
    ['unitConvert(q, "gal/min")'],
    // A computed unit.
    ['unitConvert(q, u)'],
    ['unitConvert(q, evaluate(name))'],
    // A number in the string: `"1/s"` is not written `s^-1`.
    ['unitConvert(w, "1/s")'],
    ['unitConvert(q, "furlongs per fortnight")'],
    // The pipe would need parentheses.
    ['unitConvert(d, km) + 1 km'],
    ['unitConvert(d, km) == 3 km'],
    // The slot belongs to the stage.
    ['d |> unitConvert(_, km)'],
    ['unitConvert(d, unit: km)'],
    ['Hold(unitConvert(d, km))'],
    // The call reads this operand as written.
    ['isSame(unitConvert(3 m, cm), 3 m |> cm)'],
    ['D(unitConvert(x * 1 m, cm), x)'],
    ['std::isSame(unitConvert(3 m, cm), 300 cm)'],
    // `head` gives the operator as written.
    ['head(unitConvert(3 m, cm))'],
    ['tail(unitConvert(3 m, cm))'],
    ['hold function f(x) { x }\nf(unitConvert(d, km))'],
    // A name of the program is not a unit after a pipe.
    ['let s = 4\nunitConvert(2 min, s)'],
    ['unitConvert(2 min, s)\nlet s = 4'],
    ['function g(d, m) { unitConvert(d, m) }'],
    ['for m in 1..2 { print(unitConvert(d, m)) }'],
    ['[unitConvert(d, cm) for cm in [1, 2]]'],
    ['m() = 2\nunitConvert(d, m)'],
    // The pipe of a value known to be a number is the error `unitless-pipe`.
    ['unitConvert(2, cm)'],
    ['let n = 2\nunitConvert(n, cm)'],
    ['function f(n: real) { unitConvert(n, cm) }'],
    // The same error of another statement does not hide the new one.
    ['2 |> cm\nunitConvert(2, cm)'],
    // A module can export any name.
    ['from "./lengths.epsil" import all\nunitConvert(d, km)'],
    ['// epsil-format: off\nunitConvert(d, km)'],
  ])('%s stays', (source) => {
    const result = fixEpsil(source, { ce });
    expect(result.ok && result.fixes).toBe(0);
  });

  test('a function of the program named UnitConvert is not the library', () => {
    expect(fix('function UnitConvert(q, u) { q }\nUnitConvert(d, km)')).toBe(
      'function UnitConvert(q, u) { q }\nunitConvert(d, km)\n'
    );
  });

  test('a name bound in another scope does not hide the unit', () => {
    expect(
      fix('function g(m) { 2 * m }\nlet d = 3 km\nunitConvert(d, m)')
    ).toBe('function g(m) { 2 * m }\nlet d = 3 km\nd |> m\n');
  });

  test('a name of the host engine is not a unit after a pipe', () => {
    const host = new ComputeEngine();
    host.declare('km', 'integer');
    const result = fixEpsil('unitConvert(d, km)', { ce: host });
    expect(result.ok && result.fixes).toBe(0);
  });

  test('checking a rewrite declares no name in the engine', () => {
    const host = new ComputeEngine();
    expect(fixEpsil('unitConvert(d, parsec)', { ce: host }).ok).toBe(true);
    expect(host.lookupDefinition('parsec')).toBeUndefined();
    expect(host.lookupDefinition('d')).toBeUndefined();
  });

  test('without an engine, the call stays', () => {
    const result = fixEpsil('unitConvert(d, km)');
    expect(result.ok && result.fixes).toBe(0);
  });

  test.each([
    ['let d = 3 km\nunitConvert(d, m)'],
    ['unitConvert(36 km/h, "m/s")'],
    ['unitConvert(2 J/(mol*K), "J/mol*K")'],
    ['unitConvert(100 degC, degF)'],
    ['unitConvert(60 mph, "km/h")'],
    ['function f(q) { unitConvert(q, cm) }\nf(2 inches)'],
    // A unit of another dimension is the same error.
    ['unitConvert(3 km, kg)'],
  ])('%s has the same value', (source) => {
    const value = (text: string) => {
      const result = executeEpsil(new ComputeEngine(), text);
      return JSON.stringify(result.value?.json ?? result.diagnostics);
    };
    const fixed = fix(source);
    expect(fixed).not.toBe(`${source}\n`);
    expect(value(fixed)).toBe(value(source));
  });

  test('the editor offers the rewrite', () => {
    expect(epsilIdioms('print(unitConvert(d, km))', { ce })).toEqual([
      {
        start: 6,
        end: 24,
        text: 'unitConvert(d, km)',
        replacement: 'd |> km',
      },
    ]);
  });
});

describe('fixEpsil: a quantity call as a literal', () => {
  test.each([
    ['quantity(2, m)', '2 m'],
    ['Quantity(2, m)', '2 m'],
    ['quantity(0.25, "L/(mol*s)")', '0.25 L/(mol*s)'],
    ['quantity(2, "kg*m/s^2")', '2 kg*m/s^2'],
    ['quantity(2, kg * m / s^2)', '2 kg*m/s^2'],
    // The number keeps its spelling.
    ['quantity(12e-6, K)', '12e-6 K'],
    ['quantity(1_000, m)', '1_000 m'],
    ['quantity(0x10, m)', '0x10 m'],
    ['quantity(-10, degC)', '-10 degC'],
    // The name of a unit in a literal is never a name of the library.
    ['quantity(3, N)', '3 N'],
    ['quantity(5, "min")', '5 min'],
    // A string that a literal cannot spell is written from its factors.
    ['quantity(12e-6, "1/K")', '12e-6 K^-1'],
    ['quantity(2, "1/(m*s)")', '2 m^-1*s^-1'],
    // In a string, everything after `/` is the denominator.
    ['quantity(2, "J/mol*K")', '2 J/(mol*K)'],
    ['quantity(2, J / mol * K)', '2 J*K/mol'],
    // The literal alone would take what follows it into its unit.
    ['quantity(2, m)^2', '(2 m)^2'],
    ['-quantity(10, degC)', '-(10 degC)'],
    ['quantity(2, m).magnitude', '(2 m).magnitude'],
    ['[quantity(1, m), quantity(2, m)]', '[1 m, 2 m]'],
    ['quantity(1.5, km) / (1 + 1 / 2)', '1.5 km / (1 + 1 / 2)'],
    // The other rules see the literal.
    ['unitConvert(quantity(2, km), m)', '2 km |> m'],
  ])('%s', (source, expected) => {
    expect(fix(source)).toBe(`${expected}\n`);
  });

  test.each([
    // A computed magnitude: a literal has one number.
    ['quantity(k, min)'],
    ['quantity(205 / 9, degC)'],
    ['quantity(2 * 3, m)'],
    // A computed unit.
    ['quantity(2, evaluate(u))'],
    ['quantity(2, "furlongs per fortnight")'],
    ['quantity(2, "kg m")'],
    // An unknown unit is an error in a literal.
    ['quantity(2, foo)'],
    ['quantity(2)'],
    ['quantity(2, unit: m)'],
    // The call reads this operand as written.
    ['Hold(quantity(2, m))'],
    ['isSame(quantity(2, m), 2 m)'],
    // `head` and `tail` give the operator and the operands as written.
    ['head(quantity(2, m))'],
    ['tail(quantity(2, m))'],
    ['hold function f(x) { x }\nf(quantity(2, m))'],
    ['std::quantity(2, m)'],
    // A module can export a function named `quantity`.
    ['from "./units.epsil" import all\nquantity(2, m)'],
    // The literal would lose the comment.
    ['quantity(2, m /* distance */ / s)'],
    ['quantity(2, m / // distance\n  s)'],
    ['// epsil-format: off\nquantity(2, m)'],
  ])('%s stays', (source) => {
    const result = fixEpsil(source, { ce });
    expect(result.ok && result.fixes).toBe(0);
  });

  test('a function of the program named quantity is not the library', () => {
    const source = 'function quantity(n, u) { n }\nquantity(2, m)';
    expect(fix(source)).toBe(`${source}\n`);
  });

  test('a variable with the name of the unit does not change the unit', () => {
    expect(fix('let m = 3\nquantity(2, m)')).toBe('let m = 3\n2 m\n');
  });

  test('a host engine that defines Quantity keeps the call', () => {
    const host = new ComputeEngine();
    host.declare('Quantity', 'function');
    const result = fixEpsil('quantity(2, m)', { ce: host });
    expect(result.ok && result.fixes).toBe(0);
  });

  test('checking a rewrite declares no name in the engine', () => {
    const host = new ComputeEngine();
    expect(fixEpsil('quantity(2, parsec)', { ce: host }).ok).toBe(true);
    expect(host.lookupDefinition('parsec')).toBeUndefined();
  });

  test('without an engine, the call stays', () => {
    const result = fixEpsil('quantity(2, m)');
    expect(result.ok && result.fixes).toBe(0);
  });

  test.each([
    ['quantity(0.25, "L/(mol*s)")'],
    ['quantity(12e-6, "1/K") * 25 m'],
    ['quantity(2, "J/mol*K")'],
    ['quantity(2, J / mol * K)'],
    ['quantity(2, "km/h/s")'],
    ['quantity(2, m)^2'],
    ['-quantity(10, degC)'],
    ['quantity(-10, degC) + 5 deltaK'],
    ['let m = 3\nquantity(2, m)'],
    ['unitConvert(quantity(90, min), h)'],
  ])('%s has the same value', (source) => {
    const value = (text: string) => {
      const result = executeEpsil(new ComputeEngine(), text);
      return JSON.stringify(result.value?.json ?? result.diagnostics);
    };
    const fixed = fix(source);
    expect(fixed).not.toBe(`${source}\n`);
    expect(value(fixed)).toBe(value(source));
  });

  test('the editor offers the rewrite', () => {
    expect(epsilIdioms('print(quantity(2, "1/s"))', { ce })).toEqual([
      {
        start: 6,
        end: 24,
        text: 'quantity(2, "1/s")',
        replacement: '2 s^-1',
      },
    ]);
  });
});

describe('fixEpsil: what stays as written', () => {
  test.each([
    // `"{c}"` parses to `["String", "", c]`.
    ['String(c)'],
    // `x` would lose its type.
    ['Typed(2 + 3, "integer")'],
    // With no step, `Range(5, 1)` counts down; `5..1` is empty.
    ['Range(5, 1)'],
    ['Range(1, n)'],
    // A comment between the operands would be lost.
    ['And(a, // why\n  b,\n)'],
  ])('%s', (source) => {
    const result = fixEpsil(source, { ce });
    expect(result.ok && result.fixes).toBe(0);
  });

  test('a library name that the program defines', () => {
    expect(fix('length(xs) = 3\nLength(xs)')).toBe(
      'length(xs) = 3\nLength(xs)\n'
    );
  });

  test('without an engine, no call becomes a lowercase library name', () => {
    const result = fixEpsil('Length(xs) + Mod(a, b)');
    expect(result.ok && result.text).toBe('Length(xs) + a % b\n');
  });

  test('the statements between // epsil-format: off and on', () => {
    expect(
      fix(
        'f() = do {\n  // epsil-format: off\n  let z = Mod(a,   b)\n  // epsil-format: on\n  Mod(a, b)\n}'
      )
    ).toBe(
      'f() = do {\n  // epsil-format: off\n  let z = Mod(a,   b)\n  // epsil-format: on\n  a % b\n}\n'
    );
  });

  test('Range when the program defines its own Range', () => {
    const source = 'function Range(...xs) { length(xs) }\nRange(1, 5)';
    expect(fix(source)).toBe(`${source}\n`);
  });

  test('an off region is a body, whatever its indentation', () => {
    expect(fix('do {\n  // epsil-format: off\nMod(a, b)\n}')).toBe(
      'do {\n  // epsil-format: off\n  Mod(a, b)\n}\n'
    );
    // The region ends with its body.
    expect(
      fix('f() = do {\n// epsil-format: off\nlet x = Mod(a, b)\n}\nMod(c, d)')
    ).toBe(
      'f() = do {\n  // epsil-format: off\n  let x = Mod(a, b)\n}\nc % d\n'
    );
  });

  test('Range under Hold, which keeps the MathJSON as written', () => {
    expect(fix('let h = Hold(Range(1, 5))')).toBe(
      'let h = Hold(Range(1, 5))\n'
    );
    // A hold function receives its arguments as written too.
    const source = 'hold function f(x) { x }\nf(Range(1, 3))';
    expect(fix(source)).toBe(`${source}\n`);
  });

  test('a warning keeps its offsets in the source after several rewrites', () => {
    const result = fixEpsil('Mod(a, b) + Mod(c, d)\n// epsil-format: of\nx', {
      ce,
    });
    expect(result.ok && result.warnings?.map((w) => w.range)).toEqual([
      [22, 41],
    ]);
  });

  test('an off region whatever the indentation of its lines', () => {
    for (const source of [
      'function f() {\n    // epsil-format: off\n    let a = foo(\n  Mod(1, 2))\n    a\n}\n',
      '\tfunction f() {\n    // epsil-format: off\n\tlet a = Mod(1, 2)\n}\n',
    ]) {
      const result = fixEpsil(source, { ce });
      expect(result.ok && result.fixes).toBe(0);
    }
  });

  test('epsilIdioms in a range', () => {
    expect(
      epsilIdioms('Mod(a, b) + Mod(c, d)', { ce, range: [14, 14] })
    ).toEqual([
      { start: 12, end: 21, text: 'Mod(c, d)', replacement: 'c % d' },
    ]);
  });

  test('a warning has its offsets in the source', () => {
    const result = fixEpsil('Mod(a, b)\n// epsil-format: of\nx', { ce });
    expect(result.ok && result.warnings?.map((w) => w.range)).toEqual([
      [10, 29],
    ]);
  });

  test('the idiomatic formatter rejects obsolete interpolation', () => {
    expect(fixEpsil('"Hello \\(name)"').ok).toBe(false);
  });

  test('a program with a syntax error', () => {
    const result = fixEpsil('let = Mod(a, b)', { ce });
    expect(result.ok).toBe(false);
  });
});

describe('fixEpsil: pipes', () => {
  const pipes = (source: string) => {
    const result = fixEpsil(source, { ce, pipes: true });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const again = fixEpsil(result.text, { ce, pipes: true });
    expect(again.ok && again.text).toBe(result.text);
    return result.text;
  };

  test.each([
    ['filter(1..10, isPrime)', '(1..10)[isPrime]'],
    ['let xs = 1..10\nfilter(xs, isPrime)', 'let xs = 1..10\nxs[isPrime]'],
    ['filter([1, 2], x => x % 2 == 0)', '[1, 2][_ % 2 == 0]'],
    ['let xs = [3, -1]\nfilter(xs, x => x > 0)', 'let xs = [3, -1]\nxs[_ > 0]'],
    ['[1, 2][n => n > 1]', '[1, 2][_ > 1]'],
    ['sort([3, 1], by(x => -x))', '[3, 1][by(-_)]'],
    ['[{age: 1}] |> by(x => x.age)', '[{age: 1}] |> by(_.age)'],
    [
      'let xs = [2, 3]\nxs = replaceAt(xs, [1, 2], 0)\nxs',
      'let xs = [2, 3]\nxs[[1, 2]] = 0\nxs',
    ],
    ['sum(filter(1..5, x => x > 2))', 'sum((1..5)[_ > 2])'],
  ])('selection shortcut for %s', (source, expected) => {
    expect(fix(source)).toBe(source + '\n');
    const out = pipes(source);
    expect(out).toBe(expected + '\n');
    const run = (s: string) => {
      const r = executeEpsil(new ComputeEngine(), s);
      expect(r.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
      return r.value.toString();
    };
    expect(run(out)).toBe(run(source));
  });

  test.each([
    'filter(xs, x => x > 0)',
    'filter({a: 1}, x => x > 0)',
    'filter((1, 2), isPrime)',
    'filter([1, 2], p)',
    'filter([1, 2], isPrime) |> filter(_x, _p) -> 42',
    'filter([1, 2], x => x + 1)',
    'function Filter(xs, f) { xs }\nFilter([1, 2], isPrime)',
    'function isPrime(x) { false }\nfilter(1..10, isPrime)',
    'filter([1, 2], /* why */ isPrime)',
    'let h = Hold(filter([1, 2], isPrime))',
    'hold function g(x) { x }\ng(filter([1, 2], isPrime))',
    'function filter(xs, p) { xs }\nfilter([1, 2], isPrime)',
    'function by(x) { x }\nby(x => x.age)',
    'by((x: integer) => -x)',
    'by(x => x + x)',
    'by(x => map(x => x.age, x))',
    'xs = replaceAt(ys, [1, 2], 0)',
    'xs = replaceAt(xs, /* keep */ 2, 0)',
    '// epsil-format: off\nfilter(1..5, isPrime)\n// epsil-format: on',
  ])('no unsafe shortcut for %s', (source) => {
    expect(pipes(source)).toBe(fix(source));
  });

  test('a stage or selector expression has no library name to look up', () => {
    const lookup = jest.spyOn(ce, '_isLibraryFunction');
    try {
      pipes('[1, 2] |> by(x => -x)');
      pipes('filter([1, 2], choosePredicate())');
      expect(lookup).not.toHaveBeenCalledWith('');
    } finally {
      lookup.mockRestore();
    }
  });

  test('the editor offers the same selection rewrite within the range', () => {
    const source = 'filter(1..7, isPrime)\nfilter(1..8, isPrime)';
    expect(epsilIdioms(source, { ce, range: [2, 3] })).toEqual([
      {
        start: 0,
        end: source.indexOf('\n'),
        text: 'filter(1..7, isPrime)',
        replacement: '(1..7)[isPrime]',
      },
    ]);
  });

  test('a chain of three calls becomes a pipeline', () => {
    expect(pipes('sum(map(d => d^4, integerDigits(n)))')).toBe(
      'integerDigits(n) |> map(d => d^4, _) |> sum\n'
    );
  });

  test('a long pipeline has one stage per line', () => {
    expect(
      pipes(
        'sum(filter(takeWhile(map(fibonacci, 1..100), f => f <= 4000000), isEven))'
      )
    ).toBe(
      'map(fibonacci, 1..100)\n  |> takeWhile(_, f => f <= 4000000)\n  |> filter(_, isEven)\n  |> sum\n'
    );
  });

  test('the MathJSON spelling is fixed first', () => {
    expect(pipes('Sum(Map(Filter(xs, p), f))')).toBe(
      'filter(xs, p) |> map(_, f) |> sum\n'
    );
  });

  test.each([
    // Two calls: a pipeline reads no better.
    ['sum(filter(xs, p))'],
    // Two operands are calls: which one is piped is a guess.
    ['f(g(h(x)), k(y))'],
    // A pipeline would need parentheses.
    ['sort(characters(toLowerCase(w))) == sort(characters(toLowerCase(v)))'],
    // `Hold` and a hold function keep the calls as written.
    ['let h = Hold(sum(map(f, integerDigits(n))))'],
    ['hold function g(x) { x }\nsum(map(f, integerDigits(n)))'],
    // A stage binds every `_` it holds: the `_` of a shorthand lambda would
    // become the piped value.
    ['map(first(sort(reverse(_))), xss)'],
    ['sum(map(x => x * _, abs(abs(xs))))'],
    // `head` reads its operand as written; a pipeline hands it the value.
    ['head(sum(map(x => x, reverse([1, 2]))))'],
    // `g(1)` is evaluated before `h(2)` in the call, after it in a pipeline.
    ['abs(k(g(1) + 0, abs(h(2))))'],
  ])('%s stays', (source) => {
    expect(pipes(source)).toBe(`${source}\n`);
  });

  test('a function of the program is a stage with `_`, not a bare name', () => {
    expect(pipes('f(g(h(x)))')).toBe('h(x) |> g(_) |> f(_)\n');
  });

  test('without the option, no pipeline', () => {
    expect(fix('sum(map(d => d^4, integerDigits(n)))')).toBe(
      'sum(map(d => d^4, integerDigits(n)))\n'
    );
  });
});

describe('fixEpsil: loops', () => {
  const loops = (source: string) => {
    const result = fixEpsil(source, { ce, loops: true });
    if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
    const again = fixEpsil(result.text, { ce, loops: true });
    expect(again.ok && again.text).toBe(result.text);
    return result.text;
  };

  test.each([
    [
      'let out = []\nfor x in xs { out = append(out, x^2) }',
      'let out = [x^2 for x in xs]',
    ],
    [
      'let out = []\nfor x in xs { if x % 2 == 0 { out = [...out, x * n] } }',
      'let out = [x * n for x in xs if x % 2 == 0]',
    ],
    [
      'let c = 0\nfor w in words { if length(w) > 3 { c += 1 } }',
      'let c = length([w for w in words if length(w) > 3])',
    ],
    [
      'let c = 0\nfor w in words { if length(w) > 3 { c = c + 1 } }',
      'let c = length([w for w in words if length(w) > 3])',
    ],
    [
      'let ps = []\nfor i in 1..3 { ps = append(ps, (i, d[i])) }',
      'let ps = [(i, d[i]) for i in 1..3]',
    ],
  ])('%s', (source, expected) => {
    expect(loops(source)).toBe(`${expected}\n`);
  });

  test.each([
    // A call of a function of the program, which could have an effect: a
    // comprehension may be evaluated later than the loop.
    ['let out = []\nfor x in xs { out = append(out, f(x)) }'],
    ['let out = []\nfor x in xs { out = append(out, print(x)) }'],
    // A name given where a library function could call it.
    ['let out = []\nfor x in xs { out = append(out, map(ys, g)) }'],
    // The variable is written again after the loop.
    [
      'let out = []\nfor x in xs { out = append(out, x) }\nout = append(out, 1)',
    ],
    // A loop over an infinite range does not end; a comprehension is lazy.
    ['let out = []\nfor x in 1..oo { out = append(out, x) }'],
    // A comment would be lost.
    ['let out = []\n// why\nfor x in xs { out = append(out, x) }'],
    // A sum: `sum` compensates the rounding of each addition, a loop does not.
    ['let s = 0\nfor x in xs { s += x }'],
    // A count with no condition, and a counter named `length`.
    ['let c = 0\nfor x in xs { c += 1 }'],
    ['let length = 0\nfor x in xs { if x > 1 { length += 1 } }'],
    // A collection with an effect: a comprehension reads it when it is read.
    ['let out = []\nfor x in [random(), 1] { out = append(out, x * 1) }'],
    ['let out = []\nfor x in f() { out = append(out, x) }'],
    // A function reached through an expression, where `map` calls it.
    ['let out = []\nfor x in xs { out = append(out, map([g][1], [x])) }'],
    // Two statements in the body.
    ['let out = []\nfor x in xs {\n  let y = x + 1\n  out = append(out, y)\n}'],
  ])('%s stays', (source) => {
    expect(loops(source)).toBe(`${source}\n`);
  });

  test('without the option, no rewrite', () => {
    const source = 'let out = []\nfor x in xs { out = append(out, x^2) }';
    expect(fix(source)).toBe(`${source}\n`);
  });

  test('the editor offers the rewrite', () => {
    const source = 'let c = 0\nfor w in ws { if length(w) > 3 { c += 1 } }\nc';
    expect(epsilIdioms(source, { ce, range: [12, 12] })).toEqual([
      {
        start: 0,
        end: 53,
        text: source.slice(0, 53),
        replacement: 'let c = length([w for w in ws if length(w) > 3])',
      },
    ]);
  });

  // The programs of `corpus/translated/` are written as a programmer coming
  // from JavaScript or Python writes them first.
  const dir = join(__dirname, 'corpus/translated');
  const value = (source: string) => {
    const result = executeEpsil(new ComputeEngine(), source);
    return `${result.value?.toString()} ${JSON.stringify(result.diagnostics.map((d) => d.message))}`;
  };
  test.each(readdirSync(dir).filter((f) => f.endsWith('.epsil')))(
    'corpus/translated/%s keeps its value',
    (name) => {
      const source = readFileSync(join(dir, name), 'utf8');
      const result = fixEpsil(source, { ce: new ComputeEngine(), loops: true });
      if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
      expect(value(result.text)).toBe(value(source));
    }
  );
});

describe('epsilIdioms', () => {
  test('lists each call checked alone against the source', () => {
    expect(epsilIdioms('And(p, Not(q)) + String(c)', { ce })).toEqual([
      {
        start: 0,
        end: 14,
        text: 'And(p, Not(q))',
        replacement: '(p and Not(q))',
      },
      { start: 7, end: 13, text: 'Not(q)', replacement: 'not q' },
    ]);
  });
});

function makeIo(stdin = ''): {
  io: CliIo;
  stdout: () => string;
  stderr: () => string;
} {
  let out = '';
  let err = '';
  const io: CliIo = {
    stdin: {
      isTTY: false,
      setEncoding() {},
      async *[Symbol.asyncIterator]() {
        if (stdin) yield stdin;
      },
    } as unknown as NodeJS.ReadStream,
    stdout: {
      isTTY: false,
      write: (s: string) => ((out += s), true),
    } as unknown as NodeJS.WriteStream,
    stderr: {
      isTTY: false,
      write: (s: string) => ((err += s), true),
    } as unknown as NodeJS.WriteStream,
    env: {},
  };
  return { io, stdout: () => out, stderr: () => err };
}

describe('epsil fix', () => {
  test('fixes the standard input to the standard output', async () => {
    const { io, stdout } = makeIo('let n = Length(List(1, 2))\n');
    expect(await main(['fix'], io)).toBe(0);
    expect(stdout()).toBe('let n = length([1, 2])\n');
  });

  test('--check lists the files that would change, --write rewrites them', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'epsil-fix-'));
    const a = join(dir, 'a.epsil');
    const b = join(dir, 'b.epsil');
    writeFileSync(a, 'Mod(a, b)\n');
    writeFileSync(b, 'a % b\n');
    let { io, stdout } = makeIo();
    expect(await main(['fix', '--check', a, b], io)).toBe(1);
    expect(stdout()).toBe(`${a}\n`);
    ({ io, stdout } = makeIo());
    expect(await main(['fix', '--write', a, b], io)).toBe(0);
    expect(stdout()).toBe(`${a}\n`);
    expect(readFileSync(a, 'utf8')).toBe('a % b\n');
  });

  test('--pipes writes a chain of calls as a pipeline', async () => {
    const { io, stdout } = makeIo('sum(map(f, integerDigits(n)))\n');
    expect(await main(['fix', '--pipes'], io)).toBe(0);
    expect(stdout()).toBe('integerDigits(n) |> map(f, _) |> sum\n');
    const format = makeIo('x\n');
    expect(await main(['format', '--pipes'], format.io)).toBe(2);
  });

  test('--loops writes a loop as a comprehension', async () => {
    const { io, stdout } = makeIo(
      'let out = []\nfor x in xs { out = append(out, x + 1) }\n'
    );
    expect(await main(['fix', '--loops'], io)).toBe(0);
    expect(stdout()).toBe('let out = [x + 1 for x in xs]\n');
  });

  test('several files need --write or --check', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['fix', 'a.epsil', 'b.epsil'], io)).toBe(2);
    expect(stderr()).toContain(
      'Fixing several files needs --write or --check.'
    );
  });
});

describe('fixEpsil: the type names of the host', () => {
  const declaration = 'let t: Timer | nothing = nothing\n';

  test('an annotation that names a type of the host is fixed with typeNames', () => {
    const result = fixEpsil(`${declaration}Length([t])`, {
      ce,
      typeNames: ['Timer'],
    });
    expect(result.ok && result.text).toBe(`${declaration}length([t])\n`);
  });

  test('without typeNames, the type is unknown and the program is not fixed', () => {
    const result = fixEpsil(`${declaration}t`, { ce });
    expect(!result.ok && result.diagnostics[0].message[0]).toBe(
      'type-annotation-error'
    );
  });

  test('a loop is kept as written: its check does not know the host types', () => {
    const loop =
      'let out = []\nfor x in [1, 2] { out = append(out, x + 1) }\nout\n';
    const result = fixEpsil(`${declaration}${loop}`, {
      ce,
      typeNames: ['Timer'],
      loops: true,
    });
    expect(result.ok && result.text).toBe(`${declaration}${loop}`);
  });
});
