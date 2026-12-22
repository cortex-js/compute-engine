import { ComputeEngine } from '../../src/compute-engine.js';
import {
  compileEpsil,
  compileHostProgram,
} from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';
import type {
  HostArtifact,
  HostEnvironment,
  HostOptions,
  HostSite,
} from '../../src/epsil/machine-host.js';

function artifact(source: string, options?: HostOptions) {
  const result = compileHostProgram(source, options);
  if (result.kind !== 'compiled') throw Error(result.message);
  return result.program;
}
function link(program: HostArtifact, env: HostEnvironment = {}) {
  const linked = program.link(env);
  if (linked.kind !== 'linked') throw Error(linked.message);
  return linked.run;
}
function real(value: number) {
  return { type: 'real' as const, value };
}
function reference(source: string) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const lines: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void lines.push(line),
      readLine: () => undefined,
    },
  };
  return { lines, ...executeEpsil(ce, source, { mode: 'interpret' }) };
}

describe('Private structured host execution', () => {
  test.each(['i', 'StandardGravity', 'EmptySet', '{}'])(
    'declines a non-scalar host result before printing (%s)',
    (source) => {
      expect(compileHostProgram('print(1)\n' + source).kind).toBe('declined');
    }
  );

  test.each([
    'let x=i', 'let x=nothing', 'let x={}', 'let x=print(2)',
    'let x:real', 'let x=if false {1}', 'function f(n){if n>1 {n}}\nlet x=f(1)',
    'function f(n){n}\nlet x=f(if false {1})',
    'function f(n){n}\nlet x=f()',
  ])('checks publication before entry for %s', (source) => {
    const unit = compileHostProgram('print(1)\n' + source, { policy: 'prelude' });
    expect(unit.kind).toBe('declined');
  });

  test('standalone imaginary values are independent across activations', () => {
    const unit = compileEpsil('i', { structured: true });
    if (unit.kind !== 'compiled') throw Error(unit.message);
    const entry = unit.program.link();
    const first = entry.run();
    expect(first).toMatchObject({ re: 0, im: 1 });
    expect(entry.run()).not.toBe(first);
  });

  test.each([
    ['max', {}],
    ['min\n42', { statements: true }],
    ['let x=max\n42', { policy: 'prelude' }],
  ] as const)('declines a bare service before the first print in %s', (body, options) => {
    expect(compileHostProgram('print(1)\n' + body, options)).toMatchObject({
      kind: 'declined',
      message: 'A runtime function cannot escape the activation.',
    });
  });

  test('statement values and the final assignment result match interpretation', () => {
    const source = 'let total = 1\ntotal = 4';
    const expected: number[] = [];
    const ce = new ComputeEngine({ precision: 'machine' });
    const result = executeEpsil(ce, source, {
      mode: 'interpret',
      onStatement: ({ value }) => void expected.push(value.re),
    });
    expect(result.value.json).toBe('Nothing');
    expect(expected).toEqual([1, 4]);
    const seen: unknown[] = [];
    const run = link(artifact(source, { statements: true }), {
      statement: (_, value) => void seen.push(value),
    });
    expect(run()).toMatchObject({ kind: 'completed', value: null });
    expect(seen).toEqual(expected);
  });

  test('one artifact, independent environments and fresh captured locations', () => {
    const source = `let total = 0
function inc(k: number) scope { total = total + k }
inc(gain)
inc(7)
total`;
    const program = artifact(source, { inputs: { gain: 'real' } });
    expect(Object.isFrozen(program)).toBe(true);
    const inputs = { gain: real(5) };
    const a = link(program, { inputs });
    const b = link(program, { inputs: { gain: real(1) } });
    expect(a()).toMatchObject({ kind: 'completed', value: 12 });
    expect(reference(source.replace('inc(gain)', 'inc(5)')).value.re).toBe(12);
    expect(b()).toMatchObject({ kind: 'completed', value: 8 });
    inputs.gain.value = 3;
    expect(a()).toEqual({ kind: 'completed', value: 10, diagnostics: [] });
    expect(b()).toMatchObject({ value: 8 });
  });

  test('link checks both the identity and the representation before a print', () => {
    const program = artifact('print(gain)\ngain', { inputs: { gain: 'real' } });
    const inputs = { gain: real(2) };
    const log = jest.fn(() => {
      inputs.gain.value = 9;
    });
    expect(program.link({ inputs }).kind).toBe('link-failure');
    expect(program.link({ log }).kind).toBe('link-failure');
    const env = { log, inputs };
    const run = link(program, env);
    expect(run()).toMatchObject({ value: 2 });
    expect(run()).toMatchObject({ value: 9 });
    inputs.gain.value = Infinity;
    expect(run().kind).toBe('link-failure');
    inputs.gain = real(3);
    expect(run().kind).toBe('link-failure');
    const next = link(program, env);
    env.log = jest.fn();
    expect(next().kind).toBe('link-failure');
    expect(log).toHaveBeenCalledTimes(2);
  });

  test('untaken and repeated sites, writes and source-ordered identities', () => {
    const source = `if false { print(99) }
let total = 0
for k in 1..3 { total += k
print(total) }
total`;
    const program = artifact(source, { statements: true, writes: true });
    const quiet = artifact(source);
    expect(quiet.sites).toEqual(program.sites);
    expect(quiet.code).not.toMatch(/H\.(write|tick|end|enter)/);
    const lines: string[] = [];
    const seen: HostSite[] = [];
    const writes: unknown[] = [];
    const results: unknown[] = [];
    const complete = jest.fn();
    const run = link(program, {
      log(site, line) {
        lines.push(line);
        seen.push(site);
      },
      write(site, v) {
        writes.push([site.binding, v]);
      },
      statement(site, v) {
        results.push([site.statement, v]);
      },
      complete,
    });
    expect(run()).toMatchObject({ value: 6 });
    expect(lines).toEqual(reference(source).lines);
    expect(lines).toEqual(['1', '3', '6']);
    expect(new Set(seen).size).toBe(1);
    expect(source.slice(...seen[0].range)).toBe('print(total)');
    expect(program.sites.filter((s) => s.role === 'print')).toHaveLength(2);
    const id = program.sites.find((s) => s.name === 'total')!.binding;
    expect(writes).toEqual([0, 1, 3, 6].map((n) => [id, n]));
    expect(results.at(-1)).toEqual([3, 6]);
    expect(complete).toHaveBeenCalledWith(6);
  });

  test('the same name in two scopes has two write identities', () => {
    const ids = new Set<number | undefined>();
    const run = link(
      artifact('let a=2\nfunction f(k){let a=k+1\na}\nf(5)+a', {
        writes: true,
      }),
      {
        write(site) {
          ids.add(site.binding);
        },
      }
    );
    expect(run()).toMatchObject({ value: 8 });
    expect(ids.size).toBe(2);
  });

  // The nonfinal and final fixtures in scripts/epsil-notebook-trial.mts.
  test('script continues after a diagnostic, prelude rejects its snapshot', () => {
    const source = 'print(2)\nRuntimeError("bad")\nprint(7)\n3';
    const expected = reference(source);
    const log = jest.fn();
    const diagnostic = jest.fn();
    const env = { log, diagnostic };
    const result = link(artifact(source), env)();
    expect(result).toMatchObject({
      kind: 'completed',
      value: expected.value.re,
      diagnostics: [
        { message: 'bad', site: { range: expected.diagnostics[0].range } },
      ],
    });
    expect(log.mock.calls.map((c) => c[1])).toEqual(expected.lines);
    expect(diagnostic).toHaveBeenCalledTimes(1);
    log.mockClear();
    const failed = link(artifact(source, { policy: 'prelude' }), env)();
    expect(failed.kind).toBe('diagnostic');
    expect(failed).not.toHaveProperty('snapshot');
    expect(log).toHaveBeenCalledTimes(1);
    expect(link(artifact('RuntimeError("bad")'))()).toMatchObject({
      kind: 'completed',
      value: new Error('bad'),
      finalError: { message: 'bad', site: { range: [0, 19] } },
      diagnostics: [],
    });
  });

  test('a delivered effect is never retried on cancellation or throw', () => {
    const controller = new AbortController();
    const program = artifact('print(1)\nprint(2)', {
      limits: { cancellation: true },
    });
    const log = jest.fn(() => controller.abort());
    const complete = jest.fn();
    const run = link(program, { log, signal: controller.signal, complete });
    expect(run()).toMatchObject({ kind: 'cancelled', site: { range: [0, 8] } });
    expect(run().kind).toBe('cancelled');
    expect(log).toHaveBeenCalledTimes(1);
    expect(complete).not.toHaveBeenCalled();
    const cause = new Error('sink');
    const broken = jest.fn(() => {
      throw cause;
    });
    expect(
      link(program, { log: broken, signal: new AbortController().signal })()
    ).toMatchObject({ kind: 'exception', cause, site: { range: [0, 8] } });
    expect(broken).toHaveBeenCalledTimes(1);
  });

  test('iteration allowance resets at each top-level statement', () => {
    const source = 'let k=0\nfor i in 1..3 { k+=i }\nfor i in 1..3 { k+=i }\nk';
    expect(
      link(artifact(source, { limits: { iterations: 3 } }))()
    ).toMatchObject({ value: 12 });
    const log = jest.fn();
    const run = link(
      artifact(source + '\nfor i in 1..4 { k+=i }\nprint(0)', {
        limits: { iterations: 3 },
      }),
      { log }
    );
    expect(run()).toMatchObject({
      kind: 'exhausted',
      limit: 'iterations',
      site: { statement: 4 },
    });
    expect(log).not.toHaveBeenCalled();
  });

  test.each([
    ['iterations', 'while true { print(1) }', 2],
    [
      'iterations',
      'function f(x: real) {let t=0\nfor k in 1..10 {t+=x*k+1}\nt}\nf(2)',
      9,
    ],
    ['recursion', 'function f(x: real){if x<=1 {1} else {x*f(x-1)}}\nf(10)', 4],
    ['timeMs', '1+2', 0],
    ['elements', 'let k=0\nfor i in 1..1000000000 { k+=i }\nk', 5],
  ] as const)('enforces %s on %s', (limit, source, n) => {
    const run = link(artifact(source, { limits: { [limit]: n } }), {
      log: () => {},
    });
    expect(run()).toMatchObject({ kind: 'exhausted', limit });
  });

  test('pure slices charge the calling statement for every invocation', () => {
    const source =
      'function f(x: real){let t=0\nfor k in 1..10 {t+=x*k+1}\nt}\nf(2)+f(2)';
    const make = (iterations: number) =>
      artifact(source, { limits: { iterations } });
    expect(make(20).code).toContain('H.charge(');
    expect(link(make(20))()).toMatchObject({ kind: 'completed', value: 240 });
    const quiet = make(19);
    const exhausted = link(quiet)();
    expect(exhausted).toMatchObject({
      kind: 'exhausted',
      limit: 'iterations',
    });
    const observed = artifact(source, {
      writes: true,
      limits: { iterations: 19 },
    });
    expect(observed.code).not.toContain('H.charge(');
    const write = jest.fn();
    expect(observed.sites).toEqual(quiet.sites);
    expect(link(observed, { write })()).toEqual(exhausted);
    expect(write).toHaveBeenCalledTimes(21);
  });

  test('invalid, unsupported and protected programs never enter', () => {
    expect(compileHostProgram('let a: real = "text"').kind).toBe('invalid');
    expect(
      compileHostProgram('print(1)\npermutations(10)', {
        limits: { iterations: 1 },
      }).kind
    ).toBe('declined');
    expect(
      compileHostProgram('print(1)', { limits: { iterations: -1 } }).kind
    ).toBe('declined');
    expect(compileHostProgram('function f(x){x}\nf').kind).toBe('declined');
    expect(compileEpsil('RuntimeError("bad")', { structured: true }).kind).toBe(
      'declined'
    );
  });

  test('a machine link survives intervening exact interpretation', () => {
    const run = link(artifact('1/3'));
    expect(run()).toMatchObject({ value: 1 / 3 });
    expect(reference('1/3').value.json).toEqual(['Rational', 1, 3]);
    expect(run()).toMatchObject({ value: 1 / 3 });
  });

  test('check every list write before a shorter replacement', () => {
    const source = 'let L1 = [1, 2, 3, 4, 5, 6]\nL1 = [1]';
    const limited = (elements: number) =>
      link(artifact(source, { policy: 'prelude', limits: { elements } }))();
    expect(limited(5)).toMatchObject({
      kind: 'exhausted',
      limit: 'elements',
      site: { range: [0, 27] },
    });
    expect(limited(6)).toMatchObject({
      kind: 'completed',
      snapshot: { values: { L1: [1] } },
    });
    expect(
      compileHostProgram(source + '\nL1+1', { policy: 'prelude' }).kind
    ).toBe('declined');
  });

  // Plot capture and forward-helper fixtures from scripts/epsil-prelude-trial.mts.
  test.each([
    [
      'let s1 = 0.5\nfunction f(k) { s1 * k }\nlet r1 = f(4)',
      'r1',
      2,
      'f',
      3.5,
    ],
    [
      'let a1 = g(2)\nfunction g(n) { h(n) + 1 }\nfunction h(n) { n * 2 }',
      'a1',
      5,
      'g',
      15,
    ],
  ] as const)(
    'replay values and definitions on independent engines: %s',
    (source, name, value, fn, answer) => {
      const run = link(artifact(source, { policy: 'prelude' }));
      for (let i = 0; i < 2; i++) {
        const result = run();
        if (result.kind !== 'completed' || !result.snapshot)
          throw Error(result.kind);
        expect(result.snapshot.values[name]).toBe(value);
        const ce = new ComputeEngine();
        ce.jit = 'off';
        for (const [key, v] of Object.entries(result.snapshot.values)) {
          if (typeof v !== 'number') throw Error(key);
          ce.declare(key, { value: v });
        }
        for (const definition of result.snapshot.functions)
          ce.box(definition).evaluate();
        expect(ce.box([fn, 7]).evaluate().re).toBe(answer);
        result.snapshot.functions.length = 0;
      }
    }
  );

  test('only a loop domain can use a range under the element cap', () => {
    const limits = { elements: 2 };
    expect(compileHostProgram('2 in 1..3', { limits }).kind).toBe('declined');
    const run = link(
      artifact('let s=0\nfor k in 1..3 { s+=k }\ns', { limits })
    );
    expect(run()).toMatchObject({ kind: 'exhausted', limit: 'elements' });
  });

  test('an inherited execution limit is read once for all runs', () => {
    let reads = 0;
    class Limits {
      get iterations() {
        reads++;
        return 2;
      }
    }
    const run = link(
      artifact('let s=0\nfor k in 1..3 { s+=k }\ns', { limits: new Limits() })
    );
    for (let i = 0; i < 2; i++)
      expect(run()).toMatchObject({ kind: 'exhausted', limit: 'iterations' });
    expect(reads).toBe(1);
  });

  test('only known execution limits can be explicitly undefined', () => {
    const limits = { iterations: undefined, cancellation: undefined };
    expect(link(artifact('2', { limits }))()).toMatchObject({ value: 2 });
    const unknown = { ...limits, timeout: undefined };
    expect(compileHostProgram('2', { limits: unknown }).kind).toBe('declined');
  });

  test('a documented helper keeps its description on prelude replay', () => {
    const source = '/// Doubles a number.\nfunction twice(x) { 2*x }\ntwice(3)';
    const result = link(artifact(source, { policy: 'prelude' }))();
    if (result.kind !== 'completed' || !result.snapshot)
      throw Error(result.kind);
    expect(result.value).toBe(6);
    const ce = new ComputeEngine();
    ce.box(result.snapshot.functions[0]).evaluate();
    expect(ce.lookupDefinition('twice')).toMatchObject({
      operator: { description: 'Doubles a number.' },
    });
  });
});
