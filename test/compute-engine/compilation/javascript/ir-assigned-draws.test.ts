import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { withRandomSeedFrame } from '../../../../src/compute-engine/boxed-expression/utils.js';
import { executeEpsil } from '../../../../src/epsil.js';

const ce = new ComputeEngine();
ce.jit = 'off';
const setup = executeEpsil(ce, `
function reusePairs(n: integer) random -> number {
  let pairs = [(random(), random()) for k in 1..n]
  let after = random()
  let xs = [u + 2 * v for (u, v) in pairs]
  let ys = [u - v for (u, v) in pairs]
  after + sum(xs) + sum(ys)
}
function typedPairs(n: integer) random -> number {
  let pairs: any = [(random(), random()) for k in 1..n]
  let after = random()
  after + sum([u + 2 * v for (u, v) in pairs])
}
function unusedPairs(n: integer) random -> number {
  let pairs = [(random(), random()) for k in 1..n]
  random()
}
function lazyPairs(n: integer) random {
  [(random(), random()) for k in 1..n]
}
function guardedPairs(n: integer) random {
  let pairs = [(random(), random()) for k in 1..n if k > 1]
  pairs
}
`);

beforeAll(() => {
  expect(setup.diagnostics.map((x) => x.message)).toEqual([
    ['unused-variable', 'pairs'],
  ]);
});

function seeded(run: () => unknown) {
  return withRandomSeedFrame(ce, 2024, () => {
    const result = run();
    return { result, draws: ce._randomFrame!.next };
  });
}

// CE-2726: a compatible annotation preserves the assignment's draw order.
test.each(['reusePairs', 'unusedPairs', 'typedPairs'])('%s lists both draws once', (name) => {
  const call = ce.function(name, [ce.number(3)]);
  const ref = seeded(() => call.evaluate().N().re);
  expect(ref.draws).toBe(7);
  const literal = ce.box(['Function', [name, 'n'], ['Typed', 'n', "'integer'"]]);
  for (const constantFold of [false, true]) {
    const js = compile(literal, { fallback: false, constantFold });
    expect(js.freeSymbols).toEqual([]);
    const actual = seeded(() => js.run(3));
    expect(actual.draws).toBe(ref.draws);
    expect(actual.result).toBeCloseTo(ref.result as number, 13);
  }
});

test.each(['lazyPairs', 'guardedPairs'])('%s still declines', (name) => {
  expect(() =>
    compile(ce.function(name, [ce.number(3)]), { fallback: false })
  ).toThrow(/Comprehension.*effect/);
});
