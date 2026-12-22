import { ComputeEngine } from '../../src/compute-engine.js';
import { compileEpsil } from '../../src/epsil/compile-program.js';
import { executeEpsil } from '../../src/epsil/execute-epsil.js';

// Compare the actual console boundary, including the spelling of colors,
// tuples and nested lists. Each activation starts with fresh local state.
test.each([
  'rgb(1, 0, 0, 1)',
  'rgb(1,0,0)==[rgb(1,0,0),rgb(0,0,1)]',
  'colorMatches(rgb(1,0,0,0.9999999999),rgb(1,0,0),0)',
  'color("hsl(120 100% 50%)")',
  'color("#123").hex',
  'color("#123") == rgb255(17, 34, 51)',
  'color("#123") == "#123"',
  'color("#123").matches(rgb255(18, 34, 51), 0.004)',
  'rgb(0, 0, 1).update({r: 1, alpha: 0.5}).hex',
  'colorMatches(rgb(1,0,0), hsl(0,1,0.5), 0.01)',
  'asHsl(hsl(390,2,3))',
  'asRgb(asOklch(color("#3366cc"))) == color("#3366cc")',
  'colorToColorspace(rgb(0,1,0), "RGB")',
  'colorFromColorspace((0.2,0.2,0.2), "Lab")',
  'colorToString(oklch(0.7,0.15,30), "OKLCH")',
  'gamutMap(oklch(0.7,0.4,30)).hex',
  'colorMix("#ff6b6b", "#4ecdc4").hex',
  'colorDelta("#000","#fff") > 0.99',
  'colorContrast("#000","#fff") < 0',
  'contrastingColor("#000080", "#ffd700", "#800080").hex',
  '[c.hex for c in rgb(linspace(0,1,3), 0, 0)]',
  'colormap("tableau10", 11)[11].hex',
  '[colormap("viridis", t).hex parallel for t in linspace(0,1,3)]',
  'distance([(0,0), (3,4)], (0,0))',
  'distance([i,0], [0,0])',
  'distance([], [1,2])',
  'hypot([[3,5]], [[4,12]])',
  'clamp([-1,0,1,2],0,1)',
  'smoothstep(0,1,0.5)',
  'fract(-0.5)',
  'reshape([1,2,3], (2,2))',
  'fill(3,2,1)',
  'linspace(5,6,1)',
  'mandelbrot(0.25,40)',
  'julia(1,-0.4 + 0.6i,100) < 0.05',
])('structured rendering matches the interpreter for %s', (expression) => {
  const source = 'print(' + expression + ')\n42';
  const ce = new ComputeEngine({ precision: 'machine' });
  ce.jit = 'off';
  const expected: string[] = [];
  ce.effects = {
    console: {
      log: (line) => void expected.push(line),
      readLine: () => undefined,
    },
  };
  const ref = executeEpsil(ce, source, { mode: 'interpret' });
  expect(ref.diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  expect(expected).toHaveLength(1);
  const compilation = compileEpsil(source, { structured: true });
  if (compilation.kind !== 'compiled') throw Error(compilation.message);
  const actual: string[] = [];
  const entry = compilation.program.link({ log: (line) => actual.push(line) });
  for (let i = 0; i < 2; i++) {
    expect(entry.run()).toBe(42);
    expect(actual.splice(0)).toEqual(expected);
  }
});

test('parallel passes may execute in clause order, with fresh reductions', () => {
  const result = compileEpsil(
    'let bins = zeros(2)\nparallel for x in [1,2,2] { bins[x] += 1 }\n' +
      '[bins[i] + j parallel for i in 1..2, j in 1..2]',
    { structured: true }
  );
  if (result.kind !== 'compiled') throw Error(result.message);
  const entry = result.program.link({});
  expect(entry.run()).toEqual([2, 3, 3, 4]);
  expect(entry.run()).toEqual([2, 3, 3, 4]);
});

test('unsupported signatures decline before a preceding effect', () => {
  const result = compileEpsil('print(1)\ngamutMap(rgb(1,0,0), "display-p3")', {
    structured: true,
  });
  expect(result.kind).toBe('declined');
});

test.each([
  'WithRandomSeed(7, [random() parallel for k in 1..3])',
  'function draws() { [random() parallel for k in 1..3] }\nWithRandomSeed(7, draws())',
])(
  'parallel frames cannot consume the sequential seed stream (%s)',
  (source) => {
    const result = compileEpsil('print(1)\n' + source, { structured: true });
    expect(result).toMatchObject({
      kind: 'declined',
      message: 'Parallel random frames are unavailable.',
    });
  }
);
