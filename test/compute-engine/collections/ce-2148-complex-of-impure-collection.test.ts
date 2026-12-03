/**
 * `Complex` with one operand that is not pure keeps the calls of that
 * operand: the operand is evaluated at each evaluation, not when the
 * expression is boxed.
 *
 * `Complex(Repeat(Tick(), 3))` threaded over the collection at boxing (the
 * `.mul()` method reads the elements), so `Tick` was called three times
 * before any evaluation and each evaluation gave the same numbers (CE-2148).
 * The rule is in `box()` (`src/compute-engine/boxed-expression/box.ts`).
 */

import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine';

function engine(): { ce: ComputeEngine; calls: () => number } {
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

describe('CE-2148: Complex of an operand that is not pure', () => {
  test('a collection of calls is not read when the expression is boxed', () => {
    const { ce, calls } = engine();
    const e = ce.box(['Complex', ['Repeat', ['Tick'], 3]]);
    expect(calls()).toBe(0);
    expect(json(e)).toBe('["Multiply",["Complex",0,1],["Repeat",["Tick"],3]]');
  });

  test('each evaluation calls the operand again', () => {
    const { ce, calls } = engine();
    const e = ce.box(['Complex', ['Repeat', ['Tick'], 3]]);
    expect(json(e.evaluate())).toBe(
      '["List",["Complex",0,1],["Complex",0,2],["Complex",0,3]]'
    );
    expect(json(e.evaluate())).toBe(
      '["List",["Complex",0,4],["Complex",0,5],["Complex",0,6]]'
    );
    expect(calls()).toBe(6);
  });

  test('one call keeps its form', () => {
    const { ce, calls } = engine();
    const e = ce.box(['Complex', ['Tick']]);
    expect(json(e)).toBe('["Multiply",["Complex",0,1],["Tick"]]');
    expect(json(e.evaluate())).toBe('["Complex",0,1]');
    expect(json(e.evaluate())).toBe('["Complex",0,2]');
    expect(calls()).toBe(2);
  });

  test('a pure collection still threads when the expression is boxed', () => {
    const { ce } = engine();
    expect(json(ce.box(['Complex', ['List', 1, 2]]))).toBe(
      '["List",["Complex",0,1],["Complex",0,2]]'
    );
    expect(json(ce.box(['Complex', ['Repeat', 2, 2]]))).toBe(
      '["List",["Complex",0,2],["Complex",0,2]]'
    );
  });
});
