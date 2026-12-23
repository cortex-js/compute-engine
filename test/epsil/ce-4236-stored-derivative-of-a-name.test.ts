import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

function printed(source: string): string[] {
  const ce = new ComputeEngine();
  const lines: string[] = [];
  ce.effects = {
    console: { log: (line) => void lines.push(line), readLine: () => '' },
  } as typeof ce.effects;
  expect(executeEpsil(ce, source).diagnostics).toEqual([]);
  return lines;
}

/** `element` of the endless list of `body`, stored before `t = 9`. */
function stored(body: string, argument: string, element = 'L[1]'): string[] {
  return printed(
    `function g(c) { let t = c; let L = map(j => ${body}, 1..oo); t = 9; ${element} }
print(g(${argument}))`
  );
}

describe('CE-4236: a stored endless list of derivatives at a symbol with the name of the variable', () => {
  test('the witness', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => D(t^2, t), 1..oo); t = 9; L[1] }
print(g(t))
print(g(t + 1))`)
    ).toEqual(['2t', '2(t + 1)']);
  });

  test('the witness with an integral, and with no calculus operator', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => integrate(t, t), 1..oo); t = 9; L[1] }
print(g(t))
print(g(t + 1))
function h(c) { let t = c; let L = map(j => 3*t, 1..oo); t = 9; L[1] }
print(h(t))`)
    ).toEqual(['1/2 * t^2', '1/2 * (t + 1)^2', '3t']);
  });

  test.each([
    ['D(D(t^3, t), t)', 't', '6t'],
    ['D(t^2*u, t, u)', 't', '2t'],
    ['series(t^2, t)', 't', 't^2'],
    ['[D(t^2, t) for k in 1..2]', 't', '[2t,2t]'],
    ['sum(D(k*t^2, t), (k, 1, 2))', 't', '6t'],
    ['sum(D(t^3, t)*s, (s, 1, 3))', 't', '18t^2'],
    ['D(j*t^2, t) + t', 't', '3t'],
    ['map(k => D(k*t^2, t), 1..oo)[2]', 't', '4t'],
    ['do { let u = 3*j; D(u*t^2, t) }', 't', '6t'],
    ['(z => D(z*t^2, t))(t)', 't', '3t^2'],
    ['D(t^2, t)', '5', '10'],
    ['D(t^2, t)', 's', '2s'],
  ])('%s with t = %s', (body, argument, expected) => {
    expect(stored(body, argument)).toEqual([expected]);
  });

  test('the list outlives the call, and a second assignment', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => D(j*t^2, t), 1..oo); t = 9; L }
print(take(g(t), 2))`)
    ).toEqual(['[2t,4t]']);
    expect(stored('D(j*t^2, t)', 't', 'take(L, 2)')).toEqual(['[2t,4t]']);
    expect(
      stored('D(t^2, t)', 't', 'let M = map(w => w + t, L); t = 4; M[1]')
    ).toEqual(['2t + 9']);
  });

  // The variable of the operator is the `t` of the formula that the parameter
  // receives, with a later assignment or without one.
  test.each(['', 't = 9;'])(
    'a formula that a parameter receives; %s',
    (later) => {
      const at = (body: string) =>
        printed(`function g(c) { let t = c; ${body} }\nprint(g(t))`);
      expect(
        at(`let L = iterate(x => D(x, t), t^5); ${later} take(L, 4)`)
      ).toEqual(['[5t^4,20t^3,60t^2,120t]']);
      expect(
        at(`let L = iterate(x => integrate(x, t), t); ${later} take(L, 2)`)
      ).toEqual(['[1/2 * t^2,1/6 * t^3]']);
      expect(
        at(`let L = map(x => D(x, t), map(k => k*t^2, 1..oo)); ${later} L[2]`)
      ).toEqual(['4t']);
      expect(
        at(`let L = scan(1..oo, (a, b) => D(a*t, t), t^3); ${later} L[2]`)
      ).toEqual(['16t^3']);
      expect(
        at(
          `let f = z => D(z, t); let L = map(j => f(t^j), 1..oo); ${later} L[3]`
        )
      ).toEqual(['3t^2']);
    }
  );

  test.each([
    ['let M = L; M[2]', '4t'],
    ['let M = map(y => y + 1, L); M[2]', '4t + 1'],
    ['take(L, 2)', '[2t,4t]'],
  ])(
    'a formula, when the list is used again after t = 9: %s',
    (rest, expected) => {
      const list = 'let L = map(x => D(x, t), map(k => k*t^2, 1..oo)); t = 9;';
      expect(
        printed(`function g(c) { let t = c; ${list} ${rest} }
print(g(t))
function h(t) { ${list} ${rest} }
print(h(t))`)
      ).toEqual([expected, expected]);
    }
  );

  test('a formula, when the call returns the list', () => {
    expect(
      printed(`function g(t) { let L = iterate(x => D(x, t), t^5); t = 9; L }
print(g(t)[2])`)
    ).toEqual(['20t^3']);
  });

  test('an integral with no closed form is the integral that the program writes', () => {
    expect(
      printed(`function g(c) { let t = c; let L = map(j => integrate(q(t), t), 1..oo); t = 9; L[1] }
print(g(t) - integrate(q(t), t))
print(g(t) == integrate(q(t), t))
let r = g(t)
print(D(r, t))`)
    ).toEqual(['0', 'true', 'q(t)']);
  });

  test('a branch that is decided later', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      `function g(c) { let t = c; let L = map(j => if q > 0 { D(t^2, t) } else { 0 }, 1..oo); t = 9; L[1] }
g(t)`
    );
    ce.assign('q', 1);
    expect(value!.evaluate().toString()).toBe('2t');
  });

  test.each(['1..oo', '1..3'])(
    'the variable that the assignment initializes, over %s',
    (range) => {
      expect(
        printed(`let t = map(j => D(t^2, t), ${range})\nprint(t[1])`)
      ).toEqual(['2t']);
    }
  );

  test('a filter, a scan and a parameter', () => {
    expect(
      printed(`function f(c) { let t = c; let L = filter(1..oo, j => D(t^2, t) == 2*t); t = 9; L[1] }
print(f(t))
function s(c) { let t = c; let L = scan(1..oo, (a, b) => a + D(t^2, t), 0); t = 9; L[2] }
print(s(t))
function p(t) { let L = map(j => D(t^2, t), 1..oo); t = 9; L[1] }
print(p(t))`)
    ).toEqual(['1', '4t', '2t']);
  });
});
