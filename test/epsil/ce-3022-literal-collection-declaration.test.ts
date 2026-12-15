import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3022: a closed literal is judged before the program runs as the store
// judges it when the program runs (`storeAdmission`, called by
// `compareWithDeclaredType` in `src/epsil/static-diagnostics.ts`).
//

function codes(source: string): (string | undefined)[] {
  return checkEpsil(new ComputeEngine(), source).diagnostics.map((d) => d.code);
}

describe('CE-3022 LITERALS OF A LITERAL TYPE', () => {
  test.each([
    'let l: list<"a" | "b"> = ["a"]',
    'let t: tuple<"a" | "b", integer> = ("a", 1)',
    'let c: "<" | ">" = "<"',
    'function f() -> list<"a" | "b"> { ["a", "b"] }',
    'function f(x: real) -> "<" | ">" { if x > 0 { "<" } else { ">" } }',
  ])('no diagnostic, and the program runs: %s', (source) => {
    expect(codes(source)).toEqual([]);
    const { value } = executeEpsil(new ComputeEngine(), source);
    expect(value?.operator).not.toBe('Error');
  });

  test.each([
    'let l: list<"a" | "b"> = ["c"]',
    'let c: "<" | ">" = "="',
    'function f() -> "<" | ">" { "=" }',
    'let n: integer = 1.5',
    'let xs: list<string> = [5, Missing]',
  ])('reported: %s', (source) => {
    expect(codes(source)).toEqual(['incompatible-type']);
  });
});
