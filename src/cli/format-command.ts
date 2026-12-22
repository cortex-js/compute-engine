import { writeFile } from 'node:fs/promises';

import { ComputeEngine, createEpsilModuleChecker } from '../epsil.js';
import { fixEpsil } from '../epsil/fix-epsil.js';
import { formatEpsil } from '../epsil/format-epsil.js';
import { islandParser } from '../epsil/latex-islands.js';
import type { ImportResolver } from '../compute-engine/global-types.js';

import { CliUsageError, parseFormatArguments } from './arguments.js';
import { formatDiagnostics } from './format.js';
import { readSource, type CliIo } from './io.js';
import { nodeModuleHost } from './module-host.js';

/**
 * `epsil format [--check | --write] [files]`: write each program in the
 * Epsil style.
 *
 * Without a file, the program is read from the standard input and the
 * formatted text is written to the standard output. With `--write`, each
 * file is rewritten in place and its name is printed when it changed. With
 * `--check`, nothing is written: the name of each file that is not
 * formatted is printed, and the exit status is 1 when there is one.
 *
 * A program with a syntax error is not formatted: its diagnostics are
 * printed and the exit status is 1.
 *
 * `epsil fix` takes the same options: it rewrites each call written in its
 * MathJSON spelling to its Epsil spelling ({@link fixEpsil}), then formats.
 * It reads the modules that a file imports, relative to the file, with no
 * module run: the names that they export, their `hold function`s and the
 * types of the imported names; a program read from the standard input has
 * no location, and its modules are not read.
 */
export async function runFormat(
  args: readonly string[],
  io: CliIo,
  command: 'format' | 'fix' = 'format'
): Promise<number> {
  let options;
  try {
    options = parseFormatArguments(
      args,
      io.env,
      command === 'fix' ? 'Fixing' : 'Formatting'
    );
  } catch (error) {
    const message =
      error instanceof CliUsageError && error.message
        ? `${error.message}\n`
        : '';
    io.stderr.write(`${message}Try "epsil --help" for more information.\n`);
    return 2;
  }

  // The `$…$` islands are parsed as they are when the program runs.
  const engine = new ComputeEngine();
  const parseLatex = islandParser(engine, undefined);

  const inputs = options.files.length === 0 ? ['-'] : options.files;
  let status = 0;
  for (const file of inputs) {
    const fromStdin = file === '-';
    let source: string;
    let url: string | undefined;
    try {
      ({ source, url } = await readSource(undefined, file, io));
    } catch (error) {
      io.stderr.write(`epsil: ${errorMessage(error)}\n`);
      status = 1;
      continue;
    }

    const modules =
      command === 'fix' && url !== undefined
        ? createEpsilModuleChecker(engine, nodeModuleHost(process.cwd()), {
            parseLatex,
          })
        : undefined;
    // A module check that throws leaves `resolveImport` undefined, the
    // fallback of `fixEpsil()`: the names of an import are then not known.
    let resolveImport: ImportResolver | undefined;
    if (modules !== undefined)
      try {
        resolveImport = modules.check(source, { url }).resolveImport;
      } catch {
        resolveImport = undefined;
      }
    const result =
      command === 'fix'
        ? fixEpsil(source, {
            parseLatex,
            ce: engine,
            pipes: options.pipes,
            loops: options.loops,
            ...(modules === undefined
              ? {}
              : {
                  moduleExports: (specifier: string) =>
                    modules.exportsOf(specifier, { url }),
                  resolveImport,
                }),
          })
        : formatEpsil(source, { parseLatex });
    if (!result.ok) {
      io.stderr.write(
        `${formatDiagnostics(result.diagnostics, source, url, options.color)}\n`
      );
      status = 1;
      continue;
    }

    if (result.warnings)
      io.stderr.write(
        `${formatDiagnostics(result.warnings, source, url, options.color)}\n`
      );

    const name = fromStdin ? '(standard input)' : file;
    if (options.check) {
      if (result.changed) {
        io.stdout.write(`${name}\n`);
        status = 1;
      }
    } else if (options.write) {
      if (result.changed) {
        try {
          await writeFile(file, result.text, 'utf8');
        } catch (error) {
          io.stderr.write(`epsil: ${errorMessage(error)}\n`);
          status = 1;
          continue;
        }
        io.stdout.write(`${name}\n`);
      }
    } else io.stdout.write(result.text);
  }
  return status;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
