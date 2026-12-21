import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';

describe('Standalone machine applications', () => {
  test.each([
    ['graph-algorithms', 64],
    ['bioinformatics', 42],
    ['calendar-and-scheduling', 89],
    ['monkey-interpreter', 30],
    ['text-and-data', 47],
    ['data-structures', 56],
    ['logic-and-sets', 120],
    ['orbital-mechanics', 56],
    ['hashes-and-ciphers', 40],
    ['error-correcting-codes', 83],
  ] as const)('%s runs twice without boxing or logging failures', (name, count) => {
    const source = readFileSync(join(__dirname, 'applications', name + '.epsil'), 'utf8');
    const result = compileEpsil(source, { structured: true });
    if (result.kind !== 'compiled') throw Error(result.message);
    expect(result.program.services).toEqual(['log']);
    const box = jest.spyOn(ComputeEngine.prototype, 'box');
    try {
      const log = jest.fn();
      const entry = result.program.link({ log });
      for (let i = 0; i < 2; i++)
        expect(entry.run()).toBe(count + ' passed, 0 failed');
      expect(log).not.toHaveBeenCalled();
      expect(box).not.toHaveBeenCalled();
    } finally {
      box.mockRestore();
    }
  });
});

// Independent binary64 witnesses in the Phase G report. These are failures
// of the original checks. Keep each label and value observable on both runs.
const differences = {
  'sparse-matrices': [
    'the stencil agrees with the matrix: false',
  ],
  'compression-codecs': [
    'arithmetic low end: 0.2787886510028143',
    'arithmetic high end: 0.27878882624976403',
    'arithmetic width = product of probabilities: 1.7524694972959054e-7',
  ],
  'discrete-event-simulation': [
    'M/M/1 rho 0.8: (4.000000000000001, 3.2000000000000015, 1, 0.8)',
    'M/M/1 Little: (8.881784197001252e-16, 1.3322676295501878e-15)',
    'Erlang C(2, 1/2): (0.09999999999999999, 0.06666666666666667)',
    'repair chain: [0.34172846256364686,0.41007415507637635,0.18453336978436938,0.055360010935310816,0.008304001640296623]',
    'repair chain: mean down: 0.9784369340122341',
    'repair chain: crew use: 0.45323445989816497',
  ],
  'machine-learning': [
    'group means, setosa: [4.859999999999999,3.3099999999999996,1.45,0.22000000000000003]',
    'training means: [5.833333333333332,3.016666666666666,3.858333333333333,1.1875000000000002]',
    'min-max scaled flower is exact: [0.5,0.37500000000000006,0.679245283018868,0.6086956521739132]',
    'trace of the covariance: 4.13793103448276',
    'mean CV accuracy: 0.9333333333333332',
    'F1: [1,0.9090909090909091,0.888888888888889]',
  ],
  'signal-processing': [
    'dft4 exact: [2,(1.0000000000000004 - 3i),1.224646799147353e-16i,(0.9999999999999991 + 3i)]',
    'dft8 X1 exact: -8.881784197001252e-16',
    'bluestein n = 12, exact bin 2: (-6.000000000000003 + 3.4641016151377544i)',
    'hann(5) exact: [0,0.49999999999999994,1,0.5000000000000001,0]',
    'blackman(9)[2] exact: 0.33999999999999997',
    'hann(8, sym=False)[2]: 0.49999999999999994',
    'butter2 a2 exact: 0.3333333333333334',
    'haar a3: 19.798989873223327',
    'haar d3: 2.82842712474619',
    'haar d2: [-5.999999999999999,1.9999999999999991]',
    'haar d1: [-1.414213562373095,-1.414213562373095,1.414213562373095,0]',
    'haar energy: 445.9999999999999',
    'd4 sum: 1.414213562373095',
    'd4 norm: 0.9999999999999997',
    'd4 shift orthogonal: 5.551115123125783e-17',
  ],
};

test.each(Object.entries(differences))('%s reports each strict difference twice', (name, failures) => {
  const source = readFileSync(join(__dirname, 'applications', name + '.epsil'), 'utf8');
  const total = Number(source.match(/\/\/ ➔ "(\d+) passed, 0 failed"/)?.[1]);
  const result = compileEpsil(source, { structured: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    const lines: string[] = [];
    const entry = result.program.link({ log: (line) => void lines.push(line) });
    for (let i = 0; i < 2; i++) {
      lines.length = 0;
      expect(entry.run()).toBe((total - failures.length) + ' passed, ' + failures.length + ' failed');
      expect(lines.map(line => line.split(' expected ')[0])).toEqual(
        failures.map(f => 'FAIL ' + f)
      );
    }
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
});
