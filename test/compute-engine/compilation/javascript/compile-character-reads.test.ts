import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const ce = new ComputeEngine();
ce.jit = 'off';
ce.declare('s', 'string');
ce.declare('t', 'string');
ce.declare('k', 'integer');

function compiled(json: unknown) {
  const result = compile(ce.expr(json as never), { fallback: false });
  expect(result.success).toBe(true);
  return (inputs: Record<string, string | number>) => result.run!(inputs as never);
}

const at = ['At', 's', 'k'];

test('string positions count grapheme clusters from either end', () => {
  const read = compiled(at);
  const eq = compiled(['Equal', at, ['At', 't', 1]]);
  const ne = compiled(['NotEqual', at, ['At', 't', 1]]);
  const s = '👨‍👩‍👦e\u0301🇨🇦';
  const t = 'é';
  for (const k of [1, 2, 3, -1, -2, -3]) {
    const want = ce.expr(['At', { str: s }, k]).evaluate().string;
    expect(read({ s, k })).toBe(want);
    expect(eq({ s, k, t })).toBe(want === t);
    expect(ne({ s, k, t })).toBe(want !== t);
  }
});

test('absent characters remain observable by each discharge', () => {
  const read = compiled(at);
  const missing = compiled(['IsMissing', at]);
  const fallback = compiled(['Coalesce', at, { str: 'fallback' }]);
  const present = compiled(['AssertPresent', at]);
  for (const s of ['', 'ab']) {
    for (const k of [-3, -1, 0, 1, 3]) {
      const absent = ce.expr(['IsMissing', ['At', { str: s }, k]]).evaluate();
      const want = absent.symbol === 'True';
      expect(missing({ s, k })).toBe(want);
      const value = want ? undefined : k === -1 ? 'b' : 'a';
      expect(read({ s, k })).toBe(value);
      expect(fallback({ s, k })).toBe(value ?? 'fallback');
      if (want) expect(() => present({ s, k })).toThrow(/expected-present/);
      else expect(present({ s, k })).toBe(value);
    }
  }
});

function load(file: string, start: string) {
  const source = readFileSync(`test/epsil/applications/${file}.epsil`, 'utf8');
  const first = source.indexOf(start);
  const end = source.indexOf('\n}', source.indexOf('function ', first));
  const { diagnostics } = executeEpsil(ce, source.slice(first, end + 2));
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
}

test('editDistance compares indexed characters in nested loops', () => {
  load('search-and-puzzles', 'function editDistance');
  const distance = compiled(['editDistance', 's', 't']);
  expect(distance({ s: 'kitten', t: 'sitting' })).toBe(3);
  expect(distance({ s: 'intention', t: 'execution' })).toBe(5);
  expect(distance({ s: '', t: 'abc' })).toBe(3);
  expect(distance({ s: '👨‍👩‍👦é', t: '🇨🇦e\u0301' })).toBe(1);
});

test('smithWaterman scores both linear and affine gaps', () => {
  load('bioinformatics', 'type alias affine');
  const score = (open: number, extend: number) =>
    compiled(['smithWaterman', 's', 't', ['Dictionary',
      ['Tuple', { str: 'same' }, 3],
      ['Tuple', { str: 'mismatch' }, -3],
      ['Tuple', { str: 'open' }, open],
      ['Tuple', { str: 'extend' }, extend],
    ]]);
  const affine = score(-5, -1);
  const sample = { s: 'TGTTACGG', t: 'GGTTGACTA' };
  expect(affine(sample)).toBe(10);
  expect(score(-2, -2)(sample)).toBe(13);
  expect(affine({ s: 'ACACACTAGCTTTTTTAGC', t: 'AGCACACAGCTAGC' })).toBe(25);
});
