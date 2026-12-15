// CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs
// Add --json for every Epsil program and the compiler's decline messages.
// Use --fields to test guarded reads across a function boundary separately.
// A decline is a measurement. Invalid source, unexpected interpreter results,
// compiler exceptions and disagreements with the interpreter fail the run.
import { isDeepStrictEqual } from 'node:util';
import { ComputeEngine } from '../src/compute-engine.ts';
import { compile } from '../src/compile.ts';
import { executeEpsil } from '../src/epsil.ts';
import { isCompileDeclineError } from '../src/compute-engine/compilation/diagnostics.ts';

const rows = [
  ['Number', 'n', 'integer'],
  ['Tuple', '(n, true)', 'tuple<integer, boolean>'],
  ['Record', '{x:n}', 'record{x: integer}'],
  ['List', '[n, n+1]', 'list<integer>'],
  ['Range', '1..n', 'list<integer>'],
  ['Rows', '[[n], [n+1]]', 'list<list<integer>>'],
  ['Status', 'if n == 0 { false } else { n }', 'boolean | integer'],
  ['ListChoice', 'if n == 0 { false } else { [n] }', 'boolean | list<integer>'],
  ['Variants', 'if n == 0 { Pt(n) } else { Vec(n) }', 'Pt | Vec'],
  ['Optional', '[7][n]', ''],
  ['Tree', 'branch(n)', 'tree'],
];

// Replace the seed on the first iteration and keep the accumulator on
// the second. The saved form binds both expressions before the fold.
function fold(value, saved) {
  const seed = value.replaceAll(/\bn\b/g, '0');
  const bindings = saved ? `let initial = ${seed}; let item = ${value}; ` : '';
  const step = `(a, i) => if i == 2 { a } else { ${saved ? 'item' : value} }`;
  return `${bindings}fold(${step}, ${saved ? 'initial' : seed}, [1,2])`;
}

const matrix = {
  Result: (v) => v,
  Declared: (v) => v,
  Local: (v) => `let saved = ${v}; saved`,
  Position: (v) => `(3, ${v})`,
  Field: (v) => `{value: ${v}}`,
  SavedField: (v) => `let saved = ${v}; {value: saved}`,
  Element: (v) => `[${v}]`,
  Argument: (v) => `echoValue(${v})`,
  Typed: (v) => `echoValue(${v})`,
  Fold: (v) => fold(v, false),
  SavedFold: (v) => fold(v, true),
  Recursive: (v) => `if n < 2 { ${v} } else { sample(n-2) }`,
};

// Both constructors carry exactly the same payload. Only the nominal
// identity of the extracted value can distinguish them.
const guards = {
  Status: 'if v is boolean { 9 } else { v + 2 }',
  ListChoice: 'if v is boolean { 9 } else { length(v) }',
  Variants: 'if v is Pt { 9 } else { v.x + 2 }',
};
const fields = process.argv.includes('--fields');
const contexts = fields ? { Position: matrix.Position, Field: matrix.Field } : matrix;


// Only decode the forms in this survey. An unevaluated call is a failed
// experiment, even if the compiler also declined it.
function plain(x) {
  if (typeof x === 'number' || typeof x === 'boolean') return x;
  if (x === 'True' || x === 'False') return x === 'True';
  if (x === 'NaN') return NaN;
  if (x?.num !== undefined) return Number(x.num);
  if (x?.dict) {
    return Object.fromEntries(
      Object.entries(x.dict).map(([key, value]) => [key, plain(value)])
    );
  }
  if (Array.isArray(x)) {
    const [head, ...args] = x;
    if (head === 'List' || head === 'Tuple') return args.map(plain);
    if (head === 'Pt' || head === 'Vec') return { x: plain(args[0]) };
    if (head === 'Range' && args[0] === 1 && args[2] === 1)
      return Array.from({ length: args[1] }, (_, i) => i + 1);
    if (head === 'Dictionary')
      return Object.fromEntries(args.map(([, key, v]) => [key.str, plain(v)]));
    if (typeof head !== 'string') return x.map(plain);
  }
  throw new Error('Unexpected interpreter result ' + JSON.stringify(x));
}

const inputs = [0, 1, 2, 3];
function probe(context, value, type, guard) {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  const declared = ['Recursive', 'Declared'].includes(context) && type;
  const body = contexts[context](value);
  const program = guard
    ? `function make(n: integer) { ${body} }
function sample(n: integer) { let v = make(n)${context === 'Position' ? '[2]' : '.value'}; ${guard} }`
    : `function sample(n: integer) ${declared ? '-> ' + type : ''} { ${body} }`;
  const source = `
type Pt = tuple<x: integer>
type Vec = tuple<x: integer>
${type === 'tree' ? `type alias tree = integer<0..0> | list<type tree>
function leaf() -> tree { 0 }
function branch(n: integer) -> tree { if n == 0 { 0 } else { [leaf(), [leaf()]] } }` : ''}
function echoValue(x${context === 'Typed' ? ': ' + type : ''}) { x }
${program}`;

  const errors = executeEpsil(ce, source).diagnostics.filter(
    (d) => d.severity === 'error'
  );
  if (errors.length) throw new Error(source + JSON.stringify(errors));
  const call = ce.expr(['sample', 'n']);
  if (!call.isValid) throw new Error(source);
  const expected = inputs.map((n) =>
    plain(ce.expr(['sample', n]).evaluate().json)
  );
  let compiled;
  try {
    compiled = compile(call, { to: 'javascript', fallback: false });
  } catch (e) {
    if (!isCompileDeclineError(e)) throw e;
    return { source, code: e.diagnostic.code, reason: e.message };
  }
  const actual = inputs.map((n) => compiled.run({ n }));
  if (!isDeepStrictEqual(actual, expected)) {
    console.error(source, { actual, expected });
    process.exitCode = 1;
    return { source, mismatch: true };
  }
  return { source };
}

const columns = Object.keys(contexts);
const table = [['Value', ...columns], Array(columns.length + 1).fill('---')];
const details = [];
for (const [name, value, type] of rows) {
  if (fields && !guards[name]) continue;
  const expression = fields && name === 'Variants'
    ? 'if n == 0 { Pt(1) } else { Vec(1) }'
    : value;
  const cells = columns.map((context) => {
    if (!type && ['Declared', 'Typed'].includes(context)) return '—';
    const result = probe(context, expression, type, fields && guards[name]);
    const status = result.mismatch ? 'FAIL' : result.reason ? 'D' : 'Y';
    details.push({ name, context, status, ...result });
    return status;
  });
  table.push([name, ...cells]);
}
if (process.argv.includes('--json')) {
  console.log(JSON.stringify({ inputs, details }, null, 2));
} else {
  for (const row of table) console.log('| ' + row.join(' | ') + ' |');
  for (const status of ['Y', 'D', 'FAIL'])
    console.log(status, details.filter((d) => d.status === status).length);
}
