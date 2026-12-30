import { ComputeEngine } from '../../src/compute-engine.js';
import { compile } from '../../src/compile.js';
import type { MathJsonExpression } from '../../src/math-json/types.js';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil.js';

// docs/COLLECTIONS-MODEL.md, Evaluation of collection values
const counter = `let c = 0
function bump(i) scope { c += 1; c }
`;

const filtered = 'filter(1..3, k => bump(k) > 1)';
const source = 'map(bump,1..2)';
const programs = [
  ['length(map(bump,1..4))', '(4, 4)'],
  ['filter(map(bump,1..3), x=>x>0)[1..2]', '([1,2], 3)'],
  ['rotateLeft(map(bump,1..3))', '([2,3,1], 3)'],
  ['tabulate(bump,bump(0)+2)', '([2,3,4], 4)'],
  ['[do { c += 1; j } for i in 1..3, j in 1..c+1]', '([1,1,2,1,2,3,4], 7)'],
  ['first(filter(1..3, k => bump(k) > 1))', '(2, 3)'],
  ['listFrom(map(bump,map(bump,1..2)))', '([3,4], 4)'],
  ['length(filter([1,2], k => bump(k) < y))', '(0, 2)'],
  ['reverse(1..bump(0)+1)', '([2,1], 1)'],
  ['map(bump,1..2) == [c+1,c+2]', '(False, 2)'],
  ['[c+1,c+2] + filter(1..3,k=>bump(k)>1)', '([3,5], 3)'],
  ['[c,c] / [bump(0),bump(0)]', '([0,0], 2)'],
  ['map(k=>k+c,[1,2]) / [bump(0),bump(0)]', '([1,1], 2)'],
  ['map(bump,1..2) == [1,2]', '(True, 2)'],
  ['map(bump,1..3) < [c+2,c+2,c+2]', '([True,True,True], 3)'],
  ['[c+2,c+2,c+2] < map(bump,1..3)', '([False,False,True], 3)'],
  ['[c+2,c+2,c+2] > map(bump,1..3)', '([True,False,False], 3)'],
  ['map(bump,1..3) >= [c,c,c]', '([False,False,True], 3)'],
  ['bump(0) > c', '(False, 1)'],
  ['bump(0) >= c+1', '(False, 1)'],
  ['bump(0) > bump(0) > bump(0)', '(False, 2)'],
  ['4 >= bump(0) >= bump(0)', '(False, 2)'],
  ['map(bump,1..2) == [c+1,c+2]', '(False, 2)'],
  ['first(take(map(bump,1..oo),4))', '(1, 4)'],
  ['first(take(map(bump,1..5),2))', '(1, 5)'],
  ['first(map(bump,1..oo))', '(1, 1)'],
  [`${source} + ${source}`, '([4,6], 4)'],
  [`${source} * ${source}`, '([3,8], 4)'],
  [`flatMap(${filtered}, k => [k,k])`, '([2,2,3,3], 3)'],
  [`permutations(${filtered})`, '([[2,3],[3,2]], 3)'],
  [`N(${filtered})`, '([2,3], 3)'],
  [`sort(listFrom(union(${filtered},[9])))`, '([2,3,9], 3)'],
  ['scan(1..5, (a,x) => a+bump(x), 0)[2..4]', '([3,6,10], 5)'],
  ['[[bump(i) for i in 1..2] for j in 1..2]', '([[1,2],[3,4]], 4)'],
  ['if false { length(map(bump,1..4)) } else { 7 }', '(7, 0)'],
];

describe.each([false, true])('bounded effects, async = %s', (asyncRun) => {
  const run = async (program: string) => {
    const ce = new ComputeEngine();
    const code = counter + program;
    const result = asyncRun
      ? await executeEpsilAsync(ce, code)
      : executeEpsil(ce, code);
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    return result.value.toString();
  };

  test.each([
    'do { let saved = make(); read(saved) }',
    'read(make())',
    'read([x + k for x in 1..3])',
    'read(map(x => x + k, 1..3))',
    'read(map(offset, 1..3))',
    'do { let saved = map(offset, 1..3); read(saved) }',
  ])('a list keeps the values it read in %s', async (call) => {
    expect(await run(`let k = 1
function offset(x) { x + k }
function make() { [x + k for x in 1..3] }
function read(v) scope { k = 5; v[1] }
let firstRead = ${call}
(firstRead, make()[1])`)).toBe('(2, 6)');
  });

  test.each(programs)('finish each value operand once in %s', async (expr, expected) => {
    expect(await run(`let r = ${expr}\n(r,c)`)).toBe(expected);
  });

  test('a value crosses calls and bindings without repeating effects', async () => {
    expect(await run(`function twice(a) { sum(a) + sum(a) }
let stored = ${source}
(twice(stored),twice(${source}),c)`)).toBe('(6, 14, 4)');
  });

  test('a printed argument finishes before a later argument reads the counter', async () => {
    const ce = new ComputeEngine();
    const lines: string[] = [];
    ce.effects = { console: { log: (line) => void lines.push(line), readLine: () => '' } };
    const code = counter + 'print(filter(1..3, k=>bump(k)>1), c)';
    if (asyncRun) await executeEpsilAsync(ce, code);
    else executeEpsil(ce, code);
    expect(lines).toEqual(['[2,3] 3']);
  });
});

const sample: MathJsonExpression = ['Map', ['Function', ['Random'], 'i'], ['Range', 1, 4]];

// CE-5423. An eager set operation can expose collection handlers before
// the call that supplies one of its operands has produced a value.
describe.each(['evaluate', 'evaluateAsync'] as const)('set sources under %s', (route) => {
  const inc: MathJsonExpression = ['Function', ['Add', 'x', 1], 'x'];

  test('a pure call is settled before printing', async () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('h', {
      signature: '() -> list',
      pure: true,
      evaluate: () => {
        calls++;
        return ce.box(['List', 3, 1, 2]);
      },
    });
    const expr = ce.box(['Map', inc, ['Union', ['h'], ['Set', 7]]]);
    const value = await expr[route]();
    expect(calls).toBe(1);
    expect(JSON.stringify(value.json)).not.toContain('"h"');
    expect(value.toString()).toBe('Set(2, 3, 4, 8)');
    expect(calls).toBe(1);
  });

  test('sets with no pending source stay available without a walk', async () => {
    const ce = new ComputeEngine();
    const finite = ce.box(['Map', inc, ['Union', ['Set', 1], ['Set', 7]]]);
    expect((await finite[route]()).toString()).toBe('Set(2, 8)');
    const endless = ce.box(['Map', inc, ['Union', 'Integers', ['Set', 7]]]);
    expect((await endless[route]()).json).toEqual(endless.json);
  });

  test.each([
    ['Union', [2, 3, 4, 8]],
    ['Intersection', [3]],
  ] as const)('a map evaluates the input of %s once', async (head, expected) => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('h', {
      signature: '() -> list',
      pure: false,
      evaluate: () => {
        calls++;
        return ce.box(['List', 3, 1, 2]);
      },
    });
    const expr = ce.box([
      'Map', inc,
      [head, ['h'], ['Set', 2, 7]],
    ]);
    void expr.toString();
    expect(calls).toBe(0);
    const result = await expr[route]();
    expect(calls).toBe(1);
    expect([...result.each()].map((x) => x.re).sort()).toEqual(expected);
    expect(result.toString()).toBe(`Set(${expected.join(', ')})`);
    expect(calls).toBe(1);
  });
});

test('interpreted and compiled length consume the same seeded sample', () => {
  const ce = new ComputeEngine();
  ce.declare('data', 'list<real>');
  const xs = ['Map', ['Function', ['Random'], 'k'], 'data'];
  const expr = ce.box(['WithRandomSeed', 1, ['Tuple', ['Length', xs], ['Random']]] as MathJsonExpression);
  const compiled = compile(expr, { profile: 'ir', fallback: false });
  expect(compiled.success).toBe(true);
  const data = [1, 2, 3];
  const interpreted = expr.subs({ data: ce.box(['List', ...data]) }).evaluate();
  expect(compiled.run!({ data } as never)).toEqual([3, interpreted.at(2)?.re]);
});

test('a pair of results shares its two operands', () => {
  const ce = new ComputeEngine();
  executeEpsil(ce, counter);
  const xs = ['Map', 'bump', ['List', 1, 2]];
  const result = ce.box(['PlusMinus', xs, xs] as MathJsonExpression).evaluate();
  expect(result.toString()).toBe('[[-2,-2],[4,6]]');
  expect(ce.expr('c').evaluate().re).toBe(4);
});

test.each(['evaluate', 'N', 'evaluateAsync'] as const)(
  '%s finishes a sample in the active seed frame',
  async (read) => {
    const ce = new ComputeEngine();
    let live = 0;
    ce.effects = { entropy: { random: () => ++live / 16 } };
    const framed = ce.box(['WithRandomSeed', 1, sample]);
    const result = await framed[read]();
    expect(result.operator).toBe('List');
    expect(result.at(1)?.re).toBe(ce.box(['WithRandomSeed', 1, ['Random']]).evaluate().re);
    expect(live).toBe(0);
    const value = await ce.box(sample)[read]();
    expect(live).toBe(4);
    expect(value.at(4)?.re).toBe(0.25);
    expect(live).toBe(4);
  }
);

test('automatic capture checks a known bound before drawing', () => {
  const ce = new ComputeEngine();
  ce.maxCollectionSize = 3;
  let draws = 0;
  ce.effects = { entropy: { random: () => ++draws / 16 } };
  expect(ce.box(sample).evaluate().toString()).toContain('collection-size-limit');
  expect(draws).toBe(0);
  expect(ce.box(['Range', 1, 1000000]).evaluate().operator).toBe('Range');
  expect(ce.box(['ListFrom', sample]).evaluate().count).toBe(4);
  expect(draws).toBe(4);
});

test('stop at the first excess output when a predicate determines the size', () => {
  const ce = new ComputeEngine();
  ce.maxCollectionSize = 2;
  let draws = 0;
  ce.effects = { entropy: { random: () => ++draws / 16 } };
  const keep = ['Function', ['Greater', ['Random'], 0], 'k'];
  const xs = ce.box(['Filter', ['Range', 1, 5], keep] as MathJsonExpression);
  expect(xs.evaluate().toString()).toContain('collection-size-limit');
  expect(draws).toBe(3);
});

test('nested rows count toward the same storage limit', () => {
  const ce = new ComputeEngine();
  ce.maxCollectionSize = 4;
  const row = ['Function', ['List', ['Random'], 'i'], 'i'];
  const xs = ce.box(['Map', row, ['Range', 1, 2]] as MathJsonExpression);
  expect(xs.evaluate().toString()).toContain('collection-size-limit');
});

test('set builders stop after the first excess distinct element', () => {
  const ce = new ComputeEngine();
  ce.maxCollectionSize = 2;
  let draws = 0;
  ce.effects = { entropy: { random: () => ++draws / 16 } };
  const xs = ce.box(['Set', ['Add', 'k', ['Random']], ['Element', 'k', ['Range', 1, 5]]]);
  expect(xs.evaluate().toString()).toContain('collection-size-limit');
  expect(draws).toBe(3);
});

test('tuple wrappers do not reset the storage budget for rows', () => {
  const ce = new ComputeEngine();
  ce.maxCollectionSize = 5;
  const row = ['Function', ['Tuple', 'i', ['List', ['Random'], 'i']], 'i'];
  const xs = ce.box(['Map', row, ['Range', 1, 2]] as MathJsonExpression);
  expect(xs.evaluate().toString()).toContain('collection-size-limit');
});

test('mapping entries to repeated values keeps each occurrence', () => {
  const ce = new ComputeEngine();
  executeEpsil(ce, counter);
  const value = executeEpsil(ce, 'map(e => do { bump(0); 7 }, {a:1, b:2, d:3})');
  expect(value.value.toString()).toBe('[7,7,7]');
  expect(ce.expr('c').evaluate().re).toBe(3);
});

test.each([50, 200])('a broadcast keeps its %i source values', (size) => {
  const ce = new ComputeEngine();
  const list = (n: number) =>
    ce.function('List', Array(size).fill(ce.number([n, 3])));
  ce.assign('L', list(1));
  const calculation = ce.box(['Add', 'L', 1]);
  const result = calculation.evaluate();
  ce.assign('L', list(2));
  expect(result.at(1)?.toString()).toBe('4/3');
  expect(calculation.evaluate().at(1)?.toString()).toBe('5/3');
});
