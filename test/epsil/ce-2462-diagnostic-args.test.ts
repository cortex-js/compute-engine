import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

// CE-2462: a diagnostic that has an engine code has the operands of the
// engine's `ErrorCode` after the code in `args`, so a host gets the name of
// the variable without reading the source at the range or the description.

function check(source: string) {
  const ce = new ComputeEngine();
  return checkEpsil(ce, source).diagnostics.map((d) => ({
    code: d.code,
    args: d.args,
    at: source.slice(d.range[0], d.range[1]),
  }));
}

describe('CE-2462: the operands of the engine error in `args`', () => {
  test.each([
    ['let a1 = 1; let a1 = 2', 'variable-redeclaration', ['a1'], 'let a1 = 2'],
    [
      'let a1 = 1; let (a1, c1) = (3, 4)',
      'variable-redeclaration',
      ['a1'],
      'let (a1, c1) = (3, 4)',
    ],
    [
      'function g() { h(x) = x; h(x) = 2 * x; h(1) }',
      'variable-redeclaration',
      ['h'],
      'h(x) = 2 * x',
    ],
    ['let a = b1 + 1; let b1 = 2; a', 'read-before-declaration', ['b1'], 'b1'],
    ['t1 = 1; t1', 'assignment-to-undeclared-variable', ['t1'], 't1 = 1'],
    ['const k = 1; k = 2', 'constant-assignment', ['k'], 'k = 2'],
    ['sqrt("a")', 'incompatible-type', ['number', 'string'], '"a"'],
    // The mismatch of a declared type: the declared type and the type of
    // the value, as in the description.
    [
      'let s: string = 1',
      'incompatible-type',
      ['string', '1'],
      'let s: string = 1',
    ],
  ])('%j', (source, code, args, at) => {
    expect(check(source)).toEqual([{ code, args, at }]);
  });

  test('a sum of strings has no `args`', () => {
    const source = 'let a = "a"; let b = "b"; let c = a + b';
    const ce = new ComputeEngine();
    expect(
      checkEpsil(ce, source).diagnostics.map((d) => [
        d.message[0],
        d.code,
        d.args,
      ])
    ).toEqual([['add-of-strings', 'incompatible-type', undefined]]);
  });

  test('executeEpsil reports the same `args`', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(ce, 'let a1 = 1; let (a1, c1) = (3, 4)');
    expect(r.diagnostics.map((d) => [d.code, d.args])).toEqual([
      ['variable-redeclaration', ['a1']],
    ]);
  });
});
