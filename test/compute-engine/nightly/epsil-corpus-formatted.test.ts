import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

import { formatEpsil } from '../../../src/epsil';

/**
 * NIGHTLY — the Epsil corpus is formatted.
 *
 * Every program of `test/epsil/corpus/` is written in the style of
 * `epsil format`: formatting it changes nothing. A failure is either a program
 * added or edited without formatting (run
 * `npx tsx src/cli/epsil.ts format --write <file>`), or a change of the
 * formatter that changes the layout of real programs, which this suite exists
 * to show. A program the formatter cannot format (`format-failed`) is a
 * defect of the formatter. A program with a syntax error (a corpus program
 * that expects a diagnostic) is not formatted and is skipped.
 */

const NIGHTLY = process.env.CE_NIGHTLY === '1';
const describeNightly = NIGHTLY ? describe : describe.skip;

const CORPUS_DIR = join(__dirname, '../../epsil/corpus');

function corpusFiles(dir: string): string[] {
  const files: string[] = [];
  for (const name of readdirSync(dir).sort()) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) files.push(...corpusFiles(path));
    else if (name.endsWith('.epsil')) files.push(path);
  }
  return files;
}

describeNightly('the Epsil corpus is formatted', () => {
  test.each(corpusFiles(CORPUS_DIR).map((p) => [relative(CORPUS_DIR, p), p]))(
    '%s',
    (_name, path) => {
      const source = readFileSync(path, 'utf8');
      const result = formatEpsil(source);
      if (!result.ok) {
        expect(
          result.diagnostics.filter((d) => d.message[0] === 'format-failed')
        ).toEqual([]);
        return;
      }
      expect(result.warnings).toBeUndefined();
      expect(result.text).toBe(source);
    }
  );
});
