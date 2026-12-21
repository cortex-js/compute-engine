import { compile } from '../../src/compile';
import { ComputeEngine } from '../../src/compute-engine';
import { epsilCompletions } from '../../src/epsil/completion';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { epsilHover } from '../../src/epsil/hover';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';

const xs = 'let xs = [10,20,30,40,50,60]\n';
const matrix = 'let m = [[1,2,3],[4,5,6],[7,8,9]]\n';

const effectful = `let c = 0
function keep(x) scope -> boolean { c = c + 1; true }
let y = [1,2,3][keep]`;

describe('Spans in adjacent index brackets', () => {
  test.each([
    [effectful + '[..]\n(y,c)', '([1,2,3], 3)'],
    [effectful + '[..2]\n(y,c)', '([1,2], 2)'],
    [effectful + '[1..2]\n(y,c)', '([1,2], 2)'],
    [xs + 'xs[..3]', '[10,20,30]'],
    [xs + 'xs[4..]', '[40,50,60]'],
    [xs + 'xs[-2..]', '[50,60]'],
    [xs + 'xs[..-2]', '[10,20,30,40,50]'],
    [xs + 'xs[2..6 by 2]', '[20,40,60]'],
    [xs + 'xs[2..-1 by 1]', '[20,30,40,50,60]'],
    [xs + 'xs[-1..-3 by -1]', '[60,50,40]'],
    [xs + 'xs[..1 by -1]', '[60,50,40,30,20,10]'],
    [xs + 'xs[5..7 by 1]', '[50,60,NaN]'],
    [xs + 'xs[-8..1 by 1]', '[NaN,NaN,10]'],
    [xs + 'xs[3..1 by 1]', '[]'],
    [xs + 'xs[1..3 by -1]', '[]'],
    [xs + 'let by = 4\nxs[1.. by - 1]', '[10,20,30]'],
    [xs + 'let by = 4\nxs[1..by - 1]', '[10,20,30]'],
    [xs + 'let by = 4\nxs[.. by -1]', '[10,20,30]'],
    [xs + 'let by = 2\nxs[..5 by by]', '[10,30,50]'],
    [xs + 'let step = 2\nxs[..(step + 3) by step]', '[10,30,50]'],
    [matrix + 'm[.., 2]', '[2,5,8]'],
    [matrix + 'm[..][2]', '[4,5,6]'],
    [matrix + 'm[.., _ > 5]', '[[],[6],[7,8,9]]'],
    ['[[1,2],[3,4,5]][..,..1 by -1]', '[[2,1],[5,4,3]]'],
    ['(1..oo)[..4]', '[1,2,3,4]'],
    ['(1..oo)[2..8 by 3]', '[2,5,8]'],
    ['(10,20,30)[..2]', '[10,20]'],
    ['"banana"[..3]', '["b","a","n"]'],
    ['[][..]', '[]'],
    ['let n = 0\nfunction f() scope { n = n + 1; 1 }\nlet y = [[1,2],[3,4]][..,f()..f() by f()]\n(y,n)', '([[1],[3]], 3)'],
  ])('%s', async (source, expected) => {
    const [ast, diagnostics] = parseEpsil(source);
    expect(diagnostics).toEqual([]);
    for (const text of new Set([source, serializeEpsil(ast)])) {
      for (const run of [executeEpsil, executeEpsilAsync]) {
        const result = await run(new ComputeEngine(), text);
        expect(result.diagnostics).toEqual([]);
        expect(result.value.toString()).toBe(expected);
      }
    }
  });

  test.each([
    'xs[Range(1, 2, 1) by 2]', 'xs[(1..2) by 1]',
    'xs[1.5..]', 'xs[..1 by 0]', 'xs[1..3 by 0.5]', 'xs[..false]',
    'xs[(1..2)..]', 'xs[(2..6 by 2)]', '(1..oo)[4..]',
    '(1..oo)[..1 by -1]', 'set(1,2)[..]', '{a: 1}[..]',
  ])('reject %s', (text) => {
    expect(executeEpsil(new ComputeEngine(), text).diagnostics.some(
      (d) => d.severity === 'error'
    )).toBe(true);
  });

  test('the written stride survives formatting', () => {
    expect(serializeEpsil(parseEpsil('xs[2..-1 by 1]')[0])).toBe('xs[2..-1 by 1]');
  });

  test('complete ascending range stays empty and suggests a suffix', () => {
    const result = executeEpsil(new ComputeEngine(), xs + 'xs[2..-1]');
    expect(result.value.toString()).toBe('[]');
    expect(result.diagnostics[0].notes?.[0].message).toContain('xs[2..]');
  });

  test('by with no upper bound suggests a reverse walk', () => {
    const result = executeEpsil(new ComputeEngine(), xs + 'xs[.. by -1]');
    expect(result.diagnostics[0].notes?.[0].message).toContain('xs[..1 by -1]');
  });

  test('an undecided bound or source keeps the read symbolic', () => {
    for (const text of ['xs[..]', '[1,2][n..]', '[1,2][..2 by k]'])
      expect(executeEpsil(new ComputeEngine(), text).value.operator).toBe('At');
  });

  test('a span respects the materialization budget', () => {
    const ce = new ComputeEngine();
    ce.maxCollectionSize = 10;
    const result = executeEpsil(ce, '[1,2][..100000000]');
    expect(result.value.operator).toBe('Error');
  });

  test('a computed zero stride is refused', () => {
    const result = executeEpsil(new ComputeEngine(), 'let n = 0\n[1,2][..2 by n]');
    expect(result.value.operator).toBe('Error');
  });

  test('the compiler reads a span of a list of numbers', () => {
    const ce = new ComputeEngine();
    const read = ce.box(['At', ['List',1,2,3], ['_IndexSpan','Nothing',2,'Nothing']]);
    expect(read.evaluate().toString()).toBe('[1,2]');
    expect(compile(read, { fallback: false }).run!({})).toEqual([1, 2]);
  });

  test.each([
    ['a zero step', ['At', ['List',1,2], ['_IndexSpan','Nothing',2,0]]],
    ['a bound that is not an integer', ['At', ['List',1,2], ['_IndexSpan','Nothing',2.5,'Nothing']]],
    ['a span outside an index', ['_IndexSpan','Nothing',2,'Nothing']],
  ])('the compiler declines %s', (_, json) => {
    const read = new ComputeEngine().box(json as never);
    expect(() => compile(read, { fallback: false })).toThrow(/span/i);
  });

  test('offer the contextual stride keyword and explain its meaning', () => {
    const ce = new ComputeEngine();
    const text = 'xs[2..6 by 2]';
    const pos = text.indexOf('by');
    expect(epsilCompletions(ce, text, pos + 1).items[0]).toMatchObject({
      label: 'by', kind: 'keyword',
    });
    expect(epsilHover(ce, text, pos)?.detail).toContain('Span step');
  });
});
