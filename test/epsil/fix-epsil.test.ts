import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { main, type CliIo } from '../../src/cli/main';
import { ComputeEngine, epsilIdioms, fixEpsil } from '../../src/epsil';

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
    ['And(p, Not(q))', 'p && !q'],
    ['Element(x, [1, 2, 3])', 'x in [1, 2, 3]'],
    ['Coalesce(d.missing, 0)', 'd.missing ?? 0'],
    ['Not(false)', '!false'],
    ['List(1, 2, 3)', '[1, 2, 3]'],
    [
      'Dictionary(KeyValuePair("a", 1), KeyValuePair("b", 2))',
      '{"a" -> 1, "b" -> 2}',
    ],
    ['Pipe([3, 1, 2], sort)', '[3, 1, 2] |> sort'],
    ['Length(xs) + Abs(x - phi)', 'length(xs) + abs(x - phi)'],
    ['Map(xs, f)', 'map(xs, f)'],
    ['Range(1, 5)', '1..5'],
    ['Range(-3, 2)', '-3..2'],
  ])('%s', (source, expected) => {
    expect(fix(source)).toBe(`${expected}\n`);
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

describe('fixEpsil: what stays as written', () => {
  test.each([
    // `"\(c)"` parses to `["String", "", c]`.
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

describe('epsilIdioms', () => {
  test('lists each call checked alone against the source', () => {
    expect(epsilIdioms('And(p, Not(q)) + String(c)', { ce })).toEqual([
      {
        start: 0,
        end: 14,
        text: 'And(p, Not(q))',
        replacement: '(p && Not(q))',
      },
      { start: 7, end: 13, text: 'Not(q)', replacement: '!q' },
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

  test('several files need --write or --check', async () => {
    const { io, stderr } = makeIo();
    expect(await main(['fix', 'a.epsil', 'b.epsil'], io)).toBe(2);
    expect(stderr()).toContain(
      'Fixing several files needs --write or --check.'
    );
  });
});
