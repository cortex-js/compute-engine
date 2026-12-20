import { readFileSync } from 'node:fs';
import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { isObject } from '../../../../src/compute-engine/boxed-expression/type-guards.js';
import { executeEpsil } from '../../../../src/epsil.js';

function setup(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  if (!isObject(value)) throw new Error('Expected an object');
  return { ce, value };
}

const source = `
  type Weights = object{v: list<real^2>, m: matrix<real^(2x2)>}
  function shift(a: Weights, b: Weights) {
    let old = a.v
    b.v = b.v + 1
    b.m = transpose(b.m)
    (old, a.v, a.m)
  }
  function scale(a: Weights, n: real) {
    a.m = a.m * n
    a.m
  }
  function bad(a: Weights) { a.v = [1, 2, 3]; a.v }
  Weights(v: [1, 2], m: [[1, 2], [3, 4]])
`;

test.each([true, false])('object snapshots and aliases, constantFold=%s', (constantFold) => {
  const { ce, value } = setup(source);
  const call = ce.function('shift', [value, value]);
  const before = value._field('v');
  const code = compile(call, { fallback: false, constantFold });
  expect(value._field('v')).toBe(before);
  expect(code.run!({})).toEqual([[1, 2], [2, 3], [[1, 3], [2, 4]]]);
  expect(before?.json).toEqual(['List', 1, 2]);
  call.evaluate();
  expect(code.run!({})).toEqual([[3, 4], [4, 5], [[1, 3], [2, 4]]]);
});

test('read exact constants from a real vector', () => {
  const { ce, value } = setup(source.replace('v: [1, 2]', 'v: [pi, sqrt(2)]'));
  const code = compile(ce.function('shift', [value, value]), {
    fallback: false,
    constantFold: false,
  });
  expect(code.run!({})).toEqual([
    [Math.PI, Math.SQRT2],
    [Math.PI + 1, Math.SQRT2 + 1],
    [[1, 3], [2, 4]],
  ]);
});

test('a large real in another position does not prevent a read', () => {
  const { ce, value } = setup(`
    type Data = object{v: list<real^2>}
    function firstVal(a: Data) { a.v[1] }
    Data(v: [1, 1e400])
  `);
  const call = ce.function('firstVal', [value]);
  expect(call.evaluate().re).toBe(1);
  expect(compile(call, { fallback: false }).run!({})).toBe(1);
});

test('a failed replacement leaves every row intact', () => {
  const { ce, value } = setup(source);
  const old = value._field('m');
  const call = ce.function('scale', [value, ce.number(1e308)]);
  const code = compile(call, { fallback: false });
  expect(() => code.run!({})).toThrow(/finite real/);
  expect(value._field('m')).toBe(old);
  expect(() => compile(ce.function('bad', [value]), { fallback: false }))
    .toThrow(/Could not compile/);
});

test('the initial field contents do not prove a fixed length', () => {
  const { ce, value } = setup(`
    type BufferData = object{v: list<real>}
    function contents(a: BufferData) { a.v }
    BufferData(v: [1, 2])
  `);
  expect(() => compile(ce.function('contents', [value]), { fallback: false }))
    .toThrow(/unsupported object field/);
});

test('the XOR network trains with the same compiled calls for 500 steps', () => {
  const app = readFileSync('test/epsil/applications/machine-learning.epsil', 'utf8');
  const { ce, value } = setup([
    app.match(/^sigmoid\(.*$/m)![0],
    app.slice(app.indexOf('type Net ='), app.indexOf('for epoch in 1..500 { train(')),
    'net',
  ].join('\n'));
  const step = ce.function('train', [value, ce.number(2)]);
  const train = compile(step, { fallback: false });
  const forward = compile(ce.function('forward', [value]), { fallback: false });
  for (let i = 0; i < 500; i++) train.run!({});
  const outputs = (forward.run!({}) as unknown as [number[][], number[]])[1];
  const expected = [0.052191771409799, 0.9415890140065126, 0.9509157443578917, 0.04597677522243779];
  expect(outputs).toHaveLength(4);
  expected.forEach((x, i) => expect(outputs[i]).toBeCloseTo(x, 10));
  expect(value._field('b2')?.re).toBeCloseTo(3.2927914088435, 9);
});
