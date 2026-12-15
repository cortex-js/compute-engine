/**
 * Reverse traversal words from #638. Each zero pushes a leaf. A nonzero
 * symbol replaces a prefix of the stack with one node containing it.
 * Both builders use the same recursive alias, including the zero refinement.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { createJavaScriptRuntime } from '../../../../src/runtime';
import { compile } from '../../../../src/compile';
import { executeEpsil } from '../../../../src/epsil';
import type { Expression } from '../../../../src/compute-engine/global-types';
import type {
  MathJsonExpression as Json,
} from '../../../../src/math-json/types';

const ce = new ComputeEngine();
ce.declare('word', 'list<integer>');
const aliases = executeEpsil(
  ce,
  `type alias tree = integer<0..0> | list<type tree>
   type alias broad = integer | list<type broad>
   type alias extra = boolean | integer | list<type extra>
   type alias other = integer<0..0> | list<type other>`
);
const list = (...xs: Json[]): Json => ['List', ...xs];
const join = (x: Json, y: Json): Json => ['Join', x, y];
const first = (x: Json): Json => ['At', x, 1];
const child = (i: number): Json => ['AssertPresent', ['At', 's', i]];
const push = (node: Json): Json => join(list(node), 's');
const step = (branch: Json): Json => ['If', ['Equal', 'd', 0], push(0), branch];
const binary = step(
  join(list(list(child(1), child(2))), ['Rest', ['Rest', 's']])
);
const group = (d: Json): Json =>
  join(list(['Take', 's', 'd']), ['Drop', 's', d]);
const ordered = step(group('d'));
const stack = (body: Json, name = 'tree'): Json => [
  'Fold',
  ['Function', body, ['Typed', 's', `'list<${name}>'`], 'd'],
  list(),
  'word',
];

function plain(e: Expression): unknown {
  return e.isCollection ? [...e.each()].map(plain) : e.re;
}

function check(body: Json, words: number[][]) {
  const e = ce.box(body);
  const r = compile(e, { fallback: false });
  expect(r.success).toBe(true);
  expect(r.code).not.toMatch(/typeof|Array\.isArray|instanceof/);
  for (const word of words) {
    const expected = plain(e.subs({ word: ce.box(list(...word)) }).evaluate());
    expect(r.run!({ word } as never)).toEqual(expected);
  }
}

test('binary children keep their order and the rest of the stack', () => {
  expect(aliases.diagnostics).toEqual([]);
  const words = [[0], [0, 0, 1], [0, 0, 0, 1, 1], [0, 0, 1, 0, 1]];
  check(first(stack(binary)), words);
  check(stack(binary), [[], [0, 0], ...words]);
});

test('flat folds retain a proven integer lane', () => {
  const values = stack(push('d'), 'broad');
  check(['Add', first(values), 1], [[2, 3], [-1]]);
  declines(stack(push('d')));
});

test('Second and Third require the same presence proof as At', () => {
  for (const op of ['Second', 'Third']) {
    const read = [op, 's'];
    check(stack(step(push(['AssertPresent', read]))), [[0, 0, 0, 1]]);
    declines(stack(step(push(read))));
  }
});

test('recursive results cannot enter numeric batches', async () => {
  const rt = createJavaScriptRuntime();
  const inputs = { word: [0, 0, 1] } as never;
  const message = /cannot be broadcast/;
  for (const json of [stack(binary), first(stack(binary))]) {
    const r = compile(ce.box(json), { fallback: false });
    expect(r).toMatchObject({ shippable: false });
    expect(r.willUsePool!(inputs)).toBe(false);
    expect(() => r.broadcast!(inputs)).toThrow(message);
    await expect(r.broadcastAsync!(inputs)).rejects.toThrow(message);
    const stored = JSON.parse(JSON.stringify(r));
    expect(() => rt.loadBroadcast(stored)).toThrow(message);
    expect(rt.load(stored)(inputs)).toEqual(r.run!(inputs));
  }
});

test('only a stack that cannot escape is updated privately', () => {
  const build = (body: Json) =>
    compile(ce.box(stack(body)), { fallback: false });
  expect(build(binary).code).toContain('.push(');
  expect(build(ordered).code).toContain('.push(');
  const capture = step(push('s'));
  expect(build(capture).code).not.toContain('.push(');
  check(stack(capture), [
    [0, 1, 1],
    [1, 1, 0],
  ]);
  // CSE can share the slice used as both a child and the remaining tail.
  const rest: Json = ['Rest', 's'];
  const shared = step(join(list(rest), rest));
  expect(build(shared).code).not.toContain('.push(');
  check(stack(shared), [[0, 0, 0, 1, 1]]);
});

test('only paired slices can use the live suffix of the stack', () => {
  const mixed = (arm: Json) =>
    step(['If', ['Equal', 'd', 1], arm, group('d')]);
  for (const body of [
    step(group(['Negate', 'd'])),
    mixed(push(child(1))),
    mixed(join(list(0), ['Rest', 's'])),
  ]) {
    const r = compile(ce.box(stack(body)), { fallback: false });
    expect(r.code).not.toContain('.push(');
    check(stack(body), [[0, 0, 0, 2, -1, 1]]);
  }
});

test('signed groups preserve order across compaction and later pushes', () => {
  // Unlike the traversal step, this callback groups even at zero.
  check(stack(group('d')), [[0, 0, 2, 0, -2], [0, -1, 0, 0, -2, 2]]);
  const body = stack(ordered);
  const r = compile(ce.box(body), { fallback: false });
  const stored = createJavaScriptRuntime().load(JSON.parse(JSON.stringify(r)));
  for (const word of [
    [0, 0, 2, 0, 0, -1, 0, 2],
    [0, 0, 1, 0, 0, -2, -1, -1, 0, 3, -9],
    [0, 0, 0, 0, -1, -1, -1, -1, -1, 2, 0, 3],
    [0, 1, 0, 0, Number.MAX_SAFE_INTEGER, -Number.MAX_SAFE_INTEGER],
  ]) {
    const expected: unknown[] = [];
    for (const d of word) {
      if (d === 0) expected.unshift(0);
      else expected.unshift(d < 0 ? expected.splice(d) : expected.splice(0, d));
    }
    const inputs = { word } as never;
    expect(r.run!(inputs)).toEqual(expected);
    expect(stored(inputs)).toEqual(expected);
  }
});

test('a node can capture more than one block of children', () => {
  const r = compile(ce.box(first(stack(ordered))), { fallback: false });
  const word = [0, 1, ...Array(2048).fill(0), 2049];
  expect(r.run!({ word } as never)).toEqual([...Array(2048).fill(0), [0]]);
});

test('prefixes support negative and clipped counts', () => {
  check(stack(ordered), [
    [],
    [0],
    [0, 0, 0, 3],
    [0, 0, 0, 2, 1],
    [0, 0, -1],
    [0, 0, 3],
  ]);
  check(first(stack(ordered)), [
    [0, 0, 0, 3],
    [0, 0, 2, 1],
  ]);
});

test('a child can be shared and later steps preserve the earlier stack', () => {
  check(stack(step(push(list(child(1), child(1))))), [
    [0, 1, 1],
    [0, 1, 0],
  ]);
  check(stack(list(list(0, 0))), [[0], [0, 1]]);
});

test('missing roots differ from zero and required children throw', () => {
  const root = first(stack(binary));
  const r = compile(ce.box(['IsMissing', root]), { fallback: false });
  expect(r.run!({ word: [] } as never)).toBe(true);
  expect(r.run!({ word: [0] } as never)).toBe(false);
  expect(() => r.run!({ word: [0, 1] } as never)).toThrow();
});

test('common subexpressions preserve alias identity across two folds', () => {
  const size = (name: string): Json => ['Length', stack(binary, name)];
  check(['Add', size('tree'), size('other')], [[], [0, 0], [0, 0, 1]]);
});

function declines(json: Json) {
  const r = compile(ce.box(json), { to: 'javascript' });
  expect(r.success).toBe(false);
  expect(r.diagnostic?.code).toBe('outside-profile');
}

test('every child must be present and prove the declared type', () => {
  for (const bad of [
    1,
    'True',
    list(1),
    ['Tuple', 0, 0],
    first('s'),
    ['If', ['Equal', 'd', 0], child(1), first('s')],
    ['Add', child(1), 1],
    stack(ordered, 'other'),
  ] as Json[])
    declines(first(stack(step(push(bad)))));
});

test('a folded child cannot be used as a list or a number', () => {
  const root = first(stack(binary));
  declines(['Add', root, 1]);
  declines(['Length', root]);
  declines(first(root));
  declines(['Tuple', root, 0]);
  // Spreading [0, 0] appends two leaves, not a single node.
  declines(
    stack([
      'If',
      ['Equal', 'd', 0],
      list(list(0, 0)),
      ['ListJoin', 's', child(1)],
    ])
  );
});

test('no recursive host input or unsupported target', () => {
  ce.declare('trees', 'list<tree>');
  expect(compile(ce.box('trees')).success).toBe(false);
  for (const options of [
    { mode: 'bigint' },
    { to: 'interval-js' },
    { to: 'glsl' },
  ] as const)
    expect(compile(ce.box(first(stack(binary))), options).success).toBe(false);
});

const bindTree = (name: string, value: Json, body: Json): Json => [
  'Block',
  ['Declare', name, 'unknown', ['AssertPresent', value]],
  body,
];
const atRoot = (body: Json) => bindTree('root', first(stack(ordered)), body);
const isList = (name: string): Json =>
  ['MatchesType', name, ['TypeFrom', "'list'"]];
const degree = (name: string): Json =>
  ['If', isList(name), ['Length', name], 0];

test('only an explicit test inspects a folded root', () => {
  check(atRoot('root'), [[0], [0, 0, 2]]);
  const r = compile(ce.box(atRoot(isList('root'))), { fallback: false });
  expect(r.code.match(/Array\.isArray/g)).toHaveLength(1);
  expect(r.run!({ word: [0] } as never)).toBe(false);
  expect(r.run!({ word: [2] } as never)).toBe(true);
  expect(() => r.run!({ word: [] } as never)).toThrow();
});

test('a guarded child has its own presence check, guard and length', () => {
  const words = [[0], [0, 0, 2], [0, 0, 2, 0, 2], [0, 0, 0, 3, 1]];
  const nested = bindTree('kid', first('root'), degree('kid'));
  const negated: Json = ['If', ['Not', isList('root')], 0, nested];
  for (const body of [
    degree('root'),
    ['If', isList('root'), ['Add', ['Length', 'root'], nested], 0],
    negated,
  ] as Json[]) {
    const e = ce.box(atRoot(body));
    const r = compile(e, { fallback: false });
    expect(r.success).toBe(true);
    const loaded = createJavaScriptRuntime().load(JSON.parse(JSON.stringify(r)));
    if (body === negated)
      expect(() => loaded({ word: [2] } as never)).toThrow();
    for (const word of words) {
      const inputs = { word } as never;
      const expected = e.subs({ word: ce.box(list(...word)) }).evaluate().re;
      expect(r.run!(inputs)).toEqual(expected);
      expect(loaded(inputs)).toEqual(expected);
    }
  }
});

test('no implicit test, unchecked child, mutable binding or leaking guard', () => {
  declines(bindTree('root', first(stack(ordered, 'extra')), degree('root')));
  declines(atRoot(['Length', 'root']));
  declines(atRoot(['Add', 'root', 1]));
  declines(atRoot(['If', isList('root'), 0, ['Length', 'root']]));
  declines(atRoot(['If', isList('root'), ['Length', first('root')], 0]));
  declines(atRoot(['Block', ['Assign', 'root', 0], 'root']));
  declines(['Block', ['Declare', 'root', 'unknown', first(stack(ordered))], degree('root')]);
});

describe('present trees in tuple and dictionary fields', () => {
  const engine = new ComputeEngine();
  engine.declare('n', 'integer');
  const defs = executeEpsil(engine, `
    type alias tree = integer<0..0> | list<type tree>
    type alias other = integer<0..0> | list<type other>
    function leaf() -> tree { 0 }
    function alternate() -> other { 0 }
    function branch(n: integer) -> tree {
      if n == 0 { 0 } else { [leaf(), [leaf()]] }
    }
    function degree(t: tree) -> integer { if t is list { length(t) } else { 0 } }
    function pair(n: integer) { (leaf(), branch(n)) }
    function annotated(n: integer) { (n, branch(n)) }
    function wrap(n: integer) { let t = branch(n); {cost:n, root:t} }
    function unpack(v) { degree(v.root) }
    function nested(n: integer) { {info:wrap(n)} }
    function forward(n: integer) -> tree { nested(n).info.root }
    function guarded(n: integer) {
      let t = wrap(n).root
      if t is list { let v = {root:t[2]?!}; degree(v.root) } else { 0 }
    }
    function joined(n: integer) {
      if n == 0 { {cost:0, root:leaf()} } else { wrap(n) }
    }
    function folded(n: integer) {
      fold((a,i) => if i == 2 { a } else { wrap(n) }, wrap(0), [1,2])
    }
  `);

  beforeAll(() => expect(defs.diagnostics).toEqual([]));

  test.each([
    ['degree(pair(n)[2])', 2],
    ['degree(annotated(n)[2])', 2],
    ['unpack(wrap(n))', 2],
    ['degree(forward(n))', 2],
    ['guarded(n)', 1],
    ['degree(joined(n).root)', 2],
    ['degree(folded(n).root)', 2],
  ] as const)('%s survives a call and a serialized plan', (body, degree) => {
    const source = executeEpsil(engine, `function sample(n: integer) { ${body} }`);
    expect(source.diagnostics).toEqual([]);
    const r = compile(engine.expr(['sample', 'n']), { fallback: false });
    const loaded = createJavaScriptRuntime().load(JSON.parse(JSON.stringify(r)));
    for (const n of [0, 1, 2]) {
      const expected = engine.expr(['sample', n]).evaluate().re;
      expect(expected).toBe(n === 0 ? 0 : degree);
      expect(r.run!({ n })).toBe(expected);
      expect(loaded({ n })).toBe(expected);
    }
  });

  test('a fold cannot replace the field with a distinct alias', () => {
    const source = executeEpsil(engine, `
      function replaceRoot(n: integer) {
        let v = fold((a,i) => ({root:alternate()}), {root:leaf()}, 1..n)
        degree(v.root)
      }
    `);
    expect(source.diagnostics).toEqual([]);
    const r = compile(engine.expr(['replaceRoot', 'n']));
    expect(r.diagnostic?.code).toBe('lane-mismatch');
  });

  test.each([
    'degree({root:alternate()}.root)',
    'let v = if n == 0 { {root:leaf()} } else { {root:alternate()} }; degree(v.root)',
    'let t = branch(n); if t is list { let v = {root:t[4]}; degree(v.root) } else { 0 }',
    'length(wrap(n).root)',
    'degree([branch(n)][1])',
  ])('declines %s', (body) => {
    const source = executeEpsil(engine, `function rejected(n: integer) { ${body} }`);
    expect(source.diagnostics).toEqual([]);
    const r = compile(engine.expr(['rejected', 'n']));
    expect(r.diagnostic?.code).toBe('outside-profile');
  });
});

describe('named functions on folded trees', () => {
  const root: Json = ['AssertPresent', first(stack(binary))];
  const echo: Json = ['echoTree', root];
  const words = [[0], [0, 0, 1], [0, 0, 1, 0, 1], [0, 0, 0, 1, 1]];

  beforeAll(() => {
    const defs = executeEpsil(
      ce,
      `function echoTree(t: tree) -> tree { t }
       function arity(t: tree) -> integer { if t is list { length(t) } else { 0 } }
       function leaves(t: tree) -> integer {
         if t is list { leaves(t[1]?!) + leaves(t[2]?!) } else { 1 }
       }
       function annotate(t: tree, cost: integer) { {root:t, cost:cost} }
       function sharedPair(t: tree) { (t, t) }
       function leftmost(t: tree) -> tree {
         if t is list { leftmost(t[1]?!) } else { t }
       }
       function firstTree(t: tree) -> tree { if t is list { t[1]?! } else { t } }
       function unchecked(t: tree) -> tree { if t is list { t[1] } else { t } }
       function doubled(t: tree) -> tree { [t, t] }
       function nestedNode(t: tree) -> tree { [0, [t, t]] }
       function mirror(t: tree) -> tree {
         if t is list { [mirror(t[2]?!), mirror(t[1]?!)] } else { 0 }
       }
       function invalidNode(t: tree) -> tree { [1, t] }
       function badChild(t: tree) -> tree { if t is list { [t[1]] } else { t } }
       function otherArity(t: other) -> integer { if t is list { length(t) } else { 0 } }
       function relabel(t: tree) -> other { t }`
    );
    expect(defs.diagnostics).toEqual([]);
  });

  test('a typed identity passes the value without inspecting it', () => {
    check(['echoTree', echo], words);
  });

  test('the declared alias survives calls and recursive results', () => {
    for (const body of [
      ['arity', echo],
      ['mirror', root],
      ['mirror', ['mirror', root]],
      ['leaves', ['doubled', root]],
      ['arity', list(root, 0)],
      ['arity', ['echoTree', list()]],
      ['firstTree', echo],
      ['arity', ['firstTree', echo]],
      ['leaves', echo],
      ['leaves', ['Field', ['annotate', echo, 10], "'root'"]],
      ['echoTree', ['leftmost', root]],
    ] as Json[]) {
      const e = ce.box(body);
      const r = compile(e, { fallback: false });
      expect(r.success).toBe(true);
      const loaded = createJavaScriptRuntime().load(JSON.parse(JSON.stringify(r)));
      for (const word of words) {
        const expected = plain(e.subs({ word: ce.box(list(...word)) }).evaluate());
        const inputs = { word } as never;
        expect(r.run!(inputs)).toEqual(expected);
        expect(loaded(inputs)).toEqual(expected);
      }
    }
  });

  test('constructing a node needs no implicit tests or child copies', () => {
    check(['doubled', root], words);
    check(['nestedNode', root], words);
    const r = compile(ce.box(['doubled', root]), { fallback: false });
    const pair = r.run!({ word: [0, 0, 1] } as never);
    expect(Array.isArray(pair) && pair[0] === pair[1]).toBe(true);
  });

  test('two tuple fields can share the same tree without inspecting it', () => {
    const r = compile(ce.box(['sharedPair', echo]), { fallback: false });
    expect(r.code).not.toMatch(/typeof|Array\.isArray|instanceof/);
    const pair = r.run!({ word: [0, 0, 1] } as never);
    expect(pair).toEqual([[0, 0], [0, 0]]);
    expect(Array.isArray(pair) && pair[0] === pair[1]).toBe(true);
  });

  test('a shared leaf can be folded under different aliases', () => {
    const leaf = ['If', ['Equal', ['Length', 'word'], 1], 0, list(0)];
    const body = ['Add', ['arity', leaf], ['otherArity', leaf]];
    const r = compile(ce.box(body), { fallback: false });
    expect(r.success).toBe(true);
    expect(r.run!({ word: [0] } as never)).toBe(0);
    expect(r.run!({ word: [0, 0] } as never)).toBe(2);
  });

  test('a call requires the same alias and a present argument and result', () => {
    declines(['echoTree', first(stack(binary))]);
    declines(['echoTree', ['AssertPresent', first(stack(binary, 'other'))]]);
    declines(['unchecked', root]);
    declines(['relabel', root]);
    declines(['invalidNode', root]);
    declines(['badChild', root]);
    const invalid = compile(ce.box(['arity', list(root, 1)]));
    expect(invalid.diagnostic?.code).toBe('static-type-error');
    const unary = ['AssertPresent', first(stack(ordered))];
    const r = compile(ce.box(['leaves', unary]), { fallback: false });
    expect(r.success).toBe(true);
    expect(() => r.run!({ word: [0, 1] } as never)).toThrow();
  });
});
