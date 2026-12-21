import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { nodeModuleHost } from '../../../src/cli/module-host';
import { ComputeEngine } from '../../../src/compute-engine';
import {
  createEpsilModuleChecker,
  createEpsilModuleSession,
  executeEpsil,
  fixEpsil,
} from '../../../src/epsil';

/**
 * NIGHTLY — the Epsil application programs.
 *
 * The programs of `test/epsil/applications/` are 500 lines long or more.
 * Each one checks itself against reference values and ends with the string
 * `"<n> passed, <m> failed"`, which its last `// ➔` line repeats. A program
 * runs for seconds, so they run here and not in `test/epsil/corpus.test.ts`.
 * `test/epsil/applications/README.md` describes the format.
 *
 * A program made of several files is a folder with `main.epsil` and the
 * modules that it imports. `main.epsil` holds the checks and the final
 * string.
 *
 * Each file must also be written in the style of `epsil fix`, which
 * formats (`npx tsx src/cli/epsil.ts fix --write <file>`).
 */

const NIGHTLY = process.env.CE_NIGHTLY === '1';
const describeNightly = NIGHTLY ? describe : describe.skip;

const DIR = join(__dirname, '../../epsil/applications');
const TIMEOUT = 120_000;

const programs = readdirSync(DIR)
  .filter((name) => name.endsWith('.epsil'))
  .sort();

/** The programs made of several files, by the name of their folder. */
const folders = readdirSync(DIR)
  .filter((name) => existsSync(join(DIR, name, 'main.epsil')))
  .sort();

/** Every file of the programs made of several files, from `DIR`. */
const folderFiles = folders.flatMap((folder) =>
  readdirSync(join(DIR, folder))
    .filter((name) => name.endsWith('.epsil'))
    .sort()
    .map((name) => join(folder, name))
);

/** The result of `run()`, and the number of `console.assert` calls that failed
 * in it. A failed assertion prints a message and does not throw. */
function withAssertionCount<T>(run: () => T): {
  result: T;
  failedAssertions: number;
} {
  let failedAssertions = 0;
  const spy = jest.spyOn(console, 'assert').mockImplementation((condition) => {
    if (!condition) failedAssertions += 1;
  });
  try {
    const result = run();
    return { result, failedAssertions };
  } finally {
    spy.mockRestore();
  }
}

describeNightly('the Epsil application programs', () => {
  test('the directory is not empty', () => {
    expect(programs.length).toBeGreaterThan(0);
  });

  test.each(programs)(
    '%s',
    (name) => {
      const source = readFileSync(join(DIR, name), 'utf8');
      const expected = [...source.matchAll(/^\/\/ ➔ (.+)$/gm)].at(-1)?.[1];
      expect(expected).toMatch(/^"\d+ passed, 0 failed"$/);

      const ce = new ComputeEngine();
      const { result, failedAssertions } = withAssertionCount(() =>
        executeEpsil(ce, source, {
          url: name,
          parseLatex: (latex) => ce.parse(latex).json,
        })
      );
      expect(failedAssertions).toBe(0);
      const errors = result.diagnostics
        .filter((diagnostic) => diagnostic.severity === 'error')
        .map((diagnostic) => diagnostic.message);
      expect(errors).toEqual([]);
      expect(result.value.toString()).toBe(expected);
    },
    TIMEOUT
  );

  test.each(folders)(
    '%s/main.epsil',
    (folder) => {
      const url = join(DIR, folder, 'main.epsil');
      const source = readFileSync(url, 'utf8');
      const expected = [...source.matchAll(/^\/\/ ➔ (.+)$/gm)].at(-1)?.[1];
      expect(expected).toMatch(/^"\d+ passed, 0 failed"$/);

      const ce = new ComputeEngine();
      const parseLatex = (latex: string) => ce.parse(latex).json;
      const { result, failedAssertions } = withAssertionCount(() => {
        // The modules run once, before the program, as the command line
        // runs them.
        const session = createEpsilModuleSession(ce, nodeModuleHost(DIR), {
          parseLatex,
        });
        const preparation = session.prepare(source, { url });
        expect(
          preparation.diagnostics.map((diagnostic) => diagnostic.message)
        ).toEqual([]);
        return executeEpsil(ce, source, {
          url,
          parseLatex,
          resolveImport: preparation.resolveImport,
        });
      });
      expect(failedAssertions).toBe(0);
      const errors = result.diagnostics
        .filter((diagnostic) => diagnostic.severity === 'error')
        .map((diagnostic) => diagnostic.message);
      expect(errors).toEqual([]);
      expect(result.value.toString()).toBe(expected);
    },
    TIMEOUT
  );

  // A sum in this program holds `√12941·√26841`, which has no exact value
  // (CE-3378).
  test.each(['off', 'auto'] as const)(
    'orbital-mechanics.epsil has no failed assertion with jit %s',
    (jit) => {
      const source = readFileSync(join(DIR, 'orbital-mechanics.epsil'), 'utf8');
      const ce = new ComputeEngine();
      if (jit === 'off') ce.jit = 'off';
      const { result, failedAssertions } = withAssertionCount(() =>
        executeEpsil(ce, source, {
          parseLatex: (latex) => ce.parse(latex).json,
        })
      );
      expect(failedAssertions).toBe(0);
      expect(result.value.toString()).toBe('"56 passed, 0 failed"');
    },
    TIMEOUT
  );

  test.each([...programs, ...folderFiles])(
    '%s is formatted',
    (name) => {
      const url = join(DIR, name);
      const source = readFileSync(url, 'utf8');
      const ce = new ComputeEngine();
      // As `epsil fix <file>`: the modules of a folder program are read for
      // the names that they export and the types of the imported names.
      const modules = createEpsilModuleChecker(ce, nodeModuleHost(DIR));
      const result = fixEpsil(source, {
        ce,
        moduleExports: (specifier) => modules.exportsOf(specifier, { url }),
        resolveImport: modules.check(source, { url }).resolveImport,
      });
      expect(result.ok && result.text).toBe(source);
    },
    TIMEOUT
  );
});
