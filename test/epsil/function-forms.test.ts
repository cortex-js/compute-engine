import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

/**
 * The function forms of the calculus operators and the solvers: the operator
 * receives a function alone, `D(f)`, `integrate(f, a, b)`, `limit(f, a)`,
 * `solve(f)`. The function is an ordinary argument, so its parameter is an
 * ordinary local (`docs/SCOPING-MODEL.md`, "The function forms").
 */
function run(source: string): string {
  const { value } = executeEpsil(new ComputeEngine(), source, {
    mode: 'interpret',
  });
  return value?.toString() ?? 'none';
}

async function runAsync(source: string): Promise<string> {
  const ce = new ComputeEngine();
  const lines = source.split('\n');
  const last = lines.pop()!;
  if (lines.length > 0)
    executeEpsil(ce, lines.join('\n'), { mode: 'interpret' });
  const { value } = executeEpsil(ce, `hold(${last})`, { mode: 'interpret' });
  const held = value as any;
  return (await held.op1.evaluateAsync()).toString();
}

const CUBE = [
  ['a literal', 'z => z^3'],
  ['a variable', 'f', 'let f = z => z^3\n'],
  ['a definition', 'f', 'f(z) = z^3\n'],
  ['a function statement', 'f', 'function f(z) { z^3 }\n'],
];

describe('THE THREE WAYS TO GIVE A FUNCTION AGREE', () => {
  test.each(CUBE)('%s', (_, f, before = '') => {
    expect(run(`${before}D(${f})(2)`)).toBe('12');
    expect(run(`${before}integrate(${f}, 0, 2)`)).toBe('4');
    expect(run(`${before}integrate(${f})(2)`)).toBe('4');
    expect(run(`${before}limit(${f}, 2)`)).toBe('8');
  });

  test.each([
    ['D', 'function g(h) { D(h)(2) }', '12'],
    ['integrate', 'function g(h) { integrate(h, 0, 2) }', '4'],
    ['limit', 'function g(h) { limit(h, 2) }', '8'],
  ])('a parameter that holds it: %s', (_, g, expected) => {
    expect(run(`${g}\ng(z => z^3)`)).toBe(expected);
  });

  test('bounds that are parameters', () => {
    const g = 'function g(h, a, b) { integrate(h, a, b) }\n';
    expect(run(`${g}g(z => z^3, 0, 2)`)).toBe('4');
    // Control: a name that holds a formula, then two variables.
    expect(run('let p = x*y\nintegrate(p, x, y)')).toBe(
      run('integrate(x*y, x, y)')
    );
    // A name alone is the name of a function.
    expect(run('let p = x^2\nintegrate(p, 0, 1)')).toMatch(
      /incompatible-type.*function/
    );
  });

  test('a library function', () => {
    expect(run('D(sin)(0)')).toBe('1');
    expect(run('integrate(sin, 0, pi)')).toBe('2');
    expect(run('limit(sin, 0)')).toBe('0');
  });
});

describe('THE RESULT', () => {
  test.each([
    ['D(x => x^3)', '(x) => 3x^2'],
    ['D(x => 7)', '(x) => 0'],
    ['D(D(x => x^4))(2)', '48'],
    ['integrate(x => x^2)', '(x) => 1/3 * x^3'],
    ['integrate(x => 2, 0, 3)', '6'],
    ['integrate(x => 1/x^2, 1, oo)', '1'],
    ['solve(x => x^2 - 4)', '[2,-2]'],
    ['solve(x => x^2 == 4)', '[2,-2]'],
    ['f(z) = z^2 - 4\nsolve(f)', '[2,-2]'],
    ['nSolve(x => x^2 - 4)', '[2,-2]'],
    // Control: a formula with its variable.
    ['D(x^3, x)', '3x^2'],
    ['integrate(x^2, (x, 0, 1))', '1/3'],
    ['f(z) = z^3\nD(f(x), x)', '3x^2'],
  ])('%s', (source, expected) => expect(run(source)).toBe(expected));

  test('the value of a name of the program does not change it', () => {
    for (const before of ['', 'let x = 5\n']) {
      expect(run(`${before}D(x => x^3)(2)`)).toBe('12');
      expect(run(`${before}integrate(x => x^2, 0, 1)`)).toBe('1/3');
      expect(run(`${before}solve(x => x^2 - 4)`)).toBe('[2,-2]');
    }
  });

  test('a coefficient has its value', () => {
    expect(run('let a = 3\nintegrate(x => a*x^2, 0, 1)')).toBe('1');
    expect(run('function g(n) { integrate(x => x^n, 0, 1) }\ng(2)')).toBe(
      '1/3'
    );
    expect(run('[integrate(x => k*x, 0, 2) for k in 1..3]')).toBe('[2,4,6]');
  });
});

// `x => p*x` is an ordinary function, so the `x` of the caller's formula is not
// its parameter. A function that returns the call in a list, or after a
// condition is known, gives the same value.
describe('THE PARAMETER IS AN ORDINARY LOCAL', () => {
  test.each([
    ['integrate(x => p*x, 0, 2)', '2x'],
    ['D(x => p*x)(5)', 'x'],
    ['solve(x => x - p)', '[x]'],
  ])('%s', (body, expected) => {
    expect(run(`function g(p) { ${body} }\ng(x)`)).toBe(expected);
    expect(run(`function g(p) { [${body} for k in 1..1] }\ng(x)[1]`)).toBe(
      expected
    );
    const ce = new ComputeEngine();
    ce.declare('u', 'number');
    const later = executeEpsil(
      ce,
      `function g(p) { if u > 0 { ${body} } else { 0 } }\ng(x)`,
      { mode: 'interpret' }
    ).value!;
    ce.assign('u', 1);
    expect(later.evaluate().toString()).toBe(expected);
  });

  test('the name of the parameter does not change the value', () => {
    for (const v of ['x', 't', 'p', 'w'])
      expect(
        run(`function g(q) { integrate(${v} => q*${v}, 0, 2) }\ng(x*t*p)`)
      ).toBe(run(`2*x*t*p`));
  });
});

describe('A FUNCTION THAT CALLS evaluate()', () => {
  test.each([
    ['D(x => evaluate(a)*x)(5)', '2'],
    ['D(x => evaluate(x^2))(5)', '10'],
    ['integrate(x => evaluate(a)*x, 0, 1)', '1'],
  ])('%s', (body, expected) =>
    expect(run(`let a = 2\n${body}`)).toBe(expected)
  );

  // A function form in the argument of a hold function is an ordinary call.
  test.each([
    ['D(x => p*x)', '(x) => 2'],
    ['integrate(x => p*x)', '(x) => x^2'],
    ['solve(x => p - x)', '[2]'],
  ])('in a hold function: %s', (body, expected) =>
    expect(run(`hold id(e) = e\nfunction f(p) { id(id(${body})) }\nf(2)`)).toBe(
      expected
    )
  );
});

describe('A NAME THAT IS NOT A FUNCTION, WITH TWO VARIABLES', () => {
  test.each([
    ['integrate(z, x, y)', 'x * y * z'],
    ['let c = 5\nintegrate(c, x, y)', '5x * y'],
    ['g(p) = integrate(p, x, y)\ng(3)', '3x * y'],
    ['g(p) = integrate(p, x, y)\ng(x)', '1/2 * y * x^2'],
  ])('%s', (source, expected) => expect(run(source)).toBe(expected));

  test('the LaTeX of a double integral', () => {
    const e = new ComputeEngine().parse('\\iint z dx dy');
    expect(e.evaluate().toString()).toBe('x * y * z');
    expect(e.latex).toMatch(/^\\iint/);
    expect(e.toString()).toMatch(/^int/);
  });
});

describe('THE RESULT OF A FUNCTION FORM', () => {
  test('a solution has the names of the parameters', () => {
    expect(run('solve((x, y) => [x + y - 2])')).toBe('[(2 - y, y)]');
    expect(run('solve(x => x - y)')).toBe('[y]');
  });

  test('the antiderivative of an integer function has other values', () => {
    expect(run('integrate((x: integer) => x)(1)')).toBe('1/2');
    expect(run('type(integrate((x: integer) => x)(1))')).toBe(
      'TypeFrom("number")'
    );
  });

  test('two names and no variable: an error', () => {
    expect(run('integrate(a*b)')).toContain('callback-arity');
    expect(run('integrate((a, b) => a*b)')).toMatch(
      /integrate\(f\(a, b\), a\)/
    );
  });

  // The operands are evaluated once, also with no closed form.
  test.each([
    'function b() scope { n = n + 1; 2 }\nlet r = integrate(x => sin(sin(x)), 0, b())',
    'function mk() scope { n = n + 1; x => sin(sin(x)) }\nlet r = integrate(mk(), 0, 1)',
  ])('%s', (source) =>
    expect(run(`let n = 0\n${source}\nlet s = r\nN(s)\nn`)).toBe('1')
  );

  test.each([
    'f(t: real) = t*x\nintegrate(f, 0, 1)',
    'f(t: real) = t*x\ng(y: real) = integrate(f, 0, y)\ng(1)',
  ])('compiled, a global with the name of the variable: %s', (source) => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      `let x = 3\n${source}`,
      {
        mode: 'compile-only',
      }
    );
    expect(value?.toString()).toBe('1.5');
  });
});

describe('A SHORTHAND FUNCTION', () => {
  test.each([
    ['nIntegrate(_^2, 0, 3)', '9'],
    ['integrate(_^2)(3)', '9'],
  ])('%s', (body, expected) => expect(run(body)).toBe(expected));
});

describe('THE NUMERIC OPERATORS', () => {
  test.each([
    ['nIntegrate(t => p*t, 0, 1)', '1.5', /^NIntegrate\(/],
    ['nLimit(t => p*t, 2)', '6', /^NLimit\(/],
    ['nIntegrate(t => D(p*x, x), 0, 1)', '3', /^NIntegrate\(/],
  ])('%s', (body, atThree, atT) => {
    const g = `function g(p) { ${body} }\n`;
    expect(run(`${g}g(3)`)).toBe(atThree);
    // The `t` of the caller has no value: it is not the parameter.
    expect(run(`${g}g(t)`)).toMatch(atT);
    expect(run(`function g(p) { [${body} for k in 1..1] }\ng(t)[1]`)).toMatch(
      atT
    );
    // With a value, it is read before the call.
    expect(run(`let t = 3\n${g}g(t)`)).toBe(atThree);
  });

  test('control: a formula needs the name of its variable', () => {
    const g = (body: string) => run(`function g(p) { ${body} }\ng(t)`);
    expect(g('nIntegrate(p, (t, 0, 1))')).toBe('0.5');
    // `t` alone is the name of a function that has no value.
    expect(g('nIntegrate(p, 0, 1)')).toBe(run('nIntegrate(t, 0, 1)'));
  });
});

describe('A PIPE INTO A FUNCTION FORM', () => {
  test.each([
    ['3 |> D(j => a*j^2)', '6a'],
    ['3 |> integrate(j => 2*j)', '9'],
    ['f(j) = 2*j^2\n3 |> D(f)', '12'],
    ['3 |> derivative(j => a*j)', 'a'],
    ['[1, 2] |> D(j => j^2)', '[2,4]'],
  ])('%s', (source, expected) => expect(run(source)).toBe(expected));
});

describe('A NUMERIC OPERATOR SAMPLES A FUNCTION BY CALLING IT', () => {
  // The same value as with `let f = t => …`, for a formula with a `t`.
  test.each([
    ['D(p, t) + p', 't^2', NaN],
    ['D(D(p, u), t)', 'u*t^3', 1],
    ['{ let k = p; D(k, t) }', 't^2', 1],
    ['{ let k = [p, 3]; k[2]*t }', 't', 1.5],
    ['({a: p}).a*t', 't', NaN],
    ['nIntegrate(u => p*u, 0, 1)', 't', NaN],
  ])('t => %s with %s', (body, argument, expected) => {
    const literal = `function g(p) { nIntegrate(t => ${body}, 0, 1) }`;
    const named = `function g(p) { let f = t => ${body}; nIntegrate(f, 0, 1) }`;
    for (const definition of [literal, named]) {
      const { value } = executeEpsil(
        new ComputeEngine(),
        `${definition}\ng(${argument})`
      );
      if (Number.isNaN(expected)) expect(value?.re).toBeNaN();
      else expect(value?.re).toBeCloseTo(expected, 8);
    }
  });

  test('an integral from a point to itself is 0', () => {
    expect(
      run(
        'function g(p) { nIntegrate(t => solve(x^2 == t, x)[1]/t, 0, p) }\ng(0)'
      )
    ).toBe('0');
  });
});

describe('A FUNCTION OF TWO PARAMETERS', () => {
  test.each(['D((a, b) => a^2*b)', 'function q(a, b) { a^2*b }\nD(q)'])(
    '%s is an error',
    (source) => expect(run(source)).toMatch(/^Error\(.*variable/)
  );
});

describe('SERIALIZATION', () => {
  const ce = new ComputeEngine();
  test.each([
    ['Integrate', 'q', 0, 1],
    ['Integrate', ['Function', ['Power', 'x', 2], 'x'], 0, 1],
    ['Integrate', ['Function', ['Power', 'x', 2], 'x']],
    ['Integrate', 'Sin', 0, 'Pi'],
    ['D', ['Function', ['Power', 'x', 2], 'x']],
  ])('%j reads back from LaTeX and MathJSON', (...form) => {
    const expr = ce.box(form as any);
    expect(ce.parse(expr.latex).json).toEqual(expr.json);
    expect(ce.box(expr.json).json).toEqual(expr.json);
  });

  test('the bounds are printed', () =>
    expect(ce.box(['Integrate', 'q', 0, 1]).toString()).toBe(
      'Integrate(q, 0, 1)'
    ));
});

describe('ASYNCHRONOUS EVALUATION', () => {
  test.each([
    'D(x => x^3)(2)',
    'integrate(x => x^2, 0, 1)',
    'integrate(x => x^2)',
    'solve(x => x^2 - 4)',
    'f(z) = z^3\nlimit(f, 2)',
  ])('%s', async (source) => expect(await runAsync(source)).toBe(run(source)));
});

describe('COMPILED CODE', () => {
  test.each([
    ['D(x => x^3)(2)', 12],
    ['integrate(x => x^2, 0, 1)', 1 / 3],
    ['f(z) = z^3\nintegrate(f, 0, 2)', 4],
    ['let x = 5\nintegrate(x => x^2, 0, 1)', 1 / 3],
  ])('%s', (source, expected) => {
    const { value } = executeEpsil(new ComputeEngine(), source, {
      mode: 'compile-only',
    });
    expect(value?.re).toBeCloseTo(expected, 10);
  });
});
