import { compileHostProgram as prepare } from './compile-program.js';
import type {
  HostEnvironment,
  HostOptions,
  HostOutcome,
  HostSite,
} from './machine-host.js';

/** @experimental Settings for an isolated machine-precision script. */
export type HostProgramOptions = Pick<HostOptions, 'inputs' | 'limits'>;
/** @experimental Input locations retain their identity across invocations. */
export type HostProgramEnvironment = Pick<HostEnvironment, 'inputs' | 'signal'>;
/** @experimental Source offsets are half-open UTF-16 ranges. */
export type HostProgramSite = HostSite;

type Failure = Extract<HostOutcome, { kind: 'link-failure' }>;

/** @experimental A run has exactly one terminal outcome. */
export type HostProgramOutcome =
  | Exclude<HostOutcome, { kind: 'completed' | 'diagnostic' }>
  | { kind: 'completed'; value: number | boolean };

/** @experimental Compilation and linking do not enter the script. */
export type HostProgramCompilation =
  | { kind: 'invalid' | 'declined'; message: string; range: [number, number] }
  | {
      kind: 'compiled';
      program: {
        readonly sites: readonly HostProgramSite[];
        readonly inputs: readonly string[];
        readonly valueRange: readonly [number, number];
        link(
          env?: HostProgramEnvironment
        ): Failure | { kind: 'linked'; run(): HostProgramOutcome };
      };
    };

/**
 * Compile an isolated, effect-free Epsil script at binary64 precision.
 * Requires dynamic code generation. Supply finite real input locations
 * at link time. An invocation starts fresh and never retries a failure.
 * Time and cancellation are cooperative. Use a worker for a hard stop.
 *
 * @experimental
 */
export function compileHostProgram(
  source: string,
  options: HostProgramOptions = {}
): HostProgramCompilation {
  for (const key in options)
    if (key !== 'inputs' && key !== 'limits')
      return {
        kind: 'declined',
        message: 'Unsupported host option: ' + key,
        range: [0, source.length],
      };
  const unit = prepare(source, {
    policy: 'scalar',
    inputs: options.inputs,
    limits: options.limits,
  });
  if (unit.kind !== 'compiled') return unit;
  const { program } = unit;
  const { sites, inputs } = program;
  const last = sites.filter((site) => site.role === 'statement').at(-1)!;
  function link(env: HostProgramEnvironment = {}) {
    for (const key in env)
      if (key !== 'inputs' && key !== 'signal')
        return {
          kind: 'link-failure' as const,
          message: 'Unsupported host service: ' + key,
        };
    // Project only public services, including on subsequent stale-link
    // checks. A host object may have inherited, non-enumerable methods.
    const linked = program.link({
      get inputs() {
        return env.inputs;
      },
      get signal() {
        return env.signal;
      },
    });
    if (linked.kind !== 'linked') return linked;
    const { run } = linked;
    return {
      kind: 'linked' as const,
      run(): HostProgramOutcome {
        const result = run();
        if (result.kind === 'completed') {
          const { value } = result;
          if (typeof value === 'number' || typeof value === 'boolean')
            return { kind: 'completed', value };
        } else if (result.kind !== 'diagnostic') return result;
        // An invariant failure after entry must never authorize fallback.
        return {
          kind: 'exception',
          cause: new TypeError('Expected a scalar result.'),
          site: last,
        };
      },
    };
  }
  return {
    kind: 'compiled',
    program: Object.freeze({ sites, inputs, valueRange: last.range, link }),
  };
}
