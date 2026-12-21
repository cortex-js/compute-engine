import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';
import { BoxedFunction } from '../../src/compute-engine/boxed-expression/boxed-function.js';

//
// CE-3633: a loop that appends to a list with `out = [...out, v]` became
// much slower when the list passed `ce.maxCollectionSize` elements. The join
// of a turn past the cap was not made into a list: `out` held a lazy
// `ListJoin` whose first operand was the `ListJoin` of the turn before, and
// each turn read the whole chain.
//
// Now the cap of a join or an append does not count the elements of its
// longest `List` operand, which are already in memory: the loop makes a
// list at each turn. The tests set the cap to 100 to keep the lists short.
// The repo does not assert elapsed time: the witness counts the reads of
// the operands of the function expressions, whose total grew by a factor of
// about 4 when the length doubled, and now grows by about 2.
//

/** The number of reads of `ops` of a function expression during `f()`. */
function reads(f: () => void): number {
  const proto = BoxedFunction.prototype;
  const ops = Object.getOwnPropertyDescriptor(proto, 'ops')!;
  let count = 0;
  Object.defineProperty(proto, 'ops', {
    ...ops,
    get(this: BoxedFunction) {
      count += 1;
      return ops.get!.call(this);
    },
  });
  try {
    f();
  } finally {
    Object.defineProperty(proto, 'ops', ops);
  }
  return count;
}

function engine(program: string): ComputeEngine {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  ce.maxCollectionSize = 100;
  const r = executeEpsil(ce, program);
  expect(r.diagnostics ?? []).toEqual([]);
  return ce;
}

const WITNESS = `type shape = disk(r: real) | square(s: real)
function f(n: integer) {
  let out: list<shape> = []
  for k in 1..n { out = [...out, if k % 2 == 0 { disk(k) } else { square(k) }] }
  count(out)
}`;

/** `f(n)` of `program`, evaluated, with a cap of 100 elements. */
function value(program: string, n: number) {
  return engine(program).function('f', [n]).evaluate();
}

describe('CE-3633: A LOOP THAT APPENDS TO A LIST PAST THE COLLECTION CAP', () => {
  test('the witness: the reads grow linearly with the number of turns', () => {
    const run = (n: number) => {
      const call = engine(WITNESS).function('f', [n]);
      let result = '';
      const count = reads(() => {
        result = call.evaluate().toString();
      });
      expect(result).toBe(String(n));
      return count;
    };
    const r200 = run(200);
    const r400 = run(400);
    // Before the change, the ratio was about 4.
    expect(r400 / r200).toBeLessThan(2.5);
  });

  test('a spread of the list and a number gives a list', () => {
    const v = value(
      `function f(n: integer) {
  let out = []
  for k in 1..n { out = [...out, k * k] }
  out
}`,
      160
    );
    expect(v.operator).toBe('List');
    expect(v.nops).toBe(160);
    expect(v.at(-1)?.toString()).toBe('25600');
  });

  test('a spread of the list of tagged values gives a list', () => {
    const v = value(
      `type shape = disk(r: real) | square(s: real)
function f(n: integer) {
  let out: list<shape> = []
  for k in 1..n { out = [...out, if k % 2 == 0 { disk(k) } else { square(k) }] }
  out
}`,
      160
    );
    expect(v.operator).toBe('List');
    expect(v.nops).toBe(160);
  });

  test('an element put before the list gives a list', () => {
    const v = value(
      `function f(n: integer) {
  let out = []
  for k in 1..n { out = [k, ...out] }
  out
}`,
      160
    );
    expect(v.operator).toBe('List');
    expect(v.nops).toBe(160);
    expect(v.at(1)?.toString()).toBe('160');
  });

  test('append and join give a list', () => {
    for (const step of ['append(out, k)', 'join(out, [k])']) {
      const v = value(
        `function f(n: integer) {
  let out = []
  for k in 1..n { out = ${step} }
  out
}`,
        160
      );
      expect(v.operator).toBe('List');
      expect(v.nops).toBe(160);
      expect(v.at(-1)?.toString()).toBe('160');
    }
  });

  test('a reduce that appends gives a list', () => {
    const v = value(
      `function f(n: integer) { reduce(1..n, (acc, x) => [...acc, x], []) }`,
      160
    );
    expect(v.operator).toBe('List');
    expect(v.nops).toBe(160);
  });

  test('a list that doubles at each turn stays a view past the cap', () => {
    // Only the longest `List` operand is exempt from the cap.
    const v = value(
      `function f(n: integer) {
  let out = [1]
  for k in 1..n { out = [...out, ...out] }
  out
}`,
      9
    );
    expect(v.operator).toBe('ListJoin');
    expect(v.count).toBe(512);
  });

  test('a join of a list of 200,000 elements and one element is a list', () => {
    // The copy does not pass the elements as the arguments of one call.
    const ce = new ComputeEngine();
    const long = Array.from({ length: 200_000 }, (_, i) => i);
    const e = ce.box(['Join', ['List', ...long], ['List', -1]]);
    expect(e.operator).toBe('List');
    expect(e.nops).toBe(200_001);
    expect(e.at(-1)?.toString()).toBe('-1');
  });

  test('a list joined with itself counts one of the two against the cap', () => {
    const v = value(
      `function f(n: integer) {
  let out = listFrom(1..60)
  [...out, ...out]
}`,
      0
    );
    expect(v.operator).toBe('List');
    expect(v.nops).toBe(120);
    const w = value(
      `function f(n: integer) {
  let out = listFrom(1..120)
  [...out, ...out]
}`,
      0
    );
    expect(w.operator).toBe('ListJoin');
    expect(w.count).toBe(240);
  });

  test('a spread of a range past the cap stays a view', () => {
    const v = value(
      `function f(n: integer) {
  let out = [1, 2, 3]
  [...out, ...1..n]
}`,
      200
    );
    expect(v.operator).toBe('ListJoin');
    expect(v.count).toBe(203);
  });
});
