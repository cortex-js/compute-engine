import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// The `unused-variable` and `overwritten-before-read` warnings
// (`src/epsil/unused-bindings.ts`): a local variable whose value nothing
// reads. Both are sound: a case where some path of the program can read the
// value gets no warning.
//

type Warning = { code: string; name: string; text: string };

const CODES = new Set(['unused-variable', 'overwritten-before-read']);

/** The warnings of this check that `checkEpsil` reports, each with the text
 * of its range. */
function warnings(source: string): Warning[] {
  const ce = new ComputeEngine();
  return checkEpsil(ce, source)
    .diagnostics.filter(
      (d) =>
        Array.isArray(d.message) &&
        CODES.has(d.message[0]) &&
        d.severity === 'warning'
    )
    .map((d) => ({
      code: (d.message as string[])[0],
      name: (d.message as string[])[1],
      text: source.slice(d.range[0], d.range[1]),
    }));
}

describe('CE-2186: unused-variable', () => {
  test('a `let` of a function body that nothing reads', () => {
    expect(
      warnings(
        'function f(n: integer) -> integer {\n  let unused = n * 2\n  n + 1\n}\nf(3)'
      )
    ).toEqual([{ code: 'unused-variable', name: 'unused', text: 'unused' }]);
  });

  test('a `let` of a loop body that nothing reads', () => {
    expect(warnings('for i in 1..3 { let t = i * i }\n1')).toEqual([
      { code: 'unused-variable', name: 't', text: 't' },
    ]);
  });

  test('a `const` of a block, and one name of a destructuring `let`', () => {
    expect(
      warnings('do {\n  const c = 1\n  let (a, b) = (1, 2)\n  a\n}')
    ).toEqual([
      { code: 'unused-variable', name: 'c', text: 'c' },
      { code: 'unused-variable', name: 'b', text: 'b' },
    ]);
  });

  test('a local that is only assigned is never read', () => {
    expect(warnings('function f() {\n  let t = 0\n  t = 5\n  1\n}')).toEqual([
      { code: 'unused-variable', name: 't', text: 't' },
    ]);
  });

  test('a binding at the top level of a program gets no warning', () => {
    // In a notebook, another cell reads it.
    expect(warnings('let x = 1\nconst y = 2')).toEqual([]);
  });

  test('a name that starts with `_` gets no warning', () => {
    expect(warnings('function f() {\n  let _t = 1\n  2\n}')).toEqual([]);
  });

  test('a read in a function literal, in an interpolation or with `+=` is a read', () => {
    expect(
      warnings(
        'function f() {\n  let a = 1\n  let b = 2\n  let c = 3\n  c += 1\n  let g = () => a\n  "{b}"\n  g\n}'
      )
    ).toEqual([]);
  });

  test('a read in a LaTeX island is a read', () => {
    // The symbols of an island have no source offsets.
    expect(warnings('function f() {\n  let s = 3\n  $s^2$\n}')).toEqual([]);
    // The root symbol of `$s$` has the range of the whole island.
    expect(warnings('do {\n  let s = 3\n  $s$\n}')).toEqual([]);
    // The callee of a call in an island is a string head with no range.
    const ce = new ComputeEngine();
    ce.declare('f', 'function');
    expect(
      checkEpsil(
        ce,
        'do {\n  let f = x => x + 1\n  $f(2)$\n}'
      ).diagnostics.filter(
        (d) => Array.isArray(d.message) && d.message[0] === 'unused-variable'
      )
    ).toEqual([]);
  });

  test('a local read by a binder call, or shadowed, gets no warning', () => {
    // The engine reads the local `L` in the formula of `limit`; the outer `k`
    // is never read, but the inner one shadows it.
    expect(
      warnings('function f() { let L = [1, 2]; limit(sum(L), 1) }\nf()')
    ).toEqual([]);
    // The initializer is not a literal, so the walk gives the `L` of the
    // formula to the variable of `limit`, and the local has no read.
    expect(
      warnings(
        'function g() { [1, 2] }\nfunction f() { let L = g(); limit(sum(L), 1) }\nf()'
      )
    ).toEqual([]);
    expect(
      warnings('do {\n  let k = 1\n  if true { let k = 2; print(k) }\n  0\n}')
    ).toEqual([]);
  });

  test('a local read before its declaration gets only the error', () => {
    expect(warnings('function g(k) { let u = t; let t = k; u }\ng(1)')).toEqual(
      []
    );
  });

  test('a parameter, a loop variable and a function get no warning', () => {
    expect(
      warnings(
        'function f(n) {\n  function g() { 1 }\n  for i in 1..2 { print(1) }\n  2\n}'
      )
    ).toEqual([]);
  });

  test('a program run reports the warning too, and runs', () => {
    const ce = new ComputeEngine();
    const result = executeEpsil(
      ce,
      'function f(n: integer) -> integer {\n  let unused = n * 2\n  n + 1\n}\nf(3)'
    );
    expect(result.value?.json).toBe(4);
    expect(
      result.diagnostics.map((d) => [d.severity, (d.message as string[])[0]])
    ).toEqual([['warning', 'unused-variable']]);
  });
});

describe('CE-2186: overwritten-before-read', () => {
  test('a `let` whose value the next assignment replaces', () => {
    expect(
      warnings(
        'function g(n: integer) -> integer {\n  let s = 0\n  s = n * n\n  s\n}\ng(3)'
      )
    ).toEqual([{ code: 'overwritten-before-read', name: 's', text: 's' }]);
  });

  test('an assignment whose value the next assignment replaces', () => {
    const source =
      'function f(n) {\n  let s = 0\n  s = s + n\n  s = 5\n  print(n)\n  s\n}';
    const result = warnings(source);
    expect(result).toEqual([
      { code: 'overwritten-before-read', name: 's', text: 's' },
    ]);
    // The warning is on `s = s + n`, not on `let s = 0`, which `s + n` reads.
    const ce = new ComputeEngine();
    const [diagnostic] = checkEpsil(ce, source).diagnostics.filter(
      (d) =>
        Array.isArray(d.message) && d.message[0] === 'overwritten-before-read'
    );
    expect(diagnostic.range[0]).toBe(source.indexOf('s = s'));
  });

  test('a declaration with no value, then two assignments', () => {
    const source = 'function f() {\n  let s: integer\n  s = 2\n  s = 3\n  s\n}';
    const [diagnostic, ...others] = checkEpsil(
      new ComputeEngine(),
      source
    ).diagnostics.filter(
      (d) =>
        Array.isArray(d.message) && d.message[0] === 'overwritten-before-read'
    );
    expect(others).toEqual([]);
    expect(diagnostic.range[0]).toBe(source.indexOf('s = 2'));
  });

  test('the value of the second assignment reads the name', () => {
    expect(
      warnings('function f(n) {\n  let s = 1\n  s = s * n\n  s\n}')
    ).toEqual([]);
  });

  test('a read between the two writes', () => {
    expect(
      warnings(
        'function f(n) {\n  let s = 1\n  if n > 0 { print(s) }\n  s = 2\n  s\n}'
      )
    ).toEqual([]);
  });

  test('a second write in a branch does not always run', () => {
    expect(
      warnings('function f(n) {\n  let s = 1\n  if n > 0 { s = 2 }\n  s\n}')
    ).toEqual([]);
  });

  test('a function literal of the scope that reads the name', () => {
    // A call between the two writes can read the first value.
    expect(
      warnings(
        'function f() {\n  let s = 0\n  let h = () => s\n  s = 1\n  h()\n  s = 2\n  s\n}'
      )
    ).toEqual([]);
  });

  test('a comprehension of the scope that reads the name', () => {
    // Its elements are computed when `first(xs)` reads them.
    expect(
      warnings(
        'do {\n  let s = 0\n  let xs = [s + k for k in 1..oo]\n  s = 1\n  print(first(xs))\n  s = 2\n  s\n}'
      )
    ).toEqual([]);
  });

  test('a local named `value` gets the warnings', () => {
    // The parser makes a `value` key for each declaration with a value.
    expect(warnings('do {\n  let value = 0\n  value = 2\n  value\n}')).toEqual([
      { code: 'overwritten-before-read', name: 'value', text: 'value' },
    ]);
  });

  test('a `continue` or a `break` between the two writes', () => {
    expect(
      warnings(
        'do {\n  let s = 0\n  for i in 1..3 {\n    print(s)\n    s = i\n    if i > 1 { continue }\n    s = 2\n  }\n  s\n}'
      )
    ).toEqual([]);
    expect(
      warnings(
        'do {\n  let s = 0\n  for i in 1..3 {\n    s = i\n    if i > 1 { break }\n    s = 2\n  }\n  s\n}'
      )
    ).toEqual([]);
  });

  test('a `const` assigned twice gets only the errors', () => {
    expect(
      warnings('function f() {\n  const c = 0\n  c = 1\n  c = 2\n  c\n}')
    ).toEqual([]);
  });

  test('two writes at the top level of a program get no warning', () => {
    expect(warnings('let s = 0\ns = 2\ns')).toEqual([]);
  });
});

describe('pattern-shadows-constant', () => {
  const code = 'pattern-shadows-constant';

  test('points at the bare name and leaves the match result unchanged', () => {
    const source = 'match (2, 3) { (pi, x) => x; _ => 0 }';
    const start = source.indexOf('pi');
    const result = executeEpsil(new ComputeEngine(), source);
    expect(result.value.toString()).toBe('3');
    expect(result.diagnostics).toEqual([
      { severity: 'warning', message: [code, 'pi'], range: [start, start + 2] },
    ]);
    expect(checkEpsil(new ComputeEngine(), source).diagnostics).toEqual(
      result.diagnostics
    );
  });

  test.each([
    ['match 1 { GoldenRatio => 0 }', 'GoldenRatio'],
    ['match [2] { [π] => 1 }', 'π'],
    ['match sin(1) { sin(Pi) => 0 }', 'Pi'],
    ['if let (pi, x) = (2, 3) { x }', 'pi'],
    ['while let [pi] = [2] { break }', 'pi'],
    ['const limit = 5; match 2 { limit => 0 }', 'limit'],
  ])('warns for %s', (source, name) => {
    const { diagnostics } = checkEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => d.message)).toContainEqual([code, name]);
  });

  test.each([
    'match pi { = pi => 1; _ => 0 }',
    'match 2 { pi if pi > 1 => 0 }',
    'match 2 { pi => pi }',
    'match (1, 2) { (e, i) => 0 }',
    'match 1 { pi: integer => 0 }',
    'match 1 { pi in 1..3 => 0 }',
    'match [1, 2] { [...pi] => 0 }',
    'match (1, 1) { (pi, pi) => 1 }',
    'function f(pi) { match 1 { pi => 0 } }',
    'let limit = 5; match 2 { limit => 0 }',
    'if let pi = 1 { 0 }',
    'match 2 { pi => 0; _ => 1 }',
  ])('avoids a misleading or duplicate warning for %s', (source) => {
    const { diagnostics } = checkEpsil(new ComputeEngine(), source);
    expect(diagnostics.map((d) => d.message[0])).not.toContain(code);
  });
});
