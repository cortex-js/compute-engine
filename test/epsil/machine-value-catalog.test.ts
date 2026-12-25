import { isNumber } from '../../src/compute-engine/boxed-expression/type-guards.js';
import type { Expression } from '../../src/compute-engine.js';
import { COLLECTIONS_LIBRARY } from '../../src/compute-engine/library/collections.js';
import { registerResultStorage, registerValueFamily, denseLength } from '../../src/compute-engine/library/machine-alternatives.js';
import { ListProviders } from '../../src/compute-engine/compilation/javascript-list-providers.js';
import { CORE_LIBRARY } from '../../src/compute-engine/library/core.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { ScalarCatalog } from '../../src/epsil/machine-catalog.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

const first = ([x]: readonly Expression[]) => x;

function family(evaluate = first, preferCore = true) {
  return new ScalarCatalog({
    contract: 'value-v1',
    standard: true,
    preferCore,
    definitions: {
      echoText: { signature: '(string) -> string', evaluate },
      echoNumbers: { signature: '(list<real>) -> list<real>', evaluate: first },
      echoFlags: { signature: '(list<boolean>) -> list<boolean>', evaluate: first },
      echoWords: { signature: '(list<string>) -> list<string>', evaluate: first },
      invertFlag: {
        signature: '(boolean) -> boolean',
        evaluate: ([x]) => x === x.engine.True ? x.engine.False : x.engine.True,
      },
    },
    cases: {
      echoText: [{ args: ['été'], expected: 'été' }],
      echoNumbers: [{ args: [[-0, 2]], expected: [-0, 2] }],
      echoFlags: [{ args: [[true]], expected: [true] }],
      echoWords: [{ args: [['a', 'b']], expected: ['a', 'b'] }],
      invertFlag: [{ args: [false], expected: true }],
    },
  });
}

function build(source: string, catalog?: ScalarCatalog) {
  return compileEpsil(source, {
    catalog, structured: true, inspectSelection: true, inputs: { x: 'real' },
  });
}

function program(source: string, catalog?: ScalarCatalog) {
  const result = build(source, catalog);
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}

test('a new family composes with standard operations on the same build', () => {
  const catalog = family();
  catalog.validate();
  const source = `[echoText(toUpperCase("straße")),toLowerCase("ΟΣ"),caseFold("ΟΣ"),
    stringJoin(echoWords(["a","b"])),stringJoin(["a","b"],"-"),
    invertFlag(false),echoFlags([true,false])]`;
  const ce = catalog.engine();
  ce.jit = 'off';
  const reference = executeEpsil(ce, source, { mode: 'interpret' });
  expect(reference.diagnostics).toEqual([]);
  const unit = program(source, catalog);
  const sites = unit.selection!.entries.filter((e) => e.route === 'injected-core');
  expect(sites).toHaveLength(9);
  expect(new Set(sites.filter((e) => e.name === 'StringJoin').map((e) => e.slot)).size)
    .toBe(2);
  const { run } = unit.link({ scalars: catalog.provider() });
  for (let i = 0; i < 2; i++) {
    const values = run({ x: 1 });
    expect(values).toEqual(['STRASSE', 'ος', 'οσ', 'ab', 'a-b', true, [true, false]]);
    expect(ce.box(['List', ...['STRASSE', 'ος', 'οσ', 'ab', 'a-b'].map((str) => ({ str })),
      'True', ['List', 'True', 'False']]).toString()).toBe(reference.value.toString());
  }
  const normal = new ScalarCatalog({
    contract: 'value-v1', standard: true, definitions: {}, cases: {},
  });
  expect(program('toUpperCase("straße")', normal).services).toEqual([]);
  expect(program('toUpperCase("straße")').services).toEqual([]);
  expect(build('echoText("x")').kind).toBe('declined');
});

test('live list cells are read once before effects and copied on replay', () => {
  const catalog = family();
  const log = jest.fn();
  const unit = program('print(1)\nechoNumbers([x,2,x])', catalog);
  const { run } = unit.link({ log, scalars: catalog.provider() });
  expect(() => run({ x: Infinity })).toThrow(/finite/);
  expect(log).not.toHaveBeenCalled();
  const read = jest.fn(() => -0);
  const result = run({ get x() { return read(); } }) as number[];
  expect(result).toEqual([-0, 2, -0]);
  expect(read).toHaveBeenCalledTimes(1);
  result[1] = 0;
  expect(run({ x: 4 })).toEqual([4, 2, 4]);
});

test('link checks identity before output and faults never replay', () => {
  const evaluate = jest.fn(first);
  const catalog = family(evaluate);
  const unit = program('print(1)\nechoText("abc")', catalog);
  const log = jest.fn();
  for (const scalars of [family().provider(), catalog.provider({ core: false })])
    expect(() => unit.link({ log, scalars })).toThrow();
  expect(log).not.toHaveBeenCalled();
  const { run } = unit.link({ log, scalars: catalog.provider() });
  expect(evaluate).not.toHaveBeenCalled();
  evaluate.mockImplementationOnce(([x]) => x.engine.True);
  expect(() => run({ x: 1 })).toThrow(/service failed/);
  expect(evaluate).toHaveBeenCalledTimes(1);
  expect(log).toHaveBeenCalledTimes(1);
  expect(run({ x: 1 })).toBe('abc');
  catalog.retire();
  expect(() => run({ x: 1 })).toThrow(/Stale/);
});

test('replacing a standard table entry invalidates a new link', () => {
  const catalog = family();
  const unit = program('print(1)\ntoUpperCase("x")', catalog);
  const table = CORE_LIBRARY.find((t) => t.ToUpperCase)!;
  const previous = table.ToUpperCase;
  const log = jest.fn();
  try {
    Reflect.set(table, 'ToUpperCase', { ...previous });
    expect(() => unit.link({ log, scalars: catalog.provider() })).toThrow(/Stale/);
    expect(build('toUpperCase("abc")', catalog).kind).toBe('declined');
    const independent = program('toLowerCase("ABC")', catalog);
    expect(independent.link({ scalars: catalog.provider() }).run({ x: 1 })).toBe('abc');
  } finally {
    Reflect.set(table, 'ToUpperCase', previous);
  }
  expect(log).not.toHaveBeenCalled();
});

test('the catalog cannot authorize local bindings or unproved arguments', () => {
  const catalog = family();
  expect(compileEpsil('ToUpperCase', {
    structured: true, inputs: { ToUpperCase: 'real' }, catalog,
  }).kind).toBe('declined');
  for (const arg of ['echoNumbers([x*x])', 'echoText([1])'])
    expect(build('print(1)\n' + arg, catalog).kind).not.toBe('compiled');
  const local = program('function echoText(t){t+2}\nechoText(x)', catalog);
  expect(local.services).toEqual([]);
  expect(local.link().run({ x: 3 })).toBe(5);
});

test('validation owns its samples and rejects unsafe signatures', () => {
  const args = [[true]];
  const expected = [true];
  const make = (signature: string) => new ScalarCatalog({
    contract: 'value-v1',
    definitions: { testFlags: { signature, evaluate: first } },
    cases: { testFlags: [{ args, expected }] },
  });
  const catalog = make('(list<boolean>) -> list<boolean>');
  args[0][0] = false;
  expected.length = 0;
  catalog.validate();
  for (const sig of ['(any) -> string', '(real) console -> real', '(list<list<real>>) -> string'])
    expect(() => make(sig)).toThrow();
});

test('the same definition selects a retained native kernel or a Core value call', () => {
  const name = 'trialSize';
  const entry = {
    signature: '(list<real>) -> real',
    evaluate: COLLECTIONS_LIBRARY.Length.evaluate,
  };
  registerValueFamily(
    [{ [name]: entry }],
    { [name]: [{ args: [[1, 2]], expected: 2 }] },
    { [name]: [denseLength] }
  );
  expect(Object.hasOwn(COLLECTIONS_LIBRARY, name)).toBe(false);
  Object.defineProperty(COLLECTIONS_LIBRARY, name, {
    value: entry, enumerable: true, configurable: true,
  });
  try {
    const catalog = family();
    catalog.validate();
    const source = 'trialSize([x,2,3])';
    const native = program(source, catalog);
    expect(native.services).toEqual([]);
    expect(native.selection?.tensors).toEqual(['Length.dense']);
    const core = compileEpsil(source, {
      structured: true, inspectSelection: true, catalog,
      inputs: { x: 'real' }, listProviders: new ListProviders([]),
    });
    if (core.kind !== 'compiled') throw Error(core.message);
    expect(core.program.selection!.entries[0].route).toBe('injected-core');
    const linked = core.program.link({ scalars: catalog.provider() });
    for (const x of [1, 4]) {
      expect(native.link().run({ x })).toBe(3);
      expect(linked.run({ x })).toBe(3);
    }
  } finally {
    Reflect.deleteProperty(COLLECTIONS_LIBRARY, name);
  }
});

test('conformance checks exact literals against the inexact value route', () => {
  const catalog = new ScalarCatalog({
    contract: 'value-v1',
    definitions: {
      exactTrial: {
        signature: '(real) -> boolean',
        evaluate: ([x]) => isNumber(x) && x.isExact ? x.engine.True : x.engine.False,
      },
    },
    cases: { exactTrial: [{ args: [2], expected: false }] },
  });
  expect(() => catalog.validate()).toThrow(/conformance/);
});

test('a replaced list iterator fails before print and leaves text-only links usable', () => {
  const catalog = family();
  const unit = program('print(1)\nstringJoin(["a","b"])', catalog);
  const other = program('toUpperCase("a")', catalog);
  const log = jest.fn();
  const previous = COLLECTIONS_LIBRARY.List;
  const handlers = Reflect.get(previous, 'collection')!;
  const iterator = handlers.iterator;
  try {
    handlers.iterator = jest.fn();
    expect(() => unit.link({ log, scalars: catalog.provider() })).toThrow(/list transport/);
    expect(log).not.toHaveBeenCalled();
    expect(other.link({ scalars: catalog.provider() }).run({ x: 0 })).toBe('A');
    expect(handlers.iterator).not.toHaveBeenCalled();
  } finally {
    handlers.iterator = iterator;
  }
});

test.each([
  ['let s="straße"\nlet alias=s\ntoUpperCase(alias)', 'STRASSE'],
  ['let xs=["a","b","c"]\nstringJoin(reverse(take(xs,2)))', 'ba'],
  [`function title(line) {
    let words = stringSplit(line, " ")
    let parts = drop(words, 1)
    stringJoin(parts, " ")
  }
  title("item first second")`, 'first second'],
  [`hexOfBytes(bs) = stringJoin(map(b => integerString(b, 16, 2), bs))
  hexOfBytes([1,2,255])`, '0102ff'],
  ['let xs=[true,false]\nechoFlags(rest(xs))', [false]],
  ['let xs=["a","b","c"]\nechoWords(most(xs))', ['a','b']],
  ['let words=echoWords(["x","y"])\nstringJoin(words)', 'xy'],
] as const)('prove local and computed values in %s', (source, expected) => {
  const catalog = family();
  const ce = catalog.engine();
  ce.jit = 'off';
  const reference = executeEpsil(ce, source, { mode: 'interpret' });
  expect(reference.diagnostics).toEqual([]);
  expect(reference.value.toString()).toBe(
    JSON.stringify(expected).replace('false', 'False')
  );
  const unit = program(source, catalog);
  const sites = unit.selection!.entries.filter((e) => e.route === 'injected-core');
  expect(sites.map((e) => e.name)).toContain(
    source.includes('stringJoin') ? 'StringJoin' :
    source.includes('echoFlags') ? 'echoFlags' :
    source.includes('echoWords') ? 'echoWords' : 'ToUpperCase'
  );
  const { run } = unit.link({ scalars: catalog.provider() });
  expect(run({ x: 1 })).toEqual(expected);
  expect(run({ x: 2 })).toEqual(expected);
});

test('follow live slots through aliases without re-running a producer', () => {
  const evaluate = jest.fn(first);
  const catalog = family(evaluate);
  const log = jest.fn();
  const unit = program(`print(1)
let xs=[x,2]
let ys=reverse(xs)
let word=echoText("abc")
[echoNumbers(ys),echoText(word),echoText(word)]`, catalog);
  const { run } = unit.link({ scalars: catalog.provider(), log });
  expect(() => run({ x: Infinity })).toThrow(/finite/);
  expect(log).not.toHaveBeenCalled();
  expect(evaluate).not.toHaveBeenCalled();
  for (const x of [1, 3])
    expect(run({ x })).toEqual([[2, x], 'abc', 'abc']);
  expect(evaluate).toHaveBeenCalledTimes(6);
  expect(log).toHaveBeenCalledTimes(2);
});

test.each([
  'let xs=["a"]\nxs=["b"]\nechoWords(xs)',
  'let xs=["a"]\nfunction change() scope {xs=["b"]}\nchange()\nechoWords(xs)',
  'function f(xs){echoWords(map(k=>integerString(k),xs))}\nf([1])\nf(set(1,2))',

  'let xs=[x*x]\nechoNumbers(xs)',
  'function integerString(n) {"X"}\nechoWords(map(k=>integerString(k),[1,2]))',
  'function reverse(xs) {xs}\nechoWords(reverse(["a"]))',
])('unproven value declines before output in %s', (source) => {
  expect(build('print(1)\n' + source, family()).kind).toBe('declined');
});

test.each([
  'echoText("e\u0301")', 'let text="e\u0301"\nechoText(text)',
  'function f(s){trim(s)}\nf("a")\nf("e\u0301")',
])(
  'a literal reaches Core in normal form: %s', (source) => {
  const catalog = family();
  const { run } = program(source, catalog).link({ scalars: catalog.provider() });
  expect(run({ x: 1 })).toBe('\u00e9');
});

test.each([true, false])('standard producer with preferCore=%s', (preferCore) => {
  const catalog = family(first, preferCore);
  const unit = program('let s=toUpperCase("a")\nechoText(s)', catalog);
  const site = unit.selection!.entries.find((e) => e.name === 'ToUpperCase');
  expect(site?.route).toBe(preferCore ? 'injected-core' : 'linked');
  expect(unit.link({ scalars: catalog.provider() }).run({ x: 1 })).toBe('A');
});

test('recursive evidence cannot prove its own result', () => {
  const unit = build('let a=echoText(b)\nlet b=echoText(a)\na', family());
  expect(unit.kind).not.toBe('compiled');
});

test.each(['set(1,2)', '{a:1,b:2}'])('reject unordered Map source %s', (xs) => {
  const unit = build('print(1)\nechoWords(map(k=>integerString(k),' + xs + '))', family());
  expect(unit.kind).toBe('invalid');
});

test('conformance rejects a handler sensitive to literal list storage', () => {
  const catalog = new ScalarCatalog({
    contract: 'value-v1',
    definitions: {
      literalOnly: {
        signature: '(list<string>) -> boolean',
        evaluate: ([xs]) => xs.operator === 'List' ? xs.engine.True : xs.engine.False,
      },
    },
    cases: { literalOnly: [{ args: [['a','b']], expected: true }] },
  });
  expect(() => catalog.validate()).toThrow(/view conformance/);
});

test('an existing service gains storage evidence only on its registered definition', () => {
  const table = CORE_LIBRARY.find((t) => t.PadStart)!;
  const original = table.PadStart;
  const entry = { ...original };
  const source = 'let word=padStart("café", 5, ".")\nechoText(word)';
  const catalog = family();
  expect(build(source, catalog).kind).toBe('declined');
  try {
    Reflect.set(table, 'PadStart', entry);
    registerResultStorage([table], { PadStart: 'string' });
    const unit = program(source, catalog);
    expect(unit.selection!.entries.map((e) => [e.name, e.route])).toEqual([
      ['PadStart', 'linked'], ['echoText', 'injected-core'],
    ]);
    expect(unit.link({ scalars: catalog.provider() }).run({ x: 1 })).toBe('.café');

    Reflect.set(table, 'PadStart', { ...entry });
    expect(build(source, catalog).kind).toBe('declined');
    Reflect.set(table, 'PadStart', entry);
    Reflect.set(entry, 'evaluate', first);
    expect(build(source, catalog).kind).toBe('declined');
  } finally {
    Reflect.set(table, 'PadStart', original);
  }
});

test('a new producer needs execution authority and derives storage from its value contract', () => {
  const table = CORE_LIBRARY.find((t) => t.Trim)!;
  const entry = {
    signature: '(string) -> list<string>',
    evaluate: ([x]: readonly Expression[]) => x.engine._fn('List', [x, x]),
  };
  const name = 'trialWords';
  const source = 'let words=trialWords("A")\nstringJoin(words, "-")';
  expect(Object.hasOwn(table, name)).toBe(false);
  Object.defineProperty(table, name, {
    value: entry, configurable: true, enumerable: true, writable: true,
  });
  try {
    registerResultStorage([table], { trialWords: 'list<string>' });
    expect(build('print(1)\n' + source, family()).kind).toBe('declined');

    Reflect.set(table, name, { ...entry });
    registerValueFamily([table], {
      trialWords: [{ args: ['A'], expected: ['A', 'A'] }],
    });
    const catalog = family();
    catalog.validate();
    const unit = program(source, catalog);
    expect(unit.selection!.entries.map((e) => [e.name, e.route])).toEqual([
      ['trialWords', 'injected-core'], ['StringJoin', 'injected-core'],
    ]);
    const linked = unit.link({ scalars: catalog.provider() });
    for (const x of [1, 2]) expect(linked.run({ x })).toBe('A-A');
  } finally {
    Reflect.deleteProperty(table, name);
  }
});

test.each([
  ['Not', 'not flag'],
  ['ToCNF', 'toCNF(flag)'],
  ['ToDNF', 'toDNF(flag)'],
  ['IsSatisfiable', 'isSatisfiable(flag)'],
  ['IsTautology', 'isTautology(flag)'],
  ['MinimalCNF', 'minimalCNF(flag)'],
  ['MinimalDNF', 'minimalDNF(flag)'],
])('exhaust the concrete domain of %s', (name, expression) => {
  const catalog = family();
  for (const flag of [false, true]) {
    const source = 'let flag=' + flag + '\n' + expression;
    const ce = catalog.engine();
    ce.jit = 'off';
    const reference = executeEpsil(ce, source, { mode: 'interpret' });
    expect(reference.diagnostics).toEqual([]);
    const expected = name === 'Not' ? !flag : flag;
    expect(reference.value).toBe(expected ? ce.True : ce.False);
    const unit = program(source, catalog);
    expect(unit.selection!.entries).toContainEqual(
      expect.objectContaining({ name, route: 'injected-core' })
    );
    const linked = unit.link({ scalars: catalog.provider() });
    for (const x of [1, 2]) expect(linked.run({ x })).toBe(expected);
  }
});

test.each([true, false])('scalar trim with preferCore=%s', (preferCore) => {
  const catalog = family(first, preferCore);
  const source = `let s="  café  "
    [trim(s), trimStart(s), trimEnd(s), trim("👩‍🔬a👩‍🔬","👩‍🔬"),
     trimStart("--a--","-"), trimEnd("--a--","-")]`;
  const ce = catalog.engine();
  ce.jit = 'off';
  const reference = executeEpsil(ce, source, { mode: 'interpret' });
  expect(reference.diagnostics).toEqual([]);
  const expected = ['café', 'café  ', '  café', 'a', 'a--', '--a'];
  expect(reference.value.toString()).toBe(JSON.stringify(expected));
  const unit = program(source, catalog);
  const calls = unit.selection!.entries.filter((e) => e.name.startsWith('Trim'));
  expect(calls).toHaveLength(6);
  expect(calls.every((e) => e.route === (preferCore ? 'injected-core' : 'linked'))).toBe(true);
  const linked = unit.link({ scalars: catalog.provider() });
  for (const x of [1, 2]) expect(linked.run({ x })).toEqual(expected);
});

test.each([
  'isTautology(p or not p)', 'not [true,false]', 'trim([" a "," b "])',
  'trim("aba",["a"])', 'trim("aba","ax"[1])',
])('keep non-scalar or symbolic operands outside the value route in %s', (source) => {
  const unit = program(source, family());
  expect(unit.selection!.entries.some((e) => e.route === 'injected-core')).toBe(false);
});

test.each([
  ['isTrue(false)', true],
  ['isMissing(1)', true],
  ['isError(1)', true],
  ['isEmpty([])', false],
  ['isMatch("abc",regExp("b"))', false],
  ['startsWith("abc","x")', true],
  ['endsWith("abc","bc")', false],
] as const)('a concrete predicate supplies a boolean through an alias in %s', (expr, expected) => {
  const source = 'let flag=' + expr + '\nnot flag';
  const catalog = family();
  const ce = catalog.engine();
  ce.jit = 'off';
  const reference = executeEpsil(ce, source, { mode: 'interpret' });
  expect(reference.diagnostics).toEqual([]);
  expect(reference.value).toBe(expected ? ce.True : ce.False);
  const unit = program(source, catalog);
  expect(unit.selection!.entries.filter((e) => e.route === 'injected-core')
    .map((e) => e.name)).toEqual(['Not']);
  const linked = unit.link({ scalars: catalog.provider() });
  for (const x of [1, 2]) expect(linked.run({ x })).toBe(expected);
});

test('prove text from every call through two positional parameters', () => {
  const catalog = family();
  const source = `function clean(position,s:string) {trim(s)}
    function pass(s) {clean(2,s)}
    [pass(" a "),pass(stringRepeat(" b ",1)),pass(stringReplace(" c ","c","d"))]`;
  const ce = catalog.engine();
  ce.jit = 'off';
  const reference = executeEpsil(ce, source, { mode: 'interpret' });
  expect(reference.diagnostics).toEqual([]);
  expect(reference.value.toString()).toBe('["a","b","d"]');
  const unit = program(source, catalog);
  expect(unit.selection!.entries).toContainEqual(
    expect.objectContaining({ name: 'Trim', route: 'injected-core' })
  );
  const linked = unit.link({ scalars: catalog.provider() });
  for (const x of [1, 2]) expect(linked.run({ x })).toEqual(['a','b','d']);
});

test('arguments run once in caller order even with repeated formal reads', () => {
  const catalog = family();
  const source = `let n=0
    function tick(v) scope {n=n*10+v
      v}
    function use(a,b) {[not b,not a,not b]}
    let result=use(isTrue(tick(1)==1),isTrue(tick(2)==0))
    [n,result]`;
  const unit = program(source, catalog);
  expect(unit.selection!.entries.filter((e) => e.route === 'injected-core'))
    .toHaveLength(3);
  const linked = unit.link({ scalars: catalog.provider() });
  for (const x of [1, 2]) expect(linked.run({ x })).toEqual([12,[true,false,true]]);
});

test.each([
  'function f(p){not p}\nf(true)\nf([false])',
  'function f(p){p=[false]\nnot p}\nf(true)',
  'function f(p=false){not p}\nf(true)\nf()',
  'function f(p){if true {not p} else {f(p)}}\nf(true)',
  'function f(p){not p}\nlet alias=f\nalias([false])',
  'function f(s){trim(s)}\nf("a")\nf("abc"[1])',
  'function f(s){trim(s)}\nmap(f,[" a "])',
  'function isTrue(z){[true]}\nnot isTrue(0)',
])('keep uncertain calls on the existing route in %s', (source) => {
  const unit = program(source, family());
  expect(unit.selection!.entries.some((e) => e.route === 'injected-core')).toBe(false);
});
