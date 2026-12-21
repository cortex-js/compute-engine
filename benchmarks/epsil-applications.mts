/**
 * The functions of the Epsil application programs: which compile, what stops
 * the others, and the compiled time against the interpreted time.
 *
 *   npx tsx benchmarks/epsil-applications.mts [--no-timing] [--json <file>] [<program>…]
 *
 * The programs are those of `test/epsil/applications/`. `--compile` declines
 * each of them as a whole (the first `type` statement), so the unit here is
 * the top-level function. Each program runs in its own process:
 *
 * 1. The program runs with `ce.jit = 'off'`: a time of the interpreter then
 *    holds no compiled callback. Each call of a user function is timed, and
 *    the operands of the slowest call of each function are kept.
 * 2. Each function that was called is compiled for JavaScript in two forms:
 *    `typed`, the literal `(x: T, …) => f(x, …)` with the declared types of
 *    the parameters, and `closed`, the slowest call with its operands. A
 *    function can decline in one form only: an operand such as `pt(3, 6)`
 *    declines by itself, and a parameter of the type `any` says too little.
 * 3. The slowest call runs again, interpreted and compiled (the `closed`
 *    form), and the two values are compared. Replay functions that draw
 *    random numbers from the same seed. An object operand is a live
 *    reference. Its state at entry is gone, so skip replay and timing.
 *
 * Take the box lock for a run with timing. `--no-timing` gives the verdicts
 * and the values only.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { performance } from 'node:perf_hooks';
import { fileURLToPath } from 'node:url';

const FILE = fileURLToPath(import.meta.url);
const ROOT = join(dirname(FILE), '..');
const DIR = join(ROOT, 'test/epsil/applications');

type Row = {
  program: string;
  name: string;
  signature: string;
  calls: number;
  /** Total of the outermost calls, and of the own time of all calls */
  inclusiveMs: number;
  selfMs: number;
  call: string;
  typed: string; // 'ok' or the reason of the decline
  closed: string;
  compileMs: number;
  interpretedMs?: number;
  compiledMs?: number;
  value?: 'same' | 'different' | 'stateful' | 'not compared' | string;
};
type Report = {
  program: string;
  result: string;
  jitMs: number;
  interpretedMs: number;
  rows: Row[];
};

const message = (e: unknown) =>
  (e instanceof Error ? e.message : String(e))
    .replace(/^Could not compile: /, '')
    .replace(/\s+/g, ' ');

const median = (xs: number[]) =>
  xs.sort((a, b) => a - b)[Math.floor(xs.length / 2)];

async function runProgram(program: string, timing: boolean): Promise<Report> {
  const { ComputeEngine } = await import('../src/compute-engine');
  const { executeEpsil } = await import('../src/epsil');
  const { compile } = await import(
    '../src/compute-engine/compilation/compile-expression'
  );
  const { withRandomSeedFrame } = await import(
    '../src/compute-engine/boxed-expression/utils'
  );
  const { sumVariantInfo } = await import('../src/compute-engine/sum-representation');
  const { typeToString } = await import('../src/common/type/serialize');

  const source = readFileSync(join(DIR, `${program}.epsil`), 'utf8');
  const execute = (ce: any) =>
    executeEpsil(ce, source, {
      url: program,
      parseLatex: (latex: string) => ce.parse(latex).json,
    });

  // The time of the program as a user runs it (automatic compilation on)
  let start = performance.now();
  execute(new ComputeEngine());
  const jitMs = performance.now() - start;

  // The interpreted run, with each user function timed
  const ce: any = new ComputeEngine();
  ce.jit = 'off';
  const names = [
    ...new Set(
      [...source.matchAll(/^(?:async )?function (\w+)/gm)].map((m) => m[1])
    ),
  ];
  type Call = {
    calls: number;
    inclusive: number;
    self: number;
    max: number;
    depth: number;
    ops: any;
  };
  const calls = new Map<string, Call>();
  const wrapped = new Set<object>();
  const stack: { child: number }[] = [];
  let recording = true;
  // The operands of a call, with each lazy collection listed: its elements can
  // read the variables of the caller, which are gone when the call runs again.
  // The time it takes is not a time of the program.
  let keepMs = 0;
  const keep = (ops: any): any => {
    const t = performance.now();
    recording = false;
    try {
      return ops.map((op: any) => {
        if (!op.isCollection || op.operator === 'List' || !op.isPure) return op;
        if (typeof op.string === 'string' || op.isFiniteCollection !== true)
          return op;
        if (!['Comprehension', 'Map', 'Filter'].includes(op.operator)) return op;
        return ce.function('List', [...op.each()].map((x: any) => x.evaluate()));
      });
    } catch {
      return ops;
    } finally {
      recording = true;
      keepMs += performance.now() - t;
    }
  };
  const wrap = () => {
    for (const name of names) {
      const op = ce.lookupDefinition(name)?.operator;
      if (!op || wrapped.has(op) || typeof op.evaluate !== 'function') continue;
      wrapped.add(op);
      const evaluate = op.evaluate;
      op.evaluate = function (ops: any, options: any) {
        if (!recording) return evaluate.call(this, ops, options);
        let c = calls.get(name);
        if (!c) {
          c = { calls: 0, inclusive: 0, self: 0, max: -1, depth: 0, ops };
          calls.set(name, c);
        }
        c.calls++;
        c.depth++;
        const frame = { child: 0 };
        stack.push(frame);
        const kept = keepMs;
        const t = performance.now();
        try {
          return evaluate.call(this, ops, options);
        } finally {
          const ms = performance.now() - t - (keepMs - kept);
          stack.pop();
          if (stack.length > 0) stack[stack.length - 1].child += ms;
          c.depth--;
          c.self += ms - frame.child;
          if (c.depth === 0) c.inclusive += ms;
          if (ms > c.max) {
            c.max = ms;
            c.ops = keep(ops);
          }
        }
      };
    }
  };
  const state = ce._boxingState;
  const asProgramStatement = state.asProgramStatement;
  state.asProgramStatement = function (fn: any) {
    wrap();
    return asProgramStatement.call(this, fn);
  };
  start = performance.now();
  const result = execute(ce).value.toString();
  const interpretedMs = performance.now() - start - keepMs;
  recording = false;

  // The JavaScript form of an interpreted value, to compare with compiled code
  const toJs = (e: any): any => {
    const s = e.symbol;
    if (s === 'True') return true;
    if (s === 'False') return false;
    if (s === 'Missing' || s === 'Nothing') return undefined;
    if (typeof e.string === 'string') return e.string;
    if (e.isNumberLiteral || e.numericValue !== undefined) {
      const n = e.N();
      return n.im === 0 ? n.re : { re: n.re, im: n.im };
    }
    // Compare constructor identity as well as its children. In particular
    // the fields of an enumeration are empty for every constructor.
    if (e.operatorDefinition?._mintedTypeConstructor === 'nominal') {
      const ref = e.type.type;
      const info = ref.kind === 'reference' && sumVariantInfo(ce, ref);
      if (info) {
        const args = e.ops.map(toJs);
        if (info.policy === 'erased')
          return info.shape === 'nothing' ? null : info.shape === 'value' ? args[0] : args;
        const names = ref.def.kind === 'tuple'
          ? ref.def.elements.map((x: { name?: string }) => x.name)
          : [];
        const fields = new Map<string, unknown>([['_tag', info.name]]);
        args.forEach((value: unknown, k: number) => {
          let key = names[k];
          if (!key || key === '_tag') {
            key = '_' + k;
            while (names.includes(key) || fields.has(key)) key = '_' + key;
          }
          fields.set(key, value);
        });
        return Object.fromEntries(fields);
      }
    }
    if (e.operator === 'Tuple') return e.ops.map(toJs);
    if (e.operator === 'Dictionary')
      return Object.fromEntries(e.keys.map((k: string) => [k, toJs(e.get(k))]));
    if (e.isCollection)
      return [...e.each()].map(toJs);
    const n = e.N();
    if (n.numericValue !== undefined) return n.re;
    throw new Error('no JavaScript form');
  };
  const same = (a: any, b: any): boolean => {
    if (typeof a === 'number' && typeof b === 'number')
      return (
        a === b ||
        (Number.isNaN(a) && Number.isNaN(b)) ||
        (Number.isFinite(a) &&
          Number.isFinite(b) &&
          Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b)))
      );
    if (typeof a === 'bigint' || typeof b === 'bigint')
      return Number(a) === Number(b);
    if (Array.isArray(a))
      return (Array.isArray(b) || ArrayBuffer.isView(b)) &&
        'length' in b && a.length === b.length && a.every((x, i) => same(x, b[i]));
    if (a && typeof a === 'object')
      return !!b && typeof b === 'object' && !Array.isArray(b) &&
        Object.keys(a).length === Object.keys(b).length &&
        Object.keys(a).every((k) => Object.hasOwn(b, k) && same(a[k], b[k]));
    return a === b;
  };
  const silently = <T,>(fn: () => T): T => {
    const log = console.log;
    console.log = () => {};
    try {
      return fn();
    } finally {
      console.log = log;
    }
  };

  const rows: Row[] = [];
  for (const name of names) {
    const c = calls.get(name);
    if (!c) continue;
    const op = ce.lookupDefinition(name).operator;
    const row: Row = {
      program,
      name,
      signature: String(op.signature),
      calls: c.calls,
      inclusiveMs: c.inclusive,
      selfMs: c.self,
      call: '',
      typed: '',
      closed: '',
      compileMs: 0,
    };
    rows.push(row);

    const type = op.signature.type;
    try {
      const args = [...(type.args ?? []), ...(type.optArgs ?? [])];
      const xs = args.map((_: any, i: number) => `arg_${i + 1}`);
      const literal = ce.box([
        'Function',
        [name, ...xs],
        ...xs.map((x: string, i: number) => [
          'Typed',
          x,
          `'${typeToString(args[i].type)}'`,
        ]),
      ]);
      compile(literal, { to: 'javascript', fallback: false } as any);
      row.typed = 'ok';
    } catch (e) {
      row.typed = message(e);
    }

    const call = ce.function(name, c.ops);
    row.call = call.toString().replace(/\s+/g, ' ').slice(0, 160);
    let compiled: any;
    try {
      const t = performance.now();
      compiled = compile(call, { to: 'javascript', fallback: false } as any);
      row.compileMs = performance.now() - t;
      row.closed = 'ok';
      // An operand that still reads a variable of the caller has no value here
      if ((compiled.freeSymbols ?? []).length > 0) {
        row.value = `not compared: reads ${compiled.freeSymbols.join(', ')}`;
        continue;
      }
    } catch (e) {
      row.closed = message(e);
      continue;
    }

    // The program can have drained a queue or changed a table since
    // the selected call. Even two identical results would not establish
    // agreement if the interpreter changed the compiled call's input.
    if (c.ops.some((x: any) => x._kind === 'object')) {
      row.value = 'not compared: live object operand';
      continue;
    }

    silently(() => {
      // Two independent draws can coincide. Give each replay its own
      // frame, including enumeration of a lazy interpreter result.
      const random = op.drawsRandom;
      const replay = (run: () => unknown) =>
        random ? withRandomSeedFrame(ce, 2024, run) : run();
      const interpret = () => toJs(call.evaluate());
      let reference: any;
      try {
        const t = performance.now();
        reference = replay(interpret);
        row.interpretedMs = performance.now() - t;
        if (!same(reference, replay(interpret))) row.value = 'stateful';
      } catch {
        row.value = 'not compared';
      }
      try {
        const value = replay(() => compiled.run({}));
        row.value ??= same(reference, value)
          ? 'same'
          : `different: interpreted ${JSON.stringify(reference)?.slice(0, 120)}, compiled ${JSON.stringify(value)?.slice(0, 120)}`;
      } catch (e) {
        row.value = `compiled code throws: ${message(e).slice(0, 160)}`;
        return;
      }
      if (!timing) return;
      const sample = (fn: () => void, budgetMs: number): number => {
        let n = 1;
        for (;;) {
          const t = performance.now();
          for (let i = 0; i < n; i++) fn();
          const ms = performance.now() - t;
          if (ms > budgetMs / 5 || n > 1e6) break;
          n *= 4;
        }
        const times: number[] = [];
        for (let k = 0; k < 5; k++) {
          const t = performance.now();
          for (let i = 0; i < n; i++) fn();
          times.push((performance.now() - t) / n);
        }
        return median(times);
      };
      row.compiledMs = sample(() => compiled.run({}), 50);
      // A lazy result is listed, as in the comparison above
      const comparable = row.value !== 'not compared';
      row.interpretedMs = sample(() => {
        const value = call.evaluate();
        if (comparable) toJs(value);
      }, 100);
    });
  }
  return { program, result, jitMs, interpretedMs, rows };
}

const args = process.argv.slice(2);
if (args[0] === '--child') {
  const report = await runProgram(args[1], args[2] === 'timing');
  writeFileSync(args[3], JSON.stringify(report));
  process.exit(0);
}

const timing = !args.includes('--no-timing');
const jsonAt = args.indexOf('--json');
const json = jsonAt >= 0 ? args[jsonAt + 1] : undefined;
const chosen = args.filter(
  (x, i) => !x.startsWith('--') && (jsonAt < 0 || i !== jsonAt + 1)
);
const programs =
  chosen.length > 0
    ? chosen
    : readdirSync(DIR)
        .filter((x) => x.endsWith('.epsil'))
        .map((x) => x.slice(0, -'.epsil'.length))
        .sort();

const { mkdtempSync, rmSync } = await import('node:fs');
const { tmpdir } = await import('node:os');
const temp = mkdtempSync(join(tmpdir(), 'epsil-applications-'));
const reports: Report[] = [];
console.log(
  'program                  functions  typed  closed  jit ms  interpreted ms  result'
);
for (const program of programs) {
  const out = join(temp, `${program}.json`);
  const child = spawnSync(
    process.execPath,
    [
      '--import',
      'tsx',
      FILE,
      '--child',
      program,
      timing ? 'timing' : 'no-timing',
      out,
    ],
    { cwd: ROOT, encoding: 'utf8', timeout: 900_000, killSignal: 'SIGKILL' }
  );
  if (child.status !== 0) {
    console.log(
      `${program.padEnd(25)}FAILED (${child.status ?? child.signal}) ${child.stderr.slice(-600)}`
    );
    continue;
  }
  const report = JSON.parse(readFileSync(out, 'utf8')) as Report;
  reports.push(report);
  const n = (f: (r: Row) => boolean) =>
    String(report.rows.filter(f).length).padStart(6);
  console.log(
    `${program.padEnd(25)}${n(() => true).padStart(9)}${n((r) => r.typed === 'ok')} ${n((r) => r.closed === 'ok')} ${report.jitMs.toFixed(0).padStart(8)}${report.interpretedMs.toFixed(0).padStart(16)}  ${report.result}`
  );
}
rmSync(temp, { recursive: true });
if (json) writeFileSync(json, JSON.stringify(reports, null, 1));

const rows = reports.flatMap((r) => r.rows);
console.log('\nCompiled functions, the smallest gain first');
for (const r of rows
  .filter((r) => r.closed === 'ok' || r.typed === 'ok')
  .sort(
    (a, b) =>
      (a.interpretedMs ?? 0) / (a.compiledMs ?? 1) -
      (b.interpretedMs ?? 0) / (b.compiledMs ?? 1)
  ))
  console.log(
    `${`${r.program}/${r.name}`.padEnd(50)} compile ${r.compileMs.toFixed(0).padStart(5)} ms  interpreted ${(r.interpretedMs ?? NaN).toFixed(3).padStart(10)} ms  compiled ${(r.compiledMs ?? NaN).toFixed(5).padStart(10)} ms  x${((r.interpretedMs ?? NaN) / (r.compiledMs ?? NaN)).toFixed(0).padStart(6)}  ${r.closed === 'ok' ? r.value : 'typed form only'}`
  );
