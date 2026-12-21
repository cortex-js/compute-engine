/**
 * Compilation checks the same parameter contracts as evaluation. An untyped
 * parameter binds its argument whole, a strict annotation can reject a call
 * at compile time, and only broadcastable<T> maps its argument.
 *
 * Each program is compiled on each target. Where the table says `equal`,
 * the compiled value is the interpreter's (an interval holds it); where it
 * says `caveat`, the interpreter gives an error and the compiled code
 * throws or gives a value that `docs/COMPILATION-MODEL.md` allows
 * ("Caveats of compiled code"); `compiled` is a GLSL program, which does not
 * run in Node; otherwise the compilation declines with the code and the cause
 * stated. A list input is declared, not assigned: its value is given at run
 * time. A literal argument is a compile-time value. On the `bigint` mode a
 * `real` input is declared `integer`.
 */
import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import { toBigint } from '../../../../src/compute-engine/boxed-expression/numerics.js';

/* eslint-disable @typescript-eslint/no-explicit-any */

type Json = any;
type Ctx = ComputeEngine;
/** A value: a number, an array (a list), `{ tuple: [...] }`, a string. */
type V = any;

type Row = {
  name: string;
  setup: (ce: Ctx) => void;
  expr: Json;
  /** The inputs declared, with the type and the run-time value of each. */
  inputs?: Record<string, [string, V]>;
};

const fn = (body: Json, ...params: Json[]): Json => [
  'Function',
  body,
  ...params,
];
const typed = (name: string, type: string): Json => [
  'Typed',
  name,
  `'${type}'`,
];
const L = (...xs: Json[]) => ['List', ...xs];
const T = (...xs: Json[]) => ['Tuple', ...xs];
const def = (name: string, lit: Json) => (ce: Ctx) => {
  ce.assign(name, ce.box(lit));
};
const latex = (src: string) => (ce: Ctx) => void ce.parse(src).evaluate();
const seq =
  (...fs: ((ce: Ctx) => void)[]) =>
  (ce: Ctx) =>
    fs.forEach((f) => f(ce));
const none = () => {};

function toJson(v: V): Json {
  if (Array.isArray(v)) return L(...v.map(toJson));
  if (v && typeof v === 'object' && 'tuple' in v)
    return T(...v.tuple.map(toJson));
  if (typeof v === 'string') return `'${v}'`;
  return v;
}
function toRun(v: V): any {
  if (Array.isArray(v)) return v.map(toRun);
  if (v && typeof v === 'object' && 'tuple' in v) return v.tuple.map(toRun);
  return v;
}

const rows: Row[] = [];
const add = (r: Row) => rows.push(r);

// For each body over an untyped parameter: a literal list, a run-time list,
// a run-time scalar.
function untypedRows(
  tag: string,
  setup: (ce: Ctx) => void,
  call: (arg: Json) => Json,
  listArg: V = [1, -2, 3],
  scalar: V = 3
) {
  add({ name: `${tag} literal list`, setup, expr: call(toJson(listArg)) });
  add({
    name: `${tag} run-time list<real>`,
    setup,
    expr: call('Lx'),
    inputs: { Lx: ['list<real>', listArg] },
  });
  add({
    name: `${tag} run-time real`,
    setup,
    expr: call('ax'),
    inputs: { ax: ['real', scalar] },
  });
}

// --- untyped parameter, list argument (P1)
untypedRows('P1 t->2t', def('f', fn(['Multiply', 2, 't'], 't')), (a) => [
  'f',
  a,
]);
untypedRows('P1 t->Sum(t)', def('f', fn(['Sum', 't'], 't')), (a) => ['f', a]);
untypedRows('P1 t->t[1]', def('f', fn(['At', 't', 1], 't')), (a) => ['f', a]);
untypedRows('P1 t->[t,t]', def('f', fn(L('t', 't'), 't')), (a) => ['f', a]);
untypedRows('P1 t->(t,t^2) latex', latex('f(t) := (t, t^2)'), (a) => ['f', a]);
untypedRows(
  'P1 t->If(t>0,t,0)',
  def('f', fn(['If', ['Greater', 't', 0], 't', 0], 't')),
  (a) => ['f', a]
);
untypedRows('P1 t->5', def('f', fn(5, 't')), (a) => ['f', a]);
untypedRows(
  'P1 calls g(t)+1, g:=t->2t',
  seq(
    def('g', fn(['Multiply', 2, 't'], 't')),
    def('f', fn(['Add', ['g', 't'], 1], 't'))
  ),
  (a) => ['f', a]
);
untypedRows(
  'P1 recursion r(t,n)=If(n<=0,t,2r(t,n-1)), n=3',
  def(
    'r',
    fn(
      [
        'If',
        ['LessEqual', 'n', 0],
        't',
        ['Multiply', 2, ['r', 't', ['Subtract', 'n', 1]]],
      ],
      't',
      'n'
    )
  ),
  (a) => ['r', a, 3]
);
untypedRows('P1 t->Max(t)', def('f', fn(['Max', 't'], 't')), (a) => ['f', a]);
untypedRows('P1 t->Length(t)', def('f', fn(['Length', 't'], 't')), (a) => [
  'f',
  a,
]);
untypedRows(
  'P1 t->t+Length(t)',
  def('f', fn(['Add', 't', ['Length', 't']], 't')),
  (a) => ['f', a]
);
untypedRows('P1 t->t*t', def('f', fn(['Multiply', 't', 't'], 't')), (a) => [
  'f',
  a,
]);
untypedRows('P1 t->t^2', def('f', fn(['Power', 't', 2], 't')), (a) => ['f', a]);
untypedRows(
  'P1 t->Sin(t)+1',
  def('f', fn(['Add', ['Sin', 't'], 1], 't')),
  (a) => ['f', a]
);
untypedRows('P1 Apply literal t->2t', none, (a) => [
  'Apply',
  fn(['Multiply', 2, 't'], 't'),
  a,
]);
// two parameters, If on a list and a scalar
const ifab = def('f', fn(['If', ['Greater', 'a', 0], 'b', 0], 'a', 'b'));
add({
  name: 'P1 (a,b)->If(a>0,b,0) a list b scalar literal',
  setup: ifab,
  expr: ['f', L(1, -2, 3), 7],
});
add({
  name: 'P1 (a,b)->If(a>0,b,0) a list b scalar run-time',
  setup: ifab,
  expr: ['f', 'Lx', 'bx'],
  inputs: { Lx: ['list<real>', [1, -2, 3]], bx: ['real', 7] },
});
add({
  name: 'P1 (a,b)->If(a>0,b,0) a scalar b list run-time',
  setup: ifab,
  expr: ['f', 'bx', 'Lx'],
  inputs: { Lx: ['list<real>', [1, -2, 3]], bx: ['real', 7] },
});
add({
  name: 'P1 (a,b)->If(a>0,b,0) a scalar<0 b list run-time',
  setup: ifab,
  expr: ['f', 'bx', 'Lx'],
  inputs: { Lx: ['list<real>', [1, -2, 3]], bx: ['real', -7] },
});
add({
  name: 'P1 (a,b)->a+b two run-time lists',
  setup: def('f', fn(['Add', 'a', 'b'], 'a', 'b')),
  expr: ['f', 'Lx', 'Mx'],
  inputs: { Lx: ['list<real>', [1, 2]], Mx: ['list<real>', [10, 20]] },
});
add({
  name: 'P1 (a,b)->a list a, b ignored list',
  setup: def('f', fn('a', 'a', 'b')),
  expr: ['f', 'ax', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2]], ax: ['real', 4] },
});
add({
  name: 'P1 f(L)+1 for f:=t->2t',
  setup: def('f', fn(['Multiply', 2, 't'], 't')),
  expr: ['Add', ['f', 'Lx'], 1],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'P1 t->t^2 matrix run-time (R1)',
  setup: def('g', fn(['Power', 'A', 2], 'A')),
  expr: ['g', 'Mx'],
  inputs: {
    Mx: [
      'matrix<real>',
      [
        [1, 2],
        [3, 4],
      ],
    ],
  },
});
add({
  name: 'P1 t->t^2 matrix literal (R1)',
  setup: def('g', fn(['Power', 'A', 2], 'A')),
  expr: ['g', L(L(1, 2), L(3, 4))],
});
add({
  name: 'P1 t->2t on a point run-time',
  setup: def('f', fn(['Multiply', 2, 't'], 't')),
  expr: ['f', 'Px'],
  inputs: { Px: ['tuple<real, real>', { tuple: [1, 2] }] },
});
add({
  name: 'P1 empty list Length(s)',
  setup: def('g', fn(['Length', 's'], 's')),
  expr: ['g', L()],
});
add({
  name: 'P1 g(s)=5 on [1,2] (sec 3)',
  setup: def('g', fn(5, 's')),
  expr: ['g', L(1, 2)],
});
add({
  name: '#665 Apply(Function(s,s,r),[1,2,3],[])',
  setup: none,
  expr: ['Apply', fn('s', 's', 'r'), L(1, 2, 3), L()],
});
add({
  name: '#665 accumulator f(f,[1,2,3],[])',
  setup: def(
    'f',
    fn(
      [
        'If',
        ['Equal', ['Length', 'L'], 0],
        'a',
        ['g', 'g', ['Rest', 'L'], ['List', ['First', 'L'], 'a']],
      ],
      'g',
      'L',
      'a'
    )
  ),
  expr: ['f', 'f', L(1, 2, 3), L()],
});
add({
  name: 'sec 3 p(x)=If(x>0,1,0) on [1,-1]',
  setup: def('p', fn(['If', ['Greater', 'x', 0], 1, 0], 'x')),
  expr: ['p', L(1, -1)],
});
add({
  name: 'sec 3 q(u)=Length(u) on [3,4]',
  setup: def('q', fn(['Length', 'u'], 'u')),
  expr: ['q', L(3, 4)],
});
add({
  name: 'R9 written untyped g([3,4])',
  setup: def(
    'g',
    fn(['Block', ['Assign', 'n', ['Range', 1, 'n']], ['Sum', 'n']], 'n')
  ),
  expr: ['g', L(3, 4)],
});
add({
  name: 'R9 written untyped g(3)',
  setup: def(
    'g',
    fn(['Block', ['Assign', 'n', ['Range', 1, 'n']], ['Sum', 'n']], 'n')
  ),
  expr: ['g', 3],
});
const ce1697 = (self: string) => [
  'Which',
  ['Equal', 'n', 0],
  0,
  'True',
  ['Add', ['Mean', 'L'], [self, 'L', ['Subtract', 'n', 1]]],
];
add({
  name: 'R10 CE-1697 untyped f([1,2,6],[1,2])',
  setup: def('f', fn(ce1697('f'), 'L', 'n')),
  expr: ['f', L(1, 2, 6), L(1, 2)],
});
add({
  name: 'R10 CE-1697 n: broadcastable<integer> literal',
  setup: def('k', fn(ce1697('k'), 'L', typed('n', 'broadcastable<integer>'))),
  expr: ['k', L(1, 2, 6), L(1, 2)],
});
add({
  name: 'R10 CE-1697 n: broadcastable<integer> run-time',
  setup: def('k', fn(ce1697('k'), 'L', typed('n', 'broadcastable<integer>'))),
  expr: ['k', 'Lx', 'Nx'],
  inputs: { Lx: ['list<real>', [1, 2, 6]], Nx: ['list<integer>', [1, 2]] },
});

// --- P2
add({
  name: 'P2 (s: integer)->5 on [5,5]',
  setup: def('g', fn(5, typed('s', 'integer'))),
  expr: ['g', L(5, 5)],
});
add({
  name: 'P2 (s: integer)->5 on run-time list<integer>',
  setup: def('g', fn(5, typed('s', 'integer'))),
  expr: ['g', 'Nx'],
  inputs: { Nx: ['list<integer>', [5, 5]] },
});
add({
  name: 'P2 (x: real)->x+1 on run-time list<real>',
  setup: def('g', fn(['Add', 'x', 1], typed('x', 'real'))),
  expr: ['g', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'P2 (u: real)->7 on (3,4) (Apply)',
  setup: none,
  expr: ['Apply', fn(7, typed('u', 'real')), T(3, 4)],
});
add({
  name: 'P2 (u: real)->7 on (3,4) (direct)',
  setup: none,
  expr: [fn(7, typed('u', 'real')), T(3, 4)],
});
add({
  name: 'P2 declared (real)->real, g:=x->x+1, on run-time list',
  setup: (ce) => {
    ce.declare('g', '(real) -> real');
    ce.assign('g', ce.box(fn(['Add', 'x', 1], 'x')));
  },
  expr: ['g', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'P2 h2(v: tuple<number,number>) on list of points (R5)',
  setup: def(
    'h2',
    fn(
      ['Add', ['At', 'v', 1], ['At', 'v', 2]],
      typed('v', 'tuple<number, number>')
    )
  ),
  expr: ['h2', L(T(1, 2), T(3, 4))],
});
add({
  name: 'P2 h2(v: tuple<real,real>) on a run-time point',
  setup: def(
    'h2',
    fn(['Add', ['At', 'v', 1], ['At', 'v', 2]], typed('v', 'tuple<real, real>'))
  ),
  expr: ['h2', 'Px'],
  inputs: { Px: ['tuple<real, real>', { tuple: [1, 2] }] },
});
add({
  name: 'P2 empty list at s: integer',
  setup: def('g', fn(5, typed('s', 'integer'))),
  expr: ['g', L()],
});
add({
  name: 'P2 number|list<number>: s+1 on [1,2]',
  setup: def('g', fn(['Add', 's', 1], typed('s', 'number | list<number>'))),
  expr: ['g', L(1, 2)],
});
add({
  name: 'P2 number|list<number>: s+1 on matrix',
  setup: def('g', fn(['Add', 's', 1], typed('s', 'number | list<number>'))),
  expr: ['g', L(L(1, 2), L(3, 4))],
});
add({
  name: 'P2 list<real> param Sum on run-time list',
  setup: def('k', fn(['Sum', 'L'], typed('L', 'list<real>'))),
  expr: ['k', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2, 3]] },
});

// --- P3
const bcx1 = def('g', fn(['Add', 'x', 1], typed('x', 'broadcastable<number>')));
add({
  name: 'P3 bc<number> x+1 literal list',
  setup: bcx1,
  expr: ['g', L(1, 2, 3)],
});
add({
  name: 'P3 bc<number> x+1 run-time list',
  setup: bcx1,
  expr: ['g', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2, 3]] },
});
add({
  name: 'P3 bc<number> x+1 run-time real',
  setup: bcx1,
  expr: ['g', 'ax'],
  inputs: { ax: ['real', 3] },
});
add({
  name: 'P3 bc<number> x+1 tuple (1,2)',
  setup: bcx1,
  expr: ['g', T(1, 2)],
});
add({
  name: 'P3 bc<number> x+1 run-time tuple',
  setup: bcx1,
  expr: ['g', 'Px'],
  inputs: { Px: ['tuple<real, real>', { tuple: [1, 2] }] },
});
add({
  name: 'P3 bc<number> x+1 matrix literal (cells)',
  setup: bcx1,
  expr: ['g', L(L(1, 2), L(3, 4))],
});
add({
  name: 'P3 bc<number> x+1 matrix run-time (cells)',
  setup: bcx1,
  expr: ['g', 'Mx'],
  inputs: {
    Mx: [
      'matrix<real>',
      [
        [1, 2],
        [3, 4],
      ],
    ],
  },
});
add({
  name: 'P3 bc<number> x+1 Range(1,5)',
  setup: bcx1,
  expr: ['g', ['Range', 1, 5]],
});
add({ name: 'P3 bc<number> set', setup: bcx1, expr: ['g', ['Set', 1, 2]] });
add({
  name: 'P3 bc<integer> empty list',
  setup: def('g', fn(5, typed('s', 'broadcastable<integer>'))),
  expr: ['g', L()],
});
add({
  name: 'P3 bc<integer> body 5 on run-time list',
  setup: def('g', fn(5, typed('s', 'broadcastable<integer>'))),
  expr: ['g', 'Nx'],
  inputs: { Nx: ['list<integer>', [1, 2]] },
});
add({
  name: 'P3 bc<real> x^2 + 1 named declared signature run-time list',
  setup: (ce) => {
    ce.declare('g', '(broadcastable<real>) -> real');
    ce.assign('g', ce.box(fn(['Add', ['Power', 'x', 2], 1], 'x')));
  },
  expr: ['g', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2, 3]] },
});
const mixed = def(
  'g',
  fn(
    ['Add', 'a', 'b'],
    typed('a', 'broadcastable<number>'),
    typed('b', 'number')
  )
);
add({
  name: 'P3 (a: bc, b: number) lists at both',
  setup: mixed,
  expr: ['g', L(1, 2), L(3, 4)],
});
add({
  name: 'P3 (a: bc, b: number) list, 10',
  setup: mixed,
  expr: ['g', L(1, 2), 10],
});
add({
  name: 'P3 (a: bc, b: number) run-time list, run-time real',
  setup: mixed,
  expr: ['g', 'Lx', 'bx'],
  inputs: { Lx: ['list<real>', [1, 2]], bx: ['real', 10] },
});
add({
  name: 'P3 (a: bc, b: number) run-time lists at both',
  setup: mixed,
  expr: ['g', 'Lx', 'Mx'],
  inputs: { Lx: ['list<real>', [1, 2]], Mx: ['list<real>', [3, 4]] },
});
const oneWhole = def(
  'g',
  fn(
    ['Add', ['Sum', 'L'], 'n'],
    typed('L', 'list<real>'),
    typed('n', 'broadcastable<real>')
  )
);
add({
  name: 'P3 (L: list<real> whole, n: bc<real>) literal',
  setup: oneWhole,
  expr: ['g', L(1, 2, 3), L(10, 20)],
});
add({
  name: 'P3 (L: list<real> whole, n: bc<real>) run-time',
  setup: oneWhole,
  expr: ['g', 'Lx', 'Mx'],
  inputs: { Lx: ['list<real>', [1, 2, 3]], Mx: ['list<real>', [10, 20]] },
});
const twoMapped = def(
  'g',
  fn(
    ['Add', 'a', 'b'],
    typed('a', 'broadcastable<number>'),
    typed('b', 'broadcastable<number>')
  )
);
add({
  name: 'P3 two bc equal lengths literal',
  setup: twoMapped,
  expr: ['g', L(1, 2), L(3, 4)],
});
add({
  name: 'P3 two bc lengths 3 and 2 literal',
  setup: twoMapped,
  expr: ['g', L(1, 2, 3), L(3, 4)],
});
add({
  name: 'P3 two bc run-time equal lengths',
  setup: twoMapped,
  expr: ['g', 'Lx', 'Mx'],
  inputs: { Lx: ['list<real>', [1, 2]], Mx: ['list<real>', [3, 4]] },
});
add({
  name: 'P3 two bc run-time unequal lengths',
  setup: twoMapped,
  expr: ['g', 'Lx', 'Mx'],
  inputs: { Lx: ['list<real>', [1, 2, 3]], Mx: ['list<real>', [3, 4]] },
});
add({
  name: 'P3 two bc tuple beside list',
  setup: twoMapped,
  expr: ['g', T(1, 2), L(3, 4)],
});
add({
  name: 'P3 two bc run-time tuple beside run-time list',
  setup: twoMapped,
  expr: ['g', 'Px', 'Lx'],
  inputs: {
    Px: ['tuple<real, real>', { tuple: [1, 2] }],
    Lx: ['list<real>', [3, 4]],
  },
});
add({
  name: 'P3 two bc tuple and scalar',
  setup: twoMapped,
  expr: ['g', T(1, 2), 10],
});
add({
  name: 'P3 bc<value> Length one rank literal',
  setup: def('g', fn(['Length', 'x'], typed('x', 'broadcastable<value>'))),
  expr: ['g', L(L(1, 2), L(3, 4, 5))],
});
add({
  name: 'P3 bc<value> 2x flat list run-time',
  setup: def('g', fn(['Multiply', 2, 'x'], typed('x', 'broadcastable<value>'))),
  expr: ['g', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'P3 bc<value> Sum(x) matrix run-time (rows)',
  setup: def('g', fn(['Sum', 'x'], typed('x', 'broadcastable<value>'))),
  expr: ['g', 'Mx'],
  inputs: {
    Mx: [
      'matrix<real>',
      [
        [1, 2],
        [3, 4],
      ],
    ],
  },
});
add({
  name: 'P3 bc<number|list<number>> Length one rank',
  setup: def(
    'g',
    fn(['Length', 's'], typed('s', 'broadcastable<number | list<number>>'))
  ),
  expr: ['g', L(L(1, 2), L(3, 4, 5))],
});
const h3 = def(
  'h3',
  fn(
    ['Add', ['At', 'v', 1], ['At', 'v', 2]],
    typed('v', 'broadcastable<tuple<number, number>>')
  )
);
add({
  name: 'P3 bc<tuple<number,number>> list of points literal',
  setup: h3,
  expr: ['h3', L(T(1, 2), T(3, 4))],
});
add({
  name: 'P3 bc<tuple<number,number>> list of points run-time',
  setup: h3,
  expr: ['h3', 'Px'],
  inputs: {
    Px: ['list<tuple<real, real>>', [{ tuple: [1, 2] }, { tuple: [3, 4] }]],
  },
});
add({
  name: 'P3 bc<tuple<number,number>> point run-time',
  setup: h3,
  expr: ['h3', 'Px'],
  inputs: { Px: ['tuple<real, real>', { tuple: [1, 2] }] },
});
add({
  name: 'P3 bc<string> (s,s) on "abc"',
  setup: def('h', fn(T('s', 's'), typed('s', 'broadcastable<string>'))),
  expr: ['h', "'abc'"],
});
add({
  name: 'P3 optional bc left out',
  setup: def(
    'g',
    fn(['Add', 'a', 'b'], typed('a', 'number'), [
      'Optional',
      typed('b', 'broadcastable<number>'),
      1,
    ])
  ),
  expr: ['g', 3],
});
add({
  name: 'P3 overload set with bc clause binds whole',
  setup: (ce) => {
    ce.box([
      'DefineFunction',
      'm',
      fn(T('x', 'x'), typed('x', 'broadcastable<value>')),
    ]).evaluate();
    ce.box(['DefineFunction', 'm', fn('s', typed('s', 'string'))]).evaluate();
  },
  expr: ['m', L(1, 2)],
});
add({
  name: 'P3 Apply literal (x: bc<real>) -> x^2 on run-time list',
  setup: none,
  expr: [
    'Apply',
    fn(['Power', 'x', 2], typed('x', 'broadcastable<real>')),
    'Lx',
  ],
  inputs: { Lx: ['list<real>', [1, 2, 3]] },
});
add({
  name: 'P3 bc<real> called through untyped wrapper w(t)=g(t)+1',
  setup: seq(
    def('g', fn(['Multiply', 2, 'x'], typed('x', 'broadcastable<real>'))),
    def('w', fn(['Add', ['g', 't'], 1], 't'))
  ),
  expr: ['w', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'P3 bc<real> body Max(x, 2) on run-time list',
  setup: def('g', fn(['Max', 'x', 2], typed('x', 'broadcastable<real>'))),
  expr: ['g', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 3]] },
});
add({
  name: 'P3 bc<real> body (x, x^2) on run-time list',
  setup: def(
    'g',
    fn(T('x', ['Power', 'x', 2]), typed('x', 'broadcastable<real>'))
  ),
  expr: ['g', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'P3 variadic host bc<number>+',
  setup: (ce) =>
    ce.declare('vv', {
      signature: '(broadcastable<number>+) -> number',
      evaluate: (ops: any) =>
        ce.number(ops.reduce((acc: number, x: any) => acc + (x.re ?? NaN), 0)),
    } as any),
  expr: ['vv', L(1, 2), L(10, 20)],
});
add({
  name: 'P3 host (x: bc<number>, y: number) run-time list',
  setup: (ce) =>
    ce.declare('hv', {
      signature: '(x: broadcastable<number>, y: number) -> number',
      evaluate: (ops: any) =>
        ce.number((ops[0].re ?? NaN) * (ops[1].re ?? NaN)),
    } as any),
  expr: ['hv', 'Lx', 3],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'P3 host (x: bc<number>, y: number) scalar',
  setup: (ce) =>
    ce.declare('hv', {
      signature: '(x: broadcastable<number>, y: number) -> number',
      evaluate: (ops: any) =>
        ce.number((ops[0].re ?? NaN) * (ops[1].re ?? NaN)),
    } as any),
  expr: ['hv', 'ax', 3],
  inputs: { ax: ['real', 2] },
});

// --- Section 6: points
const fpt = latex('f(t) := (t, t^2)');
add({ name: 'S6 f(t)=(t,t^2) f([1,2])', setup: fpt, expr: ['f', L(1, 2)] });
add({ name: 'S6 f(t)=(t,t^2) f(3)', setup: fpt, expr: ['f', 3] });
add({ name: 'S6 f(t)=(t,t^2) f((1,2))', setup: fpt, expr: ['f', T(1, 2)] });
add({
  name: 'S6 f(t)=(t,t^2) f(L) run-time',
  setup: fpt,
  expr: ['f', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'S6 f(t)=(t,t^2) f(a) run-time',
  setup: fpt,
  expr: ['f', 'ax'],
  inputs: { ax: ['real', 3] },
});
add({
  name: 'S6 h(t: real|list<real>)=(t,t^2) h([1,2])',
  setup: latex('h := (t\\colon real | list<real>) \\mapsto (t, t^2)'),
  expr: ['h', L(1, 2)],
});
add({
  name: 'S6 h(t: real|list<real>)=(t,t^2) h(3)',
  setup: latex('h := (t\\colon real | list<real>) \\mapsto (t, t^2)'),
  expr: ['h', 3],
});
add({
  name: 'S6 F_1(x,y,z)=(-y,z,x) three lists',
  setup: latex('F_1(x, y, z) := (-y, z, x)'),
  expr: ['F_1', L(1, 2), L(3, 4), L(5, 6)],
});
add({
  name: 'S6 F_1 three run-time lists',
  setup: latex('F_1(x, y, z) := (-y, z, x)'),
  expr: ['F_1', 'Lx', 'Mx', 'Nx'],
  inputs: {
    Lx: ['list<real>', [1, 2]],
    Mx: ['list<real>', [3, 4]],
    Nx: ['list<real>', [5, 6]],
  },
});
add({
  name: 'S6 (s,u)->(s,u) unequal lists zip',
  setup: (ce) => ce.assign('z', ce.parse('(s, u) \\mapsto (s, u)')),
  expr: ['z', L(1, 2, 3), L(10, 20)],
});
add({
  name: 'S6 (s,u)->(s,u) run-time unequal lists zip',
  setup: (ce) => ce.assign('z', ce.parse('(s, u) \\mapsto (s, u)')),
  expr: ['z', 'Lx', 'Mx'],
  inputs: { Lx: ['list<real>', [1, 2, 3]], Mx: ['list<real>', [10, 20]] },
});
add({
  name: 'S6 (s,u)->(s,u) list and scalar run-time',
  setup: (ce) => ce.assign('z', ce.parse('(s, u) \\mapsto (s, u)')),
  expr: ['z', 'Lx', 'ax'],
  inputs: { Lx: ['list<real>', [1, 2, 3]], ax: ['real', 5] },
});
add({
  name: 'S6 Q=a->(2a,3a) Q((1,2))',
  setup: (ce) => ce.assign('Q', ce.parse('a \\mapsto (2a, 3a)')),
  expr: ['Q', T(1, 2)],
});
add({
  name: 'S6 DefineFunction h=(s,2s) h([1,2])',
  setup: (ce) => {
    const body = ce.parse('(s, 2s)', { form: 'raw' }).json;
    ce.box(['DefineFunction', 'h', ['Function', body, 's']]).evaluate();
  },
  expr: ['h', L(1, 2)],
});
add({
  name: 'S6 g(f([1,2])) g(u)=u',
  setup: seq(fpt, latex('g(u) := u')),
  expr: ['g', ['f', L(1, 2)]],
});
add({
  name: 'S6 f(t)=(t, Sum(t)) Desmos (d) run-time list',
  setup: latex('f(t) := (t, \\operatorname{Sum}(t))'),
  expr: ['f', 'Lx'],
  inputs: { Lx: ['list<real>', [1, 2, 3]] },
});
add({
  name: 'S6 (L, 5) Desmos (c) run-time list',
  setup: none,
  expr: ['PointList', 'Lx', 5],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'S6 g(a,b)=a+b g([1,2],10) Desmos (e)',
  setup: def('g', fn(['Add', 'a', 'b'], 'a', 'b')),
  expr: ['g', 'Lx', 10],
  inputs: { Lx: ['list<real>', [1, 2]] },
});
add({
  name: 'S6 PointList(z, (5,6)) z: real|list<real>',
  setup: none,
  expr: ['PointList', 'zx', T(5, 6)],
  inputs: { zx: ['real | list<real>', 3] },
});

// --- the paths of stage D
const run2 = (Lx: V, more: Record<string, [string, V]> = {}) => ({
  Lx: ['list<real>', Lx] as [string, V],
  ...more,
});
const PTS: [string, V] = [
  'list<tuple<real, real>>',
  [{ tuple: [1, 2] }, { tuple: [3, 4] }],
];
const ifab2 = def(
  'f',
  fn(['If', ['Greater', 'a', 0], ['Multiply', 'k', 'a'], 0], 'a', 'k')
);
add({
  name: 'X (a,k)->If(a>0,k a,0) a list k real',
  setup: ifab2,
  expr: ['f', 'Lx', 'kx'],
  inputs: run2([1, -2, 3], { kx: ['real', 2] }),
});
add({
  name: 'X (a,b)->If(a>0,b,0) both lists',
  setup: ifab,
  expr: ['f', 'Lx', 'Mx'],
  inputs: run2([1, -2, 3], { Mx: ['list<real>', [7, 8, 9]] }),
});
add({
  name: 'X (a,b)->If(b>0,a,0) a list b real>0',
  setup: def('f', fn(['If', ['Greater', 'b', 0], 'a', 0], 'a', 'b')),
  expr: ['f', 'Lx', 'bx'],
  inputs: run2([1, -2, 3], { bx: ['real', 7] }),
});
add({
  name: 'X (a,b)->If(b>0,a,0) a list b real<0',
  setup: def('f', fn(['If', ['Greater', 'b', 0], 'a', 0], 'a', 'b')),
  expr: ['f', 'Lx', 'bx'],
  inputs: run2([1, -2, 3], { bx: ['real', -7] }),
});
add({
  name: 'X Which(a>0,b,a<0,-b,True,0) a list b real',
  setup: def(
    'f',
    fn(
      [
        'Which',
        ['Greater', 'a', 0],
        'b',
        ['Less', 'a', 0],
        ['Negate', 'b'],
        'True',
        0,
      ],
      'a',
      'b'
    )
  ),
  expr: ['f', 'Lx', 'bx'],
  inputs: run2([1, -2, 0], { bx: ['real', 7] }),
});
add({
  name: 'X nested k(a,b)+1, k=If(a>0,b,0), a list b real',
  setup: seq(
    def('k', fn(['If', ['Greater', 'a', 0], 'b', 0], 'a', 'b')),
    def('f', fn(['Add', ['k', 'a', 'b'], 1], 'a', 'b'))
  ),
  expr: ['f', 'Lx', 'bx'],
  inputs: run2([1, -2, 3], { bx: ['real', 7] }),
});
add({
  name: 'X nested k(b,a)+1 swapped, k=If(a>0,b,0), a list b real',
  setup: seq(
    def('k', fn(['If', ['Greater', 'a', 0], 'b', 0], 'a', 'b')),
    def('f', fn(['Add', ['k', 'b', 'a'], 1], 'a', 'b'))
  ),
  expr: ['f', 'Lx', 'bx'],
  inputs: run2([1, -2, 3], { bx: ['real', 7] }),
});
add({
  name: 'X untyped wrapper w(t)=h3(t) over list of points',
  setup: seq(h3, def('w', fn(['h3', 't'], 't'))),
  expr: ['w', 'Px'],
  inputs: { Px: PTS },
});
add({
  name: 'X (p: bc<tuple>, s: real) -> s p[1] list of points',
  setup: def(
    'g',
    fn(
      ['Multiply', 's', ['At', 'p', 1]],
      typed('p', 'broadcastable<tuple<real, real>>'),
      typed('s', 'real')
    )
  ),
  expr: ['g', 'Px', 'sx'],
  inputs: { Px: PTS, sx: ['real', 10] },
});
const shift = def(
  'g',
  fn(
    T(['Add', ['At', 'p', 1], 1], ['At', 'p', 2]),
    typed('p', 'broadcastable<tuple<number, number>>')
  )
);
add({
  name: 'X bc<tuple> SHIFT point result list of points',
  setup: shift,
  expr: ['g', 'Px'],
  inputs: { Px: PTS },
});
add({
  name: 'X bc<tuple> SHIFT literal list of points',
  setup: shift,
  expr: ['g', L(T(1, 2), T(3, 4), T(5, 6))],
});
add({
  name: 'X bc<tuple> SHIFT point',
  setup: shift,
  expr: ['g', 'Qx'],
  inputs: { Qx: ['tuple<real, real>', { tuple: [1, 2] }] },
});
const ptT = def(
  'g',
  fn(
    ['Add', ['At', 'p', 1], 't'],
    typed('p', 'broadcastable<tuple<real, real>>'),
    typed('t', 'broadcastable<real>')
  )
);
add({
  name: 'X (p: bc<tuple>, t: bc<real>) equal lengths',
  setup: ptT,
  expr: ['g', 'Px', 'Lx'],
  inputs: { Px: PTS, Lx: ['list<real>', [10, 20]] },
});
add({
  name: 'X (p: bc<tuple>, t: bc<real>) unequal lengths',
  setup: ptT,
  expr: ['g', 'Px', 'Lx'],
  inputs: { Px: PTS, Lx: ['list<real>', [10, 20, 30]] },
});
add({
  name: 'X (p: bc<tuple>, t: bc<real>) point and list',
  setup: ptT,
  expr: ['g', 'Qx', 'Lx'],
  inputs: {
    Qx: ['tuple<real, real>', { tuple: [1, 2] }],
    Lx: ['list<real>', [10, 20]],
  },
});
add({
  name: 'X (p: bc<tuple>, t: bc<real>) list of points and scalar',
  setup: ptT,
  expr: ['g', 'Px', 'ax'],
  inputs: { Px: PTS, ax: ['real', 5] },
});
add({
  name: 'X (p: bc<tuple>, t: bc<real>) literal points and literal list',
  setup: ptT,
  expr: ['g', L(T(1, 2), T(3, 4)), L(10, 20)],
});
add({
  name: 'X (p: bc<tuple>, t: bc<real>) literal points, literal list of 3',
  setup: ptT,
  expr: ['g', L(T(1, 2), T(3, 4)), L(10, 20, 30)],
});
add({
  name: 'X f(t)=(t,t^2): f(L) + (1,1)',
  setup: fpt,
  expr: ['Add', ['f', 'Lx'], T(1, 1)],
  inputs: run2([1, 2]),
});
add({
  name: 'X f(t)=(t,t^2): f(L)[2]',
  setup: fpt,
  expr: ['At', ['f', 'Lx'], 2],
  inputs: run2([1, 2]),
});
add({
  name: 'X f(t)=(t,t^2): Length(f(L))',
  setup: fpt,
  expr: ['Length', ['f', 'Lx']],
  inputs: run2([1, 2, 3]),
});
add({
  name: 'X f(t)=(t,1) list',
  setup: latex('f(t) := (t, 1)'),
  expr: ['f', 'Lx'],
  inputs: run2([1, 2]),
});
add({
  name: 'X f(t)=(t,t^2) list<integer>',
  setup: fpt,
  expr: ['f', 'Nx'],
  inputs: { Nx: ['list<integer>', [1, 2]] },
});
add({
  name: 'X f(t)=(t,t^2) matrix',
  setup: fpt,
  expr: ['f', 'Mx'],
  inputs: {
    Mx: [
      'matrix<real>',
      [
        [1, 2],
        [3, 4],
      ],
    ],
  },
});
add({
  name: 'X f(t)=(t,t^2): f(a) and f(L) in one program',
  setup: fpt,
  expr: ['Tuple', ['f', 'ax'], ['f', 'Lx']],
  inputs: run2([1, 2], { ax: ['real', 3] }),
});
add({
  name: 'X PointList(t, Sum(t)) mathjson list',
  setup: def('f', fn(['PointList', 't', ['Sum', 't']], 't')),
  expr: ['f', 'Lx'],
  inputs: run2([1, 2, 3]),
});
add({
  name: 'X t->If(t>0,t,[t]) list',
  setup: def('f', fn(['If', ['Greater', 't', 0], 't', L('t')], 't')),
  expr: ['f', 'Lx'],
  inputs: run2([1, -2]),
});
add({
  name: 'X t->Reverse(t) list',
  setup: def('f', fn(['Reverse', 't'], 't')),
  expr: ['f', 'Lx'],
  inputs: run2([1, -2, 3]),
});
add({
  name: 'X t->t/Sum(t) list',
  setup: def('f', fn(['Divide', 't', ['Sum', 't']], 't')),
  expr: ['f', 'Lx'],
  inputs: run2([1, -2, 3]),
});
add({
  name: 'X t->t-Mean(t) list',
  setup: def('f', fn(['Subtract', 't', ['Mean', 't']], 't')),
  expr: ['f', 'Lx'],
  inputs: run2([1, -2, 4]),
});
add({
  name: 'X t->t/Sum(t): f(L)[1] + f(a)',
  setup: def('f', fn(['Divide', 't', ['Sum', 't']], 't')),
  expr: ['Add', ['At', ['f', 'Lx'], 1], ['f', 'ax']],
  inputs: run2([1, -2, 3], { ax: ['real', 3] }),
});
add({
  name: 'X t->2t: Length(f(L)) + f(a)',
  setup: def('f', fn(['Multiply', 2, 't'], 't')),
  expr: ['Add', ['Length', ['f', 'Lx']], ['f', 'ax']],
  inputs: run2([1, -2, 3], { ax: ['real', 3] }),
});
add({
  name: 'X t->t^2 list<integer>',
  setup: def('f', fn(['Power', 't', 2], 't')),
  expr: ['f', 'Nx'],
  inputs: { Nx: ['list<integer>', [1, -2, 3]] },
});
add({
  name: 'X g(u)=u on list of points',
  setup: def('g', fn('u', 'u')),
  expr: ['g', 'Px'],
  inputs: { Px: PTS },
});
add({
  name: 'X g(u)=u + (1,0) on list of points',
  setup: def('g', fn(['Add', 'u', T(1, 0)], 'u')),
  expr: ['g', 'Px'],
  inputs: { Px: PTS },
});
add({
  name: 'X g(u)=Length(u) on list of points',
  setup: def('g', fn(['Length', 'u'], 'u')),
  expr: ['g', 'Px'],
  inputs: { Px: PTS },
});
add({
  name: 'X g(u)=2u on list of points',
  setup: def('g', fn(['Multiply', 2, 'u'], 'u')),
  expr: ['g', 'Px'],
  inputs: { Px: PTS },
});
add({
  name: 'X g(u)=u[1] on list of points',
  setup: def('g', fn(['At', 'u', 1], 'u')),
  expr: ['g', 'Px'],
  inputs: { Px: PTS },
});
add({
  name: 'X (a,b)->a+b list and point',
  setup: def('f', fn(['Add', 'a', 'b'], 'a', 'b')),
  expr: ['f', 'Lx', 'Qx'],
  inputs: run2([1, 2], { Qx: ['tuple<real, real>', { tuple: [10, 20] }] }),
});
add({
  name: 'X bc<number> Sum(g(L))',
  setup: bcx1,
  expr: ['Sum', ['g', 'Lx']],
  inputs: run2([1, 2, 3]),
});
add({
  name: 'X bc<number> g over list of points',
  setup: bcx1,
  expr: ['g', 'Px'],
  inputs: { Px: PTS },
});
add({
  name: 'X bc<real> g in untyped wrapper with a list of points',
  setup: seq(
    def('g', fn(['Multiply', 2, 'x'], typed('x', 'broadcastable<real>'))),
    def('w', fn(['g', 't'], 't'))
  ),
  expr: ['w', 'Px'],
  inputs: { Px: PTS },
});

add({
  name: 'X (a,b)->If(a>0,b,0) both lists unequal',
  setup: ifab,
  expr: ['f', 'Lx', 'Mx'],
  inputs: run2([1, -2, 3], { Mx: ['list<real>', [7, 8]] }),
});
add({
  name: 'X (a,b)->If(a>0,b,0) literal lists unequal',
  setup: ifab,
  expr: ['f', L(1, -2, 3), L(7, 8)],
});
add({
  name: 'X (a,b)->If(a>0,b,a) both lists',
  setup: def('f', fn(['If', ['Greater', 'a', 0], 'b', 'a'], 'a', 'b')),
  expr: ['f', 'Lx', 'Mx'],
  inputs: run2([1, -2, 3], { Mx: ['list<real>', [7, 8, 9]] }),
});
add({
  name: 'X (a,b)->If(b>0,a,0) both lists',
  setup: def('f', fn(['If', ['Greater', 'b', 0], 'a', 0], 'a', 'b')),
  expr: ['f', 'Lx', 'Mx'],
  inputs: run2([1, -2, 3], { Mx: ['list<real>', [7, -8, 9]] }),
});
add({
  name: 'X Which(a>0,b,True,c) a list, b list, c real',
  setup: def(
    'f',
    fn(['Which', ['Greater', 'a', 0], 'b', 'True', 'c'], 'a', 'b', 'c')
  ),
  expr: ['f', 'Lx', 'Mx', 'cx'],
  inputs: run2([1, -2, 3], { Mx: ['list<real>', [7, 8, 9]], cx: ['real', 5] }),
});
add({
  name: 'X Which(a>0,b,c>0,1,True,0) a list, c real',
  setup: def(
    'f',
    fn(
      ['Which', ['Greater', 'a', 0], 'b', ['Greater', 'c', 0], 1, 'True', 0],
      'a',
      'b',
      'c'
    )
  ),
  expr: ['f', 'Lx', 'bx', 'cx'],
  inputs: run2([1, -2, 3], { bx: ['real', 7], cx: ['real', 5] }),
});
const PIECEWISE = String.raw`f(t) := \begin{cases} t & t > 0 \\ 0 & \text{otherwise}\end{cases}`;
add({
  name: 'X piecewise t->Which(t>0,t,True,0) latex list',
  setup: latex(PIECEWISE),
  expr: ['f', 'Lx'],
  inputs: run2([1, -2, 3]),
});
add({
  name: 'X piecewise t->Which(t>0,t,True,0) latex real',
  setup: latex(PIECEWISE),
  expr: ['f', 'ax'],
  inputs: { ax: ['real', -3] },
});
add({
  name: 'X Which(True, t) list',
  setup: def('f', fn(['Which', 'True', ['Multiply', 2, 't']], 't')),
  expr: ['f', 'Lx'],
  inputs: run2([1, -2, 3]),
});
// A `True` that is not the last condition picks its value whole.
add({
  name: 'X Which(True,0.5,t>0,t) list',
  setup: def('f', fn(['Which', 'True', 0.5, ['Greater', 't', 0], 't'], 't')),
  expr: ['f', 'Lx'],
  inputs: run2([1, -2, 3]),
});
add({
  name: 'X (a,b)->Which(True,b,a>0,1) a list b=4',
  setup: def('f', fn(['Which', 'True', 'b', ['Greater', 'a', 0], 1], 'a', 'b')),
  expr: ['f', 'Lx', 4],
  inputs: run2([1, -2, 3]),
});
// A body with an effect binds the list whole: the map would draw once per
// element, in another order, and only in the arm that an element selects.
const gRandom = def(
  'g',
  fn(['Add', 'x', ['Random']], typed('x', 'broadcastable<real>'))
);
add({
  name: 'X If(t>0,g(t),0), g:=x+Random() broadcastable',
  setup: seq(
    gRandom,
    def('f', fn(['If', ['Greater', 't', 0], ['g', 't'], 0], 't'))
  ),
  expr: ['WithRandomSeed', 42, ['f', 'Lx']],
  inputs: run2([-1, 2, 3]),
});
add({
  name: 'X If(t>0,t+Random(),0)',
  setup: def(
    'f',
    fn(['If', ['Greater', 't', 0], ['Add', 't', ['Random']], 0], 't')
  ),
  expr: ['WithRandomSeed', 42, ['f', 'Lx']],
  inputs: run2([-1, 2, 3]),
});
add({
  name: 'X t->g(g(t)), g:=x+Random() broadcastable',
  setup: seq(gRandom, def('f', fn(['g', ['g', 't']], 't'))),
  expr: ['WithRandomSeed', 42, ['f', 'Lx']],
  inputs: run2([-1, 2, 3]),
});
// A list read only in an arm: the interpreter compares the lengths only
// where an element selects the arm.
add({
  name: 'X (a,b)->If(a>0,b,0) both lists unequal, arm not reached',
  setup: ifab,
  expr: ['f', 'Lx', 'Mx'],
  inputs: run2([-1, -2, -3], { Mx: ['list<real>', [7, 8]] }),
});
add({
  name: 'X (a,b)->If(a>0,b,0) one list twice',
  setup: ifab,
  expr: ['f', 'Lx', 'Lx'],
  inputs: run2([1, -2, 3]),
});

const TARGETS = [
  { id: 'js', to: 'javascript' },
  { id: 'js-complex', to: 'javascript', mode: 'complex' },
  { id: 'js-bigint', to: 'javascript', mode: 'bigint' },
  { id: 'interval', to: 'interval-js' },
  { id: 'glsl', to: 'glsl' },
] as const;
type TargetId = (typeof TARGETS)[number]['id'];

/** A decline on the `bigint` mode of a real value. */
const BIGINT: [string, string] = [
  'bigint-lane',
  'the bigint mode computes integers and booleans only',
];
type Expected = 'equal' | 'caveat' | 'compiled' | [code: string, cause: string];

// prettier-ignore
const EXPECTED: Record<string, Record<TargetId, Expected>> = {
  "P1 t->2t literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->2t run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 t->2t run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->Sum(t) literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->Sum(t) run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "P1 t->Sum(t) run-time real": { "js": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "js-complex": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "js-bigint": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "interval": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "P1 t->t[1] literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->t[1] run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "the parameter `t` of `f` is not a scalar (`dictionary<any> | indexed_collection<any> | tuple`)"] },
  "P1 t->t[1] run-time real": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P1 t->[t,t] literal list": { "js": "equal", "js-complex": "equal", "js-bigint": ["outside-profile", "a body of `f` that is not a scalar, a point, or a list of numbers, booleans or points (a result of no stated type)"], "interval": ["outside-profile", "a body of `f` that is not a scalar, a point, or a list of numbers, booleans or points (a result of no stated type)"], "glsl": ["outside-profile", "a body of `f` that is not a scalar, a point, or a list of numbers, booleans or points (a result of no stated type)"] },
  "P1 t->[t,t] run-time list<real>": { "js": ["outside-profile", "a list of lists of run-time length read whole other than by a reader of its rows (`Map`, `Filter`, `Length`, `Count`, `At`, `Flatten`, `FlatMap`, `Reduce`, `Fold`), as the result, as the value of a local, or as an argument of a parameter of that type"], "js-complex": ["outside-profile", "a list of lists of run-time length read whole other than by a reader of its rows (`Map`, `Filter`, `Length`, `Count`, `At`, `Flatten`, `FlatMap`, `Reduce`, `Fold`), as the result, as the value of a local, or as an argument of a parameter of that type"], "js-bigint": ["outside-profile", "a list of lists of run-time length read whole other than by a reader of its rows (`Map`, `Filter`, `Length`, `Count`, `At`, `Flatten`, `FlatMap`, `Reduce`, `Fold`), as the result, as the value of a local, or as an argument of a parameter of that type"], "interval": ["outside-profile", "a list of lists of run-time length (JavaScript only, outside the interval mode)"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "P1 t->[t,t] run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->(t,t^2) latex literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->(t,t^2) latex run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "P1 t->(t,t^2) latex run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->If(t>0,t,0) literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->If(t>0,t,0) run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 t->If(t>0,t,0) run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->5 literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->5 run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "P1 t->5 run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 calls g(t)+1, g:=t->2t literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 calls g(t)+1, g:=t->2t run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 calls g(t)+1, g:=t->2t run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 recursion r(t,n)=If(n<=0,t,2r(t,n-1)), n=3 literal list": { "js": ["unsettled-shape", "arms of two types"], "js-complex": ["unsettled-shape", "arms of two types"], "js-bigint": ["unsettled-shape", "arms of two types"], "interval": ["unsettled-shape", "arms of two types"], "glsl": ["unsettled-shape", "arms of two types"] },
  "P1 recursion r(t,n)=If(n<=0,t,2r(t,n-1)), n=3 run-time list<real>": { "js": ["unsettled-shape", "arms of two types"], "js-complex": ["unsettled-shape", "arms of two types"], "js-bigint": ["unsettled-shape", "arms of two types"], "interval": ["unsettled-shape", "arms of two types"], "glsl": ["outside-profile", "a list argument of `r` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "P1 recursion r(t,n)=If(n<=0,t,2r(t,n-1)), n=3 run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->Max(t) literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->Max(t) run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "the parameter `t` of `f` is not a scalar (`collection<any> | value`)"] },
  "P1 t->Max(t) run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": ["outside-profile", "the parameter `t` of `f` is not a scalar (`collection<any> | value`)"], "glsl": ["outside-profile", "the parameter `t` of `f` is not a scalar (`collection<any> | value`)"] },
  "P1 t->Length(t) literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->Length(t) run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "P1 t->Length(t) run-time real": { "js": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "js-complex": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "js-bigint": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "interval": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "P1 t->t+Length(t) literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->t+Length(t) run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "P1 t->t+Length(t) run-time real": { "js": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "js-complex": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "js-bigint": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "interval": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "P1 t->t*t literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->t*t run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 t->t*t run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->t^2 literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->t^2 run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 t->t^2 run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 t->Sin(t)+1 literal list": { "js": "equal", "js-complex": "equal", "js-bigint": ["bigint-lane", "`Sin` of `integer`, whose value is not an integer (the bigint mode)"], "interval": "equal", "glsl": "compiled" },
  "P1 t->Sin(t)+1 run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": ["bigint-lane", "`Sin` of `integer`, whose value is not an integer (the bigint mode)"], "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 t->Sin(t)+1 run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": ["bigint-lane", "`Sin` of `integer`, whose value is not an integer (the bigint mode)"], "interval": "equal", "glsl": "compiled" },
  "P1 Apply literal t->2t literal list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 Apply literal t->2t run-time list<real>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 Apply literal t->2t run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 (a,b)->If(a>0,b,0) a list b scalar literal": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 (a,b)->If(a>0,b,0) a list b scalar run-time": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 (a,b)->If(a>0,b,0) a scalar b list run-time": { "js": ["unsettled-shape", "arms of two types"], "js-complex": ["unsettled-shape", "arms of two types"], "js-bigint": ["unsettled-shape", "arms of two types"], "interval": ["unsettled-shape", "arms of two types"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 2 would take (the interpreter binds the list whole)"] },
  "P1 (a,b)->If(a>0,b,0) a scalar<0 b list run-time": { "js": ["unsettled-shape", "arms of two types"], "js-complex": ["unsettled-shape", "arms of two types"], "js-bigint": ["unsettled-shape", "arms of two types"], "interval": ["unsettled-shape", "arms of two types"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 2 would take (the interpreter binds the list whole)"] },
  "P1 (a,b)->a+b two run-time lists": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": ["outside-profile", "list arguments of `f` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "glsl": ["outside-profile", "list arguments of `f` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"] },
  "P1 (a,b)->a list a, b ignored list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 2 would take (the interpreter binds the list whole)"] },
  "P1 f(L)+1 for f:=t->2t": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P1 t->t^2 matrix run-time (R1)": { "js": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "js-complex": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "js-bigint": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "interval": ["outside-profile", "the input `Mx` of type `matrix<real>`"], "glsl": ["outside-profile", "the input `Mx` of type `matrix<real>`"] },
  "P1 t->t^2 matrix literal (R1)": { "js": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "js-complex": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "js-bigint": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "interval": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "glsl": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"] },
  "P1 t->2t on a point run-time": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "P1 empty list Length(s)": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": ["outside-profile", "an empty list"], "glsl": ["outside-profile", "an empty list"] },
  "P1 g(s)=5 on [1,2] (sec 3)": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "#665 Apply(Function(s,s,r),[1,2,3],[])": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": ["outside-profile", "an empty list"], "glsl": ["outside-profile", "an empty list"] },
  "#665 accumulator f(f,[1,2,3],[])": { "js": ["outside-profile", "a recursive call of `g`, on a cycle of calls with a record parameter or result"], "js-complex": ["outside-profile", "a recursive call of `g`, on a cycle of calls with a record parameter or result"], "js-bigint": ["outside-profile", "unknown) -> unknown"], "interval": ["outside-profile", "unknown) -> unknown"], "glsl": ["outside-profile", "unknown) -> unknown"] },
  "sec 3 p(x)=If(x>0,1,0) on [1,-1]": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "sec 3 q(u)=Length(u) on [3,4]": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "R9 written untyped g([3,4])": { "js": ["outside-profile", "a write to a name that is not a local"], "js-complex": ["outside-profile", "a write to a name that is not a local"], "js-bigint": ["outside-profile", "a write to a name that is not a local"], "interval": ["outside-profile", "a write to a name that is not a local"], "glsl": ["outside-profile", "a write to a name that is not a local"] },
  "R9 written untyped g(3)": { "js": ["outside-profile", "a write to a name that is not a local"], "js-complex": ["outside-profile", "a write to a name that is not a local"], "js-bigint": ["outside-profile", "a write to a name that is not a local"], "interval": ["outside-profile", "a write to a name that is not a local"], "glsl": ["outside-profile", "a write to a name that is not a local"] },
  "R10 CE-1697 untyped f([1,2,6],[1,2])": { "js": ["outside-profile", "a list where a scalar is required"], "js-complex": ["outside-profile", "a list where a scalar is required"], "js-bigint": ["outside-profile", "a list where a scalar is required"], "interval": ["outside-profile", "a list where a scalar is required"], "glsl": ["outside-profile", "a list where a scalar is required"] },
  "R10 CE-1697 n: broadcastable<integer> literal": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a recursive function (`u0_k`) on glsl"] },
  "R10 CE-1697 n: broadcastable<integer> run-time": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "the parameter `L` of `k` is not a scalar (`collection<number> | collection<tuple> | value`)"] },
  "P2 (s: integer)->5 on [5,5]": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 (s: integer)->5 on run-time list<integer>": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 (x: real)->x+1 on run-time list<real>": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 (u: real)->7 on (3,4) (Apply)": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 (u: real)->7 on (3,4) (direct)": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 declared (real)->real, g:=x->x+1, on run-time list": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 h2(v: tuple<number,number>) on list of points (R5)": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 h2(v: tuple<real,real>) on a run-time point": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P2 empty list at s: integer": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 number|list<number>: s+1 on [1,2]": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P2 number|list<number>: s+1 on matrix": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P2 list<real> param Sum on run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 bc<number> x+1 literal list": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 bc<number> x+1 run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 bc<number> x+1 run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 bc<number> x+1 tuple (1,2)": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P3 bc<number> x+1 run-time tuple": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P3 bc<number> x+1 matrix literal (cells)": { "js": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "js-complex": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "js-bigint": BIGINT, "interval": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "glsl": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"] },
  "P3 bc<number> x+1 matrix run-time (cells)": { "js": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "js-complex": ["outside-profile", "a list argument of `g` that is not a flat list (the compiled map takes a flat list only)"], "js-bigint": ["bigint-lane", "a real value: the bigint mode computes integers and booleans only"], "interval": ["outside-profile", "the input `Mx` of type `matrix<real>`"], "glsl": ["outside-profile", "the input `Mx` of type `matrix<real>`"] },
  "P3 bc<number> x+1 Range(1,5)": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 bc<number> set": { "js": ["outside-profile", "the operator `Set` is not supported by the compiler"], "js-complex": ["outside-profile", "the operator `Set` is not supported by the compiler"], "js-bigint": ["outside-profile", "the operator `Set` is not supported by the compiler"], "interval": ["outside-profile", "the operator `Set` is not supported by the compiler"], "glsl": ["outside-profile", "the operator `Set` is not supported by the compiler"] },
  "P3 bc<integer> empty list": { "js": ["unsettled-shape", "an argument of `g` of type `list<never>` beside a list that the call maps over (the interpreter zips it with the list when it is a list)"], "js-complex": ["unsettled-shape", "an argument of `g` of type `list<never>` beside a list that the call maps over (the interpreter zips it with the list when it is a list)"], "js-bigint": ["unsettled-shape", "an argument of `g` of type `list<never>` beside a list that the call maps over (the interpreter zips it with the list when it is a list)"], "interval": ["outside-profile", "an empty list"], "glsl": ["outside-profile", "an empty list"] },
  "P3 bc<integer> body 5 on run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 bc<real> x^2 + 1 named declared signature run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 (a: bc, b: number) lists at both": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P3 (a: bc, b: number) list, 10": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 (a: bc, b: number) run-time list, run-time real": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 (a: bc, b: number) run-time lists at both": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P3 (L: list<real> whole, n: bc<real>) literal": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 (L: list<real> whole, n: bc<real>) run-time": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 two bc equal lengths literal": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 two bc lengths 3 and 2 literal": { "js": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "js-complex": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "js-bigint": BIGINT, "interval": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "glsl": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"] },
  "P3 two bc run-time equal lengths": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "glsl": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"] },
  "P3 two bc run-time unequal lengths": { "js": "caveat", "js-complex": "caveat", "js-bigint": BIGINT, "interval": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "glsl": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"] },
  "P3 two bc tuple beside list": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P3 two bc run-time tuple beside run-time list": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P3 two bc tuple and scalar": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "P3 bc<value> Length one rank literal": { "js": ["outside-profile", "a list of elements of two types given to the parameter `x` of `g`, which maps over a list (the interpreter maps the function over the list)"], "js-complex": ["outside-profile", "a list of elements of two types given to the parameter `x` of `g`, which maps over a list (the interpreter maps the function over the list)"], "js-bigint": ["outside-profile", "elements of two types"], "interval": ["outside-profile", "elements of two types"], "glsl": ["outside-profile", "elements of two types"] },
  "P3 bc<value> 2x flat list run-time": { "js": ["unsettled-shape", "the parameter `x` of `g` is not a scalar (`value`)"], "js-complex": ["unsettled-shape", "the parameter `x` of `g` is not a scalar (`value`)"], "js-bigint": ["unsettled-shape", "the parameter `x` of `g` is not a scalar (`value`)"], "interval": ["unsettled-shape", "the parameter `x` of `g` is not a scalar (`value`)"], "glsl": ["unsettled-shape", "the parameter `x` of `g` is not a scalar (`value`)"] },
  "P3 bc<value> Sum(x) matrix run-time (rows)": { "js": ["unsettled-shape", "the parameter `x` of `g` is not a scalar (`value`)"], "js-complex": ["unsettled-shape", "the parameter `x` of `g` is not a scalar (`value`)"], "js-bigint": ["unsettled-shape", "the parameter `x` of `g` is not a scalar (`value`)"], "interval": ["outside-profile", "the input `Mx` of type `matrix<real>`"], "glsl": ["outside-profile", "the input `Mx` of type `matrix<real>`"] },
  "P3 bc<number|list<number>> Length one rank": { "js": ["outside-profile", "a list of elements of two types given to the parameter `s` of `g`, which maps over a list (the interpreter maps the function over the list)"], "js-complex": ["outside-profile", "a list of elements of two types given to the parameter `s` of `g`, which maps over a list (the interpreter maps the function over the list)"], "js-bigint": ["outside-profile", "elements of two types"], "interval": ["outside-profile", "elements of two types"], "glsl": ["outside-profile", "elements of two types"] },
  "P3 bc<tuple<number,number>> list of points literal": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 bc<tuple<number,number>> list of points run-time": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "P3 bc<tuple<number,number>> point run-time": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 bc<string> (s,s) on \"abc\"": { "js": ["outside-profile", "the result of `h` is not a scalar (`tuple<string, string>`)"], "js-complex": ["outside-profile", "the result of `h` is not a scalar (`tuple<string, string>`)"], "js-bigint": ["outside-profile", "the result of `h` is not a scalar (`tuple<string, string>`)"], "interval": ["outside-profile", "text compiles on javascript only"], "glsl": ["outside-profile", "text compiles on javascript only"] },
  "P3 optional bc left out": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "P3 overload set with bc clause binds whole": { "js": ["outside-profile", "`m` is not the library operator here (a user definition)"], "js-complex": ["outside-profile", "`m` is not the library operator here (a user definition)"], "js-bigint": ["outside-profile", "`m` is not the library operator here (a user definition)"], "interval": ["outside-profile", "`m` is not the library operator here (a user definition)"], "glsl": ["outside-profile", "`m` is not the library operator here (a user definition)"] },
  "P3 Apply literal (x: bc<real>) -> x^2 on run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 bc<real> called through untyped wrapper w(t)=g(t)+1": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 bc<real> body Max(x, 2) on run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 bc<real> body (x, x^2) on run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "P3 variadic host bc<number>+": { "js": ["outside-profile", "a call of the function `vv` of the host, of type `vector<2>`, not real, integer, boolean or nothing"], "js-complex": ["outside-profile", "a call of the function `vv` of the host, of type `vector<2>`, not real, integer, boolean or nothing"], "js-bigint": ["outside-profile", "a call of the function `vv` of the host, on this target"], "interval": ["outside-profile", "a call of the function `vv` of the host, on this target"], "glsl": ["outside-profile", "a call of the function `vv` of the host, on this target"] },
  "P3 host (x: bc<number>, y: number) run-time list": { "js": ["outside-profile", "a call of the function `hv` of the host, of type `list<number>`, not real, integer, boolean or nothing"], "js-complex": ["outside-profile", "a call of the function `hv` of the host, of type `list<number>`, not real, integer, boolean or nothing"], "js-bigint": ["outside-profile", "a call of the function `hv` of the host, on this target"], "interval": ["outside-profile", "a call of the function `hv` of the host, on this target"], "glsl": ["outside-profile", "a call of the function `hv` of the host, on this target"] },
  "P3 host (x: bc<number>, y: number) scalar": { "js": ["outside-profile", "a call of the function `hv` of the host, of type `number`, not real, integer, boolean or nothing"], "js-complex": ["outside-profile", "a call of the function `hv` of the host, of type `number`, not real, integer, boolean or nothing"], "js-bigint": ["outside-profile", "a call of the function `hv` of the host, on this target"], "interval": ["outside-profile", "a call of the function `hv` of the host, on this target"], "glsl": ["outside-profile", "a call of the function `hv` of the host, on this target"] },
  "S6 f(t)=(t,t^2) f([1,2])": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "S6 f(t)=(t,t^2) f(3)": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "S6 f(t)=(t,t^2) f((1,2))": { "js": ["outside-profile", "`Power` of a tuple: its value on a tuple is not its value on a list"], "js-complex": ["outside-profile", "`Power` of a tuple: its value on a tuple is not its value on a list"], "js-bigint": ["outside-profile", "`Power` of a tuple: its value on a tuple is not its value on a list"], "interval": ["outside-profile", "of a tuple: its value on a tuple is not its value on a list"], "glsl": ["outside-profile", "`Power` of a tuple: its value on a tuple is not its value on a list"] },
  "S6 f(t)=(t,t^2) f(L) run-time": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "S6 f(t)=(t,t^2) f(a) run-time": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "S6 h(t: real|list<real>)=(t,t^2) h([1,2])": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "S6 h(t: real|list<real>)=(t,t^2) h(3)": { "js": "equal", "js-complex": "equal", "js-bigint": ["outside-profile", "the parameter `t` of `h` is not a scalar (`list<real> | real`)"], "interval": ["outside-profile", "the parameter `t` of `h` is not a scalar (`list<real> | real`)"], "glsl": ["outside-profile", "the parameter `t` of `h` is not a scalar (`list<real> | real`)"] },
  "S6 F_1(x,y,z)=(-y,z,x) three lists": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "S6 F_1 three run-time lists": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal","glsl": ["outside-profile", "a list argument of `F_1` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "S6 (s,u)->(s,u) unequal lists zip": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "S6 (s,u)->(s,u) run-time unequal lists zip": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal","glsl": ["outside-profile", "a list argument of `z` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "S6 (s,u)->(s,u) list and scalar run-time": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `z` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "S6 Q=a->(2a,3a) Q((1,2))": { "js": ["outside-profile", "a component that is a point or a list of lists"], "js-complex": ["outside-profile", "a component that is a point or a list of lists"], "js-bigint": ["outside-profile", "a component that is a point or a list of lists"], "interval": ["outside-profile", "a component that is a point or a list of lists"], "glsl": ["outside-profile", "a component that is a point or a list of lists"] },
  "S6 DefineFunction h=(s,2s) h([1,2])": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "S6 g(f([1,2])) g(u)=u": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "S6 f(t)=(t, Sum(t)) Desmos (d) run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "S6 (L, 5) Desmos (c) run-time list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "S6 g(a,b)=a+b g([1,2],10) Desmos (e)": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "S6 PointList(z, (5,6)) z: real|list<real>": { "js": ["outside-profile", "the input `zx` of type `list<real> | real`"], "js-complex": ["outside-profile", "the input `zx` of type `list<real> | real`"], "js-bigint": ["outside-profile", "the input `zx` of type `integer | list<integer>`"], "interval": ["outside-profile", "the input `zx` of type `list<real> | real`"], "glsl": ["outside-profile", "the input `zx` of type `list<real> | real`"] },
  "X (a,k)->If(a>0,k a,0) a list k real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "X (a,b)->If(a>0,b,0) both lists": { "js": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-complex": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-bigint": ["outside-profile", "list arguments of `f` whose lengths are not settled equal, one of them read only in a branch of a conditional (the interpreter compares the lengths only where an element selects the branch)"], "interval": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "glsl": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"] },
  "X (a,b)->If(b>0,a,0) a list b real>0": { "js": ["unsettled-shape", "arms of two types"], "js-complex": ["unsettled-shape", "arms of two types"], "js-bigint": ["unsettled-shape", "arms of two types"], "interval": ["unsettled-shape", "arms of two types"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X (a,b)->If(b>0,a,0) a list b real<0": { "js": ["unsettled-shape", "arms of two types"], "js-complex": ["unsettled-shape", "arms of two types"], "js-bigint": ["unsettled-shape", "arms of two types"], "interval": ["unsettled-shape", "arms of two types"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X Which(a>0,b,a<0,-b,True,0) a list b real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "X nested k(a,b)+1, k=If(a>0,b,0), a list b real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "X nested k(b,a)+1 swapped, k=If(a>0,b,0), a list b real": { "js": ["unsettled-shape", "arms of two types"], "js-complex": ["unsettled-shape", "arms of two types"], "js-bigint": ["unsettled-shape", "arms of two types"], "interval": ["unsettled-shape", "arms of two types"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X untyped wrapper w(t)=h3(t) over list of points": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "X (p: bc<tuple>, s: real) -> s p[1] list of points": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "X bc<tuple> SHIFT point result list of points": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "X bc<tuple> SHIFT literal list of points": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "X bc<tuple> SHIFT point": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "X (p: bc<tuple>, t: bc<real>) equal lengths": { "js": "equal", "js-complex": "equal", "js-bigint": ["bigint-lane", "t: a real value: the bigint mode computes integers and booleans only"], "interval": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "glsl": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"] },
  "X (p: bc<tuple>, t: bc<real>) unequal lengths": { "js": "caveat", "js-complex": "caveat", "js-bigint": ["bigint-lane", "t: a real value: the bigint mode computes integers and booleans only"], "interval": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "glsl": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"] },
  "X (p: bc<tuple>, t: bc<real>) point and list": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "X (p: bc<tuple>, t: bc<real>) list of points and scalar": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "X (p: bc<tuple>, t: bc<real>) literal points and literal list": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": "compiled" },
  "X (p: bc<tuple>, t: bc<real>) literal points, literal list of 3": { "js": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "js-complex": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "js-bigint": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "interval": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"], "glsl": ["outside-profile", "list arguments of `g` whose lengths are not one value (lists of different lengths give incompatible-dimensions)"] },
  "X f(t)=(t,t^2): f(L) + (1,1)": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X f(t)=(t,t^2): f(L)[2]": { "js": "equal", "js-complex": "equal", "js-bigint": ["outside-profile", "an index that can be out of range, of a list of booleans, of complex numbers or of lists"], "interval": ["outside-profile", "an index that can be out of range, of a list of booleans, of complex numbers or of lists"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X f(t)=(t,t^2): Length(f(L))": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X f(t)=(t,1) list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X f(t)=(t,t^2) list<integer>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X f(t)=(t,t^2) matrix": { "js": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"], "js-complex": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"], "js-bigint": ["outside-profile", "`t` of type `number` other than in an element read `t`[i][j] or as an argument of a parameter of that type"], "interval": ["outside-profile", "the input `Mx` of type `matrix<real>`"], "glsl": ["outside-profile", "the input `Mx` of type `matrix<real>`"] },
  "X f(t)=(t,t^2): f(a) and f(L) in one program": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X PointList(t, Sum(t)) mathjson list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "X t->If(t>0,t,[t]) list": { "js": ["outside-profile", "a list where a scalar is required"], "js-complex": ["outside-profile", "a list where a scalar is required"], "js-bigint": ["outside-profile", "a list where a scalar is required"], "interval": ["outside-profile", "a list where a scalar is required"], "glsl": ["unsettled-shape", "arms of two types"] },
  "X t->Reverse(t) list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`indexed_collection<any>`)"] },
  "X t->t/Sum(t) list": { "js": "equal", "js-complex": "equal", "js-bigint": ["bigint-lane", "a quotient of a value that is not a scalar integer (the bigint mode)"], "interval": "equal", "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "X t->t-Mean(t) list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "the parameter `t` of `f` is not a scalar (`collection<number> | collection<tuple> | value`)"] },
  "X t->t/Sum(t): f(L)[1] + f(a)": { "js": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "js-complex": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "js-bigint": ["bigint-lane", "a quotient of a value that is not a scalar integer (the bigint mode)"], "interval": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"], "glsl": ["unsettled-shape", "the parameter `t` of `f` is not a scalar (`collection`)"] },
  "X t->2t: Length(f(L)) + f(a)": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "X t->t^2 list<integer>": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "X g(u)=u on list of points": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "X g(u)=u + (1,0) on list of points": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "X g(u)=Length(u) on list of points": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "X g(u)=2u on list of points": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list of rank 2 on glsl"] },
  "X g(u)=u[1] on list of points": { "js": "equal", "js-complex": "equal", "js-bigint": ["outside-profile", "an index that can be out of range, of a list of booleans, of complex numbers or of lists"], "interval": ["outside-profile", "an index that can be out of range, of a list of booleans, of complex numbers or of lists"], "glsl": ["outside-profile", "an index that can be out of range, of a list of booleans, of complex numbers or of lists"] },
  "X (a,b)->a+b list and point": { "js": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-complex": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "js-bigint": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "interval": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"], "glsl": ["static-type-error", "a sub-expression of the static type error (an error of the canonical form)"] },
  "X bc<number> Sum(g(L))": { "js": "equal", "js-complex": "equal", "js-bigint": BIGINT, "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "X bc<number> g over list of points": { "js": ["outside-profile", "a list argument of `g` (the interpreter maps the function over the list)"], "js-complex": ["outside-profile", "a list argument of `g` (the interpreter maps the function over the list)"], "js-bigint": BIGINT, "interval": ["outside-profile", "a list argument of `g` (the interpreter maps the function over the list)"], "glsl": ["outside-profile", "a list argument of `g` (the interpreter maps the function over the list)"] },
  "X bc<real> g in untyped wrapper with a list of points": { "js": ["outside-profile", "a list argument of `g` (the interpreter maps the function over the list)"], "js-complex": ["outside-profile", "a list argument of `g` (the interpreter maps the function over the list)"], "js-bigint": BIGINT, "interval": ["outside-profile", "a list argument of `g` (the interpreter maps the function over the list)"], "glsl": ["outside-profile", "a list argument of `g` (the interpreter maps the function over the list)"] },
  "X (a,b)->If(a>0,b,0) both lists unequal": { "js": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-complex": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-bigint": ["outside-profile", "list arguments of `f` whose lengths are not settled equal, one of them read only in a branch of a conditional (the interpreter compares the lengths only where an element selects the branch)"], "interval": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "glsl": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"] },
  "X (a,b)->If(a>0,b,0) literal lists unequal": { "js": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-complex": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-bigint": ["outside-profile", "list arguments of `f` whose lengths are not settled equal, one of them read only in a branch of a conditional (the interpreter compares the lengths only where an element selects the branch)"], "interval": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "glsl": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"] },
  "X (a,b)->If(a>0,b,a) both lists": { "js": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-complex": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-bigint": ["outside-profile", "list arguments of `f` whose lengths are not settled equal, one of them read only in a branch of a conditional (the interpreter compares the lengths only where an element selects the branch)"], "interval": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "glsl": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"] },
  "X (a,b)->If(b>0,a,0) both lists": { "js": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-complex": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-bigint": ["outside-profile", "list arguments of `f` whose lengths are not settled equal, one of them read only in a branch of a conditional (the interpreter compares the lengths only where an element selects the branch)"], "interval": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "glsl": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"] },
  "X Which(a>0,b,True,c) a list, b list, c real": { "js": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-complex": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "js-bigint": ["outside-profile", "list arguments of `f` whose lengths are not settled equal, one of them read only in a branch of a conditional (the interpreter compares the lengths only where an element selects the branch)"], "interval": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"], "glsl": ["outside-profile", "whose lengths are not settled equal, one of them read only in a branch of a conditional"] },
  "X Which(a>0,b,c>0,1,True,0) a list, c real": { "js": ["outside-profile", "a list where a scalar is required"], "js-complex": ["outside-profile", "a list where a scalar is required"], "js-bigint": ["outside-profile", "a list where a scalar is required"], "interval": ["outside-profile", "a list where a scalar is required"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X piecewise t->Which(t>0,t,True,0) latex list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
  "X piecewise t->Which(t>0,t,True,0) latex real": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": "compiled" },
  "X Which(True, t) list": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X Which(True,0.5,t>0,t) list": { "js": ["outside-profile", "a list where a scalar is required"], "js-complex": ["outside-profile", "a list where a scalar is required"], "js-bigint": ["bigint-lane", "a number that is not an integer (the bigint mode)"], "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X (a,b)->Which(True,b,a>0,1) a list b=4": { "js": ["outside-profile", "a list where a scalar is required"], "js-complex": ["outside-profile", "a list where a scalar is required"], "js-bigint": ["outside-profile", "a list where a scalar is required"], "interval": "equal", "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X If(t>0,g(t),0), g:=x+Random() broadcastable": { "js": ["outside-profile", "a list where a scalar is required"], "js-complex": ["outside-profile", "a list where a scalar is required"], "js-bigint": ["outside-profile", "a list where a scalar is required"], "interval": ["outside-profile", "a list where a scalar is required"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X If(t>0,t+Random(),0)": { "js": ["outside-profile", "a list where a scalar is required"], "js-complex": ["outside-profile", "a list where a scalar is required"], "js-bigint": ["outside-profile", "a list where a scalar is required"], "interval": ["outside-profile", "a list where a scalar is required"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X t->g(g(t)), g:=x+Random() broadcastable": { "js": ["unsettled-shape", "an argument of `g` of type `broadcastable<real>` beside a list that the call maps over"], "js-complex": ["unsettled-shape", "an argument of `g` of type `broadcastable<real>` beside a list that the call maps over"], "js-bigint": BIGINT, "interval": ["unsettled-shape", "an argument of `g` of type `broadcastable<real>` beside a list that the call maps over"], "glsl": ["outside-profile", "a list argument of `f` that the scalar parameter 1 would take (the interpreter binds the list whole)"] },
  "X (a,b)->If(a>0,b,0) both lists unequal, arm not reached": { "js": ["outside-profile", "whose lengths are not settled equal"], "js-complex": ["outside-profile", "whose lengths are not settled equal"], "js-bigint": ["outside-profile", "list arguments of `f` whose lengths are not settled equal, one of them read only in a branch of a conditional (the interpreter compares the lengths only where an element selects the branch)"], "interval": ["outside-profile", "whose lengths are not settled equal"], "glsl": ["outside-profile", "whose lengths are not settled equal"] },
  "X (a,b)->If(a>0,b,0) one list twice": { "js": "equal", "js-complex": "equal", "js-bigint": "equal", "interval": "equal", "glsl": ["outside-profile", "it needs a stated length (an input declared `list<real^n>`) on glsl"] },
};

/** The interpreter's value: an array for a list or a tuple. */
function plain(v: any): any {
  if (v.operator === 'Error') {
    const code = v.ops[0];
    return {
      error: code.operator === 'ErrorCode' ? code.ops[0].string : code.string,
    };
  }
  if (v.operator === 'List' || v.operator === 'Tuple') return v.ops.map(plain);
  if (v.isCollection && v.isFiniteCollection && v.operator !== 'Set')
    return [...v.each()].map(plain);
  if (v.symbol === 'True') return true;
  if (v.symbol === 'False') return false;
  if (typeof v.string === 'string') return v.string;
  if (v.isNumberLiteral) return v.im !== 0 ? { re: v.re, im: v.im } : v.re;
  return { expr: v.toString() };
}

/** The bigint mode: the interpreter's exact value (before `N()`) as the
 *  code of the mode gives it, a `bigint` for an integer, a `boolean`, and an
 *  array for a list or a tuple of them; `undefined` for another value. */
function exactValue(v: any): unknown {
  if (v.operator === 'List' || v.operator === 'Tuple') {
    const xs = v.ops.map(exactValue);
    return xs.every((x: unknown) => x !== undefined) ? xs : undefined;
  }
  if (v.symbol === 'True') return true;
  if (v.symbol === 'False') return false;
  if (v.isNumberLiteral && v.isInteger === true) return toBigint(v);
  return undefined;
}

const exactValues = new Map<string, unknown>();
function interpreterExactValue(row: Row): unknown {
  if (!exactValues.has(row.name))
    exactValues.set(
      row.name,
      exactValue(engineFor(row, true).box(row.expr).evaluate())
    );
  return exactValues.get(row.name);
}

/** The compiled value, with a number for a bigint and `{ lo, hi }` for an
 *  interval. */
function plainRun(v: any): any {
  if (typeof v === 'bigint') return Number(v);
  if (Array.isArray(v)) return v.map(plainRun);
  if (v && typeof v === 'object') {
    if (v.kind === 'interval') return { lo: v.value.lo, hi: v.value.hi };
    if ('re' in v && 'im' in v)
      return v.im === 0 ? v.re : { re: v.re, im: v.im };
    if (v.kind !== undefined) return { kind: v.kind, value: v.value };
  }
  return v;
}

const close = (a: number, b: number) =>
  a === b || Math.abs(a - b) <= 1e-9 * Math.max(1, Math.abs(a), Math.abs(b));

function same(interp: any, comp: any): boolean {
  if (
    comp &&
    typeof comp === 'object' &&
    'lo' in comp &&
    typeof interp === 'number'
  )
    return comp.lo - 1e-9 <= interp && interp <= comp.hi + 1e-9;
  if (Array.isArray(interp))
    return (
      Array.isArray(comp) &&
      interp.length === comp.length &&
      interp.every((x, i) => same(x, comp[i]))
    );
  if (typeof interp === 'number')
    return typeof comp === 'number' && close(interp, comp);
  if (typeof interp === 'boolean')
    return comp === interp || comp === (interp ? 1 : 0);
  if (typeof interp === 'string') return interp === comp;
  return JSON.stringify(interp) === JSON.stringify(comp);
}

/** A value that compiled code may give where the interpreter gives an
 *  error. */
function caveatValue(comp: any): boolean {
  if (comp === undefined || comp === null) return true;
  if (typeof comp === 'number')
    return Number.isNaN(comp) || comp === 0 || !Number.isFinite(comp);
  return (
    typeof comp === 'object' &&
    comp.kind !== undefined &&
    comp.kind !== 'interval'
  );
}

function engineFor(row: Row, assign: boolean, bigint = false): ComputeEngine {
  const ce = new ComputeEngine();
  row.setup(ce);
  for (const [name, [type, value]] of Object.entries(row.inputs ?? {})) {
    ce.declare(name, bigint ? type.replace(/real/g, 'integer') : type);
    if (assign) ce.assign(name, ce.box(toJson(value)));
  }
  return ce;
}

const interpreted = new Map<string, any>();
function interpreterValue(row: Row): any {
  if (!interpreted.has(row.name)) {
    const v = engineFor(row, true).box(row.expr).evaluate();
    interpreted.set(row.name, plain(v.operator === 'Error' ? v : v.N()));
  }
  return interpreted.get(row.name);
}

let warn: jest.SpyInstance;
beforeAll(() => {
  warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
});
afterAll(() => warn.mockRestore());

test('each program has an expectation on each target', () => {
  expect(rows.map((r) => r.name).sort()).toEqual(Object.keys(EXPECTED).sort());
});

describe.each(TARGETS.map((t) => [t.id, t] as const))('on %s', (id, target) => {
  test.each(rows.map((r) => [r.name, r] as const))('%s', (_, row) => {
    const expected = EXPECTED[row.name][id];
    const ce = engineFor(row, false, id === 'js-bigint');
    let result: any;
    let error: any;
    try {
      result = compile(ce.box(row.expr), {
        to: target.to,
        ...('mode' in target ? { mode: target.mode } : {}),
        fallback: false,
      } as never);
    } catch (e) {
      error = e;
    }
    if (Array.isArray(expected)) {
      expect(error?.diagnostic?.code).toBe(expected[0]);
      expect(String(error?.message)).toContain(expected[1]);
      return;
    }
    if (error) throw error;
    expect(result.success).toBe(true);
    if (expected === 'compiled') return;
    const vars: Record<string, any> = {};
    for (const [name, [, value]] of Object.entries(row.inputs ?? {}))
      vars[name] =
        id === 'js-bigint' && Number.isInteger(value)
          ? BigInt(value)
          : toRun(value);
    const interp = interpreterValue(row);
    if (expected === 'caveat') {
      expect(interp).toHaveProperty('error');
      let comp: any;
      try {
        comp = plainRun(result.run(vars));
      } catch {
        return;
      }
      expect(caveatValue(comp)).toBe(true);
      return;
    }
    const raw = result.run(vars);
    // The bigint mode gives the interpreter's integer exactly, as a
    // `bigint`, and a boolean as a `boolean`.
    if (id === 'js-bigint') {
      const exact = interpreterExactValue(row);
      if (exact !== undefined) {
        expect(raw).toEqual(exact);
        return;
      }
    }
    const comp = plainRun(raw);
    if (!same(interp, comp))
      throw new Error(
        `compiled ${JSON.stringify(comp)}, interpreter ${JSON.stringify(interp)}`
      );
  });
});
