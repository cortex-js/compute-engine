/** Value facts for diagnostics only. Canonicalization owns bindings and types. */
import type { ComputeEngine, Expression } from '../compute-engine.js';
import { activeQuotationOperands } from '../compute-engine/boxed-expression/quotation-operands.js';
import type {
  BoxedOperatorDefinition,
  BoxedValueDefinition,
} from '../compute-engine/types-definitions.js';
import type { Type } from '../common/type/types.js';
import { referenceKey } from '../common/type/reference.js';
import { isSubtype, provablyDisjoint } from '../common/type/subtype.js';
import {
  isNominalType,
  resolveTypeAlias,
  unionMembers,
} from '../common/type/utils.js';
import {
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
  readBinding,
  resolvedValueDefinition,
} from '../compute-engine/boxed-expression/type-guards.js';
import { isValueDef } from '../compute-engine/boxed-expression/definition-guards.js';
import {
  operatorThreadableGate,
  threadableGate,
  validatedLiteralApplicationOperands,
} from '../compute-engine/boxed-expression/box.js';
import { overloadArms } from '../compute-engine/boxed-expression/overload.js';
import { validateArguments } from '../compute-engine/boxed-expression/validate.js';
import {
  normalizeNamedArguments,
  splitNamedArguments,
  hasNamedArguments,
} from '../compute-engine/boxed-expression/named-arguments.js';
import { storeAdmission } from '../compute-engine/boxed-expression/effects-inference.js';
import { programStatementWrites } from '../compute-engine/library/control-structures.js';
import type { ErrorFrameRef } from './error-location.js';
import { typeErrorExpectedType } from '../compute-engine/engine-validation-entrypoints.js';

type FlowError = { error: Expression; frame: ErrorFrameRef };

/** A store, an argument or a result must have the declared nominal identity
 * even when the two types have overlapping representations: a value of a
 * nominal type is not a value of another nominal type, and is not a value of
 * a type that is not nominal unless that type admits every value (`value`)
 * or the nominal type is a subtype of it (`taggedValueConforms()` in
 * `library/core.ts`, the check of the run). With `type meters = real`,
 * `meters` is disjoint from `real` here. Only the members of the two types
 * are compared, not the elements of a collection: aliases (including sums)
 * and collections such as two list types that share the empty list still
 * need the overlap test. */
export function disjointForAssignment(actual: Type, expected: Type): boolean {
  const actualMembers = unionMembers(actual).map((a) => resolveTypeAlias(a));
  if (!actualMembers.some(isNominalType))
    return provablyDisjoint(actual, expected);
  const expectedMembers = unionMembers(expected).map((e) =>
    resolveTypeAlias(e)
  );
  return actualMembers.every((a) =>
    expectedMembers.every((e) => {
      if (!isNominalType(a)) return provablyDisjoint(a, e);
      if (isNominalType(e))
        return referenceKey(a) !== referenceKey(e) || provablyDisjoint(a, e);
      return !isSubtype(a, e) && !isSubtype('value', e);
    })
  );
}

/** Whether `type` has no value of the type that the `incompatible-type`
 * error `error` expected: the type that `ce.typeError()` recorded, or else
 * the expected text of the error. A text that names the module of a type
 * (`Point (/b.epsil)`, `distinctRecordTexts()`) does not parse back, and is
 * not known to be disjoint: the error is then dropped, not reported for a
 * value that can fit. */
function disjointFromExpected(
  type: Expression['type'],
  error: Expression,
  text: string
): boolean {
  const expected = typeErrorExpectedType(error);
  if (expected !== undefined) return disjointForAssignment(type.type, expected);
  try {
    return type.isDisjointFrom(text);
  } catch {
    return false;
  }
}

export function diagnosticFlow(ce: ComputeEngine, program: Expression) {
  const facts = new Map<BoxedValueDefinition, Expression>();
  const literalTargets = new WeakSet<Expression>();
  const literalData = (x: Expression): boolean =>
    isNumber(x) ||
    isString(x) ||
    (isFunction(x, 'List') && x.ops.every(literalData));
  const written = new Set<BoxedValueDefinition>();
  const uncertainCallees = new Set<BoxedOperatorDefinition>();
  const suppressed = new WeakSet<Expression>();
  let initialMutableFacts = true;
  const bindingFact = (
    binding: BoxedValueDefinition
  ): Expression | undefined => {
    const known = facts.get(binding);
    if (known !== undefined) return known;
    if (!binding.isConstant && (!initialMutableFacts || written.has(binding)))
      return undefined;
    const value = binding.value;
    return value !== undefined &&
      (isNumber(value) || isString(value) || isFunction(value, 'Function'))
      ? value
      : undefined;
  };
  const errors = new Map<Expression, FlowError[]>();
  const evidence = new Map<
    Expression,
    ReadonlyMap<BoxedValueDefinition, Type>
  >();
  const callableTypes = new WeakMap<Expression, Type>();
  let currentEvidence = new Map<BoxedValueDefinition, Type>();
  const loseMutable = (): void => {
    initialMutableFacts = false;
    for (const binding of facts.keys())
      if (!binding.isConstant) facts.delete(binding);
  };
  const fact = (value: Expression): Expression | undefined => {
    if (isSymbol(value)) {
      const binding = resolvedValueDefinition(value);
      const known = binding === undefined ? undefined : bindingFact(binding);
      if (binding !== undefined && known !== undefined)
        currentEvidence.set(binding, known._literalType ?? known.type.type);
      return known;
    }
    if (isNumber(value) || isString(value) || isFunction(value, 'Function'))
      return value;
    if (
      (isFunction(value, 'Tuple') || isFunction(value, 'List')) &&
      value.ops.every((op) => fact(op) === op)
    )
      return value;
    return undefined;
  };
  const writtenValue = (statement: Expression): Expression | undefined => {
    if (isFunction(statement, 'Assign')) return statement.op2;
    if (!isFunction(statement, 'Declare')) return undefined;
    const last = statement.ops[statement.ops.length - 1];
    return isDictionary(last) ? last.get('value') : statement.ops[2];
  };
  const visit = (node: Expression, output: FlowError[]): void => {
    if (!isFunction(node) || node.operator === 'Error') return;
    // Quoted syntax cannot change a binding, but an active escape can.
    if (activeQuotationOperands(node) !== undefined) {
      if (node.effects === 'any' || node.effects?.includes('scope'))
        loseMutable();
      return;
    }
    if (node.operator === 'Function') {
      // A mutable value can change before this body is called. Its present
      // value is not the function body's permanent callable contract.
      const saved = new Map(facts);
      const savedInitial = initialMutableFacts;
      loseMutable();
      visit(node.op1, output);
      facts.clear();
      for (const [key, value] of saved) facts.set(key, value);
      initialMutableFacts = savedInitial;
      return;
    }
    if (
      [
        'Block',
        'If',
        'Which',
        'Match',
        'Loop',
        'ParallelLoop',
        'Comprehension',
      ].includes(node.operator)
    ) {
      loseMutable();
      for (const op of node.ops) visit(op, output);
      loseMutable();
      return;
    }
    for (const op of node.ops) visit(op, output);
    // A global operator assignment is not replayed by this analysis. Its
    // old call interface cannot diagnose a later use of the replaced value.
    if (
      node.operatorDefinition !== undefined &&
      uncertainCallees.has(node.operatorDefinition)
    ) {
      for (const error of node.errors) suppressed.add(error);
      loseMutable();
      return;
    }
    if (!node.isValid) return;
    const binding = readBinding(node);
    const literal =
      binding !== undefined && isValueDef(binding)
        ? bindingFact(binding.value)
        : undefined;
    let args = node.ops.map((op) => fact(op) ?? op);
    if (
      literal !== undefined &&
      isFunction(literal, 'Function') &&
      hasNamedArguments(args)
    ) {
      const split = splitNamedArguments(args);
      const normalized = normalizeNamedArguments(ce, split, literal.type.type);
      if (normalized.kind === 'ok')
        args = normalized.ops.map((op) => ce.box(op));
      else if (normalized.kind === 'error') {
        normalized.ops
          .map((op) => ce.box(op))
          .forEach((error, i) => {
            if (isFunction(error, 'Error'))
              output.push({
                error,
                frame: { name: node.operator, index: i + 1 },
              });
          });
        return;
      } else return;
    }
    const hasArgumentFacts = args.some((op, i) => op !== node.ops[i]);
    let invalid: readonly Expression[] | null | undefined;
    if (literal !== undefined && isFunction(literal, 'Function'))
      invalid = validatedLiteralApplicationOperands(ce, literal, args, true);
    else if (node.operatorDefinition !== undefined) {
      const definition = node.operatorDefinition;
      invalid = validateArguments(
        ce,
        args,
        definition.signature.type,
        definition.lazy,
        // The positions that boxing maps, so that a list at a parameter
        // declared `broadcastable<T>` is mapped here too
        // (`quantile(a, [0.5, 0.9])`).
        operatorThreadableGate(definition),
        undefined,
        {
          noInference: true,
          diagnostic: true,
          operatorName: node.operator,
          operatorDefinition: definition,
          userFunction: definition.isUserFunctionDefinition,
          refusesAbsentAt: (i) => definition.refusesAbsentOperandAt(i),
        }
      );
    } else if (binding !== undefined && isValueDef(binding)) {
      const signature = binding.value.type.type;
      if (
        typeof signature !== 'string' &&
        (signature.kind === 'signature' ||
          overloadArms(signature) !== undefined)
      )
        invalid = validateArguments(
          ce,
          args,
          signature,
          undefined,
          threadableGate(signature, false),
          undefined,
          {
            noInference: true,
            diagnostic: true,
            operatorName: node.operator,
            userFunction: true,
          }
        );
    }
    invalid?.forEach((error, i) => {
      if (isFunction(error, 'Error') && error !== args[i]) {
        const original = node.ops[i];
        const originalBinding = isSymbol(original)
          ? resolvedValueDefinition(original)
          : undefined;
        const code = error.op1;
        const kind = isString(code)
          ? code.string
          : isFunction(code, 'ErrorCode') && isString(code.op1)
            ? code.op1.string
            : undefined;
        // Without value evidence, retain only the existing validator's
        // structural arity refusals, not a projected type refinement.
        if (
          literal === undefined &&
          !hasArgumentFacts &&
          kind !== 'missing-argument' &&
          kind !== 'unexpected-argument'
        )
          return;
        // An invalidated write gives no literal proof. Keep disjoint-type
        // refusals, but do not turn an overlapping contract into a fact.
        if (
          originalBinding !== undefined &&
          written.has(originalBinding) &&
          bindingFact(originalBinding) === undefined &&
          isFunction(code, 'ErrorCode') &&
          isString(code.op1) &&
          code.op1.string === 'incompatible-type' &&
          isString(code.op2) &&
          !disjointFromExpected(original.type, error, code.op2.string)
        )
          return;
        const operands = [...error.ops];
        if (isSymbol(original) && operands.length > 1) operands[1] = original;
        const reported = ce._fn('Error', operands, {
          metadata: { sourceOffsets: original?.sourceOffsets },
        });
        if (literal !== undefined)
          callableTypes.set(reported, literal.type.type);
        output.push({
          error: reported,
          frame: { name: node.operator, index: i + 1 },
        });
      }
    });
    if (node.effects === 'any' || node.effects?.includes('scope'))
      loseMutable();
  };
  if (isFunction(program))
    for (const statement of program.ops) {
      const output: FlowError[] = [];
      currentEvidence = new Map();
      const value = writtenValue(statement);
      // A rule stage on a name requests its value. Only a fact still
      // valid at this statement can prove that the pattern cannot occur.
      if (
        isFunction(statement, 'ReplaceAll') &&
        isFunction(statement.op1, 'Evaluate') &&
        isSymbol(statement.op1.op1)
      ) {
        const binding = resolvedValueDefinition(statement.op1.op1);
        const known = binding && facts.get(binding);
        if (known && literalData(known)) literalTargets.add(statement);
      }
      if (value !== undefined) visit(value, output);
      else visit(statement, output);
      if (statement.isValid && value !== undefined) {
        const tupleTarget =
          isFunction(statement) && isFunction(statement.op1, 'Tuple');
        const next = tupleTarget ? undefined : fact(value);
        const declaration = isFunction(statement, 'Declare');
        for (const [name, definition] of programStatementWrites(statement)) {
          if (!isValueDef(definition)) {
            if (!declaration) uncertainCallees.add(definition.operator);
            continue;
          }
          const binding = definition.value;
          // A tuple write can partly succeed before refusing another leaf.
          // Discard all leaf facts without reproducing tuple assignment here.
          if (tupleTarget) {
            written.add(binding);
            facts.delete(binding);
            continue;
          }
          if (!declaration && binding.isConstant) continue;
          const admission = storeAdmission(
            ce,
            value,
            binding.type,
            binding.effectsDeclared,
            name
          );
          if (admission === 'refuse') continue;
          written.add(binding);
          if (next !== undefined && admission === 'match')
            facts.set(binding, next);
          else facts.delete(binding);
        }
      }
      if (output.length > 0) {
        errors.set(statement, output);
        evidence.set(statement, currentEvidence);
      }
    }
  return {
    hasLiteralTarget: (statement: Expression) => literalTargets.has(statement),
    get: (statement: Expression) => errors.get(statement),
    suppresses: (error: Expression) => suppressed.has(error),
    calleeType: (error: Expression | undefined) =>
      error === undefined ? undefined : callableTypes.get(error),
    evidenceAt: (statement: Expression, binding: BoxedValueDefinition) =>
      evidence.get(statement)?.get(binding),
  };
}
