/** Private browser experiment. The runner supplies the sibling Tycho graph.
 * Only trusted fixtures are sent to this worker. */
import { compileHostProgram } from '../../../src/epsil/compile-program.js';
import type { HostArtifact } from '../../../src/epsil/machine-host.js';

export interface Request {
  id: number;
  cell: string;
  source: string;
  revision: number;
  precision: 'machine' | number;
  route: 'reference' | 'trial';
  gain?: number;
  binding: number;
  iterations: number;
}

type Slot = { type: 'real'; value: number };
type Linked = Extract<ReturnType<HostArtifact['link']>, { kind: 'linked' }>;
interface Entry {
  key: string;
  artifact: HostArtifact;
  inputs: { gain?: Slot };
  binding?: number;
  link?: Linked;
}

export function install(reference: (request: Request) => unknown) {
  const cache = new Map<string, Entry>();
  const now = () => globalThis.performance.now();
  // The trial uses one synchronous invocation at a time per worker.
  let current = 0;
  const log = (site: unknown, line: string) =>
    globalThis.postMessage({ id: current, event: 'log', site, line });
  let jit = false;
  try {
    jit = Function('return true')() === true;
  } catch {
    // A restrictive worker script-src forbids dynamic code generation.
  }

  function execute(request: Request) {
    const { source, cell, revision, precision, gain, binding, iterations } = request;
    if (request.route === 'reference' || precision !== 'machine')
      return { route: 'reference', result: reference(request) };
    if (!jit) return { kind: 'declined', reason: 'code-generation' };

    const key = JSON.stringify([source, revision, iterations, gain !== undefined]);
    let entry = cache.get(cell);
    let compileMs = 0;
    let linkMs = 0;
    const prepared = !entry || entry.key !== key;
    if (!entry || entry.key !== key) {
      const start = now();
      const unit = compileHostProgram(source, {
        inputs: gain === undefined ? {} : { gain: 'real' },
        limits: { iterations, recursion: 32, elements: 20000, timeMs: 2000 },
      });
      compileMs = now() - start;
      if (unit.kind !== 'compiled') return unit;
      entry = { key, artifact: unit.program, inputs: {} };
      cache.set(cell, entry);
    }
    const relinked = !entry.link || entry.binding !== binding;
    if (!entry.link || entry.binding !== binding) {
      // A failed replacement must leave the previous link and its slots intact.
      const inputs: Entry['inputs'] = {};
      if (gain !== undefined) inputs.gain = { type: 'real', value: gain };
      const start = now();
      const link = entry.artifact.link({ inputs, log });
      linkMs = now() - start;
      if (link.kind !== 'linked') return link;
      entry.inputs = inputs;
      entry.link = link;
      entry.binding = binding;
    } else if (entry.inputs.gain && gain !== undefined)
      entry.inputs.gain.value = gain;

    const start = now();
    const outcome = entry.link.run();
    const runMs = now() - start;
    return { route: 'trial', prepared, relinked, compileMs, linkMs, runMs, ...outcome };
  }

  globalThis.onmessage = ({ data }: MessageEvent<Request>) => {
    current = data.id;
    const start = now();
    const result = execute(data);
    globalThis.postMessage({ id: current, event: 'end', result, workerMs: now() - start });
  };
  globalThis.postMessage({ event: 'ready', jit });
}
