import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';

//
// CE-3020: a declaration with a type in a block, a function body or a
// function literal is checked as a declaration of the program is
// (`nestedDeclaredTypeMismatches` in `src/epsil/static-diagnostics.ts`).
//

/** The text at the range of each `incompatible-type` diagnostic. */
function sites(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.code === 'incompatible-type')
    .map((d) => source.slice(d.range[0], d.range[1]));
}

describe('CE-3020 DECLARED TYPE OF A NESTED DECLARATION', () => {
  test.each([
    ['do {\n  let n: integer = "a"\n  n\n}', 'let n: integer = "a"'],
    [
      'function f(x: real) {\n  let p: tuple<real, real> = ("a", x)\n  p\n}',
      'let p: tuple<real, real> = ("a", x)',
    ],
    ['let g = (x) => do { let n: integer = "a"; n }', 'let n: integer = "a"'],
    ['for i in 1..3 { const n: integer = "a" }', 'const n: integer = "a"'],
  ])('%s', (source, site) => {
    expect(sites(source)).toEqual([site]);
  });

  test('two declarations of a block are reported each at its site', () => {
    expect(
      sites('do {\n  let a: integer = "a"\n  let b: string = 1\n  [a, b]\n}')
    ).toEqual(['let a: integer = "a"', 'let b: string = 1']);
  });

  test('the program declaration is still reported once', () => {
    expect(sites('let n: integer = "a"')).toEqual(['let n: integer = "a"']);
  });

  test.each([
    'do { let n: integer = 2; n }',
    // A parameter without a type: its type is not known.
    'function h(x) { let n: integer = x; n }',
    // A union that admits the value.
    'function h(x: integer | string) { let n: integer = x; n }',
  ])('no diagnostic: %s', (source) => {
    expect(sites(source)).toEqual([]);
  });

  test('the list-for-tuple fixit applies in a function body', () => {
    const source =
      'function f(x: real) {\n  let p: tuple<real, real> = [x, 2]\n  p\n}';
    const [d] = checkEpsil(new ComputeEngine(), source).diagnostics.filter(
      (d) => d.code === 'incompatible-type'
    );
    let fixed = source;
    for (const [start, end, value] of [...(d.fixits ?? [])].sort(
      (a, b) => b[0] - a[0]
    ))
      fixed = fixed.slice(0, start) + value + fixed.slice(end);
    expect(fixed).toBe(
      'function f(x: real) {\n  let p: tuple<real, real> = (x, 2)\n  p\n}'
    );
  });
});
