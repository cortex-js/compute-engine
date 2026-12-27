import { ComputeEngine } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

// An integral with a list bound is the list of the integrals over its elements:
// the value of an element is the one that it has alone.

const evaluated = (latex: string, set: Record<string, number> = {}): string => {
  const ce = new ComputeEngine();
  for (const [name, value] of Object.entries(set)) ce.assign(name, value);
  return ce.parse(latex).evaluate().toString();
};

describe('CE-4921: an integral with a list bound', () => {
  test.each([
    ['\\ln(2x)', '0', '1', '2'],
    ['\\ln x', '0', '1', '2'],
    ['\\frac{1}{x^2}', '-1', '1', '2'],
    ['\\frac{1}{x}', '-1', '1', '2'],
    ['\\frac{1}{x^2-1}', '0', '2', '3'],
    ['|x-1|', '0', '1', '2'],
    ['\\tan x', '0', '1', '2'],
    ['x^2', '0', '1', '2'],
    ['x^x', '0', '1', '2'],
    ['x', '0', 'b', '\\infty'],
  ])('∫ %s from %s to [%s, %s]', (f, lower, first, second) => {
    const over = (upper: string) =>
      evaluated(`\\int_{${lower}}^{${upper}} ${f}\\,dx`);
    expect(over(`[${first}, ${second}]`)).toBe(
      `[${over(first)},${over(second)}]`
    );
  });

  test('the values with a pole', () => {
    expect(evaluated('\\int_{-1}^{[1,2]} \\frac{1}{x^2}\\,dx')).toBe(
      '[+oo,+oo]'
    );
    expect(evaluated('\\int_{[-1,1]}^{2} \\frac{1}{x}\\,dx')).toBe(
      '[NaN,ln(2)]'
    );
    expect(evaluated('\\int_0^{[1,2]} \\ln x\\,dx')).toBe('[-1,-2 + 2ln(2)]');
  });

  test('the elements of an integral with no closed form have the values of the bounds', () => {
    expect(evaluated('\\int_0^{[1,a]} x^x\\,dx', { a: 3 })).toBe(
      '[int_(0)^(1)(x^x dx),int_(0)^(3)(x^x dx)]'
    );
  });

  test('the condition of an element is decided with the values of its symbols', () => {
    const f = '\\int_{-\\infty}^{[0,1]} e^{-x^2/s^2}\\,dx';
    expect(evaluated(f)).toContain('If(');
    expect(evaluated(f, { s: 2 })).not.toContain('If(');
  });
});

test.each([
  ['1/(t + q)', '[ln(2),ln(2)]'],
  ['ln(q*t)', '[-1,-2 + 4ln(2)]'],
  ['q*t', '[1/2,4]'],
])(
  'a parameter and a local that hold a list are paired with the bound: %s',
  (body, expected) => {
    for (const source of [
      `f(z, q) = integrate(${body}, (t, 0, z))\nf([1, 2], [1, 2])`,
      `function g(x) { let q = [1, 2]; z => integrate(${body}, (t, 0, z)) }\ng(1)([1, 2])`,
    ]) {
      const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
      expect(diagnostics).toEqual([]);
      expect(value!.toString()).toBe(expected);
    }
  }
);

const run = (source: string): string => {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
};

// The value of the integral is read again by the variable `r`.
test.each([
  ['q*t', '[1, 2]', '[1/2,4]'],
  ['t^q', '[1, 2]', '[1/2,8/3]'],
  ['q*c*t', '[1, 2]', '[7/2,36]'],
  ['sum(q)*t', '[1, 2]', '[3/2,6]'],
  ['1/(t - q)^2', '[3/2, 1]', '[+oo,1/2]'],
  ['q*t', '[[1, 2], [3, 4]]', '[[1/2,2],[9,16]]'],
])(
  'a variable of the program that holds a list is paired with the bound: %s up to %s',
  (body, bound, expected) => {
    expect(
      run(
        `let q = [1, 2]\nconst c = [7, 9]\nlet r = integrate(${body}, (t, 0, ${bound}))\nr`
      )
    ).toBe(expected);
  }
);

test('a variable that holds a list of another length than the bound is an error', () => {
  const { value } = executeEpsil(
    new ComputeEngine(),
    'let q = [1, 2]\nintegrate(q*t, (t, 0, [1, 2, 3]))'
  );
  expect(value!.toString()).toBe('Error("incompatible-dimensions", "2 vs 3")');
});

test('a list parameter with a matrix bound: element i goes with row i', () => {
  const at = (body: string) =>
    run(`f(z, q) = integrate(${body}, (t, 1, z))\nf([[2, 3], [4, 5]], [1, 2])`);
  expect(at('1/t^q')).toBe('[[ln(2),ln(3)],[3/4,4/5]]');
});

test('list bounds of different lengths with a list parameter are an error', () => {
  for (const [lower, upper] of [
    ['[0, 0]', '[1, 2, 3]'],
    ['[0, 0, 0]', '[1, 2]'],
    ['0', '[[0, 0], [0, 0], [0, 0]]'],
  ])
    expect(
      run(`f(q) = integrate(q*t, (t, ${lower}, ${upper}))\nf([10, 100])`)
    ).toContain('incompatible-dimensions');
});

test('an inner integral that gives a list is the integrand of the outer one', () => {
  expect(
    run(
      'function g(x) { let q = [1, 2]; z => integrate(q*t*u, (t, 0, z), (u, 0, 1)) }\ng(1)(4)'
    )
  ).toBe('[4,8]');
});

test('an element whose condition is false for the current values is not NaN', () => {
  // The closed form is for `n ≠ −1`. The integral up to 2 is `ln 2`.
  const value = run('let n = -1\nintegrate(x^n, (x, 1, [2, 3]))');
  expect(value).toContain('If(');
  expect(value).not.toContain('NaN');
});

test('a matrix parameter is paired with a matrix bound entry by entry', () => {
  const f = 'f(p, z) = integrate(p*t, (t, 0, z))\n';
  expect(run(`${f}f([[1, 2], [3, 4]], [[1, 2], [3, 4]])`)).toBe(
    '[[1/2,4],[27/2,32]]'
  );
});
