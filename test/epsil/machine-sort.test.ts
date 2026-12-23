import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { machineTensors } from '../../src/epsil/machine-tensors.js';

function prepare(source: string) {
  const result = compileEpsil(source, {
    structured: true,
    inputs: source.includes('offset') ? { offset: 'real' } : {},
    inspectSelection: true,
  });
  if (result.kind !== 'compiled') throw Error(result.message);
  const selection = result.program.selection!;
  const sorts = selection.entries.filter((entry) => entry.name === 'Sort');
  return { sorts, selection, link: result.program.link() };
}

test('one unit keeps distinct implementations and reuses compatible slots', () => {
  const source = '[sort([10,2,2,-1]),sort("cba"),sort([2.5,1.25]),sort([3,1],x=>-x)]';
  const { sorts, selection, link } = prepare(source);
  expect(sorts.map((s) => [s.implementation, s.slot])).toEqual([
    ['Sort.numeric', 0],
    ['Sort', 1],
    ['Sort.numeric', 0],
    ['Sort', 1],
  ]);
  expect(selection.tensors).toEqual(['Sort.numeric']);
  const expected = [[-1, 2, 2, 10], 'abc', [1.25, 2.5], [3, 1]];
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const reference = executeEpsil(ce, source, { mode: 'interpret' });
  expect(reference.diagnostics).toEqual([]);
  expect(reference.value.toString()).toBe(JSON.stringify(expected));
  expect(link.run()).toEqual(expected);
  expect(link.run()).toEqual(expected);
});

test('a generic slot first cannot intercept a later numeric call', () => {
  const { sorts, link } = prepare('[sort("ba"),sort([offset,1,offset,-2])]');
  expect(sorts.map((s) => [s.implementation, s.slot])).toEqual([
    ['Sort', 0],
    ['Sort.numeric', 1],
  ]);
  expect(link.run({ offset: 3 })).toEqual(['ab', [-2, 1, 3, 3]]);
  expect(link.run({ offset: -4 })).toEqual(['ab', [-4, -4, -2, 1]]);
});

test.each(['integer', 'real'])('declared list<%s> and empty input', (type) => {
  const { sorts, link } = prepare(
    `function ordered(xs:list<${type}>){sort(xs)}\n[ordered([]),ordered([3,1,2])]`
  );
  expect(sorts).toMatchObject([{ implementation: 'Sort.numeric' }]);
  expect(link.run()).toEqual([[], [1, 2, 3]]);
});

test('numeric copies preserve aliases across indexed writes and replay', () => {
  const { sorts, link } = prepare(
    'let xs=[3,1,2]\nlet a=sort(xs)\na[1]=99\n[xs,a,sort(xs)]'
  );
  expect(sorts.map((s) => s.implementation)).toEqual(['Sort.numeric', 'Sort.numeric']);
  const expected = [[3, 1, 2], [99, 2, 3], [1, 2, 3]];
  const first = link.run() as number[][];
  expect(first).toEqual(expected);
  first[2][0] = -1;
  expect(link.run()).toEqual(expected);
});

test('shared kernel is stable with NaNs, infinities and signed zero', () => {
  const engine = jest.fn(() => new ComputeEngine({ precision: 'machine' }));
  const kernel = machineTensors(engine, new Set(['Sort.numeric']))['Sort.numeric'];
  expect(engine).not.toHaveBeenCalled();
  const xs = [NaN, 0, -Infinity, -0, Infinity, NaN, 0];
  const sorted = kernel(xs);
  expect(sorted).toEqual([-Infinity, 0, -0, 0, Infinity, NaN, NaN]);
  expect(xs).toEqual([NaN, 0, -Infinity, -0, Infinity, NaN, 0]);
});

test.each([
  ['sort(["z","ab"])', ['ab', 'z']],
  ['sort([2,1],(a,b)=>a>b)', [2, 1]],
  ['[2,1] |> sort', [1, 2]],
  ['let xs=[2,1]\nxs=[1,3]\nsort(xs)', [1, 3]],
  ['function f(xs:list){sort(xs)}\nf([2,1])', [1, 2]],
])('keep the general contract for %s', (source, expected) => {
  const { sorts, selection, link } = prepare(source);
  expect(sorts).toMatchObject([{ implementation: 'Sort' }]);
  expect(selection.tensors).not.toContain('Sort.numeric');
  expect(link.run()).toEqual(expected);
});

test('a lexical sort bypasses both library implementations', () => {
  const { sorts, link } = prepare('function sort(xs){xs}\nsort([2,1])');
  expect(sorts).toHaveLength(0);
  expect(link.run()).toEqual([2, 1]);
});
