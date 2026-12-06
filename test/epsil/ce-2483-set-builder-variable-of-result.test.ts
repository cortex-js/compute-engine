import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';

//
// CE-2483: a set-builder that stays symbolic keeps its variable when a
// parameter, a block local or a variable has the same name. A `Set` has no
// scope, so its canonical variable has the binding of that name; the domains
// of its memberships still read that binding.
//

function value(source: string) {
  return executeEpsil(new ComputeEngine(), source).value?.json;
}

async function valueAsync(source: string) {
  return (await executeEpsilAsync(new ComputeEngine(), source)).value?.json;
}

describe('the variable of a set-builder in the result of a call', () => {
  test('a symbol body is the variable', () => {
    expect(value('function f(k) { Set(k, Condition(k > 0)) }; f(5)')).toEqual([
      'Set',
      'k',
      ['Condition', ['Greater', 'k', 0]],
    ]);
  });

  test('a variable of a membership, with a domain that does not read it', () => {
    expect(
      value(
        'function f(k) { Set(2 * k, Condition(Element(k, Interval(0, Infinity)))) }; f(5)'
      )
    ).toEqual([
      'Set',
      ['Multiply', 2, 'k'],
      ['Condition', ['Element', 'k', ['Interval', 0, 'PositiveInfinity']]],
    ]);
  });

  test('another parameter in the condition takes its value', () => {
    expect(
      value('function f(k, m) { Set(k, Condition(k > m)) }; f(5, 2)')
    ).toEqual(['Set', 'k', ['Condition', ['Greater', 'k', 2]]]);
  });

  test('the domain of a membership reads the parameter', () => {
    expect(
      value('function f(k) { Set(k, Condition(Element(k, [1, k]))) }; f(3)')
    ).toEqual(['Set', 1, 2, 3]);
  });

  test('a set literal reads the parameter', () => {
    expect(value('function f(k) { Set(k) }; f(5)')).toEqual(['Set', 5]);
    expect(value('function f(k) { Set(k, 1) }; f(5)')).toEqual(['Set', 1, 5]);
  });

  test('a local of the body with the name of the variable', () => {
    expect(
      value('function f() { let k = 5; Set(k, Condition(k > 0)) }; f()')
    ).toEqual(['Set', 'k', ['Condition', ['Greater', 'k', 0]]]);
  });

  test('in a local of the body', () => {
    expect(
      value('function f(k) { let s = Set(k, Condition(k > 0)); s }; f(5)')
    ).toEqual(['Set', 'k', ['Condition', ['Greater', 'k', 0]]]);
  });

  test('in the argument of nested calls of a hold function', () => {
    expect(
      value(
        'hold id(e) = e; function f(k) { id(id(Set(k, Condition(k > 0)))) }; f(5)'
      )
    ).toEqual(['Set', 'k', ['Condition', ['Greater', 'k', 0]]]);
  });

  test('on the asynchronous route', async () => {
    expect(
      await valueAsync('function f(k) { Set(k, Condition(k > 0)) }; f(5)')
    ).toEqual(['Set', 'k', ['Condition', ['Greater', 'k', 0]]]);
  });
});

describe('the variable of a set-builder in an assigned value', () => {
  test('a variable with the name of the set-builder variable', () => {
    expect(value('let k = 5; let s = Set(k, Condition(k > 0)); s')).toEqual([
      'Set',
      'k',
      ['Condition', ['Greater', 'k', 0]],
    ]);
  });

  test('the domain of a membership reads the variable', () => {
    expect(
      value('let k = 3; let s = Set(k, Condition(Element(k, Range(1, k)))); s')
    ).toEqual(['Set', 1, 2, 3]);
  });
});
