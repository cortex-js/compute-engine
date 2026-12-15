import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil, fixEpsil, formatEpsil } from '../../../src/epsil';

/**
 * NIGHTLY — the Epsil application programs.
 *
 * The programs of `test/epsil/applications/` are 500 to 1,100 lines long.
 * Each one checks itself against reference values and ends with the string
 * `"<n> passed, <m> failed"`, which its last `// ➔` line repeats. A program
 * runs for seconds, so they run here and not in `test/epsil/corpus.test.ts`.
 * `test/epsil/applications/README.md` describes the format.
 *
 * Each program must also be written in the style of `epsil fix`, which
 * formats (`npx tsx src/cli/epsil.ts fix --write <file>`).
 */

const NIGHTLY = process.env.CE_NIGHTLY === '1';
const describeNightly = NIGHTLY ? describe : describe.skip;

const DIR = join(__dirname, '../../epsil/applications');
const TIMEOUT = 120_000;

/** The programs that the formatter refuses: each has a type on several lines
 * (CE-3204). Remove a name when the formatter accepts the program. */
const NOT_FORMATTED = new Set([
  'bioinformatics.epsil',
  'data-structures.epsil',
  'monkey-interpreter.epsil',
  'ode-solvers.epsil',
  'pde-and-structures.epsil',
]);

const programs = readdirSync(DIR)
  .filter((name) => name.endsWith('.epsil'))
  .sort();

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
      const result = executeEpsil(ce, source, {
        url: name,
        parseLatex: (latex) => ce.parse(latex).json,
      });
      const errors = result.diagnostics
        .filter((diagnostic) => diagnostic.severity === 'error')
        .map((diagnostic) => diagnostic.message);
      expect(errors).toEqual([]);
      expect(result.value.toString()).toBe(expected);
    },
    TIMEOUT
  );

  test.each([...NOT_FORMATTED])('%s is refused by the formatter', (name) => {
    const source = readFileSync(join(DIR, name), 'utf8');
    const result = formatEpsil(source);
    expect(!result.ok && result.diagnostics[0].message[0]).toBe(
      'format-failed'
    );
  });

  test.each(programs.filter((name) => !NOT_FORMATTED.has(name)))(
    '%s is formatted',
    (name) => {
      const source = readFileSync(join(DIR, name), 'utf8');
      const result = fixEpsil(source, { ce: new ComputeEngine() });
      expect(result.ok && result.text).toBe(source);
    },
    TIMEOUT
  );
});
