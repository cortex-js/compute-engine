import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-2632: a type test narrows a parameter or a local (CE-2604, CE-2634) in
// the operands of `&&` after it, in the operands of `||` after it (with the
// type of the `else` arm), and in the body of a `match` case `x: T` or
// `_ if v is T`. A case that does not match gives the later cases the type
// of the `else` arm, as a chain of `else if` does.
//

const SHAPE = 'function shape(a: real, opts: dictionary) -> real { a }';

/** The value of `call` after the definitions `defs`, and the messages of the
 * diagnostics of the definitions. */
function run(
  defs: string[],
  call: string
): { messages: string[]; value: unknown } {
  const ce = new ComputeEngine();
  const messages: string[] = [];
  for (const def of defs) {
    const r = executeEpsil(ce, def);
    for (const d of r.diagnostics ?? [])
      messages.push(
        Array.isArray(d.message) ? String(d.message[1]) : String(d.message)
      );
  }
  return { messages, value: executeEpsil(ce, call).value?.json };
}

describe('CE-2632: narrowing in the operands of && and ||', () => {
  test('the operand of && after the test', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> boolean { radius is dictionary && shape(w, radius) > 0 }',
        ],
        '[f(1, {->}), f(1, 2)]'
      )
    ).toEqual({ messages: [], value: ['List', 'True', 'False'] });
  });

  test('an operand of && two places after the test', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> boolean { radius is dictionary && w > 0 && shape(w, radius) > 0 }',
        ],
        '[f(1, {->}), f(-1, {->}), f(1, 2)]'
      )
    ).toEqual({ messages: [], value: ['List', 'True', 'False', 'False'] });
  });

  test('the operand of || after the test has the type of the else arm', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> boolean { radius is real || shape(w, radius) > 0 }',
        ],
        '[f(1, {->}), f(1, 2)]'
      )
    ).toEqual({ messages: [], value: ['List', 'True', 'True'] });
  });

  test('a local that is never assigned again', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, x: real | dictionary) -> boolean { let r = x\n r is dictionary && shape(w, r) > 0 }',
        ],
        '[f(1, {->}), f(1, 2)]'
      )
    ).toEqual({ messages: [], value: ['List', 'True', 'False'] });
  });

  test('an operand before the test is not narrowed', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> boolean { shape(w, radius) > 0 && radius is dictionary }',
        ],
        'f(1, {->})'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | real` at `radius`']);
  });

  test('an element-wise && is not narrowed: it evaluates every operand', () => {
    expect(
      run(
        [
          'function f(v: boolean | list<boolean>) { (v is list<boolean>) && v }',
        ],
        '[f(true), f([true, false])]'
      )
    ).toEqual({
      messages: [],
      value: ['List', 'False', ['List', 'True', 'False']],
    });
  });

  test('a parameter that the body assigns is not narrowed', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(radius: real | dictionary) -> boolean { radius = 2\n radius is dictionary && shape(1, radius) > 0 }',
        ],
        'f(2)'
      ).messages
    ).toEqual(['expected `dictionary`, got `dictionary | real` at `radius`']);
  });

  test('a nested call of a user `And` is not spliced into `std::And`', () => {
    expect(
      run(['function And(a, b) { true }'], 'std::And(And(false, false), true)')
    ).toEqual({ messages: [], value: 'True' });
  });
});

describe('CE-2632: narrowing in the cases of match', () => {
  test('a case `d: T` and a wildcard case', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> real { match radius {\n d: dictionary => shape(w, radius)\n _ => w + radius\n } }',
        ],
        'f(1, {->}) + f(1, 2)'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('a case `_ if v is T` and a wildcard case', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, radius: real | dictionary) -> real { match radius {\n _ if radius is real => w + radius\n _ => shape(w, radius)\n } }',
        ],
        'f(1, {->}) + f(1, 2)'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('a chain of cases over a union of three types', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(v: real | string | dictionary) -> real { match v {\n s: string => 7\n r: real => v\n _ => shape(1, v)\n } }',
        ],
        'f("a") + f(2) + f({->})'
      )
    ).toEqual({ messages: [], value: 10 });
  });

  test('a local that is never assigned again', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(w: real, x: real | dictionary) -> real { const r = x\n match r {\n d: dictionary => shape(w, r)\n _ => w + r\n } }',
        ],
        'f(1, {->}) + f(1, 2)'
      )
    ).toEqual({ messages: [], value: 4 });
  });

  test('an assignment in a case body has the narrowed type', () => {
    expect(
      run(
        [
          'function f(v: real | dictionary) -> real { let d: dictionary = {->}\n match v {\n x: dictionary => do { d = v\n 1 }\n _ => 0\n } }',
        ],
        'f({->}) + f(2)'
      )
    ).toEqual({ messages: ['d'], value: 1 });
  });

  test('a case with another pattern gives no narrowing to the later cases', () => {
    const r = run(
      [
        SHAPE,
        'function f(radius: real | dictionary) -> real { match radius {\n 2 => 0\n _ => shape(1, radius)\n } }',
      ],
      'f(3)'
    );
    expect((r.value as unknown[]).slice(0, 2)).toEqual([
      'Error',
      [
        'ErrorCode',
        "'incompatible-type'",
        "'dictionary'",
        "'dictionary | real'",
      ],
    ]);
  });

  test('a case body keeps the narrowing of an enclosing case', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(radius: real | dictionary) -> real { match radius {\n d: dictionary => match 0 {\n _ => shape(1, radius)\n }\n _ => 0\n } }',
        ],
        'f({->}) + f(2)'
      )
    ).toEqual({ messages: [], value: 1 });
  });

  test('a case body keeps the narrowing of an enclosing arm', () => {
    expect(
      run(
        [
          SHAPE,
          'function f(radius: real | dictionary) -> real { if radius is dictionary { match 0 {\n _ => shape(1, radius)\n } } else { 0 } }',
        ],
        'f({->}) + f(2)'
      )
    ).toEqual({ messages: [], value: 1 });
  });

  test('a parameter that the body assigns is not narrowed', () => {
    const r = run(
      [
        SHAPE,
        'function f(radius: real | dictionary) -> real { radius = {->}\n match radius {\n d: dictionary => shape(1, radius)\n _ => 0\n } }',
      ],
      'f(3)'
    );
    expect((r.value as unknown[]).slice(0, 2)).toEqual([
      'Error',
      [
        'ErrorCode',
        "'incompatible-type'",
        "'dictionary'",
        "'dictionary | real'",
      ],
    ]);
  });
});
