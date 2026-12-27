import { ComputeEngine } from '../../../src/compute-engine';
import type { Expression } from '../../../src/compute-engine/global-types';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../src/epsil/execute-epsil';
import type { MathJsonExpression } from '../../../src/math-json/types';

describe.each(['sync', 'async'])('Quotation in replacement (%s)', (mode) => {
  const evaluate = (expr: Expression) =>
    mode === 'async' ? expr.evaluateAsync() : expr.evaluate();

  async function epsil(source: string) {
    const ce = new ComputeEngine();
    const result =
      mode === 'async'
        ? await executeEpsilAsync(ce, source)
        : executeEpsil(ce, source);
    return result.value?.json;
  }

  function recorder() {
    const ce = new ComputeEngine();
    const calls: number[] = [];
    const tick = ([arg]: readonly Expression[]) => {
      calls.push(arg.re);
      return arg.re < 0 ? ce.error('failed-escape') : arg;
    };
    ce.declare('Tick', {
      signature: '(integer) -> integer',
      pure: false,
      ...(mode === 'async'
        ? { evaluateAsync: async (args: readonly Expression[]) => tick(args) }
        : { evaluate: tick }),
    });
    return { ce, calls };
  }

  const read = (n: number): MathJsonExpression => ['Evaluate', ['Tick', n]];

  test.each(['List', 'Set', 'Sequence'])(
    'arrows in a %s keep their patterns',
    async (head) => {
      const ce = new ComputeEngine();
      ce.assign('x', 3);
      const call = ce.box(['ReplaceAll', 'x', [head, ['To', 'x', 2]]]);
      expect((await evaluate(call)).json).toBe(3);
      const literal = ce.box([
        'ReplaceAll',
        ['ReleaseHold', ['Hold', 'x']],
        [head, ['To', 'x', 2]],
      ]);
      expect((await evaluate(literal)).json).toBe(2);
    }
  );

  test('a whole held parameter runs once on demand and never in a skipped branch', async () => {
    const program = `let n=0
function tick() scope { n=n+1; x^2 }
hold f(p) = replaceAll(p, Rule(x,3))
hold skip(p) = if False { replaceAll(p, Rule(x,3)) } else { 0 }`;
    expect(await epsil(program + '\n(f(tick()),n)')).toEqual(['Tuple', 9, 1]);
    expect(await epsil(program + '\n(skip(tick()),n)')).toEqual(['Tuple', 0, 0]);
  });

  test('a failed target read stops before the rules', async () => {
    expect(await epsil('let x\nreplaceAll(x, Rule(x,3))')).toEqual([
      'Error',
      ['ErrorCode', "'read-before-initialization'", "'x'"],
    ]);
  });

  test('a delayed name supplies its argument even under a shadowing declaration', async () => {
    const ce = new ComputeEngine();
    const run = mode === 'async' ? executeEpsilAsync : executeEpsil;
    const result = await run(ce, `let k=9
function f(k) { If(t>0,replaceAll(k, Rule(x,3)),0) }
f(x^2)`);
    ce.assign('t', 1);
    expect((await evaluate(result.value!)).json).toBe(9);
  });

  test('a target is prepared before folding and before the patterns', async () => {
    const { ce, calls } = recorder();
    const expr = ce.box([
      'ReplaceAll',
      ['Multiply', 0, read(1)],
      ['Rule', ['Multiply', 0, read(2)], ['Tick', 4]],
      ['Rule', read(3), ['Tick', 5]],
    ]);
    expect(calls).toEqual([]);
    expect((await evaluate(expr)).json).toBe(4);
    expect(calls).toEqual([1, 2, 3, 4]);
  });

  test('a splice keeps the formula available for matching', async () => {
    const run = (body: string) => epsil('let x=3\nlet p=Hold(x^2)\n' + body);
    expect(await run('replaceAll(ReleaseHold(p), Rule(x,5))')).toBe(25);
    expect(await run('replaceAll(evaluate(ReleaseHold(p)), Rule(x,5))')).toBe(
      9
    );
    expect(await run('replaceAll(1+evaluate(x^2), Rule(x,5))')).toBe(10);
    expect(await run('replaceAll(x^2, Rule(ReleaseHold(p),5))')).toBe(5);
  });

  test('a surviving Hold constructs its escapes after replacement', async () => {
    const { ce, calls } = recorder();
    const expr = ce.box([
      'ReplaceAll',
      ['Hold', ['Add', 'x', read(1)]],
      ['Rule', 1, 3],
      ['Rule', 'x', 2],
    ]);
    expect((await evaluate(expr)).json).toEqual(['Hold', ['Add', 2, 3]]);
    expect(calls).toEqual([3]);
  });

  test('rebuilding an existing quotation preserves its raw data', async () => {
    const { ce, calls } = recorder();
    const held = ce.hold(['Add', 'x', read(1)]);
    const expr = ce.box(['ReplaceAll', held, ['Rule', 1, 3], ['Rule', 'x', 2]]);
    expect((await evaluate(expr)).json).toEqual(['Hold', ['Add', 2, read(3)]]);
    expect(calls).toEqual([]);
  });

  test('a named wildcard can capture the entire target', async () => {
    expect(await epsil('replaceAll(3, Rule(_u, _u+1))')).toBe(4);
  });

  test('mapping a quotation uses the same names as calling the function', async () => {
    expect(await epsil('map(s=>Hold(s),[1,2])')).toEqual([
      'List',
      ['Hold', 's'],
      ['Hold', 's'],
    ]);
    expect(await epsil('map(s=>isSame(s,1),[1,2])')).toEqual([
      'List',
      'False',
      'False',
    ]);
    expect(await epsil('map(s=>replaceAll(s,Rule(s,3)),[1,2])')).toEqual([
      'List',
      1,
      2,
    ]);
  });

  test('a stored rule prepares its pattern once and delays the RHS until a hit', async () => {
    const source = `let n=0
function tick() scope { n=n+1; n }
let r=Rule(evaluate(tick())+x,tick())
(n,replaceAll(y,r),n,replaceAll(1+x,r),n,replaceAll(1+x,r),n)`;
    expect(await epsil(source)).toEqual(['Tuple', 1, 'y', 1, 2, 2, 3, 3]);
  });

  test('an eager map stores the rules it constructed', async () => {
    const source = `let n=0
function tick(x) scope { n=n+1; x }
let rs=map(s=>Rule(evaluate(tick(s)),2),[x,y])
(n,replaceAll(x+y,rs),replaceAll(x+y,rs),n)`;
    expect(await epsil(source)).toEqual(['Tuple', 2, 4, 4, 2]);
  });

  test('a computed pattern keeps wildcard captures and predicate order', async () => {
    const rule = 'Rule([evaluate(a),_x,_y],_x^2,(x,y)=>x>y)';
    expect(
      await epsil('let a=3\nlet r=' + rule + '\nreplaceAll([3,4,2],r)')
    ).toBe(16);
    expect(
      await epsil('let a=3\nlet r=' + rule + '\nreplaceAll([3,2,4],r)')
    ).toEqual(['List', 3, 2, 4]);
  });

  // The operands of a rule are raw: a name in them has no definition.
  test.each([
    ['let', 'k', ['Add', 'y', 7]],
    ['let', 'k + 1', ['Add', 'y', 8]],
    ['const', 'k', ['Add', 'y', 7]],
    ['const', 'k + 1', ['Add', 'y', 8]],
  ])(
    'a replacement reads the parameter, not the outer variable: %s k, %s (CE-4279)',
    async (declarator, replacement, expected) => {
      const source = `${declarator} k = 2
function g(k) { ReplaceAll(x + y, Rule(x, ${replacement})) }
g(7)`;
      expect(await epsil(source)).toEqual(expected);
    }
  );

  test.each([
    [
      'a predicate given by its name',
      `let k = t => False
function g(k) { ReplaceAll(Sin(1) + Sin(5), Rule(Sin(_x), 0, k)) }
g(x => x > 4)`,
      ['Sin', 1],
    ],
    [
      'the parameter of a callback',
      `let k = 2
[7, 8] |> map(k => ReplaceAll(x + y, Rule(x, k)))`,
      ['List', ['Add', 'y', 7], ['Add', 'y', 8]],
    ],
    [
      'the parameters of two nested functions',
      `let z = 2
function g(k) { (z => ReplaceAll(x + y, Rule(x, z + k))) }
g(7)(10)`,
      ['Add', 'y', 17],
    ],
    [
      'a local of an inner block',
      `let k = 2
function g(k) { if True { let k = 5
 ReplaceAll(x + y, Rule(x, k)) } else { 0 } }
g(7)`,
      ['Add', 'y', 5],
    ],
    [
      'a stored rule keeps the value of the parameter',
      `let k = 2
function g(k) { let r = Rule(x, k)
 k = 9
 ReplaceAll(x + y, r) }
g(7)`,
      ['Add', 'y', 7],
    ],
    [
      'the bound of a sum, not its index',
      `let k = 2
function g(k) { ReplaceAll(x + y, Rule(x, Sum(k, Limits(k, 1, k)))) }
g(3)`,
      ['Add', 'y', 6],
    ],
    [
      'an argument that names the outer variable',
      `let k = 2
function g(k) { ReplaceAll(x + y, Rule(x, k)) }
g(k + 1)`,
      ['Add', 'y', 3],
    ],
    [
      'a rule of the caller keeps the variable of the caller',
      `let k = 2
function g(k, r) { let s = r
 ReplaceAll(x + y, s) }
g(7, Rule(x, k))`,
      ['Add', 'y', 2],
    ],
  ])('names in a rule (CE-4279): %s', async (_name, source, expected) => {
    expect(await epsil(source)).toEqual(expected);
  });

  // `g` applies the rule. Its parameter `k` is not the `k` of the caller.
  test.each([
    [
      'the predicate',
      `let k = 2
function g(k, r) { ReplaceAll(Sin(5), r) }
g(7, Rule(Sin(_x), 0, t => t > k))`,
      0,
    ],
    [
      'a function literal that the replacement calls',
      `let k = 2
function g(k, r) { ReplaceAll(x, r) }
g(7, Rule(x, (t => t + k)(1)))`,
      3,
    ],
    [
      'the predicate, with a function as the caller',
      `function g(k, r) { ReplaceAll(Sin(5), r) }
function h(k) { g(7, Rule(Sin(_x), 0, t => t > k)) }
h(2)`,
      0,
    ],
    [
      'a callback in the replacement',
      `let k = 2
function g(k, r) { ReplaceAll(x, r) }
g(7, Rule(x, map(t => t + k, [1, 2])))`,
      ['List', 3, 4],
    ],
    [
      'a replacement that is a function literal',
      `let k = 2
function g(k, r) { ReplaceAll(x, r) }
g(7, Rule(x, t => t + k))(1)`,
      3,
    ],
    [
      'a callback that names a wildcard, which matches a name of the function',
      `let k = 2
function g(k, r) { ReplaceAll(Sin(k), r) }
g(7, Rule(Sin(_x), map(t => t + _x + k, [1])))`,
      ['List', 10],
    ],
    [
      'a callback that names the index of a comprehension',
      `let k = 2
function g(k, r) { ReplaceAll(x, r) }
g(7, Rule(x, [map(t => t + i + k, [1]) for i in 1..2]))`,
      ['List', ['List', 4], ['List', 5]],
    ],
    [
      'a predicate that calls a function of the caller',
      `function k(t) { t > 2 }
function g(k, r) { ReplaceAll(Sin(5), r) }
g(7, Rule(Sin(_x), 0, t => k(t)))`,
      0,
    ],
    [
      'a predicate that is the name of a function of the caller',
      `function k(t) { t > 2 }
function g(k, r) { ReplaceAll(Sin(5), r) }
g(7, Rule(Sin(_x), 0, k))`,
      0,
    ],
    [
      'a name with no value',
      `function g(k, r) { ReplaceAll(x, r) }
g(7, Rule(x, k + 1))`,
      ['Add', 'k', 1],
    ],
    [
      'a predicate that assigns a variable of the caller',
      `let k = 0
function g(k, r) { ReplaceAll(Sin(5), r) }
let v = g(7, Rule(Sin(_x), 0, t => { k = k + 3; True }))
(v, k)`,
      ['Tuple', 0, 3],
    ],
    [
      'a called function literal that assigns a variable of the caller',
      `let k = 2
function g(k, r) { ReplaceAll(x, r) }
let v = g(7, Rule(x, (t => { k = k + t; k })(1)))
(v, k)`,
      ['Tuple', 3, 3],
    ],
    [
      'a variable whose value has the name of the parameter of the literal',
      `function g(n, r) { ReplaceAll(x, r) }
function h(n) { g(7, Rule(x, (t => t + n)(1))) }
h(t)`,
      ['Add', 't', 1],
    ],
    [
      'a predicate made in each turn of a loop',
      `let rs = [Rule(Sin(_x), 0, t => t > j) for j in 4..5]
[ReplaceAll(Sin(5), r) for r in rs]`,
      ['List', 0, ['Sin', 5]],
    ],
  ])(
    'a rule given to a function keeps the names of the caller (CE-4699): %s',
    async (_name, source, expected) => {
      expect(await epsil(source)).toEqual(expected);
    }
  );

  test('a predicate still reads a variable that changes after the rule is made', async () => {
    const source = `let k = 2
let r = Rule(Sin(_x), 0, t => t > k)
let before = ReplaceAll(Sin(5), r)
k = 9
(before, ReplaceAll(Sin(5), r))`;
    expect(await epsil(source)).toEqual(['Tuple', 0, ['Sin', 5]]);
  });

  test('a function literal of a stored rule assigns a variable at each use', async () => {
    const source = `let c = 0
let r = Rule(x, (t => { c = c + t; c })(1))
(ReplaceAll(x, r), ReplaceAll(x, r), c)`;
    expect(await epsil(source)).toEqual(['Tuple', 1, 2, 2]);
  });

  test('a rule stored again takes the value of a name that had none', async () => {
    const source = `function f() { let q
let r = Rule(x, q + 1)
let out = []
for i in 1..3 { q = i; out = [...out, r] }
[ReplaceAll(x, t) for t in out] }
f()`;
    expect(await epsil(source)).toEqual(['List', 2, 3, 4]);
  });

  test('a callback that names a wildcard keeps the values of the rule', async () => {
    const source = `let k = 2
let r = Rule(Sin(_x), map(t => t + k + _x, [1]))
k = 9
ReplaceAll(Sin(3), r)`;
    expect(await epsil(source)).toEqual(['List', 6]);
  });

  describe('an undecided if that a function stores (CE-4697)', () => {
    // The value with no `u`, then with `u = 1`.
    async function values(source: string) {
      const ce = new ComputeEngine();
      const { value } =
        mode === 'async'
          ? await executeEpsilAsync(ce, source)
          : executeEpsil(ce, source);
      ce.assign('u', 1);
      return [value!.json, (await evaluate(value!)).json];
    }
    const branch = (then: MathJsonExpression) => [
      'If',
      ['Less', 0, 'u'],
      ['Block', then],
      ['Block', 0],
    ];

    test('expand in the branch reads the parameter', async () => {
      const source = `let k = 2
function g(k) { let r = if u > 0 { Expand(k * (x + 1)) } else { 0 }
  r }
g(7)`;
      expect(await values(source)).toEqual([
        branch(['Expand', ['Multiply', 7, ['Add', 'x', 1]]]),
        ['Add', ['Multiply', 7, 'x'], 7],
      ]);
    });

    test('a rule in the branch reads the parameter', async () => {
      const source = `let k = 2
function g(k) { let r = if u > 0 { ReplaceAll(x + y, Rule(x, k)) } else { 0 }
  r }
g(7)`;
      expect(await values(source)).toEqual([
        branch(['ReplaceAll', ['Add', 'x', 'y'], ['Rule', 'x', 7]]),
        ['Add', 'y', 7],
      ]);
    });

    const IF = 'If(u > 0, Simplify(k * x), 0)';
    test.each([
      ['a branch with no block', `function g(k) { let r = ${IF}; r }\ng(7)`],
      [
        'a Which',
        'function g(k) { let r = Which(u > 0, Simplify(k * x), True, 0); r }\ng(7)',
      ],
      [
        'an assignment before the parameter changes',
        `function g(k) { let r = 0; r = ${IF}; k = 9; r }\ng(7)`,
      ],
      ['a tuple pattern', `function g(k) { let (a, b) = (${IF}, 1); a }\ng(7)`],
      [
        'an element of a list',
        `function g(k) { let r = [1, 2]; r[1] = ${IF}; r[1] }\ng(7)`,
      ],
      [
        'a cell of an array',
        `function g(k) { let r = ArrayFrom([0]); r[1] = ${IF}; r[1] }\ng(7)`,
      ],
      [
        'a new array',
        `function g(k) { let r = ArrayFrom([${IF}]); r[1] }\ng(7)`,
      ],
      [
        'a new object',
        `type P = object {v: any}\nfunction g(k) { let p = P(v: ${IF}); p.v }\ng(7)`,
      ],
      [
        'a block that has a local',
        'function g(k) { let r = if True { let j = 1; If(u > 0, Simplify(k * x) * j, 0) } else { 0 }; r }\ng(7)',
      ],
      [
        'the parameter of a callback',
        `([7] |> map(k => { let r = ${IF}; r }))[1]`,
      ],
    ])('%s reads the parameter', async (_name, source) => {
      expect((await values(`let k = 2\n${source}`))[1]).toEqual([
        'Multiply',
        7,
        'x',
      ]);
    });

    test.each([
      [
        'an argument',
        `function g(k, e) { let r = e; r }\ng(7, if u > 0 { Simplify(k * x) } else { 0 })`,
      ],
      [
        'an argument with no block',
        `function g(k, e) { let r = e; r }\ng(7, ${IF})`,
      ],
      ['a variable', `let e = ${IF}\nfunction g(k) { let r = e; r }\ng(7)`],
      [
        'an argument in a branch that is stored',
        `function g(k, e) { let r = If(u > 0, Simplify(1 * e), 0); r }\ng(7, ${IF})`,
      ],
      [
        'an argument in a branch that is stored twice',
        `function g(e) { let k = 7; let r = If(u > 0, Simplify(1 * e), 0); let s = r; s }\ng(${IF})`,
      ],
      [
        'an argument in a sum made by a loop',
        `function g(e) { let r = 0; for k in 7..7 { r = r + If(u > 0, Simplify(1 * e), 0) }; r }\ng(${IF})`,
      ],
    ])('%s of the caller keeps the variable', async (_name, source) => {
      expect((await values(`let k = 2\n${source}`))[1]).toEqual([
        'Multiply',
        2,
        'x',
      ]);
    });
  });

  test('a host can provide a rule constructor', async () => {
    const { ce, calls } = recorder();
    ce.declare('Provide', {
      signature: '() -> any',
      pure: false,
      evaluate: () => ce.box(['Rule', read(1), 5]),
    });
    const expr = ce.box(['ReplaceAll', 1, ['Provide']]);
    expect((await evaluate(expr)).json).toBe(5);
    expect(calls).toEqual([1]);
  });

  test('a LaTeX arrow uses the library pattern even when Rule is shadowed', async () => {
    const { ce, calls } = recorder();
    ce.pushScope();
    try {
      ce.declare('Rule', {
        signature: '(any, any) -> integer',
        pure: false,
        evaluate: () => ce.number(0),
      });
      const expr = ce.box(['ReplaceAll', 1, ['To', read(1), 5]]);
      expect((await evaluate(expr)).json).toBe(5);
      expect(calls).toEqual([1]);
    } finally {
      ce.popScope();
    }
  });

  test('a prepared pattern containing escape syntax stays data', async () => {
    const { ce, calls } = recorder();
    ce.declare('Syntax', {
      signature: '() -> any',
      pure: false,
      evaluate: () => ce.hold(read(1)),
    });
    const rule = await evaluate(
      ce.box(['Rule', ['ReleaseHold', ['Syntax']], 5])
    );
    expect(rule.json).toEqual(['Rule', read(1), 5]);
    expect((await evaluate(rule)).json).toEqual(rule.json);
    const expr = ce.box(['ReplaceAll', 1, rule]);
    expect((await evaluate(expr)).json).toBe(1);
    expect(calls).toEqual([]);
  });

  test('an escape failure stops later providers and the result', async () => {
    for (const expr of [
      ['ReplaceAll', read(-1), ['Rule', read(2), ['Tick', 3]]],
      ['ReplaceAll', 1, ['Rule', read(-1), ['Tick', 3]], ['Rule', read(2), 4]],
    ] as const) {
      const { ce, calls } = recorder();
      expect((await evaluate(ce.box(expr))).json).toEqual(
        ce.error('failed-escape').json
      );
      expect(calls).toEqual([-1]);
    }
  });
});
