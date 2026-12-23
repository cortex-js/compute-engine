import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { catalog, libraryInventory } from '../../scripts/epsil-library.js';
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
