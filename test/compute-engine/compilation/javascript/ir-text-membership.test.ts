import { readFileSync } from 'node:fs';
import { compile } from '../../../../src/compile.js';
import { ComputeEngine } from '../../../../src/compute-engine.js';
import { executeEpsil } from '../../../../src/epsil.js';

describe.each([false, true])('text membership, folding %s', (constantFold) => {
  const options = { fallback: false, constantFold };
  const ce = new ComputeEngine();
  ce.jit = 'off';
  ce.declare('s', 'string');
  ce.declare('needle', 'string');
  ce.declare('names', 'list<string>');

  test.each(['Element', 'Contains'])('%s compares whole clusters', (op) => {
    const expr = (s: string, needle: string) =>
      ce.expr(op === 'Element' ? [op, needle, s] : [op, s, needle]);
    const f = compile(expr('s', 'needle'), options);
    for (const [s, needle, expected] of [
      ['ab', 'ab', false],
      ['ab', 'a', true],
      ['', '', false],
      ['👩‍🔬', '👩', false],
      ['👩‍🔬', '👩‍🔬', true],
      ['café', 'e\u0301', true],
      ['🇺🇸', '🇺', false],
    ] as const) {
      expect(expr(`'${s}'`, `'${needle}'`).evaluate().symbol).toBe(
        expected ? 'True' : 'False'
      );
      expect(f.run!({ s, needle })).toBe(expected);
    }
  });

  test('a list can contain a multi-cluster string or an empty string', () => {
    const f = compile(ce.expr(['Element', 'needle', 'names']), options);
    const names = ['alpha', '', 'cafe\u0301'];
    for (const needle of ['alpha', '', 'café', 'a']) {
      const call = ce.expr([
        'Element',
        { str: needle },
        ['List', ...names.map((str) => ({ str }))],
      ]);
      expect(f.run!({ names, needle })).toBe(call.evaluate().symbol === 'True');
    }
  });

  test('characters and strings share equality for search', () => {
    const chars = ['Characters', 's'] as [string, string];
    const member = compile(ce.expr(['Element', 'needle', chars]), options);
    const index = compile(ce.expr(['IndexOf', chars, 'needle']), options);
    const cases = [['é', 2], ['aé', 0], ['a', 1]] as const;
    for (const [needle, position] of cases) {
      const args = { s: 'ae\u0301é', needle };
      expect(member.run!(args)).toBe(position !== 0);
      expect(index.run!(args)).toBe(position);
    }
  });

  test('the application cursor stops at a non-space or the end', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const source = readFileSync(
      'test/epsil/applications/text-and-data.epsil',
      'utf8'
    );
    const start = source.indexOf('type Cursor');
    const end = source.indexOf('function expect(', start);
    const { diagnostics } = executeEpsil(
      engine,
      source.slice(start, end) + `
        function cursor(s: string) { Cursor(cs: characters(s), pos: 1) }
        function position(c: Cursor) { c.pos }
      `
    );
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    for (const [text, expected] of [
      ['', 1],
      ['x', 1],
      [' \t\nx', 4],
      ['\r ', 3],
      ['  👩‍🔬', 3],
    ] as const) {
      const cursor = () =>
        engine.function('cursor', [engine.string(text)]).evaluate();
      const actual = cursor();
      const ref = cursor();
      const f = compile(engine.function('skipSpace', [actual]), options);
      expect(f.freeSymbols).toEqual([]);
      for (let i = 0; i < 2; i++) {
        const result = engine.function('skipSpace', [ref]).evaluate();
        expect(result.symbol).toBe('Nothing');
        expect(f.run!({})).toBeNaN();
        expect(engine.function('position', [ref]).evaluate().re).toBe(expected);
        const pos = engine.function('position', [actual]).evaluate();
        expect(pos.re).toBe(expected);
      }
    }
  });

  test('an effectful list search declines without writing the object', () => {
    const engine = new ComputeEngine();
    engine.jit = 'off';
    const { value, diagnostics } = executeEpsil(engine, `
      type Counter = object{n: integer}
      function pick(c: Counter) { c.n = c.n + 1; "x" }
      function findName(c: Counter) { "x" in ["x", pick(c)] }
      Counter(n: 0)
    `);
    expect(diagnostics.filter((d) => d.severity === 'error')).toEqual([]);
    const call = engine.function('findName', [value]);
    expect(() => compile(call, options)).toThrow(/string search with an effect/);
    expect(value.toString()).toBe('Counter(n: 0)');
  });
});
