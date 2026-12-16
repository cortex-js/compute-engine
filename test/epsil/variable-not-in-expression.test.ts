import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { checkSource } from '../../src/cli/check';

//
// The `variable-not-in-expression` warning (`variableOperandDiagnostics()` in
// `src/epsil/static-diagnostics.ts`): `D`, `integrate`, `limit`, `series` and
// the polynomial operators take their variable as a name and do not read its
// value, so a parameter or a loop variable that holds a symbol gives the
// result for a constant. The warning is given when the expression cannot
// hold the name.
//

const CODE = 'variable-not-in-expression';

function run(source: string) {
  const ce = new ComputeEngine();
  // A `print(...)` of a case writes to a sink, not to the test output.
  ce.effects = {
    console: { log: () => undefined, readLine: () => undefined },
  };
  const result = executeEpsil(ce, source);
  return {
    value: result.value?.json,
    diagnostics: result.diagnostics.filter(
      (d) => Array.isArray(d.message) && d.message[0] === CODE
    ),
  };
}

/** The messages of this warning, which `epsil check` and a run both give. */
function warnings(source: string): unknown[] {
  const check = checkSource(source)
    .diagnostics.filter(
      (d) => Array.isArray(d.message) && d.message[0] === CODE
    )
    .map((d) => d.message);
  const ran = run(source).diagnostics.map((d) => d.message);
  expect(check).toEqual(ran);
  return ran;
}

describe('a variable operand that holds a value', () => {
  test('the loop variable of the witness gets one warning, and the value does not change', () => {
    const source = '[polynomialDegree(x^3 * y, v) for v in [x, y]]';
    expect(warnings(source)).toEqual([[CODE, 'v', 'polynomialDegree']]);
    expect(run(source).value).toEqual(['List', 0, 0]);
  });

  test('a parameter of the same function as the expression', () => {
    const source = 'function g(f, v) { D(f, v) }\ng(x^3, x)';
    expect(warnings(source)).toEqual([[CODE, 'v', 'D']]);
    expect(run(source).value).toEqual(0);
  });

  test('the range is the variable operand, and it is a warning', () => {
    const source = 'function g(f, v) { D(f, v) }\ng(x^3, x)';
    const [diagnostic] = run(source).diagnostics;
    expect(diagnostic.severity).toBe('warning');
    expect(diagnostic.range.slice(0, 2)).toEqual([24, 25]);
  });

  test('each operator of the list is reported, as the program spells it', () => {
    expect(
      warnings(
        'function g(f, v) { [integrate(f, v), limit(f, v, 0), series(f, v, 0, 3), coefficientList(f, v), polynomialQuotient(f, f, v), Integrate(f, v)] }\ng(x^2, x)'
      )
    ).toEqual([
      [CODE, 'v', 'integrate'],
      [CODE, 'v', 'limit'],
      [CODE, 'v', 'series'],
      [CODE, 'v', 'coefficientList'],
      [CODE, 'v', 'polynomialQuotient'],
      [CODE, 'v', 'Integrate'],
    ]);
  });

  test('a variable with a value, a pattern variable, a loop of statements', () => {
    expect(warnings('let a = 2\nD(x^3, a)')).toEqual([[CODE, 'a', 'D']]);
    expect(warnings('match k { v => D(x^2, v) }')).toEqual([[CODE, 'v', 'D']]);
    expect(warnings('for v in [x, y] { print(D(x^2 * y, v)) }')).toEqual([
      [CODE, 'v', 'D'],
    ]);
  });

  test('a repeated variable is reported once', () => {
    expect(warnings('function g(f, v) { D(f, v, v) }\ng(x^3, x)')).toEqual([
      [CODE, 'v', 'D'],
    ]);
  });

  test('a variable read from a declaration whose value does not hold the name', () => {
    expect(
      warnings('let p = x^3 * y\n[polynomialDegree(p, v) for v in [x, y]]')
    ).toEqual([[CODE, 'v', 'polynomialDegree']]);
    expect(
      warnings('function g(f) { [D(f, v) for v in [x, y]] }\ng(x^2 * y)')
    ).toEqual([[CODE, 'v', 'D']]);
  });
});

describe('no warning when the expression can be a function', () => {
  // With a function, the second operand of `D` and of `limit` is a point,
  // and its value is read.
  test('a function of the program, a library function, a function literal', () => {
    const source =
      'function f(t) { t^2 }\nfunction g(a) { [D(f, a), D(sin, a), limit(f, a, 2)] }\ng(3)';
    expect(warnings(source)).toEqual([]);
    // `a` is read: the derivatives are at 3, and the limit is at 3.
    expect(run(source).value).toEqual([
      'List',
      6,
      ['Cos', 3],
      ['Limit', 'f', 3, 2],
    ]);
    expect(warnings('function g(a) { D(t => t^3, a) }\ng(2)')).toEqual([]);
  });

  test('a parameter that a call gives a function, or that no call shows', () => {
    const source = 'function deriv(h, a) { D(h, a) }\n[deriv(t => t^3, 2)]';
    expect(warnings(source)).toEqual([]);
    expect(run(source).value).toEqual(['List', 12]);
    expect(warnings('function deriv(h, a) { D(h, a) }')).toEqual([]);
    expect(
      warnings('function g(f, v) { D(f, v) }\ng(x^3, x)\ng(sin, 2)')
    ).toEqual([]);
  });

  test('a spread call, a call through another name, a recursive call', () => {
    const spread =
      'function f(t) { t^2 }\nfunction deriv(h, a) { D(h, a) }\nlet args = [f, 3]\nderiv(x^2, 1)\nderiv(...args)';
    expect(warnings(spread)).toEqual([]);
    expect(run(spread).value).toEqual(6);
    const alias =
      'function f(t) { t^2 }\nfunction deriv(h, a) { D(h, a) }\nderiv(x^2, 1)\nlet d = deriv\nd(f, 3)';
    expect(warnings(alias)).toEqual([]);
    expect(run(alias).value).toEqual(6);
    expect(
      warnings(
        'function deriv(h, a) { if a > 0 { deriv(h, a - 1) } else { D(h, a) } }'
      )
    ).toEqual([]);
  });
});

describe('the arguments of the calls', () => {
  test('a named argument, a library call that gives a function', () => {
    expect(warnings('function g(f, v) { D(f, v) }\ng(f: sin, v: 2)')).toEqual(
      []
    );
    expect(
      warnings('function g(a) { limit(inverseFunction(sin), a, 1) }\ng(0)')
    ).toEqual([]);
  });

  test('two calls that pass the same variable, and a constant in the expression', () => {
    expect(
      warnings(
        'let p = x^3 * y\nfunction g(f, v) { D(f, v) }\ng(p, x)\ng(p, y)'
      )
    ).toEqual([[CODE, 'v', 'D']]);
    expect(warnings('[D(x^2 + pi + exp(x), v) for v in [x, y]]')).toEqual([
      [CODE, 'v', 'D'],
    ]);
  });
});

describe('a variable in an order or in bounds', () => {
  test('the first element of the operand is the variable', () => {
    expect(warnings('[integrate(x^2, (v, 0, 1)) for v in [x, y]]')).toEqual([
      [CODE, 'v', 'integrate'],
    ]);
    expect(warnings('[D(x^3, [v, 2]) for v in [x, y]]')).toEqual([
      [CODE, 'v', 'D'],
    ]);
    expect(warnings('integrate(x^2, (x, 0, 1))')).toEqual([]);
  });
});

describe('no warning', () => {
  test('the expression contains the name', () => {
    const source = 'function g(v) { D(v^2, v) }\ng(x)';
    expect(warnings(source)).toEqual([]);
    expect(warnings('let a = 2\nD(a^3 + a, a)')).toEqual([]);
  });

  test('a free name, and a declaration with no value', () => {
    expect(warnings('D(x^3, x)')).toEqual([]);
    // The outer call binds `x`; that binding has no value.
    expect(
      warnings('function g(f) { D(integrate(f, x), x) }\ng(x * exp(x))')
    ).toEqual([]);
    expect(warnings('let u: real\nD(x^2, u)')).toEqual([]);
  });

  test('a call of `parse`', () => {
    const source = 'let y = 5\nD(parse("y^2"), y)';
    expect(warnings(source)).toEqual([]);
    expect(warnings('let y = 5\nlet e = parse("y^2")\nD(e, y)')).toEqual([]);
  });

  test('a variable whose value can hold the name', () => {
    // The initializer holds the name.
    expect(
      warnings('let p = v^3 * y\n[polynomialDegree(p, v) for v in [x, y]]')
    ).toEqual([]);
    expect(warnings('function g(v) { let h = v^2\nD(h, v) }')).toEqual([]);
    // A binding inside the scope of the variable, a function of the program,
    // an assigned variable, a parameter of an enclosing function when the
    // variable is not a parameter.
    expect(
      warnings('function g(L) { [D(f, v) for v in [x, y] for f in L] }')
    ).toEqual([]);
    expect(
      warnings('function g(v) { function h() { v^2 }\nD(h(), v) }')
    ).toEqual([]);
    expect(warnings('function g(v) { let h = 1\nh = v^2\nD(h, v) }')).toEqual(
      []
    );
    expect(warnings('let a = 2\nfunction g(f) { D(f, a) }')).toEqual([]);
  });

  test('a function `D` of the program', () => {
    expect(
      warnings('function D(f, v) { 0 }\nfunction g(f, v) { D(f, v) }')
    ).toEqual([]);
  });

  test('an operator that reads the value of its variable', () => {
    expect(warnings('function g(e, v) { solve(e, v) }')).toEqual([]);
  });
});
