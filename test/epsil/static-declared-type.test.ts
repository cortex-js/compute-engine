import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';
import { checkSource } from '../../src/cli/check.js';

//
// The per-statement declared-type check of the static pass
// (`declaredTypeMismatch` in `src/epsil/static-diagnostics.ts`): a `Declare`
// carrying both an annotation and an initializer is checkable without
// evaluating — report when the initializer's static type is PROVABLY
// incompatible with the annotation (disjoint types, or a closed literal that
// fails the full covariant check). Unproven means silent: unknown-typed
// values, overlapping types, and cross-statement bindings stay the run
// phase's job, so the pass is incomplete rather than unsound.
//

/** Run an Epsil program against a fresh engine and keep only the
 * static-type-error diagnostics. */
function staticErrors(source: string): string[] {
  const { diagnostics } = executeEpsil(new ComputeEngine(), source);
  return diagnostics
    .filter((d) => d.message[0] === 'static-type-error')
    .map((d) => String(d.message[1]));
}

describe('EPSIL STATIC DECLARED-TYPE CHECK — provable mismatches', () => {
  test('a disjoint literal is caught (`let s: string = 42`)', () => {
    const errors = staticErrors('let s: string = 42');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      'The value `42` of type `42` is not compatible with the declared type `string`'
    );
  });

  test('the unnamed-signature near-miss is caught, with its explanation', () => {
    const errors = staticErrors('const f : (number) -> number = x^2 + 1');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('parameters bind only when they are named');
    expect(errors[0]).toContain('(x: number) -> number');
  });

  test('an overlapping-but-wrong closed literal is caught (`let n: integer = 1.5`)', () => {
    const errors = staticErrors('let n: integer = 1.5');
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain(
      'not compatible with the declared type `integer`'
    );
  });

  test('a boolean annotation against a number literal is caught', () => {
    expect(staticErrors('let b: boolean = 42')).toHaveLength(1);
  });

  test('the bare-annotation declaration form is covered too', () => {
    expect(staticErrors('s: string = 42')).toHaveLength(1);
  });

  test('the checkSource route (editor diagnostics) reports the same', () => {
    // `checkSource` never evaluates, so before this check the mistake was
    // invisible to the VSCode extension.
    const { diagnostics } = checkSource('let s: string = 42', 'probe.epsil');
    expect(
      diagnostics.filter((d) => d.message[0] === 'static-type-error')
    ).toHaveLength(1);
  });
});

describe('EPSIL STATIC DECLARED-TYPE CHECK — unproven stays silent', () => {
  test('overlapping types are the run phase’s call', () => {
    // `y + 1` types as a number; number and integer overlap, so no static
    // claim is provable (evaluation could narrow to an integer).
    expect(staticErrors('let n: integer = y + 1\n1')).toHaveLength(0);
  });

  test('an unknown-typed initializer says nothing', () => {
    expect(staticErrors('let q: integer = f(k)\n1')).toHaveLength(0);
  });

  test('a compatible declaration is clean', () => {
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      'let s: string = "ok"\ns'
    );
    expect(diagnostics).toEqual([]);
    expect(value.string).toBe('ok');
  });

  test('a cross-statement function-valued initializer is not misjudged', () => {
    // `k` is bound by a PREVIOUS statement, which this pass deliberately does
    // not model: its type is unknown here, so no claim is made — and the
    // program runs fine.
    const { value, diagnostics } = executeEpsil(
      new ComputeEngine(),
      'const k = (x) => x + 1\nconst m : (number) -> number = k\nm(3)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('a value that holds an error gets the diagnostic of the error alone (CE-2468)', () => {
    // The value has no type to compare with the declaration until its own
    // error is corrected, so the declared-type check is left out.
    const diagnosticsOf = (source: string) =>
      executeEpsil(new ComputeEngine(), source).diagnostics;
    expect(staticErrors('let n: string = "a" * 2')).toEqual([
      'expected `number`, got `string` at `a`',
    ]);
    expect(
      diagnosticsOf('let n: string = "a" + "b"').map((d) => d.message[0])
    ).toEqual(['add-of-strings']);
    // An error in an element: the list type is not the declaration's
    // business either.
    expect(staticErrors('let n: string = [1, "a" * 2]')).toEqual([
      'expected `number`, got `string` at `a`',
    ]);
    // The same list without the error is still reported.
    expect(staticErrors('let n: string = [1, 2]')).toHaveLength(1);
  });

  test('a declaration without an annotation is skipped', () => {
    expect(staticErrors('let z = 42\nz')).toHaveLength(0);
    // Reserving a typed slot without reading it is valid.
    expect(staticErrors('let z: integer\n1')).toEqual([]);
  });
});

describe('EPSIL STATIC DECLARED-TYPE CHECK — a value that always fails (CE-4365)', () => {
  const CAUSE = 'expected `complex | infinity`, got `string` at `a`';
  const LN_NOTE =
    '`Ln` has signature `(complex | infinity, base: (complex | infinity)?) -> complex | infinity`; parameter 1 is `complex | infinity`';

  /** The message of the only static error of `let n: number = <value>`. */
  const messageOf = (definitions: string, value: string): string => {
    const errors = staticErrors(`${definitions}\nlet n: number = ${value}\n1`);
    expect(errors).toHaveLength(1);
    return errors[0];
  };

  test('the check and the run give the cause of the failure', () => {
    const source = 'function h(v) { ln(v) }\nlet n: number = h("a")\n1';
    for (const { diagnostics } of [
      checkSource(source, 'probe.epsil'),
      executeEpsil(new ComputeEngine(), source),
    ]) {
      expect(diagnostics).toHaveLength(1);
      expect(diagnostics[0]).toMatchObject({
        message: [
          'static-type-error',
          `The evaluation of \`h("a")\` always fails: ${CAUSE}`,
          'let n: number = h("a")',
          'incompatible-type',
        ],
        code: 'incompatible-type',
        args: ['complex | infinity', 'string'],
        notes: [{ message: LN_NOTE }],
      });
    }
  });

  test('the cause is the one that the run gives with the type `any`', () => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      'function h(v) { ln(v) }\nlet n: any = h("a")\n1'
    );
    expect(diagnostics.map((d) => d.message[1])).toEqual([CAUSE]);
    expect(diagnostics[0].notes?.map((n) => n.message)).toEqual([LN_NOTE]);
  });

  test.each([
    ['function g(v) { ln(v) }\nfunction h(v) { g(v) }', 'h("a")'],
    ['function h(v) { let n = ln(v); n }', 'h("a")'],
    ['function h(v, k = 2) { ln(v) + k }', 'h("a", 2)'],
    ['function h(v) { if v == "b" { ln(v) } else { 1 + ln(v) } }', 'h("a")'],
    ['function h(v) { ln(v) }', '1 + h("a")'],
    ['function h(v) { ln(v) }', '"a" |> h'],
  ])('the cause is found through %s, called by %s', (definitions, value) => {
    expect(messageOf(definitions, value)).toBe(
      `The evaluation of \`${value}\` always fails: ${CAUSE}`
    );
  });

  test.each([
    [
      'the two branches fail in different ways',
      'function h(v) { if v == "b" { ln(v) } else { v * 2 } }',
      'h("a")',
      'expected `number`, got `string` at `a`',
    ],
    [
      'an operand fails only when it runs',
      'function h(v, w) { length(v) + ln(w) }',
      'h(3, "a")',
      'expected `collection`, got `3` at `3`',
    ],
    [
      'an earlier statement fails only when it runs',
      'let q: any = 3\nfunction h(v) { let k = q[1]; k + ln(v) }',
      'h("a")',
      'expected `dictionary | indexed_collection | tuple`, got `3` at `3`',
    ],
    [
      'an earlier declaration refuses the argument',
      'function h(v) { let t: number = v; ln(v) + t }',
      'h("a")',
      'expected `number`, got `string` at `t`',
    ],
    [
      'the argument is a variable',
      'function h(v) { let w = 5; ln(v) + w }\nlet w: string = "z"',
      'h(w)',
      'expected `complex | infinity`, got `string` at `z`',
    ],
    [
      'a local has no value',
      'function h(v) { let z: number; z + ln(v) }',
      'h("a")',
      '`z` is read before it has been given a value',
    ],
    [
      'an `if` selects element by element',
      'let xs: list<number> = [1, 2, 3]\nfunction h(v) { let k = if [true, false] { xs } else { 0 }; ln(v) + k[1] }',
      'h("a")',
      'incompatible dimensions at `2 vs 3`',
    ],
  ])(
    'the check does not give a cause that is not certain, and the run gives it: %s',
    (_, definitions, value, cause) => {
      const refusal = `The evaluation of \`${value}\` can give only an error, not a value of the declared type \`number\``;
      expect(messageOf(definitions, value)).toBe(refusal);
      const { diagnostics } = executeEpsil(
        new ComputeEngine(),
        `${definitions}\nlet n: number = ${value}\n1`
      );
      expect(
        diagnostics
          .filter((d) => d.severity === 'error')
          .map((d) => d.message[1])
      ).toEqual([refusal, cause]);
    }
  );

  test.each([
    ['[v * 2]', '"a"'],
    ['1..v', '"a"'],
    ['take([1, 2, 3], v)', '"a"'],
    ['ln(v)', '["a"]'],
  ])(
    'an error that the collection `%s` holds is not the cause, with `v` = %s',
    (collection, argument) => {
      // The body continues after `k`, a collection that holds an error.
      const { diagnostics } = executeEpsil(
        new ComputeEngine(),
        `function h(v, w) { let k = ${collection}; ln(w) }\nlet n: number = h(${argument}, "b")\n1`
      );
      const errors = diagnostics.map((d) => d.message[1]);
      expect(errors).toContain(
        `The evaluation of \`h(${argument}, "b")\` can give only an error, not a value of the declared type \`number\``
      );
      expect(errors).toContain(
        'expected `complex | infinity`, got `string` at `b`'
      );
    }
  );

  test('no signature is shown when different calls can give the error', () => {
    const { diagnostics } = checkSource(
      'function h(v) { if v == "b" { ln(v) } else { sqrt(v) } }\nlet n: number = h("a")\n1',
      'probe.epsil'
    );
    expect(diagnostics.map((d) => d.message[1])).toEqual([
      `The evaluation of \`h("a")\` always fails: ${CAUSE}`,
    ]);
    expect(diagnostics[0].notes).toBeUndefined();
  });

  test('the run does not repeat the cause at a part of the value', () => {
    const { diagnostics } = executeEpsil(
      new ComputeEngine(),
      'function h(v) { ln(v) }\nlet n: number = h("a") + 1\n1'
    );
    expect(diagnostics.map((d) => d.message[0])).toEqual(['static-type-error']);
  });

  test('the search for the cause ends when each function calls the next twice', () => {
    const functions = ['function f0(v) { ln(v) }'];
    for (let i = 1; i <= 12; i++)
      functions.push(`function f${i}(v) { f${i - 1}(v) + f${i - 1}(v) }`);
    expect(messageOf(functions.join('\n'), 'f12("a")')).toContain(
      'The evaluation of `f12("a")` can give only an error'
    );
  });

  test.each([
    'if flag { h("a") }',
    'if flag { h("a") } else { if flag { h("b") } }',
  ])(
    'CE-4493: %s can skip the failure and give Missing',
    (value) => {
      const source = (flag: boolean) =>
        'function h(v) { ln(v) }\n' +
        `let flag = ${flag}\nlet n: number = ${value}\nn`;
      const checked = checkSource(source(false), 'probe.epsil');
      expect(checked.diagnostics.filter((d) => d.severity === 'error')).toEqual(
        []
      );
      const skipped = executeEpsil(new ComputeEngine(), source(false));
      expect(skipped.diagnostics.filter((d) => d.severity === 'error')).toEqual(
        []
      );
      expect(skipped.value?.json).toBe('Missing');
      const taken = executeEpsil(new ComputeEngine(), source(true));
      expect(
        taken.diagnostics
          .filter((d) => d.severity === 'error')
          .map((d) => d.message[1])
      ).toEqual([CAUSE]);
    }
  );

  test('a declared type that admits an error is not reported', () => {
    expect(
      staticErrors('function h(v) { ln(v) }\nlet n: number | error = h("a")\n1')
    ).toEqual([]);
  });
});
