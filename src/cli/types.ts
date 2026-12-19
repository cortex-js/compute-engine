import type { Expression, ComputeEngine } from '../compute-engine.js';
import type { KernelPool } from '../compute-engine/kernel-pool-types.js';
import type {
  DiagnosticNote,
  ParsingDiagnostic,
} from '../epsil/diagnostics.js';

export type OutputMode = 'value' | 'json' | 'epsil' | 'latex';

/** The notation of the source: an Epsil program or a LaTeX expression. */
export type InputFormat = 'epsil' | 'latex';

export type DiagnosticsFormat = 'text' | 'json';

export interface CliOptions {
  eval?: string;
  file?: string;
  help: boolean;
  version: boolean;
  outputMode: OutputMode;
  inputFormat: InputFormat;
  /** With `outputMode: 'epsil'`, write the Unicode notations (`√x`, `x²`,
   * `×`, `⩽`, …) instead of the ASCII spellings. */
  fancySymbols: boolean;
  diagnosticsFormat: DiagnosticsFormat;
  color: boolean;
  timeLimit: number;
  /** Compile the program to JavaScript and run the generated code instead
   * of interpreting it (see `evaluateCompiled`, `cli/compile.ts`). */
  compile: boolean;
  /** The number of worker threads of the engine's kernel pool
   * (`ce.workers`). With a value above zero, each program runs through
   * `executeEpsilAsync`, so that the operators with an asynchronous route
   * (`findFit`, a `broadcastAsync` of a compiled function) can run their
   * numeric work on the workers. `0`, the default, means no pool: each
   * program runs through `executeEpsil` on the calling thread. */
  workers: number;
}

export interface CheckOptions {
  eval?: string;
  file?: string;
  json: boolean;
  /** Report the effects inferred for each top-level function definition. */
  effects: boolean;
  color: boolean;
}

export interface FormatOptions {
  /** The files to format; none means the standard input. */
  files: string[];
  /** Report the files that are not formatted, and change nothing. */
  check: boolean;
  /** Rewrite each file in place. */
  write: boolean;
  /** `epsil fix` only: also shorten selection expressions and write a
   * chain of three or more nested calls as a pipeline. */
  pipes: boolean;
  /** `epsil fix` only: also write a loop that builds a list or counts as the
   * expression it stands for. */
  loops: boolean;
  color: boolean;
}

export interface DocOptions {
  query: string;
  json: boolean;
  limit: number;
}

export interface McpOptions {
  /** Default evaluation deadline for the `evaluate` tool, in ms. */
  timeLimit: number;
  transport: 'stdio' | 'streamable-http';
  /** Address used by the Streamable HTTP listener. */
  host: string;
  /** Port used by the Streamable HTTP listener. Zero selects a free port. */
  port: number;
  /** URL path of the Streamable HTTP endpoint. */
  path: string;
  /** Browser origins allowed to call the HTTP endpoint. */
  allowedOrigins: string[];
  /** Bearer token required by the HTTP transport, read from the environment.
   * A non-loopback listener must have one. */
  authToken?: string;
  /** The number of worker threads of the kernel pool that the engine of
   * each `evaluate` call uses (see `CliOptions.workers`). `0`, the default,
   * means no pool. */
  workers: number;
}

export interface EvaluationResult {
  source: string;
  value: Expression;
  diagnostics: ParsingDiagnostic[];
  /** Source range of the statement that produced `value` (see
   * `ExecuteEpsilResult.valueRange`) — the anchor for rendering an
   * error-valued result. */
  valueRange?: [start: number, end: number];
  /** Explanations for an error-valued result (see
   * `ExecuteEpsilResult.valueNotes`) — rendered under the report the same way
   * a diagnostic's own notes are. */
  valueNotes?: DiagnosticNote[];
  elapsedMs: number;
}

export interface EpsilSession {
  readonly engine: ComputeEngine;
  readonly timeLimit: number;
  /** The kernel pool of the session's engine (`ce.workers`), kept across
   * `reset()`. When it is present, the command line, the REPL and the MCP
   * server run each program with `evaluateAsync`. */
  readonly workers?: KernelPool;
  evaluate(source: string, url?: string): EvaluationResult;
  /** Evaluate the program as `evaluate` does, with each top-level statement
   * evaluated by `evaluateAsync()` (`executeEpsilAsync`): an operator with
   * an asynchronous route runs it, on the engine's kernel pool when the
   * session has one. The time limit of the session applies to the whole
   * program. An abort of `signal` rejects the promise with a
   * `CancellationError`. */
  evaluateAsync(
    source: string,
    url?: string,
    signal?: AbortSignal
  ): Promise<EvaluationResult>;
  /** Evaluate a single LaTeX expression. A LaTeX parse error, or a deadline
   * breach, is an error in the value (`value.errors`): there are no
   * diagnostics, since the error expressions carry no source offsets. */
  evaluateLatex(latex: string): EvaluationResult;
  /** Compile the program (or, with `inputFormat: 'latex'`, the LaTeX
   * expression) to JavaScript and run the generated code. A decline of the
   * JavaScript target, a symbol with no value, or a value the compiled code
   * answers that cannot be printed (a function) is an error in the value. */
  compile(
    source: string,
    inputFormat: InputFormat,
    url?: string
  ): EvaluationResult;
  parse(source: string, url?: string): ParsingDiagnostic[];
  reset(): void;
}
