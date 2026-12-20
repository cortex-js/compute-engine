import { ComputeEngine } from '../../src/compute-engine';
import { checkEpsil } from '../../src/epsil/check-epsil';
import { executeEpsil } from '../../src/epsil/execute-epsil';

//
// CE-3431: a value of a nominal type is not a value of a type that is not
// nominal, also when that type is the definition of the nominal type, unless
// that type admits every value (`value`, `any`). A function declared
// `-> real` that returns `meters(3)`, for `type meters = real`, gives the
// `incompatible-type` error itself (`taggedValueConforms()` in
// `src/compute-engine/library/core.ts`), as a parameter typed `real` does, and
// the check of the program reports it (`disjointForAssignment()` in
// `src/epsil/diagnostic-flow.ts`).
//

const METERS = 'type meters = real\n';

/** The text at the range of each `incompatible-type` diagnostic. */
function sites(source: string): string[] {
  return checkEpsil(new ComputeEngine(), source)
    .diagnostics.filter((d) => d.code === 'incompatible-type')
    .map((d) => source.slice(d.range[0], d.range[1]));
}

function run(source: string): string {
  return executeEpsil(new ComputeEngine(), source).value.toString();
}

describe('CE-3431 A NOMINAL VALUE AT A STRUCTURAL TYPE', () => {
  test('the witness', () => {
    const source = `type meters = real
function make(k: real) -> real { meters(k) }
function h(x: real) { x + 1 }
(make(3), h(make(3)))`;
    expect(run(source)).toBe(
      '(Error(ErrorCode("incompatible-type", "real", "meters"), meters(3)), Error(ErrorCode("incompatible-type", "real", "meters"), meters(3)))'
    );
    const found = checkEpsil(new ComputeEngine(), source).diagnostics.filter(
      (d) => d.code === 'incompatible-type'
    );
    expect(found.map((d) => source.slice(d.range[0], d.range[1]))).toEqual([
      'meters(k)',
    ]);
    expect(found[0].message[1]).toBe(
      'The value `meters(k)` of type `meters` is not compatible with the declared result type `real`'
    );
  });

  test.each([
    [
      `${METERS}function make(k: real) -> number { meters(k) }\nmake(3)`,
      'Error(ErrorCode("incompatible-type", "number", "meters"), meters(3))',
    ],
    [
      `${METERS}function make(k: real) -> real | string { meters(k) }\nmake(3)`,
      'Error(ErrorCode("incompatible-type", "real | string", "meters"), meters(3))',
    ],
    [
      `${METERS}function make(k: real) -> real { if k > 0 { meters(k) } else { k } }\nmake(3)`,
      'Error(ErrorCode("incompatible-type", "real", "meters"), meters(3))',
    ],
    [
      'type XS = tuple<x: real, s: string>\nfunction make(t: real) -> tuple<x: real, s: string> { XS(t, "a") }\nmake(2)',
      'Error(ErrorCode("incompatible-type", "tuple<x: real, s: string>", "XS"), XS(2, "a"))',
    ],
    [
      'type shape = circle(real) | square(real)\nfunction make(k: real) -> real { circle(k) }\nmake(3)',
      'Error(ErrorCode("incompatible-type", "real", "circle"), circle(3))',
    ],
    // An element of a list.
    [
      `${METERS}function make(k: real) -> list<real> { [meters(k)] }\nmake(3)`,
      'Error(ErrorCode("incompatible-type", "list<real>", "list<meters^1>"), [meters(3)])',
    ],
  ])('the run refuses: %s', (source, value) => {
    expect(run(source)).toBe(value);
  });

  test.each([
    [`${METERS}function make(k: real) -> value { meters(k) }\nmake(3)`],
    [`${METERS}function make(k: real) -> any { meters(k) }\nmake(3)`],
    [`${METERS}function make(k: real) -> expression { meters(k) }\nmake(3)`],
    [`${METERS}function make(k: real) -> list<value> { [meters(k)] }\nmake(3)`],
    [`${METERS}function make(k: real) -> meters { meters(k) }\nmake(3)`],
    [
      `${METERS}function make(k: real) -> meters | string { meters(k) }\nmake(3)`,
    ],
    [
      'type shape = circle(real) | square(real)\nfunction make(k: real) -> shape { circle(k) }\nmake(3)',
    ],
    [
      'type XS = tuple<x: real, s: string>\nfunction make(t: real) -> XS { XS(t, "a") }\nmake(2)',
    ],
  ])('the run accepts: %s', (source) => {
    expect(run(source)).not.toMatch(/Error/);
    expect(sites(source)).toEqual([]);
  });

  test.each([
    [`${METERS}function make(k: real) -> number { meters(k) }`, 'meters(k)'],
    [
      'type XS = tuple<x: real, s: string>\nfunction make(t: real) -> tuple<x: real, s: string> { XS(t, "a") }',
      'XS(t, "a")',
    ],
    // A declaration, which the run refuses too.
    [
      `${METERS}function g(k: real) {\n  let x: real = meters(k)\n  x\n}`,
      'let x: real = meters(k)',
    ],
  ])('the check reports: %s', (source, site) => {
    expect(sites(source)).toEqual([site]);
  });
});
