import { readFileSync, realpathSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { dirname, isAbsolute, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { EpsilModuleHost, EpsilModuleResolution } from '../epsil.js';

/**
 * The file host of the Epsil module loader for the command line and the REPL
 * (`docs/plans/2026-12-10-ce2178-1-epsil-file-modules.md`, sections 6 and 7).
 *
 * A specifier starts with `./` or `../` and ends with `.epsil`; every other
 * specifier is `unsupported-specifier`. It resolves against the directory of
 * the module or the program that writes it. The identity of a module is the
 * `realpath` of its file, so two spellings of one file, and a symbolic link,
 * are one module. A file that does not exist is `module-not-found`.
 *
 * The referrer is a module identity (an absolute path) or the `url` of the
 * program: a `file:` URL or an absolute path. Any other referrer (the REPL
 * names its input `repl`), or none (`--eval`, standard input), is a program
 * with no location, whose specifiers resolve against `base`, the working
 * directory when the session started.
 */
export function nodeModuleHost(base: string): EpsilModuleHost {
  const directoryOf = (referrer: string | undefined): string => {
    if (referrer?.startsWith('file:')) return dirname(fileURLToPath(referrer));
    if (referrer !== undefined && isAbsolute(referrer))
      return dirname(referrer);
    return base;
  };
  return {
    resolve(specifier, referrer): EpsilModuleResolution {
      if (
        !(specifier.startsWith('./') || specifier.startsWith('../')) ||
        !specifier.endsWith('.epsil')
      )
        return { error: 'unsupported-specifier' };
      try {
        return { id: realpathSync(resolve(directoryOf(referrer), specifier)) };
      } catch {
        return { error: 'module-not-found' };
      }
    },
    read(id) {
      try {
        return readFileSync(id, 'utf8');
      } catch {
        return undefined;
      }
    },
    async readAsync(id) {
      try {
        return await readFile(id, 'utf8');
      } catch {
        return undefined;
      }
    },
  };
}
