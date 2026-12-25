import type { Type } from '../../common/type/types.js';
import type {
  Expression,
  EvaluateOptions,
  IComputeEngine as ComputeEngine,
  Scope,
} from '../global-types.js';

import {
  apply,
  canonicalFunctionLiteralArguments,
  markCaseClosure,
} from '../function-utils.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isObjectOrArray,
  isString,
  isCharacter,
  isSymbol,
  sym,
} from './type-guards.js';
import {
  type Capture,
  collectCaptures,
  isWildcard,
  NUMBER_LITERAL_SYMBOLS,
  numberPatternMatches,
  sameNameKeys,
  wildcardName,
  wildcardType,
} from './pattern-utils.js';
import {
  addCapture,
  firstAccepted,
  hasOneMatch,
  hasWildcards,
  type InternalMatchOptions,
  matchesValue,
  patternOperatorDefinition,
} from './match.js';
import { scopeChainDeclarationCount } from '../scope-declaration-count.js';
import { staticScopeOf } from './ambient-chain.js';
import {
  isInertTagConstructor,
  isTagConstructor,
} from './definition-guards.js';
import { errorOpsWithoutTrace, withErrorFrames } from './error-value.js';
import { recordPendingValues } from './pending-values.js';
import { matchCaseNarrowing, withNarrowing } from './type-test-narrowing.js';
import {
  isFiniteIndexedCollection,
  isTextAtom,
  isTuple,
} from '../collection-utils.js';

/**
 * `Match` dispatch — Epsil structural pattern matching
 * (see `docs/LANGUAGE-MODEL.md`).
 *
 * `["Match", subject, case₁, …, caseₙ]` where each `caseᵢ` is
 * `["MatchCase", pattern, body]` or `["MatchCase", pattern, guard, body]`.
 *
 * Semantics:
 * - The subject is evaluated **once** (always exactly, even under
 *   `numericApproximation` — matching is structural), then matched against each
 *   case pattern in order (first-match-wins).
 * - Patterns hold engine wildcards (`_x`, `__x`, `___x`, anonymous `_`), matched
 *   with the generic matcher (`expr.match`).
 * - `["Pin", expr]` nodes inside a pattern are resolved once per match
 *   evaluation: `expr` is evaluated in the current lexical scope and its value
 *   is compared verbatim to the subject.
 * - `["Range", lo, hi]` (exactly two operands, both real non-NaN number
 *   literals) in **pattern position** is an inclusive numeric **membership
 *   test**, not a structural match: the case is selected iff the subject is a
 *   real number literal with `lo ≤ subject ≤ hi` (endpoints compared with the
 *   matcher's tolerant number semantics — see `leafEquals`). Consequence
 *   (a deliberate carve-out, the same kind the dedicated dictionary matcher
 *   has): a literal `Range` **value** can no longer be matched structurally in
 *   pattern position. Any other `Range` — a different arity, or a bound that is
 *   not a numeric literal — keeps its structural meaning.
 * - `["Alternatives", p₁, …, pₙ]` at the top level of a case pattern behaves
 *   like `n` consecutive virtual cases sharing the case's guard and body.
 *   Alternatives are binding-free by contract; a named wildcard inside an
 *   alternative makes the whole `Match` an error value.
 * - Each case body (and guard) is canonicalized as a `Function` closure over
 *   the pattern's capture names and applied to the captured values on
 *   selection — giving correct lexical shadowing (`e`/`i` bindings) and
 *   hold-until-selected.
 * - Guards must evaluate to `True` to select; `False` or undecidable falls
 *   through to the next case (preserving totality).
 * - The search for a match that the guard accepts stops at a limit, with no
 *   other alternative of the case that matches →
 *   `["Error", "'match-search-limit'", subject]`.
 * - No case matches → `["Error", "'match-no-case'", subject]`.
 *
 * ## The classification ladder (§4)
 *
 * A `match` whose cases are trivial must never pay for the generic matcher.
 * Each case is classified **once**, at first evaluation of a canonical `Match`,
 * into a tier, and the resulting dispatch plan is cached (see `getMatchPlan`):
 *
 * - **Tier 0 — constant dispatch.** Integer / string / boolean-or-constant
 *   symbol literals (and pins of those), no guard, no bindings. A run of
 *   consecutive tier-0 cases becomes one `Map<string, caseIndex>` probed in
 *   O(1) on the evaluated subject.
 * - **Tier 1 — literal chain.** Any literal (incl. floats/rationals), a pin of
 *   any expression, optionally with a guard. Compared with the matcher's leaf
 *   equality (`isEqual` for numbers) — see `leafEquals`.
 * - **Tier 2 — fixed-shape destructuring.** `List`/`Tuple` patterns whose
 *   elements are bindings, `_`, literals, pins, or nested fixed shapes, with at
 *   most one `___rest`. Compiled into a flat positional extraction plan. A
 *   constructor pattern (`node(k, _, _)`, `leaf()`: an application of a name
 *   that the standard library does not define, with no rest) is a fixed shape
 *   too. It is read in place when the subject is a tagged value of a nominal
 *   type (`isInertTagConstructor()`), whose operands are positional; when the
 *   subject is another application of the same name, the generic matcher
 *   decides the case. The generic matcher reads the structural form of the
 *   subject, which is a copy of the whole tree of a tagged value that was
 *   just built (CE-3134).
 * - **Tier 3 — general.** Everything else falls back to the generic matcher —
 *   the semantic reference implementation. Tiers 0–2 are observationally
 *   identical to it (property-tested).
 *
 * Cases classify individually; consecutive same-tier cases group into segments
 * executed in order, so first-match-wins holds across mixed tiers and a single
 * tier-3 case in the middle never degrades the fast cases before it.
 */

type HandlerOptions = Partial<EvaluateOptions> & { engine: ComputeEngine };

type Substitution = Record<string, Expression>;

/** What the matcher needs to search for a match that the guard of a case
 * accepts. */
type GuardSearch = Pick<
  InternalMatchOptions,
  'accept' | 'onSearchLimit' | 'captureTest'
>;

//
// ─── Compiled plan types ──────────────────────────────────────────────────
//

export type Tier = 0 | 1 | 2 | 3;

/** A tier-0/1 leaf comparison target. */
export type LeafTest =
  | { kind: 'literal'; value: Expression } // compare with `leafEquals`
  | { kind: 'pin'; expr: Expression } // resolve in scope, then compare
  | { kind: 'range'; lo: Expression; hi: Expression }; // inclusive membership

/** One positional element of a tier-2 `List`/`Tuple` shape (also the value slot
 * of a tier-2 `Dictionary` shape). */
export type ElementPlan =
  | { kind: 'bind'; key: string } // `_name` → capture at this position
  | { kind: 'ignore' } // `_` → consume one operand, capture nothing
  | { kind: 'literal'; value: Expression } // literal/constant → `leafEquals`
  | { kind: 'pin'; expr: Expression } // `Pin(e)` → resolve, then `leafEquals`
  | { kind: 'shape'; node: ShapeNode }; // nested fixed shape

/** A tier-2 sequence shape (`List`/`Tuple`): fixed prefix, optional single rest,
 * fixed suffix. A constructor pattern has another operator, no rest and no
 * suffix. */
export interface SeqShapeNode {
  kind: 'seq';
  operator: string; // 'List' | 'Tuple' | the name of a constructor
  prefix: ElementPlan[];
  rest: { key: string | null } | undefined; // `___name` (key) / `___` (null)
  suffix: ElementPlan[];
}

/** A tier-2 dictionary shape: an **open** match on a set of named keys, each
 * with an element-plan value. The subject must have (at least) every listed
 * key, with each value matching the corresponding value plan; extra subject
 * keys are ignored (open by default, per §2 pattern rule 7). */
export interface DictShapeNode {
  kind: 'dict';
  entries: { key: string; value: ElementPlan }[];
}

/** A tier-2 fixed shape: a sequence (`List`/`Tuple`) or a dictionary. */
export type ShapeNode = SeqShapeNode | DictShapeNode;

export interface CompiledCase {
  tier: Tier;
  captureKeys: string[]; // wildcard keys, in capture order
  captureNames: string[]; // bare parameter names, parallel to `captureKeys`
  sameNameKeys: [string, string][]; // the pairs of `sameNameKeys()`
  hasGuard: boolean;
  // Raw (held) case operands. Both the interpreter (`caseClosure()`) and the
  // compiler (`buildCaseClosure()`) build their guard/body closures from
  // these. The plan holds no closure: the boxing of one depends on the scope
  // and on the definitions that it reads, which can change while the plan
  // does not.
  guard: Expression | undefined; // raw guard operand (undefined if no guard)
  body: Expression; // raw body operand
  // The position of the `MatchCase` among the operands of `Match` (the
  // subject is operand 0). An error frame names the selected case by it.
  operandIndex: number;
  // Tier 0: dispatch keys (also used to seed the segment table/fallback scan).
  dispatchKeys?: { key: string; value: Expression }[];
  // Tier 1: any-of leaf tests.
  tests?: LeafTest[];
  // Tier 2: extraction shape.
  shape?: ShapeNode;
  // Tier 3: raw pattern(s), pins resolved per evaluation. Tier 2: the raw
  // pattern, for a subject that a constructor shape cannot decide.
  rawPatterns?: Expression[];
}

export type Segment =
  | {
      kind: 'dispatch';
      table: Map<string, number>; // key → index into `cases`
      constants: { value: Expression; index: number }[]; // fallback scan order
      cases: CompiledCase[];
    }
  | { kind: 'chain'; cases: CompiledCase[] };

export interface MatchPlan {
  /** Offending alternative if a binding appears inside an `Alternatives`; the
   * whole `Match` is then an error value regardless of the subject. */
  errorAlt: Expression | undefined;
  segments: Segment[];
}

/**
 * Classification is cached per canonical `Match` on a module-level `WeakMap`.
 *
 * **Key choice.** The evaluate handler receives the `Match`'s operand array
 * (`ops`). `Match` is a `holdAll`/lazy operator, so `holdMap` returns the
 * boxed function's own `.ops` array unchanged — the *same* array object on
 * every evaluation of a given canonical `Match`, and unique per `Match` (each
 * `BoxedFunction` owns its `ops`). Boxed expressions are immutable, so no
 * invalidation is needed. (Empirically verified: `canonical.ops === canonical.ops`
 * is stable across reads and across `.evaluate()` calls, and differs between two
 * independently-boxed but structurally-identical `Match`es.)
 *
 * **Mutable-object disposition** (ruling B3's cache inventory). Nothing here
 * needs object-version dependencies. The payload is a classification PLAN —
 * per-arm shape and literal-kind tags, deliberately holding no closures (see
 * `caseClosure()`) and no evaluated values — so it can neither retain an
 * object nor go stale when one's fields change; the plan describes the
 * pattern's syntax, which a store cannot touch. Matching itself still runs
 * per evaluation, and an object matches only itself by reference
 * (`BoxedObject.match`).
 */
const planCache = new WeakMap<ReadonlyArray<Expression>, MatchPlan>();

//
// ─── Entry point ──────────────────────────────────────────────────────────
//

/** Evaluate a `["Match", subject, …cases]` expression. */
/** Cap on the number of elements the matcher COPIES out of a lazy list
 * value (see `lazyListLength`): the elements a named `...rest` binds, or the
 * whole value when a tier-3 list pattern needs a `List` node. Reading
 * positions in place needs no cap. A copy beyond the cap is refused and the
 * case fails to match, so a pathological subject (`Range(1, 10^9)` bound to a
 * named rest) never forces an unbounded walk. */
const MAX_MATCH_LIST_MATERIALIZATION = 100_000;

/**
 * The length of `subject` when it is a lazy list value a list pattern may be
 * matched against, `undefined` otherwise.
 *
 * Matching is structural, and a list pattern (`[h, ...t]`) needs list
 * elements to descend into — but a list VALUE is often lazy: `Rest(xs)`,
 * `Drop(xs, 1)`, `Range(1, 3)` or a `Map` evaluate to a finite indexed
 * collection whose operator is not `List`, printing as `[2, 3]` and typing
 * `list<integer>` while structurally staying `Rest(…)`. Both the fixed-shape
 * tier (`matchShape` compared operators) and the generic matcher then
 * refused it, so `match Rest(xs) { [h, ...] => … }` silently took the
 * wildcard, and a `while let [h, ...] = xs { xs = Rest(xs) }` loop ended
 * after one turn.
 *
 * So a finite, indexed, non-`List` collection is read as a list — by the
 * case that holds a list pattern, and only by it: a fixed-shape case reads
 * the positions it names through `at()`, at any nesting, and copies only a
 * named rest (`matchShape`), while a tier-3 list pattern gets a `List` copy
 * at each position its pattern spells a list (`lazyListView`). An earlier
 * case sees the subject as it is, so a pin of `Range(1, 3)` still compares
 * verbatim, and nothing is enumerated when an earlier case wins. Tuples
 * stay atomic and a string is text, not a list, so neither qualifies; a
 * subject that is already a `List` needs nothing. Only a COPY is capped
 * (`MAX_MATCH_LIST_MATERIALIZATION`); reads in place are not.
 */
function lazyListLength(subject: Expression): number | undefined {
  if (!isFunction(subject) || subject.operator === 'List') return undefined;
  if (isTuple(subject) || isTextAtom(subject)) return undefined;
  if (!isFiniteIndexedCollection(subject)) return undefined;
  const count = subject.count;
  if (typeof count !== 'number' || !Number.isFinite(count)) return undefined;
  return count;
}

/** Whether the operands of `subject` line up by position with those of
 * `pattern`: two lists, two tuples, or a tagged value of a nominal type and a
 * pattern of its constructor. The constructor can be a user function: a value
 * that it built has the parts of the payload as operands, and a call that did
 * not run (`point(u)`, where `u` has no value) has its arguments. */
function linesUpByPosition(subject: Expression, pattern: Expression): boolean {
  if (!isFunction(subject) || subject.operator !== pattern.operator)
    return false;
  return (
    pattern.operator === 'List' ||
    pattern.operator === 'Tuple' ||
    isTagConstructor(subject.operatorDefinition)
  );
}

/** Whether `subject` holds a lazy list value (`lazyListLength`) at a
 * position where `raw` spells a list pattern — the top level, or an operand
 * a nested list pattern lines up with (aligned as `lazyListView` aligns
 * them). */
function hasLazyListAt(subject: Expression, raw: Expression): boolean {
  if (!isFunction(raw)) return false;
  if (raw.operator === 'List' && lazyListLength(subject) !== undefined)
    return true;
  if (!isFunction(subject) || !linesUpByPosition(subject, raw)) return false;
  const elements = subject.ops;
  const pops = raw.ops;
  const restIndex = pops.findIndex(isRestWildcard);
  const prefix = restIndex < 0 ? pops : pops.slice(0, restIndex);
  const suffix = restIndex < 0 ? [] : pops.slice(restIndex + 1);
  for (let i = 0; i < prefix.length && i < elements.length; i++)
    if (hasLazyListAt(elements[i], prefix[i])) return true;
  for (let j = 0; j < suffix.length; j++) {
    const i = elements.length - suffix.length + j;
    if (i >= 0 && i < elements.length && hasLazyListAt(elements[i], suffix[j]))
      return true;
  }
  return false;
}

/** Whether a raw pattern element is a rest wildcard (`__x`, `___x`, `___`),
 * the one element of a list pattern that stands for any number of
 * subject elements. */
function isRestWildcard(p: Expression): boolean {
  const s = sym(p);
  return typeof s === 'string' && s.startsWith('__');
}

/** Whether a raw pattern element stands for any number of elements, also when
 * it is a `WildcardSequence` or a `WildcardOptionalSequence` node. */
function isSequenceWildcard(p: Expression): boolean {
  const type = wildcardType(p);
  return type === 'Sequence' || type === 'OptionalSequence';
}

/**
 * The subject a tier-3 pattern is matched against: `subject` with a
 * `List` copy in place of every lazy list value at a position where `raw`
 * spells a list pattern — the top level, and the operands of a list, a tuple
 * or a tagged value that a nested list pattern lines up with (the prefix
 * before a rest wildcard from the front, the suffix after it from the back).
 * The generic matcher compares
 * operators, so it needs the copies; the fixed-shape tier reads in place
 * and needs none (`matchShape`). The elements that an anonymous `___` stands
 * for are left out of the copy. Returns `null` when a copy would exceed
 * `MAX_MATCH_LIST_MATERIALIZATION` — the case then fails to match — and the
 * subject itself when nothing had to be copied. The cap bounds each
 * position's copy on its own; the pattern bounds how many positions there
 * are, so the total is bounded too, by the cap times the pattern's list
 * positions.
 */
function lazyListView(
  ce: ComputeEngine,
  subject: Expression,
  raw: Expression
): Expression | null {
  if (!isFunction(raw)) return subject;
  const pops = raw.ops;
  const restIndex = pops.findIndex(isRestWildcard);
  const prefix = restIndex < 0 ? pops : pops.slice(0, restIndex);
  const suffix = restIndex < 0 ? [] : pops.slice(restIndex + 1);

  let elements: ReadonlyArray<Expression>;
  const lazyLength =
    raw.operator === 'List' ? lazyListLength(subject) : undefined;
  if (lazyLength !== undefined) {
    // The only rest is `___`, which captures nothing and can be empty: the
    // elements that it stands for are not read.
    const fixedPatterns = [...prefix, ...suffix];
    const fixed = fixedPatterns.length;
    if (
      restIndex >= 0 &&
      sym(pops[restIndex]) === '___' &&
      !fixedPatterns.some(isSequenceWildcard) &&
      lazyLength >= fixed
    )
      elements = Array.from(
        { length: fixed },
        (_, i) =>
          subject.at(i < prefix.length ? i + 1 : lazyLength - fixed + i + 1) ??
          ce.Nothing
      );
    else {
      if (lazyLength > MAX_MATCH_LIST_MATERIALIZATION) return null;
      elements = [...subject.each()];
    }
  } else if (isFunction(subject) && linesUpByPosition(subject, raw))
    elements = subject.ops;
  else return subject;

  const copied = [...elements];
  let changed = lazyLength !== undefined;
  const view = (i: number, p: Expression): boolean => {
    if (i < 0 || i >= elements.length || !isFunction(p)) return true;
    const v = lazyListView(ce, elements[i], p);
    if (v === null) return false;
    if (v !== elements[i]) {
      copied[i] = v;
      changed = true;
    }
    return true;
  };
  for (let i = 0; i < prefix.length; i++) if (!view(i, prefix[i])) return null;
  for (let j = 0; j < suffix.length; j++)
    if (!view(elements.length - suffix.length + j, suffix[j])) return null;
  if (!changed) return subject;
  // `_fn()` keeps the operands of a tagged value: they are a payload that its
  // constructor has checked.
  return raw.operator === 'List'
    ? ce.function('List', copied)
    : ce._fn(raw.operator, copied);
}

export function evaluateMatch(
  ops: ReadonlyArray<Expression>,
  options: HandlerOptions
): Expression {
  const ce = options.engine;

  const subjectRaw = ops[0];
  if (!subjectRaw) return noCaseError(ce, ce.Nothing);

  // The subject is evaluated exactly once — always exactly, even under
  // `numericApproximation`: matching is structural, and numericizing the
  // subject first would unmatch exact patterns (`Match(Pi, MatchCase(Pi, …))`
  // must select the same case under `.N()` as under `evaluate()`; only the
  // selected body is numericized, via `apply(…, options)`).
  const subject = subjectRaw.evaluate({
    ...options,
    numericApproximation: false,
  });

  const plan = getMatchPlan(ce, ops);

  // A binding inside an or-alternative is a hard error for the whole Match.
  if (plan.errorAlt !== undefined)
    return ce._fn('Error', [
      ce.string('match-alternative-binding'),
      plan.errorAlt,
    ]);

  // The guard of a case that is not selected can assign a variable that the
  // subject names, so each case reads the subject from the record.
  const held = [subject];
  const endRecord = recordPendingValues(ce, held);
  try {
    for (const seg of plan.segments) {
      if (seg.kind === 'dispatch') {
        const idx = dispatchIndex(ce, seg, held[0]);
        if (idx !== undefined) {
          const r = runCase(ce, seg.cases[idx], ops, held[0], options);
          if (r !== undefined) return r;
        }
      } else {
        for (const cc of seg.cases) {
          const r = runCase(ce, cc, ops, held[0], options);
          if (r !== undefined) return r;
        }
      }
    }
  } finally {
    endRecord?.();
  }

  return noCaseError(ce, held[0]);
}

/**
 * The pure tier-3 reference path: classify nothing, run every case through the
 * generic matcher (the semantic reference implementation). Exported for the
 * property test that asserts the laddered result equals the tier-3 result.
 */
export function evaluateMatchReference(
  ops: ReadonlyArray<Expression>,
  options: HandlerOptions
): Expression {
  const ce = options.engine;

  const subjectRaw = ops[0];
  if (!subjectRaw) return noCaseError(ce, ce.Nothing);

  const subject = subjectRaw.evaluate({
    ...options,
    numericApproximation: false,
  });

  // Flatten cases (resolving Pins and expanding Alternatives). A named wildcard
  // inside an alternative is a hard error for the whole Match.
  const cases: {
    pattern: Expression;
    guard?: Expression;
    body: Expression;
    operandIndex: number;
  }[] = [];
  for (const [operandIndex, caseExpr] of ops.entries()) {
    if (operandIndex === 0 || !isFunction(caseExpr, 'MatchCase')) continue;
    const cops = caseExpr.ops;
    if (cops.length < 2) continue;
    const patternRaw = cops[0];
    const guard = cops.length >= 3 ? cops[1] : undefined;
    const body = cops[cops.length - 1];

    // Patterns stay RAW here — `matchPattern` resolves pins itself, so a range
    // pattern is recognized before a pin can resolve to a `Range` value.
    if (isFunction(patternRaw, 'Alternatives')) {
      for (const alt of patternRaw.ops) {
        if (collectCaptures(alt).length > 0)
          return ce._fn('Error', [ce.string('match-alternative-binding'), alt]);
        cases.push({ pattern: alt, guard, body, operandIndex });
      }
    } else {
      cases.push({ pattern: patternRaw, guard, body, operandIndex });
    }
  }

  // The case whose search stopped at its limit. Its other alternatives are
  // still tried, but not the next cases.
  let stopped: number | undefined;
  // As in `evaluateMatch()`.
  const held = [subject];
  const endRecord = recordPendingValues(ce, held);
  try {
    for (const vc of cases) {
      if (stopped !== undefined && vc.operandIndex !== stopped) break;
      const captures = collectCaptures(vc.pattern);
      const names = captures.map((c) => c.name);
      const keys = captures.map((c) => c.key);
      const guard = vc.guard;
      const sameName = sameNameKeys(vc.pattern);
      const sub =
        guard === undefined && sameName.length === 0
          ? matchPattern(ce, held[0], vc.pattern)
          : firstAccepted(
              sameNameTest(
                sameName,
                guard &&
                  guardTest(ce, () => buildCaseClosure(ce, guard, names), keys)
              ),
              (accept) =>
                matchPattern(ce, held[0], vc.pattern, {
                  accept,
                  onSearchLimit: () => (stopped = vc.operandIndex),
                  captureTest: captureTest(ce, guard, captures),
                })
            );
      if (sub === null) continue;
      const args = keys.map((key) => sub[key] ?? ce.Nothing);

      const bodyClosure = withNarrowing(
        matchCaseNarrowing(ce, ops, vc.operandIndex),
        () =>
          markCaseClosure(
            canonicalFunctionLiteralArguments(ce, [
              vc.body,
              ...names.map((n) => ce.symbol(n, { canonical: false })),
            ])
          )
      );
      if (bodyClosure === undefined) return ce.Nothing;
      return apply(bodyClosure, args, options, 'bind');
    }
  } finally {
    endRecord?.();
  }

  return stopped === undefined
    ? noCaseError(ce, held[0])
    : searchLimitError(ce, held[0]);
}

//
// ─── Case execution ───────────────────────────────────────────────────────
//

/** Build the closure for a case's guard or body: a canonical function literal
 * over the case's capture names, canonicalized in the CURRENT scope.
 *
 * A closure built in a call frame keeps that frame, so it must not be used in
 * another call: a body that names an enclosing parameter would read the value
 * of the first call. `caseClosure()` says how the interpreter keeps a closure.
 * The compiler calls this function when it emits code, and reads only the
 * canonical body, `.op1`. */
export function buildCaseClosure(
  ce: ComputeEngine,
  operand: Expression,
  names: ReadonlyArray<string>,
  inferredParamTypes?: ReadonlyMap<string, Type>
): Expression | undefined {
  return markCaseClosure(
    canonicalFunctionLiteralArguments(
      ce,
      [operand, ...names.map((n) => ce.symbol(n, { canonical: false }))],
      { inferredParamTypes }
    )
  );
}

/** A closure that `caseClosure()` keeps, and what its boxing depended on. */
interface KeptClosure {
  closure: Expression | undefined;
  /** The static scope that it was boxed in. */
  scope: Scope;
  /** `boxingVersion()`, `ce._worldVersion` and the declarations made in the
   * scopes from `scope` up, after the boxing. */
  boxingVersion: number;
  worldVersion: number;
  declarations: number;
}

const KEPT_CLOSURES = {
  guard: new WeakMap<CompiledCase, KeptClosure>(),
  body: new WeakMap<CompiledCase, KeptClosure>(),
};

/** The advances of `ce._boxingVersion` that the boxings of case closures
 * made. */
const OWN_ADVANCES = new WeakMap<ComputeEngine, number>();

/** `ce._boxingVersion` without the advances that the boxings of case
 * closures made: they give a type to the locals of the case. If they counted,
 * two cases used in turn would each make the closure of the other outdated,
 * and every use would box again. */
function boxingVersion(ce: ComputeEngine): number {
  return ce._boxingVersion - (OWN_ADVANCES.get(ce) ?? 0);
}

/**
 * The closure of the guard or the body of the case `cc` of the `Match`
 * operands `ops`, boxed once and used again.
 *
 * The closure is boxed in the static scope of the current activation, not in
 * the activation: a closure boxed in a call frame reads the values of that
 * call at every later use. Boxed in the static scope, it reads the parameters
 * and the locals around the `Match` in the activation of the evaluation in
 * progress, as a function literal written there does
 * (`docs/SCOPING-MODEL.md`, "Activations").
 *
 * It is boxed again when a definition, a declaration or an assumption that
 * the boxing can read changed. Where the current scope has no static scope
 * that stands for it (`staticScopeOf()`), or a function literal is being
 * boxed, the closure is boxed in the current scope and not kept.
 */
function caseClosure(
  ce: ComputeEngine,
  cc: CompiledCase,
  ops: ReadonlyArray<Expression>,
  part: 'guard' | 'body'
): Expression | undefined {
  const operand = cc[part];
  if (operand === undefined) return undefined;
  const build = () =>
    withNarrowing(
      part === 'body'
        ? matchCaseNarrowing(ce, ops, cc.operandIndex)
        : undefined,
      () => buildCaseClosure(ce, operand, cc.captureNames)
    );

  const scope =
    ce._hasShadowedParameterFrame() || ce._factSuppressionDepth > 0
      ? undefined
      : staticScopeOf(ce.context.lexicalScope);
  if (scope === undefined) return build();

  const kept = KEPT_CLOSURES[part].get(cc);
  if (
    kept !== undefined &&
    kept.scope === scope &&
    kept.boxingVersion === boxingVersion(ce) &&
    kept.worldVersion === ce._worldVersion &&
    kept.declarations === scopeChainDeclarationCount(scope)
  )
    return kept.closure;

  const versionBefore = boxingVersion(ce);
  const closure = ce._inScope(scope, build);
  OWN_ADVANCES.set(ce, ce._boxingVersion - versionBefore);
  KEPT_CLOSURES[part].set(cc, {
    closure,
    scope,
    boxingVersion: versionBefore,
    worldVersion: ce._worldVersion,
    declarations: scopeChainDeclarationCount(scope),
  });
  return closure;
}

/** The test of a match by the guard of its case: `true` when the guard gives
 * `True` for the captures. The closure is built by `build` at the first match,
 * so a case whose pattern does not match pays nothing. */
function guardTest(
  ce: ComputeEngine,
  build: () => Expression | undefined,
  keys: ReadonlyArray<string>
): (sub: Substitution) => boolean {
  let closure: Expression | undefined;
  return (sub) => {
    closure ??= build();
    if (closure === undefined) return false;
    const args = keys.map((k) => sub[k] ?? ce.Nothing);
    // The body of the case reads the captures after the guard, which can
    // assign a variable that one of them names.
    const captures = [...args];
    const endRecord = recordPendingValues(ce, captures);
    try {
      return sym(apply(closure, args, undefined, 'bind')) === 'True';
    } finally {
      endRecord?.();
      if (endRecord !== undefined)
        for (const [i, k] of keys.entries())
          if (sub[k] !== undefined) sub[k] = captures[i];
    }
  };
}

/** The test of a match of a pattern that uses one name for several keys
 * (`sameNameKeys()`): the captures of each pair of keys must be the same, by the
 * comparison that the matcher makes for a repeated key. `guard`, the test of the
 * guard, is asked only when they are. */
function sameNameTest(
  pairs: ReadonlyArray<[string, string]>,
  guard: ((sub: Substitution) => boolean) | undefined
): (sub: Substitution) => boolean {
  return (sub) =>
    pairs.every(([first, key]) => {
      const a = sub[first];
      const b = sub[key];
      if (a === undefined || b === undefined) return false;
      return addCapture({ [first]: a }, first, b);
    }) &&
    (guard === undefined || guard(sub));
}

/**
 * The test of one capture by the type (`n: integer`) or the membership
 * (`n in xs`) that the pattern gives to its name. The parser writes these as
 * conjuncts of the guard, so the guard is not `True` when one of them is not.
 * The closures are built at the first use: the matcher calls the test only for
 * a search that stopped at its limit.
 *
 * A guard that has an effect gives no test: a conjunct can depend on the effect
 * of a previous one, and is not evaluated when a previous one is not `True`.
 */
function captureTest(
  ce: ComputeEngine,
  guard: Expression | undefined,
  captures: ReadonlyArray<Capture>
): (key: string, value: Expression) => boolean {
  type Test = { accept: (sub: Substitution) => boolean };
  let tests: Map<string, Test[]> | undefined;
  const names = new Set(captures.map((c) => c.name));
  const readsCapture = (e: Expression): boolean =>
    (isSymbol(e) && names.has(e.symbol)) ||
    (isFunction(e) && (names.has(e.operator) || e.ops.some(readsCapture)));
  const collect = (e: Expression | undefined): void => {
    if (!isFunction(e)) return;
    if (e.operator === 'And') {
      e.ops.forEach(collect);
      return;
    }
    if (e.operator !== 'MatchesType' && e.operator !== 'Element') return;
    const [subject, ...rest] = e.ops;
    const c = captures.find((c) => isSymbol(subject, c.name));
    if (c === undefined || rest.some(readsCapture)) return;
    const accept = guardTest(ce, () => buildCaseClosure(ce, e, [c.name]), [
      c.key,
    ]);
    tests!.set(c.key, [...(tests!.get(c.key) ?? []), { accept }]);
  };
  const results = new Map<string, Map<Expression, boolean>>();
  return (key, value) => {
    if (tests === undefined) {
      tests = new Map();
      const whole =
        guard &&
        buildCaseClosure(
          ce,
          guard,
          captures.map((c) => c.name)
        );
      if (isFunction(whole) && whole.op1.isPure) collect(guard);
    }
    const own = tests.get(key);
    if (own === undefined) return true;
    let known = results.get(key);
    if (known === undefined) results.set(key, (known = new Map()));
    let result = known.get(value);
    if (result === undefined) {
      result = own.every((t) => t.accept({ [key]: value }));
      known.set(value, result);
    }
    return result;
  };
}

/** Run a compiled case of the `Match` operands `ops` against `subject`. The
 * result is the value of the body when the case is selected, the
 * `match-search-limit` error when the search for a match that the guard and
 * `sameNameTest()` accept stops at its limit, or `undefined` to fall through to
 * the next case. The body is built with the narrowing that the type tests of the
 * cases prove there (`matchCaseNarrowing()`). */
function runCase(
  ce: ComputeEngine,
  cc: CompiledCase,
  ops: ReadonlyArray<Expression>,
  subject: Expression,
  options: HandlerOptions
): Expression | undefined {
  let stopped = false;
  const sub =
    cc.hasGuard || cc.sameNameKeys.length > 0
      ? firstAccepted(
          sameNameTest(
            cc.sameNameKeys,
            cc.hasGuard
              ? guardTest(
                  ce,
                  () => caseClosure(ce, cc, ops, 'guard'),
                  cc.captureKeys
                )
              : undefined
          ),
          (accept) =>
            matchCompiled(ce, cc, subject, options, {
              accept,
              onSearchLimit: () => (stopped = true),
              captureTest: captureTest(
                ce,
                cc.guard,
                cc.captureKeys.map((key, i) => ({
                  key,
                  name: cc.captureNames[i],
                }))
              ),
            })
        )
      : matchCompiled(ce, cc, subject, options);
  if (sub === null) return stopped ? searchLimitError(ce, subject) : undefined;

  const args = cc.captureKeys.map((k) => sub[k] ?? ce.Nothing);

  const bodyClosure = caseClosure(ce, cc, ops, 'body');
  if (bodyClosure === undefined) return ce.Nothing;
  const result = apply(bodyClosure, args, options, 'bind');
  if (!isFunction(result, 'Error')) return result;
  // `Match` reads its operands itself, so no framework step records which
  // operand an error came from. Name the selected case in the breadcrumb, so
  // a diagnostic can point at that case and not at the whole statement. The
  // frame index counts the operands of `Match` from 1, the subject being the
  // first, so it is one more than `operandIndex`.
  return withErrorFrames(result, [
    { operator: 'Match', index: cc.operandIndex + 1 },
  ]);
}

/** Attempt to match a compiled case; return the capture substitution (possibly
 * empty) on success, or `null` on failure. Tier-0 cases are only reached via a
 * confirmed dispatch hit, so they always succeed with no captures. `guard` is
 * the test of the guard (`matchPattern()`). */
function matchCompiled(
  ce: ComputeEngine,
  cc: CompiledCase,
  subject: Expression,
  _options: HandlerOptions,
  guard?: GuardSearch
): Substitution | null {
  // Rung 1 (error-propagation design §2): an error subject may only match a
  // wildcard or an explicitly `Error`-headed pattern (see
  // `errorSubjectMayMatch`). Both classify as tier 3, so tiers 0–2 — literal,
  // pin, range and fixed-shape tests — reject it outright; the tier-3 gate is
  // in `matchPattern`, shared with the reference path.
  if (cc.tier !== 3 && isErrorSubject(subject)) return null;

  switch (cc.tier) {
    case 0:
      return {};
    case 1: {
      for (const t of cc.tests!) {
        if (t.kind === 'literal') {
          if (leafEquals(subject, t.value)) return {};
        } else if (t.kind === 'range') {
          if (rangeContains(subject, t.lo, t.hi)) return {};
        } else if (matchesPin(subject, t.expr)) return {};
      }
      return null;
    }
    case 2: {
      const sub: Substitution = {};
      const state: ShapeState = { undecided: false };
      if (matchShape(ce, cc.shape!, subject, sub, state)) return sub;
      // A constructor shape met an application of its name that is not a
      // tagged value: the generic matcher decides.
      return state.undecided
        ? matchPattern(ce, subject, cc.rawPatterns![0], guard)
        : null;
    }
    default: {
      // Tier 3: the range-aware, dict-aware matcher (which resolves pins per
      // evaluation and delegates plain patterns to the generic matcher).
      for (const raw of cc.rawPatterns!) {
        const s = matchPattern(ce, subject, raw, guard);
        if (s !== null) return s;
      }
      return null;
    }
  }
}

/** Tier-0 dispatch: hash the subject for an O(1) probe; if the subject is not a
 * hashable-exact value, fall back to a faithful linear `leafEquals` scan (this
 * covers e.g. an inexact float subject that `isEqual`-matches an integer
 * constant within tolerance — the matcher's own semantics). */
function dispatchIndex(
  ce: ComputeEngine,
  seg: Extract<Segment, { kind: 'dispatch' }>,
  subject: Expression
): number | undefined {
  const key = hashableSubjectKey(subject);
  if (key !== undefined) return seg.table.get(key);
  for (const c of seg.constants)
    if (leafEquals(subject, c.value)) return c.index;
  return undefined;
}

/** The state of one `matchShape()` call. `undecided` is set when a
 * constructor shape meets an application of its name that is not a tagged
 * value of a nominal type: the shape then answers no match, and the caller
 * gives the case to the generic matcher, which reads such an application by
 * the flags of its operator (an operator that commutes matches its operands
 * in any order). */
type ShapeState = { undecided: boolean };

/** Match a fixed shape — a `List`/`Tuple` sequence or a constructor pattern
 * positionally, or a `Dictionary` by key (open match). */
function matchShape(
  ce: ComputeEngine,
  node: ShapeNode,
  subject: Expression,
  sub: Substitution,
  state: ShapeState
): boolean {
  if (node.kind === 'dict')
    return matchDictShape(ce, node, subject, sub, state);
  if (!isFunction(subject)) return false;

  // A constructor shape: the generic matcher matches no other operator
  // (`classifyShape()` leaves out the names whose patterns it reads in
  // another form).
  if (node.operator !== 'List' && node.operator !== 'Tuple') {
    if (subject.operator !== node.operator) return false;
    if (!isInertTagConstructor(subject.operatorDefinition)) {
      state.undecided = true;
      return false;
    }
  }

  // The elements a `List` shape is matched against: the operands of a
  // `List`, or — for a lazy list value (`lazyListLength`) — the collection
  // read in place through its 1-based `at()`, so a `[h, ...]` case touches
  // one element and a `[h, ...t]` case copies only the tail it binds.
  let length: number;
  let at: (i: number) => Expression | undefined;
  if (subject.operator === node.operator) {
    const ops = subject.ops;
    length = ops.length;
    at = (i) => ops[i];
  } else if (node.operator === 'List') {
    const lazyLength = lazyListLength(subject);
    if (lazyLength === undefined) return false;
    length = lazyLength;
    at = (i) => subject.at(i + 1);
  } else return false;

  const fixed = node.prefix.length + node.suffix.length;
  if (node.rest === undefined) {
    if (length !== fixed) return false;
  } else if (length < fixed) return false;

  const element = (i: number): Expression => at(i) ?? ce.Nothing;
  for (let i = 0; i < node.prefix.length; i++)
    if (!matchElement(ce, node.prefix[i], element(i), sub, state)) return false;

  const sLen = node.suffix.length;
  for (let j = 0; j < sLen; j++)
    if (
      !matchElement(ce, node.suffix[j], element(length - sLen + j), sub, state)
    )
      return false;

  if (node.rest !== undefined && node.rest.key !== null) {
    // A named rest is the one COPY a fixed-shape case makes; out of a lazy
    // value it is capped (`MAX_MATCH_LIST_MATERIALIZATION`).
    const restLength = length - sLen - node.prefix.length;
    if (
      subject.operator !== node.operator &&
      restLength > MAX_MATCH_LIST_MATERIALIZATION
    )
      return false;
    const middle: Expression[] = [];
    for (let i = node.prefix.length; i < length - sLen; i++)
      middle.push(element(i));
    sub[node.rest.key] = wrapRest(ce, middle);
  }

  return true;
}

/** Match a tier-2 `Dictionary` shape: **open** — every listed key must be
 * present in the subject with a matching value; extra subject keys are ignored.
 * Reads the subject via the `DictionaryInterface` (`isDictionary` guard: the
 * evaluated subject is the engine's native compact dictionary, not a
 * function-form `Dictionary`). */
function matchDictShape(
  ce: ComputeEngine,
  node: DictShapeNode,
  subject: Expression,
  sub: Substitution,
  state: ShapeState
): boolean {
  if (!isDictionary(subject)) return false;
  for (const { key, value } of node.entries) {
    const v = subject.get(key);
    if (v === undefined) return false; // missing key → fall through
    if (!matchElement(ce, value, v, sub, state)) return false;
  }
  return true;
}

function matchElement(
  ce: ComputeEngine,
  el: ElementPlan,
  op: Expression,
  sub: Substitution,
  state: ShapeState
): boolean {
  switch (el.kind) {
    case 'ignore':
      return true;
    case 'bind':
      sub[el.key] = op;
      return true;
    case 'literal':
      return leafEquals(op, el.value);
    case 'pin':
      return matchesPin(op, el.expr);
    case 'shape':
      return matchShape(ce, el.node, op, sub, state);
  }
}

/** Wrap a captured `___rest` sequence the way the generic matcher does for a
 * non-associative operand (`List`/`Tuple`): empty → the empty `Sequence`,
 * which a list that holds the capture splices out (`Nothing` would be kept
 * as an element), one → the element itself, many → `Sequence(…)`. */
function wrapRest(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): Expression {
  if (ops.length === 0) return ce._fn('Sequence', []);
  if (ops.length === 1) return ops[0];
  return ce.function('Sequence', ops, { form: 'raw' });
}

/**
 * Leaf equality reproducing the generic matcher's `matchOnce` leaf branches:
 * numbers by `isEqual` (mathematical equality, with tolerance — *not* `isSame`,
 * because the matcher itself uses `isEqual` and `isSame` would diverge for
 * float-vs-exact), strings by content, symbols by name. Non-leaf values (e.g. a
 * pin resolving to a list) defer to the matcher for safety.
 */
function leafEquals(subject: Expression, value: Expression): boolean {
  // An OBJECT on either side compares by reference identity — the same answer
  // every equality tier gives, and the reason a pinned object value selects
  // its case only for the very object it pins. Decided before the leaf
  // branches so neither side can be read as content.
  if (isObjectOrArray(value) || isObjectOrArray(subject))
    return subject === value;
  // The matcher treats an undecidable `isEqual` (undefined) as no-match.
  if (isNumber(value))
    return isNumber(subject) && numberPatternMatches(value, subject);
  // Text compares by CONTENT across the string/character kind boundary, the
  // same bridge `isSame` implements: a one-cluster string literal in pattern
  // position must select a character subject (`match c { "[" => … }` over a
  // character from `Characters(s)`), and vice versa.
  if (isString(value) || isCharacter(value))
    return (
      (isString(subject) || isCharacter(subject)) &&
      subject.string === value.string
    );
  if (isSymbol(value)) {
    if (isSymbol(subject)) return subject.symbol === value.symbol;
    // A raw pattern keeps `NaN` or `PositiveInfinity` as a symbol, but the
    // subject is the number literal the symbol boxes to.
    return (
      isNumber(subject) &&
      NUMBER_LITERAL_SYMBOLS.has(value.symbol) &&
      numberPatternMatches(subject.engine.box(value.symbol), subject)
    );
  }
  return subject.match(value) !== null;
}

/**
 * The bounds of a **range pattern** — a `["Range", lo, hi]` node whose two
 * operands are both real, non-`NaN` number literals — or `undefined` when the
 * node is not one (a different arity, or a bound that is not a numeric literal:
 * such a `Range` keeps its ordinary structural meaning in a pattern).
 *
 * Note this is deliberately checked on the **raw held pattern**, before any
 * `Pin` resolution: `== Range(1, 10)` pins the range *value* and must keep
 * comparing values, not become a membership test.
 */
export function rangePatternBounds(
  p: Expression
): { lo: Expression; hi: Expression } | undefined {
  if (!isFunction(p, 'Range') || p.nops !== 2) return undefined;
  const [lo, hi] = p.ops;
  if (!isRangeBound(lo) || !isRangeBound(hi)) return undefined;
  return { lo, hi };
}

/** A usable range-pattern bound: a real, non-`NaN` number literal (`Infinity`
 * and `-Infinity` qualify — `0..Infinity` is "any nonnegative number"). */
function isRangeBound(e: Expression | undefined): boolean {
  return (
    e !== undefined && isNumber(e) && e.isExtendedReal === true && !e.isNaN
  );
}

/**
 * The range-pattern membership test: `true` iff `subject` is a real, non-`NaN`
 * number literal within `[lo, hi]`. Non-number subjects (symbols, operator
 * expressions, collections — including actual `Range` values — complex numbers,
 * `NaN`) never match and fall through to the next case.
 *
 * The endpoints use the matcher's number semantics (tolerant `isEqual`, via
 * `leafEquals`), so a subject within `engine.tolerance` of an endpoint selects
 * the case — consistent with how tiers 0–2 compare number leaves.
 */
function rangeContains(
  subject: Expression,
  lo: Expression,
  hi: Expression
): boolean {
  if (!isNumber(subject) || subject.isExtendedReal !== true || subject.isNaN)
    return false;
  if (leafEquals(subject, lo) || leafEquals(subject, hi)) return true;
  return (
    subject.isGreaterEqual(lo) === true && subject.isLessEqual(hi) === true
  );
}

//
// ─── Plan construction (cached) ───────────────────────────────────────────
//

/** Build (or fetch from cache) the classification plan for a `Match`'s ops. */
export function getMatchPlan(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): MatchPlan {
  const cached = planCache.get(ops);
  if (cached !== undefined) return cached;
  const plan = buildMatchPlan(ce, ops);
  planCache.set(ops, plan);
  return plan;
}

function buildMatchPlan(
  ce: ComputeEngine,
  ops: ReadonlyArray<Expression>
): MatchPlan {
  const compiled: CompiledCase[] = [];
  let errorAlt: Expression | undefined;

  for (const [operandIndex, caseExpr] of ops.entries()) {
    if (operandIndex === 0 || !isFunction(caseExpr, 'MatchCase')) continue;
    const cops = caseExpr.ops;
    if (cops.length < 2) continue;
    const patternRaw = cops[0];
    const hasGuard = cops.length >= 3;
    const guard = hasGuard ? cops[1] : undefined;
    const body = cops[cops.length - 1];

    // Capture names/keys come from the raw pattern (Pin content never binds,
    // Alternatives are binding-free); pin resolution and alternative expansion
    // never introduce new wildcards, so these are stable.
    const captures = collectCaptures(patternRaw);
    const names = captures.map((c) => c.name);
    const captureKeys = captures.map((c) => c.key);

    // NOTE: no closures are built here. The plan is cached for the lifetime
    // of the Match expression, but the boxing of a closure depends on the
    // scope and the definitions that it reads: `caseClosure()` keeps them.
    const base: Omit<CompiledCase, 'tier'> = {
      captureKeys,
      captureNames: names,
      sameNameKeys: sameNameKeys(patternRaw),
      hasGuard,
      guard,
      body,
      operandIndex,
    };

    // Alternatives: binding check + weakest-tier classification.
    if (isFunction(patternRaw, 'Alternatives')) {
      const alts = patternRaw.ops;
      let bindingAlt: Expression | undefined;
      for (const alt of alts)
        if (collectCaptures(alt).length > 0) {
          bindingAlt = alt;
          break;
        }
      if (bindingAlt !== undefined) {
        if (errorAlt === undefined) errorAlt = bindingAlt;
        // Still push a (never-selected) tier-3 case so indices stay sane; the
        // whole Match short-circuits to the error before any case runs.
        compiled.push({ ...base, tier: 3, rawPatterns: [...alts] });
        continue;
      }

      const dispatchKeys: { key: string; value: Expression }[] = [];
      const tests: LeafTest[] = [];
      let everyDispatchable = !hasGuard;
      let everyLeaf = true;
      for (const alt of alts) {
        const leaf = classifyLeaf(ce, alt);
        if (leaf.dispatch !== undefined) {
          dispatchKeys.push(leaf.dispatch);
          tests.push(leaf.test!);
        } else if (leaf.test !== undefined) {
          everyDispatchable = false;
          tests.push(leaf.test);
        } else {
          everyLeaf = false;
          break;
        }
      }

      if (everyLeaf && everyDispatchable)
        compiled.push({ ...base, tier: 0, dispatchKeys });
      else if (everyLeaf) compiled.push({ ...base, tier: 1, tests });
      else compiled.push({ ...base, tier: 3, rawPatterns: [...alts] });
      continue;
    }

    // Single pattern.
    const leaf = classifyLeaf(ce, patternRaw);
    if (leaf.dispatch !== undefined && !hasGuard) {
      compiled.push({ ...base, tier: 0, dispatchKeys: [leaf.dispatch] });
      continue;
    }
    if (leaf.test !== undefined) {
      compiled.push({ ...base, tier: 1, tests: [leaf.test] });
      continue;
    }
    const shape = classifyShape(patternRaw);
    if (shape !== undefined && !hasRepeatedKeys(shape)) {
      compiled.push({ ...base, tier: 2, shape, rawPatterns: [patternRaw] });
      continue;
    }
    compiled.push({ ...base, tier: 3, rawPatterns: [patternRaw] });
  }

  return { errorAlt, segments: buildSegments(compiled) };
}

/** Group consecutive same-tier cases into segments (tier-0 runs become one
 * dispatch table; everything else is an ordered chain). */
function buildSegments(compiled: CompiledCase[]): Segment[] {
  const segments: Segment[] = [];
  let i = 0;
  while (i < compiled.length) {
    if (compiled[i].tier === 0) {
      const cases: CompiledCase[] = [];
      const table = new Map<string, number>();
      const constants: { value: Expression; index: number }[] = [];
      while (i < compiled.length && compiled[i].tier === 0) {
        const index = cases.length;
        cases.push(compiled[i]);
        for (const { key, value } of compiled[i].dispatchKeys!) {
          if (!table.has(key)) table.set(key, index); // first-match-wins
          constants.push({ value, index });
        }
        i++;
      }
      segments.push({ kind: 'dispatch', table, constants, cases });
    } else {
      const cases: CompiledCase[] = [];
      while (i < compiled.length && compiled[i].tier !== 0)
        cases.push(compiled[i++]);
      segments.push({ kind: 'chain', cases });
    }
  }
  return segments;
}

//
// ─── Leaf / shape classification ──────────────────────────────────────────
//

/**
 * Classify a single (non-Alternatives) pattern as a dispatch constant and/or a
 * leaf test.
 * - `dispatch`: present when the pattern is a *dispatch-safe* constant — a safe
 *   machine integer, a string, a boolean/constant symbol, or a `Pin` of one of
 *   those. Its `value` is the comparison target for the fallback scan.
 * - `test`: present when the pattern is any literal (incl. floats/rationals),
 *   any symbol, or a `Pin`. Used by tier 1.
 */
function classifyLeaf(
  ce: ComputeEngine,
  p: Expression
): {
  dispatch?: { key: string; value: Expression };
  test?: LeafTest;
} {
  if (isFunction(p, 'Pin')) {
    const inner = p.op1;
    // A pin of a symbol compares the symbol's value in scope, not its name: a
    // `const lim = 1` keys by `1`, so the symbol-name key would never match.
    if (isSymbol(inner)) return { test: { kind: 'pin', expr: inner } };
    const innerClass = classifyLeaf(ce, inner);
    // A pin of a dispatch-safe literal dispatches statically (its value is
    // fixed at canonicalization); its scan value is the inner expr.
    if (innerClass.dispatch !== undefined)
      return {
        dispatch: innerClass.dispatch,
        test: { kind: 'pin', expr: inner },
      };
    return { test: { kind: 'pin', expr: inner } };
  }

  // A range pattern is a binding-free two-comparison predicate: tier 1 (never
  // dispatch-safe — it covers a span of values, not one key).
  const range = rangePatternBounds(p);
  if (range !== undefined)
    return { test: { kind: 'range', lo: range.lo, hi: range.hi } };

  if (isWildcard(p)) return {}; // a binding, never a leaf constant

  if (isNumber(p)) {
    const key = integerKey(p);
    if (key !== undefined)
      return {
        dispatch: { key, value: p },
        test: { kind: 'literal', value: p },
      };
    // Float / rational / radical: tier-1 only (exactness contract).
    return { test: { kind: 'literal', value: p } };
  }

  if (isString(p))
    return {
      dispatch: { key: 's:' + p.string, value: p },
      test: { kind: 'literal', value: p },
    };

  if (isSymbol(p)) {
    // Constant/boolean symbols (`Pi`, `True`) key by name — exactly their
    // `isSame` class; the matcher compares symbols by name regardless of
    // value, so this is faithful. Non-constant symbols stay tier 1.
    //
    // The pattern is held raw (unbound), so `p.isConstant` is `false` even for
    // `Pi`; resolve the symbol's binding in isolation to query its constness.
    // This is a metadata lookup on a single symbol, not a re-canonicalization
    // of the pattern (which would mangle wildcards).
    if (ce.box({ sym: p.symbol }).isConstant)
      return {
        dispatch: { key: 'sym:' + p.symbol, value: p },
        test: { kind: 'literal', value: p },
      };
    return { test: { kind: 'literal', value: p } };
  }

  return {};
}

/** The tier-0 integer key for a number literal, or `undefined` if it is not a
 * safe exact integer (floats/rationals/radicals and out-of-safe-range integers
 * fall to tier 1, which compares with `isEqual` and is faithful). */
function integerKey(p: Expression): string | undefined {
  if (!isNumber(p) || !p.isExact || p.isInteger !== true) return undefined;
  const r = p.re;
  if (!Number.isSafeInteger(r)) return undefined;
  return 'n:' + String(r);
}

/** The hashable dispatch key of an evaluated subject, or `undefined` if the
 * subject is not a hashable-exact value (in which case a dispatch segment falls
 * back to a faithful `leafEquals` scan). */
function hashableSubjectKey(subject: Expression): string | undefined {
  if (isString(subject)) return 's:' + subject.string;
  if (isSymbol(subject)) return 'sym:' + subject.symbol;
  return integerKey(subject);
}

/** Classify a `List`/`Tuple`/`Dictionary` pattern or a constructor pattern
 * as a fixed shape, or `undefined` if any element is not shape-compatible
 * (operator patterns, `__` sequences, more than one `___rest`, a rest in a
 * constructor pattern, or — for dictionaries — a non-literal key or a value
 * that is not itself a fixed shape). */
function classifyShape(p: Expression): ShapeNode | undefined {
  if (!isFunction(p)) return undefined;
  if (p.operator === 'Dictionary') return classifyDictShape(p);
  if (p.operator !== 'List' && p.operator !== 'Tuple')
    return classifyConstructorShape(p);

  const prefix: ElementPlan[] = [];
  const suffix: ElementPlan[] = [];
  let rest: { key: string | null } | undefined;

  for (const el of p.ops) {
    if (isWildcard(el)) {
      const wt = wildcardType(el);
      const name = wildcardName(el)!;
      if (wt === 'OptionalSequence') {
        if (rest !== undefined) return undefined; // more than one rest
        const bare = name.replace(/^_+/, '');
        rest = { key: bare.length ? name : null };
        continue;
      }
      if (wt === 'Sequence') return undefined; // `__` not allowed in tier 2
      const ep = classifyValueElement(el);
      if (ep === undefined) return undefined;
      (rest === undefined ? prefix : suffix).push(ep);
      continue;
    }

    const ep = classifyElement(el);
    if (ep === undefined) return undefined;
    (rest === undefined ? prefix : suffix).push(ep);
  }

  return { kind: 'seq', operator: p.operator, prefix, rest, suffix };
}

/**
 * Classify a constructor pattern (`node(k, _, _)`, `leaf()`) as a fixed
 * shape: every operand is a binding, `_`, a literal, a pin or a nested fixed
 * shape. `undefined` for a wildcard head (`_f(x)`), a rest or a sequence
 * wildcard, and a name that the standard library defines as an operator: the
 * generic matcher reads some of these in another form (`Divide(_a, _b)`
 * matches the number `3/2`), and `Error`, `Range`, `Pin` and `Alternatives`
 * have rules of their own in a pattern. A shape is read in place only for a
 * tagged value of a nominal type (`matchShape()`).
 */
function classifyConstructorShape(p: Expression): ShapeNode | undefined {
  if (!isFunction(p)) return undefined;
  const name = p.operator;
  if (name.startsWith('_') || isLibraryOperatorName(p.engine, name))
    return undefined;
  const prefix: ElementPlan[] = [];
  for (const el of p.ops) {
    const ep = isWildcard(el) ? classifyValueElement(el) : classifyElement(el);
    if (ep === undefined) return undefined;
    prefix.push(ep);
  }
  return { kind: 'seq', operator: name, prefix, rest: undefined, suffix: [] };
}

/** Does the system scope, where the standard library is installed, define
 * `name` as an operator? */
function isLibraryOperatorName(ce: ComputeEngine, name: string): boolean {
  const binding = ce._evalContextStack[0]?.lexicalScope.bindings.get(name);
  return binding !== undefined && 'operator' in binding;
}

/** Classify a `Dictionary` pattern as a fixed dict shape, or `undefined` if a
 * key is not a literal string/symbol, a key is repeated, or a value is not a
 * fixed-shape element (binding / `_` / literal / pin / nested fixed shape — a
 * sequence/rest wildcard value falls to tier 3). Keys are literal (not
 * patternized), per §2 pattern rule 7. */
function classifyDictShape(p: Expression): DictShapeNode | undefined {
  if (!isFunction(p)) return undefined;
  const entries: { key: string; value: ElementPlan }[] = [];
  const seen = new Set<string>();
  for (const kv of p.ops) {
    const entry = dictEntry(kv);
    if (entry === undefined) return undefined;
    if (seen.has(entry.key)) return undefined; // repeated pattern key
    seen.add(entry.key);
    const value = classifyValueElement(entry.value);
    if (value === undefined) return undefined;
    entries.push({ key: entry.key, value });
  }
  return { kind: 'dict', entries };
}

/** Classify a value slot (a dict value, or a non-rest list element) as an
 * `ElementPlan`: a binding, `_`, or a non-wildcard fixed-shape element.
 * Sequence / optional-sequence wildcards are rejected (they are not valid in a
 * value position — the single list rest is handled by `classifyShape`). */
function classifyValueElement(el: Expression): ElementPlan | undefined {
  if (isWildcard(el)) {
    const wt = wildcardType(el);
    if (wt === 'Sequence' || wt === 'OptionalSequence') return undefined;
    const name = wildcardName(el)!;
    const bare = name.replace(/^_+/, '');
    return bare.length ? { kind: 'bind', key: name } : { kind: 'ignore' };
  }
  return classifyElement(el);
}

/** Classify a non-wildcard tier-2 element (literal / pin / nested shape). */
function classifyElement(el: Expression): ElementPlan | undefined {
  if (isFunction(el, 'Pin')) return { kind: 'pin', expr: el.op1 };
  if (isNumber(el) || isString(el)) return { kind: 'literal', value: el };
  if (isSymbol(el)) return { kind: 'literal', value: el }; // constant/symbol
  const nested = classifyShape(el);
  if (nested !== undefined) return { kind: 'shape', node: nested };
  return undefined;
}

/** Destructure a dictionary-entry pattern (`KeyValuePair`/`Pair`/`Tuple` of a
 * string- or symbol-literal key and a value) into its literal key and value
 * expression, or `undefined` if the entry is not a well-formed literal-keyed
 * pair. Mirrors the entry forms `BoxedDictionary` accepts. */
function dictEntry(
  kv: Expression
): { key: string; value: Expression } | undefined {
  if (!isFunction(kv)) return undefined;
  const op = kv.operator;
  if (op !== 'KeyValuePair' && op !== 'Pair' && op !== 'Tuple')
    return undefined;
  if (kv.nops < 2) return undefined;
  const key = kv.ops[0];
  const value = kv.ops[1];
  if (isString(key)) return { key: key.string, value };
  if (isSymbol(key)) return { key: key.symbol, value };
  return undefined;
}

/** True if a shape binds the same key twice (a non-linear pattern — excluded
 * from tier 2). `_r` and `___r` are two keys: a shape captures both, and
 * `sameNameTest()` compares them. */
function hasRepeatedKeys(node: ShapeNode): boolean {
  const seen = new Set<string>();
  let dup = false;
  const add = (k: string): void => {
    if (seen.has(k)) dup = true;
    else seen.add(k);
  };
  const walkElement = (el: ElementPlan): void => {
    if (el.kind === 'bind') add(el.key);
    else if (el.kind === 'shape') walk(el.node);
  };
  const walk = (n: ShapeNode): void => {
    if (n.kind === 'dict') {
      for (const { value } of n.entries) walkElement(value);
      return;
    }
    if (n.rest?.key) add(n.rest.key);
    for (const el of [...n.prefix, ...n.suffix]) walkElement(el);
  };
  walk(node);
  return dup;
}

//
// ─── Shared helpers (also used by the tier-3 reference path) ──────────────
//

/** `["Error", "'match-no-case'", subject]`. */
function noCaseError(ce: ComputeEngine, subject: Expression): Expression {
  return ce._fn('Error', [ce.string('match-no-case'), subject]);
}

/** `["Error", "'match-search-limit'", subject]`: it is not known whether the
 * case applies, so neither its body nor a later case gives the value. */
function searchLimitError(ce: ComputeEngine, subject: Expression): Expression {
  return ce._fn('Error', [ce.string('match-search-limit'), subject]);
}

/**
 * An **error subject**: an `Error`-headed value, or an invalid tree — one that
 * embeds an `Error` node anywhere (`isValid` is false exactly then, and it is
 * cached per boxed function).
 */
function isErrorSubject(subject: Expression): boolean {
  return !subject.isValid || isFunction(subject, 'Error');
}

/**
 * Whether an error subject is allowed to match `pattern` at all.
 *
 * `Match` is the rescue construct and must DECIDE on an error subject (rung 1
 * of the error-propagation design), but it must not pretend the failure has
 * the shape a pattern asks for: the canonical form of `"a" + 1` is an `Add`,
 * so `match "a" + 1 { a + b => … }` would otherwise hand the case a
 * "successful" destructuring of a failure. Only these patterns may match:
 *
 * - a wildcard — `_`, a bare binding `_x`, a sequence wildcard. A typed
 *   pattern (`v: number`) lowers to a bare binding plus an `Element` guard, so
 *   it is admitted here and decided by its guard (an error subject has type
 *   `error`, which no simple named type admits);
 * - an explicitly `Error`-headed pattern — `Error(c) => c` is deliberate error
 *   destructuring, and it binds the payload through the generic matcher.
 *
 * Literal, operator/algebraic and collection-shape patterns fail.
 */
function errorSubjectMayMatch(pattern: Expression): boolean {
  return isWildcard(pattern) || isFunction(pattern, 'Error');
}

/** An `Error` subject normalized for pattern matching: the `ErrorTrace`
 * breadcrumb removed (§2a), and — when the pattern asks for fewer operands
 * than remain — the WHERE operand removed too. The where slot covers both
 * shapes it can hold: the faulted-operand SITE attached at mint time (since
 * 2026-08-13) and the older string context some minters wrote — they are
 * the same slot, so `Error(c)` uniformly ignores it, deliberately. Both
 * trace and where are provenance, not payload: `Error(c)` must destructure
 * a sited or bubbled error exactly as it destructures a hand-written
 * `Error(c)`, while `Error(c, w)` still reaches the where for a case that
 * wants it — and a SEQUENCE wildcard (`Error(__all)`) asks for the whole
 * operand list, so nothing is removed for it despite its syntactic arity
 * of one.
 *
 * Root-only, matching the trace-stripping that preceded it: a sited error
 * NESTED as another error's cause is not normalized, so `Error(Error(c))`
 * does not see through the inner error's where (recorded in ROADMAP.md).
 * Any non-`Error` value is returned unchanged. */
function normalizeErrorSubject(
  subject: Expression,
  pattern: Expression
): Expression {
  if (!isFunction(subject, 'Error')) return subject;
  let ops = errorOpsWithoutTrace(subject);
  if (isFunction(pattern, 'Error')) {
    const wantsAll = pattern.ops.some(
      (p) =>
        wildcardType(p) === 'Sequence' || wildcardType(p) === 'OptionalSequence'
    );
    if (!wantsAll && ops.length === 2 && ops.length > pattern.ops.length)
      ops = ops.slice(0, 1);
  }
  if (ops.length === subject.ops!.length) return subject;
  return subject.engine._fn('Error', [...ops]);
}

/**
 * The reference-path matcher, range- and dict-aware. Takes the **raw** (held)
 * pattern and resolves its `Pin` nodes itself, so a top-level range pattern is
 * recognized before pin resolution could turn a pinned `Range` *value* into one.
 *
 * The generic matcher (`subject.match`) cannot align a **function-form**
 * `Dictionary(...)` pattern with a **native** dictionary value: a `Dictionary`
 * subject collapses to the engine's compact representation at canonicalization,
 * so there is no `Dictionary(...)` node for the generic matcher to walk. So when
 * the pattern contains a `Dictionary` node anywhere, descend structurally,
 * matching each dictionary against the native subject by key (open match) and
 * delegating every non-dict subtree back to the fully-capable generic matcher.
 *
 * **Depth.** Dictionaries are handled at any nesting inside `List`/`Tuple`
 * patterns, inside the constructor pattern of a tagged value, and inside other
 * dictionary values (dict-in-list, dict-in-dict, list-in-dict, …). A
 * `Dictionary` that is an operand of another operator pattern (`Add(dict, x)`,
 * or `f(dict, x)` where `f` constructs no nominal type) is not supported and
 * fails to match.
 *
 * **Guard.** `guard.accept` is the test of the guard of the case. A sum or a
 * product can match a pattern in several ways: the generic matcher asks the
 * test for each one, and calls `guard.onSearchLimit` when it stops before it
 * tried them all. A pattern that it does not decide has one match at most, and
 * the caller asks the test for it (`firstAccepted()`).
 */
function matchPattern(
  ce: ComputeEngine,
  subject: Expression,
  raw: Expression,
  guard?: GuardSearch
): Substitution | null {
  // Rung 1: the error-subject gate. Applied here so the laddered tier-3 path
  // and the tier-3 reference path (`evaluateMatchReference`, which routes
  // EVERY case through this function) stay observationally identical.
  if (isErrorSubject(subject)) {
    if (!errorSubjectMayMatch(raw)) return null;
    // Rung 3: an error that BUBBLED carries a breadcrumb operand (design
    // §2a), and a validation error carries its SITE operand. Both are
    // provenance, not payload — `Error(c) => c` must destructure a sited or
    // bubbled error exactly as it destructures a hand-written one, so the
    // subject is normalized against the pattern's arity.
    subject = normalizeErrorSubject(subject, raw);
  }

  // Range membership is decided on the raw pattern (v1: at the top level of a
  // case pattern / of an or-alternative; a `Range` nested inside a list, tuple
  // or dictionary pattern keeps its structural meaning).
  const range = rangePatternBounds(raw);
  if (range !== undefined)
    return rangeContains(subject, range.lo, range.hi) ? {} : null;

  // A lazy list value somewhere the pattern spells a list: a fixed-shape
  // pattern is matched by the SAME routine the ladder's tier 2 runs
  // (`matchShape`, reading in place), so the reference path and the ladder
  // cannot disagree on such a subject; any other pattern gets `List`
  // copies where it needs them (`lazyListView`), and a copy past the cap
  // fails the case.
  if (hasLazyListAt(subject, raw)) {
    const shape = classifyShape(raw);
    const state: ShapeState = { undecided: false };
    if (shape !== undefined && !hasRepeatedKeys(shape)) {
      const shaped: Substitution = {};
      if (matchShape(ce, shape, subject, shaped, state)) return shaped;
      if (!state.undecided) return null;
    }
    const viewed = lazyListView(ce, subject, raw);
    if (viewed === null) return null;
    subject = viewed;
  }

  if (isFunction(raw, 'Pin')) return matchesPin(subject, raw.op1) ? {} : null;

  // `matchInto()` resolves the pins that it reaches: the value of a pin can be
  // a dictionary, which is compared whole, not as a dictionary pattern.
  if (patternHasDict(raw)) {
    const sub: Substitution = {};
    const deferred: PatternPart[] = [];
    if (!matchInto(ce, subject, raw, sub, deferred)) return null;
    return matchDeferred(ce, deferred, sub, guard);
  }

  const pattern = resolvePins(ce, raw);
  // A single wildcard (`_`, `_x`) takes a subject that is its own value (a
  // list of numbers, a tagged value of a nominal type: `_isValueData()`) as
  // it is, where the generic matcher captures its structural form, an equal
  // copy. Such a value holds no symbol other than `True` and `False`, so no
  // wildcard either, and the copy of the whole tree of a tagged value that
  // was just built cost time in proportion to its size (CE-3134).
  if (
    isSymbol(pattern) &&
    wildcardType(pattern) === 'Wildcard' &&
    isFunction(subject) &&
    subject._isValueData()
  )
    return pattern.symbol === '_' ? {} : { [pattern.symbol]: subject };
  const matchOptions: InternalMatchOptions = { ...guard, pins: true };
  return subject.match(pattern, matchOptions) as Substitution | null;
}

/** A part of a pattern that contains a dictionary: a pattern without a
 * dictionary, and the part of the subject at its position. */
type PatternPart = { subject: Expression; pattern: Expression };

/** The largest number of parts that `matchDeferred()` searches together. The
 * matcher calls itself for each part, so this bounds the depth of the stack.
 * A search of more parts, each with two matches or more, would reach
 * `MAX_ACCEPT_STEPS` before it changed the match of the first ones. */
const MAX_SEARCHED_PARTS = 20;

/** Match the raw `pattern` against `subject`, accumulating captures into `sub`.
 * Structurally descends `Dictionary`/`List`/`Tuple` patterns and constructor
 * patterns that contain a dictionary; hands every dict-free subtree to the
 * generic matcher.
 *
 * A subtree that can match in several ways is not matched here, but added to
 * `deferred` (`matchDeferred()`): the captures of the other parts can decide
 * which match is the right one, and a part that cannot match ends the case
 * before a search. */
function matchInto(
  ce: ComputeEngine,
  subject: Expression,
  pattern: Expression,
  sub: Substitution,
  deferred: PatternPart[]
): boolean {
  if (isFunction(pattern, 'Pin')) return matchesPin(subject, pattern.op1);
  if (!patternHasDict(pattern)) {
    const oneMatch = isWildcard(pattern) || hasOneMatch(pattern);
    // The elements of a list are parts of their own: in `[k, p * q]`, only the
    // product is deferred. Each pin is resolved once, with its part.
    if (oneMatch || !isPositional(subject, pattern)) {
      const part = { subject, pattern: resolvePins(ce, pattern) };
      if (oneMatch) return matchPart(part, sub);
      deferred.push(part);
      return true;
    }
  }
  if (isFunction(pattern, 'Dictionary'))
    return matchDictInto(ce, subject, pattern, sub, deferred);
  return matchSeqInto(ce, subject, pattern, sub, deferred);
}

/** True for a pattern that `matchSeqInto()` can read: a list, a tuple, or the
 * constructor of the tagged value `subject`, with one `___rest` at most and no
 * `__rest`. */
function isPositional(subject: Expression, pattern: Expression): boolean {
  if (!isFunction(pattern)) return false;
  if (
    pattern.operator !== 'List' &&
    pattern.operator !== 'Tuple' &&
    !linesUpByPosition(subject, pattern)
  )
    return false;
  const types = pattern.ops.map((op) => wildcardType(op));
  return (
    !types.includes('Sequence') &&
    types.filter((type) => type === 'OptionalSequence').length <= 1
  );
}

/** True when `pattern` holds a wildcard outside a pinned value, where it is a
 * plain symbol (`resolvePins()`). */
function hasOpenWildcard(pattern: Expression): boolean {
  if (isWildcard(pattern)) return true;
  if (!isFunction(pattern) || pattern.operator === 'Pin') return false;
  return pattern.operator.startsWith('_') || pattern.ops.some(hasOpenWildcard);
}

/** True when the form of `pattern` leaves no choice between the operands of a
 * subject: `k^2`, `sin(k)` and `2 * k`, but not `k * m`. It only gives the
 * order of the parts: the matcher also reads some subjects in several forms. */
function leavesNoChoice(pattern: Expression): boolean {
  if (isWildcard(pattern) || !isFunction(pattern)) return true;
  const open = pattern.ops.filter(hasOpenWildcard);
  if (!open.every(leavesNoChoice)) return false;
  const anyOrder =
    pattern.operator === 'Subtract' ||
    patternOperatorDefinition(pattern)?.commutativeMatch === true;
  return (anyOrder ? open : open.filter(isRestWildcard)).length <= 1;
}

/** Add the captures of the first match of `part` to `sub`, or return `false`.
 *
 * The matcher gets the captures of the previous parts, so that a product
 * matches with the factor that a repeated name already has. */
function matchPart(part: PatternPart, sub: Substitution): boolean {
  const options: InternalMatchOptions = { substitution: sub, pins: true };
  const captures = part.subject.match(part.pattern, options);
  return captures !== null && addCaptures(sub, captures);
}

/** Add `captures` to `sub`, or return `false` when a name has another value in
 * `sub`. `match()` of a string, a dictionary or an object does not read the
 * captures that it is given, so each one is compared here. */
function addCaptures(sub: Substitution, captures: Substitution): boolean {
  for (const k of Object.keys(captures)) {
    // An anonymous wildcard captures nothing.
    if (k === '_' || k === '__' || k === '___') continue;
    if (!addCapture(sub, k, captures[k])) return false;
  }
  return true;
}

/**
 * Match the parts that can match in several ways, after the others, whose
 * captures are `sub`. The result is the captures of the whole pattern, or
 * `null`.
 *
 * The parts that leave no choice (`leavesNoChoice()`) come first: the value
 * that they give to a repeated name decides the match of the others.
 *
 * Without a guard, each part has its first match. With a guard, the generic
 * matcher searches for the matches that the guard accepts. It reads the parts
 * as the elements of one tuple, so the names, the limit and the exclusion of a
 * part follow the same rules as in a pattern without a dictionary.
 *
 * A part that has only one match, or that adds no name (`_ * _`), is left out
 * of the search. When more than `MAX_SEARCHED_PARTS` parts are left, the first
 * ones keep their first match, and a search that finds nothing has reached its
 * limit.
 */
function matchDeferred(
  ce: ComputeEngine,
  parts: ReadonlyArray<PatternPart>,
  sub: Substitution,
  guard: GuardSearch | undefined
): Substitution | null {
  const ordered = [
    ...parts.filter((part) => leavesNoChoice(part.pattern)),
    ...parts.filter((part) => !leavesNoChoice(part.pattern)),
  ];
  if (guard === undefined)
    return ordered.every((part) => matchPart(part, sub)) ? sub : null;

  const open: PatternPart[] = [];
  for (const part of ordered) {
    // Ask for a second match, unless the first one adds no name: the guard has
    // then the same value for all of them.
    let first: Substitution | undefined;
    let isOpen = false;
    const options: InternalMatchOptions = {
      substitution: sub,
      pins: true,
      accept: (x) => {
        if (first !== undefined) return (isOpen = true);
        first = x;
        return Object.keys(x).every((name) => Object.hasOwn(sub, name));
      },
      onSearchLimit: () => (isOpen = true),
    };
    const captures = part.subject.match(part.pattern, options);
    if (isOpen) {
      open.push(part);
      continue;
    }
    // `match()` of a string, a dictionary or an object has one match at most
    // and does not call `accept`.
    const only = captures ?? first;
    if (only === undefined || !addCaptures(sub, only)) return null;
  }
  if (open.length === 0) return sub;

  // The search does not decide the captures that `sub` has now. When one of
  // them does not have the type that the pattern gives to its name, the case
  // does not apply, whatever the search leaves out.
  const known = Object.entries(sub);
  const onSearchLimit = () => {
    if (known.every(([key, value]) => guard.captureTest?.(key, value) ?? true))
      guard.onSearchLimit?.();
  };

  const fixed = open.slice(0, -MAX_SEARCHED_PARTS);
  const searched = open.slice(-MAX_SEARCHED_PARTS);
  if (!fixed.every((part) => matchPart(part, sub))) {
    onSearchLimit();
    return null;
  }

  const { subject, pattern } =
    searched.length === 1
      ? searched[0]
      : {
          subject: ce._fn(
            'Tuple',
            searched.map((x) => x.subject)
          ),
          pattern: ce._fn(
            'Tuple',
            searched.map((x) => x.pattern),
            { canonical: false }
          ),
        };
  const options: InternalMatchOptions = {
    ...guard,
    substitution: sub,
    pins: true,
    onSearchLimit,
  };
  const result = subject.match(pattern, options) as Substitution | null;
  if (result === null && fixed.length > 0) onSearchLimit();
  return result;
}

/** Open dict match against a native dictionary subject (reference path). */
function matchDictInto(
  ce: ComputeEngine,
  subject: Expression,
  pattern: Expression,
  sub: Substitution,
  deferred: PatternPart[]
): boolean {
  if (!isDictionary(subject) || !isFunction(pattern)) return false;
  for (const kv of pattern.ops) {
    const entry = dictEntry(kv);
    if (entry === undefined) return false;
    const value = subject.get(entry.key);
    if (value === undefined) return false; // missing key → no match
    // `matchPattern()` does this for the lists that are not in a dictionary.
    const v = hasLazyListAt(value, entry.value)
      ? lazyListView(ce, value, entry.value)
      : value;
    if (v === null || !matchInto(ce, v, entry.value, sub, deferred))
      return false;
  }
  return true;
}

/** Positional match of a list, a tuple or a tagged value
 * (`linesUpByPosition()`) with a single optional `___rest`, recursing through
 * `matchInto` so nested dictionaries are handled (reference path). Any other
 * operator that holds a dictionary does not match. */
function matchSeqInto(
  ce: ComputeEngine,
  subject: Expression,
  pattern: Expression,
  sub: Substitution,
  deferred: PatternPart[]
): boolean {
  if (!isFunction(pattern) || !isFunction(subject)) return false;
  if (!linesUpByPosition(subject, pattern)) return false;
  const els = pattern.ops;
  let restIdx = -1;
  for (let i = 0; i < els.length; i++) {
    if (!isWildcard(els[i])) continue;
    const wt = wildcardType(els[i]);
    if (wt === 'Sequence') return false; // `__` handled only by the generic path
    if (wt === 'OptionalSequence') {
      if (restIdx !== -1) return false; // >1 rest not handled here
      restIdx = i;
    }
  }

  const sOps = subject.ops;
  if (restIdx === -1) {
    if (sOps.length !== els.length) return false;
    for (let i = 0; i < els.length; i++)
      if (!matchInto(ce, sOps[i], els[i], sub, deferred)) return false;
    return true;
  }

  const prefix = els.slice(0, restIdx);
  const suffix = els.slice(restIdx + 1);
  if (sOps.length < prefix.length + suffix.length) return false;
  for (let i = 0; i < prefix.length; i++)
    if (!matchInto(ce, sOps[i], prefix[i], sub, deferred)) return false;
  const suffixStart = sOps.length - suffix.length;
  for (let j = 0; j < suffix.length; j++)
    if (!matchInto(ce, sOps[suffixStart + j], suffix[j], sub, deferred))
      return false;

  const restName = wildcardName(els[restIdx])!;
  if (!restName.replace(/^_+/, '').length) return true;
  // The operands are structural, as in a capture of the generic matcher: a
  // repeated name is compared in that form, where `sqrt(2)` is a call and not
  // a number.
  const rest = sOps
    .slice(prefix.length, sOps.length - suffix.length)
    .map((op) => op.structural);
  return addCapture(sub, restName, wrapRest(ce, rest));
}

/** True if the raw pattern `expr` contains a `["Dictionary", …]` pattern
 * anywhere. The operand of a `Pin` is an expression, not a pattern. */
function patternHasDict(expr: Expression): boolean {
  if (isFunction(expr, 'Dictionary')) return true;
  if (isFunction(expr, 'Pin')) return false;
  if (isFunction(expr)) return expr.ops.some(patternHasDict);
  return false;
}

/** Resolve a single pinned expression: canonicalize (so a bare symbol resolves
 * its lexical binding) then evaluate in the current scope. */
function resolvePin(expr: Expression): Expression {
  return expr.canonical.evaluate();
}

/** True if `subject` matches the value of the pinned expression `expr`. A pin
 * compares a value, not a pattern: a dictionary is compared whole, and a symbol
 * whose name starts with `_` equals only itself (`matchesValue()`). */
function matchesPin(subject: Expression, expr: Expression): boolean {
  return matchesValue(subject, resolvePin(expr));
}

/** True if `expr` contains a `["Pin", …]` node anywhere. */
function hasPin(expr: Expression): boolean {
  if (isFunction(expr, 'Pin')) return true;
  if (isFunction(expr)) return expr.ops.some(hasPin);
  return false;
}

/**
 * Replace every `["Pin", e]` node in `pattern` with the value of `e`,
 * evaluated in the current lexical scope. The rest of the pattern (wildcards,
 * literals, operators) is preserved verbatim (raw, non-canonical) so the
 * matcher is not fed a canonicalized pattern.
 *
 * A value that the matcher could read as a pattern stays in a `Pin` node, which
 * the matcher compares as a value with the option `pins`: a value that holds a
 * wildcard, or a call of `Pin`.
 */
function resolvePins(ce: ComputeEngine, pattern: Expression): Expression {
  if (!hasPin(pattern)) return pattern;
  if (isFunction(pattern, 'Pin')) {
    const value = resolvePin(pattern.op1);
    return hasWildcards(value) || hasPin(value)
      ? ce._fn('Pin', [value], { canonical: false })
      : value;
  }
  if (isFunction(pattern))
    return ce._fn(
      pattern.operator,
      pattern.ops.map((op) => resolvePins(ce, op)),
      { canonical: false }
    );
  return pattern;
}

/** Testing hooks (not part of the public API). */
export const _forTesting = {
  getMatchPlan,
  evaluateMatchReference,
};
