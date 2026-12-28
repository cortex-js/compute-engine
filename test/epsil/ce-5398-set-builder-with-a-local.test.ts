import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

//
// CE-5398, CE-5400: a set-builder reads the variables of its domain and of its
// condition, and its own variable is not a local variable with the same name. A
// local gives the value that a parameter gives.
//

function value(source: string, u?: number) {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, source).value;
  if (u === undefined) return result?.json;
  ce.assign('u', u);
  return result?.evaluate().json;
}

const EVEN = 'Set(2 * k, Condition(Element(k, Interval(0, p))))';
const ABOVE = 'Set(k, Condition(k > p))';
const ABOVE_3 = ['Set', 'k', ['Condition', ['Greater', 'k', 3]]];

describe('the end points of an interval that is the domain of a set-builder', () => {
  test('a variable of the program', () => {
    expect(value(`let p = 3; ${EVEN}`)).toEqual(['Set', 0, 2, 4, 6]);
    expect(value(`let p = 3; 4 in ${EVEN}`)).toEqual('True');
    expect(value(`let p = 3; length(${EVEN})`)).toEqual(4);
  });

  test('an end point with no value keeps the set symbolic', () => {
    expect(value(EVEN)).toEqual([
      'Set',
      ['Multiply', 2, 'k'],
      ['Condition', ['Element', 'k', ['Interval', 0, 'p']]],
    ]);
  });

  test('on the asynchronous route', async () => {
    const result = await executeEpsilAsync(
      new ComputeEngine(),
      `let p = 3; ${EVEN}`
    );
    expect(result.value?.json).toEqual(['Set', 0, 2, 4, 6]);
  });
});

describe('an end point is read during the call', () => {
  // `tick` counts its calls and returns the count.
  async function both(source: string) {
    const results: unknown[] = [];
    for (const isAsync of [false, true]) {
      const ce = new ComputeEngine();
      let calls = 0;
      ce.declare('tick', {
        signature: '(number) -> number',
        pure: false,
        evaluate: () => ce.number(++calls),
      });
      const { value } = isAsync
        ? await executeEpsilAsync(ce, source)
        : executeEpsil(ce, source);
      results.push(value?.json, calls);
    }
    return results;
  }

  test.each([
    'function g(n) { let p = n; (Set(2 * k, Element(k, Interval(0, p))), do { p = 7; p }) }; g(3)',
    'function g(p) { (Set(2 * k, Element(k, Interval(0, p))), do { p = 7; p }) }; g(3)',
  ])('before a later assignment: %s', async (source) => {
    const expected = ['Tuple', ['Set', 0, 2, 4, 6], 7];
    expect(await both(source)).toEqual([expected, 0, expected, 0]);
  });

  test('an end point with an effect is evaluated once', async () => {
    expect(
      await both(
        'function g(p) { [Set(2 * k, Element(k, Interval(0, tick(p))))] }; g(3)'
      )
    ).toEqual([['List', ['Set', 0, 2]], 1, ['List', ['Set', 0, 2]], 1]);
  });

  test('an end point that is only computed asynchronously', async () => {
    const ce = new ComputeEngine();
    ce.declare('later', {
      signature: '(number) -> number',
      evaluateAsync: async ([x]) => x,
    });
    const { value } = await executeEpsilAsync(
      ce,
      'Set(2 * k, Element(k, Interval(0, later(3))))'
    );
    expect(value?.json).toEqual(['Set', 0, 2, 4, 6]);
  });
});

describe('a set-builder in the result of a call', () => {
  test.each([
    ['a parameter', (body: string) => `function g(p) { ${body} }; g(3)`],
    ['a local', (body: string) => `function g(n) { let p = n; ${body} }; g(3)`],
  ])('%s in the domain and in the condition', (_, call) => {
    expect(value(call(EVEN))).toEqual(['Set', 0, 2, 4, 6]);
    expect(value(call(ABOVE))).toEqual(ABOVE_3);
    expect(value(call(`[${ABOVE}]`))).toEqual(['List', ABOVE_3]);
  });

  test('a local of a block', () => {
    expect(value(`do { let p = 3; ${ABOVE} }`)).toEqual(ABOVE_3);
  });

  test('a later assignment does not change a returned set', () => {
    expect(
      value(
        `function g() { let p = 3; let w = () => { p = p + 1; p }; (${ABOVE}, w) }; let t = g(); t[2](); t[1]`
      )
    ).toEqual(ABOVE_3);
  });

  test.each([
    'function g(n) { let p = n; (Set(k, Condition(k > p)), do { p = 7; p }) }; g(3)',
    'function g(p) { (Set(k, Condition(k > p)), do { p = 7; p }) }; g(3)',
    'let p = 2; function g(n) { let p = n; (Set(k, Condition(k > p)), 7) }; g(3)',
  ])('a set has the values at its evaluation: %s', async (source) => {
    const expected = ['Tuple', ABOVE_3, 7];
    expect(value(source)).toEqual(expected);
    const { value: asyncValue } = await executeEpsilAsync(
      new ComputeEngine(),
      source
    );
    expect(asyncValue?.json).toEqual(expected);
  });

  test('a variable with the name of a constant', () => {
    expect(
      value(
        'function g(n) { let p = n; Set(i^2, Element(i, Integers, i > p)) }; g(3)'
      )
    ).toEqual([
      'Set',
      ['Power', 'i', 2],
      ['Element', 'i', 'Integers', ['Less', 3, 'i']],
    ]);
  });

  test('a name of the set of a caller is not a local of the call', () => {
    expect(value(`function h(s) { let p = 9; s }; h(${ABOVE})`)).toEqual([
      'Set',
      'k',
      ['Condition', ['Greater', 'k', 'p']],
    ]);
  });

  // CE-5476: the variable of the set must be renamed. Until then the name of the
  // local stays, because `k * k` and `f = x => x + k` would read another `k`.
  test('the variable of the set does not capture a name of a value', () => {
    expect(
      value(
        'function g(n) { let p = n; Set(p * k, Element(k, Integers)) }; g(k)'
      )
    ).toEqual(['Set', ['Multiply', 'k', 'p'], ['Element', 'k', 'Integers']]);
    expect(
      value(
        'function g(n) { let f = x => x + n; Set(f(k), Element(k, Integers)) }; g(k)'
      )
    ).toEqual(['Set', ['f', 'k'], ['Element', 'k', 'Integers']]);
  });
});

describe('a set-builder in an undecided `if`', () => {
  const inIf = (local: string, set: string) =>
    `function g(n) { let ${local} = n; if u > 0 { ${set} } else { 0 } }; g(3)`;

  test('a local with the name of the variable of the set', () => {
    expect(
      value(inIf('k', 'Set(2 * k, Condition(Element(k, Interval(0, 5))))'), 1)
    ).toEqual(['Set', 0, 2, 4, 6, 8, 10]);
  });

  test('the domain reads the local', () => {
    expect(
      value(inIf('k', 'Set(2 * k, Condition(Element(k, Interval(0, k))))'), 1)
    ).toEqual(['Set', 0, 2, 4, 6]);
    expect(value(inIf('p', EVEN), 1)).toEqual(['Set', 0, 2, 4, 6]);
  });

  test('stored in a local that is assigned again', () => {
    expect(
      value(
        'function g(n) { let k = n; let s = if u > 0 { Set(2 * k, Condition(Element(k, Interval(0, 2)))) } else { 0 }; k = 9; s }; g(3)',
        1
      )
    ).toEqual(['Set', 0, 2, 4]);
  });
});
