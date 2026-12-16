/**
 * CE-3144: while `Map` computes a cell, a number literal answers `.type` with
 * its tier (`broadcast-cell-widening.ts`). A check that decides a value
 * against a type that the program names reads the literal type
 * (`matchesForValueCheck()`): the store of a value in a typed array cell and the
 * type test `x is T`. Before, `integer` is not a subtype of `integer<-1..9>`,
 * so a store of `-1` was refused in the function literal of a `map`.
 */
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

/** The value of `body` in a function `f(g)`, called at top level, from the
 * function literal of a `map` and from a comprehension. */
function threeRoutes(body: string): string[] {
  const f = `function f(g) {\n${body}\n}\n`;
  return [
    run(`${f}f(1)`),
    run(`${f}listFrom(map(g => f(g), [1]))`),
    run(`${f}[f(g) for g in [1]]`),
  ];
}

describe('CE-3144 VALUE CHECKS IN THE FUNCTION LITERAL OF A MAP', () => {
  test('the witness: a store of -1 in an `integer<-1..9>` cell', () => {
    const source = `function chromatic(adj: list) any -> integer {
  let n = length(adj)
  let colour = arrayFrom(repeat(-1, n), "integer<-1..9>")
  function extend(i, k) {
    if i > n { true } else {
      let ok = false
      for c in 0..k - 1 {
        if not ok and all([colour[v] != c for (v, _) in adj[i]]) {
          colour[i] = c
          ok = extend(i + 1, k)
          if not ok { colour[i] = -1 }
        }
      }
      ok
    }
  }
  let k = 1
  while not extend(1, k) { k += 1 }
  k
}
let tri = [[(2, 1), (3, 1)], [(1, 1), (3, 1)], [(1, 1), (2, 1)]]
`;
    expect(run(`${source}listFrom(map(g => chromatic(g), [tri, tri]))`)).toBe(
      '[3,3]'
    );
  });

  test.each([
    // A construction: the cells of the source.
    ['let a = arrayFrom([0, 1], "integer<0..9>")\na[2]', '1'],
    ['let a = arrayFrom(repeat(-1, 2), "integer<-1..9>")\na[1]', '-1'],
    // A store in a machine-number cell.
    ['let a = arrayFrom([1], "integer<0..9>")\na[1] = 2\na[1]', '2'],
    ['let a = arrayFrom([1], "real<0..9>")\na[1] = 2.5\na[1]', '2.5'],
    // A store in an expression cell.
    ['let a = arrayFrom([1], "integer<0..9> | string")\na[1] = 2\na[1]', '2'],
  ])('an array cell of a ranged type: %j', (body, value) => {
    expect(threeRoutes(body)).toEqual([value, `[${value}]`, `[${value}]`]);
  });

  test('a value out of the range is still refused in a map', () => {
    expect(
      run(
        'function f(g) {\nlet a = arrayFrom([1], "integer<0..9>")\na[1] = 12\n}\n' +
          'listFrom(map(g => f(g), [1]))'
      )
    ).toMatch(/incompatible-type", "integer<0\.\.9>", "12"/);
  });

  test.each([
    ['0 is integer<0..9>', '"True"'],
    ['g is integer<0..9>', '"True"'],
    ['2.5 is real<0..9>', '"True"'],
    ['12 is integer<0..9>', '"False"'],
  ])('a type test: %j', (body, value) => {
    expect(threeRoutes(body)).toEqual([value, `[${value}]`, `[${value}]`]);
  });
});
