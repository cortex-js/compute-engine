import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { createJavaScriptRuntime } from '../../../../src/runtime';
import type {
  MathJsonExpression as Json,
} from '../../../../src/math-json/types';

const ce = new ComputeEngine();
ce.declare('word', 'list<integer>');
ce.declare('seed', 'list<integer>');
const list = (...items: Json[]): Json => ['List', ...items];
const at = (i: Json): Json => ['At', 's', i];
const join = (prefix: Json, tail: Json): Json => ['Join', prefix, tail];
const drop = (n: Json): Json => ['Drop', 's', n];
const fold = (step: Json, seed: Json = 'seed'): Json => [
  'Fold',
  ['Function', step, 's', 'd'],
  seed,
  'word',
];
function runner(json: Json, privateList = true) {
  const c = compile(ce.box(json), { fallback: false });
  expect(c.code.includes('.push(')).toBe(privateList);
  return c;
}

test('a numeric encoder reads both old cells before replacing them', () => {
  const tail: Json = ['Rest', ['Rest', 's']];
  const next = (bit: number) => join(list(at(2), at(1), bit), tail);
  const c = runner(fold(['If', ['Equal', 'd', 0], next(0), next(1)]));
  const seed = [10, 20, 30];
  const x = { word: [0, 1, 1], seed } as never;
  expect(c.run!(x)).toEqual([20, 10, 1, 1, 0, 30]);
  expect(c.run!(x)).toEqual([20, 10, 1, 1, 0, 30]);
  expect(seed).toEqual([10, 20, 30]);
  const loaded = createJavaScriptRuntime().load(JSON.parse(JSON.stringify(c)));
  expect(loaded(x)).toEqual([20, 10, 1, 1, 0, 30]);
});

test('a frozen seed stays private even when it is also the source', () => {
  const c = runner(fold(join(list('d'), 's'), 'word'));
  const word = Object.freeze([1, 2, 3]);
  expect(c.run!({ word } as never)).toEqual([3, 2, 1, 1, 2, 3]);
  expect([...word]).toEqual([1, 2, 3]);
});

test('drop clips to the old length, including on empty input', () => {
  for (const n of [1, 2, 5]) {
    const c = runner(fold(join(list('d'), drop(n))));
    for (const seed of [[], [3], [3, 4, 5, 6, 7, 8]]) {
      for (const word of [[], [8], [8, 9]]) {
        const result = word.reduce((s, x) => [x, ...s.slice(n)], seed);
        expect(c.run!({ word, seed } as never)).toEqual(result);
      }
    }
  }
});

test('signed one-based reads include negative and absent indices', () => {
  const c = runner(fold(join(list(at('d')), 's')));
  for (const d of [1, 2, -1, -2, 0, 3, -3]) {
    const seed = [42, 99];
    const head = d === 0 ? NaN : (seed.at(d < 0 ? d : d - 1) ?? NaN);
    expect(c.run!({ word: [d], seed } as never)).toEqual([head, ...seed]);
  }
});

test('any unsupported arm keeps the entire loop immutable', () => {
  const c = runner(
    fold([
      'If',
      ['Equal', 'd', 0],
      join(list(0), 's'),
      join(list('d'), drop('d')),
    ]),
    false
  );
  expect(c.run!({ word: [0, -1], seed: [1, 2] } as never)).toEqual([-1, 0, 1]);
  const last = runner(fold(join(list('d'), drop(-1))), false);
  expect(last.run!({ word: [3], seed: [1, 2] } as never)).toEqual([3, 1]);
});
