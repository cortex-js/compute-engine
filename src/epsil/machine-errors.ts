import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
import { initializer, type MachineFacts } from './machine-facts.js';
import { mathHeads } from './machine-math.js';
import { isMachineService } from './machine-services.js';

/** The library functions whose compiled form returns an error value. Every
 * other function of the runtime throws. */
export const errorSources = new Set(['RuntimeError', 'NumberFrom']);

/** The operations of the runtime that throw for an operand that is an error,
 * so a call needs no test. `Implies`, `Nand` and `Nor` are here because another
 * operand can decide their value: the error is not always the value. */
const throwing = new Set([
  ...['Less', 'LessEqual', 'Greater', 'GreaterEqual'],
  ...['ApproxEqual', 'NotApproxEqual', 'AddTo', 'Range'],
  ...['Implies', 'Nand', 'Nor'],
  ...mathHeads,
]);

/** The result is never an error value, but it can hold an operand that is
 * one. */
const containers = new Set([
  ...['List', 'Tuple', 'Dictionary', 'KeyValuePair', 'Function'],
  ...['Set', 'Join', 'Union', 'Timing'],
]);

/** The operand of a call that becomes an element of the result, by position.
 * An error there does not make the call an error. */
const elementOperands: ReadonlyMap<string, number> = new Map([
  ['Append', 1],
  ['Insert', 2],
  ['Repeat', 0],
  ['ReplaceAt', 2],
]);

/** Calls that are not a function of the runtime, or that the lowering gives a
 * form of their own, and whose value is the first operand that is an error. */
const absorbing = new Set([
  ...['Print', 'Equal', 'NotEqual', 'Not', 'Quantity', 'Element'],
  ...['Field', 'MemberCall', 'Apply', 'Pipe'],
]);

/** Functions of the runtime that read an operand as written, or for which an
 * error is a value like another. */
const observing = new Set(['IsError', 'ND', 'NIntegrate']);

/** Tests for which an error is a value like another. */
const typeTests = new Set(['IsError', 'MatchesType', 'Conforms', 'Subtype']);

/** The functions of the runtime whose result can be an element of a collection
 * or the result of a callback. The result of the others is an error only when
 * an operand is one. */
const selecting = new Set([
  ...['At', 'First', 'Last', 'Second', 'Find', 'Max', 'Min', 'MaxBy', 'MinBy'],
  ...['Sum', 'Product', 'Mean', 'Median', 'Mode', 'Reduce', 'Fold'],
  ...['Counts', 'CountIf', 'GroupBy', 'Partition', 'AssertPresent', 'N'],
  'RandomChoice',
]);

/** The expressions of a structured program that can have an error value. */
export type MachineErrors = {
  /** Whether the value of `n` can be an error. A statement with such a value
   * ends the body of its function. */
  canBeError: (n: Node) => boolean;
  /** The operands of the call `n` to test: when one is an error, the first is
   * the value of the call, which does not run. */
  tested: (n: Node) => readonly Node[];
  /** The program can retain an error in a slot, container or callback. */
  storesErrors: boolean;
  /** The expression can give a whole error or a value with a failed part. */
  canHoldError: (n: Node) => boolean;
  /** Whether a function of the runtime can call the function literal, or the
   * name of a library function, `n` with an argument that is an error. */
  receivesError: (n: Node) => boolean;
};

/** The operands of a call whose value the call reads. The others are names:
 * the field of an object, a unit. */
export function valueOperands(n: Node): readonly Node[] {
  const args = operands(n);
  switch (operator(n)) {
    case 'Field':
    case 'Pipe':
    case 'Quantity':
    case 'UnitConvert':
      return args.slice(0, 1);
    case 'MemberCall':
      return [args[0], ...args.slice(2)];
  }
  return args;
}

/** The analysis follows the calls and the branches. When the program keeps an
 * error value in a collection, or a callback gives one, an element, the
 * argument of a callback and the result of an unknown function can also be an
 * error. A parameter is never one: a call tests its arguments, and a callback
 * its parameters. */
export function machineErrors(
  statements: readonly Node[],
  facts: MachineFacts,
  bindings: readonly { kind: string; mutable: boolean }[],
  layouts: ReadonlyMap<string, unknown>
): MachineErrors {
  const { references } = facts;
  const definitions = new Map<number, Node[]>();
  // The function literal of each definition, with the index of its name.
  const defined = new Map<Node, number>();
  // A declaration or a parameter check rejects a whole error before the
  // body's next statement. A later assignment can store one in a capture.
  const checked = new Set<number>();
  const nodes: Node[] = [];
  const reassigned = new Set<number>();
  const markTarget = (target: Node) => {
    if (operator(target) === 'Tuple') operands(target).forEach(markTarget);
    else {
      const index = references.get(target);
      if (index !== undefined && symbol(target)) reassigned.add(index);
    }
  };
  // Functions of the program that an expression reads as a value.
  const values = new Set<number>();
  let found = false;
  function collect(n: Node) {
    nodes.push(n);
    const args = operands(n);
    const index = references.get(args[0]);
    const head = operator(n);
    if (errorSources.has(head || (symbol(n) ?? ''))) found = true;
    if (index !== undefined && head === 'DefineFunction') {
      const bodies = definitions.get(index) ?? [];
      bodies.push(operands(args[1])[0]);
      definitions.set(index, bodies);
      defined.set(args[1], index);
    } else if (index !== undefined && head === 'Declare') checked.add(index);
    else if (index !== undefined && head === 'Element') {
      // The elements of a range are numbers.
      if (operator(args[1]) === 'Range') checked.add(index);
    } else if (head === 'Assign' || head === 'AddTo') markTarget(args[0]);
    if (head === 'Function')
      for (const p of args.slice(1)) {
        const name = parameterName(p);
        const local = name === undefined ? undefined : references.get(name);
        if (local !== undefined) checked.add(local);
      }
    const names = head === 'DefineFunction' ? args.slice(1) : args;
    for (const x of names) {
      const target = references.get(x);
      if (target !== undefined && symbol(x)) values.add(target);
    }
    args.forEach(collect);
  }
  statements.forEach(collect);
  if (!found)
    return {
      canBeError: () => false,
      tested: () => [],
      storesErrors: false,
      canHoldError: () => false,
      receivesError: () => false,
    };

  const isUser = (index: number | undefined): index is number =>
    index !== undefined && bindings[index].kind !== 'library';

  // Follow values from an error source to the places that can store them.
  // An unrelated failing expression does not change a counter, a literal
  // list or the result of a function that never reads it.
  const slots = new Set<number>();
  const mutated = new Set<number>();
  const tainted = new Set<Node>();
  function canHold(n: Node): boolean {
    if (tainted.has(n)) return true;
    const head = operator(n);
    if (typeTests.has(head)) return false;
    const id = references.get(n);
    const yes =
      errorSources.has(head || (symbol(n) ?? '')) ||
      (id !== undefined && (slots.has(id) || mutated.has(id))) ||
      operands(n).some(canHold);
    if (yes) tainted.add(n);
    return yes;
  }
  function mark(n: Node) {
    if (operator(n) === 'Tuple') return operands(n).forEach(mark);
    const id = references.get(n);
    if (id !== undefined) slots.add(id);
  }
  // A write through a mutable receiver can also be observed through an
  // alias. Follow the receiver back through bindings and call arguments.
  function markReceiver(n: Node) {
    const id = references.get(n);
    if (id !== undefined && isUser(id)) mutated.add(id);
    if (['At', 'Field', 'ReplaceAt'].includes(operator(n)))
      markReceiver(operands(n)[0]);
    else if (
      (id !== undefined && isUser(id)) ||
      ['List', 'Tuple', 'Dictionary', 'KeyValuePair', 'NamedArgument'].includes(
        operator(n)
      )
    )
      operands(n).forEach(markReceiver);
  }
  const formals = new Map([...defined].map(([fn, index]) => [index, fn]));
  function markParameters(fn: Node) {
    for (const p of operands(fn).slice(1)) {
      const name = parameterName(p);
      if (name !== undefined) mark(name);
    }
  }
  for (let size = -1; size !== slots.size + mutated.size;) {
    size = slots.size + mutated.size;
    for (const n of nodes) {
      const [target, rhs] = operands(n);
      const index = references.get(n);
      switch (operator(n)) {
        case 'Declare': {
          const value = initializer(n);
          if (value !== undefined) {
            if (canHold(value)) mark(target);
            if (mutated.has(references.get(target)!)) markReceiver(value);
          }
          break;
        }
        case 'DefineFunction':
          if (canHold(rhs)) mark(target);
          break;
        case 'AddTo':
        case 'Assign':
          if (canHold(rhs)) {
            mark(target);
            if (['Field', 'At'].includes(operator(target)))
              markReceiver(target);
            if (operator(rhs) === 'ReplaceAt' && canHold(operands(rhs).at(-1)!))
              markReceiver(target);
          }
          break;
        default: {
          const args = operands(n);
          const fn = index === undefined ? undefined : formals.get(index);
          if (fn) {
            const params = operands(fn).slice(1);
            if (
              params.some((p) => operator(p) === 'Spread') ||
              args.some((a) =>
                ['Spread', 'NamedArgument'].includes(operator(a))
              )
            )
              markParameters(fn);
            else
              args.forEach((a, i) => {
                const name = params[i] && parameterName(params[i]);
                if (name && canHold(a)) mark(name);
                if (name && mutated.has(references.get(name)!)) markReceiver(a);
              });
          }
          if (!args.some(canHold)) break;
          // A higher-order call can pass a failed part to its callback.
          for (const a of args) {
            const callback = formals.get(references.get(a)!);
            if (callback) markParameters(callback);
            if (operator(a) === 'Function') markParameters(a);
          }
          if (operator(n) === 'Apply')
            for (const [fn, id] of defined)
              if (values.has(id)) markParameters(fn);
        }
      }
    }
  }
  for (const index of reassigned) if (slots.has(index)) checked.delete(index);

  /** Whether the value of the call `n` is its first operand that is an
   * error. */
  function absorbs(n: Node): boolean {
    const head = operator(n);
    if (!head) return false;
    if (layouts.has(head) || isUser(references.get(n))) return true;
    // `x |> isError` tells whether `x` is an error, but the value of
    // `x |> isError(_)` is the error.
    if (head === 'Pipe') return symbol(operands(n)[1]) !== 'IsError';
    // The operand of a bounded reduction is a formula.
    if (head === 'Sum' || head === 'Product') return operands(n).length === 1;
    return absorbing.has(head) || absorbsAsValue(head);
  }
  const absorbsAsValue = (head: string) =>
    isMachineService(head) &&
    !throwing.has(head) &&
    !containers.has(head) &&
    !observing.has(head);

  function analyze(stored: boolean) {
    const failing = new Set<number>();

    /** The operands of a call that make its value an error. */
    function failures(n: Node): Node[] {
      if (!absorbs(n)) return [];
      const element = isUser(references.get(n))
        ? undefined
        : elementOperands.get(operator(n));
      return valueOperands(n).filter((x, i) => {
        if (i === element) return false;
        const value = operator(x) === 'NamedArgument' ? operands(x)[1] : x;
        return fails(value);
      });
    }

    function fails(n: Node): boolean {
      const head = operator(n);
      const args = operands(n);
      const index = references.get(n);
      if (!head) {
        if (symbol(n) === '_') return stored;
        return (
          stored &&
          isUser(index) &&
          !checked.has(index) &&
          !definitions.has(index)
        );
      }
      if (failures(n).length) return true;
      if (layouts.has(head)) return false;
      if (isUser(index)) {
        if (!definitions.has(index)) return stored;
        return failing.has(index) || (stored && bindings[index].mutable);
      }
      if (errorSources.has(head)) return true;
      if (head === 'AddTo') return canHold(args[1]) || fails(args[0]);
      if (throwing.has(head) || containers.has(head)) return false;
      switch (head) {
        case 'Print':
        case 'Quantity':
          return false;
        case 'And':
        case 'Or':
        case 'Block':
          return args.some(fails);
        case 'Typed':
          return fails(args[0]);
        case 'Loop':
        case 'ParallelLoop':
          return fails(args[0]) || args.slice(1).some(failingDomain);
        case 'Comprehension':
        case 'ParallelComprehension':
          return args.slice(1).some(failingDomain);
        case 'If':
          return args.some(fails);
        case 'Match':
          return args.slice(1).some((c) => fails(operands(c).at(-1)!));
        case 'Coalesce':
          return args.some(fails);
        case 'Declare': {
          const value = initializer(n);
          return value !== undefined && canHold(value);
        }
        case 'Assign': {
          const value = operands(args[1]);
          if (operator(args[0]) === 'Tuple')
            return stored || fails(args[1]) || value.some(fails);
          // `xs[i] = v` is the assignment of a copy of `xs`.
          if (operator(args[1]) === 'ReplaceAt')
            return value.slice(1).some(canHold);
          if (operator(args[0]) === 'At')
            return canHold(args[1]) || operands(args[0]).slice(1).some(fails);
          return canHold(args[1]);
        }
        case 'Break':
        case 'Continue':
        case 'DefineFunction':
        case 'DeclareType':
        case 'DeclareSumType':
        case 'DeclareProtocol':
        case 'DeclareConformance':
          return false;
      }
      // With one operand, `count` is the length.
      if (head === 'Count') return stored && args.length > 1;
      return (
        stored &&
        !typeTests.has(head) &&
        (selecting.has(head) || !isMachineService(head))
      );
    }

    /** Whether the domain of the clause `x in domain` can be an error. */
    const failingDomain = (clause: Node): boolean => {
      const domain = operands(clause)[1];
      return domain !== undefined && fails(domain);
    };

    for (let size = -1; size !== failing.size;) {
      size = failing.size;
      for (const [index, bodies] of definitions)
        if (bodies.some(fails)) failing.add(index);
    }

    /** Whether an error value can get into a collection or a callback. */
    function keeps(n: Node): boolean {
      const head = operator(n);
      const args = operands(n);
      const index = references.get(n);
      if (!head)
        return errorSources.has(symbol(n) ?? '') || failing.has(index!);
      switch (head) {
        case 'DefineFunction': {
          const [body, ...parameters] = operands(args[1]);
          return keeps(body) || parameters.some(keeps);
        }
        case 'Declare': {
          const value = initializer(n);
          return value !== undefined && keeps(value);
        }
        case 'Match':
          return fails(args[0]) || args.some(keeps);
        case 'Assign':
          return fails(args[1]) || args.some(keeps);
        case 'Block':
        case 'Typed':
        case 'Loop':
        case 'ParallelLoop':
        case 'If':
        case 'And':
        case 'Or':
        case 'MatchCase':
        case 'Coalesce':
          return args.some(keeps);
      }
      if (args.some(keeps)) return true;
      if (typeTests.has(head)) return false;
      if (absorbs(n)) {
        const tested = failures(n);
        return args.some((x) => fails(x) && !tested.includes(x));
      }
      return !throwing.has(head) && args.some(fails);
    }
    return { fails, failures, keeps };
  }

  const direct = analyze(false);
  const stored = statements.some(direct.keeps);
  const { fails, failures } = stored ? analyze(true) : direct;
  return {
    canBeError: fails,
    storesErrors: stored,
    canHoldError: canHold,
    // A comparison chain tests each term when it computes it.
    tested: (n) =>
      ['Equal', 'NotEqual'].includes(operator(n)) && operands(n).length > 2
        ? []
        : failures(n),
    receivesError(n) {
      if (!stored) return false;
      const name = symbol(n);
      if (name) return !isUser(references.get(n)) && absorbsAsValue(name);
      const index = defined.get(n);
      return index === undefined || values.has(index);
    },
  };
}

/** The name of a parameter that receives its whole argument. */
export function parameterName(p: Node): Node | undefined {
  if (symbol(p)) return p;
  return ['Typed', 'Optional'].includes(operator(p))
    ? parameterName(operands(p)[0])
    : undefined;
}
