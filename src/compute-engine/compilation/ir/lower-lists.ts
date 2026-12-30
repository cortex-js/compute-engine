/**
 * The lowering of collections: a list operand as a source (its length and
 * the element at an index from 0), a `Range` read through its count and
 * the arithmetic of its elements (no list is made unless its value is
 * read), the reductions (`Sum`, `Product`, `Max`, `Min`, `Reduce`) as
 * counted loops, and `Map`, `Filter` and `Comprehension` as builds.
 */

import { hasListingEffect } from '../../boxed-expression/listed-element.js';
import {
  isAbsentSymbol,
  isDictionary,
  isFunction,
  isNumber,
  isString,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import { asNumericRange, isSubtype } from '../../../common/type/subtype.js';
import type { Expression } from '../../global-types.js';
import {
  collectionElementType,
  requiredArity,
} from '../../../common/type/utils.js';
import {
  argsOf,
  isRecord,
  elementIndex,
  elementType,
  isSubLane,
  isSubType,
  lengthValues,
  looseRecord,
  mapLengths,
  outsOf,
  recursiveFunctions,
  regionsOf,
  heldCell,
  withShape,
  scalarType,
  typeToString,
  type Instr,
  type IRType,
  type Lane,
  type Length,
  type Program,
  type Region,
  type V,
} from './ir.js';
import {
  REDUCTIONS,
  rowOfHead,
  rowOfOp,
  signatureOf,
  type OperatorRow,
} from './operators.js';
import {
  isLibraryConstant,
  isLibraryLowering,
} from '../../library-shadowing.js';
import { isTupleOrTupleUnionShapedType } from '../../collection-utils.js';
import {
  decline,
  Decline,
  foldSum,
  fullyListed,
  listedOf,
  typeMismatch,
  LowerAgain,
  type Expected,
  type Binding,
  type Frame,
  type Fn,
  type Lowering,
  type Source,
  localCallSource,
  userBinding,
} from './lower-context.js';
import { SCALARIZE_LIMIT } from './passes.js';
import { shaderBounds } from './shader-bounds.js';
import { emptyBigOpValue } from '../../symbolic/big-op-identity.js';
import { MAX_CHUNK_COUNT } from '../../numerics/value-scaled-caps.js';
import { brangeCount } from '../bigint-runtime.js';
import { isText, textClusters, textOrder } from './lower-strings.js';

/** The rows of a list of lists whose rows can have different lengths
 *  (`chunks()`): `source()` reads them one by one, `rows()` makes the value
 *  of the lane `rows`. Of a value of the lane, `lane` is the lane of its
 *  elements, and `row(i)` the row at the index `i` from 1 known at run
 *  time with `length`, the value of its `Length`, NaN where `i` is out of
 *  range. */
export type Rows = {
  source: () => Source;
  rows: () => V;
  groups?: readonly V[];
  lane?: 'integer' | 'real';
  row?: (i: V) => { row: V; length: V };
};

/** The name of a parameter of a function literal: a symbol, or a symbol
 *  with a type (`Typed(z, "real")`), also with a default value
 *  (`Optional(z, 2)`, `Optional(Typed(z, "real"), 2)`). */
export function parameterName(p: Expression): string | undefined {
  if (isFunction(p, 'Optional') && p.nops === 2) p = p.ops[0];
  if (isFunction(p, 'Typed')) p = p.ops[0];
  return isSymbol(p) ? p.symbol : undefined;
}

/** Use the definition bound to the symbol. Boxing a call by name here
 *  could pick up a later declaration. */
function callbackHead(f: Expression & { symbol: string }): Fn {
  return {
    operator: f.symbol,
    operatorDefinition: f.operatorDefinition,
    valueDefinition: f.valueDefinition,
    engine: f.engine,
  } as Fn;
}

export function namedUser(f: Expression & { symbol: string }) {
  return userBinding(callbackHead(f));
}

function callbackArity(g: Expression): 1 | 2 {
  const user = isSymbol(g) ? namedUser(g) : undefined;
  return requiredArity((user?.literal ?? g).type.type) === 1 ? 1 : 2;
}

/** The function literal `(p1, …, pn) ↦ Op(p1, …, pn)` of a symbol `f` that
 *  names a library operator `Op`, which the interpreter applies
 *  as the call `Op(a1, …, an)`, and `(p1, …, pn) ↦ f(p1, …, pn)` of a user
 *  function of `n` parameters; `f` itself otherwise (a user function of
 *  another arity or with no `n`, a shadowed name, a parameter, a name of
 *  `vars`). A row of a fixed arity takes `n` of that arity, a variadic row
 *  any `n` (2 when `n` is not given: the combiner of a `Reduce`); a `chain`
 *  row, none. */
export function operatorLiteral(
  f: Expression,
  rows: readonly OperatorRow[],
  n?: number,
  vars?: readonly string[]
): Expression {
  if (!isSymbol(f) || vars?.includes(f.symbol)) return f;
  const name = f.symbol;
  const node = callbackHead(f);
  // A user function of `n` parameters (a `Map`, a `Filter`, a quantifier),
  // or of more whose parameters after the `n`th have a default: the
  // interpreter applies it as the call `f(a1, …, an)`, which the canonical
  // form completes with the defaults. The call is boxed here, so its head
  // must resolve to the definition of `f`.
  const user = userBinding(node);
  if (user !== undefined) {
    const ps = Array.from({ length: n ?? 0 }, (_, i) => `_p${i + 1}`);
    const total = user.literal.nops - 1;
    const required = user.literal.ops
      .slice(1)
      .filter((p) => !isFunction(p, 'Optional')).length;
    if (
      n === undefined ||
      n > total ||
      n < required ||
      userBinding(f.engine.box([name, ...ps]) as never)?.key !== user.key
    )
      return f;
    return f.engine.box(['Function', [name, ...ps], ...ps]);
  }
  // Collection operators with dedicated lowerings have no scalar row.
  // In a unary callback use their existing arity rules. The body still
  // has to compile for the actual element, just as in r ↦ Length(r).
  const arity =
    rowOfHead(rows, name)?.arity ??
    (n === 1 && unaryCollection(name) ? 1 : undefined);
  const k = arity === 'variadic' ? (n ?? 2) : arity;
  if (
    typeof k !== 'number' ||
    k < 1 ||
    (n !== undefined && k !== n) ||
    !isLibraryLowering(node, name)
  )
    return f;
  // Boxing the literal resolves its head in the current scope. A later
  // declaration must not replace the callback bound in the original Map.
  // A raw name has no prior binding. isLibraryLowering already checked
  // its spelling in the current scope.
  if (node.operatorDefinition !== undefined) {
    const binding = f.engine.lookupDefinition(name);
    if (
      !binding ||
      !('operator' in binding) ||
      binding.operator !== node.operatorDefinition
    )
      return f;
  }
  const ps = Array.from({ length: k }, (_, i) => `_p${i + 1}`);
  return f.engine.box(['Function', [name, ...ps], ...ps]);
}

/** `l` is a literal `List` of the library (a user definition declines in
 *  `cx.value()`, which lowers a host handler's answer). */
export const literalList = (cx: Lowering, l: Expression): l is Fn =>
  isFunction(l, 'List') && cx.isLibrary(l);

/** The numbers of operands of the list operators that compile
 *  (`collection()`). Unlisted heads take one or more operands. */
const ARITY: Readonly<Record<string, readonly number[]>> = Object.freeze({
  Count: [1, 2],
  IsEmpty: [1],
  Rest: [1],
  Most: [1],
  Reverse: [1],
  Take: [2],
  Drop: [2],
  RotateLeft: [1, 2],
  RotateRight: [1, 2],
  Covariance: [2],
  PopulationCovariance: [2],
  Correlation: [2],
  Sort: [1, 2],
  Ordering: [1, 2],
  Unique: [1],
  Any: [1, 2],
  All: [1, 2],
  Contains: [2],
  IndexOf: [2],
  Dot: [2],
  Norm: [1, 2],
  DeleteAt: [2],
  Insert: [3],
  Slice: [3],
  Linspace: [1, 2, 3],
  Chunk: [2],
  Partition: [2, 3],
  TakeWhile: [2],
  DropWhile: [2],
  FlatMap: [2],
  Scan: [2, 3],
  Element: [2],
  Identity: [1],
  CountIf: [2],
  Find: [2],
  IndexWhere: [2],
  Position: [2],
  ArgMax: [1, 2],
  ArgMin: [1, 2],
  MaxBy: [2],
  MinBy: [2],
  RandomSample: [2],
  StartsWith: [2],
  EndsWith: [2],
  ContainsSequence: [2],
});

function unaryCollection(name: string): boolean {
  return (
    (Object.hasOwn(ARITY, name) && ARITY[name].includes(1)) ||
    REDUCTIONS.has(name) ||
    STATISTICS.has(name) ||
    VARIANCES.includes(name) ||
    ['Length', 'First', 'Second', 'Third', 'Last', 'Mean'].includes(name)
  );
}

/** The list operators of CE-1531 (`more()`). */
const MORE: ReadonlySet<string> = new Set([
  'Append',
  'DeleteAt',
  'Insert',
  'Slice',
  'Linspace',
  'Chunk',
  'Partition',
  'TakeWhile',
  'DropWhile',
  'FlatMap',
  'Scan',
  'Tabulate',
  'Element',
  'Identity',
  'CountIf',
  'Find',
  'IndexWhere',
  'Position',
  'ArgMax',
  'ArgMin',
  'MaxBy',
  'MinBy',
  'RandomSample',
  'ApplyWhole',
  'StartsWith',
  'EndsWith',
  'ContainsSequence',
]);

/** The variances and the standard deviations (`variance()`). */
const VARIANCES: readonly string[] = [
  'Variance',
  'PopulationVariance',
  'StandardDeviation',
  'PopulationStandardDeviation',
];

/** The statistics that are one operation of the runtime (`statistic()`),
 *  with that operation: of one list of real numbers, and of two. `Quartiles`
 *  and `InterquartileRange` are made of `quartile1`, `median` and
 *  `quartile3`. */
const STATISTICS: ReadonlyMap<string, string | undefined> = new Map([
  ['Median', 'median'],
  ['Mode', 'mode'],
  ['Quartiles', undefined],
  ['InterquartileRange', undefined],
  ['Skewness', 'skewness'],
  ['Kurtosis', 'kurtosis'],
]);
const PAIRED_STATISTICS = new Map([
  ['Covariance', 'covariance'],
  ['PopulationCovariance', 'pcovariance'],
  ['Correlation', 'correlation'],
]);

/** The heads that keep a slice of a list as a list. */
const SLICES = new Set(['Drop', 'Take', 'Rest', 'Most', 'Reverse']);

/** The operators that read every element of their first operand, in the
 *  interpreter too: `Reduce`, and the others with one operand. */
const WHOLE_READERS = new Set([
  'Sum',
  'Product',
  'Reduce',
  'Length',
  'ListFrom',
  'Last',
  'Max',
  'Min',
]);

/** The decline of a read of the rows of `Chunk` or `Partition`, which
 *  have no element lane, as a list. */
const CHUNK_ROWS =
  'the rows of a `Chunk` or a `Partition` read as a list (the result of the program only)';

export function listLowering(
  cx: Lowering,
  matrixProduct?: (e: Fn, a: V, c: V) => V
) {
  const { b, type } = cx;
  const op = (name: string) => rowOfOp(cx.rows, name)!.row;
  const integer = (n: number) => b.constant(n, 'integer');
  /** `⌊a/d⌋` of integers: the floor division of the bigint mode, which has
   *  no real lane for the quotient. */
  const floorDiv = (e: Fn, a: V, d: V): V =>
    cx.can.numbers !== 'bigint'
      ? cx.apply(e, 'Floor', [cx.apply(e, 'Divide', [a, d])])
      : cx.constant(d) === 1
        ? a
        : cx.apply(e, op('floordiv.int'), [a, d]);
  const boundsOf = shaderBounds(
    cx.constant,
    (v) => b.defs.get(v),
    cx.inputBounds
  );
  // The bodies written out in the program: the elements of the builds on
  // GLSL (`over()`) and the terms of the sums (`writtenOut()`).
  let unrolled = 0;
  /** Look through one completed single-result call for a fact about
   *  its result. The call stays in place, including all its effects. */
  const returned = (v: V): V => {
    const call = b.producers.get(v);
    if (call?.k !== 'call' || call.outs.at(-1) !== v) return v;
    const f = b.functions.find((f) => f.name === call.fn);
    return f?.results.length === 1 ? f.body.yields[0] : v;
  };

  /** Bind the actual range value alongside the zero-based offset of
   *  this pass. A range ending at zero can descend, so its first value
   *  alone does not establish a positive index. */
  const bindIndex = (frame: Frame, name: string, s: Source, k: V, x: V) => {
    frame.names.set(name, { v: x, role: 'index' });
    if (s.unitEnd === undefined) return;
    const last = cx.constant(returned(s.unitEnd));
    if (last !== undefined && Number.isSafeInteger(last) && last > 0)
      frame.range = { index: x, offset: k, last };
  };

  /** `f()` in a loop frame where `name` is the index `k`. */
  const indexed = <T>(name: string, k: V, f: () => T): T =>
    cx.withFrame(true, (frame) => {
      frame.names.set(name, { v: k, role: 'index' });
      return f();
    });

  /** The list `l` as a source. Its element is `elem`, and of a list of
   *  strings `text.elem`, which conditions it (CE-1556): no absent string
   *  comes out of it, as every caller reads it at an index in range, the
   *  index of a build, a filter or a loop over the length (`over()`,
   *  `reindexed()`, `mapLists()`, `where()`, `quantifier()`, `reduce()`,
   *  the loops of `Scan`, `Unique`, `ContainsSequence`, `Dot`, `Norm`, a
   *  `for` loop, `Apply`, `Tuple`, a selection and the threaded calls of
   *  `lower.ts` and `lower-functions.ts`), that index shifted below a
   *  length it is tested against (`join()`, `appended()`, `Insert`,
   *  `ReplaceAt` of `lower.ts`), the indices that `sample` draws, the
   *  permutation of `text.ordering` (`Sort`), or a constant in
   *  range (`at()` of `lower.ts`, the rows of a `Chunk`). Two read a
   *  computed index: `Find` (`s.at(head(kept))`) declines for strings, and
   *  `elementOf()` reads in a region that is not emitted. */
  const listSource = (l: V): Source => {
    // A list of lists of run-time length (an input, a parameter or a value
    // that the program makes, CE-1736): its rows, as `chunks()` reads them.
    // The rows of `Chunk` or `Partition` have no element lane: the result
    // of the program only.
    if (type(l).lane === 'rows') {
      const lane = cx.rowsElements.get(l);
      if (lane === undefined) decline(cx.root, CHUNK_ROWS);
      return rowsOf(cx.root, l, lane).source();
    }
    const n = type(l).shape[0];
    // An element of a list of tuples is a tuple.
    const axis = cx.tuples.get(l);
    return {
      list: l,
      length: typeof n === 'number' ? integer(n) : n.v,
      at: (k) => {
        const x = b.op(
          type(l).lane === 'string' ? 'text.elem' : 'elem',
          [l, k],
          elementType(type(l))
        );
        if (axis !== undefined && axis > 0) cx.tuples.set(x, axis - 1);
        return x;
      },
    };
  };

  /** The list of `length` elements whose element at the index `k` is
   *  `f(k)`. A list of a constant length of at most `most` is the list of its
   *  elements. */
  const built = (
    site: Expression,
    length: V,
    f: (k: V) => V,
    most = cx.unrollBuilds
  ): V => {
    const n = cx.constant(length);
    if (n !== undefined && n >= 1 && n <= most && isFunction(site))
      return cx.list(
        site,
        Array.from({ length: n }, (_, j) => f(integer(j)))
      );
    const k = b.newValue(scalarType('integer'));
    return cx.region('build', [length], [k], () => [f(k)], site)[0];
  };

  /** The checks that `agree()` made: the lengths that each one proves
   *  equal (`members`), while the region where it is made is open. */
  const agreed: {
    check: 'rows.agree' | 'rows.square';
    base: V;
    zero: V;
    members: Set<V>;
    region: Region;
  }[] = [];

  /** Two lengths `x` and `y` that an operation reads, which must be equal:
   *  of two lists that an element-wise operation, a call mapped over lists
   *  or `Dot` reads at each index, the inner lengths of `MatrixMultiply`,
   *  and the two lengths of the matrix of `Trace` (`check` is
   *  `rows.square`). The one place that decides what happens when they are
   *  not one value or equal constants: on JavaScript, the check `check`,
   *  whose value is 0 and which throws a `RangeError` where they differ, as
   *  the interpreter's value is an error (user decision 2026-11-25). It is
   *  made where the operation is, before its loops; a check `check` of the
   *  same lengths in an open region has proved them equal, and is read
   *  again.
   *  `base` is the length to read (the constant, when one of them is one),
   *  and `zero` the value 0 of the check: the initial value of a sum, so
   *  that `dce` keeps the check and a sum of a constant length stays
   *  written out (a build reads `agreedLength()`). Where `x` and `y` are
   *  one value or equal constants, `x` and no check. Elsewhere,
   *  `undefined`: the callers keep their behaviour there. Two constants
   *  that differ are the callers' decline. */
  const agree = (
    x: V,
    y: V,
    check: 'rows.agree' | 'rows.square' = 'rows.agree'
  ): { base: V; zero?: V } | undefined => {
    if (
      x === y ||
      (cx.constant(x) !== undefined && cx.constant(x) === cx.constant(y))
    )
      return { base: x };
    if (!cx.can.dynamicLists) return undefined;
    const open = agreed.filter((a) => b.isOpen(a.region));
    const known = open.find(
      (a) => a.check === check && a.members.has(x) && a.members.has(y)
    );
    if (known !== undefined) return known;
    let zero = b.op(check, [x, y], scalarType('integer'));
    // The lengths that the checks of `x` or `y` proved equal to them. The
    // value 0 reads the value 0 of those checks too, so that a reader that
    // relies on one of their equalities keeps each of them (`dce`).
    const members = new Set([x, y]);
    for (const a of open)
      if (a.members.has(x) || a.members.has(y)) {
        a.members.forEach((m) => members.add(m));
        zero = b.op('add.int', [zero, a.zero], scalarType('integer'));
      }
    const base =
      cx.constant(x) !== undefined || cx.constant(y) === undefined ? x : y;
    const made = { check, base, zero, members, region: b.current() };
    agreed.push(made);
    return made;
  };

  /** The constant that the length `n` is: its value, or a constant that a
   *  check of an open region proved it equal to (`agree()`), so that two
   *  constants that differ decline as they did before the check: the length
   *  of `List(1, 2, 3)·L` is 3. */
  const knownLength = (n: V): number | undefined => {
    const c = cx.constant(n);
    if (c !== undefined) return c;
    for (const a of agreed)
      if (b.isOpen(a.region) && a.members.has(n))
        for (const m of a.members)
          if (cx.constant(m) !== undefined) return cx.constant(m);
    return undefined;
  };

  /** Strict broadcasting cannot join two different known lengths. Check
   *  every axis before emitting any run-time agreement checks. */
  const conflictingLengths = (lengths: readonly V[]): boolean => {
    let known: number | undefined;
    for (const n of lengths) {
      const k = knownLength(n);
      if (k === undefined) continue;
      if (known !== undefined && known !== k) return true;
      known = k;
    }
    return false;
  };

  /** The length of a build that reads, at each index, two lists of the
   *  lengths `x` and `y` (`agree()`): `x` where they are one value or equal
   *  constants; on JavaScript, the length plus the value 0 of the check, so
   *  that the build, and each reader of its length, reads the check;
   *  elsewhere `undefined`. */
  const agreedLength = (site: Expression, x: V, y: V): V | undefined => {
    const a = agree(x, y);
    if (a?.zero === undefined) return a?.base;
    const made = agreed.find((m) => m.zero === a.zero)!;
    // A pure operation: one value while its region is open.
    const length = cx.apply(site, 'Add', [made.base, made.zero]);
    made.members.add(length);
    return length;
  };

  /** A declared broadcast zips equal lengths, for both a named call
   *  and `Apply`. Different constants decline. JavaScript can compare
   *  dynamic lengths once before the loop. */
  const broadcastLength = (e: Fn, sources: Source[]): V =>
    sources
      .map((s) => s.length)
      .reduce((n, m) => {
        const a = knownLength(n);
        const b = knownLength(m);
        return (
          (a !== undefined && b !== undefined && a !== b
            ? undefined
            : agreedLength(e, n, m)) ??
          decline(
            e,
            `list arguments of \`${e.operator}\` whose lengths are not one value (lists of different lengths give incompatible-dimensions)`
          )
        );
      });

  /** The list `e` as a source; with `scalars`, a scalar is its value. A
   *  tuple is a source only with `tuple` (`Length`: the value on a tuple is
   *  the value on the list of its elements). A tuple is not a collection,
   *  and the other heads refuse it in the interpreter
   *  (`docs/plans/2026-11-29-tuple-as-value.md`, item 7). */
  function source(e: Expression, scalars?: false, tuple?: boolean): Source;
  function source(
    e: Expression,
    scalars: true,
    tuple?: boolean,
    expected?: Expected
  ): Source | V;
  function source(
    e: Expression,
    scalars = false,
    tuple = false,
    expected?: Expected
  ): Source | V {
    // The rows of a `Chunk` or a `Partition`, each made where it is read.
    // Of another expression, its value (`chunks()` lowers it).
    const r = chunks(e, expected);
    if (r !== undefined && typeof r !== 'number') return r.source();
    // A host's `Range` (a handler, `cx.isLibrary()`) is lowered in
    // `cx.value()`.
    if (r !== undefined || !isFunction(e, 'Range') || !cx.isLibrary(e)) {
      const l = r ?? cx.value(e, true, expected)!;
      if (cx.tuples.get(l) === 0 && !tuple)
        decline(e, 'a tuple where a list is read');
      const pairs = pairRows(e, l);
      if (pairs) return pairs.source();
      if (type(l).shape.length > 0) return listSource(l);
      // Splicing a folded child could append one leaf or spread a list.
      // Only the outer stack has a known list shape.
      if (type(l).lane === 'held')
        decline(e, 'a recursive value used as a list operand');
      if (scalars) return l;
      decline(e, 'a scalar where a list is required');
    }
    if (e.nops < 2 || e.nops > 3)
      decline(e, `a \`Range\` of ${e.nops} operands`);
    // The bigint mode has no real lane. Of an integer start and an integer
    // step, the elements are integers, and an upper bound that is not one
    // is its floor for a positive step and its ceiling for a negative one
    // (`Range(1, n/2)` at `n = 7` is `[1, 2, 3]`); with no step, the
    // floor where it is not below the start, else the ceiling.
    const operand = (x: Expression, i: number, start?: V): V => {
      if (
        cx.can.numbers !== 'bigint' ||
        i !== 1 ||
        !isFunction(x) ||
        x.isInteger === true ||
        x.isPure === false
      )
        return cx.scalar(x);
      const step = e.ops[2];
      const sign =
        step === undefined
          ? 0
          : isNumber(step) && step.isInteger === true && step.re !== 0
            ? Math.sign(step.re)
            : undefined;
      if (sign === undefined) return cx.scalar(x);
      const rounded = (h: string) => cx.scalar(x.engine._fn(h, [x]));
      if (sign !== 0) return rounded(sign > 0 ? 'Floor' : 'Ceil');
      const f = rounded('Floor');
      return cx.branch(
        e,
        cx.apply(e, 'LessEqual', [start!, f]),
        () => f,
        () => rounded('Ceil'),
        true
      )!;
    };
    // Real operands: the elements are the reals `lo + k·step`, as the
    // interpreter's (`Range(0.5, 3.7)` is `[0.5, 1.5, 2.5, 3.5]`).
    const operands: V[] = [];
    const [lo, hi, given] = e.ops.map((x, i) => {
      const v = operand(x, i, operands[0]);
      operands.push(v);
      if (type(v).lane !== 'integer' && type(v).lane !== 'real')
        decline(x, 'a `Range` of an operand that is not a real number');
      const c = cx.constant(v);
      if (c !== undefined && !Number.isFinite(c))
        decline(
          x,
          'a `Range` of an operand that is a constant infinity or NaN'
        );
      return v;
    });
    // Integer constant operands give a constant count, so that a build over
    // the `Range` is written out where a build of that length is (`over()`):
    // on GLSL, `Map(f, Range(1, 16))`. The count is exact (`brangeCount()`
    // of `bigint-runtime.ts`), as the interpreter's on integers; a real
    // operand keeps `rangecount`.
    const ints =
      cx.fold &&
      [lo, hi, given]
        .map((v) => (v === undefined ? 0 : cx.constant(v)))
        .every((c) => c !== undefined && Number.isSafeInteger(c));
    const [a, z] = ints ? [cx.constant(lo)!, cx.constant(hi)!] : [0, 0];
    const step =
      given ??
      (ints
        ? integer(z >= a ? 1 : -1)
        : cx.apply(e, op('rangestep'), [lo, hi]));
    // Range(1, Length(L), 1) also has the right length for an empty L.
    // An omitted step would count down from 1 to 0 in that case.
    const indices =
      cx.can.fullRuntime &&
      cx.inputLengths.has(hi) &&
      cx.constant(lo) === 1 &&
      given !== undefined &&
      cx.constant(given) === 1;
    const length = indices
      ? hi
      : ints
        ? integer(
            Number(
              brangeCount(BigInt(a), BigInt(z), BigInt(cx.constant(step)!))
            )
          )
        : cx.apply(e, op('rangecount'), [lo, hi, step]);
    const at = (k: V) =>
      cx.apply(e, 'Add', [lo, cx.apply(e, 'Multiply', [k, step])]);
    const unitFromOne =
      cx.constant(lo) === 1 &&
      (given === undefined || cx.constant(given) === 1);
    return { length, at, unitEnd: unitFromOne ? hi : undefined };
  }

  /** A shader reduction can consume a scalar comprehension of a small
   *  integer range directly. The range's count is a value, with no list
   *  of that length in the program. One scalar multiplier of the range
   *  scales each element and keeps the count and traversal order. */
  const boundedComprehension = (e: Expression): Source | undefined => {
    if (
      cx.can.runtimeLengths ||
      !isFunction(e, 'Comprehension') ||
      !cx.isLibrary(e) ||
      e.type.matches('error') ||
      e.nops !== 2
    )
      return undefined;
    const [body, clause] = e.ops;
    if (
      !isFunction(clause, 'Element') ||
      clause.nops !== 2 ||
      !isSymbol(clause.ops[0])
    )
      return undefined;
    const name = clause.ops[0].symbol;
    let range = clause.ops[1];
    let factor: Expression | undefined;
    if (
      isFunction(range, 'Multiply') &&
      cx.isLibrary(range) &&
      range.nops === 2
    ) {
      const [a, z] = range.ops;
      if (isNumber(a)) [factor, range] = [a, z];
      else if (isNumber(z)) [factor, range] = [z, a];
    }
    if (!isFunction(range, 'Range') || !cx.isLibrary(range) || range.nops !== 2)
      return undefined;
    const sourceRange = range;
    let stream: Source | undefined;
    const tried = cx.attempt(
      () => {
        const [lo, hi] = sourceRange.ops.map(cx.scalar);
        const a = boundsOf(lo);
        const z = boundsOf(hi);
        if (
          // Constant ranges already have a source with an exact count.
          (cx.constant(lo) !== undefined && cx.constant(hi) !== undefined) ||
          type(lo).lane !== 'integer' ||
          type(hi).lane !== 'integer' ||
          a === undefined ||
          z === undefined ||
          ![...a, ...z].every(
            (x) => Number.isFinite(x) && Math.abs(x) < 2 ** 20
          ) ||
          Math.max(z[1] - a[0], a[1] - z[0]) >= SCALARIZE_LIMIT
        )
          return undefined;
        const step = cx.apply(sourceRange, op('rangestep'), [lo, hi]);
        const delta = cx.apply(sourceRange, 'Subtract', [hi, lo]);
        const length = cx.apply(sourceRange, 'Add', [
          cx.apply(sourceRange, 'Abs', [delta]),
          integer(1),
        ]);
        const scale = factor === undefined ? undefined : cx.scalar(factor);
        stream = {
          length,
          at: (k) => {
            const before = b.changes();
            const index = cx.apply(sourceRange, 'Add', [
              lo,
              cx.apply(sourceRange, 'Multiply', [k, step]),
            ]);
            const v = indexed(
              name,
              scale === undefined
                ? index
                : cx.apply(e, 'Multiply', [scale, index]),
              () => cx.value(body)!
            );
            if (b.changes() !== before)
              decline(e, 'a `Comprehension` with an effect');
            return v;
          },
        };
        return length;
      },
      () => true,
      () => {}
    );
    return tried === undefined ? undefined : stream;
  };

  /** A term of an indexed `Sum` or `Product` that is a list: a flat list
   *  of numbers, a tuple, or a list of tuples, each tuple of a constant
   *  length (the interpreter adds tuples element by element). */
  const listTerm = (t: V): boolean => {
    const [shape, axis] = [type(t).shape, cx.tuples.get(t)];
    if (axis === undefined) return shape.length === 1;
    return shape.length === axis + 1 && typeof shape[axis] === 'number';
  };

  const pointTerm = (t: V): boolean =>
    cx.tuples.get(t) === 0 && listTerm(t) && isSubLane(type(t).lane, 'real');

  /** The list of the length `n` whose every element is `x`. */
  const filled = (e: Fn, n: Length, x: V): V =>
    over(
      e,
      { length: typeof n === 'number' ? integer(n) : n.v, at: (k) => k },
      '',
      () => x,
      false,
      e
    );

  /** The value of the shape `shape` whose every number is `x`, a tuple at
   *  the axis `axis` (`cx.tuples`). */
  const filledAs = (
    e: Fn,
    shape: readonly Length[],
    axis: number | undefined,
    x: V
  ): V => {
    if (shape.length === 0) return x;
    const inner = filledAs(
      e,
      shape.slice(1),
      axis === undefined || axis === 0 ? undefined : axis - 1,
      x
    );
    // A build of tuples is a list of tuples (`keep()` of `lower.ts`).
    const v = filled(e, shape[0], inner);
    if (axis === 0) cx.tuples.set(v, 0);
    return v;
  };

  /** A counted loop from `lo` to `hi` that carries the accumulator of
   *  `r`, from `init`, over the value of `term` at each index. With
   *  `allowList`, a term may be a flat list, a tuple or a list of
   *  tuples (`listTerm()`) whose length is known before
   *  the loop: the accumulator then has the shape of the term, from `init`
   *  in each element, and the terms are added element by element
   *  (`README.md`, "Lists"). */
  const accumulate = (
    e: Fn,
    r: OperatorRow,
    init: V,
    lo: V,
    hi: V,
    term: (k: V) => V,
    allowList?: (t: V) => boolean
  ): V => {
    const k = b.newValue(scalarType('integer'));
    const params = [k];
    let lane: Lane | undefined;
    let shape: readonly Length[] = [];
    let axis: number | undefined;
    const body = b.region(params, () => {
      const t = term(k);
      lane = signatureOf(r, [type(init), type(t)])?.[1] as Lane | undefined;
      shape = type(t).shape;
      axis = cx.tuples.get(t);
      if (lane === undefined || (shape.length > 0 && !allowList?.(t)))
        decline(e, 'a term that is not a number');
      const acc = b.newValue({ lane, shape });
      if (axis !== undefined) cx.tuples.set(acc, axis);
      params.push(acc);
      const next = cx.apply(e, r, [acc, t]);
      if (type(next).lane !== lane)
        decline(e, 'an accumulator that changes lane');
      return [next];
    });
    // The length of a list term is a value made before the loop (the
    // length of an input, of a list computed outside the sum): a length
    // computed in the loop can change from term to term, and the
    // accumulator has one length.
    const n = shape[0];
    if (n !== undefined && typeof n !== 'number' && definedIn(body, n.v))
      decline(e, 'a term that is a list whose length is computed in each term');
    const out = b.newValue({ lane: lane!, shape });
    if (axis !== undefined) cx.tuples.set(out, axis);
    const start = filledAs(e, shape, axis, cx.widen(init, lane!));
    b.emit({ k: 'loop', outs: [out], lo, hi, init: [start], body });
    return out;
  };

  /** `v` is a parameter of `r` or a value defined in it. */
  const definedIn = (r: Region, v: V): boolean =>
    r.params.includes(v) ||
    r.body.some(
      (i) => outsOf(i).includes(v) || regionsOf(i).some((x) => definedIn(x, v))
    );

  /** The sums whose term held a loop that no limit made: a nest of
   *  constant sums tries each once, not once per term of the sums around
   *  it. `limited`: a sum was refused by a limit (the bodies written out,
   *  the nodes); the lowering then attempts no more sums, since in a nest
   *  of few terms each level would double the attempts. */
  const looped = new WeakSet<Expression>();
  let limited = false;
  /** The bodies that the sums of `x` with `Limits` of two integers (a
   *  literal, or the value a free name holds) write out when each of them
   *  is (a lower bound: a call is 0). */
  const counted = new WeakMap<Expression, number>();
  const bodies = (x: Expression): number => {
    if (!isFunction(x)) return 0;
    if (counted.has(x)) return counted.get(x)!;
    let c = x.ops.reduce((s, o) => s + bodies(o), 0);
    const [body, l] = x.ops;
    if (/^(Sum|Product)$/.test(x.operator) && isFunction(l, 'Limits')) {
      const [a, z] = l.ops.slice(1).map((y) => {
        const v = cx.numberOf(y);
        return v !== undefined && isNumber(v) ? v.re : NaN;
      });
      const n = z - a + 1;
      if (Number.isInteger(n) && n >= 1 && n <= cx.unrollSums)
        c = n * (1 + bodies(body));
    }
    counted.set(x, c);
    return c;
  };
  const loops = (i: Instr): boolean =>
    i.k === 'loop' || regionsOf(i).some((r) => r.body.some(loops));

  /** The fold of `r` from `init` over the terms at the indices from `lo` to
   *  `hi`, in ascending order, each term lowered with its index a constant:
   *  the loop's operations, with no loop. `undefined`, and the loop runs, in
   *  the cases of `README.md`, "Lists" (a sum written out). With
   *  `identity`, `init` is the identity of `r`: the fold starts at the
   *  first term when the loop's accumulator has its lane. With `allowList`, a
   *  term may be a flat list, a tuple or a list of tuples (`listTerm()`,
   *  `accumulate()`). */
  const writtenOut = (
    e: Fn,
    r: OperatorRow,
    init: V,
    lo: V,
    hi: V,
    term: (k: V) => V,
    identity = false,
    allowList?: (t: V) => boolean
  ): V | undefined => {
    const [a, z] = [cx.constant(lo), cx.constant(hi)];
    const n = a === undefined || z === undefined ? 0 : z - a + 1;
    const room = SCALARIZE_LIMIT ** 2 - unrolled;
    if (n < 1 || !(n <= cx.unrollSums) || looped.has(e) || limited)
      return undefined;
    // A nest of sums that cannot all be written out keeps this loop: an
    // attempt would lower the nest below once more per level.
    if (isFunction(e.ops[1], 'Limits') && n * (1 + bodies(e.ops[0])) > room)
      return undefined;
    if (n > room) return void (limited = true);
    cx.attempted();
    const before = unrolled;
    unrolled += n;
    // A body that holds a loop, a call of a function on a cycle of calls or
    // a complex value (`Sqrt(k)` at k = -1, where the loop's real kernel
    // gives NaN) keeps the loop.
    const accept = (region: Region): boolean => {
      const cyclic = recursiveFunctions(b.functions);
      const straight = (r: Region): boolean =>
        r.body.every(
          (i) =>
            i.k !== 'loop' &&
            !(i.k === 'call' && cyclic.has(i.fn)) &&
            outsOf(i).every((o) => type(o).lane !== 'complex') &&
            regionsOf(i).every(straight)
        );
      return straight(region);
    };
    return cx.attempt(
      (spent, left) => {
        const effects = b.effects;
        let acc = init;
        for (let j = 0; j < n; j++) {
          if (j > 0 && (spent() * (j + 1)) / j > left / 2)
            return void (limited = true);
          const from = b.current().body.length;
          const t = term(integer(a! + j));
          // A term that holds a loop: the sum keeps its loop (`accept`).
          // Unless a limit made that loop, the sum is not attempted again
          // in this lowering (a nest of constant sums).
          if (b.current().body.slice(from).some(loops)) {
            if (!limited) looped.add(e);
            return undefined;
          }
          const s = signatureOf(r, [type(acc), type(t)]);
          if ((type(t).shape.length > 0 && !allowList?.(t)) || !s)
            return undefined;
          // A tuple term: the fold starts from a tuple of `init`, as the
          // loop's accumulator (`accumulate()`); `init` and a tuple have no
          // sum.
          if (j === 0 && cx.tuples.has(t))
            acc = filledAs(
              e,
              type(t).shape,
              cx.tuples.get(t),
              cx.widen(init, s[1] as Lane)
            );
          acc =
            identity && j === 0 && s[1] === type(t).lane
              ? t
              : cx.apply(e, r, [acc, t]);
        }
        return b.effects === effects ? acc : undefined;
      },
      accept,
      () => (unrolled = before)
    );
  };

  /** `Sum(body, Limits(k, a, b))`: a loop from the identity of `r`. */
  const aggregate = (e: Fn, r: OperatorRow): V => {
    const limits = e.ops[1] as Fn;
    const index = limits.ops[0];
    if (limits.nops !== 3 || !isSymbol(index))
      decline(e, 'not one index with two bounds');
    // The interpreter counts from the floor of each bound to the floor of
    // the other (`normalizeIndexingSet()`): `Sum(k, Limits(k, 0.5, 3.7))`
    // is 6.
    const [lo, hi] = [limits.ops[1], limits.ops[2]].map((x) => {
      // The bigint mode has no real lane: a bound that is not an integer is
      // its `Floor` (`Floor(n/2)` is the floor division `⌊n/2⌋`).
      const v = cx.scalar(
        cx.can.numbers === 'bigint' && x.isInteger !== true
          ? x.engine._fn('Floor', [x])
          : x
      );
      // The interpreter leaves a sum over an impure bound unevaluated.
      if (x.isPure === false) decline(x, 'a bound that is not pure');
      // The interpreter sums a window of an infinite range; NaN is 1.
      const c = cx.constant(v);
      if (c !== undefined && !Number.isFinite(c))
        decline(x, 'a bound that is a constant infinity or NaN');
      // The interpreter gives `out-of-range` where the range is not empty.
      if (c !== undefined && Math.abs(c) > Number.MAX_SAFE_INTEGER)
        decline(x, 'a bound that is a constant beyond 2^53 - 1');
      if (type(v).lane === 'real') return cx.apply(x, 'Floor', [v]);
      if (type(v).lane !== 'integer')
        decline(x, 'a bound that is not a real number');
      return v;
    });
    const init = integer(REDUCTIONS.get(e.operator)!.identity);
    // A term may be a flat list, a tuple or a list of tuples: the
    // interpreter adds (multiplies) the terms element by element
    // (`accumulate()`). A `Product` of tuples declines: `Multiply` of two
    // tuples is not element by element.
    const term = (k: V) => indexed(index.symbol, k, () => cx.value(e.ops[0])!);
    const written = writtenOut(e, r, init, lo, hi, term, false, listTerm);
    if (written !== undefined) return written;
    const run = () => {
      // A sum that is the value of a function of a declared point result:
      // over a range of no term the call is an error, so the first index
      // throws there, before the loop.
      const [a, z] = [cx.constant(lo), cx.constant(hi)];
      // The least value of the upper bound that a type states
      // (`integer<1..>`): the declared type of a parameter, or its static
      // type.
      const least =
        cx.leastValues.get(hi) ??
        asNumericRange(limits.ops[2].type.type)?.lower;
      const held =
        a !== undefined &&
        (z !== undefined
          ? a <= z
          : (a <= 0 && cx.nonnegative(hi)) ||
            (least !== undefined && a <= Math.floor(least)));
      const checked = !held && cx.pointResults.has(e);
      const first = checked
        ? b.op('range.first', [lo, hi], scalarType('integer'))
        : lo;
      const v = accumulate(e, r, init, first, hi, term, listTerm);
      const n = type(v).shape[0];
      // Over a range with no term, the interpreter's value is a list of the
      // identity only when the static type of the sum states its length
      // (`emptyBigOpValue()`), and the identity (a number) otherwise. A
      // range from a constant at most 0 to a value proved `>= 0` (a
      // `Length`) holds a term, and so does one to a value whose type has a
      // lower bound at least the constant.
      const empty = emptyBigOpValue(e, e.operator as 'Sum' | 'Product');
      if (
        n !== undefined &&
        !held &&
        !checked &&
        !(isFunction(empty, 'List') && empty.nops === n)
      )
        decline(
          e,
          'a term that is a list, over a range that can be empty, where the interpreter gives a number (the type of the sum states no length)'
        );
      return v;
    };
    if (cx.budget === undefined || !Number.isFinite(cx.budget)) return run();
    // `iterationBudget`: a loop of more passes than the budget is NaN
    // (`CompilationOptions.iterationBudget`), `hi - lo < budget` otherwise.
    const span = cx.apply(e, 'Subtract', [hi, lo]);
    const budget = integer(Math.floor(cx.budget));
    const within = cx.apply(e, 'Less', [span, budget]);
    let lane: Lane = 'real';
    let shape: readonly Length[] = [];
    let axis: number | undefined;
    return cx.branch(
      e,
      within,
      () => {
        const v = run();
        lane = type(v).lane;
        shape = type(v).shape;
        axis = cx.tuples.get(v);
        return v;
      },
      () => {
        const nan =
          lane === 'complex'
            ? b.constant({ re: NaN, im: NaN }, 'complex')
            : b.constant(NaN, 'real');
        // A list (a tuple) of NaN for a list (a tuple) of terms.
        return filledAs(e, shape, axis, nan);
      },
      true
    )!;
  };

  /** The fold of `r` over the scalars and the elements of the lists of
   *  `items`, from `init`. With `empty`, the value when there is no term
   *  at all (`Max()` is NaN, where its identity is −∞). */
  const reduce = (
    e: Fn,
    r: OperatorRow,
    items: (Source | V)[],
    init: V,
    empty?: number,
    identity = false
  ): V => {
    let acc = init;
    for (const x of items)
      if (typeof x === 'number') acc = cx.apply(e, r, [acc, x]);
    const lists = items.filter((x): x is Source => typeof x !== 'number');
    for (const s of lists) {
      // A short list of a constant length is written out, from its first
      // element when `acc` is still the identity of `r` (`README.md`,
      // "Lists", the short lists).
      const n = cx.constant(s.length);
      // Empty Sum is scalar 0. A point-typed Mean keeps its shape even
      // when empty: the zero accumulator divided by 0 gives NaN in
      // each coordinate, as in the interpreter's pointMean().
      const points =
        cx.can.fullRuntime &&
        e.nops === 1 &&
        (e.operator === 'Sum' || e.operator === 'Mean') &&
        ((n !== undefined && n > 0) ||
          (e.operator === 'Mean' && e.type.matches('tuple')))
          ? pointTerm
          : undefined;
      if (n !== undefined && n >= 1 && n <= cx.unrollBuilds) {
        const written = writtenOut(
          e,
          r,
          acc,
          integer(0),
          integer(n - 1),
          s.at,
          identity && acc === init,
          points
        );
        if (written !== undefined) {
          acc = written;
          continue;
        }
      }
      const last = cx.apply(e, 'Subtract', [s.length, integer(1)]);
      acc = accumulate(e, r, acc, integer(0), last, s.at, points);
    }
    if (empty === undefined || lists.length < items.length) return acc;
    const total = lists
      .map((s) => s.length)
      .reduce((n, m) => cx.apply(e, 'Add', [n, m]));
    const none = cx.apply(e, 'Equal', [total, integer(0)]);
    const result = acc;
    return cx.branch(
      e,
      none,
      () => b.constant(empty, 'real'),
      () => result,
      true
    )!;
  };

  /** The list of lists `x`, lowered once: as a source of its rows, as
   *  `source()` reads it, and as a matrix when it is one, a list of rank 2
   *  of real or integer numbers that is no list of points (of a value of
   *  the lane `rows` whose rows have one length, `cx.asMatrix()`). */
  const gridOf = (x: Expression): { source: Source; matrix?: V } => {
    const c = chunks(x);
    if (c !== undefined && typeof c !== 'number')
      return {
        source: c.source(),
        // The rows of a `Chunk` or a `Partition` have no element lane.
        matrix: c.row === undefined ? undefined : cx.asMatrix(x, c.rows()),
      };
    const v = c ?? cx.value(x)!;
    if (cx.tuples.get(v) === 0) decline(x, 'a tuple where a list is read');
    const t = type(v);
    if (t.shape.length === 0) decline(x, 'a scalar where a list is required');
    return {
      source: listSource(v),
      matrix:
        t.shape.length === 2 &&
        !cx.tuples.has(v) &&
        (t.lane === 'integer' || t.lane === 'real')
          ? v
          : undefined,
    };
  };

  /** The row at the index `i` of the list of lists `s` that `e` reduces: a
   *  flat list of real or integer numbers. */
  const gridRow = (e: Fn, s: Source, i: V): V => {
    const row = s.at(i);
    const t = type(row);
    if (
      t.shape.length !== 1 ||
      cx.tuples.has(row) ||
      (t.lane !== 'integer' && t.lane !== 'real')
    )
      decline(e, 'a term that is not a number');
    return row;
  };

  /** `Sum(m)` and `Product(m)` of the matrix `m`: the interpreter adds
   *  (multiplies) its rows element by element, so the value is the list of
   *  the sums (products) of its columns, a build over the columns of the
   *  fold over the rows from the identity of `r`. Of no row the
   *  interpreter's value is the number 0 (or 1), not a list: the matrix
   *  must have a row, a number of rows that is a constant or that
   *  `cx.positive()` proves (an input of a matrix type). */
  const columns = (e: Fn, r: OperatorRow, m: V): V => {
    const [n, w] = type(m).shape.map((x) =>
      typeof x === 'number' ? integer(x) : x.v
    );
    if (!cx.positive(n))
      decline(
        e,
        `\`${e.operator}\` of a list of lists that can have no row, where the interpreter gives a number (an input or a parameter of a matrix type and a matrix of a stated number of rows have a row)`
      );
    const init = integer(REDUCTIONS.get(e.operator)!.identity);
    const rows = listSource(m);
    return built(e, w, (j) =>
      reduce(
        e,
        r,
        [{ length: n, at: (i) => listSource(rows.at(i)).at(j) }],
        init,
        undefined,
        false
      )
    );
  };

  /** `Max` and `Min` of operands of which one or more is a matrix
   *  (`grid`): of all the elements of each matrix, the fold over its rows
   *  of the fold over each row from the identity of `r`, and of the other
   *  operands as `reduction()` reads them. With no scalar operand the
   *  value is NaN where the lists and the matrices hold no element at all,
   *  as the interpreter's; the test is left out where each matrix has a
   *  constant number of rows and a constant row length. */
  const extremes = (
    e: Fn,
    r: OperatorRow,
    grid: (x: Expression) => boolean
  ): V => {
    const red = REDUCTIONS.get(e.operator)!;
    const init = b.constant(red.identity, 'real');
    // The number of elements of each list and of each matrix, `undefined`
    // for one that is known to hold an element.
    const counts: ((() => V) | undefined)[] = [];
    let scalars = 0;
    const items = e.ops.map((x): Source | V => {
      if (!grid(x)) {
        const s = source(x, true);
        if (typeof s === 'number') scalars += 1;
        else counts.push(() => s.length);
        return s;
      }
      const s = gridOf(x).source;
      let width: number | undefined = 0;
      const value = reduce(
        e,
        r,
        [
          {
            length: s.length,
            at: (i) => {
              const row = listSource(gridRow(e, s, i));
              width = cx.constant(row.length);
              return reduce(e, r, [row], init, undefined, true);
            },
          },
        ],
        init,
        undefined,
        true
      );
      const n = cx.constant(s.length);
      counts.push(
        n !== undefined && n >= 1 && width !== undefined && width >= 1
          ? undefined
          : () =>
              reduce(
                e,
                rowOfHead(cx.rows, 'Add')!,
                [
                  {
                    length: s.length,
                    at: (i) => listSource(gridRow(e, s, i)).length,
                  },
                ],
                integer(0)
              )
      );
      return value;
    });
    const value = items.every((x) => typeof x === 'number')
      ? items.length === 1
        ? (items[0] as V)
        : cx.apply(e, r, items as V[])
      : reduce(e, r, items, init, undefined, true);
    if (scalars > 0 || counts.some((c) => c === undefined)) return value;
    const total = counts
      .map((c) => c!())
      .reduce((n, m) => cx.apply(e, 'Add', [n, m]));
    return cx.branch(
      e,
      cx.apply(e, 'Equal', [total, integer(0)]),
      () => b.constant(red.empty!, 'real'),
      () => value,
      true
    )!;
  };

  // Only the immediate operand is consumed before the next statement.
  // Lower through value() so the source retains its lexical scope.
  let consumer: Fn | undefined;
  const consume = <T>(e: Fn, lower: () => T): T => {
    const outer = consumer;
    consumer = e;
    try {
      return lower();
    } finally {
      consumer = outer;
    }
  };

  /** A reduction head (`Sum`, `Max`, …) of lists and scalars. */
  const reduction = (e: Fn, r: OperatorRow): V => {
    const red = REDUCTIONS.get(e.operator)!;
    if (red.indexed && e.nops === 2 && isFunction(e.ops[1], 'Limits'))
      return aggregate(e, r);
    // `Sum(body, Element(k, L))` ranges over the elements of `L`: the
    // `Element` is a clause, not the boolean of a membership.
    if (e.ops.slice(1).some((x) => isFunction(x, 'Element')))
      decline(
        e,
        `\`${e.operator}\` over the elements of a list (an \`Element\` clause)`
      );
    // A literal list of scalars is read as its elements, with no array:
    // `Max(List(x, y))` is `Max(x, y)`, and `Sum(List(x, y))` is `Sum(x, y)`,
    // whose fold from the identity is the loop's. Only the library's `List`.
    const [l] = e.ops;
    const literal =
      e.nops === 1 &&
      literalList(cx, l) &&
      l.nops > 0 &&
      l.ops.every((x) => x.type.matches('number'))
        ? l.ops
        : undefined;
    // A matrix (a list of lists of numbers, of rows of one length): `Sum`
    // and `Product` of it are the list of the sums of its columns, the
    // interpreter's sum of its rows element by element, and `Max` and
    // `Min` read each of its elements.
    // On JavaScript outside the interval and the bigint modes, which keep
    // their declines (GLSL has no list of rank 2).
    const grid = (x: Expression) =>
      cx.can.fullRuntime && x.type.matches('list<list<number>>');
    if (!red.indexed && literal === undefined && e.ops.some(grid))
      return extremes(e, r, grid);
    // The operand is lowered once: the matrix, or the list as before.
    const sole =
      red.indexed && e.nops === 1 && literal === undefined && grid(l)
        ? gridOf(l)
        : undefined;
    if (sole?.matrix !== undefined) return columns(e, r, sole.matrix);
    const operand = (x: Expression) =>
      boundedComprehension(x) ?? source(x, true);
    const items =
      sole !== undefined
        ? [sole.source]
        : e.operator === 'Sum' && e.nops === 1 && isFunction(l, 'Comprehension')
          ? [consume(e, () => operand(l))]
          : (literal ?? e.ops).map(operand);
    return reduceItems(e, r, items);
  };

  // A pipe with several reductions supplies the same lowered source to each.
  const reduceItems = (e: Fn, r: OperatorRow, items: (Source | V)[]): V => {
    const red = REDUCTIONS.get(e.operator)!;
    if (!red.indexed && items.every((x) => typeof x === 'number')) {
      // `Max(x)` of one real is `x`; of a boolean or a complex number the
      // interpreter leaves it unevaluated (a decline of `apply()`).
      const one = items.length === 1 && type(items[0] as V).lane;
      if (one === 'real' || one === 'integer') return items[0] as V;
      return cx.apply(e, r, items as V[]);
    }
    // The bigint mode has no real lane for the identity `∓∞` of `Max` and
    // `Min`: of integers, the fold starts from a scalar operand, or from
    // the first element of the one list, whose absent value, at no
    // element, is the pole NaN (`absent.int`), the interpreter's NaN.
    if (
      cx.can.numbers === 'bigint' &&
      (e.operator === 'Max' || e.operator === 'Min') &&
      items.every((x) => {
        const v = typeof x === 'number' ? x : elementOf(x);
        return type(v).lane === 'integer' && type(v).shape.length === 0;
      })
    ) {
      const scalar = items.find((x): x is V => typeof x === 'number');
      if (scalar !== undefined) return reduce(e, r, items, scalar);
      if (items.length === 1) {
        const s = items[0] as Source;
        const start = cx.branch(
          e,
          cx.apply(e, 'Equal', [s.length, integer(0)]),
          () => cx.apply(e, op('absent.int'), []),
          () => s.at(integer(0)),
          true
        )!;
        return reduce(e, r, items, start);
      }
    }
    const lane = Number.isFinite(red.identity) ? 'integer' : 'real';
    const init = b.constant(red.identity, lane);
    // A `Sum` of doubles written out starts from 0, as its loop: `0 + -0`
    // is `0` (`Sum(L)` of `L = [-0, -0]`). The interval mode starts from
    // the first element.
    const identity = cx.can.numbers === 'interval' || e.operator !== 'Sum';
    const result = reduce(e, r, items, init, red.empty, identity);
    // Min/Max return NaN for an empty list. Even with integer elements
    // the result needs the real lane to preserve that marker at a call.
    const item = items[0];
    if (
      (e.operator === 'Max' || e.operator === 'Min') &&
      items.length === 1 &&
      typeof item !== 'number' &&
      item.list !== undefined &&
      type(item.list).shape.length === 1 &&
      type(item.list).lane === 'integer' &&
      !b.constants.has(result)
    )
      cx.integerExtrema.add(result);
    return result;
  };

  /** A `Map` (or, with `filter`, a `Filter`) of the function literal `f`
   *  over the list `l`: a build whose body reads the element `k`. */
  const build = (
    e: Fn,
    l: Expression,
    f: Expression,
    filter: boolean,
    read?: { index: number; at: (list: V) => V }
  ): V => {
    f = operatorLiteral(f, cx.rows, 1);
    const param = isFunction(f, 'Function')
      ? parameterName(f.ops[1])
      : undefined;
    if (!isFunction(f, 'Function') || f.nops !== 2 || param === undefined)
      decline(
        e,
        `\`${e.operator}\` of a function that is not a literal of one parameter`
      );
    const s = source(
      filter ? cx.listOperand(l) : isFunction(e, 'Map') ? cx.moved(l) : l
    );
    // The element of a list that the interpreter holds is a value that it
    // holds (`heldList()`): a search can read it as a list (CE-646).
    const held = heldList(l);
    const exact = held && exactDoubles(l);
    const at = (k: V): V => {
      const x = s.at(k);
      if (held) heldElements.set(x, exact);
      return x;
    };
    // A direct read of a lazy Map calls its function only at the selected
    // position. Do this before the effect trace is recorded. A known index
    // in range needs no absent value on the integer or boolean lane.
    if (read) {
      const n = cx.constant(s.length);
      const j = elementIndex(n, read.index);
      if (n !== undefined && n < 2 ** 32 && j !== undefined) {
        const x = at(integer(j));
        return indexed(param, x, () => cx.value(cx.moved(f.ops[0]))!);
      }
    }
    const list = over(
      e,
      held ? { length: s.length, at } : s,
      param,
      f.ops[0],
      filter,
      f
    );
    return read ? read.at(list) : list;
  };

  /** `Map(f, L1, …, Ln)` of two lists or more and a function literal of
   *  `n` parameters: a build over the shortest length, as the interpreter's,
   *  whose body reads the element of each list at the index. The lists are
   *  lowered once; one with an effect declines (the interpreter reads them
   *  up to the shortest). */
  const mapLists = (e: Fn): V => {
    const [g, ...ls] = e.ops;
    const { names, site: f } = literalOf(
      e,
      g,
      ls.length,
      `\`Map\` of ${ls.length} lists and a function that is not a literal of ${ls.length} parameters of distinct names`
    );
    const sources = cx.readToShortest(e, () => ls.map((l) => source(l)));
    const length = shortest(e, sources);
    // The source's element is the index: `over()` binds it to the first
    // name, which the frame of the body binds again to its element.
    const index: Source = { length, at: (k) => k };
    const body = (k: V) =>
      cx.withFrame(true, (frame) => {
        names.forEach((n, j) =>
          frame.names.set(n!, { v: sources[j].at(k), role: 'index' })
        );
        return cx.value(f.ops[0])!;
      });
    return over(e, index, names[0]!, body, false, f);
  };

  /** The `Min` of the lengths of `sources`: the least stated length and
   *  the length values. */
  const shortest = (e: Fn, sources: Source[]): V => {
    const fixed = sources.flatMap((s) => cx.constant(s.length) ?? []);
    return [
      ...(fixed.length > 0 ? [integer(Math.min(...fixed))] : []),
      ...new Set(
        sources.flatMap((s) =>
          cx.constant(s.length) === undefined ? [s.length] : []
        )
      ),
    ].reduce((m, n) => cx.apply(e, 'Min', [m, n]));
  };

  /** `At(l, m)` of a boolean mask `m`: the elements of `l` at the positions
   *  up to the shorter length where `m` is true, as the interpreter's. */
  const mask = (e: Fn, l: V, m: V): V => {
    const [sl, sm] = [listSource(l), listSource(m)];
    const s: Source = { length: shortest(e, [sl, sm]), at: sl.at };
    return over(e, s, '', (_x, k) => sm.at(k), true, e);
  };

  /** Comprehension(Sum(t(p), Limits(p, 1, k)), …, k in Range(1, n)).
   *  Carry the last sum in an iterate. Keep the original loop for its
   *  first term (or no term), then run just its last pass at each k > 1.
   *  This keeps the order of addition, including the initial 0 + t(1).
   *  The comprehension already excludes effects. Check the lowered term
   *  for a read of k, including through a captured variable. */
  const prefixSum = (e: Fn, s: Source) => {
    const sum = e.ops[0];
    if (
      !cx.can.fullRuntime ||
      Number.isFinite(cx.budget) ||
      s.unitEnd === undefined ||
      !isFunction(e, 'Comprehension') ||
      !isFunction(sum, 'Sum') ||
      sum.nops !== 2 ||
      !isFunction(sum.ops[1], 'Limits') ||
      !cx.isLibrary(sum)
    )
      return undefined;
    const zero = integer(0);
    return (column: V, out: V) => {
      const build = b.producers.get(out);
      if (build?.k !== 'region' || build.op !== 'build') return;
      const [row] = build.regions;
      const loop = row.body.at(-1);
      if (
        loop?.k !== 'loop' ||
        loop.outs.length !== 1 ||
        row.yields[0] !== loop.outs[0] ||
        loop.init[0] !== zero ||
        cx.constant(loop.lo) !== 1 ||
        loop.hi !== column ||
        !isSubLane(type(loop.outs[0]).lane, 'real') ||
        type(loop.outs[0]).shape.length !== 0
      )
        return;
      const reads = (r: Region): boolean =>
        r.yields.includes(column) ||
        r.body.some(
          (i) => argsOf(i).includes(column) || regionsOf(i).some(reads)
        );
      if (reads(loop.body)) return;

      // The last clause varies fastest. k = 1 starts each new row.
      const previous = b.newValue(type(loop.outs[0]));
      build.op = 'iterate';
      build.args.push(zero);
      row.params.push(previous);
      row.body.pop();
      b.reopen(row, () => {
        const lo = b.newValue(scalarType('integer'));
        const init = b.newValue(type(previous));
        b.emit({
          k: 'if',
          cond: cx.apply(e, 'Greater', [column, loop.lo]),
          outs: [lo, init],
          then: b.region([], () => [column, previous]),
          else: b.region([], () => [loop.lo, zero]),
        });
        loop.lo = lo;
        loop.init = [init];
        row.body.push(loop);
      });
    };
  };

  /** A build (with `filter`, a filter) over `s` of `body`, which reads the
   *  element as `name`, or of `body(x, k)` for the element `x` at the index
   *  `k`. The filter `'prefix'` stops at the first element that it does not
   *  keep (`filter.prefix`, `TakeWhile`). */
  const over = (
    e: Fn,
    s: Source,
    name: string,
    body: Expression | ((x: V, k: V) => V),
    filter: boolean | 'prefix',
    site: Expression
  ): V => {
    const element = (x: V, k: V) =>
      typeof body === 'function'
        ? body(x, k)
        : cx.value(!filter && isFunction(e, 'Map') ? cx.moved(body) : body)!;
    // A target with no list of a run-time length has no build (GLSL): a
    // build of a constant length of at most `SCALARIZE_LIMIT` is the list
    // of its elements, the body lowered once per element, in order; so is a
    // short list (`unrollBuilds`) on another target.
    const n = cx.constant(s.length);
    const most = cx.can.runtimeLengths ? cx.unrollBuilds : SCALARIZE_LIMIT;
    // With run-time lengths, past the cap the build keeps its loop.
    const full =
      cx.can.runtimeLengths && unrolled + (n ?? 0) > SCALARIZE_LIMIT ** 2;
    if (!filter && n !== undefined && n >= 1 && n <= most && !full) {
      const before = unrolled;
      unrolled += n;
      if (unrolled > SCALARIZE_LIMIT ** 2)
        decline(e, `builds of more than ${SCALARIZE_LIMIT ** 2} elements`);
      const write = () => {
        const effects = b.effects;
        const elements = Array.from({ length: n }, (_, j) => {
          const k = integer(j);
          const x = s.at(k);
          return cx.withFrame(true, (frame) => {
            bindIndex(frame, name, s, k, x);
            return element(x, k);
          });
        });
        return b.effects === effects || !short
          ? cx.list(e, elements)
          : undefined;
      };
      // A short list on JavaScript keeps the build when its body has an
      // effect, as a sum written out: a draw stays one site of the frame.
      const short = cx.can.dynamicLists;
      if (short) cx.attempted();
      const v = short
        ? cx.attempt(
            write,
            () => true,
            () => (unrolled = before)
          )
        : write();
      if (v !== undefined) return v;
    }
    const k = b.newValue(scalarType('integer'));
    // The lane of the elements of the rows when the element is a flat list
    // of a run-time length: the region is `rows.build` (`rows.filter`),
    // whose value is of the lane `rows` (CE-1736).
    let rows: 'integer' | 'real' | undefined;
    // The length of the row that the body gives (`rowWidths`).
    let width: V | undefined;
    const prefix = filter ? undefined : prefixSum(e, s);
    let column: V;
    const outs = cx.region(
      () =>
        rows === undefined
          ? filter === 'prefix'
            ? 'filter.prefix'
            : filter
              ? 'filter'
              : 'build'
          : filter
            ? 'rows.filter'
            : 'rows.build',
      [s.length],
      [k],
      () =>
        cx.withFrame(true, (frame) => {
          const x = s.at(k);
          column = x;
          bindIndex(frame, name, s, k, x);
          const v = element(x, k);
          if (!filter) {
            if (runTimeRow(v)) {
              rows = rowLane(e, v);
              width = (type(v).shape[0] as { v: V }).v;
              return [v];
            }
            // An element whose length is a constant value (the count of
            // `Range(1, 32)`) has that length (`region()` of `lower.ts`).
            if (lengthValues(type(v)).some((n) => !((cx.constant(n) ?? 0) > 0)))
              decline(e, 'a list of lists of run-time length');
            return [v];
          }
          if (type(v).lane !== 'boolean' || type(v).shape.length > 0)
            decline(site, 'a predicate that is not a boolean');
          // An element kept is a row of a list of lists (`chunks()`).
          if (runTimeRow(x)) {
            rows = rowLane(e, x);
            width = (type(x).shape[0] as { v: V }).v;
            return [v, x];
          }
          if (lengthValues(type(x)).length > 0)
            decline(e, 'a list of lists of run-time length');
          return [v, x];
        }),
      e
    );
    const out = outs[outs.length - 1];
    prefix?.(column!, out);
    if (rows !== undefined) {
      cx.rowsParams.add(out);
      cx.rowsElements.set(out, rows);
      // Every row has one length when the length is a value made before
      // the region, or made in it by pure operations of such values and
      // constants, which are made again here (CE-1736).
      const w = width === undefined ? undefined : before(width, k);
      if (w !== undefined) cx.rowWidths.set(out, w);
      if (!filter) cx.rowCounts.set(out, s.length);
    }
    return out;
  };

  /** The value `v` as a value made before the value `mark` (the index of
   *  a region): itself when it is one or a parameter of an open region (an
   *  input read first in the region), or else, when it is a constant
   *  integer or a pure operation of such values, the operation made again
   *  where the builder is (an equal operation of equal operands is one
   *  value); `undefined` for another value, which depends on the index. */
  const before = (v: V, mark: V): V | undefined => {
    if (v < mark || b.isOpenParam(v)) return v;
    const t = type(v);
    const c = cx.constant(v);
    if (c !== undefined)
      return t.lane === 'integer' && t.shape.length === 0
        ? integer(c)
        : undefined;
    const def = b.defs.get(v);
    if (def === undefined || rowOfOp(cx.rows, def.op)?.row.effect !== 'pure')
      return undefined;
    const args: V[] = [];
    for (const a of def.args) {
      const x = before(a, mark);
      if (x === undefined) return undefined;
      args.push(x);
    }
    return b.op(def.op, args, t);
  };

  /** `v` is a flat list whose length is a value that is not a constant
   *  above 0 (a length of 0 is not a shape of the IR): an element of a
   *  list of lists of the lane `rows`. */
  const runTimeRow = (v: V): boolean => {
    const n = type(v).shape;
    return (
      n.length === 1 &&
      typeof n[0] !== 'number' &&
      !((cx.constant(n[0].v) ?? 0) > 0)
    );
  };

  /** The lane of the elements of the row `v` of a list of lists of the
   *  lane `rows` that `e` makes, or a decline: on JavaScript only, outside
   *  the interval mode, of reals or integers (not of points, booleans,
   *  complex numbers or strings; in the bigint mode, which computes no
   *  real, of integers). A row at an index known at run time (`rowLengths`)
   *  that is absent is the empty row there, where the interpreter keeps
   *  `Missing`: no compiled list is absent (a caveat, user decision of
   *  2026-11-28, #638). */
  const rowLane = (e: Fn, v: V): 'integer' | 'real' => {
    if (!cx.can.dynamicLists)
      decline(
        e,
        'a list of lists of run-time length (JavaScript only, outside the interval mode)'
      );
    const t = type(v);
    if (cx.tuples.has(v))
      decline(e, 'a list of lists of run-time length of points');
    if (t.lane !== 'integer' && t.lane !== 'real')
      decline(
        e,
        `a list of lists of run-time length of ${t.lane === 'boolean' ? 'booleans' : t.lane === 'complex' ? 'complex numbers' : t.lane === 'string' ? 'strings' : `values of the lane ${t.lane}`}`
      );
    return t.lane;
  };

  /** A value of the lane `rows` whose rows are `rows`, flat lists of reals
   *  or integers (the `List` literal of them, CE-1736): an array of their
   *  arrays, of reals where one row is, or where `element` is `'real'`. */
  const rowsList = (
    e: Fn,
    rows: V[],
    element: 'integer' | 'real' = 'integer'
  ): V => {
    const lanes = rows.map((v) => rowLane(e, v));
    const out = b.list(rows, { lane: 'rows', shape: [] });
    cx.rowsParams.add(out);
    cx.rowsElements.set(out, lanes.includes('real') ? 'real' : element);
    return out;
  };

  /** The `List` literals that `rowsArgument()` lowers at a parameter of
   *  the lane `rows`. */
  const rowsArguments = new Set<Expression>();

  /** The `List` literal `e` of the values `elements` when it is a list of
   *  lists of run-time length: every element a flat list (not a point), one
   *  of them of a length that is not a constant, or, at a parameter of the
   *  lane `rows` (`rowsArgument()`), two of them of different lengths.
   *  `undefined` otherwise: a literal of rows of one constant length keeps
   *  its list of rank 2, and elsewhere a literal of rows of constant
   *  lengths keeps its record of lists. */
  const rowsLiteral = (e: Fn, elements: V[]): V | undefined => {
    if (
      elements.length === 0 ||
      !elements.every((v) => type(v).shape.length === 1 && !cx.tuples.has(v))
    )
      return undefined;
    const lengths = elements.map((v) => {
      const n = type(v).shape[0];
      return typeof n === 'number' ? n : cx.constant(n.v);
    });
    if (lengths.every((n) => n !== undefined)) {
      if (
        !rowsArguments.has(e) ||
        (lengths[0] !== 0 && lengths.every((n) => n === lengths[0]))
      )
        return undefined;
    }
    return rowsList(e, elements);
  };

  /** The argument `op` at a parameter of the lane `rows` whose rows are
   *  of the lane `element` (`list<list<integer>>`, not a matrix type):
   *  `List()` is the list of no row of that lane (#638, CE-2571), and a
   *  `List` literal of flat lists is a value of the lane `rows` whatever
   *  the lengths of its rows (CE-2610); a literal of rows of one constant
   *  length stays a list of rank 2, which the caller binds as its rows
   *  (`matrixRows()`). Another argument is its value, read whole
   *  (`Lowering.wholeRows()`). */
  const rowsArgument = (op: Expression, element: 'integer' | 'real'): V => {
    if (!isFunction(op, 'List') || !cx.isLibrary(op)) return cx.wholeRows(op);
    if (op.nops === 0) return rowsList(op, [], element);
    rowsArguments.add(op);
    try {
      return cx.wholeRows(op);
    } finally {
      rowsArguments.delete(op);
    }
  };

  /** Whether `e` is the literal that `rowsArgument()` lowers: its value
   *  depends on its parameter, so `value()` does not share it with an
   *  equal node. */
  const isRowsArgument = (e: Expression): boolean => rowsArguments.has(e);

  /** The value `v` as a value of the lane `rows`: itself, or the rows of a
   *  list of rank 2 of reals or integers (a build of its rows); `undefined`
   *  for another value. */
  const asRows = (e: Fn, v: V): V | undefined => {
    if (type(v).lane === 'rows') return cx.rowsElements.has(v) ? v : undefined;
    const t = type(v);
    if (
      t.shape.length !== 2 ||
      cx.tuples.has(v) ||
      (t.lane !== 'integer' && t.lane !== 'real')
    )
      return undefined;
    const s = listSource(v);
    const k = b.newValue(scalarType('integer'));
    const [out] = cx.region('rows.build', [s.length], [k], () => [s.at(k)], e);
    cx.rowsParams.add(out);
    cx.rowsElements.set(out, t.lane);
    return out;
  };

  /** The lists of the `List` literal `v` of flat lists of reals or integers
   *  that is a record of them (rows of different constant lengths, or of no
   *  element: `[[1], [2, 3]]`, `[[]]`); `undefined` for another value. */
  const literalRows = (v: V): readonly V[] | undefined => {
    const elements =
      type(v).lane === 'record' && !cx.tuples.has(v)
        ? cx.knownElements.get(v)
        : undefined;
    return elements?.every(
      (m) =>
        type(m).shape.length === 1 &&
        !cx.tuples.has(m) &&
        (type(m).lane === 'integer' || type(m).lane === 'real')
    )
      ? elements
      : undefined;
  };

  /** The value `v` beside a value of the lane `rows` (an arm of a
   *  conditional, an operand of `Join`; #638): `asRows()` of it, or the
   *  lists of such a literal as rows; `undefined` for another value. */
  const besideRows = (e: Fn, v: V): V | undefined => {
    const rows = literalRows(v);
    return rows === undefined ? asRows(e, v) : rowsList(e, [...rows]);
  };

  /** The value `v` at a parameter of a matrix type of no stated dimensions
   *  (`isFreeMatrix()` of `lower-functions.ts`), whose rows must have one
   *  length: a value of the lane `rows` with that fact (`rowWidths`) is
   *  itself; a list of rank 2 of reals or integers (a stated size, a
   *  literal, a build of a constant row length) is its rows (`asRows()`),
   *  whose count and length are its two lengths. `undefined` for another
   *  value: its rows can have different lengths. */
  const matrixRows = (e: Fn, v: V): V | undefined => {
    if (type(v).lane === 'rows')
      return cx.rowWidths.has(v) && cx.rowsElements.has(v) ? v : undefined;
    const out = asRows(e, v);
    if (out === undefined) return undefined;
    const [r, c] = type(v).shape.map((n) =>
      typeof n === 'number' ? integer(n) : n.v
    );
    cx.rowCounts.set(out, r);
    cx.rowWidths.set(out, c);
    return out;
  };

  /** The rows of the values `vs` of the lane `rows`, in order
   *  (`rows.join`), of reals where one of them is. */
  const rowsJoined = (vs: V[]): V => {
    const lane = vs.some((v) => cx.rowsElements.get(v) === 'real')
      ? 'real'
      : 'integer';
    const out = vs
      .slice(1)
      .reduce((a, x) => b.op('rows.join', [a, x], scalarType('rows')), vs[0]);
    cx.rowsParams.add(out);
    cx.rowsElements.set(out, lane);
    return out;
  };

  /** Join numeric rows in order when an operand uses the rows lane
   *  (CE-1736) or a local helper produces a table. Try lowering the
   *  operands whole. Discard the attempt if they need the ordinary
   *  flat join so that each operand is evaluated only once. */
  const rowsJoin = (e: Fn): V | undefined => {
    if (!cx.can.dynamicLists || e.nops === 0) return undefined;
    // A callback result can leave the engine's element type unknown.
    // A loop-carried table already proves the rows representation.
    const table = (x: Expression) => {
      const v = isSymbol(x) ? cx.bound(x.symbol) : undefined;
      return (
        (v !== undefined && cx.rowsElements.has(v)) ||
        // A nested comprehension can produce numeric rows even when
        // the element type of a local helper in its body is unknown.
        (isFunction(x, 'Comprehension') &&
          isFunction(x.op1, 'Comprehension')) ||
        x.type.matches('list<list<number>>')
      );
    };
    const local = e.ops.some(localCallSource);
    if (!local && !e.ops.some(table)) return undefined;
    // The operand that is not a list of lists of numbers, and the reason.
    let refused: [Expression, string] | undefined;
    const v = cx.attempt(
      () => {
        const vs = e.ops.map((x) => cx.wholeRows(x));
        // Two helpers can produce rows of different fixed widths. Keep
        // whole rows instead of joining their lengths inside a branch.
        if (
          !vs.some((v) => type(v).lane === 'rows' && cx.rowsElements.has(v)) &&
          !(
            local &&
            vs.every((v) => type(v).shape.length === 2 && !cx.tuples.has(v))
          )
        )
          return undefined;
        const rows: V[] = [];
        for (const [i, v] of vs.entries()) {
          const x = besideRows(e, v);
          if (x === undefined) {
            refused = [
              e.ops[i],
              type(v).lane === 'rows'
                ? CHUNK_ROWS
                : `an operand of \`${e.operator}\` of a list of lists of run-time length that is not a list of lists of numbers`,
            ];
            return undefined;
          }
          rows.push(x);
        }
        return rowsJoined(rows);
      },
      () => true,
      () => {}
    );
    if (refused !== undefined) decline(refused[0], refused[1]);
    return v;
  };

  // A lazy guard may read a freshly filled table if nothing can change
  // it before the result is consumed. Check the callers too once all
  // functions exist. Keep the read effectful for every optimization.
  const guards = new Map<Instr, Expression>();
  const checkGuards = (p: Program, effectful: (i: Instr) => boolean): void => {
    if (guards.size === 0) return;
    // Group effects by outer instruction. A later pass of the same loop
    // can write even when the store precedes the read in the loop body.
    const callers = new Map<string, Instr[]>();
    const owner = new Map<Instr, string>();
    const final = new Set<Instr>();
    for (const f of p.functions) {
      let last: Instr[] = [];
      const collect = (i: Instr, group: Instr[]) => {
        if (i.k === 'call') {
          if (!callers.has(i.fn)) callers.set(i.fn, []);
          callers.get(i.fn)!.push(i);
        }
        // A snapshot reads the length and the cells of each row. Keep
        // these together and require the whole build to be terminal.
        if (i.k === 'region' && guards.has(i)) {
          group.push(i);
          owner.set(i, f.name);
          return;
        }
        if (i.k === 'call' || effectful(i)) {
          group.push(i);
          owner.set(i, f.name);
        }
        for (const r of regionsOf(i))
          for (const child of r.body) collect(child, group);
      };
      for (const i of f.body.body) {
        const group: Instr[] = [];
        collect(i, group);
        if (group.length) last = group;
      }
      if (
        last.length === 1 &&
        (last[0].k === 'op' || f.body.body.includes(last[0]))
      )
        final.add(last[0]);
    }
    const safe = (i: Instr, seen: Set<string>): boolean => {
      const name = owner.get(i);
      if (!name || !final.has(i) || seen.has(name)) return false;
      if (name === p.entry) return true;
      const calls = callers.get(name);
      return !!calls && calls.every((c) => safe(c, new Set(seen).add(name)));
    };
    for (const [i, e] of guards)
      if (owner.has(i) && !safe(i, new Set()))
        decline(
          e,
          i.k === 'region'
            ? 'a map whose array rows may change after the snapshot'
            : 'a lazy comprehension whose array may change after the read'
        );
  };

  // A count of one proves the first filtered string is present. Require
  // the same source and predicate on both sides. Filter can annotate the
  // parameter with the element type while Count leaves it bare.
  const soleMatch = (body: Expression, guard: Expression): Fn | undefined => {
    if (
      !isFunction(body, 'First') ||
      !body.isValid ||
      body.type.type === 'error' ||
      body.nops !== 1 ||
      !cx.isLibrary(body) ||
      !isFunction(guard, 'Equal') ||
      guard.nops !== 2 ||
      !cx.isLibrary(guard) ||
      !isNumber(guard.op2) ||
      !guard.op2.isSame(1)
    )
      return undefined;
    const f = body.op1;
    const c = guard.op1;
    if (
      !isFunction(f, 'Filter') ||
      f.nops !== 2 ||
      !cx.isLibrary(f) ||
      !isFunction(c, 'Count') ||
      c.nops !== 2 ||
      !cx.isLibrary(c) ||
      !isSymbol(f.op1) ||
      !isSymbol(c.op1, f.op1.symbol) ||
      !isSubtype(f.op1.type.type, 'list<string>')
    )
      return undefined;
    const [a, b] = [f.op2, c.op2];
    if (
      !isFunction(a, 'Function') ||
      !isFunction(b, 'Function') ||
      a.nops !== 2 ||
      b.nops !== 2 ||
      !a.op1.isPure ||
      !b.op1.isPure ||
      !a.op1.isSame(b.op1)
    )
      return undefined;
    const param = (x: Expression) =>
      isFunction(x, 'Typed') && isString(x.op2) && x.op2.string === 'string'
        ? x.op1
        : x;
    const p = param(a.op2);
    return isSymbol(p) && isSymbol(param(b.op2), p.symbol) ? f : undefined;
  };

  // A local list used only to initialize an array in the next statement
  // is consumed before the field store. ListJoin can pad that copy, but
  // evaluating the padding must not change the source.
  const copiedArray = (block: Fn, index: number, name: string): boolean => {
    const next = block.ops[index + 1];
    if (
      !isFunction(next, 'Assign') ||
      !cx.isLibrary(next) ||
      !isFunction(next.op1, 'Field') ||
      !cx.isLibrary(next.op1) ||
      !isSymbol(next.op1.op1) ||
      !isString(next.op1.op2) ||
      !isFunction(next.op2, 'ArrayFrom') ||
      !cx.isLibrary(next.op2) ||
      !isString(next.op2.op2) ||
      next.op2.op2.string !== 'number' ||
      block.ops.slice(index + 2).some((x) => x.has(name))
    )
      return false;
    const source = next.op2.op1;
    if (
      !isSymbol(source, name) &&
      !(
        isFunction(source, 'ListJoin') &&
        cx.isLibrary(source) &&
        isSymbol(source.op1, name) &&
        source.ops.slice(1).every((x) => !x.has(name) && cx.canReuseValue(x))
      )
    )
      return false;
    return true;
  };

  // CE-3190 lists an assigned effectful collection at the declaration,
  // even if it is never read. Inline comprehensions can still be lazy.
  let assigned: Expression | undefined;
  const assignedComprehension = (
    block: Fn,
    index: number,
    name: string,
    value: Expression
  ): V | undefined => {
    if (
      !isFunction(value, 'Comprehension') ||
      value.nops !== 2 ||
      !cx.isLibrary(value)
    )
      return undefined;
    const body = value.op1;
    if (
      !(
        isFunction(body, 'At') &&
        cx.isLibrary(body) &&
        copiedArray(block, index, name)
      ) &&
      !(
        isFunction(body, 'Tuple') &&
        cx.isLibrary(body) &&
        body.nops === 2 &&
        body.ops.every(
          (x) => isFunction(x, 'Random') && x.nops === 0 && cx.isLibrary(x)
        ) &&
        hasListingEffect(value)
      )
    )
      return undefined;
    const outer = assigned;
    assigned = value;
    try {
      return cx.value(value)!;
    } finally {
      assigned = outer;
    }
  };

  // A straight-line index helper can read fields and lengths. Never
  // move a draw, a write or a host call to the point of declaration.
  const readOnly = (r: Region, helper = true): boolean =>
    r.body.every((i) => {
      if (i.k === 'const') return true;
      if (helper && i.k === 'call') {
        const f = b.functions.find((x) => x.name === i.fn);
        return !!f && readOnly(f.body, false);
      }
      return (
        i.k === 'op' &&
        (i.op === 'arr.len' ||
          i.op === 'obj.array' ||
          i.op === 'obj.integer' ||
          i.op === 'arr.get.number' ||
          rowOfOp(cx.rows, i.op)?.row.effect === 'pure')
      );
    });

  const productEffect =
    'a `Comprehension` of several clauses with an effect (the interpreter evaluates a list once for each element of the clauses before it, and its elements lazily)';

  /** `Comprehension(body, Element(i, L))`, and with a condition
   *  `Element(i, L, cond)`: a filter of `L` by `cond`, then a build of
   *  `body` over the elements kept. The interpreter's list is lazy, so an
   *  effect declines (`README.md`, "Lists"). */
  const comprehension = (e: Fn, assignedRows = false): V => {
    // The interpreter can read the bounds again when it enumerates a
    // comprehension. We compute each clause's range only once.
    for (const clause of e.ops.slice(1)) {
      if (!isFunction(clause, 'Element') || clause.nops < 2) continue;
      if (cx.canReuseValue(clause.ops[1])) continue;
      if (e.nops > 2) decline(e, productEffect);
      decline(
        clause.ops[1],
        'a comprehension source or range bound with an effect'
      );
    }
    const direct = consumer?.op1 === e ? consumer?.operator : undefined;
    const eager = direct === 'SetFrom';
    const c = e.ops[1];
    if (e.nops > 2) return product(e);
    if (
      e.nops !== 2 ||
      !isFunction(c, 'Element') ||
      c.nops < 2 ||
      c.nops > 3 ||
      !(isSymbol(c.ops[0]) || isFunction(c.ops[0], 'Tuple'))
    )
      decline(
        e,
        'a `Comprehension` that is not of one clause `Element(i, L)` or `Element(i, L, condition)`'
      );
    const binder = c.ops[0];
    let name: string;
    let second: string | undefined;
    if (isSymbol(binder)) name = binder.symbol;
    else {
      const [a, b] = binder.ops;
      if (
        !cx.can.fullRuntime ||
        binder.nops !== 2 ||
        !isSymbol(a) ||
        !isSymbol(b) ||
        ((a.symbol === '_' || b.symbol === '_') &&
          (e.op1.has('_') || c.nops !== 2)) ||
        a.symbol === b.symbol
      )
        decline(e, 'a comprehension pair requires two distinct names');
      name = a.symbol;
      second = b.symbol;
    }
    const bind = (body: Expression) =>
      second !== undefined
        ? (x: V) => {
            const t = type(x);
            if (
              cx.tuples.get(x) !== 0 ||
              t.shape.length !== 1 ||
              t.shape[0] !== 2 ||
              (t.lane !== 'integer' && t.lane !== 'real')
            )
              decline(
                e,
                'a comprehension pair requires a numeric point of length two'
              );
            // A filter can select by exact cancellation of a computed residual
            // (CE-3252). Keep guarded pairs on the integer lane for now.
            if (c.nops === 3 && t.lane !== 'integer')
              decline(e, 'a guarded comprehension over pairs of reals');
            const cell = (i: number) =>
              b.op('elem', [x, integer(i)], scalarType(t.lane));
            if (name === '_')
              return indexed(second!, cell(1), () => cx.value(body)!);
            return indexed(name, cell(0), () =>
              second === '_'
                ? cx.value(body)!
                : indexed(second!, cell(1), () => cx.value(body)!)
            );
          }
        : body;
    let s = source(c.ops[1]);
    let before = b.changes();
    if (c.nops === 3) {
      const start = b.impure.length;
      // The rows kept of a list of lists of run-time length are of the lane
      // `rows` (CE-1736).
      const kept = over(e, s, name, bind(c.ops[2]), true, c);
      // Only the read and the filter itself (which can fail). Check
      // membership in the emitted region, since a trial can be discarded.
      const read = b.impure[start];
      const filter = b.producers.get(kept);
      if (
        b.changes() === before + 1 &&
        b.impure.length === start + 2 &&
        read?.k === 'op' &&
        read.op === 'arr.get.bool' &&
        b.defs.get(read.args[0])?.op === 'arr.from.fillbool' &&
        filter?.k === 'region' &&
        filter.op === 'filter' &&
        filter.regions[0].body.includes(read)
      ) {
        guards.set(read, e);
        before++;
      }
      const lane = cx.rowsElements.get(kept);
      s =
        lane === undefined ? listSource(kept) : rowsOf(e, kept, lane).source();
    }
    const match =
      cx.can.fullRuntime && c.nops === 3 && second === undefined
        ? soleMatch(e.op1, c.ops[2])
        : undefined;
    const body = match
      ? () => listSource(cx.value(match)!).at(integer(0))
      : bind(e.ops[0]);
    const start = b.impure.length;
    const v = over(e, s, name, body, false, e);
    // SetFrom reads one bounded integer cell per iteration. Sum can
    // use one ordered list read in a term (forward substitution). Both
    // finish the build before the next store. No other effect is safe.
    const read = b.impure[start];
    const build = b.producers.get(v);
    if (
      direct &&
      c.nops === 2 &&
      b.changes() === before + 1 &&
      read?.k === 'op' &&
      build?.k === 'region' &&
      build.op === 'build' &&
      build.regions[0].body.includes(read) &&
      ((eager &&
        read.op === 'arr.get.int' &&
        build.regions[0].yields[0] === read.out) ||
        (direct === 'Sum' && read.op === 'getat'))
    )
      before++;
    if (
      assigned === e &&
      c.nops === 2 &&
      isFunction(c.op2, 'Range') &&
      cx.isLibrary(c.op2) &&
      build?.k === 'region' &&
      build.op === 'build'
    ) {
      const loop = build.regions[0];
      if (isFunction(e.op1, 'Tuple')) {
        if (
          isSymbol(c.op1) &&
          b.changes() === before + 2 &&
          loop.body.filter((i) => i.k === 'op' && i.op === 'draw').length === 2
        )
          return v;
      } else if (
        b.defs.get(loop.yields[0])?.op === 'arr.get.number' &&
        readOnly(loop)
      )
        return v;
    }
    // rowList() checks for one fresh allocation and no other effect.
    if (!assignedRows && b.changes() > before)
      decline(
        e,
        'a `Comprehension` with an effect (the interpreter evaluates its elements lazily)'
      );
    return v;
  };

  /** An eager build of one scalar per pass of the first clause. */
  const parallelComprehension = (e: Fn): V => {
    const c = e.ops[1];
    if (
      e.nops !== 2 ||
      !isFunction(c, 'Element') ||
      c.nops !== 2 ||
      !isSymbol(c.ops[0])
    )
      decline(
        e,
        'a parallel comprehension needs one unguarded `Element` clause'
      );
    const name = c.ops[0].symbol;
    const before = b.effects;
    const s = source(c.ops[1]);
    const k = b.newValue(scalarType('integer'));
    const [v] = cx.region(
      'parallel.build',
      [s.length],
      [k],
      () => {
        const y = indexed(name, s.at(k), () => cx.value(e.ops[0])!);
        const t = type(y);
        if (t.shape.length !== 0 || (t.lane !== 'real' && t.lane !== 'integer'))
          decline(
            e,
            'a parallel comprehension whose body is not a real scalar'
          );
        return [y];
      },
      e
    );
    if (b.effects > before)
      decline(e, 'a parallel comprehension with an effect');
    return v;
  };

  /** In `i in 1..length(A), (v, _) in A[i]` the row is present.
   *  For an arbitrary index an absent row could look empty. */
  const indexedRow = (outer: Expression, row: Fn): boolean => {
    if (!isFunction(outer, 'Element') || !isSymbol(outer.op1)) return false;
    const r = outer.op2;
    return (
      row.nops === 2 &&
      isSymbol(row.op1) &&
      isSymbol(row.op2, outer.op1.symbol) &&
      row.op1.symbol !== outer.op1.symbol &&
      isFunction(r, 'Range') &&
      cx.isLibrary(r) &&
      r.nops === 3 &&
      r.op1.isSame(1) &&
      r.ops[2].isSame(1) &&
      isFunction(r.op2, 'Length') &&
      r.op2.nops === 1 &&
      cx.isLibrary(r.op2) &&
      isSymbol(r.op2.op1, row.op1.symbol)
    );
  };

  /** Independent clauses of a comprehension use one build over the
   *  product of the lengths, whose index `k` gives the index of the clause
   *  `j` as `Floor(k / s_j) mod n_j`, `s_j` the product of the lengths after
   *  it (exact for a total below 2^53). A condition of the last clause
   *  (CE-3498) is a filter of `k`, then the build over the indices kept,
   *  which the pass `filters` makes one loop: the interpreter tests the
   *  same elements. A condition of an earlier clause declines: the
   *  interpreter skips the clauses after it, and a loop over the product
   *  would not. A dependent last clause gets its own build for each
   *  outer binding. */
  const product = (e: Fn, clauses = e.ops.slice(1)): V => {
    const names: string[] = [];
    const binders: [string, string?][] = [];
    const before = b.changes();
    const last = e.ops[e.nops - 1];
    // A guard of the last clause, a dependent last clause and a pair of
    // names: JavaScript, the `bigint` mode included, whose bounds are
    // `bigint` values and whose builds count with numbers.
    const eager = cx.can.hostProgram;
    const condition =
      cx.can.hostProgram && isFunction(last, 'Element') && last.nops === 3
        ? last.ops[2]
        : undefined;
    const sources: Source[] = [];
    let dependent = false;
    for (const c of clauses) {
      if (
        !isFunction(c, 'Element') ||
        c.nops !== (c === last && condition !== undefined ? 3 : 2)
      )
        decline(
          e,
          'a comprehension of several clauses with an invalid or early guard'
        );
      const [pattern, list] = c.ops;
      if (names.length > 0 && list.has(names)) {
        if (
          eager &&
          c === last &&
          isFunction(list) &&
          cx.isLibrary(list) &&
          (list.operator === 'Range' ||
            (clauses.length === 2 &&
              ((list.operator === 'At' && indexedRow(clauses[0], list)) ||
                // [xs[i]] binds one whole item, such as a pair, for
                // each index in 1..Length(xs). The inner build checks
                // the pair layout and keeps the singleton dimension.
                (list.operator === 'List' &&
                  list.nops === 1 &&
                  isFunction(list.op1, 'At') &&
                  cx.isLibrary(list.op1) &&
                  indexedRow(clauses[0], list.op1)))))
        ) {
          dependent = true;
          break;
        }
        decline(
          e,
          'a comprehension of several clauses with an unsupported dependent source'
        );
      }
      let group: [string, string?];
      if (isSymbol(pattern)) group = [pattern.symbol];
      else if (
        eager &&
        isFunction(pattern, 'Tuple') &&
        pattern.nops === 2 &&
        isSymbol(pattern.op1) &&
        isSymbol(pattern.op2) &&
        pattern.op1.symbol !== pattern.op2.symbol &&
        pattern.op1.symbol !== '_' &&
        (pattern.op2.symbol !== '_' ||
          (c === last && !e.op1.has('_') && !condition?.has('_')))
      )
        group = [pattern.op1.symbol, pattern.op2.symbol];
      else
        decline(
          e,
          'a comprehension of several clauses requires names or pairs of distinct names'
        );
      binders.push(group);
      names.push(group[0]);
      if (group[1] !== undefined) names.push(group[1]);
      sources.push(source(list));
    }
    const mul = (x: V, y: V) => cx.apply(e, 'Multiply', [x, y]);
    const strides = sources.reduceRight<V[]>(
      (s, x, j) => (j === 0 ? s : [mul(x.length, s[0]), ...s]),
      [integer(1)]
    );
    const total = mul(sources[0].length, strides[0]);
    let column: V;
    /** The value of `f` with each index at the index `k` of the product. */
    const at = (k: V, f: () => V): V =>
      cx.withFrame(true, (frame) => {
        sources.forEach((s, j) => {
          const q = sources.length === 1 ? k : floorDiv(e, k, strides[j]);
          const i = j === 0 ? q : cx.apply(e, 'Mod', [q, s.length]);
          column = s.at(i);
          const [first, second] = binders[j];
          if (second === undefined) {
            frame.names.set(first, { v: column, role: 'index' });
            return;
          }
          const t = type(column);
          if (
            cx.tuples.get(column) !== 0 ||
            t.lane !== 'integer' ||
            t.shape.length !== 1 ||
            t.shape[0] !== 2
          )
            decline(e, 'a product comprehension requires a pair of integers');
          const cell = (i: number) =>
            b.op('elem', [column, integer(i)], scalarType('integer'));
          frame.names.set(first, { v: cell(0), role: 'index' });
          if (second !== '_')
            frame.names.set(second, { v: cell(1), role: 'index' });
        });
        return f();
      });
    if (dependent) {
      // Only the independent prefix has fixed strides. Compute the final
      // source and its guard inside each prefix binding, then concatenate
      // its results in order. No scan of a rectangular upper bound.
      const k = b.newValue(scalarType('integer'));
      const [, out] = cx.region(
        'build.flat',
        [total],
        [k],
        () => {
          const row = at(k, () => product(e, [last]));
          const t = type(row);
          if (
            !isSubLane(t.lane, 'real') &&
            t.lane !== 'boolean' &&
            t.lane !== 'record'
          )
            decline(e, 'a dependent comprehension with unsupported elements');
          return [row];
        },
        e
      );
      if (b.changes() > before) decline(e, productEffect);
      return out;
    }
    const element = () => {
      const y = cx.value(e.ops[0])!;
      if (lengthValues(type(y)).length > 0)
        decline(e, 'a list of lists of run-time length');
      return y;
    };
    if (condition !== undefined) {
      const keep = () => {
        const v = cx.value(condition)!;
        if (type(v).lane !== 'boolean' || type(v).shape.length > 0)
          decline(condition, 'a predicate that is not a boolean');
        return v;
      };
      const all = { length: total, at: (k: V) => k };
      const kept = over(e, all, '', (k) => at(k, keep), true, e);
      const v = over(e, listSource(kept), '', (k) => at(k, element), false, e);
      if (b.changes() > before) decline(e, productEffect);
      return v;
    }
    const prefix =
      clauses.length === 1
        ? undefined
        : prefixSum(e, sources[sources.length - 1]);
    const k = b.newValue(scalarType('integer'));
    const [v] = cx.region('build', [total], [k], () => [at(k, element)], e);
    prefix?.(column!, v);
    if (b.changes() > before) decline(e, productEffect);
    return v;
  };

  /** `ListJoin(L1, …, Ln)` of lists, scalars and tuples (a scalar or a
   *  tuple is a list of one element, as in the interpreter: a tuple does
   *  not splice): a build over the sum of the lengths, whose element at `k`
   *  is the element of the first list whose end is after `k`. */
  const join = (e: Fn, expected?: Expected): V => {
    if (e.nops === 0) decline(e, '`ListJoin` with no operand');
    const rows = rowsJoin(e);
    if (rows !== undefined) return rows;
    let spliced = false;
    // `Join(r (1, 2), [(0, 0)])` is a list literal that the canonical form did
    // not fold, because `r` had no type: it is written out as one. Every other
    // join is a build, which `At` reads in place.
    let single = false;
    let literal = true;
    const parts = e.ops.flatMap((x): readonly (Source | V)[] => {
      if (!isTupleOrTupleUnionShapedType(x.type.type)) {
        const s = source(cx.listOperand(x), true, false, expected);
        // A literal of elements of two types is a record of them: each is
        // an element of the join.
        const elements =
          typeof s === 'number' &&
          type(s).lane === 'record' &&
          !cx.tuples.has(s)
            ? cx.knownElements.get(s)
            : undefined;
        spliced ||= elements !== undefined;
        if (typeof s === 'number' && elements === undefined) single = true;
        else literal &&= elements === undefined && literalList(cx, x);
        return elements ?? [s];
      }
      const v = cx.value(x)!;
      // The value of `n - (1, 2)`, typed as one point when the join was boxed
      // with `n` untyped, is a list of points when `n` is one.
      if ((cx.tuples.get(v) ?? 0) > 0) {
        literal = false;
        return [listSource(v)];
      }
      if (cx.tuples.get(v) !== 0) decline(x, 'a tuple that is not one point');
      single = true;
      return [v];
    });
    // A part whose element is a row of a run-time length (`chunks()`): the
    // row is made in the arm that reads it.
    for (const x of parts)
      if (typeof x !== 'number' && lengthValues(type(elementOf(x))).length > 0)
        decline(e, 'a list of lists of run-time length');
    // The interpreter spreads a string into its characters (CE-1548).
    if (
      parts.some((x) => typeof x === 'number' && cx.type(x).lane === 'string')
    )
      decline(
        e,
        '`ListJoin` of a string (the interpreter spreads its characters)'
      );
    return joined(e, parts, spliced, single && literal);
  };

  /** Concatenate the lists and single elements in operand order. With `sum`,
   *  elements of two types (an integer and a list) make a list of sums. With
   *  `literal`, a short join of a constant length is the list of its
   *  elements. */
  const joined = (
    e: Fn,
    parts: readonly (Source | V)[],
    sum = false,
    literal = false
  ): V => {
    const sumOf = (head: 'Add' | 'Subtract', x: V, y: V): V =>
      literal ? int(e, head, x, y) : cx.apply(e, head, [x, y]);
    const length = (x: Source | V) =>
      typeof x === 'number' ? integer(1) : x.length;
    const ends: V[] = [];
    for (const x of parts)
      ends.push(
        ends.length === 0
          ? length(x)
          : sumOf('Add', ends[ends.length - 1], length(x))
      );
    const at = (k: V, j: number): V => {
      const x = parts[j];
      const read = () =>
        typeof x === 'number'
          ? x
          : x.at(j === 0 ? k : sumOf('Subtract', k, ends[j - 1]));
      if (j === parts.length - 1) return read();
      // The list is written out: the part that holds the element is known.
      const [index, end] = [cx.constant(k), cx.constant(ends[j])];
      if (literal && index !== undefined && end !== undefined)
        return index < end ? read() : at(k, j + 1);
      const inside = cx.apply(e, 'Less', [k, ends[j]]);
      return cx.branch(e, inside, read, () => at(k, j + 1), true, sum)!;
    };
    return built(
      e,
      ends[ends.length - 1],
      (k) => at(k, 0),
      literal ? SCALARIZE_LIMIT : undefined
    );
  };

  /** `Join(L1, …, Ln)` of lists: the list of `ListJoin`, which declines
   *  lists of two lanes. A tuple is one element for both. A scalar operand is
   *  a `List` of it after canonicalization. Of a set the
   *  interpreter's `Join` is a set, and of strings a string: an operand
   *  whose static type is not a list declines. */
  const joinLists = (e: Fn, expected?: Expected): V => {
    // The carried accumulator of a fold can be typed `indexed_collection<…>`
    // (read at a run-time index, `At(acc, k)`, or inside a typed let), so a
    // `Drop` of it is `list | string`. Its binding carries a flat list: the
    // accumulator, or a slice of it, is a list operand. A binding that is a
    // tuple is not: the interpreter's `Join` keeps a tuple as one element
    // (`Join(Tuple(1, 2), List(3))` is `[(1, 2), 3]`).
    const carried = (name: string): boolean => {
      const binding = bindingOf(name);
      return (
        binding?.accumulator === true &&
        type(binding.v).shape.length === 1 &&
        !cx.tuples.has(binding.v)
      );
    };
    const listy = (x: Expression): boolean =>
      x.type.matches('list') ||
      (isSymbol(x) &&
        carried(x.symbol) &&
        (x.type.matches('indexed_collection<number>') ||
          x.type.type === 'unknown')) ||
      (isFunction(x) && SLICES.has(x.operator) && listy(x.ops[0])) ||
      mapped(x) ||
      isTupleOrTupleUnionShapedType(x.type.type);
    // A mapping operator typed `number` that the canonical form did not wrap
    // (`2a` with `a` untyped when the join was boxed, CE-2195), or a local
    // that holds its value: the value is a list when `a` is bound to one.
    // `join()` reads the shape of its lowered value: a list is spliced, a
    // scalar is one element, a tuple declines.
    const mapped = (x: Expression): boolean =>
      x.type.matches('number') &&
      (isSymbol(x)
        ? x.valueDefinition?._mappedNumberInitializer !== undefined
        : isFunction(x) && x.operatorDefinition?._mapsEveryOperand === true);
    if (e.nops === 0 || !e.ops.every(listy))
      decline(e, '`Join` of other than lists');
    return join(e, expected);
  };

  /** The integer `head` (`Add`, `Subtract`, `Min`, `Max`, `Mod`) of the
   *  integers `x` and `y`: a constant when both are (a constant length and
   *  constant indices write a short list out, and GLSL reads no other). */
  const int = (e: Fn, head: string, x: V, y: V): V => {
    const [p, q] = [cx.constant(x), cx.constant(y)];
    if (
      p !== undefined &&
      q !== undefined &&
      type(x).lane === 'integer' &&
      type(y).lane === 'integer' &&
      (head !== 'Mod' || q > 0)
    ) {
      const f: Record<string, number> = {
        Add: p + q,
        Subtract: p - q,
        Min: Math.min(p, q),
        Max: Math.max(p, q),
        Mod: ((p % q) + q) % q,
      };
      if (head in f) return integer(f[head]);
    }
    return cx.apply(e, head, [x, y]);
  };

  /** The list of `length` elements whose element at `k` is the element of
   *  `s` at `index(k)`, from 0. */
  const reindexed = (e: Fn, s: Source, length: V, index: (k: V) => V): V =>
    over(e, { length, at: (k) => s.at(index(k)) }, '', (x) => x, false, e);

  /** The count of `Take`, `Drop`, `RotateLeft` and `RotateRight`: an
   *  integer (the interpreter rounds a real count of `Take` and `Drop`,
   *  which declines). A real count of a rotation (`rotation`) is tested at
   *  run time, and fails where it is not an integer: the interpreter's
   *  value is an error there. */
  const count = (x: Expression, rotation = false): V => {
    const v = cx.scalar(x);
    if (type(v).lane === 'integer') return v;
    if (!rotation || type(v).lane !== 'real')
      decline(x, 'a count that is not an integer');
    return cx.apply(x, op('count.int'), [v]);
  };

  /** The value of a real list `x` for `Median`, `Sort` and the statistics
   *  of `statistic()`: one list of real or integer numbers, not a tuple
   *  (for a statistic of two lists, each of them). */
  const reals = (e: Fn, l: V = cx.value(e.ops[0])!): V => {
    if (
      cx.tuples.has(l) ||
      type(l).shape.length !== 1 ||
      !isSubLane(type(l).lane, 'real')
    )
      decline(
        e,
        `\`${e.operator}\` of other than ${PAIRED_STATISTICS.has(e.operator) ? 'two lists' : 'one list'} of real numbers`
      );
    return l;
  };

  // Rounding can change a search result or the size of a set. Follow
  // reads back to host data or literals representable as host numbers.
  // Check after lowering so that every call of a helper is accounted for.
  const sets = new Map<V, Fn>();
  const searches = new Map<V, Fn>();
  const roundedConstants = new Set<V>();
  const positions = new Set<V>();
  const searchPosition = (v: V): V => {
    positions.add(v);
    return v;
  };
  // A position or count fits the length of a JavaScript array. Bound
  // integer sums before halving them so that even a half step survives.
  const halves = new Set<V>();
  const halfList = (l: V): boolean => {
    const build = b.producers.get(returned(l));
    if (build?.k !== 'region' || build.op !== 'build') return false;
    const x = build.regions[0].yields[0];
    const product = b.defs.get(x);
    if (product?.op !== 'mul') return false;
    const [factor, sum] = product.args;
    if (
      cx.constant(factor) !== 0.5 ||
      roundedConstants.has(factor) ||
      cx.constant(sum) !== undefined
    )
      return false;
    const bounds = new Map<V, number>();
    const bound = (v: V): number => {
      if (positions.has(v)) return 2 ** 32 - 1;
      const n = cx.constant(v);
      if (
        n !== undefined &&
        Number.isSafeInteger(n) &&
        !roundedConstants.has(v)
      )
        return Math.abs(n);
      const d = b.defs.get(v);
      if (d?.op !== 'add.int') return Infinity;
      if (!bounds.has(v)) bounds.set(v, bound(d.args[0]) + bound(d.args[1]));
      return bounds.get(v)!;
    };
    return Number.isSafeInteger(bound(sum));
  };
  function declineSearch(e: Fn): never {
    return decline(
      e,
      `\`${e.operator}\` of a value that the interpreter may hold exactly`
    );
  }
  // Only these materialized lists have both the order and the distinct
  // elements of a set. A string set never contains character values.
  const distinct = new Set<V>();
  const stringSet = (v: V) => distinct.has(v) && type(v).lane === 'string';
  const literals = new Map<V, Fn>();
  const checkMachineValues = (
    p: Program,
    exactSources: ReadonlySet<V>
  ): void => {
    if (sets.size === 0 && searches.size === 0) return;
    const inputs = new Map<V, V[]>();
    const functions = new Map(p.functions.map((f) => [f.name, f]));
    for (const i of new Set(b.producers.values())) {
      if (i.k !== 'call') continue;
      functions.get(i.fn)?.body.params.forEach((v, k) => {
        if (!inputs.has(v)) inputs.set(v, []);
        inputs.get(v)!.push(i.args[k]);
      });
    }
    const memo = new Map<V, boolean>();
    const machine = (v: V): boolean => {
      if (memo.has(v)) return memo.get(v)!;
      memo.set(v, false); // A recursive argument is not a proof.
      const result = proven(v);
      memo.set(v, result);
      return result;
    };
    const proven = (v: V): boolean => {
      if (halves.has(v)) return true;
      if (functions.get(p.entry)!.body.params.includes(v))
        return !exactSources.has(v);
      const args = inputs.get(v);
      if (args) return args.every(machine);
      const d = b.defs.get(v);
      if (d)
        return (
          d.op === 'draw' ||
          d.op === 'arr.get.int' ||
          (['at', 'elem', 'rows.get', 'sort', 'sort.int'].includes(d.op) &&
            machine(d.args[0]))
        );
      const literal = literals.get(v);
      if (
        literal &&
        literal.ops.every(
          (x) => isNumber(x) && Number.isFinite(x.re) && x.isSame(x.re)
        )
      )
        return true;
      const i = b.producers.get(v);
      if (i?.k === 'list') return i.args.every(machine);
      // A concatenation builds each element from one of the two inputs.
      if (i?.k === 'if' && i.outs.length === 1)
        return machine(i.then.yields[0]) && machine(i.else.yields[0]);
      if (i?.k === 'region' && (i.op === 'build' || i.op === 'rows.build'))
        return machine(i.regions[0].yields[0]);
      if (i?.k === 'call') {
        const f = functions.get(i.fn);
        return (
          f?.results.length === 1 &&
          i.outs.at(-1) === v &&
          machine(f.body.yields[0])
        );
      }
      return false;
    };
    for (const [v, e] of searches) if (!machine(v)) declineSearch(e);
    for (const [v, e] of sets)
      if (!machine(v)) decline(e, 'rounding could change the size of the set');
  };

  const orderedText = (
    e: Fn,
    l: V,
    points: boolean,
    reverse = false
  ): Source => {
    const order = cx.apply(
      e,
      op(points ? 'text.ordering.cp' : 'text.ordering'),
      [l]
    );
    const s = listSource(l);
    return {
      length: s.length,
      at: (k) => {
        const i = reverse
          ? int(e, 'Subtract', int(e, 'Subtract', s.length, integer(1)), k)
          : k;
        return s.at(b.op('elem', [order, i], elementType(type(order))));
      },
    };
  };

  /** A set groups integers before fractions before machine reals.
   *  An enclosing numeric Sort makes that grouping unnecessary. */
  const setFrom = (e: Fn, sorted = false): V => {
    if (e.nops !== 1 || !e.isValid || e.type.type === 'error')
      decline(e, 'SetFrom needs one valid collection');
    const xs = e.ops[0];
    if (!xs.isValid || xs.type.type === 'error')
      decline(xs, 'an invalid set source');
    if (isFunction(xs) && cx.isLibrary(xs)) {
      const repeat = xs.operator === 'Repeat';
      if (
        (repeat && xs.nops === 2 && cx.canReuseValue(xs.op1)) ||
        ((xs.operator === 'Zeros' || xs.operator === 'Ones') && xs.nops === 1)
      ) {
        const n = cx.scalar(repeat ? xs.op2 : xs.op1);
        if (type(n).lane !== 'integer') decline(xs, 'a noninteger set count');
        const size = int(e, 'Min', integer(1), int(e, 'Max', integer(0), n));
        return built(e, size, () => {
          if (!repeat) return integer(xs.operator === 'Zeros' ? 0 : 1);
          const x = cx.scalar(xs.op1);
          if (!isSubLane(type(x).lane, 'real'))
            decline(xs, 'a nonnumeric cell');
          return x;
        });
      }
      // Compare literals before rounding to the target precision. Two
      // distinct values may become the same double.
      if (
        xs.operator === 'List' &&
        xs.nops > 0 &&
        xs.ops.every((x) => isNumber(x) && x.im === 0 && Number.isFinite(x.re))
      ) {
        const set = e.engine.function('Set', xs.ops);
        if (!isFunction(set, 'Set') || !cx.isLibrary(set))
          decline(xs, 'a user set');
        const l = cx.list(
          e,
          set.ops.map((x) => cx.value(x)!)
        );
        if (!sorted) return l;
        return cx.apply(
          e,
          op(type(l).lane === 'integer' ? 'sort.int' : 'sort'),
          [l]
        );
      }
    }
    const source = consume(e, () => cx.value(xs)!);
    const strings = type(source).lane === 'string';
    if (
      strings &&
      (type(source).shape.length !== 1 ||
        cx.tuples.has(source) ||
        !isSubtype(xs.type.type, 'list<string>'))
    )
      decline(xs, 'a set source other than a list of strings');
    const l = strings ? source : reals(e, source);
    const integers = type(l).lane === 'integer';
    const group = !strings && !integers && !sorted;
    if (!strings && !integers && cx.can.fullRuntime && halfList(l))
      halves.add(l);
    else if (group) decline(e, 'a real set without a numeric Sort');
    if (!strings) sets.set(l, e);
    // Sort a copy once. Keep the first element in each equal run, including
    // the run of NaNs at the end, as Unique does.
    // Set stores strings in descending UTF-16 order. Sort requests the
    // opposite order. Both ordering and element reads condition host text.
    const s = strings
      ? orderedText(e, l, false, !sorted)
      : listSource(cx.apply(e, op(integers ? 'sort.int' : 'sort'), [l]));
    const result = over(
      e,
      s,
      '',
      (x, k) =>
        cx.branch(
          e,
          cx.apply(e, 'Equal', [k, integer(0)]),
          () => b.constant(true, 'boolean'),
          () => {
            const y = s.at(int(e, 'Subtract', k, integer(1)));
            const different = cx.apply(e, 'NotEqual', [x, y]);
            if (strings) return different;
            return cx.apply(e, 'And', [
              different,
              cx.apply(e, 'Not', [cx.apply(e, op('isnan'), [y])]),
            ]);
          },
          true
        )!,
      true,
      e
    );
    if (group) {
      // Stable ordering by fractional part keeps numeric order within
      // each group of the already sorted, distinct values.
      const values = listSource(result);
      const keys = built(e, values.length, (k) => {
        const x = values.at(k);
        return cx.apply(e, 'Subtract', [x, cx.apply(e, 'Floor', [x])]);
      });
      const ordered = keyOrder(e, values, keys);
      halves.add(ordered);
      distinct.add(ordered);
      return ordered;
    }
    if (!sorted) distinct.add(result);
    return result;
  };

  /** A set of integers (`integerSet()` of `lower.ts`) of the elements of
   *  the list of integers `l`: the ascending list of its distinct elements,
   *  the order of the interpreter's `Set`. */
  const integerSet = (e: Fn, l: V): V => {
    const t = type(l);
    if (t.lane !== 'integer' || t.shape.length !== 1 || cx.tuples.has(l))
      decline(e, 'a set of other than integers');
    const s = listSource(cx.apply(e, op('sort.int'), [l]));
    const result = over(
      e,
      s,
      '',
      (x, k) =>
        cx.branch(
          e,
          cx.apply(e, 'Equal', [k, integer(0)]),
          () => b.constant(true, 'boolean'),
          () =>
            cx.apply(e, 'NotEqual', [
              x,
              s.at(int(e, 'Subtract', k, integer(1))),
            ]),
          true
        )!,
      true,
      e
    );
    distinct.add(result);
    return result;
  };

  /** `Element(x, S)` of an integer `x` and a set of integers `S`
   *  (`integerSet()`): an element of `S` equals `x`. */
  const integerElement = (e: Fn, set: V, x: V): V => {
    const s = listSource(set);
    const kept = over(
      e,
      { length: s.length, at: (k) => k },
      '',
      (_x, k) => cx.apply(e, 'Equal', [s.at(k), x]),
      true,
      e
    );
    return cx.apply(e, 'Less', [integer(0), listSource(kept).length]);
  };

  /** The sum from `zero` (the integer 0, or the value 0 of a check of
   *  `agree()`) of `f` at each index of the length `n`. */
  const sumOf = (e: Fn, n: V, f: (k: V) => V, zero = integer(0)): V =>
    reduce(e, rowOfHead(cx.rows, 'Add')!, [{ length: n, at: f }], zero);

  /** `Dot(u, v)` of two vectors of real numbers (lists of numbers or
   *  points): the sum from 0 of the products of the elements. A list of
   *  points with a point, or two lists of points pair by pair, is the list
   *  of those sums, as the interpreter broadcasts it. */
  const dot = (e: Fn): V => {
    const [u, v] = e.ops.map((x) => cx.value(x)!);
    const kind = (w: V) => {
      const t = type(w);
      if (!isSubLane(t.lane, 'real')) return undefined;
      if (t.shape.length === 1) return 'vector';
      if (t.shape.length !== 2) return undefined;
      // Lists of points broadcast pairwise. A tuple of lists is neither
      // a list of points nor a matrix, even when all widths agree.
      if (!cx.tuples.has(w)) return 'matrix';
      return cx.tuples.get(w) === 1 ? 'points' : undefined;
    };
    const [ku, kv] = [kind(u), kind(v)];
    // A matrix can multiply a flat vector on either side. Even a flat
    // tuple is a point, so keep both tuple axes out of the product.
    if (
      matrixProduct &&
      ku &&
      kv &&
      (ku === 'matrix' || kv === 'matrix') &&
      !cx.tuples.has(u) &&
      !cx.tuples.has(v)
    )
      return matrixProduct(e, u, v);
    if (!ku || !kv || ku === 'matrix' || kv === 'matrix')
      decline(
        e,
        '`Dot` of other than vectors, points or lists of points of real numbers'
      );
    const inner = (a: V, c: V): V => {
      const [sa, sc] = [listSource(a), listSource(c)];
      const [na, nc] = [knownLength(sa.length), knownLength(sc.length)];
      if (na !== undefined && nc !== undefined && na !== nc)
        decline(e, '`Dot` of vectors of two lengths');
      // Lengths that can differ are compared (`agree()`).
      const { base, zero } = agree(sa.length, sc.length) ?? {
        base: sa.length,
      };
      return sumOf(
        e,
        base,
        (k) => cx.apply(e, 'Multiply', [sa.at(k), sc.at(k)]),
        zero
      );
    };
    if (ku === 'vector' && kv === 'vector') return inner(u, v);
    // A list of points with a list of numbers (a vector or a row of a
    // matrix) has no value in the interpreter.
    if (
      (ku === 'vector' && !cx.tuples.has(u)) ||
      (kv === 'vector' && !cx.tuples.has(v))
    )
      decline(e, '`Dot` of a list of points and a value that is not a point');
    const [su, sv] = [listSource(u), listSource(v)];
    if (ku === 'points' && kv === 'points') {
      const [nu, nv] = [knownLength(su.length), knownLength(sv.length)];
      if (nu !== undefined && nv !== undefined && nu !== nv)
        decline(e, '`Dot` of lists of points of two lengths');
    }
    const s = ku === 'points' ? su : sv;
    // Two lists of points pair by pair: lengths that can differ are
    // compared (`agree()`).
    const length =
      (ku === 'points' && kv === 'points'
        ? agreedLength(e, su.length, sv.length)
        : undefined) ?? s.length;
    return over(
      e,
      { length, at: (k) => k },
      '',
      (_x, k) =>
        inner(ku === 'points' ? su.at(k) : u, kv === 'points' ? sv.at(k) : v),
      false,
      e
    );
  };

  /** `Norm(x)` and `Norm(x, p)`: of a real scalar its `Abs`; of a point
   *  or a list of points (order 2) the Euclidean norm of `Abs`; of a list of
   *  real numbers, the order 1 (the sum of the absolute values), 2 (the
   *  square root of the sum of the squares) or `Infinity` (the largest
   *  absolute value, from 0). */
  const norm = (e: Fn): V => {
    const x = cx.value(e.ops[0])!;
    const t = type(x);
    const o = e.ops[1];
    const p =
      o === undefined
        ? 2
        : isLibraryConstant(o, 'PositiveInfinity')
          ? Infinity
          : isNumber(o) && o.im === 0
            ? o.re
            : isString(o) && o.string === 'Infinity'
              ? Infinity
              : isString(o) && o.string === 'Frobenius'
                ? 2
                : NaN;
    // Of a complex scalar, its modulus, as the interpreter's for every order.
    if (t.lane === 'complex' && t.shape.length === 0 && p > 0)
      return cx.apply(e, 'Abs', [x]);
    if (!isSubLane(t.lane, 'real'))
      decline(e, '`Norm` of a value that is not real');
    // An order that is not a positive number (a symbol, 0, -1) has no
    // value in the interpreter, or one this code does not compute.
    if (!(p > 0))
      decline(e, '`Norm` of an order that is not a positive number');
    if (t.shape.length === 0 || (cx.tuples.has(x) && p === 2))
      return cx.apply(e, 'Abs', [x]);
    // Of a matrix, the kernel of the interpreter. The order 2 is the
    // spectral norm only where it is written as a number.
    if (
      cx.can.fullRuntime &&
      t.shape.length === 2 &&
      !cx.tuples.has(x) &&
      [1, 2, Infinity].includes(p)
    ) {
      const rows = cx.rowsOfMatrix(x);
      return o === undefined || (p === 2 && !isNumber(o))
        ? b.op('rows.frobenius', [rows], scalarType('real'))
        : b.op('rows.norm', [rows, b.constant(p, 'real')], scalarType('real'));
    }
    if (
      t.shape.length !== 1 ||
      cx.tuples.has(x) ||
      ![1, 2, Infinity].includes(p)
    )
      decline(
        e,
        '`Norm` of a matrix, of a point with an order other than 2, or of an order other than 1, 2 and Infinity'
      );
    const s = listSource(x);
    const abs = (k: V) => cx.apply(e, 'Abs', [s.at(k)]);
    if (p === 1) return sumOf(e, s.length, abs);
    if (p === Infinity)
      return reduce(
        e,
        rowOfHead(cx.rows, 'Max')!,
        [{ length: s.length, at: abs }],
        integer(0)
      );
    return cx.apply(e, 'Sqrt', [
      sumOf(e, s.length, (k) => {
        // A square, not a product of two reads: the interval mode encloses
        // a square of a box that crosses 0 from 0, with no domain mark.
        return cx.apply(e, 'Power', [s.at(k), integer(2)]);
      }),
    ]);
  };

  /** `x` and `y` are the same double: equal, or both NaN (`isSame()` of
   *  the interpreter, for values that it holds as doubles). No value of the
   *  `bigint` mode is NaN (an absent value throws there), and the mode has
   *  no spelling of `isnan`, so that the discharges decline: the test is
   *  the equality alone. */
  const same = (e: Fn, x: V, y: V): V =>
    cx.can.numbers === 'bigint'
      ? cx.apply(e, 'Equal', [x, y])
      : cx.apply(e, 'Or', [
          cx.apply(e, 'Equal', [x, y]),
          cx.apply(e, 'And', [
            cx.apply(e, op('isnan'), [x]),
            cx.apply(e, op('isnan'), [y]),
          ]),
        ]);

  /** The binding of `name` in the frames, the innermost first. */
  const bindingOf = (name: string): Binding | undefined => {
    for (let i = cx.frames.length - 1; i >= 0; i--) {
      const binding = cx.frames[i].names.get(name);
      if (binding !== undefined) return binding;
      if (cx.frames[i].isolated) break;
    }
    return undefined;
  };

  /** The elements of a list that the interpreter holds (`heldList()`),
   *  which `build()` binds to the parameter of a `Map` or a `Filter`, and
   *  whether their numbers are the doubles that it holds
   *  (`exactDoubles()`). */
  const heldElements = new Map<V, boolean>();

  /** The interpreter holds the value of `x` as a list, never as a lazy
   *  view: an input (a free name with no value), the element of such a list
   *  that a `Map` or a `Filter` binds (`heldElements`), or a `List` literal
   *  whose elements are numbers or such lists. Its `isSame()` does not
   *  find a lazy view (`Map(e ↦ e, [Map(j ↦ j + 1, ys), [9]])`, the
   *  argument `Reverse([3, 2])` of a parameter) equal to a list with the
   *  same elements, and compiled code, which holds a view as an array,
   *  would (CE-646). */
  const heldList = (x: Expression): boolean => {
    if (isSymbol(x)) {
      // A variable of the engine that holds a value is read as an input
      // too, and its value can be a view: it declines.
      const binding = bindingOf(x.symbol);
      if (binding === undefined || binding.role === 'input')
        return x.isConstant !== true && x.value === undefined;
      return heldElements.has(binding.v);
    }
    return (
      literalList(cx, x) &&
      x.ops.every((y) => y.type.matches('number') || heldList(y))
    );
  };

  /** The numbers of the held list `x` (`heldList()`) are the doubles that
   *  the interpreter holds: of an input, of an element whose list has
   *  doubles, or float and integer literals (the interpreter compares
   *  exact values, and `1/3` is not its double). */
  const compareAsDoubles = (x: Expression, allowHeld: boolean): boolean => {
    if (isSymbol(x)) {
      // A constant (`Pi`, a declared constant of value `1/3`) or a
      // variable with a value holds an exact value, not its double.
      const binding = bindingOf(x.symbol);
      return binding === undefined || binding.role === 'input'
        ? x.isConstant !== true && x.value === undefined
        : allowHeld && heldElements.get(binding.v) === true;
    }
    if (isNumber(x))
      return (
        (x.isExact !== true || x.type.matches('integer')) &&
        (!cx.can.fullRuntime || roundTrips(x))
      );
    return (
      isFunction(x, 'List') &&
      x.ops.every((y) => compareAsDoubles(y, allowHeld))
    );
  };
  const exactDoubles = (x: Expression) => compareAsDoubles(x, true);
  // A real parameter may hold an exact rational or a decimal with
  // more digits than its double. Check that each literal round-trips.
  const roundTrips = (x: Expression) =>
    isNumber(x) && x.im === 0 && x.isSame(x.engine.number(x.re));
  const searchLiteral = (x: Expression, list: boolean): boolean => {
    if (list)
      return literalList(cx, x) && x.ops.every((v) => searchLiteral(v, false));
    return (
      isNumber(x) &&
      Number.isFinite(x.re) &&
      x.im === 0 &&
      (x.isExact !== true || Number.isSafeInteger(x.re)) &&
      roundTrips(x)
    );
  };
  // The integer shortcut and ordinary literal checks must not turn
  // two distinct literals into one number either.
  const checkSearchLiterals = (e: Fn, xs: Expression[]) => {
    const check = (x: Expression): void => {
      if (literalList(cx, x)) x.ops.forEach(check);
      else if (isSymbol(x)) {
        const v = bindingOf(x.symbol)?.v;
        if (v !== undefined && heldElements.get(v) === false)
          decline(
            e,
            'a mapped search of a value the interpreter may hold exactly'
          );
      } else if (isNumber(x) && !roundTrips(x))
        decline(
          e,
          'a numeric search of a value the interpreter may hold exactly'
        );
    };
    if (cx.can.fullRuntime) xs.forEach(check);
  };
  const doubles = (x: Expression) => compareAsDoubles(x, false);

  // Literal selectors test the element once per input position. Use the
  // search proof on both sides: an exact third and its nearest double
  // must not become equal, even at a closed interval endpoint.
  const membership = (e: Fn, topic: Expression, stage: Fn): V => {
    const before = b.changes();
    const l = cx.value(topic)!;
    const t = type(l);
    const list = t.shape.length === 1;
    const text = t.lane === 'string';
    if (
      cx.tuples.has(l) ||
      t.shape.length > 1 ||
      (!list && (text || e.operator !== 'Pipe')) ||
      (!text && !isSubLane(t.lane, 'real')) ||
      b.changes() !== before
    )
      decline(e, 'membership requires a pure flat list or a numeric topic');
    const isInterval = stage.operator === 'Interval';
    const open = (x: Expression): x is Fn =>
      isFunction(x, 'Open') && cx.isLibrary(x) && x.nops === 1;
    if (isInterval && (text || stage.nops !== 2))
      decline(e, 'expected a numeric interval with two bounds');
    if (stage.nops > SCALARIZE_LIMIT)
      decline(e, 'too many literal set members');
    const literal = list
      ? literals.get(l)
      : isSymbol(topic)
        ? bindingOf(topic.symbol)?.exact
        : undefined;
    if (!text && !doubles(topic) && !(literal && searchLiteral(literal, list)))
      decline(e, 'membership may compare an exact value with its double');
    const members = stage.ops.map((x) => {
      const y = isInterval && open(x) ? x.op1 : x;
      if (text && isString(y)) return b.constant(y.string, 'string');
      if (!text && searchLiteral(y, false)) return cx.scalar(y);
      decline(e, 'membership requires literal values of the topic type');
    });
    const contains = (x: V) => {
      if (isInterval)
        return cx.apply(e, 'And', [
          cx.apply(e, open(stage.op1) ? 'Less' : 'LessEqual', [members[0], x]),
          cx.apply(e, open(stage.op2) ? 'Less' : 'LessEqual', [x, members[1]]),
        ]);
      return members.reduce<V>(
        (found, y) => cx.apply(e, 'Or', [found, cx.apply(e, 'Equal', [x, y])]),
        b.constant(false, 'boolean')
      );
    };
    return list ? over(e, listSource(l), '', contains, true, e) : contains(l);
  };

  const searchProof = (x: Expression, list: boolean) => {
    if (!isSymbol(x) || !x.valueDefinition) return undefined;
    const binding = bindingOf(x.symbol);
    const proof = binding?.numericLiteral;
    if (
      !proof?.argument ||
      binding?.parameter !== x.valueDefinition ||
      !searchLiteral(proof.argument, list)
    )
      return undefined;
    return proof;
  };
  const literalSearch = (l: Expression, needle: Expression) => {
    const list = searchProof(l, true);
    const value = searchProof(needle, false);
    if (!list || !value) return false;
    list.search = value.search = true;
    return true;
  };

  /** The value of `x` is a list whose elements are lists of numbers. */
  const listOfLists = (x: Expression): boolean =>
    x.type.matches('list<list<number>>');

  /** The lists `sx` and `sy` are the same list of doubles: of one length,
   *  and the same double (`same()`, equal for two integers) at each index
   *  (the interpreter's `isSame()` of two lists that it holds). */
  const sameList = (e: Fn, sx: Source, sy: Source): V => {
    const and = rowOfHead(cx.rows, 'And')!;
    const n = int(e, 'Min', sx.length, sy.length);
    const each = accumulate(
      e,
      and,
      b.constant(true, 'boolean'),
      integer(0),
      int(e, 'Subtract', n, integer(1)),
      (j) => {
        const [p, q] = [sx.at(j), sy.at(j)];
        if (!real(p) || !real(q))
          decline(e, `\`${e.operator}\` of other than lists of real numbers`);
        return type(p).lane === 'integer' && type(q).lane === 'integer'
          ? cx.apply(e, 'Equal', [p, q])
          : same(e, p, q);
      }
    );
    return cx.apply(e, 'And', [
      cx.apply(e, 'Equal', [sx.length, sy.length]),
      each,
    ]);
  };

  /** The rows of the list of lists `l`, each read where it is read: of a
   *  value of the lane `rows`, its elements in place (`rows.get`), with no
   *  copy of the row that `source()` makes; of another list, the element
   *  of `source()`. */
  const rowReader = (
    l: Expression
  ): { length: V; row: (i: V) => Source; source: Source } => {
    // `l` lowered once: `source()` reads `chunks()` as here.
    const r = chunks(l);
    if (typeof r === 'number' && type(r).shape.length === 0)
      decline(l, 'a scalar where a list is required');
    const s =
      r === undefined
        ? source(l)
        : typeof r === 'number'
          ? listSource(r)
          : r.source();
    // The rows of a `Chunk` or a `Partition` (no `lane`) are made each where
    // it is read.
    const g =
      typeof r === 'number' ? r : r?.lane !== undefined ? r.rows() : undefined;
    const lane = g === undefined ? undefined : cx.rowsElements.get(g);
    if (g === undefined || lane === undefined || type(g).lane !== 'rows')
      return { length: s.length, row: (i) => listSource(s.at(i)), source: s };
    const get = lane === 'integer' ? 'rows.get.int' : 'rows.get';
    return {
      length: s.length,
      row: (i) => ({
        length:
          cx.rowWidths.get(g) ??
          b.op('rows.len', [g, i], scalarType('integer')),
        at: (j) => b.op(get, [g, i, j], scalarType(lane)),
      }),
      source: s,
    };
  };

  /** `x` is a real number. */
  const real = (x: V): boolean =>
    isSubLane(type(x).lane, 'real') && type(x).shape.length === 0;

  /** The list of lists `l` of `Contains`, `IndexOf`, `Element` or `Unique`
   *  (and its needle), held by the interpreter (`heldList()`) with numbers
   *  that compare as it compares them: integers, or the doubles that it
   *  holds (`exactDoubles()`); a decline otherwise. */
  const heldRows = (e: Fn, l: Expression, needle?: Expression): void => {
    const xs = needle === undefined ? [l] : [l, needle];
    checkSearchLiterals(e, xs);
    if (!xs.every(heldList))
      decline(
        e,
        `\`${e.operator}\` of a list of lists that the interpreter may hold as a lazy view`
      );
    const integers =
      l.type.matches('list<list<integer>>') &&
      (needle === undefined || needle.type.matches('list<integer>'));
    if (!integers && !xs.every(exactDoubles)) declineSearch(e);
  };

  /** `Contains(L, v)`, `IndexOf(L, v)` and `Element(v, L)` of a list of
   *  lists of real numbers and a list of real numbers, both held by the
   *  interpreter (`heldRows()`): a filter of the indices from 0 whose row
   *  is the same list as `v` (`sameList()`), as `search()` of a number
   *  (CE-646). */
  const searchRows = (e: Fn, l: Expression, needle: Expression): V => {
    heldRows(e, l, needle);
    const effects = b.changes();
    const rows = rowReader(l);
    const v = cx.value(needle)!;
    // A tuple is not the same as a list (`Contains([[1, 2]], (1, 2))` is
    // `False`).
    if (type(v).shape.length !== 1 || cx.tuples.get(v) !== undefined)
      decline(needle, 'a needle that is not a list of real numbers');
    const sv = listSource(v);
    const kept = over(
      e,
      { length: rows.length, at: (k) => k },
      '',
      (_x, k) => sameList(e, rows.row(k), sv),
      true,
      e
    );
    if (b.changes() > effects)
      decline(
        e,
        `\`${e.operator}\` of a list with an effect (the interpreter stops at the first match)`
      );
    return found(e, kept);
  };

  /** Of the filter `kept` of the indices from 0 whose element matches:
   *  `Contains` (`Element`) is a count above 0, `IndexOf` the first index
   *  kept plus 1, or 0. */
  const found = (e: Fn, kept: V): V => {
    const any = cx.apply(e, 'Less', [integer(0), listSource(kept).length]);
    if (e.operator !== 'IndexOf') return any;
    return cx.branch(
      e,
      any,
      () =>
        cx.apply(e, 'Add', [
          b.op('elem', [kept, integer(0)], elementType(type(kept))),
          integer(1),
        ]),
      () => integer(0),
      true
    )!;
  };

  /** `Any(L, p)` and `All(L, p)`, and of a list of booleans `Any(L)` and
   *  `All(L)`: the count of a filter of `L` by `p` (by its elements with no
   *  `p`), compared with 0 or with the length. The interpreter stops at the
   *  first element that decides, so an effect in the list or in `p`
   *  declines. */
  const quantifier = (e: Fn): V => {
    const effects = b.changes();
    const s = source(e.nops === 1 ? e.ops[0] : cx.listOperand(e.ops[0]));
    let kept: V;
    if (e.nops === 1) kept = over(e, s, '', (x) => x, true, e);
    else {
      const f = operatorLiteral(e.ops[1], cx.rows, 1);
      const param = isFunction(f, 'Function')
        ? parameterName(f.ops[1])
        : undefined;
      if (!isFunction(f, 'Function') || f.nops !== 2 || param === undefined)
        decline(
          e,
          `\`${e.operator}\` of a function that is not a literal of one parameter`
        );
      kept = over(e, s, param, f.ops[0], true, f);
    }
    if (b.changes() > effects)
      decline(
        e,
        `\`${e.operator}\` with an effect (the interpreter stops at the first element that decides)`
      );
    const n = listSource(kept).length;
    return e.operator === 'Any'
      ? cx.apply(e, 'Less', [integer(0), n])
      : cx.apply(e, 'Equal', [n, s.length]);
  };

  /** `Contains(L, v)` and `IndexOf(L, v)` of a list of real numbers and a
   *  real number: a filter of the indices from 0 whose element is the same
   *  as `v` (`same()`); `Contains` is a count above 0, `IndexOf` the first
   *  index kept plus 1, or 0. A list with an effect declines (the
   *  interpreter stops at the first match). `Element` and `Contains` of a
   *  string in a `List` literal of strings: the `Or` of its
   *  equality to each element (CE-1920). Other text searches scan the
   *  collection up to the first match. A string of a known value in the
   *  `Keys` of a dictionary literal: a constant. */
  const search = (e: Fn): V => {
    // `Element(v, L)` is `Contains(L, v)`.
    const [l, needle] =
      e.operator === 'Element' ? [e.ops[1], e.ops[0]] : [e.ops[0], e.ops[1]];
    // A string of a known value in the keys of a dictionary literal (a
    // record of the head `Dictionary`, CE-1771), whose keys are known when
    // the code is emitted: a constant (`"content" in keys(opts)`).
    if (
      e.operator !== 'IndexOf' &&
      isFunction(l, 'Keys') &&
      l.nops === 1 &&
      cx.isLibrary(l) &&
      needle.type.matches('string')
    ) {
      const d = cx.value(l.ops[0])!;
      const t = type(d);
      const key = b.constants.get(cx.scalar(needle));
      // A test decided when the code is emitted (`typeDecided()`): the arm
      // not taken is not lowered. The node is lowered again in each
      // function lowered for other types: its entry is that lowering's.
      cx.typeTests.delete(e);
      if (isRecord(t) && t.head === 'Dictionary' && typeof key === 'string') {
        const verdict = (t.names ?? []).includes(key);
        cx.typeTests.set(e, verdict);
        return b.constant(verdict, 'boolean');
      }
    }
    // A list in a list of lists (CE-646).
    if (listOfLists(l) && needle.type.matches('list<number>'))
      return searchRows(e, l, needle);
    // Text in a `List` literal of strings (`k in ["range", "smooth"]`
    // of Tycho's `figureStyled`): the `Or` of its equality to each, which
    // the passes fold for a key known when the code is emitted (CE-1920).
    const membership = e.operator !== 'IndexOf';
    const strings =
      membership && literalList(cx, l) ? l.ops.filter(isString) : [];
    if (
      membership &&
      literalList(cx, l) &&
      isText(needle) &&
      strings.length === l.nops
    ) {
      const v = cx.searchText(needle);
      if (type(v).lane !== 'string' || type(v).shape.length)
        decline(e, 'a search without a scalar string');
      return strings.reduce<V>(
        (found, x) =>
          cx.apply(e, 'Or', [
            found,
            cx.apply(e, 'Equal', [v, b.constant(x.string, 'string')]),
          ]),
        b.constant(false, 'boolean')
      );
    }
    // Membership compares whole text elements. A string collection
    // supplies grapheme clusters, not substrings.
    const clusters = membership && isSubtype(l.type.type, 'string');
    if (
      (membership ? cx.can.fullRuntime : cx.can.dynamicLists) &&
      isText(needle) &&
      (clusters || isSubtype(l.type.type, 'list<string | character>'))
    ) {
      const effects = b.changes();
      const xs = clusters ? textClusters(e, l, cx) : cx.searchText(l);
      const v = cx.searchText(needle);
      if (b.changes() > effects) decline(e, 'a string search with an effect');
      if (literalList(cx, l) && l.nops === 0)
        return membership ? b.constant(false, 'boolean') : integer(0);
      if (
        type(xs).lane !== 'string' ||
        type(xs).shape.length !== 1 ||
        cx.tuples.has(xs) ||
        type(v).lane !== 'string' ||
        type(v).shape.length
      )
        decline(e, 'a search without a flat string list and scalar string');
      const index = b.op('text.indexOf', [xs, v], scalarType('integer'));
      return membership ? cx.apply(e, 'Less', [integer(0), index]) : index;
    }
    const result = found(e, matchingIndices(e, l, needle));
    return e.operator === 'IndexOf' ? searchPosition(result) : result;
  };

  // Count reads the length of this filter. Lower the searched value once,
  // outside the loop, and use the same structural comparison as IndexOf.
  const matchingIndices = (e: Fn, l: Expression, needle: Expression): V => {
    checkSearchLiterals(e, [l, needle]);
    // A local list can be typed `list<number>` even when every element
    // is an integer. Check the compiled list and needle in that case.
    // Min and Max of integers use a real result for NaN on an empty list.
    const local = isSymbol(l) ? cx.bound(l.symbol) : undefined;
    const integerList =
      l.type.matches('list<integer>') ||
      (local !== undefined &&
        (distinct.has(local) ||
          (cx.can.fullRuntime && cx.heldParams.has(local))) &&
        type(local).lane === 'integer');
    const bound = isSymbol(needle) ? cx.bound(needle.symbol) : undefined;
    const needsProof =
      !(integerList && needle.type.matches('integer')) &&
      !(doubles(l) && doubles(needle)) &&
      !(e.operator === 'IndexOf' && literalSearch(l, needle));
    if (
      needsProof &&
      ((!integerList &&
        !(cx.can.fullRuntime && l.type.matches('list<number>'))) ||
        (!needle.type.matches('number') &&
          !(
            cx.can.fullRuntime &&
            bound !== undefined &&
            type(bound).lane === 'integer'
          )))
    )
      declineSearch(e);
    const effects = b.changes();
    const s = source(l);
    const v = cx.scalar(needle);
    const integerElements =
      integerList || (s.list !== undefined && type(s.list).lane === 'integer');
    const integerNeedle =
      type(v).lane === 'integer' ||
      (cx.can.fullRuntime && cx.integerExtrema.has(v));
    if (needsProof && !(integerElements && integerNeedle)) {
      if (!cx.can.fullRuntime || s.list === undefined) declineSearch(e);
      if (!doubles(l)) searches.set(s.list, e);
      if (!doubles(needle)) searches.set(v, e);
    }
    if (!real(v)) decline(e, `\`${e.operator}\` of other than real numbers`);
    const kept = over(
      e,
      { length: s.length, at: (k) => k },
      '',
      (_x, k) => {
        const x = s.at(k);
        if (!real(x))
          decline(e, `\`${e.operator}\` of other than real numbers`);
        return same(e, x, v);
      },
      true,
      e
    );
    if (b.changes() > effects)
      decline(
        e,
        e.operator === 'Count'
          ? 'a numeric count with an effect'
          : `\`${e.operator}\` of a list with an effect (the interpreter stops at the first match)`
      );
    return kept;
  };

  const orderings = new WeakMap<Binding, Fn>();

  /** Flatten a literal ordering as orderedIndices() does. Reversing a
   *  numeric key negates it before sorting, preserving ties and NaN last.
   *  Comparators have a different call schedule and stay interpreted. */
  const byKeys = (e: Fn) => {
    if (!cx.can.hostProgram || e.nops !== 2) return undefined;
    const keys: ((x: V) => V)[] = [];
    const add = (part: Expression, reverse: boolean): void => {
      if (isFunction(part, 'Reverse') && cx.isLibrary(part) && part.nops === 1)
        return add(part.op1, !reverse);
      if (isFunction(part, 'By') && cx.isLibrary(part) && part.nops > 0) {
        for (const child of part.ops) add(child, reverse);
        return;
      }
      if (callbackArity(part) !== 1)
        decline(part, 'a compiled `By` requires unary keys');
      const { names, body } = literalOf(e, part, 1);
      keys.push((x) => {
        const v = applied(names, [x], body);
        if (!real(v)) decline(part, 'a `By` key that is not a real number');
        return reverse ? cx.apply(e, 'Negate', [v]) : v;
      });
    };
    let order = e.op2;
    let reverse = false;
    while (
      isFunction(order, 'Reverse') &&
      cx.isLibrary(order) &&
      order.nops === 1
    ) {
      order = order.op1;
      reverse = !reverse;
    }
    if (isSymbol(order)) {
      const binding = bindingOf(order.symbol);
      const local = binding && orderings.get(binding);
      if (!local) return undefined;
      order = local;
    } else if (!isFunction(order, 'By') || !cx.isLibrary(order))
      return undefined;
    add(order, reverse);
    // Each key adds a pair of nested branches to the comparison region.
    if (keys.length > SCALARIZE_LIMIT)
      decline(e, `an ordering of more than ${SCALARIZE_LIMIT} keys`);
    return keys;
  };

  /** Strict numeric order, including NaN after every present key. No
   *  value of the `bigint` mode is NaN. */
  const precedes = (e: Fn, x: V, y: V) =>
    cx.can.numbers === 'bigint'
      ? cx.apply(e, 'Less', [x, y])
      : cx.apply(e, 'Or', [
          cx.apply(e, 'Less', [x, y]),
          cx.apply(e, 'And', [
            cx.apply(e, op('isnan'), [y]),
            cx.apply(e, 'Not', [cx.apply(e, op('isnan'), [x])]),
          ]),
        ]);

  /** The earliest minimum of one key. The first position wins even if
   *  every key is NaN. An empty input uses the ordinary out-of-range read.
   *  Not in the bigint mode, whose keys are never NaN and which has no real
   *  score: `First` then reads the sorted list (`ordered()`). */
  const firstBy = (
    e: Fn,
    readRow: (e: Fn, rows: Rows, i: V) => V
  ): V | undefined => {
    if (cx.can.numbers === 'bigint') return undefined;
    const keys = byKeys(e);
    if (!keys || keys.length !== 1) return undefined;
    const rows = cx.rowsLaneOf(e.op1) === undefined ? undefined : chunks(e.op1);
    const s =
      rows === undefined
        ? source(e.op1)
        : typeof rows === 'number'
          ? listSource(rows)
          : rows.source();
    const missing = missingPositions(e, s);
    if (missing !== undefined)
      return cx.at(e, ordered(e, s, keys, missing), integer(1));
    const k = b.newValue(scalarType('integer'));
    const best = b.newValue(scalarType('integer'));
    const score = b.newValue(scalarType('real'));
    const zero = integer(0);
    const one = integer(1);
    const nan = b.constant(NaN, 'real');
    const effects = b.changes();
    const body = b.region([k, best, score], () => {
      const key = keys[0](s.at(k));
      const take = precedes(e, key, score);
      return [
        cx.branch(
          e,
          take,
          () => k,
          () => best,
          true
        )!,
        cx.apply(e, op('select'), [take, key, score]),
      ];
    });
    if (b.changes() > effects) decline(e, 'a `By` key with an effect');
    const i = b.newValue(type(best));
    b.emit({
      k: 'loop',
      outs: [i, b.newValue(type(score))],
      lo: zero,
      hi: int(e, 'Subtract', s.length, one),
      init: [zero, nan],
      body,
    });
    const index = int(e, 'Add', i, one);
    if (rows !== undefined && typeof rows !== 'number')
      return readRow(e, rows, index);
    if (s.list !== undefined) return cx.at(e, s.list, index);
    if (!real(elementOf(s))) decline(e, 'a nonnumeric ordered source');
    return when(
      e,
      'Equal',
      s.length,
      zero,
      () => nan,
      () => s.at(i)
    );
  };

  /** Both a unary Sort callback and a single By key use the stable
   *  one-based permutation of the keys. */
  const keyOrder = (e: Fn, s: Source, keys: V): V => {
    const order = cx.apply(e, op('ordering'), [keys]);
    if (e.operator === 'Ordering') return order;
    const indices = listSource(order);
    return reindexed(e, s, s.length, (k) =>
      int(e, 'Subtract', indices.at(k), integer(1))
    );
  };

  // Missing elements receive no key and follow even present elements
  // with a NaN key. Preserve the literal's bitmap before both become
  // NaN on the real lane. An alias may itself stand for Missing.
  let writtenMissing: boolean | undefined;
  const missingPositions = (e: Fn, s: Source): V | undefined => {
    const l = s.list === undefined ? undefined : literals.get(s.list);
    writtenMissing ??= cx.root.has('Missing');
    if (!writtenMissing && !l?.has('Missing')) return undefined;
    if (
      !l ||
      !literalList(cx, l) ||
      l.ops.some(
        (x) =>
          !isAbsentSymbol(x) && !isNumber(x) && !isLibraryConstant(x, 'NaN')
      )
    )
      decline(e, 'an ordering with unresolved `Missing` positions');
    if (!l.ops.some(isAbsentSymbol)) return undefined;
    return cx.list(
      e,
      l.ops.map((x) => integer(isAbsentSymbol(x) ? 1 : 0))
    );
  };

  const ordered = (
    e: Fn,
    s: Source,
    keys: ((x: V) => V)[],
    missing = missingPositions(e, s)
  ): V => {
    // Computing one column at a time is observable for an effectful key.
    const effects = b.changes();
    const mask = missing === undefined ? undefined : listSource(missing);
    const columns = keys.map((key) => {
      const read = (x: V, k: V) =>
        mask === undefined
          ? key(x)
          : when(
              e,
              'Equal',
              mask.at(k),
              integer(1),
              () => b.constant(NaN, 'real'),
              () => key(x)
            );
      return over(e, s, '', read, false, e);
    });
    if (b.changes() > effects) decline(e, 'a `By` key with an effect');
    if (missing !== undefined) columns.unshift(missing);
    if (columns.length === 1) return keyOrder(e, s, columns[0]);
    const i = b.newValue(scalarType('integer'));
    const j = b.newValue(scalarType('integer'));
    const compare = (k: number): V => {
      if (k === columns.length) return integer(0);
      const column = listSource(columns[k]);
      const x = column.at(i);
      const y = column.at(j);
      const greaterOrEqual = () =>
        cx.branch(
          e,
          precedes(e, y, x),
          () => integer(1),
          () => compare(k + 1),
          true
        )!;
      return cx.branch(
        e,
        precedes(e, x, y),
        () => integer(-1),
        greaterOrEqual,
        true
      )!;
    };
    const [order] = cx.region(
      'sortby',
      [s.length],
      [i, j],
      () => [compare(0)],
      e
    );
    const indices = listSource(order);
    if (e.operator === 'Ordering')
      return over(
        e,
        indices,
        '',
        (k) => int(e, 'Add', k, integer(1)),
        false,
        e
      );
    return reindexed(e, s, s.length, indices.at);
  };

  /** `Sort(L, f)`. Of a function of one parameter, a sort key: the
   *  elements of `L` in the order of `Ordering(Map(f, L))`, the
   *  interpreter's sort by the keys, computed once per element in order
   *  (NaN last, stable); a key that is not a real number declines. Of a
   *  function of two parameters, a comparator: the region `sortby`, which
   *  sorts the indices with `Array.prototype.sort` as the interpreter does
   *  (`sortedIndicesWalk()`), by -1 where the comparator gives `True` or a
   *  negative number, 0 for 0 or NaN, 1 otherwise, NaN elements last
   *  whatever the comparator. The elements can also be strings or numeric tuples.
   *  A comparator with an effect declines. */
  const sortBy = (e: Fn): V => {
    const g = e.ops[1];
    // The interpreter sorts by a key when the value of `g` requires one
    // argument, and calls `g(a, b)` as a comparator otherwise
    // (`sortedIndicesWalk()`): a user function by the required parameters
    // of its literal (`(a, b = 0) ↦ …` is a key), a library operator by its
    // signature (`Floor`, whose second
    // parameter is optional, is a comparator there).
    if (isSymbol(g) && rowOfHead(cx.rows, g.symbol)?.arity === 'variadic')
      decline(e, '`Sort` by a variadic operator');
    const {
      names: params,
      site: f,
      body,
    } = literalOf(
      e,
      g,
      callbackArity(g),
      '`Sort` by a function that is not a literal of one or two parameters of distinct names'
    );
    const s = source(e.ops[0]);
    const at = (order: V) => (k: V) =>
      b.op('elem', [order, k], elementType(type(order)));
    if (params.length === 1) {
      if (cx.can.fullRuntime && s.list !== undefined && literals.has(s.list)) {
        const missing = missingPositions(e, s);
        if (missing !== undefined) {
          const key = (x: V) => {
            const v = applied(params, [x], body);
            if (!real(v))
              decline(e, '`Sort` by a key that is not a real number');
            return v;
          };
          return ordered(e, s, [key], missing);
        }
      }
      const keys = over(e, s, params[0], f.ops[0], false, f);
      const t = type(keys);
      if (
        t.shape.length !== 1 ||
        cx.tuples.has(keys) ||
        !isSubLane(t.lane, 'real')
      )
        decline(e, '`Sort` by a key that is not a real number');
      return keyOrder(e, s, keys);
    }
    const [i, j] = [
      b.newValue(scalarType('integer')),
      b.newValue(scalarType('integer')),
    ];
    const sign = (c: V, then: () => V, otherwise: () => V) =>
      cx.branch(e, c, then, otherwise, true)!;
    const nan = (v: V) => cx.apply(e, op('isnan'), [v]);
    const effects = b.changes();
    const [order] = cx.region(
      'sortby',
      [s.length],
      [i, j],
      () =>
        cx.withFrame(true, (frame) => {
          const [x, y] = [s.at(i), s.at(j)];
          const tuple = cx.tuples.get(x) === 0;
          for (const v of [x, y])
            if (
              !(
                isSubLane(type(v).lane, 'real') ||
                (!tuple &&
                  type(v).lane === 'string' &&
                  isSubtype(e.op1.type.type, 'list<string>'))
              ) ||
              type(v).shape.length !== (tuple ? 1 : 0) ||
              (tuple && cx.tuples.get(v) !== 0)
            )
              decline(
                e,
                '`Sort` by a comparator of elements other than real numbers, strings or numeric tuples'
              );
          frame.names.set(params[0], { v: x, role: 'index' });
          frame.names.set(params[1], { v: y, role: 'index' });
          const compare = (): V => {
            const r = cx.scalar(body);
            if (type(r).lane === 'boolean')
              return sign(
                r,
                () => integer(-1),
                () => integer(1)
              );
            if (!isSubLane(type(r).lane, 'real'))
              decline(
                e,
                '`Sort` by a comparator that is not a boolean or a real number'
              );
            const above = () =>
              sign(
                cx.apply(e, 'Greater', [r, integer(0)]),
                () => integer(1),
                () => integer(0)
              );
            return sign(
              cx.apply(e, 'Less', [r, integer(0)]),
              () => integer(-1),
              above
            );
          };
          // A string or tuple is never itself NaN, even with a NaN coordinate,
          // and no value of the `bigint` mode is NaN.
          if (tuple || type(x).lane === 'string' || cx.can.numbers === 'bigint')
            return [compare()];
          return [
            sign(
              nan(x),
              () =>
                sign(
                  nan(y),
                  () => integer(0),
                  () => integer(1)
                ),
              () => sign(nan(y), () => integer(-1), compare)
            ),
          ];
        }),
      e
    );
    if (b.changes() > effects)
      decline(e, '`Sort` by a comparator with an effect');
    return reindexed(e, s, s.length, at(order));
  };

  /** The list of the first `n` elements of `it`, `Iterate(f, x0)`, for a
   *  run-time `n >= 0`: the region `iterate`, whose pass `k` from 0 binds
   *  the accumulator (`x0`, then the element before) and yields
   *  `f(k + 1, acc)`, or `f(acc)` when the value of `f` requires one
   *  argument (`iterateArgs()` of the library: a user function by its
   *  literal, a library operator by its signature). Real numbers only; an
   *  integer `x0` keeps the integer lane when `f` gives an integer of one.
   *  The interpreter's list is lazy and memoized, so an effect declines. */
  const iterated = (e: Fn, it: Fn, n: V): V => {
    if (cx.can.numbers === 'interval') decline(it, '`Iterate` on interval-js');
    if (it.nops > 2) decline(it, `\`Iterate\` of ${it.nops} operands`);
    const g = it.ops[0];
    const arity = callbackArity(g);
    const { names: params, body } = literalOf(
      it,
      g,
      arity,
      `\`Iterate\` of a function that is not a literal of ${arity} parameters of distinct names`
    );
    // With no initial value the accumulator of the first pass is
    // `Nothing`: a function of the index that does not name it (any
    // occurrence of the name, also one bound again inside) is a function
    // of the index alone.
    const names = (x: Expression): boolean =>
      isSymbol(x) ? x.symbol === params[1] : isFunction(x) && x.ops.some(names);
    if (it.nops !== 2 && (arity === 1 || names(body)))
      decline(
        it,
        '`Iterate` with no initial value of a function that reads it'
      );
    const effects = b.changes();
    const init = it.nops === 2 ? cx.scalar(it.ops[1]) : integer(0);
    if (!real(init))
      decline(
        it.ops[1],
        'an initial value of `Iterate` that is not a real number'
      );
    const out = scanned(e, it, n, init, (k, acc) =>
      cx.withFrame(true, (frame) => {
        if (arity === 2)
          frame.names.set(params[0], {
            v: cx.apply(e, 'Add', [k, integer(1)]),
            role: 'index',
          });
        frame.names.set(params[arity - 1], { v: acc, role: 'index' });
        return cx.scalar(body);
      })
    );
    if (b.changes() > effects)
      decline(
        it,
        '`Iterate` with an effect (the interpreter computes its elements lazily)'
      );
    return out;
  };

  /** `x` is the library's `Iterate`. */
  const isIterate = (x: Expression): x is Fn =>
    isFunction(x, 'Iterate') && cx.isLibrary(x);

  /** The elements of `Iterate(f, x0)` up to the integer index `i`, from 1
   *  (none for `i < 1`), which an `At` of `i` reads. */
  const iterateTo = (e: Fn, it: Fn, i: V): V => {
    if (type(i).lane !== 'integer' || type(i).shape.length > 0)
      decline(e, 'an index of `Iterate` that is not an integer');
    return iterated(e, it, int(e, 'Max', i, integer(0)));
  };

  /** `Take(Iterate(f, x0), m)` of an integer `m`: the first `m` elements.
   *  A negative constant `m` declines, and a negative `m` at run time
   *  throws (the interpreter leaves both unevaluated). */
  const iterateTake = (e: Fn): V => {
    return iterated(e, e.ops[0] as Fn, unboundedCount(e, count(e.ops[1])));
  };

  /** The count `m` of the first elements of an unbounded list (an
   *  `Iterate`, an endless list). A negative constant declines, and a
   *  negative count at run time throws (the interpreter leaves both
   *  unevaluated): the absent count, which in the bigint mode is the pole
   *  of an absent integer. */
  const unboundedCount = (e: Fn, m: V): V => {
    const c = cx.constant(m);
    if (c !== undefined && c < 0)
      decline(
        e,
        'a negative count of the elements of an unbounded list (the interpreter leaves it unevaluated)'
      );
    if (c !== undefined) return m;
    const negative = cx.apply(e, 'Less', [m, integer(0)]);
    return cx.can.numbers === 'bigint'
      ? cx.branch(
          e,
          negative,
          () => cx.apply(e, op('absent.int'), []),
          () => m,
          true
        )!
      : cx.apply(e, op('present.int'), [negative, m]);
  };

  /** An endless list: a `Range` whose end is `+oo` and whose step is a
   *  constant integer of at least 1, under any number of `Map` and `Filter`
   *  of a function of one parameter, of `Comprehension` of one clause
   *  `Element(k, S)` or `Element(k, S, condition)` (a `Filter` by the
   *  condition, then a `Map` of the body), and of `Drop` and `DropWhile`
   *  (the same list over the range from a later index, which a search
   *  finds once, where the list is lowered); or a local that holds one
   *  (`bindEndless()`). It has no length and is never a
   *  list of the code: `endlessRead()` reads it with a loop that stops.
   *  `base(j)` is the element of the range at the index `j`, from 0; the
   *  `stages` are the functions over it, from the range out. JavaScript,
   *  not the interval mode. */
  type Endless = {
    base: (j: V) => V;
    stages: {
      filter: boolean;
      /** A `Filter` that keeps the elements where the predicate fails. */
      negate?: boolean;
      names: string[];
      body: Expression;
      site: Expression;
    }[];
  };

  /** The `TakeWhile` operands of the operators of `WHOLE_READERS`
   *  (`readsWhole()`). */
  const readWhole = new WeakSet<Expression>();

  /** The endless lists that locals hold (`bindEndless()`), by the binding
   *  of the local, each with the names that its functions mention and what
   *  each was bound to at the declaration. */
  const endlessLocals = new WeakMap<
    Binding,
    { s: Endless; captures: [string, Binding | undefined, V | undefined][] }
  >();

  /** `x` is an endless list (`Endless`), by its form alone. */
  const isEndless = (x: Expression): boolean => {
    if (!cx.can.dynamicLists) return false;
    if (isSymbol(x)) {
      const binding = bindingOf(x.symbol);
      return binding !== undefined && endlessLocals.has(binding);
    }
    if (!isFunction(x) || !cx.isLibrary(x)) return false;
    if (x.operator === 'Map') return x.nops === 2 && isEndless(x.ops[1]);
    if (['Filter', 'Drop', 'DropWhile'].includes(x.operator))
      return x.nops === 2 && isEndless(x.ops[0]);
    if (x.operator === 'Comprehension') {
      const c = x.ops[1];
      return (
        x.nops === 2 &&
        isFunction(c, 'Element') &&
        (c.nops === 2 || c.nops === 3) &&
        isSymbol(c.ops[0]) &&
        isEndless(c.ops[1])
      );
    }
    if (x.operator !== 'Range' || x.nops < 2 || x.nops > 3) return false;
    const [lo, hi, step] = x.ops;
    // A start that is a constant infinity or NaN is no start.
    if (isNumber(lo) && !(lo.im === 0 && Number.isFinite(lo.re))) return false;
    return (
      isNumber(hi) &&
      hi.re === Infinity &&
      hi.im === 0 &&
      (step === undefined ||
        (isNumber(step) &&
          step.im === 0 &&
          Number.isSafeInteger(step.re) &&
          step.re >= 1))
    );
  };

  /** The endless list `x` (`isEndless()`); the start of its range is
   *  lowered here, and so is the search of a `Drop` or a `DropWhile`. */
  const endless = (x: Expression): Endless => {
    if (isSymbol(x)) {
      const local = endlessLocals.get(bindingOf(x.symbol)!)!;
      for (const [name, binding, v] of local.captures) {
        const now = bindingOf(name);
        if (now !== binding || now?.v !== v)
          decline(
            x,
            `the endless list \`${x.symbol}\` read where \`${name}\`, which its functions read, is another value`
          );
      }
      return local.s;
    }
    if (!isFunction(x)) decline(x, 'not an endless list');
    if (x.operator === 'Drop') {
      const s = endless(x.ops[0]);
      const n = unboundedCount(x, count(x.ops[1]));
      return endlessFrom(x, s, endlessSkip(x, s, n));
    }
    if (x.operator === 'DropWhile') {
      const s = endless(x.ops[0]);
      return endlessFrom(x, s, endlessIndex(x, failing(x, s), integer(0)));
    }
    if (x.operator === 'Range') {
      const start = cx.scalar(x.ops[0]);
      if (
        !real(start) ||
        (cx.can.numbers === 'bigint' && type(start).lane !== 'integer')
      )
        decline(
          x.ops[0],
          'an endless `Range` that does not start at a real number'
        );
      const step = x.nops === 3 ? x.ops[2].re : 1;
      return {
        base: (j) =>
          cx.apply(x, 'Add', [
            start,
            step === 1 ? j : cx.apply(x, 'Multiply', [j, integer(step)]),
          ]),
        stages: [],
      };
    }
    if (x.operator === 'Comprehension') {
      const c = x.ops[1] as Fn;
      const s = endless(c.ops[1]);
      const k = c.ops[0];
      if (!isSymbol(k)) decline(x, 'a comprehension over other than a name');
      const names = [k.symbol];
      return {
        ...s,
        stages: [
          ...s.stages,
          ...(c.nops === 3
            ? [{ filter: true, names, body: c.ops[2], site: c as Expression }]
            : []),
          { filter: false, names, body: x.ops[0], site: x as Expression },
        ],
      };
    }
    const filter = x.operator === 'Filter';
    const s = endless(x.ops[filter ? 0 : 1]);
    const { names, body, site } = literalOf(x, x.ops[filter ? 1 : 0], 1);
    return { ...s, stages: [...s.stages, { filter, names, body, site }] };
  };

  /** The endless list `s` over its range from the index `from`. */
  const endlessFrom = (e: Fn, s: Endless, from: V): Endless =>
    cx.constant(from) === 0
      ? s
      : { ...s, base: (j) => s.base(int(e, 'Add', j, from)) };

  /** The endless list `s` under a `Filter` that keeps the elements where
   *  the predicate of `e` (its second operand) fails: the first element of
   *  it is the first that a `TakeWhile` or a `DropWhile` does not take or
   *  drop. */
  const failing = (e: Fn, s: Endless): Endless => endlessWhere(e, s, true);

  /** The element of the endless list `s` that the index `j` of its range
   *  gives: the value of its `Map` functions, with no `Filter` applied. */
  const endlessElement = (e: Fn, s: Endless, j: V): V => {
    let x = s.base(j);
    for (const { filter, names, body } of s.stages)
      if (!filter) x = applied(names, [x], body);
    if (!real(x))
      decline(
        e,
        `\`${e.operator}\` of an endless list of other than real numbers`
      );
    return x;
  };

  /** Whether every `Filter` of the endless list `s` keeps the element that
   *  the index `j` of its range gives. The functions run in the order of
   *  the interpreter, each only where the `Filter` before it keeps the
   *  element, up to the one that decides. */
  const endlessKeeps = (e: Fn, s: Endless, j: V): V => {
    const kept = (i: number, x: V): V => {
      if (i === s.stages.length) return b.constant(true, 'boolean');
      const { filter, negate, names, body, site } = s.stages[i];
      const p = applied(names, [x], body);
      if (!filter) return kept(i + 1, p);
      if (type(p).lane !== 'boolean' || type(p).shape.length > 0)
        decline(site, 'a predicate that is not a boolean');
      const y = negate ? cx.apply(e, 'Not', [p]) : p;
      if (s.stages.slice(i + 1).every((t) => !t.filter)) return y;
      return cx.branch(
        e,
        y,
        () => kept(i + 1, x),
        () => b.constant(false, 'boolean'),
        true
      )!;
    };
    return kept(0, s.base(j));
  };

  /** The search, from the index `from`, of the first index of the range of
   *  the endless list `s` whose element every `Filter` of `s` keeps
   *  (`endlessKeeps()`): a loop with an exit over the 2^53 passes of a
   *  `Loop` with no count. Its values: such an element was found, and its
   *  index. */
  const endlessSearch = (e: Fn, s: Endless, from: V): [V, V] => {
    const [k, done, at] = [
      b.newValue(scalarType('integer')),
      b.newValue(scalarType('boolean')),
      b.newValue(scalarType('integer')),
    ];
    const body = b.region([k, done, at], () => [endlessKeeps(e, s, k), k]);
    const outs = [
      b.newValue(scalarType('boolean')),
      b.newValue(scalarType('integer')),
    ];
    b.emit({
      k: 'loop',
      outs,
      lo: from,
      hi: integer(2 ** 53 - 1),
      init: [b.constant(false, 'boolean'), from],
      body,
      exit: 0,
    });
    return [outs[0], outs[1]];
  };

  /** The index that `endlessSearch()` finds. */
  const endlessIndex = (e: Fn, s: Endless, from: V): V =>
    endlessSearch(e, s, from)[1];

  /** The endless list `s` under a `Filter` by the predicate of `e` (its
   *  second operand), or by the opposite of it. */
  const endlessWhere = (e: Fn, s: Endless, negate = false): Endless => {
    const { names, body, site } = literalOf(e, e.ops[1], 1);
    const stage = { filter: true, negate, names, body, site };
    return { ...s, stages: [...s.stages, stage] };
  };

  /** `IndexWhere(S, p)` of the endless list `s`: the position, from 1, of
   *  the first element that `p` holds for. With no `Filter`, its index in
   *  the range plus 1; with one, a loop over the elements kept, each found
   *  from the index after the one before, that stops at that element. */
  const endlessPosition = (e: Fn, s: Endless): V => {
    if (!s.stages.some((t) => t.filter))
      return int(
        e,
        'Add',
        endlessIndex(e, endlessWhere(e, s), integer(0)),
        integer(1)
      );
    const { names, body, site } = literalOf(e, e.ops[1], 1);
    const [k, done, last, n] = ['integer', 'boolean', 'integer', 'integer'].map(
      (lane) => b.newValue(scalarType(lane as 'integer' | 'boolean'))
    );
    const pass = b.region([k, done, last, n], () => {
      const at = endlessIndex(e, s, int(e, 'Add', last, integer(1)));
      const holds = applied(names, [endlessElement(e, s, at)], body);
      if (type(holds).lane !== 'boolean' || type(holds).shape.length > 0)
        decline(site, 'a predicate that is not a boolean');
      return [holds, at, k];
    });
    const outs = ['boolean', 'integer', 'integer'].map((lane) =>
      b.newValue(scalarType(lane as 'integer' | 'boolean'))
    );
    b.emit({
      k: 'loop',
      outs,
      lo: integer(1),
      hi: integer(2 ** 53 - 1),
      init: [b.constant(false, 'boolean'), integer(-1), integer(0)],
      body: pass,
      exit: 0,
    });
    return outs[2];
  };

  /** The first `n` elements of the endless list `s`, of a count `n` that
   *  is not negative. With no `Filter`, the elements at the indices below
   *  `n`; with one, the list of the indices of the elements kept, each
   *  found from the index after the one before (`scanned()`,
   *  `endlessIndex()`), then their elements. */
  const endlessFirst = (e: Fn, s: Endless, n: V): V => {
    if (!s.stages.some((t) => t.filter))
      return built(e, n, (k) => endlessElement(e, s, k));
    const found = listSource(
      scanned(e, e, n, integer(-1), (_k, last) =>
        endlessIndex(e, s, int(e, 'Add', last, integer(1)))
      )
    );
    return built(e, n, (k) => endlessElement(e, s, found.at(k)));
  };

  /** The index, in the range of the endless list `s`, of the element at
   *  the position `n` of `s`, from 1, and -1 for an `n` of 0 (the caller
   *  excludes a negative one). With no `Filter`, `n - 1`; with one, a loop
   *  of `n` passes that carries the index of the element kept last, each
   *  found from the index after the one before. A constant `n` of 1 is one
   *  search, with no loop around it. */
  const lastKept = (e: Fn, s: Endless, n: V): V => {
    if (!s.stages.some((t) => t.filter))
      return int(e, 'Subtract', n, integer(1));
    const c = cx.constant(n);
    if (c === 0) return integer(-1);
    if (c === 1) return endlessIndex(e, s, integer(0));
    const [k, at, found] = [0, 1, 2].map(() =>
      b.newValue(scalarType('integer'))
    );
    const body = b.region([k, at], () => [
      endlessIndex(e, s, int(e, 'Add', at, integer(1))),
    ]);
    b.emit({
      k: 'loop',
      outs: [found],
      lo: integer(1),
      hi: n,
      init: [integer(-1)],
      body,
    });
    return found;
  };

  /** The index of the range of the endless list `s` after its first `n`
   *  elements, of a count `n` that is not negative. */
  const endlessSkip = (e: Fn, s: Endless, n: V): V =>
    s.stages.some((t) => t.filter)
      ? int(e, 'Add', lastKept(e, s, n), integer(1))
      : n;

  /** `TakeWhile(S, p)` of the endless list `s`: its elements before the
   *  first that `p` fails for, a list of a length known at run time. The
   *  index of that element in the range is found first (`failing()`).
   *  With no `Filter`, the elements at the indices below it; with one,
   *  the indices below it of the elements kept, then their elements. */
  const endlessWhile = (e: Fn, s: Endless): V => {
    const end = endlessIndex(e, failing(e, s), integer(0));
    if (!s.stages.some((t) => t.filter))
      return built(e, end, (k) => endlessElement(e, s, k));
    const kept = listSource(
      over(
        e,
        { length: end, at: (k) => k },
        '',
        (_x, k) => endlessKeeps(e, s, k),
        true,
        e
      )
    );
    return built(e, kept.length, (k) => endlessElement(e, s, kept.at(k)));
  };

  /** `S[lo..hi]` of the endless list `s`, of integer bounds: the elements
   *  at the positions `lo` to `hi`, none when `hi < lo`. A constant `lo`
   *  below 1 declines, and one at run time throws (`unboundedCount()`; the
   *  interpreter gives NaN for the position 0 and leaves a negative one
   *  unevaluated). */
  const endlessSpan = (e: Fn, s: Endless, span: Fn): V => {
    const [lo, hi] = span.ops.slice(0, 2).map((x) => cx.scalar(x));
    if (type(lo).lane !== 'integer' || type(hi).lane !== 'integer')
      decline(e, 'a span of an endless list whose bounds are not integers');
    if ((cx.constant(lo) ?? 1) < 1)
      decline(e, 'an index below 1 of an endless list');
    const before = unboundedCount(e, int(e, 'Subtract', lo, integer(1)));
    const n = int(e, 'Max', int(e, 'Subtract', hi, before), integer(0));
    // No element is read from a span that is empty, so no search runs
    // before it: the list may hold fewer than `lo - 1` elements.
    const c = cx.constant(n);
    const skip = () => endlessSkip(e, s, before);
    const from =
      c === 0
        ? integer(0)
        : c !== undefined || !s.stages.some((t) => t.filter)
          ? skip()
          : cx.branch(
              e,
              cx.apply(e, 'Less', [integer(0), n]),
              skip,
              () => integer(0),
              true
            )!;
    return endlessFirst(e, endlessFrom(e, s, from), n);
  };

  /** The element of the endless list `s` at the integer index `i`, from 1:
   *  the element at the index of the range that `lastKept()` gives. An
   *  index below 1
   *  is the absent value (NaN; the interpreter gives NaN at 0 and leaves a
   *  negative index unevaluated); a constant one declines. */
  const endlessAt = (e: Fn, s: Endless, i: V): V => {
    if (type(i).lane !== 'integer' || type(i).shape.length > 0)
      decline(e, 'an index of an endless list that is not an integer');
    const c = cx.constant(i);
    if (c !== undefined && c < 1)
      decline(e, 'an index below 1 of an endless list');
    const element = () => endlessElement(e, s, lastKept(e, s, i));
    if (c !== undefined) return element();
    return cx.branch(
      e,
      cx.apply(e, 'Less', [integer(0), i]),
      element,
      () =>
        cx.can.numbers === 'bigint'
          ? cx.apply(e, op('absent.int'), [])
          : b.constant(NaN, 'real'),
      true
    )!;
  };

  /** Record the `TakeWhile` that `e` reads, also under a `Map` or a
   *  `Filter`, when `e` reads every element of its operand, in the
   *  interpreter too. The list of a `TakeWhile` of an endless list is built
   *  whole, by a search of its end that may not end; the interpreter
   *  applies the predicate to the elements read, so under any other reader
   *  (`Find`, `First`, a local) it can give a value where that search does
   *  not end. */
  const readsWhole = (e: Fn): void => {
    if (
      !WHOLE_READERS.has(e.operator) ||
      !(e.nops === 1 || (e.operator === 'Reduce' && e.nops > 1)) ||
      !cx.isLibrary(e)
    )
      return;
    let x = e.ops[0];
    while (
      isFunction(x) &&
      x.nops === 2 &&
      (x.operator === 'Map' || x.operator === 'Filter') &&
      cx.isLibrary(x)
    )
      x = x.ops[x.operator === 'Map' ? 1 : 0];
    if (isFunction(x, 'TakeWhile')) readWhole.add(x);
  };

  /** The value of `e` when it reads an endless list (`Endless`) up to an
   *  element that it can name; `undefined` when `e` does not. `Find(S, p)`
   *  is the first element that the predicate holds for, `IndexWhere(S, p)`
   *  its position, and `Any(S, p)` and `All(S, p)` are whether a search of
   *  an element that decides found one; `First(S)`,
   *  `Second(S)`, `Third(S)` and `At(S, i)` are the element at an index;
   *  `Take(S, m)` and `S[..m]` are the list of the first `m` elements
   *  (a negative constant `m` declines, and a negative `m` at run time
   *  throws: the interpreter leaves both unevaluated), `S[lo..hi]` the
   *  list of the elements at those positions, and `TakeWhile(S, p)` the
   *  list of the elements before the first that `p` fails for, where an
   *  operator that reads every element reads it (`readsWhole()`). The
   *  loop ends only at an element that decides, as the interpreter's. Every
   *  other read of an endless list declines where its `Range` is lowered,
   *  or where its local is read (`nameValue()` of `lower.ts`).
   *  The interpreter computes the elements lazily, so a function with an
   *  effect declines. */
  const endlessRead = (e: Fn): V | undefined => {
    if (!cx.isLibrary(e) || e.nops < 1 || !isEndless(e.ops[0]))
      return undefined;
    const h = e.operator;
    const list = e.ops[0];
    const span = e.ops[1];
    const nothing = (x: Expression) => isSymbol(x) && x.symbol === 'Nothing';
    const prefix =
      h === 'At' &&
      e.nops === 2 &&
      isFunction(span, '_IndexSpan') &&
      span.nops === 3 &&
      cx.isLibrary(span) &&
      nothing(span.ops[0]) &&
      !nothing(span.ops[1]) &&
      nothing(span.ops[2]);
    const position =
      e.nops === 1 ? { First: 1, Second: 2, Third: 3 }[h] : undefined;
    // An index that is a collection (a span, a list of indices) selects
    // several elements.
    const element =
      h === 'At' &&
      e.nops === 2 &&
      !isFunction(span, '_IndexSpan') &&
      span.type.matches('number');
    // `S[lo..hi]`: a `Range` of a stated step of 1. With no step, a
    // `Range` counts down where its end is below its start.
    const range =
      h === 'At' &&
      e.nops === 2 &&
      isFunction(span, 'Range') &&
      cx.isLibrary(span) &&
      span.nops === 3 &&
      isNumber(span.ops[2]) &&
      span.ops[2].re === 1 &&
      span.ops[2].im === 0;
    if (
      !(
        ['Find', 'IndexWhere', 'Any', 'All', 'Take', 'TakeWhile'].includes(h) &&
        e.nops === 2
      ) &&
      position === undefined &&
      !element &&
      !range &&
      !prefix
    )
      return undefined;
    if (h === 'TakeWhile' && !readWhole.has(e))
      decline(
        e,
        `a \`TakeWhile\` of an endless list that is not the operand of ${[...WHOLE_READERS].map((x) => `\`${x}\``).join(', ')} (the interpreter applies its predicate to the elements read)`
      );
    const effects = b.changes();
    const s = endless(list);
    let v: V;
    if (h === 'Find')
      v = endlessElement(e, s, endlessIndex(e, endlessWhere(e, s), integer(0)));
    else if (h === 'IndexWhere') v = endlessPosition(e, s);
    else if (h === 'Any')
      v = endlessSearch(e, endlessWhere(e, s), integer(0))[0];
    else if (h === 'All')
      v = cx.apply(e, 'Not', [endlessSearch(e, failing(e, s), integer(0))[0]]);
    else if (position !== undefined) v = endlessAt(e, s, integer(position));
    else if (element) v = endlessAt(e, s, cx.scalar(span));
    else if (range) v = endlessSpan(e, s, span as Fn);
    else if (h === 'TakeWhile') v = endlessWhile(e, s);
    else {
      const m = count(prefix ? (span as Fn).ops[1] : span);
      v = endlessFirst(e, s, unboundedCount(e, m));
    }
    if (b.changes() > effects)
      decline(
        e,
        `\`${h}\` of an endless list with an effect (the interpreter computes its elements lazily)`
      );
    return v;
  };

  /** Bind the local `name` of `frame` to the endless list `value`
   *  (`isEndless()`), which the block writes once, by this declaration.
   *  The list is lowered here (the start of its range, the search of a
   *  `Drop` or a `DropWhile`), and its functions at each read
   *  (`endlessRead()`), so a read declines where a name that they mention
   *  is bound to another value than here. A name that the function binds
   *  itself (its parameter, the index of a sum inside it) is not one of
   *  them. A free name with no binding yet
   *  (an input that the code has not read) is read here, so that it has
   *  one. Such a name is a scalar: a list
   *  can change in place. A function that calls a local function declines,
   *  since that one reads its own names at each call. */
  const bindEndless = (frame: Frame, name: string, value: Expression): void => {
    const effects = b.changes();
    const s = endless(value);
    if (b.changes() > effects)
      decline(
        value,
        'an endless list with an effect (the interpreter computes its elements lazily)'
      );
    const captures = new Map<string, [Binding | undefined, V | undefined]>();
    let free = new Set<string>();
    // The names that the function binds where the walk is: its parameter,
    // and the parameters, indices and locals of the forms inside it. Each
    // is bound again at every read.
    const bound: string[] = [];
    const scoped = (names: (string | undefined)[], f: () => void) => {
      const n = bound.length;
      bound.push(...names.filter((x) => x !== undefined));
      f();
      bound.length = n;
    };
    const record = (x: Expression & { symbol: string }): void => {
      let binding = bindingOf(x.symbol);
      if (binding === undefined && free.has(x.symbol)) {
        cx.value(x);
        binding = bindingOf(x.symbol);
      }
      if (
        binding !== undefined &&
        (type(binding.v).shape.length > 0 ||
          !['integer', 'real', 'complex', 'boolean', 'string'].includes(
            type(binding.v).lane
          ))
      )
        decline(
          value,
          `an endless list of a function that reads \`${x.symbol}\`, which is not a number, a boolean or a string`
        );
      captures.set(x.symbol, [binding, binding?.v]);
    };
    const visit = (x: Expression): void => {
      if (isSymbol(x)) return bound.includes(x.symbol) ? undefined : record(x);
      if (isDictionary(x)) return x.values.forEach(visit);
      if (!isFunction(x)) return;
      if (!bound.includes(x.operator) && bindingOf(x.operator) !== undefined)
        decline(value, 'an endless list of a function that calls a local');
      if (x.operator === 'Function') {
        // The default of an optional parameter is not in the scope of the
        // parameters.
        const parameters = x.ops.slice(1);
        for (const p of parameters)
          if (isFunction(p, 'Optional')) p.ops.slice(1).forEach(visit);
        return scoped(parameters.map(parameterName), () => visit(x.ops[0]));
      }
      if (x.operator === 'Block') {
        // A local of the block is bound after its declaration.
        const n = bound.length;
        for (const statement of x.ops) {
          const local = isFunction(statement, 'Declare') && statement.ops[0];
          if (local && isSymbol(local)) {
            (statement as Fn).ops.slice(1).forEach(visit);
            bound.push(local.symbol);
          } else visit(statement);
        }
        bound.length = n;
        return;
      }
      // The index of a `Limits` clause, and of an `Element` clause of a
      // comprehension, a loop, a sum or a product: bound in the body, and
      // in the condition of its clause and of the clauses after it, not in
      // its bounds. An `Element` anywhere else is a test.
      const index = (c: Expression): string | undefined =>
        (isFunction(c, 'Limits') ||
          (isFunction(c, 'Element') &&
            ['Comprehension', 'Loop', 'Sum', 'Product'].includes(
              x.operator
            ))) &&
        isSymbol(c.ops[0])
          ? c.ops[0].symbol
          : undefined;
      const clauses = x.ops.slice(1);
      const indices = clauses.map(index);
      if (indices.every((k) => k === undefined)) return x.ops.forEach(visit);
      scoped(indices, () => visit(x.ops[0]));
      clauses.forEach((c, j) => {
        if (indices[j] === undefined) return visit(c);
        const element = isFunction(c, 'Element');
        const [, ...rest] = (c as Fn).ops;
        rest.slice(0, element ? 1 : rest.length).forEach(visit);
        if (element)
          scoped(indices.slice(0, j + 1), () => rest.slice(1).forEach(visit));
      });
    };
    for (const stage of s.stages) {
      free = new Set(stage.body.unknowns);
      scoped(stage.names, () => visit(stage.body));
    }
    const binding: Binding = {
      v: b.op('nothing', [], { lane: 'nothing', shape: [] }),
      role: 'constant',
    };
    endlessLocals.set(binding, {
      s,
      captures: [...captures].map(([n, [bd, v]]) => [n, bd, v]),
    });
    frame.names.set(name, binding);
  };

  /** `binding` is the binding of a local that holds an endless list. */
  const isEndlessLocal = (binding: Binding): boolean =>
    endlessLocals.has(binding);

  /** The operands of `Mean` and of a variance, read the same way: the
   *  elements of each list and each scalar, their sum from 0 in order, and
   *  their count. */
  const meanParts = (e: Fn, items = e.ops.map((x) => source(x, true))) => {
    const sum = reduce(e, rowOfHead(cx.rows, 'Add')!, items, integer(0));
    if (type(sum).lane === 'complex')
      decline(e, `\`${e.operator}\` of complex numbers`);
    const n = items
      .map((x) => (typeof x === 'number' ? integer(1) : x.length))
      .reduce((a, c) => int(e, 'Add', a, c));
    return { items, sum, n };
  };

  const mean = (e: Fn, items?: (Source | V)[]): V => {
    const { sum, n } = meanParts(e, items);
    // The bigint mode: the checked exact division of integers (a mean that
    // is not an integer throws; of no element, the pole NaN).
    if (
      cx.can.numbers === 'bigint' &&
      type(sum).lane === 'integer' &&
      type(sum).shape.length === 0
    )
      return cx.apply(e, op('exactdiv.int'), [sum, n]);
    return cx.apply(e, 'Divide', [sum, n]);
  };

  /** `Variance`, `PopulationVariance`, `StandardDeviation` and
   *  `PopulationStandardDeviation` of the elements and the scalars of the
   *  operands, in two passes: the mean (as `Mean`), then the corrected sum
   *  `Σd² - (Σd)²/n` of the deviations `d` from it, at least 0, over
   *  `n - 1` (the sample) or `n`. The divisor of the sample is at least 0,
   *  so no element and one element are `0/0`, NaN, as the interpreter's; a
   *  NaN or an infinite element makes the mean or a deviation NaN, which
   *  `Max` keeps, as the interpreter's. */
  const variance = (e: Fn): V => {
    const h = e.operator;
    // A distribution is no list or number of the compiled code.
    if (e.ops.some((x) => !x.type.matches('collection<number> | number')))
      decline(e, `${h} of other than numbers and lists of numbers`);
    const add = rowOfHead(cx.rows, 'Add')!;
    const { items, sum, n } = meanParts(e);
    const divisor = h.startsWith('Population')
      ? n
      : int(e, 'Max', int(e, 'Subtract', n, integer(1)), integer(0));
    if (cx.constant(divisor) === 0) return b.constant(NaN, 'real');
    const mean = cx.apply(e, 'Divide', [sum, n]);
    // The corrected two-pass form: with `d = x - mean`, the sum of the
    // squares of the deviations is `Σd² - (Σd)²/n` for any `mean`, so the
    // rounding of the mean (data with a large common offset, constant data)
    // cancels; `Max(…, 0)` keeps a rounding (or an enclosure) from going
    // below 0. A square, not a product of two reads: the interval mode
    // encloses a square of a box that crosses 0 from 0.
    const deviation = (x: V) => cx.apply(e, 'Subtract', [x, mean]);
    const over = (f: (x: V) => V) =>
      items.map((x) =>
        typeof x === 'number'
          ? f(x)
          : { length: x.length, at: (k: V) => f(x.at(k)) }
      );
    const squares = reduce(
      e,
      add,
      over((x) => cx.apply(e, 'Power', [deviation(x), integer(2)])),
      integer(0)
    );
    const drift = reduce(e, add, over(deviation), integer(0));
    const centered = cx.apply(e, 'Subtract', [
      squares,
      cx.apply(e, 'Divide', [cx.apply(e, 'Power', [drift, integer(2)]), n]),
    ]);
    const v = cx.apply(e, 'Divide', [
      cx.apply(e, 'Max', [centered, integer(0)]),
      divisor,
    ]);
    return h.endsWith('Deviation') ? cx.apply(e, 'Sqrt', [v]) : v;
  };

  /** A univariate statistic reads one sample, in operand order. Reuse a
   *  single list, pack scalar arguments directly and concatenate mixed
   *  data as for ListJoin. Lower each operand once, including for Quartiles
   *  whose three kernels share the sample. */
  const sampleData = (e: Fn): V => {
    const values = e.ops.map((x) => cx.value(x)!);
    if (values.length === 1 && type(values[0]).shape.length > 0)
      return reals(e, values[0]);
    if (values.every((v) => type(v).shape.length === 0))
      return reals(e, cx.list(e, values));
    const parts = values.map((v) =>
      type(v).shape.length === 0 ? v : listSource(reals(e, v))
    );
    return reals(e, joined(e, parts));
  };

  const statistic = (e: Fn): V => {
    const h = e.operator;
    const ls = [sampleData(e)];
    const name = STATISTICS.get(h);
    if (name !== undefined) return cx.apply(e, op(name), ls);
    const [lower, upper] = ['quartile1', 'quartile3'].map((q) =>
      cx.apply(e, op(q), ls)
    );
    if (h === 'InterquartileRange')
      return cx.apply(e, 'Subtract', [upper, lower]);
    const v = cx.list(e, [lower, cx.apply(e, op('median'), ls), upper]);
    cx.tuples.set(v, 0);
    return v;
  };

  /** The integer of the count or index `x`: an integer, or a real rounded
   *  as the interpreter's `toInteger()` (`Math.round`; `count.round` at run
   *  time). */
  const rounded = (x: Expression): V => {
    const v = cx.scalar(x);
    if (type(v).lane === 'integer') return v;
    if (type(v).lane !== 'real')
      decline(x, 'a count that is not a real number');
    const c = cx.constant(v);
    if (c !== undefined && Number.isFinite(c)) return integer(Math.round(c));
    return cx.apply(x, op('count.round'), [v]);
  };

  /** `then()` where `x head y` holds, `otherwise()` elsewhere: chosen at
   *  compile time when `x` and `y` are constants. */
  const when = (
    e: Fn,
    head: 'Less' | 'LessEqual' | 'Equal',
    x: V,
    y: V,
    then: () => V,
    otherwise: () => V
  ): V => {
    const [p, q] = [cx.constant(x), cx.constant(y)];
    if (p !== undefined && q !== undefined)
      return (head === 'Less' ? p < q : head === 'LessEqual' ? p <= q : p === q)
        ? then()
        : otherwise();
    return cx.branch(e, cx.apply(e, head, [x, y]), then, otherwise, true)!;
  };

  /** The function literal of `n` parameters of distinct names that `g` is
   *  (a literal, a user function or a library operator of that arity,
   *  `operatorLiteral()`): its parameter names, its body and the literal. */
  const literalOf = (e: Fn, g: Expression, n: number, reason?: string) => {
    const f = operatorLiteral(g, cx.rows, n);
    const names = isFunction(f, 'Function')
      ? f.ops.slice(1).map(parameterName)
      : [];
    if (
      !isFunction(f, 'Function') ||
      names.length !== n ||
      names.includes(undefined) ||
      new Set(names).size !== n
    )
      decline(
        e,
        reason ??
          `\`${e.operator}\` of a function that is not a literal of ${n === 1 ? 'one parameter' : `${n} parameters of distinct names`}`
      );
    return { names: names as string[], body: f.ops[0], site: f };
  };

  /** The value of `body` with each name of `names` bound to the value of
   *  the same position in `values`. */
  const applied = (
    names: string[],
    values: V[],
    body: Expression,
    options?: { accumulator: number; whole?: boolean; expected?: Expected }
  ): V =>
    cx.withFrame(true, (frame) => {
      names.forEach((n, j) =>
        frame.names.set(n, {
          v: values[j],
          role: 'index',
          ...(j === options?.accumulator ? { accumulator: true } : {}),
        })
      );
      // `whole`: the value may be a list of lists of run-time length.
      return options?.whole
        ? cx.wholeRows(body)
        : cx.value(body, true, options?.expected)!;
    });

  /** The element of `s` at 0, lowered in a region that is not emitted
   *  (its type and its tuple mark). */
  const elementOf = (s: Source): V => {
    const before = b.mark();
    const r = b.region([], () => [s.at(integer(0))]);
    b.restore(before);
    return r.yields[0];
  };

  /** The flat list of numbers `l` as a source whose elements are real or
   *  integer scalars, not a tuple; `what` names the operator. */
  const numbers = (e: Fn, l: Expression): Source => {
    const s = source(l);
    const x = elementOf(s);
    if (type(x).shape.length > 0 || !isSubLane(type(x).lane, 'real'))
      decline(e, `\`${e.operator}\` of a list of other than real numbers`);
    return s;
  };

  /** The index from 0 of the index `x` (from 1, from the end when
   *  negative) of a list of `n` elements: a constant for constants (one
   *  that is 0, not an integer or out of range declines: the interpreter
   *  gives no list), `wix` at run time on JavaScript, which throws where
   *  the interpreter gives no list. */
  const position = (e: Fn, n: V, x: Expression): V => {
    const i = cx.scalar(x);
    if (!isSubLane(type(i).lane, 'real'))
      decline(x, 'an index that is not a number');
    const [m, c] = [cx.constant(n), cx.constant(i)];
    if (c !== undefined && (c === 0 || !Number.isInteger(c)))
      decline(
        e,
        `the index ${c} of \`${e.operator}\` (the interpreter gives no list)`
      );
    if (m !== undefined && c !== undefined) {
      const at = elementIndex(m, c);
      if (at === undefined)
        decline(
          e,
          `the index ${c} of \`${e.operator}\` of a list of ${m} elements (the interpreter leaves it unevaluated)`
        );
      return integer(at);
    }
    if (!cx.can.dynamicLists)
      decline(e, `\`${e.operator}\` at an index known at run time`);
    return cx.apply(e, op('wix'), [n, i]);
  };

  /** The indices from 0 of the elements of `s` where the predicate `g`
   *  holds (with `negate`, where it fails). The interpreter stops at the
   *  first element that decides, so a predicate with an effect declines. */
  const where = (e: Fn, s: Source, g: Expression, negate = false): V => {
    const { names, body, site } = literalOf(e, g, 1);
    const effects = b.changes();
    const kept = over(
      e,
      { length: s.length, at: (k) => k },
      '',
      (_x, k) => {
        const p = applied(names, [s.at(k)], body);
        if (type(p).lane !== 'boolean' || type(p).shape.length > 0)
          decline(site, 'a predicate that is not a boolean');
        return negate ? cx.apply(e, 'Not', [p]) : p;
      },
      true,
      site
    );
    if (b.changes() > effects)
      decline(
        e,
        `\`${e.operator}\` with an effect (the interpreter stops at the first element that decides)`
      );
    return kept;
  };

  /** The first element of the list `l`, read where it has one. */
  const head = (l: V): V => b.op('elem', [l, integer(0)], elementType(type(l)));

  /** `ArgMax(L)`, `ArgMin(L)` and, by a key `f` of one parameter,
   *  `ArgMax(L, f)`, `ArgMin(L, f)`, `MaxBy(L, f)` and `MinBy(L, f)` of the
   *  list `s`. The keys are computed once per element, in order, as the
   *  interpreter's `extremumBy()` does where it has a value; the index is
   *  the first one whose key equals the `Max` (the `Min`) of the keys: the
   *  interpreter keeps the first of equal keys. `ArgMax` is that index plus
   *  1, `MaxBy` the element there. Where the interpreter leaves the form
   *  unevaluated (no element, or a NaN key among two elements or more),
   *  `ArgMax` is 0 and `MaxBy` NaN: a NaN key is neither the `Max` nor
   *  below it, whatever the `Max` of the target gives for a NaN (GLSL's
   *  `max` does not give NaN). One element is the answer whatever its key,
   *  as the interpreter compares no key then. A key that is not a real
   *  number declines. */
  const extremum = (e: Fn, s: Source): V => {
    const h = e.operator;
    const [zero, one] = [integer(0), integer(1)];
    const n = s.length;
    const x = elementOf(s);
    let keys = s;
    if (e.nops === 2) {
      const { names, body, site } = literalOf(e, e.ops[1], 1);
      const ks = over(e, s, names[0], body, false, site);
      if (
        cx.tuples.has(ks) ||
        type(ks).shape.length !== 1 ||
        !isSubLane(type(ks).lane, 'real')
      )
        decline(e, `${h} by a key that is not a real number`);
      keys = listSource(ks);
    } else if (!real(x))
      decline(e, `${h} of a list of other than real numbers`);
    // The element that `MaxBy` and `MinBy` give: a real number, or a tuple
    // of real numbers (a point).
    const element = h === 'MaxBy' || h === 'MinBy';
    const point =
      cx.tuples.get(x) === 0 &&
      type(x).shape.length === 1 &&
      isSubLane(type(x).lane, 'real');
    if (element && !real(x) && !point)
      decline(e, `${h} of a list of other than real numbers or points`);
    const max = h === 'ArgMax' || h === 'MaxBy';
    const first = (): V => {
      const m = reduce(
        e,
        rowOfHead(cx.rows, max ? 'Max' : 'Min')!,
        [keys],
        b.constant(max ? -Infinity : Infinity, 'real'),
        undefined,
        true
      );
      // The least index whose key is `m`; the length when there is none,
      // -1 when a key is NaN.
      const indices: Source = {
        length: n,
        at: (k) => {
          const key = keys.at(k);
          const inside = cx.apply(e, 'Less', max ? [key, m] : [m, key]);
          return cx.branch(
            e,
            cx.apply(e, 'Equal', [key, m]),
            () => k,
            () =>
              cx.branch(
                e,
                inside,
                () => n,
                () => integer(-1),
                true
              )!,
            true
          )!;
        },
      };
      return reduce(e, rowOfHead(cx.rows, 'Min')!, [indices], n);
    };
    const i = when(e, 'Equal', n, one, () => zero, first);
    /** `then()` where `i` is an index of the list. */
    const found = (then: () => V, otherwise: () => V): V =>
      when(
        e,
        'LessEqual',
        zero,
        i,
        () => when(e, 'Less', i, n, then, otherwise),
        otherwise
      );
    if (!element)
      return found(
        () => int(e, 'Add', i, one),
        () => zero
      );
    // A point of NaN is the list of its coordinates, written out: a build
    // of them has no shape to join with the point of the other arm.
    const nan = b.constant(NaN, 'real');
    const d = type(x).shape[0];
    const v = found(
      () => s.at(i),
      () => {
        if (typeof d !== 'number') return nan;
        const coordinates = Array.from({ length: d }, () => nan);
        const absent = cx.list(e, coordinates);
        cx.tuples.set(absent, 0);
        return absent;
      }
    );
    if (point) cx.tuples.set(v, 0);
    return v;
  };

  /** The list of the elements of the flat list `s` (of numbers or
   *  booleans) and of the scalars `xs` after them (`Append`). */
  const appended = (e: Fn, s: Source, xs: V[]): V => {
    const n = s.length;
    const at = (k: V, j: number): V => {
      if (j === xs.length) return xs[j - 1];
      const end = int(e, 'Add', n, integer(j));
      return when(
        e,
        'Less',
        k,
        end,
        () => (j === 0 ? s.at(k) : xs[j - 1]),
        () => at(k, j + 1)
      );
    };
    return built(e, int(e, 'Add', n, integer(xs.length)), (k) => at(k, 0));
  };

  /** The list `s` as rows of `size` elements, the row `i` from the element
   *  `i·step`, `count` rows (`Chunk`, `Partition`). */
  const windows = (e: Fn, s: Source, count: V, size: number, step: V): V =>
    over(
      e,
      { length: count, at: (i) => i },
      '',
      (_x, i) => {
        const start = cx.apply(e, 'Multiply', [i, step]);
        return reindexed(e, s, integer(size), (j) => int(e, 'Add', start, j));
      },
      false,
      e
    );

  /** `x` is a list that the interpreter holds whole: an input, a literal
   *  `List`, or a name whose value is one (a `Range`, a `Map`, a local or
   *  a parameter can be a lazy list, which the interpreter leaves
   *  unevaluated past `maxCollectionSize` in `Chunk` and `Partition`). */
  const whole = (x: Expression): boolean => {
    if (literalList(cx, x)) return true;
    if (!isSymbol(x)) return false;
    const binding = bindingOf(x.symbol);
    if (binding !== undefined) return binding.role === 'input';
    return isFunction(x.value, 'List');
  };

  // One marked row supplies the element type. A literal [] is compatible
  // with it, but a list of two-element lists has no tuple mark.
  const pairLayout = (t: IRType): boolean =>
    cx.can.fullRuntime &&
    cx.wide === 'real' &&
    isRecord(t) &&
    !t.names &&
    !t.nominal &&
    !t.opaque &&
    !t.mayMiss &&
    t.fields !== undefined &&
    t.marks?.includes(1) === true &&
    t.fields.every(
      (f, k) =>
        f.lane === 'integer' &&
        !f.opaque &&
        !f.mayMiss &&
        ((t.marks?.[k] === 1 && f.shape.length === 2 && f.shape[1] === 2) ||
          (t.marks?.[k] === undefined &&
            f.shape.length === 1 &&
            f.shape[0] === 0))
    );

  // Check the record again at the read. Keep this view local to iteration
  // and At, so a matrix operation cannot take the pairs for numbers.
  const pairRows = (e: Expression, v: V): Rows | undefined => {
    const t = type(v);
    if (t.head !== 'List' || !pairLayout(t)) return undefined;
    return rowsOf(e, b.op('rows.record', [v], scalarType('rows')), 'pair');
  };

  /** Read each row of `g` as a build over its elements. */
  const rowsOf = (
    e: Expression,
    g: V,
    element: 'integer' | 'real' | 'pair'
  ): Rows => {
    const lane = element === 'pair' ? undefined : element;
    const get =
      element === 'pair'
        ? 'rows.get.pair'
        : element === 'integer'
          ? 'rows.get.int'
          : 'rows.get';
    const cell: IRType =
      lane === undefined ? { lane: 'integer', shape: [2] } : scalarType(lane);
    const built = (i: V, n: V): V => {
      const k = b.newValue(scalarType('integer'));
      const row = cx.region(
        'build',
        [n],
        [k],
        () => [b.op(get, [g, i, k], cell)],
        e
      )[0];
      if (element === 'pair') cx.tuples.set(row, 1);
      return row;
    };
    return {
      // A value whose rows have one length reads it (`rowWidths`).
      source: () => ({
        length:
          cx.rowCounts.get(g) ?? b.op('rows.count', [g], scalarType('integer')),
        at: (i) =>
          built(
            i,
            cx.rowWidths.get(g) ??
              b.op('rows.len', [g, i], scalarType('integer'))
          ),
      }),
      rows: () => g,
      lane,
      // Out of range the row is a build of no element, so `At`, `First`
      // and `Last` of it are NaN.
      row: (i) => {
        const k = b.op('rows.row', [g, i], scalarType('integer'));
        return {
          row: built(k, b.op('rows.rowlen', [g, k], scalarType('integer'))),
          length: b.op('rows.rowlen.nan', [g, k], scalarType('integer')),
        };
      },
    };
  };

  /** The rows of `e` (`README.md`, "Lists", the list operators, and "The
   *  rows lane"):
   *  - `Rows` for an input, a parameter or a value that the program makes
   *    of the lane `rows` (`rowsOf()`: `row(i)` is the row at the index `i`
   *    from 1 known at run time, and `length` the value of its `Length`,
   *    NaN where `i` is out of range), and for `Chunk(L, k)`,
   *    `Partition(L, n)` and `Partition(L, p)` of a predicate whose rows
   *    can have two lengths, which `source()` makes each where it is read
   *    and `rows()` makes the value of the lane `rows`, the result of the
   *    program only;
   *  - the list of lists of `Chunk` or `Partition` when every row has one
   *    length, and the `V` of any other function expression, which it
   *    lowers whole (`wholeRows()`);
   *  - `undefined` for a name that is not of the lane `rows`, for another
   *    expression, and in the interval mode. */
  const chunks = (e: Expression, expected?: Expected): V | Rows | undefined => {
    // An input or a parameter of the lane `rows` (a list of lists of two
    // lengths not stated, `rowsElementLane()`), or such a part of a tuple
    // input read part by part (`At(G, 2)`, `tupleParts()`): its rows, each
    // read where it is read, a build over the elements of the host's row.
    const part =
      isFunction(e, 'At') &&
      e.nops === 2 &&
      isSymbol(e.ops[0]) &&
      typeof e.ops[0].type.type === 'object' &&
      e.ops[0].type.type.kind === 'tuple';
    const lane = isSymbol(e) || part ? cx.rowsLaneOf(e) : undefined;
    if (lane !== undefined && cx.can.numbers !== 'interval') {
      const g = cx.wholeRows(e);
      if (type(g).lane !== 'rows') return undefined;
      return rowsOf(e, g, lane);
    }
    // Another expression, which can make a value of the lane `rows` (a
    // `Map` whose value for an element is a list of run-time length, a
    // call of a user function whose body is one, CE-1736): its value, read
    // whole, and its rows when it is of the lane. A `Range` stays a source
    // that makes no list (`source()`).
    if (
      cx.can.numbers !== 'interval' &&
      isFunction(e) &&
      !(isFunction(e, 'Range') && cx.isLibrary(e)) &&
      !(
        (e.operator === 'Chunk' || e.operator === 'Partition') &&
        e.nops === 2 &&
        cx.isLibrary(e)
      )
    ) {
      const g = cx.wholeRows(e, expected);
      if (type(g).lane !== 'rows') return g;
      const made = cx.rowsElements.get(g);
      if (made === undefined) return g;
      return rowsOf(e, g, made);
    }
    if (
      cx.can.numbers === 'interval' ||
      !isFunction(e) ||
      (e.operator !== 'Chunk' && e.operator !== 'Partition') ||
      e.nops !== 2 ||
      !cx.isLibrary(e)
    )
      return undefined;
    const h = e.operator;
    const [x, k] = e.ops;
    // The list as `source()` reads it, and its value when it is not a
    // `Range`.
    const effects = b.changes();
    const range = isFunction(x, 'Range') && cx.isLibrary(x);
    const l = range ? undefined : cx.value(x)!;
    if (l !== undefined && cx.tuples.get(l) === 0)
      decline(x, 'a tuple where a list is read');
    if (l !== undefined && type(l).shape.length === 0)
      decline(x, 'a scalar where a list is required');
    const s = l === undefined ? source(x) : listSource(l);
    // The interpreter's list is lazy: it reads the elements it needs only.
    if (b.changes() > effects) decline(e, `${h} of a list with an effect`);
    const n = s.length;
    const predicate = h === 'Partition' && !k.type.matches('number');
    const c = predicate ? undefined : count(k);
    if (c !== undefined) {
      const [m, q] = [cx.constant(n), cx.constant(c)];
      // The interpreter leaves a count below 1 unevaluated, and a count of
      // `Chunk` above `MAX_CHUNK_COUNT`.
      if (q !== undefined && q < 1) decline(e, `${h} of a count below 1`);
      if (h === 'Chunk' && q !== undefined && q > MAX_CHUNK_COUNT)
        decline(e, `\`Chunk\` of a count above ${MAX_CHUNK_COUNT}`);
      // Rows of one length: a list of lists.
      if (m !== undefined && q !== undefined) {
        const size = h === 'Chunk' ? Math.ceil(m / q) : q;
        const rows = h === 'Chunk' ? q : Math.ceil(m / q);
        if (size * rows === m && size !== 0)
          return windows(e, s, integer(rows), size, integer(size));
      }
    }
    // Rows that can have different lengths, of numbers or booleans.
    if (l === undefined || !whole(x))
      decline(
        e,
        `${h} of a computed list (the interpreter leaves it unevaluated past maxCollectionSize)`
      );
    const y = elementOf(s);
    if (
      type(y).shape.length > 0 ||
      !(isSubLane(type(y).lane, 'real') || type(y).lane === 'boolean')
    )
      decline(e, `${h} of a list of other than numbers or booleans`);
    const zero = integer(0);
    const times = (p: V, q: V): V => {
      const [a, z] = [cx.constant(p), cx.constant(q)];
      return a !== undefined && z !== undefined
        ? integer(a * z)
        : cx.apply(e, 'Multiply', [p, q]);
    };
    if (c === undefined) {
      // The two groups: the elements where `p` holds, then the others.
      const groups = [false, true].map((negate) => {
        const ks = listSource(where(e, s, k, negate));
        return reindexed(e, s, ks.length, (j) => ks.at(j));
      });
      // The interpreter reads the length of the groups, and a group by
      // `At` (`groups`), but leaves `Map` and the other operators that read
      // each group unevaluated: they decline.
      return {
        source: () => ({
          length: integer(2),
          at: () =>
            decline(
              e,
              'a group of `Partition` by a predicate read one by one (the interpreter leaves `Map` of the groups unevaluated)'
            ),
        }),
        rows: () => cx.apply(e, op('rows.pair'), groups),
        groups,
      };
    }
    return {
      // A count known at run time is checked where it is read, as the
      // helpers check it (`rows.chunks`, `rows.size`).
      source: () => {
        const q =
          cx.constant(c) !== undefined
            ? c
            : cx.apply(e, op(h === 'Chunk' ? 'rows.chunks' : 'rows.size'), [c]);
        const [a, z] = [cx.constant(n), cx.constant(q)];
        const ceil = (): V =>
          a !== undefined && z !== undefined
            ? integer(Math.ceil(a / z))
            : cx.can.numbers === 'bigint'
              ? cx.apply(e, 'Negate', [
                  floorDiv(e, cx.apply(e, 'Negate', [n]), q),
                ])
              : cx.apply(e, 'Ceil', [cx.apply(e, 'Divide', [n, q])]);
        // `Chunk`: `q` rows of `⌈n/q⌉` elements, the last ones shorter or
        // empty; `Partition`: `⌈n/q⌉` rows of `q` elements, the last one
        // shorter.
        const size = h === 'Chunk' ? ceil() : q;
        return {
          length: h === 'Chunk' ? q : ceil(),
          at: (i) => {
            const start = times(i, size);
            const rest = int(e, 'Subtract', n, start);
            const length =
              h === 'Chunk'
                ? int(e, 'Max', zero, int(e, 'Min', size, rest))
                : int(e, 'Min', size, rest);
            return reindexed(e, s, length, (j) => int(e, 'Add', start, j));
          },
        };
      },
      rows: () =>
        cx.apply(e, op(h === 'Chunk' ? 'rows.chunk' : 'rows.partition'), [
          l,
          c,
        ]),
    };
  };

  /** A run of passes over the first `n` indices from `x0` (the region
   *  `iterate`): the element `k` is `step(k, acc)`, `acc` the element
   *  before, or `x0` at the first pass. Real numbers only; an integer `x0`
   *  keeps the integer lane when every step gives an integer (a trial
   *  lowering, not emitted). The region belongs to the consuming call
   *  `e`, while a bad step is diagnosed at `site` (Scan or Iterate). */
  const scanned = (
    e: Fn,
    site: Fn,
    n: V,
    x0: V,
    step: (k: V, acc: V) => V
  ): V => {
    const pass = (lane: Lane): [V[], () => V[]] => {
      const [k, acc] = [
        b.newValue(scalarType('integer')),
        b.newValue(scalarType(lane)),
      ];
      const yields = () => {
        const y = step(k, acc);
        if (!real(y))
          decline(
            site,
            `\`${site.operator}\` of a function whose value is not a real number`
          );
        return [y];
      };
      return [[k, acc], yields];
    };
    let lane = type(x0).lane;
    if (lane === 'integer') {
      const before = b.mark();
      const [ps, yields] = pass(lane);
      const r = b.region(ps, yields);
      b.restore(before);
      if (type(r.yields[0]).lane !== 'integer') lane = 'real';
    }
    const [ps, yields] = pass(lane);
    const [out] = cx.region('iterate', [n, x0], ps, yields, e);
    if (lane === 'integer' && type(out).lane !== 'integer')
      decline(site, 'an accumulator that changes lane');
    return out;
  };

  /** `Reduce(L, f, init)` of a function `f` of two parameters (a literal
   *  or a user function): the left fold from `init`, `f(acc, x)` for each
   *  element `x` in order, as the interpreter's. With no `init` the first
   *  element is the seed and the fold runs over the rest; of an empty list
   *  the interpreter gives no value, so the compiled code throws (`wix`).
   *  The accumulator is a real
   *  number, a Boolean, or a flat list of reals, integers or Booleans, or a
   *  tuple of scalars. On JavaScript a seeded fold can also carry a sum.
   *  An integer `init` keeps the integer lane when every step gives an integer.
   *
   *  A list or tuple accumulator is a carried value of the loop, as the
   *  list local written whole of a `Loop` (`wholeLocal()`): of the length
   *  of `init` when that is stated and every step keeps it, else of a
   *  run-time length, carried as its length and then the list
   *  (`README.md`, "Lists"). `List()` has no type, so its lane is the
   *  body's. */
  const reduceBy = (e: Fn): V => {
    if (cx.can.numbers === 'interval')
      decline(e, '`Reduce` by a function on interval-js');
    const { names, body, site } = literalOf(e, e.ops[1], 2);
    const effects = b.changes();
    const seedless = e.nops === 2;
    // A seedless reduction still requires a homogeneous source.
    const s = source(seedless ? e.ops[0] : cx.listOperand(e.ops[0]));
    const seed = e.ops[2];
    const empty = !seedless && isFunction(seed, 'List') && seed.nops === 0;
    const init = seedless
      ? s.at(position(e, s.length, e.engine.One))
      : empty
        ? undefined
        : cx.wholeRows(cx.can.sumValues ? cx.moved(seed) : seed);
    if (b.changes() > effects)
      decline(e, '`Reduce` of a list or an initial value with an effect');
    // Appending one independent choice per iteration to an empty seed
    // is a build. The accumulator is never read except as the prefix,
    // so this preserves order without copying that prefix on every step.
    if (empty && cx.can.fullRuntime && cx.isLibrary(seed)) {
      const step =
        isFunction(body, 'Block') && cx.isLibrary(body) && body.nops === 1
          ? body.ops[0]
          : body;
      if (
        isFunction(step, 'Join') &&
        cx.isLibrary(step) &&
        step.nops === 2 &&
        isSymbol(step.ops[0]) &&
        step.ops[0].symbol === names[0] &&
        isFunction(step.ops[1], 'List') &&
        cx.isLibrary(step.ops[1]) &&
        step.ops[1].nops === 1
      ) {
        const item = step.ops[1].ops[0];
        if (
          isFunction(item, 'If') &&
          cx.isLibrary(item) &&
          item.isPure === true &&
          !item.symbols.includes(names[0]) &&
          item.ops.some((op) => isFunction(op, 'List'))
        ) {
          const before = unrolled;
          const result = cx.attempt(
            () =>
              over(
                e,
                s,
                names[1],
                () => cx.value(cx.moved(item))!,
                false,
                body
              ),
            (r) => type(r.yields[0]).lane === 'sum',
            () => (unrolled = before)
          );
          if (result !== undefined) return result;
        }
      }
    }
    if (init !== undefined && type(init).lane === 'rows')
      return reduceRows(e, names, body, s, init, effects);
    if (cx.can.sumValues && !seedless && init !== undefined) {
      const t = type(init);
      // canonicalFoldCombiner infers the bare binding from the seed and
      // the step. The signature leaves it unknown and the final result
      // can exclude the seed. A sum seed already supplies a layout, but
      // its static proof need not hold on later iterations.
      const param = site.ops[1];
      const carried =
        t.lane === 'sum' && t.shape.length === 0
          ? {
              lane: 'sum' as const,
              shape: [],
              arms: t.arms!.map((arm) => looseRecord(arm, false)),
            }
          : isSymbol(param)
            ? foldSum(param.type.type)
            : undefined;
      if (carried && isSubType(t, carried, cx.constant))
        return reduceValue(e, names, body, s, init, effects, false, carried);
    }
    if (
      init !== undefined &&
      type(init).lane === 'record' &&
      type(init).shape.length === 0 &&
      cx.can.numbers !== 'bigint'
    )
      return reduceValue(e, names, body, s, init, effects, seedless);
    // From `List()` to a list of lists (CE-1736): the accumulator is of the
    // lane `rows` from no row, its lane of elements the body's. A body that
    // declines there takes the path of a flat list, in an attempt
    // (`cx.attempt()`): a decline after a user function began to be lowered
    // is the program's, and a widening lowers the program again.
    if (empty && cx.can.fullRuntime && e.type.matches('list<list<number>>')) {
      const v = cx.attempt(
        () => reduceRows(e, names, body, s, rowsList(e, []), effects),
        () => true,
        () => {}
      );
      if (v !== undefined) return v;
    }
    // An empty seed gives no element type. The next call receives the
    // result of this one, so its accumulator parameter supplies context
    // for literals in the step. The loop still checks the resulting lane.
    const signature =
      empty && cx.can.fullRuntime && isFunction(site.ops[1], 'Typed')
        ? site.type.type
        : undefined;
    const arg =
      typeof signature === 'object' && signature.kind === 'signature'
        ? signature.args?.[0]?.type
        : undefined;
    // CE has already checked the alias definition. Prove the two
    // conversions the loop needs, without unfolding a recursive type.
    const stack =
      typeof arg === 'object' && arg.kind === 'list' && !arg.dimensions
        ? arg
        : undefined;
    const cell = stack?.elements;
    const expected: Expected | undefined =
      stack &&
      typeof cell === 'object' &&
      cell.kind === 'reference' &&
      cell.alias &&
      isSubtype(stack, cell) &&
      isSubtype(seed.type.type, stack)
        ? { kind: 'held-list', elements: cell }
        : arg;
    const held: IRType | undefined =
      typeof expected === 'object' && expected.kind === 'held-list'
        ? { lane: 'held', shape: [], proven: expected.elements }
        : undefined;
    const it = init === undefined ? undefined : type(init);
    const tuple = init !== undefined && cx.tuples.get(init) === 0;
    const kind: 'scalar' | 'list' =
      it === undefined || it.shape.length === 1 ? 'list' : 'scalar';
    if (
      it !== undefined &&
      (it.shape.length > 1 ||
        cx.tuples.get(init!) === 1 ||
        !(isSubLane(it.lane, 'real') || it.lane === 'boolean'))
    )
      decline(
        e,
        '`Reduce` from a value that is not a real number, a Boolean, or a flat list or tuple of them'
      );
    const fits = (lane: Lane, l: Lane) =>
      lane === 'boolean' ? l === 'boolean' : isSubLane(l, lane);

    /** The loop over the accumulator of the lane `lane`; `fixed`: a list
     *  of the length `n` of `init`, carried alone. A step that does not
     *  keep the lane or the length throws `Mismatch`. */
    class Mismatch extends Error {
      constructor(
        readonly why: string,
        readonly lane?: Lane
      ) {
        super(why);
      }
    }
    const pass = (lane: Lane, fixed: number | undefined) => {
      const k = b.newValue(scalarType('integer'));
      const n =
        kind === 'list' && fixed === undefined
          ? b.newValue(scalarType('integer'))
          : undefined;
      const shape =
        kind === 'scalar' ? [] : fixed !== undefined ? [fixed] : [{ v: n! }];
      const acc = b.newValue(
        lane === 'held' ? withShape(held!, shape) : { lane, shape }
      );
      if (tuple) cx.tuples.set(acc, 0);
      const params = n === undefined ? [acc] : [n, acc];
      const region = b.region([k, ...params], () => {
        const y = applied(names, [acc, s.at(k)], body, {
          accumulator: 0,
          expected: lane === 'held' ? expected : arg,
        });
        const t = type(y);
        if (
          t.shape.length !== shape.length ||
          (cx.tuples.get(y) === 0) !== tuple
        )
          throw new Mismatch(
            `\`${e.operator}\` by a function whose value is not of the accumulator's kind`
          );
        if (lane === 'held' && (heldCell(t) !== cell || t.mayMiss))
          decline(e, 'a step that does not preserve the accumulator type');
        if (!fits(lane, t.lane)) throw new Mismatch('a lane', t.lane);
        if (fixed !== undefined && t.shape[0] !== fixed)
          throw new Mismatch('a length');
        if (n === undefined) return [y];
        const m = t.shape[0];
        // The carried length is a new value, which `cx.rowLengths` does not
        // name: a row that can be absent would read as present.
        if (typeof m !== 'number' && cx.rowLengths.has(m.v))
          decline(e, 'a row at an index known at run time carried by a loop');
        return [typeof m === 'number' ? b.constant(m, 'integer') : m.v, y];
      });
      return { region, params };
    };
    /** `pass`, on the real lane when an integer one gives reals. */
    const settle = (lane0: Lane, fixed: number | undefined) => {
      const before = b.mark();
      let lane = lane0;
      if (lane === 'integer') {
        try {
          pass(lane, fixed);
        } catch (m) {
          if (!(m instanceof Mismatch) || m.lane !== 'real') throw m;
          if (held && !isSubtype('real', cell!)) throw m;
          lane = 'real';
        } finally {
          b.restore(before);
        }
      }
      return { lane, ...pass(lane, fixed) };
    };
    const tryAll = (): ReturnType<typeof settle> & { fixed?: number } => {
      const n0 = it?.shape[0];
      const fixed = typeof n0 === 'number' && n0 > 0 ? n0 : undefined;
      // Keep a flat step's more precise lane when it fits the alias.
      // `settle` checks again if the integer trial widens to real.
      const lanes: Lane[] = it
        ? [it.lane]
        : (['integer', 'boolean'] as const).filter(
            (lane) => !held || isSubtype(lane, cell!)
          );
      if (held) lanes.push('held');
      // A fixed length first; a step that declines or changes it is
      // retried at a run-time length.
      const tries = lanes.flatMap((lane) =>
        (fixed !== undefined && !tuple ? [fixed, undefined] : [fixed]).map(
          (f) => [lane, f] as const
        )
      );
      let last: unknown;
      for (const [i, [lane, f]] of tries.entries()) {
        const before = b.mark();
        try {
          return { ...settle(lane, f), fixed: f };
        } catch (m) {
          b.restore(before);
          // `lowerWide()` lowers the program again, as in `trial()` of
          // `lower.ts`.
          if (
            !(m instanceof Mismatch || m instanceof Decline) ||
            m instanceof LowerAgain
          )
            throw m;
          last = m;
          if (i + 1 === tries.length) {
            if (m instanceof Decline && !empty) throw m;
            break;
          }
        }
      }
      const why = last instanceof Mismatch ? last.why : (last as Error).message;
      if (last instanceof Mismatch && last.why === 'a lane')
        decline(e, 'an accumulator that changes lane');
      if (last instanceof Mismatch && last.why === 'a length')
        decline(
          e,
          `\`${e.operator}\` by a function that changes the length of a tuple`
        );
      return decline(
        e,
        empty
          ? `\`${e.operator}\` from \`List()\`, whose element type the body does not fix: ${why}`
          : why
      );
    };
    const { lane, region, params, fixed } = tryAll();
    if (kind === 'list' && fixed === undefined && !cx.can.runtimeLengths)
      decline(
        e,
        `\`${e.operator}\` of a list of a run-time length (JavaScript only)`
      );
    const keepTuple = (from: V, to: V): V => {
      if (cx.tuples.get(from) === 0) cx.tuples.set(to, 0);
      return to;
    };
    const last = cx.apply(e, 'Subtract', [s.length, integer(1)]);
    // The initial value: an empty list is a build of no element.
    const start = (): V[] => {
      if (lane === 'held') {
        const n = integer(0);
        return [n, b.list([], withShape(held!, [{ v: n }]))];
      }
      if (init === undefined) {
        const k = b.newValue(scalarType('integer'));
        const zero = b.constant(lane === 'boolean' ? false : 0, lane);
        return [
          integer(0),
          cx.region('build', [integer(0)], [k], () => [zero], e)[0],
        ];
      }
      if (kind === 'scalar' || fixed !== undefined) return [init];
      const n = type(init).shape[0];
      if (typeof n !== 'number' && cx.rowLengths.has(n.v))
        decline(e, 'a row at an index known at run time carried by a loop');
      return [typeof n === 'number' ? integer(n) : n.v, init];
    };
    const outs: V[] = [];
    for (const v of params)
      outs.push(
        keepTuple(
          v,
          b.newValue(mapLengths(type(v), (n) => outs[params.indexOf(n)] ?? n))
        )
      );
    b.emit({
      k: 'loop',
      outs,
      lo: integer(seedless ? 1 : 0),
      hi: last,
      init: start(),
      body: region,
    });
    if (b.changes() > effects)
      decline(e, '`Reduce` by a function with an effect');
    const out = outs[outs.length - 1];
    if (foldListed(e, names[0], body, init, empty, region.yields))
      cx.listed.set(out, true);
    return out;
  };

  /** Whether the interpreter holds the value of the fold `e` (`reduceBy()`)
   *  as the `List` or the `Tuple` that the code makes of it (`Listed`;
   *  CE-2086). Its value is `init` for an empty list, else the value of the
   *  last step, the last of `yields`. So the value is listed when `init`
   *  (or the `List()` of `empty`) is listed and the step is: a step that is
   *  listed wherever its accumulator is (a `Tuple` literal of scalars), or a
   *  `ListJoin` of `List` literals and of the accumulator `acc` at most
   *  once, a flat list of scalars. The interpreter lists such a join, and
   *  the accumulator between the steps (`snapshotListJoin()` and
   *  `settledAccumulator()` of `collections.ts`), when the join adds at
   *  most `ce.maxCollectionSize` elements to its longest `List` operand
   *  (`joinedListCap()`; CE-3633). The accumulator is a `List` at each
   *  step, so a step that adds at most that many elements is listed,
   *  whatever the length of the accumulator. A step that adds more is not
   *  taken (the interpreter lists it while the accumulator is the longest
   *  operand). */
  const foldListed = (
    e: Fn,
    acc: string,
    body: Expression,
    init: V | undefined,
    empty: boolean,
    yields: readonly V[]
  ): boolean => {
    const y = yields[yields.length - 1];
    const t = type(y);
    if (t.lane === 'record' || t.shape.length !== 1) return false;
    if (!empty && (init === undefined || listedOf(cx, init) !== true))
      return false;
    if (fullyListed(listedOf(cx, y))) return true;
    if (cx.tuples.has(y)) return false;
    let step = body;
    while (isFunction(step, 'Block') && step.nops === 1) step = step.ops[0];
    if (!isFunction(step, 'ListJoin') || !cx.isLibrary(step)) return false;
    let uses = 0;
    let added = 0;
    for (const x of step.ops) {
      if (isSymbol(x) && x.symbol === acc) uses += 1;
      else if (isFunction(x, 'List') && cx.isLibrary(x)) added += x.nops;
      else return false;
    }
    if (uses > 1) return false;
    return added <= e.engine.maxCollectionSize;
  };

  /** `Reduce(L, f, init)` whose accumulator is a list of lists of run-time
   *  length (the lane `rows`, CE-1736): a loop that carries it, each step
   *  such a list. The lane of its elements is that of `init`, or real where
   *  a step from integers gives reals (a trial lowering, not emitted). */
  const reduceRows = (
    e: Fn,
    names: string[],
    body: Expression,
    s: Source,
    init: V,
    effects: number
  ): V => {
    const lane0 = cx.rowsElements.get(init);
    if (lane0 === undefined)
      decline(
        e,
        `\`${e.operator}\` from a list of lists of run-time length of no element lane`
      );
    const pass = (lane: 'integer' | 'real') => {
      const k = b.newValue(scalarType('integer'));
      const acc = b.newValue(scalarType('rows'));
      cx.rowsParams.add(acc);
      cx.rowsElements.set(acc, lane);
      let elements: 'integer' | 'real' | undefined;
      const region = b.region([k, acc], () => {
        const y = applied(names, [acc, s.at(k)], body, {
          accumulator: 0,
          whole: true,
        });
        elements = cx.rowsElements.get(y);
        if (type(y).lane !== 'rows' || elements === undefined)
          decline(
            e,
            `\`${e.operator}\` from a list of lists of run-time length by a function whose value is not one`
          );
        return [y];
      });
      return { region, elements: elements! };
    };
    let lane = lane0;
    if (lane === 'integer') {
      const before = b.mark();
      if (pass(lane).elements === 'real') lane = 'real';
      b.restore(before);
    }
    const { region, elements } = pass(lane);
    if (lane === 'integer' && elements !== 'integer')
      decline(e, 'an accumulator that changes lane');
    const out = b.newValue(scalarType('rows'));
    cx.rowsParams.add(out);
    cx.rowsElements.set(out, lane);
    b.emit({
      k: 'loop',
      outs: [out],
      lo: integer(0),
      hi: cx.apply(e, 'Subtract', [s.length, integer(1)]),
      init: [init],
      body: region,
    });
    if (b.changes() > effects)
      decline(e, '`Reduce` by a function with an effect');
    return out;
  };

  /** A single carried value, either a sum or a record. A record uses
   *  the layout of a local written whole, with lengths carried by the
   *  list fields (CE-1919). The step must preserve the chosen layout. */
  const reduceValue = (
    e: Fn,
    names: string[],
    body: Expression,
    s: Source,
    init: V,
    effects: number,
    seedless: boolean,
    carried: IRType = looseRecord(type(init), false) as IRType
  ): V => {
    const k = b.newValue(scalarType('integer'));
    const acc = b.newValue(carried);
    const region = b.region([k, acc], () => {
      const step = carried.lane === 'sum' ? cx.moved(body) : body;
      const y = applied(names, [acc, s.at(k)], step, {
        accumulator: 0,
        whole: true,
      });
      if (!isSubType(type(y), carried, cx.constant))
        decline(
          e,
          carried.lane === 'sum'
            ? 'a fold step outside the accumulator alternatives'
            : `\`${e.operator}\` from a record by a function whose value is not a record of its type`,
          typeMismatch(typeToString(carried, -1), typeToString(type(y), -1))
        );
      return [y];
    });
    const out = b.newValue(carried);
    b.emit({
      k: 'loop',
      outs: [out],
      // Without a seed, `init` is the first element: the steps start at
      // the second.
      lo: integer(seedless ? 1 : 0),
      hi: cx.apply(e, 'Subtract', [s.length, integer(1)]),
      init: [init],
      body: region,
    });
    if (b.changes() > effects)
      decline(e, '`Reduce` by a function with an effect');
    return out;
  };

  /** `StartsWith`, `EndsWith` and `ContainsSequence` of two lists of real
   *  numbers: a test of each element of the needle against the element of
   *  the list at an offset (`same()`: equal, or both NaN), at the offset 0,
   *  `n - m`, or each offset from 0 to `n - m`. The interpreter compares
   *  exact values, so the operands are those of `search()`. */
  const sequence = (e: Fn): V => {
    const [l, p] = e.ops;
    checkSearchLiterals(e, [l, p]);
    const integers =
      l.type.matches('list<integer>') && p.type.matches('list<integer>');
    if (!integers && !(doubles(l) && doubles(p))) declineSearch(e);
    const effects = b.changes();
    const [s, t] = [numbers(e, l), numbers(e, p)];
    if (b.changes() > effects)
      decline(e, `\`${e.operator}\` of a list with an effect`);
    const [n, m] = [s.length, t.length];
    const and = rowOfHead(cx.rows, 'And')!;
    // Every element of the needle is the element of the list at `o` after
    // it.
    const at = (o: V): V =>
      accumulate(
        e,
        and,
        b.constant(true, 'boolean'),
        integer(0),
        int(e, 'Subtract', m, integer(1)),
        (j) => same(e, s.at(int(e, 'Add', o, j)), t.at(j))
      );
    const no = () => b.constant(false, 'boolean');
    if (e.operator === 'StartsWith')
      return when(e, 'LessEqual', m, n, () => at(integer(0)), no);
    if (e.operator === 'EndsWith')
      return when(e, 'LessEqual', m, n, () => at(int(e, 'Subtract', n, m)), no);
    const offsets = int(
      e,
      'Max',
      int(e, 'Add', int(e, 'Subtract', n, m), integer(1)),
      integer(0)
    );
    const kept = over(
      e,
      { length: offsets, at: (o) => o },
      '',
      (o) => at(o),
      true,
      e
    );
    return cx.apply(e, 'Less', [integer(0), listSource(kept).length]);
  };

  /** The list operators of CE-1531 (`README.md`, "Lists", the list
   *  operators): `undefined` for another head. */
  const more = (e: Fn): V | undefined => {
    const h = e.operator;
    const [zero, one] = [integer(0), integer(1)];
    if (!MORE.has(h)) return undefined;
    if (h === 'Identity') return cx.value(e.ops[0])!;
    // The interval mode reads a list through enclosures, which the
    // compilation of these operators does not hold (an equality test, a
    // count or an index computed from elements): they decline there.
    if (cx.can.numbers === 'interval' && h !== 'ApplyWhole')
      decline(e, `${h} on interval-js`);
    if (h === 'Element') return search(e);
    if (h === 'StartsWith' || h === 'EndsWith' || h === 'ContainsSequence')
      return sequence(e);
    if (h === 'Linspace') {
      // `Linspace(b)` is `Linspace(1, b)`; the count is 50 by default.
      const real = (x: Expression) => {
        const v = cx.scalar(x);
        if (!isSubLane(type(v).lane, 'real'))
          decline(x, 'an operand of `Linspace` that is not a real number');
        return v;
      };
      const [a, z] =
        e.nops === 1 ? [one, real(e.ops[0])] : [real(e.ops[0]), real(e.ops[1])];
      let n = integer(50);
      if (e.nops === 3) {
        const c = real(e.ops[2]);
        const k = cx.constant(c);
        n =
          k !== undefined
            ? integer(Number.isFinite(k) ? Math.max(0, Math.floor(k)) : 50)
            : cx.apply(e, op('linspace.count'), [c]);
      }
      const d = int(e, 'Max', int(e, 'Subtract', n, one), one);
      return built(e, n, (k) => cx.apply(e, op('linspace'), [a, z, k, d]));
    }
    if (h === 'Tabulate') {
      // `Tabulate(f, n1, …, nd)`: the nested lists of `f(i1, …, id)` at
      // the indices from 1; a count below 1 is an empty list. A real count
      // is tested at run time (the interpreter's value is an error where it
      // is not an integer).
      if (e.nops < 2) decline(e, '`Tabulate` with no count');
      const { names, body } = literalOf(e, e.ops[0], e.nops - 1);
      const lengths = e.ops
        .slice(1)
        .map((x) => int(e, 'Max', count(x, true), zero));
      const effects = b.changes();
      const nest = (j: number, at: V[]): V =>
        j === lengths.length
          ? applied(
              names,
              at.map((k) => int(e, 'Add', k, one)),
              body
            )
          : over(
              e,
              { length: lengths[j], at: (k) => k },
              '',
              (_x, k) => nest(j + 1, [...at, k]),
              false,
              e
            );
      const v = nest(0, []);
      if (b.changes() > effects)
        decline(
          e,
          '`Tabulate` with an effect (the interpreter evaluates its elements lazily)'
        );
      return v;
    }
    if (h === 'ApplyWhole') {
      // The function applied to its arguments, each bound whole (no
      // element of a list is mapped over).
      const [g, ...args] = e.ops;
      if (isFunction(g, 'Function')) {
        const names = g.ops.slice(1).map((p) => (isSymbol(p) ? p.symbol : ''));
        if (names.length !== args.length || names.includes(''))
          decline(
            e,
            '`ApplyWhole` of a function literal that is not of one untyped parameter per argument'
          );
        const values = args.map((a) => cx.value(a)!);
        return applied(names, values, g.ops[0]);
      }
      if (isSymbol(g)) {
        const head = callbackHead(g);
        if (!userBinding(head) && isLibraryLowering(head, g.symbol))
          return cx.value(g.engine.function(g.symbol, args))!;
      }
      decline(
        e,
        '`ApplyWhole` of a value that is not a function literal or a library operator'
      );
    }
    if (h === 'Chunk' || (h === 'Partition' && e.nops === 2)) {
      const r = chunks(e)!;
      return typeof r === 'number' ? r : r.rows();
    }
    // `Append(a, r1, …)` of a list of lists of run-time length and flat
    // lists: the rows of `a`, then the rows `r1`, … (CE-1736).
    if (
      h === 'Append' &&
      e.nops >= 2 &&
      cx.can.fullRuntime &&
      e.ops[0].type.matches('list<list<number>>')
    ) {
      // The first operand is lowered in an attempt, discarded when it is
      // not of the lane, so that the other path lowers it once.
      const a = cx.attempt(
        () => {
          const v = cx.wholeRows(e.ops[0]);
          return type(v).lane === 'rows' && cx.rowsElements.has(v)
            ? v
            : undefined;
        },
        () => true,
        () => {}
      );
      if (a !== undefined) {
        const xs = e.ops.slice(1).map((x) => {
          const v = cx.value(x)!;
          if (type(v).shape.length !== 1 || cx.tuples.has(v))
            decline(
              x,
              'an element of `Append` of a list of lists of run-time length that is not a flat list of numbers'
            );
          return v;
        });
        return rowsJoined([a, rowsList(e, xs)]);
      }
    }
    // The operators of a list.
    const effects = b.changes();
    const byIndex = h === 'CountIf' || h === 'IndexWhere' || h === 'Find';
    const s =
      h === 'Append' ||
      h === 'DeleteAt' ||
      h === 'Insert' ||
      h === 'Slice' ||
      h === 'Partition' ||
      h === 'TakeWhile' ||
      h === 'DropWhile' ||
      h === 'FlatMap' ||
      h === 'Scan' ||
      byIndex ||
      h === 'Position' ||
      h === 'ArgMax' ||
      h === 'ArgMin' ||
      h === 'MaxBy' ||
      h === 'MinBy' ||
      h === 'RandomSample'
        ? source(byIndex ? cx.listOperand(e.ops[0]) : e.ops[0])
        : undefined;
    if (s === undefined) return undefined;
    // The interpreter's list is lazy: it reads the elements it needs only.
    if (b.changes() > effects) decline(e, `${h} of a list with an effect`);
    const n = s.length;
    const flat = () => {
      const x = elementOf(s);
      if (
        type(x).shape.length > 0 ||
        !(isSubLane(type(x).lane, 'real') || type(x).lane === 'boolean')
      )
        decline(e, `${h} of a list of other than numbers or booleans`);
      return x;
    };
    if (h === 'Append') {
      // Each operand after the list is one element: a list or a tuple
      // operand is an element of its own (a list of lists), which declines.
      if (e.nops < 2) decline(e, '`Append` with no element');
      // A list of points and points of the same number of coordinates.
      const first = elementOf(s);
      if (cx.tuples.get(first) === 0) {
        const xs = e.ops.slice(1).map((x) => {
          const v = cx.value(x)!;
          if (
            cx.tuples.get(v) !== 0 ||
            type(v).shape.length !== 1 ||
            type(v).shape[0] !== type(first).shape[0] ||
            !isSubLane(type(v).lane, 'real')
          )
            decline(
              x,
              'an element of `Append` of a list of points that is not a point of real numbers of the same dimension'
            );
          return v;
        });
        return appended(e, s, xs);
      }
      const lane = type(flat()).lane;
      const xs = e.ops.slice(1).map((x) => {
        const v = cx.value(x)!;
        if (
          type(v).shape.length > 0 ||
          (type(v).lane === 'boolean') !== (lane === 'boolean') ||
          !(isSubLane(type(v).lane, 'real') || type(v).lane === 'boolean')
        )
          decline(
            x,
            'an element of `Append` that is not a number of a list of numbers or a boolean of a list of booleans'
          );
        return v;
      });
      return appended(e, s, xs);
    }
    if (h === 'DeleteAt') {
      flat();
      const j = position(e, n, e.ops[1]);
      return reindexed(e, s, int(e, 'Subtract', n, one), (k) =>
        when(
          e,
          'Less',
          k,
          j,
          () => k,
          () => int(e, 'Add', k, one)
        )
      );
    }
    if (h === 'Insert') {
      // The index is one of the `n + 1` positions of the new element.
      const lane = type(flat()).lane;
      const n1 = int(e, 'Add', n, one);
      const j = position(e, n1, e.ops[1]);
      const x = cx.scalar(e.ops[2]);
      if (
        (type(x).lane === 'boolean') !== (lane === 'boolean') ||
        !(isSubLane(type(x).lane, 'real') || type(x).lane === 'boolean')
      )
        decline(
          e.ops[2],
          'an element of `Insert` that is not a number of a list of numbers or a boolean of a list of booleans'
        );
      return built(e, n1, (k) =>
        when(
          e,
          'Less',
          k,
          j,
          () => s.at(k),
          () =>
            when(
              e,
              'Equal',
              k,
              j,
              () => x,
              () => s.at(int(e, 'Subtract', k, one))
            )
        )
      );
    }
    if (h === 'Slice') {
      // The interpreter's `computeSliceBounds()`: a negative index is
      // counted from the end; the start at least 1, the end at least 0 (the
      // empty slice) and at most the length.
      const [a, z] = [rounded(e.ops[1]), rounded(e.ops[2])];
      const fromEnd = (x: V) =>
        when(
          e,
          'Less',
          x,
          zero,
          () => int(e, 'Add', int(e, 'Add', n, one), x),
          () => x
        );
      const start = int(e, 'Max', fromEnd(a), one);
      const end = int(e, 'Min', int(e, 'Max', fromEnd(z), zero), n);
      const length = int(
        e,
        'Max',
        int(e, 'Add', int(e, 'Subtract', end, start), one),
        zero
      );
      const first = int(e, 'Subtract', start, one);
      return reindexed(e, s, length, (k) => int(e, 'Add', first, k));
    }
    if (h === 'Partition') {
      // Sliding windows of `c` elements, `step` apart, complete only (the
      // forms of two operands are `chunks()`).
      const k = e.ops[1];
      if (!k.type.matches('number'))
        decline(e, '`Partition` by a predicate with a step');
      const c = cx.constant(count(k));
      if (c === undefined)
        decline(e, '`Partition` in windows of a size that is not a constant');
      // The interpreter leaves a count below 1 unevaluated.
      if (c < 1) decline(e, `${h} of a count below 1`);
      // A step known at run time can be below 1, where the interpreter
      // leaves the form unevaluated: it declines.
      const step = count(e.ops[2]);
      const t = cx.constant(step);
      if (t === undefined) decline(e, `${h} of a step that is not a constant`);
      if (t < 1) decline(e, `${h} of a step below 1`);
      const rows = int(
        e,
        'Max',
        int(
          e,
          'Add',
          floorDiv(e, int(e, 'Subtract', n, integer(c)), step),
          one
        ),
        zero
      );
      return windows(e, s, rows, c, step);
    }
    if (h === 'TakeWhile' && cx.can.dynamicLists) {
      // The elements up to the first one where the predicate fails: a
      // filter that stops there (`filter.prefix`), of numbers or booleans.
      // A `Map` before it and a reducer after it are then one loop
      // (`forward` and `filters` of `passes.ts`).
      const x = elementOf(s);
      if (
        type(x).shape.length === 0 &&
        !cx.tuples.has(x) &&
        (isSubLane(type(x).lane, 'real') || type(x).lane === 'boolean')
      ) {
        const { names, body, site } = literalOf(e, e.ops[1], 1);
        const before = b.changes();
        const taken = over(
          e,
          s,
          '',
          (x) => applied(names, [x], body),
          'prefix',
          site
        );
        if (b.changes() > before)
          decline(
            e,
            `\`${h}\` with an effect (the interpreter stops at the first element that decides)`
          );
        return taken;
      }
    }
    if (h === 'TakeWhile' || h === 'DropWhile') {
      // The first index where the predicate fails, or the length.
      const failed = where(e, s, e.ops[1], true);
      const stop = when(
        e,
        'Less',
        zero,
        listSource(failed).length,
        () => head(failed),
        () => n
      );
      return h === 'TakeWhile'
        ? reindexed(e, s, stop, (k) => k)
        : reindexed(e, s, int(e, 'Subtract', n, stop), (k) =>
            int(e, 'Add', stop, k)
          );
    }
    if (h === 'CountIf') return listSource(where(e, s, e.ops[1])).length;
    if (h === 'IndexWhere' || h === 'Find') {
      const mixed =
        h === 'Find' && s.list !== undefined && type(s.list).lane === 'sum'
          ? s.list
          : undefined;
      const numeric = h === 'Find' && mixed === undefined;
      let integers = false;
      if (numeric) {
        const x = elementOf(s);
        if (type(x).shape.length > 0 || !isSubLane(type(x).lane, 'real'))
          decline(e, '`Find` in a list of other than real numbers');
        integers = type(x).lane === 'integer';
      }
      const kept = where(e, s, e.ops[1]);
      // No match: NaN, which the bigint mode has as the pole of an absent
      // integer (`absent.int`).
      const result = when(
        e,
        'Less',
        zero,
        listSource(kept).length,
        () => (numeric ? s.at(head(kept)) : int(e, 'Add', head(kept), one)),
        () =>
          !numeric
            ? zero
            : cx.can.numbers === 'bigint' && integers
              ? cx.apply(e, op('absent.int'), [])
              : b.constant(NaN, 'real')
      );
      // For a mixed list, read at the index given by IndexWhere. At
      // marks the element possibly absent and returns undefined at zero.
      return mixed === undefined ? result : cx.at(e, mixed, result);
    }
    if (h === 'ArgMax' || h === 'ArgMin' || h === 'MaxBy' || h === 'MinBy')
      return extremum(e, s);
    if (h === 'Position') {
      const kept = where(e, s, e.ops[1]);
      const ks = listSource(kept);
      return over(
        e,
        { length: ks.length, at: (k) => k },
        '',
        (_x, k) => int(e, 'Add', ks.at(k), one),
        false,
        e
      );
    }
    if (h === 'FlatMap') {
      // `f` of each element; a list value is spliced (one level), a scalar
      // kept: the build of the values, then the elements of the rows in
      // order. Rows of run-time lengths are of the lane `rows` (`over()`),
      // whose elements `rows.flat` copies in order (CE-1736).
      const { names, body, site } = literalOf(e, e.ops[1], 1);
      const before = b.changes();
      const rows = over(e, s, names[0], body, false, site);
      if (b.changes() > before)
        decline(
          e,
          '`FlatMap` with an effect (the interpreter evaluates its elements lazily)'
        );
      const t = type(rows);
      const lane = cx.rowsElements.get(rows);
      if (t.lane === 'rows' && lane !== undefined)
        return cx.region(
          lane === 'integer' ? 'rows.flat.int' : 'rows.flat',
          [rows],
          [],
          () => [],
          e
        )[1];
      if (cx.tuples.has(rows))
        decline(e, '`FlatMap` of a function whose value is a tuple');
      if (t.shape.length === 1) return rows;
      const m = t.shape[1];
      if (t.shape.length !== 2 || typeof m !== 'number')
        decline(
          e,
          '`FlatMap` of a function whose value is not a list of numbers'
        );
      const r = listSource(rows);
      const total = cx.constant(n);
      const length =
        total !== undefined
          ? integer(total * m)
          : cx.apply(e, 'Multiply', [n, integer(m)]);
      return built(e, length, (k) => {
        const i = floorDiv(e, k, integer(m));
        const row = r.at(i);
        return listSource(row).at(cx.apply(e, 'Mod', [k, integer(m)]));
      });
    }
    if (h === 'Scan') {
      // The fold after each element, `f(acc, x)`; with no initial value
      // the first element is the first fold.
      const { names, body } = literalOf(e, e.ops[1], 2);
      flat();
      // The interpreter evaluates the initial value only when it reads an
      // element: an initial value with an effect declines, as a body.
      const before = b.changes();
      const init = e.nops === 3 ? cx.scalar(e.ops[2]) : undefined;
      if (init !== undefined && !real(init))
        decline(e, '`Scan` from a value that is not a real number');
      const v = scanned(e, e, n, init ?? zero, (k, acc) => {
        const step = () => applied(names, [acc, s.at(k)], body);
        return init !== undefined
          ? step()
          : when(e, 'Equal', k, zero, () => s.at(k), step);
      });
      if (b.changes() > before)
        decline(
          e,
          '`Scan` with an effect (the interpreter evaluates its elements lazily)'
        );
      return v;
    }
    if (h === 'RandomSample') {
      // The `k` elements at the indices drawn as the interpreter draws
      // them (`_SYS.randomSample`).
      flat();
      const k = cx.scalar(e.ops[1]);
      if (!isSubLane(type(k).lane, 'real'))
        decline(e.ops[1], 'a count that is not a real number');
      if (!cx.can.dynamicLists)
        decline(e, '`RandomSample` on a target with no draw of a list');
      const [c, ix] = cx.region('sample', [n, k], [], () => [], e);
      const at = listSource(ix);
      return reindexed(e, s, c, (j) => at.at(j));
    }
    return undefined;
  };

  /** The heads of a list that `lower.ts` hands over (`README.md`,
   *  "Lists", the list operators). */
  const collection = (e: Fn): V => {
    const h = e.operator;
    const arity = ARITY[h] ?? [e.nops || 1];
    if (!arity.includes(e.nops))
      decline(e, `${h} of ${e.nops} operands is not supported by the compiler`);
    const read = endlessRead(e);
    if (read !== undefined) return read;
    if (h === 'Dot') return dot(e);
    if (h === 'Norm') return norm(e);
    if (
      cx.can.numbers === 'interval' &&
      ([
        'Sort',
        'Ordering',
        'Unique',
        'Any',
        'All',
        'Contains',
        'IndexOf',
      ].includes(h) ||
        STATISTICS.has(h) ||
        PAIRED_STATISTICS.has(h))
    )
      decline(e, `${h} on interval-js`);
    if (h === 'Any' || h === 'All') return quantifier(e);
    if (h === 'Contains' || h === 'IndexOf') return search(e);
    const paired = PAIRED_STATISTICS.get(h);
    if (paired)
      return cx.apply(
        e,
        op(paired),
        e.ops.map((x) => reals(e, cx.value(x)!))
      );
    if (STATISTICS.has(h)) return statistic(e);
    if ((h === 'Sort' || h === 'Ordering') && e.nops === 2) {
      const keys = byKeys(e);
      if (keys) return ordered(e, source(e.op1), keys);
      if (h === 'Sort') return sortBy(e);
      decline(e, '`Ordering` without a literal `By` as its second argument');
    }
    // A list of strings (CE-1574), for `Sort` and `Unique`.
    const texts = (l: V) =>
      type(l).lane === 'string' && type(l).shape.length === 1;
    if (h === 'Sort') {
      const l = cx.value(e.ops[0])!;
      if (texts(l)) {
        // The elements in the order of `text.ordering`: of strings by
        // UTF-16 code units, of characters by code points (`textOrder()`).
        const local = isSymbol(e.op1) ? bindingOf(e.op1.symbol) : undefined;
        const order =
          stringSet(l) || (local?.whole && local.lane === 'string')
            ? 'units'
            : textOrder([collectionElementType(e.op1.type.type) ?? 'any']);
        if (order === undefined)
          decline(e, '`Sort` of a list of characters and strings');
        const s = orderedText(e, l, order === 'points');
        return over(e, s, '', (x) => x, false, e);
      }
      const r = reals(e, l);
      const lane = type(r).lane === 'integer' ? 'sort.int' : 'sort';
      return cx.apply(e, op(lane), [r]);
    }
    if (h === 'Ordering') return cx.apply(e, op('ordering'), [reals(e)]);
    if (h === 'Unique') {
      // The elements that no earlier element equals (NaN equals NaN, as
      // the interpreter's; a string by its text, CE-1574), in order: a
      // filter whose test is a loop over the elements before. Of a list of
      // lists held by the interpreter, a row is the same list as an earlier
      // row (`sameList()`, CE-646).
      if (listOfLists(e.ops[0])) {
        heldRows(e, e.ops[0]);
        const effects = b.changes();
        const rows = rowReader(e.ops[0]);
        if (b.changes() > effects)
          decline(e, '`Unique` of a list with an effect');
        // The element kept is the row of `source()`; the rows compared
        // are read in place.
        return over(
          e,
          rows.source,
          '',
          (_x, k) =>
            cx.apply(e, 'Not', [
              accumulate(
                e,
                rowOfHead(cx.rows, 'Or')!,
                b.constant(false, 'boolean'),
                integer(0),
                cx.apply(e, 'Subtract', [k, integer(1)]),
                (j) => sameList(e, rows.row(j), rows.row(k))
              ),
            ]),
          true,
          e
        );
      }
      const l = cx.value(e.ops[0])!;
      const text = texts(l);
      const s = listSource(text ? l : reals(e, l));
      const or = rowOfHead(cx.rows, 'Or')!;
      const nan = op('isnan');
      return over(
        e,
        s,
        '',
        (x, k) => {
          const seen = accumulate(
            e,
            or,
            b.constant(false, 'boolean'),
            integer(0),
            cx.apply(e, 'Subtract', [k, integer(1)]),
            (j) => {
              const y = s.at(j);
              // As `same()`: no value of the `bigint` mode is NaN.
              if (text || cx.can.numbers === 'bigint')
                return cx.apply(e, 'Equal', [y, x]);
              return cx.apply(e, or, [
                cx.apply(e, 'Equal', [y, x]),
                cx.apply(e, 'And', [
                  cx.apply(e, nan, [y]),
                  cx.apply(e, nan, [x]),
                ]),
              ]);
            }
          );
          return cx.apply(e, 'Not', [seen]);
        },
        true,
        e
      );
    }
    if (h === 'Mean') {
      // The sum from 0, in order, over the count of the elements and of
      // the scalars: the interpreter's `mean()` (NaN of no element).
      return mean(e);
    }
    if (VARIANCES.includes(h)) return variance(e);
    if (h === 'Count' && e.nops === 2) {
      const [xs, what] = e.ops;
      if (
        cx.can.fullRuntime &&
        what.isFunction !== true &&
        !isFunction(what, 'Function')
      )
        return searchPosition(listSource(matchingIndices(e, xs, what)).length);
      return listSource(build(e, xs, what, true)).length;
    }
    if (h === 'Take' && isIterate(e.ops[0])) return iterateTake(e);
    const other = more(e);
    if (other !== undefined) return other;
    const effects = b.changes();
    // A slice moves whole elements. A count reads only the length.
    const lengthOnly = h === 'Count' || h === 'IsEmpty';
    // Slice grapheme clusters and rejoin before a reader observes the
    // result. A list of text elements remains a list.
    const text =
      cx.can.fullRuntime &&
      (h === 'Take' || h === 'Drop' || h === 'Rest' || h === 'Most') &&
      isSubtype(e.op1.type.type, 'string');
    const sliced = (v: V) =>
      text ? cx.apply(e, rowOfHead(cx.rows, 'StringJoin', 1)!, [v]) : v;
    const field = !text && SLICES.has(h) ? cx.integerSource(e) : undefined;
    const s = text
      ? listSource(textClusters(e, e.op1, cx))
      : (field ??
        source(
          lengthOnly || SLICES.has(h) ? cx.listOperand(e.ops[0]) : e.ops[0]
        ));
    const n = s.length;
    if (lengthOnly)
      return h === 'Count' ? n : cx.apply(e, 'Equal', [n, integer(0)]);
    // The interpreter's list is lazy: it reads the elements kept only.
    if (!field && b.changes() > effects)
      decline(e, `${h} of a list with an effect`);
    const [zero, one] = [integer(0), integer(1)];
    if (h === 'Rest' || h === 'Most') {
      const length = int(e, 'Max', int(e, 'Subtract', n, one), zero);
      const r = reindexed(e, s, length, (k) =>
        h === 'Rest' ? int(e, 'Add', k, one) : k
      );
      // Of a row that can be absent (`cx.rowLengths`), the value of
      // `Length` is NaN where the row is: `length` plus the difference of
      // the two lengths of the row, 0 where it is present.
      const absent = cx.rowLengths.get(n);
      const m = type(r).shape[0];
      if (absent !== undefined && typeof m !== 'number')
        cx.rowLengths.set(
          m.v,
          cx.apply(e, 'Add', [length, cx.apply(e, 'Subtract', [absent, n])])
        );
      return sliced(r);
    }
    if (h === 'Reverse')
      return reindexed(e, s, n, (k) =>
        int(e, 'Subtract', int(e, 'Subtract', n, one), k)
      );
    if (h === 'Take' || h === 'Drop') {
      // `Take(L, m)` keeps the first `m` elements, the last `-m` for a
      // negative `m`; `Drop(L, m)` keeps the others; at most the length.
      const m = rounded(e.ops[1]);
      const c = cx.constant(m);
      const size =
        c === undefined ? cx.apply(e, 'Abs', [m]) : integer(Math.abs(c));
      const length =
        h === 'Take'
          ? int(e, 'Min', size, n)
          : int(e, 'Max', int(e, 'Subtract', n, size), zero);
      // The first element kept: past the others for a negative count of
      // `Take` and a nonnegative count of `Drop`.
      const tail = int(e, 'Subtract', n, length);
      const late = h === 'Take' ? 'Less' : 'GreaterEqual';
      const start =
        c === undefined
          ? cx.branch(
              e,
              cx.apply(e, late, [m, zero]),
              () => tail,
              () => zero,
              true
            )!
          : (h === 'Take' ? c < 0 : c >= 0)
            ? tail
            : zero;
      // Keep a prefix's index so forward can read a mapped element at k.
      const slice = reindexed(e, s, length, (k) =>
        start === zero ? k : int(e, 'Add', start, k)
      );
      if (cx.can.fullRuntime && !text) cx.listValues.add(slice);
      return sliced(slice);
    }
    if (h === 'RotateLeft' || h === 'RotateRight') {
      // The element at `k` is the element at `k + m`, modulo the length
      // (`RotateLeft(L)` is `RotateLeft(L, 1)`; a negative `m` rotates the
      // other way). The count is reduced modulo the length first, as the
      // interpreter does, so `k + m` stays exact for a count near 2^53.
      const m = int(e, 'Mod', e.nops === 2 ? count(e.ops[1], true) : one, n);
      const left = h === 'RotateLeft';
      return reindexed(e, s, n, (k) => {
        const j = int(e, left ? 'Add' : 'Subtract', k, m);
        if (!cx.can.fullRuntime || cx.constant(n) !== undefined)
          return int(e, 'Mod', j, n);
        // Both k and the reduced shift are in [0, n). One wrap suffices.
        return cx.branch(
          e,
          left
            ? cx.apply(e, 'GreaterEqual', [j, n])
            : cx.apply(e, 'Less', [j, zero]),
          () => int(e, left ? 'Subtract' : 'Add', j, n),
          () => j,
          true
        )!;
      });
    }
    decline(e, `the operator ${h} is not supported by the compiler`);
  };

  return {
    collection,
    endlessRead,
    readsWhole,
    isEndless,
    bindEndless,
    isEndlessLocal,
    setFrom,
    integerSet,
    integerUnion: (e: Fn, sets: V[]): V =>
      integerSet(e, joined(e, sets.map(listSource))),
    integerElement,
    stringSet,
    roundedConstants,
    checkMachineValues,
    checkGuards,
    assignedComprehension,
    snapshot: (e: Fn, table: V, read: (row: V) => V): V => {
      const v = over(e, listSource(table), '', read, false, e);
      const build = b.producers.get(v);
      if (build?.k !== 'region' || build.op !== 'rows.build')
        decline(e, 'an array snapshot without a build of rows');
      guards.set(build, e);
      return v;
    },
    literals,
    reduceBy,
    source,
    chunks,
    listSource,
    bindIndex,
    firstBy,
    orderings,
    int,
    built,
    agree,
    agreedLength,
    // The false arm of a restriction can read any input whose length
    // the selected broadcast checks, even when its first list is local.
    agreedInput(length: V): V | undefined {
      const d = b.defs.get(length);
      if (d?.op !== 'add.int') return undefined;
      const check = agreed.find(
        (a) => a.zero === d.args[1] && a.members.has(length)
      );
      if (check)
        for (const v of check.members) if (cx.inputLengths.has(v)) return v;
      return undefined;
    },
    broadcastLength,
    conflictingLengths,
    knownLength,
    reduce,
    reduction,
    reduceItems,
    mean,
    build,
    mapLists,
    shortest,
    membership,
    where,
    mask,
    over,
    comprehension,
    searchLiteral,
    parallelComprehension,
    join,
    rowsLiteral,
    pairLayout,
    pairRows,
    rowsList,
    rowsArgument,
    isRowsArgument,
    asRows,
    literalRows,
    besideRows,
    matrixRows,
    joinLists,
    isIterate,
    iterateTo,
  };
}

/** `IntegerDigits(n)`, `IntegerDigits(n, base)`, `Divisors(n)` and
 *  `PrimeFactors(n)` of reals (CE-233), and `FactorInteger(n)` of an integer,
 *  a list of pairs: the regions `int.digits` (the base
 *  10 when it is absent), `int.divisors` and `int.primefactors`, whose list
 *  result has its count as its length. The helper throws for an operand
 *  that is not an integer, an error of the interpreter. An optional width pads or truncates
 *  the digits before the region reports their count (CE-3258). */
export function integerList(e: Fn, cx: Lowering): V {
  const n = e.operator === 'IntegerDigits' ? 3 : 1;
  if (e.nops < 1 || e.nops > n)
    decline(e, `\`${e.operator}\` of ${e.nops} operands`);
  const args = e.ops.map((x) => cx.scalar(x));
  // `FactorInteger` of a rational has exponents below 0.
  const lane = e.operator === 'FactorInteger' ? 'integer' : 'real';
  if (args.some((v) => !isSubLane(cx.type(v).lane, lane)))
    decline(
      e,
      `\`${e.operator}\` of an operand that is not ${lane === 'real' ? 'a real' : 'an integer'}`
    );
  if (e.operator === 'FactorInteger') {
    const v = cx.region('int.factors', args, [], () => [], e)[1];
    cx.tuples.set(v, 1);
    return v;
  }
  if (e.operator === 'IntegerDigits' && args.length === 1)
    args.push(cx.b.constant(10, 'integer'));
  const op =
    e.operator === 'IntegerDigits'
      ? args.length === 3
        ? 'int.digits.width'
        : 'int.digits'
      : e.operator === 'Divisors'
        ? 'int.divisors'
        : 'int.primefactors';
  return cx.region(op, args, [], () => [], e)[1];
}

/** `FromDigits(l)` and `FromDigits(l, base)` of a list of reals and a real
 *  base, 10 when it is absent (CE-233): the operation `fromdigits`. Another
 *  operand declines. */
export function fromDigits(e: Fn, cx: Lowering): V {
  if (e.nops < 1 || e.nops > 2)
    decline(e, `\`FromDigits\` of ${e.nops} operands`);
  const l = cx.value(e.ops[0])!;
  const base =
    e.nops === 2 ? cx.scalar(e.ops[1]) : cx.b.constant(10, 'integer');
  const t = cx.type(l);
  if (
    cx.tuples.has(l) ||
    t.shape.length !== 1 ||
    !isSubLane(t.lane, 'real') ||
    !isSubLane(cx.type(base).lane, 'real')
  )
    decline(e, '`FromDigits` of other than a list of reals and a real base');
  return cx.apply(e, rowOfOp(cx.rows, 'fromdigits')!.row, [l, base]);
}

/** The literal operands of the operators of CE-233 whose value out of a
 *  domain is an error value or an unevaluated call of the interpreter: an
 *  integer of at least `min` (and at most `max`), or a non-zero integer
 *  (`min` undefined). */
// prettier-ignore
const INTEGER_DOMAINS: Readonly<Record<string, [index: number, min?: number, max?: number][]>> = {
  IntegerDigits: [[0, -Infinity], [1, 2], [2, 0, 1_000_000]],
  DigitSum: [[0, -Infinity], [1, 2]],
  IntegerString: [[0, -Infinity], [1, 2, 36], [2, 0, 1_000_000]],
  NumberFrom: [[1, 2, 36]],
  Divisors: [[0]],
  PrimeFactors: [[0]],
  Sigma0: [[0]],
  Sigma1: [[0]],
  FactorInteger: [[0, -Infinity]],
  IntegerSqrt: [[0, 0]],
  Ackermann: [[0, 0], [1, 0]],
  CatalanNumber: [[0, 0]],
  Subfactorial: [[0, 0]],
  BellNumber: [[0, 0]],
  Stirling: [[0, 0], [1, 0]],
  Eulerian: [[0, 0], [1, 0]],
  JacobiSymbol: [[0, -Infinity], [1, 1]],
  // A rational base or exponent has a value (`PowerMod(1/2, 2, 7)` is 2).
  PowerMod: [[2, 1]],
  ModularInverse: [[0, -Infinity], [1]],
};

/** Decline `e`, a call of an operator of `INTEGER_DOMAINS`, when a literal
 *  operand is out of its domain, or when every operand is a literal and
 *  the interpreter's value is an error or the call unevaluated
 *  (`PowerMod(2, -1, 4)`, `NumberFrom("abc")`): a known-bad call does not
 *  compile, as for the text operators (`checkTextDomains()`). */
export function checkIntegerDomains(e: Fn): void {
  const domains = INTEGER_DOMAINS[e.operator];
  if (domains === undefined) return;
  const out = () =>
    decline(e, `\`${e.operator}\` of an operand out of its domain`);
  for (const [i, min, max = Infinity] of domains) {
    const x = e.ops[i];
    if (x === undefined || !isNumber(x)) continue;
    const v = x.im === 0 ? x.re : NaN;
    if (
      !Number.isInteger(v) ||
      (min === undefined ? v === 0 : v < min || v > max)
    )
      out();
  }
  if (e.ops.every((x) => isNumber(x) || isString(x))) {
    let v: Expression | undefined;
    try {
      v = e.evaluate();
    } catch (error) {
      // As `closedValue()` of `lower.ts`: a cancellation propagates, and
      // another throw is a call with no value.
      if (error instanceof Error && error.name === 'CancellationError')
        throw error;
    }
    if (v === undefined || !v.isValid || v.operator === e.operator) out();
  }
}
