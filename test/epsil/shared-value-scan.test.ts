import { ComputeEngine } from '../../src/compute-engine';
import { withSharedJson } from '../../src/compute-engine/boxed-expression/shared-json';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { isObject } from '../../src/compute-engine/boxed-expression/type-guards';

// A value that holds the same node at each level (`t = [t, t]`) has a few
// distinct nodes but 2^depth paths from the root. The scan of each result for
// calls of unknown functions read the MathJSON of the value as a tree, so a
// program that nested a list in itself 40 times ran out of memory (CE-2686).

function messages(result: ReturnType<typeof executeEpsil>): string[][] {
  return result.diagnostics.map((d) =>
    (Array.isArray(d.message) ? d.message : [d.message]).map(String)
  );
}

describe('a value that shares a node many times', () => {
  test('a list nested in itself 40 times', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      `
let t: list = [0, 0]
for i in 1..40 { t = [t, t] }
t
`
    );
    expect(messages(result)).toEqual([]);
    // Not `result.value.json`: it is a tree of 2^41 nodes.
    expect(result.value.operator).toBe('List');
  });

  test('declarations that each hold the one before twice', () => {
    const lines = ['const a0 = (0, 0)'];
    for (let i = 1; i <= 40; i++)
      lines.push(`const a${i} = (a${i - 1}, a${i - 1})`);
    const result = executeEpsil(new ComputeEngine(), lines.join('\n'));
    expect(messages(result)).toEqual([]);
  });

  test('a call of an unknown function beside a list nested 40 times', () => {
    // The call makes the scan read the module calls of the whole value
    // (`moduleCallHeads()`), which reads each distinct node once too.
    const result = executeEpsil(
      new ComputeEngine(),
      `
let t: list = [0, 0]
for i in 1..40 { t = [t, t] }
[t, rnage(1)]
`
    );
    expect(messages(result)).toEqual([['unknown-function', 'rnage', 'Range']]);
  });

  test('a function literal with an unknown call, nested 40 times', () => {
    // The scan continues in each function literal of the result with the
    // names of its parameters. This test guards only the time of that scan:
    // the warning comes from the statement `let f = …`, and the scan of `t`
    // finds no new name.
    const result = executeEpsil(
      new ComputeEngine(),
      `
let f = (x) => rnage(x)
let t: list = [f, f]
for i in 1..40 { t = [t, t] }
t
`
    );
    expect(messages(result)).toEqual([['unknown-function', 'rnage', 'Range']]);
  });

  // CE-2852: when the evaluation of the first list gives a new node (a call
  // that stays unevaluated, a mutable array), each read of `t` gave a copy of
  // the whole value, so the value was a tree with one node for each path.
  test.each([
    ['a call that stays unevaluated', 'sinn(0)'],
    ['a mutable array', 'arrayFrom([1, 2])'],
  ])('a list nested in itself 40 times, with %s', (_, first) => {
    const result = executeEpsil(
      new ComputeEngine(),
      `
let t: list = [${first}, 0]
for i in 1..40 { t = [t, t] }
t
`
    );
    expect(result.value.operator).toBe('List');
    // The value holds one node for each level.
    let node = result.value;
    for (let i = 0; i < 40; i++) {
      expect(node.ops![0]).toBe(node.ops![1]);
      node = node.ops![0];
    }
    expect(node.ops![1].json).toBe(0);
  });

  test('a list nested in itself 40 times, in a constant', () => {
    const result = executeEpsil(
      new ComputeEngine(),
      `
const t = do {
  let t: list = [sinn(0), 0]
  for i in 1..40 { t = [t, t] }
  t
}
`
    );
    expect(messages(result)).toEqual([]);
  });

  test.each([
    ['numbers', '0'],
    ['a call that stays unevaluated', 'sinn(0)'],
  ])('a dictionary nested in itself 40 times, with %s', (_, first) => {
    const result = executeEpsil(
      new ComputeEngine(),
      `
let d: dictionary<any> = {"a" -> ${first}, "b" -> 0}
for i in 1..40 { d = {"a" -> d, "b" -> d} }
d
`
    );
    expect(messages(result)).toEqual([]);
  });

  test('a shared list is evaluated once, unless it states an effect', () => {
    const ce = new ComputeEngine();
    const once = ce.function('List', [ce.box(['sinn', 0]), ce.number(0)]);
    const pair = ce.function('List', [once, once]).evaluate();
    expect(pair.ops![0]).toBe(pair.ops![1]);
    // A random draw is made again at each position.
    const draw = ce.function('List', [ce.box(['Random'])]);
    const draws = ce.function('List', [draw, draw]).evaluate();
    expect(draws.ops![0].ops![0].re).not.toBe(draws.ops![1].ops![0].re);
  });

  test('a shared list that calls a function whose body draws', () => {
    // The call is pure by its effects: the draw is in the value of `r`, which
    // the body reads.
    const ce = new ComputeEngine();
    ce.declare('r', { value: ce.box(['Random']), holdUntil: 'evaluate' });
    ce.declare('f', {
      signature: '(real) -> real',
      evaluate: ['Function', ['Add', 'x', 'r'], 'x'],
    });
    const call = ce.function('List', [ce.box(['f', 1])]);
    const draws = ce.function('List', [call, call]).evaluate();
    expect(draws.ops![0].json).not.toEqual(draws.ops![1].json);
  });

  test('a shared list that holds a name declared after it was boxed', () => {
    const ce = new ComputeEngine();
    const r = ce.symbol('r');
    ce.declare('r', { value: ce.box(['Random']), holdUntil: 'evaluate' });
    const held = ce.function('List', [r]);
    const draws = ce.function('List', [held, held]).evaluate();
    expect(draws.ops![0].json).not.toEqual(draws.ops![1].json);
  });

  test('a shared list that calls an impure function of the host', () => {
    const ce = new ComputeEngine();
    let n = 0;
    ce.declare('Tick', {
      signature: '() -> integer',
      pure: false,
      evaluate: () => ce.number(++n),
    });
    const tick = ce.function('List', [ce.box(['Tick'])]);
    const ticks = ce.function('List', [tick, tick]).evaluate();
    expect(ticks.json).toEqual(['List', ['List', 1], ['List', 2]]);
    // The function named as a callback.
    ce.declare('Count', {
      signature: '(real) -> integer',
      pure: false,
      evaluate: () => ce.number(++n),
    });
    const counts = ce.function('List', [ce.box(['Apply', 'Count', 0])]);
    const listed = ce.function('List', [counts, counts]).evaluate();
    expect(listed.ops![0].json).not.toEqual(listed.ops![1].json);
  });

  test('a shared list that reads a field written between two reads', () => {
    const ce = new ComputeEngine();
    ce.declareType('Person', 'object{name: string, age: integer}');
    const p = ce._object('Person', {
      name: ce.string('Alan'),
      age: ce.number(42),
    });
    if (!isObject(p)) throw new Error('expected an object');
    ce.declare('Birthday', {
      signature: '() -> integer',
      evaluate: () => {
        p._store('age', ce.number(43));
        return ce.number(0);
      },
    });
    const age = ce.function('List', [ce.box(['Field', p, { str: 'age' }])]);
    const result = ce
      .function('List', [age, ce.box(['Birthday']), age])
      .evaluate();
    expect(result.json).toEqual(['List', ['List', 42], 0, ['List', 43]]);
  });

  test('a list read twice in one literal gives the same value twice', () => {
    const value = (source: string) =>
      executeEpsil(new ComputeEngine(), source).value.json;
    // The parameter of each call has another value.
    expect(
      value(`
function f(x) { [[x, sinn(x)], [x, sinn(x)]] }
[f(1), f(2)]
`)
    ).toEqual([
      'List',
      ['List', ['List', 1, ['sinn', 1]], ['List', 1, ['sinn', 1]]],
      ['List', ['List', 2, ['sinn', 2]], ['List', 2, ['sinn', 2]]],
    ]);
    // An element that assigns a variable between two reads of a list.
    expect(
      value(`
let k = 1
function g() { [sinn(k), k] }
[g(), do { k = 2; 0 }, g()]
`)
    ).toEqual(['List', ['List', ['sinn', 1], 1], 0, ['List', ['sinn', 2], 2]]);
    expect(
      value(`
let u: list = [1, sinn(1)]
let v = [u, u]
[v, do { u = [3, sinn(3)]; 0 }, v, [u, u]]
`)
    ).toEqual([
      'List',
      ['List', ['List', 1, ['sinn', 1]], ['List', 1, ['sinn', 1]]],
      0,
      ['List', ['List', 1, ['sinn', 1]], ['List', 1, ['sinn', 1]]],
      ['List', ['List', 3, ['sinn', 3]], ['List', 3, ['sinn', 3]]],
    ]);
  });

  test('a dictionary in withSharedJson() gives the same objects', () => {
    const { value } = executeEpsil(
      new ComputeEngine(),
      `
let d: dictionary<any> = {"a" -> 0, "b" -> sinn(1)}
{"p" -> d, "q" -> d}
`
    );
    const shared = withSharedJson(() => value.json) as unknown[][];
    expect(shared).toEqual(value.json);
    expect(shared[1][2]).toBe(shared[2][2]);
    // Outside the span, each call gives new objects.
    const plain = value.json as unknown[][];
    expect(plain[1][2]).not.toBe(plain[2][2]);
  });

  test('withSharedJson() gives the MathJSON of .json, with shared arrays', () => {
    const ce = new ComputeEngine();
    const g = ce.box(['Function', ['Add', 'x', 'Pi'], 'x']);
    const pair = ce.function('List', [g, g]);
    const expr = ce.function('List', [pair, pair]);
    const shared = withSharedJson(() => expr.json) as unknown[];
    expect(shared).toEqual(expr.json);
    expect(shared[1]).toBe(shared[2]);
    // Outside the span, each call gives new arrays.
    const plain = expr.json as unknown[];
    expect(plain[1]).not.toBe(plain[2]);
  });
});
