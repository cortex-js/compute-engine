import { operand } from '../../src/math-json/utils';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { ComputeEngine } from '../../src/compute-engine';
import { ComputeEngine as ComputeEngineImpl } from '../../src/compute-engine/index';
import { compile } from '../../src/compile';
import { MathJsonExpression } from '../../src/math-json/types';
import {
  checkEpsil,
  epsilCompletions,
  epsilDebugStatements,
  epsilHover,
  epsilSignatureHelp,
  executeEpsil,
  executeEpsilAsync,
  islandParser,
} from '../../src/epsil';

//
// `$…$` LaTeX islands (Phase 2, Stage C). A `LATEX_ISLAND` token is a primary.
// Its inner LaTeX is parsed by an INJECTED parser (`options.parseLatex`), a
// structural mirror of the engine's `ILatexSyntax` injection — `src/epsil`
// never statically imports `latex-syntax`. The returned MathJSON is spliced in
// raw with its `sourceOffsets` set to the island's Epsil-source range. Absent
// the injection, an island is a `latex-parsing-unavailable` diagnostic.
//

// Recursively drop `sourceOffsets` so structural comparisons are clean.
function bare(e: any): any {
  if (e === null || typeof e !== 'object') return e;
  if (Array.isArray(e)) return e.map(bare);
  if ('fn' in e) return (e.fn as any[]).map(bare);
  if ('num' in e) return Number(e.num);
  if ('sym' in e) return e.sym;
  if ('str' in e) return { str: e.str };
  return e;
}

describe('EPSIL LATEX ISLANDS (stub parser)', () => {
  const stub = {
    parseLatex: (s: string): MathJsonExpression => ['LatexStub', s] as any,
  };

  test('an island is spliced in as a primary', () => {
    const [value] = parseEpsil('$\\frac{1}{2}$', undefined, stub);
    expect(bare(operand(value, 1)!)).toStrictEqual([
      'LatexStub',
      '\\frac{1}{2}',
    ]);
  });

  test('the spliced node carries the island Epsil-source range', () => {
    const source = '$x+1$';
    const [value] = parseEpsil(source, undefined, stub);
    // The whole `$…$` span, including the delimiters.
    expect((operand(value, 1) as any).sourceOffsets).toStrictEqual([
      0,
      source.length,
    ]);
  });

  test('an island composes inside a larger expression', () => {
    const [value] = parseEpsil('2 * $\\pi$', undefined, stub);
    expect(bare(operand(value, 1)!)).toStrictEqual([
      'Multiply',
      2,
      ['LatexStub', '\\pi'],
    ]);
  });

  test('no diagnostics for a well-formed island', () => {
    const [, diags] = parseEpsil('$a$', undefined, stub);
    expect(diags).toHaveLength(0);
  });

  test('an unterminated island surfaces the lexer diagnostic', () => {
    const [, diags] = parseEpsil('$a+1', undefined, stub);
    expect(diags.length).toBeGreaterThan(0);
    expect(diags[0].message[0]).toBe(
      'string-literal-closing-delimiter-expected'
    );
  });
});

describe('EPSIL LATEX ISLANDS (no injection)', () => {
  test('an island without an injected parser is a diagnostic', () => {
    const [, diags] = parseEpsil('$\\frac{1}{2}$');
    expect(diags).toHaveLength(1);
    expect(diags[0].message[0]).toBe('latex-parsing-unavailable');
  });
});

describe('EPSIL LATEX ISLANDS (real engine)', () => {
  test('wires the real engine as the injected LaTeX parser', () => {
    const ce = new ComputeEngine();
    const parseLatex = (s: string): MathJsonExpression =>
      ce.parse(s, { canonical: false }).json as MathJsonExpression;

    const [value, diags] = parseEpsil('2 * $\\frac{1}{2}$', undefined, {
      parseLatex,
    });
    expect(diags).toHaveLength(0);
    expect(bare(operand(value, 1)!)).toStrictEqual([
      'Multiply',
      2,
      ['Divide', 1, 2],
    ]);
  });
});

describe('EPSIL LATEX ISLANDS (the LaTeX syntax of the engine)', () => {
  const source = 'const b = $\\sqrt5$\nconst c = $\\frac{1}{2}$ + 1\nb^2 + c';

  test('checkEpsil and executeEpsil read an island with ce.latexSyntax', () => {
    const ce = new ComputeEngine();
    expect(checkEpsil(ce, source).diagnostics).toEqual([]);
    const result = executeEpsil(ce, source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe('13/2');
  });

  test('executeEpsilAsync reads an island with ce.latexSyntax', async () => {
    const ce = new ComputeEngine();
    const result = await executeEpsilAsync(ce, source);
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe('13/2');
  });

  test('the island uses the engine-wide LaTeX options', () => {
    const ce = new ComputeEngine();
    ce.latexOptions = { ...ce.latexOptions, decimalSeparator: '{,}' };
    const result = executeEpsil(ce, '$1{,}5$ * 2');
    expect(result.diagnostics).toEqual([]);
    expect(result.value.toString()).toBe('3');
  });

  test('the island knows the functions of the engine', () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    // `ce.latexSyntax.parse('f(x)')` alone gives a product of `f` and `(x)`.
    expect(islandParser(ce)!('f(x)')).toEqual(['f', 'x']);
    // The raw parse declares nothing on the engine.
    expect(ce.lookupDefinition('x')).toBeUndefined();
  });

  // CE-4218
  test.each([
    ['let θ = 0.5\n$2\\theta$', ['InvisibleOperator', 2, 'θ']],
    [
      'let sigma = 2\nlet A = 5\n$\\sigma A (2+1)$',
      ['InvisibleOperator', 'sigma', 'A', ['Delimiter', ['Add', 2, 1]]],
    ],
  ])(
    'parseEpsil with islandParser(ce) knows the names of %j',
    (source, island) => {
      const parseLatex = islandParser(new ComputeEngine());
      const [program, diagnostics] = parseEpsil(source, undefined, {
        parseLatex,
      });
      expect(diagnostics).toEqual([]);
      expect(bare(program).at(-1)).toEqual(island);
    }
  );

  test('parseEpsil with islandParser(ce) uses the base of a bare \\log', () => {
    const ce = new ComputeEngine();
    const tree = () =>
      bare(
        parseEpsil('$\\log 100$', undefined, {
          parseLatex: islandParser(ce),
        })[0]
      ).at(-1);
    const base10 = tree();
    ce.latexOptions = { ...ce.latexOptions, bareLogBase: 'e' };
    expect(tree()).not.toEqual(base10);
    expect(tree()).toEqual(['Ln', 100]);
  });

  test('an island cannot replace a library function', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, '$\\sin(x) \\coloneq 5$\n$\\sin(0)$');
    expect(result.value.toString()).toBe('0');
    expect(ce.box(['Sin', 0]).evaluate().toString()).toBe('0');
  });

  test('an injected parseLatex wins over the engine', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(ce, '$x$ + 1', { parseLatex: () => 41 });
    expect(result.value.toString()).toBe('42');
  });

  test('the editor functions read an island with the engine or with parseLatex', () => {
    const real = new ComputeEngine().latexSyntax!;
    const seen: string[] = [];
    const syntax = {
      parse: (latex: string, options?: any) => {
        seen.push(latex);
        return real.parse(latex, options);
      },
      serialize: (expr: MathJsonExpression) => real.serialize(expr),
    };
    const ce = new ComputeEngine({ latexSyntax: syntax });
    const text = 'let a = $\\sqrt{2}$\nmax(a, ';
    epsilDebugStatements(ce, text);
    epsilCompletions(ce, text, text.length);
    epsilSignatureHelp(ce, text, text.length);
    epsilHover(ce, text, 4);
    expect(seen.length).toBeGreaterThanOrEqual(4);
    expect(seen.every((latex) => latex === '\\sqrt{2}')).toBe(true);

    seen.length = 0;
    const injected: string[] = [];
    const parseLatex = (latex: string): MathJsonExpression => {
      injected.push(latex);
      return 2;
    };
    epsilDebugStatements(ce, text, { parseLatex });
    epsilCompletions(ce, text, text.length, { parseLatex });
    epsilSignatureHelp(ce, text, text.length, { parseLatex });
    epsilHover(ce, text, 4, { parseLatex });
    expect(seen).toEqual([]);
    expect(injected.length).toBeGreaterThanOrEqual(4);
  });

  // CE-3704
  describe('a variable of the program before a parenthesis', () => {
    const run = (source: string, ce = new ComputeEngine()): string => {
      const { value, diagnostics } = executeEpsil(ce, source);
      expect(diagnostics).toEqual([]);
      return value.toString();
    };

    test('a number is a factor', () => {
      const source = 'let A = 2\nlet sigma = 5\n$\\sigma A (2+1)$';
      expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual([]);
      expect(run(source)).toBe('30');
      expect(
        run(
          'let A = 2\nlet T = 3\nlet T_0 = 2\nlet sigma = 5\n$\\sigma A (T^4 - T_0^4)$'
        )
      ).toBe('650');
      // A power applies to the parenthesis, not to the product.
      expect(run('let A = 2\n$A(2+1)^2$')).toBe('18');
      // `N` and `D` are also functions of the library.
      expect(run('let N = 5\n$N(2+1)$')).toBe('15');
    });

    test('a function is called', () => {
      expect(run('let F = (x) => x + 1\n$2F(2)^2$')).toBe('18');
      expect(run('let F: any = (x) => x + 1\n$F(2)$')).toBe('3');
      expect(run('function F(x) { x + 1 }\n$2F(2)^2$')).toBe('18');
      expect(run('function h(F) { $F(3)$ }\nh((x) => x^2)')).toBe('9');
    });

    test('a value that can hold a function is called, and groups as a call', () => {
      const F = 'let F = (x) => x\n';
      expect(run(F + '$-F(3)^2$')).toBe('-9');
      expect(run('let F = (x) => [x, 2]\n$F(3)[1]$')).toBe('3');
      expect(run('let F = (x) => x > 1\n$\\neg F(3)$')).toBe('False');
      expect(run('function h(F) { $-F(3)$ }\nh((x) => x)')).toBe('-3');
      // The program does not show that these values are not functions.
      const call = '((x) => x + 1)';
      expect(run(`function h(F) { let B = F; $B(2)$ }\nh${call}`)).toBe('3');
      expect(
        run('function h(fs) { [$F(2)$ for F in fs] }\nh([(x) => x + 1])')
      ).toBe('[3]');
      expect(run('let d = [(x) => x + 1, 5]\nlet G = d[1]\n$2G(2)^2$')).toBe(
        '18'
      );
      for (const type of ['any', 'unknown', 'expression'])
        expect(run(`let F: ${type} = (x) => x + 1\n$F(2)$`)).toBe('3');
      // The initializer of a local reads the outer name.
      expect(
        run(
          'let F: any = (x) => x + 1\nfunction h() { let F = $F(2)$; F }\nh()'
        )
      ).toBe('3');
      // A function literal reads the name that its own statement declares.
      expect(
        run(
          'let F = 2\nfunction h() { let F = (n) => if n <= 0 { 0 } else { $F(n-1)$ }; F(3) }\nh()'
        )
      ).toBe('0');
    });

    // CE-4067
    describe('a lowercase variable with a type wider than a function type', () => {
      const f = 'let f: any = (x) => x + 1\n';

      test('is called when it holds a function', () => {
        expect(run('let f: any = (x) => x + 1\n$f(2)$')).toBe('3');
        for (const type of ['unknown', 'expression'])
          expect(run(`let f: ${type} = (x) => x + 1\n$f(2)$`)).toBe('3');
        expect(run('const f: any = (x) => x + 1\n$f(2)$')).toBe('3');
        expect(run('let f: any = () => 7\n$f()$')).toBe('7');
      });

      test('in a product, a power, a sum and its own argument', () => {
        expect(run(`${f}$2f(2)^2$`)).toBe('18');
        expect(run(`${f}$(f)(2)$`)).toBe('3');
        expect(run(`${f}$1 + f(2)$`)).toBe('4');
        expect(run(`${f}$f(f(2))$`)).toBe('4');
        expect(run(`${f}let k: any = 3\n$k f(2) + k(f(1))$`)).toBe('15');
      });

      test('when the initial value is not a function literal', () => {
        expect(run('function h(x) { x + 1 }\nlet f: any = h\n$f(2)$')).toBe(
          '3'
        );
        expect(
          run('function mk(n) { (x) => x + n }\nlet f: any = mk(1)\n$f(2)$')
        ).toBe('3');
        expect(run('let f: any = Sin\n$f(0)$')).toBe('0');
      });

      test('in a function that is before or after it, and as a local', () => {
        expect(run(`function g(t) { $f(t)$ }\n${f}g(2)`)).toBe('3');
        expect(run(`do {\n${f}$f(2)$\n}`)).toBe('3');
        expect(run(`function g(t) {\n${f}$2f(t)$\n}\n[g(1), g(2)]`)).toBe(
          '[4,6]'
        );
        // The function calls itself.
        expect(
          run(
            'let f: any = (n) => if n <= 0 { 0 } else { n + $f(n-1)$ }\n$f(3)$'
          )
        ).toBe('6');
      });

      test('in a function, when the initial value is not a literal', () => {
        const g = 'function g(t) { $f(t)$ }\n';
        const mk = 'function mk(n) { (x) => x + n }\n';
        expect(run(`${mk}let f: any = mk(1)\n${g}g(2)`)).toBe('3');
        expect(run(`${mk}${g}let f: any = mk(1)\ng(2)`)).toBe('3');
        expect(run(`${mk}const f: any = mk(1)\n${g}g(2)`)).toBe('3');
        expect(run(`function h(x) { x + 1 }\n${g}let f: any = h\ng(2)`)).toBe(
          '3'
        );
        expect(run(`${g}let f: any = Sin\ng(0)`)).toBe('0');
      });

      test('a function follows each assignment of its program', () => {
        expect(
          run(
            'let f: any = 3\nfunction g(t) { $f(t)$ }\nlet a = g(2)\nf = (x) => x + 1\nlet b = g(2)\nf = 5\n[a, b, g(2)]'
          )
        ).toBe('[6,3,10]');
        expect(
          run(
            'let f: any = 3\nlet h = (t) => $f(t)$\nlet a = h(2)\nf = (x) => x + 1\n[a, h(2)]'
          )
        ).toBe('[6,3]');
        // A constant function follows too, and stays a constant.
        const ce = new ComputeEngine();
        run('let f: any = 3\nconst h = (t) => $f(t)$', ce);
        run('f = (x) => x + 1', ce);
        expect(run('h(2)', ce)).toBe('3');
        expect(executeEpsil(ce, 'h = 4').value.toString()).toContain(
          'constant-assignment'
        );
      });

      test('a variable that is a number first, then a function', () => {
        for (const first of ['let f: any = 3', 'let f: any']) {
          const ce = new ComputeEngine();
          run(`${first}\nfunction g(t) { $f(t)$ }`, ce);
          run('f = (x) => x + 10', ce);
          expect(run('g(2)', ce)).toBe('12');
        }
      });

      test('a function that calls itself, assigned to a declared variable', () => {
        const assign = 'f = (n) => if n <= 0 { 0 } else { n + $f(n-1)$ }\n';
        for (const type of ['any', 'unknown'])
          for (const value of ['', ' = 0']) {
            const first = `let f: ${type}${value}\n`;
            expect(run(`${first}${assign}f(3)`)).toBe('6');
            const ce = new ComputeEngine();
            run(first, ce);
            run(assign, ce);
            expect(run('f(3)', ce)).toBe('6');
          }
      });

      test('a removed value is not a function', () => {
        const ce = new ComputeEngine();
        run(f, ce);
        ce.assign('f', undefined);
        ce.assign('f', 3);
        expect(run('$f(2)$', ce)).toBe('6');
        ce.assign('f', undefined);
        expect(
          ce.box(['InvisibleOperator', 'f', ['Delimiter', 2]]).operator
        ).toBe('Multiply');
      });

      test('is a factor when it holds a number', () => {
        expect(run('let k: any = 3\n$k(2)$')).toBe('6');
        expect(run(`${f}f = 3\n$f(2)$`)).toBe('6');
      });

      test('a parameter, a local or an index of the same name hides it', () => {
        expect(run(`${f}function g(f: any) { $f(2)$ }\ng(5)`)).toBe('10');
        expect(run(`${f}function g(f: number) { $f(2)$ }\ng(5)`)).toBe('10');
        expect(run(`${f}function g() { let f: any = 5; $f(2)$ }\ng()`)).toBe(
          '10'
        );
        expect(run(`${f}$\\sum_{f=1}^{3} f(2)$`)).toBe('12');
      });

      test('follows its value in the next programs of a session', () => {
        const ce = new ComputeEngine();
        run(`${f}function g(t) { $f(t)$ }`, ce);
        const values = () => [run('$f(2)$', ce), run('g(2)', ce)];
        expect(values()).toEqual(['3', '3']);
        run('f = 3', ce);
        expect(values()).toEqual(['6', '6']);
        run('f = (x) => x + 10', ce);
        expect(values()).toEqual(['12', '12']);
      });
    });

    // CE-4189
    describe('a name of type `any` whose value only the evaluation tells', () => {
      const inc = '(x) => x + 1';
      const square = '(x) => x^2';
      /** The value of `body` for the parameter `f`, with a function and with
       * a number. */
      const both = (body: string, fn: string, n: string, type = 'any') =>
        run(`function g(f: ${type}) { ${body} }\n[g(${fn}), g(${n})]`);

      test('a parameter that receives a function', () => {
        expect(run('function g(f: any) { $f(2)$ }\ng((x) => x + 1)')).toBe('3');
      });

      test('a variable that changes from a number to a function', () => {
        expect(run('let k: any = 3\nk = (x) => x + 1\n$k(2)$')).toBe('3');
        expect(run('let k: any = 3\nk = 4\n$k(2)$')).toBe('8');
      });

      test('a variable of an earlier program that the program changes', () => {
        const ce = new ComputeEngine();
        run('let f: any = (x) => x + 1', ce);
        expect(run('f = 3\n$f(2)$', ce)).toBe('6');
        expect(run(`f = ${inc}\n$f(2)$`, ce)).toBe('3');
      });

      test('a closure that calls itself by the name of its variable', () => {
        expect(
          run(
            'function mk(n) { (x) => if x <= 0 { n } else { x + $f(x-1)$ } }\nlet f: any = mk(1)\nf(3)'
          )
        ).toBe('7');
        expect(
          run(
            'let f: any = 0\ndo { let c = 10; f = (n) => if n <= 0 { c } else { 1 + $f(n-1)$ } }\nf(3)'
          )
        ).toBe('13');
      });

      test('a closure follows a later program', () => {
        const ce = new ComputeEngine();
        run(
          `let f: any = ${inc}\nfunction mk(n) { (x) => $f(x)$ + n }\nlet h = mk(10)`,
          ce
        );
        expect(run('h(1)', ce)).toBe('12');
        run('f = 3', ce);
        expect(run('h(1)', ce)).toBe('13');
      });

      test('a function literal that follows the write', () => {
        for (const h of ['let h = (t) => $f(t)$', 'function h(t) { $f(t)$ }']) {
          expect(run(`let f: any = 3\nf = ${inc}\n${h}\nh(5)`)).toBe('6');
          expect(run(`let f: any = ${inc}\nf = 3\n${h}\nh(5)`)).toBe('15');
          expect(run(`let f: any = 3\n${h}\nf = ${inc}\nh(5)`)).toBe('6');
        }
      });

      test('a function literal in a list or a dictionary', () => {
        const session = (...programs: string[]) => {
          const ce = new ComputeEngine();
          return programs.map((source) => run(source, ce)).at(-1);
        };
        expect(
          session(
            'let f: any = 3',
            'let hs = [(t) => $f(t)$]',
            `f = ${inc}`,
            'hs[1](5)'
          )
        ).toBe('6');
        expect(
          session(
            `let f: any = ${inc}`,
            'let d = {"run": (t) => $f(t)$}',
            'f = 3',
            'd["run"](5)'
          )
        ).toBe('15');
      });

      test('a function assigned by the call of another function', () => {
        expect(
          run(`let f: any = 3\nfunction s() scope { f = ${inc} }\ns()\n$f(2)$`)
        ).toBe('3');
      });

      test('the element of a list of functions and numbers', () => {
        expect(
          run(`let fs: list<any> = [Sin, 3, ${inc}]\n[$f(0)$ for f in fs]`)
        ).toBe('[0,0,1]');
      });

      test('the types `expression` and `any`, and a name in parentheses', () => {
        expect(both('$f(2)$', inc, '3', 'expression')).toBe('[3,6]');
        expect(both('$(f)(2)$', inc, '3')).toBe('[3,6]');
        expect(both('$f(2)$', 'Sqrt', 'a')).toBe('[sqrt(2),2a]');
      });

      test('a power and a factorial apply to the call or to the factor', () => {
        expect(both('$f(2)^2$', inc, '3')).toBe('[9,12]');
        expect(both('$3f(2)^2$', inc, '3')).toBe('[27,36]');
        expect(both('$f(2)!$', inc, '3')).toBe('[6,6]');
        expect(both('$f(3)!^2$', inc, '4')).toBe('[576,144]');
      });

      test('a nested call, a sum of calls, no argument and a list', () => {
        expect(both('$f(f(2))$', inc, '3')).toBe('[4,18]');
        expect(both('$1 + f(2)f(3)$', inc, '3')).toBe('[13,55]');
        expect(both('$f([1,2])$', inc, '3')).toBe('[[2,3],[3,6]]');
        expect(run('function g(f: any) { $f()$ }\ng(() => 5)')).toBe('5');
      });

      test('the operand of a calculus operator', () => {
        expect(both('D($f(x)$, x)', square, '3')).toBe('[2x,3]');
        expect(both('$\\frac{d}{dx} f(x)$', square, '3')).toBe('[2x,3]');
        expect(both('Integrate($f(x)$, (x, 0, 1))', square, '3')).toBe(
          '[1/3,3/2]'
        );
        expect(both('Limit($f(x)$, x, 2)', square, '3')).toBe('[4,6]');
        expect(both('$\\sum_{n=1}^{3} f(n)$', square, '3')).toBe('[14,18]');
        const f = `let f: any = 3\nf = ${square}\n`;
        expect(run(`${f}D($f(x)$, x)`)).toBe('2x');
        expect(run(`${f}Integrate($f(x)$, x)`)).toBe('1/3 * x^3');
        expect(run(`${f}Solve($f(x) = 9$, x)`)).toBe('[3,-3]');
      });

      test('a formula operator reads the bodies of the functions', () => {
        const ce = new ComputeEngine();
        run('let a: any = 3', ce);
        run('let h = (x) => $a(x)$', ce);
        const formulas =
          "[D(h(x), x), D(h, x), Integrate(h(x), (x, 0, 1)), $h'(2)$, Limit(h(x), x, 2), Factor(h(x) + 3), Expand(h(x + 1)), $\\sum_{n=1}^{3} h(n)$]";
        expect(run(formulas, ce)).toBe('[3,3,3/2,3,6,3(x + 1),3x + 3,18]');
        run(`a = ${square}`, ce);
        expect(run(formulas, ce)).toBe(
          '[2x,2x,1/3,4,4,x^2 + 3,x^2 + 2x + 1,14]'
        );
      });

      test('a formula operator gives its variable to an `any` parameter', () => {
        const g = 'function g(a: any) { $a(2)$ }\n';
        expect(
          run(
            `${g}[D(g(x), x), Integrate(g(x), x), Solve(g(x) == 6, x), Factor(g(x) + 2), Cancel(g(x)/x), PolynomialDegree(g(x), x)]`
          )
        ).toBe('[2,x^2,[3],2(x + 1),2,1]');
        expect(
          run(`${g}[DSolve($y'(x) = g(x)$, y, x), $\\sum_{n=1}^{3} g(n)$]`)
        ).toBe('[[y(x) == x^2 + ArbitraryConstant(1)],12]');
      });

      test('a formula operator gives the variables of a body their values', () => {
        const formulas =
          "[D(h(x), x), D(h, x), $h'(2)$, $h''(2)$, Integrate(h(x), (x, 0, 1)), Solve(h(x) = 8, x)[1]]";
        const f = (value: string) =>
          `let a: any = 3\na = ${value}\nlet h = (x) => $a(x)$\n${formulas}`;
        expect(run(f('4'))).toBe('[4,4,4,0,2,2]');
        expect(run(f('(x) => x^3'))).toBe('[3x^2,3x^2,12,12,1/4,2]');
        expect(
          run(
            "let a: any = 3\na = 5\nfunction mk(n) { (x) => $a(x)$ + n*x }\nlet h = mk(1)\n[$h'(2)$, D(h(x), x)]"
          )
        ).toBe('[6,6]');
      });

      test('a local that gets only numbers leaves the function pure', () => {
        const { value, diagnostics } = executeEpsil(
          new ComputeEngine(),
          'function t() pure { let f: any = 3; f = 4; $f(2)$ }\nt()'
        );
        expect(value.toString()).toBe('8');
        expect(diagnostics).toEqual([]);
      });

      test('a value computed before a later write keeps its reading', () => {
        expect(
          run(
            'let f: any = (n) => if n <= 0 { 0 } else { n + $f(n-1)$ }\nlet a = f(3)\nf = 3\n[a, $f(2)$]'
          )
        ).toBe('[6,6]');
        expect(
          run(
            `let a: any = 3\nfunction g(x) { $a(x)$ }\nfunction w() scope { a = ${square} }\nlet b = g(3)\nw()\n[b, g(3), $a(3)$, D(g(x), x)]`
          )
        ).toBe('[9,9,9,2x]');
      });

      test('a head that reads the index of a sum', () => {
        const source =
          'function pick(n) -> any { if n > 1 { (x) => x + 1 } else { 3 } }\nlet h = (g: any, x) => $g(x)$\n';
        expect(
          run(
            `${source}[Sum(h(pick(i), 5), (i, 1, 3)), Product(h(pick(i), 5), (i, 1, 3)), Sum(map((i) => h(pick(i), 5), [1, 2, 3]))]`
          )
        ).toBe('[27,540,27]');
        expect(
          run(
            'let fs: list<any> = [(x) => x + 1, 4]\nlet h = (g: any, x) => $g(x)$\nSum(h(fs[i], 3), (i, 1, 2))'
          )
        ).toBe('16');
      });

      test('a computed head is evaluated once, before the decision', async () => {
        const ce = new ComputeEngine();
        let calls = 0;
        ce.declare('pick', {
          signature: '(any) -> any',
          evaluate: ([x]) => {
            calls += 1;
            return x;
          },
        });
        // The type of the head can be a union, and the head can have effects.
        ce.declare('draw', {
          signature: '(any) random -> function | integer',
          evaluate: ([x]) => x,
        });
        const pair = (head: any) =>
          ce.box(['CallOrMultiply', ['pick', head], 2]);
        const fn = ['Function', ['Add', 't', 1], 't'];
        expect(pair(fn).evaluate().toString()).toBe('3');
        expect(pair(3).evaluate().toString()).toBe('6');
        expect(calls).toBe(2);
        expect((await pair(fn).evaluateAsync()).toString()).toBe('3');
        expect(calls).toBe(3);
        const drawn = (head: any) => ['CallOrMultiply', ['draw', head], 2];
        expect(ce.box(drawn(fn)).evaluate().toString()).toBe('3');
        expect(ce.box(drawn(3)).evaluate().toString()).toBe('6');
        const total = ce.box(['Sum', ['List', drawn(fn), drawn(3)]]);
        expect(total.evaluate().toString()).toBe('9');
      });

      test('the effects are those of the call', () => {
        const f = 'let f: any = 3\nf = (x) => Random() + x\n';
        expect(run(`${f}Length(Unique([$f(0)$ for i in 1..3]))`)).toBe('3');
        const ce = new ComputeEngine();
        run(`${f}let h = (t) => $f(t)$`, ce);
        expect(ce.box(['h', 1]).isPure).toBe(false);
      });

      test('the asynchronous evaluation gives the same value', async () => {
        for (const [source, value] of [
          [`function g(f: any) { $f(2)$ }\ng(${inc})`, '3'],
          [`function g(f: any) { D($f(x)$, x) }\ng(${square})`, '2x'],
        ]) {
          const result = await executeEpsilAsync(new ComputeEngine(), source);
          expect(result.value.toString()).toBe(value);
        }
      });

      test('the LaTeX is the one of the juxtaposition', () => {
        const ce = new ComputeEngine();
        const latex = (...postfixes: any[]) =>
          ce.box(['CallOrMultiply', 'f', 'x', ...postfixes]).latex;
        expect(latex()).toBe('f(x)');
        expect(latex(2)).toBe('f(x)^2');
        expect(latex('Factorial', 2)).toBe('f(x)!^2');
      });

      test('the compiled code of a function that reads a variable', () => {
        const ce = new ComputeEngine();
        ce.declare('x', 'real');
        run(
          `let k: any = 3\nk = ${inc}\nlet w: any = 3\nw = 4\nfunction p(t: real) { $k(t)$ }\nfunction q(t: real) { $w(t)$ }\nfunction r(f: any) { $f(2)$ }`,
          ce
        );
        const value = (name: string, arg: any = 'x') =>
          (compile(ce.box([name, arg]), { fallback: false }) as any).run({
            x: 2,
          });
        expect(value('p')).toBe(3);
        expect(value('q')).toBe(8);
        expect(value('r')).toBe(4);
        // The value of the parameter is a function: the compilation declines.
        expect(() => value('r', ['Function', ['Add', 't', 1], 't'])).toThrow(
          'Could not compile'
        );
      });
    });

    test('a value computed from data is a factor', () => {
      expect(run('let A = 1\nA = A + 1\n$-A(3)$')).toBe('-6');
      expect(run('let A = sqrt(4)\n$A(3)$')).toBe('6');
      expect(run('let xs = [1, 2]\nlet A = xs[2]\n$A(3)$')).toBe('6');
      expect(run('let r = {a: 2}\nlet A = r.a\n$A(3)$')).toBe('6');
      expect(run('function f(r) { pi * r^2 }\nlet A = f(1)\n$A(3)$')).toBe(
        '3pi'
      );
      expect(run('let A = 2\nlet B = $A(3)$\n$B(4)$')).toBe('24');
      expect(run('let f = (x) => x^2\nlet A = f(3)\n$A(2)$')).toBe('18');
      expect(run('let S = [1, 2, 3] |> sum\n$S(2)$')).toBe('12');
      expect(run('let S = mean([1, 2, 3])\n$S(2)$')).toBe('4');
    });

    test('the result of a function is a factor, and the function is called', () => {
      expect(run('function F(x) { x + 1 }\nlet A = F(1)\n$A(2)+F(3)^2$')).toBe(
        '20'
      );
      expect(run('let g = (n) => (x) => x + n\nlet F = g(1)\n$-F(2)$')).toBe(
        '-3'
      );
      expect(
        run(
          'let fs = arrayFrom([(x) => x + 1], "function")\nlet F = fs[1]\n$F(2)^2$'
        )
      ).toBe('9');
    });

    test('a function that a later assignment gives keeps its call', () => {
      // The static type of `F` is a number, so its call is an error: the
      // island must not give a product with a function instead.
      for (const source of [
        'function g(x) { 1 }\ng := (x) => (y) => y + 1\nlet F = g(0)\n$-F(2)^2$',
        'let A = [1, 2]\nA[1] := (x) => x + 1\nlet F = A[1]\n$-F(2)^2$',
      ]) {
        const { diagnostics } = executeEpsil(new ComputeEngine(), source);
        expect(diagnostics.map(({ code }) => code)).toEqual([
          'expected-function',
        ]);
      }
      // An assignment that gives a number changes nothing.
      expect(run('let A = [1, 2]\nA[1] := 5\nlet F = A[1]\n$F(2)$')).toBe('10');
      expect(
        run('function g(x) { 1 }\ng := (x) => x + 1\nlet F = g(2)\n$F(2)^2$')
      ).toBe('12');
    });

    test('a boolean stays a predicate', () => {
      expect(run('let P = x > 0\n$\\forall x, P(x)$')).toBe(
        'ForAll(x, Predicate(P, x))'
      );
    });

    test('a quantity is a factor', () => {
      expect(run('let A = 2 m^2\n$A(3+1)$')).toBe('8 m^2');
      // The product of two quantities has the type `number | quantity`.
      expect(run('let L = 2 m\nlet A = L * L\n$A(3+1)$')).toBe('16 m^2');
      expect(run('let L = 200 cm\nlet A: quantity = L |> m\n$A(3+1)$')).toBe(
        '8 m'
      );
      expect(
        run('function r(q: quantity) { let A = q; $A(3-1)$ }\nr(2 m)')
      ).toBe('4 m');
    });

    test('each form of binding counts', () => {
      expect(run('function h(A: number) { $A(2+1)$ }\nh(4)')).toBe('12');
      expect(run('[$A(2+1)$ for A in [1, 2]]')).toBe('[3,6]');
      expect(run('let (A, B) = (2, 3)\n$A(B+1)$')).toBe('8');
      expect(run('let A = 2\n"v {$A(3)$}"')).toBe('"v 6"');
      // A function body sees a `let` that follows it.
      expect(run('function k() { $A(3)$ }\nlet A = 2\nk()')).toBe('6');
    });

    test('a name that is not bound at the island is a call', () => {
      expect(run('let sigma = 5\n$\\sigma A (2+1)$')).toBe('5A(3)');
      expect(run('function k() { let A = 2; A }\nk()\n$A(3)$')).toBe('A(3)');
    });

    test('a variable shadows a function of the host', () => {
      const ce = new ComputeEngine();
      ce.declare('g', 'function');
      expect(run('let g = 5\n$g(3)$', ce)).toBe('15');
    });

    describe('CE-4193: a subscript on a list or a function of the program', () => {
      // The witnesses of the issue.
      test.each([
        ['let delta = [5,6,7]\n$\\delta_1$', '5'],
        ['function delta(n) { n + 10 }\n$\\delta_1$', '11'],
        ['let x = [5,6,7]\n$x_1$', '5'],
        ['let theta = [5,6,7]\n$\\theta_1$', '5'],
      ])('%j is %s', (program, value) => {
        expect(run(program)).toBe(value);
      });

      test('the values that are indexed', () => {
        expect(run('let x = (5, 6)\n$x_2$')).toBe('6');
        expect(run('let x = "abc"\n$x_1$')).toBe('"a"');
        expect(run('let x: list<number> = [5, 6]\n$x_1$')).toBe('5');
        expect(run('let x = [5, 6]\nlet y = 2x\n$y_1$')).toBe('10');
        expect(run('let x = 1..5\n$x_2$')).toBe('2');
        expect(run('let x = [i^2 for i in 1..3]\n$x_2$')).toBe('4');
        expect(run('let x = sort([3, 1])\n$x_1$')).toBe('1');
        expect(run('let x = $[5,6]$\n$x_1$')).toBe('5');
        expect(run('let x\nx = [5, 6]\n$x_1$')).toBe('5');
        expect(run('function mk() { [7, 8] }\nlet x = mk()\n$x_2$')).toBe('8');
        expect(run('let m = [[1,2],[3,4]]\nlet v = m * [5,6]\n$v_1$')).toBe(
          '17'
        );
        // The type of an island can depend on another island.
        expect(
          run('let m = [[1,2],[3,4]]\nlet theta = $m_2$\n$\\theta_1$')
        ).toBe('3');
      });

      test('an assignment keeps the kind of the variable', () => {
        expect(run('let x = [5, 6]\nx = [7, 8]\n$x_1$')).toBe('7');
        expect(run('let x = [5, 6]\nx = x + 1\n$x_1$')).toBe('6');
        expect(run('let x = [5, 6]\nx += 1\n$x_1$')).toBe('6');
        expect(run('let x = [5, 6]\nx[1] = 9\n$x_1$')).toBe('9');
      });

      test('each form of binding', () => {
        expect(
          run('function h(x: tuple<number, number>) { $x_1 + x_2$ }\nh((3, 4))')
        ).toBe('7');
        expect(run('let (a, b) = ([1, 2], [3, 4])\n$a_1 + b_2$')).toBe('5');
        expect(run('[$p_2$ for p in [[1, 2], [3, 4]]]')).toBe('[2,4]');
        expect(run('function g(y) { $x_1 + y$ }\nlet x = [5, 6]\ng(1)')).toBe(
          '6'
        );
      });

      test('each form of subscript', () => {
        const x = 'let x = [5, 6, 7]\nlet n = 2\n';
        expect(run(`${x}$x_n$`)).toBe('6');
        expect(run(`${x}$x_{n+1}$`)).toBe('7');
        expect(run(`${x}[$x_{1}^2$, $x^2_1$]`)).toBe('[25,25]');
        expect(run(`${x}$x_1(3+1)$`)).toBe('20');
        expect(run(`${x}$\\sum_{i=1}^{3} x_i$`)).toBe('18');
        expect(run('let x = [[1, 2], [3, 4]]\n$x_{1,2}$')).toBe('2');
        expect(run('let foo = [5, 6]\n$\\operatorname{foo}_1$')).toBe('5');
      });

      test('a function, also in a variable and in another function', () => {
        expect(run('let f = (n) => n + 10\n$f_1$')).toBe('11');
        expect(run('let delta = (n) => n + 10\n$\\delta_1$')).toBe('11');
        expect(run('let f: (number) -> number = (n) => n + 10\n$f_1$')).toBe(
          '11'
        );
        expect(
          run('function f(n) { n + 10 }\nfunction g(y) { $f_1 + y$ }\ng(1)')
        ).toBe('12');
        expect(run('let f = n => n + 10\n$\\sum_{n=1}^{3} f_n$')).toBe('36');
        expect(run('function f(n, m) { n + 10m }\n$f_{1,2}$')).toBe('21');
        expect(run('function f(n) { n }\n$f_{\\text{max}}$')).toBe('"f_max"');
      });

      test('a group after a subscript on a function', () => {
        // The value of `f(1)` is a number: the group is a factor.
        const f = 'function f(n) { n + 10 }\n';
        expect(run(`${f}[$f_1(1+1)$, $f(1)(1+1)$]`)).toBe('[22,22]');
        expect(run(`${f}$2f_1(1+1)$`)).toBe('44');
        expect(run(`${f}$f_1(2)(3)$`)).toBe('66');
        expect(run(`${f}$-f_1(2) + 1$`)).toBe('-21');
        expect(run(`${f}let i = 1\n$f_{i+1}(1+1)$`)).toBe('24');
        expect(run('let f = n => n + 10\n$f_1(1+1)$')).toBe('22');
        expect(run('function f(n, m) { n + 10m }\n$f_{1,2}(3)$')).toBe('63');
        expect(
          run(
            'function a(n) { if n < 2 { 1 } else { $a_{n-1}(n+1)$ } }\n[a(1), a(2), a(3)]'
          )
        ).toBe('[1,3,12]');
        // CE-4245: a power belongs to the factor.
        expect(run(`${f}[$f_1(2)^2$, $-f_1(3)!$]`)).toBe('[44,-66]');
        expect(run(`${f}$f_1([[1,2],[3,4]])^T$`)).toBe('[[11,33],[22,44]]');
        expect(run('function P(n) { x => n*x }\n$P_2([[0,1],[0,0]])^T$')).toBe(
          '[[0,0],[2,0]]'
        );
        expect(
          run('function M(n) { [[n,2],[3,4]] }\n$M_1([[0,1],[0,0]])^T$')
        ).toBe('[[2,0],[4,0]]');
        expect(run('function P(n) { x => n*x }\n$-P_2(3)^2$')).toBe('-36');
        expect(run('function P(n, x) { n*x }\n$1 + 2P_2(3)^2$')).toBe('73');
        // It is a function: the group is its argument.
        expect(run('function P(n) { x => n*x }\n$2P_2(3)$')).toBe('12');
        expect(run('function P(n, x) { x^n }\n$P_3(2)$')).toBe('8');
        expect(run('function P(n) { (x, y) => n*x + y }\n$P_2(3, 4)$')).toBe(
          '10'
        );
        expect(
          run(
            'let P: (number) -> (number) -> number = n => (x => n*x)\n$P_2(3)$'
          )
        ).toBe('6');
      });

      test('a name with the subscript wins', () => {
        expect(run('function f(n) { n }\nlet f_null = 9\n$f_{1+1}$')).toBe('2');
        expect(run('let x = [5, 6]\nlet x_1 = 9\n[$x_1$, $x_2$]')).toBe(
          '[9,6]'
        );
        expect(run('let x = [5, 6]\nfunction g(x_1) { $x_1$ }\ng(3)')).toBe(
          '3'
        );
        expect(run('function v(t) { t }\nlet v_0 = 3\n$v_0 + v(2)$')).toBe('5');
        expect(run('let δ = [5, 6]\nlet δ_1 = 9\n$\\delta_1$')).toBe('9');
        expect(run('let x = [5, 6]\nD($x_1^2$, x_1)')).toBe('2 * "x_1"');
      });

      test('a number in the body of the function itself is a part of the name', () => {
        expect(run('function x(t) { $x_0 + 2t$ }\n$x(1) - x_0$')).toBe('2');
        expect(run('function v(t) { $v_0 + 9.8t$ }\nD(v(s), s)')).toBe('9.8');
        expect(run('let x = t => $x_0 + 2t$\nx(2)')).toBe('"x_0" + 4');
        // Also before a parenthesis, a prime and after an exponent.
        expect(run('function x(t) { $-x_0(1+t)$ }\nx(2)')).toBe('-3 * "x_0"');
        expect(run("function x(t) { $x_0' + t$ }\nx(2)")).toBe(
          'Prime("x_0") + 2'
        );
        expect(run('function x(t) { $x^2_0 + t$ }\nx(2)')).toBe('"x_0"^2 + 2');
        expect(run('function x(t) { $x_{12} + t$ }\nx(2)')).toBe('"x_12" + 2');
        // An index that depends on a variable is an argument.
        expect(
          run('function a(n) { if n == 0 { 1 } else { $2a_{n-1}$ } }\na(3)')
        ).toBe('8');
      });

      test('a label is a part of the name', () => {
        for (const label of [
          '{\\text{max}}',
          '\\text{max}',
          '{\\mathrm{max}}',
          '{\\operatorname{max}}',
          '{\\max}',
        ]) {
          expect(run(`let x = [5, 6]\n$x_${label} + x_1$`)).toBe('"x_max" + 5');
          expect(run(`function x(n) { n }\n$x_${label}$`)).toBe('"x_max"');
        }
        // A variable of the program is an index.
        expect(run('let x = [5, 6]\nlet idx = 2\n$x_{\\mathrm{idx}}$')).toBe(
          '6'
        );
        expect(run('let x = [5, 6]\n$x_{\\text{max val}}$')).toBe('"x_maxval"');
        // A label on `y` changes nothing for `x`.
        expect(
          run(
            'let x = [5, 6]\nlet y = [7, 8]\nlet n = 2\n$x_n + y_{\\text{n}}$'
          )
        ).toBe('"y_n" + 6');
      });

      test('the command of a letter is an index, not a label', () => {
        // `Beta`, `Gamma` and `Zeta` are also functions of the library.
        for (const letter of ['beta', 'gamma', 'zeta', 'alpha']) {
          expect(
            run(`let ${letter} = 2\nlet x = [5, 6]\n$x_\\${letter}$`)
          ).toBe('6');
          expect(
            run(`let ${letter} = 2\nfunction f(n) { n + 10 }\n$f_\\${letter}$`)
          ).toBe('12');
        }
        expect(run('let γ = 2\nlet x = [5, 6]\n$x_\\gamma$')).toBe('6');
        expect(run('let x = [5, 6]\n$\\sum_{\\beta=1}^2 x_\\beta$')).toBe('11');
      });

      test('a part of a list or of a tuple', () => {
        expect(run('let x = [5, 6, 7][2..3]\n$x_1$')).toBe('6');
        expect(run('let m = [[1,2],[3,4]]\nlet c = m[1..2, 1]\n$c_2$')).toBe(
          '3'
        );
        expect(run('let (x, n) = ([5, 6], 2)\n$x_1 + n$')).toBe('7');
        expect(run('[$p_1$ for (n, p) in [(1, [5, 6]), (2, [7, 8])]]')).toBe(
          '[5,7]'
        );
        const fs = 'let fs = [n => n + 1, n => n + 2]\n';
        expect(run(`${fs}let g = fs[2]\n$g_1$`)).toBe('3');
        expect(run(`${fs}let i = 2\nlet g = fs[i]\n$g_1$`)).toBe('3');
        expect(
          run(
            `${fs}let c = true\nlet i = if c { [1, 2] } else { 2 }\nlet g = fs[i]\n$g_1$`
          )
        ).toBe('"g_1"');
        // A list of functions is not a function.
        expect(run(`${fs}let g = fs[[1, 2]]\n$g_1$`)).toBe('(n) => n + 1');
      });

      test('a type alias that holds itself', () => {
        const ce = new ComputeEngine();
        run('type alias tree = list<tree>', ce);
        expect(run('let x: tree = [[], [[]]]\n$x_2$', ce)).toBe('[[]]');
      });

      test('a value that gives no meaning to a subscript', () => {
        expect(run('let x = 3\n$x_1$')).toBe('"x_1"');
        expect(run('function h(x) { $x_1$ }\nh([5, 6])')).toBe('"x_1"');
        // The variable of a function hides the list.
        expect(run('let x = [5, 6]\n((x: number) => $x_1$)(3)')).toBe('"x_1"');
        // The norm of a point is a number.
        expect(run('let v = abs((3, 4))\n$v_1$')).toBe('"v_1"');
        expect(run('let delta = 4\n$\\delta_1$')).toBe('0');
      });

      test('a name written with a Greek character', () => {
        expect(run('let δ = [5, 6]\n$\\delta_1$')).toBe('5');
        expect(run('function δ(n) { n + 10 }\n$\\delta_1$')).toBe('11');
        // The list and the function of an earlier program of the session.
        const ce = new ComputeEngine();
        run('let δ = [5, 6]\nlet θ = n => n + 10', ce);
        expect(run('[$\\delta_1$, $\\theta_1$]', ce)).toBe('[5,11]');
      });
    });

    // CE-3706
    describe('a command whose MathJSON name is another word', () => {
      test('reads the variable with the word of the command', () => {
        expect(
          run('let varepsilon = 0.8\n[$\\varepsilon$, $\\varepsilon + 1$]')
        ).toBe('[0.8,1.8]');
        expect(run('function f(varepsilon) { $2\\varepsilon$ }\nf(0.8)')).toBe(
          '1.6'
        );
      });

      test('reads the MathJSON name otherwise', () => {
        expect(run('let epsilonSymbol = 0.8\n$\\varepsilon + x$')).toBe(
          'x + 0.8'
        );
        // The variable of a function is not known outside the function.
        expect(
          run(
            'function k() { let varepsilon = 2; $\\varepsilon$ }\n[k(), $\\varepsilon$]'
          )
        ).toBe('[2,varepsilon]');
      });

      test.each([
        'vartheta',
        'varkappa',
        'varpi',
        'varrho',
        'varsigma',
        'hbar',
        'gamma',
      ])('\\%s', (word) => {
        expect(run(`let ${word} = 0.8\n$\\${word} + 1$`)).toBe('1.8');
      });

      test('each form of binding, and a subscript', () => {
        expect(run('let varepsilon_r = 2\n$3\\varepsilon_r$')).toBe('6');
        expect(run('let varepsilon_r = 2\n$\\varepsilon_{r}^2$')).toBe('4');
        expect(run('let x_varepsilon = 2\n$x_{\\varepsilon}$')).toBe('2');
        expect(run('[$\\varepsilon^2$ for varepsilon in 1..3]')).toBe(
          '[1,4,9]'
        );
        expect(run('function gamma(x) { x + 1 }\n$\\gamma(3)$')).toBe('4');
        expect(run('let varepsilon = 2\n$\\varepsilon(3+1)$')).toBe('8');
        // The variable of an earlier program of the session.
        const ce = new ComputeEngine();
        run('let varepsilon = 0.8', ce);
        expect(run('$2\\varepsilon$', ce)).toBe('1.6');
      });

      test('a subscript with no braces, and the braces of a constant', () => {
        expect(run('let x_varepsilon = 2\n$x_\\varepsilon + 1$')).toBe('3');
        expect(run('let varepsilon_0 = 2\n$3\\varepsilon_{0}$')).toBe('6');
      });

      test('the name written in letters is kept', () => {
        expect(
          run('let hBar = 4\nlet hbar = 3\n$\\operatorname{hBar} + \\hbar$')
        ).toBe('7');
        expect(
          run('let varepsilon = 2\n$\\varepsilon + \\operatorname{varepsilon}$')
        ).toBe('4');
      });

      test('a function that the program defines is called', () => {
        expect(run('function gamma(x) { x }\n$-\\gamma(3)^2$')).toBe('-9');
        expect(run('function sigma(x) { x + 1 }\n$-\\sigma(3)$')).toBe('-4');
        // `\pi` is always the constant.
        expect(run('function pi(x) { x + 1 }\n$2\\pi(3)$')).toBe('6pi');
        // A parameter hides the function.
        expect(
          run(
            'function sigma(x) { x + 1 }\nfunction g(sigma) { $-\\sigma(3)$ }\ng(2)'
          )
        ).toBe('-6');
      });

      test('a constant with no variable of its name is not changed', () => {
        expect(run('let x = 2\n$x\\gamma$')).toBe('2 * "EulerGamma"');
      });

      test.each([
        ['let varphi = 0.3\n$\\varphi + 1.0$', '1.3'],
        ['let zeta = 0.1\n$2\\zeta$', '0.2'],
        ['let delta_1 = 4\n$\\delta_1$', '4'],
        ['let gamma_1 = 2\n$\\gamma_1$', '2'],
        ['let varphi_1 = 2\n$\\varphi_1$', '2'],
      ])('CE-4077: %j is %s', (program, value) => {
        expect(run(program)).toBe(value);
      });

      test('CE-4077: other forms of these commands', () => {
        expect(run('let zeta = 0.1\nzeta = 0.2\n$2\\zeta$')).toBe('0.4');
        expect(run('let zeta = 0.1\n$\\zeta(2)$')).toBe('0.2');
        expect(run('function zeta(x) { x + 1 }\n$\\zeta(2)$')).toBe('3');
        expect(run('let f = (varphi) => $\\varphi + 1$\nf(2)')).toBe('3');
        expect(run('let zeta_1 = 3\n$\\zeta^2_1$')).toBe('9');
        expect(run('let pi_1 = 3\n$\\pi_1$')).toBe('3');
        expect(run('let x_gamma = 3\n$x_\\gamma$')).toBe('3');
        // The other subscripts are still Kronecker deltas.
        expect(run('let delta_1 = 4\n$\\delta_1 + \\delta_{22}$')).toBe('5');
        expect(run('let delta = 4\n$\\delta + \\delta_{22}$')).toBe('5');
      });
    });

    // CE-3762
    describe('a name written with a Greek character', () => {
      test('the variable and the parameter', () => {
        const program =
          'let θ = 0.5\nfunction h(t, α) { $\\alpha t^2$ }\n[$\\sin\\theta$, h(3, 2)]';
        const { value } = executeEpsil(new ComputeEngine(), program);
        expect(value.at(1)!.re).toBeCloseTo(Math.sin(0.5), 14);
        expect(value.at(2)!.toString()).toBe('18');
      });

      test('the name with the word of the command, in the same scope', () => {
        expect(run('let θ = 0.5\nlet theta = 7\n[$2\\theta$, θ, theta]')).toBe(
          '[14,0.5,7]'
        );
      });

      test('the innermost of the two names', () => {
        expect(
          run('let theta = 7\nfunction f(θ) { $\\theta + 1$ }\nf(1)')
        ).toBe('2');
        expect(
          run('let θ = 7\nfunction f(theta) { $\\theta + 1$ }\nf(1)')
        ).toBe('2');
        // The initializer reads the parameter, and not the variable that the
        // statement declares.
        expect(
          run('function f(theta) { let θ = $\\theta / 2$; $3\\theta$ }\nf(8)')
        ).toBe('12');
      });

      test('a character with more than one command', () => {
        expect(run('let ε = 2\n[$\\epsilon$, $\\varepsilon$]')).toBe('[2,2]');
        expect(run('let ε = 2\nlet ϵ = 3\n[$\\epsilon$, $\\varepsilon$]')).toBe(
          '[3,2]'
        );
        expect(run('let φ = 2\n$\\phi$')).toBe('2');
        // The other character is read only when no name claims the command.
        expect(run('let ε = 2\nfunction f(ϵ) { $\\varepsilon$ }\nf(3)')).toBe(
          '2'
        );
        expect(
          run('let varepsilon = 2\nfunction f(ϵ) { $\\varepsilon$ }\nf(3)')
        ).toBe('2');
        expect(run('let ϕ = 2\nfunction f(φ) { $\\phi$ }\nf(3)')).toBe('3');
        expect(run('let ϕ = 2\nlet φ = 3\n$\\phi$')).toBe('2');
        // The micro sign and the letter mu.
        expect(run('let \u00b5 = 2\n[$\\mu$, $\u00b5$]')).toBe('[2,2]');
        expect(run('let \u03bc = 2\n$\\mu$')).toBe('2');
      });

      test.each([
        ['γ', 'gamma'],
        ['ψ', 'psi'],
        ['ω', 'omega'],
        ['ς', 'varsigma'],
        ['ϑ', 'vartheta'],
        ['Γ', 'Gamma'],
        ['Δ', 'Delta'],
        ['Π', 'Pi'],
        ['Σ', 'Sigma'],
        ['Φ', 'Phi'],
        ['Ω', 'Omega'],
        ['ℏ', 'hbar'],
        ['ℓ', 'ell'],
      ])('%s is \\%s', (letter, word) => {
        expect(run(`let ${letter} = 2\n$\\${word} + 1$`)).toBe('3');
        expect(run(`let ${letter} = 2\n$${letter} + 1$`)).toBe('3');
      });

      test('a subscript', () => {
        expect(
          run('let θ₁ = 2\nlet θ_max = 3\n[$\\theta_1^2$, $\\theta_{max}$]')
        ).toBe('[4,3]');
        expect(
          run(
            'let x_θ = 4\nlet Φ_μ = 5\n[$x_\\theta$, $x_{\\theta}$, $\\Phi_\\mu$]'
          )
        ).toBe('[4,4,5]');
        // The name in letters is kept when the program has another `θ`.
        expect(run('let θ = 1\nlet x_theta = 4\n$x_\\theta$')).toBe('4');
        const ce = new ComputeEngine();
        run('let x_theta = 8', ce);
        expect(run('let θ = 2\n$x_\\theta$', ce)).toBe('8');
        // An index.
        expect(run('let x = [5, 6]\nlet θ = 2\n$x_\\theta$')).toBe('6');
      });

      test('the character in the island', () => {
        expect(run('let θ = 1\nlet theta = 7\n[$θ$, $\\theta$]')).toBe('[1,7]');
        expect(run('let ε = 2\nlet ϵ = 3\n$ε + 10ϵ$')).toBe('32');
        expect(run('let x_θ = 5\n[$x_θ^2$, $x_{θ}$]')).toBe('[25,5]');
        expect(
          run('let θ_ω = 5\n[$θ_ω$, $θ_{ω}$, $θ_\\omega$, $\\theta_ω$]')
        ).toBe('[5,5,5,5]');
        // A text is not a name.
        expect(run('let \u00b5 = 2\n$\\text{\u00b5}$')).toBe('"\u00b5"');
        expect(run('let θ = 2\n$\\text{θ}$')).toBe('"θ"');
        expect(run('let x_θ = 5\n$\\text{x_θ}$')).toBe('"x_θ"');
        expect(run('let x_θ = 5\n$[\\text{x\\_theta}, x_\\theta]$')).toBe(
          '["x_theta",5]'
        );
        expect(run('let \u00b5 = 2\n$[\\mu, \\text{a {\u00b5}}]$')).toContain(
          '\u00b5'
        );
      });

      test('the initializer of a declaration', () => {
        expect(
          run(
            'let ε = 8\nfunction f() { let epsilon = $\\epsilon / 2$; epsilon }\nf()'
          )
        ).toBe('4');
        // A function literal reads the variable that holds it.
        expect(
          run(
            'let theta = 7\nfunction f() { let θ = (n) => if n <= 1 { 1 } else { n * $\\theta(n-1)$ }; θ(4) }\nf()'
          )
        ).toBe('24');
      });

      test('a name with many letters', () => {
        const name = Array(30).fill('ε').join('_');
        expect(run(`let ${name} = 1\n$\\varepsilon + \\epsilon$`)).toBe(
          'epsilon + varepsilon'
        );
      });

      test('a function', () => {
        expect(
          run('function σ(x) { x + 1 }\n[$\\sigma(3)$, $-\\sigma(3)$]')
        ).toBe('[4,-4]');
        expect(run('function Γ(x) { x + 1 }\n$\\Gamma(3)$')).toBe('4');
        expect(run('let θ = 2\n$\\theta(3+1)$')).toBe('8');
        // The capital beta is a number, and `\Beta(2, 3)` is still a call.
        expect(run('let Β = 2\n$\\Beta(2, 3)$')).toBe('1/12');
        const ce = new ComputeEngine();
        run('let Β = 2', ce);
        expect(run('$\\Beta(2, 3)$', ce)).toBe('1/12');
        expect(run('let Β = x => x + 10\n$\\Beta(3)$')).toBe('13');
      });

      test('a binder of the program and a binder of the island', () => {
        expect(run('[$\\alpha^2$ for α in 1..3]')).toBe('[1,4,9]');
        expect(run('sum($\\alpha^2$, α in 1..3)')).toBe('14');
        expect(run('match 3 { α => $2\\alpha$ }')).toBe('6');
        expect(run('let θ = 2\n$\\sum_{\\theta=1}^{3}\\theta$')).toBe('6');
        expect(run('let θ = 2\n$\\int_0^1 \\theta^2 d\\theta$')).toBe('1/3');
      });

      test('a free name', () => {
        expect(run('θ + $\\theta$')).toBe('2θ');
        expect(run('D($\\theta^2$, θ)')).toBe('2θ');
        expect(run('$\\theta$ + 1')).toBe('theta + 1');
      });

      test('a name of an earlier program of the session', () => {
        const ce = new ComputeEngine();
        run('let θ = 7', ce);
        expect(run('$\\theta$', ce)).toBe('7');
        expect(run('let theta = 1\n$\\theta$', ce)).toBe('1');

        const other = new ComputeEngine();
        run('let theta = 7', other);
        expect(run('let θ = 1\n$\\theta$', other)).toBe('1');

        // The initializer reads the name of the earlier program.
        for (const [outer, inner] of [
          ['theta', 'θ'],
          ['θ', 'theta'],
          ['θ', 'θ'],
        ]) {
          const session = new ComputeEngine();
          run(`let ${outer} = 8`, session);
          expect(run(`let ${inner} = $\\theta / 2$\n${inner}`, session)).toBe(
            '4'
          );
        }
      });

      test('the commands of the library', () => {
        expect(run('let ϕ = 2\n$\\varphi$')).toBe('"GoldenRatio"');
        expect(run('let θ = 2\n$\\pi$')).toBe('pi');
      });

      // CE-4077
      test('the commands that are a constant or a function with no variable', () => {
        expect(run('let φ = 0.3\n$\\varphi + 1.0$')).toBe('1.3');
        expect(run('let ϕ = 1\nlet φ = 2\n$10\\phi + \\varphi$')).toBe('12');
        expect(run('let ζ = 0.1\n$2\\zeta$')).toBe('0.2');
        expect(run('let δ_1 = 4\n$\\delta_1$')).toBe('4');
        expect(run('let γ₁ = 2\n$\\gamma_1$')).toBe('2');
        expect(run('let φ_1 = 2\n$\\varphi_1$')).toBe('2');
        expect(run('let x_γ = 2\n$x_\\gamma$')).toBe('2');
      });
    });

    test('an injected parseLatex reads each island once', () => {
      const seen: unknown[][] = [];
      const parseLatex = (...args: unknown[]): MathJsonExpression => {
        seen.push(args);
        return ['A', 3];
      };
      executeEpsil(new ComputeEngine(), 'let A = 2\n$A(3)$', { parseLatex });
      expect(seen).toEqual([['A(3)']]);
    });
  });

  test('an engine with no LaTeX syntax gives latex-parsing-unavailable', () => {
    const factory = ComputeEngineImpl._latexSyntaxFactory;
    ComputeEngineImpl._latexSyntaxFactory = null;
    try {
      const ce = new ComputeEngine();
      expect(ce.latexSyntax).toBeUndefined();
      const codes = checkEpsil(ce, source).diagnostics.map((d) => d.message[0]);
      expect(codes).toEqual([
        'latex-parsing-unavailable',
        'latex-parsing-unavailable',
      ]);
    } finally {
      ComputeEngineImpl._latexSyntaxFactory = factory;
    }
  });
});
