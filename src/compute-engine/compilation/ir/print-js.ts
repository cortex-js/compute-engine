/**
 * The JavaScript printer of the slice compiler, in the form of stored
 * code (`StoredJavaScript`): `preambleOnce`, the
 * helpers and the user functions, and `code`, an expression of the inputs
 * object `_` (for a root function literal, the function
 * `(a0, a1, …, _ = {}) => …` of the parameters by position, then the inputs
 * object for the free names of the body), in a scope where `_SYS` is the
 * runtime of `javascript-runtime.ts`. `run()` loads the code with the
 * loader of stored code (`twoStageRunner()`), so the code that runs here is
 * the code that a worker or another page loads.
 *
 * Each operation is spelled with the double arithmetic that the `fold` of
 * its row computes. An element-wise operation is an array of its length
 * filled by a `for` loop, one loop for a chain of such operations of one
 * shape. A result is read-only: it can be an input, hold a part of one, or
 * be a list of constants that every call shares.
 *
 * A power, a `Mod`, the functions of the folds, a draw, a random frame,
 * an integral and the count of the passes of a loop call `_SYS` (README,
 * "Loops and the runtime").
 */

import type {
  ArrayInterface,
  ObjectInterface,
  IComputeEngine as ComputeEngine,
  Expression,
} from '../../global-types.js';
import { objectLayoutOfType } from '../../../common/type/subtype.js';
import type { GridLoop } from '../broadcast.js';
import { isCancellationError } from '../../interval/run-support.js';
import type { CompiledColor } from '../types.js';
import { interpretedColorValue } from '../compiler-tables.js';
import {
  isFunction,
  isCharacter,
  isDictionary,
  isMissingValue,
  isMutableArray,
  isObject,
  isNumber,
  isString,
  isSymbol,
} from '../../boxed-expression/type-guards.js';
import { BIGINT_HELPERS, HELPER_FAILURES } from '../bigint-runtime.js';
import { TEXT_HELPERS } from '../text-runtime.js';
import {
  createSysRuntime,
  engineRuntimeSource,
  makeSysHelpers,
  sampledMaker,
  twoStageRunner,
  type SysHelpers,
} from '../javascript-runtime.js';
import {
  argumentIndex,
  entryOf,
  isRecord,
  loopPasses,
  privateZeroFills,
  recursiveFunctions,
  regionsOf,
  useIndex,
  type ArrayMaker,
  type ArrayUse,
  type Assigned,
  type Constant,
  type HostCall,
  type Instr,
  type FieldType,
  type Program,
  type RecordPlan,
  type Region,
  type V,
} from './ir.js';
import { CompiledRecord } from './compiled-record.js';
import { nextSerial } from '../../boxed-expression/boxed-object.js';
import { noteObjectConstructed } from '../../boxed-expression/object-deps.js';
import {
  arrayAllocationRefused,
  DEFAULT_MAX_ARRAY_BYTES,
  deleteDictionaryKey,
  evaluateArrayFrom,
  snapshotListJoin,
  writeDictionaryKey,
} from '../../library/collections.js';
import {
  keyName,
  liveRecordScope,
  recordKey,
  recordOfKey,
  recordScope,
  type ScopedRecord,
  type ScopeLike,
} from '../../scoped-registry.js';
import {
  registerCallFrame,
  registerFunctionValueScope,
} from '../../boxed-expression/ambient-chain.js';
import {
  COLOR_SPACES,
  COMPLEX_FUNCTIONS,
  deepFreeze,
  REAL_FUNCTIONS,
  rowOfOp,
  type OperatorRow,
} from './operators.js';
import {
  ARITHMETIC,
  calls,
  COMPARISONS,
  LOGIC,
  expressionOf,
  printProgram,
  printSampled,
  spellingOf,
  type Printed,
  type RegionSpelling,
  type Syntax,
} from './print.js';
import {
  helperList,
  SUMS,
  TEXT,
  TEXT_BIGINT,
  TEXT_REGIONS,
  TEXT_REGIONS_BIGINT,
} from './print-js-text.js';
import { MAX_LIST_RECURSION } from './list-recursion.js';
import { arrayEntryCheck } from './lower-arrays.js';
import { staleArrays } from '../../boxed-expression/boxed-array.js';

const IDENTIFIER = /^[A-Za-z_$][\w$]*$/;

/** The guard of a loop or a build of more than 2^32 iterations (2^53 for
 *  a loop with an exit: it can end sooner). */
const guard = (n: string, what: string, bits = 32) =>
  `if (!(${n} < ${2 ** bits})) throw new RangeError('${what} of more than 2^${bits} iterations');`;

/** A count written as an integer literal below 2^32 (`2000`, `2000n`):
 *  its build needs no guard. */
const isSmallCount = (n: string) =>
  /^\d+n?$/.test(n) && Number(n.replace('n', '')) < 2 ** 32;

/** The integers of a mode: `zero`, the literal `c` (`5` or `5n`), the
 *  number of an integer (`toNumber()`), the least of two (`min()`) and the
 *  integer part of a difference of bounds (`floor()`). */
type Ints = {
  zero: string;
  c: (x: number) => string;
  toNumber: Wrap;
  min: (a: string, b: string) => string;
  floor: Wrap;
};
type Wrap = (n: string) => string;
const NUMBERS: Ints = {
  zero: '0',
  c: String,
  toNumber: (n) => n,
  min: (a, b) => `Math.min(${a}, ${b})`,
  floor: (x) => `Math.floor(${x})`,
};

/** The head of a loop of `n` passes of the index `i` from 0, run in blocks
 *  `[i_b, i_e)` of at most 1024 passes: the inner `for` (whose brace the
 *  printer closes) runs a block, and the update of the outer one adds the
 *  passes of the block to the deadline count of the runtime
 *  (`_SYS.tick(passes)`, on the deadline frame), so no pass makes a call. A
 *  block left by a throw is not counted. `done`: the flag of an exit; both
 *  loops stop when it is true, and the block charges the passes it ran.
 *  `from`: the first pass of a window (no `done`), 0 by default. */
const blocks = (
  z: Ints,
  i: string,
  n: string,
  done?: string,
  from?: string
): string => {
  if (done === undefined)
    return `for (let ${i}_b = ${from ?? z.zero}, ${i}_e = ${z.min(from === undefined ? z.c(1024) : `${from} + ${z.c(1024)}`, n)}; ${i}_b < ${n}; _SYS.tick(${z.toNumber(`${i}_e - ${i}_b`)}), ${i}_b = ${i}_e, ${i}_e = ${z.min(`${i}_b + ${z.c(1024)}`, n)}) for (let ${i} = ${i}_b; ${i} < ${i}_e; ${i}++) {`;
  return `for (let ${i}_b = ${z.zero}, ${i}_e = ${z.min(z.c(1024), n)}, ${i} = ${z.zero}; ${i}_b < ${n} && !${done}; _SYS.tick(${z.toNumber(`${i} - ${i}_b`)}), ${i}_b = ${i}_e, ${i}_e = ${z.min(`${i}_b + ${z.c(1024)}`, n)}) for (${i} = ${i}_b; ${i} < ${i}_e && !${done}; ${i}++) {`;
};

/** A counted loop of `n` passes, from `lo` while the index is at most `hi`
 *  (a bound can be a real: `Floor(hi - lo) + 1` passes): the index is
 *  `lo + i` for a count `i` of the passes, so that the loop ends also where
 *  `k++` would not advance (from 2^53). A loop that a pass budget below
 *  2^32 bounds (`counted`) throws the budget's cancellation before the
 *  2^32nd pass, and its index is exact, so it is refused only for a count
 *  that is NaN: a loop of 1e12 passes stops on the budget (CE-1525). */
const loopOpen =
  (z: Ints): Syntax['loopOpen'] =>
  (k, lo, hi, _passes, done, window, counted) =>
    window === undefined
      ? [
          `const ${k}_lo = ${lo}, ${k}_n = ${z.floor(`${hi} - ${k}_lo`)} + ${z.c(1)};`,
          counted
            ? `if (${k}_n !== ${k}_n) throw new RangeError('a loop of a count that is not a number');`
            : guard(
                `${k}_n - ${z.c(1)}`,
                'a loop',
                done === undefined ? 32 : 53
              ),
          blocks(z, `${k}_i`, `${k}_n`, done),
          `  const ${k} = ${k}_lo + ${k}_i;`,
        ]
      : // The passes `i0 <= i < i1` of the count, each index as above.
        [
          `const ${k}_lo = ${lo};`,
          blocks(z, `${k}_i`, window[1], undefined, window[0]),
          `  const ${k} = ${k}_lo + ${k}_i;`,
        ];

/** The head of a counted loop of the bigint mode (`counters` of
 *  `JS_BIGINT`): the count `${k}_c` of the passes is exact, and the guard
 *  reads it; the passes are then counted with the number `${k}_i`, and the
 *  printer declares the index `k`, `${k}_lo + BigInt(${k}_i)`, where the
 *  body reads it. A loop bounded by a pass budget (`counted`) needs no
 *  guard. */
const bigintLoopOpen: Syntax['loopOpen'] = (
  k,
  lo,
  hi,
  _passes,
  done,
  window,
  counted
) =>
  window === undefined
    ? [
        `const ${k}_lo = ${lo}, ${k}_c = ${hi} - ${k}_lo + 1n;`,
        ...(counted
          ? []
          : [guard(`${k}_c - 1n`, 'a loop', done === undefined ? 32 : 53)]),
        `const ${k}_n = Number(${k}_c);`,
        blocks(NUMBERS, `${k}_i`, `${k}_n`, done),
      ]
    : [
        `const ${k}_lo = ${lo}, ${k}_n = Number(${window[1]});`,
        blocks(NUMBERS, `${k}_i`, `${k}_n`, undefined, `Number(${window[0]})`),
      ];

const number = (x: number) =>
  Object.is(x, -0) ? '(-0)' : x < 0 ? `(${x})` : String(x);

/** The regions `build` and `filter`, whose count of the list `out` is
 *  `count(out)`, and the row and record builds. A build fills an array of
 *  its length; a filter pushes. The element index `k` is a number. With
 *  `bigint`, the count of the elements is a `bigint`, which the guard
 *  reads before it is converted, once. */
const builds = (count: Wrap, bigint = false): Syntax['regions'] => {
  const open = (out: string, n: string, k: string, filter: boolean) => {
    const c = bigint ? `${out}_c` : `${out}_n`;
    return [
      `const ${out}_n = ${n};`,
      ...(isSmallCount(n) ? [] : [guard(`${out}_n`, 'a list')]),
      `const ${bigint ? `${c} = Number(${out}_n), ` : ''}${out} = ${filter ? '[]' : `new Array(${c})`};`,
      blocks(NUMBERS, k, c),
    ];
  };
  const build: RegionSpelling = ({ outs: [out], args: [n], params: [k] }) => ({
    open: open(out, n, k, false),
    close: ([y]) => [`  ${out}[${k}] = ${y};`, '}'],
  });
  return {
    build,
    'parallel.build': build,
    'build.flat': ({ outs: [c, out], args: [n], params: [k] }) => ({
      open: open(out, n, k, true),
      close: ([row]) => [
        `  for (const ${out}_item of ${row}) ${out}.push(${out}_item);`,
        '}',
        `const ${c} = ${count(out)};`,
      ],
    }),
    'filter': ({ outs: [c, out], args: [n], params: [k] }) => ({
      open: open(out, n, k, true),
      close: ([keep, y]) => [
        `  if (${keep}) ${out}.push(${y});`,
        '}',
        `const ${c} = ${count(out)};`,
      ],
      kept: {
        store: (y: string) => `${out}.push(${y});`,
        close: ['}', `const ${c} = ${count(out)};`],
      },
    }),
    // A filter that stops at the first element that it does not keep: the
    // loop of a loop with an exit (`blocks()`), on the flag `${out}_done`.
    'filter.prefix': ({ outs: [c, out], args: [n], params: [k] }) => {
      const m = bigint ? `${out}_c` : `${out}_n`;
      return {
        open: [
          `const ${out}_n = ${n};`,
          ...(isSmallCount(n) ? [] : [guard(`${out}_n`, 'a list')]),
          `const ${bigint ? `${m} = Number(${out}_n), ` : ''}${out} = [];`,
          `let ${out}_done = false;`,
          blocks(NUMBERS, k, m, `${out}_done`),
        ],
        close: ([keep, y]) => [
          `  if (${keep}) ${out}.push(${y}); else ${out}_done = true;`,
          '}',
          `const ${c} = ${count(out)};`,
        ],
      };
    },
    // A list of lists of run-time length (the lane `rows`): an array whose
    // element `k` is the array of the row `k`.
    'rows.build': ({ outs: [out], args: [n], params: [k] }) => ({
      open: open(out, n, k, false),
      close: ([y]) => [`  ${out}[${k}] = ${y};`, '}'],
    }),
    'rows.filter': ({ outs: [out], args: [n], params: [k] }) => ({
      open: open(out, n, k, true),
      close: ([keep, y]) => [`  if (${keep}) ${out}.push(${y});`, '}'],
    }),
  };
};

/** The operations of a row on another lane than the function that they
 *  call: the integer lane of a function of `REAL_FUNCTIONS` (the bigint mode
 *  spells it with its own helper), the real lane of an integer row. */
const OTHER_LANES = {
  'remainder.int': '_SYS.ir.remainder($0, $1)',
  'fibonacci.int': '_SYS.ir.fibonacci($0)',
  'rbinomial': '_SYS.binomial($0, $1)',
  'rgcd': '_SYS.ir.gcd($0, $1)',
  'rlcm': '_SYS.ir.lcm($0, $1)',
  'rbitand': '_SYS.ir.bitand($0, $1)',
  'rbitor': '_SYS.ir.bitor($0, $1)',
  'rbitxor': '_SYS.ir.bitxor($0, $1)',
  'rbitnot': '_SYS.ir.bitnot($0)',
  'rbitshiftleft': '_SYS.ir.bitshiftleft($0, $1)',
  'rbitshiftright': '_SYS.ir.bitshiftright($0, $1)',
  'rbitget': '_SYS.ir.bitget($0, $1)',
  'rbitlength': '_SYS.ir.bitlength($0)',
  'rbitcount': '_SYS.ir.bitcount($0)',
  'rbitrotateleft': '_SYS.ir.bitrotateleft($0, $1, $2)',
  'rbitrotateright': '_SYS.ir.bitrotateright($0, $1, $2)',
};

/** `Flatten` of a value of the lane `rows` (`rows.flat`,
 *  `rows.flat.int`): the elements of its rows (the host's arrays or typed
 *  arrays, or the arrays that the program built), in order, and their
 *  count. */
const flatRows =
  (count: Wrap): RegionSpelling =>
  ({ outs: [c, out], args: [g] }) => ({
    open: [
      `const ${out} = [];`,
      `for (const _row of ${g}) for (const _x of _row) ${out}.push(_x);`,
      `const ${c} = ${count(`${out}.length`)};`,
    ],
    close: () => [],
  });

/** A value of the lane `rows` whose rows have one length, read as a list
 *  of rank 2 (`rows.matrix`, `rows.matrix.int`): the same array of
 *  arrays. */
const matrixOfRows: RegionSpelling = ({ outs: [out], args: [g] }) => ({
  open: [`const ${out} = ${g};`],
  close: () => [],
});

/** The key `name` of an object literal: the name, or its quoted text
 *  when it is not an identifier. */
const key = (name: string) =>
  IDENTIFIER.test(name) ? name : JSON.stringify(name);

/** The read of the field `k` of the record `record` of the type `t`: by
 *  its name for a record with names, an object (`p.x`, `d["a b"]`), by its
 *  index for one with none, an array (README, "Records"). */
function fieldOf(record: string, k: number, t: FieldType): string {
  const name = t.names?.[k];
  // An object literal is not read as a block.
  const r = record.startsWith('{') ? `(${record})` : record;
  if (name === undefined) return `${r}[${k}]`;
  return IDENTIFIER.test(name)
    ? `${r}.${name}`
    : `${r}[${JSON.stringify(name)}]`;
}

/** The text of the result of the entry of the record type `t`, read from
 *  `value`, when a field of a record in `t` can hold a complex value: the
 *  same record (an object for a record with names, an array for one with
 *  none) with the result convention (`_SYS.ir.normalize`) applied to that
 *  field, which the boundary does not apply inside an object; of a list of
 *  records, the array of those records. `undefined` when no field can hold
 *  one: the record is the result as it is. */
function recordResult(value: string, t: FieldType): string | undefined {
  if (t.lane !== 'record' || !holdsComplex(t)) return undefined;
  // A list of records (of rank 1, `verify.ts`), also in a field: each
  // record.
  if (t.shape.length > 0)
    return `${value}.map((_e) => (${recordResult('_e', { ...t, shape: [] })}))`;
  const fields = (t.fields ?? []).map((f, k) => {
    const x = fieldOf(value, k, t);
    return (
      recordResult(x, f) ?? (holdsComplex(f) ? `_SYS.ir.normalize(${x})` : x)
    );
  });
  if (t.names !== undefined)
    return `{ ${t.names.map((n, k) => `${key(n)}: ${fields[k]}`).join(', ')} }`;
  return `[${fields.join(', ')}]`;
}

/** Whether a value of the type `t` can hold a complex number. */
function holdsComplex(t: FieldType): boolean {
  return t.lane === 'complex' || (t.fields ?? []).some(holdsComplex);
}

export const JS: Syntax = deepFreeze({
  returnEntryCall: true,
  ops: {
    ...ARITHMETIC,
    'pow': '_SYS.ir.pow($0, $1)',
    ...calls('Math.', ['sqrt', 'abs', 'exp']),
    'ln': 'Math.log($0)',
    ...calls('Math.', ['sin', 'cos', 'tan']),
    'cot': '(1 / Math.tan($0))',
    'sec': '(1 / Math.cos($0))',
    'csc': '(1 / Math.sin($0))',
    ...calls('Math.', ['sinh', 'cosh', 'tanh']),
    'sech': '(1 / Math.cosh($0))',
    'csch': '(1 / Math.sinh($0))',
    'deg': '(($0 * Math.PI) / 180)',
    ...calls('Math.', ['floor', 'ceil']),
    'round': { text: '_round($0)', helpers: ['_round'] },
    'mod': '_SYS.ir.mod($0, $1)',
    'safemod': '_SYS.ir.safemod($0, $1)',
    'saferemainder': '_SYS.ir.saferemainder($0, $1)',
    'max': 'Math.max($0, $1)',
    'min': 'Math.min($0, $1)',
    'emax': 'Math.max($0, $1)',
    'emin': 'Math.min($0, $1)',
    ...COMPARISONS,
    'eq': '($0 === $1)',
    'ne': '($0 !== $1)',
    ...LOGIC,
    'boole': '($0 ? 1 : 0)',
    'elem': '$0[$1]',
    // A record (`README.md`, "Records"): the field at an index from 0, and
    // `Nothing`. The printer spells a field read with `field` of the
    // syntax, by its name for a record with names; this spelling names the
    // operands that it reads.
    'field': '$0[$1]',
    'field.len': '$0[$1].length',
    'nothing': 'null',
    'at': { text: '_at($0, $1)', helpers: ['_at'] },
    'atu': { text: '_atu($0, $1)', helpers: ['_atu'] },
    'atp': { text: '_atp($0, $1, $2)', helpers: ['_atp'] },
    'atrow': { text: '_atu($0, $1)', helpers: ['_atu'] },
    // A list local written in place (`operators.ts`).
    'copy': '$0.slice()',
    'wixs': { text: '_wixs($0, $1)', helpers: ['_wix', '_wixs'] },
    'wix': { text: '_wix($0, $1)', helpers: ['_wix'] },
    'get': '$0[$1]',
    'set': '($0[$1] = $2)',
    'getat': { text: '_at($0, $1)', helpers: ['_at'] },
    'getatu': { text: '_atu($0, $1)', helpers: ['_atu'] },
    // A mutable array of the engine (`operators.ts`, `lower-arrays.ts`):
    // the storage and the count are read from the array at each use. A read
    // outside the cells of a typed array is `undefined`, which the unary
    // plus makes NaN; a store there is ignored. A tuple cell is four bytes
    // of the storage; at an index on the real lane (`.r`), one that is not
    // an integer names no cell or byte (`c.length + i` of a fraction can
    // round to an integer).
    'arr.get.bool': '_SYS.arrays.readBoolean($0, $1)',
    'arr.set.bool': '_SYS.arrays.storeBoolean($0, $1, $2)',
    'obj.boxedList': '$0._field($1)',
    'obj.child': '_SYS.arrays.checkedObject($0._field($1), $2)',
    'obj.store.child': '_SYS.arrays.storeBoxedField($0, $1, $2)',
    'obj.at': '_SYS.arrays.objectAt($0, $1, $2)',
    'obj.length': 'Number($0.count)',
    'obj.absent': '($0 === undefined)',
    'obj.ref': '_SYS.arrays.objectRefs[$0]',
    'obj.new': '_SYS.arrays.objects[$1]($0)',
    'obj.characterList': '_SYS.arrays.characterList($0._field($1))',
    'chars.length': '$0.length',
    'chars.join': "_SYS.tjoinl(_SYS.arrays.characterSlice($0, $1), '')",
    'chars.at': '_SYS.arrays.characterAt($0, $1)',
    'obj.stringList': '$0._field($1)',
    'integers.at': '_SYS.arrays.integerAt($0, $1)',
    'integers.box': '_SYS.arrays.integerList($0)',
    'integers.append': '_SYS.arrays.integerList($1, $0)',
    'obj.store.boxedList': '_SYS.arrays.storeBoxedField($0, $1, $2)',
    'obj.emptyList': '_SYS.arrays.objectList()',
    'obj.emptyStrings': '_SYS.arrays.objectList()',
    'obj.emptyDictionary': '_SYS.arrays.emptyDictionary()',
    'obj.singleton': '_SYS.arrays.objectList($0)',
    'obj.take': '_SYS.arrays.takeObjects($0, $1)',
    'obj.append': '_SYS.arrays.appendObject($0, $1)',
    'records.box': '_SYS.arrays.recordList($0, $1)',
    'records.element': '_SYS.arrays.recordAt($0, ($1) + 1, $2)',
    'records.at': '_SYS.arrays.recordAt($0, $1, $2)',
    'records.append': '_SYS.arrays.appendRecord($0, $1, $2)',
    'strings.length': 'Number($0.count)',
    'strings.element': '_SYS.arrays.stringElement($0, $1)',
    'variants.element': '_SYS.arrays.variantElement($0, $1, $2)',
    'variants.append': '_SYS.arrays.appendVariant($0, $1, $2)',
    'strings.append': '_SYS.arrays.appendString($0, $1)',
    'obj.store.stringList': '_SYS.arrays.storeBoxedField($0, $1, $2)',
    'obj.boxedDictionary': '$0._field($1)',
    'dict.delete': '_SYS.arrays.editDictionary($0, $1, null)',
    'dict.replace': '_SYS.arrays.editDictionary($0, $1, $2)',
    'obj.store.boxedDictionary': '_SYS.arrays.storeBoxedField($0, $1, $2)',
    'record.missing': 'undefined',
    'record.absent': '($0 === undefined)',
    'dict.record': '_SYS.arrays.lookupRecord($0, $1, $2)',
    'dict.put': '_SYS.arrays.editDictionary($0, $1, $3, $2)',
    'dict.integer': '_SYS.arrays.lookupInteger($0, $1)',
    'lookup.integer': { text: '_lookup($0, $1, NaN)', helpers: ['_lookup'] },
    'lookup.nested': {
      text: '_lookup(_lookup($0, $1, {}), $2, NaN)',
      helpers: ['_lookup'],
    },
    'lookup.variant': {
      text: '_lookup($0, $1, undefined)',
      helpers: ['_lookup'],
    },
    'lookup.real': { text: '_lookup($0, $1, NaN)', helpers: ['_lookup'] },
    'lookup.string': {
      text: '_lookup($0, $1, undefined)',
      helpers: ['_lookup'],
    },
    'obj.list': '_SYS.arrays.readListField($0, $1)',
    'obj.store.list': '_SYS.arrays.storeListField($0, $1, $2)',
    'obj.array': '$0._field($1)',
    'obj.real': '_SYS.arrays.readRealField($0, $1)',
    'obj.store.array': '_SYS.arrays.storeBoxedField($0, $1, $2)',
    'obj.store.real': '_SYS.arrays.storeRealField($0, $1, $2)',
    'obj.integer': '$0._field($1).re',
    'obj.store': '_SYS.arrays.storeField($0, $1, $2)',
    'arr.get.number': '_SYS.arrays.readNumber($0, $1)',
    'arr.set.number': '_SYS.arrays.storeNumber($0, $1, $2)',
    'arr.get.boxed': '_SYS.arrays.readInteger($0, $1)',
    'arr.set.boxed': '_SYS.arrays.storeNumber($0, $1, $2)',
    'arr.get': '(+$0._cells[$1 > 0 ? $1 - 1 : $0._cells.length + $1])',
    'arr.set':
      '($0._version++, $0._cells[$1 > 0 ? $1 - 1 : $0._cells.length + $1] = $2)',
    'arr.get.int': '(+$0._cells[$1 > 0 ? $1 - 1 : $0._cells.length + $1])',
    'arr.set.int':
      '($0._version++, $0._cells[$1 > 0 ? $1 - 1 : $0._cells.length + $1] = $2)',
    'arr.get.r':
      '(+$0._cells[Number.isInteger($1) ? ($1 > 0 ? $1 - 1 : $0._cells.length + $1) : -1])',
    'arr.set.r':
      '($0._version++, $0._cells[Number.isInteger($1) ? ($1 > 0 ? $1 - 1 : $0._cells.length + $1) : -1] = $2)',
    'arr.get.int.r':
      '(+$0._cells[Number.isInteger($1) ? ($1 > 0 ? $1 - 1 : $0._cells.length + $1) : -1])',
    'arr.set.int.r':
      '($0._version++, $0._cells[Number.isInteger($1) ? ($1 > 0 ? $1 - 1 : $0._cells.length + $1) : -1] = $2)',
    'arr.set.int.chk': {
      text: '($0._version++, $0._cells[$1 > 0 ? $1 - 1 : $0._cells.length + $1] = _icell($2))',
      helpers: ['_icell'],
    },
    'arr.set.int.chk.r': {
      text: '($0._version++, $0._cells[Number.isInteger($1) ? ($1 > 0 ? $1 - 1 : $0._cells.length + $1) : -1] = _icell($2))',
      helpers: ['_icell'],
    },
    'icell': { text: '_icell($0)', helpers: ['_icell'] },
    'icell.ok': '$0',
    'arr.byte': '(+$0._cells[4 * ($1 > 0 ? $1 - 1 : $0._count + $1) + $2])',
    'arr.byte.r':
      '(+$0._cells[Number.isInteger($1) ? 4 * ($1 > 0 ? $1 - 1 : $0._count + $1) + $2 : -1])',
    'arr.setbyte':
      '($0._cells[4 * ($1 > 0 ? $1 - 1 : $0._count + $1) + $2] = $3)',
    'arr.setbyte.r':
      '($0._cells[Number.isInteger($1) ? 4 * ($1 > 0 ? $1 - 1 : $0._count + $1) + $2 : -1] = $3)',
    // A `color` cell: its alpha byte, 255 where the index names no cell
    // (`?? 255`: a read outside a typed array is `undefined`); the store of
    // a channel through the `Uint8ClampedArray` view (`_clamped`), which
    // clips and stores 0 for NaN, of its level `floor(255 v + 0.5)`.
    'arr.alpha':
      '($0._cells[4 * ($1 > 0 ? $1 - 1 : $0._count + $1) + 3] ?? 255)',
    'arr.alpha.r':
      '($0._cells[Number.isInteger($1) ? 4 * ($1 > 0 ? $1 - 1 : $0._count + $1) + 3 : -1] ?? 255)',
    'arr.setcb':
      '($0._clamped[4 * ($1 > 0 ? $1 - 1 : $0._count + $1) + $2] = $3)',
    'arr.setcb.r':
      '($0._clamped[Number.isInteger($1) ? 4 * ($1 > 0 ? $1 - 1 : $0._count + $1) + $2 : -1] = $3)',
    'cbyte': 'Math.floor(255 * $0 + 0.5)',
    'arr.stored': { text: '_stored($0)', helpers: ['_stored'] },
    'arr.touch': '($0._version++)',
    'arr.len': '$0._count',
    'arr.swap': { text: '_aswap($0, $1)', helpers: ['_aswap'] },
    'arr.ref': '_SYS.arrays.refs[$0]',
    'arr.from.list': '_SYS.arrays.make[$1]($0)',
    'arr.from.copy': '_SYS.arrays.make[$1]($0)',
    'arr.from.fill': '_SYS.arrays.make[$2]($0, $1)',
    'arr.from.fillbool': '_SYS.arrays.make[$2]($0, $1)',
    'arr.from.fillrec': '_SYS.arrays.make[$2]($0, $1)',
    // A variable of the engine around a call of the host (`operators.ts`).
    'state.stage': '_SYS.state.stage($0, $1)',
    'state.stage.bool': '_SYS.state.stage($0, $1)',
    'state.stage.arr': '_SYS.state.stage($0, $1)',
    'state.stage.color': '_SYS.state.stage($0, $1)',
    // A slot of the record of compiled code (`recordRuntime()`).
    'slots.store': '_SYS.slots.store($0, $1)',
    'slots.read': '_SYS.slots.read($0)',
    'slots.read.int': '_SYS.slots.read($0)',
    'slots.read.bool': '_SYS.slots.read($0)',
    'state.get': '_SYS.state.get($0)',
    'state.get.int': '_SYS.state.get($0)',
    'state.get.bool': '_SYS.state.get($0)',
    'state.get.arr': '_SYS.state.get($0)',
    'state.get.color': '_SYS.state.get($0)',
    'isnan': 'Number.isNaN($0)',
    'isundef': '($0 === undefined)',
    ...Object.fromEntries(
      [
        // `sum.present` shares `_present` because its first argument already
        // says whether the value is absent.
        'sum.present',
        'obj.present',
        'present.int',
        'present',
        'cpresent',
        'present.bool',
        'text.present',
      ].map((op) => [op, { text: '_present($0, $1)', helpers: ['_present'] }])
    ),
    'tuple.int': '$0',
    'count.int': { text: '_count($0)', helpers: ['_count'] },
    'listlen': { text: '_listlen($0)', helpers: ['_listlen'] },
    'count.round': 'Math.round($0)',
    'linspace.count': { text: '_lincount($0)', helpers: ['_lincount'] },
    'linspace': { text: '_linspace($0, $1, $2, $3)', helpers: ['_linspace'] },
    'draw': '_SYS.drawNextRandomNumber()',
    'shuffle': '_SYS.shuffle($0)',
    'sort': { text: '_sort($0)', helpers: ['_sort'] },
    'ordering': { text: '_ordering($0)', helpers: ['_ordering'] },
    'median': { text: '_median($0)', helpers: ['_median'] },
    'fromdigits': { text: '_fromdigits($0, $1)', helpers: ['_fromdigits'] },
    // The interpreter's statistics (`javascript-runtime.ts`).
    'mode': '_SYS.mode($0)',
    'quantile': '_SYS.quantileOfSorted($0, $1)',
    'quartile1': '_SYS.quartile($0, 0)',
    'quartile3': '_SYS.quartile($0, 2)',
    'skewness': '_SYS.skewness($0)',
    'kurtosis': '_SYS.kurtosis($0)',
    'covariance': '_SYS.covariance($0, $1)',
    'pcovariance': '_SYS.populationCovariance($0, $1)',
    'correlation': '_SYS.correlation($0, $1)',
    // `Chunk` and `Partition` whose rows can have different lengths
    // (`javascript-runtime.ts`), the two groups of a predicate, and the
    // checks of their counts.
    'rows.chunk': '_SYS.chunk($0, $1)',
    'rows.partition': '_SYS.partition($0, $1)',
    'rows.pair': '[$0, $1]',
    'rows.chunks': '_SYS.chunkCount($0)',
    'rows.size': '_SYS.partitionSize($0)',
    // An element of an input or a parameter of the lane `rows`.
    'copy.rows': 'Array.from($0, r => Array.from(r))',
    'set.cell': '($0[$1][$2] = $3)',
    'getat.cell': { text: '_atr($0, $1, $2)', helpers: ['_atr'] },
    'getat.cell.int': { text: '_atr($0, $1, $2)', helpers: ['_atr'] },
    'rows.at': { text: '_atr($0, $1, $2)', helpers: ['_atr'] },
    'rows.at.int': { text: '_atr($0, $1, $2)', helpers: ['_atr'] },
    // The same value read row by row, at indices in range.
    'rows.count': '$0.length',
    'rows.len': '$0[$1].length',
    // The length of the rows of a matrix, and the checks of two lengths
    // (`agree()` of `lower-lists.ts`).
    'rows.width': '($0.length === 0 ? 0 : $0[0].length)',
    // The host's array of arrays, as it is.
    'rows.of': '$0',
    'rows.record': '$0',
    'span.count': { text: '_spanCount($0, $1, $2)', helpers: ['_spanCount'] },
    'rows.agree': { text: '_agree($0, $1)', helpers: ['_agree'] },
    'rows.square': { text: '_square($0, $1)', helpers: ['_square'] },
    'range.first': { text: '_first($0, $1)', helpers: ['_first'] },
    'rows.order': { text: '_order($0, $1)', helpers: ['_order'] },
    'rows.get': '$0[$1][$2]',
    'rows.get.pair': '$0[$1][$2]',
    'rows.get.int': '$0[$1][$2]',
    // The row at an index known at run time.
    'rows.row': { text: '_rowr($0, $1)', helpers: ['_rowr'] },
    'rows.rowlen': { text: '_lenr($0, $1, 0)', helpers: ['_lenr'] },
    'rows.rowlen.nan': { text: '_lenr($0, $1, NaN)', helpers: ['_lenr'] },
    // The rows of two values of the lane, in order.
    'rows.join': '[...$0, ...$1]',
    'mdet': '_SYS.matrixDeterminant($0, $1)',
    'minverse': '_SYS.matrixInverse($0)',
    'transform.nonempty': { text: '_nonempty($0)', helpers: ['_nonempty'] },
    'transform.order': { text: '_order($0, $1)', helpers: ['_order'] },
    'mexp': '_SYS.matrixExp($0)',
    'mexp.complex': '_SYS.complexMatrixExp($0)',
    'fft': '_SYS.fourier($0, $1, $2)',
    'fft.complex': '_SYS.complexFourier($0, $1, $2)',
    'fft2': '_SYS.fourier2($0, $1, $2)',
    'fft2.complex': '_SYS.complexFourier2($0, $1, $2)',
    'mpower': '_SYS.matrixPower($0, $1)',
    // Of a matrix of the lane `rows`, of the order `rows.order`.
    'rows.product': { text: '_mmul($0, $1, $2, $3, $4)', helpers: ['_mmul'] },
    'rows.inverse': '_SYS.matrixInverse($0, $1)',
    'rows.power': '_SYS.matrixPower($0, $1, $2)',
    'rows.adjugate': '_SYS.matrixAdjugate($0, $1)',
    'rows.cholesky': '_SYS.matrixCholesky($0, $1)',
    'rows.lu': '_SYS.matrixLU($0, $1)',
    'rows.rowreduce': '_SYS.matrixRowReduce($0, $1)',
    'rows.qr': '_SYS.matrixQR($0)',
    'rows.svd': '_SYS.matrixSVD($0)',
    'rows.singular': '_SYS.matrixSingularValues($0)',
    'rows.fit': '_SYS.polynomialFit($0, $1, $2)',
    'rows.edges': '_SYS.binEdges($0, $1)',
    'rows.bins': '_SYS.binCounts($0, $1)',
    'rows.slice': '$0.slice($1, $2)',
    'rows.rank': '_SYS.matrixRank($0)',
    'rows.norm': '_SYS.matrixNorm($0, $1)',
    'rows.frobenius': '_SYS.matrixNorm($0, "Frobenius")',
    'rows.symmetric': '_SYS.matrixIsSymmetric($0, $1)',
    'rows.diagonal': '_SYS.matrixIsDiagonal($0, $1)',
    'rows.extent': { text: '_extent($0)', helpers: ['_extent'] },
    'recursion.next': { text: '_recurs($0)', helpers: ['_recurs'] },
    'mrowreduce': '_SYS.matrixRowReduce($0, $1)',
    'binomial': '_SYS.binomial($0, $1)',
    // A count that is NaN (a bound with no value) is an empty list.
    'rangecount': '(_SYS.rangeCount($0, $1, $2) || 0)',
    'rangestep': '($1 >= $0 ? 1 : -1)',
    ...calls('Math.', ['trunc', 'sign', 'log10', 'log2']),
    'hypot': 'Math.hypot($0, $1)',
    ...calls('Math.', ['atan', 'asin', 'acos', 'asinh', 'acosh', 'atanh']),
    // A colour is the runtime's object (`CompiledColor`) of its space
    // (`IRType.space`, `lower-colors.ts`), of its four parts; a part of
    // one is a field. The kernels of the runtime compute as the
    // interpreter.
    ...Object.fromEntries(
      COLOR_SPACES.map((s) => [
        `color.${s}`,
        `_SYS.color('${s}', $0, $1, $2, $3)`,
      ])
    ),
    'color.c0': '$0.c0',
    'color.c1': '$0.c1',
    'color.c2': '$0.c2',
    'color.alpha': '($0.alpha ?? 1)',
    'color.in': '_SYS.colorIn($0)',
    'select': '($0 ? $1 : $2)',
    'cbrt': 'Math.cbrt($0)',
    'rem': '($0 % $1)',
    ...Object.fromEntries(
      COLOR_SPACES.flatMap((from) => [
        [`color.oklab.${from}`, `_SYS.colorAsOklab('${from}', $0)`],
        [`color.to.hsv.${from}`, `_SYS.colorTo('hsv', '${from}', $0, $1, $2)`],
        [`color.oklch.${from}`, `_SYS.colorTo('oklch', '${from}', $0, $1, $2)`],
        [`color.to.hsl.${from}`, `_SYS.colorTo('hsl', '${from}', $0, $1, $2)`],
        [
          `color.gamut.srgb.${from}`,
          `_SYS.colorGamutMap('srgb', '${from}', $0, $1, $2)`,
        ],
        [
          `color.gamut.p3.${from}`,
          `_SYS.colorGamutMap('display-p3', '${from}', $0, $1, $2)`,
        ],
        ...COLOR_SPACES.map((fg) => [
          `color.contrast.${from}.${fg}`,
          `_SYS.colorContrast('${from}', '${fg}', $0, $1, $2, $3, $4, $5)`,
        ]),
      ])
    ),
    'color.gamut.srgb.tuple': "_SYS.colorGamutMap('srgb', 'tuple', $0, $1, $2)",
    'color.gamut.p3.tuple':
      "_SYS.colorGamutMap('display-p3', 'tuple', $0, $1, $2)",
    'color.to.rgb.hsv': "_SYS.colorTo('rgb', 'hsv', $0, $1, $2)",
    'color.to.rgb.hsl': "_SYS.colorTo('rgb', 'hsl', $0, $1, $2)",
    'color.via.hsv': "_SYS.colorTo('hsv', 'hsv', $0, $1, $2, true)",
    'color.via.hsl': "_SYS.colorTo('hsl', 'hsl', $0, $1, $2, true)",
    'colormap': '_SYS.colormap($0, $1)',
    // The functions of `REAL_FUNCTIONS` and `COMPLEX_FUNCTIONS`, by name.
    ...Object.fromEntries(
      Object.entries({ ...REAL_FUNCTIONS, ...COMPLEX_FUNCTIONS }).map(
        ([f, g]) => [
          f,
          `_SYS.ir.${f}(${Array.from({ length: g.length }, (_, k) => `$${k}`).join(', ')})`,
        ]
      )
    ),
    ...OTHER_LANES,
    ...TEXT,
    ...SUMS,
  },
  regions: {
    ...builds((out) => `${out}.length`),
    ...TEXT_REGIONS,
    // The integer lists of CE-233 (`javascript-runtime.ts`).
    'int.digits': helperList('idigits'),
    'int.digits.width': helperList('idigits'),
    'int.divisors': helperList('idivisors'),
    'int.primefactors': helperList('iprimefactors'),
    'int.factors': helperList('ifactors'),
    'integrate': ({ outs: [out], args: [a, b], params: [t] }) => ({
      open: [`const ${out} = _SYS.irIntegrate((${t}) => {`],
      close: ([y]) => [`  return ${y};`, `}, ${a}, ${b});`],
    }),
    // The callback gives the envelope when its second argument is `true`.
    // Its statements run for both values; only the expressions inlined in
    // the returned one are skipped. The runtime reads the envelope only
    // when the lobes of the integrand give no value. The operands after the
    // bounds are the values that the plan `trig` reads.
    'integrate.trig': ({
      outs: [out],
      args: [a, b, ...values],
      params: [t],
      trig,
    }) => ({
      open: [`const ${out} = _SYS.irIntegrateTrig((${t}, ${out}_g) => {`],
      close: ([y, g]) => [
        `  return ${out}_g ? ${g} : ${y};`,
        `}, ${JSON.stringify(trig)}, [${values.join(', ')}], ${a}, ${b});`,
      ],
    }),
    'callable': ({ outs: [out], params: [n, row] }) => ({
      open: [`const ${out} = (${row}) => {`, `  const ${n} = ${row}.length;`],
      close: ([y]) => [`  return ${y};`, '};'],
    }),
    // The indices sorted by a comparison, as the interpreter sorts them.
    'sortby': ({ outs: [out], args: [n], params: [i, j] }) => ({
      open: [
        `const ${out} = Array.from({ length: ${n} }, (_, k) => k).sort((${i}, ${j}) => {`,
      ],
      close: ([y]) => [`  return ${y};`, '});'],
    }),
    // The elements of an `Iterate`: the accumulator is a variable that
    // each pass sets to its element.
    'iterate': ({ outs: [out], args: [n, x0], params: [k, acc] }) => ({
      open: [
        `const ${out}_n = ${n};`,
        guard(`${out}_n`, 'a list'),
        `const ${out} = new Array(${out}_n);`,
        `let ${acc} = ${x0};`,
        blocks(NUMBERS, k, `${out}_n`),
      ],
      close: ([y]) => [`  ${acc} = ${out}[${k}] = ${y};`, '}'],
    }),
    // The numeric derivative of the runtime (`_SYS.nd`).
    'derivative': ({ outs: [out], args: [x, order], params: [t] }) => ({
      open: [`const ${out} = _SYS.nd((${t}) => {`],
      close: ([y]) => [`  return ${y};`, `}, ${order}, 'scalar')(${x});`],
    }),
    // Function-scoped so a loop reuses the list after the first read.
    // The seed is constant. The count can depend on a loop parameter.
    'choice.seeded': ({ outs: [c, out], args: [seed, n] }) => ({
      open: [
        `var ${out}_cache, ${out}_count;`,
        `const ${out}_n = ${n};`,
        `if (${out}_count !== ${out}_n) {`,
        `  ${out}_cache = _SYS.withRandomSeed(${seed}, () => _SYS.randomChoice(_SYS.domainInterval('RandomChoice', 0, 1), ${out}_n));`,
        `  ${out}_count = ${out}_n;`,
        '}',
        `const ${out} = ${out}_cache;`,
        `const ${c} = ${out}.length;`,
      ],
      close: () => [],
    }),
    'choice': ({ outs: [c, out], args: [n] }) => ({
      open: [
        `const ${out} = _SYS.randomChoice(_SYS.domainInterval('RandomChoice', 0, 1), ${n});`,
        `const ${c} = ${out}.length;`,
      ],
      close: () => [],
    }),
    // `Flatten` of an input or a parameter of the lane `rows`: the elements
    // of the host's rows (arrays or typed arrays), in order.
    'rows.flat': flatRows(NUMBERS.toNumber),
    'rows.flat.int': flatRows(NUMBERS.toNumber),
    // A value of the lane `rows` read as a list of rank 2: the same array.
    'rows.matrix': matrixOfRows,
    'rows.matrix.int': matrixOfRows,
    // The indices of `RandomSample(L, k)`, drawn as the interpreter draws.
    'sample': ({ outs: [c, out], args: [n, k] }) => ({
      open: [
        `const ${out} = _SYS.randomSample(${n}, ${k});`,
        `const ${c} = ${out}.length;`,
      ],
      close: () => [],
    }),
    'seeded': ({ outs, args: [seed] }) => ({
      open: [
        ...outs.map((o) => `let ${o};`),
        `_SYS.withRandomSeed(${seed}, () => {`,
      ],
      close: (ys) => [...ys.map((y, j) => `  ${outs[j]} = ${y};`), '});'],
    }),
    // The private list of a list accumulator in a worker program: a
    // `Float64Array`, which the pool transfers.
    'zeros': ({ outs: [out], args: [n] }) => ({
      open: [],
      close: ([y]) => [`const ${out} = new Float64Array(${n}).fill(${y});`],
    }),
  },
  helpers: {
    // Each accumulator visits the inner index in order. Charge at most
    // 1024 multiply-adds per tick and include both output dimensions.
    _mmul: `function _mmul(a, b, m, k, n) {
  const result = new Array(m);
  for (let i = 0; i < m; i++) {
    const r = a[i], out = result[i] = new Array(n);
    let j = 0;
    for (; j + 8 <= n; j += 8) {
      let s0=0, s1=0, s2=0, s3=0, s4=0, s5=0, s6=0, s7=0;
      for (let start = 0; start < k; start += 128) {
        const end = Math.min(k, start + 128);
        for (let t = start; t < end; t++) {
          const x = r[t], y = b[t];
          s0 += x*y[j];   s1 += x*y[j+1]; s2 += x*y[j+2]; s3 += x*y[j+3];
          s4 += x*y[j+4]; s5 += x*y[j+5]; s6 += x*y[j+6]; s7 += x*y[j+7];
        }
        _SYS.tick(8 * (end - start));
      }
      out[j]=s0; out[j+1]=s1; out[j+2]=s2; out[j+3]=s3;
      out[j+4]=s4; out[j+5]=s5; out[j+6]=s6; out[j+7]=s7;
      _SYS.tick(8);
    }
    for (; j < n; j++) {
      let sum = 0;
      ${blocks(NUMBERS, 't', 'k')} sum += r[t] * b[t][j]; }
      out[j] = sum;
      _SYS.tick(1);
    }
    _SYS.tick(1);
  }
  return result;
}`,
    _recordTags:
      'const _recordTags = new WeakMap(), _markRecord = (x, k) => { _recordTags.set(x, k); return x; };',
    _tupleTags:
      'const _tupleTags = new WeakSet(), _markTuple = (x) => { _tupleTags.add(x); return x; };',
    _round: 'const _round = (x) => (x < 0 ? -Math.round(-x) : Math.round(x));',
    // `Swap(a, b)` of two arrays of one cell type, which the lowering
    // proved (`lower-arrays.ts`): the exchange of their storages and counts
    // (`BoxedArray._swapWith()`, with no test of the cell types), each
    // version incremented. Its value is NaN, the `Nothing` that the code
    // does not read.
    _aswap:
      'const _aswap = (a, b) => { if (a !== b) { const c = a._cells, k = a._clamped, n = a._count; a._cells = b._cells; a._clamped = b._clamped; a._count = b._count; b._cells = c; b._clamped = k; b._count = n; a._version++; b._version++; } return NaN; };',
    _at: 'const _at = (l, i) => { const k = i > 0 ? i - 1 : l.length + i; return Number.isInteger(i) && i !== 0 && k >= 0 && k < l.length ? l[k] : NaN; };',
    _atu: 'const _atu = (l, i) => { const k = i > 0 ? i - 1 : l.length + i; return Number.isInteger(i) && i !== 0 && k >= 0 && k < l.length ? l[k] : undefined; };',
    // The length of a list that is not built (`listlen`): the guard of a
    // build of that length.
    _listlen: `const _listlen = (n) => { ${guard('n', 'a list')} return n; };`,
    // The index from 0 of the write `ReplaceAt(L, i, v)` or `AddTo(At(L,
    // i), e)` in a list of `n` elements; the interpreter's value of an
    // index that is 0, not an integer or out of range is an error.
    _wixs:
      'const _wixs = (n, ix) => { const ks = Array.from(ix, i => _wix(n, i)); if (new Set(ks).size !== ks.length) throw new RangeError("duplicate selection position"); return ks; };',
    // `_wixs` of the bigint mode, of `bigint` positions (`_SYS.bwix`).
    _bwixs:
      'const _bwixs = (n, ix) => { const ks = Array.from(ix, i => _SYS.bwix(n, i)); if (new Set(ks).size !== ks.length) throw new RangeError("duplicate selection position"); return ks; };',
    _wix: 'const _wix = (n, i) => { const k = i > 0 ? i - 1 : n + i; if (Number.isInteger(i) && i !== 0 && k >= 0 && k < n) return k; throw new Error(`out-of-range: the index ${i} of a list of ${n} elements`); };',
    // The index from 0 of the row `At(g, i)` of a list of rows whose
    // lengths can differ, -1 where `i` is out of range; the length of the
    // row at that index, `absent` at -1.
    _rowr:
      'const _rowr = (g, i) => { const k = i > 0 ? i - 1 : g.length + i; return Number.isInteger(i) && i !== 0 && k >= 0 && k < g.length ? k : -1; };',
    _lenr: 'const _lenr = (g, k, absent) => (k < 0 ? absent : g[k].length);',
    // `_rowr` of the bigint mode, of a `bigint` index and position.
    _browr:
      'const _browr = (g, i) => { const n = BigInt(g.length), k = i > 0n ? i - 1n : n + i; return i !== 0n && k >= 0n && k < n ? k : -1n; };',
    _spanCount:
      'const _spanCount = (n, step, limit) => { if (!step || !(n <= limit)) throw new RangeError("A span requires a nonzero step and at most " + limit + " positions"); return n; };',
    // Two lengths that an operation reads at each index (an element-wise
    // operation, a call mapped over lists, `Dot`, the inner lengths of
    // `MatrixMultiply`), and the two lengths of the matrix of `Trace`: the
    // interpreter's value where they differ is the error
    // `incompatible-dimensions` or `expected-square-matrix`.
    _agree:
      'const _agree = (a, b) => { if (a !== b) throw new RangeError(`incompatible-dimensions: lists of lengths ${a} and ${b}`); return 0; };',
    // `_agree` of the bigint mode: its value 0 is added to a `bigint` length.
    _bagree:
      'const _bagree = (a, b) => { if (a !== b) throw new RangeError(`incompatible-dimensions: lists of lengths ${a} and ${b}`); return 0n; };',
    _bsquare:
      'const _bsquare = (a, b) => { if (a !== b) throw new RangeError(`expected-square-matrix: Trace of a matrix of ${a} rows and ${b} columns`); return 0n; };',
    _square:
      'const _square = (a, b) => { if (a !== b) throw new RangeError(`expected-square-matrix: Trace of a matrix of ${a} rows and ${b} columns`); return 0; };',
    // The order of the matrix of `Determinant`, `Inverse` and
    // `MatrixPower`: the interpreter's value of another is the error
    // `expected-square-matrix`.
    _nonempty:
      'const _nonempty = (n) => { if (n === 0) throw new RangeError("Transform requires nonempty input"); return n; };',
    _order:
      'const _order = (a, b) => { if (a !== b) throw new RangeError(`expected-square-matrix: a matrix of ${a} rows and ${b} columns`); return a; };',
    _first:
      'const _first = (a, z) => { if (!(a <= z)) throw new RangeError("incompatible-type: a sum of points over a range of no term is a number"); return a; };',
    _extent:
      'const _extent = (n) => { if (!(n >= 1)) throw new RangeError(`expected-positive-integer: a matrix of ${n} rows or columns`); return n; };',
    // `At(At(g, i), j)` of a list of rows whose lengths can differ: NaN
    // where `i` is out of range of `g` or `j` of its row.
    _atr: 'const _atr = (g, i, j) => { const k = i > 0 ? i - 1 : g.length + i; if (!(Number.isInteger(i) && i !== 0 && k >= 0 && k < g.length)) return NaN; const r = g[k]; const m = j > 0 ? j - 1 : r.length + j; return Number.isInteger(j) && j !== 0 && m >= 0 && m < r.length ? r[m] : NaN; };',
    _atp: 'const _atp = (l, i, n) => { const k = i > 0 ? i - 1 : l.length + i; return Number.isInteger(i) && i !== 0 && k >= 0 && k < l.length ? l[k] : new Array(n).fill(NaN); };',
    // A sorted copy, NaN last, as the interpreter's `Sort`; the indices
    // from 1 of that order, stable, as its `Ordering`.
    _sort:
      'const _sort = (l) => [...l].sort((a, b) => (a < b ? -1 : a > b ? 1 : Number.isNaN(a) - Number.isNaN(b)));',
    _ordering:
      'const _ordering = (l) => Array.from(l, (_, i) => i).sort((i, j) => (l[i] < l[j] ? -1 : l[i] > l[j] ? 1 : Number.isNaN(l[i]) - Number.isNaN(l[j]))).map((i) => i + 1);',
    // The interpreter's `median()` (`numerics/statistics.ts`): NaN when an
    // element is NaN, and of no element.
    _median:
      'const _median = (l) => { if (l.some(Number.isNaN)) return NaN; const s = [...l].sort((a, b) => a - b); const m = Math.floor(s.length / 2); return s.length % 2 === 0 ? (s[m - 1] + s[m]) / 2 : s[m]; };',
    // `FromDigits(l, b)` (CE-233): the Horner sum of the digits, most
    // significant first; 0 of no digit.
    _fromdigits:
      'const _fromdigits = (l, b) => { let r = 0; for (const d of l) r = r * b + d; return r; };',
    // Only own keys belong to a dictionary. An absent index must not
    // select a field named "undefined".
    _lookup:
      'const _lookup = (d, k, missing) => k !== undefined && Object.hasOwn(d, k) ? d[k] : missing;',
    // `AssertPresent`: the interpreter's value is the error
    // `expected-present`.
    _recurs: `const _recurs = (k) => { if (!(k < ${MAX_LIST_RECURSION})) throw new RangeError("a recursion of more than ${MAX_LIST_RECURSION} calls"); return false; };`,
    _present:
      "const _present = (m, x) => { if (m) throw new Error('expected-present: AssertPresent of an absent value'); return x; };",
    // The value of a store in a channel of a `color` cell, whose typed array
    // would store 0 for the NaN of a remainder whose dividend is lost.
    _stored:
      "const _stored = (x) => { if (x !== x) throw new Error('incompatible-type: NaN stored in a cell of integers'); return x; };",
    // A real count of `RotateLeft` or `RotateRight`: the interpreter's
    // value is the error `incompatible-type` where it is not an integer,
    // and unevaluated past the safe integers (`1e20`): both throw.
    _count:
      "const _count = (x) => { if (!Number.isSafeInteger(x)) throw new Error('incompatible-type: a count that is not an integer'); return x; };",
    // The value of a store in integer cells: a typed array stores 0 for
    // NaN and for ±∞. The code throws instead, as the store of NaN in an
    // `array<integer>` does: NaN is the value of a remainder whose dividend
    // the double lost (`safemod`), where the interpreter has the integer.
    _icell:
      "const _icell = (x) => { if (!Number.isFinite(x)) throw new Error('incompatible-type: a value that is not a finite integer in an integer cell'); return x; };",
    // The count of `Linspace` and its element `k` from 0 of `d + 1`, the
    // interpreter's `linspaceSample()` (`library/collections.ts`).
    _lincount:
      'const _lincount = (c) => (Number.isFinite(c) ? Math.max(0, Math.floor(c)) : 50);',
    _linspace:
      'const _linspace = (a, b, k, d) => { const s = b - a; if (Number.isFinite(s)) { const t = s / d; return Number.isInteger(t) && Number.isInteger(a) && Math.abs(s) <= Number.MAX_SAFE_INTEGER ? a + k * t : a + (s * k) / d; } const u = k / d; return a * (1 - u) + b * u; };',
  },
  // A `bigint` literal is made in the bigint mode only (`JS_BIGINT`).
  constant: ({ value: x }) =>
    typeof x === 'string'
      ? JSON.stringify(x)
      : typeof x === 'object'
        ? `({ re: ${number(x.re)}, im: ${number(x.im)} })`
        : typeof x === 'boolean'
          ? String(x)
          : number(x as number),
  input: (name) =>
    IDENTIFIER.test(name) ? `_.${name}` : `_[${JSON.stringify(name)}]`,
  positional: (_name, k) => `a${k}`,
  length: (list) => `${list}.length`,
  width: (list) => `(${list}.length === 0 ? 0 : ${list}[0].length)`,
  part: (tuple, index) => `${tuple}[${index}]`,
  // A record with names is an object of its fields in their order, one
  // with none the array of its fields, and a list of records the array of
  // the records (README, "Records").
  list: (elements, t, tagTuple) => {
    const layout = t.variant?.layout;
    if (layout?.kind === 'nothing') return 'null';
    if (layout?.kind === 'value') return elements[0];
    if (layout?.kind === 'tagged') {
      const fields = ['_tag: ' + JSON.stringify(t.variant!.tags[0])];
      layout.keys.forEach((name, k) => {
        const property = name === '__proto__' ? '["__proto__"]' : key(name);
        fields.push(property + ': ' + elements[k]);
      });
      return '({ ' + fields.join(', ') + ' })';
    }
    if (isRecord(t) && t.names !== undefined) {
      const record = `{ ${t.names.map((name, k) => `${key(name)}: ${elements[k]}`).join(', ')} }`;
      return tagTuple
        ? `_markRecord(${record}, ${JSON.stringify(t.nominal)})`
        : record;
    }
    const array = `[${elements.join(', ')}]`;
    return tagTuple ? `_markTuple(${array})` : array;
  },
  tagRecord: (value, t) => {
    const fields = t.names!.map((n, k) => `${key(n)}: ${fieldOf('r', k, t)}`);
    return `((r) => _markRecord({ ${fields.join(', ')} }, ${JSON.stringify(t.nominal)}))(${value})`;
  },
  field: fieldOf,
  // An array of the length, filled in index order by a `for` loop: an
  // expression, so a function called at once.
  map: (lengths, body) => {
    const index = lengths.map((_, d) => `i${d}`);
    return lengths.reduceRight<string>(
      (s, n, d) =>
        `((_n) => { const _r = new Array(_n); ${blocks(NUMBERS, index[d], '_n')} _r[${index[d]}] = ${s}; } return _r; })(${n})`,
      body(index)
    );
  },
  prefix: {
    // The seed can be shared, hoisted or supplied by the host.
    start: (seed) => `Array.from(${seed}).reverse()`,
    update: (stack, kept, drop, items, variable) => [
      guard(`(${kept} + ${items.length})`, 'a list'),
      // pop() on an empty array is a no-op, as for a clipped Drop.
      ...(drop <= 2
        ? Array<string>(drop).fill(`${stack}.pop();`)
        : [`${stack}.length = ${kept};`]),
      // A negative count consumes the low end of the private array.
      // Compact when discarded cells outnumber live ones, or before
      // pushing would exceed the array limit.
      ...(variable
        ? [
            `if (${stack}.length > 2 * ${kept} || ` +
              `${stack}.length + ${items.length} >= 4294967296) ` +
              `${stack} = ${stack}.slice(${stack}.length - ${kept});`,
          ]
        : []),
      `${stack}.push(${items.reverse().join(', ')});`,
    ],
    // A Take starting at zero consumes the top in order. This includes
    // a negative count clipped to the entire list. A later start reads
    // the opposite end, which the new logical length excludes.
    take: (stack, start, index) =>
      `(${start} === 0 ? ${stack}.pop() : ` +
      `${stack}[${stack}.length - 1 - (${index})])`,
    finish: (stack, length) =>
      length === undefined
        ? `${stack}.reverse();`
        : `${stack}.reverse().length = ${length};`,
  },
  append: {
    own: (list, seed) =>
      seed === undefined
        ? list
        : `(${list} === ${seed}) ? ${list}.slice() : ${list}`,
    guard: (size) => guard(size, 'a list'),
    push: (list, items) => `${list}.push(${items.join(', ')});`,
    open: (k, from, to) => blocks(NUMBERS, k, to, undefined, from),
  },
  updateList: (list, length, body) => {
    const k = `${list}_j`;
    return [
      blocks(NUMBERS, k, String(length)),
      `  ${list}[${k}] = ${body(k)};`,
      '}',
    ];
  },
  declare: (_type, name, value, mutable) =>
    `${mutable ? 'let' : 'const'} ${name}${value === undefined ? '' : ` = ${value}`};`,
  shortLoop: (k, start, count) => ({
    open: `for (let ${k} = ${start}; ${k} < ${start + count}; ${k}++) {`,
    ...(count > 0 ? { close: `_SYS.tick(${count});` } : {}),
  }),
  loopOpen: loopOpen(NUMBERS),
  retTuple: (values) => `return [${values.join(', ')}];`,
  record: recordResult,
  call: (fn, args) => `${fn}(${args.join(', ')})`,
  fn: (name, params, _result, body, scratch) => {
    const args = params.map((p) => p.name);
    if (scratch) args.push('_scratch');
    return [`const ${name} = (${args.join(', ')}) => {`, ...body, '};'].join(
      '\n'
    );
  },
});

const bigint = (n: string): string => `BigInt(${n})`;

/**
 * The syntax of `mode: 'bigint'`: every integer value is a JavaScript
 * `bigint` (`5n`), also an index and a length, converted with `Number()`
 * where JavaScript reads a number (an element, the length of an array) and
 * with `BigInt()` where it gives one (an input, the length of a list). A
 * loop and a build count with a number (`counters`): a read of an element
 * at a count reads it as a number, and the index is a `bigint` only where
 * the body reads its value. The operations that it spells are exact on
 * `bigint` values, with the helpers of the mode (`bigint-runtime.ts`,
 * members of `_SYS`); it spells no other, so a program with another
 * operation declines (`admits()`). A helper throws a `NonFiniteValue` at a
 * pole, and one catch around the entry returns its number.
 */
export const JS_BIGINT: Syntax = deepFreeze({
  ...JS,
  // The lengths are `bigint` values; the loop of the elements added counts
  // with a number, as a build does.
  append: {
    ...JS.append!,
    open: (k, from, to) =>
      blocks(NUMBERS, k, `Number(${to})`, undefined, `Number(${from})`),
  },
  updateList: undefined,
  prefix: undefined,
  counters: {
    regions: [
      'build',
      'parallel.build',
      'build.flat',
      'filter',
      'filter.prefix',
      'rows.build',
      'rows.filter',
      'iterate',
    ],
    value: (i: string, lo?: string) =>
      lo === undefined ? `BigInt(${i})` : `${lo} + BigInt(${i})`,
    ops: {
      'elem': '$0[$1]',
      'rows.get.int': '$0[$1][$2]',
      'rows.len': 'BigInt($0[$1].length)',
    },
  },
  ops: {
    'add.int': '($0 + $1)',
    'sub.int': '($0 - $1)',
    'neg.int': '(-$0)',
    'mul.int': '($0 * $1)',
    'abs.int': '_SYS.babs($0)',
    'mod.int': '_SYS.bfloorMod($0, $1)',
    // Where it equals the floor remainder or is 0 with it (`truncates()` of
    // `print.ts`).
    'mod.int.trunc': '($0 % $1)',
    'floordiv.int': '_SYS.bfloorDiv($0, $1)',
    'exactdiv.int': '_SYS.bexactDiv($0, $1)',
    'absent.int': '_SYS.babsent()',
    'max.int': '_SYS.bmax($0, $1)',
    'min.int': '_SYS.bmin($0, $1)',
    'emax.int': '_SYS.bmax($0, $1)',
    'emin.int': '_SYS.bmin($0, $1)',
    'pow.int': '_SYS.bpow($0, $1)',
    'factorial.int': '_SYS.bfactorial($0)',
    'sign': '_SYS.bsign($0)',
    'binomial': '_SYS.bbinomial($0, $1)',
    'gcd': '_SYS.bgcd($0, $1)',
    'lcm': '_SYS.blcm($0, $1)',
    'remainder.int': '_SYS.bremainder($0, $1)',
    'fibonacci.int': '_SYS.bfibonacci($0)',
    'isprime': '_SYS.bisPrime($0)',
    'iscomposite': '_SYS.bisComposite($0)',
    'isodd': '(($0 & 1n) === 1n)',
    'iseven': '(($0 & 1n) === 0n)',
    'issquare': '_SYS.bisSquare($0)',
    'istriangular': '_SYS.bisTriangular($0)',
    'iscenteredsquare': '_SYS.btest.iscenteredsquare($0)',
    'isoctahedral': '_SYS.btest.isoctahedral($0)',
    'ishappy': '_SYS.btest.ishappy($0)',
    'isperfect': '_SYS.btest.isperfect($0)',
    'isabundant': '_SYS.btest.isabundant($0)',
    'isperfectpower': '_SYS.btest.isperfectpower($0)',
    'issquarefree': '_SYS.btest.issquarefree($0)',
    'divides': '_SYS.bdivides($0, $1)',
    'congruent': '_SYS.bcongruent($0, $1, $2)',
    'integersqrt': '_SYS.bint.integersqrt($0)',
    'totient': '_SYS.bint.totient($0)',
    'moebiusmu': '_SYS.bint.moebiusmu($0)',
    'primenu': '_SYS.bint.primenu($0)',
    'primeomega': '_SYS.bint.primeomega($0)',
    'sigma0': '_SYS.bint.sigma0($0)',
    'sigma1': '_SYS.bint.sigma1($0)',
    'nextprime': '_SYS.bint.nextprime($0)',
    'nextprimek': '_SYS.bint.nextprimek($0, $1)',
    'ackermann': '_SYS.bint.ackermann($0, $1)',
    'lucas': '_SYS.bint.lucas($0)',
    'catalan': '_SYS.bint.catalan($0)',
    'subfactorial': '_SYS.bint.subfactorial($0)',
    'bell': '_SYS.bint.bell($0)',
    'npartition': '_SYS.bint.npartition($0)',
    'stirling': '_SYS.bint.stirling($0, $1)',
    'eulerian': '_SYS.bint.eulerian($0, $1)',
    'jacobi': '_SYS.bint.jacobi($0, $1)',
    'digitsum': '_SYS.bint.digitsum($0, $1)',
    'digitsum10': '_SYS.bint.digitsum10($0)',
    'powermod': '_SYS.bint.powermod($0, $1, $2)',
    'modularinverse': '_SYS.bint.modularinverse($0, $1)',
    'fromdigits': '_SYS.bfromDigits($0, $1)',
    // The `bigint` operators read their operands in two's complement, as
    // the interpreter does.
    'bitand': '($0 & $1)',
    'bitor': '($0 | $1)',
    'bitxor': '($0 ^ $1)',
    'bitnot': '(~$0)',
    'bitshiftleft': '_SYS.bshiftLeft($0, $1)',
    'bitshiftright': '_SYS.bshiftRight($0, $1)',
    'bitget': '_SYS.bbitGet($0, $1)',
    'bitlength': '_SYS.bbitLength($0)',
    'bitcount': '_SYS.bbitCount($0)',
    'bitrotateleft': '_SYS.brotateLeft($0, $1, $2)',
    'bitrotateright': '_SYS.brotateRight($0, $1, $2)',
    ...COMPARISONS,
    'eq': JS.ops.eq,
    'ne': JS.ops.ne,
    ...LOGIC,
    'boole': '($0 ? 1n : 0n)',
    'elem': '$0[Number($1)]',
    'at': '_SYS.bat($0, $1)',
    'sort.int': '_SYS.bsort($0)',
    'ordering': '_SYS.bordering($0)',
    'wix': '_SYS.bwix($0, $1)',
    'wixs': { text: '_bwixs($0, $1)', helpers: ['_bwixs'] },
    'rows.agree': { text: '_bagree($0, $1)', helpers: ['_bagree'] },
    'rows.square': { text: '_bsquare($0, $1)', helpers: ['_bsquare'] },
    // A list of lists of integers of run-time length (README, "The rows
    // lane"): the arrays of JavaScript, whose elements are `bigint` values;
    // a count, a length and an index are `bigint` values, converted where
    // JavaScript reads or gives a number. An element out of range is the
    // pole `NaN` (`_SYS.bat`), the interpreter's `NaN`.
    'rows.chunk': '_SYS.chunk($0, Number($1))',
    'rows.partition': '_SYS.partition($0, Number($1))',
    'rows.pair': JS.ops['rows.pair'],
    'rows.chunks': 'BigInt(_SYS.chunkCount(Number($0)))',
    'rows.size': 'BigInt(_SYS.partitionSize(Number($0)))',
    'rows.at.int': '_SYS.bat(_SYS.bat($0, $1), $2)',
    'rows.count': 'BigInt($0.length)',
    'rows.len': 'BigInt($0[Number($1)].length)',
    'rows.width': 'BigInt($0.length === 0 ? 0 : $0[0].length)',
    'rows.of': JS.ops['rows.of'],
    'rows.get.int': '$0[Number($1)][Number($2)]',
    'rows.row': { text: '_browr($0, $1)', helpers: ['_browr'] },
    'rows.rowlen': '($1 < 0n ? 0n : BigInt($0[Number($1)].length))',
    'rows.rowlen.nan':
      '($1 < 0n ? _SYS.babsent() : BigInt($0[Number($1)].length))',
    'rows.join': JS.ops['rows.join'],
    'rows.order': JS.ops['rows.order'],
    // The matrices of integers (README, "Matrices"): the exact kernels of
    // the mode, and the extent of `IdentityMatrix`, whose comparison reads
    // a `bigint` as it is.
    'matdet.int': '_SYS.bdet($0, $1)',
    'matpow.int': '_SYS.bmatrixPower($0, $1)',
    // Of a matrix of a size known at run time, of the order `rows.order`.
    'rows.power': '_SYS.bmatrixPower($0, $1)',
    'rows.extent': JS.ops['rows.extent'],
    'recursion.next': JS.ops['recursion.next'],
    // A list local written in place: the index of `get` and `set` is the
    // position from 0 of `wix`, a `bigint`.
    'copy': JS.ops.copy,
    'get': '$0[Number($1)]',
    'set': '($0[Number($1)] = $2)',
    'getat': '_SYS.bat($0, $1)',
    'getatu': '_SYS.bat($0, $1)',
    'rangecount': '_SYS.brangeCount($0, $1, $2)',
    'rangestep': '($1 >= $0 ? 1n : -1n)',
    // A record (README, "Records"): the printer spells a field read with
    // `field` of the syntax, at a constant index in range, which cannot
    // throw (`bigintRows()`). A key that a dictionary of integers does not
    // own is the pole `NaN`, where the double mode gives NaN.
    'field': JS.ops.field,
    'field.len': JS.ops['field.len'],
    'nothing': JS.ops.nothing,
    'lookup.integer': '_SYS.blookup($0, $1)',
    'lookup.string': JS.ops['lookup.string'],
    // The count of a span, checked against its list: the helper of
    // JavaScript, whose comparisons read `bigint` operands as they are.
    'span.count': JS.ops['span.count'],
    // The length of a list that is not built (the pass `forward`).
    'listlen': JS.ops.listlen,
    // The string lane, with a `bigint` at each boundary with an integer.
    ...TEXT_BIGINT,
    'text.present': JS.ops['text.present'],
  },
  regions: {
    ...builds((out) => `BigInt(${out}.length)`, true),
    ...TEXT_REGIONS_BIGINT,
    'rows.flat.int': flatRows(bigint),
    'rows.matrix.int': JS.regions['rows.matrix.int'],
    'int.digits': helperList('blist.digits', bigint),
    'int.digits.width': helperList('blist.digits', bigint),
    'int.divisors': helperList('blist.divisors', bigint),
    'int.primefactors': helperList('blist.primefactors', bigint),
    'int.factors': helperList('blist.factors', bigint),
    // The indices from 0 sorted by a comparison, as the region of
    // JavaScript: each index is a `bigint`, and so is the comparison that
    // the region yields, which `Array.prototype.sort` reads as a number.
    'sortby': ({ outs: [out], args: [n], params: [i, j] }) => ({
      open: [
        `const ${out} = Array.from({ length: Number(${n}) }, (_, k) => BigInt(k)).sort((${i}, ${j}) => {`,
      ],
      close: ([y]) => [`  return Number(${y});`, '});'],
    }),
    // The elements of an `Iterate`, as the region of JavaScript: the count
    // is a `bigint`, which the guard reads before it is converted, and the
    // passes count with a number (`counters`).
    'iterate': ({ outs: [out], args: [n, x0], params: [k, acc] }) => ({
      open: [
        `const ${out}_n = ${n};`,
        ...(isSmallCount(n) ? [] : [guard(`${out}_n`, 'a list')]),
        `const ${out}_c = Number(${out}_n), ${out} = new Array(${out}_c);`,
        `let ${acc} = ${x0};`,
        blocks(NUMBERS, k, `${out}_c`),
      ],
      close: ([y]) => [`  ${acc} = ${out}[${k}] = ${y};`, '}'],
    }),
  },
  loopOpen: bigintLoopOpen,
  constant: (l) =>
    l.lane !== 'integer'
      ? JS.constant(l)
      : l.value < 0
        ? `(${BigInt(l.value)}n)`
        : `${BigInt(l.value)}n`,
  length: (list) => `BigInt(${list}.length)`,
  width: (list) => `BigInt(${list}.length === 0 ? 0 : ${list}[0].length)`,
  read: (text, t) =>
    t.lane === 'integer' && t.shape.length === 0 ? `BigInt(${text})` : text,
  map: (lengths, body) =>
    JS.map!(
      lengths.map((n) => `Number(${n})`),
      body
    ),
  entry: (body) => [
    'try {',
    ...body,
    '} catch (_e) { if (_e instanceof _SYS.NonFiniteValue) return _e.value; throw _e; }',
  ],
});

/**
 * Where the spelling `s` of an operation of the bigint mode can throw:
 * `false`, never; `true`, possibly; a number `k`, only where its operand `k`
 * is 0. It throws where it calls a helper of `_SYS` that can throw
 * (`HELPER_FAILURES` of `bigint-runtime.ts`; a number there names the
 * position of the divisor among the operands of the helper, which must be
 * an operand `$k` of the operation), calls another helper, or holds a
 * JavaScript operator that throws on `bigint` values (`/`, `%` and `**` at
 * a zero divisor or a negative exponent). An element read (`[`) gives
 * `undefined` out of range, on which the next `bigint` operator throws: it
 * can fail too. A helper of the string lane (`TEXT_HELPERS` of
 * `text-runtime.ts`) throws where it throws in the other modes, which the
 * effect of its row states, so it adds nothing; an operand of a helper can
 * be `Number($k)` or `BigInt($k)`, which do not throw on an integer. Every
 * other operator of the mode (`+`, `-`, `*`, a
 * comparison, `&&`, `&`) cannot throw on `bigint` operands below the
 * engine's BigInt size limit (V8: about 2^30 bits), past which every
 * operation throws a `RangeError` (a known limitation of
 * `docs/COMPILATION-MODEL.md`).
 */
function bigintFailure(s: {
  text: string;
  helpers: readonly string[];
}): boolean | number {
  if (s.helpers.length > 0 || /[[/%]|\*\*/.test(s.text)) return true;
  let at: false | number = false;
  for (const call of s.text.split('_SYS.').slice(1)) {
    const m = /^(\w+)(?:\.\w+)?\(((?:[^()]|(?:Number|BigInt)\(\$\d\))*)\)/.exec(
      call
    );
    const f =
      m === null
        ? true
        : Object.hasOwn(TEXT_HELPERS, m[1])
          ? false
          : (HELPER_FAILURES as Record<string, boolean | number | undefined>)[
              m[1]
            ];
    if (f === false) continue;
    if (f === undefined || f === true || at !== false) return true;
    const operand = /^\$(\d)$/.exec(m![2].split(',')[f]?.trim() ?? '');
    if (operand === null) return true;
    at = Number(operand[1]);
  }
  return at;
}

const BIGINT_ROWS = new WeakMap<
  readonly OperatorRow[],
  readonly OperatorRow[]
>();

/**
 * The rows `rows` with the effects of their operations in the bigint mode,
 * for the passes (README, "The `bigint` mode"): the effect of a row is the
 * larger of its own and of each spelling of its operations in `JS_BIGINT`
 * that can throw (`bigintFailure()`), `may-fail`. An operation that can
 * throw only at a zero divisor is in `failsAtZero`: `pure` where its divisor
 * is a constant other than 0 (`Mod(k, 3)`). In the other modes the same
 * operations give `NaN` where they fail here, and are `pure`.
 */
export function bigintRows(
  rows: readonly OperatorRow[]
): readonly OperatorRow[] {
  const known = BIGINT_ROWS.get(rows);
  if (known !== undefined) return known;
  const result = rows.map((row): OperatorRow => {
    if (row.effect === 'effectful') return row;
    let fails = false;
    const atZero: Record<string, number> = {};
    for (const [, , op] of row.signatures) {
      const s = spellingOf(JS_BIGINT, op);
      // A field read is printed by `field` of the syntax at a constant
      // index of the record's type (`verify()`), not by its spelling.
      if (s === undefined || op === 'field' || op === 'field.len') continue;
      const f = bigintFailure(s);
      if (f === false) continue;
      fails = true;
      if (typeof f === 'number' && row.effect === 'pure') atZero[op] = f;
    }
    if (!fails || row.effect === 'may-fail') return row;
    return {
      ...row,
      effect: 'may-fail',
      ...(Object.keys(atZero).length > 0 ? { failsAtZero: atZero } : {}),
    };
  });
  BIGINT_ROWS.set(rows, result);
  return result;
}

/** The function of the spelling of each operation that `bigintFold()`
 *  computes, by its name. */
const BIGINT_FOLDS = new Map<
  string,
  ((...args: unknown[]) => unknown) | null
>();

/**
 * The value of the operation `op` of the bigint mode on the constants
 * `args`, computed exactly by its spelling in `JS_BIGINT` and the helpers of
 * the mode, never by a double: an integer (a `number` where it is a safe
 * integer, else a `bigint`) or a boolean. `undefined` where the spelling
 * reads an element or calls a helper of the code, where an operand is not an
 * integer or a boolean, or where the spelling throws: such an operation is
 * not folded, and throws where the program evaluates it.
 */
export function bigintFold(
  op: string,
  args: readonly Constant[]
): number | bigint | boolean | undefined {
  let f = BIGINT_FOLDS.get(op);
  if (f === undefined) {
    const s = spellingOf(JS_BIGINT, op);
    f =
      s === undefined || s.helpers.length > 0 || s.text.includes('[')
        ? null
        : (new Function(
            '_SYS',
            '$',
            `return ${s.text.replace(/\$(\d)/g, '$[$1]')};`
          ).bind(undefined, BIGINT_HELPERS) as (...a: unknown[]) => unknown);
    BIGINT_FOLDS.set(op, f);
  }
  if (f === null) return undefined;
  const operands: (bigint | boolean)[] = [];
  for (const a of args) {
    if (typeof a === 'number' && Number.isSafeInteger(a))
      operands.push(BigInt(a));
    else if (typeof a === 'bigint' || typeof a === 'boolean') operands.push(a);
    else return undefined;
  }
  let value: unknown;
  try {
    value = f(operands);
  } catch {
    return undefined;
  }
  if (typeof value === 'boolean') return value;
  if (typeof value !== 'bigint') return undefined;
  return value >= -Number.MAX_SAFE_INTEGER && value <= Number.MAX_SAFE_INTEGER
    ? Number(value)
    : value;
}

export type JavaScriptResult = {
  /** The value of a call: an expression of the inputs object `_`, or for
   *  a root function literal, the function of the positional arguments and
   *  then the inputs object. It reads `_SYS` and the names that
   *  `preambleOnce` defines. */
  readonly code: string;
  /** The helpers and the functions that `code` calls, evaluated once when
   *  the code is loaded (`''` when there is none). They read `_SYS`. */
  readonly preambleOnce: string;
  /** The function of the inputs object, or of the positional arguments
   *  and then the inputs object (a root function literal). */
  readonly run: (...args: any[]) => number | boolean | unknown[];
  readonly printed: Printed;
  /** The asynchronous text of `runAsync()` when the program has pool
   *  loops (`outline()`): the per-call code of a runner of the parameters
   *  `_` (the inputs object) and `_run` (the state of the call,
   *  `run-async.ts`) over `preambleOnce`, which gives the promise of the
   *  value. */
  readonly asyncCode?: string;
  /** The code of the option `sampled` (`printSampled()`), over
   *  `preambleOnce`, and the functions that it gives. */
  readonly sampled?: {
    readonly code: string;
    readonly make: () => (vars: unknown) => unknown;
  };
};

/** The runtime `_SYS` of the code: over the engine `ce` (its draws, its
 *  random frame and its deadline, read at each call), or with no engine,
 *  that of `createJavaScriptRuntime()`. With `hosts`, the functions of the
 *  host that the code calls, as `_SYS.hosts` (`hostCaller()`). With
 *  `arrays`, the arrays of the program (`ArrayUse`), as `_SYS.arrays`:
 *  the references and the constructions; and the step after the stores of
 *  a unit (`arrayNote()`), which a call of the host runs first. With
 *  `hosts` and `assigns`, the write and the read of each variable that the
 *  code makes around a call of the host, as `_SYS.state` (`readAssigned()`,
 *  `writeAssigned()`). With `record`, the record of compiled code, as
 *  `_SYS.slots`, and the function values over it that the calls of the host
 *  receive (`recordRuntime()`). */
export function runtimeOf(
  ce?: ComputeEngine,
  hosts?: readonly HostCall[],
  arrays?: ArrayUse,
  assigns?: readonly Assigned[],
  pending?: ReturnType<typeof assignmentState>,
  sync?: ArraySync,
  record?: RecordPlan,
  privateFills?: ReadonlySet<number>
): SysHelpers {
  if (ce === undefined) {
    if (hosts !== undefined)
      throw new Error('slice: a call of a function of the host with no engine');
    if (arrays !== undefined)
      throw new Error('slice: an array of the engine with no engine');
    return createSysRuntime();
  }
  const sys = makeSysHelpers(engineRuntimeSource(ce));
  const recorded = record === undefined ? undefined : recordRuntime(ce, record);
  if (recorded !== undefined)
    Object.defineProperty(sys, 'slots', { value: recorded.slots });
  // CE-3606: a constructor can admit an incompatible reference through
  // a list. Never allow writes through another scoped type's layout.
  const checkedObject = (x: Expression | undefined, key: string) => {
    if (isObject(x)) {
      const t = x.type.type;
      if (
        typeof t === 'object' &&
        t.kind === 'reference' &&
        recordKey(t) === key
      )
        return x;
    }
    throw new TypeError('Expected an object of type ' + keyName(key) + '.');
  };
  const appendList = (prefix: Expression, extra: Expression) => {
    const parts = [prefix, extra];
    return snapshotListJoin(ce, parts, false) ?? ce.function('ListJoin', parts);
  };
  const collectionRecords = new Map<string, FieldType>();
  for (const t of arrays?.collectionRecords ?? []) {
    pinNominals(ce, t);
    collectionRecords.set(t.nominal!, t);
  }
  const readRecord = (x: Expression | undefined, owner: string) => {
    if (x === undefined || isMissingValue(x)) return undefined;
    const t = collectionRecords.get(owner)!;
    const ref = x.type.type;
    if (
      !isFunction(x) ||
      typeof ref !== 'object' ||
      ref.kind !== 'reference' ||
      recordKey(ref) !== owner ||
      x.operator !== keyName(owner) ||
      x.nops !== t.fields!.length
    )
      throw new TypeError('Expected a value of ' + keyName(owner));
    return Object.fromEntries(
      x.ops.map((op, i) => {
        const lane = t.fields![i].lane;
        const name = t.names![i];
        if (lane === 'string' && isString(op)) return [name, op.string];
        if (lane === 'integer' && isNumber(op) && op.isInteger)
          return [name, op.re];
        throw new TypeError('Expected ' + lane + ' in ' + name);
      })
    );
  };
  const boxRecord = (owner: string, value: unknown) => {
    const item = boxValue(ce, collectionRecords.get(owner)!, undefined, value);
    if (!item.isValid) throw new TypeError('Invalid record entry.');
    return item;
  };
  const note = arrays?.stores === true ? arrayNote(ce) : undefined;
  const before =
    pending === undefined
      ? note
      : () => {
          pending.flush();
          note?.();
        };
  if (hosts !== undefined)
    Object.defineProperty(sys, 'hosts', {
      value: Object.freeze(
        hosts.map((h) =>
          hostCaller(ce, h, before, sync?.after, recorded?.values)
        )
      ),
    });
  if (
    assigns !== undefined &&
    (pending !== undefined ||
      hosts !== undefined ||
      (arrays?.makers.length ?? 0) > 0)
  )
    Object.defineProperty(sys, 'state', {
      value: Object.freeze({
        stage: (j: number, y: unknown) => {
          pending!.put(j, y);
          return NaN;
        },
        get: (j: number) => {
          const v = readAssigned(ce, assigns[j], arrays?.cellAccess === true);
          // An array that a call of the host gave to the name: the code can
          // keep it in a local (`arraySync()`).
          if (assigns[j].array !== undefined) sync?.enter(v);
          return v;
        },
      }),
    });
  if (arrays !== undefined)
    Object.defineProperty(sys, 'arrays', {
      value: Object.freeze({
        refs: Object.freeze([...arrays.refs]),
        objectRefs: Object.freeze(arrays.objectRefs?.map((r) => r.value) ?? []),
        objects: Object.freeze(
          arrays.objects?.map(
            ({ name, pinned, layout }) =>
              (values: (Expression | number)[]) => {
                const slots = new Map<string, Expression>();
                layout.names.forEach((field, k) => {
                  const x = values[k];
                  if (
                    typeof x === 'number' &&
                    !Number.isFinite(x) &&
                    objectLayoutOfType(pinned.type)?.elements[field] !==
                      'number'
                  )
                    throw new TypeError('Expected a finite real.');
                  slots.set(field, typeof x === 'number' ? ce.number(x) : x);
                });
                return ce._object(name, slots, undefined, pinned);
              }
          ) ?? []
        ),
        checkedObject,
        objectAt(xs: Expression, i: number, key: string) {
          const x = xs.at(i);
          return x === undefined || isMissingValue(x)
            ? undefined
            : checkedObject(x, key);
        },
        characterList(x: Expression) {
          if (!isFunction(x, 'List')) throw new TypeError('Expected a list.');
          return x.ops;
        },
        characterSlice(xs: readonly Expression[], indexes: readonly number[]) {
          return indexes.map((i) => {
            const x = this.characterAt(xs, i);
            if (x === undefined) throw new RangeError('Missing character.');
            return x;
          });
        },
        characterAt(xs: readonly Expression[], i: number) {
          const x = xs[i < 0 ? xs.length + i : i - 1];
          if (x === undefined) return undefined;
          if (!isCharacter(x)) throw new TypeError('Expected a character.');
          return x.string;
        },
        lookupRecord(d: Expression, key: string, owner: string) {
          if (!isDictionary(d)) throw new TypeError('Expected a dictionary.');
          const x = d.get(key);
          return readRecord(x, owner);
        },
        recordList(items: readonly unknown[], owner: string) {
          // A read outside an ordinary list gives NaN; an optional
          // record uses undefined. Keep the position in either case.
          const values = Array.from(items, (item) =>
            item === undefined || Number.isNaN(item)
              ? ce.symbol('Missing')
              : boxRecord(owner, item)
          );
          return ce.function('List', values);
        },
        recordAt(xs: Expression, i: number, owner: string) {
          return readRecord(xs.at(i), owner);
        },
        lookupInteger(d: Expression, key: string) {
          if (!isDictionary(d)) throw new TypeError('Expected a dictionary.');
          const x = d.get(key);
          if (x === undefined) return NaN;
          if (!isNumber(x) || !x.isInteger)
            throw new TypeError('Expected an integer.');
          return x.re;
        },
        integerAt(xs: Expression, i: number) {
          const x = xs.at(i);
          if (x === undefined || isMissingValue(x)) return NaN;
          if (!isNumber(x) || !x.isInteger)
            throw new TypeError('Expected an integer.');
          return x.re;
        },
        integerList(values: ArrayLike<number>, prefix?: Expression) {
          const items = Array.from(values, (n) => {
            if (!Number.isInteger(n))
              throw new TypeError('Expected an integer.');
            return ce.number(n);
          });
          const extra = ce.function('List', items);
          return prefix === undefined ? extra : appendList(prefix, extra);
        },
        objectList(...items: Expression[]) {
          return ce.function('List', items);
        },
        emptyDictionary() {
          return ce.function('Dictionary', []);
        },
        takeObjects(xs: Expression, n: number) {
          return ce.function('Take', [xs, ce.number(n)]);
        },
        appendObject(xs: Expression, item: Expression) {
          return appendList(xs, ce.function('List', [item]));
        },
        appendRecord(xs: Expression, value: unknown, owner: string) {
          const item = boxRecord(owner, value);
          return appendList(xs, ce.function('List', [item]));
        },
        ...variantLists(ce, arrays.variantLists, appendList),
        stringElement(xs: Expression, k: number) {
          const x = xs.at(k + 1);
          if (!x || isMissingValue(x)) return undefined;
          if (!isString(x)) throw new TypeError('Expected a string.');
          return x.string;
        },
        appendString(xs: Expression, item: string) {
          if (typeof item !== 'string')
            throw new TypeError('Expected a string.');
          const extra = ce.function('List', [ce.string(item)]);
          return appendList(xs, extra);
        },
        editDictionary(
          d: Expression,
          key: string,
          value: unknown,
          owner?: string
        ) {
          if (!isDictionary(d) || typeof key !== 'string')
            throw new TypeError('Expected a dictionary and string key.');
          let item: Expression | undefined;
          if (owner !== undefined) {
            item = boxRecord(owner, value);
          } else if (value !== null) {
            if (typeof value !== 'number' || !Number.isInteger(value))
              throw new TypeError('Expected an integer.');
            item = ce.number(value);
          }
          const k = ce.string(key);
          const result =
            item === undefined
              ? deleteDictionaryKey(ce, d, k)
              : writeDictionaryKey(ce, d, k, item);
          // An invalid key must not replace the field with an error.
          if (!result || !isDictionary(result))
            throw new TypeError(result?.toString() ?? 'Expected a dictionary.');
          return result;
        },
        readListField(o: ObjectInterface, name: string) {
          // A new snapshot at every read. Another alias may replace the
          // field before the next read, including within this call.
          const read = (x: Expression | undefined): number | unknown[] => {
            if (isFunction(x, 'List')) return x.ops.map(read);
            // Exact constants such as Pi can still be boxed as symbols.
            const n = isNumber(x) ? x : x?.N();
            if (!isNumber(n) || n.isComplex)
              throw new TypeError('Expected a real numeric field.');
            return n.re;
          };
          return read(o._field(name));
        },
        storeListField(o: ObjectInterface, name: string, x: unknown) {
          const box = (v: unknown): Expression => {
            if (typeof v === 'number' && Number.isFinite(v))
              return ce.number(v);
            if (Array.isArray(v) || ArrayBuffer.isView(v))
              return ce.function(
                'List',
                Array.from(v as ArrayLike<unknown>, box)
              );
            throw new TypeError('Expected a finite real.');
          };
          // Finish boxing every row before publishing the new field.
          o._store(name, box(x));
          return x;
        },
        readRealField(o: ObjectInterface, name: string) {
          const x = o._field(name);
          if (!isNumber(x) || x.isComplex)
            throw new TypeError('Expected a real numeric field.');
          return x.re;
        },
        storeBoxedField(o: ObjectInterface, name: string, x: Expression) {
          o._store(name, x);
          return x;
        },
        storeRealField(o: ObjectInterface, name: string, x: number) {
          // Only number admits infinities and NaN.
          if (!Number.isFinite(x) && o._fieldType(name) !== 'number')
            throw new TypeError('Expected a finite real.');
          o._store(name, ce.number(x));
          return x;
        },
        storeField(o: ObjectInterface, name: string, x: number) {
          // An out-of-range integer array read can produce NaN.
          if (!Number.isInteger(x)) throw new TypeError('Expected an integer.');
          o._store(name, ce.number(x));
          return x;
        },
        // A host that kept the array at creation can replace a cell with
        // an unevaluated expression. Only concrete values can be read.
        readBoolean(a: ArrayInterface, i: number) {
          const x = a._read(i);
          if (isSymbol(x, 'True')) return true;
          if (isSymbol(x, 'False')) return false;
          if (isSymbol(x, 'Missing')) return undefined;
          throw new TypeError('Expected a boolean cell.');
        },
        storeBoolean(a: ArrayInterface, i: number, x: boolean) {
          if (typeof x !== 'boolean')
            throw new TypeError('Expected a boolean.');
          const error = a._store(i, x ? ce.True : ce.False);
          if (error !== undefined) throw new Error(error.toString());
          return x;
        },
        readNumber(a: ArrayInterface, i: number) {
          // A host hook can replace a cell even in a freshly made array.
          const x = a._read(i);
          if (!isNumber(x) || x.isComplex)
            throw new TypeError('Expected a real numeric cell.');
          return x.re;
        },
        readInteger(a: ArrayInterface, i: number) {
          const x = a._read(i);
          if (!isNumber(x))
            throw new TypeError('Expected a numeric integer cell.');
          return x.re;
        },
        storeNumber(a: ArrayInterface, i: number, x: number) {
          const error = a._store(i, ce.number(x));
          if (error !== undefined) throw new Error(error.toString());
          return x;
        },
        make: Object.freeze(
          arrays.makers.map((m, k) => {
            const make = arrayMaker(ce, m);
            const type = isFunction(m.call) ? m.call.ops[1] : undefined;
            const local =
              privateFills?.has(k) && isString(type) && type.string === 'real';
            return (...args: unknown[]) => {
              before?.();
              if (local) {
                const cells = privateRealCells(
                  ce,
                  args[0],
                  args[1],
                  args[2] === true,
                  args[3] as Scratch | undefined
                );
                if (cells !== undefined) {
                  // No host can retain or mark this array stale. Other
                  // arrays still synchronize at the usual boundary.
                  sync?.after();
                  return cells;
                }
              }
              const a = make(...args);
              // The allocation function and `ce.arrayCreated` of the host
              // ran: the new array and the arrays of the code, as after a
              // call of the host (`arraySync()`), when the code reads or
              // stores a cell.
              if (sync !== undefined) syncArray(a);
              sync?.enter(a);
              sync?.after();
              return a;
            };
          })
        ),
      }),
    });
  return sys;
}

/**
 * The entries of `_SYS` that `runtimeOf()` binds to the engine, each of
 * which can evaluate an expression of the engine, and so run a function
 * value that the code gave to the host (CE-1988; `docs/COMPILATION-MODEL.md`,
 * "Function values"). Each one is a point of store and read of the record
 * of compiled code: the code stores the locals that a function literal
 * reads before the call of the host that receives it, and reads back the
 * ones that it writes after the call. A function value given to a position
 * declared `keeps: false` runs only during that call, so the other entries
 * run none: an allocation of an array, and the read of a variable of the
 * engine after a call of the host. The other entries of `_SYS`
 * (`makeSysHelpers()`) read no engine. A test lists the entries that
 * `runtimeOf()` adds and fails for one that is not here.
 */
export const ENGINE_ENTRIES: Readonly<Record<string, string>> = Object.freeze({
  hosts: 'a call of the host: the record is stored before it and read after it',
  arrays:
    'an allocation of an array (`ArrayFrom`): it runs no function value of a keeps: false position',
  state:
    'a variable of the engine around a call of the host: it runs no function value of a keeps: false position',
  slots: 'the store and the read of the record',
});

/**
 * The record of compiled code of the plan `plan` (CE-1988), made once when
 * the code is loaded: `slots`, the store and the read of the code
 * (`_SYS.slots`), and `values`, the function value of each literal of the
 * plan, which a call of the host gives in place of the literal
 * (`hostCaller()`).
 *
 * Each function value is made as the interpreter makes one
 * (`captureNestedLocals()` of `function-utils.ts`): the literal with a new
 * body `Block` whose scope stands for the body scope of the literal
 * (`registerFunctionValueScope()`) and has as its parent an activation of
 * the scope around the literal, registered as a call frame over the record
 * (`registerCallFrame()`). The record holds the locals of every block of
 * the code that the literals read: the interpreter finds a local by its
 * definition in the first activation on the chain that has it.
 */
function recordRuntime(
  ce: ComputeEngine,
  plan: RecordPlan
): {
  slots: {
    store: (k: number, x: unknown) => number;
    read: (k: number) => unknown;
  };
  values: ReadonlyMap<Expression, Expression>;
} {
  const { slots } = plan;
  for (const s of slots) pinNominals(ce, s.type);
  const record = new CompiledRecord(
    ce,
    slots.map((s) => s.definition),
    slots.map((s) => s.name),
    slots.map((s) => s.written ?? s.type.lane),
    (k, x) => boxValue(ce, slots[k].type, slots[k].mark, x),
    (k, v) => {
      const lane = slots[k].written;
      if (lane === 'boolean')
        return isSymbol(v, 'True')
          ? true
          : isSymbol(v, 'False')
            ? false
            : undefined;
      if (lane === undefined) return undefined;
      const n = v.N();
      return isNumber(n) && n.im === 0 ? n.re : undefined;
    }
  );
  const values = new Map<Expression, Expression>();
  for (const literal of plan.literals) {
    const block = isFunction(literal) ? literal.ops[0] : undefined;
    if (!isFunction(literal) || !isFunction(block))
      throw new Error('slice: a captured function value that is not a literal');
    const scope = block.localScope!;
    const around = scope.parent!;
    const frame = { ...around };
    registerCallFrame(frame, around, record);
    const valueScope = { ...scope, parent: frame };
    registerFunctionValueScope(valueScope, scope);
    const body = ce._fn('Block', block.ops, {
      scope: valueScope,
      metadata: { sourceOffsets: block.sourceOffsets },
    });
    values.set(
      literal,
      ce._fn('Function', [body, ...literal.ops.slice(1)], {
        metadata: { sourceOffsets: literal.sourceOffsets },
      })
    );
  }
  return {
    slots: Object.freeze({
      store: (k: number, x: unknown) => record.store(k, x),
      read: (k: number) => record.read(k),
    }),
    values,
  };
}

/** The synchronization of the arrays that the code reads or stores with a
 *  host that marked one stale (`ArrayInterface.markStale()`), at the points
 *  where the code reads its arrays again: `run` when `run()` starts, and
 *  `after` after each call of a function of the host and each construction
 *  of an array. `enter` records an array that enters the code in this call
 *  (a construction, or a read of an assigned name after a call of the host),
 *  which no input holds. */
type ArraySync = {
  readonly run: (body: JavaScriptResult['run']) => JavaScriptResult['run'];
  readonly after: () => void;
  readonly enter: (a: unknown) => void;
};

/** One test of the mark of the array `a`, and its fetch when it is set. */
function syncArray(a: unknown): void {
  const x = a as ArrayInterface | undefined;
  if (x?._fetch !== undefined) x._refresh();
}

/**
 * The synchronization of the arrays of the program `p` (`ArraySync`), or
 * `undefined` when the code reaches no array, or reads and stores no cell
 * (`ArrayUse.cellAccess`): a stale array then stays stale, and the engine
 * runs its fetch at the next access of its cells. An array enters the code
 * during a call in one of these ways, and each one is reached:
 * - an input of the entry (a parameter, a name of `ArrayUse.names` or an
 *   assigned name, which `run()` reads and gives the code; a record input
 *   that holds an array declines): `places`, from the arguments;
 * - a value of a name that the program holds (`ArrayUse.refs`): `refs`;
 * - a construction (`_SYS.arrays.make`): `entered`;
 * - the read of an assigned name after a call of the host
 *   (`_SYS.state.get`, `readAssigned()`), which can give another array
 *   than the input, and which the code can keep in a local: `entered`.
 * A call of the host gives no array (its value is a number or a boolean),
 * and receives none that the code did not reach in one of these ways.
 * `entered` is a `WeakSet` of the current call, which keeps none of them.
 *
 * Each point first tests the size of the stale arrays of the engine
 * (`staleArrays()`): when no array is stale it does nothing more. Otherwise
 * it runs the fetch of each array of the inputs and `refs` that is stale,
 * and, when an array entered the call, walks the stale arrays: it deletes
 * the entry of an array that was collected, and runs the fetch of one in
 * `entered`. A stale array that the code cannot reach stays stale. The cost
 * when nothing is stale is one test at each point and one `WeakSet` add for
 * each array that enters the code by `entered`; no test runs in the code.
 * While an array that the code cannot reach stays stale, each point also
 * tests the inputs and `refs`, and walks the stale arrays when an array
 * entered the call.
 */
function arraySync(ce: ComputeEngine, p: Program): ArraySync | undefined {
  if (p.arrays?.cellAccess !== true) return undefined;
  const entry = entryOf(p);
  const literal = entry.literal === true;
  const positional = argumentIndex(entry, entry.positional ?? 0);
  // Where each array input is: the argument, and its key in the inputs
  // object.
  const places: { arg: number; key?: string }[] = [];
  entry.paramNames.forEach((name, k) => {
    if (entry.lengthOf[k] || p.types[entry.body.params[k]].lane !== 'array')
      return;
    const i = argumentIndex(entry, k);
    places.push(
      literal && i < positional
        ? { arg: i }
        : { arg: literal ? positional : 0, key: name }
    );
  });
  const refs = p.arrays.refs;
  const makes = p.arrays.makers.length > 0;
  if (places.length === 0 && refs.length === 0 && !makes) return undefined;
  // The code runs host code while it runs: a call of the host, or the
  // allocation function and `ce.arrayCreated` of a construction.
  const hosts = (p.hosts?.length ?? 0) > 0 || makes;
  const stale = staleArrays(ce);
  const syncAll = (args: unknown[]) => {
    for (const r of refs) syncArray(r);
    for (const x of places) {
      let v: unknown = args[x.arg];
      if (x.key !== undefined)
        v = (v as Record<string, unknown> | undefined)?.[x.key];
      syncArray(v);
    }
  };
  // The arguments of the current call, while it runs, and the arrays that
  // entered it; a call of the code from host code has its own.
  let args: unknown[] | undefined;
  let entered: WeakSet<object> | undefined;
  // The inputs and `refs`, then, when an array entered the call, the walk
  // of the stale arrays. A copy: a fetch can mark an array again. With no
  // array entered, the walk could only drop the entries of collected
  // arrays, which `staleCollected` drops.
  const syncStale = (given: unknown[]) => {
    syncAll(given);
    if (entered === undefined) return;
    for (const ref of Array.from(stale)) {
      const a = ref.deref();
      if (a === undefined) stale.delete(ref);
      else if (entered?.has(a)) syncArray(a);
    }
  };
  const after = () => {
    if (stale.size !== 0 && args !== undefined) syncStale(args);
  };
  return {
    run: (body) =>
      hosts
        ? (...given) => {
            const callerArgs = args;
            const callerEntered = entered;
            args = given;
            entered = undefined;
            try {
              if (stale.size !== 0) syncStale(given);
              return body(...given);
            } finally {
              args = callerArgs;
              entered = callerEntered;
            }
          }
        : (...given) => {
            if (stale.size !== 0) syncStale(given);
            return body(...given);
          },
    after,
    enter: (a) => {
      if (args !== undefined && typeof a === 'object' && a !== null)
        (entered ??= new WeakSet()).add(a);
    },
  };
}

/** The field `k` of the record `x` of the IR type `t`: by its name for a
 *  record with names, an object, by its index for one with none, an
 *  array (README, "Records"). */
function recordField(t: FieldType, x: unknown, k: number): unknown {
  const name = t.names?.[k];
  return name === undefined
    ? (x as readonly unknown[])[k]
    : (x as Record<string, unknown>)[name];
}

/** Whether a value of the IR type `t` holds an array of the engine: an
 *  array, or a record (or a list of records) with such a field. */
function holdsArray(t: FieldType): boolean {
  return (
    t.lane === 'array' ||
    (t.lane === 'record' && (t.fields ?? []).some(holdsArray))
  );
}

/** The fetch of each array that the value `x` of the IR type `t` holds
 *  (`holdsArray()`), as `boxValue()` gives them to the engine. */
function syncValue(t: FieldType, x: unknown): void {
  if (t.lane === 'array') return syncArray(x);
  if (t.lane !== 'record') return;
  if (t.shape.length > 0) {
    const element = { ...t, shape: t.shape.slice(1) };
    for (const y of x as readonly unknown[]) syncValue(element, y);
    return;
  }
  (t.fields ?? []).forEach((f, k) => syncValue(f, recordField(t, x, k)));
}

/** Actual writes of the current call. Recursive entry from a host callback
 *  starts a fresh frame and restores the caller's frame on exit. */
function assignmentState(ce: ComputeEngine, assigns: readonly Assigned[]) {
  let writes: Map<number, unknown> | undefined;
  const flush = (): void => {
    if (writes === undefined) return;
    for (const [index, value] of writes)
      writeAssigned(ce, assigns[index], value);
    writes.clear();
  };
  return {
    put: (index: number, value: unknown) => writes!.set(index, value),
    flush,
    run(body: JavaScriptResult['run']): JavaScriptResult['run'] {
      return (...args) => {
        const caller = writes;
        writes = new Map();
        try {
          const result = body(...args);
          flush();
          return result;
        } finally {
          writes = caller;
        }
      };
    },
  };
}

/** What a store of the interpreter does after its write
 *  (`BoxedArray._store()`), once for the stores of a unit of compiled code
 *  (decision C4 of `docs/plans/2026-11-25-mutable-arrays-spec.md`): the
 *  store epoch of the engine advances, which the memo of a pure
 *  application reads, and one state event is registered. The code runs it
 *  before each call of a function of the host and when `run()` returns or
 *  throws. */
export function arrayNote(ce: ComputeEngine): () => void {
  return () => {
    ce._objectStoreEpoch += 1;
    ce._noteStateEvent({ kind: 'object-store' });
  };
}

type Scratch = { cells?: Float64Array };

/**
 * A private array needs only the fields read by arr.get, arr.set and
 * arr.len. Keep the engine's construction order and object tracking. Hooks
 * can change between calls, and a budget also covers asynchronous runs.
 */
function privateRealCells(
  ce: ComputeEngine,
  fill: unknown,
  n: unknown,
  output: boolean,
  scratch?: Scratch
) {
  if (
    ce.arrayAllocation !== undefined ||
    ce.arrayCreated !== undefined ||
    ce._deadlineFrame !== undefined ||
    ce._allocationFrame !== undefined ||
    !Object.is(fill, 0) ||
    typeof n !== 'number' ||
    !Number.isInteger(n) ||
    n < 1 ||
    n > DEFAULT_MAX_ARRAY_BYTES / Float64Array.BYTES_PER_ELEMENT
  )
    return undefined;
  let cells: Float64Array | number[];
  try {
    // scanOutput proves both the seed and every later write before
    // ListFrom. With hooks or a budget the boxed path still copies.
    if (output) cells = new Array<number>(n);
    // Keep the logical construction even on a hit. Only the backing
    // store survives, and only until this invocation leaves the loop.
    else if (scratch?.cells?.length === n) cells = scratch.cells;
    else {
      cells = new Float64Array(n);
      if (scratch) scratch.cells = cells;
    }
  } catch (e) {
    if (!(e instanceof RangeError)) throw e;
    throw arrayConstructionError(arrayAllocationRefused(ce, n));
  }
  nextSerial(ce);
  noteObjectConstructed(ce);
  return { _cells: cells, _count: n, _version: 0 };
}

function arrayConstructionError(r: Expression | undefined): Error {
  return new Error(
    `\`ArrayFrom\` of compiled code gives ${r?.toString() ?? 'no value'}, not an array`
  );
}

/** The construction `m` (`ArrayFrom(xs, type)` of the program) of the
 *  engine: the construction of the interpreter (`evaluateArrayFrom()`)
 *  over the engine's value of the source that the code gives (a `List` of
 *  its numbers, `Repeat(v, n)`, or the array), so that the allocation
 *  function and `ce.arrayCreated` of the host see it and the array has the
 *  cell type of the operand. The source is a value, so it is not evaluated
 *  again: `Repeat(v, n)` then fills the storage with `v`, as the interpreter
 *  does for a count above `ce.maxCollectionSize`, and makes no list of `n`
 *  elements (CE-3228). An error of the engine (`array-allocation-refused`,
 *  `incompatible-type`) throws. */
function arrayMaker(
  ce: ComputeEngine,
  m: ArrayMaker
): (...args: unknown[]) => Expression {
  const call = m.call as Expression & { ops: ReadonlyArray<Expression> };
  const type = call.ops[1];
  const staticType = call.ops[0].type.type;
  if (m.value !== undefined) pinNominals(ce, m.value);
  // The operands are canonical values: `_fn()` makes the source with no
  // canonicalization, which took most of the time of a small construction.
  return (x, n) => {
    if (m.value?.lane === 'boolean' && typeof x !== 'boolean')
      throw new TypeError('Expected a boolean fill value.');
    const source =
      m.source === 'copy'
        ? (x as Expression)
        : m.source === 'fill'
          ? ce._fn('Repeat', [
              boxValue(ce, m.value!, undefined, x),
              ce.number(n as number),
            ])
          : ce._fn(
              'List',
              Array.from(x as ArrayLike<number>, (y) => ce.number(y))
            );
    const r = evaluateArrayFrom(ce, source, type, staticType);
    if (r === undefined || !isMutableArray(r)) throw arrayConstructionError(r);
    return r;
  };
}

/**
 * The engine's value of the value `x` of the code, of the IR type `t` and
 * the tuple mark `mark`, as the interpreter holds it (CE-1652, step 5;
 * `README.md`, "Records"): a record of a named tuple type is the
 * application of the constructor of its type to its fields, the record of
 * the arguments of a rest parameter the `Tuple` of its fields and
 * `ListFrom` of it their `List` (`IRType.head`), a list a `List` and a
 * tuple (the axis of its mark) a `Tuple` of its elements, a field of the
 * lane `nothing` the symbol `Nothing`, a string a string, a boolean `True`
 * or `False`, a colour the head of its space, and a number a number.
 * `unboxable()` of `lower.ts` admits no other type (a record of no names, a
 * colour that can be of several spaces, a complex number).
 */
function boxOpaque(ce: ComputeEngine, x: unknown): Expression {
  if (x === null || x === undefined) return ce.symbol('Nothing');
  if (typeof x === 'string') return ce.string(x);
  if (typeof x === 'boolean') return x ? ce.True : ce.False;
  if (typeof x === 'number') return ce.number(x);
  // A colour (CE-2084): an object, where a list is an array or a typed
  // array.
  if (typeof x === 'object' && 'space' in x)
    return boxColor(ce, x as CompiledColor);
  return ce.function(
    'List',
    Array.from(x as ArrayLike<unknown>, (y) => boxOpaque(ce, y))
  );
}

/** The engine's value of the colour object `c` (`_SYS.color()`): the head
 *  of the space of the interpreter's value, of its channels, and of its
 *  alpha when it has one (CE-1952). */
function boxColor(ce: ComputeEngine, c: CompiledColor): Expression {
  const head = { rgb: 'Rgb', hsl: 'Hsl', hsv: 'Hsv', oklab: 'Oklab' };
  return ce.function(head[c.space as keyof typeof head] ?? 'Oklch', [
    ce.number(c.c0),
    ce.number(c.c1),
    ce.number(c.c2),
    ...(c.alpha === undefined ? [] : [ce.number(c.alpha)]),
  ]);
}

/**
 * The record of each nominal field type of the compiled code, and the scope
 * that declared it, as they were when the code was compiled: the code holds
 * the record strongly through its field types, so a value that it boxes
 * later is a value of that record, also once the scope is popped and the name
 * names another record ({@link applyConstructor}). The scope is held
 * strongly, as a closure of the interpreter holds the scope that defined it:
 * the compiled function keeps that scope and its parents alive, so whether a
 * boxing call returns a value does not depend on when the collector runs.
 */
const PINNED = new WeakMap<
  FieldType,
  { record: ScopedRecord; scope: ScopeLike | undefined }
>();

/** The element type of each list field type that {@link boxValue} boxes,
 * made once, so that it is pinned once. */
const ELEMENT_TYPES = new WeakMap<FieldType, FieldType>();

/** Pin the records of the nominal types of `t` and of its fields
 * ({@link PINNED}). */
function pinNominals(ce: ComputeEngine, t: FieldType): void {
  if (PINNED.has(t)) return;
  if (t.nominal !== undefined) {
    const record = recordOfKey(ce._typeRegistry, t.nominal);
    if (record !== undefined) {
      PINNED.set(t, { record, scope: liveRecordScope(record) });
    }
  }
  for (const f of t.fields ?? []) pinNominals(ce, f);
}

/**
 * The application of the constructor of the nominal type whose identity key
 * is `key` (`IRType.nominal`) to `ops`. The constructor is read in the scope
 * that declared the record: two records of one name (`Point`, `Point#2`)
 * each have their own constructor
 * (`docs/plans/2026-11-30-scoped-types-and-protocols.md`, section 3.3).
 * `pinned` is the record and the scope that the code was compiled against
 * ({@link PINNED}).
 */
function applyConstructor(
  ce: ComputeEngine,
  key: string,
  ops: Expression[],
  pinned?: { record: ScopedRecord; scope: ScopeLike | undefined }
): Expression {
  const name = keyName(key);
  const record = pinned?.record ?? recordOfKey(ce._typeRegistry, key);
  const scope =
    pinned?.scope ??
    (record === undefined ? undefined : liveRecordScope(record));
  // A record that is gone, or whose scope was gone when the code was
  // compiled, has no constructor to call: the name, read in the current
  // scope, can name another record.
  if (
    record === undefined
      ? key !== name
      : scope === undefined && recordScope(record) !== undefined
  )
    throw new Error(
      `The constructor of the type \`${name}\` is no longer available: the scope that declared it is gone`
    );
  if (scope === undefined || scope === ce.context.lexicalScope)
    return ce.function(name, ops);
  return ce._inScope(scope as typeof ce.context.lexicalScope, () =>
    ce.function(name, ops)
  );
}

/** Restore the constructor in its declaring scope. Tagged and erased
 *  representations use the same layout as the JavaScript printer. */
function variantLists(
  ce: ComputeEngine,
  plans: ArrayUse['variantLists'],
  append: (xs: Expression, extra: Expression) => Expression
) {
  type Boxer = (item: unknown) => Expression;
  const readers = new Map<string, (x: Expression) => unknown>();
  const families = new Map<string, Map<string, Boxer>>();
  for (const { owner, constructors } of plans ?? []) {
    const cases = new Map<string, Boxer>();
    families.set(owner, cases);
    for (const { record, layout, key } of constructors) {
      const pinned = { record, scope: liveRecordScope(record) };
      readers.set(recordKey(record), (x) => {
        if (!isFunction(x) || x.nops !== layout.operands.length)
          throw new TypeError('Invalid variant payload');
        if (layout.kind === 'nothing') return null;
        const values = x.ops.map((v, k) => {
          if (layout.operands[k].shape.length)
            return Array.from(
              { length: Number(v.count) },
              (_, i) => v.at(i + 1)!.re
            );
          if (isNumber(v)) return v.re;
          if (isString(v)) return v.string;
          if (isSymbol(v, 'True')) return true;
          if (isSymbol(v, 'False')) return false;
          throw new TypeError('Invalid variant payload');
        });
        if (layout.kind === 'value') return values[0];
        if (layout.kind === 'tuple') return values;
        return {
          _tag: key,
          ...Object.fromEntries(
            layout.keys.map((name, k) => [name, values[k]])
          ),
        };
      });
      cases.set(key, (x) => {
        const ops = layout.operands.map((t, k) => {
          const field = layout.kind === 'tagged' ? layout.keys[k] : k;
          const v =
            layout.kind === 'value' ? x : (x as Record<string, unknown>)[field];
          if (t.lane === 'integer') {
            const valid = t.shape.length
              ? (v as number[]).every(Number.isInteger)
              : Number.isInteger(v);
            if (!valid) throw new TypeError('Expected an integer.');
          }
          return boxValue(ce, t, undefined, v);
        });
        return applyConstructor(ce, recordKey(record), ops, pinned);
      });
    }
  }
  const appendVariant = (xs: Expression, item: unknown, owner: string) => {
    let key: string;
    if (item === null) key = 'null';
    else if (Array.isArray(item) || ArrayBuffer.isView(item)) key = 'array';
    else if (typeof item === 'object') key = (item as { _tag: string })._tag;
    else key = typeof item;
    const box = families.get(owner)?.get(key);
    if (!box)
      throw new TypeError('Expected a constructor of ' + keyName(owner));
    const value = box(item);
    if (!value.isValid) throw new TypeError('Invalid variant payload');
    return append(xs, ce.function('List', [value]));
  };
  return {
    appendVariant,
    variantElement(xs: Expression, k: number, owner: string) {
      const x = xs.at(k + 1);
      const ref = x?.type.type;
      if (
        x &&
        typeof ref === 'object' &&
        ref.kind === 'reference' &&
        ref._sumOf === owner
      ) {
        const read = readers.get(recordKey(ref));
        if (read) return read(x);
      }
      throw new TypeError('Expected a constructor of ' + keyName(owner));
    },
  };
}

function boxValue(
  ce: ComputeEngine,
  t: FieldType,
  mark: number | undefined,
  x: unknown
): Expression {
  // An opaque field (`FieldType`): its type does not say which value it
  // holds, so the value itself does (`opaqueLane()`).
  if (t.opaque) return boxOpaque(ce, x);
  // An array of the engine: the same reference.
  if (t.lane === 'array') return x as Expression;
  if (t.lane === 'rows')
    return ce.function(
      'List',
      Array.from(x as ArrayLike<unknown>, (row) =>
        boxValue(ce, { lane: 'real', shape: ['carried'] }, undefined, row)
      )
    );
  if (isRecord(t)) {
    const fields = (t.fields ?? []).map((f, k) =>
      boxValue(ce, f, t.marks?.[k], recordField(t, x, k))
    );
    // A dictionary literal (CE-1771): the dictionary of its keys; of a
    // declared record type, the application of its constructor to it
    // (CE-1914).
    if (t.head === 'Dictionary') {
      const d = ce.function(
        'Dictionary',
        fields.map((y, k) =>
          ce.function('KeyValuePair', [ce.string(t.names![k]), y])
        )
      );
      return t.nominal === undefined
        ? d
        : applyConstructor(ce, t.nominal, [d], PINNED.get(t));
    }
    return t.nominal === undefined
      ? ce.function(t.head!, fields)
      : applyConstructor(ce, t.nominal, fields, PINNED.get(t));
  }
  if (t.shape.length > 0) {
    // The element of a list of records is of its record type.
    let inner = ELEMENT_TYPES.get(t);
    if (inner === undefined) {
      inner = { ...t, shape: t.shape.slice(1) };
      ELEMENT_TYPES.set(t, inner);
      const pinned = PINNED.get(t);
      if (pinned !== undefined) PINNED.set(inner, pinned);
    }
    const m = mark === undefined || mark === 0 ? undefined : mark - 1;
    return ce.function(
      mark === 0 ? 'Tuple' : 'List',
      Array.from(x as ArrayLike<unknown>, (y) => boxValue(ce, inner, m, y))
    );
  }
  switch (t.lane) {
    case 'nothing':
      return ce.symbol('Nothing');
    case 'color':
      return boxColor(ce, x as CompiledColor);
    case 'boolean':
      return x ? ce.True : ce.False;
    case 'string':
      return ce.string(x as string);
    default:
      return ce.number(x as number);
  }
}

/**
 * The function that the code calls for a call of the function `h` of the
 * host (`hostCall()` of `lower.ts`): it boxes each argument (a number, a
 * boolean or a string; a list, a tuple or a record with
 * `boxValue()`), evaluates the call in the engine, as the
 * interpreter evaluates it, and gives its value on the lane of `h`: a
 * machine number (NaN for a value that is not a real number), a boolean
 * (a `TypeError` for another value), or NaN for `nothing`, whose value the
 * code does not read. The call is bound to the definition of the call of
 * the program (`_withSameBinding()`), whatever the scope of the engine is
 * when the code runs.
 */
function hostCaller(
  ce: ComputeEngine,
  h: HostCall,
  before?: () => void,
  after?: () => void,
  recorded?: ReadonlyMap<Expression, Expression>
): (...args: unknown[]) => number | boolean {
  const call = h.call as unknown as {
    _withSameBinding(ops: ReadonlyArray<Expression>): Expression;
  };
  // The arguments that hold an array, which the call can mark stale; none
  // when the code synchronizes no array (`after` undefined, `arraySync()`):
  // it reads no cell, so the fetch waits for the next access of the cells.
  const arrayArgs =
    after === undefined
      ? []
      : h.types.flatMap((t, k) => (holdsArray(t) ? [k] : []));
  const stale = staleArrays(ce);
  for (const t of h.types) pinNominals(ce, t);
  return (...args) => {
    // The stores of the unit before the call (`arrayNote()`).
    before?.();
    // A function value (`IRType.engine`; CE-1911): its expression, which
    // the evaluation of the call evaluates, as the interpreter's does; for
    // a literal that reads a local of the code, the function value over
    // the record of the code (CE-1988, `recordRuntime()`).
    const ops = args.map((x, k) =>
      h.values?.[k] !== undefined
        ? (recorded?.get(h.values[k]) ?? h.values[k])
        : h.types[k].shape.length > 0 ||
            h.marks[k] !== undefined ||
            h.types[k].lane === 'record' ||
            h.types[k].lane === 'array' ||
            h.types[k].lane === 'color'
          ? boxValue(ce, h.types[k], h.marks[k], x)
          : h.args[k] === 'boolean'
            ? x
              ? ce.True
              : ce.False
            : h.args[k] === 'string'
              ? ce.string(x as string)
              : ce.number(x as number)
    );
    const value = call._withSameBinding(ops).evaluate();
    // The arrays that the call marked stale: those it received, and those
    // of the code (`arraySync()`). One test when no array is stale.
    if (stale.size !== 0) {
      for (const k of arrayArgs) syncValue(h.types[k], args[k]);
      after?.();
    }
    if (h.result === 'nothing') return NaN;
    if (h.result === 'boolean') {
      if (isSymbol(value, 'True')) return true;
      if (isSymbol(value, 'False')) return false;
      throw new TypeError(
        `The function \`${h.name}\` of the host gives ${value.toString()}, ` +
          `not a boolean.`
      );
    }
    // A value that still holds a call of the function (one that `evaluate`
    // left unevaluated) is not read: its `N()` would call the host function
    // again. An exact value (`Sqrt(3)`, `2Pi`) is read as its machine number.
    if (!isNumber(value) && value.has(h.name)) return NaN;
    const n = value.N();
    return isNumber(n) && n.im === 0 ? n.re : NaN;
  };
}

/**
 * The value of the variable `x` of the engine that a root function literal
 * assigns (`Program.assigns`), as the code takes it: a machine number, a
 * boolean, a list of them or a list of such lists, the engine's array, or
 * the colour object (`CompiledColor`) of the space of the head of a colour,
 * which the code reads in sRGB (`color.in`). `run()` reads it when it
 * starts, and the code after each call of a function of the host
 * (`_SYS.state`). An exact value (`1/30 * pi`) is read as its machine
 * number, and a list that an interpreted call holds lazily
 * (`Rest(List(1, 2, 3))`) by its elements, and a colour that is not
 * evaluated (`Rgb255(255, 0, 0)`) by its value. With `fetch` (the program
 * reads, stores or exchanges a cell, `ArrayUse.cellAccess`), the pending
 * fetch of a stale array runs (`markStale()`). A variable that holds no
 * value of its lane (no value, a complex number for a `number`, an array of
 * other cells, a value that is not a colour) throws a `TypeError`. A colour
 * channel that is not a number (`Rgb(a, 0, 0)` with no value of `a`) is
 * read as `NaN`.
 */
export function readAssigned(
  ce: ComputeEngine,
  x: Assigned,
  fetch: boolean
):
  | number
  | boolean
  | Expression
  | CompiledColor
  | (number | boolean)[]
  | (number | boolean)[][] {
  const v = x.definition.value;
  if (x.array !== undefined) {
    arrayEntryCheck(ce, x.array, `The variable \`${x.name}\``)(v);
    if (fetch) syncArray(v);
    return v!;
  }
  // A colour (CE-1987): the object of the space of its head, which the
  // code reads in sRGB (`color.in`), as a colour input. A value that the
  // host assigned unevaluated (`Rgb255(255, 0, 0)`) is evaluated first, as
  // the interpreter reads it. The channels are kept as they are: `color.in`
  // clamps an infinite channel as the interpreter does, and a channel that
  // is not a number is `NaN` (a caveat of compiled code).
  if (x.lane === 'color' && v !== undefined) {
    const c = interpretedColorValue(v) ?? interpretedColorValue(v.evaluate());
    if (c !== undefined) return c;
  }
  // The machine value of the element `y` of the lane of `x`, or `undefined`.
  const scalar = (y: Expression | undefined): number | boolean | undefined => {
    if (x.lane === 'boolean') {
      if (isSymbol(y, 'True')) return true;
      if (isSymbol(y, 'False')) return false;
      return undefined;
    }
    const n = y?.N();
    return isNumber(n) && n.im === 0 ? n.re : undefined;
  };
  // A point is a tuple, which is not a collection: its elements are its
  // operands (`docs/plans/2026-11-29-tuple-as-value.md`).
  const elements = (y: Expression | undefined): Expression[] | undefined =>
    isFunction(y, 'Tuple')
      ? [...y.ops]
      : y?.isFiniteCollection === true && !isString(y)
        ? [...y.each()]
        : undefined;
  if (x.rows) {
    // A list of lists: an array of arrays of the values of the elements.
    const rows = elements(v)?.map((row) => elements(row)?.map(scalar));
    if (rows?.every((row) => row?.every((y) => y !== undefined)))
      return rows as (number | boolean)[][];
  } else if (x.list) {
    const items = elements(v)?.map(scalar);
    if (items?.every((y) => y !== undefined))
      return items as (number | boolean)[];
  } else if (x.lane !== 'color') {
    const y = scalar(v);
    if (y !== undefined) return y;
  }
  const what = x.rows
    ? 'list of lists of values'
    : x.list
      ? 'list of values'
      : 'value';
  throw new TypeError(
    `The variable \`${x.name}\` that the compiled function assigns holds ` +
      `${v === undefined ? 'no value' : v.toString()}, not a ` +
      `${what} of the lane ${x.lane}.`
  );
}

/** The write of the value `y` of the code to the variable `x` of the engine
 *  (`readAssigned()`), as an evaluation of an assignment writes it: a
 *  number, `True` or `False`, a `List` of them or of such lists, the
 *  array itself, or, for a colour object, the head of its space applied to
 *  machine numbers (`boxValue()`). `run()` writes each variable when it
 *  returns, and the code before each call of a function of the host
 *  (`_SYS.state`). */
export function writeAssigned(
  ce: ComputeEngine,
  x: Assigned,
  y: unknown
): void {
  const box = (z: unknown): Expression =>
    x.lane === 'boolean'
      ? z
        ? ce.True
        : ce.False
      : x.lane === 'color'
        ? boxValue(ce, { lane: 'color', shape: [] }, undefined, z)
        : ce.number(z as number);
  const list = (z: unknown): Expression =>
    ce.function('List', Array.from(z as ArrayLike<unknown>, box));
  x.definition.value =
    x.array !== undefined
      ? (y as Expression)
      : x.rows
        ? ce.function('List', Array.from(y as ArrayLike<unknown>, list))
        : x.list
          ? list(y)
          : box(y);
}

/** The ops that make a colour of its parts. */
const COLOR_MAKES: ReadonlySet<string> = new Set(
  COLOR_SPACES.map((s) => `color.${s}`)
);

/** Pure kernels that return a colour. Their operands may become constants
 *  only after a pass, e.g. `inline` copying a call or `scalarize` writing
 *  out a short list of colours converted to OKLab. */
const COLOR_KERNELS = /^(color\.(to|via|oklab|oklch|gamut)\.|colormap$)/;

/** The lists of constants (and of such lists) of at least 16 constants in
 *  all, and the lists that they hold, in any function and region, which the
 *  code computes once, when it is loaded (below 16, the literal at each call
 *  is as fast); and every pure element-wise operation of lists of
 *  constants, of such values and of constants, with the lists it reads;
 *  and every colour of constant parts (`color.<space>`, which `fold` and
 *  `runtime()` of `lower-colors.ts` leave of a colour of constants) or of a
 *  kernel of the runtime of constant operands (`COLOR_KERNELS`), with the
 *  lists of such colours. No code writes to a list or to a colour; a
 *  result can be such a value, which every call shares (results are
 *  read-only). */
function onceLists(
  p: Program,
  rows: readonly OperatorRow[],
  elementwise: boolean
): Set<V> {
  const size = new Map<V, number>();
  const lists: (Instr & { k: 'list' })[] = [];
  const once = new Set<V>();
  /** The colours of constant parts. */
  const colors = new Set<V>();
  // A list instruction can build a scalar record or variant, including
  // a shared nullary leaf. Move it with its parent even at rank zero.
  const composites = new Set<V>();
  const moveChild = (a: V) => {
    if (composites.has(a) || p.types[a].shape.length > 0) once.add(a);
  };
  const known = (a: V) => size.has(a) || once.has(a);
  const walk = (r: Region): void =>
    r.body.forEach((i) => {
      regionsOf(i).forEach(walk);
      if (i.k === 'const') size.set(i.out, 1);
      // A list of number literals: as the `list` of its constants.
      if (i.k === 'numbers') {
        size.set(i.out, i.values.length);
        if (i.values.length >= 16) once.add(i.out);
      }
      if (
        i.k === 'op' &&
        (COLOR_MAKES.has(i.op) ||
          (COLOR_KERNELS.test(i.op) && p.types[i.out].lane === 'color')) &&
        // Constant scalars: a list of one constant has the size 1 too.
        i.args.every(
          (a) =>
            colors.has(a) ||
            (size.get(a) === 1 && p.types[a].shape.length === 0)
        )
      )
        colors.add(i.out);
      if (
        i.k === 'list' &&
        i.args.length > 0 &&
        i.args.every((a) => colors.has(a) || once.has(a))
      ) {
        once.add(i.out);
        i.args.forEach((a) => once.add(a));
      }
      if (
        i.k === 'op' &&
        elementwise &&
        p.types[i.out].shape.length > 0 &&
        rowOfOp(rows, i.op)?.row.effect === 'pure' &&
        i.args.every(known)
      ) {
        once.add(i.out);
        i.args.forEach(moveChild);
      }
      if (i.k !== 'list' || !i.args.every((a) => size.has(a))) return;
      size.set(
        i.out,
        i.args.reduce((n, a) => n + size.get(a)!, 0)
      );
      composites.add(i.out);
      lists.push(i);
    });
  p.functions.forEach((f) => walk(f.body));
  for (const i of lists.reverse())
    if (once.has(i.out) || size.get(i.out)! >= 16) {
      once.add(i.out);
      i.args.forEach(moveChild);
    }
  colors.forEach((c) => once.add(c));
  return once;
}

/** Print a Cartesian product of two independent numeric expressions.
 *  Only straight-line arithmetic and unary Math calls can move. In
 *  particular, never evaluate an arm, a draw or a host call early. */
export function axisGrid(p: Program) {
  const { body: r, paramNames, tuple, partOf, lengthOf } = entryOf(p);
  if (tuple || paramNames.length !== 2 || partOf || lengthOf.some(Boolean))
    return undefined;
  const cache = new Map<string, GridLoop | undefined>();
  return (x: string, y: string): GridLoop | undefined => {
    if (!paramNames.includes(x) || !paramNames.includes(y)) return undefined;
    if (!cache.has(x)) cache.set(x, printGrid(p, r, paramNames.indexOf(x)));
    return cache.get(x);
  };
}

function printGrid(
  p: Program,
  r: Region,
  column: number
): GridLoop | undefined {
  const [result] = r.yields;
  const real = (v: V) => {
    const t = p.types[v];
    return t.shape.length === 0 && (t.lane === 'real' || t.lane === 'integer');
  };
  if (r.yields.length !== 1 || !r.params.every(real)) return undefined;
  // Bits 1 and 2 mark dependence on the column and row respectively.
  const deps = new Map<V, number>([
    [r.params[column], 1],
    [r.params[1 - column], 2],
  ]);
  const lines: string[][] = [[], [], [], []];
  let costly = false;
  const columns = new Set<V>();
  for (const i of r.body) {
    if (i.k === 'const' && typeof i.value.value === 'number') {
      deps.set(i.out, 0);
      lines[0].push(`const v${i.out} = ${JS.constant(i.value)};`);
      continue;
    }
    if (i.k !== 'op' || !real(i.out)) return undefined;
    const text = spellingOf(JS, i.op)?.text;
    if (!text || i.args.length !== (text.includes('$1') ? 2 : 1))
      return undefined;
    const d = i.args.reduce((bits, v) => bits | deps.get(v)!, 0);
    if (/^Math\.[a-z]+\(\$0\)$/.test(text)) {
      if (d === 1 || d === 2) costly = true;
    } else if (!Object.values(ARITHMETIC).includes(text)) return undefined;
    deps.set(i.out, d);
    const expr = text.replace(/\$(\d)/g, (_, k) => {
      const v = i.args[Number(k)];
      if (d !== 3 || deps.get(v) !== 1) return `v${v}`;
      if (v === r.params[column]) return 'x[j]';
      // Keep at most one column of scratch storage.
      columns.add(v);
      return 'values[j]';
    });
    lines[d].push(`const v${i.out} = ${expr};`);
  }
  if (!costly || columns.size > 1 || deps.get(result) !== 3) return undefined;
  // Source contains only numeric literals, SSA indices and the printer's
  // own spellings. Input names never enter the generated text.
  const [saved] = columns;
  const prepare =
    saved === undefined
      ? ''
      : `
    const values = new Float64Array(x.length);
    for (let j = 0; j < x.length; j++) {
      const v${r.params[column]} = x[j];
      ${lines[1].join(' ')}
      values[j] = v${saved};
    }`;
  try {
    return new Function(
      'x',
      'y',
      'out',
      `"use strict";
      ${lines[0].join(' ')}
      ${prepare}
      let k = 0;
      for (let i = 0; i < y.length; i++) {
        const v${r.params[1 - column]} = y[i];
        ${lines[2].join(' ')}
        for (let j = 0; j < x.length; j++) {
          ${lines[3].join(' ')}
          out[k++] = v${result};
        }
      }`
    ) as GridLoop;
  } catch {
    return undefined; // The host can disable dynamic code after compilation.
  }
}

/** The pool loops of a program, as the printer reads them (the `Outline`
 *  of `outline.ts`): each loop with the values its driver call passes, and
 *  the functions that wait. */
export type PoolText = {
  readonly loops: readonly {
    readonly loop: Instr;
    readonly passed: readonly V[];
    readonly lists: readonly V[];
  }[];
  readonly waits: ReadonlySet<string>;
};

/** `pool`: the pool loops of `p` (`outline()`), whose asynchronous text it
 *  prints too (`asyncCode`). `lazy`: `run` is built at its first call. */
export function printJavaScript(
  p: Program,
  rows: readonly OperatorRow[],
  ce?: ComputeEngine,
  syntax: Syntax = JS,
  iterationBudget?: number,
  pool?: PoolText,
  lazy = false
): JavaScriptResult {
  // With a budget, each pass of a `Loop` counts one pass of the call, as
  // `compile()`'s `iterationBudget` (floored).
  // No count where it cannot reach the budget: a bound of the passes of a
  // call at compile time (`loopPasses()`) within it, and no recursion.
  const limit = Math.floor(iterationBudget ?? Infinity);
  const budget =
    !Number.isFinite(limit) ||
    (recursiveFunctions(p.functions).size === 0 &&
      loopPasses(p, limit, useIndex(p).def, Infinity) <= limit)
      ? undefined
      : limit;
  // Not under an `entry` wrapper (the bigint mode): a value computed once
  // is outside its catch of a pole.
  const once = onceLists(p, rows, syntax.entry === undefined);
  const privateFills = p.arrays?.makers.length
    ? privateZeroFills(p)
    : undefined;
  if (privateFills?.size)
    syntax = {
      ...syntax,
      cells: {
        sites: privateFills,
        reserve: (name, count) =>
          `const ${name} = [${Array(count).fill('{ cells: undefined }').join(', ')}];`,
        make: (fill, count, site, slot) =>
          slot === undefined
            ? `_SYS.arrays.make[${site}](${fill}, ${count}, true)`
            : `_SYS.arrays.make[${site}](${fill}, ${count}, false, _scratch?.[${slot}])`,
        number: (value) => `(+(${value}))`,
        finish: (array) =>
          `if (!('_store' in ${array})) return ${array}._cells;`,
        // A hook or budget gives a BoxedArray, which always has _store.
        guard: (array, previous) =>
          `const ${previous}_boxed = '_store' in ${array};`,
        read: (previous, fallback) =>
          `(${previous}_boxed ? ${fallback} : (+${previous}))`,
      },
    };
  const counted: Syntax =
    budget === undefined
      ? syntax
      : {
          ...syntax,
          loopOpen: (k, lo, hi, passes, done, window) => [
            ...syntax.loopOpen(
              k,
              lo,
              hi,
              passes,
              done,
              window,
              passes && budget < 2 ** 32
            ),
            ...(passes ? [`  _SYS.countLoopPass(${budget});`] : []),
          ],
        };
  const printed = printProgram(p, counted, rows, once);
  // The asynchronous text: the `async` copies of the functions that wait,
  // and the entry, each of which restores the caller's state when it ends.
  let asyncCode: string | undefined;
  if (pool !== undefined) {
    const loops = new Map(
      pool.loops.map((x, id) => [
        x.loop,
        { id, passed: x.passed, lists: x.lists },
      ])
    );
    const a = printProgram(p, syntax, rows, once, {
      loops,
      waits: pool.waits,
    });
    asyncCode = [
      ...a.functions,
      'return (async () => {',
      'try {',
      ...a.body,
      '} finally { _run.d(); }',
      '})();',
    ].join('\n');
  }
  const entry = entryOf(p);
  const n = argumentIndex(entry, entry.positional ?? 0);
  const params =
    n === 0
      ? '_'
      : `${Array.from({ length: n }, (_, k) => `a${k}`).join(', ')}, _ = {}`;
  const preambleOnce = [
    ...printed.helpers,
    ...[...printed.once.values()].map(([x, value]) => `const ${x} = ${value};`),
    ...printed.functions,
  ].join('\n');
  // The count starts again at each call of the entry.
  const counts = [preambleOnce, ...printed.body].some((s) =>
    s.includes('_SYS.countLoopPass(')
  );
  const body = [
    ...(counts ? ['  _SYS.resetLoopPasses();'] : []),
    ...(syntax.entry?.(printed.body) ?? printed.body),
  ].join('\n');
  const literal = entry.literal === true;
  // A kept part would not count its passes again, so nothing is kept.
  const sampledCode =
    lazy || counts
      ? undefined
      : printSampled(
          p,
          counted,
          syntax.entry === undefined ? rows : bigintRows(rows),
          once,
          (lines) => syntax.entry?.(lines) ?? lines,
          syntax.entry !== undefined
        );
  const expression =
    !literal && !counts && syntax.entry === undefined
      ? expressionOf(printed.body)
      : undefined;
  const code = literal
    ? `(${params}) => {\n${body}\n}`
    : (expression ?? `(() => {\n${body}\n})()`);
  // The construction of `load()` of `createJavaScriptRuntime()`.
  const make = (): JavaScriptResult['run'] => {
    try {
      const pending =
        ce !== undefined && p.stagedAssignments
          ? assignmentState(ce, p.assigns!)
          : undefined;
      const sync = ce !== undefined ? arraySync(ce, p) : undefined;
      const sys = runtimeOf(
        ce,
        p.hosts,
        p.arrays,
        p.assigns,
        pending,
        sync,
        p.record,
        privateFills
      );
      const raw = (
        literal
          ? twoStageRunner(sys, preambleOnce, [], `return (${code});`)()
          : twoStageRunner(sys, preambleOnce, ['_'], `return ${code};`)
      ) as JavaScriptResult['run'];
      const run = sync?.run(raw) ?? raw;
      return pending?.run(run) ?? run;
    } catch (e) {
      // A deadline that expires while the values computed once are computed.
      if (isCancellationError(e)) throw e;
      // Code nested deeper than the parser's stack (a chain of 1,000 `If`s
      // on a platform with a small stack): `sliceError()` declines it as
      // too deep.
      if (e instanceof RangeError && /call stack/.test(e.message)) throw e;
      throw new Error(
        `slice: the JavaScript printer made code that does not parse (${String(e)}), for the inputs ${entry.paramNames.join(', ')}:\n${preambleOnce}\n${code}`
      );
    }
  };
  // `lazy`: built at the first call (a worker program, which the calling
  // thread runs only for a sub-range that the pool did not complete).
  let built: JavaScriptResult['run'] | undefined = lazy ? undefined : make();
  let run: JavaScriptResult['run'] = lazy
    ? (...args) => (built ??= make())(...args)
    : built!;
  // A program with a record of compiled code (CE-1988): a run that starts
  // while another run is in progress (a function of the host that runs the
  // code that called it) would store over the slots of the outer run, so
  // it runs another instance of the code, with a record of its own, made
  // at the first such run of each depth.
  if (p.record !== undefined) {
    const first = run;
    const instances: JavaScriptResult['run'][] = [];
    let depth = 0;
    run = (...args) => {
      const r = depth === 0 ? first : (instances[depth - 1] ??= make());
      depth += 1;
      try {
        return r(...args);
      } finally {
        depth -= 1;
      }
    };
  }
  return {
    code,
    preambleOnce,
    run,
    printed,
    ...(asyncCode === undefined ? {} : { asyncCode }),
    ...(sampledCode === undefined
      ? {}
      : {
          sampled: {
            code: sampledCode,
            make: sampledMaker(runtimeOf(ce), preambleOnce, sampledCode),
          },
        }),
  };
}
