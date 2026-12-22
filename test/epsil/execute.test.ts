import { ComputeEngine } from '../../src/compute-engine';
import type { MathJsonExpression } from '../../src/math-json/types';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil/execute-epsil';
import { BoxedFunction } from '../../src/compute-engine/boxed-expression/boxed-function';
import { CancellationError } from '../../src/common/interruptible';
import { parseEpsil } from '../../src/epsil/parse-epsil';
import { serializeEpsil } from '../../src/epsil/serialize-epsil';
import { staticDiagnostics } from '../../src/epsil/static-diagnostics';
import { checkSource } from '../../src/cli/check';
import { multiClauseState } from '../../src/compute-engine/multi-clause';

//
// `executeEpsil` parses a program and
// evaluates each top-level statement sequentially in the engine's current
// scope (a notebook cell-chain), symbolic-by-default (the exactness contract),
// with runtime problems flowing as `["Error", …]` *values* and parse problems
// as diagnostics.
//

const programEngine = new ComputeEngine();

/** Run an Epsil program in a fresh scope, injecting the engine's own
 * LaTeX parser for `$…$` islands. */
function run(
  source: string,
  options?: { allowHostPragmas?: boolean }
): ReturnType<typeof executeEpsil> {
  const ce = programEngine;
  const parseLatex = (latex: string): MathJsonExpression =>
    ce.parse(latex).json;
  ce.pushScope();
  try {
    return executeEpsil(ce, source, { parseLatex, ...options });
  } finally {
    ce.popScope();
  }
}

describe('EPSIL EXECUTE — programs', () => {
  test('installing functions leaves unused library operators deferred (CE-2870)', () => {
    const ce = new ComputeEngine();
    const binding = ce.lookupDefinition('BesselJ');
    const getter = () =>
      Object.getOwnPropertyDescriptor(binding, 'operator')?.get;
    const before = getter();
    expect(before).toBeDefined();
    const result = executeEpsil(ce, 'function twice(x) { x + x }\ntwice(3)');
    expect(result.diagnostics).toEqual([]);
    expect(result.value.re).toBe(6);
    expect(getter()).toBe(before);
    expect(ce.box(['BesselJ', 0, 0]).evaluate().re).toBe(1);
    expect(getter()).toBeUndefined();
  });

  test('a declaration, a reassignment, and the last-statement value', () => {
    // Declarations persist across statements (one shared scope, no push/pop
    // around the program), so the reassignment sees `x` and the final bare
    // `x` reads its updated value.
    const { value, diagnostics } = run('let x = 5\nx = x + 3\nx');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(8);
  });

  test('a const declaration is usable as a value', () => {
    const { value, diagnostics } = run('const c = 6.28\nc');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(6.28);
  });

  test('a typed function definition then a call', () => {
    const { value, diagnostics } = run('f(x: real) = x + 1\nf(10)');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(11);
  });

  test('a typed param rejects a bad-typed call', () => {
    // `2.5` is not an `integer`, so the call boxes to an `incompatible-type`
    // Error value rather than evaluating to `3.5`.
    const { value } = run('f(x: integer) = x + 1\nf(2.5)');
    expect(value.re).not.toBe(3.5);
    expect(value.toString()).toContain('incompatible-type');
  });

  test('a typed param accepts a good-typed call', () => {
    const { value, diagnostics } = run('f(x: integer) = x + 1\nf(3)');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('a multi-param typed function rejects a bad arg', () => {
    const { value } = run('f(x: integer, y: integer) = x + y\nf(2.5, 1)');
    expect(value.toString()).toContain('incompatible-type');
  });

  test('a multi-param typed function accepts all-good args', () => {
    const { value, diagnostics } = run(
      'f(x: integer, y: integer) = x + y\nf(2, 3)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(5);
  });

  test('a partially-annotated function enforces only the typed param', () => {
    // Signature is `(integer, any) -> any`: the first arg is checked, the
    // second is unconstrained.
    const bad = run('f(x: integer, y) = x + y\nf(2.5, 1)');
    expect(bad.value.toString()).toContain('incompatible-type');

    const good = run('f(x: integer, y) = x + y\nf(2, 1.5)');
    expect(good.diagnostics).toEqual([]);
    expect(good.value.re).toBe(3.5);
  });

  test('an unannotated function is unchanged (no enforcement)', () => {
    const { value, diagnostics } = run('g(x) = x + 1\ng(2.5)');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(3.5);
  });

  test('recursion with a typed param still works', () => {
    const { value, diagnostics } = run(
      'f(n: integer) = if n <= 1 { 1 } else { n * f(n - 1) }\nf(5)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(120);
  });

  test('a closure-capturing typed function still captures', () => {
    const { value, diagnostics } = run(
      'let a = 10\nf(x: integer) = x + a\nf(5)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(15);
  });

  test('a block-style return type is carried and honored', () => {
    // The return type is native now (no longer dropped): a good call evaluates
    // and the operator signature carries the declared return type.
    const { value, diagnostics } = run(
      'function f(x: integer) -> integer { x + 1 }\nf(3)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('a return type shows in the definition signature', () => {
    const { value, diagnostics } = run(
      'function f(x: integer) -> integer { x + 1 }\n"{Type(f)}"'
    );
    expect(diagnostics).toEqual([]);
    expect(value.string).toBe('(x: integer) -> integer');
  });

  test('a math-style return type is carried and honored', () => {
    const { value, diagnostics } = run('f(x: integer) -> real = x + 1\nf(3)');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('a typed mapsto rejects a bad-typed call', () => {
    const { value } = run('((x: integer) => x + 1)(2.5)');
    expect(value.re).not.toBe(3.5);
    expect(value.toString()).toContain('incompatible-type');
  });

  test('a typed mapsto accepts a good-typed call', () => {
    const { value, diagnostics } = run('((x: integer) => x + 1)(3)');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('an if expression', () => {
    const { value, diagnostics } = run('if 3 > 0 { 1 } else { 2 }');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(1);
  });

  test('a conditional expression', () => {
    const { value, diagnostics } = run('let x = 5\n10 if x > 3 else 20');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(10);
  });

  test('a conditional expression as a lambda body', () => {
    const { value, diagnostics } = run(
      'let sign = x => 1 if x > 0 else -1\nsign(-4)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(-1);
  });

  test('the `..` range operator drives a Sum', () => {
    const { value, diagnostics } = run('Sum(k, k in 1..5)');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(15);
  });

  test('the `..` range operator drives a for loop', () => {
    const { value, diagnostics } = run(
      'let t = 0\nfor k in 1..3 { t = t + k }\nt'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(6);
  });

  test('`true`/`false` evaluate as booleans', () => {
    expect(run('false && (1 > 0)').value.symbol).toBe('False');
    expect(run('!true').value.symbol).toBe('False');
    expect(run('let b = true\nb').value.symbol).toBe('True');
  });

  test('a for loop executes (evaluated for effect → Nothing)', () => {
    // `for x in xs` DOES execute today via the engine `Loop`, but `Loop` is
    // evaluated *for effect*: its value is `Nothing`. `Loop` is the imperative
    // form; collecting expressions use `Map` or `Comprehension`.
    const { value, diagnostics } = run('for x in [1, 2, 3] { x }');
    expect(diagnostics).toEqual([]);
    expect(value.symbol).toBe('Nothing');
  });

  test('a $…$ island is spliced via the injected parseLatex', () => {
    const { value, diagnostics } = run('let a = $2 + 3$\na');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(5);
  });

  test('an empty program yields Nothing', () => {
    const { value, diagnostics } = run('   ');
    expect(diagnostics).toEqual([]);
    expect(value.symbol).toBe('Nothing');
  });
});

describe('EPSIL EXECUTE — exactness contract', () => {
  test('a transcendental of an exact argument stays symbolic', () => {
    const { value } = run('Ln(2)');
    expect(value.operator).toBe('Ln');
    expect(value.toString()).toBe('ln(2)');
  });

  test('N(…) numericizes explicitly', () => {
    const { value } = run('N(Ln(2))');
    expect(value.re).toBeCloseTo(Math.log(2), 12);
  });
});

describe('EPSIL EXECUTE — errors are values', () => {
  test('a runtime problem surfaces as an Error value, not a throw', () => {
    // A type error becomes an embedded `["Error", …]` value; nothing throws.
    const { value } = run('x + True');
    expect(value.has('Error')).toBe(true);
  });

  test('reassigning a const yields an Error value (no throw)', () => {
    const { value, diagnostics } = run('const c = 1\nc = 2');
    // The engine throws on a const reassignment; executeEpsil catches it and
    // captures an `["Error", …]` value, with the code `constant-assignment`,
    // instead of propagating. The static check reports the assignment before
    // the program runs.
    expect(value.operator).toBe('Error');
    expect(value.json).toEqual([
      'Error',
      ['ErrorCode', "'constant-assignment'", "'c'"],
    ]);
    expect(diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'constant-assignment'],
    ]);
  });
});

describe('EPSIL EXECUTE — empty block', () => {
  test('an empty block evaluates to Nothing, as documented', () => {
    // The empty `Block` used to be declined by canonicalization, so it stayed
    // unbound and evaluated to itself (printed `{}`, type `unknown`).
    for (const src of [
      'if 1 < 2 { }',
      'function f() { }\nf()',
      'while false { }',
    ]) {
      const { value, diagnostics } = run(src);
      expect([src, diagnostics]).toEqual([src, []]);
      expect([src, value.json]).toEqual([src, 'Nothing']);
    }
    // A skipped arm with no `else` keeps the no-selection convention.
    expect(run('if 1 > 2 { }').value.json).toBe('Missing');
  });
});

describe('EPSIL EXECUTE — while', () => {
  test('a while loop runs to completion (lowered to Loop + Break)', () => {
    // Count `c` down from 3 to 0; the loop value is Nothing (for-effect).
    const { value, diagnostics } = run(
      'let c = 3\nwhile c > 0 { c = c - 1 }\nc'
    );
    expect(diagnostics).toHaveLength(0);
    expect(value.re).toBe(0);
  });

  test('a while whose condition is initially false does not run the body', () => {
    const { value, diagnostics } = run(
      'let c = 0\nwhile c > 0 { c = c - 1 }\nc'
    );
    expect(diagnostics).toHaveLength(0);
    expect(value.re).toBe(0);
  });
});

describe('EPSIL EXECUTE — do-block expressions', () => {
  test('a top-level do-block yields its final statement', () => {
    const { value, diagnostics } = run('do { let t = 3; t + 1 }');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('a do-block as an assignment RHS', () => {
    const { value, diagnostics } = run('let y = do { let t = 3; t + 1 }\ny');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('a do-block lambda body', () => {
    const { value, diagnostics } = run(
      'let f = x => do { let t = x * x; t + 1 }\nf(3)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(10);
  });
});

describe('EPSIL EXECUTE — zero-parameter lambdas', () => {
  test('a zero-parameter lambda applies with no arguments', () => {
    const { value, diagnostics } = run('let f = () => 42\nf()');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(42);
  });
});

describe('EPSIL EXECUTE — pragma security', () => {
  test('#env is gated off by default (diagnostic, no host read)', () => {
    const { value, diagnostics } = run('#env("HOME")');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toStrictEqual([
      'host-pragma-disabled',
      '#env',
    ]);
    expect(value.symbol).toBe('Nothing');
  });

  test('#navigator is gated off by default (diagnostic, no host read)', () => {
    const { diagnostics } = run('#navigator("userAgent")');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toStrictEqual([
      'host-pragma-disabled',
      '#navigator',
    ]);
  });

  test('#env reads the host when allowHostPragmas is enabled', () => {
    const { value, diagnostics } = run('#env("HOME")', {
      allowHostPragmas: true,
    });
    expect(diagnostics).toEqual([]);
    expect(value.string).toBe(process.env['HOME']);
  });

  test('#error becomes a diagnostic, never a thrown exception', () => {
    let result: ReturnType<typeof executeEpsil> | undefined;
    expect(() => {
      result = run('#error("boom")');
    }).not.toThrow();
    expect(result!.diagnostics).toHaveLength(1);
    expect(result!.diagnostics[0].message).toStrictEqual([
      'error-directive',
      'boom',
    ]);
    expect(result!.value.symbol).toBe('Nothing');
  });
});

describe('EPSIL EXECUTE — string interpolation', () => {
  test('interpolation joins values, without serialization quotes', () => {
    const { value, diagnostics } = run('"the answer is {6 * 7}"');
    expect(diagnostics).toEqual([]);
    expect(value.string).toBe('the answer is 42');
  });

  test('the epsil.md headline example', () => {
    const { value, diagnostics } = run(
      'let x = 2^11 - 1\n"{x} has type {Type(x)}"'
    );
    expect(diagnostics).toEqual([]);
    expect(value.string).toBe('2047 has type number');
  });
});

describe('EPSIL EXECUTE — runtime problems in non-final statements', () => {
  // Only the last statement's value is returned, so an error value produced
  // by an earlier statement would vanish silently. Each non-final statement
  // that evaluates to an error value emits a `runtime-error` diagnostic.

  test('a mid-program type error surfaces as a diagnostic', () => {
    const { value, diagnostics } = run('let xs = [1, 2, 3]\n"a" + 1\nxs');
    // The engine rejects the statement at canonicalization time. The static
    // pass reports it before anything runs; the run of the statement finds
    // the same error at the same place and does not report it a second time.
    expect(diagnostics.map((x) => x.message[0])).toEqual(['static-type-error']);
    // It narrows to `"a"` rather than underlining the whole statement, from
    // the error's position in the canonical tree.
    expect(diagnostics[0].range.slice(0, 2)).toEqual([19, 22]);
    expect(value.toString()).toBe('[1,2,3]');
  });

  test('a mid-program const reassignment surfaces as a diagnostic', () => {
    // The static check reports it, and the run does not report it again.
    const { value, diagnostics } = run('const c = 1\nc = 2\nc + 1');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message[0]).toBe('static-type-error');
    expect(diagnostics[0].message[3]).toBe('constant-assignment');
    expect(value.re).toBe(2);
  });

  test('a mid-program runtime problem surfaces as a diagnostic', () => {
    // A library constant: the static check does not report the assignment,
    // so the run reports it, with the engine code.
    const { value, diagnostics } = run('Pi = 3\n1 + 1');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message[0]).toBe('runtime-error');
    expect(diagnostics[0].message[3]).toBe('constant-assignment');
    expect(value.re).toBe(2);
  });

  test('a final-statement error stays in value, with no diagnostic', () => {
    const { value, diagnostics } = run('let half = (n) => n / 2\nhalf("ten")');
    expect(diagnostics).toEqual([]);
    expect(value.operator).toBe('Error');
  });
});

describe('EPSIL EXECUTE — static (canonicalization-time) type errors', () => {
  // `"a" + 1` is detectable before anything runs: it canonicalizes to a tree
  // embedding an `["Error", …]` node. `executeEpsil` reports those as
  // `static-type-error` diagnostics up front, then evaluates the program
  // exactly as it otherwise would (plan §5).

  test('reports the error and still evaluates the program', () => {
    const { value, diagnostics } = run('"a" + 1\n2');
    expect(diagnostics[0].message[0]).toBe('static-type-error');
    expect(diagnostics[0].message[1]).toBe(
      'expected `number`, got `string` at `a`'
    );
    // Anchored to the offending operand — the `"a"`, not all of `"a" + 1`.
    expect(diagnostics[0].range.slice(0, 2)).toEqual([0, 3]);
    // Evaluation proceeded: the final statement's value is unchanged.
    expect(value.re).toBe(2);
  });

  test('a clean program gets no static diagnostics', () => {
    const { value, diagnostics } = run('f(n) = n^2 + 1\nf(3)');
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(10);
  });

  test('the check does not perturb the session it checks', () => {
    // Canonicalizing auto-declares the symbols an expression mentions; the
    // static pass must not leak those into the program's own scope (a
    // pre-declared `x` would make `let x = 2047` narrow to `integer`).
    const { value } = run('let x = 2047\nStringFrom(Type(x))');
    expect(value.string).toBe('number');
  });

  test('skips the static pass when parsing failed', () => {
    const { diagnostics } = run('1 +');
    expect(diagnostics.every((x) => x.message[0] !== 'static-type-error')).toBe(
      true
    );
  });

  test('an author-built Error value is not a static problem', () => {
    // Errors are values: `Error(…)` written in the source survives
    // canonicalization unchanged, and reporting it would fail every
    // errors-as-values program. Only the pre-existing runtime behavior fires
    // (a non-final statement whose value is an error).
    const final = run('Error("boom")');
    expect(final.diagnostics).toEqual([]);
    expect(final.value.operator).toBe('Error');

    const nonFinal = run('Error("boom")\n2');
    expect(nonFinal.diagnostics.map((x) => x.message[0])).toEqual([
      'runtime-error',
    ]);
    expect(nonFinal.value.re).toBe(2);

    // A payload whitelist alone would not do this: a program can author the
    // very code canonicalization mints. Provenance is what rules it out.
    const authored = run(
      'let e = Error(ErrorCode("incompatible-type", "number", "string"))\ne'
    );
    expect(
      authored.diagnostics.filter((x) => x.message[0] === 'static-type-error')
    ).toEqual([]);
  });

  test('an author-built Error does not mask a real one', () => {
    const { diagnostics } = run(
      'Error(ErrorCode("incompatible-type", "number", "string"))\n"a" + 1'
    );
    expect(
      diagnostics.filter((x) => x.message[0] === 'static-type-error')
    ).toHaveLength(1);
  });

  test('an error inside a `let` initializer is found', () => {
    // The canonical `Declare` carries its initializer inside a MathJSON
    // dictionary literal, which the walk must descend into: an ordinary type
    // error in an initializer is still reported.
    const { diagnostics } = run('let g = "a" + 1');
    expect(diagnostics.map((x) => x.message[0])).toContain('static-type-error');
  });

  test('the `->` / `=>` typo is caught at parse time and recovered', () => {
    // `(n) -> n^2 + 1` used to surface only as a static-type-error (a
    // `KeyValuePair` whose key must be a string, found by the initializer
    // descent above). The parser now diagnoses the wrong arrow directly —
    // with a fixit — and recovers as the intended lambda. The program does
    // not run (CE-2182).
    const { value, diagnostics } = run('let f = (n) -> n^2 + 1\nf(3)');
    expect(diagnostics.map((x) => x.message[0])).toEqual([
      'mapsto-arrow-expected',
    ]);
    expect(value.json).toBe('Nothing');
  });

  test('a dictionary literal built with `:` stays clean', () => {
    const { diagnostics } = run('let d = {"a": 1, "b": 2}\nd');
    expect(
      diagnostics.filter((x) => x.message[0] === 'static-type-error')
    ).toEqual([]);
  });

  test('a repeated check leaves a declared symbol typed as it was', () => {
    // The pushed scope contains the *declarations* canonicalization creates.
    // This pins the definition of a symbol a previous cell declared: running
    // the pass over it (twice) must not retype it. The scope does NOT shield
    // an outer definition from type inference in general — see the
    // `staticDiagnostics()` doc comment.
    const ce = new ComputeEngine();
    const parseLatex = (latex: string): MathJsonExpression =>
      ce.parse(latex).json;
    executeEpsil(ce, 'let x = 5', { parseLatex });
    expect(ce.box('x').type.toString()).toBe('number');

    const source = 'x + 1.5';
    const [ast] = parseEpsil(source, undefined, { parseLatex });
    staticDiagnostics(ce, ast!, source);
    staticDiagnostics(ce, ast!, source);
    expect(ce.box('x').type.toString()).toBe('number');
  });
});

describe('EPSIL EXECUTE — structured cancellation cause', () => {
  // A cap breach (timeLimit / iterationLimit / recursionLimit) throws a
  // `CancellationError`; executeEpsil surfaces its machine-readable `cause`
  // additively — as a second operand on the final-statement Error VALUE, and
  // as `['evaluation-canceled', cause, …]` on a non-final diagnostic — while
  // the legacy message operand (which hosts may still string-match) is
  // unchanged. See Tycho's "structured cancellation cause" request.

  /** Run against an engine with caps applied, no LaTeX island parser needed. */
  function runWith(
    source: string,
    apply: (ce: ComputeEngine) => void
  ): ReturnType<typeof executeEpsil> {
    const ce = new ComputeEngine();
    apply(ce);
    return executeEpsil(ce, source);
  }

  test('recursion-depth-exceeded on the final-statement Error value', () => {
    const { value, diagnostics } = runWith('f(n) = f(n + 1)\nf(0)', (ce) => {
      ce.recursionLimit = 20;
    });
    expect(diagnostics).toEqual([]);
    expect(value.operator).toBe('Error');
    // Machine-readable cause is the second operand
    expect(value.op2?.string).toBe('recursion-depth-exceeded');
    // Legacy message operand is unchanged (hosts may still string-match it)
    expect(value.op1?.string).toBe('Recursion limit exceeded');
  });

  test('iteration-limit-exceeded on the final-statement Error value', () => {
    const { value } = runWith('let c = 0\nwhile c >= 0 { c = c + 1 }', (ce) => {
      ce.iterationLimit = 100;
    });
    expect(value.operator).toBe('Error');
    expect(value.op2?.string).toBe('iteration-limit-exceeded');
    // Legacy default message operand is unchanged
    expect(value.op1?.string).toBe('Operation canceled');
  });

  test('a program has no iteration limit on an engine with the default limit', () => {
    const ce = new ComputeEngine();
    expect(ce.iterationLimit).toBe(1024);
    const { value, diagnostics } = executeEpsil(
      ce,
      'let total = 0\nfor i in 1..5000 { total = total + i * 2 }\ntotal'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(25005000);
    // The limit stays removed, so that a lazy collection the program returns
    // can be enumerated by the host after the run.
    expect(ce.iterationLimit).toBe(Infinity);
    const lazy = executeEpsil(ce, 'filter(1..3000, k => k % 1000 == 0)').value;
    expect([...lazy.each()].map((x) => x.re)).toEqual([1000, 2000, 3000]);
  });

  test('a limit the host assigned is kept, even when it equals the default', () => {
    const ce = new ComputeEngine();
    ce.iterationLimit = 1024;
    const { value } = executeEpsil(
      ce,
      'let c = 0\nfor i in 1..5000 { c = c + 1 }'
    );
    expect(value.op2?.string).toBe('iteration-limit-exceeded');
    expect(ce.iterationLimit).toBe(1024);
  });

  test('timeout on the final-statement Error value', () => {
    const ce = new ComputeEngine();
    ce.iterationLimit = 100_000_000;
    const { value } = ce.withTimeLimit(
      { ms: 1, label: 'test:epsil-timeout' },
      () => executeEpsil(ce, 'let c = 0\nwhile c >= 0 { c = c + 1 }')
    );
    expect(value.operator).toBe('Error');
    expect(value.op2?.string).toBe('timeout');
  });

  test('a non-final cap breach surfaces an evaluation-canceled diagnostic', () => {
    const { diagnostics } = runWith('f(n) = f(n + 1)\nf(0)\n1 + 1', (ce) => {
      ce.recursionLimit = 20;
    });
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message[0]).toBe('evaluation-canceled');
    // The cause is carried as the first message argument
    expect(diagnostics[0].message[1]).toBe('recursion-depth-exceeded');
  });

  test('a non-cancellation throw keeps the single-operand Error shape', () => {
    // Back-compat: only cap breaches gain the cause operand.
    const { value } = runWith('const k = 1\nk = 2', () => {});
    expect(value.operator).toBe('Error');
    expect(value.nops).toBe(1);
    expect(value.op2?.symbol).toBe('Nothing');
  });
});

describe('EPSIL EXECUTE — an expired time budget ends the program', () => {
  // The host's `withTimeLimit` span is one deadline for the whole program.
  // Before the fix (2026-08-15) `executeEpsil` converted each statement's
  // timeout `CancellationError` into an error value and moved on to the NEXT
  // statement — so a program of many cheap statements ran to completion
  // however far past its deadline it was, and a budget was decorative. Now
  // the deadline is checked before every statement (in the static pass and
  // in the evaluation loop) and the first expiry stops the program.
  //
  // Wall-clock doctrine: no elapsed-time assertions. A `ms: 0` span is
  // expired the moment it is armed, so every outcome below is deterministic.

  test('an expired budget interrupts parsing a large source file', () => {
    const ce = new ComputeEngine();
    const source = `${' '.repeat(4_096)}x = 1`;
    const { value, diagnostics, valueRange } = ce.withTimeLimit(
      { ms: 0, label: 'test:epsil-parse-expired' },
      () => executeEpsil(ce, source)
    );
    expect(value.operator).toBe('Error');
    expect(value.op2?.string).toBe('timeout');
    expect(diagnostics).toEqual([]);
    expect(valueRange).toEqual([0, source.length]);
    expect(ce.box('x').value).toBeUndefined();
  });

  test('no statement runs once the budget has expired', () => {
    const ce = new ComputeEngine();
    const { value, diagnostics, valueRange } = ce.withTimeLimit(
      { ms: 0, label: 'test:epsil-expired' },
      () => executeEpsil(ce, 'x = 1\ny = 2\nz = 3')
    );
    // The program's value is the cancellation, anchored on the statement it
    // stopped at — the first one.
    expect(value.operator).toBe('Error');
    expect(value.op2?.string).toBe('timeout');
    expect(valueRange).toEqual([0, 5]);
    // Non-final, so mirrored as a diagnostic — exactly one, not one per
    // statement: the loop stopped.
    expect(diagnostics.map((d) => d.message.slice(0, 2))).toEqual([
      ['evaluation-canceled', 'timeout'],
    ]);
    // Nothing after the cancellation ran: no statement bound its name.
    expect(ce.box('x').value).toBeUndefined();
    expect(ce.box('y').value).toBeUndefined();
    expect(ce.box('z').value).toBeUndefined();
  });

  test('statements before the expiry keep their effects', () => {
    // The budget expires MID-program: statement 1 runs, statement 2 spends
    // the rest of the budget, statement 3 must not run. Deterministic —
    // rather than a real span the program can outrun during parsing, a host
    // function moves the armed deadline into the past when it evaluates
    // (`withTimeLimit` restores the frame it saved when the call returns).
    const ce = new ComputeEngine();
    let spends = 0;
    ce.declare('SpendBudget', {
      signature: '() -> integer',
      evaluate: () => {
        spends += 1;
        ce._deadlineFrame = { at: Date.now() - 1, spans: ['test:spend'] };
        return ce.One;
      },
    });
    const { value, diagnostics, valueRange } = ce.withTimeLimit(
      { ms: 60_000, label: 'test:epsil-spend' },
      () => executeEpsil(ce, 'let a = 1\nSpendBudget()\nlet b = 2\nb')
    );
    // The handler ran exactly once, at evaluation time (had canonicalization
    // folded the call, the static pass would have tripped and the program
    // would have stopped at statement 1 instead).
    expect(spends).toBe(1);
    expect(value.operator).toBe('Error');
    expect(value.op2?.string).toBe('timeout');
    // Anchored on `let b = 2`, the statement the check stopped.
    expect(valueRange).toEqual([24, 33]);
    expect(diagnostics.map((d) => d.message.slice(0, 2))).toEqual([
      ['evaluation-canceled', 'timeout'],
    ]);
    // `let a = 1` ran before the budget was spent; `let b = 2` after it did
    // not.
    expect(ce.box('a').evaluate().re).toBe(1);
    expect(ce.box('b').value).toBeUndefined();
  });

  test.each<[string, string, [number, number], string[]]>([
    ['one statement', '[u + 1 for u in [1, 2]]', [0, 23], []],
    ['two statements', 'let a = 1\na + 1', [0, 9], ['evaluation-canceled']],
  ])(
    'a budget that expires before the first statement starts gives an error value: %s',
    async (_name, source, range, codes) => {
      // The evaluation of a node checks the deadline once every 1024 calls
      // (`checkDeadlineEvery()`), and the check of the `Program` node is
      // before the `try` of its first statement (CE-2293). A spy moves the
      // deadline of the frame into the past when the `Program` starts, and
      // sets the counter of the frame so that its check is that one.
      const expire = <K extends 'evaluate' | 'evaluateAsync'>(
        ce: ComputeEngine,
        method: K
      ) => {
        const original = BoxedFunction.prototype[method];
        return jest
          .spyOn(BoxedFunction.prototype, method)
          .mockImplementation(function (this: BoxedFunction, ...args) {
            if (this.operator === 'Program' && ce._deadlineFrame) {
              ce._deadlineFrame.at = 0;
              ce._deadlineFrame.tick = 0x3ff;
            }
            return (original as (...a: unknown[]) => unknown).apply(this, args);
          } as never);
      };
      for (const [method, run] of [
        ['evaluate', executeEpsil],
        ['evaluateAsync', executeEpsilAsync],
      ] as const) {
        const ce = new ComputeEngine();
        const spy = expire(ce, method);
        try {
          let pending: ReturnType<typeof executeEpsilAsync> | undefined;
          ce.withTimeLimit(
            { ms: 60_000, label: 'test:epsil-program-start' },
            () => {
              pending = Promise.resolve(run(ce, source));
            }
          );
          const { value, diagnostics, valueRange, statements } = await pending!;
          // No statement started: a check inside the `try` of the first
          // statement would give it a report.
          expect(statements).toEqual([]);
          expect(value.json).toEqual([
            'Error',
            expect.any(String),
            "'timeout'",
          ]);
          expect(valueRange).toEqual(range);
          expect(diagnostics.map((d) => d.message[0])).toEqual(codes);
          // The run puts back the frame of the span, which has closed.
          expect(ce._deadlineFrame).toBeUndefined();
          expect(ce.box('a').value).toBeUndefined();
        } finally {
          spy.mockRestore();
        }
      }
    }
  );

  test('a timeout that a debugger hook throws rejects the run', async () => {
    // A hook failure ends the run with the hook's error, also when the error
    // is a timeout (a watch that the hook evaluates spends its budget).
    const failure = new CancellationError({
      cause: 'timeout',
      message: 'Timeout exceeded',
    });
    await expect(
      executeEpsilAsync(new ComputeEngine(), 'let a = 1\na + 1', {
        debug: {
          beforeStatement: () => {
            throw failure;
          },
        },
      })
    ).rejects.toBe(failure);
  });

  test('a timeout that the `onStatement` callback throws goes to the host', () => {
    const failure = new CancellationError({
      cause: 'timeout',
      message: 'Timeout exceeded',
    });
    for (const at of [0, 1])
      expect(() =>
        executeEpsil(new ComputeEngine(), 'let a = 1\na + 1', {
          onStatement: ({ index }) => {
            if (index === at) throw failure;
          },
        })
      ).toThrow(failure);
  });

  test('a count-based cap does not end the program (per-construct config)', () => {
    // Contrast: `iterationLimit` is per-construct, so the next statement gets
    // a fresh allowance and the program continues — the breach is an error
    // value plus a diagnostic, exactly as before. (`docs/TIMEOUT-MODEL.md` §9.)
    const ce = new ComputeEngine();
    ce.iterationLimit = 100;
    const { value, diagnostics } = executeEpsil(
      ce,
      'let c = 0\nwhile c >= 0 { c = c + 1 }\nlet b = 2\nb'
    );
    expect(diagnostics.map((d) => d.message.slice(0, 2))).toEqual([
      ['evaluation-canceled', 'iteration-limit-exceeded'],
    ]);
    expect(value.re).toBe(2);
  });

  test('a budget spent DURING the static pass keeps the diagnostics found so far', () => {
    // The pass writes into the caller's diagnostics array as it goes, so a
    // static type error established in statement 1 survives a deadline breach
    // at statement 2 (a `canonical` handler expires the frame at BOXING time,
    // which is when the pass runs — deterministic, no real span to outrun).
    // The program's result is then the cancellation at statement 1, and no
    // statement's evaluation ran.
    const ce = new ComputeEngine();
    let spends = 0;
    ce.declare('SpendAtBoxing', {
      signature: '() -> integer',
      canonical: (ops, { engine }) => {
        spends += 1;
        engine._deadlineFrame = { at: Date.now() - 1, spans: ['test:spend'] };
        return engine._fn('SpendAtBoxing', ops);
      },
    });
    const { value, diagnostics, valueRange } = ce.withTimeLimit(
      { ms: 60_000, label: 'test:epsil-static-spend' },
      () => executeEpsil(ce, '"a" + 1\nSpendAtBoxing()\nz = 3\nz')
    );
    // Boxed once, by the pass; the pass then threw at the next statement's
    // check, so the evaluation loop's own boxing never reached it.
    expect(spends).toBe(1);
    expect(diagnostics.map((d) => d.message[0])).toEqual([
      'static-type-error',
      'evaluation-canceled',
    ]);
    expect(value.operator).toBe('Error');
    expect(value.op2?.string).toBe('timeout');
    expect(valueRange).toEqual([24, 29]);
    expect(ce.box('z').value).toBeUndefined();
  });

  test('the static pass lets an expired budget through instead of eating it', () => {
    // `staticDiagnostics` boxes every statement under a per-statement catch
    // that used to swallow EVERY throw, an expired budget included. A direct
    // caller (`epsil check`) armed with a span must see the cancellation.
    const ce = new ComputeEngine();
    const [ast] = parseEpsil('let x = 1\nlet y = 2');
    expect(() =>
      ce.withTimeLimit({ ms: 0, label: 'test:epsil-static' }, () =>
        staticDiagnostics(ce, ast!, 'let x = 1\nlet y = 2')
      )
    ).toThrow(/Timeout exceeded/);
    // …and it left the engine clean (scope popped, depth restored): a
    // following unbudgeted pass over the same engine still works.
    expect(staticDiagnostics(ce, ast!, 'let x = 1\nlet y = 2')).toEqual([]);
  });
});

describe('EPSIL EXECUTE — did-you-mean for unknown functions', () => {
  // Calling an unknown function stays *silently* symbolic (an inert
  // `["Quartile", …]` value). When the unknown name is close to a known
  // operator, a `warning`-severity `unknown-function` diagnostic surfaces the
  // suggestion; the returned value is unchanged. A name with no near match is
  // never nagged. The suggestion is the operator's Epsil spelling
  // (`quartiles`, not `Quartiles`) when it has one — see
  // `src/epsil/library-names.ts`.

  test('a plural typo suggests the known operator', () => {
    const { value, diagnostics } = run('Quartile([1, 2, 3, 4, 5])');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].severity).toBe('warning');
    expect(diagnostics[0].message).toEqual([
      'unknown-function',
      'Quartile',
      'quartiles',
    ]);
    // The value is still the inert symbolic form.
    expect(value.operator).toBe('Quartile');
  });

  test('a transposition typo suggests the known operator', () => {
    const { diagnostics } = run('Argmuent(3)');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toEqual([
      'unknown-function',
      'Argmuent',
      'argument',
    ]);
  });

  test('a one-edit typo suggests the known operator', () => {
    const { diagnostics } = run('Facorial(5)');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message).toEqual([
      'unknown-function',
      'Facorial',
      'Factorial',
    ]);
  });

  test('an unknown function with no near match is not nagged', () => {
    const { value, diagnostics } = run('foo(3)');
    expect(diagnostics).toEqual([]);
    expect(value.operator).toBe('foo');
  });

  test('a declared function is not flagged', () => {
    const { diagnostics } = run('f(x) = x + 1\nf(3)');
    expect(diagnostics).toEqual([]);
  });

  test('a lambda parameter used as a function is not flagged', () => {
    const { value, diagnostics } = run(
      'apply(g, x) = g(x)\napply(y => y * 2, 5)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(10);
  });

  test('a name used twice fires a single diagnostic', () => {
    const { diagnostics } = run('Quartile([1, 2, 3])\nQuartile([4, 5, 6])');
    expect(diagnostics).toHaveLength(1);
    expect(diagnostics[0].message[1]).toBe('Quartile');
  });

  test('the `Arg` alias is defined, so it evaluates without a diagnostic', () => {
    const { value, diagnostics } = run('Arg(i)');
    expect(diagnostics).toEqual([]);
    // `Arg` canonicalizes to `Argument`; `Argument(i)` is π/2.
    expect(value.isSame(new ComputeEngine().parse('\\frac{\\pi}{2}'))).toBe(
      true
    );
  });
});

describe('EPSIL EXECUTE — `===` (Same), structural identity', () => {
  const sym = (source: string) => {
    const { value, diagnostics } = run(source);
    expect(diagnostics).toEqual([]);
    return value.symbol;
  };

  test('`===` decides; `==` may stay a condition', () => {
    expect(sym('1 === 1')).toBe('True');
    // Two distinct free symbols are structurally different, so `===` is
    // False — it is TOTAL. `==` on the same pair is an unresolved condition.
    expect(sym('x === y')).toBe('False');
    expect(run('x == y').value.operator).toBe('Equal');
    expect(sym('x === x')).toBe('True');
  });

  test('`1 === 1.0` is True (the lexer folds `1.0` to the integer 1)', () => {
    expect(sym('1 === 1.0')).toBe('True');
  });

  test('no numeric evaluation, unlike `==`', () => {
    expect(sym('Sqrt(2) === Sqrt(2)')).toBe('True');
    expect(sym('Sqrt(2) === 1.4142135623730951')).toBe('False');
    // `==` compares the values; `===` compares the structure.
    expect(sym('1/3 == 0.3333333333333333333333')).toBe('True');
    expect(sym('1/3 === 0.3333333333333333333333')).toBe('False');
  });

  test('strings and lists', () => {
    expect(sym('"a" === "a"')).toBe('True');
    expect(sym('"a" === "b"')).toBe('False');
    expect(sym('[1, 2] === [1, 2]')).toBe('True');
    expect(sym('[1, 2] === [2, 1]')).toBe('False');
  });

  test('a chained `===` is n-ary and pairwise-adjacent', () => {
    expect(sym('1 === 1 === 1')).toBe('True');
    expect(sym('1 === 1 === 2')).toBe('False');
  });
});

describe('EPSIL EXECUTE — Count(xs, v) and Count(xs, p)', () => {
  test('the value form counts structurally identical elements', () => {
    expect(run('Count([1, 1, 2, 1], 1)').value.re).toBe(3);
    expect(run('Count([1, 2, 3], 9)').value.re).toBe(0);
    expect(run('Count(["a", "b", "a"], "a")').value.re).toBe(2);
  });

  test('the predicate form counts satisfying elements', () => {
    expect(run('Count([1, 2, 3], x => x > 1)').value.re).toBe(2);
    // A symbol bound to a function literal is a predicate too — the forms
    // dispatch on the operand's TYPE, not on its syntax.
    expect(run('let p = x => x > 1\nCount([1, 2, 3], p)').value.re).toBe(2);
  });

  test('the 1-argument cardinality form is unchanged', () => {
    expect(run('Count([1, 2, 3])').value.re).toBe(3);
    expect(run('Count([])').value.re).toBe(0);
  });
});

/**
 * Rungs 1–2 of the error-propagation design
 * (`docs/LANGUAGE-MODEL.md`), through the Epsil
 * execution route. The engine-level pins are in
 * `test/compute-engine/error-propagation.test.ts`.
 */
describe('EPSIL EXECUTE — error propagation', () => {
  test('an error argument bubbles out of a call and out of a pipe', () => {
    const expected =
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")';
    expect(run('let f = x => x + 1\nf("a" + 1)').value.toString()).toBe(
      expected
    );
    expect(run('let f = x => x + 1\n("a" + 1) |> f').value.toString()).toBe(
      expected
    );
    // A chain short-circuits at the first stage.
    expect(
      run(
        'let f = x => x + 1\nlet g = y => y * 2\n("a" + 1) |> f |> g'
      ).value.toString()
    ).toBe(expected);
  });

  test('`err + 1` bubbles to the bare error (rung 3)', () => {
    // Rung 3: operators bubble too, so the frozen `Add(…Error…, 1)` becomes
    // the error itself — carrying a breadcrumb of the frames it passed
    // through (design §2a), which `toString()` does not display.
    const { value } = run('("a" + 1) + 1');
    expect(value.operator).toBe('Error');
    expect(value.isValid).toBe(false);
    expect(value.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "number", "string"), "a")'
    );
  });

  test('`match` rescues an error and `IsError` observes it', () => {
    expect(run('match ("a" + 1) {\n  _ => "rescued"\n}').value.toString()).toBe(
      '"rescued"'
    );
    expect(run('IsError("a" + 1)').value.symbol).toBe('True');
    expect(run('IsError(5)').value.symbol).toBe('False');
    // `|>` is application sugar (§3), so the OBSERVER sees the error on the
    // pipe route too — `x |> f` never means something different from `f(x)`.
    expect(run('("a" + 1) |> IsError').value.symbol).toBe('True');
  });

  test('`NaN === NaN` is True (total structural identity), `==` is False', () => {
    // `===`/`Same` is total and structural, so it is reflexive on NaN. The
    // Epsil route attaches `sourceOffsets` to each literal, which defeats
    // the engine's interning of `NaN` — the answer must not depend on that.
    expect(run('NaN === NaN').value.symbol).toBe('True');
    expect(run('NaN == NaN').value.symbol).toBe('False');
  });

  test('NaN does not short-circuit a pipe', () => {
    expect(run('NaN |> IsMissing').value.symbol).toBe('True');
    const { value } = run('let f = x => 99\nNaN |> f');
    expect(value.re).toBe(99);
  });

  test('`Nothing` is an argument like any other on every route', () => {
    const direct = run('let f = x => x + 1\nf(Nothing)').value.toString();
    expect(direct).not.toBe(run('let f = x => x + 1\nf()').value.toString());
    expect(run('let f = x => x + 1\nNothing |> f').value.toString()).toBe(
      direct
    );
    expect(run('let f = x => x + 1\nApply(f, Nothing)').value.toString()).toBe(
      direct
    );
  });
});

/**
 * Pipe-stage sugar (2026-08-13). Three rules make `|>` pipelines concise:
 *
 * 1/ Implicit topic argument: a call stage missing required arguments gets
 *    the piped value as its first argument — `xs |> Take(10)` means
 *    `xs |> Take(_, 10)`. A COMPLETE call keeps its old meaning.
 * 2/ Stage lambda: a `=>` after a pipe operand binds tighter than the pipe
 *    (only there), so `xs |> x => x^2 |> Sum` is `xs |> (x => x^2) |> Sum`.
 * 3/ Implicit `Map`: a unary LITERAL lambda stage over a collection topic
 *    maps — `xs |> x => x^2` and `xs |> _^2` are `Map(x => x^2, xs)`.
 *    Named-function stages (`xs |> Sum`), string topics, and lambdas whose
 *    authored parameter annotation accepts the whole topic still apply.
 *
 * Rules 1 and 3 live in the engine (`library/core.ts`, box-route pins in
 * `test/compute-engine/functions.test.ts`); rule 2 and the `_^2` lambda
 * reading are Epsil parser rewrites.
 */
describe('EPSIL EXECUTE — pipe-stage sugar', () => {
  test('the motivating pipelines are equivalent', () => {
    expect(run('1..oo |> Take(_, 10) |> Map(_^2, _) |> Sum').value.re).toBe(
      385
    );
    expect(run('1..oo |> Take(10) |> x => x^2 |> Sum').value.re).toBe(385);
    expect(run('1..oo |> Take(10) |> _^2 |> Sum').value.re).toBe(385);
  });

  test('implicit topic argument fills an incomplete call', () => {
    expect(run('1..10 |> Take(3)').value.toString()).toBe('[1,2,3]');
    expect(run('let f = x => x * 2\n[1,2,3] |> Map(f)').value.toString()).toBe(
      '[2,4,6]'
    );
    expect(run('[1,2,3] |> Filter(x => x > 1)').value.toString()).toBe('[2,3]');
  });

  test('the topic takes the TRAILING fitting slot, and displaced arguments must still fit', () => {
    // `Fold(reducer, initial, collection)`: the list fits `initial: value`
    // too, but the trailing collection slot displaces nothing — and putting
    // the list at slot 1 would push `10` into the collection slot.
    expect(run('[1,2,3] |> Fold((a, b) => a + b, 10)').value.re).toBe(16);
    // A string is a collection, so `"H;"` "fits" the collection slot it
    // would be pushed into; the trailing-slot rule keeps it as the initial.
    expect(
      run('let header = "H;"\n["a", "b", "c"] |> Fold(Join, header)').value
        .string
    ).toBe('H;abc');
    expect(run('["a", "b", "c"] |> fold(Join, "H;")').value.string).toBe(
      'H;abc'
    );
    expect(run('1..3 |> n => "{n};" |> Fold(Join, "")').value.string).toBe(
      '1;2;3;'
    );
    // …while a topic that belongs FIRST still shifts the written arguments.
    expect(run('1..10 |> Take(3)').value.toString()).toBe('[1,2,3]');
    expect(run('1..10 |> Filter(n => n % 2 == 1) |> Sum').value.re).toBe(25);
  });

  test('a complete call stage whose value is not a function is an error', () => {
    // Max(3) is a valid call, so the implicit topic does not apply. Its
    // value, 3, is not a function: the stage would ignore the piped value,
    // which is an error (user decision 2026-09-30).
    expect(run('5 |> Max(3)').value.toString()).toContain('incompatible-type');
    // The same for any stage that uses no slot and whose value is not a
    // function. The second and third used to give 13 and [16,18].
    const error = (value: string, type = value) =>
      `Error(ErrorCode("incompatible-type", "function", "${type}"), "${value}")`;
    expect(run('[1,2] |> 10 + 3').value.toString()).toBe(error('13'));
    expect(run('[1,2] |> 10 + [3,4][1]').value.toString()).toBe(error('13'));
    expect(run('[1,2] |> 10 + ([3,4] |> _ * 2)').value.toString()).toBe(
      error('[16,18]', 'vector<integer^2>')
    );
    // A nullary function literal is the explicit constant function.
    expect(run('[1,2] |> () => 7').value.re).toBe(7);
    // An operator-written stage with a free symbol still binds the topic to
    // the unknown (the shorthand-lambda path), not to Add's first argument.
    expect(run('5 |> y + 1').value.re).toBe(6);
  });

  test('a stage lambda ends at the next pipe', () => {
    expect(run('[1,2,3] |> x => x + 1 |> Sum').value.re).toBe(9);
  });

  test('a unary lambda stage maps over a collection topic', () => {
    expect(run('[1,2,3] |> (x => x^2)').value.toString()).toBe('[1,4,9]');
    expect(run('[1,2,3] |> _^2').value.toString()).toBe('[1,4,9]');
    expect(run('[1,2,3] |> _ + 1').value.toString()).toBe('[2,3,4]');
    // `xs |> f` is `f(xs)` (user decision 2026-09-26): a literal whose
    // parameter is a collection by its body (`Length(l)`) binds the topic
    // whole, as the same literal called directly or under a name does…
    expect(
      run('[[1],[2,3],[4,5,6]] |> (l => Length(l))').value.toString()
    ).toBe('3');
    // …and so do the named function and an authored collection annotation.
    expect(run('[1,2,3] |> Length').value.re).toBe(3);
    expect(run('[1,2,3] |> ((l: list<number>) => Length(l))').value.re).toBe(3);
  });

  test('a lambda stage over a non-collection topic applies', () => {
    expect(run('5 |> _^2').value.re).toBe(25);
    expect(run('5 |> (x => x + 1)').value.re).toBe(6);
    expect(run('5 |> x => x + 1').value.re).toBe(6);
  });

  test('a string topic is a scalar, not a character collection', () => {
    expect(run('"abc" |> (c => c)').value.toString()).toBe('"abc"');
  });

  test('a placeholder inside a nested literal does not make an implicit lambda', () => {
    // The `_` belongs to the inner stage `_ * 2`, which the parser has
    // already wrapped as a `Function` literal. The outer stage `10 + (…)` has
    // no placeholder of its own, so it is not wrapped (GitHub issue #381).
    const [ast] = parseEpsil('xs |> 10 + (ys |> _ * 2)');
    const json = JSON.stringify(ast);
    expect(json.match(/"Function"/g)?.length).toBe(1);
    expect(json).toMatch(
      /^\{"fn":\["Program",\{"fn":\["Pipe",\{"sym":"xs"[^}]*\},\{"fn":\["Add"/
    );
  });

  test('a placeholder that a nested lambda does not declare is the topic', () => {
    // `y => y * _` declares only `y`, so its `_` is free there and the outer
    // stage is an implicit lambda over the topic: `10 + _ * 3`.
    expect(run('[1,2] |> 10 + ((y => y * _)(3))').value.toString()).toBe(
      '[13,16]'
    );
    expect(run('[1,2] |> 10 + _ * 3').value.toString()).toBe('[13,16]');
  });

  test('a placeholder in a CALL stage is still the topic', () => {
    // `_` as a call argument marks where the piped value goes — no implicit
    // Map, even over a collection topic.
    expect(run('1..10 |> Take(_, 3)').value.toString()).toBe('[1,2,3]');
    expect(run('1..5 |> Map(_^2, _)').value.toString()).toBe('[1,4,9,16,25]');
  });
});

/**
 * Static errors inside a pipe stage. `Pipe` holds its stage unbound until it
 * is evaluated, so the canonical form of `xs |> f(bad)` does not contain the
 * errors of `f(bad)`. The static pass canonicalizes each held stage as the
 * evaluation does (`pipeStageErrors` in `src/epsil/static-diagnostics.ts`),
 * so a mistake in a stage is reported as the same mistake in the call
 * `f(xs, bad)` is: same description, same code, and an anchor on the same
 * written argument.
 */
describe('EPSIL EXECUTE — static errors inside a pipe stage', () => {
  /** `[description, code, underlined text]` of each diagnostic. */
  const report = (src: string): [string, string, string][] =>
    run(src).diagnostics.map((d) => [
      String(d.message[1]),
      String(d.message[3]),
      src.slice(d.range[0], d.range[1]),
    ]);

  test('an error inside a lambda argument of a stage', () => {
    const piped = report('[1, 2, 3] |> map(x => x + "a")');
    expect(piped).toEqual([
      ['expected `number`, got `string` at `a`', 'incompatible-type', '"a"'],
    ]);
    expect(report('map(x => x + "a", [1, 2, 3])')).toEqual(piped);
  });

  test('an argument after the implicit piped value', () => {
    // The piped value fills the first slot of `filter`, so the written
    // argument is the second argument of the call; the anchor is still on
    // the argument as written.
    const piped = report('[1, 2, 3] |> filter("notafunction")');
    expect(piped).toEqual([
      [
        'expected `function`, got `string` at `notafunction`',
        'incompatible-type',
        '"notafunction"',
      ],
    ]);
    expect(report('filter([1, 2, 3], "notafunction")')).toEqual(piped);
  });

  test('a piped value that does not fit its slot', () => {
    expect(report('True |> take(2)')).toEqual([
      [
        'expected `indexed_collection`, got `boolean` at `True`',
        'incompatible-type',
        'True',
      ],
    ]);
    // The string arm of `take` is `(xs: T, count: number) -> T where
    // T: string`. Its slot `xs` is grounded with the bound `string`, so the
    // written `2` cannot move into it: the piped `5` takes the first slot,
    // and the error names `5`, not `2`.
    expect(report('5 |> take(2)')).toEqual([
      [
        'expected `indexed_collection`, got `5` at `5`',
        'incompatible-type',
        '5',
      ],
    ]);
    // A list or a string topic still takes the first slot without error.
    expect(run('[1, 2, 3] |> take(2)').value.toString()).toBe('[1,2]');
    expect(run('"hello" |> take(2)').value.string).toBe('he');
  });

  test('a stage of a chain, in a declaration, in a function body', () => {
    const takeError = [
      'expected `number`, got `string` at `a`',
      'incompatible-type',
      '"a"',
    ];
    expect(report('[1, 2] |> filter(x => x > 1) |> take("a")')).toEqual([
      takeError,
    ]);
    expect(report('let y = [1, 2, 3] |> take("a")')).toEqual([takeError]);
    expect(report('function f() { [1, 2, 3] |> take("a") }')).toEqual([
      takeError,
    ]);
  });

  test('a stage after a stage with an implicit argument', () => {
    // `[1, 2] |> filter(x => x > 1)` is `filter([1, 2], x => x > 1)`, and the
    // pipe has the type of that call, `list<integer>`. The next stage is
    // then checked against that type. When the pipe was typed `unknown`, the
    // wrong stage below was not reported, and it evaluated to an error value.
    const src = '[1, 2] |> filter(x => x > 1) |> map("s")';
    const piped = report(src);
    expect(piped).toEqual([
      [
        'expected `function`, got `list<integer>` at `[1, 2] |> filter(Function(x > 1, x))`',
        'incompatible-type',
        // The piped value of the outer pipe, which is in the callback slot
        // of `map`.
        '[1, 2] |> filter(x => x > 1)',
      ],
    ]);
    // The direct call is the same error: the filtered list is in the
    // callback slot of `map`. `map` holds its operands, and the type in the
    // message is read from the canonical form of the operand, so it is the
    // same type as in the pipe, not `unknown`.
    expect(
      report('map(filter([1, 2], x => x > 1), "s")').map((d) => [
        d[0].slice(0, 'expected `function`, got `list<integer>`'.length),
        d[1],
      ])
    ).toEqual([
      ['expected `function`, got `list<integer>`', 'incompatible-type'],
    ]);
    // A correct chain reports nothing.
    expect(report('[1, 2] |> filter(x => x > 1) |> map(x => x + 1)')).toEqual(
      []
    );
    expect(
      report('[1, 2, 3] |> map(x => x + 1) |> filter(x => x > 2)')
    ).toEqual([]);
  });

  test('a stage after a stage into an operator with several signatures', () => {
    // `take` has one signature for a string and one for a collection. The
    // pipe `[1, 2, 3] |> take(2)` has the type of the call `take([1, 2, 3],
    // 2)`, `list<integer>`, read from the signature that the types select.
    // When the pipe was typed `unknown`, the wrong stage below was not
    // reported.
    const src = '[1, 2, 3] |> take(2) |> map("s")';
    expect(report(src)).toEqual([
      [
        'expected `function`, got `list<integer>` at `[1, 2, 3] |> take(2)`',
        'incompatible-type',
        '[1, 2, 3] |> take(2)',
      ],
    ]);
    expect(report('"abc" |> take(2) |> map(c => c)')).toEqual([]);
  });

  test('a held operand reports its own type', () => {
    // `map` holds its operands. The list in its callback slot is reported
    // with its type, in the direct call and in the pipe.
    const piped = report('[2] |> map("s")');
    expect(piped).toEqual([
      [
        'expected `function`, got `vector<integer^1>` at `[2]`',
        'incompatible-type',
        '[2]',
      ],
    ]);
    expect(report('map([2], "s")')).toEqual(piped);
    // The value of the pipe names the piped value and its type too. It used
    // to name `["s"]` and the type `list`: the piped value went into the
    // callback slot as the placeholder `_`, which is the identity function
    // there, and the stage `map(x => x, "s")` was the value that was not a
    // function.
    expect(run('[2] |> map("s")').value.toString()).toBe(
      'Error(ErrorCode("incompatible-type", "function", "vector<integer^1>"), [2])'
    );
  });

  test('a stage whose written arguments do not fit any slot', () => {
    // No slot of `fold(reducer, initial, collection)` takes the list and
    // both written arguments. The list then takes the slot that leaves the
    // fewest values that do not fit, the collection slot, and the error is
    // the error of the call written directly: `5` is not a function.
    const piped = report('let xs = [1, 2]\nxs |> fold(5, 0)');
    expect(piped).toEqual([
      ['expected `function`, got `5` at `5`', 'incompatible-type', '5'],
    ]);
    expect(report('let xs = [1, 2]\nfold(5, 0, xs)')).toEqual(piped);
  });

  test('valid stages report nothing', () => {
    expect(report('1..10 |> Take(3)')).toEqual([]);
    expect(report('let f = x => x * 2\n[1,2,3] |> Map(f)')).toEqual([]);
    expect(report('[1,2,3] |> Map(_^2, _)')).toEqual([]);
    expect(report('1..oo |> Take(10) |> x => x^2 |> Sum')).toEqual([]);
    // A name bound by the enclosing function is resolved in its scope.
    expect(report('function f(k) { [1, 2, 3] |> map(x => x + k) }')).toEqual(
      []
    );
  });
});

/**
 * Collection-literal spread (2026-08-14, rulings revised same day):
 * `[...xs, c]` splices into list literals, `set(a, ...s)` into sets,
 * and `{...d, "k": v}` merges dictionaries. Handled at
 * CANONICALIZATION with `Join` semantics: non-tuple collections splice
 * (lazily for an infinite segment); a TUPLE does not spread — tuples are
 * units, `ListFrom` is the explicit converter — so a provable tuple is a
 * loud `spread-tuple` error and a scalar/string is `Join`'s
 * `incompatible-type` error. A lone `[...xs]` is `Join(xs)`. Dictionary
 * merges are LAST-wins on key collisions, while duplicate LITERAL keys
 * keep the literal convention (first wins + diagnostic). Box-route pins in
 * `test/compute-engine/collections.test.ts`.
 */
describe('EPSIL EXECUTE — collection-literal spread', () => {
  test('splices lists and ranges', () => {
    expect(run('let xs = [1, 2]\n[...xs, 3]').value.toString()).toBe('[1,2,3]');
    expect(run('[0, ...(1..3), 9]').value.toString()).toBe('[0,1,2,3,9]');
    expect(
      run('let xs = [1,2]\nlet ys = [4,5]\n[...xs, 3, ...ys]').value.toString()
    ).toBe('[1,2,3,4,5]');
    expect(run('[...[1, 2], 3]').value.toString()).toBe('[1,2,3]');
  });

  test('tuples do NOT spread: loud spread-tuple error', () => {
    const { value } = run('let t = (1, 2)\n[...t, 3]');
    expect(value.toString()).toContain('spread-tuple');
    // The explicit conversion is the escape: ListFrom(t) splices.
    expect(run('let t = (1, 2)\n[...ListFrom(t), 3]').value.toString()).toBe(
      '[1,2,3]'
    );
  });

  test('a lone spread is the list materialization (Join)', () => {
    expect(run('[...(1..4)]').value.toString()).toBe('[1,2,3,4]');
    expect(run('let xs = [1,2]\n[...xs]').value.toString()).toBe('[1,2]');
  });

  test('a scalar spread is one element', () => {
    // `Join`'s scalar rule: a provably scalar operand contributes itself as
    // one element, so `[...5]` is `[5]` (it used to be a loud error).
    expect(run('[...5]').value.toString()).toBe('[5]');
  });

  test('a STRING spread expands to its characters', () => {
    // Formerly a loud error, because a string was not a collection. A string
    // is an indexed collection of its grapheme clusters now, and `...` is an
    // EXPLICIT expansion the author wrote (unlike a broadcast lift, where
    // strings stay atomic), so it yields one element per character — the same
    // reading JavaScript and Python spread give.
    expect(run('[..."ab", 1]').value.toString()).toBe('["a","b",1]');
  });

  test('an infinite spread stays lazy', () => {
    expect(run('[...(1..oo), 5] |> Take(3)').value.toString()).toBe('[1,2,3]');
    expect(run('[...(1..oo), 5] |> Take(8) |> Sum').value.re).toBe(36);
    expect(run('[0, ...(1..oo)] |> Take(3)').value.toString()).toBe('[0,1,2]');
  });

  test('a `Nothing` element is kept around spreads', () => {
    expect(run('[1, Nothing, ...[2]]').value.toString()).toBe(
      '[1,"Nothing",2]'
    );
  });

  test('set spread splices and deduplicates', () => {
    expect(run('let s = set(2, 3)\nset(1, ...s)').value.toString()).toBe(
      'Set(1, 2, 3)'
    );
    expect(run('set(1, ...[2, 2, 3])').value.toString()).toBe('Set(1, 2, 3)');
    expect(run('set(...set(1, 2), ...set(2, 3))').value.toString()).toBe(
      'Set(1, 2, 3)'
    );
  });

  test('a dictionary merge keeps the last value of each key', () => {
    expect(
      run('let d = {"a": 1, "b": 2}\n{...d, "b": 9}').value.toString()
    ).toBe('{"a" -> 1, "b" -> 9}');
    expect(
      run('let d = {"b": 9}\n{"a": 1, "b": 2, ...d}').value.toString()
    ).toBe('{"a" -> 1, "b" -> 9}');
    // A brace of only spreads is a dictionary merge. A set union is
    // spelled `set(...a, ...b)`.
    expect(
      run(
        'let d1 = {"a": 1}\nlet d2 = {"b": 2}\n{...d1, ...d2}'
      ).value.toString()
    ).toBe('{"a" -> 1, "b" -> 2}');
    expect(
      run('let a = set(1)\nlet b = set(2)\nset(...a, ...b)').value.toString()
    ).toBe('Set(1, 2)');
    // A literal key reappearing AFTER a spread is the override idiom:
    // last wins, and no duplicate-key diagnostic fires.
    const override = run('let d = {"a": 5}\n{"a": 1, ...d, "a": 2}');
    expect(override.value.toString()).toBe('{"a" -> 2}');
    expect(override.diagnostics).toEqual([]);
  });

  test('a computed dictionary key reads its binding when the entry is built', () => {
    const { value, diagnostics } = run(`
      function entry(key: string) { {key: 0, [key]: 2} }
      let name = "first"
      let d = entry(name)
      name = "second"
      {...d, [name]: 3}
    `);
    expect(diagnostics).toEqual([]);
    expect(value.json).toEqual({ dict: { key: 0, first: 2, second: 3 } });
  });

  test('a computed entry evaluates key and value once, in source order', () => {
    const { value, diagnostics } = run(`
      let seq = 0
      function key() scope { seq = seq * 10 + 2; "a" }
      function step(i) scope { seq = seq * 10 + i; seq }
      let d = {a: step(1), [key()]: step(3), b: step(4)}
      (seq, d.a, d.b)
    `);
    expect(diagnostics).toEqual([]);
    expect(value.json).toEqual(['Tuple', 1234, 123, 1234]);
  });

  test('computed keys override values in place and separate literal runs', () => {
    const { value, diagnostics } = run(`
      let k = "x"
      let d = {a: 0, [k]: 2, b: 3, [k]: 4, a: 1}
      (keys(d), values(d))
    `);
    expect(diagnostics).toEqual([]);
    expect(value.json).toEqual([
      'Tuple',
      ['List', "'a'", "'x'", "'b'"],
      ['List', 1, 4, 3],
    ]);
    expect(
      run('let k = "x"; {[k]: 1, x: 2, x: 3}').diagnostics[0].message
    ).toEqual(['duplicate-dictionary-key', 'x']);
  });

  test('a computed dictionary key requires text and can hold a missing value', () => {
    expect(run('let k = 1; {[k]: 2}').value.toString()).toContain(
      'incompatible-type'
    );
    expect(
      run('let k = "a"; let d = {[k]: missing}; isMissing(d[k])').value.json
    ).toBe('True');
  });

  test('empty dictionaries and escaped keys round-trip through Epsil', () => {
    for (const source of ['{}', '{"a\\"b\\\\c": "x\\ny"}']) {
      const value = run(source).value.json;
      const printed = serializeEpsil(value);
      expect(printed).toBe(source);
      expect(run(printed).value.json).toEqual(value);
    }
  });

  test('a spread of a VALUELESS dictionary-typed symbol stays symbolic', () => {
    // The bug as filed (2026-08-14): with `d` declared `dictionary<integer>`
    // but not yet assigned, the merge errored with "Expected a collection of
    // pairs, got dictionary<integer>" instead of staying symbolic until the
    // value arrives. This pins the Epsil surface; the box-route twin lives
    // in `collections.test.ts` ("a spread of a VALUELESS dictionary-typed
    // symbol stays symbolic"). A `let` declaration has a value, so the
    // valueless symbol is one that the host declares.
    const ce = new ComputeEngine();
    ce.declare('d', 'dictionary<integer>');
    const { value, diagnostics } = executeEpsil(ce, '{...d, "z": 3}');
    expect(diagnostics).toEqual([]);
    expect(value.isValid).toBe(true);
    expect(value.operator).toBe('DictionaryFrom');
    // Same program with the value present resolves to the merged dictionary.
    expect(
      run(
        'let d: dictionary<integer> = {"a": 1}\n{...d, "z": 3}'
      ).value.toString()
    ).toBe('{"a" -> 1, "z" -> 3}');
  });
});

describe('EPSIL EXECUTE — the bare `_` identity shorthand', () => {
  // A bare `_` in a function slot is the identity function (`x => x`). The
  // Epsil parser accepts `_` in argument position (it is an ordinary symbol
  // token there), so the shorthand has to work on this route too.
  test('Map(_, [1,2,3]) yields the elements unchanged', () => {
    const { value, diagnostics } = run('Map(_, [1, 2, 3])');
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('[1,2,3]');
  });

  test('an eager function-slot operator takes it as well', () => {
    const { value, diagnostics } = run('ChunkBy([1, 1, 2, 2, 3], _)');
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('[[1,1],[2,2],[3]]');
  });

  test('Filter([True, False], _) keeps the truthy elements', () => {
    const { value, diagnostics } = run('Filter([True, False], _)');
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('[True]');
  });
});

describe('EPSIL EXECUTE — `??` and `is`', () => {
  const value = (src: string): string => {
    const { value, diagnostics } = run(src);
    expect(diagnostics).toEqual([]);
    return value.toString();
  };

  test('`??` discharges absence, left to right', () => {
    expect(value('5 ?? 1')).toBe('5');
    expect(value('NaN ?? 7')).toBe('7');
    expect(value('Missing ?? 7')).toBe('7');
    expect(value('NaN ?? Missing ?? 3')).toBe('3');
  });

  test('`??` is lazy: the fallback is not evaluated when the value is present', () => {
    expect(value('1 ?? (1/0)')).toBe('1');
  });

  test('`??` over an out-of-band index discharges the hole', () => {
    expect(value('let xs = [10, 20]\nxs[9] ?? 0')).toBe('0');
  });

  test('`??` inside a lambda body', () => {
    expect(value('let f = (x) => x ?? 0\nf(NaN)')).toBe('0');
  });

  test('`is` is a runtime type test', () => {
    expect(value('5 is integer')).toBe('True');
    expect(value('5 is string')).toBe('False');
    expect(value('"a" is string')).toBe('True');
    expect(value('if 5 is integer { "yes" } else { "no" }')).toBe('"yes"');
  });
});

describe('EPSIL EXECUTE — `break` and `continue`', () => {
  test('`break` leaves the loop', () => {
    // `total` accumulates 1 + 2 and stops: the loop is abandoned at x = 3.
    const { value, diagnostics } = run(
      'let total = 0\nfor x in [1, 2, 3, 4] {\n  if x > 2 { break }\n  total = total + x\n}\ntotal'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(3);
  });

  test('`continue` skips to the next iteration', () => {
    // Every element is visited; only x = 2 is skipped → 1 + 3 + 4.
    const { value, diagnostics } = run(
      'let total = 0\nfor x in [1, 2, 3, 4] {\n  if x == 2 { continue }\n  total = total + x\n}\ntotal'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(8);
  });

  test('`break` in a `while` loop', () => {
    const { value, diagnostics } = run(
      'let k = 0\nwhile True {\n  k = k + 1\n  if k >= 3 { break }\n}\nk'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(3);
  });

  test('`break` targets the INNERMOST loop', () => {
    // The inner loop breaks on its first element, so the outer loop still
    // runs all three times: 3 × 1 = 3.
    const { value, diagnostics } = run(
      'let n = 0\nfor x in [1, 2, 3] {\n  for y in [10, 20] {\n    n = n + 1\n    break\n  }\n}\nn'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(3);
  });
});

describe('EPSIL EXECUTE — diagnostic anchoring inside a NAMED call', () => {
  // The named-argument seam permutes a named call into declaration order
  // before anything downstream runs, so an error's argument index counts
  // DECLARATION slots — while the raw source still lists the arguments as
  // written. `locateError` reconciles the two through the callee's declared
  // parameter names (`argumentAtSlot`, src/epsil/error-location.ts), so the
  // underline lands on the argument the author has to fix. Before that
  // mapping, a reordered call underlined whichever argument happened to sit
  // at the declaration index in WRITTEN order — the wrong one.

  const DEF = 'function f(x: number, y: string) { x + 3 }';

  test('reordered call, faulted argument written LAST', () => {
    const src = `${DEF}\nf(y: "ok", x: "bad")\n1`;
    const { diagnostics } = run(src);
    // The static pass reports it; the run finds the same error at the same
    // anchor and does not report it a second time.
    expect(diagnostics.map((d) => d.message[0])).toEqual(['static-type-error']);
    const from = src.indexOf('x: "bad"');
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('x: "bad"');
    expect(diagnostics[0].range[0]).toBe(from);
  });

  test('reordered call, faulted argument written FIRST', () => {
    const src = `${DEF}\nf(y: 7, x: 1)\n1`;
    const { diagnostics } = run(src);
    expect(diagnostics.length).toBeGreaterThan(0);
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('y: 7');
  });

  test('declaration-order named call anchors as before', () => {
    const src = `${DEF}\nf(x: "bad", y: "ok")\n1`;
    const { diagnostics } = run(src);
    expect(diagnostics.length).toBeGreaterThan(0);
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('x: "bad"');
  });

  test('mixed positional-then-named call anchors on the named argument', () => {
    const src = `${DEF}\nf(1, y: 9)\n1`;
    const { diagnostics } = run(src);
    expect(diagnostics.length).toBeGreaterThan(0);
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('y: 9');
  });

  test('positional-only call is unaffected by the mapping', () => {
    const src = `${DEF}\nf("bad", "ok")\n1`;
    const { diagnostics } = run(src);
    expect(diagnostics.length).toBeGreaterThan(0);
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('"bad"');
  });

  // The seam's own normalization FAILURES are reported against the list AS
  // WRITTEN (`blame()` replaces the offending entry in place — the call was
  // never permuted), so their frame index needs NO slot-name remapping:
  // `errorIndexCountsWrittenArguments` (named-arguments.ts) routes them to
  // direct indexing. Remapping them would move the underline to a bystander.

  test('a duplicate name underlines the second occurrence', () => {
    const src = `${DEF}\nf(y: 1, y: 2)\n1`;
    const { diagnostics } = run(src);
    expect(diagnostics.length).toBeGreaterThan(0);
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('y: 2');
  });

  test('an unknown name underlines the argument that used it', () => {
    const src = `${DEF}\nf(z: 1, x: 2)\n1`;
    const { diagnostics } = run(src);
    expect(diagnostics.length).toBeGreaterThan(0);
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('z: 1');
  });

  test('a positional argument after a named one underlines the positional', () => {
    const src = `${DEF}\nf(y: "ok", 5)\n1`;
    const { diagnostics } = run(src);
    expect(diagnostics.length).toBeGreaterThan(0);
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('5');
  });

  test('a missing required argument anchors on the call', () => {
    // The faulted SLOT has no written argument to underline — what is
    // missing is a parameter — so the anchor stays on the whole call.
    const src = `${DEF}\nf(y: "ok")\n1`;
    const { diagnostics } = run(src);
    expect(diagnostics.length).toBeGreaterThan(0);
    for (const d of diagnostics)
      expect(src.slice(d.range[0], d.range[1])).toBe('f(y: "ok")');
  });

  test('a final-statement error narrows valueRange to the written argument', () => {
    // Errors-are-values: the final statement's RUNTIME error mints no
    // diagnostic (pinned elsewhere) — its presentation-layer anchor is
    // `valueRange`, which flows through the same locator and gets the same
    // mapping. The STATIC pass still reports the type error up front, with
    // the same corrected anchor.
    const src = `${DEF}\nf(y: "ok", x: "bad")`;
    const { diagnostics, valueRange } = run(src);
    expect(diagnostics.map((d) => d.message[0])).toEqual(['static-type-error']);
    expect(src.slice(diagnostics[0].range[0], diagnostics[0].range[1])).toBe(
      'x: "bad"'
    );
    expect(src.slice(valueRange[0], valueRange[1])).toBe('x: "bad"');
  });
});

describe('EPSIL EXECUTE — named calls to `:=`-assigned callees (static tier)', () => {
  // Assignment and declaration are evaluation-time effects, so the static
  // pre-pass — which canonicalizes every statement before any evaluates —
  // used to see the callee of a named call as an auto-declared symbol with no
  // parameter names, and drew one false `argument-names-unavailable`
  // diagnostic per argument for a program that runs fine. The pass now
  // registers the signature such a statement pins for its LATER statements
  // (`registerPinnedSignature`, src/epsil/static-diagnostics.ts).

  test('named call to a `:=`-assigned annotated literal is statically clean', () => {
    const { value, diagnostics } = run(
      'let f = (x: number, y: string) => x + 3\nf(y: "ok", x: 1)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('named call through an annotated declaration is statically clean', () => {
    const { value, diagnostics } = run(
      'const g : (x: number, y: string) -> number = (x, y) => x + 3\ng(y: "ok", x: 1)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('an annotation-only declaration pins the names too', () => {
    // No initializer: the declaration gives the signature of the function
    // that the `function` statement of the same name defines. The call
    // permutes against the declared parameter names.
    const { value, diagnostics } = run(
      'let g : (x: number, y: string) -> number\nfunction g(a, b) { a }\ng(y: "ok", x: 1)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('1');
  });

  test('positional-call control: unchanged, statically clean', () => {
    const { value, diagnostics } = run(
      'let f = (x: number, y: string) => x + 3\nf(1, "ok")'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('a named call to an UNANNOTATED `:=`-assigned literal is statically clean', () => {
    // An inferred signature keeps the parameter names of the literal
    // (`(x: unknown, y: unknown) -> number`), so the named call finds each
    // slot, at run time and in the static tier (user decision 2026-10-25).
    const { value, diagnostics } = run(
      'let h = (x, y) => x + 3\nh(y: 2, x: 1)'
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(4);
  });

  test('a named call written BEFORE the assignment still declines', () => {
    // Registration follows statement order, so statement 1's callee has no
    // names to check — matching the runtime, where `f` is unassigned there:
    // two static diagnostics plus statement 1's runtime-error, and none for
    // statement 3, which computes 12.
    const src =
      'f(y: "ok", x: 1)\nlet f = (x: number, y: string) => x + 3\nf(y: "no", x: 9)';
    const { value, diagnostics } = run(src);
    expect(diagnostics.map((d) => d.message[3])).toEqual([
      'read-before-declaration',
    ]);
    expect(value.re).toBe(12);
    const firstLineEnd = src.indexOf('\n');
    for (const d of diagnostics)
      expect(d.range[1]).toBeLessThanOrEqual(firstLineEnd);
  });

  test('reassignment: the LATEST annotated literal owns the names', () => {
    // The signature derived from an annotated literal is a record of that
    // literal, so a reassignment of another annotated literal with the same
    // parameter types replaces its names: the call is matched against the
    // names of the literal that runs. The names of the first literal are
    // then unknown, at runtime and in the static tier.
    const head =
      'let f = (x: number, y: number) => x + 3\nf := (a: number, b: number) => a * b\n';
    const latest = run(head + 'f(a: 2, b: 5)');
    expect(latest.diagnostics).toEqual([]);
    expect(latest.value.re).toBe(10);

    const first = run(head + 'f(x: 2, y: 5)');
    expect(first.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'argument-name-unknown'],
    ]);
    expect(first.value.errors.length).toBeGreaterThan(0);
  });

  test('reassignment with another inferred result: the latest literal owns the names', () => {
    // The result of the first literal is a record of that literal, not a
    // contract: the run time accepts a second literal with another result,
    // and the static tier takes its names and its result.
    const head =
      'let h = (x: integer, y: integer) => x - y\nh := (a: integer, b: integer) => (a - b) / 2\n';
    const latest = run(head + 'h(a: 3, b: 5)');
    expect(latest.diagnostics).toEqual([]);
    expect(latest.value.re).toBe(-1);
    const first = run(head + 'h(x: 3, y: 5)');
    expect(first.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'argument-name-unknown'],
    ]);
    expect(first.value.errors.length).toBeGreaterThan(0);

    const text = run(
      'let h = (x: real, y: real) => x - y\nh := (a: real, b: real) => "s"\nh(a: 3, b: 5)'
    );
    expect(text.diagnostics).toEqual([]);
    expect(text.value.toString()).toBe('"s"');
  });

  test('reassignment of a partly annotated literal: a bare parameter keeps its name', () => {
    // The signature of a partly annotated literal names all its parameters,
    // the bare ones too, at run time and in the static tier.
    const head =
      'let h = (x: real, y: real) => x - y\nh := (y, x: real) => x - y\n';
    const named = run(head + 'h(y: 5, x: 3)');
    expect(named.diagnostics).toEqual([]);
    expect(named.value.re).toBe(-2);
    const mixed = run(head + 'h(5, x: 3)');
    expect(mixed.diagnostics).toEqual([]);
    expect(mixed.value.re).toBe(-2);
  });

  test('a refused reassignment of an annotated literal with no parameter names keeps the pin', () => {
    // A literal with bare parameters and a stated result is annotated: the
    // run time checks it against the signature that `h` has, and refuses
    // `(unknown) -> string` over `(x: integer) -> integer`. The binding
    // keeps its signature, so the static tier keeps the pin and its names.
    // An Epsil arrow cannot state a result, so the literal is written in
    // MathJSON.
    const ce = new ComputeEngine();
    const literal: MathJsonExpression = [
      'Function',
      ['Typed', ['Block', "'s'"], "'string'"],
      'u',
    ];
    ce.assign('h', ce.box(['Function', 'x', ['Typed', 'x', 'integer']]));
    expect(() => ce.assign('h', ce.box(literal))).toThrow(/not compatible/);

    // `h` is declared with its signature, which a later value must match.
    const source =
      'let h: (x: integer) -> integer = (x: integer) => x\nh := (u) => "s"\nh(x: 3)';
    const [ast] = parseEpsil(source);
    const statements = (ast as { fn: MathJsonExpression[] }).fn;
    const assign = statements[2] as { fn: MathJsonExpression[] };
    assign.fn[2] = literal;
    expect(staticDiagnostics(new ComputeEngine(), ast!, source)).toEqual([]);
  });

  // A `function` statement and an assignment of a function literal change
  // the same definition, in either order. The static tier must see the
  // definition that the run time has.
  const codes = (r: ReturnType<typeof run>) =>
    r.diagnostics.map((d) => [d.message[0], d.message[3]]);
  const NAME_UNKNOWN = [['static-type-error', 'argument-name-unknown']];

  test('the first authored function-value declaration stands', () => {
    const head = 'let h = (x: integer) => x\nfunction h(u) -> string { "s" }\n';
    const accepted = run(head + 'h(x: 3)');
    expect(codes(accepted)).toEqual([
      ['static-type-error', 'variable-redeclaration'],
    ]);
    expect(accepted.value.re).toBe(3);
    const rejected = run(head + 'h(u: 3)');
    expect(codes(rejected)).toEqual([
      ['static-type-error', 'variable-redeclaration'],
      ...NAME_UNKNOWN,
    ]);
    expect(rejected.value.operator).toBe('Error');
  });

  test('canonical hoisting does not replace an earlier authored value declaration', () => {
    const head =
      'let h = (x: integer) => x\nfunction h(u: integer) { u + 1 }\n';
    const rejected = run(head + 'h(u: 3)');
    expect(codes(rejected)).toEqual([
      ['static-type-error', 'variable-redeclaration'],
      ...NAME_UNKNOWN,
    ]);
    expect(rejected.value.operator).toBe('Error');
    const first = run(head + 'h(x: 3)');
    expect(codes(first)).toEqual([
      ['static-type-error', 'variable-redeclaration'],
    ]);
    expect(first.value.re).toBe(3);
  });

  test('an assignment over a `function` statement follows the reassignment rules', () => {
    // An unannotated literal replaces the definition, and its signature
    // has the names of the literal.
    const bare = 'function h(x: integer) { x }\nh := (u) => "s"\n';
    const named = run(bare + 'h(x: 3)');
    expect(codes(named)).toEqual([]);
    expect(named.value.toString()).toBe(
      'Error(ErrorCode("argument-name-unknown", "x", "declared parameter names: `u`"))'
    );
    const renamed = run(bare + 'h(u: 3)');
    expect(renamed.diagnostics).toEqual([]);
    expect(renamed.value.toString()).toBe('"s"');
    const positional = run(bare + 'h(3)');
    expect(positional.diagnostics).toEqual([]);
    expect(positional.value.toString()).toBe('"s"');

    // A compatible annotated literal gives its names.
    const annotated =
      'function h(x: integer) { x }\nh := (u: integer) => u + 1\n';
    const latest = run(annotated + 'h(u: 3)');
    expect(latest.diagnostics).toEqual([]);
    expect(latest.value.re).toBe(4);
    expect(codes(run(annotated + 'h(x: 3)'))).toEqual([]);

    // A definition with several clauses is replaced by the literal.
    const clauses = run(
      'function h(x: integer) { x }\nfunction h(x: string) { x }\n' +
        'h := (u: integer) => u + 1\nh(u: 3)'
    );
    expect(clauses.diagnostics).toEqual([]);
    expect(clauses.value.re).toBe(4);
  });

  test('the pass does not change a function defined by an earlier program', () => {
    const ce = new ComputeEngine();
    executeEpsil(ce, 'function h(x: integer) { x }');
    const source = 'h := (u) => "s"\nh(x: 3)';
    const [ast] = parseEpsil(source);
    staticDiagnostics(ce, ast!, source);
    expect(ce.lookupDefinition('h')!.operator!.signature.toString()).toBe(
      '(x: integer) -> integer'
    );
  });

  test('an assignment over a function of an earlier program follows the reassignment rules', () => {
    // The run time changes the definition that the earlier program made, so
    // the static tier must see the change. It makes it on a binding of its
    // own: the definition of the earlier program stays as it is.
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const check = (earlier: string, source: string) => {
        const ce = new ComputeEngine();
        executeEpsil(ce, earlier);
        const binding = ce.lookupDefinition('h')!;
        const half = binding.operator;
        const [ast] = parseEpsil(source);
        const diagnostics = staticDiagnostics(ce, ast!, source).map((d) => [
          d.message[0],
          d.message[3],
        ]);
        expect(ce.lookupDefinition('h')).toBe(binding);
        expect(ce.lookupDefinition('h')!.operator).toBe(half);
        expect(half!.signature.toString()).toBe('(x: integer) -> integer');
        return { diagnostics, result: executeEpsil(ce, source) };
      };

      // An unannotated literal replaces the definition, and its signature
      // has the names of the literal.
      const bare = check(
        'function h(x: integer) { x }',
        'h := (u) => "s"\nh(x: 3)'
      );
      expect(bare.diagnostics).toEqual([]);
      expect(codes(bare.result)).toEqual([]);
      expect(bare.result.value.toString()).toBe(
        'Error(ErrorCode("argument-name-unknown", "x", "declared parameter names: `u`"))'
      );

      // A compatible annotated literal gives its names.
      const head = 'h := (u: integer) => u + 1\n';
      const latest = check('function h(x: integer) { x }', head + 'h(u: 3)');
      expect(latest.diagnostics).toEqual([]);
      expect(latest.result.diagnostics).toEqual([]);
      expect(latest.result.value.re).toBe(4);
      const old = check('function h(x: integer) { x }', head + 'h(x: 3)');
      expect(old.diagnostics).toEqual([]);
      expect(codes(old.result)).toEqual([]);
      expect(old.result.value.errors.length).toBeGreaterThan(0);

      expect(error).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
  });

  test('a refused assignment over a function of an earlier program leaves its definition', () => {
    // The run time refuses `h := (u: string) => u`, because the definition
    // that the earlier program made takes an integer, and the `function`
    // statement then adds a clause to that definition. The static tier must
    // not change the definition of the earlier program: not on the refused
    // assignment, and not on the `function` statement that follows it.
    const error = jest.spyOn(console, 'error').mockImplementation(() => {});
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    try {
      const ce = new ComputeEngine();
      executeEpsil(ce, 'function h(x: integer) { x }');
      const binding = ce.lookupDefinition('h')!;
      const half = binding.operator!;
      const source =
        'h := (u: string) => u\nfunction h(a: string) { a }\nh(a: "s")';
      const [ast] = parseEpsil(source);
      const diagnostics = staticDiagnostics(ce, ast!, source);
      expect(diagnostics).toEqual([]);
      expect(ce.lookupDefinition('h')).toBe(binding);
      expect(binding.operator).toBe(half);
      expect(half.signature.toString()).toBe('(x: integer) -> integer');
      expect(multiClauseState(binding)).toBeUndefined();

      const result = executeEpsil(ce, source);
      expect(codes(result)).toEqual([]);
      expect(result.value.string).toBe('s');

      expect(error).not.toHaveBeenCalled();
      expect(warn).not.toHaveBeenCalled();
    } finally {
      error.mockRestore();
      warn.mockRestore();
    }
  });

  test('a later function statement cannot replace the first authored const', () => {
    const head = 'const h = (x: integer) => x\nfunction h(u: string) { u }\n';
    const first = run(head + 'h(x: 3)');
    expect(codes(first)).toEqual([
      ['static-type-error', 'variable-redeclaration'],
    ]);
    expect(first.value.re).toBe(3);
    const rejected = run(head + 'h(u: "a")');
    expect(codes(rejected)).toEqual([
      ['static-type-error', 'variable-redeclaration'],
      ...NAME_UNKNOWN,
    ]);
    expect(rejected.value.operator).toBe('Error');
  });

  test('reassignment that annotates a bare parameter: the annotation replaces the inferred type', () => {
    // The type of the bare `p` is inferred from `p[1]`. It is not a contract:
    // the run time accepts a literal that annotates the parameter with
    // another type, and takes its names.
    const head =
      'let h = (p, n: number) => p[1] + n\nh := (q: string, m: number) => m\n';
    const latest = run(head + 'h(q: "s", m: 1)');
    expect(latest.diagnostics).toEqual([]);
    expect(latest.value.re).toBe(1);
    const old = run(head + 'h(p: "s", n: 1)');
    expect(old.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'argument-name-unknown'],
    ]);
    expect(old.value.errors.length).toBeGreaterThan(0);
  });

  test('reassignment that leaves a bare parameter bare: the inferred type stays', () => {
    const ce = new ComputeEngine();
    const r = executeEpsil(
      ce,
      'let h = (p, n: number) => p[1] + n\nh := (q, m: number) => q[1] * m\nh(q: [5], m: 2)'
    );
    expect(r.diagnostics).toEqual([]);
    expect(r.value.re).toBe(10);
    expect(ce.lookupDefinition('h')!.value!.type.toString()).toBe('function');
  });

  test('reassignment of an unannotated literal: the names change', () => {
    // At run time the unannotated literal replaces the signature that the
    // first literal gave, and the new signature has the names of the new
    // literal. The static tier replaces the pin too, and reports the same
    // error.
    const head =
      'let f = (x: number, y: number) => x + 3\nf := (a, b) => a * b\n';
    const named = run(head + 'f(x: 2, y: 5)');
    expect(named.diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'argument-name-unknown'],
    ]);
    expect(named.value.toString()).toBe(
      'Error(ErrorCode("argument-name-unknown", "x", "declared parameter names: `a`, `b`"))'
    );
    const renamed = run(head + 'f(b: 2, a: 5)');
    expect(renamed.diagnostics).toEqual([]);
    expect(renamed.value.re).toBe(10);
    const positional = run(head + 'f(2, 5)');
    expect(positional.diagnostics).toEqual([]);
    expect(positional.value.re).toBe(10);
    // A later annotated literal gives the names again.
    const again = run(
      head + 'f := (u: number, v: number) => u - v\nf(v: 5, u: 2)'
    );
    expect(again.diagnostics).toEqual([]);
    expect(again.value.re).toBe(-3);
  });

  test('incompatible reassignment: the first names keep working, no false static diagnostics', () => {
    // The incompatible literal reassignment fails at runtime (surfaced as
    // statement 2's runtime-error) and leaves the original binding in force,
    // so the final call computes 4 with the FIRST signature's names — and
    // draws no static diagnostic.
    // `f` is declared with its signature, which a later value must match.
    const src =
      'let f: (x: number, y: string) -> number = (x: number, y: string) => x + 3\nf := (a: number, b: number) => a * b\nf(x: 1, y: "ok")';
    const { value, diagnostics } = run(src);
    expect(diagnostics.map((d) => [d.message[0], d.message[3]])).toEqual([
      ['static-type-error', 'assignment-type-mismatch'],
    ]);
    expect(value.re).toBe(4);
  });
});

describe('EPSIL EXECUTE — a parameter shadows a same-named outer binding', () => {
  // A function literal's parameter is a fresh local: inside the body, its name
  // denotes the argument, never a same-named binding of the enclosing scope.
  // That was already true in value position but not in OPERATOR position — the
  // call `bump(2)` in a body whose parameter is `bump` resolved to the outer
  // `bump` at canonicalization time, so the literal applied the wrong function
  // and returned a silently wrong number.
  //
  // The parameter names here are deliberately not engine builtins: a builtin
  // name would answer these calls on its own and the probe would prove nothing.

  test('a parameter shadows an outer `const` holding a function', () => {
    const { value, diagnostics } = run(
      [
        'const bump = (x) => x + 1',
        'const applyTwo = (bump) => bump(2)',
        'applyTwo((x) => x * 10)',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(20);
  });

  test('a parameter shadows an outer named function definition', () => {
    const { value, diagnostics } = run(
      [
        'bump(x) = x + 1',
        'const applyTwo = (bump) => bump(2)',
        'applyTwo((x) => x * 10)',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(20);
  });

  test('a parameter of a named function definition shadows too', () => {
    const { value, diagnostics } = run(
      [
        'const bump = (x) => x + 1',
        'applyTwo(bump) = bump(2)',
        'applyTwo((x) => x * 10)',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(20);
  });

  test('an ANNOTATED function-typed parameter shadows too', () => {
    const { value, diagnostics } = run(
      [
        'const bump = (x) => x + 1',
        'const applyTwo = (bump: (number) -> number) => bump(2)',
        'applyTwo((x) => x * 10)',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(20);
  });

  test('the shadowed outer binding is intact after the call', () => {
    // Shadowing is confined to the body: the outer `bump` is neither
    // overwritten nor consumed by the call that shadowed it.
    const { value, diagnostics } = run(
      [
        'const bump = (x) => x + 1',
        'const applyTwo = (bump) => bump(2)',
        'let inner = applyTwo((x) => x * 10)',
        'let outer = bump(5)',
        '[inner, outer]',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('[20,6]');
  });

  test('a parameter shadows an outer `let` holding a function', () => {
    const { value, diagnostics } = run(
      [
        'let bump = (x) => x + 1',
        'const applyTwo = (bump) => bump(2)',
        'applyTwo((x) => x * 10)',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(20);
  });

  test('a parameter shadows an outer non-function `const`', () => {
    const { value, diagnostics } = run(
      [
        'const offset = 5',
        'const wrap = (offset) => offset + 1',
        'wrap(10)',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(11);
  });

  test('an inner parameter shadows an outer parameter of the same name', () => {
    // The inner literal re-binds `bump`, so its `bump(2)` is the inner
    // argument (×100), and the outer `bump` is still the outer argument (×10)
    // where the outer body applies it: 200 + 20.
    const { value, diagnostics } = run(
      [
        'const applyTwo = (bump) => ((bump) => bump(2))((y) => y * 100) + bump(2)',
        'applyTwo((x) => x * 10)',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(220);
  });

  test('the compiled path agrees with the interpreter', () => {
    // Same program under `jit: 'auto'`, called enough times to make
    // auto-compilation worthwhile: a compiled call must not answer differently
    // from an interpreted one. (The compiler fails such a call closed and the
    // interpreter runs it; what is asserted here is the ANSWER, not which tier
    // produced it.)
    const ce = new ComputeEngine();
    ce.jit = 'auto';
    const { value, diagnostics } = executeEpsil(
      ce,
      [
        'const bump = (x) => x + 1',
        'const applyTwo = (bump) => bump(2)',
        'let acc = 0',
        'for k in [1, 2, 3, 4, 5, 6, 7, 8, 9, 10] { acc = acc + applyTwo((x) => x * 10) }',
        'acc',
      ].join('\n')
    );
    expect(diagnostics).toEqual([]);
    expect(value.re).toBe(200);
  });
});

describe('EPSIL EXECUTE — literal narrowing at a `character` declaration', () => {
  // Epsil has no character literal, so a one-grapheme-cluster string LITERAL
  // written at a `character`-typed name becomes that character — the same
  // conversion that already happens at a `character` PARAMETER
  // (`docs/STRING_ROADMAP.md`, design constraint 4). A non-literal string does
  // NOT convert, and a multi-cluster literal is still an error.

  test('`let c: character = "a"` runs and binds the character', () => {
    const { value, diagnostics } = run('let c: character = "a"\nc');
    expect(diagnostics).toEqual([]);
    expect(value.type.toString()).toBe('character');
    expect(value.isSame(new ComputeEngine().character('a'))).toBe(true);
    expect(checkSource('let c: character = "a"').diagnostics).toEqual([]);
  });

  test('`const` and a reassignment narrow the same way', () => {
    expect(run('const c: character = "a"\nc').value.type.toString()).toBe(
      'character'
    );
    expect(checkSource('const c: character = "a"').diagnostics).toEqual([]);
    // An ASSIGNMENT to an already-declared `character` name narrows too.
    const { value, diagnostics } = run('let c: character = "a"\nc = "b"\nc');
    expect(diagnostics).toEqual([]);
    expect(value.type.toString()).toBe('character');
    expect(value.isSame(new ComputeEngine().character('b'))).toBe(true);
  });

  test('a one-cluster NON-ASCII literal narrows too', () => {
    // "One character" is one CLUSTER, not one code point: the flag of France
    // is the regional-indicator pair F + R (two astral code points).
    const { value, diagnostics } = run(
      'let c: character = "\u{1F1EB}\u{1F1F7}"\nc'
    );
    expect(diagnostics).toEqual([]);
    expect(value.type.toString()).toBe('character');
  });

  test('a MULTI-cluster literal is still an error, statically and at run time', () => {
    const { diagnostics } = run('let c: character = "ab"\nc');
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(JSON.stringify(diagnostics)).toContain('incompatible-type');
    const checked = checkSource('let c: character = "ab"').diagnostics;
    expect(checked.length).toBe(1);
    expect(checked[0].severity).toBe('error');
    expect(JSON.stringify(checked[0])).toContain('incompatible-type');
  });

  test('a NON-literal string does not implicitly convert', () => {
    // Only literals narrow; `CharacterFrom(s)` is the explicit conversion.
    const { diagnostics } = run('let s = "a"\nlet c: character = s\nc');
    expect(diagnostics.length).toBeGreaterThan(0);
    expect(JSON.stringify(diagnostics)).toContain('incompatible-type');
    // The explicit conversion is accepted.
    expect(
      run(
        'let s = "a"\nlet c: character = CharacterFrom(s)\nc'
      ).value.type.toString()
    ).toBe('character');
  });
});

describe('EPSIL CHECK — `CharacterFrom` of a bad literal is a STATIC error', () => {
  // The operand is written in the source, so its cluster count cannot change
  // between canonicalization and evaluation: `CharacterFrom` decides a string
  // LITERAL at canonicalization, which is what lets `epsil check` report it
  // without running the program.

  test('a multi-cluster or empty literal is reported by `epsil check`', () => {
    for (const source of ['CharacterFrom("ab")', 'CharacterFrom("")']) {
      const { diagnostics } = checkSource(source);
      expect(diagnostics.length).toBe(1);
      expect(diagnostics[0].severity).toBe('error');
      expect(JSON.stringify(diagnostics[0])).toContain('incompatible-type');
    }
  });

  test('a one-cluster literal and a non-literal operand are silent', () => {
    expect(checkSource('CharacterFrom("a")').diagnostics).toEqual([]);
    // A symbol operand keeps the call form — its text is not known until the
    // program runs, so there is nothing to report statically.
    expect(checkSource('let s = "ab"\nCharacterFrom(s)').diagnostics).toEqual(
      []
    );
  });
});

describe('EPSIL EXECUTE — a collection that holds a refused call', () => {
  // The call `h("abc")` is refused when it is boxed: the parameter of `h` is
  // a `real`. The error is the value of that cell only. The other cells of
  // the collection are evaluated.
  const REFUSED =
    'Error(ErrorCode("incompatible-type", "real", "string"), "abc")';

  test.each([
    ['[a, h("abc")]', `[5,${REFUSED}]`],
    ['[a + 1, h("abc"), a]', `[6,${REFUSED},5]`],
    ['(a, h("abc"))', `(5, ${REFUSED})`],
    ['[a, [a, h("abc")]]', `[5,[5,${REFUSED}]]`],
  ])('%s', (expression, expected) => {
    const { value } = run(`let a = 5\nh(u: real) = 7\n${expression}`);
    expect(value.toString()).toBe(expected);
  });

  test('an arithmetic operand bubbles the error', () => {
    const { value } = run('let a = 5\nh(u: real) = 7\nh("abc") + a');
    expect(value.toString()).toBe(REFUSED);
  });
});

describe('EPSIL EXECUTE — an assignment of a list of lists of unknown elements (CE-2106)', () => {
  test('a loop that grows a list of lists of tuples runs', () => {
    // The value assigned has the type `list<list>`, the local
    // `list<list<tuple<number, number>>>`: the inner lists can hold tuples.
    const { value, diagnostics } = run(`let levels = [[(1, 0)]]
for d in 1..2 {
  let prev = levels[d]
  levels = [...levels, listFrom(flatMap(1..length(prev), j => [(2 * prev[j][1], j)]))]
}
levels`);
    expect(diagnostics).toEqual([]);
    expect(value.toString()).toBe('[[(1, 0)],[(2, 1)],[(4, 1)]]');
  });

  test('a number among the lists is still refused', () => {
    const { diagnostics } = run(
      'let a = [[1]]\nlet b = [2]\na = [...a, b, 3]\na'
    );
    expect(diagnostics.map((d) => d.message[3])).toEqual([
      'assignment-type-mismatch',
    ]);
  });
});
