/** The time at which the elements of a lazy view are computed. The interpreter
 * keeps the result of `map`, `filter` or a comprehension as a view, and
 * computes its elements when they are read: after the other operands of a list
 * or a call, and never when nothing reads them. The compiled program computes
 * each view at once. The two agree unless an element changes a variable (or
 * prints, or draws a seeded random number) that something else reads or
 * changes in the meantime. Such a program does not compile. */
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import {
  CALLBACK_POSITION,
  merge,
  NOTHING,
  RANDOM,
  type MachineEffects,
  type Touch,
} from './machine-effects.js';
import { errorSources, type MachineErrors } from './machine-errors.js';
import { initializer, type MachineFacts } from './machine-facts.js';
import { mathHeads } from './machine-math.js';
import { UnsupportedProgram } from './machine-patterns.js';
import type { MachinePipes } from './machine-pipes.js';
import type { EpsilSiteBinding } from './program-sites.js';

/** A call, with the piped value in the place where the call receives it.
 * `callees` are the functions of the program that it can run, or undefined
 * when they are not known. */
type Call =
  | { kind: 'library'; head: string; args: readonly Node[] }
  | { kind: 'program'; callees?: readonly Node[]; args: readonly Node[] };

type Plan = {
  statements: readonly Node[];
  facts: MachineFacts;
  bindings: readonly (EpsilSiteBinding & { mutable: boolean; owner: Node })[];
  layouts: ReadonlyMap<string, unknown>;
  pipes: MachinePipes;
  /** What each call of its function gives to a parameter. */
  received: (index: number) => { node: Node }[] | undefined;
  effects: MachineEffects;
  /** Which expressions and arguments can be an error. */
  errors: MachineErrors;
};

/** What a value leaves to compute: the expressions that are computed for the
 * elements of its views, and the parameters that the value can hold. */
type Rest = { parts: Set<Node>; params: Set<number> };

const NO_REST: Rest = { parts: new Set(), params: new Set() };

/** Add `more` to `rest`, and give whether `rest` changed. */
function extend(rest: Rest, more: Rest): boolean {
  const size = rest.parts.size + rest.params.size;
  for (const x of more.parts) rest.parts.add(x);
  for (const x of more.params) rest.params.add(x);
  return rest.parts.size + rest.params.size > size;
}

const words = (text: string) => new Set(text.trim().split(/\s+/));

// The elements of these come from a function and from the operands.
const CALLBACK_VIEWS = words(
  `Map Filter Scan FlatMap Tabulate TakeWhile DropWhile Comprehension`
);
// These can stop before the last element of their source.
const PARTIAL_VIEWS = words(`TakeWhile DropWhile`);
// The interpreter reads the operands of these one after the other.
const SEQUENCE_VIEWS = words(`Join Append`);
// It reads the operands of `Zip` in step, and a part of the operand of the
// others, or its elements in another order.
const OTHER_VIEWS = words(
  `Zip Reverse Take Drop Rest Most RotateLeft RotateRight Slice Differences
  Cycle`
);
// The value of these is the value of an operand.
const TRANSPARENT = words(
  `Typed Coalesce N Simplify Spread KeyValuePair NamedArgument WithRandomSeed`
);
// These evaluate every operand, then compute the elements of each view.
const LITERALS = words(`List Tuple Dictionary Set Print`);
// These read each element of a view once, in order.
const READERS = new Set([
  ...mathHeads,
  ...words(`Sum Product Mean Median Variance StandardDeviation Max Min Sort
  Unique Dedup ListFrom SetFrom ArrayFrom Count CountIf Tally Histogram Norm
  Dot MatrixMultiply Transpose Flatten Insert DeleteAt ReplaceAt Partition
  Chunk ChunkBy SlidingWindow GroupBy MaxBy MinBy ArgMax Ordering Fold Reduce
  Correlation String StringJoin Less LessEqual Greater GreaterEqual Equal
  NotEqual`),
]);
// The interpreter lists a view with an effect for these, unless it is too long.
const LISTING_READERS = words(
  `String Equal NotEqual Less LessEqual Greater GreaterEqual`
);
// These stop at the first error that their function gives.
const STOPS_AT_ERROR = words(`Partition GroupBy CountIf Count`);
// The interpreter evaluates the expression that gives the function of these
// again for each element. It evaluates the one of `Find`, `CountIf`, `GroupBy`
// and the others once.
const REEVALUATES_CALLBACK = new Set([
  ...CALLBACK_VIEWS,
  ...words(`Reduce Fold MaxBy MinBy All Any`),
]);
// These have an effect each time.
const ACTIONS = new Set([...RANDOM, 'Print']);
// These change a variable or a part of its value.
const STORES = words(`Assign AddTo Swap`);
// The interpreter does not list a longer view for a call, `print` or a
// comparison: the default of `ce.maxCollectionSize`.
const MAX_LISTED_SIZE = 10_000;
const LOOPS = words(`Loop ParallelLoop Comprehension ParallelComprehension`);

const REASON =
  'Cannot compute the elements of this list when the interpreter does: they ' +
  'change a variable, or read one that changes. Write `listFrom(…)` around ' +
  'the list to compute them at once.';

/** The reason for an expression that gives a function of `count` arguments. */
function callbackReason(count: number): string {
  let names = count === 1 ? 'x' : 'a, b';
  if (count > 2)
    names = Array.from({ length: count }, (_, i) => `x${i + 1}`).join(', ');
  const parameters = count === 1 ? names : `(${names})`;
  return (
    'The interpreter evaluates this expression again for each element of the ' +
    'list, and a compiled program would evaluate it once, which can give ' +
    `another result. Write \`${parameters} => f()(${names})\` in place of ` +
    '`f()` to evaluate it for each element, or store `f()` in a variable ' +
    'first to use one function for all the elements.'
  );
}

/** The number of arguments that `head` gives to its function. */
function argumentCount(head: string, sources: number): number {
  // `Map` gives an element of each list, and `Tabulate` an index of each
  // dimension.
  if (['Map', 'Tabulate'].includes(head)) return Math.max(1, sources);
  return ['Scan', 'Reduce', 'Fold'].includes(head) ? 2 : 1;
}

function hasEffect(touch: Touch): boolean {
  return touch.writes.size > 0;
}

/** Throw when the compiled program would compute the elements of a view at a
 * time when the interpreter gives another result. */
export function checkViewEffects({
  statements,
  facts,
  bindings,
  layouts,
  pipes,
  received,
  effects,
  errors,
}: Plan): void {
  const { parents, references } = facts;
  const { touch, touchDuring, interferes } = effects;
  const { functionsIn, functionValues, calleesOf, memberCallees } = effects;

  function isLibrary(n: Node): boolean {
    const index = references.get(n);
    return index === undefined
      ? facts.library(n)
      : bindings[index].kind === 'library';
  }

  function hasPlaceholder(n: Node): boolean {
    if (symbol(n) === '_') return true;
    return (
      !['Function', 'Pipe'].includes(operator(n)) &&
      operands(n).some(hasPlaceholder)
    );
  }

  /** The call of the function that the name `n` denotes. */
  function namedCall(n: Node, head: string, args: readonly Node[]): Call {
    if (layouts.has(head)) return { kind: 'program', callees: [], args };
    if (isLibrary(n)) return { kind: 'library', head, args };
    const index = references.get(n);
    const callees = index === undefined ? undefined : calleesOf(index);
    return { kind: 'program', callees, args };
  }

  /** The call that `n` makes. Undefined for a pipe whose stage uses the piped
   * value in another way. */
  function callOf(n: Node): Call | undefined {
    const head = operator(n);
    const args = operands(n);
    if (head === 'MemberCall')
      return {
        kind: 'program',
        callees: memberCallees(n),
        args: [args[0], ...args.slice(2)],
      };
    if (head === 'Apply') {
      // `std::map(f, xs)` calls the function of the library.
      const library =
        operator(args[0]) === 'Module' && symbol(operands(args[0])[0]);
      if (library)
        return { kind: 'library', head: library, args: args.slice(1) };
      const callees = functionsIn(args[0]) ?? functionValues();
      return { kind: 'program', callees, args: args.slice(1) };
    }
    if (head !== 'Pipe') return namedCall(n, head, args);

    const [input, stage] = args;
    const route = pipes.routes.get(n);
    if (route === 'Map' || route === 'scalar')
      return { kind: 'library', head: 'Map', args: [stage, input] };
    if (route === 'Filter' || route === 'project')
      return { kind: 'library', head: 'Filter', args: [input, stage] };
    if (operator(stage) === 'Function')
      return route && { kind: 'program', callees: [stage], args: [input] };
    const name = operator(stage) || symbol(stage);
    if (!name) return undefined;
    const written = operands(stage);
    const hole = written.findIndex(
      (x) =>
        symbol(x) === '_' ||
        (operator(x) === 'Spread' && symbol(operands(x)[0]) === '_')
    );
    let all = pipes.completed.get(n);
    if (hole >= 0) all = written.map((x, i) => (i === hole ? input : x));
    else if (written.some(hasPlaceholder)) return undefined;
    else all ??= name === 'Map' ? [...written, input] : [input, ...written];
    return namedCall(stage, name, all);
  }

  /** Whether the elements of the operands stay to compute in the result. */
  function passesViews(head: string): boolean {
    return (
      SEQUENCE_VIEWS.has(head) || OTHER_VIEWS.has(head) || TRANSPARENT.has(head)
    );
  }

  /** What the value of `n` leaves to compute when `n` is evaluated. */
  function collect(n: Node): Rest {
    const head = operator(n);
    const args = operands(n);
    const rest: Rest = { parts: new Set(), params: new Set() };
    switch (head) {
      case '': {
        const index = references.get(n);
        if (index !== undefined && bindings[index].form === 'parameter')
          rest.params.add(index);
        return rest;
      }
      case 'Function':
        return rest;
      case 'Block':
        return args.length ? collect(args.at(-1)!) : rest;
      case 'If':
        for (const x of args.slice(1)) extend(rest, collect(x));
        return rest;
      case 'Match':
        for (const x of args.slice(1))
          extend(rest, collect(operands(x).at(-1)!));
        return rest;
    }
    const call = callOf(n);
    if (!call) return rest;
    if (call.kind === 'library') {
      const isView = CALLBACK_VIEWS.has(call.head);
      if (isView || passesViews(call.head)) {
        const [parts, sources] = isView ? split(call) : [[], call.args];
        for (const x of parts) rest.parts.add(x);
        for (const x of sources) {
          if (isView && !isComputedSource(x)) rest.parts.add(x);
          extend(rest, collect(x));
        }
      }
      return rest;
    }
    const callees = call.callees ?? [];
    let givesArgument = false;
    for (const f of callees) {
      const { parts, params } = results.get(f) ?? NO_REST;
      for (const x of parts) rest.parts.add(x);
      for (const x of params)
        if (callees.includes(bindings[x].owner)) givesArgument = true;
        else rest.params.add(x);
    }
    // The call computes the elements of an argument when they have an effect,
    // and passes any other view as it is.
    if (givesArgument)
      for (const x of call.args) {
        const inner = collect(x);
        if (!hasEffect(touchDuring(x, [...inner.parts]))) extend(rest, inner);
      }
    return rest;
  }

  /** Whether the interpreter computes the source of a view when it makes the
   * view, as for `listFrom(…)` or a call of a function of the program. It
   * computes any other source, also a list literal, with the elements. */
  function isComputedSource(n: Node): boolean {
    const call = operator(n) ? callOf(n) : undefined;
    return call?.kind === 'program' || READERS.has(call?.head ?? '');
  }

  /** The operands of a view that are computed for each element, and the ones
   * whose elements the view reads. */
  function split({ head, args }: Call & { kind: 'library' }): [Node[], Node[]] {
    if (head !== 'Comprehension') {
      const position = CALLBACK_POSITION.get(head);
      const isPart = (_: Node, i: number) => i === position;
      return [args.filter(isPart), args.filter((x, i) => !isPart(x, i))];
    }
    const [body, first, ...clauses] = args;
    const [name, domain, ...guards] = operands(first);
    if (operator(first) !== 'Element' || name === undefined)
      return [[...args], []];
    return [
      [body, ...guards, ...clauses],
      domain === undefined ? [] : [domain],
    ];
  }

  // What the result of each function leaves to compute. A function can call
  // itself, so the sets grow until none changes.
  const results = new Map<Node, Rest>();
  for (let isStable = false; !isStable;) {
    isStable = true;
    for (const f of effects.functions) {
      const known = results.get(f) ?? { parts: new Set(), params: new Set() };
      results.set(f, known);
      if (extend(known, collect(operands(f)[0]))) isStable = false;
    }
  }

  const delayed = new Map<Node, Touch>();
  /** What the interpreter does when it reads the elements of the value of
   * `n`, after it evaluated `n`. */
  function pending(n: Node): Touch {
    const known = delayed.get(n);
    if (known) return known;
    const parts = [...collect(n).parts];
    let result = NOTHING;
    if (parts.length) {
      const { reads, writes } = touchDuring(n, parts);
      // The elements are read after the seed is removed, so the draws of the
      // interpreter have no fixed value.
      result = isSeeded(n)
        ? { reads, writes: new Set([...writes].filter((x) => x !== 'random')) }
        : { reads, writes };
    }
    delayed.set(n, result);
    return result;
  }

  function isSeeded(n: Node): boolean {
    return operator(n) === 'WithRandomSeed' && isLibrary(n);
  }

  /** The view that is the whole body of a function. */
  function viewOf(f: Node): (Call & { kind: 'library' }) | undefined {
    let [body] = operands(f);
    // An annotation of the effects is around the body.
    while (
      operator(body) === 'Typed' ||
      (operator(body) === 'Block' && operands(body).length === 1)
    )
      [body] = operands(body);
    const call = operator(body) ? callOf(body) : undefined;
    if (call?.kind !== 'library' || !CALLBACK_VIEWS.has(call.head)) return;
    return call;
  }

  function callsProgram(n: Node): boolean {
    if (!operator(n)) return false;
    return callOf(n)?.kind !== 'library' || operands(n).some(callsProgram);
  }

  /** What the interpreter does when it evaluates `n`, without the elements
   * that it leaves for later. */
  function immediate(n: Node): Touch {
    const head = operator(n);
    if (head === 'Function') return NOTHING;
    if (!head) {
      const index = references.get(n);
      if (index === undefined || !bindings[index].mutable) return NOTHING;
      return { reads: new Set([index]), writes: new Set() };
    }
    const call = callOf(n);
    if (!call) return touch(n);
    if (call.kind === 'program') {
      // A function whose body only makes a view computes no element of it.
      const result = call.args.map(touch);
      for (const f of call.callees ?? []) {
        const view = viewOf(f);
        const sources = view && split(view)[1];
        if (!sources || sources.some(callsProgram)) return touch(n);
        result.push(...sources.map(immediate));
      }
      return call.callees ? merge(result) : touch(n);
    }
    if (CALLBACK_VIEWS.has(call.head)) {
      const [parts, sources] = split(call);
      // An expression can give the function of a `map`.
      const callbacks = call.head === 'Comprehension' ? [] : parts;
      return merge([
        ...callbacks.map((x) =>
          operator(x) && operator(x) !== 'Function'
            ? effects.beforeCall(x)
            : immediate(x)
        ),
        ...sources.map(immediate),
      ]);
    }
    return passesViews(call.head) ? merge(call.args.map(immediate)) : touch(n);
  }

  function fail(n: Node, reason = REASON): never {
    throw new UnsupportedProgram(n, reason);
  }

  /** Nothing reads the value of `n`, or only a part of it is read. */
  function requireNoEffect(n: Node): void {
    if (hasEffect(pending(n))) fail(n);
  }

  /** The operands are evaluated in order, then the elements of each view are
   * computed in the same order. */
  function checkSequence(args: readonly Node[]): void {
    for (const [i, x] of args.entries()) {
      const later = pending(x);
      if (args.slice(i + 1).some((y) => interferes(later, immediate(y))))
        fail(x);
    }
  }

  /** Whether a variable gets the value of a literal. The interpreter then
   * lists each view in it, whatever its length. */
  function isStored(literal: Node): boolean {
    let n = parents.get(literal);
    while (n && (LITERALS.has(operator(n)) || operator(n) === 'KeyValuePair'))
      n = parents.get(n);
    return n !== undefined && ['Declare', 'Assign'].includes(operator(n));
  }

  /** The interpreter does not list a view that is too long for a call. The
   * views of a literal share one limit. */
  function checkSizes(args: readonly Node[], isLiteral = false): void {
    let total = 0;
    for (let i = args.length - 1; i >= 0; i--) {
      const x = args[i];
      const later = pending(x);
      if (!hasEffect(later)) {
        // A pure view can use up the budget before a later effect.
        if (!isLiteral || !total) continue;
        if (later === NOTHING) {
          if (effects.isScalar(x)) continue;
          const call = operator(x) ? callOf(x) : undefined;
          // A range stays a range. Lists that are already materialized
          // use no budget. A name or a call can still give a lazy value.
          if (
            call?.kind === 'library' &&
            [
              'Range',
              'List',
              'Tuple',
              'ListFrom',
              'ArrayFrom',
              'Repeat',
              'Fill',
            ].includes(call.head)
          )
            continue;
        }
      }
      total = sizeOf(x) + (isLiteral ? total : 0);
      if (total > MAX_LISTED_SIZE) fail(x);
    }
  }

  /** Follow constants and arguments. Keep an unresolved name so that one
   * known argument cannot hide another call with an unknown length. */
  function given(n: Node, seen: Set<number>): readonly Node[] {
    const index = operator(n) ? undefined : references.get(n);
    if (index === undefined) return [n];
    if (bindings[index].mutable) return [n];
    if (seen.has(index)) return [];
    seen.add(index);
    let values: readonly Node[] = [];
    if (bindings[index].form === 'parameter')
      values = received(index)?.map((x) => x.node) ?? [];
    else {
      const definition = facts.definition(index);
      const value =
        definition && operator(definition) === 'Declare'
          ? initializer(definition)
          : undefined;
      if (value !== undefined) values = [value];
    }
    return values.length ? values.flatMap((x) => given(x, seen)) : [n];
  }

  function numbersOf(n: Node): number[] {
    const values = given(n, new Set());
    if (!values.length) return [Infinity];
    return values.flatMap((x) => {
      if (operator(x) !== 'Length' || !isLibrary(x))
        return [machineValue(x) ?? Infinity];
      const lists = given(operands(x)[0], new Set());
      if (!lists.length) return [Infinity];
      return lists.map((list) =>
        operator(list) === 'List' &&
        !operands(list).some((y) => operator(y) === 'Spread')
          ? operands(list).length
          : Infinity
      );
    });
  }

  const bounds = new Map<Node, number>();

  /** An upper bound on the number of elements. Infinity means that the
   * interpreter might skip the view. */
  function sizeOf(value: Node): number {
    const known = bounds.get(value);
    if (known !== undefined) return known;
    // A recursive call reaches the same body before its bound is known.
    bounds.set(value, Infinity);
    const values = given(value, new Set());
    const size = values.length ? Math.max(...values.map(sizeOfNode)) : Infinity;
    bounds.set(value, size);
    return size;
  }

  function sizeOfNode(n: Node): number {
    const head = operator(n);
    const largest = (values: readonly Node[]): number =>
      Math.max(0, ...values.map(sizeOf));
    if (head === 'Block') return largest(operands(n).slice(-1));
    if (head === 'Typed' || head === 'Spread') return sizeOf(operands(n)[0]);
    if (head === 'If') return largest(operands(n).slice(1));
    if (head === 'Match')
      return largest(
        operands(n)
          .slice(1)
          .flatMap((x) => operands(x).slice(-1))
      );
    const call = head ? callOf(n) : undefined;
    if (!call) return Infinity;
    if (call.kind === 'program') {
      if (!call.callees?.length) return Infinity;
      return largest(call.callees.map((f) => operands(f)[0]));
    }
    if (call.head === 'Range') {
      const [first, last, step] = call.args.map(numbersOf);
      const by = Math.min(...(step ?? [1]).map(Math.abs));
      const ends = [...first, ...(last ?? [1])];
      if (!(by > 0) || ![...ends, ...(step ?? [])].every(Number.isFinite))
        return Infinity;
      return Math.floor((Math.max(...ends) - Math.min(...ends)) / by) + 1;
    }
    function items(args: readonly Node[]): number {
      let count = 0;
      for (const x of args) count += operator(x) === 'Spread' ? sizeOf(x) : 1;
      return count;
    }
    if (call.head === 'List' || call.head === 'Tuple') return items(call.args);
    if (call.head === 'Linspace')
      return Math.max(0, ...numbersOf(call.args[2]));
    if (['Tabulate', 'Repeat', 'Fill'].includes(call.head))
      return Math.max(0, ...numbersOf(call.args[1]));
    if (
      ['ListFrom', 'ArrayFrom', 'Sort', 'Unique', 'Dedup', 'Scan'].includes(
        call.head
      )
    )
      return sizeOf(call.args[0]);
    if (call.head === 'Comprehension')
      return operands(n)
        .slice(1)
        .flatMap((clause) => operands(clause).slice(1, 2))
        .map(sizeOf)
        .reduce((product, size) => product * (size || 1), 1);
    if (call.head === 'Append')
      return sizeOf(call.args[0]) + items(call.args.slice(1));
    if (call.head === 'Join')
      return call.args.map(sizeOf).reduce((sum, size) => sum + size, 0);
    // One input can produce any number of elements.
    if (call.head === 'FlatMap' || call.head === 'Cycle') return Infinity;
    if (call.head === 'Zip') return largest(call.args);
    if (OTHER_VIEWS.has(call.head)) return sizeOf(call.args[0]);
    if (CALLBACK_VIEWS.has(call.head)) return largest(split(call)[1]);
    if (passesViews(call.head)) return largest(call.args);
    return Infinity;
  }

  /** The elements of the views are computed in step, while `actions` run. */
  function checkStep(args: readonly Node[], actions: readonly Touch[]): void {
    for (const [i, x] of args.entries()) {
      const later = pending(x);
      if (later === NOTHING) continue;
      const others = args.filter((_, j) => j !== i);
      if (
        actions.some((y) => interferes(later, y)) ||
        others.some(
          (y) =>
            interferes(later, immediate(y)) || interferes(later, pending(y))
        )
      )
        fail(x);
    }
  }

  function checkLoop(n: Node): void {
    const [body, ...clauses] = operands(n);
    const canStop = !operator(n).endsWith('Comprehension') && hasBreak(body);
    for (const [i, clause] of clauses.entries()) {
      const [, domain, ...guards] = operands(clause);
      if (domain === undefined) continue;
      const others = [body, ...guards, ...clauses.filter((_, j) => j !== i)];
      checkStep([domain], others.map(touch));
      // An inner domain is computed again for each outer element.
      if (i > 0 || canStop) requireNoEffect(domain);
    }
  }

  function hasBreak(n: Node): boolean {
    const head = operator(n);
    if (head === 'Break') return true;
    if (['Function', 'Loop', 'ParallelLoop'].includes(head)) return false;
    return operands(n).some(hasBreak);
  }

  /** Whether a call of the function `callback` can give an error value. */
  function givesError(callback: Node): boolean {
    if (!operator(callback) && isLibrary(callback))
      return (
        errorSources.has(symbol(callback) ?? '') ||
        errors.receivesError(callback)
      );
    const callees = functionsIn(callback) ?? functionValues();
    return callees.some(
      (f) => errors.canBeError(operands(f)[0]) || errors.receivesError(f)
    );
  }

  /** Whether a result can depend on how many times the program evaluates
   * `callback`, an expression that gives a function. This is so when the
   * evaluation:
   * - prints, draws a random number, or changes a variable around it;
   * - makes a function that changes a variable which is new each time, as
   *   `counter()` does;
   * - reads a variable that a call of the function changes, as in
   *   `if n > 0 { f } else { g }`.
   * To select a function that exists, as in `fs[1]`, is none of these. */
  function dependsOnCount(callback: Node): boolean {
    if (operator(callback) === 'Function') return false;
    // The expression, and each function that its evaluation calls.
    const evaluated = new Set([callback]);
    const literals: Node[] = [];
    const reads: Touch['reads'][] = [];

    /** Whether each evaluation makes the variable or the object anew. */
    function isNew(state: string | number): boolean {
      const root = String(state).split('.')[0];
      if (root === '*') return true;
      const index = Number(root);
      return (
        !Number.isNaN(index) &&
        [...evaluated].some((x) => effects.isLocal(index, x))
      );
    }

    /** Whether a statement gives the variable another value. */
    function isReassigned(index: number): boolean {
      return facts.matched(index).some((x) => {
        const parent = parents.get(x);
        const isPart = ['Field', 'At'].includes(operator(parent ?? ''));
        return !isPart && isTarget(x);
      });
    }

    function isTarget(n: Node): boolean {
      const parent = parents.get(n);
      if (!parent) return false;
      if (operator(parent) === 'Tuple') return isTarget(parent);
      return STORES.has(operator(parent)) && operands(parent)[0] === n;
    }

    /** Whether a call of one of the functions has an effect. */
    function runs(functions: readonly Node[] | undefined): boolean {
      if (!functions) return true;
      return functions.some((f) => {
        if (evaluated.has(f)) return false;
        evaluated.add(f);
        return acts(operands(f)[0]);
      });
    }

    function acts(n: Node): boolean {
      const head = operator(n);
      if (!head) {
        const index = references.get(n);
        if (index !== undefined) reads.push(new Set([index]));
        return false;
      }
      if (head === 'Function') {
        literals.push(n);
        return false;
      }
      if (STORES.has(head) && [...touch(n).writes].some((x) => !isNew(x)))
        return true;
      if (head === 'At' && effects.isScalar(n)) reads.push(touch(n).reads);
      if (head === 'Field') {
        const [object, name] = operands(n);
        const field = stringValue(name) ?? '';
        const states = [...effects.rootsOf(object)].map(
          (root) => `${root}.${field}` as const
        );
        reads.push(new Set(states));
        // A write of `o.x` is also a write of `o`.
        const index = operator(object) ? undefined : references.get(object);
        if (index !== undefined && !isReassigned(index)) return false;
      }
      const call = callOf(n);
      if (!call) return operands(n).some(acts);
      if (call.kind === 'program')
        return (
          (head === 'Apply' && acts(operands(n)[0])) ||
          call.args.some(acts) ||
          runs(call.callees)
        );
      if (ACTIONS.has(call.head)) return true;
      const position = CALLBACK_POSITION.get(call.head);
      return call.args.some(
        (x, i) =>
          (i === position && runs(functionsIn(x) ?? functionValues())) ||
          acts(x)
      );
    }

    /** Whether a call of `f`, which the evaluation makes, changes something
     * new. An argument of `f` exists before the call. */
    function changesNew(f: Node): boolean {
      return [...effects.touchOfCall(f).writes].some((x) => {
        const index = Number(String(x).split('.')[0]);
        return isNew(x) && bindings[index]?.owner !== f;
      });
    }

    if (acts(callback)) return true;
    // The evaluation can also make a function that it only calls.
    const given = functionsIn(callback);
    const made = given?.length ? given : functionValues();
    if (literals.some((f) => made.includes(f) && changesNew(f))) return true;
    // A function of the host does not change a variable of the program.
    const writes = [...touch(callback).writes].filter((x) => x !== 'any');
    const changes = { reads: NOTHING.reads, writes: new Set(writes) };
    return reads.some((x) =>
      interferes({ reads: x, writes: NOTHING.writes }, changes)
    );
  }

  function checkCall(n: Node): void {
    const call = callOf(n);
    if (!call) {
      requireNoEffect(operands(n)[0]);
      return;
    }
    const { args } = call;
    if (call.kind === 'program') {
      checkSequence(args);
      checkSizes(args);
      // The function receives a view with no effect as it is, and can change
      // a variable that the view reads.
      const views = args.filter((x) => {
        const later = pending(x);
        return later !== NOTHING && !hasEffect(later);
      });
      if (!views.length) return;
      const actions = [
        ...(call.callees ?? []),
        ...args.flatMap((x) => functionsIn(x) ?? []),
      ].map(touch);
      for (const x of views)
        if (actions.some((y) => interferes(pending(x), y))) fail(x);
      return;
    }
    const { head } = call;
    if (TRANSPARENT.has(head)) return;
    if (LITERALS.has(head) || SEQUENCE_VIEWS.has(head)) {
      checkSequence(args);
      if (!isStored(n)) checkSizes(args, head !== 'Print');
      return;
    }
    if (LISTING_READERS.has(head)) checkSizes(args);
    // The second operand of `count` can be a function or a value.
    const position = head === 'Count' ? 1 : CALLBACK_POSITION.get(head);
    const sources = args.filter((_, i) => i !== position);
    const callback = position === undefined ? undefined : args[position];
    checkStep(sources, callback === undefined ? [] : [touch(callback)]);
    if (
      callback !== undefined &&
      REEVALUATES_CALLBACK.has(head) &&
      dependsOnCount(callback)
    )
      fail(callback, callbackReason(argumentCount(head, sources.length)));
    const canStop =
      STOPS_AT_ERROR.has(head) &&
      callback !== undefined &&
      givesError(callback);
    // With one operand, `count` is the length, which computes no element.
    const readsAll =
      (READERS.has(head) &&
        !canStop &&
        !(head === 'Count' && args.length === 1)) ||
      (CALLBACK_VIEWS.has(head) && !PARTIAL_VIEWS.has(head));
    // The shortest source of a `map` ends it.
    if (!readsAll || (head === 'Map' && sources.length > 1))
      for (const x of sources) requireNoEffect(x);
  }

  function check(n: Node): void {
    const args = operands(n);
    switch (operator(n)) {
      case '':
      case 'Function':
      case 'DefineFunction':
      case 'Declare':
      case 'MatchCase':
        break;
      case 'Block':
        for (const x of args.slice(0, -1)) requireNoEffect(x);
        break;
      case 'If':
        requireNoEffect(args[0]);
        break;
      case 'Match':
        checkStep([args[0]], args.slice(1).map(touch));
        requireNoEffect(args[0]);
        break;
      case 'Loop':
      case 'ParallelLoop':
        requireNoEffect(args[0]);
        checkLoop(n);
        break;
      case 'Comprehension':
      case 'ParallelComprehension':
        checkLoop(n);
        break;
      case 'Element':
        // `checkLoop()` reads the clauses of a loop or a comprehension.
        if (!LOOPS.has(operator(parents.get(n) ?? '')))
          requireNoEffect(args[1]);
        break;
      case 'Assign': {
        const target = operator(args[0]) === 'At' ? operands(args[0]) : [];
        checkStep([args[1], ...target.slice(1)], []);
        break;
      }
      default:
        checkCall(n);
    }
    for (const x of args) check(x);
  }

  for (const [i, x] of statements.entries()) {
    if (i < statements.length - 1) requireNoEffect(x);
    check(x);
  }
}
