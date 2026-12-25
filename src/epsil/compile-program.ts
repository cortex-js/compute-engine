/**
 * Private whole-program compiler.
 * Each invocation owns its locals. The host supplies real inputs and
 * links the numerical, console and symbolic services the source needs.
 */
import type { ListProviders } from '../compute-engine/compilation/javascript-list-providers.js';
import type { ScalarCatalog, ScalarProvider } from './machine-catalog.js';
import { inputSlots } from './machine-scalar-boundary.js';
import { writtenText } from '../common/program-names.js';
import { ComputeEngine } from '../compute-engine.js';
import {
  isFunction,
  isString,
  isSymbol,
} from '../compute-engine/boxed-expression/type-guards.js';
import { isMintedConstructor } from '../compute-engine/type-constructors.js';
import { isEffectSubset } from '../common/type/effects.js';
import { resolveTypeAlias } from '../common/type/utils.js';
import type { MathJsonExpression as Node } from '../math-json/types.js';
import {
  operand,
  operands,
  operator,
  stringValue,
  symbol,
} from '../math-json/utils.js';
import {
  sliceProgram,
  tables,
  type SliceOptions,
} from '../compute-engine/compilation/ir/index.js';
import {
  type ArrayUse,
  entryOf,
  recursiveFunctions,
} from '../compute-engine/compilation/ir/ir.js';
import { Decline } from '../compute-engine/compilation/ir/lower-context.js';
import { printJavaScript } from '../compute-engine/compilation/ir/print-js.js';
import {
  createSysRuntime,
  twoStageRunner,
} from '../compute-engine/compilation/javascript-runtime.js';
import { condition as conditionText } from '../compute-engine/compilation/text-runtime.js';
import { parseEpsil } from './parse-epsil.js';
import {
  isUnownedLibraryFunction,
  resolveLibraryNames,
} from './resolve-library-names.js';
import { staticDiagnostics, type EffectSummary } from './static-diagnostics.js';
import { FatalParsingError } from './diagnostics.js';
import { epsilDiagnosticMessage } from './diagnostic-message.js';
import { islandBarrier } from './program-islands.js';
import type { Island } from './latex-islands.js';
import {
  parseEngineProgram,
  programTreeSites,
  type EpsilProgramSites,
} from './program-sites.js';
import type { SymbolicServices, SymbolicValue } from './program-runtime.js';
import {
  hostPlan,
  hostArtifact,
  type HostOptions,
  type HostCompilation,
} from './machine-host.js';
import { linkMachineLog, verifyMachinePlan } from './machine-plan.js';
import type { EquationServices } from './machine-core-calls.js';
import { planWords } from './machine-words.js';
import type { MachineSelection } from './machine-selection.js';
import { lowerMachineProgram, UnsupportedProgram } from './machine-program.js';
import { installConstants } from './program-constants.js';
import { lowerEffects, UnsupportedEffect } from './program-effects.js';
import {
  linkSymbolic,
  symbolicTail,
  UnsupportedSymbolic,
  type SymbolicTail,
} from './program-symbolic.js';

type Values = Record<string, number>;
type ProgramValue = SymbolicValue | string | string[];
type Runtime = EquationServices & {
  scalars?: ScalarProvider;
  symbolic?: Partial<SymbolicServices>;
  print?: (value: number) => void;
  /** One formatted console line from a procedure. */
  log?: (line: string) => void;
  /** Throw to cancel at statement entry, in a loop of that statement
   * (the range repeats), or at program exit. */
  check?: (start: number, end: number) => void;
};
type Range = [number, number];

type Compilation<T = ProgramValue> =
  | {
      kind: 'compiled';
      program: {
        code: string;
        services: readonly string[];
        selection?: MachineSelection;
        link(runtime?: Runtime): { run(values?: Values): T };
      };
    }
  | { kind: 'invalid' | 'declined'; message: string; range: Range };

// The value of Print is never consumed. The private row is effectful even
// when its argument is constant. Only the entry can call the service.
const profile: SliceOptions = {
  target: 'javascript',
  constantFold: false,
  extend: {
    rows: [
      {
        head: 'Print',
        arity: 1,
        signatures: [[['real'], 'real', 'epsil.print']],
        threads: false,
        effect: 'effectful',
      },
    ],
    // These objects cannot escape the invocation. Keep the shared IR's
    // ordering of reads and stores, with ordinary machine values in slots.
    spellings: {
      'epsil.print': '_print($0)',
      'obj.new': '_objects[$1]($0)',
      'obj.integer': '$0[$1]',
      'obj.real': '$0[$1]',
      'obj.store': '($0[$1] = $2)',
      'obj.store.real': '($0[$1] = $2)',
    },
  },
};

function rangeOf(node: Node | undefined, source: string): Range {
  return (
    (typeof node === 'object' && 'sourceOffsets' in node
      ? node.sourceOffsets
      : undefined) ?? [0, source.length]
  );
}

/** Give, in place, the text of each string literal of `node` the form in which
 * the engine stores it. The compiled code and the plan read the text from this
 * tree, and compare it with strings of the engine. */
function conditionLiterals(node: Node): void {
  if (typeof node !== 'object' || node === null) return;
  if ('str' in node) {
    const text = conditionText(node.str);
    if (text !== node.str) (node as { str: string }).str = text;
  } else for (const child of operands(node)) conditionLiterals(child);
}

// The parser stores doc comments alongside semantic attributes such as
// hold. Erase only a lone description, after diagnostics and site analysis.
function eraseFunctionDoc(node: Node, source: string): Node {
  if (operator(node) !== 'DefineFunction' || operands(node).length !== 3)
    return node;
  const [name, literal, attrs] = operands(node);
  if (operator(attrs) !== 'Dictionary' || operands(attrs).length !== 1)
    return node;
  const pair = operand(attrs, 1);
  if (
    operator(pair) !== 'KeyValuePair' ||
    symbol(operand(pair, 1)) !== 'description' ||
    stringValue(operand(pair, 2)) === null
  )
    return node;
  return {
    fn: ['DefineFunction', name, literal],
    sourceOffsets: rangeOf(node, source),
  };
}

type ProgramOptions = {
  inputs?: Record<string, 'real'>;
  checkpoints?: boolean;
};

type StructuredOptions = {
  catalog?: ScalarCatalog;
  listProviders?: ListProviders;
  experimentalWords?: boolean;
  inspectSelection?: boolean;
};

export function compileEpsil(
  source: string,
  options: ProgramOptions & StructuredOptions & { structured: true }
): Compilation<unknown>;
export function compileEpsil(
  source: string,
  options?: ProgramOptions
): Compilation;
export function compileEpsil(
  source: string,
  options?: ProgramOptions
): Compilation<unknown> {
  const result = compileProgram(source, options);
  return result.kind === 'compiled'
    ? result
    : { ...result, message: writtenText(result.message) };
}

function compileProgram(
  source: string,
  {
    inputs = {},
    checkpoints = false,
    structured = false,
    experimentalWords = false,
    inspectSelection = false,
    catalog,
    listProviders,
  }: ProgramOptions & StructuredOptions & { structured?: boolean } = {}
): Compilation<unknown> {
  return compileUnit(
    source,
    inputs,
    checkpoints,
    undefined,
    structured,
    undefined,
    { experimentalWords, inspectSelection, catalog, listProviders }
  );
}

type Cell = {
  types: string[];
  prepare(
    ast: Node,
    sites: EpsilProgramSites,
    ce: ComputeEngine
  ): {
    tree: Node;
    slots: string[];
    reserved: Set<string>;
  };
};

/** The cell front end resolves surrounding bindings before static analysis. */
export function compileTree(
  source: string,
  inputs: Record<string, 'real'>,
  checkpoints: boolean,
  cell?: Cell
): Compilation {
  return compileUnit(source, inputs, checkpoints, cell, false);
}

export function compileHostProgram(
  source: string,
  options: HostOptions = {}
): HostCompilation {
  return compileUnit(
    source,
    options.inputs ?? {},
    false,
    undefined,
    true,
    options
  );
}

function compileUnit(
  source: string,
  inputs: Record<string, 'real'>,
  checkpoints: false,
  cell: undefined,
  structured: true,
  host: HostOptions
): HostCompilation;
function compileUnit(
  source: string,
  inputs: Record<string, 'real'>,
  checkpoints: boolean,
  cell: Cell | undefined,
  structured: false
): Compilation;
function compileUnit(
  source: string,
  inputs: Record<string, 'real'>,
  checkpoints: boolean,
  cell: Cell | undefined,
  structured: boolean,
  host?: undefined,
  options?: StructuredOptions
): Compilation<unknown>;
function compileUnit(
  source: string,
  inputs: Record<string, 'real'>,
  checkpoints: boolean,
  cell: Cell | undefined,
  structured: boolean,
  host?: HostOptions,
  {
    experimentalWords,
    inspectSelection,
    catalog,
    listProviders,
  }: StructuredOptions = {}
): Compilation<unknown> | HostCompilation {
  // Program canonicalization installs definitions even if lowering later
  // declines. Never box in the host's engine.
  const ce = catalog?.engine() ?? new ComputeEngine({ precision: 'machine' });
  const names = Object.keys(inputs);
  for (const name of names) {
    if ((host && ce.lookupDefinition(name)) || catalog?.reservesInput(name))
      return {
        kind: 'declined',
        message: 'An input shadows a library name.',
        range: [0, source.length],
      };
    try {
      ce.declare(name, 'real');
    } catch (cause) {
      if (!host) throw cause;
      return {
        kind: 'declined',
        message: 'Invalid input name.',
        range: [0, source.length],
      };
    }
  }
  const scalar = catalog?.planner(ce, names);
  let temporary: string | undefined;
  try {
    const islands: Island[] = [];
    // Host dependency analysis only tracks Epsil identifiers, so host
    // programs keep the plain parser that rejects LaTeX islands.
    const [parsed, diagnostics] =
      structured && !host && !cell && !checkpoints
        ? parseEngineProgram(
            ce,
            source,
            { isLibraryFunction: (name) => !!catalog?.has(name) },
            islands
          )
        : parseEpsil(source, undefined, {
            isLibraryFunction: (name) =>
              catalog?.has(name) || isUnownedLibraryFunction(ce, name),
            typeNames: [...ce._typeResolver.names, ...(cell?.types ?? [])],
          });
    const sites = programTreeSites(ce, parsed, source, true, islands);
    if (sites.islands && !diagnostics.some((d) => d.severity === 'error')) {
      const { records } = sites.islands;
      const invalid = records.find((i) => i.error);
      if (invalid)
        return {
          kind: 'invalid',
          message: invalid.error!,
          range: invalid.range,
        };
      const unsupported = records.find((i) => islandBarrier(i, sites.bindings));
      if (unsupported)
        return {
          kind: 'declined',
          message: 'Cannot compile this LaTeX expression.',
          range: unsupported.range,
        };
    }
    let ast = resolveLibraryNames(parsed, source, ce);
    conditionLiterals(ast);
    let reserved = new Set(sites.bindings.map((b) => b.name));
    if (cell && !diagnostics.some((d) => d.severity === 'error')) {
      const prepared = cell.prepare(ast, sites, ce);
      ast = prepared.tree;
      reserved = prepared.reserved;
      for (const name of prepared.slots) {
        reserved.add(name);
        ce.declare(name, 'real');
        names.push(name);
      }
    }
    const capturedWrites =
      !cell &&
      sites.sites.some(
        (site) =>
          site.deferred &&
          (site.role === 'write' || site.role === 'read-write') &&
          sites.bindings[site.binding].kind === 'program'
      );
    // A lexical function literal loses the default arguments of a named
    // definition. Install the closed group together so calls between
    // helpers also use the engine's argument completion.
    const installGroup =
      capturedWrites ||
      (!cell &&
        operands(ast).some(
          (d) =>
            operator(d) === 'DefineFunction' &&
            operands(operand(d, 2))
              .slice(1)
              .some((p) => operator(p) === 'Optional')
        ));
    const effects: EffectSummary[] | undefined = installGroup ? [] : undefined;
    let observation: ReturnType<typeof hostPlan> | undefined;
    let machine: ReturnType<typeof lowerMachineProgram> | undefined;
    if (!diagnostics.some((d) => d.severity === 'error'))
      staticDiagnostics(ce, ast, source, diagnostics, {
        effects,
        onProgram:
          structured && !cell && !checkpoints
            ? (program, order) => {
                if (host?.policy === 'scalar' && diagnostics.length) return;
                const plan = verifyMachinePlan(
                  sites,
                  ast,
                  program,
                  order,
                  !!host,
                  scalar,
                  listProviders
                );
                if (host) observation = hostPlan(plan, host);
                const words =
                  experimentalWords && !host ? planWords(plan) : undefined;
                machine = lowerMachineProgram(
                  names,
                  plan,
                  observation,
                  words,
                  inspectSelection,
                  catalog
                );
              }
            : undefined,
      });
    const error = diagnostics.find((d) => d.severity === 'error');
    if (error)
      return {
        kind: 'invalid',
        message: epsilDiagnosticMessage(error),
        range: [error.range[0], error.range[1]],
      };

    if (host?.policy === 'scalar' && diagnostics.length) {
      const warning = diagnostics[0];
      return {
        kind: 'declined',
        message: epsilDiagnosticMessage(warning),
        range: [warning.range[0], warning.range[1]],
      };
    }
    const decline = (message: string, node?: Node): Compilation => ({
      kind: 'declined',
      message,
      range: rangeOf(node, source),
    });
    if (structured && !cell) {
      if (checkpoints)
        return decline('Structured programs do not support checkpoints.');
      if (!machine) return decline('Cannot prepare the program.');
      const { code, logs, runtime, equationServices, scalarSites } = machine;
      const run = twoStageRunner(
        createSysRuntime(),
        '',
        observation ? ['_', 'H', 'R'] : ['_', '_log', 'R'],
        '"use strict";\n' + code
      );
      if (observation)
        return {
          kind: 'compiled',
          program: hostArtifact(observation, names, code, (values, h) =>
            run(values, h, runtime())
          ),
        };
      return {
        kind: 'compiled',
        program: {
          code,
          ...(machine.selection ? { selection: machine.selection } : {}),
          services: [
            ...(logs.length ? ['log'] : []),
            ...equationServices,
            ...(scalarSites.length ? ['scalars'] : []),
          ],
          link({ log, check, nSolve, monicSolve, scalars }: Runtime = {}) {
            const services = { nSolve, monicSolve };
            for (const name of equationServices)
              if (typeof services[name] !== 'function')
                throw new TypeError('Expected a service for ' + name + '.');
            if (check)
              throw new TypeError(
                'Compile with checkpoints to use this service.'
              );
            const write = linkMachineLog(logs, log);
            const linked = scalarSites.length
              ? catalog!.link(scalarSites, scalars)
              : undefined;
            return {
              run(values = {}) {
                const slots = inputSlots(names, values, linked?.finite);
                linked?.check();
                return run(slots, write, runtime(services, linked?.calls));
              },
            };
          },
        },
      };
    }
    const statements = cell
      ? operands(ast)
      : operands(ast).map((s) => eraseFunctionDoc(s, source));
    const defs = statements.filter((s) => operator(s) === 'DefineFunction');
    const functions = new Set(defs.map((d) => symbol(operand(d, 1))));
    const types = statements.filter(
      (s) =>
        operator(s) === 'DeclareType' ||
        (!cell && operator(s) === 'DeclareSumType')
    );
    // The site walk precedes installation of the program's constructors.
    // Admit only the call heads minted by this scratch engine.
    const variants = new Set<string>();
    for (const t of types) {
      if (operator(t) !== 'DeclareSumType') continue;
      for (const tuple of operands(t).slice(1)) {
        if (operator(tuple) !== 'Tuple')
          return decline('Expected a concrete sum type.', t);
        const name = stringValue(operand(tuple, 1));
        if (
          !name ||
          variants.has(name) ||
          ce.lookupDefinition(name) ||
          sites.bindings.some((b) => b.name === name && b.kind !== 'unresolved')
        )
          return decline('Expected a distinct constructor name.', tuple);
        variants.add(name);
      }
    }
    if (!ce.box(['Program', ...types]).isValid)
      return decline('Cannot install the type declarations.');
    for (const name of variants) {
      if (
        !ce._typeResolver.resolve(name)?._sumOf ||
        !isMintedConstructor(ce.lookupDefinition(name))
      )
        return decline('Cannot resolve a sum constructor.');
    }

    // Named tuples and objects have an engine constructor. A record acquires a
    // constructor only through a function of the same name in the source.
    const nominals = new Set(variants);
    const records = new Set<string>();
    const objects = new Set<string>();
    for (const t of types) {
      if (operator(t) === 'DeclareSumType') continue;
      const name = symbol(operand(t, 1));
      const type = name && ce._typeResolver.resolve(name);
      if (!name || !type) return decline('Cannot resolve the type.', t);
      if (type.alias) continue;
      const def = type.def;
      if (
        cell ||
        type.typeParams?.length ||
        typeof def !== 'object' ||
        (def.kind !== 'record' &&
          def.kind !== 'object' &&
          !(def.kind === 'tuple' && def.elements.every((e) => e.name))) ||
        sites.bindings.some((b) => b.name === name && b.form !== 'type')
      )
        return decline('Expected a concrete named tuple, object or record.', t);
      if (def.kind === 'object') {
        if (
          !Object.values(def.elements).every(
            (field) =>
              field === 'integer' || field === 'real' || field === 'number'
          )
        )
          return decline('Expected an object with numeric fields.', t);
        objects.add(name);
      }
      if (def.kind === 'record') {
        records.add(name);
      } else if (
        functions.has(name) ||
        !isMintedConstructor(ce.lookupDefinition(name))
      )
        return decline('Expected an automatic constructor.', t);
      nominals.add(name);
    }

    // Check the original reads too. Folding an unbound x - x must not
    // silently turn a symbolic program into a closed numerical one.
    const free = new Map<number, string>();
    const constants =
      !cell && (installGroup || nominals.size > 0)
        ? installConstants(ce, statements, sites)
        : undefined;
    const usesNominal = new Set<Node>();
    const captures = new Set<Node>();
    for (const site of cell ? [] : sites.sites) {
      const binding = sites.bindings[site.binding];
      if (
        nominals.has(binding.name) &&
        (site.role === 'read' || site.role === 'reference')
      ) {
        const statement = statements[site.statement];
        if (
          site.role === 'read' &&
          records.has(binding.name) &&
          !functions.has(binding.name)
        )
          return decline('Expected a record constructor function.', statement);
        usesNominal.add(statement);
        continue;
      }
      if (
        site.deferred &&
        site.role !== 'reference' &&
        (binding.kind === 'program' || binding.kind === 'external') &&
        !(site.role === 'read' && constants?.has(site.binding)) &&
        !(installGroup && binding.form === 'function' && site.role === 'read')
      )
        captures.add(statements[site.statement]);
      if (
        binding.kind === 'unresolved' &&
        site.role === 'read' &&
        !site.deferred
      ) {
        free.set(site.start, binding.name);
        continue;
      }
      if (
        (binding.kind === 'unresolved' && site.role !== 'reference') ||
        (binding.kind === 'external' && site.role !== 'read') ||
        (binding.kind === 'program' && names.includes(binding.name))
      )
        return {
          kind: 'declined',
          message: `Cannot resolve \`${binding.name}\` as a local or a real input.`,
          range: [site.start, site.end],
        };
    }

    const body = statements.filter(
      (s) => !types.includes(s) && operator(s) !== 'DefineFunction'
    );
    if (functions.size !== defs.length)
      return decline('Multiple clauses of a function are not supported.');
    if (
      ['Print', 'Simplify', 'Expand', 'Add', 'Multiply'].some((h) =>
        functions.has(h)
      )
    )
      return decline('The program shadows a service.');
    if (!cell && defs.some((d) => NUMERICAL.has(symbol(operand(d, 1)) ?? '')))
      return decline('The program shadows a numerical operation.');
    const last = body.at(-1);
    if (
      last === undefined ||
      ['Declare', 'Assign', 'Print'].includes(operator(last))
    )
      return decline('A final expression is required.', last);

    // A captured write cannot be implemented by passing the current value
    // to a numerical function. Keep the mutable bindings in the entry.
    const procedures: Node[] = [];

    // The scalar IR checks a local annotation by lane. Resolve aliases only
    // after static diagnostics and before handing that check to the IR.
    for (const [index, step] of body.entries()) {
      if (operator(step) !== 'Declare') continue;
      const [name, annotation, ...rest] = operands(step);
      const type = stringValue(annotation);
      if (
        type &&
        types.some((t) => symbol(operand(t, 1)) === type) &&
        resolveTypeAlias(ce.type(type).type) === 'real'
      )
        body[index] = {
          fn: ['Declare', name, { str: 'real' }, ...rest],
          sourceOffsets: rangeOf(step, source),
        };
    }

    function fresh(base: string): string {
      let name = base;
      for (let k = 1; reserved.has(name) || ce.lookupDefinition(name); k++)
        name = `${base}${k}`;
      return name;
    }
    temporary = fresh('epsilResult');

    const unsupported = (
      node: Node,
      allowed?: 'Function' | 'Spread'
    ): Node | undefined => {
      const head = operator(node);
      if (!head) return nominals.has(symbol(node) ?? '') ? node : undefined;
      if (
        !nominals.has(head) &&
        !functions.has(head) &&
        !STRAIGHT_LINE.has(head)
      ) {
        if (cell || (head !== allowed && !NUMERICAL.has(head))) return node;
        if (head === 'N' && operands(node).length !== 1) return node;
      }
      // Only list literals splice into ListJoin. Call arguments and rest
      // parameters use the same Spread node but have different semantics.
      // Check the contents of spreads and callback bodies normally.
      const callback = head === 'Sort' || head === 'Count' || head === 'Filter';
      for (const [index, child] of operands(node).entries()) {
        // The engine puts named object arguments in declaration order.
        const problem = unsupported(
          objects.has(head) && operator(child) === 'NamedArgument'
            ? operands(child)[1]
            : child,
          head === 'List'
            ? 'Spread'
            : callback && index === 1
              ? 'Function'
              : undefined
        );
        if (problem !== undefined) return problem;
      }
      return undefined;
    };
    const outside = (node: Node) =>
      decline(
        `Unsupported operation \`${operator(node) || symbol(node)}\`.`,
        node
      );

    const helpers: Node[] = [];
    const contracts = new Map(effects?.map((e) => [e.name, e.effects]));
    const numerical = new Set<Node>();
    for (const d of defs) {
      const [name, literal] = operands(d);
      if (operator(literal) !== 'Function' || operands(d).length !== 2)
        return decline('Expected a simple function definition.', d);
      const [result, ...parameters] = operands(literal);
      const id = symbol(name)!;
      if (installGroup) {
        // A rejected definition can lack an arrow until evaluation
        // reports the effect mismatch. Never emit it as a procedure.
        const contract = contracts.get(id);
        if (!contract || contract === 'any')
          return decline(`Cannot verify the effects of \`${id}\`.`, d);
        if (capturedWrites && contract.includes('scope')) {
          procedures.push(d);
          continue;
        }
        if (captures.has(d))
          return decline('Pass numerical inputs as explicit arguments.', d);
      }
      for (const part of operands(literal)) {
        // Optional is parameter syntax. Check both its binding and its
        // default without permitting it in an expression.
        const problem =
          !cell && part !== result && operator(part) === 'Optional'
            ? (unsupported(operands(part)[0]) ?? unsupported(operands(part)[1]))
            : unsupported(part);
        if (problem !== undefined) return outside(problem);
      }
      if (installGroup) {
        if (ce.lookupDefinition(id))
          return decline('Expected a distinct numerical function name.', d);
        numerical.add(d);
        continue;
      }
      if (usesNominal.has(d) || records.has(id)) {
        // A block-local function cannot capture a constructor. Install a
        // closed definition beside its type so the existing function lowerer
        // sees both the signature and the engine's constructor identities.
        if (
          captures.has(d) ||
          ce.lookupDefinition(id) ||
          !ce.box(['Program', d]).isValid
        )
          return decline('Expected a closed function over a nominal type.', d);
        // A valid definition node does not guarantee that an ambiguous
        // constructor signature was installed.
        if (records.has(id) && !isMintedConstructor(ce.lookupDefinition(id)))
          return decline('Cannot install the record constructor.', d);
        continue;
      }
      let block = result;
      if (operator(result) === 'Typed') {
        const type = stringValue(operand(result, 2));
        const lane = type && resolveTypeAlias(ce.type(type).type);
        if (lane !== 'real' && (cell || lane !== 'integer'))
          return decline(
            cell
              ? 'Only a real result annotation can be erased.'
              : 'Expected a real or integer result annotation.',
            result
          );
        // A block-local function with a return marker cannot be lowered.
        // Transfer its contract to the last local instead. The IR must
        // prove the actual lane at every specialization, even for a call
        // whose result is discarded (an untyped parameter can be a record).
        const body = operands(result)[0];
        const steps = operands(body);
        if (operator(body) !== 'Block' || steps.length === 0)
          return decline('Expected a nonempty function body.', d);
        const value = steps[steps.length - 1];
        if (['Declare', 'Assign'].includes(operator(value)))
          return decline(
            lane === 'integer'
              ? 'An integer function needs a final expression.'
              : 'A real function needs a final expression.',
            value
          );
        block = [
          'Block',
          ...steps.slice(0, -1),
          {
            fn: ['Declare', temporary, { str: lane }, value],
            sourceOffsets: rangeOf(value, source),
          },
          temporary,
        ];
      }
      if (operator(block) !== 'Block') {
        if (cell) return decline('Expected a function body.', d);
        // The expression in f(x) = expr is the entire local body.
        block = ['Block', block];
      }
      helpers.push([
        'DefineFunction',
        name,
        ['Function', block, ...parameters],
      ]);
    }

    const kernels = new Map<string, (arity: number) => EntryPlan>();
    if (installGroup) {
      // Only calls from statements or procedures cross the real-valued
      // boundary. Within a numerical call the shared IR specializes
      // helpers on actual layouts.
      const roots = new Set<string>();
      for (const [index, { reads }] of sites.statements.entries()) {
        const statement = statements[index];
        const caller =
          operator(statement) === 'DefineFunction'
            ? symbol(operand(statement, 1))
            : undefined;
        for (const binding of reads) {
          const { name, form } = sites.bindings[binding];
          if (form !== 'function') continue;
          // A forward reference may have been checked before its
          // callee's effects were known.
          if (
            caller &&
            !isEffectSubset(contracts.get(name), contracts.get(caller))
          )
            return decline(
              `Cannot call \`${name}\` with these effects.`,
              statement
            );
          if (!numerical.has(statement)) roots.add(name);
        }
      }
      if (!ce.box(['Program', ...numerical]).isValid)
        return decline('Cannot install the numerical functions.');
      for (const helper of numerical) {
        const name = symbol(operand(helper, 1))!;
        if (
          records.has(name) &&
          !isMintedConstructor(ce.lookupDefinition(name))
        )
          return decline('Cannot install the record constructor.', helper);
        if (!capturedWrites || !roots.has(name)) continue;
        const params = operands(operand(helper, 2)).slice(1);
        kernels.set(name, (arity) => {
          if (
            arity > params.length ||
            params.slice(arity).some((p) => operator(p) !== 'Optional')
          )
            throw new UnsupportedEffect(helper);
          const args = params.slice(0, arity).map(() => {
            const key = fresh('epsilArgument');
            ce.declare(key, 'real');
            return key;
          });
          return lowerProgram(ce, args, [], [[name, ...args]], source);
        });
      }
    }
    if (capturedWrites) {
      return artifact({
        ...lowerEffects(
          ce,
          procedures,
          body,
          names,
          free,
          checkpoints,
          kernels
        ),
        names,
        ranges: checkpoints ? body.map((s) => rangeOf(s, source)) : undefined,
      });
    }

    // Restrict the source before canonicalization can remove an unused
    // operation. In particular there is no implicit interpreter fallback.
    const scalars = new Set(names);
    for (const binding of sites.bindings)
      if (binding.kind === 'program' && binding.form === 'variable')
        scalars.add(binding.name);
    const tail = cell
      ? undefined
      : symbolicTail(body, free, scalars, checkpoints);
    if (free.size) return decline('Cannot resolve a free symbol.');
    const prefix = tail ? body.slice(0, tail.start) : body;
    let prints = false;
    for (const s of prefix) {
      const print = operator(s) === 'Print';
      if (print && operands(s).length !== 1)
        return decline('Expected one real print argument.', s);
      prints ||= print;
      const problem = unsupported(print ? operands(s)[0] : s);
      if (problem !== undefined) return outside(problem);
    }

    return artifact(
      lowerProgram(ce, names, helpers, body, source, {
        tail,
        prints,
        marker: checkpoints ? fresh('epsilCheckpoint') : undefined,
      })
    );
  } catch (e) {
    if (host && e instanceof EvalError)
      return {
        kind: 'declined',
        message: 'Dynamic compilation is unavailable.',
        range: [0, source.length],
      };
    if (
      e instanceof UnsupportedProgram ||
      e instanceof UnsupportedSymbolic ||
      e instanceof UnsupportedEffect
    )
      return {
        kind: 'declined',
        message: e.message,
        range: rangeOf(e.node, source),
      };
    if (e instanceof FatalParsingError)
      return { kind: 'invalid', message: e.message, range: [0, source.length] };
    if (e instanceof RangeError && /call stack/.test(e.message))
      return {
        kind: 'declined',
        message: 'The program is too deeply nested to compile.',
        range: [0, source.length],
      };
    if (e instanceof Decline) {
      const result =
        temporary !== undefined &&
        isFunction(e.expr, 'Declare') &&
        isSymbol(e.expr.op1, temporary) &&
        isString(e.expr.op2)
          ? e.expr.op2.string
          : undefined;
      return {
        kind: 'declined',
        message: !result
          ? e.message
          : result === 'integer'
            ? 'Cannot prove that this result is an integer.'
            : 'Cannot prove that this result is real.',
        range: e.expr?.sourceOffsets ?? [0, source.length],
      };
    }
    throw e;
  }
}

// Only the standalone entry admits local control flow. The cell adapter
// relies on a straight-line sequence of publication events. Keep N and
// the loop in the slice so the backend checks their operands and scopes.
const NUMERICAL = new Set([
  'Match',
  'MatchCase',
  'Divide',
  'Mod',
  'Power',
  'Sqrt',
  'Sign',
  'Floor',
  'Round',
  'Log2',
  'Log',
  'Erfc',
  'N',
  'Abs',
  'Sin',
  'Cos',
  'Exp',
  'Ln',
  'GammaLn',
  'List',
  'Tuple',
  'ListFrom',
  'SetFrom',
  'Length',
  'Flatten',
  'Sum',
  'Max',
  'Dot',
  'Transpose',
  'Det',
  'Determinant',
  'IdentityMatrix',
  'Sort',
  'Count',
  'Filter',
  'First',
  'Last',
  'At',
  'ReplaceAt',
  'AddTo',
  'Equal',
  'NotEqual',
  'ApproxEqual',
  'NotApproxEqual',
  'LessEqual',
  'Greater',
  'GreaterEqual',
  'Less',
  'Not',
  'And',
  'Or',
  'If',
  'Loop',
  'Break',
  'Element',
  'Comprehension',
  'Range',
]);

const STRAIGHT_LINE = new Set([
  'Add',
  'Subtract',
  'Negate',
  'Multiply',
  'Field',
  'Dictionary',
  'KeyValuePair',
  'Declare',
  'Assign',
  'Block',
  'Typed',
]);

// Local objects share the IR's array metadata. The standalone entry has
// no engine to supply references, array storage or boxed object fields.
function objectFactories(use: ArrayUse | undefined): string {
  if (!use) return '';
  if (
    !use.objects?.length ||
    use.names.length ||
    use.refs.length ||
    use.makers.length ||
    use.objectRefs?.length ||
    use.cellAccess
  )
    throw new Decline('program', 'Expected only local objects.');

  // Only factories are shared across calls. Allocate even when the
  // positional payload is constant or shared by two constructions.
  const factories = use.objects.map(({ layout }) => {
    if (
      layout.fields.some(
        (f) => f.shape.length || (f.lane !== 'integer' && f.lane !== 'real')
      )
    )
      throw new Decline('program', 'Expected scalar object fields.');
    const fields = layout.names.map(
      (name, i) => `[${JSON.stringify(name)}]: p[${i}]`
    );
    return `p => ({ ${fields.join(', ')} })`;
  });
  return `const _objects = [${factories.join(', ')}];\n`;
}

function lowerProgram(
  ce: ComputeEngine,
  names: string[],
  helpers: Node[],
  body: Node[],
  source: string,
  {
    tail,
    prints,
    marker,
  }: {
    tail?: SymbolicTail;
    prints?: boolean;
    marker?: string;
  } = {}
): EntryPlan {
  // Rebox as lexical locals. Reusing the boxed operands of Program
  // would bind a read in a function to the engine's top-level variable,
  // bypassing later assignments to the block local.
  // Initializers read the enclosing bindings. The new locals make
  // host inputs available to the same capture analysis.
  const locals = names.map((n): Node => ['Declare', n, { str: 'real' }, n]);
  let options = profile;
  let steps = body;
  const count = tail?.numbers.length ?? 0;
  if (tail) {
    const output: Node =
      count > 1 ? ['List', ...tail.numbers] : (tail.numbers[0] ?? 0);
    steps = [...body.slice(0, tail.start), output];
  }
  if (marker) {
    // A vars read is an effectful IR operation. It survives even when
    // the statement itself folds away. Only compiler-owned identifiers
    // enter generated source. The ranges stay in side data.
    ce.declare(marker, 'real');
    options = { ...profile, vars: { [marker]: '_check()' } };
    steps = steps.flatMap((s) => [marker, s]);
  }
  const block = ce.box(['Block', ...locals, ...helpers, ...steps]);
  if (!block.isValid || block.type.type === 'error')
    throw new Decline(
      'program',
      'Cannot represent the program as a lexical block.'
    );
  const ir = sliceProgram(block, options);
  const entry = entryOf(ir);
  if (
    entry.literal ||
    entry.paramNames.some((n) => !names.includes(n)) ||
    entry.results.length !== 1 ||
    (count > 1
      ? entry.results[0].shape.length !== 1 ||
        entry.results[0].shape[0] !== count
      : entry.results[0].shape.length !== 0) ||
    !['real', 'integer'].includes(entry.results[0].lane) ||
    ir.record ||
    ir.assigns?.length ||
    ir.hosts?.length ||
    recursiveFunctions(ir.functions).size
  )
    throw new Decline(
      'program',
      'Expected a closed computation of a real value.'
    );
  const factories = objectFactories(ir.arrays);
  const { rows, syntax } = tables(options, ir);
  // Ask the printer for source only. Construct the entry once with a
  // per-call service argument so independent links can run reentrantly.
  const { code, preambleOnce } = printJavaScript(
    ir,
    rows,
    undefined,
    syntax,
    undefined,
    undefined,
    true
  );
  return {
    preamble: factories + preambleOnce,
    code: tail
      ? `(() => { const _numbers = ${count > 1 ? code : `[${code}]`};\n${tail.code} })()`
      : code,
    calls: tail?.calls,
    names,
    prints,
    ranges: marker ? body.map((s) => rangeOf(s, source)) : undefined,
  };
}

// Both paths use one link contract. A generated entry has no dependencies
// on the parser or the engine that prepared it.
type EntryPlan = {
  preamble?: string;
  code: string;
  names: string[];
  ranges?: Range[];
  calls?: SymbolicTail['calls'];
  symbols?: string[];
  prints?: boolean;
  logs?: boolean;
};

function artifact({
  preamble = '',
  code,
  names,
  ranges,
  calls,
  symbols = [],
  prints,
  logs,
}: EntryPlan): Compilation {
  const sys = createSysRuntime();
  const run = twoStageRunner(
    sys,
    preamble,
    ['_', '_print', '_check', '_services', '_log'],
    `return ${code};`
  );
  return {
    kind: 'compiled',
    program: {
      code: `${preamble}\n${code}`,
      services: [
        ...(prints ? ['print'] : []),
        ...(logs ? ['log'] : []),
        ...(symbols.length ? ['requireFree'] : []),
        ...(ranges ? ['check'] : []),
        ...(calls?.some((c) => c.freeName) ? ['requireFree'] : []),
        ...(calls ? ['owns', ...new Set(calls.map((c) => c.operation))] : []),
      ],
      link({ print, check, symbolic, log } = {}) {
        if (logs && typeof log !== 'function')
          throw new TypeError('This program requires a log service.');
        const requireFree = symbols.length
          ? symbolic?.requireFree?.bind(symbolic)
          : undefined;
        if (symbols.length && !requireFree)
          throw new TypeError('Missing symbolic service requireFree.');
        if (requireFree) symbols.forEach((name) => requireFree(name));
        const linked = calls ? linkSymbolic(calls, symbolic) : undefined;
        if (ranges && typeof check !== 'function')
          throw new TypeError('This program requires a checkpoint service.');
        if (!ranges && check)
          throw new TypeError('Compile with checkpoints to use this service.');
        if (prints && typeof print !== 'function')
          throw new TypeError('This program requires a print service.');
        return {
          run(values = {}) {
            const slots = inputSlots(names, values);
            linked?.validate();
            if (requireFree) symbols.forEach((name) => requireFree(name));
            const services = linked?.services;
            if (!ranges || !check)
              return run(
                slots,
                print,
                undefined,
                services,
                log
              ) as ProgramValue;
            // The IR already polls at loop chunk boundaries, including
            // in shared functions. The active statement owns those polls.
            // A synchronous host can re-enter through any linked instance.
            let index = 0;
            let ticks = 0;
            const previous = sys.tick;
            sys.tick = (passes = 1) => {
              ticks += passes;
              if (ticks < 1024) return;
              ticks %= 1024;
              check(...ranges[Math.max(0, index - 1)]);
            };
            try {
              const value = run(
                slots,
                print,
                () => check(...ranges[index++]),
                services,
                log
              );
              const end = ranges[ranges.length - 1][1];
              check(end, end);
              return value as ProgramValue;
            } finally {
              sys.tick = previous;
            }
          },
        };
      },
    },
  };
}
