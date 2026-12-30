import { ComputeEngine } from '../../src/compute-engine.js';
import { executeEpsil, executeEpsilAsync } from '../../src/epsil.js';

// SCOPING-MODEL.md, "The arguments of a call". Vary the spelling of a
// binding, the path a value takes and the time at which it is read.
describe.each(['sync', 'async'])('Names across calls (%s)', (mode) => {
  async function run(source: string, later?: number) {
    const ce = new ComputeEngine();
    const result =
      mode === 'async'
        ? await executeEpsilAsync(ce, source)
        : executeEpsil(ce, source);
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    if (later === undefined) return result.value.json;
    ce.assign('q', later);
    return (mode === 'async'
      ? await result.value.evaluateAsync()
      : result.value.evaluate()
    ).json;
  }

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
