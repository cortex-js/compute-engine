import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compile';
import {
  executeEpsil,
  executeEpsilAsync,
} from '../../../../src/epsil/execute-epsil';

describe.each(['sync', 'async'])('Polynomial values (%s)', (mode) => {
  const execute = mode === 'async' ? executeEpsilAsync : executeEpsil;
  async function run(source: string) {
    const result = await execute(new ComputeEngine(), source, {
      mode: 'interpret',
    });
    expect(result.diagnostics).toEqual([]);
    return result.value!.toString();
  }

  test('factor construction preserves a letter and resolves an ordinary addend', async () => {
    expect(
      await run(`let k=7
let p=factor(k+1,k)
let q=factor(p^2-1)
let r=factor((p+k)^2-1)
[p, q, evaluate(q), evaluate(r), factor(k^2-1)]`)
    ).toBe('[k + 1,k * (k + 2),63,224,48]');
  });

  test('a letter by itself opens in the requested scope', async () => {
    expect(
      await run(`let k=7
let p=factor(k,k)
function g(k) { evaluate(p) }
k=100
[p, p+k, g(2), g(3), evaluate(p)]`)
    ).toBe('[k,k + 100,2,3,100]');
  });

  test('each explicit request opens one layer, including under N', async () => {
    expect(
      await run(`let k=7
let p=factor(k,k)
let q=factor(p,p)
[q,evaluate(q),evaluate(evaluate(q)),N(p),N(evaluate(p)),evaluate(N(p))]`)
    ).toBe('[p,k,7,k,7,7]');
  });

  test('a formula stays a value in a callback and as an inserted operand', async () => {
    expect(
      await run(`let k=7
let p=factor(k+1,k)
[p-p, (k=>p+k)(1), map(z=>p+z,[1,2]), replaceAll(p,Rule(k,2))]`)
    ).toBe('[0,k + 2,[k + 2,k + 3],3]');
  });
});

test('program facts, declarations and compiler inputs cannot bind a letter', () => {
  const ce = new ComputeEngine();
  const z = ce.box(['Factor', 'z', 'z']).evaluate();
  expect(z.isSame(ce.symbol('z'))).toBe(false);
  expect(z.isSame(ce.box(['Factor', 'z', 'z']).evaluate())).toBe(true);
  ce.assume(['Greater', 'z', 0]);
  expect(ce.box(['Abs', z]).evaluate().json).toEqual(['Abs', 'z']);
  ce.assign('z', 7);
  expect(z.evaluate().json).toBe('z');
  expect(ce.box(['Evaluate', z]).evaluate().json).toBe(7);
  expect(() => compile(z, { fallback: false })).toThrow(/mathematical letter/);
});
