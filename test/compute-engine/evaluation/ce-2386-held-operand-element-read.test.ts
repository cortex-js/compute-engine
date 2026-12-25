import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// CE-2386. `PolynomialGCD`, `Expand` and `Solve` project `d.value`,
// `d["value"]`, `First(l)`, `Last(l)` and an index of a tuple in the same
// way as `l[1]` (`reduceStructuralIndex()`). Before the
// fix, `PolynomialGCD(d.value, q, x)` read the `Field` node as a constant and
// gave `1`, and the other operators stayed unevaluated. D and Integrate
// quote the formula and require an explicit request to read the entry.
//

const PRELUDE = 'let d = {"value": 3*(x-1)*(x-2)*x}\nlet a = d.value\n';

/** The value of the Epsil program `source`, after the prelude, as MathJSON. */
function run(source: string): unknown {
  return executeEpsil(new ComputeEngine(), PRELUDE + source).value?.json;
}

describe('CE-2386: a held operand that reads an element', () => {
  test('a dictionary field gives the value of a bound name', () => {
    const programs = [
      (p: string) => `polynomialDegree(polynomialGCD(${p}, (x-1)*(x-2), x), x)`,
      (p: string) => `polynomialDegree(${p}, x)`,
      (p: string) => `expand(${p})`,
      (p: string) => `D(evaluate(${p}), x)`,
      (p: string) => `integrate(evaluate(${p}), x)`,
      (p: string) => `solve(evaluate(${p}), x)`,
    ];
    for (const program of programs) {
      const control = run(program('a'));
      expect(run(program('d.value'))).toEqual(control);
      expect(run(program('d["value"]'))).toEqual(control);
    }
    expect(run('polynomialDegree(polynomialGCD(a, (x-1)*(x-2), x), x)')).toBe(
      2
    );
    expect(run('polynomialDegree(d.value, x)')).toBe(3);
  });

  test('a field of a parameter of a user function', () => {
    expect(
      run(
        'let f = q => polynomialDegree(polynomialGCD(q.value, (x-1)*(x-2), x), x)\nf(d)'
      )
    ).toBe(2);
  });

  test('a nested field, First, Last and an index of a tuple', () => {
    expect(run('let n = {"p": {"q": x^4}}\npolynomialDegree(n.p.q, x)')).toBe(
      4
    );
    expect(
      run(
        'let l = [x^2, x^3]\n[polynomialDegree(first(l), x), polynomialDegree(last(l), x)]'
      )
    ).toEqual(['List', 2, 3]);
    expect(run('let t = (x^2, x^3)\npolynomialDegree(t[2], x)')).toBe(3);
  });

  test('the element is not evaluated: the variable keeps no value', () => {
    // With `x := 5`, the polynomial is still a polynomial in `x`.
    const ce = new ComputeEngine();
    ce.assign('x', 5);
    const degree = ce
      .box(['PolynomialDegree', ['First', ['List', ['Power', 'x', 3], 1]], 'x'])
      .evaluate();
    expect(degree.json).toBe(3);
  });

  test('a read with no element is left as it is', () => {
    const ce = new ComputeEngine();
    const outOfRange = ce
      .box(['Expand', ['At', ['List', ['Power', 'x', 2]], 3]])
      .evaluate();
    expect(outOfRange.json).toEqual(['At', ['List', ['Power', 'x', 2]], 3]);
  });

  describe('CE-3362: a collection with no element written out', () => {
    const F = 'f(xs, t) = (t - xs[1]) * (t - xs[2])\n';
    const text = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value?.toString();

    test('expand of a call whose argument is a range', () => {
      expect(text(`${F}(expand(f(1..2, x)), expand(f([1, 2], x)))`)).toBe(
        '(x^2 - 3x + 2, x^2 - 3x + 2)'
      );
    });

    test.each([
      [`${F}let c = 1..2\nexpand(f(c, x))`, 'x^2 - 3x + 2'],
      [`${F}expand(f([k for k in 1..2], x))`, 'x^2 - 3x + 2'],
      [`${F}expand(f(reverse([1, 2]), x))`, 'x^2 - 3x + 2'],
      [`${F}factor(f(1..2, x))`, '(x - 2) * (x - 1)'],
      [`${F}coefficientList(f(1..2, x), x)`, '[1,-3,2]'],
      ['expand((x - first(1..2)) * (x - last(1..2)))', 'x^2 - 3x + 2'],
      ['expand(x * ((1..3)[-1] + 1))', '4x'],
      ['expand(x * ([1..3, 4..6][1, 2] + 1))', '3x'],
      ['expand(x * ([k * pi for k in 1..2][2] + 1))', 'x + 2pi * x'],
    ])('%s', (source, expected) => {
      expect(text(source)).toBe(expected);
    });

    test.each([
      // No element at the index.
      ['expand(x * ((1..2)[7] + 1))', 'x + x * At(1..2, 7)'],
      // The bound has no value.
      ['expand(x * ((1..n)[1] + 1))', 'x * At(1..n, 1) + x'],
      // An evaluation here would draw one value, not one for each use.
      [
        'expand(x * [random() for k in 1..2][2])',
        'x * At(Comprehension(Random(), Element(k, 1..2)), 2)',
      ],
      // A complex index is not a position.
      ['expand(x * ([1, 2, 3][1 + 2i] + 1))', 'x + x * At([1,2,3], (1 + 2i))'],
      // The body of the function draws a random number.
      [
        'function h(k) { let r = random(); r * k }\nexpand(x * [h(k) for k in 1..2][1])',
        'x * At(Comprehension(h(k), Element(k, 1..2)), 1)',
      ],
      // `solve` keeps the name of a variable that has a value.
      ['let c = 1..2\nsolve(c[2] * x == 3, x)', '[3 / At(c, 2)]'],
    ])('stays as it is: %s', (source, expected) => {
      expect(text(source)).toBe(expected);
    });

    test('a read over the iteration limit stays, with no error', () => {
      const ce = new ComputeEngine();
      ce.iterationLimit = 100;
      const read = [
        'At',
        [
          'Comprehension',
          ['Power', 'k', 2],
          ['Element', 'k', ['Range', 1, 1000]],
        ],
        999,
      ];
      expect(
        ce
          .box(read as any)
          .evaluate()
          .toString()
      ).toBe('At(Comprehension(k^2, Element(k, Range(1, 1000))), 999)');
      expect(
        ce
          .box(['Expand', ['Multiply', 'x', read]] as any)
          .evaluate()
          .toString()
      ).toBe('x * At(Comprehension(k^2, Element(k, Range(1, 1000))), 999)');
    });

    test('an element of a list that a host operator gives', () => {
      // With `x := 5`, the value of the read is 25, a constant in `x`. The
      // value of `x` is hidden while the handler runs: the element is `x²`.
      const ce = new ComputeEngine();
      ce.assign('x', 5);
      ce.declare('Out', {
        signature: '(integer) -> list<real>',
        evaluate: () => ce.box(['List', ['Power', 'x', 2]]).evaluate(),
      });
      const read = ['At', ['Out', 2], 1];
      expect(
        ce.box(['PolynomialDegree', read, 'x'] as any).evaluate().json
      ).toEqual(2);
    });

    test('a function that reads the variable is not evaluated', () => {
      // With `x := 5`, the value of `h(1)` would be 5, a constant in `x`.
      expect(
        text(
          'let x = 5\nh(k) = k * x\npolynomialDegree([h(k) for k in 1..2][1], x)'
        )
      ).toBe(
        'PolynomialDegree(At(Comprehension(h(k), Element(k, 1..2)), 1), x)'
      );
    });
  });

  describe('CE-3505: the length, the maximum and the minimum of a collection', () => {
    const text = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value?.toString();

    test('the witness', () => {
      expect(
        text(
          'p(xs, t) = (t - length(xs)) * (t - 1)\n(expand(p([1, 2], x)), coefficientList(p([1, 2], x), x))'
        )
      ).toBe('(x^2 - 3x + 2, [1,-3,2])');
    });

    test.each([
      ['length', '1..2', 'x^2 - 3x + 2'],
      ['max', '[1, 2]', 'x^2 - 3x + 2'],
      ['max', '1..2', 'x^2 - 3x + 2'],
      ['min', '[1, 2]', 'x^2 - 2x + 1'],
    ])('expand with %s(%s)', (f, list, expected) => {
      expect(
        text(`p(xs, t) = (t - ${f}(xs)) * (t - 1)\nexpand(p(${list}, x))`)
      ).toBe(expected);
    });

    test.each([
      ['expand(x * (length("abc") + 1))', '4x'],
      ['expand(x * max(pi, 3))', 'pi * x'],
      ['expand(x * (length([[1, 2], [3, 4]]) + 1))', '3x'],
      ['expand(x * sum([n for n in 1..length([1, 2, 3])]))', '6x'],
      [
        'p(xs, t) = (t - length(xs)) * (t - 1)\nsolve(p([1, 2], x) == 0, x)',
        '[2,1]',
      ],
    ])('%s', (source, expected) => {
      expect(text(source)).toBe(expected);
    });

    test.each([
      // A variable occurs in the call.
      ['expand(x * max(x, 1))', 'x * max(x, 1)'],
      ['expand(x * (length([x, 1]) + 1))', 'x + x * Length([x,1])'],
      ['expand(x * (max(1..n) + 1))', 'x * max(1..n) + x'],
      // An evaluation here would draw one value, not one for each use.
      [
        'expand(x * max([random() for k in 1..2]))',
        'x * max(Comprehension(Random(), Element(k, 1..2)))',
      ],
    ])('stays as it is: %s', (source, expected) => {
      expect(text(source)).toBe(expected);
    });
  });

  test('D reads an entry under another function and preserves absence', () => {
    expect(
      run('let e = {"k": x^2, "m": Missing}\nD(sin(evaluate(e.k)), x)')
    ).toEqual(run('D(sin(x^2), x)'));
    for (const absent of ['Missing', 'NaN']) {
      expect(
        run(`let e = {"k": x^2, "m": ${absent}}\nD(evaluate(e.m), x)`)
      ).toBe(absent);
    }
  });

  test('an element is not moved under a binder that captures its symbols', () => {
    // The `n` of the value of `a` is not the index `n` of the sum: the read
    // stays, as the name `b` stays (`resolveBoundSymbols()`).
    const ce = new ComputeEngine();
    ce.assign('a', ce.box(['List', ['Add', 'n', 1]]));
    const sum = (term: unknown) =>
      ce
        .box([
          'Expand',
          ['Sum', ['Multiply', 'n', term], ['Limits', 'n', 1, 3]],
        ] as any)
        .evaluate().json;
    expect(sum(['At', 'a', 1])).toEqual([
      'Sum',
      ['Multiply', 'n', ['At', 'a', 1]],
      ['Limits', 'n', 1, 3],
    ]);
    expect(sum(['First', 'a'])).toEqual([
      'Sum',
      ['Multiply', 'n', ['First', 'a']],
      ['Limits', 'n', 1, 3],
    ]);
    // The same through a dictionary, also a nested one.
    const entry = (key: string, value: unknown) => [
      'KeyValuePair',
      { str: key },
      value,
    ];
    const inner = ['Dictionary', entry('q', ['Add', 'n', 1])];
    ce.assign(
      'r',
      ce.box([
        'Dictionary',
        entry('k', ['Add', 'n', 1]),
        entry('p', inner),
      ] as any)
    );
    for (const read of [
      ['Field', 'r', { str: 'k' }],
      ['Field', ['Field', 'r', { str: 'p' }], { str: 'q' }],
    ]) {
      const kept = sum(read) as unknown[];
      expect(kept[0]).toBe('Sum');
      expect(JSON.stringify(kept)).toContain('"Field"');
      expect(JSON.stringify(kept)).not.toContain('"Add"');
    }
  });
});
