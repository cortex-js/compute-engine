import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const setup = executeEpsil(ce, source);
  expect(setup.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  const fn = ce.expr([
    'Function',
    ['consume', 'idx'],
    ['Typed', 'idx', "'integer'"],
  ]);
  return { ce, fn };
}

function compare(source: string, inputs: number[]) {
  const { ce, fn } = program(source);
  for (const constantFold of [true, false]) {
    const code = compile(fn, { fallback: false, constantFold });
    for (const n of inputs) {
      const ref = ce.expr(['consume', n]).evaluate().N().re;
      expect(code.run!(n)).toBeCloseTo(ref, 12);
    }
  }
}

const store = `function consume(n: integer) {
  let (key, vertex) = entry(n)
  let prev = arrayFrom([0], "integer<0..1000>")
  prev[1] = vertex
  prev[1] + key
}`;

test('an integer component survives widening and completed calls', () => {
  compare(`function item(n: integer) -> tuple<number, integer> {
    let top = (0.5, n)
    top
  }
  function entry(n: integer) { item(n) }
  ${store}`, [1, 12, 3]);
});

test('mixed numeric tuples remain points for indexing, dot and norm', () => {
  compare(`function entry(n: integer) { (0.5, n) }
  function consume(n: integer) {
    let p = entry(n)
    p[n] + dot(p, p) + norm(p)
  }`, [1, 2]);
});

test('a fraction in any possible result declines an integer store', () => {
  for (const body of [
    '(n, 0.5)',
    'let p = (0.5, n); p = (0.5, 1.5); p',
    'let p = (0.5, n); if n > 1 { p = (0.5, 1.5) }; p',
    'let p = (0.5, n); for i in 1..n { p = (0.5, 1.5) }; p',
    'if n > 1 { (0.5, n) } else { (0.5, 1.5) }',
  ]) {
    const { fn } = program(`function entry(n: integer) { ${body} }\n${store}`);
    expect(() => compile(fn, { fallback: false })).toThrow(
      /a store of a value of type `real`/
    );
  }
});

test('a returned tuple of lists carries each field length separately', () => {
  compare(`function paths(n: integer) -> tuple<list<number>, list<integer>> {
    (repeat(0.5, n), repeat(2, n + 1))
  }
  function consume(n: integer) {
    let (dist, prev) = paths(n)
    length(dist) + 10 * length(prev) + prev[1]
  }`, [0, 4, 2]);
});

test('a positional list, dictionary or tuple of the wrong arity declines', () => {
  for (const body of ['[n, "x"]', '{a: n, b: "x"}', '(n, "x", n)']) {
    const { fn } = program(`function entry(n: integer) { ${body} }
    function consume(n: integer) {
      let (x, y) = entry(n)
      x
    }`);
    expect(() => compile(fn, { fallback: false })).toThrow(
      /a pattern of 2 names/
    );
  }
});
