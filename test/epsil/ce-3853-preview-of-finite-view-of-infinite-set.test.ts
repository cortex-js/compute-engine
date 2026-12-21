import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';
import { epsilValueText } from '../../src/cli/format';

//
// CE-3853: on an engine with no iteration limit, the preview of a lazy
// collection stops after 1024 rejected elements in a row (CE-3796). The bound
// also applied to a collection that is known to be finite
// (`take(filter(1..oo, x => x > 2000), 3)`), so `print` printed it as
// written, and the incomplete walk that the bound noted left the `Print`
// call unevaluated.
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

const TAKE = [
  'Take',
  [
    'Filter',
    ['Range', 1, { num: '+Infinity' }],
    ['Function', ['Greater', 'x', 2000], 'x'],
  ],
  3,
] as const;

describe('CE-3853: PREVIEW OF A FINITE VIEW OF AN INFINITE SET', () => {
  test('the witness', () => {
    expect(run('print(take(filter(1..oo, x => x > 2000), 3))')).toEqual({
      printed: ['[2001,2002,2003]'],
      value: 'nothing',
    });
  });

  test('a kept element after a long run of rejected ones', () => {
    expect(
      run(`let f = filter(1..oo, x => x < 7 or x > 3000)
print(take(f, 8))`).printed
    ).toEqual(['[1,2,3,4,5,6,3001,3002]']);
  });

  test('a filter of a flatMap of ranges is finite', () => {
    expect(
      run('print(filter(flatMap([1, 2, 3], x => 1..2000), k => k > 1999))')
        .printed
    ).toEqual(['[2000,2000,2000]']);
  });

  test('the value of the last line', () => {
    expect(
      run(`let t = take(filter(1..oo, x => x > 2000), 3)
t`).value
    ).toBe('[2001,2002,2003]');
  });

  test('a print whose preview the bound stops gives nothing', () => {
    expect(
      run('print(join(take(filter(1..oo, x => x > 2000), 3), 1..oo))')
    ).toEqual({
      printed: ['Join(Take(Filter(1..oo, (x) => 2000 < x), 3), 1..oo)'],
      value: 'nothing',
    });
    expect(run('[print(take(filter(1..oo, x => x > 2000), 3)), 2]')).toEqual({
      printed: ['[2001,2002,2003]'],
      value: '[nothing,2]',
    });
  });

  test('a finite view in an element of the preview of an infinite one', () => {
    expect(
      run('print(map(k => take(filter(1..oo, x => x > 2000), 3), 1..oo))')
        .printed
    ).toEqual([
      '[[2001,2002,2003],[2001,2002,2003],[2001,2002,2003],[2001,2002,2003],[2001,2002,2003],...]',
    ]);
  });

  test('an infinite filter keeps the bound', () => {
    expect(run('print(filter(1..oo, x => x > 2000))').printed).toEqual([
      'Filter(1..oo, (x) => 2000 < x)',
    ]);
  });

  test('a full materialization with no iteration limit', () => {
    for (const limit of [0, 1e9]) {
      const ce = new ComputeEngine();
      ce.iterationLimit = limit;
      expect(
        ce
          .box(TAKE as any)
          .evaluate({ materialization: true })
          .toString()
      ).toBe('[2001,2002,2003]');
    }
  });

  test('the asynchronous route', async () => {
    const ce = new ComputeEngine();
    ce.iterationLimit = 0;
    const value = await ce
      .box(TAKE as any)
      .evaluateAsync({ materialization: true });
    expect(value.toString()).toBe('[2001,2002,2003]');
  });
});
