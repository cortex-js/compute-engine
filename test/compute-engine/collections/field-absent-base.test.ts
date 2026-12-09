import { ComputeEngine } from '../../../src/compute-engine';
import { executeEpsil } from '../../../src/epsil/execute-epsil';

//
// A field read with a dot (`Field`) on an absent base gives the absent value
// of the field as written, as a chained `At` does at its last index: `d.zz.b`
// and `d["zz"]["b"]` have the same value (`docs/ERROR-MODEL.md`, §1).
//

function run(source: string): string {
  const ce = new ComputeEngine();
  return String(executeEpsil(ce, source).value);
}

describe('a field read on an absent base', () => {
  test('a numeric field gives NaN, as the bracket read does', () => {
    expect(
      run(
        'const d: dictionary<record{b: integer}> = {a -> {b -> 1}}\n[d.zz.b, d["zz"]["b"]]'
      )
    ).toBe('[NaN,NaN]');
  });

  test('a string field gives Missing', () => {
    expect(
      run(
        'const d: dictionary<record{b: integer, s: string}> = {a -> {b -> 1, s -> "x"}}\n[d.zz.s, d["zz"]["s"], d.a.b]'
      )
    ).toBe('["Missing","Missing",1]');
  });

  test('a point field gives a point of NaN coordinates', () => {
    expect(
      run(
        'const d: dictionary<record{p: tuple<real, real>}> = {a -> {p -> (1, 2)}}\n[d.zz.p, d["zz"]["p"]]'
      )
    ).toBe('[(NaN, NaN),(NaN, NaN)]');
  });

  test('a nested read gives the absent value of the last field', () => {
    expect(
      run(
        'const d: dictionary<record{b: record{c: integer}}> = {a -> {b -> {c -> 1}}}\n[d.zz.b.c, d["zz"]["b"]["c"], d.zz.b]'
      )
    ).toBe('[NaN,NaN,"Missing"]');
  });

  test('a coordinate of an absent named point gives NaN', () => {
    const ce = new ComputeEngine();
    ce.declare('d', 'dictionary<record{a: tuple<x: real, y: real>}>');
    ce.assign('d', ce.box(['Dictionary']));
    const read = (expr: unknown) =>
      ce
        .box(expr as any)
        .evaluate()
        .toString();
    expect(
      read(['Field', ['Field', ['Field', 'd', "'zz'"], "'a'"], "'x'"])
    ).toBe('NaN');
    expect(read(['Field', ['At', ['At', 'd', "'zz'"], "'a'"], "'x'"])).toBe(
      'NaN'
    );
  });

  test('a color channel of an absent color gives NaN', () => {
    expect(
      run(
        'const d: dictionary<record{a: color}> = {k -> {a -> rgb(1, 0, 0)}}\n[d.zz.a.r, d.zz.a]'
      )
    ).toBe('[NaN,"Missing"]');
  });

  test('a read through a local that holds the absent value', () => {
    expect(
      run(
        'const d: dictionary<record{b: integer}> = {a -> {b -> 1}}\nconst e = d.zz\n[e.b, e["b"]]'
      )
    ).toBe('[NaN,NaN]');
  });
});
