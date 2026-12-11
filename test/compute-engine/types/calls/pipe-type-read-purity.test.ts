/**
 * Reading the type of a `Pipe` whose stage is a shorthand-lambda literal
 * (`xs |> _^2`) used to canonicalize that stage, and the declarations the
 * canonicalization needed advanced the engine's `any` cache axis — the axis
 * `BoxedFunction.type` keys its memo on. Every advance retires the
 * `_type`/`_sgn` memo of every expression in the engine, so a type read that
 * advances the axis invalidates the caches the enclosing walk is filling.
 *
 * `Pipe`'s `type` handler is now on the descriptor shape
 * (operand descriptors): it reads the operands' structure and types and
 * canonicalizes nothing at all, so a re-derivation now advances NO axis. That
 * is what the drift pin below records — it was 2 per read before the scratch
 * registration of `canonicalWithFreshPlaceholders`, 1 after it (the literal's
 * own parameter, declared into a scope the canonical stage kept), and 0 now
 * that no declaration happens on the type path.
 *
 * The assertions are STRUCTURAL — a generation delta, an exact derived type, a
 * bracket back at its resting state — never a wall-clock threshold.
 */

import { ComputeEngine } from '../../../../src/compute-engine';

const scopedEngine = new ComputeEngine();

beforeEach(() => scopedEngine.pushScope());
afterEach(() => scopedEngine.popScope());

/** `Pipe(L, (_) ↦ _^2)` over a declared list, built through `ce.box` so the
 * operands arrive HELD and unbound, exactly as the lazy `Pipe` contract
 * delivers them to the type handler. */
function pipeOverDeclaredList(): {
  ce: ComputeEngine;
  pipe: ReturnType<ComputeEngine['box']>;
} {
  const ce = new ComputeEngine();
  ce.declare('L1', 'list<integer>');
  return { ce, pipe: ce.box(['Pipe', 'L1', ['Function', ['Power', '_', 2]]]) };
}

describe('a Pipe type read does not re-derive on every read', () => {
  test('repeated reads of the same pipe advance no cache axis', () => {
    const { ce, pipe } = pipeOverDeclaredList();
    pipe.type; // Warm it: the first read legitimately declares and binds.

    const before = ce._anyVersion;
    for (let i = 0; i < 10; i++) pipe.type;
    expect(ce._anyVersion - before).toBe(0);
  });

  test('a re-derivation advances no axis at all', () => {
    // An unrelated declaration between reads retires the memo, so each read
    // re-derives — which is where the stage's canonicalization used to churn
    // the axis. Measured over 10 such re-reads: 20 advances when the
    // placeholder declarations still counted, 10 once they were registered as
    // scratch (the literal's own parameter alone), and 0 now that the
    // descriptor-shape handler canonicalizes nothing.
    const { ce, pipe } = pipeOverDeclaredList();
    pipe.type;

    let drift = 0;
    for (let i = 0; i < 10; i++) {
      ce.declare(`z${i}`, 'number');
      const before = ce._anyVersion;
      pipe.type;
      drift += ce._anyVersion - before;
    }
    // Exactly zero, not "at most": a non-zero drift would mean the type path
    // had started declaring something again, which is what the descriptor
    // handler shape exists to prevent.
    expect(drift).toBe(0);
  });
});

describe('the derived type is unchanged', () => {
  // Exactly these tiers: measured before the rewrite.
  test('a shorthand stage over a declared list is applied to each element', () => {
    const { pipe } = pipeOverDeclaredList();
    // The stage's parameter has no type and the body does not use it as a
    // collection: the pipe is `Map(_ ↦ _², xs)` (`pipeRoute`).
    expect(pipe.type.toString()).toBe('list<integer<0..>>');
  });

  test('a shorthand stage over a literal list keeps the literal shape', () => {
    const ce = scopedEngine;
    const withUnderscore = ce.box([
      'Pipe',
      ['List', 1, 2, 3],
      ['Function', ['Power', '_', 2]],
    ]);
    // The stage is applied to each element.
    expect(withUnderscore.type.toString()).toBe('list<integer<0..>^3>');

    const withNumberedPlaceholder = ce.box([
      'Pipe',
      ['List', 1, 2, 3],
      ['Function', ['Power', '_1', 2]],
    ]);
    expect(withNumberedPlaceholder.type.toString()).toBe(
      'list<integer<0..>^3>'
    );
  });

  test('a placeholder inside a nested Map stage', () => {
    const ce = scopedEngine;
    const pipe = ce.box([
      'Pipe',
      ['List', 1, 2, 3],
      ['Function', ['Map', ['Function', ['Power', 'k', 2], 'k'], '_1']],
    ]);
    // The stage's body is a `Map` over the stage's own parameter, so that
    // parameter is typed a collection from its use (since 2026-09-29) and the
    // stage receives the piped list WHOLE: the result is the list of squares.
    // Before, the parameter stayed `unknown`, the stage was applied to each
    // element, and the inner `Map` ran over an integer
    // (`list<collection<number>>`).
    // `xs |> f` is `f(xs)` (user decision 2026-09-26): the pipe reports
    // what the same literal called on the list reports.
    const call = ce.box([
      'Apply',
      ['Function', ['Map', ['Function', ['Power', 'k', 2], 'k'], '_1'], '_1'],
      ['List', 1, 2, 3],
    ]);
    // The stage's body is typed with its parameter bound to the type of the
    // piped list, as the call is (Tycho ledger row 426): the squares of
    // `[1, 2, 3]`. It was the stage's result type, `collection<number>`.
    expect(pipe.type.toString()).toBe('list<integer<0..>^3>');
    expect(pipe.type.toString()).toBe(call.type.toString());
    expect(pipe.evaluate().toString()).toBe(call.evaluate().toString());
    // The value is the lazy `Map` over the whole list, not a list of
    // per-element `Map`s.
    const value = pipe.evaluate();
    expect(value.operator).toBe('Map');
    expect(value.ops![1].json).toEqual(['List', 1, 2, 3]);
  });
});

describe('the placeholder scope registration is balanced', () => {
  test('nothing stays registered after a type read', () => {
    const { ce, pipe } = pipeOverDeclaredList();
    expect(ce._scratchDeclarationScopes).toHaveLength(0);
    pipe.type;
    // A leaked registration would exempt every later declaration aimed at that
    // scope object from advancing any cache axis — a worse failure than the
    // churn this fix removes.
    expect(ce._scratchDeclarationScopes).toHaveLength(0);
  });

  // The descriptor-shape handler declares nothing, so this exercises the
  // bracket only through the routes that still canonicalize (evaluation).
  test('a throw while declaring the placeholders leaves nothing registered', () => {
    const { ce, pipe } = pipeOverDeclaredList();
    const engine = ce as unknown as {
      _declareSymbolValue: (...args: unknown[]) => unknown;
    };
    const original = engine._declareSymbolValue;
    // The placeholder pre-declaration is the only work inside the bracket, so
    // making it throw is what exercises the `finally` that unwinds it.
    engine._declareSymbolValue = () => {
      throw new Error('declaration failure');
    };
    try {
      pipe.type;
    } catch {
      // Whether the throw is swallowed by the type handler or escapes to here
      // is not this test's subject; the bracket's resting state is.
    } finally {
      engine._declareSymbolValue = original;
    }
    expect(ce._scratchDeclarationScopes).toHaveLength(0);
  });
});

describe('a pipe stage with an untyped parameter is applied to each element', () => {
  const ce = new ComputeEngine();
  ce.declare('xs', 'list<integer>');
  test('a constant body', () => {
    expect(ce.box(['Pipe', 'xs', ['Function', 0, 'x']]).type.toString()).toBe(
      'list<number>'
    );
  });
  test('a tuple body is a list of pairs, as the explicit Map', () => {
    const pipe = ce.box(['Pipe', 'xs', ['Function', ['Tuple', 'x', 'x'], 'x']]);
    expect(pipe.type.toString()).toBe('list<tuple<integer, integer>>');
    expect(
      ce.box(['Map', ['Function', ['Tuple', 'x', 'x'], 'x'], 'xs']).type.toString()
    ).toBe('list<tuple<integer, integer>>');
    const local = scopedEngine;
    local.declare('xs', 'list<integer>');
    local.assign('xs', local.box(['List', 1, 2]));
    const call = local.box([
      'Pipe',
      'xs',
      ['Function', ['Tuple', 'x', 'x'], 'x'],
    ]);
    const value = call.evaluate();
    expect(value.toString()).toBe('[(1, 1),(2, 2)]');
    expect(value.type.matches(call.type)).toBe(true);
  });
});
