import { parseType } from '../../src/common/type/parse';
import { typeToString } from '../../src/common/type/serialize';

import { isSubtype, narrow } from '../../src/common/type/subtype';
import {
  isNonRealNumber,
  couldBeNonRealNumber,
  functionResult,
  functionArity,
  hasFunctionSignature,
  collectionElementType,
} from '../../src/common/type/utils';
import type { Type } from '../../src/common/type/types';
import { reduceType } from '../../src/common/type/reduce';
import { isValidType } from '../../src/common/type/primitive';
import { TypeReference } from '../../src/common/type/types';

describe('Primitive Type Parser', () => {
  // Positive Test Cases

  it('should parse primitive type', () => {
    expect(parseType('integer')).toMatchInlineSnapshot(`"integer"`);
  });
});

describe('Constructed Type Parser', () => {
  it('should parse union type', () => {
    expect(parseType('integer | boolean')).toMatchInlineSnapshot(`
      {
        "kind": "union",
        "types": [
          "integer",
          "boolean",
        ],
      }
    `);
  });

  it('should parse intersection type', () => {
    expect(parseType('(integer & real)')).toMatchInlineSnapshot(`
      {
        "kind": "intersection",
        "types": [
          "integer",
          "real",
        ],
      }
    `);
  });

  it('should parse nested union and intersection type', () => {
    expect(parseType('(integer | string) & boolean')).toMatchInlineSnapshot(`
      {
        "kind": "intersection",
        "types": [
          {
            "kind": "union",
            "types": [
              "integer",
              "string",
            ],
          },
          "boolean",
        ],
      }
    `);
  });

  it('should parse constructed nested type', () => {
    expect(
      parseType(
        '((x: integer) -> string) & list<boolean> | (number, value) -> collection'
      )
    ).toMatchInlineSnapshot(`
      {
        "kind": "union",
        "types": [
          {
            "kind": "intersection",
            "types": [
              {
                "args": [
                  {
                    "name": "x",
                    "type": "integer",
                  },
                ],
                "kind": "signature",
                "result": "string",
              },
              {
                "dimensions": undefined,
                "elements": "boolean",
                "kind": "list",
              },
            ],
          },
          {
            "args": [
              {
                "type": "number",
              },
              {
                "type": "value",
              },
            ],
            "kind": "signature",
            "result": "collection",
          },
        ],
      }
    `);
  });
});

describe('Collection Type Parser', () => {
  it('should parse lists with dimensions', () => {
    expect(parseType('matrix<integer^(2x3)>')).toMatchInlineSnapshot(`
      {
        "dimensions": [
          2,
          3,
        ],
        "elements": "integer",
        "kind": "list",
      }
    `);
  });

  it('should parse tuples', () => {
    expect(parseType('tuple<integer, boolean, string>')).toMatchInlineSnapshot(`
      {
        "elements": [
          {
            "type": "integer",
          },
          {
            "type": "boolean",
          },
          {
            "type": "string",
          },
        ],
        "kind": "tuple",
      }
    `);
  });

  it('should parse a type in parentheses (not a tuple)', () => {
    expect(parseType('(integer)')).toMatchInlineSnapshot(`"integer"`);
  });

  it('should parse an empty tuple', () => {
    expect(parseType('tuple<>')).toMatchInlineSnapshot(`
      {
        "elements": [],
        "kind": "tuple",
      }
    `);
  });

  it('should print the empty tuple so that it parses back to the empty tuple', () => {
    const empty = parseType('tuple<>');
    expect(typeToString(empty)).toBe('tuple<>');
    expect(parseType(typeToString(empty))).toEqual(empty);
    // The bare name is the tuple of any arity, a different type
    expect(typeToString(parseType('tuple'))).toBe('tuple');
  });

  it('should parse a tuple expression with one element', () => {
    expect(parseType('tuple<integer>')).toMatchInlineSnapshot(`
      {
        "elements": [
          {
            "type": "integer",
          },
        ],
        "kind": "tuple",
      }
    `);
  });

  it('should parse a tuple with multiple unnamed elements', () => {
    expect(parseType('tuple<integer, boolean>')).toMatchInlineSnapshot(`
      {
        "elements": [
          {
            "type": "integer",
          },
          {
            "type": "boolean",
          },
        ],
        "kind": "tuple",
      }
    `);
  });

  it('should parse named tuple type', () => {
    expect(parseType('tuple<x: integer, y: boolean, z: string>'))
      .toMatchInlineSnapshot(`
      {
        "elements": [
          {
            "name": "x",
            "type": "integer",
          },
          {
            "name": "y",
            "type": "boolean",
          },
          {
            "name": "z",
            "type": "string",
          },
        ],
        "kind": "tuple",
      }
    `);
  });

  it('should parse a list expression with another constructed type', () => {
    expect(parseType('list<tuple<x:number, y: boolean>>'))
      .toMatchInlineSnapshot(`
      {
        "dimensions": undefined,
        "elements": {
          "elements": [
            {
              "name": "x",
              "type": "number",
            },
            {
              "name": "y",
              "type": "boolean",
            },
          ],
          "kind": "tuple",
        },
        "kind": "list",
      }
    `);
  });

  it('should parse a list expression with dimensions and type', () => {
    expect(parseType('matrix<number^(2x3)>')).toMatchInlineSnapshot(`
      {
        "dimensions": [
          2,
          3,
        ],
        "elements": "number",
        "kind": "list",
      }
    `);
  });

  it('should parse a list expression with a length and no type', () => {
    // An omitted element annotation permits any content type.
    expect(parseType('list<3>')).toMatchInlineSnapshot(`
      {
        "dimensions": [
          3,
        ],
        "elements": "any",
        "kind": "list",
      }
    `);
  });

  it('should refuse a list expression with two dimensions and no type', () => {
    // A list has one axis at most: the shape `2x3` is a matrix.
    expect(() => parseType('list<2x3>')).toThrow(
      'Write `matrix<any^(2x3)>` instead'
    );
  });

  // REVIEW.md F5–F7: the documented dimension syntaxes (`?`, spaces, and the
  // parenthesized `^(…)` form the serializer emits) all failed, and a single
  // `^N` dimension was silently dropped. The dimension parser now handles the
  // various `x`-separator tokenizations and the `^(…)` form.
  it('parses dimensions with ? and spaces (F5)', () => {
    // `?` is the unknown-size marker (stored as -1).
    expect(parseType('matrix<?x3>')).toMatchObject({ dimensions: [-1, 3] });
    expect(parseType('matrix<2x?>')).toMatchObject({ dimensions: [2, -1] });
    expect(parseType('matrix<2 x 3>')).toMatchObject({ dimensions: [2, 3] });
  });

  it('parses the parenthesized ^(…) dimension form (F5/F6)', () => {
    expect(parseType('matrix<integer^(2x3)>')).toMatchObject({
      dimensions: [2, 3],
      elements: 'integer',
    });
  });

  it('does not drop a single ^N dimension (F7)', () => {
    expect(parseType('list<number^2>')).toMatchObject({
      dimensions: [2],
      elements: 'number',
    });
    expect(parseType('list<integer^3>')).toMatchObject({
      dimensions: [3],
      elements: 'integer',
    });
  });

  it('round-trips dimensioned types through typeToString → parseType (F6)', () => {
    for (const s of [
      'matrix<2x3>',
      'matrix<integer^(2x3)>',
      'matrix<?x3>',
      'list<number^2>',
      'matrix<integer^(2x3)>',
    ]) {
      const once = typeToString(parseType(s));
      const twice = typeToString(parseType(once));
      expect(twice).toEqual(once);
    }
  });

  it('should parse a set expression', () => {
    expect(parseType('set<integer>')).toMatchInlineSnapshot(`
      {
        "elements": "integer",
        "kind": "set",
      }
    `);
  });

  it('should parse a dictionary<V> expression', () => {
    expect(parseType('dictionary<integer>')).toMatchInlineSnapshot(`
      {
        "kind": "dictionary",
        "values": "integer",
      }
    `);
  });

  it('should parse a record{} expression', () => {
    expect(parseType('record{red: integer, green: integer, blue: integer}'))
      .toMatchInlineSnapshot(`
      {
        "elements": {
          "blue": "integer",
          "green": "integer",
          "red": "integer",
        },
        "kind": "record",
      }
    `);
  });

  // A record's field list is written with BRACES — the delimiter of the value
  // literal it describes, and the mark of an unordered, keyed field set. Angle
  // brackets stay reserved for type arguments and ordered element lists, so
  // `tuple<…>` and every generic application are unaffected.
  describe('the record/object brace syntax', () => {
    it('round-trips through the serializer', () => {
      for (const s of [
        'record',
        'record{x: integer}',
        'record{a: list<integer>, b: record{c: string}}',
        'record{p: tuple<x: integer, y: integer>}',
        'record{f: (integer) -> integer}',
        'record{a: integer | string}',
        'list<record{a: integer}>',
      ])
        expect(typeToString(parseType(s))).toEqual(s);
    });

    it('accepts a space before the field list', () => {
      expect(typeToString(parseType('record {x: integer}'))).toEqual(
        'record{x: integer}'
      );
    });

    it('reads an EMPTY field list as the bare record type', () => {
      expect(typeToString(parseType('record{}'))).toEqual('record');
    });

    it('rejects the former angle-bracket spelling, naming the brace form', () => {
      expect(() => parseType('record<x: integer>')).toThrow(
        /A record type is written with braces: `record\{key: type, …\}`/
      );
      // The `object` layout is refused for its own reason unless the parse
      // declares a named type, so check the angle-bracket message there.
      expect(() =>
        parseType('object<id: string>', undefined, undefined, {
          allowObjectType: true,
        })
      ).toThrow(/An object type is written with braces/);
    });
  });

  // A record type is open: `record{a: integer}` also holds values with other
  // fields of any type, so it is a `dictionary<T>` only when `T` holds every
  // value. A dictionary literal synthesizes a CLOSED record (its value has
  // exactly the listed fields), and that type is a `dictionary<T>` when every
  // field type fits `T`. (CE-4, CE-10)
  it('makes a record a subtype of a dictionary', () => {
    // Record types are closed, so a record is a dictionary of its field
    // types.
    expect(
      isSubtype(
        parseType('record{red: integer, green: integer, blue: integer}'),
        parseType('dictionary<integer>')
      )
    ).toBe(true);
    expect(
      isSubtype(parseType('record{red: integer}'), parseType('dictionary<any>'))
    ).toBe(true);
    expect(
      isSubtype(
        parseType('record{red: integer, green: integer?}'),
        parseType('dictionary<integer>')
      )
    ).toBe(true);
    // ...but only when every field type fits the dictionary's value type.
    expect(
      isSubtype(
        parseType('record{user: string, age: integer}'),
        parseType('dictionary<integer>')
      )
    ).toBe(false);
    // The bare primitives, per the same tree.
    expect(
      isSubtype(parseType('record{red: integer}'), parseType('dictionary'))
    ).toBe(true);
    // The converse does NOT hold: a dictionary states no keys, so it cannot
    // stand in for a record that requires them.
    expect(
      isSubtype(
        parseType('dictionary<integer>'),
        parseType('record{x: integer}')
      )
    ).toBe(false);
    expect(isSubtype(parseType('dictionary'), parseType('record'))).toBe(false);
  });

  it('should parse a record with exotic keys', () => {
    expect(
      parseType('record{`直径`: string, `نصف القطر`: integer, `durée`: number}')
    ).toMatchInlineSnapshot(`
      {
        "elements": {
          "durée": "number",
          "نصف القطر": "integer",
          "直径": "string",
        },
        "kind": "record",
      }
    `);
  });

  it('serializes an exotic key back in backticks', () => {
    // A key (or a tuple/argument label) outside `[a-zA-Z_][a-zA-Z0-9_]*` is
    // quoted, so that the serialization parses back.
    for (const s of [
      'record{`直径`: string, x: integer}',
      'record{`true`: integer, `NaN`: real, `oo`: string}',
      'object{`my field`: integer, `true`: integer}',
      'tuple<`my x`: integer>',
    ]) {
      const once = typeToString(
        parseType(s, undefined, undefined, { allowObjectType: true })
      );
      expect(once).toEqual(s);
      expect(
        typeToString(
          parseType(once, undefined, undefined, { allowObjectType: true })
        )
      ).toEqual(s);
    }
  });

  describe('a name that is not ASCII (CE-4184)', () => {
    const roundTrip = (s: string): string => {
      const once = typeToString(parseType(s));
      expect(typeToString(parseType(once))).toBe(once);
      return once;
    };

    it.each([
      ['(θ: real) -> real', '(`θ`: real) -> real'],
      ['(θ: real, φ: real?) -> real', '(`θ`: real, `φ`: real?) -> real'],
      ['tuple<θ: real>', 'tuple<`θ`: real>'],
      ['record{θ: real, Δx: real}', 'record{`θ`: real, `Δx`: real}'],
      ['(x_θ: real, a: real) -> real', '(`x_θ`: real, a: real) -> real'],
      ['(直径: real, 😀: real) -> real', '(`直径`: real, `😀`: real) -> real'],
      ['(k: real = θ) -> real', '(k: real = `θ`) -> real'],
      ['symbol<θ>', 'symbol<`θ`>'],
      ['expression<θ>', 'expression<`θ`>'],
      // The name of a symbol is in Unicode Normalization Form C.
      ['(e\u0301: real) -> real', '(`\u00e9`: real) -> real'],
      // A name between backticks can be the key of a dictionary, which is any
      // string: it is kept as written.
      ['record{`e\u0301`: real}', 'record{`e\u0301`: real}'],
      ['symbol<`true`>', 'symbol<`true`>'],
      ['expression<`NaN`>', 'expression<`NaN`>'],
      [
        '(ℝ: ℝ, ℤ₁: ℤ) -> ℝ',
        '(RealNumbers: real, Integers_1: integer) -> real',
      ],
      // The names that an Epsil program gives to these spellings.
      ['(x₁: real, xₙ: real) -> real', '(x_1: real, x_n: real) -> real'],
      ['(θ₀: real) -> real', '(`θ_0`: real) -> real'],
      ['tuple<π: real>', 'tuple<Pi: real>'],
      ['tuple<`π`: real>', 'tuple<`π`: real>'],
    ])('%s', (source, expected) => {
      expect(roundTrip(source)).toBe(expected);
    });

    it('does not name a type', () => {
      const message = 'Expected a type, got the name `θ`';
      for (const s of ['θ', 'list<θ>', '(x: θ) -> real'])
        expect(() => parseType(s)).toThrow(message);
      expect(() => parseType('realθ')).toThrow('the name `realθ`');
      expect(() => parseType('(Θ) -> Θ where Θ')).toThrow();
    });

    it('refuses characters that are not in a name', () => {
      for (const s of ['x²', 'xⁿ', 'xₖ₊₁', '∞', '×'])
        expect(() => parseType(`(${s}: real) -> real`)).toThrow();
    });
  });

  it('escapes a backtick or a backslash inside a backticked key', () => {
    // Inside a verbatim (backticked) name, the type lexer unescapes `\\` to a
    // backslash and `` \` `` to a backtick. A name containing either character
    // has to be emitted with those escapes, otherwise the serialization
    // re-lexes as a different (or unterminated) verbatim string.
    for (const s of [
      'record{`a\\`b`: string}',
      'record{`a\\\\b`: string}',
      'record{`a\\`b\\\\c`: string}',
      'tuple<`my\\`x`: integer>',
    ]) {
      const once = typeToString(
        parseType(s, undefined, undefined, { allowObjectType: true })
      );
      expect(once).toEqual(s);
      expect(
        parseType(once, undefined, undefined, { allowObjectType: true })
      ).toEqual(parseType(s, undefined, undefined, { allowObjectType: true }));
    }
  });

  it('escapes a quote or a backslash inside a string-literal type', () => {
    // A string-literal (value) type is double-quoted on the way out, and the
    // lexer unescapes `\\` and `\"` inside it, so a value containing either
    // character has to be emitted escaped: `"a"b"` would not re-lex, and an
    // unescaped backslash would be lost on the round trip.
    for (const [s, value] of [
      ['"a\\"b"', 'a"b'],
      ['"a\\\\b"', 'a\\b'],
      ['"a\\\\\\\\b"', 'a\\\\b'],
      ['"it\'s"', "it's"],
    ] as const) {
      const t = parseType(s);
      expect(t).toEqual({ kind: 'value', value });
      const once = typeToString(t);
      expect(once).toEqual(s);
      expect(parseType(once)).toEqual(t);
    }
  });

  it('should parse a collection expression', () => {
    expect(parseType('collection<boolean|number>')).toMatchInlineSnapshot(`
      {
        "elements": {
          "kind": "union",
          "types": [
            "boolean",
            "number",
          ],
        },
        "kind": "collection",
      }
    `);
  });

  it('should parse an indexed_collection expression', () => {
    expect(parseType('indexed_collection<number>')).toMatchInlineSnapshot(`
      {
        "elements": "number",
        "kind": "indexed_collection",
      }
    `);
  });
});

describe('Signature arity is checked in BOTH directions', () => {
  // A function requiring MORE arguments than a FIXED-ARITY signature ever
  // supplies cannot stand in for it. Only the too-FEW direction used to be
  // refused, which made an inline binary callback a strict subtype of a unary
  // arrow slot and hid it from the arity check at that slot.
  it('too many required parameters refuses a fixed-arity signature', () => {
    expect(
      isSubtype(
        parseType('(number, number) -> number'),
        parseType('(number) -> number')
      )
    ).toBe(false);
    expect(
      isSubtype(
        parseType('(unknown, unknown) -> number'),
        parseType('(number) -> number')
      )
    ).toBe(false);
  });

  it('a NULLARY signature is a fixed arity of zero', () => {
    // `() -> T` carries no `args` field at all, so an arity read that treats
    // "absent" as "unconstrained" let a unary function pass as its subtype.
    expect(
      isSubtype(parseType('(number) -> number'), parseType('() -> number'))
    ).toBe(false);
    expect(
      isSubtype(parseType('() -> number'), parseType('() -> number'))
    ).toBe(true);
  });

  it('the matching and too-few cases are unchanged', () => {
    expect(
      isSubtype(
        parseType('(number) -> number'),
        parseType('(number) -> number')
      )
    ).toBe(true);
    expect(
      isSubtype(
        parseType('(number) -> number'),
        parseType('(number, number) -> number')
      )
    ).toBe(false);
  });

  it('a tail is not leniency: the lhs must span the whole range', () => {
    // A declared type is a contract in both directions — it
    // tells callers which calls are legal AND constrains what may be stored
    // under that name — so a function stored where `(number, number?)` was
    // declared must serve `f(1)` as well as `f(1, 2)`.
    expect(
      isSubtype(
        parseType('(number, number) -> number'),
        parseType('(number, number?) -> number')
      )
    ).toBe(false);
    expect(
      isSubtype(
        parseType('(number, number) -> number'),
        parseType('(number*) -> number')
      )
    ).toBe(false);
    // Spanning the range satisfies it.
    expect(
      isSubtype(
        parseType('(number, number?) -> number'),
        parseType('(number, number?) -> number')
      )
    ).toBe(true);
  });
});

describe('Broadcasting in callback signatures (CE-2842)', () => {
  test.each(['list<real>', 'matrix<real>', 'real | list<real>', 'range'])(
    'a call with %s can lift the result',
    (arg) => {
      const f = parseType('(broadcastable<real>) -> real');
      expect(isSubtype(f, parseType(`(${arg}) -> real`))).toBe(false);
      expect(isSubtype(f, parseType(`(${arg}) -> real | tensor<real>`))).toBe(
        true
      );
    }
  );

  test('optional and variadic positions can map', () => {
    for (const suffix of ['?', '*'])
      expect(
        isSubtype(
          parseType(`(broadcastable<real>${suffix}) -> real`),
          parseType(`(list<real>${suffix}) -> real`)
        )
      ).toBe(false);
  });
});

describe('Nullary signature vs variadic bound', () => {
  // Regression: a nullary signature has no `args` field, and the
  // signature-subtype rule used to crash on `lhs.args!.length` when the
  // bound carried a variadic parameter.
  it('a nullary signature fails a `+`-variadic bound (min 1)', () => {
    expect(
      isSubtype(parseType('() -> number'), parseType('(unknown+) -> unknown'))
    ).toBe(false);
  });
  it('a nullary signature does NOT satisfy a `*`-variadic bound', () => {
    // `(unknown*)` permits a call with any number of arguments; a nullary
    // function serves only the zero-argument one. Only a variadic lhs can
    // satisfy a variadic rhs.
    expect(
      isSubtype(parseType('() -> number'), parseType('(unknown*) -> unknown'))
    ).toBe(false);
  });
});

describe('Signature Type Parser Tests', () => {
  it('should parse a function signature with named arguments', () => {
    expect(parseType('(x: integer, y: boolean) -> string'))
      .toMatchInlineSnapshot(`
      {
        "args": [
          {
            "name": "x",
            "type": "integer",
          },
          {
            "name": "y",
            "type": "boolean",
          },
        ],
        "kind": "signature",
        "result": "string",
      }
    `);
  });

  it('should parse a function signature with no arguments', () => {
    expect(parseType('() -> string')).toMatchInlineSnapshot(`
      {
        "args": undefined,
        "kind": "signature",
        "result": "string",
      }
    `);
  });

  it('should throw parsing a function signature with variadic arguments and no parens', () => {
    expect(() => parseType('string+ -> boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`string+ -> boolean\`: 
      Invalid type
      |   string+ -> boolean
      |         ^
      |
      |   Function signatures must be enclosed in parentheses
      |   For example \`(x: number) -> number\`
      "
    `);
  });
  it('should throw function signature with single argument and no parens', () => {
    expect(() => parseType('string -> boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`string -> boolean\`: 
      Invalid type
      |   string -> boolean
      |          ^
      |
      |   Function signatures must be enclosed in parentheses
      |   For example \`(x: number) -> number\`
      "
    `);
  });
});

describe('Negative Type Parser Tests', () => {
  it('should throw an error for tuple expression with some named elements, but not all named elements', () => {
    expect(() => parseType('tuple<integer, second: boolean>'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`tuple<integer, second: boolean>\`: 
      Invalid type
      |   tuple<integer, second: boolean>
      |                                 ^
      |
      |   All tuple elements should be named, or none. Previous elements were not named, but this one is.
      "
    `);

    expect(() => parseType('tuple<first: integer, boolean>'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`tuple<first: integer, boolean>\`: 
      Invalid type
      |   tuple<first: integer, boolean>
      |                                ^
      |
      |   All tuple elements should be named, or none. Previous elements were named, but this one isn't.
      "
    `);
  });

  it('should throw an error for function signature with optional and variadic arguments', () => {
    expect(() => parseType('(x: integer, y: boolean?, z: string*) -> boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`(x: integer, y: boolean?, z: string*) -> boolean\`: 
      Invalid type
      |   (x: integer, y: boolean?, z: string*) -> boolean
      |                                                   ^
      |
      |   Variadic arguments cannot be used with optional arguments
      "
    `);
  });

  it('should throw an error for unknown or misspelled primitive types', () => {
    expect(() => parseType('foo')).toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`foo\`: 
      Invalid type
      |   foo
      |   ^
      |
      |   Unknown type \`foo\`
      |   Syntax error. The type was not recognized.
      "
    `);
  });

  it('should throw an error for unknown or misspelled primitive types in a function signature', () => {
    expect(() => parseType('(x: integer, foo) -> boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`(x: integer, foo) -> boolean\`: 
      Invalid type
      |   (x: integer, foo) -> boolean
      |                ^
      |
      |   Unknown type \`foo\`
      |   Syntax error. The type was not recognized.
      "
    `);
  });

  it('should throw an error for invalid set syntax', () => {
    expect(() => parseType('set(integer)')).toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`set(integer)\`: 
      Invalid type
      |   set(integer)
      |      ^
      |
      |   Use \`set<integer>\` instead of \`set(integer)\`.
      "
    `);
  });

  it('should throw an error for invalid collection syntax', () => {
    expect(() => parseType('collection(integer)'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`collection(integer)\`: 
      Invalid type
      |   collection(integer)
      |             ^
      |
      |   Use \`collection<type>\` instead of \`collection(type)\`.
      |   For example \`collection<number>\`
      "
    `);
  });

  it('should throw an error for invalid type syntax', () => {
    expect(() => parseType('integer | ')).toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`integer | \`: 
      Invalid type
      |   integer | 
      |             ^
      |
      |   Expected type after |
      "
    `);
  });

  it('should throw an error for mismatched parentheses', () => {
    expect(() => parseType('(integer | boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`(integer | boolean\`: 
      Invalid type
      |   (integer | boolean
      |                     ^
      |
      |   Expected ), got EOF
      "
    `);
  });

  it('should throw an error for invalid union and intersection combination', () => {
    expect(() => parseType('integer & | boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`integer & | boolean\`: 
      Invalid type
      |   integer & | boolean
      |             ^
      |
      |   Expected type after &
      "
    `);
  });

  it('should throw an error for invalid collection dimension syntax', () => {
    expect(() => parseType('list<integer^2x>'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`list<integer^2x>\`: 
      Invalid type
      |   list<integer^2x>
      |                  ^
      |
      |   Expected a positive integer literal, \`?\` or a dimension variable after x
      |   For example: \`2x3\`, \`2x?\`, or \`MxN\` with \`where M, N\`
      "
    `);
  });

  it('should throw an error for function signature with named variadic arguments and no parens', () => {
    expect(() => parseType('z: string* -> boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`z: string* -> boolean\`: 
      Invalid type
      |   z: string* -> boolean
      |   ^
      |
      |   Function signatures must be enclosed in parentheses
      |   For example \`(z: string*) -> boolean\`
      "
    `);
  });

  it('should throw an error for function signature with named argument and no parens', () => {
    expect(() => parseType('z: string -> boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`z: string -> boolean\`: 
      Invalid type
      |   z: string -> boolean
      |   ^
      |
      |   Function signatures must be enclosed in parentheses
      |   For example \`(z: string*) -> boolean\`
      "
    `);
  });

  it('should throw an error for missing function return type', () => {
    expect(() => parseType('(x: integer) -> '))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`(x: integer) -> \`: 
      Invalid type
      |   (x: integer) -> 
      |                   ^
      |
      |   Expected return type after ->
      "
    `);
  });

  it('should throw an error for invalid tuple syntax', () => {
    expect(() => parseType('tuple<integer, boolean, , >'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`tuple<integer, boolean, , >\`: 
      Invalid type
      |   tuple<integer, boolean, , >
      |                           ^
      |
      |   Expected tuple element
      "
    `);
  });

  it.each([
    ['tuple<integer, boolean, >', 'tuple<integer, boolean>'],
    ['tuple<x: integer,>', 'tuple<x: integer>'],
    ['record{a: integer, b: string?,}', 'record{a: integer, b: string?}'],
    ['record{p: tuple<real, real,>,}', 'record{p: tuple<real, real>}'],
    ['(integer, real,)', 'tuple<integer, real>'],
    ['(x: integer, y: real = 2,) -> real', '(x: integer, y: real = 2) -> real'],
    ['(integer*,) -> real', '(integer*) -> real'],
  ])('should accept a trailing comma in %s (CE-3716)', (source, expected) => {
    expect(typeToString(parseType(source))).toBe(expected);
  });

  it.each([
    'tuple<,>',
    'record{,}',
    'record{a: integer,,}',
    'record{a: integer,',
    '(,) -> real',
    '(integer,,) -> real',
    // Not a spelling of `tuple<integer>`.
    '(integer,)',
    'list<integer,>',
  ])('should refuse the comma in %s', (source) => {
    expect(() => parseType(source)).toThrow('Invalid type');
  });

  it('should throw an error for invalid function signature with multiple variadic arguments', () => {
    expect(() => parseType('(x: integer, y: string*, z: string*) -> boolean'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`(x: integer, y: string*, z: string*) -> boolean\`: 
      Invalid type
      |   (x: integer, y: string*, z: string*) -> boolean
      |                                                  ^
      |
      |   There can be only one variadic argument
      "
    `);
  });
});

describe('Argument order in a function signature', () => {
  // The consumption model bins arguments by MODIFIER, independently of source
  // order: required, then optional, then the variadic. A signature written in
  // any other order used to be SILENTLY re-ordered into that model — the
  // misrepresentation that hid the `Map` signature/behavior mismatch.

  it('rejects a required argument after a variadic one (the `Map` shape)', () => {
    expect(() => parseType('(collection+, mapping: function) -> any'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`(collection+, mapping: function) -> any\`: 
      Invalid type
      |   (collection+, mapping: function) -> any
      |                 ^
      |
      |   A variadic argument must be the last argument
      "
    `);
  });

  it('rejects a required argument after a variadic one (minimal spelling)', () => {
    expect(() => parseType('(integer+, string) -> any'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`(integer+, string) -> any\`: 
      Invalid type
      |   (integer+, string) -> any
      |              ^
      |
      |   A variadic argument must be the last argument
      "
    `);
    expect(() => parseType('(integer*, string) -> any')).toThrow(
      'A variadic argument must be the last argument'
    );
  });

  it('rejects a required argument after an optional one', () => {
    expect(() => parseType('(string?, number) -> any'))
      .toThrowErrorMatchingInlineSnapshot(`
      "Failed to parse type \`(string?, number) -> any\`: 
      Invalid type
      |   (string?, number) -> any
      |             ^
      |
      |   A required argument cannot follow an optional argument
      "
    `);
  });

  it('rejects an optional argument after a variadic one', () => {
    // Already covered by the optional/variadic exclusion, which reports first.
    expect(() => parseType('(number*, string?) -> any')).toThrow(
      'Variadic arguments cannot be used with optional arguments'
    );
  });

  it('accepts required → optional and required → variadic', () => {
    expect(typeToString(parseType('(number, string, boolean?) -> any'))).toBe(
      '(number, string, boolean?) -> any'
    );
    expect(typeToString(parseType('(number, string*) -> any'))).toBe(
      '(number, string*) -> any'
    );
    expect(typeToString(parseType('(collection+) -> set'))).toBe(
      '(collection+) -> set'
    );
  });
});

describe('optional parameters and a variadic tail are exclusive on BOTH routes', () => {
  // The type-string grammar has always refused the combination: argument
  // validation fills every optional slot before the variadic parameter takes
  // anything, so in `(number, number?, number+)` the optional slot is not
  // optional at all. A hand-built `Type` OBJECT is refused by the same rule
  // when it is boxed (`BoxedType`'s constructor). Until that check existed,
  // such an object could be declared and would serialize to
  // `(number, number?, number+) -> number` — a string `parseType()` cannot
  // read back, i.e. a type with no spelling.
  const RULE = 'Variadic arguments cannot be used with optional arguments';

  const OPT_PLUS_VARIADIC: Type = {
    kind: 'signature',
    args: [{ type: 'number' }],
    optArgs: [{ type: 'number' }],
    variadicArg: { type: 'number' },
    variadicMin: 1,
    result: 'number',
  };

  /** A fresh engine. Required lazily: this file is otherwise free of engine
   * dependencies. */
  function engine(): any {
    const { ComputeEngine } = require('../../src/compute-engine');
    return new ComputeEngine();
  }

  it('rejects the type OBJECT on `ce.declare`', () => {
    expect(() => engine().declare('h', OPT_PLUS_VARIADIC)).toThrow(RULE);
  });

  it('rejects the same signature NESTED inside another type', () => {
    // A signature reached through a collection element is just as unspellable
    // as a top-level one, so the check is a full walk of the type.
    const nested: Type = { kind: 'list', elements: OPT_PLUS_VARIADIC };
    expect(() => engine().declare('hs', nested)).toThrow(RULE);
  });

  it('rejects the same signature as a polytype `where`-clause BOUND', () => {
    // A type parameter's bound is a full type. Left unchecked, the declared
    // polytype would print as `(T) -> T where T: (number, number?, number+)
    // -> number` — a spelling `parseType` refuses — which is exactly the
    // "type with no spelling" the object-route check exists to prevent.
    const poly: Type = {
      kind: 'signature',
      args: [{ type: { kind: 'variable', name: 'T' } }],
      result: { kind: 'variable', name: 'T' },
      typeParams: [{ name: 'T', bound: OPT_PLUS_VARIADIC }],
    };
    expect(() => engine().declare('hp', poly)).toThrow(RULE);
  });

  it('still rejects the STRING form in the parser', () => {
    expect(() => parseType('(number, number?, number+) -> number')).toThrow(
      RULE
    );
    // The `*` tail is refused on the same rule.
    expect(() => parseType('(number, number?, number*) -> number')).toThrow(
      RULE
    );
  });

  it('rejects a required parameter after an optional one (string route only)', () => {
    // The object route cannot express the ORDER of the parameter list — the
    // required, optional and variadic parameters live in separate fields — so
    // this ordering rule has nothing to enforce there.
    expect(() => parseType('(number?, number) -> number')).toThrow(
      'A required argument cannot follow an optional argument'
    );
  });

  /** A legal shape is accepted by BOTH routes: the string parses and
   * round-trips, and the hand-built object declares and serializes to the same
   * spelling (which parses back). */
  function acceptsOnBothRoutes(spelling: string, built: Type): void {
    expect(typeToString(parseType(spelling))).toBe(spelling);
    expect(() => engine().declare('ok', built)).not.toThrow();
    expect(typeToString(built)).toBe(spelling);
    expect(typeToString(parseType(typeToString(built)))).toBe(spelling);
  }

  it('accepts a `*` tail after a required parameter', () => {
    acceptsOnBothRoutes('(number, number*) -> number', {
      kind: 'signature',
      args: [{ type: 'number' }],
      variadicArg: { type: 'number' },
      variadicMin: 0,
      result: 'number',
    });
  });

  it('accepts a bare `+` tail', () => {
    acceptsOnBothRoutes('(number+) -> number', {
      kind: 'signature',
      variadicArg: { type: 'number' },
      variadicMin: 1,
      result: 'number',
    });
  });

  it('accepts an optional parameter with NO variadic tail', () => {
    acceptsOnBothRoutes('(number, number?) -> number', {
      kind: 'signature',
      args: [{ type: 'number' }],
      optArgs: [{ type: 'number' }],
      result: 'number',
    });
  });
});

describe('isSubtype POSITIVE', () => {
  // Positive Test Cases

  it('should match equal primitive types', () => {
    expect(isSubtype('number', 'number')).toBe(true);
  });

  it('should match primitive types that are a subtype', () => {
    expect(isSubtype('integer', 'number')).toBe(true);
    expect(isSubtype('integer', 'real')).toBe(true);
    // A `character` is the TEXT scalar; `string` left `scalar` when strings
    // became indexed collections of characters
    // (`docs/STRING_ROADMAP.md`, decision D1).
    expect(isSubtype('character', 'scalar')).toBe(true);
  });

  it('should match refined numeric types', () => {
    expect(isSubtype('integer<1..10>', 'integer')).toBe(true);
    expect(isSubtype('real<1..10>', 'integer')).toBe(false);
    expect(isSubtype('integer<1..10>', 'integer<1..10>')).toBe(true);
    expect(isSubtype('integer<0..20>', 'integer<1..10>')).toBe(false);
    expect(isSubtype('integer<2..6>', 'integer<1..10>')).toBe(true);
    expect(isSubtype('integer<2..>', 'integer<1..>')).toBe(true);
    expect(isSubtype('integer<..10>', 'integer<..100>')).toBe(true);
    expect(isSubtype('integer<..10>', 'integer< -100..100>')).toBe(false);
  });

  it('should match refined symbol types', () => {
    expect(isSubtype('symbol<True>', 'symbol')).toBe(true);
    expect(isSubtype('symbol', 'symbol<True>')).toBe(false);
    expect(isSubtype('symbol<True>', 'expression')).toBe(true);
    expect(isSubtype('symbol<True>', 'expression<Symbol>')).toBe(true);
  });

  it('should treat a non-integer number literal as real (REVIEW.md F8)', () => {
    // `value 3.5` is a real number: a subtype of `real` (and `number`), but
    // not of `integer`. The buggy path mapped it to `number`, which is not a
    // subtype of `real`, so `value 3.5 <: real` wrongly failed.
    expect(isSubtype('3.5', 'real')).toBe(true);
    expect(isSubtype('3.5', 'number')).toBe(true);
    expect(isSubtype('3.5', 'integer')).toBe(false);
    expect(isSubtype('3', 'integer')).toBe(true);
    expect(isSubtype('3', 'real')).toBe(true);
  });

  it('should match refined expression types', () => {
    expect(isSubtype('expression<Add>', 'expression')).toBe(true);
    expect(isSubtype('expression', 'expression<Add>')).toBe(false);
  });

  it('should match primitive type as part of union', () => {
    expect(isSubtype('number', parseType('number | boolean'))).toBe(true);
  });

  it('should match union type as subtype of another union', () => {
    expect(
      isSubtype(parseType('integer | boolean'), parseType('number | boolean'))
    ).toBe(true);
  });

  it('should match a complex function signature subtype', () => {
    expect(
      isSubtype(
        parseType('(x:number) -> boolean'),
        parseType('(x:integer) -> boolean')
      )
    ).toBe(true);
  });

  it('should match function signature with matching types but different names', () => {
    expect(
      isSubtype(
        parseType('(y:number) -> boolean'),
        parseType('(x:integer) -> boolean')
      )
    ).toBe(true);
  });

  it('a fixed arity does NOT cover an optional tail (must handle the shortest call)', () => {
    // `(x:integer, z: boolean?)` permits `f(1)`, which a two-parameter
    // function cannot serve — so it cannot be stored where that type is
    // declared. A declaration is a contract, and assignment checks against it
    // rather than rewriting it.
    expect(
      isSubtype(
        parseType('(number, boolean) -> boolean'),
        parseType('(x:integer, z: boolean?) -> boolean')
      )
    ).toBe(false);
    // Nor does matching the SHORTEST call: `f(1, true)` is permitted too.
    expect(
      isSubtype(
        parseType('(number) -> boolean'),
        parseType('(x:integer, z: boolean?) -> boolean')
      )
    ).toBe(false);
    // An lhs that spans the whole range does satisfy it.
    expect(
      isSubtype(
        parseType('(number, boolean?) -> boolean'),
        parseType('(x:integer, z: boolean?) -> boolean')
      )
    ).toBe(true);
  });

  it('a fixed arity does NOT cover a `*` tail (no longest call to match)', () => {
    // `(x:integer, z: boolean*)` permits `f(1, true, false)`; a unary function
    // cannot serve it.
    expect(
      isSubtype(
        parseType('(number) -> boolean'),
        parseType('(x:integer, z: boolean*) -> boolean')
      )
    ).toBe(false);
    expect(
      isSubtype(
        parseType('(number) -> boolean'),
        parseType('(x:integer, z: boolean+) -> boolean')
      )
    ).toBe(false);
    // Matching the tail's minimum does not help: a `*`/`+` rhs has no longest
    // call, so no FIXED arity can cover it.
    expect(
      isSubtype(
        parseType('(number, boolean) -> boolean'),
        parseType('(x:integer, z: boolean*) -> boolean')
      )
    ).toBe(false);
    expect(
      isSubtype(
        parseType('(number, boolean) -> boolean'),
        parseType('(x:integer, z: boolean+) -> boolean')
      )
    ).toBe(false);
    expect(
      isSubtype(
        parseType('(number, boolean, boolean) -> boolean'),
        parseType('(x:integer, z: boolean+) -> boolean')
      )
    ).toBe(false);
    // A variadic lhs CAN satisfy a variadic rhs.
    expect(
      isSubtype(
        parseType('(integer, boolean*) -> boolean'),
        parseType('(x:integer, z: boolean*) -> boolean')
      )
    ).toBe(true);
  });

  it('should match function signature with optional arguments', () => {
    expect(
      isSubtype(
        parseType('(x:number, y: number?) -> string'),
        parseType('(x:integer, y: integer?) -> string')
      )
    ).toBe(true);
  });

  // A union of signatures is assignable only to a target EVERY arm satisfies:
  // a value of the union type might be the `(y: number) -> boolean` arm, which
  // is not a `(x: integer) -> string`. (This asserted `true` from 2025-02-06,
  // when the type string — then `(x: integer) -> string | (y: number) ->
  // boolean`, a SINGLE signature returning a union, since `->` binds loosest —
  // was parenthesized into a real union without revisiting the expectation.)
  it('should not match a union of signatures against one of its arms', () => {
    expect(
      isSubtype(
        parseType('((x: integer) -> string) | ((y: number) -> boolean)'),
        parseType('(x: integer) -> string')
      )
    ).toBe(false);
    // …but it does match a target that covers both arms.
    expect(
      isSubtype(
        parseType('((x: integer) -> string) | ((y: number) -> boolean)'),
        parseType('((x: integer) -> string) | ((y: number) -> boolean)')
      )
    ).toBe(true);
    expect(
      isSubtype(
        parseType('((x: integer) -> string) | ((y: number) -> boolean)'),
        parseType('function')
      )
    ).toBe(true);
  });

  it('a fixed arity does NOT cover a `+` tail, even at its shortest call', () => {
    // `(integer, string+)` permits `f(1, "a", "b")`. Matching the tail's
    // MINIMUM is not enough; the lhs must handle every permitted length.
    expect(
      isSubtype(
        parseType('(integer, string) -> string'),
        parseType('(integer, string+) -> string')
      )
    ).toBe(false);
    expect(
      isSubtype(
        parseType('(integer, string) -> string'),
        parseType('(integer, string*) -> string')
      )
    ).toBe(false);
  });

  it('…nor at any other fixed length', () => {
    expect(
      isSubtype(
        parseType('(integer, string, string) -> string'),
        parseType('(integer, string+) -> string')
      )
    ).toBe(false);
    expect(
      isSubtype(
        parseType('(integer, string, string) -> string'),
        parseType('(integer, string*) -> string')
      )
    ).toBe(false);
  });

  it('should match an union of values', () => {});

  it('should match a negation type', () => {
    expect(isSubtype('!number', 'any')).toBe(true);
  });

  it('should match a matching negation type', () => {
    expect(isSubtype(parseType('1'), 'integer & !0')).toBe(true);
  });
});

describe('isSubtype of collections', () => {
  it('should match collection type with matching dimensions', () => {
    expect(isSubtype('matrix<integer^(2x3)>', 'matrix<integer^(2x3)>')).toBe(
      true
    );
    expect(isSubtype('matrix<integer^(2x3)>', 'matrix<number^(2x3)>')).toBe(
      true
    );
  });

  it('should match tuple type subtype', () => {
    expect(
      isSubtype('tuple<x:integer, y: boolean>', 'tuple<x:number, y:boolean>')
    ).toBe(true);
  });

  it('should erase names: a named tuple is a subtype of a same-shape unnamed tuple', () => {
    // P3-6: name-erasure subtyping
    expect(
      isSubtype('tuple<x: integer, y: integer>', 'tuple<integer, integer>')
    ).toBe(true);
    // ...covariantly in the element types as well
    expect(
      isSubtype('tuple<x: integer, y: integer>', 'tuple<number, number>')
    ).toBe(true);
  });

  it('should match an indexed collection', () => {
    expect(isSubtype('list<integer>', 'indexed_collection<number>')).toBe(true);
    expect(isSubtype('list<integer>', 'collection<number>')).toBe(true);
    expect(isSubtype('list<integer>', 'indexed_collection')).toBe(true);
  });

  it('should match a non-indexed collection', () => {
    expect(
      isSubtype('dictionary< integer>', 'collection<tuple<string, integer>>')
    ).toBe(true);
  });
});

describe('isSubtype Tests NEGATIVE', () => {
  // Negative Test Cases

  it('should not match a non-matching negation type', () => {
    expect(isSubtype(parseType('0'), 'integer & !0')).toBe(false);
  });

  it('should not match a non-matching intersection type', () => {
    expect(isSubtype(parseType('3.1'), 'integer & !0')).toBe(false);
  });

  it('should not match intersection type as subtype', () => {
    // expect(isSubtype('integer & string', 'number')).toBe(false);
  });

  it('should not match a union as a subtype of an intersection', () => {
    expect(
      isSubtype('integer | boolean', '(number | boolean) & (number | string)')
    ).toBe(false);
  });

  it('should not match different primitive types', () => {
    expect(isSubtype('number', 'boolean')).toBe(false);
    // A string IS a collection now — an indexed collection of its grapheme
    // clusters — but a character is not (it has no elements).
    expect(isSubtype('string', 'collection')).toBe(true);
    expect(isSubtype('character', 'collection')).toBe(false);
    expect(isSubtype('string', 'scalar')).toBe(false);
  });

  it('should return false if lhs is a primitive and rhs is a complex type', () => {
    expect(isSubtype('number', '(number & boolean)')).toBe(false);
  });

  it('should not match function signature with incompatible result types', () => {
    expect(isSubtype('(integer) -> boolean', '(integer) -> string')).toBe(
      false
    );
  });

  it('a signature with no tail does not satisfy one with a tail', () => {
    expect(
      isSubtype('(integer) -> string', '(integer, string*) -> string')
    ).toBe(false);
    expect(
      isSubtype('(integer) -> string', '(integer, string+) -> string')
    ).toBe(false);
  });

  it('should not match incompatible collection types', () => {
    expect(isSubtype('matrix<integer^(2x3)>', 'matrix<string^(2x3)>')).toBe(
      false
    );
  });

  it('should not match collections with mismatched dimensions', () => {
    expect(isSubtype('matrix<integer^(2x3)>', 'matrix<integer^(3x3)>')).toBe(
      false
    );
  });

  it('should not match collections with mismatched shape', () => {
    expect(isSubtype('tensor<integer^(2x3x4)>', 'matrix<integer^(3x3)>')).toBe(
      false
    );
  });

  it('should not match tuples with different lengths', () => {
    expect(
      isSubtype('tuple<integer, boolean>', 'tuple<integer, boolean, integer>')
    ).toBe(false);
  });

  it('should not match function signature with different argument types', () => {
    expect(isSubtype('(integer)->boolean', '(boolean)->boolean')).toBe(false);
  });

  it('should not match incompatible tuple element types', () => {
    expect(isSubtype('tuple<integer, boolean>', 'tuple<string, boolean>')).toBe(
      false
    );
  });

  it('should not match tuples with matching types but different names', () => {
    expect(
      isSubtype('tuple<x:integer, y:boolean>', 'tuple<y:integer, x:boolean>')
    ).toBe(false);
  });

  it('should not erase names in the wrong direction: an unnamed tuple is not a subtype of a named one', () => {
    // P3-6: name erasure is one-directional
    expect(
      isSubtype('tuple<integer, integer>', 'tuple<x: integer, y: integer>')
    ).toBe(false);
  });

  it('should *not* match a non-indexed collection', () => {
    expect(isSubtype('set<integer>', 'indexed_collection<number>')).toBe(false);
    expect(isSubtype('dictionary< integer>', 'indexed_collection')).toBe(false);
  });
});

describe('reduceType Tests', () => {
  // Helper function to parse and reduce a type string
  function reduce(typeStr: string) {
    return reduceType(parseType(typeStr)).toString();
  }

  // Test Cases for Union Types

  it('should reduce redundant union types', () => {
    expect(reduce('boolean | boolean')).toMatch('boolean');
  });

  it('should reduce a union type to its supertype (REVIEW.md F10)', () => {
    // A union keeps the supertype: integer ⊆ number, so the union is number.
    expect(reduce('integer | number')).toMatch('number');
    expect(reduce('number | integer')).toMatch('number');
  });

  it('should reduce a union type with complex nested structures', () => {
    // (integer & real) → integer; integer | number → number.
    expect(reduce('(integer & real) | number')).toMatchInlineSnapshot(
      `"number"`
    );
  });

  // Test Cases for Intersection Types

  it('should reduce redundant intersection types', () => {
    expect(reduce('boolean & boolean')).toMatch('boolean');
  });

  it('should reduce an intersection type with a subtype', () => {
    expect(reduce('integer & number')).toMatch('integer');
  });

  it('returns the EMPTY type for incompatible intersection types', () => {
    // `never`, not `nothing`: no value is both a number and a boolean, whereas
    // `nothing` is the UNIT type, whose one member is the symbol `Nothing`.
    // Spelling the refutation with the unit type left a value in the result —
    // see the two tests below for what that leaked into.
    expect(reduce('number & boolean')).toBe('never');
  });

  it('a refuted intersection does not admit `Nothing` through a union', () => {
    // With the empty meet spelled as the unit type, the refuted arm survived
    // union reduction as a `nothing` member and the union then admitted the
    // value `Nothing`.
    expect(reduce('(number & boolean) | integer')).toBe('integer');
    expect(
      isSubtype(
        'nothing',
        reduceType(parseType('(number & boolean) | integer'))
      )
    ).toBe(false);
  });

  it('a refuted intersection empties its tuple, and never deletes the slot', () => {
    // A `nothing` slot collapses, mirroring the value-level rule that writing
    // `Nothing` into a positional slot removes it — so a refuted slot used to
    // silently change the tuple's ARITY, reducing this to `tuple<integer>`.
    // An uninhabited slot is a different thing: every slot must hold a value,
    // so one that can hold none leaves no tuple at all.
    expect(reduce('tuple<number & boolean, integer>')).toBe('never');
    expect(reduce('record{a: never}')).toBe('never');
  });

  it('an element meet that refutes yields the EMPTY collection', () => {
    // `list<never>` is the empty list, and it is a subtype of every list — the
    // right answer for a list whose element type is uninhabited.
    // `list<nothing>` would instead be "a list of `Nothing` values", which is
    // not a subtype of `list<integer>` at all.
    expect(reduce('list<integer & string>')).toBe('list<never>');
    expect(
      isSubtype(
        reduceType(parseType('list<integer & string>')),
        parseType('list<integer>')
      )
    ).toBe(true);
  });

  // An intersection of signatures is how this type system SPELLS an overload
  // set, and `isSubtype` reports one as a subtype of each of its arms. The
  // meet used to have no rule for a pair of signatures and fell through to
  // "disjoint", so every overload set written as a type reduced away — to
  // `nothing` on its own, and, because a `nothing` tuple slot collapses, to a
  // tuple of the WRONG ARITY when one sat in a tuple. Reduction runs on the
  // `TypeFrom` construction path, so this was reachable from a type value.
  describe('an intersection of signatures (an overload set) survives', () => {
    it('keeps both arms', () => {
      expect(reduce('((number) -> number) & ((string) -> string)')).toBe(
        '((number) -> number) & ((string) -> string)'
      );
    });

    it('keeps the arms in written order, which dispatch ranking ties break on', () => {
      expect(reduce('((string) -> string) & ((number) -> number)')).toBe(
        '((string) -> string) & ((number) -> number)'
      );
    });

    it('flattens nested arms, so the reduced form is associative', () => {
      const flat =
        '((number) -> number) & ((string) -> string) & ((boolean) -> boolean)';
      expect(
        reduce(
          '(((number) -> number) & ((string) -> string)) & ((boolean) -> boolean)'
        )
      ).toBe(flat);
      expect(
        reduce(
          '((number) -> number) & (((string) -> string) & ((boolean) -> boolean))'
        )
      ).toBe(flat);
    });

    it('still merges arms one of which subsumes the other', () => {
      // `(number) -> number <: (integer) -> number` (contravariant parameter),
      // so the pair is not an overload set but a single narrower signature.
      expect(reduce('((number) -> number) & ((integer) -> number)')).toBe(
        '(number) -> number'
      );
      expect(reduce('((number) -> number) & ((number) -> number)')).toBe(
        '(number) -> number'
      );
    });

    it("survives nested inside a collection and keeps a tuple's arity", () => {
      expect(reduce('list<((number) -> number) & ((string) -> string)>')).toBe(
        'list<((number) -> number) & ((string) -> string)>'
      );
      expect(
        reduce('tuple<((number) -> number) & ((string) -> string), integer>')
      ).toBe('tuple<((number) -> number) & ((string) -> string), integer>');
    });
  });

  it('collapses a pair with no shared inhabitant', () => {
    // Sharing a KIND is not a witness of sharing a value, which is why each
    // composite kind has its own rule rather than a blanket "same kind is
    // kept": tuples of different arity share no value, nor do records whose
    // common key has disjoint types.
    expect(reduce('((number) -> number) & integer')).toBe('never');
    expect(reduce('list<integer> & integer')).toBe('never');
    expect(reduce('nothing & integer')).toBe('never');
    expect(
      reduce('tuple<integer, integer> & tuple<string, string, string>')
    ).toBe('never');
    expect(reduce('record{a: integer} & record{a: boolean}')).toBe('never');
  });

  describe('tuples and records meet structurally', () => {
    it('refutes two records when one requires a key the other does not list', () => {
      // Record types are closed: a value of both has only keys that both
      // list.
      expect(reduce('record{a: integer} & record{b: string}')).toBe('never');
      expect(
        reduce('record{a: integer, b: string} & record{b: string, c: boolean}')
      ).toBe('never');
      // An optional key that the other side does not list is left out.
      expect(reduce('record{a: integer, b: string?} & record{a: real}')).toBe(
        'record{a: integer}'
      );
    });

    it('treats an `Object.prototype` member name as an ordinary record key', () => {
      // `toString`, `constructor` and friends are valid record keys, so key
      // presence must be an own-property test. A plain `elements[key]` lookup
      // found the INHERITED function and handed it to `reduceType` as a type,
      // throwing "Unknown type kind" — and only when the name arrived from the
      // right-hand operand, so the meet was order-dependent too.
      expect(
        reduce('record{a: integer, toString: string?} & record{a: integer}')
      ).toBe('record{a: integer}');
      expect(
        reduce('record{a: integer} & record{a: integer, toString: string?}')
      ).toBe('record{a: integer}');
      expect(reduce('record{a: integer} & record{constructor: string}')).toBe(
        'never'
      );
      // Still meets normally when both sides declare the prototype name.
      expect(
        reduce('record{toString: integer} & record{toString: string}')
      ).toBe('never');
    });

    it('does not let a record satisfy a key it never declared', () => {
      // The subtype test asks whether the lhs HAS each required rhs key.
      // `key in lhs.elements` answered yes for a prototype member name, so a
      // record with no `toString` key satisfied a contract requiring one.
      expect(
        isSubtype(
          parseType('record{a: integer}'),
          parseType('record{a: integer, toString: any}')
        )
      ).toBe(false);
      expect(
        isSubtype(
          parseType('record{a: integer, toString: string}'),
          parseType('record{a: integer, toString: string}')
        )
      ).toBe(true);
    });

    it('meets a key that both records declare', () => {
      expect(reduce('record{a: integer} & record{a: number}')).toBe(
        'record{a: integer}'
      );
    });

    it('empties the record when a shared key has no common value', () => {
      // `record{a: never}` is a subtype of both sides, so the type order has
      // an answer — but no value inhabits it, since a declared key must hold
      // one. The ruling takes the value reading, which is the question every
      // consumer of this meet is actually asking.
      expect(reduce('record{a: integer} & record{a: string}')).toBe('never');
    });

    it('meets tuples slot-wise', () => {
      expect(reduce('tuple<integer, string> & tuple<number, string>')).toBe(
        'tuple<integer, string>'
      );
      // An unnamed slot takes the other side's name, as `isSubtype` allows.
      expect(reduce('tuple<x: integer> & tuple<number>')).toBe(
        'tuple<x: integer>'
      );
    });

    it('empties the tuple on differing arity, an unfillable slot, or clashing names', () => {
      expect(reduce('tuple<integer, integer> & tuple<integer>')).toBe('never');
      expect(reduce('tuple<integer> & tuple<string>')).toBe('never');
      // A slot cannot be called both `x` and `y`.
      expect(reduce('tuple<x: integer> & tuple<y: integer>')).toBe('never');
    });

    it('leaves OBJECT layouts refuted, since their fields are invariant', () => {
      // Unlike a record, an object layout is exact and its fields invariant,
      // so two that are not already subtype-related share no value. The
      // parser only accepts an object literal in a type declaration, so the
      // pair is built directly.
      expect(
        typeToString(
          reduceType({
            kind: 'intersection',
            types: [
              { kind: 'object', elements: { a: 'integer' } },
              { kind: 'object', elements: { b: 'string' } },
            ],
          } as Type)
        )
      ).toBe('never');
    });
  });

  it('meets two applications of the same collection constructor elementwise', () => {
    // Never empty: the EMPTY collection inhabits both sides whatever their
    // element types say, since `[]` is `list<never>` and `never <: X` makes
    // `list<never>` a subtype of every list. Refuting the pair outright, as
    // this used to, was unsound.
    expect(reduce('list<integer> & list<string>')).toBe('list<never>');
    expect(reduce('set<integer> & set<string>')).toBe('set<never>');
    expect(reduce('dictionary<integer> & dictionary<string>')).toBe(
      'dictionary<never>'
    );
    expect(reduce('list<integer> & list<number>')).toBe('list<integer>');

    // A meet must be a subtype of both operands.
    for (const [x, y] of [
      ['list<integer>', 'list<string>'],
      ['set<integer>', 'set<string>'],
    ]) {
      const meet = reduceType({
        kind: 'intersection',
        types: [parseType(x), parseType(y)],
      } as Type);
      expect(isSubtype(meet, parseType(x))).toBe(true);
      expect(isSubtype(meet, parseType(y))).toBe(true);
    }
  });

  describe('two negations meet by De Morgan', () => {
    it('excludes the union rather than refuting the pair', () => {
      // Excluding `integer` and excluding `string` is excluding
      // `integer | string`. The pair used to fall through to the refutation at
      // the end of the meet and reduce to `never`, losing every value that is
      // neither.
      expect(reduce('!integer & !string')).toBe('!(integer | string)');
      const meet = reduceType(parseType('!integer & !string'));
      // A `boolean` is in both operands, so it must survive.
      expect(isSubtype(parseType('boolean'), parseType('!integer'))).toBe(true);
      expect(isSubtype(parseType('boolean'), parseType('!string'))).toBe(true);
      expect(isSubtype(parseType('boolean'), meet)).toBe(true);
      // And the meet is a lower bound of both, as any meet must be.
      expect(isSubtype(meet, parseType('!integer'))).toBe(true);
      expect(isSubtype(meet, parseType('!string'))).toBe(true);
    });

    it('folds an n-ary chain of negations', () => {
      // Grouping-independence comes from `flattenIntersectionMembers`, which
      // is pinned separately; this verifies the fold cooperates with it.
      expect(reduce('!integer & !string & !boolean')).toBe(
        '!(boolean | integer | string)'
      );
    });

    it('refutes a negation against a type that lies wholly inside it', () => {
      // Empty exactly when the other side admits nothing outside the excluded
      // type: every `integer` is a `number`, so nothing is left.
      expect(reduce('!number & integer')).toBe('never');
      expect(reduce('!integer & integer')).toBe('never');
    });

    it('keeps a negation against a type it only partly overlaps', () => {
      // Not empty, so it must not be refuted: `imaginary` is a `number` and is
      // provably disjoint from `integer`, so it inhabits `!integer & number`.
      // The pair is kept as the intersection it was written as.
      expect(reduce('!integer & number')).toBe('!integer & number');
      const meet = reduceType(parseType('!integer & number'));
      expect(isSubtype(parseType('imaginary'), parseType('!integer'))).toBe(
        true
      );
      expect(isSubtype(parseType('imaginary'), parseType('number'))).toBe(true);
      expect(isSubtype(parseType('imaginary'), meet)).toBe(true);
    });

    it('returns the other side when it lies wholly outside the negation', () => {
      // Settled by the subtype tests before the negation rules run: a
      // `boolean` is provably disjoint from `integer`, so it is already a
      // subtype of `!integer`.
      expect(reduce('!integer & boolean')).toBe('boolean');
      expect(reduce('!nothing & integer')).toBe('integer');
    });
  });

  describe('`broadcastable` meets by expanding to the union it denotes', () => {
    // `broadcastable<T>` is exactly `T | indexed_collection<T>`, so its meet
    // distributes over those two arms. Meeting two broadcastables elementwise
    // instead silently drops the cross terms, and the loss is not hypothetical
    // — see the witness test below, which is what an "is the meet a subtype of
    // both operands?" check cannot catch, since an under-approximation passes
    // that test too.
    const meetOf = (x: string, y: string): Type =>
      reduceType({
        kind: 'intersection',
        types: [parseType(x), parseType(y)],
      } as Type);

    it('keeps every type that inhabits both operands', () => {
      // A collection-shaped element type is real usage, not a curiosity:
      // `broadcastable<vector<n>>` is what a vector-valued call produces, and
      // is declared in `library/arithmetic.ts` and `collection-utils.ts`.
      //
      // A `vector<3>` inhabits `broadcastable<vector<3>>` through its scalar
      // arm and `broadcastable<number>` through its collection arm — a vector
      // of numbers is itself a collection of numbers — so it must survive the
      // meet.
      // Meeting the two element types instead gave `broadcastable<never>`,
      // silently dropping it.
      const x = 'broadcastable<vector<3>>';
      const y = 'broadcastable<number>';
      const witness = parseType('vector<3>');
      expect(isSubtype(witness, parseType(x))).toBe(true);
      expect(isSubtype(witness, parseType(y))).toBe(true);
      expect(isSubtype(witness, meetOf(x, y))).toBe(true);
    });

    it('does not widen to the other operand', () => {
      // `broadcastable<number>` is not the meet above, even though it looks
      // like the "simpler" answer: a bare `number` does not inhabit
      // `broadcastable<vector<3>>`, whose scalar arm is `vector<3>`.
      expect(
        isSubtype(
          parseType('broadcastable<number>'),
          parseType('broadcastable<vector<3>>')
        )
      ).toBe(false);
    });

    it('reduces two disjoint element types to the empty collection', () => {
      // `broadcastable<T>` is `T | list<T>`. Both scalar arms and both cross
      // terms are empty, leaving only `list<never>` — the empty list, which
      // does inhabit both, so the pair must not refute.
      // Since 2026-10-22 both collection arms are tensors (a string cannot
      // hold a list), so the empty collection is spelled `tensor<never>`.
      const m = meetOf('broadcastable<integer>', 'broadcastable<string>');
      expect(typeToString(m)).toBe('tensor<never>');
      expect(isSubtype(parseType('list<never>'), m)).toBe(true);
    });

    it('keeps the `broadcastable` spelling when one side subsumes the other', () => {
      // Subtype-related pairs are settled before the expansion runs, so the
      // narrower operand is returned as written rather than as a union.
      expect(reduce('broadcastable<integer> & broadcastable<number>')).toBe(
        'broadcastable<integer>'
      );
    });
  });

  it('refutes two lists whose SHAPES differ, which is not an elementwise question', () => {
    // No value is both a 2-vector and a 3-vector, so the elementwise meet does
    // not apply and the pair stays refuted.
    expect(reduce('list<integer^2> & list<integer^3>')).toBe('never');
  });

  it('reduces an overload set to a fixed point, so settling is idempotent', () => {
    // A member that merges keeps being offered to the remaining members: the
    // merged arm is narrower than either side and may absorb arms neither side
    // did. `(any) -> integer` is a subtype of both other arms here (parameters
    // are contravariant), but it is written last, so a fold that stopped at the
    // first merge left a second arm behind — and reducing THAT output again
    // dropped it, which `settleTypeText` cannot afford.
    const t =
      '((number) -> number) & ((integer) -> integer) & ((any) -> integer)';
    expect(reduce(t)).toBe('(any) -> integer');
    expect(reduce(reduce(t))).toBe('(any) -> integer');
  });

  it('distributes a union over an overload-set meet', () => {
    // `meet2` reports "no rule for this pair" out of band rather than by
    // returning the pair, because `meetUnion` legitimately RETURNS an
    // intersection — its single surviving member — and a caller that read that
    // by kind mistook the computed answer for a give-up marker and kept the
    // undistributed union instead.
    expect(
      reduce('(((number) -> number) | integer) & ((string) -> string)')
    ).toBe('((number) -> number) & ((string) -> string)');
  });

  // Test Cases for Tuple Types

  it('should reduce tuple types by reducing each element', () => {
    expect(
      reduce('tuple<x: integer, y: boolean | boolean>')
    ).toMatchInlineSnapshot(`"tuple<x: integer, y: boolean>"`);
  });

  it('should reduce complex nested tuple types', () => {
    expect(
      reduce('tuple<x: integer & number, y: boolean | boolean>')
    ).toMatchInlineSnapshot(`"tuple<x: integer, y: boolean>"`);
  });

  // Test Cases for Collection Types

  it('should reduce collection types by reducing the element type', () => {
    expect(reduce('matrix<(integer | integer)^(2x3)>')).toMatchInlineSnapshot(
      `"matrix<integer^(2x3)>"`
    );
  });

  it('should handle collections with complex nested types', () => {
    expect(reduce('matrix<(integer & number)^(2x3)>')).toMatchInlineSnapshot(
      `"matrix<integer^(2x3)>"`
    );
  });

  it('should handle lists of anything', () => {
    expect(reduce('list<any>')).toMatchInlineSnapshot(`"list<any>"`);
  });

  it('should handle lists of nothing', () => {
    expect(reduce('list<nothing>')).toMatchInlineSnapshot(`"list<nothing>"`);
  });

  it('should handle sets of anything', () => {
    expect(reduce('set<any>')).toMatchInlineSnapshot(`"set<any>"`);
  });

  it('should handle sets of nothing', () => {
    expect(reduce('set<nothing>')).toMatchInlineSnapshot(`"set<nothing>"`);
  });

  it('should handle dictionaries of nothing', () => {
    // A `Nothing`-valued entry collapses (slot rule), so the only inhabitant
    // is the empty dictionary — preserved like `list<nothing>`/`set<nothing>`
    // (this reduced to `error` until 2026-08-18).
    expect(reduce('dictionary<nothing>')).toMatchInlineSnapshot(
      `"dictionary<nothing>"`
    );
  });

  it('preserves explicit collection content contracts', () => {
    expect(reduce('collection<any>')).toBe('collection<any>');
    expect(reduce('collection<unknown>')).toBe('collection<unknown>');
  });

  // Test Cases for Function Signatures

  it('should reduce function signatures by reducing each argument', () => {
    expect(
      reduce('(x: integer | integer) -> boolean & boolean')
    ).toMatchInlineSnapshot(`"(x: integer) -> boolean"`);
  });
});

describe('Type References', () => {
  const typeResolver = {
    get names() {
      return [];
    },
    forward: (name: string) => {
      return {
        kind: 'reference',
        name,
        alias: false,
        def: undefined,
      } as TypeReference;
    },
    resolve: (name: string) => {
      if (name === 'Point') {
        return {
          kind: 'reference',
          name,
          alias: false, // nominal
          def: {
            kind: 'tuple',
            elements: [
              { name: 'x', type: 'number' },
              { name: 'y', type: 'number' },
            ],
          },
        } as TypeReference;
      }
      if (name === 'PointAlias') {
        return {
          kind: 'reference',
          name,
          alias: true, // structural
          def: {
            kind: 'tuple',
            elements: [
              { name: 'x', type: 'number' },
              { name: 'y', type: 'number' },
            ],
          },
        } as TypeReference;
      }
      return undefined;
    },
  };

  const pointType = parseType('Point', typeResolver);
  const pointAliasType = parseType('PointAlias', typeResolver);

  it('should parse a simple type reference', () => {
    expect(pointType).toMatchInlineSnapshot(`
      {
        "alias": false,
        "def": {
          "elements": [
            {
              "name": "x",
              "type": "number",
            },
            {
              "name": "y",
              "type": "number",
            },
          ],
          "kind": "tuple",
        },
        "kind": "reference",
        "name": "Point",
      }
    `);
  });

  it('should not match a tuple with a nominal type', () => {
    expect(
      isSubtype(parseType('tuple<x:number, y:number>', typeResolver), pointType)
    ).toBe(false);
  });

  it('should match a tuple with a structural type', () => {
    expect(
      isSubtype(
        parseType('tuple<x:number, y:number>', typeResolver),
        pointAliasType
      )
    ).toBe(true);
  });

  it('should parse a forward type reference in an expression type inside a function signature', () => {
    const forwardResolver = {
      get names() {
        return [];
      },
      forward: (name: string) => {
        return {
          kind: 'reference',
          name,
          alias: false,
          def: undefined,
        } as TypeReference;
      },
      resolve: (name: string) => {
        if (name === 'ErrorCode') {
          return {
            kind: 'reference',
            name,
            alias: false,
            def: undefined,
          } as TypeReference;
        }
        return undefined;
      },
    };

    // The original motivating case: should parse without throwing an exception
    expect(
      parseType(
        '((string|expression<ErrorCode>), expression?) -> nothing',
        forwardResolver
      )
    ).toMatchInlineSnapshot(`
      {
        "args": [
          {
            "type": {
              "kind": "union",
              "types": [
                "string",
                {
                  "kind": "expression",
                  "operator": "ErrorCode",
                },
              ],
            },
          },
        ],
        "kind": "signature",
        "optArgs": [
          {
            "type": "expression",
          },
        ],
        "result": "nothing",
      }
    `);
  });

  it('should parse a recursive type reference', () => {
    const nodeType = {
      kind: 'reference',
      name: 'node',
      alias: false,
      def: undefined,
    } as TypeReference;

    const recursiveTypeResolver = {
      get names() {
        return [];
      },
      forward: (name: string) => {
        return {
          kind: 'reference',
          name,
          alias: false,
          def: undefined,
        } as TypeReference;
      },
      resolve: (name: string) => {
        if (name === 'node') return nodeType;

        return undefined;
      },
    };

    expect(
      parseType(
        'record{parent:node | nothing, left: node | nothing, right: node | nothing}',
        recursiveTypeResolver
      )
    ).toMatchInlineSnapshot(`
      {
        "elements": {
          "left": {
            "kind": "union",
            "types": [
              {
                "alias": false,
                "def": undefined,
                "kind": "reference",
                "name": "node",
              },
              "nothing",
            ],
          },
          "parent": {
            "kind": "union",
            "types": [
              {
                "alias": false,
                "def": undefined,
                "kind": "reference",
                "name": "node",
              },
              "nothing",
            ],
          },
          "right": {
            "kind": "union",
            "types": [
              {
                "alias": false,
                "def": undefined,
                "kind": "reference",
                "name": "node",
              },
              "nothing",
            ],
          },
        },
        "kind": "record",
      }
    `);
    expect(nodeType).toMatchInlineSnapshot(`
      {
        "alias": false,
        "def": undefined,
        "kind": "reference",
        "name": "node",
      }
    `);
  });
});

describe('Paren disambiguation (grouped type vs function signature)', () => {
  it('should parse grouped union type', () => {
    expect(parseType('(string | number)')).toMatchInlineSnapshot(`
      {
        "kind": "union",
        "types": [
          "string",
          "number",
        ],
      }
    `);
  });

  it('should parse nested group', () => {
    expect(parseType('((integer))')).toMatchInlineSnapshot(`"integer"`);
  });

  it('should parse parenthesized tuple arg in function signature', () => {
    expect(parseType('((string, number)) -> boolean')).toMatchInlineSnapshot(`
      {
        "args": [
          {
            "type": {
              "elements": [
                {
                  "type": "string",
                },
                {
                  "type": "number",
                },
              ],
              "kind": "tuple",
            },
          },
        ],
        "kind": "signature",
        "result": "boolean",
      }
    `);
  });

  it('should parse higher-order function signature (function type as argument)', () => {
    expect(parseType('((number) -> boolean, string) -> nothing'))
      .toMatchInlineSnapshot(`
      {
        "args": [
          {
            "type": {
              "args": [
                {
                  "type": "number",
                },
              ],
              "kind": "signature",
              "result": "boolean",
            },
          },
          {
            "type": "string",
          },
        ],
        "kind": "signature",
        "result": "nothing",
      }
    `);
  });

  it('should parse named function-typed argument', () => {
    expect(parseType('(f: (x: number) -> number) -> string'))
      .toMatchInlineSnapshot(`
      {
        "args": [
          {
            "name": "f",
            "type": {
              "args": [
                {
                  "name": "x",
                  "type": "number",
                },
              ],
              "kind": "signature",
              "result": "number",
            },
          },
        ],
        "kind": "signature",
        "result": "string",
      }
    `);
  });
});

// Type-system correctness fixes from REVIEW.md (F11–F17).
describe('Type-system correctness (REVIEW.md F11–F17)', () => {
  const ts = (t: any) => typeToString(t);

  // F11: reduceListType dropped `-1` ("any size") dimensions and returned
  // `nothing`, so a bare `matrix` annihilated any intersection.
  it('F11: a bare `matrix` reduces to `matrix`, not `nothing`', () => {
    expect(ts(reduceType(parseType('matrix')!))).toBe('matrix');
    expect(ts(reduceType(parseType('matrix<integer>')!))).toBe(
      'matrix<integer>'
    );
  });

  // F12: isValidType was missing the value/symbol/expression/numeric object
  // kinds and listed a non-existent `function` kind.
  it('F12: isValidType accepts value/symbol/expression/numeric kinds', () => {
    expect(isValidType({ kind: 'value', value: 3 } as any)).toBe(true);
    expect(isValidType({ kind: 'symbol' } as any)).toBe(true);
    expect(isValidType({ kind: 'expression' } as any)).toBe(true);
    expect(isValidType({ kind: 'numeric', baseType: 'integer' } as any)).toBe(
      true
    );
  });

  // F13: `never` is the bottom type — a subtype of every type, including
  // itself (reflexivity) and structured types.
  it('F13: `never` is a subtype of every type', () => {
    expect(isSubtype('never', 'never')).toBe(true);
    expect(isSubtype('never', 'integer')).toBe(true);
    expect(isSubtype('never', parseType('list<integer>')!)).toBe(true);
  });

  // F14: `narrow` of two disjoint types is `never` (it must not *widen* to a
  // common supertype).
  it('a rank-1 tensor met with a plain list of lists never has list cells (CE-17)', () => {
    const n = (x: string, y: string) => ts(narrow(parseType(x), parseType(y)));
    const r = (x: string, y: string) =>
      ts(reduceType(parseType(`${x} & ${y}`)));
    for (const f of [n, r]) {
      // No value of rank 1 has list cells, so a fixed positive length has
      // no value. (The answer was `list<list^3>` and `list<list<any^2>^2>`,
      // which the parser refuses.)
      expect(f('list<any^3>', 'list<list>')).toBe('never');
      expect(f('list<unknown^2>', 'list<list<any^2>>')).toBe('never');
      expect(f('list<integer^2>', 'list<list<integer^3>>')).toBe('never');
      // An open length keeps the empty list.
      expect(f('vector<unknown>', 'list<list<any^2>>')).toBe('list<never>');
    }
  });

  it('narrow of collections of different kinds that share values agrees with the reducer', () => {
    const n = (x: string, y: string) => ts(narrow(parseType(x), parseType(y)));
    expect(n('matrix<number>', 'collection<vector<integer>>')).toBe(
      'matrix<integer>'
    );
    expect(n('collection<vector<integer>>', 'matrix<number>')).toBe(
      'matrix<integer>'
    );
    // A pair the reducer keeps as an intersection is kept, not `never`
    expect(n('matrix<number>', 'list<vector<integer>>')).not.toBe('never');
    // Collections with no value in common stay `never`
    expect(n('matrix<number>', 'collection<string>')).toBe('never');
  });

  it('F14: narrow of disjoint types is `never`', () => {
    expect(ts(narrow('integer', 'string'))).toBe('never');
    expect(ts(narrow('integer', 'boolean'))).toBe('never');
    // A genuine subtype relation is preserved (narrowest of the two).
    expect(ts(narrow('integer', 'real'))).toBe('integer');
  });

  // F17: the parser must reject invalid numeric ranges (inverted or NaN
  // bounds), like the previous parser did.
  it('F17: invalid numeric ranges are rejected', () => {
    expect(() => parseType('integer<10..0>')).toThrow();
    expect(() => parseType('integer<nan..10>')).toThrow();
    // Valid ranges still parse.
    expect(ts(parseType('integer<0..10>')!)).toBe('integer<0..10>');
  });
});

describe('NON-REAL NUMBER PREDICATES', () => {
  // `isNonRealNumber`: provably non-real (subtype of `complex`, not of
  // `real`). `couldBeNonRealNumber`: not provably real (also true for
  // supertypes of `complex` such as `number`/`any`/`unknown`). Note the
  // argument order in the latter's first check — `isSubtype('complex', t)`
  // tests that `t` is a SUPERTYPE of complex, so `real` (⊂ complex under
  // D10) does NOT satisfy it.
  it('real types are neither non-real nor possibly non-real', () => {
    for (const t of ['real', 'integer', 'rational'] as const) {
      expect(isNonRealNumber(t)).toBe(false);
      expect(couldBeNonRealNumber(t)).toBe(false);
    }
  });

  it('wide numeric types could be non-real but are not provably so', () => {
    // `number` is the type nearly every generic numeric expression carries.
    // `isNonRealNumber` reads "below `complex`, not below `real`", and
    // `number` sits ABOVE `complex`, so it answers `false` — which is what
    // keeps the compiler on its real lowering lane for generic expressions.
    for (const t of ['number', 'any', 'unknown'] as const) {
      expect(isNonRealNumber(t)).toBe(false);
      expect(couldBeNonRealNumber(t)).toBe(true);
    }
  });

  it('complex types are provably non-real', () => {
    for (const t of ['complex', 'imaginary'] as const) {
      expect(isNonRealNumber(t)).toBe(true);
      expect(couldBeNonRealNumber(t)).toBe(true);
    }
  });

  it('non-numeric types are neither', () => {
    for (const t of ['string', 'boolean', 'list<number>'] as const) {
      expect(isNonRealNumber(parseType(t))).toBe(false);
      expect(couldBeNonRealNumber(parseType(t))).toBe(false);
    }
  });
});

describe('functionResult / functionArity / hasFunctionSignature', () => {
  const t = (s: string) => parseType(s);
  const show = (x: Type | undefined) =>
    x === undefined ? 'undefined' : typeToString(x);

  it('reads a plain signature', () => {
    expect(show(functionResult(t('(integer) -> integer')))).toBe('integer');
    expect(functionArity(t('(integer, string) -> real'))).toBe(2);
    expect(hasFunctionSignature(t('(integer) -> integer'))).toBe(true);
  });

  it('JOINS the arms of an intersection — never the meet', () => {
    // `f(3)` is an `integer` and `f("a")` is a `string`, so an application
    // whose argument is unknown yields `integer | string`. The meet would be
    // the empty `integer & string`.
    const overloads = t('((integer) -> integer) & ((string) -> string)');
    expect(show(functionResult(overloads))).toBe('integer | string');
    expect(hasFunctionSignature(overloads)).toBe(true);
  });

  it('joins the arms of a union of signatures', () => {
    // The value is one of the two functions without saying which, so a call
    // returns something in the union of their results.
    const either = t('((integer) -> integer) | ((string) -> string)');
    expect(show(functionResult(either))).toBe('integer | string');
    expect(hasFunctionSignature(either)).toBe(true);
  });

  it('declines a mixed algebraic type', () => {
    // Not reliably callable — no partial arm list.
    const mixed = t('((integer) -> integer) & list<boolean>');
    expect(functionResult(mixed)).toBeUndefined();
    expect(functionArity(mixed)).toBeUndefined();
    expect(hasFunctionSignature(mixed)).toBe(false);
  });

  it('the bare `function` type: callable, unknown arity, UNKNOWN result', () => {
    // `unknown`, not `any`: it carries no information about the result, and
    // matches the `(any*) -> unknown` shape the old `functionSignature`
    // synthesized for it — which `functionResult` used to contradict.
    expect(hasFunctionSignature('function')).toBe(true);
    expect(functionArity('function')).toBeUndefined();
    expect(show(functionResult('function'))).toBe('unknown');
  });

  it('arity is fixed only when every arm agrees', () => {
    expect(functionArity(t('((integer) -> real) & ((string) -> real)'))).toBe(
      1
    );
    expect(
      functionArity(t('((integer) -> real) & ((integer, string) -> real)'))
    ).toBeUndefined();
    // Variadic or optional arguments make the arity ambiguous.
    expect(functionArity(t('(integer*) -> real'))).toBeUndefined();
    expect(functionArity(t('(integer, string?) -> real'))).toBeUndefined();
  });

  it('is not callable for a non-function type', () => {
    expect(hasFunctionSignature('string')).toBe(false);
    expect(functionResult('string')).toBeUndefined();
    expect(functionArity('string')).toBeUndefined();
    expect(functionResult(undefined)).toBeUndefined();
  });
});

describe('Signature serialization round-trip', () => {
  // `->` binds LOOSEST in the grammar: a signature's result type is read with
  // `parseUnionType()`, so it absorbs any following `&`/`|`. A signature that
  // is a MEMBER of a union/intersection/negation must therefore be
  // parenthesized by the serializer. Without that, an overload set such as
  // `((number) -> real) & ((string) -> boolean)` re-parsed as the single
  // signature `(number) -> (real & ((string) -> boolean))` — a structurally
  // different type with a byte-identical serialization.
  const roundTrips = (s: string) => {
    const t = parseType(s);
    const once = typeToString(t);
    // Serialization is a fixed point (the union serializer canonicalizes
    // member order, so compare strings rather than the parsed objects).
    expect(typeToString(parseType(once))).toBe(once);
    return once;
  };

  it('parenthesizes a signature inside an intersection', () => {
    expect(roundTrips('((number) -> real) & ((string) -> boolean)')).toBe(
      '((number) -> real) & ((string) -> boolean)'
    );
  });

  it('parenthesizes a signature inside a union', () => {
    expect(roundTrips('((number) -> real) | string')).toBe(
      '((number) -> real) | string'
    );
  });

  it('parenthesizes a signature inside a negation', () => {
    expect(roundTrips('!((number) -> real)')).toBe('!((number) -> real)');
  });

  it('round-trips a three-arm overload set', () => {
    const sig =
      '((number?) -> real) & ((set<real>, number?) -> real) & ((collection, number?) -> any)';
    expect(roundTrips(sig)).toBe(sig);
    // The arms survive as arms, rather than collapsing into one signature
    // whose result swallowed the rest.
    const t = parseType(sig) as { kind: string; types: unknown[] };
    expect(t.kind).toBe('intersection');
    expect(t.types).toHaveLength(3);
  });

  it('does NOT parenthesize a union/intersection in RESULT position', () => {
    // The result absorbs `&`/`|` unambiguously — parens would be noise.
    expect(roundTrips('(number) -> real | string')).toBe(
      '(number) -> real | string'
    );
    expect(roundTrips('(number) -> real & string')).toBe(
      '(number) -> real & string'
    );
  });

  it('does not parenthesize a signature inside a bracketed constructor', () => {
    // `list<…>`/`set<…>`/`tuple<…>` already delimit their arguments.
    expect(roundTrips('list<(number) -> real>')).toBe('list<(number) -> real>');
    expect(roundTrips('tuple<(number) -> real, string>')).toBe(
      'tuple<(number) -> real, string>'
    );
  });

  // An argument modifier (`?`, `*`, `+`) is written after the whole argument
  // type. Without parentheses, `complex | infinity+` reads as a union with a
  // variadic member instead of a variadic union.
  it('parenthesizes a modified argument built with `|`, `&` or `->`', () => {
    expect(
      roundTrips('(complex | infinity, (complex | infinity)+) -> number')
    ).toBe('(complex | infinity, (complex | infinity)+) -> number');
    expect(roundTrips('((complex | infinity)*) -> number')).toBe(
      '((complex | infinity)*) -> number'
    );
    expect(roundTrips('((complex | infinity)?) -> number')).toBe(
      '((complex | infinity)?) -> number'
    );
    expect(roundTrips('(x: (real & string)+) -> number')).toBe(
      '(x: (real & string)+) -> number'
    );
    expect(roundTrips('(h: ((real) scope -> real)?) -> boolean')).toBe(
      '(h: ((real) scope -> real)?) -> boolean'
    );
  });

  it('does NOT parenthesize an atomic or prefix modified argument', () => {
    // A negation is a prefix form, and a primitive is an atom: the modifier
    // cannot attach to a part of either.
    expect(roundTrips('(!string+) -> number')).toBe('(!string+) -> number');
    expect(roundTrips('(number, string?) -> number')).toBe(
      '(number, string?) -> number'
    );
    expect(roundTrips('(list<number | string>+) -> number')).toBe(
      '(list<number | string>+) -> number'
    );
  });

  it('does NOT parenthesize a union in a required argument', () => {
    // No modifier follows it, so there is nothing to misread.
    expect(roundTrips('(complex | infinity) -> number')).toBe(
      '(complex | infinity) -> number'
    );
  });

  // A ranged numeric, an expression type, a symbol type and a nominal
  // reference are atoms: one identifier and its own brackets. Nothing can bind
  // into them, so they are never wrapped, in any nested position.
  it('never parenthesizes an atomic constructed type', () => {
    for (const atom of ['real<0..>', 'expression<Add>', 'symbol<x>']) {
      // Union member, intersection member, negation operand.
      expect(roundTrips(`${atom} | string`)).toContain(atom);
      expect(roundTrips(`${atom} | string`)).not.toContain(`(${atom})`);
      expect(roundTrips(`${atom} & !0`)).toBe(`${atom} & !0`);
      expect(roundTrips(`!${atom}`)).toBe(`!${atom}`);
      // Required, optional and variadic argument positions.
      expect(roundTrips(`(${atom}) -> number`)).toBe(`(${atom}) -> number`);
      expect(roundTrips(`(${atom}?) -> number`)).toBe(`(${atom}?) -> number`);
      expect(roundTrips(`(${atom}+) -> number`)).toBe(`(${atom}+) -> number`);
      expect(roundTrips(`(${atom}*) -> number`)).toBe(`(${atom}*) -> number`);
      // Bracketed constructors, which delimit their own arguments.
      expect(roundTrips(`list<${atom}>`)).toBe(`list<${atom}>`);
      expect(roundTrips(`tuple<${atom}, string>`)).toBe(
        `tuple<${atom}, string>`
      );
    }
  });

  it('never parenthesizes a nominal reference', () => {
    // A reference resolves against declared types, so it is built rather than
    // parsed from a bare string here.
    const ranged = typeToString({
      kind: 'signature',
      args: [],
      optArgs: [{ type: { kind: 'reference', name: 'tree' } }],
      result: 'number',
    } as unknown as Parameters<typeof typeToString>[0]);
    expect(ranged).toBe('(tree?) -> number');
  });

  it('the serialized form is the union sort key, so an atom sorts by its name', () => {
    // The members are ordered by their SERIALIZED spelling. A spurious `(`
    // sorted ahead of every letter, so `real<0..> | nan` used to come out as
    // `(real<0..>) | nan` rather than in name order.
    expect(roundTrips('real<0..> | nan')).toBe('nan | real<0..>');
  });
});

describe('isSubtype with an intersection on the left', () => {
  // `A & B` is a member of BOTH arms, so it is a subtype of `R` as soon as ANY
  // arm is. Requiring EVERY arm was sound but so incomplete that an overload
  // set was not a subtype of its own members.
  it('an overload set is a subtype of each of its arms', () => {
    const overloads = parseType('((number) -> real) & ((string) -> boolean)');
    expect(isSubtype(overloads, parseType('(number) -> real'))).toBe(true);
    expect(isSubtype(overloads, parseType('(string) -> boolean'))).toBe(true);
  });

  it('an overload set is not a subtype of an arm it does not have', () => {
    const overloads = parseType('((number) -> real) & ((string) -> boolean)');
    expect(isSubtype(overloads, parseType('(boolean) -> string'))).toBe(false);
  });

  it('agrees with the primitive-rhs branch', () => {
    // This branch already used `some`; the composite-rhs branch now matches.
    expect(isSubtype(parseType('integer & real'), 'integer')).toBe(true);
    expect(
      isSubtype(parseType('integer & real'), parseType('list<number>'))
    ).toBe(false);
  });

  it('an overload set is a subtype of `function`', () => {
    expect(
      isSubtype(
        parseType(
          '((number) -> real) & ((set<real>, number?) -> real) & ((collection, number?) -> any)'
        ),
        'function'
      )
    ).toBe(true);
  });
});

describe('the `callback<…>` constructor is RETIRED (Design E §7)', () => {
  // Design E (`docs/TYPE-SYSTEM.md`)
  // deleted the constructor: callback slots are ordinary arrows admitted by
  // compatibility, and the spelling fails to parse with a migration hint.
  // (The union tie-break this block used to pin died with the constructor —
  // ordinary subtype absorption is all that remains.)
  it('fails to parse, with the migration hint and the parser caret', () => {
    const messageOf = (source: string): string => {
      try {
        parseType(source);
      } catch (e) {
        return (e as Error).message;
      }
      throw new Error(`Expected \`${source}\` to be rejected`);
    };
    const message = messageOf('callback<(integer) -> boolean>');
    expect(message).toContain('retired: write the arrow directly');
    expect(message).toContain('Invalid type');
  });

  it('ordinary subtype absorption is undisturbed', () => {
    const union = (...types: Type[]): string =>
      typeToString(reduceType({ kind: 'union', types }));
    expect(union('integer', 'number')).toBe('number');
    expect(union('number', 'integer')).toBe('number');
    const sig = parseType('(integer) -> boolean');
    expect(union(sig, 'function')).toBe('function');
    expect(union('function', sig)).toBe('function');
  });
});

describe('the retired `callback<…>` spelling on the Epsil annotation route', () => {
  // The annotation route reports the retirement like any other type
  // rejection: a positioned diagnostic carrying the migration hint
  // (Design E §7), anchored on the `callback` keyword itself.
  it('reports a positioned diagnostic with the migration hint', () => {
    // Imported lazily: this suite is otherwise free of engine dependencies.
    const { parseEpsil } = require('../../src/epsil/parse-epsil');
    const [, diagnostics] = parseEpsil('let x: callback<integer> = 1');
    expect(diagnostics).toHaveLength(1);
    const [diagnostic] = diagnostics;
    expect(diagnostic.severity).toBe('error');
    expect(diagnostic.message[1]).toContain(
      'retired: write the arrow directly'
    );
    // The keyword `callback` spans offsets 7–15.
    expect(diagnostic.range).toEqual([7, 15]);
  });
});

describe('the element type of an UNPARAMETERIZED collection type', () => {
  // Bare names constrain kind only. Keyed collections expose entry tuples.
  const BARE = [
    'collection',
    'indexed_collection',
    'list',
    'set',
    'tuple',
    'dictionary',
    'record',
  ] as const;

  test.each(BARE)(
    'collectionElementType(%s) has unrestricted contents',
    (type) => {
      const element = collectionElementType(parseType(type));
      if (type === 'dictionary' || type === 'record')
        expect(typeToString(element!)).toBe('tuple<string, any>');
      else expect(element).toBe('any');
    }
  );

  // `range` is the one unparameterized case whose elements ARE known — finite
  // positive integers — so it is concrete by fact, not by contract, and must
  // not be swept into the rule above.
  test('collectionElementType(range) stays `integer`', () => {
    expect(collectionElementType(parseType('range'))).toBe('integer');
  });

  // A parameterized type still reports exactly what it was given: the change
  // is about the ABSENCE of an argument, never about losing one.
  test.each([
    ['collection<integer>', 'integer'],
    ['indexed_collection<string>', 'string'],
    ['list<boolean>', 'boolean'],
  ])('collectionElementType(%s) is %s', (type, expected) => {
    expect(collectionElementType(parseType(type))).toBe(expected);
  });

  // The other spelling of the same question — what the engine reports for an
  // element actually pulled out of a bare-typed collection. Imported lazily,
  // matching the `callback<…>` block above: this suite is otherwise free of
  // engine dependencies.
  test('the extraction operators agree with the helper', () => {
    const { ComputeEngine } =
      require('../../src/compute-engine') as typeof import('../../src/compute-engine');
    const ce = new ComputeEngine();
    ce.declare('anIndexed', 'indexed_collection');
    ce.declare('aCollection', 'collection');
    expect(ce.box(['At', 'anIndexed', 1]).type.toString()).toBe('any');
    expect(ce.box(['First', 'aCollection']).type.toString()).toBe('any');
    expect(ce.box(['Last', 'anIndexed']).type.toString()).toBe('any');
  });
});

describe('a `string` actual at a BROADCASTABLE pattern is atomic', () => {
  // `string` carries a hidden element type (its grapheme clusters), so
  // type-variable binding expands it to `indexed_collection<character>` at a
  // COLLECTION-kind pattern: `(indexed_collection<T>) -> T` applied to a
  // string binds `T = character`, not `T = any`.
  //
  // `broadcastable<T>` is the deliberate exception. Strings are
  // broadcast-atomic — a scalar-parameter operator applied to a string
  // receives the WHOLE string — so `isSubtype('string', broadcastable<S>)`
  // holds only when the string itself inhabits `S`, never when `S` is the
  // element type. Binding `T = character` there named a slot the string
  // cannot inhabit: `broadcastable<character>` refuses `string`.
  //
  // The atomic actual therefore binds AS ITSELF, exactly as a `tuple` (the
  // other broadcast-atomic composite) does.

  // Imported lazily, like the blocks above: `inferTypeArguments` needs the
  // type algebra the engine installs at construction.
  const infer = (signature: string, actual: string): string | null => {
    const { ComputeEngine } =
      require('../../src/compute-engine') as typeof import('../../src/compute-engine');
    new ComputeEngine();
    const { inferTypeArguments } =
      require('../../src/common/type/instantiate') as typeof import('../../src/common/type/instantiate');
    const r = inferTypeArguments(parseType(signature) as any, [actual]);
    return r ? typeToString(r.T) : null;
  };

  test('`broadcastable<T>` vs `string` binds `T = string`, not `character`', () => {
    expect(infer('(broadcastable<T>) -> T where T', 'string')).toBe('string');
    // And the binding is coherent — the actual inhabits the slot it produced.
    expect(isSubtype('string', parseType('broadcastable<string>'))).toBe(true);
    expect(isSubtype('string', parseType('broadcastable<character>'))).toBe(
      false
    );
  });

  test('a `tuple` actual — the analogous atomic kind — binds the same way', () => {
    expect(
      infer('(broadcastable<T>) -> T where T', 'tuple<integer, integer>')
    ).toBe('tuple<integer, integer>');
  });

  test('a COLLECTION-kind pattern still expands the string', () => {
    expect(infer('(indexed_collection<T>) -> T where T', 'string')).toBe(
      'character'
    );
  });
});

describe('isSubtype on a union whose arms are one shared node (CE-315)', () => {
  // `Uₙ = Uₙ₋₁ | Uₙ₋₁` with shared nodes has 2^n paths. At depth 40 a walk
  // of every path never ends, so finishing at all shows each node is tested
  // once.
  function doubled(depth: number): Type {
    let u: Type = 'string';
    for (let i = 0; i < depth; i++) u = { kind: 'union', types: [u, u] };
    return u;
  }

  test('a primitive against the doubled union', () => {
    const u = doubled(40);
    expect(isSubtype('integer', u)).toBe(false);
    expect(isSubtype('string', u)).toBe(true);
  });

  test('a union against the doubled union', () => {
    const u = doubled(40);
    const lhs: Type = { kind: 'union', types: ['integer', 'boolean'] };
    expect(isSubtype(lhs, u)).toBe(false);
    expect(isSubtype({ kind: 'union', types: ['string', 'string'] }, u)).toBe(
      true
    );
  });
});

describe('Hexadecimal and binary number literals', () => {
  // The lexer accepts `0x…` and `0b…` literals; the parser once read them
  // with `parseFloat()`, which stops at the radix letter and gave 0.
  it.each([
    ['0x10', '16'],
    ['-0x10', '-16'],
    ['+0x10', '16'],
    ['0X1F', '31'],
    ['0b10', '2'],
    ['-0B11', '-3'],
    ['integer<0x0..0xff>', 'integer<0..255>'],
    ['integer<-0x10..0b10>', 'integer<-16..2>'],
    ['vector<0b11>', 'vector<3>'],
    ['matrix<integer^(0b11x2)>', 'matrix<integer^(3x2)>'],
    ['matrix<integer^(2x0b11)>', 'matrix<integer^(2x3)>'],
    ['tensor<integer^(2x0b11x3)>', 'tensor<integer^(2x3x3)>'],
    ['integer<0xA<..0x10>', 'integer<11..16>'],
    ['integer<0xa<..0x10>', 'integer<11..16>'],
  ])('decodes %s by its radix', (input, expected) => {
    const serialized = typeToString(parseType(input));
    expect(serialized).toBe(expected);
    // The serialized type is decimal and parses to the same type.
    expect(typeToString(parseType(serialized))).toBe(expected);
  });

  it('rounds a value past 2^53 to the nearest double, as a decimal literal is', () => {
    expect(typeToString(parseType('0x20000000000001'))).toBe(
      typeToString(parseType('9007199254740993'))
    );
  });

  it('keeps `0x` in a dimension as a zero-length axis', () => {
    expect(typeToString(parseType('matrix<integer^(0x2)>'))).toBe(
      'matrix<integer^(0x2)>'
    );
  });

  it.each([
    ['0x', '`0x` has no digits'],
    ['-0b', '`-0b` has no digits'],
    ['0b12', 'Unexpected token after type'],
    ['0x1g', 'Unexpected token after type'],
  ])('refuses %s', (input, message) => {
    expect(() => parseType(input)).toThrow(message);
  });

  it.each([
    'vector<2.5>',
    'vector<integer^2.5>',
    'matrix<integer^(2.5x2)>',
    'vector<-2>',
    'list<integer^-2>',
    'vector<0x2>',
    'vector<0X10>',
    'vector<-0x2>',
    'matrix<integer^(2x0X2)>',
    'vector<99999999999999999999>',
    'vector<1e300>',
    'matrix<integer^(2x99999999999999999999)>',
  ])('refuses the length in %s', (input) => {
    expect(() => parseType(input)).toThrow('is not a length');
  });

  it('reads the length `-0` as `0`', () => {
    const t = parseType('vector<-0>');
    expect(typeof t === 'object' && t.kind === 'list' && t.dimensions).toEqual([
      0,
    ]);
    expect(
      Object.is(
        typeof t === 'object' && t.kind === 'list' && t.dimensions?.[0],
        0
      )
    ).toBe(true);
  });

  it('keeps `-1`, the stored form of an unknown length', () => {
    expect(typeToString(parseType('list<any^-1>'))).toBe(
      typeToString(parseType('list<any^?>'))
    );
  });
});
