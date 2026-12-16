/**
 * CE-2716: a user function whose declared result settles no IR type
 * (`-> tuple`, `-> collection`) compiles with the static type of its body
 * when that type is narrower, as with no declared result
 * (`bodyResult()` of `lower-functions.ts`). A declared result that settles
 * an IR type (`-> real`) keeps it.
 *
 * Each program is compiled and run, and its value is compared with the
 * interpreter's.
 */

import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

function run(
  program: string,
  x = 3
): { compiled?: unknown; error?: string; expected: unknown } {
  const ce = new ComputeEngine();
  const diags = executeEpsil(ce, program).diagnostics.filter(
    (d) => d.severity === 'error'
  );
  if (diags.length > 0) throw new Error(diags.map((d) => d.message).join('; '));
  const expected = ce.expr(['g', x]).evaluate().json;
  try {
    const r = compile(ce.box(['Function', ['g', 'x'], 'x']), {
      to: 'javascript',
      fallback: false,
    } as any) as any;
    return { compiled: r.run(x), expected };
  } catch (e) {
    return { error: (e as Error).message.split('\n')[0], expected };
  }
}

describe('CE-2716: a body narrower than the declared result', () => {
  test('a helper declared `-> tuple` destructured by its caller', () => {
    // The witness: the pixel function of a heatmap calls such a helper.
    expect(
      run(`function f(t: real) -> tuple { (t, 2 * t, 3 * t) }
function g(x: real) -> real {
  let (a, b, c) = f(x)
  a + b + c
}`)
    ).toEqual({ compiled: 18, expected: 18 });
  });

  test('a body that is a block, of result `-> tuple`', () => {
    expect(
      run(`function f(t: real) -> tuple {
  let u = t + 1
  (u, 2 * u)
}
function g(x: real) -> real {
  let (a, b) = f(x)
  a * b
}`)
    ).toEqual({ compiled: 32, expected: 32 });
  });

  test('a list body, of result `-> collection`', () => {
    const r = run(`function f(t: real) -> collection { [t, 2 * t] }
function g(x: real) -> real { f(x)[2] }`);
    expect(r).toEqual({ compiled: 6, expected: 6 });
  });

  test('a tensor result whose body proves a vector (neyret/37c316659d)', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('G', '(real) -> tensor');
    const scale = ['Add', 1, ['Power', 't', 2]];
    ce.assign(
      'G',
      ce.box(['Function', ['Divide', ['List', 't', 1], scale], 't'] as never)
    );
    const e = ce.box(['G', 'x']);
    const compiled = compile(e, { fallback: false, mode: 'strict' });
    for (const x of [0, 1, 2]) {
      const actual = compiled.run!({ x } as never);
      expect(['List', ...(actual as number[])]).toEqual(e.subs({ x }).N().json);
    }
  });

  test('a tensor result whose body does not prove a flat list declines', () => {
    const ce = new ComputeEngine();
    ce.declare('x', 'real');
    ce.declare('G', '(real) -> tensor');
    ce.assign('G', ce.box(['Function', 't', 't']));
    expect(() => compile(ce.box(['G', 'x']), { fallback: false })).toThrow(
      /a body of `G` that is not `tensor`/
    );
  });

  test('a declared `-> real` in the bigint mode: the body decides (CE-2726)', () => {
    // The `bigint` mode computes no real value: a declared `-> real` states
    // no lane there, and an integer body gives a `bigint`, as with no
    // declared result. A body that is a block whose local widens to
    // `number` too.
    const lane = (result: string, body = 't + 1') => {
      const ce = new ComputeEngine();
      executeEpsil(
        ce,
        `function f(t: integer)${result} { ${body} }
function g(x: integer) -> integer { f(x) }`
      );
      try {
        const r = compile(
          ce.box(['Function', ['g', 'x'], ['Typed', 'x', "'integer'"]]),
          { to: 'javascript', fallback: false, mode: 'bigint' } as any
        ) as any;
        return r.run(3n);
      } catch (e) {
        return (e as Error).message.split('\n')[0];
      }
    };
    expect(lane(' -> real')).toBe(4n);
    expect(lane('')).toBe(4n);
    // A constrained result keeps its declaration: the interpreter refuses
    // a value outside it.
    expect(lane(' -> real<0..5>')).toMatch(/the bigint mode computes integers/);
    const block = `
  let u = t * 2
  u + 1
`;
    expect(lane(' -> real', block)).toBe(7n);
    expect(lane('', block)).toBe(7n);
  });

  test('a body of another type than the declared result still declines', () => {
    const r =
      run(`function f(t: real) -> tuple { if t > 0 { (t, 1) } else { (1, 2, 3) } }
function g(x: real) -> real {
  let (a, b) = f(x)
  a + b
}`);
    expect(r.expected).toBe(4);
    expect(r.error).toMatch(/Could not compile/);
  });
});

describe('inferred numeric types at JavaScript calls', () => {
  function engine(source: string) {
    const ce = new ComputeEngine();
    ce.jit = 'off';
    expect(executeEpsil(ce, source).diagnostics).toEqual([]);
    return ce;
  }

  const degree = `type alias poly = list<number>
degree(p: poly) = length(p)-1
shift(k: integer) = k+1`;

  test('CE-3264: the difference of two inferred degrees is an integer', () => {
    const ce = engine(`${degree}
function ff(p: poly, q: poly) {
  let r = p
  while degree(r) > degree(q) { r = q }
  shift(degree(r)-degree(q))
}`);
    ce.declare('P', 'list<number>');
    const f = compile(ce.box(['ff', 'P', ['List', 1]]), { fallback: false });
    for (const P of [[], [1], [1,2]])
      expect(f.run!({ P })).toBe(
        ce.box(['ff', ['List', ...P], ['List', 1]]).evaluate().re
      );
  });

  test('CE-3264: a real arm prevents an integer result even when untaken', () => {
    const ce = engine(`${degree}
maybe(p: poly) = if length(p)>0 { degree(p) } else { 0.5 }
function ff(p: poly) { shift(maybe(p)) }`);
    ce.declare('P', 'list<number>');
    expect(() => compile(ce.box(['ff', 'P']), { fallback: false }))
      .toThrow(/an argument of `shift` that is not `integer`/);
  });

  const scale = `type alias poly = list<number>
function trim(p: poly) -> list<number> { p }
scale(p: poly, c) = trim(p*c)`;

  test.each(['2', 'n/2', '[n,n+1]'])(
    'CE-3266: specialize scale for %s and a whole list in either order',
    (factor) => {
      const a = `scale([1,2],${factor})`;
      const b = 'scale([1,2],[n+1,n])';
      for (const [first, second] of [[a, b], [b, a]]) {
        const ce = engine(`${scale}
function ff(n: integer) { ${first}[1] + ${second}[2] }`);
        ce.declare('N', 'integer');
        const f = compile(ce.box(['ff', 'N']), { fallback: false });
        for (const N of [1, 4])
          expect(f.run!({ N })).toBe(ce.box(['ff', N]).evaluate().re);
      }
    }
  );

  test('CE-3266: a named call and Apply bind the same scalar or list', () => {
    const ce = engine(scale);
    for (const factor of [2, ['List', 3, 4]]) {
      const literal = [
        'Function',
        ['trim', ['Multiply', 'p', 'c']],
        ['Typed', 'p', "'list<number>'"],
        'c',
      ];
      for (const head of ['scale', literal]) {
        const call = ce.box(['Apply', head, ['List', 1, 2], factor] as never);
        expect(compile(call, { fallback: false }).run!({})).toEqual(
          [...call.evaluate().each()].map((x) => x.re)
        );
      }
    }
  });

  test('CE-3266: an explicit scalar parameter still rejects a list', () => {
    const ce = engine(scale.replace('p: poly, c)', 'p: poly, c: integer)'));
    const call = ce.box(['scale', ['List', 1, 2], ['List', 3, 4]]);
    expect(() => compile(call, { fallback: false })).toThrow(/static type error/);
  });

  test('CE-3266: a list remains whole when its length differs', () => {
    const ce = engine(scale);
    expect(() =>
      compile(ce.box(['scale', ['List', 1, 2], ['List', 3, 4, 5]]), {
        fallback: false,
      })
    ).toThrow(/different lengths/);
  });
});
