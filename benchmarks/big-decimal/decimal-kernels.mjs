// Run from the repo root. Like ops-bench.mjs, isolate each precision and
// cycle through prebuilt values. Interleave both revisions in the same VM.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { buildSync } from 'esbuild';

const args = process.argv.slice(2);
const check = args.includes('--check');
const logOnly = args.includes('--ln');
const digits = args.filter(x => x !== '--check' && x !== '--ln').map(Number);
if (digits.some(p => !Number.isSafeInteger(p) || p < 2))
  throw Error('Precision must be an integer of at least two digits');
const baseline = process.env.BASELINE ?? 'c19fb710c';
const jsc = '/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc';
const engines = [['v8', process.execPath, 'console.log']];
if (process.platform === 'darwin') engines.push(['jsc', jsc, 'print']);

function bundle(name, dir) {
  for (const file of ['index', 'big-decimal', 'transcendentals', 'utils']) {
    const path = 'src/big-decimal/' + file + '.ts';
    const source = name === 'before'
      ? execFileSync('git', ['show', baseline + ':' + path], { encoding: 'utf8' })
      : readFileSync(path, 'utf8');
    writeFileSync(dir + '/' + file + '.ts', source);
  }
  return buildSync({
    stdin: { contents: "export * from './index'; export * from './utils';", resolveDir: dir },
    bundle: true, write: false, globalName: name, format: 'iife', target: 'es2022',
  }).outputFiles[0].text;
}

function cell(modules, p, { inputs, expected }, check, logOnly) {
  const bits = Math.ceil((p + 21) * Math.log2(10)) + 16;
  const scale = 10n ** BigInt(p - 1);
  const coefficients = inputs.map(x => BigInt(x.replace('.', '')));
  const fp = coefficients.map(x => (x << BigInt(bits)) / scale);
  const squares = logOnly ? [] : coefficients.map(x => x * scale);
  const routes = {};
  const verify = [];
  for (const [tag, m] of Object.entries(modules)) {
    const C = m.BigDecimal;
    C.precision = p;
    const values = inputs.map(x => new C(x));
    for (const op of Object.keys(expected)) {
      const f = i => values[i][op](p);
      const refs = expected[op].map(x => new C(x));
      verify.push(() => refs.forEach((ref, i) => {
        if (!f(i).eq(ref)) throw Error([tag, op, p, i].join(' '));
      }));
      routes[op + '.' + tag] = f;
    }
    if (!logOnly) {
      const root = i => m.bigintSqrt(squares[i]);
      verify.push(() => squares.forEach((n, i) => {
        const q = root(i);
        if (q * q > n || (q + 1n) ** 2n <= n) throw Error('Invalid integer root');
      }));
      routes['isqrt.' + tag] = root;
    }
    routes['fpln.' + tag] = i => m.fpln(fp[i], bits);
    if (expected.exp) routes['fpexp.' + tag] = i => m.fpexp(fp[i], bits);
  }
  verify.forEach(f => f());
  if (check) return {};
  let sink;
  const counts = {}, samples = {}, keys = Object.keys(routes);
  function time(key, n, offset = 0) {
    const f = routes[key];
    const start = performance.now();
    for (let i = 0; i < n; i++) sink = f((i + offset) & 7);
    return (performance.now() - start) * 1000 / n;
  }
  for (const key of keys) {
    // At tens of thousands of digits a single log can take hundreds
    // of milliseconds. Rotate the input between rounds in this case.
    samples[key] = [];
    if (logOnly && p >= 10000) {
      time(key, 4);
      counts[key] = 1;
      continue;
    }
    time(key, 16);
    const estimate = Math.max(0.01, time(key, 8));
    counts[key] = 8 * Math.min(8192, Math.max(1, Math.ceil(1500 / estimate)));
  }
  for (let round = 0; round < 9; round++) {
    for (let j = 0; j < keys.length; j++) {
      const key = keys[(round * 5 + j) % keys.length];
      samples[key].push(time(key, counts[key], counts[key] === 1 ? round : 0));
    }
  }
  if (sink === undefined) throw Error('No result');
  verify.forEach(f => f());
  const us = Object.fromEntries(keys.map(k =>
    [k, [...samples[k]].sort((a, b) => a - b)[4]]));
  return { counts, samples, us };
}

const dir = mkdtempSync(tmpdir() + '/decimal-kernels-');
try {
  const code = bundle('before', dir) + bundle('after', dir);
  const file = dir + '/cell.js';
  const report = { baseline, node: process.version, v8: process.versions.v8,
    cpu: cpus()[0].model, rows: [] };
  for (const p of digits.length ? digits : [21, 50, 100, 200, 500, 1000, 5000]) {
    const fixture = execFileSync('python3', [
      'benchmarks/big-decimal/decimal-kernels.py', String(p), ...(logOnly ? ['--ln'] : []),
    ]);
    report.mpmath = JSON.parse(fixture).version;
    for (const [engine, bin, print] of engines) {
      writeFileSync(file, code + '\n' + print +
        `(JSON.stringify((${cell})({before,after},${p},${fixture},${check},${logOnly})))`);
      const row = JSON.parse(execFileSync(bin, [file], { encoding: 'utf8' }));
      report.rows.push({ engine, p, load: loadavg(), ...row });
      console.error(engine, p, check ? 'checked' : Object.values(row.us).map(x => x.toFixed(2)).join(' '));
    }
  }
  console.log(JSON.stringify(report));
} finally {
  rmSync(dir, { recursive: true });
}
