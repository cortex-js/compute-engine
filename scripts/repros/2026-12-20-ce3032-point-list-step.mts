// CE-3032, gy1wdjvm2a: `m(P) = P + s(P)·(1, 0.3n)` called at a list of points
// `p_0 = PointList(-6, n)`. The engine reads `s` and `m` with the stored types
// of the Tycho document. Compiled with `mode: "strict"`, the call declined
// with "the result of `m` is not a scalar".
// Run from the repository root:
//   npx tsx scripts/repros/2026-12-20-ce3032-point-list-step.mts
// WAITING while a line shows `declines`, or a value that differs from the
// interpreter's.
import { ComputeEngine } from '../../src/compute-engine';
import { compile } from '../../src/compute-engine/compilation/compile-expression';

const ce = new ComputeEngine();
ce.declare('T', 'real');
ce.assign('T', 3.14);
ce.assign('C', ce.box(['Tuple', ['Cos', 'T'], ['Sin', 'T']]));
ce.assign(
  'n',
  ce.box(['Add', -1, ['Multiply', ['Rational', 1, 10], ['Range', 0, 20]]])
);
const sResult = 'list<list<any> | number | tuple> | number | tuple';
ce.declare('s', `(P: collection<any> | tuple) -> ${sResult}`);
ce.assign(
  's',
  ce.box([
    'Function',
    [
      'Block',
      [
        'Typed',
        [
          'Add',
          [
            'Sqrt',
            [
              'Add',
              ['Power', ['Add', ['Negate', ['PointY', 'C']], ['PointY', 'P']], 2],
              ['Power', ['Add', ['Negate', ['PointX', 'C']], ['PointX', 'P']], 2],
            ],
          ],
          -0.8,
        ],
        `'${sResult}'`,
      ],
    ],
    ['Typed', 'P', "'collection<any> | tuple'"],
  ])
);
ce.declare(
  'm',
  '(P: collection<any> | tuple) -> list<any | list<any | list<any> | tuple> | tuple>'
);
ce.assign(
  'm',
  ce.box([
    'Function',
    [
      'Block',
      ['Add', 'P', ['Multiply', ['PointList', 1, ['Multiply', 0.3, 'n']], ['s', 'P']]],
    ],
    'P',
  ])
);
ce.assign('p_0', ce.box(['PointList', -6, 'n']));

for (const call of [['m', 'p_0'], ['m', ['m', 'p_0']]] as const) {
  const expr = ce.box(call as any);
  const r = compile(expr, {
    to: 'javascript',
    mode: 'strict',
    inputs: { n: 'list<nan | real | signed_infinity>' },
  } as any);
  const want = expr.evaluate().json;
  if (!r.success) {
    console.log(JSON.stringify(call), 'declines:', String(r.error));
    continue;
  }
  const got = (r as any).run({ n: (ce.box('n').evaluate().json as any[]).slice(1).map((x) => ce.box(x).re) });
  const wantPts = (want as any[]).slice(1).map((t: any) => t.slice(1).map((x: any) => ce.box(x).re));
  const same =
    got.length === wantPts.length &&
    got.every((p: number[], i: number) =>
      p.every((x, j) => Math.abs(x - wantPts[i][j]) < 1e-9)
    );
  console.log(JSON.stringify(call), 'compiles;', same ? 'equals the interpreter' : `DIFFERS: ${JSON.stringify(got.slice(0, 2))} vs ${JSON.stringify(wantPts.slice(0, 2))}`);
}
