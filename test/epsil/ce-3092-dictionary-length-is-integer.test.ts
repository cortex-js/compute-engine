/**
 * CE-3092: a dictionary has finitely many entries, so `Length` and `Count`
 * of a dictionary, and of `Keys` or `Values` of one, have the type
 * `integer`, not `integer | +oo`. Before, the number of keys of a
 * dictionary could not be stored in a `dictionary<integer>`.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string {
  const result = executeEpsil(new ComputeEngine(), source);
  expect(result.diagnostics).toEqual([]);
  return result.value.toString();
}

describe('THE NUMBER OF ENTRIES OF A DICTIONARY', () => {
  test('the witness: the number of keys stored in a dictionary<integer>', () => {
    expect(
      run(
        'let d = {a: 1, b: 2}\n' +
          'let m: dictionary<integer> = {}\n' +
          'm["n"] = length(keys(d))\n' +
          'm'
      )
    ).toBe('{"n" -> 2}');
  });

  test('the number of values and of entries', () => {
    expect(
      run(
        'let d = {a: 1, b: 2, c: 3}\n' +
          'let m: dictionary<integer> = {}\n' +
          'm["v"] = count(values(d))\n' +
          'm["d"] = length(d)\n' +
          'm'
      )
    ).toBe('{"v" -> 3, "d" -> 3}');
  });

  test('a parameter declared integer accepts the number of keys', () => {
    expect(
      run('f(n: integer) = n + 1\nlet d = {a: 1, b: 2}\nf(length(keys(d)))')
    ).toBe('3');
  });
});

describe('THE TYPE OF LENGTH AND COUNT', () => {
  const ce = new ComputeEngine();
  ce.declare('d', 'dictionary<integer>');
  ce.declare('r', 'record{a: integer, b: string}');
  ce.declare('xs', 'list<integer>');

  test.each([
    [['Length', ['Keys', 'd']], 'integer'],
    [['Length', ['Values', 'd']], 'integer'],
    [['Length', 'd'], 'integer'],
    [['Length', 'r'], 'integer'],
    [['Length', ['Keys', 'r']], 'integer'],
    [['Count', ['Keys', 'd']], 'integer'],
    [['Count', ['Values', 'r']], 'integer'],
    [['Count', 'd'], 'integer'],
    // A list type does not say that the list is finite: `Repeat(5)` is a
    // `list` too.
    [['Length', 'xs'], 'integer | signed_infinity'],
    [['Count', 'xs'], 'integer | signed_infinity'],
  ])('%j has the type %s', (json, type) => {
    expect(ce.box(json as any).type.toString()).toBe(type);
  });

  test('a user function named `Keys` is not the library operator', () => {
    const ce2 = new ComputeEngine();
    ce2.pushScope();
    ce2.declare('Keys', 'function');
    ce2.assign('Keys', ce2.box(['Function', ['Repeat', 1], 'x']));
    const expr = ce2.box(['Length', ['Keys', 'q']]);
    expect(expr.type.toString()).toBe('integer | signed_infinity');
    expect(expr.evaluate().toString()).toBe('+oo');
  });
});
