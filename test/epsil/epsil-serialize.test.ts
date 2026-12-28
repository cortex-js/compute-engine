import { ComputeEngine } from '../../src/compute-engine.js';
import { serializeEpsil } from '../../src/epsil/serialize-epsil.js';
import { parseEpsil } from '../../src/epsil/parse-epsil.js';
import type { MathJsonExpression } from '../../src/math-json/types.js';

describe('EPSIL SERIALIZING', () => {
  test('a product with potentially different axes retains its grouping', () => {
    const ce = new ComputeEngine();
    const body = ['Multiply', 'v', ['Multiply', 'w', 'x']] as const;
    const json = ['Function', ['Block', body], 'v', 'w', 'x'] as const;
    const f = ce.box(json);
    expect(f.json).toEqual(json);
    expect(f.toString()).toContain('v * (w * x)');
    expect(serializeEpsil(body)).toBe('v * (w * x)');
  });

  test.each([
    ['(x: real) => do { let y = x; y }', '(x: real) => {let y = x; y}'],
    ['(x: real) => ({a: x})', '(x: real) => ({"a": x})'],
    ['(x: real) => ({a: x}).a', '(x: real) => ({"a": x}.a)'],
    ['(x: real) => do { key -> x }', '(x: real) => do {key -> x}'],
  ])('arrow body %s', (input, expected) => {
    const [ast, errors] = parseEpsil(input);
    expect(errors).toEqual([]);
    const printed = serializeEpsil(ast);
    expect(printed).toBe(expected);
    expect(parseEpsil(printed)[1]).toEqual([]);
  });

  test('Numbers', () => {
    expect(serializeEpsil(1)).toMatch('1');
    expect(serializeEpsil(+1)).toMatch('1');
    expect(serializeEpsil(-123)).toMatch('-123');
    expect(serializeEpsil(-1234567.89)).toMatchInlineSnapshot(
      `"-1_234_567.89"`
    );
    expect(serializeEpsil(-1234567.89e-123)).toMatchInlineSnapshot(
      `"-1.234_567_89e-117"`
    );
    expect(serializeEpsil({ num: '-1234567.890e-123' })).toMatchInlineSnapshot(
      `"-1_234_567.890e-123"`
    );
    expect(
      serializeEpsil({ num: '-123456789012345678901234567890.890e-123' })
    ).toMatchInlineSnapshot(
      `"-123_456_789_012_345_678_901_234_567_890.890e-123"`
    );
    // Epsil's canonical infinity spelling is unsigned (`Infinity`); the
    // `+Infinity` payload spelling is input-only.
    expect(serializeEpsil({ num: '+Infinity' })).toBe('Infinity');
    expect(serializeEpsil({ num: '-Infinity' })).toBe('-Infinity');
    expect(serializeEpsil({ num: 'NaN' })).toMatch('NaN');
    expect(serializeEpsil({ num: 'Infinity' })).toBe('Infinity');

    // Repeating pattern
    expect(
      serializeEpsil({ num: '3.123456785678567856785678567856785678' })
    ).toMatchInlineSnapshot(
      `"3.123_456_785_678_567_856_785_678_567_856_785_678"`
    );

    expect(
      serializeEpsil({ num: '0.1234567872368237462387623876' })
    ).toMatchInlineSnapshot(`"0.123_456_787_236_823_746_238_762_387_6"`);
  });

  describe('Number formatting options', () => {
    const NONE = { digitGroup: 0 } as const;
    const EMPTY = { digitGroupSeparator: '' } as const;

    const reparse = (src: string) =>
      JSON.stringify(parseEpsil(src)[0], (k, v) =>
        k === 'sourceOffsets' ? undefined : v
      );

    it('groups with _ by default', () => {
      expect(serializeEpsil(3811)).toBe('3_811');
      expect(serializeEpsil(12345.678)).toBe('12_345.678');
    });

    const cases: [string, MathJsonExpression, string][] = [
      ['integer', 3811, '3811'],
      ['negative integer', -3811, '-3811'],
      ['decimal', 12345.678, '12345.678'],
      [
        'big integer',
        { num: '123456789012345678901234567890' },
        '123456789012345678901234567890',
      ],
      ['rational', ['Rational', 3811, 7000], '3811 / 7000'],
    ];

    describe.each([
      ['digitGroup: 0', NONE],
      ["digitGroupSeparator: ''", EMPTY],
      ['digitGroup: [0, 0]', { digitGroup: [0, 0] as [number, number] }],
    ])('%s', (_name, numberFormat) => {
      it.each(cases)('%s', (_n, expr, expected) => {
        const out = serializeEpsil(expr, { numberFormat });
        expect(out).toBe(expected);
        // Same expression as the grouped spelling
        expect(reparse(out)).toBe(reparse(serializeEpsil(expr)));
      });
    });

    it('reaches nested numbers', () => {
      expect(
        serializeEpsil(['Add', ['Multiply', 3811, 'x'], 12345], {
          numberFormat: NONE,
        })
      ).toBe('3811x + 12345');
    });

    it('does not leak into later calls', () => {
      serializeEpsil(3811, { numberFormat: NONE });
      expect(serializeEpsil(3811)).toBe('3_811');
    });

    it('rejects a separator that would not read back', () => {
      expect(() =>
        serializeEpsil(3811, { numberFormat: { digitGroupSeparator: ',' } })
      ).toThrow(RangeError);
    });
  });

  test('BaseForm', () => {
    expect(serializeEpsil(['BaseForm', { num: '00012.1875000' }, 10])).toMatch(
      '12.187_500_0'
    );
    expect(serializeEpsil(['BaseForm', 42, 2])).toMatch('0b101010');
    expect(serializeEpsil(['BaseForm', 12.1875, 16])).toMatch('0x3.0cp2'); // Also:'0xc.3p0'
    expect(serializeEpsil(['BaseForm', 3.14, 16])).toMatch(
      '0x3.23d70a3d70a3ep0' // Also '0x1.91eb851eb851fp+1'
    );
    expect(serializeEpsil(['BaseForm', 1024.0, 16])).toMatch('0x400');
    expect(serializeEpsil(['BaseForm', 1 / 16, 16])).toMatch('0x1.0p-4');
    expect(serializeEpsil(['BaseForm', 1 / 256, 16])).toMatch('0x1.0p-8');
    expect(serializeEpsil(['BaseForm', 1 / 16 + 1 / 256, 16])).toMatch(
      '0x1.1p-4'
    );
    expect(serializeEpsil(['BaseForm', 1 / 1024, 16])).toMatch('0x1.0p-10');
  });
});

describe('EPSIL SERIALIZING COMMENTS', () => {
  test('Comment', () => {
    expect(
      serializeEpsil({
        fn: ['Multiply', 'Pi', 'x'],
        comment: 'This is a single line-comment',
      })
    ).toMatchInlineSnapshot(`"/* This is a single line-comment */pi * x"`);
    expect(
      serializeEpsil({
        fn: ['Multiply', 'Pi', 'x'],
        comment: 'This is a multi-line-comment\nThis is the second line.',
      })
    ).toMatchInlineSnapshot(`
      "/* This is a multi-line-comment
      This is the second line. */pi * x"
    `);
    expect(
      serializeEpsil({
        fn: ['Add', 21, 20, 1],
        wikidata: 'Q42',
      })
    ).toMatchInlineSnapshot(`"21 + 20 + 1"`);
  });
});

describe('EPSIL SERIALIZING SPACES', () => {
  test('Spacing', () => {
    expect(serializeEpsil(['Multiply', 'Pi', 'x'])).toMatchInlineSnapshot(
      `"pi * x"`
    );
  });
});

describe('EPSIL SERIALIZING STRINGS', () => {
  test('Strings', () => {
    expect(serializeEpsil("''")).toMatch('');
    expect(serializeEpsil("'x'")).toMatchInlineSnapshot(`""x""`);
    expect(serializeEpsil("'hello world'")).toMatchInlineSnapshot(
      `""hello world""`
    );
  });

  test('Interpolated strings', () => {
    expect(serializeEpsil(['String'])).toMatch('""');
    expect(serializeEpsil(['String', "'hello world'"])).toMatch(
      '"hello world"'
    );
    expect(serializeEpsil(['String', "'hello'", "'world'"])).toMatch(
      '"helloworld"'
    );
    expect(serializeEpsil(['String', "'hello'", 'world'])).toMatch(
      '"hello{world}"'
    );
    expect(serializeEpsil(['String', "'hello'", ['Add', 2, 3, 5]])).toMatch(
      '"hello{2 + 3 + 5}"'
    );
    expect(serializeEpsil(['String', "'hello'", ['Add', 2, 3, 'x']])).toMatch(
      '"hello{2 + 3 + x}"'
    );
    expect(
      serializeEpsil(['String', "'hello'", ['Multiply', ['Add', 2, 3], 'x']])
    ).toMatch('"hello{(2 + 3) * x}"');
  });

  test('Strings preserve literal braces alongside interpolations', () => {
    const literal = { str: '{x} \\{name}' };
    const text = serializeEpsil(literal);
    expect(text).toBe(String.raw`"\{x\} \\\{name\}"`);
    const [value, diagnostics] = parseEpsil(text);
    expect(diagnostics).toEqual([]);
    expect(value).toMatchObject({ fn: ['Program', literal] });
    expect(serializeEpsil(['String', { str: '{' }, 'x', { str: '}' }])).toBe(
      String.raw`"\{{x}\}"`
    );
  });

  test('Interpolated strings stay on one line even at a narrow margin', () => {
    const [expr, diagnostics] = parseEpsil(
      '"classification: {match a { 1 => 2; _ => 3 }}"'
    );
    expect(diagnostics).toEqual([]);
    const text = serializeEpsil(expr, { margin: 8, softMargin: 4 });
    expect(text).not.toContain('\n');
    expect(parseEpsil(text)[1]).toEqual([]);
  });

  test('Strings escaping', () => {
    expect(serializeEpsil(['Print', "'hello 21 \"world'"])).toMatch(
      'print("hello 21 \\"world")'
    );
    expect(serializeEpsil(['Print', "'hello\n world'"])).toMatch(
      'print("hello\\n world")'
    );
    expect(serializeEpsil(['Print', "'hello\u000a world'"])).toMatch(
      'print("hello\\n world")'
    );
    expect(serializeEpsil(['Print', "'LaTeX loves \\'"])).toMatch(
      'print("LaTeX loves \\\\")'
    );
    expect(serializeEpsil(['Print', "'hello'", "'\nworld'"])).toMatch(
      'print("hello", "\\nworld")'
    );
  });
});
describe('EPSIL SERIALIZING SYMBOLS', () => {
  test('Symbols (not wrapped)', () => {
    expect(serializeEpsil('x')).toMatch('x');
    expect(serializeEpsil('symbol')).toMatch('symbol');
    expect(serializeEpsil('x12')).toMatch('x12');
    expect(serializeEpsil('😀')).toMatch('😀');
    expect(serializeEpsil('👨🏻‍🎤')).toMatch('👨🏻‍🎤');
    expect(serializeEpsil('🤯')).toMatch('🤯');
    expect(serializeEpsil('🤯😭')).toMatch('🤯😭');
    expect(serializeEpsil('Mind🤯')).toMatch('Mind🤯'); // Mix of emojis and other things
    expect(serializeEpsil({ sym: 'x' })).toMatch('x');
    expect(serializeEpsil({ sym: '12' })).toMatch('12');
    expect(serializeEpsil({ sym: 'symbol' })).toMatch('symbol');
    // Not a reserved word
    expect(serializeEpsil('new2')).toMatch('new2');
    expect(serializeEpsil('_f')).toMatch('_f');
    expect(serializeEpsil('_')).toMatch('_');
  });

  test('Escaped Symbols', () => {
    expect(serializeEpsil('`a\u0000b`')).toMatch('`a\\0b`'); // Include a null char
    expect(serializeEpsil('`a\tb`')).toMatch('`a\\tb`'); // Include a tab
    expect(serializeEpsil('`a\nb`')).toMatch('`a\\nb`'); // Include a linebreak
    expect(serializeEpsil('`a\u0003b`')).toMatch('`a\\u0003b`'); // Include a ETX (END OF TEXT)
    expect(serializeEpsil('`a\u007fb`')).toMatch('`a\\u007fb`'); // Include a delete char
  });

  test('Verbatim symbols', () => {
    // A word the grammar claims has no plain spelling
    expect(serializeEpsil('while')).toMatch('`while`');
    expect(serializeEpsil('NaN')).toMatch('`NaN`');
    // …but a merely-reserved word is an ordinary identifier and stays plain
    expect(serializeEpsil('new')).toBe('new');
    // Contain a syntax character
    expect(serializeEpsil('`x+y`')).toMatch('`x+y`');
    // Start with a Syntax character
    expect(serializeEpsil('`\\sin`')).toMatch('`\\\\sin`');
    expect(serializeEpsil('`~f`')).toMatch('`~f`');
    expect(serializeEpsil('```')).toMatch('```');

    // Contains a non-letter/non-digit
    expect(serializeEpsil('`a+b`')).toMatch('`a+b`');
    expect(serializeEpsil('`a;b`')).toMatch('`a;b`');

    expect(serializeEpsil('`a b`')).toMatch('`a b`'); // Includes a space
    expect(serializeEpsil('`a\nb`')).toMatch('`a\\nb`');
  });

  test('Invalid Symbols', () => {
    // Contain a SPACE
    expect(serializeEpsil('`a b`')).toMatchInlineSnapshot(`"\`a b\`"`);
    // Contain a reverse solidus
    expect(serializeEpsil('`a\\b`')).toMatchInlineSnapshot(`"\`a\\\\b\`"`);
    // First char is a dollar
    expect(serializeEpsil('`$a`')).toMatchInlineSnapshot(`"\`$a\`"`);
    // First char is a left square bracket
    expect(serializeEpsil('`[a`')).toMatchInlineSnapshot(`"\`[a\`"`);
    // First char is a right square bracket
    expect(serializeEpsil('`]a`')).toMatchInlineSnapshot(`"\`]a\`"`);
    // Start with a digit
    expect(serializeEpsil('`12x`')).toMatch('12');
    // Start with a `+`
    expect(serializeEpsil('`+x`')).toMatch('');
  });
});

describe('EPSIL SERIALIZING FUNCTIONS', () => {
  test('Functions', () => {
    expect(serializeEpsil(['f'])).toMatchInlineSnapshot(`"f()"`);
    expect(serializeEpsil(['f', 'x', 1, 0])).toMatchInlineSnapshot(
      `"f(x, 1, 0)"`
    );
    expect(serializeEpsil(['foo', 'x', 1, 0])).toMatchInlineSnapshot(
      `"foo(x, 1, 0)"`
    );
    expect(serializeEpsil(['Divide', 'n', 4])).toMatchInlineSnapshot(`"n / 4"`);
  });
});

describe('EPSIL SERIALIZING DICTIONARIES', () => {
  test('Dictionaries', () => {
    // Empty dictionary
    expect(serializeEpsil({ dict: {} })).toMatchInlineSnapshot(`"{}"`);

    // Regular dictionary. A `{dict}` value is read as the engine reads it: a
    // bare string is a string and an array is a list of values, so
    // `['Add', 2, 'x']` is the list of a string, a number and a string. An
    // expression value is an expression OBJECT (`{fn: …}`).
    expect(
      serializeEpsil({
        dict: { x: 1, y: 2, z: ['Add', 2, 'x'], e: { fn: ['Add', 2, 'x'] } },
      })
    ).toMatchInlineSnapshot(
      `"{"x": 1, "y": 2, "z": ["Add", 2, "x"], "e": 2 + x}"`
    );

    // Nested dictionary
    expect(
      serializeEpsil({
        dict: { x: { dict: { a: 7, b: 5 } }, y: 2, z: ['Add', 2, 'x'] },
      })
    ).toMatchInlineSnapshot(
      `"{"x": {"a": 7, "b": 5}, "y": 2, "z": ["Add", 2, "x"]}"`
    );

    // The JSON of a boxed dictionary that holds a list, a boolean list and a
    // string — what the REPL prints for `let d = {"xs": [1, 2]}; d`. The
    // list's first element was taken for a call head and threw before.
    expect(
      serializeEpsil({
        dict: { xs: [1, 2], flags: [true, false], s: 'hi', n: [[1, 2], [3]] },
      })
    ).toMatchInlineSnapshot(
      `"{"xs": [1, 2], "flags": [True, False], "s": "hi", "n": [[1, 2], [3]]}"`
    );
    // @todo:indexed-access

    // The dictionary-object form (`{ dict: … }`) and the operator form
    // (`["Dictionary", ["KeyValuePair", …], …]`) serialize identically.
    expect(serializeEpsil({ dict: { one: 1, two: 2 } })).toEqual(
      serializeEpsil([
        'Dictionary',
        ['KeyValuePair', { str: 'one' }, 1],
        ['KeyValuePair', { str: 'two' }, 2],
      ])
    );
  });

  // A `{dict: …}` VALUE is a `DictionaryValue`, which — unlike a
  // `MathJsonExpression` — may be a JS boolean. Canonicalizing a dictionary
  // collapses the `True`/`False` symbols to booleans, so this is the shape a
  // round-tripped bag actually carries; it used to render as an EMPTY value
  // (`{"a": }`), which does not re-parse.
  test('boolean dictionary values render as the True/False symbols', () => {
    expect(
      serializeEpsil({ dict: { a: true, b: false, c: 3 } })
    ).toMatchInlineSnapshot(`"{"a": True, "b": False, "c": 3}"`);

    // The operator form and the canonicalized shorthand agree.
    expect(serializeEpsil({ dict: { a: true } })).toEqual(
      serializeEpsil(['Dictionary', ['KeyValuePair', { str: 'a' }, 'True']])
    );
  });
});

describe('EPSIL SERIALIZING COLLECTIONS', () => {
  test('Sets', () => {
    // Empty set
    expect(serializeEpsil(['Set'])).toMatchInlineSnapshot(`"set()"`);
    //Regular set
    expect(
      serializeEpsil(['Set', 5, 7, 'x', ['Add', 5, 'x', 2]])
    ).toMatchInlineSnapshot(`"set(5, 7, x, 5 + x + 2)"`);
    // Nested sets
    expect(
      serializeEpsil(['Set', 5, 7, ['Set', 7, 8, 9], ['Add', 5, 'x', 2]])
    ).toMatchInlineSnapshot(`"set(5, 7, set(7, 8, 9), 5 + x + 2)"`);

    // @todo:set membership
  });

  test('Lists', () => {
    // Empty list
    expect(serializeEpsil(['List'])).toMatchInlineSnapshot(`"[]"`);
    //Regular list
    expect(
      serializeEpsil(['List', 5, 7, 'x', ['Add', 5, 'x', 2]])
    ).toMatchInlineSnapshot(`"[5, 7, x, 5 + x + 2]"`);
    // Nested lists
    expect(
      serializeEpsil(['Set', 5, 7, ['List', 7, 8, 9], ['Add', 5, 'x', 2]])
    ).toMatchInlineSnapshot(`"set(5, 7, [7, 8, 9], 5 + x + 2)"`);
  });

  test('Sequence', () => {
    // Empty sequence
    expect(serializeEpsil(['Sequence'])).toMatchInlineSnapshot(`"Sequence()"`);
    expect(
      serializeEpsil(['Sequence', 5, 'x', 7, ['Add', 'x', 3, 'y']])
    ).toMatchInlineSnapshot(`"Sequence(5, x, 7, x + 3 + y)"`);
    expect(
      serializeEpsil(['Sequence', 2, ['Sequence', 3, 4], 5])
    ).toMatchInlineSnapshot(`"Sequence(2, Sequence(3, 4), 5)"`);
  });

  test('Tuple', () => {
    expect(serializeEpsil(['Tuple'])).toMatchInlineSnapshot(`"Tuple()"`);
    // A 2+ element tuple serializes to the parenthesized `(…)` form (Stage B),
    // which round-trips back to a `Tuple`.
    expect(
      serializeEpsil(['Tuple', 5, 'x', 7, ['Add', 'x', 3, 'y']])
    ).toMatchInlineSnapshot(`"(5, x, 7, x + 3 + y)"`);
    expect(
      serializeEpsil(['Tuple', 5, 'x', ['Tuple', 11, 13], ['Add', 'x', 3, 'y']])
    ).toMatchInlineSnapshot(`"(5, x, (11, 13), x + 3 + y)"`);
  });
});
describe('EPSIL SERIALIZING OPERATORS', () => {
  test('Operators', () => {
    expect(serializeEpsil(['Add', 'a', 'b'])).toMatchInlineSnapshot(`"a + b"`);
    // Invisible operator
    expect(serializeEpsil(['Multiply', 'a', 'b'])).toMatchInlineSnapshot(
      `"a * b"`
    );
    expect(
      serializeEpsil(['Multiply', ['Add', 'x', 1], ['Subtract', 'x', 1]])
    ).toMatchInlineSnapshot(`"(x + 1) * (x - 1)"`);
    expect(
      serializeEpsil(['Add', ['Multiply', 'x', -1], ['Multiply', 'x', 2]])
    ).toMatchInlineSnapshot(`"x * -1 + x * 2"`);
    expect(
      serializeEpsil(['Subtract', ['Negate', 'x'], -1])
    ).toMatchInlineSnapshot(`"-x - -1"`);
    expect(
      serializeEpsil(['Add', ['Multiply', 'x', 'y'], ['Multiply', 'a', 'b']])
    ).toMatchInlineSnapshot(`"x * y + a * b"`);
    expect(
      serializeEpsil(['Multiply', ['Add', 'x', 'y'], ['Add', 'a', 'b']])
    ).toMatchInlineSnapshot(`"(x + y) * (a + b)"`);
    expect(
      serializeEpsil([
        'Multiply',
        ['Multiply', 'x', 'y'],
        ['Multiply', 'a', 'b'],
      ])
    ).toBe('x * y * (a * b)');
    expect(
      serializeEpsil(['Equal', ['Multiply', 'x', 'y'], ['Add', 'a', 'b']])
    ).toMatchInlineSnapshot(`"x * y == a + b"`);
    // The equality ladder: `===` is Same; the identity-prover tier has no
    // operator spelling by design (the equivalence glyphs ≡/≢/≣ are
    // rejected — see operators.ts), so IdenticallyEqual serializes in call
    // form, which round-trips through the ordinary call syntax.
    expect(serializeEpsil(['Same', 'a', 'b'])).toMatchInlineSnapshot(
      `"a === b"`
    );
    expect(
      serializeEpsil(['IdenticallyEqual', 'a', 'b'])
    ).toMatchInlineSnapshot(`"identicallyEqual(a, b)"`);
    expect(
      serializeEpsil(['Not', ['IdenticallyEqual', 'a', 'b']])
    ).toMatchInlineSnapshot(`"not identicallyEqual(a, b)"`);
    expect(
      serializeEpsil(['And', ['And', 'x', 'y'], ['Or', 'a', 'b']])
    ).toMatchInlineSnapshot(`"x and y and (a or b)"`);
    expect(
      serializeEpsil(['And', ['And', ['Not', 'x'], 'y'], ['Or', 'a', 'b']])
    ).toMatchInlineSnapshot(`"not x and y and (a or b)"`);
    // Invisible multiplication: binary number×symbol.
    expect(serializeEpsil(['Multiply', 2, 'x'])).toMatchInlineSnapshot(`"2x"`);
    expect(
      serializeEpsil(['Multiply', 2, ['Negate', 'x']])
    ).toMatchInlineSnapshot(`"2 * -x"`);
    expect(serializeEpsil(['Multiply', 'x', 2, 'y'])).toMatchInlineSnapshot(
      `"x * 2 * y"`
    );
    expect(serializeEpsil(['Multiply', 2, 'x', 'y'])).toMatchInlineSnapshot(
      `"2 * x * y"`
    );
  });
  test('Operators re-parse to the same tree', () => {
    // A negative literal under an operator tighter than the prefix minus, and
    // an equal-precedence operand on the side its associativity does not
    // protect, are parenthesized: without the parentheses `-2 ^ 2` reads as
    // `-(2 ^ 2)`, `x ^ 2 ^ 3` as `x ^ (2 ^ 3)` and `a - b - c` as `(a - b) - c`.
    expect(serializeEpsil(['Power', -2, 2])).toBe('(-2) ^ 2');
    expect(serializeEpsil(['Power', -2, 'n'])).toBe('(-2) ^ n');
    expect(serializeEpsil(['Factorial', -2])).toBe('(-2)!');
    expect(serializeEpsil(['Power', ['Power', 'x', 2], 3])).toBe('(x ^ 2) ^ 3');
    expect(serializeEpsil(['Power', 'x', ['Power', 2, 3]])).toBe('x ^ 2 ^ 3');
    expect(serializeEpsil(['Subtract', 'a', ['Subtract', 'b', 'c']])).toBe(
      'a - (b - c)'
    );
    expect(serializeEpsil(['Subtract', ['Subtract', 'a', 'b'], 'c'])).toBe(
      'a - b - c'
    );
    expect(serializeEpsil(['Subtract', 'a', ['Add', 'b', 'c']])).toBe(
      'a - (b + c)'
    );
    expect(serializeEpsil(['Divide', 'a', ['Divide', 'b', 'c']])).toBe(
      'a / (b / c)'
    );
    // The associative heads keep their flat output.
    expect(serializeEpsil(['Add', ['Add', 'a', 'b'], ['Add', 'c', 'd']])).toBe(
      'a + b + c + d'
    );
    expect(serializeEpsil(['And', 'a', ['And', 'b', 'c']])).toBe('a and b and c');
    // ... except a right operand whose text starts with an operand of another
    // operator of the same precedence: flat, `a * x % 2 * b` reads back as
    // `((a * x) % 2) * b` (CE-1339).
    const plain = (x: unknown): unknown => {
      if (Array.isArray(x)) return x.map(plain);
      if (x !== null && typeof x === 'object') {
        const o = x as { fn?: unknown; sym?: unknown; num?: unknown };
        if (o.fn !== undefined) return plain(o.fn);
        if (o.sym !== undefined) return o.sym;
        if (o.num !== undefined) return Number(o.num);
      }
      return x;
    };
    const reparsed = (e: Parameters<typeof serializeEpsil>[0]) =>
      plain(parseEpsil(serializeEpsil(e))[0]);
    for (const [expr, text] of [
      [['Not', ['Equal', 'x', 'y']], 'not x == y'],
      [['Equal', ['Not', 'x'], 'y'], '(not x) == y'],
      [['Not', ['And', 'x', 'y']], 'not (x and y)'],
      [['Multiply', 'a', ['Multiply', ['Mod', 'x', 2], 'b']], 'a * (x % 2 * b)'],
      [
        ['Multiply', 'a', ['Multiply', ['Multiply', ['Mod', 'x', 2], 'c'], 'b']],
        'a * (x % 2 * c * b)',
      ],
      [
        ['Multiply', 'a', ['Multiply', ['Divide', 'x', 2], 'b']],
        'a * (x / 2 * b)',
      ],
      [['Add', 'a', ['Add', ['Subtract', 'x', 'y'], 'b']], 'a + (x - y + b)'],
      // On the left, and with no such first operand, the text stays flat.
      [['Multiply', ['Multiply', ['Mod', 'x', 2], 'b'], 'a'], 'x % 2 * b * a'],
    ] as const) {
      expect(serializeEpsil(expr)).toBe(text);
      expect(reparsed(expr)).toEqual(['Program', expr]);
    }
    // Keep the grouping of a right product even when its first factor
    // is a symbol. This parameter can receive a vector.
    expect(
      serializeEpsil(['Multiply', 'a', ['Multiply', 'b', ['Mod', 'x', 2]]])
    ).toBe('a * (b * (x % 2))');
    // A nested comparison is NOT a chain: `a < b < c` would read back as the
    // n-ary `Less(a, b, c)`, a different value.
    expect(serializeEpsil(['Less', 'a', ['Less', 'b', 'c']])).toBe(
      'a < (b < c)'
    );
    expect(serializeEpsil(['Less', 'a', 'b', 'c'])).toBe('a < b < c');
    // A negative literal under a looser operator needs none.
    expect(serializeEpsil(['Multiply', -2, 'x'])).toBe('-2 * x');
    // A negative literal as a RIGHT operand reads back whole.
    expect(serializeEpsil(['Power', 'x', -2])).toBe('x ^ -2');
    expect(serializeEpsil(['Add', 'a', -1])).toBe('a + -1');
  });

  test('Fancy symbols: roots and integer exponents', () => {
    // Fancy-symbol mode also spaces operators with U+205F / U+2005 and
    // separators with U+2009; fold those to ASCII spaces so the expectations
    // below read plainly. The re-parse test keeps the real output.
    const fancy = (e: Parameters<typeof serializeEpsil>[0]) =>
      serializeEpsil(e, { fancySymbols: true }).replace(
        /[\u2005\u2009\u205f]/g,
        ' '
      );
    // Radical signs; the operand is parenthesized unless the parser reads it
    // whole (a symbol, a number, a call, another radical, a superscript power).
    expect(fancy(['Sqrt', 2])).toBe('√2');
    expect(fancy(['Sqrt', 'x'])).toBe('√x');
    // A negative radicand is fenced: bare, `√-2 ^ y` would read as
    // `Sqrt(-(2 ^ y))`.
    expect(fancy(['Sqrt', -2])).toBe('√(-2)');
    expect(fancy(['Power', ['Sqrt', -2], 'y'])).toBe('√(-2) ^ y');
    expect(fancy(['Sqrt', ['f', 'x']])).toBe('√f(x)');
    expect(fancy(['Sqrt', ['Sqrt', 2]])).toBe('√√2');
    expect(fancy(['Sqrt', ['Power', 'x', 2]])).toBe('√x²');
    expect(fancy(['Sqrt', ['Add', 'x', 1]])).toBe('√(x + 1)');
    expect(fancy(['Sqrt', ['Multiply', 2, 'x']])).toBe('√(2x)');
    expect(fancy(['Sqrt', ['Power', 'x', 'y']])).toBe('√(x ^ y)');
    expect(fancy(['Root', 'x', 3])).toBe('∛x');
    expect(fancy(['Root', 'x', 4])).toBe('∜x');
    expect(fancy(['Root', 'x', 5])).toBe('root(x, 5)');
    // Superscript exponents for integer literals only.
    expect(fancy(['Power', 'x', 2])).toBe('x²');
    expect(fancy(['Power', 'x', 10])).toBe('x¹⁰');
    expect(fancy(['Power', 'x', -1])).toBe('x⁻¹');
    expect(fancy(['Power', 'x', 0])).toBe('x⁰');
    expect(fancy(['Power', 2, 2])).toBe('2²');
    expect(fancy(['Power', 'x_n', 2])).toBe('x_n²');
    expect(fancy(['Power', ['f', 'x'], 2])).toBe('f(x)²');
    expect(fancy(['Power', 'x', ['Add', 'n', 1]])).toBe('x ^ (n + 1)');
    expect(fancy(['Power', 'x', ['Rational', 1, 2]])).toBe('x ^ (1 ÷ 2)');
    // A base that would not read back whole is parenthesized.
    expect(fancy(['Power', ['Add', 'x', 1], 2])).toBe('(x + 1)²');
    expect(fancy(['Power', -2, 2])).toBe('(-2)²');
    expect(fancy(['Power', ['Negate', 'x'], 2])).toBe('(−x)²');
    expect(fancy(['Power', ['Sqrt', 'x'], 2])).toBe('(√x)²');
    expect(fancy(['Power', ['Power', 'x', 2], 3])).toBe('(x²)³');
    // The script binds tighter than every operator, as in the parser.
    expect(fancy(['Negate', ['Power', 'x', 2]])).toBe('−x²');
    expect(fancy(['Add', ['Power', 'x', 2], 1])).toBe('x² + 1');
    expect(fancy(['Multiply', 2, ['Power', 'x', 2]])).toBe('2 × x²');
    expect(fancy(['Multiply', ['Sqrt', 2], 'x'])).toBe('√2 × x');
    expect(fancy(['Factorial', ['Power', 'x', 2]])).toBe('(x²)!');
    expect(fancy(['Factorial', ['Sqrt', 'x']])).toBe('(√x)!');
    expect(fancy(['Factorial', ['Root', 'x', 3]])).toBe('(∛x)!');
    // An exponent or a degree is read from the literal's text: a value that
    // only ROUNDS to an integer keeps the ASCII spelling.
    expect(fancy(['Power', 'x', { num: '2.0000000000000001' }])).toBe(
      'x ^ 2.000_000_000_000_000_1'
    );
    expect(fancy(['Root', 'x', { num: '3.0000000000000001' }])).toBe(
      'root(x, 3.000_000_000_000_000_1)'
    );
    expect(fancy(['Power', 'x', { num: '12' }])).toBe('x¹²');
    expect(fancy(['Power', 'x', { num: '100000000000000000000' }])).toBe(
      'x ^ 100_000_000_000_000_000_000'
    );
    // A dictionary literal base is parenthesized like the other collections.
    expect(fancy(['Power', { dict: { a: 1 } }, 2])).toBe('({"a": 1})²');
    // Subscripts and the big operators stay in their call form.
    expect(fancy(['Subscript', 'x', ['Add', 'k', 1]])).toBe(
      'Subscript(x, k + 1)'
    );
    expect(fancy(['Integrate', ['Divide', 1, 'x'], 'x'])).toBe(
      'integrate(1 ÷ x, x)'
    );
    // The default output is unchanged.
    expect(serializeEpsil(['Sqrt', 2])).toBe('sqrt(2)');
    expect(serializeEpsil(['Power', 'x', 2])).toBe('x ^ 2');
  });

  test('Fancy symbols re-parse to the same tree', () => {
    const cases: Parameters<typeof serializeEpsil>[0][] = [
      ['Sqrt', 2],
      ['Sqrt', ['Add', 'x', 1]],
      ['Sqrt', ['Sqrt', 2]],
      ['Sqrt', ['Power', 'x', 2]],
      ['Sqrt', -2],
      ['Root', 'x', 3],
      ['Root', 'x', 4],
      ['Power', 'x', 10],
      ['Power', 'x', -1],
      ['Power', ['Add', 'x', 1], 2],
      ['Power', -2, 2],
      ['Power', ['Power', 'x', 2], 3],
      ['Power', ['Sqrt', 'x'], 2],
      ['Power', ['Negate', 'x'], 2],
      ['Negate', ['Power', 'x', 2]],
      ['Multiply', 2, ['Sqrt', 3]],
      ['Multiply', ['Sqrt', 2], 'x'],
      ['Factorial', ['Power', 'x', 2]],
      ['Factorial', ['Sqrt', 'x']],
      ['Power', ['Sqrt', -2], 'y'],
      ['Power', 'x', { num: '2.0000000000000001' }],
    ];
    const ce = new ComputeEngine();
    for (const c of cases) {
      const fancy = serializeEpsil(c, { fancySymbols: true });
      const [expr, diagnostics] = parseEpsil(fancy);
      expect({ fancy, diagnostics }).toEqual({ fancy, diagnostics: [] });
      // Compare as canonical boxed expressions, since a parsed number is a
      // `{num}` object and the input a plain number.
      expect(
        ce.box(expr, { form: 'raw' }).isSame(ce.box(['Program', c], { form: 'raw' }))
      ).toBe(true);
    }
  });

  test('logical words and glyphs preserve the grouping of negation', () => {
    for (const [source, text] of [
      ['!x == y', '(not x) == y'],
      ['!(x == y)', 'not x == y'],
      ['x is not list<integer>', 'x is not list<integer>'],
      ['x !in xs || y && !z', 'x not in xs or y and not z'],
    ]) {
      const [program, errors] = parseEpsil(source);
      expect(errors).toEqual([]);
      expect(serializeEpsil(program)).toBe(text);
      const glyphs = serializeEpsil(program, { fancySymbols: true });
      const [reparsed, diagnostics] = parseEpsil(glyphs);
      expect(diagnostics).toEqual([]);
      expect(serializeEpsil(reparsed)).toBe(text);
    }
  });

  test('Element', () => {
    expect(serializeEpsil(['Element', 'x', 'S'])).toMatchInlineSnapshot(
      `"x in S"`
    );
    expect(serializeEpsil(['NotElement', 'x', 'S'])).toMatchInlineSnapshot(
      `"x not in S"`
    );
  });
  test('Unary operators', () => {
    expect(serializeEpsil(['Negate'])).toMatchInlineSnapshot(`"Negate()"`);
    expect(serializeEpsil(['Negate', 2, 3])).toMatchInlineSnapshot(
      `"Negate(2, 3)"`
    );
    expect(serializeEpsil(['Negate', 1])).toMatchInlineSnapshot(`"-1"`);
    // Negate of a negative literal folds the sign in (not `--1`, which is a
    // diagnostic).
    expect(serializeEpsil(['Negate', -1])).toMatchInlineSnapshot(`"1"`);
    expect(serializeEpsil(['Negate', ['Add', 2, 3]])).toMatchInlineSnapshot(
      `"-(2 + 3)"`
    );
    expect(serializeEpsil(['Negate', 'x'])).toMatchInlineSnapshot(`"-x"`);
    expect(
      serializeEpsil(['Negate', ['Multiply', 2, 3]])
    ).toMatchInlineSnapshot(`"-(2 * 3)"`);
  });
  // Invisible multiplication is emitted only for a binary number×symbol
  // (`2x`). Everything else — n-ary products, number×group (`2(3+4)`),
  // group×group — stays explicit `*`: `2(3+4)` would round-trip fine, but
  // `(x+y)(3+4)` parses back as `Apply`, not `Multiply`, so the serializer
  // keeps a uniform explicit rule for all non-`{num}{sym}` products.
  test('Multiply', () => {
    expect(serializeEpsil(['Multiply', 2, 'x'])).toMatch('2x');
    expect(serializeEpsil(['Multiply', 'x', 2])).toMatch('x * 2');
    expect(serializeEpsil(['Multiply', 2, ['Add', 3, 4]])).toMatch(
      '2 * (3 + 4)'
    );
    expect(
      serializeEpsil(['Multiply', ['Add', 'x', 'y'], ['Add', 3, 4]])
    ).toMatch('(x + y) * (3 + 4)');
    expect(
      serializeEpsil(['Multiply', ['Multiply', 'x', 'y'], ['Add', 3, 4]])
    ).toMatch('x * y * (3 + 4)');
  });
  // `Rational` serializes as `a / b` (and re-parses as `Divide`, a documented
  // normalization). Mixed-number / invisible-plus rendering (`2½`) is out of
  // scope for v0 — the serializer never merges an `Add` into a mixed number.
  test('Plus', () => {
    expect(serializeEpsil(['Add', 2, ['Rational', 1, 2]])).toMatch('2 + 1 / 2');
    expect(serializeEpsil(['Add', 'x', ['Rational', 1, 2]])).toMatch(
      'x + 1 / 2'
    );
  });

  test('Power', () => {
    expect(serializeEpsil(['Power', 'x', -2])).toMatchInlineSnapshot(
      `"x ^ -2"`
    );
    expect(
      serializeEpsil(['Power', 'x', ['Divide', 1, 2]])
    ).toMatchInlineSnapshot(`"x ^ (1 / 2)"`);
    expect(
      serializeEpsil(['Power', ['Negate', 2], ['Negate', 3]])
    ).toMatchInlineSnapshot(`"(-2) ^ (-3)"`);
    expect(
      serializeEpsil(['Power', ['Add', 'x', 1], ['Divide', 1, 2]])
    ).toMatchInlineSnapshot(`"(x + 1) ^ (1 / 2)"`);
    expect(
      serializeEpsil(['Power', ['Multiply', 2, 'x'], ['Divide', 1, 2]])
    ).toMatchInlineSnapshot(`"(2x) ^ (1 / 2)"`);
    expect(
      serializeEpsil(['Power', ['Multiply', 2, 'x'], ['Subtract', 1, 'n']])
    ).toMatchInlineSnapshot(`"(2x) ^ (1 - n)"`);
  });

  test('Mod', () => {
    expect(serializeEpsil(['Mod', 'a', 'b'])).toMatchInlineSnapshot(`"a % b"`);
    // `%` is multiplicative-precedence, so a `+` operand parenthesizes.
    expect(
      serializeEpsil(['Mod', ['Add', 'a', 'b'], 'c'])
    ).toMatchInlineSnapshot(`"(a + b) % c"`);
    // …but a `Mod` inside an `Add` does not.
    expect(
      serializeEpsil(['Add', 'a', ['Mod', 'b', 'c']])
    ).toMatchInlineSnapshot(`"a + b % c"`);
  });

  test('Factorial', () => {
    expect(serializeEpsil(['Factorial', 5])).toMatchInlineSnapshot(`"5!"`);
    expect(serializeEpsil(['Factorial', 'n'])).toMatchInlineSnapshot(`"n!"`);
    // A call operand needs no parens (`f(x)!` re-parses as Factorial(f(x))).
    expect(serializeEpsil(['Factorial', ['f', 'x']])).toMatchInlineSnapshot(
      `"f(x)!"`
    );
    // An operator operand at or below `!`'s precedence parenthesizes.
    expect(
      serializeEpsil(['Factorial', ['Add', 'a', 'b']])
    ).toMatchInlineSnapshot(`"(a + b)!"`);
    expect(
      serializeEpsil(['Factorial', ['Power', 'x', 2]])
    ).toMatchInlineSnapshot(`"(x ^ 2)!"`);
    // A nested factorial must parenthesize — `n!!` classically means double
    // factorial, so the serializer never emits it.
    expect(
      serializeEpsil(['Factorial', ['Factorial', 'n']])
    ).toMatchInlineSnapshot(`"(n!)!"`);
    // As an operand of Power, `!` binds tighter, so no parens on the exponent.
    expect(
      serializeEpsil(['Power', 2, ['Factorial', 3]])
    ).toMatchInlineSnapshot(`"2 ^ 3!"`);
  });
});

describe('EPSIL SERIALIZING SPREAD', () => {
  test('a Spread argument serializes as `...`', () => {
    expect(serializeEpsil(['f', ['Spread', 'p']])).toBe('f(...p)');
    expect(serializeEpsil(['f', 1, ['Spread', ['Tuple', 'p', 'q']]])).toBe(
      'f(1, ...(p, q))'
    );
  });
});

// `If` has two Epsil spellings, chosen by the shape of its branches: the
// block form (`Block` branches) and the conditional expression (plain
// expression branches). A shape that is neither keeps the generic call form.
describe('EPSIL SERIALIZING IF', () => {
  const rt = (src: string) => {
    const strip = (x: any) =>
      JSON.parse(
        JSON.stringify(x, (k, v) => (k === 'sourceOffsets' ? undefined : v))
      );
    const [v] = parseEpsil(src);
    return serializeEpsil(strip(v));
  };

  test('Block branches serialize as the block form', () => {
    expect(serializeEpsil(['If', 'c', ['Block', 1], ['Block', 2]])).toBe(
      'if c {1} else {2}'
    );
    expect(serializeEpsil(['If', 'c', ['Block', 1]])).toBe('if c {1}');
    expect(
      serializeEpsil([
        'If',
        'c',
        ['Block', 1],
        ['If', 'd', ['Block', 2], ['Block', 3]],
      ])
    ).toBe('if c {1} else if d {2} else {3}');
  });

  test('expression branches serialize as the conditional form', () => {
    expect(serializeEpsil(['If', 'c', 1, 2])).toBe('1 if c else 2');
    expect(serializeEpsil(['If', ['Greater', 'x', 0], 1, 2])).toBe(
      '1 if x > 0 else 2'
    );
  });

  // The conditional binds looser than every ordinary operator, so an `If` in
  // operand position needs parentheses — without them `1 if c else 2 + 3`
  // re-parses as `If(c, 1, 2 + 3)`.
  test('a conditional in operand position is parenthesized', () => {
    expect(serializeEpsil(['Add', ['If', 'c', 1, 2], 3])).toBe(
      '(1 if c else 2) + 3'
    );
    expect(serializeEpsil(['Assign', 'x', ['If', 'c', 1, 2]])).toBe(
      'x := 1 if c else 2'
    );
  });

  // Chaining is right-nested: an `If` in the alternative needs no parentheses,
  // one in the consequent does.
  test('nested conditionals parenthesize on the left only', () => {
    expect(serializeEpsil(['If', 'c', 1, ['If', 'd', 2, 3]])).toBe(
      '1 if c else 2 if d else 3'
    );
    expect(serializeEpsil(['If', 'c', ['If', 'd', 1, 2], 3])).toBe(
      '(1 if d else 2) if c else 3'
    );
  });

  // The forms the conditional binds tighter than take no parentheses on the
  // right, and do take them when they are the consequent.
  test('parenthesization follows the precedence on both sides', () => {
    expect(
      serializeEpsil(['KeyValuePair', { str: 'k' }, ['If', 'c', 1, 2]])
    ).toBe('"k" -> 1 if c else 2');
    expect(
      serializeEpsil(['If', 'c', ['KeyValuePair', { str: 'k' }, 1], 2])
    ).toBe('("k" -> 1) if c else 2');
    expect(serializeEpsil(['Pipe', 'xs', ['If', 'c', 'f', 'g']])).toBe(
      'xs |> f if c else g'
    );
    expect(serializeEpsil(['If', 'c', ['Or', 'a', 'b'], 'd'])).toBe(
      'a or b if c else d'
    );
    expect(serializeEpsil(['Or', ['If', 'c', 'a', 'b'], 'd'])).toBe(
      '(a if c else b) or d'
    );
  });

  test('shapes with neither spelling keep the generic call form', () => {
    // Mixed branches — a `Block` consequent with an expression alternative.
    expect(serializeEpsil(['If', 'c', ['Block', 1], 2])).toBe(
      'If(c, do {1}, 2)'
    );
    // No else: there is no conditional spelling for a missing branch.
    expect(serializeEpsil(['If', 'c', 1])).toBe('If(c, 1)');
  });

  test('both forms round-trip from source', () => {
    expect(rt('if c { 1 } else { 2 }')).toBe('if c {1} else {2}');
    expect(rt('if c { 1 } else if d { 2 } else { 3 }')).toBe(
      'if c {1} else if d {2} else {3}'
    );
    expect(rt('if c { let x = 1\n x + 1 }')).toBe('if c {let x = 1; x + 1}');
    expect(rt('1 if c else 2')).toBe('1 if c else 2');
    expect(rt('x = 1 if c else 2')).toBe('x := 1 if c else 2');
    expect(rt('1 if c else 2 if d else 3')).toBe('1 if c else 2 if d else 3');
    expect(rt('x + if c { 1 } else { 2 }')).toBe('x + (if c {1} else {2})');
  });
});

// `Declare` reconstructs the `let`/`const` statement syntax; shapes with no
// such spelling (extra attributes, a computed name) keep the generic form.
describe('EPSIL SERIALIZING DECLARATIONS', () => {
  const rt = (src: string) => {
    const strip = (x: any) =>
      JSON.parse(
        JSON.stringify(x, (k, v) => (k === 'sourceOffsets' ? undefined : v))
      );
    const [v] = parseEpsil(src);
    return serializeEpsil(strip(v));
  };

  test('scalar declarations round-trip to their source form', () => {
    expect(rt('let x = 5')).toBe('let x = 5');
    expect(rt('const c = 6.28')).toBe('const c = 6.28');
    expect(rt('let x')).toBe('let x');
    expect(rt('let x: real')).toBe('let x: real');
    expect(rt('let x: real = 5')).toBe('let x: real = 5');
  });

  test('destructuring declarations round-trip', () => {
    expect(rt('let (x, y) = p')).toBe('let (x, y) = p');
    expect(rt('const (q, r) = divmod(17, 5)')).toBe(
      'const (q, r) = divmod(17, 5)'
    );
    expect(rt('let ((a, b), _, c) = t')).toBe('let ((a, b), _, c) = t');
  });

  test('inexpressible shapes fall back to the generic form', () => {
    expect(
      serializeEpsil([
        'Declare',
        'x',
        [
          'Dictionary',
          ['KeyValuePair', { sym: 'holdUntil' }, { str: 'never' }],
        ],
      ] as any)
    ).toBe('Declare(x, {holdUntil: "never"})');
  });

  // Canonicalizing rewrites the attributes bag into the `{dict: …}` shorthand
  // and collapses the `True` symbol to a JS boolean. Reading only the operator
  // `Dictionary` form lost the `let`/`const` spelling on that route, and the
  // boolean rendered empty (`{"constant": }`).
  test('declarations survive a canonical-box round trip', () => {
    const ce = new ComputeEngine();
    const rtBoxed = (src: string) =>
      serializeEpsil(ce.box(parseEpsil(src)[0]).json as any);

    expect(rtBoxed('let x = 5')).toBe('let x = 5');
    expect(rtBoxed('const c = 5')).toBe('const c = 5');
    expect(rtBoxed('type alias pt = tuple<integer, integer>')).toBe(
      'type alias pt = tuple<integer, integer>'
    );
    expect(rtBoxed('type alias Pair<T> = tuple<T, T>')).toBe(
      'type alias Pair<T> = tuple<T, T>'
    );
    expect(rtBoxed('type nom = tuple<integer, integer>')).toBe(
      'type nom = tuple<integer, integer>'
    );
  });

  // A parameterized NOMINAL type lowers to `typeParams` WITHOUT `alias` — a
  // bag the fallback comment used to call "a shape well-formed lowering never
  // produces", so the statement came back as
  // `DeclareType(box, "…", {typeParams: "out T"})`. The clause text is
  // bracket-free and carries the variance marker verbatim, so re-emitting it
  // inside `<…>` is the whole reconstruction.
  test('parameterized nominal `type` statements round-trip', () => {
    expect(rt('type box<T> = tuple<v: T>')).toBe('type box<T> = tuple<v: T>');
    expect(rt('type box<out T> = tuple<v: T>')).toBe(
      'type box<out T> = tuple<v: T>'
    );
    expect(rt('type box<inout T> = tuple<v: T>')).toBe(
      'type box<inout T> = tuple<v: T>'
    );
    expect(rt('type sink<in T> = tuple<accept: (T) -> nothing>')).toBe(
      'type sink<in T> = tuple<accept: (T) -> nothing>'
    );
    // A bound rides along in the same clause text.
    expect(rt('type num<T: number> = tuple<v: T>')).toBe(
      'type num<T: number> = tuple<v: T>'
    );
    // The alias and unparameterized forms are unchanged.
    expect(rt('type alias Pair<T> = tuple<T, T>')).toBe(
      'type alias Pair<T> = tuple<T, T>'
    );
    expect(rt('type alias pt = tuple<number, number>')).toBe(
      'type alias pt = tuple<number, number>'
    );
    expect(rt('type point = tuple<number, number>')).toBe(
      'type point = tuple<number, number>'
    );
  });

  // The flag is accepted in every encoding an attributes bag can carry it in,
  // matching the engine-side readers (`declareTypeStatement`, `Declare`'s
  // evaluate handler). A JS boolean is a `DictionaryValue`, so it is only
  // reachable through the `{dict: …}` shorthand — never inside the operator
  // form, where the value position holds a `MathJsonExpression`.
  test('the `constant`/`alias` flag is read in every encoding', () => {
    const constantBags = [
      [
        'Dictionary',
        ['KeyValuePair', { str: 'constant' }, 'True'],
        ['KeyValuePair', { str: 'value' }, 5],
      ],
      [
        'Dictionary',
        ['KeyValuePair', { str: 'constant' }, { str: 'True' }],
        ['KeyValuePair', { str: 'value' }, 5],
      ],
      { dict: { constant: 'True', value: 5 } },
      { dict: { constant: true, value: 5 } },
    ];
    for (const bag of constantBags)
      expect(serializeEpsil(['Declare', 'k', bag] as any)).toBe('const k = 5');

    const aliasBags = [
      ['Dictionary', ['KeyValuePair', { str: 'alias' }, 'True']],
      ['Dictionary', ['KeyValuePair', { str: 'alias' }, { str: 'True' }]],
      { dict: { alias: 'True' } },
      { dict: { alias: true } },
    ];
    for (const bag of aliasBags)
      expect(
        serializeEpsil([
          'DeclareType',
          'pt',
          { str: 'tuple<integer, integer>' },
          bag,
        ] as any)
      ).toBe('type alias pt = tuple<integer, integer>');
  });
});
