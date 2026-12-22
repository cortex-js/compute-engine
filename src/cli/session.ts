import { isUnownedLibraryFunction } from '../epsil/resolve-library-names.js';
import { performance } from 'node:perf_hooks';

import {
  ComputeEngine,
  createEpsilModuleSession,
  executeEpsil,
  executeEpsilAsync,
  parseEpsil,
  type EpsilModuleSession,
  type ExecuteEpsilOptions,
  type ExecuteEpsilResult,
} from '../epsil.js';
import type { Expression } from '../compute-engine.js';
import {
  budgetCauseOf,
  isTimeoutCancellation,
} from '../common/interruptible.js';
import type { ParsingDiagnostic } from '../epsil/diagnostics.js';
import type { KernelPool } from '../compute-engine/kernel-pool-types.js';

import { evaluateCompiled } from './compile.js';
import { nodeModuleHost } from './module-host.js';
import type { EpsilSession, EvaluationResult, InputFormat } from './types.js';

/** A session of the command line, the REPL or the MCP server. `workers`,
 * when given, is the kernel pool of the engine (`ce.workers`), and of each
 * engine that `reset()` builds. The caller owns the pool and disposes of
 * it.
 *
 * With `fileModules`, a program imports from `.epsil` files
 * (`from "./geometry.epsil" import area`): each module runs once for the
 * engine, and `reset()` starts over with the new engine. A program with no
 * location resolves its specifiers against the working directory when the
 * session starts (`nodeModuleHost()`). Without it (the MCP server, whose
 * programs are self-contained), a specifier is not resolved: the import is
 * `unresolved-import`. */
export function makeEpsilSession(
  timeLimit: number,
  workers?: KernelPool,
  options?: { fileModules?: boolean }
): EpsilSession {
  const newEngine = () =>
    workers === undefined
      ? new ComputeEngine()
      : new ComputeEngine({ workers });
  let engine = newEngine();

  const parseLatex = (latex: string) => engine.parse(latex).json;

  const host = options?.fileModules ? nodeModuleHost(process.cwd()) : undefined;
  const newModules = (): EpsilModuleSession | undefined =>
    host === undefined
      ? undefined
      : createEpsilModuleSession(engine, host, { parseLatex });
  let modules = newModules();

  /** The error value of an Epsil program stopped by its time limit. It is
   * built with no deadline frame: in the span of the time limit, the frame
   * has expired, and the boxing would throw the cancellation again. */
  const timeoutValue = (error: unknown): Expression => {
    const frame = engine._deadlineFrame;
    engine._deadlineFrame = undefined;
    try {
      return engine.box([
        'Error',
        { str: error instanceof Error ? error.message : 'Timeout exceeded' },
        { str: budgetCauseOf(error) },
      ]);
    } finally {
      engine._deadlineFrame = frame;
    }
  };

  /** Load, check and run the modules that `source` imports. The problems of
   * the modules are the result of a program that does not run; otherwise the
   * resolver of the run. A source with no `import` keyword has no module to
   * load, and is not parsed here. */
  const prepare = (
    source: string,
    url: string | undefined
  ): {
    result?: ExecuteEpsilResult;
    resolveImport?: ExecuteEpsilOptions['resolveImport'];
  } => {
    if (modules === undefined || !/\bimport\b/.test(source)) return {};
    const notRun = (
      value: Expression,
      diagnostics: ParsingDiagnostic[]
    ): ExecuteEpsilResult => ({
      value,
      diagnostics,
      values: [],
      functions: [],
      statements: [],
    });
    let preparation;
    try {
      preparation = modules.prepare(source, { url });
    } catch (error) {
      if (!isTimeoutCancellation(error)) throw error;
      // The same error value an Epsil program produces on a timeout.
      return { result: notRun(timeoutValue(error), []) };
    }
    if (preparation.diagnostics.length === 0)
      return { resolveImport: preparation.resolveImport };
    return { result: notRun(engine.Nothing, preparation.diagnostics) };
  };

  return {
    get engine(): ComputeEngine {
      return engine;
    },

    timeLimit,

    workers,

    evaluate(source: string, url?: string): EvaluationResult {
      const start = performance.now();
      const run = () => {
        const { result, resolveImport } = prepare(source, url);
        return (
          result ??
          executeEpsil(engine, source, { url, parseLatex, resolveImport })
        );
      };
      const result =
        timeLimit > 0
          ? engine.withTimeLimit({ ms: timeLimit, label: 'epsil:cli' }, run)
          : run();

      return {
        source,
        ...result,
        elapsedMs: performance.now() - start,
      };
    },

    async evaluateAsync(
      source: string,
      url?: string,
      signal?: AbortSignal
    ): Promise<EvaluationResult> {
      const start = performance.now();
      // `executeEpsilAsync` reads the deadline frame of the enclosing span
      // when it is called, and applies it to the whole program, although
      // the span closes when the call returns its promise.
      let pending: Promise<ExecuteEpsilResult> | undefined;
      // The modules are loaded and run synchronously, in the span of the
      // time limit, before the program.
      const run = () => {
        // An aborted call loads no module: the run rejects at once.
        const { result, resolveImport } = signal?.aborted
          ? {}
          : prepare(source, url);
        pending =
          result !== undefined
            ? Promise.resolve(result)
            : executeEpsilAsync(engine, source, {
                url,
                parseLatex,
                signal,
                resolveImport,
              });
        return 0;
      };
      if (timeLimit > 0)
        engine.withTimeLimit({ ms: timeLimit, label: 'epsil:cli' }, run);
      else run();
      const result = await pending!;

      return {
        source,
        ...result,
        elapsedMs: performance.now() - start,
      };
    },

    evaluateLatex(latex: string): EvaluationResult {
      const start = performance.now();
      let value: Expression;
      try {
        const run = () => engine.parse(latex).evaluate();
        value =
          timeLimit > 0
            ? engine.withTimeLimit({ ms: timeLimit, label: 'epsil:cli' }, run)
            : run();
      } catch (error) {
        if (!isTimeoutCancellation(error)) throw error;
        value = timeoutValue(error);
      }
      return {
        source: latex,
        value,
        diagnostics: [],
        elapsedMs: performance.now() - start,
      };
    },

    compile(source: string, inputFormat: InputFormat, url?: string) {
      return evaluateCompiled(engine, source, { url, inputFormat, timeLimit });
    },

    parse(source: string, url?: string): ParsingDiagnostic[] {
      try {
        return parseEpsil(source, url, {
          parseLatex,
          isLibraryFunction: (name) => isUnownedLibraryFunction(engine, name),
        })[1];
      } catch {
        return [];
      }
    },

    reset(): void {
      engine = newEngine();
      modules = newModules();
    },
  };
}
