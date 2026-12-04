import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Safari supports regex lookbehind assertions only from version 16.4. In
// earlier versions (iOS 15, which cannot be updated on some iPhones and iPads
// still in use), a regex literal with a lookbehind is a syntax error that
// prevents the whole module from loading, and `new RegExp()` throws "Invalid
// group specifier name". Bundlers cannot transpile them away. Match the
// preceding character and put it back instead (see `siunitxProductsToDsl()`).

const root = join(__dirname, '..', '..');
// Built from pieces so that this file does not contain the sequence itself
const LOOKBEHIND = new RegExp(['\\(', '\\?', '<', '[=!]'].join(''));

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|js|mjs)$/.test(name) ? [path] : [];
  });
}

describe('REGEX COMPATIBILITY', () => {
  it('no lookbehind assertion in src', () => {
    const found = sourceFiles(join(root, 'src')).flatMap((path) =>
      readFileSync(path, 'utf8')
        .split('\n')
        .flatMap((line, i) =>
          LOOKBEHIND.test(line)
            ? [`${relative(root, path)}:${i + 1} ${line.trim()}`]
            : []
        )
    );
    expect(found).toEqual([]);
  });
});
