/** Check the integrator on the integration inputs of casbench.
 *
 * casbench (https://github.com/casbench/casbench.github.io) grades the
 * antiderivatives of several systems on bench H (the 641 integration rules of
 * OpenSymbolicRules, `H_osr/rules.tsv`) and bench F (639 cases sampled from
 * the Rubi test suites, `F_integration/sample.tsv`). This script integrates
 * the same inputs on the current source and checks the answers. It is a
 * regression signal between casbench's runs, not a copy of its grader
 * (`lib/integration_check.jl`): it has no complex sample point and no
 * comparison with a certified antiderivative. It is not part of the test
 * suite, and it makes no network request.
 *
 * The inputs are read from a local clone of casbench. Its `rules.tsv` and
 * `sample.tsv` hold the integrands in a Maple-like syntax that casbench
 * converts to MathJSON in Julia (`lib/adapters/computeengine.jl`), so the
 * script reads instead the per-case rows of casbench's own Compute Engine
 * runs, `results/<host>/<bench>_computeengine.tsv`: column 11 is the request
 * that casbench sent, `{"op": "integrate", "expr": <MathJSON>, "var": "x",
 * "points_eval": [...]}`, with the parameter values of the case (bench H
 * chooses them per rule) and the sample points. A case whose row has no
 * request (casbench could not convert the integrand, or the row of a timeout
 * does not record it) is counted as `no input`.
 *
 * One engine serves every case, set up as casbench's adapter does
 * (`lib/adapters/ce_server.mjs`): `e` and `i` are declared `real`, and the
 * Rubi rules are loaded. Each case runs in a scope of its own, popped after
 * the case. Loading the rules takes about two seconds, so a fresh engine per
 * case would cost more than the integrations.
 *
 * Each case gets one class:
 *   checked      At four or more real sample points the central difference
 *                of the antiderivative agrees with the integrand.
 *   wrong        At a real sample point both are finite real numbers and
 *                they disagree. The case is printed with the point and the
 *                two values.
 *   unverified   Fewer than four usable points. A point is not usable when
 *                the integrand at `x` or `x ± h` is not a finite real number,
 *                when the antiderivative cannot be evaluated at `x ± h`, or
 *                when the central difference is not a finite real number
 *                (its imaginary part is above the tolerance).
 *   unanswered   The result is an `Integrate`, or contains one.
 *   timeout      The time limit (`ce.withTimeLimit`) ended the integration.
 *   error        The engine threw.
 *   no input     The casbench row of the case has no request.
 *
 * The tolerance of a point is `1e-6 * max(|f|, 1)`, where `f` is the value of
 * the integrand: a relative tolerance with an absolute floor. The step is
 * casbench's, h = 1e-5. A point that fails is computed again with a step of
 * h/10, which removes the truncation error of a correct answer whose third
 * derivative is large (a relative error of up to 6e-6 at h on bench H) and
 * leaves the error of a wrong answer unchanged.
 *
 * A second count, "undefined at an exceptional parameter", is made for each
 * answered case (checked, wrong or unverified). `x` and every parameter of
 * the case are set to 1, then each of them in turn to 0, -1 and 2. At each
 * point the integrand is evaluated exactly (`evaluate()`); when its value is
 * an exact rational, every division of the antiderivative (a `Divide`, or a
 * `Power` with a negative exponent) is evaluated exactly, and a division
 * whose operands are exact rationals and whose denominator is 0 marks the
 * point. An operand that is not an exact rational skips that division. The
 * marked points are listed with the case. These are not wrong answers: the
 * antiderivative is valid for generic values of the parameters
 * (`Integrate(x^m, x)` gives `x^(m+1)/(m+1)`, undefined at `m = -1`).
 *
 * Options:
 *   --bench <list>    The benches to run, `H`, `F` or `H,F` (default `H`).
 *   --case <spec>     Run only these case indexes (casbench's `idx`, from 1):
 *                     a number, a range `10-20`, or a comma-separated list
 *                     of them. Repeat the option for more.
 *   --limit <ms>      Time limit of each integration, and separately of the
 *                     checks of its answer (default 5000).
 *   --casbench <dir>  The casbench clone. Default: the environment variable
 *                     `CASBENCH_DIR`, else `~/dev/casbench.github.io`.
 *   --rows <dir>      A directory of `<bench>_computeengine.tsv` files, read
 *                     before those of the clone (for example a newer copy of
 *                     `https://casbench.github.io/data/host-2/`). Repeat the
 *                     option for more. For each case, the first row that has
 *                     a request is used.
 *   --json <file>     Write the record of each case to this file.
 *   --quiet           Print only the summary.
 *
 * The exit code is 1 when a case is `wrong`, 2 for an invalid option or a
 * missing input, 0 otherwise.
 *
 * Examples:
 *   npm run check:integration
 *   npm run check:integration -- --bench F --case 485
 *   npx tsx scripts/check-integration.ts --bench H,F --limit 2000 --json /tmp/integration.json
 */
import { parseArgs } from 'node:util';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { ComputeEngine } from '../src/compute-engine';
import { loadIntegrationRules } from '../src/integration-rules';
import type { Expression } from '../src/compute-engine/global-types';
import type { MathJsonExpression } from '../src/math-json/types';
import { isFunction } from '../src/compute-engine/boxed-expression/type-guards';
import { isExactRationalLiteral } from '../src/compute-engine/boxed-expression/arithmetic-mul-div';
import { asRational } from '../src/compute-engine/boxed-expression/numerics';

type CaseClass =
  | 'checked'
  | 'wrong'
  | 'unverified'
  | 'unanswered'
  | 'timeout'
  | 'error'
  | 'no input';

const CLASSES: CaseClass[] = [
  'checked',
  'wrong',
  'unverified',
  'unanswered',
  'timeout',
  'error',
  'no input',
];

/** A value of the parameters and of `x`. */
type Point = Record<string, number>;

type Mismatch = {
  point: Point;
  /** The central difference of the antiderivative. */
  derivative: number;
  /** The value of the integrand. */
  integrand: number;
};

type CaseRecord = {
  bench: string;
  index: number;
  /** casbench's name of the case, with its integrand in casbench's syntax. */
  name: string;
  class: CaseClass;
  integrand?: MathJsonExpression;
  result?: MathJsonExpression;
  /** The engine's message, for `error`. */
  message?: string;
  /** The number of usable real points. */
  points?: number;
  /** The largest `|F' - f| / max(|f|, 1)` over the usable points. */
  maxError?: number;
  mismatch?: Mismatch;
  /** The points where the integrand has an exact value and the
   * antiderivative divides by zero. */
  exceptional?: Point[];
  ms: number;
};

const BENCHES: Record<string, string> = { H: 'H_osr', F: 'F_integration' };

/** Four usable points, as in casbench. */
const MIN_POINTS = 4;

const TOLERANCE = 1e-6;

function usage(message: string): never {
  console.error(`check-integration: ${message}`);
  process.exit(2);
}

//
// Options
//

const { values: options } = parseArgs({
  options: {
    'bench': { type: 'string', default: 'H' },
    'case': { type: 'string', multiple: true },
    'limit': { type: 'string', default: '5000' },
    'casbench': { type: 'string' },
    'rows': { type: 'string', multiple: true },
    'json': { type: 'string' },
    'quiet': { type: 'boolean', default: false },
  },
});

const benches = options.bench.split(',').map((b) => b.trim().toUpperCase());
for (const b of benches)
  if (!(b in BENCHES)) usage(`unknown bench "${b}" (use H, F or H,F)`);

const limit = Number(options.limit);
if (!Number.isFinite(limit) || limit <= 0)
  usage(`--limit must be a positive number of milliseconds, got "${options.limit}"`);

let selected: Set<number> | undefined;
for (const spec of options.case ?? []) {
  selected ??= new Set();
  for (const part of spec.split(',')) {
    const m = /^\s*(\d+)\s*(?:-\s*(\d+)\s*)?$/.exec(part);
    if (!m) usage(`invalid --case "${part}" (use 12, 10-20 or 1,5,9)`);
    const from = Number(m[1]);
    const to = m[2] === undefined ? from : Number(m[2]);
    if (to < from) usage(`invalid --case range "${part}"`);
    for (let i = from; i <= to; i++) selected.add(i);
  }
}

const casbench =
  options.casbench ??
  process.env.CASBENCH_DIR ??
  join(homedir(), 'dev', 'casbench.github.io');

//
// Inputs
//

type Row = {
  index: number;
  name: string;
  request?: {
    expr: MathJsonExpression;
    var: string;
    points_eval: Array<Record<string, number | MathJsonExpression>>;
  };
};

/** The rows of one bench, by case index. The first row of a case that has a
 * request wins. */
function readRows(bench: string): Map<number, Row> {
  const file = `${BENCHES[bench]}_computeengine.tsv`;
  const dirs = [...(options.rows ?? [])];
  const results = join(casbench, 'results');
  if (existsSync(results))
    for (const host of readdirSync(results, { withFileTypes: true }).sort(
      (a, b) => a.name.localeCompare(b.name)
    ))
      if (host.isDirectory()) dirs.push(join(results, host.name));

  const rows = new Map<number, Row>();
  let found = 0;
  for (const dir of dirs) {
    const path = join(dir, file);
    if (!existsSync(path)) continue;
    found += 1;
    const lines = readFileSync(path, 'utf8').split('\n');
    const header = lines[0].split('\t');
    const col = (name: string) => header.indexOf(name);
    const [cIdx, cCase, cInput] = [col('idx'), col('case'), col('input')];
    if (cIdx < 0 || cCase < 0 || cInput < 0)
      usage(`${path}: no column idx, case or input`);
    for (const line of lines.slice(1)) {
      const f = line.split('\t');
      const index = Number(f[cIdx]);
      if (!Number.isInteger(index) || index < 1 || f[cCase] === '_load')
        continue;
      const input = f[cInput]?.trim();
      let request: Row['request'];
      if (input) {
        try {
          const parsed = JSON.parse(input);
          if (parsed.op === 'integrate') request = parsed;
        } catch {
          // A request that is not JSON is treated as missing.
        }
      }
      const previous = rows.get(index);
      if (previous === undefined || (!previous.request && request))
        rows.set(index, { index, name: f[cCase], request });
    }
  }
  if (found === 0)
    usage(
      `no file ${file} in ${join(casbench, 'results', '*')}${options.rows ? ' or in --rows' : ''}.\n` +
        `Clone https://github.com/casbench/casbench.github.io to ~/dev/casbench.github.io,\n` +
        `or give its location with --casbench <dir> or CASBENCH_DIR.`
    );
  return rows;
}

if (!existsSync(casbench) && !options.rows)
  usage(
    `no casbench clone at ${casbench}.\n` +
      `Clone https://github.com/casbench/casbench.github.io there, or give its location\n` +
      `with --casbench <dir> or the environment variable CASBENCH_DIR.`
  );

//
// The engine
//

const ce = new ComputeEngine();
// casbench's parameters `e` and `i` are variables, not Euler's number and the
// imaginary unit (casbench sends those as `Exp` and `ImaginaryUnit`).
ce.declare('e', 'real');
ce.declare('i', 'real');
loadIntegrationRules(ce);

function isCancellation(err: unknown): boolean {
  return err instanceof Error && err.name === 'CancellationError';
}

/** The value of `expr` at `point` as a complex number, or `undefined` when
 * it is not a finite number or the evaluation throws. */
function numericValue(
  expr: Expression,
  point: Point
): { re: number; im: number } | undefined {
  try {
    const v = expr.subs(point).N();
    const re = v.re;
    const im = v.im;
    if (typeof re !== 'number' || !Number.isFinite(re)) return undefined;
    if (typeof im !== 'number' || !Number.isFinite(im)) return undefined;
    return { re, im };
  } catch (err) {
    if (isCancellation(err)) throw err;
    return undefined;
  }
}

/** The value as a real number, when its imaginary part is negligible. */
function realValue(expr: Expression, point: Point): number | undefined {
  const v = numericValue(expr, point);
  if (v === undefined) return undefined;
  if (Math.abs(v.im) > 1e-9 * Math.max(Math.abs(v.re), 1)) return undefined;
  return v.re;
}

/** The parameters of a case (every name of its first sample point except
 * `x`) and its real sample points `x0`, each with the two points of its
 * central difference. casbench sends each real point as `x0 - h, x0, x0 + h`. */
function samplePoints(row: Row): {
  params: Point;
  stencils: Array<[number, number, number]>;
} {
  const pts = row.request!.points_eval;
  const params: Point = {};
  for (const [k, v] of Object.entries(pts[0] ?? {}))
    if (k !== 'x' && typeof v === 'number') params[k] = v;
  const xs = pts.map((p) => p.x).filter((x) => typeof x === 'number');
  const stencils: Array<[number, number, number]> = [];
  for (let i = 0; i + 2 < xs.length; i += 3)
    stencils.push([xs[i] as number, xs[i + 1] as number, xs[i + 2] as number]);
  return { params, stencils };
}

/**
 * Check an antiderivative `F` of `f` by central differences at real points.
 * `stencils` lists `[x0 - h, x0, x0 + h]` for each sample point.
 */
function checkAntiderivative(
  f: Expression,
  F: Expression,
  params: Point,
  stencils: Array<[number, number, number]>
): { class: 'checked' | 'wrong' | 'unverified'; points: number; maxError: number; mismatch?: Mismatch } {
  let points = 0;
  let maxError = 0;
  for (const [xm, x0, xp] of stencils) {
    const at = (x: number): Point => ({ ...params, x });
    const fx = realValue(f, at(x0));
    if (fx === undefined) continue;
    // The integrand must be finite and real on the whole stencil, so that a
    // pole or a branch point next to x0 does not make the difference
    // meaningless.
    if (realValue(f, at(xm)) === undefined || realValue(f, at(xp)) === undefined)
      continue;
    const scale = Math.max(Math.abs(fx), 1);
    // The real central difference over `[a, b]`, or `undefined` when it is
    // not a finite real number: the antiderivative crosses a branch cut
    // between `a` and `b`, or its imaginary part is not constant.
    const difference = (a: number, b: number): number | undefined => {
      const Fb = numericValue(F, at(b));
      const Fa = numericValue(F, at(a));
      if (Fa === undefined || Fb === undefined) return undefined;
      const dRe = (Fb.re - Fa.re) / (b - a);
      const dIm = (Fb.im - Fa.im) / (b - a);
      if (!Number.isFinite(dRe) || !Number.isFinite(dIm)) return undefined;
      if (Math.abs(dIm) > TOLERANCE * scale) return undefined;
      return dRe;
    };
    let dRe = difference(xm, xp);
    if (dRe === undefined) continue;
    points += 1;
    let err = Math.abs(dRe - fx) / scale;
    // The truncation error of a central difference is proportional to
    // h^2 F'''(x0): with h = 1e-5 it reaches a relative 6e-6 on correct
    // answers of bench H (cases 318 and 446, where F''' is large). The
    // difference with a step ten times smaller divides it by 100; a wrong
    // answer does not move.
    if (err > TOLERANCE) {
      const h = (xp - xm) / 20;
      const refined = difference(x0 - h, x0 + h);
      if (refined !== undefined) {
        dRe = refined;
        err = Math.abs(dRe - fx) / scale;
      }
    }
    maxError = Math.max(maxError, err);
    if (err > TOLERANCE)
      return {
        class: 'wrong',
        points,
        maxError,
        mismatch: { point: at(x0), derivative: dRe, integrand: fx },
      };
  }
  return { class: points >= MIN_POINTS ? 'checked' : 'unverified', points, maxError };
}

/** The exact rational value of `expr` at `point`, or `undefined`. */
function exactValue(expr: Expression, point: Point): [number, number] | undefined {
  try {
    const v = expr.subs(point).evaluate();
    if (!isExactRationalLiteral(v)) return undefined;
    const r = asRational(v);
    if (r === undefined) return undefined;
    return [Number(r[0]), Number(r[1])];
  } catch (err) {
    if (isCancellation(err)) throw err;
    return undefined;
  }
}

/** Whether a division of `F` has exact rational operands and a zero
 * denominator at `point`. */
function dividesByZero(F: Expression, point: Point): boolean {
  if (!isFunction(F)) return false;
  if (F.operator === 'Divide' && F.nops === 2) {
    const den = exactValue(F.op2, point);
    if (den !== undefined && den[0] === 0 && exactValue(F.op1, point) !== undefined)
      return true;
  }
  if (F.operator === 'Power' && F.nops === 2) {
    const exponent = exactValue(F.op2, point);
    if (exponent !== undefined && exponent[0] < 0) {
      const base = exactValue(F.op1, point);
      if (base !== undefined && base[0] === 0) return true;
    }
  }
  return F.ops.some((op) => dividesByZero(op, point));
}

/**
 * The points where `f` has an exact rational value and `F` divides by zero:
 * every name at 1, then each name in turn at 0, -1 and 2.
 */
function exceptionalPoints(f: Expression, F: Expression, names: string[]): Point[] {
  const base: Point = Object.fromEntries(names.map((n) => [n, 1]));
  const candidates: Point[] = [base];
  for (const v of [0, -1, 2])
    for (const n of names) candidates.push({ ...base, [n]: v });
  return candidates.filter(
    (pt) => exactValue(f, pt) !== undefined && dividesByZero(F, pt)
  );
}

function containsIntegrate(json: MathJsonExpression): boolean {
  return JSON.stringify(json).includes('"Integrate"');
}

function runCase(bench: string, row: Row): CaseRecord {
  const start = Date.now();
  const record: CaseRecord = { bench, index: row.index, name: row.name, class: 'no input', ms: 0 };
  if (!row.request) return record;
  record.integrand = row.request.expr;
  ce.pushScope();
  try {
    const f = ce.box(row.request.expr);
    let F: Expression;
    try {
      F = ce.withTimeLimit({ ms: limit, label: 'check-integration' }, () =>
        ce.function('Integrate', [f, ce.symbol(row.request!.var)]).evaluate()
      );
    } catch (err) {
      record.class = isCancellation(err) ? 'timeout' : 'error';
      if (record.class === 'error')
        record.message = err instanceof Error ? err.message : String(err);
      return record;
    }
    record.result = F.json;
    if (containsIntegrate(record.result)) {
      record.class = 'unanswered';
      return record;
    }
    const { params, stencils } = samplePoints(row);
    try {
      const check = ce.withTimeLimit({ ms: limit, label: 'check-integration:check' }, () =>
        checkAntiderivative(f, F, params, stencils)
      );
      record.class = check.class;
      record.points = check.points;
      record.maxError = check.maxError;
      if (check.mismatch) record.mismatch = check.mismatch;
    } catch (err) {
      // The checks ran out of time, or the engine threw outside a point.
      record.class = 'unverified';
      record.message = `check: ${err instanceof Error ? err.message : String(err)}`;
    }
    try {
      const names = ['x', ...Object.keys(params).sort()];
      const exceptional = ce.withTimeLimit(
        { ms: limit, label: 'check-integration:exceptional' },
        () => exceptionalPoints(f, F, names)
      );
      if (exceptional.length > 0) record.exceptional = exceptional;
    } catch {
      // Out of time: the case is not counted.
    }
    return record;
  } catch (err) {
    record.class = 'error';
    record.message = err instanceof Error ? err.message : String(err);
    return record;
  } finally {
    ce.popScope();
    record.ms = Date.now() - start;
  }
}

//
// Run
//

/** The names whose value differs from 1, as `m=-1`, or `all 1`. */
function formatExceptional(pt: Point): string {
  const changed = Object.entries(pt).filter(([, v]) => v !== 1);
  return changed.length === 0 ? 'all 1' : changed.map(([k, v]) => `${k}=${v}`).join(',');
}

function formatPoint(pt: Point): string {
  return Object.entries(pt)
    .map(([k, v]) => `${k}=${v}`)
    .join(' ');
}

const records: CaseRecord[] = [];
let anyWrong = false;
const t0 = Date.now();

for (const bench of benches) {
  const rows = readRows(bench);
  const indexes = [...rows.keys()]
    .filter((i) => selected === undefined || selected.has(i))
    .sort((a, b) => a - b);
  if (selected !== undefined)
    for (const i of selected)
      if (!rows.has(i)) usage(`bench ${bench} has no case ${i}`);

  const benchStart = Date.now();
  const counts = Object.fromEntries(CLASSES.map((c) => [c, 0])) as Record<CaseClass, number>;
  const wrong: CaseRecord[] = [];
  const exceptional: CaseRecord[] = [];
  for (const index of indexes) {
    const r = runCase(bench, rows.get(index)!);
    records.push(r);
    counts[r.class] += 1;
    if (r.class === 'wrong') wrong.push(r);
    if (r.exceptional) exceptional.push(r);
    if (!options.quiet && process.stderr.isTTY)
      process.stderr.write(`\r${bench} ${index}/${indexes.length} `);
  }
  if (!options.quiet && process.stderr.isTTY) process.stderr.write('\r\x1b[K');
  anyWrong ||= wrong.length > 0;

  const seconds = ((Date.now() - benchStart) / 1000).toFixed(1);
  console.log(`Bench ${bench} (${BENCHES[bench]}): ${indexes.length} cases, ${seconds} s, limit ${limit} ms`);
  console.log(
    '  ' + CLASSES.map((c) => `${c} ${counts[c]}`).join(', ') +
      `; undefined at an exceptional parameter ${exceptional.length}`
  );
  if (!options.quiet) {
    if (wrong.length > 0) console.log('  Wrong:');
    for (const r of wrong) {
      const m = r.mismatch!;
      console.log(`    ${bench}${r.index}  ${JSON.stringify(r.integrand)}`);
      console.log(`      at ${formatPoint(m.point)}: F' = ${m.derivative}, f = ${m.integrand}`);
    }
    if (exceptional.length > 0) console.log('  Undefined at an exceptional parameter:');
    for (const r of exceptional)
      console.log(`    ${bench}${r.index}  ${r.exceptional!.map(formatExceptional).join('; ')}`);
  }
}

console.log(`Elapsed: ${((Date.now() - t0) / 1000).toFixed(1)} s`);

if (options.json) writeFileSync(options.json, JSON.stringify(records, null, 1) + '\n');

process.exit(anyWrong ? 1 : 0);
