import { writtenName } from '../common/program-names.js';
import type { MathJsonExpression } from '../math-json/types.js';

import {
  ComputeEngine,
  createEpsilModuleChecker,
  parseEpsil,
  type EpsilModuleHost,
} from '../epsil.js';
import { nodeModuleHost } from './module-host.js';
import type { ParsingDiagnostic } from '../epsil/diagnostics.js';
import {
  staticDiagnostics,
  type EffectSummary,
} from '../epsil/static-diagnostics.js';
import {
  isUnownedLibraryFunction,
  resolveLibraryNames,
} from '../epsil/resolve-library-names.js';
import { checkableStatements } from '../epsil/checkable-statements.js';

import { CliUsageError, parseCheckArguments } from './arguments.js';
import {
  diagnosticToJson,
  formatDiagnostics,
  sourceLocation,
} from './format.js';
import { readSource, type CliIo } from './io.js';

/**
 * Parse a program without evaluating it, the way `epsil check` does: a
 * LaTeX parser is injected so `$…$` islands check the same way they
 * evaluate, and a `#error` directive (which throws a FatalParsingError)
 * is reported as a diagnostic rather than crashing the caller.
 *
 * `engine` is the engine backing the LaTeX injection; callers that also need
 * one for a later phase (`checkSource()` canonicalizes with it) pass theirs in
 * so a single engine serves the whole check.
 *
 * The parse consumes the time budget of `engine` (`withTimeLimit`), as the
 * parse of `executeEpsil` does: the `--compile` mode of the CLI parses inside
 * its `--time-limit`. A cancellation (the deadline, a limit) is thrown on to
 * the caller, not reported as a diagnostic.
 */
export function parseSource(
  source: string,
  url?: string,
  engine: ComputeEngine = new ComputeEngine()
): { ast: MathJsonExpression | null; diagnostics: ParsingDiagnostic[] } {
  const parseLatex = (latex: string) => engine.parse(latex).json;

  try {
    const [ast, diagnostics] = parseEpsil(source, url, {
      parseLatex,
      deadline: engine._deadlineFrame,
      isLibraryFunction: (name) => isUnownedLibraryFunction(engine, name),
    });
    return { ast, diagnostics };
  } catch (error) {
    // The class is checked by name, since an `instanceof` fails across
    // bundle boundaries.
    if (error instanceof Error && error.name === 'CancellationError')
      throw error;
    return {
      ast: null,
      diagnostics: [
        {
          severity: 'error',
          message: [
            'error-directive',
            error instanceof Error ? error.message : String(error),
          ],
          range: [0, 0],
        },
      ],
    };
  }
}

/**
 * Parse a program and report both its parse diagnostics and the type errors
 * the engine detects when the program is *canonicalized* — the check phase
 * shared by `epsil check` and the MCP `check` tool.
 *
 * When parsing produced errors, the canonicalization pass checks only the
 * statements that `checkableStatements()` keeps: the rest of the AST is a
 * guess. With `options.effects`, the pass is skipped then, and `effects` is
 * `null`.
 *
 * One engine serves both phases (the `$…$` LaTeX injection of the parse and
 * the canonicalization pass). By default it is created here and discarded, so
 * a check is stateless. A host can supply a fresh engine in `options.engine`;
 * the MCP server does that so both phases inherit its deadline span.
 */
export function checkSource(
  source: string,
  url?: string,
  options?: {
    effects?: boolean;
    engine?: ComputeEngine;
    /** The host of the file modules that the program imports. The modules
     * are read and checked, and none runs (`createEpsilModuleChecker()`):
     * a problem of a module is reported at the import, and the static pass
     * reads the types of the imported names. Without it, an import of a
     * file is an `unsupported-specifier` error. */
    moduleHost?: EpsilModuleHost;
  }
): {
  ast: MathJsonExpression | null;
  diagnostics: ParsingDiagnostic[];
  /**
   * With `options.effects`, the effects the engine inferred for each
   * top-level function the program defines (see {@link EffectSummary}), or
   * `null` when the parse failed: the canonicalization pass that reads them
   * is skipped then, so nothing was analyzed. Absent when not requested.
   */
  effects?: EffectSummary[] | null;
} {
  const engine = options?.engine ?? new ComputeEngine();
  const { ast, diagnostics } = parseSource(source, url, engine);
  const modules =
    options?.moduleHost !== undefined &&
    ast !== null &&
    /\bimport\b/.test(source)
      ? createEpsilModuleChecker(engine, options.moduleHost, {
          parseLatex: (latex) => engine.parse(latex).json,
        }).check(source, { url, resolveImport: engine.importResolver })
      : undefined;
  if (ast === null)
    return { ast, diagnostics, ...(options?.effects ? { effects: null } : {}) };
  const parseError = diagnostics.some((x) => x.severity === 'error');
  if (parseError && options?.effects)
    return { ast, diagnostics, effects: null };
  const effects: EffectSummary[] | undefined = options?.effects
    ? []
    : undefined;
  // The library spellings (`sin`) become library names (`Sin`) before the
  // canonicalization pass reads the tree, as `executeEpsil` does.
  resolveLibraryNames(
    ast,
    source,
    engine,
    modules?.resolveImport ?? engine.importResolver
  );
  // With a parse error, only the statements that hold none are checked.
  const checkable = checkableStatements(ast, source, diagnostics);
  const enclosingResolver = engine.importResolver;
  if (modules !== undefined) engine.importResolver = modules.resolveImport;
  let found: ParsingDiagnostic[];
  try {
    found =
      checkable === null
        ? []
        : staticDiagnostics(engine, checkable, source, [], { effects });
  } finally {
    engine.importResolver = enclosingResolver;
  }
  // An import whose module has a problem is reported once, with the
  // problem: the static pass reports it as an `unresolved-import` (or an
  // `unsupported-import-all`) too.
  const moduleProblems = modules?.diagnostics ?? [];
  const failedImports = modules?.failedImports ?? [];
  found = found.filter(
    (x) =>
      (x.message[3] !== 'unresolved-import' &&
        x.message[3] !== 'unsupported-import-all') ||
      !failedImports.some(
        ([start, end]) => start <= x.range[0] && x.range[0] < end
      )
  );
  return {
    ast,
    diagnostics: [...diagnostics, ...moduleProblems, ...found],
    ...(effects === undefined ? {} : { effects }),
  };
}

/** One effect summary as `epsil check --effects` prints it: the name, its
 * line, and the labels — `pure` for none — with `(declared)` when the author
 * wrote the contract. */
export function formatEffectSummary(
  entry: EffectSummary,
  source: string
): string {
  const line = sourceLocation(source, entry.range[0]).line;
  const labels =
    entry.effects === undefined
      ? 'not inferred'
      : entry.effects === 'any'
        ? 'any'
        : entry.effects.length === 0
          ? 'pure'
          : entry.effects.join(', ');
  return `${writtenName(entry.name)} (line ${line}): ${labels}${entry.declared ? ' (declared)' : ''}`;
}

/** The JSON form of one effect summary, alongside the diagnostics in
 * `epsil check --effects --json` and the MCP `check` tool. */
export function effectSummaryToJson(
  entry: EffectSummary,
  source: string
): {
  name: string;
  /** The labels; `"any"` for an arrow that admits every effect; `null` when
   * the engine could not infer them. */
  effects: string[] | 'any' | null;
  declared: boolean;
  start: number;
  end: number;
  line: number;
  column: number;
} {
  const { line, column } = sourceLocation(source, entry.range[0]);
  return {
    name: writtenName(entry.name),
    effects:
      entry.effects === undefined
        ? null
        : entry.effects === 'any'
          ? 'any'
          : [...entry.effects],
    declared: entry.declared,
    start: entry.range[0],
    end: entry.range[1],
    line,
    column,
  };
}

/**
 * `epsil check` — parse and canonicalize a program, reporting diagnostics
 * without evaluating anything. This is the fast validation loop: syntax,
 * string and type-annotation errors, `match` shape problems, and the type
 * errors the engine catches at canonicalization time (`"a" + 1`). It does not
 * catch genuinely dynamic problems (an out-of-range index, a `match` with no
 * matching case), which surface when the program runs.
 */
export async function runCheck(
  args: readonly string[],
  io: CliIo
): Promise<number> {
  let options;
  try {
    options = parseCheckArguments(args, io.env);
  } catch (error) {
    const message =
      error instanceof CliUsageError && error.message
        ? `${error.message}\n`
        : '';
    io.stderr.write(`${message}Try "epsil --help" for more information.\n`);
    return 2;
  }

  let source: string;
  let url: string | undefined;
  try {
    ({ source, url } = await readSource(options.eval, options.file, io));
  } catch (error) {
    io.stderr.write(
      `epsil: ${error instanceof Error ? error.message : String(error)}\n`
    );
    return 1;
  }

  const { diagnostics, effects } = checkSource(source, url, {
    effects: options.effects,
    moduleHost: nodeModuleHost(process.cwd()),
  });
  const ok = !diagnostics.some((x) => x.severity === 'error');

  if (options.json) {
    io.stdout.write(
      `${JSON.stringify(
        {
          ok,
          diagnostics: diagnostics.map((x) => diagnosticToJson(x, source)),
          // `null` says the analysis did not run (the parse failed); an
          // empty array says it ran and found no function definitions.
          ...(effects === undefined
            ? {}
            : {
                effects:
                  effects === null
                    ? null
                    : effects.map((x) => effectSummaryToJson(x, source)),
              }),
        },
        null,
        2
      )}\n`
    );
  } else {
    const formatted = formatDiagnostics(
      diagnostics,
      source,
      options.file,
      options.color && Boolean(io.stderr.isTTY)
    );
    if (formatted) io.stderr.write(`${formatted}\n`);
    // The report is the command's OUTPUT, so it goes to standard output;
    // diagnostics stay on standard error, as without the option. After a
    // parse failure there is no report: the diagnostic on standard error
    // already says why.
    if (effects !== undefined && effects !== null)
      io.stdout.write(
        effects.length === 0
          ? 'No top-level function definitions.\n'
          : `${effects.map((x) => formatEffectSummary(x, source)).join('\n')}\n`
      );
  }

  return ok ? 0 : 1;
}
