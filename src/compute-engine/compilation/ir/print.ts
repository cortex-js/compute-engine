/**
 * The statement printer that both targets share. A target gives its
 * `Syntax`: the spelling of each IR operation, of a constant, of a type and
 * of each statement form. The printer makes no decision that depends on a
 * target. It writes every instruction in order, as a statement that binds
 * its values, except the values of `inlinedValues()`, which it writes at
 * their use. A result is returned as it is: it can be an input, hold a
 * part of one, or be a value of `once` that every call shares.
 */

import type { TrigPlan } from '../../numerics/oscillatory-quadrature.js';
import { appendPlan, type AppendStep } from './append.js';
import { prefixPlan, type PrefixUpdate } from './prefix.js';
import { keptGroups, type KeptGroup } from './sampled.js';
import {
  effects,
  effectTrace,
  sameTrace,
  type Effects,
  type TraceEntry,
} from './effects.js';
import { rowOfOp, type OperatorRow } from './operators.js';
import {
  argsOf,
  cellRecurrences,
  argumentIndex,
  entryOf,
  outsOf,
  recursiveFunctions,
  regionsOf,
  sameShape,
  scanOutput,
  scanScratch,
  useIndex,
  type IRFunction,
  type IRType,
  type Instr,
  nativeVectorArithmetic,
  type Length,
  type Literal,
  type Program,
  type Region,
  type UseIndex,
  type V,
} from './ir.js';

/** The text of an operation, with `$0`, `$1` for its operands (`$#0`: the
 *  length of the list operand 0), and the helpers that the text calls. */
export type Spelling =
  string | { readonly text: string; readonly helpers: readonly string[] };

/** The lines of a region instruction, around the lines of its body (the
 *  printer indents them): its results, operands and parameters by name,
 *  its `pieces` and its `trig`, and whether it has a second region
 *  (`closed`), whose lines `between` separates from those of the first. */
export type RegionSpelling = (r: {
  outs: string[];
  args: string[];
  params: string[];
  pieces?: number;
  trig?: TrigPlan;
  closed?: boolean;
}) => {
  open: string[];
  between?: (yields: string[]) => string[];
  close: (yields: string[]) => string[];
  /** Of a filter whose body ends with the `if` that computes the element
   *  where it is kept: the statement that stores it, in that arm, and the
   *  lines after the body, in place of `close`. */
  kept?: { store: (element: string) => string; close: string[] };
};

export type Syntax = {
  readonly nativeVectors?: boolean;
  /** Return a final call directly from a JavaScript expression entry. */
  readonly returnEntryCall?: boolean;
  /** A single fixed-count block, charged after successful completion. */
  shortLoop?(
    index: string,
    start: number,
    count: number
  ): {
    open: string;
    close?: string;
  };
  /** The spelling of each IR operation. An operation `add.int` with no
   *  spelling of its own is spelled as `add`. */
  readonly ops: Record<string, Spelling>;
  /** The spelling of each region row. */
  readonly regions: Record<string, RegionSpelling>;
  /** The definition of each helper, by name. */
  readonly helpers: Record<string, string>;
  constant(value: Literal): string;
  /** The read of the input `name`, the parameter `index` of the entry. */
  input(name: string, index: number): string;
  /** The positional parameter `index` of the entry, named `name`. */
  positional(name: string, index: number): string;
  /** The length of the input whose read is `list`. */
  length(list: string): string;
  /** The length of the first row of the input whose read is `list`, a
   *  matrix of run-time size, 0 for no row (`IRFunction.widthOf`). Absent:
   *  the target has no such input. */
  width?(list: string): string;
  /** The part `index` of the tuple `tuple`, an input read part by part
   *  (`IRFunction.partOf`). */
  part?(tuple: string, index: number): string;
  /** The value of an input or a positional parameter of the entry of type
   *  `type`, from its read `text`. Absent: the read. */
  read?(text: string, type: IRType): string;
  /** The statements of the entry, from the printed ones. Absent: those. */
  entry?(body: string[]): string[];
  list(elements: string[], type: IRType, tagTuple?: boolean): string;
  /** Give a named record from outside the constructor a private identity. */
  tagRecord?(value: string, type: IRType): string;
  /** The read of the field `index` (from 0) of the record `record` of the
   *  type `type` (the operation `field`, and of `field.len`, the `length()`
   *  of that read). Absent: the spelling of the operation. */
  field?(record: string, index: number, type: IRType): string;
  /** An operation applied to each element: `lengths` are the texts of the
   *  lengths, `body` gives the text of one element from its index
   *  variables. Absent: the target has no element-wise operations. */
  map?(lengths: string[], body: (index: string[]) => string): string;
  /** Carry stores and return complete scans only for private allocations. */
  cells?: {
    sites: ReadonlySet<number>;
    reserve(name: string, count: number): string;
    /** A direct result list, or a work buffer in the given slot. */
    make(fill: string, count: string, site: string, slot?: number): string;
    number(value: string): string;
    finish(array: string): string;
    guard(array: string, previous: string): string;
    read(previous: string, fallback: string): string;
  };
  /** A private list with its first element at the end of storage. */
  prefix?: {
    start(seed: string): string;
    update(
      stack: string,
      kept: string,
      drop: number,
      items: string[],
      variable: boolean
    ): string[];
    take(stack: string, start: string, index: string): string;
    finish(stack: string, length?: string): string;
  };
  /** Append to the array of a list that a loop makes longer (`append.ts`). */
  append?: {
    /** The array of `list` for a push. A loop does not own the array of its
     *  first list, `seed`: the first append copies it. */
    own(list: string, seed?: string): string;
    /** The statement that refuses a list too long for an array. */
    guard(size: string): string;
    push(list: string, items: string[]): string;
    /** Open the loop of the index `k` from `from` to below `to`. */
    open(k: string, from: string, to: string): string;
  };
  /** Update a private flat list, in the same order as `map`. */
  updateList?(
    list: string,
    length: number,
    body: (index: string) => string
  ): string[];
  /** A statement that declares `name` with `value` (or no value).
   *  `mutable`: the name is written again. */
  declare(
    type: IRType,
    name: string,
    value?: string,
    mutable?: boolean
  ): string;
  /** An `if` whose condition is a verdict, each arm printed once (the
   *  interval mode): the test that runs the first arm, the test that runs
   *  the second, both of the name of the condition, and the value of a
   *  result from the values of the two arms. Absent: an `if` and an
   *  `else`. */
  readonly verdictIf?: {
    first(cond: string): string;
    second(cond: string): string;
    join(cond: string, a: string, b: string): string;
    /** The test of an `if` in a function on a cycle of calls, which runs
     *  one arm: an undecided verdict throws, so that a recursion ends. */
    decided(cond: string): string;
    /** A boolean `if` one of whose arms is the constant verdict `decides`
     *  (`And`: the else arm `false`; `Or`: the then arm `true`): the lines
     *  before and after the other arm, which yields `${out}_y`. */
    lazy(cond: string, out: string, decides: boolean): [string[], string[]];
  };
  /** The lines that open a counted loop of the index `k` from `lo` to `hi`,
   *  each bound evaluated once. `passes`: a pass of a `Loop`, which the
   *  iteration budget counts. `done`: the name of the flag of the loop's
   *  `exit`; no pass runs once it is true. `window`: the texts of the first
   *  and the end pass count of the loop's `window` (JavaScript only); `hi`
   *  is then not read. `counted`: a pass counter of an iteration budget
   *  below 2^32 bounds the loop, so its length needs no bound (JavaScript
   *  only). */
  loopOpen(
    k: string,
    lo: string,
    hi: string,
    passes: boolean,
    done?: string,
    window?: readonly [string, string],
    counted?: boolean
  ): string[];
  /** The counts of a target whose integers are not numbers (the bigint
   *  mode): a loop counts its passes, and a region of `regions` its
   *  elements, with the number `${k}_i` (`k`: the name of the index), and
   *  the printer declares the index `k`, of the value `value()`, only where
   *  the body reads it as a value. `loopOpen()` then declares the first
   *  index `${k}_lo` and no index, and `shortLoop()` is given `${k}_i`, which
   *  counts from the first index. Absent: an index is a value of the
   *  target, which the loop or the region declares. */
  readonly counters?: {
    /** The region rows whose parameter 0 counts the elements from 0, the
     *  parameter that the spelling receives as the number `${k}_i`. */
    readonly regions: readonly string[];
    /** The integer value of the count `i` plus the integer `lo`, or of the
     *  count `i` (no `lo`). */
    value(i: string, lo?: string): string;
    /** The spelling of an operation whose integer operands are counts of
     *  an index from 0 or of a short loop, each read as its number. */
    readonly ops: Readonly<Record<string, string>>;
  };
  /** The return of the array of `values` (an entry `tuple`). Absent: the
   *  target declines such an entry. */
  retTuple?(values: string[]): string;
  /** The result of the entry of the type `type`, from the text `value` of
   *  a name: a record of a named tuple type, also one in a field, as the
   *  host reads it (`README.md`, "Records"), or `undefined` when the value
   *  is returned as it is. */
  record?(value: string, type: IRType): string | undefined;
  /** `types`: the type of each argument (GLSL passes an array as a
   *  sampler and its count). */
  call(fn: string, args: string[], types?: IRType[]): string;
  /** A function other than the entry. */
  fn(
    name: string,
    params: { name: string; type: IRType }[],
    result: IRType,
    body: string[],
    scratch?: boolean
  ): string;
};

export type Printed = {
  /** The statements of the entry, one per line, indented. */
  readonly body: string[];
  /** The other functions, each complete. */
  readonly functions: string[];
  /** The helper definitions that the code calls. */
  readonly helpers: string[];
  /** The effectful instructions, in the order they are printed. */
  readonly order: Omit<TraceEntry, 'region'>[];
  /** The name and the text of each value of `once`, in the order of the
   *  program (the entry first). */
  readonly once: Map<V, readonly [string, string]>;
  /** The variables of the kept groups (`keptGroups()` of `sampled.ts`), to
   *  declare around the entry and the functions. */
  readonly kept: string[];
};

/**
 * The code of the option `sampled` (`sampled.ts`): the text of a function of
 * no argument that gives the function of the inputs object. Each function
 * that it gives keeps the parts that depend on no sampled input from its
 * first call that computes them, so it is made again for each set of values
 * of the other inputs. The text reads the helpers and the values of `once`
 * that the code of `p` defines; `entry` gives the statements of the
 * function from those of the entry. `undefined` where there is nothing to
 * keep, and for a program that reads or writes values of the engine.
 */
export function printSampled(
  p: Program,
  syntax: Syntax,
  rows: readonly OperatorRow[],
  once: ReadonlySet<V> | undefined,
  entry: (body: string[]) => string[],
  ordered = false
): string | undefined {
  if (
    p.sampled === undefined ||
    entryOf(p).literal === true ||
    p.arrays !== undefined ||
    p.record !== undefined ||
    (p.hosts?.length ?? 0) > 0 ||
    (p.assigns?.length ?? 0) > 0
  )
    return undefined;
  const { program, groups } = keptGroups(
    p,
    effects(p, rows),
    (i) =>
      i.k === 'call' ||
      i.k === 'loop' ||
      i.k === 'region' ||
      (i.k === 'op' &&
        (p.types[i.out].shape.length > 0 ||
          /\w\(/.test(spellingOf(syntax, i.op)?.text ?? ''))),
    ordered
  );
  if (groups.size === 0) return undefined;
  const printed = printProgram(program, syntax, rows, once, undefined, groups);
  if (!sameTrace(printed.order, effectTrace(program, rows, new Map())))
    throw new Error(
      'slice printer: the order of the effectful instructions (sampled)'
    );
  return [
    '() => {',
    `let ${printed.kept.join(', ')};`,
    ...printed.functions,
    'return (_) => {',
    ...entry(printed.body),
    '};',
    '}',
  ].join('\n');
}

export function spellingOf(
  syntax: Syntax,
  op: string
): { text: string; helpers: readonly string[] } | undefined {
  const s = syntax.ops[op] ?? syntax.ops[op.split('.')[0]];
  if (s === undefined) return undefined;
  return typeof s === 'string' ? { text: s, helpers: [] } : s;
}

/** The spellings that JavaScript and GLSL share. */
// prettier-ignore
export const ARITHMETIC = { add: '($0 + $1)', sub: '($0 - $1)', neg: '(-$0)',
  mul: '($0 * $1)', div: '($0 / $1)' };
// prettier-ignore
export const COMPARISONS = { lt: '($0 < $1)', le: '($0 <= $1)',
  gt: '($0 > $1)', ge: '($0 >= $1)' };
export const LOGIC = { and: '($0 && $1)', or: '($0 || $1)', not: '(!$0)' };

/** The spelling `<prefix>f($0)` of each operation `f` of `names`: a
 *  function of the target of the name of the operation. */
export const calls = (prefix: string, names: string[]) =>
  Object.fromEntries(names.map((f) => [f, `${prefix}${f}($0)`]));

/** The expression of a body of one `return`, or `undefined`. */
export const expressionOf = (body: readonly string[]): string | undefined =>
  body.length === 1 ? /^\s*return (.*);$/s.exec(body[0])?.[1] : undefined;

const INLINE_DEPTH = 64;

/**
 * The values that a printer writes at their single use, not bound to a
 * name: a constant at any number of uses; a pure `op` or `list` read once,
 * by an instruction or a yield of its own region, when the use reads its
 * operand once (its spelling names the operand once), is not an
 * element-wise operation (whose operands are read once per element) unless
 * the value is an element-wise operation of the same shape (the two are one
 * build, which computes each element once), and no instruction between the
 * definition and the use is effectful. A value
 * whose text would nest more than `INLINE_DEPTH` inlined values is named:
 * the printer writes an inlined value by recursion (`Max` of 1,000
 * operands is a chain of 1,000 `max`).
 */
function inlinedValues(
  p: Program,
  syntax: Syntax,
  rows: readonly OperatorRow[],
  fx: Effects,
  index: UseIndex
): Set<V> {
  const inlined = new Set<V>();
  const depth = new Map<V, number>();
  const readsOnce = (user: Instr, v: V): boolean => {
    if (user.k !== 'op') return true;
    if (threads(rows, p, user) && !fuses(rows, p, index.def.get(v)!, user))
      return false;
    const text = spellingOf(syntax, user.op)?.text ?? '';
    return user.args.every(
      (a, k) => a !== v || text.split(`$${k}`).length - 1 <= 1
    );
  };
  const walk = (r: Region) => {
    // The first instruction that reads each value, and the count of the
    // instructions that are not crossable before each position: one pass.
    const firstUse = new Map<V, number>();
    const blocked = [0];
    r.body.forEach((u, j) => {
      for (const a of argsOf(u)) if (!firstUse.has(a)) firstUse.set(a, j);
      blocked.push(blocked[j] + (fx.crossable(u) ? 0 : 1));
    });
    r.body.forEach((i, at) => {
      regionsOf(i).forEach(walk);
      if (i.k === 'const') return void inlined.add(i.out);
      if (
        (i.k !== 'op' && i.k !== 'list' && i.k !== 'numbers') ||
        !fx.speculatable(i)
      )
        return;
      if (index.uses.get(i.out) !== 1) return;
      const user = firstUse.get(i.out) ?? -1;
      if (user < 0 && !r.yields.includes(i.out)) return;
      const end = user < 0 ? r.body.length : user;
      if (blocked[end] !== blocked[at + 1]) return;
      if (user >= 0 && !readsOnce(r.body[user], i.out)) return;
      const d = 1 + Math.max(0, ...argsOf(i).map((a) => depth.get(a) ?? 0));
      if (d > INLINE_DEPTH) return;
      depth.set(i.out, d);
      inlined.add(i.out);
    });
  };
  for (const f of p.functions) walk(f.body);
  return inlined;
}

/** An element-wise operation: its row threads, and its result is a list. */
const threads = (rows: readonly OperatorRow[], p: Program, i: Instr) =>
  i.k === 'op' &&
  p.types[i.out].shape.length > 0 &&
  rowOfOp(rows, i.op)?.row.threads === true;

/** Whether the element-wise operations `i` and its user `user` have one
 *  shape, so that an element of `user` reads the element of `i` at its own
 *  index. */
const fuses = (
  rows: readonly OperatorRow[],
  p: Program,
  i: Instr,
  user: Instr
): boolean =>
  threads(rows, p, i) &&
  sameShape(p.types[outsOf(i)[0]].shape, p.types[outsOf(user)[0]].shape);

/** The asynchronous text of a JavaScript program (`runAsync()`; README,
 *  "Batches and `runAsync()`"): its pool loops, each with its id and the
 *  values that its driver call passes (`PoolLoop` of `outline.ts`), and the
 *  functions that wait, the entry included. */
export type Wait = {
  readonly loops: ReadonlyMap<
    Instr,
    { id: number; passed: readonly V[]; lists: readonly V[] }
  >;
  readonly waits: ReadonlySet<string>;
};

/** `once`: the values that the target computes once, out of the
 *  functions, each bound to its name (`Printed.once`). `wait`: print the
 *  asynchronous text instead, whose `functions` are the `async` copies
 *  `<name>$async` of the functions that wait (each restores the caller's
 *  state when it ends, `_run.d()`), and whose entry body awaits. */
export function printProgram(
  p: Program,
  syntax: Syntax,
  rows: readonly OperatorRow[],
  once?: ReadonlySet<V>,
  wait?: Wait,
  groups?: ReadonlyMap<Instr, KeptGroup>
): Printed {
  const index = useIndex(p);
  const fx = effects(p, rows);
  const inlined = inlinedValues(p, syntax, rows, fx, index);
  once?.forEach((v) => inlined.delete(v));
  // A value of a kept group that is read outside the group has a name.
  groups?.forEach(({ body }) => {
    const own = new Map<V, number>();
    body.forEach((i) =>
      argsOf(i).forEach((v) => own.set(v, (own.get(v) ?? 0) + 1))
    );
    for (const i of body)
      if (i.k !== 'const')
        for (const v of outsOf(i))
          if (own.get(v) !== index.uses.get(v)) inlined.delete(v);
  });
  const kept: string[] = [];
  /** The values of the kept groups printed so far. */
  const keptValues = new Set<V>();
  let output: ReturnType<typeof scanOutput>;
  const scratch =
    syntax.cells && !wait
      ? scanScratch(p, index, syntax.cells.sites)
      : undefined;
  const buffers = new Map<Instr, string>();
  let slots: V[] | undefined;
  const previous = new Map<V, string>();
  const reversed = new Map<V, ReadonlyMap<V, V>>();
  const prefixes = new Map<Instr, PrefixUpdate | null>();
  // The appends made in place, each with the name of the first list of its
  // loop when the loop does not own it, and the carried positions of the
  // loops that share the array of a loop around them.
  const appends = new Map<Instr, AppendStep & { seed?: string }>();
  const shared = new Map<Instr, Set<number>>();
  const onceText = new Map<V, readonly [string, string]>();
  const names = new Map<V, string>();
  const helpers = new Set<string>();
  // A test needs tags only when two arms share a representation.
  // Scan once, on the first record that can need a tag.
  let tags: { arrays: boolean; objects: boolean } | undefined;
  const tagTuple = (t: IRType): boolean => {
    if (
      t.lane !== 'record' ||
      t.shape.length ||
      (t.head !== 'Tuple' && t.nominal === undefined)
    )
      return false;
    if (!tags) {
      tags = { arrays: false, objects: false };
      for (const i of index.def.values()) {
        if (i.k !== 'op') continue;
        if (i.op === 'sum.is.tuple' || i.op === 'sum.is.untagged')
          tags.arrays = true;
        if (i.op === 'sum.is.nominal' || i.op === 'sum.is.dictionary')
          tags.objects = true;
      }
    }
    return t.names ? tags.objects : tags.arrays;
  };
  const order: Omit<TraceEntry, 'region'>[] = [];
  // The functions whose `if` runs one arm (`verdictIf.decided()`), and
  // whether the function printed is one of them.
  const cyclic = syntax.verdictIf ? recursiveFunctions(p.functions) : undefined;
  let decided = false;
  const entry = entryOf(p);
  const positional = entry.positional ?? 0;
  // Input conversions read once at the start of the entry when used.
  const inputBindings = new Map<V, string>();
  const inputsRead = new Set<V>();
  entry.body.params.forEach((v, k) => {
    const name = entry.paramNames[k];
    const part = entry.partOf?.[k];
    const whole =
      k < positional
        ? syntax.positional(name, argumentIndex(entry, k))
        : syntax.input(name, k);
    const input = part === undefined ? whole : syntax.part!(whole, part);
    if (entry.lengthOf[k] && entry.widthOf?.[k] === true) {
      inputBindings.set(v, syntax.width!(input));
      return;
    }
    const t = p.types[v];
    names.set(
      v,
      entry.lengthOf[k]
        ? syntax.length(input)
        : (syntax.read?.(input, t) ?? input)
    );
  });
  const type = (v: V): IRType => p.types[v];
  // The indices that count with a number (`syntax.counters`): the number,
  // where it is the index, the value of the index, and whether a use read
  // that value, so that it is declared.
  const counters = syntax.counters;
  const counts = new Map<
    V,
    { number?: string; value: string; read: boolean }
  >();
  /** The name of `v`, not a read of its value. */
  const label = (v: V): string => names.get(v) ?? `v${v}`;
  const name = (v: V): string => {
    if (inputBindings.has(v)) inputsRead.add(v);
    const count = counts.get(v);
    if (count !== undefined) count.read = true;
    return label(v);
  };
  /** The text of the spelling `text` of the operands `operands`. */
  const fill = (text: string, operands: (k: number) => string) =>
    text.replace(/\$(\d)/g, (_, k) => operands(Number(k)));
  /** The text of the value of `v` at a use. */
  const use = (v: V): string =>
    inlined.has(v) ? text(index.def.get(v)!) : name(v);
  // The host can supply one object for two nominal types. Only when
  // the program tests their identity, copy a non-constructor value as
  // it enters a sum. A constructor already tags its fresh object.
  const useAsArm = (v: V): string => {
    const t = type(v);
    const value = use(v);
    return t.names && tagTuple(t) && index.def.get(v)?.k !== 'list'
      ? syntax.tagRecord!(value, t)
      : value;
  };
  const length = (n: Length) => (typeof n === 'number' ? String(n) : use(n.v));
  /** The verdict of the arm of a boolean `if` that is the constant deciding
   *  it (`verdictIf.lazy`), and whether the other arm is pure. */
  const decidingArm = (i: Instr & { k: 'if' }) => {
    const verdict = (r: Region) => {
      const d = index.def.get(r.yields[0]);
      return r.body.every((x) => x.k === 'const') && d?.k === 'const'
        ? d.value.value
        : undefined;
    };
    const t = i.outs.length === 1 ? type(i.outs[0]) : undefined;
    if (t?.lane !== 'boolean' || t.shape.length > 0) return;
    const decides =
      verdict(i.else) === false ? false : verdict(i.then) === true || undefined;
    const arm = decides ? i.else : i.then;
    return decides === undefined
      ? undefined
      : { decides, pure: arm.body.every((x) => fx.speculatable(x)) };
  };

  /** The values `>= 0` (or NaN) by the conditions of the `if` arms that
   *  enclose the instruction printed (`guards()`). */
  const guarded = new Set<V>();
  /** Whether the real value `v` is `>= 0` or NaN: a constant `>= 0`, an
   *  `abs`, `sqrt`, `exp` or `hypot`, a square, a sum, product or `pow` of
   *  such values (a `pow` of its base), a `max` of one, or a value of
   *  `guarded`. */
  const nonnegative = (v: V, depth = 0): boolean => {
    if (guarded.has(v) || p.signs?.has(v)) return true;
    const i = index.def.get(v);
    if (i?.k === 'const')
      return typeof i.value.value === 'number' && i.value.value >= 0;
    if (i?.k !== 'op' || depth > 8 || type(v).lane === 'complex') return false;
    const op = i.op.split('.')[0];
    if (['abs', 'sqrt', 'exp', 'hypot'].includes(op)) return true;
    if (op === 'mul' && i.args[0] === i.args[1]) return true;
    const next = (a: V) => nonnegative(a, depth + 1);
    if (op === 'max') return i.args.some(next);
    const args = op === 'pow' ? [i.args[0]] : i.args;
    return ['add', 'mul', 'pow'].includes(op) && args.every(next);
  };
  /** The values `>= 0` where the condition `c` is true: the operand of a
   *  comparison with a constant `>= 0` below it, and those of each operand
   *  of an `and`. */
  const guards = (c: V, depth = 0): V[] => {
    const i = index.def.get(c);
    if (i?.k !== 'op' || depth > 8) return [];
    const op = i.op.split('.')[0];
    if (op === 'and') return i.args.flatMap((a) => guards(a, depth + 1));
    const [lo, hi] =
      op === 'lt' || op === 'le' ? i.args : i.args.slice().reverse();
    const bound = index.def.get(lo);
    return ['lt', 'le', 'gt', 'ge'].includes(op) &&
      bound?.k === 'const' &&
      typeof bound.value.value === 'number' &&
      bound.value.value >= 0
      ? [hi]
      : [];
  };

  /** Whether the real value `v` is `> 0`: a constant `> 0`, or an input
   *  whose declared type excludes 0 and below (`p.signs`). Not an `exp`,
   *  which underflows to 0. */
  const positive = (v: V): boolean => {
    if (p.signs?.get(v) === 'positive') return true;
    const i = index.def.get(v);
    return (
      i?.k === 'const' && typeof i.value.value === 'number' && i.value.value > 0
    );
  };

  /** The number of reads of each value by an `eq` or a `ne` with the
   *  constant 0, made at the first use. */
  let zeroTests: Map<V, number> | undefined;
  /** Whether the floor remainder `i` (`mod.int(a, c)`) is the truncated
   *  remainder `a % c`: `c` is an integer constant other than 0, and either
   *  every read of the value compares it with 0 (the two remainders are 0
   *  together, for each sign of `a` and of `c`), or `a` is `nonnegative()`
   *  and `c > 0` (the two are equal). A value with no counted read keeps
   *  the helper: `index.uses` does not count a read as a length of a
   *  type. */
  const truncates = (i: Instr & { k: 'op' }): boolean => {
    const d = index.def.get(i.args[1]);
    const c = d?.k === 'const' ? d.value.value : undefined;
    if (typeof c === 'number' && !Number.isInteger(c)) return false;
    if (typeof c !== 'number' && typeof c !== 'bigint') return false;
    if (c === 0 || c === 0n) return false;
    if (c > 0 && nonnegative(i.args[0])) return true;
    if (zeroTests === undefined) {
      zeroTests = new Map();
      const zero = (v: V) => {
        const z = index.def.get(v);
        return (
          z?.k === 'const' && (z.value.value === 0 || z.value.value === 0n)
        );
      };
      for (const t of new Set(index.def.values())) {
        if (t.k !== 'op' || (t.op !== 'eq' && t.op !== 'ne')) continue;
        if (t.args.length !== 2) continue;
        const [x, y] = t.args;
        const tested = zero(y) ? x : zero(x) ? y : undefined;
        if (tested !== undefined)
          zeroTests.set(tested, (zeroTests.get(tested) ?? 0) + 1);
      }
    }
    const reads = index.uses.get(i.out) ?? 0;
    return reads > 0 && zeroTests.get(i.out) === reads;
  };

  /** The text of `op` applied to the texts of `operands`; `$#k` is the
   *  length of the list operand `k` of `i`. An operation whose operand 0 is
   *  `positive()` is spelled `<op>.positive`, one whose operand 0 is
   *  `nonnegative()` `<op>.nonnegative`, when the target has that spelling.
   *  A floor remainder that `truncates()` is spelled `<op>.trunc`, when the
   *  target has that spelling. */
  const spell = (
    op: string,
    operands: (k: number) => string,
    i?: Instr & { k: 'op' }
  ): string => {
    const refined = [
      [`${op}.trunc`, () => i!.op === 'mod.int' && truncates(i!)],
      [`${op}.positive`, positive],
      [`${op}.nonnegative`, nonnegative],
    ] as const;
    const spelling = spellingOf(
      syntax,
      (i !== undefined &&
        refined.find(
          ([name, proves]) =>
            syntax.ops[name] !== undefined && proves(i.args[0])
        )?.[0]) ||
        op
    );
    if (spelling === undefined)
      throw new Error(`slice printer: no spelling for the operation \`${op}\``);
    if (i !== undefined && spelling.text === ARITHMETIC.add) {
      // `a + (-c)` and `(-c) + a` are `a - c`, the same IEEE value.
      for (const [k, other] of [
        [1, 0],
        [0, 1],
      ] as const) {
        const def = index.def.get(i.args[k]);
        if (def?.k !== 'const') continue;
        const literal = def.value;
        if (
          (literal.lane === 'real' || literal.lane === 'integer') &&
          typeof literal.value === 'number' &&
          Number.isFinite(literal.value) &&
          (literal.value < 0 || Object.is(literal.value, -0))
        )
          return `(${operands(other)} - ${syntax.constant({
            ...literal,
            value: -literal.value,
          })})`;
      }
      // An inlined negation of a scalar: `a + (-b)` is `a - b`, and
      // `(-a) + b` is `b - a`, the same IEEE value (negation is exact and
      // addition commutes). An inlined value is pure (`inlinedValues()`),
      // so reading `b` before `a` changes nothing.
      const negated = (v: V): V | undefined => {
        const d = index.def.get(v);
        return d?.k === 'op' &&
          inlined.has(v) &&
          spellingOf(syntax, d.op)?.text === ARITHMETIC.neg
          ? d.args[0]
          : undefined;
      };
      const subtrahend = (v: V) => {
        const t = use(v);
        return t.startsWith('-') ? `(${t})` : t;
      };
      // An inlined product of a scalar by a negative constant:
      // `a + ((-c) * y)` is `a - (c * y)`, the same IEEE value (the product
      // of `-c` is the negation of the product of `c`, in every rounding
      // to nearest, and `a + (-p)` is `a - p`).
      const scaled = (v: V): string | undefined => {
        const d = index.def.get(v);
        if (
          d?.k !== 'op' ||
          !inlined.has(v) ||
          d.args.length !== 2 ||
          type(v).shape.length !== 0 ||
          spellingOf(syntax, d.op)?.text !== ARITHMETIC.mul
        )
          return undefined;
        for (const k of [0, 1] as const) {
          const c = index.def.get(d.args[k]);
          if (c?.k !== 'const') continue;
          const literal = c.value;
          if (
            (literal.lane === 'real' || literal.lane === 'integer') &&
            typeof literal.value === 'number' &&
            Number.isFinite(literal.value) &&
            literal.value < 0
          ) {
            const factor = syntax.constant({
              ...literal,
              value: -literal.value,
            });
            const y = use(d.args[1 - k]);
            return k === 0 ? `(${factor} * ${y})` : `(${y} * ${factor})`;
          }
        }
        return undefined;
      };
      if (type(i.out).shape.length === 0) {
        const b = negated(i.args[1]);
        if (b !== undefined) return `(${operands(0)} - ${subtrahend(b)})`;
        const a = negated(i.args[0]);
        if (a !== undefined) return `(${operands(1)} - ${subtrahend(a)})`;
        const pb = scaled(i.args[1]);
        if (pb !== undefined) return `(${operands(0)} - ${pb})`;
        const pa = scaled(i.args[0]);
        if (pa !== undefined) return `(${operands(1)} - ${pa})`;
      }
    }
    for (const h of spelling.helpers) helpers.add(syntax.helpers[h]);
    return spelling.text
      .replace(/\$#(\d)/g, (_, k) => length(type(i!.args[Number(k)]).shape[0]!))
      .replace(/\$(\d)/g, (_, k) => operands(Number(k)));
  };

  /** The text of an instruction that defines one value. */
  const text = (i: Instr): string => {
    switch (i.k) {
      case 'const':
        return syntax.constant(i.value);
      case 'list':
        return syntax.list(
          i.args.map(type(i.out).lane === 'sum' ? useAsArm : use),
          type(i.out),
          tagTuple(type(i.out))
        );
      case 'numbers':
        // Each element as the constant that the lowering of the number
        // gives (`number()` of `lower.ts`).
        return syntax.list(
          i.values.map((value) =>
            syntax.constant(
              Number.isSafeInteger(value)
                ? { lane: 'integer', value }
                : { lane: 'real', value }
            )
          ),
          type(i.out)
        );
      case 'call': {
        const args = i.args.map(use);
        const buffer = buffers.get(i);
        if (buffer) args.push(buffer);
        return syntax.call(i.fn, args, i.args.map(type));
      }
      case 'op': {
        if (i.op === 'arr.from.fill') {
          const slot = slots?.indexOf(i.out) ?? -1;
          if (slot >= 0 || output?.array === i.out)
            return syntax.cells!.make(
              use(i.args[0]),
              use(i.args[1]),
              use(i.args[2]),
              slot >= 0 ? slot : undefined
            );
        }
        if (output && i.op === 'arr.set' && i.args[0] === output.array)
          return spell(
            i.op,
            (k) =>
              k === 2 ? syntax.cells!.number(use(i.args[k])) : use(i.args[k]),
            i
          );
        const carried = i.op === 'arr.get' && previous.get(i.out);
        if (carried)
          return syntax.cells!.read(
            carried,
            spell(i.op, (k) => use(i.args[k]), i)
          );
        // In a reversed list the same one-based read counts from the
        // opposite end. Zero and out-of-range indices still miss.
        if ((i.op === 'at' || i.op === 'atu') && reversed.has(i.args[0]))
          return spell(
            i.op,
            (k) => (k === 0 ? use(i.args[0]) : `(-(${use(i.args[1])}))`),
            i
          );
        // The Take build reads this element exactly once, in index
        // order. The printer can consume a cell at that read.
        if (i.op === 'elem') {
          const start = reversed.get(i.args[0])?.get(i.out);
          if (start !== undefined)
            return syntax.prefix!.take(
              use(i.args[0]),
              use(start),
              use(i.args[1])
            );
        }
        const shape = type(i.out);
        if (
          (i.op === 'field' || i.op === 'field.len') &&
          syntax.field !== undefined
        ) {
          const k = index.def.get(i.args[1]);
          if (k?.k !== 'const' || typeof k.value.value !== 'number')
            throw new Error(
              'slice printer: a field at an index that is not a constant'
            );
          const read = syntax.field(
            use(i.args[0]),
            k.value.value,
            type(i.args[0])
          );
          return i.op === 'field' ? read : syntax.length(read);
        }
        // A read of a list in storage is spelled `<op>.<storage kind>`.
        const held = i.args.length > 0 ? type(i.args[0]).storage : undefined;
        const op = held === undefined ? i.op : `${i.op}.${held}`;
        // An operation that reads a count as a number (`counters.ops`); an
        // integer constant is that number too (`v[0]`, not `v[Number(0n)]`).
        const numbered = held === undefined ? counters?.ops[i.op] : undefined;
        const numbers = i.args.map((a) => {
          if (numbered === undefined) return undefined;
          const c = index.def.get(a);
          return c?.k === 'const' &&
            c.value.lane === 'integer' &&
            Number.isSafeInteger(c.value.value)
            ? String(c.value.value)
            : counts.get(a)?.number;
        });
        if (
          numbered !== undefined &&
          numbers.some((n) => n !== undefined) &&
          i.args.every(
            (a, k) =>
              numbers[k] !== undefined ||
              type(a).lane !== 'integer' ||
              type(a).shape.length > 0
          )
        )
          return fill(numbered, (k) => numbers[k] ?? use(i.args[k]));
        if (
          !threads(rows, p, i) ||
          (syntax.nativeVectors && nativeVectorArithmetic(p, i))
        )
          return spell(op, (k) => use(i.args[k]), i);
        if (syntax.map === undefined)
          throw new Error(
            `slice printer: an element-wise \`${i.op}\` on a target without them`
          );
        // A plain `elem`: a list in storage is on GLSL only, which has no
        // `map` (no target reaches this with one).
        return syntax.map(shape.shape.map(length), (ix) => element(i, ix));
      }
    }
    throw new Error(`slice printer: ${i.k} is not a value`);
  };

  /** The text of the element at the indices `ix` of the element-wise
   *  operation `i`; an inlined operand is such an operation (`fuses()`). */
  const element = (i: Instr & { k: 'op' }, ix: string[]): string =>
    spell(i.op, (k) => {
      const a = i.args[k];
      if (type(a).shape.length === 0) return use(a);
      if (inlined.has(a))
        return element(index.def.get(a) as Instr & { k: 'op' }, ix);
      // An index of `map` is a number.
      const elem = counters?.ops.elem;
      return ix.reduce(
        (l, j) =>
          elem === undefined
            ? spell('elem', (m) => (m === 0 ? l : j))
            : fill(elem, (m) => (m === 0 ? l : j)),
        use(a)
      );
    });

  /** The wait of the promise `p` in the asynchronous text: the caller's
   *  state is set when the program leaves the thread (`_run.s`), and the
   *  program's when it continues, with the value or the rejection
   *  (`_run.r`). */
  const awaited = (promise: string) =>
    `_run.r(await _run.s(${promise}).then(_run.ok, _run.fail))`;
  /** The text of the call `i`: at a waiting position of the asynchronous
   *  text, the wait of the `async` copy of a function that waits. */
  const callText = (i: Instr & { k: 'call' }, waiting: boolean): string =>
    waiting && wait?.waits.has(i.fn) === true
      ? awaited(syntax.call(`${i.fn}$async`, i.args.map(use)))
      : text(i);

  /** The last instruction of the body `r` of a filter, when it is the `if`
   *  that computes the element under the condition of the filter and only
   *  the filter reads its value (`imageFilter()` of `passes.ts`). */
  const keptImage = (r: Region): (Instr & { k: 'if' }) | undefined => {
    const i = r.body.at(-1);
    return i?.k === 'if' &&
      i.outs.length === 1 &&
      i.cond === r.yields[0] &&
      i.outs[0] === r.yields[1] &&
      index.uses.get(i.outs[0]) === 1
      ? i
      : undefined;
  };

  /** `waiting`: the asynchronous text (`wait`), at a waiting position.
   *  `open`: the first instruction of the kept group whose body is `r`. */
  const body = (
    r: Region,
    depth: number,
    waiting = false,
    returnedCall?: Instr,
    open?: Instr
  ): string[] => {
    const lines: string[] = [];
    // The indentation stops at 16 levels: the text of a nest of depth d
    // would otherwise grow as d^2.
    const line = (s: string, d = depth) =>
      lines.push('  '.repeat(Math.min(d, 16)) + s);
    const nested = (
      inner: Region,
      targets: string[],
      carried: boolean,
      innerWaiting = waiting,
      outputs?: readonly V[]
    ) => {
      lines.push(...body(inner, depth + 1, innerWaiting));
      // A loop body's yield can read a carried variable that an earlier
      // assignment wrote: with more than one, each value is read first.
      if (!carried || targets.length === 1) {
        targets.forEach((t, j) => {
          const read =
            outputs && type(outputs[j]).lane === 'sum' ? useAsArm : use;
          line(`${t} = ${read(inner.yields[j])};`, depth + 1);
        });
        return;
      }
      const temps = inner.yields.map((y, j) => {
        line(syntax.declare(type(y), `${targets[j]}_next`, use(y)), depth + 1);
        return `${targets[j]}_next`;
      });
      temps.forEach((t, j) => line(`${targets[j]} = ${t};`, depth + 1));
    };
    /** Count the index `v` with the number `n` from the first index `lo`
     *  (none: the number is the index), from the next line, the first of
     *  the body. The function returned, once the lines of the body are
     *  printed, declares the index there when they read its value. */
    const count = (v: V, n: string, lo?: string) => {
      const at = lines.length;
      const c = {
        ...(lo === undefined ? { number: n } : {}),
        value: counters!.value(n, lo),
        read: false,
      };
      counts.set(v, c);
      return () => {
        if (c.read)
          lines.splice(
            at,
            0,
            '  '.repeat(Math.min(depth + 1, 16)) +
              syntax.declare(type(v), label(v), c.value)
          );
      };
    };
    // The instructions of a kept group, which `group()` prints.
    let skip = 0;
    for (const i of r.body) {
      if (skip > 0) {
        skip -= 1;
        continue;
      }
      const group = open === i ? undefined : groups?.get(i);
      if (group !== undefined) {
        skip = group.body.length - 1;
        const flag = `_kept${group.id}`;
        kept.push(`${flag} = false`);
        line(`if (!${flag}) {`);
        const inner: Region = { params: [], body: [...group.body], yields: [] };
        lines.push(...body(inner, depth + 1, waiting, undefined, i));
        for (const v of group.body.flatMap(outsOf)) {
          if (inlined.has(v) || once?.has(v)) continue;
          const own = `${flag}_v${v}`;
          line(`${own} = ${name(v)};`, depth + 1);
          names.set(v, own);
          keptValues.add(v);
          kept.push(own);
        }
        line(`${flag} = true;`, depth + 1);
        line('}');
        continue;
      }
      if (
        fx.of(i) === 'effectful' &&
        (i.k === 'op' || i.k === 'call' || i.k === 'region')
      )
        order.push({
          name: i.k === 'call' ? `call ${i.fn}` : i.op,
          args: i.args,
          outs: outsOf(i),
        });
      const lazy =
        i.k === 'if' && syntax.verdictIf !== undefined
          ? decidingArm(i)
          : undefined;
      if (
        i.k === 'if' &&
        syntax.verdictIf !== undefined &&
        (!decided || lazy?.pure === true)
      ) {
        // The condition is read more than once (three times in the three-way
        // form, twice in `verdictIf.lazy`): a value written at its use is
        // bound to a name first (a constant is its text).
        const v = syntax.verdictIf;
        let c = use(i.cond);
        if (inlined.has(i.cond) && index.def.get(i.cond)?.k !== 'const') {
          line(syntax.declare(type(i.cond), name(i.cond), c));
          c = name(i.cond);
        }
        if (lazy !== undefined) {
          const o = name(i.outs[0]);
          const [open, close] = v.lazy(c, o, lazy.decides);
          open.forEach((s) => line(s));
          nested(lazy.decides ? i.else : i.then, [`${o}_y`], false);
          close.forEach((s) => line(s));
          continue;
        }
        const arm = (k: string) => i.outs.map((o) => `${name(o)}_${k}`);
        i.outs.forEach((o) =>
          ['a', 'b'].forEach((k) =>
            line(syntax.declare(type(o), `${name(o)}_${k}`, undefined, true))
          )
        );
        line(v.first(c));
        nested(i.then, arm('a'), false);
        line('}');
        line(v.second(c));
        nested(i.else, arm('b'), false);
        line('}');
        i.outs.forEach((o, j) =>
          line(
            syntax.declare(
              type(o),
              name(o),
              v.join(c, arm('a')[j], arm('b')[j])
            )
          )
        );
      } else if (i.k === 'if') {
        i.outs.forEach((v) =>
          line(syntax.declare(type(v), name(v), undefined, true))
        );
        const c = use(i.cond);
        line(`if (${decided ? syntax.verdictIf!.decided(c) : c}) {`);
        const facts = guards(i.cond).filter((v) => !guarded.has(v));
        facts.forEach((v) => guarded.add(v));
        nested(i.then, i.outs.map(name), false, waiting, i.outs);
        facts.forEach((v) => guarded.delete(v));
        line('} else {');
        nested(i.else, i.outs.map(name), false, waiting, i.outs);
        line('}');
      } else if (i.k === 'loop') {
        if (scratch?.size && !i.parallel && !i.window) {
          for (const call of i.body.body) {
            if (call.k !== 'call') continue;
            const count = scratch.get(call.fn)?.length;
            if (!count) continue;
            const buffer = `${label(i.body.params[0])}_scratch${buffers.size}`;
            line(syntax.cells!.reserve(buffer, count));
            buffers.set(call, buffer);
          }
        }
        const cells = syntax.cells
          ? cellRecurrences(i, r, index, syntax.cells.sites)
          : [];
        for (const { array, read, seed } of cells) {
          const local = `${name(read)}_prev`;
          previous.set(read, local);
          line(syntax.cells!.guard(use(array), local));
          line(syntax.declare(type(seed), local, use(seed), true));
        }
        const plan = syntax.prefix && prefixPlan(i, p, index);
        if (plan) {
          reversed.set(i.body.params[2], plan.takes);
          plan.steps.forEach((step, instr) => prefixes.set(instr, step));
        }
        const result = type(i.outs[0]);
        const update = index.def.get(i.body.yields[0]);
        const width = result?.shape[0];
        const privateList =
          syntax.updateList !== undefined &&
          i.outs.length === 1 &&
          !i.passes &&
          !i.parallel &&
          i.exit === undefined &&
          i.window === undefined &&
          result?.lane === 'real' &&
          result.shape.length === 1 &&
          typeof width === 'number' &&
          width > 0 &&
          width < 2 ** 32 &&
          update?.k === 'op' &&
          i.body.body.includes(update) &&
          inlined.has(update.out) &&
          fuses(rows, p, update, i) &&
          i.body.body.every((x) => fx.speculatable(x));
        // Take ownership only of a fresh allocation in this region.
        // Hoisting can give a single-use initializer to an inner loop
        // that runs repeatedly over the same array.
        const fresh = (v: V): boolean => {
          const initial = index.def.get(v);
          return (
            index.uses.get(v) === 1 &&
            !once?.has(v) &&
            !keptValues.has(v) &&
            initial !== undefined &&
            r.body.includes(initial) &&
            (initial.k === 'list' ||
              initial.k === 'numbers' ||
              (initial.k === 'region' && initial.op === 'build'))
          );
        };
        const copyInitial = privateList && !fresh(i.init[0]);
        const seeds = new Map<number, string>();
        if (syntax.append && !plan)
          i.outs.forEach((v, j) => {
            if (shared.get(i)?.has(j)) return;
            const grown = appendPlan(i, j, p, index, fx);
            if (grown === undefined) return;
            const seed = fresh(i.init[j]) ? undefined : `${name(v)}_seed`;
            if (seed !== undefined) seeds.set(j, seed);
            grown.steps.forEach((step, x) => appends.set(x, { ...step, seed }));
            grown.inner.forEach((k, x) =>
              shared.set(x, (shared.get(x) ?? new Set()).add(k))
            );
            grown.reads.forEach((x) => inlined.delete(x));
          });
        // A carried value has one variable: the result of the loop, which
        // the body reads as its parameter.
        i.outs.forEach((v, j) => {
          names.set(i.body.params[j + 1], name(v));
          const read = type(v).lane === 'sum' ? useAsArm : use;
          let seed = read(i.init[j]);
          const shareable = seeds.get(j);
          if (shareable !== undefined) {
            line(syntax.declare(type(v), shareable, seed));
            seed = shareable;
          }
          const initial = plan && j === 1 ? syntax.prefix!.start(seed) : seed;
          line(
            syntax.declare(
              type(v),
              name(v),
              copyInitial ? `(${initial}).slice()` : initial,
              !privateList
            )
          );
        });
        // A pool loop of the asynchronous text: the driver runs it on the
        // pool, or gives `undefined` and the loop runs in order (README,
        // "Batches and `runAsync()`").
        const pooled = waiting ? wait?.loops.get(i) : undefined;
        const k = label(i.body.params[0]);
        if (pooled !== undefined)
          line(
            `const ${k}_p = _run.loop(${pooled.id}, ${use(i.lo)}, ${use(i.hi)}, [${pooled.passed.map(use).join(', ')}], [${pooled.lists.map(use).join(', ')}]);`
          );
        if (pooled !== undefined) line(`if (${k}_p === undefined) {`);
        const lo = index.def.get(i.lo);
        const hi = index.def.get(i.hi);
        const start = lo?.k === 'const' ? lo.value.value : undefined;
        const end = hi?.k === 'const' ? hi.value.value : undefined;
        const short =
          syntax.shortLoop !== undefined &&
          !i.passes &&
          !i.parallel &&
          i.exit === undefined &&
          i.window === undefined &&
          typeof start === 'number' &&
          typeof end === 'number' &&
          Number.isSafeInteger(start) &&
          Number.isSafeInteger(end) &&
          end < Number.MAX_SAFE_INTEGER &&
          end - start < 1024
            ? syntax.shortLoop(
                counters ? `${k}_i` : k,
                start,
                Math.max(0, end - start + 1)
              )
            : undefined;
        if (short !== undefined) line(short.open);
        else
          syntax
            .loopOpen(
              k,
              use(i.lo),
              use(i.hi),
              i.passes === true,
              i.exit === undefined ? undefined : name(i.outs[i.exit]),
              i.window === undefined
                ? undefined
                : [use(i.window[0]), use(i.window[1])]
            )
            .forEach((s) => line(s));
        // A short loop counts from its first index, a loop from 0.
        const declareIndex =
          counters &&
          count(
            i.body.params[0],
            `${k}_i`,
            short !== undefined || start === 0 ? undefined : `${k}_lo`
          );
        if (privateList) {
          lines.push(...body(i.body, depth + 1, waiting));
          syntax.updateList!(name(i.outs[0]), width, (k) =>
            element(update, [k])
          ).forEach((s) => line(s, depth + 1));
        } else
          nested(
            i.body,
            i.outs.map(name),
            true,
            waiting && !i.parallel,
            i.outs
          );
        for (const { read, store } of cells)
          line(`${previous.get(read)} = ${use(store)};`, depth + 1);
        declareIndex?.();
        line('}');
        if (short?.close !== undefined) line(short.close);
        if (plan)
          line(
            syntax.prefix!.finish(
              name(i.outs[1]),
              plan.takes.size > 0 ? name(i.outs[0]) : undefined
            )
          );
        if (pooled !== undefined) {
          line('} else {');
          line(`  const ${k}_s = ${awaited(`${k}_p`)};`);
          i.outs.forEach((v, j) =>
            line(`  ${name(v)} = _run.addNumber(${name(v)}, ${k}_s, ${j});`)
          );
          pooled.lists.forEach((l, m) =>
            line(`  _run.addList(${use(l)}, ${k}_s, ${i.outs.length + m});`)
          );
          line('}');
          line(`_run.finishLoop(${pooled.id});`);
        }
      } else if (i.k === 'region') {
        if (output?.copy === i) line(syntax.cells!.finish(use(output.array)));
        const step = prefixes.get(i);
        if (step === null) continue; // A tail consumed by the update.
        if (step) {
          const list = name(step.stack);
          const items = Array.from(
            { length: step.width },
            (_, j) => `${use(step.prefix)}[${j}]`
          );
          syntax
            .prefix!.update(
              list,
              use(step.kept),
              step.drop,
              items,
              reversed.get(step.stack)!.size > 0
            )
            .forEach((s) => line(s));
          line(syntax.declare(type(i.outs[0]), name(i.outs[0]), list));
          continue;
        }
        const grown = appends.get(i);
        if (grown !== undefined) {
          const { own, guard, push, open } = syntax.append!;
          const list = name(i.outs[0]);
          const size = use(i.args[0]);
          line(guard(size));
          line(
            syntax.declare(
              type(i.outs[0]),
              list,
              own(use(grown.list), grown.seed)
            )
          );
          const { literal, tail } = grown;
          if (literal !== undefined) {
            const items = Array.from(
              { length: literal.width },
              (_, j) => `${use(literal.list)}[${j}]`
            );
            line(push(list, items));
          } else {
            // With `counters`, the loop counts with the number `k_i`.
            const k = counters ? `${label(grown.index)}_i` : name(grown.index);
            line(open(k, use(grown.length), size));
            const declareIndex = counters ? count(grown.index, k) : undefined;
            lines.push(...body(tail, depth + 1));
            line(push(list, [use(tail.yields[0])]), depth + 1);
            declareIndex?.();
            line('}');
          }
          continue;
        }
        const [inner] = i.regions;
        const pooled = waiting ? wait?.loops.get(i) : undefined;
        const out = name(i.outs[0]);
        const local = `${out}_serial`;
        if (pooled !== undefined) {
          line(`let ${out};`);
          line(
            `const ${out}_p = _run.loop(${pooled.id}, 0, (${use(i.args[0])}) - 1, [${pooled.passed.map(use).join(', ')}], []);`
          );
          line(`if (${out}_p === undefined) {`);
        }
        const counted = counters?.regions.includes(i.op) === true;
        const s = syntax.regions[i.op]({
          outs: pooled === undefined ? i.outs.map(name) : [local],
          args: i.args.map(use),
          params: inner.params.map((v, j) =>
            counted && j === 0 ? `${label(v)}_i` : name(v)
          ),
          pieces: i.pieces,
          ...(i.trig === undefined ? {} : { trig: i.trig }),
          ...(i.regions.length > 1 ? { closed: true } : {}),
        });
        s.open.forEach((x) => line(x));
        const declareIndex = counted
          ? count(inner.params[0], `${label(inner.params[0])}_i`)
          : undefined;
        const image = s.kept && keptImage(inner);
        if (image !== undefined) {
          const before = inner.body.slice(0, -1);
          lines.push(...body({ ...inner, body: before }, depth + 1));
          line(`if (${use(image.cond)}) {`, depth + 1);
          const facts = guards(image.cond).filter((v) => !guarded.has(v));
          facts.forEach((v) => guarded.add(v));
          lines.push(...body(image.then, depth + 2));
          line(s.kept!.store(use(image.then.yields[0])), depth + 2);
          facts.forEach((v) => guarded.delete(v));
          line('}', depth + 1);
          declareIndex?.();
          s.kept!.close.forEach((x) => line(x));
          continue;
        }
        lines.push(...body(inner, depth + 1));
        const last = i.regions[i.regions.length - 1];
        if (last !== inner) {
          s.between!(inner.yields.map(use)).forEach((x) => line(x));
          lines.push(...body(last, depth + 1));
        }
        s.close(last.yields.map(use)).forEach((x) => line(x));
        declareIndex?.();
        if (pooled !== undefined) {
          line(`  ${out} = ${local};`);
          line('} else {');
          line(`  ${out} = _run.joinSlices(${awaited(`${out}_p`)});`);
          line('}');
          line(`_run.finishLoop(${pooled.id});`);
        }
      } else if (i.k === 'call' && i === returnedCall) {
        line(`return ${callText(i, waiting)};`);
      } else if (i.k === 'call' && i.outs.length === 2) {
        // The list, then its length (`lower-functions.ts`).
        const [n, list] = i.outs.map(name);
        line(syntax.declare(type(i.outs[1]), list, callText(i, waiting)));
        line(syntax.declare(type(i.outs[0]), n, syntax.length(list)));
      } else if (i.k === 'call' && i.outs.length !== 1) {
        throw new Error('slice printer: a call with several results');
      } else {
        const out = outsOf(i)[0];
        if (once?.has(out)) onceText.set(out, [name(out), text(i)]);
        else if (!inlined.has(out))
          line(
            syntax.declare(
              type(out),
              name(out),
              i.k === 'call' ? callText(i, waiting) : text(i)
            )
          );
      }
    }
    return lines;
  };

  const returned = (f: IRFunction): string[] => {
    slots = scratch?.get(f.name);
    output = syntax.cells && scanOutput(f, index, syntax.cells.sites);
    decided = cyclic?.has(f.name) ?? false;
    const ys = f.body.yields;
    const waiting = wait !== undefined;
    // A record result of the entry is converted once, there: each is read
    // through a name.
    const named: string[] = [];
    const result = (y: V, k: number): string => {
      const t = type(y);
      if (f.name !== p.entry || t.lane !== 'record') return use(y);
      const r = `_record${k}`;
      const text = syntax.record?.(r, t);
      if (text === undefined) return use(y);
      named.push(`  const ${r} = ${use(y)};`);
      return text;
    };
    if (f.tuple === true && syntax.retTuple !== undefined) {
      const lines = body(f.body, 1, waiting);
      const values = ys.map(result);
      return [...lines, ...named, '  ' + syntax.retTuple(values)];
    }
    if (f.results.length !== 1)
      throw new Error('slice printer: a function with several results');
    const last = f.body.body.at(-1);
    if (
      syntax.returnEntryCall &&
      f.name === p.entry &&
      f.literal !== true &&
      !waiting &&
      groups === undefined &&
      last?.k === 'call' &&
      last.outs.length === 1 &&
      ys[0] === last.outs[0] &&
      !once?.has(ys[0]) &&
      type(ys[0]).lane !== 'record'
    )
      return body(f.body, 1, false, last);
    const lines = body(f.body, 1, waiting);
    const value = result(ys[0], 0);
    return [...lines, ...named, `  return ${value};`];
  };
  // The entry first: `order` follows `p.functions`, whose first is the entry.
  const statements = returned(entry);
  const main = [
    ...[...inputBindings]
      .filter(([v]) => inputsRead.has(v))
      .map(([v, text]) => '  ' + syntax.declare(type(v), `v${v}`, text)),
    ...statements,
  ];
  const functions = p.functions
    .filter(
      (f) =>
        f.name !== p.entry && (wait === undefined || wait.waits.has(f.name))
    )
    .map((f) => {
      const params = f.body.params.map((v) => ({
        name: name(v),
        type: type(v),
      }));
      if (wait === undefined)
        return syntax.fn(
          f.name,
          params,
          f.results[0],
          returned(f),
          scratch?.has(f.name)
        );
      return [
        `const ${f.name}$async = async (${params.map((x) => x.name).join(', ')}) => {`,
        'try {',
        ...returned(f),
        '} finally { _run.d(); }',
        '};',
      ].join('\n');
    });
  return {
    body: main,
    functions,
    helpers: [...helpers],
    order,
    once: onceText,
    kept,
  };
}
