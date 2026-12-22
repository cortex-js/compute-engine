import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { validEpsil } from '../utils';

function parseCodes(source: string): string[] {
  return parseEpsil(source)[1].map((d) =>
    Array.isArray(d.message) ? String(d.message[0]) : String(d.message)
  );
}

// The print-hint tests below call `print(…)`, whose `Print` operator writes
// to the console by design; silence it so the suite output carries only
// results.
let consoleLog: jest.SpyInstance;
beforeAll(() => {
  consoleLog = jest.spyOn(console, 'log').mockImplementation(() => {});
});
afterAll(() => consoleLog.mockRestore());

function execDiagnostics(source: string): string[][] {
  const ce = new ComputeEngine();
  return executeEpsil(ce, source).diagnostics.map((d) =>
    (Array.isArray(d.message) ? d.message : [d.message]).map(String)
  );
}

describe('floor-division comment lint', () => {
  test('warns when // after code reads as floor division', () => {
    expect(parseCodes('let q = 7 // 2')).toContain('floor-division-comment');
    expect(parseCodes('7//2')).toContain('floor-division-comment');
    expect(parseCodes('a + b // (2 + 1)')).toContain('floor-division-comment');
    // A line that ends with CRLF.
    expect(parseCodes('let q = 7 // 2\r\nq')).toContain(
      'floor-division-comment'
    );
  });

  test('stays quiet for ordinary comments', () => {
    // Prose, doc comments, full-line comments, expected-output annotations.
    expect(parseCodes('let q = 7 // the 2nd item')).toEqual([]);
    expect(parseCodes('// 2')).toEqual([]);
    expect(parseCodes('let q = 3 /// 2')).toEqual([]);
    expect(parseCodes('Floor(7 / 2) // ok')).toEqual([]);
    expect(parseCodes('Sum(1..10) // ➔ 55')).toEqual([]);
  });

  test('stays quiet for a comment that gives a range', () => {
    expect(parseCodes('let x = 5 - 3   // 0..25\nx')).toEqual([]);
    expect(parseCodes('let x = 5 - 3 // 1 .. 3')).toEqual([]);
    expect(parseCodes('let x = 5 - 3 // (0..25)')).toEqual([]);
    // A decimal divisor still warns.
    expect(parseCodes('let q = 7 // 2.5')).toContain('floor-division-comment');
  });

  test('stays quiet after a whole call of the command `print`', () => {
    // The comment gives the expected output: a statement has no quotient.
    expect(parseCodes('print(1 + 1) // 2')).toEqual([]);
    expect(parseCodes('print(max(1, 2))            // 2')).toEqual([]);
    expect(parseCodes('  print(1 + 1); // 2')).toEqual([]);
    // A parenthesis in a string or in a block comment is not a delimiter.
    expect(parseCodes('print(length(")")) // 1')).toEqual([]);
    expect(parseCodes('print(length("a\\")(")) // 4')).toEqual([]);
    expect(parseCodes('print(3 /* ) */) // 3')).toEqual([]);
    expect(parseCodes('print(3 /* a /* ) */ ) */) // 3')).toEqual([]);
    // In a block, and after another statement of the line.
    expect(parseCodes('if 1 < 2 { print(1) }\nprint(1 + 2) // 3')).toEqual([]);
    expect(parseCodes('print(1); print(1 + 2) // 3')).toEqual([]);
    // A call written on several lines.
    expect(parseCodes('print(\n  1 + 2\n) // 3')).toEqual([]);
    // A long run of spaces is read in linear time.
    expect(parseCodes(`print(${' '.repeat(20_000)}1) // 1`)).toEqual([]);
    // The call is an operand, or the name only starts with `print`.
    expect(parseCodes('let printed = 1\nprinted + (2) // 3')).toContain(
      'floor-division-comment'
    );
    expect(parseCodes('let n = max(7, 1) // 2')).toContain(
      'floor-division-comment'
    );
    expect(parseCodes('print(1) + (2) // 3')).toContain(
      'floor-division-comment'
    );
  });

  test('warns after a call of a `print` that the program could bind', () => {
    // The call has a value, so `// 2` can be a mistaken floor division.
    for (const program of [
      'print(x) = x^2\nprint(3) // 2',
      'function print(x) { x^2 }\nprint(3) // 2',
      'let print = (x) => x^2\nprint(3) // 2',
      'function f(print) {\n  print(3) // 2\n}',
      'if let [print] = [(x) => x^2] {\n  print(3) // 2\n}',
      'for print in [(x) => x^2] {\n  print(3) // 2\n}',
      'type T = print(integer) | other\nprint(3) // 2',
      'from "m" import all\nprint(3) // 2',
      'let `print` = (x) => x^2\nprint(3) // 2',
      'type T =\n  print(integer) | other\nprint(3) // 2',
      'type T =\n  | other\n  | print(integer)\nprint(3) // 2',
    ])
      expect(parseCodes(program)).toContain('floor-division-comment');
  });

  test('a long line of `print` statements is read in linear time', () => {
    const line = Array.from({ length: 20_000 }, () => 'print(1);').join(' ');
    expect(parseCodes(`${line} // 1`)).toEqual([]);
  });

  test('a long chain of operands before a `print` does not overflow', () => {
    const chain = Array.from({ length: 20_000 }, () => 'a').join(' + ');
    expect(parseCodes(`${chain}\nprint(1) // 1`)).not.toContain(
      'floor-division-comment'
    );
  });

  test('the parse itself is unchanged (7 // 2 is still 7)', () => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, 'let q = 7 // 2\nq').value.toString()).toBe('7');
  });
});

describe('positional `=`', () => {
  // `=` assigns only as the top-level operator of a statement whose left side
  // is a binding target; everywhere else it compares. `:=` always assigns and
  // `==` always compares.
  test('the canonical trap is now simply an equation', () => {
    // Previously `Assign`, which made `Solve` silently report no solutions.
    expect(validEpsil('Solve(x^2 = 4, x)')).toStrictEqual([
      'Solve',
      ['Equal', ['Power', 'x', 2], 4],
      'x',
    ]);
    expect(parseCodes('Solve(x^2 = 4, x)')).toEqual([]);
  });

  test('a condition compares rather than assigning', () => {
    expect(validEpsil('if a = true { 1 } else { 2 }')).toStrictEqual([
      'If',
      ['Equal', 'a', 'True'],
      ['Block', 1],
      ['Block', 2],
    ]);
  });

  test('a statement with a binding target still assigns', () => {
    expect(validEpsil('x = 5')).toStrictEqual(['Assign', 'x', 5]);
    expect(validEpsil('x := 5')).toStrictEqual(['Assign', 'x', 5]);
  });

  test('`:=` in a condition parses, with no diagnostic of the parser', () => {
    // `:=` always assigns, so it can be written in a condition. The static
    // check refuses it there, as in every other operand (next test).
    for (const src of [
      'if i := 5 { 1 } else { 2 }',
      'if flag := true { 1 }',
      'while i := 5 { }',
      '1 if (flag := true) else 2',
      'match x { y if flag := true => 1 }',
      'if i = 5 { 1 } else { 2 }',
      'if i == 5 { 1 } else { 2 }',
      'f(a := 1)',
      '[a := 1]',
      'i := 5',
    ])
      expect([src, parseCodes(src)]).toEqual([src, []]);
  });

  test('`:=` in a condition or a guard is one error, `assignment-in-operand`', () => {
    // An assignment is a statement, not a value: the condition of an `if` or a
    // `while`, a ternary condition and a match guard are operands. The
    // assignment does not happen, and the program gets one diagnostic.
    for (const src of [
      'let flag = false\nif flag := true { print(1) }\nflag',
      'let flag = false\nwhile flag := false { }\nflag',
      'let flag = false\n1 if (flag := true) else 2',
      'let flag = false\nmatch 3 { _ if flag := true => 1; _ => 2 }',
    ]) {
      const diagnostics = executeEpsil(new ComputeEngine(), src).diagnostics;
      expect([src, diagnostics.map((d) => [d.severity, d.code])]).toEqual([
        src,
        [['error', 'assignment-in-operand']],
      ]);
    }
    const r = executeEpsil(
      new ComputeEngine(),
      'let flag = false\nif flag := true { 1 }\nflag'
    );
    expect(r.value.json).toBe('False');
    expect(String((r.diagnostics[0].message as unknown[])[1])).toContain(
      'in a condition, write `==` to compare'
    );
  });

  test('the target must be a WRITTEN name, not one a fold produced', () => {
    // `+` is the identity, so `+x` reduces to the bare symbol `x`; and the
    // root of `true.x` is a literal word. Neither is a binding target, so
    // both compare.
    expect(validEpsil('+x = 5')).toStrictEqual(['Equal', 'x', 5]);
    expect(validEpsil('true.x = 1')).toStrictEqual([
      'Equal',
      ['Field', 'True', { str: 'x' }],
      1,
    ]);
    // …and the explicit spelling against a literal root is still rejected.
    expect(parseCodes('true.x := 1')).toContain('reserved-word');
    // Redundant parentheses around a name do NOT change what it is.
    expect(validEpsil('(x) = 5')).toStrictEqual(['Assign', 'x', 5]);
  });

  test('`a = b = 5` is diagnosed — it would assign a boolean', () => {
    expect(parseCodes('a = b = 5')).toContain('chained-assignment');
    // A chained `:=` is diagnosed too: an assignment is a statement, not a
    // value. The explicit comparison is not diagnosed.
    expect(parseCodes('a := b := 5')).toEqual(['chained-assignment']);
    expect(parseCodes('a = (b = 5)')).toEqual([]);
    expect(parseCodes('a = b == 5')).toEqual([]);
  });

  test('`(a, b) = (b, a)` is diagnosed — the swap would not happen', () => {
    // A parenthesized left side is not a binding target, so this compares two
    // tuples and throws the result away.
    expect(parseCodes('(a, b) = (b, a)')).toContain('destructuring-bare-equal');
    // …but the explicit spellings are not: one destructures, one compares.
    expect(parseCodes('(a, b) := (b, a)')).toEqual([]);
    expect(parseCodes('(a, b) == (b, a)')).toEqual([]);
    // A computed component is a plausible tuple equation, not a typo.
    expect(parseCodes('(x + 1, y) = t')).toEqual([]);
  });
});

describe('zero-index lint', () => {
  test('warns for a literal index 0', () => {
    expect(parseCodes('xs[0]')).toContain('zero-index');
    expect(parseCodes('m[0, 2]')).toContain('zero-index');
  });

  test('stays quiet for other indices and non-index zeros', () => {
    expect(parseCodes('xs[1]')).toEqual([]);
    expect(parseCodes('xs[-1]')).toEqual([]);
    expect(parseCodes('xs[k]')).toEqual([]);
    expect(parseCodes('f(0)')).toEqual([]);
    expect(parseCodes('[0, 1, 2]')).toEqual([]);
  });
});

describe('print hint', () => {
  test('print-like ALIASES get a dedicated hint, once per name; `print` itself resolves', () => {
    // `print` is the Epsil spelling of `Print` (resolved before this scan
    // runs), so calling it produces output, not a hint. The hint remains as
    // a did-you-mean net for the print-like names that resolve to nothing.
    expect(execDiagnostics('print("hi")\nprint("again")')).toEqual([]);
    expect(execDiagnostics('puts(42)\nputs(43)')).toEqual([
      ['print-not-available', 'puts'],
    ]);
    expect(execDiagnostics('echo("x")')).toEqual([
      ['print-not-available', 'echo'],
    ]);
  });

  test('a user binding that shadows `print` never gets the self-contradictory hint', () => {
    // `print` is deliberately NOT in the PRINT_LIKE set: a `let print`
    // shadowing the library name falls through to the ordinary did-you-mean
    // path — where the suggestion for `print` would be its own Epsil
    // spelling, `print`, so nothing is suggested at all. Never "There is no
    // print; did you mean print?".
    expect(execDiagnostics('let print = (s) => s\nprint("x")')).toEqual([]);
  });

  test('other unknown calls keep the did-you-mean path', () => {
    expect(execDiagnostics('f(2)')).toEqual([]);
    // The suggestion is the Epsil spelling of the operator.
    expect(execDiagnostics('len([1, 2])')).toEqual([
      ['unknown-function', 'len', 'length'],
    ]);
  });
});

describe('curated did-you-mean synonyms', () => {
  test('cross-language names suggest their Epsil operator', () => {
    const ce = new ComputeEngine();
    expect(ce.suggestOperatorName('Split')).toBe('StringSplit');
    expect(ce.suggestOperatorName('split')).toBe('StringSplit');
    expect(ce.suggestOperatorName('push')).toBe('Append');
    expect(ce.suggestOperatorName('Ceiling')).toBe('Ceil');
    // JavaScript Array method names
    expect(ce.suggestOperatorName('some')).toBe('Any');
    expect(ce.suggestOperatorName('every')).toBe('All');
  });

  test('the suggestion reaches the Epsil boundary diagnostic, in the Epsil spelling', () => {
    expect(execDiagnostics('Split("a b", " ")')).toEqual([
      ['unknown-function', 'Split', 'stringSplit'],
    ]);
    expect(execDiagnostics('Ceiling(2.1)')).toEqual([
      ['unknown-function', 'Ceiling', 'ceil'],
    ]);
  });

  test('the math names of C, Python and JavaScript suggest the library function', () => {
    const ce = new ComputeEngine();
    for (const [name, suggestion] of [
      ['asin', 'Arcsin'],
      ['acos', 'Arccos'],
      ['atan', 'Arctan'],
      ['acot', 'Arccot'],
      ['asec', 'Arcsec'],
      ['acsc', 'Arccsc'],
      ['atan2', 'Arctan2'],
      ['arcsinh', 'Arsinh'],
      ['ArcSinh', 'Arsinh'],
      ['arccosh', 'Arcosh'],
      ['arctanh', 'Artanh'],
      ['arccoth', 'Arcoth'],
      ['arcsech', 'Arsech'],
      ['arccsch', 'Arcsch'],
      ['cbrt', 'Root'],
      ['expm1', 'Exp'],
      ['fabs', 'Abs'],
      ['lgamma', 'GammaLn'],
      ['log1p', 'Ln'],
      ['pow', 'Power'],
      // Found by the edit distance.
      ['asinh', 'Arsinh'],
    ])
      expect([name, ce.suggestOperatorName(name)]).toEqual([name, suggestion]);
  });

  test('each inverse function of the CE-3874 program gets its library name', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      '[atan(0), asin(1/2), acos(0), asinh(0), arcsinh(0)]\nseries(atan(x), x, 0, 3)'
    );
    expect(diagnostics.map((d) => d.message)).toEqual([
      ['unknown-function', 'atan', 'arctan'],
      ['unknown-function', 'asin', 'arcsin'],
      ['unknown-function', 'acos', 'arccos'],
      ['unknown-function', 'asinh', 'arsinh'],
      ['unknown-function', 'arcsinh', 'arsinh'],
    ]);
    // The warning does not change the value: `atan` is still a symbolic
    // function.
    expect(value.has('atan')).toBe(true);
    expect(execDiagnostics('series(atan(x), x, 0, 3)')).toEqual([
      ['unknown-function', 'atan', 'arctan'],
    ]);
  });

  test('a function of the program or the host comes before a synonym', () => {
    expect(execDiagnostics('atan(x) = x + 1\natan(3)')).toEqual([]);
    const ce = new ComputeEngine();
    ce.declare('Atan', { signature: '(number) -> number' });
    expect(ce.suggestOperatorName('atan')).toBe('Atan');
  });
});

describe('curated did-you-mean synonyms — Wolfram Language names', () => {
  // Suggestions ONLY: no aliases are created, and the call shape often
  // differs from Wolfram's (`Accumulate[xs]` vs `Scan(xs, Add)`). The
  // namespace stays Epsil-native — the call itself remains inert.
  test('Wolfram names suggest their Epsil neighborhood', () => {
    const ce = new ComputeEngine();
    expect(ce.suggestOperatorName('Total')).toBe('Sum');
    expect(ce.suggestOperatorName('Select')).toBe('Filter');
    expect(ce.suggestOperatorName('Cases')).toBe('Filter');
    expect(ce.suggestOperatorName('MemberQ')).toBe('Contains');
    expect(ce.suggestOperatorName('Accumulate')).toBe('Scan');
    expect(ce.suggestOperatorName('RandomReal')).toBe('Random');
    expect(ce.suggestOperatorName('RandomInteger')).toBe('Random');
    expect(ce.suggestOperatorName('Nest')).toBe('Iterate');
    expect(ce.suggestOperatorName('NestList')).toBe('Iterate');
  });

  test('the suggestions reach the Epsil boundary diagnostic, in the Epsil spelling', () => {
    expect(execDiagnostics('Total([1, 2, 3])')).toEqual([
      ['unknown-function', 'Total', 'sum'],
    ]);
    expect(execDiagnostics('Select([1, 2, 3], x => x > 1)')).toEqual([
      ['unknown-function', 'Select', 'filter'],
    ]);
    expect(execDiagnostics('MemberQ([1, 2], 1)')).toEqual([
      ['unknown-function', 'MemberQ', 'contains'],
    ]);
  });

  test('a suggestion is only a warning — the call stays inert', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'Total([1, 2, 3])');
    expect(value.operator).toBe('Total');
  });
});

describe('parameter-shadows-constant lint', () => {
  test('warns when a parameter is named after a multi-character constant', () => {
    expect(execDiagnostics('f(Pi) = Pi + 1\nf(3)')).toEqual([
      ['parameter-shadows-constant', 'Pi'],
    ]);
    expect(execDiagnostics('g(GoldenRatio) = 1')).toEqual([
      ['parameter-shadows-constant', 'GoldenRatio'],
    ]);
    // Anonymous mapsto literals have the same shadowing convention.
    expect(execDiagnostics('Pi => Pi + 1')).toEqual([
      ['parameter-shadows-constant', 'Pi'],
    ]);
  });

  test('single-letter constant names stay quiet (the variable namespace)', () => {
    // `e` and `i` ARE engine constants, but `f(i) = i + 1` is an ordinary
    // function of `i` — warning here would flag everyday math code.
    expect(execDiagnostics('h(e) = e^2\nh(2)')).toEqual([]);
    expect(execDiagnostics('k(i) = i + 1\nk(1)')).toEqual([]);
    expect(execDiagnostics('m(x) = x + 1\nm(1)')).toEqual([]);
  });

  test('glyph aliases warn like their ASCII spelling', () => {
    // `π` canonicalizes to `Pi` at the lexer, so `f(π)` shadows the
    // constant exactly like `f(Pi)`.
    expect(execDiagnostics('f(π) = π + 1\nf(3)')).toEqual([
      ['parameter-shadows-constant', 'Pi'],
    ]);
  });

  test('literal parameters stay quiet', () => {
    // `Infinity`/`NaN` (and the glyph `∞`) are literal parameters, not
    // names — nothing is shadowed.
    expect(execDiagnostics('f(Infinity) = 1\nf(Infinity)')).toEqual([]);
    expect(execDiagnostics('f(∞) = 1\nf(∞)')).toEqual([]);
    expect(execDiagnostics('f(NaN) = 1\nf(NaN)')).toEqual([]);
  });

  test('the warning is advisory — semantics unchanged', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'f(Pi) = Pi + 1\nf(3)');
    expect(value.toString()).toBe('4');
  });

  test('a USER const is not an engine constant — no warning', () => {
    // Cross-cell: `const Radius = 10` then a parameter named Radius. Only
    // SYSTEM-scope (builtin) constants are π-like; shadowing a user
    // binding with a parameter is unremarkable.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'const Radius = 10');
    const r = executeEpsil(ce, 'f(Radius) = Radius * 2\nf(3)');
    expect(r.diagnostics).toEqual([]);
    expect(r.value.toString()).toBe('6');
  });

  test('one diagnostic per name per run', () => {
    const r = execDiagnostics('f(Pi) = Pi + 1\ng(Pi) = Pi * 2');
    expect(r).toEqual([['parameter-shadows-constant', 'Pi']]);
  });
});

// CE-3752: these warnings had the range of the top-level statement.
describe('the place of an advisory warning', () => {
  /** The code of each diagnostic, and the source text that it underlines. */
  function places(source: string, ce = new ComputeEngine()): string[][] {
    return executeEpsil(ce, source).diagnostics.map((d) => [
      String(d.message[0]),
      source.slice(d.range[0], d.range[1]),
    ]);
  }

  test('the program of the issue: the call in a function body', () => {
    const source = `let xs = [0, 0, 2, 1]
function g(v: list<integer>) {
  first(select(v, (x) => x > 0))
}
g(xs)`;
    const { diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => d.message)).toEqual([
      ['unknown-function', 'select', 'filter'],
    ]);
    const [start, end] = diagnostics[0].range;
    expect(source.slice(start, end)).toBe('select(v, (x) => x > 0)');
    expect(source.slice(0, start).split('\n')).toHaveLength(3);
  });

  test.each([
    ['let a = 1 + rnage(2)', 'unknown-function', 'rnage(2)'],
    ['let s = "a{rnage(1)}b"', 'unknown-function', 'rnage(1)'],
    ['let y = [rnage(i) for i in 1..3]', 'unknown-function', 'rnage(i)'],
    ['let y = 3 + ([1, 2] |> rnage)', 'unknown-function', 'rnage'],
    ['let y = 3 + ([1, 2] |> rnage(_, 2))', 'unknown-function', 'rnage(_, 2)'],
    ['[1, 2] |> map(println)', 'print-not-available', 'println'],
    // The first of several calls.
    ['let y = rnage(1) + rnage(2)', 'unknown-function', 'rnage(1)'],
    ['let y = 1 + rnage(rnage(2))', 'unknown-function', 'rnage(rnage(2))'],
    ['function q(n) {\n  1\n  puts(n)\n}', 'print-not-available', 'puts(n)'],
    [
      'type rec = record{x: number}\nlet p = [rec(1)]',
      'type-not-callable',
      'rec(1)',
    ],
    ['f(x, Pi) = Pi + x', 'parameter-shadows-constant', 'Pi'],
    [
      'function f(x) { x + (Pi => Pi + 1)(2) }',
      'parameter-shadows-constant',
      'Pi',
    ],
  ])('%s', (source, code, place) => {
    expect(places(source)).toEqual([[code, place]]);
  });

  test('the unknown call, not a call of a local function of the same name', () => {
    expect(
      places('do { do { let rnage = (z) => z; rnage(1) }; 1 + rnage(2) }')
    ).toEqual([['unknown-function', 'rnage(2)']]);
  });

  test('the call in a second run on the same engine', () => {
    // The first run declares `rnage` in the scope of the engine.
    const ce = new ComputeEngine();
    const expected = [['unknown-function', 'rnage(2)']];
    expect(places('let a = 1 + rnage(2)', ce)).toEqual(expected);
    expect(places('let a = 1 + rnage(2)', ce)).toEqual(expected);
  });

  test('the statement, when it does not write the call', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'let f = () => rnage(1)');
    expect(places('1 + f()', ce)).toEqual([['unknown-function', '1 + f()']]);
  });
});
