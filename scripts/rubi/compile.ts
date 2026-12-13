// Node-only fs wrapper around the shippable Rubi rule compiler
// (src/compute-engine/rubi/compile.ts). Walks a corpus directory, reads the
// translated rule JSON, and compiles it in document/rule order. Used by the
// benchmark/triage tooling; the shippable `loadIntegrationRules` loader uses
// the bundled corpus + `compileRuleDocs` directly (no fs).

import fs from 'node:fs';
import path from 'node:path';

import type { ComputeEngine } from '../../src/compute-engine/global-types.js';
import type { Json, RubiRuleDoc } from '../../src/compute-engine/rubi/types.js';
import {
  compileRuleDocs,
  type CompileResult,
} from '../../src/compute-engine/rubi/compile.js';

export {
  compileRule,
  compileRuleDocs,
  type CompiledRule,
  type CompileResult,
} from '../../src/compute-engine/rubi/compile.js';

/** Read all corpus rule-docs under a section directory in dispatch-priority
 * order (sorted, recursive). This single walk defines rule priority for BOTH
 * the benchmark (`compileSection`) and the shipped bundle
 * (`bundle-corpus.ts`); keeping it in one place prevents the two from drifting
 * (a divergence would silently change rule precedence). */
export function readCorpusDocs(corpusDir: string): RubiRuleDoc[] {
  const docs: RubiRuleDoc[] = [];
  (function walk(dir: string): void {
    for (const e of fs
      .readdirSync(dir, { withFileTypes: true })
      .sort((a, b) => a.name.localeCompare(b.name))) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.json'))
        docs.push(JSON.parse(fs.readFileSync(p, 'utf8')) as RubiRuleDoc);
    }
  })(corpusDir);
  return docs;
}

/** Load and compile all corpus files under a section directory, in order. */
export function compileSection(
  ce: ComputeEngine,
  corpusDir: string
): CompileResult {
  return compileRuleDocs(ce, readCorpusDocs(corpusDir));
}

// Keep the upstream order. Each section starts with direct affine rules,
// then quotients and reductions by parts whose residuals the driver handles.
const specialSections: [string, number[]][] = [
  ['8.1 Error functions', [
    1, 2, 3, 4, 5, 6, 10, 11, 12, 13, 14, 15, 16, 17, 18,
    25, 26, 27, 28, 29, 30, 34, 35, 36, 37, 38, 39, 40, 41, 42,
  ]],
  ['8.2 Fresnel integral functions', [1, 2, 7, 8, 9, 10, 11, 12]],
  ['8.3 Exponential integral functions', [
    1, 2, 3, 4, 5, 6, 7, 8, 10, 13, 14, 15, 16, 17, 18, 19, 23, 24, 26,
  ]],
  ['8.4 Trig integral functions', [1, 2, 3, 4, 5, 6]],
  ['8.5 Hyperbolic integral functions', [1, 2, 3, 4, 5, 6]],
  ['8.6 Gamma functions', [1, 6]],
];

// In §8.3 #17–19 the remaining exponential has slope b+d. Reduce it
// before dispatch so opposite slopes yield a rational integral, avoiding Ei(0).
function simplifyCombinedSlope(t: Json): Json {
  if (!Array.isArray(t)) return t;
  if (t.length === 3 && t[0] === 'Add' && t[1] === 'b' && t[2] === 'd')
    return ['Simp', t];
  return t.map(simplifyCombinedSlope);
}

/** The selected Chapter 8 rules shared by the benchmark and the bundle. */
export function specialFunctionRules(root: string): RubiRuleDoc[] {
  return specialSections.map(([section, indices]) => {
    const file = path.join(root, '8 Special functions', section + '.json');
    const doc: RubiRuleDoc = JSON.parse(fs.readFileSync(file, 'utf8'));
    const rules = doc.rules.filter((r) => indices.includes(r.index));
    if (rules.length !== indices.length)
      throw Error(`Missing Rubi rules in ${section}`);
    if (section.startsWith('8.3 '))
      for (const rule of rules)
        if (rule.index >= 17 && rule.index <= 19)
          rule.rhs = simplifyCombinedSlope(rule.rhs);
    return { ...doc, rules };
  });
}
