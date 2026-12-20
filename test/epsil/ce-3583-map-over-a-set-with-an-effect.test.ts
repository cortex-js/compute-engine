import { ComputeEngine } from '../../src/compute-engine';
import { executeEpsil } from '../../src/epsil';

//
// CE-3583: a `Map` over a set counts its distinct results by a walk that
// applies the callback. A listing that read that count before its own walk
// applied a callback with an effect two times for each element.
//

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

const KEEP = `let c = 0
function keep(v: integer) scope -> boolean { c = c + 1; v > 3 }
`;

describe('CE-3583: A MAP OVER A SET WITH AN EFFECT', () => {
  test('assigned to a variable: the witness', () => {
    expect(
      run(`${KEEP}let d = set(1, 6)
let u = map(keep, d)
c`)
    ).toBe('2');
  });

  test('the value, read two times, runs the callback once per element', () => {
    expect(
      run(`${KEEP}let d = set(1, 6)
let u = map(keep, d)
(u, u, c)`)
    ).toBe('(Set("False", "True"), Set("False", "True"), 2)');
  });

  test('a source declared any', () => {
    expect(
      run(`${KEEP}let d: any = set(1, 6)
let u = map(keep, d)
(u, c)`)
    ).toBe('(Set("False", "True"), 2)');
  });

  test('two elements with the same result', () => {
    expect(
      run(`${KEEP}let d = set(1, 6, 8)
let u = map(keep, d)
let n = count(u)
(u, n, c)`)
    ).toBe('(Set("False", "True"), 2, 3)');
  });

  test('listed with listFrom', () => {
    expect(
      run(`${KEEP}let d = set(1, 6)
let u = listFrom(map(keep, d))
(u, c)`)
    ).toBe('(["False","True"], 2)');
  });

  test('joined with a list', () => {
    expect(
      run(`${KEEP}let d = set(1, 6)
let u = join(map(keep, d), [9])
c`)
    ).toBe('2');
  });

  test('the source of another map', () => {
    expect(
      run(`${KEEP}let d = set(1, 6)
let u = map((x) => x, map(keep, d))
c`)
    ).toBe('2');
  });

  test('over a list, unchanged', () => {
    expect(
      run(`${KEEP}let d = [1, 6]
let u = map(keep, d)
c`)
    ).toBe('2');
  });
});
