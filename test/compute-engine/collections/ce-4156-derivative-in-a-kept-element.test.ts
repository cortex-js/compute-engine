import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../../src/epsil';

function run(source: string): string {
  const { value, diagnostics } = executeEpsil(new ComputeEngine(), source);
  expect(diagnostics).toEqual([]);
  return value!.toString();
}

/** The body of `g(w)`, and the values of `g(3)` and `g(4)`. */
const bodies: [body: string, expected: string][] = [
  ['let dg = map(k => D(w^2, w), 1..2); dg[1]', '(6, 8)'],
  ['let dg = [D(w^2, w) for k in 1..2]; dg[1]', '(6, 8)'],
  ['map(k => D(w^2, w), 1..2)[1]', '(6, 8)'],
  ['map(k => D(w^2, w), 1..2)', '([6,6], [8,8])'],
  ['map(k => D(k*w^2, w), 1..2)[2]', '(12, 16)'],
  ['map(k => D(D(w^3, w), w), 1..2)[1]', '(18, 24)'],
  ['[D(sin(w), w) for k in 1..1][1]', '(cos(3), cos(4))'],
  ['filter(1..9, k => k > D(w^2, w))[1]', '(7, 9)'],
  ['reduce(1..2, (a, k) => a + D(w^2, w), 0)', '(12, 16)'],
  ['let v = w; let dg = [D(v^2, v) for k in 1..2]; dg[1]', '(6, 8)'],
  [
    'let v = w; let dg = [series(v^2, v, 0, 3) for k in 1..2]; dg[1]',
    '(9, 16)',
  ],
  ['map(k => integrate(w, w), 1..2)[1]', '(9/2, 8)'],
];

describe('CE-4156: a kept element with the derivative of a parameter', () => {
  test.each(bodies)('%s', (body, expected) => {
    expect(run(`function g(w) { ${body} }\n(g(3), g(4))`)).toBe(expected);
  });

  test('a formula argument', () => {
    expect(
      run(
        'function h(q) { let dg = [D(sin(q), q) for k in 1..1]; dg[1] }\n(h(a), h(b))'
      )
    ).toBe('(cos(a), cos(b))');
  });

  test('a helper that the callback calls', () => {
    expect(
      run(
        'function s(p) { D(p^2, p) }\nfunction g(w) { map(k => s(w), 1..2)[1] }\n(g(3), g(4), g(3))'
      )
    ).toBe('(6, 8, 6)');
  });

  test('a local that is assigned between two reads', () => {
    expect(
      run(
        'function g(x) { let v = 3; let h = k => D(v^2, v); let a = map(h, 1..2)[1]; v = 4; (a, map(h, 1..2)[1]) }\ng(0)'
      )
    ).toBe('(6, 8)');
  });

  test('a global that is assigned between two calls', () => {
    expect(
      run(
        'let w = 3\nfunction f() { [D(w^2, w) for k in 1..2][1] }\nlet a = f()\nw = 4\nlet b = f()\n(a, b)'
      )
    ).toBe('(6, 8)');
  });

  test('the asynchronous route', async () => {
    const { value } = await executeEpsilAsync(
      new ComputeEngine(),
      'function g(w) { map(k => D(w^2, w), 1..2)[1] }\n(g(3), g(4))'
    );
    expect(value!.toString()).toBe('(6, 8)');
  });

  test('an element that does not change is computed once', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('probe', {
      signature: '(number) -> number',
      pure: true,
      evaluate: ([x]) => {
        calls += 1;
        return x;
      },
    });
    ce.declare('w', 'real');
    ce.assign('w', 3);
    const list = ce.box([
      'Map',
      ['Function', ['Add', ['probe', 'k'], ['D', ['Power', 'w', 2], 'w']], 'k'],
      ['Range', 1, 3],
    ]);
    [...list.each()];
    const first = calls;
    [...list.each()];
    expect(first).toBeGreaterThan(0);
    expect(calls).toBe(first);
  });

  test('a variable that is read directly and by a derivative', async () => {
    const ce = new ComputeEngine();
    ce.declare('w', 'real');
    ce.assign('w', 3);
    ce.declare('other', 'real');
    const draws = () =>
      ce.box([
        'Map',
        [
          'Function',
          ['Add', ['Random'], 'w', ['D', ['Power', 'w', 2], 'w']],
          'k',
        ],
        ['Range', 1, 3],
      ]);
    // The reader writes another variable between two elements: the next read
    // gives the same draws.
    const list = draws();
    let n = 0;
    const first: string[] = [];
    for (const x of list.each()) {
      first.push(x.toString());
      ce.assign('other', ++n);
    }
    expect([...list.each()].map((x) => x.toString())).toEqual(first);

    const other = draws();
    const once = await ce.box(['Sum', other]).evaluateAsync();
    const again = await ce.box(['Sum', other]).evaluateAsync();
    expect(again.toString()).toBe(once.toString());
  });
});
