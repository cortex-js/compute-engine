/**
 * CE-3058: a `match` case that pins a name, `= lim`, compares the value of
 * the name, also when the name is a `const`. Before, a pin of a constant
 * symbol took the dispatch key of the symbol's NAME, so a subject `1` never
 * met the case `= lim` with `const lim = 1`.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('A PIN OF A CONST IN A MATCH CASE', () => {
  test('the witness', () => {
    expect(
      run('const lim = 1\n(match 1 { = lim => "add"; _ => "x" }, 1 == lim)')
    ).toMatchInlineSnapshot(`"("add", "True")"`);
  });

  test('a dispatch over several constants in a function', () => {
    expect(
      run(
        'const one = 1\nconst two = 2\n' +
          'function f(op) { match op { = one => "one"; = two => "two"; 3 => "three"; _ => "x" } }\n' +
          '[f(1), f(2), f(3), f(4)]'
      )
    ).toMatchInlineSnapshot(`"["one","two","three","x"]"`);
  });

  test('a string constant', () => {
    expect(
      run('const k = "go"\nmatch "go" { = k => "yes"; _ => "no" }')
    ).toMatchInlineSnapshot(`""yes""`);
  });

  test('a let, unchanged', () => {
    expect(
      run('let lim = 1\nmatch 1 { = lim => "add"; _ => "x" }')
    ).toMatchInlineSnapshot(`""add""`);
  });

  test("a pin of Euler's number (CE-3174)", () => {
    expect(
      run(
        '[match e { = e => "e"; _ => "x" }, match 3 { = e => "e"; _ => "x" }]'
      )
    ).toMatchInlineSnapshot(`"["e","x"]"`);
  });

  test('a pin of a library constant and of a boolean, unchanged', () => {
    expect(
      run(
        '[match pi { = pi => "pi"; _ => "x" }, match 3 { = pi => "pi"; _ => "x" }, match true { = true => "t"; _ => "x" }]'
      )
    ).toMatchInlineSnapshot(`"["pi","x","t"]"`);
  });
});
