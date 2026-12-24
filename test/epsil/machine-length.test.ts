import { isFunction } from '../../src/compute-engine.js';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { machineLists } from '../../src/epsil/machine-lists.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { COLLECTIONS_LIBRARY } from '../../src/compute-engine/library/collections.js';
import {
  denseLength,
  machineAlternatives,
  registerAlternatives,
  type MachineAlternative,
} from '../../src/compute-engine/library/machine-alternatives.js';
import {
  ListProviders,
  standardListProviders,
} from '../../src/compute-engine/compilation/javascript-list-providers.js';

function build(source: string, listProviders = standardListProviders) {
  return compileEpsil(source, {
    structured: true,
    inspectSelection: true,
    listProviders,
    inputs: { offset: 'real' },
  });
}

function prepare(source: string, providers?: ListProviders) {
  const unit = build(source, providers);
  if (unit.kind !== 'compiled') throw new Error(unit.message);
  const lengths = unit.program.selection!.entries
    .filter((e) => e.name === 'Length')
    .map((e) => e.implementation);
  return { lengths, program: unit.program };
}

test.each(['integer', 'real'])('typed list<%s> lengths include empty lists', (type) => {
  const { lengths, program } = prepare(
    `function sizeOf(xs:list<${type}>){length(xs)}
[sizeOf([]),sizeOf([3,1,2])]`
  );
  expect(lengths).toEqual(['Length.dense']);
  expect(program.link().run({ offset: 0 })).toEqual([0, 3]);
});

test('text and numeric slots stay distinct across replay', () => {
  const text = 'e\u0301👨‍👩‍👧‍👦';
  const source = `[length("${text}"),length([2,1]),length("abc"),Length([])]`;
  const reference = new ComputeEngine({ precision: 'machine' });
  reference.jit = 'off';
  const { value } = executeEpsil(reference, source, { mode: 'interpret' });
  expect(value.json).toEqual(['List', 2, 2, 3, 0]);
  const { lengths, program } = prepare(source);
  expect(lengths).toEqual(['Length', 'Length.dense', 'Length', 'Length.dense']);
  const entry = program.link();
  expect(entry.run({ offset: 0 })).toEqual([2, 2, 3, 0]);
  expect(entry.run({ offset: 1 })).toEqual([2, 2, 3, 0]);
});

test.each([
  ['length(["ab","cd"])', 2],
  ['length((1,2))', 2],
  ['[2,1] |> length', 2],
  ['length([1,2]+[3,4])', 2],
  ['let xs=[1,2]\nxs=[1,2,3]\nlength(xs)', 3],
  ['function countTrial(xs:list){length(xs)}\ncountTrial([1,2])', 2],
] as const)('keeps general collection behavior for %s', (source, expected) => {
  const { lengths, program } = prepare(source);
  expect(lengths).toEqual(['Length']);
  expect(program.link().run({ offset: 0 })).toBe(expected);
});

test('a local definition owns its spelling', () => {
  const { lengths, program } = prepare('function length(x){42}\nlength([2,1])');
  expect(lengths).toEqual([]);
  expect(program.link().run({ offset: 0 })).toBe(42);
});

test('a new definition and provider can be installed on an unchanged build', () => {
  const name = 'countItemsTrial';
  const contract: MachineAlternative<'real'> = Object.freeze({
    id: 'Trial.count',
    abi: 1,
    args: Object.freeze(['dense-real-list'] as const),
    result: 'real',
  });
  const count = jest.fn((xs: readonly unknown[]) => xs.length);
  const create = jest.fn(() => count);
  const provider = { contract, create };
  const target = new ListProviders([provider], standardListProviders);
  provider.create = jest.fn(() => { throw new Error('late replacement'); });
  const entry = {
    signature: '(list<real>) -> integer',
    evaluate: COLLECTIONS_LIBRARY.Length.evaluate,
  };
  const absent = Object.freeze({ ...contract, id: 'Trial.unavailable' });
  registerAlternatives({ [name]: entry }, name, [absent, contract]);
  expect(Object.hasOwn(COLLECTIONS_LIBRARY, name)).toBe(false);
  Object.defineProperty(COLLECTIONS_LIBRARY, name, {
    value: entry, enumerable: true, configurable: true,
  });
  try {
    const source = '[countItemsTrial([offset,2]),length([1]),countItemsTrial([3])]';
    expect(build(source).kind).toBe('declined');
    const { program } = prepare(source, target);
    expect(create).toHaveBeenCalledTimes(1);
    expect(count).not.toHaveBeenCalled();
    expect(program.selection!.tensors).toEqual(['Trial.count', 'Length.dense']);
    expect(build(source).kind).toBe('declined');
    const box = jest.spyOn(ComputeEngine.prototype, 'box');
    const expr = jest.spyOn(ComputeEngine.prototype, 'expr');
    try {
      const linked = program.link();
      expect(linked.run({ offset: 5 })).toEqual([2, 1, 1]);
      expect(linked.run({ offset: -1 })).toEqual([2, 1, 1]);
      expect(count.mock.calls).toEqual([[[5,2]], [[3]], [[-1,2]], [[3]]]);
      expect(box).not.toHaveBeenCalled();
      expect(expr).not.toHaveBeenCalled();
    } finally {
      box.mockRestore();
      expr.mockRestore();
    }
  } finally {
    Reflect.deleteProperty(COLLECTIONS_LIBRARY, name);
  }
});

test('absent or mismatched optional providers retain the general route', () => {
  const create = jest.fn(() => () => 999);
  const other = Object.freeze({ ...denseLength });
  for (const providers of [
    new ListProviders([]),
    new ListProviders([{ contract: other, create }]),
  ]) {
    const { lengths, program } = prepare('length([3,1])', providers);
    expect(lengths).toEqual(['Length']);
    expect(program.link().run({ offset: 0 })).toBe(2);
  }
  expect(create).not.toHaveBeenCalled();
});

test('reject duplicate, mutable and unqualified contracts', () => {
  const create = () => () => 1;
  expect(() => new ListProviders([{ contract: denseLength, create }], standardListProviders))
    .toThrow(/Duplicate/);
  for (const contract of [{ ...denseLength }, Object.freeze({ ...denseLength, id: 'Add' })])
    expect(() => new ListProviders([{ contract, create }])).toThrow(/Invalid/);
});

test('a missing selected kernel declines before print', () => {
  const providers = new ListProviders([{
    contract: denseLength, create: () => undefined as never,
  }]);
  expect(build('print(1)\nlength([3,2])', providers)).toMatchObject({
    kind: 'declined', range: [9, 22], message: expect.stringContaining('Length.dense'),
  });
});

test('count actual Length calls and Core boxing outside timed runs', () => {
  const source = 'length([offset,2,3])';
  const kernel = standardListProviders.create(denseLength.id)!;
  const specialized = jest.fn((xs: readonly unknown[]) => {
    const result = kernel(xs);
    if (typeof result !== 'number') throw new Error('Expected a length.');
    return result;
  });
  const target = new ListProviders([{
    contract: denseLength,
    create: () => specialized,
  }]);
  const general = prepare(source, new ListProviders([])).program;
  const dense = prepare(source, target).program;
  const measure = jest.spyOn(machineLists, 'Length');
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  const expr = jest.spyOn(ComputeEngine.prototype, 'expr');
  try {
    for (const program of [general, dense]) {
      const linked = program.link();
      for (const offset of [-1, 0, 1]) expect(linked.run({ offset })).toBe(3);
      expect(measure).toHaveBeenCalledTimes(3);
      expect(specialized).toHaveBeenCalledTimes(program === general ? 0 : 3);
      expect(box).not.toHaveBeenCalled();
      expect(expr).not.toHaveBeenCalled();
    }
  } finally {
    measure.mockRestore();
    box.mockRestore();
    expr.mockRestore();
  }
});

test('standard list providers agree with Core and preserve their inputs', () => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const tested: string[] = [];
  for (const name of Object.keys(COLLECTIONS_LIBRARY)) {
    const binding = ce.lookupDefinition(name);
    if (!binding || !('operator' in binding)) continue;
    for (const contract of machineAlternatives(binding.operator) ?? []) {
      if (!standardListProviders.supports(contract)) continue;
      tested.push(contract.id);
      const kernel = standardListProviders.create(contract.id)!;
      expect(contract.args).toEqual(['dense-real-list']);
      for (const xs of [[], [3, 1, 2, 2], [NaN, -Infinity, Infinity, -0, 0]]) {
        const original = [...xs];
        const values = xs.map((x) => ce.number(ce._inexactNumericValue(x)));
        const expected = ce.expr([name, ['List', ...values]]).evaluate();
        const first = kernel(xs);
        const second = kernel(xs);
        if (isFunction(expected, 'List')) {
          expect(contract.result).toBe('fresh-real-list');
          expect(first).not.toBe(xs);
          expect(first).not.toBe(second);
          expect(first).toEqual(expected.ops.map((v) => v.re));
          expect(second).toEqual(first);
        } else {
          expect(contract.result).toBe('real');
          expect(first).toBe(expected.re);
          expect(second).toBe(first);
        }
        expect(xs).toEqual(original);
      }
    }
  }
  expect(tested).toEqual(expect.arrayContaining(['Length.dense', 'Sort.numeric']));
});
