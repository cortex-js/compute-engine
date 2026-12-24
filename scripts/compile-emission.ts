/**
 * The code that `compile()` emits for the Epsil corpus (`test/epsil/corpus/`)
 * in each configuration of the compiler: JavaScript in the modes `strict`,
 * `complex`, `bigint` and `interval`, and GLSL in the modes `strict` and
 * `complex`. A program that declines is recorded with its message.
 *
 * Use it to show that a refactor of the compiler changes no emitted code:
 *
 *     npx tsx scripts/compile-emission.ts --write <file>    # before
 *     npx tsx scripts/compile-emission.ts --check <file>    # after
 *
 * `--check` prints each program whose record differs and exits with 1.
 * `--only <configuration>` (for example `javascript/bigint`) runs one.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { ComputeEngine } from '../src/compute-engine.js';
import { compile } from '../src/compile.js';
import { parseSource } from '../src/cli/check.js';
import { resolveLibraryNames } from '../src/epsil/resolve-library-names.js';

const CORPUS = fileURLToPath(new URL('../test/epsil/corpus', import.meta.url));

const CONFIGURATIONS = [
  { to: 'javascript', mode: 'strict' },
  { to: 'javascript', mode: 'complex' },
  { to: 'javascript', mode: 'bigint' },
  { to: 'interval-js', mode: undefined },
  { to: 'glsl', mode: 'strict' },
  { to: 'glsl', mode: 'complex' },
] as const;

const { values: args } = parseArgs({
  options: {
    write: { type: 'string' },
    check: { type: 'string' },
    only: { type: 'string' },
  },
});
if ((args.write === undefined) === (args.check === undefined)) {
  console.error(
    'usage: compile-emission.ts --write <file> | --check <file> [--only <configuration>]'
  );
  process.exit(2);
}

function emitted(
  source: string,
  name: string,
  { to, mode }: (typeof CONFIGURATIONS)[number]
): string {
  // A new engine for each program: a compilation can declare names.
  const ce = new ComputeEngine();
  const { ast, diagnostics } = parseSource(source, name, ce);
  if (ast === null || diagnostics.some((d) => d.severity === 'error'))
    return 'not parsed';
  resolveLibraryNames(ast, source, ce);
  try {
    const options = { to, fallback: false, ...(mode && { mode }) };
    const r = compile(ce.box(ast), options as never) as {
      success: boolean;
      code?: string;
      preamble?: string;
      diagnostics?: unknown;
    };
    return JSON.stringify([r.success, r.preamble, r.code, r.diagnostics]);
  } catch (e) {
    return `declined: ${(e as Error).message}`;
  }
}

const programs = readdirSync(CORPUS, { recursive: true, encoding: 'utf8' })
  .filter((x) => x.endsWith('.epsil'))
  .sort()
  .map((x) => join(CORPUS, x));

const records: Record<string, string> = {};
for (const configuration of CONFIGURATIONS) {
  const label = `${configuration.to}/${configuration.mode ?? 'strict'}`;
  if (args.only !== undefined && args.only !== label) continue;
  let compiled = 0;
  for (const path of programs) {
    const name = relative(CORPUS, path).replace(/\\/g, '/');
    const record = emitted(readFileSync(path, 'utf8'), name, configuration);
    if (record.startsWith('[true')) compiled += 1;
    records[`${label} ${name}`] = record;
  }
  console.log(`${label}: ${compiled} of ${programs.length} programs compile`);
}

if (Object.keys(records).length === 0) {
  console.error(`no configuration \`${args.only}\``);
  process.exit(2);
}

if (args.write !== undefined)
  writeFileSync(args.write, JSON.stringify(records, null, 1));
else {
  const before = JSON.parse(
    readFileSync(args.check!, 'utf8')
  ) as typeof records;
  const names = new Set([
    ...Object.keys(records),
    ...Object.keys(before).filter(
      (x) => args.only === undefined || x.startsWith(`${args.only} `)
    ),
  ]);
  const changed = [...names].filter((x) => records[x] !== before[x]);
  for (const x of changed) console.log(`changed: ${x}`);
  console.log(`${changed.length} of ${names.size} records differ`);
  process.exitCode = changed.length > 0 ? 1 : 0;
}
