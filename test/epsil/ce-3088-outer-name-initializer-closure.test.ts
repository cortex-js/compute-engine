import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil';

// The initial value of a `let` whose name has an outer binding (`i`, the
// imaginary unit, or a local of an enclosing block) is boxed in a frame of
// the outer names. A function literal of that initial value that a callee
// calls reads the locals of the block it is written in.

const PROGRAMS: [name: string, source: string, value: unknown][] = [
  [
    'a tuple pattern on a call with a function argument',
    `function argMinPair(n: integer, score) -> tuple<integer, integer> {
  let best = (1, 2)
  for i in 1..n {
    for j in (i + 1)..n {
      if score(i, j) < score(best[1], best[2]) { best = (i, j) }
    }
  }
  best
}
function f(D: list<list<number>>) {
  let E = D
  let (i, j) = argMinPair(3, (a, b) => E[a][b])
  (i, j)
}
f([[0, 2, 6], [2, 0, 1], [6, 1, 0]])`,
    ['Tuple', 2, 3],
  ],
  [
    'a name with a library binding',
    'function g(h) { h(1) }\nfunction f(k) {\n  let E = k\n  let i = g(x => x + E)\n  i\n}\nf(10)',
    11,
  ],
  [
    'a name that a local of an enclosing block binds',
    'function g(h) { h(1) }\nfunction f(k) {\n  let t = 100\n  let E = k\n  do { let t = g(x => x + E + t)\n  t }\n}\nf(10)',
    111,
  ],
  [
    'a function literal in the body of the literal',
    'function g(h) { h(1) }\nfunction f(k) {\n  let E = k\n  let i = g(x => g(y => x + y + E))\n  i\n}\nf(10)',
    12,
  ],
  [
    'a literal made in each iteration of a loop',
    'function id(h) { h }\nfunction f() {\n  let fs = []\n  for n in 1..3 { let i = id(x => x + n)\n    fs = append(fs, i) }\n  [fs[1](10), fs[2](10), fs[3](10)]\n}\nf()',
    ['List', 11, 12, 13],
  ],
  [
    'two calls of one function',
    'function g(h) { h(1) }\nfunction f(k) {\n  let E = k\n  let (i, j) = (g(x => x + E), g(x => x * E))\n  i + j\n}\n[f(10), f(3)]',
    ['List', 21, 7],
  ],
];

describe('CE-3088: a function literal in the initial value of a shadowing let', () => {
  test.each(PROGRAMS)('%s', (_name, source, value) => {
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.value.json).toEqual(value);
  });

  test.each(PROGRAMS)(
    '%s (asynchronous route)',
    async (_name, source, value) => {
      const result = await executeEpsilAsync(new ComputeEngine(), source);
      expect(result.value.json).toEqual(value);
    }
  );
});
