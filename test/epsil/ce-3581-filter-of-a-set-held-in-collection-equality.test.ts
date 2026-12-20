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

//
// CE-3629: a `Filter` of a source declared `collection` that holds no value
// yet has a kind that is not known (`collectionKindUnknown()`): the source
// can later hold a set. A comparison with a set then stays unevaluated, as a
// comparison with a list does, and does not give `False`.
//

function runValue(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const READ_ERROR = 'Error(ErrorCode("read-before-initialization", "d"))';

describe('CE-3629: EQUALITY OF A FILTER OF A VALUELESS COLLECTION', () => {
  test('the witness', () => {
    expect(
      runValue(`let d: collection
filter(d, x => x > 3) == set(6)`)
    ).toBe('Filter(d, (x) => 3 < x) == Set(6)');
  });

  test('the set on the left side, and the list', () => {
    expect(
      runValue(`let d: collection
set(6) == filter(d, x => x > 3)`)
    ).toBe('Set(6) == Filter(d, (x) => 3 < x)');
    expect(
      runValue(`let d: collection
filter(d, x => x > 3) == [6]`)
    ).toBe('Filter(d, (x) => 3 < x) == [6]');
  });

  test('the same comparison after the source holds a value', () => {
    expect(
      runValue(`let d: collection
filter(d, x => x > 3) == set(6)
d = set(1, 6)
filter(d, x => x > 3) == set(6)`)
    ).toBe('"True"');
    expect(
      runValue(`let d: collection
filter(d, x => x > 3) == set(6)
d = [1, 6]
filter(d, x => x > 3) == set(6)`)
    ).toBe('"False"');
  });

  test('a filter of a source declared as a list is never a set', () => {
    expect(
      runValue(`let d: list<integer>
filter(d, x => x > 3) == set(6)`)
    ).toBe('"False"');
  });

  test('a read of the valueless variable compared with a set is the read error', () => {
    // The read of `d` is an error, and the comparison gives it, as the
    // comparison with a number or a list does.
    expect(runValue(`let d: collection\nd == set(6)`)).toBe(READ_ERROR);
    expect(runValue(`let d: collection\nset(6) == d`)).toBe(READ_ERROR);
    expect(runValue(`let d: collection\njoin(d, [1]) == set(6, 1)`)).toBe(
      READ_ERROR
    );
    expect(runValue(`let d: collection\nd == [6]`)).toBe(READ_ERROR);
  });

  test('the MathJSON route', () => {
    const ce = new ComputeEngine();
    ce.declare('d', 'collection');
    const filter = ['Filter', 'd', ['Function', ['Less', 3, 'x'], 'x']];
    expect(
      ce
        .box(['Equal', filter, ['Set', 6]] as any)
        .evaluate()
        .toString()
    ).toBe('Filter(d, (x) => 3 < x) == Set(6)');
    expect(
      ce
        .box(['Equal', 'd', ['Set', 6]])
        .evaluate()
        .toString()
    ).toBe('d == Set(6)');
    expect(
      ce
        .box(['Equal', ['Join', 'd', ['List', 1]], ['Set', 6, 1]])
        .evaluate()
        .toString()
    ).toBe('Join(d, [1]) == Set(1, 6)');
    // An unresolved call typed `collection` can give a set.
    ce.declare('f', '(integer) -> collection<integer>');
    expect(
      ce
        .box(['Equal', ['Filter', ['f', 1], filter[2]], ['Set', 6]] as any)
        .evaluate()
        .toString()
    ).toBe('Filter(f(1), (x) => 3 < x) == Set(6)');
    // A source that holds a list decides the kind.
    ce.assign('d', ce.box(['List', 1, 6]));
    expect(
      ce
        .box(['Equal', filter, ['Set', 6]] as any)
        .evaluate()
        .toString()
    ).toBe('"False"');
  });
});
