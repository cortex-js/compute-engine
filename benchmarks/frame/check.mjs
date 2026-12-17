import assert from 'node:assert/strict';
import { analyze, localMotion, split } from './motion.mjs';
import { compile } from './javascript.mjs';
import { verify } from '../../src/compute-engine/compilation/ir/verify.ts';
import { OPERATORS } from '../../src/compute-engine/compilation/ir/operators.ts';

const real = {lane:'real', shape:[]}, integer = {lane:'integer', shape:[]};
const op = (out, op, ...args) => ({k:'op', out, op, args});
const constant = (out, value) => ({k:'const', out, value:{lane:'integer', value}});
const body = (params, body, result) => ({params, body, yields:[result]});
const main = (instructions, result) => ({
  name:'main', paramNames:['x','T'], lengthOf:[false,false], results:[real],
  body:body([0,1], instructions, result),
});
const fixture = p => ({p: {entry:'main', ...p}});
const simple = fixture({types:[real,real,real,real], functions:[
  main([op(2,'sin',1),op(3,'mul',0,2)],3),
]});
assert.equal(split(simple.p, []), undefined);
const scalar = compile(simple, ['T']);
for (const T of [-0, 0, 1, -2, 1e100]) {
  scalar.prepare({T});
  assert.ok(Object.is(scalar.evaluate({x:1}), Math.sin(T)));
}
const optional = structuredClone(simple.p);
optional.types[1] = {...real, mayMiss:true};
assert.equal(split(optional, ['T']), undefined);
assert.equal(split({...simple.p, assigns:[{}]}, ['T']), undefined);

const call = (out, v) => ({k:'call', fn:'helper', outs:[out], args:[v]});
const helpers = fixture({types:Array(7).fill(real), functions:[
  main([call(2,1),call(3,1),op(4,'add',2,3)],4),
  {name:'helper', paramNames:['t'], lengthOf:[false], results:[real],
    body:body([5],[op(6,'cos',5)],6)},
]});
assert.equal(split(helpers.p,['T']).size, 1);
helpers.p.functions[0].body.body[1] = call(3,0);
assert.equal(split(helpers.p,['T']), undefined);

// The reduction reads x, T and j. Only cos(x) moves to the local preheader.
// sin(T*j) varies inside the loop but is reusable across the entire batch.
const reduction = fixture({
  types:[real,real,integer,integer,real,integer,real,real,real,real,real,real,real],
  functions:[main([constant(2,1),constant(3,5),
    {k:'const',out:4,value:{lane:'real',value:0}},
    {k:'loop',lo:2,hi:3,init:[4],outs:[12],body:body([5,6],[
      op(7,'cos',0),op(8,'mul',1,5),op(9,'sin',8),op(10,'mul',7,9),
      op(11,'add',6,10),
    ],11)},
  ],12)],
});
const local = structuredClone(reduction.p);
localMotion(local, analyze(local, new Set(['T'])));
verify(local, OPERATORS);
assert.equal(local.functions[0].body.body.at(-2).op, 'cos');
const table = compile(reduction, ['T']);
assert.equal(table.frame.length,5);
for (const T of [0.1,1,2]) {
  table.prepare({T});
  for (const x of [0,1,-2]) {
    let sum = 0;
    for (let j=1; j<=5; j++) sum += Math.cos(x)*Math.sin(T*j);
    assert.equal(table.evaluate({x}), sum);
  }
}
const empty = structuredClone(reduction.p);
empty.functions[0].body.body[1].value.value = 0;
assert.equal(split(empty,['T']), undefined);

// An unselected host read throws. The selected arm must read once per call.
const guarded = fixture({types:[real,real,{lane:'boolean',shape:[]},real,real,real,real],
  functions:[main([op(2,'lt',0,1),{k:'if',cond:2,outs:[6],
    then:body([], [op(3,'host0.real'),op(4,'sin',1),op(5,'add',3,4)],5),
    else:body([],[],0)}],6)]});
guarded.vars = {read:'_.read()'};
const test = compile(guarded,['T']);
test.prepare({T:1});
assert.equal(test.evaluate({x:2,T:1,read(){throw Error()}}),2);
let count = 0;
for (let k=1; k<=2; k++)
  assert.equal(test.evaluate({x:0,T:1,read:()=>++count}), k+Math.sin(1));

// Print the same split with the GLSL backend. This checks only source
// shape. No CPU approximation of the shader's sine is substituted here.
const { ComputeEngine } = await import('../../src/compute-engine.ts');
const { sliceProgram } = await import('../../src/compute-engine/compilation/ir/index.ts');
const { GLSL, printGlsl } = await import('../../src/compute-engine/compilation/ir/print-glsl.ts');
const ce = new ComputeEngine();
const shader = sliceProgram(ce.expr(['Multiply','x',['Sin','T']]), {target:'glsl'});
const uniforms = split(shader, ['T']);
const syntax = {...GLSL, ops:{...GLSL.ops, prepared0:'u_frame0'}};
const source = 'uniform float u_frame0;\n' + printGlsl(uniforms.p, uniforms.rows, syntax).code;
assert.match(source,/return .*u_frame0/);
assert.doesNotMatch(source,/sin\(/);
console.log(source);

const { context } = await import('./javascript.mjs');
const refresh = context(simple,['T']);
const params = {T:0.5};
const view = refresh(params);
params.T = 1;
assert.equal(view.run({x:1}),Math.sin(0.5));
assert.deepEqual(view.broadcast({x:Float64Array.of(0,2)}),Float64Array.of(0,2*Math.sin(0.5)));
assert.throws(()=>view.run({x:1,T:1}),/fixed input/);
const next = refresh(params);
assert.throws(()=>view.run({x:1}),/stale view/);
assert.equal(next.run({x:2}),2*Math.sin(1));
assert.throws(()=>next.broadcast({x:Float64Array.of(1)},{layout:'grid',indexes:['T']}),/varying index/);
assert.deepEqual(next.broadcast({x:2},{layout:'grid',indexes:['x']}),Float64Array.of(0,Math.sin(1)));
assert.throws(()=>refresh({}),TypeError);
assert.throws(()=>next.run({x:2}),/stale view/);

// A draw remains a draw. An absent value throws only in the selected arm.
const draw = structuredClone(guarded.p);
draw.functions[0].body.body[1].then.body[0].op = 'draw';
const random = split(draw,['T']);
assert.equal(random.p.functions[0].body.body[1].then.body[0].op,'draw');
const missing = structuredClone(guarded.p);
missing.functions[0].body.body[1].then.body[0] = op(3,'present',2,0);
const checked = compile({p:missing},['T']);
checked.prepare({T:1});
assert.equal(checked.evaluate({x:2,T:1}),2);
assert.throws(()=>checked.evaluate({x:0,T:1}),/expected-present/);
console.log('Frame controls passed');
