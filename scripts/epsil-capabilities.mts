/**
 * Static Epsil inventory. Run under the box lock from the repo root with
 * node --import tsx scripts/epsil-capabilities.mts [file.epsil ...]
 * Add --json for the per-file counts and first UTF-16 source ranges.
 * The @power/ rows partition Power sites by exponent syntax.
 * Run with --probe alone to compare the two entry points on small controls.
 */
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { ComputeEngine, compile } from '../src/compute-engine.js';
import { executeEpsil } from '../src/epsil.js';
import type { MathJsonExpression } from '../src/math-json/types.js';
import { machineValue, operand, operands, operator, symbol } from '../src/math-json/utils.js';
import { parseEpsil } from '../src/epsil/parse-epsil.js';
import { compileEpsil } from '../src/epsil/compile-program.js';
import { programTreeSites } from '../src/epsil/program-sites.js';
import { resolveLibraryNames } from '../src/epsil/resolve-library-names.js';

type Count = { count: number; first: readonly [number, number] };

// Classify the spelling before boxing turns some powers into roots or
// reciprocals. A name can denote a constant, a scalar or a collection.
function exponentKind(e: MathJsonExpression) {
  const n = machineValue(e);
  if (n !== null) {
    if (!Number.isInteger(n)) return 'decimal';
    return n < 0 ? 'negative-integer' : 'nonnegative-integer';
  }
  if (operator(e) === 'Divide') {
    const p = machineValue(operand(e, 1));
    const q = machineValue(operand(e, 2));
    if (p !== null && q !== null && q !== 0)
      return p / q < 0 ? 'negative-ratio' : 'nonnegative-ratio';
  }
  if (symbol(e)) return 'name';
  if (operator(e) === 'Range') return 'range';
  return 'expression';
}

function inventory(source: string, file: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  const [parsed, diagnostics] = parseEpsil(source, file, {
    isLibraryFunction: (name) => ce._isLibraryFunction(name),
    typeNames: [...ce._typeResolver.names],
  });
  assert.deepEqual(diagnostics.filter((d) => d.severity === 'error'), [], file);
  const { statements, sites, bindings } = programTreeSites(ce, parsed, source);
  const tree = resolveLibraryNames(parsed, source, ce);
  const nodes = operands(tree);
  assert.equal(nodes.length, statements.length, file);
  const helpers = nodes.map((node) =>
    operator(node) === 'DefineFunction' &&
    /^(check.*|record)$/.test(symbol(operand(node, 1)) ?? '')
  );
  const all = new Map<string, Count>();
  const outside = new Map<string, Count>();
  function add(key: string, statement: number, range: readonly [number, number]) {
    for (const map of helpers[statement] ? [all] : [all, outside]) {
      const item = map.get(key);
      if (item) item.count++;
      else map.set(key, { count: 1, first: range });
    }
  }
  function visit(node: MathJsonExpression, index: number) {
    const head = operator(node);
    if (!head) return;
    const { start, end } = statements[index];
    const span = typeof node === 'object' && 'sourceOffsets' in node
      ? node.sourceOffsets : undefined;
    // A synthesized node may point at a zero-width insertion site.
    const range: Count['first'] = span && span[0] < span[1] ? span : [start, end];
    add(head, index, range);
    if (head === 'Power')
      add('@power/' + exponentKind(operand(node, 2)!), index, range);
    for (const child of operands(node)) visit(child, index);
  }
  nodes.forEach(visit);
  for (const site of sites) {
    if (
      site.deferred && bindings[site.binding].kind === 'program' &&
      (site.role === 'write' || site.role === 'read-write')
    ) add('@captured-write', site.statement, [site.start, site.end]);
  }
  return { file, all: Object.fromEntries(all), outside: Object.fromEntries(outside) };
}

// Bypass the program adapter only on these closed numerical examples.
// This experiment cannot validate general programs, effects or linking.
function probe(source: string, expected: number[]) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.declare('offset', 'real');
  const [tree, diagnostics] = parseEpsil(source, undefined, {
    isLibraryFunction: (name) => ce._isLibraryFunction(name),
    typeNames: [...ce._typeResolver.names],
  });
  assert.deepEqual(diagnostics, []);
  const block = ce.box([
    'Block',
    ['Declare', 'offset', { str: 'real' }, 'offset'],
    ...operands(resolveLibraryNames(tree, source, ce)),
  ]);
  const { run } = compile(block, { fallback: false, constantFold: false });
  assert(run);
  const inputs = [3, -6];
  assert.deepEqual(inputs.map((offset) => run({ offset })), expected);
  const whole = compileEpsil(source, { inputs: { offset: 'real' } });
  if (whole.kind === 'compiled') {
    const entry = whole.program.link({});
    assert.deepEqual(inputs.map((offset) => entry.run({ offset })), expected);
  } else assert.equal(whole.kind, 'declined');
  console.log(JSON.stringify({
    source, expected, program: whole.kind,
    reason: whole.kind === 'compiled' ? undefined : whole.message,
  }));
}

const dir = 'test/epsil/applications';

// Register just the definition in a scratch scope. The direct call has
// dynamic arguments and no interpreter fallback. The whole program must
// also handle the definition itself.
function probeKepler() {
  const file = readFileSync(dir + '/orbital-mechanics.epsil', 'utf8');
  const source = file.match(/^function keplerE\([^]*?^}/m)?.[0];
  assert(source, 'Expected the orbital mechanics keplerE definition');
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  assert.deepEqual(executeEpsil(ce, source).diagnostics, []);
  ce.declare('angle', 'real');
  ce.declare('ecc', 'real');
  const call = ce.function('keplerE', [ce.symbol('angle'), ce.symbol('ecc')]);
  const { run } = compile(call, { fallback: false, constantFold: false });
  assert(run);
  const whole = compileEpsil(source + '\nkeplerE(angle,ecc)', {
    inputs: { angle: 'real', ecc: 'real' },
  });
  assert(whole.kind !== 'invalid');
  const entry = whole.kind === 'compiled' ? whole.program.link({}) : undefined;
  for (const [angle, ecc, expected] of [
    [Math.PI / 6, 0.1, 0.5782551344400951],
    [1, 0, 1],
  ]) {
    const value = run({ angle, ecc });
    assert(typeof value === 'number' && Math.abs(value - expected) < 1e-13);
    if (entry) {
      const result = entry.run({ angle, ecc });
      assert(typeof result === 'number' && Math.abs(result - expected) < 1e-13);
    }
    console.log(JSON.stringify({
      angle, ecc, value, program: whole.kind,
      reason: whole.kind === 'compiled' ? undefined : whole.message,
    }));
  }
}

const args = process.argv.slice(2);
if (args.length === 1 && args[0] === '--probe') {
  probe('offset*2', [6, -12]);
  probe('offset/3', [1, -2]);
  probe('offset^2', [9, 36]);
  probe('offset^(-2)', [1 / 9, 1 / 36]);
  probe('(offset^2)^(3 / 2)', [27, 216]);
  probe('(offset^2)^(-1 / 2)', [1 / 3, 1 / 6]);
  probe('2^offset', [8, 1 / 64]);
  // The real branch at 1/3 and -2/3 differs from JavaScript's Math.pow.
  probe('(-8)^(offset / 9)', [-2, 0.25]);
  // Statistics: reduce the list so both entries return a scalar.
  probe('let xs = [offset, 0, 0]\nsum((xs - sum(xs)/length(xs))^2)', [6, 24]);
  probe('sum([2, 4]^offset)', [72, 1 / 64 + 1 / 4096]);
  probe('sum([offset, 2]^[2, -1])', [9.5, 36.5]);
  // Quantitative finance: a price at each level of the binomial tree.
  probe('let i = 2\nsum(offset * 2^(0..i) * 0.5^(i - (0..i)))', [15.75, -31.5]);
  probe('sign(offset)', [1, -1]);
  probe('sqrt(abs(offset)*3 + 7)', [4, 5]);
  probe('if offset > 0 { offset } else { -offset }', [3, 6]);
  probe('[offset, offset*2][2]', [6, -12]);
  probe('let a = offset\nfor i in 1..3 { a = a + i }\na', [9, 0]);
  probe('let a = offset\nif offset>0 {a = a + 1}\na', [4, -6]);
  probeKepler();
} else {
  census(args);
}

function census(args: string[]) {
  const files = args.filter((arg) => arg !== '--json');
  if (!files.length)
    for (const name of readdirSync(dir).sort())
      if (name.endsWith('.epsil')) files.push(dir + '/' + name);

  const rows = files.map((file) => inventory(readFileSync(file, 'utf8'), file));
  if (args.includes('--json')) console.log(JSON.stringify(rows, null, 2));
  else {
    console.log('head\tfiles\toutside helpers\tsites');
    const keys = new Set(rows.flatMap((row) => Object.keys(row.all)));
    for (const key of [...keys].sort()) {
      const total = rows.filter((r) => Object.hasOwn(r.all, key)).length;
      const outside = rows.filter((r) => Object.hasOwn(r.outside, key)).length;
      const count = rows.reduce((n, r) => n + (Object.hasOwn(r.all, key) ? r.all[key].count : 0), 0);
      console.log([key, total, outside, count].join('\t'));
    }
  }
}
