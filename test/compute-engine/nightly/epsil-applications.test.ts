import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';

import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil, fixEpsil } from '../../../src/epsil';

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

const programs = readdirSync(DIR)
  .filter((name) => name.endsWith('.epsil'))
  .sort();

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

  test.each(programs)(
    '%s is formatted',
    (name) => {
      const source = readFileSync(join(DIR, name), 'utf8');
      const result = fixEpsil(source, { ce: new ComputeEngine() });
      expect(result.ok && result.text).toBe(source);
    },
    TIMEOUT
  );
});
