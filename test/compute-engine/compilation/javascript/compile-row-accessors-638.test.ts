import { ComputeEngine, compile } from '../../../../src/compute-engine';
import type { MathJsonExpression } from '../../../../src/math-json/types';

const ce = new ComputeEngine();
ce.declare('L', 'list<list<integer>>');
const GRAPHS: number[][][] = [[[1, 2], [3], [4, 5, 6]], [], [[], [7]]];

describe('row readers and named callbacks (#638)', () => {
  it.each(['Length', 'Sum', 'Mean', 'Product', 'Median', 'Count'])(
    'Map of %s agrees with evaluation',
    (head) => {
      const e = ce.box(['Map', head, 'L']);
      const compiled = compile(e, { fallback: false });
      for (const L of GRAPHS) {
        const rows = ce.box(['List', ...L.map((r) => ['List', ...r] as const)]);
        const result = e.subs({ L: rows }).evaluate();
        expect(compiled.run!({ L })).toEqual([...result.each()].map((x) => x.re));
      }
    }
  );

  it('uses row lengths as sort keys and preserves the order of ties', () => {
    const r = compile(ce.box(['Sort', 'L', 'Length']), { fallback: false });
    expect(r.run!({ L: [[3], [4, 5], [], [1]] })).toEqual([[], [3], [1], [4, 5]]);
  });

  it('composes row callbacks over a conditional list', () => {
    ce.declare('keepRows', 'boolean');
    const rows = ce.box(['If', 'keepRows', 'L', ['List']]);
    const sizes = compile(ce.box(['Map', 'Length', ['Map', 'Unique', rows]]), {
      fallback: false,
    });
    const L = [[3, 1, 3], [], [4]];
    expect(sizes.run!({ L, keepRows: true })).toEqual([2, 0, 1]);
    expect(sizes.run!({ L, keepRows: false })).toEqual([]);
  });

  it('a missing first element survives a Map binding', () => {
    const missing = compile(ce.box([
      'Map', ['Function', ['IsMissing', 'v'], 'v'], ['Map', 'First', 'L'],
    ]), { fallback: false });
    expect(missing.run!({ L: [[1], [], [3]] })).toEqual([false, true, false]);
  });

  it.each([
    ['First', 0],
    ['Second', 1],
    ['Third', 2],
    ['Last', -1],
  ] as const)('%s preserves absent rows', (head, index) => {
    const row: MathJsonExpression = [head, 'L'];
    const length = compile(ce.box(['Length', row]), { fallback: false });
    const missing = compile(ce.box(['IsMissing', row]), { fallback: false });
    const first = compile(ce.box(['First', row]), { fallback: false });
    for (const L of GRAPHS) {
      const r = L.at(index);
      expect(length.run!({ L })).toEqual(r?.length ?? NaN);
      expect(missing.run!({ L })).toBe(r === undefined);
      expect(first.run!({ L })).toEqual(r?.[0] ?? NaN);
    }
    expect(() => compile(ce.box(row), { fallback: false })).toThrow(/as the result/);
  });

  it('reverses each row before selecting the last one', () => {
    const rows = ce.box(['Map', 'Reverse', 'L']);
    const reversed = compile(rows, { fallback: false });
    const value = compile(ce.box(['First', ['Last', rows]]), { fallback: false });
    for (const L of GRAPHS) {
      expect(reversed.run!({ L })).toEqual(L.map((r) => [...r].reverse()));
      expect(value.run!({ L })).toEqual(L.at(-1)?.at(-1) ?? NaN);
    }
  });

  it('a raw callback still resolves an unshadowed library name', () => {
    const e = ce.box(['Map', 'Sin', ['List', 0, 1]], { form: 'raw' });
    expect(compile(e, { fallback: false }).run!({})).toEqual([0, Math.sin(1)]);
  });

  it('a later declaration cannot replace an earlier library callback', () => {
    const local = new ComputeEngine();
    local.declare('L', 'list<list<integer>>');
    const original = local.box(['Map', 'Length', 'L']);
    local.pushScope();
    local.declare('Length', '(list<integer>) -> integer');
    local.assign('Length', local.box(['Function', 7, 'r']));
    expect(() => compile(original, { fallback: false })).toThrow(/Could not compile/);
    const shadowed = compile(local.box(['Map', 'Length', 'L']), { fallback: false });
    expect(shadowed.run!({ L: [[1, 2]] })).toEqual([7]);
  });
});
