import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { catalog, coverage, libraryInventory } from '../../scripts/epsil-library.js';
import { ComputeEngine, compileHostProgram, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

const inventory = libraryInventory();

test('review every library, signature and standalone candidate change', () => {
  const names = [...inventory.operators, ...inventory.values].map((row) => row.name);
  expect(new Set(names).size).toBe(names.length);
  const expected = readFileSync(join(__dirname, 'library-coverage.tsv'), 'utf8');
  expect(catalog(inventory)).toBe(expected);
});

test('keep overloads, special syntax and service membership separate', () => {
  const rows = new Map(inventory.operators.map((row) => [row.name, row]));
  expect(rows.get('Sort')?.arms).toHaveLength(4);
  expect(rows.get('Rational')?.arms).toHaveLength(2);
  expect(rows.get('And')).toMatchObject({
    form: 'operator:and,&&',
    evaluation: 'lazy',
    candidate: 'unlisted',
  });
  expect(rows.get('D')?.form).toBe('canonical:D');
  expect(rows.get('Choose')?.candidate).toBe('math');
  expect(rows.get('NIntegrate')?.candidate).toBe('service');
  expect(inventory.values).toContainEqual(expect.objectContaining({ name: 'Pi' }));
});

function reference(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics).toEqual([]);
  return result.value;
}

const cases = inventory.operators.flatMap((row) => row.witnesses);
test.each(cases)('standalone $kind of $source', (witness) => {
  const { source } = witness;
  if (witness.kind === 'decline') {
    expect(reference(source).toString()).toBe(witness.reference);
    expect(compileEpsil(source, { structured: true })).toMatchObject({
      kind: 'declined',
      message: witness.message,
    });
    return;
  }
  const result = compileEpsil(source, {
    structured: true,
    inputs: witness.kind === 'real' ? { offset: 'real' } : {},
  });
  if (result.kind !== 'compiled') throw Error(result.message);
  const linked = result.program.link();
  if (witness.kind === 'real') {
    for (const offset of witness.inputs) {
      const value = reference(source.replace('offset', String(offset))).N();
      expect(value.im).toBe(0);
      expect(Number.isFinite(value.re)).toBe(true);
      expect(linked.run({ offset })).toBeCloseTo(value.re, 12);
    }
    return;
  }
  const { expected } = witness;
  const printed = expected === false ? 'False' : JSON.stringify(expected);
  expect(reference(source).toString()).toBe(printed);
  expect(linked.run()).toEqual(expected);
  expect(linked.run()).toEqual(expected);
});

test('the scalar host can execute boolean control but excludes collection services', () => {
  const unit = compileHostProgram('false and true');
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const link = unit.program.link();
  if (link.kind !== 'linked') throw Error(link.kind);
  for (let i = 0; i < 2; i++)
    expect(link.run()).toEqual({ kind: 'completed', value: false });
  for (const source of ['sort([10,2,2,-1])', 'length("👩‍🔬a")'])
    expect(compileHostProgram(source).kind).toBe('declined');
});

test('inventory separates scalar eligibility, installed providers and call evidence', () => {
  const rows = new Map(inventory.operators.map((row) => [row.name, row]));
  expect(rows.get('Degrees')?.scalarV1).toMatchObject({
    status: 'incompatible',
    barriers: expect.arrayContaining(['threading']),
    armBarriers: [[]],
  });
  expect(rows.get('Rational')?.scalarV1.barriers).toContain('union');
  expect(rows.get('Sort')?.alternatives).toMatchObject([
    { id: 'Sort.numeric', available: true, args: ['dense-real-list'] },
  ]);
  expect(rows.get('Length')?.alternatives).toMatchObject([
    { id: 'Length.dense', available: true, result: 'real' },
  ]);
  for (const row of rows.values()) {
    expect(row.scalarV1.armBarriers).toHaveLength(row.arms.length);
    expect(row.scalarV1.attested).toBe(false);
  }
});

test('storage evidence is independent of eager Core authorization', () => {
  const rows = new Map(inventory.operators.map((row) => [row.name, row]));
  for (const [name, storage] of Object.entries({
    IsTrue: 'boolean', IsError: 'boolean', IsMissing: 'boolean',
    IsEmpty: 'boolean', StartsWith: 'boolean', EndsWith: 'boolean',
    IsMatch: 'boolean', StringReplace: 'string', StringRepeat: 'string',
    IntegerString: 'string', StringSplit: 'list<string>', Map: 'map',
    Rest: 'subsequence', Most: 'subsequence', Reverse: 'subsequence',
    Take: 'subsequence', Drop: 'subsequence',
  })) {
    expect(rows.get(name)).toMatchObject({
      resultStorage: storage, valueV1: { attested: false },
    });
  }
  expect(rows.get('StringJoin')?.valueV1.attested).toBe(true);
  expect(rows.get('StringJoin')?.resultStorage).toBeUndefined();
});

test('classify the same fixtures by Core arm and compilation policy', () => {
  const report = coverage(inventory);
  const rows = new Map(report.map((row) => [row.name, row]));
  const take = rows.get('Take')!;
  expect(take.arms.map((a) => a.cases.map((c) => c.source))).toEqual([
    ['take("abc",2)'],
    ['take([1,2,3],2)'],
  ]);
  expect(take.arms[0].cases[0]).toMatchObject({
    arm: { evidence: 'validation', index: 0 },
    standalone: { kind: 'compiled' },
    scalarHost: { kind: 'declined', range: [0, 13] },
    script: { kind: 'declined' },
    prelude: { kind: 'declined' },
  });
  expect(rows.get('Sort')!.arms.map((a) => a.profiles.standalone))
    .toEqual(['compiled', 'mixed', 'untested', 'untested']);
  expect(rows.get('Length')!.arms[0].cases[1].standalone).toMatchObject({
    selection: { entries: [expect.objectContaining({ implementation: 'Length.dense' }),
      expect.objectContaining({ name: 'List' })] },
  });
  expect(rows.get('LinearRegression')!.arms.map((a) => a.profiles.standalone))
    .toEqual(['declined', 'compiled', 'untested', 'untested']);
  expect(rows.get('Exp')!.unresolved).toMatchObject([
    { source: 'exp(offset)', reason: 'different-head', head: 'Power' },
  ]);
  for (const row of report) {
    const observations = [...row.unresolved, ...row.arms.flatMap((a) => a.cases)];
    expect(observations.filter((o) => o.kind !== 'probe').length)
      .toBe(inventory.operators.find((op) => op.name === row.name)!.witnesses.length);
    for (const c of observations) {
      if (c.kind === 'probe') {
        const source = row.name.startsWith('Random')
          ? 'withRandomSeed(7,' + c.source + ')'
          : c.source;
        const value = reference(source);
        expect(value.isValid).toBe(true);
        if (c.standalone.kind === 'compiled') {
          const unit = compileEpsil(source, { structured: true });
          if (unit.kind !== 'compiled') throw Error(unit.message);
          const entry = unit.program.link();
          for (let i = 0; i < 2; i++) {
            const result = entry.run();
            if (value.operator === 'Tuple') {
              expect(result).toHaveProperty('_tuple', true);
              expect('(' + (result as number[]).join(', ') + ')').toBe(value.toString());
            } else expect(JSON.stringify(result)).toBe(value.toString());
          }
        }
      }
      for (const profile of [c.standalone, c.scalarHost, c.script, c.prelude])
        if (profile.kind !== 'compiled') {
          expect(profile.message.length).toBeGreaterThan(0);
          expect(profile.range).toHaveLength(2);
        }
    }
  }
});

test.each([
  'permutations("👩‍🔬a")',
  'combinations("👩‍🔬ab",2)',
  'permutations("abc",0)',
  'combinations("abc",0)',
  'combinations("abc",4)',
])('string arrangements use whole graphemes in %s', (source) => {
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const expected = reference(source).toString();
  const entry = unit.program.link();
  expect(JSON.stringify(entry.run())).toBe(expected);
  expect(JSON.stringify(entry.run())).toBe(expected);
});

test('every installed operator has a value contract status and evidence', () => {
  const rows = new Map(inventory.operators.map((row) => [row.name, row.valueV1]));
  for (const row of rows.values()) {
    if (row.status === 'incompatible') {
      expect(row.barrier).toBeTruthy();
      expect(row.attested).toBe(false);
      expect(row.layouts).toEqual([]);
    } else {
      expect(row.barrier).toBeUndefined();
      expect(row.layouts.length).toBeGreaterThan(0);
      expect(row.status).toBe(row.attested ? 'attested' : 'unattested');
    }
  }
  expect(rows.get('LatexString')?.status).toBe('unattested');
  expect(rows.get('Implies')?.barrier).toBe('lazy');
  expect(rows.get('Equivalent')?.barrier).toBe('canonical');
  expect(rows.get('Not')?.layouts).toEqual([{ args: ['boolean'], result: 'boolean' }]);
  expect(rows.get('Trim')?.layouts).toEqual([
    { args: ['string'], result: 'string' },
    { args: ['string', 'string'], result: 'string' },
  ]);
});
