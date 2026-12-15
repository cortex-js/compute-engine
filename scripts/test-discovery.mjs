import { existsSync, lstatSync, readFileSync } from 'node:fs';
import { join, posix } from 'node:path';
import { createRequire } from 'node:module';
import { git, isTestPath, root } from './checkout.mjs';

export function selectedTests(changed, explicit = []) {
  const tests = new Set(explicit);
  for (const file of changed) {
    const path = file.replace(/\/__snapshots__\/([^/]+)\.snap$/, '/$1');
    if (isTestPath(path) && existsSync(join(root, path))) tests.add(path);
  }
  return tests;
}

export function coreTests() {
  const files = readFileSync(join(root, 'config/core-tests.txt'), 'utf8')
    .split(/\r?\n/).map(line => line.replace(/#.*/, '').trim()).filter(Boolean);
  if (!files.length) throw new Error('Empty core test set');
  return files;
}

export function isSource(file) {
  return file.startsWith('src/') && file.endsWith('.ts');
}

// Compare the old side of the working diff with the new side of older patches.
// Line numbers drift across revisions, so proximity only raises a score.
function hunkLines(patch, current) {
  const commits = new Map();
  let files = new Map();
  let lines;
  for (const row of patch.split('\n')) {
    if (row.startsWith('commit:')) {
      files = new Map();
      commits.set(row.slice(7), files);
    } else if (row.startsWith('diff --git ')) {
      lines = undefined;
    } else if (!lines && row.startsWith('+++ b/')) {
      lines = [];
      files.set(row.slice(6).trimEnd(), lines);
    } else if (lines && row.startsWith('@@ ')) {
      const match = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(row);
      if (match) lines.push(Number(match[current ? 1 : 2]));
    }
  }
  return current ? files : commits;
}

function history(sources, candidates, warnings) {
  const log = git('log', '-300', '--no-merges', '--no-renames',
    '--format=%x1e%H', '--name-only', '-z', '--', 'src', 'test');
  const related = [];
  for (const record of log.split('\x1e').slice(1)) {
    const [sha, ...files] = record.replace('\0\n', '\0').split('\0');
    if (!/^[a-f0-9]{40,64}$/.test(sha)) continue;
    const source = files.filter(isSource);
    const tests = files.filter(isTestPath);
    const common = source.filter(path => sources.has(path));
    // Broad changes such as a directory move give little evidence of ownership.
    if (!common.length || !tests.length || source.length > 8 || tests.length > 10) continue;
    related.push({ sha, common, tests, size: Math.sqrt(source.length * tests.length) });
  }
  if (!related.length) return;
  const options = ['--no-renames', '--no-ext-diff', '--no-textconv', '-U0',
    '--src-prefix=a/', '--dst-prefix=b/'];
  let current = new Map();
  let old = new Map();
  try {
    current = hunkLines(git('diff', ...options, 'HEAD', '--', ...sources), true);
    if (current.size)
      old = hunkLines(git('log', '--no-walk=unsorted', '--format=commit:%H',
        ...options, ...related.map(c => c.sha), '--', ...current.keys()), false);
  } catch {
    warnings.push('Patch details unavailable. Ranking history by file only.');
  }

  // A hunk within 40 lines adds at least five points. Halve the weight
  // every 50 related commits and spread it across the files in the change.
  for (const [index, { sha, common, tests, size }] of related.entries()) {
    let score = 0;
    let nearby = false;
    for (const path of common) {
      let distance = Infinity;
      for (const line of current.get(path) ?? [])
        for (const past of old.get(sha)?.get(path) ?? [])
          distance = Math.min(distance, Math.abs(line - past));
      if (distance <= 40) nearby = true;
      score += 1 + 10 / (1 + distance / 40);
    }
    for (const file of tests) {
      const item = candidates.get(file);
      if (!item) continue;
      item.commits++;
      if (nearby) item.nearby++;
      item.score += score * 0.5 ** (index / 50) / size;
    }
  }
}

function directImports(sources, candidates, warnings) {
  const ts = createRequire(import.meta.url)('typescript');
  const counts = new Map();
  for (const [file, item] of candidates) {
    const text = readFileSync(join(root, file), 'utf8');
    if (!text.includes('/src/')) continue;
    const imports = ts.preProcessFile(text, true, true).importedFiles;
    const direct = new Set();
    for (const { fileName } of imports) {
      if (!fileName.startsWith('.')) continue;
      const base = posix.join(posix.dirname(file), fileName);
      const paths = /\.[jt]s$/.test(base)
        ? [base.replace(/\.js$/, '.ts')]
        : [base + '.ts', base + '/index.ts'];
      // A file takes precedence over a directory of the same name.
      const path = paths.find(p => sources.has(p) || existsSync(join(root, p)));
      if (sources.has(path)) direct.add(path);
    }
    item.imports = [...direct];
    for (const path of direct) counts.set(path, (counts.get(path) ?? 0) + 1);
  }
  // Importing a common entry point says little about which behavior a test covers.
  for (const [path, count] of counts) {
    if (count <= 25) continue;
    warnings.push(`Ignoring imports of ${path} shared by ${count} tests.`);
    for (const item of candidates.values())
      item.imports = item.imports.filter(file => file !== path);
  }
}

export function discover(paths, selected, limit = 3) {
  const sources = new Set(paths.filter(isSource));
  const result = { sources: [...sources], recommendations: [], covered: [], warnings: [] };
  if (!sources.size) return result;
  const candidates = new Map();
  const files = git('ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', 'test');
  for (const file of files.split('\0')) {
    if (isTestPath(file) && lstatSync(join(root, file), { throwIfNoEntry: false })?.isFile())
      candidates.set(file, { file, imports: [], commits: 0, nearby: 0, score: 0 });
  }
  try {
    directImports(sources, candidates, result.warnings);
  } catch (error) {
    result.warnings.push('Cannot inspect imports: ' + error.message);
    for (const item of candidates.values()) item.imports = [];
  }
  try {
    history(sources, candidates, result.warnings);
  } catch (error) {
    result.warnings.push('Git history unavailable: ' + error.message.split('\n')[0].slice(0, 140));
  }
  const ranked = [];
  for (const item of candidates.values()) {
    if (!item.imports.length && !item.commits) continue;
    if (selected.has(item.file)) {
      result.covered.push(item.file);
      continue;
    }
    item.score += 10 * item.imports.length;
    ranked.push(item);
  }
  ranked.sort((a, b) => b.score - a.score || a.file.localeCompare(b.file));
  result.recommendations = ranked.slice(0, limit).map(({ score, ...item }) => ({
    ...item, confidence: score >= 10 ? 'high' : 'medium',
  }));
  return result;
}

export function printDiscovery(result) {
  for (const warning of result.warnings) console.warn(warning);
  console.log('Suggested tests (advisory only):');
  for (const item of result.recommendations) {
    const reasons = item.imports.map(path => 'imports ' + path);
    if (item.commits) {
      const count = item.commits === 1 ? '1 commit' : item.commits + ' commits';
      reasons.push('changed together in ' + count);
      if (item.nearby) reasons.push(item.nearby + ' nearby');
    }
    console.log(`  ${item.confidence}  ${item.file}\n    ${reasons.join(', ')}`);
  }
  if (!result.recommendations.length) console.log('  No additional matches.');
  if (result.covered.length) console.log('Already selected:', result.covered.length);
}
