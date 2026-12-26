import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

/** The lines that the program prints. */
function printed(source: string): string[] {
  const ce = new ComputeEngine();
  const lines: string[] = [];
  ce.effects = {
    console: { log: (line) => void lines.push(line), readLine: () => '' },
  } as typeof ce.effects;
  const { diagnostics } = executeEpsil(ce, source);
  expect(diagnostics).toEqual([]);
  return lines;
}

/** The elements of the list that `source` gives, as machine numbers. */
function numbers(source: string): number[] {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return [...value!.each()].map((x) => x.N().re);
}

const GLOBAL = 'let w = 7\n';
const MADE = 'function mk() { let w = 5; [1, 2] |> map(x => x*w) }\n';

describe('CE-4741: a numerical operator reads a collection in the call that made it', () => {
  test('the witness', () => {
    const lines = printed(`let w = 7
function mk() { let w = 5; [1, 2] |> map(x => x*w) }
function g(p) { [nIntegrate(u => sum(p), 0, 1) for k in 1..1] }
print(g(mk()))
function h(p) { [sum(p) for k in 1..1] }
print(h(mk()))`);
    expect(lines).toHaveLength(2);
    // The quadrature of the constant 15 is 14.999999999999998.
    expect(JSON.parse(lines[0])[0]).toBeCloseTo(15, 10);
    expect(lines[1]).toBe('[15]');
  });

  test.each([
    ['nIntegrate(u => sum(p), 0, 1)', 15],
    ['nIntegrate(w => sum(p), 0, 1)', 15],
    ['nIntegrate(w => w*sum(p), 0, 1)', 7.5],
    ['nIntegrate(u => u*w*sum(p), 0, 1)', 52.5],
    ['nIntegrate(u => u*p[1], 0, 1)', 2.5],
    ['nIntegrate(u*sum(p), 0, 1)', 7.5],
    ['nIntegrate(u => nIntegrate(v => u*sum(p), 0, 1), 0, 1)', 7.5],
    ['nLimit(u => u*sum(p), 2)', 30],
    ['nd(u => u*sum(p), 0)', 15],
  ])('%s', (body, expected) => {
    for (const global of [GLOBAL, body.includes('w*sum') ? GLOBAL : '']) {
      for (const g of [
        `function g(p) { [${body} for k in 1..1] }`,
        `function g(p) { map(k => ${body}, [1]) }`,
        `function g(p) { [${body}] }`,
      ]) {
        const [x] = numbers(`${global}${MADE}${g}\ng(mk())`);
        expect(x).toBeCloseTo(expected, 7);
      }
    }
  });

  test.each([
    ['a parameter', 'function mk(w) { [1, 2] |> map(x => x*w) }', 'mk(5)', 15],
    [
      'a comprehension',
      'function mk() { let w = 5; [i*w for i in 1..2] }',
      'mk()',
      15,
    ],
    [
      'a filter of a map',
      'function mk() { let w = 5; [1, 2, 3] |> map(x => x*w) |> filter(y => y > w) }',
      'mk()',
      25,
    ],
    [
      'collections made in two calls',
      `${MADE}function wrap(xs, s) { xs |> map(y => y*s) }\nlet s = 100`,
      'wrap(mk(), 2)',
      30,
    ],
  ])('%s', (_, definition, argument, expected) => {
    const [x] = numbers(
      `${GLOBAL}${definition}\nfunction g(p) { [nIntegrate(u => sum(p), 0, 1) for k in 1..1] }\ng(${argument})`
    );
    expect(x).toBeCloseTo(expected, 7);
  });

  test('a function in a list', () => {
    const [x] = numbers(
      `${GLOBAL}function mk() { let w = 5; [x => x*w] }\nfunction g(p) { [nIntegrate(u => p[1](3), 0, 1) for k in 1..1] }\ng(mk())`
    );
    expect(x).toBeCloseTo(15, 7);
  });

  test('the check for a pole reads the local variable', () => {
    const g =
      'function g(p) { [nIntegrate(u => 1/(u - sum(p)), 0, 1) for k in 1..1] }';
    // The sum is 15, not 1/2.
    const [regular] = numbers(`let w = 1/6\n${MADE}${g}\ng(mk())`);
    expect(regular).toBeCloseTo(Math.log(14 / 15), 7);
    // The sum is 1/2, not 15.
    const [pole] = numbers(
      `let w = 5\nfunction mk() { let w = 1/6; [1, 2] |> map(x => x*w) }\n${g}\ng(mk())`
    );
    expect(pole).toBeNaN();
  });

  test.each([
    [
      'a collection of another call in a collection',
      1 / 18,
      'function mk() { let w = 5; [1, 2] |> map(x => x*w) }\nfunction wrap(xs) { [1, 2] |> map(y => y*sum(xs)) }',
      Math.log(44 / 45),
    ],
    [
      'a function of another call in a collection',
      1 / 6,
      'function mk() { let w = 5; y => y*w }\nfunction wrap(h) { [1, 2] |> map(y => h(y)) }',
      Math.log(14 / 15),
    ],
  ])('the check for a pole: %s', (_, w, definitions, expected) => {
    const [x] = numbers(
      `let w = ${w}\n${definitions}\nfunction g(p) { [nIntegrate(u => 1/(u - sum(p)), 0, 1) for k in 1..1] }\ng(wrap(mk()))`
    );
    expect(x).toBeCloseTo(expected, 7);
  });

  test('a recursive function that a call gives', () => {
    const [x] = numbers(
      'function mk() { let c = 1; let f = n => if n < 1 { c } else { n*f(n-1) }; f }\nfunction g(p) { [nIntegrate(u => p(5), 0, 1) for k in 1..1] }\ng(mk())'
    );
    expect(x).toBeCloseTo(120, 7);
  });

  test('a global variable is read when the integral is computed', () => {
    const program = (last: string) => `let c = 2
function mk() { let w = 5; [1, 2] |> map(x => x*w*c) }
function g(p) { [nIntegrate(u => sum(p), 0, 1) for k in 1..1] }
let a = g(mk())
c = 10
let b = g(mk())
${last}`;
    expect(numbers(GLOBAL + program('a'))[0]).toBeCloseTo(30, 7);
    expect(numbers(GLOBAL + program('b'))[0]).toBeCloseTo(150, 7);
  });

  test('a name with no value in the caller is still the variable', () => {
    const [x] = numbers(
      'function mk() { let w = 5; [1, 2] |> map(x => x*w*t) }\nfunction g(p) { [nIntegrate(t => sum(p), 0, 1) for k in 1..1] }\ng(mk())'
    );
    expect(x).toBeCloseTo(7.5, 7);
  });

  // The collection reads the `w` of the outer call of the same function.
  test.each([
    ['nIntegrate(u => sum(p), 0, 1)', '[1, 2] |> map(x => x*w)'],
    ['nLimit(u => sum(p), 0)', '[1, 2] |> map(x => x*w)'],
    ['nIntegrate(u => p(3), 0, 1)', 'x => x*w'],
  ])('%s of %s in a function that calls itself', (body, argument) => {
    const [x] = numbers(
      `function g(n, w, p) { if n == 0 { ${body} } else { g(n-1, 7, ${argument}) } }\n[g(1, 5, 0)]`
    );
    expect(x).toBeCloseTo(15, 7);
  });

  // The collection calls the `f` of the outer call of the same function.
  test.each([
    ['nIntegrate(u => sum(p), 0, 1)', '[1, 2] |> map(x => f(x))'],
    ['nIntegrate(u => p(3), 0, 1)', 'x => f(x)'],
  ])('%s of %s, a function parameter', (body, argument) => {
    const [x] = numbers(
      `function g(n, f, p) { if n == 0 { ${body} } else { g(n-1, x => 100*x, ${argument}) } }\n[g(1, x => x, 0)]`
    );
    expect(x).toBeCloseTo(3, 7);
  });
});
