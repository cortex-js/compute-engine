import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

const options = { fallback: false, constantFold: false } as const;

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const run = (s: string) => {
    const result = executeEpsil(ce, s);
    expect(result.diagnostics.filter((d) => d.severity === 'error')).toEqual(
      []
    );
    return result.value;
  };
  run(source);
  return { ce, run };
}

describe('JavaScript calls through a known record field', () => {
  const ode = readFileSync('test/epsil/applications/ode-solvers.epsil', 'utf8');
  const source = ode.slice(
    ode.indexOf('type separable'),
    ode.indexOf('const oscillator')
  );

  test.each(['symplecticEuler', 'verlet'])(
    '%s on the harmonic oscillator',
    (name) => {
      const { ce, run } = program(source);
      const sys = run('separable("harmonic oscillator", q => -q)');
      const h = 0.1;
      const theta = Math.acos(1 - (h * h) / 2);
      for (const n of [0, 1, 200]) {
        const call = ce.function(name, [
          sys,
          ce.number('1.0'),
          ce.number('0.0'),
          ce.number(h),
          ce.number(n),
        ]);
        const expected = [...call.evaluate().each()].map((pair) =>
          pair.ops!.map((x) => x.re)
        );
        expect(expected).toHaveLength(n + 1);
        for (const constantFold of [false, true]) {
          const js = compile(call, { ...options, constantFold });
          expect(js.freeSymbols).toEqual([]);
          const path = js.run!() as number[][];
          expect(path).toHaveLength(n + 1);
          path.forEach(([q, p], i) => {
            expect(q).toBeCloseTo(expected[i][0], 12);
            expect(p).toBeCloseTo(expected[i][1], 12);
            // The step matrices have determinant one and trace 2 cos(theta).
            const s = Math.sin(i * theta) / Math.sin(theta);
            const verlet = name === 'verlet';
            expect(q).toBeCloseTo(
              Math.cos(i * theta) - (verlet ? 0 : ((h * h) / 2) * s),
              12
            );
            expect(p).toBeCloseTo(-h * s * (verlet ? 1 - (h * h) / 4 : 1), 12);
            if (!verlet) expect(q * q + p * p - h * q * p).toBeCloseTo(1, 12);
          });
        }
      }
    }
  );

  test('Verlet on the Kepler orbit preserves both vectors and angular momentum', () => {
    const { ce, run } = program(source);
    const system = run('separable("Kepler", q => -q / norm(q)^3)');
    const call = ce.function('verlet', [
      system,
      ce.expr(['List', 0.5, 0]),
      ce.expr(['List', 0, Math.sqrt(3)]),
      ce.number(Math.PI / 200),
      ce.number(400),
    ]);
    const expected = [...call.evaluate().each()].map((pair) =>
      pair.ops!.map((v) => [...v.each()].map((x) => x.re))
    );
    expect(expected).toHaveLength(401);
    for (const constantFold of [true, false]) {
      const code = compile(call, { ...options, constantFold });
      expect(code.freeSymbols).toEqual([]);
      const path = code.run!() as number[][][];
      expect(path).toHaveLength(401);
      expect(code.run!()).toEqual(path);
      path.forEach((state, i) => {
        expect(state).toHaveLength(2);
        const [[x, y], [u, v]] = state;
        expect(x * v - y * u).toBeCloseTo(Math.sqrt(3) / 2, 12);
        state.forEach((vector, j) => {
          expect(vector).toHaveLength(2);
          vector.forEach((a, k) => expect(a).toBeCloseTo(expected[i][j][k], 12));
        });
      });
    }
  });

  test('a mapped force and a growing time list retain earlier states', () => {
    const { ce, run } = program(source + `
function track(sys: separable, q0, p0, n: integer) {
  let q = q0
  let p = p0
  let a = sys.accel(q)
  let times = [0]
  let path = [(q, p)]
  for i in 1..n {
    p = p + a
    q = q + p
    a = sys.accel(q)
    times = [...times, i]
    path = [...path, (q, p)]
  }
  path
}
`);
    const args = [
      ce.expr(['List', 1, 2]),
      ce.expr(['List', 0, 0]),
      ce.number(2),
    ];
    const make = (body: string) => ce.function('track', [
      run(`separable("test", q => ${body})`), ...args,
    ]);
    const expected = [
      [[1, 2], [0, 0]],
      [[0, 0], [-1, -2]],
      [[-1, -2], [-1, -2]],
    ];
    const call = make('-q');
    expect([...call.evaluate().each()].map((pair) =>
      pair.ops!.map((v) => [...v.each()].map((x) => x.re))
    )).toEqual(expected);
    expect(compile(call, options).run!()).toEqual(expected);
    expect(() => compile(make('1..2'), options)).toThrow(/written whole/);
    expect(() => compile(make('("a", "b")'), options)).toThrow();
  });

  test.each([
    'q = [1, 2, 3]',
    'path = [([1], [2])]',
    'path = []',
  ])('a trajectory with an incompatible write declines: %s', (write) => {
    const { ce } = program(`
function change(q0, p0, n: integer) {
  let q = q0
  let p = p0
  let path = [(q, p)]
  for i in 1..n {
    path = [...path, (q, p)]
    ${write}
  }
  path
}`);
    const call = ce.expr(['change', ['List', 1, 2], ['List', 0, 0], 2]);
    expect(() => compile(call, options)).toThrow(/Could not compile/);
  });

  const model = `type model = record{name: string, force: function}
function model(name: string, force: function) { {name, force} }
function sample(m: model, x) { m.force(x) }
`;

  test('locate finds an event defined by a stored numeric constant', () => {
    const section = (start: string, end: string) =>
      ode.slice(ode.indexOf(start), ode.indexOf(end, ode.indexOf(start)));
    const { ce, run } = program(
      section('type direction', '/// How an integration') +
        section('function hermite', '/// Dense output:') +
        section('function locate', '/// The weighted RMS') +
        section('const betaS', 'sir(t, u)')
    );
    const event = run(
      'event("peak", (t, u) => u[1] - 1 / r0, true, falling())'
    );
    // Hermite interpolates u(t) = 1 - t exactly. It reaches 1/r0 at 2/3.
    const call = ce.function('locate', [
      event,
      ce.Zero,
      ce.box(['List', 1]),
      ce.box(['List', -1]),
      ce.One,
      ce.box(['List', 0]),
      ce.box(['List', -1]),
    ]);
    expect(call.evaluate().re).toBeCloseTo(2 / 3, 14);
    for (const constantFold of [false, true]) {
      const symbolDeps = new Set<string>();
      const js = compile(call, { ...options, constantFold, symbolDeps });
      expect(js.freeSymbols).toEqual([]);
      expect(js.run!()).toBeCloseTo(2 / 3, 14);
      expect(symbolDeps.has('r0')).toBe(true);
    }
  });

  test('the callback and its caller can bind the same name', () => {
    const { ce, run } = program(
      model + `const gain = 2
function scale(m: model, gain) { m.force(gain) }`
    );
    const spring = run('model("spring", q => -gain*q)');
    const call = ce.function('scale', [spring, ce.number(3)]);
    expect(call.evaluate().re).toBe(-6);
    expect(compile(call, options).run!()).toBe(-6);
  });

  function readGain(value: string) {
    const { ce, run } = program(model + `const gain = ${value}`);
    const spring = run('model("spring", q => (q, gain))');
    return compile(ce.function('sample', [spring, ce.One]), options);
  }

  test('a field can return a stored real alongside its argument', () => {
    expect(readGain('2').run!()).toEqual([1, 2]);
  });

  test.each(['unknownZ + 1', '1 / 0', '"text"', '2 + 3i'])(
    'a field reading %s without a stored finite real declines',
    (value) => {
      expect(() => readGain(value)).toThrow(/a function value/);
    }
  );

  test('the same record type and name can carry different functions', () => {
    const { ce, run } = program(
      model + `function twice(m: model, x) { (m.name, m.force(m.force(x))) }`
    );
    const a = run('model("spring", x => x+1)');
    const b = run('model("spring", x => 2*x)');
    const call = ce.function(
      'Tuple',
      [a, b, a].map((m) => ce.function('twice', [m, ce.number(3)]))
    );
    expect(compile(call, options).run!()).toEqual([
      ['spring', 5],
      ['spring', 12],
      ['spring', 5],
    ]);
  });

  test('a parameter named Pi is visible to arguments but hidden from the callback', () => {
    const { ce, run } = program(model + `
function one(m: model, Pi: real) { m.force(2) }
function many(m: model, Pi: real) { m.force([Pi, 2]) }`);
    const m = run('model("scale", x => Pi*x)');
    const one = ce.function('one', [m, ce.number(3)]);
    const many = ce.function('many', [m, ce.number(3)]);
    expect(one.evaluate().N().re).toBeCloseTo(2 * Math.PI, 13);
    expect(compile(one, options).run!()).toBeCloseTo(2 * Math.PI, 13);
    expect(compile(many, options).run!()).toEqual([3 * Math.PI, 2 * Math.PI]);
  });

  test('a callback parameter is not a real input for IsMissing', () => {
    const { ce, run } = program(
      model + 'function checkMissing(m: model, x: real) { m.force(sqrt(x)) }'
    );
    ce.declare('inputX', 'real');
    const m = run('model("test", x => if isMissing(x) { 1 } else { 2 })');
    const call = ce.function('checkMissing', [m, ce.symbol('inputX')]);
    expect(call.subs({ inputX: ce.number(-4) }).evaluate().re).toBe(2);
    expect(() => compile(call, options)).toThrow(/IsMissing.*real lane/);
  });

  test('arguments run once in order, including an unused argument', () => {
    const { ce, run } = program(
      model +
        `function order(m: model, x: integer) {
      let k = x
      let ans = m.force(do {k=k+1;k}, do {k=k+2;k})
      [ans,k]
    }`
    );
    for (const [literal, answer] of [
      ['(a,b) => 10*a+b', 46],
      ['(a,b) => a+a', 8],
    ] as const) {
      const call = ce.function('order', [
        run(`model("f", ${literal})`),
        ce.number(3),
      ]);
      expect(call.evaluate().json).toEqual(['List', answer, 6]);
      expect(compile(call, options).run!()).toEqual([answer, 6]);
    }
  });

  test('the record and its callback cannot escape', () => {
    const { ce, run } = program(
      model +
        `function identityModel(m: model) { m }
function fieldOnly(m: model) { m.force }
function leak(m: model) { (m.force(2), m) }
function relay(m: model) { sample(m, 3) }`
    );
    const m = run('model("spring", x => -x)');
    for (const name of ['identityModel', 'fieldOnly', 'leak'])
      expect(() => compile(ce.function(name, [m]), options)).toThrow();
    const call = ce.function('Tuple', [ce.function('sample', [m, ce.One]), m]);
    expect(() => compile(call, options)).toThrow();
    // A user function can pass the record on (CE-3496.4).
    const relay = ce.function('relay', [m]);
    expect(relay.evaluate().re).toBe(-3);
    expect(compile(relay, options).run!()).toBe(-3);
  });

  test('an annotated parameter compiles (CE-3496.4)', () => {
    const { ce, run } = program(model);
    const call = ce.function('sample', [
      run('model("spring", (x: real) => -x)'),
      ce.number(2.5),
    ]);
    expect(call.evaluate().re).toBe(-2.5);
    expect(compile(call, options).run!()).toBe(-2.5);
  });

  test('a mutable capture, a draw and a wrong arity decline', () => {
    const { ce, run } = program(model + 'let gain = 2');
    for (const f of [
      'x => gain*x',
      'x => random()',
      '(x,t) => -x',
    ]) {
      const call = ce.function('sample', [
        run(`model("spring", ${f})`),
        ce.One,
      ]);
      expect(() => compile(call, options)).toThrow();
    }
  });

  test('a typed record input leaves the callback unknown', () => {
    const { ce } = program(model);
    const call = ce.box([
      'Function',
      ['sample', 'm', 2],
      ['Typed', 'm', "'model'"],
    ]);
    expect(() => compile(call, options)).toThrow(/input.*model/);
  });

  test.each([{ to: 'glsl' }, { to: 'interval-js' }, { mode: 'bigint' }])(
    'other targets decline %j',
    (target) => {
      const { ce, run } = program(model);
      const call = ce.function('sample', [
        run('model("spring", x => -x)'),
        ce.One,
      ]);
      expect(() => compile(call, { ...options, ...target } as never)).toThrow();
    }
  );
});
