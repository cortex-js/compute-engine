import assert from 'node:assert/strict';
import { screen } from './sites.mjs';

// A helper called with one fixed and one varying angle, plus a call
// outside any repeated body. The inner conditional captures its input.
const call = (v) => ({ k: 'call', fn: 'wave', args: [v], outs: [v + 10] });
const region = (params, ...body) => ({ params, body, yields: [] });
const op = (out, v) => ({ k: 'op', op: 'sin', out, args: [v] });
const result = screen({
  functions: [
    { name: 'wave', body: region([5], op(6, 5)) },
    {
      name: 'entry',
      body: region([0], call(0), {
        k: 'loop',
        body: region([1], {
          k: 'if',
          then: region([], call(0)),
          else: region([], call(1)),
        }),
      }),
    },
  ],
});
assert.equal(result.calls, 3);
assert.equal(result.loops, 1);
assert.deepEqual(
  result.sites.map((s) => s.operations[0].available),
  [true, false]
);

// A recursive edge must end the search. A captured operand that reaches
// another helper still counts, including inside a list builder.
const chain = screen({
  functions: [
    { name: 'wave', body: region([5], op(6, 5), call(5)) },
    { name: 'outer', body: region([3], call(3)) },
    {
      name: 'entry',
      body: region([0], {
        k: 'region',
        op: 'build',
        regions: [
          region([1], { k: 'call', fn: 'outer', args: [0], outs: [2] }),
        ],
      }),
    },
  ],
});
assert.equal(chain.sites.length, 1);
assert.deepEqual(chain.sites[0].operations, [
  { op: 'sin', available: true, depth: 1 },
]);
