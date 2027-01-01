import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const table = `let shape = [a*x^2,3*x]
let slopes = [D(evaluate(s),x) for s in shape]
let mat = [[integrate(evaluate(slopes[r]*slopes[c]),(x,0,1)) for c in 1..2] for r in 1..2]`;
const sampled =
  '[[replaceAll(evaluate(mat[r][c]),Rule(a,3)) for c in 1..2] for r in 1..2]';

describe('Closed polynomial tables', () => {
  test.each([
    {
      source: `const g = [u^2 + v, u * v]
const j = jacobianMatrix(g, [u, v])
replaceAll(j, [Rule(u, 1), Rule(v, 2)])`,
      expected: [[2, 1], [2, 1]],
    },
    {
      source: `let s = [1 - x, x]
let k = [integrate(s[r] * s[r], (x, 0, 1)) for r in 1..2]
N(k)`,
      expected: [1 / 3, 1 / 3],
    },
    {
      source: `const fs = [a-b,b-a]
[replaceAll(evaluate(fs[1]), Rule(a,4),Rule(b,1)),
 [replaceAll(evaluate(fs[k]), Rule(b,2),Rule(a,5)) for k in 1..2]]`,
      expected: [3, [3, -3]],
    },
    {
      source: `let p = x^2
let area = integrate(evaluate(p), (x,0,3))
area`,
      expected: 9,
    },
    {
      // Both cubes exceed the safe integer range. Their difference is exact.
      source: `let p = 3*x^2
let area = integrate(evaluate(p), (x,1000001,1000000))
area`,
      expected: -3000003000001,
    },
    {
      source: `let shape = [1-x,x]
let slopes = [D(evaluate(s),x) for s in shape]
let mat = [[integrate(evaluate(slopes[r]*slopes[c]),(x,0,1)) for c in 1..2] for r in 1..2]
mat`,
      expected: [
        [1, -1],
        [-1, 1],
      ],
    },
    {
      source: `${table}
function compare(s,t){ isTrue(s == t) }
[compare(expand(dot(mat,[0,1])),[3*a,9]), ${sampled}]`,
      expected: [
        true,
        [
          [12, 9],
          [9, 9],
        ],
      ],
    },
  ])('agrees with the interpreter for $source', ({ source, expected }) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const result = executeEpsil(ce, source, { mode: 'interpret' });
    expect(result.diagnostics).toEqual([]);
    const json = (v: unknown): unknown =>
      Array.isArray(v) ? ['List', ...v.map(json)] : v === true ? 'True' : v;
    expect(result.value.json).toEqual(json(expected));
    const unit = compileEpsil(source, { structured: true });
    if (unit.kind !== 'compiled') throw Error(unit.message);
    const entry = unit.program.link({
      log: (line) => {
        throw Error(line);
      },
    });
    expect(entry.run()).toEqual(expected);
    expect(entry.run()).toEqual(expected);
  });

  test.each([
    `${table}
[isTrue(expand(dot(mat,[0,1])) == [3*a,9]), ${sampled}]`,
    `${table}
${sampled}
print(mat)`,
    `let p = x^2
let area = integrate(evaluate(p), (x,0,print(1)))
area`,
    `let p = x^32
let area = integrate(evaluate(p), (x,0,1))
area`,
    `let p = sin(x)
let area = integrate(evaluate(p), (x,0,1))
area`,
    `let p = [x^2]
let area = [integrate(evaluate(p[r]), (x,0,1)) for r in 1..2]
area`,
  ])('declines unproven or unsupported table: %s', (source) => {
    expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
  });
});
