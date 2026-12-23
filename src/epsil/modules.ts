import type { ComputeEngine, Expression } from '../compute-engine.js';
import type {
  ImportRequest,
  ImportResolver,
  Scope,
} from '../compute-engine/global-types.js';
import { isValueDef } from '../compute-engine/boxed-expression/definition-guards.js';
import {
  isDictionary,
  isFunction,
  isObjectOrArray,
} from '../compute-engine/boxed-expression/type-guards.js';
import {
  isLazyCallbackView,
  lazyViewActivationOf,
} from '../compute-engine/boxed-expression/lazy-view-context.js';
import {
  dropScopeRecords,
  isImportView,
} from '../compute-engine/import-views.js';
import { checkDeadline, frameExpired } from '../common/interruptible.js';
import {
  noteModuleRecordScope,
  noteModuleScope,
  registerModuleScope,
} from '../compute-engine/module-registry.js';
import type { MathJsonExpression } from '../math-json/types.js';
import { operand, operands, operator, symbol } from '../math-json/utils.js';
import {
  FatalParsingError,
  type DiagnosticMessage,
  type DiagnosticNote,
  type ParsingDiagnostic,
} from './diagnostics.js';
import { epsilDiagnosticMessage } from './diagnostic-message.js';
import {
  executeEpsil,
  type ExecuteEpsilModuleOptions,
  type ExecuteEpsilOptions,
} from './execute-epsil.js';
import { checkedProgramScope } from './check-epsil.js';
import { provisionalRegistryRollbackPoint } from '../compute-engine/boxed-expression/provisional-application.js';
import { islandParser } from './latex-islands.js';
import { parseEpsil } from './parse-epsil.js';
import { describeError } from './static-diagnostics.js';
import {
  programInterfaceOf,
  type ProgramImport,
  type ProgramInterface,
} from './program-interface.js';

//
// The loader of Epsil file modules: `from "./geometry.epsil" import area`.
// It finds the modules that a program imports, checks them, and runs each
// one once per session, in a scope of its own; the program then imports
// from those scopes through the resolver of the stage 1 `Import` operator.
// The design is `docs/plans/2026-12-10-ce2178-1-epsil-file-modules.md`.
//
// The loader reads no file: the host resolves a specifier to an identity
// and reads the source of an identity (`EpsilModuleHost`).
//

/** The answer of `EpsilModuleHost.resolve()`: the canonical identity of a
 * module, or the reason why the specifier names none. */
export type EpsilModuleResolution =
  | { id: string }
  | {
      error:
        'unsupported-specifier' | 'missing-import-base' | 'module-not-found';
    };

/**
 * What a host gives the loader: the identity of the module that a
 * specifier names, and the source of a module.
 */
export interface EpsilModuleHost {
  /** The canonical identity of the module that `specifier`, written in the
   * module `referrer`, names. `referrer` is the identity of the importing
   * module, or the `url` of the program that the host runs, or `undefined`
   * for a program with no location. Two specifiers that name one module
   * give one identity. */
  resolve(
    specifier: string,
    referrer: string | undefined
  ): EpsilModuleResolution;
  /** The source of the module `id`, or `undefined` when it has none. Needed
   * by `prepare()`. */
  read?(id: string): string | undefined;
  /** The source of the module `id`, or `undefined` when it has none. Needed
   * by `prepareAsync()`; `read()` serves it when it is absent. */
  readAsync?(id: string): Promise<string | undefined>;
}

/** The options of the runs of the modules of a session. */
export type EpsilModuleSessionOptions = Pick<
  ExecuteEpsilOptions,
  'parseLatex' | 'statementTimeLimitMs' | 'allocationLimit'
>;

/** The options of `prepare()` and `prepareAsync()`. */
export type EpsilModulePrepareOptions = {
  /** The location of the program, the referrer of its specifiers. */
  url?: string;
  /** The resolver of the imports of the program that name no source (the
   * names that the host supplies). */
  resolveImport?: ImportResolver;
};

/** The result of `prepare()`. */
export type EpsilModulePreparation = {
  /** The problems of the modules that the program imports, each one once, at
   * the first import item of the program that leads to it. Empty when every
   * module is ready. The diagnostics of the program itself are not here: the
   * run of the program reports them. */
  diagnostics: ParsingDiagnostic[];
  /** The source range of each import item of the program that a problem of
   * `diagnostics` prevents, also an item that is not the first one. The
   * check of the program with `resolveImport` can report such an item as an
   * `unresolved-import` or an `unsupported-import-all`: a host that shows
   * `diagnostics` leaves that second error out. */
  failedImports: [start: number, end: number][];
  /** The resolver to give the run of the program (`executeEpsil()`,
   * `resolveImport`). */
  resolveImport: ImportResolver;
};

/** A session of modules: each module runs once, and stays as it is for the
 * life of the session. */
export interface EpsilModuleSession {
  /** Load, check and run each module that the program `source` imports,
   * and the modules that they import. */
  prepare(
    source: string,
    options?: EpsilModulePrepareOptions
  ): EpsilModulePreparation;
  /** `prepare()`, with the sources read by `host.readAsync()`. */
  prepareAsync(
    source: string,
    options?: EpsilModulePrepareOptions & { signal?: AbortSignal }
  ): Promise<EpsilModulePreparation>;
}

/** The interface scopes of the modules that a checker built, by identity:
 * the source of the module and the interface scopes of the modules that it
 * imports, when the scope was built, and the first error of the static pass
 * that built it. */
type InterfaceCache = Map<
  string,
  {
    source: string;
    dependencies: Array<Scope | undefined>;
    scope: Scope | undefined;
    problem: Problem | undefined;
  }
>;

/** The parse of each module that a checker read, by identity: a module
 * whose source is the same is not parsed again. */
type ParseCache = Map<
  string,
  {
    source: string;
    program: MathJsonExpression | undefined;
    interface: ProgramInterface | undefined;
  }
>;

/** A module session, with the check of an editor
 * (`createEpsilModuleChecker()`). */
interface InternalModuleSession extends EpsilModuleSession {
  checkInterfaces(
    source: string,
    cache: InterfaceCache,
    options?: EpsilModulePrepareOptions
  ): EpsilModulePreparation;
  /** The names that `from specifier import all`, written in the program
   * `url`, brings (`epsilModuleExports()`). */
  exportsOf(
    specifier: string,
    url: string | undefined
  ): EpsilModuleExports | undefined;
}

/** The answer of `epsilModuleExports()` for a module that can be read. */
export type EpsilModuleExports = {
  /** The names that the module exports, which `import all` brings. */
  names: readonly string[];
  /** `true` when the module, or a module that it imports (by name, with
   * `import all` or as a namespace, directly or through other modules),
   * declares a `hold function`, which receives its arguments as written.
   * Any name of the module may then be one (`export const look = inspect`). */
  hasHoldFunction: boolean;
};

/** A checker of the imports of a program, for an editor: it reads the
 * modules and checks them, and runs none. */
export interface EpsilModuleChecker {
  /**
   * Read each module that the program `source` imports, and the modules
   * that they import, and check them with no Epsil code run: the parse,
   * rule M1, the specifiers, the cycles, the imported names and the static
   * check, whose first error fails the module in a run too. The
   * resolver of the result answers each import of a module that passed
   * with its interface scope: the definitions of the module with the types
   * that the static check gives them, and no value. Give it to
   * `checkEpsil()` and to the editor services (hover, completion, signature
   * help, inlay hints) as `resolveImport`.
   *
   * Each call reads the sources again, so an edit of a module is seen at
   * the next check. The interface scope of a module is kept while its
   * source and the interfaces of the modules that it imports are the same.
   * Rules M3 to M6 need a run, and are not checked.
   */
  check(
    source: string,
    options?: EpsilModulePrepareOptions
  ): EpsilModulePreparation;
  /** `epsilModuleExports()`, with the parses of the checker: a module whose
   * source did not change is not parsed again. Each call reads the sources
   * again. */
  exportsOf(
    specifier: string,
    options?: { url?: string }
  ): EpsilModuleExports | undefined;
}

/**
 * A checker of the imports of Epsil programs on the engine `ce`, for an
 * editor (design note `docs/plans/2026-12-10-ce2178-1-epsil-file-modules.md`,
 * section 8). Only `host.read()` is used.
 *
 * ```ts
 * const checker = createEpsilModuleChecker(ce, host);
 * const { diagnostics, resolveImport } = checker.check(source, { url });
 * checkEpsil(ce, source, { url, resolveImport });
 * ```
 */
export function createEpsilModuleChecker(
  ce: ComputeEngine,
  host: EpsilModuleHost,
  options?: Pick<EpsilModuleSessionOptions, 'parseLatex'>
): EpsilModuleChecker {
  const cache: InterfaceCache = new Map();
  const parses: ParseCache = new Map();
  return {
    check: (source, checkOptions) =>
      createSession(ce, host, options, parses).checkInterfaces(
        source,
        cache,
        checkOptions
      ),
    exportsOf: (specifier, exportOptions) =>
      createSession(ce, host, options, parses).exportsOf(
        specifier,
        exportOptions?.url
      ),
  };
}

/**
 * The names that each module that a program imports exports, read with no
 * Epsil code run: for a specifier written in the program `options.url`, the
 * names that `from specifier import all` brings, or `undefined` when the
 * import fails (a module that the host cannot resolve or read, a syntax
 * error, an import cycle, rule M1, or the same problem in a module that it
 * imports). The checks are those of `prepare()` before a module runs. The
 * names are the export list of the module, which holds each name that it
 * exports again (`export gain as level`): an `import all` in a module
 * exports nothing by itself. `hasHoldFunction` tells whether the module or
 * a module that it reaches declares a `hold function`. `epsil fix` reads
 * them (`fixEpsil()`, `moduleExports`).
 *
 * ```ts
 * const exportsOf = epsilModuleExports(ce, host, { url });
 * fixEpsil(source, { ce, moduleExports: exportsOf });
 * ```
 */
export function epsilModuleExports(
  ce: ComputeEngine,
  host: EpsilModuleHost,
  options?: Pick<EpsilModuleSessionOptions, 'parseLatex'> & { url?: string }
): (specifier: string) => EpsilModuleExports | undefined {
  const session = createSession(ce, host, options);
  return (specifier) => session.exportsOf(specifier, options?.url);
}

/** A problem of a module, reported at the import item that leads to it. */
type Problem = {
  message: DiagnosticMessage;
  notes: DiagnosticNote[];
  /** The object that identifies the problem, compared by reference, when it
   * is not this one: the problem that this one was copied from as it passed
   * through an import, or the failed resolution of a specifier. The notes do
   * not identify a problem: they depend on the way that leads to it. */
  origin?: object;
};

/** A module of a session. */
type ModuleRecord = {
  id: string;
  /** `undefined` when the host has no source for the identity. */
  source: string | undefined;
  program: MathJsonExpression | undefined;
  interface: ProgramInterface | undefined;
  /** The resolution of each specifier that the module writes. */
  resolutions: Map<string, EpsilModuleResolution>;
  /** `checking` while the check visits the module: a second visit is a
   * cycle. */
  status: 'loaded' | 'checking' | 'checked' | 'ready' | 'failed';
  failure?: Problem;
  /** The scope of the module, once it ran; in a checker, its interface
   * scope. */
  scope?: Scope;
  /** In a checker: the static pass of the module gave no scope. */
  noInterface?: true;
  /** In a checker: the first error that the static pass finds in the module,
   * or in a module that it imports. The module keeps its interface, so that
   * an editor still has the types of its names. */
  staticProblem?: Problem;
};

/**
 * A session of Epsil file modules on the engine `ce`: each module that a
 * program imports runs once, in a scope of its own whose parent is the
 * system scope, under the restrictions of a module (no host capability, no
 * write outside the module, no variable at its top level).
 *
 * ```ts
 * const session = createEpsilModuleSession(ce, host);
 * const prep = session.prepare(source, { url });
 * if (prep.diagnostics.length === 0)
 *   executeEpsil(ce, source, { url, resolveImport: prep.resolveImport });
 * ```
 */
export function createEpsilModuleSession(
  ce: ComputeEngine,
  host: EpsilModuleHost,
  options?: EpsilModuleSessionOptions
): EpsilModuleSession {
  return createSession(ce, host, options);
}

function createSession(
  ce: ComputeEngine,
  host: EpsilModuleHost,
  options?: EpsilModuleSessionOptions,
  parses?: ParseCache
): InternalModuleSession {
  const modules = new Map<string, ModuleRecord>();

  // The resolutions of `specifier` written in `referrer`, memoized by the
  // record of the referrer (the entry program has a map of its own).
  const resolve = (
    resolutions: Map<string, EpsilModuleResolution>,
    specifier: string,
    referrer: string | undefined
  ): EpsilModuleResolution => {
    let found = resolutions.get(specifier);
    if (found === undefined) {
      found = host.resolve(specifier, referrer);
      // The object identifies the problem of this specifier
      // (`Problem.origin`), and a host can return one constant for all.
      if (!('id' in found)) found = { error: found.error };
      resolutions.set(specifier, found);
    }
    return found;
  };

  /**
   * Read each module that the program reaches and that the session does not
   * hold yet. A generator, so that the synchronous and the asynchronous
   * routes share it: it yields an identity and receives its source.
   *
   * The walk visits every module that the program reaches, also the modules
   * that the session holds: a preparation that stopped (an abort, a read
   * that threw) can leave a module whose imports were not read, and the
   * next preparation reads them.
   */
  function* discover(
    entry: ProgramInterface,
    entryResolutions: Map<string, EpsilModuleResolution>,
    url: string | undefined
  ): Generator<string, void, string | undefined> {
    const queue: Array<
      [ProgramInterface, Map<string, EpsilModuleResolution>, string | undefined]
    > = [[entry, entryResolutions, url]];
    const visited = new Set<string>();
    while (queue.length > 0) {
      const [iface, resolutions, referrer] = queue.shift()!;
      for (const item of iface.imports) {
        if (item.specifier === undefined) continue;
        const found = resolve(resolutions, item.specifier, referrer);
        if (!('id' in found) || visited.has(found.id)) continue;
        visited.add(found.id);
        let record = modules.get(found.id);
        if (record === undefined) {
          const source = yield found.id;
          // Another preparation of the session may have read the module
          // while this one waited for the source: its record stays.
          record = modules.get(found.id);
          if (record === undefined) {
            record = loadRecord(found.id, source);
            modules.set(found.id, record);
          }
        }
        if (record.interface !== undefined)
          queue.push([record.interface, record.resolutions, record.id]);
      }
    }
  }

  /** The record of the module `id` with the source `source`, parsed. */
  const loadRecord = (id: string, source: string | undefined): ModuleRecord => {
    const record: ModuleRecord = {
      id,
      source,
      program: undefined,
      interface: undefined,
      resolutions: new Map(),
      status: 'loaded',
    };
    if (source === undefined) {
      record.status = 'failed';
      record.failure = { message: ['module-not-found', id], notes: [] };
      return record;
    }
    const parsed = parses?.get(id);
    if (parsed?.source === source) {
      record.program = parsed.program;
      record.interface = parsed.interface;
      return record;
    }
    try {
      const [program, diagnostics] = parseEpsil(source, id, {
        parseLatex: islandParser(ce, options?.parseLatex),
        // The deadline of the span around `prepare()` (a time limit of the
        // host) stops a long parse.
        deadline: ce._deadlineFrame,
      });
      record.program = program;
      record.interface = programInterfaceOf(program, diagnostics);
      parses?.set(id, {
        source,
        program,
        interface: record.interface,
      });
    } catch (e) {
      // A `#error` pragma throws while the source parses.
      if (!(e instanceof FatalParsingError)) throw e;
      record.status = 'failed';
      record.failure = {
        message: ['module-failed', id, e.message],
        notes: [],
      };
    }
    return record;
  };

  /**
   * Check the module `id` and the modules that it imports, with no Epsil
   * code run: the parse, rule M1, the specifiers, the cycles, and
   * the names that each import requests. `stack` holds the identities of
   * the modules being checked, outermost first.
   */
  const check = (id: string, stack: string[]): Problem | undefined => {
    const record = modules.get(id);
    if (record === undefined)
      return { message: ['module-not-found', id], notes: [] };
    if (record.status === 'failed') return record.failure;
    if (record.status === 'checked' || record.status === 'ready')
      return undefined;
    if (record.status === 'checking') {
      const cycle = [...stack.slice(stack.indexOf(id)), id];
      return { message: ['import-cycle', cycle.join(' → ')], notes: [] };
    }
    record.status = 'checking';
    stack.push(id);
    let problem: Problem | undefined;
    try {
      problem = checkRecord(record, stack);
    } catch (e) {
      // A host whose `resolve()` throws: a later preparation checks the
      // module again, and does not see a cycle.
      record.status = 'loaded';
      throw e;
    } finally {
      stack.pop();
    }
    if (problem === undefined) record.status = 'checked';
    else {
      record.status = 'failed';
      record.failure = problem;
    }
    return problem;
  };

  const checkRecord = (
    record: ModuleRecord,
    stack: string[]
  ): Problem | undefined => {
    const source = record.source!;
    const iface = record.interface!;
    const at = (range: readonly [number, number, number?] | undefined) =>
      noteAt(record.id, source, range);
    const parseError = iface.diagnostics.find((d) => d.severity === 'error');
    if (parseError !== undefined)
      return {
        message: [
          'module-failed',
          record.id,
          epsilDiagnosticMessage(parseError),
        ],
        notes: [at(parseError.range)],
      };
    for (const statement of operands(record.program!)) {
      const problem = moduleStatementProblem(record.id, statement);
      if (problem !== undefined)
        return {
          message: problem,
          notes: [at(offsetsOf(statement))],
        };
    }
    for (const item of iface.imports) {
      if (item.specifier === undefined) continue;
      const problem = checkImport(
        item,
        resolve(record.resolutions, item.specifier, record.id),
        stack
      );
      if (problem !== undefined) {
        problem.notes.push(at(item.range));
        return problem;
      }
    }
    return undefined;
  };

  /** The problem of the import item `item`, whose specifier resolved to
   * `found`, or `undefined`. An item with no specifier is not checked
   * here: a module has no host, and its run reports `unresolved-import`. */
  const checkImport = (
    item: ProgramImport,
    found: EpsilModuleResolution,
    stack: string[]
  ): Problem | undefined => {
    if (item.specifier === undefined) return undefined;
    if (!('id' in found))
      return {
        message: [found.error, item.specifier],
        notes: [],
        origin: found,
      };
    const problem = check(found.id, stack);
    if (problem !== undefined)
      return {
        message: problem.message,
        notes: [...problem.notes],
        origin: problem.origin ?? problem,
      };
    // A namespace (`import "…" as g`) and `import all` name no name.
    if (item.name === '*' || item.whole) return undefined;
    const exporter = modules.get(found.id)!;
    if (!exporter.interface!.exports.some((e) => e.name === item.name))
      return {
        message: ['import-not-exported', item.name, item.specifier],
        notes: [],
      };
    return undefined;
  };

  /**
   * Run the module `id` and, first, the modules that it imports, each in
   * source order. A module that the session ran is not run again.
   */
  const initialize = (id: string): Problem | undefined => {
    const record = modules.get(id)!;
    if (record.status === 'ready') return undefined;
    if (record.status === 'failed') return record.failure;
    for (const item of record.interface!.imports) {
      if (item.specifier === undefined) continue;
      const found = record.resolutions.get(item.specifier);
      if (found === undefined || !('id' in found)) continue;
      const problem = initialize(found.id);
      if (problem !== undefined) {
        record.status = 'failed';
        record.failure = {
          message: problem.message,
          notes: [
            ...problem.notes,
            noteAt(record.id, record.source!, item.range),
          ],
          origin: problem.origin ?? problem,
        };
        return record.failure;
      }
    }
    const problem = run(record);
    // A run stopped by the time limit of the host (the deadline of the span
    // around `prepare()`) is not a failure of the module: the module stays
    // checked, a later preparation runs it again, and the cancellation goes
    // to the host.
    if (problem !== undefined && frameExpired(ce._deadlineFrame))
      checkDeadline(ce._deadlineFrame);
    if (problem === undefined) record.status = 'ready';
    else {
      record.status = 'failed';
      record.failure = problem;
    }
    return problem;
  };

  /**
   * Run the module of `record` (`runModule()`). A run that fails, or that a
   * time limit stops, takes back the types, the protocols and the
   * conformances that the module declared: its scope is dropped, and its
   * records leave the registries of the engine. The keys that they had are
   * not given again (`scoped-registry.ts`, `SERIALS`).
   */
  const run = (record: ModuleRecord): Problem | undefined => {
    const rollbackTypes = ce._typeRegistryRollbackPoint();
    const rollbackProtocols = ce._protocolRegistryRollbackPoint();
    const finishRegistry = provisionalRegistryRollbackPoint(ce);
    let success = false;
    try {
      const problem = runModule(record);
      success = problem === undefined;
      return problem;
    } finally {
      finishRegistry(success ? 'keep' : 'restore');
      if (!success) {
        rollbackTypes();
        rollbackProtocols();
      }
    }
  };

  /** Run the module of `record` in a new scope, under rules M3, M4 and M6:
   * a contained run, every host capability denied, no host pragma, and an
   * error value in any statement fails the module. */
  const runModule = (record: ModuleRecord): Problem | undefined => {
    const scope = ce.createScope({}, systemScope(ce));
    const deny = Object.fromEntries(
      Object.keys(ce.effects).map((key) => [key, null])
    );
    let staticErrors: readonly ParsingDiagnostic[] = [];
    const runOptions: ExecuteEpsilModuleOptions = {
      ...options,
      url: record.id,
      resolveImport: (request) => answer(record.resolutions, request),
      containWrites: true,
      allowHostPragmas: false,
      onStaticErrors: (errors) => {
        staticErrors = errors;
      },
      // Rule M6: the first statement whose value is an error stops the
      // run. The run puts the state of the engine back as it unwinds.
      onStatement: ({ value, range }) => {
        if (!value.isValid) throw new ModuleStatementFailure(value, range);
      },
    };
    ce.pushScope(scope);
    let result;
    try {
      result = ce.withEffects(deny, () =>
        executeEpsil(ce, record.source!, runOptions)
      );
    } catch (e) {
      if (!(e instanceof ModuleStatementFailure)) throw e;
      // When the static check has an error in the failed statement or before
      // it, the problem is the first error of the check, as in an editor. The
      // error value can be a consequence of it: the run refuses
      // `function w() { k[1] = 5; 1.0 }`, with `k` a constant, for its
      // effects, and the check names the write. The first error can be
      // written after the failed statement: a `function` statement is checked
      // and run before the statements around it.
      const end = e.range[1];
      if (staticErrors.some((d) => d.range[0] < end))
        return staticProblemOf(record, staticErrors[0]);
      const error = e.value.errors[0] ?? e.value;
      return {
        message: ['module-failed', record.id, describeError(error.json)],
        notes: [noteAt(record.id, record.source!, e.range)],
      };
    } finally {
      ce.popScope();
    }
    const failed = result.diagnostics.find((d) => d.severity === 'error');
    if (failed !== undefined) return staticProblemOf(record, failed);
    if (!result.value.isValid)
      return {
        message: ['module-failed', record.id, result.value.toString()],
        notes: [noteAt(record.id, record.source!, result.valueRange)],
      };
    const retained = retainedMutableState(record, scope);
    if (retained !== undefined) return retained;
    record.scope = scope;
    // A name of the module read where the bare name would read another
    // binding is written `["Module", name, id]`, and read back here
    // (`module-registry.ts`). An import view belongs to its exporter.
    registerModuleScope(ce, record.id, scope, (name) =>
      isImportView(scope, name)
    );
    return undefined;
  };

  /**
   * Rule M5: the problem of the first top-level binding of the module of
   * `record`, which ran in `scope`, that can keep state that changes. A
   * binding whose initializer is written as a function literal
   * (`const area = (r) => pi * r^2`) is allowed: the literal captures the
   * scope of the module, which rule M1 keeps immutable. Any other value is
   * refused when it holds, at any depth, a function value (a closure made
   * by a call or a block, a partial application, a function of another
   * module), an array or an object, or a lazy collection that calls a
   * function when it is read (`map(step, 1..oo)`). This is the simple,
   * sound version of the rule (design note, D3): it refuses some values
   * that a finer analysis would accept: `const g = double` where `double`
   * is a `const` function (`export double as g` passes; the name of a
   * `function` statement is a symbol, and passes), a list of functions, a
   * finite `map` (`[k^2 for k in 1..5]` passes), and a function literal
   * bound by a pattern (`const (f, g) = (…)`).
   */
  const retainedMutableState = (
    record: ModuleRecord,
    scope: Scope
  ): Problem | undefined => {
    // The nodes already read, for all the bindings: a value can share a
    // node many times (`a1 = (a0, a0)`), and each one is read once.
    const seen = new Set<Expression>();
    const isMutable = (value: Expression): boolean => {
      const pending = [value];
      while (pending.length > 0) {
        const item = pending.pop()!;
        if (seen.has(item)) continue;
        seen.add(item);
        if (
          isObjectOrArray(item) ||
          isFunction(item, 'Function') ||
          isLazyCallbackView(item) ||
          lazyViewActivationOf(item) !== undefined
        )
          return true;
        if (isDictionary(item)) pending.push(...item.values);
        else if (isFunction(item)) pending.push(...item.ops);
      }
      return false;
    };
    // The names whose initializer is written as a function literal.
    const literals = new Set<string>();
    for (const statement of operands(record.program!)) {
      if (operator(statement) !== 'Declare') continue;
      const name = symbol(operand(statement, 1));
      if (name !== null && operator(initializerOf(statement)) === 'Function')
        literals.add(name);
    }
    for (const [name, def] of scope.bindings) {
      if (!isValueDef(def) || isImportView(scope, name)) continue;
      if (literals.has(name)) continue;
      const value = def.value.value;
      if (value === undefined || !isMutable(value)) continue;
      const declaration = operands(record.program!).find(
        (statement) =>
          operator(statement) === 'Declare' &&
          declaredNames(operand(statement, 1)).split(', ').includes(name)
      );
      return {
        message: ['module-mutable-state', name, record.id],
        notes:
          declaration === undefined
            ? []
            : [noteAt(record.id, record.source!, offsetsOf(declaration))],
      };
    }
    return undefined;
  };

  /** The answer to `request` of a program whose specifiers resolved to
   * `resolutions`: the scope of the module and the local name of the
   * export, or the names of the module for `all`. */
  const answer = (
    resolutions: Map<string, EpsilModuleResolution>,
    request: ImportRequest,
    scopeOf: (record: ModuleRecord) => Scope | undefined = (record) =>
      record.status === 'ready' ? record.scope : undefined
  ) => {
    if (request.specifier === undefined) return undefined;
    const found = resolutions.get(request.specifier);
    if (found === undefined || !('id' in found)) return undefined;
    const record = modules.get(found.id);
    const scope = record === undefined ? undefined : scopeOf(record);
    if (scope === undefined) return undefined;
    const exports = record!.interface!.exports;
    // A namespace (`import "…" as g`) is the list of the names too: each
    // one is requested, and is a member of the namespace.
    if (request.all || request.whole)
      return { names: exports.map((e) => e.name) };
    const local = exports.find((e) => e.name === request.name)?.local;
    return local === undefined ? undefined : { scope, name: local };
  };

  /**
   * The interface scope of the checked module `id` (design note, section
   * 8): the scope of the static pass of its source, whose definitions have
   * their types and no values, with the interface scopes of the modules
   * that it imports as the answers to its imports. Kept in `cache` while
   * the source and the scopes of those modules are the same. The first error
   * of the pass is the `staticProblem` of the record.
   */
  const interfaceScope = (
    id: string,
    cache: InterfaceCache
  ): Scope | undefined => {
    const record = modules.get(id);
    if (record?.status !== 'checked' || record.noInterface) return undefined;
    if (record.scope !== undefined) return record.scope;
    const dependencies: Array<Scope | undefined> = [];
    for (const item of record.interface!.imports) {
      if (item.specifier === undefined) continue;
      const found = record.resolutions.get(item.specifier);
      if (found === undefined || !('id' in found)) continue;
      dependencies.push(interfaceScope(found.id, cache));
      // A run loads the imported modules first, in source order, so the
      // problem of the first one that fails is the problem of this module.
      const problem = modules.get(found.id)?.staticProblem;
      if (problem !== undefined)
        record.staticProblem ??= {
          message: problem.message,
          notes: [
            ...problem.notes,
            noteAt(record.id, record.source!, item.range),
          ],
          origin: problem.origin ?? problem,
        };
    }
    const cached = cache.get(id);
    if (
      cached !== undefined &&
      cached.source === record.source &&
      cached.dependencies.length === dependencies.length &&
      cached.dependencies.every((scope, i) => scope === dependencies[i])
    ) {
      record.scope = cached.scope;
      record.noInterface = cached.scope === undefined || undefined;
      record.staticProblem ??= cached.problem;
      return cached.scope;
    }
    // The interface that this one replaces no longer holds its types and
    // protocols (`keepScopeRecords()`, `import-views.ts`).
    if (cached?.scope !== undefined)
      dropScopeRecords(
        ce as unknown as Parameters<typeof dropScopeRecords>[0],
        cached.scope
      );
    // The pass runs in a scope whose parent is the system scope, as the
    // run of the module: it sees no name of the program that imports it.
    const passScope = ce.createScope({}, systemScope(ce));
    // The types of the module are declared in this scope: a message that
    // shows one writes it with the module (`distinctRecordTexts()`).
    noteModuleRecordScope(id, passScope);
    ce.pushScope(passScope);
    let scope: Scope | undefined;
    let staticErrors: ParsingDiagnostic[];
    try {
      const checked = checkedProgramScope(ce, record.source!, {
        parseLatex: options?.parseLatex,
        url: record.id,
        allowHostPragmas: false,
        resolveImport: (request) =>
          answer(record.resolutions, request, (r) => r.scope),
      });
      scope = checked.scope;
      staticErrors = checked.diagnostics.filter((d) => d.severity === 'error');
    } finally {
      ce.popScope();
    }
    // A program reads a name of the module through a namespace (`g::area`)
    // in the scope of the module (`noteModuleScope()`).
    if (scope !== undefined)
      noteModuleScope(id, scope, (name) => isImportView(scope, name));
    // A pass that gives no scope is kept too: the module is not checked
    // again on each path that reaches it.
    // An import of a module that has no interface is not an error of this
    // module: the pass of that module failed.
    const failed = dependencies.includes(undefined)
      ? undefined
      : staticErrors[0];
    const problem: Problem | undefined =
      failed === undefined ? undefined : staticProblemOf(record, failed);
    cache.set(id, { source: record.source!, dependencies, scope, problem });
    record.staticProblem ??= problem;
    record.scope = scope;
    record.noInterface = scope === undefined || undefined;
    return scope;
  };

  /** The diagnostics of the program `entry` and its resolver, once every
   * module that it reaches is in the session. */
  const finish = (
    entry: ProgramInterface,
    resolutions: Map<string, EpsilModuleResolution>,
    hostResolver: ImportResolver | undefined
  ): EpsilModulePreparation => {
    const { diagnostics, failedImports, report } = problemReport();
    const fileItems = entry.imports.filter(
      (item) => item.specifier !== undefined
    );
    for (const item of fileItems) {
      const found = resolutions.get(item.specifier!) ?? {
        error: 'module-not-found' as const,
      };
      const problem = checkImport(item, found, []);
      if (problem !== undefined) report(item, problem);
    }
    if (diagnostics.length === 0)
      for (const item of fileItems) {
        const found = resolutions.get(item.specifier!)!;
        if (!('id' in found)) continue;
        const problem = initialize(found.id);
        if (problem !== undefined) report(item, problem);
      }
    return {
      diagnostics,
      failedImports,
      resolveImport: (request) =>
        request.specifier === undefined
          ? hostResolver?.(request)
          : answer(resolutions, request),
    };
  };

  /** The interface of the program `source`; a program whose parse throws
   * imports nothing, and its run reports the error. */
  const entryInterface = (source: string): ProgramInterface => {
    try {
      const [program, diagnostics] = parseEpsil(source, undefined, {
        parseLatex: islandParser(ce, options?.parseLatex),
        // The deadline of the span around `prepare()` (a time limit of the
        // host) stops a long parse.
        deadline: ce._deadlineFrame,
      });
      return programInterfaceOf(program, diagnostics);
    } catch (e) {
      if (!(e instanceof FatalParsingError)) throw e;
      return { imports: [], exports: [], diagnostics: [] };
    }
  };

  /**
   * Whether the checked module `id`, or a module that it reaches through its
   * imports, declares a `hold function`. Each module is read once; the
   * check of the module rules out a cycle.
   */
  const reachesHoldFunction = (id: string): boolean => {
    const visited = new Set<string>([id]);
    const pending = [id];
    while (pending.length > 0) {
      const record = modules.get(pending.pop()!)!;
      if (JSON.stringify(record.program).includes('{"sym":"hold"')) return true;
      for (const item of record.interface!.imports) {
        if (item.specifier === undefined) continue;
        const found = record.resolutions.get(item.specifier);
        if (found === undefined || !('id' in found) || visited.has(found.id))
          continue;
        visited.add(found.id);
        pending.push(found.id);
      }
    }
    return false;
  };

  return {
    exportsOf(specifier, url) {
      if (host.read === undefined) return undefined;
      const item: ProgramImport = {
        specifier,
        name: '*',
        local: '*',
        range: [0, 0],
      };
      const resolutions = new Map<string, EpsilModuleResolution>();
      try {
        const steps = discover(
          { imports: [item], exports: [], diagnostics: [] },
          resolutions,
          url
        );
        for (let step = steps.next(); !step.done;)
          step = steps.next(host.read(step.value));
        const found = resolutions.get(specifier);
        if (found === undefined || !('id' in found)) return undefined;
        if (checkImport(item, found, []) !== undefined) return undefined;
        return {
          names: modules.get(found.id)!.interface!.exports.map((e) => e.name),
          hasHoldFunction: reachesHoldFunction(found.id),
        };
      } catch {
        // A host that throws: the module cannot be read.
        return undefined;
      }
    },

    checkInterfaces(source, cache, prepareOptions) {
      if (host.read === undefined)
        throw new Error(
          'check: the host of the module checker has no `read()`'
        );
      const entry = entryInterface(source);
      const resolutions = new Map<string, EpsilModuleResolution>();
      const steps = discover(entry, resolutions, prepareOptions?.url);
      for (let step = steps.next(); !step.done;)
        step = steps.next(host.read(step.value));
      const { diagnostics, failedImports, report } = problemReport();
      for (const item of entry.imports) {
        if (item.specifier === undefined) continue;
        const found = resolutions.get(item.specifier) ?? {
          error: 'module-not-found' as const,
        };
        const problem = checkImport(item, found, []);
        if (problem !== undefined) report(item, problem);
        else if ('id' in found) {
          interfaceScope(found.id, cache);
          const failure = modules.get(found.id)!.staticProblem;
          if (failure !== undefined) report(item, failure);
        }
      }
      const hostResolver = prepareOptions?.resolveImport;
      return {
        diagnostics,
        failedImports,
        resolveImport: (request) =>
          request.specifier === undefined
            ? hostResolver?.(request)
            : answer(resolutions, request, (r) => r.scope),
      };
    },

    prepare(source, prepareOptions) {
      if (host.read === undefined)
        throw new Error(
          'prepare: the host of the module session has no `read()`'
        );
      const entry = entryInterface(source);
      const resolutions = new Map<string, EpsilModuleResolution>();
      const steps = discover(entry, resolutions, prepareOptions?.url);
      for (let step = steps.next(); !step.done;)
        step = steps.next(host.read(step.value));
      return finish(entry, resolutions, prepareOptions?.resolveImport);
    },

    async prepareAsync(source, prepareOptions) {
      const read =
        host.readAsync !== undefined
          ? (id: string) => host.readAsync!(id)
          : host.read === undefined
            ? undefined
            : async (id: string) => host.read!(id);
      if (read === undefined)
        throw new Error(
          'prepareAsync: the host of the module session has no `readAsync()` or `read()`'
        );
      const entry = entryInterface(source);
      const resolutions = new Map<string, EpsilModuleResolution>();
      const steps = discover(entry, resolutions, prepareOptions?.url);
      for (let step = steps.next(); !step.done;) {
        prepareOptions?.signal?.throwIfAborted();
        step = steps.next(await read(step.value));
      }
      prepareOptions?.signal?.throwIfAborted();
      return finish(entry, resolutions, prepareOptions?.resolveImport);
    },
  };
}

/**
 * The diagnostics of the import items of a program, filled by `report()`. A
 * problem that several items lead to (two names of one module, two modules
 * that import a third one) is one diagnostic, at the first item. A name that
 * the program itself requests and that the module does not export is a
 * problem of the item, not of the module: each such item has its diagnostic.
 */
function problemReport(): Pick<
  EpsilModulePreparation,
  'diagnostics' | 'failedImports'
> & { report: (item: ProgramImport, problem: Problem) => void } {
  const diagnostics: ParsingDiagnostic[] = [];
  const failedImports: [start: number, end: number][] = [];
  const reported = new Set<object>();
  return {
    diagnostics,
    failedImports,
    report: (item, problem) => {
      const { message, notes, origin = problem } = problem;
      const range: [number, number] = [item.range[0], item.range[1]];
      failedImports.push(range);
      if (reported.has(origin)) return;
      reported.add(origin);
      diagnostics.push({
        severity: 'error',
        message,
        range,
        ...(notes.length > 0 ? { notes } : {}),
      });
    },
  };
}

/**
 * The problem of the top-level statement `statement` of the module `id`
 * under rule M1, or `undefined`: a variable (`let`) is
 * `module-mutable-state`. A type, a protocol and a conformance are allowed:
 * they belong to the scope of the module (CE-2178.2).
 */
function moduleStatementProblem(
  id: string,
  statement: MathJsonExpression
): DiagnosticMessage | undefined {
  if (operator(statement) !== 'Declare' || isConstantDeclaration(statement))
    return undefined;
  return ['module-mutable-state', declaredNames(operand(statement, 1)), id];
}

/** Whether the `Declare` statement `statement` declares a constant: its
 * attributes hold `constant: True`. The attributes follow the name, and the
 * type when there is one (`["Declare", name, type?, attributes?]`). */
function isConstantDeclaration(statement: MathJsonExpression): boolean {
  const attributes = operands(statement)
    .slice(1)
    .find((op) => operator(op) === 'Dictionary');
  if (attributes === undefined) return false;
  return operands(attributes).some(
    (pair) =>
      symbol(operand(pair, 1)) === 'constant' &&
      symbol(operand(pair, 2)) === 'True'
  );
}

/** The initializer of the `Declare` statement `statement`: the `value`
 * entry of its attributes, or `null`. */
function initializerOf(
  statement: MathJsonExpression
): MathJsonExpression | null {
  for (const attributes of operands(statement).slice(1)) {
    if (operator(attributes) !== 'Dictionary') continue;
    for (const pair of operands(attributes))
      if (symbol(operand(pair, 1)) === 'value') return operand(pair, 2);
  }
  return null;
}

/** The names that the target of a `Declare` binds, as text: `x`, or the
 * names of a pattern (`a, b`). */
function declaredNames(target: MathJsonExpression | null): string {
  const name = symbol(target);
  if (name !== null) return name;
  return operands(target)
    .map((op) => declaredNames(op))
    .filter((names) => names !== '' && names !== '_')
    .join(', ');
}

/** The problem of the module of `record` whose first error is the diagnostic
 * `failed` of its static check or of its run. The check of an editor and the
 * run of the module both make it, so they give the same text. */
function staticProblemOf(
  record: ModuleRecord,
  failed: ParsingDiagnostic
): Problem {
  return {
    message: [
      'module-failed',
      record.id,
      failed.message[0] === 'static-type-error'
        ? String(failed.message[1])
        : epsilDiagnosticMessage(failed),
    ],
    notes: [noteAt(record.id, record.source!, failed.range)],
  };
}

/** Thrown by the run of a module at its first statement whose value is an
 * error (rule M6), and caught by the loader. */
class ModuleStatementFailure {
  constructor(
    readonly value: Expression,
    readonly range: [number, number]
  ) {}
}

/** The system scope of `ce`: the root of its scope chain, which holds the
 * standard library. The parent of the scope of a module. */
function systemScope(ce: ComputeEngine): Scope {
  let scope: Scope = ce.context.lexicalScope;
  while (scope.parent) scope = scope.parent;
  return scope;
}

/** A note that names the line and the column of `range` in the module
 * `id`. */
function noteAt(
  id: string,
  source: string,
  range: readonly [number, number, number?] | undefined
): DiagnosticNote {
  if (range === undefined) return { message: `in \`${id}\`` };
  const before = source.slice(0, range[0]);
  const line = before.split('\n').length;
  const column = range[0] - before.lastIndexOf('\n');
  return { message: `in \`${id}\`, line ${line}, column ${column}` };
}

/** The `sourceOffsets` of a raw node, when it has them. */
function offsetsOf(
  node: MathJsonExpression | null
): [number, number] | undefined {
  if (typeof node === 'object' && node !== null && 'sourceOffsets' in node) {
    const offsets = node.sourceOffsets;
    if (offsets !== undefined) return [offsets[0], offsets[1]];
  }
  return undefined;
}
