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

// The strict control keeps the Phase G–I and X binary64 witnesses observable
// even for checks that now compare numerical results with a tolerance.
const differences = {
  'quantitative-finance': [
    'half up: [2.68,2.67,-1,0.13]',
    'exact cents: false',
    'money format: ["$1,234,567.89.00000001490116","-$0.50","$1,000.00","€12.00"]',
    'tvm exact inverse: -999.9999999999999',
    'amortization last: {"k" -> 12, "interest" -> 4.28, "principal" -> 856.4200000000009, "balance" -> 0}',
    'amortization total interest: 327.96000000000004',
    'par bond: 100.00000000000009',
    'mean return: -0.0010000000000000007',
    'kelly even money: 0.19999999999999996',
    'kelly exact: 0.32500000000000007',
    'kelly continuous: 1.9999999999999996',
  ],
  'pde-and-structures': [
    'FEM: f = 1, exact nodal values: [0.09375,0.12499999999999997,0.09374999999999999]',
    'FEM: f = x, exact nodal values: [0.0390625,0.062499999999999986,0.054687499999999986]',
    'beam FEM: tip deflection: 12.599999999999973',
    'beam FEM: tip rotation: 6.2999999999999865',
    'beam FEM: midspan deflection: 3.937499999999992',
    'section: I-beam second moment: 171713333.3333333',
    'oblique: normal stress: 60.00000000000001',
  ],
  'probability-and-simulation': [
    'SplitMix64 first outputs: [0,0,0,0,0]',
    'stream seed: 1',
    'first uniforms: [0.000007826369259425611,0.13153778814316625,0.7556053221950332]',
    'binomial mass: 0.231139696095',
    'negative binomial mass: 0.124416',
    'binomial sums to 1: 0.9999999999999999',
    'exponential KS statistic: 0.040915650754894894',
    'exponential sample mean: 0.6721158638314357',
    'Box-Muller KS statistic: 0.0406785477876479',
    'normal skewness: 0.2325529960719615',
    'normal kurtosis: 3.4752544471817948',
    'rejection trials: 722',
    'rejection KS statistic: 0.050027475763051554',
    'alias table: ([0.6000000000000001,1,0.7999999999999998,0.8999999999999999,0.8999999999999999,0.6000000000000001], [3,2,2,3,3,3])',
    'alias face probabilities: [0.10000000000000002,0.20000000000000004,0.3,0.15,0.15,0.10000000000000002]',
    'alias counts: [116,226,346,187,201,124]',
    'alias chi-square: 4.35',
    'a shuffle: [6,5,3,10,9,8,4,7,2,1]',
    'shuffle positions: [29,33,30,28,32,28,30,30]',
    'shuffle chi-square: 0.7333333333333333',
    'Floyd sample: [1,3,14,9,11]',
    'Floyd chi-square: 16.08',
    'pi hits: 2369',
    'cube integral and error: [0.4220725055770429,0.006313453931583718]',
    'importance sampling estimate: 0.000030356941917845657',
    'importance sampling error: 0.0000016448480879957645',
    'antithetic estimate: 1.7154562362614572',
    'antithetic covariance: -0.22492012910712353',
    'antithetic correlation: -0.9661052774833798',
    'theoretical correlation: -0.9676700714345171',
    'variance reduction: 28.956157605083373',
    'variance reduction in theory: 30.93109216045873',
    'stationary distribution: [0.2739726027397259,0.26712328767123283,0.21917808219178087,0.23972602739726032]',
    'mean return time: 3.6500000000000017',
    'hitting times: [6.7142857142857135,4.857142857142856,4.57142857142857]',
    'ruin wins: 47',
    'draws of the walks: 5224',
    'mean duration: 20.896',
    'Metropolis acceptances: 1508',
    'Metropolis mean: 3.0604537493122965',
    'data: [23.52,4.06,0.56,1.56,1.26,3.04,6.11,0.77,0.77,0.14,1.92,1.31,0.37,6.73,5.86,1.27,0.8,9.73,1.92,5.41,1.75,0.75,1.06,0.14,0.33]',
    'data mean: 3.2456',
    'data median: 1.31',
    'bootstrap interval of the mean: [1.7501500000000003,5.2865]',
    'bootstrap interval of the median: [0.8,3.04]',
    'bootstrap standard error: 0.9692030470581726',
    'standard error of the mean: 0.9818088883959716',
    'group A: [16.57,17.13,8.55,10.38,10.43,12.2,7.86,5.54,11.61,9.3,7.25,9.66]',
    'group B: [12.69,11.76,6.74,10.6,13.28,11.59,14.03,12.63,10.48,9.06,13.36,10.63]',
    'observed difference: 0.8641666666666659',
    'permutations as extreme: 68',
    't statistic: 0.7402097177422977',
    't-test p-value: 0.46699944332912957',
    'both tests reject at 5%: false',
    'M/M/1 mean wait: 0.8372845392103682',
    'M/M/1 utilization: 0.5040768308207124',
    'Erlang C: 0.44999999999999996',
    'M/M/2 Wq: 0.5624999999999999',
    'M/M/2 simulation: [0.4113241408581426,0.5829036791854585,516.140750272812]',
    'exponential MLE: 1.4878387102774835',
    'normal MLE: [9.926449180313554,3.9951582363846283]',
    'bin counts: [126,90,58,41,46,21,11]',
    'histogram: [(0, 126),(0.25, 90),(0.5, 58),(0.75, 41),(1, 46),(1.5, 21),(2, 11)]',
    'expected counts: [124.24718419069478,85.6537772424037,59.04817564823954,40.7067517585112,47.40828948083593,22.53067562602064,15.796434095099393]',
    'goodness of fit: 1.8681965643213012',
    'goodness of fit p-value: 0.8670654095274793',
    'density fit: [1.5363863707629486,1.5133254718607836]',
    'survival line: [-1.5765571269169487,0.013540959296069799]',
    'Q-Q quadratic: [9.863483203120825,1.993879063112735,0.06316976003106607]',
    'sample quantiles: [0.20424364846491078,0.4434475091667196,0.8940973949250896,1.388703934384965]',
    'sample quartiles: [0.20421135678870905,0.4434475091667196,0.8964059333560044]',
    'exponential skewness and kurtosis: [3.644174381023735,25.294064867809254]',
    'skewness near 2: false',
    'Poisson draws: 909',
    'Poisson counts: ([0,1,2,3,4,5,6,7,8,9], [5,27,29,43,40,22,22,6,3,3])',
    'Poisson mean and variance: (3.545, 3.6562562814070354)',
  ],
  'search-and-puzzles': [
    'simplex rational: (2.7, [1.6000000000000003,1.0999999999999999])',
  ],
  'rendering-and-color': [
    'blur corner: 219.33333333333331',
  ],
  'statistics': [
    'variance agrees with the library: 0.2805555555555555',
    'binomial cdf as an exact sum: 0.6496107183999996',
    'Pearson p: 0',
    'regression slope: 1.9863636363636366',
    'regression intercept: 0.16363636363636402',
    'library linearRegression agrees: (0.16363636363636402, 1.986363636363636)',
  ],
  'automatic-differentiation': [
    'polar Jacobian: [[0.8660254037844387,-0.9999999999999999],[0.49999999999999994,1.7320508075688774]]',
    'gradient of the Rosenbrock function: [-215.59999999999997,-87.99999999999999]',
    'one Newton step solves the least-squares problem: [0.8999999999999986,2.0500000000000007]',
    'Rosenbrock on numbers: 24.199999999999996',
    'Rosenbrock on dual numbers: a directional derivative: -391.59999999999997',
    'Rosenbrock on tape nodes: [-215.59999999999997,-87.99999999999999]',
  ],
  'data-wrangling': [
    'pivot north: [3137,12.75,0,149.5,199.89999999999998]',
    'daily revenue: [209.47,500.5,99.94999999999999,405.25,378.5]',
    'money: ["7,283.97","124.73","1,234,567.00","0.50"]',
  ],
  'ode-solvers': [
    'row sums equal c: false',
    'algebraic orders: [1,2,2,0,0,0]',
    'DOPRI embedded order: 0',
    'DOPRI error weights sum: 2.0816681711721685e-17',
  ],
  'computational-geometry': [
    'orient near-collinear: 0',
    'voronoi last: (19.5, 12.083333333333332)',
    'clip vertices: false',
    'de Boor: [(1.4791666666666665, 2.84375),(3.96875, 2.53125),(4.916666666666666, 2)]',
    'inverse transform: (1.9999999999999998, 1)',
    'exact pi/4: (0.7071067811865476, 0.7071067811865475)',
    'rotate z: [2.220446049250313e-16,1,0]',
    'compose rotations: [-2.220446049250313e-16,0,1]',
    'composed quaternion: [0.5000000000000001,0.5,0.4999999999999999,0.5]',
    'ray sphere offset: 4.199999999999999',
  ],
  'quantum-computing': [
    'H^2 = I: [[0.9999999999999998,0],[0,0.9999999999999998]]',
    'T^2 = S: [[1,0],[0,(2.220446049250313e-16 + i)]]',
    'HXH = Z: [[0.9999999999999998,0],[0,-0.9999999999999998]]',
    'H is unitary: [[0.9999999999999998,0],[0,0.9999999999999998]]',
    'Bell probabilities: [0.4999999999999999,0,0,0.4999999999999999]',
    'Bell state is normalized: 0.9999999999999998',
    'reduced Bell state is I/2: [[0.4999999999999999,0],[0,0.4999999999999999]]',
    'pure state has purity 1: 0.9999999999999996',
    'reduced Bell purity: 0.4999999999999998',
    'trace out qubit 1: [[0.07142857142857144,0.14285714285714288],[0.14285714285714288,0.9285714285714286]]',
    'trace out qubit 0: [[0.3571428571428572,-0.4285714285714286i],[0.4285714285714286i,0.6428571428571429]]',
    'a product state has no entanglement: 0.9999999999999996',
    'DJ constant 0: balanced',
    'DJ constant 1: balanced',
    'Grover success after 2 iterations: 0.9453124999999996',
    'depolarizing is trace preserving: [[0.9999999999999999,0],[0,0.9999999999999999]]',
    'amplitude damping is trace preserving: [[1,0],[0,0.9999999999999999]]',
    'depolarizing = mixing with I/2: [[0.49999999999999983,0.3499999999999999],[0.3499999999999999,0.49999999999999983]]',
    'amplitude damping of |+>: [[0.6249999999999999,0.4330127018922192],[0.4330127018922192,0.37499999999999983]]',
    'phase damping: (0.4999999999999999, 0.4999999999999999, 0.3999999999999999)',
    'ten rounds of decay: 0.34867844009999976',
    "CHSH reaches Tsirelson's bound: 2.82842712474619",
    '|+> is on the x axis: [0.9999999999999998,0,0]',
    'S|+> is on the y axis: [0,0.9999999999999998,0]',
    'T|+>: [0.7071067811865475,0.7071067811865474,0]',
    'Ry(pi/3)|0>: [0.8660254037844386,0,0.5000000000000002]',
    'depolarizing shrinks the Bloch vector: [0.6999999999999998,0,0]',
    'amplitude damping on the sphere: [0.8660254037844384,0,0.25000000000000006]',
    'superdense output is a basis state: [0.9999999999999996,0.9999999999999996,0.9999999999999996,0.9999999999999996]',
    'swap test on equal states: 0.9999999999999993',
    'swap test on orthogonal states: 0.4999999999999998',
    'swap test on |0> and |+>: 0.7499999999999997',
    'GHZ <XXX>: 0.9999999999999998',
    'GHZ <XYY>, <YXY>, <YYX>: [-0.9999999999999998,-0.9999999999999998,-0.9999999999999998]',
    'GHZ <ZZI> (qubits 0 and 1 agree): 0.9999999999999998',
    'Mermin value: 3.999999999999999',
  ],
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
    'min-max scaled flower: [0.5,0.37500000000000006,0.679245283018868,0.6086956521739132]',
    'trace of the covariance: 4.13793103448276',
    'mean CV accuracy: 0.9333333333333332',
    'F1: [1,0.9090909090909091,0.888888888888889]',
  ],
  'signal-processing': [
    'dft4 exact: [2,(1.0000000000000004 - 3i),1.224646799147353e-16i,(0.9999999999999991 + 3i)]',
    'dft8 X1 exact: -8.881784197001252e-16',
    'bluestein n = 12, exact bin 2: (-6.000000000000003 + 3.4641016151377544i)',
    'hann(5): [0,0.49999999999999994,1,0.5000000000000001,0]',
    'blackman(9)[2]: 0.33999999999999997',
    'hann(8, sym=False)[2]: 0.49999999999999994',
    'butter2 a2: 0.3333333333333334',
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

// Keep strict comparisons as a diagnostic control in addition to testing the
// applications as written. Only two new scalar checks use explicit bounds.
function strictControl(source: string): string {
  return source
    .replaceAll(' ≈ ', ' == ')
    .replace(/(checkNear\("(?:section: I-beam second moment|blur corner)".*), 1e-\d+\)/g, '$1, 0)');
}

function checkRuns(source: string, failures: string[]) {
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
      expect(lines.map(line => line.slice(0, line.lastIndexOf(' expected ')))).toEqual(
        failures.map(f => 'FAIL ' + f)
      );
    }
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
}

// The ordinary probability profile still has a different random stream.
// The bounded-integer profile is checked separately in machine-words.
const remaining: Partial<Record<keyof typeof differences, string[]>> = {
  'quantitative-finance': [
    'half up', 'exact cents', 'money format', 'tvm exact inverse',
    'amortization last', 'amortization total interest', 'kelly exact',
  ],
  'statistics': ['Pearson p'],
  'data-wrangling': ['money'],
  'computational-geometry': ['orient near-collinear', 'exact pi/4'],
  'signal-processing': ['dft4 exact', 'dft8 X1 exact', 'bluestein n = 12, exact bin 2'],
};
const roundedProbabilities = [
  'binomial mass', 'negative binomial mass', 'binomial sums to 1',
  'alias table', 'alias face probabilities', 'stationary distribution',
  'mean return time', 'hitting times', 'Erlang C', 'M/M/2 Wq',
];

test.each(Object.keys(differences) as (keyof typeof differences)[])(
  '%s repeats its numerical checks and strict control',
  (name) => {
    const source = readFileSync(join(__dirname, 'applications', name + '.epsil'), 'utf8');
    const strict = strictControl(source);
    const failures = differences[name];
    checkRuns(strict, failures);
    if (name === 'ode-solvers' || name === 'compression-codecs') return;
    expect(strict).not.toBe(source);
    const labels = remaining[name] ?? [];
    const expected = failures.filter((line) =>
      name === 'probability-and-simulation'
        ? !roundedProbabilities.some((label) => line.startsWith(label + ': '))
        : labels.some((label) => line.startsWith(label + ': '))
    );
    expect(expected).toHaveLength(name === 'probability-and-simulation' ? 66 : labels.length);
    checkRuns(source, expected);
  }
);

test('state-space controls use integer powers of the system matrix', () => {
  const source = readFileSync(
    join(__dirname, 'applications', 'circuits-and-control.epsil'),
    'utf8'
  );
  const section = (start: string, end: string) =>
    source.slice(source.indexOf(start), source.indexOf(end, source.indexOf(start)));
  const program = [
    section('function polyMul', '/// Sum of two'),
    section('type ss =', '/// Controllable'),
    section('function ctrb', 'const P = toSS'),
    section('function acker', 'let Kfb'),
    'let P=ss([[0,1,0],[0,0,1],[0,-5,-6]],[[0],[0],[1]],[[1,0,0]])',
    '[ctrb(P),acker(P,[-2,-3,-4])]',
  ].join('\n');
  const result = compileEpsil(program, { structured: true });
  if (result.kind !== 'compiled') throw Error(result.message);
  const entry = result.program.link();
  const box = jest.spyOn(ComputeEngine.prototype, 'box');
  try {
    for (let i = 0; i < 2; i++)
      expect(entry.run()).toEqual([
        [[0, 0, 1], [0, 1, -6], [1, -6, 31]],
        [24, 21, 3],
      ]);
    expect(box).not.toHaveBeenCalled();
  } finally {
    box.mockRestore();
  }
});
