import { machineText as text } from '../../src/epsil/machine-text.js';

describe('Epsil machine text', () => {
  test('parse sequence headers and rejoin lines', () => {
    const lines = text.StringSplit('>sample  1\n act\nGT \n', '\n');
    expect(lines.at(-1)).toBe('');
    expect(text.StartsWith(lines[0], '>')).toBe(true);
    expect(text.StringSplit(' sample\u0085 1 ')).toEqual(['sample', '1']);
    const parts = lines.slice(1).map((line) => text.Trim(line));
    expect(text.ToUpperCase(text.StringJoin(parts))).toBe('ACTGT');
    expect(text.StringJoin(['short', 'description'], ' ')).toBe('short description');
  });

  test('preserve graphemes and compare Unicode scalar sequences', () => {
    const s = 'e\u0301👩‍🔬';
    expect(text.Characters(s)).toEqual(['é', '👩‍🔬']);
    expect(text.StringSplit(s, '')).toEqual(text.Characters(s));
    expect(text.StartsWith('👩‍🔬', '👩')).toBe(false);
    expect(text.StringReplace(s, '👩', 'X')).toBe('é👩‍🔬');
    expect(text.StringCompare('😀', '\ue000')).toBe(1);
    expect(text.StringCompare('e\u0301', 'é')).toBe(0);
  });

  test('replace literal matches and read puzzle digits', () => {
    expect(text.StringReplace('1-3-2', '-', '')).toBe('132');
    expect(text.StringReplace('TTT', 'T', 'U', 2)).toBe('UUT');
    expect(text.StringReplace('aaa', 'aa', '$1')).toBe('$1a');
    expect(text.Characters('132').map((d) => text.NumberFrom(d))).toEqual([1, 3, 2]);
    expect(text.NumberFrom('ff', '16')).toBe(255);
    expect(() => text.NumberFrom('1.')).toThrow(RangeError);
    expect(() => text.StringReplace('abc', '', 'x')).toThrow(RangeError);
  });
});

describe('Epsil text conversion and patterns', () => {
  test('format dates and bytecode operands', () => {
    expect(text.IntegerString(44, 10, 4)).toBe('0044');
    expect(text.IntegerString(-44, 10, 4)).toBe('-0044');
    expect(text.IntegerDigits(513, 256, 3)).toEqual([0, 2, 1]);
    expect(text.PadStart('7', 2, '0')).toBe('07');
    expect(text.PadEnd('日', 2)).toBe('日 ');
    expect(text.StringRepeat(' ', 2)).toBe('  ');
    expect(text.ToLowerCase('HELLO')).toBe('hello');
    expect(text.Slice('-0044', 2, -1)).toBe('0044');
    expect(text.StringFrom(text.NumberFrom('0041', 16))).toBe('A');
  });

  test('match records carry captures and one-based grapheme ranges', () => {
    const s = '👩‍🔬 30s 5ms';
    const pattern = text.RegExp('(?<digits>[0-9]+)(ms|s)');
    expect(text.IsMatch('none', pattern)).toBe(false);
    expect(text.StringMatch('none', pattern)).toBeUndefined();
    const hits = text.StringMatchAll(s, pattern);
    expect(hits[0]).toEqual({
      match: '30s', groups: ['30', 's'], names: { digits: '30' }, range: [3, 4, 5],
    });
    expect(text.Slice(s, hits[1].range!)).toBe('5ms');
    expect(text.StringMatch(s, text.RegExp('👩'))).not.toHaveProperty('range');
    expect(text.StringMatchAll('a\nb', text.RegExp('^.', 'm'))).toHaveLength(2);
    expect(() => text.RegExp('a', 'g')).toThrow();
  });

  test('split and replace without matching the replacement text', () => {
    const parts = text.StringSplit('one\n\ntwo', text.RegExp('(\\n+)'));
    expect(parts).toEqual(['one', 'two']);
    expect(text.StringSplit('a😀', text.RegExp(''))).toEqual(['a', '😀']);
    const digits = text.RegExp('([0-9])');
    expect(text.StringReplace('a1 b2', digits, (m) => m.groups[0] + '!'))
      .toBe('a1! b2!');
    expect(text.StringReplace('a1 b2', digits, '$1', 1)).toBe('a$1 b2');
    expect(text.StringReplace('abc', text.RegExp(''), '.')).toBe('.a.b.c.');
  });
});
