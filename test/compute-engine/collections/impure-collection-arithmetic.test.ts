/**
 * The methods `.add()` and `.mul()` of a collection beside an operand that is
 * not pure (`Tick`, which returns 1, 2, 3, … at its successive calls) keep
 * the sum or product as written. An element-wise dispatch when the method is
 * called would compute the elements once, and each later evaluation of the
 * result would give the same numbers.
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

describe('arithmetic methods on a collection with an impure operand', () => {
  test('.mul() of a Repeat calls nothing, and each evaluation calls again', () => {
    const { ce, calls } = engine();
    const r = ce.box(['Repeat', ['Tick'], 3]).mul(ce.I);
    expect(json(r)).toBe('["Multiply",["Complex",0,1],["Repeat",["Tick"],3]]');
    expect(calls()).toBe(0);
    expect(json(r.evaluate())).toBe(
      '["List",["Complex",0,1],["Complex",0,2],["Complex",0,3]]'
    );
    expect(json(r.evaluate())).toBe(
      '["List",["Complex",0,4],["Complex",0,5],["Complex",0,6]]'
    );
  });

  test('.add() of a Repeat calls nothing, and each evaluation calls again', () => {
    const { ce, calls } = engine();
    const r = ce.box(['Repeat', ['Tick'], 3]).add(1);
    expect(json(r)).toBe('["Add",1,["Repeat",["Tick"],3]]');
    expect(calls()).toBe(0);
    expect(json(r.evaluate())).toBe('["List",2,3,4]');
    expect(json(r.evaluate())).toBe('["List",5,6,7]');
  });

  test('.sub() of a Repeat keeps the calls', () => {
    const { ce, calls } = engine();
    const r = ce.box(['Repeat', ['Tick'], 3]).sub(ce.One);
    expect(json(r)).toBe('["Add",-1,["Repeat",["Tick"],3]]');
    expect(calls()).toBe(0);
  });

  test('a list of calls keeps the calls', () => {
    const { ce, calls } = engine();
    const l = ce.box(['List', ['Tick'], ['Tick']]);
    expect(json(l.mul(ce.I))).toBe(
      '["Multiply",["Complex",0,1],["List",["Tick"],["Tick"]]]'
    );
    expect(json(l.add(ce.One))).toBe('["Add",1,["List",["Tick"],["Tick"]]]');
    expect(calls()).toBe(0);
  });

  test('an impure term beside a list of numbers keeps the call', () => {
    const { ce, calls } = engine();
    const s = ce.box(['List', 1, 2]).add(ce.box(['Tick']));
    expect(json(s)).toBe('["Add",["List",1,2],["Tick"]]');
    expect(calls()).toBe(0);
    expect(json(ce.number(2).mul(ce.box(['Repeat', ['Tick'], 3])))).toBe(
      '["Multiply",2,["Repeat",["Tick"],3]]'
    );
    expect(calls()).toBe(0);
  });

  test('a symbol whose value is an impure call keeps the sum and the product', () => {
    const { ce, calls } = engine();
    ce.assign('r', ce.box(['Tick']));
    const l = ce.box(['List', 1, 2]);
    expect(json(l.add(ce.box('r')))).toBe('["Add","r",["List",1,2]]');
    expect(json(l.mul(ce.box('r')))).toBe('["Multiply","r",["List",1,2]]');
    expect(calls()).toBe(0);
  });

  test('a call of a function with no definition keeps the sum', () => {
    const { ce } = engine();
    const s = ce.box(['List', 1, 2]).add(ce.box(['f', 'x']));
    expect(json(s)).toBe('["Add",["f","x"],["List",1,2]]');
    expect(json(s.evaluate())).toBe(
      '["List",["Add",["f","x"],1],["Add",["f","x"],2]]'
    );
  });

  test('a pure collection is still computed at once', () => {
    const { ce } = engine();
    expect(json(ce.box(['Range', 1, 3]).add(ce.One))).toBe('["List",2,3,4]');
    expect(json(ce.box(['List', 1, 2]).mul(ce.box('x')))).toBe(
      '["List","x",["Multiply",2,"x"]]'
    );
  });
});
