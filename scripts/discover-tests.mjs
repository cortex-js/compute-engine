import { parseArgs } from 'node:util';
import { changes, localPath } from './checkout.mjs';
import { coreTests, discover, isSource, printDiscovery, selectedTests } from './test-discovery.mjs';

const { values, positionals } = parseArgs({
  allowPositionals: true,
  options: { json: { type: 'boolean' }, paths: { type: 'boolean' }, limit: { type: 'string', default: '3' } },
});
const limit = Number(values.limit);
const paths = positionals.map(localPath);
if ((values.json && values.paths) || !Number.isSafeInteger(limit) || limit < 1 ||
    paths.some(path => !isSource(path))) {
  console.error('Usage: npm run test:discover -- [--json | --paths] [--limit n] [src/file.ts ...]');
  process.exit(2);
}
const changed = changes().map(p => p.file);
const result = discover(paths.length ? paths : changed, selectedTests(changed, coreTests()), limit);
if (values.json) console.log(JSON.stringify(result, null, 2));
else if (values.paths) {
  for (const warning of result.warnings) console.warn(warning);
  for (const { file } of result.recommendations) console.log(file);
  if (!result.recommendations.length) process.exitCode = 1;
} else printDiscovery(result);
