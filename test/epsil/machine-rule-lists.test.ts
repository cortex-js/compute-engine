import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import {
  compileEpsil,
  compileHostProgram,
} from '../../src/epsil/compile-program.js';

const app = readFileSync(
  join(__dirname, 'applications', 'optimization.epsil'),
  'utf8'
);
const helper = app.slice(
  app.indexOf('function evalAt'),
  app.indexOf('valueAt(ob:')
);
const model = `let f=100*(v-u^2)^2+(1-u)^2
const vars=[u,v]
let g=jacobianMatrix([evaluate(f)],evaluate(vars))[1]
`;

function compare(source: string, expected: unknown) {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics).toEqual([]);
  function json(v: unknown): unknown {
    return Array.isArray(v) ? ['List', ...v.map(json)] : v;
  }
  expect(ref.value.json).toEqual(json(expected));
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const entry = unit.program.link();
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    expect(entry.run()).toEqual(expected);
    expect(entry.run()).toEqual(expected);
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
}

test('the optimization helper samples a closed objective and gradient at changing points', () => {
  compare(
    helper +
      model +
      '[[evalAt(f,vars,p),evalAt(g,vars,p)] for p in [[2,3],[1,1],[0,0]]]',
    [
      [101, [802, -200]],
      [0, [0, 0]],
      [1, [-2, 0]],
    ]
  );
});

test('differentiate explicit values and literal rows in the same system', () => {
  compare(
    helper +
      'let f=u^2\nconst vars=[u]\nlet j=jacobianMatrix([evaluate(f),u^3],evaluate(vars))\nevalAt(j,vars,[3])',
    [[6], [27]]
  );
});

test.each([
  ['let f=u^2\nconst vars=[u]\nlet g=jacobianMatrix([f],evaluate(vars))[1]\nevalAt(g,vars,[3])', [6]],
  ['let f=u^2\nlet g=jacobianMatrix([f+u],[u])[1]\nevalAt(g,[u],[3])', [7]],
] as const)('read the stored formula in a Jacobian row in %s', (body, expected) => {
  compare(helper + body, expected);
});

test('each call binds a formula in its own variable order', () => {
  compare(
    helper +
      model +
      '[evalAt(f,[v,u],[3,2]),evalAt(g,[u,v],[2,3]),evalAt(g,[v,u],[3,2])]',
    [101, [802, -200], [802, -200]]
  );
});

test('evaluate the point once, including for a vector of kernels', () => {
  compare(
    helper +
      model +
      `let calls=0
function pt() scope {calls+=1
[2,3]}
let z=evalAt(g,vars,pt())
[calls,z]`,
    [1, [802, -200]]
  );
});

test('all direct callers supply one variable order', () => {
  compare(helper + 'function f(order){evalAt(u-v,order,[3,2])}\nf([u,v])', 1);
});

test('read only the requested coordinates', () => {
  compare(helper + 'evalAt(u-v,[u,v],[3,2,1])', 1);
  const short = compileEpsil(helper + 'evalAt(u-v,[u,v],[3])', {
    structured: true,
  });
  if (short.kind !== 'compiled') throw Error(short.message);
  expect(short.program.link().run()).toBeNaN();
});

test.each([
  'evalAt(u-v,[u,u],[3,2])',
  'evalAt(u,[u],[i])',
  'evalAt(u,[u,v],[3,i])',
  'evalAt(u,[u],["bad"])',
  'let point=[i]\nevalAt(u,[u],point)',
  'evalAt(u-v,[u,w],[3,2])',
  'evalAt(u-v,[u,1],[3,2])',
  'evalAt(u-v,[u,v],[3,2])\nevalAt(u,[u],[2])',
  'let order=[u,v]\norder=[v,u]\nevalAt(u-v,order,[3,2])',
  'function f(order){evalAt(u-v,order,[3,2])}\nf([u,v])\nf([v,u])',
  'let alias=evalAt\nalias(u-v,[u,v],[3,2])',
  'let order=[u,v]\nlet x=evalAt(u-v,order,[3,2])\nprint(order)',
  'let f=u-v\nlet order=[u,v]\nlet g=jacobianMatrix([evaluate(f)],order)[1]\nevalAt(g,order,[3,2])',
])(
  'reject unknown orders and escaping formulas before printing in %s',
  (body) => {
    expect(
      compileEpsil('print(1)\n' + helper + body, { structured: true }).kind
    ).toBe('declined');
  }
);

test.each([
  ['p[i]', 'p[1]'],
  ['vars[i]', 'vars[1]'],
  ['1..length(vars)', '2..length(vars)'],
  ['1..length(vars)', '1..length(p)'],
  ['1..length(vars)', '1..length(vars) if i>1'],
  ['p[i]', 'print(i)'],
])('do not erase a different rule loop with %s replaced by %s', (from, to) => {
  expect(helper).toContain(from);
  const program =
    'print(1)\n' + helper.replace(from, to) + 'evalAt(u-v,[u,v],[3,2])';
  expect(compileEpsil(program, { structured: true }).kind).toBe('declined');
});

test('the scalar host does not admit formula programs', () => {
  expect(
    compileHostProgram(helper + 'evalAt(u-v,[u,v],[3,2])', { policy: 'scalar' })
      .kind
  ).toBe('declined');
});
