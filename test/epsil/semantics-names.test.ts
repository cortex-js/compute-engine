import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil.js';

// SCOPING-MODEL.md, "The arguments of a call". Vary the spelling of a
// binding, the path a value takes and the time at which it is read.
describe.each(['sync', 'async'])('Names across calls (%s)', (mode) => {
  async function run(source: string, later?: number | Record<string, number>) {
    const ce = new ComputeEngine();
    const result =
      mode === 'async'
        ? await executeEpsilAsync(ce, source)
        : executeEpsil(ce, source);
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    if (later === undefined) return result.value.json;
    if (typeof later === 'number') ce.assign('q', later);
    else ce.assign(later);
    return (mode === 'async'
      ? await result.value.evaluateAsync()
      : result.value.evaluate()
    ).json;
  }

  // CE-5251. The same spelling can occur in two different calls.
  test.each([['0', 7], ['If(v > 0, Simplify(m*x), 0)', 8]] as const)(
    'a delayed result combines its local with %s',
    async (argument, coefficient) => {
      const call = `let m = 1
function g(k,p) { let m = k; If(q > 0, Simplify(m*x+p), 0) }
g(7, ${argument})`;
      for (const setup of ['let q = 1\n', ''])
        expect(await run(setup + call, { q: 1, v: 1 })).toEqual([
          'Multiply', coefficient, 'x',
        ]);
    }
  );

  test('an undecided arm keeps the operation until selection', async () => {
    const body = 'function g(k) { let m = k; If(q>0, Simplify(m*x), 0) }\ng(7)';
    expect(await run(body)).toEqual([
      'If', ['Less', 0, 'q'], ['Simplify', ['Multiply', 7, 'x']], 0,
    ]);
    expect(await run(body.replace('If(', 'Which(').replace(', 0)', ', True, 0)'), 1))
      .toEqual(['Multiply', 7, 'x']);
    expect(await run(body.replace('Simplify(m*x)', 'Hold([m,evaluate(m)])'), 1))
      .toEqual(['Hold', ['List', 'm', 7]]);
  });

  // CE-5249
  // An assignment saves the values the arm needs. Direct forwarding
  // keeps the program binding live until the arm runs.
  test.each([
    ['e', 4],
    ['let r = e; r', 2],
  ] as const)('forwarding through %s preserves the caller', async (body, later) => {
    const setup = `let k = 2
function h(k, e) { ${body} }`;
    const call = 'h(9, If(q > 0, Simplify(k*x), 0))';
    expect(await run(`${setup}\nfunction g(k) { ${call} }\ng(7)`, 1))
      .toEqual(['Multiply', 7, 'x']);
    expect(await run(`let q = 1\n${setup}\n${call}`, { k: 4 }))
      .toEqual(['Multiply', 2, 'x']);
    expect(await run(`${setup}\n${call}`, { k: 4, q: 1 }))
      .toEqual(['Multiply', later, 'x']);
  });

  // Distribution must retain the names of both the arms and later guards.
  test.each([
    ['If(Q, [Simplify(k*x)], [0])', 'True'],
    ['Which(Q, [Simplify(k*x)], True, [0])', 'True'],
    ['Which(Q, [0], Simplify(k-8)>0, [1], True, [7x])', 'False'],
    ['If([True,False], xs, [0,Simplify(k*x)])', 'mask'],
    ['Which([True,False], xs, True, [0,Simplify(k*x)])', 'mask'],
  ] as const)('returning or forwarding %s keeps local reads', async (branch, guard) => {
    for (const body of [branch, `h(9, ${branch})`]) {
      const ce = new ComputeEngine();
      ce.declare('Q', 'boolean');
      ce.declare('xs', 'list<real>');
      const source = `let k = 9
function h(k,e) { e }
function g(a) { let k = a; ${body} }
g(7)`;
      const { value } = mode === 'async'
        ? await executeEpsilAsync(ce, source)
        : executeEpsil(ce, source);
      if (guard === 'mask') ce.assign('xs', ce.box(['List', 2, 4]));
      else {
        expect(value.operator).toBe('List');
        ce.assign('Q', guard === 'True' ? ce.True : ce.False);
      }
      const result =
        mode === 'async' ? await value.evaluateAsync() : value.evaluate();
      expect(result.json).toEqual([
        'List', ...(guard === 'mask' ? [2] : []), ['Multiply', 7, 'x'],
      ]);
    }
  });

  test.each([
    ['x+y, Rule(x, 3)', ['Add', 'y', 3]],
    ['x^2+y, Rule(y, 3)', 28],
    ['y, Rule(y, m)', 5],
  ])('match before reading unmatched names in %s', async (args, expected) => {
    const call = `let x = 9
let m = 1
function g(x) { let m = x; if q > 0 { ReplaceAll(${args}) } else { 0 } }
g(5)`;
    expect(await run('let q = 1\n' + call)).toEqual(expected);
    expect(await run(call, 1)).toEqual(expected);
  });

  // CE-5253
  test('a held argument reads its own bindings on demand', async () => {
    expect(await run(`let k = 2
hold function g(k, e) { e }
g(7, Simplify(k*x))`)).toEqual(['Multiply', 2, 'x']);
  });

  // CE-5255
  test('a rule calls the function of its creator', async () => {
    expect(await run(`function k(t) { t + 10 }
function g(k, r) { ReplaceAll(x, r) }
g(7, Rule(x, k(1)))`)).toBe(11);
  });

  test('a rule keeps the variable of an indefinite integral', async () => {
    const rule = 'Rule(q, Integrate(3*z,z))';
    const direct = await run(`ReplaceAll(q, ${rule})`);
    expect(direct).toEqual(['Multiply', ['Rational', 3, 2], ['Power', 'z', 2]]);
    expect(await run(`function g(z,r) { ReplaceAll(q,r) }
g(7, ${rule})`)).toEqual(direct);
  });

  test('a rule keeps its coefficient and skips an unmatched derivative', async () => {
    expect(await run(`let k = 2
function g(k,r) { ReplaceAll(q,r) }
g(7, Rule(q,D(k*x^2,x)))`)).toEqual(['Multiply', 4, 'x']);
    expect(await run(`let trace = 0
function tick() scope { trace += 1; 3 }
ReplaceAll(q, Rule(t,D(evaluate(tick())*x^2,x)))
trace`)).toBe(0);
  });

  // CE-5221, CE-5223
  test.each([
    ['simplify(D(a*x^2,x))', ['Multiply', 14, 'x']],
    ['simplify(D(a*evaluate(b)*x^2,x))', ['Multiply', 28, 'x']],
    ['polynomialDegree(f(x), x)', 1],
    ['resultant(f(x), x+1, x)', 7],
  ])('a delayed formula keeps its local reads in %s', async (expr, expected) => {
    const call = `let b = 2
function g(a, ${expr.startsWith('simplify') ? 'j' : 'x'}) { let f = z => z*a; if q > 0 { ${expr} } else { 0 } }
g(7, 3)`;
    expect(await run(call, 1)).toEqual(expected);
  });

  // CE-5407. Decide the branch before or after leaving g's scope.
  test.each([
    ['expand(D(m(1), x))', 8],
    ['[1, 2] |> map(x => D(m(1), x))', ['List', 8, 8]],
    ['[1, 2] |> map(x => x + limit(m(1), x, 2))', ['List', 17, 18]],
  ])('a delayed formula calls its local function in %s', async (expr, expected) => {
    const call = `function g(y) { let m = z => z*x*y; if q > 0 { ${expr} } else { 0 } }
g(8)`;
    expect(await run('let q = 1\n' + call)).toEqual(expected);
    expect(await run(call, 1)).toEqual(expected);
  });

  test('a delayed formula calls its function argument at the named variable', async () => {
    const call = `function g(f) { if q > 0 { [1, 2] |> map(x => D(f(x)*x, x)) } else { 0 } }
g(t => t + x)`;
    expect(await run('let q = 1\n' + call)).toEqual(['List', 4, 8]);
    expect(await run(call, 1)).toEqual(['List', 4, 8]);
  });

  test('renaming a loop index or parameter leaves the caller’s formula alone', async () => {
    for (const name of ['x', 'j']) {
      const body = `sum(p, (${name}, 1, 3)) + (${name} => p + ${name})(3)`;
      expect(await run(`g(p) = ${body}\ng(x^2) - (4*x^2 + 3)`)).toBe(0);
    }
  });

  test('a mathematical variable selects a name in the formula', async () => {
    for (const argument of ['x^2', 'saved']) {
      const call = `let saved = x^2\ng(p) = if q > 0 { limit(p, x, 3) } else { 0 }\ng(${argument})`;
      expect(await run('let q = 1\n' + call)).toBe(9);
      expect(await run(call, 1)).toBe(9);
      expect(await run(call, -1)).toBe(0);
    }
  });

  test('a request inside a derivative belongs to the derivative', async () => {
    const setup = `let a = 3
let x = 5
let h = Hold(D(evaluate(a)*x^2, x))
a = 4`;
    expect(await run(setup + '\nReleaseHold(h)')).toBe(40);
  });

  test('the caller makes one callback per call, including over an empty list', async () => {
    const setup = `let trace = 0
function make(k) scope { trace += 1; x => k*x }`;
    for (const source of ['[]', '[1]', '[1,2,3]']) {
      expect(await run(`${setup}
let a = map(make(2), ${source})
length(a)
trace`)).toBe(1);
    }
  });

  test('a factory runs in argument order and its result is reused', async () => {
    const setup = `let trace = 0
function source() scope { trace = trace*10 + 1; [1,2] }
function make(k) scope { trace = trace*10 + 2; x => x > k }`;
    expect(await run(`${setup}
let a = filter(source(), make(1))
(a, trace)`)).toEqual(['Tuple', ['List', 2], 12]);
    // An undecided callback leaves a symbolic filter over the computed source.
    expect(await run(`${setup}
let a = filter(source(), if q > 0 { x => x > 0 } else { x => x < 0 })
trace`)).toBe(1);
    expect(await run(`${setup}
let a = map(make(1), source())
(a, trace)`)).toEqual(['Tuple', ['List', 'False', 'True'], 21]);
  });

  test('a typed callback keeps its function during a map', async () => {
    expect(await run(`let f: (integer) scope -> integer = k => 10 * k
f = k => do { f = j => 100 * j
k }
listFrom(map(f, [1, 2, 3]))`)).toEqual(['List', 1, 2, 3]);
  });

  test('a callback supplied at runtime must fit even an empty map', async () => {
    for (const xs of [[], [1, 2]]) {
      for (const params of [0, 1, 2]) {
        const ce = new ComputeEngine();
        ce.declare('Factory', {
          signature: '() -> any',
          pure: false,
          evaluate: () => params === 0 ? ce.number(3) :
            ce.expr(['Function', 'x', ...['x', 'y'].slice(0, params)]),
        });
        const call = ce.expr(['Map', ['Factory'], ['List', ...xs]]);
        const options = { materialization: true };
        const result = mode === 'async'
          ? await call.evaluateAsync(options)
          : call.evaluate(options);
        if (params === 1) expect(result.json).toEqual(['List', ...xs]);
        else expect(result.isValid).toBe(false);
      }
    }
  });

  test('a bounded result runs once in order, even when passed directly', async () => {
    const setup = `let trace = 0
function record(k) scope { trace = 10*trace + k; k }
function read(xs) { xs[2] + xs[2] }
function make() scope { [record(k) for k in 1..3] }`;
    for (const use of ['(read(make()), trace)', 'let xs = make()\n(read(xs), trace)']) {
      expect(await run(`${setup}\n${use}`)).toEqual(['Tuple', 4, 123]);
    }
    expect(await run(`${setup}\nread(make())\nread(make())\ntrace`)).toBe(123123);
    expect(await run(`${setup}\nif False { read(make()) } else { 0 }\ntrace`)).toBe(0);
  });
});
