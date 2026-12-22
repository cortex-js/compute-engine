import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3156: `let x: T = missing` declares a variable that has no value yet.
// Without the type, `let x = missing` can hold only `missing`, and an
// assignment of another value is a static error at the assignment.
//

function run(source: string): { value: string; errors: string[] } {
  const r = executeEpsil(new ComputeEngine(), source);
  return {
    value: r.value.toString(),
    errors: r.diagnostics.map(
      (d) =>
        `${source.slice(d.range[0], d.range[1])}: ${[d.message].flat().join(' | ')}`
    ),
  };
}

describe('CE-3156: a variable with a type that starts as `missing`', () => {
  test.each([
    ['integer', '3', '3'],
    ['string', '"hi"', '"hi"'],
    ['boolean', 'true', 'True'],
    ['list<integer>', '[1, 2]', '[1,2]'],
  ])('%s', (type, source, value) => {
    expect(
      run(
        `let x: ${type} = missing\nlet before = isMissing(x)\nx = ${source}\n(before, x)`
      )
    ).toEqual({ value: `(True, ${value})`, errors: [] });
  });

  test('a local of a function, read with isMissing and ??', () => {
    expect(
      run(`function f(n: integer) {
  let answer: integer = missing
  if n > 0 { answer = n }
  answer
}
(f(3), isMissing(f(-1)), f(-1) ?? 0)`)
    ).toEqual({ value: '(3, True, 0)', errors: [] });
  });
});

describe('CE-3156: a variable with no type that starts as `missing`', () => {
  test.each([
    ['3', 'number'],
    ['"a"', 'string'],
    ['true', 'boolean'],
  ])('the assignment of %s is an error at the assignment', (value, type) => {
    for (const absent of ['missing', 'nothing']) {
      const { errors } = run(`let x = ${absent}\nx = ${value}\nx`);
      expect(errors).toHaveLength(1);
      expect(errors[0]).toContain(`x = ${value}: `);
      expect(errors[0]).toContain(`can hold only \`${absent}\``);
      expect(errors[0]).toContain(`let x: ${type} = missing`);
    }
  });

  test('in a function, with no call of the function', () => {
    const { errors } = run(
      'function f(n: integer) { let a = missing; if n > 0 { a = n }; a }\n1'
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('a = n: ');
    expect(errors[0]).toContain('let a: integer = missing');
  });

  // The type of the value is known only when the program runs.
  test.each([
    ['[1, 2, 3]', 'number'],
    ['["a", "b"]', 'string'],
    ['[[1, 2], [3]]', 'list<number>'],
  ])('a value of an untyped parameter: %s', (xs, type) => {
    const { errors } = run(
      `function pick(xs) { let best = missing; for v in xs { if isMissing(best) { best = v } }; best }\npick(${xs})\n1`
    );
    expect(errors).toHaveLength(1);
    expect(errors[0]).toContain('`best` can hold only `missing`');
    expect(errors[0]).toContain(`let best: ${type} = missing`);
  });

  test('an absent value, and a value of unknown type, are accepted', () => {
    expect(run('let x = missing\nx = missing\nisMissing(x)')).toEqual({
      value: 'True',
      errors: [],
    });
    expect(
      run(
        'function f(v) { let x = missing; if isMissing(x) { x = v }; isMissing(x) }\nf(missing)'
      )
    ).toEqual({ value: 'True', errors: [] });
  });
});
