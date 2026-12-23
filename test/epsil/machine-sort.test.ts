import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { COLLECTIONS_LIBRARY } from '../../src/compute-engine/library/collections.js';
import {
  machineAlternatives,
  numericSort,
  registerAlternatives,
} from '../../src/compute-engine/library/machine-alternatives.js';
import { standardListProviders } from '../../src/compute-engine/compilation/javascript-list-providers.js';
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
  ['sort([(2,3),(1,5)])', [[1, 5], [2, 3]]],
  ['sort([1,2]+[3,4])', [4, 6]],
  ['sort([2,1],by(x=>-x))', [2, 1]],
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

test('both direct spellings resolve to the same registered implementation', () => {
  const { sorts, link } = prepare('[sort([2,1]), Sort([3,2])]');
  expect(sorts.map((s) => [s.implementation, s.slot])).toEqual([
    ['Sort.numeric', 0],
    ['Sort.numeric', 0],
  ]);
  expect(link.run()).toEqual([[1, 2], [2, 3]]);
  expect(compileEpsil('std::sort([2,1])', { structured: true })).toMatchObject({
    kind: 'declined',
    message: expect.stringContaining('Module'),
  });
});

test('the shared provider requires the registered contract, not a matching ID', () => {
  const ce = new ComputeEngine();
  const def = ce.expr(['Sort', ['List', 3, 1]]).operatorDefinition!;
  const alternatives = machineAlternatives(def)!;
  expect(Object.isFrozen(alternatives)).toBe(true);
  expect(alternatives[0]).toBe(numericSort);
  expect(standardListProviders.supports(numericSort)).toBe(true);
  expect(standardListProviders.supports({ ...numericSort, args: [] })).toBe(false);
  ce.pushScope();
  try {
    ce.declare('Sort', { signature: '(real) -> real', evaluate: ([x]) => x });
    const local = ce.expr(['Sort', 2]).operatorDefinition!;
    expect(local).toBeDefined();
    expect(machineAlternatives(local)).toBeUndefined();
  } finally {
    ce.popScope();
  }
});

test('deferred definitions capture eligibility at library installation', () => {
  const entry = COLLECTIONS_LIBRARY.Sort;
  const first = new ComputeEngine();
  const original = Object.getOwnPropertyDescriptor(entry, 'evaluate')!;
  let replaced: ComputeEngine;
  try {
    Object.defineProperty(entry, 'evaluate', {
      ...original,
      value: () => undefined,
    });
    replaced = new ComputeEngine();
  } finally {
    Object.defineProperty(entry, 'evaluate', original);
  }
  const definition = (engine: ComputeEngine) => {
    const binding = engine.lookupDefinition('Sort');
    if (!binding || !('operator' in binding)) throw new Error('Missing Sort');
    return binding.operator;
  };
  expect(machineAlternatives(definition(first))?.[0]).toBe(numericSort);
  expect(machineAlternatives(definition(replaced))).toBeUndefined();
});

test('a fresh standard definition reuses the provider without a service-table entry', () => {
  const name = 'orderedCopyTrial';
  const entry = {
    signature: '(list<real>) -> list<real>',
    evaluate: COLLECTIONS_LIBRARY.Sort.evaluate,
  };
  const table = { [name]: entry };
  registerAlternatives(table, name, [numericSort]);
  expect(Object.hasOwn(COLLECTIONS_LIBRARY, name)).toBe(false);
  Object.defineProperty(COLLECTIONS_LIBRARY, name, {
    value: entry, enumerable: true, configurable: true,
  });
  try {
    const { selection, link } = prepare('[orderedCopyTrial([offset,1]),sort([2,1])]');
    const calls = selection.entries.filter((e) => e.implementation === 'Sort.numeric');
    expect(calls.map((e) => [e.name, e.slot])).toEqual([[name, 0], ['Sort', 0]]);
    expect(link.run({ offset: 3 })).toEqual([[1, 3], [1, 2]]);
    expect(link.run({ offset: -3 })).toEqual([[-3, 1], [1, 2]]);
    expect(compileEpsil('orderedCopyTrial([2,1]+[1,1])', {
      structured: true,
    }).kind).toBe('declined');
  } finally {
    Reflect.deleteProperty(COLLECTIONS_LIBRARY, name);
  }
});
