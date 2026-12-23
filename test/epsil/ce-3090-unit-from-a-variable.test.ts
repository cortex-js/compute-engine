import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { epsilValueText } from '../../src/cli/format';

function run(source: string): string {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return epsilValueText(value);
}

describe('CE-3090: A UNIT OPERAND THAT IS A VARIABLE', () => {
  test.each([
    ['let u = "m"\nunitConvert(2 km, Evaluate(u))', '2000 m'],
    ['let t = "m"\nunitConvert(2 km, Evaluate(t))', '2000 m'],
    ['let target = "km/h"\nunitConvert(10 m/s, Evaluate(target))', '36 km/h'],
    ['let inches = "m"\nunitConvert(2 km, Evaluate(inches))', '2000 m'],
    [
      'function inUnit(q, target: string) { unitConvert(q, Evaluate(target)) }\n' +
        '[inUnit(2 km, "m"), inUnit(1 h, "min")]',
      '[2000 m,60 min]',
    ],
    ['let t = "km/h"\nisCompatibleUnit(Evaluate(t), "m/s")', 'true'],
    ['let a = "km"\nisCompatibleUnit("mi", Evaluate(a))', 'true'],
    [
      'function same(a, b) { isCompatibleUnit(Evaluate(a), Evaluate(b)) }\nsame("km", "s")',
      'false',
    ],
    ['let t = "km/h"\nunitDimension(Evaluate(t))', '[1,0,-1,0,0,0,0,0,0]'],
    ['function dim(a) { unitDimension(Evaluate(a)) }\ndim("N")', '[1,1,-2,0,0,0,0,0,0]'],
    ['let deltaT = "m"\nunitDimension(Evaluate(deltaT))', '[1,0,0,0,0,0,0,0,0]'],
    ['unitDimension(deltaT)', '[0,0,0,0,1,0,0,0,0]'],
  ])('%s', (source, expected) => {
    expect(run(source)).toBe(expected);
  });

  test('a name with no value is the unit of that name', () => {
    expect(run('unitConvert(2 km, m)')).toBe('2000 m');
    expect(run('unitDimension(t)')).toBe('[0,1,0,0,0,0,0,0,0]');
    expect(run('isCompatibleUnit(N, kg*m/s^2)')).toBe('true');
  });

  test('a quoted unit does not read a variable of the same name', () => {
    expect(run('let m = "s"\nunitConvert(2 km, "m")')).toBe('2000 m');
    expect(run('let m = "s"\nunitDimension("m")')).toBe('[1,0,0,0,0,0,0,0,0]');
    expect(run('let m = "s"\nisCompatibleUnit("m", "km")')).toBe('true');
  });

  test.each([
    ['let m = 70; let g = 9.8 m/s^2; m*g', '686 m/s^2'],
    ['let s = 3; let q = 2 m/s; q', '2 m/s'],
    ['function f(m) { 2 m }; f(3)', '2 m'],
    ['let m = 3; let d = unitConvert(2 km, "m"); d', '2000 m'],
    ['let m = 3; unitConvert(2 km, m)', '2000 m'],
    ['let inches = "m"; quantity(2, inches)', '2 in'],
    ['let unit = "m"; quantity(2, Evaluate(unit))', '2 m'],
    ['let t = "m"; unitDimension(t)', '[0,1,0,0,0,0,0,0,0]'],
  ])('%s', (source, expected) => expect(run(source)).toBe(expected));

  // The parameter of the function of a `map` has the name of the unit.
  test.each([
    ['[1, 2] |> map(m => 3 m)', '[3 m,3 m]'],
    ['map(m => 3 m, [1, 2])', '[3 m,3 m]'],
    ['[1,2] |> map(m => unitConvert(3 km, m))', '[3000 m,3000 m]'],
    ['["m","s"] |> map(u => quantity(2, u))', '[2 u,2 u]'],
    ['[1,2] |> map(m => isCompatibleUnit(m, km))', '[true,true]'],
    ['[1,2] |> map(m => N(3 m))', '[3 m,3 m]'],
    ['(m => 3 m)(1)', '3 m'],
    ['[3 m for m in [1,2]]', '[3 m,3 m]'],
    ['function f(m) { 3 m }\n[1,2] |> map(f)', '[3 m,3 m]'],
    ['[1,2] |> map((m) => { let q = 3 m; q })', '[3 m,3 m]'],
  ])('CE-4247: %s', (source, expected) => expect(run(source)).toBe(expected));

  test('a computed number does not fall back to its spelling', () => {
    const ce = new ComputeEngine();
    const unit = ['Evaluate', 3];
    for (const call of [
      ['Quantity', 2, unit],
      ['Quantity', 2, ['Evaluate', ['N', 3]]],
      ['UnitConvert', ['Quantity', 2, 'km'], unit],
      ['UnitDimension', unit],
      ['IsCompatibleUnit', 'km', unit],
    ]) expect(ce.box(call).evaluate().operator).toBe('Error');
  });
});

describe('CE-3090: MATHJSON', () => {
  const ce = new ComputeEngine();

  test('only the magnitude of a quantity reads a variable', () => {
    const q = ce.box(['Quantity', 'a', 'm']);
    expect(q.unknowns).toEqual(['a']);
    expect(q.subs({ a: 2, m: 3 }).json).toEqual(['Quantity', 2, 'm']);
  });

  test('a parsed unit can come from a variable', () => {
    const ce = new ComputeEngine();
    const expr = ce.parse('\\operatorname{UnitConvert}(2\\,\\mathrm{km},\\operatorname{Evaluate}(u))');
    ce.assign('u', ce.string('m'));
    expect(expr.evaluate().json).toEqual(['Quantity', 2000, 'm']);
  });

  test('a variable of a block', () => {
    const expr = ce.box([
      'Block',
      ['Declare', 'u', "'string'"],
      ['Assign', 'u', "'m'"],
      ['UnitConvert', ['Quantity', 2, 'km'], ['Evaluate', 'u']],
    ]);
    expect(expr.evaluate().json).toEqual(['Quantity', 2000, 'm']);
  });

  test('the asynchronous evaluation reads the variable too', async () => {
    const expr = ce.box([
      'Block',
      ['Declare', 'u', "'string'"],
      ['Assign', 'u', "'min'"],
      ['UnitConvert', ['Quantity', 2, 'h'], ['Evaluate', 'u']],
    ]);
    expect((await expr.evaluateAsync()).json).toEqual(['Quantity', 120, 'min']);
  });

  test('an assignment of the host, before or after the boxing', () => {
    const ce = new ComputeEngine();
    const before = ce.box(['UnitConvert', ['Quantity', 2, 'km'], ['Evaluate', 'v']]);
    const dim = ce.box(['UnitDimension', ['Evaluate', 'v']]);
    ce.declare('v', 'string');
    ce.assign('v', ce.string('m'));
    const after = ce.box(['UnitConvert', ['Quantity', 2, 'km'], ['Evaluate', 'v']]);
    expect(before.evaluate().json).toEqual(['Quantity', 2000, 'm']);
    expect(after.evaluate().json).toEqual(['Quantity', 2000, 'm']);
    expect(dim.evaluate().json).toEqual(['List', 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('an interval alias ignores a later assignment of its name', () => {
    const ce = new ComputeEngine();
    const late = ce.box(['UnitDimension', 'deltaT']);
    const temperature = [0, 0, 0, 0, 1, 0, 0, 0, 0];
    expect(late.evaluate().json).toEqual(['List', ...temperature]);
    ce.declare('deltaT', 'string');
    expect(late.evaluate().json).toEqual(['List', ...temperature]);
    ce.assign('deltaT', ce.string('m'));
    expect(late.evaluate().json).toEqual(['List', ...temperature]);
  });

  test('a quoted unit does not read a later assignment of its name', () => {
    const ce = new ComputeEngine();
    const expr = ce.box(['UnitDimension', "'m'"]);
    ce.declare('m', 'string');
    ce.assign('m', ce.string('s'));
    expect(expr.evaluate().json).toEqual(['List', 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('a quoted unit does not read a variable of the same name', () => {
    const expr = ce.box([
      'Block',
      ['Declare', 'm', "'string'"],
      ['Assign', 'm', "'s'"],
      ['UnitDimension', "'m'"],
    ]);
    expect(expr.evaluate().json).toEqual(['List', 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('IsCompatibleUnit and UnitDimension', () => {
    const expr = ce.box([
      'Block',
      ['Declare', 'a', "'string'"],
      ['Assign', 'a', "'km/h'"],
      ['List', ['IsCompatibleUnit', ['Evaluate', 'a'], "'m/s'"], ['UnitDimension', ['Evaluate', 'a']]],
    ]);
    expect(expr.evaluate().json).toEqual([
      'List',
      'True',
      ['List', 1, 0, -1, 0, 0, 0, 0, 0, 0],
    ]);
  });

  test('a unit name keeps its meaning', () => {
    expect(
      ce.box(['UnitConvert', ['Quantity', 2, 'km'], 'm']).evaluate().json
    ).toEqual(['Quantity', 2000, 'm']);
    expect(ce.box(['IsCompatibleUnit', 'N', 'J']).evaluate().json).toEqual(
      'False'
    );
    expect(ce.box(['UnitDimension', 'N']).evaluate().json).toEqual([
      'List',
      1,
      1,
      -2,
      0,
      0,
      0,
      0,
      0,
      0,
    ]);
  });
});
