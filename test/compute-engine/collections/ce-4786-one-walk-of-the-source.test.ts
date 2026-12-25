import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil';

//
// CE-4786. A view that reads several elements of its source reads them from
// one walk when a read of one position walks the source from its start. The
// callbacks below count their calls and use the count in their result, so two
// walks of the same source give different elements.
//

function run(source: string): { value: string; calls: string } {
  const ce = new ComputeEngine();
  const { value } = executeEpsil(ce, `let n = 0\n${source}`);
  return { value: String(value), calls: String(ce.box('n').value) };
}

const FOLD = '(a, x) => do { n = n + 1; a + n }';
const SCAN = `scan([1, 2, 3, 4, 5], ${FOLD}, 0)`;

const SOURCES: Record<string, string> = {
  'Scan': SCAN,
  'ChunkBy': 'chunkBy([1, 2, 3, 4, 5], x => do { n = n + 1; floor(n / 3) })',
  'Filter': 'filter([1, 2, 3, 4, 5, 6], x => do { n = n + 1; n != 2 })',
  'TakeWhile': 'takeWhile([1, 2, 3, 4, 5], x => do { n = n + 1; n < 5 })',
  'Iterate': 'take(iterate(x => do { n = n + 1; x + n }, 1), 5)',
  'a Map of a Scan': `map(x => 10 * x, ${SCAN})`,
  'a Join with a Scan': `join([0], ${SCAN})`,
  'a Zip with a Scan': `zip(${SCAN}, [1, 2, 3, 4, 5])`,
  'a Rest of a Scan': `rest(${SCAN})`,
};

const VIEWS: Record<string, (x: string) => string> = {
  'Take': (x) => `take(${x}, 3)`,
  'Take from the end': (x) => `take(${x}, -2)`,
  'Drop': (x) => `drop(${x}, 1)`,
  'Drop from the end': (x) => `drop(${x}, -1)`,
  'Rest': (x) => `rest(${x})`,
  'Most': (x) => `most(${x})`,
  'Slice': (x) => `slice(${x}, 2, 3)`,
  'Slice from the end': (x) => `slice(${x}, -2, -1)`,
  'Reverse': (x) => `reverse(${x})`,
  'RotateLeft': (x) => `rotateLeft(${x}, 1)`,
  'RotateRight': (x) => `rotateRight(${x}, 1)`,
  'Insert': (x) => `insert(${x}, 1, 7)`,
  'DeleteAt': (x) => `deleteAt(${x}, 1)`,
  'ReplaceAt': (x) => `replaceAt(${x}, 1, 7)`,
  'SlidingWindow': (x) => `slidingWindow(${x}, 2)`,
  'Partition': (x) => `partition(${x}, 2)`,
  'Cycle': (x) => `take(cycle(${x}), 12)`,
};

describe('CE-4786: A VIEW READS ITS SOURCE WITH ONE WALK', () => {
  test.each(Object.keys(SOURCES))('the views over %s', (name) => {
    const source = SOURCES[name];
    const list = run(`listFrom(${source})`).value;
    const wrong: string[] = [];
    for (const [view, make] of Object.entries(VIEWS)) {
      const actual = run(`listFrom(${make(source)})`).value;
      const expected = run(`listFrom(${make(list)})`).value;
      if (actual !== expected) wrong.push(`${view}: ${actual} ≠ ${expected}`);
    }
    expect(wrong).toEqual([]);
  });

  test('a view that reads from the start stops the walk', () => {
    expect(run(`take(${SCAN}, 3)`)).toEqual({ value: '[1,3,6]', calls: '3' });
    expect(run(`listFrom(rest(${SCAN}))`)).toEqual({
      value: '[3,6,10,15]',
      calls: '5',
    });
    expect(run(`listFrom(slice(${SCAN}, 2, 3))`)).toEqual({
      value: '[3,6]',
      calls: '3',
    });
    expect(run(`take(cycle(${SCAN}), 3)`).calls).toBe('3');
  });

  test('an endless source', () => {
    expect(run(`take(scan(1..oo, ${FOLD}, 0), 4)`)).toEqual({
      value: '[1,3,6,10]',
      calls: '4',
    });
    expect(run(`take(cycle(scan(1..oo, ${FOLD}, 0)), 4)`)).toEqual({
      value: '[1,3,6,10]',
      calls: '4',
    });
  });

  test('a cycle keeps a source that can end over an endless one', () => {
    const source = 'takeWhile(1..oo, x => do { n = n + 1; n < 4 })';
    expect(run(`take(cycle(${source}), 6)`)).toEqual({
      value: '[1,2,3,1,2,3]',
      calls: '4',
    });
  });

  test('a view of a long scan applies its reducer once for each element', () => {
    // A read by position folds the source from its start: 500,500 calls.
    const views = ['rest(X)', 'take(X, 1000)', 'reverse(X)', 'slice(X, 1, -1)'];
    for (const view of views) {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('Step', {
        signature: '(number, number) -> number',
        evaluate: ([a, x]) => {
          calls += 1;
          return ce.number(a.re + x.re);
        },
      });
      const source = 'scan(1..1000, (a, x) => Step(a, x), 0)';
      executeEpsil(ce, `sum(${view.replace('X', source)})`);
      expect([view, calls]).toEqual([view, 1000]);
    }
  });

  test('a scan longer than the largest list is read by position', () => {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 20;
    const { value } = executeEpsil(
      ce,
      'take(reverse(scan(1..30, (a, x) => a + 1, 0)), 3)'
    );
    expect(String(value)).toBe('[30,29,28]');
  });

  test('a cycle longer than the largest list walks its source again', () => {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 4;
    const { value } = executeEpsil(
      ce,
      'sum(take(cycle(scan(1..5, (a, x) => a + 1, 0)), 12))'
    );
    expect(String(value)).toBe('33');
  });

  test('a view with a known window does not list a long scan', () => {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 4;
    const results = [
      `take(${SCAN}, -1)`,
      `take(drop(${SCAN}, -1), 3)`,
      `take(slice(${SCAN}, 2, -1), 2)`,
      `take(most(${SCAN}), 3)`,
      `take(insert(${SCAN}, 1, 7), 3)`,
      `take(slice(scan(1..oo, ${FOLD}, 0), 1, -1), 3)`,
      `take(most(scan(1..oo, ${FOLD}, 0)), 3)`,
    ].map((source) => {
      const { value } = executeEpsil(ce, `let n = 0\n${source}`);
      return [String(value), String(ce.box('n').value)];
    });
    expect(results).toEqual([
      ['[15]', '5'],
      ['[1,3,6]', '3'],
      ['[3,6]', '3'],
      ['[1,3,6]', '3'],
      // `Insert` lists a short source when it is evaluated.
      ['[7,1,3]', '5'],
      ['[1,3,6]', '3'],
      ['[1,3,6]', '3'],
    ]);
  });

  test('the length of a view that reads in order does not apply the reducer', () => {
    for (const view of ['most(X)', 'rest(X)', 'drop(X, -1)', 'slice(X, 2, -1)'])
      expect([view, run(`length(${view.replace('X', SCAN)})`)]).toEqual([
        view,
        { value: '4', calls: '0' },
      ]);
  });

  test('an index outside a scan leaves the read unevaluated', () => {
    const ce = new ComputeEngine();
    const scan = ['Scan', ['List', 1, 2, 3], 'Add', 0];
    for (const view of [
      ['Insert', scan, 9, 7],
      ['DeleteAt', scan, 9],
      ['ReplaceAt', scan, 9, 7],
    ])
      expect(ce.box(['First', view] as any).evaluate().operator).toBe('First');
  });

  test('a chain of views reads the facets of its source once', () => {
    // The time doubled at each level: 18 levels took 15 s.
    for (const view of ['drop(X, -1)', 'most(X)', 'reverse(X)']) {
      let source = `scan(1..60, ${FOLD}, 0)`;
      for (let i = 0; i < 24; i++) source = view.replace('X', () => source);
      const start = Date.now();
      expect(run(`length(${source})`).value).toBe(
        view === 'reverse(X)' ? '60' : '36'
      );
      expect(Date.now() - start).toBeLessThan(5000);
    }
  });

  test('a view of the host with a library name keeps its count', () => {
    const ce = new ComputeEngine();
    let walked = 0;
    ce.declare('Zip', {
      signature: '(any, any) -> indexed_collection<integer>',
      collection: {
        isLazy: () => true,
        count: () => 20000,
        at: (_, i) => ce.number(i as number),
        iterator: () => {
          let i = 0;
          return {
            next: () => {
              walked += 1;
              i += 1;
              return i > 20000
                ? { value: undefined, done: true }
                : { value: ce.number(i), done: false };
            },
          };
        },
      },
    });
    const { value } = executeEpsil(
      ce,
      'let n = 0\nlength(most(Zip(1..3, filter(1..3, x => do { n = n + 1; true }))))'
    );
    expect([String(value), walked]).toEqual(['19999', 0]);
  });

  test('the count of a window does not walk its source once more', () => {
    const source = 'takeWhile([1, 2, 3, 4, 5], x => do { n = n + 1; n < 4 })';
    expect(run(`listFrom(slidingWindow(${source}, 2))`)).toEqual({
      value: '[[1,2],[2,3]]',
      calls: '4',
    });
    expect(run(`listFrom(partition(${source}, 2))`)).toEqual({
      value: '[[1,2],[3]]',
      calls: '4',
    });
  });
});

describe('THE COUNT OF A VIEW OVER A FAILED CELL', () => {
  // The count of these views does not depend on the value of the cell.
  test.each([
    [['Slice', 'X', 1, 2], 2],
    [['RotateLeft', 'X', 1], 3],
    [['RotateRight', 'X', 1], 3],
    [['Insert', 'X', 1, 7], 4],
    [['DeleteAt', 'X', 1], 2],
    [['ReplaceAt', 'X', 1, 7], 3],
    [['Reverse', 'X'], 3],
  ])('Length(%j)', (view, count) => {
    const ce = new ComputeEngine();
    const cells = ['List', 1, ['Error', "'bad'"], 3];
    const x = (view as unknown[]).map((op) => (op === 'X' ? cells : op));
    const length = ce.box(['Length', x] as any);
    expect(length.evaluate().re).toBe(count);
    // An endless view of another source makes some of them
    // `integer | signed_infinity`. The type was `unknown`.
    expect(length.type.matches('number')).toBe(true);
  });
});
