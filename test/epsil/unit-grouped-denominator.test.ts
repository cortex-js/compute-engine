import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// A tight parenthesized group of unit names after the slash is the
// denominator of the unit (`unitEnd` in `src/epsil/unit-literal.ts`):
// `1 J/(mol*K)` is one quantity, not `1 J` divided by a product of names.
//

function run(source: string): { value: string; codes: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    codes: r.diagnostics.map((d) => String(d.message[0])),
  };
}

describe('A PARENTHESIZED UNIT DENOMINATOR', () => {
  test.each([
    ['const x = 1 J/(mol*K)\nx', '1 J/(K⋅mol)'],
    ['2 J/(mol*K^2)', '2 J/(mol⋅K^2)'],
    ['unitConvert(1 kJ/(mol*K), "J/(mol*K)")', '1000 J/(K⋅mol)'],
    // A unit name wins over a binding of the same name, as in `km/h`.
    ['let mol = 2\nlet h = 2\n1 J/(mol*h)', '1 J/(h⋅mol)'],
    // Unchanged: a spaced divisor is a variable.
    ['36 km / h', 'quantity(36 / h, km)'],
  ])('%s', (source, expected) => {
    expect(run(source)).toEqual({ value: expected, codes: [] });
  });

  test.each([
    ['1 J/(mol*zz)', 'unknown-unit'],
    // A tight operator after the group would read as part of it.
    ['1 J/(mol*K)*s', 'ambiguous-unit'],
  ])('a diagnostic: %s', (source, code) => {
    expect(run(source).codes).toEqual([code]);
  });
});
