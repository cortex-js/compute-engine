import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';

// The walk of a union lists its elements in the canonical order at any size,
// as a set literal does (CE-3975). A union of set literals is a set literal;
// a union of more than 100 elements with a range or a list is held, and its
// walk merges the ordered walks of its operands.

const ce = new ComputeEngine();
const evaluate = (json: unknown): Expression => ce.box(json as any).evaluate();
const upTo = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => from + i);
const listed = (json: unknown) =>
  [...evaluate(['ListFrom', json]).each()].map((x) => x.re);
const descending = ['List', ...upTo(1, 150).reverse()];

describe('the elements of a large union are in the canonical order', () => {
  test('a union of set literals is a set literal', () => {
    const u = ['Union', ['Set', ...upTo(51, 101)], ['Set', ...upTo(1, 50)]];
    expect(evaluate(u).operator).toBe('Set');
    expect(listed(u)).toEqual(upTo(1, 101));
  });

  test('a union of ranges is held', () => {
    const u = ['Union', ['Range', 51, 101], ['Range', 1, 60]];
    expect(evaluate(u).operator).toBe('Union');
    expect(evaluate(u).count).toBe(101);
    expect(listed(u)).toEqual(upTo(1, 101));
    expect(listed(['Union', ['Range', 101, 51, -1], ['Range', 1, 60]])).toEqual(
      upTo(1, 101)
    );
  });

  test('a list operand is sorted, and each element is listed once', () => {
    const u = ['Union', descending, ['List', 200, 0, 0, 7]];
    expect(listed(u)).toEqual([...upTo(0, 150), 200]);
  });

  test('the order of the operands does not change the walk', () => {
    const a = ['Range', 1, 150];
    const b = ['List', { num: '2.5' }, ['Rational', 1, 2], "'a'", 'x', -4];
    expect([...evaluate(['Union', a, b]).each()].map(String)).toEqual(
      [...evaluate(['Union', b, a]).each()].map(String)
    );
  });

  test('the set literals of a held union are joined', () => {
    const inner = evaluate(['Union', ['Range', 1, 150], ['Set', 200]]);
    const u = ce.function('Union', [inner, ce.box(['Set', 199, 3])]).evaluate();
    expect(u.json).toEqual(['Union', ['Range', 1, 150], ['Set', 3, 199, 200]]);
    expect(u.count).toBe(152);
  });

  test('the walk of a long range takes one element at a time', () => {
    const start = (...ops: unknown[]) => {
      const first: number[] = [];
      for (const x of evaluate(['Union', ...ops]).each()) {
        first.push(x.re);
        if (first.length === 5) break;
      }
      return first;
    };
    expect(start(['Range', 5, 1e9], ['Range', 1, 3])).toEqual([1, 2, 3, 5, 6]);
    // Every element of the second range is in the first one.
    expect(start(['Range', 1, 1e9], ['Range', 2, 1e9])).toEqual(upTo(1, 5));
    // A descending range is walked from its last element.
    expect(start(['Range', 1e9, 2, -3], ['Set', 0])).toEqual([0, 4, 7, 10, 13]);
  });

  test('a descending range of floats above 2^53 keeps its elements', () => {
    const e = new ComputeEngine();
    const float = (x: number) => e.number(x).N();
    const range = e.function('Range', [
      float(2 ** 53 + 400),
      float(2 ** 53),
      float(-1),
    ]);
    const want = new Set([...range.each()].map((x) => x.toString()));
    const u = e.function('Union', [range, e.box(['Set', 0])]).evaluate();
    const got = [...u.each()].map((x) => x.toString());
    expect(new Set(got)).toEqual(new Set(['0', ...want]));
    expect(u.count).toBe(got.length);
  });

  test('an operand that is there twice, and an empty one', () => {
    const e = new ComputeEngine();
    e.assign('A', e.box(['Set', 1, 200]));
    expect(e.box(['Union', 'A', ['Range', 1, 150], 'A']).evaluate().json).toEqual(
      ['Union', ['Set', 1, 200], ['Range', 1, 150]]
    );
    const u = evaluate(['Union', 'EmptySet', ['Set', ...upTo(1, 101)]]);
    expect(u.operator).toBe('Set');
    expect(evaluate(['Union', 'EmptySet', 'EmptySet']).json).toBe('EmptySet');
  });

  test('integers that are one machine number', () => {
    const big = (k: bigint) => ({ num: String(2n ** 60n + k) });
    const want = [0n, 1n, 2n, 3n].map((k) => String(2n ** 60n + k));
    const names = (json: unknown) =>
      [...evaluate(json).each()].map((x) => x.toString());
    expect(names(['Set', big(3n), big(0n), big(2n), big(1n)])).toEqual(want);
    const u = ['Union', ['Range', big(0n), big(150n)], ['Set', big(-1n)]];
    expect(names(u).slice(1, 5)).toEqual(want);
  });

  test('a union with an infinite operand keeps the order of its operands', () => {
    const u = evaluate(['Union', ['Range', 1, 'PositiveInfinity'], ['Set', 0]]);
    expect(u.each().next().value?.re).toBe(1);
  });

  test('the intersection of a long list', () => {
    expect(listed(['Intersection', descending, ['Range', 1, 200]])).toEqual(
      upTo(1, 150)
    );
  });

  test('a set built one element at a time', () => {
    let s = evaluate(['Set']);
    for (const m of upTo(1, 300).reverse())
      s = ce.function('Union', [s, ce.box(['Set', m])]).evaluate();
    expect(s.operator).toBe('Set');
    expect([...s.each()].map((x) => x.re)).toEqual(upTo(1, 300));
  });
});
