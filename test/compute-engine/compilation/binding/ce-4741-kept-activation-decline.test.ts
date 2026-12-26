import { ComputeEngine, compile } from '../../../../src/compute-engine';
import type { Expression } from '../../../../src/compute-engine';
import { executeEpsil } from '../../../../src/epsil';

/** `w` is 7, and the values of the calls read a local `w` that is 5. */
function engine(): ComputeEngine {
  const ce = new ComputeEngine();
  ce.declare('q', 'real');
  executeEpsil(
    ce,
    `let w = 7
function view() { let w = 5; [1, 2] |> map(x => x*w) }
function fn() { let w = 5; x => x*w }`
  );
  return ce;
}

describe('CE-4741: compiled code does not read a kept local by its name', () => {
  const cases: [string, (ce: ComputeEngine) => Expression][] = [
    ['a collection', (ce) => ce.expr(['view']).evaluate()],
    [
      'the sum of a collection',
      (ce) =>
        ce.function('Multiply', [
          'q',
          ce.function('Sum', [ce.expr(['view']).evaluate()]),
        ]),
    ],
    [
      'the call of a function value',
      (ce) =>
        ce.function('Multiply', [
          'q',
          ce.function('Apply', [ce.expr(['fn']).evaluate(), 3]),
        ]),
    ],
  ];

  test.each(cases)('%s declines', (_, make) => {
    const ce = engine();
    expect(() => compile(make(ce), { fallback: false })).toThrow(/`w`/);
  });

  test('the fallback gives the value of the interpreter', () => {
    const ce = engine();
    const result = compile(cases[1][1](ce));
    expect(result.success).toBe(false);
    expect(result.run!({ q: 2 })).toBe(30);
  });

  // The input is the `w` of the caller, not the local of `view`.
  test.each([
    ['vars', { vars: { w: '_.w' } }],
    ['inputs', { inputs: { w: 'real' } }],
  ])('an input with the name of the local, in %s', (_, options) => {
    const ce = engine();
    const result = compile(cases[1][1](ce), options);
    expect(result.success).toBe(false);
    expect(result.run!({ q: 2, w: 9 })).toBe(30);
  });

  // The function binds a `w` too: it is not the one of the collection.
  test.each([
    ['first', false],
    ['last', true],
  ])('a collection %s, with a call of its function', (_, isLast) => {
    const ce = new ComputeEngine();
    ce.declare('q', 'real');
    executeEpsil(
      ce,
      'let w = 7\nlet mk = v => { let w = v; [1, 2] |> map(x => x*w) }'
    );
    const view = ce.expr(['mk', 5]).evaluate();
    const ops = [
      ce.function('Multiply', ['q', ce.function('Sum', [view])]),
      ce.function('Sum', [ce.expr(['mk', 'q'])]),
    ];
    if (isLast) ops.reverse();
    const run = compile(ce.function('List', ops)).run!;
    const value = run({ q: 2 });
    const list = Array.isArray(value)
      ? value
      : [...(value as unknown as Expression).each()].map((x) => x.re);
    expect(list).toEqual(isLast ? [6, 30] : [30, 6]);
  });

  test('a function value alone compiles with its own local', () => {
    const ce = engine();
    const result = compile(ce.expr(['fn']).evaluate(), { fallback: false });
    expect((result.run as unknown as (x: number) => number)(2)).toBe(10);
  });
});
