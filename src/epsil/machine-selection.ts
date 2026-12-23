import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operator, symbol } from '../math-json/utils.js';

type Route =
  | 'linked'
  | 'activation'
  | 'helper'
  | 'native'
  | 'literal'
  | 'control'
  | 'slice'
  | 'words'
  | 'formula'
  | 'prepared-core'
  | 'injected-core'
  | 'solver'
  | 'log';

type Entry = {
  name: string;
  route: Route;
  range?: readonly [number, number];
  slot?: number;
  implementation?: string;
  arity?: number | 'dynamic';
  math?: string;
  tensor?: string;
  helper?: string;
};

export type MachineSelection = Readonly<{
  entries: readonly Readonly<Entry>[];
  math: readonly string[];
  tensors: readonly string[];
}>;

// A diagnostic of successful lowering. Keep raw nodes, bindings and the
// preparation engine out of the result. Entries describe emitted sites,
// including repeated uses of a slot, never runtime invocation counts.
export function machineSelection() {
  const entries: Entry[] = [];

  function record(
    node: Node,
    route: Route,
    details?: Partial<Omit<Entry, 'route' | 'range'>>
  ) {
    const name = details?.name || operator(node) || symbol(node);
    if (!name) return;
    const offsets =
      typeof node === 'object' && 'sourceOffsets' in node && node.sourceOffsets;
    entries.push(
      Object.freeze({
        name,
        route,
        ...(offsets
          ? { range: Object.freeze([offsets[0], offsets[1]] as const) }
          : {}),
        ...details,
      })
    );
  }

  return {
    record,
    finish(
      math: ReadonlySet<string>,
      tensors: ReadonlySet<string>
    ): MachineSelection {
      return Object.freeze({
        entries: Object.freeze(entries),
        math: Object.freeze([...math]),
        tensors: Object.freeze([...tensors]),
      });
    },
  };
}
