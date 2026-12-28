import { programName } from '../../src/common/program-names.js';
import { operand } from '../../src/math-json/utils.js';
import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil.js';
import { parseEpsil } from '../../src/epsil/parse-epsil.js';
import { serializeEpsil } from '../../src/epsil/serialize-epsil.js';
import { definitionSites } from '../../src/epsil/definition-sites.js';

//
// The `hold` definition prefix — `hold f(e) = …` / `hold function f(e) { … }`.
//
// A hold function's arguments are bound to its parameters AS WRITTEN
// (canonical, bound in the caller's scope, unevaluated) and evaluate where
// the body reads them (call-by-name). It lowers to `DefineFunction`'s
// attributes operand `{hold: True}`, which installs a `lazy` operator
// definition in clause storage (single-clause), and the clause selector
// applies the literal with `holdArguments`. See `src/epsil/docs/control-flow.md`,
// "Hold functions".
//

function fresh() {
  const ce = new ComputeEngine();
  const run = (source: string) => executeEpsil(ce, source);
  const value = (source: string) => run(source).value?.json;
  const messages = (source: string) =>
    run(source).diagnostics.map((d) => d.message[0]);
  return { ce, run, value, messages };
}

describe('hold: arguments arrive unevaluated', () => {
  test('a structural operator sees the argument expression (math form)', () => {
    const { value } = fresh();
    expect(value('let a = 3; hold f(e) = Head(e); f(a + 1)')).toBe('Add');
    // The same body without `hold` receives the VALUE 4.
    expect(value('g(e) = Head(e); g(a + 1)')).toBe('Integer');
  });

  test('block form, and reading the parameter evaluates the argument', () => {
    const { value } = fresh();
    expect(
      value('let a = 3; hold function tw(e) { let v = e; v * v }; tw(a + 1)')
    ).toBe(16);
    // Call-by-name: each read evaluates the argument again.
    expect(value('hold twice(e) = e + e; twice(a + 1)')).toBe(8);
  });

  test('a bare unbound symbol and a symbolic term are applied, not left inert', () => {
    const { value } = fresh();
    expect(value('hold id(e) = e; id(q)')).toBe('q');
    expect(value('id(q + 1)')).toEqual(['Add', 'q', 1]);
    expect(value('hold t(e) = Tail(e); t(q + 1)')).toEqual([
      'Sequence',
      'q',
      1,
    ]);
  });

  test('the argument is not evaluated unless the body reaches it', () => {
    const { value } = fresh();
    // `Random()` under a hold parameter draws only when the body reads it.
    expect(
      value(
        'let a = 3; hold unless(cond, body) = if !cond { body } else { Nothing }; unless(a < 5, Random())'
      )
    ).toBe('Nothing');
    const drawn = value('unless(a > 5, Random())');
    expect(typeof drawn).toBe('number');
  });

  test('typed parameters check the argument EXPRESSION type', () => {
    const { value } = fresh();
    expect(value('hold k(e: integer) = e; k(3)')).toBe(3);
    expect(value('let n = 2; k(n + 1)')).toBe(3);
    const bad = value('k("s")');
    expect(Array.isArray(bad) && bad[0]).toBe('Error');
  });

  test('`.N()` threads through a hold call', () => {
    const { run, value } = fresh();
    expect(run('hold n(e) = e; N(n(Pi))').value.re).toBeCloseTo(Math.PI, 12);
    // Without N the exact form is kept.
    expect(value('n(Pi)')).toBe('Pi');
  });
});

describe('hold: single-clause and other refusals', () => {
  test('a literal parameter is refused at parse time and the prefix dropped', () => {
    const { run } = fresh();
    const r = run('hold m(0) = 1');
    expect(r.diagnostics.map((d) => d.message[0])).toContain(
      'hold-literal-parameter'
    );
  });

  test('a second clause of a hold function is refused (either order)', () => {
    const { value } = fresh();
    const e1 = value('hold p(e) = e; p(x, y) = 2*x');
    expect(Array.isArray(e1) && e1[1]).toBe("'hold-single-clause'");
    const e2 = value('q(x) = 2*x; hold q(e, f) = e');
    expect(Array.isArray(e2) && e2[1]).toBe("'hold-single-clause'");
  });

  test('a same-domain redefinition replaces in place across programs', () => {
    const { value } = fresh();
    expect(value('let a = 3; hold r(e) = Head(e); r(a + 1)')).toBe('Add');
    expect(value('r(e) = Head(e); r(a + 1)')).toBe('Integer');
    expect(value('hold r(e) = Head(e); r(a + 1)')).toBe('Add');
  });

  test('a generic literal cannot be a hold function (box route and Epsil)', () => {
    const { value } = fresh();
    const e = value('hold function id<T>(x: T) -> T { x }');
    expect(Array.isArray(e) && e[1]).toBe("'hold-unsupported'");
  });

  test('a literal parameter is refused on the MathJSON route too', () => {
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'DefineFunction',
        'm',
        ['Function', 1, ['Typed', 'z', { str: '0' }]],
        { dict: { hold: 'True' } },
      ])
      .evaluate();
    expect(r.json).toEqual(
      expect.arrayContaining(['Error', "'hold-literal-parameter'"])
    );
  });

  test('About labels a hold function', () => {
    const { run } = fresh();
    // `About` returns a dictionary; assert on its serialized form.
    expect(run('hold f(e) = e + 1; About(f)').value.toString()).toContain(
      'hold function'
    );
  });

  test('the held argument is CANONICAL: literal arithmetic is already folded', () => {
    const { value } = fresh();
    expect(value('hold r(e) = Head(e); r(1 + 1)')).toBe('Integer');
    expect(value('r(2 * q)')).toBe('Multiply');
  });
});

describe('hold: forwarding a held argument to another hold function', () => {
  // A held argument that names a CALLER-FRAME binding (the caller's own hold
  // parameter, or a `let` local of its body) is inlined at the call boundary,
  // because a call frame chains to the callee's defining scope and never to
  // the caller's — left as the symbol, the callee could not resolve it.
  test('same parameter name, and a different one', () => {
    const { value } = fresh();
    expect(
      value('let a = 3; hold p1(e) = Head(e); hold p2(e) = p1(e); p2(a + 1)')
    ).toBe('Add');
    expect(value('hold p3(x) = p1(x); p3(a + 1)')).toBe('Add');
    expect(value('hold p4(x) = p1(x * 2); p4(a + 1)')).toBe('Multiply');
  });

  test('evaluation through the forwarded argument resolves fully', () => {
    const { value } = fresh();
    expect(
      value('let a = 3; hold q1(e) = e + 1; hold q3(x) = q1(x); q3(a + 1)')
    ).toBe(5);
    // Through a `let` local of the forwarding body.
    expect(value('hold q4(x) = do { let y = x; q1(y) }; q4(a + 1)')).toBe(5);
    expect(value('hold t(e) = Tail(e); hold t2(x) = t(x); t2(a * b)')).toEqual([
      'Sequence',
      'a',
      'b',
    ]);
  });

  test('bindings the callee CAN reach stay symbolic', () => {
    const { value } = fresh();
    // A top-level `let` is on the callee's chain: `e` is bound to `a + 1`.
    expect(value('let a = 3; hold f(e) = Head(e); f(a + 1)')).toBe('Add');
    // A hold function defined INSIDE a function reaches that frame's `n`.
    expect(
      value('function outer(n) { hold inner(e) = e + n; inner(a) }; outer(10)')
    ).toBe(13);
  });
});

describe('hold: Latex reads a held argument as written (CE-3872)', () => {
  // The LaTeX in a value of `Latex`, in each element of a list.
  const latexIn = (json: any): any => {
    if (typeof json === 'string') return json.replace(/^'|'$/g, '');
    if (json?.[0] === 'LatexString') return latexIn(json[1]);
    if (json?.[0] === 'List') return json.slice(1).map(latexIn);
    return json;
  };
  const latex = (source: string) => {
    const { value } = fresh();
    return latexIn(value(`let a = 3; hold show(e) = Latex(e); ${source}`));
  };
  const sum = '\\sum_{k=1}^4\\frac{1}{k^2}';

  test('the formula as written, not its value', () => {
    expect(
      latex(
        'hold show(e) = Latex(e)\n[show(sum(1/k^2, (k, 1, 4))), show($\\sum_{k=1}^{4} \\frac{1}{k^2}$)]'
      )
    ).toEqual([sum, sum]);
  });

  test('a line with the formula and its value', () => {
    const { run } = fresh();
    const text = run(
      'hold line(formula) = "{Latex(formula)} = {formula}"\nline(sum(1/k^2, (k, 1, 4)))'
    ).value;
    expect(latexIn(text?.json)).toContain('\\sum_{k=1}^4');
    expect(latexIn(text?.json)).toMatch(/ = 205\/144$/);
  });

  test('a symbol, a rest parameter, and an argument that is not evaluated', () => {
    expect(latex('show(a)')).toBe('a');
    expect(latex('hold all(...es) = Latex(es); all(a + 1, 2 * a)')).toBe(
      '\\bigl\\lbrack a+1, 2a\\bigr\\rbrack'
    );
    const { value } = fresh();
    expect(
      value(
        'let n = 0; function next() { n = n + 1; n }; hold show(e) = Latex(e); show(next()); n'
      )
    ).toBe(0);
  });

  test('every other operand gives the LaTeX of its value', () => {
    expect(latex('Latex(a + 1)')).toBe('4');
    expect(latex('Latex(a)')).toBe('3');
    expect(latex('f(e) = Latex(e); f(a + 1)')).toBe('4');
    expect(latex('hold f(e) = Latex(evaluate(e)); f(a + 1)')).toBe('4');
    expect(latex('hold function f(e) { let v = e; Latex(v) }; f(a + 1)')).toBe(
      '4'
    );
    expect(
      latex('function f(hold e, n) { [Latex(e), Latex(n)] }; f(a + 1, a + 1)')
    ).toEqual(['a+1', '4']);
  });

  test('forwarded, and with a local of the calling function', () => {
    expect(latex('hold twice(e) = show(e); twice(a + 1)')).toBe('a+1');
    expect(latex('function f(p) { show(p * a) }; f(2)')).toBe('2a');
  });

  test('with a `bind` parameter', () => {
    expect(
      latex('hold f(e, bind v) = [Latex(e), Latex(D(e, v))]; f(a * x^2, x)')
    ).toEqual(['ax^2', '2ax']);
    // The index of a comprehension of the body is not the argument.
    expect(
      latex('hold f(e, bind i) = [Latex(i) for i in 1..2]; f(1, a)')
    ).toEqual(['1', '2']);
  });

  test('in a comprehension that runs after the call has ended', () => {
    expect(latex('hold f(e) = [Latex(e) for i in 1..2]; f(a + 1)')).toEqual([
      'a+1',
      'a+1',
    ]);
    expect(latex('hold f(e) = [Latex(e) for i in 1..oo]; f(a + 1)[2]')).toBe(
      'a+1'
    );
    expect(
      latex('hold f(e, bind v) = [Latex(e) for i in 1..2]; f(a + 1, x)')
    ).toEqual(['a+1', 'a+1']);
    // The index `e` shadows the parameter.
    expect(latex('hold f(e) = [Latex(e) for e in 1..2]; f(a + 1)')).toEqual([
      '1',
      '2',
    ]);
  });

  test('with a `bind` parameter, an argument that names another parameter', () => {
    expect(
      latex('function f(hold e, bind v, a) { [Latex(e), a] }; f(a * x^2, x, 5)')
    ).toEqual(['ax^2', 5]);
  });

  test('an undecided result keeps the formula in its MathJSON', () => {
    const { ce, run } = fresh();
    const result = run(
      'let a = 3; hold f(e) = if u > 0 { Latex(e) } else { "no" }; f(a + 1)'
    ).value!;
    ce.assign('u', 1);
    expect(latexIn(result.evaluate().json)).toBe('a+1');
    expect(latexIn(ce.box(result.json).evaluate().json)).toBe('a+1');
    expect(latexIn(result.subs({ a: 12 }).evaluate().json)).toBe('a+1');
  });

  test('a parameter that the body assigns', () => {
    expect(latex('hold function f(e) { e = 7; Latex(e) }; f(a + 1)')).toBe('7');
    // The operands are read from left to right.
    expect(
      latex('hold function f(e) { Latex(e, do { e = 7; 0 }) }; f(a + 1)')
    ).toBe('a+10');
  });

  test('a closure that reads the parameter after the call', () => {
    expect(
      latex(
        'let g = () => 0; hold function f(e) scope { g = () => Latex(e); g() }; [f(a + 1), g()]'
      )
    ).toEqual(['a+1', 'a+1']);
  });

  test('the asynchronous route', async () => {
    const result = await executeEpsilAsync(
      new ComputeEngine(),
      'let a = 3; hold f(e) = Latex(e); hold g(e, bind v) = Latex(e); hold h(e) = [Latex(e) for i in 1..1]; [f(a + 1), g(a + 1, x), h(a + 1)[1]]'
    );
    expect(latexIn(result.value?.json)).toEqual(['a+1', 'a+1', 'a+1']);
  });
});

describe('hold: contextual keyword and lowering', () => {
  test('`hold` stays an ordinary identifier', () => {
    const { value } = fresh();
    expect(value('let hold = 5; hold + 1')).toBe(6);
    expect(value('hold(2)')).toEqual(
      expect.arrayContaining(['Error']) // 5(2): not a function
    );
    expect(value('h(hold) = hold * 2; h(4)')).toBe(8);
  });

  test('lowers to a DefineFunction attributes operand', () => {
    const [expr, diags] = parseEpsil('hold f(e) = Head(e)');
    expect(diags).toHaveLength(0);
    const json = JSON.parse(
      JSON.stringify(operand(expr, 1), (k, v) =>
        k === 'sourceOffsets' ? undefined : v
      )
    );
    expect(json).toEqual({
      fn: [
        'DefineFunction',
        { sym: 'f' },
        { fn: ['Function', { fn: ['Head', { sym: 'e' }] }, { sym: 'e' }] },
        {
          fn: [
            'Dictionary',
            { fn: ['KeyValuePair', { sym: 'hold' }, { sym: 'True' }] },
          ],
        },
      ],
    });
  });

  test('serializes back with the prefix, in both forms and both dictionary encodings', () => {
    for (const src of [
      'hold f(e) = head(e)',
      'hold function g(e, n) random -> integer {e + n}',
      'hold k(e: integer) -> integer = e',
    ]) {
      const [expr] = parseEpsil(src);
      expect(serializeEpsil(expr)).toBe(src);
    }
    expect(
      serializeEpsil([
        'DefineFunction',
        'f',
        ['Function', ['Head', 'e'], 'e'],
        { dict: { hold: 'True' } },
      ])
    ).toBe('hold f(e) = head(e)');
    // An attribute the language cannot spell falls back to the call form.
    expect(
      serializeEpsil([
        'DefineFunction',
        'f',
        ['Function', ['Head', 'e'], 'e'],
        { dict: { other: 'True' } },
      ])
    ).toMatch(/^DefineFunction\(/);
  });

  test('box route: the attribute installs a lazy definition', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.box([
      'DefineFunction',
      'f',
      ['Function', ['Head', 'e'], 'e'],
      { dict: { hold: 'True' } },
    ]).evaluate();
    expect(ce.box(['f', ['Add', 'a', 1]]).evaluate().json).toBe('Add');
    expect(ce.lookupDefinition('f')?.operator?.lazy).toBe(true);
    // Parse route (LaTeX): same definition, same behavior.
    expect(ce.parse('f(a+1)').evaluate().json).toBe('Add');
  });

  test('a host `lazy: true` definition backed by a literal binds as written too', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.declare('hf', {
      lazy: true,
      signature: '(unknown) -> unknown',
      evaluate: ce.box(['Function', ['Head', 'e'], 'e']),
    });
    expect(ce.box(['hf', ['Add', 'a', 1]]).evaluate().json).toBe('Add');
  });
});

//
// Definition attributes beyond `hold`: `bind` parameters, the algebraic
// words of the specifier slot, and the doc-comment description — all carried
// by the same `DefineFunction` attributes operand.
//

describe('bind: bound-variable parameters of a hold function', () => {
  test('the caller names the bound variable; the body binder uses it', () => {
    const { value } = fresh();
    expect(
      value(
        'hold mySum(body, bind i, n) = Sum(body, (i, 1, n)); mySum(k^2, k, 3)'
      )
    ).toBe(14);
    // A global `k` does not leak in: the call node declares its own `k`.
    expect(value('let k = 5; mySum(k^2, k, 3)')).toBe(14);
    // Another free symbol in the body argument still resolves normally.
    expect(value('mySum(k * j, j, 3)')).toBe(30);
  });

  // CE-3812: the call binds the symbol in its own scope, and a value that
  // leaves the call holds the symbol of the caller.
  describe('the value of the call is an expression in the symbol of the caller', () => {
    const SAME = 'hold same(e, bind v) = e; ';

    function lines(source: string): string[] {
      const { ce, run } = fresh();
      const output: string[] = [];
      ce.effects = {
        console: { log: (line) => void output.push(line), readLine: () => '' },
      };
      expect(run(source).diagnostics).toEqual([]);
      return output;
    }

    test('the witness of the issue', () => {
      expect(
        lines(`hold same(e, bind v) = e
let r = same(x^2, x)
print(r, r - x^2, r === x^2)
hold dd(e, bind v) = D(e, v)
print(dd(x^3, x) - 3x^2)`)
      ).toEqual(['x^2 0 true', '0']);
    });

    test('several bind parameters, nested calls and held parameters', () => {
      expect(
        lines(`hold same(e, bind v) = e
hold outer(e, bind u) = same(e, u)
hold two(e, bind u, bind v) = e + u * v
function part(hold e, bind v, n) { e + n }
print(outer(x^2, x) - x^2)
print(two(x + y, x, y) - x - y - x * y)
print(part(x^2, x, 1 + 1) - x^2)`)
      ).toEqual(['0', '0', '2']);
    });

    test('a variable with a value does not reach the call, and the value of the call reads it, as with `D`', () => {
      const { value } = fresh();
      expect(value(`${SAME} let z = 5; same(z^2, z)`)).toEqual([
        'Power',
        'z',
        2,
      ]);
      expect(value('let r = same(z^2, z); r')).toBe(25);
      expect(value('let d = D(z^2, z); d')).toBe(10);
    });

    test('a parameter, a local or an index of the caller gets its value', () => {
      const { value } = fresh();
      expect(value(`${SAME} function f(x) { same(x^2, x) }; f(3)`)).toBe(9);
      expect(value('function g(t) { let x = 7; same(x^2, x) + t }; g(3)')).toBe(
        52
      );
      expect(value('sum(same(k^2, k), (k, 1, 3))')).toBe(14);
    });

    test('the value of a parameter is evaluated, also for an argument with the same name', () => {
      expect(
        lines(`hold same(e, bind v) = e
function p(x) { same(x^2, x) }
function s(x) { same(sin(x), x) }
function local(x) { let y = same(x^2, x); y }
print(p(1.5), s(0), s(0) === 0, local(1.5))
print(p(x + 1), local(x + 1))`)
      ).toEqual(['2.25 0 true 2.25', '(x + 1)^2 (x + 1)^2']);
    });

    test('a list, a dictionary, a function and a lazy collection that reads a local', () => {
      expect(
        lines(`hold l(e, bind v) = [e, v]
print(l(x^2, x) - [x^2, x])
hold d(e, bind v) = {a: e}
print(d(x^2, x).a - x^2)
hold f(e, bind v) = t => e + t
print((f(x^2, x))(1) - x^2)
hold c(e, bind v, n) = do { let k = n + 1; [e * t * k for t in 1..3] }
let r = c(x^2, x, 2)
print(r, r[2] - 6x^2)`)
      ).toEqual(['[0,0]', '0', '1', '[3x^2,6x^2,9x^2] 0']);
    });

    test('the asynchronous and the numeric routes', async () => {
      const { ce, run } = fresh();
      run(SAME);
      const square = ce.parse('x^2');
      const call = ce.box(['same', ['Power', 'x', 2], 'x']);
      expect(call.evaluate().isSame(square)).toBe(true);
      expect((await call.evaluateAsync()).isSame(square)).toBe(true);
      expect(call.N().isSame(square)).toBe(true);
    });

    // CE-4120: the variable of an operator of the body is the variable of the
    // call, also after the value leaves the operator.
    describe('in a function, the value holds the value of the parameter', () => {
      test('the witnesses of the issue', () => {
        expect(
          lines(`hold dd(e, bind v) = D(e, v)
function f(x) { D(x^3, x) }
function g(x) { dd(x^3, x) }
print(f(3), g(3))`)
        ).toEqual(['27 27']);
        expect(
          lines(`hold ii(e, bind v) = Integrate(e, v)
function g(x) { ii(x^2, x) }
print(g(3))`)
        ).toEqual(['9']);
        expect(
          lines(`hold same(e, bind v) = e
hold outer(e, bind u) = same(e, u)
function g(x) { outer(sin(x), x) }
print(g(0))`)
        ).toEqual(['0']);
        expect(
          lines(`hold h(e, bind v) = y => e + y
function g(x) { h(x^2, x) }
print(g(3), g(3)(1), g(y)(1))`)
        ).toEqual(['(y) => y + 9 10 y^2 + 1']);
        expect(
          lines(`hold h(e, bind v) = [e * t for t in 1..2]
function g(x) { h(x^2, x) }
print(g(3), g(t))`)
        ).toEqual(['[9,18] [t^2,2t^2]']);
      });

      test('the asynchronous route', async () => {
        const { ce, run } = fresh();
        run(`hold dd(e, bind v) = D(e, v)
function g(x) { dd(x^3, x) }
hold h(e, bind v) = y => D(e, v) + y
function k(x) { h(x^2, x)(1) }`);
        expect((await ce.box(['g', 3]).evaluateAsync()).re).toBe(27);
        expect((await ce.box(['k', 3]).evaluateAsync()).re).toBe(7);
      });

      test('an argument with the name of the parameter, a local, an index, several variables', () => {
        expect(
          lines(`hold dd(e, bind v) = D(e, v)
function g(x) { dd(x^3, x) }
print(g(x + 1), g(x^2), map(g, [1, 2]))
function local(t) { let x = 3; dd(x^3, x) + t }
print(local(1), sum(dd(k^3, k), (k, 1, 2)))
hold two(e, bind u, bind v) = D(e, u) + v
function s(x, y) { two(x^2 * y^3, y, x) }
print(s(2, 3))
hold r(e, bind v, n) = if n == 0 { e } else { r(D(e, v), v, n - 1) }
function t(x) { r(x^4, x, 2) }
print(t(3))`)
        ).toEqual(['3(x + 1)^2 3x^4 [3,12]', '28 15', '110', '108']);
      });

      test('a name that the body reads stays the name of the scope of the function', () => {
        expect(
          lines(`hold a(e, bind v) = D(e, v) + x
function g(x) { a(x^3, x) }
print(g(3))
hold b(e, bind v) = D(x^2, x) + e
function h(x) { b(x^3, x) }
print(h(3))
hold c(e, bind v) = factor(x^2 + 2x + 1) + e
function k(x) { c(x^3, x) }
print(k(3))`)
        ).toEqual(['x + 27', '2x + 27', '(x + 1)^2 + 27']);
        expect(
          lines(`let x = 10
hold function a(e, bind v) {
  let r = [D(e, v), x]
  let f = t => D(e, v) + x + t
  [f(1), r[1], r[2]]
}
function g(x) { a(x^3, x) }
print(g(3), a(w^2, w))`)
        ).toEqual(['[38,27,10] [2w + 11,2w,10]']);
      });

      test('a function of the body that binds the `bind` parameter again', () => {
        expect(
          lines(`hold h(e, bind v) = v => D(e, v)
function g(x) { h(x^3, x) }
print(h(w^3, w)(2), h(x^3, x)(2), g(3)(2))
hold ii(e, bind v) = v => Integrate(e, v)
function k(x) { ii(x^2, x) }
print(ii(w^2, w)(3), k(6)(3))
hold m(e, bind v) = map(v => D(e, v), [1, 2])
function l(x) { m(x^3, x) }
print(m(w^3, w), l(3))
hold function f(e, bind v, a) { let f = v => D(e, v); f(a) }
function n(x) { f(x^3, x, 2) }
print(f(w^3, w, 2), n(3))
hold s(e, bind v) = v => sum(D(e, v) * k, (k, 1, 2))
print(s(w^3, w)(2))`)
        ).toEqual(['12 12 12', '9 9', '[3,12] [3,12]', '12 12', '36']);
      });

      test('a `bind` parameter that the body assigns, and one that it does not use', () => {
        expect(
          lines(`hold function a(e, bind v) { v = 5; [e, D(e, v)] }
function g(x) { let r = a(x^2, x); [r, x] }
let w = 2
print(g(3), a(w^2, w), w)`)
        ).toEqual(['[[25,10],3] [25,10] 2']);
        // The assigned value names the variable: it is the one of the caller.
        expect(
          lines(`hold function a(e, bind v) { v = v + 1; [v, e, D(e, v)] }
function g(x) { a(x^2, x) }
print(a(w^2, w), g(3))
hold function b(e, bind v) { v = v + 1; v = 2v; [v, integrate(2e, v)] }
function k(x) { b(x, x) }
print(b(w, w), k(3))
hold function c(e, bind v) { v = v + 1; [y => e + y, z => D(e, v) + z] }
function l(x) { c(x^2, x) }
let p = c(w^2, w)
let q = l(3)
print(p[1](0), p[2](0), q[1](0), q[2](0))
hold function d(e, bind v) { v = v + 1; map(y => e + y, [0, 1]) }
function m(x) { d(x^2, x) }
print(d(w^2, w), m(3))`)
        ).toEqual([
          '[w + 1,(w + 1)^2,2(w + 1)] [4,16,8]',
          // The value of `v` is put in the integral `v^2`, and the result is
          // evaluated.
          '[2(w + 1),4(w + 1)^2] [8,64]',
          '(w + 1)^2 2w + 2 16 8',
          '[(w + 1)^2,(w + 1)^2 + 1] [16,17]',
        ]);
        // The assigned value goes everywhere in the value of the call.
        expect(
          lines(`hold dd(e, bind v) = D(e, v)
hold function a(e, bind v) { v = 5; [dd(e, v), e] }
function g(x) { a(x^3, x) }
print(a(w^3, w), g(3))
hold function b(e, bind v) { v = v + 1; [dd(e, v), e] }
function k(x) { b(x^3, x) }
print(b(w^3, w), k(3))
hold function c(e, bind v) { v = 5; Series(e, v, 0, 3) }
function l(x) { c(sin(x), x) }
print(c(sin(w), w), l(3))
hold function d(e, bind v) { v = 5; {a: e, b: (y => D(e, v) + e + y)} }
function m(x) { d(x^2, x) }
let p = d(w^2, w)
let q = m(3)
print(p.a, p.b(0), q.a, q.b(0))
hold function f(e, bind u, bind v) {
  u = v
  v = 2
  [e, D(e, u), D(e, v), y => D(e, u) + y]
}
function n(x, y) { let r = f(x^2 * y^3, x, y); [r[1], r[2], r[3], r[4](0)] }
print(n(3, 4))
hold function h(e, bind v) { v = 5; if c > 0 { 1 } else { e } }
function o(x) { h(x^2, x) }
print(o(3))`)
        ).toEqual([
          '[75,125] [75,125]',
          '[3(w + 1)^2,(w + 1)^3] [48,64]',
          '-95/6 + BigO(3125) -95/6 + BigO(3125)',
          '25 35 25 35',
          '[128,64,192,64]',
          'If(0 < c, {1}, {25})',
        ]);
        const { value } = fresh();
        expect(
          value(`let z = 5
hold first(e, bind u, bind v) = e
function g(x) { first(z^2, z, x) }
g(3)`)
        ).toEqual(value('first(z^2, z, y)'));
      });

      // CE-4227: a local keeps the value that it had when it was stored.
      test('a value stored before the body assigns the `bind` parameter', () => {
        expect(
          lines(`hold function h(e, bind v) { let r = D(e, v); v = 5; r }
function g(x) { h(x^2, x) }
print(g(3))`)
        ).toEqual(['6']);
        expect(
          lines(`hold function h(e, bind v) { let r = D(e, v); v = 5; r }
print(h(w^2, w), sum(h(k^2, k), (k, 1, 3)))
hold function a(e, bind v) {
  let r = D(e, v)
  v = v + 1
  let s = D(e, v)
  v = v + 1
  [r, s, D(e, v)]
}
function a1(x) { a(x^2, x) }
print(a1(3), a(w^2, w))
hold function b(e, bind v) { let q = v; const r = [e, 1]; v = 5; [q, r, v, e] }
function b1(x) { b(x^2, x) }
print(b1(3), b(w^2, w))
hold function c(e, bind v) { let r = D(e, v); let s = D(r, v); v = 5; [r, s] }
function c1(x) { c(x^3, x) }
print(c1(3), c(w^3, w))
hold function d(e, bind u, bind v) {
  let a = D(e, u)
  let b = D(e, v)
  (u, v) := (v, u)
  [a, b, u, v, e]
}
function d1(x, y) { d(x^2 * y, x, y) }
print(d1(3, 4), d(p^2 * q, p, q))
hold function f(e, bind v) { let r = {a: D(e, v)}; v = 5; r.a }
function f1(x) { f(x^2, x) }
print(f1(3), f(w^2, w))`)
        ).toEqual([
          '2w 12',
          '[6,8,10] [2w,2(w + 1),2(w + 2)]',
          '[3,[9,1],5,25] [w,[w^2,1],5,25]',
          '[27,18] [3w^2,6w]',
          '[24,9,4,3,48] [2p * q,p^2,q,p,p * q^2]',
          '6 2w',
        ]);
      });

      test('a value that a block, a function or a loop holds when the body assigns the `bind` parameter', () => {
        expect(
          lines(`hold function a(e, bind v) {
  let r = D(e, v)
  do { let s = D(e, v) + 1; v = 5; r + s }
}
function a1(x) { a(x^2, x) }
print(a1(3), a(w^2, w))
hold function b(e, bind v) {
  let f = do { let r = D(e, v); () => r }
  v = 5
  f()
}
function b1(x) { b(x^2, x) }
print(b1(3), b(w^2, w))
hold function c(e, bind v) { let f = t => { v = 5; t }; f(D(e, v)) }
function c1(x) { c(x^2, x) }
print(c1(3), c(w^2, w))
hold function d(e, bind v) {
  let z = 0
  for t in [D(e, v)] { v = 5; z = t }
  z
}
function d1(x) { d(x^2, x) }
print(d1(3), d(w^2, w))
hold function f(e, bind v) { let r = map(y => e + y, 0..oo); v = 5; r[1] }
function f1(x) { f(x^2, x) }
print(f1(3), f(w^2, w))
hold function i(e, bind v) {
  let r = map(y => D(e, v) + y, 0..oo)
  v = 5
  let s = map(y => D(e, v) + y, 0..oo)
  v = 7
  [r[1], s[1]]
}
function i1(x) { i(x^2, x) }
print(i1(3))`)
        ).toEqual(['13 4w + 1', '6 2w', '6 2w', '6 2w', '9 w^2', '[6,10]']);
        // A function reads the variable when it is called, as a function that
        // reads a parameter does.
        expect(
          lines(`hold function a(e, bind v) {
  let f = y => D(e, v) + y
  let r = [D(e, v), y => v + y]
  v = 5
  [f(0), r[1], r[2](0)]
}
function a1(x) { a(x^2, x) }
print(a1(3), a(w^2, w))`)
        ).toEqual(['[10,6,5] [10,2w,5]']);
        expect(
          lines(`type Box = tuple<item: any>
hold function a(e, bind v) { let b = Box(y => v + y); v = 5; b.item(0) }
function a1(x) { a(x^2, x) }
print(a1(3))`)
        ).toEqual(['5']);
        const { ce, run } = fresh();
        run(`hold function h(e, bind v) {
  let r = if c > 0 { D(e, v) } else { 0 }
  v = 5
  r
}
function g(x) { h(x^2, x) }`);
        const undecided = ce.box(['g', 3]).evaluate();
        ce.assign('c', 1);
        expect(undecided.evaluate().re).toBe(6);
      });

      test('a derivative in an undecided branch, when the caller passes a symbol with no value', () => {
        // CE-4443, the second witness of the issue.
        const { ce, value } = fresh();
        const branch =
          value(`hold function h(e, bind v) { let r = if c > 0 { D(e, v) } else { 0 }; v = 5; r }
h(w^2, w)`);
        expect(ce.box(branch!).toString()).toBe(
          'If(0 < c, {((w) => D(w^2, w))|_(w)}, {0})'
        );
        const pair = ce.box(
          value(`hold function k(e, bind v) {
  let r = if c > 0 { D(e, v) } else { 0 }
  v = v + 1
  let s = if c > 0 { D(e, v) } else { 0 }
  v = v + 1
  [r, s, D(r, v)]
}
k(w^3, w)`)!
        );
        ce.assign('c', 1);
        expect(ce.box(branch!).evaluate().toString()).toBe('2w');
        expect(pair.evaluate().toString()).toBe('[3w^2,3(w + 1)^2,6(w + 2)]');
      });

      test('a value that is held when a function of the body assigns the `bind` parameter', () => {
        expect(
          lines(`hold function a(e, bind v) {
  let f = () => { v = 5; 0 }
  do { let s = D(e, v); f(); s }
}
function a1(x) { a(x^2, x) }
print(a1(3), a(w^2, w))
hold function b(e, bind v) {
  let f = () => { v = 5; 0 }
  let z = 0
  for t in [D(e, v)] { f(); z = t }
  z
}
function b1(x) { b(x^2, x) }
print(b1(3), b(w^2, w))
hold function c(e, bind v) scope {
  let out = 0
  let bump = () => { v = v + 1; 0 }
  for i in 1..3 { let s = D(e, v); bump(); out = out + s }
  out
}
function c1(x) scope { c(x^2, x) }
print(c1(3))
function apply2(p, f) scope { f(); p }
hold function d(e, bind v) scope { apply2(D(e, v), () => { v = 5; 0 }) }
function d1(x) scope { d(x^2, x) }
print(d1(3))`)
        ).toEqual(['6 2w', '6 2w', '24', '6']);
      });

      // CE-4447: the variable of a call stands for the variable of its caller.
      test('a value stored before a function assigns the variable of the caller', () => {
        // The witness of the issue.
        expect(
          lines(`function inner(hold e, bind v, f) scope { let r = D(e, v); f(); [r, D(e, v)] }
function outer(hold e, bind v) scope {
  let k = () => { v = 5; 0 }
  let q = inner(e, v, k)
  [q, D(e, v)]
}
function g(x) scope { outer(x^2, x) }
print(g(3))`)
        ).toEqual(['[[6,10],10]']);
      });

      /** The body of `inner`, which calls `f` to assign the variable of the
       * caller, and its value at 3 and at a symbol. */
      const CALLER_ASSIGNS: [body: string, at3: string, atSymbol: string][] = [
        ['let r = D(e, v); f(); [r, D(e, v), v]', '[6,10,5]', '[2w,10,5]'],
        ['[D(e, v), f(), D(e, v)]', '[6,0,10]', '[2w,0,10]'],
        [
          'let z = 0; for t in [D(e, v), D(e, v) + 1] { f(); z = t }; z',
          '7',
          '2w + 1',
        ],
        ['pass(D(e, v), f)', '[6,0,6]', '[2w,0,2w]'],
        // A function reads the variable when it is called.
        ['let r = [v, y => v + y]; f(); [r[1], r[2](0)]', '[3,5]', '[w,5]'],
        // The parameter that the body assigned does not stand for it any more.
        ['v = 7; let r = D(e, v); f(); [r, v]', '[14,7]', '[14,7]'],
      ];
      test.each(CALLER_ASSIGNS)(
        'the caller assigns its variable during: %s',
        (body, at3, atSymbol) => {
          const inner = `function pass(p, f) scope { [p, f(), p] }
function inner(hold e, bind v, f) scope { ${body} }`;
          // The variable of the caller is the one of a call, a parameter or a local.
          for (const caller of [
            `function outer(hold e, bind v) scope { let k = () => { v = 5; 0 }; inner(e, v, k) }
function g(x) scope { outer(x^2, x) }`,
            `function mid(hold e, bind v, f) scope { inner(e, v, f) }
function outer(hold e, bind v) scope { let k = () => { v = 5; 0 }; mid(e, v, k) }
function g(x) scope { outer(x^2, x) }`,
            `function g(x) scope { let k = () => { x = 5; 0 }; inner(x^2, x, k) }`,
            `function g(y) scope { let x = y; let k = () => { x = 5; 0 }; inner(x^2, x, k) }`,
          ])
            expect(
              lines(`${inner}\n${caller}\nprint(g(3))\nprint(g(w))`)
            ).toEqual([at3, atSymbol]);
        }
      );

      test('the caller assigns its variable several times', () => {
        expect(
          lines(`function inner(hold e, bind v, f) scope {
  let r = D(e, v)
  for i in 1..3 { f(); r = r + D(e, v) }
  r
}
function g(x) scope { let k = () => { x += 1; 0 }; inner(x^2, x, k) }
print(g(3))
function h(hold e, bind v, f, n) scope {
  let r = D(e, v)
  if n > 0 { f(); r = [r, h(e, v, f, n - 1), D(e, v)] }
  r
}
function o(hold e, bind v) scope { let k = () => { v = v + 1; 0 }; h(e, v, k, 2) }
function o1(x) scope { o(x^2, x) }
print(o1(3))
let x = 3
let k = () => { x = 5; 0 }
function p(hold e, bind v, f) scope { let r = D(e, v); f(); r }
print(p(x^2, x, k))`)
        ).toEqual(['36', '[6,[8,10,10],10]', '6']);
      });

      test('an assignment changes no value of another call of a recursive function', () => {
        // The inner call of `g` assigns the `x` of the outer one.
        for (const body of [
          'let r = D(e, v); let z = f(); [r, z, D(e, v)]',
          '[D(e, v), f(), D(e, v)]',
        ])
          expect(
            lines(`function inner(hold e, bind v, f) scope { ${body} }
function g(x, k0, n) scope {
  let k = () => { x = 100; 0 }
  let next = () => { if n > 0 { g(4, k, 0) } else { k0() } }
  inner(x^2, x, next)
}
print(g(3, () => 0, 1))`)
          ).toEqual(['[6,[8,0,8],200]']);
        // The last two calls of `h` read the 7 that one of them assigned.
        const { ce, value } = fresh();
        const kept = ce.box(
          value(`function h(hold e, bind v, f, n) scope {
  if n == 1 { v = 7 }
  let r = if c > 0 { D(e, v) } else { 0 }
  if n > 0 { [r, h(e, v, f, n - 1)] } else { f(); r }
}
function g(x) scope { let k = () => { x = 100; 0 }; h(x^2, x, k, 3) }
g(3)`)!
        );
        ce.assign('c', 1);
        expect(kept.evaluate().toString()).toBe('[6,[6,[14,14]]]');
        expect(
          lines(`function h(hold e, bind v, f, n) scope {
  if n == 1 { v = 7 }
  let r = D(e, v)
  if n > 0 { [r, h(e, v, f, n - 1)] } else { f(); [r, D(r, v)] }
}
function g(x) scope { let k = () => { x = 100; 0 }; h(x^2, x, k, 3) }
print(g(3))
function inner(hold e, bind v, f) scope { v = v + 1; f(); [v, D(e, v)] }
function outer(hold e, bind v) scope { let k = () => { v = 5; 0 }; [inner(e, v, k), v] }
print(outer(w^2, w))`)
        ).toEqual(['[6,[6,[14,[14,2]]]]', '[[w + 1,2(w + 1)],5]']);
      });

      test('a value that a function of an ended call holds, and a value next to an undecided branch', () => {
        expect(
          lines(`function make(p) { let q = p; () => q }
function inner(hold e, bind v, f) scope { let h = make(D(e, v)); f(); [h(), D(e, v)] }
function g(x) scope { let k = () => { x = 100; 0 }; inner(x^2, x, k) }
print(g(3))`)
        ).toEqual(['[6,200]']);
        // Each closure reads the variable of the call that made it.
        expect(
          lines(`function make(p) { let q = p; () => q }
function inner(hold e, bind v, f) scope { let h = make(D(e, v)); let z = f(); v = 50; [h(), z] }
function g(x, n) scope {
  let next = () => { if n > 0 { g(x + 1, n - 1) } else { 0 } }
  inner(x^2, x, next)
}
print(g(3, 2))`)
        ).toEqual(['[6,[8,[10,0]]]']);
        // The `y` of `mid` is not the one that `k` assigns.
        const { ce, value } = fresh();
        const kept = ce.box(
          value(`function inner(hold e, bind v, p, f) scope {
  let r = [p, if c > 0 { D(e, v) } else { 0 }]
  let s = p + (if c > 0 { D(e, v) } else { 0 })
  f()
  [r, s]
}
function outer(hold e, bind u, bind v) scope {
  let k = () => { (u, v) := (100, 200); 0 }
  mid(e, u, D(e, u), k)
}
function mid(hold e, bind u, p, f) scope { let y = 7; inner(y^2, y, p, f) }
function g(x, y) scope { outer(x^2 * y, x, y) }
g(3, 4)`)!
        );
        ce.assign('c', 0);
        expect(kept.evaluate().toString()).toBe('[[24,0],24]');
      });

      test('an undecided branch keeps the value that the variable of the caller had', () => {
        const { ce, value } = fresh();
        const kept = ce.box(
          value(`function pass(p, f) scope { [p, f(), p] }
function inner(hold e, bind v, f) scope {
  let b = if c > 0 { D(e, v) } else { 0 }
  [b, if c > 0 { D(e, v) } else { 0 }, pass(if c > 0 { D(e, v) } else { 0 }, f), b]
}
function outer(hold e, bind v) scope { let k = () => { v = 5; 0 }; inner(e, v, k) }
outer(w^2, w)`)!
        );
        ce.assign('c', 1);
        expect(kept.evaluate().toString()).toBe('[2w,2w,[2w,0,2w],2w]');
      });

      test('the caller assigns its variable, on the asynchronous route', async () => {
        const { ce, run } = fresh();
        run(`function inner(hold e, bind v, f) scope { let r = D(e, v); f(); [r, D(e, v)] }
function outer(hold e, bind v) scope { let k = () => { v = 5; 0 }; inner(e, v, k) }
function g(x) scope { outer(x^2, x) }`);
        expect((await ce.box(['g', 3]).evaluateAsync()).toString()).toBe(
          '[6,10]'
        );
      });

      test('a value that holds one node in many places is walked once', () => {
        expect(
          lines(`hold function h(e, bind v) {
  let r: any = [D(e, v), 1]
  for i in 1..60 { r = [r, r] }
  v = 5
  for i in 1..60 { r = r[1] }
  r
}
print(h(w^2, w))`)
        ).toEqual(['[2w,1]']);
      });

      test('a value stored before an assignment, on the asynchronous route', async () => {
        const { ce, run } = fresh();
        run(`hold function h(e, bind v) { let r = D(e, v); v = 5; r }
function g(x) { h(x^2, x) }`);
        expect((await ce.box(['g', 3]).evaluateAsync()).re).toBe(6);
      });

      // CE-4439: a store that outlives the call holds the argument.
      test('a value stored in a global or in an array has the argument of the function around the call', () => {
        expect(
          lines(`let G = 0
hold function p(e, bind v) scope { G = D(e, v); 0 }
function q(x) scope { p(x^2, x) }
print(q(3), G)`)
        ).toEqual(['0 6']);
        expect(
          lines(`hold function u(e, bind v) { let r = arrayFrom([0]); r[1] = D(e, v); v = 5; r[1] }
function y(x) { u(x^2, x) }
print(y(3))`)
        ).toEqual(['6']);
        // With a symbol of the caller, the value stays a formula in it.
        expect(
          lines(`hold function u(e, bind v) { let r = arrayFrom([0]); r[1] = D(e, v); v = 5; r[1] }
print(u(w^2, w))`)
        ).toEqual(['2w']);
        const { ce, value } = fresh();
        expect(
          value(`let G = 0
hold function p(e, bind v) scope { G = D(e, v); [G + D(e, v), D(G, v)] }
p(w^2, w)`)
        ).toEqual(value('[4w, 2]'));
        ce.assign('w', 4);
        expect(value('G')).toBe(8);
      });

      test('a value stored in a field, a collection or a tuple of targets that outlives the call', () => {
        expect(
          lines(`type Box = object{item: any}
hold function a(e, bind v) { let r = Box(item: 0); r.item = D(e, v); v = 5; r.item }
function a1(x) { a(x^2, x) }
print(a1(3), a(w^2, w))
let G: any = 0
hold function b(e, bind v) scope { G = {a: D(e, v), b: [v, e]}; v = 5; 0 }
function b1(x) scope { b(x^2, x) }
print(b1(3), G.a, G.b)
hold function c(e, bind v) scope { G = map(y => D(e, v) + y, 0..oo); v = 5; 0 }
function c1(x) scope { c(x^2, x) }
print(c1(3), G[2])
hold function d(e, bind v) scope {
  let r = 0
  (G, r) := (D(e, v), D(e, v))
  [G, r, D(r, v)]
}
function d1(x) scope { d(x^2, x) }
print(d1(3), G)
hold function f(e, bind v) scope { (v, G) := (5, D(e, v)); D(e, v) }
function f1(x) scope { f(x^2, x) }
print(f1(3), G)`)
        ).toEqual(['6 2w', '0 6 [3,9]', '0 7', '[6,6,2] 6', '10 6']);
      });

      test('a function that a stored value holds keeps the `bind` parameter', () => {
        expect(
          lines(`let G: any = 0
hold function a(e, bind v) scope { G = [D(e, v), y => v + y]; v = 5; 0 }
function a1(x) scope { a(x^2, x) }
print(a1(3), G[1], G[2](0))
hold function b(e, bind v) scope { G = y => D(e, v) + y; 0 }
function b1(x) scope { b(x^2, x) }
print(b1(3), G(1))`)
        ).toEqual(['0 6 5', '0 7']);
      });

      test('a store by a nested call, or by a function that the body calls', () => {
        expect(
          lines(`let G = 0
hold function p(e, bind v) scope { G = D(e, v); 0 }
hold function a(e, bind u) scope { p(e, u) }
function a1(x) scope { a(x^2, x) }
print(a1(3), G)
hold function dd(e, bind v) scope { D(e, v) }
hold function b(e, bind u) scope { G = dd(e, u); 0 }
function b1(x) scope { b(x^3, x) }
print(b1(3), G)
function put(t) scope { G = t; 0 }
hold function c(e, bind v) scope { put(D(e, v)) }
function c1(x) scope { c(x^2, x) }
print(c1(5), G)
function d(hold e, bind v, f) scope { f(D(e, v)); 0 }
function mid(f, x) scope { d(x^2, x, f) }
function d1(z) scope { let g = 0; mid(t => { g = t; 0 }, z); g }
print(d1(3))
for k in 1..2 { p(k^2, k) }
print(G)`)
        ).toEqual(['0 6', '0 27', '0 10', '6', '4']);
      });

      test('a variable that does not outlive the call can be differentiated again', () => {
        expect(
          lines(`let G = 0
function add1(t) { let z = t; z + 1 }
hold function a(e, bind v) { let G = D(e, v); [G, D(G, v), D(add1(D(e, v)), v)] }
function a1(x) { a(x^2, x) }
print(a1(3), G)
hold function b(e, bind v) scope {
  let g: any = 0
  let f = () => { g = D(e, v); 0 }
  f()
  D(g, v)
}
function b1(x) scope { b(x^2, x) }
print(b1(3))`)
        ).toEqual(['[6,2,2] 0', '2']);
      });

      test('a local with the name of an outer variable, and an element of a local list', () => {
        expect(
          lines(`let r = 1
hold function a(e, bind v) { let r = expand((D(e, v) + r)^2); D(r, v) }
function a1(x) { a(x^2, x) }
print(a1(3))
hold function b(e, bind v) {
  let (r, s) = (expand(D(e, v) + r), v)
  [r, D(r, v), D(s, v)]
}
function b1(x) { b(x^2, x) }
print(b1(3))
hold function c(e, bind v) {
  let m: any = [[0, 0], 0]
  let n = 0
  (m[1][1], n) := (D(e, v), 1)
  let k = m[1][1]
  [k, D(k, v), n]
}
function c1(x) { c(x^2, x) }
print(c1(3))
hold function d(e, bind v) {
  let m: any = [arrayFrom([0, 0]), 0]
  let n = 0
  (m[1][1], n) := (D(e, v), 1)
  v = 5
  [m[1][1], n]
}
function d1(x) { d(x^2, x) }
print(d1(3))
hold function f(e, bind v) {
  let cells = arrayFrom([0])
  let m: any = [cells]
  let n = 0
  let reset = () => { m = [[0]]; 1 }
  (m[1][1], n) := (D(e, v), reset())
  v = 5
  [cells[1], n]
}
function f1(x) { f(x^2, x) }
print(f1(3))`)
        ).toEqual(['28', '[7,2,1]', '[6,2,1]', '[6,1]', '[6,1]']);
      });

      test('a stored collection with a function and an undecided branch', () => {
        expect(
          lines(`let G: any = 0
hold function a(e, bind v) scope {
  G = [if v > 0 { D(e, v) } else { 0 }, y => y + v]
  v = 5
  0
}
function a1(x) scope { a(x^2, x) }
print(a1(3), G[1], G[2](0))
hold function b(e, bind v) scope {
  G = {a: if v > 0 { D(e, v) } else { 0 }, b: y => y + v}
  v = 5
  0
}
function b1(x) scope { b(x^2, x) }
print(b1(3), G.a, G.b(0))`)
        ).toEqual(['0 6 5', '0 6 5']);
        // The same in a local, with a condition that has no value yet.
        const { ce, run } = fresh();
        run(`hold function h(e, bind v) {
  let r = [if c > 0 { D(e, v) } else { 0 }, y => y]
  v = 5
  r[1]
}
function g(x) { h(x^2, x) }`);
        const undecided = ce.box(['g', 3]).evaluate();
        ce.assign('c', 1);
        expect(undecided.evaluate().re).toBe(6);
      });

      test('a store by a closure that an ended function made, or one of the calling function', () => {
        expect(
          lines(`function mk() scope { let n = 0; [t => { n = t; 0 }, () => n] }
let k = mk()
function p(hold e, bind v, s) scope { s(D(e, v)); 0 }
function a(hold e, bind u) scope { let s = k[1]; p(e, u, s) }
function a1(x) scope { a(x^2, x) }
print(a1(3), k[2]())
function b(hold e, bind u) scope {
  let g: any = 0
  let s = t => { g = t; 0 }
  p(e, u, s)
  [g, D(g, u)]
}
function b1(x) scope { b(x^2, x) }
print(b1(3))`)
        ).toEqual(['0 6', '[6,2]']);
      });

      test('a store keeps the number of a caller variable that has a value, as an assignment does', () => {
        expect(
          lines(`let w = 4
let G = 0
hold function p(e, bind v) scope { G = D(e, v); 0 }
p(w^2, w)
let H = D(w^2, w)
w = 6
print(G, H)`)
        ).toEqual(['8 8']);
      });

      test('a value with the symbol of the caller and the variable of the call', () => {
        const { value } = fresh();
        expect(value('hold a(e, bind v) = D(e, v) + x; a(x^2, x)')).toEqual(
          value('3x')
        );
      });

      test('a store that outlives the call, on the asynchronous route', async () => {
        const { ce, run } = fresh();
        run(`let G = 0
hold function p(e, bind v) scope { G = D(e, v); 0 }
function q(x) scope { p(x^2, x) }`);
        await ce.box(['q', 3]).evaluateAsync();
        expect(ce.box('G').evaluate().re).toBe(6);
      });

      // CE-4441: a value that no variable holds yet.
      test('an operand evaluated before the assignment has the earlier value', () => {
        // The first witness of the issue.
        expect(
          lines(`hold function s(e, bind v) { [D(e, v), do { v = 5; 0 }] }
function t(x) { s(x^2, x) }
print(t(3))`)
        ).toEqual(['[6,0]']);
      });

      test('the elements that a loop has not visited have the earlier value', () => {
        // The second witness of the issue.
        expect(
          lines(`hold function f(e, bind v) {
  let r = 0
  for t in [D(e, v), D(e, v) + 1] { v = 5; r = t }
  r
}
function f1(x) { f(x^2, x) }
print(f1(3))`)
        ).toEqual(['7']);
      });

      /** The body of a `hold` function called with `(x^2, x)` at 3, and the value,
       * which is the one of the function that has the same body with `x` in place
       * of the `bind` parameter. */
      const BODIES: [body: string, value: string][] = [
        ['(D(e, v), do { v = 5; 0 })', '(6, 0)'],
        ['{a: D(e, v), b: do { v = 5; 0 }}', '{"a" -> 6, "b" -> 0}'],
        ['Set(D(e, v), do { v = 5; 0 })', 'Set(0, 6)'],
        ['D(e, v) * do { v = 5; 1 }', '6'],
        ['D(e, v) / do { v = 5; 1 }', '6'],
        ['max(D(e, v), do { v = 5; 0 })', '6'],
        ['second(D(e, v), do { v = 5; 0 })', '6'],
        ['[v, do { v = 5; 0 }]', '[3,0]'],
        ['[...[D(e, v)], do { v = 5; 0 }]', '[6,0]'],
        [
          '[[D(e, v), do { v = 4; 0 }], do { v = 5; 0 }, D(e, v)]',
          '[[6,0],0,10]',
        ],
        [
          '[D(e, v), do { v += 1; 0 }, D(e, v), do { v += 1; 0 }, v]',
          '[6,0,8,0,5]',
        ],
        ['do { let f = () => { v = 5; 0 }; [D(e, v), f()] }', '[6,0]'],
        ['do { let (a, b) = (D(e, v), do { v = 5; 0 }); [a, b] }', '[6,0]'],
        ['do { let r = D(e, v); r += do { v = 5; 0 }; r }', '6'],
        [
          'do { let r = arrayFrom([0]); r[1] = v; r[1] += do { v = 5; 0 }; r[1] }',
          '3',
        ],
        ['D(e, v) == do { v = 5; 6 }', 'true'],
        ['D(e, v) < do { v = 5; 7 } < 9', 'true'],
        ['D(e, v) == 6 && do { v = 5; true }', 'true'],
        ['if D(e, v) == do { v = 5; 6 } { 1 } else { 2 }', '1'],
        ['if D(e, v) == 6 && do { v = 5; true } { 1 } else { 2 }', '1'],
        ['if D(e, v) == 7 || do { v = 5; false } { 1 } else { 2 }', '2'],
        // The second operand decides the first one, so the third does not run.
        [
          'do { let n = 0; let r = if D(e, v) == 7 && do { v = 5; true } && do { n = 1; true } { 1 } else { 2 }; [r, n] }',
          '[2,0]',
        ],
        ['do { let f = (a, b) => a; f(D(e, v), do { v = 5; 1 }) }', '6'],
        ['[if v > 0 { D(e, v) } else { 0 }, do { v = 5; 0 }]', '[6,0]'],
        ['sum([D(e, v), do { v = 5; 0 }, D(e, v)])', '16'],
        ['sum(D(e, v) + do { v += 1; k }, (k, 1, 3))', '36'],
        ['product(do { v += 1; k } * D(e, v), (k, 1, 3))', '2880'],
        ['reduce([D(e, v), do { v = 5; 0 }], (a, b) => a + b, 0)', '6'],
        ['reduce([D(e, v), do { v = 5; 0 }], (a, b) => a + b)', '6'],
        ['match D(e, v) { a if do { v = 5; true } => a; _ => 0 }', '6'],
        ['match D(e, v) { a if do { v = 5; false } => a; b => b }', '6'],
        [
          'match D(e, v) { a if do { v = 5; false } => a; 6 => 100; _ => 0 }',
          '100',
        ],
        [
          'map(k => if k == 1 { D(e, v) } else { do { v = 5; 1 } }, [1, 2])',
          '[6,1]',
        ],
        [
          'product(map(k => if k == 1 { D(e, v) } else { do { v = 5; 1 } }, [1, 2]))',
          '6',
        ],
        [
          'sum(map(k => if k == 1 { D(e, v) } else { do { v = 5; 1 } }, [1, 2]))',
          '7',
        ],
        [
          'do { let n = 0; let tick = y => { n += 1; y }; for t in map(tick, [1, 2]) { v = 5; break }; n }',
          '2',
        ],
        // A function and a view with a callback read the value assigned later.
        ['second(y => v + y, do { v = 5; 0 })(0)', '5'],
        ['second(map(y => D(e, v) + y, 1..2), do { v = 5; 0 })', '[11,12]'],
      ];
      const LOOPS: [domain: string, assign: string, value: string][] = [
        ['[D(e, v), v, D(e, v) + 1]', 'v += 1', '[6,3,7]'],
        ['{a: D(e, v), b: D(e, v)}', 'v = 5', '[("a", 6),("b", 6)]'],
        ['reverse([D(e, v), D(e, v) + 1])', 'v = 5', '[7,6]'],
        ['[y => v + y, y => v + y]', 'v = 5', '[5,5]'],
      ];
      for (const [domain, assign, value] of LOOPS)
        BODIES.push([
          `do { let r = []; for t in ${domain} { ${assign}; r = [...r, ${domain.includes('=>') ? 't(0)' : 't'}] }; r }`,
          value,
        ]);

      const program = (body: string): string =>
        `function second(a, b) { a }
hold function h(e, bind v) any { ${body} }
function g(x) any { h(x^2, x) }
function o(x) any { ${body.replace(/\bv\b/g, 'x').replace(/\be\b/g, 'x^2')} }`;

      test.each(BODIES)('a value that no variable holds: %s', (body, value) => {
        expect(lines(`${program(body)}\nprint(g(3))\nprint(o(3))`)).toEqual([
          value,
          value,
        ]);
      });

      test('a value that no variable holds, on the asynchronous route', async () => {
        const output: string[] = [];
        for (const [body] of BODIES) {
          const { ce } = fresh();
          ce.effects = {
            console: {
              log: (line) => void output.push(line),
              readLine: () => '',
            },
          };
          await executeEpsilAsync(ce, `${program(body)}\nprint(g(3))`);
        }
        expect(output).toEqual(BODIES.map(([, value]) => value));
      });

      test('a value that no variable holds is a formula in the symbol of the caller', () => {
        expect(
          lines(`hold function a(e, bind v) { [D(e, v), do { v = 5; 0 }] }
hold function b(e, bind v) {
  let r = []
  for t in [D(e, v), D(e, v) + 1] { v = 5; r = [...r, t] }
  r
}
hold function c(e, bind v) {
  let r = []
  for t in [D(e, v), D(e, v) + 1] { r = [...r, D(t, v)] }
  r
}
print(a(w^2, w), b(w^2, w), c(w^2, w))`)
        ).toEqual(['[2w,0] [2w,2w + 1] [2,2]']);
      });

      test('a function, a lazy collection or an undecided branch that differentiates later', () => {
        expect(
          lines(`hold h(e, bind v) = y => D(e, v) + y
hold o(e, bind u) = h(e, u)
function g(x) { o(x^2, x) }
print(g(3)(1), g(y)(1), (o(x^2, x))(1) - 2x)
hold m(e, bind v) = map(t => D(e, v) + t, [1, 2])
function k(x) { m(x^2, x) }
print(k(3), k(3)[1], m(x^2, x)[1] - 2x)
hold function r(e, bind v) { let s = [D(e, v), 5]; y => s[1] + y }
function l(x) { r(x^2, x) }
print(l(3)(1), (r(x^2, x))(1) - 2x)
hold function f(e, bind v) { let f = t => D(e, v) + t; f(1) + f(2) }
function n(x) { f(x^2, x) }
print(n(3), f(t^2, t))`)
        ).toEqual(['7 2y + 1 1', '[7,8] 7 1', '7 1', '15 4t + 3']);
        const { ce, run } = fresh();
        run(`hold h(e, bind v) = If(u > 0, D(e, v), 0)
function g(x) { h(x^2, x) }`);
        const undecided = ce.box(['g', 3]).evaluate();
        ce.assign('u', 1);
        expect(undecided.evaluate().re).toBe(6);
      });
    });
  });

  test('a bind parameter after the third position binds its symbol', () => {
    const { value } = fresh();
    expect(
      value(
        'hold mySum4(body, lo, hi, bind i) = Sum(body, (i, lo, hi)); let k = 5; mySum4(k^2, 1, 3, k)'
      )
    ).toBe(14);
  });

  test('a bind argument must be a symbol', () => {
    const { value } = fresh();
    const e = value(
      'hold mySum(body, bind i, n) = Sum(body, (i, 1, n)); mySum(k^2, 2, 3)'
    );
    expect(Array.isArray(e) && e[1]).toBe("'bind-symbol-expected'");
  });

  test('bind requires hold (parser), and is refused on the box route too', () => {
    const { messages } = fresh();
    expect(messages('f2(bind i) = i')).toContain('bind-requires-hold');
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'DefineFunction',
        'g',
        ['Function', 'i', 'i'],
        { dict: { bind: ['i'] } },
      ])
      .evaluate();
    // Same code as the parser's, so both routes agree.
    expect(r.json).toEqual(
      expect.arrayContaining(['Error', "'bind-requires-hold'"])
    );
    const r2 = ce
      .box([
        'DefineFunction',
        'h',
        ['Function', 'i', 'i'],
        { dict: { hold: 'True', bind: ['nope'] } },
      ])
      .evaluate();
    expect(r2.json).toEqual(
      expect.arrayContaining(['Error', "'invalid-definition-attribute'"])
    );
  });

  test('a nested definition in the body does not lose the outer bind', () => {
    const { value } = fresh();
    expect(
      value(
        'hold function mySum(body, bind i, n) { function helper(x) { x }; Sum(body, (i, 1, n)) }; mySum(k^2, k, 3)'
      )
    ).toBe(14);
    expect(
      value(
        'hold mySum2(body, bind i, n) = do { g(x) = x; Sum(body, (i, 1, n)) }; mySum2(k^2, k, 3)'
      )
    ).toBe(14);
  });

  // CE-2517: a hold function that a function body or a block declares is a
  // hold function, as at the top level: its arguments are held, and a `bind`
  // parameter binds the name that the call passes.
  test('a hold function that a function body or a block declares', () => {
    const { value, messages } = fresh();
    const H = 'hold g(body, bind i, n) = Sum(body, (i, 1, n))';
    expect(value(`function f(q) { ${H}; g(q^2, q, 3) }; f(2)`)).toBe(14);
    expect(value(`do { ${H}; g(k^2, k, 3) }`)).toBe(14);
    expect(
      value(
        `hold id(e) = e; function f(p) { id(id(do { ${H}; g(i^2, i, 3) })) }; f(2)`
      )
    ).toBe(14);
    // A local of the function that the argument reads is the caller's.
    expect(value(`function f(k) { ${H}; g(k * j, j, 3) }; f(5)`)).toBe(30);
    expect(value(`do { ${H}; g(k^2, 2, 3) }`)).toEqual([
      'Error',
      "'bind-symbol-expected'",
      ['g', ['Power', 'k', 2], 2, 3],
    ]);
    // The arguments are held.
    expect(
      value('let a = 3; function f() { hold h(e) = Head(e); h(a + 1) }; f()')
    ).toBe('Add');
    expect(value('do { hold h(e) = Head(e); h(a + 1) }')).toBe('Add');
    // The body reads the locals of the run that defines the function.
    expect(
      value('function f(q) { hold h(e) = e * q; h(q + 1) }; [f(2), f(3)]')
    ).toEqual(['List', 6, 12]);
    // The definition is local to the block.
    expect(value('do { hold h2(e) = Head(e); 1 }; h2(x + 1)')).toEqual([
      'h2',
      ['Add', 'x', 1],
    ]);
    // A local function written before the statement calls it.
    expect(
      value(
        'let b = 3; function f() { function helper() { h3(b + 1) }; hold h3(e) = Head(e); helper() }; f()'
      )
    ).toBe('Add');
    // The name is not a variable: an assignment to it refuses the statement.
    expect(messages('function f() { hold h4(e) = e; h4 = 3; h4 }')).toContain(
      'static-type-error'
    );
    expect(value('do { hold h5(e) = e; h5 = 3; h5 }')).toEqual(
      expect.arrayContaining([
        'Error',
        ['ErrorCode', "'variable-redeclaration'", "'h5'"],
      ])
    );
    // A hold function calls a later one of the same block.
    expect(
      value(
        'do { hold total(body) = mySum7(body, i, 3); hold mySum7(body, bind k, n) = Sum(body, (k, 1, n)); total(1) }'
      )
    ).toBe(3);
    expect(
      value(
        'function f(q) { hold a8(e) = b8(e) * q; hold b8(e) = Head(e); a8(x + 1) }; f(2)'
      )
    ).toEqual(['Multiply', 2, 'Add']);
    // An assignment to a nested local of the same name is not one.
    expect(
      value('do { hold h6(e) = e; do { let h6 = 0; h6 = 1 }; h6(2) }')
    ).toBe(2);
    // Nor is a quoted one.
    const { ce } = fresh();
    expect(
      ce
        .box([
          'Block',
          [
            'DefineFunction',
            'h9',
            ['Function', 'e', 'e'],
            { dict: { hold: 'True' } },
          ],
          ['Hold', ['Assign', 'h9', 3]],
          ['h9', 2],
        ])
        .evaluate().json
    ).toBe(2);
  });

  // CE-2519: the body of a hold function defined in a function reads a
  // parameter of the function that the call also binds. The binding of that
  // parameter in the scope of the body is not a binder of the body, and the
  // substitution does not rename it.
  test('the body reads a parameter of the function that the call binds', () => {
    const { value } = fresh();
    const H = 'hold g(body, bind i, n) = Sum(body, (i, 1, n))';
    expect(value(`function f(q) { ${H} + q; g(q^2, q, 3) }; f(2)`)).toBe(16);
    expect(value(`function f(q) { ${H} + q; g(q^2 + q, q, 3) }; f(2)`)).toBe(
      22
    );
    expect(value(`function f(q) { ${H} * q; g(q, q, 4) }; f(10)`)).toBe(100);
    expect(
      value(
        'function f(q) { hold function g(body, bind i, n) { let s = q; Sum(body, (i, 1, n)) + s }; g(q^2, q, 3) }; f(2)'
      )
    ).toBe(16);
    // The body reads two parameters of the function; the call binds one.
    expect(
      value(`function f(q, k) { ${H} + q + k; g(q * k, q, 2) }; f(2, 7)`)
    ).toBe(30);
    // A read of the parameter in a block below the index that the call
    // binds reads the index, as at the top level (where `let q = 5` and the
    // same `g` give 20 too).
    expect(
      value(
        'function f(q) { hold g(body, bind i, n) = Sum(do { body + q }, (i, 1, n)); g(q^2, q, 3) }; f(5)'
      )
    ).toBe(20);
    // An index of the body with the name of a parameter of the function is
    // a binder of the body, and is still renamed.
    expect(
      value(
        'function f(q) { hold g(body, bind i, n) = Sum(Sum(body, (q, 1, i)), (i, 1, n)); g(q * k, k, 2) }; f(2)'
      )
    ).toBe(10);
  });

  test('`bind` on a protocol member is diagnosed', () => {
    const { messages } = fresh();
    // A requirement's parameter list is a type-level signature, where `bind`
    // reads as an unknown type; an IMPLEMENTATION member parses a real
    // parameter list and diagnoses the marker explicitly.
    expect(
      messages('protocol P { function f(self: Self, n: integer) -> number }')
    ).toEqual([]);
    expect(
      messages(
        'protocol Q { function g(self: Self, n: integer) -> number }; type string is Q { function g(self: string, bind n) -> number { 1 } }'
      )
    ).toContain('unexpected-definition-attribute');
  });

  test('`bind` alone is an ordinary parameter name', () => {
    const { value } = fresh();
    expect(value('f(bind) = bind * 2; f(4)')).toBe(8);
    expect(value('g(bind: integer) = bind + 1; g(4)')).toBe(5);
  });

  test('lowers to a `bind` list of names and round-trips', () => {
    const src = 'hold mySum(body, bind i, n) = sum(body, (i, 1, n))';
    const [expr, diags] = parseEpsil(src);
    expect(diags).toHaveLength(0);
    const json = JSON.parse(
      JSON.stringify(operand(expr, 1), (k, v) =>
        k === 'sourceOffsets' ? undefined : v
      )
    );
    expect(json.fn[3].fn).toEqual([
      'Dictionary',
      { fn: ['KeyValuePair', { sym: 'hold' }, { sym: 'True' }] },
      { fn: ['KeyValuePair', { sym: 'bind' }, { fn: ['List', { str: 'i' }] }] },
    ]);
    expect(serializeEpsil(expr)).toBe(src);
    expect(
      serializeEpsil([
        'DefineFunction',
        'mySum',
        ['Function', ['Sum', 'body', ['Tuple', 'i', 1, 'n']], 'body', 'i', 'n'],
        { dict: { hold: 'True', bind: ['i'] } },
      ])
    ).toBe(src);
  });

  // The Gaussian curvature of a torus (CE-3938). `torus[2][2]` in the formula
  // of `D` keeps the name `torus`, so its derivative is 0, as `D(2p, x)` is
  // with `p = x^2` (`src/epsil/docs/evaluation.md`). `evaluate` inserts the
  // element.
  const curvature = (E: string, G: string) => `assume(rho > 0)
assume(c > rho)
assume(-pi < u <= pi)
hold function orthogonalCurvature(E, G, bind p, bind q) {
  let w = simplify(sqrt(E * G))
  simplify(-(D(evaluate(D(${G}, p) / w), p) + D(evaluate(D(${E}, q) / w), q)) / (2w))
}
let torus = [[rho^2, 0], [0, (c + rho * cos(u))^2]]
let K1 = orthogonalCurvature(torus[1][1], torus[2][2], u, v)
`;

  test('two `bind` parameters and indexed arguments give a value', () => {
    const { ce, run } = fresh();
    const lines: string[] = [];
    ce.effects = {
      console: {
        log: (line) => void lines.push(line),
        readLine: () => undefined,
      },
    };
    const { diagnostics } = run(`${curvature('E', 'G')}print(K1)`);
    expect(diagnostics).toEqual([]);
    expect(lines).toEqual(['0']);
  });

  test('`evaluate` of the held arguments gives the curvature', () => {
    const { value } = fresh();
    const at = '[Rule(u, 0.7), Rule(rho, 1.3), Rule(c, 2.9)]';
    expect(
      value(`${curvature('evaluate(E)', 'evaluate(G)')}
abs(N(replaceAll(evaluate(K1), ${at})) - N(cos(0.7) / (1.3 * (2.9 + 1.3 * cos(0.7))))) < 1e-12`)
    ).toBe('True');
  });
});

// A `hold` marker on a parameter holds only that parameter (CE-2530). The
// other parameters are ordinary: evaluated once in the caller and checked
// against their types, statically and at run time.
describe('hold: a held parameter', () => {
  const PLOT =
    'function plot(hold series, options: record{title: string?} = {}) { [Head(series), options] }';

  function staticCodes(run: ReturnType<typeof fresh>['run'], source: string) {
    return run(source)
      .diagnostics.filter((d) => d.severity === 'error')
      .map((d) => d.message[0]);
  }

  test('only the marked argument is held; the other one is evaluated', () => {
    const { value } = fresh();
    expect(value(`let a = 3; ${PLOT}; plot(a + 1, {title: "A"})`)).toEqual([
      'List',
      'Add',
      { dict: { title: 'A' } },
    ]);
    expect(value('f(hold e, n) = [Head(e), Head(n)]; f(a + 1, a + 1)')).toEqual(
      ['List', 'Add', 'Integer']
    );
    // The default of an ordinary parameter fills an absent argument.
    expect(value('plot(a + 1)')).toEqual(['List', 'Add', { dict: {} }]);
  });

  test('an argument of the wrong type is a static error, as without `hold`', () => {
    const { run } = fresh();
    for (const source of [
      `${PLOT}; plot(x => x^2, {title: 5})`,
      `${PLOT}; const o = {title: 5}; plot(x => x^2, o)`,
      `${PLOT}; let t: integer = 3; plot(x => x^2, {title: t})`,
      `${PLOT}; plot(x => x^2, {titel: "A"})`,
    ])
      expect(staticCodes(run, source)).toEqual(['static-type-error']);
  });

  test('a variable of the wrong type is the error when the call runs', () => {
    const { value } = fresh();
    const result = value(`${PLOT}; let o = {title: 5}; plot(x => x^2, o)`);
    expect(Array.isArray(result) && result[0]).toBe('Error');
    expect(JSON.stringify(result)).toContain('incompatible-type');
  });

  test('the ordinary argument is evaluated once, the held one when read', () => {
    const { value } = fresh();
    const twice = value('f(hold e, n) = [n, n]; f(1, Random())');
    expect(Array.isArray(twice) && twice[1]).toBe(twice[2]);
    // The held `Random()` is never read, so it is never drawn.
    expect(value('g(hold e, n) = n; g(Random(), 2)')).toBe(2);
  });

  test('a held parameter with `bind`, forwarding, and a caller local', () => {
    const { value } = fresh();
    expect(
      value(
        'function mySum(hold body, bind i, n) { Sum(body, i, 1, n) }; let m = 2; mySum(k^2, k, m + 1)'
      )
    ).toBe(14);
    expect(
      value(
        'hold p1(e) = Head(e); function p3(hold x, n) { p1(x) }; p3(a + 1, 2)'
      )
    ).toBe('Add');
    expect(
      value('h(hold e, n) = e * n; function g(p) { h(p + 1, p) }; g(2)')
    ).toBe(6);
  });

  test('a marker on every parameter is the prefix; a rest parameter', () => {
    const { ce, value } = fresh();
    expect(
      value('both(hold e, hold n) = [Head(e), Head(n)]; both(a + 1, a + 1)')
    ).toEqual(['List', 'Add', 'Add']);
    expect(ce.lookupDefinition('both')?.operator?.lazy).toBe(true);
    expect(
      value('function r(hold e, ...xs) { [Head(e), xs] }; r(a + 1, 2 + 3, 4)')
    ).toEqual(['List', 'Add', ['List', 5, 4]]);
    expect(ce.lookupDefinition('r')?.operator?.lazy).toBe(false);
  });

  test('refusals: a literal parameter, `bind` with no hold, a protocol member', () => {
    const { messages } = fresh();
    expect(messages('f(hold e, 0) = e')).toContain('hold-literal-parameter');
    expect(messages('f(e, bind i) = e')).toContain('bind-requires-hold');
    expect(messages('f(hold e, n) commutative -> unknown = n')).toContain(
      'unexpected-definition-attribute'
    );
    expect(
      messages(
        'protocol Q { function g(self: Self, n: integer) -> number }; type string is Q { function g(self: string, hold n) -> number { 1 } }'
      )
    ).toContain('unexpected-definition-attribute');
    // `hold` alone is an ordinary parameter name.
    const { value } = fresh();
    expect(value('function k(hold, n) { hold + n }; k(1, 2)')).toBe(3);
  });

  test('About names a function with a held parameter a hold function', () => {
    const { value } = fresh();
    const about = value('f(hold e, n) = n; About(f)') as {
      dict: Record<string, unknown>;
    };
    expect(about.dict.kind).toBe(
      'hold function (held arguments are bound unevaluated)'
    );
  });

  test('the default description of a function with a held parameter', () => {
    const { ce, run } = fresh();
    run('f(hold e, n) = n; hold g(e) = e');
    expect(ce.lookupDefinition('f')?.operator?.description).toBe(
      'Hold function (held arguments are bound unevaluated)'
    );
    expect(ce.lookupDefinition('g')?.operator?.description).toBe(
      'Hold function (arguments are bound unevaluated)'
    );
  });

  test('under N, an ordinary argument is read exactly near a jump', () => {
    const { value } = fresh();
    // The float of `(25! - 1)/24!` is 25; the exact value is just under 25.
    expect(
      value('f(hold e, x: real) = Floor(x); N(f(0, (25! - 1)/24!))')
    ).toEqual({ num: '24.0' });
    expect(
      value(
        'function h(hold e, bind i, x: real) { Floor(x) }; N(h(k, k, (25! - 1)/24!))'
      )
    ).toEqual({ num: '24.0' });
  });

  test('an ordinary parameter cannot be broadcastable', () => {
    const { run } = fresh();
    const diags = run(
      'f(hold e, n: broadcastable<integer>) = Head(n); f(x + 1, [1, 2])'
    ).diagnostics;
    expect(diags.map((d) => d.message.at(-1))).toEqual(['hold-unsupported']);
    // A function with no held parameter maps.
    const { value } = fresh();
    expect(
      value('g(e, n: broadcastable<integer>) = Head(n); g(x + 1, [1, 2])')
    ).toEqual(['List', 'Integer', 'Integer']);
  });

  test('a function with a held parameter in a block', () => {
    const { value } = fresh();
    expect(
      value(
        'function total(n) { mySum(hold body, bind i, m) = Sum(body, i, 1, m); mySum(k^2, k, n) }; total(3)'
      )
    ).toBe(14);
    expect(
      value(
        'function outer() { function p(hold s, n) { [Head(s), n] }; p(a + 1, 1 + 1) }; outer()'
      )
    ).toEqual(['List', 'Add', 2]);
  });

  test('a call waits on an ordinary argument with no value, and keeps the held one', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    ce.box([
      'DefineFunction',
      'f',
      [
        'Function',
        ['List', ['Head', 'e'], ['Multiply', 2, 'n']],
        'e',
        ['Typed', 'n', "'integer'"],
      ],
      { dict: { hold: ['e'] } },
    ]).evaluate();
    const call = ce.box(['f', ['Add', 'a', 1], 'u']).evaluate();
    expect(call.json).toEqual(['f', ['Add', 'a', 1], 'u']);
    ce.assign('u', 2);
    expect(call.evaluate().json).toEqual(['List', 'Add', 4]);
  });

  test('with `bind`, a call that waits on an ordinary argument is the named call', () => {
    const ce = new ComputeEngine();
    ce.declare('u', 'real');
    executeEpsil(
      ce,
      'function mySum(hold body, bind i, n: integer) { Sum(body, i, 1, n) }'
    );
    const call = ce.box(['mySum', ['Power', 'k', 2], 'k', 'u']).evaluate();
    expect(call.json).toEqual(['mySum', ['Power', 'k', 2], 'k', 'u']);
    ce.assign('u', 3);
    expect(call.evaluate().json).toBe(14);
  });

  test('`{hold: False}` holds nothing', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.box([
      'DefineFunction',
      'g',
      ['Function', ['Head', 'e'], 'e'],
      { dict: { hold: 'False' } },
    ]).evaluate();
    expect(ce.box(['g', ['Add', 'a', 1]]).evaluate().json).toBe('Integer');
  });

  test('lowers to a list of held names and round-trips', () => {
    for (const src of [
      'function plot(hold series, options: record{title: string?} = {}) {options}',
      'f(hold e, bind i, n) = sum(e, (i, 1, n))',
    ]) {
      const [expr, diags] = parseEpsil(src);
      expect(diags).toHaveLength(0);
      expect(serializeEpsil(expr)).toBe(src);
    }
    const [expr] = parseEpsil('f(hold e, n) = e');
    const json = JSON.parse(
      JSON.stringify(operand(expr, 1), (k, v) =>
        k === 'sourceOffsets' ? undefined : v
      )
    );
    expect(json.fn[3].fn).toEqual([
      'Dictionary',
      { fn: ['KeyValuePair', { sym: 'hold' }, { fn: ['List', { str: 'e' }] }] },
    ]);
    expect(
      serializeEpsil([
        'DefineFunction',
        'f',
        ['Function', 'e', 'e', 'n'],
        { dict: { hold: ['e'] } },
      ])
    ).toBe('f(hold e, n) = e');
  });

  test('a held rest parameter has no marker: the call form round-trips', () => {
    const def = [
      'DefineFunction',
      'f',
      ['Function', 'n', 'n', ['Spread', 'xs']],
      { dict: { hold: ['xs'] } },
    ] as const;
    const text = serializeEpsil(def as never);
    expect(text).toBe('DefineFunction(f, (n, ...xs) => n, {"hold": ["xs"]})');
    const [expr, diags] = parseEpsil(text);
    expect(diags).toHaveLength(0);
    const json = JSON.parse(
      JSON.stringify(operand(expr, 1), (k, v) =>
        k === 'sourceOffsets' ? undefined : v
      )
    );
    expect(json.fn[3].fn).toEqual([
      'Dictionary',
      {
        fn: ['KeyValuePair', { str: 'hold' }, { fn: ['List', { str: 'xs' }] }],
      },
    ]);
    expect(serializeEpsil(expr)).toBe(text);
  });

  test('box route: a list of held names, and a name that is not a parameter', () => {
    const ce = new ComputeEngine();
    ce.assign('a', 3);
    ce.box([
      'DefineFunction',
      'g',
      ['Function', ['List', ['Head', 'e'], 'n'], 'e', 'n'],
      { dict: { hold: ['e'] } },
    ]).evaluate();
    expect(
      ce.box(['g', ['Add', 'a', 1], ['Add', 'a', 1]]).evaluate().json
    ).toEqual(['List', 'Add', 4]);
    expect(ce.lookupDefinition('g')?.operator?.lazy).toBe(false);
    const refused = ce
      .box([
        'DefineFunction',
        'h',
        ['Function', 'n', 'e', 'n'],
        { dict: { hold: ['zz'] } },
      ])
      .evaluate();
    expect(JSON.stringify(refused.json)).toContain('to hold');
  });
});

describe('algebraic attributes: commutative / associative / idempotent / involution', () => {
  test('commutative + associative: calls are sorted, flattened, and folded pairwise', () => {
    const { value } = fresh();
    expect(
      value(
        'function op(a, b) commutative associative -> number { a + b + 1 }; op(1, op(2, 3))'
      )
    ).toBe(8);
    expect(value('op(op(1, 2), 3)')).toBe(8);
    expect(value('op(1, 2, 3, 4)')).toBe(13);
    // Symbolic operands: sorted at canonicalization, and still applied.
    expect(value('op(y, x)')).toEqual(['Add', 'x', 'y', 1]);
  });

  test('involution and idempotent fold nested calls at canonicalization', () => {
    const { value } = fresh();
    expect(value('conj(z) involution -> number = -z; conj(conj(w))')).toBe('w');
    expect(value('conj(3)')).toBe(-3);
    // `norm(norm(w))` folds to `norm(w)` at canonicalization, then applies.
    expect(
      value('norm(z) idempotent -> number = Abs(z); norm(norm(w))')
    ).toEqual(['Abs', 'w']);
    expect(
      new ComputeEngine().box(['norm', ['norm', 'w']], { form: 'raw' }).json
    ).toEqual(['norm', ['norm', 'w']]); // raw: untouched, sanity
    expect(value('norm(-2)')).toBe(2);
  });

  test('About lists the flags', () => {
    const { run } = fresh();
    const s = run(
      'function op(a, b) commutative associative -> number { a + b }; About(op)'
    ).value.toString();
    // `About` returns a dictionary; the `attributes` entry is a list of the
    // flags.
    expect(s).toContain('"attributes" -> ["commutative","associative"]');
  });

  test('refusals: with hold, on a protocol member, wrong arity, disagreeing clauses', () => {
    const { messages, value } = fresh();
    expect(messages('hold f3(x) commutative -> number = x')).toContain(
      'unexpected-definition-attribute'
    );
    expect(
      messages('function d(x) commutative commutative -> number { x }')
    ).toContain('duplicate-definition-attribute');
    const e1 = value('function u(x) associative -> number { x }');
    expect(Array.isArray(e1) && e1[1]).toBe("'invalid-definition-attribute'");
    const e2 = value('function v(a, b) involution -> number { a }');
    expect(Array.isArray(e2) && e2[1]).toBe("'invalid-definition-attribute'");
    // A second clause must state the same flags.
    const e3 = value(
      'function w(a: integer, b: integer) commutative -> number { a + b }; function w(a: string, b: string) -> number { 0 }'
    );
    expect(Array.isArray(e3) && e3[1]).toBe("'invalid-definition-attribute'");
    // hold + algebraic on the box route.
    const ce = new ComputeEngine();
    const r = ce
      .box([
        'DefineFunction',
        'bad',
        ['Function', 'z', 'z'],
        { dict: { hold: 'True', commutative: 'True' } },
      ])
      .evaluate();
    expect(r.json).toEqual(
      expect.arrayContaining(['Error', "'invalid-definition-attribute'"])
    );
  });

  test('round-trips through the specifier slot (math form needs the arrow)', () => {
    for (const src of [
      'function op(a, b) commutative associative -> number {a + b}',
      'conj(z) involution -> number = -z',
      'function m(a, b) random commutative -> number {a + b}',
    ]) {
      const [expr, diags] = parseEpsil(src);
      expect(diags).toHaveLength(0);
      expect(serializeEpsil(expr)).toBe(src);
    }
    expect(
      serializeEpsil([
        'DefineFunction',
        'op',
        ['Function', ['Add', 'a', 'b'], 'a', 'b'],
        { dict: { commutative: 'True' } },
      ])
    ).toBe('op(a, b) commutative -> unknown = a + b');
  });
});

describe('doc comments become the definition description', () => {
  test('`///` lines and a `/** */` block, markers stripped', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      '/// Adds two things.\n/// Second **line**.\nfunction add(a, b) { a + b }'
    );
    expect(ce.lookupDefinition('add')?.operator?.description).toBe(
      'Adds two things.\nSecond **line**.'
    );
    executeEpsil(
      ce,
      '/** Block doc\n * more */\nmul(a, b) commutative -> number = a * b'
    );
    expect(ce.lookupDefinition('mul')?.operator?.description).toBe(
      'Block doc\nmore'
    );
    // Both representations (plain and clause storage) surface it in About.
    expect(executeEpsil(ce, 'About(add)').value.toString()).toContain(
      'Adds two things.'
    );
    expect(executeEpsil(ce, 'About(mul)').value.toString()).toContain(
      'Block doc'
    );
  });

  test('documentation belongs to one family', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, '/// First.\nfunction d(a: integer) { a }\nfunction d(a: string) { 0 }');
    expect(ce.lookupDefinition('d')?.operator?.description).toBe('First.');
    executeEpsil(ce, 'function d(a: string) { 0 }');
    expect(ce.lookupDefinition('d')?.operator?.description).toBeUndefined();
    executeEpsil(ce, '/// Second.\nfunction d(a: boolean) { 1 }');
    expect(ce.lookupDefinition('d')?.operator?.description).toBe('Second.');
  });

  test('an ordinary comment is not a description', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, '// not documentation\nfunction plain(a) { a }');
    expect(ce.lookupDefinition('plain')?.operator?.description).toBeUndefined();
  });

  test('round-trips as `///` lines and reaches definitionSites', () => {
    const src = '/// Doubles.\n/// Really.\ntwice(x) = 2x';
    const [expr] = parseEpsil(src);
    expect(serializeEpsil(expr)).toBe(src);
    expect(definitionSites(expr).get('twice')?.description).toBe(
      'Doubles.\nReally.'
    );
  });
});

// CE-1259: a name of the caller in the held operand of a call of a hold
// function, inside the held argument of another call, denotes the caller's
// binding, as it does in the argument itself.
describe('hold: a caller local in a nested held call', () => {
  const H = 'hold mySum(body, bind i, n) = Sum(body, (i, 1, n))\n';

  test('a local, a parameter, a loop index and a block local', () => {
    const { value } = fresh();
    expect(
      value(
        H + 'function f(p) { let q = p; mySum(mySum(q * j, j, 2), k, 2) }; f(2)'
      )
    ).toBe(12);
    expect(
      value(H + 'function g(p) { mySum(mySum(p * j * k, j, 2), k, 2) }; g(2)')
    ).toBe(18);
    expect(
      value(
        H +
          'function h() { [mySum(mySum(p * j, j, 2), k, 2) for p in 1..2] }; h()'
      )
    ).toEqual(['List', 6, 12]);
    expect(
      value(
        H +
          'function m(p) { do { let q = p; mySum(mySum(q * j, j, 2), k, 2) } }; m(2)'
      )
    ).toBe(12);
  });

  test('a hold function without a `bind` parameter', () => {
    const { value } = fresh();
    expect(
      value('hold id(e) = e; function f(p) { id(id(p + 1)) }; f(10)')
    ).toBe(11);
  });

  test('a caller local that is the whole held operand of the inner call', () => {
    const { value } = fresh();
    expect(value('hold id(e) = e; function f(p) { id(id(p)) }; f(10)')).toBe(
      10
    );
    expect(
      value(H + 'function f(p) { mySum(mySum(p, j, 2), k, 2) }; f(3)')
    ).toBe(12);
    expect(
      value(H + 'function f(m) { mySum(mySum(j, j, m), k, 2) }; f(3)')
    ).toBe(12);
    // The index of the inner call, with a parameter of the same name.
    expect(
      value(H + 'function f(j) { mySum(mySum(j, j, 2), k, 2) }; f(7)')
    ).toBe(6);
  });

  test('an argument that shares its nodes is scanned once per node', () => {
    const { ce, value } = fresh();
    value('hold h(e) = head(e)');
    let t = ce.box(['Add', 'x', 1]);
    for (let i = 0; i < 40; i++) t = ce.function('Tuple', [t, t]);
    expect(ce.box(['h', t]).evaluate().json).toBe('Tuple');
  });

  test('a held operand in a clause does not read the index of a later clause', () => {
    const { value } = fresh();
    const plain = value(
      'hold id(e) = e; function f(ys) { [x for x in id(ys), ys in [1]] }; f([4, 5])'
    );
    expect(JSON.stringify(plain)).not.toContain('"ys"]');
    expect(
      value(
        'hold id(e) = e; function f(ys) { id([x for x in id(ys), ys in [1]]) }; f([4, 5])'
      )
    ).toEqual(plain);
  });

  test('nested hold calls that share their raw operands are bound once per node', () => {
    const { ce, value } = fresh();
    value('hold h(e) = head(e); hold pair(a, b) = Tuple(a, b)');
    let t = ce.box(['Add', 'x', 1], { form: 'raw' });
    for (let i = 0; i < 40; i++)
      t = ce.function('pair', [t, t], { form: 'raw' });
    expect(ce.box(['h', t]).evaluate().json).toBe('pair');
  });

  test('a local function in call position', () => {
    const { value } = fresh();
    expect(
      value(
        H +
          'function f(p) { let g = (x) => p * x; mySum(mySum(g(j), j, 2), k, 2) }; f(2)'
      )
    ).toBe(12);
  });

  test('a name that a held node binds is not replaced', () => {
    const { value } = fresh();
    // The index of the inner call and of a call three levels down, each
    // with a caller local of the same name.
    expect(
      value(
        H +
          'function f(p) { let j = 100; mySum(mySum(p * j, j, 2), k, 2) }; f(2)'
      )
    ).toBe(12);
    expect(
      value(
        H +
          'function f(p) { let i = 100; mySum(mySum(mySum(p * i, i, 2), j, 2), k, 2) }; f(2)'
      )
    ).toBe(24);
  });

  test('a name that is not a read is not replaced', () => {
    const { value } = fresh();
    // A qualified name, a local function of a held block, and the key of the
    // attributes of a `let`, each with a caller local of the same name.
    expect(
      value('hold id(e) = e; function f() { let Pi = 3; id(id(std::pi)) }; f()')
    ).toBe('Pi');
    expect(
      value(
        'hold id(e) = e; function f() { let g = 100; id(id(do { function g(x) { x + 1 }; g(2) })) }; f()'
      )
    ).toBe(3);
    expect(
      value(
        'hold id(e) = e; function f(value) { id(id(do { let q = 2; q })) }; f(10)'
      )
    ).toBe(2);
  });

  test('a name in the argument of a hold parameter is not read in the callee', () => {
    const { value } = fresh();
    // `wrap` forwards its parameter `e`, written at the top level: the `a`
    // in it is not `wrap`'s local `a`.
    expect(
      value(
        H +
          'let a = 5; hold function wrap(e) { let a = 100; mySum(e, k, 2) }; wrap(mySum(a * j, j, 2))'
      )
    ).toBe(30);
  });

  test('a top-level name stays a name', () => {
    const { value } = fresh();
    expect(
      value(
        H + 'let a = 5; function f() { mySum(mySum(a * j, j, 2), k, 2) }; f()'
      )
    ).toBe(30);
  });

  // CE-2142: below a binder (`Sum`, `Product`, a comprehension, a definite
  // integral, a function literal), a caller local is read too.
  test('a caller local below a binder', () => {
    const { value } = fresh();
    expect(
      value(
        H +
          'function f(p) { mySum(mySum(Sum(p * i, (i, 1, 2)), j, 2), k, 2) }; f(2)'
      )
    ).toBe(24);
    expect(
      value(
        H +
          'function f(p) { mySum(mySum(Product(p * i, (i, 1, 2)), j, 2), k, 2) }; f(2)'
      )
    ).toBe(32);
    expect(
      value(
        H +
          'function f(p) { mySum(mySum(((x) => p * x)(j), j, 2), k, 2) }; f(2)'
      )
    ).toBe(12);
    expect(
      value(
        'hold id(e) = e; function f(a, b) { id(id(Integrate(x, (x, a, b)))) }; f(0, 2)'
      )
    ).toBe(2);
    expect(
      value(
        'hold id(e) = e; function f(L) { id(id(Sum(x, x in L))) }; f([1, 2, 5])'
      )
    ).toBe(8);
  });

  test('a caller local in a bound of a clause', () => {
    const { value } = fresh();
    expect(
      value(
        H +
          'function f(p) { mySum(mySum(Sum(p * i, (i, 1, p + 1)), j, 2), k, 2) }; f(2)'
      )
    ).toBe(48);
    expect(
      value('hold id(e) = e; function f(p) { id(id(Sum(i, (i, 1, p)))) }; f(2)')
    ).toBe(3);
    // The index of an inner clause in the bound of the next one, also with
    // a caller local of the same name.
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(Sum(i * j, (i, 1, p), (j, 1, i)))) }; f(2)'
      )
    ).toBe(7);
    expect(
      value(
        'hold id(e) = e; function f(i) { id(id(Sum(i * j, (i, 1, 2), (j, 1, i)))) }; f(30)'
      )
    ).toBe(7);
    // A bound reads the caller local with the name of its own index.
    expect(
      value('hold id(e) = e; function f(i) { id(id(Sum(i, (i, 1, i)))) }; f(3)')
    ).toBe(6);
    expect(
      value(
        'hold id(e) = e; function f(x) { id(id([x for x in x])) }; f([4, 5])'
      )
    ).toEqual(['List', 4, 5]);
    // The condition of a clause reads its index.
    expect(
      value(
        'hold id(e) = e; function f(x) { id(id([x for x in [true, false] if x])) }; f(false)'
      )
    ).toEqual(['List', 'True']);
    // The clause of a quantifier is in the scope of its own index.
    expect(
      value(
        'hold id(e) = e; function f(x) { id(id(ForAll(Tuple(x, 1, x), x > 0))) }; f(3)'
      )
    ).toEqual(['ForAll', ['Tuple', 'x', 1, 'x'], ['Less', 0, 'x']]);
    // The index of a later clause is not in scope in an earlier one.
    expect(
      value(
        'hold id(e) = e; function f(ys) { id(id([x for x in ys, ys in [1]])) }; f([4, 5])'
      )
    ).toEqual(['List', 4, 5]);
  });

  test('a name that a binder binds is not replaced', () => {
    const { value } = fresh();
    // The index of a `Sum`, the parameter of a function literal and the
    // index of a comprehension, each with a caller local of the same name.
    expect(
      value(
        H +
          'function f(i) { mySum(mySum(Sum(i, (i, 1, 2)), j, 2), k, 2) }; f(100)'
      )
    ).toBe(12);
    expect(
      value(
        H +
          'function f(x) { mySum(mySum(((x) => 3 * x)(j), j, 2), k, 2) }; f(100)'
      )
    ).toBe(18);
    expect(
      value(
        'hold id(e) = e; function f(y) { id(id([y * 2 for y in [1, 2]])) }; f(10)'
      )
    ).toEqual(['List', 2, 4]);
    // The variable of `D` and of an indefinite integral is the variable of
    // the result.
    expect(
      value('hold id(e) = e; function f(x) { id(id(D(x^3, x))) }; f(5)')
    ).toEqual(['Multiply', 3, ['Power', 'x', 2]]);
    expect(
      value('hold id(e) = e; function f(x) { id(id(Integrate(x, x))) }; f(5)')
    ).toEqual(['Multiply', ['Rational', 1, 2], ['Power', 'x', 2]]);
    // Without a written variable, insert the argument before inference.
    expect(
      value('hold id(e) = e; function f(x) { id(id(D(x^3))) }; f(5)')
    ).toEqual(value('D(125)'));
    // The parameters of an integral with no limit are those of its canonical
    // form in the caller, where the caller local `x` has a value and is not
    // a parameter, as in `id(Integrate(x^2))` (CE-2479, CE-2497).
    expect(
      value('hold id(e) = e; function f(x) { id(id(Integrate(x^2))) }; f(5)')
    ).toEqual(
      value('hold id(e) = e; function f(x) { id(Integrate(x^2)) }; f(5)')
    );
  });

  // CE-2294: below a block, an `If`, a relation, a logical operator, and a
  // `D`, a `Series` or an indefinite integral whose variable is written, a
  // caller local is read too.
  test('a caller local below a block, an `If` or a `D`', () => {
    const { value } = fresh();
    expect(
      value(
        H + 'function f(p) { mySum(mySum(do { p * j }, j, 2), k, 2) }; f(2)'
      )
    ).toBe(12);
    expect(
      value(
        H +
          'function f(p) { mySum(mySum(If(p > 1, p * j, 0), j, 2), k, 2) }; f(2)'
      )
    ).toBe(12);
    expect(
      value('hold id(e) = e; function f(p) { id(id(do { p * 3 })) }; f(2)')
    ).toBe(6);
    expect(
      value('hold id(e) = e; function f(p) { id(id(p > 1 && p < 3)) }; f(2)')
    ).toBe('True');
    expect(
      value('hold id(e) = e; function f(p) { id(id(D(p * x^2, x))) }; f(5)')
    ).toEqual(['Multiply', 10, 'x']);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(Integrate(p * x, x))) }; f(2)'
      )
    ).toEqual(['Power', 'x', 2]);
    // The variable of a higher-order `D`, with a caller local of the same
    // name, stays a name. In a spelling of the order other than `Set(x, n)`
    // the `D` is not read, as before.
    expect(
      value('hold id(e) = e; function f(x) { id(id(D(x^3, Set(x, 2)))) }; f(5)')
    ).toEqual(['Multiply', 6, 'x']);
    expect(
      value('hold id(e) = e; function f(x) { id(id(D(x^3, [x, 2]))) }; f(5)')
    ).toEqual(['Multiply', 6, 'x']);
  });

  test('a name that a block declares is not replaced', () => {
    const { value } = fresh();
    // A local of the block, with a caller local of the same name, read in
    // the block and in a nested block.
    expect(
      value(
        'hold id(e) = e; function f(q) { id(id(do { let q = 2; q * do { q } })) }; f(10)'
      )
    ).toBe(4);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(p * do { let p = 7; p })) }; f(2)'
      )
    ).toBe(14);
    // A local of a nested block does not shadow a read of the enclosing
    // block.
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { p * do { let p = 7; p } })) }; f(2)'
      )
    ).toBe(14);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(If(p > 1, do { let p = 7; p }, 0))) }; f(2)'
      )
    ).toBe(7);
    // A local function of the block.
    expect(
      value(
        'hold id(e) = e; function f(g) { id(id(do { function g(x) { x + 1 }; g(2) })) }; f(100)'
      )
    ).toBe(3);
  });

  // CE-2399: in the value of a `let`, the value of an assignment, an entry
  // of a dictionary, a `Limit`, and a calculus node that writes no
  // variable, a caller local is read too.
  test('a caller local in a `let`, an assignment or a dictionary', () => {
    const { value } = fresh();
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { let q = p; q * 3 })) }; f(2)'
      )
    ).toBe(6);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { let q = 1; q = q + p; q })) }; f(2)'
      )
    ).toBe(3);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { let q: integer = p; q += p; q })) }; f(3)'
      )
    ).toBe(6);
    // The key of the attributes of a `let` is not a read.
    expect(
      value(
        'hold id(e) = e; function f(value) { id(id(do { let q = value; q })) }; f(10)'
      )
    ).toBe(10);
    expect(
      value('hold id(e) = e; function f(p) { id(id({"a": p})) }; f(10)')
    ).toEqual({ dict: { a: 10 } });
    // The key of an entry written as a tuple is not a read either.
    expect(
      value(
        'hold id(e) = e; function f(k) { id(id(Dictionary(Tuple(k, 1)))) }; f(10)'
      )
    ).toEqual({ dict: { k: 1 } });
  });

  // CE-2511: a call of a function that is not declared reads its operands,
  // as its canonical form in a call that is not nested does.
  test('a caller local in a call of a function that is not declared', () => {
    const { value } = fresh();
    expect(
      value('hold id(e) = e; function f(q) { id(id(g(q, x))) }; f(2)')
    ).toEqual(['g', 2, 'x']);
    expect(
      value('hold id(e) = e; function f(q) { id(id(1 + g(q))) }; f(2)')
    ).toEqual(['Add', 1, ['g', 2]]);
    expect(
      value(
        'hold id(e) = e; function f(q) { id(id(Integrate(evaluate(g(q, x))))) }; f(2)'
      )
    ).toEqual(['Integrate', ['g', 2, 'x']]);
    expect(
      value(
        'hold id(e) = e; function f(q) { id(id(Sum(g(q, k), k, 1, 2))) }; f(2)'
      )
    ).toEqual(['Add', ['g', 2, 1], ['g', 2, 2]]);
    // A function that a block in the argument declares.
    expect(
      value(
        'hold id(e) = e; function f(q) { id(id(do { function g(x) { x * 10 }; g(q) })) }; f(2)'
      )
    ).toBe(20);
    expect(
      value(
        'hold id(e) = e; function f(q) { id(id(do { hold function g(e) { Head(e) }; g(q) })) }; f(2)'
      )
    ).toBe('Integer');
    // A local of the block with the name of a caller local is not replaced.
    expect(
      value(
        'hold id(e) = e; function f(q) { id(id(do { let q = 5; g(q) })) }; f(2)'
      )
    ).toEqual(['g', 5]);
  });

  // CE-2509: the body of a function that a held block declares reads a
  // caller local, as the value of `let g = (x) => …` does.
  test('a caller local in a function that a block declares', () => {
    const { value } = fresh();
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { function g(x) { p * x^2 }; g(3) })) }; f(2)'
      )
    ).toBe(18);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { function g(x) { D(p * x^2) }; g(3) })) }; f(2)'
      )
    ).toEqual(value('D(18)'));
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { g(x) = p * x; g(3) })) }; f(2)'
      )
    ).toBe(6);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { hold function g(e) { e * p }; g(3) })) }; f(2)'
      )
    ).toBe(6);
    // The function calls itself: its name stays a name.
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { function g(x) { if (x <= 0) { p } else { x * g(x - 1) } }; g(3) })) }; f(2)'
      )
    ).toBe(12);
    // A parameter with the name of a caller local is not replaced.
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { function g(p) { p * 10 }; g(3) })) }; f(2)'
      )
    ).toBe(30);
    // A return type, an effect or a type parameter ascribes the body with a
    // `Typed`, whose type is not a read.
    for (const head of ['g(x) -> real', 'g(x) pure', 'g<T>(x: T)'])
      expect(
        value(
          `hold id(e) = e; function f(p) { id(id(do { function ${head} { p * x }; g(3) })) }; f(2)`
        )
      ).toBe(6);
    expect(
      value(
        'hold id(e) = e; function f(real) { id(id(do { function g(x) -> real { real * x }; g(3) })) }; f(2)'
      )
    ).toBe(6);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(Typed(p + 1, "integer"))) }; f(2)'
      )
    ).toBe(3);
    // A typed parameter with the name of a caller local is not replaced.
    expect(
      value(
        'hold id(e) = e; function f(x) { id(id(do { function g(x: real) { x * 10 }; g(3) })) }; f(2)'
      )
    ).toBe(30);
  });

  test('a caller local in a `Limit`', () => {
    const { value } = fresh();
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(Limit(p * x, x, 1))) }; f(2)'
      )
    ).toBe(2);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(Limit((x) => p * x, 1))) }; f(2)'
      )
    ).toBe(2);
    // The variable, with a caller local of the same name, stays a name; the
    // point reads the caller local.
    expect(
      value(
        'hold id(e) = e; function f(x) { id(id(Limit(x, x, x + 1))) }; f(2)'
      )
    ).toBe(3);
    expect(
      value('hold id(e) = e; function f(x) { id(id(Limit(x, x, x))) }; f(2)')
    ).toBe(2);
    // The implicit variable is the first candidate in sorted order, `a`,
    // as in the argument of a call that is not nested.
    expect(
      value('hold id(e) = e; function f(z) { id(id(Limit(a * z, 2))) }; f(3)')
    ).toBe(6);
  });

  test('a caller local in a calculus node that writes no variable', () => {
    const { value } = fresh();
    expect(
      value('hold id(e) = e; function f(p) { id(id(D(p * x^3))) }; f(2)')
    ).toEqual(['Multiply', 6, ['Power', 'x', 2]]);
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(Series(p * Exp(x)))) }; f(2)'
      )
    ).toEqual(
      value('hold id(e) = e; function f(p) { id(Series(p * Exp(x))) }; f(2)')
    );
    // The parameter supplies 2. The integrand is the constant 6.
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(Integrate(p * 3, Limits(Nothing, 0, 2)))) }; f(2)'
      )
    ).toBe(12);
    expect(
      value(
        'hold id(e) = e; function f(z) { id(id(Integrate(a * z, Limits(Nothing, 0, 2)))) }; f(3)'
      )
    ).toBe(6);
    // The variable is chosen from the canonical formula, as outside a nested
    // call: in `x/x · p · y^2` it is `y`, not `x`, and the derivative is not
    // 0, the derivative in `x`.
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(D(x/x * evaluate(p) * y^2))) }; f(2)'
      )
    ).toEqual(['Multiply', 4, 'y']);
    // In a held block, a node that does not mention a local of the block is
    // read. One that mentions it is not: the local `x` is the variable,
    // where the constant `x` of the caller is not a candidate, and the node
    // does not give 2, the derivative in `y`.
    expect(
      value(
        'hold id(e) = e; function f(p) { id(id(do { let q = p; D(evaluate(q) * x^3) })) }; f(2)'
      )
    ).toEqual(['Multiply', 6, ['Power', 'x', 2]]);
    expect(
      value(
        'hold id(e) = e; function f() { const x = 5; id(id(do { let x = 2; D(x * y) })) }; f()'
      )
    ).not.toBe(2);
  });

  // CE-2493: a calculus node that writes no variable and mentions a name
  // that a node around it in the held operand binds or declares chooses its
  // variable in its place in the operand, where that name is declared.
  test('a calculus node that names a local of a held block', () => {
    const { value } = fresh();
    const H = 'hold id(e) = e; ';
    for (const [params, body, arg] of [
      ['p', 'do { let x = 3; D(p * x^2) }', '2'],
      ['p', 'do { let x = 3; 1 + D(p * x^2) }', '2'],
      ['p', 'do { let x = 3; Integrate(x => evaluate(p) * x) }', '2'],
      ['p', 'do { let x = 3; Integrate(Integrate(p * x * y)) }', '2'],
      ['p', 'do { let x = 3; Limit(p * x * y, 1) }', '2'],
      ['p', 'Sum(D(p * k * x^2), k, 1, 2)', '2'],
      ['p', 'do { let x = 3; id(D(p * x^2)) }', '2'],
      ['', 'do { let x = 2; D(x * y) }', ''],
      // A function literal in a local of the block.
      ['p', 'do { let g = (x) => D(p * x^2); g(3) }', '2'],
      ['p', 'do { let x = 3; let g = (y) => D(p * x^2 * y); g(1) }', '2'],
    ]) {
      const nested = value(
        `${H}function f(${params}) { id(id(${body})) }; f(${arg})`
      );
      expect(nested).toEqual(
        value(`${H}function f(${params}) { id(${body}) }; f(${arg})`)
      );
    }
    expect(
      value(H + 'function f(p) { id(id(do { let x = 3; D(p * x^2) })) }; f(2)')
    ).toBe(12);
    expect(
      value(
        H +
          'function f(p) { id(id(do { let g = (x) => D(p * x^2); g(3) })) }; f(2)'
      )
    ).toEqual(value('D(18)'));
    expect(
      value(
        H +
          'function f(p) { id(id(do { let x = 3; Integrate(x => evaluate(p) * x) })) }; f(2)'
      )
    ).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', 2, 'x']], 'x'],
    ]);
    expect(
      value(H + 'function f(p) { id(id(Sum(D(p * k * x^2), k, 1, 2))) }; f(2)')
    ).toEqual(['Multiply', 12, 'x']);
    // A caller constant `x` is not the variable: the local `x` of the block
    // is.
    expect(
      value(
        H +
          'function f() { const x = 5; id(id(do { let x = 2; D(x * y) })) }; f()'
      )
    ).toEqual(
      value(
        H + 'function f() { const x = 5; id(do { let x = 2; D(x * y) }) }; f()'
      )
    );
  });

  // CE-2507: variable inference sees the formula after explicit reads.
  // A nested held call must supply the same formula as a single call.
  test('a calculus node whose candidates include a caller local', () => {
    const { value } = fresh();
    const H = 'hold id(e) = e; ';
    for (const [params, body, arg] of [
      ['p', 'D(evaluate(p) * y)', '2'],
      ['p', 'D(evaluate(p) * t^2 + Length("ab"))', '2'],
      ['p', 'do { let G = Sin(t); D(p * G) }', '2'],
      ['p', 'D(x/x * evaluate(p) * y^2)', '2'],
      ['p, q', 'D(p * q * y)', '2, 3'],
      ['p', 'D(p(y))', '(t) => t^2'],
      ['p', 'D(p * y, y) + D(p * z)', '2'],
      ['p', 'Series(p * Exp(y))', '2'],
      // No variable is chosen: the locals are read, and the derivative
      // stays as outside a nested call.
      ['p', 'D(evaluate(p) * y * z)', '2'],
      ['p', 'Series(p * y * z)', '2'],
      ['p', 'do { let y = 3; D(p * y * t) }', '2'],
    ]) {
      const nested = value(
        `${H}function f(${params}) { id(id(${body})) }; f(${arg})`
      );
      expect(nested).toEqual(
        value(`${H}function f(${params}) { id(${body}) }; f(${arg})`)
      );
    }
    expect(
      value(H + 'function f(p) { id(id(D(evaluate(p) * y))) }; f(2)')
    ).toBe(2);
    expect(
      value(
        H +
          'function f(p) { id(id(D(evaluate(p) * t^2 + Length("ab")))) }; f(2)'
      )
    ).toEqual(['Multiply', 4, 't']);
    expect(
      value(H + 'function f(p) { id(id(D(evaluate(p) * y * z))) }; f(2)')
    ).toEqual(['D', ['Multiply', 2, 'y', 'z']]);
  });

  // CE-2479: an integrand with no limit infers its parameters from the
  // supplied formula. An escape can read a caller local before inference.
  test('a caller local in an integral with no limit', () => {
    const { value } = fresh();
    const H = 'hold id(e) = e; ';
    for (const [params, body, arg] of [
      ['p', 'Integrate(evaluate(p) * x^2)', '2'],
      ['p', 'Integrate(evaluate(p) * 3)', '2'],
      ['z', 'Integrate(a * z)', '3'],
      ['p', 'Integrate(p * x * y)', '2'],
      ['x', 'Integrate(x * y)', '2'],
      ['p', 'Integrate((p * x))', '2'],
      ['p', 'Integrate(Sin(p * x))', '2'],
      ['p', 'Integrate(evaluate(p) * x) + Integrate(p * y)', '2'],
      ['p', 'Integrate(Integrate(p * x * y))', '2'],
      // A `Function` integrand binds its own parameters.
      ['p', 'Integrate((x) => p * x)', '2'],
      ['x', 'Integrate(Function(p * x, x))', '2'],
      // A shorthand integrand: its parameter `_1` binds the `_` (CE-2495).
      ['p', 'Integrate(_ * evaluate(p))', '2'],
      ['p', 'Integrate(_ * p * x)', '2'],
      ['p', 'Integrate(_ * p + _2)', '2'],
      ['p', 'Integrate(_1 * p + _2)', '2'],
    ]) {
      const nested = value(
        `${H}function f(${params}) { id(id(${body})) }; f(${arg})`
      );
      expect(nested).toEqual(
        value(`${H}function f(${params}) { id(${body}) }; f(${arg})`)
      );
    }
    expect(
      value(H + 'function f(p) { id(id(Integrate(evaluate(p) * x^2))) }; f(2)')
    ).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', 2, ['Power', 'x', 2]]], 'x'],
    ]);
    expect(
      value(H + 'function f(p) { id(id(Integrate(evaluate(p) * 3))) }; f(2)')
    ).toEqual(['Integrate', ['Function', ['Block', 6]]]);
    expect(
      value(H + 'function f(p) { id(id(Integrate(_ * evaluate(p)))) }; f(2)')
    ).toEqual([
      'Integrate',
      ['Function', ['Block', ['Multiply', 2, '_1']], '_1'],
    ]);
  });

  // CE-2499: an integral with no limit of a call of a caller local that
  // holds a function chooses its variables from the value of its integrand,
  // so its integrand is read, as outside a nested call.
  test('an integral with no limit of a call of a caller local', () => {
    const { value } = fresh();
    const H = 'hold id(e) = e; ';
    for (const [params, body, arg] of [
      ['p', 'Integrate(evaluate(p(x)))', '(t) => t^2'],
      ['p', 'Integrate(evaluate(p(x)))', '(t) => t^2 + y'],
      ['p', 'Integrate(evaluate(p(x)))', '(t) => a * t^2'],
      ['p', 'Integrate(evaluate(p(y)))', '(t) => t * x'],
      ['p', 'Integrate(evaluate(p(x))) + 1', '(t) => t^2'],
      ['p, q', 'Integrate(evaluate(p(q, x)))', '(s, t) => s * t^2, 2'],
      ['p', 'Integrate(Integrate(evaluate(p(x))))', '(t) => t^2'],
      ['p', 'do { let x = 3; Integrate(evaluate(p(x))) }', '(t) => t^2'],
      ['p', 'do { let g = p; Integrate(evaluate(g(x))) }', '(t) => t^2'],
    ]) {
      const nested = value(
        `${H}function f(${params}) { id(id(${body})) }; f(${arg})`
      );
      expect(nested).toEqual(
        value(`${H}function f(${params}) { id(${body}) }; f(${arg})`)
      );
    }
    expect(
      value(
        H + 'function f(p) { id(id(Integrate(evaluate(p(x))))) }; f((t) => t^2)'
      )
    ).toEqual(['Integrate', ['Function', ['Block', ['Power', 'x', 2]], 'x']]);
    expect(
      value(
        H +
          'function f(p) { id(id(do { let x = 3; Integrate(evaluate(p(x))) })) }; f((t) => t^2)'
      )
    ).toEqual(['Integrate', ['Function', ['Block', 9]]]);
  });

  // CE-2401: the variable of a set-builder, with a caller local of the same
  // name, is the variable; the domain of its membership reads the caller
  // local.
  test('the variable of a set-builder is not replaced', () => {
    const { value } = fresh();
    const H = 'hold id(e) = e; ';
    expect(
      value(
        H +
          'function f(k) { id(Set(k, Condition(Element(k, [1, 2])))) }; f(100)'
      )
    ).toEqual(['Set', 1, 2]);
    expect(
      value(H + 'function f(k) { id(Set(2 * k, Element(k, [1, 2]))) }; f(100)')
    ).toEqual(['Set', 2, 4]);
    expect(
      value(
        H +
          'function f(k) { id(Set(Element(k, [1, 2, 3]), Condition(k > 1))) }; f(100)'
      )
    ).toEqual(['Set', 2, 3]);
    expect(
      value(H + 'function f(k) { id(Set(k, Condition(k > 0))) }; f(5)')
    ).toEqual(['Set', 'k', ['Condition', ['Greater', 'k', 0]]]);
    expect(
      value(
        H + 'function f(k) { id(Set(2 * k, Element(k, Range(1, k)))) }; f(3)'
      )
    ).toEqual(['Set', 2, 4, 6]);
    expect(
      value(
        H +
          'function f(k) { id(Set(Element(k, Range(1, k)), Condition(k > 1))) }; f(3)'
      )
    ).toEqual(['Set', 2, 3]);
    // In a literal set, `k` is a read.
    expect(value(H + 'function f(k) { id(Set(k, 1)) }; f(5)')).toEqual([
      'Set',
      1,
      5,
    ]);
  });

  test('a user function named `Set` binds nothing', () => {
    expect(
      fresh().value(
        'hold id(e) = e; function Set(a, b) { [a, b] }; function f(k) { id(Set(k, Element(k, [1, 2]))) }; f(100)'
      )
    ).toEqual(['List', 100, 'False']);
  });
});

// CE-1260: a binder of the body of a hold function that is not a `bind`
// parameter does not bind a name of the caller in the held argument.
describe('hold: a binder of the body and a name of the caller', () => {
  const SS =
    'hold ss(body, bind i, n) = Sum(Sum(body, (j, 1, i)), (i, 1, n))\n';

  test('a top-level variable, a local and a free name', () => {
    expect(fresh().value('let j = 10\n' + SS + 'ss(k * j, k, 2)')).toBe(50);
    expect(
      fresh().value(SS + 'function f() { let j = 10; ss(k * j, k, 2) }; f()')
    ).toBe(50);
    expect(fresh().value(SS + 'ss(5 * j, k, 2)')).toEqual([
      'Multiply',
      15,
      'j',
    ]);
  });

  test('a binder of the body with the name of the `bind` argument', () => {
    const { value } = fresh();
    // The `k` of the argument is the index of the outer `Sum`, not the
    // index of the inner one.
    expect(
      value(
        'hold s2(body, bind i, n) = Sum(Sum(i * k, (k, 1, 2)) + body, (i, 1, n))\ns2(k, k, 2)'
      )
    ).toBe(12);
  });

  test('a name of the argument that is a parameter of the hold function', () => {
    expect(fresh().value('let n = 10\n' + SS + 'ss(k * n, k, 2)')).toBe(50);
    expect(fresh().value(SS + 'ss(k * n, k, 2)')).toEqual(['Multiply', 5, 'n']);
    expect(fresh().value('let body = 10\n' + SS + 'ss(k * body, k, 2)')).toBe(
      50
    );
  });

  test('the new name of a binder is not the name of a parameter', () => {
    expect(
      fresh().value(
        'let j = 10\nhold ss(body, bind i, j_1) = Sum(Sum(body, (j, 1, i)), (i, 1, j_1))\nss(k * j, k, 2)'
      )
    ).toBe(50);
  });

  test('the `bind` parameter still binds the argument', () => {
    const { value } = fresh();
    expect(value('let j = 10\n' + SS + 'ss(j, j, 2)')).toBe(5);
  });
});

// CE-1261: a sum over one point whose index is a `bind` parameter is kept
// when the body is defined: a call replaces the index by the caller's symbol,
// and the held argument can read it.
describe('hold: a sum over one point with a `bind` index', () => {
  test('the sum reads the held argument at the point', () => {
    const { value } = fresh();
    expect(
      value('hold s(body, bind i, n) = Sum(body, (i, n, n))\ns(k, k, 3)')
    ).toBe(3);
    expect(
      value(
        'hold p(body, bind i, n) = Product(body, (i, n, n))\np(k + 1, k, 3)'
      )
    ).toBe(4);
    // An argument that does not read the index is the value of the sum.
    expect(value('s(q, k, 3)')).toBe('q');
  });

  test('a hold function that calls itself with its own held argument', () => {
    const RS =
      'hold rs(body, bind i, n) = if n <= 0 { 0 } else { Sum(body, (i, n, n)) + rs(body, i, n - 1) }\n';
    expect(fresh().value(RS + 'rs(k, k, 2)')).toBe(3);
    expect(fresh().value(RS + 'rs(k^2, k, 3)')).toBe(14);
  });

  test('a function that is not held gives the same value', () => {
    expect(fresh().value('f(b, i) = Sum(b, (i, 1, 1))\nf(5, 2)')).toBe(5);
  });
});

// CE-2168: the argument of a hold function is evaluated outside the calling
// function, so a store into a local of the caller that the callee cannot see
// would be lost. Such a call is an error, not the value before the store.
describe('hold: an argument that changes a local of the caller', () => {
  const ERR = (name: string) => [
    'Error',
    ['ErrorCode', "'held-argument-writes-caller-local'", `'${name}'`],
  ];

  test('a quoted store affects the caller only in an active escape', () => {
    const { value } = fresh();
    const store = 'do { p = p + 1; p }';
    expect(
      value(`hold id(e) = e; function f(p) { id(Hold(${store})) }; f(3)`)
    ).toEqual(['Hold', ['Block', ['Assign', 'p', ['Add', 'p', 1]], 'p']]);
    expect(
      value(`function g(p) { id(Hold(evaluate(${store}))) }; g(3)`)
    ).toEqual(ERR('p'));
  });

  test('a store, a compound store and an element store are errors', () => {
    const { value } = fresh();
    expect(
      value(
        'hold id(e) = e; function f() { let q = 3; let r = id(do { q = q + 1; q }); [r, q] }; f()'
      )
    ).toEqual(ERR('q'));
    expect(
      value(
        'hold twice(e) = e + e; function f() { let q = 3; twice(do { q = q + 1; q }) }; f()'
      )
    ).toEqual(ERR('q'));
    expect(
      value(
        'hold id(e) = e; function f() { let q = 3; id(do { q += 1; q }) }; f()'
      )
    ).toEqual(ERR('q'));
    expect(
      value('hold id(e) = e; function f(p) { id(do { p = p + 1; p }) }; f(3)')
    ).toEqual(ERR('p'));
    expect(
      value(
        'hold id(e) = e; function f() { let a = [1, 2]; id(do { a[1] = 5; a }) }; f()'
      )
    ).toEqual(ERR('a'));
    expect(
      value(
        'hold id(e) = e; function f() { let q = 3; id(Sum(do { q = q + 1; k }, k, 1, 3)) }; f()'
      )
    ).toEqual(ERR('q'));
    expect(
      value(
        'hold id(e) = e; function f() { let q = 1; let s = 2; id(do { (q, s) := (5, 6); q + s }) }; f()'
      )
    ).toEqual(ERR('q'));
  });

  test('the call is an error also when the body does not read the argument', () => {
    const { value } = fresh();
    expect(
      value(
        'hold k(e) = 1; function f() { let q = 3; k(do { q = 5; q }) }; f()'
      )
    ).toEqual(ERR('q'));
    // A hold function with a `bind` parameter.
    expect(
      value(
        'hold k(e, bind i) = 1; function f() { let q = 3; k(do { q = 5; q }, j) }; f()'
      )
    ).toEqual(ERR('q'));
  });

  test('a store into a cell of an array or a field of an object is kept', () => {
    const { value } = fresh();
    // The store changes the array in place, and the caller has the same
    // array.
    expect(
      value(
        'hold id(e) = e; function f() { let a = arrayFrom([1, 2, 3], "integer"); id(do { a[2] = 9; 0 }); a[2] }; f()'
      )
    ).toBe(9);
    expect(
      value(
        'type S = object{px: array<integer>}; hold id(e) = e; function f() { let s = S(px: arrayFrom([1, 2, 3], "integer")); id(do { s.px[2] = 9; 0 }); s.px[2] }; f()'
      )
    ).toBe(9);
    // The array on the path is changed, not the list or the record that
    // holds it.
    expect(
      value(
        'hold id(e) = e; function f() { let m = [arrayFrom([1, 2], "integer")]; id(do { m[1][2] = 9; 0 }); m[1][2] }; f()'
      )
    ).toBe(9);
    expect(
      value(
        'hold id(e) = e; function f() { let r = {arr: arrayFrom([1, 2], "integer")}; id(do { r.arr[1] = 7; 0 }); r.arr[1] }; f()'
      )
    ).toBe(7);
    // A container that a call gives: `q` is read, not stored.
    expect(
      value(
        'hold id(e) = e; let arr = arrayFrom([1, 2], "integer"); function row(k) { arr }; function f() { let q = 1; id(do { row(q)[1] += 1; 0 }); arr[1] }; f()'
      )
    ).toBe(2);
    // An element of a list of lists gives the variable a new list.
    expect(
      value(
        'hold id(e) = e; function f() { let a = [[1, 2], [3]]; id(do { a[1][2] = 9; a }) }; f()'
      )
    ).toEqual(ERR('a'));
  });

  test('a store that the callee can see, or into a local of the argument, is kept', () => {
    const { value } = fresh();
    // At the top level.
    expect(value('hold id(e) = e; let q = 3; id(do { q = q + 1; q })')).toBe(4);
    // A hold function defined in the calling function.
    expect(
      value(
        'function f() { let q = 3; hold id(e) = e; let r = id(do { q = q + 1; q }); [r, q] }; f()'
      )
    ).toEqual(['List', 4, 4]);
    // A local that the argument declares, also with the name of a local of
    // the caller.
    expect(
      value(
        'hold id(e) = e; function f() { let q = 3; id(do { let q = 5; q = q + 1; q }) }; f()'
      )
    ).toBe(6);
    expect(
      value(
        'hold id(e) = e; function f() { let q = 3; id(do { let s = 0; s = s + q; s }) }; f()'
      )
    ).toBe(3);
    // A read of a local of the caller.
    expect(
      value('hold id(e) = e; function f() { let q = 3; q = q + 1; id(q) }; f()')
    ).toBe(4);
  });
});

//
// A call of a hold function in the held argument of another call of a hold
// function with the same literal is an application of the caller, not a
// recursion of the body: the test of a recursion with a free symbol
// (`SymbolicRecursion`) does not see the outer application while its held
// argument is evaluated (`held-argument-reads.ts`).
//
describe('hold: a held argument that calls a hold function', () => {
  const cases: [string, unknown][] = [
    ['hold id(e) = e; id(id(x + 1))', ['Add', 'x', 1]],
    ['hold id(e) = e; id(id(x))', 'x'],
    ['hold id(e) = e; id(id(id(x + 1)))', ['Add', 'x', 1]],
    ['hold id(e) = e; id(id(2 + 1))', 3],
    // Two functions with the same literal `e ↦ e`.
    ['hold id(e) = e; hold g(e) = e; id(g(x + 1))', ['Add', 'x', 1]],
    ['hold id(e) = e; function k(e) { e }; id(k(x + 1))', ['Add', 'x', 1]],
    // A held argument forwarded to another hold function.
    ['hold p1(e) = e; hold p3(x) = p1(x); p3(p3(y + 1))', ['Add', 'y', 1]],
    ['hold twice(e) = e + e; twice(twice(x))', ['Multiply', 4, 'x']],
    ['hold id(e) = e; function f(p) { id(id(Limit(p * x, 1))) }; f(2)', 2],
    [
      'hold id(e) = e; function f(p) { id(id(Integrate(p * x^2, Limits(Nothing, 0, 1)))) }; f(3)',
      1,
    ],
  ];

  test.each(cases)('%s', (source, expected) => {
    expect(executeEpsil(new ComputeEngine(), source).value?.json).toEqual(
      expected
    );
  });

  test.each(cases)('%s (asynchronous)', async (source, expected) => {
    const result = await executeEpsilAsync(new ComputeEngine(), source);
    expect(result.value?.json).toEqual(expected);
  });

  test('a recursion of the body with a free symbol still declines', async () => {
    const sources = [
      'hold r(e) = r(e + 1); r(x)',
      'hold function r(n, e) { if (n == 0) { e } else { e + r(n - 1, e) } }; r(2, x)',
      // The held argument of the recursive call applies the function again:
      // that application is code of the body, not of the caller.
      'hold function r(n, e) { if (n == 0) { e } else { e + r(n - 1, r(0, e)) } }; r(2, x)',
      'hold function r(n, e) { if (n == 0) { e } else { e + r(n - 1, r(0, e)) } }; r(2, 5)',
      // A read of the held argument next to the recursive call, in the
      // operands of a broadcast, which the asynchronous route evaluates
      // together: the read does not hide this application from the call.
      'hold function r(n, e) { if (n == 0) { e } else { e + r(n - 1, e) + [0] } }; r(2, x)',
      // A held argument is compared as written: the value `2x` is not a part
      // of `x + x`.
      'hold function r(n, e) { if (n == 0) { e } else { r(n - 1, e) } }; r(2, x + x)',
    ];
    const expected = [
      ['r', 'x'],
      ['r', 2, 'x'],
      ['r', 2, 'x'],
      15,
      ['r', 2, 'x'],
      ['r', 2, ['Add', 'x', 'x']],
    ];
    sources.forEach((source, i) =>
      expect(executeEpsil(new ComputeEngine(), source).value?.json).toEqual(
        expected[i]
      )
    );
    for (const [i, source] of sources.entries())
      expect(
        (await executeEpsilAsync(new ComputeEngine(), source)).value?.json
      ).toEqual(expected[i]);
  });

  // CE-3162: the value of each inner application is its argument.
  test.each([
    'hold function r(n, e) { if (n == 0) { e } else { r(n - 1, e) } }; r(2, x)',
    'hold function r(n, e) { if (n == 0) { e } else { r(n - 1, r(0, e)) } }; r(2, x)',
  ])('a recursion that gives its held argument back: %s', async (source) => {
    expect(executeEpsil(new ComputeEngine(), source).value?.json).toBe('x');
    expect(
      (await executeEpsilAsync(new ComputeEngine(), source)).value?.json
    ).toBe('x');
  });
});

// CE-5305: the body reads the formula that it holds, so the derivative of the call
// is the one of its value.
describe('hold: the derivative of a call', () => {
  const TIMES = 'function times(e, hold f, bind v) { e*D(f, v) }\n';
  const text = (source: string) =>
    String(executeEpsil(new ComputeEngine(), source).value);

  test('the program of the issue, as written', () => {
    expect(
      text(`function times(e, hold f, bind v) { e*D(f, v) }
[times(3, k^2*x, k), D(times(3, k^2*x, k), x)]`)
    ).toBe('[6k * x,6k]');
  });

  test.each([
    ['D(times(3, k^2*x, k), k)', '6x'],
    ['D(times(x, k^2*x, k), x)', '4k * x'],
    ['D(times(x, x^2, x), x)', '4x'],
    ['D(times(3, a^2, a), x)', '0'],
    ['D(times(3, k^2*x^2, k), x, x)', '12k'],
    ['D(x*times(3, k^2*x, k) + x, x)', '12k * x + 1'],
    ['D(times(3, k^2*g(x), k), x)', '6k * Apply(Derivative(g, 1), x)'],
    ['let x = 2\nD(times(3, k^2*x, k), x)', '6k'],
    ['let k = 5\nD(times(3, k^2*x, k), x)', '6k'],
    ['h(z) = times(3, k^2*z, k)\nD(h(x^2), x)', '12k * x'],
    ['function g(p) { D(times(3, k^2*p, k), x) }\ng(x^2)', '12k * x'],
    ['[D(times(j, k^2*x, k), x) for j in 1..2]', '[2k,4k]'],
  ])('%s', (source, expected) => {
    expect(text(TIMES + source)).toBe(expected);
  });

  test('a sum, an integral and a derivative in a name of the program', () => {
    const s = (body: string) =>
      text(`function s(e, hold f, bind i) { e*${body} }\nD(s(2, i*x^2, i), x)`);
    expect(s('Sum(f, (i, 1, 3))')).toBe('24x');
    expect(s('Integrate(f, (i, 0, 1))')).toBe('2x');
    expect(text('function t(e, hold f) { e*D(f, k) }\nD(t(3, k^2*x), x)')).toBe(
      '6k'
    );
  });

  test('a body that reads the variable', () => {
    const t = 'function t(e, hold f, bind v) { let r = x*D(f, v); e*r }\n';
    expect(text(`${t}D(t(3, k^2, k), x)`)).toBe('6k');
    expect(text(`${t}D(Sum(j*t(3, k^2, k), (j, 1, 2)), x)`)).toBe('18k');
    // The variable is in the bound of the sum.
    expect(text(`${t}D(Sum(j, (j, 1, t(3, k^2, k))), x)`)).toContain('D(');
    // When every parameter is held, the derivative of the call has no value.
    const all = 'hold t(f, bind v) = x*D(f, v)\n';
    expect(text(`${all}D(Sum(j*t(k^2, k), (j, 1, 2)), x)`)).toBe(
      '3D(t(k^2, k), x)'
    );
  });

  // CE-5305: the elements and the derivatives that are stored depend on the
  // variables that the body of the function reads.
  test('a variable of the body that is assigned after the first evaluation', () => {
    const program = (def: string, value: string) =>
      text(`let a = 2\n${def}\nfunction w() { ${value} }
let r = w()\na = 5\n[r, w()]`);
    expect(program('function t(e, hold f) { a*e*f }', 'D(t(3, x^2), x)')).toBe(
      '[12x,30x]'
    );
    expect(
      program(
        'function t(e, hold f) { let r = a*e; r*D(f, k) }',
        'D(t(3, k^2*x^2), x)'
      )
    ).toBe('[24k * x,60k * x]');
    const list = (def: string) =>
      text(`let a = 2\n${def}\nlet L = map(y => t(y, 1), 1..3)
let r = L[2]\na = 5\n[r, L[2]]`);
    expect(list('function t(e, hold f) { a*e*f }')).toBe('[4,10]');
    expect(list('t(1, f) = 0\nt(e, f) = a*e*f')).toBe('[4,10]');
  });

  test('a body that reads a variable that holds a random call', () => {
    const ce = new ComputeEngine();
    ce.assign('r', ce.box(['Random']));
    const source = 'function t(e, hold f) { r*e*f }\nD(t(3, x^2), x)';
    expect(String(executeEpsil(ce, source).value)).toBe('D(t(3, x^2), x)');
  });

  // The body reads its own variable, not the local of the caller with that name.
  test('a caller with a local that has the name of a variable of the body', () => {
    const inCaller = (outer: string, local: string, body: string) => {
      const ce = new ComputeEngine();
      ce.assign('r', outer === 'Random()' ? ce.box(['Random']) : ce.box(2));
      return String(
        executeEpsil(
          ce,
          `function q(z) { r*z }
function qh(z, hold p) { r*z*p }
function qq(z) { qh(z, 1) }
function t(e, hold f) { ${body} }
function w() { let r = ${local}; D(t(3, x^2), x) }
w()`
        ).value
      );
    };
    for (const body of ['r*e*f', 'q(e)*f', 'qh(e, 1)*f', 'qq(e)*f']) {
      expect(inCaller('2', 'Hold(Random())', body)).toBe('12x');
      expect(inCaller('Random()', '7', body)).toBe('D(t(3, x^2), x)');
    }
  });

  test('a function that the body or an argument calls, with a local', () => {
    const q = 'function q(z) { let u = 2z; u }\n';
    const t = 'function t(e, hold f) { q(e)*f }\n';
    const qh = 'function qh(z, hold p) { let u = 2z; u*p }\n';
    expect(text(`${q}${t}D(t(3, x^2), x)`)).toBe('12x');
    expect(text(`${q}${t}D(t(q(3), x^2), x)`)).toBe('24x');
    expect(
      text(`${qh}function t(e, hold f) { qh(e, 1)*f }\nD(t(3, x^2), x)`)
    ).toBe('12x');
    expect(text(`let q = z => do { let u = 2z; u }\n${t}D(t(3, x^2), x)`)).toBe(
      '12x'
    );
    // A write of a variable of the program is an effect.
    const count = 'let c = 0\nfunction q(z) scope { c = c + 1; z }\n';
    expect(
      text(
        `${count}function t(e, hold f) scope { q(e)*f }\n[D(t(3, x^2), x), c]`
      )
    ).toBe('[D(t(3, x^2), x),0]');
  });

  test('a held operand that the body does not differentiate', () => {
    const th = 'function th(e, hold f) { e*f }\n';
    expect(text(`${th}D(th(3, x^2), x)`)).toBe('6x');
    expect(text(`${th}D(th(g(x), x), x)`)).toBe(
      'x * Apply(Derivative(g, 1), x) + g(x)'
    );
  });

  test('stays unevaluated: every parameter held, an effect, a recursion with no end', () => {
    expect(
      text('hold function th(f, bind v) { 3*D(f, v) }\nD(th(k^2*x, k), x)')
    ).toBe('D(th(k^2 * x, k), x)');
    const count = 'let c = 0\nfunction t(e, hold f) scope { c = c + 1; e*f }\n';
    expect(text(`${count}[D(t(3, x^2), x), c]`)).toBe('[D(t(3, x^2), x),0]');
    const q = 'function q(hold e, n) { if n > 0 { q(e, n - 1) } else { e } }\n';
    expect(text(`${q}D(q(w^3, m), w)`)).toBe('D(q(w^3, m), w)');
    expect(text(`${q}D(q(w^3, 1), w)`)).toBe('3w^2');
  });
});

// CE-4961: the variable that a call passes at a `bind` parameter is not a free
// symbol for the test of a symbolic recursion, in the arguments of a recursive
// call or in its value.
describe('hold: a recursive call that passes on the variable of a bind parameter', () => {
  const DERIVATIVE = `function h(hold e, bind v, p, n) { if n > 0 { h(e, v, D(e, v), n - 1) } else { p } }
`;
  const CLOSURE = `function h(hold e, bind v, f, n) {
  let k = () => v
  if n > 0 { h(e, v, k, n - 1) } else { D(e, v) }
}
`;

  /** The text of the value of `source`, which is the same on the asynchronous
   * route. */
  async function text(source: string): Promise<string> {
    const value = String(executeEpsil(new ComputeEngine(), source).value);
    const result = await executeEpsilAsync(new ComputeEngine(), source);
    expect(String(result.value)).toBe(value);
    return value;
  }

  // The programs of the issue, as written.
  test.each([
    `${DERIVATIVE}print(h(w^2, w, 0, 2))`,
    `${CLOSURE}print(h(w^2, w, () => 0, 1))`,
  ])('the witness: %s', (source) => {
    const { ce, run } = fresh();
    const output: string[] = [];
    ce.effects = {
      console: { log: (line) => void output.push(line), readLine: () => '' },
    };
    expect(run(source).diagnostics).toEqual([]);
    expect(output).toEqual(['2w']);
  });

  test.each([
    [`${DERIVATIVE}h(w^2, w, 0, 5)`, '2w'],
    // The value is an argument of the inner call, with another name in it.
    [`${DERIVATIVE}h(a*w^2, w, a, 3)`, '2a * w'],
    [`${CLOSURE}h(a*w^2, w, () => a, 3)`, '2a * w'],
    // The variable is a parameter of a running function.
    [
      `${DERIVATIVE}function g(x) { h(x^2, x, 0, 2) }\n(g(t), g(3), g(t^2))`,
      '(2t, 6, 2t^2)',
    ],
    [`${DERIVATIVE}map(x => h(x^2, x, 0, 2), [1, 2, 3])`, '[2,4,6]'],
    // The variable is the one of another call.
    [
      `${DERIVATIVE}function o(hold e, bind u) { h(e, u, 0, 2) }\no(w^2, w)`,
      '2w',
    ],
    [`${DERIVATIVE}let r = h(w^2, w, 0, 2); w = 5; r`, '2w'],
    // Each level differentiates the value of the level before.
    [
      'function d(hold e, bind v, p, n) { if n > 0 { d(e, v, D(p, v), n - 1) } else { p } }\nd(w^4, w, w^4, 3)',
      '24w',
    ],
    // A name that only the held formula holds is not tested, as when the call
    // passes 1 in place of the variable.
    [
      'function s(hold e, bind v, p, n) { if n > 0 { e * s(e, v, p, n - 1) } else { p } }\n(s(z, w, 1, 3), s(z, w, w, 3))',
      '(z^3, w * z^3)',
    ],
    // The value holds the variable only, next to another name in an argument.
    [
      'function d(hold e, bind v, q, n) { if n > 0 { d(e, v, q, n - 1) } else { D(e, v) } }\nd(w^2, w, z, 2)',
      '2w',
    ],
    [
      `function ev(hold e, bind v, p, n) { if n > 0 { od(e, v, D(e, v), n - 1) } else { p } }
function od(hold e, bind v, p, n) { if n > 0 { ev(e, v, p, n - 1) } else { 0 } }
ev(w^2, w, 0, 4)`,
      '2w',
    ],
  ])('%s', async (source, expected) => {
    expect(await text(source)).toBe(expected);
  });

  test.each([
    [
      'a value that grows with a name of the caller',
      'function s(hold e, bind v, q, n) { if n > 0 { q + s(e, v, q, n - 1) } else { q } }\ns(w^2, w, z, 2)',
    ],
    [
      'a recursion with no end',
      'function s(hold e, bind v, p, n) { s(e, v, v, n + 1) }\ns(w^2, w, 0, 1)',
    ],
  ])('%s still declines', async (_, source) => {
    expect(await text(source)).toMatch(/^Apply\(/);
  });
});

// CE-2521: a caller local below a node that is not canonical (the operand of
// `Expand`, of another lazy operator of the library) would stay a name in the
// callee. The call is an error that names the local, in a single call and in
// a nested one.
describe('hold: a caller local below a node that is not a read', () => {
  const ERR = (name: string) => [
    'Error',
    ['ErrorCode', "'held-argument-reads-caller-local'", `'${name}'`],
  ];
  const H = 'hold id(e) = e; ';

  test.each([
    'integrate(x, (evaluate(variable()), 0, evaluate(bound())))',
    'std::integrate(x, evaluate(variable()), 0, evaluate(bound()))',
    'D(x^3, [evaluate(variable()), evaluate(bound())])',
    'limit(x, evaluate(variable()), evaluate(bound()))',
    'series(x, evaluate(variable()), 0, evaluate(bound()))',
  ])(
    'Hold leaves the computed name in %s for the inner binder',
    async (body) => {
      const source = `
      let n = 0
      function variable() scope { n = n + 10; x }
      function bound() scope { n = n + 1; n }
      let h = Hold(${body})
      let before = n
      ReleaseHold(h)
      (before, n)
    `;
      expect(fresh().value(source)).toEqual(['Tuple', 1, 11]);
      expect(
        (await executeEpsilAsync(new ComputeEngine(), source)).value?.json
      ).toEqual(['Tuple', 1, 11]);
    }
  );

  test.each([
    ['id(id(D(x^3, [evaluate(v), p])))', ['Multiply', 6, 'x']],
    ['id(id(Integrate(x, (evaluate(v), 0, p))))', 2],
    ['id(id(Integrate(x, evaluate(v), 0, p)))', 2],
    ['id(id(Integrate(evaluate(p)*x, (x, 0, p))))', 4],
    ['id(id(Integrate(evaluate(p)*x, x, 0, p)))', 4],
    ['id(id(Limit(evaluate(p)*x, evaluate(v), p)))', 4],
    ['id(id(Series(evaluate(p)*x, evaluate(v), 0, p)))', ['Multiply', 2, 'x']],
  ] as const)(
    'formula names, orders and bounds in %s',
    async (body, expected) => {
      const source = `${H}function f(p, v) { ${body} }; f(2, x)`;
      expect(fresh().value(source)).toEqual(expected);
      expect(
        (await executeEpsilAsync(new ComputeEngine(), source)).value?.json
      ).toEqual(expected);
    }
  );

  test.each([
    ['id(Hold(evaluate(p) + p))', ['Hold', ['Add', 2, 'p']]],
    ['id(id(Hold(ReleaseHold(p))))', ['Hold', 2]],
    ['id(Hold(Hold(evaluate(p))))', ['Hold', ['Hold', ['Evaluate', 'p']]]],
    ['id(isSame(p, 2))', 'False'],
    ['id(isSame(evaluate(p), 2))', 'True'],
    ['id(std::Hold(std::evaluate(p)))', ['Hold', 2]],
    ['id(canonicalForm(Hold(evaluate(p) + 0)))', ['Hold', 2]],
    ['id(canonicalForm(evaluate(p)))', 2],
    ['id(Hold(evaluate(Expand(p*x))))', ERR('p')],
  ] as const)(
    'only active escapes read caller locals in %s',
    async (body, expected) => {
      const source = `${H}function f(p) { ${body} }; f(2)`;
      expect(fresh().value(source)).toEqual(expected);
      expect(
        (await executeEpsilAsync(new ComputeEngine(), source)).value?.json
      ).toEqual(expected);
    }
  );

  test('binding the caller local does not execute the escape', () => {
    expect(
      fresh().value(`
        let n = 0
        function tick(k) scope { n = n + 1; k }
        hold skip(e) = 0
        hold id(e) = e
        function f(p) scope {
          skip(Hold(evaluate(tick(p))))
          id(Hold(evaluate(tick(p))))
        }
        (f(2), n)
      `)
    ).toEqual(['Tuple', ['Hold', 2], 1]);
  });

  test('a parameter or a local below a lazy operator is an error', () => {
    const { value } = fresh();
    for (const body of [
      'Expand(p*(x+1)^2)',
      'Simplify(p*x + p*x)',
      'Together(p/x + 1/x)',
      '[p, x] |> Reverse',
      'Expand(p)',
      'ReplaceAll(p*x, x -> 3)',
    ]) {
      expect(value(`${H}function f(p) { id(${body}) }; f(2)`)).toEqual(
        ERR('p')
      );
      expect(value(`${H}function f(p) { id(id(${body})) }; f(2)`)).toEqual(
        ERR('p')
      );
    }
    // CE-2545: a lazy operator whose canonical form makes its operand
    // canonical gives in a nested call the value of the single call.
    for (const [body, expected] of [
      ['Head(p + x)', 'Add'],
      ['Numerator(p/x)', 2],
      ['N(p*Pi)', { num: '6.283185307179586476925286' }],
      ['Evaluate(p*x)', ['Multiply', 2, 'x']],
      ['Residue(p/x, x, 0)', 2],
      [
        'TrigReduce(p*Sin(x)^2)',
        ['Add', ['Negate', ['Cos', ['Multiply', 2, 'x']]], 1],
      ],
    ] as const) {
      expect(value(`${H}function f(p) { id(${body}) }; f(2)`)).toEqual(
        expected
      );
      expect(value(`${H}function f(p) { id(id(${body})) }; f(2)`)).toEqual(
        expected
      );
    }
    // In a value of a dictionary.
    expect(
      value(`${H}function f(p) { id(id({"a": id(Numerator(p/x))})) }; f(2)`)
    ).toEqual({ dict: { a: 2 } });
    for (const arg of ['{"a": Expand(p*x)}', 'id({"a": Expand(p*x)})'])
      expect(value(`${H}function f(p) { id(${arg}) }; f(2)`)).toEqual(ERR('p'));
    // At every depth, and for a `let` local of a block of the caller.
    expect(
      value(`${H}function f(p) { id(id(id(Numerator(p/x)))) }; f(2)`)
    ).toBe(2);
    expect(
      value(`${H}function f() { let q = 3; id(id(Head(q + x))) }; f()`)
    ).toBe('Add');
    expect(
      value(`${H}function f() { let q = 2; id(Expand(q*(x+1))) }; f()`)
    ).toEqual(ERR('q'));
    // A local that holds a function, called below the lazy operator.
    expect(
      value(`${H}function f(g) { id(Expand(g(x))) }; f((t) => t^2)`)
    ).toEqual(ERR('g'));
    // In the held operand of a call with a `bind` parameter.
    expect(
      value(
        'hold function mySum(e, bind k, n) { Sum(e, k, 1, n) }; function f(p) { mySum(Expand(p*k), k, 2) }; f(2)'
      )
    ).toEqual(ERR('p'));
  });

  test('a name that a node binds hides only the reads in its scope', () => {
    const { value } = fresh();
    // The parameter of a function literal beside a read of the local.
    expect(
      value(
        `${H}function f(p) { id(Expand(Map((p) => p*x, [1, 2]) + p*x)) }; f(2)`
      )
    ).toEqual(ERR('p'));
    // The key of an entry beside a read of the local in its value.
    expect(
      value(
        `${H}function f(k) { id(id(Expand(Dictionary(Tuple(k, k))))) }; f(10)`
      )
    ).toEqual(ERR('k'));
    // A bound of a sum, in the flat and in the clause spelling.
    expect(
      value(`${H}function f(n) { id(Expand(Sum(k, k, 1, n))) }; f(3)`)
    ).toEqual(ERR('n'));
    expect(
      value(`${H}function f(n) { id(Expand(Sum(k, (k, 1, n)))) }; f(3)`)
    ).toEqual(ERR('n'));
    // CE-2523: a bound of the clause of an index reads the enclosing name,
    // also when it is the name of the index, in each spelling of the clause.
    for (const sum of [
      'Sum(k, (k, 1, k))',
      'Sum(k, k, 1, k)',
      'Product(k, (k, 1, k))',
      'Sum(k, Element(k, [1, k]))',
      'Integrate(k, k, 0, k)',
    ])
      expect(value(`${H}function f(k) { id(Expand(${sum})) }; f(3)`)).toEqual(
        ERR('k')
      );
    // The order of an order pair of `D` reads the enclosing scope.
    expect(
      value(`${H}function f(p) { id(Expand(D(p*x^3, [x, p]))) }; f(2)`)
    ).toEqual(ERR('p'));
  });

  test('an index hides the name where it is in scope (CE-2523)', () => {
    const { value } = fresh();
    expect(
      value(`${H}function f(k) { id(Expand(Sum(k, (k, 1, 3)))) }; f(10)`)
    ).toEqual(['Sum', 'k', ['Limits', 'k', 1, 3]]);
    expect(
      value(`${H}function f(k) { id(Expand(Sum(k, k, 1, 3))) }; f(10)`)
    ).toEqual(['Sum', 'k', ['Limits', 'k', 1, 3]]);
    // An index is in scope in the bounds of the other clauses.
    expect(
      value(
        `${H}function f(k) { id(Expand(Sum(j, (j, 1, k), (k, 1, 3)))) }; f(10)`
      )
    ).toEqual(['Sum', 'j', ['Limits', 'j', 1, 'k'], ['Limits', 'k', 1, 3]]);
    // The variable of an order pair of `D`.
    expect(
      value(`${H}function f(x) { id(Expand(D(x^3, [x, 2]))) }; f(5)`)
    ).toEqual(['Multiply', 6, 'x']);
  });

  test('a capture of a match case hides the name in its guard and body (CE-2547)', () => {
    const { value } = fresh();
    const CASES = 'k if k > 1 => k * x; _ => 0';
    expect(
      value(`${H}function f(k) { id(match 3 { ${CASES} }) }; f(5)`)
    ).toEqual(['Multiply', 3, 'x']);
    // A pin in the pattern and a guard of another capture read the local.
    expect(
      value(`${H}function f(k) { id(match 3 { == k => 1; _ => 0 }) }; f(3)`)
    ).toEqual(ERR('k'));
    expect(
      value(
        `${H}function f(k) { id(match 3 { j if j > k => 1; _ => 0 }) }; f(2)`
      )
    ).toEqual(ERR('k'));
    // A held `match` in a function keeps the capture: released, it gives the
    // value of the same `match` with no `Hold`.
    const held = value(`function g(k) { Hold(match 3 { ${CASES} }) }; g(5)`);
    expect(held).toEqual([
      'Hold',
      [
        'Match',
        3,
        ['MatchCase', '_k', ['Greater', 'k', 1], ['Multiply', 'k', 'x']],
        ['MatchCase', '_', 0],
      ],
    ]);
    expect(
      value(`function h(k) { ReleaseHold(Hold(match 3 { ${CASES} })) }; h(5)`)
    ).toEqual(['Multiply', 3, 'x']);
    // A closure that the call returns.
    expect(value(`function c(k) { x => match 3 { ${CASES} } }; c(5)(2)`)).toBe(
      6
    );
    // An assignment to the capture is not a write of the parameter.
    expect(
      value(
        'function d(k) { x => match 3 { k => do { k := k + x; k } } }; d(5)(2)'
      )
    ).toBe(5);
  });

  test('a call of a user function named MatchCase binds nothing (CE-2547)', () => {
    const { value } = fresh();
    expect(
      value(
        'function MatchCase(p, b) { b }; function f(k) { Hold(MatchCase(_k, k)) }; f(5)'
      )
    ).toEqual(['Hold', [programName('MatchCase'), '_k', 'k']]);
    expect(
      value(
        'function MatchCase(p, b) { b }; function f(k) { x => MatchCase(_k, k) }; f(5)(0)'
      )
    ).toBe(5);
  });

  test('the same call on the asynchronous route', async () => {
    const { ce } = fresh();
    const result = await executeEpsilAsync(
      ce,
      `${H}function f(p) { id(Expand(p*(x+1)^2)) }; f(2)`
    );
    expect(result.value?.json).toEqual(ERR('p'));
  });

  test('a name that is not a read of the local is not an error', () => {
    const { value } = fresh();
    // A name that a node of the argument binds or declares.
    expect(
      value(`${H}function f(p) { id(Expand(Map((p) => p*x, [1, 2]))) }; f(2)`)
    ).toEqual(['List', 'x', ['Multiply', 2, 'x']]);
    expect(
      value(`${H}function f(p) { id(do { let r = p; Expand(r*x) }) }; f(2)`)
    ).toEqual(['Multiply', 2, 'x']);
    // A `bind` argument.
    expect(
      value(
        'hold function mySum(e, bind k, n) { Sum(e, k, 1, n) }; function f(k) { mySum(Expand(k*x), k, 2) }; f(5)'
      )
    ).toEqual(['Multiply', 3, 'x']);
    // The operand of `Hold`, a qualified name, the key of an entry, the
    // variable of a set-builder and of a `D`.
    expect(value(`${H}function f(p) { id(id(Hold(p + x))) }; f(2)`)).toEqual([
      'Hold',
      ['Add', 'p', 'x'],
    ]);
    expect(
      value(`${H}function f() { let Pi = 3; id(Expand(std::pi)) }; f()`)
    ).toBe('Pi');
    expect(
      value(`${H}function f(k) { id(id(Dictionary(Tuple(k, 1)))) }; f(10)`)
    ).toEqual({ dict: { k: 1 } });
    expect(
      value(`${H}function f(k) { id(id(Set(k, Condition(k > 0)))) }; f(5)`)
    ).toEqual(['Set', 'k', ['Condition', ['Greater', 'k', 0]]]);
    expect(value(`${H}function f(x) { id(id(D(x^3, [x, 2]))) }; f(5)`)).toEqual(
      ['Multiply', 6, 'x']
    );
    // A name that the callee reaches: a top-level `let`.
    expect(
      value(`let a = 3; ${H}function f(p) { id(Expand(a*x)) }; f(2)`)
    ).toEqual(['Multiply', 3, 'x']);
    // A read of the local outside the lazy operator is replaced.
    expect(value(`${H}function f(p) { id(id(Sin(p*x))) }; f(2)`)).toEqual([
      'Sin',
      ['Multiply', 2, 'x'],
    ]);
  });
});

//
// The contract of the `lazy` flag of `OperatorDefinition` for a host
// operator that a hold function calls with one of its parameters: the
// handler reads the held argument with `operand.canonical.value`.
//
describe('hold: a lazy host operator reads the held arguments', () => {
  /** An engine with `Seen`, which records what its handler reads: the held
   * argument as written, and the value of each of its items. */
  function withSeen(lazy: boolean) {
    const ce = new ComputeEngine();
    const seen: { held: unknown; values: unknown[] }[] = [];
    ce.declare('Seen', {
      signature: '(any) -> any',
      lazy,
      evaluate: ([operand]) => {
        const held = lazy ? operand.canonical.value : operand;
        // A rest parameter is a `List` of its arguments
        // (`docs/plans/2026-11-29-tuple-as-value.md`, D7).
        const items = held?.operator === 'List' ? held.ops! : [held!];
        seen.push({
          held: held?.json,
          values: items.map((x) => x.evaluate().json),
        });
        return ce.True;
      },
    });
    const run = (source: string) => {
      seen.length = 0;
      const result = executeEpsil(ce, source);
      expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
        []
      );
      return seen.map((s) => ({ ...s }));
    };
    return run;
  }

  const ROLLS = 'let rolls = [1, 2, 2, 3]';

  test('a rest parameter is a List of the arguments as written', () => {
    const run = withSeen(true);
    expect(
      run(`hold function plot(...args) { Seen(args) }
${ROLLS}
plot(histogram(rolls, 1), 5)`)
    ).toEqual([
      {
        held: ['List', ['Histogram', 'rolls', 1], 5],
        values: [['List', ['Tuple', 1, 4]], 5],
      },
    ]);
    expect(run(`hold function plot(...args) { Seen(args) }\nplot()`)).toEqual([
      { held: ['List'], values: [] },
    ]);
  });

  test('a parameter that is not a rest parameter is its argument', () => {
    const run = withSeen(true);
    expect(run(`hold function f(e) { Seen(e) }\nlet a = 3\nf(a + 1)`)).toEqual([
      { held: ['Add', 'a', 1], values: [4] },
    ]);
    expect(
      run(`function g(hold e, n) { Seen(e) }\nlet a = 3\ng(a + 1, 2)`)
    ).toEqual([{ held: ['Add', 'a', 1], values: [4] }]);
  });

  test('a local of a calling function is replaced by its value', () => {
    const run = withSeen(true);
    expect(
      run(`hold function plot(...args) { Seen(args) }
function h(p) { let q = [1, 1, 2]; plot(histogram(q, 1), p + 1) }
h(10)`)
    ).toEqual([
      {
        held: ['List', ['Histogram', ['List', 1, 1, 2], 1], 11],
        values: [['List', ['Tuple', 1, 3]], 11],
      },
    ]);
  });

  test('an operator that is not lazy receives the evaluated arguments', () => {
    const run = withSeen(false);
    expect(
      run(`hold function plot(...args) { Seen(args) }
${ROLLS}
plot(histogram(rolls, 1), 5)`)
    ).toEqual([
      {
        held: ['List', ['List', ['Tuple', 1, 4]], 5],
        values: [['List', ['Tuple', 1, 4]], 5],
      },
    ]);
  });
});
