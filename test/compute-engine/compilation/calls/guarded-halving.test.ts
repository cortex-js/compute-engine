import { readFileSync } from 'node:fs';
import { ComputeEngine, compile } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil/execute-epsil.js';

function program(source: string) {
  const ce = new ComputeEngine();
  ce.jit = 'off';
  expect(executeEpsil(ce, source).diagnostics).toEqual([]);
  ce.declare('K', 'integer');
  return ce;
}

describe('halving a proved even integer', () => {
  test('the number theory application and its two callers', () => {
    const source = readFileSync(
      'test/epsil/applications/number-theory.epsil',
      'utf8'
    );
    const ce = program(
      source.slice(
        source.indexOf('function oddPart'),
        source.indexOf('fermatProbablePrime(')
      )
    );
    const odd = compile(ce.box(['oddPart', 'K']), { fallback: false });
    const strong = compile(ce.box(['strongProbablePrime', 'K', 37]), {
      fallback: false,
    });
    const prime = compile(ce.box(['millerRabin', 'K']), { fallback: false });
    for (const K of [341, 561, 1009, 1099, 999983]) {
      const pair = odd.run!({ K });
      expect(['Tuple', ...(pair as number[])]).toEqual(
        ce.box(['oddPart', K]).evaluate().json
      );
      expect(strong.run!({ K }) ? 'True' : 'False').toBe(
        ce.box(['strongProbablePrime', K, 37]).evaluate().json
      );
      expect(prime.run!({ K }) ? 'True' : 'False').toBe(
        ce.box(['millerRabin', K]).evaluate().json
      );
    }
  });

  test('each pass checks its own value, including negative integers', () => {
    const ce = program(`function f(n: integer) -> integer {
      let x: integer = n
      while x % 2 == 0 { x = x / 2 }
      x
    }`);
    const f = compile(ce.box(['f', 'K']), { fallback: false });
    for (const K of [-24, -1, 3, 128, 6 * 2 ** 49])
      expect(f.run!({ K })).toBe(ce.box(['f', K]).evaluate().re);
  });

  test('other targets and numeric modes retain their limits', () => {
    const ce = program(`function f(n: integer) -> integer {
      let x = n
      while x % 2 == 0 { x = x / 2 }
      x
    }`);
    const call = ce.box(['f', 12]);
    for (const to of ['glsl', 'interval-js'] as const)
      expect(() => compile(call, { to, fallback: false })).toThrow(
        /a `Loop` with no `Element` clause/
      );
    expect(() => compile(call, { mode: 'complex', fallback: false })).toThrow(
      /a body of `f` that is not `integer`/
    );
    // The bigint mode needs no proof: the division is checked at run time.
    expect(compile(call, { mode: 'bigint', fallback: false }).run!({})).toBe(
      3n
    );
  });

  test.each([
    'while x % 2 == 1 { x = x / 2 }',
    'while x % 3 == 0 { x = x / 2 }',
    'while x % 2 == 0 { x = x / 3 }',
    'while x % 2 == 0 { x = x + 1; x = x / 2 }',
    'while x % 2 == 0 { x = x / 2; x = x / 2 }',
    'while x % 2 == 0 { if n > 2 { x = 3 }; x = x / 2 }',
    'while x % 2 == 0 { for i in 1..2 { x = x / 2 } }',
    'while x % 2 == 0 { let x = 3; y = x / 2 }',
    'while x % 2 == 0 { y = y / 2 }',
    'while x % 2 == 0 { x = x / 2 }; x = x / 2',
  ])('the proof does not cover %s', (body) => {
    const ce = program(`function f(n: integer) -> integer {
      let x = n
      let y = 3
      ${body}
      x + y
    }`);
    expect(() => compile(ce.box(['f', 'K']), { fallback: false })).toThrow(
      /a body of `f` that is not `integer`/
    );
  });
});
