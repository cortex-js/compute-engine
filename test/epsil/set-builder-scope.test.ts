import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// A set-builder binds its variable as a comprehension does.

const run = (code: string) => executeEpsil(new ComputeEngine(), code);
const value = (code: string) => run(code).value.json;

test.each([
  ['sum(k, (k, 1, k))', 'sum(k, (k, 1, 4))'],
  ['[k for k in 1..k]', '[k for k in 1..4]'],
  ['Set(k, Element(k, 1..k))', 'Set(k, Element(k, 1..4))'],
  [
    'Set(k, Condition(Element(k, 1..k)))',
    'Set(k, Condition(Element(k, 1..4)))',
  ],
])('%s reads a variable that the block declares later', (code, control) => {
  const codes = (statement: string) =>
    run(`function g() { ${statement}; let k = 3; k }; g()`).diagnostics.map(
      (d) => d.code
    );
  expect(codes(code)).toEqual(['read-before-declaration']);
  expect(codes(control)).toEqual([]);
});

describe('the variable of a set is not a parameter with the same name', () => {
  // With `k` 2, `1 < k_1 && 2 < k_1` holds for 3, 4 and 5.
  test('in a condition that does not hold the membership', () => {
    const call = (count: string) =>
      run(`function g(p, k) { n => ${count} }; g(1, 4)(k)`)
        .value.subs({ k: 2 }, { canonical: true })
        .evaluate().json;
    expect(
      call('Length(Set(Element(k, 1..5), Condition(p < k && n < k)))')
    ).toEqual(3);
    expect(call('Length(filter(1..5, k => p < k && n < k))')).toEqual(3);
  });

  test.each([
    ['[p * k for k in 1..3]'],
    ['Set(p * k, Element(k, 1..3))'],
    ['Set(p * k, Condition(Element(k, 1..3)))'],
  ])('in the formula of a calculus operator: %s', (elements) => {
    expect(
      value(`function g(p) { limit(x => x + max(${elements}), 1) }; g(k)`)
    ).toEqual([
      'Add',
      ['Max', 'k', ['Multiply', 2, 'k'], ['Multiply', 3, 'k']],
      1,
    ]);
    const inner = elements.replace('p * k', 'k');
    expect(value(`function g(k) { D(t * length(${inner}), t) }; g(7)`)).toEqual(
      3
    );
  });

  test.each([
    ['[k for k in 1..k]'],
    ['Set(k, Element(k, 1..k))'],
    ['Set(k, Condition(Element(k, 1..k)))'],
  ])('the domain reads the parameter: %s', (elements) => {
    expect(
      value(`function g(k) { D(t * length(${elements}), t) }; g(3)`)
    ).toEqual(3);
    expect(
      value(`function g(k) { limit(x => x + length(${elements}), 1) }; g(3)`)
    ).toEqual(4);
  });

  // The argument of a call of a function with a `hold` parameter.
  test('the domain in a held argument reads the parameter', () => {
    const held = (elements: string) =>
      value(
        `function id(hold q) { evaluate(q) }; function g(k) { id(${elements}) }; g(3)`
      );
    expect(held('[k for k in 1..id(k)]')).toEqual(['List', 1, 2, 3]);
    expect(held('Set(k, Element(k, 1..id(k)))')).toEqual(['Set', 1, 2, 3]);
  });
});

test.each([
  ['k in 1..9 && 1 < k && k < 4'],
  ['1 < k && k in 1..9 && k < 4'],
  ['1 < k && (k in 1..9) && (k < 4)'],
  ['1 < k && (k in 1..9 && k < 4)'],
])('the domain is found in a nested conjunction: %s', (condition) => {
  expect(value(`Set(k, Condition(${condition}))`)).toEqual(['Set', 2, 3]);
  // The bound of the domain is the `k` of the caller.
  const outer = condition.replace('1..9', '1..k');
  expect(value(`let k = 3; Set(k, Condition(${outer}))`)).toEqual([
    'Set',
    2,
    3,
  ]);
});

test('a held argument that reads a caller local is an error', () => {
  const call = (elements: string) =>
    value(
      `function id(hold q) { evaluate(q) }; function f(k) { id(Expand(${elements})) }; f(3)`
    );
  const error = [
    'Error',
    ['ErrorCode', "'held-argument-reads-caller-local'", "'k'"],
  ];
  expect(call('[k for k in 1..k]')).toEqual(error);
  expect(call('Set(k, Element(k, 1..k))')).toEqual(error);
  expect(call('Set(k, Condition(Element(k, 1..k)))')).toEqual(error);
  expect(call('Set(k, Element(k, 1..3))')).toEqual(['Set', 1, 2, 3]);
});

test('a second membership of the variable is a filter', () => {
  const at = (condition: string) =>
    value(`let k = 4; Set(k, Condition(${condition}))`);
  expect(at('k in 1..5 && k in 2..9 && k < 4')).toEqual(['Set', 2, 3]);
  expect(at('k in 1..5 && (k in 2..9 && k < 4)')).toEqual(['Set', 2, 3]);
  // The last `k` is the one around the set. A filter that still has its name
  // would read the variable, so the set then stays as it is.
  expect(at('k in 1..9 && k in 2..k')).toEqual(['Set', 2, 3, 4]);
  const open = 'Set(k, Condition(k in 1..9 && k in 2..k))';
  expect(value(open)[1]).toEqual('k');
});
