import { version } from '../epsil.js';

import { CliUsageError, parseCliArguments } from './arguments.js';
import { runCheck } from './check.js';
import { runDoc } from './doc.js';
import { runFormat } from './format-command.js';
import {
  diagnosticToJson,
  formatDiagnostics,
  formatRuntimeError,
  formatValue,
  hasErrors,
} from './format.js';
import { readSource, type CliIo } from './io.js';
import { runMcp } from './mcp.js';
import { runRepl } from './repl.js';
import { makeEpsilSession } from './session.js';
import type { CliOptions, EpsilSession } from './types.js';
import { makeCliKernelPool } from './workers.js';

export type { CliIo } from './io.js';

const HELP = `Usage: epsil [options] [file]
       epsil check [options] [file]
       epsil format [--check | --write] [files]
       epsil fix [--check | --write] [--pipes] [--loops] [files]
       epsil doc [options] <name or keywords>
       epsil mcp [options]

Evaluate Epsil programs or start an interactive session.

Commands:
  check                   parse a program and report diagnostics without
                          evaluating it; "--json" prints them as JSON;
                          "--effects" also reports the effects inferred for
                          each top-level function (pure, random, console, …)
  format                  write a program in the Epsil style, within 80
                          columns; without a file, read the standard input
                          and write to the standard output; "--write"
                          rewrites each file in place, "--check" lists the
                          files that are not formatted and changes nothing
  fix                     rewrite each call written in its MathJSON spelling
                          to its Epsil spelling ("And(p, Not(q))" becomes
                          "p && !q") when the program keeps its meaning, then
                          format; the same options as "format"; "--pipes"
                          also writes a chain of three or more nested calls
                          as a pipeline ("xs |> f(_, a) |> g"); "--loops"
                          also writes a loop that builds a list or counts as
                          a comprehension
  doc                     show documentation for a library symbol, search the
                          library by keyword, or explain a diagnostic code
                          (e.g. "epsil doc zero-index"); "--json" for JSON,
                          "--limit <n>" for more matches
  mcp                     start a Model Context Protocol server, exposing
                          evaluate/check/doc/parse/serialize tools and the
                          language card resource; stdio is the default

Arguments:
  file                    Epsil source file (.epsil)

Options:
  -e, --eval <source>     evaluate source text
      --json              print the result as MathJSON
      --epsil             print the result as Epsil source
      --latex             print the result as LaTeX
      --from <format>     the notation of the source: "epsil" (default) or
                          "latex", a single LaTeX expression
      --fancy-symbols     with --epsil, write the Unicode notations
                          (√x, x², ×, ⩽, …) instead of the ASCII spellings
      --diagnostics <fmt> print diagnostics as "text" (default) or "json"
      --time-limit <ms>   evaluation deadline; 0 disables it (default: 10000)
      --compile           compile the program to JavaScript and run the
                          generated code instead of interpreting it; the
                          arithmetic is then machine arithmetic, every
                          symbol must have a value, and a construct the
                          JavaScript target declines is an error; the time
                          limit covers parsing and compiling, and the
                          generated code then runs to completion
      --transport <type>  MCP transport: "stdio" (default) or
                          "streamable-http"
      --host <address>    MCP HTTP bind address (default: 127.0.0.1)
      --port <number>     MCP HTTP port (default: 8000)
      --path <path>       MCP HTTP endpoint path (default: /mcp)
      --allow-origin <o>  allow a browser origin to call the MCP HTTP endpoint;
                          may be repeated
      --auth-token-env <n> require the bearer token stored in environment
                          variable <n>; required for a non-loopback MCP host
      --workers <n>       give the engine a pool of <n> worker threads and
                          run each program asynchronously, so that "findFit"
                          and other numeric work on many values can run on
                          the workers; 0 disables it (default: 0); "auto"
                          uses the number of cores minus one, from 1 to 8;
                          also for "epsil mcp" and the REPL, where Ctrl-C
                          then stops the entry that runs
      --no-color          disable colored diagnostics
  -h, --help              display this help
  -v, --version           display the package version

With no file or --eval, epsil starts a REPL when stdin is a terminal and
otherwise reads a program from stdin.
`;

export async function main(
  args: readonly string[],
  io: CliIo = {
    stdin: process.stdin,
    stdout: process.stdout,
    stderr: process.stderr,
    env: process.env,
  }
): Promise<number> {
  if (args[0] === 'check') return runCheck(args.slice(1), io);
  if (args[0] === 'doc') return runDoc(args.slice(1), io);
  if (args[0] === 'format') return runFormat(args.slice(1), io);
  if (args[0] === 'fix') return runFormat(args.slice(1), io, 'fix');
  if (args[0] === 'mcp') return runMcp(args.slice(1), io);

  let options;
  try {
    options = parseCliArguments(args, io.env);
  } catch (error) {
    const message =
      error instanceof CliUsageError && error.message
        ? `${error.message}\n`
        : '';
    io.stderr.write(`${message}Try "epsil --help" for more information.\n`);
    return 2;
  }

  if (options.help) {
    io.stdout.write(HELP);
    return 0;
  }
  if (options.version) {
    io.stdout.write(`${version}\n`);
    return 0;
  }

  let workers;
  try {
    workers = makeCliKernelPool(options.workers, io);
  } catch (error) {
    io.stderr.write(
      `epsil: ${error instanceof Error ? error.message : String(error)}\n`
    );
    return 1;
  }
  const session = makeEpsilSession(options.timeLimit, workers, {
    fileModules: true,
  });
  try {
    return await runSession(session, options, io);
  } finally {
    // An idle worker thread keeps the process running: the pool is closed
    // when the program or the REPL ends.
    workers?.dispose();
  }
}

async function runSession(
  session: EpsilSession,
  options: CliOptions,
  io: CliIo
): Promise<number> {
  if (
    options.eval === undefined &&
    options.file === undefined &&
    io.stdin.isTTY
  ) {
    // The REPL interprets its inputs (its definitions persist from one
    // input to the next, which a compiled program has no way to do), so the
    // option is refused rather than silently ignored.
    if (options.compile) {
      io.stderr.write(
        'The --compile option requires a file, --eval, or a program on standard input.\nTry "epsil --help" for more information.\n'
      );
      return 2;
    }
    return runRepl(session, {
      color: options.color && Boolean(io.stdout.isTTY),
      outputMode: options.outputMode,
      inputFormat: options.inputFormat,
      fancySymbols: options.fancySymbols,
      input: io.stdin,
      output: io.stdout,
    });
  }

  try {
    const { source, url } = await readSource(options.eval, options.file, io);
    const result = options.compile
      ? session.compile(source, options.inputFormat, url)
      : options.inputFormat === 'latex'
        ? session.evaluateLatex(source)
        : session.workers !== undefined
          ? await session.evaluateAsync(source, url)
          : session.evaluate(source, url);
    if (options.diagnosticsFormat === 'json') {
      if (result.diagnostics.length > 0)
        io.stderr.write(
          `${JSON.stringify(
            result.diagnostics.map((x) => diagnosticToJson(x, source))
          )}\n`
        );
    } else {
      const diagnostics = formatDiagnostics(
        result.diagnostics,
        source,
        options.file,
        options.color && Boolean(io.stderr.isTTY)
      );
      if (diagnostics) io.stderr.write(`${diagnostics}\n`);
    }

    if (!result.diagnostics.some((x) => x.severity === 'error')) {
      // In the human-facing text mode, an error-valued result renders as an
      // annotated report on stderr, not as a raw `Error(…)` value on stdout;
      // the other modes (--json / --epsil / --latex) keep the value itself.
      const errorReport =
        options.outputMode === 'value' && options.diagnosticsFormat === 'text'
          ? formatRuntimeError(
              result,
              options.file,
              options.color && Boolean(io.stderr.isTTY)
            )
          : '';
      if (errorReport) io.stderr.write(`${errorReport}\n`);
      else {
        const value = formatValue(result, options.outputMode, {
          fancySymbols: options.fancySymbols,
        });
        if (value) io.stdout.write(`${value}\n`);
      }
    }
    return hasErrors(result) ? 1 : 0;
  } catch (error) {
    io.stderr.write(
      `epsil: ${error instanceof Error ? error.message : String(error)}\n`
    );
    return 1;
  }
}
