import { ComputeEngine } from '../../src/compute-engine.js';
import { checkEpsil } from '../../src/epsil/check-epsil.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

//
// CE-3724: a local whose first value is `opt(false)` of `type opt<T> = T |
// boolean` has the type `opt<never>` (`src/epsil/docs/types.md`, "Optional
// payloads"). The run refuses a later `opt(x)` with an integer `x`. The
// static check did not check the assignment, because it read the `never`
// argument as a type that is not settled, so the error came from the run, at
// the call of the function, with a note about `If`. Now the static check
// reports `assignment-type-mismatch` at the assignment.
//

/** The error diagnostics of the static check of `source`: the line, the
 * source text of the range and the message of each. */
function checkErrors(
  source: string
): { line: number; at: string; message: string }[] {
  return checkEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.severity === 'error')
    .map((d) => ({
      line: source.slice(0, d.range[0]).split('\n').length,
      at: source.slice(d.range[0], d.range[1]),
      message: JSON.stringify(d.message),
    }));
}

/** The messages of the error diagnostics of a run of `source`, and the value
 * of the run. */
function run(source: string): { errors: string[]; value: string } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    errors: r.diagnostics
      .filter((d) => d.severity === 'error')
      .map((d) => JSON.stringify(d.message)),
    value: r.value.toString(),
  };
}

const WITNESS = `type opt<T> = T | boolean
function firstAbove(xs: list<integer>, bound: integer) -> opt<integer> {
  let found = opt(false)
  for x in xs { if x > bound { found = opt(x) } }
  found
}
firstAbove([1, 5, 9], 4)`;

describe('CE-3724: an assignment to a local of a generic nominal type', () => {
  test('the witness: the static check reports the assignment, at line 4', () => {
    const errors = checkErrors(WITNESS);
    expect(errors).toHaveLength(1);
    expect(errors[0].line).toBe(4);
    expect(errors[0].at).toBe('found = opt(x)');
    expect(errors[0].message).toContain('assignment-type-mismatch');
    expect(errors[0].message).toContain('opt<never>');
    expect(errors[0].message).toContain('opt<integer>');
    expect(errors[0].message).not.toContain('If');
  });

  test('the witness: the run reports the same error, not at the call', () => {
    const diagnostics = executeEpsil(
      new ComputeEngine(),
      WITNESS
    ).diagnostics.filter((d) => d.severity === 'error');
    expect(diagnostics).toHaveLength(1);
    const [d] = diagnostics;
    expect(WITNESS.slice(0, d.range[0]).split('\n').length).toBe(4);
    expect(WITNESS.slice(d.range[0], d.range[1])).toBe('found = opt(x)');
    const message = JSON.stringify(d.message);
    expect(message).toContain('assignment-type-mismatch');
    expect(message).not.toContain('If');
  });

  test('a local declared `opt<integer>` takes `opt(x)`', () => {
    const src = `type opt<T> = T | boolean
function firstAbove(xs: list<integer>, bound: integer) -> opt<integer> {
  let found: opt<integer> = opt(false)
  for x in xs { if x > bound { found = opt(x) } }
  found
}
firstAbove([1, 5, 9], 4)`;
    expect(checkErrors(src)).toEqual([]);
    expect(run(src)).toEqual({ errors: [], value: 'opt(9)' });
  });

  test('a local of type `opt<never>` takes another value of the ground arm', () => {
    const src = `type opt<T> = T | boolean
function f() {
  let found = opt(false)
  found = opt(true)
  found
}
f()`;
    expect(checkErrors(src)).toEqual([]);
    expect(run(src).errors).toEqual([]);
  });

  test('a local of type `opt<integer>` takes another `opt` of an integer', () => {
    const src = `type opt<T> = T | boolean
let a = opt(2)
a = opt(5)
a`;
    expect(checkErrors(src)).toEqual([]);
    expect(run(src)).toEqual({ errors: [], value: 'opt(5)' });
  });
});
