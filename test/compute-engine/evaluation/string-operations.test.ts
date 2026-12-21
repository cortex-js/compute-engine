/**
 * String operations — Strings Phase 2, workstream C
 * (`docs/STRING_ROADMAP.md`: "`Join` vs. `StringJoin`", "Missing operations
 * (proposed)" → String-specific operations / Case operations / Conversions,
 * and "Future: locale-aware collation" → "Shape rules adopted now";
 * `docs/STRING_ROADMAP.md`, decisions D2, D5,
 * D6, D7, D10).
 *
 * Covers the narrowed `StringJoin`, `StringReplace`, `Trim`/`TrimStart`/
 * `TrimEnd`, `StringRepeat`, `PadStart`/`PadEnd`, `ToUpperCase`/
 * `ToLowerCase`/`CaseFold`, `StringCompare` and `NumberFrom`.
 *
 * Unicode assumptions are called out at each non-ASCII expectation. Grapheme
 * segmentation comes from the host's `Intl.Segmenter`, so cluster counts are
 * pinned against the Unicode version the CI Node ships (design constraint 11
 * of the roadmap).
 */

import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

const ce = new ComputeEngine();

beforeEach(() => ce.pushScope());
afterEach(() => ce.popScope());

/** Precomposed "e with acute", U+00E9: one code point, one cluster. */
const E_ACUTE_PRECOMPOSED = 'é';
/** Decomposed "e" + COMBINING ACUTE ACCENT (U+0065 U+0301). The `BoxedString`
 * constructor NFC-normalizes, so this becomes the precomposed form and also
 * counts as ONE character. */
const E_ACUTE_DECOMPOSED = 'é';
/** MAN + ZWJ + WOMAN + ZWJ + GIRL: five code points, ONE grapheme cluster. */
const ZWJ_FAMILY = '\u{1F468}‍\u{1F469}‍\u{1F467}';
/** WOMAN (U+1F469) alone — a code-point-level substring of `ZWJ_FAMILY`, but
 * NOT one of its characters. */
const WOMAN = '\u{1F469}';
/** The flag of France (regional indicators F + R): two code points, ONE
 * grapheme cluster. */
const FLAG_FR = '\u{1F1EB}\u{1F1F7}';

const str = (s: string) => ({ str: s }) as const;

/** Evaluate a MathJSON expression through the `ce.box` route. */
const evalBox = (expr: unknown) => ce.box(expr as never).evaluate();
/** The string content of an evaluated MathJSON expression. */
const text = (expr: unknown): string | undefined => evalBox(expr).string;

describe('StringJoin — narrowed to (collection, separator?)', () => {
  test('joins the elements of a collection with a separator', () => {
    expect(
      text(['StringJoin', ['List', str('a'), str('b'), str('c')], str(', ')])
    ).toBe('a, b, c');
  });

  test('the separator defaults to ""', () => {
    expect(text(['StringJoin', ['List', str('a'), str('b')]])).toBe('ab');
  });

  test('an EMPTY collection joins to "" — with or without a separator', () => {
    expect(text(['StringJoin', ['List']])).toBe('');
    expect(text(['StringJoin', ['List'], str('---')])).toBe('');
  });

  test('a ONE-element collection yields that element, separator unused', () => {
    expect(text(['StringJoin', ['List', str('solo')], str('---')])).toBe(
      'solo'
    );
  });

  test('characters join as their content', () => {
    expect(
      text([
        'StringJoin',
        ['List', ['CharacterFrom', str('a')], ['CharacterFrom', str('b')]],
        str('.'),
      ])
    ).toBe('a.b');
  });

  test('a STRING subject is an error: the subject is a list', () => {
    // The characters of a string, with a separator, are
    // `StringJoin(Characters(s), sep)`.
    const boxed = ce.box(['StringJoin', str('abc'), str('-')] as never);
    expect(boxed.isValid).toBe(false);
    expect(JSON.stringify(boxed.evaluate().json)).toBe(
      `["Error",["ErrorCode","'incompatible-type'","'list<character | string>'","'string'"],"'abc'",["ErrorTrace",["ErrorFrame","'StringJoin'",1]]]`
    );
    expect(text(['StringJoin', ['Characters', str('abc')], str('-')])).toBe(
      'a-b-c'
    );
  });

  test('the VARIADIC form is gone: two strings are an error', () => {
    // Before Phase 2 this was `"abcd"`. Concatenation is `Join` (or
    // `"\(a)\(b)"` interpolation in Epsil).
    expect(evalBox(['StringJoin', str('ab'), str('cd')]).operator).toBe(
      'Error'
    );
    expect(text(['Join', str('ab'), str('cd')])).toBe('abcd');
  });

  test('a set or a tuple subject is an error: a set has no order', () => {
    for (const xs of [
      ['Set', str('b'), str('a')],
      ['Tuple', str('a'), str('b')],
    ])
      expect(evalBox(['StringJoin', xs, str('-')]).operator).toBe('Error');
    // A symbol of a wider declared type that holds a set is refused when
    // the call is evaluated.
    const ce2 = new ComputeEngine();
    ce2.declare('c', 'collection<string>');
    ce2.assign('c', ce2.box(['Set', str('a'), str('b')] as never));
    expect(
      ce2.box(['StringJoin', 'c', str('-')] as never).evaluate().operator
    ).toBe('Error');
  });

  test('a subject is required', () => {
    expect(evalBox(['StringJoin']).operator).toBe('Error');
  });

  test('a non-finite collection leaves the expression unevaluated', () => {
    const r = evalBox([
      'StringJoin',
      ['Map', ['Function', str('x'), 'c'], ['Range', 1, { num: '+Infinity' }]],
    ]);
    expect(r.operator).toBe('StringJoin');
    expect(r.string).toBeUndefined();
  });

  test('an element that cannot be text is an error, never coerced (CE-2598)', () => {
    // The type `list<integer | string>` of the list shares the arm `string`
    // with the element type of the parameter, so the call is admitted when
    // it is boxed, and the handler gives the error for the element `3`.
    const boxed = ce.box(['StringJoin', ['List', str('a'), 3]] as never);
    expect(boxed.isValid).toBe(true);
    expect(JSON.stringify(boxed.evaluate().json)).toBe(
      `["Error",["ErrorCode","'incompatible-type'","'list<character | string>'","'list<integer | string>'"],["List","'a'",3],["ErrorTrace",["ErrorFrame","'StringJoin'",1]]]`
    );
  });

  test('an element that may still be text leaves the expression unevaluated', () => {
    const r = evalBox(['StringJoin', ['List', str('a'), 'x']]);
    expect(r.operator).toBe('StringJoin');
    expect(r.string).toBeUndefined();
  });

  test('a collection whose elements are all non-text is refused', () => {
    const r = evalBox(['StringJoin', ['List', 1, 3]]);
    expect(r.operator).toBe('Error');
  });

  test('`StringJoin(Characters(s)) == s`, clusters included', () => {
    for (const s of [
      'abc',
      E_ACUTE_PRECOMPOSED,
      // The family and the flag are ONE character each, so they survive the
      // split/join round trip whole.
      `a${ZWJ_FAMILY}${FLAG_FR}b`,
    ])
      expect(text(['StringJoin', ['Characters', str(s)]])).toBe(s.normalize());
  });

  test('the inverse law `StringJoin(StringSplit(s, sep), sep) == s`', () => {
    for (const [s, sep] of [
      ['a,b,c', ','],
      // Empty parts are kept by `StringSplit`, so the law survives them.
      ['a,b,,c', ','],
      [',lead and trail,', ','],
      ['one', ','],
      // A multi-character separator, and a subject whose characters are
      // multi-code-point clusters.
      [`${ZWJ_FAMILY}::${FLAG_FR}`, '::'],
      [`${E_ACUTE_PRECOMPOSED}-${E_ACUTE_PRECOMPOSED}`, '-'],
    ] as const)
      expect(
        text(['StringJoin', ['StringSplit', str(s), str(sep)], str(sep)])
      ).toBe(s.normalize());
  });
});

describe('StringReplace', () => {
  test('replaces every occurrence, left to right', () => {
    expect(text(['StringReplace', str('banana'), str('na'), str('X')])).toBe(
      'baXX'
    );
  });

  test('a replacement is never re-matched', () => {
    // The scan walks the ORIGINAL character sequence and skips past each
    // match, so the inserted `"aa"` is not searched again.
    expect(text(['StringReplace', str('aa'), str('a'), str('aa')])).toBe(
      'aaaa'
    );
  });

  test('matches are non-overlapping', () => {
    expect(text(['StringReplace', str('aaaa'), str('aa'), str('X')])).toBe(
      'XX'
    );
    expect(text(['StringReplace', str('aaa'), str('aa'), str('X')])).toBe('Xa');
  });

  test('`count` limits the replacements, from the left', () => {
    expect(text(['StringReplace', str('banana'), str('na'), str('X'), 1])).toBe(
      'baXna'
    );
    expect(text(['StringReplace', str('banana'), str('na'), str('X'), 9])).toBe(
      'baXX'
    );
  });

  test('an EMPTY replacement means deletion', () => {
    expect(text(['StringReplace', str('banana'), str('na'), str('')])).toBe(
      'ba'
    );
  });

  test('an EMPTY target is an error value', () => {
    // The host `replaceAll("", x)` insert-at-every-boundary behavior is
    // deliberately rejected, not inherited.
    const r = evalBox(['StringReplace', str('abc'), str(''), str('X')]);
    expect(r.operator).toBe('Error');
  });

  test('a non-positive or fractional `count` is an error value', () => {
    for (const count of [0, -1, 1.5])
      expect(
        evalBox(['StringReplace', str('abc'), str('b'), str('X'), count])
          .operator
      ).toBe('Error');
  });

  test('a non-string operand leaves the expression unevaluated', () => {
    const r = evalBox(['StringReplace', 'x', str('b'), str('X')]);
    expect(r.string).toBeUndefined();
  });

  test('matching is character-wise: no match starts inside a cluster', () => {
    // `"ée"` NFC-normalizes to [é, e]: the leading `e` belongs to the `é`
    // cluster, so only the FINAL `e` is replaced.
    expect(
      text(['StringReplace', str(`${E_ACUTE_DECOMPOSED}e`), str('e'), str('X')])
    ).toBe(`${E_ACUTE_PRECOMPOSED}X`);

    // WOMAN's code points occur inside the ZWJ family cluster, but the
    // subject's characters are [family, a] — and neither is WOMAN.
    expect(
      text(['StringReplace', str(`${ZWJ_FAMILY}a`), str(WOMAN), str('X')])
    ).toBe(`${ZWJ_FAMILY}a`);

    // The whole cluster does match.
    expect(
      text(['StringReplace', str(`${ZWJ_FAMILY}a`), str(ZWJ_FAMILY), str('X')])
    ).toBe('Xa');
  });
});

describe('Trim / TrimStart / TrimEnd', () => {
  test('the default set is Unicode White_Space', () => {
    // U+00A0 NO-BREAK SPACE and U+3000 IDEOGRAPHIC SPACE are White_Space but
    // are not matched by every host's `\s`; the engine spells the set out.
    expect(text(['Trim', str('  \t hi \n　')])).toBe('hi');
    expect(text(['TrimStart', str('  hi  ')])).toBe('hi  ');
    expect(text(['TrimEnd', str('  hi  ')])).toBe('  hi');
  });

  test('a string `chars` argument is a SET of characters, not a substring', () => {
    expect(text(['Trim', str('abXba'), str('ab')])).toBe('X');
    expect(text(['TrimStart', str('xxhixx'), str('x')])).toBe('hixx');
    expect(text(['TrimEnd', str('xyhiyx'), str('xy')])).toBe('xyhi');
  });

  test('`chars` may be a collection of characters', () => {
    expect(
      text([
        'Trim',
        str('abXba'),
        ['List', ['CharacterFrom', str('a')], ['CharacterFrom', str('b')]],
      ])
    ).toBe('X');
  });

  test('`chars` may be a bare character, or a collection of strings', () => {
    // The declared type of `chars` matches the handler and the JS lowering:
    // a character, a string, or a collection whose elements are either.
    expect(text(['Trim', str('aXa'), ['CharacterFrom', str('a')]])).toBe('X');
    expect(text(['Trim', str('xyaxy'), ['List', str('x'), str('y')]])).toBe(
      'a'
    );
    // A MULTI-CHARACTER element contributes each of its own characters, just
    // as a bare string operand does — so a `StringSplit` result is usable.
    expect(text(['Trim', str('abcXcba'), ['List', str('abc')]])).toBe('X');
    expect(
      text(['Trim', str('xyaxy'), ['StringSplit', str('x,y'), str(',')]])
    ).toBe('a');
  });

  test('an element of `chars` that cannot be text is an error (CE-2598)', () => {
    const r = evalBox(['Trim', str('xax'), ['List', str('x'), 1]]);
    expect(r.operator).toBe('Error');
    expect(r.op1.op1.string).toBe('incompatible-type');
    // An element that may still be text leaves the expression unevaluated.
    expect(
      evalBox(['Trim', str('xax'), ['List', str('x'), 'y']]).operator
    ).toBe('Trim');
  });

  test('trimming walks whole characters', () => {
    // The decomposed é normalizes to the precomposed one, so a precomposed
    // `chars` argument strips it; the combining mark is never seen alone.
    expect(
      text([
        'Trim',
        str(`${E_ACUTE_DECOMPOSED}x${E_ACUTE_DECOMPOSED}`),
        str(E_ACUTE_PRECOMPOSED),
      ])
    ).toBe('x');
    // The flag is ONE character: it is stripped whole, never half a pair.
    expect(text(['Trim', str(`${FLAG_FR}hi${FLAG_FR}`), str(FLAG_FR)])).toBe(
      'hi'
    );
  });

  test('trimming everything yields ""', () => {
    expect(text(['Trim', str('   ')])).toBe('');
    expect(text(['Trim', str('aaa'), str('a')])).toBe('');
  });

  test('a non-string subject leaves the expression unevaluated', () => {
    expect(evalBox(['Trim', 'x']).string).toBeUndefined();
  });
});

describe('StringRepeat', () => {
  test('n copies', () => {
    expect(text(['StringRepeat', str('ab'), 3])).toBe('ababab');
  });

  test('n = 0 is ""', () => {
    expect(text(['StringRepeat', str('ab'), 0])).toBe('');
  });

  test('a negative or non-integer n is an error value', () => {
    expect(evalBox(['StringRepeat', str('ab'), -1]).operator).toBe('Error');
    expect(evalBox(['StringRepeat', str('ab'), 1.5]).operator).toBe('Error');
  });

  test('clusters are repeated whole', () => {
    // Three flags — six code points, three characters. Repeating never
    // splits the regional-indicator pair.
    expect(text(['StringRepeat', str(FLAG_FR), 3])).toBe(FLAG_FR.repeat(3));
    expect(evalBox(['Length', ['StringRepeat', str(FLAG_FR), 3]]).re).toBe(3);
  });
});

describe('PadStart / PadEnd', () => {
  test('pads to `n` characters with the default single space', () => {
    expect(text(['PadStart', str('a'), 3])).toBe('  a');
    expect(text(['PadEnd', str('a'), 3])).toBe('a  ');
  });

  test('a string already `n` characters or longer is unchanged', () => {
    expect(text(['PadStart', str('abc'), 3])).toBe('abc');
    expect(text(['PadStart', str('abc'), 2])).toBe('abc');
    expect(text(['PadEnd', str('abc'), 0])).toBe('abc');
  });

  test('a multi-character pad repeats, truncated to fit', () => {
    expect(text(['PadStart', str('a'), 4, str('xy')])).toBe('xyxa');
    expect(text(['PadEnd', str('a'), 4, str('xy')])).toBe('axyx');
  });

  test('truncation lands on a CHARACTER boundary', () => {
    // The pad is [family, flag] — two multi-code-point clusters. Padding
    // `"a"` to four characters takes family, flag, family: the final copy is
    // cut between clusters, never inside one.
    const padded = text(['PadStart', str('a'), 4, str(ZWJ_FAMILY + FLAG_FR)]);
    expect(padded).toBe(`${ZWJ_FAMILY}${FLAG_FR}${ZWJ_FAMILY}a`);
    expect(
      evalBox(['Length', ['PadStart', str('a'), 4, str(ZWJ_FAMILY + FLAG_FR)]])
        .re
    ).toBe(4);
  });

  test('an EMPTY pad is an error value', () => {
    expect(evalBox(['PadStart', str('a'), 3, str('')]).operator).toBe('Error');
    expect(evalBox(['PadEnd', str('a'), 3, str('')]).operator).toBe('Error');
  });

  test('a negative or non-integer `n` is an error value', () => {
    expect(evalBox(['PadStart', str('a'), -1]).operator).toBe('Error');
    expect(evalBox(['PadEnd', str('a'), 2.5]).operator).toBe('Error');
  });

  test('a non-string pad leaves the expression unevaluated', () => {
    expect(evalBox(['PadStart', str('a'), 3, 'x']).string).toBeUndefined();
  });
});

describe('ToUpperCase / ToLowerCase / CaseFold', () => {
  test('ASCII', () => {
    expect(text(['ToUpperCase', str('hi there')])).toBe('HI THERE');
    expect(text(['ToLowerCase', str('Hi There')])).toBe('hi there');
    expect(text(['CaseFold', str('Hi There')])).toBe('hi there');
  });

  test('case mapping can change the character count', () => {
    // LATIN SMALL LETTER SHARP S uppercases to the two characters "SS".
    expect(text(['ToUpperCase', str('straße')])).toBe('STRASSE');
    expect(text(['CaseFold', str('straße')])).toBe('strasse');
    // …which is what makes the caseless comparison with "strasse" succeed.
    expect(text(['CaseFold', str('straße')])).toBe(
      text(['CaseFold', str('STRASSE')])
    );
  });

  test('case mapping is contextual: the Greek final sigma', () => {
    // Lower-casing "ΟΔΟΣ" gives the FINAL sigma "ς" (U+03C2) in last
    // position, not the medial "σ" (U+03C3) — a whole-string, not a
    // per-character, mapping.
    expect(text(['ToLowerCase', str('ΟΔΟΣ')])).toBe('οδος');
    expect(text(['ToUpperCase', str('οδος')])).toBe('ΟΔΟΣ');
  });

  test('CaseFold("ΟΔΟΣ") == CaseFold("οδοσ")', () => {
    // The reason `CaseFold` exists: comparing `ToLowerCase` results would
    // fail here, since one side ends in the final sigma "ς" (U+03C2) and the
    // other in the medial "σ" (U+03C3). `CaseFold` maps both to the medial
    // form.
    const folded = text(['CaseFold', str('ΟΔΟΣ')]);
    expect(folded).toBe('οδοσ');
    expect(folded).toBe(text(['CaseFold', str('οδοσ')]));
    expect(folded).toBe(text(['CaseFold', str('οδος')]));
    expect(text(['ToLowerCase', str('ΟΔΟΣ')])).not.toBe(
      text(['ToLowerCase', str('οδοσ')])
    );
  });

  test('clusters without a case mapping are untouched', () => {
    expect(text(['ToUpperCase', str(`a${ZWJ_FAMILY}${FLAG_FR}`)])).toBe(
      `A${ZWJ_FAMILY}${FLAG_FR}`
    );
    // The precomposed é uppercases to the precomposed É (one character).
    expect(text(['ToUpperCase', str(E_ACUTE_DECOMPOSED)])).toBe('É');
  });

  test('a non-string operand leaves the expression unevaluated', () => {
    for (const op of ['ToUpperCase', 'ToLowerCase', 'CaseFold'])
      expect(evalBox([op, 'x']).string).toBeUndefined();
  });
});

describe('StringCompare', () => {
  test('-1 / 0 / 1, as exact integers', () => {
    expect(evalBox(['StringCompare', str('a'), str('b')]).re).toBe(-1);
    expect(evalBox(['StringCompare', str('b'), str('a')]).re).toBe(1);
    expect(evalBox(['StringCompare', str('a'), str('a')]).re).toBe(0);
    expect(
      evalBox(['StringCompare', str('a'), str('b')]).type.matches('integer')
    ).toBe(true);
  });

  test('a prefix sorts before the longer string', () => {
    expect(evalBox(['StringCompare', str('ab'), str('abc')]).re).toBe(-1);
    expect(evalBox(['StringCompare', str(''), str('a')]).re).toBe(-1);
    expect(evalBox(['StringCompare', str(''), str('')]).re).toBe(0);
  });

  test('the order is on SCALARS, not UTF-16 code units', () => {
    // U+1F600 GRINNING FACE is astral: as UTF-16 it starts with the
    // surrogate U+D83D, which JS `<` sorts BELOW U+E000 (a private-use
    // character). By scalar order the astral character is greater — this is
    // the one case where `StringCompare` and the interpreter's raw `<`
    // disagree, deliberately (roadmap decision D6).
    expect(evalBox(['StringCompare', str('\u{1F600}'), str('')]).re).toBe(1);
    expect('\u{1F600}' < '').toBe(true);
  });

  test('NFC normalization happens before comparing', () => {
    // Both spellings of é normalize to U+00E9, so they compare equal.
    expect(
      evalBox([
        'StringCompare',
        str(E_ACUTE_PRECOMPOSED),
        str(E_ACUTE_DECOMPOSED),
      ]).re
    ).toBe(0);
  });

  test('a non-string operand leaves the expression unevaluated', () => {
    expect(evalBox(['StringCompare', 'x', str('a')]).string).toBeUndefined();
  });
});

describe('NumberFrom — the parse grammar', () => {
  // The accepted grammar (`docs/STRING_ROADMAP.md`, "Conversions"): optional
  // surrounding Unicode White_Space, an optional sign, then either a decimal
  // numeral (ASCII digits, optional "." fraction, optional e/E exponent) or
  // one of `oo`, `+oo`, `-oo`, `NaN`. The two sides of the "." differ (user
  // ruling 2026-08-16): the integer part may be omitted when a fraction
  // follows (".5" is 0.5), but a trailing "." with no fraction digits ("5.")
  // is a reject.
  test.each([
    ['42', '42'],
    ['-42', '-42'],
    ['+42', '42'],
    ['0', '0'],
    ['007', '7'],
    ['  12  ', '12'],
    [' 　12\t\n', '12'], // U+00A0 and U+3000 are White_Space too
    ['1.5', '1.5'],
    ['-0.25', '-0.25'],
    ['1.5e3', '1500'],
    ['-2.5E-3', '-0.0025'],
    ['1e400', '1e+400'],
    // A leading "." with no integer part: the common hand-entered spelling.
    ['.5', '0.5'],
    ['-.5', '-0.5'],
    ['+.5', '0.5'],
    ['.5e2', '50'],
    ['oo', '+oo'],
    ['+oo', '+oo'],
    ['-oo', '-oo'],
  ])('NumberFrom(%p) is %p', (input, expected) => {
    expect(evalBox(['NumberFrom', str(input)]).toString()).toBe(expected);
  });

  test('"NaN" parses to NaN — which is why failure cannot be NaN', () => {
    expect(evalBox(['NumberFrom', str('NaN')]).isNaN).toBe(true);
  });

  test.each([
    [''], // the empty string is a REJECT, not 0 and not NaN
    ['   '],
    ['1/3'], // rationals are not accepted: use DigitsFrom or arithmetic
    ['12abc'], // `parseFloat` would answer 12 — a numeric PREFIX is a reject
    ['abc'],
    ['5.'], // a trailing "." with no fraction digits is a truncation, not a
    // numeral — unlike ".5", which is accepted above
    ['.'],
    ['.e2'],
    ['1 2'], // whitespace is allowed only around the numeral
    ['1,5'],
    ['0x1f'], // no radix prefixes: use the `base` argument
    ['nan'], // the spellings are exact
    ['NAN'],
    ['Infinity'],
    ['١٢'], // ARABIC-INDIC DIGITs ONE TWO: ASCII digits only, to avoid
    // homoglyph confusion
    ['１２'], // FULLWIDTH DIGITs ONE TWO, likewise
    ['+'],
    ['e5'],
    ['1e'],
    ['1e2.5'],
  ])('NumberFrom(%p) is an error value', (input) => {
    const r = evalBox(['NumberFrom', str(input)]);
    expect(r.operator).toBe('Error');
    expect(r.isNaN).not.toBe(true);
  });

  test('the error names the offending text', () => {
    expect(evalBox(['NumberFrom', str('12abc')]).toString()).toContain(
      'invalid-number'
    );
  });

  test('a non-string operand leaves the expression unevaluated', () => {
    expect(evalBox(['NumberFrom', 'x']).string).toBeUndefined();
  });
});

describe('NumberFrom — letter digits are case-insensitive', () => {
  test('uppercase and lowercase hex digits read the same', () => {
    // `fromDigits` (shared with `DigitsFrom`) lowercases each letter digit
    // before the lookup, so the more common uppercase hex spelling works.
    expect(evalBox(['NumberFrom', str('FF'), 16]).toString()).toBe('255');
    expect(evalBox(['NumberFrom', str('ff'), 16]).toString()).toBe('255');
    expect(evalBox(['NumberFrom', str('Ff'), 16]).toString()).toBe('255');
    expect(evalBox(['DigitsFrom', str('FF'), 16]).toString()).toBe('255');
  });
});

describe('NumberFrom — exactness', () => {
  test('an integer numeral is an exact integer of any size', () => {
    const big = evalBox(['NumberFrom', str('123456789012345678901234567890')]);
    // Every digit survives: the numeral goes through the same route as a
    // literal, not through `parseFloat` (which would round to 17 digits).
    expect(big.toString()).toBe('123456789012345678901234567890');
    expect(big.isSame(ce.parse('123456789012345678901234567890'))).toBe(true);
  });

  test('a numeral boxes identically to the same literal', () => {
    for (const t of ['42', '1.5', '0.1', '1.5e3', '-2.5E-3'])
      expect(evalBox(['NumberFrom', str(t)]).isSame(ce.parse(t))).toBe(true);
  });

  test('an integer-part-less numeral is the same value as its 0-prefixed form', () => {
    // `.5` denotes exactly what `0.5` does — an exact decimal, not a float
    // approximation of one.
    expect(evalBox(['NumberFrom', str('.5')]).isSame(ce.parse('0.5'))).toBe(
      true
    );
    expect(evalBox(['NumberFrom', str('-.5')]).isSame(ce.parse('-0.5'))).toBe(
      true
    );
    expect(evalBox(['NumberFrom', str('.5e2')]).type.matches('integer')).toBe(
      true
    );
  });

  test('a decimal keeps its digits, and `.N()` does not change it', () => {
    // The engine's decimal literals are BigDecimal-backed: 22 significant
    // digits survive, where a double would keep about 17.
    const d = evalBox(['NumberFrom', str('0.1234567890123456789012')]);
    expect(d.toString()).toBe(ce.parse('0.1234567890123456789012').toString());
    // `NumberFrom("1.5")` is the value 1.5, not an approximation of it:
    // evaluating and numericizing agree.
    const one = evalBox(['NumberFrom', str('1.5')]);
    expect(one.N().toString()).toBe('1.5');
    expect(one.toString()).toBe('1.5');
  });

  test('an exponent numeral that denotes an integer IS an integer', () => {
    expect(evalBox(['NumberFrom', str('1.5e3')]).type.matches('integer')).toBe(
      true
    );
  });
});

describe('NumberFrom — the `base` argument', () => {
  test('integer numerals in base 2..36', () => {
    expect(evalBox(['NumberFrom', str('101'), 2]).re).toBe(5);
    expect(evalBox(['NumberFrom', str('-101'), 2]).re).toBe(-5);
    expect(evalBox(['NumberFrom', str('zz'), 36]).re).toBe(1295);
    expect(evalBox(['NumberFrom', str('ff'), 16]).re).toBe(255);
    // The base may be written as a numeric string, as `DigitsFrom` allows.
    expect(evalBox(['NumberFrom', str('101'), str('2')]).re).toBe(5);
  });

  test('only INTEGER numerals are accepted with a base', () => {
    expect(evalBox(['NumberFrom', str('1.5'), 2]).operator).toBe('Error');
    expect(evalBox(['NumberFrom', str('1e3'), 2]).operator).toBe('Error');
  });

  test('a digit outside the base is reported', () => {
    expect(evalBox(['NumberFrom', str('123'), 2]).toString()).toContain(
      'unexpected-digit'
    );
  });

  test('a base outside 2..36 is reported', () => {
    for (const base of [1, 0, 37])
      expect(evalBox(['NumberFrom', str('12'), base]).toString()).toContain(
        'unexpected-base'
      );
    // A fractional base never reaches the handler: the declared signature
    // `(string, base: (string|integer)?)` refuses it as a type error.
    expect(evalBox(['NumberFrom', str('12'), 2.5]).toString()).toContain(
      'incompatible-type'
    );
  });

  test('a STRING base is read whole: a numeric PREFIX is not a base', () => {
    // `Number.parseInt("16abc", 10)` is 16 — reading the base that way would
    // silently accept text the user never meant as a number.
    expect(
      evalBox(['NumberFrom', str('ff'), str('16abc')]).toString()
    ).toContain('unexpected-base');
    expect(
      evalBox(['DigitsFrom', str('ff'), str('16abc')]).toString()
    ).toContain('unexpected-base');
    // The well-formed spelling still works.
    expect(evalBox(['NumberFrom', str('ff'), str('16')]).re).toBe(255);
  });

  test('a `0x`/`0b` radix prefix is refused: the base operand is the authority', () => {
    // The base-less form rejects `"0x1f"`, so does this, also in the base of
    // the prefix.
    expect(evalBox(['NumberFrom', str('0x10'), 16]).toString()).toContain(
      'invalid-number'
    );
    expect(evalBox(['NumberFrom', str('-0b11'), 2]).toString()).toContain(
      'invalid-number'
    );
    // In base 12 and above, `0b1` is a numeral of the base (CE-1420).
    expect(evalBox(['NumberFrom', str('0b1'), 12]).re).toBe(133);
    expect(evalBox(['NumberFrom', str('0x10'), 36]).re).toBe(42804);
    expect(evalBox(['NumberFrom', str('0x10'), 10]).toString()).toContain(
      'invalid-number'
    );
    expect(evalBox(['NumberFrom', str('0b11'), 10]).toString()).toContain(
      'invalid-number'
    );
    expect(evalBox(['NumberFrom', str('0X10'), 10]).toString()).toContain(
      'invalid-number'
    );
    // A leading zero that is not a prefix is still fine.
    expect(evalBox(['NumberFrom', str('010'), 16]).re).toBe(16);
  });

  test('a long base-N numeral is read EXACTLY', () => {
    // `fromDigits` accumulates in a float (`value * base + k`), which rounds
    // past 2^53; the operator promises exactness, so the numeral is re-read
    // as a BigInt.
    const digits = 'fedcba9876543210fedcba9876543210';
    const expected = BigInt(`0x${digits}`);
    expect(evalBox(['NumberFrom', str(digits), 16]).toString()).toBe(
      expected.toString()
    );
    expect(evalBox(['NumberFrom', str(`-${digits}`), 16]).toString()).toBe(
      (-expected).toString()
    );
    // …and the exact value is the one `ce.parse` of the decimal spelling has.
    expect(
      evalBox(['NumberFrom', str(digits), 16]).isSame(
        ce.parse(expected.toString())
      )
    ).toBe(true);
  });
});

describe('routes: ce.box, ce.function, Epsil', () => {
  test('ce.function agrees with ce.box', () => {
    expect(
      ce
        .function('StringReplace', [
          ce.string('banana'),
          ce.string('na'),
          ce.string('X'),
        ])
        .evaluate().string
    ).toBe('baXX');
    expect(
      ce
        .function('StringJoin', [
          ce.function('List', [ce.string('a'), ce.string('b')]),
          ce.string('-'),
        ])
        .evaluate().string
    ).toBe('a-b');
    expect(
      ce.function('PadStart', [ce.string('7'), ce.number(3)]).evaluate().string
    ).toBe('  7');
    expect(ce.function('CaseFold', [ce.string('ΟΔΟΣ')]).evaluate().string).toBe(
      'οδοσ'
    );
    expect(
      ce
        .function('NumberFrom', [ce.string('1.5')])
        .evaluate()
        .toString()
    ).toBe('1.5');
  });

  test.each([
    ['StringJoin(["a", "b"], "-")', '"a-b"'],
    ['StringJoin(StringSplit("a b c"), ",")', '"a,b,c"'],
    ['Join("a", "b")', '"ab"'],
    ['StringReplace("banana", "na", "X")', '"baXX"'],
    ['StringReplace("banana", "na", "X", 1)', '"baXna"'],
    ['Trim("  hi  ")', '"hi"'],
    ['TrimStart("...hi", ".")', '"hi"'],
    ['TrimEnd("hi...", ".")', '"hi"'],
    ['StringRepeat("ab", 3)', '"ababab"'],
    ['PadStart("7", 3, "0")', '"007"'],
    ['PadEnd("7", 3, "0")', '"700"'],
    ['ToUpperCase("hi")', '"HI"'],
    ['ToLowerCase("HI")', '"hi"'],
    ['CaseFold("Hi")', '"hi"'],
    ['StringCompare("a", "b")', '-1'],
    ['NumberFrom("1.5")', '1.5'],
    ['NumberFrom("101", 2)', '5'],
  ])('Epsil: %s evaluates to %s', (source, expected) => {
    const { value, diagnostics } = executeEpsil(ce, source);
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe(expected);
  });

  test('Epsil: CaseFold is the caseless equality primitive', () => {
    const { value, diagnostics } = executeEpsil(
      ce,
      'CaseFold("ΟΔΟΣ") == CaseFold("οδοσ")'
    );
    expect(diagnostics).toEqual([]);
    expect(value.symbol).toBe('True');
  });
});

// String interpolation uses the operands' string values. Embedded quotes
// from serialization would become part of the interpolated text.

describe('String operator joins values, not serialized forms', () => {
  test('string ++ number', () => {
    const s = ce.box(['String', { str: 'x = ' }, 3]).evaluate();
    expect(s.string).toBe('x = 3');
  });

  test('string ++ string', () => {
    expect(
      ce.box(['String', { str: 'a' }, { str: 'b' }]).evaluate().string
    ).toBe('ab');
  });

  test('empty String() is the empty string', () => {
    expect(ce.box(['String']).evaluate().string).toBe('');
  });

  test('non-string operands use their default serialization', () => {
    const s = ce
      .box(['String', { str: 'value: ' }, ['Rational', 1, 2]])
      .evaluate();
    expect(s.string).toBe('value: 1/2');
  });

  test('symbol operands contribute their value', () => {
    ce.assign('x', 42);
    expect(ce.box(['String', { str: 'x is ' }, 'x']).evaluate().string).toBe(
      'x is 42'
    );
  });

  test('CE-3100: a name with no value is its name, a boolean its word', () => {
    expect(
      ce
        .box([
          'String',
          'mass',
          { str: ' ' },
          'True',
          { str: ' ' },
          ['f', 'xy'],
        ])
        .evaluate().string
    ).toBe('mass true f(xy)');
    expect(
      ce.box(['String', ['List', 'mass', 'False']]).evaluate().string
    ).toBe('massfalse');
  });
});

describe('StringJoin joins a collection of strings', () => {
  // `StringJoin`'s VARIADIC form was removed in Phase 2 of the strings work
  // (`docs/STRING_ROADMAP.md`, "`Join` vs. `StringJoin`"): its signature is
  // now `(collection<string | character>, separator: string?) -> string`, and
  // variadic concatenation is `Join(a, b, …)` or `"\(a)\(b)"` interpolation.
  test('n-ary concatenation is now Join', () => {
    expect(
      ce.box(['Join', { str: 'foo' }, { str: 'bar' }, { str: '!' }]).evaluate()
        .string
    ).toBe('foobar!');
  });

  test('an empty collection joins to the empty string', () => {
    expect(ce.box(['StringJoin', ['List']]).evaluate().string).toBe('');
  });

  test('a non-string operand is NOT coerced (it reports the type error)', () => {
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
    expect(
      ce
        .box(['StringJoin', ['List', { str: 'a' }, { str: 'b' }, { str: 'c' }]])
        .evaluate().string
    ).toBe('abc');
  });

  test('a single lazy collection (Map result) of strings is joined', () => {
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
    expect(ce.box(expr as any).evaluate().string).toBe(text);
  });
});

describe('StringFrom joins a collection of code points', () => {
  // Regression: `StringFrom` was declared `broadcastable: true`, so a list
  // argument was mapped element-wise BEFORE the evaluate handler ran, defeating
  // the handler's collection-join branches (['List',100,101,102] became the
  // list ["d","e","f"] instead of the joined "def").
  test('unicode-scalars over a list joins the code points', () => {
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
    expect(
      ce.box(['StringFrom', 100, { str: 'unicode-scalars' }]).evaluate().string
    ).toBe('d');
  });

  test('utf-8 round-trips through Utf8', () => {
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
    expect(from(ce, 128287).string).toBe('🔟');
  });

  test('a list of code points (a regional-indicator pair)', () => {
    expect(from(ce, ['List', 127467, 127479]).string).toBe('🇫🇷');
  });

  test('an ASCII code point', () => {
    expect(from(ce, 65).string).toBe('A');
  });

  // A string converts to its content and a boolean to its name. Their
  // printed forms carry quotes (`True.toString()` is `"True"` with the
  // quotes), which `StringFrom` returned until 2026-09-27; the description
  // promises `StringFrom(True)` is `"True"`.
  test('a string converts to its content', () => {
    expect(from(ce, { str: 'hi' }).string).toBe('hi');
  });

  test('a boolean converts to its name', () => {
    expect(from(ce, 'True').string).toBe('True');
  });

  test('a symbol keeps the printed form', () => {
    expect(from(ce, 'x').string).toBe('x');
  });

  test('an expression keeps the printed form', () => {
    expect(from(ce, ['Add', 'x', 1]).string).toBe('x + 1');
  });

  // A tuple carries the coordinates of a point, so it must not decode.
  test('a tuple of numbers keeps the printed form', () => {
    expect(from(ce, ['Tuple', 65, 66]).string).toBe('(65, 66)');
  });

  // A list with a non-number element is printed, not refused.
  test('a list that holds a symbol keeps the printed form', () => {
    expect(from(ce, ['List', 'x']).string).toBe('[x]');
  });

  // A list-typed expression whose elements cannot be reached yet walks to
  // nothing. That must not be read as an empty list of code points, or the
  // unresolved expression is lost.
  test('a list whose elements are unavailable keeps the printed form', () => {
    ce.declare('xs', 'list<integer>');
    expect(from(ce, ['Take', 'xs', 2]).string).toContain('Take');
  });

  test('an empty list is the empty string', () => {
    expect(from(ce, ['List']).string).toBe('');
  });

  // `NaN`, an infinity, a non-integer, a negative number and a complex
  // number are not code points, so with no format they keep printing.
  test('a number that cannot be a code point keeps the printed form', () => {
    expect(from(ce, 'NaN').string).toBe('NaN');
    expect(from(ce, 'PositiveInfinity').string).toBe('+oo');
    expect(from(ce, 1.5).string).toBe('1.5');
    expect(from(ce, -1).string).toBe('-1');
    expect(from(ce, ['Complex', 1, 2]).string).toBe('(1 + 2i)');
    expect(from(ce, ['List', 65, 1.5]).string).toBe('[65,1.5]');
  });

  test('an explicit "default" format still prints a number', () => {
    expect(
      ce.box(['StringFrom', 128287, { str: 'default' }]).evaluate().string
    ).toBe('128287');
  });

  // CE-1845: an unknown format gave the printed form (`"65"`).
  test('a format name it does not know is an expected-value error', () => {
    for (const format of ['bogus', 'UTF-8']) {
      const expr = ce.box(['StringFrom', 65, { str: format }]).evaluate();
      expect(expr.operator).toBe('Error');
      expect(expr.toString()).toContain('expected-value');
      expect(expr.toString()).toContain(format);
    }
  });

  // An invalid Unicode scalar value answers what the explicit
  // `"unicode-scalars"` format answers for it: `String.fromCodePoint` throws
  // a `RangeError`, which the evaluation reports as an `internal-error`.
  test('a code point above U+10FFFF is the same error as the explicit format', () => {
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
    expect(chars(ce, 'abc')).toEqual(['a', 'b', 'c']);
  });

  test('empty string yields an empty list', () => {
    expect(ce.box(['Characters', { str: '' }]).evaluate().operator).toBe(
      'List'
    );
    expect(chars(ce, '')).toEqual([]);
  });

  test('astral (emoji) characters stay whole', () => {
    expect(chars(ce, 'a😀b')).toEqual(['a', '😀', 'b']);
  });

  test('a combining-mark sequence is one character', () => {
    // 'e' + U+0301 combining acute (NFD) is a single grapheme cluster.
    // Strings are NFC-normalized when boxed (boxed-string.ts), so the
    // cluster comes back as the precomposed U+00E9.
    expect(chars(ce, 'cafe\u0301')).toEqual(['c', 'a', 'f', '\u00e9']);
  });

  test('a ZWJ emoji sequence is one character', () => {
    expect(chars(ce, 'a👨‍👩‍👧b')).toEqual(['a', '👨‍👩‍👧', 'b']);
  });

  test('matches GraphemeClusters (synonym)', () => {
    const viaSynonym = ce
      .box(['GraphemeClusters', { str: 'a👨‍👩‍👧é' }])
      .evaluate()
      .ops!.map((x) => x.string!);
    expect(chars(ce, 'a👨‍👩‍👧é')).toEqual(viaSynonym);
  });

  test('a non-string operand is NOT coerced (it reports the type error)', () => {
    // Non-coercion survives rung 3; only the shape of the refusal changes
    // (the validation error bubbles out instead of freezing in place).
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
    expect(split(ce, { str: '  foo bar  baz ' })).toEqual([
      'foo',
      'bar',
      'baz',
    ]);
  });

  test('explicit separator uses JS split semantics (empty parts kept)', () => {
    expect(split(ce, { str: 'a,b,,c' }, { str: ',' })).toEqual([
      'a',
      'b',
      '',
      'c',
    ]);
  });

  test('whitespace means the Unicode White_Space code points, not just ASCII', () => {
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
    expect(intString(ce, -42)).toBe('-42');
    expect(intString(ce, 42)).toBe('42');
    expect(intString(ce, -42, 16)).toBe('-2a');
  });

  test('with a length, a negative integer keeps its sign (CE-3864)', () => {
    expect(intString(ce, -5, 10, 2)).toBe('-05');
    expect(intString(ce, -42, 10, 5)).toBe('-00042');
    expect(intString(ce, -12345, 10, 2)).toBe('-45');
    expect(intString(ce, 0, 10, 2)).toBe('00');
  });

  test('DigitsFrom(IntegerString(n)) round-trips a negative integer', () => {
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
    ce.assign('m', 255);
    ce.assign('c', 16);
    expect(ce.box(['IntegerString', 'm', 'c']).evaluate().string).toBe('ff');
  });

  test('a symbol with a value that is not an integer is a type error', () => {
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
    expect(digits(ce, { str: '101' }, 2).re).toBe(5);
    expect(digits(ce, { str: '2a' }, 16).re).toBe(42);
    expect(digits(ce, { str: 'z' }, 36).re).toBe(35);
  });

  test('a numeric STRING base is used', () => {
    expect(digits(ce, { str: '101' }, { str: '2' }).re).toBe(5);
    expect(digits(ce, { str: '2a' }, { str: '16' }).re).toBe(42);
  });

  test('the base-less form and the 0x/0b prefixes are unchanged', () => {
    expect(digits(ce, { str: '101' }).re).toBe(101);
    expect(digits(ce, { str: '-42' }).re).toBe(-42);
    expect(digits(ce, { str: '0xff' }).re).toBe(255);
    expect(digits(ce, { str: '0b101' }).re).toBe(5);
  });

  test('a base outside 2..36 is an error', () => {
    for (const base of [1, 0, 37, 99]) {
      const e = digits(ce, { str: '101' }, base);
      expect(e.operator).toBe('Error');
      expect(e.toString()).toContain('unexpected-base');
    }
  });

  test('DigitsFrom(IntegerString(n, b), b) round-trips', () => {
    for (const base of [2, 8, 16, 36]) {
      for (const n of [0, 5, 42, 1234, -77]) {
        const s = ce.box(['IntegerString', n, base]).evaluate();
        expect(ce.box(['DigitsFrom', s, base]).evaluate().re).toBe(n);
      }
    }
  });
});
