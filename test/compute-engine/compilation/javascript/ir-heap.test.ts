import { readFileSync } from 'node:fs';
import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import type { Expression } from '../../../../src/compute-engine.js';
import { isFunction } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { executeEpsil } from '../../../../src/epsil.js';

const source = readFileSync(
  'test/epsil/applications/graph-algorithms.epsil',
  'utf8'
);

// Slice between declarations so that a one-line function body works too.
function part(start: string, end: string) {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from);
  if (from < 0 || to < 0) throw new Error(`Missing ${start} or ${end}`);
  return source.slice(from, to);
}

const ce = new ComputeEngine();
ce.jit = 'off';
const setup = executeEpsil(
  ce,
  [
    part('type Edge =', 'const karatePairs'),
    part('type MinHeap =', 'let hs ='),
    part('type Route =', 'function describe('),
    part('let W =', 'check("W edge count"'),
    `function aliases() {
  let a = minHeap(3)
  let b = a
  let other = minHeap(3)
  heapPush(a, 0.5, 9)
  heapPush(other, 1, 2)
  heapPush(b, 0.5, 3)
  let (k, x) = heapPop(a)
  (k, x, a.size, b.size, b.items[1], other.size, other.keys[1], other.items[1])
}`,
  ].join('\n')
);

function check(call: Expression, expected: unknown) {
  for (const constantFold of [true, false]) {
    const code = compile(call, { fallback: false, constantFold });
    expect(code.freeSymbols ?? []).toEqual([]);
    for (let run = 0; run < 2; run++) expect(code.run!({})).toEqual(expected);
  }
}

const numbers = (x: Expression) => [...x.each()].map((v) => v.re);

// Find the next vertex by scanning the entire frontier, breaking ties by
// vertex number. This checks both distances and the exact predecessor tree.
function shortestPaths(adj: Expression, start: number) {
  const rows = [...adj.each()];
  const dist = Array<number>(rows.length).fill(Infinity);
  const prev = Array<number>(rows.length).fill(0);
  const done = new Set<number>();
  dist[start - 1] = 0;
  for (;;) {
    let u = -1;
    for (let i = 0; i < rows.length; i++)
      if (!done.has(i) && dist[i] < (u < 0 ? Infinity : dist[u])) u = i;
    if (u < 0) break;
    done.add(u);
    for (const edge of rows[u].each()) {
      const [v, w] = numbers(edge);
      if (dist[u] + w < dist[v - 1]) {
        dist[v - 1] = dist[u] + w;
        prev[v - 1] = u + 1;
      }
    }
  }
  const call = ce.function('dijkstra', [adj, ce.number(start)]);
  const value = call.evaluate();
  expect([numbers(value.at(1)!), numbers(value.at(2)!)]).toEqual([dist, prev]);
  check(call, [dist, prev]);
}

function route(
  adj: Expression,
  target: number,
  expected: [number, number[]] | null
) {
  const call = ce.function('shortestRoute', [adj, ce.One, ce.number(target)]);
  const value = call.evaluate();
  if (!isFunction(value)) throw new Error(value.toString());
  expect(value.operator).toBe(expected ? 'route' : 'unreachable');
  if (expected)
    expect([value.op1.re, numbers(value.op2)]).toEqual(expected);
  // The two Route constructors erase to a tuple and null on JavaScript.
  check(call, expected);
}

test('the application graph W has a shortest path and an unreachable vertex', () => {
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const adj = ce.box('wAdj').evaluate();
  expect([...adj.each()]).toHaveLength(40);
  shortestPaths(adj, 1);
  route(adj, 40, [17, [1, 13, 24, 40]]);
  route(adj, 36, null);
}, 30000);

test('empty rows, zero weights and stale heap entries', () => {
  const adj = ce.expr([
    'List',
    ['List', ['Tuple', 2, 5], ['Tuple', 3, 0]],
    ['List'],
    ['List', ['Tuple', 2, 1]],
    ['List'],
  ]);
  shortestPaths(adj, 1);
  shortestPaths(adj, 4);
  route(adj, 2, [1, [1, 3, 2]]);
  route(adj, 4, null);
});

test('aliases share the heap and another allocation stays independent', () => {
  const call = ce.expr(['aliases']);
  const expected = [0.5, 3, 1, 1, 9, 1, 1, 2];
  expect(numbers(call.evaluate())).toEqual(expected);
  check(call, expected);
});

test.each(['dijkstra', 'shortestRoute'])('%s needs a known adjacency layout', (name) => {
  const args = name === 'dijkstra' ? ['s'] : ['s', 't'];
  const wrapper = ce.expr([
    'Function',
    [name, 'adj', ...args],
    ['Typed', 'adj', "'list'"],
    ...args.map((x) => ['Typed', x, "'integer'"] as const),
  ]);
  expect(compile(wrapper).success).toBe(false);
});
