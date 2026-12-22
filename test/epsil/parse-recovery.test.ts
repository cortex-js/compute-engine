import { ComputeEngine } from '../../src/compute-engine';
import { epsilDiagnosticMessage } from '../../src/epsil/diagnostic-message';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';

//
// Recovery from one mistake: the parser reports one error, at the place of
// the mistake, and parses the rest of the program.
//

/** Each diagnostic of `source` as `[code, text of its range]`. */
function diagnosticsOf(source: string): [string, string][] {
  return parseEpsil(source)[1].map((d) => [
    typeof d.message === 'string' ? d.message : d.message[0],
    source.slice(d.range[0], d.range[1]),
  ]);
}

/** `source` after the first fixit of its first diagnostic. */
function fixed(source: string): string | undefined {
  const fixit = parseEpsil(source)[1][0]?.fixits?.[0];
  if (fixit === undefined) return undefined;
  const [start, end, text] = fixit;
  return source.slice(0, start) + text + source.slice(end);
}

describe('EPSIL RECOVERY — braces after an arrow', () => {
  test.each([
    ['let x = { let t = 2; t }', 'let x = do { let t = 2; t }'],
    ['f({ if t > 0 { 1 } else { 2 } })', 'f(do { if t > 0 { 1 } else { 2 } })'],
  ])('a block in expression position needs do: %j', (source, result) => {
    expect(diagnosticsOf(source)).toEqual([['brace-set-literal', '{']]);
    expect(fixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });

  test.each([
    ['x => {a -> x}', 'x => ({a: x})'],
    ['x => {color, width}', 'x => ({color, width})'],
    ['x => {a: x}', 'x => ({a: x})'],
    ['x => {total: 2 + 3}', 'x => ({total: 2 + 3})'],
    ['x => {ok: true and x}', 'x => ({ok: true and x})'],
    ['x => {id: f(x)}', 'x => ({id: f(x)})'],
    ['x => {a: 42}', 'x => ({a: 42})'],
    ['x => {a: 2, b: x}', 'x => ({a: 2, b: x})'],
    ['x => {...x}', 'x => ({...x})'],
    ['x => {a -> x, b -> 3}', 'x => ({a: x, b: 3})'],
    ['match y { x => {a: x} }', 'match y { x => ({a: x}) }'],
  ])('parenthesize a dictionary body: %j', (source, result) => {
    expect(diagnosticsOf(source)).toEqual([
      ['dictionary-body-parentheses', '{'],
    ]);
    expect(allFixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });
});

describe('EPSIL RECOVERY — a missing operand before the next line', () => {
  test.each([
    ['let a = 1 +\nlet b = 2\nb', [['expression-expected', '+']]],
    ['let a =\nlet b = 2', [['expression-expected', '=']]],
    ['let a = [1, 2].\nlet b = 2\nb', [['symbol-expected', '.']]],
  ])('%j', (source, expected) => {
    expect(diagnosticsOf(source)).toEqual(expected);
  });

  test('an operand on the next line continues the expression', () => {
    expect(diagnosticsOf('let a = 1 +\n2')).toEqual([]);
  });

  test('a statement word on the same line is a reserved word', () => {
    expect(diagnosticsOf('y = while')[0]).toEqual(['reserved-word', 'while']);
  });
});

describe('EPSIL RECOVERY — one error for one mistake', () => {
  test.each([
    ['let a = 1 + * 2', [['expression-expected', '*']]],
    ['let a = *', [['expression-expected', '*']]],
  ])('%j', (source, expected) => {
    expect(diagnosticsOf(source)).toEqual(expected);
  });
});

describe('EPSIL RECOVERY — a missing comma', () => {
  test.each([
    ['[1 2, 3]', '[1, 2, 3]'],
    ['max(1 2)', 'max(1, 2)'],
    ['f(x "a")', 'f(x, "a")'],
    ['[(1, 2) (3, 4)]', '[(1, 2), (3, 4)]'],
    ['{a: 1 b: 2}', '{a: 1, b: 2}'],
    ['{a: 1 m: 2}', '{a: 1, m: 2}'],
    ['{a: 1 m b: 2}', '{a: 1 m, b: 2}'],
    ['[1; 2]', '[1, 2]'],
  ])('%j', (source, result) => {
    const diagnostics = diagnosticsOf(source);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0][0]).toBe('literal-expected');
    expect(fixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });

  test('a comprehension keeps its `for`', () => {
    expect(diagnosticsOf('[x for x in xs]')).toEqual([]);
  });

  test('a statement on the next line is not an element', () => {
    expect(diagnosticsOf('f(1\nlet b = 2')).toEqual([
      ['closing-bracket-expected', '('],
    ]);
  });
});

describe('EPSIL RECOVERY — an unclosed parenthesis before a block', () => {
  test('the `{` is the block, not an element', () => {
    expect(diagnosticsOf('if (x > 0 { 1 } else { 2 }')).toEqual([
      ['closing-bracket-expected', '('],
    ]);
  });
});

/** The diagnostics of `source` as `[code, key or literal, text of range]`. */
function keyedOf(source: string): [string, string, string][] {
  return parseEpsil(source)[1].map((d) => {
    const [code, key] = typeof d.message === 'string' ? [d.message] : d.message;
    return [code, String(key), source.slice(d.range[0], d.range[1])];
  });
}

/** `source` after every fixit of its diagnostics. */
function allFixed(source: string): string {
  const edits = parseEpsil(source)[1].flatMap((d) => d.fixits ?? []);
  let result = source;
  for (const [start, end, text] of edits.sort((a, b) => b[0] - a[0]))
    result = result.slice(0, start) + text + result.slice(end);
  return result;
}

describe('EPSIL RECOVERY — a loop in expression position (CE-3900)', () => {
  test('a loop as the argument of a call: the hint is a valid program', () => {
    const source =
      'let s = 0\nlet (us, _) = timing(for k in 1..3 { s = s + k })\ns\n';
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(ce, source);
    expect(diagnostics.map(epsilDiagnosticMessage)).toEqual([
      'A `for` loop is a statement, not an expression. Put it in a block: `do { for … { … } }`',
    ]);
    const result = allFixed(source);
    expect(result).toBe(
      'let s = 0\nlet (us, _) = timing(do { for k in 1..3 { s = s + k } })\ns\n'
    );
    const run = executeEpsil(new ComputeEngine(), result);
    expect(run.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    expect(run.value.toString()).toBe('6');
  });

  test.each([
    ['f(while c { g() }, 2)', 'f(do { while c { g() } }, 2)'],
    ['f(1, for (a, b) in ps { a })', 'f(1, do { for (a, b) in ps { a } })'],
    ['f(while let [x] = c { x })', 'f(do { while let [x] = c { x } })'],
    ['let y = for k in ks { k }', 'let y = do { for k in ks { k } }'],
    ['x => for k in ks { k }', 'x => do { for k in ks { k } }'],
    ['f(for k in ks {\n  k\n})', 'f(do { for k in ks {\n  k\n} })'],
    ['f(\n  for k in ks { k }\n)', 'f(\n  do { for k in ks { k } }\n)'],
  ])('%j', (source, result) => {
    expect(diagnosticsOf(source).map(([code]) => code)).toEqual([
      'loop-in-expression',
    ]);
    expect(allFixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });

  test('two nested loops have one fixit each', () => {
    const source = 'f(for k in ks { f(for j in ks { j }) })';
    const result = 'f(do { for k in ks { f(do { for j in ks { j } }) } })';
    expect(allFixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });

  test('a loop with no closing brace has no fixit', () => {
    const [first] = parseEpsil('f(for k in ks { if k { 1 }')[1];
    expect(first.message[0]).toBe('loop-in-expression');
    expect(first.fixits).toBeUndefined();
  });

  test('a loop with an unclosed parenthesis in its block keeps its fixit', () => {
    const [first] = parseEpsil('f(for k in ks { g(1 })')[1];
    expect(first.message[0]).toBe('loop-in-expression');
    expect(first.fixits).toEqual([
      [2, 2, 'do { '],
      [21, 21, ' }'],
    ]);
  });

  test('an error in the head of the loop is reported once', () => {
    expect(diagnosticsOf('f(for 3 in ks { k })\nb')).toEqual([
      ['loop-in-expression', 'for'],
      ['symbol-expected', '3'],
    ]);
  });

  test('a loop on the next line after an open argument list is a statement', () => {
    expect(
      diagnosticsOf('let a = f(1,\nfor k in ks { k }\nb').map(([code]) => code)
    ).not.toContain('loop-in-expression');
  });

  test.each([
    ['f(const x = 3)', 'const'],
    ['f(let x = 3)', 'let'],
    ['f(for x in xs)', 'for'],
    ['[for x in xs x]', 'for'],
  ])('a keyword used as an element has no comma hint: %j', (source, word) => {
    const diagnostics = parseEpsil(source)[1];
    expect(diagnosticsOf(source)[0]).toEqual(['reserved-word', word]);
    expect(diagnostics[0].fixits).toBeUndefined();
    expect(allFixed(source)).not.toContain(`${word},`);
  });
});

describe('EPSIL RECOVERY — the syntax of another language', () => {
  test.each([
    ['function f(x) { return x + 1 }', 'return', 'function f(x) { x + 1 }'],
    ['let i = 0\ni++\ni', '++', 'let i = 0\ni += 1\ni'],
    [
      'function f() { let i = 0; i--; i }',
      '--',
      'function f() { let i = 0; i -= 1; i }',
    ],
    [
      'if x > 0 { 1 } elif x < 0 { 2 } else { 3 }',
      'elif',
      'if x > 0 { 1 } else if x < 0 { 2 } else { 3 }',
    ],
    ['# a note\nlet a = 1', '#', '// a note\nlet a = 1'],
    ['let a = 1 # a note\na', '#', 'let a = 1 // a note\na'],
    ['let f = function(x) { x + 1 }', 'function', 'let f = (x) => { x + 1 }'],
  ])('%j', (source, key, result) => {
    const diagnostics = keyedOf(source);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].slice(0, 2)).toEqual(['other-language-syntax', key]);
    expect(allFixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });

  test('an early `return` has no fixit: removing it changes the value', () => {
    const [, diagnostics] = parseEpsil(
      'function f(x) { if x > 0 { return 1 }\n 2 }'
    );
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].fixits).toBeUndefined();
  });

  test('a name `return` is still a name', () => {
    expect(diagnosticsOf('let return = 2\nreturn')).toEqual([]);
  });

  test('a Python `def` is one error, with its indented body', () => {
    expect(keyedOf('def f(x):\n  return x + 1\nf(2)')).toEqual([
      ['other-language-syntax', 'def', 'def f(x):'],
    ]);
  });

  test('a C-style `for` is one error', () => {
    expect(keyedOf('for (let i = 0; i < 3; i++) { print(i) }')).toEqual([
      ['other-language-syntax', 'c-for', '(let i = 0; i < 3; i++)'],
    ]);
  });

  test('a misplaced shebang is not a `#` comment', () => {
    expect(keyedOf('\n#! boo\n')[0][0]).toBe('unexpected-symbol');
  });
});

describe('EPSIL RECOVERY — a missing `=` or `in`', () => {
  test.each([
    ['let a 3\nlet b = a', 'let a = 3\nlet b = a'],
    ['for i 1..3 { print(i) }', 'for i in 1..3 { print(i) }'],
    ['[x for x xs]', '[x for x in xs]'],
  ])('%j', (source, result) => {
    expect(keyedOf(source)).toHaveLength(1);
    expect(keyedOf(source)[0][0]).toBe('literal-expected');
    expect(allFixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });

  test('`let f(x) = …` stays an unexpected `(`', () => {
    expect(diagnosticsOf('let f(x) = x + 1')).toEqual([
      ['unexpected-symbol', '('],
    ]);
  });
});

describe('EPSIL RECOVERY — brace interpolation', () => {
  test('the missing closing brace goes before the quote', () => {
    const source = '"a {x} b {y"';
    expect(diagnosticsOf(source)).toEqual([['closing-bracket-expected', '{']]);
    expect(fixed(source)).toBe('"a {x} b {y}"');
  });

  test('a closing brace in the text can be escaped', () => {
    const source = '"x {x} }"';
    expect(diagnosticsOf(source)).toEqual([['unexpected-symbol', '}']]);
    expect(fixed(source)).toBe('"x {x} \\}"');
    expect(diagnosticsOf(fixed(source)!)).toEqual([]);
  });

  test('an empty hole needs an expression', () => {
    expect(diagnosticsOf('"a { } b"')).toEqual([
      ['expression-expected', '{ }'],
    ]);
  });
});

describe('EPSIL RECOVERY — an interpolation without its `}`', () => {
  test.each([
    ['let n = 3\n"n = {n"', 'let n = 3\n"n = {n}"'],
    ['let s = "x {1} y {2"', 'let s = "x {1} y {2}"'],
    ['let s = "{x + 1"', 'let s = "{x + 1}"'],
  ])('%j', (source, result) => {
    expect(diagnosticsOf(source)).toEqual([['closing-bracket-expected', '{']]);
    expect(fixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });

  test('a string that the line ends keeps its own error', () => {
    expect(diagnosticsOf('let s = "n = {n\nlet t = 2')).toEqual([
      ['closing-bracket-expected', '{'],
      ['string-literal-closing-delimiter-expected', '"n = {n'],
    ]);
  });
});

describe('EPSIL RECOVERY — obsolete string interpolation', () => {
  test.each([
    ['"hello\\()"', '"hello"'],
    ['"Hello \\(name)"', '"Hello {name}"'],
    ['"\\(a) and \\(f(b))"', '"{a} and {f(b)}"'],
    ['"""\nvalue: \\(x)\n"""', '"""\nvalue: {x}\n"""'],
    ['"outer {"inner \\(x)"}"', '"outer {"inner {x}"}"'],
  ])('replace just the delimiters in %j', (source, result) => {
    const errors = parseEpsil(source)[1];
    expect(errors).toHaveLength(source.split('\\(').length - 1);
    for (const error of errors) {
      expect(error.severity).toBe('error');
      expect(error.message).toEqual(['legacy-interpolation']);
      expect(source.slice(...error.range)).toBe('\\(');
    }
    expect(allFixed(source)).toBe(result);
    expect(diagnosticsOf(result)).toEqual([]);
  });

  test('an obsolete hole on the closing line still reports an error', () => {
    expect(parseEpsil('"""\n\\(x)"""')[1][0].message).toEqual([
      'legacy-interpolation',
    ]);
  });

  test('raw strings and escaped backslashes stay literal', () => {
    expect(diagnosticsOf('#"\\(x)"#')).toEqual([]);
    expect(diagnosticsOf('"\\\\(x)"')).toEqual([]);
  });
});

describe('EPSIL RECOVERY — obsolete dictionary separators', () => {
  test.each([
    ['{color -> "red"}', '{color: "red"}'],
    ['{a→1, b -> 2}', '{a: 1, b: 2}'],
    ['{->}', '{}'],
    ['{->,...d}', '{...d}'],
    ['{k -> f(x -> 1) for k in keys}', '{k: f(x -> 1) for k in keys}'],
    ['match d { {a -> n} => n }', 'match d { {a: n} => n }'],
    ['"value {{x -> 1}.x}"', '"value {{x: 1}.x}"'],
  ])('%s', (source, expected) => {
    const errors = parseEpsil(source)[1];
    expect(errors.length).toBeGreaterThan(0);
    for (const d of errors) {
      expect(d.severity).toBe('error');
      expect(d.message).toEqual(['legacy-dictionary-arrow']);
    }
    expect(allFixed(source)).toBe(expected);
    expect(diagnosticsOf(expected)).toEqual([]);
  });
});

test('a mixture of values and names still suggests the set constructor', () => {
  expect(allFixed('{1, x}')).toBe('set(1, x)');
  expect(allFixed('{x, true}')).toBe('set(x, true)');
});
