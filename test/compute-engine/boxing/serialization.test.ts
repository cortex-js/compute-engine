import { engine as ce } from '../../utils';
import { ComputeEngine, LatexSyntax } from '../../../src/compute-engine';
import { BigDecimal } from '../../../src/big-decimal';
import { toAsciiMath } from '../../../src/compute-engine/boxed-expression/ascii-math';

// There are several paths that need to be tested:
// - expr.json: only use shorthands, no sugaring/prettification, numbers are
//   always converted to JavaScript numbers and may lose precision
// - expr.toJson({}): use shorthand when possible (no metadata), does prettify,
// numbers precision is preserved
// - expr.toJson(options): custom options

describe('JSON PROPERTY', () => {
  // Nan, +Infinity, -Infinity are represented as symbols
  test(`Numeric symbols: Nan`, () =>
    expect(ce.expr({ num: 'NaN' }).json).toMatchInlineSnapshot(`NaN`));
  test(`Numeric symbols: +Infinity`, () =>
    expect(ce.expr({ num: '+infinity' }).json).toMatchInlineSnapshot(
      `PositiveInfinity`
    ));
  test(`Numeric symbols: -Infinity`, () =>
    expect(ce.expr({ num: '-infinity' }).json).toMatchInlineSnapshot(
      `NegativeInfinity`
    ));

  test(`No prettification`, () => {
    const expr = ce.parse('\\frac{\\sqrt{x^2-1}}{2}');
    expect(expr.json).toMatchInlineSnapshot(`
      [
        Multiply,
        [
          Rational,
          1,
          2,
        ],
        [
          Sqrt,
          [
            Add,
            [
              Power,
              x,
              2,
            ],
            -1,
          ],
        ],
      ]
    `);
  });

  test(`Approximate numbers (precision)`, () => {
    const expr = ce.parse('1.2345678912345678901234');
    expect(expr.json).toMatchObject({ num: '1.2345678912345678901234' });
  });
  test(`Approximate numbers (range to infinity)`, () => {
    const expr = ce.parse('1.23456789e400');
    expect(expr.json).toMatchObject({ num: '1.23456789e+400' });
  });
  test(`Approximate numbers (range to 0)`, () => {
    const expr = ce.parse('1.23456789e-400');
    expect(expr.json).toMatchObject({ num: '1.23456789e-400' });
  });
  test(`Exact rationals (repeating decimal)`, () => {
    const expr = ce.parse('1.(2345)');
    expect(expr.json).toMatchInlineSnapshot(`
      [
        Rational,
        12344,
        9999,
      ]
    `);
  });
});

describe('DEFAULT JSON SERIALIZATION', () => {
  // Nan, +Infinity, -Infinity are represented as symbols
  test(`Numeric symbols: Nan`, () =>
    expect(ce.expr({ num: 'NaN' }).toMathJson({})).toMatchInlineSnapshot(
      `NaN`
    ));
  test(`Numeric symbols: +Infinity`, () =>
    expect(ce.expr({ num: '+infinity' }).toMathJson({})).toMatchInlineSnapshot(
      `PositiveInfinity`
    ));
  test(`Numeric symbols: -Infinity`, () =>
    expect(ce.expr({ num: '-infinity' }).toMathJson({})).toMatchInlineSnapshot(
      `NegativeInfinity`
    ));

  test(`No prettification`, () => {
    const expr = ce.parse('\\frac{\\sqrt{x^2-1}}{2}');
    expect(expr.toMathJson({})).toMatchInlineSnapshot(`
      [
        Multiply,
        [
          Rational,
          1,
          2,
        ],
        [
          Sqrt,
          [
            Subtract,
            [
              Square,
              x,
            ],
            1,
          ],
        ],
      ]
    `);
  });

  test(`Approximate numbers (precision)`, () => {
    const expr = ce.parse('1.2345678912345678901234');
    expect(expr.toMathJson({})).toMatchInlineSnapshot(
      `1.2345678912345678901234`
    );
  });
  test(`Approximate numbers (range to infinity)`, () => {
    const expr = ce.parse('1.23456789e400');
    expect(expr.toMathJson({})).toMatchInlineSnapshot(`1.23456789e+400`);
  });
  test(`Approximate numbers (range to 0)`, () => {
    const expr = ce.parse('1.23456789e-400');
    expect(expr.toMathJson({})).toMatchInlineSnapshot(`1.23456789e-400`);
  });
  test(`Exact rationals (repeating decimal)`, () => {
    const expr = ce.parse('1.(2345)');
    expect(expr.toMathJson({})).toMatchInlineSnapshot(`
      [
        Rational,
        12344,
        9999,
      ]
    `);
  });
});

describe('CUSTOM JSON SERIALIZATION', () => {
  // Nan, +Infinity, -Infinity are represented as symbols
  test(`Numeric symbols: Nan`, () =>
    expect(ce.expr({ num: 'NaN' }).toMathJson({})).toMatchInlineSnapshot(
      `NaN`
    ));
  test(`Numeric symbols: +Infinity`, () =>
    expect(ce.expr({ num: '+infinity' }).toMathJson({})).toMatchInlineSnapshot(
      `PositiveInfinity`
    ));
  test(`Numeric symbols: -Infinity`, () =>
    expect(ce.expr({ num: '-infinity' }).toMathJson({})).toMatchInlineSnapshot(
      `NegativeInfinity`
    ));

  test(`No prettification`, () => {
    const expr = ce.parse('\\frac{\\sqrt{x^2-1}}{2}');
    expect(expr.toMathJson({ prettify: false })).toMatchInlineSnapshot(`
      [
        Multiply,
        [
          Rational,
          1,
          2,
        ],
        [
          Sqrt,
          [
            Add,
            [
              Power,
              x,
              2,
            ],
            -1,
          ],
        ],
      ]
    `);
  });

  test(`Approximate numbers (precision), with custom precision`, () => {
    const expr = ce.parse('1.2345678912345678901234');
    expect(
      expr.toMathJson({ digits: { fractional: 6 } })
    ).toMatchInlineSnapshot(`1.234568`);
  });
  test(`Approximate numbers (range to infinity)`, () => {
    const expr = ce.parse('1.23456789e400');
    expect(expr.toMathJson({})).toMatchInlineSnapshot(`1.23456789e+400`);
  });
  test(`Approximate numbers (range to 0)`, () => {
    const expr = ce.parse('1.23456789e-400');
    expect(expr.toMathJson({})).toMatchInlineSnapshot(`1.23456789e-400`);
  });

  test(`Exact rationals (repeating decimal)`, () => {
    const expr = ce.parse('1.(2345)');
    expect(expr.toMathJson({})).toMatchInlineSnapshot(`
      [
        Rational,
        12344,
        9999,
      ]
    `);
  });

  // test(`Custom invisible multiply`, () => {
  //   const expr = ce.parse('2x');
  //   expect(expr.toMathJson(opts)).toMatchInlineSnapshot();
  // });

  test(`No shorthands`, () => {
    const expr = ce.parse('2x+\\sin(x+1)');
    expect(expr.toMathJson({ shorthands: [] })).toMatchInlineSnapshot(`
      {
        fn: [
          Add,
          {
            fn: [
              Multiply,
              {
                num: 2,
              },
              {
                sym: x,
              },
            ],
          },
          {
            fn: [
              Sin,
              {
                fn: [
                  Add,
                  {
                    sym: x,
                  },
                  {
                    num: 1,
                  },
                ],
              },
            ],
          },
        ],
      }
    `);
  });

  test(`No Sqrt`, () => {
    const expr = ce.parse('\\sqrt{x+1}');
    expect(expr.toMathJson({ exclude: ['Sqrt'] })).toMatchInlineSnapshot(`
      [
        Power,
        [
          Add,
          x,
          1,
        ],
        [
          Rational,
          1,
          2,
        ],
      ]
    `);
  });
});

describe('toMathJson metadata option', () => {
  // Regression: passing metadata: ['latex'] (or ['wikidata']) used to be
  // silently dropped because defaultOptions.metadata stayed []. Only
  // metadata: ['all'] worked. Fixed by adding an Array.isArray() branch.

  test(`metadata: ['latex'] populates the latex field`, () => {
    const expr = ce.number(3.14);
    const result = expr.toMathJson({ metadata: ['latex'] }) as {
      latex?: string;
      wikidata?: string;
    };
    expect(result.latex).toBeDefined();
    expect(result.wikidata).toBeUndefined();
  });

  test(`metadata: ['wikidata'] populates the wikidata field, not latex`, () => {
    // Pi has a wikidata entry
    const expr = ce.symbol('Pi');
    const result = expr.toMathJson({ metadata: ['wikidata'] }) as {
      latex?: string;
      wikidata?: string;
    };
    expect(result.wikidata).toBeDefined();
    expect(result.latex).toBeUndefined();
  });

  test(`metadata: ['all'] populates both fields (legacy behavior preserved)`, () => {
    const expr = ce.symbol('Pi');
    const result = expr.toMathJson({ metadata: ['all'] }) as {
      latex?: string;
      wikidata?: string;
    };
    expect(result.latex).toBeDefined();
    expect(result.wikidata).toBeDefined();
  });

  test(`metadata: [] populates neither field (default)`, () => {
    const expr = ce.symbol('Pi');
    // With shorthand allowed and no metadata, a symbol is shorthanded to a string
    const result = expr.toMathJson({ metadata: [] });
    expect(
      typeof result === 'string' || (result as any).latex === undefined
    ).toBe(true);
  });
});

describe('toMathJson shorthands option', () => {
  // Regression: passing shorthands: ['all'] used to be silently broken.
  // The 'all' branch correctly expanded defaultOptions.shorthands, but a
  // following unconditional `if (Array.isArray(...))` overwrote it back
  // to the literal `['all']` (which matches no actual shorthand kind),
  // effectively disabling all shorthands. Fixed by changing the second
  // `if` to `else if`.

  test(`shorthands: ['all'] enables shorthands (array form)`, () => {
    const expr = ce.parse('1 + x');
    // With shorthands enabled, an Add of a number and a symbol uses the
    // function-shorthand array form rather than the verbose { fn: [...] } shape.
    const result = expr.toMathJson({ shorthands: ['all'] });
    expect(Array.isArray(result)).toBe(true);
  });

  test(`shorthands: 'all' (string) enables shorthands`, () => {
    const expr = ce.parse('1 + x');
    const result = expr.toMathJson({ shorthands: 'all' as any });
    expect(Array.isArray(result)).toBe(true);
  });

  test(`shorthands: [] disables all shorthands`, () => {
    const expr = ce.parse('1 + x');
    const result = expr.toMathJson({ shorthands: [] });
    // Without function shorthand, Add becomes { fn: [...] } object form.
    expect(typeof result).toBe('object');
    expect(Array.isArray(result)).toBe(false);
  });

  test(`shorthands: ['function'] enables only function shorthand`, () => {
    const expr = ce.parse('1 + x');
    const result = expr.toMathJson({ shorthands: ['function'] });
    // Function shorthand kicks in: the result is a flat array
    expect(Array.isArray(result)).toBe(true);
  });
});

// REVIEW.md G6: BoxedString.json dropped the MathJSON '...' string delimiters
// for symbol-like content, so re-boxing the serialized JSON yielded a *symbol*
// instead of a string — a round-trip identity loss. A string literal must
// always be single-quote wrapped.
describe('String round-trip (REVIEW.md G6)', () => {
  for (const s of ['world', 'hello', 'hello world', '123', '']) {
    test(`ce.string(${JSON.stringify(s)}) round-trips as a string`, () => {
      const str = ce.string(s);
      const reboxed = ce.expr(str.json as any);
      expect(reboxed.type.toString()).toBe('string');
      expect(reboxed.string).toBe(s);
      expect(str.isSame(reboxed)).toBe(true);
    });
  }

  test('symbol-like string json is quoted, not bare', () => {
    expect(ce.string('world').json).toBe("'world'");
  });
});

// REVIEW.md G7: re-boxing the canonical JSON of an expression with bound
// variables (Sum/Product/Integrate, incl. Function-wrapped) was once not
// `isSame`-equal to the original — bound-variable identity was unstable
// across boxings. Resolved by intervening boxing work; pinned here.
describe('Bound-variable identity across re-boxing (REVIEW.md G7)', () => {
  const shapes: [string, any][] = [
    ['plain Sum (Limits)', ['Sum', ['Power', 'k', 2], ['Limits', 'k', 1, 'n']]],
    [
      'Function-wrapped Sum',
      ['Function', ['Sum', ['Power', 'k', 2], ['Limits', 'k', 1, 'n']], 'n'],
    ],
    [
      'Function-wrapped Product',
      ['Function', ['Product', 'k', ['Limits', 'k', 1, 'n']], 'n'],
    ],
    [
      'Function-wrapped Integrate',
      [
        'Function',
        ['Integrate', ['Power', 'x', 2], ['Tuple', 'x', 0, 'n']],
        'n',
      ],
    ],
    ['Tuple-form Sum', ['Sum', 'k', ['Tuple', 'k', 1, 10]]],
  ];

  for (const [name, json] of shapes) {
    test(`${name} is isSame-stable across re-boxing`, () => {
      const original = ce.box(json);
      const reboxed = ce.box(original.json as any);
      expect(original.isSame(reboxed)).toBe(true);
      expect(reboxed.isSame(original)).toBe(true);
      // Triple re-box: identity must not degrade with repetition
      const tripled = ce.box(ce.box(reboxed.json as any).json as any);
      expect(original.isSame(tripled)).toBe(true);
    });
  }

  test('parsed sum is isSame-stable across re-boxing', () => {
    const parsed = ce.parse('\\sum_{k=1}^n k^2');
    expect(parsed.isSame(ce.box(parsed.json as any))).toBe(true);
  });
});

// Display-digits control (`digits` option): significant figures and decimal
// places, applied at serialization time (a display concern, not the value).
describe('DISPLAY DIGITS', () => {
  const sig3 = { digits: { significant: 3 } } as const;
  const frac2 = { digits: { fractional: 2 } } as const;

  describe('toMathJson', () => {
    test('π (N) → 3 sig figs / 2 fractional', () => {
      const e = ce.parse('\\pi').N();
      expect(e.toMathJson(sig3)).toEqual('3.14');
      expect(e.toMathJson(frac2)).toEqual('3.14');
    });

    test('N(1/3) → 3 sig figs / 2 fractional', () => {
      const e = ce.parse('\\frac{1}{3}').N();
      expect(e.toMathJson(sig3)).toEqual('0.333');
      expect(e.toMathJson(frac2)).toEqual('0.33');
    });

    test('1500. (float) stays fixed notation (not 1.5e3)', () => {
      const e = ce.parse('1500.');
      // exact integer: significant is a no-op
      expect(e.toMathJson(sig3)).toEqual(1500);
      expect(e.toMathJson(frac2)).toEqual({ num: '1500.00' });
    });

    test('integer-valued floats (1500.0, 7.0) pad like other floats', () => {
      // A literal with a decimal point is a big decimal, which is never
      // exact, so these are floats: `{ fractional }` pads them like any
      // float, and `{ significant }` keeps their integer digits (in the
      // string form of a formatted float).
      const a = ce.parse('1500.0');
      expect(a.toMathJson(frac2)).toEqual('1500.00');
      expect(a.toMathJson(sig3)).toEqual('1500.0');

      const b = ce.parse('7.0');
      expect(b.toMathJson(frac2)).toEqual('7.00');
      expect(b.toMathJson(sig3)).toEqual('7.0');

      const c = ce.parse('123456.0');
      expect(c.toMathJson(frac2)).toEqual('123456.00');
      expect(c.toMathJson(sig3)).toEqual('123456.0');
    });

    test('0.00123456 (float) → 3 sig figs / 2 fractional', () => {
      const e = ce.parse('0.00123456');
      expect(e.toMathJson(sig3)).toEqual('0.00123');
      expect(e.toMathJson(frac2)).toEqual('0.00');
    });

    test('123456 (exact int): significant is a no-op, fractional pads', () => {
      const e = ce.parse('123456');
      expect(e.toMathJson(sig3)).toEqual(123456);
      expect(e.toMathJson(frac2)).toEqual({ num: '123456.00' });
    });

    test('exact rational 1/3 stays a symbolic fraction', () => {
      const e = ce.parse('\\frac{1}{3}');
      expect(e.toMathJson(sig3)).toEqual(['Rational', 1, 3]);
      expect(e.toMathJson(frac2)).toEqual(['Rational', 1, 3]);
    });

    test('high precision (BigDecimal path): π to 5 sig figs', () => {
      const savedCE = ce.precision;
      const savedBD = BigDecimal.precision;
      try {
        ce.precision = 30;
        expect(
          ce
            .parse('\\pi')
            .N()
            .toMathJson({ digits: { significant: 5 } })
        ).toEqual('3.1416');
      } finally {
        ce.precision = savedCE;
        BigDecimal.precision = savedBD;
      }
    });
  });

  describe('toLatex', () => {
    test('π (N) → 3 sig figs / 2 fractional', () => {
      const e = ce.parse('\\pi').N();
      expect(e.toLatex(sig3)).toEqual('3.14');
      expect(e.toLatex(frac2)).toEqual('3.14');
    });

    test('exact rational 1/3 stays \\frac{1}{3}', () => {
      const e = ce.parse('\\frac{1}{3}');
      expect(e.toLatex(sig3)).toEqual('\\frac{1}{3}');
      expect(e.toLatex(frac2)).toEqual('\\frac{1}{3}');
    });
  });

  describe('AsciiMath', () => {
    test('π (N) → 3 sig figs / 2 fractional', () => {
      const e = ce.parse('\\pi').N();
      expect(toAsciiMath(e as any, sig3)).toEqual('3.14');
      expect(toAsciiMath(e as any, frac2)).toEqual('3.14');
    });

    test('exact integer: significant no-op, fractional pads', () => {
      const e = ce.parse('123456');
      expect(toAsciiMath(e as any, sig3)).toEqual('123456');
      expect(toAsciiMath(e as any, frac2)).toEqual('123456.00');
    });
  });

  // A bare number is not a `DisplayDigits` value. It is rejected with the
  // validation error, which names the accepted values, on every route that
  // takes `digits`. (It crashed with `RangeError: The number NaN cannot be
  // converted to a BigInt` on a bignum-precision engine in Tycho 0.72.0; it
  // was then accepted with the convention of the removed `fractionalDigits`
  // option, until that option was removed.)
  describe('invalid digits values are a validation error, not a crash', () => {
    test('a bare number is rejected by toLatex() and toMathJson()', () => {
      const e = ce.parse('1/3').N();
      expect(() => e.toLatex({ digits: 6 as any })).toThrow(
        /Invalid `digits` option: 6/
      );
      expect(() => e.toMathJson({ digits: -4 as any })).toThrow(
        /Invalid `digits` option: -4/
      );
    });

    test('a bare number is rejected by a standalone LatexSyntax and by AsciiMath', () => {
      expect(() =>
        new LatexSyntax({ digits: 2 as any }).serialize({ num: '1.23456' })
      ).toThrow(/Invalid `digits` option/);
      expect(() =>
        toAsciiMath(ce.parse('1/3').N(), { digits: 2 as any })
      ).toThrow(/Invalid `digits` option/);
    });

    test('an invalid digits shape is a validation error, not a crash', () => {
      expect(() =>
        ce
          .parse('1/3')
          .N()
          .toLatex({ digits: { sig: 3 } })
      ).toThrow(/Invalid `digits` option/);
    });
  });

  // A solidus-rendered fraction juxtaposed with FOLLOWING material absorbs it
  // on re-parse (`1/2(sq)` → `1/(2(sq))`, a different value). A non-canonical
  // `InvisibleOperator` must keep explicit grouping around a solidus-styled
  // `Divide`/`Rational` operand when more material follows (Tycho item 53).
  describe('juxtaposed solidus Divide keeps grouping (Tycho item 53)', () => {
    test('deep non-canonical InvisibleOperator(Divide, Delimiter) round-trips', () => {
      // The Subtract operand sits at level 4, where the default fraction
      // style flips to inline-solidus; the Add operand sits at level 3 and
      // keeps `\frac`.
      const nc = ce.parse(
        'F_{s}(x, y, Z, s)=\\operatorname{vector}((x,y,Z)-\\frac{1}{2}(sF_1(x, y, Z)), \\frac{1}{2}(sF_1(x, y, Z))+(x,y,Z))',
        { canonical: false }
      );
      const out = nc.latex;
      expect(out).toContain('(1/2)(sF_1(x,y,Z))');
      expect(out).not.toMatch(/[^(]1\/2\(/);
    });

    test('a trailing solidus fraction needs no wrap (value-equivalent)', () => {
      // `x·(1/2)` and `(x·1)/2` are the same value: no churn in last position.
      const t = ce.box(['InvisibleOperator', 'x', ['Divide', 1, 2]], {
        canonical: false,
      });
      expect(t.latex).toEqual('x\\frac{1}{2}');
    });

    test('quotient-styled fractions are unchanged', () => {
      const t = ce.box(['InvisibleOperator', ['Divide', 1, 2], 'x'], {
        canonical: false,
      });
      expect(t.latex).toEqual('\\frac{1}{2}x');
    });
  });

  // A bare symbol juxtaposed with a parenthesized comma-group re-parses as a
  // function CALL (`s(1,2,3)` → `["s",1,2,3]`) — a `Multiply` must emit an
  // explicit multiplication separator between them (Tycho item 50).
  describe('symbol × tuple keeps explicit multiply (Tycho item 50)', () => {
    test('Multiply(symbol, Tuple) round-trips as a product', () => {
      const t = ce.box(['Multiply', 's', ['Tuple', 1, 2, 3]], {
        canonical: false,
      });
      expect(t.latex).toEqual('s\\times(1,2,3)');
      expect(ce.parse(t.latex, { canonical: false }).canonical.json).toEqual(
        ce.parse('s\\times(1,2,3)', { canonical: false }).canonical.json
      );
    });

    test('Multiply(symbol, Delimiter(Sequence)) round-trips as a product', () => {
      const t = ce.box(
        ['Multiply', 's', ['Delimiter', ['Sequence', 'x', 'y', 'z']]],
        { canonical: false }
      );
      expect(ce.parse(t.latex, { strict: false }).json).toMatchObject([
        'Multiply',
        's',
        ['Tuple', 'x', 'y', 'z'],
      ]);
    });

    test('a symbol × single-expression group gets an explicit multiply (`s(x+1)` re-parses as a call)', () => {
      const t = ce.box(['Multiply', 's', ['Delimiter', ['Add', 'x', 1]]], {
        canonical: false,
      });
      expect(t.latex).toEqual('s\\times(x+1)');
      expect(ce.parse(t.latex).operator).toEqual('Multiply');
    });

    test('a number × tuple stays juxtaposed (a number cannot head a call)', () => {
      const t = ce.box(['Multiply', 2, ['Tuple', 1, 2]], { canonical: false });
      expect(t.latex).toEqual('2(1,2)');
    });
  });

  // A symbol juxtaposed with a parenthesized single-expression group
  // re-parses as a function CALL: an undeclared head is applied, and a single
  // UPPERCASE letter (`K(2-0.1)` → `["K", …]`) is a predicate application
  // whatever it resolves to. A `Multiply`/`InvisibleOperator` must emit an
  // explicit multiplication separator between them (Tycho item 71).
  describe('symbol × parenthesized group keeps explicit multiply (Tycho item 71)', () => {
    test("consumer repro: Multiply(K, Subtract(…)) re-parses as a product, not K's application", () => {
      const t = ce.box(
        ['Multiply', 'K', ['Subtract', ['ElementMax', 1, 2], 0.1]],
        { canonical: false }
      );
      const out = t.toLatex();
      expect(out).toEqual('K\\times(\\operatorname{ElementMax}(1, 2)-0.1)');
      expect(ce.parse(out, { strict: false }).operator).toEqual('Multiply');
    });

    test('Multiply(K, Add) round-trips as a product even when K resolves to a value', () => {
      const t = ce.box(['Multiply', 'K', ['Add', 'x', 1]], {
        canonical: false,
      });
      expect(t.toLatex()).toEqual('K\\times(x+1)');
      expect(ce.parse(t.toLatex(), { strict: false }).json).toEqual([
        'Multiply',
        'K',
        ['Add', 'x', 1],
      ]);
    });

    test('a lowercase symbol × single-expression group gets an explicit multiply and round-trips', () => {
      const t = ce.box(['Multiply', 'x', ['Add', 'y', 'z']], {
        canonical: false,
      });
      expect(t.toLatex()).toEqual('x\\times(y+z)');
      expect(ce.parse(t.toLatex(), { strict: false }).operator).toEqual(
        'Multiply'
      );
    });

    test('a multi-letter symbol × single-expression group gets an explicit multiply and round-trips', () => {
      const t = ce.box(['Multiply', 'abc', ['Add', 'x', 1]], {
        canonical: false,
      });
      expect(t.toLatex()).toEqual('\\mathrm{abc}\\times(x+1)');
      expect(ce.parse(t.toLatex(), { strict: false }).operator).toEqual(
        'Multiply'
      );
    });

    test('a symbolic-fraction factor is pulled into the numerator and round-trips', () => {
      const t = ce.box(['Multiply', ['Rational', 1, 2], ['Add', 'x', 1]], {
        canonical: false,
      });
      expect(t.toLatex()).toEqual('\\frac{x+1}{2}');
      expect(ce.parse(t.toLatex(), { strict: false }).operator).toEqual(
        'Multiply'
      );
    });

    test('a non-canonical InvisibleOperator(K, Delimiter) re-parses as a product', () => {
      const t = ce.box(
        [
          'InvisibleOperator',
          'K',
          ['Delimiter', ['Subtract', ['ElementMax', 1, 2], 0.1]],
        ],
        { canonical: false }
      );
      expect(ce.parse(t.toLatex(), { strict: false }).operator).toEqual(
        'Multiply'
      );
    });
  });

  // A big-op body is parsed back at MULTIPLICATION_PRECEDENCE, so an
  // additive body must be fenced or its trailing terms escape the operator
  // on re-parse — and a body-bound index in the escaped terms degenerates to
  // a free symbol (`i` → the imaginary unit). Tycho item 55.
  describe('Sum/Product additive bodies are fenced (Tycho item 55)', () => {
    test('an Add body round-trips value-for-value', () => {
      const s = ce.box(
        ce.parse('\\sum_{i=1}^{3}\\left(i+1\\right)', { canonical: false }).json
      );
      expect(s.latex).toEqual('\\sum_{i=1}^3(i+1)');
      expect(ce.parse(s.latex).evaluate().re).toBe(9); // was 7: (\sum i)+1
    });

    test('a Subtract body keeps its bound index on re-parse', () => {
      const p = ce.box(
        ce.parse('\\prod_{i=1}^{5}\\left(x-\\frac{i}{5}\\right)', {
          canonical: false,
        }).json
      );
      const rt = ce.parse(p.latex, { strict: false });
      expect(rt.operator).toBe('Product'); // not Add(Product, …)
      // The index `i` must still be bound inside the body, not a free
      // imaginary unit.
      expect(JSON.stringify(rt.json)).not.toContain('Complex');
    });

    test('tighter-binding bodies stay unfenced', () => {
      expect(
        ce.box(['Sum', ['Multiply', 2, 'i'], ['Limits', 'i', 1, 3]]).latex
      ).toEqual('\\sum_{i=1}^32i');
      expect(
        ce.box(['Sum', ['Divide', 1, 'i'], ['Limits', 'i', 1, 3]]).latex
      ).toEqual('\\sum_{i=1}^3\\frac{1}{i}');
      expect(ce.box(['Sum', 'i', ['Limits', 'i', 1, 3]]).latex).toEqual(
        '\\sum_{i=1}^3i'
      );
    });
  });
});

// A symbol serializes as its NAME, whatever the name currently holds. The
// "materialize lazy collections before serializing" guard in `toString()`,
// `latex` and `toLatex()` was keyed on `isLazyCollection`, which a symbol
// delegates to its assigned value: a symbol bound to a DERIVED collection
// (the evaluated result of `Join`, a comprehension, …) is a lazy view, so it
// took the materialization path and serialized as its value while `.json`
// still reported the symbol — `.json` and `.latex` disagreeing about what the
// expression IS. Tycho item 100 (regression vs 0.95.1).
describe('A symbol bound to a lazy collection serializes as its name (Tycho item 100)', () => {
  test('derived collection (Join)', () => {
    const engine = new ComputeEngine();
    engine.assign('L', engine.box(['List', 1, 2, 3]));
    engine.assign('L', engine.box(['Join', 'L', ['List', 4]]).evaluate());

    expect(engine.symbol('L').json).toEqual('L');
    expect(engine.symbol('L').latex).toEqual('L');
    expect(engine.symbol('L').toLatex()).toEqual('L');
    expect(engine.symbol('L').toString()).toEqual('L');
    expect(engine.box('L').latex).toEqual('L');

    // ... but the VALUE is still the collection
    expect(engine.symbol('L').value?.toString()).toEqual('[1,2,3,4]');
    expect(engine.symbol('L').evaluate().toString()).toEqual('[1,2,3,4]');
    expect(engine.symbol('L').N().toString()).toEqual('[1,2,3,4]');
  });

  test('derived collection (comprehension)', () => {
    const engine = new ComputeEngine();
    engine.assign(
      'C',
      engine.parse('[k^2 \\operatorname{for} k=1..3]').evaluate()
    );

    expect(engine.symbol('C').json).toEqual('C');
    expect(engine.symbol('C').latex).toEqual('C');
    expect(engine.symbol('C').toString()).toEqual('C');
    expect(engine.symbol('C').evaluate().toString()).toEqual('[1,4,9]');
  });

  test('lazy collection EXPRESSIONS still materialize', () => {
    const engine = new ComputeEngine();
    expect(engine.box(['Range', 1, 5]).toString()).toEqual('[1,2,3,4,5]');
    expect(engine.parse('[k^2 \\operatorname{for} k=1..3]').toString()).toEqual(
      '[1,4,9]'
    );
    // A `Join` of list literals folds into one list literal at
    // canonicalization, so it is a lazy view no longer: its serialization is
    // the literal itself. A lazy source keeps the view.
    const folded = engine.box(['Join', ['List', 1, 2], ['List', 3]]).evaluate();
    expect(folded.isLazyCollection).toBe(false);
    expect(folded.toString()).toEqual('[1,2,3]');
    const joined = engine
      .box(['Join', ['Range', 1, 2], ['List', 3]])
      .evaluate();
    expect(joined.isLazyCollection).toBe(true);
    expect(joined.toString()).toEqual('[1,2,3]');
    expect(joined.latex).toEqual('\\bigl\\lbrack1, 2, 3\\bigr\\rbrack');
  });
});

describe('Tycho item 145 — a non-canonical tree keeps its shape (prettify)', () => {
  // `serializeJson()` recurses into `expr.structural.ops`, so the CHILDREN of
  // a non-canonical tree used to reach the pretty `Multiply` rewrite, which
  // rebuilt the product through `Product.asRationalExpression()` — sorting the
  // factors and erasing explicit `Delimiter`s. A verbatim tree must survive
  // serialization unchanged.
  const modProduct = ['Mod', ['Delimiter', ['Multiply', 'k', 'f']], 1];
  const term = ['Multiply', ['Divide', 1, 'n'], modProduct];

  test('the explicit `Delimiter` and the operand order are preserved', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Add', term, 'y'] as any, { canonical: false });
    expect(expr.toMathJson({ prettify: true })).toEqual([
      'Add',
      ['Divide', ['Mod', ['Delimiter', ['Multiply', 'k', 'f']], 1], 'n'],
      'y',
    ]);
  });

  test('the LaTeX round-trip keeps the `Mod` association', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Add', term, 'y'] as any, { canonical: false });
    const tex = expr.toLatex({ invisibleMultiply: '\\cdot' });
    expect(tex).toEqual('\\frac{1}{n}((k\\cdot f)\\bmod1)+y');
    // The `Mod` first operand is still the whole product.
    expect(ce.parse(tex, { canonical: false }).json).toEqual([
      'Add',
      [
        'InvisibleOperator',
        ['Divide', 1, 'n'],
        ['Delimiter', ['Mod', ['Delimiter', ['Multiply', 'k', 'f']], 1]],
      ],
      'y',
    ]);
  });

  test('a canonical tree is still prettified through `Product`', () => {
    const ce = new ComputeEngine();
    // `Multiply(x, Power(y, -1))` -> `Divide(x, y)`, and the canonical
    // operand order (not the source order) is used.
    const expr = ce.box(['Multiply', ['Power', 'y', -1], 'x'] as any);
    expect(expr.toMathJson({ prettify: true })).toEqual(['Divide', 'x', 'y']);
  });

  test('a raw non-canonical subtree under a canonical root keeps its shape', () => {
    const ce = new ComputeEngine();
    // `Hold` holds its operand raw (neither canonical nor structural) while
    // the `Hold` itself is canonical. Taking `.structural` of the canonical
    // `Hold` rebuilds the operand as a structural node, which erases the
    // distinction, so the serializer finds the raw operand through the
    // original tree and writes it as authored: the factor order and the
    // explicit `Delimiter` are kept, and no pretty rewrite applies to it
    // (`Multiply(Power(n, -1), …)` is not written as a `Divide`), so that the
    // MathJSON boxes back to the same held operand (CE-1119).
    const nonCanonicalMul = ce.box(
      ['Multiply', ['Power', 'n', -1], ['Delimiter', ['Multiply', 'k', 'f']]],
      { canonical: false }
    );
    const held = ce.function('Hold', [nonCanonicalMul]);
    expect(held.toMathJson({ prettify: true })).toEqual([
      'Hold',
      ['Multiply', ['Power', 'n', -1], ['Delimiter', ['Multiply', 'k', 'f']]],
    ]);
  });

  test('a bare rational literal factor is split into a fraction', () => {
    const ce = new ComputeEngine();
    // A literal rational factor (not a `Divide`/`Rational` function form)
    // contributes a denominator part, like the canonical `Multiply`
    // serializer does, and the factor order is preserved.
    const expr = ce._fn(
      'Add',
      [
        ce._fn(
          'Multiply',
          [ce.number([2, 3]), ce.symbol('x', { canonical: false })],
          { canonical: false }
        ),
        ce.symbol('y', { canonical: false }),
      ],
      { canonical: false }
    );
    expect(expr.toMathJson({ prettify: true })).toEqual([
      'Add',
      ['Divide', ['Multiply', 2, 'x'], 3],
      'y',
    ]);
    expect(expr.toLatex()).toEqual('\\frac{2x}{3}+y');
  });

  test('a non-canonical negated product keeps its factor order', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['Add', ['Multiply', -1, 'x', 'a'], 'y'] as any, {
      canonical: false,
    });
    expect(expr.toMathJson({ prettify: true })).toEqual([
      'Add',
      ['Negate', ['Multiply', 'x', 'a']],
      'y',
    ]);
  });
});

// The pretty-JSON serializer displays a `Multiply` with negative degrees as a
// fraction by way of `Product.asRationalExpression()`, which calls
// `canonicalDivide(numerator, 1)` for a product with no denominator. The
// `never` early-out of `canonicalDivide` returned that `Divide(product, 1)`
// unstripped, and the serializer rewrote the same product without end
// (`RangeError: Maximum call stack size exceeded`). The corpus row used to
// make `f` type `never`: its left side read `f(f(b))` as the product `b·f·f`
// while `f'(c)` declared `f` a function. An undeclared `f` before a
// parenthesized argument is now applied, so the row types `f` as a function
// and the `never` case is pinned on a declared `never` symbol below.
describe('a product with a `never`-typed factor serializes', () => {
  const CORPUS_ROW = "f(f(b)) - f(f(a)) = (f'(c))^2 (b - a)";

  test('the corpus row serializes and round-trips', () => {
    const ce = new ComputeEngine();
    const t = ce.parse(CORPUS_ROW);
    // The calls read `f` as a function: `ce.infer()` commits that reading.
    const f = ce.infer([t]).declared.find((d) => d.name === 'f');
    expect(f?.type.toString()).toBe('function');
    const latex = t.latex;
    expect(latex).toBe('f(f(b))-f(f(a))=(b-a)f^{\\prime}(c)^2');
    expect(ce.parse(latex).isSame(t)).toBe(true);
  });

  test('`canonicalDivide` strips a trivial divisor of a `never` operand', () => {
    const ce = new ComputeEngine();
    ce.declare('m', 'integer<2<..<3>');
    expect(ce.box(['Divide', 'm', 1]).json).toEqual('m');
    expect(ce.box(['Divide', 'm', -1]).json).toEqual(['Negate', 'm']);
    // Any other divisor stays an inert `Divide`, as before.
    expect(ce.box(['Divide', 'm', 2]).json).toEqual(['Divide', 'm', 2]);
    expect(ce.box(['Multiply', 'm', 'x']).latex).toBe('mx');
  });
});

// The numerator of `(1/x)^2` is the exact `1`, raised to the power 2. The
// split of a product into a numerator and a denominator (`Product`, in
// `arithmetic-mul-div.ts`) kept that `1^2` as a factor, and next to a float
// coefficient it was written out: `\frac{1\times0.5y}{x^2}`. An exact 1 is now
// dropped at any exponent. A long numerator over a single power of `x` is still
// written with a solidus (`getFractionStyle()`, `serializer-style.ts`).
describe('a float coefficient times a power of a reciprocal', () => {
  test.each([
    [
      ['Multiply', 0.5, 'y', ['Power', ['Divide', 1, 'x'], 2]],
      '\\frac{0.5y}{x^2}',
    ],
    [['Multiply', 0.5, ['Power', ['Divide', 1, 'x'], 2]], '\\frac{0.5}{x^2}'],
    [
      ['Multiply', 0.5, ['Abs', 'x'], ['Power', ['Divide', 1, 'x'], 2]],
      '\\frac{0.5\\left|x\\right|}{x^2}',
    ],
    [
      [
        'Multiply',
        0.5,
        ['Abs', 'x'],
        ['Power', 'x', 'n'],
        ['Power', ['Divide', 1, 'x'], 2],
      ],
      '(0.5\\left|x\\right|x^{n})/x^2',
    ],
    [['Multiply', 2, 'y', ['Power', ['Divide', 1, 'x'], 2]], '\\frac{2y}{x^2}'],
  ])('%j', (json, latex) => {
    expect(ce.box(json as any).latex).toBe(latex);
  });
});

// The engine-wide `ce.latexOptions.digits` chooses the number of digits of
// `.latex` and `toLatex()`; a per-call `digits` takes precedence. (Before the
// `fractionalDigits` option was removed, only that option was read from the
// engine-wide settings, so `digits` set there had no effect.)
describe('engine-wide digits', () => {
  test('ce.latexOptions.digits applies to .latex and toLatex()', () => {
    const engine = new ComputeEngine();
    const x = engine.number(1.23456);
    expect(x.latex).toBe('1.234\\,56');
    engine.latexOptions = {
      ...engine.latexOptions,
      digits: { fractional: 2 },
    };
    expect(x.latex).toBe('1.23');
    expect(x.toLatex()).toBe('1.23');
    expect(x.toLatex({ digits: 'max' })).toBe('1.234\\,56');
  });
});
