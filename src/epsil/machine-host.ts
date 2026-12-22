/** Private host policy for the structured machine emitter. */
import { rangeCount } from '../compute-engine/numerics/range-count.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  machineValue,
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import type { verifyMachinePlan } from './machine-plan.js';
import { UnsupportedProgram } from './machine-patterns.js';

type Plan = ReturnType<typeof verifyMachinePlan>;

// In the scalar and prelude profiles every write and helper result must
// produce data. A statement in tail position can instead yield Nothing.
function requireValue(node: Node | undefined, site: Node): void {
  if (node === undefined || stringValue(node) !== null)
    throw new UnsupportedProgram(site, 'Expected a numerical or boolean value.');
  const args = operands(node);
  switch (operator(node)) {
    case 'Typed':
      return requireValue(args[0], site);
    case 'If':
      requireValue(args[1], site);
      return requireValue(args[2], site);
    case 'Block':
      return requireValue(args.at(-1), site);
    case 'Print':
    case 'Assign':
    case 'Declare':
    case 'DefineFunction':
    case 'Loop':
      throw new UnsupportedProgram(node, 'Expected a value.');
  }
}
type Role = 'statement' | 'write' | 'print' | 'diagnostic' | 'loop' | 'call';
export interface HostSite {
  readonly id: number;
  readonly statement: number;
  readonly range: readonly [number, number];
  readonly role: Role;
  readonly binding?: number;
  readonly name?: string;
}
type Location = { type: 'real'; value: number };
type Observer = (site: HostSite, value: unknown) => void;
export interface HostEnvironment {
  inputs?: Record<string, Location>;
  log?: (site: HostSite, line: string) => void;
  statement?: Observer;
  write?: Observer;
  diagnostic?: (site: HostSite, message: string) => void;
  complete?: (value: unknown) => void;
  /** Polled synchronously at execution checkpoints. */
  signal?: Pick<AbortSignal, 'aborted'>;
}
export interface HostOptions {
  inputs?: Record<string, 'real'>;
  policy?: 'script' | 'prelude' | 'scalar';
  /** Emit only the requested observation points. */
  statements?: boolean;
  writes?: boolean;
  limits?: {
    iterations?: number;
    recursion?: number;
    timeMs?: number;
    elements?: number;
    cancellation?: boolean;
  };
}
type Failure = { kind: 'link-failure'; message: string };
type Limit = 'iterations' | 'recursion' | 'timeMs' | 'elements';
type Diagnostic = { site: HostSite; message: string };
type Snapshot = {
  values: Record<string, number | boolean | readonly number[]>;
  functions: Node[];
};
export type HostOutcome =
  | Failure
  | {
      kind: 'completed';
      value: unknown;
      diagnostics: Diagnostic[];
      finalError?: Diagnostic;
      snapshot?: Snapshot;
    }
  | { kind: 'diagnostic'; diagnostic: Diagnostic }
  | { kind: 'exhausted'; limit: Limit; site: HostSite }
  | { kind: 'cancelled'; site: HostSite }
  | { kind: 'exception'; cause: unknown; site: HostSite };

export interface HostArtifact {
  readonly sites: readonly HostSite[];
  readonly inputs: readonly string[];
  readonly code: string;
  link(env: HostEnvironment): Failure | { kind: 'linked'; run(): HostOutcome };
}

export type HostCompilation =
  | { kind: 'invalid' | 'declined'; message: string; range: [number, number] }
  | { kind: 'compiled'; program: HostArtifact };

// Keep the bounded profile closed. In particular a library reduction or
// a callback hidden inside a kernel cannot run past the loop checks.
const operations = new Set(
  `Add Subtract Multiply Divide Negate Power Abs Sqrt Sin Cos Floor Ceil Mod
  Less LessEqual Greater GreaterEqual Equal NotEqual And Or Not`.split(/\s+/)
);

const supported = new Set([
  ...operations,
  ...`Declare DefineFunction Function Typed Dictionary KeyValuePair
  Block If Loop Element Break Continue Assign AddTo Print RuntimeError Range`.split(/\s+/),
]);

export function hostPlan(plan: Plan, options: HostOptions) {
  const sites: HostSite[] = [];
  const ids = new Map<Node, Map<Role, number>>();
  const functions: Node[] = [];
  const arities = new Map<number, number>();
  const calls = new Map<Node, number>();
  const oversized = new Set<Node>();
  const loopDomains = new Set<Node>();
  const listBindings = new Set<number>();
  const targets = new Set<Node>();
  // A limit may be an inherited getter. Check and run with the same value.
  const supplied = options.limits;
  const limits = {
    iterations: supplied?.iterations,
    recursion: supplied?.recursion,
    timeMs: supplied?.timeMs,
    elements: supplied?.elements,
    cancellation: supplied?.cancellation,
  };
  // Unknown controls must not silently become an unprotected run.
  for (const name of Object.keys(options))
    if (!['inputs', 'policy', 'statements', 'writes', 'limits'].includes(name))
      throw new UnsupportedProgram(
        plan.statements[0],
        'Unsupported host policy: ' + name
      );
  const prelude = options.policy === 'prelude';
  const scalar = options.policy === 'scalar';
  const root = plan.statements[0];
  if (!root) throw new UnsupportedProgram(['Program']);
  for (const name in supplied)
    if (!Object.hasOwn(limits, name))
      throw new UnsupportedProgram(
        root,
        'Unsupported execution limit: ' + name
      );
  for (const [name, value] of Object.entries(limits)) {
    if (value === undefined) continue;
    if (
      name === 'cancellation'
        ? typeof value !== 'boolean'
        : typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0
    )
      throw new UnsupportedProgram(
        root,
        'Unsupported execution limit: ' + name
      );
  }
  if (
    (options.policy !== undefined &&
      !prelude &&
      !scalar &&
      options.policy !== 'script') ||
    Object.values(options.inputs ?? {}).some((x) => x !== 'real')
  )
    throw new UnsupportedProgram(root, 'Unsupported host policy.');
  if (prelude && Object.keys(options.inputs ?? {}).length)
    throw new UnsupportedProgram(root, 'A prelude must be self-contained.');

  if (scalar) {
    // The source's last expression must also be the emitted result.
    const last = plan.sourceStatements.at(-1)!;
    if (last !== plan.statements.at(-1) || operator(last) === 'DeclareType')
      throw new UnsupportedProgram(last, 'Expected a final scalar expression.');
    requireValue(last, last);
  }

  // Assign before lowering, in source order, independent of enabled hooks.
  for (const [statement, top] of plan.sourceStatements.entries()) {
    function add(node: Node, role: Role, target?: Node) {
      const range =
        (typeof node === 'object' &&
          'sourceOffsets' in node &&
          node.sourceOffsets) ||
        (typeof top === 'object' &&
          'sourceOffsets' in top &&
          top.sourceOffsets);
      if (!range) throw new UnsupportedProgram(node, 'Missing host site.');
      if (target) targets.add(target);
      const binding = target ? plan.references.get(target) : undefined;
      if (
        target &&
        (typeof binding !== 'number' ||
          !symbol(target) ||
          plan.bindings[binding].kind === 'external')
      )
        throw new UnsupportedProgram(node, 'Expected a private scalar write.');
      const id = sites.length;
      const row = ids.get(node) ?? new Map<Role, number>();
      row.set(role, id);
      ids.set(node, row);
      sites.push(
        Object.freeze({
          id,
          statement,
          role,
          range: Object.freeze([range[0], range[1]] as const),
          ...(typeof binding === 'number'
            ? { binding, name: plan.bindings[binding].name }
            : {}),
        })
      );
    }
    function visit(node: Node, parent?: Node) {
      const head = operator(node);
      const args = operands(node);
      const outer = operator(parent);
      if (!head) {
        const ref = plan.references.get(node);
        if (
          ref !== undefined &&
          plan.bindings[ref].form === 'function' &&
          outer !== 'DefineFunction'
        )
          throw new UnsupportedProgram(
            node,
            'A function cannot escape the activation.'
          );
        if (
          stringValue(node) !== null &&
          !['Print', 'RuntimeError', 'Typed', 'Declare', 'Function'].includes(
            outer
          )
        )
          throw new UnsupportedProgram(node);
        return;
      }
      if (
        head === 'DeclareType' &&
        node === top &&
        !prelude &&
        stringValue(args[1]) === 'real' &&
        !plan.layouts.has(symbol(args[0]) ?? '')
      )
        return;
      // The initial snapshot may include flat literal lists. Keep them
      // out of unmetered broadcast operations and callback arguments.
      if (
        head === 'List' &&
        prelude &&
        args.every((x) => machineValue(x) !== null)
      ) {
        const target = operands(top)[0];
        const binding = plan.references.get(target);
        const init = operands(operands(top).at(-1)!).find(
          (pair) =>
            operator(pair) === 'KeyValuePair' &&
            symbol(operand(pair, 1)) === 'value'
        );
        if (
          binding === undefined ||
          !(
            (operator(top) === 'Assign' && operand(top, 2) === node) ||
            (operator(top) === 'Declare' && init && operand(init, 2) === node)
          )
        )
          throw new UnsupportedProgram(node);
        listBindings.add(binding);
        if (args.length > (limits.elements ?? Infinity)) oversized.add(top);
        return;
      }
      const binding = plan.key(node, head);
      if (
        typeof binding === 'number' &&
        plan.bindings[binding].form === 'function'
      ) {
        calls.set(node, binding);
        for (const child of args) {
          if (prelude || scalar) requireValue(child, node);
          visit(child, node);
        }
        return;
      }
      if (!supported.has(head)) throw new UnsupportedProgram(node);
      if (scalar) {
        if (head === 'RuntimeError' || head === 'Print')
          throw new UnsupportedProgram(node, 'Expected a script without effects.');
        if (head === 'Element' && !loopDomains.has(args[1]))
          throw new UnsupportedProgram(node);
        // A partial conditional is fine as a statement (including the
        // synthetic guard of a while loop), never as an operand.
        if (head === 'If') requireValue(args[0], node);
        if (head === 'AddTo') requireValue(args[1], node);
        if (operations.has(head) || head === 'Range')
          for (const arg of args) requireValue(arg, node);
      }
      if (prelude || scalar) {
        if (head === 'Declare') {
          const init = operands(args.at(-1)!).find(
            (p) =>
              operator(p) === 'KeyValuePair' &&
              symbol(operand(p, 1)) === 'value'
          );
          requireValue(init && operands(init)[1], node);
        } else if (head === 'Assign') requireValue(args[1], node);
        else if (head === 'Function') requireValue(args[0], node);
      }
      switch (head) {
        case 'Dictionary':
          // Dictionaries here encode declaration attributes only.
          if (outer !== 'Declare' || operands(parent!).at(-1) !== node)
            throw new UnsupportedProgram(node);
          break;
        case 'Declare':
        case 'Assign':
        case 'AddTo':
          add(node, 'write', args[0]);
          if (head === 'AddTo') targets.delete(args[0]);
          break;
        case 'DefineFunction': {
          const index = plan.references.get(args[0]);
          const params = operands(args[1]).slice(1);
          if (index === undefined || arities.has(index))
            throw new UnsupportedProgram(
              node,
              'Expected a single host definition.'
            );
          arities.set(
            index,
            params.length === 1 && stringValue(params[0]) === '() -> unknown'
              ? 0
              : params.length
          );
          if (node === top && prelude) functions.push(node);
          // The block emitter checks the attributes. A description is data.
          visit(args[0], node);
          visit(args[1], node);
          return;
        }
        case 'Function':
          if (outer !== 'DefineFunction') throw new UnsupportedProgram(node);
          add(node, 'call');
          break;
        case 'Loop':
          if (args.length > 2) throw new UnsupportedProgram(node);
          if (args.length === 2) {
            const domain = operand(args[1], 2);
            if (
              operator(args[1]) !== 'Element' ||
              domain === null ||
              operator(domain) !== 'Range'
            )
              throw new UnsupportedProgram(node);
            loopDomains.add(domain);
          }
          add(node, 'loop');
          break;
        case 'Range':
          // Ordinary membership also uses Element but bypasses the loop checks.
          if (!loopDomains.has(node) || args.length !== 3)
            throw new UnsupportedProgram(node);
          break;
        case 'Print':
          if (prelude && node !== top)
            throw new UnsupportedProgram(
              node,
              'Print has no publishable value.'
            );
          add(node, 'print');
          break;
        case 'RuntimeError':
          if (
            node !== top ||
            args.length !== 1 ||
            stringValue(args[0]) === null
          )
            throw new UnsupportedProgram(node);
          add(node, 'diagnostic');
          break;
      }
      for (const child of args) visit(child, node);
    }
    add(top, 'statement');
    visit(top);
  }
  // Check after the walk so a call may precede its definition. Missing
  // arguments would otherwise reach a publication site as undefined.
  for (const [call, index] of calls)
    if (operands(call).length !== arities.get(index))
      throw new UnsupportedProgram(
        call,
        'Expected a matching host call arity.'
      );
  if (listBindings.size)
    for (const [node, index] of plan.references)
      if (listBindings.has(index) && !targets.has(node))
        throw new UnsupportedProgram(
          node,
          'A prelude list can only be published.'
        );
  function id(node: Node, role: Role) {
    const index = ids.get(node)?.get(role);
    if (index === undefined)
      throw new UnsupportedProgram(node, 'Missing host site.');
    return index;
  }
  return {
    sites: Object.freeze(sites),
    id,
    functions,
    oversized,
    prelude,
    scalar,
    writes: options.writes,
    statements: options.statements,
    loops:
      limits.elements !== undefined ||
      limits.iterations !== undefined ||
      limits.timeMs !== undefined ||
      limits.cancellation,
    calls:
      limits.recursion !== undefined ||
      limits.timeMs !== undefined ||
      limits.cancellation,
    limits,
  };
}
export type HostPlan = ReturnType<typeof hostPlan>;

function failure(message: string): Failure {
  return { kind: 'link-failure', message };
}

export function hostArtifact(
  plan: HostPlan,
  names: string[],
  code: string,
  invoke: (inputs: Record<string, number>, host: unknown) => unknown
): HostArtifact {
  const { sites, limits } = plan;
  const prints = sites.some((s) => s.role === 'print');
  const inputs = Object.freeze([...names]);
  return Object.freeze({
    sites,
    inputs,
    code,
    link(env: HostEnvironment) {
      const { log, statement, write, diagnostic, complete, signal } = env;
      if (
        (!plan.statements && statement !== undefined) ||
        (!plan.writes && write !== undefined)
      )
        return failure('Compile with the requested observations.');
      if (
        (prints && typeof log !== 'function') ||
        (plan.statements && typeof statement !== 'function') ||
        (plan.writes && typeof write !== 'function') ||
        (diagnostic !== undefined && typeof diagnostic !== 'function') ||
        (complete !== undefined && typeof complete !== 'function') ||
        (limits.cancellation && typeof signal?.aborted !== 'boolean') ||
        (signal !== undefined && !limits.cancellation)
      )
        return failure('Missing execution service.');
      const slots = inputs.map((name) => env.inputs?.[name]);
      function read() {
        const values: Record<string, number> = Object.create(null);
        for (const [i, name] of inputs.entries()) {
          const slot = slots[i];
          if (
            !slot ||
            !env.inputs ||
            !Object.hasOwn(env.inputs, name) ||
            env.inputs[name] !== slot ||
            slot.type !== 'real'
          )
            return;
          const value = slot.value;
          if (!Number.isFinite(value)) return;
          values[name] = value;
        }
        return values;
      }
      if (!read()) return failure('Expected finite real inputs.');
      function run(): HostOutcome {
        const values = read();
        if (
          !values ||
          env.log !== log ||
          env.statement !== statement ||
          env.write !== write ||
          env.diagnostic !== diagnostic ||
          env.complete !== complete ||
          env.signal !== signal
        )
          return failure('Stale or incompatible link.');
        let active = sites[0];
        const deadline =
          limits.timeMs === undefined
            ? Infinity
            : globalThis.performance.now() + limits.timeMs;
        let passes = 0;
        let depth = 0;
        const diagnostics: Diagnostic[] = [];
        let finalError: Diagnostic | undefined;
        const snapshot: Snapshot | undefined = plan.prelude
          ? {
              values: Object.create(null),
              functions: structuredClone(plan.functions),
            }
          : undefined;
        let stopped: HostOutcome | undefined;
        function stop(reason: HostOutcome): never {
          stopped = reason;
          throw reason;
        }
        function exhaust(limit: Limit): never {
          return stop({ kind: 'exhausted', limit, site: active });
        }
        function check(id: number) {
          active = sites[id];
          if (signal?.aborted) stop({ kind: 'cancelled', site: active });
          if (deadline !== Infinity && globalThis.performance.now() >= deadline)
            exhaust('timeMs');
        }
        const host = {
          begin(id: number) {
            passes = 0;
            check(id);
          },
          end(id: number, value: unknown) {
            check(id);
            statement!(
              active,
              Array.isArray(value) ? Object.freeze(value) : value
            );
            check(id);
            return value;
          },
          write(id: number, value: unknown) {
            check(id);
            write!(active, Array.isArray(value) ? Object.freeze(value) : value);
            check(id);
            return value;
          },
          oversized() {
            exhaust('elements');
          },
          save(name: string, value: unknown) {
            if (Array.isArray(value)) {
              snapshot!.values[name] = Object.freeze(value);
              return;
            }
            if (typeof value !== 'number' && typeof value !== 'boolean')
              throw new TypeError('Expected a scalar prelude value.');
            snapshot!.values[name] = value;
          },
          log(id: number, line: string) {
            check(id);
            log!(active, line);
            check(id);
          },
          error(id: number, error: Error, final: boolean) {
            check(id);
            const item = { site: active, message: error.message };
            if (final && !plan.prelude) finalError = item;
            else {
              diagnostics.push(item);
              diagnostic?.(active, item.message);
              check(id);
              if (plan.prelude) stop({ kind: 'diagnostic', diagnostic: item });
            }
            return error;
          },
          charge(id: number, count: number) {
            check(id);
            if (count > (limits.elements ?? Infinity)) exhaust('elements');
            passes += count;
            if (passes > (limits.iterations ?? Infinity)) exhaust('iterations');
          },
          tick(id: number) {
            check(id);
            if (++passes > (limits.iterations ?? Infinity))
              exhaust('iterations');
          },
          enter(id: number) {
            check(id);
            if (++depth > (limits.recursion ?? Infinity)) exhaust('recursion');
          },
          leave() {
            depth--;
          },
          count(id: number, start: number, end: number, step: number) {
            check(id);
            const count = rangeCount(start, end, step);
            if (count > (limits.elements ?? Infinity)) exhaust('elements');
            if (!Number.isSafeInteger(count))
              throw new RangeError('Expected a finite range.');
            return count;
          },
        };
        try {
          check(active.id);
          const value = invoke(values, host);
          check(active.id);
          complete?.(value);
          return {
            kind: 'completed',
            value,
            diagnostics,
            ...(finalError ? { finalError } : {}),
            ...(snapshot ? { snapshot } : {}),
          };
        } catch (cause) {
          return stopped ?? { kind: 'exception', cause, site: active };
        }
      }
      return { kind: 'linked' as const, run };
    },
  });
}
