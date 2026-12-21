import { formatEpsil, parseEpsil } from '../../src/epsil';
import { OPERATORS } from '../../src/epsil/operators';

//
// A run of operator characters that is not an operator of the table, but is
// an infix operator of the table followed by a prefix `-` or `!`, reads as
// these two tokens: `10^-3` is `10 ^ -3` (CE-3132).
//

/** The parse of `source` without source offsets, and the codes of its
 * diagnostics. */
function parse(source: string): { value: unknown; codes: unknown[] } {
  const [value, diagnostics] = parseEpsil(source);
  return {
    value: JSON.parse(
      JSON.stringify(value, (k, v) => (k === 'sourceOffsets' ? undefined : v))
    ),
    codes: diagnostics.map((d) => d.message),
  };
}

/** The formatted text of `source`; fails the test when it is not formatted. */
function format(source: string): string {
  const result = formatEpsil(source);
  if (!result.ok) throw new Error(JSON.stringify(result.diagnostics));
  return result.text;
}

/** The infix operators of the table spelled with operator characters. */
const INFIX_RUNS = [
  ...new Set(
    OPERATORS.filter(
      (op) => op.kind === 'infix' && /^[-+*/^=<>!&|~:?%.]+$/.test(op.symbol)
    ).map((op) => op.symbol)
  ),
];

describe('an infix operator glued to a prefix `-` or `!`', () => {
  test('the table has the operators this file covers', () => {
    expect(INFIX_RUNS).toEqual(
      expect.arrayContaining(['^', '=', '==', '*', '..', '->', '=>', '!='])
    );
  });

  // `--` is the exception: it stays one token (see the pins below).
  const cases = INFIX_RUNS.flatMap((op) =>
    ['-', '!']
      .filter((sign) => op + sign !== '--')
      .map((sign) => [`a${op}${sign}b`, `a ${op} ${sign}b`])
  );

  test.each(cases)('`%s` parses as `%s`', (glued, spaced) => {
    expect(parse(glued)).toEqual(parse(spaced));
  });

  test.each([
    ['10^-3', '10 ^ -3'],
    ['x=-1', 'x = -1'],
    ['a==-1', 'a == -1'],
    ['2*-3', '2 * -3'],
    ['0..-1', '0 .. -1'],
    ['-1+-2', '-1 + -2'],
    ['let x=-1', 'let x = -1'],
    ['f(a=-1)', 'f(a = -1)'],
    ['x!=-1', 'x != -1'],
    ['p&&!q', 'p && !q'],
    ['f = x=>-x', 'f = x => -x'],
    ['{"k"->-1}', '{"k" -> -1}'],
  ])('`%s` parses as `%s`', (glued, spaced) => {
    const result = parse(glued);
    expect(result).toEqual(parse(spaced));
    expect(result.codes).not.toContainEqual(
      expect.arrayContaining(['unexpected-symbol'])
    );
  });

  test('`10^-3` is a power with a negative exponent and no diagnostic', () => {
    expect(parse('10^-3')).toEqual({
      value: {
        fn: ['Program', { fn: ['Power', { num: '10' }, { num: '-3' }] }],
      },
      codes: [],
    });
  });

  test.each([
    // The prefix binds as in the spaced form: tighter than `*`, looser than
    // `^`.
    ['2^-x^2', '2 ^ -x^2'],
    ['10^-3*2', '10 ^ -3*2'],
    ['a*-b^2', 'a * -b^2'],
    ['a+-b*c', 'a + -b*c'],
    ['a==-b+1', 'a == -b + 1'],
  ])('precedence: `%s` parses as `%s`', (glued, spaced) => {
    expect(parse(glued)).toEqual(parse(spaced));
  });
});

describe('runs that are not split', () => {
  test.each([
    // An operator of the table keeps its meaning.
    ['a->b', 'a -> b'],
    ['x=>x', 'x => x'],
    ['a!=b', 'a != b'],
    ['a<=b', 'a <= b'],
    ['a>=b', 'a >= b'],
    ['a:=b', 'a := b'],
    ['a**b', 'a ** b'],
    ['a===b', 'a === b'],
    ['xs?!', 'xs?!'],
    // A run of prefix operators keeps its meaning.
    ['--x', '-(-x)'],
    ['!!a', '!(!a)'],
    ['-!a', '-(!a)'],
    ['+-x', '-x'],
  ])('`%s` parses as `%s`', (source, expected) => {
    expect(parse(source)).toEqual(parse(expected));
  });

  test('`--` keeps its diagnostic', () => {
    expect(parse('i--').codes).toEqual([['other-language-syntax', '--']]);
    expect(parse('a--1').codes).toContainEqual(['other-language-syntax', '--']);
  });

  test.each([
    // A postfix `!` followed by an operator: the run starts with no infix
    // operator.
    ['3!^2', '!^'],
    ['3!-1', '!-'],
    // The run less its last character is not an infix operator.
    ['x=--1', '=--'],
    ['a=!!b', '=!!'],
    ['a^+b', '^+'],
  ])('`%s` keeps the diagnostic for `%s`', (source, run) => {
    expect(parse(source).codes).toContainEqual(['unexpected-symbol', run]);
  });
});

describe('the formatter writes `^`, `**` and `..` tight, and spaces every other operator', () => {
  test.each([
    ['10 ^ -3', '10^-3\n'],
    ['2 ** -1', '2**-1\n'],
    ['x ^ !b', 'x^!b\n'],
    ['x=-1', 'x = -1\n'],
    ['a==-1', 'a == -1\n'],
    ['2*-3', '2 * -3\n'],
    ['for i in 0 .. -1 { i }', 'for i in 0..-1 { i }\n'],
    ['2 ^ -x^2', '2^-x^2\n'],
    ['10 ^ -3*2', '10^-3 * 2\n'],
    ['2 ^ -(-4)', '2^-(-4)\n'],
    ['p&&!q', 'p && !q\n'],
    ['x!=-1', 'x != -1\n'],
    ['f = x=>-x', 'f = x => -x\n'],
  ])('`%s` formats as `%s`', (source, expected) => {
    const text = format(source);
    expect(text).toBe(expected);
    expect(parse(text)).toEqual(parse(source));
    expect(format(text)).toBe(text);
  });
});
