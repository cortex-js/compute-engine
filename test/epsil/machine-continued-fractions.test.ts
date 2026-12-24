import { compileEpsil } from '../../src/epsil/compile-program.js';

test.each([
  ['fromContinuedFraction([4,2,6,7])', 415 / 93],
  ['fromContinuedFraction([1,[2]])', Math.SQRT2],
  ['rationalize(N(pi), 1e-6)', 355 / 113],
  ['rationalize([1.25, 0.5])', [1.25, 0.5]],
] as const)('delegates %s to the registered numerical service', (source, answer) => {
  const result = compileEpsil(source, { structured: true, inspectSelection: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  expect(result.program.selection?.entries.some((x) => x.route === 'injected-core'))
    .toBe(true);
  const entry = result.program.link();
  expect(entry.run()).toEqual(answer);
  expect(entry.run()).toEqual(answer);
});

test('a periodic expansion cannot be inferred from a rounded real', () => {
  expect(compileEpsil('continuedFraction(sqrt(2))', { structured: true }).kind)
    .toBe('declined');
});

test.each([
  ['pi', [3, 7, 15, 1, 292, 1, 1, 1, 2, 1, 3, 1, 14, 2, 1, 1]],
  ['e', [2, 1, 2, 1, 1, 4, 1, 1, 6, 1, 1, 8]],
  ['sqrt(2)', [1, ...Array(29).fill(2)]],
] as const)('expands %s before rounding', (x, expected) => {
  const source = 'continuedFraction(' + x + ', ' + expected.length + ')';
  const result = compileEpsil(source, { structured: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  const entry = result.program.link();
  const first = entry.run() as number[];
  expect(first).toEqual(expected);
  first.pop();
  expect(entry.run()).toEqual(expected);
});
