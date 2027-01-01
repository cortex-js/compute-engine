/**
 * The passes of the slice compiler. Each pass is target-independent and
 * keeps the value of the program within the target's precision; none
 * changes the operation of a computation (`a/b` stays a division).
 *
 * - `scalarize`: an operation on static lists becomes one operation per
 *   element (for a target with no element-wise operations, and for the
 *   short lists of JavaScript, `unrollBuilds`), and an `At` of a
 *   constant index in range of a static list an element (`elem`).
 * - `fold`: a pure operation whose operands are constants is the value of
 *   its row's `fold` (the constants that the passes expose: a sub-expression
 *   with no input is a literal already, `lower.ts`); an element of a list
 *   literal is that element; an element of an element-wise operation is the
 *   operation on elements; the `At` of `scalarize`; a conditional with no
 *   effect whose condition is a constant is the arm it takes. A value
 *   replaces another only on its lane (an integer arm of a real result
 *   stays an arm). The list rules (the elements and the `At`) compute no
 *   number, and run alone in the interval mode (`fold: 'lists'`).
 * - `hoist`: the operands of `And` and `Or` are lowered in an arm (only
 *   evaluated when needed); a pure operand is moved out of its arm, and the
 *   conditional becomes the `and` or `or` it is.
 * - `strength`: `pow` with a literal exponent 1 to 16 is a product: the
 *   definition of `pow` (`realPow()`). A real or integer scalar `x * 1`
 *   or `x / 1` is `x` (`identityOperand()`).
 * - `inline`: a call of a small user function is a copy of its body
 *   (`inline` below), so that `cse` and `invariants` see the calls it makes;
 *   the body of a region of `CALLBACK_REGIONS` counts as a loop body.
 * - `cse`: an instruction that repeats an earlier mergeable one whose value
 *   is visible reads that value instead, and so does a call of a function
 *   that is not effectful (also one on a cycle of calls), merged with an
 *   earlier visible call of the same arguments, which failed if this one
 *   would (each of its results); so is an instruction with regions that is
 *   not effectful, by its structure (`regionKey` below).
 *   No value is moved.
 * - `invariants`: an instruction of a loop body that reads nothing that the
 *   body computes is computed once, before the loop (`invariants` below);
 *   so is a pure one of the body of an integrand, a numeric derivative or a
 *   comparison of a sort (`CALLBACK_REGIONS`).
 * - `matrixRows`: rows of one length that only reads of a row or of an
 *   element read are a build of rank 2, which `forward` reads.
 * - `conditionalReads`: move a single element read or reduction into each
 *   arm of a list conditional so `forward` can eliminate the temporary list.
 * - `forward`: a build or filter with no effect and no failure that one
 *   instruction reads is read where it is, with no list. GLSL runs the statically bounded cases
 *   before scalarization.
 * - `constantSums`: a sum of an integer constant over a length is their
 *   product.
 * - `fuseLoops`: independent scalar reductions with the same bounds use
 *   one loop, so CSE can share their work at each index.
 * - `dce`: an instruction whose values are not read (by an instruction, a
 *   yield or a type) is removed, when it is removable.
 *
 * `fold`, `hoist`, `strength`, `inline`, `cse`, `invariants`, `forward` and
 * `dce` run again while
 * one of them changes the program: `cse` then merges a value moved out of
 * two loops. When the checks are on (`setPassChecks()`, on in the test
 * suite), after each pass the program is verified, and its
 * effectful instructions must be the same, in the same regions and order,
 * on the same operands (renamed by the pass).
 */

import {
  argsOf,
  elementIndex,
  heldCell,
  elementType,
  lengthValues,
  literalKey,
  mapDirectArgs,
  mapLengths,
  motionInputs,
  nativeVectorArithmetic,
  outsOf,
  recursiveFunctions,
  regionsOf,
  sameShape,
  scalarType,
  typeToString,
  useIndex,
  type Constant,
  type IRType,
  type Instr,
  type Length,
  type Literal,
  type Program,
  type Region,
  type V,
} from './ir.js';
import { effects, effectTrace, sameTrace } from './effects.js';
import { CHANNEL_MAX } from '../../numerics/color-conversion.js';
import {
  foldOf,
  MAX_PRODUCT_EXPONENT,
  rowOfOp,
  type OperatorRow,
} from './operators.js';
import { passChecksOn, SliceInternalError, verify } from './verify.js';
import { shaderBounds } from './shader-bounds.js';
import { listRecursion } from './list-recursion.js';
import { fixedInstructions } from './sampled.js';

export type PassOptions = {
  scalarize?: boolean;
  /** `'lists'`: only the list rules of `fold`, which compute no number
   *  (the interval mode). */
  fold?: boolean | 'lists';
  hoist?: boolean;
  strength?: boolean;
  /** The calls that `inline` replaces: `'loop'`, a call in the body of a
   *  `loop`, a `build` or a `filter`; `'repeated'`, also a call of a
   *  function that its caller calls twice or more. */
  inline?: 'loop' | 'repeated' | false;
  /** The short lists (JavaScript): `scalarize` writes out an
   *  element-wise operation of at most this many elements, and `inline`
   *  copies a call whose result is such a list. Default 0: none. */
  unrollBuilds?: number;
  cse?: boolean;
  invariants?: boolean;
  /** `invariants` moves a loop over the elements of a list that exists out
   *  of a loop that can run no pass: off where such a loop can fail (the
   *  interval mode with an `iterationBudget`, whose limit refuses a loop of
   *  more passes). */
  listLoops?: boolean;
  /** An integral with a bound that is a constant ±∞ does not call its
   *  integrand (the interval mode: `_IA.integrate` answers `entire`), so
   *  `invariants` moves nothing out of it. */
  idleInfiniteIntegrals?: boolean;
  /** `forward`: a pure build that one instruction reads is read where it
   *  is, with no list (`forward` below). */
  forward?: boolean;
  /** Forward only statically bounded lists before GLSL scalarization. */
  staticForward?: boolean;
  /** Lower a function that builds a list one part at a time to a loop
   *  (`list-recursion.ts`; JavaScript). It runs first: it reads the form
   *  that the lowering gives. */
  listRecursion?: boolean;
  /** Lower bounded self-recursion to a shader loop. */
  shaderRecurrences?: boolean;
  /** Keep GLSL arithmetic on native vectors during scalarization. */
  nativeVectors?: boolean;
  /** Use a proved shader loop index directly in a fixed-length list. */
  shaderIndices?: boolean;
  /** Combine independent reductions with identical bounds. */
  fuseLoops?: boolean;
  dce?: boolean;
  /** The value of an operation on constants for `fold`, in place of the
   *  `fold` of its row (the bigint mode: `bigintFold()` of `print-js.ts`,
   *  exact). */
  foldWith?: (op: string, args: readonly Constant[]) => Constant | undefined;
  /** The bigint mode, where an operation that fails gives a value (the pole
   *  `NaN` or `Infinity`, or a `RangeError`), so that two failures in
   *  another order give another value (README, "The `bigint` mode"):
   *  `invariants` moves an instruction that can fail only when no
   *  instruction that can fail stays before it; `cse` merges an operation
   *  that can fail with an equal visible one, which failed if it would;
   *  `filters` fuses a filter with the loop that reduces its list also
   *  where that loop reads the element with an `elem`, which can fail in
   *  the mode. `forward` and `filters` read a build or a filter whose body
   *  can fail at its place in every mode (`forward` below). An `At` out of
   *  range of a list of integers that is not made is the pole of an absent
   *  integer (`absent.int`), not a NaN. */
  bigint?: boolean;
  /** `loopReads`: an `at` at an index that the bounds of its loop prove in
   *  range is an `elem` (the bigint mode only: `sliceProgram()` turns it off
   *  in the others). */
  loopReads?: boolean;
};

export const ALL_PASSES: PassOptions = Object.freeze({
  fold: true,
  hoist: true,
  strength: true,
  inline: 'loop',
  cse: true,
  invariants: true,
  forward: true,
  fuseLoops: true,
  dce: true,
  loopReads: true,
});

/** The most instructions of a body that `inline` copies (arms included),
 *  and the most instructions by which its copies grow the program, by the
 *  rule of the sites. The growth is measured at the start of each round of
 *  the passes, so a copy that the other passes shrink (a call with a
 *  constant argument folds) gives back its instructions; in one round the
 *  copies are at most the budget that is left. The rule `'repeated'` is
 *  JavaScript's, where the sums written out multiply the sites: a function
 *  read at 16 terms of each of four sums. */
export const INLINE_SIZE = 64;
export const INLINE_BUDGET = { loop: 1000, repeated: 4000 } as const;

/** A pass: whether it changed the program, and how it renamed values. */
type Pass = (
  p: Program,
  rows: readonly OperatorRow[]
) => { changed: boolean; resolve: (v: V) => V };

export function runPasses(
  p: Program,
  options: PassOptions,
  rows: readonly OperatorRow[]
): Program {
  const ids = new Map<Region, number>();
  const run = (name: string, pass: Pass): boolean => {
    if (!passChecksOn()) return pass(p, rows).changed;
    const before = effectTrace(p, rows, ids).map((x) => ({
      ...x,
      args: [...x.args],
      outs: [...x.outs],
    }));
    const { changed, resolve } = pass(p, rows);
    verify(p, rows);
    if (!sameTrace(before, effectTrace(p, rows, ids), resolve))
      throw new SliceInternalError(
        `slice pass \`${name}\` changed the effectful instructions`
      );
    return changed;
  };
  if (options.listRecursion)
    run('list recursion', (q, r) => ({
      changed: listRecursion(q, effects(q, r)),
      resolve: (v) => v,
    }));
  const short = options.unrollBuilds ?? 0;
  const has = (test: (i: Instr) => boolean) =>
    p.functions.some((f) => f.body.body.some((i) => some(i, test)));
  const gatherMaps = options.forward && has(isGather);
  const rowsBuilt =
    options.forward && has((i) => i.k === 'region' && i.op === 'rows.build');
  if (
    options.staticForward &&
    has(
      (i) =>
        (i.k === 'region' && (i.op === 'build' || i.op === 'filter')) ||
        (i.k === 'op' &&
          p.types[i.out].shape.length === 1 &&
          threads(rows, i.op))
    )
  ) {
    const hasFilter = has((i) => i.k === 'region' && i.op === 'filter');
    for (let round = 0; round < 8; round++) {
      const moved = run('static forward', (q, r) => forward(q, r, 'static'));
      const filtered =
        hasFilter && run('static filters', (q, r) => filters(q, r, true));
      if (!moved && !filtered) break;
      run('dce', dce);
    }
  }
  if (options.scalarize || short > 0)
    run('scalarize', (q, r) =>
      scalarize(
        q,
        r,
        options.scalarize ? SCALARIZE_LIMIT : short,
        options.nativeVectors
      )
    );
  if (
    has(
      (i) =>
        (i.k === 'if' || i.k === 'loop') &&
        i.outs.some((o) => joinedColor(p, o))
    )
  )
    run('split colours', splitColors);
  // The budget of `inline` (`INLINE_BUDGET`) bounds the growth of the
  // program since the passes started, measured before `inline` in each
  // round.
  const cap = options.inline ? INLINE_BUDGET[options.inline] : 0;
  const total = () => p.functions.reduce((n, f) => n + regionSize(f.body), 0);
  const start = total();
  const budget = { left: cap, grown: new Set<string>() };
  for (let round = 0; round < 8; round++) {
    let changed = false;
    const lists = options.fold === 'lists';
    if (options.fold)
      changed =
        run('fold', (q, r) => fold(q, r, lists, options.foldWith)) || changed;
    if (options.hoist) changed = run('hoist', hoist) || changed;
    if (options.strength) changed = run('strength', strength) || changed;
    const where = options.inline;
    if (where) budget.left = Math.min(cap, cap - (total() - start));
    if (where)
      changed =
        run('inline', (q, r) => inline(q, r, where, budget, short)) || changed;
    if (options.loopReads) changed = run('loop reads', loopReads) || changed;
    if (options.cse)
      changed = run('cse', (q, r) => cse(q, r, options.bigint)) || changed;
    const moved =
      options.invariants === true &&
      run('invariants', (q, r) =>
        invariants(
          q,
          r,
          options.listLoops !== false,
          options.idleInfiniteIntegrals === true,
          options.bigint
        )
      );
    changed = moved || changed;
    // Two builds written twice can differ only in what `invariants` has
    // just moved out of them. `cse` merges them before `forward` reads
    // each one at its place, where the body of a build that two loops
    // read would run twice (`Sum(M) + Max(M)` of a `Map` of a sum).
    if (moved && options.cse && options.forward)
      changed = run('cse', (q, r) => cse(q, r, options.bigint)) || changed;
    // Let invariant lists leave an enclosing loop before a varying
    // index makes their conditional depend on the loop.
    if (
      round === 0 &&
      options.forward &&
      has(
        (i) => i.k === 'if' && i.outs.some((v) => p.types[v].shape.length === 1)
      )
    )
      changed = run('conditional list reads', conditionalReads) || changed;
    if (rowsBuilt)
      changed =
        run('matrix rows', (q) => matrixRows(q, options.bigint === true)) ||
        changed;
    if (options.forward)
      changed =
        run('forward', (q, r) =>
          forward(q, r, undefined, budget, options.bigint)
        ) || changed;
    if (gatherMaps)
      changed = run('fuse gather maps', fuseGatherMaps) || changed;
    if (options.forward)
      changed =
        run('filters', (q, r) => filters(q, r, false, options.bigint)) ||
        changed;
    if (options.forward)
      changed = run('constant sums', constantSums) || changed;
    if (options.fuseLoops) changed = run('fuse loops', fuseLoops) || changed;
    if (options.dce) changed = run('dce', dce) || changed;
    if (!changed) break;
  }
  // GLSL declines an invalid constant index. Wait until the other passes
  // have finished exposing constants before replacing the read.
  if (
    options.staticForward &&
    has((i) => i.k === 'op' && i.op === 'at') &&
    has((i) => i.k === 'region' && i.op === 'build') &&
    run('static index', (q, r) => forward(q, r, 'index'))
  ) {
    if (options.fold) run('fold', (q, r) => fold(q, r));
    run('dce', dce);
  }
  if (
    options.shaderRecurrences &&
    p.functions.length > 1 &&
    run('shader recurrences', shaderRecurrences) &&
    options.dce
  )
    run('dce', dce);
  if (options.shaderIndices && has((i) => i.k === 'op' && i.op === 'at'))
    run('shader indices', shaderIndices);
  return p;
}

/** What `rewrite()` gives `f` with an instruction: `subst`, where `f`
 *  records each value that another value replaces; the value of each
 *  constant rewritten so far; `seen`, keys of `f` visible in the open
 *  regions (`set` writes in the innermost). */
type Rewriting<T> = {
  subst: Map<V, V>;
  constants: ReadonlyMap<V, Constant>;
  seen: { get(key: string): T | undefined; set(key: string, value: T): void };
};

/**
 * Rewrite each region of `p` once, in order. `f` returns `undefined` to
 * keep an instruction, or the instructions that replace it, which are
 * rewritten in turn. The operands of an instruction (and the lengths of
 * the types) are substituted.
 */
function rewrite<T = never>(
  p: Program,
  f: (i: Instr, cx: Rewriting<T>) => Instr[] | undefined
): { changed: boolean; resolve: (v: V) => V } {
  const subst = new Map<V, V>();
  const constants = new Map<V, Constant>();
  const scopes: Map<string, T>[] = [];
  const cx: Rewriting<T> = {
    subst,
    constants,
    seen: {
      get: (key) => scopes.find((s) => s.has(key))?.get(key),
      set: (key, value) => void scopes[scopes.length - 1].set(key, value),
    },
  };
  let changed = false;
  const resolve = (v: V): V => {
    while (subst.has(v)) v = subst.get(v)!;
    return v;
  };
  const instrs = (list: Instr[], out: Instr[]) => {
    for (const i of list) {
      mapDirectArgs(i, resolve);
      if (i.k === 'const') constants.set(i.out, i.value.value);
      const replacement = f(i, cx);
      if (replacement === undefined) {
        regionsOf(i).forEach(region);
        out.push(i);
      } else {
        changed = true;
        instrs(replacement, out);
      }
    }
  };
  const region = (r: Region) => {
    scopes.push(new Map());
    const body: Instr[] = [];
    instrs(r.body, body);
    r.body = body;
    r.yields = r.yields.map(resolve);
    scopes.pop();
  };
  for (const fn of p.functions) region(fn.body);
  if (subst.size > 0) {
    p.types = p.types.map((t) => mapLengths(t, resolve));
    for (const fn of p.functions)
      fn.results.splice(
        0,
        Infinity,
        ...fn.results.map((t) => mapLengths(t, resolve))
      );
  }
  return { changed: changed || subst.size > 0, resolve };
}

/** A new value of type `t`. */
const fresh = (p: Program, t: IRType): V => p.types.push(t) - 1;

/** `v` is a colour (not a list of them) that an `if` or a `loop` joins. */
const joinedColor = (p: Program, v: V): boolean =>
  p.types[v].lane === 'color' &&
  p.types[v].shape.length === 0 &&
  p.types[v].space !== undefined;

/** The parts of a colour: its three channels and its alpha. */
const COLOR_PARTS = ['color.c0', 'color.c1', 'color.c2', 'color.alpha'];

/**
 * Each colour that an `if` or a `loop` joins (an arm, a carried value) is
 * its four parts (`lower-colors.ts`): each arm and each pass yields the
 * parts, and the colour is made of them after the `if` and at the start of
 * each pass. `fold` then reads a part of a colour that `color.<space>`
 * makes as its operand, so that a channel of an `If` of two colours makes
 * no colour.
 */
const splitColors: Pass = (p) => {
  const real: IRType = { lane: 'real', shape: [] };
  /** The four parts of `v`, appended to `out`. */
  const parts = (v: V, out: Instr[]): V[] =>
    COLOR_PARTS.map((op) => {
      const o = fresh(p, real);
      out.push({ k: 'op', out: o, op, args: [v] });
      return o;
    });
  const make = (t: IRType, args: V[]): Instr => ({
    k: 'op',
    out: fresh(p, t),
    op: `color.${t.space}`,
    args,
  });
  /** `yields` with each joined position `k` replaced by the parts of its
   *  value, appended to `r`. */
  const split = (r: Region, at: readonly number[], offset = 0) => {
    r.yields = r.yields.flatMap((y, k) =>
      at.includes(k + offset) ? parts(y, r.body) : [y]
    );
  };
  return rewrite(p, (i, { subst }) => {
    if (i.k !== 'if' && i.k !== 'loop') return undefined;
    const at = i.outs.flatMap((o, k) => (joinedColor(p, o) ? [k] : []));
    if (at.length === 0) return undefined;
    const after: Instr[] = [];
    const outs = i.outs.flatMap((o, k) => {
      if (!at.includes(k)) return [o];
      const ps = COLOR_PARTS.map(() => fresh(p, real));
      const m = make(p.types[o], ps);
      after.push(m);
      subst.set(o, (m as { out: V }).out);
      return ps;
    });
    if (i.k === 'if') {
      split(i.then, at);
      split(i.else, at);
      return [{ ...i, outs }, ...after];
    }
    // A loop: the carried values follow the index among the parameters.
    const before: Instr[] = [];
    const init = i.init.flatMap((v, k) =>
      at.includes(k) ? parts(v, before) : [v]
    );
    const start: Instr[] = [];
    const params = i.body.params.flatMap((v, k) => {
      if (k === 0 || !at.includes(k - 1)) return [v];
      const ps = COLOR_PARTS.map(() => fresh(p, real));
      const m = make(p.types[v], ps);
      start.push(m);
      subst.set(v, (m as { out: V }).out);
      return ps;
    });
    i.body.body = [...start, ...i.body.body];
    split(i.body, at);
    const exit =
      i.exit === undefined
        ? undefined
        : i.exit + 3 * at.filter((k) => k < i.exit!).length;
    return [
      ...before,
      {
        ...i,
        outs,
        init,
        body: { ...i.body, params },
        ...(exit === undefined ? {} : { exit }),
      },
      ...after,
    ];
  });
};

/** An integer constant `value`, appended to `out`. */
function integer(p: Program, value: number, out: Instr[]): V {
  const v = fresh(p, scalarType('integer'));
  out.push({ k: 'const', out: v, value: { lane: 'integer', value } });
  return v;
}

/** The element `k` of the list `a`: a constant index and an `elem`. */
function element(p: Program, a: V, k: number, out: Instr[]): V {
  const index = integer(p, k, out);
  const e = fresh(p, elementType(p.types[a]));
  out.push({ k: 'op', out: e, op: 'elem', args: [a, index] });
  return e;
}

/** `At(l, i)` of a constant index `i` in range of a static list `l` as an
 *  `elem`, or `undefined`. The length of a list of numbers is static too
 *  where it is a value that is a constant (`First(Range(1, 1000))`). */
function atToElem(
  p: Program,
  i: Instr,
  constants: ReadonlyMap<V, Constant>
): Instr[] | undefined {
  if (i.k !== 'op' || !['at', 'atu', 'atp'].includes(i.op)) return undefined;
  const [l, index] = i.args;
  const n = p.types[l].shape[0];
  const length =
    i.op === 'at' && n !== undefined && typeof n !== 'number'
      ? constants.get(n.v)
      : n;
  const k = elementIndex(
    typeof length === 'number' ? length : undefined,
    constants.get(index)
  );
  if (k === undefined) return undefined;
  const out: Instr[] = [];
  out.push({ k: 'op', out: i.out, op: 'elem', args: [l, integer(p, k, out)] });
  return out;
}

/** A GLSL loop with literal integer bounds supplies an exact float index
 *  through 2^24. Keep the proof local to its body, and leave all other
 *  reads on the checked `At` path. */
const shaderIndices: Pass = (p) => {
  const { def } = useIndex(p);
  const upper = new Map<V, number>();
  const plan = new Set<Instr>();
  const constant = (v: V) => {
    const d = def.get(v);
    return d?.k === 'const' ? d.value.value : undefined;
  };
  const walk = (r: Region) => {
    for (const i of r.body) {
      if (i.k === 'loop') {
        const lo = constant(i.lo);
        const hi = constant(i.hi);
        if (
          typeof lo === 'number' &&
          typeof hi === 'number' &&
          Number.isInteger(lo) &&
          Number.isInteger(hi) &&
          lo >= 1 &&
          hi >= lo &&
          hi <= 2 ** 24
        )
          upper.set(i.body.params[0], hi);
      } else if (i.k === 'op' && i.op === 'at') {
        const [list, index] = i.args;
        const limit = upper.get(index);
        const n = p.types[list].shape[0];
        if (limit !== undefined && typeof n === 'number' && limit <= n)
          plan.add(i);
      }
      regionsOf(i).forEach(walk);
      if (i.k === 'loop') upper.delete(i.body.params[0]);
    }
  };
  p.functions.forEach((f) => walk(f.body));
  if (plan.size === 0) return { changed: false, resolve: (v) => v };
  return rewrite(p, (i) => {
    if (i.k !== 'op' || !plan.has(i)) return undefined;
    const [list, index] = i.args;
    const j = fresh(p, scalarType('integer'));
    const out: Instr[] = [];
    const one = integer(p, 1, out);
    out.push(
      { k: 'op', out: j, op: 'sub.int', args: [index, one] },
      { k: 'op', out: i.out, op: 'elem', args: [list, j] }
    );
    return out;
  });
};

/** Whether the operation `op` applies to each element of a list result. */
const threads = (rows: readonly OperatorRow[], op: string) =>
  rowOfOp(rows, op)?.row.threads === true;

/** The instructions that compute the element-wise `op` `i` on scalars. */
function perElement(
  p: Program,
  rows: readonly OperatorRow[],
  i: Instr & { k: 'op' },
  out: Instr[]
): V {
  const t = p.types[i.out];
  if (t.shape.length === 0 || !threads(rows, i.op)) {
    out.push(i);
    return i.out;
  }
  const elements: V[] = [];
  for (let k = 0; k < (t.shape[0] as number); k++) {
    const args = i.args.map((a) =>
      p.types[a].shape.length === 0 ? a : element(p, a, k, out)
    );
    const o = fresh(p, elementType(t));
    elements.push(
      perElement(p, rows, { k: 'op', out: o, op: i.op, args }, out)
    );
  }
  out.push({ k: 'list', out: i.out, args: elements });
  return i.out;
}

/** The most elements of a list that `scalarize` writes one by one. */
export const SCALARIZE_LIMIT = 64;

/** The number of elements of `t`, NaN for a length that is a value. */
const count = (t: IRType): number =>
  t.shape.reduce<number>((m, n) => (typeof n === 'number' ? m * n : NaN), 1);

const scalarize = (
  p: Program,
  rows: readonly OperatorRow[],
  limit: number,
  nativeVectors = false
): ReturnType<Pass> =>
  rewrite(p, (i, { constants }) => {
    if (i.k !== 'op') return undefined;
    if (nativeVectors && nativeVectorArithmetic(p, i)) return undefined;
    const at = atToElem(p, i, constants);
    if (at !== undefined) return at;
    const t = p.types[i.out];
    if (t.shape.length === 0 || !threads(rows, i.op)) return undefined;
    // A longer list stays element-wise: one expression per element would
    // make text without bound, and the target's check (`admits()`) refuses it.
    if (!(count(t) <= limit)) return undefined;
    const out: Instr[] = [];
    perElement(p, rows, i, out);
    return out;
  });

/** A value of `a` replaces `b` only on the same lane: an integer that
 *  stands for a real result (an arm, a list cell, `pow`) would narrow the
 *  types computed from `b` (a `build` of it). */
const sameLane = (p: Program, a: V, b: V) =>
  p.types[a].lane === p.types[b].lane &&
  // A list stored as one child and the scalar read of that child have
  // the same representation, but only the list has an accessible length.
  (p.types[a].lane !== 'held' ||
    (heldCell(p.types[a]) === heldCell(p.types[b]) &&
      p.types[a].shape.length === p.types[b].shape.length));

/** The rule of `fold: 'lists'` on an exact zero, which computes no
 *  number: an `add` with an exact zero as an operand is its other operand.
 *  An exact zero is printed as the point `[0, 0]` or `[-0, -0]`: the
 *  integer literal 0, its `neg`, its `elem` at a constant index of a
 *  `list`, and its `div` by a nonzero integer literal (README, "The
 *  interval mode"). */
function zeros(
  p: Program,
  i: Instr,
  defs: Map<V, Instr>,
  constants: ReadonlyMap<V, Literal['value']>,
  subst: Map<V, V>
): Instr[] | undefined {
  const integer = (v: V) => {
    const d = defs.get(v);
    return d?.k === 'const' && d.value.lane === 'integer'
      ? d.value.value
      : undefined;
  };
  const zero = (v: V): boolean => {
    const d = defs.get(v);
    if (d?.k !== 'op') return integer(v) === 0;
    const [x, y] = d.args;
    if (d.op === 'neg' || d.op === 'neg.int') return zero(x);
    const q = integer(y);
    if (d.op === 'div' || d.op === 'div.q')
      return zero(x) && q !== undefined && q !== 0;
    const list = defs.get(x);
    const k = constants.get(y) as number;
    if (d.op === 'elem' && list?.k === 'numbers') return list.values[k] === 0;
    return d.op === 'elem' && list?.k === 'list' && zero(list.args[k]);
  };
  if (i.k !== 'op' || (i.op !== 'add' && i.op !== 'add.int')) return undefined;
  const [a, b] = i.args;
  const other = zero(b) ? a : zero(a) ? b : undefined;
  if (other === undefined || !sameLane(p, other, i.out)) return undefined;
  if (p.types[other].shape.length !== p.types[i.out].shape.length)
    return undefined;
  subst.set(i.out, other);
  return [];
}

/** With `lists`, only the list rules: an element of a list or of an
 *  element-wise operation, and the `At` of `scalarize`; and `zeros()`. */
/** The magnitude of the operands of an operation that can fail that `fold`
 *  computes in the bigint mode: `bell(256)`, the slowest helper there,
 *  takes about 1 ms, and `bell(1024)` about 50 ms. */
const MAX_FOLDED_OPERAND = 256n;

/** The operations of the bigint mode whose cost is one division at any
 *  operand of 64 bits. */
const DIVISIONS = new Set([
  'mod.int',
  'floordiv.int',
  'exactdiv.int',
  'remainder.int',
]);

/** Whether `fold` computes the operation `op` that can fail on the
 *  constants `args` (the bigint mode): each operand is a boolean or an
 *  integer of magnitude at most `MAX_FOLDED_OPERAND`, or of 64 bits for a
 *  division. The cost is decided before the computation, which can be one
 *  of a million digits (`(10^5)!`) that the cap on the result drops. */
const cheaply = (op: string, args: readonly Constant[]): boolean => {
  const most = DIVISIONS.has(op) ? 2n ** 63n : MAX_FOLDED_OPERAND;
  return args.every((a) => {
    if (typeof a === 'boolean') return true;
    if (typeof a === 'number' && !Number.isSafeInteger(a)) return false;
    if (typeof a !== 'number' && typeof a !== 'bigint') return false;
    const n = BigInt(a);
    return -most <= n && n <= most;
  });
};

const fold = (
  p: Program,
  rows: readonly OperatorRow[],
  lists = false,
  foldWith?: PassOptions['foldWith']
): ReturnType<Pass> => {
  const fx = effects(p, rows);
  const defs = new Map<V, Instr>();
  // `seen`: the element of an operation on lists, by list and index, written
  // in the region or a region around it: a shared graph is rewritten once
  // per element, not once per path.
  return rewrite<V>(p, (i, { subst, constants, seen }) => {
    for (const o of outsOf(i)) defs.set(o, i);
    const at = atToElem(p, i, constants);
    if (at !== undefined) return at;
    // A part of a colour that `color.<space>` makes: its operand.
    const part =
      i.k === 'op'
        ? ['color.c0', 'color.c1', 'color.c2', 'color.alpha'].indexOf(i.op)
        : -1;
    if (i.k === 'op' && part >= 0) {
      const c = defs.get(i.args[0]);
      if (
        c?.k === 'op' &&
        c.args.length === 4 &&
        /^color\.(rgb|hsl|hsv|oklab|oklch)$/.test(c.op) &&
        sameShape(p.types[c.args[part]].shape, p.types[i.out].shape)
      ) {
        subst.set(i.out, c.args[part]);
        return [];
      }
    }
    if (i.k === 'op' && i.op === 'elem' && constants.has(i.args[1])) {
      const [a, index] = i.args;
      const k = constants.get(index) as number;
      const list = defs.get(a);
      if (list?.k === 'list' && sameLane(p, list.args[k], i.out)) {
        subst.set(i.out, list.args[k]);
        return [];
      }
      // A list of number literals: the constant of its element, of the lane
      // that the lowering gives the number (`number()` of `lower.ts`).
      const x = list?.k === 'numbers' ? list.values[k] : undefined;
      const lane = Number.isSafeInteger(x) ? 'integer' : 'real';
      if (x !== undefined && p.types[i.out].lane === lane)
        return [{ k: 'const', out: i.out, value: { lane, value: x } }];
      if (list?.k === 'op' && fx.speculatable(list) && threads(rows, list.op)) {
        const key = `${a},${k}`;
        const known = seen.get(key);
        if (known !== undefined) {
          subst.set(i.out, known);
          return [];
        }
        // The operation on the elements of its list operands; a new value
        // of the operation's element type (`i.out` can have a wider lane).
        const out: Instr[] = [];
        const args = list.args.map((x) =>
          p.types[x].shape.length === 0 ? x : element(p, x, k, out)
        );
        const o = fresh(p, elementType(p.types[list.out]));
        out.push({ k: 'op', out: o, op: list.op, args });
        subst.set(i.out, o);
        seen.set(key, o);
        return out;
      }
    }
    if (lists) return zeros(p, i, defs, constants, subst);
    const cell = colorCellRule(p, i, defs, constants, subst);
    if (cell !== undefined) return cell;
    // With `foldWith` (the bigint mode), an operation that can fail folds
    // too where its value on the constants is one (`foldWith` gives none
    // where the operation throws), of at most 64 bits: `2^63`, not the
    // digits of `2^(10^5)`. It is computed only where its operands are
    // small (`cheaply()`), so that `(10^5)!` is not computed to be dropped.
    const failing =
      i.k === 'op' && foldWith !== undefined && fx.of(i) === 'may-fail';
    if (
      i.k === 'op' &&
      (fx.speculatable(i) || failing) &&
      i.args.every((a) => constants.has(a)) &&
      (!failing ||
        cheaply(
          i.op,
          i.args.map((a) => constants.get(a)!)
        ))
    ) {
      const args = i.args.map((a) => constants.get(a)!);
      const value =
        foldWith === undefined
          ? foldOf(rows, i.op)?.(...args)
          : foldWith(i.op, args);
      if (
        value !== undefined &&
        !(
          failing &&
          typeof value === 'bigint' &&
          BigInt.asIntN(65, value) !== value
        )
      )
        return [
          {
            k: 'const',
            out: i.out,
            value: { lane: p.types[i.out].lane, value } as Literal,
          },
        ];
    }
    if (i.k === 'if' && constants.has(i.cond) && fx.of(i) !== 'effectful') {
      const taken = constants.get(i.cond) ? i.then : i.else;
      if (!taken.yields.every((y, j) => sameLane(p, y, i.outs[j])))
        return undefined;
      taken.yields.forEach((y, j) => subst.set(i.outs[j], y));
      return taken.body;
    }
    return undefined;
  });
};

/** The reads of a byte of a cell of four bytes (`lower-arrays.ts`): a
 *  value of 0 to 255, or NaN where the index names no cell (`arr.byte`); of
 *  0 to 255, 255 there (`arr.alpha`). */
const BYTE_READS: ReadonlySet<string> = new Set([
  'arr.byte',
  'arr.byte.r',
  'arr.alpha',
  'arr.alpha.r',
]);

/** The byte `y` of a channel `x = y / CHANNEL_MAX` read from a cell of
 *  four bytes (the read of a `color` cell, `colors.cell()` of
 *  `lower-colors.ts`), or `undefined`. */
function cellByte(
  defs: ReadonlyMap<V, Instr>,
  constants: ReadonlyMap<V, Constant>,
  x: V
): V | undefined {
  const m = defs.get(x);
  if (m?.k !== 'op' || m.op !== 'div' || m.args.length !== 2) return undefined;
  const [a, c] = m.args;
  if (constants.get(c) !== CHANNEL_MAX) return undefined;
  const y = defs.get(a);
  return y?.k === 'op' && BYTE_READS.has(y.op) ? a : undefined;
}

/**
 * The rules of a `color` cell of an array
 * (`docs/plans/2026-11-28-ce1952-color-fields-and-cell.md`, 6.4), each the
 * value of the general rule that it replaces, for every byte:
 *
 * 1. A channel read from a cell and stored unchanged,
 *    `cbyte(y / CHANNEL_MAX)` of a byte read `y`, is `y`: for each byte
 *    `y`, `floor(255 * (y / CHANNEL_MAX) + 0.5)` is `y` in doubles, and a
 *    NaN byte (out of range) stores 0 through the clamped view either way.
 *    So a copy of a cell is four byte reads and four stores.
 * 2. The test of the equality of a colour with a constant, a channel at a
 *    time, `abs(y / CHANNEL_MAX - c) <= t` of a byte read `y` and constants
 *    `c` and `t`, is `y == k` for the one byte `k` that passes the same test
 *    in doubles (two levels are 1/255 apart, so at most one passes a
 *    tolerance under 1/510), and `false` when no byte passes it. A NaN byte
 *    fails both. More bytes pass a larger tolerance, and the test stays.
 *
 * Rule 3, a constant stored, is the fold of `cbyte` of a constant
 * (`channelByte()`, the interpreter's byte). Returns the instructions that
 * replace `i`, or `undefined`.
 */
function colorCellRule(
  p: Program,
  i: Instr,
  defs: ReadonlyMap<V, Instr>,
  constants: ReadonlyMap<V, Constant>,
  subst: Map<V, V>
): Instr[] | undefined {
  if (i.k !== 'op') return undefined;
  if (i.op === 'cbyte') {
    const y = cellByte(defs, constants, i.args[0]);
    if (y === undefined) return undefined;
    subst.set(i.out, y);
    return [];
  }
  // The conjunction of the tests of the channels where one is `false`
  // (rule 2): `false`. Of scalars only; the other operand is a value
  // computed before, which a conjunction does not compute again.
  if (
    i.op === 'and' &&
    p.types[i.out].shape.length === 0 &&
    i.args.some((a) => constants.get(a) === false)
  )
    return [
      { k: 'const', out: i.out, value: { lane: 'boolean', value: false } },
    ];
  if (i.op !== 'le') return undefined;
  const t = constants.get(i.args[1]);
  const d = defs.get(i.args[0]);
  if (typeof t !== 'number' || d?.k !== 'op' || d.op !== 'abs')
    return undefined;
  const s = defs.get(d.args[0]);
  if (s?.k !== 'op' || s.op !== 'sub') return undefined;
  const [x, c] = constants.has(s.args[0]) ? [s.args[1], s.args[0]] : s.args;
  const k = constants.get(c);
  const y = typeof k === 'number' ? cellByte(defs, constants, x) : undefined;
  if (y === undefined) return undefined;
  const levels: number[] = [];
  for (let b = 0; b < 256; b++)
    if (Math.abs(b / CHANNEL_MAX - (k as number)) <= t) levels.push(b);
  if (levels.length > 1) return undefined;
  if (levels.length === 0)
    return [
      { k: 'const', out: i.out, value: { lane: 'boolean', value: false } },
    ];
  const out: Instr[] = [];
  const level = integer(p, levels[0], out);
  out.push({ k: 'op', out: i.out, op: 'eq', args: [y, level] });
  return out;
}

/** `if (c) { …y } else { false }` is `and(c, y)`, `if (c) { true } else
 *  { …y }` is `or(c, y)`, when the body of `y` is pure: it moves out. */
const hoist: Pass = (p, rows) => {
  const fx = effects(p, rows);
  return rewrite(p, (i, { constants }) => {
    if (i.k !== 'if' || i.outs.length !== 1) return undefined;
    // A boolean result only: the value of a sum (`IRType.arms`) with an arm
    // `false` or `true` is not the value of an `and` or an `or`.
    if (p.types[i.outs[0]].lane !== 'boolean') return undefined;
    const decided = (r: Region) => {
      const c = r.body.find((x) => x.k === 'const' && x.out === r.yields[0]);
      return r.body.every((x) => x.k === 'const')
        ? ((c as { value?: Literal } | undefined)?.value?.value ??
            constants.get(r.yields[0]))
        : undefined;
    };
    const op =
      decided(i.else) === false
        ? 'and'
        : decided(i.then) === true
          ? 'or'
          : undefined;
    if (op === undefined) return undefined;
    const arm = op === 'and' ? i.then : i.else;
    if (!arm.body.every((x) => fx.speculatable(x))) return undefined;
    return [
      ...arm.body,
      { k: 'op', out: i.outs[0], op, args: [i.cond, arm.yields[0]] },
    ];
  });
};

const strength: Pass = (p) => {
  // Made at the first use: most programs have no operation of one value
  // twice and no build that copies a list.
  let lengths: Set<V> | undefined;
  let defined: ReadonlyMap<V, Instr> | undefined;
  return rewrite(p, (i, { subst, constants }) => {
    const resolve = (v: V): V => {
      while (subst.has(v)) v = subst.get(v)!;
      return v;
    };
    if (i.k === 'op' && IDENTITY_OPS.has(i.op)) {
      const x = identityOperand(p, i, constants);
      if (x === undefined) return undefined;
      subst.set(i.out, x);
      return [];
    }
    if (i.k === 'op' && i.args.length === 2 && i.args[0] === i.args[1]) {
      const [x] = i.args;
      const scalar = p.types[x].shape.length === 0;
      // `Min(x, x)` and `Max(x, x)` are `x`, also for a NaN.
      if (SELECTIONS.has(i.op) && scalar && sameLane(p, x, i.out)) {
        subst.set(i.out, x);
        return [];
      }
      // A comparison of the length of an array with itself (the two
      // lengths that the equality of a list and its `Reverse` compares):
      // it is a number, where `x = x` is false for a NaN.
      const same = SELF_COMPARISONS.get(i.op);
      if (
        same !== undefined &&
        scalar &&
        p.types[x].lane === 'integer' &&
        (lengths ??= arrayLengths(p)).has(x)
      )
        return [
          { k: 'const', out: i.out, value: { lane: 'boolean', value: same } },
        ];
    }
    // `And(True, x)` and `Or(False, x)` are `x`.
    if (
      i.k === 'op' &&
      (i.op === 'and' || i.op === 'or') &&
      i.args.length === 2
    ) {
      const unit = i.op === 'and';
      const x = i.args.find((a) => constants.get(a) !== unit);
      if (
        x !== undefined &&
        i.args.some((a) => constants.get(a) === unit) &&
        p.types[x].shape.length === 0 &&
        p.types[i.out].shape.length === 0 &&
        sameLane(p, x, i.out)
      ) {
        subst.set(i.out, x);
        return [];
      }
    }
    if (i.k === 'region') {
      const copied = copiedList(p, i, resolve);
      const maker =
        copied === undefined
          ? undefined
          : (defined ??= useIndex(p).def).get(copied);
      if (maker?.k === 'region' && LIST_MAKERS.has(maker.op)) {
        subst.set(i.outs[0], copied!);
        return [];
      }
    }
    if (i.k !== 'op' || i.op !== 'pow') return undefined;
    const [base, exponent] = i.args;
    const n = constants.get(exponent);
    const t = p.types[i.out];
    if (n === 1 && sameLane(p, base, i.out)) {
      subst.set(i.out, base);
      return [];
    }
    if (
      typeof n === 'number' &&
      Number.isInteger(n) &&
      n >= 2 &&
      n <= MAX_PRODUCT_EXPONENT
    ) {
      const out: Instr[] = [];
      let acc = base;
      for (let k = 1; k < n; k++) {
        const next = k === n - 1 ? i.out : fresh(p, t);
        out.push({ k: 'op', out: next, op: 'mul', args: [acc, base] });
        acc = next;
      }
      return out;
    }
    return undefined;
  });
};

/** `Min` and `Max` of two values. */
const SELECTIONS = new Set(
  ['min', 'max', 'emin', 'emax'].flatMap((op) => [op, `${op}.int`])
);

/** The value of each comparison of a number with itself. */
const SELF_COMPARISONS: ReadonlyMap<string, boolean> = new Map([
  ['eq', true],
  ['le', true],
  ['ge', true],
  ['ne', false],
  ['lt', false],
  ['gt', false],
]);

/** The values of `p` that are the length of an array that exists, which is
 *  never a NaN: a length parameter, the count of a filter and a length read
 *  from a list of rows. A count that the program computes is not one (that
 *  of `Take(L, k)` is a NaN where `k` is). After `inline`, the length
 *  parameter of a user function can be such a count: the guard of the loop
 *  or of the build that runs over a NaN count throws. */
function arrayLengths(p: Program): Set<V> {
  const lengths = new Set<V>();
  const walk = (r: Region): void => {
    for (const i of r.body) {
      if (i.k === 'region' && (i.op === 'filter' || i.op === 'filter.prefix'))
        lengths.add(i.outs[0]);
      if (i.k === 'op' && ARRAY_LENGTHS.has(i.op)) lengths.add(i.out);
      regionsOf(i).forEach(walk);
    }
  };
  for (const f of p.functions) {
    f.lengthOf.forEach((l, k) => l && lengths.add(f.body.params[k]));
    walk(f.body);
  }
  return lengths;
}

/** The regions whose list `strength` takes for a copy of it: each makes a
 *  new array, as the build that copies it does. Not an input or a row of
 *  one, which the host can give as another kind of array and which is not
 *  a result of the program. */
const LIST_MAKERS = new Set(['build', 'filter', 'filter.prefix']);

/** The list that the build `i` copies: its one instruction reads the
 *  element of that list at its index, and the two lists have one type (a
 *  list of numbers or of booleans, of one length). The build is then that
 *  list where a region made it (`LIST_MAKERS`): no instruction writes a
 *  list that it did not copy (`copy` of `lower-assignments.ts`). */
function copiedList(
  p: Program,
  i: Instr & { k: 'region' },
  resolve: (v: V) => V
): V | undefined {
  const [body] = i.regions;
  if (
    i.op !== 'build' ||
    i.outs.length !== 1 ||
    i.regions.length !== 1 ||
    body.params.length !== 1 ||
    body.body.length !== 1 ||
    body.yields.length !== 1
  )
    return undefined;
  const [read] = body.body;
  if (
    read.k !== 'op' ||
    read.op !== 'elem' ||
    read.out !== body.yields[0] ||
    read.args[1] !== body.params[0]
  )
    return undefined;
  const list = resolve(read.args[0]);
  const [t, u] = [p.types[i.outs[0]], p.types[list]].map((x) =>
    mapLengths(x, resolve)
  );
  return ['integer', 'real', 'boolean'].includes(t.lane) &&
    t.shape.length === 1 &&
    JSON.stringify(t) === JSON.stringify(u)
    ? list
    : undefined;
}

/** The operations of `identityOperand()`. */
const IDENTITY_OPS = new Set(['mul', 'mul.int', 'div']);

/** The operand `x` of a scalar `x * 1`, `1 * x` or `x / 1` on the real or
 *  integer lane: the IEEE value of each is `x`, for every `x` (`NaN`,
 *  `±Infinity` and `-0` too). A complex product by 1 is not `x` when a part is
 *  infinite. (`x + 0` is not `x` at `-0`, and a `-0` constant does not
 *  reach the IR: the canonical form makes it `0`.) */
function identityOperand(
  p: Program,
  i: Instr & { k: 'op' },
  constants: ReadonlyMap<V, unknown>
): V | undefined {
  const t = p.types[i.out];
  if (t.shape.length !== 0 || (t.lane !== 'real' && t.lane !== 'integer'))
    return undefined;
  const unit = (v: V) => constants.get(v) === 1;
  const orders = i.op === 'div' ? [i.args] : [i.args, [...i.args].reverse()];
  for (const [a, b] of orders) {
    if (
      i.args.length === 2 &&
      unit(b) &&
      sameLane(p, a, i.out) &&
      p.types[a].shape.length === 0
    )
      return a;
  }
  return undefined;
}

/** The most instructions of an instruction with regions that `cse` keys. */
const KEYED_SIZE = 1000;

/** With `failing` (the bigint mode), an operation that can fail is merged
 *  too: the visible one failed if it would. */
const cse = (
  p: Program,
  rows: readonly OperatorRow[],
  failing = false
): ReturnType<Pass> => {
  const fx = effects(p, rows);
  // A list of number literals is keyed by its array of numbers, which the
  // lowering shares between two lists of the same numbers
  // (`numbersOf()` of `lower.ts`), not by the text of its numbers, which
  // would cost as much as the constants of the `list` that it replaces
  // (CE-1946).
  const arrays = new Map<readonly number[], number>();
  const numbersKey = (i: Instr & { k: 'numbers' }): string => {
    let id = arrays.get(i.values);
    if (id === undefined) arrays.set(i.values, (id = arrays.size));
    return `n ${p.types[i.out].lane} ${id}`;
  };
  // The same literal (including an empty seed) can belong to stacks
  // of different aliases, even aliases of the same name in two scopes.
  const aliases = new Map<object, number>();
  const laneKey = (t: IRType): string => {
    if (t.lane === 'record' || t.variant) return typeToString(t);
    if (t.lane !== 'held') return t.lane;
    const cell = heldCell(t)!;
    let id = aliases.get(cell);
    if (id === undefined) aliases.set(cell, (id = aliases.size));
    return `held:${id}${t.mayMiss ? '?' : ''}`;
  };
  const key = (i: Instr, resolve: (v: V) => V): string | undefined => {
    // A call of a function with no effect: a `may-fail` one too (a function
    // on a cycle of calls), since the visible call failed if this one would.
    if (i.k === 'call')
      return fx.of(i) !== 'effectful'
        ? `c ${i.fn} ${i.args.join(',')}`
        : undefined;
    if (regionsOf(i).length > 0) return regionKey(i, resolve);
    if (
      !fx.mergeable(i) &&
      !(failing && i.k === 'op' && fx.of(i) === 'may-fail')
    )
      return undefined;
    if (i.k === 'const') return literalKey(i.value);
    if (i.k === 'numbers') return numbersKey(i);
    // The same integer leaf can belong to two distinct tree aliases.
    if (i.k === 'op' && i.op === 'tree.fold')
      return `o tree.fold ${laneKey(p.types[i.out])} ${i.args[0]}`;
    if (i.k === 'op') return `o ${i.op} ${i.args.join(',')}`;
    // A record by its whole type: its nominal name, the names and the
    // types of its fields.
    if (i.k === 'list') {
      const t = p.types[i.out];
      const of = laneKey(t);
      return `l ${of} ${i.args.join(',')}`;
    }
    return undefined;
  };
  // An instruction with regions that is not effectful (a `may-fail` one, as
  // a call): its fields, operands, the types of its values and its regions
  // instruction by instruction, a value defined in them by its order of
  // definition, an outer one by its identity; not its `site`, the text of
  // a message. None above `KEYED_SIZE`.
  const regionKey = (i: Instr, resolve: (v: V) => V): string | undefined => {
    if (fx.of(i) === 'effectful') return undefined;
    const own = outsOf(i);
    const inner = new Map<V, number>();
    const name = (v: V): string =>
      inner.has(v)
        ? `#${inner.get(v)}`
        : own.includes(v)
          ? `@${own.indexOf(v)}`
          : `${resolve(v)}`;
    const type = (v: V) => {
      const t = p.types[v];
      const shape = t.shape.map((n) => (typeof n === 'number' ? n : name(n.v)));
      const of = laneKey(t);
      return `${of}${t.storage ?? ''}[${shape.join(',')}]`;
    };
    const def = (v: V) => (inner.set(v, inner.size), type(v));
    const parts: string[] = [];
    let left = KEYED_SIZE;
    const walk = (x: Instr, top: boolean): boolean => {
      if (--left < 0) return false;
      const head =
        x.k === 'const'
          ? literalKey(x.value)
          : x.k === 'numbers'
            ? numbersKey(x)
            : x.k === 'op'
              ? `op ${x.op}`
              : x.k === 'region'
                ? `region ${x.op} ${x.pieces} ${JSON.stringify(x.trig)}`
                : x.k === 'call'
                  ? `call ${x.fn}`
                  : x.k === 'loop'
                    ? `loop ${x.passes} ${x.exit} ${x.parallel}`
                    : x.k;
      parts.push(`(${head}`, ...argsOf(x).map(name));
      for (const r of regionsOf(x)) {
        parts.push('{', ...r.params.map(def));
        if (!r.body.every((y) => walk(y, false))) return false;
        parts.push('|', ...r.yields.map(name), '}');
      }
      parts.push('=', ...outsOf(x).map(top ? type : def), ')');
      return true;
    };
    return walk(i, true) ? parts.join(' ') : undefined;
  };
  // `seen`: the keys of the visible instructions to their values.
  return rewrite<V[]>(p, (i, { subst, seen }) => {
    const k = key(i, (v) => {
      while (subst.has(v)) v = subst.get(v)!;
      return v;
    });
    if (k === undefined) return undefined;
    const found = seen.get(k);
    if (found !== undefined) {
      outsOf(i).forEach((o, j) => subst.set(o, found[j]));
      return [];
    }
    seen.set(k, outsOf(i));
    return undefined;
  });
};

/** Whether `test` holds for `i` or for an instruction of its regions. */
const some = (i: Instr, test: (x: Instr) => boolean): boolean =>
  test(i) || regionsOf(i).some((r) => r.body.some((x) => some(x, test)));

/** The body that a `loop`, a `build` or a `filter` repeats (also of the
 *  lane `rows`). */
const repeated = (i: Instr): Region | undefined =>
  i.k === 'loop'
    ? i.body
    : i.k === 'region' &&
        (i.op === 'build' ||
          i.op === 'filter' ||
          i.op === 'filter.prefix' ||
          i.op === 'build.flat' ||
          i.op === 'rows.build' ||
          i.op === 'rows.filter')
      ? i.regions[0]
      : undefined;

/** The body of a region that the runtime calls as a function
 *  (`CALLBACK_REGIONS`). */
const callback = (i: Instr): Region | undefined =>
  i.k === 'region' && CALLBACK_REGIONS.has(i.op) ? i.regions[0] : undefined;

/** `t` is a list of a constant length of at most `n` elements. */
const shortList = (t: IRType, n: number): boolean =>
  n > 0 && t.shape.length > 0 && count(t) <= n;

/** The number of instructions of `r`, nested regions included. */
export const regionSize = (r: Region): number =>
  r.body.reduce(
    (n, i) => regionsOf(i).reduce((m, x) => m + regionSize(x), n + 1),
    0
  );

/** The pass `inline` (README, "User functions", the rule): a call that
 *  `where` names is a copy of its callee's body. */
const inline = (
  p: Program,
  rows: readonly OperatorRow[],
  where: 'loop' | 'repeated',
  budget: { left: number; grown: Set<string> },
  short = 0
): ReturnType<Pass> => {
  const fx = effects(p, rows);
  const cyclic = recursiveFunctions(p.functions);
  const byName = new Map(p.functions.map((f) => [f.name, f.body]));
  // Each call: its function, and whether it is in a repeated body; the
  // number of calls of each callee in each function.
  type Site = { fn: string; loop: boolean };
  const sites = new Map<Instr, Site>();
  const counts = new Map<string, number>();
  // By the rule 'repeated', the functions that call a callee twice or more,
  // in this round or an earlier one (`budget.grown`, kept across the rounds
  // since a copy removes the calls), marked as each call is counted, so a
  // copy made later in the round counts too: such a function is not copied
  // by that rule, so that a chain of functions each calling the next several
  // times grows with the call counts, not their product.
  const site = (i: Instr & { k: 'call' }, s: Site) => {
    sites.set(i, s);
    const key = `${s.fn} ${i.fn}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
    if (where === 'repeated' && !cyclic.has(i.fn) && counts.get(key)! > 1)
      budget.grown.add(s.fn);
  };
  const walk = (fn: string, r: Region, loop: boolean): void =>
    r.body.forEach((i) => {
      if (i.k === 'call') site(i, { fn, loop });
      regionsOf(i).forEach((x) =>
        walk(fn, x, loop || repeated(i) === x || callback(i) === x)
      );
    });
  p.functions.forEach((f) => walk(f.name, f.body, false));
  // The functions whose body, or the body of a function it calls, holds an
  // `At`.
  const reads = new Set<string>();
  for (let more = true; more;) {
    more = false;
    for (const f of p.functions) {
      const at = (z: Instr) =>
        (z.k === 'op' && z.op === 'at') || (z.k === 'call' && reads.has(z.fn));
      if (reads.has(f.name) || !f.body.body.some((x) => some(x, at))) continue;
      reads.add(f.name);
      more = true;
    }
  }
  return rewrite(p, (i, { subst, constants }) => {
    if (i.k !== 'call' || fx.of(i) === 'effectful' || cyclic.has(i.fn))
      return undefined;
    const g = byName.get(i.fn)!;
    const s = sites.get(i)!;
    const n = regionSize(g);
    const m = new Map(g.params.map((q, k) => [q, i.args[k]]));
    const v = (x: V) => m.get(x) ?? x;
    if (
      n > Math.min(INLINE_SIZE, budget.left) ||
      i.outs.length !== 1 ||
      !sameLane(p, v(g.yields[0]), i.outs[0]) ||
      g.body.some((x) => some(x, (z) => z.k === 'loop' || z.k === 'region')) ||
      // An `At` whose index the copy makes a constant out of range declines
      // on GLSL, where the call gives NaN.
      (i.args.some((a) => constants.has(a)) && reads.has(i.fn)) ||
      // By the rule 'repeated' nothing is copied into a function on a cycle
      // of calls: in the interval mode an `if` there runs one arm
      // (`verdictIf.decided`), so a copied `if` of the callee would lose
      // its hull.
      (where === 'repeated' && cyclic.has(s.fn)) ||
      i.args.some(
        (a, k) => p.types[a].shape.length > 0 && !sameLane(p, a, g.params[k])
      ) ||
      !(
        s.loop ||
        (where === 'repeated' &&
          counts.get(`${s.fn} ${i.fn}`)! > 1 &&
          !budget.grown.has(i.fn)) ||
        shortList(p.types[i.outs[0]], short)
      )
    )
      return undefined;
    budget.left -= n;
    const out = (x: V) => m.set(x, fresh(p, mapLengths(p.types[x], v))).get(x)!;
    const copy = (r: Region): Region => ({
      params: [],
      body: r.body.map((x) => {
        const c = { ...x };
        mapDirectArgs(c, v);
        if (c.k === 'if') [c.then, c.else] = [copy(c.then), copy(c.else)];
        if (c.k === 'call') site(c, s);
        if ('outs' in c) c.outs = c.outs.map(out);
        else c.out = out(c.out);
        return c;
      }),
      yields: r.yields.map(v),
    });
    const { body, yields } = copy(g);
    subst.set(i.outs[0], yields[0]);
    return body;
  });
};

/**
 * The pass `loopReads` (the bigint mode, README, "The `bigint` mode"): an
 * `at` of a list in the body of a loop, a build or a filter, at the index of
 * that region plus a constant, whose every value is in the list by the bounds
 * of the region, is an `elem` at its index from 0. `L[i]` of
 * `for i in 1..length(L)` then reads `L[k_i]`, the number that counts the
 * passes, with no `bigint` and no call of `bat` at each pass. The bounds of
 * the index `k` are its first value, a constant, and its last value: a
 * constant, or `n − 1` of a count `n`, which is `b − a + 1` for the count of
 * `Range(a, b)` of a constant `a` (`rangecount(a, b, 1)`). The read at
 * `k + c` (`c` the sum of the constants that a chain of `add.int` and
 * `sub.int` adds to `k`) of a list of the length `m` is in range when `1 ≤ first + c` and
 * `last + c ≤ m`, both constants or `last + c` at most `m` itself.
 */
const loopReads: Pass = (p) => {
  const { def } = useIndex(p);
  const constant = (v: V): number | undefined => {
    const d = def.get(v);
    const x = d?.k === 'const' ? d.value.value : undefined;
    return typeof x === 'number' && Number.isSafeInteger(x)
      ? x
      : typeof x === 'bigint' &&
          x >= BigInt(Number.MIN_SAFE_INTEGER) &&
          x <= BigInt(Number.MAX_SAFE_INTEGER)
        ? Number(x)
        : undefined;
  };
  /** A bound: a constant, or the value `v` plus the constant `d`. */
  type Bound = number | { v: V; d: number };
  const shift = (b: Bound, c: number): Bound =>
    typeof b === 'number' ? b + c : { v: b.v, d: b.d + c };
  /** The last index from 0 of a count `n`: `n − 1`. */
  const last = (n: V): Bound => {
    const c = constant(n);
    if (c !== undefined) return c - 1;
    const d = def.get(n);
    if (d?.k === 'op' && d.op === 'rangecount' && constant(d.args[2]) === 1) {
      const a = constant(d.args[0]);
      if (a !== undefined) return { v: d.args[1], d: -a };
    }
    return { v: n, d: -1 };
  };
  // The first and the last value of each index of a region.
  const ranges = new Map<V, { lo: number; hi: Bound }>();
  const walk = (r: Region): void =>
    r.body.forEach((i) => {
      if (i.k === 'loop' && i.window === undefined) {
        const lo = constant(i.lo);
        const hi = constant(i.hi);
        const d = def.get(i.hi);
        const end =
          hi !== undefined
            ? hi
            : d?.k === 'op' && d.op === 'sub.int' && constant(d.args[1]) === 1
              ? last(d.args[0])
              : undefined;
        if (lo !== undefined && end !== undefined)
          ranges.set(i.body.params[0], { lo, hi: end });
      }
      if (
        i.k === 'region' &&
        (i.op === 'build' || i.op === 'filter' || i.op === 'filter.prefix')
      )
        ranges.set(i.regions[0].params[0], { lo: 0, hi: last(i.args[0]) });
      regionsOf(i).forEach(walk);
    });
  p.functions.forEach((f) => walk(f.body));
  if (ranges.size === 0) return { changed: false, resolve: (v) => v };
  return rewrite(p, (i) => {
    if (i.k !== 'op' || i.op !== 'at') return undefined;
    const [list, x] = i.args;
    // The index as an index of a region plus a constant, through a chain of
    // `add.int` and `sub.int` of constants (`(2 + k) − 1` of a build over
    // `Range(2, …)`).
    const offset = (y: V, depth: number): [V, number] | undefined => {
      if (ranges.has(y)) return [y, 0];
      const d = def.get(y);
      if (depth === 0 || d?.k !== 'op') return undefined;
      const [a, b] = d.args;
      const [ca, cb] = [constant(a), constant(b)];
      const via = (z: V, c: number): [V, number] | undefined => {
        const r = offset(z, depth - 1);
        return r === undefined ? undefined : [r[0], r[1] + c];
      };
      if (d.op === 'add.int' && cb !== undefined) return via(a, cb);
      if (d.op === 'add.int' && ca !== undefined) return via(b, ca);
      if (d.op === 'sub.int' && cb !== undefined) return via(a, -cb);
      return undefined;
    };
    const found = offset(x, 4);
    if (found === undefined) return undefined;
    const [k, c] = found;
    const range = ranges.get(k)!;
    const m = p.types[list].shape[0];
    if (m === undefined || range.lo + c < 1) return undefined;
    const hi = shift(range.hi, c);
    const within =
      typeof hi === 'number'
        ? typeof m === 'number' && hi <= m
        : typeof m !== 'number' && hi.v === m.v && hi.d <= 0;
    if (!within) return undefined;
    const out: Instr[] = [];
    let j = k;
    if (c !== 1) {
      j = fresh(p, scalarType('integer'));
      out.push({
        k: 'op',
        out: j,
        op: 'add.int',
        args: [k, integer(p, c - 1, out)],
      });
    }
    out.push({ k: 'op', out: i.out, op: 'elem', args: [list, j] });
    return out;
  });
};

/** The checks of lengths that `guard()` made. */
const guards = new WeakSet<Instr>();

/** A check that two lengths are equal (`rows.agree`, `rows.square`), whose
 *  value is 0: alone, or under the guard of a loop (`guard()`). */
const lengthCheck = (x: Instr): boolean =>
  (x.k === 'op' && (x.op === 'rows.agree' || x.op === 'rows.square')) ||
  guards.has(x);

/** The check of lengths `x`, made only where `passes` is true: its value
 *  is 0 elsewhere. The interpreter compares the lengths only where the loop
 *  runs a pass, and a loop that runs none is no error. */
function guard(p: Program, x: Instr, passes: V): Instr {
  const out = outsOf(x)[0];
  const [made, zero] = [fresh(p, p.types[out]), fresh(p, p.types[out])];
  const inner: Instr =
    x.k === 'op'
      ? { ...x, out: made }
      : { ...(x as Instr & { k: 'if' }), outs: [made] };
  const g: Instr = {
    k: 'if',
    outs: [out],
    cond: passes,
    then: { params: [], body: [inner], yields: [made] },
    else: {
      params: [],
      body: [{ k: 'const', out: zero, value: { lane: 'integer', value: 0 } }],
      yields: [zero],
    },
  };
  guards.add(g);
  return g;
}

/**
 * An instruction at the top level of a repeated body that reads no
 * parameter of the body and no value of the body that stays moves to just
 * before the loop, the inner loops first (README, "Effects"). What moves:
 * - a pure instruction, unless `hazard`: the pass `plain` of the interval
 *   mode makes it throw (`_IA.rangeCount()`, `_IA.number()`);
 * - one that can fail, or a call that is not effectful and not on a cycle
 *   of calls, out of a loop that runs a pass and is not a `Loop`, before
 *   the first effectful instruction of the body (with `ordered`, the bigint
 *   mode, before the first one that can fail): it failed in the first pass
 *   if it fails before the loop;
 * - out of a loop that can run no pass, a build with a pure body over the
 *   elements of a list that exists, and with `listLoops` a loop over them:
 *   each runs once, no longer than the list took to make (not where it
 *   reads rows that a check of lengths proves to exist, `checkedRows()`);
 * - out of a loop that can run no pass (not a `Loop`, at the same place as
 *   the one that can fail), a check of lengths (`lengthCheck()`), under the
 *   guard that the loop runs a pass (`guard()`): the pure sum or build that
 *   reads its value then moves too;
 * - out of the body of a region of `CALLBACK_REGIONS`, which the runtime
 *   can call no time, a pure instruction only.
 */
const invariants = (
  p: Program,
  rows: readonly OperatorRow[],
  listLoops: boolean,
  idleInfiniteIntegrals = false,
  ordered = false
): ReturnType<Pass> => {
  const fx = effects(p, rows);
  const cyclic = recursiveFunctions(p.functions);
  const constants = new Map<V, Constant>();
  const { def: defs } = useIndex(p);
  // The index of each loop, build and filter.
  const indices = new Set<V>();
  // The lengths of the lists that exist where the length is visible.
  const lengths = new Set<V>();
  const zeros = new Set<V>();
  const ofLists = (vs: V[]) =>
    vs.forEach((v) =>
      lengthValues(p.types[v]).forEach((n) => {
        if (vs.includes(n)) lengths.add(n);
      })
    );
  const index = (r: Region) =>
    r.body.forEach((i) => {
      if (i.k === 'const') constants.set(i.out, i.value.value);
      if (i.k === 'call' || i.k === 'region') ofLists(i.outs);
      // The shortest of such lists (`PointList(A, B)`).
      if (
        i.k === 'op' &&
        i.op === 'min.int' &&
        i.args.every((a) => lengths.has(a))
      )
        lengths.add(i.out);
      // Such a length plus the value 0 of a check of lengths
      // (`agreedLength()` of `lower-lists.ts`).
      if (lengthCheck(i)) zeros.add(outsOf(i)[0]);
      if (i.k === 'op' && i.op === 'add.int') {
        const [a, b] = i.args;
        if (zeros.has(a) && zeros.has(b)) zeros.add(i.out);
        if (lengths.has(a) && zeros.has(b)) lengths.add(i.out);
      }
      const body = repeated(i);
      if (body !== undefined) indices.add(body.params[0]);
      regionsOf(i).forEach(index);
    });
  for (const f of p.functions) {
    ofLists(f.body.params);
    index(f.body);
  }
  const integer = (v: V) => {
    const c = constants.get(v);
    return typeof c === 'number' ? c : undefined;
  };
  const pure = (r: Region) => r.body.every((x) => fx.of(x) === 'pure');
  const hazard = (x: Instr) =>
    x.k === 'call' ||
    (x.k === 'op' &&
      (x.op === 'rangecount' ||
        x.op === 'rangestep' ||
        (x.op === 'elem' &&
          integer(x.args[1]) === undefined &&
          !indices.has(x.args[1]))));
  /** A loop or a build over the elements of a list that exists. */
  const overList = (x: Instr): boolean => {
    if (x.k === 'region') return x.op === 'build' && lengths.has(x.args[0]);
    if (!listLoops || x.k !== 'loop' || x.passes === true) return false;
    if (integer(x.lo) !== 0) return false;
    const hi = defs.get(x.hi);
    return (
      hi?.k === 'op' &&
      hi.op === 'sub.int' &&
      lengths.has(hi.args[0]) &&
      integer(hi.args[1]) === 1
    );
  };
  /** `x` reads a row of a list of lists, and its length or its initial
   *  value reads a check of lengths. Where the loop around it runs no pass,
   *  the check compares nothing (`guard()`), so the row may not exist: an
   *  element past the end of a list is a value, one of a missing row is an
   *  error. */
  const checkedRows = (x: Instr): boolean => {
    const checked = (v: V): boolean => {
      const d = defs.get(v);
      return (
        zeros.has(v) ||
        (d?.k === 'op' &&
          (d.op === 'add.int' || d.op === 'sub.int') &&
          d.args.some(checked))
      );
    };
    return (
      argsOf(x).some(checked) &&
      some(
        x,
        (y) =>
          y.k === 'op' && y.op === 'elem' && p.types[y.out].shape.length > 0
      )
    );
  };
  let changed = false;
  /** The instructions that move out of `body`, the body of `loop`. */
  const moveOut = (loop: Instr, body: Region, pureOnly = false): Instr[] => {
    const counted = loop.k === 'loop' && loop.passes === true;
    const lo = loop.k === 'loop' ? integer(loop.lo) : 1;
    const hi = integer(loop.k === 'loop' ? loop.hi : argsOf(loop)[0]);
    const runs = lo !== undefined && hi !== undefined && lo <= hi;
    const variant = new Set<V>(body.params);
    const inBody = (v: V) => variant.has(v);
    let effect = false;
    const moved: Instr[] = [];
    const kept: Instr[] = [];
    // Where the loop can run no pass: whether it runs one, for a check of
    // lengths that moves out under it (`guarded`).
    let passes: V | undefined;
    const runsOne = (): V | undefined => {
      if (passes !== undefined) return passes;
      let lo: V, hi: V;
      if (loop.k === 'loop') {
        if (loop.exit !== undefined || loop.window !== undefined) return;
        [lo, hi] = [loop.lo, loop.hi];
      } else if (loop.k === 'region' && loop.op === 'build') {
        lo = fresh(p, scalarType('integer'));
        moved.push({
          k: 'const',
          out: lo,
          value: { lane: 'integer', value: 1 },
        });
        hi = loop.args[0];
      } else return;
      passes = fresh(p, scalarType('boolean'));
      moved.push({ k: 'op', out: passes, op: 'le', args: [lo, hi] });
      return passes;
    };
    for (const x of body.body) {
      const e = fx.of(x);
      const free = !readsValue(p, x, inBody);
      const risky = some(x, hazard);
      const failing =
        free &&
        e !== 'effectful' &&
        !effect &&
        !counted &&
        !some(x, (y) => y.k === 'call' && cyclic.has(y.fn));
      const ok =
        free &&
        ((e === 'pure' && !risky) ||
          (!pureOnly &&
            failing &&
            (runs ||
              (overList(x) &&
                !risky &&
                regionsOf(x).every(pure) &&
                !checkedRows(x)))));
      if (ok) moved.push(x);
      else if (
        !pureOnly &&
        failing &&
        lengthCheck(x) &&
        runsOne() !== undefined
      )
        moved.push(guard(p, x, passes!));
      else {
        kept.push(x);
        outsOf(x).forEach((o) => variant.add(o));
        // With `ordered` (the bigint mode), an instruction that can fail
        // stays before the next one too.
        if (e === 'effectful' || (ordered && e !== 'pure')) effect = true;
      }
    }
    if (moved.length > 0) {
      changed = true;
      body.body = kept;
    }
    return moved;
  };
  // An integral that never calls its integrand (`idleInfiniteIntegrals`).
  const idle = (i: Instr) =>
    idleInfiniteIntegrals &&
    i.k === 'region' &&
    i.op === 'integrate' &&
    i.args.some((a) => {
      const c = constants.get(a);
      return typeof c === 'number' && !Number.isFinite(c) && !Number.isNaN(c);
    });
  const visit = (r: Region) => {
    const out: Instr[] = [];
    for (const i of r.body) {
      regionsOf(i).forEach(visit);
      const body = repeated(i);
      if (body !== undefined) out.push(...moveOut(i, body));
      else if (callback(i) !== undefined && !idle(i))
        out.push(...moveOut(i, callback(i)!, true));
      out.push(i);
    }
    r.body = out;
  };
  p.functions.forEach((f) => visit(f.body));
  return { changed, resolve: (v) => v };
};

/** The regions whose body the runtime calls as a function, any number of
 *  times and possibly never: the integrand of `integrate` and of
 *  `integrate.trig`, the stencil of `derivative`, the comparison of
 *  `sortby`, the body of a returned `callable`. Only a pure instruction
 *  moves out of them (`invariants`): it
 *  is computed once, also where the body runs no time, which a pure
 *  instruction allows. */
const CALLBACK_REGIONS = new Set([
  'integrate',
  'integrate.trig',
  'derivative',
  'sortby',
  'callable',
]);

/** One backward pass per region: an instruction is kept when one of its
 *  values is read later (or names the length of a value read later), or
 *  when it is not removable. */
const dce: Pass = (p, rows) => {
  const fx = effects(p, rows);
  const live = new Set<V>();
  let changed = false;
  const read = (v: V) => {
    live.add(v);
    lengthValues(p.types[v]).forEach((n) => live.add(n));
  };
  const region = (r: Region) => {
    r.yields.forEach(read);
    const kept: Instr[] = [];
    for (let j = r.body.length - 1; j >= 0; j--) {
      const i = r.body[j];
      if (!outsOf(i).some((v) => live.has(v)) && fx.removable(i)) {
        changed = true;
        continue;
      }
      outsOf(i).forEach(read);
      argsOf(i).forEach(read);
      regionsOf(i).forEach(region);
      kept.push(i);
    }
    r.body = kept.reverse();
  };
  for (const f of p.functions) {
    f.body.params.forEach(read);
    // A length that a result type names is live: the arm that `fold` takes
    // of an `if` with a length result can hold it alone (README, "Lists").
    f.results.forEach((t) => lengthValues(t).forEach((n) => live.add(n)));
    region(f.body);
  }
  return { changed, resolve: (v) => v };
};

/** The operations whose value is the length of an array that exists. */
const ARRAY_LENGTHS = new Set([
  'rows.count',
  'rows.len',
  'rows.width',
  'rows.rowlen',
]);

/** The integer values of `p` below 2^32, which a build or a filter of that
 *  length does not refuse: a length parameter (of a list that exists), the
 *  length of the list of a call and of a row (`ARRAY_LENGTHS`), the
 *  count of a filter (also as the loop that counts it), a constant, the value of a `listlen` (which refuses
 *  the others), and the least or the largest of two values that the signs
 *  and bounds of their operands keep in that range (`Min(Abs(k), n)` and
 *  `Max(n - k, 0)`, the counts of `Take` and `Drop`). The guard of a loop of `n`
 *  passes refuses more than 2^32 passes, where a build of `n` elements
 *  refuses 2^32, so a list of another length that `forward` or `filters`
 *  reads at its place has a `listlen` of its length where the build was,
 *  which the loop that reads it reads: the program refuses what the build
 *  refused (`guardFor()`). */
function boundedLengths(p: Program): Set<V> {
  const bounded = new Set<V>();
  const zeros = new Set<V>();
  // The values at least 0, and those below 2^32 (possibly negative).
  const natural = new Set<V>();
  const small = new Set<V>();
  const isNatural = (v: V) => bounded.has(v) || natural.has(v);
  const isSmall = (v: V) => bounded.has(v) || small.has(v);
  const literals = new Map<V, Constant>();
  // A bounded length less 1: the last index of a loop over a list.
  const lasts = new Set<V>();
  /** The carried value `k` of the loop `i` counts some of its passes, from
   *  0 (the count that `filters` makes of a filter): it is at most the
   *  length that the loop runs over. */
  const counts = (i: Instr & { k: 'loop' }, k: number): boolean => {
    const c = i.body.params[k + 1];
    const next = i.body.body.find((x) => outsOf(x)[0] === i.body.yields[k]);
    const more = (y: V, r: Region): boolean =>
      r.body.some(
        (x) =>
          x.k === 'op' &&
          x.op === 'add.int' &&
          x.out === y &&
          x.args[0] === c &&
          literals.get(x.args[1]) === 1
      );
    return (
      literals.get(i.lo) === 0 &&
      literals.get(i.init[k]) === 0 &&
      lasts.has(i.hi) &&
      next?.k === 'if' &&
      next.outs.length === 1 &&
      more(next.then.yields[0], next.then) &&
      next.else.yields[0] === c
    );
  };
  const walk = (r: Region) =>
    r.body.forEach((i) => {
      if (i.k === 'const') literals.set(i.out, i.value.value);
      if (
        i.k === 'const' &&
        typeof i.value.value === 'number' &&
        i.value.lane === 'integer' &&
        i.value.value >= 0 &&
        i.value.value < 2 ** 32
      )
        bounded.add(i.out);
      if (i.k === 'region' && (i.op === 'filter' || i.op === 'filter.prefix'))
        bounded.add(i.outs[0]);
      if (i.k === 'op' && (i.op === 'listlen' || ARRAY_LENGTHS.has(i.op)))
        bounded.add(i.out);
      // A call with a list result: its length, then the list.
      if (
        i.k === 'call' &&
        i.outs.length === 2 &&
        p.types[i.outs[1]].shape.some(
          (n) => typeof n !== 'number' && n.v === i.outs[0]
        )
      )
        bounded.add(i.outs[0]);
      if (i.k === 'op' && p.types[i.out].lane === 'integer') {
        const { out, op, args } = i;
        if (op === 'abs' || op === 'abs.int') natural.add(out);
        if (op === 'min.int') {
          if (args.every(isNatural)) natural.add(out);
          if (args.some(isSmall)) small.add(out);
        }
        if (op === 'max.int') {
          if (args.some(isNatural)) natural.add(out);
          if (args.every(isSmall)) small.add(out);
        }
        if (op === 'sub.int' && isSmall(args[0]) && isNatural(args[1]))
          small.add(out);
        if (op === 'sub.int' && bounded.has(args[0]))
          if (literals.get(args[1]) === 1) lasts.add(out);
        if (natural.has(out) && small.has(out)) bounded.add(out);
      }
      // The value 0 of a check of lengths, and a length plus it (the
      // length of a build that `agreedLength()` of `lower-lists.ts` makes).
      if (lengthCheck(i)) zeros.add(outsOf(i)[0]);
      if (i.k === 'op' && i.op === 'add.int') {
        const [a, b] = i.args;
        if (zeros.has(a) && zeros.has(b)) zeros.add(i.out);
        if (bounded.has(a) && zeros.has(b)) bounded.add(i.out);
      }
      regionsOf(i).forEach(walk);
      if (i.k === 'loop')
        i.outs.forEach((o, k) => counts(i, k) && bounded.add(o));
      // Each arm gives a length (that of a row, or 0 for no row).
      if (i.k === 'if')
        i.outs.forEach((o, k) => {
          if (bounded.has(i.then.yields[k]) && bounded.has(i.else.yields[k]))
            bounded.add(o);
        });
    });
  for (const f of p.functions) {
    f.lengthOf.forEach((l, k) => l && bounded.add(f.body.params[k]));
    walk(f.body);
  }
  return bounded;
}

/** Whether an instruction has no effect and cannot fail, so that it can be
 *  evaluated at another place: a pure one, and a loop, a build or a filter
 *  of such instructions whose count is known to be below 2^32
 *  (`bounded`, `boundedLengths()`), which its guard accepts. A `Loop`
 *  (`passes`) counts its passes, and a loop of the pool keeps its place. */
function totality(
  p: Program,
  fx: ReturnType<typeof effects>,
  bounded: ReadonlySet<V>,
  def: ReadonlyMap<V, Instr> = useIndex(p).def
): (i: Instr) => boolean {
  const constant = (v: V) => {
    const d = def.get(v);
    return d?.k === 'const' ? d.value.value : undefined;
  };
  const counted = (i: Instr & { k: 'loop' }): boolean => {
    const lo = constant(i.lo);
    const hi = constant(i.hi);
    const last = def.get(i.hi);
    return (
      !i.passes &&
      !i.parallel &&
      i.window === undefined &&
      typeof lo === 'number' &&
      lo >= 0 &&
      ((typeof hi === 'number' && hi < 2 ** 32) ||
        (last?.k === 'op' &&
          last.op === 'sub.int' &&
          constant(last.args[1]) === 1 &&
          bounded.has(last.args[0])))
    );
  };
  const total = (i: Instr): boolean =>
    fx.of(i) === 'pure' ||
    ((i.k === 'if' ||
      (i.k === 'loop' && counted(i)) ||
      (i.k === 'region' &&
        (i.op === 'build' || i.op === 'filter' || i.op === 'filter.prefix') &&
        bounded.has(i.args[0]))) &&
      regionsOf(i).every((r) => r.body.every(total)));
  return total;
}

/** A `build` whose body `forward` copies: one index and one element, and a
 *  body of instructions that have no effect and cannot fail (`total`,
 *  `totality()`), which `copyBody()` copies. */
const forwardable = (
  total: (i: Instr) => boolean,
  i: Instr
): i is Instr & { k: 'region' } => {
  if (i.k !== 'region' || i.op !== 'build' || i.outs.length !== 1) return false;
  const [r] = i.regions;
  const copied = (x: Instr): boolean =>
    (x.k !== 'region' ||
      x.op === 'build' ||
      x.op === 'filter' ||
      x.op === 'filter.prefix') &&
    regionsOf(x).every((y) => y.body.every(copied));
  return (
    i.regions.length === 1 &&
    r.params.length === 1 &&
    r.yields.length === 1 &&
    r.body.every((x) => copied(x) && total(x))
  );
};

/** The body `r` of a build reads one element of another list at an index
 *  that is its own plus or minus a value (`Take`, `Drop`, a row of a list of
 *  rows): to compute the element again costs as much as to read it. */
function isView(r: Region): boolean {
  const read = r.body.at(-1);
  return (
    read?.k === 'op' &&
    ['elem', 'rows.get', 'rows.get.int'].includes(read.op) &&
    read.out === r.yields[0] &&
    r.body
      .slice(0, -1)
      .every(
        (x) =>
          x.k === 'const' ||
          (x.k === 'op' && (x.op === 'add.int' || x.op === 'sub.int'))
      )
  );
}

const isGather = (i: Instr): i is Instr & { k: 'region' } =>
  i.k === 'region' &&
  i.op === 'build' &&
  i.regions[0].body.some(
    (x) =>
      x.k === 'op' &&
      (x.op === 'at' ||
        (x.op === 'elem' && x.args[1] !== i.regions[0].params[0]))
  );

/** Combine single-use gathers at the same index. Keep a fused build
 *  available for the next operation in a chain of binary operations. */
const fuseGatherMaps: Pass = (p, rows) => {
  const fx = effects(p, rows);
  const { uses, def } = useIndex(p);
  const bounded = boundedLengths(p);
  const total = totality(p, fx, bounded, def);
  const replacements = new Map<Instr, Instr[]>();
  const walk = (r: Region) => {
    type Build = Instr & { k: 'region' };
    const available = new Map<V, { site: Instr; build: Build }>();
    for (const i of r.body) {
      regionsOf(i).forEach(walk);
      if (isGather(i) && forwardable(total, i)) {
        // Only the length guard can fail. Keep an unproved guard after
        // all earlier guards and before any later failure or effect.
        if (!bounded.has(i.args[0])) available.clear();
        if (uses.get(i.outs[0]) === 1)
          available.set(i.outs[0], { site: i, build: i });
        continue;
      }
      if (!fx.speculatable(i)) {
        available.clear();
        continue;
      }
      if (i.k !== 'op' || !threads(rows, i.op)) continue;
      const t = p.types[i.out];
      if (t.shape.length !== 1) continue;
      const lists = i.args.filter((v) => p.types[v].shape.length > 0);
      const first = available.get(lists[0]);
      if (
        !first ||
        !lists.every(
          (v) =>
            available.get(v)?.build.args[0] === first.build.args[0] &&
            sameShape(t.shape, p.types[v].shape)
        )
      )
        continue;
      const [body] = first.build.regions;
      const args = i.args.map((v) => {
        const source = available.get(v);
        if (!source) return v;
        replacements.set(source.site, []);
        if (source === first) return body.yields[0];
        const copy = copyBody(p, source.build.regions[0], body.params[0]);
        body.body.push(...copy.body);
        return copy.y;
      });
      const cell = fresh(p, elementType(t));
      body.body.push({ k: 'op', out: cell, op: i.op, args });
      body.yields = [cell];
      const build = { ...first.build, outs: [i.out] };
      replacements.set(i, [build]);
      if (uses.get(i.out) === 1) available.set(i.out, { site: i, build });
    }
  };
  p.functions.forEach((f) => walk(f.body));
  if (replacements.size === 0) return { changed: false, resolve: (v) => v };
  return rewrite(p, (i) => replacements.get(i));
};

/** The instructions of the body `r` of a build at the index `k`, each with
 *  new values, and the copy of its element. */
function copyBody(p: Program, r: Region, k: V): { body: Instr[]; y: V } {
  return copyFlat(p, r, new Map([[r.params[0], k]]));
}

/**
 * Put a single scalar read or a small reduction inside the conditional that
 * makes its list. Then `forward` can read each build directly. Keep the
 * length result for other readers, including the empty test of Min and Max.
 * Only constants can separate the two, so the index and all effects keep
 * their evaluation order. Each arm gets a copy of the reader, never of
 * the producer.
 */
const conditionalReads: Pass = (p, rows) => {
  const { uses, def } = useIndex(p);
  let changed = false;
  const walk = (r: Region) => {
    const body: Instr[] = [];
    for (let j = 0; j < r.body.length; j++) {
      const i = r.body[j];
      regionsOf(i).forEach(walk);
      body.push(i);
      if (i.k !== 'if' || !i.outs.length) continue;
      const last = i.outs.length - 1;
      const list = i.outs[last];
      const t = p.types[list];
      if (t.shape.length !== 1 || t.lane !== 'real' || uses.get(list) !== 1)
        continue;
      const arms = [i.then, i.else];
      // The joined list may widen an integer arm to real. A read inside
      // that arm would have a different result type.
      if (arms.some((a) => p.types[a.yields[last]].lane !== 'real')) continue;
      if (
        !arms.some((a) => {
          const d = def.get(a.yields[last]);
          return (
            (d?.k === 'region' && d.op === 'build') ||
            (d?.k === 'op' && threads(rows, d.op))
          );
        })
      )
        continue;
      let k = j + 1;
      while (r.body[k]?.k === 'const') k++;
      const start = k;
      const read = r.body[k];
      if (read?.k !== 'op') continue;
      const loop = r.body[k + 1];
      let out: V;
      if (read.op === 'at' && read.args[0] === list) {
        out = read.out;
      } else if (
        read.op === 'sub.int' &&
        typeof t.shape[0] !== 'number' &&
        read.args[0] === t.shape[0].v &&
        uses.get(read.out) === 1 &&
        loop?.k === 'loop' &&
        loop.hi === read.out &&
        loop.outs.length === 1 &&
        !loop.parallel &&
        !loop.passes &&
        !loop.window &&
        loop.exit === undefined
      ) {
        const [elem, step] = loop.body.body;
        if (
          loop.body.body.length !== 2 ||
          elem.k !== 'op' ||
          elem.op !== 'elem' ||
          elem.args[0] !== list ||
          elem.args[1] !== loop.body.params[0] ||
          step.k !== 'op' ||
          !['add', 'mul', 'min', 'max'].includes(step.op)
        )
          continue;
        out = loop.outs[0];
        k++;
      } else continue;
      if (p.types[out].shape.length || p.types[out].lane !== 'real') continue;
      const reader = {
        params: [],
        body: r.body.slice(start, k + 1),
        yields: [out],
      };
      for (const a of arms) {
        const map = new Map(i.outs.map((v, h) => [v, a.yields[h]] as const));
        const copy = copyFlat(p, reader, map);
        a.body.push(...copy.body);
        a.yields[last] = copy.y;
      }
      i.outs[last] = out;
      body.pop();
      for (let h = j + 1; h < start; h++) body.push(r.body[h]);
      body.push(i);
      j = k;
      changed = true;
    }
    r.body = body;
  };
  p.functions.forEach((f) => walk(f.body));
  return { changed, resolve: (v) => v };
};

/** Copy a region, with its loops and nested builds, retaining its renaming
 *  so a later copy can use the same outer values. */
export function copyFlat(p: Program, r: Region, m: Map<V, V>) {
  const v = (x: V) => m.get(x) ?? x;
  const out = (x: V) => m.set(x, fresh(p, mapLengths(p.types[x], v))).get(x)!;
  // The values of the nested regions first: a length that the type of a
  // result names can only be a value around the instruction or another of
  // its results (the count of a filter), which come in order.
  const copy = (q: Region, params: V[]): Region => ({
    params,
    body: q.body.map((x) => {
      const c = { ...x };
      mapDirectArgs(c, v);
      if (c.k === 'if') [c.then, c.else] = [copy(c.then, []), copy(c.else, [])];
      if (c.k === 'loop') c.body = copy(c.body, c.body.params.map(out));
      if (c.k === 'region')
        c.regions = c.regions.map((y) => copy(y, y.params.map(out)));
      if ('outs' in c) c.outs = c.outs.map(out);
      else c.out = out(c.out);
      return c;
    }),
    yields: q.yields.map(v),
  });
  const { body, yields } = copy(r, []);
  return { body, y: yields[0] };
}

/**
 * Forward a small numeric view returned by a helper into one build. The
 * first round can project two slices, the next their common padded input.
 * Only copy index arithmetic, branches and reads, never arbitrary callbacks.
 */
function forwardViews(
  p: Program,
  fx: ReturnType<typeof effects>,
  total: (i: Instr) => boolean,
  index: ReturnType<typeof siteIndex>,
  budget: { left: number }
): ReturnType<Pass> {
  const { sites, only, def, between, constants } = index;
  const helpers = new Map(p.functions.map((f) => [f.name, f.body]));
  const replacements = new Map<Instr, { body: Instr[]; y?: V }>();
  const simple = (x: Instr): boolean =>
    x.k === 'const' ||
    x.k === 'if' ||
    (x.k === 'list' && x.args.length === 1) ||
    (x.k === 'op' &&
      ['elem', 'add.int', 'sub.int', 'max.int', 'lt'].includes(x.op) &&
      p.types[x.out].shape.length === 0);

  // Only a liveness test for listlen. The lowering proves elem in bounds
  // (lower-lists.ts, list source). A broadcast includes rows.agree in
  // its count, and a Drop uses max(n - count, 0).
  const usesLength = (count: V, length: V): boolean => {
    const pending = new Set([count]);
    for (const v of pending) {
      if (v === length) return true;
      const x = def.get(v);
      if (
        x?.k === 'op' &&
        ['rows.agree', 'add.int', 'sub.int', 'max.int', 'listlen'].includes(
          x.op
        )
      )
        for (const a of x.args) pending.add(a);
    }
    return false;
  };

  for (const [call, site] of sites) {
    if (call.k !== 'call' || call.outs.length !== 2) continue;
    const [length, list] = call.outs;
    const t = p.types[list];
    if (t.shape.length !== 1 || (t.lane !== 'real' && t.lane !== 'integer'))
      continue;
    const reads = only(list);
    if (!reads?.length || reads.length > 2) continue;
    const consumer = between(reads[0], site)[0];
    if (
      !consumer ||
      !forwardable(total, consumer) ||
      !usesLength(consumer.args[0], length)
    )
      continue;
    const k = consumer.regions[0].params[0];
    // elem is the lowering's in-range read. Accept its traversal index
    // or the index shifted by Drop's start (zero or n - kept). Never
    // replace checked At, which also admits indices outside the list.
    const positions: { read: Instr; at: V }[] = [];
    for (const read of reads) {
      const { i } = read;
      const path = between(read, site);
      if (
        path.length !== 1 ||
        path[0] !== consumer ||
        i.k !== 'op' ||
        i.op !== 'elem' ||
        i.args[0] !== list
      )
        break;
      const at = i.args[1];
      if (at !== k) {
        const j = def.get(at);
        if (j?.k !== 'op' || j.op !== 'add.int' || j.args[1] !== k) break;
        const start = def.get(j.args[0]);
        if (
          constants.get(j.args[0]) !== 0 &&
          !(
            start?.k === 'op' &&
            start.op === 'sub.int' &&
            start.args[0] === length &&
            usesLength(consumer.args[0], start.args[1])
          )
        )
          break;
      }
      positions.push({ read: i, at });
    }
    if (positions.length !== reads.length) continue;
    const region = site.region.body;
    if (
      region
        .slice(region.indexOf(call) + 1, region.indexOf(consumer))
        .some((x) => !fx.crossable(x))
    )
      continue;
    const g = helpers.get(call.fn)!;
    const build = g.body.at(-1);
    if (
      !build ||
      !forwardable(total, build) ||
      build.outs[0] !== g.yields[0] ||
      !sameLane(p, list, build.outs[0]) ||
      g.params.some(
        (a, j) => p.types[a].shape.length > 0 && !sameLane(p, a, call.args[j])
      )
    )
      continue;
    const prefix = g.body.slice(0, -1);
    const body = build.regions[0];
    const result = body.body.at(-1);
    const cost = prefix.length + regionSize(body) * reads.length;
    if (
      cost > Math.min(INLINE_SIZE, budget.left) ||
      !result ||
      !(result.k === 'if' || (result.k === 'op' && result.op === 'elem')) ||
      outsOf(result)[0] !== body.yields[0] ||
      !sameLane(p, list, body.yields[0]) ||
      !prefix.every(
        (x) =>
          simple(x) &&
          x.k !== 'if' &&
          !(x.k === 'op' && x.op === 'elem') &&
          fx.speculatable(x)
      ) ||
      body.body.some((x) => some(x, (y) => !simple(y)))
    )
      continue;
    budget.left -= cost;
    const bindings = new Map(g.params.map((a, j) => [a, call.args[j]]));
    const setup = copyFlat(
      p,
      { params: [], body: prefix, yields: build.args },
      bindings
    );
    setup.body.push({ k: 'op', op: 'listlen', out: length, args: [setup.y] });
    replacements.set(call, { body: setup.body });
    for (const { read, at } of positions) {
      const m = new Map(bindings);
      m.set(body.params[0], at);
      replacements.set(read, copyFlat(p, body, m));
    }
  }
  if (!replacements.size) return { changed: false, resolve: (v) => v };
  return rewrite(p, (i, { subst }) => {
    const copy = replacements.get(i);
    if (copy?.y !== undefined && i.k === 'op') subst.set(i.out, copy.y);
    return copy?.body;
  });
}

/** A read of a value: the instruction, and the instructions around it. */
type Site = { i: Instr; around: Instr[] };

/** The index of `p` that `forward` and `filters` read: the value of each
 *  constant, the definition of each value, each instruction with its region
 *  and the instructions around it, and the reads of each value; `only(v)`,
 *  the reads of `v` when no yield reads it; `between(s, d)`, the
 *  instructions between the region of the definition `d` and the read `s`. */
function siteIndex(p: Program) {
  const { uses, def } = useIndex(p);
  const constants = new Map<V, Constant>();
  const readers = new Map<V, Site[]>();
  const sites = new Map<Instr, { region: Region; around: Instr[] }>();
  const walk = (r: Region, around: Instr[]) => {
    for (const i of r.body) {
      if (i.k === 'const') constants.set(i.out, i.value.value);
      sites.set(i, { region: r, around });
      for (const a of argsOf(i)) {
        if (!readers.has(a)) readers.set(a, []);
        readers.get(a)!.push({ i, around });
      }
      regionsOf(i).forEach((x) => walk(x, [...around, i]));
    }
  };
  p.functions.forEach((f) => walk(f.body, []));
  const only = (v: V): Site[] | undefined => {
    const s = readers.get(v) ?? [];
    return s.length === (uses.get(v) ?? 0) ? s : undefined;
  };
  const between = (s: Site, d: { around: Instr[] }) =>
    s.around.slice(d.around.length);
  return { uses, def, constants, readers, sites, only, between };
}

/** Whether the list that an instruction makes depends on no sampled input
 *  (`Program.sampled`) and a loop that does depend on one reads all of it:
 *  the list is made once for each set of values of the other inputs, so it
 *  is not computed again in that loop. A list whose elements can fail
 *  (`total`), or that is read at one index or by a loop that can stop, is
 *  computed where it is read, since the other elements may not be needed. */
function keptLists(
  p: Program,
  fx: ReturnType<typeof effects>,
  { readers, constants, def }: ReturnType<typeof siteIndex>,
  total: (x: Instr, list: Instr) => boolean
): (i: Instr) => boolean {
  if (p.sampled === undefined) return () => false;
  const fixed = fixedInstructions(p, fx);
  /** `x` is a loop over each index of a list of `n` elements. */
  const whole = (x: Instr, n: Length): boolean => {
    const is = (v: V, k: number) =>
      typeof n === 'number'
        ? constants.get(v) === n + k
        : k === 0
          ? v === n.v
          : false;
    if (x.k === 'region') return x.op === 'build' && is(x.args[0], 0);
    if (x.k !== 'loop' || x.exit !== undefined || x.window !== undefined)
      return false;
    const hi = def.get(x.hi);
    return (
      constants.get(x.lo) === 0 &&
      (is(x.hi, -1) ||
        (hi?.k === 'op' &&
          hi.op === 'sub.int' &&
          is(hi.args[0], 0) &&
          constants.get(hi.args[1]) === 1))
    );
  };
  return (i) =>
    fixed.has(i) &&
    (i.k === 'region'
      ? i.regions.every((r) => r.body.every((x) => total(x, i)))
      : fx.speculatable(i)) &&
    outsOf(i).some((v) => {
      const n = p.types[v].shape[0];
      return (
        n !== undefined &&
        readers.get(v)?.some(({ i: read, around }) => {
          if (read.k !== 'op' || read.op !== 'elem' || read.args[0] !== v)
            return false;
          const loop = around.find(
            (x) => regionsOf(x)[0]?.params[0] === read.args[1]
          );
          return (
            loop !== undefined &&
            whole(loop, n) &&
            !around.some((x) => fixed.has(x))
          );
        })
      );
    });
}

/** Whether an instruction or any of its regions reads one of the values. */
function readsValue(p: Program, i: Instr, reads: (v: V) => boolean): boolean {
  return some(i, (x) => motionInputs(p, x).some(reads));
}

/** One predecessor of the same shape, with a count that decreases by one
 *  and every other argument unchanged. Evaluate the base once and apply
 *  the step in increasing index order. Only calls with a small, proved
 *  integer count reach the transformed function. */
const shaderRecurrences: Pass = (p, rows) => {
  const cyclic = recursiveFunctions(p.functions);
  if (cyclic.size === 0) return { changed: false, resolve: (v) => v };
  const { def, constants } = siteIndex(p);
  const constant = (v: V) => {
    const x = constants.get(v);
    return typeof x === 'number' ? x : undefined;
  };
  const boundsOf = shaderBounds(
    constant,
    (v) => {
      const i = def.get(v);
      return i?.k === 'op' ? i : undefined;
    },
    p.inputBounds
  );
  type Call = Extract<Instr, { k: 'call' }>;
  const callers = new Map<string, Call[]>();
  const walk = (r: Region) => {
    for (const i of r.body) {
      if (i.k === 'call' && cyclic.has(i.fn)) {
        const list = callers.get(i.fn) ?? [];
        list.push(i);
        callers.set(i.fn, list);
      }
      regionsOf(i).forEach(walk);
    }
  };
  p.functions.forEach((f) => walk(f.body));
  const fx = effects(p, rows);
  let changed = false;
  for (const f of p.functions) {
    if (!cyclic.has(f.name) || f.results.length !== 1) continue;
    const result = f.results[0];
    if (
      (result.lane !== 'integer' && result.lane !== 'real') ||
      (result.shape.length > 0 &&
        !(
          result.shape.length === 1 &&
          typeof result.shape[0] === 'number' &&
          result.shape[0] >= 2 &&
          result.shape[0] <= 4
        ))
    )
      continue;
    const { params, body, yields } = f.body;
    const branch = body.at(-1);
    if (
      branch?.k !== 'if' ||
      branch.outs.length !== 1 ||
      yields.length !== 1 ||
      yields[0] !== branch.outs[0]
    )
      continue;
    const test = def.get(branch.cond);
    if (
      test?.k !== 'op' ||
      (test.op !== 'le' && test.op !== 'eq') ||
      !body.slice(0, -1).every((i) => i.k === 'const' || i === test)
    )
      continue;
    const [a, b] = test.args;
    const count = test.op === 'eq' && constant(a) === 0 ? b : a;
    const slot = params.indexOf(count);
    const countOrTest = (v: V) => v === count || v === test.out;
    if (
      slot < 0 ||
      constant(count === a ? b : a) !== 0 ||
      p.types[count].shape.length !== 0 ||
      (p.types[count].lane !== 'integer' && p.types[count].lane !== 'real') ||
      branch.then.yields.some(countOrTest) ||
      branch.then.body.some(
        (i) => !fx.speculatable(i) || readsValue(p, i, countOrTest)
      )
    )
      continue;
    const all = callers.get(f.name) ?? [];
    const predecessors = branch.else.body.filter(
      (i): i is Call => i.k === 'call' && i.fn === f.name
    );
    const predecessorCalls = new Set<Instr>(predecessors);
    const sameStep = (call: Call) => {
      if (
        call.outs.length !== 1 ||
        call.args.length !== params.length ||
        call.args.some((v, k) => k !== slot && v !== params[k])
      )
        return false;
      const dec = def.get(call.args[slot]);
      return (
        dec?.k === 'op' &&
        dec.args[0] === count &&
        (((dec.op === 'sub.int' || dec.op === 'sub') &&
          constant(dec.args[1]) === 1) ||
          ((dec.op === 'add.int' || dec.op === 'add') &&
            constant(dec.args[1]) === -1))
      );
    };
    const isPredecessor = (i: Instr): boolean => predecessorCalls.has(i);
    if (
      predecessors.length === 0 ||
      !predecessors.every(sameStep) ||
      branch.else.body.some((i) => !isPredecessor(i) && !fx.speculatable(i))
    )
      continue;
    if (
      all.length <= predecessors.length ||
      all.some((call) => {
        if (isPredecessor(call)) return false;
        const v = call.args[slot];
        const limits = boundsOf(v);
        return (
          p.types[v].lane !== 'integer' ||
          limits === undefined ||
          !limits.every(Number.isFinite) ||
          (test.op === 'eq' && limits[0] < 0) ||
          limits[1] > SCALARIZE_LIMIT
        );
      })
    )
      continue;

    const out = branch.outs[0];
    const prev = fresh(p, p.types[out]);
    const index = fresh(p, scalarType('integer'));
    const steps: Region = {
      params: [index, prev],
      body: branch.else.body.filter((i) => !isPredecessor(i)),
      yields: branch.else.yields,
    };
    const reads = new Set(predecessors.map((call) => call.outs[0]));
    const replace = (v: V) => (v === count ? index : reads.has(v) ? prev : v);
    const rename = (r: Region) => {
      for (const i of r.body) {
        mapDirectArgs(i, replace);
        for (const v of outsOf(i)) p.types[v] = mapLengths(p.types[v], replace);
        regionsOf(i).forEach(rename);
      }
      r.yields = r.yields.map(replace);
    };
    rename(steps);
    const prefix = body.slice(0, -1);
    const one = integer(p, 1, prefix);
    let hi = count;
    if (p.types[count].lane === 'real') {
      // Every caller supplies an integer even if the parameter was declared
      // real. The loop's bound still needs the integer lane in the IR.
      hi = fresh(p, scalarType('integer'));
      prefix.push({ k: 'op', out: hi, op: 'floor', args: [count] });
    }
    f.body.body = [
      ...prefix,
      ...branch.then.body,
      {
        k: 'loop',
        lo: one,
        hi,
        init: branch.then.yields,
        outs: [out],
        body: steps,
      },
    ];
    changed = true;
  }
  return { changed, resolve: (v) => v };
};

/** The largest magnitude of the term and of the initial value of a sum that
 *  `constantSums` writes as a product: with fewer than 2^32 terms, each
 *  partial sum is an integer below 2^53, so the product is the sum. */
const MAX_CONSTANT_TERM = 2 ** 20;

/** A loop that adds one integer constant at each pass, from 0 to a length
 *  less 1, is the product of the constant and the length:
 *  `sum([1 for x in xs if p(x)])` is the count that the filter left. */
const constantSums: Pass = (p) => {
  const { constants, def, sites } = siteIndex(p);
  const bounded = boundedLengths(p);
  const small = (v: V): number | undefined => {
    const c = constants.get(v);
    return typeof c === 'number' &&
      Number.isInteger(c) &&
      Math.abs(c) <= MAX_CONSTANT_TERM
      ? c
      : undefined;
  };
  const replacements = new Map<Instr, Instr[]>();
  for (const [x] of sites) {
    if (
      x.k !== 'loop' ||
      x.passes ||
      x.parallel ||
      x.window !== undefined ||
      x.exit !== undefined ||
      x.outs.length !== 1
    )
      continue;
    const add = def.get(x.body.yields[0]);
    const last = def.get(x.hi);
    if (
      add?.k !== 'op' ||
      (add.op !== 'add' && add.op !== 'add.int') ||
      p.types[add.out].shape.length > 0 ||
      !x.body.body.every((i) => i === add || i.k === 'const') ||
      !x.body.body.includes(add) ||
      !add.args.includes(x.body.params[1]) ||
      constants.get(x.lo) !== 0 ||
      last?.k !== 'op' ||
      last.op !== 'sub.int' ||
      constants.get(last.args[1]) !== 1 ||
      !bounded.has(last.args[0]) ||
      small(x.init[0]) === undefined
    )
      continue;
    const term = small(add.args[add.args[0] === x.body.params[1] ? 1 : 0]);
    if (term === undefined) continue;
    const code: Instr[] = [];
    let sum = last.args[0];
    if (term !== 1) {
      const product = fresh(p, scalarType('integer'));
      code.push({
        k: 'op',
        out: product,
        op: 'mul.int',
        args: [integer(p, term, code), sum],
      });
      sum = product;
    }
    code.push({ k: 'op', out: x.outs[0], op: add.op, args: [x.init[0], sum] });
    replacements.set(x, code);
  }
  if (replacements.size === 0) return { changed: false, resolve: (v) => v };
  return rewrite(p, (i) => replacements.get(i));
};

/** Keep both reduction orders, sharing the index and exposing their common
 *  calculations to CSE. Move across pure scalar operations and
 *  conditionals, deferring
 *  those that read the first reduction until both have finished. The
 *  second reduction must not read any of those values. */
const fuseLoops: Pass = (p, rows) => {
  let fx: ReturnType<typeof effects> | undefined;
  const pure = (i: Instr) => (fx ??= effects(p, rows)).speculatable(i);
  type Loop = Extract<Instr, { k: 'loop' }>;
  const eligible = (i: Instr): i is Loop =>
    i.k === 'loop' &&
    !i.passes &&
    !i.parallel &&
    i.exit === undefined &&
    i.window === undefined &&
    i.outs.length > 0 &&
    i.outs.every((v) => p.types[v].shape.length === 0) &&
    i.body.body.every(pure);
  // A loop that depends on no sampled input is not fused with one that does.
  const fixed = p.sampled && fixedInstructions(p, (fx ??= effects(p, rows)));
  const replacements = new Map<Instr, Instr[]>();
  const indices = new Map<V, V>();
  const walk = (r: Region) => {
    let first: Loop | undefined;
    let deferred: Instr[] = [];
    const unavailable = new Set<V>();
    const reads = (v: V) => unavailable.has(v);
    for (const i of r.body) {
      regionsOf(i).forEach(walk);
      if (eligible(i)) {
        if (
          first !== undefined &&
          first.lo === i.lo &&
          first.hi === i.hi &&
          first.outs.length + i.outs.length <= 4 &&
          fixed?.has(first) === fixed?.has(i) &&
          !readsValue(p, i, reads)
        ) {
          indices.set(i.body.params[0], first.body.params[0]);
          const loop: Loop = {
            ...first,
            outs: [...first.outs, ...i.outs],
            init: [...first.init, ...i.init],
            body: {
              params: [...first.body.params, ...i.body.params.slice(1)],
              body: [...first.body.body, ...i.body.body],
              yields: [...first.body.yields, ...i.body.yields],
            },
          };
          replacements.set(first, []);
          for (const x of deferred) replacements.set(x, []);
          replacements.set(i, [loop, ...deferred.map((x) => ({ ...x }))]);
          first = undefined;
        } else {
          first = i;
          deferred = [];
          unavailable.clear();
          i.outs.forEach((v) => unavailable.add(v));
        }
      } else if (first !== undefined && i.k !== 'const') {
        // A conditional too: `Max` of a list tests that it is not empty.
        if (
          (i.k !== 'op' && i.k !== 'if') ||
          outsOf(i).some((v) => p.types[v].shape.length !== 0) ||
          !pure(i)
        ) {
          first = undefined;
        } else if (readsValue(p, i, reads)) {
          deferred.push(i);
          outsOf(i).forEach((v) => unavailable.add(v));
        }
      }
    }
  };
  p.functions.forEach((f) => walk(f.body));
  if (replacements.size === 0) return { changed: false, resolve: (v) => v };
  let renamed = false;
  return rewrite(p, (i, { subst }) => {
    if (!renamed) {
      for (const [from, to] of indices) subst.set(from, to);
      renamed = true;
    }
    return replacements.get(i);
  });
};

/**
 * The pass `forward` (README, "Lists", where a view is a list): the list of
 * a pure `build` that one instruction reads is not made, and that read
 * computes the element it reads:
 * - `elem(b, j)` is the body of the build at `j`, where the read runs once
 *   for each run of the build (only conditionals between them), or in the
 *   one loop, build or filter between them whose index is `j` (a reduction
 *   of the list, a `Map` of it), which reads each element once;
 * - `at(b, k)` of real or integer elements, where the read runs once for
 *   each run of the build, is the body at the index of `k` where `k` is in
 *   range, as `At` reads it (an integer, from 1, from the end when
 *   negative), and elsewhere the value of `at`: NaN, in the bigint mode the
 *   pole of an absent integer (`absentNumber()`).
 * The build, unread, is then removed by `dce`. A list read twice, or by
 * another instruction (a call, a list, a yield: the result, an argument of
 * a function of the host), stays, except that each `elem` of a view of
 * another list (`isView()`) is a read of that list, at any number of reads
 * and any index.
 *
 * A build of a length that the program does not know to be below 2^32 (a
 * count known at run time, `Map(f, Range(1, n))`) refuses 2^32 elements,
 * where the loop that reads it accepts 2^32 passes. So it is read at its
 * place only where the program still refuses that length there: an `at`
 * reads the length of a `listlen` put where the build was, a loop runs to
 * that length less 1, and a build or a filter of the same length, after
 * the build in its region with only pure instructions between them,
 * refuses it itself. An `elem` outside a loop reads no length: no `listlen`
 * is put, as `dce` removes a build that no instruction reads.
 *
 * A build whose body can fail but has no effect is read at its place too,
 * where no instruction from the build to its one read has an effect
 * (`inStep()`), and that read is:
 * - an `elem` or an `at` that runs once for each run of the build (only
 *   conditionals between them): the body runs at the one index read, and
 *   at none where an `at` is out of range, as the interpreter, which reads
 *   one element of a lazy list (`Map(f, L)[k]` of a recursive `f`);
 * - an `elem` at the index of the one loop, build or filter between them
 *   (conditionals aside), which counts from 0 to at most the length of the
 *   build (`reads()`): a reducer (`Sum(Map(f, L))`), or a search, which
 *   then calls `f` up to the element that decides only.
 * The body then runs at a subset of the indices of the build, each at most
 * once, in the same order, and after the instructions of the reader before
 * it: it can only drop a failure (an index the reader does not reach: an
 * exit, a shorter count, a false condition, another index, where the
 * value read is the interpreter's, which reads no element there) or report
 * another one first (both give no value). Every other read keeps the
 * list: an `elem` at another index of a loop, a view read twice (the body
 * would run more often), and a read after an effect (the effect would run
 * before the failure).
 */
const forward = (
  p: Program,
  rows: readonly OperatorRow[],
  mode?: 'static' | 'index',
  budget?: { left: number },
  failing?: boolean
): ReturnType<Pass> => {
  const staticOnly = mode !== undefined;
  const fx = effects(p, rows);
  const bounded = boundedLengths(p);
  const index = siteIndex(p);
  const { constants, def, sites, only, between } = index;
  const total = totality(p, fx, bounded, def);
  const kept = keptLists(
    p,
    fx,
    index,
    (x, i) => total(x) || (i.k === 'region' && inRange(x, i))
  );
  /** The checks of two lengths that the value 0 `z` reads (`agree()` of
   *  `lower-lists.ts`): one, or a sum of them. */
  const checks = (z: V): (Instr & { k: 'op' })[] => {
    const d = def.get(z);
    if (d?.k !== 'op') return [];
    if (d.op === 'rows.agree') return [d];
    if (d.op !== 'add.int') return [];
    const [a, b] = d.args.map(checks);
    return a.length > 0 && b.length > 0 ? [...a, ...b] : [];
  };
  /** The lengths `m` and `n` are equal where `m` and the values `zeros` are
   *  computed: by the checks that they read. */
  const equal = (m: V, n: V, zeros: readonly V[] = []): boolean => {
    const pairs = zeros.flatMap(checks).map((c) => c.args);
    const same = new Set([m]);
    for (const v of same) {
      const d = def.get(v);
      if (d?.k === 'op' && d.op === 'listlen') same.add(d.args[0]);
      if (d?.k === 'op' && d.op === 'add.int') {
        const made = checks(d.args[1]);
        if (made.length > 0) {
          same.add(d.args[0]);
          pairs.push(...made.map((c) => c.args));
        }
      }
      // A pair can join a value that the walk has read: read it again.
      for (let grown = true; grown;) {
        grown = false;
        for (const [a, b] of pairs)
          if (same.has(a) !== same.has(b)) {
            same.add(a).add(b);
            grown = true;
          }
      }
    }
    return same.has(n);
  };
  /** The value `m` is at most `n`: `n`, the least of values one of which
   *  is `n`, a constant at most the constant `n`, or a length that a check
   *  proved equal to `n`. */
  const atMost = (m: V, n: V): boolean => {
    const d = def.get(m);
    const [a, b] = [constants.get(m), constants.get(n)];
    return (
      m === n ||
      (d?.k === 'op' && d.op === 'min.int' && d.args.includes(n)) ||
      (typeof a === 'number' && typeof b === 'number' && a <= b) ||
      equal(m, n)
    );
  };
  /** The instruction `x` of the body of the build `i` reads an element of
   *  a list at the index of the build, which is below a length at most that
   *  of the list (`atMost()`, also through a check of lengths): it cannot
   *  fail. In the bigint mode an `elem` can fail (`bigintRows()`), and the
   *  build of `L + M` reads `L` and `M` at an index below their checked
   *  length. */
  const inRange = (x: Instr, i: Instr & { k: 'region' }): boolean => {
    if (x.k !== 'op' || x.op !== 'elem') return false;
    const m = p.types[x.args[0]].shape[0];
    const n = constants.get(i.args[0]);
    return (
      x.args[1] === i.regions[0].params[0] &&
      m !== undefined &&
      (typeof m === 'number'
        ? typeof n === 'number' && n <= m
        : atMost(i.args[0], m.v))
    );
  };
  /** The read `read` of the build `i` at `site` runs once for each run of
   *  the build (an `elem` or an `at`, only conditionals between them), or
   *  is an `elem` at the index of the one loop, build or filter between
   *  them (conditionals aside), and no instruction from the build to the
   *  read has an effect: the read of a build whose body can fail (above).
   *  `reads()` checks the count of that loop. */
  const inStep = (
    i: Instr,
    site: { region: Region; around: Instr[] },
    read: Site
  ): boolean => {
    if (read.i.k !== 'op') return false;
    const path = between(read, site);
    const loops = path.filter((y) => y.k !== 'if');
    if (loops.length === 0) {
      if (read.i.op !== 'elem' && read.i.op !== 'at') return false;
    } else if (
      read.i.op !== 'elem' ||
      loops.length !== 1 ||
      repeated(loops[0])?.params[0] !== read.i.args[1]
    )
      return false;
    const { body } = site.region;
    const from = body.indexOf(i);
    const to = body.indexOf(path[0] ?? read.i);
    return (
      from >= 0 &&
      to > from &&
      body.slice(from + 1, to + 1).every((y) => fx.of(y) !== 'effectful')
    );
  };
  // Whether the read `i`, inside the instructions `between` from the region
  // of its build of `n` elements, computes each element at most once per
  // run of the build, at an index below `n`: a loop from 0 to `m - 1`, or a
  // build or a filter of `m` elements, with `m` at most `n` (`Dot` reads its
  // second list over the length of the first, which its check compares).
  const reads = (i: Instr & { k: 'op' }, between: Instr[], n: V): boolean => {
    const loops = between.filter((x) => x.k !== 'if');
    if (i.op === 'at') {
      const t = p.types[i.out];
      return (
        loops.length === 0 &&
        (t.lane === 'real' || t.lane === 'integer') &&
        t.shape.length === 0
      );
    }
    if (loops.length === 0) return true;
    const [x] = loops;
    const body = repeated(x);
    if (loops.length !== 1 || body === undefined) return false;
    const index = body.params[0];
    if (index !== i.args[1]) {
      // Reverse reads each element once, but a shorter scan must still start
      // at the end of the original list. Require the producer's exact length.
      const reversed = def.get(i.args[1]);
      const end = reversed?.k === 'op' ? def.get(reversed.args[0]) : undefined;
      const length = constants.get(n);
      const last = constants.get(x.k === 'loop' ? x.hi : n);
      const sameEnd =
        (end?.k === 'op' &&
          end.op === 'sub.int' &&
          end.args[0] === n &&
          constants.get(end.args[1]) === 1) ||
        (typeof length === 'number' && last === length - 1);
      if (
        x.k !== 'loop' ||
        !bounded.has(n) ||
        reversed?.k !== 'op' ||
        reversed.op !== 'sub.int' ||
        reversed.args[1] !== index ||
        reversed.args[0] !== x.hi ||
        !sameEnd
      )
        return false;
    }
    if (x.k !== 'loop') return x.k === 'region' && atMost(x.args[0], n);
    // The last index: `m - 1`, or a constant below the constant `n`.
    const last = def.get(x.hi);
    const [hi, top] = [constants.get(x.hi), constants.get(n)];
    return (
      !x.parallel &&
      x.window === undefined &&
      constants.get(x.lo) === 0 &&
      ((last?.k === 'op' &&
        last.op === 'sub.int' &&
        constants.get(last.args[1]) === 1 &&
        (atMost(last.args[0], n) || equal(last.args[0], n, x.init))) ||
        (typeof hi === 'number' && typeof top === 'number' && hi < top))
    );
  };
  // Where the build of a length `n` not known to be below 2^32 is read at
  // its place, the instructions put before it (a `listlen` of `n`, and the
  // last index of the loop that reads it), and the length that the read
  // reads: `undefined` where the read refuses `n` itself or reads no
  // length, and `false` where the read keeps the list.
  const guards = new Map<Instr, Instr[]>();
  const loopsGuarded = new Set<Instr>();
  // The new last index of each such loop, set once every read is planned,
  // so that `reads()` reads the loops as they were.
  const lasts = new Map<Instr & { k: 'loop' }, V>();
  // The checks of lengths that read the `listlen` of a length, set with
  // `lasts`.
  const guarded: { check: Instr & { k: 'op' }; n: V; g: V }[] = [];
  const guard = (
    i: Instr & { k: 'region' },
    site: { region: Region; around: Instr[] },
    read: Site
  ): V | undefined | false => {
    const n = i.args[0];
    const path = between(read, site);
    const x = path.find((y) => y.k !== 'if');
    if (read.i.k !== 'op') return false;
    if (read.i.op === 'elem' && x === undefined) return undefined;
    if (read.i.op === 'elem' && x?.k === 'region') {
      // A build or a filter of `n` elements refuses `n` where the build
      // did, when nothing between them can fail or has an effect.
      const { body } = site.region;
      const from = body.indexOf(i);
      const to = body.indexOf(x);
      if (x !== path[0] || from < 0 || to <= from) return false;
      if (x.args[0] === n)
        return body.slice(from + 1, to).every((y) => fx.of(y) === 'pure')
          ? undefined
          : false;
      // The length of `x` reads the check that compares `n` with another
      // length (`xs[2..n] - xs[1..n - 1]`): the check reads the `listlen`.
      const length = def.get(x.args[0]);
      const check =
        length?.k === 'op' && length.op === 'add.int'
          ? checks(length.args[1]).find(
              (c) => c.args.includes(n) && body.indexOf(c) > from
            )
          : undefined;
      if (check === undefined) return false;
      const code: Instr[] = [];
      const g = guardFor(p, n, code);
      guards.set(i, code);
      guarded.push({ check, n, g });
      return g;
    }
    if (read.i.op === 'at') {
      // A constant index that is 0 or not an integer gives NaN with no read
      // of the length, so the `listlen` would be removed: the list stays.
      const c = constants.get(read.i.args[1]);
      if (
        c !== undefined &&
        (typeof c !== 'number' || !Number.isInteger(c) || c === 0)
      )
        return false;
      const code: Instr[] = [];
      const g = guardFor(p, n, code);
      guards.set(i, code);
      return g;
    }
    // A loop to `n - 1` (`reads()`), which now runs to the length of the
    // `listlen` less 1; one such change per loop and pass.
    const last = x?.k === 'loop' ? def.get(x.hi) : undefined;
    if (
      x?.k !== 'loop' ||
      loopsGuarded.has(x) ||
      last?.k !== 'op' ||
      last.op !== 'sub.int' ||
      last.args[0] !== n
    )
      return false;
    const code: Instr[] = [];
    const g = guardFor(p, n, code);
    const hi = fresh(p, scalarType('integer'));
    code.push({
      k: 'op',
      out: hi,
      op: 'sub.int',
      args: [g, integer(p, 1, code)],
    });
    loopsGuarded.add(x);
    lasts.set(x, hi);
    guards.set(i, code);
    return g;
  };
  // The reads to rewrite, each with its build and the length it reads.
  const plan = new Map<Instr, { source: Region; n: V }>();
  const scalar = new Map<Instr, Instr & { k: 'op' }>();
  for (const [i, site] of sites) {
    if (kept(i)) continue;
    if (
      i.k === 'op' &&
      p.types[i.out].shape.length === 1 &&
      (mode === 'static' ||
        (!staticOnly &&
          ['boolean', 'real', 'integer'].includes(p.types[i.out].lane))) &&
      threads(rows, i.op) &&
      fx.speculatable(i) &&
      i.args.every((v) => p.types[v].shape.length <= 1)
    ) {
      const n = p.types[i.out].shape[0];
      const readers = only(i.out);
      const read = readers?.[0];
      if (
        readers?.length !== 1 ||
        read?.i.k !== 'op' ||
        (read.i.op !== 'elem' && (staticOnly || read.i.op !== 'at')) ||
        read.i.args[0] !== i.out
      )
        continue;
      if (mode === 'static') {
        if (typeof n === 'number' && n > 0) scalar.set(read.i, i);
        continue;
      }
      // A single-use list can compute its operation at the indexed read.
      // CSE shares a common input read across successive conditions, so
      // the next round can forward its build without duplicating work.
      if (typeof n === 'number' || !bounded.has(n.v)) continue;
      if (p.types[read.i.out].lane !== p.types[i.out].lane) continue;
      const loops = between(read, site).filter((x) => x.k !== 'if');
      if (read.i.op === 'at') {
        if (!loops.length && ['real', 'integer'].includes(p.types[i.out].lane))
          scalar.set(read.i, i);
        continue;
      }
      const [build] = loops;
      if (
        loops.length === 1 &&
        ((build.k === 'loop' && reads(read.i, loops, n.v)) ||
          (build.k === 'region' &&
            build.op === 'build' &&
            build.args[0] === n.v &&
            build.regions[0].params[0] === read.i.args[1]))
      )
        scalar.set(read.i, i);
    }
    const safe = (x: Instr) => total(x) || (i.k === 'region' && inRange(x, i));
    // A body that can fail, with no effect (above).
    const failable = !staticOnly;
    if (
      !forwardable((x) => safe(x) || (failable && fx.of(x) !== 'effectful'), i)
    )
      continue;
    const fails = failable && !forwardable(safe, i);
    if (staticOnly && !bounded.has(i.args[0])) continue;
    const readers = only(i.outs[0]) ?? [];
    const [read] = readers;
    // A view read several times: each read is one read of the other list.
    // A returned function can run after the caller has mutated that
    // other list. Its capture must keep the original snapshot.
    if (
      !fails &&
      !staticOnly &&
      readers.length > 1 &&
      bounded.has(i.args[0]) &&
      isView(i.regions[0]) &&
      readers.every(
        (s) =>
          s.i.k === 'op' &&
          s.i.op === 'elem' &&
          s.i.args[0] === i.outs[0] &&
          !between(s, site).some(
            (x) =>
              (x.k === 'loop' && x.parallel) ||
              (x.k === 'region' &&
                (x.op === 'parallel.build' || x.op === 'callable'))
          )
      )
    ) {
      for (const s of readers)
        plan.set(s.i, { source: i.regions[0], n: i.args[0] });
      continue;
    }
    if (
      read === undefined ||
      read.i.k !== 'op' ||
      (read.i.op !== 'elem' && read.i.op !== 'at') ||
      (mode === 'index' && read.i.op !== 'at') ||
      (mode === 'static' && read.i.op !== 'elem') ||
      read.i.args[0] !== i.outs[0] ||
      readers.length !== 1 ||
      !reads(read.i, between(read, site), i.args[0]) ||
      (fails && !inStep(i, site, read))
    )
      continue;
    if (mode === 'index') {
      const n = constants.get(i.args[0]);
      const k = constants.get(read.i.args[1]);
      if (
        typeof n !== 'number' ||
        n <= 0 ||
        (k !== undefined && elementIndex(n, k) === undefined)
      )
        continue;
    }
    const n = bounded.has(i.args[0]) ? i.args[0] : guard(i, site, read);
    if (n !== false)
      plan.set(read.i, { source: i.regions[0], n: n ?? i.args[0] });
  }
  for (const [x, hi] of lasts) x.hi = hi;
  for (const { check, n, g } of guarded)
    check.args = check.args.map((v) => (v === n ? g : v));
  if (plan.size === 0 && scalar.size === 0)
    return budget && budget.left > 0 && p.functions.length > 1
      ? forwardViews(p, fx, total, index, budget)
      : { changed: false, resolve: (v) => v };
  const done = new Set<Instr>();
  return rewrite(p, (i, { subst }) => {
    const code = guards.get(i);
    if (code !== undefined && !done.has(i)) {
      done.add(i);
      return [...code, i];
    }
    const op = scalar.get(i);
    if (op !== undefined && i.k === 'op') {
      const element = (j: V, y: V) => {
        const body: Instr[] = [];
        const args = op.args.map((v) => {
          if (p.types[v].shape.length === 0) return v;
          const elem = fresh(p, elementType(p.types[v]));
          body.push({ k: 'op', out: elem, op: 'elem', args: [v, j] });
          return elem;
        });
        body.push({ k: 'op', out: y, op: op.op, args });
        return { body, y };
      };
      const n = p.types[op.out].shape[0];
      const k = i.args[1];
      if (i.op === 'at' && typeof n !== 'number')
        return atElement(
          p,
          i.out,
          n.v,
          k,
          constants.get(k),
          (j) => element(j, fresh(p, p.types[i.out])),
          failing
        );
      return element(k, i.out).body;
    }
    const planned = plan.get(i);
    if (planned === undefined || i.k !== 'op') return undefined;
    const r = planned.source;
    const index = i.args[1];
    if (i.op === 'elem') {
      const { body, y } = copyBody(p, r, index);
      subst.set(i.out, y);
      return body;
    }
    return atElement(
      p,
      i.out,
      planned.n,
      index,
      constants.get(index),
      (j) => copyBody(p, r, j),
      failing
    );
  });
};

/** The `listlen` of the length `n` of a list that is not built, appended
 *  to `out`: `n`, and it refuses 2^32 or more as a build of `n` elements
 *  does (`boundedLengths()`). */
function guardFor(p: Program, n: V, out: Instr[]): V {
  const g = fresh(p, scalarType('integer'));
  out.push({ k: 'op', out: g, op: 'listlen', args: [n] });
  return g;
}

/** The index from 0 of `k`, an index from 1 or from the end when negative
 *  (the constant `c`, when it is one), in a list of the length `n`, and
 *  whether it is in range, appended to `code`: `undefined` for a constant
 *  that is in range of no list. */
function indexIn(
  p: Program,
  n: V,
  k: V,
  c: Constant | undefined,
  code: Instr[]
): { j: V; ok: V } | undefined {
  const op = (o: string, args: V[], lane: 'boolean' | 'integer'): V => {
    const v = fresh(p, scalarType(lane));
    code.push({ k: 'op', out: v, op: o, args });
    return v;
  };
  if (c !== undefined) {
    if (typeof c !== 'number' || !Number.isInteger(c) || c === 0)
      return undefined;
    if (c > 0) {
      const j = integer(p, c - 1, code);
      return { j, ok: op('lt', [j, n], 'boolean') };
    }
    const j = op('sub.int', [n, integer(p, -c, code)], 'integer');
    return { j, ok: op('le', [integer(p, 0, code), j], 'boolean') };
  }
  // A real index is read where it is an integer (`At(L, 1.5)` is NaN).
  let whole: V | undefined;
  let m = k;
  if (p.types[k].lane !== 'integer') {
    m = op('floor', [k], 'integer');
    whole = op('eq', [k, m], 'boolean');
  }
  const zero = integer(p, 0, code);
  const one = integer(p, 1, code);
  const positive = op('lt', [zero, m], 'boolean');
  const [down, back] = [
    fresh(p, scalarType('integer')),
    fresh(p, scalarType('integer')),
  ];
  const j = fresh(p, scalarType('integer'));
  code.push({
    k: 'if',
    outs: [j],
    cond: positive,
    then: {
      params: [],
      body: [{ k: 'op', out: down, op: 'sub.int', args: [m, one] }],
      yields: [down],
    },
    else: {
      params: [],
      body: [{ k: 'op', out: back, op: 'add.int', args: [n, m] }],
      yields: [back],
    },
  });
  const within = op(
    'and',
    [op('le', [zero, j], 'boolean'), op('lt', [j, n], 'boolean')],
    'boolean'
  );
  return {
    j,
    ok: whole === undefined ? within : op('and', [whole, within], 'boolean'),
  };
}

/** The instructions that give `out` the value of `At` of a list of real
 *  numbers or of integers of the length `n` at the index `k` (the constant
 *  `c`, when it is one): `element(j)` at its index from 0 `j` where it is
 *  in range, and NaN elsewhere, as `_at` of the runtime; with `pole` (the
 *  bigint mode), of integers, the pole of an absent integer
 *  (`absentNumber()`), as `_SYS.bat`. */
function atElement(
  p: Program,
  out: V,
  n: V,
  k: V,
  c: Constant | undefined,
  element: (j: V) => { body: Instr[]; y: V },
  pole = false
): Instr[] {
  const code: Instr[] = [];
  const lane = p.types[out].lane === 'integer' ? 'integer' : 'real';
  const nan = (v: V): Instr => absentNumber(lane, v, pole);
  const read = indexIn(p, n, k, c, code);
  if (read === undefined) return [nan(out)];
  const { body, y } = element(read.j);
  const none = fresh(p, scalarType(lane));
  code.push({
    k: 'if',
    outs: [out],
    cond: read.ok,
    then: { params: [], body, yields: [y] },
    else: { params: [], body: [nan(none)], yields: [none] },
  });
  return code;
}

/** The value `v` of `At` of a list of numbers of the lane `lane` at an index
 *  out of range: NaN, and in the bigint mode (`pole`) the pole of an absent
 *  integer (`absent.int`), which throws where it is evaluated. */
function absentNumber(lane: 'integer' | 'real', v: V, pole: boolean): Instr {
  return pole && lane === 'integer'
    ? { k: 'op', out: v, op: 'absent.int', args: [] }
    : { k: 'const', out: v, value: { lane, value: NaN } };
}

/** The operations that read a value of the lane `rows` by its number of
 *  rows, a length of a row or an element. */
const ROW_READS = new Set([
  'rows.count',
  'rows.len',
  'rows.row',
  'rows.rowlen',
  'rows.rowlen.nan',
  'rows.get',
  'rows.get.int',
]);

/**
 * A `rows.build` whose rows have one length known before it (the product of
 * two matrices) and that only `ROW_READS` and `rows.matrix` read is a
 * `build` of rank 2: its count, the length of a row and the index of a row
 * are arithmetic on the two lengths, and an element is an `elem` of a row.
 * `forward` can then compute the elements read where they are read, so that
 * `Trace(Dot(A, B))` makes no matrix.
 */
const matrixRows = (p: Program, pole: boolean): ReturnType<Pass> => {
  const { constants, def, sites, only } = siteIndex(p);
  const replaced = new Map<Instr, () => Instr[]>();
  // The value that replaces each read that needs no instruction.
  const alias = new Map<V, V>();
  for (const [g] of sites) {
    if (g.k !== 'region' || g.op !== 'rows.build') continue;
    const [n] = g.args;
    const [row] = g.regions[0].yields;
    const t = p.types[row];
    const readers = only(g.outs[0]);
    if (
      readers === undefined ||
      t.shape.length !== 1 ||
      (t.lane !== 'real' && t.lane !== 'integer')
    )
      continue;
    const w = t.shape[0];
    // The length of a row is a value that the body does not compute.
    if (typeof w !== 'number') {
      const d = def.get(w.v);
      if (
        w.v === g.regions[0].params[0] ||
        (d !== undefined &&
          g.regions[0].body.some((x) => some(x, (y) => y === d)))
      )
        continue;
    }
    const shape = [{ v: n }, w];
    if (
      !readers.every(({ i }) =>
        i.k === 'region'
          ? (i.op === 'rows.matrix' || i.op === 'rows.matrix.int') &&
            sameShape(p.types[i.outs[0]].shape, shape) &&
            p.types[i.outs[0]].lane === t.lane
          : i.k === 'op' &&
            ROW_READS.has(i.op) &&
            (!i.op.startsWith('rows.get') || p.types[i.out].lane === t.lane)
      )
    )
      continue;
    const matrix = fresh(p, { ...t, shape });
    replaced.set(g, () => [{ ...g, op: 'build', outs: [matrix] }]);
    for (const { i } of readers)
      replaced.set(i, () => {
        if (i.k !== 'op') {
          alias.set(outsOf(i)[0], matrix);
          return [];
        }
        const code: Instr[] = [];
        const width = () => (typeof w === 'number' ? integer(p, w, code) : w.v);
        if (i.op === 'rows.count' || i.op === 'rows.len') {
          alias.set(i.out, i.op === 'rows.count' ? n : width());
          return code;
        }
        if (i.op.startsWith('rows.get')) {
          const r = fresh(p, elementType(p.types[matrix]));
          return [
            { k: 'op', out: r, op: 'elem', args: [matrix, i.args[1]] },
            { k: 'op', out: i.out, op: 'elem', args: [r, i.args[2]] },
          ];
        }
        // `other`: the value out of range, and with none the absent
        // integer (NaN; in the bigint mode its pole).
        const choose = (cond: V, yes: V, other?: number) => {
          const no = fresh(p, scalarType('integer'));
          const absent: Instr =
            other === undefined
              ? absentNumber('integer', no, pole)
              : {
                  k: 'const',
                  out: no,
                  value: { lane: 'integer', value: other },
                };
          code.push({
            k: 'if',
            outs: [i.out],
            cond,
            then: { params: [], body: [], yields: [yes] },
            else: { params: [], body: [absent], yields: [no] },
          });
          return code;
        };
        // The index of the row from 0, and -1 out of range.
        if (i.op === 'rows.row') {
          const read = indexIn(p, n, i.args[1], constants.get(i.args[1]), code);
          if (read !== undefined) return choose(read.ok, read.j, -1);
          alias.set(i.out, integer(p, -1, code));
          return code;
        }
        const within = fresh(p, scalarType('boolean'));
        const m = width();
        code.push({
          k: 'op',
          out: within,
          op: 'le',
          args: [integer(p, 0, code), i.args[1]],
        });
        return choose(within, m, i.op === 'rows.rowlen' ? 0 : undefined);
      });
  }
  if (replaced.size === 0) return { changed: false, resolve: (v) => v };
  return rewrite(p, (i, { subst }) => {
    const out = replaced.get(i)?.();
    if (out === undefined) return undefined;
    for (const [from, to] of alias) subst.set(from, to);
    alias.clear();
    return out;
  });
};

/** A constant of the type `t`, for an arm whose value is not read:
 *  `undefined` for a list and for a lane that has none. */
function absentConstant(t: IRType): Literal | undefined {
  if (t.shape.length > 0) return undefined;
  switch (t.lane) {
    case 'real':
      return { lane: 'real', value: NaN };
    case 'integer':
      return { lane: 'integer', value: 0 };
    case 'boolean':
      return { lane: 'boolean', value: false };
    case 'complex':
      return { lane: 'complex', value: { re: NaN, im: NaN } };
    case 'string':
      return { lane: 'string', value: '' };
    default:
      return undefined;
  }
}

/**
 * The second half of `forward`: a `filter` of a pure body whose list is
 * not needed is a loop over its source, with no list:
 * - a list that no instruction reads, and a count read only as equal to
 *   the length of the source (`All`), is a loop that stops at the first
 *   element that is not kept;
 * - a list that no instruction reads, and a count read otherwise
 *   (`Length`), is a loop that counts the elements kept;
 * - a list read once, by `at` of the index 1 of a real or an integer
 *   element or by the `elem` at 0 (`First`, `Find`), where the read runs
 *   once for each run of the filter (only conditionals between them), or
 *   not read (`Any`), and a count read only by `0 < count`, is a loop that
 *   stops at the first element kept: whether there is one, and its value
 *   (where there is none the value of `at`: NaN, in the bigint mode the
 *   pole of an absent integer, where the read was);
 * - where that `elem` at 0 reads an index that the filter keeps, and each
 *   read of that index reads an element of a list that the body reads at
 *   its index (`Find`), the loop carries that element and not the index
 *   (`elementsFound()`): the list is then read once, in the loop, and a
 *   `Map` or a `Filter` that makes it is read at its place;
 * - a list read once by `at` of the index -1 (`Last`) is that loop from the
 *   last index down: the body runs in another order, and not before the
 *   element read;
 * - a list read once by `at` of another integer index (`Filter(L, f)[3]`),
 *   a constant or an integer known at run time, is that loop with a count
 *   of the elements kept, which stops at the one of that rank; a negative
 *   index runs it from the last index down, and the index 0, known at run
 *   time, is the rank of no element. An index computed after the filter
 *   (`Filter(L, f)[k + 1]`) puts the loop where the read is, when no
 *   instruction between them has an effect. No instruction reads the
 *   count: the loop does not tell whether an element is kept;
 * - a list that one loop after it in its region reduces (from 0 to the
 *   count less 1, reading the element at its index and nothing else at
 *   that index, of a body with no effect that does not read the count:
 *   `Sum`, `Mean`, `Max`) is that loop over the source, whose body runs
 *   where an element is kept, and which counts them; nothing between the
 *   two reads the list or the count. The body of that loop can fail (a
 *   library predicate, a call): it runs at the elements kept, in their
 *   order. A loop that stops (a search in the list of the filter,
 *   made by the rules above: `Any` of a `Filter`) is taken too, where the
 *   count is read only as its last index: it does not count;
 * - a list that one build of the same count after it in its region reads,
 *   at its index and nothing else at that index (`Map` of a `Filter`), is
 *   the list of that build: the filter stores the element of the build
 *   where an element is kept (`imageFilter()`).
 * A `filter.prefix` (`TakeWhile`), which stops at the first element that
 * it does not keep, is taken where its count is read (the first two
 * rules), where one loop reduces its list and where one build reads it
 * (the last two): its loop carries one more value, a flag that the first
 * element not kept sets, and that flag is its exit (`stopping()`). A loop
 * has one exit, so a search in its list keeps the list, and so does a read
 * of one element: the list is made up to the first element not kept only.
 * Each of these loops runs a body that can fail, with no effect, too. A
 * loop that stops runs it in the same order up to the element that decides,
 * where the interpreter stops, so it can only drop a failure after that
 * element (`Find` by a recursive predicate); one from the end can also
 * report a failure at an element after the one read, where the code with
 * no pass fails too (the interpreter, which does not keep that element,
 * gives a value there). A count
 * and a reduction run it as many times and in the same order. The static
 * pass (a shader) takes a body that cannot fail only.
 * A loop over the source has as many passes as the filter; one that stops
 * has the guard of a loop with an exit (`print-js.ts`). The length of the
 * source, where it is not known to be below 2^32, is a `listlen` where the
 * filter was (`bounds`), or where the read is for a loop put there.
 */
const filters = (
  p: Program,
  rows: readonly OperatorRow[],
  staticOnly = false,
  failing = false
): ReturnType<Pass> => {
  const fx = effects(p, rows);
  const bounded = boundedLengths(p);
  const index = siteIndex(p);
  const { uses, def, constants, readers, sites, only, between } = index;
  const total = totality(p, fx, bounded, def);
  const kept = keptLists(p, fx, index, total);
  /** `x` or an instruction of its regions reads `v`, yields it, or has a
   *  value whose type names it as a length. */
  const mentions = (x: Instr, v: V): boolean =>
    readsValue(p, x, (a) => a === v);
  const op = (i: Instr, name: string): i is Instr & { k: 'op' } =>
    i.k === 'op' && i.op === name;
  // The instructions that replace an instruction (none: it is removed), and
  // the value that replaces the value of a read.
  const replaced = new Map<Instr, Instr[]>();
  const renamed = new Map<Instr, V>();
  /** `0`, `1`, and the index `n - 1` of the last element of `n`. A
   *  length `n` not known to be below 2^32 is read through a `listlen`,
   *  appended to `at`, where the filter was: the loop refuses what the
   *  filter refused (`guardFor()`). */
  const bounds = (n: V, out: Instr[], at = out) => {
    const m = bounded.has(n) ? n : guardFor(p, n, at);
    const zero = integer(p, 0, out);
    const one = integer(p, 1, out);
    const hi = fresh(p, scalarType('integer'));
    out.push({ k: 'op', out: hi, op: 'sub.int', args: [m, one] });
    return { zero, one, hi };
  };
  /** The filter `x` stores the elements of the build `b` of its count, whose
   *  `read` reads the list of `x` at the index of `b`. The filter stays at
   *  its place: an instruction between the two that the body of `b` reads (a
   *  factor that `invariants` moved out of it) goes before the filter, so it
   *  is pure and reads neither the list nor the count. */
  const imageFilter = (
    x: Instr & { k: 'region' },
    region: Region,
    b: Instr & { k: 'region' },
    read: Instr & { k: 'op' }
  ) => {
    const [count, list] = x.outs;
    const [body] = x.regions;
    const [keep, value] = body.yields;
    const [image] = b.regions;
    const [from, to] = [region.body.indexOf(x), region.body.indexOf(b)];
    if (
      from < 0 ||
      to < from ||
      b.args[0] !== count ||
      !forwardable(total, b) ||
      read.args[1] !== image.params[0] ||
      uses.get(image.params[0]) !== 1 ||
      image.body.some((y) => mentions(y, count)) ||
      image.yields.includes(count)
    )
      return;
    // The instructions between the two that the body of `b` needs.
    const needed = new Set<V>();
    const need = (y: Instr) => {
      argsOf(y).forEach((v) => needed.add(v));
      outsOf(y).forEach((v) =>
        lengthValues(p.types[v]).forEach((n) => needed.add(n))
      );
      regionsOf(y).forEach((r) => {
        r.body.forEach(need);
        r.yields.forEach((v) => needed.add(v));
      });
    };
    need(b);
    const moved: Instr[] = [];
    for (let k = to - 1; k > from; k--) {
      const y = region.body[k];
      if (!outsOf(y).some((v) => needed.has(v))) continue;
      if (
        !fx.speculatable(y) ||
        mentions(y, count) ||
        mentions(y, list) ||
        some(y, (z) => replaced.has(z) || renamed.has(z))
      )
        return;
      need(y);
      moved.unshift(y);
    }
    // The element is computed only where it is kept: in an arm, whose other
    // value the filter does not store. A list or a record has no constant,
    // so it is written in the body, where the printer makes it at its one
    // use, the store: not for a body that repeats, branches or calls.
    const t = p.types[image.yields[0]];
    const none = absentConstant(t);
    if (
      none === undefined &&
      !image.body.every((y) => y.k !== 'call' && regionsOf(y).length === 0)
    )
      return;
    let y = image.yields[0];
    let code = image.body;
    if (none !== undefined) {
      const other = fresh(p, t);
      y = fresh(p, t);
      code = [
        {
          k: 'if',
          outs: [y],
          cond: keep,
          then: { params: [], body: image.body, yields: image.yields },
          else: {
            params: [],
            body: [{ k: 'const', out: other, value: none }],
            yields: [other],
          },
        },
      ];
    }
    moved.forEach((z) => replaced.set(z, []));
    replaced.set(b, []);
    replaced.set(x, [
      ...moved.map((z) => ({ ...z })),
      {
        ...x,
        outs: [count, b.outs[0]],
        regions: [
          {
            params: body.params,
            body: [...body.body, ...code],
            yields: [keep, y],
          },
        ],
      },
    ]);
    renamed.set(read, value);
  };
  /** The loop `loop` over the source of a filter that stops, whose body
   *  ends with the body of the filter: it carries one more value, the
   *  flag that the first element not kept (`keep` is false) sets, and no
   *  pass runs after it. The constant of its start goes in `out`. */
  const stopping = (loop: Instr & { k: 'loop' }, keep: V, out: Instr[]) => {
    const flag = () => fresh(p, scalarType('boolean'));
    const [no, stopped, done, stop] = [flag(), flag(), flag(), flag()];
    out.push({ k: 'const', out: no, value: { lane: 'boolean', value: false } });
    loop.exit = loop.outs.length;
    loop.outs.push(stopped);
    loop.init.push(no);
    loop.body.params.push(done);
    loop.body.body.push({ k: 'op', out: stop, op: 'not', args: [keep] });
    // A new array: the yields of a reduction are the results of its `if`.
    loop.body.yields = [...loop.body.yields, stop];
  };
  for (const [x, site] of sites) {
    const { region } = site;
    if (
      x.k !== 'region' ||
      (x.op !== 'filter' && x.op !== 'filter.prefix') ||
      x.outs.length !== 2 ||
      kept(x)
    )
      continue;
    // A filter that stops at the first element that it does not keep
    // (`TakeWhile`): its loop has an exit, a carried flag that the element
    // not kept sets.
    const prefix = x.op === 'filter.prefix';
    if (prefix && staticOnly) continue;
    const [body] = x.regions;
    // A body that can fail and has no effect: a search runs it at its
    // place, in the same order, up to the element that decides, where the
    // interpreter stops too. The count of its elements runs it as many
    // times and in the same order, and so does a reduction that only pure
    // instructions follow.
    const whole = body.body.every(total);
    if (
      x.regions.length !== 1 ||
      body.params.length !== 1 ||
      body.yields.length !== 2 ||
      (!whole && !body.body.every((y) => fx.of(y) !== 'effectful'))
    )
      continue;
    const [count, list] = x.outs;
    const [n] = x.args;
    const length = constants.get(n);
    if (staticOnly && (typeof length !== 'number' || !bounded.has(n))) continue;
    const [keep, value] = body.yields;
    // A yield of the count reads it as a value (`Length` as the result).
    const counts = readers.get(count) ?? [];
    const yielded = counts.length < (uses.get(count) ?? 0);
    const lists = only(list);
    if (lists === undefined) continue;
    const out: Instr[] = [];
    const t = p.types[value];
    // The first element kept.
    const positive = (s: Site) =>
      op(s.i, 'lt') &&
      s.i.args[1] === count &&
      constants.get(s.i.args[0]) === 0;
    const [read] = lists;
    const once =
      lists.length === 1 &&
      between(read, site).every((y) => y.k === 'if') &&
      t.shape.length === 0;
    const number = t.lane === 'real' || t.lane === 'integer';
    // The position of the one element read by `at`, from 1, from the end
    // when negative (`First`, `Last`, `Filter(L, f)[3]`): a constant
    // `nth`, or an integer known at run time (`moving`).
    const position =
      once && op(read.i, 'at') && number ? read.i.args[1] : undefined;
    const fixed = position === undefined ? undefined : constants.get(position);
    const nth =
      typeof fixed === 'number' && Number.isInteger(fixed) && fixed !== 0
        ? fixed
        : undefined;
    /** The value `v`, which the read of the list reads, is defined where
     *  the filter is: a parameter, or an instruction before the filter in
     *  its region or in a region around it (`filter(L, f)[k + 1]` computes
     *  its index after the filter). */
    const visible = (v: V): boolean => {
      const d = def.get(v);
      if (d === undefined) return true;
      const at = sites.get(d);
      return (
        at !== undefined &&
        at.around.length <= site.around.length &&
        at.around.every((y, k) => y === site.around[k]) &&
        (at.region !== region ||
          region.body.indexOf(d) < region.body.indexOf(x))
      );
    };
    // An index computed after the filter: the loop is put where the read
    // is, when no instruction from the filter to the read has an effect
    // (the body would run after it).
    const late =
      position !== undefined &&
      fixed === undefined &&
      !visible(position) &&
      region.body
        .slice(
          region.body.indexOf(x) + 1,
          region.body.indexOf(between(read, site)[0] ?? read.i) + 1
        )
        .every((y) => fx.of(y) !== 'effectful');
    const moving =
      position !== undefined &&
      fixed === undefined &&
      p.types[position].lane === 'integer' &&
      p.types[position].shape.length === 0 &&
      (late || visible(position));
    // A position other than the first and the last: the loop counts the
    // elements kept, and stops where the one of that rank is found, which
    // is not where the count is above 0. A count that is read keeps the
    // list.
    const ranked = moving || (nth !== undefined && Math.abs(nth) > 1);
    const first =
      lists.length === 0 ||
      (nth !== undefined && nth > 0) ||
      moving ||
      (once &&
        op(read.i, 'elem') &&
        ['real', 'integer', 'boolean'].includes(t.lane) &&
        constants.get(read.i.args[1]) === 0);
    // An element counted from the end (`Last` of a `Filter`): the loop runs
    // from the last index down. The body runs in another order, and not at
    // the elements before the one read, so it can only drop a failure or
    // report another one first: the interpreter does not keep an element at
    // which the predicate has no value.
    const back = nth !== undefined && nth < 0;
    // `Find`: the filter keeps the index, and each read of the index kept
    // reads an element of a list that the body reads at its index. The loop
    // carries that element, so the list is read once, in the loop (`forward`
    // then reads a `Map` at its place). Each such read is in the arm of a
    // test that there is an element kept: the element carried where there
    // is none is not the one of the index 0.
    const elementsFound = (): Map<Instr, V> | undefined => {
      if (
        read === undefined ||
        !once ||
        !op(read.i, 'elem') ||
        value !== body.params[0] ||
        constants.get(read.i.args[1]) !== 0
      )
        return undefined;
      const users = only(read.i.out);
      if (users === undefined || users.length === 0) return undefined;
      const elements = new Map<Instr, V>();
      for (const s of users) {
        const r = s.i;
        if (
          !op(r, 'elem') ||
          r.args[1] !== read.i.out ||
          r.args[0] === r.args[1]
        )
          return undefined;
        const e = body.body.find(
          (y) =>
            op(y, 'elem') &&
            y.args[0] === r.args[0] &&
            y.args[1] === body.params[0]
        );
        const u = p.types[r.out];
        const path = between(s, site);
        if (
          e === undefined ||
          u.shape.length > 0 ||
          !['real', 'integer', 'boolean'].includes(u.lane) ||
          !path.some(
            (y, k) =>
              y.k === 'if' &&
              counts.some((c) => outsOf(c.i)[0] === y.cond) &&
              y.then.body.includes(path[k + 1] ?? r)
          )
        )
          return undefined;
        elements.set(r, outsOf(e)[0]);
      }
      return elements;
    };
    // `All`: the count is read only as equal to the length of the source,
    // and the list is not read. The loop stops at the first element that
    // is not kept, as the interpreter does.
    const every = (s: Site) =>
      op(s.i, 'eq') &&
      s.i.args.includes(count) &&
      s.i.args.some(
        (v) =>
          v !== count &&
          (v === n ||
            (typeof length === 'number' && constants.get(v) === length))
      );
    if (
      !staticOnly &&
      lists.length === 0 &&
      !yielded &&
      counts.length > 0 &&
      counts.every(every)
    ) {
      const { zero, hi } = bounds(n, out);
      const no = fresh(p, scalarType('boolean'));
      out.push({
        k: 'const',
        out: no,
        value: { lane: 'boolean', value: false },
      });
      const [done, failed, stop] = [
        fresh(p, scalarType('boolean')),
        fresh(p, scalarType('boolean')),
        fresh(p, scalarType('boolean')),
      ];
      out.push({
        k: 'loop',
        outs: [failed],
        lo: zero,
        hi,
        init: [no],
        exit: 0,
        body: {
          params: [body.params[0], done],
          body: [...body.body, { k: 'op', out: stop, op: 'not', args: [keep] }],
          yields: [stop],
        },
      });
      replaced.set(x, out);
      for (const s of counts)
        replaced.set(s.i, [
          { k: 'op', out: outsOf(s.i)[0], op: 'not', args: [failed] },
        ]);
      continue;
    }
    if (
      !staticOnly &&
      !prefix &&
      (first || back) &&
      !yielded &&
      counts.every(positive) &&
      counts.length + lists.length > 0 &&
      (!ranked || counts.length === 0)
    ) {
      const { zero, hi } = bounds(n, out);
      const no = fresh(p, scalarType('boolean'));
      out.push({
        k: 'const',
        out: no,
        value: { lane: 'boolean', value: false },
      });
      const [done, found] = [
        fresh(p, scalarType('boolean')),
        fresh(p, scalarType('boolean')),
      ];
      const loop: Instr & { k: 'loop' } = {
        k: 'loop',
        outs: [found],
        lo: zero,
        hi,
        init: [no],
        exit: 0,
        body: {
          params: [body.params[0], done],
          body: body.body,
          yields: [keep],
        },
      };
      const elements = elementsFound();
      /** A constant of the type `u` that the loop carries from its start:
       *  the value where no element is kept. */
      const blank = (u: IRType, nan: boolean): V => {
        const v = fresh(p, u);
        out.push({
          k: 'const',
          out: v,
          value:
            u.lane === 'boolean'
              ? { lane: 'boolean', value: false }
              : u.lane === 'integer'
                ? { lane: 'integer', value: nan ? NaN : 0 }
                : { lane: 'real', value: NaN },
        });
        return v;
      };
      if (elements !== undefined && read !== undefined) {
        // One carried value for each element read.
        const carried = new Map<V, V>();
        const picks: Instr[] = [];
        for (const [r, e] of elements) {
          let element = carried.get(e);
          if (element === undefined) {
            const u = p.types[e];
            const [held, next] = [fresh(p, u), fresh(p, u)];
            element = fresh(p, u);
            carried.set(e, element);
            loop.outs.push(element);
            loop.init.push(blank(u, false));
            loop.body.params.push(held);
            picks.push({
              k: 'if',
              outs: [next],
              cond: keep,
              then: { params: [], body: [], yields: [e] },
              else: { params: [], body: [], yields: [held] },
            });
            loop.body.yields.push(next);
          }
          renamed.set(r, element);
        }
        loop.body.body = [...body.body, ...picks];
        replaced.set(read.i, []);
      } else if (read !== undefined && position !== undefined && ranked) {
        // The element kept of a position other than the first and the
        // last: the loop counts the elements kept and stops at that one. A
        // position known at run time gives the direction, from the end
        // when it is negative, and the rank; the position 0 is the rank
        // of no element, as `at` reads none there.
        const absent = t.lane === 'integer';
        const none = blank(t, absent && !failing);
        const one = integer(p, 1, out);
        const integerType = scalarType('integer');
        const [c, more, kept, last, hit] = [
          fresh(p, integerType),
          fresh(p, integerType),
          fresh(p, integerType),
          fresh(p, integerType),
          fresh(p, scalarType('boolean')),
        ];
        const index = fresh(p, integerType);
        let rank: V;
        // The index of the filter, from the index of the loop.
        const place: Instr[] = [];
        const reversed = (): Instr => ({
          k: 'op',
          out: moving ? fresh(p, integerType) : body.params[0],
          op: 'sub.int',
          args: [hi, index],
        });
        if (moving) {
          const forwards = fresh(p, scalarType('boolean'));
          const negated = fresh(p, integerType);
          rank = fresh(p, integerType);
          out.push(
            { k: 'op', out: forwards, op: 'lt', args: [zero, position] },
            {
              k: 'if',
              outs: [rank],
              cond: forwards,
              then: { params: [], body: [], yields: [position] },
              else: {
                params: [],
                body: [
                  { k: 'op', out: negated, op: 'neg.int', args: [position] },
                ],
                yields: [negated],
              },
            }
          );
          const from = reversed();
          place.push({
            k: 'if',
            outs: [body.params[0]],
            cond: forwards,
            then: { params: [], body: [], yields: [index] },
            else: { params: [], body: [from], yields: outsOf(from) },
          });
        } else {
          rank = integer(p, Math.abs(nth!), out);
          if (back) place.push(reversed());
        }
        // The value of the read: of the loop itself where the loop is put
        // at the read (`late`) and no pole follows it.
        const [held, next] = [fresh(p, t), fresh(p, t)];
        const element =
          late && !(absent && failing) ? outsOf(read.i)[0] : fresh(p, t);
        const reached = fresh(p, scalarType('boolean'));
        loop.outs.push(element, last);
        loop.init.push(none, zero);
        loop.body.params.push(held, c);
        if (place.length > 0) loop.body.params[0] = index;
        loop.body.body = [
          ...place,
          ...body.body,
          {
            k: 'if',
            outs: [kept],
            cond: keep,
            then: {
              params: [],
              body: [{ k: 'op', out: more, op: 'add.int', args: [c, one] }],
              yields: [more],
            },
            else: { params: [], body: [], yields: [c] },
          },
          { k: 'op', out: reached, op: 'eq', args: [kept, rank] },
          { k: 'op', out: hit, op: 'and', args: [keep, reached] },
          {
            k: 'if',
            outs: [next],
            cond: hit,
            then: { params: [], body: [], yields: [value] },
            else: { params: [], body: [], yields: [held] },
          },
        ];
        loop.body.yields = [hit, next, kept];
        const after: Instr[] = [];
        if (absent && failing) {
          const pole = fresh(p, t);
          after.push({
            k: 'if',
            outs: outsOf(read.i),
            cond: found,
            then: { params: [], body: [], yields: [element] },
            else: {
              params: [],
              body: [absentNumber('integer', pole, true)],
              yields: [pole],
            },
          });
        }
        if (late) {
          replaced.set(x, []);
          replaced.set(read.i, [...out, loop, ...after]);
          continue;
        }
        if (after.length > 0) replaced.set(read.i, after);
        else renamed.set(read.i, element);
      } else if (read !== undefined) {
        // The element kept, carried from the pass that keeps it. Where
        // there is none, `at` gives NaN, which the loop carries from its
        // start; in the bigint mode the pole of an absent integer, where
        // the read was.
        const none = fresh(p, t);
        const absent = op(read.i, 'at') && t.lane === 'integer';
        out.push({
          k: 'const',
          out: none,
          value:
            t.lane === 'boolean'
              ? { lane: 'boolean', value: false }
              : t.lane === 'integer'
                ? { lane: 'integer', value: absent && !failing ? NaN : 0 }
                : { lane: 'real', value: NaN },
        });
        const [held, element, next] = [fresh(p, t), fresh(p, t), fresh(p, t)];
        loop.outs.push(element);
        loop.init.push(none);
        loop.body.params.push(held);
        // From the end: the index of the filter is the last index less
        // the index of the loop.
        const index = fresh(p, scalarType('integer'));
        if (back) loop.body.params[0] = index;
        loop.body.body = [
          ...(back
            ? [
                {
                  k: 'op' as const,
                  out: body.params[0],
                  op: 'sub.int',
                  args: [hi, index],
                },
              ]
            : []),
          ...body.body,
          {
            k: 'if',
            outs: [next],
            cond: keep,
            then: { params: [], body: [], yields: [value] },
            else: { params: [], body: [], yields: [held] },
          },
        ];
        loop.body.yields.push(next);
        if (absent && failing) {
          const pole = fresh(p, t);
          replaced.set(read.i, [
            {
              k: 'if',
              outs: outsOf(read.i),
              cond: found,
              then: { params: [], body: [], yields: [element] },
              else: {
                params: [],
                body: [absentNumber('integer', pole, true)],
                yields: [pole],
              },
            },
          ]);
        } else renamed.set(read.i, element);
      }
      out.push(loop);
      replaced.set(x, out);
      for (const s of counts) renamed.set(s.i, found);
      continue;
    }
    if (!whole && staticOnly) continue;
    // A count needs only the source bounds, also on a shader. Unlike
    // the search above, its loop has no early exit.
    if (lists.length === 0 && (counts.length > 0 || yielded)) {
      const { zero, one, hi } = bounds(n, out);
      const [c, next, more] = [
        fresh(p, scalarType('integer')),
        fresh(p, scalarType('integer')),
        fresh(p, scalarType('integer')),
      ];
      const loop: Instr & { k: 'loop' } = {
        k: 'loop',
        outs: [count],
        lo: zero,
        hi,
        init: [zero],
        body: {
          params: [body.params[0], c],
          body: [
            ...body.body,
            {
              k: 'if',
              outs: [next],
              cond: keep,
              then: {
                params: [],
                body: [{ k: 'op', out: more, op: 'add.int', args: [c, one] }],
                yields: [more],
              },
              else: { params: [], body: [], yields: [c] },
            },
          ],
          yields: [next],
        },
      };
      if (prefix) stopping(loop, keep, out);
      out.push(loop);
      replaced.set(x, out);
      continue;
    }
    // A reduction: the loop `l` whose body reads the element at its index.
    // A second text.elem only repeats normalization when the filter
    // already read its value with text.elem. Never forward raw host text.
    const producer = def.get(value);
    if (
      lists.length !== 1 ||
      !(
        op(read.i, 'elem') ||
        (op(read.i, 'text.elem') && producer && op(producer, 'text.elem'))
      )
    )
      continue;
    const [l, ...ifs] = between(read, site);
    if (!staticOnly && l?.k === 'region') {
      if (whole && ifs.every((y) => y.k === 'if'))
        imageFilter(x, region, l, read.i);
      continue;
    }
    if (
      l === undefined ||
      l.k !== 'loop' ||
      !region.body.includes(l) ||
      !ifs.every((y) => y.k === 'if') ||
      l.passes === true ||
      l.parallel === true ||
      l.window !== undefined ||
      l.body.params[0] !== read.i.args[1] ||
      uses.get(read.i.args[1]) !== 1 ||
      constants.get(l.lo) !== 0 ||
      uses.get(l.hi) !== 1 ||
      // The body of the loop has no effect. It can fail: it runs at the
      // elements kept, in the same order, so the first failure of the two
      // bodies is the one that the loop reports, where the list made first
      // reports a failure of the body of the filter first. On a shader it
      // cannot fail.
      !l.body.body.every((y) =>
        staticOnly ? total(y) : fx.of(y) !== 'effectful'
      ) ||
      l.body.body.some((y) => mentions(y, count)) ||
      // The loop gives the count: its initial values, its yields and its
      // operands other than its last index do not read it.
      argsOf(l).includes(count) ||
      l.body.yields.includes(count) ||
      l.outs.some((o) => lengthValues(p.types[o]).includes(count))
    )
      continue;
    const last = def.get(l.hi);
    if (
      last === undefined ||
      !op(last, 'sub.int') ||
      last.args[0] !== count ||
      constants.get(last.args[1]) !== 1 ||
      !region.body.includes(last)
    )
      continue;
    // A loop that stops (a search in the list of the filter) does not
    // count the elements kept: the count is read only as its last index.
    if (l.exit !== undefined && (yielded || counts.some((s) => s.i !== last)))
      continue;
    // A loop has one exit: a search in the list of a filter that stops
    // keeps the list.
    if (prefix && l.exit !== undefined) continue;
    const [from, to] = [region.body.indexOf(x), region.body.indexOf(l)];
    if (
      !whole &&
      region.body.slice(from + 1, to).some((y) => fx.of(y) !== 'pure')
    )
      continue;
    // Fusing Min and Max leaves their shared empty-list test between
    // the filter and the loop. The loop produces the count, so move that
    // test after it only if nothing up to and including the loop reads it.
    const intervening = region.body
      .slice(from + 1, to)
      .filter((y) => y !== last && (mentions(y, count) || mentions(y, list)));
    const [empty] = intervening;
    if (empty) {
      if (
        intervening.length !== 1 ||
        replaced.has(empty) ||
        !op(empty, 'eq') ||
        !empty.args.includes(count) ||
        !empty.args.some((v) => constants.get(v) === 0) ||
        region.body
          .slice(region.body.indexOf(empty) + 1, to + 1)
          .some((y) => mentions(y, empty.out))
      )
        continue;
      replaced.set(empty, []);
    }
    // Where the count is read after the loop (`Mean`, `Max`), the loop
    // counts the elements kept.
    const head: Instr[] = [];
    const { zero, one, hi } = bounds(n, out, head);
    const carried = l.body.params.slice(1);
    const nexts = carried.map((v) => fresh(p, p.types[v]));
    const then: Region = {
      params: [],
      body: [...l.body.body],
      yields: [...l.body.yields],
    };
    const otherwise: Region = { params: [], body: [], yields: [...carried] };
    const loop: Instr & { k: 'loop' } = {
      k: 'loop',
      outs: [...l.outs],
      lo: zero,
      hi,
      init: [...l.init],
      ...(l.exit !== undefined ? { exit: l.exit } : {}),
      body: {
        params: [body.params[0], ...carried],
        body: [
          ...body.body,
          { k: 'if', outs: nexts, cond: keep, then, else: otherwise },
        ],
        yields: nexts,
      },
    };
    if (yielded || counts.some((s) => s.i !== last)) {
      const [c, more, next] = [
        fresh(p, scalarType('integer')),
        fresh(p, scalarType('integer')),
        fresh(p, scalarType('integer')),
      ];
      loop.outs.push(count);
      loop.init.push(zero);
      loop.body.params.push(c);
      nexts.push(next);
      then.body.push({ k: 'op', out: more, op: 'add.int', args: [c, one] });
      then.yields.push(more);
      otherwise.yields.push(c);
    }
    if (prefix) stopping(loop, keep, out);
    out.push(loop);
    if (empty) out.push({ ...empty });
    replaced.set(x, head);
    replaced.set(last, []);
    replaced.set(l, out);
    renamed.set(read.i, value);
  }
  if (replaced.size === 0) return { changed: false, resolve: (v) => v };
  return rewrite(p, (i, { subst }) => {
    const v = renamed.get(i);
    if (v !== undefined) {
      outsOf(i).forEach((o) => subst.set(o, v));
      return [];
    }
    return replaced.get(i);
  });
};
