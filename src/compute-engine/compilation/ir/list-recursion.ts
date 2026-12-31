/**
 * Lower a function that builds a list one part at a time to a loop, on the IR
 * of the lowering:
 *
 *     F(n) = if (g(n)) [a, b] else [...p(n), ...F(n + 1)]
 *
 * The recursive form uses one stack frame and one copy of the list for each
 * part. The loop carries the arguments of the next call and the list made so
 * far. Each pass runs the body once: an arm with a call of `F` appends its
 * part, and an arm with none appends its list and ends the loop. The append is
 * written as `appendPlan()` (`append.ts`) reads it, so that it is a push.
 *
 * A function of another form stays recursive.
 */
import type { Effects } from './effects.js';
import {
  argsOf,
  elementType,
  lengthValues,
  mapDirectArgs,
  mapLengths,
  outsOf,
  regionsOf,
  scalarType,
  useIndex,
  withShape,
  type Instr,
  type IRFunction,
  type IRType,
  type Lane,
  type Program,
  type Region,
  type UseIndex,
  type V,
} from './ir.js';

type Op = Extract<Instr, { k: 'op' }>;
type If = Extract<Instr, { k: 'if' }>;
type Call = Extract<Instr, { k: 'call' }>;

/** The most calls that the loop stands for. A recursion that never reaches
 *  its last call throws there, as it throws when the stack is full. */
export const MAX_LIST_RECURSION = 2 ** 20;

/** The lanes of a value that the loop can carry. */
const CARRIED = new Set<Lane>(['integer', 'real', 'boolean', 'complex']);

/** The value of a region at the end of the body. */
type Arm =
  | { k: 'branch'; at: If; then: Arm; else: Arm }
  /** The list `list` of `length` elements, with no recursive call. */
  | { k: 'last'; length: V; list: V }
  /** `length` elements, that of index `part.params[0]` being `part`, then
   *  the elements of the result of `call`. `end` is the position of `call`. */
  | { k: 'more'; length: V; part: Region; call: Call; end: number };

export function listRecursion(p: Program, fx: Effects): boolean {
  let index: UseIndex | undefined;
  let changed = false;
  for (const f of p.functions) {
    if (!f.body.body.some((i) => calls(i, f.name))) continue;
    if (f.results.length !== 1 || f.name === p.entry) continue;
    index ??= useIndex(p);
    changed = toLoop(p, f, index, fx) || changed;
  }
  return changed;
}

function calls(i: Instr, name: string): boolean {
  return (
    (i.k === 'call' && i.fn === name) ||
    regionsOf(i).some((r) => r.body.some((j) => calls(j, name)))
  );
}

function effectful(r: Region, fx: Effects): boolean {
  return r.body.some(
    (i) =>
      fx.of(i) === 'effectful' || regionsOf(i).some((x) => effectful(x, fx))
  );
}

function toLoop(
  p: Program,
  f: IRFunction,
  { def, uses }: UseIndex,
  fx: Effects
): boolean {
  const { params } = f.body;
  const result = p.types[f.body.yields[0]];
  if (!CARRIED.has(result.lane) || result.shape.length === 0) return false;

  const op = (i: Instr | undefined, name: string): Op | undefined =>
    i?.k === 'op' && i.op === name ? i : undefined;

  /** The end of `r`, whose value is `list` of `length` elements. */
  const armOf = (r: Region, length: V, list: V): Arm | undefined => {
    const at = r.body.at(-1);
    if (at?.k === 'if' && at.outs.includes(list)) {
      const [n, l] = [at.outs.indexOf(length), at.outs.indexOf(list)];
      if (n < 0 || at.outs.length !== 2) return undefined;
      if (r.body.some((i) => i !== at && calls(i, f.name))) return undefined;
      const [a, b] = [at.then, at.else].map((x) =>
        armOf(x, x.yields[n], x.yields[l])
      );
      return a && b && { k: 'branch', at, then: a, else: b };
    }
    const end = r.body.findIndex((i) => calls(i, f.name));
    return end < 0 ? { k: 'last', length, list } : more(r, end, list);
  };

  /** `[...part, ...call]`, as `joined()` of `lower-lists.ts` writes it, with
   *  nothing else after the call. */
  const more = (r: Region, end: number, list: V): Arm | undefined => {
    const call = r.body[end];
    if (call.k !== 'call' || call.outs.length !== 2) return undefined;
    const [rest, tail] = call.outs;
    const after = r.body.slice(end + 1).filter((i) => i.k !== 'const');
    const [size, build] = [op(after[0], 'add.int'), after[1]];
    if (
      after.length !== 2 ||
      size === undefined ||
      size.args[1] !== rest ||
      build.k !== 'region' ||
      build.op !== 'build' ||
      build.outs[0] !== list ||
      build.args[0] !== size.out ||
      uses.get(tail) !== 1 ||
      uses.get(rest) !== 1
    )
      return undefined;
    const length = size.args[0];
    const { params: at, body, yields } = build.regions[0];
    const test = op(body[0], 'lt');
    const branch = body[1];
    if (
      body.length !== 2 ||
      test === undefined ||
      test.args[0] !== at[0] ||
      test.args[1] !== length ||
      uses.get(test.out) !== 1 ||
      branch.k !== 'if' ||
      branch.cond !== test.out ||
      branch.outs.length !== 1 ||
      branch.outs[0] !== yields[0]
    )
      return undefined;
    const [offset, read] = branch.else.body;
    if (
      branch.else.body.length !== 2 ||
      op(offset, 'sub.int')?.args[0] !== at[0] ||
      op(offset, 'sub.int')?.args[1] !== length ||
      op(read, 'elem')?.args[0] !== tail ||
      op(read, 'elem')?.args[1] !== outsOf(offset)[0] ||
      outsOf(read)[0] !== branch.else.yields[0]
    )
      return undefined;
    const part = { ...branch.then, params: at };
    return { k: 'more', length, part, call, end };
  };

  const [length] = lengthValues(result);
  if (length === undefined || def.get(length) === undefined) return false;
  const arms = armOf(f.body, length, f.body.yields[0]);
  if (arms?.k !== 'branch' || effectful(f.body, fx)) return false;

  // The parameters that a call changes are carried. The others, a list and its
  // length among them, are read as they are.
  const callsOf = (a: Arm): Call[] =>
    a.k === 'branch'
      ? [...callsOf(a.then), ...callsOf(a.else)]
      : a.k === 'more'
        ? [a.call]
        : [];
  const changing = params.flatMap((v, k) =>
    callsOf(arms).some((c) => c.args[k] !== v) ? [k] : []
  );
  if (
    changing.some((k) => {
      const t = p.types[params[k]];
      return !CARRIED.has(t.lane) || t.shape.some((n) => typeof n !== 'number');
    })
  )
    return false;

  const fresh = (t: IRType): V => p.types.push(t) - 1;
  const I = scalarType('integer');
  const B = scalarType('boolean');
  const listType = (n: V): IRType =>
    withShape(result, [{ v: n }, ...result.shape.slice(1)] as IRType['shape']);
  const add = (into: Instr[], i: (out: V) => Instr, t: IRType): V => {
    const out = fresh(t);
    into.push(i(out));
    return out;
  };
  /** The values that the loop carries, in order. */
  const state = (): V[] => {
    const n = fresh(I);
    return [
      ...changing.map((k) => fresh(p.types[params[k]])),
      n,
      fresh(listType(n)),
      fresh(B),
    ];
  };

  const pass = fresh(I);
  const carried = state();
  const [made, list] = carried.slice(changing.length);

  /** `[...list, ...part]`: its length and its value. */
  const append = (into: Instr[], count: V, part: Region): [V, V] => {
    const size = add(
      into,
      (out) => ({ k: 'op', out, op: 'add.int', args: [made, count] }),
      I
    );
    const element = elementType(p.types[list]);
    const [j, inside, old, k, value] = [I, B, element, I, element].map(fresh);
    const at = part.params[0];
    rename(p, part, (v) => (v === at ? k : v));
    const region: Region = {
      params: [j],
      body: [
        { k: 'op', out: inside, op: 'lt', args: [j, made] },
        {
          k: 'if',
          outs: [value],
          cond: inside,
          then: {
            params: [],
            body: [{ k: 'op', out: old, op: 'elem', args: [list, j] }],
            yields: [old],
          },
          else: {
            params: [],
            body: [
              { k: 'op', out: k, op: 'sub.int', args: [j, made] },
              ...part.body,
            ],
            yields: part.yields,
          },
        },
      ],
      yields: [value],
    };
    const out = add(
      into,
      (x) => ({
        k: 'region',
        outs: [x],
        op: 'build',
        args: [size],
        regions: [region],
      }),
      listType(size)
    );
    return [size, out];
  };

  /** Make the values that the loop carries the values of `r`. */
  const settle = (r: Region, a: Arm): void => {
    if (a.k === 'branch') {
      settle(a.at.then, a.then);
      settle(a.at.else, a.else);
      a.at.outs = r.yields = state();
      return;
    }
    if (a.k === 'more') {
      // The length of the part can be a constant written after the call.
      r.body = r.body.filter((i, k) => k < a.end || i.k === 'const');
      const next = changing.map((k) => a.call.args[k]);
      const grown = append(r.body, a.length, a.part);
      const done = add(
        r.body,
        (out) => ({ k: 'op', out, op: 'recursion.next', args: [pass] }),
        B
      );
      r.yields = [...next, ...grown, done];
      return;
    }
    const at = fresh(I);
    const read = fresh(elementType(p.types[a.list]));
    const grown = append(r.body, a.length, {
      params: [at],
      body: [{ k: 'op', out: read, op: 'elem', args: [a.list, at] }],
      yields: [read],
    });
    const done = add(
      r.body,
      (out) => ({ k: 'const', out, value: { lane: 'boolean', value: true } }),
      B
    );
    r.yields = [...changing.map((k) => params[k]), ...grown, done];
  };

  const body: Region = { ...f.body, params: [pass, ...carried] };
  settle(body, arms);
  const carriedAs = new Map(changing.map((k, j) => [params[k], carried[j]]));
  rename(p, body, (v) => carriedAs.get(v) ?? v);

  const start: Instr[] = [];
  const integer = (value: number): V =>
    add(
      start,
      (out) => ({ k: 'const', out, value: { lane: 'integer', value } }),
      I
    );
  const zero = integer(0);
  const empty = add(
    start,
    (out) => ({ k: 'list', out, args: [] }),
    listType(zero)
  );
  const no = add(
    start,
    (out) => ({ k: 'const', out, value: { lane: 'boolean', value: false } }),
    B
  );
  const outs = state();
  start.push({
    k: 'loop',
    outs,
    lo: zero,
    hi: integer(MAX_LIST_RECURSION),
    init: [...changing.map((k) => params[k]), zero, empty, no],
    body,
    exit: carried.length - 1,
  });
  f.body.body = start;
  f.body.yields = [outs[changing.length + 1]];
  f.results[0] = p.types[f.body.yields[0]];
  return true;
}

/** Replace the values that `r` reads, in its operands and its types. */
function rename(p: Program, r: Region, to: (v: V) => V): void {
  for (const i of r.body) {
    if (argsOf(i).some((v) => to(v) !== v)) mapDirectArgs(i, to);
    for (const v of outsOf(i)) p.types[v] = mapLengths(p.types[v], to);
    regionsOf(i).forEach((x) => rename(p, x, to));
  }
  r.yields = r.yields.map(to);
}
