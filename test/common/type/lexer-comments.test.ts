import { parseType, parseTypePrefix } from '../../../src/common/type/parse';
import { typeToString } from '../../../src/common/type/serialize';

describe('COMMENTS IN A TYPE STRING', () => {
  test('a block comment between fields', () => {
    expect(typeToString(parseType('record{ /* c */ nn: string }'))).toBe(
      'record{nn: string}'
    );
  });

  test('a line comment in a multi-line type string', () => {
    expect(
      typeToString(
        parseType(`record{
  // the name
  nn: string
}`)
      )
    ).toBe('record{nn: string}');
  });

  test('a comment in a function signature', () => {
    expect(
      typeToString(
        parseType('(integer /* the count */) -> // the result\nnumber')
      )
    ).toBe('(integer) -> number');
  });

  test('nested block comments', () => {
    expect(
      typeToString(
        parseType('record{ nn: /* outer /* inner */ still */ string }')
      )
    ).toBe('record{nn: string}');
  });
});

describe('WHAT IS *NOT* A COMMENT', () => {
  test('`//` inside a string-literal type is part of the string', () => {
    expect(typeToString(parseType('"a//b"'))).toBe('"a//b"');
    expect(typeToString(parseType(`record{ kk: "a//b" }`))).toBe(
      'record{kk: "a//b"}'
    );
  });

  test('a slash-star inside a string-literal type is part of the string', () => {
    expect(typeToString(parseType('"a/*b*/c"'))).toBe('"a/*b*/c"');
  });

  test('a lone `/` is still an unexpected character', () => {
    // No rule of the type grammar consumes a `/`, so one that begins neither
    // comment form must keep failing exactly as before.
    expect(() => parseType('integer / 2')).toThrow(/Unexpected character: \//);
  });
});

describe('UNTERMINATED BLOCK COMMENT', () => {
  test('a whole-string parse reports it rather than hanging', () => {
    expect(() => parseType('record{ nn: string /* unterminated')).toThrow(
      /Unterminated comment/
    );
  });

  test('a prefix parse ends the type at the comment', () => {
    // In tolerant (prefix) mode the lexer never throws: the caller is parsing
    // a type from the START of a longer source that it diagnoses itself, so
    // the unterminated comment simply ends the type.
    const { type, end } = parseTypePrefix('integer /* unterminated');
    expect(typeToString(type)).toBe('integer');
    expect(end).toBe('integer'.length);
  });

  test('a comment closed by the very last characters of the input', () => {
    expect(typeToString(parseType('record{ nn: string /* done */}'))).toBe(
      'record{nn: string}'
    );
  });
});
