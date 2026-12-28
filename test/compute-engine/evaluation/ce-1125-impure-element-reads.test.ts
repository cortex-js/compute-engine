import { ComputeEngine } from '../../../src/compute-engine.js';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil.js';

// RANDOMNESS-MODEL §6. Consecutive draws are exact binary fractions, so
// the assertions check both the number of draws and their order.
function source() {
  const ce = new ComputeEngine();
  let draws = 0;
  ce.effects = { entropy: { random: () => ++draws / 16 } };
  return { ce, draws: () => draws };
}

describe('a call owns its samples (CE-4883)', () => {
  test.each([
    '[random() for i in 1..3]',
    'map(i => random(), 1..3)',
    'listFrom([random() for i in 1..3])',
    'listFrom(map(i => random(), 1..3))',
    '[random(), random(), random()]',
  ])('each call samples %s once', async (producer) => {
    const program = `function noise() {
  let a = ${producer}
  [sum(a), a[1], sum(a)]
}
[noise(), noise()]`;
    for (const run of [executeEpsil, executeEpsilAsync]) {
      const { ce, draws } = source();
      const r = await run(ce, program, { mode: 'interpret' });
      expect(r.diagnostics).toEqual([]);
      expect(r.value.toString()).toBe(
        '[[0.375,0.0625,0.375],[0.9375,0.25,0.9375]]'
      );
      expect(draws()).toBe(6);
    }
  });

  test('the same argument does not merge calls', () => {
    const { ce, draws } = source();
    const r = executeEpsil(ce, `function noise(n) {
  let a = [random() for i in 1..n]
  a
}
[noise(2), noise(2)]`, { mode: 'interpret' });
    expect(r.value.toString()).toBe('[[0.0625,0.125],[0.1875,0.25]]');
    expect(draws()).toBe(4);
  });

  test('a call reading a sample from its caller reuses it', () => {
    const { ce, draws } = source();
    const r = executeEpsil(ce, `function read(a) { [a[1], sum(a)] }
let v = map(k => random(), 1..2)
[read(v), read(v)]`, { mode: 'interpret' });
    expect(r.value.toString()).toBe('[[0.0625,0.1875],[0.0625,0.1875]]');
    expect(draws()).toBe(2);
  });

  test('an inline sum consumes a fresh sample on each call', () => {
    const { ce, draws } = source();
    const r = executeEpsil(ce, `function noise() { sum(map(i => random(), 1..2)) }
[noise(), noise()]`, { mode: 'interpret' });
    expect(r.value.toString()).toBe('[0.1875,0.4375]');
    expect(draws()).toBe(4);
  });

  test('a loop evaluates its producer on every iteration', () => {
    const { ce, draws } = source();
    const r = executeEpsil(ce, `let z = 0
for k in 1..3 { z += sum(map(i => random(), 1..2)) }
z`, { mode: 'interpret' });
    expect(r.value.re).toBe(21 / 16);
    expect(draws()).toBe(6);
  });

  test.each([
    'repeat(sum(map(i => random(), 1..2)), 3)',
    'map(j => sum(map(i => random(), 1..2)), 1..3)',
  ])('each evaluation of the body gets a sample in %s', (program) => {
    const { ce, draws } = source();
    const r = executeEpsil(ce, program, { mode: 'interpret' });
    expect(r.value.toString()).toBe('[0.1875,0.4375,0.6875]');
    expect(draws()).toBe(6);
  });

  test('an inline reduction evaluates each repeated body', () => {
    const { ce, draws } = source();
    const r = executeEpsil(ce, 'sum(repeat(sum(map(i => random(), 1..2)), 3))', {
      mode: 'interpret',
    });
    expect(r.value.re).toBe(21 / 16);
    expect(draws()).toBe(6);
  });

  test('each callback activation has its own sample', () => {
    const { ce, draws } = source();
    const r = executeEpsil(ce, `function noise(k) {
  let a = map(i => random(), 1..2)
  sum(a)
}
listFrom(map(noise, 1..3))`, { mode: 'interpret' });
    expect(r.value.toString()).toBe('[0.1875,0.4375,0.6875]');
    expect(draws()).toBe(6);
  });

  test('parallel passes own the draws of their evaluated collections', () => {
    const { ce, draws } = source();
    function sums(producer: string) {
      const r = executeEpsil(
        ce,
        `WithRandomSeed(7, [sum(${producer}) parallel for k in 1..3])`,
        { mode: 'interpret' }
      );
      expect(r.diagnostics).toEqual([]);
      return [...r.value.each()].map((x) => x.re);
    }
    const expected = sums('[random(), random()]');
    expect(new Set(expected).size).toBe(3);
    expect(sums('map(i => random(), 1..2)')).toEqual(expected);
    expect(sums('[random() for i in 1..2]')).toEqual(expected);
    expect(draws()).toBe(0);
  });
});

test('a completed sample survives later writes to the source', () => {
  const { ce, draws } = source();
  ce.assign('n', 2);
  const expression = ce.box([
    'Map',
    ['Function', ['Random'], 'k'],
    ['Range', 1, 'n'],
  ]);
  const sample = expression.evaluate();
  expect(draws()).toBe(2);
  ce.assign('n', 3);
  expect([...sample.each()].map((x) => x.re)).toEqual([1 / 16, 2 / 16]);
  expect(draws()).toBe(2);
  expect([...expression.evaluate().each()].map((x) => x.re)).toEqual([
    3 / 16, 4 / 16, 5 / 16,
  ]);
  expect(draws()).toBe(5);
});
