/**
 * `ArgMax` and `ArgMin` with no key function compare the VALUES of the
 * elements, each computed once. The operators are `lazy`, so an element of
 * their operand can be unevaluated; an element computed by an operator that
 * is not pure (`Tick`, which returns 1, 2, 3, … at its successive calls)
 * must be computed once, not once for each comparison.
 */

import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

function engine() {
  const ce = new ComputeEngine();
  let calls = 0;
  ce.declare('Tick', {
    signature: '() -> integer',
    pure: false,
    evaluate: () => ce.number(++calls),
  });
  return { ce, calls: () => calls };
}

const json = (x: Expression) => JSON.stringify(x.json);

const SOURCES: [string, unknown][] = [
  ['a list', ['List', ['Tick'], ['Tick'], ['Tick']]],
  ['a Repeat', ['Repeat', ['Tick'], 3]],
  ['a Map', ['Map', ['Function', ['Tick'], 'k'], ['Range', 1, 3]]],
];

describe('ArgMax and ArgMin over elements that are not pure', () => {
  test.each(SOURCES)('ArgMax over %s computes each element once', (_, src) => {
    const { ce, calls } = engine();
    expect(json(ce.box(['ArgMax', src] as never).evaluate())).toBe('3');
    expect(calls()).toBe(3);
  });

  test.each(SOURCES)('ArgMin over %s computes each element once', (_, src) => {
    const { ce, calls } = engine();
    expect(json(ce.box(['ArgMin', src] as never).evaluate())).toBe('1');
    expect(calls()).toBe(3);
  });

  test('a direct construction computes each element once', () => {
    const { ce, calls } = engine();
    const src = ce.function('List', [
      ce.function('Tick', []),
      ce.function('Tick', []),
    ]);
    expect(json(ce.function('ArgMax', [src]).evaluate())).toBe('2');
    expect(calls()).toBe(2);
  });

  test('a parsed expression computes each element once', () => {
    const { ce, calls } = engine();
    const expr = ce.parse(
      '\\operatorname{ArgMax}([\\operatorname{Tick}(), \\operatorname{Tick}()])'
    );
    expect(json(expr.evaluate())).toBe('2');
    expect(calls()).toBe(2);
  });

  test('evaluateAsync computes each element once', async () => {
    const { ce, calls } = engine();
    const expr = ce.box(['ArgMax', ['List', ['Tick'], ['Tick'], ['Tick']]]);
    expect(json(await expr.evaluateAsync())).toBe('3');
    expect(calls()).toBe(3);
  });

  test('an element with only an asynchronous handler is awaited', async () => {
    const ce = new ComputeEngine();
    ce.declare('Later', {
      signature: '(integer) -> integer',
      evaluateAsync: async ([x]) => ce.number(10 - x.re),
    });
    const expr = ce.box(['ArgMax', ['List', ['Later', 5], ['Later', 1]]]);
    expect(json(await expr.evaluateAsync())).toBe('2');
  });
});
