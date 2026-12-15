// CE_IR_CHECKS=1 node --import tsx scripts/probe-compilation-matrix.mjs
// Add --json for every Epsil program and the compiler's decline messages.
// Use --fields to test guarded reads across a function boundary separately.
// Use --tree-fields to compare returning a tree in a field with using it.
// Use --parameters to compare annotations on otherwise identical calls.
// Use --partial to compare inferred and declared layouts at a typed read.
// Use --results to compare result annotations before and after a caller uses them.
// Use --lengths to compare list result checks with and without a local.
// Use --integers to compare whole and mapped untyped arguments.
// Use --folds to compare constant and input-dependent fold seeds.
// Use --widening to start from a single arm and exercise changes in the loop.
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
function fold(value, saved, dynamic = false, range = false) {
  const seed = value.replaceAll(/\bn\b/g, dynamic ? '(n-1)' : '0');
  if (range) value = value.replaceAll(/\bn\b/g, '(n-2)');
  const bindings = saved ? `let initial = ${seed}; let item = ${value}; ` : '';
  const step = `(a, i) => if i == 2 { a } else { ${saved ? 'item' : value} }`;
  return `${bindings}fold(${step}, ${saved ? 'initial' : seed}, ${range ? '1..n' : '[1,2]'})`;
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
const folds = process.argv.includes('--folds');
const contexts = folds
  ? {
      Fold: matrix.Fold,
      SavedFold: matrix.SavedFold,
      Dynamic: (v) => fold(v, false, true),
      SavedDynamic: (v) => fold(v, true, true),
      Range: (v) => fold(v, false, true, true),
      SavedRange: (v) => fold(v, true, true, true),
      Guard: (v) => fold(v, false, true, true),
    }
  : fields
    ? { Position: matrix.Position, Field: matrix.Field }
    : matrix;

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

const widening = process.argv.includes('--widening');
const inputs = widening ? [0, 1, 2, 3, 4, 5] : [0, 1, 2, 3];
const treeDefinitions = `type alias tree = integer<0..0> | list<type tree>
function leaf() -> tree { 0 }
function branch(n: integer) -> tree { if n == 0 { 0 } else { [leaf(), [leaf()]] } }`;

function programFor(context, value, type, guard) {
  const declared = ['Recursive', 'Declared'].includes(context) && type;
  const body = contexts[context](value);
  const access = context === 'Position' ? '[2]' : context === 'Field' ? '.value' : '';
  const program = guard
    ? `function make(n: integer) { ${body} }
function sample(n: integer) { let v = make(n)${access}; ${guard} }`
    : `function sample(n: integer) ${declared ? '-> ' + type : ''} { ${body} }`;
  return `
type Pt = tuple<x: integer>
type Vec = tuple<x: integer>
${type === 'tree' ? treeDefinitions : ''}
function echoValue(x${context === 'Typed' ? ': ' + type : ''}) { x }
${program}`;
}

// Every field contains either a leaf or a node. A successful return
// alone does not tell us whether extraction preserves the alias.
const treeFields = process.argv.includes('--tree-fields');
const treeRows = [
  ['Tuple', '(n, X)', '[2]'],
  ['Pair', '(leaf(), X)', '[2]'],
  ['Record', '{cost:n, root:X}', '.root'],
  ['Nested', '{cost:n, info:{root:X}}', '.info.root'],
];
const treeColumns = [
  'Return', 'Read', 'Saved', 'Local', 'Guarded', 'Join', 'Forward', 'Argument', 'Fold',
];

function treeProgram(context, template, access) {
  const put = (x) => template.replace('X', x);
  const field = 'make(n)' + access;
  const value = put('branch(n)');
  const body = {
    Saved: 'let t = branch(n); ' + put('t'),
    Join: `if n == 0 { ${put('leaf()')} } else { ${value} }`,
    Fold: fold(value, false),
  }[context] ?? value;
  const read = {
    Return: 'make(n)',
    Local: `let v = make(n); degree(v${access})`,
    Guarded: `let t = ${field}; if t is list { length(t) } else { 0 }`,
    Forward: 'degree(forward(n))',
    Argument: 'use(make(n))',
  }[context] ?? `degree(${field})`;
  return `${treeDefinitions}
function degree(t: tree) -> integer { if t is list { length(t) } else { 0 } }
function make(n: integer) { ${body} }
function forward(n: integer) -> tree { ${field} }
function use(v) { degree(v${access}) }
function sample(n: integer) { ${read} }`;
}

// Return x or read one part of it. Only TypedCaller declares the outer
// result, to isolate the effect of matching a call against its inferred type.
const parameterRows = [
  ['Point', '(n,n+1)', 'tuple<integer,integer>', 'x[1]'],
  ['Tuple', '(n,true)', 'tuple<integer,boolean>', 'x[1]'],
  ['StatusTuple', '(n,if n == 0 { false } else { n })',
    'tuple<integer,boolean | integer>', 'let v = x[2]; if v is boolean { 9 } else { v + 1 }'],
  ['Record', '{a:n}', 'record{a: integer}', 'x.a'],
  ['Reordered', '{b:true,a:n}', 'record{a: integer, b: boolean}', 'x.a'],
  ['Dictionary', '{a:n}', 'dictionary<integer>', 'x.a'],
  ['Nominal', 'Pt(n)', 'Pt', 'x.x'],
  ['List', '[n,n+1]', 'list<integer>', 'length(x)'],
  ['Vector', '[n,n+1]', 'vector<integer^2>', 'length(x)'],
  ['Range', '1..n', 'list<integer>', 'length(x)'],
  ['Rows', '[[n],[n+1]]', 'list<list<integer>>', 'length(x)'],
];
const annotations = {
  Identity: {},
  Param: { param: true },
  Result: { result: true },
  Both: { param: true, result: true },
  Read: { read: true },
  TypedRead: { param: true, read: true },
  Bound: { bound: true },
  TypedBound: { param: true, bound: true },
  TypedCaller: { param: true, caller: true },
};
function parameterProgram(context, value, type, readBody) {
  const { param, result, read, bound, caller } = annotations[context];
  const call = `consume(${value})`;
  return `type Pt = tuple<x: integer>
function consume(x${param ? ': ' + type : ''}) ${result ? '-> ' + type : ''} { ${read ? readBody : 'x'} }
function sample(n: integer) ${caller ? '-> ' + type : ''} { ${bound ? 'let saved = ' + call + '; saved' : call} }`;
}

// A strict inner call can refine an unannotated outer parameter. Compare
// the same access with a declared layout and with an open parameter.
const partial = process.argv.includes('--partial');
const partialRows = [
  ['First', '(n,true)', 'tuple<integer,boolean>', ['integer', 'v[1]']],
  ['Second', '(true,n)', 'tuple<boolean,integer>', ['integer', 'v[2]']],
  ['Point', '(n,n+1)', 'tuple<integer,integer>', ['integer', 'v[2]']],
  ['Boolean', '(n,n>1)', 'tuple<integer,boolean>', ['boolean', 'v[2]']],
  ['String', '(n,"ok")', 'tuple<integer,string>', ['string', 'v[2]']],
  ['ListField', '(n,[n,n+1])', 'tuple<integer,list<integer>>', ['list<integer>', 'v[2]']],
  ['NestedTuple', '(n,(true,n))', 'tuple<integer,tuple<boolean,integer>>', ['integer', 'v[2][2]']],
  ['Record', '{cost:n,ok:true}', 'record{cost:integer,ok:boolean}', ['integer', 'v.cost']],
  ['NestedRecord', '{info:{cost:n}}', 'record{info:record{cost:integer}}', ['integer', 'v.info.cost']],
  ['TupleField', '{info:(true,n)}', 'record{info:tuple<boolean,integer>}', ['integer', 'v.info[2]']],
  ['RecordField', '(n,{cost:n})', 'tuple<integer,record{cost:integer}>', ['integer', 'v[2].cost']],
  ['List', '[n,n+1]', 'list<integer>', ['integer', 'v[2]']],
  ['Matrix', '[[n,n+1],[n+2,n+3]]', 'list<list<integer>>', ['integer', 'v[2][2]']],
];
function partialProgram(context, arg, layout, [inner, access]) {
  const annotation =
    context === 'Any' ? ': any' : context === 'Declared' ? ': ' + layout : '';
  const body = context === 'Direct' ? access : `takeValue(${access})`;
  return `function takeValue(x: ${inner}) { x }
function use(v${annotation}) { ${body} }
function sample(n: integer) { use(${arg}) }`;
}

// Each row specifies a producer, a precise result, a broader result and
// a consumer. Generic leaves the producer's parameter unannotated too.
const results = process.argv.includes('--results');
const resultRows = [
  ['Real', 'n', 'integer', ['real', 'integerOnly(X)']],
  ['Number', 'n', 'integer', ['number', 'integerOnly(X)']],
  ['Complex', 'n', 'integer', ['complex', 'integerOnly(X)']],
  ['Choice', 'n', 'integer', ['integer | boolean', 'integerOnly(X)']],
  ['Block', 'let k = n; k', 'integer', ['real', 'integerOnly(X)']],
  ['Computed', 'n + 1', 'integer', ['real', 'integerOnly(X)']],
  ['Forward', 'other(n)', 'integer', ['real', 'integerOnly(X)']],
  ['Generic', 'n', 'integer', ['real', 'integerOnly(X)', true]],
  ['Conditional', 'if n == 0 { 1 } else { n }', 'integer', ['real', 'integerOnly(X)']],
  ['Point', '(n,n+1)', 'tuple<integer,integer>', ['tuple<real,real>', 'integerOnly(X[2])']],
  ['Tuple', '(n,true)', 'tuple<integer,boolean>', ['tuple', 'X[2]']],
  ['Record', '{a:n,b:true}', 'record{a:integer,b:boolean}', ['dictionary', 'X.a']],
  ['Vector', '[n,n+1]', 'vector<integer^2>', ['list<real>', 'pairOnly(X)']],
  ['OpenList', '[n,n+1]', 'vector<integer^2>', ['list', 'pairOnly(X)']],
  ['Nested', '[[n,n+1],[n+2,n+3]]', 'matrix<integer^2x2>', ['list<list<real>>', 'X[2][2]']],
  ['Matrix', '[[n,1],[1,n]]', 'matrix<integer^2x2>', ['matrix<real>', 'trace(X)']],
  ['Tensor', '[[n,n+1,n+2],[n+3,n+4,n+5]]', 'matrix<integer^2x3>', ['tensor', 'X[1][3]']],
  ['Strings', '[if n == 0 { "a" } else { "b" },"c"]', 'list<string>', ['list', 'length(X)']],
  ['Flags', '[true,n>1]', 'list<boolean>', ['list', 'X[2]']],
];
const resultColumns = [
  'Inferred', 'Precise', 'Broad', 'Any',
  'ReadInferred', 'ReadPrecise', 'ReadBroad', 'ReadAny',
];
function resultProgram(context, body, type, [broad, read, untyped]) {
  const label = context.replace('Read', '');
  const result = { Precise: type, Broad: broad, Any: 'any' }[label];
  const call = context.startsWith('Read')
    ? read.replace('X', 'produce(n)')
    : 'produce(n)';
  return `function integerOnly(x: integer) { x + 1 }
function pairOnly(x: vector<integer^2>) { x[1] + x[2] }
function other(x: integer) -> real { x }
function produce(n${untyped ? '' : ': integer'}) ${result ? '-> ' + result : ''} { ${body} }
function sample(n: integer) { ${call} }`;
}

// The declared domain affects callers even if the function returns n.
// Use a negative input so real and complex square roots are distinguishable.
if (results) {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  const source = `function produce(n: integer) -> complex { n }
function sample(n: integer) { sqrt(produce(n)) }`;
  const { diagnostics } = executeEpsil(ce, source);
  if (diagnostics.some((d) => d.severity === 'error')) throw new Error(source);
  const expected = ce.expr(['sample', -1]).evaluate();
  const r = compile(ce.expr(['sample', 'n']), { fallback: false });
  const actual = r.run({ n: -1 });
  if (expected.re !== 0 || expected.im !== 1 || actual?.re !== 0 || actual?.im !== 1)
    throw new Error('Expected the complex square root of -1 to be i');
}

const lengthRows = [
  ['Identity', 'x'],
  ['Reverse', 'reverse(x)'],
  ['Map', 'map(i => i + 1, x)'],
  ['Forward', 'pass(x)'],
  ['Rest', 'rest(x)'],
  ['Filter', 'filter(x, i => i > 1)'],
  ['Fixed', '[x[1]?!, x[1]?!]'],
];
const lengthContexts = {
  Direct: {},
  Bound: { bound: true },
  Open: { result: 'list<integer>' },
  Pair: { result: 'vector<integer^2>' },
};
function lengthProgram(context, body) {
  const { bound, result } = lengthContexts[context];
  const call = 'consume([n,n+1])';
  return `function pass(x: list<integer>) { x }
function consume(x: list<integer>) { ${body} }
function sample(n: integer) ${result ? '-> ' + result : ''} { ${bound ? 'let saved = ' + call + '; saved' : call} }`;
}

const integerRows = [
  ['Scalar', 'n', 'scalar'],
  ['Fraction', 'n+0.5', 'scalar'],
  ['Point', '(n,n+1)', 'point'],
  ['MixedPoint', '(n,n+0.5)', 'point'],
  ['List', '[n,n+1]'],
  ['MixedList', '[n,n+0.5]'],
  ['Range', '1..(n+1)'],
  ['Reverse', 'reverse([n,n+1])'],
  ['Map', 'map(k => k+1, [n,n+1])'],
  ['Local', 'xs'],
  ['Forwarded', 'pass([n,n+1])'],
  ['Lists', ['[n,n+1]', '[n,n+0.5]']],
  ['ListsReversed', ['[n,n+0.5]', '[n,n+1]']],
  ['Points', ['(n,n+1)', '(n,n+0.5)'], 'point'],
  ['PointsReversed', ['(n,n+0.5)', '(n,n+1)'], 'point'],
];
const integerContexts = {
  Identity: 'x',
  Forward: 'pass(x)',
  Double: 'x * 2',
  Increment: 'x + 1',
  Read: 'x[1]',
};
function integerProgram(context, value) {
  const local = value === 'xs' ? 'let xs = [n,n+1]; ' : '';
  const call = Array.isArray(value)
    ? `(consume(${value[0]}), consume(${value[1]}))`
    : `consume(${value})`;
  return `function pass(x) { x }
function consume(x) { ${integerContexts[context]} }
function sample(n: integer) { ${local}${call} }`;
}

// Materialize lazy collections and compare exact fractions as JS numbers.
function numeric(value) {
  if (value.operator === 'Tuple') return value.ops.map(numeric);
  if (value.isCollection) return [...value.each()].map(numeric);
  if (value.numericValue != null && Number.isFinite(value.re)) return value.re;
  throw new Error('Unexpected numeric result ' + JSON.stringify(value.json));
}

// With n = 0 the seed must survive. With n = 4 or 5 the search succeeds.
// Read tests the constructor of a named tuple even when fields coincide.
const wideningRows = [
  ['Search', 'false', 'if i > 3 { i } else { a }', guards.Status],
  ['SearchList', 'false', 'if i > 3 { [i] } else { a }', guards.ListChoice],
  ['SearchVariant', 'Pt(0)', 'if i > 3 { Vec(i) } else { a }', guards.Variants],
  ['Reverse', '0', 'if i > 3 { false } else { a }', guards.Status],
  ['Toggle', 'false', 'if a is boolean { i } else { false }', guards.Status],
  ['Count', 'false', 'if a is boolean { i } else { a+1 }', guards.Status],
  ['Replace', 'false', 'i', guards.Status],
];
function wideningProgram(context, seed, step, guard) {
  const saved = context === 'Saved';
  const init = saved ? `let initial = ${seed}; ` : '';
  const call = `fold((a,i) => ${step}, ${saved ? 'initial' : seed}, 1..n)`;
  const result = context === 'Read' ? `let v = ${call}; ${guard}` : call;
  return `type Pt = tuple<x: integer>
type Vec = tuple<x: integer>
function sample(n: integer) { ${init}${result} }`;
}

function probe(source) {
  const ce = new ComputeEngine();
  ce.declare('n', 'integer');
  const errors = executeEpsil(ce, source).diagnostics.filter(
    (d) => d.severity === 'error'
  );
  if (errors.length) throw new Error(source + JSON.stringify(errors));
  const call = ce.expr(['sample', 'n']);
  if (!call.isValid) throw new Error(source);
  const expected = inputs.map((n) => {
    const value = ce.expr(['sample', n]).evaluate();
    if (results && value.isCollection && value.type.matches('list<string>'))
      return [...value.each()].map((item) => item.string);
    if (partial && typeof value.string === 'string') return value.string;
    if (integers) return numeric(value);
    if (!lengths) return plain(value.json);
    // Map, Filter, Reverse and Rest may return lazy collections.
    if (!value.isCollection) throw new Error(source);
    return [...value.each()].map((item) => plain(item.json));
  });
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

const parameters = process.argv.includes('--parameters');
const lengths = process.argv.includes('--lengths');
const integers = process.argv.includes('--integers');
const surveys = [
  [results, resultRows, resultColumns, resultProgram],
  [partial, partialRows, ['Direct', 'Inferred', 'Any', 'Declared'], partialProgram],
  [treeFields, treeRows, treeColumns, treeProgram],
  [integers, integerRows, Object.keys(integerContexts), integerProgram],
  [lengths, lengthRows, Object.keys(lengthContexts), lengthProgram],
  [parameters, parameterRows, Object.keys(annotations), parameterProgram],
  [widening, wideningRows, ['Direct', 'Saved', 'Read'], wideningProgram],
  [fields, rows, Object.keys(contexts), programFor],
  [folds, rows, Object.keys(contexts), programFor],
].filter(([selected]) => selected);
if (surveys.length > 1) throw new Error('Choose only one compilation survey');
const [, cases, columns, build] = surveys[0] ?? [
  true, rows, Object.keys(contexts), programFor,
];
const table = [['Value', ...columns], Array(columns.length + 1).fill('---')];
const details = [];
for (const [name, value, type, read] of cases) {
  if ((fields || folds) && !guards[name]) continue;
  const expression = fields && name === 'Variants'
    ? 'if n == 0 { Pt(1) } else { Vec(1) }'
    : value;
  const cells = columns.map((context) => {
    if (!type && ['Declared', 'Typed'].includes(context)) return '—';
    if (integers && type === 'scalar' && context === 'Read') return '—';
    if (integers && type === 'point' && context === 'Increment') return '—';
    const source = build(
      context, expression, type, fields || context === 'Guard' ? guards[name] : read
    );
    const result = probe(source);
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
