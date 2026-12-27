import { ComputeEngine } from '../../../src/compute-engine.js';
import type { Expression } from '../../../src/compute-engine/global-types.js';
import type { MathJsonExpression } from '../../../src/math-json/types.js';

const sample: MathJsonExpression = [
  'Map',
  ['Function', ['Random'], 'k'],
  ['Range', 1, 2],
];
const sum: MathJsonExpression = ['Sum', 'L'];
const cells: MathJsonExpression = ['Add', ['At', 'L', 1], ['At', 'L', 2]];

function engine() {
  const ce = new ComputeEngine();
  let count = 0;
  ce.effects = { entropy: { random: () => ++count / 16 } };
  return { ce, draws: () => count };
}

const routes: [string, (e: Expression) => Expression | Promise<Expression>][] = [
  ['evaluate', (e) => e.evaluate()],
  ['N', (e) => e.N()],
  ['evaluateAsync', (e) => e.evaluateAsync()],
  ['numeric async', (e) => e.evaluateAsync({ numericApproximation: true })],
];

describe.each(routes)('CE-5205: readers of the same map under %s', (_, read) => {
  test.each([
    ['sum first', sum, cells],
    ['positions first', cells, sum],
  ] as const)('%s', async (_, a, b) => {
    const { ce, draws } = engine();
    ce.assign('L', ce.box(sample));
    const result = await read(ce.box(['List', a, b]));
    expect(result.toString()).toBe('[0.1875,0.1875]');
    expect(draws()).toBe(2);
  });

  test('first and last account for the whole sum', async () => {
    const { ce, draws } = engine();
    ce.assign('L', ce.box(sample));
    const total = ce.box([
      'Subtract',
      sum,
      ['Add', ['First', 'L'], ['Last', 'L']],
    ]);
    expect((await read(total)).isSame(0)).toBe(true);
    expect(draws()).toBe(2);
  });

  test('two independent calls draw two samples', async () => {
    const { ce, draws } = engine();
    const two = ce.box(['List', ['Sum', sample], ['Sum', sample]]);
    expect((await read(two)).toString()).toBe('[0.1875,0.4375]');
    expect(draws()).toBe(4);
  });
});

test.each([true, false])('map fusion, numeric first = %s', (first) => {
  const { ce, draws } = engine();
  const map = ce.box([
    'Map',
    ['Function', ['Add', ['Random'], 'k'], 'k'],
    ['Range', 1, 2],
  ]);
  const numeric = map.N();
  const values = (x: Expression) => [...x.each()].map((v) => v.re);
  expect(values(first ? numeric : map)).toEqual([1.0625, 2.125]);
  expect(values(first ? map : numeric)).toEqual([1.0625, 2.125]);
  expect(draws()).toBe(2);
});

test('only a write to a dependency starts another sample', () => {
  const { ce, draws } = engine();
  ce.assign('c', 1);
  ce.assign(
    'L',
    ce.box([
      'Map',
      ['Function', ['Add', ['Random'], 'c'], 'k'],
      ['Range', 1, 2],
    ])
  );
  const read = ce.box(['List', sum, cells]);
  expect(read.N().toString()).toBe('[2.1875,2.1875]');
  ce.assign('other', 1);
  expect(read.N().toString()).toBe('[2.1875,2.1875]');
  expect(draws()).toBe(2);
  ce.assign('c', 2);
  expect(read.N().toString()).toBe('[4.4375,4.4375]');
  expect(draws()).toBe(4);
});

test('a numeric view is lazy and draws from the frame of the first walk', () => {
  const { ce, draws } = engine();
  const view = ce.box(sample);
  const numeric = view.N();
  expect(view.N()).toBe(numeric);
  expect(numeric.N()).toBe(numeric);
  expect(draws()).toBe(0);
  const outside = ce.box(['ListFrom', ['WithRandomSeed', 1, sample]]);
  expect(outside.N().toString()).toBe('[0.0625,0.125]');
  expect(draws()).toBe(2);
});

test('a nested seed consumes two draws and preserves the enclosing stream', () => {
  const { ce, draws } = engine();
  ce.assign('L', ce.box(sample));
  const result = ce.box([
    'WithRandomSeed',
    42,
    [
      'List',
      ['Random'],
      ['WithRandomSeed', 1, ['List', sum, cells, ['Random']]],
      ['Random'],
    ],
  ]);
  // Compare both streams against draws without a collection.
  const firstThree = (seed: number) => [
    ...ce.box([
      'WithRandomSeed',
      seed,
      ['List', ['Random'], ['Random'], ['Random']],
    ]).N().each(),
  ];
  const [a, b] = firstThree(42);
  const [x, y, z] = firstThree(1);
  const total = x.add(y);
  const expected = ce.function('List', [
    a,
    ce.function('List', [total, total, z]),
    b,
  ]);
  expect(result.N().toString()).toBe(expected.toString());
  expect(draws()).toBe(0);
});

test('an impure callback returns a formula at the requested precision', () => {
  const { ce, draws } = engine();
  ce.precision = 40;
  const map = ce.box([
    'Map',
    ['Function', ['Block', ['Random'], ['Add', 'x', ['Rational', 1, 3]]], 'k'],
    ['Range', 1, 2],
  ]);
  const rounded = 'x + 0.' + '3'.repeat(40);
  expect([...map.N().each()].map((v) => v.toString())).toEqual([
    rounded,
    rounded,
  ]);
  expect(draws()).toBe(2);
});

test('a numeric reader leaves the exact sample available', () => {
  const { ce, draws } = engine();
  ce.precision = 40;
  const map = ce.box([
    'Map',
    ['Function', ['Block', ['Random'], ['Rational', 1, 3]], 'k'],
    ['Range', 1, 2],
  ]);
  expect(map.N().at(1)?.toString()).toBe('0.' + '3'.repeat(40));
  expect(map.at(1)?.toString()).toBe('1/3');
  expect(draws()).toBe(2);
});

test('changing a named callback can change the numeric route', () => {
  const { ce, draws } = engine();
  ce.assign('f', ce.box(['Function', ['Sin', 'k'], 'k']));
  ce.assign('L', ce.box(['Map', 'f', ['Range', 1, 2]]));
  expect(ce.box(sum).N().re).toBeCloseTo(Math.sin(1) + Math.sin(2));
  ce.assign('f', ce.box(['Function', ['Random'], 'k']));
  expect(ce.box(['List', sum, cells]).N().toString()).toBe('[0.1875,0.1875]');
  expect(draws()).toBe(2);
});

// CE-5195: the callback and its source must use the same precision. The
// exact and numeric evaluations of the minimum differ in their last digit.
const d: MathJsonExpression = ['d', -0.8];
const sources: [MathJsonExpression, number][] = [
  [d, 4],
  [['Take', d, 3], 3],
  [['Map', ['Function', 'q', 'q'], d], 4],
];
test.each(sources)('the impure map finds the minimum through %j', (source, n) => {
  const { ce, draws } = engine();
  const cell = (k: number): MathJsonExpression => [
    'Square',
    [
      'Subtract',
      'y',
      ['Divide', ['Add', k, ['Mod', ['Multiply', 10000, ['Sin', k]], 1]], 4],
    ],
  ];
  ce.box([
    'DefineFunction',
    'd',
    ['Function', ['List', ...[2, 3, 5, 6].map(cell)], 'y'],
  ]).evaluate();
  const found: MathJsonExpression = [
    'Which',
    ['Equal', 'w', ['Min', d]],
    1,
    'True',
    0,
  ];
  const fn: MathJsonExpression = [
    'Function',
    ['Block', ['Random'], found],
    'w',
  ];
  expect(ce.box(['Max', ['Map', fn, source]]).N().isSame(1)).toBe(true);
  expect(draws()).toBe(n);
});
