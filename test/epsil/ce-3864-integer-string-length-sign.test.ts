/**
 * CE-3864: `integerString(n, base, length)` of a negative `n` keeps the sign
 * before the digits of |n|, padded or cut to `length`, as the reference of
 * `IntegerString` says. The interpreter, the compiled code and the Epsil
 * runtime give the same text.
 */
import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

const WITNESS =
  '[integerString(-5, 10, 2), integerString(-5), integerString(-42, 10, 5)]';
const EXPECTED = ['-05', '-5', '-00042'];

/** The value of the program compiled as `epsil --compile` compiles it. */
function runCompiled(source: string): unknown {
  const result = compileEpsil(source, { structured: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program.link({ log: () => {} }).run();
}

describe('CE-3864: INTEGERSTRING WITH A LENGTH KEEPS THE SIGN', () => {
  test('the witness, interpreted', () => {
    const result = executeEpsil(new ComputeEngine(), WITNESS);
    expect(result.value.toString()).toBe(
      `[${EXPECTED.map((s) => JSON.stringify(s)).join(',')}]`
    );
  });

  test('the witness, compiled', () => {
    expect(runCompiled(WITNESS)).toEqual(EXPECTED);
  });

  test('a year before year 1, compiled with an argument', () => {
    expect(
      runCompiled(
        `function formatYear(y: integer) -> string { integerString(y, 10, 4) }
[formatYear(-44), formatYear(2024), formatYear(-12345)]`
      )
    ).toEqual(['-0044', '2024', '-2345']);
  });
});
