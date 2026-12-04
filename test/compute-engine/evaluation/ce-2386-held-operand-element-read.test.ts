import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// CE-2386. An operator that holds its operand (`PolynomialGCD`, `Expand`,
// `D`, `Integrate`, `Solve`) reads the element that a read selects, not the
// read itself: `d.value`, `d["value"]`, `First(l)`, `Last(l)` and an index of
// a tuple are projected as `l[1]` is (`reduceStructuralIndex()`). Before the
// fix, `PolynomialGCD(d.value, q, x)` read the `Field` node as a constant and
// gave `1`, and the other operators stayed unevaluated.
//

const PRELUDE = 'let d = {"value" -> 3*(x-1)*(x-2)*x}\nlet a = d.value\n';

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
      (p: string) => `D(${p}, x)`,
      (p: string) => `integrate(${p}, x)`,
      (p: string) => `solve(${p}, x)`,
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
    expect(run('let n = {"p" -> {"q" -> x^4}}\npolynomialDegree(n.p.q, x)')).toBe(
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
      .box([
        'PolynomialDegree',
        ['First', ['List', ['Power', 'x', 3], 1]],
        'x',
      ])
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

  test('D reads an entry under another function; an absent entry stays', () => {
    expect(run('let e = {"k" -> x^2, "m" -> Missing}\nD(sin(e.k), x)')).toEqual(
      run('D(sin(x^2), x)')
    );
    expect(run('let e = {"k" -> x^2, "m" -> Missing}\nD(e.m, x)')).toEqual([
      'D',
      ['Field', 'e', "'m'"],
      'x',
    ]);
    expect(run('let e = {"k" -> x^2, "m" -> NaN}\nD(e.m, x)')).not.toBe(0);
  });

  test('an element is not moved under a binder that captures its symbols', () => {
    // The `n` of the value of `a` is not the index `n` of the sum: the read
    // stays, as the name `b` stays (`resolveBoundSymbols()`).
    const ce = new ComputeEngine();
    ce.assign('a', ce.box(['List', ['Add', 'n', 1]]));
    const sum = (term: unknown) =>
      ce
        .box(['Expand', ['Sum', ['Multiply', 'n', term], ['Limits', 'n', 1, 3]]] as any)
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
      ce.box(['Dictionary', entry('k', ['Add', 'n', 1]), entry('p', inner)] as any)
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
