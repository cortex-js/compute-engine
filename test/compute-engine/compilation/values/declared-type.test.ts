import {
  declaredHolds,
  laneProves,
  listProves,
  localProof,
  loweredTypeOf,
} from '../../../../src/compute-engine/compilation/ir/declared-type.js';

const real = { lane: 'real', shape: [] } as const;
const pair = { lane: 'real', shape: [2] } as const;

test('a real lane gives different evidence for a local, a field and a result', () => {
  expect(loweredTypeOf('unknown', real, undefined)).toBe('number');
  expect(laneProves(real, false, 'real')).toBe(true);
  expect(declaredHolds('real', real)).toBe(false);
  expect(declaredHolds('number', real)).toBe(true);
});

test('only an open local can use shape evidence from lowering', () => {
  expect(localProof('unknown', 'number')).toBe('open');
  expect(localProof('string', 'number')).toBe('incompatible');
  expect(localProof('integer', 'integer')).toBe('proven');
  expect(localProof('integer', 'integer', () => 'number')).toBe('incompatible');
  expect(loweredTypeOf('unknown', { ...real, mayMiss: true }, undefined))
    .toBeUndefined();
});

test('a tuple mark distinguishes a point from a list of the same width', () => {
  expect(listProves(pair, false, 'list')).toBe(true);
  expect(listProves(pair, true, 'list')).toBe(false);
  expect(loweredTypeOf('unknown', pair, 0)).toEqual({
    kind: 'tuple',
    elements: [{ type: 'number' }, { type: 'number' }],
  });
  expect(loweredTypeOf('unknown', pair, undefined)).toEqual({
    kind: 'list',
    elements: 'number',
    dimensions: [2],
  });
});
