// Run only in a private checkout with trusted Tycho input.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs';
import { deserialize } from 'node:v8';
import { loadavg } from 'node:os';
import { fields, snapshots } from './fields.mjs';
import { runPasses } from '../../src/compute-engine/compilation/ir/passes.ts';
import { regionsOf, outsOf } from '../../src/compute-engine/compilation/ir/ir.ts';
import { verify } from '../../src/compute-engine/compilation/ir/verify.ts';
import { OPERATORS } from '../../src/compute-engine/compilation/ir/operators.ts';
import { effects, effectTrace, sameTrace } from '../../src/compute-engine/compilation/ir/effects.ts';
import { analyzeVariation } from '../../src/compute-engine/compilation/ir/frame.ts';
import { compile } from './javascript.mjs';

const bench = './';
assert.ok(['capture','run','check'].includes(process.argv[2]),'Expected capture, run or check');
const ir = '../../src/compute-engine/compilation/ir/';
const read = path => readFileSync(new URL(path,import.meta.url), 'utf8');
async function temporary(path, text) {
  path = new URL(path, import.meta.url);
  writeFileSync(path, text, {flag:'wx'});
  try { return await import(path); }
  finally { unlinkSync(path); }
}

if (process.argv[2] === 'capture') {
  process.argv[2] = process.argv[3] ?? 'motion.bin';
  globalThis.beforeMotion = new WeakMap();
  await temporary(bench+'.motion-capture.mjs', read(bench+'capture.mjs')
    .replace('b.onLoad', String.raw`
    b.onLoad({filter:/compilation\/ir\/passes\.ts$/}, ({path}) => ({
      loader:'ts', contents:readFileSync(path,'utf8').replace(
        'if (options.invariants)',
        'if (round === 0 && options.invariants) globalThis.beforeMotion.set(p, structuredClone(p)); if (options.invariants)')
    }));
    b.onLoad`)
    .replace('{p, vars, code:', '{p, early:globalThis.beforeMotion.get(p), vars, code:'));
  process.exit(0);
}

// Add a local consumer immediately before frame slot selection. Leave the
// production splitter, its verification and the JS spellings intact.
const shared = await temporary(bench+'.motion-frame.ts', read(ir+'frame.ts')
  .replaceAll("from './", "from '"+ir)
  .replace('const supported =', 'export const supported =')
  .replace('const slots = new Map', 'globalThis.place(p, analysis, rows); const slots = new Map'));
globalThis.place = place;
globalThis.motionSplit = shared.splitFrame;
const candidate = await temporary(bench+'.motion-js.mjs', read(bench+'javascript.mjs')
  .replace("import { split } from './motion.mjs';", 'const split = globalThis.motionSplit;')
);

// The outermost legal insertion point is the first loop below every
// operand's home. A pinned definition is available to loops below it.
// Crossing an arm is allowed only for total number-mode operations.
function place(p, analysis, rows) {
  if (!analysis) return;
  const bits = new Map([...analysis.axes].map(([bit,a]) => [a.loop,bit]));
  const fx = effects(p,rows);
  const home = new Map(), stack = [];
  const scalar = v => {
    const t = p.types[v];
    return ['real','integer'].includes(t.lane) && !t.shape.length &&
      !t.mayMiss && !t.engine && !t.opaque;
  };
  function visit(r, floor) {
    const depth = stack.length;
    for (const v of r.params) home.set(v,depth);
    const kept = [];
    for (const i of r.body) {
      let at = depth;
      // A literal kept in a loop pins every calculation that uses it.
      if (i.k === 'const' && scalar(i.out) && analysis.values.has(i.out))
        at = floor;
      if (i.k === 'op' && depth > floor && shared.supported.has(i.op) &&
          scalar(i.out) && i.args.every(scalar) && fx.speculatable(i)) {
        const recipe = analysis.values.get(i.out);
        at = Math.max(floor,...i.args.map(v => home.get(v) ?? depth));
        // An unknown frame recipe (e.g. a helper formal) can still
        // have a local SSA definition that dominates the preheader.
        for (let j=at; recipe && j<depth; j++)
          if (recipe.deps & stack[j].bit) at = j+1;
      }
      if (i.k === 'loop' && bits.has(i)) {
        stack.push({bit:bits.get(i),before:kept});
        visit(i.body,floor);
        stack.pop();
      } else for (const child of regionsOf(i))
        visit(child,i.k === 'if' ? floor : depth);
      (at === depth ? kept : stack[at].before).push(i);
      for (const v of outsOf(i)) home.set(v,at);
    }
    r.body = kept;
  }
  for (const f of p.functions) visit(f.body,0);
}

function sites(p) {
  // A changed enclosing path counts each nested definition. No
  // instruction in the selected readers needs an anonymous site.
  const map = new Map();
  function visit(r,path) {
    for (const i of r.body) {
      const id = outsOf(i)[0];
      assert.ok(id !== undefined && !map.has(id));
      map.set(id,{path,op:i.op ?? i.k});
      regionsOf(i).forEach((child,k)=>visit(child,path+'/'+id+'.'+k));
    }
  }
  for (const f of p.functions) visit(f.body,f.name);
  return map;
}
function local(input,fixed,rows,stock) {
  const p = structuredClone(input);
  const ids = new Map(), before = effectTrace(p,rows,ids);
  if (stock) runPasses(p,{invariants:true},rows);
  else place(p,analyzeVariation(p,new Set(fixed),rows),rows);
  verify(p,rows);
  assert.ok(sameTrace(before,effectTrace(p,rows,ids)));
  return p;
}
function compare(p,fixed,rows) {
  const base = sites(p);
  const stock = local(p,fixed,rows,true), trial = local(p,fixed,rows,false);
  const a = sites(stock), b = sites(trial);
  const counts = {both:0,stock:[],trial:[],different:[]};
  for (const [id,{path,op}] of base) {
    const x = a.get(id).path, y = b.get(id).path;
    if (x === y && x !== path) counts.both++;
    else if (x !== y) counts[x === path ? 'trial' : y === path ? 'stock' : 'different'].push(op);
  }
  return {stock,trial,counts};
}

function rowsFor(vars) {
  return [...OPERATORS,...Object.keys(vars ?? {}).map((_,k)=>({
    signatures:['real','integer','boolean'].map(l=>[[],l,'host'+k+'.'+l]),
    arity:0,threads:false,effect:'effectful'
  }))];
}
const bytes = v => [Buffer.byteLength(v.pre+v.code),Buffer.byteLength(v.setup),v.frame.byteLength];
function time(functions,rounds=20) {
  const keys = Object.keys(functions);
  const samples = Object.fromEntries(keys.map(k=>[k,[]]));
  for (let r=-6;r<rounds;r++) {
    keys.push(keys.shift());
    for (const k of keys) {
      const t = globalThis.performance.now();
      functions[k](r);
      if (r>=0) samples[k].push(globalThis.performance.now()-t);
    }
  }
  return Object.fromEntries(keys.map(k=>{
    const s = samples[k].sort((a,b)=>a-b);
    return [k,[s[rounds/4],(s[rounds/2-1]+s[rounds/2])/2,s[3*rounds/4]].map(x=>+x.toFixed(4))];
  }));
}
if (process.argv[2] === 'run') {
  const cases = deserialize(readFileSync(process.argv[3] ?? 'motion.bin'));
  const source = read(bench+'run.mjs');
  const {measure} = await temporary(bench+'.motion-measure.mjs',
    "import { snapshots } from './fields.mjs';\nexport "+
    source.slice(source.indexOf('function measure('),source.indexOf('function replay(')));
  console.log(process.version,process.versions.v8,loadavg());
  // The other series have no input grids here. Compare their local
  // decisions only, without assuming any fixed host input.
  for (const [key,f] of cases) try {
    if (fields.some(([doc,n])=>key.startsWith(doc+'/series:'+n+'/'))) continue;
    const rows = rowsFor(f.vars);
    console.log('other',key,JSON.stringify(compare(f.early,[],rows).counts));
  } catch (error) { console.error(key,error.stack.slice(0,600)); process.exitCode=1; }
  for (const field of fields) try {
    const [doc,n,,,,,fixed] = field;
    const [key,f] = [...cases].find(([key])=>key.startsWith(doc+'/series:'+n+'/'));
    assert.ok(f.early,key);
    const rows = rowsFor(f.vars);
    const {stock,trial,counts} = compare(f.early,fixed,rows);
    const extra = compare(f.p,fixed,rows).counts;
    const compilers = {
      plain:()=>compile(f), frame:()=>compile(f,fixed),
      shared:()=>candidate.compile(f,fixed)
    };
    const kernels = Object.fromEntries(Object.entries(compilers).map(([k,fn])=>[k,fn()]));
    assert.equal(kernels.plain.code,f.code);
    assert.equal(kernels.plain.pre,f.pre);
    const early = {raw:compile({...f,p:f.early}),stock:compile({...f,p:stock}),trial:compile({...f,p:trial})};
    const all = {...kernels,...early};
    const check = measure({base:kernels.plain,frame:kernels.frame,shared:kernels.shared},field,true);
    measure({base:early.raw,stock:early.stock,trial:early.trial},field,true);
    // Passes after the first LICM round can also change arithmetic.
    let crossStage = 'exact';
    try { measure({base:kernels.plain,raw:early.raw},field,true); }
    catch (error) { crossStage = error.message; }
    const sizes = Object.fromEntries(Object.entries(all).map(([k,v])=>[k,bytes(v)]));
    const same = ['pre','code','setup'].every(k=>kernels.frame[k]===kernels.shared[k]);
    const costs = time({...compilers,
      stockLocal:()=>local(f.early,fixed,rows,true),
      trialLocal:()=>local(f.early,fixed,rows,false)});
    const runtime = throughput({...kernels,...early},field);
    console.log(JSON.stringify({key,counts,extra,check,crossStage,sizes,same,costs,runtime}));
  }
  catch(e) { console.error(field[0],e.stack.slice(0,600)); process.exitCode=1; }
  console.log(loadavg());
}

function throughput(kernels,[doc,,left,right,bottom,top]) {
  const n = 16384, width = top === bottom ? n : 128;
  const xs = Float64Array.from({length:n},(_,i)=>left+(right-left)*((i%width+0.5)/width));
  const ys = Float64Array.from(xs,(_,i)=>bottom+(top-bottom)*((Math.floor(i/width)+0.5)*width/n));
  const out = new Float64Array(n), im = new Float64Array(n), frames = snapshots();
  const result = time(Object.fromEntries(Object.entries(kernels).map(([name,k])=>[name,r=>{
    const row = frames[(r+8)%4];
    if (k.frame.length) k.prepare(row);
    for (let j=0;j<n;j++) {
      row.x=xs[j]; row.y=ys[j];
      const v=k.evaluate(row);
      if (doc==='exoplanet-transit') { out[j]=v.re; im[j]=v.im; }
      else out[j]=v;
    }
  }])),12);
  assert.ok(out.some(Number.isFinite));
  return result;
}

if (['check','run'].includes(process.argv[2])) {
  globalThis.motionCompile = candidate.compile;
  const {reduction,helpers} = await temporary(bench+'.motion-check.mjs',read(bench+'check.mjs')
    .replace("import { compile } from './javascript.mjs';",'const compile = globalThis.motionCompile;')
    .replace('analyze, localMotion, split','analyze, localMotion')
    .replace('const real =','const split = globalThis.motionSplit; const real =')+'\nexport {reduction,helpers};');
  const real={lane:'real',shape:[]}, int={lane:'integer',shape:[]};
  const op=(out,op,...args)=>({k:'op',out,op,args});
  const region=(params,body,result)=>({params,body,yields:[result]});
  const loop=(out,hi,body)=>({k:'loop',lo:2,hi,init:[4],outs:[out],body});
  const lit=(out,value)=>({k:'const',out,value:{lane:'integer',value}});
  const types = Array(22).fill(real);
  for (const v of [2,3,5,7,20]) types[v]=int;
  types[9]={lane:'boolean',shape:[]};
  const inner = region([7,8],[
    op(9,'lt',7,0),
    {k:'if',cond:9,outs:[16],then:region([],[
      op(10,'cos',0),op(11,'mul',1,5),op(12,'sin',11),
      op(13,'mul',10,12),op(14,'mul',7,0),op(15,'add',13,14)
    ],15),else:region([],[],1)},
    op(17,'add',8,16)
  ],17);
  const outer = region([5,6],[loop(18,20,inner),op(19,'add',6,18)],19);
  const body=region([0,1],[lit(2,1),lit(3,3),lit(20,4),
    {k:'const',out:4,value:{lane:'real',value:0}},loop(21,3,outer)],21);
  const p={entry:'main',types,functions:[{name:'main',paramNames:['x','T'],
    lengthOf:[false,false],results:[real],body}]};
  const fixed=['T'];
  for (const m of [3,0]) for (const n of [4,0,1,7]) {
    body.body[1].value.value=m;
    body.body[2].value.value=n;
    verify(p,OPERATORS);
    const {stock,trial,counts}=compare(p,fixed,OPERATORS);
    assert.equal(sites(trial).get(10).path,'main');
    assert.equal(sites(trial).get(12).path,'main/21.0');
    assert.equal(sites(trial).get(14).path,sites(p).get(14).path);
    const variants=[compile({p}),compile({p:stock}),compile({p:trial}),
      compile({p},fixed),candidate.compile({p},fixed)];
    if (m===3 && n===4) {
      assert.deepEqual(counts.trial,['cos','mul','sin','mul']);
      assert.equal(variants[4].frame.length,3);
      assert.notEqual(variants[4].code,variants[3].code);
      console.log(counts,variants.map(bytes));
      if (process.argv[2] === 'run') {
        for (const left of [0,5]) console.log('branch',left,
          throughput({stock:variants[1],trial:variants[2],frame:variants[3],shared:variants[4]},
            ['nested',0,left,left+1,0,0]));
      }
    }
    for (const x of [-0,0,1,2,3.5,8,1e100]) for (const T of [-0,0,-1,0.3,1e100]) {
      let sum=0;
      for (let i=1;i<=m;i++) {
        let acc=0;
        for (let j=1;j<=n;j++) acc+=j<x ? Math.cos(x)*Math.sin(T*i)+j*x : T;
        sum+=acc;
      }
      for (const k of variants) {
        k.prepare({T});
        assert.equal(k.evaluate({x,T}),sum);
      }
    }
  }
  // One recipe depends on both indices. It cannot address a 1-D table.
  body.body[1].value.value=3;
  body.body[2].value.value=4;
  inner.body[1].then.body[1].args=[7,5];
  assert.equal(shared.splitFrame(p,fixed),undefined);
  console.log('Nested controls passed');

  failureControls(reduction,helpers);
}

function failureControls(reduction,helpers) {
  const p = reduction.p, fixed=['T'];
  assert.equal(compare(p,fixed,OPERATORS).counts.both,1);
  const loop = p.functions[0].body.body.at(-1);
  for (const flag of [{passes:true},{parallel:true}]) {
    const q=structuredClone(p);
    Object.assign(q.functions[0].body.body.at(-1),flag);
    assert.equal(shared.splitFrame(q,fixed),undefined);
  }
  const carry=structuredClone(p);
  carry.functions[0].body.body.at(-1).body.body[0].args=[6];
  assert.equal(compare(carry,fixed,OPERATORS).counts.both,0);
  assert.equal(sites(local(carry,fixed,OPERATORS,false)).get(7).path,'main/12.0');
  const first = loop.body.body[0];
  // A may-fail operation of loop-independent arguments stays in a
  // zero-trip loop and after a visible read, even for constant bounds.
  const predicate = p.types.push({lane:'boolean',shape:[]})-1;
  p.functions[0].body.body.splice(-1,0,{k:'op',op:'lt',args:[0,1],out:predicate});
  first.op='present';
  first.args=[predicate,0];
  const host = {read:'_.read()'};
  const rows=rowsFor(host);
  for (const prior of [false,true]) {
    if (prior) loop.body.body.unshift({k:'op',op:'host0.real',args:[],out:p.types.push(p.types[0])-1});
    for (const hi of [5,0]) {
      p.functions[0].body.body[1].value.value=hi;
      const {stock,trial,counts}=compare(p,fixed,rows);
      assert.deepEqual(counts.stock,hi && !prior ? ['present'] : []);
      for (const q of [p,stock,trial]) {
        const k=compile({p:q,vars:host});
        let reads=0;
        const evaluate=()=>k.evaluate({x:0,T:1,read:()=>++reads});
        if (hi) assert.throws(evaluate,/expected-present/);
        else assert.equal(evaluate(),0);
        assert.equal(reads,Number(prior && !!hi));
      }
    }
  }
  // Same dependence set, distinct actuals. Neither helper may choose
  // one caller's fixed input for both calls.
  helpers.p.functions[0].body.body[1].args=[0];
  assert.equal(shared.splitFrame(helpers.p,['T','x']),undefined);
  console.log('Failure, effect ordering and caller controls passed');
}

// Distinct fixed arguments prevent one shared slot. A formal is still
// invariant for a reduction inside its own invocation.
if (process.argv[2] === 'check') {
  const real = {lane:'real',shape:[]}, int = {lane:'integer',shape:[]};
  const body = (params,body,v) => ({params,body,yields:[v]});
  const fn = (name,paramNames,region) => ({
    name,paramNames,lengthOf:paramNames.map(()=>false),results:[real],body:region
  });
  const p = {
    entry:'main', types:[real,real,real,real,real,real,int,int,real,int,real,real,real,real],
    functions:[
      fn('main',['x','T'],body([0,1],[
        {k:'call',fn:'sum',args:[0],outs:[2]},
        {k:'call',fn:'sum',args:[1],outs:[3]},
        {k:'op',op:'add',args:[2,3],out:4}
      ],4)),
      fn('sum',['t'],body([5],[
        {k:'const',out:6,value:{lane:'integer',value:1}},
        {k:'const',out:7,value:{lane:'integer',value:3}},
        {k:'const',out:8,value:{lane:'real',value:0}},
        {k:'loop',lo:6,hi:7,init:[8],outs:[13],body:body([9,10],[
          {k:'op',op:'sin',args:[5],out:11},
          {k:'op',op:'add',args:[10,11],out:12}
        ],12)}
      ],13))
    ]
  };
  const fixed=['x','T'];
  verify(p,OPERATORS);
  assert.equal(shared.splitFrame(p,fixed),undefined);
  const {stock,trial,counts}=compare(p,fixed,OPERATORS);
  assert.equal(counts.both,1);
  assert.equal(sites(trial).get(11).path,'sum');
  const sum=t=>Math.sin(t)+Math.sin(t)+Math.sin(t);
  for (const program of [p,stock,trial])
    assert.equal(compile({p:program}).evaluate({x:1,T:-2}),sum(1)+sum(-2));
  console.log('Helper reduction passed');
}
