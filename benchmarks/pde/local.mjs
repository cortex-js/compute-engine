export { privateZeroFills as privateFills } from '../../src/compute-engine/compilation/ir/ir.ts';

// Private benchmark runner only. Keep the JS printer's cell representation.
// The usual maker still handles hooks installed after compilation and budgets.
export function localMaker(ce, original) {
  return (x, n, output) => {
    if (ce.arrayAllocation !== undefined || ce.arrayCreated !== undefined ||
        ce._deadlineFrame !== undefined || ce._allocationFrame !== undefined || !Object.is(x, 0) ||
        !Number.isInteger(n) || n < 1 || n > 2**28)
      return original(x, n, output);
    return { _cells: output ? new Array(n) : new Float64Array(n), _count: n, _version: 0 };
  };
}
