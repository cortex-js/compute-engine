import { ComputeEngine, type Expression } from '../compute-engine.js';
import { getStandardLibrary } from '../compute-engine/library/library.js';
import { prepareScalarValueCall } from '../compute-engine/boxed-expression/scalar-value-call.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import { operands, operator, symbol } from '../math-json/utils.js';
import { canonicalLibraryName, GRAMMAR_CONSTRUCTS } from './library-names.js';
import { HARD_RESERVED_WORDS } from './reserved-words.js';
import type { FunctionSignature } from '../common/type/types.js';
import { overloadArms } from '../compute-engine/boxed-expression/overload.js';
import { UnsupportedProgram } from './machine-patterns.js';
import {
  boxMachineReal,
  readMachineScalar,
  scalarBoundary,
} from './machine-scalar-boundary.js';

type Definition = NonNullable<Expression['operatorDefinition']>;
type Scalar = (...args: number[]) => number | boolean;
type Member = {
  signature: string;
  evaluate: NonNullable<Definition['evaluate']>;
};
type Sample = { args: readonly number[]; expected: number | boolean };
type Native = {
  name: string;
  abi: 1;
  arity: number;
  result: 'real' | 'boolean';
  create: () => Scalar;
};
type Family = {
  contract: 'scalar-v1';
  definitions: Readonly<Record<string, Member>>;
  cases: Readonly<Record<string, readonly Sample[]>>;
  native?: readonly Native[];
};

export type ScalarSite = NonNullable<ReturnType<typeof scalarBoundary>> & {
  name: string;
  implementation: string;
  native: boolean;
};

export type ScalarProvider = {
  readonly catalog: ScalarCatalog;
  readonly core?: () => ComputeEngine;
  readonly native?: Readonly<Record<string, () => Scalar>>;
  readonly signal?: AbortSignal;
};

// Shared with the inventory. Passing these shape checks is necessary
// for scalar-v1. Only the catalog can attest a family and verify its cases.
export function scalarDefinitionBarriers(def: Definition) {
  const reasons: string[] = [];
  if (def.scoped) reasons.push('scope');
  if (def.lazy) reasons.push('lazy');
  if (def._mapsEveryOperand) reasons.push('threading');
  if (def.threadsConditionals) reasons.push('conditional-threading');
  if (def.effects?.length) reasons.push('effects');
  return reasons;
}

export function scalarArmBarriers(arm: FunctionSignature) {
  const reasons: string[] = [];
  if (arm.effects?.length) reasons.push('arm-effects');
  if (arm.optArgs || arm.variadicArg) reasons.push('variable-arity');
  if (arm.typeParams) reasons.push('generic');
  if (!arm.args?.length || arm.args.some((arg) => arg.type !== 'real'))
    reasons.push('input-codec');
  if (arm.result !== 'real' && arm.result !== 'boolean')
    reasons.push('result-codec');
  return reasons;
}

// A private build-time capability. Only audited, synchronous, pure families
// whose handlers are total on finite reals may use this loader. Arbitrary
// engine definitions never acquire the contract from a purity flag.
export class ScalarCatalog {
  readonly #definitions: Readonly<Record<string, Member>>;
  readonly #native: Readonly<Record<string, () => Scalar>>;
  readonly #samples: { name: string; sample: Sample }[] = [];
  readonly #providers = new WeakSet<ScalarProvider>();
  #current = true;

  constructor({ contract, definitions, cases, native = [] }: Family) {
    if (contract !== 'scalar-v1') throw new TypeError('Unattested family.');
    const standard = new ComputeEngine({ precision: 'machine' });
    const table: Record<string, Member> = Object.create(null);
    for (const [name, def] of Object.entries(definitions)) {
      if (
        !/^[A-Za-z][A-Za-z0-9]*$/.test(name) ||
        standard.lookupDefinition(name) ||
        canonicalLibraryName(name) ||
        GRAMMAR_CONSTRUCTS.has(name) ||
        HARD_RESERVED_WORDS.has(name) ||
        Object.hasOwn(Object.prototype, name)
      )
        throw new TypeError('Reserved library name `' + name + '`.');
      if (
        Object.keys(def).some((k) => k !== 'signature' && k !== 'evaluate') ||
        typeof def.signature !== 'string' ||
        typeof def.evaluate !== 'function' ||
        def.evaluate.constructor.name === 'AsyncFunction' ||
        !Object.hasOwn(cases, name) ||
        !cases[name].length
      )
        throw new TypeError('Expected a tested synchronous scalar definition.');
      table[name] = Object.freeze({
        signature: def.signature,
        evaluate: def.evaluate,
      });
    }
    this.#definitions = Object.freeze(table);
    const factories: Record<string, () => Scalar> = Object.create(null);
    for (const { name, arity, result, abi, create } of native) {
      const key = name + '/' + arity;
      if (
        !Object.hasOwn(table, name) ||
        Object.hasOwn(factories, key) ||
        abi !== 1 ||
        typeof create !== 'function' ||
        !cases[name].some(
          ({ args, expected }) =>
            args.length === arity &&
            result === (typeof expected === 'boolean' ? 'boolean' : 'real')
        )
      )
        throw new TypeError('Invalid native scalar registration.');
      factories[key] = create;
    }
    this.#native = Object.freeze(factories);
    const ce = this.engine();
    for (const name of Object.keys(table)) {
      const binding = ce.lookupDefinition(name);
      if (!binding || !('operator' in binding))
        throw new TypeError('Missing scalar definition.');
      const def = binding.operator;
      const t = def.signature.type;
      const arms =
        typeof t !== 'string' && t.kind === 'signature' ? [t] : overloadArms(t);
      if (
        scalarDefinitionBarriers(def).length ||
        !arms ||
        arms.some(
          (arm) =>
            scalarArmBarriers(arm).length ||
            !cases[name].some(({ args }) => args.length === arm.args?.length)
        )
      )
        throw new TypeError('Expected tested, pure, fixed real signatures.');
      // Every supported argument is real. Arity uniquely identifies the
      // declared arm in this ABI, even when a later revision reorders it.
      const results = new Map(
        arms.map((arm) => [arm.args!.length, arm.result])
      );
      if (results.size !== arms.length)
        throw new TypeError('Ambiguous scalar signature.');
      for (const { args, expected } of cases[name]) {
        const result = typeof expected === 'boolean' ? 'boolean' : 'real';
        const values = [...args];
        if (
          results.get(values.length) !== result ||
          !values.every(Number.isFinite)
        )
          throw new TypeError('Unexpected scalar test case.');
        this.#samples.push({ name, sample: { args: values, expected } });
      }
    }
    Object.freeze(this);
  }

  /** Run as part of library validation, never during compilation or link. */
  validate() {
    const ce = this.engine();
    for (const {
      name,
      sample: { args, expected },
    } of this.#samples) {
      const call = prepareScalarValueCall(ce, name, args.length);
      const value = readMachineScalar(
        call(args.map((x) => boxMachineReal(ce, x))),
        typeof expected === 'boolean' ? 'boolean' : 'real'
      );
      const native = this.#native[name + '/' + args.length];
      if (
        !Object.is(value, expected) ||
        (native && !Object.is(native()(...args), value))
      )
        throw new TypeError('Scalar conformance failed for ' + name + '.');
    }
  }

  has(name: string) {
    return Object.hasOwn(this.#definitions, name);
  }

  engine() {
    return new ComputeEngine({
      precision: 'machine',
      libraries: [
        ...getStandardLibrary(),
        { name: 'epsil-scalars', definitions: this.#definitions },
      ],
    });
  }

  retire() {
    this.#current = false;
  }

  provider({
    core = true,
    native = true,
    signal,
  }: {
    core?: boolean;
    native?: boolean;
    signal?: AbortSignal;
  } = {}): ScalarProvider {
    const provider = Object.freeze({
      catalog: this,
      core: core ? () => this.engine() : undefined,
      native: native ? this.#native : undefined,
      signal,
    });
    this.#providers.add(provider);
    return provider;
  }

  planner(ce: ComputeEngine, names: readonly string[]) {
    const definitions = new Map<string, Definition>();
    for (const name of Object.keys(this.#definitions)) {
      const def = ce.lookupDefinition(name);
      if (!def || !('operator' in def))
        throw new TypeError('Missing scalar definition.');
      definitions.set(name, def.operator);
    }
    const inputs = new Map(
      names.map((name) => [ce.symbol(name).valueDefinition!, name])
    );
    return (
      node: Node,
      checked: Expression | undefined
    ): ScalarSite | undefined => {
      const name = operator(node);
      const installed = definitions.get(name);
      if (!installed) return;
      const evidence = checked && scalarBoundary(checked, installed, inputs);
      const raw = operands(node);
      if (
        !evidence ||
        evidence.slots.length !== raw.length ||
        raw.some((op, i) => symbol(op) !== evidence.slots[i])
      )
        throw new UnsupportedProgram(
          node,
          'Expected a fixed scalar call on real inputs.'
        );
      const native = Object.hasOwn(
        this.#native,
        name + '/' + evidence.slots.length
      );
      const implementation =
        (native ? 'native/' : 'core/') + name + '/' + evidence.arm;
      return Object.freeze({ ...evidence, name, implementation, native });
    };
  }

  link(
    sites: readonly { node: Node; site: ScalarSite }[],
    provider?: ScalarProvider
  ) {
    if (!provider || !this.#providers.has(provider) || !this.#current)
      throw new TypeError('Expected a current scalar provider.');
    const { signal } = provider;
    let engine: ComputeEngine | undefined;
    const slots = new Map<string, Scalar>();
    const finite = new Set<string>();
    const calls = sites.map(({ node, site }) => {
      const { name, implementation, native, result } = site;
      for (const input of site.slots) finite.add(input);
      let fn = slots.get(implementation);
      if (!fn) {
        if (native) {
          if (!provider.native) throw new TypeError('Missing native provider.');
          fn = provider.native[name + '/' + site.slots.length]();
        } else {
          if (!provider.core) throw new TypeError('Missing Core provider.');
          const ce = (engine ??= provider.core());
          const call = prepareScalarValueCall(ce, name, site.slots.length);
          fn = (...args) =>
            readMachineScalar(
              call(args.map((x) => boxMachineReal(ce, x))),
              result
            );
        }
        if (typeof fn !== 'function')
          throw new TypeError('Missing scalar service.');
        slots.set(implementation, fn);
      }
      const execute = fn;
      const range =
        typeof node === 'object' && 'sourceOffsets' in node
          ? node.sourceOffsets
          : undefined;
      return (...args: number[]) => {
        try {
          signal?.throwIfAborted();
          const value = execute(...args);
          signal?.throwIfAborted();
          if (typeof value !== (result === 'real' ? 'number' : 'boolean'))
            throw new TypeError('Unexpected scalar result.');
          return value;
        } catch (cause) {
          throw Object.assign(
            new Error('Scalar service failed: ' + name, { cause }),
            {
              range: range && [...range],
            }
          );
        }
      };
    });
    return {
      finite,
      calls: Object.freeze(calls),
      check: () => {
        signal?.throwIfAborted();
        if (!this.#current) throw new TypeError('Stale scalar provider.');
      },
    };
  }
}
