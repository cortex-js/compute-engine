/**
 * CE-1988: the cost of the objects that compiled code would make at each run
 * to give the host a function value that reads a local of the code, against
 * the cost of a call of the host today. The objects are made by hand, as the
 * design note describes them
 * (`docs/plans/2026-11-29-ce1988-function-value-bindings.md`, section 3.6):
 * no compiled code makes them yet. Each line is the median of 7 runs.
 *
 *   npx tsx scripts/repros/2026-11-29-ce1988-record-cost.mts
 */
import { loadavg } from 'node:os';
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../src/epsil';
import { registerCallFrame, registerFunctionValueScope } from '../../src/compute-engine/boxed-expression/ambient-chain';

const ce = new ComputeEngine() as any;
let sink: any = 0;
ce.declare('hostApply', { signature: '(any) -> real', evaluate: ([f]: any[], { engine }: any) => engine.function('Apply', [f, engine.number(1)]).evaluate() });
ce.declare('hostNoop', { signature: '(any) -> real', evaluate: ([f]: any[], { engine }: any) => { sink = f; return engine.One; } });

const time = (label: string, n: number, f: (i: number) => void) => {
  for (let i = 0; i < Math.min(n, 20000); i++) f(i); // warm up
  const runs: number[] = [];
  for (let r = 0; r < 7; r++) {
    const t0 = process.hrtime.bigint();
    for (let i = 0; i < n; i++) f(i);
    runs.push(Number(process.hrtime.bigint() - t0) / n);
  }
  runs.sort((a, b) => a - b);
  console.log(`${label.padEnd(74)} ${runs[3].toFixed(0).padStart(7)} ns (min ${runs[0].toFixed(0)}, max ${runs[6].toFixed(0)})`);
};
console.log('load average', loadavg().map((x) => x.toFixed(1)).join(' '));

// 1. A call of the host from compiled code today (a function that captures nothing).
const noop = compile(executeEpsil(ce, '(t: real) => hostNoop((x: real) => x + 1)').value) as any;
const app = compile(executeEpsil(ce, '(t: real) => hostApply((x: real) => x + 1)').value) as any;
if (!noop.success || !app.success) throw new Error('control declines');
time('compiled run, host does nothing with the function', 200000, (i) => { sink = noop.run(i); });
time('compiled run, host applies the function (interpreter)', 50000, (i) => { sink = app.run(i); });

// 2. The objects of one run, made by hand on the witness.
const root = executeEpsil(ce, '(t: real) => do { let turn = t / 10; hostNoop((x: real) => x + turn) }').value as any;
const bodyScope = root.op1.localScope;
let literal: any;
const find = (x: any) => { if (x?.operator === 'Function' && x !== root) literal = x; else x?.ops?.forEach(find); };
find(root.op1);
const scopeG = literal.op1.localScope;
const def = bodyScope.bindings.get('turn').value;
const fnValue = (frame: any) => {
  const valueScope = { ...scopeG, parent: frame };
  registerFunctionValueScope(valueScope, scopeG);
  const body = ce._fn('Block', literal.op1.ops, { scope: valueScope });
  return ce._fn('Function', [body, ...literal.ops.slice(1)]);
};
class Slots extends Map<object, unknown> { s: unknown[] = []; }
const marks = new WeakSet<object>();

time('R: record of boxed values (Map, copy of bindings, WeakSet mark, 1 boxed number)', 200000, (i) => {
  const frame = { ...bodyScope, bindings: new Map(bodyScope.bindings) };
  const values = new Map<object, unknown>([[def, ce.number(i / 10)]]);
  registerCallFrame(frame, bodyScope, values);
  marks.add(values);
  sink = fnValue(frame);
});
time('S: record of raw slots (shared bindings, no mark, no boxed number)', 200000, (i) => {
  const frame = { ...bodyScope };
  const values = new Slots();
  values.s[0] = i / 10;
  registerCallFrame(frame, bodyScope, values);
  sink = fnValue(frame);
});
time('C: as S, plus a getter and a setter closure for the local', 200000, (i) => {
  let turn = i / 10;
  const frame = { ...bodyScope };
  const values = new Slots();
  values.s[0] = () => turn;
  values.s[1] = (v: number) => { turn = v; };
  registerCallFrame(frame, bodyScope, values);
  sink = fnValue(frame);
});
time('the function value alone (value scope, Block, Function)', 200000, () => { sink = fnValue(bodyScope); });
time('one boxed number (ce.number)', 1000000, (i) => { sink = ce.number(i / 10); });
time('one WeakSet.add of a new object', 1000000, () => { marks.add({}); });
time('one new object alone', 1000000, () => { sink = {}; });
console.log('load average', loadavg().map((x) => x.toFixed(1)).join(' '));
