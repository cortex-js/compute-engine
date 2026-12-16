import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';
import { epsilValueText } from '../../src/cli/format';

//
// CE-3090: in `unitConvert`, `isCompatibleUnit` and `unitDimension`, a name
// bound to a value (a `let`, a parameter, an assignment of the host) gives
// the unit of its value, also when the name is the name of a unit (`t`,
// tonne). A name with no value is the unit of that name.
//

function run(source: string): string {
  const ce = new ComputeEngine();
  const { value, diagnostics } = executeEpsil(ce, source);
  expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
  return epsilValueText(value);
}

describe('CE-3090: A UNIT OPERAND THAT IS A VARIABLE', () => {
  test.each([
    ['let u = "m"\nunitConvert(2 km, u)', '2000 m'],
    ['let t = "m"\nunitConvert(2 km, t)', '2000 m'],
    ['let target = "km/h"\nunitConvert(10 m/s, target)', '36 km/h'],
    ['let inches = "m"\nunitConvert(2 km, inches)', '2000 m'],
    [
      'function inUnit(q, target: string) { unitConvert(q, target) }\n' +
        '[inUnit(2 km, "m"), inUnit(1 h, "min")]',
      '[2000 m,60 min]',
    ],
    ['let t = "km/h"\nisCompatibleUnit(t, "m/s")', 'true'],
    ['let a = "km"\nisCompatibleUnit("mi", a)', 'true'],
    [
      'function same(a, b) { isCompatibleUnit(a, b) }\nsame("km", "s")',
      'false',
    ],
    ['let t = "km/h"\nunitDimension(t)', '[1,0,-1,0,0,0,0,0,0]'],
    ['function dim(a) { unitDimension(a) }\ndim("N")', '[1,1,-2,0,0,0,0,0,0]'],
    ['let deltaT = "m"\nunitDimension(deltaT)', '[1,0,0,0,0,0,0,0,0]'],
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

  test('a variable whose value is not a unit leaves the call unevaluated', () => {
    const ce = new ComputeEngine();
    const { value } = executeEpsil(ce, 'let m = 3\nunitConvert(2 km, m)');
    expect(value.json).toEqual(['UnitConvert', ['Quantity', 2, 'km'], 'm']);
  });
});

describe('CE-3090: MATHJSON', () => {
  const ce = new ComputeEngine();

  test('a variable of a block', () => {
    const expr = ce.box([
      'Block',
      ['Declare', 'u', "'string'"],
      ['Assign', 'u', "'m'"],
      ['UnitConvert', ['Quantity', 2, 'km'], 'u'],
    ]);
    expect(expr.evaluate().json).toEqual(['Quantity', 2000, 'm']);
  });

  test('the asynchronous evaluation reads the variable too', async () => {
    const expr = ce.box([
      'Block',
      ['Declare', 'u', "'string'"],
      ['Assign', 'u', "'min'"],
      ['UnitConvert', ['Quantity', 2, 'h'], 'u'],
    ]);
    expect((await expr.evaluateAsync()).json).toEqual(['Quantity', 120, 'min']);
  });

  test('an assignment of the host, before or after the boxing', () => {
    const ce = new ComputeEngine();
    const before = ce.box(['UnitConvert', ['Quantity', 2, 'km'], 'v']);
    const dim = ce.box(['UnitDimension', 'v']);
    ce.declare('v', 'string');
    ce.assign('v', ce.string('m'));
    const after = ce.box(['UnitConvert', ['Quantity', 2, 'km'], 'v']);
    expect(before.evaluate().json).toEqual(['Quantity', 2000, 'm']);
    expect(after.evaluate().json).toEqual(['Quantity', 2000, 'm']);
    expect(dim.evaluate().json).toEqual(['List', 1, 0, 0, 0, 0, 0, 0, 0, 0]);
  });

  test('an interval alias reads a later assignment of its name', () => {
    const ce = new ComputeEngine();
    const late = ce.box(['UnitDimension', 'deltaT']);
    const temperature = [0, 0, 0, 0, 1, 0, 0, 0, 0];
    expect(late.evaluate().json).toEqual(['List', ...temperature]);
    ce.declare('deltaT', 'string');
    expect(late.evaluate().json).toEqual(['List', ...temperature]);
    ce.assign('deltaT', ce.string('m'));
    expect(late.evaluate().json).toEqual(['List', 1, 0, 0, 0, 0, 0, 0, 0, 0]);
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
      ['List', ['IsCompatibleUnit', 'a', "'m/s'"], ['UnitDimension', 'a']],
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
