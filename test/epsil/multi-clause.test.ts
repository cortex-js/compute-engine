import { operand } from '../../src/math-json/utils';
import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { checkSource } from '../../src/cli/check';

//
// Phase 2 of the function-polymorphism design
// (docs/TYPE-SYSTEM.md §4.5–§4.6): the
// Epsil surface of multi-clause function definitions.
//
// - Literal parameters (`f(0) = 1`, `f("yes") = …`, `f(true) = …`) in BOTH
//   definition forms, lowered to anonymous value-typed parameters
//   `["Typed", "literalParam_<n>", {str: "<value>"}]` (§4.5).
// - Definition statements lower to `DefineFunction` and ACCUMULATE clauses
//   (D6); a plain assignment still full-replaces.
// - `About(f)` lists the clause set with the two v1 annotations (§4.6).
// - Serialization renders the literal spelling back — generated parameter
//   names never surface.
//

function run(source: string): ReturnType<typeof executeEpsil> & {
  text: string;
} {
  const ce = new ComputeEngine();
  const result = executeEpsil(ce, source);
  return { ...result, text: result.value.toString() };
}

/** Parse (no diagnostics allowed) and return the MathJSON, offsets stripped. */
function lowered(source: string): unknown {
  const [expr, diags] = parseEpsil(source);
  expect(diags).toEqual([]);
  return strip(operand(expr, 1)!);
}

function strip(e: unknown): unknown {
  if (Array.isArray(e)) return e.map(strip);
  if (typeof e === 'object' && e !== null) {
    const o = e as Record<string, unknown>;
    if ('fn' in o) return (o.fn as unknown[]).map(strip);
    if ('sym' in o) return o.sym;
    if ('str' in o) return { str: o.str };
    if ('num' in o) {
      const n = Number(o.num);
      return Number.isFinite(n) ? n : { num: o.num };
    }
    return o;
  }
  return e;
}

describe('EPSIL MULTI-CLAUSE — literal parameter lowering (§4.5)', () => {
  test('a number literal parameter (math form)', () => {
    expect(lowered('f(0) = 1')).toEqual([
      'DefineFunction',
      'f',
      ['Function', 1, ['Typed', 'literalParam_1', { str: '0' }]],
    ]);
  });

  test('a negative decimal literal parameter', () => {
    expect(lowered('f(-2.5) = 0')).toEqual([
      'DefineFunction',
      'f',
      ['Function', 0, ['Typed', 'literalParam_1', { str: '-2.5' }]],
    ]);
  });

  test('a string literal parameter, mixed with a symbol parameter', () => {
    expect(lowered('h("yes", x) = x')).toEqual([
      'DefineFunction',
      'h',
      ['Function', 'x', ['Typed', 'literalParam_1', { str: '"yes"' }], 'x'],
    ]);
  });

  test('a boolean literal parameter (block form)', () => {
    expect(lowered('function g(true) { 1 }')).toEqual([
      'DefineFunction',
      'g',
      ['Function', ['Block', 1], ['Typed', 'literalParam_1', { str: 'true' }]],
    ]);
  });

  test('repeated literal parameters get distinct generated names', () => {
    expect(lowered('f(0, 0) = 1')).toEqual([
      'DefineFunction',
      'f',
      [
        'Function',
        1,
        ['Typed', 'literalParam_1', { str: '0' }],
        ['Typed', 'literalParam_2', { str: '0' }],
      ],
    ]);
  });

  test('an interpolated string is not a literal parameter', () => {
    const [, diags] = parseEpsil('f("a{x}b") = 1');
    expect(diags.map((d) => d.message[0] ?? d.message)).toContain(
      'literal-expected'
    );
  });

  test('Infinity and NaN are literal parameters (lowered to oo/NaN)', () => {
    // Both are numeric LITERALS in expression position, so the literal
    // reading is the consistent one — unlike `Pi`, a symbol everywhere,
    // which stays a parameter name.
    // NaN lowers to the CAPITALIZED `NaN`, the type grammar's value-literal
    // spelling. The lowercase `nan` names the not-a-number PRIMITIVE type, so
    // it would declare an ordinary typed parameter instead of a clause the
    // dispatcher matches against the NaN value.
    expect(lowered('f(Infinity) = 1')).toEqual([
      'DefineFunction',
      'f',
      ['Function', 1, ['Typed', 'literalParam_1', { str: 'oo' }]],
    ]);
    expect(lowered('f(-Infinity) = 2')).toEqual([
      'DefineFunction',
      'f',
      ['Function', 2, ['Typed', 'literalParam_1', { str: '-oo' }]],
    ]);
    expect(lowered('f(NaN) = 3')).toEqual([
      'DefineFunction',
      'f',
      ['Function', 3, ['Typed', 'literalParam_1', { str: 'NaN' }]],
    ]);
  });

  test('`oo` is an input alias for Infinity (canonical output spelling)', () => {
    // Expression position: `oo` is the infinity literal.
    expect(lowered('x + oo')).toEqual(['Add', 'x', { num: '+Infinity' }]);
    // Parameter position: same lowering as `f(Infinity)`.
    expect(lowered('f(oo) = 1')).toEqual([
      'DefineFunction',
      'f',
      ['Function', 1, ['Typed', 'literalParam_1', { str: 'oo' }]],
    ]);
    expect(lowered('f(-oo) = 2')).toEqual([
      'DefineFunction',
      'f',
      ['Function', 2, ['Typed', 'literalParam_1', { str: '-oo' }]],
    ]);
    // Serialization is canonical: `oo` in, `Infinity` out.
    const [e] = parseEpsil('f(oo) = 1');
    expect(serializeEpsil(e)).toBe('f(Infinity) = 1');
    // The CANONICAL type-text spellings (what `typeToString` emits for a
    // box-route marker) render the literal too — never the generated name.
    expect(
      serializeEpsil([
        'DefineFunction',
        'f',
        ['Function', 1, ['Typed', 'literalParam_1', { str: 'Infinity' }]],
      ])
    ).toBe('f(Infinity) = 1');
    expect(
      serializeEpsil([
        'DefineFunction',
        'f',
        ['Function', 1, ['Typed', 'literalParam_1', { str: 'NaN' }]],
      ])
    ).toBe('f(NaN) = 1');
  });

  test('`oo` in match-pattern position is the Infinity literal, not a binding', () => {
    const { text, diagnostics } = run(`
match 5 {
  oo => 1
  _ => 3
}`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('3');
    // Note the subject must BE +Infinity — `1 / 0` is ComplexInfinity
    // (`~oo`), which the positive-infinity literal correctly refuses.
    const inf = run(`
match Infinity {
  oo => "infinite"
  _ => "finite"
}`);
    expect(inf.value.toString()).toContain('infinite');
  });

  test('the generated-name prefix is reserved for user parameters', () => {
    // A user parameter wearing the reserved prefix would be
    // indistinguishable from a generated one (serialization would drop
    // its name), so it is rejected at parse time.
    const [, diags] = parseEpsil('f(literalParam_1: integer) = 1');
    expect(diags.map((d) => d.message[0] ?? d.message)).toContain(
      'reserved-word'
    );
  });

  test('a string parameter with control characters round-trips', () => {
    const src = 'f("a\\nb") = 1';
    const [expr, diags] = parseEpsil(src);
    expect(diags).toEqual([]);
    const out = serializeEpsil(expr);
    expect(out).toBe(src);
    const [expr2, diags2] = parseEpsil(out);
    expect(diags2).toEqual([]);
    expect(strip(expr2)).toEqual(strip(expr));
  });
});

describe('EPSIL MULTI-CLAUSE — accumulation and dispatch', () => {
  test('the §1 acceptance case: fib from three clauses', () => {
    const { text, diagnostics } = run(`
fib(0) = 0
fib(1) = 1
fib(n: integer) = fib(n - 1) + fib(n - 2)
fib(10)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('55');
  });

  test('both definition forms accumulate onto the same function', () => {
    const { text, diagnostics } = run(`
function fact(0) { 1 }
fact(n: integer) = n * fact(n - 1)
fact(5)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('120');
  });

  test('most-specific wins regardless of declaration order', () => {
    const { text, diagnostics } = run(`
f(n: integer) = n + 1
f(0) = 100
f(0)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('100');
  });

  test('boolean literal clauses dispatch on an evaluated condition', () => {
    const { text, diagnostics } = run(`
b(true) = "yes"
b(false) = "no"
b(2 > 1)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('"yes"');
  });

  test('string literal clauses dispatch by value', () => {
    const { text, diagnostics } = run(`
mode("fast") = 1
mode("slow") = 2
mode(s: string) = 0
mode("slow")`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('2');
  });

  test('a same-signature redefinition within ONE program is refused', () => {
    // REDEFINITION DISCIPLINE (user ruling 2026-08-14). This test previously
    // asserted the opposite and called itself "notebook re-run", but a re-run
    // is a SEPARATE program — a third statement of the same program is not one
    // (see the next test for the real gesture). Within one program, a second
    // clause at an identical parameter list silently discarded the first, and
    // that is exactly the value-changing overwrite the ruling refuses.
    const { diagnostics } = run(`
g(0) = 100
g(x: integer) = x + 1
g(0) = 999
g(0)`);
    expect(
      diagnostics.some((d) =>
        JSON.stringify(d.message).includes('function-redefinition')
      )
    ).toBe(true);
  });

  test('the same redefinition ACROSS programs replaces the clause (notebook re-run)', () => {
    // The real notebook gesture: re-running an edited cell is its own
    // compilation unit, so it replaces last-wins with no diagnostic.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'g(0) = 100');
    executeEpsil(ce, 'g(x: integer) = x + 1');
    const edited = executeEpsil(ce, 'g(0) = 999');
    expect(edited.diagnostics).toEqual([]);
    expect(executeEpsil(ce, 'g(0)').value.toString()).toBe('999');
    // ...and the OTHER clause is untouched by the replacement.
    expect(executeEpsil(ce, 'g(5)').value.toString()).toBe('6');
  });

  test('clauses accumulate onto a DECLARED signature (declare-then-define)', () => {
    // The prescribed shape for a recursive definition: each clause is an ARM
    // of the declaration (`0 <: number`), never a function-subtype of it.
    const { text, diagnostics } = run(`
let fact: (number) -> number
fact(0) = 1
fact(n: integer) = n * fact(n - 1)
fact(5)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('120');
  });

  test('a clause parameter may be left BARE under a declaration', () => {
    // The declaration is authoritative for parameters, not only for the
    // result: a bare parameter takes the declared type at its position. Before
    // that held, this program failed outright — `n` inferred `unknown`, so
    // `n - 1` widened to `number` and the recursive self-call was rejected
    // against the very declaration written to make it check ("the clause
    // "(unknown) -> integer" is not an arm of the declared type"). Annotating
    // the parameter a second time was the only way through.
    const { text, diagnostics } = run(`
let fact: (integer) -> integer
fact(0) = 1
fact(n) = n * fact(n - 1)
fact(5)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('120');
  });

  test('a bare parameter does not weaken the declared domain', () => {
    // Ascribing the declared type onto a BARE parameter must not make the
    // symbol's own type wider than the declaration: a second bare clause is the
    // SAME clause, so it is refused as a redefinition rather than appended as
    // an `(unknown) -> …` arm. The shape to watch for is the nonsense
    // intersection `((n: integer) -> integer) & ((unknown) -> number)`.
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      ce,
      'let f: (integer) -> integer\nf(n) = 1\nf(m) = 2'
    );
    expect(JSON.stringify(diagnostics)).toContain('function-redefinition');
    expect(ce.box('f').type.toString()).toBe('(integer) -> integer');
    expect(executeEpsil(ce, 'f(1)').value.toString()).toBe('1');
  });

  test('an explicit `x: unknown` annotation is a bare parameter', () => {
    // A parameter declared `unknown` is a parameter with no declaration, on
    // every route (user decision 2026-10-30, recorded with GitHub issue
    // #488). So `f(x: unknown) = 1` narrows nothing, and is accepted under
    // the declaration as `f(x) = 1` is. An annotation that narrows, such as
    // `string`, is still checked (see the next test).
    for (const param of ['x', 'x: unknown']) {
      const ce = new ComputeEngine();
      const { value, diagnostics } = executeEpsil(
        ce,
        `let f: (integer) -> integer\nf(${param}) = 1\nf(1)`
      );
      expect(diagnostics).toEqual([]);
      expect(value.toString()).toBe('1');
      expect(ce.box('f').type.toString()).toBe('(integer) -> integer');
    }
  });

  test('an ANNOTATED clause parameter is still checked against the declaration', () => {
    // The relaxation is only for a parameter that narrows NOTHING. A parameter
    // the author annotated states an arm, and an arm outside the declared
    // domain is still the loud `invalid-clause-definition` — otherwise the
    // check the declaration exists to perform would have become vacuous.
    const ce = new ComputeEngine();
    const { diagnostics } = executeEpsil(
      ce,
      'let k: (integer) -> integer\nk(n) = 1\nk(s: string) = 2\nk(1)'
    );
    expect(JSON.stringify(diagnostics)).toContain('invalid clause definition');
  });

  test('a paired signature is a contract and a value declaration is a separate declaration', () => {
    const paired =
      'let h: (x: integer) -> integer\nfunction h(u: string) { 1 }\nh(u: "a")';
    const refused = executeEpsil(new ComputeEngine(), paired);
    expect(
      refused.diagnostics
        .filter((d) => d.message[0] === 'runtime-error')
        .map((d) => d.message.at(-1))
    ).toEqual(['invalid-clause-definition']);
    expect(JSON.stringify(refused.value.json)).toContain(
      'argument-name-unknown'
    );
    expect(
      checkSource(paired).diagnostics.map((d) => d.message.at(-1))
    ).toEqual(['argument-name-unknown']);

    const value =
      'let h: (x: integer) -> integer = (x: integer) => x\nfunction h(u: string) { 1 }\nh(u: "a")';
    const conflict = executeEpsil(new ComputeEngine(), value);
    expect(conflict.diagnostics.map((d) => d.message.at(-1))).toEqual([
      'variable-redeclaration',
      'argument-name-unknown',
    ]);
    expect(JSON.stringify(conflict.value.json)).toContain(
      'argument-name-unknown'
    );
    const first = executeEpsil(
      new ComputeEngine(),
      value.replace('h(u: "a")', 'h(x: 3)')
    );
    expect(first.diagnostics.map((d) => d.message.at(-1))).toEqual([
      'variable-redeclaration',
    ]);
    expect(first.value.json).toBe(3);

    const accepted = run(
      'let h: (x: integer) -> integer\nfunction h(x: integer) { x + 1 }\nh(x: 3)'
    );
    expect(accepted.diagnostics).toEqual([]);
    expect(accepted.text).toBe('4');
  });

  test('a plain assignment full-replaces the whole clause set (D6)', () => {
    const { text, diagnostics } = run(`
f(0) = 1
f(n: integer) = n + 1
f = x => 42
f(0)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('42');
  });

  test('an ALIAS type’s same-name function accumulates clauses (nominal §4.5)', () => {
    // An alias's same-name function is an ordinary function — unlike a
    // nominal type, whose name means the smart constructor. The first
    // definition replaces the minted identity constructor; later ones
    // accumulate.
    const ce = new ComputeEngine();
    const r1 = executeEpsil(
      ce,
      `type alias flag = boolean
flag(true) = 1
flag(false) = 0
flag(true)`
    );
    expect(r1.diagnostics).toEqual([]);
    expect(r1.value.toString()).toBe('1');
    const r2 = executeEpsil(ce, 'flag(false)');
    expect(r2.diagnostics).toEqual([]);
    expect(r2.value.toString()).toBe('0');
  });

  test('a NOMINAL type’s same-name function stays the constructor (§4.7)', () => {
    const { value, diagnostics } = run(`
type point = tuple<integer, integer>
function point(a: integer) { (a, a) }
point(7)`);
    expect(diagnostics).toEqual([]);
    expect(value.type.toString()).toBe('point');
  });

  test('Infinity and NaN clauses dispatch — "match only themselves"', () => {
    const { text, diagnostics } = run(`
f(Infinity) = 1
f(-Infinity) = 2
f(NaN) = 3
f(x: number) = 0
f(Infinity) + 10 * f(-Infinity) + 100 * f(NaN) + 1000 * f(5)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('321');
  });

  test('a post-evaluation miss is the no-matching-clause error value (D7)', () => {
    // `Floor(2.5) + 3` is statically an integer — admission is undecidable
    // against the value clauses, so the call passes validation; evaluation
    // reveals `6`, which every clause refutes.
    const { text } = run(`
f(0) = 1
f(1) = 2
f(Floor(2.5) + 3)`);
    expect(text).toContain('no-matching-clause');
  });
});

describe('A CALLER BETWEEN TWO CLAUSES (CE-3886)', () => {
  const STRING_CLAUSE = 'function neg(x: string) { "s" }';
  const NUMBER_CLAUSE = 'function neg(x: number) -> number { -x }';

  /** The value of `source`, and the codes of the diagnostics of the run and
   * of the static check. */
  function both(source: string) {
    const { text, diagnostics } = run(source);
    return {
      text,
      run: diagnostics.map((d) => d.message.at(-1)),
      check: checkSource(source).diagnostics.map((d) => d.message.at(-1)),
    };
  }
  const clean = (text: string) => ({ text, run: [], check: [] });

  test('the call is checked against the clause declared after the caller', () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    try {
      const source = `function neg(x: string) { "s" }
function f(y: real) { neg(y) }
function neg(x: number) -> number { -x }
print(f(2))`;
      expect(checkSource(source).diagnostics).toEqual([]);
      expect(run(source).diagnostics).toEqual([]);
      expect(log.mock.calls.map((args) => args.join(' '))).toEqual(['-2']);
    } finally {
      log.mockRestore();
    }
  });

  test('a call that no clause accepts is still an error', () => {
    const source = `${STRING_CLAUSE}
function f(y: boolean) { neg(y) }
${NUMBER_CLAUSE}
f(true)`;
    const { diagnostics } = checkSource(source);
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message.at(-1)).toBe(
      'expected `number | string`, got `boolean`'
    );
  });

  test('the caller has the result type of the clause that is selected', () => {
    expect(
      both(`${STRING_CLAUSE}
function f(y: real) { let q: number = neg(y); q }
${NUMBER_CLAUSE}
f(2)`)
    ).toEqual(clean('-2'));
  });

  test('the caller is installed for the calls of its own clients', () => {
    expect(
      both(`${STRING_CLAUSE}
function f(y: real) { neg(y) }
function g(z: real) { let q: number = f(y: z); q }
${NUMBER_CLAUSE}
g(2)`)
    ).toEqual(clean('-2'));
    // A clause of the caller after the first one.
    expect(
      both(`${STRING_CLAUSE}
function f(y: real) { neg(y) }
${NUMBER_CLAUSE}
function f(y: string) { neg(y) }
[f(2), f("a")]`)
    ).toEqual(clean('[-2,"s"]'));
    expect(
      both(`${STRING_CLAUSE}
function f(y: real) { neg(y) }
${NUMBER_CLAUSE}
f("a")`).check
    ).toEqual(['expected `real`, got `string`']);
  });

  test('two functions that call each other', () => {
    expect(
      both(`function ev(x: string) { "s" }
function od(n: number) { if n == 0 { false } else { ev(n - 1) } }
function ev(n: number) { if n == 0 { true } else { od(n: n - 1) } }
[ev(4), od(4), ev("a")]`)
    ).toEqual(clean('[True,False,"s"]'));
  });

  test('a later clause can call the caller by argument name', () => {
    // The caller stays before the later clause: a function defined later
    // cannot be called with argument names.
    expect(
      both(`${STRING_CLAUSE}
function r(a, b) { a - b }
function neg(x: number) { r(b: 1, a: x) }
neg(5)`)
    ).toEqual(clean('4'));
  });

  test('the effects of the later clause count for a declared caller', () => {
    expect(
      both(`${STRING_CLAUSE}
function f(y: real) pure { neg(y) }
function neg(x: number) { random() * x }
f(2)`).check
    ).toEqual(['incompatible-type']);
  });

  test('a duplicate clause of the caller is refused', () => {
    expect(
      checkSource(`${STRING_CLAUSE}
function f(y: real) { neg(y) }
${NUMBER_CLAUSE}
function f(z: real) { 3 }
f(2)`).diagnostics.map((d) => d.message[0])
    ).toEqual(['function-redefinition']);
  });

  test('a correct body that calls a function defined later keeps its value', () => {
    // The static check does not show the failure of a second read of `a`: the
    // value of the run does (CE-4132).
    const source = `${STRING_CLAUSE}
function h(x: number) -> number { x + 1 }
function a(y) { neg(y); h(b(y)) }
function b(y: any) { neg(y) }
${NUMBER_CLAUSE}
a(2)`;
    expect(both(source)).toEqual(clean('-1'));
    // Also when an earlier program defined that function.
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function b(y) { 1 }');
    const { value, diagnostics } = executeEpsil(ce, source);
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('-1');
  });

  test('the first clause is in an earlier program', () => {
    const ce = new ComputeEngine();
    expect(executeEpsil(ce, STRING_CLAUSE).diagnostics).toEqual([]);
    const { value, diagnostics } = executeEpsil(
      ce,
      `function f(y: real) { neg(y) }
${NUMBER_CLAUSE}
f(2)`
    );
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('-2');
  });

  test('a program run twice in one engine', () => {
    const ce = new ComputeEngine();
    const source = `${STRING_CLAUSE}
function f(y: real) { neg(y) }
${NUMBER_CLAUSE}
f(2)`;
    for (let i = 0; i < 2; i++) {
      const { value, diagnostics } = executeEpsil(ce, source);
      expect(diagnostics).toEqual([]);
      expect(value.toString()).toBe('-2');
    }
  });
});

describe('EPSIL MULTI-CLAUSE — clause effect uniformity (D5)', () => {
  test('a conflicting explicit specifier is incompatible-clause-effects', () => {
    const { text } = run(`
function f(x: integer) random -> integer { Random(Range(1, x)) }
function f(0) pure -> integer { 1 }`);
    expect(text).toContain('incompatible-clause-effects');
  });

  test('an omitted specifier adopts the established row', () => {
    const { text, diagnostics } = run(`
function f(x: integer) random -> integer { Random(Range(1, x)) }
f(0) = 1
f(0)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('1');
  });
});

// The effects that a declaration states bound the effects of each clause: a
// clause can have fewer effects, and one that has more is refused with the
// error of a function with one definition.
describe('EPSIL MULTI-CLAUSE — a declaration that states effects (CE-4108)', () => {
  /** The value of a run, and the errors of the static check and of the run. */
  function outcome(source: string) {
    const errors = (
      diagnostics: ReturnType<typeof run>['diagnostics']
    ): string[] => diagnostics.map((d) => `${d.message[3]}: ${d.message[1]}`);
    const { text, diagnostics } = run(source);
    return {
      value: text,
      check: errors(checkSource(source).diagnostics),
      run: errors(diagnostics),
    };
  }
  const clean = (value: string) => ({ value, check: [], run: [] });
  const RANDOM = 'let w: (number) random -> number';

  test('the clauses have fewer effects than the declaration', () => {
    const source = `let w: (number) random -> number
function w(0) { 1 }
function w(n) { n }
w(0)`;
    expect(outcome(source)).toEqual(clean('1'));

    const ce = new ComputeEngine();
    executeEpsil(ce, source);
    expect(ce.symbol('w').type.toString()).toBe('(number) random -> number');
  });

  test('a clause that has an effect outside the declaration is refused', () => {
    const error =
      'incompatible-type: expected `random effects`, got `console effects`';
    expect(
      outcome(`let w: (number) random -> number
function w(0) { print(1); 1 }
function w(n) { n }
w(0)`)
    ).toEqual({ value: '0', check: [error], run: [error] });
    // Also when it is not the first clause.
    expect(
      outcome(`${RANDOM}
function w(n) { n }
function w(0) { print(1); 1 }
w(0)`)
    ).toEqual({ value: '0', check: [error], run: [error] });
    // Also when its specifier states the effect.
    expect(
      outcome(`${RANDOM}
function w(0) console { 1 }
function w(n) { n }
w(0)`)
    ).toEqual({ value: '0', check: [error], run: [error] });
  });

  test.each([
    ['pure', 'random', 'w(0) + w(4)', '5'],
    ['random', 'pure', 'w(0) + w(4)', '5'],
    ['pure', '', 'w(0) + w(4)', '5'],
  ])(
    'the specifier of each clause can be narrower: `%s`, `%s`',
    (first, second, call, value) => {
      expect(
        outcome(`${RANDOM}
function w(0) ${first} { 1 }
function w(n) ${second} { n }
${call}`)
      ).toEqual(clean(value));
    }
  );

  test('a clause that breaks its own specifier is refused', () => {
    const { check } = outcome(`${RANDOM}
function w(0) pure { random() }
function w(n) { n }`);
    expect(check).toHaveLength(1);
    expect(check[0]).toMatch(/^incompatible-clause-effects/);
  });

  test.each([
    // The clause covers the declared domain, alone and before another clause.
    ['function w(n) pure { random() }'],
    ['function w(n) pure { random() }\nfunction w(0) { 1 }'],
    // A call of the function can select a clause that draws.
    ['function w(0) { random() }\nfunction w(n) pure { w(0) }'],
    ['function w(n) pure { w(0) }\nfunction w(0) { random() }'],
  ])('a specifier that the body breaks is refused: %s', (clauses) => {
    const { check, run } = outcome(`${RANDOM}\n${clauses}\n1`);
    expect(check).toHaveLength(1);
    expect(check[0]).toMatch(/^incompatible-clause-effects/);
    expect(run[0]).toBe(check[0]);
  });

  test('a draw is known when the declared effects are `any`', () => {
    const drawsRandom = (clauses: string) => {
      const ce = new ComputeEngine();
      executeEpsil(ce, `let w: (number) any -> number\n${clauses}`);
      return ce.lookupDefinition('w')!['operator'].drawsRandom;
    };
    expect(
      drawsRandom('function w(0) { random() }\nfunction w(n) { n }')
    ).toBe(true);
    expect(drawsRandom('function w(0) { 1 }\nfunction w(n) { n }')).toBe(false);
  });

  test('a `pure: false` flag of the host is not an effect declaration', () => {
    const ce = new ComputeEngine();
    ce.declare('w', {
      signature: '(number) -> number',
      pure: false,
      evaluate: ce.box(['Function', 'n', 'n']),
    });
    const { diagnostics } = executeEpsil(
      ce,
      'let c = 0\nfunction w(0) { c = c + 1; 1 }'
    );
    expect(diagnostics.map((d) => d.message[3])).toEqual([
      'scope-not-declared',
    ]);
  });

  test('a recursive clause and a call of a later function', () => {
    expect(
      outcome(`${RANDOM}
function w(0) { 1 }
function w(n) { n * w(n - 1) }
w(4)`)
    ).toEqual(clean('24'));
    expect(
      outcome(`${RANDOM}
function w(0) { h(1) }
function h(n) { n }
function w(n) { n }
w(0)`)
    ).toEqual(clean('1'));
  });

  test('declared `any` and several declared effects', () => {
    expect(
      outcome(`let w: (number) any -> number
function w(0) { 1 }
function w(n) { n }
w(0)`)
    ).toEqual(clean('1'));
    expect(
      outcome(`let w: (number) random console -> number
function w(0) { print(1); 1 }
function w(n) { n }
w(3)`)
    ).toEqual(clean('3'));
  });

  test('a definition with one clause in clause storage', () => {
    expect(
      outcome(`let w: (number, number) random -> number
function w(a, b) commutative { a + b }
w(3, 4)`)
    ).toEqual(clean('7'));
    expect(
      outcome(`${RANDOM}
hold function w(n) { n }
w(3)`)
    ).toEqual(clean('3'));
  });

  test('the effects of a host literal do not bound the clauses', () => {
    // The declaration states no effect: `random` is the effect of the literal.
    const ce = new ComputeEngine();
    ce.declare('w', {
      signature: '(number) -> number',
      evaluate: ce.box(['Function', ['Random'], 'n']),
    });
    expect(executeEpsil(ce, 'function w(0) { print(1); 1 }').diagnostics).toEqual(
      []
    );
    expect(ce.symbol('w').type.toString()).toBe(
      '(number) console random -> number'
    );
    expect(executeEpsil(ce, 'w(0)').value.toString()).toBe('1');
  });
});

describe('EPSIL MULTI-CLAUSE — About clause listing (§4.6)', () => {
  test('clauses list in declaration order, literal params by their spelling', () => {
    const { text, diagnostics } = run(`
f(0) = 100
f(n: integer) = n + 1
About(f)`);
    expect(diagnostics).toEqual([]);
    expect(text).toContain('multi-clause function (2 clauses)');
    expect(text).toContain('clause 1: (0) ->');
    expect(text).toContain('clause 2: (n: integer) ->');
    // The generated parameter name never surfaces.
    expect(text).not.toContain('literalParam');
  });

  test('finite coverage: a boolean clause covered by true/false clauses', () => {
    const { text } = run(`
f(true) = 1
f(false) = 0
function f(b: boolean) { 2 }
About(f)`);
    expect(text).toContain('unreachable (covered)');
  });

  test('tie overlap: incomparable clauses that share points', () => {
    const { text } = run(`
g(x: integer, y: number) = 1
g(x: number, y: integer) = 2
About(g)`);
    expect(text).toContain(
      'overlaps clause 1; declaration order decides in the overlap'
    );
  });

  test('a single-clause function keeps today’s About (no clause listing)', () => {
    const { text } = run(`
f(x) = x + 1
About(f)`);
    expect(text).not.toContain('multi-clause function');
  });
});

describe('EPSIL MULTI-CLAUSE — serialization round-trip (§4.5)', () => {
  test.each([
    'f(0) = 1',
    'k(-2.5) = 0',
    'h("yes", x) = x',
    'function g(true) {1}',
    'f(0, 0) = 1',
    'f(Infinity) = 1',
    'f(-Infinity) = 2',
    'f(NaN) = 3',
  ])('%s round-trips through serializeEpsil', (src) => {
    const [expr, diags] = parseEpsil(src);
    expect(diags).toEqual([]);
    const out = serializeEpsil(expr);
    expect(out).toBe(src);
    const [expr2, diags2] = parseEpsil(out);
    expect(diags2).toEqual([]);
    expect(strip(expr2)).toEqual(strip(expr));
  });
});

describe('EPSIL MULTI-CLAUSE — glyph aliases (π, ∞)', () => {
  test('∞ is the Infinity literal in every position', () => {
    const { text, diagnostics } = run(`
f(∞) = 1
f(-∞) = 2
f(x: number) = 0
f(∞) + 10 * f(-∞) + 100 * f(7)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('21');
    // Serialization is canonical.
    const [e] = parseEpsil('f(∞) = 1');
    expect(serializeEpsil(e)).toBe('f(Infinity) = 1');
    // Reserved like the ASCII spelling.
    const [, d] = parseEpsil('let ∞ = 5');
    expect(d.map((x) => x.message[0] ?? x.message)).toContain('reserved-word');
  });

  test('π resolves to the constant in expression position', () => {
    const { value, diagnostics } = run('N(π)');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBeCloseTo(Math.PI, 12);
  });
});

describe('EPSIL MULTI-CLAUSE — broadcast over collections', () => {
  test('a recursive clause set maps over a range through the pipe operator', () => {
    // The README-style program: a general clause, a numeric range, `map` and
    // a reducer. A clause set binds a collection argument whole, also when a
    // clause declares `broadcastable<T>` (the overload-set exception of
    // `docs/plans/2026-11-28-parameter-binding-model.md`, section 2), and
    // the whole range never reaches a base clause, so the pipe maps with
    // `map`.
    const { text, diagnostics } = run(`
// Fibonacci

// Multi-clause function definition
fib(0) = 0
fib(1) = 1
fib(n) = fib(n - 1) + fib(n - 2)

// Numeric range, map, and pipe operators to chain operations
5..10 |> map(fib) |> Sum
`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('136');
  });

  test('a list argument maps element-wise', () => {
    const { text, diagnostics } = run(`
fib(0) = 0
fib(1) = 1
fib(n: integer) = fib(n - 1) + fib(n - 2)
map(fib, [5, 6])`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('[5,8]');
  });

  test('a typed scalar clause still maps over a range through the pipe', () => {
    // `map` calls the clause set once per element, so a strict `n: integer`
    // clause receives each integer of the range.
    const { text, diagnostics } = run(`
fib(0) = 0
fib(1) = 1
fib(n: integer) = fib(n - 1) + fib(n - 2)
5..10 |> map(fib) |> Sum
`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('136');
  });

  test('a typed scalar clause maps over a list argument', () => {
    const { text, diagnostics } = run(`
h(0) = 0
h(n: broadcastable<integer>) = n + 1
h([5, 6])`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('[6,7]');
  });

  test('a typed scalar clause still refuses a non-numeric element', () => {
    // The static type of the list does not fit `broadcastable<integer>`, so
    // the call is refused at boxing.
    const { text, diagnostics } = run(`
h(0) = 0
h(n: broadcastable<integer>) = n + 1
h([5, "a"])`);
    expect(diagnostics.map((d) => d.code)).toEqual(['incompatible-type']);
    expect(text).toBe(
      'Error(ErrorCode("incompatible-type", "broadcastable<integer>", "list<integer | string>"), [5,"a"])'
    );
  });

  test('a typed scalar clause set maps an empty list to an empty list', () => {
    // The generic operator broadcast (step 2 of `_computeValue`) answers
    // `Nothing` for a zero-element source; the user-function arm (step 2b)
    // answers `[]`. A `broadcastable` clause set must take the user-function
    // arm, like a function literal does.
    const { text, diagnostics } = run(`
h(0) = 0
h(n: broadcastable<integer>) = n + 1
h([])`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('[]');
  });

  test('an untyped clause set maps an empty list to an empty list', () => {
    const { text, diagnostics } = run(`
h(0) = 0
h(n) = n + 1
h([])`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('[]');
  });

  test('a clause taking a list binds it whole (no broadcast)', () => {
    const { text, diagnostics } = run(`
len(0) = 0
len(xs: list<number>) = Length(xs)
len([1, 2, 3])`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('3');
  });

  test('a hold function receives a list expression whole', () => {
    // A hold definition's operands are unevaluated expressions — never
    // elements to map over — so it is exempt from the broadcast.
    const { text, diagnostics } = run(`
hold show(e) = Head(e)
show([1, 2, 3])`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('"List"');
  });

  test('an untyped symbol argument stays inert and keeps its type', () => {
    const { text, diagnostics } = run(`
g(0) = 0
g(n) = n^2
g(x)`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('g(x)');
  });

  // CE-3303: no value has both record types, so a record argument refutes
  // the clause of the other type.
  test('clauses on two disjoint record types are selected by the argument', () => {
    const { text, diagnostics } = run(`
function h(r: record{n: integer}) { 1 }
function h(r: record{n: string}) { 2 }
function h(r: record{m: integer}) { 3 }
(h({n: 1}), h({n: "a"}), h({m: 1}))`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('(1, 2, 3)');
  });

  // A store accepts `Missing` at every field, so it refutes no clause.
  test('a `Missing` field does not refute a clause on a record type', () => {
    const { text, diagnostics } = run(`
function h(r: record{n: integer, m: integer}) { 1 }
function h(r: record{n: string, m: integer}) { 2 }
(h({n: 1, m: Missing}), h({n: Missing, m: 1}))`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe(
      '(h({"n" -> 1, "m" -> "Missing"}), h({"n" -> "Missing", "m" -> 1}))'
    );
  });
});

// A value of a `type` is not a value of another `type`, nor of the definition
// of its own type, so it refutes the clauses of both.
describe('CLAUSES ON NOMINAL TYPES (CE-3892)', () => {
  test('two tuple types with the same number of fields', () => {
    const { text, diagnostics } = run(`type box = tuple<a: real, b: real>
type node = tuple<id: integer, val: real>
function kind(x: box) { "box" }
function kind(x: node) { "node" }
(kind(box(1, 2)), kind(node(1, 2)))`);
    expect(diagnostics).toEqual([]);
    expect(text).toBe('("box", "node")');
  });

  // Each case: the types, the two parameter types, the arguments, and the
  // clause that each argument selects.
  test.each([
    ['numbers', 'type p = real\ntype q = real', 'p', 'q', 'p(1); q(1)', 'AB'],
    [
      'lists',
      'type p = list<real>\ntype q = list<real>',
      'p',
      'q',
      'p([1]); q([1])',
      'AB',
    ],
    [
      'records',
      `type p = record{x: real}
function p(x: real) { {x: x} }
type q = record{x: real}
function q(x: real) { {x: x} }`,
      'p',
      'q',
      'p(1); q(1)',
      'AB',
    ],
    [
      'objects',
      'type p = object{x: real}\ntype q = object{x: real}',
      'p',
      'q',
      'p(x: 1); q(x: 1)',
      'AB',
    ],
    [
      'a type defined as another nominal type',
      'type p = tuple<x: real>\ntype q = p',
      'p',
      'q',
      'p(1); q(p(1))',
      'AB',
    ],
    [
      'two generic types',
      'type p<T> = tuple<x: T>\ntype q<T> = tuple<x: T>',
      'p<integer>',
      'q<integer>',
      'p(1); q(1)',
      'AB',
    ],
    [
      'the constructors of a sum',
      'type s = p(real) | q(real)',
      'p',
      'q',
      'p(1); q(1)',
      'AB',
    ],
    [
      'a constructor and its sum',
      'type s = p(real) | q(real)',
      'p',
      's',
      'p(1); q(1)',
      'AB',
    ],
    [
      'a union',
      'type p = tuple<x: real>\ntype q = tuple<x: real>\ntype r = tuple<x: real>',
      'p | q',
      'r',
      'p(1); q(1); r(1)',
      'AAB',
    ],
    [
      'a slot of a tuple',
      'type p = tuple<x: real>\ntype q = tuple<x: real>',
      'tuple<p, real>',
      'tuple<q, real>',
      '(p(1), 1); (q(1), 1)',
      'AB',
    ],
    [
      'the type and its definition',
      'type p = tuple<x: real, y: real>',
      'p',
      'tuple<x: real, y: real>',
      'p(1, 2); (1, 2)',
      'AB',
    ],
    [
      'an argument with a free symbol',
      'type p = tuple<x: real, y: real>\ntype q = tuple<x: real, y: real>',
      'p',
      'q',
      'p(u, 2); q(u, 2)',
      'AB',
    ],
    [
      'the type and `value`',
      'type p = tuple<x: real>\ntype q = tuple<x: real>',
      'p',
      'value',
      'p(1); q(1); 3',
      'ABB',
    ],
  ])('%s', (_, types, a, b, args, expected) => {
    const definitions = `${types}
function kind(x: ${a}) { "A" }
function kind(x: ${b}) { "B" }
`;
    const selected = args
      .split('; ')
      .map((arg) => run(`${definitions}kind(${arg})`).text);
    expect(selected).toEqual([...expected].map((clause) => `"${clause}"`));
  });

  test('a value of a third nominal type matches no clause', () => {
    const { text } = run(`type p = tuple<x: real>
type q = tuple<x: real>
type r = tuple<x: real>
function kind(x: p) { "A" }
function kind(x: q) { "B" }
kind(r(1))`);
    expect(text).toBe(
      'Error(ErrorCode("incompatible-type", "p | q", "r"), r(1))'
    );
  });

  test('an alias that reaches itself through `broadcastable`', () => {
    const types = `type alias tree = real | broadcastable<tree>
type p = tuple<x: real>
`;
    expect(
      run(`${types}function kind(x: tree) { "A" }
function kind(x: p) { "B" }
(kind(p(1)), kind(2))`).text
    ).toBe('("B", "A")');
    expect(
      run(`${types}let z: tree = p(1)
z`).diagnostics
    ).not.toEqual([]);
  });

  test('`about` reports no overlap of two nominal types', () => {
    const { text } = run(`type p = tuple<x: real>
type q = tuple<x: real>
function kind(x: p) { "A" }
function kind(x: q) { "B" }
about(kind)`);
    expect(text).toContain('clause 2: (x: q) -> string');
    expect(text).not.toContain('overlaps');
  });

  // CE-3962: the body of the untyped clause gives `xs` a type that admits the
  // definition of `poly`; the tag of the value still refutes that clause.
  test.each(['xs[k]', 'std::At(xs, k)', 'first(xs)'])(
    'an untyped clause with the body %s is not chosen for a nominal value',
    (body) => {
      const { text } = run(`type poly = tuple<cs: list<real>>
function h(p: poly, k) { 99 }
function h(xs, k) { ${body} }
function g(z) { h(z, 1) }
[h(poly([5, 6, 7]), 1), g(poly([5, 6, 7])), h([4, 5], 1)]`);
      expect(text).toBe('[99,99,4]');
    }
  );
});
