import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';
import { BoxedFunction } from '../../src/compute-engine/boxed-expression/boxed-function';

//
// CE-3494: a loop that appends to a list with `out = [...out, v]` read every
// element of the list again at each turn, so its time grew with the square
// of the length. At each turn the interpreter typed the new list from its
// elements, read them for a failed element, and walked them for the
// variables of the run and for the lazy parts to list.
//
// Now a join of lists of machine numbers is a list with a numeric store,
// whose checks answer from the numbers, and the type of the join of lists of
// written-out data is read from the types of the lists. Written-out data is
// not walked again.
//
// The repo does not assert elapsed time. The tests count the reads of the
// operands and of the type of the function expressions: their total grew by
// a factor of about 4 when the length doubled, and now by about 2. A turn
// still copies the list, in one array copy: the count does not see it, and
// it is a small part of the time below `ce.maxCollectionSize` elements.
//

/** The number of reads of `ops` and of `type` of a function expression
 * during `f()`. */
function reads(f: () => void): number {
  const proto = BoxedFunction.prototype;
  const ops = Object.getOwnPropertyDescriptor(proto, 'ops')!;
  const type = Object.getOwnPropertyDescriptor(proto, 'type')!;
  let count = 0;
  Object.defineProperty(proto, 'ops', {
    ...ops,
    get(this: BoxedFunction) {
      count += 1;
      return ops.get!.call(this);
    },
  });
  Object.defineProperty(proto, 'type', {
    ...type,
    get(this: BoxedFunction) {
      count += 1;
      return type.get!.call(this);
    },
  });
  try {
    f();
  } finally {
    Object.defineProperty(proto, 'ops', ops);
    Object.defineProperty(proto, 'type', type);
  }
  return count;
}

/** The value of `f(n)` with `program`, and the reads that its evaluation
 * makes. */
function run(program: string, n: number): { value: string; reads: number } {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const r = executeEpsil(ce, program);
  expect(r.diagnostics ?? []).toEqual([]);
  const call = ce.function('f', [n]);
  let value = '';
  const count = reads(() => {
    value = call.evaluate().toString();
  });
  return { value, reads: count };
}

const WITNESS = `function f(n: integer) -> real {
  let out: list<real> = []
  for k in 1..n { out = [...out, k * k] }
  out[n]
}`;

const UNTYPED = `function f(n: integer) {
  let out = []
  for k in 1..n { out = [...out, k * k] }
  out[n]
}`;

const PAIRS = `function f(n: integer) {
  let out = [(0, 0)]
  for k in 1..n { out = [...out, (k, k * k)] }
  out[n + 1][2]
}`;

const ROWS = `function f(n: integer) {
  let out = [[0, 0]]
  for k in 1..n { out = [...out, [k, k * k]] }
  out[n + 1][2]
}`;

const STRINGS = `function f(n: integer) {
  let out = []
  for k in 1..n { out = [...out, "a{k}"] }
  out[n]
}`;

describe('CE-3494: A LOOP THAT APPENDS TO A LIST', () => {
  test.each([
    ['the witness', WITNESS, '40000', '160000'],
    ['a local with no type', UNTYPED, '40000', '160000'],
    ['a list of pairs', PAIRS, '40000', '160000'],
    ['a list of rows', ROWS, '40000', '160000'],
    ['a list of strings', STRINGS, '"a200"', '"a400"'],
  ])('%s reads each element a fixed number of times', (_, program, a, b) => {
    const small = run(program, 200);
    const large = run(program, 400);
    expect(small.value).toBe(a);
    expect(large.value).toBe(b);
    // Quadratic: a factor of about 4. Linear: about 2.
    expect(small.reads).toBeGreaterThan(0);
    expect(large.reads).toBeLessThan(2.5 * small.reads);
  });
});

/** The list that `f(4)` gives with `program`, as MathJSON, with its type,
 * and the type of the same list boxed again from its MathJSON. */
function appended(program: string): {
  json: string;
  type: string;
  fresh: string;
} {
  const ce = new ComputeEngine();
  const r = executeEpsil(ce, program);
  expect(r.diagnostics ?? []).toEqual([]);
  const value = ce.function('f', [4]).evaluate();
  return {
    json: JSON.stringify(value.json),
    type: value.type.toString(),
    fresh: ce.box(value.json).type.toString(),
  };
}

const loop = (init: string, next: string) =>
  `function f(n: integer) { let out = ${init}; for k in 1..n { out = ${next} }; out }`;

describe('CE-3494: THE LIST THAT THE LOOP BUILDS', () => {
  test.each([
    [
      'exact integers',
      loop('[]', '[...out, k]'),
      '["List",1,2,3,4]',
      'vector<integer^4>',
    ],
    [
      'exact rationals',
      loop('[]', '[...out, k / 2]'),
      '["List",["Rational",1,2],1,["Rational",3,2],2]',
      'vector<rational^4>',
    ],
    [
      'floats, some with an integer value',
      loop('[]', '[...out, k * 0.5]'),
      '["List",0.5,{"num":"1.0"},1.5,{"num":"2.0"}]',
      'vector<real^4>',
    ],
    [
      'an exact integer, then floats',
      loop('[1]', '[...out, k * 0.5]'),
      '["List",1,0.5,{"num":"1.0"},1.5,{"num":"2.0"}]',
      'vector<real^5>',
    ],
    [
      'pairs of integers',
      loop('[(0, 0)]', '[...out, (k, k * k)]'),
      '["List",["Tuple",0,0],["Tuple",1,1],["Tuple",2,4],["Tuple",3,9],["Tuple",4,16]]',
      'list<tuple<integer, integer>^5>',
    ],
    [
      'pairs whose types change',
      loop('[(0, 0)]', '[...out, (k, k / 2)]'),
      '["List",["Tuple",0,0],["Tuple",1,["Rational",1,2]],["Tuple",2,1],["Tuple",3,["Rational",3,2]],["Tuple",4,2]]',
      'list<tuple<integer, rational>^5>',
    ],
    [
      'two pairs at each turn',
      loop('[(1, "a")]', '[...out, (k, "b"), (k, "c")]'),
      '["List",["Tuple",1,"\'a\'"],["Tuple",1,"\'b\'"],["Tuple",1,"\'c\'"],["Tuple",2,"\'b\'"],["Tuple",2,"\'c\'"],["Tuple",3,"\'b\'"],["Tuple",3,"\'c\'"],["Tuple",4,"\'b\'"],["Tuple",4,"\'c\'"]]',
      'list<tuple<integer, string>^9>',
    ],
    [
      'strings put first',
      loop('["z"]', '["a{k}", ...out]'),
      '["List","\'a4\'","\'a3\'","\'a2\'","\'a1\'","\'z\'"]',
      'list<string^5>',
    ],
    [
      'rows',
      loop('[[0, 0]]', '[...out, [k, k * k]]'),
      '["List",["List",0,0],["List",1,1],["List",2,4],["List",3,9],["List",4,16]]',
      'matrix<integer^(5x2)>',
    ],
    [
      'rows of two lengths',
      loop('[[0]]', '[...out, [k, k]]'),
      '["List",["List",0],["List",1,1],["List",2,2],["List",3,3],["List",4,4]]',
      'list<vector<integer^1> | vector<integer^2>>',
    ],
    [
      'pairs of two types at each turn',
      loop('[(0, [1])]', '[...out, (k, [1, 2]), (k, [1])]'),
      '["List",["Tuple",0,["List",1]],["Tuple",1,["List",1,2]],["Tuple",1,["List",1]],["Tuple",2,["List",1,2]],["Tuple",2,["List",1]],["Tuple",3,["List",1,2]],["Tuple",3,["List",1]],["Tuple",4,["List",1,2]],["Tuple",4,["List",1]]]',
      'list<(tuple<integer, vector<integer^1>> | tuple<integer, vector<integer^2>>)^9>',
    ],
  ])('%s', (_, program, json, type) => {
    const r = appended(program);
    expect(r.json).toBe(json);
    expect(r.type).toBe(type);
    expect(r.fresh).toBe(type);
  });
});

describe('CE-3494: A LIST OF THE HOST', () => {
  test('a spread reads a list through the iterator of its operator', () => {
    // The host extends `List` with an iterator that gives ten times each
    // operand. The join reads the elements of the list in `out` through
    // it, not its operands.
    const ce = new ComputeEngine();
    const tenfold = (expr: { ops: readonly { re: number }[] }, i: number) =>
      ce.number(expr.ops[i].re * 10);
    ce.declare(
      'List',
      {
        collection: {
          iterator: (expr) => {
            let i = 0;
            return {
              next: () =>
                i < expr.nops
                  ? { value: tenfold(expr, i++), done: false as const }
                  : { value: undefined, done: true as const },
            };
          },
          count: (expr) => expr.nops,
          at: (expr, i) =>
            typeof i === 'number' && i >= 1 && i <= expr.nops
              ? tenfold(expr, i - 1)
              : undefined,
        },
      } as never,
      { extend: true } as never
    );
    ce.assign('out', ce.box(['List', 1, 2]));
    expect(ce.box(['ListJoin', 'out', ['List', 3]]).evaluate().json).toEqual([
      'List',
      10,
      20,
      30,
    ]);
  });
});
