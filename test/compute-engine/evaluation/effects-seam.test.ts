import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, sep } from 'node:path';

import { ComputeEngine } from '../../../src/compute-engine';

/**
 * # The `Function`-literal construction seam — guard test
 *
 * Stage 2 of the effects model (`docs/EFFECTS-MODEL.md`, "Inference") requires
 * ONE choke point:
 *
 * > The effect walk runs where a `Function` literal's signature type is
 * > constructed. […] Stage 2 must route them through a single shared
 * > construction seam that performs the walk, plus a **guard test that fails
 * > if a construction site bypasses it** — a missed site silently reintroduces
 * > the inline-callback gap.
 *
 * The seam is `src/compute-engine/boxed-expression/effects-inference.ts`.
 *
 * ## The mechanism, and why this one
 *
 * A construction site builds an *expression*; the arrow only ever materializes
 * on `.type`. So the guard has two halves:
 *
 * 1. **Behavioral (the teeth).** A route matrix: for every way the engine
 *    produces a `Function` literal — `ce.parse`, `ce.box`, `ce.function`,
 *    `ce._fn` (canonical, non-canonical, structural), `ce.expr`, and the
 *    internal constructions in `library/calculus.ts`, `library/collections.ts`,
 *    `library/core.ts`, `engine-declarations.ts` — the resulting literal's type
 *    must carry the effect specifier the walk infers. A site that built an
 *    arrow by hand would show up here as a missing specifier.
 * 2. **Structural (the review gate).** The set of `src/` files importing the
 *    seam is pinned, and the one delegating call site is pinned to its exact
 *    text. Adding a second builder — or re-implementing the walk — cannot land
 *    without editing this test, which is the review the spec asks for.
 *
 * A pure regex hunt for "something that looks like an arrow being built" was
 * rejected: the fingerprint (`functionLiteralParameters` + `parseType`) already
 * false-positives on `engine-declarations.ts`, so it would be brittle in the
 * expensive direction — noisy, then disabled.
 */

const SRC = join(__dirname, '../../../src');

/** Every `.ts` file under `src/`, as `[repoRelativePath, contents]`. The
 *  path has `/` separators on every platform, Windows included. */
function sourceFiles(): [string, string][] {
  const out: [string, string][] = [];
  const walk = (dir: string): void => {
    for (const entry of readdirSync(dir)) {
      const p = join(dir, entry);
      if (statSync(p).isDirectory()) walk(p);
      else if (entry.endsWith('.ts'))
        out.push([
          p
            .slice(SRC.length + 1)
            .split(sep)
            .join('/'),
          readFileSync(p, 'utf-8'),
        ]);
    }
  };
  walk(SRC);
  return out;
}

describe('The Function-literal construction seam is the only builder', () => {
  it('the seam is imported only by the reviewed consumers', () => {
    // Adding a consumer is legitimate — but it must be reviewed, because a
    // consumer that builds an arrow ITSELF (rather than delegating) is the
    // bypass this whole seam exists to prevent.
    const ALLOWED = [
      'compute-engine/boxed-expression/boxed-function.ts',
      'compute-engine/boxed-expression/boxed-operator-definition.ts',
      // The record of the stored values that the declared-type check
      // admitted because their type only overlaps the declared type
      // (`noteOverlapAdmitted`): a read of the symbol tests the evaluated
      // value against the declared type with the same store check
      // (`storeAdmission`, read by `overlapReadError`; ROADMAP CE-800). It
      // READS types; it never builds an arrow.
      'compute-engine/boxed-expression/store-admission.ts',
      // (The runtime effect channel, `effects-of.ts`, no longer appears here:
      // the seam re-exported `signatureEffects` for it, and since item 142 the
      // dependency runs the other way — the seam reads the channel's shared
      // `effectiveDischarge` so both channels apply ONE discharge rule. It now
      // reads `signatureEffects` from `common/type/utils.ts`, where it is
      // defined; it still never builds an arrow.)
      // The value-definition constructor: it applies the per-axis declared/
      // inferred split (`matchesDeclaredTypeAxes`) to the value-vs-type
      // compatibility check. It READS a stored literal's arrow; it never
      // builds one.
      'compute-engine/boxed-expression/boxed-value-definition.ts',
      // Argument validation's placeholder-signature reconciliation
      // (`admitsPlaceholderSignature`): a function-typed operand whose
      // INFERRED arrow carries `unknown` slots adopts the expected
      // parameter's slots before the admission check (the placeholder
      // ruling, 2026-08-15 — previously this admission rode on the
      // erroneous `any <: unknown` edge, removed 2026-08-17). It READS the
      // operand's arrow through `refineDeclaredPlaceholders`; it never
      // builds one.
      'compute-engine/boxed-expression/validate.ts',
      // The lowering of a function value that a host compiles (CE-1954): a
      // local of the block that made the value is held as a constant only
      // when the text of its block writes it once (`blockLocalWrittenOnce`).
      // It COUNTS the writes of a name in the block's statements; it runs no
      // walk and builds no arrow.
      'compute-engine/compilation/ir/lower.ts',
      // Document preparation installs a function row's contract. With
      // `withArrowEffects` it puts on the body's inferred signature either the
      // host's stated effects or the effects that the walk gave the body's own
      // `.type`; it RUNS no walk and computes no effect set of its own.
      'compute-engine/document-preparation/prepare-document.ts',
      'compute-engine/engine-declarations.ts',
      // The provisional re-derivation checks a rebuilt VALUE-bound literal
      // against its declared effects contract (`installRebuiltLiteral`): it
      // RUNS the walk over the rebuilt literal to read the inferred set and
      // `unresolvedHead`, and builds `EffectContractError` for the message.
      // It builds no arrow.
      'compute-engine/boxed-expression/literal-installation.ts',
      // Repair recognizes effects errors so assignment can roll back.
      'compute-engine/boxed-expression/provisional-repair.ts',
      // Function utilities ask the seam for the parameter signature and
      // translate effects errors into expression values.
      'compute-engine/function-utils.ts',
      // If and Which ask hasDeferredEffect() whether an undecided guard
      // may leave a branch symbolic. They construct no signature.
      'compute-engine/library/control-structures.ts',
      // The protocol dispatcher's DERIVED effect set: a function requirement
      // with a bare effect specifier imposes no bound, so the dispatcher's
      // effects are the union of the inferred effects of the registered
      // conforming implementations (`docs/TYPE_SYSTEM_ROADMAP.md`, Appendix B,
      // "Changing a field is an effect"). It RUNS the walk over each
      // conformer's stored literal; it builds no arrow of its own.
      'compute-engine/engine-protocols.ts',
      'compute-engine/library/core.ts',
      // Clause accumulation enforces the default-`!scope` ceiling for the
      // multi-clause route: a clause set installs an `evaluate` DISPATCH
      // function with an already-unioned effect row presented as author-stated,
      // so the operator-definition constructor's walk-and-gate never sees a
      // clause body and `defineFunctionClause` has to run the check itself
      // (`checkEffectContract()`); every arrow it handles comes from that literal's own `.type`, so it
      // builds none.
      'compute-engine/multi-clause.ts',
      // The `parallel-effect` rule of the Epsil checker: the body of a
      // parallel loop can have only the `random` effect. It RUNS the walk
      // over a literal `Function(body)` built from the raw body and reads the
      // inferred set and `unresolvedHead`; it builds no arrow.
      // Diagnostic flow reads existing admission/effect rules without building
      // an arrow or installing it on a binding.
      'epsil/diagnostic-flow.ts',
      // The symbolic values of a standalone Epsil program: a store tests a
      // value against its declared type with `storeAdmission`, as the
      // interpreter does. It READS the verdict; it builds no arrow.
      'epsil/machine-symbolic.ts',
      'epsil/parallel-checks.ts',
      // The declared-type check of the Epsil checker judges a closed literal
      // as the store judges it when the statement runs (CE-3022). It READS
      // the verdict of `storeAdmission` for a value and a declared type; it
      // builds no arrow.
      'epsil/static-diagnostics.ts',
    ].sort();

    const importers = sourceFiles()
      .filter(
        ([path, src]) =>
          !path.endsWith('boxed-expression/effects-inference.ts') &&
          /from\s+'[^']*effects-inference\.js'/.test(src)
      )
      .map(([path]) => path)
      .sort();

    expect(importers).toEqual(ALLOWED);
  });

  it('`type()` delegates the Function case verbatim, and builds no arrow', () => {
    const src = sourceFiles().find(([p]) =>
      p.endsWith('boxed-expression/boxed-function.ts')
    )![1];

    expect(src).toContain(
      "if (expr.operator === 'Function')\n    return functionLiteralCallSignatureType(expr);"
    );
    // The shape accessors are the raw material of an arrow. `boxed-function.ts`
    // must not touch them: it delegates.
    expect(src).not.toMatch(
      /functionLiteralParameters|functionLiteralReturnType/
    );
  });

  it('the definition route runs the walk rather than its own', () => {
    // `boxed-operator-definition.ts` assembles a DEFINITION signature from a
    // lambda body (`(unknown, …) -> bodyType`). That is not the literal's arrow
    // — the effect set is stamped onto it by `_setEffects` — but it must get
    // that set from the seam, never from a private re-implementation.
    const src = sourceFiles().find(([p]) =>
      p.endsWith('boxed-expression/boxed-operator-definition.ts')
    )![1];
    expect(src).toContain('inferFunctionLiteralEffects(');
    expect(src).not.toMatch(/function inferLambdaFlags/);
  });
});

/** The effect specifier on a literal's arrow, or `''` when the arrow is pure. */
function specifier(t: string): string {
  const m = /\)\s*([a-z_ ]*?)\s*->/.exec(t);
  return m ? m[1] : `NO ARROW in "${t}"`;
}

describe('Every Function-literal construction route runs the walk', () => {
  // Each route produces the literal `(x) ↦ Random()`; the arrow must carry
  // `random`. A construction site that assembled its own signature would land
  // here with an empty specifier.
  const RANDOM_BODY = ['Random'];

  it('ce.box', () => {
    const ce = new ComputeEngine();
    expect(
      specifier(ce.box(['Function', RANDOM_BODY, 'x']).type.toString())
    ).toBe('random');
  });

  it('ce.parse', () => {
    const ce = new ComputeEngine();
    expect(
      specifier(ce.parse('x \\mapsto \\operatorname{Random}()').type.toString())
    ).toBe('random');
  });

  it('ce.expr', () => {
    const ce = new ComputeEngine();
    expect(
      specifier(ce.expr(['Function', RANDOM_BODY, 'x']).type.toString())
    ).toBe('random');
  });

  it('ce.function (canonical)', () => {
    const ce = new ComputeEngine();
    const literal = ce.function('Function', [
      ce.box(RANDOM_BODY),
      ce.symbol('x'),
    ]);
    expect(specifier(literal.type.toString())).toBe('random');
  });

  it('ce.function (structural)', () => {
    const ce = new ComputeEngine();
    const literal = ce.function(
      'Function',
      [ce.box(RANDOM_BODY), ce.symbol('x')],
      { structural: true }
    );
    expect(specifier(literal.type.toString())).toBe('random');
  });

  it('ce._fn (non-canonical)', () => {
    const ce = new ComputeEngine();
    const literal = ce._fn('Function', [ce.box(RANDOM_BODY), ce.symbol('x')], {
      canonical: false,
    });
    expect(specifier(literal.type.toString())).toBe('random');
  });

  it('an inline callback operand (library/collections.ts)', () => {
    const ce = new ComputeEngine();
    const e = ce.box([
      'Map',
      ['List', 1, 2, 3],
      ['Function', RANDOM_BODY, 'x'],
    ]);
    expect(specifier(e.op2.type.toString())).toBe('random');
  });

  it('a literal SYNTHESIZED by an operator canonicalization (library/calculus.ts)', () => {
    const ce = new ComputeEngine();
    // `Integrate` wraps a bare expression operand into a `Function` literal
    // (`ce.expr(['Function', f, variable])`) — an internal construction site
    // that never sees the box/parse routes.
    const e = ce.box(['Integrate', ['Random'], 'x']);
    const literal = e.ops.find((x) => x.operator === 'Function');
    expect(literal).toBeDefined();
    expect(specifier(literal!.type.toString())).toBe('random');
  });

  it('the definition route (engine-declarations.ts)', () => {
    const ce = new ComputeEngine();
    ce.assign('seam9x', ce.box(['Function', RANDOM_BODY, 'x']));
    const def = ce.lookupDefinition('seam9x')!['operator'];
    expect(specifier(def.signature.toString())).toBe('random');
  });

  it('the Assign-operator route (library/core.ts)', () => {
    const ce = new ComputeEngine();
    ce.box(['Assign', 'seam9y', ['Function', RANDOM_BODY, 'x']]).evaluate();
    const def = ce.lookupDefinition('seam9y')!['operator'];
    expect(specifier(def.signature.toString())).toBe('random');
  });
});
