import { broadcastNumbers } from '../../src/compute-engine/compilation/broadcast.ts';
import { JS, printJavaScript, runtimeOf } from '../../src/compute-engine/compilation/ir/print-js.ts';
import { spellingOf } from '../../src/compute-engine/compilation/ir/print.ts';
import { OPERATORS } from '../../src/compute-engine/compilation/ir/operators.ts';
import { split } from './motion.mjs';

const runtime = runtimeOf();
const ref = n => 'v' + n.id;

// Reuse the target's exact arithmetic spellings. The plan itself has no
// JavaScript strings, so a backend could instead emit loads from linear memory.
function emit(plan, ops) {
  const blocks = new Map([[undefined, []]]);
  for (const {op, axis, offset} of plan.slots.values()) {
    if (axis) blocks.set(axis.index, []);
    ops[op] = axis ? 'frame[' + (offset - axis.lo) + ' + $0]' : 'frame[' + offset + ']';
  }
  const indices = new Map();
  for (const n of plan.nodes) {
    let text;
    if (n.name !== undefined) text = '_[' + JSON.stringify(n.name) + ']';
    else if (n.literal) text = JS.constant(n.literal);
    else if (n.index !== undefined) {
      indices.set(n, n.index);
      text = 'j';
    } else {
      const spelling = spellingOf(JS, n.op);
      if (spelling.helpers.length) throw Error(n.op);
      text = spelling.text.replace(/\$(\d+)/g, (_, k) => ref(n.args[k]));
      indices.set(n, n.args.map(a => indices.get(a)).find(v => v !== undefined));
    }
    const block = blocks.get(indices.get(n));
    block.push('const ' + ref(n) + ' = ' + text + ';');
    const slot = plan.slots.get(n);
    if (slot) {
      const at = slot.axis ? (slot.offset - slot.axis.lo) + ' + j' : slot.offset;
      block.push('frame[' + at + '] = ' + ref(n) + ';');
    }
  }
  const lines = blocks.get(undefined);
  for (const axis of new Set([...plan.slots.values()].map(s => s.axis))) {
    if (axis) lines.push('for (let j=' + axis.lo + '; j<=' + axis.hi + '; j++) {',
      ...blocks.get(axis.index), '}');
  }
  return lines.join('\n');
}

export function compile({p, vars}, fixed, tables = true) {
  const rows = [...OPERATORS], ops = {...JS.ops};
  for (const [k, text] of Object.values(vars ?? {}).entries()) {
    const signatures = ['real','integer','boolean'].map(lane => {
      const op = 'host' + k + '.' + lane;
      ops[op] = '(' + text + '\n)';
      return [[], lane, op];
    });
    rows.push({arity:0, signatures, threads:false, effect:'effectful'});
  }
  const plan = fixed && split(p, fixed, rows, tables);
  const setup = plan ? emit(plan, ops) : '';
  const {code, preambleOnce: pre} = printJavaScript(plan?.p ?? p,
    plan?.rows ?? rows, undefined, {...JS, ops}, undefined, undefined, true);
  const frame = new Float64Array(plan?.size ?? 0);
  const prepare = Function('_SYS', 'frame', '_', setup).bind(null, runtime, frame);
  const evaluate = Function('_SYS', 'frame', pre + '\nreturn function(_){return (' + code + ')}')(runtime, frame);
  return {code, pre, setup, frame, prepare, evaluate};
}

// Host sketch for the dense real subset. Only the context retains state.
// A prepared view is invalid after refresh, even when preparation failed.
export function context(fixture, fixed) {
  const entry = fixture.p.functions.find(f => f.name === fixture.p.entry);
  if (fixture.vars || fixed.some(name => !entry.paramNames.includes(name)) ||
      entry.body.params.some(v => {
        const t = fixture.p.types[v];
        return t.lane !== 'real' || t.shape.length || t.mayMiss;
      })) throw Error('expected plain real inputs');
  const kernel = compile(fixture, fixed);
  let generation = 0;
  return function prepare(params) {
    const version = ++generation;
    const snapshot = Object.create(null);
    for (const name of fixed) {
      const value = Object.getOwnPropertyDescriptor(params, name)?.value;
      if (typeof value !== 'number') throw TypeError(name);
      snapshot[name] = value;
    }
    if (version !== generation) throw Error('stale view');
    kernel.prepare(snapshot);
    function bind(inputs) {
      const data = {...inputs};
      if (fixed.some(k => Object.hasOwn(data,k))) throw Error('fixed input');
      if (version !== generation) throw Error('stale view');
      return {...data, ...snapshot};
    }
    return {
      run: inputs => kernel.evaluate(bind(inputs)),
      broadcast: (inputs, options) => {
        if (options?.indexes?.some(k => fixed.includes(k))) throw Error('varying index');
        return broadcastNumbers(kernel.evaluate, undefined, bind(inputs), options);
      },
    };
  };
}
