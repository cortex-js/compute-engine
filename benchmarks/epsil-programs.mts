/**
 * Locate the first whole-program JavaScript decline in each Epsil application.
 * Run from the checkout root under the box lock. No application is executed.
 */
import { strict as assert } from 'node:assert';
import { readFileSync, readdirSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { parseSource } from '../src/cli/check.js';
import { ComputeEngine, type Expression } from '../src/compute-engine.js';
import { compile } from '../src/compute-engine/compilation/compile-expression.js';
import { isCompileDeclineError } from '../src/compute-engine/compilation/diagnostics.js';
import {
  isDictionary,
  isFunction,
  isString,
  isSymbol,
} from '../src/compute-engine/boxed-expression/type-guards.js';
import { operands, operator as head } from '../src/math-json/utils.js';
import { resolveLibraryNames } from '../src/epsil/resolve-library-names.js';
import { staticDiagnostics } from '../src/epsil/static-diagnostics.js';

const dir = resolve('test/epsil/applications');
const modes = ['baseline', 'aliases', 'types'] as const;
type Mode = (typeof modes)[number];

function omit(x: Expression, mode: Mode): boolean {
  if (mode === 'baseline') return false;
  if (mode === 'types')
    return x.operator === 'DeclareType' || x.operator === 'DeclareSumType';
  if (!isFunction(x, 'DeclareType')) return false;
  const attrs = x.ops[2];
  if (!attrs || !isDictionary(attrs)) return false;
  const alias = attrs.get('alias');
  if (!alias) return false;
  return isString(alias) ? alias.string === 'True' : isSymbol(alias, 'True');
}

// The compiler reports the offending expression as MathJSON. Keep all
// matching source ranges when the same expression occurs more than once.
function rangesOf(ops: readonly Expression[], expression: unknown) {
  const key = JSON.stringify(expression);
  const ranges = new Set<string>();
  function visit(x: Expression, enclosing?: readonly number[]) {
    const span = x.sourceOffsets ?? enclosing;
    if (span && JSON.stringify(x.json) === key) {
      ranges.add(span.join('..'));
      return;
    }
    if (isFunction(x))
      for (const child of x.ops) visit(child, span);
  }
  if (expression !== undefined) for (const op of ops) visit(op);
  return [...ranges];
}

function probe(source: string, file: string, mode: Mode) {
  const ce = new ComputeEngine();
  const { ast, diagnostics } = parseSource(source, file, ce);
  assert(ast);
  resolveLibraryNames(ast, source, ce);
  staticDiagnostics(ce, ast, source, diagnostics);
  assert.deepEqual(diagnostics.filter((x) => x.severity === 'error'), []);
  const program = ce.box(ast);
  assert(isFunction(program, 'Program'));

  // Preserve the entire preparation pass. Only the statements sent to
  // lowering differ. An omitted declaration might have runtime semantics,
  // so even a successful control tells us nothing about execution.
  const ops = program.ops.filter((x) => !omit(x, mode));
  const target = mode === 'baseline' ? program : ce._fn('Program', ops);
  try {
    compile(target, { to: 'javascript', fallback: false });
    return { code: 'compiled' };
  } catch (e) {
    if (!isCompileDeclineError(e) || e.diagnostic.code === 'compile-error')
      throw e;
    const { code, operator, message, expression } = e.diagnostic;
    const ranges = rangesOf(ops, expression);
    // Some declines describe a source call rewritten during boxing.
    // Require an exact MathJSON match on the resolved syntax tree too.
    if (!ranges.length && operator && expression) {
      const key = JSON.stringify(expression);
      function visit(node: NonNullable<typeof ast>) {
        if (head(node) === operator) {
          const raw = ce.box(node, { form: 'raw' });
          if (raw.sourceOffsets && JSON.stringify(raw.json) === key)
            ranges.push(raw.sourceOffsets.join('..'));
        }
        for (const child of operands(node)) visit(child);
      }
      visit(ast);
    }
    return { code, operator, message, ranges };
  }
}

const control = `type alias Distance = real
function twice(n: Distance) -> Distance { 2*n }
let a = twice(3)
a = twice(a)
a`;
const direct = probe(control, 'control', 'baseline');
if (direct.code !== 'compiled') {
  assert.equal(direct.operator, 'DeclareType');
  assert.deepEqual(direct.ranges, ['0..26']);
}
assert.equal(probe(control, 'control', 'aliases').code, 'compiled');

const selected = process.argv.slice(2);
const names = readdirSync(dir).filter((x) => x.endsWith('.epsil')).sort();
const files = selected.length ? selected.map((x) => x + '.epsil') : names;
const revision = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
for (const file of files) {
  assert(names.includes(file), file);
  const source = readFileSync(resolve(dir, file), 'utf8');
  for (const mode of modes)
    console.log(
      JSON.stringify({ revision, file, mode, ...probe(source, file, mode) })
    );
}
