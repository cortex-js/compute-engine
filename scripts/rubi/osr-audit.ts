// Audit of the Rubi integration driver against the counterexamples of
// OpenSymbolicRules (OSR, https://opensymbolicrules.github.io/, MIT).
//
// OSR restates Rubi integration rules as JSON with OpenMath expressions and
// checks each rule in Lean. For a rule refuted over the reals, a finding of
// the rule gives the parameter values of a counterexample. For each such
// rule, this script substitutes those values into the rule's integrand,
// integrates it through the public path (`loadIntegrationRules` and
// `Integrate`), and checks the result by numeric differentiation, as
// `benchmark.ts` does. Parameters the counterexample leaves free get fixed
// rationals; integrands that are the same after substitution run once.
//
// Most counterexamples are degenerate (a zero coefficient that Rubi's rule
// order never sends to the rule), so this checks that the engine stays
// correct on such inputs. It does not depend on Rubi's rule numbering, which
// differs between the Rubi release OSR used and the one bundled here.
//
// Usage (from the repo root):
//   npx tsx scripts/rubi/osr-audit.ts
//       [--osr <path>]      # default: $OSR_INTEGRATION/v1/integration.osr.json,
//                           #   $OSR_INTEGRATION defaults to
//                           #   ~/dev/OpenSymbolicRules/Integration
//       [--report <path>]   # one JSON line per integrand; default:
//                           #   <os tmpdir>/osr-audit-report.jsonl
//       [--only <text>]     # only the OSR rules whose id contains <text>
//
// Get the rules with
//   git clone --depth 1 https://github.com/OpenSymbolicRules/Integration.git
//
// Outcomes:
//   correct           — F′(x) ≈ f(x) at 3 or more points, no failure
//   wrong             — F′(x) ≠ f(x) at 2 or more points
//   result-undefined  — f has values, but F has none at any of those points
//   unsolved          — the result still contains `Integrate`
//   inconclusive      — too few points to decide (most often an integrand
//                       with no value anywhere, such as one with `0^0`)
//   error             — `Integrate` threw
//   skipped           — the rule cannot be instantiated (the counterexample
//                       text was not understood)
// A record also counts the `console.assert` failures the integration raised
// (`asserts`): the engine asserts that arithmetic gets canonical operands.
//
// Run it under the box lock (BUILD.md); a full run takes about 5 minutes.

import { closeSync, openSync, readFileSync, writeSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

import { ComputeEngine } from '../../src/compute-engine';
import type { Expression as BoxedExpression } from '../../src/compute-engine/global-types';
import { isNumber } from '../../src/compute-engine/boxed-expression/type-guards';
import { loadIntegrationRules } from '../../src/compute-engine/rubi/loader';

type Json = any;

/** OpenMath symbols of the OSR integration rules, as MathJSON operators. */
const OPERATORS: Record<string, string> = {
  'arith1#plus': 'Add',
  'arith1#times': 'Multiply',
  'arith1#power': 'Power',
  'arith1#minus': 'Subtract',
  'arith1#unary_minus': 'Negate',
  'arith1#divide': 'Divide',
  'arith1#root': 'Root',
  'transc1#ln': 'Ln',
  'transc1#exp': 'Exp',
  'transc1#sin': 'Sin',
  'transc1#cos': 'Cos',
  'transc1#tan': 'Tan',
  'transc1#sec': 'Sec',
  'transc1#csc': 'Csc',
  'transc1#cot': 'Cot',
  'transc1#arcsin': 'Arcsin',
  'transc1#arccos': 'Arccos',
  'transc1#arctan': 'Arctan',
  'transc1#sinh': 'Sinh',
  'transc1#cosh': 'Cosh',
  'transc1#tanh': 'Tanh',
  'transc1#sech': 'Sech',
  'transc1#csch': 'Csch',
  'transc1#coth': 'Coth',
  'transc1#arcsinh': 'Arsinh',
  'transc1#arccosh': 'Arcosh',
  'transc1#arctanh': 'Artanh',
};

/** Fixed values for the parameters a counterexample leaves free. */
const FREE_VALUES: Json[] = [
  ['Rational', 2, 3],
  ['Rational', 5, 7],
  ['Rational', 3, 4],
  ['Rational', 7, 5],
  ['Rational', 4, 9],
  ['Rational', 9, 8],
];

class Unsupported extends Error {}

function toMathJson(o: Json, values: Record<string, Json>): Json {
  switch (o.kind) {
    case 'OMI':
      return Number(o.integer);
    case 'OMV':
      return o.name in values ? values[o.name] : o.name;
    case 'OMA': {
      if (o.applicant.kind !== 'OMS')
        throw new Unsupported('a metavariable applied as a function');
      const key = `${o.applicant.cd}#${o.applicant.name}`;
      const op = OPERATORS[key];
      if (!op) throw new Unsupported(`OpenMath symbol ${key}`);
      return [op, ...o.arguments.map((a: Json) => toMathJson(a, values))];
    }
    default:
      throw new Unsupported(`OpenMath node ${o.kind}`);
  }
}

/** The integrand and the variable of an OSR pattern `int(lambda x. f)`. */
function integrandOf(pattern: Json): { body: Json; x: string } {
  const p = pattern.kind === 'OMA' ? pattern : pattern.object;
  if (p?.applicant?.name !== 'int')
    throw new Unsupported('pattern is not an integral');
  const lambda = p.arguments[0];
  if (lambda.kind !== 'OMBIND') throw new Unsupported('integrand is not a lambda');
  return { body: lambda.object, x: lambda.variables[0].name };
}

function metavariables(o: Json, out: Set<string>): void {
  if (o.kind === 'OMV') out.add(o.name);
  if (o.kind === 'OMA') for (const a of o.arguments) metavariables(a, out);
}

/** The parameter values of a counterexample finding. The findings read
 * "counterexample: at b = -2, c = 1/2 and the other metavariables 0 the
 * conditions hold and …", or "counterexample: with every metavariable 0 …" (or "at every …"). */
function parseCounterexample(
  finding: string
): { values: Record<string, Json>; othersZero: boolean } | null {
  if (/^counterexample: (?:with|at) every metavariable 0/.test(finding))
    return { values: {}, othersZero: true };
  const m = finding.match(
    /^counterexample: (?:at|for) (.*?)(?: the conditions? |,? the integrand| and the conditions hold)/
  );
  if (!m) return null;
  let othersZero = false;
  const text = m[1].replace(/,? and the other metavariables 0$/, () => {
    othersZero = true;
    return '';
  });
  const values: Record<string, Json> = {};
  for (const part of text.split(/, and |, | and /)) {
    const names = part.split('=').map((s) => s.trim());
    const value = parseNumber(names.pop()!);
    if (value === null) return null;
    for (const name of names) {
      if (!/^[A-Za-z]\w*$/.test(name)) return null;
      values[name] = value;
    }
  }
  return { values, othersZero };
}

function parseNumber(s: string): Json | null {
  const t = s.replace(/\s+/g, '');
  let m = t.match(/^(-?\d+)$/);
  if (m) return Number(m[1]);
  m = t.match(/^(-?\d+)\/(\d+)$/);
  if (m) return ['Rational', Number(m[1]), Number(m[2])];
  return null;
}

// Numeric check. The points include x = 1 and its neighbors, where OSR's
// counterexamples place the integrand.
type C = { re: number; im: number };
const X_POINTS = [
  1.0, 1.07, 0.93, 0.31, 0.73, 1.27, 1.83, 2.41, 2.97, 0.52, 1.61, -0.23,
  -0.41, -0.87, -1.31, 0.11, -0.17, -2.17,
];
const COMPLEX_POINTS: C[] = [
  { re: 0.37, im: 0.59 },
  { re: -0.43, im: 0.91 },
  { re: 1.21, im: -0.33 },
  { re: 0.83, im: 1.47 },
];
const REL_TOL = 1e-5;

function valueAt(
  ce: ComputeEngine,
  e: BoxedExpression,
  x: string,
  v: number | C
): C | null {
  try {
    const r = ce.withTimeLimit({ ms: 2000, label: 'rubi:osr-audit:point' }, () =>
      e.subs({ [x]: typeof v === 'number' ? v : ce.number(v as any) }).N()
    );
    if (!isNumber(r)) return null;
    const { re, im } = r;
    if (!Number.isFinite(re) || !Number.isFinite(im)) return null;
    return { re, im };
  } catch {
    return null;
  }
}

/** Richardson-extrapolated central difference of F along the real axis. */
function derivativeAt(
  ce: ComputeEngine,
  F: BoxedExpression,
  x: string,
  v: number | C
): C | null {
  const mag = typeof v === 'number' ? Math.abs(v) : Math.hypot(v.re, v.im);
  const h = 1e-4 * Math.max(0.05, mag);
  const at = (d: number) =>
    valueAt(ce, F, x, typeof v === 'number' ? v + d : { re: v.re + d, im: v.im });
  const p1 = at(h);
  const m1 = at(-h);
  if (!p1 || !m1) return null;
  const d1 = { re: (p1.re - m1.re) / (2 * h), im: (p1.im - m1.im) / (2 * h) };
  const p2 = at(h / 2);
  const m2 = at(-h / 2);
  if (!p2 || !m2) return d1;
  const d2 = { re: (p2.re - m2.re) / h, im: (p2.im - m2.im) / h };
  return { re: (4 * d2.re - d1.re) / 3, im: (4 * d2.im - d1.im) / 3 };
}

function formatComplex(z: C): string {
  if (!z.im) return z.re.toPrecision(5);
  return `${z.re.toPrecision(5)}${z.im >= 0 ? '+' : ''}${z.im.toPrecision(4)}i`;
}

function check(ce: ComputeEngine, f: BoxedExpression, F: BoxedExpression, x: string) {
  let pass = 0;
  let fail = 0;
  let integrandDefined = 0;
  let resultUndefined = 0;
  const failPoints: string[] = [];
  const checkPoint = (v: number | C) => {
    const fv = valueAt(ce, f, x, v);
    if (!fv) return;
    integrandDefined++;
    const dv = derivativeAt(ce, F, x, v);
    if (!dv) {
      resultUndefined++;
      return;
    }
    const scale = 1 + Math.hypot(fv.re, fv.im) + Math.hypot(dv.re, dv.im);
    const err = Math.hypot(dv.re - fv.re, dv.im - fv.im) / scale;
    if (err < REL_TOL) pass++;
    else if (err > 1e-3) {
      fail++;
      if (failPoints.length < 3)
        failPoints.push(
          `x=${JSON.stringify(v)} F'=${formatComplex(dv)} f=${formatComplex(fv)}`
        );
    }
  };
  for (const v of X_POINTS) checkPoint(v);
  // An integrand with no real values: D(F) = f is an identity of analytic
  // functions, so check it at points off the real axis.
  if (pass + fail < 3) for (const v of COMPLEX_POINTS) checkPoint(v);

  let outcome: string;
  if (fail >= 2) outcome = 'wrong';
  else if (pass >= 3 && fail === 0) outcome = 'correct';
  else if (integrandDefined >= 3 && resultUndefined === integrandDefined)
    outcome = 'result-undefined';
  else outcome = 'inconclusive';
  return { outcome, pass, fail, integrandDefined, failPoints };
}

function main(): void {
  const argv = process.argv;
  let osrPath = join(
    process.env.OSR_INTEGRATION ??
      join(homedir(), 'dev/OpenSymbolicRules/Integration'),
    'v1/integration.osr.json'
  );
  let reportPath = join(tmpdir(), 'osr-audit-report.jsonl');
  let only = '';
  for (let i = 2; i < argv.length; i++) {
    switch (argv[i]) {
      case '--osr':
        osrPath = argv[++i];
        break;
      case '--report':
        reportPath = argv[++i];
        break;
      case '--only':
        only = argv[++i];
        break;
      default:
        console.error(`unknown option ${argv[i]}`);
        process.exit(2);
    }
  }

  const osr = JSON.parse(readFileSync(osrPath, 'utf8'));
  const ce = new ComputeEngine();
  loadIntegrationRules(ce, { timeLimitMs: 20_000 });

  // Count the assertion failures of each integral.
  let asserts = 0;
  console.assert = (condition?: boolean) => {
    if (!condition) asserts++;
  };

  const report = openSync(reportPath, 'w');
  const counts: Record<string, number> = {};
  const notable: string[] = [];
  const seen = new Set<string>();

  for (const rule of osr.rules) {
    if (only && !rule.id.includes(only)) continue;
    const real = rule.verification?.find((v: Json) => v.domain === 'real');
    if (real?.status !== 'counterexample') continue;
    const finding = (rule.findings ?? []).find((s: string) =>
      s.startsWith('counterexample')
    );
    if (!finding) continue;

    const emit = (record: Json) => {
      counts[record.outcome] = (counts[record.outcome] ?? 0) + 1;
      if (record.outcome !== 'correct' && record.outcome !== 'inconclusive' && record.outcome !== 'unsolved')
        notable.push(`${record.outcome}: ${rule.id} ${record.integrand ?? record.detail}`);
      else if (record.asserts > 0)
        notable.push(`asserts (${record.asserts}): ${rule.id} ${record.integrand}`);
      writeSync(
        report,
        JSON.stringify({ id: rule.id, legacy: rule.legacy_id, ...record }) + '\n'
      );
    };

    let integrand: Json;
    let x = '';
    try {
      const counterexample = parseCounterexample(finding);
      if (!counterexample) throw new Unsupported('counterexample not understood');
      const pattern = integrandOf(rule.pattern);
      x = pattern.x;
      const names = new Set<string>();
      metavariables(pattern.body, names);
      names.delete(x);
      const independent = new Set(
        (rule.independent ?? []).map((i: Json) => i.variable)
      );
      const values: Record<string, Json> = {};
      let free = 0;
      for (const name of names) {
        if (name in counterexample.values) values[name] = counterexample.values[name];
        else if (!independent.has(name))
          // A metavariable that may depend on x stands for an expression,
          // and the counterexample gives no value for it.
          throw new Unsupported(`no value for the expression ${name}`);
        else if (counterexample.othersZero) values[name] = 0;
        else values[name] = FREE_VALUES[free++ % FREE_VALUES.length];
      }
      integrand = toMathJson(pattern.body, values);
    } catch (e) {
      if (!(e instanceof Unsupported)) throw e;
      emit({ outcome: 'skipped', detail: e.message });
      continue;
    }

    const key = JSON.stringify([integrand, x]);
    if (seen.has(key)) continue;
    seen.add(key);

    asserts = 0;
    const f = ce.expr(integrand);
    const start = Date.now();
    let F: BoxedExpression;
    try {
      F = ce.expr(['Integrate', integrand, x]).evaluate();
    } catch (e) {
      emit({ outcome: 'error', integrand: f.toString(), detail: String(e).slice(0, 300), asserts });
      continue;
    }
    const ms = Date.now() - start;
    const result = F.toString();
    if (result.includes('Integrate') || F.operator === 'Integrate') {
      emit({ outcome: 'unsolved', integrand: f.toString(), ms, asserts });
      continue;
    }
    emit({
      ...check(ce, f, F, x),
      integrand: f.toString(),
      result: result.slice(0, 600),
      ms,
      asserts,
    });
  }
  closeSync(report);

  console.log(JSON.stringify(counts));
  for (const line of notable) console.log(line);
  console.log(`report: ${reportPath}`);
}

main();
