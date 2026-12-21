import { ComputeEngine } from '../../../../src/compute-engine.js';

// CE-3499. An integral whose bound is a matrix (a list of lists) gives one
// integral for each number of the matrix, at the same position, as a list
// bound gives one integral for each element. The exact route put the whole
// matrix in the antiderivative `t²/2`, where the power of a square matrix is
// the matrix power.

const ce = new ComputeEngine();

const value = (latex: string) => ce.parse(latex).evaluate().toString();
const numeric = (latex: string) =>
  JSON.stringify(ce.parse(latex).N().json, (_, v) =>
    Array.isArray(v) && v[0] === 'Measurement'
      ? Number(typeof v[1] === 'object' ? v[1].num : v[1])
      : v
  );

describe('Integral with a matrix bound', () => {
  test('the witness of CE-3499, as written', () => {
    const e = ce.parse(String.raw`\int_0^{[[1,2],[3,4]]} t dt`);
    expect(e.evaluate().toString()).toBe('[[1/2,2],[9/2,8]]');
    expect(numeric(String.raw`\int_0^{[[1,2],[3,4]]} t dt`)).toBe(
      '["List",["List",0.5,2],["List",4.5,8]]'
    );
    expect(e.type.toString()).toBe('list<list<number>>');
  });

  test('a matrix that is not square', () => {
    expect(value(String.raw`\int_0^{[[1,2,3],[3,4,5]]} t dt`)).toBe(
      '[[1/2,2,9/2],[9/2,8,25/2]]'
    );
    expect(value(String.raw`\int_0^{[[1,2],[3,4],[5,6]]} t^2 dt`)).toBe(
      '[[1/3,8/3],[9,64/3],[125/3,72]]'
    );
  });

  test('two matrix bounds are paired number by number', () => {
    expect(value(String.raw`\int_{[[0,1],[1,0]]}^{[[1,2],[3,4]]} t dt`)).toBe(
      '[[1/2,3/2],[4,8]]'
    );
  });

  test('a list bound is paired with the rows of a matrix bound', () => {
    expect(value(String.raw`\int_{[0,1]}^{[[1,2],[3,4]]} t dt`)).toBe(
      '[[1/2,2],[4,15/2]]'
    );
  });

  test('bounds whose numbers of rows do not agree are an error', () => {
    const latex = String.raw`\int_{[[0,1]]}^{[[1,2],[3,4]]} t dt`;
    expect(value(latex)).toBe('Error("incompatible-dimensions", "1 vs 2")');
    expect(ce.parse(latex).N().toString()).toBe(
      'Error("incompatible-dimensions", "1 vs 2")'
    );
  });

  test('a matrix held by a symbol', () => {
    const engine = new ComputeEngine();
    engine.assign('M', engine.parse('[[1,2],[3,4]]'));
    const e = engine.parse(String.raw`\int_0^{M} t dt`);
    expect(e.evaluate().toString()).toBe('[[1/2,2],[9/2,8]]');
    expect(e.type.toString()).toBe('list<list<number>>');
  });

  test('a symbol declared as a matrix with no value stays unevaluated', () => {
    const engine = new ComputeEngine();
    engine.declare('Q', 'matrix');
    const e = engine.parse(String.raw`\int_0^{Q} t dt`);
    expect(e.evaluate().operator).toBe('Integrate');
  });

  test('a bound of rank 3', () => {
    const e = ce.parse(String.raw`\int_0^{[[[1,2]],[[3,4]]]} t dt`);
    expect(e.evaluate().toString()).toBe('[[[1/2,2]],[[9/2,8]]]');
    expect(e.type.toString()).toBe('list');
  });

  test('a tuple integrand gives one tuple for each number', () => {
    const e = ce.parse(String.raw`\int_0^{[[1,2],[3,4]]} (t, 2t) dt`);
    expect(e.evaluate().toString()).toBe(
      '[[(1/2, 1),(2, 4)],[(9/2, 9),(8, 16)]]'
    );
    expect(e.type.toString()).toBe('list<list<tuple<number, number>>>');
  });

  test('a NaN integrand gives one NaN for each number', () => {
    const latex = String.raw`\int_0^{[[1,2],[3,4]]} \mathrm{NaN} dt`;
    expect(value(latex)).toBe('[[NaN,NaN],[NaN,NaN]]');
    expect(ce.parse(latex).N().toString()).toBe('[[NaN,NaN],[NaN,NaN]]');
  });

  test('a list integrand pairs its elements with the rows', () => {
    const e = ce.parse(String.raw`\int_0^{[[1,2],[3,4]]} [t, 2t] dt`);
    expect(e.evaluate().toString()).toBe('[[1/2,2],[9,16]]');
    expect(e.type.toString()).toBe('list');
  });

  test('a list bound is unchanged', () => {
    const e = ce.parse(String.raw`\int_0^{[1,2]} t dt`);
    expect(e.evaluate().toString()).toBe('[1/2,2]');
    expect(e.type.toString()).toBe('list<number>');
  });

  test('an empty list bound is a list bound', () => {
    const e = ce.parse(String.raw`\int_0^{[]} t dt`);
    expect(e.evaluate().toString()).toBe('[]');
    expect(e.N().toString()).toBe('[]');
    expect(e.type.toString()).toBe('list<number>');
  });

  test('a matrix held by a symbol declared any', () => {
    const engine = new ComputeEngine();
    engine.declare('A', 'any');
    engine.assign('A', engine.parse('[[1,2],[3,4]]'));
    engine.declare('B', 'any');
    engine.assign('B', 3);
    expect(
      engine
        .parse(String.raw`\int_0^{A} t dt`)
        .evaluate()
        .toString()
    ).toBe('[[1/2,2],[9/2,8]]');
    expect(
      engine
        .parse(String.raw`\int_0^{B} t dt`)
        .evaluate()
        .toString()
    ).toBe('9/2');
  });

  test('a NaN integrand takes the shape of the matrix bound', () => {
    for (const latex of [
      String.raw`\int_{[0,1]}^{[[1,2],[3,4]]} \mathrm{NaN} dt`,
      String.raw`\int_{[[1,2],[3,4]]}^{[0,1]} \mathrm{NaN} dt`,
    ]) {
      expect(value(latex)).toBe('[[NaN,NaN],[NaN,NaN]]');
      expect(ce.parse(latex).N().toString()).toBe('[[NaN,NaN],[NaN,NaN]]');
    }
  });

  test('a NaN integrand checks the length of the rows', () => {
    const latex = String.raw`\int_{[[0,0],[0,0]]}^{[[1],[2]]} \mathrm{NaN} dt`;
    expect(value(latex)).toBe(
      '[Error("incompatible-dimensions", "2 vs 1"),Error("incompatible-dimensions", "2 vs 1")]'
    );
  });

  test('a NaN integrand with a matrix held by a symbol declared any', () => {
    const engine = new ComputeEngine();
    engine.declare('A', 'any');
    engine.assign('A', engine.parse('[[1,2],[3,4]]'));
    expect(
      engine
        .parse(String.raw`\int_0^{A} \mathrm{NaN} dt`)
        .evaluate()
        .toString()
    ).toBe('[[NaN,NaN],[NaN,NaN]]');
  });

  test('a bound that reads an outer integration variable keeps it', () => {
    const engine = new ComputeEngine();
    engine.assign('x', 5);
    const e = engine.box([
      'Integrate',
      1,
      ['Limits', 'x', 0, ['List', ['List', 1, 2]]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[[1/2,2]]');
    expect(
      JSON.stringify(e.N().json, (_, v) =>
        Array.isArray(v) && v[0] === 'Measurement'
          ? Number(typeof v[1] === 'object' ? v[1].num : v[1])
          : v
      )
    ).toBe('["List",["List",0.5,2]]');
  });

  test('a limit that names no variable binds the parameter of the integrand', () => {
    const engine = new ComputeEngine();
    engine.assign('x', 5);
    const e = engine.box([
      'Integrate',
      ['Function', 1, 'x', 'y'],
      ['Limits', 'Nothing', 0, ['List', ['List', 1, 2]]],
      ['Limits', 'y', 0, 'x'],
    ]);
    expect(e.evaluate().toString()).toBe('[[1/2,2]]');
  });

  test('a bound of the first limit reads the enclosing value of its name', () => {
    const engine = new ComputeEngine();
    engine.assign('x', engine.parse('[[1,2],[3,4]]'));
    const e = engine.box(['Integrate', 1, ['Limits', 'x', 0, 'x']]);
    expect(e.evaluate().toString()).toBe('[[1,2],[3,4]]');
    expect(e.N().operator).toBe('List');
  });
});
