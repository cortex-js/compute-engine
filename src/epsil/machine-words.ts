/** Private experiment. A component either keeps all of its word storage or
 * keeps the ordinary machine plan. No repair from rounded storage at runtime. */
import { ComputeEngine } from '../compute-engine.js';
import {
  Decline,
  sliceProgram,
  tables,
  type SliceOptions,
} from '../compute-engine/compilation/ir/index.js';
import { printJavaScript } from '../compute-engine/compilation/ir/print-js.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, stringValue, symbol } from '../math-json/utils.js';
import type { verifyMachinePlan } from './machine-plan.js';
import type { EpsilProgramSites } from './program-sites.js';

type Plan = ReturnType<typeof verifyMachinePlan>;
type Site = { code: string; inputs: (Node | number)[] };
export type WordPlan = {
  sites: ReadonlyMap<Node, Site>;
  parents: ReadonlySet<Node>;
};

const safe = BigInt(Number.MAX_SAFE_INTEGER);
const word = 1n << 64n;
const limit = word * word;
const skip = Symbol();
function refuse(): never {
  throw skip;
}

function digits(n: Node) {
  const s = typeof n === 'object' && 'num' in n ? n.num : n;
  if (typeof s === 'number' && !Number.isSafeInteger(s)) refuse();
  if (typeof s !== 'number' && typeof s !== 'string') refuse();
  if (!/^\d{1,20}$/.test(String(s))) refuse();
  const value = BigInt(s);
  return value <= word ? value : refuse();
}

function initializer(n: Node) {
  const pair = operands(operands(n).at(-1)!).find(
    (x) => symbol(operands(x)[0]) === 'value'
  );
  return pair && operands(pair)[1];
}

export function planWords(plan: Plan, resolution: EpsilProgramSites): WordPlan {
  const sites = new Map<Node, Site>();
  const parents = new Set<Node>();
  const parent = new Map<Node, Node>();
  const definitions = new Map<number, Node>();
  const occurrences = new Map<number, Node[]>();
  const counts = new Map<number, number>();
  const shadowed = new Set(
    plan.bindings.filter((b) => b.kind !== 'library').map((b) => b.name)
  );
  for (const s of resolution.sites)
    counts.set(s.binding, (counts.get(s.binding) ?? 0) + 1);
  const id = (n: Node) => plan.references.get(n) ?? refuse();
  function index(n: Node) {
    const i = plan.references.get(n);
    if (i !== undefined) {
      const uses = occurrences.get(i) ?? [];
      uses.push(n);
      occurrences.set(i, uses);
    }
    const args = operands(n);
    if (['DefineFunction', 'Declare'].includes(operator(n))) {
      const binding = plan.references.get(args[0]);
      if (binding !== undefined) definitions.set(binding, n);
    }
    for (const x of args) {
      parent.set(x, n);
      index(x);
    }
  }
  plan.statements.forEach(index);
  function uses(n: Node) {
    const i = id(n);
    const all = occurrences.get(i) ?? refuse();
    if (all.length !== counts.get(i)) refuse();
    return all.filter((x) => x !== n);
  }
  function library(n: Node) {
    const i = plan.references.get(n);
    if (
      i === undefined
        ? shadowed.has(operator(n))
        : plan.bindings[i].kind !== 'library'
    )
      refuse();
  }
  function sameLocation(source: Node, x: Node) {
    if (source === x) return true;
    if (symbol(source) && symbol(x)) return id(source) === id(x);
    if (operator(source) !== 'Field' || operator(x) !== 'Field') return false;
    const [a, field] = operands(source);
    const [b, key] = operands(x);
    return id(a) === id(b) && stringValue(field) === stringValue(key);
  }
  function constant(n: Node, depth = 0): bigint {
    if (depth > 8) refuse();
    if (symbol(n)) {
      const d = definitions.get(id(n)) ?? refuse();
      if (operator(d) !== 'Declare' || plan.bindings[id(n)].mutable) refuse();
      // Require an exactly representable immutable definition even when
      // other parts of the program read that binding in the number lane.
      const init = initializer(d) ?? refuse();
      const v = constant(init, depth + 1);
      if (v > safe && operator(init) !== 'Power') refuse();
      return v;
    }
    if (!operator(n)) return digits(n);
    library(n);
    const [x, y] = operands(n);
    if (operator(n) === 'Power' && digits(x) === 2n) {
      const shift = digits(y);
      return shift <= 64n ? 1n << shift : refuse();
    }
    if (operator(n) === 'Subtract') {
      const left = constant(x, depth + 1);
      if (left > safe) refuse();
      const v = left - constant(y, depth + 1);
      if (v >= 0n) return v;
    }
    return refuse();
  }
  function modulus(n: Node) {
    if (operator(n) !== 'Mod' || operands(n).length !== 2) refuse();
    library(n);
    const m = constant(operands(n)[1]);
    return m > 0n ? m : refuse();
  }
  let engine: ComputeEngine | undefined;
  function compile(tree: Node, inputs: Node[], narrow: boolean): Site {
    if (!engine) {
      engine = new ComputeEngine({ precision: 'machine' });
      engine.jit = 'off';
      engine.declare('wordInput', 'integer');
    }
    const options: SliceOptions = {
      mode: 'bigint',
      target: 'javascript',
      constantFold: false,
      vars: { wordInput: 'wordInput' },
    };
    const ir = sliceProgram(engine.box(tree), options);
    const { rows, syntax } = tables(options, ir);
    const { code, preambleOnce } = printJavaScript(
      ir,
      rows,
      undefined,
      syntax,
      undefined,
      undefined,
      true
    );
    if (preambleOnce || ir.hosts?.length) refuse();
    const body = narrow ? 'Number(' + code + ')' : code;
    return {
      inputs,
      code: inputs.length ? '((wordInput)=>' + body + ')' : body,
    };
  }

  // Arithmetic within a write reads at most one storage location. Sample
  // that location once, before the IR can reorder or share pure operations.
  function attempt(root: Node) {
    const pending = new Map<Node, Site>();
    const consumed = new Set<Node>();
    const kernels = new Map<Node, [Node, Node[], boolean]>();
    let wide = false;
    function kernel(n: Node, source?: Node, bound = 0n, narrow = false) {
      const inputs: Node[] = [];
      // Preserve the existing low-word multiplication when it already
      // receives two safe factors and a power-of-two modulus.
      const reduction = plan.calls.get(n)?.residue;
      const m = reduction && operator(n) === 'Mod' ? modulus(n) : 0n;
      const low = m > 0n && m <= 2n ** 32n && (m & (m - 1n)) === 0n;
      const first = operands(n)[0];
      let exactProduct = false;
      function read(x: Node): [Node, bigint] {
        if (source && sameLocation(source, x)) {
          // A reduction can immediately shrink an already wide input.
          // Its storage must preserve the bits before that first read.
          wide ||= bound > safe;
          consumed.add(x);
          if (!inputs.length) inputs.push(x);
          return ['wordInput', bound];
        }
        const op = operator(x);
        if (!op || op === 'Power' || op === 'Subtract') {
          const value = constant(x);
          wide ||= value > safe;
          return [{ num: String(value) }, value];
        }
        library(x);
        if (operands(x).length !== 2) refuse();
        const [a, b] = operands(x);
        const [left, l] = read(a);
        if (op === 'Mod') {
          const m = modulus(x);
          return [['Mod', left, { num: String(m) }], m - 1n];
        }
        if (op === 'BitShiftRight') {
          const k = digits(b);
          if (k > 63n) refuse();
          return [[op, left, Number(k)], l >> k];
        }
        const [right, r] = read(b);
        let max: bigint;
        if (op === 'Add') max = l + r;
        else if (op === 'Multiply') max = l * r;
        else if (op === 'BitXor') {
          const bits = (l | r).toString(2).length;
          max = (1n << BigInt(bits)) - 1n;
        } else return refuse();
        if (max >= limit) refuse();
        if (
          low &&
          x === reduction?.product &&
          op === 'Multiply' &&
          l <= safe &&
          r <= safe
        )
          exactProduct = true;
        else if (!(x === first && op === 'Add' && exactProduct && r <= safe))
          wide ||= max > safe;
        return [[op, left, right], max];
      }
      const [tree, max] = read(n);
      if (source && !inputs.length) refuse();
      if (narrow && max > safe) refuse();
      if (n !== inputs[0]) kernels.set(n, [tree, inputs, narrow]);
      return max;
    }

    // A comparison may pass through a lexical helper only when the two
    // parameters are used together for equality or rendered directly.
    function counterpart(x: Node) {
      const call = parent.get(x) ?? refuse();
      const args = operands(call);
      const position = args.indexOf(x);
      if (operator(call) === 'Equal' && args.length === 2) {
        library(call);
        return args[1 - position];
      }
      const def = definitions.get(id(call)) ?? refuse();
      if (operator(def) !== 'DefineFunction' || plan.bindings[id(call)].mutable)
        refuse();
      const [name, fn] = operands(def);
      if (uses(name).some((u) => !operator(u))) refuse();
      const params = operands(fn).slice(1);
      if (
        params.length !== args.length ||
        args.some((a) => operator(a) === 'Spread')
      )
        refuse();
      const param = params[position];
      if (!symbol(param)) refuse();
      let other: Node | undefined;
      for (const u of uses(param)) {
        const p = parent.get(u) ?? refuse();
        library(p);
        if (operator(p) === 'Print') continue;
        if (operator(p) !== 'Equal' || operands(p).length !== 2) refuse();
        const v = operands(p).find((v) => v !== u) ?? refuse();
        if (!symbol(v)) refuse();
        if (other && id(other) !== id(v)) refuse();
        other = v;
      }
      if (!other) return refuse();
      const i = params.findIndex((p) => symbol(p) && id(p) === id(other!));
      if (i < 0 || i === position) refuse();
      for (const u of uses(params[i])) {
        const p = parent.get(u) ?? refuse();
        library(p);
        if (operator(p) === 'Print') continue;
        if (
          operator(p) !== 'Equal' ||
          !operands(p).some((v) => v !== u && id(v) === id(param))
        )
          refuse();
      }
      return args[i];
    }
    function observe(x: Node, bound: bigint) {
      const p = parent.get(x) ?? refuse();
      if (operator(p) === 'Mod' && operands(p)[0] === x) {
        kernel(p, x, bound, true);
        return;
      }
      if (operator(p) === 'Comprehension' && operands(p)[0] === x) {
        const other = counterpart(p);
        if (operator(other) !== 'List') refuse();
        for (const item of operands(other))
          pending.set(item, { code: digits(item) + 'n', inputs: [] });
      } else {
        const other = counterpart(x);
        pending.set(other, { code: digits(other) + 'n', inputs: [] });
      }
    }
    function initial(x: Node) {
      if (!symbol(x)) {
        const value = digits(x);
        pending.set(x, { code: value + 'n', inputs: [] });
        return value;
      }
      // A number parameter may cross into word storage only from proven
      // safe literal actuals at every call. No first-class uses.
      const owner = plan.bindings[id(x)].owner;
      const def = parent.get(owner) ?? refuse();
      if (operator(def) !== 'DefineFunction' || plan.bindings[id(x)].mutable)
        refuse();
      const [name, fn] = operands(def);
      const [, param] = operands(fn);
      if (
        operands(fn).length !== 2 ||
        operator(param) !== 'Typed' ||
        id(operands(param)[0]) !== id(x) ||
        plan.bindings[id(name)].mutable
      )
        refuse();
      let max = 0n;
      for (const call of uses(name)) {
        if (!operator(call) || operands(call).length !== 1) refuse();
        const v = digits(operands(call)[0]);
        if (v > safe) refuse();
        if (v > max) max = v;
      }
      pending.set(x, { code: 'BigInt', inputs: [id(x)] });
      return max;
    }

    // All instances are introduced directly and used only as the sole
    // argument of this procedure. No aliases, projections or indirect calls.
    function state(fn: Node, param: Node, field: Node) {
      const name = operands(parent.get(fn) ?? refuse())[0];
      const [target, type] = operands(param);
      const layout = plan.layouts.get(stringValue(type) ?? '') ?? refuse();
      const key = stringValue(operands(field)[1]);
      if (
        layout.kind !== 'object' ||
        layout.fields.length !== 1 ||
        layout.fields[0] !== key ||
        !symbol(target) ||
        id(operands(field)[0]) !== id(target) ||
        plan.bindings[id(name)].mutable
      )
        refuse();
      let max = 0n;
      const calls = uses(name);
      if (!calls.length) refuse();
      for (const call of calls) {
        const [instance] = operands(call);
        if (!operator(call) || operands(call).length !== 1 || !symbol(instance))
          refuse();
        const d = definitions.get(id(instance)) ?? refuse();
        if (operator(d) !== 'Declare' || plan.bindings[id(instance)].mutable)
          refuse();
        const ctor = initializer(d) ?? refuse();
        const [arg] = operands(ctor);
        if (
          operator(ctor) !== stringValue(type) ||
          operands(ctor).length !== 1 ||
          plan.bindings[id(ctor)].form !== 'type' ||
          operator(arg) !== 'NamedArgument' ||
          stringValue(operands(arg)[0]) !== key
        )
          refuse();
        const value = initial(operands(arg)[1]);
        if (value > max) max = value;
        for (const u of uses(operands(d)[0])) {
          const p = parent.get(u) ?? refuse();
          if (!calls.includes(p) || operands(p)[0] !== u) refuse();
        }
      }
      for (const u of uses(target)) {
        const p = parent.get(u) ?? refuse();
        if (
          operator(p) !== 'Field' ||
          operands(p)[0] !== u ||
          stringValue(operands(p)[1]) !== key ||
          plan.getters.has(p)
        )
          refuse();
      }
      return { max, calls, target };
    }
    function recurrence(target: Node, start: bigint, reads: Node[]) {
      const updates: Node[] = [];
      let max = start;
      for (const u of reads) {
        const p = parent.get(u) ?? refuse();
        if (operator(p) !== 'Assign' || operands(p)[0] !== u) continue;
        consumed.add(u);
        const rhs = operands(p)[1];
        const bound = modulus(rhs) - 1n;
        if (bound > max) max = bound;
        updates.push(rhs);
      }
      for (const rhs of updates) kernel(rhs, target, max);
      return max;
    }
    if (operator(root) === 'DefineFunction') {
      const fn = operands(root)[1];
      const [resultBody, param] = operands(fn);
      if (operands(fn).length !== 2 || operator(param) !== 'Typed') refuse();
      const body =
        operator(resultBody) === 'Typed' ? operands(resultBody)[0] : resultBody;
      if (operator(body) !== 'Block') refuse();
      const steps = operands(body);
      const first = steps[0];
      if (
        operator(first) !== 'Assign' ||
        operator(operands(first)[0]) !== 'Field'
      )
        refuse();
      let slot = operands(first)[0];
      const { max, calls, target } = state(fn, param, slot);
      const reads = uses(target).map((u) => parent.get(u) ?? refuse());
      let bound = recurrence(slot, max, reads);
      for (const step of steps.slice(0, -1)) {
        if (operator(step) === 'Assign' && consumed.has(operands(step)[0]))
          continue;
        if (operator(step) !== 'Declare') refuse();
        const init = initializer(step) ?? refuse();
        bound = kernel(init, slot, bound);
        slot = operands(step)[0];
        if (!symbol(slot)) refuse();
        const locals = uses(slot);
        reads.push(...locals);
        bound = recurrence(slot, bound, locals);
      }
      const result = kernel(steps.at(-1)!, slot, bound);
      if (reads.some((x) => !consumed.has(x))) refuse();
      for (const call of calls) observe(call, result);
    } else if (operator(root) === 'Declare') {
      const target = operands(root)[0];
      if (!symbol(target) || !plan.bindings[id(target)].mutable) refuse();
      const reads = uses(target);
      const bound = recurrence(
        target,
        initial(initializer(root) ?? refuse()),
        reads
      );
      for (const u of reads) if (!consumed.has(u)) observe(u, bound);
    } else {
      kernel(root, undefined, 0n, true);
    }
    if (!wide) refuse();
    for (const [node, args] of kernels) pending.set(node, compile(...args));
    for (const x of pending.keys()) {
      if (sites.has(x) || parents.has(x)) refuse();
      // A low-word reduction can read the factors directly, skipping the
      // product and its sum. Reject any selection of those skipped nodes.
      let p = parent.get(x);
      if (p) {
        const reduction = plan.calls.get(p)?.residue;
        if (reduction && operands(p)[0] === x) refuse();
        const outer = parent.get(p);
        if (outer && plan.calls.get(outer)?.residue?.product === x) refuse();
      }
      while (p) {
        if (sites.has(p)) refuse();
        p = parent.get(p);
      }
    }
    for (const [x, site] of pending) {
      sites.set(x, site);
      let p = parent.get(x);
      while (p && !parents.has(p)) {
        parents.add(p);
        p = parent.get(p);
      }
    }
  }

  function tryComponent(n: Node) {
    try {
      attempt(n);
    } catch (e) {
      if (e !== skip && !(e instanceof Decline)) throw e;
    }
  }
  for (const n of plan.statements)
    if (operator(n) === 'Declare' || operator(n) === 'DefineFunction')
      tryComponent(n);
  // Pure closed expressions at the result boundary.
  function output(n: Node) {
    if (operator(n) === 'List' || operator(n) === 'Tuple')
      operands(n).forEach(output);
    if (operator(n) === 'Mod' && !sites.has(n)) tryComponent(n);
  }
  if (plan.statements.length) output(plan.statements.at(-1)!);
  return { sites, parents };
}
