import type { IComputeEngine } from '../../global-types.js';
import type { BroadcastFrame } from '../broadcast.js';
import { entryOf, type Program, type V } from './ir.js';
import type { OperatorRow } from './operators.js';
import { splitFrame, type FrameNode, type FramePlan } from './frame.js';
import { spellingOf, type Syntax } from './print.js';
import { JS, printJavaScript, runtimeOf } from './print-js.js';

/** The setup and sample programs use the same scalar spellings. Each
 * independent index gets its own loop, with shared scalar operands outside. */
export function emitFrame(plan: FramePlan, ops: Syntax['ops']): string {
  const blocks = new Map<V | undefined, string[]>([[undefined, []]]);
  for (const { op, axis, offset } of plan.slots.values()) {
    if (axis) blocks.set(axis.index, []);
    ops[op] = axis
      ? `_frame[${offset} + ($0 - (${axis.lo}))]`
      : `_frame[${offset}]`;
  }
  const indices = new Map<FrameNode, V | undefined>();
  const ref = (n: FrameNode) => 'v' + n.id;
  for (const n of plan.nodes) {
    let text: string;
    if ('name' in n) text = `_[${JSON.stringify(n.name)}]`;
    else if ('literal' in n) text = JS.constant(n.literal);
    else if ('index' in n) {
      indices.set(n, n.index);
      text = 'j';
    } else {
      const spelling = spellingOf(JS, n.op)!;
      text = spelling.text.replace(/\$(\d+)/g, (_, k) =>
        ref(n.args[Number(k)])
      );
      indices.set(
        n,
        n.args.map((a) => indices.get(a)).find((v) => v !== undefined)
      );
    }
    const block = blocks.get(indices.get(n))!;
    block.push(`const ${ref(n)} = ${text};`);
    const slot = plan.slots.get(n);
    if (slot) {
      const at = slot.axis
        ? `${slot.offset} + (j - (${slot.axis.lo}))`
        : slot.offset;
      block.push(`_frame[${at}] = ${ref(n)};`);
    }
  }
  const lines = blocks.get(undefined)!;
  for (const axis of new Set([...plan.slots.values()].map((s) => s.axis))) {
    if (axis)
      lines.push(
        `for (let j=${axis.lo}; j<=${axis.hi}; j++) {`,
        ...blocks.get(axis.index)!,
        '}'
      );
  }
  return lines.join('\n');
}

type Kernel = {
  refresh: (params: Record<string, number>) => void;
  call: (vars: Record<string, unknown>) => unknown;
};

export function frameKernel(
  p: Program,
  names: readonly string[],
  ce: IComputeEngine,
  { rows, syntax }: { rows: readonly OperatorRow[]; syntax: Syntax },
  iterationBudget?: number
): BroadcastFrame | undefined {
  const entry = entryOf(p);
  if (
    typeof structuredClone !== 'function' ||
    entry.body.params.some((v) => {
      const t = p.types[v];
      return (
        t.shape.length ||
        t.mayMiss ||
        (t.lane !== 'real' && t.lane !== 'integer')
      );
    })
  )
    return undefined;
  // A host can supply all its sliders before it knows which ones survive
  // lowering. An empty intersection still permits index-only tables.
  const hints = new Set(names);
  const fixed = entry.paramNames.filter((name) => hints.has(name));
  // Wait for a matching batch before paying for a second emission.
  function build(): Kernel | undefined {
    const plan = splitFrame(p, fixed, rows);
    if (
      !plan ||
      !plan.nodes.some(
        (n) => 'op' in n && /^(sin|cos|exp|ln|acos|sqrt)$/.test(n.op)
      )
    )
      return undefined;
    const ops = { ...syntax.ops };
    const setup = emitFrame(plan, ops);
    const sample = printJavaScript(
      plan.p,
      plan.rows,
      ce,
      { ...syntax, ops },
      iterationBudget,
      undefined,
      true
    );
    const source = `${sample.preambleOnce}
      return { refresh: function(_) { ${setup} },
               call: function(_) { return (${sample.code}); } };`;
    const make = new Function('_SYS', '_frame', source);
    return make(runtimeOf(ce), new Float64Array(plan.size)) as Kernel;
  }
  let kernel: Kernel | undefined;
  let attempted = false;
  return {
    busy: false,
    prepare(shape) {
      if (shape.shared.length || (attempted && !kernel)) return undefined;
      const params: Record<string, number> = Object.create(null);
      for (const name of fixed) {
        const k = shape.names.indexOf(name);
        const value = shape.scalars[k];
        if (
          k < 0 ||
          shape.arrays[k] ||
          shape.indexes[k] ||
          typeof value !== 'number'
        )
          return undefined;
        params[name] = value;
      }
      if (!attempted) {
        try {
          kernel = build();
        } catch (e) {
          // A host restriction or a stack limit can prevent the second
          // emission. Keep cancellations and verifier failures visible.
          if (!(
            e instanceof EvalError ||
            (e instanceof Error && e.name === 'DataCloneError') ||
            (e instanceof RangeError && /call stack/.test(e.message))
          ))
            throw e;
        }
        attempted = true;
      }
      kernel?.refresh(params);
      return kernel?.call;
    },
  };
}
