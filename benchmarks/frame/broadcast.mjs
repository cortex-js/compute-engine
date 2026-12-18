// Measure the public synchronous API, including grid traversal, entry
// conversion, table refresh and result projection. Reuse output buffers.
import assert from 'node:assert/strict';
import { fields, snapshots } from './fields.mjs';

export function compareBatches(cases) {
  assert.equal(cases.size, fields.length);
  const results = {};
  for (const [key, {field, base, candidate}] of cases) {
    assert.equal(candidate.code, base.code);
    assert.equal(candidate.preamble, base.preamble);
    const [,,left,right,bottom,top] = field;
    const axis = (a,b,n) => Float64Array.from({length:n}, (_,i) => a+(b-a)*(i+0.5)/n);
    const x = axis(left,right,bottom === top ? 16384 : 128);
    const y = bottom === top ? undefined : axis(bottom,top,128);
    const frames = snapshots().map(row => {
      row.x = x;
      if (y) row.y = y;
      else delete row.y;
      return Object.fromEntries(Object.entries(row).filter(([name]) => base.freeSymbols.includes(name)));
    });
    const out = new Float64Array(16384);
    const options = {out, layout:'grid'};
    for (const inputs of frames) {
      const ref = base.broadcast(inputs,options).slice();
      assert.ok(new Set(ref).size > 10, key);
      out.fill(NaN);
      assert.deepEqual(candidate.broadcast(inputs,options),ref,key);
    }
    // Output parity alone also passes when a gate silently disables the
    // optimization. Pin the work on a warmed, budgeted Showcase reader.
    if (field[0] === 'voronoi-diagram') {
      const {sin,cos} = Math;
      let calls = 0;
      try {
        Math.sin = t => { calls++; return sin(t); };
        Math.cos = t => { calls++; return cos(t); };
        candidate.broadcast(frames[0], options);
      } finally {
        Math.sin = sin;
        Math.cos = cos;
      }
      assert.equal(calls, 32);
    }
    const samples = {base:[], candidate:[]};
    if (!process.argv.includes('--check')) {
      for (let i=-6; i<12; i++) {
        const inputs = frames[(i+8)%4];
        for (const name of (i%2 ? ['base','candidate'] : ['candidate','base'])) {
          const f = name === 'base' ? base : candidate;
          const start = globalThis.performance.now();
          f.broadcast(inputs,options);
          if (i>=0) samples[name].push(globalThis.performance.now()-start);
        }
      }
    }
    results[key] = samples;
  }
  console.log(JSON.stringify(results));
}
