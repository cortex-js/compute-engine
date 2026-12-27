import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

describe('Closed substitutions in machine programs', () => {
  test.each([
    {
      source: `price(t,u)=t^3*u+2*t
let g=price(x,y)
atPoint(e)=replaceAll(evaluate(e),Rule(y,5),Rule(x,3))
let d=D(evaluate(g),x)
let r=atPoint(D(evaluate(g),x))+1
[atPoint(g),atPoint(d),r,atPoint(-D(evaluate(g),x)),atPoint(D(evaluate(g),x,x)),atPoint(D(evaluate(g),y,x))]`,
      expected: [141, 137, 138, -137, 90, 27],
    },
    {
      source: `const g=x^2*y
function sample(t,e){replaceAll(evaluate(e),Rule(x,t),Rule(y,2))}
[sample(3,g+1),sample(4,D(evaluate(g),x)),sample(5,D(evaluate(g),y))]`,
      expected: [19, 16, 25],
    },
    {
      source: `const ys = [a+b, 2*a-b]
function p(e){ replaceAll(evaluate(e), Rule(a,2), Rule(b,3)) }
function q(e){ replaceAll(evaluate(e), [Rule(b,4), Rule(a,1)]) }
[p(ys), q(ys), replaceAll(evaluate(t^2), Rule(t,3))]`,
      expected: [[5, 1], [5, -2], 9],
    },
    {
      source: `const g = x^3 / 6 + y*x^2 / 2
const dg = D(evaluate(g),x,x)
replaceAll(evaluate(dg), Rule(y,4), Rule(x,2))`,
      expected: 6,
    },
    {
      source:
        'replaceAll(evaluate(D(evaluate(x^3*y^2),x,y)), [Rule(y,2),Rule(x,1)])',
      expected: 12,
    },
    {
      source: `const g = x^2
const v = replaceAll(evaluate(g), Rule(x,3)) + 1
v`,
      expected: 10,
    },
  ])('agrees on $source', ({ source, expected }) => {
    const ce = new ComputeEngine({ precision: 'machine' });
    ce.jit = 'off';
    const result = executeEpsil(ce, source, { mode: 'interpret' });
    expect(result.diagnostics).toEqual([]);
    const list = (v: unknown): unknown =>
      Array.isArray(v) ? ['List', ...v.map(list)] : v;
    expect(result.value.json).toEqual(list(expected));
    const unit = compileEpsil(source, { structured: true });
    if (unit.kind !== 'compiled') throw Error(unit.message);
    const entry = unit.program.link({
      log: (line) => {
        throw Error(line);
      },
    });
    expect(entry.run()).toEqual(expected);
    expect(entry.run()).toEqual(expected);
  });

  test.each([
    'replaceAll(evaluate(x), Rule(x,1), Rule(x,2))',
    '[replaceAll(evaluate(x+y), Rule(x,1)), replaceAll(evaluate(y), Rule(y,1))]',
    `const g = x^2+y
function atPoint(e){ replaceAll(evaluate(e), Rule(x,3)) }
[atPoint(g), replaceAll(evaluate(y), Rule(y,1))]`,
    `const g = x^2
replaceAll(evaluate(x), Rule(x,g))`,
    `const ys = [x^2]
replaceAll(evaluate(ys), Rule(x,ys))`,
    `const g = x^2
replaceAll(evaluate(g), Rule(x,2))
print(g)`,
  ])('declines unproven substitution or escaping formula: %s', (source) => {
    expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
  });
});

test.each([
  `let k = 0
function tick(x) scope { k = 10*k+x
x }
let v = replaceAll(evaluate(a-b), Rule(b,tick(2)), Rule(a,tick(3)))
[k,v]`,
  'replaceAll(evaluate(a+2),Rule(a,[1,2]))',
  'let t=[1,2]\nprint(1)\nreplaceAll(evaluate(a+2),Rule(a,t))',
  'let t=1+i\nprint(1)\nreplaceAll(evaluate(a+2),Rule(a,t))',
  'replaceAll(evaluate(a^2),Rule(a,1+i))',
  'replaceAll(evaluate((a,a+1)),Rule(a,3))',
  'replaceAll(evaluate([[a,1],[0,a]]^2),Rule(a,3))',
  'function tick(x) console {print(x)\nx}\nreplaceAll(evaluate(a),Rule(b,tick(3)),Rule(a,2))',
])(
  'declines unsupported rule domains, shapes and lazy effects for %s',
  (source) => {
    expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
  }
);

describe('symbolic arguments to substitution helpers', () => {
  const header = `print(1)
const g=x^3
atPoint(e)=replaceAll(evaluate(e),Rule(x,3))
`;
  test.each([
    'let alias=atPoint\nalias(D(evaluate(g),x))',
    'function tick() scope console {print(2)\n1}\natPoint(g+tick())',
    'function drop(t,u){t}\natPoint(drop(g,print(2)))',
    'let t=1\nt=2\natPoint(g+t)',
    'atPoint(D(evaluate(g),x))\nprint(g)',
    'function leak(e){[replaceAll(evaluate(e),Rule(x,3)),e]}\nleak(g+1)',
    'atPoint(g+y)\nreplaceAll(evaluate(y),Rule(y,1))',
  ])('declines before output for %s', (body) => {
    expect(compileEpsil(header + body, { structured: true }).kind).toBe('declined');
  });
});

test.each([
  [
    'price(t,u)=ln(t/u)/sqrt(t)\nlet g=price(x,y)\nat(e)=replaceAll(evaluate(e),Rule(x,4),Rule(y,4))\nat(D(evaluate(g),x))',
    0.125,
  ],
  [
    'opt(p)=p/2\ng(t,p)=p*t-t^2\nsimplify(replaceAll(evaluate(D(g(t,p),t)),Rule(t,opt(p))))',
    0,
  ],
  ['let g=sin(x-y)\nreplaceAll(evaluate(g),Rule(y,1),Rule(x,3))', Math.sin(2)],
  ['let g=cos(x)\nreplaceAll(evaluate(g),Rule(x,2))', Math.cos(2)],
  [
    'let p=sin(x)\nlet g=exp(p)\nreplaceAll(evaluate(g),Rule(x,2))',
    Math.exp(Math.sin(2)),
  ],
  [
    'let g=sin(x)\nreplaceAll(evaluate(D(evaluate(g),x)),Rule(x,2))',
    Math.cos(2),
  ],
  ['let p=x^2\nlet a=integrate(evaluate(p),(x,0,1))\nsin(a)', Math.sin(1 / 3)],
  [
    'let p=x^2\nlet a=integrate(evaluate(p),(x,0,1))\nlet s=sin(a)\nlet v=s\nv',
    Math.sin(1 / 3),
  ],
  [
    'let p=x^2\nlet a=integrate(evaluate(p),(x,0,1))\nlet t=[a,a]\nlet s=sin(t)\ns[1]',
    Math.sin(1 / 3),
  ],
  [
    'let p=x^2\nlet a=integrate(evaluate(p),(x,0,1))\nlet c=erf(a)\nlet g=c*x\nreplaceAll(evaluate(g),Rule(x,2))',
    0.7252962235321259,
  ],
  ['let g=erf(x)\nreplaceAll(evaluate(g),Rule(x,1))', 0.8427007929497149],
])('closes a scalar formula before entry in %s', (source, expected) => {
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics).toEqual([]);
  expect(result.value.N().re).toBeCloseTo(expected, 14);
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  const entry = unit.program.link();
  expect(entry.run()).toBeCloseTo(expected, 14);
  expect(entry.run()).toBeCloseTo(expected, 14);
});

test.each([
  'let p=x^2\nlet a=integrate(evaluate(p),(x,0,1))\nlet s=sin(a)\nprint(s)',
  'let g=sin(x+y)\nreplaceAll(evaluate(g),Rule(x,1))',
  'let g=cos(x)\n[replaceAll(evaluate(g),Rule(x,1)),g]',
  'replaceAll(evaluate(ln(x)),Rule(x,0))',
  'let g=sqrt(x)\nreplaceAll(evaluate(g),Rule(x,-1))',
  'let g=x/x\nreplaceAll(evaluate(g),Rule(x,0))',
  'let g=1/x\n[replaceAll(evaluate(g),Rule(x,2)),replaceAll(evaluate(g),Rule(x,0))]',
  'let g=ln(x)\nf(t)=replaceAll(evaluate(g),Rule(x,t))\nf(2)',
  'opt(p)=p\ng(t,p)=p*t-t^2\nsimplify(replaceAll(evaluate(D(g(t,p),t)),Rule(t,opt(p))))',
  'function opt(p) console {print(p)\np}\nsimplify(replaceAll(evaluate(D(t^2,t)),Rule(t,opt(p))))',
])('declines unverified domains and open identities in %s', (source) => {
  expect(compileEpsil(source, { structured: true }).kind).toBe('declined');
});

test('threads a unary call over a list of formulas', () => {
  const source =
    'let t=[x,x+1]\nlet s=sin(t)\nreplaceAll(evaluate(s),Rule(x,2))';
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const result = executeEpsil(ce, source, { mode: 'interpret' });
  expect(result.diagnostics).toEqual([]);
  const expected = [Math.sin(2), Math.sin(3)];
  expect(result.value.N().json).toEqual(['List', ...expected]);
  const unit = compileEpsil(source, { structured: true });
  if (unit.kind !== 'compiled') throw Error(unit.message);
  expect(unit.program.link().run()).toEqual(expected);
});
