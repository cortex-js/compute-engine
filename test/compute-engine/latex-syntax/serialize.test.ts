import { engine as ce, latex } from '../../utils';
import type { MathJsonExpression } from '../../../src/math-json/types';

describe('LATEX SERIALIZING', () => {
  test('Numbers', () => {
    expect(latex(1)).toMatch('1');
    expect(latex(+1)).toMatch('1');
    expect(latex(-123)).toMatch('-123');
    expect(latex(-1234567.89)).toMatch('-1\\,234\\,567.89');
    expect(latex(-1234567.89e-123)).toMatchInlineSnapshot(
      `-1.234\\,567\\,89\\cdot10^{-117}`
    );
    expect(ce.expr({ num: '-1234567.890e-123' })).toMatchInlineSnapshot(
      `-1.23456789e-117`
    );

    // Should remove fractional part. Avoid exponent in range [-7, 20]
    expect(latex('-1234567.89e10')).toMatchInlineSnapshot(
      `-12\\,345\\,678\\,900\\,000\\,000.0`
    );
    // Keep exponent...
    expect(latex('-1234567.89e23')).toMatchInlineSnapshot(
      `-1.234\\,567\\,89\\cdot10^{29}`
    );

    // The mantissa `1` is written: `10^{199}` would read back as a power,
    // not as a number literal
    expect(latex({ num: '1e199' })).toMatchInlineSnapshot(`1\\cdot10^{199}`);
    // A float keeps a fraction part: `-1.0\\cdot10^{-199}`, not
    // `-10^{-199}`, which is read back as an exact rational
    expect(latex({ num: '-1e-199' })).toMatchInlineSnapshot(
      `-1.0\\cdot10^{-199}`
    );
    expect(
      latex({ num: '-123456789012345678901234567890.890e-123' })
    ).toMatchInlineSnapshot(
      `-1.234\\,567\\,890\\,123\\,456\\,789\\,012\\,345\\,678\\,908\\,9\\cdot10^{-94}`
    );
    expect(latex({ num: '+Infinity' })).toMatchInlineSnapshot(`\\infty`);
    expect(latex({ num: '-Infinity' })).toMatchInlineSnapshot(`-\\infty`);
    expect(latex({ num: 'NaN' })).toMatchInlineSnapshot(`\\operatorname{NaN}`);
    expect(latex({ num: 'Infinity' })).toMatchInlineSnapshot(`\\infty`);

    // A float with a repeating pattern is written with its digits: a
    // repetend mark would parse as an exact rational
    expect(
      latex({ num: '3.123456785678567856785678567856785678' })
    ).toMatchInlineSnapshot(
      `3.123\\,456\\,785\\,678\\,567\\,856\\,785\\,678\\,567\\,856\\,785\\,678`
    );

    expect(
      latex({ num: '0.1234567872368237462387623876' })
    ).toMatchInlineSnapshot(
      `0.123\\,456\\,787\\,236\\,823\\,746\\,238\\,762\\,387\\,6`
    );

    expect(ce.parse('  - 1 2')).toMatchInlineSnapshot(`-12`);
    expect(ce.parse('-123\\,456.789\\,012')).toMatchInlineSnapshot(
      `-123456.789012`
    );
    expect(ce.parse('-1\\,23456.7890\\,12')).toMatchInlineSnapshot(
      `-123456.789012`
    );
  });

  test('Complex Numbers', () => {
    expect(latex(['Complex', 1, 2])).toMatchInlineSnapshot(`1+2\\imaginaryI`);
    expect(latex(['Complex', 1, 0])).toMatchInlineSnapshot(`1`);
    expect(latex(['Complex', 0, 1])).toMatchInlineSnapshot(`\\imaginaryI`);
    expect(latex(['Complex', 2.345, 7.689])).toMatchInlineSnapshot(
      `2.345+7.689\\imaginaryI`
    );
  });

  // An exact imaginary part is symbolic MathJSON (`['Negate', ['Sqrt', 2]]`),
  // whose sign is read from its shape: a negative part is written as a
  // subtraction, never as `+-`.
  test('Complex numbers with a negative exact imaginary part', () => {
    expect(latex(['Complex', ['Sqrt', 2], ['Negate', ['Sqrt', 2]]])).toBe(
      '\\sqrt{2}-\\sqrt{2}\\imaginaryI'
    );
    expect(
      latex(['Complex', ['Negate', ['Sqrt', 2]], ['Negate', ['Sqrt', 2]]])
    ).toBe('-\\sqrt{2}-\\sqrt{2}\\imaginaryI');
    expect(
      latex([
        'Complex',
        ['Multiply', 3, ['Sqrt', 2]],
        ['Multiply', -2, ['Sqrt', 2]],
      ])
    ).toBe('3\\sqrt{2}-2\\sqrt{2}\\imaginaryI');
    expect(latex(['Complex', ['Rational', 1, 2], ['Rational', -1, 3]])).toBe(
      '\\frac{1}{2}-\\frac{1}{3}\\imaginaryI'
    );
    expect(latex(['Complex', 0, ['Negate', ['Sqrt', 2]]])).toBe(
      '-\\sqrt{2}\\imaginaryI'
    );
  });

  // A pure imaginary number serializes as a product, which binds more
  // tightly than `+` and `-`: no parentheses in a sum or a difference.
  test('Pure imaginary term of a sum', () => {
    expect(ce.parse('\\frac12-\\frac{\\sqrt3}{2}i').latex).toBe(
      '\\frac{1}{2}-\\frac{\\sqrt{3}}{2}\\imaginaryI'
    );
    expect(ce.parse('\\frac12+\\frac{\\sqrt3}{2}i').latex).toBe(
      '\\frac{1}{2}+\\frac{\\sqrt{3}}{2}\\imaginaryI'
    );
    expect(ce.parse('x+2i').latex).toBe('x+2\\imaginaryI');
    expect(ce.parse('x-2i').latex).toBe('x-2\\imaginaryI');
    expect(ce.parse('2i-x').latex).toBe('2\\imaginaryI-x');
    expect(
      ce.box(['Subtract', 'x', ['Complex', 0, 2]], { form: 'raw' }).latex
    ).toBe('x-2\\imaginaryI');
    expect(
      ce.box(['Subtract', ['Complex', 0, 2], 'x'], { form: 'raw' }).latex
    ).toBe('2\\imaginaryI-x');
    // A complex number with a real part keeps its parentheses
    expect(
      ce.box(['Subtract', 'x', ['Complex', 1, 2]], { form: 'raw' }).latex
    ).toBe('x-(1+2\\imaginaryI)');
  });

  // In a product, a pure imaginary factor is wrapped only when the text it
  // writes needs it: the bare unit is a single token, `2\imaginaryI` is a
  // product, and a leading sign is wrapped as a negative number is. Each
  // output reads back as the same value.
  test('Pure imaginary factors in a product', () => {
    const cases: [MathJsonExpression, string][] = [
      [['Multiply', 'ImaginaryUnit', 'x'], '\\imaginaryI x'],
      [
        ['Exp', ['Multiply', 'ImaginaryUnit', 'Pi']],
        '\\exponentialE^{\\imaginaryI\\pi}',
      ],
      [['Multiply', ['Complex', 0, 2], 'x'], '2\\imaginaryI x'],
      [
        ['Multiply', ['Complex', 0, ['Sqrt', 2]], 'x'],
        '\\sqrt{2}\\imaginaryI x',
      ],
      [['Multiply', 'ImaginaryUnit', ['Add', 'x', 1]], '\\imaginaryI(x+1)'],
      [['Sin', ['Multiply', 'ImaginaryUnit', 'x']], '\\sin(\\imaginaryI x)'],
      // A leading sign keeps its parentheses
      [['Multiply', ['Complex', 0, -2], 'x'], '(-2\\imaginaryI)x'],
      // A complex number with a real part keeps its parentheses
      [['Multiply', ['Complex', 1, 2], 'x'], '(1+2\\imaginaryI)x'],
    ];
    for (const [json, expected] of cases) {
      const expr = ce.box(json);
      expect(expr.latex).toBe(expected);
      expect(ce.parse(expected).isSame(expr)).toBe(true);
    }
    // The same rule applies in a tighter context
    expect(ce.box(['Factorial', ['Complex', 0, 1]]).latex).toBe(
      '\\imaginaryI!'
    );
    expect(ce.box(['Factorial', ['Complex', 0, 2]]).latex).toBe(
      '(2\\imaginaryI)!'
    );
  });

  // The wrapping decision must use the zero test of the `Complex` serializer,
  // which reads a number string from its digits: `1e-800` rounds to the
  // double 0, but it is not zero and it is written. The real part decides
  // when the imaginary part is 0, and a float unit `1.0\imaginaryI` is a
  // product, not the bare unit.
  test('Complex factors: zero tests and power bases', () => {
    const raw = (json: MathJsonExpression) =>
      ce.box(json, { form: 'raw' }).latex;
    expect(raw(['Multiply', ['Complex', 2, { num: '1e-800' }], 'x'])).toBe(
      '(2+1.0\\cdot10^{-800}\\imaginaryI)x'
    );
    expect(raw(['Multiply', ['Complex', { num: '2.5e-800' }, 2], 'x'])).toBe(
      '(2.5\\cdot10^{-800}+2\\imaginaryI)x'
    );
    expect(raw(['Power', ['Complex', 0, 1], 'x'])).toBe('\\imaginaryI^{x}');
    expect(raw(['Power', ['Complex', 0, 2], 'x'])).toBe('(2\\imaginaryI)^{x}');
    expect(raw(['Power', ['Complex', 0, { num: '1.0' }], 'x'])).toBe(
      '(1.0\\imaginaryI)^{x}'
    );
    expect(raw(['Power', ['Complex', ['Rational', 1, 2], 0], 'x'])).toBe(
      '(\\frac{1}{2})^{x}'
    );
    expect(raw(['Power', ['Complex', -3, 0], 'x'])).toBe('(-3)^{x}');
    expect(raw(['Power', ['Complex', 1.5, 0], 'x'])).toBe('1.5^{x}');
  });

  // A `Complex` with an imaginary part of 0 is written as its real part. A
  // name or a decimal written that way is followed by an explicit
  // multiplication, as it is without the `Complex`: `f(x+1)` reads as a
  // function call, and `1.5(2+1)` as a repeating decimal.
  test('a real Complex factor before a parenthesis', () => {
    const raw = (json: MathJsonExpression) =>
      ce.box(json, { form: 'raw' }).latex;
    expect(raw(['Multiply', ['Complex', 'f', 0], ['Add', 'x', 1]])).toBe(
      'f\\times(x+1)'
    );
    expect(raw(['Multiply', ['Complex', 1.5, 0], ['Add', 2, 1]])).toBe(
      '1.5\\times(2+1)'
    );
    expect(raw(['Multiply', ['Complex', 2, 0], ['Add', 'x', 1]])).toBe(
      '2(x+1)'
    );
  });

  test.each([
    '\\sqrt2(1-i)',
    '-\\sqrt2(1+i)',
    '\\frac12-\\frac{\\sqrt3}{2}i',
    '\\sqrt2(3-2i)',
    '\\sqrt2(\\frac13-\\frac23i)',
    'x-\\sqrt2 i',
    '2i-x',
  ])('LaTeX round trip of a complex number: %s', (s) => {
    const x = ce.parse(s);
    expect(ce.parse(x.latex).isSame(x)).toBe(true);
  });

  // Leave space between pi and x
  test('Spacing', () => {
    expect(latex(['Multiply', 'Pi', 'x'])).toMatchInlineSnapshot(`\\pi x`);
  });

  test('Symbols', () => {
    expect(latex('x')).toMatchInlineSnapshot(`x`);
    expect(latex('symbol')).toMatchInlineSnapshot(`\\mathrm{symbol}`);
    expect(latex({ sym: 'x' })).toMatchInlineSnapshot(`x`);
    expect(latex({ sym: 'symbol' })).toMatchInlineSnapshot(`\\mathrm{symbol}`);
  });

  test('Functions', () => {
    expect(latex(['f', 'x', 1, 0])).toMatchInlineSnapshot(`f(x, 1, 0)`);
    expect(latex(['foo', 'x', 1, 0])).toMatchInlineSnapshot(
      `\\operatorname{foo}(x, 1, 0)`
    );
    expect(latex(['Divide', 'n', 4])).toMatchInlineSnapshot(`\\frac{n}{4}`);

    expect(ce.parse('\\foo[0]{1}{2}')).toMatchInlineSnapshot(`
      [
        "Sequence",
        ["Error", "unexpected-command", ["LatexString", "\\foo"]],
        ["Error", "unexpected-operator", ["LatexString", "["]]
      ]
    `);
  });

  test('Basic operations', () => {
    expect(latex(['Add', 'a', 'b'])).toMatchInlineSnapshot(`a+b`);
    // Invisible operator
    expect(latex(['Multiply', 'a', 'b'])).toMatchInlineSnapshot(`ab`);
    expect(
      latex(['Multiply', ['Add', 'x', 1], ['Subtract', 'x', 1]])
    ).toMatchInlineSnapshot(`(x-1)(x+1)`);
    expect(
      latex(['Add', ['Multiply', 'x', -1], ['Multiply', 'x', 2]])
    ).toMatchInlineSnapshot(`2x-x`);
    expect(latex(['Subtract', ['Negate', 'x'], -1])).toMatchInlineSnapshot(
      `1-x`
    );
  });
  test('Multiply by a digit-leading power (issue #302)', () => {
    // After a non-canonical substitution, `Multiply(3, Power(2, 2))` keeps
    // its structure (prettify renders the power as `Square(2)` -> `2^2`).
    // The factors must be separated by an explicit multiplication sign,
    // otherwise `3` and `2^2` merge into the single number `32^2`.
    const expr = ce
      .expr(
        ['Add', ['Multiply', 3, ['Power', 'x', 2]], ['Multiply', 5, 'x'], 3],
        { canonical: false }
      )
      .subs({ x: 2 }, { canonical: false });
    expect(expr.toLatex()).toMatchInlineSnapshot(`3\\times2^2+5\\times2+3`);

    const term = (sym: string, val: number) =>
      ce
        .expr(['Multiply', 3, ['Power', sym, 2]], { canonical: false })
        .subs({ [sym]: val }, { canonical: false })
        .toLatex();
    // A numeric base that prettifies to a square still needs an explicit sign
    expect(term('x', 2)).toMatchInlineSnapshot(`3\\times2^2`);
    expect(term('x', 10)).toMatchInlineSnapshot(`3\\times10^2`);

    // ...but a factor that does NOT serialize starting with a digit stays
    // juxtaposed: `3·√2` must remain `3\sqrt{2}` (renders as `3√2`), not
    // `3\times\sqrt{2}`. The rule keys on a digit-leading term, not on the
    // operator, so radicals are unaffected.
    const radical = ce
      .expr(['Multiply', 3, ['Sqrt', 'x']], { canonical: false })
      .subs({ x: 2 }, { canonical: false });
    expect(radical.toLatex()).toMatchInlineSnapshot(`3\\sqrt{2}`);
  });
  test('Power', () => {
    expect(latex(['Power', 'x', -2])).toMatchInlineSnapshot(`\\frac{1}{x^2}`);
    expect(latex(['Power', -2, 2])).toMatchInlineSnapshot(`4`);
    expect(latex(['Power', ['Negate', 2], 2])).toMatchInlineSnapshot(`4`);
    expect(latex(['Negate', ['Power', 2, 2]])).toMatchInlineSnapshot(`-4`);
    expect(latex(['Power', 'x', ['Divide', 1, 2]])).toMatchInlineSnapshot(
      `\\sqrt{x}`
    );
    expect(
      latex(['Power', ['Add', 'x', 1], ['Divide', 1, 2]])
    ).toMatchInlineSnapshot(`\\sqrt{x+1}`);
    expect(
      latex(['Power', ['Multiply', 2, 'x'], ['Divide', 1, 2]])
    ).toMatchInlineSnapshot(`\\sqrt{2x}`);
    expect(
      latex(['Power', ['Multiply', 2, 'x'], ['Subtract', 1, 'n']])
    ).toMatchInlineSnapshot(`(2x)^{1-n}`);
  });
  test('Missing', () => {
    expect(
      latex(['Equal', ['Multiply', 2, 2], ['Error', "'missing'"]])
    ).toMatchInlineSnapshot(`4=\\error{\\blacksquare}`);
  });

  test('Integral', () => {
    expect(
      latex(['Integrate', 'x', ['Tuple', 'x', 1, 8]])
    ).toMatchInlineSnapshot(`\\int_{1}^{8}\\!x\\, \\differentialD x`);
    expect(latex(['Integrate', ['Sin', 'x'], 'x'])).toMatchInlineSnapshot(
      `\\int\\!\\sin(x)\\, \\differentialD x`
    );
  });

  test('Big operators', () => {
    expect(ce.parse('\\sum_{k=0}^{100}k').toLatex()).toMatchInlineSnapshot(
      `\\sum_{k=0}^{100}k`
    );
    expect(ce.parse('\\prod_{i=1}^{n}i').toLatex()).toMatchInlineSnapshot(
      `\\prod_{i=1}^{n}i`
    );
  });
});

describe('CUSTOM LATEX SERIALIZING', () => {
  test('Prettify', () => {
    const expr = ce.parse('\\frac{a}{b}\\frac{c}{d}');
    expect(expr.toLatex({ prettify: true })).toMatchInlineSnapshot(
      `\\frac{a}{b}\\frac{c}{d}`
    );
    expect(expr.toLatex({ prettify: false })).toMatchInlineSnapshot(
      `\\frac{a}{b}\\frac{c}{d}`
    );

    //@todo: remaining cases
  });

  test('Invisible Multiply', () => {
    const expr = ce.parse('2x');
    expect(
      expr.toLatex({ invisibleMultiply: `#1 \\otimes #2` })
    ).toMatchInlineSnapshot(`2\\otimes x`);
    expect(
      expr.toLatex({ invisibleMultiply: `\\otimes` })
    ).toMatchInlineSnapshot(`2\\otimes x`);
  });

  test('Invisible Plus', () => {
    const expr = ce.parse('2\\frac{1}{2}');
    expect(
      expr.toLatex({ invisiblePlus: `#1 \\oplus #2` })
    ).toMatchInlineSnapshot(`2\\oplus\\frac{1}{2}`);
    expect(expr.toLatex({ invisiblePlus: `\\oplus` })).toMatchInlineSnapshot(
      `2\\oplus\\frac{1}{2}`
    );
  });

  test('Custom Multiply', () => {
    const expr = ce.expr(3.123e-200);
    expect(expr.toLatex({ exponentProduct: `\\otimes` })).toMatchInlineSnapshot(
      `3.123\\otimes10^{-200}`
    );

    // Multiply of two numbers
    expect(
      ce.expr(['Multiply', 5, 7]).toLatex({ multiply: `\\otimes` })
    ).toMatchInlineSnapshot(`35`);

    // Multiply of a number and a rational
    expect(
      ce
        .expr(['Multiply', 5, ['Rational', 3, 4]])
        .toLatex({ multiply: `\\otimes` })
    ).toMatchInlineSnapshot(`\\frac{15}{4}`);
  });

  test('Numbers', () => {
    expect(
      ce.expr(1.2345678912345).toLatex({ digits: { fractional: 6 } })
    ).toMatchInlineSnapshot(`1.234\\,568`);
  });
});

describe('LATEX', () => {
  test('Valid LatexString', () => {
    expect(
      ce.expr(['LatexString', "'\\sqrt{x}'"]).evaluate().json
    ).toMatchInlineSnapshot(`'\\sqrt{x}'`);
  });

  test('INVALID LatexString', () => {
    expect(ce.expr(['LatexString']).evaluate().json).toMatchInlineSnapshot(`
      [
        Error,
        'missing',
        [
          ErrorTrace,
          [
            ErrorFrame,
            'LatexString',
            1,
          ],
        ],
      ]
    `);
    expect(ce.expr(['LatexString', 22]).evaluate().json).toMatchInlineSnapshot(`
      [
        Error,
        [
          ErrorCode,
          'incompatible-type',
          'string',
          '22',
        ],
        22,
        [
          ErrorTrace,
          [
            ErrorFrame,
            'LatexString',
            1,
          ],
        ],
      ]
    `);
    expect(ce.expr(['LatexString', "'\\sqrt{x}'", "'+1'"]).evaluate().json)
      .toMatchInlineSnapshot(`
      [
        Error,
        'unexpected-argument',
        '"+1"',
        [
          ErrorTrace,
          [
            ErrorFrame,
            'LatexString',
            2,
          ],
        ],
      ]
    `);
  });

  test('Valid ParseLatex', () => {
    expect(ce.expr(['Parse']).evaluate().json).toMatchInlineSnapshot(`
      [
        Error,
        'missing',
        [
          ErrorTrace,
          [
            ErrorFrame,
            'Parse',
            1,
          ],
        ],
      ]
    `);
    expect(ce.expr(['Parse', "'\\frac{2}{\\cos x}'"]).evaluate().json)
      .toMatchInlineSnapshot(`
      [
        Divide,
        2,
        [
          Cos,
          x,
        ],
      ]
    `);
  });

  test('Invalid ParseLatex', () => {
    expect(ce.expr(['Parse', ['Add', 2, 'Pi']]).evaluate().json)
      .toMatchInlineSnapshot(`
      [
        Error,
        [
          ErrorCode,
          'incompatible-type',
          'string',
          'real<5.141..5.142>',
        ],
        [
          Add,
          2,
          Pi,
        ],
        [
          ErrorTrace,
          [
            ErrorFrame,
            'Parse',
            1,
          ],
        ],
      ]
    `);
  });
});

// Issue #130: Prefix/postfix operators should wrap lower-precedence operands
describe('PREFIX/POSTFIX OPERATOR SERIALIZATION', () => {
  test('Issue #130: Negate with Add operand', () => {
    // -(2√3 - 1) should serialize with parentheses, not as -2√3 - 1
    const expr = ce.parse('-(2\\sqrt3-1)');
    expect(expr.latex).toMatchInlineSnapshot(`-(2\\sqrt{3}-1)`);

    // Verify round-trip: parsing the output should give equivalent expression
    const reparsed = ce.parse(expr.latex);
    expect(expr.N().re).toBeCloseTo(reparsed.N().re as number);
  });

  test('Issue #130: Simple expression ordering', () => {
    // 2√3 + 1 - order may change but should be mathematically equivalent
    const expr = ce.parse('2\\sqrt3+1');
    expect(expr.latex).toMatchInlineSnapshot(`1+2\\sqrt{3}`);
  });

  test('Negate with Add operand - symbolic', () => {
    expect(latex(['Negate', ['Add', 'a', 'b']])).toMatchInlineSnapshot(
      `-(a+b)`
    );
    expect(latex(['Negate', ['Add', 'x', 1]])).toMatchInlineSnapshot(`-(x+1)`);
    expect(latex(['Negate', ['Subtract', 'a', 'b']])).toMatchInlineSnapshot(
      `-(a-b)`
    );
  });

  test('Factorial with Add operand', () => {
    expect(latex(['Factorial', ['Add', 'n', 1]])).toMatchInlineSnapshot(
      `(n+1)!`
    );
    expect(latex(['Factorial', ['Add', 'a', 'b']])).toMatchInlineSnapshot(
      `(a+b)!`
    );
  });

  test('Nested negations are canonicalized', () => {
    // Note: nested negations are simplified in canonical form
    // Negate(Negate(x)) -> x
    expect(latex(['Negate', ['Negate', 'x']])).toMatchInlineSnapshot(`x`);
    // Negate(Negate(Negate(x))) -> Negate(x) -> -x
    expect(
      latex(['Negate', ['Negate', ['Negate', 'x']]])
    ).toMatchInlineSnapshot(`-x`);
  });

  test('Mixed prefix and postfix', () => {
    // -(n!) - negate a factorial
    expect(latex(['Negate', ['Factorial', 'n']])).toMatchInlineSnapshot(`-n!`);
    // (-n)! - factorial of a negation
    expect(latex(['Factorial', ['Negate', 'n']])).toMatchInlineSnapshot(
      `(-n)!`
    );
  });

  test('Prefix operators with Multiply operand', () => {
    // Negate(Multiply(a,b)) -> -(ab) - parentheses added, but round-trips correctly
    // since -ab also parses to Negate(Multiply(a,b))
    expect(latex(['Negate', ['Multiply', 'a', 'b']])).toMatchInlineSnapshot(
      `-(ab)`
    );
    expect(latex(['Factorial', ['Multiply', 'a', 'b']])).toMatchInlineSnapshot(
      `(ab)!`
    );
  });

  test('Round-trip verification', () => {
    // These expressions should round-trip correctly
    const testCases = [
      ['Negate', ['Add', 'x', 1]],
      ['Negate', ['Add', -1, ['Multiply', 2, ['Sqrt', 3]]]],
      ['Factorial', ['Add', 'n', 1]],
    ];

    for (const expr of testCases) {
      const boxed = ce.expr(expr as any);
      const serialized = boxed.latex;
      const reparsed = ce.parse(serialized);
      expect(boxed.isEqual(reparsed)).toBe(true);
    }
  });
});

// A `Delimiter` (parentheses kept from the source) that is the whole
// numerator, denominator or exponent: `\frac{}{}` and the superscript braces
// already group it, so its parentheses are not written again.
describe('DELIMITER IN A FRACTION OR AN EXPONENT', () => {
  const cases: [unknown, string][] = [
    [
      [
        'Equal',
        'y',
        ['Divide', 1, ['Delimiter', ['Add', 1, ['Power', 'x', 2]]]],
      ],
      'y=\\frac{1}{1+x^2}',
    ],
    [
      [
        'Divide',
        ['Delimiter', ['Add', 'a', 'b']],
        ['Delimiter', ['Add', 1, 'x']],
      ],
      '\\frac{a+b}{1+x}',
    ],
    [['Power', 'x', ['Delimiter', ['Divide', 1, 2]]], 'x^{\\frac{1}{2}}'],
    [['Power', 'x', ['Delimiter', ['Add', 1, 'n']]], 'x^{1+n}'],
    [['Divide', 1, ['Delimiter', ['Add', 1, 'x'], "'(,)'"]], '\\frac{1}{1+x}'],
  ];

  for (const form of ['raw', 'structural'] as const) {
    test(`${form} form writes no redundant parentheses and round-trips`, () => {
      for (const [json, expected] of cases) {
        const expr = ce.box(json as any, { form });
        expect(expr.latex).toBe(expected);
        expect(ce.parse(expr.latex).isSame(ce.box(json as any))).toBe(true);
      }
    });
  }

  test('a Delimiter elsewhere keeps its parentheses', () => {
    const latexOf = (json: unknown) =>
      ce.box(json as any, { form: 'raw' }).latex;
    expect(latexOf(['Power', ['Delimiter', ['Add', 1, 'x']], 2])).toBe(
      '(1+x)^2'
    );
    expect(latexOf(['Multiply', 2, ['Delimiter', ['Add', 1, 'x']]])).toBe(
      '2(1+x)'
    );
    // A delimited sequence is a tuple-like group: its parentheses stay
    expect(latexOf(['Divide', 1, ['Delimiter', ['Sequence', 'a', 'b']]])).toBe(
      '\\frac{1}{(a,b)}'
    );
  });
});

// A `Delimiter` group in square brackets is written with parentheses. The
// parser reads `\lbrack x\rbrack` as `["List", "x"]`, so a group written with
// its brackets reads back as a list. With parentheses, the value of the group
// round-trips and the bracket spelling is lost.
describe('DELIMITER WITH SQUARE BRACKETS', () => {
  const one: MathJsonExpression = ['Delimiter', 'x', "'[,]'"];
  const seq: MathJsonExpression = [
    'Delimiter',
    ['Sequence', 'a', 'b'],
    "'[,]'",
  ];

  test('a group of one operand round-trips its value', () => {
    expect(ce.box(one).latex).toBe('(x)');
    expect(ce.parse(ce.box(one).latex).isSame(ce.symbol('x'))).toBe(true);
    expect(ce.box(['Delimiter', 'x', "'[]'"]).latex).toBe('(x)');

    const product: MathJsonExpression = [
      'Multiply',
      ['Delimiter', ['Add', 'a', 'b'], "'[,]'"],
      'c',
    ];
    const latex = ce.box(product, { form: 'raw' }).latex;
    expect(latex).toBe('(a+b)c');
    expect(
      ce.parse(latex).isSame(ce.box(['Multiply', ['Add', 'a', 'b'], 'c']))
    ).toBe(true);
  });

  test('the value of a group of one operand is the operand', () => {
    // The string of delimiters is not a value: the group does not evaluate
    // to a tuple that holds it.
    expect(ce.box(one).evaluate().json).toEqual('x');
  });

  test('a group of a sequence round-trips its value', () => {
    // The canonical form of the group is the tuple `(a, b)`.
    expect(ce.box(seq).json).toEqual(['Tuple', 'a', 'b']);
    for (const form of ['canonical', 'raw'] as const) {
      const latex = ce.box(seq, { form }).latex;
      expect(latex).toBe('(a,b)');
      expect(ce.parse(latex).isSame(ce.box(seq))).toBe(true);
    }
  });

  test('a collection operand round-trips its value', () => {
    // A list keeps the brackets: its elements read back as the same list
    const list: MathJsonExpression = ['Delimiter', ['List', 'x', 'y'], "'[,]'"];
    expect(ce.box(list).latex).toBe('\\lbrack x,y\\rbrack');
    expect(ce.parse(ce.box(list).latex).json).toEqual(['List', 'x', 'y']);
    // A different collection is written whole inside the parentheses
    const set: MathJsonExpression = ['Delimiter', ['Set', 'x', 'y'], "'[,]'"];
    expect(ce.box(set).latex).toBe('(\\lbrace x, y\\rbrace)');
    expect(ce.parse(ce.box(set).latex).json).toEqual(['Set', 'x', 'y']);
  });

  test('other fences are not changed', () => {
    const latexOf = (json: MathJsonExpression) =>
      ce.box(json, { form: 'raw' }).latex;
    expect(latexOf(['Delimiter', 'x', "'{,}'"])).toBe('\\lbrace x\\rbrace');
    expect(latexOf(['Delimiter', 'x', "'|,|'"])).toBe('\\lvert x\\rvert');
    expect(latexOf(['Delimiter', 'x', "'<,>'"])).toBe('\\langle x\\rangle');
    expect(latexOf(['Delimiter', ['Sequence', 'a', 'b'], "'[,)'"])).toBe(
      '\\lbrack a,b)'
    );
  });

  // CE-1399: the Unicode angle brackets were written as the characters
  // themselves, which the parser rejects as an `unexpected-token` error.
  test('Unicode fences are written as LaTeX commands', () => {
    const latexOf = (json: MathJsonExpression) =>
      ce.box(json, { form: 'raw' }).latex;
    const abc: MathJsonExpression = ['Sequence', 1, 2, 3];
    expect(latexOf(['Delimiter', abc, "'⟨,⟩'"])).toBe('\\langle1,2,3\\rangle');
    expect(latexOf(['Delimiter', abc, "'⟨⟩'"])).toBe('\\langle1,2,3\\rangle');
    expect(ce.parse('\\langle1,2,3\\rangle').json).toEqual([
      'AngleBracket',
      1,
      2,
      3,
    ]);
    expect(latexOf(['Delimiter', 'x', "'‖,‖'"])).toBe('\\Vert x\\Vert');
    expect(latexOf(['Delimiter', 'x', "'⌈,⌉'"])).toBe('\\lceil x\\rceil');
    expect(latexOf(['Delimiter', 'x', "'⌊,⌋'"])).toBe('\\lfloor x\\rfloor');
  });
});

// A number raised to a negative integer is written as a power: the quotient
// form computed the denominator (`\frac{1}{1\cdot10^{30}}`), which parses
// back as a rational, not as the power.
describe('A NUMBER TO A NEGATIVE POWER', () => {
  test.each<[MathJsonExpression, string]>([
    [['Power', 10, -30], '10^{-30}'],
    [['Power', 10, -3], '10^{-3}'],
    [['Power', 2, -3], '2^{-3}'],
    [['Power', 2, -80], '2^{-80}'],
    [['Power', 1.5, -2], '1.5^{-2}'],
  ])('%j', (json, expected) => {
    const expr = ce.box(json);
    expect(expr.latex).toBe(expected);
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
  });

  test('a symbol to a negative power is still a fraction', () => {
    expect(ce.box(['Power', 'x', -2]).latex).toBe('\\frac{1}{x^2}');
    expect(ce.box(['Power', 2, -1]).latex).toBe('\\frac{1}{2}');
  });

  // In a product, the power is not moved to the denominator of a fraction:
  // `\frac{3}{10^{30}}` parses back as the rational `3/10^30`, not as the
  // product. A power of ten after a digit is in parentheses:
  // `3\times10^{-30}` is the decimal number `3e-30`, which is not exact.
  test.each<[MathJsonExpression, string]>([
    [['Multiply', 3, ['Power', 10, -30]], '3\\times(10^{-30})'],
    [['Multiply', -3, ['Power', 10, -30]], '-3\\times(10^{-30})'],
    [['Negate', ['Multiply', 3, ['Power', 10, -30]]], '-3\\times(10^{-30})'],
    [['Multiply', 3, ['Power', 10, -2]], '3\\times(10^{-2})'],
    [['Multiply', 1.5, ['Power', 10, -30]], '1.5\\times(10^{-30})'],
    [['Multiply', 3, ['Power', 2, -3]], '3\\times2^{-3}'],
    [
      ['Multiply', ['Rational', 3, 7], ['Power', 10, -30]],
      '\\frac{3}{7}\\times10^{-30}',
    ],
    [
      ['Multiply', ['Rational', -3, 7], ['Power', 10, -30]],
      '-\\frac{3}{7}\\times10^{-30}',
    ],
    [['Multiply', 'x', ['Power', 10, -30]], 'x\\times10^{-30}'],
    [['Multiply', 3, 'x', ['Power', 10, -30]], '3x\\times10^{-30}'],
    [
      ['Multiply', ['Rational', 3, 7], 'x', ['Power', 10, -30]],
      '\\frac{3x}{7}\\times10^{-30}',
    ],
    [['Add', 1, ['Multiply', 3, ['Power', 10, -30]]], '1+3\\times(10^{-30})'],
  ])('product %j', (json, expected) => {
    const expr = ce.box(json);
    expect(expr.latex).toBe(expected);
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
  });

  // A quotient of exact numbers is a rational: it is written as a fraction,
  // which parses back as the same rational
  test('a quotient by a power of ten is a rational', () => {
    const expr = ce.box(['Divide', 3, ['Power', 10, 30]]);
    expect(expr.json).toEqual(['Rational', 3, { num: '1e+30' }]);
    expect(expr.latex).toBe('\\frac{3}{1\\cdot10^{30}}');
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
  });

  test('the power is a factor after a fraction with a symbol', () => {
    expect(
      ce.box(['Multiply', ['Power', 'y', -1], ['Power', 10, -30]]).latex
    ).toBe('\\frac{1}{y}\\times10^{-30}');
  });
});

describe('A PRODUCT WITH A DIVIDE FACTOR', () => {
  // When the only denominators of a product are those of its `Divide`
  // factors, the product is written factor by factor. One fraction for the
  // whole product, `\frac{90x}{\sin(k)}`, reads back as
  // `Divide(Multiply(90, x), Sin(k))`, which is another tree (corpus row
  // neyret/xhlkk7k9aq #1752170633, ROADMAP CE-787).
  test.each([
    '\\sin(90\\frac{x}{\\sin(k)})',
    '90\\frac{x}{\\sin(k)}',
    '\\frac{a}{b}\\frac{c}{d}',
    'ab\\frac{x}{y}',
    '-2\\frac{x}{y}',
  ])('%s reads back as the same tree', (input) => {
    const expr = ce.parse(input);
    expect(ce.parse(expr.latex).json).toEqual(expr.json);
  });

  test('the factors are written side by side', () => {
    expect(
      ce.parse('\\sin(90\\frac{x}{\\sin(k)})').latex
    ).toMatchInlineSnapshot(`\\sin(90\\times\\frac{x}{\\sin(k)})`);
    expect(ce.parse('\\frac{a}{b}\\frac{c}{d}').latex).toMatchInlineSnapshot(
      `\\frac{a}{b}\\frac{c}{d}`
    );
  });

  // A quotient written with a solidus (at a deep level, or with the
  // `inline-solidus` style) is a factor in parentheses: juxtaposed, `u/vx/y`
  // reads back as `u/(vxy)`. A power with a symbolic exponent is a factor of
  // the numerator, so it does not make the product one fraction.
  const deep = (x: MathJsonExpression): MathJsonExpression => [
    'Sin',
    ['Sin', ['Sin', ['Sin', x]]],
  ];
  test.each([
    deep(['Multiply', ['Divide', 'u', 'v'], ['Divide', 'x', 'y']]),
    deep(['Multiply', 'a', ['Divide', 'x', ['Sin', 'k']]]),
    deep(['Multiply', 90, ['Divide', 'x', ['Sin', 'k']]]),
    deep(['Multiply', ['Divide', ['Add', 'u', 1], 'v'], ['Sin', 'k']]),
    deep(['Multiply', ['Divide', ['Add', 'u', 1], 'v'], ['Divide', 'x', 'y']]),
    ['Multiply', ['Divide', 'a', 'b'], ['Power', 'ExponentialE', 'x']],
    ['Multiply', ['Power', 2, 'n'], ['Divide', 'x', 'y']],
  ] as MathJsonExpression[])('%j reads back as the same tree', (json) => {
    const expr = ce.box(json);
    expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
    const solidus = expr.toLatex({ fractionStyle: () => 'inline-solidus' });
    expect(ce.parse(solidus).isSame(expr)).toBe(true);
  });

  test('a quotient with a solidus is a factor in parentheses', () => {
    expect(
      ce
        .box(['Multiply', ['Divide', 'u', 'v'], ['Divide', 'x', 'y']])
        .toLatex({ fractionStyle: () => 'inline-solidus' })
    ).toMatchInlineSnapshot(`(u/v)(x/y)`);
  });

  // The `factor` style writes a quotient as a product, `\frac{1}{y}x`, so
  // the text reads back as a product with a reciprocal: the same value, not
  // the same tree. In parentheses, the next factor is not read as the
  // argument of a call of `x`.
  test('a quotient in the factor style is a factor in parentheses', () => {
    const expr = ce.box(['Multiply', ['Divide', 'x', 'y'], ['Add', 'a', 'b']]);
    const text = expr.toLatex({ fractionStyle: () => 'factor' });
    expect(text).toMatchInlineSnapshot(`(\\frac{1}{y}x)(a+b)`);
    expect(ce.parse(text).json).toEqual([
      'Multiply',
      'x',
      ['Divide', 1, 'y'],
      ['Add', 'a', 'b'],
    ]);
  });

  test('a product with another denominator is still one fraction', () => {
    expect(
      latex(['Multiply', 'a', ['Divide', 'x', 'y'], ['Power', 'z', -1]])
    ).toMatchInlineSnapshot(`\\frac{ax}{yz}`);
  });
});
