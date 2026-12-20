import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3581: a `Filter` of a source declared `collection` is typed
// `collection<T>`, which does not say whether the value is a set. Equality
// reads the kind from the value the source holds (`producesSet()`), so a
// filter of a set equals the set it lists, and never equals a list.
//

function run(source: string): string {
  const result = executeEpsil(new ComputeEngine(), source);
  expect(result.diagnostics ?? []).toEqual([]);
  return result.value.toString();
}

describe('CE-3581: EQUALITY OF A FILTER OF A SET HELD IN A COLLECTION', () => {
  test('the witness', () => {
    expect(
      run(`let d: collection = set(1, 6)
filter(d, x => x > 3) == set(6)`)
    ).toBe('"True"');
  });

  test('the set on the left side', () => {
    expect(
      run(`let d: collection = set(1, 6, 7)
set(7, 6) == filter(d, x => x > 3)`)
    ).toBe('"True"');
    expect(
      run(`let d: collection = set(1, 6)
set(1) == filter(d, x => x > 3)`)
    ).toBe('"False"');
  });

  test('a filter of a set never equals a list', () => {
    expect(
      run(`let d: collection = set(1, 6)
filter(d, x => x > 3) == [6]`)
    ).toBe('"False"');
    expect(
      run(`let d: collection = set(1, 6)
[6] == filter(d, x => x > 3)`)
    ).toBe('"False"');
  });

  test('a filter of a list in a collection compares as a list', () => {
    expect(
      run(`let d: collection = [1, 6]
filter(d, x => x > 3) == [6]`)
    ).toBe('"True"');
    expect(
      run(`let d: collection = [1, 6]
filter(d, x => x > 3) == set(6)`)
    ).toBe('"False"');
    expect(
      run(`let d: collection = [1, 6]
set(6) == filter(d, x => x > 3)`)
    ).toBe('"False"');
  });

  test('the MathJSON route', () => {
    const ce = new ComputeEngine();
    ce.declare('d', 'collection');
    ce.assign('d', ce.box(['Set', 1, 6]));
    const filter = ['Filter', 'd', ['Function', ['Less', 3, 'x'], 'x']];
    expect(
      ce
        .box(['Equal', filter, ['Set', 6]] as any)
        .evaluate()
        .toString()
    ).toBe('"True"');
    expect(ce.box(filter as any).isEqual(ce.box(['Set', 6]))).toBe(true);
  });
});
