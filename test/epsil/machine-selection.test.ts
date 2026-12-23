import { compileEpsil } from '../../src/epsil/compile-program.js';
import { libraryInventory, selections } from '../../scripts/epsil-library.js';

function inspect(source: string, experimentalWords = false) {
  const options = {
    structured: true,
    experimentalWords,
    inputs: source.includes('offset') ? { offset: 'real' as const } : undefined,
  } as const;
  const plain = compileEpsil(source, options);
  const traced = compileEpsil(source, { ...options, inspectSelection: true });
  if (plain.kind !== 'compiled') throw Error(plain.message);
  if (traced.kind !== 'compiled') throw Error(traced.message);
  expect(plain.program).not.toHaveProperty('selection');
  expect(traced.program.code).toBe(plain.program.code);
  expect(traced.program.services).toEqual(plain.program.services);
  const { selection } = traced.program;
  if (!selection) throw Error('Missing selection');
  expect(Object.isFrozen(selection)).toBe(true);
  expect(Object.isFrozen(selection.entries)).toBe(true);
  const slots = new Set<number>();
  for (const entry of selection.entries) {
    expect(Object.isFrozen(entry)).toBe(true);
    if (entry.range) expect(Object.isFrozen(entry.range)).toBe(true);
    if (entry.route === 'linked') slots.add(entry.slot!);
  }
  const emitted = [...plain.program.code.matchAll(/R\.ops\[(\d+)\]/g)];
  expect(slots).toEqual(new Set(emitted.map((match) => Number(match[1]))));
  return { ...selection, program: traced.program };
}

test('retain both arities and distinguish repeated sites sharing a slot', () => {
  const source = '[log(100),log(8,2),log(100)]';
  const { entries, math, program } = inspect(source);
  const calls = entries.filter((x) => x.name === 'Log');
  expect(calls.map((x) => x.slot)).toEqual([0, 0, 0]);
  expect(calls.map((x) => x.arity)).toEqual([1, 2, 1]);
  expect(calls.map((x) => x.math)).toEqual(['Log/1', 'Log/2', 'Log/1']);
  expect(calls.map((x) => source.slice(...x.range!))).toEqual([
    'log(100)', 'log(8,2)', 'log(100)',
  ]);
  expect(math).toEqual(['Log/1', 'Log/2']);
  const link = program.link();
  expect(link.run()).toEqual([2, 3, 2]);
  expect(link.run()).toEqual([2, 3, 2]);
});

test('report only successful slices and preserve holes in the slot table', () => {
  const { entries, math } = inspect('[offset*offset+1,sin(offset)]');
  expect(entries.map((x) => [x.name, x.route])).toEqual([
    ['List', 'literal'], ['Add', 'slice'], ['Multiply', 'slice'], ['Sin', 'linked'],
  ]);
  expect(entries.at(-1)?.slot).toBe(2);
  expect(math).toEqual(['Sin']);
  const block = inspect('function f(x:real){let y=x*x\ny+=1\ny}\nf(offset)');
  expect(block.entries.map((x) => x.route)).toEqual(['slice', 'slice']);
  expect(block.math).toEqual([]);
  expect(block.program.link().run({ offset: 3 })).toBe(10);
  const partial = inspect('sin(offset*offset+1)+log(offset)');
  expect(partial.entries.map((x) => [x.name, x.route])).toEqual([
    ['Add', 'linked'],
    ['Sin', 'slice'],
    ['Add', 'slice'],
    ['Multiply', 'slice'],
    ['Log', 'linked'],
  ]);
  expect(partial.math).toEqual(['Add', 'Log/1']);
});

test('bounded words and symbolic slices retain their own routes', () => {
  const words = inspect('9007199254740993%97', true);
  expect(words.entries).toMatchObject([{ name: 'Mod', route: 'words' }]);
  expect(words.program.link().run()).toBe(Number(9007199254740993n % 97n));
  const derivative = inspect('D(x^3,x)==3x^2');
  expect(derivative.entries).toContainEqual(
    expect.objectContaining({ name: 'D', route: 'formula' })
  );
  expect(derivative.program.link().run()).toBe(true);
});

test('report implicit kernels, effects and per-run services', () => {
  const { entries, math } = inspect('(offset*3+2)%7');
  expect(entries).toMatchObject([{ route: 'helper', helper: 'residue' }]);
  expect(math).toEqual(['Add', 'Multiply', 'Mod']);
  const effect = inspect('print(1)\nlet n=1\nn+=1\nn');
  expect(effect.entries).toMatchObject([
    { route: 'log' }, { route: 'helper', helper: 'Add' },
  ]);
  const lines: string[] = [];
  const linked = effect.program.link({ log: (line) => lines.push(line) });
  expect([linked.run(), linked.run()]).toEqual([2, 2]);
  expect(lines).toEqual(['1', '1']);
  expect(inspect('random()').entries).toMatchObject([{ route: 'activation' }]);
  expect(inspect('transpose([[1,2],[3,4]])').tensors).toEqual(['Transpose']);
});

test('distinguish scalar JS, indexed writes and indexed increments', () => {
  expect(inspect('offset<2').entries)
    .toMatchObject([{ name: 'Less', route: 'native' }]);
  const { entries, program } = inspect('let xs=[1,2]\nxs[1]=3\nxs[1]+=1\nxs');
  expect(entries.filter((e) => e.route === 'helper').map((e) => e.helper))
    .toEqual(['store', 'increment']);
  expect(program.link().run()).toEqual([4, 2]);
});

test('report Core placement without calling the injected service', () => {
  const closed = inspect('nSolve(x^2==4,x)');
  expect(closed.entries).toMatchObject([{ route: 'prepared-core' }]);
  expect(closed.program.services).toEqual([]);
  const live = inspect('nSolve(x^2==evaluate(offset),x)');
  expect(live.entries).toMatchObject([{ route: 'injected-core' }]);
  expect(live.program.services).toEqual(['nSolve']);
  const nSolve = jest.fn(() => [2, -2]);
  const entry = live.program.link({ nSolve });
  expect(nSolve).not.toHaveBeenCalled();
  expect(entry.run({ offset: 4 })).toEqual([2, -2]);
  expect(nSolve).toHaveBeenCalledTimes(1);
  expect(inspect('findRoot(x^2-4,[(x,1)]).parameters.x').entries)
    .toMatchObject([{ name: 'FindRoot', route: 'solver' }]);
});

test('respect lexical resolution and report the canonical qualified service', () => {
  expect(inspect('function sort(x) {x+1}\nsort(2)').entries)
    .toMatchObject([{ name: 'Add' }]);
  expect(inspect('std::cos(offset)').entries)
    .toMatchObject([{ name: 'Cos', route: 'linked' }]);
});

test('library report keeps source forms, nested calls and declines distinct', () => {
  const rows = selections(libraryInventory());
  const find = (source: string) => rows.find((row) => row.source === source);
  expect(find('sort([10,2,2,-1])')).toMatchObject({
    kind: 'compiled',
    selection: { entries: [{ name: 'Sort', route: 'linked' }, { route: 'literal' }] },
  });
  expect(find('false and true')).toMatchObject({
    selection: { entries: [{ name: 'And', route: 'control' }] },
  });
  expect(find('std::sort([2,1])')).toMatchObject({ kind: 'declined' });
});
