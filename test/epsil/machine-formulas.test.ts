import { ComputeEngine, executeEpsil } from '../../src/epsil.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

describe('Closed substitutions in machine programs', () => {
  test.each([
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
