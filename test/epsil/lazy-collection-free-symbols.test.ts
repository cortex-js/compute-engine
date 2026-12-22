import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

//
// CE-3924: the free symbol of a derivative computed in an element of a lazy
// collection, read in a function.
//
// In a program, the read of an element (`dg[1]`) is an operation of its own,
// which starts in the call of the function. A free name that it makes has the
// home scope of the free names of the body, not the scope of the call
// (`EngineBoxingState.operationStartScope()`).
//

function engine(): { ce: ComputeEngine; lines: string[] } {
  const lines: string[] = [];
  const ce = new ComputeEngine();
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  return { ce, lines };
}

/** The lines that the program prints, on the synchronous and on the
 * asynchronous route, which must agree. */
async function run(source: string): Promise<string[]> {
  const sync = engine();
  expect(executeEpsil(sync.ce, source).diagnostics).toEqual([]);
  const async_ = engine();
  const result = await executeEpsilAsync(async_.ce, source);
  expect(result.diagnostics).toEqual([]);
  expect(async_.lines).toEqual(sync.lines);
  return sync.lines;
}

describe('CE-3924: A DERIVATIVE IN AN ELEMENT OF A LAZY COLLECTION', () => {
  test('the witness prints 0 twice', async () => {
    expect(
      await run(`function viaComprehension() {
  let dg = [D(sin(q), q) for k in 1..1]
  simplify(dg[1] - cos(q))
}
function direct() {
  let dg = [D(sin(q), q)]
  simplify(dg[1] - cos(q))
}
print(viaComprehension())
print(direct())`)
    ).toEqual(['0', '0']);
  });

  test('the function of a `map`', async () => {
    expect(
      await run(`function viaMap() {
  let dg = map(k => D(sin(q), q), 1..1)
  simplify(dg[1] - cos(q))
}
print(viaMap())`)
    ).toEqual(['0']);
  });

  test('a nested comprehension', async () => {
    expect(
      await run(`function nested() {
  let dg = [[D(sin(q), q) for k in 1..1] for j in 1..1]
  dg[1][1] - cos(q)
}
print(nested())`)
    ).toEqual(['0']);
  });

  test('a loop over the elements', async () => {
    expect(
      await run(`function total() {
  let s = 0
  for e in map(k => D(sin(q), q), 1..3) { s = s + e }
  s - 3cos(q)
}
print(total())`)
    ).toEqual(['0']);
  });

  test('an element compared with an element that has no derivative', async () => {
    expect(
      await run(`function f() {
  let g = [D(sin(q), q) for k in 1..1]
  let h = [cos(q) for k in 1..1]
  g[1] - h[1]
}
print(f())`)
    ).toEqual(['0']);
  });

  test('the element cancels with the symbol of the program', async () => {
    expect(
      await run(`function f() {
  let g = [D(sin(q), q) for k in 1..1]
  g[1]
}
print(f() - cos(q))`)
    ).toEqual(['0']);
  });

  test('a block of the program', async () => {
    expect(
      await run(`do {
  let g = [D(sin(q), q) for k in 1..1]
  print(g[1] - cos(q))
}`)
    ).toEqual(['0']);
  });

  test('a parameter with the name of the variable stays the parameter', async () => {
    expect(
      await run(`function f(q) {
  let g = [D(sin(q), q) for k in 1..1]
  g[1] - cos(q)
}
print(f(a))`)
    ).toEqual(['0']);
  });
});

describe('CE-4156: A DERIVATIVE OF A PARAMETER IN A STORED LAZY COLLECTION', () => {
  test('the witness: each call gives the value of its own argument', async () => {
    expect(
      await run(`function g(w) {
  let dg = map(k => D(w^2, w), 1..2)
  dg[1]
}
print(g(3), g(4))
function h(q) {
  let dg = [D(sin(q), q) for k in 1..1]
  dg[1]
}
print(h(a), h(b))`)
    ).toEqual(['6 8', 'cos(a) cos(b)']);
  });

  test.each([
    [
      'the collection is the value',
      'map(k => D(w^2, w), 1..2)',
      'dg',
      '[6,6] [8,8]',
    ],
    ['a higher order', 'map(k => D(w^3, [w, 2]), 1..2)', 'dg[1]', '18 24'],
    [
      'a nested derivative',
      'map(k => D(D(w^3, w), w), 1..2)',
      'dg[1]',
      '18 24',
    ],
    [
      'a nested map',
      'map(j => map(k => D(w^2, w), 1..2), 1..2)',
      'dg[1][1]',
      '6 8',
    ],
    ['a filter', 'filter(1..9, k => k > D(w^2, w))', 'length(dg)', '3 1'],
    ['a series', 'map(k => series(w^2, w), 1..2)', 'dg[1]', '9 16'],
    ['an integral', 'map(k => integrate(w, w), 1..2)', 'dg[1]', '9/2 8'],
    ['a parameter of the `map`', 'map(w => D(w^2, w), 1..2)', 'dg[2]', '4 4'],
  ])('%s', async (_, collection, value, expected) => {
    expect(
      await run(`function g(w) {
  let dg = ${collection}
  ${value}
}
print(g(3), g(4))`)
    ).toEqual([expected]);
  });

  test('a recursive call between two reads', async () => {
    expect(
      await run(`function g(w) {
  let dg = map(k => D(w^2, w), 1..2)
  if w > 1 { dg[1] + g(w - 1) + dg[1] } else { dg[1] }
}
print(g(3))`)
    ).toEqual(['22']);
  });

  test('a returned function keeps the value of its call', async () => {
    expect(
      await run(`function g(w) {
  let dg = map(k => D(w^2, w), 1..2)
  () => dg[1]
}
let p = g(3)
let q = g(4)
print(p(), q(), p())`)
    ).toEqual(['6 8 6']);
  });
});
