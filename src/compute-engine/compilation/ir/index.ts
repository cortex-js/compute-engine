/**
 * The slice compiler: a table-driven compiler with an SSA representation
 * and thin printers (JavaScript, GLSL ES 3.00, interval JavaScript);
 * `compile()` reaches it through the adapters. See `README.md`.
 *
 * The pipeline: `lower()` (the one walk, which declines what the slice does
 * not compile) → the warnings of the random frames → the passes →
 * `verify()` → the target's profile check → a printer (whose order of
 * effectful instructions is checked against the IR's). With the checks on
 * (`setPassChecks()`, on in the test suite), the program is also verified
 * after the lowering and after each pass.
 *
 * The tables (`OPERATORS`, the printers' spellings) are frozen; `extend`
 * adds rows and spellings for one compilation. Nothing persists between
 * two compilations.
 */

import type { Expression } from '../../global-types.js';
import { arrayStorageKind } from '../../../common/type/array-storage.js';
import {
  Decline,
  hostCallOp,
  hostVarOp,
  isHostCallOp,
  lower,
} from './lower.js';
import { UNSUPPORTED_MODE } from './lower-context.js';
import { capabilitiesOf } from './capabilities.js';
import {
  readsOnly,
  searchNeedle,
  TEXT_LIST_MAKERS,
  TEXT_LIST_READS,
} from './lower-strings.js';
import { readsVarsObject, sampledKeys } from '../vars-inputs.js';
import { passChecksOn, SliceInternalError, verify } from './verify.js';
import {
  ALL_PASSES,
  runPasses,
  SCALARIZE_LIMIT,
  type PassOptions,
} from './passes.js';
import {
  bigintFold,
  bigintRows,
  JS,
  JS_BIGINT,
  printJavaScript,
  type JavaScriptResult,
} from './print-js.js';
import {
  GLSL,
  isVectorArray,
  printGlsl,
  type GlslResult,
} from './print-glsl.js';
import {
  INTERVAL_ROWS,
  dropClosedForms,
  JS_INTERVAL,
  printInterval,
  type IntervalPrinted,
} from './print-interval.js';
import { spellingOf, type Spelling, type Syntax } from './print.js';
import {
  checkStoredRemainders,
  dropCellChecks,
  dropDividendChecks,
} from './dividends.js';
import { narrow } from './narrow.js';
import { outline, type Outline } from './outline.js';
import type { ParallelLoopFallbackReason } from '../types.js';
import { plain } from './plain.js';
import { effects, effectTrace, sameTrace } from './effects.js';
import {
  deepFreeze,
  LIST_LOCAL_OPS,
  OPERATORS,
  regionRow,
  rowOfOp,
  type OperatorRow,
} from './operators.js';
import {
  argsOf,
  entryOf,
  holdsFunction,
  isRecord,
  lengthValues,
  mapDirectArgs,
  outsOf,
  recursiveFunctions,
  regionsOf,
  typeToString,
  useIndex,
  vectorRecord,
  fieldValueType,
  type FieldType,
  type IRType,
  type Instr,
  nativeVectorArithmetic,
  type Lane,
  type Program,
  type Region,
  type V,
} from './ir.js';

export { Decline } from './lower.js';
export { OPERATORS } from './operators.js';
export { verify } from './verify.js';
export type { Program } from './ir.js';

export type Target = 'javascript' | 'glsl';

/** What a target can hold and print. The one check before printing,
 *  `admits()`, reads only this. */
export type Profile = {
  readonly lanes: readonly Lane[];
  /** The deepest list. */
  readonly rank: number;
  readonly runtimeLengths: boolean;
  readonly draws: boolean;
  readonly frames: boolean;
  readonly recursion: boolean;
  /** Element-wise operations on lists; without, `scalarize` runs first. */
  readonly elementwise: boolean;
  /** The lanes of which no list is held: on GLSL, a list of colours or of
   *  complex numbers (a `vec4` or a `vec2` has no array of its own here);
   *  on JavaScript, a list of lists of rows. A list of strings is admitted
   *  by the rule of `stringListRefusal()`. */
  readonly scalarLanes: readonly Lane[];
  /** A list of rank 2 is held when its two lengths are constants and its
   *  rows have 2 to 4 elements: on GLSL an array of vectors (`vec2[3]`, a
   *  list of points). */
  readonly vectorArrays?: boolean;
  /** Of the lane `record`, only a record that is a vector
   *  (`vectorRecord()`): on GLSL a `vec2` to a `vec4`, the value of a
   *  nominal tuple type of two to four numbers. */
  readonly vectorRecords?: boolean;
  /** The operations whose value is admitted only as the result of the
   *  entry, each with the cause of a refusal elsewhere: on JavaScript a
   *  list of rows of different lengths (the lane `rows`) that `Chunk` or `Partition` makes
   *  is read by no operation (an input of the lane is read by `rows.at`). */
  readonly resultOnly?: Readonly<Record<string, string>>;
  /** The spellings of the IR operations and of the region rows. */
  readonly syntax: Syntax;
};

export const TARGETS: Readonly<Record<Target, Profile>> = deepFreeze({
  javascript: {
    lanes: [
      'real',
      'integer',
      'boolean',
      'complex',
      'color',
      'string',
      'rows',
      'record',
      'nothing',
      'array',
      'object',
      'stringList',
      'boxedList',
      'characterList',
      'boxedDictionary',
      'sum',
      'held',
      'callable',
      'variant',
    ],
    rank: Infinity,
    runtimeLengths: true,
    draws: true,
    frames: true,
    recursion: true,
    elementwise: true,
    // A list of records is of the lane `record` (README, "Records").
    scalarLanes: [
      'rows',
      'nothing',
      'object',
      'stringList',
      'boxedList',
      'characterList',
      'boxedDictionary',
    ],
    resultOnly: Object.fromEntries(
      ['rows.chunk', 'rows.partition', 'rows.pair'].map((op) => [
        op,
        '`Chunk` or `Partition` with rows of different lengths, other than as the result of the program',
      ])
    ),
    syntax: JS,
  },
  glsl: {
    lanes: [
      'real',
      'integer',
      'boolean',
      'complex',
      'color',
      'array',
      'record',
    ],
    rank: 1,
    runtimeLengths: false,
    draws: false,
    frames: false,
    recursion: false,
    elementwise: false,
    scalarLanes: ['color', 'complex', 'array', 'record'],
    vectorArrays: true,
    vectorRecords: true,
    syntax: GLSL,
  },
});

/** What `profile` cannot hold or print in `p` (the head of the operator
 *  when there is one, the text of the node of a region when it has one,
 *  and the cause), or `undefined`. */
export type Refusal = {
  readonly head?: string;
  readonly site?: string;
  readonly cause: string;
};

/** The lane of a field of the record type `t`, at any depth, that is not
 *  one of `lanes`, or `undefined`. */
function refusedField(t: FieldType, lanes: readonly Lane[]): Lane | undefined {
  for (const f of t.fields ?? []) {
    if (!lanes.includes(f.lane)) return f.lane;
    const inner = refusedField(f, lanes);
    if (inner !== undefined) return inner;
  }
  return undefined;
}

export function admits(
  p: Program,
  profile: Profile,
  rows: readonly OperatorRow[] = OPERATORS
): Refusal | undefined {
  const entry = entryOf(p);
  // Read by the `resultOnly` check only.
  let uses: ReturnType<typeof useIndex>['uses'] | undefined;
  const type = (t: IRType, what: string): Refusal | undefined => {
    if (
      !profile.lanes.includes(t.lane) ||
      (t.lane === 'record' &&
        profile.vectorRecords === true &&
        vectorRecord(t) === undefined)
    )
      return { cause: `${what}: the lane ${t.lane}` };
    // A field of a record holds a value of an admitted lane too: in the
    // `bigint` mode, a field declared `real` declines as a real does.
    const field = refusedField(t, profile.lanes);
    if (field !== undefined)
      return { cause: `${what}: a field of the lane ${field}` };
    if (profile.scalarLanes.includes(t.lane) && t.shape.length > 0)
      return {
        cause: `${what}: a list of ${t.lane === 'color' ? 'colours' : t.lane === 'string' ? 'strings' : t.lane === 'rows' ? 'lists of rows' : t.lane === 'record' ? 'records' : t.lane === 'nothing' ? 'Nothing' : t.lane === 'array' ? 'arrays' : t.lane === 'object' ? 'objects' : 'complex numbers'}`,
      };
    if (
      t.shape.length > profile.rank &&
      !(profile.vectorArrays === true && isVectorArray(t))
    )
      return { cause: `${what}: a list of rank ${t.shape.length}` };
    const n = lengthValues(t)[0];
    if (n !== undefined && !profile.runtimeLengths) {
      const k = entry.body.params.indexOf(n);
      // A length parameter has the name of its list.
      const f = p.functions.find((f) => f.body.params.includes(n));
      const list =
        k >= 0
          ? `\`${entry.paramNames[k]}\``
          : f !== undefined
            ? `parameter \`${f.paramNames[f.body.params.indexOf(n)]}\` of \`${f.source ?? f.name}\``
            : 'made by the program (a `Range` or a `Filter`)';
      return {
        cause: `the list ${list} has a run-time length: it needs a stated length (an input declared \`list<real^n>\`)`,
      };
    }
    return undefined;
  };
  const instr = (i: Instr): Refusal | undefined => {
    if (i.k === 'op') {
      if (i.op === 'draw' && !profile.draws)
        return { head: 'Random', cause: 'Random' };
      const head = rowOfOp(rows, i.op)?.row.head;
      // `scalarize` leaves an operation over a longer list element-wise.
      if (
        !profile.elementwise &&
        p.types[i.out].shape.length > 0 &&
        lengthValues(p.types[i.out]).length === 0 &&
        rowOfOp(rows, i.op)?.row.threads === true &&
        !(profile.syntax.nativeVectors && nativeVectorArithmetic(p, i))
      )
        return {
          head,
          cause: `an element-wise \`${head ?? i.op}\` over a list of more than ${SCALARIZE_LIMIT} elements`,
        };
      if (spellingOf(profile.syntax, i.op) === undefined)
        return {
          head,
          cause: `\`${head ?? i.op}\` (the operation \`${i.op}\`)`,
        };
      // An `at` that the passes left: its index can be out of range, where
      // the interpreter gives `Missing` and `_at` the number NaN.
      if (i.op === 'at' && p.types[i.args[0]].lane === 'color')
        return {
          head,
          cause: 'an index that can be out of range, of a list of colours',
        };
      const only = profile.resultOnly?.[i.op];
      if (
        only !== undefined &&
        !(
          entry.body.yields.includes(i.out) &&
          (uses ??= useIndex(p).uses).get(i.out) === 1
        )
      )
        return { head, cause: only };
    }
    if (i.k === 'region') {
      if (i.op === 'seeded' && !profile.frames)
        return {
          head: 'WithRandomSeed',
          site: i.site,
          cause: 'WithRandomSeed',
        };
      if (profile.syntax.regions[i.op] === undefined)
        return {
          site: i.site,
          cause: `the region \`${i.op}\` (a \`Map\`, a \`Filter\` or a \`Range\`)`,
        };
    }
    for (const v of outsOf(i)) {
      const m = type(p.types[v], typeToString(p.types[v]));
      if (m !== undefined) return m;
    }
    for (const r of regionsOf(i)) {
      const m = region(r);
      if (m !== undefined) return m;
    }
    return undefined;
  };
  const region = (r: Region): Refusal | undefined => {
    for (const v of r.params) {
      const m = type(p.types[v], 'a parameter');
      if (m !== undefined) return m;
    }
    for (const i of r.body) {
      const m = instr(i);
      if (m !== undefined) return m;
    }
    return undefined;
  };
  for (const f of p.functions) {
    const m = region(f.body);
    if (m !== undefined) return m;
  }
  if (profile.lanes.includes('string')) {
    // A missing integer key produces NaN in machine mode. Bigint
    // lookup can throw and cannot safely move across a branch.
    const m = stringListRefusal(p, profile.lanes.includes('real'));
    if (m !== undefined) return m;
  }
  if (profile.lanes.includes('nothing')) {
    const m = nothingRefusal(p);
    if (m !== undefined) return m;
  }
  if (p.types.some(holdsFunction)) {
    const m = functionFieldRefusal(p);
    if (m !== undefined) return m;
  }
  if (entry.tuple === true && profile.syntax.retTuple === undefined)
    return { head: 'Tuple', cause: 'a `Tuple` of elements of several shapes' };
  if (!profile.recursion) {
    const cyclic = recursiveFunctions(p.functions);
    if (cyclic.size > 0)
      return {
        cause: `a recursive function (\`${[...cyclic].join('`, `')}\`)`,
      };
  }
  return undefined;
}

/**
 * A value of the lane `nothing` (`Nothing`, `README.md`, "Records") is read
 * only as a field of a record that a `list` makes, or as an argument of a
 * call of a user function, whose parameter then has the lane `nothing`
 * (a parameter of type `any`, `held()` of `lower-functions.ts`) and is
 * read under the same rule: any other read of it, and a yield of it (an
 * arm, a carried value, the result of a function or of the entry),
 * refuses. A function value (`IRType.engine`; CE-1911) is read also as an
 * argument of a call of a function of the host. The passes run before, so a field read only by a type test
 * that the lowering decided is gone.
 */
function nothingRefusal(p: Program): Refusal | undefined {
  const nothing = (v: V) => p.types[v].lane === 'nothing';
  const refusal: Refusal = {
    cause: 'the value Nothing other than as a field of a record',
  };
  const walk = (r: Region): Refusal | undefined => {
    for (const i of r.body) {
      const field = i.k === 'list' && isRecord(p.types[i.out]);
      const call = i.k === 'call' || (i.k === 'op' && isHostCallOp(i.op));
      if (
        !field &&
        argsOf(i).some(
          (v) =>
            nothing(v) &&
            i.k !== 'call' &&
            !(call && p.types[v].engine !== undefined)
        )
      )
        return refusal;
      for (const x of regionsOf(i)) {
        const m = walk(x);
        if (m !== undefined) return m;
      }
    }
    return r.yields.some(nothing) ? refusal : undefined;
  };
  for (const f of p.functions) {
    const m = walk(f.body);
    if (m !== undefined) return m;
  }
  return undefined;
}

/** The operators that read a record with a function in a field, or a list of
 *  them, without giving the field to anything else. */
const FUNCTION_FIELD_READS = new Set(['field', 'field.len', 'elem', 'at']);

/**
 * A record with a field that names a function (`IRType.engine`, `functions`)
 * holds no value of the engine there: it is an element of a list, a field, a
 * value that a branch, a loop or a call of a user function moves, or the
 * operand of a read. Any other use of it, and a result of the entry, refuses.
 */
function functionFieldRefusal(p: Program): Refusal | undefined {
  const entry = entryOf(p);
  const held = (v: V) => holdsFunction(p.types[v]);
  const refusal: Refusal = {
    cause:
      'a record with a function in a field, other than to read its fields or to give it to a user function',
  };
  const walk = (r: Region): Refusal | undefined => {
    for (const i of r.body) {
      if (i.k === 'op' && !FUNCTION_FIELD_READS.has(i.op) && i.args.some(held))
        return refusal;
      for (const x of regionsOf(i)) {
        const m = walk(x);
        if (m !== undefined) return m;
      }
    }
    return undefined;
  };
  for (const f of p.functions) {
    const m = walk(f.body);
    if (m !== undefined) return m;
  }
  return entry.body.yields.some(held) ? refusal : undefined;
}

/**
 * A list of strings (CE-1548, CE-1556) has rank 1; it is made by a `list`
 * instruction, by a region of `TEXT_LIST_MAKERS` (`Characters`, a build or
 * a filter of a list operator), or it is a parameter of the entry or of a
 * user function; and it is
 * read only as the list operand of `TEXT_LIST_READS` (`StringJoin`, an
 * element, `At`, `IndexOf`, the order of `Sort`), each of which conditions what it
 * reads, or, when it is not a parameter, it is a result of the entry. A
 * field of a record (a `list` of the lane `record`) and an argument of a
 * function of the host (`call.host<k>`) hold it as it is (`boxValue()` of
 * `print-js.ts`; CE-1906), and so does an argument of a user function,
 * whose parameter is read under these rules (CE-1949). An element-wise
 * operation refuses. Helpers, loops and branches can forward constructed
 * lists. A branch can also yield a list into a sum. After narrowing, the
 * same read rules apply. The
 * passes run before, so a list of constant length whose reads they fold is
 * a `list` of its elements.
 *
 * A value of `text.at` is `undefined` out of range. A build used only by
 * another such read or a guarded join preserves the positions of its
 * possibly absent elements. A read can also be used by
 * `text.isundef`, as operand 1 of `text.present`, as the yield of the
 * `else` arm of an `if`
 * whose condition is `text.isundef` of it (`Coalesce`), or as a result of
 * the entry. A search can take it as the needle, also in a helper.
 * Character reads can also be compared for equality. Rendering handles
 * absence before concatenation. StringCompare and StringJoin can throw
 * on absent operands, so these uses require the non-speculative rows.
 */
function stringListRefusal(p: Program, machine: boolean): Refusal | undefined {
  const entry = entryOf(p);
  const listOf = (v: V) =>
    p.types[v].lane === 'string' && p.types[v].shape.length > 0;
  const refusal: Refusal = {
    cause:
      'a list of strings other than a literal, Characters, a list operation or an input, read by `StringJoin`, an element read, `Sort` or as the result',
  };
  const absent: Refusal = {
    head: 'At',
    cause:
      'a string read of a list that can be out of range in a use that requires a present string',
  };
  // The values of `text.at`, and the operand of each `text.isundef`.
  const reads = new Set<V>();
  const clusters = new Set<V>();
  const characters = new Set<V>();
  const tested = new Map<V, V>();
  // A parameter, record field or sum payload can contain raw host text.
  // Never forward it through a loop, branch or call result without a read
  // that conditions each string first.
  const projection = (op: string) =>
    op === 'field' || op === 'sum.take.list' || op === 'variant.field';
  const raw = new Set(p.functions.flatMap((f) => f.body.params.filter(listOf)));
  const index = (r: Region): void =>
    r.body.forEach((i) => {
      if (i.k === 'op' && projection(i.op) && listOf(i.out)) raw.add(i.out);
      if (i.k === 'region' && i.op === 'text.chars') clusters.add(i.outs[1]);
      if (i.k === 'op' && i.op === 'text.at') {
        reads.add(i.out);
        if (clusters.has(i.args[0])) characters.add(i.out);
      }
      if (i.k === 'op' && i.op === 'text.isundef') tested.set(i.out, i.args[0]);
      regionsOf(i).forEach(index);
    });
  p.functions.forEach((f) => index(f.body));
  // The records that the entry makes in its own body and that reach only its
  // results, directly or as elements of such records: a string read there
  // is the result's field, which the result convention gives as `undefined`
  // where it is absent (README, "Records").
  const resultOnly = new Set<V>();
  {
    const uses = new Map<V, Instr[]>();
    const note = (r: Region): void =>
      r.body.forEach((i) => {
        argsOf(i).forEach((v) => {
          if (p.types[v].lane !== 'record') return;
          const by = uses.get(v);
          if (by === undefined) uses.set(v, [i]);
          else by.push(i);
        });
        regionsOf(i).forEach(note);
      });
    p.functions.forEach((f) => note(f.body));
    const yielded = new Set(entry.body.yields);
    const outer = (r: Region): V[] =>
      r.body.flatMap((i) =>
        regionsOf(i).flatMap((x) => [...x.yields, ...outer(x)])
      );
    const inner = new Set(outer(entry.body));
    for (const i of [...entry.body.body].reverse()) {
      if (i.k !== 'list' || p.types[i.out].lane !== 'record') continue;
      const v = i.out;
      const by = uses.get(v) ?? [];
      if (
        !inner.has(v) &&
        (yielded.has(v) || by.length > 0) &&
        by.every((u) => u.k === 'list' && resultOnly.has(u.out))
      )
        resultOnly.add(v);
    }
  }
  // The bodies of the user functions: a parameter there holds the list of
  // strings of its argument, read under the same rules (CE-1949).
  const byName = new Map(p.functions.map((f) => [f.name, f.body]));
  const bodies = new Set(byName.values());
  // A helper can search for a possibly absent text element. For a
  // character, direct equality and inequality are also safe.
  const compared = new Map<V, boolean>();
  const searched = new Map<V, boolean>();
  const comparesOnly = (fn: string, k: number, character: boolean): boolean => {
    const body = byName.get(fn)!;
    const v = body.params[k];
    const cache = character ? compared : searched;
    const known = cache.get(v);
    if (known !== undefined) return known;
    const result = readsOnly(
      body,
      new Set([v]),
      (i, n) =>
        searchNeedle(i, n) ||
        (character &&
          i.k === 'op' &&
          (i.op === 'text.eq' || i.op === 'text.ne'))
    );
    cache.set(v, result);
    return result;
  };
  // Follow only scalar branches feeding a build whose sole consumer
  // either joins the list or reads it with another absence-aware At.
  const collected = new Set<Region>();
  // A list containing a possibly absent character can pass through
  // concatenations and loop carries to StringJoin. Track all uses,
  // including back edges. Any other consumer invalidates its sources.
  let unsafe: Set<V> | undefined;
  const joinedOnly = (list: V): boolean => {
    if (unsafe) return !unsafe.has(list);
    const bad = new Set<V>();
    const sources = new Map<V, V[]>();
    const link = (v: V, out: V) => {
      if (!sources.has(out)) sources.set(out, []);
      sources.get(out)!.push(v);
    };
    const visit = (r: Region, parent?: Instr): void => {
      r.yields.forEach((v, k) => {
        if (parent?.k === 'loop') {
          link(v, parent.body.params[k + 1]);
          link(v, parent.outs[k]);
        } else if (
          parent?.k === 'if' ||
          (parent?.k === 'region' && parent.op === 'build')
        )
          link(v, parent.outs[k]);
        else bad.add(v);
      });
      for (const i of r.body) {
        if (i.k === 'loop') {
          i.init.forEach((v, k) => {
            link(v, i.body.params[k + 1]);
            link(v, i.outs[k]);
          });
        } else if (i.k === 'op' && i.op === 'text.elem') link(i.args[0], i.out);
        else if (i.k !== 'op' || i.op !== 'text.joinl.read')
          for (const v of argsOf(i)) bad.add(v);
        for (const child of regionsOf(i)) visit(child, i);
      }
    };
    for (const f of p.functions) visit(f.body);
    for (const v of bad) for (const x of sources.get(v) ?? []) bad.add(x);
    unsafe = bad;
    return !bad.has(list);
  };
  const { uses, def } = reads.size
    ? useIndex(p)
    : { uses: new Map<V, number>(), def: new Map<V, Instr>() };
  const collect = (r: Region): void => {
    if (r.yields.length !== 1) return;
    collected.add(r);
    const v = r.yields[0];
    const i = def.get(v);
    if (uses.get(v) === 1 && i?.k === 'if' && i.outs.length === 1) {
      collect(i.then);
      collect(i.else);
    }
  };
  for (const i of def.values()) {
    if (
      i.k !== 'op' ||
      (i.op !== 'text.joinl.read' &&
        i.op !== 'text.joinl.sep.read' &&
        i.op !== 'text.at')
    )
      continue;
    const v = i.args[0];
    const build = def.get(v);
    if (uses.get(v) === 1 && build?.k === 'region' && build.op === 'build')
      collect(build.regions[0]);
  }
  // A one-based integer index checked against a fixed list length
  // before entering the true arm of a short-circuit test.
  const bounds: [V, number][] = [];
  const bound = (condition: V): [V, number] | undefined => {
    const both = def.get(condition);
    if (both?.k !== 'op' || both.op !== 'and') return undefined;
    const [lo, hi] = both.args.map((v) => def.get(v));
    if (
      lo?.k !== 'op' ||
      lo.op !== 'le' ||
      hi?.k !== 'op' ||
      hi.op !== 'le' ||
      lo.args[1] !== hi.args[0] ||
      p.types[lo.args[1]].lane !== 'integer'
    )
      return undefined;
    const a = def.get(lo.args[0]);
    const b = def.get(hi.args[1]);
    if (
      a?.k !== 'const' ||
      a.value.value !== 1 ||
      b?.k !== 'const' ||
      typeof b.value.value !== 'number'
    )
      return undefined;
    return [lo.args[1], b.value.value];
  };
  const walk = (
    r: Region,
    guard?: V,
    outputs?: readonly V[]
  ): Refusal | undefined => {
    if (!bodies.has(r) && !outputs && r.params.some(listOf)) return refusal;
    for (const i of r.body) {
      if (i.k === 'op' && i.op === 'text.at') {
        // In range alone is insufficient. An element from a dictionary
        // lookup, for instance, might itself be absent.
        const list = def.get(i.args[0]);
        if (
          list?.k === 'list' &&
          bounds.some(([v, n]) => v === i.args[1] && n <= list.args.length) &&
          list.args.every((v) => {
            const item = def.get(v);
            return item?.k === 'const' && item.value.lane === 'string';
          })
        )
          reads.delete(i.out);
      }
      const made = outsOf(i).filter(listOf);
      if (
        made.some((v) => p.types[v].shape.length !== 1) ||
        (made.length > 0 &&
          i.k !== 'list' &&
          i.k !== 'loop' &&
          i.k !== 'call' &&
          i.k !== 'if' &&
          !(i.k === 'op' && projection(i.op)) &&
          !(i.k === 'region' && TEXT_LIST_MAKERS.includes(i.op)))
      )
        return refusal;
      const read = i.k === 'op' && TEXT_LIST_READS.includes(i.op);
      if (read && !listOf(i.args[0])) {
        const head = i.op.startsWith('text.joinl')
          ? 'StringJoin'
          : i.op === 'text.indexOf'
            ? 'IndexOf'
            : 'At';
        return { head, cause: `\`${head}\` of a list that is not of strings` };
      }
      // A field of a record, and an argument of a function of the host,
      // hold the list as it is: the host receives its `List` (`boxValue()`
      // of `print-js.ts`; CE-1906).
      const held =
        (i.k === 'list' && isRecord(p.types[i.out])) ||
        // A tagged constructor can store an already conditioned list.
        (i.k === 'list' &&
          p.types[i.out].variant?.layout?.kind === 'tagged' &&
          !i.args.some((v) => raw.has(v))) ||
        (i.k === 'op' && isHostCallOp(i.op)) ||
        i.k === 'call' ||
        (i.k === 'loop' && !i.init.some((v) => raw.has(v)));
      if (!held && argsOf(i).some((v, k) => listOf(v) && !(read && k === 0)))
        return refusal;
      if (
        argsOf(i).some(
          (v, k) =>
            reads.has(v) &&
            !(
              i.k === 'op' &&
              (i.op === 'text.render' ||
                i.op === 'text.compare.read' ||
                (characters.has(v) &&
                  (i.op === 'text.eq' ||
                    i.op === 'text.ne' ||
                    i.op === 'text.upper.read' ||
                    i.op === 'text.lower.read' ||
                    (machine && i.op === 'lookup.integer' && k === 1))))
            ) &&
            !searchNeedle(i, k) &&
            !(i.k === 'call' && comparesOnly(i.fn, k, characters.has(v))) &&
            !(i.k === 'list' && resultOnly.has(i.out)) &&
            !(
              i.k === 'list' &&
              i.args.length === 1 &&
              characters.has(v) &&
              listOf(i.out) &&
              joinedOnly(i.out)
            ) &&
            !(i.k === 'op' && i.op === 'text.isundef') &&
            !(i.k === 'op' && i.op === 'lookup.nested' && k > 0) &&
            !(i.k === 'op' && i.op === 'text.present' && k === 1)
        )
      )
        return absent;
      const regions = regionsOf(i);
      for (const x of regions) {
        const check = i.k === 'if' && x === i.then ? bound(i.cond) : undefined;
        if (check) bounds.push(check);
        const m = walk(
          x,
          i.k === 'if' && x === i.else ? tested.get(i.cond) : undefined,
          i.k === 'if' || i.k === 'loop' ? i.outs : undefined
        );
        if (check) bounds.pop();
        if (m !== undefined) return m;
      }
    }
    if (
      r.yields.some(
        (v, k) =>
          listOf(v) &&
          !(outputs && p.types[outputs[k]].lane === 'sum') &&
          (raw.has(v) || (!bodies.has(r) && !(outputs && listOf(outputs[k]))))
      )
    )
      return refusal;
    if (
      !collected.has(r) &&
      r.yields.some((v) => reads.has(v) && r !== entry.body && v !== guard)
    )
      return absent;
    return undefined;
  };
  for (const f of p.functions) {
    const m = walk(f.body);
    if (m !== undefined) return m;
  }
  return undefined;
}

export type Warning = {
  readonly code: 'seeded-draw-order';
  readonly message: string;
};

/**
 * The warning of each random frame whose draws are not made by one site
 * evaluated once: its values are deterministic, in the compiler's order,
 * and can differ from the interpreter's. A site is an effectful operation;
 * a site under a loop, a build, or a call of an effectful function is not
 * evaluated once. A frame nested in the frame has its own warning.
 */
function seededWarnings(p: Program, rows: readonly OperatorRow[]): Warning[] {
  const fx = effects(p, rows);
  const warnings: Warning[] = [];
  const count = (r: Region, repeated: boolean, why: string[]): number =>
    r.body.reduce((n, i) => {
      if (i.k === 'region' && i.op === 'seeded') {
        frame(i);
        return n;
      }
      if (i.k === 'call' && fx.of(i) === 'effectful')
        why.push(`a call of \`${i.fn}\``);
      // A draw, or a region that draws by itself (`choice`); not a write
      // of a list local.
      if (
        ((i.k === 'op' && !LIST_LOCAL_OPS.includes(i.op.split('.')[0])) ||
          (i.k === 'region' && regionRow(i.op)?.effect === 'effectful')) &&
        fx.of(i) === 'effectful'
      ) {
        if (repeated) why.push('a draw in a loop or a per-element body');
        n += 1;
      }
      const inner = i.k === 'loop' || (i.k === 'region' && i.op !== 'seeded');
      return (
        n +
        regionsOf(i).reduce((m, x) => m + count(x, repeated || inner, why), 0)
      );
    }, 0);
  const frame = (i: Instr & { k: 'region' }) => {
    const why: string[] = [];
    const n = count(i.regions[0], false, why);
    if (n > 1) why.push(`${n} draw sites`);
    if (why.length > 0)
      warnings.push({
        code: 'seeded-draw-order',
        message: `\`${i.site ?? 'WithRandomSeed'}\`: ${why.join(', ')}; the draws are made in the compiler's order, which can differ from the interpreter's`,
      });
  };
  const walk = (r: Region) =>
    r.body.forEach((i) =>
      i.k === 'region' && i.op === 'seeded'
        ? frame(i)
        : regionsOf(i).forEach(walk)
    );
  p.functions.forEach((f) => walk(f.body));
  return warnings;
}

/** Rows and spellings for one compilation (the tests add operators). */
export type Extension = {
  readonly rows?: readonly OperatorRow[];
  readonly spellings?: Readonly<Record<string, Spelling>>;
  readonly helpers?: Readonly<Record<string, string>>;
};

export type SliceOptions = {
  readonly target: Target;
  /** The optimization passes to run, defaulting to all of them. `false`
   *  keeps only target-required lowering, including shader scalarization
   *  and bounded recurrence lowering. */
  readonly passes?: PassOptions | false;
  readonly extend?: Extension;
  /** `false`: the lowering evaluates no closed sub-expression with `N()`
   *  (the `fold` pass is a separate switch of `passes`). */
  readonly constantFold?: boolean;
  /** `'complex'`: a row that can leave the reals takes its complex
   *  signature unless its operands prove a real value (README, "The
   *  complex lane"). `'bigint'` (JavaScript only): every number is an
   *  integer, a JavaScript `bigint` (README, "The `bigint` mode").
   *  `'interval'` (JavaScript only): every operation is the `_IA` kernel
   *  that encloses it (README, "The interval mode"). Default `'strict'`. */
  readonly mode?: 'strict' | 'complex' | 'bigint' | 'interval';
  /** The rule of `compile()`'s option: a `Sum` or a `Product` of more
   *  passes than the budget is NaN; on JavaScript, the passes of all the
   *  `Loop`s of one call of `run()`, nested ones and those of user
   *  functions included, over it throw a `CancellationError` with the cause
   *  `iteration-limit-exceeded`. GLSL counts no `Loop` pass. */
  readonly iterationBudget?: number;
  /** `compile()`'s option: the names of the inputs that change at each
   *  call (`sampled.ts`). */
  readonly sampled?: readonly string[];
  /** A name read as the host's text, in the scope of the entry, at each
   *  use (an effectful operation): `compile()`'s `vars`. The text has no
   *  `$` or `$#` followed by a digit (a placeholder of a spelling). */
  readonly vars?: Readonly<Record<string, string>>;
  /** GLSL: an input is spelled by its name, which the host declares
   *  (`compile()`'s profile), or by its text in the map (`compile()`'s
   *  `vars` on GLSL); default `in<k>_<name>`. */
  readonly bareInputs?: boolean | Readonly<Record<string, string>>;
  /** GLSL: the list inputs that the host holds in a `sampler2D`
   *  (`compile()`'s `storage`; `holdStorage()`). */
  readonly storage?: readonly string[];
  /** JavaScript: a `Sum` or a `Product` of constant bounds of at most
   *  `MAX_UNROLLED_SUM` passes is written out (`LowerOptions.unrollSums`).
   *  Default: on, except in the complex mode; never on GLSL,
   *  whose compiler unrolls a constant loop itself. `false` (a test of a
   *  loop of constant bounds) also gives the pass `inline` the rule
   *  `'loop'` outside the interval mode. Not an option of `compile()`.
   *  @internal */
  readonly unrollSums?: boolean;
  /** Called at each attempt to write a sum or a short list out (a test of
   *  the attempts of a nest). @internal */
  readonly attempted?: () => void;
};

/** The most passes of a `Sum` or a `Product` written out. */
const MAX_UNROLLED_SUM = 100;

/** The longest list of a constant length that JavaScript writes out
 *  (README, "Lists", the short lists). */
const MAX_UNROLLED_LIST = 16;

/**
 * Mark the inputs `names` and the parameters of the functions they are
 * passed to (to a fixed point) as lists in a `sampler2D`, which have no
 * value of the target: each read must be the list operand of `elem` or
 * `at`, or an argument of a call whose parameter is such a list in every
 * call. Returns the refusal, or `undefined`.
 */
function holdStorage(
  p: Program,
  names: readonly string[],
  glsl: boolean
): string | undefined {
  const entry = entryOf(p);
  const fns = new Map(p.functions.map((f) => [f.name, f]));
  const held = new Set<V>();
  const hold = (v: V): void => {
    held.add(v);
    p.types[v] = { ...p.types[v], storage: 'sampler2D' };
  };
  for (const name of names) {
    // An input that the program does not read has no parameter.
    const v = entry.body.params[entry.paramNames.indexOf(name)];
    // An array on GLSL: `holdArrays()`.
    if (v === undefined || (glsl && p.types[v].lane === 'array')) continue;
    if (p.types[v].lane === 'boolean' || p.types[v].shape.length !== 1)
      return `the storage of \`${name}\`, which is not a list of numbers`;
    hold(v);
  }
  let refusal: string | undefined;
  /** Marks the parameters that a held argument reaches; `last`: checks
   *  that no call passes a value that is not held for a held one. */
  const walk = (r: Region, last: boolean): boolean => {
    let changed = false;
    if (r.yields.some((y) => held.has(y)))
      refusal ??= 'a list in storage as a value';
    for (const i of r.body) {
      argsOf(i).forEach((a, k) => {
        if (i.k === 'call') {
          const param = fns.get(i.fn)!.body.params[k];
          if (held.has(a) && !held.has(param)) {
            changed = true;
            hold(param);
          }
          if (last && held.has(param) && !held.has(a))
            refusal ??= `a call of \`${i.fn}\` with a list in storage and one not`;
        } else if (
          held.has(a) &&
          (i.k !== 'op' || (i.op !== 'elem' && i.op !== 'at') || k > 0)
        ) {
          const what = i.k === 'op' ? rowOfOp(OPERATORS, i.op)?.row.head : i.k;
          refusal ??= `a read of a list in storage by \`${what ?? i.k}\` (only \`At\` reads it)`;
        }
      });
      for (const x of regionsOf(i)) changed = walk(x, last) || changed;
    }
    return changed;
  };
  while (p.functions.map((f) => walk(f.body, false)).some((c) => c));
  p.functions.forEach((f) => walk(f.body, true));
  return refusal;
}

/**
 * On GLSL, the array inputs of the entry and the array parameters of the
 * functions they are passed to (to a fixed point), each a sampler and its
 * count that the host binds (`A` and `A_count`; `docs/plans/
 * 2026-11-25-mutable-arrays-spec.md`, section 11). The texture of the cells
 * is `IRType.storage`: `isampler2D` for signed integer cells, `sampler2D`
 * for the names of `normalized` (cells of `Uint8Array` in a normalized
 * texture), none for the texture of the cells by default (`typeName()` of
 * `print-glsl.ts`). An array is read only as the operand 0 of an operation
 * `arr.*` and passed only as an argument of a call whose parameter has the
 * same texture in every call: a sampler is not a value of GLSL. Returns
 * the refusal, or `undefined`.
 */
function holdArrays(
  p: Program,
  normalized: readonly string[]
): string | undefined {
  const entry = entryOf(p);
  const isArray = (v: V) => p.types[v].lane === 'array';
  // The field of a record input is named by its path (`board.pixels`).
  const paths = new Map<string, string>();
  for (const [name, fields] of p.fieldInputs ?? [])
    for (const { field, param } of fields) paths.set(param, `${name}.${field}`);
  for (const [k, v] of entry.body.params.entries()) {
    const t = p.types[v];
    if (t.lane !== 'array') continue;
    const name = paths.get(entry.paramNames[k]) ?? entry.paramNames[k];
    const { storage } = arrayStorageKind(t.array!.type);
    if (normalized.includes(name)) {
      if (storage !== 'uint8')
        return `the storage \`sampler2D\` of \`${name}\`, an \`array<${t.array!.cell}>\`: a normalized texture holds cells of 0 to 255 (\`integer<0..255>\`, or a tuple of four of them)`;
      p.types[v] = { ...t, storage: 'sampler2D' };
    } else if (storage === 'int8' || storage === 'int16' || storage === 'int32')
      p.types[v] = { ...t, storage: 'isampler2D' };
  }
  const fns = new Map(p.functions.map((f) => [f.name, f]));
  const params = new Set(p.functions.flatMap((f) => f.body.params));
  // The arrays whose texture is settled: the inputs, then the parameters
  // that one of them reaches.
  const given = new Set(entry.body.params.filter(isArray));
  const value =
    'an array as a value (a result, an arm of an `If`, a local assigned in a loop)';
  let refusal: string | undefined;
  /** Gives each parameter that a settled array reaches its texture;
   *  `last`: checks every use. */
  const walk = (r: Region, last: boolean): boolean => {
    let changed = false;
    if (
      last &&
      (r.yields.some(isArray) ||
        r.params.some((v) => isArray(v) && !params.has(v)))
    )
      refusal ??= value;
    for (const i of r.body) {
      if (last && outsOf(i).some(isArray)) refusal ??= value;
      argsOf(i).forEach((a, k) => {
        if (!isArray(a)) return;
        if (i.k === 'call') {
          const q = fns.get(i.fn)!.body.params[k];
          if (given.has(a) && !given.has(q)) {
            given.add(q);
            p.types[q] = { ...p.types[q], storage: p.types[a].storage };
            changed = true;
          } else if (last && p.types[q].storage !== p.types[a].storage)
            refusal ??= `a call of \`${i.fn}\` with arrays in two kinds of texture`;
        } else if (
          last &&
          !(i.k === 'op' && i.op.startsWith('arr.') && k === 0)
        ) {
          const what = i.k === 'op' ? rowOfOp(OPERATORS, i.op)?.row.head : i.k;
          refusal ??= `a read of an array by \`${what ?? i.k}\` (\`At\` and \`Length\` read it)`;
        }
      });
      for (const x of regionsOf(i)) changed = walk(x, last) || changed;
    }
    return changed;
  };
  while (p.functions.map((f) => walk(f.body, false)).some((c) => c));
  p.functions.forEach((f) => walk(f.body, true));
  return refusal;
}

/** On GLSL, the refusal of a name of `storage` (the normalized texture of
 *  `holdArrays()`) that is a record input of numbers and arrays, or a path
 *  (`board.pixels`) that names no array field of one (`splitRecords()`):
 *  such a record is in storage by its array fields. */
function fieldStorage(
  p: Program,
  names: readonly string[]
): string | undefined {
  const entry = entryOf(p);
  const arrays = new Map<string, string[]>();
  for (const [name, fields] of p.fieldInputs ?? [])
    arrays.set(
      name,
      fields
        .filter(({ param }) => {
          const v = entry.body.params[entry.paramNames.indexOf(param)];
          return p.types[v].lane === 'array';
        })
        .map(({ field }) => `${name}.${field}`)
    );
  for (const name of names) {
    const record = /^(.+)\.[^.]+$/.exec(name)?.[1] ?? name;
    const paths = arrays.get(name) ?? arrays.get(record);
    if (paths?.includes(name) === false)
      return `the storage \`sampler2D\` of \`${name}\`: a record input is in storage by its array fields, each named by its path (${paths.map((p) => `\`${p}\``).join(', ') || 'none'})`;
    if (
      paths === undefined &&
      record !== name &&
      !entry.paramNames.includes(name)
    )
      return `the storage \`sampler2D\` of \`${name}\`, which names no array field of a record input`;
  }
  return undefined;
}

/** A record of a named tuple type whose fields are numbers and arrays, one
 *  of them at least an array (`fieldRecordInput()` of `lower-records.ts`). */
function isFieldRecord(t: IRType): boolean {
  return (
    t.lane === 'record' &&
    t.shape.length === 0 &&
    t.nominal !== undefined &&
    t.names !== undefined &&
    (t.fields ?? []).some((f) => f.lane === 'array') &&
    (t.fields ?? []).every(
      (f) =>
        f.lane === 'array' ||
        ((f.lane === 'integer' || f.lane === 'real') && f.shape.length === 0)
    )
  );
}

/**
 * On GLSL, a record input whose fields are numbers and arrays (`type
 * Raster = tuple<width: integer, height: integer, pixels: array<Pixel>>`,
 * `fieldRecordInput()` of `lower-records.ts`) is one input per field: each
 * record parameter of the entry and of a function becomes one parameter
 * per field, in declared order (at the entry, `<name>_<field>`), a read of
 * a field is that parameter, and a call passes the fields as separate
 * arguments. Any other use of such a record (an operand of another
 * operation, a result, an arm, a carried value) is refused. Sets
 * `Program.fieldInputs`. Returns the refusal, or `undefined`.
 */
function splitRecords(p: Program): string | undefined {
  const split = (v: V) => isFieldRecord(p.types[v]);
  if (!p.functions.some((f) => f.body.params.some(split))) return undefined;
  const entry = entryOf(p);
  const { def } = useIndex(p);
  const before = new Map(p.functions.map((f) => [f.name, f]));
  /** The parameters of the fields of each record parameter. */
  const parts = new Map<V, V[]>();
  const fieldInputs = new Map<string, { field: string; param: string }[]>();
  // The uniforms of the fields of the entry (`board_pixels_count` too),
  // each with the path of its field.
  const uniforms = new Map<string, string>();
  let clash: string | undefined;
  const nominal = (v: V) => p.types[v].nominal!;
  const functions = p.functions.map((f) => {
    const params: V[] = [];
    const paramNames: string[] = [];
    const lengthOf: boolean[] = [];
    const widthOf: boolean[] = [];
    const partOf: (number | undefined)[] = [];
    let { lifted, positional } = f;
    f.body.params.forEach((v, k) => {
      const t = p.types[v];
      const name = f.paramNames[k];
      if (!split(v)) {
        params.push(v);
        paramNames.push(name);
        lengthOf.push(f.lengthOf[k]);
        widthOf.push(f.widthOf?.[k] === true);
        partOf.push(f.partOf?.[k]);
        return;
      }
      const own = t.fields!.map((x, j) => ({
        v: p.types.push(fieldValueType(x)) - 1,
        name: `${name}_${t.names![j]}`,
      }));
      parts.set(
        v,
        own.map((x) => x.v)
      );
      if (f === entry) {
        fieldInputs.set(
          name,
          own.map((x, j) => ({ field: t.names![j], param: x.name }))
        );
        own.forEach((x, j) => {
          const path = `${name}.${t.names![j]}`;
          const array = t.fields![j].lane === 'array';
          for (const u of array ? [x.name, `${x.name}_count`] : [x.name]) {
            if (uniforms.has(u))
              clash ??= `the uniform \`${u}\` of the fields \`${uniforms.get(u)}\` and \`${path}\``;
            uniforms.set(u, path);
          }
        });
      }
      // `k` is an index of `f`: compare it with the indices of `f`.
      if (lifted !== undefined && k < f.lifted!) lifted += own.length - 1;
      if (positional !== undefined && k < f.positional!)
        positional += own.length - 1;
      for (const x of own) {
        params.push(x.v);
        paramNames.push(x.name);
        lengthOf.push(false);
        widthOf.push(false);
        partOf.push(undefined);
      }
    });
    return {
      ...f,
      paramNames,
      lengthOf,
      ...(f.widthOf === undefined ? {} : { widthOf }),
      ...(f.partOf === undefined ? {} : { partOf }),
      ...(lifted === undefined ? {} : { lifted }),
      ...(positional === undefined ? {} : { positional }),
      body: { ...f.body, params },
    };
  });
  // A field is a uniform of the shader (an array, also its count): no
  // other input has its name.
  const others = new Set(
    entry.paramNames.filter((_, k) => !split(entry.body.params[k]))
  );
  if (clash !== undefined) return clash;
  for (const [uniform, field] of uniforms)
    if (others.has(uniform))
      return `the input \`${uniform}\`, which is the name of a uniform of the field \`${field}\``;
  const value = (v: V) => valueOf(nominal(v));
  const valueOf = (nominal: string) =>
    `a record of the type \`${nominal}\` as a value (a result, an arm of an \`If\`, a local assigned in a loop): its fields are inputs of the shader, read one by one`;
  let refusal: string | undefined;
  // The read of a field: the parameter of that field.
  const sub = new Map<V, V>();
  const at = (v: V) => sub.get(v) ?? v;
  const walk = (r: Region, body: boolean): void => {
    if (!body) {
      const v = r.params.find(split);
      if (v !== undefined) refusal ??= value(v);
    }
    r.body = r.body.filter((i) => {
      mapDirectArgs(i, at);
      if (i.k === 'op' && i.op === 'field' && parts.has(i.args[0])) {
        const c = def.get(i.args[1]);
        const k = c?.k === 'const' ? Number(c.value.value) : -1;
        const field = parts.get(i.args[0])![k];
        if (field === undefined)
          refusal ??= `a read of a field of a record of the type \`${nominal(i.args[0])}\` at an index that is not a constant`;
        else sub.set(i.out, field);
        return field === undefined;
      }
      if (i.k === 'call' && i.args.some((a) => parts.has(a))) {
        const callee = before.get(i.fn)!;
        if (
          i.args.some((a, k) => parts.has(a) && !split(callee.body.params[k]))
        )
          refusal ??= `a call of \`${callee.source ?? i.fn}\` with a record of the type \`${nominal(i.args.find((a) => parts.has(a))!)}\` for a parameter that is not one`;
        i.args = i.args.flatMap((a) => parts.get(a) ?? [a]);
      } else {
        const a = argsOf(i).find((x) => parts.has(x));
        if (a !== undefined) {
          const head =
            i.k === 'op' ? (rowOfOp(OPERATORS, i.op)?.row.head ?? i.op) : i.k;
          refusal ??= `a read of a record of the type \`${nominal(a)}\` by \`${head}\` (its fields are inputs of the shader: a field read and a call read it)`;
        }
      }
      const out = outsOf(i).find(split);
      if (out !== undefined) refusal ??= value(out);
      regionsOf(i).forEach((x) => walk(x, false));
      return true;
    });
    r.yields = r.yields.map(at);
    const y = r.yields.find((v) => parts.has(v) || split(v));
    if (y !== undefined) refusal ??= value(y);
  };
  for (const f of functions) {
    walk(f.body, true);
    const t = f.results.find(isFieldRecord);
    if (t !== undefined) refusal ??= valueOf(t.nominal!);
  }
  p.functions.splice(0, Infinity, ...functions);
  Object.assign(p, { fieldInputs });
  return refusal;
}

/** The rows and the syntax of one compilation: those of `extend`, a row
 *  per name of `vars`, of one operation per lane, and a row per function
 *  of the host that the program `p` calls (`Program.hosts`), of one
 *  effectful operation spelled as a call of `_SYS.hosts[k]`. */
export function tables(
  options: SliceOptions,
  p?: Program
): {
  rows: readonly OperatorRow[];
  syntax: Syntax;
} {
  const lanes = ['real', 'integer', 'boolean'] as const;
  const vars = Object.values(options.vars ?? {});
  const hosts = p?.hosts ?? [];
  const extend: Extension | undefined =
    hosts.length === 0
      ? options.extend
      : {
          ...options.extend,
          rows: [
            ...(options.extend?.rows ?? []),
            ...hosts.map((h, k) => ({
              arity: h.args.length as 0 | 1 | 2 | 3 | 4,
              signatures: [
                [
                  // A list or a tuple is taken whole (CE-1652, step 5);
                  // `verify()` checks the operands against `h.types`.
                  h.args.map((l, j) =>
                    h.types[j].shape.length > 0 ? ('list' as const) : l
                  ),
                  h.result === 'nothing' ? 'real' : h.result,
                  hostCallOp(k),
                ] as const,
              ],
              threads: false,
              effect: 'effectful' as const,
            })),
          ],
          spellings: {
            ...options.extend?.spellings,
            ...Object.fromEntries(
              hosts.map((h, k) => [
                hostCallOp(k),
                `_SYS.hosts[${k}](${h.args.map((_, j) => `$${j}`).join(', ')})`,
              ])
            ),
          },
        };
  const interval = options.mode === 'interval';
  const base =
    options.mode === 'bigint'
      ? JS_BIGINT
      : interval
        ? JS_INTERVAL
        : TARGETS[options.target].syntax;
  const own = interval ? INTERVAL_ROWS : OPERATORS;
  if (extend === undefined && vars.length === 0)
    return { rows: own, syntax: base };
  return {
    rows: [
      ...own,
      ...(extend?.rows ?? []),
      ...vars.map((_, k) => ({
        arity: 0 as const,
        signatures: lanes.map((l) => [[], l, hostVarOp(k, l)] as const),
        threads: false,
        effect: 'effectful' as const,
      })),
    ],
    syntax: {
      ...base,
      ops: {
        ...base.ops,
        ...extend?.spellings,
        ...Object.fromEntries(
          vars.flatMap((text, k) =>
            // A newline: a text that ends in a `//` comment keeps the `)`.
            lanes.map((l) => [hostVarOp(k, l), `(${text}\n)`])
          )
        ),
      },
      helpers: { ...base.helpers, ...extend?.helpers },
    },
  };
}

/** The verified IR of `expr` for `options.target`, after the passes, and
 *  the warnings. Throws a `Decline` for a program that the slice or the
 *  target does not compile, a `SliceInternalError` for a defect of the
 *  slice. */
export function sliceProgram(
  expr: Expression,
  options: SliceOptions
): Program & { warnings: Warning[] } {
  const profile = TARGETS[options.target];
  const bigint = options.mode === 'bigint';
  const interval = options.mode === 'interval';
  const can = capabilitiesOf(options.target, options.mode);
  if (can === undefined)
    throw new Decline(
      'program',
      `the ${options.mode} mode on ${options.target}`,
      undefined,
      UNSUPPORTED_MODE
    );
  let { rows, syntax } = tables(options);
  // Sums and short lists written out: JavaScript, the interval and bigint
  // modes included, not the complex mode (README, "Lists").
  let unroll = options.target === 'javascript' && options.mode !== 'complex';
  let sums = unroll && (options.unrollSums ?? true);
  let attempted = false;
  const lowering = {
    fold: options.constantFold,
    can,
    // The interval mode writes no NaN test of the budget (NaN reads as
    // `empty`, no value): a loop of more passes refuses to start
    // (`printInterval()`).
    iterationBudget: interval ? undefined : options.iterationBudget,
    // Not past the `iterationBudget`: such a loop is NaN, or refuses to
    // start in the interval mode. Not in the complex mode, where a real
    // term of a constant index is in a loop a complex one.
    unrollSums: sums
      ? Math.min(
          MAX_UNROLLED_SUM,
          Math.floor(options.iterationBudget ?? Infinity)
        )
      : 0,
    unrollBuilds: unroll ? MAX_UNROLLED_LIST : 0,
    vars: Object.keys(options.vars ?? {}),
    objectVars: Object.keys(options.vars ?? {}).filter((n) =>
      readsVarsObject(options.vars![n])
    ),
    varsTexts: options.vars,
    attempted: () => {
      attempted = true;
      options.attempted?.();
    },
  };
  // A lowering that attempted to write a sum or a list out can decline
  // where the loops do not (a term at a constant index that the loop's
  // kernel computes, a limit of the nodes): the lowering of the loops is
  // then the program's, and its decline the one reported.
  let p: Program;
  try {
    p = lower(expr, rows, lowering);
  } catch (error) {
    if (!(error instanceof Decline) || !attempted) throw error;
    unroll = sums = false;
    p = lower(expr, rows, { ...lowering, unrollSums: 0, unrollBuilds: 0 });
  }
  // The names of `sampled`, and the keys that the texts of `vars` read. A
  // text that is not such a read can read any input, so nothing is kept.
  const keys =
    options.sampled && options.target === 'javascript' && !entryOf(p).literal
      ? sampledKeys(options.sampled, options.vars ?? {})
      : undefined;
  if (keys !== undefined) p = { ...p, sampled: new Set(keys) };
  // The rows of the functions of the host that the program calls.
  if (p.hosts !== undefined) ({ rows, syntax } = tables(options, p));
  // The checks of the lowering and of each pass (`setPassChecks()`); the
  // program after the passes is verified in any case, below.
  const checks = passChecksOn();
  if (checks) verify(p, rows);
  // The interval mode draws nothing: a frame has no warning.
  const warnings = interval ? [] : seededWarnings(p, rows);
  if (interval) {
    narrow(p);
    if (checks) verify(p, rows);
  }
  const passes = options.passes === false ? {} : (options.passes ?? ALL_PASSES);
  // The passes that the interval mode (README, "The interval mode", and
  // "Effects" for `listLoops`) turns off. The bigint mode runs them with
  // the effects of its operations, which throw where the other modes give
  // NaN (`bigintRows()`), folds exactly, and is the only mode that runs
  // `loopReads` (README, "The `bigint` mode").
  runPasses(
    p,
    {
      ...passes,
      scalarize: !profile.elementwise,
      staticForward: options.target === 'glsl' && passes.forward === true,
      // Keep projected element reads for a shader with sampler-backed lists.
      nativeVectors:
        options.target === 'glsl' &&
        passes.fold === true &&
        (options.storage?.length ?? 0) === 0,
      shaderIndices: options.target === 'glsl' && passes.fold === true,
      listRecursion:
        options.target === 'javascript' &&
        !interval &&
        options.passes !== false,
      shaderRecurrences: options.target === 'glsl',
      fuseLoops: passes.fuseLoops && !interval,
      ...(bigint
        ? { bigint: true, foldWith: bigintFold }
        : { loopReads: false }),
      // A build read where it is: JavaScript, not the interval mode
      // (README, "Lists", where a view is a list).
      ...(options.target !== 'javascript' || interval
        ? { forward: false }
        : {}),
      ...(interval
        ? {
            fold: passes.fold && 'lists',
            hoist: false,
            strength: false,
            idleInfiniteIntegrals: true,
          }
        : {}),
      // Where sums are written out, a call made twice by its caller is also
      // copied (README, "User functions").
      ...(unroll
        ? {
            inline: passes.inline && (interval || sums ? 'repeated' : 'loop'),
            unrollBuilds: options.passes === false ? 0 : MAX_UNROLLED_LIST,
          }
        : {}),
      ...(interval && Math.floor(options.iterationBudget ?? Infinity) < 2 ** 32
        ? { listLoops: false }
        : {}),
    },
    bigint ? bigintRows(rows) : rows
  );
  // A function that no call reaches from the entry (each of its calls is a
  // copy, the pass `inline`) leaves the program: no call passes it a list in
  // storage, so `holdStorage()` would leave its parameter an array. Its name
  // stays a dependency of the code, in `captures`.
  const reached = new Set([p.entry]);
  const reach = (r: Region): void =>
    r.body.forEach((i) => {
      if (i.k === 'call') reached.add(i.fn);
      regionsOf(i).forEach(reach);
    });
  for (const name of reached)
    reach(p.functions.find((f) => f.name === name)!.body);
  const dropped = p.functions.filter((f) => !reached.has(f.name));
  if (dropped.length > 0) {
    p.functions.splice(
      0,
      Infinity,
      ...p.functions.filter((f) => reached.has(f.name))
    );
    Object.assign(p, {
      captures: [
        ...(p.captures ?? []),
        ...dropped.flatMap((f) => f.source ?? []),
      ],
    });
  }
  if (interval) {
    const refused = plain(p);
    if (refused !== undefined)
      throw new Decline('program', `${refused} on interval-js`);
  }
  if (options.target === 'glsl') {
    const refused = splitRecords(p);
    if (refused !== undefined)
      throw new Decline('program', `${refused} on glsl`);
  }
  if (options.target === 'javascript' && !bigint && !interval) {
    dropDividendChecks(p);
    dropCellChecks(p);
    checkStoredRemainders(p);
  }
  verify(p, rows);
  const lanes: Lane[] = bigint
    ? ['integer', 'boolean', 'string', 'record', 'nothing', 'rows']
    : interval
      ? ['real', 'integer', 'boolean']
      : [...profile.lanes];
  // A decline of the interval mode names its public target.
  const where = interval
    ? 'interval-js'
    : `${options.target}${bigint ? ' in the bigint mode' : ''}`;
  const checked: Profile = { ...profile, lanes, syntax };
  // The interval mode: a closed form that the mode does not print leaves
  // the enclosure alone.
  if (interval)
    dropClosedForms(
      p,
      (r) =>
        admits(
          { ...p, functions: [{ ...entryOf(p), body: { ...r, params: [] } }] },
          checked,
          rows
        ) === undefined
    );
  const refused = admits(p, checked, rows);
  if (refused !== undefined)
    throw new Decline(
      refused.site ?? refused.head ?? 'program',
      `${refused.cause} on ${where}`,
      refused.head
    );
  return Object.assign(p, { warnings });
}

export function compileSlice(
  expr: Expression,
  options: SliceOptions & { target: 'javascript'; mode: 'interval' }
): IntervalPrinted & { warnings: Warning[]; program: Program };
export function compileSlice(
  expr: Expression,
  options: SliceOptions & {
    target: 'javascript';
    mode?: Exclude<SliceOptions['mode'], 'interval'>;
  }
): JavaScriptResult & {
  warnings: Warning[];
  program: Program;
  /** The loops that `runAsync()` can send to the worker pool (`outline()`). */
  pool?: Outline;
  parallelLoopFallbacks?: readonly ParallelLoopFallbackReason[];
};
export function compileSlice(
  expr: Expression,
  options: SliceOptions & { target: 'glsl' }
): GlslResult & { warnings: Warning[]; program: Program };
export function compileSlice(
  expr: Expression,
  options: SliceOptions
): (JavaScriptResult | GlslResult | IntervalPrinted) & {
  warnings: Warning[];
  program: Program;
} {
  const p = sliceProgram(expr, options);
  const fields =
    options.target === 'glsl'
      ? fieldStorage(p, options.storage ?? [])
      : undefined;
  if (fields) throw new Decline('program', `${fields} on glsl`);
  const arrays =
    options.target === 'glsl' && p.arrays !== undefined
      ? holdArrays(p, options.storage ?? [])
      : undefined;
  if (arrays) throw new Decline('program', `${arrays} on glsl`);
  const held =
    options.storage &&
    holdStorage(p, options.storage, options.target === 'glsl');
  if (held) throw new Decline('program', `${held} on ${options.target}`);
  const { rows, syntax } = tables(options, p);
  // The `parallel for` loops that `runAsync()` can send to the worker pool:
  // JavaScript in the default mode, with no `iterationBudget` (one count of
  // passes for a call, which workers cannot share), for an expression (a
  // root function literal has no `runAsync()`), and with no call of a
  // function of the host (a worker has no engine). `run()` does not change.
  const fallbacks = new Set<ParallelLoopFallbackReason>();
  const pool =
    options.target === 'javascript' &&
    options.mode !== 'interval' &&
    entryOf(p).literal !== true
      ? outline(
          p,
          rows,
          syntax,
          expr.engine as never,
          fallbacks,
          p.hosts !== undefined
            ? 'host-function'
            : (options.mode ?? 'strict') !== 'strict'
              ? 'numeric-mode'
              : options.iterationBudget !== undefined
                ? 'iteration-budget'
                : undefined
        )
      : undefined;
  const printed =
    options.mode === 'interval'
      ? printInterval(
          p,
          rows,
          syntax,
          expr.engine.precision,
          options.iterationBudget
        )
      : options.target === 'javascript'
        ? printJavaScript(
            p,
            rows,
            expr.engine as never,
            syntax,
            options.iterationBudget,
            pool
          )
        : printGlsl(
            p,
            rows,
            options.bareInputs
              ? {
                  ...syntax,
                  // A field of a record input is always the uniform
                  // `<name>_<field>`: `vars` does not rename it.
                  input: (name) =>
                    typeof options.bareInputs === 'object' &&
                    Object.hasOwn(options.bareInputs, name) &&
                    ![...(p.fieldInputs?.values() ?? [])].some((fields) =>
                      fields.some(({ param }) => param === name)
                    )
                      ? options.bareInputs[name]
                      : name,
                }
              : syntax
          );
  // The printer writes the effectful instructions in the IR's order.
  if (!sameTrace(printed.printed.order, effectTrace(p, rows, new Map())))
    throw new SliceInternalError(
      'slice printer: the order of the effectful instructions'
    );
  return {
    ...printed,
    warnings: p.warnings,
    program: p,
    ...(pool === undefined ? {} : { pool }),
    ...(fallbacks.size === 0
      ? {}
      : { parallelLoopFallbacks: Object.freeze([...fallbacks]) }),
  };
}
