#!/usr/bin/env node
// The "## [Unreleased]" section of CHANGELOG.md at a release.
//
//   node scripts/changelog-release.mjs release <version> <date>
//     The heading "## [Unreleased]" becomes "## <version> _<date>_", and a
//     new, empty "## [Unreleased]" heading goes above it. An entry written
//     after the release then has a heading that is not the one of a
//     published version. Without an "## [Unreleased]" heading the file is
//     not changed. `scripts/version.sh` runs this.
//
//   node scripts/changelog-release.mjs has-entries
//     Exits 0 when the "## [Unreleased]" section has an entry, 1 when the
//     section is empty or absent. `scripts/release.sh` runs this.
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const HEADING = /^## \[Unreleased\][ \t]*$/m;

/** The changelog `text` with the "## [Unreleased]" heading turned into the
 * heading of `version`, below a new "## [Unreleased]" heading. The text is
 * returned as it is when it has no such heading. */
export function releaseUnreleased(text, version, date) {
  const eol = text.includes('\r\n') ? '\r\n' : '\n';
  return text.replace(
    HEADING,
    () => `## [Unreleased]${eol}${eol}## ${version} _${date}_`
  );
}

/** True when the "## [Unreleased]" section of the changelog `text` has a
 * line that is neither blank nor a heading. */
export function unreleasedHasEntries(text) {
  const start = HEADING.exec(text);
  if (!start) return false;
  const lines = text.slice(start.index + start[0].length).split(/\r?\n/);
  for (const line of lines) {
    if (/^## /.test(line)) return false;
    if (line.trim() !== '' && !line.startsWith('#')) return true;
  }
  return false;
}

function main() {
  const [command, version, date] = process.argv.slice(2);
  const file = new URL('../CHANGELOG.md', import.meta.url);
  const text = readFileSync(file, 'utf8');
  if (command === 'release' && version && date) {
    const released = releaseUnreleased(text, version, date);
    if (released !== text) writeFileSync(file, released);
  } else if (command === 'has-entries') {
    process.exit(unreleasedHasEntries(text) ? 0 : 1);
  } else {
    console.error(
      'usage: changelog-release.mjs release <version> <date> | has-entries'
    );
    process.exit(2);
  }
}

// Run only when this file is the program, not when a test imports it. The
// paths are compared after symlinks are resolved: Node resolves them in
// `import.meta.url` but not in `process.argv[1]`.
if (
  process.argv[1] &&
  realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))
)
  main();
