// Use only trusted local checkouts. Run from the root in a private worktree.
import { readFileSync, writeFileSync, unlinkSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { screen } from './sites.mjs';
const read = (path) => readFileSync(path, 'utf8');
const mode = process.argv[2];
const destination = resolve(process.argv[3]);
const rows = [];
const dir = 'src/compute-engine/compilation/ir/';
const token = '.sites-' + process.pid;
function replace(s, a, b) {
  if (s.split(a).length !== 2) throw Error('Harness changed at ' + a);
  return s.replace(a, () => b);
}
if (mode === 'epsil') {
  const copy = resolve(dir + token + '.ts');
  const file = resolve('benchmarks/' + token + '.mts');
  const out = file + '.json';
  const printer = replace(
    read(dir + 'print-js.ts'),
    '): JavaScriptResult {',
    '): JavaScriptResult { globalThis.program=p;'
  );
  let source = read('benchmarks/epsil-applications.mts');
  source = replace(
    source,
    '  const { ComputeEngine }',
    `
    const {registerHooks}=await import('node:module');
    registerHooks({resolve(spec,c,next){
      const result=next(spec,c);
      return result.url.endsWith('/ir/print-js.ts') ? {...result,url:result.url.replace('print-js.ts','${token}.ts')} : result;
    }});
    const {screen}=await import('./licm/sites.mjs');
    function inspect(row,kind){
      try { row[kind+'IR']=screen(globalThis.program); }
      catch(error){ row.screenError=String(error); }
    }
    const { ComputeEngine }`
  );
  for (const [kind, expr] of [
    ['typed', 'literal'],
    ['closed', 'call'],
  ]) {
    const stmt =
      'compile(' + expr + ", { to: 'javascript', fallback: false } as any);";
    source = replace(
      source,
      (kind === 'closed' ? 'compiled = ' : '') + stmt,
      'globalThis.program=undefined; ' +
        (kind === 'closed' ? 'compiled = ' : '') +
        stmt +
        "inspect(row,'" +
        kind +
        "');"
    );
  }
  const programs = process.argv.slice(4);
  if (!programs.length)
    for (const f of readdirSync('test/epsil/applications'))
      if (f.endsWith('.epsil')) programs.push(f.slice(0, -6));
  writeFileSync(copy, printer, { flag: 'wx' });
  try {
    writeFileSync(file, source, { flag: 'wx' });
    try {
      for (const program of programs) {
        console.error(program);
        const child = spawnSync(
          process.execPath,
          ['--import', 'tsx', file, '--child', program, 'no-timing', out],
          { stdio: 'inherit' }
        );
        if (child.status !== 0) throw child.error ?? Error(program);
        const report = JSON.parse(read(out));
        unlinkSync(out);
        for (const row of report.rows)
          for (const kind of ['typed', 'closed']) {
            if (row.screenError)
              throw Error(program + ' ' + row.name + ' ' + row.screenError);
            const ir = row[kind + 'IR'];
            if (row[kind] === 'ok' && !ir)
              throw Error(program + ' ' + row.name + ' ' + kind);
            rows.push({
              key: program + '/' + row.name + '/' + kind,
              ok: !!ir,
              ...ir,
            });
          }
      }
    } finally {
      unlinkSync(file);
    }
  } finally {
    unlinkSync(copy);
  }
} else if (mode === 'tycho') {
  const file = resolve('benchmarks/frame/' + token + '.mjs');
  const errors = [];
  globalThis.inspectSites = (key, p) => {
    try {
      rows.push({ key, ok: true, ...screen(p) });
    } catch (e) {
      errors.push(key + ' ' + String(e));
    }
  };
  let source = read('benchmarks/frame/capture.mjs');
  source = replace(
    source,
    'if (!live) cases.set(key, {p, vars, code: r.code, pre: r.preamble});',
    'if (!live) {cases.set(key,true);globalThis.inspectSites(key,p);}'
  );
  const start = source.indexOf('  for (const doc of documents)');
  const end = source.indexOf('} finally {', start);
  if (start < 0 || end < 0) throw Error('Capture changed');
  source =
    source.slice(0, start) +
    '  await audit.runShowcase(process.argv[4]);\n' +
    source.slice(end);
  writeFileSync(file, source, { flag: 'wx' });
  try {
    await import(file);
    if (errors.length) throw Error(errors.join('\n'));
  } finally {
    unlinkSync(file);
  }
} else throw Error('Expected epsil or tycho');
if (!rows.some((r) => r.ok)) throw Error('No programs');
writeFileSync(destination, JSON.stringify(rows), { flag: 'wx' });

const compiled = rows.filter((r) => r.ok);
const sites = compiled.flatMap((r) => r.sites);
console.log(
  JSON.stringify({
    attempts: rows.length,
    compiled: compiled.length,
    withLoops: compiled.filter((r) => r.loops).length,
    withRepeatedCalls: compiled.filter((r) => r.sites.length).length,
    repeatedCalls: sites.length,
    oversized: sites.filter((s) => s.size > 64).length,
    withMath: sites.filter((s) => s.operations.length).length,
    candidates: compiled
      .filter((r) => r.sites.some((s) => s.operations.some((x) => x.available)))
      .map((r) => r.key),
  })
);
