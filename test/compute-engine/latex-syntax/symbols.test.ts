import { isValidSymbol, validateSymbol } from '../../../src/math-json/symbols';
import { ComputeEngine } from '../../../src/compute-engine';
import { LatexSyntax, LATEX_DICTIONARY } from '../../../src/latex-syntax';
import type { LatexDictionaryEntry } from '../../../src/compute-engine/latex-syntax/types';
import { engine as ce, exprToString, latex } from '../../utils';

function symbol(expr) {
  return exprToString(ce.symbol(expr));
}

function parse(s) {
  return ce.parse(s);
}

// for (let i = 0; i < 0x10ffff; i++) {
//   const s = String.fromCodePoint(i);
//   if (/\p{Emoji}/u.test(s) && /\p{XIDC}/s.test(s)) {
//     console.info(s, `U+${i.toString(16).toUpperCase()}`);
//   }
// }

describe('SYMBOLS', () => {
  describe('validateSymbol()', () => {
    test('Valid symbols', () => {
      expect(validateSymbol('x')).toEqual('valid');
      expect(validateSymbol('ab')).toEqual('valid');
      expect(validateSymbol('θ')).toEqual('valid');
      expect(validateSymbol('ϑ')).toEqual('valid');
      expect(validateSymbol('_')).toEqual('valid');
      expect(validateSymbol('_a')).toEqual('valid');
      expect(validateSymbol('o_o')).toEqual('valid');
      expect(validateSymbol('café')).toEqual('valid');

      // Catalan interpunct is valid in a symbol and not
      // considered punctuation (also used in French for "écriture inclusive")
      expect(validateSymbol('col·lecció')).toEqual('valid');

      // Oh boy. "8" is an emoji. Specifically, it has the emoji property
      // "Emoji" and the emoji property "Emoji_Component" (EC), but
      // it is not a "Emoji_Presentation" (EP). It doesn't
      // have "Extended_Pictographic" either.
      // This is because the emoji 8️⃣ (8 keycap) is a sequence of two
      // code points: 8 (base), U+FE0F (variation selector-16) and
      // U+20E3 (combining enclosing keycap).
      expect(validateSymbol('a8')).toEqual('valid');
      expect(validateSymbol('8️⃣')).toEqual('valid');
      expect(validateSymbol('a8️⃣')).toEqual('unexpected-mixed-emoji');

      // Emoji with skin tone and ZWJ
      // Man            U+1F468
      // Skin1-2        U+1F3FB
      // ZWJ            U+200D
      // Microphone     U+1F3A4
      expect(validateSymbol('👨🏻‍🎤')).toEqual('valid');

      // Some emojis are displayed by default as black and white
      // characters. For example, 🕶 U+1F576 (xD83D xDD76) has the emoji
      // properties:
      // - "Emoji"
      // - "Extended_Pictographic" property
      // It does not have
      // - "Emoji_Presentation" (EP).
      // Interestingly, this specific emoji appears to be displayed
      // the same with or without the Emoji Presentation (VS-16).
      // A combination of emojis with and without EP is allowed.
      // The specific sequence 😎🤏😳🕶🤏 was found in the wild.

      // Sequence of emojis with presentation and non-presentation
      expect(validateSymbol('😎🤏😳🕶🤏')).toEqual('valid');

      // Sequence of emojis with presentation and VS-16
      // VS-16 U+FE0F
      expect(validateSymbol('😎🤏😳🕶\uFE0F🤏')).toEqual('valid');

      // UN flag.
      // First way to encode flags: as a sequence of two regional
      // indicator symbols
      //
      // 🇺 U+1F1FA 🇳 U+1F1F3
      expect(validateSymbol('🇺🇳')).toEqual('valid');

      // England flag
      // Second way of encoding flags: as a flag emoji followed by
      // tag emojis, and a cancel tag at the end.
      // The England flag uses the tags "gbeng":
      //
      //  U+1F3F4 U+E0067 U+E0062 U+E0065 U+E006E U+E0067 U+E007F
      expect(validateSymbol('🏴󠁧󠁢󠁥󠁮󠁧󠁿')).toEqual('valid');

      // Same thing with the CA flag, but it is rarely displayed correctly
      //
      // 🏴 U+1F3F4 󠁵u U+E0075 󠁳s U+E0073 c󠁣 U+E0063 a 󠁡 U+E0061 cancel 󠁿 U+E007F
      expect(validateSymbol('🏴󠁵󠁳󠁣󠁡󠁿')).toEqual('valid');

      // Rainbow flag.
      // Third way to encode flags, as a sequence of various emojis combined.
      //
      // 🏳 U+1F3F3 ️ VS-16 U+FE0F ‍ ZWJ U+200D 🌈 U+1F308
      expect(validateSymbol('🏳️‍🌈')).toEqual('valid');

      // Checkered flag.
      // Fourth way to encode flags, as a standalone emoji
      // U+1F3C1
      expect(validateSymbol('🏁')).toEqual('valid');

      // Flag (regional indicator) and non-flag mixed
      expect(validateSymbol('👨🏻‍🎤🇺🇸')).toEqual('valid');

      // Non latin letters
      expect(validateSymbol('半径')).toEqual('valid');
      expect(validateSymbol('半径8546')).toEqual('valid');
      // Not recommended, but valid: script combos
      expect(validateSymbol('半径circle')).toEqual('valid');
      // Caution: make sure the string is NFC-normalized (see below):
      // '\u5dc\u5b0\u5d4\u5b7\u5d2\u5d1\u5b4\u5bc\u5d9\u5dc'
      expect(validateSymbol('לְהַגבִּיל')).toEqual('valid');
    });
    test('Not a string', () => {
      expect(validateSymbol(42)).toEqual('not-a-string');
    });
    test('Empty string', () => {
      expect(validateSymbol('')).toEqual('empty-string');
    });
    test('Expected NFC', () => {
      expect(validateSymbol('cafe\u0301')).toEqual('expected-nfc');

      //Not normalized: לְהַגבִּיל = '\u05dc\u05b0\u05d4\u05b7\u05d2\u05d1\u05bc\u05b4\u05d9\u05dc'
      // Normalized: '\u05dc\u05b0\u05d4\u05b7\u05d2\u05d1\u05b4\u05bc\u05d9\u05dc'
      expect(
        validateSymbol(
          '\u05dc\u05b0\u05d4\u05b7\u05d2\u05d1\u05bc\u05b4\u05d9\u05dc'
        )
      ).toEqual('expected-nfc');
    });
    test('Mixed Emoji', () => {
      expect(validateSymbol('not😀')).toEqual('unexpected-mixed-emoji');
      // Flag with non-emoji
      expect(validateSymbol('USA🇺🇸')).toEqual('unexpected-mixed-emoji');
    });
    test('Bidi marker', () => {
      // Note: bidi markers are stripped when parsing LaTeX
      expect(validateSymbol('מְהִירוּת\u200E')).toEqual('unexpected-bidi-marker');
    });
    test('Unexpected script', () => {
      expect(validateSymbol('𓀀')).toEqual('unexpected-script');
    });
    test('Invalid first char', () => {
      expect(validateSymbol('+')).toEqual('invalid-first-char');
      expect(validateSymbol('$x')).toEqual('invalid-first-char');
    });
    test('Invalid char', () => {
      expect(validateSymbol('a.b')).toEqual('invalid-char');
    });
  });

  describe('BOXING', () => {
    test('simple symbols', () => {
      expect(symbol('x')).toEqual(`x`);
    });
    test('multi letter symbol', () => {
      expect(symbol('ab')).toEqual('ab');
    });
    test('multi letter symbol with digits', () => {
      expect(symbol('a8')).toEqual(`a8`);
    });
    test('greek letters and symbols', () => {
      expect(symbol('θ')).toEqual('`θ`');
      // `vartheta` or THETA SYMBOL (as Unicode calls it) is a variant
      // of the theta letter which is used in math, not written greek
      // Both are valid.
      expect(symbol('ϑ')).toEqual('`ϑ`');
    });
    test('underline', () => {
      expect(symbol('_')).toEqual('_');
      expect(symbol('__')).toEqual('__');
      expect(symbol('_a')).toEqual('_a');
      expect(symbol('o_o')).toEqual('o_o');
    });
    test('extended latin', () => {
      expect(symbol('café')).toEqual('`café`');
      expect(symbol('col·lecció')).toEqual('`col·lecció`');
    });
    test('emojis', () => {
      expect(symbol('😎🤏😳🕶🤏')).toEqual('`😎🤏😳🕶🤏`');
      // emoji with ZWJ and skin tone
      expect(symbol('👨🏻‍🎤')).toEqual('`👨🏻‍🎤`');
    });
    test('non-latin scripts', () => {
      expect(symbol('半径')).toEqual('`半径`');
      expect(symbol('半径8546')).toEqual('`半径8546`');
      expect(symbol('半径circle')).toEqual('`半径circle`');
      expect(symbol('לְהַגבִּיל')).toEqual(`\`לְהַגבִּיל\``);
    });
  });

  describe('BOXING ERRORS', () => {
    test('Math operators are not valid symbols', () => {
      expect(symbol('+')).toMatchInlineSnapshot(
        `["Error", ["ErrorCode", "invalid-symbol", "invalid-first-char"], "+"]`
      );
      expect(symbol('=')).toMatchInlineSnapshot(
        `["Error", ["ErrorCode", "invalid-symbol", "invalid-first-char"], "="]`
      );
    });

    test('LaTeX commands are not valid symbols', () => {
      expect(symbol('\\alpha')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "invalid-first-char"],
          "\\alpha"
        ]
      `);
    });

    test('Braile symbols are not valid symbols', () => {
      expect(symbol('⠋')).toMatchInlineSnapshot(
        `["Error", ["ErrorCode", "invalid-symbol", "unexpected-script"], "⠋"]`
      );
    });

    // U+13000, D80C DC00
    test('Egyptians Hieroglyphs are not valid symbols', () => {
      expect(symbol('𓀀')).toMatchInlineSnapshot(
        `["Error", ["ErrorCode", "invalid-symbol", "unexpected-script"], "𓀀"]`
      );
    });

    test('Symbols should not include LTR or RTL marks', () => {
      expect(symbol('מְהִירוּת‎')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "unexpected-bidi-marker"],
          "מְהִירוּת‎"
        ]
      `);
      expect(symbol('‎מְהִירוּת')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "unexpected-bidi-marker"],
          "‎מְהִירוּת"
        ]
      `);
    });
    test('Symbols should not mix emojis and non-emojis', () => {
      expect(symbol('👨🏻‍🎤DavidBowie')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "unexpected-mixed-emoji"],
          "👨🏻‍🎤DavidBowie"
        ]
      `);
      expect(symbol('DavidBowie👨🏻‍🎤')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "unexpected-mixed-emoji"],
          "DavidBowie👨🏻‍🎤"
        ]
      `);
    });
  });

  describe('PARSING', () => {
    test('single letter symbol', () => {
      expect(parse('x')).toMatchInlineSnapshot(`x`);
      expect(parse('\\mathit{x}')).toMatchInlineSnapshot(`x_italic`);
      expect(parse('\\mathrm{x}')).toMatchInlineSnapshot(`x_upright`);
    });
    test('multi letter symbol', () => {
      // Multi-letter symbols are upright by default
      expect(parse('\\mathrm{ab}')).toMatchInlineSnapshot(`ab`);
      expect(parse('\\operatorname{ab}')).toMatchInlineSnapshot(`ab`);
      expect(parse('\\mathit{ab}')).toMatchInlineSnapshot(`ab_italic`);
    });

    test('multiletter with subscript', () => {
      expect(parse('\\mathrm{speed_{max}}')).toMatchInlineSnapshot(`speed_max`);
      // Multi-letter subscript without delimiter becomes compound symbol
      expect(parse('\\mathrm{speed}_{max}')).toMatchInlineSnapshot(`speed_max`);
      // With parentheses, it remains an expression (Delimiter is stripped)
      expect(parse('\\mathrm{speed}_{(max)}')).toMatchInlineSnapshot(
        `["Subscript", "speed", ["Multiply", "a", "m", "x"]]`
      );
      expect(parse('A_{(n+1)}')).toMatchInlineSnapshot(
        `["Subscript", "A", ["Add", "n", 1]]`
      );
    });

    test('subscript serialization roundtrip', () => {
      // Compound symbols with subscripts should serialize back correctly
      expect(ce.parse('A_{max}').latex).toBe('A_{\\mathrm{max}}');
      expect(ce.parse('T_{max}').latex).toBe('T_{\\mathrm{max}}');
      expect(ce.parse('x_{ij}').latex).toMatch(/x_\{?ij\}?/);
    });

    test('multi letter symbol with digits', () => {
      expect(parse('\\mathrm{a8}')).toMatchInlineSnapshot(`a8`);
    });
    test('greek letters and symbols', () => {
      expect(parse('\\theta')).toMatchInlineSnapshot(`theta`);
      expect(parse('\\vartheta')).toMatchInlineSnapshot(`thetaSymbol`);
    });
    // CE-3706
    test('a command yields to a declaration of its own word', () => {
      const local = new ComputeEngine();
      const json = (s: string) => local.parse(s, { form: 'raw' }).json;
      expect(json('\\varepsilon+1')).toEqual(['Add', 'epsilonSymbol', 1]);

      // A name that an expression only uses is not declared.
      local.box(['Add', 'varepsilon', 1]);
      expect(json('\\varepsilon+1')).toEqual(['Add', 'epsilonSymbol', 1]);

      local.assign('varepsilon', 0.8);
      expect(json('\\varepsilon+1')).toEqual(['Add', 'varepsilon', 1]);
      expect(json('\\operatorname{\\varepsilon}')).toBe('varepsilon');
      expect(local.parse('2\\varepsilon').evaluate().json).toBe(1.6);
      // Each joined name is a name of its own.
      expect(json('\\varepsilon_r')).toBe('varepsilon_r');
      expect(json('\\varepsilon_0')).toBe('VacuumPermittivity');

      local.declare('vartheta_r', 'real');
      expect(json('\\vartheta_r')).toBe('vartheta_r');
      expect(json('\\vartheta_s')).toBe('thetaSymbol_s');
      // A name written in letters is that name.
      expect(json('\\operatorname{epsilonSymbol}')).toBe('epsilonSymbol');
      // `Pi` is the constant, not the capital letter.
      expect(json('\\Pi')).toBe('CapitalPi');
    });
    describe('CE-4077: a constant or a function yields to a declaration of its command', () => {
      const engine = (types: Record<string, string>) => {
        const local = new ComputeEngine();
        for (const name in types) local.declare(name, types[name]);
        return (s: string) => local.parse(s, { form: 'raw' }).json;
      };

      test('the word of the command', () => {
        const json = engine({ varphi: 'real', zeta: 'real' });
        expect(json('\\varphi')).toBe('varphi');
        expect(json('\\varphi_1')).toBe('varphi_1');
        expect(json('2\\zeta')).toEqual(['InvisibleOperator', 2, 'zeta']);
        expect(json('\\zeta(3)')).toEqual([
          'InvisibleOperator',
          'zeta',
          ['Delimiter', 3],
        ]);
        expect(json('\\operatorname{Zeta}(3)')).toEqual(['Zeta', 3]);
        expect(json('\\operatorname{GoldenRatio}')).toBe('GoldenRatio');
      });

      test('a function', () => {
        const json = engine({ varphi: 'function', zeta: 'function' });
        expect(json('\\varphi(2)')).toEqual(['varphi', 2]);
        expect(json('\\zeta(2)')).toEqual(['zeta', 2]);
      });

      test('the name with the subscript only', () => {
        const json = engine({
          varphi_1: 'real',
          zeta_1: 'real',
          gamma_1: 'real',
          pi_1: 'real',
          delta_ij: 'real',
          x_gamma: 'real',
        });
        for (const word of ['varphi', 'zeta', 'gamma', 'pi']) {
          expect(json(`\\${word}_1`)).toBe(`${word}_1`);
          expect(json(`\\${word}_{1}^2`)).toEqual(['Power', `${word}_1`, 2]);
          expect(json(`\\${word}^{2}_1`)).toEqual(['Power', `${word}_1`, 2]);
        }
        expect(json('\\delta_{ij}')).toBe('delta_ij');
        expect(json('\\delta^2_{ij}')).toEqual(['Power', 'delta_ij', 2]);
        expect(json('x_\\gamma')).toBe('x_gamma');
        // Every other form keeps its reading.
        expect(json('\\varphi')).toBe('GoldenRatio');
        expect(json('\\varphi_2')).toEqual(['Subscript', 'GoldenRatio', 2]);
        expect(json('\\zeta(3)')).toEqual(['Zeta', 3]);
        expect(json('\\gamma')).toBe('EulerGamma');
        expect(json('\\pi')).toBe('Pi');
        expect(json('\\delta_{12}')).toEqual(['KroneckerDelta', 1, 2]);
      });

      test('a subscript after prime marks or a superscript', () => {
        const local = new ComputeEngine();
        const words = ['varphi', 'zeta', 'gamma', 'pi'];
        for (const word of words) local.declare(`${word}_1`, 'real');
        const json = (s: string, strict: boolean) =>
          JSON.stringify(local.parse(s, { form: 'raw', strict }).json);
        const scripts = [
          "'",
          "''",
          '\\doubleprime',
          '^{12}',
          '^\\prime',
          '^{\\prime}',
          '^{-2}',
          '^\\frac{1}{2}',
        ];
        const lenient = ['^12', '^-2', '^2.5', '**2', '^ 2', '^(n+1)'];
        for (const word of words)
          for (const strict of [true, false])
            for (const script of strict ? scripts : [...scripts, ...lenient])
              expect(json(`\\${word}${script}_1`, strict)).toBe(
                json(`\\${word}_1${script}`, strict)
              );
        expect(json('\\gamma^12_1', false)).toBe('["Power","gamma_1",12]');
        // The subscript is a part of the exponent.
        for (const strict of [true, false]) {
          expect(json('\\gamma^n_1', strict)).toBe(
            '["Power","EulerGamma","n_1"]'
          );
          expect(json('\\pi^\\alpha_1', strict)).toBe(
            '["Power","Pi","alpha_1"]'
          );
        }
      });

      test('the end of an unbraced subscript is reported as for any name', () => {
        const local = new ComputeEngine();
        local.declare('gamma_max', 'real');
        local.declare('alpha_max', 'real');
        const codes = (s: string) =>
          local
            .parse(s, { form: 'raw', strict: false, diagnostics: true })
            .parseDiagnostics?.map((d) => d.code);
        for (const tail of ['_max0.5', '^2_max0.5']) {
          expect(codes(`\\gamma${tail}`)).toEqual([
            'ambiguous-implicit-subscript',
          ]);
          expect(codes(`\\gamma${tail}`)).toEqual(codes(`\\alpha${tail}`));
        }
      });

      test('a list or a function takes the subscript of \\delta, a number does not', () => {
        expect(engine({ delta: 'list<number>' })('\\delta_1')).toEqual([
          'At',
          'delta',
          1,
        ]);
        expect(engine({ delta: 'real' })('\\delta_{ij}')).toEqual([
          'KroneckerDelta',
          'i',
          'j',
        ]);
        const local = new ComputeEngine();
        local.assign('delta', local.parse('n \\mapsto n + 1'));
        expect(local.parse('\\delta_3').json).toEqual(['delta', 3]);
      });

      test('a name that was only used, and a bare \\pi, are not changed', () => {
        const local = new ComputeEngine();
        local.box(['Add', 'varphi', 'zeta', 'delta_1', 1]);
        const json = (s: string) => local.parse(s, { form: 'raw' }).json;
        expect(json('\\varphi')).toBe('GoldenRatio');
        expect(json('\\zeta(3)')).toEqual(['Zeta', 3]);
        expect(json('\\delta_1')).toEqual(['KroneckerDelta', 1]);
        expect(engine({ pi: 'real' })('\\pi')).toBe('Pi');
      });
    });
    describe('CE-4191: the LaTeX of a library name does not read back as a declared name', () => {
      /** The LaTeX of `json`, after checking that it reads back as `json`. */
      const roundTrip = (
        ce: ComputeEngine,
        json: Parameters<ComputeEngine['box']>[0]
      ): string => {
        const expr = ce.box(json);
        const latex = expr.latex;
        expect(ce.parse(latex).json).toEqual(expr.json);
        return latex;
      };

      test('the witnesses', () => {
        const ce = new ComputeEngine();
        ce.assign('varphi', 0.3);
        expect(ce.parse(ce.box('GoldenRatio').latex).N().re).toBeCloseTo(
          1.618033988749895
        );
        ce.assign('zeta', 0.1);
        expect(ce.parse(ce.box(['Zeta', 3]).latex).N().re).toBeCloseTo(
          1.2020569031595942
        );
        ce.assign('delta_1', 4);
        expect(ce.parse(ce.box(['KroneckerDelta', 1]).latex).N().json).toBe(0);
      });

      test('the name is spelled out only when a declaration takes the command', () => {
        const ce = new ComputeEngine();
        const golden = ce.box('GoldenRatio');
        // A use of the names is not a declaration
        ce.box(['Add', 'varphi', 'zeta', 'delta_1', 1]);
        expect(golden.latex).toBe('\\varphi');
        expect(roundTrip(ce, ['Zeta', 3])).toBe('\\zeta(3)');
        expect(roundTrip(ce, ['KroneckerDelta', 1])).toBe('\\delta_{1}');
        ce.declare('varphi', 'real');
        ce.declare('zeta', 'real');
        ce.declare('delta_1', 'real');
        ce.declare('delta_nm', 'real');
        expect(golden.latex).toBe('\\operatorname{GoldenRatio}');
        expect(roundTrip(ce, ['Power', 'GoldenRatio', 2])).toBe(
          '\\operatorname{GoldenRatio}^2'
        );
        expect(roundTrip(ce, ['Zeta', 3])).toBe('\\operatorname{Zeta}(3)');
        expect(roundTrip(ce, ['KroneckerDelta', 1])).toBe(
          '\\operatorname{KroneckerDelta}(1)'
        );
        expect(roundTrip(ce, ['KroneckerDelta', 'n', 'm'])).toBe(
          '\\operatorname{KroneckerDelta}(n, m)'
        );
        expect(roundTrip(ce, ['KroneckerDelta', 1, 2])).toBe('\\delta_{1, 2}');
      });

      test('a declaration of delta counts when it gives a meaning to a subscript', () => {
        const ce = new ComputeEngine();
        ce.declare('delta', 'real');
        expect(roundTrip(ce, ['KroneckerDelta', 1])).toBe('\\delta_{1}');
        const local = new ComputeEngine();
        local.declare('delta', 'list<number>');
        expect(roundTrip(local, ['KroneckerDelta', 1])).toBe(
          '\\operatorname{KroneckerDelta}(1)'
        );
      });

      test('\\pi is spelled out only for a declared function pi', () => {
        const ce = new ComputeEngine();
        ce.declare('pi', 'real');
        expect(roundTrip(ce, 'Pi')).toBe('\\pi');
        const local = new ComputeEngine();
        local.declare('pi', 'function');
        expect(roundTrip(local, 'Pi')).toBe('\\operatorname{Pi}');
      });

      test('the words of the library functions', () => {
        const names: [string, string][] = [
          ['mean', 'Mean'],
          ['median', 'Median'],
          ['stddev', 'StandardDeviation'],
          ['rank', 'MatrixRank'],
          ['round', 'Round'],
          ['sgn', 'Sign'],
          ['lcm', 'LCM'],
          ['arsinh', 'Arsinh'],
          ['sech', 'Sech'],
          ['sinc', 'Sinc'],
        ];
        const latexOf = (type: string | null, word: string, name: string) => {
          const ce = new ComputeEngine();
          if (type !== null) ce.declare(word, type);
          const expr = ce.box([name, 'x'], { form: 'raw' });
          const { latex } = expr;
          expect(ce.parse(latex, { form: 'raw' }).json).toEqual(expr.json);
          return latex;
        };
        for (const [word, name] of names) {
          const usual = latexOf(null, word, name);
          expect(usual).toContain(`{${word}}`);
          expect(latexOf('function', word, name)).toBe(
            `\\operatorname{${name}}(x)`
          );
          // A number does not take the word before a parenthesis
          expect(latexOf('real', word, name)).toBe(usual);
        }
      });

      test('a letter that is a variant of another', () => {
        const ce = new ComputeEngine();
        expect(roundTrip(ce, 'epsilonSymbol')).toBe('\\varepsilon');
        ce.declare('varepsilon', 'real');
        ce.declare('varphi_r', 'real');
        expect(roundTrip(ce, 'epsilonSymbol')).toBe('\\mathrm{epsilonSymbol}');
        for (const name of [
          'epsilonSymbol_r',
          'epsilonSymbol_max',
          'phiLetter_r',
          'finalSigma',
        ])
          roundTrip(ce, name);
        roundTrip(ce, ['epsilonSymbol', 'x']);
      });

      test('a name that the expression binds', () => {
        for (const json of [
          ['Function', ['Add', 'varphi', 'GoldenRatio'], 'varphi'],
          ['Function', ['Add', 'zeta', ['Zeta', 3]], 'zeta'],
          [
            'Sum',
            ['Multiply', 'varphi', 'GoldenRatio'],
            ['Limits', 'varphi', 1, 3],
          ],
        ] as Parameters<ComputeEngine['box']>[0][])
          roundTrip(new ComputeEngine(), json);
      });

      test('a fact of the resolveSymbol handler', () => {
        const resolveSymbol = (name: string) =>
          name === 'zeta' ? { type: 'function' as const } : undefined;
        const ce = new ComputeEngine();
        // A handler of one parse: the expression keeps the fact
        const expr = ce.parse('\\zeta(x)+\\operatorname{Zeta}(3)', {
          resolveSymbol,
        });
        expect(ce.parse(expr.latex, { resolveSymbol }).json).toEqual(expr.json);
        // A handler of the engine
        ce.latexOptions = { resolveSymbol };
        expect(roundTrip(ce, ['Zeta', 3])).toBe('\\operatorname{Zeta}(3)');
        // The answer of the handler changes between two reads
        const facts = new Set<string>();
        ce.latexOptions = {
          resolveSymbol: (name) =>
            facts.has(name) ? { type: 'real' } : undefined,
        };
        const zeta = ce.box(['Zeta', 3]);
        expect(zeta.latex).toBe('\\zeta(3)');
        facts.add('zeta');
        expect(zeta.latex).toBe('\\operatorname{Zeta}(3)');
      });

      test('an index that is a product joins the declared name', () => {
        const ce = new ComputeEngine();
        ce.declare('delta_jk', 'real');
        ce.assign('delta_2n', 4);
        for (const index of [
          ['Multiply', 'j', 'k'],
          ['Multiply', 2, 'n'],
        ]) {
          const latex = ce.box(['KroneckerDelta', index]).latex;
          expect(latex).toMatch(/^\\operatorname\{KroneckerDelta\}\(/);
          expect(ce.parse(latex).operator).toBe('KroneckerDelta');
        }
        expect(ce.box(['KroneckerDelta', ['Multiply', 'm', 'k']]).latex).toBe(
          '\\delta_{km}'
        );
      });

      test('the work for nested calls does not double at each level', () => {
        // The calls of a host `serialize` handler, with the word declared
        const calls = (depth: number): number => {
          let count = 0;
          const ce = new ComputeEngine();
          ce.latexSyntax!.addEntries!([
            {
              name: 'Probe',
              kind: 'function',
              symbolTrigger: 'probe',
              serialize: (s, expr) => {
                count += 1;
                return '\\operatorname{probe}' + s.wrapArguments(expr);
              },
            },
          ]);
          ce.declare('Probe', '(any) -> any');
          ce.declare('probe', 'function');
          let expr = ce.box(['Probe', 'x'], { form: 'raw' });
          for (let i = 1; i < depth; i++)
            expr = ce.box(['Probe', expr], { form: 'raw' });
          expect(expr.latex).toBe(
            '\\operatorname{Probe}('.repeat(depth) + 'x' + ')'.repeat(depth)
          );
          return count;
        };
        expect(calls(20)).toBe(2 * calls(10));
      });

      test('the scope that is current when the LaTeX is read', () => {
        const ce = new ComputeEngine();
        const expr = ce.box(['Zeta', 3]);
        expect(expr.latex).toBe('\\zeta(3)');
        ce.pushScope();
        ce.declare('zeta', 'real');
        expect(expr.latex).toBe('\\operatorname{Zeta}(3)');
        ce.popScope();
        expect(expr.latex).toBe('\\zeta(3)');
      });
    });
    test('underline', () => {
      expect(parse('\\_')).toMatchInlineSnapshot(`_`);
      expect(parse('\\mathrm{\\_a}')).toMatchInlineSnapshot(`_a`);
      expect(parse('\\mathrm{o\\_o}')).toMatchInlineSnapshot(`o_o`);
    });
    test('extended latin', () => {
      expect(parse('\\operatorname{caf\\char"00E9}')).toMatchInlineSnapshot(
        `café`
      );
    });
    test('emojis', () => {
      // Sequence of emojis do not need to be wrapped...
      expect(parse('🥤+🍔🍟=3')).toMatchInlineSnapshot(`
        [
          "Equal",
          [
            "Add",
            [
              "Error",
              ["ErrorCode", "incompatible-type", "'number'", "'string'"],
              "🥤"
            ],
            [
              "Error",
              ["ErrorCode", "incompatible-type", "'number'", "'string'"],
              "🍔🍟"
            ]
          ],
          3
        ]
      `);
      // ... but optionally they can be.
      expect(parse('\\operatorname{😎🤏😳🕶🤏}')).toMatchInlineSnapshot(
        `😎🤏😳🕶🤏`
      );
      // emoji with ZWJ and skin tone
      // U+1F468 U+1F3FB U+200D U+1F3A4
      expect(parse('👨🏻‍🎤')).toMatchInlineSnapshot(`👨🏻‍🎤`);
    });
    test('non-latin scripts', () => {
      expect(parse('\\operatorname{半径}')).toMatchInlineSnapshot(`半径`);
      expect(parse('\\operatorname{半径8546}')).toMatchInlineSnapshot(
        `半径8546`
      );
      expect(parse('\\operatorname{半径circle}')).toMatchInlineSnapshot(
        `半径circle`
      );
      expect(parse('\\operatorname{לְהַגבִּיל}')).toMatchInlineSnapshot(`לְהַגבִּיל`);
      // Bidi markers are OK outside of symbols (they are ignored, though,
      // since they are not applicable to the math layout algorithm)
      expect(parse('\\operatorname{לְהַגבִּיל}\u200e')).toMatchInlineSnapshot(
        `לְהַגבִּיל`
      );
    });
  });
  describe('PARSING SYMBOLS WITH MODIFIERS', () => {
    test('Expressions that should not be interpreted as symbols with modifiers', () => {
      expect(parse('x^2')).toMatchInlineSnapshot(`["Square", "x"]`);
      expect(parse('a^b')).toMatchInlineSnapshot(`["Power", "a", "b"]`);
      expect(parse('x_{i+1}')).toMatchInlineSnapshot(
        `["Subscript", "x", ["Complex", 1, 1]]`
      );
      expect(parse('\\vec{x}')).toMatchInlineSnapshot(`["OverVector", "x"]`);
      expect(parse('x^\\prime')).toMatchInlineSnapshot(`["Prime", "x"]`);
      expect(parse('\\vec{AB}')).toMatchInlineSnapshot(
        `["OverVector", "A", "B"]`
      );
    });

    test('Symbols without modifiers', () => {
      expect(parse('x')).toMatchInlineSnapshot(`x`);
      expect(parse('\\mathit{x}')).toMatchInlineSnapshot(`x_italic`);
      expect(parse('\\mathrm{x}')).toMatchInlineSnapshot(`x_upright`);
      expect(parse('\\mathrm{ab}')).toMatchInlineSnapshot(`ab`);
      expect(parse('\\mathrm{ab012}')).toMatchInlineSnapshot(`ab012`);
      expect(parse('\\mathrm{ab_0}')).toMatchInlineSnapshot(`ab_0`);
      expect(parse('\\mathrm{\\alpha}')).toMatchInlineSnapshot(`alpha`);
      expect(parse('👨🏻‍🎤')).toMatchInlineSnapshot(`👨🏻‍🎤`);
      expect(parse('😎🤏😳🕶🤏')).toMatchInlineSnapshot(`😎🤏😳🕶🤏`);
      expect(parse('\\mathrm{半径}')).toMatchInlineSnapshot(`半径`);
      expect(parse('\\mathrm{半径8546}')).toMatchInlineSnapshot(`半径8546`);
      expect(parse('\\mathrm{לְהַגבִּיל}')).toMatchInlineSnapshot(`לְהַגבִּיל`);
    });

    test('Symbols with single modifiers', () => {
      expect(parse('\\mathfrak{X}')).toMatchInlineSnapshot(`X_fraktur`);
      expect(parse('\\mathbf{x}')).toMatchInlineSnapshot(`x_bold`);

      // Special handling of initial digits
      expect(parse('\\mathbb{1}')).toMatchInlineSnapshot(`one_doublestruck`);
    });

    test('Symbols with multiple modifiers', () => {
      expect(parse('\\mathrm{\\vec{x}^\\prime}')).toMatchInlineSnapshot(
        `x_vec_prime`
      );
      expect(parse('\\mathrm{\\vec{\\mathbf{x}}}')).toMatchInlineSnapshot(
        `x_bold_vec`
      );
      expect(parse('\\mathbf{\\vec{x}}')).toMatchInlineSnapshot(`x_vec_bold`);
      expect(parse('\\mathbf{\\mathsf{x}}')).toMatchInlineSnapshot(
        `x_sansserif_bold`
      );
      expect(parse('\\mathsf{\\mathbf{x}}')).toMatchInlineSnapshot(
        `x_bold_sansserif`
      );
      expect(parse('\\mathbf{\\vec{x}_{\\mathfrak{I}}}')).toMatchInlineSnapshot(
        `x_vec_I_fraktur_bold`
      );
    });

    test('Symbols with common names', () => {
      expect(parse('\\mathrm{x^+}')).toMatchInlineSnapshot(`x__plus`);
    });
  });

  describe('PARSING ERRORS', () => {
    test('Math operators are not valid symbols', () => {
      expect(parse('\\mathrm{=}')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "invalid-first-char"],
          ["LatexString", "\\mathrm{=}"]
        ]
      `);
    });
    test('Braille via \\char are now encoded as valid symbols', () => {
      // Non-XIDC characters from \char are encoded as ____XXXXXX
      expect(parse('\\mathrm{\\char"280B}')).toMatchInlineSnapshot(
        `____00280B`
      );
    });
    test('Egyptians Hieroglyphs are not valid symbols', () => {
      // Egyptian hieroglyphs are XIDC but rejected by isValidSymbol's script check
      expect(parse('\\mathrm{\\char"13000}')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "unexpected-script"],
          ["LatexString", "\\mathrm{\\char"13000}"]
        ]
      `);
    });

    test('Tokenization should remove bidi markers', () => {
      expect(parse('\\mathrm{מְהִירוּת‎}')).toMatchInlineSnapshot(`מְהִירוּת`);
      expect(parse('\\mathrm{‎מְהִירוּת}')).toMatchInlineSnapshot(`מְהִירוּת`);
    });

    test('Symbols should not mix emojis and non-emojis', () => {
      expect(parse('\\mathrm{👨🏻‍🎤DavidBowie}')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "unexpected-mixed-emoji"],
          ["LatexString", "\\mathrm{👨🏻‍🎤DavidBowie}"]
        ]
      `);
      expect(parse('\\mathrm{DavidBowie👨🏻‍🎤}')).toMatchInlineSnapshot(`
        [
          "Error",
          ["ErrorCode", "invalid-symbol", "unexpected-mixed-emoji"],
          ["LatexString", "\\mathrm{DavidBowie👨🏻‍🎤}"]
        ]
      `);
    });
  });

  describe('SERIALIZING', () => {
    test('no modifier', () => {
      expect(latex('x')).toEqual('x');
      expect(latex('x_upright')).toEqual(`\\mathrm{x}`);
      expect(latex('x_italic')).toEqual(`\\mathit{x}`);
      expect(latex('speed')).toEqual(`\\mathrm{speed}`);
      expect(latex('speed_max')).toEqual(`\\mathrm{speed_{max}}`);
      expect(latex('_')).toEqual(`\\operatorname{\\_}`);
      expect(latex('_0')).toEqual(`\\operatorname{\\_0}`);
      expect(latex('_abc')).toEqual(`\\operatorname{\\_abc}`);
      expect(latex('o_o')).toEqual(`o_{o}`); // single-letter base stays italic, even with a subscript
      expect(latex('`café`')).toEqual(`\\mathrm{café}`);
      // Catalan interpunct (·) is valid in a symbol
      expect(latex('`col·lecció`')).toEqual(`\\mathrm{col·lecció}`);
      expect(latex('`😎🤏😳🕶🤏`')).toEqual('😎🤏😳🕶🤏');
      expect(latex('`👨🏻‍🎤`')).toEqual('👨🏻‍🎤');
      expect(latex('`半径`')).toEqual(`\\mathrm{半径}`);
    });

    test('single modifier', () => {
      expect(latex('`x_deg`')).toEqual(`\\mathrm{x\\degree}`);
      expect(latex('`x_prime`')).toEqual(`\\mathrm{x^{\\prime}}`);
      expect(latex('`x_dprime`')).toEqual(`\\mathrm{x^{\\doubleprime}}`);
      expect(latex('`x_ring`')).toEqual(`\\mathrm{\\mathring{x}}`);
      expect(latex('`x_hat`')).toEqual(`\\mathrm{\\hat{x}}`);
      expect(latex('`x_tilde`')).toEqual(`\\mathrm{\\tilde{x}}`);
      expect(latex('`x_vec`')).toEqual(`\\mathrm{\\vec{x}}`);
      expect(latex('`x_bar`')).toEqual(`\\mathrm{\\overline{x}}`);
      expect(latex('`x_underbar`')).toEqual(`\\mathrm{\\underline{x}}`);
      expect(latex('`x_dot`')).toEqual(`\\mathrm{\\dot{x}}`);
      expect(latex('`x_ddot`')).toEqual(`\\mathrm{\\ddot{x}}`);
      expect(latex('`x_tdot`')).toEqual(`\\mathrm{\\dddot{x}}`);
      expect(latex('`x_qdot`')).toEqual(`\\mathrm{\\ddddot{x}}`);
      expect(latex('`a_acute`')).toEqual(`\\mathrm{\\acute{a}}`);
      expect(latex('`a_grave`')).toEqual(`\\mathrm{\\grave{a}}`);
      expect(latex('`a_breve`')).toEqual(`\\mathrm{\\breve{a}}`);
      expect(latex('`a_check`')).toEqual(`\\mathrm{\\check{a}}`);
      expect(latex('`x_upright`')).toEqual(`\\mathrm{x}`);
      expect(latex('`x_italic`')).toEqual(`\\mathit{x}`);
      expect(latex('`x_bold`')).toEqual(`\\boldsymbol{x}`);
      expect(latex('`x_script`')).toEqual(`\\mathscr{x}`);
      expect(latex('`x_fraktur`')).toEqual(`\\mathfrak{x}`);
      expect(latex('`x_doublestruck`')).toEqual(`\\mathbb{x}`);
      expect(latex('`x_blackboard`')).toEqual(`\\mathbb{x}`);
      // The style encloses the base only: `\mathbf{x_{talic}}` would read
      // back as the different symbol `x_talic_bold`.
      expect(latex('`x_bold_talic`')).toEqual(
        `\\boldsymbol{x}_{\\mathrm{talic}}`
      );
      expect(latex('`x_calligraphic`')).toEqual(`\\mathcal{x}`);
      expect(latex('`x_script_old`')).toEqual(`\\mathscr{x}_{\\mathrm{old}}`);
      expect(latex('`x_calligraphic_bold`')).toEqual(
        `\\boldsymbol{\\mathcal{x}}`
      );
      expect(latex('`x_gothic_bold`')).toEqual(`\\boldsymbol{\\mathfrak{x}}`);
      expect(latex('`x_fraktur_bold`')).toEqual(`\\boldsymbol{\\mathfrak{x}}`);
      expect(latex('`x_sansserif`')).toEqual(`\\mathsf{x}`);
      expect(latex('`x_sansserif_bold`')).toEqual(`\\boldsymbol{\\mathsf{x}}`);
      expect(latex('`x_sansserif_italic`')).toEqual(`\\mathit{\\mathsf{x}}`);
      expect(latex('`x_monospace`')).toEqual(`\\mathtt{x}`);
      expect(latex('`one_blackboard`')).toEqual(`\\mathbb{1}`);
    });

    test('multiple modifiers', () => {
      expect(latex('`x_hat_vec`')).toEqual(`\\mathrm{\\vec{\\hat{x}}}`);
      expect(latex('`x_vec_hat`')).toEqual(`\\mathrm{\\hat{\\vec{x}}}`);
      expect(latex('`x_hat_vec_calligraphic`')).toEqual(
        `\\mathcal{\\vec{\\hat{x}}}`
      );
      expect(latex('`x_calligraphic_hat_vec`')).toEqual(
        `\\mathcal{x}_{\\vec{hat}}`
      );
      expect(latex('`x_bold_italic`')).toEqual(`\\mathit{\\boldsymbol{x}}`);
      expect(latex('`x_calligraphic_bold`')).toEqual(
        `\\boldsymbol{\\mathcal{x}}`
      );
      expect(latex('`x_vec_bold_I_fraktur`')).toEqual(
        `\\boldsymbol{\\vec{x}}_{\\mathfrak{I}}`
      );
    });

    test('multiletters and non-latin scripts with modifiers and subscripts', () => {
      expect(latex('`speed_bold`')).toEqual(`\\boldsymbol{speed}`);
      expect(latex('`radius_moon`')).toEqual(`\\mathrm{radius_{moon}}`);
      expect(latex('`半径_bold`')).toEqual(`\\boldsymbol{半径}`);
      expect(latex('`半径_earth`')).toEqual(`\\mathrm{半径_{earth}}`);
    });

    test('superscripts and subscripts', () => {
      expect(latex('`speed_max`')).toEqual(`\\mathrm{speed_{max}}`);
      // Two subscripts are nested, outside the `\mathrm{}` wrapper, so the
      // name reads back as the same symbol.
      expect(latex('`speed_light_max`')).toEqual(
        `{\\mathrm{speed_{light}}}_{max}`
      );
      // A name with a superscript part is written in `\operatorname{}`, so
      // that it reads back as the same symbol, not as a power.
      expect(latex('`mass__earth`')).toEqual(`\\operatorname{mass^{earth}}`);
      expect(latex('`radius__moon_min`')).toEqual(
        `\\operatorname{radius^{moon}_{min}}`
      );
    });

    test('numeric modifiers', () => {
      // A PLAIN trailing digit run is not promoted to a subscript: `x0`
      // spelled `x_0` would be read back as the different symbol `x_0`. The
      // name is spelled verbatim instead, upright.
      expect(latex('x0')).toEqual(`\\mathrm{x0}`);
      expect(latex('x123')).toEqual(`\\mathrm{x123}`);
      // A name that already uses the `_` subscript convention keeps it:
      // single-token bases keep their default (italic) style, only the
      // subscript is attached.
      expect(latex('`x_0`')).toEqual(`x_0`);
      expect(latex('`x_123`')).toEqual(`x_{123}`);
      expect(latex('`mu_123`')).toEqual(`\\mu_{123}`);
    });

    test('special names', () => {
      expect(latex('alpha')).toEqual(`\\alpha`);
      expect(latex('deltagamma')).toMatchInlineSnapshot(`\\mathrm{deltagamma}`);
      expect(latex('Alpha')).toEqual(`\\Alpha`);
      expect(latex('aleph')).toEqual(`\\aleph`);
      expect(latex('`aleph__plus`')).toMatchInlineSnapshot(
        `\\operatorname{\\aleph^{+}}`
      );
      expect(latex('`x_alpha`')).toEqual(`x_{\\alpha}`);
      expect(latex('`alpha_gamma`')).toEqual(`\\alpha_{\\gamma}`);
      expect(latex('`alpha_gamma_delta`')).toEqual(
        `{\\alpha_{\\gamma}}_{\\delta}`
      );
      expect(latex('`beta_bold`')).toEqual(`\\boldsymbol{\\beta}`);
      expect(latex('`beta_calligraphic`')).toMatchInlineSnapshot(
        `\\mathcal{\\beta}`
      );
      // A subscript part that is a symbol is written in `\operatorname{}`:
      // `x_{+}` reads back as `Subplus(x)`.
      expect(latex('`x_plus`')).toEqual(`\\operatorname{x_{+}}`);
      // Two superscripts are nested: `\mathbb{R^{0,+}}` did not parse.
      expect(latex('`R_blackboard__0__plus`')).toEqual(
        `\\operatorname{{\\mathbb{R}^0}^{+}}`
      );
    });
  });

  describe('UNICODE CHARACTER ENCODING (____XXXXXX)', () => {
    test('Parsing non-XIDC characters encodes as ____XXXXXX', () => {
      // U+2012 figure dash is not XIDC
      expect(parse('\\operatorname{x\\unicode{"2012}y}')).toMatchInlineSnapshot(
        `x____002012y`
      );
      expect(
        parse('\\operatorname{speed\\unicode{"2012}of\\unicode{"2012}sound}')
      ).toMatchInlineSnapshot(`speed____002012of____002012sound`);
      // Leading unicode escape
      expect(
        parse('\\operatorname{\\unicode{"2012}abc}')
      ).toMatchInlineSnapshot(`____002012abc`);
    });

    test('Serializing ____XXXXXX symbols produces \\unicode with \\operatorname', () => {
      expect(latex('x____002012y')).toEqual(
        `\\operatorname{x\\unicode{"2012}y}`
      );
      expect(latex('speed____002012of____002012sound')).toEqual(
        `\\operatorname{speed\\unicode{"2012}of\\unicode{"2012}sound}`
      );
      expect(latex('____002012abc')).toEqual(
        `\\operatorname{\\unicode{"2012}abc}`
      );
    });

    test('Round-trip: parse -> serialize -> parse', () => {
      const input =
        '\\operatorname{speed\\unicode{"2012}of\\unicode{"2012}sound}';
      const parsed = ce.parse(input);
      // Use .latex property to serialize back
      const serialized = ce.expr(parsed).latex;
      const reparsed = ce.parse(serialized);
      expect(JSON.stringify(reparsed)).toEqual(JSON.stringify(parsed));
    });

    test('Encoded symbols are valid per isValidSymbol', () => {
      expect(isValidSymbol('speed____002012of____002012sound')).toBe(true);
      expect(isValidSymbol('x____002012y')).toBe(true);
      expect(isValidSymbol('____002012abc')).toBe(true);
    });

    test('Spaces in symbol body are ignored', () => {
      // Literal space
      expect(parse('\\operatorname{ab cd}')).toMatchInlineSnapshot(`abcd`);
      expect(parse('\\mathrm{ab cd}')).toMatchInlineSnapshot(`abcd`);
      // Space after \char hex number
      expect(parse('\\operatorname{x\\char"2260 y}')).toMatchInlineSnapshot(
        `x____002260y`
      );
      // Space after \unicode
      expect(
        parse('\\operatorname{x\\unicode{"2012} y}')
      ).toMatchInlineSnapshot(`x____002012y`);
      // Tilde (active char → space)
      expect(parse('\\operatorname{a~b}')).toMatchInlineSnapshot(`ab`);
    });
  });

  describe('STRING GROUP SYMBOL INTERPRETATION', () => {
    // Note: \operatorname{...} is parsed by the symbol body parser
    // (parseSymbolBody / parseSymbolToken in parse-symbol.ts), which maps
    // LaTeX commands to MathJSON symbol names (e.g. \alpha → 'alpha').
    // The parseStringGroupContent() method (in parse.ts) handles string
    // groups for other contexts like \begin/\end environment names, where
    // it now substitutes known symbols with their Unicode characters.

    test('Greek letters in operatorname produce MathJSON symbol names', () => {
      // \operatorname uses parseSymbolBody, which maps to symbol names
      expect(parse('\\operatorname{\\alpha}')).toMatchInlineSnapshot(`alpha`);
      expect(parse('\\operatorname{\\beta}')).toMatchInlineSnapshot(`beta`);
      expect(parse('\\operatorname{\\gamma}')).toMatchInlineSnapshot(`gamma`);
      expect(parse('\\operatorname{\\theta}')).toMatchInlineSnapshot(`theta`);
      expect(parse('\\operatorname{\\omega}')).toMatchInlineSnapshot(`omega`);
    });

    test('Uppercase Greek in operatorname', () => {
      expect(parse('\\operatorname{\\Gamma}')).toMatchInlineSnapshot(`Gamma`);
      expect(parse('\\operatorname{\\Delta}')).toMatchInlineSnapshot(`Delta`);
      expect(parse('\\operatorname{\\Omega}')).toMatchInlineSnapshot(`Omega`);
    });

    test('Greek letter mixed with ASCII in operatorname', () => {
      expect(parse('\\operatorname{f\\beta}')).toMatchInlineSnapshot(`fbeta`);
    });

    test('Multiple Greek letters in operatorname', () => {
      expect(parse('\\operatorname{\\alpha\\beta}')).toMatchInlineSnapshot(
        `alphabeta`
      );
    });

    test('Variant Greek letters in operatorname', () => {
      expect(parse('\\operatorname{\\varepsilon}')).toMatchInlineSnapshot(
        `epsilonSymbol`
      );
      expect(parse('\\operatorname{\\vartheta}')).toMatchInlineSnapshot(
        `thetaSymbol`
      );
      expect(parse('\\operatorname{\\varphi}')).toMatchInlineSnapshot(
        `phiLetter`
      );
    });

    test('Non-Greek symbols in operatorname', () => {
      expect(parse('\\operatorname{\\aleph}')).toMatchInlineSnapshot(`aleph`);
      expect(parse('\\operatorname{\\ell}')).toMatchInlineSnapshot(`ell`);
      expect(parse('\\operatorname{\\hbar}')).toMatchInlineSnapshot(`hBar`);
    });

    test('\\begin/\\end with Greek symbol in name matches consistently', () => {
      // parseStringGroupContent converts \alpha to 'α' for environment names.
      // An unknown environment is silently consumed; the key is that
      // \begin and \end names match so no 'unbalanced-environment' error.
      const expr = parse('\\begin{\\alpha}x\\end{\\alpha}');
      // Unknown environment — content is discarded, but the \begin and \end
      // names match (both normalize to 'α'), so this is an `unknown-environment`
      // error, not `unbalanced-environment`. (`expr` is an Expression, so
      // assert against its serialized form, not the expression itself.)
      expect(expr.toString()).not.toContain('unbalanced-environment');
    });
  });
});

describe('Spelled-out-digit symbol prefix (REVIEW.md C2)', () => {
  // The digit lookup in specialName() used `startsWith`, corrupting symbols
  // that merely begin with a digit word (e.g. `tensor` → `\mathrm{10sor}`).
  // It now matches against the whole prefix, like the SYMBOLS branch above it.
  test('symbols beginning with a digit word are not corrupted', () => {
    expect(ce.expr('tensor').toLatex()).toEqual('\\mathrm{tensor}');
    expect(ce.expr('onesie').toLatex()).toEqual('\\mathrm{onesie}');
    expect(ce.expr('twofold').toLatex()).toEqual('\\mathrm{twofold}');
    expect(ce.expr('sixty').toLatex()).toEqual('\\mathrm{sixty}');
  });

  test('a symbol that IS a spelled-out digit still maps to the digit', () => {
    expect(ce.expr('one').toLatex()).toEqual('1');
  });
});

// REVIEW.md C5: a `\mathrm{...}` whose body fails to parse coerced the `null`
// body to the string "null" (`body += null`), so `\mathrm{\vec}` parsed as the
// symbol "null". It now produces an error expression instead.
describe('Prefixed symbol with invalid body (REVIEW.md C5)', () => {
  test('\\mathrm{\\vec} does not parse as the symbol "null"', () => {
    const json = JSON.stringify(parse('\\mathrm{\\vec}').json);
    expect(json).not.toContain('"null"');
    expect(json).toContain('Error');
  });
  test('valid \\mathrm body still parses', () => {
    expect(exprToString(parse('\\mathrm{abc}'))).toBe('abc');
  });
});

describe('ACCENT COMMANDS', () => {
  // Accents/decorations (\hat, \vec, \tilde, \overline, ...) serialize back to
  // brace notation and round-trip, instead of falling back to function-call
  // form (\hat(x)), which did not re-parse to the same expression.
  test('accent commands serialize with braces and round-trip', () => {
    for (const s of [
      '\\hat{x}',
      '\\vec{v}',
      '\\tilde{y}',
      '\\overline{x}',
      '\\underline{x}',
      '\\overrightarrow{AB}',
      '\\overbrace{x}',
    ]) {
      const e = ce.parse(s);
      expect(e.latex).toBe(s);
      expect(JSON.stringify(ce.parse(e.latex).json)).toBe(
        JSON.stringify(e.json)
      );
    }
  });

  test('accent with a subscript round-trips', () => {
    const e = ce.parse('\\hat{x}_0');
    expect(e.latex).toBe('\\hat{x}_{0}');
    expect(JSON.stringify(ce.parse(e.latex).json)).toBe(JSON.stringify(e.json));
  });
});

describe('CAPITAL PI (\\Pi)', () => {
  // `\Pi` (Greek capital letter Π) previously failed to parse
  // ('unexpected-command') because the name `Pi` is already used by the
  // constant π (parsed from `\pi`). It is now bound to the distinct symbol
  // name `CapitalPi`, so it can be used as an ordinary symbol, e.g. for
  // geometry labels like `\Sigma T \parallel \Pi P`.
  test('\\Pi parses as the CapitalPi symbol', () => {
    expect(parse('\\Pi')).toMatchInlineSnapshot(`CapitalPi`);
  });

  test('\\Pi in a geometry expression parses as valid', () => {
    const e = parse('\\Sigma T \\parallel \\Pi P');
    expect(e.isValid).toBe(true);
    expect(JSON.stringify(e.json)).toContain('CapitalPi');
  });

  test('\\Pi round-trips through serialization', () => {
    expect(ce.parse('\\Pi').latex).toBe('\\Pi');
    expect(ce.box('CapitalPi').latex).toBe('\\Pi');
  });

  test('\\pi still parses as the Pi constant', () => {
    expect(JSON.stringify(ce.parse('\\pi').json)).toBe('"Pi"');
  });
});

// CE-2536. The dictionary reads some words as a library operator: `gcd` is
// `GCD`, `max` is `Max`, `mean` is `Mean`. A name that the host declares is
// read as that name. The command (`\gcd`, `\max`) is the library operator in
// every scope.
describe('A DECLARED NAME THAT IS A WORD OF THE LATEX DICTIONARY', () => {
  const read = (engine: ComputeEngine, s: string) => engine.parse(s).json;

  test('a declared function is read as that function', () => {
    const local = new ComputeEngine();
    local.declare('gcd', 'function');
    for (const s of [
      '\\mathrm{gcd}(x, y)',
      '\\operatorname{gcd}(x, y)',
      '\\operatorname{\\mathrm{gcd}}(x, y)',
      '\\mathrm{gcd}\\left(x, y\\right)',
    ])
      expect([s, read(local, s)]).toEqual([s, ['gcd', 'x', 'y']]);
    expect(read(local, '\\operatorname{gcd}(x, y)^2')).toEqual([
      'Power',
      ['gcd', 'x', 'y'],
      2,
    ]);
    // The written form reads back.
    const call = local.box(['gcd', 'x', 'y']);
    expect(call.latex).toBe('\\mathrm{gcd}(x, y)');
    expect(read(local, call.latex)).toEqual(call.json);
    // The command and the name of the library operator are not shadowed.
    for (const s of ['\\gcd(x, y)', '\\mathrm{GCD}(x, y)'])
      expect([s, read(local, s)]).toEqual([s, ['GCD', 'x', 'y']]);
  });

  test('a declared variable is read as that variable', () => {
    const local = new ComputeEngine();
    local.declare('max', 'real');
    local.assign('rank', 3);
    for (const name of ['max', 'rank']) {
      const sum = local.box(['Add', name, 1]);
      expect(sum.latex).toBe(`\\mathrm{${name}}+1`);
      expect(read(local, sum.latex)).toEqual(['Add', name, 1]);
    }
    expect(read(local, '\\max(a, b)')).toEqual(['Max', 'a', 'b']);
  });

  test('before a parenthesis, the word of a declared variable is still the library function', () => {
    const local = new ComputeEngine();
    local.declare('max', 'real');
    local.declare('mean', 'real');
    local.declare('sin', 'real');
    for (const [s, expected] of [
      ['\\mathrm{max}(a, b)', ['Max', 'a', 'b']],
      ['\\mathrm{max}\\left(a, b\\right)', ['Max', 'a', 'b']],
      ['\\operatorname{sin}(x)^2', ['Power', ['Sin', 'x'], 2]],
      ['\\mathrm{sin}+1', ['Add', 'sin', 1]],
      // Every spelling of the parenthesis gives the same reading.
      ['\\operatorname{mean}\\bigl(x\\bigr)', ['Mean', 'x']],
      ['\\operatorname{mean}\\mleft(x\\mright)', ['Mean', 'x']],
      ['\\operatorname{mean}\\lparen x\\rparen', ['Mean', 'x']],
      ['\\operatorname{mean}\\left\\lparen x\\right\\rparen', ['Mean', 'x']],
      ['\\operatorname{mean}\\mathopen{(}x\\mathclose{)}', ['Mean', 'x']],
      // A product is written with a space command or an operator.
      ['\\mathrm{mean}\\,(x)', ['Multiply', 'mean', 'x']],
      ['\\mathrm{mean}\\cdot(x)', ['Multiply', 'mean', 'x']],
    ] as const)
      expect([s, read(local, s)]).toEqual([s, expected]);
    // The LaTeX that the serializer writes for `Mean` reads back.
    const mean = local.box(['Mean', 'x']);
    expect(mean.latex).toBe('\\operatorname{mean}(x)');
    expect(read(local, mean.latex)).toEqual(['Mean', 'x']);
    expect(read(local, '\\mathrm{mean}+1')).toEqual(['Add', 'mean', 1]);
  });

  test('a fact of the resolveSymbol handler is a declaration', () => {
    const local = new ComputeEngine();
    const options = {
      resolveSymbol: (id: string) =>
        id === 'mean' ? { type: 'function' } : undefined,
    };
    expect(local.parse('\\operatorname{mean}(x)', options).json).toEqual([
      'mean',
      'x',
    ]);
    expect(local.parse('\\operatorname{median}(x)', options).json).toEqual([
      'Median',
      'x',
    ]);
  });

  test('a name that was only used is not a declaration', () => {
    const local = new ComputeEngine();
    expect(read(local, '\\mathrm{max}+1')).toEqual(['Max', 1]);
    local.box(['Add', 'max', 1]).evaluate();
    local.box(['lcm', 4, 6]).evaluate();
    expect(read(local, '\\mathrm{max}+1')).toEqual(['Max', 1]);
    expect(read(local, '\\operatorname{lcm}(4, 6)')).toEqual(['LCM', 4, 6]);
  });

  test('a word that the dictionary reads as itself is not shadowed', () => {
    const local = new ComputeEngine();
    // The library declares `GCD` and `Heaviside` in every engine.
    expect(read(local, '\\operatorname{GCD}(12, 18)')).toEqual(['GCD', 12, 18]);
    expect(read(local, '\\operatorname{Heaviside}(x)')).toEqual([
      'Heaviside',
      'x',
    ]);
  });

  test('a keyword keeps its reading', () => {
    const local = new ComputeEngine();
    const before = read(local, 'x \\operatorname{where} x = 1');
    local.declare('where', 'real');
    expect(read(local, 'x \\operatorname{where} x = 1')).toEqual(before);
  });

  test('a declared name takes a subscript as any other name does', () => {
    const local = new ComputeEngine();
    expect(read(local, '\\operatorname{log}_2(8)')).toEqual(['Log', 8, 2]);
    local.declare('log', 'function');
    expect(read(local, '\\operatorname{log}_2(8)')).toEqual(['log_2', 8]);
    expect(read(local, '\\log_2(8)')).toEqual(['Log', 8, 2]);

    // A variable too: the digits of the subscript are kept, as for `speed`.
    const variables = new ComputeEngine();
    for (const name of ['mean', 'mean_01', 'speed', 'speed_01'])
      variables.declare(name, 'real');
    expect(read(variables, '\\mathrm{mean}_{01}')).toBe('mean_01');
    expect(read(variables, '\\mathrm{speed}_{01}')).toBe('speed_01');
    expect(read(variables, '\\mathrm{mean}_{i}+1')).toEqual([
      'Add',
      'mean_i',
      1,
    ]);
    // So the word of a variable before a subscript is not the library
    // function, also when a parenthesis follows the subscript.
    variables.declare('log', 'real');
    expect(read(variables, '\\operatorname{log}_2(8)')).toEqual(['log_2', 8]);
    expect(read(variables, '\\operatorname{log}(8)')).toEqual(['Log', 8]);
    expect(read(variables, '\\log_2(8)')).toEqual(['Log', 8, 2]);
  });

  // The serializer then writes the name of the library operator (CE-4191).
  test('the word form of a library operator is read as the declared function', () => {
    const local = new ComputeEngine();
    local.declare('mean', 'function');
    expect(local.box(['Mean', 'x']).latex).toBe('\\operatorname{Mean}(x)');
    expect(read(local, '\\operatorname{mean}(x)')).toEqual(['mean', 'x']);
  });

  test('an entry that reads the word as its own name is kept', () => {
    // The host declares `double` and gives it a syntax of its own.
    const entry: LatexDictionaryEntry = {
      name: 'double',
      kind: 'function',
      symbolTrigger: 'double',
      parse: (parser) => {
        const arg = parser.parseGroup();
        return arg === null ? null : ['double', arg];
      },
    };
    const local = new ComputeEngine({
      latexSyntax: new LatexSyntax({
        dictionary: [...LATEX_DICTIONARY, entry],
      }),
    });
    local.declare('double', 'function');
    expect(read(local, '\\operatorname{double}{5}')).toEqual(['double', 5]);
  });

  test('an entry of the host is kept when another entry of the word yields', () => {
    // The default dictionary reads `sin` as `Sin`. The host declares its own
    // `sin` and gives it a syntax: only the default entry yields.
    const entry: LatexDictionaryEntry = {
      name: 'sin',
      kind: 'function',
      symbolTrigger: 'sin',
      parse: (parser) => {
        const arg = parser.parseGroup();
        return arg === null ? null : ['sin', arg];
      },
    };
    const local = new ComputeEngine({
      latexSyntax: new LatexSyntax({
        dictionary: [...LATEX_DICTIONARY, entry],
      }),
    });
    local.declare('sin', 'function');
    expect(read(local, '\\operatorname{sin}{5}')).toEqual(['sin', 5]);
    expect(read(local, '\\sin(x)')).toEqual(['Sin', 'x']);
  });
});

// CE-2577
describe('THE WORD stddev', () => {
  test('is the standard deviation, and it is written with that word', () => {
    const local = new ComputeEngine();
    const expr = local.parse('\\operatorname{stddev}([1, 2, 3, 4])');
    expect(expr.json).toEqual(['StandardDeviation', ['List', 1, 2, 3, 4]]);
    expect(expr.evaluate().json).toEqual(['Divide', ['Sqrt', 15], 3]);
    expect(local.parse(expr.latex).json).toEqual(expr.json);
    expect(local.box(['StandardDeviation', 'x']).latex).toBe(
      '\\operatorname{stddev}(x)'
    );
  });
});
