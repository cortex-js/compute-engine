import {
  parseCheckArguments,
  parseCliArguments,
  parseDocArguments,
  CliUsageError,
} from '../../src/cli/arguments.js';
import {
  epsilValueText,
  formatDiagnostics,
  formatValue,
  hasErrors,
} from '../../src/cli/format.js';
import { main, type CliIo } from '../../src/cli/main.js';
import { checkSource } from '../../src/cli/check.js';
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';
import { isRecoverable } from '../../src/cli/repl.js';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { makeEpsilSession } from '../../src/cli/session.js';
import { nodeModuleHost } from '../../src/cli/module-host.js';

function makeIo(): { io: CliIo; stdout: () => string; stderr: () => string } {
  let out = '';
  let err = '';
  const io: CliIo = {
    stdin: {
      isTTY: false,
      setEncoding() {},
      async *[Symbol.asyncIterator]() {},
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

describe('Epsil CLI arguments', () => {
  test('parses execution and output options', () => {
    expect(
      parseCliArguments(['--json', '--time-limit', '250', '-e', '1 + 2'], {})
    ).toMatchObject({
      eval: '1 + 2',
      outputMode: 'json',
      timeLimit: 250,
      color: true,
    });
  });

  test('parses the fancy-symbols output option', () => {
    expect(
      parseCliArguments(['--epsil', '--fancy-symbols', '-e', '1'], {})
    ).toMatchObject({ outputMode: 'epsil', fancySymbols: true });
    expect(parseCliArguments(['--epsil'], {}).fancySymbols).toBe(false);
    // The notations belong to the Epsil source output; the value and JSON
    // modes cannot honor the flag, so it is refused rather than ignored.
    expect(() => parseCliArguments(['--fancy-symbols'], {})).toThrow(
      CliUsageError
    );
    expect(() => parseCliArguments(['--json', '--fancy-symbols'], {})).toThrow(
      CliUsageError
    );
  });

  test('takes an option value that starts with a dash', () => {
    expect(parseCliArguments(['-e', '-5 % 3'], {}).eval).toBe('-5 % 3');
    expect(parseCliArguments(['--eval', '-x', '--json'], {})).toMatchObject({
      eval: '-x',
      outputMode: 'json',
    });
    expect(parseCliArguments(['--eval=-1'], {}).eval).toBe('-1');
    expect(parseCliArguments(['-e-1'], {}).eval).toBe('-1');
    expect(parseCheckArguments(['-e', '-1 + 2'], {}).eval).toBe('-1 + 2');
    // An option with no value, and the arguments after `--`, stay as they are.
    expect(() => parseCliArguments(['-e'], {})).toThrow(CliUsageError);
    expect(parseCliArguments(['--', '-e'], {})).toMatchObject({
      eval: undefined,
      file: '-e',
    });
  });

  test('evaluates a program that starts with a minus sign', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(await main(['-e', '-5 % 3'], io)).toBe(0);
    expect(stderr()).toBe('');
    expect(stdout().trim()).toBe('1');
  });

  test('accepts zero as no time limit', () => {
    expect(parseCliArguments(['--time-limit', '0'], {}).timeLimit).toBe(0);
  });

  test('rejects conflicting input and output options', () => {
    expect(() => parseCliArguments(['-e', '1', 'program.epsil'])).toThrow(
      CliUsageError
    );
    expect(() => parseCliArguments(['--json', '--epsil'])).toThrow(
      CliUsageError
    );
    expect(() => parseCliArguments(['--latex', '--json'])).toThrow(
      CliUsageError
    );
    expect(() => parseCliArguments(['--time-limit', '-1'])).toThrow(
      CliUsageError
    );
  });

  test('parses the diagnostics format', () => {
    expect(parseCliArguments([], {}).diagnosticsFormat).toBe('text');
    expect(
      parseCliArguments(['--diagnostics', 'json'], {}).diagnosticsFormat
    ).toBe('json');
    expect(() => parseCliArguments(['--diagnostics', 'yaml'], {})).toThrow(
      CliUsageError
    );
  });

  test('parses check and doc subcommand options', () => {
    expect(parseCheckArguments(['-e', '1 + 2', '--json'], {})).toMatchObject({
      eval: '1 + 2',
      json: true,
    });
    expect(() => parseCheckArguments(['-e', '1', 'a.epsil'], {})).toThrow(
      CliUsageError
    );

    expect(
      parseDocArguments(['greatest', 'common', 'divisor', '--limit', '3'])
    ).toEqual({ query: 'greatest common divisor', json: false, limit: 3 });
    expect(() => parseDocArguments([])).toThrow(CliUsageError);
    expect(() => parseDocArguments(['Sin', '--limit', '0'])).toThrow(
      CliUsageError
    );
  });
});

describe('Epsil CLI fancy symbols', () => {
  test('--fancy-symbols writes the Unicode notations', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(['--epsil', '--fancy-symbols', '-e', 'Sqrt(3) + x^2'], io)
    ).toBe(0);
    // Fancy-symbol mode spaces infix operators with U+205F.
    expect(stdout()).toBe('x²\u205f+\u205f√3\n');
  });

  test('--epsil alone writes the ASCII spellings', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['--epsil', '-e', 'Sqrt(3) + x^2'], io)).toBe(0);
    expect(stdout()).toBe('x ^ 2 + sqrt(3)\n');
  });
});

describe('Epsil CLI value output', () => {
  // The value mode writes a symbol as Epsil writes it, so a boolean, an
  // absence marker or a symbol does not look like a string.
  test.each([
    ['congruent(26, 11, 5)', 'true'],
    ['[congruent(26, 11, 5), 1 == 2]', '[true,false]'],
    ['let a = 3; [a, x, "s", 1 == 1]', '[3,x,"s",true]'],
    ['[12, nothing, missing]', '[12,nothing,missing]'],
    ['quotientRing(Integers, 3)', 'QuotientRing(integers, 3)'],
    ['a1 && b', 'a1 and b'],
    ['"True"', '"True"'],
    ['`if`', '`if`'],
    ['let integers = 2; Integers', 'Integers'],
    [
      'type P = object{flag: boolean, n: integer}\nlet p = P(flag: 1 == 1, n: 2)\np',
      'P(flag: true, n: 2)',
    ],
    // An absolute value, a norm and a root are calls that Epsil reads back,
    // not `|a|`, `||M||` or `root(3)(2)`.
    ['abs(a)', 'abs(a)'],
    ['abs(x + y*i)', 'abs(x + i * y)'],
    ['norm([a, b])', 'sqrt(abs(a)^2 + abs(b)^2)'],
    ['norm([[1, 2], [3, 4]], 3)', 'norm([[1,2],[3,4]], 3)'],
    ['root(2, 3)', 'root(2, 3)'],
    ['let abs = 3; Abs(a)', 'Abs(a)'],
    // An imaginary number with a fractional part has its denominator last, or
    // an explicit product: Epsil reads `sqrt(3)/2i` as `sqrt(3)/(2i)`.
    ['sqrt(3)/2 * i', 'sqrt(3)/2 * i'],
    ['0 - sqrt(3)/2 * i', '-sqrt(3)/2 * i'],
    ['x/2 * i', 'i/2 * x'],
    ['1 - 3/2 * i', '(1 - 3i/2)'],
    ['x^(3/2 * i)', 'x^(3i/2)'],
    ['exp(i * pi / 3)', '1/2 + sqrt(3)/2 * i'],
    ['1 + 2*i', '(1 + 2i)'],
    ['1.5 * i', '1.5i'],
    // The same for a fraction before a radical: Epsil reads `3/2sqrt(2)` as
    // `3/(2sqrt(2))`.
    ['3/sqrt(2)', '3sqrt(2)/2'],
    ['3/sqrt(2) * i', '3sqrt(2)/2 * i'],
    ['x / (sqrt(3)/2 * i)', '-2sqrt(3)/3 * i * x'],
    ['2*sqrt(3)', '2sqrt(3)'],
    // Epsil does not read `sqrt(2)i`.
    ['2*sqrt(-2)', '2sqrt(2) * i'],
    ['1 + sqrt(-2)', '1 + sqrt(2) * i'],
    ['10000000000000000000000000/7*sqrt(2)', '1e+25sqrt(2)/7'],
    ['i', 'i'],
    ['1 + 2.5*i', '(1 + 2.5i)'],
  ])('%s', async (source, expected) => {
    const { io, stdout } = makeIo();
    expect(await main(['-e', source], io)).toBe(0);
    expect(stdout()).toBe(`${expected}\n`);
  });

  // The printed text of an absolute value, a norm, a root and an imaginary
  // number reads back as the same value.
  test.each([
    '#"{name}"#',
    '{color: "red", nested: {label: #"{value}"#}}',
    'abs(a)',
    'abs(x + y*i)',
    'norm([a, b])',
    'norm([[1, 2], [3, 4]], 3)',
    'sum(f(k), (k, 1, n))',
    'product(f(k), (k, 1, n))',
    'Hold(integrate(f(x), (x, 0, 1)))',
    'limit(f(x)/g(x), x, oo)',
    'root(2, 3)',
    'sqrt(3)/2 * i',
    '-sqrt(3)/2 * i',
    'x/2 * i',
    '1 - 3/2 * i',
    '3/2 * i - 1',
    'x^(3/2 * i)',
    '[1/2 * i, 1]',
    'exp(i * pi / 3)',
    '3/sqrt(2)',
    '0 - 3/sqrt(2)',
    '3/sqrt(2) * i',
    '1 + 3/sqrt(2) * i',
    'x / (sqrt(3)/2 * i)',
    'x^(3/sqrt(2))',
    '2*sqrt(-2)',
    '1 + sqrt(-2)',
    '10000000000000000000000000/7*sqrt(2)',
  ])('%s reads back', (source) => {
    const session = makeEpsilSession(0);
    const value = session.evaluate(source).value;
    const printed = epsilValueText(value);
    const again = makeEpsilSession(0).evaluate(printed);
    expect(again.diagnostics).toEqual([]);
    expect(again.value.json).toEqual(value.json);
  });
});

// CE-4639: `i`, `e` and `pi` name a constant in the printed text only where the
// program gives the name no other meaning.
describe('Epsil CLI value text where the program binds the name of a constant', () => {
  test.each([
    ['let i = 2; sqrt(-4)', 'complex(0, 2)'],
    ['let i = 2; sqrt(-1)/10', 'complex(0, 1/10)'],
    ['let i = 2; 1 + 2.5*sqrt(-1)', 'complex(1, 2.5)'],
    ['let i = 2; sqrt(-3)/2', 'complex(0, sqrt(3)/2)'],
    ['let i = 2; x^sqrt(-9)', 'x^(complex(0, 3))'],
    ['let i = 2; 3 * (2*sqrt(-1))^x', '3complex(0, 2)^x'],
    [
      'let i = 2; [sqrt(-1), {a: sqrt(-4)}]',
      '[complex(0, 1),{"a": complex(0, 2)}]',
    ],
    ['let i = 2; Hold(ImaginaryUnit * x)', 'Hold(imaginaryUnit * x)'],
    ['let i: integer; sqrt(-4)', 'complex(0, 2)'],
    ['let i = 2; let complex = 3; sqrt(-4)', 'Complex(0, 2)'],
    // The name is a parameter of the value
    ['i => i * sqrt(-4)', '(i) => complex(0, 2) * i'],
    ['e => e * exp(x)', '(e) => e * exponentialE^x'],
    ['let e = 3; exp(x)', 'exponentialE^x'],
    ['let pi = 3; Pi * x', 'Pi * x'],
    // The long name is a parameter too
    [
      '(i, complex) => i * complex * sqrt(-4)',
      '(i, complex) => Complex(0, 2) * i * complex',
    ],
    [
      '(e, exponentialE) => e * exponentialE * exp(x)',
      '(e, exponentialE) => ExponentialE^x * e * exponentialE',
    ],
    ['let varphi = 3; phiSymbol + 1', 'phiSymbol + 1'],
    // The name has no meaning of the program after the loop
    ['for i in 1..3 { i }; sqrt(-4)', '2i'],
    ['let k = 2; sqrt(-4) * exp(Pi * x)', '2i * e^(pi * x)'],
  ])('%s', (source, expected) => {
    const session = makeEpsilSession(0);
    const { value, diagnostics } = session.evaluate(source);
    expect(diagnostics).toEqual([]);
    const printed = epsilValueText(value);
    expect(printed).toBe(expected);
    // The next input of the same session reads the text as the value.
    const again = session.evaluate(printed);
    expect(again.diagnostics).toEqual([]);
    expect(again.value.json).toEqual(value.json);
  });

  test('the cells of an array', () => {
    const session = makeEpsilSession(0);
    const source = 'let e = 3; arrayFrom([exp(x), true], "any")';
    const printed = epsilValueText(session.evaluate(source).value);
    expect(printed).toBe('arrayFrom([exponentialE^x, true], "any")');
    expect(epsilValueText(session.evaluate(printed).value)).toBe(printed);
  });

  test('a complex number of N(x, n) keeps its n digits', () => {
    const session = makeEpsilSession(0);
    const source = 'N(complex(1/3, 1/7), 40)';
    const digits = /\d+\.\d+/g;
    const plain = epsilValueText(session.evaluate(source).value);
    session.evaluate('let i = 2');
    const call = epsilValueText(session.evaluate(source).value);
    expect(call).toMatch(/^complex\(0\.3{40}, 0\.142857\d+\)$/);
    expect(call.match(digits)).toEqual(plain.match(digits));
  });
});

// CE-5057: the text of a call has the short name of a library function only
// where the program gives that name no other meaning.
describe('Epsil CLI value text where the program binds the name of a function', () => {
  test.each([
    ['type Limit = tuple<lo: number, hi: number>; Limit(1, 2)', 'Limit(1, 2)'],
    ['sum(f(k, true), (k, 1, n))', 'sum(f(k, true), Limits(k, 1, n))'],
    ['let max = 3; Max(x, y)', 'Max(x, y)'],
    ['let ln = 2; D(2^x, x)', 'Ln(2) * 2^x'],
    ['let sqrt = 3; 8^(1/2)', '2Sqrt(2)'],
    ['sin => sin * Sin(x)', '(sin) => sin * Sin(x)'],
    ['function max(a, b) { a + b }; Max(x, y)', 'Max(x, y)'],
    ['let max: integer; Max(x, y)', 'Max(x, y)'],
    ['let sin = 2; [{a: Sin(x)}, Sin(x)^2]', '[{"a": Sin(x)},Sin(x)^2]'],
    // Each text that has a square root
    ['let sqrt = 3; x^(1/2)', 'Sqrt(x)'],
    ['let sqrt = 3; x^(-1/2)', '1 / Sqrt(x)'],
    ['let sqrt = 3; 1 + Sqrt(-3)/2', '1 + Sqrt(3)/2 * i'],
    ['let sqrt = 3; let i = 2; Sqrt(-3)/2', 'complex(0, Sqrt(3)/2)'],
    ['let sqrt = 3; 3 * Sqrt(2)^x', '3Sqrt(2)^x'],
    ['let sqrt = 3; Quantity(2, Sqrt(Hz))', 'quantity(2, Sqrt(Hz))'],
    ['let sqrt = 3; ["sqrt(2)", Sqrt(2)]', '["sqrt(2)",Sqrt(2)]'],
    // The other calls that the text has
    ['let root = 3; Quantity(2, Root(Hz, 3))', 'quantity(2, Root(Hz, 3))'],
    ['let quantity = 3; Quantity(1/3, m)', 'Quantity(1/3, m)'],
    ['let arrayFrom = 3; ArrayFrom([1, 2], "any")', 'ArrayFrom([1, 2], "any")'],
    // The program binds the MathJSON name too, or only the MathJSON name
    ['let max = 3; let Max = 4; std::max(x, y)', 'std::max(x, y)'],
    ['let max = 3; let Max = 4; Hold(std::max(x, y))', 'Hold(std::max(x, y))'],
    ['let sqrt = 3; let Sqrt = 4; x * 8^(1/2)', '2std::sqrt(2) * x'],
    ['let Max = 4; std::max(x, y)', 'max(x, y)'],
    [
      'let QuotientRing = 3; std::QuotientRing(integers, 3)',
      'quotientRing(integers, 3)',
    ],
    // A parameter with a MathJSON name
    ['Max => Max + 1', '(Max) => Max + 1'],
    [
      '(sqrt, Sqrt) => sqrt * Sqrt * 8^(1/2)',
      '(sqrt, Sqrt) => 2std::sqrt(2) * sqrt * Sqrt',
    ],
    // `lub` is not a name of Epsil for `Lub`
    ['Hold(Lub(x, y))', 'Hold(Lub(x, y))'],
    // The program does not bind the short name
    ['Max(x, y)', 'max(x, y)'],
    ['8^(1/2)', '2sqrt(2)'],
    ['let k = 2; D(2^x, x)', 'ln(2) * 2^x'],
    ['for max in 1..3 { max }; Max(x, y)', 'max(x, y)'],
    ['function Foo(a) { a }; Hold(Foo(x))', 'Hold(Foo(x))'],
  ])('%s', (source, expected) => {
    const session = makeEpsilSession(0);
    const { value } = session.evaluate(source);
    const printed = epsilValueText(value);
    expect(printed).toBe(expected);
    // The next input of the same session reads the text as the value.
    const again = session.evaluate(printed);
    expect(again.diagnostics).toEqual([]);
    expect(again.value.json).toEqual(value.json);
  });
});

describe('Epsil CLI value text of a symbol named after an object member', () => {
  test.each(['constructor', 'toString', 'valueOf'])('%s', (name) => {
    const session = makeEpsilSession(0);
    const value = session.evaluate('true').value.engine.symbol(name);
    expect(epsilValueText(value)).toBe(name);
  });
});

describe('Epsil CLI LaTeX', () => {
  test('parses the LaTeX input and output options', () => {
    expect(parseCliArguments(['--latex'], {})).toMatchObject({
      outputMode: 'latex',
      inputFormat: 'epsil',
    });
    expect(parseCliArguments(['--from', 'latex'], {}).inputFormat).toBe(
      'latex'
    );
    expect(parseCliArguments(['--from', 'epsil'], {}).inputFormat).toBe(
      'epsil'
    );
    expect(() => parseCliArguments(['--from', 'tex'], {})).toThrow(
      CliUsageError
    );
  });

  test('--latex writes the result as LaTeX', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['--latex', '-e', 'Sqrt(8) / 2'], io)).toBe(0);
    expect(stdout()).toBe('\\sqrt{2}\n');
  });

  test('an island reads a variable before a parenthesis as a factor (CE-3704)', () => {
    const source = 'let A = 2\nlet sigma = 5\n$\\sigma A (2+1)$';
    const { value, diagnostics } = makeEpsilSession(0).evaluate(source);
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('30');
    expect(checkSource(source).diagnostics).toEqual([]);
  });

  test('--from latex evaluates a LaTeX expression', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(['--from', 'latex', '-e', '\\int_0^1 x^2\\,dx'], io)
    ).toBe(0);
    expect(stdout()).toBe('1/3\n');
  });

  test('--from latex combines with every output mode', async () => {
    const latex = makeIo();
    expect(
      await main(
        ['--from', 'latex', '--latex', '-e', '\\frac{1}{2}+\\frac{1}{3}'],
        latex.io
      )
    ).toBe(0);
    expect(latex.stdout()).toBe('\\frac{5}{6}\n');

    const json = makeIo();
    expect(
      await main(['--from', 'latex', '--json', '-e', '\\sqrt{8}'], json.io)
    ).toBe(0);
    expect(JSON.parse(json.stdout())).toEqual(['Multiply', 2, ['Sqrt', 2]]);
  });

  test('--json keeps a lazy element of a list literal nested', async () => {
    // The `--json` output materializes the value. A lazy element (here a
    // `Map`) is ONE element of the list, so it must become a nested list,
    // not be spliced into the outer list.
    const cases: [string, unknown][] = [
      ['let xs = [1, 2]\n[map(x => x + 1, xs)]', ['List', ['List', 2, 3]]],
      [
        'let xs = [1, 2]\n[[0], ...[map(x => x + 1, xs)]]',
        ['List', ['List', 0], ['List', 2, 3]],
      ],
      ['[Range(1, 3), 4]', ['List', ['List', 1, 2, 3], 4]],
    ];
    for (const [source, expected] of cases) {
      const { io, stdout, stderr } = makeIo();
      expect(await main(['--json', '-e', source], io)).toBe(0);
      expect(stderr()).toBe('');
      expect(JSON.parse(stdout())).toEqual(expected);
    }
  });

  test('reports a LaTeX parse error, quoting the LaTeX', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(await main(['--from', 'latex', '-e', '1+'], io)).toBe(1);
    expect(stdout()).toBe('');
    expect(stderr()).toContain('Unexpected operator at `+`');
  });
});

describe('Epsil CLI check command', () => {
  test('exits 0 and prints nothing for a well-formed program', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(await main(['check', '-e', 'let x = 5\nx + 1'], io)).toBe(0);
    expect(stdout()).toBe('');
    expect(stderr()).toBe('');
  });

  test('reports syntax errors without evaluating', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['check', '-e', '1 +'], io)).toBe(1);
    expect(stderr()).toContain('Unexpected symbol `+`');
  });

  test('emits a JSON envelope with locations and fix-its', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['check', '-e', 'a+ b', '--json'], io)).toBe(0);
    const envelope = JSON.parse(stdout());
    expect(envelope.ok).toBe(true);
    expect(envelope.diagnostics).toHaveLength(1);
    expect(envelope.diagnostics[0]).toMatchObject({
      severity: 'warning',
      code: 'asymmetric-operator-whitespace',
      line: 1,
      fixits: [{ start: 1, end: 2, value: ' + ' }],
    });
  });

  test('the message of parallel-accumulator-read', async () => {
    const { io, stdout } = makeIo();
    await main(
      [
        'check',
        '-e',
        'let s = 0\nparallel for k in 1..3 { s += s + k }',
        '--json',
      ],
      io
    );
    const envelope = JSON.parse(stdout());
    expect(
      envelope.diagnostics
        .filter((d: { code: string }) => d.code === 'parallel-accumulator-read')
        .map((d: { message: string }) => d.message)
    ).toEqual([
      'The body of a `parallel for` loop changes `s` with `+=`, so it cannot read `s`: its value depends on the order of the passes',
    ]);
  });

  // A read of an accumulator through a called function is not reported by
  // `check`: its value is unspecified.
  test('a call of a function of the program in a parallel loop has no diagnostic', async () => {
    const { io, stdout } = makeIo();
    await main(
      [
        'check',
        '-e',
        'let s = 0\nfunction total() { s }\nparallel for k in 1..3 { s += total() + k }',
        '--json',
      ],
      io
    );
    expect(JSON.parse(stdout()).diagnostics).toEqual([]);
  });

  test('reports error diagnostics in the JSON envelope', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['check', '-e', '1 @ 2', '--json'], io)).toBe(1);
    const envelope = JSON.parse(stdout());
    expect(envelope.ok).toBe(false);
    expect(envelope.diagnostics[0].severity).toBe('error');
    expect(typeof envelope.diagnostics[0].message).toBe('string');
  });
});

describe('Epsil CLI check --effects', () => {
  const PROGRAM = [
    'function f(x) { Print(x); x + 1 }',
    'function g(x) pure { x * 2 }',
    'function h(x) { f(x) + Random() }',
    'let k = x => Random() + x',
    'square(n) = n^2',
    'const c = 3',
    'function f(x: string) { x }',
  ].join('\n');

  test('prints one line per top-level function, on standard output', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(await main(['check', '--effects', '-e', PROGRAM], io)).toBe(0);
    expect(stderr()).toBe('');
    expect(stdout()).toBe(
      [
        // The second clause of `f` (line 7) joins the first: one entry, the
        // union of both clauses' effects, at the first definition's line.
        'f (line 1): console',
        'g (line 2): pure (declared)',
        'h (line 3): console, random',
        'k (line 4): random',
        'square (line 5): pure',
        '',
      ].join('\n')
    );
  });

  test('a program with no function definitions says so', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(['check', '--effects', '-e', 'let x = 5\nx + 1'], io)
    ).toBe(0);
    expect(stdout()).toBe('No top-level function definitions.\n');
  });

  test('joins the JSON envelope with offsets and the declared flag', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(['check', '--effects', '--json', '-e', PROGRAM], io)
    ).toBe(0);
    const envelope = JSON.parse(stdout());
    expect(envelope.ok).toBe(true);
    expect(envelope.effects).toHaveLength(5);
    expect(envelope.effects[0]).toMatchObject({
      name: 'f',
      effects: ['console'],
      declared: false,
      start: 9,
      end: 10,
      line: 1,
      column: 10,
    });
    expect(envelope.effects[1]).toMatchObject({
      name: 'g',
      effects: [],
      declared: true,
    });
  });

  test('a call to an unknown function makes the effects `any`', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(
        ['check', '--effects', '-e', 'function u(x) { Mystery(x) }'],
        io
      )
    ).toBe(0);
    expect(stdout()).toBe('u (line 1): any\n');
  });

  test('a call of a function taken from a list has the effects its type states, or `any` (CE-1106)', async () => {
    const { io, stdout } = makeIo();
    const program = [
      'let fs = [() => print(1)]',
      'let gs: list<() pure -> number> = [() => 1]',
      'let hs: list<() random -> number> = [() => random()]',
      'function g() { fs[1]() }',
      'function h() { let f = fs[1]; f() }',
      'function k() { gs[1]() }',
      'function m() { hs[1]() }',
    ].join('\n');
    expect(await main(['check', '--effects', '-e', program], io)).toBe(0);
    expect(stdout()).toBe(
      [
        'g (line 4): any',
        'h (line 5): any',
        'k (line 6): pure',
        'm (line 7): random',
        '',
      ].join('\n')
    );
  });

  test('a `parallel for` that calls a function taken from a list is refused (CE-1106)', async () => {
    const { io, stderr } = makeIo();
    const program = [
      'let fs = [() => print(1)]',
      'parallel for i in 1..3 { fs[1]() }',
    ].join('\n');
    expect(await main(['check', '-e', program], io)).toBe(1);
    expect(stderr()).toContain(
      'The body of a parallel loop can have only the `random` effect'
    );
  });

  test('in a `parallel for`, a parameter called by its name stays `pure`, an element of it is `any` (CE-1106)', async () => {
    const byName = makeIo();
    expect(
      await main(
        ['check', '-e', 'function run(fs) { parallel for f in fs { f() } }'],
        byName.io
      )
    ).toBe(0);
    const element = makeIo();
    expect(
      await main(
        [
          'check',
          '-e',
          'function run(fs) { parallel for i in 1..2 { fs[i]() } }',
        ],
        element.io
      )
    ).toBe(1);
    expect(element.stderr()).toContain('and this body has: any');
  });

  test('the effects of the expression that gives the callee count (CE-1106)', async () => {
    const { io, stdout } = makeIo();
    const program = [
      'let gs: list<() pure -> number> = [() => 1]',
      'function pick() { print(0); 1 }',
      'function g() { gs[pick()]() }',
      'function h() { pick()() }',
    ].join('\n');
    expect(await main(['check', '--effects', '-e', program], io)).toBe(0);
    expect(stdout()).toBe(
      [
        'pick (line 2): console',
        'g (line 3): console',
        'h (line 4): any',
        '',
      ].join('\n')
    );
  });

  test('only the declared type of an index read of a name states the effects of a callee (CE-1106)', async () => {
    // The type of `[gs[1], fs[1]]` and of the `if` is the type of `gs[1]`
    // alone, so it is not a contract for the function that the call runs.
    const { io, stdout } = makeIo();
    const program = [
      'let gs: list<() pure -> number> = [() => 1]',
      'let ms: list<list<() random -> number>> = [[() => random()]]',
      'let fs = [() => print(1)]',
      'function a(c: boolean) { (if c { gs[1] } else { fs[1] })() }',
      'function b() { [gs[1], fs[1]][2]() }',
      'function d() { ms[1][1]() }',
      'function p(xs: list<() random -> number>) { xs[1]() }',
    ].join('\n');
    expect(await main(['check', '--effects', '-e', program], io)).toBe(0);
    expect(stdout()).toBe(
      [
        'a (line 4): any',
        'b (line 5): any',
        'd (line 6): random',
        'p (line 7): random',
        '',
      ].join('\n')
    );
  });

  test('in a `parallel for`, a loop variable over a list takes the effects of its element type (CE-1106)', async () => {
    // `gs[i]()` in the body is `any`: the check reads the body before its
    // names have types. A loop variable over the list has the element type.
    for (const [program, code] of [
      [
        'function run(gs: list<() pure -> number>) { parallel for g in gs { g() } }',
        0,
      ],
      [
        'function run(gs: list<() pure -> number>) { parallel for i in 1..2 { gs[i]() } }',
        1,
      ],
    ] as const) {
      const { io } = makeIo();
      expect(await main(['check', '-e', program], io)).toBe(code);
    }
  });

  test('a parse error skips the report: `null` in JSON, nothing in text', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(
        ['check', '--effects', '--json', '-e', 'function f(x) { x +'],
        io
      )
    ).toBe(1);
    expect(JSON.parse(stdout()).effects).toBeNull();
    const text = makeIo();
    expect(
      await main(['check', '--effects', '-e', 'function f(x) { x +'], text.io)
    ).toBe(1);
    expect(text.stdout()).toBe('');
  });

  test('an annotated let: an effect specifier on the annotation is a declared contract; a bare arrow declares none', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(
        [
          'check',
          '--effects',
          '-e',
          'let f: (number) random -> number = x => Random() * x\nconst g: (number) -> number = x => x',
        ],
        io
      )
    ).toBe(0);
    // `(number) -> number` states a type, not an effect contract: the
    // effects stay inferred (an unstated specifier is "unstated", not "pure").
    expect(stdout()).toBe('f (line 1): random (declared)\ng (line 2): pure\n');
  });

  test("a grouped return type is not the function's own contract", async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(
        [
          'check',
          '--effects',
          '-e',
          'function make() -> ((number) random -> number) { x => Random() * x }',
        ],
        io
      )
    ).toBe(0);
    expect(stdout()).toBe('make (line 1): pure\n');
  });

  test('a declared contract on one clause marks the whole multi-clause entry', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(
        [
          'check',
          '--effects',
          '-e',
          'function p(x: integer) pure { x }\nfunction p(x: string) { x }',
        ],
        io
      )
    ).toBe(0);
    expect(stdout()).toBe('p (line 1): pure (declared)\n');
  });

  test('without the option nothing is reported', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['check', '--json', '-e', PROGRAM], io)).toBe(0);
    expect(JSON.parse(stdout()).effects).toBeUndefined();
  });

  // CE-2724: the check runs before the program, so a variable of a
  // top-level `let` has no value yet. A call of it is read from the literal
  // that the program gives the variable, as for the local of a block.
  describe('a call of a function that a top-level `let` holds (CE-2724)', () => {
    const codes = (source: string, ce?: ComputeEngine): string[] =>
      checkSource(source, undefined, { engine: ce }).diagnostics.map((d) =>
        String(d.message[3] ?? d.message[0])
      );

    test('a `parallel for` that calls a function that prints is refused', () => {
      expect(
        codes('let f = () => print(1)\nparallel for i in 1..2 { f() }')
      ).toEqual(['parallel-effect']);
      expect(
        codes('const f = () => print(1)\nparallel for i in 1..2 { f() }')
      ).toEqual(['parallel-effect']);
      expect(
        codes(
          'let f = () => print(1)\nfunction g() { f() }\nparallel for i in 1..2 { g() }'
        )
      ).toEqual(['parallel-effect']);
    });

    test('a function that calls it has its effects', async () => {
      const { io, stdout } = makeIo();
      const program = 'let f = () => print(1)\nfunction g() { f() }';
      expect(await main(['check', '--effects', '-e', program], io)).toBe(0);
      expect(stdout()).toBe('f (line 1): console\ng (line 2): console\n');
    });

    test('a pure function, a function that draws, and a typed index read are accepted', () => {
      expect(
        codes('let f = (x) => 2x\nparallel for i in 1..2 { f(i) }')
      ).toEqual([]);
      expect(
        codes(
          'let f = () => random()\nlet s = 0\nparallel for i in 1..3 { s += f() }'
        )
      ).toEqual([]);
      expect(
        codes(
          'let fs: list<() pure -> number> = [() => 1]\nlet f = () => fs[1]()\nparallel for i in 1..2 { f() }'
        )
      ).toEqual([]);
    });

    test('a variable that the program assigns twice keeps the optimistic reading', () => {
      expect(
        codes(
          'let f = () => print(1)\nf = () => 2\nparallel for i in 1..2 { f() }'
        )
      ).toEqual([]);
    });

    test('the program runs as before', () => {
      const r = executeEpsil(
        new ComputeEngine(),
        'let f = (x) => 2x\nlet s = 0\nparallel for i in 1..3 { s += f(i) }\ns'
      );
      expect(r.diagnostics).toEqual([]);
      expect(r.value.toString()).toBe('12');
    });

    test('after a run, a later program reads the value of the variable', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let f = () => 2');
      expect(codes('parallel for i in 1..2 { f() }', ce)).toEqual([]);
      executeEpsil(ce, 'f = () => print(1)');
      expect(codes('parallel for i in 1..2 { f() }', ce)).toEqual([
        'parallel-effect',
      ]);
    });

    test('a value cleared by the host is not read from the program again', () => {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'let f = () => print(1)');
      ce.assign('f', undefined);
      expect(codes('parallel for i in 1..2 { f() }', ce)).toEqual([]);
    });

    test('a program that has not run: `withValues` keeps the literal, a write of no value ends it', () => {
      const ce = new ComputeEngine();
      const program = ce.box([
        'Program',
        ['Declare', 'f', ['Function', ['Print', 1]]],
      ]);
      const loop = 'parallel for i in 1..2 { f() }';
      expect(codes(loop, ce)).toEqual(['parallel-effect']);
      ce.withValues({ f: undefined }, () => program.evaluate());
      expect(codes(loop, ce)).toEqual(['parallel-effect']);
      ce.assign('f', undefined);
      expect(codes(loop, ce)).toEqual([]);
    });
  });
});

describe('Epsil CLI check: canonicalization-time type errors', () => {
  test('reports a static type error, anchored to its statement', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['check', '-e', '"a" + 1'], io)).toBe(1);
    expect(stderr()).toContain(
      // The text does not quote the source: the block below it shows it.
      'error: Expected `number`, got `string`\n'
    );
    expect(stderr()).toContain('--> 1:1');
  });

  test('anchors to the offending operand of a multi-statement program', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(['check', '-e', 'let x = 5\nx + "a"', '--json'], io)
    ).toBe(1);
    const envelope = JSON.parse(stdout());
    expect(envelope.ok).toBe(false);
    expect(envelope.diagnostics).toHaveLength(1);
    // The `"a"` on line 2, not the statement that contains it: the error's
    // position in the canonical tree names the call it belongs to, which is
    // matched back onto the source (see `locateError`).
    expect(envelope.diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'static-type-error',
      line: 2,
      column: 5,
      start: 14,
      end: 17,
    });
    // The text does not name the operand or the call: the range does. The
    // arguments keep the CALL that failed — here the whole statement, since
    // `x + "a"` is the call.
    expect(envelope.diagnostics[0].message).toBe(
      'Expected `number`, got `string`'
    );
    expect(envelope.diagnostics[0].args[1]).toBe('x + "a"');
  });

  test('reports one diagnostic per problem, not per cascade', async () => {
    // The error is embedded deep in a larger expression, and the same
    // mistake appears twice in the second statement.
    const { io, stdout } = makeIo();
    expect(
      await main(
        ['check', '-e', 'Sqrt("a") * 2 + 1\n"b" + 1 + "c"', '--json'],
        io
      )
    ).toBe(1);
    const { diagnostics } = JSON.parse(stdout());
    expect(diagnostics).toHaveLength(2);
    expect(diagnostics.map((x: { line: number }) => x.line)).toEqual([1, 2]);
  });

  test('checks a well-formed program clean', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(
      await main(['check', '-e', 'f(n) = n^2 + 1\nf(3) + Sqrt(2)'], io)
    ).toBe(0);
    expect(stdout()).toBe('');
    expect(stderr()).toBe('');
  });

  test('checks an errors-as-values program clean', async () => {
    // `Error(…)` in the source is a value the program builds, not a
    // canonicalization failure — final, non-final and `let`-bound alike.
    for (const source of [
      'Error("boom")',
      'Error("boom")\n2',
      'let e = Error("boom")\ne',
      'let e = Error(ErrorCode("incompatible-type", "number", "string"))\ne',
    ]) {
      const { io, stdout } = makeIo();
      expect(await main(['check', '-e', source, '--json'], io)).toBe(0);
      const { diagnostics } = JSON.parse(stdout());
      expect(
        diagnostics.filter(
          (x: { code: string }) => x.code === 'static-type-error'
        )
      ).toEqual([]);
    }
  });

  test('a canonicalization error that is not a type error has no label', async () => {
    // The walk collects every canonicalization error, not only type errors.
    // The text has no label; the diagnostic code is `static-type-error`.
    const { io, stderr } = makeIo();
    expect(await main(['check', '-e', 'Sqrt(1, 2, 3)'], io)).toBe(1);
    expect(stderr()).toContain('error: Unexpected argument');
  });

  test('keeps the readable form of a three-operand type error', async () => {
    // `ce.typeError()` mints `["Error", ["ErrorCode", code, expected, actual],
    // where]`: the `where` operand must not crowd out "expected X, got Y".
    const { io, stderr } = makeIo();
    expect(await main(['check', '-e', '1 |> 2'], io)).toBe(1);
    expect(stderr()).toContain('Expected `function`, got `2` at `2`');
  });

  test('skips the canonicalization pass when parsing failed', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['check', '-e', '1 +', '--json'], io)).toBe(1);
    const { diagnostics } = JSON.parse(stdout());
    expect(
      diagnostics.every((x: { code: string }) => x.code !== 'static-type-error')
    ).toBe(true);
  });

  test('does not execute the program it checks', async () => {
    // Nothing here may run: the loop is infinite, the draw would consume
    // randomness, and the `print` call would have to be applied. Boxing
    // canonicalizes all three without evaluating them.
    const source = [
      'let x = RandomInteger(1, 10)',
      'let i = 0',
      'while true { i = i + 1 }',
      'print("hi")',
      'x + i',
    ].join('\n');
    const { io } = makeIo();
    // Returning exit code 0 is the assertion: the source contains
    // `while true { ... }`, so a `check` that EVALUATED instead of only
    // canonicalizing would never return at all. The jest per-test timeout is
    // the backstop for that; elapsed milliseconds would measure the machine.
    expect(await main(['check', '-e', source], io)).toBe(0);
  });
});

describe('Epsil CLI doc command', () => {
  test('shows an exact entry, case-insensitively', async () => {
    for (const name of ['Sin', 'sin']) {
      const { io, stdout } = makeIo();
      expect(await main(['doc', name], io)).toBe(0);
      // Epsil first: headed by the Epsil spelling, the MathJSON name after.
      expect(stdout()).toContain('sin (function)');
      expect(stdout()).toContain('MathJSON: Sin');
      expect(stdout()).toContain('->');
    }
  });

  test('links an entry to the library reference on the documentation site', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['doc', 'sqrt'], io)).toBe(0);
    expect(stdout()).toContain(
      'More: https://epsil.dev/reference/arithmetic/#sqrt'
    );
    const json = makeIo();
    expect(await main(['doc', 'Sqrt', '--json'], json.io)).toBe(0);
    expect(JSON.parse(json.stdout()).matches[0].reference).toBe(
      'https://epsil.dev/reference/arithmetic/#sqrt'
    );
  });

  test('searches by keywords', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['doc', 'greatest', 'common', 'divisor'], io)).toBe(0);
    expect(stdout()).toContain('(function)');
    expect(stdout()).toMatch(/^gcd \(function\)/m);
  });

  test('emits structured JSON matches', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['doc', 'average', '--json'], io)).toBe(0);
    const { query, matches } = JSON.parse(stdout());
    expect(query).toBe('average');
    expect(matches.map((x: { id: string }) => x.id)).toContain('Mean');
    const mean = matches.find((x: { id: string }) => x.id === 'Mean');
    expect(mean.kind).toBe('function');
    expect(typeof mean.signature).toBe('string');
  });

  test('includes the value of constants', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['doc', 'Pi', '--json'], io)).toBe(0);
    const { matches } = JSON.parse(stdout());
    expect(matches[0]).toMatchObject({ id: 'Pi', kind: 'constant' });
    expect(matches[0].value).toContain('3.14159');
  });

  test('exits 1 when nothing matches', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['doc', 'zzzqqq'], io)).toBe(1);
    expect(stderr()).toContain('no documentation matches');
  });
});

describe('Epsil CLI JSON diagnostics for evaluation', () => {
  test('prints the diagnostics of a run as JSON to stderr', async () => {
    const { io, stderr } = makeIo();
    expect(
      await main(
        ['-e', 'let xs = [1, 2, 3]\nxs + "a"\nxs', '--diagnostics', 'json'],
        io
      )
    ).toBe(1);
    const diagnostics = JSON.parse(stderr());
    // The static pass reports the statement (it is rejected at
    // canonicalization time); the run finds the same error at the same place
    // and does not report it a second time.
    expect(diagnostics.map((x: { code: string }) => x.code)).toEqual([
      'static-type-error',
    ]);
    expect(diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'static-type-error',
      line: 2,
    });
  });

  test('reports static type errors before evaluating, and still evaluates', async () => {
    const { io, stdout, stderr } = makeIo();
    // `"a" + 1` is a canonicalization-time type error; the program still runs
    // (errors are values), so the final statement's value is produced.
    expect(
      await main(['-e', '"a" + 1\n2', '--diagnostics', 'json', '--json'], io)
    ).toBe(1);
    const diagnostics = JSON.parse(stderr());
    expect(diagnostics[0]).toMatchObject({
      severity: 'error',
      code: 'static-type-error',
      line: 1,
      column: 1,
    });
    // The run finds the same mistake at the same place (the offending
    // statement is not the final one) and does not report it a second time.
    expect(diagnostics.map((x: { code: string }) => x.code)).toEqual([
      'static-type-error',
    ]);
    // The CLI withholds the value when there are error diagnostics.
    expect(stdout()).toBe('');
  });

  test('a clean program gets no static diagnostics', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(
      await main(['-e', 'let x = 5\nx + 1', '--diagnostics', 'json'], io)
    ).toBe(0);
    expect(stderr()).toBe('');
    expect(stdout()).toBe('6\n');
  });
});

describe('Epsil CLI runtime error reporting', () => {
  test('renders a final-statement error value as an annotated report', async () => {
    const { io, stdout, stderr } = makeIo();
    // The final statement's problem stays in `value` (no diagnostic, by
    // design — errors are values); the CLI renders it as an annotated block
    // on stderr instead of printing a raw `Error(…)` on stdout.
    // (An assignment to a `const` is no longer such a problem: the static
    // check reports it before the program runs.)
    expect(await main(['-e', 'let half = (n) => n / 2\nhalf("ten")'], io)).toBe(
      1
    );
    expect(stdout()).toBe('');
    expect(stderr()).toContain('error: Expected `number`, got `string`');
    expect(stderr()).toContain('--> 2:1');
    expect(stderr()).toContain('2 | half("ten")');
    expect(stderr()).toContain('^^^^^^^^^^^');
  });

  test('anchors the report on the statement that produced the value', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['-e', 'let s: string = "hi"\nLn(s, 2)'], io)).toBe(1);
    // Since the static pre-pass applies declaration type effects
    // (`applyAssignmentTypeEffect`, 2026-08-18), `s: string` is known BEFORE
    // anything runs and the mismatch is a STATIC type error — it used to
    // surface only when the statement executed. The
    // anchoring is unchanged: the offending `s` inside `Ln(s, 2)`, not the
    // statement.
    expect(stderr()).toContain('error: Expected `number`');
    expect(stderr()).toContain('--> 2:4');
    expect(stderr()).toContain('2 | Ln(s, 2)');
  });

  test('machine output modes keep the error value on stdout', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(['-e', 'let half = (n) => n / 2\nhalf("ten")', '--json'], io)
    ).toBe(1);
    expect(JSON.parse(stdout())[0]).toBe('Error');
  });

  test('renders a fixit as a help line', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['-e', '(x) -> x^2'], io)).toBe(1);
    expect(stderr()).toContain('= help: did you mean `(x) => x^2`?');
  });

  test('advertises extended docs with a note footer', async () => {
    const { io, stderr } = makeIo();
    // The footer names the most SPECIFIC code with an entry — the engine's
    // `incompatible-type`, not the `runtime-error` wrapper.
    expect(
      await main(['-e', 'let s = ["a"]\nLength(CharacterFrom(s))'], io)
    ).toBe(1);
    expect(stderr()).toContain(
      '= note: `epsil doc incompatible-type` explains this error'
    );
  });

  test('omits the note footer for codes without an entry', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['-e', '1 +'], io)).toBe(1);
    expect(stderr()).not.toContain('= note:');
  });

  test('serves diagnostic-code documentation through `doc`', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['doc', 'zero-index'], io)).toBe(0);
    expect(stdout()).toContain('zero-index (diagnostic)');
    expect(stdout()).toContain('Indexing is 1-based');

    // JSON mode carries the same explanation, machine-shaped.
    const json = makeIo();
    expect(await main(['doc', 'zero-index', '--json'], json.io)).toBe(0);
    expect(JSON.parse(json.stdout())).toMatchObject({ code: 'zero-index' });
  });

  test('a word that is a member of a plain object is not a diagnostic code', async () => {
    const { io, stdout } = makeIo();
    await main(['doc', 'constructor'], io);
    expect(stdout()).not.toContain('(diagnostic)');
  });

  // Two protocols declare `mul`, and `integer` conforms to both (CE-3734).
  const TWO_MUL = [
    'protocol Monoid { function mul(self: Self, other: Self) -> Self }',
    'protocol Scalable { function mul(self: Self, other: Self) -> Self }',
    'type integer is Monoid { function mul(self, other: integer) -> integer { self * other } }',
    'type integer is Scalable { function mul(self, other: integer) -> integer { 2 * self * other } }',
  ];

  test.each([
    ['print(mul(3, 4))', '3, 4'],
    ['let k = 3\nprint(k.mul(4))', 'k, 4'],
  ])(
    'an ambiguous protocol call says what to write: %s',
    async (call, args) => {
      const { io, stderr } = makeIo();
      expect(await main(['-e', [...TWO_MUL, call].join('\n')], io)).toBe(1);
      expect(stderr().split('\n')[0]).toBe(
        'error: `mul` applies to a value of type `integer` through `Monoid(integer)` and `Scalable(integer)`. ' +
          `Write \`Monoid.mul(${args})\` or \`Scalable.mul(${args})\` to name the one you meant.`
      );
      expect(stderr()).toContain(
        '= note: `epsil doc protocol-call-ambiguous` explains this error'
      );
    }
  );

  test('narrows the span to the innermost source-mapped frame', async () => {
    const { io, stderr } = makeIo();
    // The error happens at the `s` inside `CharacterFrom(s)` — the report
    // points there, not at the whole statement. The breadcrumb chain is
    // data-only: the caret says it more clearly, so it is not rendered.
    expect(
      await main(
        [
          '-e',
          'let s = ["a", "b"]\ns |> Map(_ => Length(CharacterFrom(s)), _)',
        ],
        io
      )
    ).toBe(1);
    expect(stderr()).not.toContain('in CharacterFrom argument');
    expect(stderr()).toContain('--> 2:36');
    // A single-character span: one caret, not a statement-wide underline.
    expect(stderr()).toMatch(/\n\s*\| {36}\^\n/);
  });
});

describe('Epsil CLI signature error notes', () => {
  const FOO = 'function foo(x: string, n: integer) { x }\n';
  // A named call is a complete call, so it reports the parameter it leaves
  // out. A positional call with fewer arguments is a partial application.
  const SHORT = 'foo(x: "hello")';
  /** A report with its layout flattened away — notes are wrapped at a column,
   * so a sentence-level assertion must not depend on where the break fell. */
  const prose = (report: string) => report.replaceAll(/\s+/g, ' ');

  test('a positional call with fewer arguments is a partial application (CE-1264)', async () => {
    const { io, stdout } = makeIo();
    expect(await main(['-e', `${FOO}foo("hello")(3)`], io)).toBe(0);
    expect(stdout().trim()).toBe('"hello"');
  });

  test('names the signature and the argument that was not supplied', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['-e', `${FOO}${SHORT}`], io)).toBe(1);
    // The message alone ("a required argument is missing") does not say which
    // argument, or what `foo` takes.
    expect(prose(stderr())).toContain(
      '= note: `foo` has signature `(x: string, n: integer) -> string`; ' +
        'argument 2 (`n: integer`) was not supplied'
    );
  });

  test('wraps a long note without breaking a quoted type in half', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['-e', `${FOO}${SHORT}`], io)).toBe(1);
    // Every line stays within the wrap column, and no line ends or starts
    // inside a backtick-quoted span (each line has an even number of them).
    for (const line of stderr().split('\n')) {
      expect(line.length).toBeLessThanOrEqual(80);
      expect([...line].filter((c) => c === '`').length % 2).toBe(0);
    }
  });

  test('points at the definition with a second annotated block', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['-e', `${FOO}${SHORT}`], io)).toBe(1);
    expect(stderr()).toContain('note: `foo` is defined here');
    // Its own location line, and an excerpt underlining the NAME.
    expect(stderr()).toContain('--> 1:10');
    expect(stderr()).toContain('1 | function foo(x: string, n: integer) { x }');
    expect(stderr()).toMatch(/\n\s*\| {10}\^{3}\n/);
    // The extended-docs footer stays last: it is a footer for the report, not
    // for the definition block.
    expect(stderr().trimEnd()).toMatch(
      /= note: `epsil doc missing` explains this error$/
    );
  });

  test('reports the arity for an extra argument, and the parameter for a type mismatch', async () => {
    const extra = makeIo();
    expect(await main(['-e', `${FOO}foo("a", 1, 2)`], extra.io)).toBe(1);
    expect(prose(extra.stderr())).toContain(
      'it takes 2 arguments, so argument 3 is extra'
    );

    const mismatch = makeIo();
    expect(await main(['-e', `${FOO}foo(1, 2)`], mismatch.io)).toBe(1);
    expect(prose(mismatch.stderr())).toContain('parameter 1 is `x: string`');
  });

  test('lists every arm of an overload set', async () => {
    const { io, stderr } = makeIo();
    expect(
      await main(
        ['-e', 'function fib(0) { 0 }\nfunction fib(n: integer) { n }\nfib()'],
        io
      )
    ).toBe(1);
    // The breadcrumb does not say which arm was being checked, so all of them
    // are shown — and the synthetic name of a literal-pattern parameter
    // (`literalParam_1`) is not, since the source never wrote it.
    expect(prose(stderr())).toContain('`fib` has 2 overloads: `(0) ->');
    expect(stderr()).not.toContain('literalParam');
  });

  test('explains a builtin, which has a signature but no definition site', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['-e', 'Ln()\n42'], io)).toBe(1);
    // The Phase F carrier is long enough that the note wraps, so the
    // signature is asserted separately from the lead-in.
    expect(stderr()).toContain('`Ln` has signature');
    expect(stderr()).toContain(
      '(complex | infinity, base: (complex | infinity)?) -> complex | infinity'
    );
    expect(stderr()).not.toContain('is defined here');
  });

  test('stays silent when the signature explains nothing', async () => {
    const { io, stderr } = makeIo();
    // `"a" + 1` faults inside `Add`, whose signature is the fully variadic
    // `(value+) -> value`: a note would name an operator the source spells
    // `+` and then explain nothing about it.
    expect(await main(['-e', '"a" + 1\n2'], io)).toBe(1);
    expect(stderr()).not.toContain('has signature');
  });

  test('carries the notes, and the definition location, into JSON diagnostics', async () => {
    const { io, stderr } = makeIo();
    expect(
      await main(['-e', `${FOO}${SHORT}\n42`, '--diagnostics', 'json'], io)
    ).toBe(1);
    // The static check reports the call, and the run does not report it a
    // second time.
    const report = JSON.parse(stderr()).find(
      (x: { code: string }) => x.code === 'static-type-error'
    );
    expect(report.notes[0].message).toContain('has signature');
    // A note pointing at a second place carries that place, machine-readable.
    expect(report.notes[1]).toMatchObject({
      message: '`foo` is defined here',
      line: 1,
      column: 10,
    });
    // A prose note carries no location.
    expect(report.notes[0].line).toBeUndefined();
  });

  test('underlines the argument, not the definition that contains it', async () => {
    const { io, stdout } = makeIo();
    const source = [
      'const digits = "0123456789"',
      'function parseDigits(cs, i, acc) {',
      '  if i <= Length(cs) {',
      '    parseDigits(cs, i + 1, IndexOf(digits, cs[i], 23))',
      '  } else { (acc, i) }',
      '}',
    ].join('\n');
    expect(await main(['check', '-e', source, '--json'], io)).toBe(1);
    const [diagnostic] = JSON.parse(stdout()).diagnostics;

    // The extra argument is `23`, four lines into a function definition.
    // Anchoring on the statement would underline the whole definition.
    expect(source.slice(diagnostic.start, diagnostic.end)).toBe('23');
    expect(diagnostic.line).toBe(4);
    // The text does not quote the source. The arguments hold the CALL that
    // failed, not the definition.
    expect(diagnostic.message).toBe('Unexpected argument');
    expect(diagnostic.args[1]).toBe('indexOf(digits, cs[i], 23)');
  });

  test('checks calls to a function the program itself defines', async () => {
    const { io, stdout } = makeIo();
    // Nothing is evaluated, so this works only because `DefineFunction`
    // installs its clause when it CANONICALIZES: without that the target
    // keeps the top `function` type, which promises no arity, and the call
    // type-checks vacuously.
    const source = `${FOO}${SHORT}`;
    expect(await main(['check', '-e', source, '--json'], io)).toBe(1);
    const [diagnostic] = JSON.parse(stdout()).diagnostics;
    expect(diagnostic.message).toContain('A required argument is missing');
    // And the definition site is reachable from a static diagnostic, which is
    // what makes the "defined here" note appear in an editor.
    expect(diagnostic.notes[1]).toMatchObject({
      message: '`foo` is defined here',
      line: 1,
    });
  });

  test('a multi-clause definition checks against every clause', async () => {
    const { io, stdout, stderr } = makeIo();
    // Each clause installs as it canonicalizes, so the accumulated overload
    // set — not just the first clause — is what a later call is checked
    // against. `fib(10)` matches the third clause and must pass clean.
    expect(
      await main(
        [
          'check',
          '-e',
          'function fib(0) { 0 }\nfunction fib(1) { 1 }\nfunction fib(n: integer) { fib(n-1) + fib(n-2) }\nfib(10)',
        ],
        io
      )
    ).toBe(0);
    expect(stdout()).toBe('');
    expect(stderr()).toBe('');
  });

  test('a definition inside a block does not check calls outside it', async () => {
    const { io, stdout } = makeIo();
    // The definition is scoped to the branch, so the outer `f` is unknown and
    // stays unchecked. Reporting against either branch's signature would be a
    // false positive — the pass is incomplete rather than unsound.
    expect(
      await main(
        [
          'check',
          '-e',
          'if true { function f(x: integer) { x } } else { function f(x: integer, y: integer) { x } }\nf(1)',
          '--json',
        ],
        io
      )
    ).toBe(0);
    expect(JSON.parse(stdout()).diagnostics).toEqual([]);
  });

  test('a generic definition is left unchecked rather than checked wrongly', async () => {
    const { io, stdout } = makeIo();
    // Generic clauses are excluded from the canonicalization-time install
    // (rule G2 makes it non-repeatable), so `id(5)` is simply not checked
    // here. What matters is that nothing is reported: a skipped install must
    // not leave a half-built signature behind.
    expect(
      await main(
        ['check', '-e', 'function id<T>(x: T) -> T { x }\nid(5)', '--json'],
        io
      )
    ).toBe(0);
    expect(JSON.parse(stdout()).diagnostics).toEqual([]);
  });

  test('explains a static-pass signature error too', async () => {
    const { io, stdout } = makeIo();
    // `epsil check` never evaluates, so the note has to come from the
    // canonicalization pass — where the error carries no breadcrumb and its
    // position in the canonical tree names the callee instead.
    expect(await main(['check', '-e', 'Ln()', '--json'], io)).toBe(1);
    expect(JSON.parse(stdout()).diagnostics[0].notes[0].message).toContain(
      '`Ln` has signature'
    );
  });
});

describe('Epsil CLI evaluation', () => {
  test('keeps declarations in one session and resets them on request', () => {
    const session = makeEpsilSession(0);
    expect(session.evaluate('let x = 5').value.toString()).toBe('"Nothing"');
    expect(session.evaluate('x^2').value.toString()).toBe('25');

    session.reset();
    expect(session.evaluate('x^2').value.toString()).toBe('x^2');
  });

  test('formats values in value, Epsil, and MathJSON modes', () => {
    const result = makeEpsilSession(0).evaluate('1/2 + 1');
    expect(formatValue(result, 'value')).toBe('3/2');
    expect(formatValue(result, 'epsil')).toBe('3 / 2');
    expect(JSON.parse(formatValue(result, 'json'))).toEqual(['Rational', 3, 2]);
  });

  test('a Nothing result is not echoed in value mode', () => {
    // A program that ends in a `print(…)` produces Nothing: its own output
    // already went to the console, so echoing the word after it is noise.
    // The machine modes keep the value — their consumers asked for it.
    // The spy keeps the print itself out of the jest run's console.
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const result = makeEpsilSession(0).evaluate('let x = 3\nprint(x)');
      expect(formatValue(result, 'value')).toBe('');
      expect(formatValue(result, 'epsil')).toBe('nothing');
      expect(JSON.parse(formatValue(result, 'json'))).toEqual('Nothing');
      expect(log).toHaveBeenCalledWith('3');
    } finally {
      log.mockRestore();
    }
  });

  test('JSON output materializes finite lazy collections', () => {
    const session = makeEpsilSession(0);
    expect(
      JSON.parse(formatValue(session.evaluate('Range(1, 15)'), 'json'))
    ).toEqual(['List', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]);
    expect(
      JSON.parse(
        formatValue(
          session.evaluate(
            'let xs = []\nfor k in 1..12 { xs = Join(xs, [k]) }\nxs'
          ),
          'json'
        )
      )
    ).toEqual(['List', 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    // Materialization descends into containers.
    expect(
      JSON.parse(
        formatValue(
          session.evaluate('([10,20,30,40] |> Take(_, 3), 1)'),
          'json'
        )
      )
    ).toEqual(['Pair', ['List', 10, 20, 30], 1]);
    // An infinite collection keeps its structural form.
    expect(
      JSON.parse(formatValue(session.evaluate('Range(1, Infinity)'), 'json'))
    ).toEqual(['Range', 1, 'PositiveInfinity']);
  });

  test('formats diagnostics with a location and source excerpt', () => {
    const result = makeEpsilSession(0).evaluate('1 +');
    const output = formatDiagnostics(
      result.diagnostics,
      result.source,
      'example.epsil',
      false
    );
    expect(output).toContain('error: Unexpected symbol `+`');
    expect(output).toContain('--> example.epsil:1:3');
    expect(output).toContain('1 | 1 +');
    expect(hasErrors(result)).toBe(true);
  });
});

describe('Epsil CLI multiline input', () => {
  const session = makeEpsilSession(0);

  test.each([
    'if (true) {',
    '[1, 2',
    '"unfinished',
    '1 +',
    'let a = 1 /* note',
    'f(1 /* note',
    '[1,',
    '[',
    'f(',
    'f(1,',
    'f(\n',
    'for x',
  ])('treats %p as recoverable', (source) => {
    expect(isRecoverable(source, session.parse(source))).toBe(true);
  });

  test('does not continue after an ordinary syntax error', () => {
    const source = '1 @ 2';
    expect(isRecoverable(source, session.parse(source))).toBe(false);
  });

  test.each(['[,', 'f(,', 'for x y'])(
    'does not continue %p, which more text cannot fix',
    (source) => {
      expect(isRecoverable(source, session.parse(source))).toBe(false);
    }
  );
});

describe('Epsil CLI --compile', () => {
  test('parses the option', () => {
    expect(parseCliArguments(['--compile', '-e', '1'], {}).compile).toBe(true);
    expect(parseCliArguments(['-e', '1'], {}).compile).toBe(false);
  });

  test('a compiled number is a float, as compiled arithmetic is', async () => {
    const { io, stdout } = makeIo();
    // The interpreter answers the exact `3`; the generated JavaScript
    // computes a double, and the value says so.
    expect(await main(['--compile', '--json', '-e', '1 + 2'], io)).toBe(0);
    expect(JSON.parse(stdout())).toEqual({ num: '3.0' });
  });

  test('resolves the library spellings', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(await main(['--compile', '-e', 'sqrt(2)'], io)).toBe(0);
    expect(stderr()).toBe('');
    expect(stdout()).toBe('1.4142135623730951\n');
  });

  test('keeps the tuple and list shapes of the program', async () => {
    const { io, stdout } = makeIo();
    expect(
      await main(
        [
          '--compile',
          '--json',
          '-e',
          'let a = 2\n((a, a + 1), [k for k in 1..3])',
        ],
        io
      )
    ).toBe(0);
    expect(JSON.parse(stdout())).toEqual([
      'Pair',
      ['Pair', { num: '2.0' }, { num: '3.0' }],
      ['List', { num: '1.0' }, { num: '2.0' }, { num: '3.0' }],
    ]);
  });

  test('compiles a LaTeX expression with --from latex', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(
      await main(['--compile', '--from', 'latex', '-e', '\\sin(\\pi/2)+1'], io)
    ).toBe(0);
    expect(stderr()).toBe('');
    expect(stdout()).toBe('2\n');
  });

  // A function that reads a variable of the program (CE-3754).
  const F = 'function f(x: real) -> real { x + E }\n';
  test.each([
    // The programs of the issue.
    [
      'const EPS = 1e-4\nfunction f(x: real) -> real { x + EPS }\nf(1.0)\n',
      '1.0001',
    ],
    [
      'let EPS = 1e-4\nfunction f(x: real) -> real { x + EPS }\nf(1.0)\n',
      '1.0001',
    ],
    ['const EPS = 1e-4\nEPS * 2\n', '0.0002'],
    // A table, a boolean, a destructured variable, a computed constant.
    ['const T = [1, 4, 9]\ng(i: integer) = T[i]\ng(2)', '4'],
    ['const B = true\ng(x: real) = if B { x } else { 0 }\ng(3)', '3'],
    [`let (A, E) = (1, 5)\n${F}f(A)`, '6'],
    [`const N = 4\nconst E = N * 2\n${F}f(1)`, '9'],
    // The declaration can follow the function.
    [`${F}const E = 3\nf(1)`, '4'],
    // A call in a function, in a loop and by an operator.
    [`const E = 2\n${F}function g(x: real) -> real { f(x) * E }\ng(1)`, '6'],
    [`const E = 2\n${F}let s = 0\nfor i in 1..3 { s = s + f(i) }\ns`, '12'],
    [`const E = 2\n${F}map(f, [1, 2, 3])`, '[3,4,5]'],
    // A parameter, a local and a loop variable of the same name are other
    // variables, also where the program writes them.
    [`const E = 2\n${F}function g(E: real) -> real { f(E) * E }\ng(10)`, '120'],
    [`const E = 2\n${F}do { let E = 50; f(1) + E }`, '53'],
    [
      `const E = 2\n${F}function g(x: real) -> real { let E = 7; E = E + 1; x + E + f(x) }\ng(1)`,
      '12',
    ],
    [`const E = 2\n${F}let s = 0\nfor E in 1..2 { s = s + f(E) }\ns`, '7'],
    // The function returns the list: a write to the copy leaves it.
    [
      'let T = [1, 2, 3]\ng() = T\nlet a = g()\na[1] = 9\na[1] + 10 * g()[1]',
      '19',
    ],
  ])(
    'a function reads a variable of the program: %j',
    async (source, value) => {
      const interpreted = makeIo();
      expect(await main(['-e', source], interpreted.io)).toBe(0);
      const compiled = makeIo();
      expect(await main(['--compile', '-e', source], compiled.io)).toBe(0);
      expect(compiled.stderr()).toBe('');
      expect(compiled.stdout().trim()).toBe(value);
      expect(interpreted.stdout().trim()).toBe(value);
    }
  );

  // A function that calls a function that is written later (CE-4079).
  const G = 'function g(x: real) -> real { h(x) + 1 }\n';
  const H = 'function h(x: real) -> real { 2 * x }\n';
  test.each([
    // The program of the issue.
    [
      'function g(x: real) -> real { h(x) + 1 }\nfunction h(x: real) -> real { 2 * x }\ng(1)\n',
      '3',
    ],
    // The call of `g` is before the definition of `h`.
    [`${G}let a = g(1)\n${H}a`, '3'],
    // The parameters have no type, and `h` gives a list.
    ['g(x) = h(x)\nh(x) = [x, x + 1]\ng(1)', '[1,2]'],
    // The later function calls a later one, or calls the first.
    ['g(x) = h(x) + h(x + 1)\nh(x) = k(x) * x\nk(x) = x + 3\ng(2)', '28'],
    [
      'function ev(n: integer) -> boolean { if n == 0 { true } else { od(n - 1) } }\nfunction od(n: integer) -> boolean { if n == 0 { false } else { ev(n - 1) } }\nev(7)',
      'false',
    ],
    // The later function reads a variable of the program.
    ['g(x: real) = h(x)\nh(x: real) = x * E\nconst E = 3\ng(5)', '15'],
    // Another binding of the name `h` in the program.
    [`${G}${H}do { let h = 5; g(1) + h }`, '8'],
    // A documentation comment.
    [`/// The first.\n${G}/// Twice x.\n${H}g(1)`, '3'],
    ['do {\n/// Twice x.\nfunction h(x) { 2 * x }\nh(1)\n}', '2'],
  ])(
    'a function is called before the statement that defines it: %j',
    async (source, value) => {
      const interpreted = makeIo();
      expect(await main(['-e', source], interpreted.io)).toBe(0);
      const compiled = makeIo();
      expect(await main(['--compile', '-e', source], compiled.io)).toBe(0);
      expect(compiled.stderr()).toBe('');
      expect(compiled.stdout().trim()).toBe(value);
      expect(interpreted.stdout().trim()).toBe(value);
    }
  );

  test.each([
    // The later function has two clauses.
    'g(x) = h(x) + 1\nh(0) = 5\nh(x) = 2x\ng(0) + g(1)',
    // A hold function receives its argument as written.
    'hold h(e) = e\nh(1 + 1)',
  ])('a definition with no single literal declines: %j', async (source) => {
    const { io, stdout, stderr } = makeIo();
    expect(await main(['--compile', '-e', source], io)).toBe(1);
    expect(stdout()).toBe('');
    expect(stderr()).toContain(
      'a function definition that is not the binding of its calls'
    );
  });

  // Two equal calls can have two values: the compilation gives no value.
  test.each([
    `let E = 2\n${F}let r = f(1)\nE = 5\nr + f(1)`,
    `let E = 2\n${F}let r = f(1)\nif r > 1 { E = 9 }\nr + f(1)`,
    `let E = 2\n${F}let s = 0\nfor i in 1..3 { E = E * 2; s = s + f(1) }\ns`,
    `let E = 2\n${F}let r = f(1)\ndo { let E = do { E = 50; 1 }; E }\nr + f(1)`,
    `let E = 2\n${F}let r = f(1)\nfor E in do { E = 5; [1, 2] } { r }\nr + f(1)`,
  ])(
    'a function that reads a variable written again declines: %j',
    async (source) => {
      const { io, stdout, stderr } = makeIo();
      expect(await main(['--compile', '-e', source], io)).toBe(1);
      expect(stdout()).toBe('');
      expect(stderr()).toContain(
        'a function that reads `E`, a variable that the program assigns after its declaration'
      );
    }
  );

  test('a call before the declaration of the variable that it reads declines', async () => {
    const { io, stderr } = makeIo();
    const source = `${F}f(1)\nconst E = 3\nf(1)`;
    expect(await main(['--compile', '-e', source], io)).toBe(1);
    expect(stderr()).toContain('before the declaration of `E`');
  });

  test('a symbol with no value is an error, not a symbolic result', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(await main(['--compile', '-e', 'x + y'], io)).toBe(1);
    expect(stdout()).toBe('');
    expect(stderr()).toContain(
      'error: Unbound symbol: `x`, `y` have no value; a compiled program cannot keep a symbol symbolic'
    );
  });

  test('reports parse errors and static type errors as the interpreter does', async () => {
    const parse = makeIo();
    expect(await main(['--compile', '-e', '1 +'], parse.io)).toBe(1);
    expect(parse.stderr()).toContain('Unexpected symbol `+`');
    expect(parse.stdout()).toBe('');

    const typed = makeIo();
    expect(
      await main(
        ['--compile', '--diagnostics', 'json', '-e', '"a" + 1\n2'],
        typed.io
      )
    ).toBe(1);
    expect(JSON.parse(typed.stderr())[0]).toMatchObject({
      severity: 'error',
      code: 'static-type-error',
    });
    expect(typed.stdout()).toBe('');
  });

  test('a throw from the generated code is an error value', async () => {
    // An unbounded recursion overflows the JavaScript stack; the throw is
    // reported as the program's error value, not as a crash of the CLI.
    const { io, stdout, stderr } = makeIo();
    expect(
      await main(['--compile', '-e', 'f(n) = f(n + 1) + 1\nf(0)'], io)
    ).toBe(1);
    expect(stdout()).toBe('');
    expect(stderr()).toContain('error: Maximum call stack size exceeded');
  });

  test('is refused when the REPL would start', async () => {
    const { io, stderr } = makeIo();
    (io.stdin as { isTTY?: boolean }).isTTY = true;
    expect(await main(['--compile'], io)).toBe(2);
    expect(stderr()).toContain('The --compile option requires');
  });

  test('an empty program prints nothing', async () => {
    const { io, stdout, stderr } = makeIo();
    expect(await main(['--compile', '-e', '// nothing\n'], io)).toBe(0);
    expect(stdout()).toBe('');
    expect(stderr()).toBe('');
  });

  // The deadline covers parsing and compiling (an antiderivative search can
  // take long); the generated code itself runs to completion, since it
  // carries no deadline checks.
  test('a timeout is the same error value as on the interpreted route', async () => {
    const { io, stderr } = makeIo();
    expect(
      await main(
        [
          '--compile',
          '--from',
          'latex',
          '--time-limit',
          '1',
          '-e',
          '\\int_0^x \\frac{\\sin(t)^{7}\\cos(t)^{5}}{1+t^{4}}\\,dt',
        ],
        io
      )
    ).toBe(1);
    // The cause operand is not rendered as a site ("… at `timeout`").
    expect(stderr()).toContain('error: Timeout exceeded\n');
  });

  // Before 2026-10-16 the parse of an Epsil program had no deadline checks:
  // a long program was parsed whatever the limit, and a parse error at its
  // end was reported instead of the timeout.
  test('the deadline covers the parse of an Epsil program', async () => {
    const { io, stderr } = makeIo();
    const source = 'let a = 1 + 2 * 3\n'.repeat(40000) + '1 +';
    expect(
      await main(['--compile', '--time-limit', '1', '-e', source], io)
    ).toBe(1);
    expect(stderr()).toContain('error: Timeout exceeded\n');
  });
});

describe('Epsil CLI file modules', () => {
  let directory: string;
  const file = (name: string) => join(directory, name);

  beforeAll(() => {
    // `realpath`: the temporary directory of macOS is a symbolic link.
    directory = realpathSync(mkdtempSync(join(tmpdir(), 'epsil-modules-')));
    writeFileSync(
      file('geometry.epsil'),
      'export function area(r) { Pi * r^2 }\nexport const tau = 2 * Pi\n'
    );
    symlinkSync(file('geometry.epsil'), file('link.epsil'));
    mkdirSync(file('sub'));
    writeFileSync(
      file('sub/main.epsil'),
      'from "../geometry.epsil" import area\narea(3)\n'
    );
    writeFileSync(file('broken.epsil'), 'export const b = 1 +\n');
  });

  afterAll(() => rmSync(directory, { recursive: true }));

  test('check reads the modules and runs none', async () => {
    writeFileSync(
      file('check.epsil'),
      'from "./geometry.epsil" import area\narea(2) + "s"\n'
    );
    writeFileSync(
      file('check-bad.epsil'),
      'from "./broken.epsil" import b\nb\n'
    );
    const typed = makeIo();
    expect(await main(['check', file('check.epsil')], typed.io)).toBe(1);
    expect(typed.stderr()).toContain('Expected `number`, got `string`');
    const broken = makeIo();
    expect(await main(['check', file('check-bad.epsil')], broken.io)).toBe(1);
    expect(broken.stderr()).toContain('broken.epsil');
    // Once, at the import: not a second time as an unresolved import.
    expect(broken.stderr().match(/^error/gm)).toHaveLength(1);
  });

  test('check reports a problem of a module once (CE-3746)', async () => {
    writeFileSync(
      file('arm.epsil'),
      `let table = [[0, 1], [2, 3]]
export function rows() { table }
export function cols() { 2 }
`
    );
    // No import of the second program is a second error, `unresolved-import`
    // or `unsupported-import-all`, in place of the problem.
    for (const source of [
      'from "./arm.epsil" import rows, cols\nrows()\n',
      'from "./arm.epsil" import rows\nfrom "./arm.epsil" import cols\nfrom "./arm.epsil" import all\nimport "./arm.epsil" as arm\nrows()\n',
    ]) {
      writeFileSync(file('check-arm.epsil'), source);
      for (const args of [['check'], []]) {
        const run = makeIo();
        expect(await main([...args, file('check-arm.epsil')], run.io)).toBe(1);
        expect(run.stderr().match(/^error.*/gm)).toEqual([
          expect.stringContaining('`table` of the module'),
        ]);
        expect(run.stderr()).toContain('check-arm.epsil:1:27');
      }
    }
  });

  test('a program imports from a file next to it', () => {
    const session = makeEpsilSession(0, undefined, { fileModules: true });
    const main = file('sub/main.epsil');
    const result = session.evaluate(
      readFileSync(main, 'utf8'),
      pathToFileURL(main).href
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe('9pi');
  });

  test('the identity of a module is the real path of its file', () => {
    const host = nodeModuleHost(directory);
    const id = file('geometry.epsil');
    const main = pathToFileURL(file('sub/main.epsil')).href;
    expect(host.resolve('../geometry.epsil', main)).toEqual({ id });
    expect(host.resolve('./link.epsil', file('geometry.epsil'))).toEqual({
      id,
    });
    expect(host.resolve('./sub/../geometry.epsil', undefined)).toEqual({ id });
    // The REPL names its input `repl`: a program with no location.
    expect(host.resolve('./geometry.epsil', 'repl')).toEqual({ id });
    expect(host.resolve('./nope.epsil', undefined)).toEqual({
      error: 'module-not-found',
    });
    expect(host.resolve('geometry.epsil', undefined)).toEqual({
      error: 'unsupported-specifier',
    });
    expect(host.resolve('./geometry', undefined)).toEqual({
      error: 'unsupported-specifier',
    });
  });

  test('a module that fails stops the program before it runs', () => {
    const session = makeEpsilSession(0, undefined, { fileModules: true });
    const main = pathToFileURL(file('main.epsil')).href;
    const result = session.evaluate('from "./broken.epsil" import b\nb', main);
    expect(result.diagnostics.map((d) => d.severity)).toEqual(['error']);
    expect(result.value.symbol).toBe('Nothing');
  });

  test('the asynchronous run loads the modules too', async () => {
    const session = makeEpsilSession(0, undefined, { fileModules: true });
    const main = pathToFileURL(file('main.epsil')).href;
    const result = await session.evaluateAsync(
      'from "./geometry.epsil" import tau\ntau',
      main
    );
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe('2pi');
  });

  test('reset() loads the modules again', () => {
    const session = makeEpsilSession(0, undefined, { fileModules: true });
    const main = pathToFileURL(file('main.epsil')).href;
    writeFileSync(file('counter.epsil'), 'export const n = 1\n');
    expect(
      session.evaluate('from "./counter.epsil" import n\nn', main).value.json
    ).toBe(1);
    writeFileSync(file('counter.epsil'), 'export const n = 2\n');
    // The module ran once for the engine.
    expect(
      session.evaluate('from "./counter.epsil" import n\nn', main).value.json
    ).toBe(1);
    session.reset();
    expect(
      session.evaluate('from "./counter.epsil" import n\nn', main).value.json
    ).toBe(2);
  });

  test('an aborted asynchronous run loads no module and rejects', async () => {
    const session = makeEpsilSession(0, undefined, { fileModules: true });
    const main = pathToFileURL(file('main.epsil')).href;
    const controller = new AbortController();
    controller.abort();
    await expect(
      session.evaluateAsync(
        'from "./broken.epsil" import b\nb',
        main,
        controller.signal
      )
    ).rejects.toThrow();
  });

  test('a module stopped by the time limit gives the timeout value', () => {
    writeFileSync(
      file('slow.epsil'),
      'export const slow = do {\n  let s = 0\n  for k in 1..100000000 { s = s + k }\n  s\n}\n'
    );
    const session = makeEpsilSession(100, undefined, { fileModules: true });
    const main = pathToFileURL(file('main.epsil')).href;
    for (let i = 0; i < 2; i++) {
      // The module is not cached as failed: the second try times out again.
      const result = session.evaluate(
        'from "./slow.epsil" import slow\nslow',
        main
      );
      expect(result.diagnostics).toEqual([]);
      expect(result.value.operator).toBe('Error');
      expect(result.value.toString()).toMatch(/Timeout exceeded/);
    }
  });

  test('a session without file modules (the MCP server) does not read files', () => {
    const session = makeEpsilSession(0);
    const main = pathToFileURL(file('main.epsil')).href;
    const result = session.evaluate(
      'from "./geometry.epsil" import tau\ntau',
      main
    );
    expect(result.diagnostics.map((d) => d.severity)).toContain('error');
  });
});
