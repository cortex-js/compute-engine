import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-2636: a `let` whose value does not have the declared type is refused,
// and the refusal removed the local. A later read of the name then reached
// the library constant of that name: `let e: integer = "a"` then `e + 1`
// gave `1 + e` with `e` Euler's number, and `e.point.x` reported a field
// read on Euler's number. The later reads of the same program now read the
// local, which has no value, as for any other name. After the program, the
// refused `let` binds nothing, as before.
//

function run(
  source: string,
  ce = new ComputeEngine()
): { value: string; codes: string[] } {
  const r = executeEpsil(ce, source);
  return {
    value: r.value.toString(),
    codes: r.diagnostics.map((d) => String(d.message[3])),
  };
}

describe('a refused let of the name of a library constant', () => {
  test('a later read of `e` reads the local, not Euler’s number', () => {
    expect(run('let e: integer = "a"\ne + 1')).toEqual({
      value: 'Error(ErrorCode("read-before-initialization", "e"))',
      codes: ['incompatible-type'],
    });
  });

  test('`i` is the local, not the imaginary unit', () => {
    expect(run('let i: integer = "a"\ni + 1').value).toBe(
      'Error(ErrorCode("read-before-initialization", "i"))'
    );
  });

  test('a const is refused in the same way', () => {
    expect(run('const e: integer = "a"\ne').value).toBe(
      'Error(ErrorCode("read-before-initialization", "e"))'
    );
  });

  test('a field read does not read a field of Euler’s number', () => {
    expect(
      run(
        'let e: record{point: tuple<x: real, y: real>} = {point -> (3, 4)}\ne.point.x'
      )
    ).toEqual({
      value: 'Error(ErrorCode("read-before-initialization", "e"))',
      codes: ['incompatible-type'],
    });
  });

  test('the same as a name that is not a library constant', () => {
    expect(run('let e: integer = "a"\ne + 1\n2')).toEqual(
      run('let x: integer = "a"\nx + 1\n2')
    );
  });

  test('the refused let binds nothing for a later run on the same engine', () => {
    const ce = new ComputeEngine();
    run('let e: integer = "a"', ce);
    expect(ce.context.lexicalScope.bindings.has('e')).toBe(false);
    expect(run('e + 1', ce).value).toBe('1 + e');
    expect(ce.parse('e').N().re).toBeCloseTo(Math.E);
    expect(run('let e = 5\ne + 1', ce).value).toBe('6');
  });

  test('a MathJSON program', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'Program',
          ['Declare', 'i', "'integer'", { dict: { value: 'a' } }],
          ['Add', 'i', 1],
        ] as never)
        .evaluate()
        .toString()
    ).toBe('Error(ErrorCode("read-before-initialization", "i"))');
    expect(ce.parse('i + 1').evaluate().toString()).toBe('(1 + i)');
  });

  test('a refused destructuring declaration', () => {
    const ce = new ComputeEngine();
    expect(
      ce
        .box([
          'Program',
          ['Declare', ['Tuple', 'e', 'i'], "'integer'", ['Tuple', 1, "'a'"]],
          ['Add', 'e', 'i'],
        ] as never)
        .evaluate()
        .toString()
    ).toBe('Error(ErrorCode("read-before-initialization", "e"))');
  });

  test('a refused let keeps the binding of an earlier run', () => {
    const ce = new ComputeEngine();
    run('let e = 5', ce);
    expect(run('let e: string = 1', ce).codes).toEqual(['incompatible-type']);
    expect(run('e + 1', ce).value).toBe('6');
  });
});
