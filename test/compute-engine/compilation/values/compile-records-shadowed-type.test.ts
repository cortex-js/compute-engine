/**
 * Two records of one type name in one engine (a type that an inner scope
 * declares again, `docs/plans/2026-11-30-scoped-types-and-protocols.md`,
 * F4): the compiler IR names a nominal type by the identity key of its
 * record (`Point`, `Point#2`), and the code makes the engine's value of a
 * record with the constructor of the record that the key names, whatever
 * scope the code runs in.
 */

import { ComputeEngine } from '../../../../src/compute-engine';
import { compile } from '../../../../src/compute-engine/compilation/compile-expression';
import { executeEpsil } from '../../../../src/epsil/execute-epsil';
import type { TypeReference } from '../../../../src/common/type/types';

describe('COMPILED RECORDS OF TWO RECORDS OF ONE NAME', () => {
  test('each record is made with its own constructor', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    // A function of the host: the code boxes its record argument
    // (`boxValue()` of `print-js.ts`).
    const seen: { value: string; key: string; record: TypeReference }[] = [];
    ce.declare('hostOf', {
      signature: '(any) -> real',
      evaluate: ([x]) => {
        const t = x.type.type as TypeReference;
        seen.push({ value: x.toString(), key: t.key ?? t.name, record: t });
        return ce.number(1);
      },
    });
    expect(
      executeEpsil(
        ce,
        'type Point = tuple<x: real, y: real>\nfunction f(t: real) { Point(t, 1) }'
      ).diagnostics
    ).toEqual([]);
    const outer = ce.type('Point').type;
    ce.pushScope();
    expect(
      executeEpsil(
        ce,
        'type Point = tuple<x: real, y: real, z: real>\nfunction g(t: real) { Point(t, 1, 2) }'
      ).diagnostics
    ).toEqual([]);
    const inner = ce.type('Point').type;
    expect(inner).not.toBe(outer);

    for (const call of [
      ['hostOf', ['f', 't']],
      ['hostOf', ['g', 't']],
    ]) {
      const c = compile(ce.box(call), { to: 'javascript' });
      expect(c.success).toBe(true);
      expect(c.run!({ t: 3 })).toBe(1);
    }
    expect(seen.map((s) => [s.value, s.key])).toEqual([
      ['Point(3, 1)', 'Point'],
      ['Point(3, 1, 2)', 'Point#2'],
    ]);
    expect(seen[0].record).toBe(outer);
    expect(seen[1].record).toBe(inner);
    ce.popScope();
  });
});

describe('A COMPILED FUNCTION KEEPS THE RECORD IT WAS COMPILED AGAINST', () => {
  test('a record of a popped scope is made with its own constructor', () => {
    const ce = new ComputeEngine();
    ce.declare('t', 'real');
    const seen: TypeReference[] = [];
    ce.declare('hostOf', {
      signature: '(any) -> real',
      evaluate: ([x]) => {
        seen.push(x.type.type as TypeReference);
        return ce.number(1);
      },
    });
    expect(
      executeEpsil(ce, 'type Point = tuple<x: real, y: real>').diagnostics
    ).toEqual([]);
    ce.pushScope();
    expect(
      executeEpsil(
        ce,
        'type Point = tuple<x: real, y: real, z: real>\nfunction g(t: real) { Point(t, 1, 2) }'
      ).diagnostics
    ).toEqual([]);
    const inner = ce.type('Point').type as TypeReference;
    const c = compile(ce.box(['hostOf', ['g', 't']]), { to: 'javascript' });
    expect(c.success).toBe(true);
    ce.popScope();
    // The scope of the inner record is collected.
    Object.defineProperty(inner, '_scope', {
      value: { deref: () => undefined },
      enumerable: false,
      writable: true,
      configurable: true,
    });
    expect(c.run!({ t: 3 })).toBe(1);
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(inner);
  });
});
