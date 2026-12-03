import { ComputeEngine } from '../../../src/compute-engine';

//
// Regression tests for the `String` and `Type` core operators (2026-07-10).
//
// - `String(…)` joined its operands' *serialized* forms, so a string
//   operand's quotes leaked into the result value: `String("x = ", 3)`
//   produced the content `"x = "3` instead of `x = 3`. This broke Epsil
//   string interpolation (`"\(x)"` lowers to `String`).
// - `Type` is lazy (it must not evaluate its operand), but a lazy operand is
//   not canonical and a non-canonical expression has no type — so `Type(y)`
//   reported "unknown" even for a symbol bound to an integer.
//

describe('String operator joins values, not serialized forms', () => {
  test('string ++ number', () => {
    const ce = new ComputeEngine();
    const s = ce.box(['String', { str: 'x = ' }, 3]).evaluate();
    expect(s.string).toBe('x = 3');
  });

  test('string ++ string', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['String', { str: 'a' }, { str: 'b' }]).evaluate().string
    ).toBe('ab');
  });

  test('empty String() is the empty string', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['String']).evaluate().string).toBe('');
  });

  test('non-string operands use their default serialization', () => {
    const ce = new ComputeEngine();
    const s = ce
      .box(['String', { str: 'value: ' }, ['Rational', 1, 2]])
      .evaluate();
    expect(s.string).toBe('value: 1/2');
  });

  test('symbol operands contribute their value', () => {
    const ce = new ComputeEngine();
    ce.assign('x', 42);
    expect(ce.box(['String', { str: 'x is ' }, 'x']).evaluate().string).toBe(
      'x is 42'
    );
  });
});

describe('StringJoin joins a collection of strings', () => {
  // `StringJoin`'s VARIADIC form was removed in Phase 2 of the strings work
  // (`docs/STRING_ROADMAP.md`, "`Join` vs. `StringJoin`"): its signature is
  // now `(collection<string | character>, separator: string?) -> string`, and
  // variadic concatenation is `Join(a, b, …)` or `"\(a)\(b)"` interpolation.
  test('n-ary concatenation is now Join', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['Join', { str: 'foo' }, { str: 'bar' }, { str: '!' }]).evaluate()
        .string
    ).toBe('foobar!');
  });

  test('an empty collection joins to the empty string', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['StringJoin', ['List']]).evaluate().string).toBe('');
  });

  test('a non-string operand is NOT coerced (it reports the type error)', () => {
    const ce = new ComputeEngine();
    // Unlike `String`, `StringJoin` does not coerce: the operand `3` is not a
    // string, so the expression never reduces to a string value. Rung 3 of
    // the error-propagation design keeps the non-coercion and changes only
    // the SHAPE of the refusal: the validation error bubbles out of the
    // frozen `StringJoin(…Error…)` tree as a bare error value. (Under the
    // narrowed signature `3` is read as the SEPARATOR, which must be a
    // string — the refusal is the same shape either way.)
    const result = ce.box(['StringJoin', { str: 'a' }, 3]).evaluate();
    expect(result.operator).toBe('Error');
    expect(result.string).toBeUndefined();
  });

  test('a single list of strings is joined', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['StringJoin', ['List', { str: 'a' }, { str: 'b' }, { str: 'c' }]])
        .evaluate().string
    ).toBe('abc');
  });

  test('a single lazy collection (Map result) of strings is joined', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'StringJoin',
          ['Map', ['Function', 'c', 'c'], ['List', { str: 'a' }, { str: 'b' }]],
        ])
        .evaluate().string
    ).toBe('ab');
  });

  test('reversing the characters of a string round-trips through StringJoin', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['StringJoin', ['Reverse', ['Characters', { str: 'hello' }]]])
        .evaluate().string
    ).toBe('olleh');
  });
});

describe('StringFrom with the default format', () => {
  // The value converts to its text, not to its printed form: a string and a
  // character keep their content, and a symbol (a boolean, a name that spells
  // a type) its bare name — the printed forms carry quotes.
  test.each([
    [['StringFrom', 'True'], 'True'],
    [['StringFrom', 'False'], 'False'],
    [['StringFrom', "'abc'"], 'abc'],
    [['StringFrom', ['First', "'abc'"]], 'a'],
    [['StringFrom', 'integer'], 'integer'],
    [['StringFrom', 'x'], 'x'],
    // A symbol whose printed form is not its quoted name keeps the printed
    // form.
    [['StringFrom', 'Pi'], 'pi'],
    [['StringFrom', ['Add', 'x', 1]], 'x + 1'],
  ])('%j', (expr, text) => {
    const ce = new ComputeEngine();
    expect(ce.box(expr as any).evaluate().string).toBe(text);
  });
});

describe('StringFrom joins a collection of code points', () => {
  // Regression: `StringFrom` was declared `broadcastable: true`, so a list
  // argument was mapped element-wise BEFORE the evaluate handler ran, defeating
  // the handler's collection-join branches (['List',100,101,102] became the
  // list ["d","e","f"] instead of the joined "def").
  test('unicode-scalars over a list joins the code points', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'StringFrom',
          ['List', 100, 101, 102],
          { str: 'unicode-scalars' },
        ])
        .evaluate().string
    ).toBe('def');
  });

  test('unicode-scalars over a single integer (scalar path)', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['StringFrom', 100, { str: 'unicode-scalars' }]).evaluate().string
    ).toBe('d');
  });

  test('utf-8 round-trips through Utf8', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box(['StringFrom', ['Utf8', { str: 'héllo' }], { str: 'utf-8' }])
        .evaluate().string
    ).toBe('héllo');
  });
});

//
// With NO format operand, a number or a list of numbers is read as Unicode
// scalar values; every other value keeps the printed form. An explicit
// format, `"default"` included, is not affected. (User decision of
// 2026-09-22.)
//
describe('StringFrom with no format decodes numbers as code points', () => {
  const from = (ce: ComputeEngine, value: any) =>
    ce.box(['StringFrom', value]).evaluate();

  test('a single code point above the basic plane', () => {
    const ce = new ComputeEngine();
    expect(from(ce, 128287).string).toBe('🔟');
  });

  test('a list of code points (a regional-indicator pair)', () => {
    const ce = new ComputeEngine();
    expect(from(ce, ['List', 127467, 127479]).string).toBe('🇫🇷');
  });

  test('an ASCII code point', () => {
    const ce = new ComputeEngine();
    expect(from(ce, 65).string).toBe('A');
  });

  // A string converts to its content and a boolean to its name. Their
  // printed forms carry quotes (`True.toString()` is `"True"` with the
  // quotes), which `StringFrom` returned until 2026-09-27; the description
  // promises `StringFrom(True)` is `"True"`.
  test('a string converts to its content', () => {
    const ce = new ComputeEngine();
    expect(from(ce, { str: 'hi' }).string).toBe('hi');
  });

  test('a boolean converts to its name', () => {
    const ce = new ComputeEngine();
    expect(from(ce, 'True').string).toBe('True');
  });

  test('a symbol keeps the printed form', () => {
    const ce = new ComputeEngine();
    expect(from(ce, 'x').string).toBe('x');
  });

  test('an expression keeps the printed form', () => {
    const ce = new ComputeEngine();
    expect(from(ce, ['Add', 'x', 1]).string).toBe('x + 1');
  });

  // A tuple carries the coordinates of a point, so it must not decode.
  test('a tuple of numbers keeps the printed form', () => {
    const ce = new ComputeEngine();
    expect(from(ce, ['Tuple', 65, 66]).string).toBe('(65, 66)');
  });

  // A list with a non-number element is printed, not refused.
  test('a list that holds a symbol keeps the printed form', () => {
    const ce = new ComputeEngine();
    expect(from(ce, ['List', 'x']).string).toBe('[x]');
  });

  // A list-typed expression whose elements cannot be reached yet walks to
  // nothing. That must not be read as an empty list of code points, or the
  // unresolved expression is lost.
  test('a list whose elements are unavailable keeps the printed form', () => {
    const ce = new ComputeEngine();
    ce.declare('xs', 'list<integer>');
    expect(from(ce, ['Take', 'xs', 2]).string).toContain('Take');
  });

  test('an empty list is the empty string', () => {
    const ce = new ComputeEngine();
    expect(from(ce, ['List']).string).toBe('');
  });

  // `NaN`, an infinity, a non-integer, a negative number and a complex
  // number are not code points, so with no format they keep printing.
  test('a number that cannot be a code point keeps the printed form', () => {
    const ce = new ComputeEngine();
    expect(from(ce, 'NaN').string).toBe('NaN');
    expect(from(ce, 'PositiveInfinity').string).toBe('+oo');
    expect(from(ce, 1.5).string).toBe('1.5');
    expect(from(ce, -1).string).toBe('-1');
    expect(from(ce, ['Complex', 1, 2]).string).toBe('(1 + 2i)');
    expect(from(ce, ['List', 65, 1.5]).string).toBe('[65,1.5]');
  });

  test('an explicit "default" format still prints a number', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['StringFrom', 128287, { str: 'default' }]).evaluate().string
    ).toBe('128287');
  });

  // An invalid Unicode scalar value answers what the explicit
  // `"unicode-scalars"` format answers for it: `String.fromCodePoint` throws
  // a `RangeError`, which the evaluation reports as an `internal-error`.
  test('a code point above U+10FFFF is the same error as the explicit format', () => {
    const ce = new ComputeEngine();
    for (const expr of [
      ce.box(['StringFrom', 0x110000]).evaluate(),
      ce.box(['StringFrom', 0x110000, { str: 'unicode-scalars' }]).evaluate(),
    ]) {
      expect(expr.operator).toBe('Error');
      expect(expr.toString()).toContain('internal-error');
      expect(expr.toString()).toContain('Invalid code point');
    }
  });

  // A lone surrogate is NOT a Unicode scalar value. Both routes build the
  // same unpaired UTF-16 code unit, and the string constructor replaces it
  // with U+FFFD REPLACEMENT CHARACTER, as it does for any lone surrogate.
  test('a lone surrogate answers the same as the explicit format', () => {
    const ce = new ComputeEngine();
    expect(from(ce, 0xd800).string).toBe(
      ce.box(['StringFrom', 0xd800, { str: 'unicode-scalars' }]).evaluate()
        .string
    );
    expect(from(ce, 0xd800).string).toBe('�');
  });
});

describe('Characters splits a string into grapheme clusters', () => {
  const chars = (ce: ComputeEngine, s: string): string[] =>
    ce
      .box(['Characters', { str: s }])
      .evaluate()
      .ops!.map((x) => x.string!);

  test('basic ASCII', () => {
    const ce = new ComputeEngine();
    expect(chars(ce, 'abc')).toEqual(['a', 'b', 'c']);
  });

  test('empty string yields an empty list', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['Characters', { str: '' }]).evaluate().operator).toBe(
      'List'
    );
    expect(chars(ce, '')).toEqual([]);
  });

  test('astral (emoji) characters stay whole', () => {
    const ce = new ComputeEngine();
    expect(chars(ce, 'a😀b')).toEqual(['a', '😀', 'b']);
  });

  test('a combining-mark sequence is one character', () => {
    const ce = new ComputeEngine();
    // 'e' + U+0301 combining acute (NFD) is a single grapheme cluster.
    // Strings are NFC-normalized when boxed (boxed-string.ts), so the
    // cluster comes back as the precomposed U+00E9.
    expect(chars(ce, 'cafe\u0301')).toEqual(['c', 'a', 'f', '\u00e9']);
  });

  test('a ZWJ emoji sequence is one character', () => {
    const ce = new ComputeEngine();
    expect(chars(ce, 'a👨‍👩‍👧b')).toEqual(['a', '👨‍👩‍👧', 'b']);
  });

  test('matches GraphemeClusters (synonym)', () => {
    const ce = new ComputeEngine();
    const viaSynonym = ce
      .box(['GraphemeClusters', { str: 'a👨‍👩‍👧é' }])
      .evaluate()
      .ops!.map((x) => x.string!);
    expect(chars(ce, 'a👨‍👩‍👧é')).toEqual(viaSynonym);
  });

  test('a non-string operand is NOT coerced (it reports the type error)', () => {
    // Non-coercion survives rung 3; only the shape of the refusal changes
    // (the validation error bubbles out instead of freezing in place).
    const ce = new ComputeEngine();
    expect(ce.box(['Characters', 3]).evaluate().operator).toBe('Error');
  });
});

describe('StringSplit splits a string into substrings', () => {
  const split = (ce: ComputeEngine, ...ops: any[]): string[] =>
    ce
      .box(['StringSplit', ...ops])
      .evaluate()
      .ops!.map((x) => x.string!);

  test('no separator splits on runs of whitespace, dropping empty parts', () => {
    const ce = new ComputeEngine();
    expect(split(ce, { str: '  foo bar  baz ' })).toEqual([
      'foo',
      'bar',
      'baz',
    ]);
  });

  test('explicit separator uses JS split semantics (empty parts kept)', () => {
    const ce = new ComputeEngine();
    expect(split(ce, { str: 'a,b,,c' }, { str: ',' })).toEqual([
      'a',
      'b',
      '',
      'c',
    ]);
  });

  test('whitespace means the Unicode White_Space code points, not just ASCII', () => {
    const ce = new ComputeEngine();
    // NBSP, narrow no-break space, ideographic space, NEL
    expect(split(ce, { str: 'a\u00a0b\u202fc\u3000d\u0085e' })).toEqual([
      'a',
      'b',
      'c',
      'd',
      'e',
    ]);
  });

  test('a non-string operand is NOT coerced (it reports the type error)', () => {
    // Non-coercion survives rung 3; only the shape of the refusal changes
    // (the validation error bubbles out instead of freezing in place).
    const ce = new ComputeEngine();
    expect(ce.box(['StringSplit', 3]).evaluate().operator).toBe('Error');
    expect(ce.box(['StringSplit', { str: 'a' }, 3]).evaluate().operator).toBe(
      'Error'
    );
  });

  test('an empty separator splits into grapheme clusters, never UTF-16 units', () => {
    // Regression: JS `split('')` cuts between UTF-16 code units, shattering
    // surrogate pairs into lone `�`-rendering halves. An empty separator
    // means "split into user-perceived characters" (docs/STRING_ROADMAP.md,
    // ruling 2026-08-14). The rainbow flag (flag + VS16 + ZWJ + rainbow) is
    // one grapheme cluster containing two surrogate pairs.
    const ce = new ComputeEngine();
    expect(split(ce, { str: 'a🏳️‍🌈b' }, { str: '' })).toEqual(['a', '🏳️‍🌈', 'b']);
    expect(split(ce, { str: '' }, { str: '' })).toEqual([]);
  });
});

describe('IntegerString preserves the sign', () => {
  // Regression: the handler used to take the absolute value, so
  // `IntegerString(-42)` was `"42"` and the `DigitsFrom` round-trip broke
  // for negative integers (docs/STRING_ROADMAP.md, ruling 2026-08-14).
  const intString = (ce: ComputeEngine, ...ops: any[]): string =>
    ce.box(['IntegerString', ...ops]).evaluate().string!;

  test('negative integers keep their sign in base 10 and other bases', () => {
    const ce = new ComputeEngine();
    expect(intString(ce, -42)).toBe('-42');
    expect(intString(ce, 42)).toBe('42');
    expect(intString(ce, -42, 16)).toBe('-2a');
  });

  test('DigitsFrom(IntegerString(n)) round-trips a negative integer', () => {
    const ce = new ComputeEngine();
    const roundTrip = ce.box(['DigitsFrom', ['IntegerString', -42]]).evaluate();
    expect(roundTrip.re).toBe(-42);
  });
});

describe('IntegerString prints an integer past 2^53 exactly', () => {
  const ce = new ComputeEngine();
  const cases: [any[], string][] = [
    [
      [{ num: '123456789012345678901234567890' }, 10],
      '123456789012345678901234567890',
    ],
    [
      [{ num: '123456789012345678901234567890' }],
      '123456789012345678901234567890',
    ],
    [
      [{ num: '-123456789012345678901234567890' }, 10],
      '-123456789012345678901234567890',
    ],
    [[['Factorial', 30]], '265252859812191058636308480000000'],
    [[['Factorial', 25], 16], 'cd4a0619fb0907bc00000'],
    [
      [['Factorial', 50], 16],
      '49eebc961ed279b02b1ef4f28d19a84f5973a1d2c7800000000000',
    ],
    [[['Power', 2, 100], 16], '10000000000000000000000000'],
    [[255, 16], 'ff'],
    [[-255, 2], '-11111111'],
    [[0, 36], '0'],
  ];
  for (const [ops, expected] of cases)
    test(`IntegerString(${JSON.stringify(ops)}) = ${expected}`, () => {
      expect(ce.box(['IntegerString', ...ops]).evaluate().string).toBe(
        expected
      );
    });

  test('the base range is still checked', () => {
    const r = ce.box(['IntegerString', ['Factorial', 30], 37]).evaluate();
    expect(r.string).toBeUndefined();
    expect(JSON.stringify(r.json)).toContain('out-of-range');
  });

  test('a base too large for a small integer is out of range', () => {
    const r = ce.box(['IntegerString', 5, { num: '1e30' }]).evaluate();
    expect(JSON.stringify(r.json)).toContain('out-of-range');
  });
});

describe('IntegerString of a symbol stays unevaluated (CE-1295)', () => {
  // An operand with no known integer value stays unevaluated.
  const ce = new ComputeEngine();

  test('the integer operand', () => {
    const r = ce.box(['IntegerString', 'n']).evaluate();
    expect(r.json).toEqual(['IntegerString', 'n']);
  });

  test('the base operand', () => {
    const r = ce.box(['IntegerString', 5, 'b']).evaluate();
    expect(r.json).toEqual(['IntegerString', 5, 'b']);
  });

  test('a symbol with an integer value is evaluated', () => {
    const ce = new ComputeEngine();
    ce.assign('m', 255);
    ce.assign('c', 16);
    expect(ce.box(['IntegerString', 'm', 'c']).evaluate().string).toBe('ff');
  });

  test('a symbol with a value that is not an integer is a type error', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.assign('x', 2.5);
    const r = ce.box(['IntegerString', 'x']).evaluate();
    expect(JSON.stringify(r.json)).toContain('incompatible-type');
  });
});

describe('DigitsFrom reads an integer past 2^53 exactly', () => {
  const ce = new ComputeEngine();
  const digits = (...ops: any[]) =>
    ce
      .box(['DigitsFrom', ...ops])
      .evaluate()
      .toString();

  test('DigitsFrom(IntegerString(Factorial(50), 16), 16) is 50!', () => {
    const s = ce.box(['IntegerString', ['Factorial', 50], 16]).evaluate();
    expect(digits(s, 16)).toBe(ce.box(['Factorial', 50]).evaluate().toString());
  });

  test('a big decimal string, with and without a base', () => {
    expect(digits("'123456789012345678901234567890'")).toBe(
      '123456789012345678901234567890'
    );
    expect(digits("'-123456789012345678901234567890'", 10)).toBe(
      '-123456789012345678901234567890'
    );
  });

  test('a 0x or 0b numeral past 2^53 (CE-1294)', () => {
    // 2^69 - 1 was 590295810358705700000.
    expect(digits("'0x1fffffffffffffffff'")).toBe('590295810358705651711');
    expect(digits(`'0b${'1'.repeat(69)}'`)).toBe('590295810358705651711');
    // As with parseInt: the longest prefix of valid digits.
    expect(digits("'0x1fg'")).toBe('31');
    expect(digits("'0xff'")).toBe('255');
  });

  test('a sign before the 0x or 0b prefix (CE-1401)', () => {
    // The prefix was read only at the start of the string: these were 0.
    expect(digits("'-0x1F'")).toBe('-31');
    expect(digits("' -0x1F '")).toBe('-31');
    expect(digits("'+0x1F'")).toBe('31');
    expect(digits("'-0b101'")).toBe('-5');
    expect(digits(`'-0x${'f'.repeat(20)}'`)).toBe(
      (-(16n ** 20n - 1n)).toString()
    );
    expect(digits("'-0X1F'")).toBe('-31');
    expect(digits("'0B101'")).toBe('5');
    // With a base, the prefix is read only when it is the base's prefix:
    // otherwise `0b1` is a numeral of that base.
    expect(digits("'0x1F'", 16)).toBe('31');
    expect(digits("'-0b101'", 2)).toBe('-5');
    expect(digits("'0b1'", 16)).toBe('177');
    expect(digits("'-0b1'", 16)).toBe('-177');
    expect(digits("'0bad'", 16)).toBe('2989');
    expect(digits("'0x10'", 10)).toContain('unexpected-digit');
    // With the base, the digits after the prefix follow the rules of a
    // numeral of that base: a bad digit is an error, not the end.
    expect(digits("'0x1G'", 16)).toContain('unexpected-digit');
    expect(digits(`'0x${'f'.repeat(20)}'`, 16)).toBe(
      (16n ** 20n - 1n).toString()
    );
    expect(digits("'0x'", 16)).toBe('NaN');
    expect(digits("'0x1F'", 1)).toContain('unexpected-base');
    // A prefix with no digit after it is NaN, with or without a sign.
    expect(digits("'-0x'")).toBe('NaN');
    expect(digits("'0bz'")).toBe('NaN');
  });

  test('a 0x or 0b prefix is read only in the base of the prefix (CE-1420)', () => {
    // The prefix was read after any signs and spaces: these were -1.
    expect(digits("'- 0b1'", 16)).toBe('-177');
    expect(digits("'-+0b1'", 16)).toBe('-177');
    expect(digits("'0B101'", 2)).toBe('5');
    expect(digits("'0b1'", 12)).toBe('133');
    // A prefix with only separators after it has no digit.
    expect(digits("'0x_'", 16)).toBe('NaN');
  });

  test('an operand that is not yet a string stays unevaluated (CE-1401)', () => {
    // It was the error "expected `string`, got `character | string`".
    expect(digits('x')).toBe('DigitsFrom(x)');
  });

  test('small values are unchanged', () => {
    expect(digits("'ff'", 16)).toBe('255');
    expect(digits("'-101'", 2)).toBe('-5');
    expect(digits("'42'")).toBe('42');
  });
});

describe('DigitsFrom honours its base argument', () => {
  // Regression: the range check read the base from `op2.re` while the parse
  // was handed `op2.string ?? sym(op2) ?? 10`. An INTEGER base matched neither
  // of those, so base 10 was always used (`DigitsFrom("101", 2)` answered 101
  // instead of 5, and `DigitsFrom("2a", 16)` reported `unexpected-digit 'a'`);
  // a numeric-STRING base failed the range check instead, with
  // `unexpected-base NaN`.
  const digits = (ce: ComputeEngine, ...ops: any[]) =>
    ce.box(['DigitsFrom', ...ops]).evaluate();

  test('an INTEGER base is used', () => {
    const ce = new ComputeEngine();
    expect(digits(ce, { str: '101' }, 2).re).toBe(5);
    expect(digits(ce, { str: '2a' }, 16).re).toBe(42);
    expect(digits(ce, { str: 'z' }, 36).re).toBe(35);
  });

  test('a numeric STRING base is used', () => {
    const ce = new ComputeEngine();
    expect(digits(ce, { str: '101' }, { str: '2' }).re).toBe(5);
    expect(digits(ce, { str: '2a' }, { str: '16' }).re).toBe(42);
  });

  test('the base-less form and the 0x/0b prefixes are unchanged', () => {
    const ce = new ComputeEngine();
    expect(digits(ce, { str: '101' }).re).toBe(101);
    expect(digits(ce, { str: '-42' }).re).toBe(-42);
    expect(digits(ce, { str: '0xff' }).re).toBe(255);
    expect(digits(ce, { str: '0b101' }).re).toBe(5);
  });

  test('a base outside 2..36 is an error', () => {
    const ce = new ComputeEngine();
    for (const base of [1, 0, 37, 99]) {
      const e = digits(ce, { str: '101' }, base);
      expect(e.operator).toBe('Error');
      expect(e.toString()).toContain('unexpected-base');
    }
  });

  test('DigitsFrom(IntegerString(n, b), b) round-trips', () => {
    const ce = new ComputeEngine();
    for (const base of [2, 8, 16, 36]) {
      for (const n of [0, 5, 42, 1234, -77]) {
        const s = ce.box(['IntegerString', n, base]).evaluate();
        expect(ce.box(['DigitsFrom', s, base]).evaluate().re).toBe(n);
      }
    }
  });
});

describe('Type operator reports the canonical type without evaluating', () => {
  test('symbol bound to an integer', () => {
    const ce = new ComputeEngine();
    ce.assign('y', 2047);
    expect(ce.box(['StringFrom', ['Type', 'y']]).evaluate().string).toBe(
      'integer'
    );
  });

  test('number literal', () => {
    const ce = new ComputeEngine();
    expect(ce.box(['StringFrom', ['Type', 2047]]).evaluate().string).toBe(
      '2047'
    );
  });

  test('string literal', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['StringFrom', ['Type', { str: 'abc' }]]).evaluate().string
    ).toBe('string');
  });

  test('function expression with a free variable', () => {
    const ce = new ComputeEngine();
    expect(
      ce.box(['StringFrom', ['Type', ['Add', 1, 'x']]]).evaluate().string
    ).toBe('number');
  });
});
