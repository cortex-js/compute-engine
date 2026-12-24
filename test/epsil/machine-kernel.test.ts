import { compileEpsil } from '../../src/epsil/compile-program.js';

function compile(source: string) {
  const r = compileEpsil(source, { structured: true, inspectSelection: true });
  if (r.kind !== 'compiled') throw Error(r.message);
  return r.program;
}

test.each([
  [
    [
      [1, 0],
      [0, 1],
    ],
    [],
  ],
  [
    [
      [0, 0],
      [0, 0],
    ],
    [
      [1, 0],
      [0, 1],
    ],
  ],
  [
    [
      [2, 1, 1, 0],
      [0, 0, 1, 2],
    ],
    [
      [-0.5, 1, 0, 0],
      [1, 0, -2, 1],
    ],
  ],
  [
    [
      [0.5, 0.25],
      [1, 0.5],
    ],
    [[-0.5, 1]],
  ],
  [
    [
      [1, 2],
      [2, 4],
      [3, 6],
    ],
    [[-2, 1]],
  ],
] as [number[][], number[][]][])(
  'kernel of %j uses free columns in order',
  (a, basis) => {
    const program = compile('kernel(' + JSON.stringify(a) + ')');
    expect(program.selection?.entries).toContainEqual(
      expect.objectContaining({
        name: 'Kernel',
        route: 'injected-core',
        implementation: 'core.Kernel',
      })
    );
    const entry = program.link();
    const rows = entry.run() as number[][];
    expect(rows).toEqual(basis);
    for (const v of rows) {
      for (const row of a)
        expect(row.reduce((sum, x, i) => sum + x * v[i], 0)).toBeCloseTo(0, 12);
      v.pop();
    }
    rows.pop();
    expect(entry.run()).toEqual(basis);
  }
);

test('the modular signature retains its own implementation', () => {
  const program = compile('kernel([[1,1],[1,-1]],{modulus:2})');
  expect(program.link().run()).toEqual([[1, 1]]);
  expect(
    program.selection?.entries.some((x) => x.implementation === 'core.Kernel')
  ).toBe(false);
});

test('a basis row retains denominators before rounding and spread reductions', () => {
  const program = compile(`
let rows = [[3,0,-1],[0,5,-1]]
let b = kernel([...rows,[0,0,0]])
let v = b[1]
let s = v * lcm(...denominator(v))
[denominator(v),s/gcd(...s)]`);
  const entry = program.link();
  expect(entry.run()).toEqual([
    [3, 5, 1],
    [5, 3, 15],
  ]);
  expect(entry.run()).toEqual([
    [3, 5, 1],
    [5, 3, 15],
  ]);
});

test.each([
  'denominator(2/3)',
  'function f(p:list<integer>){let b=kernel([[p[1],1]])\nlet v=b[1]\ndenominator(v)}\nf([2.0])',
  'let p:dictionary<integer>={a:2.0}\nlet b=kernel([[p["a"],1]])\nlet v=b[1]\ndenominator(v)',
  'let p={a:2.0}\nlet b=kernel([[p.a,1]])\nlet v=b[1]\ndenominator(v)',
  'denominator([0.5,1])',
  'let b=kernel([[2.0,1]])\ndenominator(b[1])',
  'let b=kernel([[2,1]])\nlet v=b[1]\nv=[2,3]\ndenominator(v)',
  'let b=kernel([[2,1]],{modulus:3})\ndenominator(b[1])',
])('declines a denominator without integer basis provenance: %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('variadic identities and collections', () => {
  expect(
    compile('[gcd(),lcm(),gcd([6,9,12]),lcm(2,3,4)]').link().run()
  ).toEqual([0, 1, 3, 12]);
});

test('row reduction and kernel agree on the pivot columns and rank', () => {
  const entry = compile(`
let q = [[1,2,3,4],[2,4,1,3],[3,6,4,7],[1,2,-1,0]]
let b = kernel(q)
[rowReduce(q),b,matrixRank(q)+length(b),matrixRank(b)]
`).link();
  const expected = [
    [
      [1, 2, 0, 1],
      [0, 0, 1, 1],
      [0, 0, 0, 0],
      [0, 0, 0, 0],
    ],
    [
      [-2, 1, 0, 0],
      [-1, 0, -1, 1],
    ],
    4,
    2,
  ];
  expect(entry.run()).toEqual(expected);
  expect(entry.run()).toEqual(expected);
});

test('modular and ordinary row reduction keep separate slots', () => {
  const entry = compile(`
let a = [[1,1],[1,-1]]
[rowReduce(a),rowReduce(a,{modulus:2})]
`).link();
  expect(entry.run()).toEqual([
    [
      [1, 0],
      [0, 1],
    ],
    [
      [1, 1],
      [0, 0],
    ],
  ]);
});
