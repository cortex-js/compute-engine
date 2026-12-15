import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// A call of a name with no definition, boxed in a resolve-only region (the
// serialization of a body whose local function `y` is out of scope), gets
// the home scope of a free head and is canonical (`makeCanonicalFunctionCore`
// in `boxed-expression/box.ts`). Without it, `canonicalDivide` read a
// non-canonical operand and `toNumericValue` printed "Assertion failed".
//

const SOURCE = `function sS(z: real) -> real { z }
function f() {
  let y = z => z
  let t = z => (y(z) / sS(z))^(3 / 2) * sS(z)
  t(4)
}
f()`;

describe('A FREE CALL BOXED WHILE SERIALIZING', () => {
  let spy: jest.SpyInstance;
  beforeEach(() => {
    spy = jest.spyOn(console, 'assert');
  });
  afterEach(() => spy.mockRestore());

  const failed = () => spy.mock.calls.filter((c) => !c[0]).length;

  test('run', () => {
    expect(executeEpsil(new ComputeEngine(), SOURCE).value.toString()).toBe(
      '4'
    );
    expect(failed()).toBe(0);
  });

  test('check', () => {
    expect(checkEpsil(new ComputeEngine(), SOURCE).diagnostics).toEqual([]);
    expect(failed()).toBe(0);
  });
});
