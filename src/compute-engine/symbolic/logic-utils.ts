import type {
  Expression,
  IComputeEngine as ComputeEngine,
} from '../global-types.js';

import { isFunction, isSymbol, sym } from '../boxed-expression/type-guards.js';
import { isLibraryOperator } from '../library-shadowing.js';
import { checkDeadlineEvery } from '../../common/interruptible.js';

/**
 * Basic evaluation functions for logical operators.
 * Extracted from logic.ts for better code organization.
 */

/**
 * Is this the name of an absent truth value? The symbol that names an
 * absent datum is `Missing`. The same name is tested by
 * `isAbsentScalarSymbol`
 * (`src/compute-engine/boxed-expression/validate.ts`), which this module
 * does not otherwise depend on.
 *
 * The argument is the operand's symbol NAME, since every caller here already
 * holds one (`sym(arg)`).
 */
function isAbsenceName(name: string | undefined): boolean {
  return name === 'Missing';
}

/**
 * Replace each absent operand (`Missing`) with `False`. The
 * logic is two-valued: an absent value is not a third truth value, and a
 * connective reads it as `False`, as the condition of an `If` or a `Which`
 * does. So `Not(Missing)` is `True`, `And(Missing, True)` is `False` and
 * `Or(Missing, True)` is `True` (user decision 2026-11-02, two-valued
 * comparisons, `docs/ERROR-MODEL.md`).
 */
function absentAsFalse(
  args: ReadonlyArray<Expression>,
  ce: ComputeEngine
): ReadonlyArray<Expression> {
  if (!args.some((arg) => isAbsenceName(sym(arg)))) return args;
  return args.map((arg) => (isAbsenceName(sym(arg)) ? ce.False : arg));
}

/** Helper to get `.op1` from a function expression, or undefined. */
function fnOp1(expr: Expression): Expression | undefined {
  return isFunction(expr) ? expr.op1 : undefined;
}

/** Helper to get `.op2` from a function expression, or undefined. */
function fnOp2(expr: Expression): Expression | undefined {
  return isFunction(expr) ? expr.op2 : undefined;
}

/** Helper to get `.ops` from a function expression, or undefined. */
function fnOps(expr: Expression): ReadonlyArray<Expression> | undefined {
  return isFunction(expr) ? expr.ops : undefined;
}

/**
 * Check if an And expression is a contradiction (contains A and Not(A)).
 * Non-recursive to avoid infinite loops.
 */
function isContradiction(args: ReadonlyArray<Expression>): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    for (let j = i + 1; j < args.length; j++) {
      const other = args[j];
      if (
        (arg.operator === 'Not' && fnOp1(arg)!.isSame(other)) ||
        (other.operator === 'Not' && fnOp1(other)!.isSame(arg))
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Check if an Or expression is a tautology (contains A and Not(A)).
 * Non-recursive to avoid infinite loops.
 */
function isTautologyCheck(args: ReadonlyArray<Expression>): boolean {
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    for (let j = i + 1; j < args.length; j++) {
      const other = args[j];
      if (
        (arg.operator === 'Not' && fnOp1(arg)!.isSame(other)) ||
        (other.operator === 'Not' && fnOp1(other)!.isSame(arg))
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Splice nested same-operator operands into the operand list, preserving
 * order: `And(a, And(b, c), d)` → `[a, b, c, d]`. `And`/`Or` are NOT
 * declared `associative` (the flag would sort the operands at
 * canonicalization, which is incompatible with their short-circuit,
 * left-to-right semantics — see `canonicalShortCircuit` in
 * `library/logic.ts`), so the framework no longer flattens them: the
 * reducers below do it, so that a tautology/contradiction/duplicate hidden
 * one level down (`Or(¬A, Or(A, ¬C))`, as `toCNF`'s distribution builds
 * them with `_fn`) is still seen.
 */
function flattenSame(
  args: ReadonlyArray<Expression>,
  operator: string
): ReadonlyArray<Expression> {
  if (!args.some((x) => x.operator === operator)) return args;
  const result: Expression[] = [];
  for (const x of args) {
    if (x.operator === operator && isFunction(x))
      result.push(...flattenSame(x.ops, operator));
    else result.push(x);
  }
  return result;
}

/**
 * AC-equivalence of two `And` (or two `Or`) expressions: equal modulo
 * permutation and nesting of their operands ("Option B" step 1, user-ruled
 * 2026-08-16 — see the ROADMAP entry "Symbolic-side commutativity for
 * `And`/`Or`"). Commutativity is a property of the VALUE, honored here at
 * the value-level entry points (`isEqual`/`isIdenticallyEqual`, via the
 * operators' `eq` handlers); operand ORDER belongs to the program that
 * computes the value, so the tree stays ordered, `isSame` stays strictly
 * syntactic, and evaluation still short-circuits left to right.
 *
 * Soundness shape: both sides are EVALUATED first, by the real evaluator —
 * short-circuit, the reading of `Missing` as `False`, and the
 * error-valued-operand decider are all order-sensitive, and only the
 * evaluator applies them correctly. Only when both sides remain a same-
 * operator residue of UNDECIDED operands is that residue AC-matched:
 * there, permutation is unobservable. Impure operands (randomness,
 * effects) are order- and count-sensitive and must not be evaluated
 * speculatively, so they decline up front and stay with the generic
 * machinery, which evaluates each side exactly once. (For pure operands
 * the generic `eqImpl` path re-evaluates after this handler declines or
 * on its `true`; that double evaluation is confined to pure, boolean-
 * sized work.)
 *
 * Three-valued, but never `false`: a failed operand pairing does NOT prove
 * the VALUES differ (`And(p, q)` and `And(p, r)` coincide whenever `p` is
 * `False`), so anything short of a perfect matching declines with
 * `undefined` and lets the generic machinery proceed.
 */
export function acEquivalentBoolean(
  operator: 'And' | 'Or',
  a: Expression,
  b: Expression,
  prover: boolean | undefined
): boolean | undefined {
  if (a.operator !== operator || b.operator !== operator) return undefined;
  if (!isFunction(a) || !isFunction(b)) return undefined;

  if (!a.ops.every((x) => x.isPure) || !b.ops.every((x) => x.isPure))
    return undefined;

  const ae = a.evaluate();
  const be = b.evaluate();
  if (ae.operator !== operator || be.operator !== operator) return undefined;
  if (!isFunction(ae) || !isFunction(be)) return undefined;

  const as = flattenSame(ae.ops, operator);
  const bs = flattenSame(be.ops, operator);
  if (as.length !== bs.length) return undefined;

  // Pass 1 — syntactic multiset matching, unbounded: a 100-operand
  // conjunction against its reverse permutation resolves entirely here.
  // `isSame` is an equivalence relation, so operands with identical
  // structure form classes whose members are interchangeable — greedily
  // consuming a class member never destroys a perfect matching that the
  // value-level pass could otherwise complete.
  const bLeft: Expression[] = [...bs];
  const aLeft: Expression[] = [];
  for (const x of as) {
    const j = bLeft.findIndex((y) => x.isSame(y));
    if (j >= 0) bLeft.splice(j, 1);
    else aLeft.push(x);
  }
  if (aLeft.length === 0) return true;

  // Pass 2 — value-level pairing of the residue via augmenting paths
  // (Kuhn's bipartite-matching algorithm: polynomial, no factorial
  // backtracking). Each pair probe evaluates its two operands (`isEqual`)
  // or engages the prover (`isIdenticallyEqual`), so the RESIDUE is
  // bounded: past it the O(n²) probe cost stops being cheap-tier work and
  // declining is the honest answer. Only value-distinct-looking leftovers
  // count against the bound, never total operand count.
  if (aLeft.length > 8) return undefined;
  const cache: (boolean | undefined)[][] = aLeft.map(() => []);
  const pairEq = (i: number, j: number): boolean => {
    cache[i][j] ??=
      (prover
        ? aLeft[i].isIdenticallyEqual(bLeft[j])
        : aLeft[i].isEqual(bLeft[j])) === true;
    return cache[i][j]!;
  };
  const matchOfB = new Array<number>(bLeft.length).fill(-1);
  const tryAugment = (i: number, visited: boolean[]): boolean => {
    for (let j = 0; j < bLeft.length; j++) {
      if (visited[j] || !pairEq(i, j)) continue;
      visited[j] = true;
      if (matchOfB[j] < 0 || tryAugment(matchOfB[j], visited)) {
        matchOfB[j] = i;
        return true;
      }
    }
    return false;
  };
  for (let i = 0; i < aLeft.length; i++) {
    if (!tryAugment(i, new Array<boolean>(bLeft.length).fill(false)))
      return undefined;
  }
  return true;
}

export function evaluateAnd(
  args: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  if (args.length === 0) return ce.True;
  args = absentAsFalse(flattenSame(args, 'And'), ce);
  const ops: Expression[] = [];
  for (let arg of args) {
    // Check if an Or operand is a tautology (contains A and Not(A))
    // For example: Or(A, Not(A)) -> True, and And(..., True, ...) simplifies
    if (arg.operator === 'Or' && isTautologyCheck(fnOps(arg)!)) {
      arg = ce.True;
    }

    // ['And', ... , 'False', ...] -> 'False'
    if (sym(arg) === 'False') return ce.False;
    if (sym(arg) !== 'True') {
      //Check if arg matches one of the tail elements
      let duplicate = false;
      for (const x of ops) {
        if (x.isSame(arg)) {
          // ['And', a, ..., a]
          // Duplicate element, ignore it
          duplicate = true;
        } else if (
          (arg.operator === 'Not' && fnOp1(arg)!.isSame(x)) ||
          (x.operator === 'Not' && fnOp1(x)!.isSame(arg))
        ) {
          // ['And', ['Not', a],... a]
          // Contradiction
          return ce.False;
        }
      }
      if (!duplicate) ops.push(arg);
    }
  }
  if (ops.length === 0) return ce.True;
  if (ops.length === 1) return ops[0];

  // Absorption: A ∧ (A ∨ B) → A
  // If we have both A and Or(A, ...), remove the Or
  const absorbed = applyAbsorptionAnd(ops);

  if (absorbed.length === 0) return ce.True;
  if (absorbed.length === 1) return absorbed[0];
  return ce._fn('And', absorbed);
}

/**
 * Apply absorption law for And: A ∧ (A ∨ B) → A
 * If any operand is an Or that contains another operand of the And, remove the Or.
 */
function applyAbsorptionAnd(ops: Expression[]): Expression[] {
  const result: Expression[] = [];
  for (const op of ops) {
    // Check if this Or can be absorbed by another operand
    const orOps = op.operator === 'Or' ? fnOps(op) : undefined;
    if (orOps) {
      let absorbed = false;
      // Check if any element of the Or is also a direct operand of the And
      for (const orArg of orOps) {
        for (const other of ops) {
          if (other !== op && orArg.isSame(other)) {
            // A ∧ (A ∨ B) → A: the Or is absorbed, skip it
            absorbed = true;
            break;
          }
        }
        if (absorbed) break;
      }
      if (!absorbed) result.push(op);
    } else {
      result.push(op);
    }
  }
  return result;
}

export function evaluateOr(
  args: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  if (args.length === 0) return ce.True;
  args = absentAsFalse(flattenSame(args, 'Or'), ce);
  const ops: Expression[] = [];
  for (let arg of args) {
    // Check if an And operand is a contradiction (contains A and Not(A))
    // For example: And(A, Not(A)) -> False, and Or(..., False, ...) is removed
    if (arg.operator === 'And' && isContradiction(fnOps(arg)!)) {
      arg = ce.False;
    }

    // ['Or', ... , 'True', ...] -> 'True'
    if (sym(arg) === 'True') return ce.True;
    if (sym(arg) !== 'False') {
      //Check if arg matches one of the tail elements
      let duplicate = false;
      for (const x of ops) {
        if (x.isSame(arg)) {
          // ['Or', a, ..., a]
          // Duplicate element, ignore it
          duplicate = true;
        } else if (
          (arg.operator === 'Not' && fnOp1(arg)!.isSame(x)) ||
          (x.operator === 'Not' && fnOp1(x)!.isSame(arg))
        ) {
          // ['Or', ['Not', a],... a]
          // Tautology
          return ce.True;
        }
      }
      if (!duplicate) ops.push(arg);
    }
  }
  if (ops.length === 0) return ce.False;
  if (ops.length === 1) return ops[0];

  // Absorption: A ∨ (A ∧ B) → A
  // If we have both A and And(A, ...), remove the And
  const absorbed = applyAbsorptionOr(ops);

  if (absorbed.length === 0) return ce.False;
  if (absorbed.length === 1) return absorbed[0];
  return ce._fn('Or', absorbed);
}

/**
 * Apply absorption law for Or: A ∨ (A ∧ B) → A
 * If any operand is an And that contains another operand of the Or, remove the And.
 */
function applyAbsorptionOr(ops: Expression[]): Expression[] {
  const result: Expression[] = [];
  for (const op of ops) {
    // Check if this And can be absorbed by another operand
    const andOps = op.operator === 'And' ? fnOps(op) : undefined;
    if (andOps) {
      let absorbed = false;
      // Check if any element of the And is also a direct operand of the Or
      for (const andArg of andOps) {
        for (const other of ops) {
          if (other !== op && andArg.isSame(other)) {
            // A ∨ (A ∧ B) → A: the And is absorbed, skip it
            absorbed = true;
            break;
          }
        }
        if (absorbed) break;
      }
      if (!absorbed) result.push(op);
    } else {
      result.push(op);
    }
  }
  return result;
}

export function evaluateNot(
  args: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  const op1 = sym(args[0]);
  if (op1 === 'True') return ce.False;
  // An absent operand reads as `False` (`absentAsFalse`).
  if (op1 === 'False' || isAbsenceName(op1)) return ce.True;
  return undefined;
}

export function evaluateEquivalent(
  args: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  const written = args;
  args = absentAsFalse(args, ce);
  const lhs = sym(args[0]);
  const rhs = sym(args[1]);
  if (
    (lhs === 'True' && rhs === 'True') ||
    (lhs === 'False' && rhs === 'False')
  )
    return ce.True;
  if (
    (lhs === 'True' && rhs === 'False') ||
    (lhs === 'False' && rhs === 'True')
  )
    return ce.False;
  // `p ⇔ p` is `True` for every `p`.
  if (args[0].isSame(args[1])) return ce.True;
  // An equivalence that stays held beside an unknown operand is spelled
  // with `False` in place of an absent operand, so that the held form
  // does not keep an absence symbol: `Equivalent(A, Missing)` is
  // `Equivalent(A, False)`.
  if (args !== written) return ce._fn('Equivalent', args);
  return undefined;
}

export function evaluateImplies(
  args: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  args = absentAsFalse(args, ce);
  const lhs = sym(args[0]);
  const rhs = sym(args[1]);
  if (
    (lhs === 'True' && rhs === 'True') ||
    (lhs === 'False' && rhs === 'False') ||
    (lhs === 'False' && rhs === 'True')
  )
    return ce.True;
  if (lhs === 'True' && rhs === 'False') return ce.False;
  // `False ⇒ q` and `p ⇒ True` are `True` for every `q` and every `p`, so
  // they are decided even when the other side is unknown (`p ⇒ q` is
  // `¬p ∨ q`).
  if (lhs === 'False' || rhs === 'True') return ce.True;
  // `True ⇒ q` is `q`, `p ⇒ False` is `¬p` and `p ⇒ p` is `True`.
  if (lhs === 'True') return args[1];
  if (rhs === 'False') return ce.function('Not', [args[0]]);
  if (args[0].isSame(args[1])) return ce.True;
  return undefined;
}

export function evaluateXor(
  args: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  // N-ary XOR is true when an odd number of operands are true
  // (equivalent to parity check)
  if (args.length === 0) return ce.False;
  args = absentAsFalse(args, ce);

  let trueCount = 0;
  const unknowns: Expression[] = [];

  for (const arg of args) {
    if (sym(arg) === 'True') {
      trueCount++;
    } else if (sym(arg) === 'False') {
      // False doesn't change parity
    } else {
      unknowns.push(arg);
    }
  }

  // Cancel identical operands pairwise: a ⊕ a = False, so an operand with even
  // multiplicity drops out and one with odd multiplicity survives once. Xor is
  // associative and commutative, so this parity-of-multiplicity grouping is
  // sound. Uses structural identity (`isSame`).
  const reduced: Expression[] = [];
  for (const u of unknowns) {
    const idx = reduced.findIndex((r) => r.isSame(u));
    if (idx >= 0) reduced.splice(idx, 1);
    else reduced.push(u);
  }

  const oddTrue = trueCount % 2 === 1;

  // All unknowns cancelled: the result is determined by the True parity alone.
  if (reduced.length === 0) return oddTrue ? ce.True : ce.False;

  // A single surviving unknown: XOR(True, x) = NOT(x), XOR(False, x) = x.
  if (reduced.length === 1)
    return oddTrue ? ce._fn('Not', [reduced[0]]) : reduced[0];

  // Multiple surviving unknowns. If nothing cancelled, preserve the prior
  // behaviour (leave the expression untouched); otherwise rebuild the reduced
  // Xor, folding the True parity back in as an explicit operand.
  if (reduced.length === unknowns.length) return undefined;
  return ce._fn('Xor', oddTrue ? [ce.True, ...reduced] : reduced);
}

export function evaluateNand(
  args: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  // N-ary NAND is the negation of AND
  // NAND(a, b, c, ...) = NOT(AND(a, b, c, ...))
  if (args.length === 0) return ce.False; // NOT(True) = False
  args = absentAsFalse(args, ce);

  // If any argument is False, AND is False, so NAND is True
  for (const arg of args) {
    if (sym(arg) === 'False') return ce.True;
  }

  // Check if all are True
  let allTrue = true;
  for (const arg of args) {
    if (sym(arg) !== 'True') {
      allTrue = false;
      break;
    }
  }

  if (allTrue) return ce.False; // NOT(True) = False

  // `True` operands and repeated operands do not change a conjunction: when
  // one distinct operand is left, `Nand(True, A)` and `Nand(A, A)` are `¬A`.
  const distinct: Expression[] = [];
  for (const arg of args) {
    if (sym(arg) === 'True') continue;
    if (!distinct.some((x) => x.isSame(arg))) distinct.push(arg);
  }
  if (distinct.length === 1) return ce.function('Not', [distinct[0]]);

  return undefined;
}

export function evaluateNor(
  args: ReadonlyArray<Expression>,
  { engine: ce }: { engine: ComputeEngine }
): Expression | undefined {
  // N-ary NOR is the negation of OR
  // NOR(a, b, c, ...) = NOT(OR(a, b, c, ...))
  if (args.length === 0) return ce.True; // NOT(False) = True
  args = absentAsFalse(args, ce);

  // If any argument is True, OR is True, so NOR is False
  for (const arg of args) {
    if (sym(arg) === 'True') return ce.False;
  }

  // Check if all are False
  let allFalse = true;
  for (const arg of args) {
    if (sym(arg) !== 'False') {
      allFalse = false;
      break;
    }
  }

  if (allFalse) return ce.True; // NOT(False) = True

  // `False` operands and repeated operands do not change a disjunction: when
  // one distinct operand is left, `Nor(False, A)` and `Nor(A, A)` are `¬A`.
  const distinct: Expression[] = [];
  for (const arg of args) {
    if (sym(arg) === 'False') continue;
    if (!distinct.some((x) => x.isSame(arg))) distinct.push(arg);
  }
  if (distinct.length === 1) return ce.function('Not', [distinct[0]]);

  return undefined;
}

/**
 * Convert a boolean expression to Negation Normal Form (NNF).
 * In NNF, negations only appear directly before variables (literals).
 * This is a prerequisite for CNF/DNF conversion.
 */
export function toNNF(expr: Expression, ce: ComputeEngine): Expression {
  const op = expr.operator;

  // Base cases
  if (!op) return expr;
  if (sym(expr) === 'True' || sym(expr) === 'False') return expr;

  // Handle Not
  if (op === 'Not') {
    const inner = fnOp1(expr);
    if (!inner) return expr;

    const innerOp = inner.operator;

    // Double negation: ¬¬A → A
    if (innerOp === 'Not') {
      return toNNF(fnOp1(inner)!, ce);
    }

    // De Morgan's law: ¬(A ∧ B) → (¬A ∨ ¬B)
    if (innerOp === 'And') {
      const negatedOps = fnOps(inner)!.map((x) =>
        toNNF(ce._fn('Not', [x]), ce)
      );
      return ce._fn('Or', negatedOps);
    }

    // De Morgan's law: ¬(A ∨ B) → (¬A ∧ ¬B)
    if (innerOp === 'Or') {
      const negatedOps = fnOps(inner)!.map((x) =>
        toNNF(ce._fn('Not', [x]), ce)
      );
      return ce._fn('And', negatedOps);
    }

    // ¬True → False, ¬False → True
    if (sym(inner) === 'True') return ce.False;
    if (sym(inner) === 'False') return ce.True;

    // Negation of implication: ¬(A → B) → (A ∧ ¬B)
    if (innerOp === 'Implies') {
      const a = fnOp1(inner)!;
      const b = fnOp2(inner)!;
      return toNNF(ce._fn('And', [a, ce._fn('Not', [b])]), ce);
    }

    // Negation of equivalence: ¬(A ↔ B) → (A ∧ ¬B) ∨ (¬A ∧ B)
    if (innerOp === 'Equivalent') {
      const a = fnOp1(inner)!;
      const b = fnOp2(inner)!;
      return toNNF(
        ce._fn('Or', [
          ce._fn('And', [a, ce._fn('Not', [b])]),
          ce._fn('And', [ce._fn('Not', [a]), b]),
        ]),
        ce
      );
    }

    // Negation of Xor: ¬(A ⊕ B) ≡ A ↔ B ≡ (A ∧ B) ∨ (¬A ∧ ¬B)
    if (innerOp === 'Xor') {
      const innerOps = fnOps(inner)!;
      if (innerOps.length === 2) {
        const a = innerOps[0];
        const b = innerOps[1];
        return toNNF(
          ce._fn('Or', [
            ce._fn('And', [a, b]),
            ce._fn('And', [ce._fn('Not', [a]), ce._fn('Not', [b])]),
          ]),
          ce
        );
      }
      // For n-ary Xor negation, first convert Xor to binary, then negate
      return toNNF(ce._fn('Not', [toNNF(inner, ce)]), ce);
    }

    // Negation of Nand: ¬NAND(A, B) ≡ A ∧ B
    if (innerOp === 'Nand') {
      return toNNF(ce._fn('And', fnOps(inner)!), ce);
    }

    // Negation of Nor: ¬NOR(A, B) ≡ A ∨ B
    if (innerOp === 'Nor') {
      return toNNF(ce._fn('Or', fnOps(inner)!), ce);
    }

    // Literal: ¬x stays as is
    return expr;
  }

  // Handle Implies: A → B ≡ ¬A ∨ B
  if (op === 'Implies') {
    const a = fnOp1(expr)!;
    const b = fnOp2(expr)!;
    return toNNF(ce._fn('Or', [ce._fn('Not', [a]), b]), ce);
  }

  // Handle Equivalent: A ↔ B ≡ (A → B) ∧ (B → A) ≡ (¬A ∨ B) ∧ (¬B ∨ A)
  if (op === 'Equivalent') {
    const a = fnOp1(expr)!;
    const b = fnOp2(expr)!;
    return toNNF(
      ce._fn('And', [
        ce._fn('Or', [ce._fn('Not', [a]), b]),
        ce._fn('Or', [ce._fn('Not', [b]), a]),
      ]),
      ce
    );
  }

  // Handle Xor: A ⊕ B ≡ (A ∨ B) ∧ (¬A ∨ ¬B)
  // For n-ary Xor, we process pairwise
  if (op === 'Xor') {
    const exprOps = fnOps(expr)!;
    if (exprOps.length === 2) {
      const a = exprOps[0];
      const b = exprOps[1];
      return toNNF(
        ce._fn('And', [
          ce._fn('Or', [a, b]),
          ce._fn('Or', [ce._fn('Not', [a]), ce._fn('Not', [b])]),
        ]),
        ce
      );
    }
    // For n-ary Xor, reduce: Xor(a, b, c) = Xor(Xor(a, b), c)
    if (exprOps.length > 2) {
      const first = ce._fn('Xor', [exprOps[0], exprOps[1]]);
      const rest = exprOps.slice(2);
      return toNNF(ce._fn('Xor', [first, ...rest]), ce);
    }
    if (exprOps.length === 1) return toNNF(exprOps[0], ce);
    return ce.False; // Empty Xor
  }

  // Handle Nand: NAND(A, B) ≡ ¬(A ∧ B) ≡ ¬A ∨ ¬B
  if (op === 'Nand') {
    const exprOps = fnOps(expr)!;
    // NAND(a, b, c, ...) = NOT(AND(a, b, c, ...))
    return toNNF(ce._fn('Not', [ce._fn('And', exprOps)]), ce);
  }

  // Handle Nor: NOR(A, B) ≡ ¬(A ∨ B) ≡ ¬A ∧ ¬B
  if (op === 'Nor') {
    const exprOps = fnOps(expr)!;
    // NOR(a, b, c, ...) = NOT(OR(a, b, c, ...))
    return toNNF(ce._fn('Not', [ce._fn('Or', exprOps)]), ce);
  }

  // Recursively process And/Or
  if (op === 'And' || op === 'Or') {
    const nnfOps = fnOps(expr)!.map((x) => toNNF(x, ce));
    return ce._fn(op, nnfOps);
  }

  return expr;
}

/**
 * Distribute Or over And to get CNF.
 * (A ∧ B) ∨ C → (A ∨ C) ∧ (B ∨ C)
 */
function distributeOrOverAnd(expr: Expression, ce: ComputeEngine): Expression {
  const op = expr.operator;

  if (op !== 'Or') {
    if (op === 'And') {
      return ce._fn(
        'And',
        fnOps(expr)!.map((x) => distributeOrOverAnd(x, ce))
      );
    }
    return expr;
  }

  // Collect all operands, flattening nested Ors
  const orOperands: Expression[] = [];
  for (const operand of fnOps(expr)!) {
    if (operand.operator === 'Or') {
      orOperands.push(...fnOps(operand)!);
    } else {
      orOperands.push(operand);
    }
  }

  // Find an And operand to distribute over
  const andIndex = orOperands.findIndex((x) => x.operator === 'And');
  if (andIndex === -1) {
    // No And to distribute, we're done
    return expr;
  }

  const andExpr = orOperands[andIndex];
  const otherOperands = [
    ...orOperands.slice(0, andIndex),
    ...orOperands.slice(andIndex + 1),
  ];
  const otherOr =
    otherOperands.length === 1 ? otherOperands[0] : ce._fn('Or', otherOperands);

  // Distribute: (A ∧ B) ∨ C → (A ∨ C) ∧ (B ∨ C)
  const distributed = ce._fn(
    'And',
    fnOps(andExpr)!.map((x) => ce._fn('Or', [x, otherOr]))
  );

  // Recursively distribute
  return distributeOrOverAnd(distributed, ce);
}

/**
 * Convert a boolean expression to Conjunctive Normal Form (CNF).
 */
export function toCNF(expr: Expression, ce: ComputeEngine): Expression {
  // First convert to NNF
  const nnf = toNNF(expr, ce);

  // Then distribute Or over And
  const cnf = distributeOrOverAnd(nnf, ce);

  // Simplify the result
  return cnf.simplify();
}

/**
 * Distribute And over Or to get DNF.
 * (A ∨ B) ∧ C → (A ∧ C) ∨ (B ∧ C)
 */
function distributeAndOverOr(expr: Expression, ce: ComputeEngine): Expression {
  const op = expr.operator;

  if (op !== 'And') {
    if (op === 'Or') {
      return ce._fn(
        'Or',
        fnOps(expr)!.map((x) => distributeAndOverOr(x, ce))
      );
    }
    return expr;
  }

  // Collect all operands, flattening nested Ands
  const andOperands: Expression[] = [];
  for (const operand of fnOps(expr)!) {
    if (operand.operator === 'And') {
      andOperands.push(...fnOps(operand)!);
    } else {
      andOperands.push(operand);
    }
  }

  // Find an Or operand to distribute over
  const orIndex = andOperands.findIndex((x) => x.operator === 'Or');
  if (orIndex === -1) {
    // No Or to distribute, we're done
    return expr;
  }

  const orExpr = andOperands[orIndex];
  const otherOperands = [
    ...andOperands.slice(0, orIndex),
    ...andOperands.slice(orIndex + 1),
  ];
  const otherAnd =
    otherOperands.length === 1
      ? otherOperands[0]
      : ce._fn('And', otherOperands);

  // Distribute: (A ∨ B) ∧ C → (A ∧ C) ∨ (B ∧ C)
  const distributed = ce._fn(
    'Or',
    fnOps(orExpr)!.map((x) => ce._fn('And', [x, otherAnd]))
  );

  // Recursively distribute
  return distributeAndOverOr(distributed, ce);
}

/**
 * Convert a boolean expression to Disjunctive Normal Form (DNF).
 */
export function toDNF(expr: Expression, ce: ComputeEngine): Expression {
  // First convert to NNF
  const nnf = toNNF(expr, ce);

  // Then distribute And over Or
  const dnf = distributeAndOverOr(nnf, ce);

  // Simplify the result
  return dnf.simplify();
}

/** The operators that combine truth values into a truth value. */
const CONNECTIVES = [
  'And',
  'Or',
  'Not',
  'Implies',
  'Equivalent',
  'Xor',
  'Nand',
  'Nor',
] as const;

/**
 * The variables of a propositional formula, as a sorted array of unique
 * names, or `undefined` when `expr` is not a propositional formula.
 *
 * A propositional formula is `True`, `False`, a symbol, or a connective
 * (`CONNECTIVES`) applied to propositional formulas. Each of its symbols
 * stands for a truth value, so an analysis can try `True` and `False` for it.
 *
 * Any other operand is not a formula: a comparison (`x > 0`), a quantifier,
 * a function call. Its symbols are not truth values (`x` is a number in
 * `x > 0`), and its truth value is not independent of the other operands
 * (`x > 0` and `x <= 0` are never both true). A truth-table analysis of it
 * would give a wrong answer, so the caller leaves the expression unevaluated.
 */
export function extractVariables(expr: Expression): string[] | undefined {
  const variables = new Set<string>();

  function visit(e: Expression): boolean {
    if (sym(e) === 'True' || sym(e) === 'False') return true;

    if (isSymbol(e) && e.operator === 'Symbol') {
      variables.add(e.symbol);
      return true;
    }

    if (!isFunction(e)) return false;
    if (!CONNECTIVES.some((name) => isLibraryOperator(e, name))) return false;
    return e.ops.every(visit);
  }

  return visit(expr) ? Array.from(variables).sort() : undefined;
}

/**
 * The tables of the variables from `variables[first]` to the last one, over
 * the `2 ** (variables.length - first)` rows that their values make. Each
 * table has `words` elements. In the row `i`, bit `variables.length - 1 - j`
 * of `i` is the value of the variable `j`, so the last variable is the least
 * significant bit of the row number.
 */
function variableColumns(
  variables: ReadonlyArray<string>,
  first: number,
  words: number
): Map<string, Uint32Array> {
  const n = variables.length;
  const rows = 2 ** (n - first);
  const columns = new Map<string, Uint32Array>();
  for (let j = first; j < n; j++) {
    const column = new Uint32Array(words);
    const bit = 1 << (n - 1 - j);
    for (let i = 0; i < rows; i++)
      if (i & bit) column[i >>> 5] |= 1 << (i & 31);
    columns.set(variables[j], column);
  }
  return columns;
}

/**
 * The table of the propositional formula `expr`, for the rows that the
 * tables of its variables (`columns`) describe: bit `i & 31` of the element
 * `i >>> 5` of each table is the value in the row `i`. Each table has `words`
 * elements.
 *
 * The table of each node is computed once, from the tables of its operands,
 * with one bitwise operation for 32 rows.
 *
 * The value of a connective is the value that its `evaluate` handler gives
 * for operands that are `True` or `False`: `Xor` is true for an odd number
 * of true operands, `Nand` and `Nor` negate `And` and `Or`.
 *
 * The result is `undefined` when `expr` is not a formula that
 * `extractVariables()` accepts, when it has a symbol that is not in
 * `columns`, or when a connective does not have the number of operands of
 * its signature.
 *
 * The function throws a `CancellationError` when the time limit or the step
 * budget of the engine is spent.
 */
export class Proposition {
  constructor(
    readonly operator: string,
    readonly ops: readonly (Proposition | boolean)[] = [],
    readonly name?: string
  ) {}
}

type Formula = Expression | Proposition | boolean;

function formulaTable(
  expr: Formula,
  columns: ReadonlyMap<string, Uint32Array>,
  words: number
): Uint32Array | undefined {
  const allTrue = new Uint32Array(words).fill(0xffffffff);
  const allFalse = new Uint32Array(words);

  // The tables of the constants and of the variables are shared: a table
  // that `visit()` returns is never changed in place.
  function visit(e: Formula): Uint32Array | undefined {
    if (typeof e === 'boolean') return e ? allTrue : allFalse;
    if (e instanceof Proposition) {
      if (e.name !== undefined) return columns.get(e.name);
      if (!CONNECTIVES.some((c) => c === e.operator)) return undefined;
    } else {
      const name = sym(e);
      if (name === 'True') return allTrue;
      if (name === 'False') return allFalse;
      if (isSymbol(e)) return columns.get(e.symbol);
      if (!isFunction(e) || !CONNECTIVES.some((c) => isLibraryOperator(e, c)))
        return undefined;
      checkDeadlineEvery(e.engine._deadlineFrame, 0xff);
    }
    const operator = e.operator;

    const tables: Uint32Array[] = [];
    for (const op of e.ops) {
      const table = visit(op);
      if (table === undefined) return undefined;
      tables.push(table);
    }
    const arity =
      operator === 'Not'
        ? 1
        : operator === 'Implies' || operator === 'Equivalent'
          ? 2
          : undefined;
    if (arity === undefined ? tables.length === 0 : tables.length !== arity)
      return undefined;

    const result = Uint32Array.from(tables[0]);
    if (operator === 'Not') {
      for (let w = 0; w < words; w++) result[w] = ~result[w];
    } else if (operator === 'Implies') {
      for (let w = 0; w < words; w++) result[w] = ~result[w] | tables[1][w];
    } else if (operator === 'Equivalent') {
      for (let w = 0; w < words; w++) result[w] = ~(result[w] ^ tables[1][w]);
    } else {
      for (let k = 1; k < tables.length; k++) {
        const table = tables[k];
        if (operator === 'And' || operator === 'Nand')
          for (let w = 0; w < words; w++) result[w] &= table[w];
        else if (operator === 'Or' || operator === 'Nor')
          for (let w = 0; w < words; w++) result[w] |= table[w];
        else for (let w = 0; w < words; w++) result[w] ^= table[w];
      }
      if (operator === 'Nand' || operator === 'Nor')
        for (let w = 0; w < words; w++) result[w] = ~result[w];
    }
    return result;
  }

  return visit(expr);
}

/**
 * The truth table of the propositional formula `expr` over `variables`, as a
 * bit set. In the row `i`, bit `variables.length - 1 - j` of `i` is the value
 * of the variable `j`: the first variable is the most significant bit of the
 * row number. Bit `i & 31` of the element `i >>> 5` is set when the formula
 * is true in that row. The bits of the rows from `2 ** variables.length` up
 * have no meaning.
 *
 * The table costs the size of the formula times one bitwise operation for
 * 32 rows (`formulaTable()`). A table made by a substitution of `True` and
 * `False` and an evaluation of the formula for each row costs the size of
 * the formula times an evaluation for each row.
 *
 * A row number is used as a 32-bit integer, and each table has
 * `2 ** variables.length` bits, so the caller bounds the number of
 * variables (at most 30).
 *
 * The result is `undefined` when `formulaTable()` has no table for `expr`:
 * it is not a formula that `extractVariables()` accepts, it has a symbol
 * that is not in `variables`, or a connective does not have the number of
 * operands of its signature.
 *
 * The function throws a `CancellationError` when the time limit or the step
 * budget of the engine is spent.
 */
export function truthTableBits(
  expr: Formula,
  variables: ReadonlyArray<string>
): Uint32Array | undefined {
  const words = Math.max(1, (2 ** variables.length) >>> 5);
  return formulaTable(expr, variableColumns(variables, 0, words), words);
}

/**
 * The number of variables that change inside a block of rows of
 * `hasTruthTableRow()`. A block has `2 ** 15` rows, so the table of a node
 * for one block has 4 KB.
 */
const BLOCK_VARIABLES = 15;

/**
 * Does the propositional formula `expr` have the value `value` in a row of
 * its truth table over `variables`? The formula can be true when it has a
 * row with the value `true`, and it is always true when it has no row with
 * the value `false`.
 *
 * The table is computed in blocks of `2 ** BLOCK_VARIABLES` rows, and the
 * function stops at the first block that has such a row. So the memory for
 * the table of a node does not grow with the number of variables, as it
 * does for `truthTableBits()`. In a block, the last `BLOCK_VARIABLES`
 * variables take every combination of values, and each of the other
 * variables has one value, which the number of the block gives.
 *
 * The time is the size of the formula times `2 ** variables.length / 32`
 * bitwise operations, so the caller bounds the number of variables.
 *
 * The result is `undefined` when `formulaTable()` has no table for `expr`,
 * as for `truthTableBits()`.
 *
 * The function throws a `CancellationError` when the time limit or the step
 * budget of the engine is spent.
 */
export function hasTruthTableRow(
  expr: Formula,
  variables: ReadonlyArray<string>,
  value: boolean
): boolean | undefined {
  // The first `outer` variables have one value in a block.
  const outer = Math.max(0, variables.length - BLOCK_VARIABLES);
  const blockRows = 2 ** (variables.length - outer);
  const words = Math.max(1, blockRows >>> 5);
  // A block of fewer than 32 rows uses a part of one element.
  const usedBits = blockRows < 32 ? 2 ** blockRows - 1 : 0xffffffff;

  const columns = variableColumns(variables, outer, words);
  const allTrue = new Uint32Array(words).fill(0xffffffff);
  const allFalse = new Uint32Array(words);
  for (let block = 0; block < 2 ** outer; block++) {
    for (let j = 0; j < outer; j++)
      columns.set(
        variables[j],
        (block >>> (outer - 1 - j)) & 1 ? allTrue : allFalse
      );
    const table = formulaTable(expr, columns, words);
    if (table === undefined) return undefined;
    for (let w = 0; w < words; w++)
      if (((value ? table[w] : ~table[w]) & usedBits) !== 0) return true;
  }
  return false;
}
