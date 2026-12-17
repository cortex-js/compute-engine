import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdtempSync, unlinkSync, rmdirSync } from 'node:fs';
import { cpus, loadavg, tmpdir } from 'node:os';
import { execFileSync } from 'node:child_process';
import { deserialize } from 'node:v8';
import { compile } from './javascript.mjs';

const cases = deserialize(readFileSync(process.argv[2]));
const check = process.argv.includes('--check');
const smoke = process.argv.includes('--smoke');
const fields = [
  ['voronoi-diagram',0,-1,1,-1,1,['T']],
  ['kelvin-wake',1,-40,0,0,0,[]],
  ['kelvin-wake',0,-40,4,-14.7,14.7,[]],
  ['underwater-caustics',0,-3,3,-4,0.6,['T']],
  ['joukowsky-airfoil',0,-3,3,-1.7,1.7,['a','c_x','c_y']],
  ['lagrange-points',0,-1.35,1.65,-1.35,1.25,['m_e']],
  ['exoplanet-transit',5,-5,15,0,0,[]],
];

// Standalone for the JSC replay of Voronoi, which needs no CE helpers.
function measure(variants, field, check) {
  const [doc, series, left, right, bottom, top] = field;
  const width = bottom === top ? 16384 : 128;
  const n = 16384;
  const xs = Float64Array.from({length:n}, (_,i) => left+(right-left)*((i%width+0.5)/width));
  const ys = Float64Array.from(xs, (_,i) => bottom+(top-bottom)*((Math.floor(i/width)+0.5)*width/n));
  const out = new Float64Array(n), imag = new Float64Array(n);
  const frames = [0,2.75,5.54,0.5].map((T,i) => {
    const a = [0.14,0.01,0.22,-0.04][i], c_x = -0.1, c_y = 0.1;
    const R = Math.sqrt((1-c_x)**2+c_y**2), m_e = [0.9,1.2,2,0.4][i];
    return {x:0,y:0,T,k_0:1/[0.8,1,1.1,0.7][i]**2,a,c_x,c_y,R,
      Gamma:4*Math.PI*R*Math.sin(a+Math.asin(c_y/R)),
      m_e,b:m_e/(100+m_e),omega:Math.sqrt(100+m_e),c:5,x_1:-5,y_p:0.3*3};
  });
  const keys = Object.keys(variants);
  const row = {...frames[0]};
  function fill(v) {
    for (let i=0; i<n; i++) {
      row.x=xs[i];
      row.y=ys[i];
      const value = v.evaluate(row);
      if (doc === 'exoplanet-transit') {
        out[i]=value.re;
        imag[i]=value.im;
      } else out[i]=value;
    }
  }
  let changed=0, nonfinite=0, prior;
  for (const frame of frames) {
    Object.assign(row,frame);
    fill(variants.base);
    const ref = out.slice(), im = imag.slice();
    if (new Set(ref).size<10 || !ref.some(Number.isFinite)) throw Error('flat ' + doc);
    for (const x of ref) if (!Number.isFinite(x)) nonfinite++;
    if (prior) for (let i=0;i<n;i++) changed += Number(!Object.is(prior[i],ref[i]));
    prior=ref;
    for (const k of keys.slice(1)) {
      const v=variants[k];
      v.prepare(row);
      fill(v);
      for (let i=0;i<n;i++) if (!Object.is(ref[i],out[i]) || !Object.is(im[i],imag[i]))
        throw Error([doc,series,k,i,ref[i],out[i]].join(' '));
      for (const [x,y] of [[0,0],[-0,0],[1,0],[2,0],[left,bottom],[right,top]]) {
        row.x=x; row.y=y;
        const a=variants.base.evaluate(row), b=v.evaluate(row);
        if (typeof a === 'number' ? !Object.is(a,b) :
          !Object.is(a.re,b.re) || !Object.is(a.im,b.im)) throw Error('boundary '+doc);
      }
    }
  }
  if (!changed && !series) throw Error('stale ' + doc);
  if (check) return {changed,nonfinite};
  let checksum=0;
  const times = Object.fromEntries(keys.map(k=>[k,{steady:[],total:[],prep:[]}]));
  for (let r=-8;r<16;r++) {
    keys.push(keys.shift());
    Object.assign(row,frames[(r+8)%4]);
    for (const k of keys) {
      const v=variants[k], count=v.frame.length>200 ? 128 : 4096;
      if (v.frame.length) v.prepare(row);
      for (const metric of (r%2 ? ['steady','total'] : ['total','steady'])) {
        const t=globalThis.performance.now();
        if (metric==='total' && v.frame.length) v.prepare(row);
        fill(v);
        const ms=globalThis.performance.now()-t;
        if (r>=0) times[k][metric].push(ms);
        checksum+=out[(r+8)*491] || 0;
      }
      if (v.frame.length) {
        const start=globalThis.performance.now();
        for (let j=0;j<count;j++) {
          v.prepare(frames[j%4]);
          checksum+=v.frame[j%v.frame.length];
        }
        if (r>=0) times[k].prep.push((globalThis.performance.now()-start)*1000/count);
      }
    }
  }
  // Distribute tiny batches across the viewport, including inactive arms.
  // One paired sample covers at least 256 cells and at least 16 refreshes.
  const batches = {};
  if (variants.prepared.frame.length) for (const size of [1,2,4,8,16,32,64,128]) {
    const repeats=Math.max(16,256/size);
    const pair=batches[size]={base:[],prepared:[]};
    for (let r=-3;r<8;r++) for (const k of (r%2 ? ['base','prepared'] : ['prepared','base'])) {
      const v=variants[k];
      const start=globalThis.performance.now();
      for (let j=0;j<repeats;j++) {
        const point=frames[j%4];
        if (k==='prepared') v.prepare(point);
        for (let i=0;i<size;i++) {
          const pos=((j*size+i)*7919+(r+3)*127)%n;
          point.x=xs[pos];
          point.y=ys[pos];
          const value=v.evaluate(point);
          checksum+=(typeof value==='number' ? value : value.re) || 0;
        }
      }
      if (r>=0) pair[k].push((globalThis.performance.now()-start)*1000/repeats);
    }
  }
  if (!Number.isFinite(checksum)) throw Error('invalid checksum '+doc);
  return {changed,nonfinite,times,checksum,batches};
}

function replay(base, prepared, field, check) {
  const variants = {};
  for (const [k,v] of Object.entries({base,prepared})) {
    const frame = new Float64Array(v.size);
    const prepare = Function('frame','_',v.setup).bind(null,frame);
    const evaluate = Function('frame',v.pre+'\nreturn function(_){return ('+v.code+')}')(frame);
    variants[k]={frame,prepare,evaluate};
  }
  return measure(variants,field,check);
}
function jsc(a,b,field) {
  const dir=mkdtempSync(tmpdir()+'/motion-'), file=dir+'/replay.js';
  const pack=v=>({size:v.frame.length,pre:v.pre,code:v.code,setup:v.setup});
  try {
    writeFileSync(file,measure.toString()+'\n'+replay.toString()+
      '\nprint(JSON.stringify(replay(...'+JSON.stringify([pack(a),pack(b),field,check])+')))');
    return JSON.parse(execFileSync('/System/Library/Frameworks/JavaScriptCore.framework/Versions/A/Helpers/jsc',[file],{encoding:'utf8'}));
  } finally {unlinkSync(file);rmdirSync(dir)}
}
const report={cpu:cpus()[0].model,node:process.version,v8:process.versions.v8,load:[loadavg()],results:{}};
for (const field of smoke ? fields.slice(0,2) : fields) {
  const [doc,series,,,,,fixed]=field;
  const [key,f] = [...cases].find(([k])=>k.startsWith(doc+'/series:'+series+'/'));
  const base=compile(f), prepared=compile(f,fixed);
  assert.equal(base.code,f.code);
  assert.equal(base.pre,f.pre);
  const variants={base,prepared};
  if (doc==='voronoi-diagram') {
    assert.equal(compile(f,[]).frame.length,0);
    assert.equal(prepared.setup.match(/Math\.(sin|cos)\(/g).length,32);
    assert.doesNotMatch(prepared.code+prepared.pre,/Math\.(sin|cos)\(/);
  }
  if (doc==='kelvin-wake' && series===1) {
    assert.equal(prepared.frame.length,0);
    assert.equal(prepared.code,base.code);
    assert.equal(prepared.pre,base.pre);
  }
  if (doc==='underwater-caustics') variants.scalar=compile(f,fixed,false);
  const info={};
  for (const [k,v] of Object.entries(variants)) {
    info[k]={sample:Buffer.byteLength(v.pre+v.code),setup:Buffer.byteLength(v.setup),
      bytes:v.frame.byteLength,compileMs:[]};
  }
  const result=measure(variants,field,check);
  if (!check) for (let i=-3;i<12;i++) {
    for (const k of i%2 ? ['prepared','base'] : ['base','prepared']) {
      const start=globalThis.performance.now();
      compile(f,k==='base' ? undefined : fixed);
      if (i>=0) info[k].compileMs.push(globalThis.performance.now()-start);
    }
  }
  report.results[key]={info,...result};
  if (doc==='voronoi-diagram') report.jsc=jsc(base,prepared,field);
  console.error(key, result.changed, info.prepared.bytes);
}
report.load.push(loadavg());
console.log(JSON.stringify(report));
