import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';
import { epsilValueText } from '../../src/cli/format';

//
// CE-3903: whether a `flatMap` over an infinite source is empty is not known,
// because each call of its function can give `[]`. The preview of an Epsil
// program reads its first elements, and a long run of empty results stops
// the walk: the collection is then printed as written.
//

function run(source: string): { printed: string[]; value: string } {
  const ce = new ComputeEngine();
  const printed: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void printed.push(line),
      readLine: () => undefined,
    },
  };
  const { value } = executeEpsil(ce, source);
  return { printed, value: epsilValueText(value) };
}

function prefix(cell: (i: number) => number | string, count = 100) {
  return '[' + Array.from({ length: count }, (_, i) => cell(i)).join(',') + ',...]';
}

const INFINITE = ['Range', 1, { num: '+Infinity' }];

describe('CE-3903: PREVIEW OF A FLATMAP OVER AN INFINITE SOURCE', () => {
  test('the witness', () => {
    expect(
      run('print(flatMap(1..oo, k => [take(filter(1..oo, x => x > 2000), 3)]))')
    ).toEqual({
      printed: [
        '[' + Array(100).fill('[2001,2002,2003]').join(',') + ',...]',
      ],
      value: 'nothing',
    });
  });

  test('the same program over a finite source', () => {
    expect(
      run(
        'print(flatMap([1, 2], k => [take(filter(1..oo, x => x > 2000), 3)]))'
      ).printed
    ).toEqual(['[[2001,2002,2003],[2001,2002,2003]]']);
  });

  const increasing = (i: number) => i + 1;
  test.each([
    ['flatMap(1..oo, k => [k, -k])', (i: number) => (i % 2 ? -1 : 1) * (1 + Math.floor(i / 2))],
    ['flatMap(1..oo, k => k)', increasing],
    ['flatMap(1..oo, k => 1..oo)', increasing],
    ['map(x => x + 1, flatMap(1..oo, k => [k, k]))', (i: number) => 2 + Math.floor(i / 2)],
    ['drop(flatMap(1..oo, k => [k]), 1)', (i: number) => i + 2],
  ] as const)('%s', (source, cell) => {
    expect(run(`print(${source})`).printed).toEqual([prefix(cell)]);
    // A bare result keeps the shorter CLI preview.
    expect(run(source).value).toBe(prefix(cell, 5));
  });

  test('a run of empty results shorter than the bound', () => {
    expect(
      run('print(flatMap(1..oo, k => if k > 900 { [k] } else { [] }))').printed
    ).toEqual([prefix((i) => 901 + i)]);
  });

  test.each([
    ['flatMap(1..oo, k => [])', 'FlatMap(1..oo, (k) => [])'],
    [
      'flatMap(1..oo, k => flatMap(1..oo, j => []))',
      'FlatMap(1..oo, (k) => FlatMap(1..oo, (j) => []))',
    ],
    ['drop(flatMap(1..oo, k => []), 1)', 'Drop(FlatMap(1..oo, (k) => []), 1)'],
    // Two elements, then no other one: the preview does not say `...`.
    [
      'flatMap(1..oo, k => if k < 3 { [k] } else { [] })',
      'FlatMap(1..oo, (k) => If(k < 3, {[k]}, {[]}))',
    ],
  ])('an endless run of empty results: %s', (source, expected) => {
    expect(run(`print(${source})`)).toEqual({
      printed: [expected],
      value: 'nothing',
    });
  });

  test('an inner walk that the bound stops ends the preview', () => {
    const ce = new ComputeEngine();
    let calls = 0;
    ce.declare('probe', {
      signature: '(integer) -> boolean',
      evaluate: ([x], { engine }) => {
        calls += 1;
        return x.re > 2000 ? engine.True : engine.False;
      },
    });
    const { value } = executeEpsil(
      ce,
      'flatMap(1..oo, k => take(filter(1..oo, x => probe(x)), 3))'
    );
    expect(epsilValueText(value)).toMatch(/^FlatMap\(/);
    // One inner walk of 1024 rejected elements for each preview, not one for
    // each of 1024 elements of the source.
    expect(calls).toBeGreaterThan(0);
    expect(calls).toBeLessThan(20_000);
  });

  test('a run with no end in a chunkBy', () => {
    expect(run('print(chunkBy(1..oo, x => 1))').printed).toEqual([
      'ChunkBy(1..oo, (x) => 1)',
    ]);
    expect(
      run('print(flatMap(1..oo, k => chunkBy(1..oo, x => 1)))').printed
    ).toEqual(['FlatMap(1..oo, (k) => ChunkBy(1..oo, (x) => 1))']);
    expect(run('print(chunkBy(1..oo, x => floor(x / 2)))').printed).toEqual([
      prefix((i) => i === 0 ? '[1]' : '[' + 2 * i + ',' + (2 * i + 1) + ']'),
    ]);
  });

  test('the bound applies only to the preview of an infinite source', () => {
    const sparse = 'k => if k > 2000 { [k] } else { [] }';
    expect(run(`print(first(flatMap(1..oo, ${sparse})))`).printed).toEqual([
      '2001',
    ]);
    expect(
      run(`print(join(flatMap(1..3000, ${sparse}), 1..oo))`).printed
    ).toEqual([prefix((i) => 2001 + i)]);
    // On an engine with an iteration limit too.
    expect(
      new ComputeEngine()
        .box([
          'First',
          [
            'FlatMap',
            INFINITE,
            [
              'Function',
              ['If', ['Greater', 'k', 2000], ['List', 'k'], ['List']],
              'k',
            ],
          ],
        ] as any)
        .evaluate()
        .toString()
    ).toBe('2001');
  });

  test('the asynchronous route', async () => {
    const ce = new ComputeEngine();
    ce.iterationLimit = 0;
    const preview = async (body: unknown) => {
      const value = await ce
        .box(['FlatMap', INFINITE, ['Function', body, 'k']] as any)
        .evaluateAsync({ materialization: 3 });
      return value.toString();
    };
    expect(await preview(['List', 'k', 0])).toBe('[1,0,2,...]');
    expect(await preview(['List'])).toBe('FlatMap(Range(1, +oo), (k) => [])');
  });
});
