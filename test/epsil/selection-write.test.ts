import { compile } from '../../src/compile';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync, parseEpsil, serializeEpsil } from '../../src/epsil';

const xs = 'let xs = [1,2,3]\n';
const matrix = 'let m = [[1,2,3],[4,5,6],[7,8,9]]\n';
const negatives = 'let xs = [3,-1,4,-1,5,-9]\n';

describe('Writes through selections', () => {
  test.each([
    [negatives + 'xs[_ < 0] = 0\nxs', '[3,0,4,0,5,0]'],
    [negatives + 'xs[_ < 0] += 10\nxs', '[3,9,4,9,5,1]'],
    [negatives + 'xs[_ < 0] = 0\nxs[[1,3,5]] = [10,20,30]\nxs', '[10,0,20,0,30,0]'],
    [matrix + 'm[..,2] = 0\nm', '[[1,0,3],[4,0,6],[7,0,9]]'],
    [matrix + 'm[1..2,1..2] = [[1,0],[0,1]]\nm', '[[1,0,3],[0,1,6],[7,8,9]]'],
    [matrix + 'm[2][[1,3]] = [6,4]\nm', '[[1,2,3],[6,5,4],[7,8,9]]'],
    [matrix + 'm[..,_ > 4] = [[],[0,0],[1,2,3]]\nm', '[[1,2,3],[4,0,0],[1,2,3]]'],
    [xs + 'xs[[]] = []\nxs', '[1,2,3]'],
    [xs + 'xs[_ > 10] = 1\nxs', '[1,2,3]'],
    [xs + 'xs[[1,2]] = xs[[2,1]]\nxs', '[2,1,3]'],
    [xs + 'xs[set(1,3)] = 4\nxs', '[4,2,4]'],
    [xs + 'xs[[true,false]] -= 1\nxs', '[0,2,3]'],
    [xs + 'xs[[true,false,true,true]] += [1,2]\nxs', '[2,2,5]'],
    [xs + 'xs[..1 by -1] += [1,2,3]\nxs', '[4,4,4]'],
    [xs + 'xs[-2..] = 1\nxs', '[1,1,1]'],
    [xs + 'xs[[-1,1]] = [10,20]\nxs', '[20,2,10]'],
    [xs + 'let original = xs\nxs[isPrime] = 0\noriginal', '[1,2,3]'],
    ['replaceAt([1,2,3],[1,3],9)', '[9,2,9]'],
    ['replaceAt([1,2,3],x => x > 1,0)', '[1,0,0]'],
    [xs + 'let c = 0\nxs[x => do {c += 1; x > 1}] += do {c += 10; 1}\n(xs,c)', '([1,3,4], 13)'],
    [xs + 'let c = 0\nxs[do {c += 1; [1,3]}] = do {c += 1; c}\n(xs,c)', '([2,2,2], 2)'],
    ['let xs = [0,0,0,0,0,0,0,0,0,0,0]\nparallel for i in 1..10 {xs[[i,i+1]] += [1,1]}\nxs', '[1,2,2,2,2,2,2,2,2,2,1]'],
    [xs + 'parallel for i in 1..2 {xs[[true,false,true]] -= 1}\nxs', '[-1,2,1]'],
    ['function f() {let xs = [1,2,3];parallel for i in 1..2 {xs[[i,i+1]] += 1};xs}\nf()', '[2,4,4]'],
    [xs + 'parallel for i in 1..2 {xs[i..] += i}\nxs', '[2,5,6]'],
  ])('%s', async (source, expected) => {
    const [tree, errors] = parseEpsil(source);
    expect(errors).toEqual([]);
    for (const input of new Set([source, serializeEpsil(tree)])) {
      for (const run of [executeEpsil, executeEpsilAsync]) {
        const r = await run(new ComputeEngine(), input);
        expect([input, r.diagnostics.map(d => d.message)]).toEqual([input, []]);
        expect(r.value.toString()).toBe(expected);
      }
    }
  });

  test.each([
    'xs[[1,-3]] = 4', 'xs[[1,1]] += 5', 'xs[[1,4]] = 0',
    'xs[0..2] = 0', 'xs[[]] = [1]', 'xs[[1,2]] = [8]',
    'xs[[1,2]] += [1,"oops"]', 'xs[[1,3]] = [1, "oops"]',
    'xs[by(_)] = 0', 'xs[["a","b"]] = 0',
    'parallel for i in 1..1 {xs[[1,2]] += [1,"a"]}',
    'parallel for i in 1..1 {xs[[1,2]] += [1,[1,2]]}',
    'parallel for i in 1..2 {xs[[i,i]] += [1,1]}',
    'parallel for i in 1..2 {xs[[i,i+1]] += [1]}',
  ])('no partial write on %s', async s => {
    for (const run of [executeEpsil, executeEpsilAsync]) {
      const r = await run(new ComputeEngine(), xs + s + '\nxs');
      expect(r.diagnostics.some(d => d.severity === 'error')).toBe(true);
      expect(r.value.toString()).toBe('[1,2,3]');
    }
  });

  test.each([
    'xs[abs] = 1', 'let empty = []\nempty[abs] = 1',
    'xs[_>0][1] = 0', 'xs[..][2] = 0', 'let s = "ab"\ns[[1,2]] = "x"',
    'let p = (1,2)\np[[1,2]] = 0', 'let rows = [[1],[2]]\nlet ix = [1,2]\nrows[ix][1] = 0',
  ])('static refusal of %s', s => {
    const r = executeEpsil(new ComputeEngine(), xs + s);
    expect(r.diagnostics.some(d => d.severity === 'error' && d.message[0] !== 'runtime-error')).toBe(true);
  });

  test.each(['_ > 1','set(1)','isPrime'])('parallel selection reads the accumulator %s', p => {
    const r = executeEpsil(new ComputeEngine(), xs + 'parallel for i in 1..2 {xs[' + p + '] += 1}\nxs');
    expect(r.diagnostics.map(d => d.message[0])).toContain('parallel-accumulator-read');
    expect(r.value.toString()).toBe('[1,2,3]');
  });

  test('a shadowing declaration writes its own binding', () => {
    const r = executeEpsil(new ComputeEngine(), xs +
      'xs[[1]] = do {let xs = 2; xs = xs + 2; xs}\nxs');
    expect(r.diagnostics.map(d => d.message[0])).not.toContain('selection-write');
    expect(r.value.toString()).toBe('[4,2,3]');
  });

  test('a loop variable shadows the target inside the loop', () => {
    const r = executeEpsil(new ComputeEngine(), xs +
      'xs[[1]] = do {for xs in 1..2 {xs = 3}; 4}\nxs');
    expect(r.diagnostics.map(d => d.message[0])).not.toContain('selection-write');
    expect(r.value.toString()).toBe('[4,2,3]');
  });

  test('validate the accumulator type before any parallel contribution', async () => {
    for (const run of [executeEpsil, executeEpsilAsync]) {
      const r = await run(new ComputeEngine(),
        'let xs: list<integer> = [0,0,0]\nparallel for i in 1..2 {xs[[1,2]] += [1,0.5]}\nxs');
      expect(r.diagnostics.some(d => d.severity === 'error')).toBe(true);
      expect(r.value.toString()).toBe('[0,0,0]');
    }
  });

  test('ReplaceAt widens the element type for scalar and shaped values', () => {
    const ce = new ComputeEngine();
    for (const value of [ce.string('a'), ce.box(['List', {str:'a'}, {str:'b'}])]) {
      const update = ce.box(['ReplaceAt', ['List',1,2,3], ['List',1,2], value]);
      expect(update.type.toString()).toBe('list<integer | string>');
      expect(update.evaluate().type.toString()).toBe(update.type.toString());
    }
  });

  test('a selection that needs the interpreter declines compilation', () => {
    const ce = new ComputeEngine();
    const update = ce.box(['ReplaceAt', ['List',1,2,3], ['List',1,3], 9]);
    expect(update.evaluate().toString()).toBe('[9,2,9]');
    expect(() => compile(update, { fallback: false })).toThrow();
  });

  test('parallel replacement is an outer write', () => {
    const r = executeEpsil(new ComputeEngine(), xs + 'parallel for i in 1..2 {xs[[i,i+1]] = 1}');
    expect(r.diagnostics.map(d => d.message[0])).toContain('parallel-outer-write');
  });

  test.each(['xs = xs', 'xs[3] = 8'])('conflicting write stands: %s', write => {
    const r = executeEpsil(new ComputeEngine(), xs + 'xs[[1,2]] = do {' + write + '; 4}\nxs');
    expect(r.diagnostics.map(d => d.message[0])).toContain('selection-write');
    expect(r.value.toString()).toBe(write === 'xs = xs' ? '[1,2,3]' : '[1,2,8]');
  });

  test.each(['replaceAt([1,2,3], Keep, 8)', xs + 'xs[Keep] = 8\nxs'])('await the predicate of %s', async input => {
    const ce = new ComputeEngine();
    const calls: number[] = [];
    ce.declare('Keep', {
      signature: '(number) -> boolean',
      evaluateAsync: async ([n]) => { calls.push(n.re); return n.re === 2 ? ce.True : ce.False; },
    });
    const r = await executeEpsilAsync(ce, input);
    expect(r.value.toString()).toBe('[1,8,3]');
    expect(calls).toEqual([1,2,3]);
  });

  test('a host write during a suspended assignment stands', async () => {
    const ce = new ComputeEngine();
    ce.assign('data', ce.box(['List',1,2,3]));
    let resume!: () => void;
    let entered!: () => void;
    const blocked = new Promise<void>(resolve => { entered = resolve; });
    const resumeAt = new Promise<void>(resolve => { resume = resolve; });
    ce.declare('PauseWrite', {
      signature: '() -> integer',
      evaluateAsync: async () => { entered(); await resumeAt; return ce.number(9); },
    });
    const job = executeEpsilAsync(ce, 'data[[1,2]] = PauseWrite()\ndata');
    await blocked;
    ce.assign('data', ce.box(['List',1,2,8]));
    resume();
    const r = await job;
    expect(r.value.toString()).toBe('[1,2,8]');
    expect(r.diagnostics.some(d => d.severity === 'error')).toBe(true);
  });
});
