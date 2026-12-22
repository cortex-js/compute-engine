import {
  compileHostProgram,
  ComputeEngine,
  executeEpsil,
  type HostProgramEnvironment,
  type HostProgramOptions,
} from '../../src/epsil.js';

function compile(source: string, options?: HostProgramOptions) {
  const unit = compileHostProgram(source, options);
  if (unit.kind !== 'compiled') throw Error(unit.message);
  return unit.program;
}

function entry(source: string, options?: HostProgramOptions) {
  const linked = compile(source, options).link();
  if (linked.kind !== 'linked') throw Error(linked.message);
  return linked.run;
}

describe('Experimental scalar scripts via /epsil', () => {
  test('fresh state, stable input locations and final source range', () => {
    const source = 'let a=0\nfunction inc(x:real) scope {a+=x}\ninc(gain)\na+1';
    const program = compile(source, { inputs: { gain: 'real' } });
    expect(program).not.toHaveProperty('code');
    expect(program.inputs).toEqual(['gain']);
    expect(source.slice(...program.valueRange)).toBe('a+1');
    expect(program.sites).toContainEqual(expect.objectContaining({
      role: 'statement', statement: 3, range: program.valueRange,
    }));
    expect(program.link().kind).toBe('link-failure');
    const inputs = { gain: { type: 'real' as const, value: 2 } };
    const link = program.link({ inputs });
    if (link.kind !== 'linked') throw Error(link.message);
    expect(link.run()).toEqual({ kind: 'completed', value: 3 });
    inputs.gain.value = 5;
    expect(link.run()).toEqual({ kind: 'completed', value: 6 });
    inputs.gain.value = Infinity;
    expect(link.run().kind).toBe('link-failure');
    inputs.gain = { type: 'real', value: 3 };
    expect(link.run().kind).toBe('link-failure');
  });

  test.each([
    '1/3',
    'let a=1\nfor k in 1..3 {a+=k}\na',
    'let n=0\nwhile n<5 {n+=1}\nn',
    'function f(x){if x<0 {1} else {x}}\nf(-1)',
    'let x=2\nx>0',
    'let x=1\nx+=1',
  ])('matches machine interpretation twice for %s', (source) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const { value, diagnostics } = executeEpsil(ce, source, { mode: 'interpret' });
    expect(diagnostics).toEqual([]);
    const expected = value.json === 'True' ? true : value.re;
    const run = entry(source, { limits: { iterations: 5, recursion: 2 } });
    for (let i = 0; i < 2; i++)
      expect(run()).toEqual({ kind: 'completed', value: expected });
  });

  test.each([
    'print(1)\n42',
    'if false {print(1)}\n42',
    'RuntimeError("bad")\n42',
    'RuntimeError("bad")',
    'function f(x){print(x)\nx}\nf(1)',
    'let x=2',
    'let x=2\nx=4',
    'if false {1}',
    '(if false {1})+2',
    'function f(x){x}\nf(if false {1})',
    'f(x)="abc"\nf(1)',
    'function f(x){x}\nf',
    'max', 'i', 'nothing', 'missing', '{}', '[1,2]', '1..3',
    'random()', '2 in 1..3',
  ])('refuses unsupported source before linking %s', (source) => {
    expect(compileHostProgram(source).kind).toBe('declined');
  });

  test('keeps diagnostics and refuses unsupported host controls', () => {
    const warning = 'function f(n:integer) -> integer {let unused=n*2\nn+1}\nf(3)';
    const result = compileHostProgram(warning);
    if (result.kind !== 'declined') throw Error(result.kind);
    expect(warning.slice(...result.range)).toBe('unused');
    expect(result.message).toContain('unused');
    expect(compileHostProgram('let x:real="bad"\nx').kind).toBe('invalid');
    expect(compileHostProgram('gain=1\ngain', {
      inputs: { gain: 'real' },
    }).kind).toBe('declined');
    const options = { policy: 'prelude', limits: { iterations: 1 } };
    expect(compileHostProgram('42', options).kind).toBe('declined');
    const complete = jest.fn();
    const env = { complete } as HostProgramEnvironment;
    expect(compile('42').link(env).kind).toBe('link-failure');
    expect(complete).not.toHaveBeenCalled();
  });

  test('keeps exceptional binary64 values', () => {
    expect(entry('1/0')()).toEqual({ kind: 'completed', value: Infinity });
    expect(entry('sqrt(-1)')()).toEqual({ kind: 'completed', value: NaN });
  });

  test.each([
    ['iterations', 'function f(x:real){let t=0\nfor i in 1..4 {t+=x*i+1}\nt}\nf(2)', 3],
    ['elements', 'let a=0\nfor k in 1..20 {a+=k}\na', 5],
    ['recursion', 'function f(x:real){if x<=1 {1} else {x*f(x-1)}}\nf(10)', 3],
    ['timeMs', '1+2', 0],
  ] as const)('reports %s as a terminal outcome', (limit, source, n) => {
    const run = entry(source, { limits: { [limit]: n } });
    expect(run()).toMatchObject({ kind: 'exhausted', limit, site: { range: expect.any(Array) } });
  });

  test('polls a synchronous deadline getter inside a running loop', () => {
    const program = compile('let n=0\nwhile n<100 {n+=1}\nn', {
      limits: { cancellation: true },
    });
    let now = 0;
    let deadline = 8;
    const link = program.link({
      signal: {
        get aborted() {
          return ++now >= deadline;
        },
      },
    });
    if (link.kind !== 'linked') throw Error(link.message);
    expect(link.run()).toMatchObject({ kind: 'cancelled', site: { role: 'loop' } });
    deadline = Infinity;
    expect(link.run()).toEqual({ kind: 'completed', value: 100 });
  });

  test('cancellation requires a signal and never retries', () => {
    const program = compile('42', { limits: { cancellation: true } });
    expect(program.link().kind).toBe('link-failure');
    const controller = new AbortController();
    const link = program.link({ signal: controller.signal });
    if (link.kind !== 'linked') throw Error(link.message);
    controller.abort();
    expect(link.run()).toMatchObject({ kind: 'cancelled', site: { statement: 0 } });
  });
});
