import { ComputeEngine } from '../../../src/compute-engine';
import { OPENING_PARENTHESIS } from '../../../src/compute-engine/latex-syntax/delimiter-tables';

/**
 * A symbol with NO type information — undeclared, or auto-declared by the
 * engine from a bare use with its type still unknown — followed by a
 * parenthesized argument is an APPLICATION: `f(x)` is `f` applied to `x`. It
 * used to be the product `f·x` whenever the argument could be a number, which
 * is silent when wrong (`\operatorname{conj}(L)` over a list was `conj·L`,
 * and a piecewise over that condition could decide nothing).
 *
 * The product reading remains for a head that IS a value: declared with a
 * concrete type, declared `unknown` by the host (a value whose type is not
 * known yet), assigned a value, a parameter with a type, or a head its own
 * argument refers to (`q(2q)`). An untyped parameter of the literal being
 * read has no type information: `p \mapsto p(a)` calls `p`.
 */

describe('JUXTAPOSITION ON A HEAD WITH NO TYPE INFORMATION', () => {
  describe('is an application', () => {
    test('parse route, one argument', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('f(z)').json).toEqual(['f', 'z']);
      expect(ce.parse('k(3)').json).toEqual(['k', 3]);
      expect(ce.parse('a(b+c)').json).toEqual(['a', ['Add', 'b', 'c']]);
    });

    test('parse route, `\\operatorname` spelling', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('\\operatorname{foo}(z)').json).toEqual(['foo', 'z']);
      expect(ce.parse('\\operatorname{foo}(z)^2').json).toEqual([
        'Power',
        ['foo', 'z'],
        2,
      ]);
    });

    test('box route, `InvisibleOperator` with a `Delimiter`', () => {
      const ce = new ComputeEngine();
      expect(
        ce.box(['InvisibleOperator', 'h', ['Delimiter', ['Add', 'y', 1]]]).json
      ).toEqual(['h', ['Add', 'y', 1]]);
      expect(
        ce.box(['InvisibleOperator', 'h', ['Delimiter', ['Sequence', 'y', 1]]])
          .json
      ).toEqual(['h', 'y', 1]);
    });

    test('a coefficient or a power around the application', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('2f(x)').json).toEqual(['Multiply', 2, ['f', 'x']]);
      expect(ce.parse('2f(3)^2').json).toEqual([
        'Multiply',
        2,
        ['Power', ['f', 3], 2],
      ]);
      expect(ce.parse('2xy(z+1)').json).toEqual([
        'Multiply',
        2,
        'x',
        ['y', ['Add', 'z', 1]],
      ]);
    });

    test('a head auto-declared from a bare use, still of unknown type', () => {
      // `y = u` auto-declares `u` with an inferred unknown type: the engine's
      // own placeholder, which carries no information.
      const ce = new ComputeEngine();
      ce.parse('y = u');
      expect(ce.parse('u(2)').json).toEqual(['u', 2]);
    });

    test('every route infers the head as a function', () => {
      // On the multi-operand route the head symbol is canonicalized before
      // it is applied; the application must still infer `function`, as the
      // two-operand route does. Boxing declares no name: `ce.infer()`
      // commits the reading of the head.
      for (const source of ['f(3)', '2f(3)', '2f(3)^2']) {
        const ce = new ComputeEngine();
        ce.infer([ce.parse(source)]);
        expect([source, ce.symbol('f').type.toString()]).toEqual([
          source,
          'function',
        ]);
      }
      const ce = new ComputeEngine();
      ce.infer([ce.box(['InvisibleOperator', 2, 'f', ['Delimiter', 3]])]);
      expect(ce.symbol('f').type.toString()).toBe('function');
    });

    test('the application evaluates to itself, and is visible', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('f(2)').evaluate().toString()).toBe('f(2)');
    });

    test('when the argument itself declares the head a function', () => {
      // `f(yf(x))`: the inner `f(x)` declares `f` a function while the outer
      // argument list is canonicalized, and a DECLARED function applied to an
      // argument that mentions it is a call — the self-reference exception
      // (`q(2q)`) only covers a head that is still without type information.
      // The reading must not depend on how many factors follow: the
      // two-operand route reads the head after the arguments, and the
      // multi-operand route (`combineFunctionApplications`) has to settle the
      // reading again once the arguments are canonicalized. Before it did,
      // `f(yf(x))(x+y)` collapsed to the product `Multiply(f, y, x+y, f(x))`,
      // which no longer re-parses from its own serialization.
      for (const [input, expected] of [
        ['f(yf(x))', ['f', ['Multiply', 'y', ['f', 'x']]]],
        ['f(f(x))', ['f', ['f', 'x']]],
        [
          'f(yf(x))(x+y)',
          ['Multiply', ['Add', 'x', 'y'], ['f', ['Multiply', 'y', ['f', 'x']]]],
        ],
        ['f(yf(x))z', ['Multiply', 'z', ['f', ['Multiply', 'y', ['f', 'x']]]]],
        ['f(f(x))(x+y)', ['Multiply', ['Add', 'x', 'y'], ['f', ['f', 'x']]]],
      ] as [string, any][]) {
        const ce = new ComputeEngine();
        expect([input, ce.parse(input).json]).toEqual([input, expected]);
      }
    });

    test('an integrand of two applications stays inside the integral', () => {
      // `g(x)` used to be the product `g·x`, and `g` was pulled out of the
      // integral as a constant.
      const ce = new ComputeEngine();
      expect(ce.parse('\\int f(x) g(x) dx').evaluate().toString()).toBe(
        'Apply(int(g(x) * f(x) dx), x)'
      );
    });
  });

  describe('stays a product', () => {
    test('when the argument refers to the head', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('q(2q)').json).toEqual(['Multiply', 2, 'q', 'q']);
      expect(ce.parse('x(x+1)').json).toEqual([
        'Multiply',
        'x',
        ['Add', 'x', 1],
      ]);
    });

    test('when the host declared the head `unknown`', () => {
      // A document manager pre-declares its value heads `unknown` before
      // their values are assigned (`k` before `k = 0.6`): the declaration
      // says the name is a value, so `k(1-w)` stays the product it will be.
      const ce = new ComputeEngine();
      ce.declare('k', 'unknown');
      expect(ce.parse('k(1-w)').json).toEqual([
        'Multiply',
        'k',
        ['Add', ['Negate', 'w'], 1],
      ]);
      ce.assign('k', 0.6);
      expect(ce.parse('k(1-w)').subs({ w: 0.5 }).evaluate().re).toBeCloseTo(
        0.3,
        12
      );
    });

    test('when the head is declared with a concrete type', () => {
      const ce = new ComputeEngine();
      ce.declare('a', 'real');
      ce.declare('v', 'value');
      expect(ce.parse('a(b+c)').json).toEqual([
        'Multiply',
        'a',
        ['Add', 'b', 'c'],
      ]);
      expect(ce.parse('v(b+1)').json).toEqual([
        'Multiply',
        'v',
        ['Add', 'b', 1],
      ]);
    });

    test('when the head has a value', () => {
      const ce = new ComputeEngine();
      ce.assign('k', 3);
      expect(ce.parse('k(2)').json).toEqual(['Multiply', 2, 'k']);
    });

    test('when the head holds a symbolic value of unknown type', () => {
      // `a := b` gives `a` a value whose type is still unknown: `a` stands
      // for `b`, so `a(2)` is the product `2a`, not a call that fails on `b`.
      const ce = new ComputeEngine();
      ce.assign('a', ce.symbol('b'));
      expect(ce.parse('a(2)').json).toEqual(['Multiply', 2, 'a']);
    });

    test('when the head is a constant', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('\\pi(x+1)').json).toEqual([
        'Multiply',
        'Pi',
        ['Add', 'x', 1],
      ]);
    });

    test('when the head is a parameter that its own argument refers to', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('q \\mapsto q(2q)').json).toEqual([
        'Function',
        ['Block', ['Multiply', 2, 'q', 'q']],
        'q',
      ]);
    });

    test('when the head is a parameter with a type annotation', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('(x\\colon \\mathrm{real}) \\mapsto x(2)').json).toEqual([
        'Function',
        ['Block', ['Multiply', 2, 'x']],
        ['Typed', 'x', "'real'"],
      ]);
    });

    test('when the head is a sum index that has the name of a parameter', () => {
      // The index `q` shadows the parameter `q`, and the index is a value.
      const ce = new ComputeEngine();
      expect(
        ce.parse('(q \\mapsto \\sum_{q=1}^{3} q(2))(5)').evaluate().toString()
      ).toBe('12');
    });

    test('when the head is the variable of an integral or a limit', () => {
      // The engine makes a function literal from the integrand or the body
      // of the limit, and its parameter is a bound variable.
      const ce = new ComputeEngine();
      expect(ce.parse('\\int_0^1 x(2)\\,dx').evaluate().toString()).toBe('1');
      expect(ce.parse('\\int_0^{\\pi} t(a+b)\\,dt').evaluate().toString()).toBe(
        '1/2 * a * pi^2 + 1/2 * b * pi^2'
      );
      expect(
        ce.parse('\\lim_{x\\to 0} \\frac{x(1+a)}{x}').evaluate().toString()
      ).toBe('a + 1');
    });

    test('when the target of a definition declares the parameter a number', () => {
      const ce = new ComputeEngine();
      ce.declare('b', '(real, real, real) -> real');
      ce.parse('b(x, y, t) \\coloneq x + t(y - x)').evaluate();
      expect(ce.parse('b(1, 3, 0.5)').evaluate().toString()).toBe('2');

      // The same signature declared as an operator definition.
      const ce2 = new ComputeEngine();
      ce2.declare('c', { signature: '(real, real) -> real' });
      ce2.parse('c(x, t) \\coloneq t(x+1)').evaluate();
      expect(ce2.parse('c(2, 3)').evaluate().toString()).toBe('9');
    });
  });

  describe('is an application when the head is an untyped parameter', () => {
    // An untyped parameter of the function literal being read carries no
    // type information, as an undeclared head does.
    test('a function passed as an argument is called', () => {
      const ce = new ComputeEngine();
      const expr = ce.parse('(g \\mapsto \\int_0^1 g(x)\\,dx)(t \\mapsto t^2)');
      expect(expr.evaluate().toString()).toBe('1/3');
    });

    test('a function definition calls its parameter', () => {
      const ce = new ComputeEngine();
      ce.parse('h(p, a) \\coloneq p(a)').evaluate();
      expect(ce.parse('h(t \\mapsto t^2, 0.5)').evaluate().toString()).toBe(
        '0.25'
      );
    });

    test('a parameter with a library name', () => {
      const ce = new ComputeEngine();
      const literal = ce.parse('(N, a) \\mapsto N(a)');
      expect(literal.json).toEqual([
        'Function',
        ['Block', ['N', 'a']],
        'N',
        'a',
      ]);
      expect(
        ce
          .box([
            'Apply',
            literal.json,
            ['Function', ['Multiply', 2, 't'], 't'],
            3,
          ])
          .evaluate()
          .toString()
      ).toBe('6');
    });

    test('a parameter with the name of an outer value', () => {
      const ce = new ComputeEngine();
      ce.assign('x', 5);
      const literal = ce.parse('(x, N) \\mapsto x(N+1)');
      expect(literal.json).toEqual([
        'Function',
        ['Block', ['x', ['Add', 'N', 1]]],
        'x',
        'N',
      ]);
      expect(
        ce
          .box([
            'Apply',
            literal.json,
            ['Function', ['Multiply', 2, 't'], 't'],
            3,
          ])
          .evaluate()
          .toString()
      ).toBe('8');
    });

    test('a parameter of an enclosing literal', () => {
      const ce = new ComputeEngine();
      expect(ce.parse('p \\mapsto (q \\mapsto p(q))').json).toEqual([
        'Function',
        ['Block', ['Function', ['Block', ['p', 'q']], 'q']],
        'p',
      ]);
    });
  });

  describe('the `resolveSymbol` handler decides like a declaration', () => {
    // A host that knows a name is a value before the scope does — a name a
    // later pass will declare — answers through `resolveSymbol`. The parser
    // consults it first; the canonicalization of the parse result must read
    // the same answer for the product-or-application question.
    const oracle = (answer: { type: string } | undefined) => {
      const ce = new ComputeEngine();
      ce.latexOptions = {
        ...ce.latexOptions,
        resolveSymbol: (id) =>
          id === 's' || id === 'alpha' ? answer : undefined,
      };
      return ce;
    };

    test('a value type from the handler keeps the product', () => {
      for (const type of ['number', 'real', 'value', 'unknown']) {
        const ce = oracle({ type });
        expect([type, ce.parse('s(x+1)').json]).toEqual([
          type,
          ['Multiply', 's', ['Add', 'x', 1]],
        ]);
        expect(ce.parse('s+1').isValid).toBe(true);
      }
    });

    test('a value type from the handler multiplies a collection argument', () => {
      // The non-numeric-argument route reads the head's scalability: the
      // handler's answer stands for the declaration it would be.
      const ce = oracle({ type: 'real' });
      ce.declare('S', 'list');
      expect(ce.parse('s(S)').json).toEqual(['Multiply', 'S', 's']);
      const lists = oracle({ type: 'list<number>' });
      expect(lists.parse('s(2)').json).toEqual(['Multiply', 2, 's']);
    });

    test('a function type from the handler is applied', () => {
      const ce = oracle({ type: 'function' });
      expect(ce.parse('s(x+1)').json).toEqual(['s', ['Add', 'x', 1]]);
    });

    test('a dictionary-trigger head reaches the handler too', () => {
      // `\\alpha` is a dictionary trigger for the symbol `alpha`.
      expect(oracle({ type: 'number' }).parse('\\alpha(x)').json).toEqual([
        'Multiply',
        'alpha',
        'x',
      ]);
      expect(oracle(undefined).parse('\\alpha(x)').json).toEqual([
        'alpha',
        'x',
      ]);
    });

    test('a per-call handler applies to that parse only', () => {
      const ce = new ComputeEngine();
      const resolveSymbol = (id: string) =>
        id === 's' ? { type: 'real' } : undefined;
      expect(ce.parse('s(x+1)', { resolveSymbol }).json).toEqual([
        'Multiply',
        's',
        ['Add', 'x', 1],
      ]);
      expect(ce.parse('t(x+1)').json).toEqual(['t', ['Add', 'x', 1]]);
    });

    test('a result canonicalized after the parse retains its symbol facts', () => {
      // A raw or structural result canonicalized later must read as a
      // canonical parse does. Both engine-wide and per-call answers remain
      // part of the parsed expression's binding environment.
      const ce = oracle({ type: 'number' });
      const structural = ce.parse('s(x+1)', { form: 'structural' });
      expect(structural.json).toEqual([
        'InvisibleOperator',
        's',
        ['Delimiter', ['Add', 'x', 1]],
      ]);
      const product = ['Multiply', 's', ['Add', 'x', 1]];
      expect(structural.canonical.json).toEqual(product);
      expect(ce.parse('s(x+1)', { form: 'raw' }).canonical.json).toEqual(
        product
      );
      const perCall = new ComputeEngine();
      const resolveSymbol = (id: string) =>
        id === 't' ? { type: 'real' } : undefined;
      expect(
        perCall.parse('t(x+1)', { form: 'raw', resolveSymbol }).canonical.json
      ).toEqual(['Multiply', 't', ['Add', 'x', 1]]);
    });

    test('an inferred function declaration yields to the handler', () => {
      // A use committed by `ce.infer()` while the handler was not consulted
      // left `b` an inferred, bodiless function; a later canonical parse must
      // still read the product the handler asks for, and a coefficient
      // handler that answers `value` counts as a value.
      const ce = new ComputeEngine();
      ce.infer([ce.parse('b(y+1)')]); // `b` is now an inferred function
      expect(ce.lookupDefinition('b')).toBeDefined();
      ce.latexOptions = {
        ...ce.latexOptions,
        resolveSymbol: (id) => (id === 'b' ? { type: 'value' } : undefined),
      };
      const term = ce.parse('b(\\cos(NX)-1)');
      expect(term.operator).toBe('Multiply');
      expect(term.ops!.map((op) => op.json)).toContainEqual('b');
      expect(
        ce.parse('b(\\cos(NX)-1)', { form: 'raw' }).canonical.operator
      ).toBe('Multiply');
      // An `unknown` answer is a value answer too, and a parenthesized head
      // in a longer product takes the same override.
      const forgotten = new ComputeEngine();
      forgotten.infer([forgotten.parse('b(y+1)')]);
      forgotten.latexOptions = {
        ...forgotten.latexOptions,
        resolveSymbol: (id) => (id === 'b' ? { type: 'unknown' } : undefined),
      };
      expect(forgotten.parse('b(2)').json).toEqual(['Multiply', 2, 'b']);
      expect(forgotten.parse('2(b)(3)').json).toEqual(['Multiply', 6, 'b']);
      // A host declaration stands against the handler.
      const declared = new ComputeEngine();
      declared.declare('g', 'function');
      declared.latexOptions = {
        ...declared.latexOptions,
        resolveSymbol: (id) => (id === 'g' ? { type: 'value' } : undefined),
      };
      expect(declared.parse('g(2)').json).toEqual(['g', 2]);
    });

    test('an invalid type string from the handler is reported as the parser reports it', () => {
      const ce = oracle({ type: 'not a type' });
      expect(() => ce.parse('s(x+1)')).toThrow(
        /`resolveSymbol\("s"\)` returned invalid type string/
      );
    });

    test('a parse made from inside a handler restores the outer handler', () => {
      const ce = new ComputeEngine();
      const inner = (id: string) => (id === 'u' ? { type: 'real' } : undefined);
      const outer = (id: string) => {
        if (id === 's') {
          // A nested parse with its own handler, then back to this one.
          ce.parse('u(x+1)', { resolveSymbol: inner });
          return { type: 'real' };
        }
        return undefined;
      };
      expect(ce.parse('s(x+1)', { resolveSymbol: outer }).json).toEqual([
        'Multiply',
        's',
        ['Add', 'x', 1],
      ]);
    });
  });

  describe('a speculative parse reads as a normal one', () => {
    test('for a host-declared unknown head and for an inferred one', () => {
      for (const src of ['k(2)', 'k(1-w)']) {
        const ce = new ComputeEngine();
        ce.declare('k', 'unknown');
        expect([src, ce.parse(src, { speculative: true }).json]).toEqual([
          src,
          ce.parse(src).json,
        ]);
      }
      const ce = new ComputeEngine();
      ce.parse('y = u');
      expect(ce.parse('u(2)', { speculative: true }).json).toEqual(
        ce.parse('u(2)').json
      );
    });
  });

  describe('definition order does not change the reading', () => {
    test('a call with closed arguments inside a literal binds the later definition', () => {
      // `a(2^i t)` has no symbol argument, so nothing else would re-derive
      // the literal when `a` is defined; the application must bind it.
      const ce = new ComputeEngine();
      ce.parse('A(t)\\coloneq\\sum_{i=0}^{2}h(i)a(2^it)').evaluate();
      ce.parse('a(t)\\coloneq t^2').evaluate();
      ce.parse('h(t)\\coloneq t+1').evaluate();
      expect(ce.parse('A(3)').evaluate().toString()).toBe('513');
    });

    test('a head that later gains a value is re-read as a product', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2x(t+1)').evaluate();
      expect(ce.parse('g(3)').evaluate().toString()).toBe('2x(4)');
      ce.assign('x', 5);
      expect(ce.parse('g(3)').evaluate().toString()).toBe('40');
    });

    test('a head applied to a non-numeric argument is tracked too', () => {
      // `f(S)` with `S` a list takes the non-numeric-argument route; the
      // application must still bind a later definition and be re-read as a
      // product when `f` becomes a value.
      {
        const ce = new ComputeEngine();
        ce.declare('S', 'list');
        ce.parse('g(t)\\coloneq f(S)').evaluate();
        ce.parse('f(x)\\coloneq 2x').evaluate();
        ce.assign('S', ce.box(['List', 1, 2]));
        expect(ce.parse('g(1)').evaluate().json).toEqual(['List', 2, 4]);
      }
      {
        const ce = new ComputeEngine();
        ce.declare('S', 'list');
        ce.parse('g(t)\\coloneq f(S)').evaluate();
        ce.assign('f', 5);
        ce.assign('S', ce.box(['List', 1, 2]));
        expect(ce.parse('g(1)').evaluate().json).toEqual(['List', 5, 10]);
      }
    });

    test('a host-declared unknown head applied to a collection is tracked too', () => {
      // `f(S)` with `f` declared `unknown` and `S` a list was always a call;
      // it is noted so that `f := 5` re-reads it as a product.
      const ce = new ComputeEngine();
      ce.declare('f', 'unknown');
      ce.declare('S', 'list');
      ce.parse('g(t)\\coloneq f(S)').evaluate();
      ce.assign('f', 5);
      ce.assign('S', ce.box(['List', 1, 2]));
      expect(ce.parse('g(1)').evaluate().json).toEqual(['List', 5, 10]);
    });

    test('a head that is later declared a number is re-read as a product', () => {
      const ce = new ComputeEngine();
      ce.parse('g(t)\\coloneq 2x(t+1)').evaluate();
      ce.declare('x', 'number');
      expect(ce.parse('g(3)').evaluate().toString()).toBe('8x');
    });
  });

  describe('serialization survives the reading', () => {
    test('a product of a symbol and a parenthesized group gets an explicit multiply', () => {
      // `s(x+1)` would re-parse as the application of `s`.
      const ce = new ComputeEngine();
      for (const json of [
        ['Multiply', 's', ['Add', 'x', 1]],
        ['Multiply', 2, 's', ['Add', 'x', 1]],
        ['Multiply', 'a', 'b', ['Add', 'x', 1]],
      ]) {
        const expr = ce.box(json as any);
        expect(expr.latex).toContain('\\times(');
        expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
      }
      expect(ce.box(['Multiply', 's', ['Add', 'x', 1]]).latex).toBe(
        's\\times(x+1)'
      );
    });

    test('a self-applying call re-parses from its own serialization', () => {
      // The round-trip gate over the MathNet corpus
      // (`docs/mathnet/scripts/check-roundtrip.ts`) reads this functional
      // equation. While `f(yf(x))(x+y)` parsed as the flat product
      // `Multiply(f, y, x+y, f(x))`, it serialized with an explicit `\times`
      // at the symbol/group seam, and the bare `f` factor then failed the
      // `Multiply` signature on re-parse (`(number*) -> number`) because the
      // trailing `f(x)` declares `f` a function.
      const ce = new ComputeEngine();
      const expr = ce.parse('f(yf(x))(x + y) = x^2(f(x) + f(y))');
      expect(expr.latex).toBe('(x+y)f(yf(x))=(f(x)+f(y))x^2');
      expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
    });

    test('a symbol before a group keeps its explicit multiply', () => {
      // The control for the case above: a bare symbol juxtaposed with a
      // parenthesized group would re-parse as a call, so the seam keeps an
      // explicit separator. `a_1(a_1-1)` is the spelling the corpus gate
      // records for the inequality with `\frac{1}{a_1 (a_1 - 1) + x^2}`.
      const ce = new ComputeEngine();
      const expr = ce.box(['Multiply', 'a_1', ['Subtract', 'a_1', 1]]);
      expect(expr.latex).toBe('a_1\\times(a_1-1)');
      expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
    });

    test('a sized parenthesis counts as a parenthesized group', () => {
      // The serializer may open a group with `\\left(` or `\\Bigl(`; the
      // separator rule must see those as parentheses too.
      for (const open of [
        '(',
        '\\left(',
        '\\bigl(',
        '\\Bigl(',
        '\\biggl(',
        '\\Biggl(',
      ]) {
        expect([open, OPENING_PARENTHESIS.test(`${open}x+1)`)]).toEqual([
          open,
          true,
        ]);
      }
      expect(OPENING_PARENTHESIS.test('[1,2]')).toBe(false);
      expect(OPENING_PARENTHESIS.test('\\lbrack 1\\rbrack')).toBe(false);
    });

    test('a number, a constant, or a group before a group stays juxtaposed', () => {
      const ce = new ComputeEngine();
      expect(ce.box(['Multiply', 2, ['Add', 'x', 1]]).latex).toBe('2(x+1)');
      expect(ce.box(['Multiply', 'Pi', ['Add', 'x', 1]]).latex).toBe(
        '\\pi(x+1)'
      );
      expect(ce.box(['Multiply', ['Add', 'x', 1], ['Add', 'y', 1]]).latex).toBe(
        '(x+1)(y+1)'
      );
    });

    test('a non-canonical juxtaposition serializes as written', () => {
      // `InvisibleOperator` is the juxtaposition itself: `x(a+b)` parsed
      // without canonicalization round-trips to the same node.
      const ce = new ComputeEngine();
      const raw = ce.parse('x(a+b)', { canonical: false });
      expect(raw.latex).toBe('x(a+b)');
      expect(ce.parse(raw.latex, { canonical: false }).json).toEqual(raw.json);
    });
  });
});

/**
 * A function-typed symbol is not a number, so it is not a factor of a valid
 * product. The juxtaposition (`f y`, `2f`) and the explicit operator
 * (`f\times y`, `2\times f`) are two spellings of the same product, and both
 * check the operands against the `(number*) -> number` signature of
 * `Multiply`: the function-typed operand becomes an `incompatible-type` error.
 * A juxtaposition that is an APPLICATION (`f(x)`, `\sin x`) is not a product
 * and is not affected.
 */
describe('JUXTAPOSITION WITH A FUNCTION-TYPED OPERAND', () => {
  const fError = (type = 'function', name = 'f') => [
    'Error',
    ['ErrorCode', "'incompatible-type'", "'number'", `'${type}'`],
    name,
  ];

  test('parse route: the juxtaposition gives the error of the explicit operator', () => {
    const ce = new ComputeEngine();
    ce.infer([ce.parse('f(x)')]); // Declares `f` an inferred function.
    for (const [juxtaposed, explicit] of [
      ['fy', 'f\\times y'],
      ['f y', 'f\\cdot y'],
      ['f\\,y', 'f\\times y'],
      ['2f', '2\\times f'],
      ['yf', 'y\\times f'],
    ]) {
      const a = ce.parse(juxtaposed);
      const b = ce.parse(explicit);
      expect([juxtaposed, a.json]).toEqual([juxtaposed, b.json]);
      expect(a.isValid).toBe(false);
    }
    expect(ce.parse('fy').json).toEqual(['Multiply', fError(), 'y']);
    expect(ce.parse('2f').json).toEqual(['Multiply', 2, fError()]);
  });

  test('a declared function type', () => {
    const ce = new ComputeEngine();
    ce.declare('g', 'function');
    ce.declare('h', '(real) -> real');
    expect(ce.parse('gy').json).toEqual([
      'Multiply',
      fError('function', 'g'),
      'y',
    ]);
    expect(ce.parse('hy').json).toEqual([
      'Multiply',
      fError('(real) -> real', 'h'),
      'y',
    ]);
    expect(ce.parse('hy').json).toEqual(ce.parse('h\\times y').json);
  });

  test('box route: an `InvisibleOperator` gives the error of `Multiply`', () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    expect(ce.box(['InvisibleOperator', 'f', 'y']).json).toEqual(
      ce.box(['Multiply', 'f', 'y']).json
    );
    expect(
      ce.function('InvisibleOperator', [ce.symbol('f'), ce.symbol('y')]).json
    ).toEqual(['Multiply', fError(), 'y']);
  });

  test('an application is not affected', () => {
    const ce = new ComputeEngine();
    ce.parse('f(x)');
    expect(ce.parse('f(x)').json).toEqual(['f', 'x']);
    expect(ce.parse('f\\left(x\\right)').json).toEqual(['f', 'x']);
    expect(ce.parse('f(2, 1)').json).toEqual(['f', 2, 1]);
    expect(ce.parse('2f(x)').json).toEqual(['Multiply', 2, ['f', 'x']]);
    expect(ce.parse('2f \\left(x\\right)').json).toEqual([
      'Multiply',
      2,
      ['f', 'x'],
    ]);
    expect(ce.parse('f(x)y').json).toEqual(['Multiply', 'y', ['f', 'x']]);
    expect(ce.parse('\\sin x').json).toEqual(['Sin', 'x']);
    expect(ce.parse('2\\sin x').json).toEqual(['Multiply', 2, ['Sin', 'x']]);
    expect(ce.parse('f(x)').isValid).toBe(true);
  });
});

describe('a symbol that holds a quantity', () => {
  // CE-3704
  test('is a factor before a parenthesis, first or not', () => {
    const ce = new ComputeEngine();
    ce.assign('a', ce.box(['Quantity', 2, ['Power', 'm', 2]]).evaluate());
    expect(ce.parse('a(3+1)').evaluate().toString()).toBe('8 m^2');
    expect(ce.parse('2a(3+1)').evaluate().toString()).toBe('16 m^2');
  });
});

describe('a group after a subscript on a function', () => {
  // CE-4245. `f_1` is the call `f(1)`.
  const engine = (name: string, value: string) => {
    const ce = new ComputeEngine();
    ce.assign(name, ce.parse(value));
    return ce;
  };
  const value = (ce: ComputeEngine, latex: string) =>
    ce.parse(latex).evaluate().toString();

  test('is a factor when the call gives a number', () => {
    const ce = new ComputeEngine();
    ce.assign('f', ce.parse('n \\mapsto n+10'));
    expect(ce.parse('f_1(1+1)').evaluate().toString()).toBe('22');
    expect(ce.parse('f(1)(1+1)').evaluate().toString()).toBe('22');
    expect(ce.parse('f_1(1+1)').json).toEqual(['Multiply', 2, ['f', 1]]);
  });

  test('reads as the group after the written call, in each position', () => {
    const ce = engine('f', 'n \\mapsto n+10');
    for (const [latex, expected] of [
      ['@(3)', '36'],
      ['@\\left(3\\right)', '36'],
      ['@ (3)', '36'],
      ['-@(3)', '-36'],
      ['2@(3)x', '72x'],
      ['@(2)(3)', '72'],
      ['@(2,3)', '(24, 36)'],
      ['\\frac{@(3)}{2}', '18'],
      // A power or a factorial belongs to the factor.
      ['@(3)^2', '108'],
      ['-@(3)^2', '-108'],
      ['@(3)!', '72'],
      ['@(5)!!', '180'],
      ['@(3)!^2', '432'],
      ['(@(3))^2', '1296'],
    ]) {
      expect([latex, value(ce, latex.replaceAll('@', 'f_2'))]).toEqual([
        latex,
        expected,
      ]);
      expect([latex, value(ce, latex.replaceAll('@', 'f(2)'))]).toEqual([
        latex,
        expected,
      ]);
    }
  });

  test('is a factor for an index that is an expression', () => {
    const ce = new ComputeEngine();
    ce.parse('b_n \\coloneq 2n+1').evaluate();
    expect(ce.parse('b_{n-1}(n+1)').json).toEqual(ce.parse('b(n-1)(n+1)').json);
    expect(value(ce, '\\sum_{k=1}^{2} b_k(4)')).toBe('32');
    const g = engine('g', '(n, x) \\mapsto nx');
    expect(value(g, 'g_{2,3}(4)')).toBe('24');
  });

  test('is the argument when the call gives a function', () => {
    for (const definition of [
      'n \\mapsto (x \\mapsto nx)',
      '(n, x) \\mapsto nx',
    ]) {
      const ce = engine('P', definition);
      for (const [latex, expected] of [
        ['P_2(3)', '6'],
        ['P_2 (3)', '6'],
        ['-P_2(3)', '-6'],
        ['2P_2(3)', '12'],
        ['P_2(3)(4)', '24'],
        ['P_2(3)^2', '36'],
        ['-P_2(3)^2', '-36'],
        ['P_2(3)!', '720'],
        ['P_2(3)^2\\text{ a}', '"36 a"'],
        ['\\sum_{k=1}^{3} P_k(2)', '12'],
      ])
        expect([definition, latex, value(ce, latex)]).toEqual([
          definition,
          latex,
          expected,
        ]);
    }
  });

  test('is decided by the evaluation when the type does not tell', () => {
    const ce = new ComputeEngine();
    ce.declare('h', '(integer) -> any');
    ce.assign(
      'h',
      ce.parse(
        'n \\mapsto \\begin{cases} x \\mapsto x+1 & n<2 \\\\ 5 & n>1 \\end{cases}'
      )
    );
    expect(value(ce, 'h_1(3)')).toBe('4');
    expect(value(ce, 'h_1(3)^2')).toBe('16');
    expect(value(ce, 'h_2(3)')).toBe('15');
    expect(value(ce, 'h_2(3)^2')).toBe('45');
    expect(value(ce, 'h_1(4)!!^2')).toBe('225');
    expect(value(ce, 'h_2(5)!!')).toBe('75');
    // The LaTeX of the undecided form keeps the subscript: `h(1)(3)` is a
    // product.
    ce.declare('n', 'integer');
    ce.declare('g', '(integer, integer) -> any');
    ce.assign(
      'g',
      ce.parse(
        '(a, b) \\mapsto \\begin{cases} x \\mapsto x+b & a<3 \\\\ 5 & a>2 \\end{cases}'
      )
    );
    for (const latex of [
      'h_1(3)',
      'h_1(4)!!',
      'h_2(5)!!',
      'h_1(3)^2',
      'h_2(x^2)^3',
      'h_n(3)',
      'h_{n+1}(3)',
      'g_{2,3}(4)',
      '\\sum_{k=1}^{2} h_k(3)',
    ]) {
      const expr = ce.parse(latex);
      expect([latex, ce.parse(expr.latex).json]).toEqual([latex, expr.json]);
    }
    expect(ce.parse('h_2(5)!!').latex).toBe('h_{2}(5)!!');
    expect(ce.parse('h_2(x^2)^3').latex).toBe('h_{2}(x^2)^3');
    expect(value(ce, 'g_{2,3}(4)')).toBe('7');
    // The parser does not read a subscript on a library function as a call.
    expect(ce.box(['CallOrMultiply', ['First', 'L'], 2]).latex).toBe(
      '\\operatorname{First}(L)(2)'
    );
  });

  // CE-4475
  test('a group of several values after a function of type any', () => {
    const ce = new ComputeEngine();
    ce.declare('h', '(integer) -> any');
    ce.assign('h', ce.parse('n \\mapsto n+3'));
    expect(value(ce, 'h_2(3,4)')).toBe('(15, 20)');
    expect(value(ce, 'h(2)(3,4)')).toBe('(15, 20)');
  });

  // CE-4475. In the witness above, the type of `h(2)` is read from the body of
  // `h`. Here nothing tells it before the evaluation.
  test('several values are decided by the evaluation', async () => {
    const host = new ComputeEngine();
    host.declare('h', {
      signature: '(integer) -> any',
      evaluate: ([n]) => n.add(3),
    });
    const cases = new ComputeEngine();
    cases.declare('h', '(integer) -> any');
    cases.assign(
      'h',
      cases.parse(
        'n \\mapsto \\begin{cases} (x,y) \\mapsto x+10y & n<2 \\\\ 5 & n>1 \\end{cases}'
      )
    );
    for (const ce of [host, cases]) {
      for (const [latex, expected] of [
        ['@(3,4)', '(15, 20)'],
        ['@ (3,4)', '(15, 20)'],
        ['-2@(3,4)', '(-30, -40)'],
        ['@(3,4)(2)', '(30, 40)'],
        ['@((3,4))', '(15, 20)'],
        ['@(1,(2,3))', '(5, (10, 15))'],
        ['@(x,y)', '(5x, 5y)'],
        // A coordinate that is a list makes a list of points.
        ['@([1,2],3)', '[(5, 15),(10, 15)]'],
        ['@(3,[1,2])(2)', '[(30, 10),(30, 20)]'],
        ['\\sum_{k=2}^{3} @(k,4)', '(25, 40)'],
      ])
        for (const head of ['h_2', 'h(2)'])
          expect([latex, head, value(ce, latex.replaceAll('@', head))]).toEqual(
            [latex, head, expected]
          );
      const expr = ce.parse('h_2(x,y)');
      expect(expr.latex).toBe('h_{2}(x,y)');
      expect(ce.parse(expr.latex).isSame(expr)).toBe(true);
      expect(ce.box(expr.json).isSame(expr)).toBe(true);
      expect(expr.subs({ x: 3, y: 4 }).evaluate().toString()).toBe('(15, 20)');
      expect((await expr.evaluateAsync()).toString()).toBe('(5x, 5y)');
      expect(
        ce
          .box(['Apply', ['Subscript', 'h', 2], 3, 4])
          .evaluate()
          .toString()
      ).toBe('(15, 20)');
    }
    // A power or a factorial belongs to the group: a tuple has none.
    expect(host.parse('h_2(3,4)^2').evaluate().isValid).toBe(false);
    expect(host.parse('h_2(3,4)!').evaluate().isValid).toBe(false);
    // The value of `h_1` is a function: the values are its arguments.
    expect(value(cases, 'h_1(3,4)')).toBe('43');
    expect(value(cases, 'h_1(3,4)^2')).toBe('1849');
    const h1 = cases.parse('h_1(x,4)').json;
    expect(cases.box(['D', h1, 'x']).evaluate().toString()).toBe('1');
    expect(value(cases, 'h_1(x,y)')).toBe('x + 10y');
  });

  // The parser looped forever: `!=` is not a factorial.
  test('a power or a factorial of the group before `!=`', () => {
    const f = engine('f', 'n \\mapsto n+10');
    const P = engine('P', 'n \\mapsto (x \\mapsto nx)');
    for (const [ce, latex, expected] of [
      [f, 'f_1(2)^2 != 5', 'True'],
      [f, 'f_1(2)^2!=44', 'False'],
      [f, 'f_1(2)! != 22', 'False'],
      [f, 'f_1(2)!=22', 'False'],
      [P, 'P_2(3)^2 != 36', 'False'],
    ] as const)
      expect([latex, value(ce, latex)]).toEqual([latex, expected]);
    expect(
      f.parse('\\sin f_1(2)^2 !').isSame(f.parse('\\sin f(1)(2)^2 !'))
    ).toBe(true);
  });

  test('a transpose after the group', () => {
    const f = engine('f', 'n \\mapsto n+10');
    const A = '\\begin{pmatrix}1&2\\\\3&4\\end{pmatrix}';
    for (const t of ['^T', '^\\top', '^{T}'])
      expect([t, value(f, `f_1(${A})${t}`)]).toEqual([
        t,
        value(f, `f(1)(${A})${t}`),
      ]);
    expect(value(f, `f_1(${A})^T`)).toBe('[[11,33],[22,44]]');
    const P = engine('P', 'n \\mapsto (x \\mapsto nx)');
    expect(value(P, `P_2(${A})^T`)).toBe('[[2,6],[4,8]]');
    f.declare('u', 'function');
    f.declare('B', 'matrix');
    expect(f.parse('u_{n+1}(B)^T').operator).toBe('Transpose');
    // The transpose applies to the factor, not to the product of two matrices.
    const N = '\\begin{pmatrix}0&1\\\\0&0\\end{pmatrix}';
    const g = engine('f', `n \\mapsto n${A}`);
    for (const t of ['^T', '^\\dagger', '^\\star', '^*', '^+'])
      expect([t, value(g, `f_1(${N})${t}`)]).toEqual([t, '[[2,0],[4,0]]']);
    // It is kept with a callee whose value is known only at evaluation.
    const h = new ComputeEngine();
    h.declare('h', '(integer) -> any');
    h.assign(
      'h',
      h.parse(
        `n \\mapsto \\begin{cases} x \\mapsto x & n<2 \\\\ ${A} & n>1 \\end{cases}`
      )
    );
    expect(value(h, `h_1(${N})^T`)).toBe('[[0,0],[1,0]]');
    expect(value(h, `h_2(${N})^T`)).toBe('[[2,0],[4,0]]');
    expect(value(h, h.parse(`h_2(${N})^T`).latex)).toBe('[[2,0],[4,0]]');
  });

  test('box route', () => {
    const f = engine('f', 'n \\mapsto n+10');
    const P = engine('P', 'n \\mapsto (x \\mapsto nx)');
    expect(
      f
        .box(['Apply', ['Subscript', 'f', 1], 2])
        .evaluate()
        .toString()
    ).toBe('22');
    expect(
      P.box(['Apply', ['Subscript', 'P', 2], 3])
        .evaluate()
        .toString()
    ).toBe('6');
  });
});

describe('a symbol declared `any` that holds a function', () => {
  // CE-4067. The raw form is boxed, because `ce.parse()` already reads a call.
  const pair = (head: string, arg: string | number): any => [
    'InvisibleOperator',
    head,
    ['Delimiter', arg],
  ];

  test('is applied, and a stored body follows its value', () => {
    const ce = new ComputeEngine();
    ce.declare('f', 'any');
    ce.declare('k', 'any');
    ce.assign('k', 3);
    ce.assign('f', ce.box(['Function', ['Add', 'x', 1], 'x']));
    ce.assign('g', ce.box(['Function', pair('f', 't'), 't']));
    const values = () =>
      [pair('f', 2), pair('k', 2), ['g', 2]].map((x) =>
        ce
          .box(x as any)
          .evaluate()
          .toString()
      );
    expect(values()).toEqual(['3', '6', '3']);
    ce.assign('f', 3);
    expect(values()).toEqual(['6', '6', '6']);
    ce.assign('f', ce.box(['Function', ['Add', 'x', 10], 'x']));
    expect(values()).toEqual(['12', '6', '12']);
  });
});
