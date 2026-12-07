import { ComputeEngine } from '../../../src/compute-engine';

const ce = new ComputeEngine();

test('Bessel subscripts parse as the order operand', () => {
  expect(ce.parse('\\operatorname{J}_{2}(x)').json).toEqual([
    'BesselJ',
    2,
    'x',
  ]);
  expect(ce.parse('\\operatorname{Y}_{n}(x)').json).toEqual([
    'BesselY',
    'n',
    'x',
  ]);
  expect(ce.parse('\\operatorname{I}_0(x)').json).toEqual(['BesselI', 0, 'x']);
  expect(ce.parse('\\operatorname{K}_{1}(2x)').json).toEqual([
    'BesselK',
    1,
    ['Multiply', 2, 'x'],
  ]);
  // Full round-trip through the serializer
  expect(ce.parse(ce.box(['BesselJ', 2, 'x']).latex).json).toEqual([
    'BesselJ',
    2,
    'x',
  ]);
});
