import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil';

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

/** The body of the inner list, and the lists for `w` = 1, 2 and 3. */
const bodies: [body: string, expected: string][] = [
  ['D(w^2, w)', '[[2,2],[4,4],[6,6]]'],
  ['k*D(w^2, w)', '[[2,4],[4,8],[6,12]]'],
  ['D(D(w^3, w), w)', '[[6,6],[12,12],[18,18]]'],
  ['series(w^2, w)', '[[1,1],[4,4],[9,9]]'],
  ['integrate(w, w)', '[[1/2,1/2],[2,2],[9/2,9/2]]'],
  ['D(w^2, w) + w', '[[3,3],[6,6],[9,9]]'],
  ['D(m*w^2, w)', '[[2m,2m],[4m,4m],[6m,6m]]'],
];

describe('CE-4215: a derivative by the index of an outer list', () => {
  test.each(bodies)('%s', (body, expected) => {
    expect(run(`[[${body} for k in 1..2] for w in 1..3]`)).toBe(expected);
    expect(run(`[map(k => ${body}, 1..2) for w in 1..3]`)).toBe(expected);
    expect(run(`map(w => [${body} for k in 1..2], 1..3)`)).toBe(expected);
  });

  test('a list that is stored and read by position', () => {
    expect(
      run('let L = [[D(w^2, w) for k in 1..2] for w in 1..3]\n(L[2], L[3][1])')
    ).toBe('([4,4], 6)');
  });

  test('an endless inner list', () => {
    expect(
      run('take([[k*D(w^2, w) for k in 1..oo] for w in 1..3][2], 3)')
    ).toBe('[4,8,12]');
  });

  test('an outer list that is built by a loop', () => {
    expect(
      run(
        'function g(x) { let out = []; for w in 1..2 { out = [...out, [D(w^2, w) for k in 1..2]] }; out }\ng(1)'
      )
    ).toBe('[[2,2],[4,4]]');
  });

  test('the asynchronous route', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      '[map(k => k*D(w^2, w), 1..2) for w in 1..3]'
    );
    expect(value!.toString()).toBe('[[2,4],[4,8],[6,12]]');
  });
});

describe('CE-4220: a derivative by a local variable in a returned list', () => {
  test.each([
    ['[D(t^3, t) for j in 1..2]', '[12,12]'],
    ['map(j => D(t^3, t), 1..2)', '[12,12]'],
    ['map(j => j*D(t^3, t), 1..2)', '[12,24]'],
    ['[integrate(t^2, t) for j in 1..2]', '[8/3,8/3]'],
    ['[series(t^2, t) for j in 1..2]', '[4,4]'],
    ['let L = [D(t^3, t) for j in 1..2]; L', '[12,12]'],
    ['j => D(t^3, t)', '12'],
  ])('%s', (body, expected) => {
    const call = body.startsWith('j =>') ? 'g(3)(1)' : 'g(3)';
    expect(run(`function g(x) { let t = 2; ${body} }\n${call}`)).toBe(expected);
  });

  test('an element has the value of the local after the call', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(
      ce,
      'function g(x) { let t = 2; map(j => j*D(t^3, t), 1..2) }\ng(3)'
    );
    expect([...value!.each()].map((x) => x.toString())).toEqual(['12', '24']);
    expect(value!.at(2)!.toString()).toBe('24');
  });
});

describe('CE-4215: a list that is stored before its variable is assigned', () => {
  test.each([
    ['map(j => j*D(t^3, t), 1..oo)', '24'],
    ['map(j => D(D(t^3, t), t), 1..oo)', '12'],
    ['map(j => integrate(t^2, t), 1..oo)', '8/3'],
    ['[series(t^2, t) for j in 1..oo]', '4'],
  ])('%s keeps the value at the assignment', (list, expected) => {
    expect(
      run(`function g(x) { let t = 2; let L = ${list}; t = 3; L[2] }\ng(1)`)
    ).toBe(expected);
  });

  test('at top level', () => {
    expect(
      run('let t = 2\nlet L = map(j => j*D(t^3, t), 1..oo)\nt = 3\nL[2]')
    ).toBe('24');
  });

  test('each turn of a loop stores its own value', () => {
    expect(
      run(
        'function g(x) { let w = 1; let A = 0..0; let B = 0..0; while w < 3 { if w == 1 { A = map(k => D(w^2, w), 1..oo) } else { B = map(k => D(w^2, w), 1..oo) }; w = w + 1 }; (A[1], B[1]) }\ng(1)'
      )
    ).toBe('(2, 4)');
  });
});

describe('CE-4215: a callback with only an asynchronous handler', () => {
  test.each([
    ['g(3)[2]', '24'],
    ['sort(g(3))', '[12,24,36]'],
    ['let s = 0; for v in g(3) { s = 100*s + v }; s', '122436'],
  ])('%s', async (read, expected) => {
    const ce = new ComputeEngine();
    ce.declare('later', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => x,
    });
    const { value } = await executeEpsilAsync(
      ce,
      `function g(x) { let t = 2; map(j => later(j)*D(t^3, t), 1..3) }\n${read}`
    );
    expect(value!.toString()).toBe(expected);
  });
});
