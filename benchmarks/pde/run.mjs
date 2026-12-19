import { ComputeEngine, compile } from '../../src/compute-engine.ts';
import { executeEpsil } from '../../src/epsil.ts';
import { copyProbe, guardProbe, probe, scratchProbe } from './probes.mjs';
import { localMaker, privateFills } from './local.mjs';

function variant(kind, program, ce, sys, text) {
  if (kind === 'ce') return [sys, text];
  if (['lists', 'cells', 'indices', 'agree'].includes(kind))
    return [sys, guardProbe(kind, text)];
  if (['fresh', 'zero', 'steps', 'poison'].includes(kind)) {
    if (text.match(/_scratch\?\.\[\d+\]/g)?.length !== 2)
      throw Error('Expected two scratch slots');
    return [scratchProbe(kind, sys), text];
  }
  if (['copy', 'plainCopy', 'typed', 'index', 'ticks'].includes(kind))
    return [sys, copyProbe(kind, text)];
  const sites = privateFills(program);
  if (sites.size !== 3) throw Error('Expected three private fills, got ' + [...sites]);
  let make = sys.arrays.make.map((original, k) =>
    sites.has(k) ? localMaker(ce, original) : original);
  [make, text] = probe(kind, make, text);
  return [Object.create(sys, { arrays: { value: { ...sys.arrays, make } } }), text];
}

export function run(source, mode, log) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const result = executeEpsil(ce, source);
  if (result.diagnostics?.some(d => d.severity === 'error'))
    throw Error(JSON.stringify(result.diagnostics));
  const kernels = {};
  for (const [name, types] of Object.entries({
    thomas: ['real', 'real', 'real', 'list<real>'],
    thetaMethod: ['list<real>', 'real', 'integer', 'real'],
  })) {
    const args = types.map((_, i) => 'arg_' + (i + 1));
    const literal = ce.box(['Function', [name, ...args],
      ...args.map((x, i) => ['Typed', x, "'" + types[i] + "'"])]);
    const variants = ['ce'];
    if (mode === '' || mode === '--check')
      variants.push('local', 'clear', 'reuse', 'checks', 'locals', 'combined');
    if (mode === '--copies' || mode === '--check') {
      variants.push('copy', 'plainCopy', 'index', 'ticks');
      if (name === 'thetaMethod') variants.push('typed');
    }
    if (name === 'thetaMethod' && (mode === '--scratch' || mode === '--check')) {
      variants.push('fresh', 'zero', 'steps');
      if (mode === '--check') variants.push('poison');
    }
    if (mode === '--guards' || mode === '--check') {
      variants.push('lists', 'cells', 'indices');
      if (name === 'thetaMethod') variants.push('agree');
    }
    kernels[name] = {};
    for (const kind of variants) {
      let installed = false;
      globalThis.pdeVariant = (...args) => {
        installed = true;
        return variant(kind, ...args);
      };
      const kernel = compile(literal, { to: 'javascript', fallback: false });
      if (!kernel.success || (mode !== '--baseline' && !installed))
        throw Error('Compilation failed');
      if (mode === '--check' && kind === 'ce' &&
          !/if \(!\('_store' in (v\d+)\)\) return \1\._cells;/.test(kernel.preamble))
        throw Error('Expected a direct private scan result');
      if (mode === '--check' && name === 'thetaMethod' && kind === 'ce') {
        const step = kernel.preamble.match(/const u\d+_thetaMethod =[^]*?^};/m)?.[0];
        if (!step || /u\d+_(lefts|rights)\(/.test(step) ||
            step.match(/u\d+_withBoundary\(/g)?.length !== 1)
          throw Error('Expected only the final padding call');
      }
      kernels[name][kind] = kernel.run;
      if (mode === '--dump') log(kernel.preamble + '\n' + kernel.callCode);
    }
  }
  if (mode === '--dump') return;
  if (mode === '--check') controls(ce, kernels);
  for (const [name, kernel] of Object.entries(kernels)) {
    const heat = name === 'thetaMethod';
    for (const n of [21, 256, 4097, 32768]) {
      const input = [];
      for (let i = 0; i < n; i++)
        input.push(heat ? (i === n-1 ? 0 : Math.sin(Math.PI*i/(n-1)))
          : Math.sin(i*0.04) + Math.cos(i*0.73));
      const call = fn => heat ? () => fn(input, 4, 10, 0.5) : () => fn(-1, 4, -1, input);
      const methods = { hand: handwritten(input, heat) };
      for (const [kind, fn] of Object.entries(kernel)) methods[kind] = call(fn);
      for (const [key, f] of Object.entries(methods))
        verify(input, heat, f, name + '/' + n + '/' + key);
      log(JSON.stringify({ name, n, ... (mode === '--check' ? { checked: Object.keys(methods) }
        : measure(methods, n)) }));
    }
  }
}

function handwritten(input, heat) {
  const n = input.length;
  const size = heat ? n-2 : n;
  const p = new Float64Array(size), q = new Float64Array(size);
  const rhs = new Float64Array(size), out = new Float64Array(n);
  return () => {
    if (heat) {
      out.set(input);
      for (let step = 0; step < 10; step++) {
        for (let i = 0; i < size; i++)
          rhs[i] = out[i+1] + 2*(out[i] - 2*out[i+1] + out[i+2]);
        solve(rhs, -2, 5, -2, p, q, out, 1);
      }
    } else solve(input, -1, 4, -1, p, q, out, 0);
    const list = [];
    for (let i = 0; i < n; i++) list.push(out[i]);
    return list;
  };
}

function solve(d, a, b, c, p, q, out, offset) {
  let cp = c/b, dp = d[0]/b;
  p[0] = cp;
  q[0] = dp;
  for (let i = 1; i < d.length; i++) {
    const m = b - a*cp;
    cp = c/m;
    dp = (d[i] - a*dp)/m;
    p[i] = cp;
    q[i] = dp;
  }
  out[d.length-1+offset] = dp;
  for (let i = d.length-2; i >= 0; i--) {
    dp = q[i] - p[i]*dp;
    out[i+offset] = dp;
  }
}

function verify(input, heat, f, label) {
  const before = input.slice(), n = input.length;
  const s = 8*Math.sin(Math.PI/(2*(n-1)))**2;
  const factor = ((1-s)/(1+s))**10;
  function check(y) {
    if (!Array.isArray(y) || y === input || y.length !== n || input.length !== n)
      throw Error(label + ' shape or alias');
    for (let i = 0; i < n; i++) {
      const actual = heat ? y[i] : 4*y[i] - (y[i-1] ?? 0) - (y[i+1] ?? 0);
      const expected = heat ? before[i]*factor : before[i];
      if (!Object.is(input[i], before[i]) ||
          !(Math.abs(actual-expected) <= 2e-11*Math.max(1, Math.abs(expected))))
        throw Error(label + ' at ' + i + ' got ' + actual + ' expected ' + expected);
    }
  }
  const first = f();
  check(first);
  first[n>>1] = 12345;
  const second = f();
  if (second === first || first[n>>1] !== 12345) throw Error(label + ' reused result');
  check(second);
}

function measure(methods, n) {
  const counts = {}, samples = {}, us = {};
  let checksum = 0;
  function batch(f, count) {
    let sum = 0;
    const start = globalThis.performance.now();
    for (let i = 0; i < count; i++) sum += f()[n>>1];
    const elapsed = globalThis.performance.now() - start;
    checksum += sum;
    return elapsed;
  }
  const keys = Object.keys(methods);
  for (const k of keys) {
    let count = 1;
    while (batch(methods[k], count) < 4 && count < 1048576) count *= 2;
    counts[k] = count;
    samples[k] = [];
  }
  for (let round = 0; round < 12; round++) {
    keys.push(keys.shift());
    for (const k of keys) {
      const time = batch(methods[k], counts[k]);
      if (round >= 3) samples[k].push(1000*time/counts[k]);
    }
  }
  for (const k of keys) us[k] = +[...samples[k]].sort((a,b) => a-b)[4].toPrecision(4);
  return { us, counts, samples, checksum };
}

function controls(ce, kernels) {
  const body = {
    params: [], yields: [4], body: [
      { k: 'const', out: 0, value: { lane: 'real', value: 0 } },
      { k: 'const', out: 1, value: { lane: 'integer', value: 2 } },
      { k: 'op', op: 'arr.from.fill', args: [0, 1, 0], out: 3 },
      { k: 'op', op: 'arr.len', args: [3], out: 4 },
    ],
  };
  const program = { types: { 3: { array: { cell: 'real' } } }, functions: [{ body }] };
  if (!privateFills(program).has(0)) throw Error('Missed length-only use');
  body.yields.push(3);
  if (privateFills(program).size) throw Error('Returned array classified private');

  body.yields.pop();
  // Two instances of one maker after inlining. A single escaping copy
  // must force ordinary construction even for the length-only instance.
  body.body.push({ ...body.body[2], out: 5 });
  program.types[5] = program.types[3];
  for (const escape of [
    { k: 'call', fn: 'consume', args: [5], outs: [6] },
    { k: 'loop', lo: 0, hi: 1, init: [5], outs: [6],
      body: { params: [7, 8], body: [], yields: [8] } },
  ]) {
    body.body.push(escape);
    if (privateFills(program).size) throw Error('Missed escape through ' + escape.k);
    body.body.pop();
  }

  // A result must survive another call with the same scratch size.
  for (const [name, group] of Object.entries(kernels)) {
    const input = [0, -1, 3, 2, 0];
    const call = (fn, x) => name === 'thomas' ? fn(-1, 4, -1, x) : fn(x, 4, 10, 0.5);
    const expected = call(group.ce, input);
    for (const fn of Object.values(group)) {
      const y = call(fn, input);
      call(fn, [0, 2, 4, -1, 0]);
      if (!expected.every((v, i) => Math.abs(y[i]-v) < 1e-12))
        throw Error('Different input changed retained output');
    }
  }
  // A store event before each logical allocation and one on return.
  const note = ce._noteStateEvent;
  let stores = 0;
  ce._noteStateEvent = function (event) {
    if (event.kind === 'object-store') stores++;
    return note.call(this, event);
  };
  try {
    kernels.thomas.ce(-1, 4, -1, [1, 2, 3]);
    if (stores !== 4) throw Error('Expected four Thomas store events');
    stores = 0;
    kernels.thetaMethod.ce([0, 1, 0], 4, 10, 0.5);
    if (stores !== 31) throw Error('Expected 31 heat store events');
  } finally {
    ce._noteStateEvent = note;
  }
  let created = 0;
  ce.arrayCreated = () => created++;
  kernels.thetaMethod.local([0, 1, 0], 4, 10, 0.5);
  if (created !== 30) throw Error('Creation hook bypassed');
  ce.arrayCreated = undefined;
  let requested = false;
  ce.arrayAllocation = () => { requested = true; return false; };
  let refused = false;
  try {
    kernels.thomas.local(-1, 4, -1, [1, 2]);
  } catch {
    refused = true;
  }
  ce.arrayAllocation = undefined;
  if (!requested || !refused) throw Error('Allocation refusal ignored');
}
