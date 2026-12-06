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

describe('EPSIL RECOVERY — a block written without `do`', () => {
  test.each([
    [
      'timer(100, t => { let s = 0\nwhile true { s = s + 1 } })',
      'timer(100, t => do { let s = 0\nwhile true { s = s + 1 } })',
    ],
    ['f(t => { let s = 0\n s })', 'f(t => do { let s = 0\n s })'],
    [
      'let g = t => { if t > 0 { 1 } else { 2 } }',
      'let g = t => do { if t > 0 { 1 } else { 2 } }',
    ],
  ])('%j', (source, result) => {
    expect(diagnosticsOf(source)).toEqual([['brace-set-literal', '{']]);
    expect(fixed(source)).toBe(result);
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
    ['{a -> 1 b -> 2}', '{a -> 1, b -> 2}'],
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
