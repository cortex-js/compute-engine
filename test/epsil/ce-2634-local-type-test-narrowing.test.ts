import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-2634: a type test narrows a local of a block as CE-2604 narrows a
// parameter, when the value of the local cannot change between the test and
// a read in an arm: a `const`, or a `let` that no statement of its block
// assigns. A `let` at the top level of a program is not narrowed: the host or
// a later statement can write it.
//

const SHAPE = 'function shape(a: real, opts: dictionary) -> real { a }';

/** The value of `call` after the definitions `defs`, and the messages of the
 * diagnostics of the definitions and of the call. */
function run(
  defs: string[],
  call: string
): { messages: string[]; value: unknown } {
  const ce = new ComputeEngine();
  const messages: string[] = [];
  const note = (r: ReturnType<typeof executeEpsil>): void => {
    for (const d of r.diagnostics ?? [])
      messages.push(
        Array.isArray(d.message) ? String(d.message[1]) : String(d.message)
      );
  };
  for (const def of defs) note(executeEpsil(ce, def));
  const result = executeEpsil(ce, call);
  note(result);
  return { messages, value: result.value?.json };
}

describe('CE-2634: narrowing of a local in the arm of a type test', () => {
  test('a `let` of a function body', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, x: real | dictionary) -> real { let r = x\n if r is dictionary { shape(w, r) } else { w } }',
        ],
        'f(1, {->}) + f(5, 2)'
      )
    ).toEqual({ messages: [], value: 6 });
  });

  test('a `let` with a declared type, in both arms', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, x: real | dictionary) -> real { let r: real | dictionary = x\n if r is dictionary { shape(w, r) } else { w + r } }',
        ],
        'f(1, {->}) + f(1, 2)'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('a `const` of a function body', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, x: real | dictionary) -> real { const r = x\n if r is dictionary { shape(w, r) } else { w } }',
        ],
        'f(1, {->}) + f(5, 2)'
      )
    ).toEqual({ messages: [], value: 6 });
  });

  test('a `const` at the top level of a program', () => {
    expect(
      run(
        [SHAPE],
        'const g: real | dictionary = {->}\n if g is dictionary { shape(1, g) } else { 0 }'
      )
    ).toEqual({ messages: [], value: 1 });
  });

  test('a test in a nested block', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(x: real | dictionary) -> real { let r = x\n let n = 1\n while n < 2 { n = n + 1\n if r is dictionary { n = n + shape(1, r) } }\n n }',
        ],
        'f({->}) + f(2)'
      )
    ).toEqual({ messages: [], value: 5 });
  });

  test('a function literal made in the arm', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, x: real | dictionary) -> real { let r = x\n if r is dictionary { const g = () => shape(w, r)\n g() } else { w } }',
        ],
        'f(1, {->}) + f(5, 2)'
      )
    ).toEqual({ messages: [], value: 6 });
  });

  test('a `let` assigned in the arm is not narrowed', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(x: real | dictionary) -> real { let r = x\n if r is dictionary { r = 2\n shape(1, r) } else { 1 } }',
        ],
        'f(2)'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | number` at `r`']);
  });

  test('a `let` assigned after the test is not narrowed', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(x: real | dictionary) -> real { let r = x\n let y = if r is dictionary { shape(1, r) } else { 1 }\n r = 3\n y }',
        ],
        'f(2)'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | number` at `r`']);
  });

  test('a `let` that a local function assigns is not narrowed', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(x: real | dictionary) -> real { let r = x\n function set() { r = 2 }\n if r is dictionary { set()\n shape(1, r) } else { 1 } }',
        ],
        'f(2)'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | number` at `r`']);
  });

  test('a test in a function literal of the block is not narrowed', () => {
    // `make()` runs the test before `let r`, then the arm reads the new `r`.
    expect(
      run(
        [
          SHAPE,
          'function f(x: real | dictionary) -> real { function make() { if r is real { () => 0 } else { () => shape(1, r) } }\n let k = make()\n let r: real | dictionary = x\n k() }',
        ],
        'f(2)'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | real` at `r`']);
  });

  test('a `let` at the top level of a program is not narrowed', () => {
    expect(
      run(
        [SHAPE],
        'let g: real | dictionary = {->}\n if g is dictionary { shape(1, g) } else { 0 }'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | real` at `g`']);
  });

  test('the type of an occurrence in the arm is narrowed', () => {
    const ce = new ComputeEngine();
    executeEpsil(
      ce,
      'function f(x: real | dictionary) { const r = x\n if r is real { r } else { 0 } }'
    );
    expect(ce.box('f').type.toString()).toBe('(x: dictionary | real) -> real');
    expect(executeEpsil(ce, 'f(2) + f({->})').value?.json).toBe(2);
  });
});
