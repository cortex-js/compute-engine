import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { signatureNotes } from '../../src/epsil/signature-notes';

//
// The notes of a diagnostic on a call that does not match the signature of
// its callee (`signatureNotes` in `src/epsil/signature-notes.ts`). The
// rendering of the notes by the command line is in `cli.test.ts`.
//
// CE-2518: a signature note names the callee of the call that failed. An
// `incompatible-type` error that another check made (`Add` refuses the sum
// of a point and a number) sits in a call that did not fail, and that call
// gets no note.
//

function notesOf(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source).diagnostics.flatMap(
    (d) => d.notes?.map((n) => n.message) ?? []
  );
}

describe('CE-2518: the signature note of an error that another check made', () => {
  test('the sum of a point and a number has no note on KeyValuePair', async () => {
    const result = await executeEpsilAsync(
      new ComputeEngine(),
      'let r = (1, 2) + 3\nr'
    );
    const messages = result.diagnostics.map((d) =>
      Array.isArray(d.message) ? d.message[1] : d.message
    );
    expect(messages).toEqual([
      'expected `tuple`, got `number`',
      'expected `tuple`, got `number`',
    ]);
    for (const d of result.diagnostics) expect(d.notes).toBeUndefined();
  });

  test('the sum as the argument of a function has no note on the function', () => {
    expect(
      notesOf('function f(x: string) -> string { x }\nf((1, 2) + 3)')
    ).toEqual([]);
    expect(
      notesOf('function f(x: number) -> number { x }\nf((1, 2) + 3)')
    ).toEqual([]);
  });

  test('an argument that the signature refuses keeps its notes', () => {
    expect(
      notesOf(
        'function foo(x: string, n: integer) -> string { x }\nfoo("a", "b")'
      )
    ).toEqual([
      '`foo` has signature `(x: string, n: integer) -> string`; parameter 2 is `n: integer`',
      '`foo` is defined here',
    ]);
  });

  test('an incompatible-type error without the operand at fault gives no note', () => {
    const ce = new ComputeEngine();
    const cause = [
      'ErrorCode',
      "'incompatible-type'",
      "'string'",
      "'number'",
    ] as const;
    const frame = { name: 'KeyValuePair', index: 1 };
    expect(
      signatureNotes(ce, ['Error', cause] as never, { enclosingFrame: frame })
    ).toEqual([]);
    // The same error with the operand at fault keeps its note.
    expect(
      signatureNotes(ce, ['Error', cause, "'x'"] as never, {
        enclosingFrame: frame,
      }).map((n) => n.message)
    ).toEqual([
      '`KeyValuePair` has signature `(key: string, value: T) -> tuple<string, T> where T`; parameter 1 is `key: string`',
    ]);
  });
});
