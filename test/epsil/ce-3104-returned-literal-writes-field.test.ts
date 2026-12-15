import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3104: a function literal returned by a call, that assigns a field of a
// parameter of that call, is a closure over the parameter. The write
// `c.calls = …` is a write of `c` (`parameterWrites()`,
// `src/compute-engine/function-utils.ts`), as `c[1] = …` is, so the
// parameter is not replaced by its value in the literal.
//

function run(source: string): string | undefined {
  return executeEpsil(new ComputeEngine(), source).value?.toString();
}

const COUNTER = 'type counter = object{calls: integer}\n';

describe('CE-3104 A RETURNED LITERAL THAT ASSIGNS A FIELD', () => {
  test('the witness: the closure is applied and writes the object', () => {
    expect(
      run(
        COUNTER +
          'function bump(c: counter) { () => do { c.calls = c.calls + 1; c.calls } }\n' +
          'let c = counter(calls: 0)\n' +
          'let g = bump(c)\n' +
          'g()\n' +
          '(g(), c.calls)'
      )
    ).toBe('(2, 2)');
  });

  test('an untyped parameter', () => {
    expect(
      run(
        COUNTER +
          'function bump(c) { () => do { c.calls = c.calls + 1; c.calls } }\n' +
          'let g = bump(counter(calls: 10))\n' +
          'g()\n' +
          'g()'
      )
    ).toBe('12');
  });

  test('a literal bound to a name', () => {
    expect(
      run(
        COUNTER +
          'let bump = (c) => () => do { c.calls = c.calls + 1; c.calls }\n' +
          'let g = bump(counter(calls: 5))\n' +
          'g()'
      )
    ).toBe('6');
  });

  test('two closures of one call share the parameter', () => {
    expect(
      run(
        COUNTER +
          'function pair(c: counter) { (() => do { c.calls = c.calls + 1; 0 }, () => c.calls) }\n' +
          'let p = pair(counter(calls: 0))\n' +
          'p[1]()\n' +
          'p[1]()\n' +
          'p[2]()'
      )
    ).toBe('2');
  });

  // Unchanged: a literal that only reads the field gets the value of the
  // parameter, and one that assigns the parameter itself keeps it.
  test('a literal that reads the field', () => {
    expect(
      run(
        COUNTER +
          'function peek(c: counter) { () => c.calls + 1 }\n' +
          'let g = peek(counter(calls: 4))\n' +
          'g()'
      )
    ).toBe('5');
  });

  // A record is not an object: its fields cannot be assigned.
  test('a record argument is an error', () => {
    expect(
      run(
        'function bump(c) { () => do { c.calls = 1; 0 } }\n' +
          'let g = bump({calls: 10})\n' +
          'g()'
      )
    ).toMatch(/immutable-value-assignment/);
  });

  test('a literal that assigns the parameter', () => {
    expect(
      run(
        'function mk(n) { () => do { n = n + 1; n } }\n' +
          'let g = mk(5)\n' +
          'g()\n' +
          'g()'
      )
    ).toBe('7');
  });
});
