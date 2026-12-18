import { readFileSync } from 'node:fs';
import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';
import type { MathJsonExpression } from '../../../../src/math-json/types.js';

const source = readFileSync(
  'test/epsil/applications/graph-algorithms.epsil',
  'utf8'
);
function definition(name: string) {
  const start = source.indexOf(`function ${name}(`);
  expect(start).toBeGreaterThanOrEqual(0);
  return source.slice(start, source.indexOf('\n}', start) + 2);
}

const ce = new ComputeEngine();
ce.jit = 'off';
const setup = executeEpsil(
  ce,
  [
    ...['degrees', 'bfs', 'dfsPreorder', 'largestFirst'].map(definition),
    'function width(adj: list, i: real) { length(adj[i]) }',
    'function rowAt(adj: list, i: integer) { adj[i] }',
    `function weights(adj: list, i: integer) {
    let total = 0
    for (v, w) in adj[i] { total += v * w }
    total
  }`,
  ].join('\n')
);

type Table = [number, number][][];
const table = (rows: Table): MathJsonExpression => [
  'List',
  ...rows.map((row): MathJsonExpression => [
    'List',
    ...row.map(([v, w]): MathJsonExpression => ['Tuple', v, w]),
  ]),
];

function run(name: string, rows: Table, ...args: number[]) {
  const call = ce.expr([name, table(rows), ...args]);
  const expected = call.evaluate();
  const list = (x: typeof expected) => [...x.each()].map((item) => item.re);
  const value =
    name === 'bfs'
      ? [list(expected.at(1)!), list(expected.at(2)!)]
      : list(expected);
  for (const constantFold of [true, false]) {
    const result = compile(call, { fallback: false, constantFold });
    expect(result.run!({})).toEqual(value);
  }
  return value;
}

test('closed calls on the karate club graph in the application', () => {
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const pairs = source.slice(
    source.indexOf('const karatePairs'),
    source.indexOf('// The Petersen')
  );
  const rows: Table = Array.from({ length: 34 }, () => []);
  for (const [, u, v] of pairs.matchAll(/\((\d+), (\d+)\)/g)) {
    rows[Number(u) - 1].push([Number(v), 1]);
    rows[Number(v) - 1].push([Number(u), 1]);
  }
  expect(run('degrees', rows)).toEqual(rows.map((row) => row.length));
  const order = Array.from({ length: 34 }, (_, i) => i + 1);
  order.sort((a, b) => rows[b - 1].length - rows[a - 1].length);
  expect(run('largestFirst', rows)).toEqual(order);
  const distance = Array(34).fill(-1);
  distance[10] = 0;
  const queue = [11];
  for (const u of queue)
    for (const [v] of rows[u - 1])
      if (distance[v - 1] < 0) {
        queue.push(v);
        distance[v - 1] = distance[u - 1] + 1;
      }
  expect(run('bfs', rows, 11)).toEqual([distance, queue]);
  const visited = new Set<number>();
  const visit = (u: number) => {
    if (visited.has(u)) return;
    visited.add(u);
    for (const [v] of rows[u - 1]) visit(v);
  };
  visit(1);
  expect(run('dfsPreorder', rows, 1)).toEqual([...visited]);
}, 30000);

test('uniform rows, empty rows, cycles and unreachable vertices', () => {
  expect(run('bfs', [[[2, 9]], [[1, 8]]], 1)).toEqual([
    [0, 1],
    [1, 2],
  ]);
  const rows: Table = [
    [],
    [
      [2, 7],
      [1, 4],
    ],
    [[1, 8]],
  ];
  expect(run('degrees', rows)).toEqual([0, 2, 1]);
  expect(run('bfs', rows, 2)).toEqual([
    [1, 0, -1],
    [2, 1],
  ]);
});

const grid = table([
  [
    [2, 7],
    [1, 4],
  ],
  [],
  [[3, 8]],
]);
function reader(name: string, data = grid, type = 'integer') {
  return ce.expr([
    'Function',
    [name, data, 'idx'],
    ['Typed', 'idx', `'${type}'`],
  ]);
}

test('a selected row keeps its tuple axis and distinguishes absent from empty', () => {
  const width = compile(reader('width', grid, 'real'), {
    fallback: false,
  }).run!;
  const weights = compile(reader('weights'), { fallback: false }).run!;
  expect([width(1), width(2), width(-1)]).toEqual([2, 0, 1]);
  expect([weights(1), weights(2), weights(-1)]).toEqual([18, 0, 24]);
  for (const i of [0, 1.5, 4, -4]) expect(width(i)).toBeNaN();
  expect(compile(reader('rowAt')).success).toBe(false);
});

test('a row expression runs once even when the function reads the table twice', () => {
  const engine = new ComputeEngine();
  const result = executeEpsil(
    engine,
    `${definition('degrees')}
function twice(adj: list) {
  degrees(adj)[1] + length(adj)
}
function build(n: integer) {
  let x = n
  let d = twice([[(do { x += 1; x }, 1)], []])
  (x, d)
}`
  );
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const call = engine.expr(['build', 7]);
  expect(compile(call, { fallback: false }).run!({})).toEqual([8, 3]);
});

test('the outer list, tuple marks, width and integer cells need proof', () => {
  const pair = ['Tuple', 1, 2];
  for (const bad of [
    ['List', 1, 2],
    ['Tuple', 1, 2, 3],
    ['Tuple', 1, 2.5],
    ['Tuple', 1, 'True'],
  ]) {
    const data: MathJsonExpression = [
      'List',
      ['List', pair],
      ['List', pair, bad],
    ];
    expect(compile(reader('weights', data)).success).toBe(false);
  }
  expect(
    compile(reader('weights', ['Tuple', ['List', pair], ['List']])).success
  ).toBe(false);
  const unknown = ce.expr([
    'Function',
    ['degrees', 'adj'],
    ['Typed', 'adj', "'list'"],
  ]);
  expect(compile(unknown).success).toBe(false);
  for (const mode of ['bigint', 'complex'] as const)
    expect(compile(reader('weights'), { mode }).success).toBe(false);
  for (const to of ['glsl', 'interval-js'] as const)
    expect(compile(reader('weights'), { to }).success).toBe(false);
});

test('Rest preserves empty and run-time rows of pairs', () => {
  const engine = new ComputeEngine();
  engine.jit = 'off';
  const result = executeEpsil(
    engine,
    `function countTail(adj: list) {
  (length(rest(adj)), length(first(rest(adj))))
}
let dynamic = (n: integer) => countTail([[(1, 2)], [(k, k) for k in 1..n]])
let fixed = (n: integer) => countTail([[(1, n)], []])`
  );
  expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(engine.expr(['dynamic', 3]).evaluate().json).toEqual(['Tuple', 1, 3]);
  const dynamic = compile(engine.box('dynamic').evaluate(), {
    fallback: false,
  });
  expect(dynamic.run!(3)).toEqual([1, 3]);
  expect(dynamic.run!(5)).toEqual([1, 5]);
  const fixed = compile(engine.box('fixed').evaluate(), { fallback: false });
  expect(fixed.run!(3)).toEqual([1, 0]);
});

test('a second call cannot reuse pair marks for plain lists', () => {
  const lists: MathJsonExpression = [
    'List',
    ['List', ['List', 2, 7], ['List', 1, 4]],
    ['List'],
    ['List', ['List', 3, 8]],
  ];
  const mixed = ce.expr([
    'Function',
    ['Tuple', ['weights', grid, 'idx'], ['weights', lists, 'idx']],
    ['Typed', 'idx', "'integer'"],
  ]);
  expect(compile(mixed).success).toBe(false);
});
