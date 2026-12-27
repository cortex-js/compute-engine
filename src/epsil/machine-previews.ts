/** What `print` writes for a list. The interpreter keeps the result of a
 * generator (`map`, `reverse`, a range, a comprehension) as a lazy view, and
 * the text of a view shows only its two ends. The machine target computes
 * each view into an array, like a list, so the difference is decided here,
 * from the source, before any code is emitted. */
import type { Expression } from '../compute-engine.js';
import { mayBroadcastAtOnce } from '../compute-engine/boxed-expression/machine-broadcast.js';
import { hasListingEffect } from '../compute-engine/boxed-expression/listed-element.js';
import { isSubtype } from '../common/type/subtype.js';
import type { Type } from '../common/type/types.js';
import { collectionElementType } from '../common/type/utils.js';
import { isFunction as isFunctionCall } from '../compute-engine/boxed-expression/type-guards.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import { integerLiteral } from './machine-kernels.js';
import { initializer, type MachineFacts } from './machine-facts.js';
import { listParameters } from './machine-list-parameters.js';
import { mathHeads } from './machine-math.js';
import type { MachinePipes } from './machine-pipes.js';
import type { EpsilSiteBinding } from './program-sites.js';

/** One lazy view. An assignment replaces a view that reads a variable with
 * the list of its elements. `reads` is undefined when that is not known. A
 * range inside a list literal stays a range; `some` tells that the value is a
 * range in one branch of the program and another view in another branch. A
 * `mixed` view is a short list in another branch. A `long` view is a list,
 * unless the call that makes the value recorded it at run time (`Origin`): the
 * interpreter made it from more than 100 elements, or it is always a view and
 * another branch gives a list. The elements of the last view of a value are `ITEM` when it
 * `holds` ranges. */
type View = {
  reads?: boolean;
  range?: boolean | 'some';
  mixed?: boolean;
  long?: boolean;
  holds?: boolean;
};

/** How the runtime decides that the value of a call is a `long` view:
 * - `cells`: the operator maps over a list, and the result is long;
 * - `mapped`: the same, when an operand is such a view;
 * - `point`: the same, or when a factor of a product with a point is not a list
 *   of numbers or a table whose rows have equal lengths;
 * - `numbers`: as `mapped`, or when the elements of the result are lists or
 *   tuples, not numbers;
 * - `product`: as `numbers`, for a product: the interpreter computes at once a
 *   point times a list of numbers;
 * - `scaled`: as `product`, for a product with a factor that is a call, as in
 *   `v * length(v)`: the interpreter computes at once a number times a table
 *   whose rows have equal lengths;
 * - `named`: as `cells`, and only the run time knows whether an operand is a
 *   view that keeps the name of a variable;
 * - `parts`: an operand is such a view, as in `append(insert(xs, 1, 2), 3)`;
 * - `rebuilt`: the source is long, for a copy with one change;
 * - `windows`: the source is long, for a list of parts of the source;
 * - `added`: `+=` on a whole variable, when the values of its two operands
 *   decide. `cells` is its origin when an operand is always a view;
 * - `lazy`: the operator always gives a view, of any length. Another branch of
 *   the program gives a list. */
export type Origin =
  | 'cells'
  | 'mapped'
  | 'point'
  | 'numbers'
  | 'product'
  | 'scaled'
  | 'named'
  | 'parts'
  | 'rebuilt'
  | 'windows'
  | 'added'
  | 'lazy';

/** A test that the runtime makes on the values of some names:
 * - `list`: one of them is a list;
 * - `view`: one of them is a long view that keeps the name of a variable;
 * - `sum`: `view` when one of them is a point, and `list` when none is. */
export type NameTest = {
  names: readonly Node[];
  test: 'list' | 'view' | 'sum';
};

/** `named` tells whether the view keeps the name of a variable that holds a
 * list, so that an assignment lists it. When that is not known, it holds the
 * tests to make at run time: the view keeps a name when one of them passes. */
type LongOrigin = { origin: Origin; named: boolean | readonly NameTest[] };

/** The views of a value, from the outside in: the rows of
 * `[[j for j in 1..9] for i in 1..9]` are views in a view. A value with no
 * view prints in full. */
type Views = readonly View[];
const FULL: Views = [];
/** The value of a recursive call, before the other branches are known. */
const PENDING: Views = [];
/** A list that both forms show in full. */
const SHORT: Views = [];
/** A list, a tuple or a record that is not a view, and that can hold a range.
 * The text of a range inside it is `1..11`. The runtime knows each range. */
const HOLDS: Views = [];
/** An item of `HOLDS`: a range, another value, or a list with ranges. */
const ITEM: Views = [];
/** One value, a list, or a long view or a range that the runtime recorded. */
const RECORDED: Views = [{ long: true }];

function canHoldRange(views: Views | undefined): boolean {
  return views === HOLDS || views === ITEM;
}

function isFull(views: Views | undefined): boolean {
  return views?.length === 0 && !canHoldRange(views);
}

/** The elements of a value. */
function inner(views: Views | undefined): Views | undefined {
  if (canHoldRange(views)) return ITEM;
  return views?.length === 1 && views[0].holds ? ITEM : views?.slice(1);
}

/** The list that holds the elements of a value, when it shows no view. */
function listOf(views: Views | undefined): Views | undefined {
  const items = inner(views);
  if (!items || items === ITEM) return items && HOLDS;
  if (!items.length) return FULL;
  return isRange(items) ? HOLDS : undefined;
}

/** What a call gives to a parameter: the views of the value, the views of its
 * elements when it is an ordered list, and where the functions in it come from.
 * With no `views`, only the sources are known. In a function that a call
 * returned, the interpreter `replaced` a parameter of that call with its value.
 * The flag is false when the value can read a variable. */
type Argument = {
  views?: Views;
  elements?: Views;
  sources?: Sources;
  replaced?: boolean;
};

/** The numbers of a value, when all of them are integers or all are doubles. */
type NumberKind = 'integer' | 'double';

/** A term of a sum, or a factor of a product. */
type Term = { node: Node; negated: boolean };

type Environment = ReadonlyMap<number, Argument>;
const EMPTY: Environment = new Map();

/** A call that the program writes. `node` makes the value: the call, or the
 * pipe around it. `callee` is the call, or the function itself when it is the
 * whole stage of a pipe (`isStage`). */
type Call = {
  node: Node;
  callee: Node;
  isStage?: boolean;
  args: readonly Node[];
  env: Environment;
};

/** An expression that makes a value, and what the names around it hold. */
type Source = {
  node: Node;
  env: Environment;
  /** Whether a call of a function of the program returned the value. */
  returned?: boolean;
};
type Sources = readonly Source[];

/** All the sources of several values. Undefined when one is not known. */
function union(items: readonly (Sources | undefined)[]): Sources | undefined {
  const result: Source[] = [];
  for (const sources of items) {
    if (!sources) return;
    for (const x of sources)
      if (
        !result.some(
          (y) =>
            y.node === x.node && y.env === x.env && y.returned === x.returned
        )
      )
        result.push(x);
  }
  return result;
}

// These can declare a local name.
const SCOPES = new Set(
  `Block Function Loop Comprehension ParallelComprehension`.split(' ')
);

// The operands of these are computed first, so the view holds no name.
const PLAIN_VIEWS = new Set(
  `Reverse Take Drop Rest Most RotateLeft Slice`.split(' ')
);
// These keep the names that their function and their source read.
const SOURCE_VIEWS = new Set(
  `Filter TakeWhile DropWhile Dedup Differences`.split(' ')
);
const CALLBACK_VIEWS = new Set(`Map Scan Tabulate Comprehension`.split(' '));
const CALLBACK_FILTERS = new Set(`Filter TakeWhile DropWhile`.split(' '));
const LISTS = new Set(
  `Sort Unique ListFrom Insert DeleteAt ReplaceAt Partition Chunk ChunkBy
  SlidingWindow RandomShuffle RandomSample Ordering Keys Values Tally
  Characters StringSplit IntegerDigits Utf8 UnicodeScalars Zeros ZeroMatrix
  IdentityMatrix GroupBy Shape`.split(/\s+/)
);
// Each cell of the result is a new number or a new row.
const TENSORS = new Set([
  ...mathHeads,
  'Transpose',
  'Flatten',
  'MatrixMultiply',
  'Inverse',
]);
// The result is not an operand. It holds no range that is an operand.
const READS_ELEMENTS = new Set([
  ...SOURCE_VIEWS,
  ...`Map Scan FlatMap Zip Join ListFrom Sort Length Sum Product Mean Max Min
  Contains Element Count CountIf All Any`.split(/\s+/),
]);
// The operators that the canonical form writes for these.
const CANONICAL_HEADS = new Map([
  ['Exp', 'Power'],
  ['Log2', 'Log'],
  ['Subtract', 'Add'],
]);
const COMPARISONS = new Set(
  `Less LessEqual Greater GreaterEqual Equal NotEqual ApproxEqual
  NotApproxEqual Not And Or`.split(/\s+/)
);
const ORDERS = new Set(['Less', 'LessEqual', 'Greater', 'GreaterEqual']);
const NUMBERS = new Set(['i', 'Pi', 'ExponentialE']);
// These give integers for integers.
const INTEGER_HEADS = new Set(
  `Add Subtract Multiply Negate Abs Square Floor Ceil Round Truncate Sign Mod
  Max Min`.split(/\s+/)
);
const ROUNDS = new Set(['Floor', 'Ceil', 'Round', 'Truncate', 'Sign']);
// The result has only numbers of the first operand, or their sum or product.
const KEEPS_NUMBERS = new Set([
  ...PLAIN_VIEWS,
  ...`Dedup ListFrom Sort Unique DeleteAt At Sum Product`.split(' '),
]);
const REBUILDS = new Set(['Insert', 'DeleteAt', 'ReplaceAt']);
const JOINS = new Set(['Append', 'Join']);
const WINDOWS = new Set(['Partition', 'SlidingWindow', 'ChunkBy']);
const ELEMENTS = new Set(
  `First Last Second Find MaxBy MinBy RandomChoice`.split(' ')
);

// The second operand of these is the value for an empty list.
const WITH_DEFAULT = new Set(['First', 'Last']);

const SCALARS: Type[] = [
  'number',
  'string',
  'character',
  'boolean',
  'color',
  'nothing',
  'missing',
  'quantity',
  'regexp',
];
// These can return an operand as it is.
const TRANSPARENT = new Set(
  `N Simplify Evaluate AssertPresent WithRandomSeed Timing Apply Which When
  MemberCall Conforms`.split(/\s+/)
);

/** Whether each view of a value can also be a list, and it holds no range. */
function isListOrLong(views: Views | undefined): boolean {
  if (canHoldRange(views)) return false;
  return views !== undefined && views.every((v) => v.long);
}

/** Whether a value is a range in each branch of the program. */
function isRange(views: Views | undefined): boolean {
  return views?.length === 1 && views[0].range === true;
}

/** For each nested view, whether it shows its ends at any origin (`true`), or
 * only when the runtime recorded that it is long. */
function levelsOf(views: Views): boolean[] {
  return views.map((v) => !v.long);
}

/** The number of calls of one function, with different arguments, that
 * `settle()` follows inside each other. */
const MAX_FORMS = 4;

/** A text that tells two values apart, the empty ones included. */
function key(views: Views | undefined): string {
  if (views === SHORT) return 'short';
  if (views === HOLDS) return 'holds';
  if (views === ITEM) return 'item';
  if (views === PENDING) return 'pending';
  if (!views) return 'unknown';
  return views
    .map(({ reads, range, mixed, long, holds }) =>
      [reads, range || false, !!mixed, !!long, !!holds].join(' ')
    )
    .join('|');
}

/** The operators that can give the value of an operand unchanged. `Pipe` gives
 * the value of its stage. */
const GIVES_OPERAND = new Set([
  'Block',
  'Coalesce',
  'If',
  'Match',
  'Pipe',
  'Typed',
]);

/** Whether no value of this type holds a list. */
function isScalar(type: Type | undefined): boolean {
  if (type === undefined || type === 'unknown' || type === 'any') return false;
  if (type === 'never') return false;
  if (typeof type === 'object') {
    if (type.kind === 'union') return type.types.every(isScalar);
    if (type.kind === 'tuple')
      return type.elements.every((e) => isScalar(e.type));
    if (type.kind === 'expression')
      return type.operator.endsWith('Distribution');
  }
  return SCALARS.some((t) => isSubtype(type, t));
}

type Plan = {
  facts: MachineFacts;
  bindings: readonly (EpsilSiteBinding & { mutable: boolean })[];
  checked: ReadonlyMap<Node, Expression>;
  /** The canonical form of a call when it has another operator, such as the sum
   * of a subtraction. */
  rewritten: ReadonlyMap<Node, Expression>;
  origins: ReadonlyMap<readonly number[], Node>;
  layouts: ReadonlyMap<string, { fields: readonly string[] }>;
  /** The functions of the protocols of the program, by name. */
  methods: ReadonlyMap<string, unknown>;
  pipes: MachinePipes;
  /** The type that an annotation writes. Undefined for a type parameter. */
  writtenType: (text: string) => Type | undefined;
  prints: Iterable<Node>;
};

export type MachinePreviews = ReturnType<typeof planPreviews>;

/**
 * - `arguments`: for an argument of `print`, the nested views that it shows
 *   by their ends (`levelsOf()`), or `'marked'` for a parameter, whose value
 *   carries them when the call knows them, or `'unknown'`;
 * - `marks`: for an argument that a function prints, the views to carry;
 * - `origins`: the calls that can make a `long` view;
 * - `lists`: the expressions whose `long` view the interpreter replaces with
 *   the list of its elements: each view in a list literal (`listed`), and a
 *   view that keeps a name in an assignment (`stored`);
 * - `recordsRange`: tells whether a `Range` records its bounds at run time;
 * - `received`: what each call of its function gives to a parameter;
 * - `isScalar`: tells whether no value of an expression holds a list.
 */
export function planPreviews({
  facts,
  bindings,
  checked,
  rewritten,
  origins,
  layouts,
  methods,
  pipes,
  writtenType,
  prints,
}: Plan) {
  const { parents, references } = facts;
  // Each call is followed into its function. Bound the work of one argument,
  // and the search for the functions that it calls.
  let fuel = 0;
  let sourceFuel = 0;
  const longOrigins = new Map<Node, LongOrigin>();
  /** The nodes that give a view with a name in one call and with no name in
   * another one. One `lazy` record cannot describe both. */
  const conflicts = new Set<Node>();
  /** The operators whose elements the runtime reads, and that another call gives
   * a view such as `reverse(xs)`. The runtime must record each of these views. */
  const needsRecords = new Set<Node>();
  /** Whether `cellsOf()` met one of them when the runtime records no view. */
  let lacksRecord = false;
  /** The operators that the plan of a value lets the runtime test. */
  const tested = new Set<Node>();
  /** The operators that the runtime cannot test, because the plan of a value
   * failed with the test. They are taken for arithmetic on numbers. */
  const untested = new Set<Node>();
  const readsOperand = new Set<Node>();
  const lists = new Map<Node, 'listed' | 'stored'>();
  /** The results of `numberKind()`, and of `kindOfName()` by the index of the
   * name. Without them, the work doubles for each `let b = a + a` in a chain. */
  const numberKinds = new Map<Node | number, NumberKind | undefined>();
  /** The calls and the parameters that `isKnownValue()` is reading, also for
   * another query: the value of a recursive call can start one. */
  const checking = new Set<Node | number>();
  /** The parameters whose arguments `nameKeepsName()` reads. */
  const followed = new Set<number>();
  /** The parameters that can receive a view with no record at run time. */
  const unrecorded = new Set<number>();
  /** The values that `settle()` is computing, the innermost one last. */
  const active = new Map<
    Node,
    {
      views?: Views;
      read: boolean;
      isMixed: boolean;
      input: string;
      functions: string;
    }[]
  >();

  /** The canonical form that the checks of the program recorded for a call. A
   * subtraction or a quotient of an `if` has none, because the plan of a sum
   * does not know which branch gives a view (CE-5351). */
  function recordedForm(n: Node): Expression | undefined {
    const form = checked.get(n) ?? pipes.held.get(n) ?? rewritten.get(n);
    if (form && form.operator !== operator(n) && hasBranch(n)) return;
    return form;
  }

  function boxed(n: Node): Expression | undefined {
    n = pipes.pipedValue(n);
    const own = recordedForm(n);
    if (own) return own;
    const parent = parents.get(n);
    const call = parent && recordedForm(parent);
    if (!call || !('ops' in call)) return;
    return (call.ops as readonly Expression[]).find(
      (x) => x.sourceOffsets && origins.get(x.sourceOffsets) === n
    );
  }

  /** Whether `n`, which has the canonical form `x`, can have an effect. A pipe
   * holds its stage as it is written, so the canonical form of the stage
   * tells. */
  function hasEffect(n: Node, x: Expression): boolean {
    n = pipes.pipedValue(n);
    if (!hasListingEffect(x)) return false;
    if (operator(n) !== 'Pipe') return true;
    const [input, written] = operands(n);
    const stage = pipes.stages.get(n);
    if (stage ? hasListingEffect(stage) : !isNameOfView(written)) return true;
    if (!operator(input)) return false;
    const value = boxed(input);
    return !value || hasEffect(input, value);
  }

  /** Whether a stage is only the name of a function such as `reverse`. */
  function isNameOfView(stage: Node): boolean {
    return PLAIN_VIEWS.has(symbol(stage) ?? '') && isLibrary(stage);
  }

  function isReadByValue(pipe: Node): boolean {
    const route = pipes.routes.get(pipe);
    return route === 'scalar' || route === 'project';
  }

  /** The type that the engine gives to an expression. */
  function engineType(n: Node): Type | undefined {
    n = pipes.pipedValue(n);
    // The type of this pipe takes a value of no known type for one value,
    // and it can be a list.
    if (isReadByValue(n)) return;
    return boxed(n)?.type.type;
  }

  // Whether the type of an expression says one value for a list that a call
  // gives to a parameter with no written type.
  const isLoose = listParameters({
    facts,
    bindings,
    layouts,
    pipes,
    typeOf: engineType,
    isScalar,
    mapsCells,
    received,
  });

  // Whether the runtime decides for a list that the calls do not determine and
  // that has the type of one value. A program that receives only scalars then
  // compiles.
  let usesRecords = false;
  // Whether the runtime records each view, because a value can be a view in
  // one branch and a list in another one.
  let recordsViews = false;

  function typeOf(n: Node): Type | undefined {
    const type = engineType(n);
    if (type === undefined || !isLoose(n)) return type;
    return isSubtype(type, 'function') ? type : undefined;
  }

  function isFunction(n: Node): boolean {
    const type = typeOf(n);
    return (
      operator(n) === 'Function' ||
      (type !== undefined && type !== 'never' && isSubtype(type, 'function'))
    );
  }

  function join(items: (Views | undefined)[]): Views | undefined {
    const known = items.filter((v) => v !== PENDING && v !== SHORT);
    const short = items.includes(SHORT);
    if (!known.length) return short ? SHORT : PENDING;
    if (known.some((v) => !v)) return;
    // The runtime tells a range from a list.
    if (known.some(canHoldRange)) {
      if (known.every((v) => v === HOLDS || (!v!.length && v !== ITEM)))
        return HOLDS;
      return known.every((v) => !v!.length || isRange(v)) ? ITEM : undefined;
    }
    const deepest = known.reduce((x, y) => (y!.length > x!.length ? y : x))!;
    if (!deepest.length) return FULL;
    if (known.some((v) => v!.length < deepest.length && v!.at(-1)?.holds))
      return;
    // The runtime tells a long view from a list.
    if (
      deepest.some((view, i) =>
        known.some((v) => (v![i] ?? { long: true }).long !== view.long)
      )
    )
      return;
    return deepest.map((view, i) => {
      const views = known.flatMap((v) => v![i] ?? []);
      return {
        long: view.long,
        reads: views.every((v) => v.reads === view.reads)
          ? view.reads
          : undefined,
        range:
          views.every((v) => v.range === true) ||
          (views.some((v) => v.range) && 'some'),
        mixed: !view.long && (short || views.some((v) => v.mixed)),
        holds: views.some((v) => v.holds),
      };
    });
  }

  const ids = new Map<unknown, number>();
  /** A number that tells an object from the others. */
  function idOf(x: unknown): number {
    const id = ids.get(x) ?? ids.size;
    ids.set(x, id);
    return id;
  }

  /** The value of a variable or a function that can read itself. The value
   * found with no knowledge of the inner reads must confirm itself. When a
   * recursive call receives other functions, or reads other names, `isMixed`
   * asks for a value that is correct for each of these calls. */
  function settle(
    n: Node,
    compute: (isMixed: boolean) => Views | undefined,
    args: readonly Argument[] = [],
    env = EMPTY
  ) {
    const input = args.map((x) => key(x.views)).join();
    const functions = [
      idOf(env),
      ...args.map(({ elements, sources = [] }) =>
        [
          key(elements),
          ...sources.map((x) => `${idOf(x.node)} ${idOf(x.env)}`),
        ].join('|')
      ),
    ].join();
    const forms = active.get(n) ?? [];
    active.set(n, forms);
    // A recursive call with other arguments has a value of its own.
    const outer = forms.find((x) => x.input === input);
    if (!outer && forms.length >= MAX_FORMS) return;
    if (outer) {
      outer.read = true;
      outer.isMixed ||= outer.functions !== functions;
      return outer.views;
    }
    const entry = {
      views: PENDING as Views | undefined,
      read: false,
      isMixed: false,
      input,
      functions,
    };
    forms.push(entry);
    let result = compute(false);
    const { isMixed } = entry;
    if (isMixed) result = compute(true);
    let stable = true;
    if (entry.read) {
      // A list that grows from a short one can become long.
      if (result === SHORT) result = FULL;
      entry.views = result;
      stable =
        key(compute(isMixed)) === key(result) && entry.isMixed === isMixed;
    }
    forms.pop();
    return stable ? result : undefined;
  }

  /** What a variable holds after an assignment of the value of `n`. */
  function stored(n: Node, env: Environment): Views | undefined {
    const views = valueOf(n, env);
    if (!views?.length) return views;
    const [{ reads, long }] = views;
    if (reads === false) return views;
    if (long) {
      // Comparing two lists can compute both before it builds the view.
      // Their names then disappear and a store preserves the view.
      if (COMPARISONS.has(operator(n))) {
        const inputs = operands(n).filter((x) => !isScalarValue(x));
        if (inputs.length > 1 && inputs.some((x) => mathHeads.has(operator(x))))
          return;
      }
      lists.set(n, 'stored');
      return reads ? listOf(views) : [{ ...views[0], reads: false }];
    }
    if (!reads) return;
    const list = listOf(views);
    if (list || views.some((v) => v.range || v.holds)) return list;
    return FULL;
  }

  function binding(n: Node) {
    const index = references.get(n);
    return index === undefined ? undefined : bindings[index];
  }

  function isLibrary(n: Node): boolean {
    return (binding(n)?.kind ?? 'library') === 'library';
  }

  function isConstant(index: number): boolean {
    const declaration = facts.definition(index);
    if (!declaration || bindings[index].mutable) return false;
    const attributes = operands(declaration).at(-1)!;
    return operands(attributes).some(
      (p) => symbol(operands(p)[0]) === 'constant'
    );
  }

  /** Whether `n` is the name of a parameter or of a loop variable where it is
   * declared, also in a pattern: `(a, b)` in `for (a, b) in pairs`, but not in
   * the value `[(a, b) for b in xs]`. */
  function isDeclared(n: Node): boolean {
    let child = n;
    let parent = parents.get(n);
    while (
      parent &&
      ['Tuple', 'Typed', 'Optional'].includes(operator(parent))
    ) {
      // The other operand of these is a type or a default value.
      if (operator(parent) !== 'Tuple' && operands(parent)[0] !== child)
        return false;
      child = parent;
      parent = parents.get(parent);
    }
    if (!parent) return false;
    const position = operands(parent).indexOf(child);
    return operator(parent) === 'Function'
      ? position > 0
      : operator(parent) === 'Element' && position === 0;
  }

  /** Whether the names in a view include a variable that is bound outside
   * it. The value of a local that is only the source of the view has already
   * replaced its name (`replaced`), and so has the value of a parameter that
   * `env` says is replaced. */
  function readsVariable(
    view: Node,
    replaced?: Node,
    computed = false,
    env = EMPTY
  ): boolean {
    const inside = new Set<Node>();
    const own = new Set<number>();
    const names = new Set<string>();
    const collect = (n: Node, source: boolean): void => {
      if (computed && n === replaced) return;
      source ||= n === replaced;
      if (source) inside.add(n);
      const index = references.get(n);
      if (index !== undefined && isDeclared(n)) {
        own.add(index);
        names.add(bindings[index].name);
      }
      for (const child of operands(n)) collect(child, source);
    };
    collect(view, false);
    let result = false;
    const visit = (n: Node): void => {
      if (computed && n === replaced) return;
      const index = references.get(n);
      if (index !== undefined && !own.has(index)) {
        const { kind, form } = bindings[index];
        const variable =
          kind === 'external' ||
          ((kind === 'program' || kind === 'local') &&
            form !== 'function' &&
            form !== 'type' &&
            !isConstant(index) &&
            (bindings[index].mutable || !env.get(index)?.replaced));
        if (variable && !(kind === 'local' && inside.has(n))) result = true;
      }
      for (const child of operands(n)) visit(child);
    };
    visit(view);
    if (result) return true;
    // The interpreter compares names: `map(x => x + 1, xs)` reads the
    // variable `x` of the program, also when it is declared later.
    return bindings.some(
      (b, index) =>
        names.has(b.name) &&
        !own.has(index) &&
        (b.kind === 'external' ||
          (b.form !== 'function' &&
            !isConstant(index) &&
            (b.kind === 'program' ||
              (b.kind === 'local' &&
                (b.mutable || !env.get(index)?.replaced) &&
                isVisible(index, view)))))
    );
  }

  /** Whether `n` is in the function, the block or the loop that declares a
   * local name. */
  function isVisible(index: number, n: Node): boolean {
    // `let (i, j) = …` declares each name of the tuple.
    const isInDeclare = (x: Node): boolean => {
      let parent = parents.get(x);
      while (parent && ['Tuple', 'Typed'].includes(operator(parent)))
        parent = parents.get(parent);
      return parent !== undefined && operator(parent) === 'Declare';
    };
    const name = facts
      .matched(index)
      .find((x) => isDeclared(x) || isInDeclare(x));
    let scope = name && parents.get(name);
    while (scope && !SCOPES.has(operator(scope))) scope = parents.get(scope);
    for (let x: Node | undefined = n; scope && x; x = parents.get(x))
      if (x === scope) return true;
    return false;
  }

  /** The elements of a source that is an ordered list. */
  function elementsOf(
    n: Node,
    env: Environment,
    value = () => valueOf(n, env)
  ): Views | undefined {
    const type = typeOf(n);
    if (type !== undefined && isSubtype(type, 'set')) return;
    if (type !== undefined && isScalar(collectionElementType(type)))
      return FULL;
    return inner(value());
  }

  // The fields that the program changes, in any object.
  const writtenFields = new Set<string>();
  for (const n of parents.keys())
    if (['Assign', 'AddTo', 'Swap'].includes(operator(n)))
      addFields(operands(n)[0]);

  function addFields(target: Node): void {
    if (operator(target) === 'Field')
      writtenFields.add(stringValue(operands(target)[1]) ?? '');
    operands(target).forEach(addFields);
  }

  // The names and the functions that `sourcesOf()` is following.
  const following = new Set<Node | number>();
  let sourceDepth = 0;

  /** Where the value of `n` comes from: functions, functions of the library,
   * records and lists. The search follows the names, the branches, the fields
   * and the calls of the program. The result is undefined when a source is not
   * known. */
  function sourcesOf(n: Node, env: Environment): Sources | undefined {
    // A field can hold another field of the same parameter, with no end.
    if (sourceFuel-- <= 0 || sourceDepth >= 100) return;
    sourceDepth++;
    const sources = findSources(n, env);
    sourceDepth--;
    return sources;
  }

  function findSources(n: Node, env: Environment): Sources | undefined {
    n = pipes.pipedValue(n);
    const head = operator(n);
    if (!head) {
      const index = references.get(n);
      if (index === undefined) return;
      return bindings[index].kind === 'library'
        ? [{ node: n, env: EMPTY }]
        : heldBy(index, env);
    }
    if (layouts.has(head)) return [{ node: n, env }];
    const args = operands(n);
    if (isLibrary(n)) {
      if (['Function', 'Dictionary', 'List'].includes(head))
        return [{ node: n, env }];
      if (head === 'Field' || head === 'At')
        return args.length === 2 ? partsOf(args[0], args[1], env) : undefined;
      const branches = branchesOf(n);
      if (branches.length) return union(branches.map((x) => sourcesOf(x, env)));
      if (head !== 'MemberCall' && head !== 'Apply') return;
    }
    const given = argumentsOf(n);
    if (given.some((x) => operator(x) === 'Spread')) return;
    const functions = functionsCalled(n, env);
    if (!functions) return;
    const values = given.map((x) => ({
      sources: sourcesOf(actual(x), env),
      replaced: readsNothing(actual(x), env),
    }));
    return union(functions.map((fn) => resultSources(fn, values)));
  }

  /** Whether the value of an argument is known to read no variable. */
  function readsNothing(n: Node, env: Environment): boolean {
    if (isScalarValue(n)) return true;
    const sources = sourcesOf(n, env);
    if (sources?.some((x) => holdsFunction(x.node)))
      return sources.every(({ node, env }) =>
        operator(node) === 'Function'
          ? !readsVariable(node, undefined, false, env)
          : !operator(node) && isLibrary(node)
      );
    const views = valueOf(n, env);
    return !!views && views.every((v) => v.reads === false);
  }

  /** The sources of the value of a call of `fn`. */
  function resultSources(
    { node, env }: Source,
    args: readonly Argument[]
  ): Sources | undefined {
    // A recursive call can receive another function.
    if (operator(node) !== 'Function' || following.has(node)) return;
    const local = bind(node, args, env, true);
    if (!local) return;
    following.add(node);
    const sources = sourcesOf(operands(node)[0], local);
    following.delete(node);
    return sources?.map((x) => ({ ...x, returned: true }));
  }

  /** Whether the program gives another value to a name. An assignment to a
   * field changes the object that the name holds. */
  function isReplaced(index: number): boolean {
    if (!bindings[index].mutable) return false;
    const fields = facts.matched(index).filter((name) => {
      const field = parents.get(name);
      const write = field && parents.get(field);
      return (
        write &&
        operator(field) === 'Field' &&
        ['Assign', 'AddTo'].includes(operator(write)) &&
        operands(write)[0] === field
      );
    });
    return fields.length !== facts.writeCount(index);
  }

  /** The sources of the value of a name of the program. */
  function heldBy(index: number, env: Environment): Sources | undefined {
    if (isReplaced(index)) return;
    const given = env.get(index)?.sources;
    if (given) return given;
    const { form } = bindings[index];
    if (following.has(index)) return;
    let values: readonly Node[] | undefined;
    // A recursive call that gives a parameter to itself adds no source.
    if (form === 'parameter')
      values = received(index)
        ?.map((x) => x.node)
        .filter((x) => operator(x) || references.get(x) !== index);
    else {
      const definition = facts.definition(index);
      if (!definition) return;
      const value =
        form === 'function' ? operands(definition)[1] : initializer(definition);
      if (value !== undefined) values = [value];
    }
    if (!values?.length) return;
    following.add(index);
    // The value reads the names of its own definition only.
    const sources = union(values.map((x) => sourcesOf(x, EMPTY)));
    following.delete(index);
    return sources;
  }

  /** The sources of a field or an element of `n`. */
  function partsOf(n: Node, part: Node, env: Environment): Sources | undefined {
    const name = stringValue(part) ?? machineValue(part);
    if (name === null) return;
    if (typeof name === 'string')
      if (writtenFields.has(name) || methods.has(name)) return;
    const records = sourcesOf(n, env);
    return (
      records &&
      union(
        records.map((record) => {
          const parts = partOf(record, name);
          return record.returned
            ? parts?.map((x) => ({ ...x, returned: true }))
            : parts;
        })
      )
    );
  }

  function partOf(
    { node, env }: Source,
    name: string | number
  ): Sources | undefined {
    const head = operator(node);
    const items = operands(node);
    if (typeof name === 'number') {
      if (head !== 'List' || items.some((x) => operator(x) === 'Spread'))
        return;
      const item = items[name - 1];
      return item === undefined ? undefined : sourcesOf(item, env);
    }
    const fields = layouts.get(head)?.fields;
    if (head !== 'Dictionary' && !fields) return;
    // The last item that has the name gives the field.
    for (let i = items.length - 1; i >= 0; i--) {
      const item = items[i];
      if (operator(item) === 'Spread')
        return partsOf(operands(item)[0], { str: name }, env);
      const isPair = ['KeyValuePair', 'NamedArgument'].includes(operator(item));
      const label = isPair ? stringValue(operands(item)[0]) : fields?.[i];
      if (label === null || label === undefined) return;
      if (label === name)
        return sourcesOf(isPair ? operands(item)[1] : item, env);
    }
    return;
  }

  /** The functions that the call `n` can run. */
  function functionsCalled(n: Node, env: Environment): Sources | undefined {
    if (!isLibrary(n)) return heldBy(references.get(n)!, env);
    const [a, b] = operands(n);
    return operator(n) === 'MemberCall'
      ? partsOf(a, b, env)
      : sourcesOf(a, env);
  }

  /** The operands that the call `n` gives to its function. */
  function argumentsOf(n: Node): readonly Node[] {
    if (!isLibrary(n)) return operands(n);
    return operands(n).slice(operator(n) === 'MemberCall' ? 2 : 1);
  }

  /** Whether an expression is a function or holds one. */
  function holdsFunction(n: Node): boolean {
    if (!operator(n))
      return references.has(n) && (isLibrary(n) || isFunction(n));
    return operator(n) === 'Function' || operands(n).some(holdsFunction);
  }

  function argument(n: Node, env: Environment): Argument {
    n = pipes.pipedValue(n);
    const index = operator(n) ? undefined : references.get(n);
    const given =
      index === undefined || bindings[index].mutable
        ? undefined
        : env.get(index);
    const views = valueOf(n, env);
    const sources =
      given?.sources ?? (isScalar(typeOf(n)) ? undefined : sourcesOf(n, env));
    return {
      views,
      elements: given?.elements ?? elementsOf(n, env, () => views),
      // A recursive call often gives another part of a record of values.
      sources: sources?.some((x) => holdsFunction(x.node))
        ? sources
        : undefined,
    };
  }

  /** The names that the body of a function reads in one call. `isReturned`
   * tells that they are for a function that the call returns. */
  function bind(
    fn: Node,
    args: readonly Argument[],
    env: Environment,
    isReturned = false
  ): Environment | undefined {
    const local = new Map(env);
    for (const [i, param] of operands(fn).slice(1).entries()) {
      if (i >= args.length && operator(param) !== 'Optional') return;
      const binder = references.get(parameterName(param));
      if (binder === undefined) continue;
      const initial = operands(param)[1];
      const given = args[i] ?? argument(initial, EMPTY);
      const replaced =
        isReturned && (args[i]?.replaced ?? readsNothing(initial, EMPTY));
      local.set(binder, { ...given, replaced });
    }
    return local;
  }

  /** The value of a call of the function `fn`. */
  function callback(
    fn: Node,
    args: readonly Argument[],
    env: Environment
  ): Views | undefined {
    if (operator(fn) !== 'Function') return resultOf(sourcesOf(fn, env), args);
    const local = bind(fn, args, env);
    if (!local) return;
    const compute = (isMixed: boolean) => {
      if (!isMixed) return valueOf(operands(fn)[0], local);
      // With no sources, a parameter holds what all its calls give.
      const values = args.map(({ views }) => ({ views }));
      return valueOf(operands(fn)[0], bind(fn, values, EMPTY)!);
    };
    return settle(fn, compute, args, env);
  }

  /** The value of a call of one of these functions. There is no `call` for a
   * function that an operator such as `map` calls. */
  function resultOf(
    functions: Sources | undefined,
    args: readonly Argument[],
    call?: Call
  ): Views | undefined {
    if (!functions?.length) return;
    return join(
      functions.map(({ node, env, returned }) => {
        if (operator(node) !== 'Function')
          return libraryResult(node, args, call);
        const views = callback(node, args, env);
        // When a call returned the function, it is not always known whether the
        // interpreter replaced each name that the view reads.
        if (!returned || !views?.[0]?.reads) return views;
        if (views[0].long) return recordsViews ? undefined : views;
        return [{ ...views[0], reads: undefined }, ...views.slice(1)];
      })
    );
  }

  /** The value of a call of a function of the library that a name holds. The
   * call computes its arguments first, with the effects of their elements. */
  function libraryResult(
    fn: Node,
    [list, other]: readonly Argument[],
    call?: Call
  ): Views | undefined {
    const name = operator(fn) ? undefined : binding(fn)?.name;
    if (!name || !list?.elements) return;
    if (call && !other && mathHeads.has(name))
      return heldArithmetic(name, call, list);
    if (ELEMENTS.has(name))
      return other && WITH_DEFAULT.has(name)
        ? join([list.elements, other.views])
        : list.elements;
    if (!PLAIN_VIEWS.has(name)) return;
    const holds = canHoldRange(list.elements);
    const reads = readsOf(list.views);
    if (recordsViews) {
      if (!call || !callsOnly(call, (x) => PLAIN_VIEWS.has(x))) return;
      return lazyView(call.node, reads, list.elements);
    }
    return [{ reads, holds }, ...list.elements];
  }

  /** Whether each function that the program can call at `call` is a function
   * of the library with such a name. The runtime makes one record for all. */
  function callsOnly(call: Call, test: (name: string) => boolean): boolean {
    const functions = call.isStage
      ? sourcesOf(call.callee, EMPTY)
      : functionsCalled(call.callee, EMPTY);
    return (
      !!functions?.length &&
      functions.every(({ node }) => {
        const name = operator(node) ? undefined : binding(node)?.name;
        return name !== undefined && test(name);
      })
    );
  }

  /** The value of a call of a function such as `abs` that a name holds, with
   * one list of numbers. The interpreter computes the result at once, unless
   * the list is a range or a view of more than 100 elements, or the function
   * is one such as `sign` (`isComputedAtOnce()`). */
  function heldArithmetic(
    name: string,
    call: Call,
    { views, elements }: Argument
  ): Views | undefined {
    const { node, args, env } = call;
    if (!views || elements !== FULL || views[0]?.holds) return;
    const atOnce = isComputedAtOnce(name);
    if (atOnce && !views.length) return FULL;
    if (args.length !== 1 || !callsOnly(call, (x) => mathHeads.has(x))) return;
    // Another call of the function around it can give a list to this call.
    const all = valueOf(args[0], EMPTY);
    if (all === SHORT) return SHORT;
    if (!all || (atOnce && !all.length)) return;
    // One record cannot describe `abs` and `sign` of the same list.
    if (
      (!all.length || all[0].long) &&
      !callsOnly(call, (x) => isComputedAtOnce(x) === atOnce)
    )
      return;
    let origin: Origin = 'cells';
    if (atOnce && all[0].long) {
      // Only a direct call reads the record of its operand.
      const direct = node === call.callee ? !isLibrary(node) : call.isStage;
      if (!direct) return;
      origin = 'mapped';
    }
    const named = isResultOfFunction(node) || keepsName(args[0], env);
    setOrigin(node, { origin, named });
    const reads = typeof named === 'boolean' ? named : undefined;
    return [{ reads, long: true }];
  }

  /** Whether a view of a value that is computed first keeps a name. */
  function readsOf(views: Views | undefined): boolean | undefined {
    return views?.length ? views[0].reads : views && false;
  }

  function variable(n: Node, env: Environment): Views | undefined {
    const index = references.get(n);
    // A constant of the library is a scalar or a set.
    if (index === undefined || bindings[index].kind === 'library') return FULL;
    const { form, mutable } = bindings[index];
    const given = mutable ? undefined : env.get(index);
    if (given && 'views' in given) return given.views;
    if (form === 'parameter') return parameterValue(index);
    if (form !== 'variable' && form !== 'loop') return;
    const targets = facts.matched(index);
    return settle(targets[0], () => {
      const values: (Views | undefined)[] = [];
      let writes = 0;
      for (const name of targets) {
        // The target can be a part of a tuple, or a cell of the variable.
        let target = name;
        let part = false;
        let cell = false;
        let parent = parents.get(name);
        while (parent && ['Tuple', 'Typed', 'At'].includes(operator(parent))) {
          if (operands(parent)[0] !== target && operator(parent) !== 'Tuple')
            break;
          part ||= operator(parent) === 'Tuple';
          cell ||= operator(parent) === 'At';
          target = parent;
          parent = parents.get(target);
        }
        if (!parent || operands(parent)[0] !== target) continue;
        const head = operator(parent);
        let value: Views | undefined;
        if (head === 'Declare') {
          const first = initializer(parent);
          if (first === undefined) continue;
          value = stored(first, env);
        } else if (head === 'Assign') {
          writes++;
          value = stored(operands(parent)[1], env);
          // `(xs[1], xs[2]) := (1, 2)` makes a copy for each cell.
          if (part && cell && isFull(value)) {
            values.push(longView(parents.get(name)!, 'rebuilt', false));
            continue;
          }
        } else if (head === 'AddTo') {
          writes++;
          values.push(added(parent, env));
          continue;
        } else if (head === 'Element')
          value = elementsOf(operands(parent)[1], env);
        else continue;
        if (part && value === HOLDS) value = ITEM;
        values.push((part || cell) && value?.length ? undefined : value);
      }
      return writes === facts.writeCount(index) ? join(values) : undefined;
    });
  }

  /** The expressions whose value `n` can give, for an operator that selects. */
  function branchesOf(n: Node): readonly Node[] {
    const args = operands(n);
    switch (operator(n)) {
      case 'If':
        return args.slice(1);
      case 'Match':
        return args.slice(1).map((x) => operands(x).at(-1)!);
      case 'Coalesce':
        return args;
      case 'Block':
        return args.slice(-1);
      case 'Typed':
        return args.slice(0, 1);
    }
    return [];
  }

  /** Make the runtime record each branch of `n` that gives a view which an
   * assignment keeps. The result is false when a branch gives a view and it is
   * not known whether the view keeps a name. */
  function recordsBranches(n: Node, env: Environment): boolean {
    const branches = branchesOf(n);
    if (branches.length)
      return branches.map((x) => recordsBranches(x, env)).every(Boolean);
    const view = valueOf(n, env)?.[0];
    if (!view || view.long || view.range || view.reads) return true;
    if (view.reads === undefined) return false;
    setOrigin(n, { origin: 'cells', named: false });
    return true;
  }

  /** What the target of `+=` holds after the statement `n`, which is also the
   * value of `n`. The interpreter computes both operands before it adds them,
   * so only a view that is the value of the right side can keep a name. */
  function added(n: Node, env: Environment): Views | undefined {
    const [target, increment] = operands(n);
    if (operator(target) === 'At') return longView(n, 'rebuilt', false);
    if (isScalarValue(target) && isScalarValue(increment)) return FULL;
    const x = valueOf(target, env);
    let y = valueOf(increment, env) ?? recordedName(increment);
    // `views()` tries again, with the values that the runtime records.
    if (!y && !usesRecords && isLoose(increment)) return;
    const isView = (v: Views | undefined) =>
      v !== undefined && v.length > 0 && !v[0].long;
    // One branch can give a `reverse`, and another one a list, or a view that
    // keeps a name.
    if (!y || (isView(y) && y[0].reads === undefined)) {
      if (!recordsBranches(increment, env)) return;
      y = undefined;
    }
    if (x === SHORT || y === SHORT) return FULL;
    // The assignment lists a view that keeps a name.
    if (isView(y) && y![0].reads) return FULL;
    const always = isView(x) || isView(y);
    if (!always && !x?.length && isFull(y)) {
      const type = typeOf(target);
      const element = type && collectionElementType(type);
      if (!isUnknown(element) && isSubtype(element!, 'number')) return FULL;
    }
    longOrigins.set(n, { origin: always ? 'cells' : 'added', named: false });
    return [{ reads: false, long: true }];
  }

  // Direct named arguments are admitted only in their declared
  // position. Attach preview marks to the value emitted at the call.
  function actual(x: Node) {
    return operator(x) === 'NamedArgument' ? operands(x)[1] : x;
  }

  /** The name of a parameter with a type or a default value. */
  function parameterName(param: Node): Node {
    while (['Typed', 'Optional'].includes(operator(param)))
      param = operands(param)[0];
    return param;
  }

  function annotated(index: number): Node | undefined {
    return facts
      .matched(index)
      .map((x) => parents.get(x))
      .find((p) => p && operator(p) === 'Typed');
  }

  /** The calls of the function that is the value of `definition`. A variable
   * that keeps its first value can hold the function, or another name of it.
   * Undefined when the function has a use that is not a call. */
  function callsOf(definition: Node): readonly Node[] | undefined {
    const [name] = operands(definition);
    if (operator(definition) !== 'DefineFunction') {
      const index = references.get(name);
      if (operator(definition) !== 'Declare' || index === undefined) return;
      if (bindings[index].mutable) return;
    }
    const calls: Node[] = [];
    for (const use of facts.completeUses(name) ?? [undefined]) {
      const holder = use && !operator(use) && declarationOf(use);
      const found = holder ? callsOf(holder) : use && [use];
      if (!found) return;
      calls.push(...found);
    }
    return calls;
  }

  /** The declaration of the variable whose first value is `n`. */
  function declarationOf(n: Node): Node | undefined {
    const attributes = parents.get(parents.get(n) ?? n);
    const declaration = attributes && parents.get(attributes);
    return declaration &&
      operator(declaration) === 'Declare' &&
      initializer(declaration) === n
      ? declaration
      : undefined;
  }

  /** What each call of its function gives to a parameter: an argument, or the
   * default value. `written` is the operand that the call emits, which is `_`
   * for a piped value. Undefined when a call is not known. */
  function received(
    index: number
  ): { node: Node; written: Node; given: boolean }[] | undefined {
    let param: Node | undefined;
    let fn: Node | undefined;
    for (const name of facts.matched(index)) {
      param = name;
      fn = parents.get(name);
      while (fn && ['Typed', 'Optional'].includes(operator(fn))) {
        param = fn;
        fn = parents.get(fn);
      }
      if (fn && operator(fn) === 'Function' && operands(fn)[0] !== param) break;
      fn = undefined;
    }
    const parent = fn && parents.get(fn);
    if (!fn || !param || !parent) return;
    const definition =
      operator(parent) === 'DefineFunction' ? parent : declarationOf(fn);
    const position = operands(fn).indexOf(param) - 1;
    const uses = definition && callsOf(definition);
    if (position < 0 || !uses) return;
    const initial = operator(param) === 'Optional' && operands(param)[1];
    const result: { node: Node; written: Node; given: boolean }[] = [];
    for (const call of uses) {
      // A pipe supplies one of the arguments of its stage.
      const pipe = parents.get(call);
      const isStage =
        pipe && operator(pipe) === 'Pipe' && operands(pipe)[0] !== call;
      if (isStage && pipes.hasMixedSlots(pipe)) {
        metPipe = true;
        return;
      }
      const args = isStage ? pipes.stageArguments(pipe) : operands(call);
      if (!args) return;
      if (!operator(call) || args.some((x) => operator(x) === 'Spread')) return;
      const given = args[position] !== undefined;
      const written = given ? actual(args[position]) : initial;
      if (!written) return;
      result.push({ node: pipes.pipedValue(written), written, given });
    }
    return result;
  }

  /** The value of a parameter, when each call of its function is known and
   * they agree. */
  function parameterValue(index: number): Views | undefined {
    if (bindings[index].mutable) return;
    const annotation = annotated(index);
    const text = annotation && stringValue(operands(annotation)[1]);
    if (text && isScalar(writtenType(text))) return FULL;
    const values = received(index);
    if (!values?.length) return;
    return settle(facts.matched(index)[0], () =>
      join(values.map(({ node }) => valueOf(node, EMPTY)))
    );
  }

  /** A list literal computes each view that it holds into a list, but keeps a
   * range. */
  function literal(
    items: readonly Node[],
    env: Environment
  ): Views | undefined {
    let result = FULL;
    for (const item of items) {
      if (['KeyValuePair', 'NamedArgument'].includes(operator(item))) {
        const value = literal([operands(item)[1]], env);
        if (!value) return;
        if (value === HOLDS) result = HOLDS;
        continue;
      }
      const spread = operator(item) === 'Spread';
      const views = valueOf(spread ? operands(item)[0] : item, env);
      if (!spread && (canHoldRange(views) || isRange(views))) {
        result = HOLDS;
        continue;
      }
      const list = listOf(views);
      if (!list) return;
      if (list === HOLDS) result = HOLDS;
      if (views![0]?.long) {
        lists.set(item, 'listed');
        continue;
      }
      const direct = operator(item) && isLibrary(item);
      if (views!.length && !spread && (views![0].range || !direct)) return;
    }
    return result;
  }

  function view(
    n: Node,
    reads: boolean | undefined,
    elements: Views | undefined
  ): Views | undefined {
    const node = boxed(n);
    if (!elements || !node) return;
    // An effect must happen once, so the elements are computed and kept.
    if (hasEffect(n, node)) {
      const kept = keepsEffect(n);
      if (kept === undefined || elements.some((v) => v.range)) return;
      if (kept)
        return canHoldRange(elements) || elements.some((v) => v.holds)
          ? HOLDS
          : FULL;
    }
    if (recordsViews) return lazyView(n, reads, elements);
    return [{ reads, holds: canHoldRange(elements) }, ...elements];
  }

  /** Make the runtime record the value of `n`. A node that always gives a view
   * keeps that record. */
  function setOrigin(n: Node, origin: LongOrigin): void {
    if (longOrigins.get(n)?.origin !== 'lazy') longOrigins.set(n, origin);
  }

  /** The value of `n`, which is always a view, for a program that has a list in
   * another branch. The runtime must know whether an assignment lists it. */
  function lazyView(
    n: Node,
    reads: boolean | undefined,
    elements: Views
  ): Views | undefined {
    if (reads === undefined || conflicts.has(n)) return;
    const known = longOrigins.get(n);
    if (known?.origin === 'lazy' && known.named !== reads) {
      conflicts.add(n);
      return;
    }
    setOrigin(n, { origin: 'lazy', named: reads });
    return [{ reads, long: true, holds: canHoldRange(elements) }, ...elements];
  }

  /** The value of a call that gives a long view or a list. The runtime adds
   * the names that a long view among the operands keeps. */
  function longView(
    n: Node,
    origin: Origin,
    reads: boolean | undefined,
    named: LongOrigin['named'] = reads === true,
    holds = false
  ): Views {
    const call = maker(n);
    const known = longOrigins.get(call)?.origin;
    // One call gives a view with no record, and another one a value to test.
    if (
      (origin === 'cells' && isTestedOrigin(known)) ||
      (known === 'cells' && isTestedOrigin(origin))
    ) {
      needsRecords.add(call);
      if (untested.has(call)) origin = 'cells';
    }
    // One call of a function can give a view to an operator that another call
    // gives a list or a view. The runtime then reads the operand of each call.
    if (usesRecords && origin === 'mapped') readsOperand.add(call);
    else if (origin === 'cells' && readsOperand.has(call)) origin = 'mapped';
    // Another pass, or another call of the function, gives a list to the
    // operator. The runtime then also reads the operands.
    else if (origin === 'cells' && known === 'named') origin = 'named';
    setOrigin(call, { origin, named });
    return [{ reads, long: true, holds }];
  }

  /** The node of the call that makes the value of `n`: for a pipe, its stage,
   * unless the stage is only the name of a function. */
  function maker(n: Node): Node {
    const stage = operator(n) === 'Pipe' ? operands(n)[1] : n;
    return operator(stage) ? stage : n;
  }

  /** Whether an operator maps over a list operand. */
  function mapsCells(n: Node, head: string): boolean {
    if (mathHeads.has(head) || COMPARISONS.has(head) || head === 'String')
      return true;
    if (LISTS.has(head) || TENSORS.has(head) || TRANSPARENT.has(head))
      return false;
    return boxed(n)?.operatorDefinition?._mapsEveryOperand === true;
  }

  /** The canonical form of the outer operator that merges the arithmetic `n`
   * with its own operands: `xs + xs^2` in `xs + xs^2 + 3`. The operands of such
   * an operator have no expression that `boxed()` finds. */
  function mergedIn(n: Node): Expression | undefined {
    let node: Expression | undefined;
    for (let x: Node | undefined = n; x && !node; x = parents.get(x)) {
      if (!mathHeads.has(operator(x)) || !isLibrary(x)) return;
      node = boxed(x);
      if (node && x === n) return;
    }
    return node && mathHeads.has(node.operator) ? node : undefined;
  }

  /** Whether the lazy result of an operator that maps over `n` keeps the name
   * of a variable. The interpreter replaces a scalar with its value, and
   * computes the operand of a function that gives a list. When the type of a
   * variable is not known, it can hold a scalar or a list: the result is the
   * tests to make. */
  function keepsName(n: Node, env: Environment): LongOrigin['named'] {
    if (isScalarValue(n)) return false;
    // The interpreter keeps `_` in the result, as the name of the piped list.
    if (pipes.pipedValue(n) !== n)
      return isUnknown(typeOf(n)) ? [{ names: [n], test: 'list' }] : true;
    const head = operator(n);
    if (!head)
      return isReplacedInCall(n) ? nameKeepsName(n) : writtenNameKeepsName(n);
    const views = valueOf(n, env);
    // The interpreter keeps a call of `append` or `join` as it is written, also
    // when the call adds to a list and its value prints in full.
    if (views?.length === 0) return isWrittenJoin(n) && readsVariable(n);
    if (!isLibrary(n)) return views?.[0].reads === true || readsVariable(n);
    if (mathHeads.has(head) && views?.[0].reads === false) return false;
    if (!mapsCells(n, head)) return readsVariable(n);
    const args = operands(n);
    const values = args.map((x) => valueOf(x, env));
    return ordersComputedList(head, args, values)
      ? anyOf(args.map((x) => valueKeepsName(x, env)))
      : operandsKeepName(n, env);
  }

  /** `keepsName()` for a name that the interpreter keeps as it is written. */
  function writtenNameKeepsName(n: Node): LongOrigin['named'] {
    if (!readsVariable(n)) return false;
    return isUnknown(typeOf(n)) ? [{ names: [n], test: 'list' }] : true;
  }

  /** Whether `n` is a name of a function or a block, in an argument of a call
   * of a function of the program. The interpreter replaces the name with its
   * value before the call, because the called function cannot read it. A
   * function of the library that a name holds keeps the argument as written. */
  function isReplacedInCall(n: Node): boolean {
    if (binding(n)?.kind !== 'local') return false;
    for (let x = parents.get(n); x; x = parents.get(x)) {
      const head = operator(x);
      if (!isLibrary(x) || head === 'MemberCall' || head === 'Apply')
        return !!functionsCalled(x, EMPTY)?.every(
          (fn) => operator(fn.node) === 'Function'
        );
      if (!mathHeads.has(head)) return false;
    }
    return false;
  }

  /** Whether `n` is a call of `append` or `join` that an operator maps over
   * as it is written. The interpreter computes the call first when it does not
   * know that the operand is a list, as for a parameter with no type, and when
   * the call has an effect. */
  function isWrittenJoin(n: Node): boolean {
    const node = boxed(n);
    return (
      JOINS.has(operator(n)) &&
      isLibrary(n) &&
      !!node &&
      !isComputedCall(node) &&
      !hasEffect(n, node)
    );
  }

  /** Whether `n` is such a call, and gives a list that prints in full. */
  function isJoinedList(n: Node, env: Environment): boolean {
    return isWrittenJoin(n) && valueOf(n, env)?.length === 0;
  }

  function isUnknown(type: Type | undefined): boolean {
    return type === undefined || type === 'unknown' || type === 'any';
  }

  /** The terms of a sum, as the canonical form of the sum holds them: it
   * merges the inner sums, and a subtraction changes the sign of each term of
   * its second operand. A minus sign before a sum keeps the sum. */
  function termsOf(n: Node, negated = false): readonly Term[] {
    const [a, b] = operands(n);
    if (isLibrary(n))
      switch (operator(n)) {
        case 'Add':
          return operands(n).flatMap((x) => termsOf(x, negated));
        case 'Subtract':
          return [...termsOf(a, negated), ...termsOf(b, !negated)];
        case 'Negate':
          if (negated) return termsOf(a);
          if (operator(a) === 'Negate' && isLibrary(a))
            return termsOf(operands(a)[0]);
      }
    return [{ node: n, negated }];
  }

  function isSum(n: Node): boolean {
    return isLibrary(n) && ['Add', 'Subtract'].includes(operator(n));
  }

  /** The factors of a product, as its canonical form holds them: it merges the
   * inner products, and moves the signs and the written integer divisors to one
   * number. A quotient by a decimal, `rs / 2.0`, stays a factor of its own. */
  function factorsOf(n: Node): readonly Term[] {
    const [a, b] = operands(n);
    if (isLibrary(n))
      switch (operator(n)) {
        case 'Multiply':
          return operands(n).flatMap(factorsOf);
        case 'Negate':
          return factorsOf(a);
        case 'Divide':
          if (integerLiteral(b)) return factorsOf(a);
      }
    return [{ node: n, negated: false }];
  }

  /** Whether the canonical form `x` of a term is a call that must be computed
   * before the sum or the product around it: `xs^2` or `max(xs)`, but not a
   * name, a number, a list literal or a generator such as `1..110`. */
  function isComputedCall(x: Expression): boolean {
    return (
      isFunctionCall(x) &&
      !(x.operatorDefinition?.collection && x.isIndexedCollection)
    );
  }

  /** Whether a term of the sum or the product `n` is a computed call. */
  function hasComputedCall(n: Node, terms: readonly Term[]): boolean {
    const node = boxed(n);
    if (
      node &&
      isFunctionCall(node) &&
      ['Add', 'Multiply'].includes(node.operator)
    )
      return node.ops.some(isComputedCall);
    // `boxed()` finds no expression for a sum that an outer sum merges.
    return terms.some(({ node, negated }) => {
      if (isWrittenNumber(node)) return false;
      const x = boxed(node);
      return negated || (x ? isComputedCall(x) : operator(node) !== '');
    });
  }

  /** `valueKeepsName()` for a term with a minus sign. The interpreter computes
   * the negation of a list of integers or of doubles at once. The negation of
   * any other list or generator is a view that keeps its names. */
  function negationKeepsName(n: Node, env: Environment): LongOrigin['named'] {
    const x = boxed(n);
    if (operator(n) && (!x || isComputedCall(x))) return valueKeepsName(n, env);
    return numberKind(n) && isFull(valueOf(n, env)) ? false : keepsName(n, env);
  }

  function isPoint(type: Type | undefined): boolean {
    return !isUnknown(type) && type !== 'never' && isSubtype(type!, 'tuple');
  }

  /** Whether a term of a sum is a point. */
  function hasPoint(terms: readonly { node: Node }[]): boolean {
    return terms.some(({ node }) => isPoint(typeOf(node)));
  }

  function isProduct(n: Node): boolean {
    return isLibrary(n) && operator(n) === 'Multiply';
  }

  /** Whether the analysis knows if a value keeps a name: the value is a view
   * with known names, or a list that the interpreter computes at once. It does
   * not know this for a list of fractions such as `xs / 2`, or for a value that
   * is computed from one. The answer needs each call and each parameter in
   * `seen` one time only, because all of them must be known. */
  function isKnownValue(
    n: Node,
    env: Environment,
    seen = new Set<Node | number>()
  ): boolean {
    if (isScalarValue(n) || holdsPoints(n)) return true;
    const views = valueOf(n, env);
    const isView = !!views?.length && views[0].reads !== undefined;
    if (!isView && !(numberKind(n) && (views || isNeutralCall(n))))
      return false;
    if (isArithmetic(n))
      return operands(n).every((x) => isKnownValue(x, env, seen));
    if (!operator(n) || isLibrary(n)) return true;
    return readsOnce(
      n,
      seen,
      () => !!resultsOf(n)?.every((x) => isKnownValue(x, EMPTY, seen))
    );
  }

  /** `isKnownValue()` for a name. An assignment lists a view that keeps a name,
   * but a parameter can receive one, such as `xs / 2`. */
  function isKnownName(n: Node, seen: Set<Node | number>): boolean {
    const index = references.get(n);
    if (index === undefined || bindings[index].form !== 'parameter')
      return true;
    return readsOnce(index, seen, () =>
      (received(index) ?? []).every(({ node }) =>
        operator(node)
          ? isKnownValue(node, EMPTY, seen)
          : isKnownName(node, seen)
      )
    );
  }

  /** The result of `isKnown`, or true when `x` is read already. */
  function readsOnce(
    x: Node | number,
    seen: Set<Node | number>,
    isKnown: () => boolean
  ): boolean {
    if (seen.has(x) || checking.has(x)) return true;
    seen.add(x);
    checking.add(x);
    const result = isKnown();
    checking.delete(x);
    return result;
  }

  /** The expressions that give the value of a call of a function of the
   * program. Undefined when a function is not known. */
  function resultsOf(call: Node): readonly Node[] | undefined {
    const functions = functionsCalled(call, EMPTY);
    if (!functions?.every((x) => operator(x.node) === 'Function')) return;
    const leaves = (n: Node): readonly Node[] => {
      const branches = branchesOf(n);
      return branches.length ? branches.flatMap(leaves) : [n];
    };
    return functions.flatMap((x) => leaves(operands(x.node)[0]));
  }

  /** Whether a value is a list of points. The interpreter never computes
   * arithmetic on it at once. */
  function holdsPoints(n: Node): boolean {
    const type = typeOf(n);
    const element = type && collectionElementType(type);
    return !isUnknown(element) && isSubtype(element!, 'tuple');
  }

  function isNeutralCall(n: Node): boolean {
    return isArithmetic(n) && isNeutral(operator(n), operands(n));
  }

  /** The terms of a sum or a product `n`, when the interpreter replaces each
   * one with its value: a sum or a product that has a computed call or a point.
   * A term that is only a name is then a list with no name.
   * The interpreter maps over any other operands as they are written. The
   * result is `'unknown'` when a value is not known (`isKnownValue()`). */
  function computedTerms(
    n: Node,
    env: Environment
  ): readonly Term[] | 'unknown' | undefined {
    if (!isSum(n) && !isProduct(n)) return;
    const terms = isSum(n) ? termsOf(n) : factorsOf(n);
    // The form of a product that is subtracted has the minus sign.
    if (isSum(n) ? hasPoint(terms) : holdsScaledPoint(boxed(n) ?? mergedIn(n)))
      return terms;
    if (!hasComputedCall(n, terms)) return;
    const seen = new Set<Node | number>();
    return terms.every(({ node, negated }) =>
      operator(node) || negated
        ? isKnownValue(node, env, seen)
        : isKnownName(node, seen)
    )
      ? terms
      : 'unknown';
  }

  /** Whether the value of one of the `computedTerms()` keeps a name. */
  function termKeepsName(x: Term, env: Environment): LongOrigin['named'] {
    return x.negated
      ? negationKeepsName(x.node, env)
      : valueKeepsName(x.node, env);
  }

  /** Whether the lazy result of the operator `n`, which maps over its
   * operands, keeps the name of a variable. */
  function operandsKeepName(n: Node, env: Environment): LongOrigin['named'] {
    const terms = computedTerms(n, env);
    if (terms === 'unknown') {
      // The interpreter computes each term, so the list that `append` gives has
      // no name.
      const nodes = (isSum(n) ? termsOf(n) : factorsOf(n)).map((x) => x.node);
      const others = nodes.filter((x) => !isJoinedList(x, env));
      return anyKeepsName(
        others.length < nodes.length ? others : operands(n),
        env
      );
    }
    if (terms) return anyOf(terms.map((x) => termKeepsName(x, env)));
    if (isProduct(n))
      return anyKeepsName(
        factorsOf(n).map((x) => x.node),
        env
      );
    if (!isSum(n)) return anyKeepsName(operands(n), env);
    let nodes = termsOf(n).map((x) => x.node);
    // Only a point or a list of points can be added to a list of points. A
    // parameter with no declared type, for which the engine can infer `number`,
    // can hold a point, and the interpreter then computes each term.
    if (nodes.some((x) => isUnknown(typeOf(x)) || isScalar(typeOf(x))))
      nodes = nodes.filter((x) => !(holdsPoints(x) && isJoinedList(x, env)));
    const names = nodes.filter((x) => !operator(x) && readsVariable(x));
    // A name with no known type can hold a point.
    const kept = anyOf(names.map((x) => valueKeepsName(x, env)));
    const isRecorded =
      kept === false || (kept !== true && kept.every((x) => x.test === 'view'));
    if (
      names.length > 1 &&
      isRecorded &&
      names.some((x) => isUnknown(typeOf(x)))
    )
      return anyOf([
        [{ names, test: 'sum' }],
        ...nodes
          .filter((x) => !names.includes(x))
          .map((x) => keepsName(x, env)),
      ]);
    return anyKeepsName(nodes, env);
  }

  /** Whether the value of a term keeps the name of a variable. An assignment
   * lists a view that keeps one, so only a parameter can hold such a view. */
  function valueKeepsName(n: Node, env: Environment): LongOrigin['named'] {
    n = pipes.pipedValue(n);
    if (isScalarValue(n)) return false;
    if (!operator(n)) return nameKeepsName(n);
    const views = valueOf(n, env);
    if (views?.length) return views[0].reads ?? keepsName(n, env);
    if (isKnownValue(n, env))
      return !views && holdsPoints(n) && keepsName(n, env);
    // With no known type, the value of an arithmetic operator or of a call can
    // be a view of points.
    if (
      typeOf(n) !== undefined ||
      (isLibrary(n) && !mathHeads.has(operator(n)))
    )
      return views ? false : keepsName(n, env);
    return isLibrary(n) ? operandsKeepName(n, env) : readsVariable(n);
  }

  /** Whether all the numbers of a value are integers, or all are doubles, so
   * that the interpreter computes arithmetic on a list of them at once.
   * Undefined for exact fractions, roots and constants such as `pi`, for a mix,
   * and when it is not known. */
  function numberKind(n: Node): NumberKind | undefined {
    n = pipes.pipedValue(n);
    if (numberKinds.has(n)) return numberKinds.get(n);
    numberKinds.set(n, undefined);
    const result = findNumberKind(n);
    numberKinds.set(n, result);
    return result;
  }

  function commonKind(items: readonly Node[]): NumberKind | undefined {
    const kinds = items.map(numberKind);
    return kinds.every((x) => x === kinds[0]) ? kinds[0] : undefined;
  }

  function findNumberKind(n: Node): NumberKind | undefined {
    if (machineValue(n) !== null)
      return integerLiteral(n) ? 'integer' : 'double';
    // A list of points or of rows holds no numbers.
    const type = typeOf(n);
    const element = type && collectionElementType(type);
    if (!isUnknown(element) && !isSubtype(element!, 'number')) return;
    const head = operator(n);
    const args = operands(n);
    if (ROUNDS.has(head) && isLibrary(n)) return 'integer';
    if (!head) {
      if (isWrittenNumber(n)) return;
      const values = valuesOfName(n);
      return values ? kindOfName(references.get(n)!, values) : kindOfType(n);
    }
    if (!isLibrary(n)) {
      const results = resultsOf(n);
      return results && commonKind(results);
    }
    const branches = branchesOf(n);
    if (branches.length) return commonKind(branches);
    if (head === 'Map' || head === 'Comprehension') {
      const body =
        operator(args[0]) === 'Function' ? operands(args[0])[0] : args[0];
      return operator(body) ? numberKind(body) : undefined;
    }
    if (KEEPS_NUMBERS.has(head)) return commonKind(args.slice(0, 1));
    if (
      ['List', 'Append', 'Join', 'Max', 'Min', 'First', 'Last'].includes(head)
    )
      return commonKind(args);
    if (!isArithmetic(n) && head !== 'Mean') return kindOfType(n);
    const kinds = args.map(numberKind);
    if (kinds.includes(undefined)) return;
    if (kinds.includes('double')) return 'double';
    const isInteger =
      INTEGER_HEADS.has(head) ||
      isNeutral(head, args) ||
      (head === 'Power' && (machineValue(args[1]) ?? -1) >= 0);
    return isInteger ? 'integer' : undefined;
  }

  /** The kind of a name with these values. A later value can read the name, as
   * `a = a * 2` does. Its kind is then the one of the first value, when each
   * later value has this kind too. */
  function kindOfName(
    index: number,
    [first, ...rest]: readonly Node[]
  ): NumberKind | undefined {
    if (numberKinds.has(index)) return numberKinds.get(index);
    numberKinds.set(index, undefined);
    const kind = first && numberKind(first);
    if (!kind) return;
    numberKinds.set(index, kind);
    const count = numberKinds.size;
    if (rest.every((x) => numberKind(x) === kind)) return kind;
    // The results found since then can depend on this kind. They stay not
    // known, because a new search for each one can double at each name.
    for (const x of [...numberKinds.keys()].slice(count))
      numberKinds.set(x, undefined);
    numberKinds.set(index, undefined);
    return;
  }

  function kindOfType(n: Node): NumberKind | undefined {
    const type = typeOf(n);
    if (isUnknown(type) || type === 'never') return;
    const element = collectionElementType(type!) ?? type!;
    return isSubtype(element, 'integer') ? 'integer' : undefined;
  }

  /** Each expression that gives a value, or its elements, to a name. Undefined
   * when one is not known. */
  function valuesOfName(n: Node): readonly Node[] | undefined {
    const index = references.get(n);
    if (index === undefined) return;
    const { form } = bindings[index];
    const targets = facts.matched(index);
    if (form === 'parameter') {
      const given = received(index);
      if (given) return given.map((x) => x.node);
      // The parameter of a function that `map` calls.
      const fn = targets
        .map((x) => parents.get(x))
        .find((x) => x !== undefined && operator(x) === 'Function');
      const call = fn && parents.get(fn);
      if (!call || operator(call) !== 'Map' || !isLibrary(call)) return;
      return operands(call).filter((x) => x !== fn);
    }
    if (form !== 'variable' && form !== 'loop') return;
    const values: Node[] = [];
    let writes = 0;
    for (const target of targets) {
      const parent = parents.get(target);
      if (!parent || operands(parent)[0] !== target) continue;
      const head = operator(parent);
      const value =
        head === 'Declare' ? initializer(parent) : operands(parent)[1];
      if (head === 'Assign' || head === 'AddTo') writes++;
      else if (head !== 'Declare' && head !== 'Element') continue;
      if (value !== undefined) values.push(value);
    }
    return writes === facts.writeCount(index) ? values : undefined;
  }

  /** `valueKeepsName()` for a name. */
  function nameKeepsName(n: Node): LongOrigin['named'] {
    const index = references.get(n);
    if (index === undefined || bindings[index].form !== 'parameter')
      return false;
    if (unrecorded.has(index)) return writtenNameKeepsName(n);
    // The argument of a recursive call can read the parameter.
    if (followed.has(index)) return [{ names: [n], test: 'view' }];
    const values = received(index);
    if (fuel-- <= 0 || !values?.length) return writtenNameKeepsName(n);
    followed.add(index);
    const kept = values.map(({ node }) => argumentKeepsName(node));
    followed.delete(index);
    // An assignment to the parameter lists a view that keeps a name.
    if (bindings[index].mutable) kept.push(false);
    if (kept.includes(undefined)) {
      // The arguments that read the parameter must not use the test either.
      unrecorded.add(index);
      for (const { node } of values) argumentKeepsName(node);
      return writtenNameKeepsName(n);
    }
    if (kept.every((x) => x === kept[0]) && kept[0] !== 'recorded')
      return kept[0] === true;
    // Only some calls pass a view that keeps a name. The runtime must have a
    // record of each one.
    for (const [i, { node }] of values.entries())
      if (kept[i] === true && !valueOf(node, EMPTY)?.[0]?.long)
        setOrigin(node, { origin: 'cells', named: true });
    return [{ names: [n], test: 'view' }];
  }

  /** Whether an argument keeps the name of a variable: `'recorded'` when only
   * the runtime knows, and undefined when it does not know either. */
  function argumentKeepsName(n: Node): boolean | 'recorded' | undefined {
    const kept = valueKeepsName(n, EMPTY);
    if (!operator(n) || kept === false) {
      if (typeof kept === 'boolean') return kept;
      return kept.every((x) => x.test === 'view') ? 'recorded' : undefined;
    }
    const view = valueOf(n, EMPTY)?.[0];
    if (!view) return;
    return kept === true ? true : view.long ? 'recorded' : undefined;
  }

  function isScalarValue(n: Node): boolean {
    return (
      machineValue(n) !== null || stringValue(n) !== null || isScalar(typeOf(n))
    );
  }

  function anyKeepsName(
    args: readonly Node[],
    env: Environment
  ): LongOrigin['named'] {
    return anyOf(args.map((x) => keepsName(x, env)));
  }

  function anyOf(kept: readonly LongOrigin['named'][]): LongOrigin['named'] {
    if (kept.includes(true)) return true;
    const tested = kept.flatMap((x) => (typeof x === 'boolean' ? [] : x));
    return tested.length > 0 && tested;
  }

  /** The value of a name or a call of the program that can be a list which the
   * runtime recorded. */
  function recordedName(n: Node): Views | undefined {
    if (!usesRecords || metPipe || !isLoose(n)) return;
    return operator(n) && isLibrary(n) ? undefined : RECORDED;
  }

  /** Whether a function gives the value of `n`, or a view of it, with no
   * store in between. The interpreter keeps the call with a lazy result of
   * arithmetic, and an assignment lists it, as it does for a name. */
  function isResultOfFunction(n: Node): boolean {
    for (let child = n; ;) {
      const parent = parents.get(child);
      if (!parent) return false;
      const head = operator(parent);
      if (head === 'Function') return operands(parent)[0] === child;
      if (head === 'Block' && operands(parent).at(-1) !== child) return false;
      if (['Declare', 'Assign', 'AddTo'].includes(head)) return false;
      if (!isLibrary(parent)) return false;
      child = parent;
    }
  }

  /** Whether the interpreter computes at once an arithmetic operator on a long
   * list of numbers, when its elements allow it. `node` is the canonical form
   * of the call. */
  function isComputedAtOnce(
    head: string,
    node?: Expression,
    args: readonly Node[] = []
  ): boolean {
    if (!node) return mayBroadcastAtOnce(CANONICAL_HEADS.get(head) ?? head);
    // `xs * 1` is `xs`, and `xs^(1/3)` is a `Root`.
    if (!isFunctionCall(node)) return true;
    if (!mathHeads.has(node.operator) && node.operator !== 'Root') return true;
    // The type of a base can say one number for a list (`isLoose()`).
    const isListBase = args[0] !== undefined && isLoose(args[0]);
    return mayBroadcastAtOnce(node.operator, node.ops, isListBase);
  }

  function isTestedOrigin(origin: Origin | undefined): boolean {
    return ['point', 'numbers', 'product', 'scaled'].includes(origin ?? '');
  }

  /** Whether only the run time knows if the value of an arithmetic operator is
   * a view or a list. */
  function isMapped(n: Node): boolean {
    const origin = longOrigins.get(maker(n))?.origin;
    return origin === 'mapped' || isTestedOrigin(origin);
  }

  function isArithmetic(n: Node): boolean {
    return isLibrary(n) && mathHeads.has(operator(n));
  }

  /** Whether `n` is an `if` or a `match`, or arithmetic on one. */
  function hasBranch(n: Node): boolean {
    return (
      branchesOf(n).length > 0 ||
      (isArithmetic(n) && operands(n).some(hasBranch))
    );
  }

  /** Whether an operand is known to be a list that only its evaluation gives:
   * `xs * 2`, but not `xs`, `[1, 2]` or `reverse(xs)`. */
  function givesComputedList(n: Node, views: Views | undefined): boolean {
    const head = operator(n);
    if (!head || head === 'List' || isScalarValue(n)) return false;
    if (!isLibrary(n)) return true;
    if (isUnknown(typeOf(n))) return false;
    return (isFull(views) && !isWrittenJoin(n)) || mathHeads.has(head);
  }

  /** Whether the operator `head` is an order comparison with an operand that the
   * interpreter must compute first, so that it computes each operand. This is so
   * for `xs < sort(xs)`, but not for `xs == sort(xs)`, or for
   * `xs < repeat(5, 110)`, which reads the elements of the call. A call of a
   * function of the program can give a number, unless its type is a list. */
  function ordersComputedList(
    head: string,
    args: readonly Node[],
    values: readonly (Views | undefined)[]
  ): boolean {
    if (!ORDERS.has(head)) return false;
    return args.some((x, i) => {
      const form = boxed(x);
      const type = typeOf(x);
      const isKnown =
        isLibrary(x) || (!!type && collectionElementType(type) !== undefined);
      return (
        !isArithmetic(x) &&
        isKnown &&
        (!form || isComputedCall(form)) &&
        givesComputedList(x, values[i])
      );
    });
  }

  /** Whether `n` is one number that the program writes, such as `2 + 3i`. The
   * canonical form is one literal, so its operands have no type. */
  function isWrittenNumber(n: Node): boolean {
    if (machineValue(n) !== null) return true;
    if (!isLibrary(n)) return false;
    return operator(n)
      ? mathHeads.has(operator(n)) && operands(n).every(isWrittenNumber)
      : NUMBERS.has(symbol(n) ?? '');
  }

  /** Whether arithmetic that is not in canonical form gives its operand:
   * `v * 1` or `v + 0`. */
  function isNeutral(head: string, [a, b]: readonly Node[]): boolean {
    if (b === undefined) return false;
    if (head === 'Add') return [a, b].some((x) => machineValue(x) === 0);
    if (head === 'Subtract') return machineValue(b) === 0;
    if (head === 'Multiply') return [a, b].some((x) => machineValue(x) === 1);
    return ['Divide', 'Power'].includes(head) && machineValue(b) === 1;
  }

  /** Whether `n` is a view for any source, such as `reverse(v)`. */
  function isWrittenView(n: Node): boolean {
    const head = operator(n);
    return (PLAIN_VIEWS.has(head) || SOURCE_VIEWS.has(head)) && isLibrary(n);
  }

  /** Whether `n` is the source of a call that gives a view of any source. */
  function isSourceOfView(n: Node): boolean {
    let parent = parents.get(n);
    if (!parent) return false;
    if (operator(parent) === 'Pipe') {
      const [input, stage] = operands(parent);
      if (input !== n) return false;
      parent = operator(stage) ? stage : parent;
    } else if (operands(parent)[0] !== n) return false;
    const head = operator(parent);
    return (
      isLibrary(parent) &&
      (PLAIN_VIEWS.has(head) || SOURCE_VIEWS.has(head) || REBUILDS.has(head))
    );
  }

  /** Whether `n` gives an element of `map`, `tabulate` or a comprehension. The
   * interpreter computes the rows of `map(w => w * 2, [v, v])` and of
   * `[v * k for k in 1..3]`, but not those of `[w * 2 for w in [v, v]]`. */
  function givesElement(n: Node, args: readonly Node[]): boolean {
    let child = n;
    let parent = parents.get(n);
    while (parent) {
      // The arm of a `match` is between its value and the `match`.
      const outer = parents.get(parent);
      const node =
        outer && operator(outer) === 'Match' && operands(outer)[0] !== parent
          ? outer
          : parent;
      if (!isLibrary(node) || !branchesOf(node).includes(child)) break;
      child = node;
      parent = parents.get(node);
    }
    if (!parent || operands(parent)[0] !== child) return false;
    if (operator(parent) === 'Comprehension')
      return !args.some(
        (x) => binding(x)?.form === 'loop' && !isScalar(typeOf(x))
      );
    const caller = operator(parent) === 'Function' && parents.get(parent);
    return (
      !!caller &&
      isLibrary(caller) &&
      ['Map', 'Tabulate'].includes(operator(caller))
    );
  }

  /** Whether the operator `head` on the list `n` gives a view because `n` adds
   * an item to arithmetic that the interpreter has not computed. This is so for
   * `append(v * 2, 1) + 1`, and for `append(v * 2, v[1]) / 2`, where the item is
   * an element of a list. Any other product, such as `append(v * 2, 1) * 2`,
   * depends on `v`. So does a sum with an item that reads a whole list, such as
   * `append(v * 2, sum(v)) + 1`, and a product with a factor to compute. */
  function appendsToView(
    n: Node,
    head: string,
    args: readonly Node[]
  ): boolean {
    if (operator(n) !== 'Append') return false;
    const isSumOrMinus = ['Add', 'Subtract', 'Negate'].includes(head);
    if (
      !isSumOrMinus &&
      args.some((x) => x !== n && operator(x) !== '' && !isWrittenNumber(x))
    )
      return false;
    const [source, item] = operands(n);
    if (
      !isArithmetic(source) ||
      operands(source).filter((x) => !isScalarValue(x)).length !== 1
    )
      return false;
    const kind = isLibrary(item) ? operator(item) : '';
    if (kind === 'At' || ELEMENTS.has(kind)) return true;
    return (
      isSumOrMinus && (kind === 'Length' || operands(item).every(isScalarValue))
    );
  }

  /** Whether the canonical form `node` is a product with a factor that the
   * interpreter must compute before it multiplies. */
  function hasComputedFactor(node: Expression | undefined): boolean {
    return (
      node?.operator === 'Multiply' &&
      isFunctionCall(node) &&
      node.ops.some((x) => isFunctionCall(x))
    );
  }

  /** Whether the canonical form `form` is a product with a point as a factor,
   * such as `xs * (1, 2)` or `2 * xs * p`. The interpreter computes it at once
   * when its other factors are numbers, and lists of numbers or tables in
   * memory. `-(xs * p)` and `xs * p / k` have another operator, and are views. */
  function scalesPoint(form: Expression | undefined): boolean {
    return (
      form?.operator === 'Multiply' &&
      isFunctionCall(form) &&
      form.ops.some((x) => isPoint(x.type.type))
    );
  }

  /** Whether each factor of a product is known to be a number, a point or a
   * list of numbers, not a table. */
  function hasFlatFactors(args: readonly Node[]): boolean {
    return args.flatMap(factorsOf).every(({ node }) => {
      if (isWrittenNumber(node)) return true;
      const type = typeOf(node);
      const element = type && collectionElementType(type);
      return isScalar(type) || (!isPoint(element) && isScalar(element));
    });
  }

  /** Whether the arithmetic that the canonical form `form` merges is a product
   * with a point (`scalesPoint()`): `xs * p` in `-(xs * p)`, in `xs * p / k`, or
   * in `p - xs * p`. */
  function holdsScaledPoint(form: Expression | undefined): boolean {
    if (!form || !isFunctionCall(form)) return false;
    if (['Negate', 'Divide'].includes(form.operator))
      return holdsScaledPoint(form.op1);
    if (form.operator === 'Add')
      return form.ops.every((x) => isPoint(x.type.type) || holdsScaledPoint(x));
    return scalesPoint(form);
  }

  /** The value of an operator that maps over its list operands. */
  function cellsOf(
    n: Node,
    head: string,
    args: readonly Node[],
    env: Environment
  ): Views | undefined {
    // A function of scalars can compute a list, as `divisors(n)` does.
    if (args.every((x) => isScalar(typeOf(x)) || isWrittenNumber(x)))
      return FULL;
    const isUntested = untested.has(maker(n));
    if (needsRecords.has(maker(n)) && !isUntested && !recordsViews) {
      tested.add(maker(n));
      lacksRecord = true;
      return;
    }
    const values = args.map((x) =>
      isWrittenNumber(x)
        ? FULL
        : (valueOf(x, env) ??
          recordedName(x) ??
          (recordsViews && isWrittenView(x) ? RECORDED : undefined))
    );
    // The interpreter lists a view that has an effect. The result has the
    // length of each list operand.
    if (values.includes(SHORT) || args.some((x) => keepsEffect(x) === true))
      return FULL;
    let origin: Origin = 'cells';
    let isAtOnce = true;
    let isTested = false;
    if (mathHeads.has(head)) {
      const node = boxed(n);
      const written = node?.operator === 'Pipe' ? pipes.stages.get(n) : node;
      const merged = mergedIn(n);
      isAtOnce = isComputedAtOnce(head, written, args);
      // `xs + 0` and `1 * xs` have the canonical form `xs`. The operand and
      // the stage of `abs(xs) |> sqrt` have no expression of their own. The
      // canonical form of a merged operator still maps over its operands.
      const isPiped =
        args.length === 1 &&
        values[0] !== undefined &&
        !canHoldRange(values[0]) &&
        (!node || node.operator === 'Pipe');
      if (
        !isPiped &&
        !merged &&
        (!values.every(isListOrLong) ||
          ((head === 'Add' || head === 'Multiply') &&
            values.some((v) => v?.[0]?.long))) &&
        !(
          node &&
          (TENSORS.has(node.operator) || COMPARISONS.has(node.operator))
        )
      )
        return;
      // The interpreter computes the arithmetic of a list of numbers at once,
      // but the result of an operator such as `Mod` is always a view.
      const type = typeOf(n);
      const element = type && collectionElementType(type);
      // Arithmetic on a list of points or of rows is a view, but the product of
      // a point and a list of numbers is computed as one of numbers. The type
      // of a merged operator is the one of the outer operator.
      const cell =
        merged && isUnknown(element) && !isLoose(n)
          ? collectionElementType(merged.type.type)
          : element;
      const isScaledPoint = written
        ? scalesPoint(written)
        : holdsScaledPoint(merged);
      // Only the run time knows whether another factor is a table of rows with
      // equal lengths.
      const isTable = isScaledPoint && !hasFlatFactors(args);
      const hasNumbers =
        isScaledPoint ||
        (!isUnknown(cell) && isScalar(cell) && !isSubtype(cell!, 'tuple'));
      // With `v` of no known type, the type of `v * 2` is not known, and
      // `v / mean(v)` is a `broadcastable<number>`: only the run time knows
      // whether the elements are numbers or rows. A point in a sum, or in a
      // product with a minus sign, tells that the list holds points.
      const isScaled = hasComputedFactor(written ?? merged);
      const isPoints =
        (isSum(n) && hasPoint(termsOf(n))) ||
        (!!written && !scalesPoint(written) && holdsScaledPoint(written));
      const canHaveNumbers = hasNumbers || (element === undefined && !isPoints);
      // `v * 1` is `v`, and has no expression of its own. The stage of a pipe
      // has none either, and its operand is not in canonical form.
      const outer = parents.get(n);
      const isSame =
        !merged &&
        (outer && operator(outer) === 'Pipe'
          ? operands(outer)[0] === n && isNeutral(head, args)
          : operator(n) !== 'Pipe' && !(written && isFunctionCall(written)));
      // No record tells that `scan(v, f)` is a view.
      const lacksValue = args.some(
        (x, i) => !values[i] && operator(x) !== '' && isLibrary(x)
      );
      const isBroadcast =
        typeof type === 'object' && type.kind === 'broadcastable';
      // The result of `reverse(v * 2)` is a view for a list and for a view.
      const isInView = isSourceOfView(n);
      isTested =
        (isTable || !hasNumbers) &&
        !lacksValue &&
        !isInView &&
        !(element === undefined && givesElement(n, args)) &&
        (isUnknown(element)
          ? !isPoints && !isSame && !isUntested
          : isTable || isScaled || isBroadcast);
      if (lacksValue && !isUntested && needsRecords.has(maker(n))) {
        tested.add(maker(n));
        return;
      }
      if ((canHaveNumbers || isTested) && isAtOnce) {
        // An operand with a known type can also need a record.
        if (values.some((v, i) => !v && (lacksRecord || isLoose(args[i]))))
          return;
        if (
          !isTested &&
          !isTable &&
          !values.some((v) => v?.length || v === ITEM)
        )
          return FULL;
        // Only the run time knows whether the value of a variable, a function
        // or an inner arithmetic operator is such a list. Arithmetic on a
        // call such as `insert(1..100, 1, 0)` is a view of its own.
        const isView = (x: Node) => {
          if (isWrittenView(x)) return true;
          const known = longOrigins.get(maker(x))?.origin;
          if (!known || isMapped(x)) return false;
          return !isTested || known !== 'parts' || appendsToView(x, head, args);
        };
        if (isTested) {
          tested.add(maker(n));
          // The calls of the function around it do not agree on an operand.
          if (
            !isUntested &&
            values.some((v) => !v || (v === RECORDED && !recordsViews))
          ) {
            needsRecords.add(maker(n));
            lacksRecord = true;
            return;
          }
        }
        if (
          values.every((v) => canHoldRange(v) || isListOrLong(v)) &&
          !args.some(isView)
        )
          origin = isTable
            ? 'point'
            : !isTested
              ? 'mapped'
              : isScaled
                ? 'scaled'
                : (written ?? merged)?.operator === 'Multiply'
                  ? 'product'
                  : 'numbers';
      }
    }
    // The interpreter maps over the operands as they are written, unless one of
    // them must be computed to give its list, as in `xs % (xs * 2)`. It then
    // computes each operand, and the view does not keep their names.
    const isComputed =
      (!isAtOnce &&
        (args.some((x, i) => givesComputedList(x, values[i])) ||
          args.every((x) => isScalarValue(x) || isArithmetic(x)))) ||
      ordersComputedList(head, args, values);
    // `a * 2` keeps the name `a` only when `a` holds a view, and the result of
    // an operator on it keeps the same names.
    const found = operator(n) === head ? computedTerms(n, env) : undefined;
    const terms = found === 'unknown' ? undefined : found;
    const valueOfTerm = (x: Node) =>
      args.includes(x) ? values[args.indexOf(x)] : valueOf(x, env);
    const isUndecided = (x: Node) =>
      !!valueOfTerm(x)?.[0]?.long &&
      (longOrigins.get(maker(x))?.origin === 'named' ||
        ((isComputed || !!terms) &&
          (isMapped(x) || (operator(x) !== '' && !isLibrary(x)))));
    const hasUndecided = (terms?.map((x) => x.node) ?? args).some(isUndecided);
    // The runtime reads the names of the operands for each other origin.
    if (hasUndecided && origin === 'cells') origin = 'named';
    const keeps = isComputed ? valueKeepsName : keepsName;
    let named: LongOrigin['named'];
    if (isResultOfFunction(n)) named = true;
    else if (terms)
      named = anyOf(
        terms.map((x) => !isUndecided(x.node) && termKeepsName(x, env))
      );
    else if (isComputed || hasUndecided)
      named = anyOf(
        args.map(
          (x, i) => !isFull(values[i]) && !isUndecided(x) && keeps(x, env)
        )
      );
    else
      named =
        operator(n) === head
          ? operandsKeepName(n, env)
          : anyKeepsName(args, env);
    // The value of an operator that the runtime tests can be a list.
    const isKnown =
      (named === true && !isTested) || (named === false && !hasUndecided);
    return longView(n, origin, isKnown ? named === true : undefined, named);
  }

  /** Whether an effect of a view happens when its elements are read, not
   * when its operands are computed: `reverse([random(), 1])` keeps none. */
  function keepsEffect(n: Node): boolean | undefined {
    const node = boxed(n);
    if (!node) return;
    if (!hasEffect(n, node)) return false;
    const head = operator(n);
    if (isScalar(typeOf(n)) || head === 'List') return false;
    if (!isLibrary(n) || head === 'Dedup') return;
    if (LISTS.has(head) || TENSORS.has(head)) return false;
    if (COMPARISONS.has(head)) return false;
    if (SOURCE_VIEWS.has(head) || CALLBACK_VIEWS.has(head)) return true;
    if (!PLAIN_VIEWS.has(head) && !['Zip', 'Append', 'Join'].includes(head))
      return;
    const kept = operands(n).map(keepsEffect);
    return (
      kept.includes(true) || (kept.includes(undefined) ? undefined : false)
    );
  }

  function anyReads(values: readonly (Views | undefined)[]) {
    if (values.some((v) => v?.[0]?.reads)) return true;
    return values.every((v) => v && (!v.length || v[0].reads === false))
      ? false
      : undefined;
  }

  function mapped(
    n: Node,
    fn: Node,
    sources: readonly Node[],
    env: Environment
  ): Views | undefined {
    const type = typeOf(n);
    if (sources.some((s) => !elementsOf(s, env))) return;
    const element = type && collectionElementType(type);
    const elements = isScalar(element)
      ? FULL
      : callback(
          fn,
          sources.map((s) => ({ views: elementsOf(s, env) })),
          env
        );
    return view(n, sourceReads(n, sources, env), elements);
  }

  /** Whether a written source is a view that calls a function for each element,
   * or a view of one. A pipe or `sort` computes its value first. */
  function holdsCallback(n: Node): boolean {
    const head = operator(n);
    if (!isLibrary(n)) return false;
    if (CALLBACK_VIEWS.has(head) || CALLBACK_FILTERS.has(head)) return true;
    return (
      (PLAIN_VIEWS.has(head) || SOURCE_VIEWS.has(head)) &&
      holdsCallback(operands(n)[0])
    );
  }

  /** Whether a view keeps its names because a function gives it, and the source
   * that it is written with holds a function of its own. A stage computes the
   * value of its `_` first. A literal that `map` calls keeps the names only of
   * a view that uses its parameter. */
  function keepsCallback(n: Node, source: Node): boolean {
    if (!isResultOfFunction(n) || !holdsCallback(source)) return false;
    if (operator(n) === 'Pipe') {
      const [input, stage] = operands(n);
      if (source === input && pipes.hasSlot(stage)) return false;
    }
    let fn = n;
    while (operator(fn) !== 'Function') fn = parents.get(fn)!;
    const caller = parents.get(fn);
    const isMapped =
      caller &&
      isLibrary(caller) &&
      (operator(caller) === 'Map' || pipes.routes.get(caller) === 'Map');
    if (!isMapped) return true;
    const params = operands(fn)
      .slice(1)
      .map((param) => references.get(parameterName(param)));
    const usesParameter = (x: Node): boolean => {
      if (operator(x)) return operands(x).some(usesParameter);
      const index = references.get(x);
      return index !== undefined && params.includes(index);
    };
    return usesParameter(n);
  }

  function sourceReads(n: Node, sources: readonly Node[], env: Environment) {
    const values = sources.map((s) => valueOf(s, env));
    if (values.some((v) => v?.[0]?.reads)) return true;
    // A fully computed arithmetic source no longer refers to its operands.
    const [first] = values;
    const computed =
      (isFull(first) || (first?.[0]?.long && first[0].reads === false)) &&
      mathHeads.has(operator(sources[0])) &&
      isLibrary(sources[0]);
    if (keepsCallback(n, sources[0])) return true;
    const reads = readsVariable(n, sources[0], computed, env);
    return reads === false &&
      values.some((v) => !v || (v[0] && v[0].reads !== false))
      ? undefined
      : reads;
  }

  /** The value of a library call. `args` holds the operands in the order of
   * the ordinary call, also when a pipe supplies the first. */
  function library(
    n: Node,
    head: string,
    args: readonly Node[],
    env: Environment
  ): Views | undefined {
    const [a, b] = args;
    if (head === 'Range') {
      // The program cannot compute the elements of `1..oo`.
      if (args.some((x) => Math.abs(machineValue(x) ?? 0) === Infinity)) return;
      // The runtime has a record of each range that the program can print.
      if (recordsViews)
        return recordsRange(n)
          ? [{ reads: false, range: true, long: true }]
          : undefined;
      return [{ reads: false, range: true }];
    }
    if (head === 'Linspace')
      return recordsViews ? lazyView(n, false, FULL) : [{ reads: false }];
    if (PLAIN_VIEWS.has(head)) {
      return view(n, readsOf(valueOf(a, env)), elementsOf(a, env));
    }
    if (SOURCE_VIEWS.has(head))
      return view(n, sourceReads(n, [a], env), elementsOf(a, env));
    switch (head) {
      case 'Map':
        return mapped(n, a, args.slice(1), env);
      case 'Scan':
        return isScalar(collectionElementType(typeOf(n) ?? 'unknown'))
          ? view(n, sourceReads(n, [a], env), FULL)
          : undefined;
      case 'Tabulate':
        return args.length === 2
          ? view(
              n,
              readsVariable(n, undefined, false, env),
              callback(a, [{ views: FULL }], env)
            )
          : undefined;
      case 'Zip': {
        const values = args.map((x) => valueOf(x, env));
        const items = args.map((x) => elementsOf(x, env));
        if (items.some((v) => v?.length !== 0)) return;
        return view(n, anyReads(values), items.includes(ITEM) ? HOLDS : FULL);
      }
      case 'Append':
      case 'Join': {
        const sources = head === 'Append' ? [a] : args;
        const added = literal(head === 'Append' ? args.slice(1) : [], env);
        const values = sources.map((x) => valueOf(x, env));
        const lists = [added, ...values.map(listOf)];
        // A range gives a view, and a list gives a list.
        if (lists.includes(undefined) || values.includes(ITEM)) return;
        const views = values.filter((v) => v!.length);
        const list = lists.includes(HOLDS) ? HOLDS : FULL;
        // The list of the characters of a string is a view. It holds the text,
        // not the name of a variable.
        const isText = (x: Node) => typeOf(x) === 'string';
        if (!isText(n) && !views.length && sources.some(isText))
          return view(n, false, list);
        if (!views.length)
          return list === FULL && values.includes(PENDING) ? PENDING : list;
        if (views.every(isListOrLong)) {
          // The runtime does not read the record of a range here.
          if (views.some((v) => v![0].range)) return;
          const reads = anyReads(views);
          return longView(n, 'parts', reads, reads === true, list === HOLDS);
        }
        // A short list gives a list, and a view gives a view.
        if (views.some((v) => v![0].mixed)) return;
        return view(n, anyReads(views), list);
      }
      case 'Fill':
      case 'Repeat':
        return literal([a], env);
      case 'FlatMap':
        return isScalar(collectionElementType(typeOf(n) ?? 'unknown'))
          ? FULL
          : undefined;
      // Each step computes its views. With no step, the value is the seed.
      case 'Fold':
        return isListOrLong(valueOf(b, env)) ? FULL : undefined;
      case 'Reduce':
        return isFull(elementsOf(a, env)) ? FULL : undefined;
      case 'Permutations':
      case 'Combinations':
        return isFull(elementsOf(a, env))
          ? view(n, anyReads([valueOf(a, env)]), FULL)
          : undefined;
      // A string shows the elements of a list, one string for each. It writes
      // a tuple or a record as `print` does.
      case 'String':
        return args.every(
          (x) =>
            !['Tuple', 'Dictionary'].includes(operator(x)) || valueOf(x, env)
        )
          ? cellsOf(n, head, args, env)
          : undefined;
      case 'At': {
        let views = valueOf(a, env);
        let list = false;
        for (const index of args.slice(1)) {
          const type = typeOf(index);
          const single =
            machineValue(index) !== null ||
            (type !== undefined && isScalar(type));
          if (!views || (!single && (list || views === ITEM))) return;
          list ||= !single;
          views = inner(views);
        }
        return list && views?.length ? undefined : views;
      }
    }
    if (ELEMENTS.has(head)) {
      const element = inner(valueOf(a, env));
      return b !== undefined && WITH_DEFAULT.has(head)
        ? join([element, valueOf(b, env)])
        : element;
    }
    if (mapsCells(n, head)) return cellsOf(n, head, args, env);
    const node = boxed(n);
    if (TENSORS.has(head))
      return (node && TENSORS.has(node.operator)) ||
        args.every((x) => isListOrLong(valueOf(x, env)))
        ? FULL
        : undefined;
    // Any other function that is not a generator computes its list. The list
    // keeps a view that is an element of the source.
    if (TRANSPARENT.has(head)) return;
    if (!LISTS.has(head) && node?.isLazyCollection !== false) return;
    const type = node?.type.type;
    let list = FULL;
    if (!isScalar(type && collectionElementType(type)))
      for (const [i, x] of args.entries()) {
        if (isFunction(x)) continue;
        const views = valueOf(x, env);
        // The names that a source reads do not matter for its list.
        if (
          !views &&
          head === 'ListFrom' &&
          operator(x) === 'Comprehension' &&
          isFull(valueOf(operands(x)[0], env))
        )
          continue;
        // `insert(xs, 1, 1..3)` puts the range in the list.
        const isCell = REBUILDS.has(head) && i > 0;
        // An inserted view can keep its own preview inside the outer list.
        // The levels of the source do not describe that element.
        if (
          isCell &&
          i === 2 &&
          views?.length &&
          !isRange(views) &&
          !isArrayVariable(x)
        )
          return;
        const items =
          isCell && (canHoldRange(views) || isRange(views))
            ? HOLDS
            : listOf(views);
        if (!items) return;
        if (items === HOLDS) list = HOLDS;
      }
    const windows =
      WINDOWS.has(head) && !(head === 'Partition' && isFunction(b));
    if (!windows && !REBUILDS.has(head)) return list;
    const source = valueOf(a, env);
    if (source === SHORT || keepsEffect(a) === true) return list;
    // The operands are computed first. A view of the source keeps its names,
    // and so does the function of `chunkBy`. The runtime knows the names that a
    // long view keeps.
    const held = source?.[0];
    const reads =
      (head === 'ChunkBy' && readsVariable(b)) ||
      (held?.long ? held.reads : (held?.reads ?? false));
    // Another call of the same function can give another long view.
    const named = reads === true && !(held?.long && head !== 'ChunkBy');
    const origin = windows ? 'windows' : 'rebuilt';
    return longView(n, origin, reads, named, list === HOLDS);
  }

  // A cell assignment also uses ReplaceAt. Arrays have their own display
  // rules, even when a cell holds the array itself.
  function isArrayVariable(n: Node): boolean {
    const index = references.get(n);
    if (index === undefined || operator(n)) return false;
    const declaration = facts.definition(index);
    const initial = declaration && initializer(declaration);
    return !!initial && operator(initial) === 'ArrayFrom' && isLibrary(initial);
  }

  function piped(n: Node, env: Environment): Views | undefined {
    const [input, stage] = operands(n);
    const head = operator(stage) || symbol(stage);
    if (!head) return;
    const named = symbol(stage) !== null;
    // A function that a value holds receives a piped list as it is.
    if ((head === 'Field' || head === 'At') && isLibrary(stage))
      return calledStage(n, env);
    if (named || head === 'Function') {
      const route = pipes.routes.get(n);
      if (route === 'Map') return library(n, 'Map', [stage, input], env);
      if (route === 'Filter') return library(n, 'Filter', [input, stage], env);
      if (!named || !isLibrary(stage)) {
        if (route !== 'whole') return;
        return head === 'Function'
          ? callback(stage, [argument(input, env)], env)
          : calledStage(n, env);
      }
    }
    if (!isLibrary(stage)) {
      const given = pipes.stageArguments(n);
      if (!given || pipes.hasMixedSlots(n)) return;
      return called(stage, given, env, pipes.hasSlot(stage) ? stage : n);
    }
    if (head === 'MemberCall' || head === 'Apply') {
      const given = argumentsOf(stage);
      return pipes.hasSlot(stage) ? called(stage, given, env) : undefined;
    }
    const rest = operands(stage);
    if (mathHeads.has(head) && !isSum(stage) && pipes.hasSlot(stage))
      return library(n, head, rest, env);
    const hole = rest.findIndex((x) => symbol(x) === '_');
    const args =
      hole >= 0
        ? rest.map((x, i) => (i === hole ? input : x))
        : head === 'Map'
          ? [...rest, input]
          : [input, ...rest];
    const views = library(n, head, args, env);
    // The interpreter holds the written arguments of a stage with `_`. An
    // assignment lists the view when one of them holds lazy arithmetic.
    const keepsWritten =
      hole >= 0 && rest.some((x) => holdsLazyArithmetic(x, env));
    return keepsWritten && views?.[0]?.reads === false
      ? [{ ...views[0], reads: true }, ...views.slice(1)]
      : views;
  }

  /** Whether `n` is arithmetic that gives a view, or a view of it. */
  function holdsLazyArithmetic(n: Node, env: Environment): boolean {
    if (isScalarValue(n)) return false;
    if (isArithmetic(n)) return !isFull(valueOf(n, env));
    return (
      isWrittenView(n) && operands(n).some((x) => holdsLazyArithmetic(x, env))
    );
  }

  /** The value of a pipe whose stage is a function that a name or a field
   * holds. */
  function calledStage(n: Node, env: Environment): Views | undefined {
    const [input, callee] = operands(n);
    return resultOf(sourcesOf(callee, env), [argument(input, env)], {
      node: n,
      callee,
      isStage: true,
      args: [input],
      env,
    });
  }

  /** The value of the call `n` of a function of the program, or of a function
   * that a value holds. `node` is the pipe that adds an argument to it. */
  function called(
    n: Node,
    args: readonly Node[],
    env: Environment,
    node = n
  ): Views | undefined {
    if (args.some((x) => operator(x) === 'Spread')) return;
    const functions = functionsCalled(n, env);
    if (!functions?.length) return;
    return resultOf(
      functions,
      args.map((x) => argument(actual(x), env)),
      { node, callee: n, args: args.map(actual), env }
    );
  }

  /** Whether the walk met a pipe with no reliable type, or a parameter that
   * gets a value from a stage with `_` in two forms. */
  let metPipe = false;
  const hasPipe = [...pipes.routes.keys()].some(isReadByValue);

  function valueOf(n: Node, env: Environment): Views | undefined {
    n = pipes.pipedValue(n);
    const views = settledValue(n, env);
    if (views || !usesRecords) return views;
    const isValue = !metPipe && isLoose(n) && isScalar(engineType(n));
    return isValue ? RECORDED : undefined;
  }

  function settledValue(n: Node, env: Environment): Views | undefined {
    if (isReadByValue(n)) metPipe = true;
    const follows = !isLibrary(n) || GIVES_OPERAND.has(operator(n));
    if (!hasPipe || !follows || !isScalar(typeOf(n))) return computed(n, env);
    // The type of a name, a call or a block can come from such a pipe.
    const outer = metPipe;
    metPipe = false;
    const views = computed(n, env, true);
    const found = metPipe;
    metPipe ||= outer;
    return found ? views : FULL;
  }

  function computed(
    n: Node,
    env: Environment,
    follow = false
  ): Views | undefined {
    if (fuel-- <= 0) return;
    if (machineValue(n) !== null || stringValue(n) !== null) return FULL;
    const type = typeOf(n);
    if (!follow && isScalar(type)) return FULL;
    const head = operator(n);
    if (!head) return variable(n, env);
    const args = operands(n);
    if (layouts.has(head)) return literal(args, env);
    if (!isLibrary(n) || head === 'MemberCall' || head === 'Apply')
      return called(n, argumentsOf(n), env);
    switch (head) {
      case 'AddTo':
        return added(n, env);
      case 'Typed':
        return valueOf(args[0], env);
      case 'Block':
        return args.length ? valueOf(args.at(-1)!, env) : FULL;
      case 'If':
        return join(args.slice(1).map((x) => valueOf(x, env)));
      case 'Match':
        return join(
          args.slice(1).map((x) => valueOf(operands(x).at(-1)!, env))
        );
      case 'Coalesce':
        return join(args.map((x) => valueOf(x, env)));
      case 'List': {
        const known = literal(args, env);
        return known &&
          args.length <= 10 &&
          args.every((x) => isScalar(typeOf(x)) || machineValue(x) !== null)
          ? SHORT
          : known;
      }
      case 'Tuple':
      case 'Dictionary':
      case 'Set':
        return literal(args, env);
      case 'Field': {
        const record = valueOf(args[0], env);
        return record?.length === 0 ? inner(record) : undefined;
      }
      case 'ParallelComprehension':
        return isScalar(type && collectionElementType(type)) ||
          isListOrLong(valueOf(args[0], env))
          ? FULL
          : undefined;
      case 'Comprehension': {
        const [body, ...clauses] = args;
        const element = type && collectionElementType(type);
        return view(
          n,
          readsVariable(n) ||
            anyReads(clauses.map((c) => valueOf(operands(c)[1], env))),
          isScalar(element) ? FULL : valueOf(body, env)
        );
      }
      case 'Pipe':
        return piped(n, env);
    }
    if (!facts.library(n)) return;
    return library(n, head, args, env);
  }

  /** The value of `n`. For a parameter, undefined when its calls do not agree:
   * the value that a call passes can carry its views. */
  function views(n: Node): Views | undefined {
    fuel = 5000;
    sourceFuel = 5000;
    lacksRecord = false;
    const known = valueOf(n, EMPTY);
    return known || parameter(n) !== undefined ? known : recorded(n);
  }

  /** The value of `n`, as far as the runtime can record it. */
  function recorded(n: Node): Views | undefined {
    usesRecords = true;
    tested.clear();
    let known: Views | undefined;
    for (recordsViews of [false, true]) {
      fuel = 5000;
      sourceFuel = 5000;
      metPipe = false;
      lacksRecord = false;
      known = valueOf(n, EMPTY);
      if (known && !lacksRecord) break;
    }
    usesRecords = recordsViews = false;
    if (!known) for (const x of tested) untested.add(x);
    return known;
  }

  /** The binding of `n` when it is a parameter that keeps its first value. */
  function parameter(n: Node): number | undefined {
    const index = references.get(n);
    if (index === undefined || operator(n)) return;
    const { form, mutable } = bindings[index];
    return form === 'parameter' && !mutable ? index : undefined;
  }

  /** Whether the program must record that the value of `n` is a range. Most
   * operators read the elements only, and give another value. */
  let printsValue = false;
  function recordsRange(n: Node): boolean {
    if (!printsValue || operator(n) !== 'Range' || !isLibrary(n)) return false;
    let parent = parents.get(n);
    if (!parent) return true;
    if (operator(parent) === 'Element') return false;
    if (operator(parent) === 'Pipe' && operands(parent)[0] === n)
      parent = operands(parent)[1];
    const head = operator(parent);
    return !(
      isLibrary(parent) &&
      (READS_ELEMENTS.has(head) || PLAIN_VIEWS.has(head) || mathHeads.has(head))
    );
  }

  /** Find the views of each value that the program prints. */
  function planPrints() {
    const shown = new Map<Node, boolean[] | 'marked' | 'unknown'>();
    const printed = new Map<Node, number>();
    for (const print of printCalls)
      for (const n of operands(print)) {
        printsValue ||= machineValue(n) === null && stringValue(n) === null;
        const known = views(n);
        const index = known ? undefined : parameter(n);
        if (index !== undefined) printed.set(n, index);
        else if (!known) shown.set(n, 'unknown');
        else if (known.length) shown.set(n, levelsOf(known));
      }

    const hasRange = [...parents.keys()].some(recordsRange);

    /** The views of an argument whose elements are not known. Most programs
     * have a function that prints any value when a check fails, so an unknown
     * argument does not decline: its inner views print in full. The result is
     * null when the runtime must not write a range of the argument as `1..11`,
     * because the argument can be a view. */
    function outerView(n: Node): boolean[] | null {
      const stage = operator(n) === 'Pipe' ? operands(n)[1] : n;
      const head = operator(stage) || symbol(stage) || '';
      const node = boxed(n);
      const generator =
        PLAIN_VIEWS.has(head) ||
        SOURCE_VIEWS.has(head) ||
        CALLBACK_VIEWS.has(head) ||
        head === 'Zip';
      return generator && isLibrary(stage) && node && !hasListingEffect(node)
        ? [true]
        : hasRange && !(head === 'List' && isLibrary(stage))
          ? null
          : [];
    }

    // Each call of a function that prints a parameter gives the views, or
    // passes on a parameter of its own that carries them.
    const marks = new Map<Node, boolean[] | null>();
    const carried = new Set(printed.values());
    const unknown = new Set<number>();
    const passed: [source: number, index: number][] = [];
    for (const index of carried) {
      const calls = received(index);
      if (!calls) unknown.add(index);
      for (const { node, written, given } of calls ?? []) {
        const known = views(node);
        const source = known ? undefined : parameter(node);
        if (source !== undefined) {
          carried.add(source);
          passed.push([source, index]);
        } else if (!given) {
          // A default value has no call site that can carry the views, or
          // remove them from the list that a name holds.
          const held = !operator(node) && !isLibrary(node);
          if (known?.length !== 0 || held) unknown.add(index);
        } else if (!isScalar(typeOf(node)))
          // An empty list removes the views of an earlier call from a value
          // that its function returned.
          marks.set(written, known ? levelsOf(known) : outerView(node));
      }
    }
    for (let size = -1; size !== unknown.size;) {
      size = unknown.size;
      for (const [source, index] of passed)
        if (unknown.has(source)) unknown.add(index);
    }
    for (const [n, index] of printed) {
      const known = unknown.has(index) ? recorded(n) : undefined;
      if (!known) shown.set(n, unknown.has(index) ? 'unknown' : 'marked');
      else if (known.length) shown.set(n, levelsOf(known));
    }
    if ([...marks.values()].every((x) => x?.length === 0)) marks.clear();
    return { shown, marks };
  }

  // An iterator gives its items only once.
  const printCalls = [...prints];
  // A conflict changes the value of a call that an earlier print used.
  let plan: ReturnType<typeof planPrints>;
  let found: number;
  do {
    found = conflicts.size + needsRecords.size + untested.size;
    longOrigins.clear();
    readsOperand.clear();
    lists.clear();
    plan = planPrints();
  } while (conflicts.size + needsRecords.size + untested.size !== found);
  return {
    arguments: plan.shown,
    marks: plan.marks,
    origins: longOrigins,
    lists,
    recordsRange,
    received,
    isScalar: isScalarValue,
  };
}
