// Tests of scripts/changelog-release.mjs: what a release does to the
// "## [Unreleased]" heading of the changelog, and when that section counts
// as having an entry.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  releaseUnreleased,
  unreleasedHasEntries,
} from '../changelog-release.mjs';

const PENDING = [
  '## [Unreleased]',
  '',
  '### Resolved Issues',
  '',
  '- **A fix.** Its text mentions [Unreleased].',
  '',
  '## 1.2.3 _2026-01-01_',
  '',
  '- **An older fix.**',
  '',
].join('\n');

test('a release names the section and leaves an empty [Unreleased] heading above it', () => {
  assert.equal(
    releaseUnreleased(PENDING, '1.2.4', '2026-02-01'),
    [
      '## [Unreleased]',
      '',
      '## 1.2.4 _2026-02-01_',
      '',
      '### Resolved Issues',
      '',
      '- **A fix.** Its text mentions [Unreleased].',
      '',
      '## 1.2.3 _2026-01-01_',
      '',
      '- **An older fix.**',
      '',
    ].join('\n')
  );
});

test('the entries of two releases in a row go to the first one', () => {
  const first = releaseUnreleased(PENDING, '1.2.4', '2026-02-01');
  assert.equal(unreleasedHasEntries(first), false);
  const second = releaseUnreleased(first, '1.2.5', '2026-02-02');
  assert.ok(
    second.startsWith(
      '## [Unreleased]\n\n## 1.2.5 _2026-02-02_\n\n## 1.2.4 _2026-02-01_\n\n### Resolved Issues\n'
    )
  );
});

test('a changelog with no [Unreleased] heading is not changed', () => {
  const text = '## 1.2.3 _2026-01-01_\n\n- **A fix** under [Unreleased].\n';
  assert.equal(releaseUnreleased(text, '1.2.4', '2026-02-01'), text);
  assert.equal(unreleasedHasEntries(text), false);
});

test('a file with CRLF line ends keeps them', () => {
  const text = PENDING.replace(/\n/g, '\r\n');
  const released = releaseUnreleased(text, '1.2.4', '2026-02-01');
  assert.ok(
    released.startsWith('## [Unreleased]\r\n\r\n## 1.2.4 _2026-02-01_\r\n')
  );
  assert.equal(/[^\r]\n/.test(released), false);
  assert.equal(unreleasedHasEntries(text), true);
});

test('a section has an entry when it has a line that is not a heading', () => {
  assert.equal(unreleasedHasEntries(PENDING), true);
  assert.equal(
    unreleasedHasEntries('## [Unreleased]\n\n## 1.2.3 _2026-01-01_\n\n- x\n'),
    false
  );
  assert.equal(
    unreleasedHasEntries(
      '## [Unreleased]\n\n### New Features\n\n## 1.2.3 _2026-01-01_\n\n- x\n'
    ),
    false
  );
  assert.equal(unreleasedHasEntries('## [Unreleased]\n'), false);
});
