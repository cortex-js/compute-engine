import { numericSort, type MachineAlternative } from '../library/machine-alternatives.js';
import { JS } from './ir/print-js.js';
import { createSysRuntime, twoStageRunner } from './javascript-runtime.js';

// Only self-contained shared IR helpers belong here. Construct each
// retained implementation once, without allocating a scratch engine.
const providers = new Map<string, {
  contract: MachineAlternative;
  create: () => ReturnType<typeof twoStageRunner>;
}>();

function provide(
  contract: MachineAlternative,
  create: () => ReturnType<typeof twoStageRunner>
) {
  if (providers.has(contract.id))
    throw new Error('Duplicate list provider ' + contract.id);
  providers.set(contract.id, { contract, create });
}

provide(numericSort, () =>
  twoStageRunner(createSysRuntime(), JS.helpers._sort, ['xs'], 'return _sort(xs);')
);

export function supportsListKernel(contract: MachineAlternative) {
  return providers.get(contract.id)?.contract === contract;
}

export function listKernel(id: string) {
  return providers.get(id)?.create();
}
