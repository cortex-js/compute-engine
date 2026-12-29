import { ComputeEngine } from '../../../src/compute-engine';
import { expand } from '../../../src/compute-engine/boxed-expression/expand';
import { executeEpsil } from '../../../src/epsil/execute-epsil';
import { checkJson, engine } from '../../utils';
import { isFunction } from '../../../src/compute-engine/boxed-expression/type-guards';

function checkExpand(s: string): string {
  return checkJson(engine.expr(['Expand', engine.parse(s)]));
}

describe('EXPAND POWER', () => {
  test(`Power`, () =>
    expect(checkExpand(`(a+b)^6`)).toMatchInlineSnapshot(`
      box       = ["Expand", ["Power", ["Add", "a", "b"], 6]]
      eval-auto = a^6 + b^6 + 6b * a^5 + 6a * b^5 + 15b^4 * a^2 + 15a^4 * b^2 + 20a^3 * b^3
    `));

  // 64*a**6 + 768*a**5*b**2 + 3840*a**4*b**4 + 10240*a**3*b**6 + 15360*a**2*b**8 + 12288*a*b**10 + 4096*b**12
  test(`Power`, () =>
    expect(checkExpand(`(2a+4b^2)^6`)).toMatchInlineSnapshot(`
      box       = [
        "Expand",
        [
          "Power",
          ["Add", ["Multiply", 4, ["Square", "b"]], ["Multiply", 2, "a"]],
          6
        ]
      ]
      eval-auto = 4096b^(12) + 12288a * b^(10) + 15360b^8 * a^2 + 10240b^6 * a^3 + 3840a^4 * b^4 + 768a^5 * b^2 + 64a^6
    `));
});

describe('CE-3794: an integer power of a product or a quotient', () => {
  const ce = new ComputeEngine();
  ce.declare('Y', 'any');
  ce.declare('Z', 'any');
  ce.declare('draw', { signature: '(number) -> number', effects: ['random'] });
  const expanded = (s: string) =>
    ce
      .expr(['Expand', ce.parse(s)])
      .evaluate()
      .toString();

  test('the Epsil program of the issue', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      '[expand((n * (n + 1) / 2)^2), expand((n * (n + 1))^2), expand(n^2 * (n + 1)^2)]'
    );
    expect(value.toString()).toBe(
      '[1/4 * n^4 + 1/2 * n^3 + 1/4 * n^2,n^4 + 2n^3 + n^2,n^4 + 2n^3 + n^2]'
    );
  });

  test.each([
    ['(xy)^2', 'x^2 * y^2'],
    ['(xy)^2-x^2y^2', '0'],
    ['3(n(n+1))^2', '3n^4 + 6n^3 + 3n^2'],
    ['(-n(n+1))^3', '-n^6 - 3n^5 - 3n^4 - n^3'],
    ['(n(n+1))^{-2}', '1 / (n^4 + 2n^3 + n^2)'],
    ['((x+1)^2(x-1))^2', 'x^6 + 2x^5 - x^4 - 4x^3 - x^2 + 2x + 1'],
    // The numerator is expanded, the denominator is not
    ['(\\frac{n+1}{m})^2', 'n^2 / m^2 + (2n) / m^2 + m^(-2)'],
    ['(\\frac{x}{z+1})^3', 'x^3 / (z + 1)^3'],
    [
      '(x\\frac{y+1}{y-1})^2',
      '(x^2 * y^2) / (y - 1)^2 + (2y * x^2) / (y - 1)^2 + x^2 * (y - 1)^(-2)',
    ],
  ])('%s', (input, result) => expect(expanded(input)).toBe(result));

  test('CE-4078: a product of nested exponents above 2^53 stays exact', () => {
    const nested = ['x', 'y', 'z'].reduceRight<any>(
      (inner, name) => ['Power', ['Multiply', name, inner], 300001],
      'w'
    );
    const at = { x: 1, y: 1, z: -1, w: 1 };
    // 300001^3 is odd
    expect(expand(ce.box(nested)).subs(at).evaluate().toString()).toBe('-1');
  });

  test('a power of a product with a power of a product', () => {
    const inner = ['Power', ['Multiply', 'y', ['Add', 'n', 1]], 2];
    const expr = ce.box(['Power', ['Multiply', 'x', inner], 2] as any);
    const same = ce.parse('x^2 y^4 (n^4+4n^3+6n^2+4n+1)');
    expect(expand(expr).isSame(expand(same))).toBe(true);
    expect(expand(expr).nops).toBe(5);
  });

  test('a power with a float or a symbolic exponent is not expanded', () => {
    for (const s of ['(n(n+1))^{2.0}', '(n(n+1))^{k}', '(n(n+1))^{1/2}']) {
      const expr = ce.parse(s);
      expect(ce.expr(['Expand', expr]).evaluate().isSame(expr)).toBe(true);
    }
  });

  test('a power of two factors that may be matrices is not expanded', () => {
    const expr = ce.box(['Power', ['Multiply', 'Y', 'Z', ['Add', 'n', 1]], 2]);
    expect(expand(expr).isSame(expr)).toBe(true);
  });

  test('the power of the product of a matrix and a vector keeps its value', () => {
    ce.declare('M', 'matrix<2x2>');
    ce.declare('v', 'vector<2>');
    const values = {
      M: ce.box(['List', ['List', 1, 2], ['List', 3, 4]]),
      v: ce.box(['List', 2, 3]),
      n: ce.number(1),
    };
    for (const [factors, value] of [
      [['M', 'v'], '[64,324]'],
      [['M', 'v', ['Add', 'n', 1]], '[256,1296]'],
      [['v', ['Add', 'n', 1]], '[16,36]'],
    ] as const) {
      const expr = ce.box(['Power', ['Multiply', ...factors], 2]);
      expect(expand(expr).subs(values).evaluate().toString()).toBe(value);
    }
  });

  test('the power of a quotient by a matrix is not expanded', () => {
    for (const base of [
      ['Divide', 'x', 'Z'],
      ['Multiply', 'x', ['Divide', 'Y', 'Z']],
    ]) {
      const expr = ce.box(['Power', base, 2] as any);
      expect(expand(expr).isSame(expr)).toBe(true);
    }
  });

  test('a factor that draws is not copied', () => {
    const expr = ce.box([
      'Power',
      ['Multiply', ['Add', ['draw', 'n'], 1], ['Add', 'n', 1]],
      2,
    ]);
    expect(expand(expr).toString()).toBe('(n^2 + 2n + 1) * (draw(n) + 1)^2');
  });

  test('a power of a product with an ellipsis is not expanded', () => {
    const expr = ce.parse('(2 \\cdot 4 \\cdots 2n)^2');
    expect(expand(expr).isSame(expr)).toBe(true);
  });

  test('simplify() distributes the power of a product, and does not expand a large one', () => {
    expect(ce.parse('(x(x+y))^2').simplify().toString()).toBe(
      'x^2 * (x + y)^2'
    );
    for (const s of [
      '(\\frac{x+y+z+w+1}{m})^{12}',
      '(\\frac{(a+b+c+d)(p+q+r+s)}{m})^6',
    ]) {
      const expr = ce.parse(s);
      expect(expr.simplify().isSame(expr)).toBe(true);
    }
  });
});

describe('EXPAND PRODUCT', () => {
  test(`Expand 4x(x+2)`, () =>
    expect(checkExpand(`4x(x+2)`)).toMatchInlineSnapshot(`
      box       = ["Expand", ["Multiply", 4, "x", ["Add", "x", 2]]]
      eval-auto = 4x^2 + 8x
    `));

  test(`Expand 4x(3x+2)-5(5x-4)`, () =>
    expect(checkExpand(`4x(3x+2)-5(5x-4)`)).toMatchInlineSnapshot(`
      box       = [
        "Expand",
        [
          "Add",
          ["Multiply", 4, "x", ["Add", ["Multiply", 3, "x"], 2]],
          ["Multiply", -5, ["Subtract", ["Multiply", 5, "x"], 4]]
        ]
      ]
      eval-auto = 12x^2 - 17x + 20
    `));
});

// The expression transformers (`Expand`, `ExpandAll`, `Factor`, `Together`,
// `Distribute`, `Simplify`) are `lazy` and used to take only `.canonical` of
// their held operand. A `ReplaceAll` operand therefore reached `expand()` as
// an unevaluated function call with no polynomial structure, and was silently
// returned unchanged — `Expand(ReplaceAll(x^2 + x, x -> a + 1))` gave back the
// `ReplaceAll` instead of `a^2 + 3a + 2`.
describe('transformers reduce a producer head in their operand', () => {
  const ce2 = new ComputeEngine();
  const inner = '\\mathrm{ReplaceAll}(x^2 + x, x \\to a + 1)';

  test.each([
    ['Expand', 'a^2 + 3a + 2'],
    ['Simplify', 'a^2 + 3a + 2'],
  ])('%s(ReplaceAll(..))', (head, expected) => {
    const r = ce2.parse(`\\mathrm{${head}}(${inner})`).evaluate();
    expect(r.toString()).toBe(expected);
  });

  test('Factor(ReplaceAll(..))', () => {
    const r = ce2.parse(`\\mathrm{Factor}(${inner})`).evaluate();
    expect(r.toString()).toBe('(a + 1) * (a + 2)');
  });

  // A producer head is just as likely to appear *inside* the operand as at
  // its root, so the reduction is recursive.
  test('nested: Expand(ReplaceAll(..) - ReplaceAll(..))', () => {
    const f = '(1 + x y)^3 z';
    const a = `\\mathrm{ReplaceAll}(${f}, x \\to 0, y \\to y, z \\to 1)`;
    const b = `\\mathrm{ReplaceAll}(${f}, x \\to 0, y \\to y, z \\to 2)`;
    const r = ce2.parse(`\\mathrm{Expand}(${a} - ${b})`).evaluate().simplify();
    expect(r.isSame(-1)).toBe(true);
  });

  // A transformer resolves symbols bound to a value in its operand — an
  // operator normally evaluates its arguments, and these are `lazy` only to
  // keep the operand's *structure* from being rewritten early.
  test('resolves an assigned value in the operand', () => {
    const ce3 = new ComputeEngine();
    ce3.assign('b', 5);
    const r = ce3.parse('\\mathrm{Expand}((b + 1)^2)').evaluate();
    expect(r.toString()).toBe('36');
  });
});

describe('a derivative written in the operand of a transformer (CE-4072)', () => {
  const run = (source: string) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value.toString();
  };

  test('it is read as a derivative that a variable holds', () => {
    expect(
      run(`let r = D((x^2 - 1)^2, x, x) / 8
[expand(D((x^2 - 1)^2, x, x) / 8), expand(r), factor(D(x^2 - 1, x) * x), polynomialDegree(D(x^3, x) * x, x)]`)
    ).toBe('[3/2 * x^2 - 1/2,3/2 * x^2 - 1/2,2x^2,3]');
  });

  test.each([
    ['expand(D((x^2 - 1)^2, x))', '4x^3 - 4x'],
    ['expand(D(D((x^2 - 1)^2, x), x))', '12x^2 - 4'],
    ['expandAll(sin(D((x + 1)^2, x)))', 'sin(2x + 2)'],
    ['polynomialGCD(D(x^3, x), x^2 + x, x)', 'x'],
    ['polynomialDegree(D(x^2 * y^3, x), y)', '3'],
    ['cancel(D(x^2, x) / x, x)', '2'],
    ['trigReduce(D(sin(x)^2, x))', 'sin(2x)'],
    ['let k = 3\nexpand(D((x + k)^2, x))', '2x + 6'],
    ['f(p) = expand(D(p^2, x))\nf(x + 1)', '2x + 2'],
    ['let D = (u, v) => u + v\nexpand(D((x + 1)^2, x))', 'x^2 + 3x + 1'],
  ])('%s is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('the variable of the operator keeps no value, and another one does', () => {
    expect(
      run(`let x = 5
[polynomialDegree(D(x^3, x), x), polynomialDegree(D(x^3, x)), factor(D(x^3 - 3x, x), x)]`)
    ).toBe('[2,2,3(x - 1) * (x + 1)]');
    // As `expand(x * p)` with `let p = D(x^3, x)`
    expect(run('let x = 5\n[expand(D(x^3, x)), expand(x * D(x^3, x))]')).toBe(
      '[75,375]'
    );
  });

  // The variable does not occur in the written formula `p`, and it has a value.
  test('a variable that is a parameter is the variable of the formula', () => {
    const written = 'function f(p, x) { expand(D(p, x)) }';
    const named = 'function f(p, x) { let q = D(p, x); expand(q) }';
    for (const f of [written, named])
      expect(
        run(`${f}\n[f(x^3 - x, 2), f(x^3 - x, a), f(t^2, t), f(x^2, t)]`)
      ).toBe('[11,3a^2 - 1,0,2t]');
    expect(
      run(
        'function f(p, v) { factor(D(p, v)) }\n[f(t^2 - 2t, t), f(v^2 - 2v, t)]'
      )
    ).toBe('[0,2(t - 1)]');
    expect(
      run('function f(p, x) { expand(D(p, [x, 2])) }\nf(x^3 - x, 2)')
    ).toBe('12');
    expect(run('hold f(p) = expand(D(p, x))\nlet x = 5\nf(x^3)')).toBe('75');
  });

  test('a quoted call stays as written', () => {
    expect(run('expand(Hold(D(x^2, x)))')).toBe('Hold(D(x^2, x))');
    expect(run('expand(Hold(expand((x + 1)^2)))')).toBe(
      'Hold(Expand((x + 1)^2))'
    );
  });

  test('a derivative under a binder of its variable has the same value', () => {
    const sum = 'sum(x * D(x^2, x), x in 1..3)';
    expect(run(sum)).toBe('28');
    const expanded = executeEpsil(new ComputeEngine(), `expand(${sum})`).value;
    expect(expanded.evaluate().toString()).toBe('28');
    expect(run('[expand(D(k * x^2, x)) for k in 1..3]')).toBe('[2x,4x,6x]');
    expect(run('[expand(D(x^2, x)) for x in 1..3]')).toBe('[2,4,6]');
  });

  test('a derivative in the name of a constant is taken at its value', () => {
    // `3i^2` is `-3`.
    expect(run('expand(D(i^3, i) + x)')).toBe('x - 3');
  });

  test('a derivative that has no value stays as it is', () => {
    expect(run('polynomialDegree(D(f(x), x) * x, x)')).toBe(
      'PolynomialDegree(D(f(x), x) * x, x)'
    );
  });
});

describe("an integral, a limit or h'(x) written in the operand of a transformer (CE-4307)", () => {
  const run = (source: string) => {
    const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
    expect(diagnostics).toEqual([]);
    return value.toString();
  };

  test.each([
    [
      `let p = integrate(2x, x)
[polynomialGCD(integrate(2x, x), x^2 + x, x), polynomialGCD(p, x^2 + x, x)]`,
      '[x,x]',
    ],
    [
      `h(x) = (x^2 - 1)^2
let q = Apply(Derivative(h), x)
[expand(Apply(Derivative(h), x)), expand(q)]`,
      '[4x^3 - 4x,4x^3 - 4x]',
    ],
    [
      `let r = limit((x + k)^2, k, 1)
[expand(limit((x + k)^2, k, 1)), expand(r)]`,
      '[x^2 + 2x + 1,x^2 + 2x + 1]',
    ],
  ])('%s: it is read as one that a variable holds', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('LaTeX', () => {
    const ce = new ComputeEngine();
    ce.assign('h', ce.parse('x\\mapsto (x^2-1)^2'));
    const value = (latex: string) => ce.parse(latex).evaluate().toString();
    expect(value("\\mathrm{Expand}(h'(x))")).toBe('4x^3 - 4x');
    expect(value('\\mathrm{Expand}(\\int 2x(x+1)\\,dx)')).toBe(
      '2/3 * x^3 + x^2'
    );
    expect(value('\\mathrm{Expand}(\\lim_{k\\to 1}(x+k)^2)')).toBe(
      'x^2 + 2x + 1'
    );
  });

  test.each([
    ['factor(integrate(2x + 2, x))', 'x * (x + 2)'],
    ['coefficientList(integrate(2x + 1, x), x)', '[1,1,0]'],
    ['cancel(integrate(2x, x) / x, x)', 'x'],
    ['expand(integrate((x + a)^2, (x, 0, 1)))', 'a^2 + a + 1/3'],
    ['polynomialGCD(limit((x + k)^2 - k^2, k, 0), x^2 + x, x)', 'x'],
    [
      'h(x, y) = (x^2 - y)^2\nexpand(Apply(Derivative(h, 0, 1), x, y))',
      '-2x^2 + 2y',
    ],
    ['let a = 3\nexpand(integrate(a * x, x))', '3/2 * x^2'],
    // The exponent has its value: `x^(n + 1) / (n + 1)` has none at -1.
    ['let n = -1\nexpand(integrate(x^n, x))', 'ln(|x|)'],
    [
      'let integrate = (u, v) => u + v\nexpand(integrate((x + 1)^2, x))',
      'x^2 + 3x + 1',
    ],
    ['expand(Hold(integrate(2x, x)))', 'Hold(int(2x))'],
  ])('%s is %s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('the variable of the operator keeps no value, and another one does', () => {
    expect(
      run(`h(x) = (x^2 - 1)^2
let x = 5
[polynomialGCD(integrate(2x, x), x^2 + x, x), polynomialDegree(Apply(Derivative(h), x), x), expand(integrate(2x, x)), expand(Apply(Derivative(h), x))]`)
    ).toBe('[x,3,25,480]');
    // The bound and the point read `x`, the formula does not.
    expect(
      run(`let x = 5
[expand(integrate(t^2, (t, 0, x))), expand(limit((t + x)^2, t, x))]`)
    ).toBe('[125/3,100]');
  });

  // The variable does not occur in the written formula `p`, and it has a value.
  test('a variable that is a parameter is the variable of the formula', () => {
    const calls = '[f(t^2, t), f(x^2, x), f(x^2, t), f(t^2, 2)]';
    expect(run(`f(p, x) = expand(integrate(p, x))\n${calls}`)).toBe(
      '[t^3,1/3 * x^3,1/3 * t^3,2t^2]'
    );
    expect(run(`f(p, x) = expand(integrate(p, (x, 0, 1)))\n${calls}`)).toBe(
      '[t^2,1/3,1/3,t^2]'
    );
    expect(run(`f(p, x) = expand(limit(p, x, 1))\n${calls}`)).toBe(
      '[t^2,1,1,t^2]'
    );
  });

  test('a limit of a stored formula', () => {
    const ce = new ComputeEngine();
    ce.assign('p', ce.parse('(x+k)^2'));
    ce.assign('k', 3);
    ce.assign('x', 5);
    const limit = (...ops: any[]) =>
      ce.expr(['Expand', ['Limit', 'p', ...ops]] as any).evaluate();
    expect(limit('x', 1).re).toBe(16);
    expect(limit('k', 1).re).toBe(36);
    // No variable is named, and a formula is not a function.
    expect(limit(1).isValid).toBe(false);
  });

  test('a call under a binder of a variable that it reads has the same value', () => {
    const ce = new ComputeEngine();
    const sum =
      'sum(k * integrate(2t, (t, 0, k)) + limit(sin(k * t) / t, t, 0), k in 1..3)';
    const source = `let k = 7\nexpand(${sum})`;
    expect(executeEpsil(ce, source).value.evaluate().re).toBe(42);
    expect(run('[expand(integrate(k * x, x)) for k in 1..3]')).toBe(
      '[1/2 * x^2,x^2,3/2 * x^2]'
    );
  });

  test('a call that has no closed form stays as it is', () => {
    expect(run('expand(limit(1 / x, x, 0))')).toBe('lim_(x -> 0) {1 / x}');
    // A divisor of an unknown function of the variable is not known.
    for (const call of [
      'integrate(f(x), x)',
      'x * integrate(f(t), (t, 0, x))',
      'D(f(x), x)',
      'Apply(Derivative(f), x)',
    ])
      expect(run(`polynomialGCD(${call}, x^2 + x, x)`)).toMatch(
        /^PolynomialGCD\(/
      );
    expect(run('polynomialGCD(y * integrate(f(x), x), y^2 + y, y)')).toBe('y');
  });

  test('the derivative of a function that calls another function', () => {
    expect(
      run(
        'h(x) = w(x)\nexpand(Apply(Derivative(h), y) - Apply(Derivative(w), y))'
      )
    ).toBe('0');
    expect(run('h(x) = w(x) + x\nexpand(Apply(Derivative(h), y))')).toBe(
      'Apply(Derivative(w, 1), y) + 1'
    );
    // `w` is not declared: its call has no effect to run.
    expect(run('h(x) = x^2\nexpand(Apply(Derivative(h), w(y)) - 2w(y))')).toBe(
      '0'
    );
    expect(run('expand(integrate(2t, (t, 0, w(y))))')).toBe('w(y)^2');
  });

  test('a call with an effect is evaluated once for each term of a sum', () => {
    const ce = new ComputeEngine();
    let count = 0;
    ce.declare('Tick', {
      pure: false,
      signature: '() -> integer',
      evaluate: () => ce.number(++count),
    });
    const expanded = ce
      .expr([
        'Expand',
        [
          'Sum',
          ['Multiply', 'k', ['Limit', 't', 't', ['Tick']]],
          ['Limits', 'k', 1, 3],
        ],
      ])
      .evaluate();
    expect(count).toBe(0);
    expect(expanded.evaluate().re).toBe(14);
    expect(count).toBe(3);
  });
});

// `distribute()` recombined the branches of a distributed sum with `f`
// (`Multiply`) instead of `g` (`Add`), so `(a + b)·c` became `(a·c)·(b·c)`.
// Every input it acted on came back with a different value. The operator had
// no test coverage, so the whole suite stayed green.
describe('Distribute is value-preserving', () => {
  const ce4 = new ComputeEngine();

  test.each([
    ['(a + b) c', 'a * c + b * c'],
    ['(a + b)(c + d)', 'a * c + b * c + a * d + b * d'],
    ['2(a + b)', '2a + 2b'],
    ['(a + b) c d', 'a * c * d + b * c * d'],
    ['(a - b) c', 'a * c - b * c'],
    ['(a + b + c) d', 'a * d + b * d + c * d'],
  ])('Distribute(%s) = %s', (src, expected) => {
    expect(
      ce4
        .function('Distribute', [ce4.parse(src)])
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  test('numeric oracle: distributing does not change the value', () => {
    const vals = { a: 2, b: 3, c: 5, d: 7, x: 2, y: 3, z: 5 };
    const at = (e: any) =>
      e
        .subs(
          Object.fromEntries(
            Object.entries(vals).map(([k, v]) => [k, ce4.box(v)])
          )
        )
        .N().re;
    for (const src of [
      '(a + b) c',
      '(a + b)(c + d)',
      '(a + b + c) d',
      '(\\frac{1}{x} + y) z',
      '(-\\frac{3y}{x} + \\frac{2}{x^2})(1+xy)^3',
    ]) {
      const e = ce4.parse(src);
      const d = ce4.function('Distribute', [e]).evaluate();
      expect(at(d)).toBeCloseTo(at(e), 9);
    }
  });

  test('a product with no sum operand is unchanged', () => {
    const e = ce4.parse('a b c');
    expect(ce4.function('Distribute', [e]).evaluate().isSame(e)).toBe(true);
  });
});

// Same root cause as the `ReplaceAll` case above, for user-defined functions:
// a lazy transformer took only `.canonical` of its held operand, so a call to
// a user function stayed opaque and the transformer returned it unchanged.
describe('transformers inline user-defined functions', () => {
  const ce5 = new ComputeEngine();
  ce5.assign('g', ce5.parse('t \\mapsto t^2 - 4'));

  test.each([
    ['Simplify', 'a^2 - 4'],
    ['Expand', 'a^2 - 4'],
    ['Together', 'a^2 - 4'],
    ['Distribute', 'a^2 - 4'],
  ])('%s(g(a)) = %s', (head, expected) => {
    expect(
      ce5
        .box([head, ['g', 'a']])
        .evaluate()
        .toString()
    ).toBe(expected);
  });

  test('Factor(g(a)) factors the inlined body', () => {
    expect(
      ce5
        .box(['Factor', ['g', 'a']])
        .evaluate()
        .toString()
    ).toBe('(a - 2) * (a + 2)');
  });

  // A transformer resolves symbols bound to a value in its operand: an
  // operator normally evaluates its arguments, and these are `lazy` only to
  // protect the operand's structure from premature rewriting.
  test('resolves assigned symbol values in the operand', () => {
    const ce6 = new ComputeEngine();
    ce6.assign('g', ce6.parse('t \\mapsto t^2'));
    ce6.assign('b', 5);
    expect(
      ce6
        .box(['Expand', ['g', ['Add', 'b', 1]]])
        .evaluate()
        .toString()
    ).toBe('36');
  });

  // …but `.simplify()` on an expression stays value-blind. Only the operand
  // handed to the operator is resolved.
  test('simplify() itself does not substitute values', () => {
    const ce7 = new ComputeEngine();
    ce7.assign('a', 5);
    expect(ce7.parse('a + 2').simplify().toString()).toBe('a + 2');
    expect(ce7.parse('a + 2').evaluate().toString()).toBe('7');
  });

  test('Simplify(v) simplifies the bound value', () => {
    const ce8 = new ComputeEngine();
    ce8.assign('v', ce8.parse('\\frac{x^2-1}{x-1}'));
    expect(ce8.box(['Simplify', 'v']).evaluate().toString()).toBe('x + 1');
  });
});

/**
 * The multinomial expansion of a power of a sum leaves a power with more
 * than 8192 terms, or more than 4096^2 terms times the exponent, as it is
 * (`MAX_MULTINOMIAL_EXPANSION_TERMS` and `MAX_MULTINOMIAL_EXPANSION_WORK` in
 * `boxed-expression/expand.ts`). `(x^65536 + 1)^65536` has 65537 terms with
 * coefficients of about 20,000 digits: its expansion did not return, from
 * `Expand`, from `simplify()`, or from the antiderivative search (CE-1307).
 */

const ce = new ComputeEngine();

describe('CE-1307: the expansion of a power of a sum has a bound on its terms', () => {
  test('the integral of a polynomial of degree 2^32 times e^x stays unevaluated', () => {
    const result = ce
      .parse('\\int (x^{65536}+1)^{65536} e^{x}\\,dx')
      .evaluate();
    expect(result.operator).toBe('Integrate');
  });

  test('the integral of a polynomial of low degree times e^x still has a closed form', () => {
    const result = ce.parse('\\int (x^{2}+1)^{3} e^{x}\\,dx').evaluate();
    expect(result.has('Integrate')).toBe(false);
    // d/dx of the result is the integrand
    const check = ce
      .expr(['Subtract', ['D', result, 'x'], ce.parse('(x^2+1)^3 e^x')])
      .evaluate()
      .simplify();
    expect(check.isSame(0)).toBe(true);
  });

  test('simplify() returns a product with a power of 65537 terms', () => {
    const expr = ce.parse('x(x^{65536}+1)^{65536}');
    expect(expr.simplify().isSame(expr)).toBe(true);
  });

  test('Expand leaves a power above the bounds as it is', () => {
    // (x + 1)^4096: 4097 terms times 4096 is more than 4096^2.
    // (x + y + z + w)^35 has C(38, 3) = 8436 terms.
    for (const latex of ['(x+1)^{4096}', '(x+y+z+w)^{35}']) {
      const expr = ce.parse(latex);
      expect(ce.expr(['Expand', expr]).evaluate().isSame(expr)).toBe(true);
    }
  });

  test('Expand still expands a power below the bound', () => {
    // (x + y + 1)^10 has C(12, 2) = 66 terms
    const result = ce.expr(['Expand', ce.parse('(x+y+1)^{10}')]).evaluate();
    expect(isFunction(result, 'Add') && result.ops.length).toBe(66);
  });

  test('Expand expands (x + y + z + w)^32', () => {
    // C(35, 3) = 6545 terms, whose coefficients sum to 4^32
    const result = ce.expr(['Expand', ce.parse('(x+y+z+w)^{32}')]).evaluate();
    expect(isFunction(result, 'Add') && result.ops.length).toBe(6545);
    const at1 = result.subs({ x: 1, y: 1, z: 1, w: 1 }).evaluate();
    expect(at1.isSame(ce.number(4n ** 32n))).toBe(true);
  });
});

describe('CE-2378: the expansion of a product of sums has a bound on its terms', () => {
  // A sum of 200 distinct terms in `v`
  const sum = (v: string) => [
    'Add',
    ...Array.from({ length: 200 }, (_, i) => ['Power', v, i]),
  ];

  test('Expand leaves a product of more than 16384 term products as it is', () => {
    // 200 * 200 = 40000 products of terms
    const result = ce
      .expr(['Expand', ['Multiply', sum('x'), sum('y')]])
      .evaluate();
    expect(result.operator).toBe('Multiply');
    expect(result.nops).toBe(2);
  });

  test('Expand still distributes a product below the bound', () => {
    // 128 * 128 = 16384 products of distinct terms
    const s128 = (v: string) => [
      'Add',
      ...Array.from({ length: 128 }, (_, i) => ['Power', v, i]),
    ];
    const result = ce
      .expr(['Expand', ['Multiply', s128('x'), s128('y')]])
      .evaluate();
    expect(isFunction(result, 'Add') && result.ops.length).toBe(16384);
  });

  test('the bound is per step: the like terms are combined after each sum', () => {
    // (x + 1)(x + 2)…(x + 18): 2^18 products of one term of each sum, but
    // at most 19 terms after each step
    const sums = Array.from({ length: 18 }, (_, i) => ['Add', 'x', i + 1]);
    const result = ce.expr(['Expand', ['Multiply', ...sums]]).evaluate();
    expect(isFunction(result, 'Add') && result.ops.length).toBe(19);
  });
});

describe('CE-4569: a product of 0 and a constant that is infinite', () => {
  const c = new ComputeEngine();
  const pole = ['Sec', ['Divide', 'Pi', 2]];
  const zero = ['Multiply', 0, pole];

  test.each<[string, any]>([
    ['0·2·sec(π/2)', ['Multiply', 0, 2, pole]],
    ['0·sec(π/2)', zero],
  ])('%s evaluates to NaN', (_, product) => {
    expect(c.box(product).evaluate().isNaN).toBe(true);
  });

  test('0·x·sec(π/2) is NaN, also after a substitution of x', () => {
    const product = c.box(['Multiply', 0, 'x', pole] as any);
    expect(product.evaluate().isNaN).toBe(true);
    expect(product.subs({ x: 2 }).evaluate().isNaN).toBe(true);
  });

  test.each<[string, any]>([
    ['0·sec(π/2)', zero],
    ['0·ln(0)', ['Multiply', 0, ['Ln', 0]]],
    ['0·(x + 1)·sec(π/2)', ['Multiply', 0, ['Add', 'x', 1], pole]],
    ['0·a/sin(0)', ['Multiply', 0, ['Divide', 'a', ['Sin', 0]]]],
    ['−(0·sec(π/2))', ['Negate', zero]],
    ['x + 0·sec(π/2)', ['Add', 'x', zero]],
    ['0·sec(π/2) + 0·sec(π/2)', ['Add', zero, zero]],
    [
      '(x + 0·sec(π/2))(y + 1)',
      ['Multiply', ['Add', 'x', zero], ['Add', 'y', 1]],
    ],
    ['(x + 0·sec(π/2))^2', ['Power', ['Add', 'x', zero], 2]],
    ['(x + 0·sec(π/2))/y', ['Divide', ['Add', 'x', zero], 'y']],
  ])('Expand and ExpandAll do not fold %s to a finite value', (_, x) => {
    for (const name of ['Expand', 'ExpandAll']) {
      const result = c.box([name, x] as any).evaluate();
      expect(result.isSame(c.box(x))).toBe(true);
      expect(result.evaluate().isNaN).toBe(true);
    }
  });

  test('the other terms of the sum are expanded', () => {
    const x = ['Add', ['Power', ['Add', 'x', 1], 2], zero];
    expect(
      c
        .box(['Expand', x] as any)
        .evaluate()
        .toString()
    ).toMatchInlineSnapshot(`x^2 + 2x + 1 + 0sec(1/2 * pi)`);
  });

  test('a finite constant and a function of a variable fold to 0', () => {
    for (const factor of ['x', 'Pi', ['Ln', 3], ['Sec', 'x']])
      expect(
        c.box(['Expand', ['Multiply', 0, factor]] as any).evaluate().json
      ).toBe(0);
  });

  // The type does not tell that these constants are finite
  test.each<[string, any]>([
    ['tan(1)', ['Tan', 1]],
    ['Γ(1/3)', ['Gamma', ['Rational', 1, 3]]],
    ['f(2), with f not declared', ['f', 2]],
    [
      '(tan(1) if y > 0 else 2)',
      ['Which', ['Greater', 'y', 0], ['Tan', 1], 'True', 2],
    ],
  ])('0·%s folds to 0 and does not stop an expansion', (_, factor) => {
    const term = ['Multiply', 0, factor];
    const value = (x: any) => c.box(x).evaluate().toString();
    expect(value(['Expand', term])).toBe('0');
    const product = ['Multiply', ['Add', 'x', 1], ['Add', 'x', term]];
    expect(value(['Expand', product])).toBe('x^2 + x');
    expect(value(['CoefficientList', product, 'x'])).toBe('[1,1,0]');
    expect(value(['Integrate', product, 'x'])).toBe('1/3 * x^3 + 1/2 * x^2');
    const square = ['Power', ['Add', 'x', term], 2];
    expect(value(['PolynomialQuotient', square, 'x', 'x'])).toBe('x');
  });

  test('a term with no value counts in the degree of a polynomial', () => {
    const x = ['Add', ['Multiply', zero, ['Power', 'x', 2]], 'x'];
    expect(c.box(['PolynomialDegree', x, 'x'] as any).evaluate().json).toBe(2);
  });
});
